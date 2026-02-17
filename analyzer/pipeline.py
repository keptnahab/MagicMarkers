from __future__ import annotations

import json
import random
import tempfile
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import librosa
import numpy as np

from .io import detect_content_start_sec, duration_sec, load_audio
from .labeling import label_segments_v2
from .markers import markers_from_segments
from .presets import DEFAULT_PRESET_ID, get_preset, resolve_params
from .schemas import AnalysisParams, AnalyzeResult, DebugOut, MarkerOut, PresetUsed, SegmentOut
from .segment import boundaries_to_segments, merge_short_segments
from .similarity import (
    cosine_similarity_matrix,
    detect_boundaries,
    novelty_from_ssm,
    repetition_score,
)


def _set_determinism() -> None:
    np.random.seed(42)
    random.seed(42)
    try:
        import torch

        torch.manual_seed(42)
        if torch.cuda.is_available():
            torch.cuda.manual_seed_all(42)
        torch.use_deterministic_algorithms(True)
    except Exception:
        pass


def _z(x: np.ndarray) -> np.ndarray:
    if x.size == 0:
        return x
    mu = np.mean(x, axis=0, keepdims=True)
    sd = np.std(x, axis=0, keepdims=True) + 1e-8
    return (x - mu) / sd


def _norm1(x: np.ndarray) -> np.ndarray:
    x = np.asarray(x, dtype=np.float32)
    if x.size == 0:
        return x
    x = x - np.min(x)
    m = np.max(x)
    return x / m if m > 1e-8 else np.zeros_like(x)


def _aggregate_feature(feat: np.ndarray, frame_times: np.ndarray, start: float, end: float) -> np.ndarray:
    mask = (frame_times >= start) & (frame_times < end)
    if not np.any(mask):
        idx = int(np.argmin(np.abs(frame_times - ((start + end) * 0.5))))
        return feat[:, idx]
    block = feat[:, mask]
    return np.concatenate([np.mean(block, axis=1), np.std(block, axis=1)], axis=0)


def _build_beat_grid(audio: np.ndarray, sr: int) -> np.ndarray:
    tempo, beat_frames = librosa.beat.beat_track(y=audio, sr=sr, hop_length=512)
    _ = tempo
    beat_times = librosa.frames_to_time(beat_frames, sr=sr, hop_length=512)
    dur = duration_sec(audio, sr)
    if len(beat_times) < 8:
        beat_period = 0.5
        beat_times = np.arange(0.0, dur + beat_period, beat_period, dtype=np.float32)
    beat_times = np.asarray(beat_times, dtype=np.float32)
    beat_times = beat_times[(beat_times >= 0.0) & (beat_times <= dur)]
    if len(beat_times) == 0 or beat_times[0] > 1e-3:
        beat_times = np.insert(beat_times, 0, 0.0)
    if beat_times[-1] < dur:
        beat_times = np.append(beat_times, dur)
    return beat_times.astype(np.float32)


def _beat_synchronous_features(audio: np.ndarray, sr: int, beat_times: np.ndarray) -> Tuple[np.ndarray, np.ndarray]:
    hop = 512
    chroma = librosa.feature.chroma_cqt(y=audio, sr=sr, hop_length=hop)
    mfcc = librosa.feature.mfcc(y=audio, sr=sr, n_mfcc=20, hop_length=hop)
    contrast = librosa.feature.spectral_contrast(y=audio, sr=sr, hop_length=hop)
    rms = librosa.feature.rms(y=audio, hop_length=hop)[0]
    onset = librosa.onset.onset_strength(y=audio, sr=sr, hop_length=hop)
    frame_times = librosa.frames_to_time(np.arange(chroma.shape[1]), sr=sr, hop_length=hop)

    vectors: List[np.ndarray] = []
    beat_energy: List[float] = []
    for i in range(len(beat_times) - 1):
        start = float(beat_times[i])
        end = float(beat_times[i + 1])
        ch = _aggregate_feature(chroma, frame_times, start, end)
        mf = _aggregate_feature(mfcc, frame_times, start, end)
        ct = _aggregate_feature(contrast, frame_times, start, end)
        mask = (frame_times >= start) & (frame_times < end)
        if not np.any(mask):
            idx = int(np.argmin(np.abs(frame_times - ((start + end) * 0.5))))
            e = float(rms[idx])
            o = float(onset[idx])
        else:
            e = float(np.mean(rms[mask]))
            o = float(np.mean(onset[mask]))
        beat_energy.append(e)
        vectors.append(np.concatenate([ch, mf, ct, np.array([e, o], dtype=np.float32)], axis=0))

    x = np.asarray(vectors, dtype=np.float32)
    x = _z(x)
    beat_energy_arr = _norm1(np.asarray(beat_energy, dtype=np.float32))
    return x, beat_energy_arr


def _boundaries_from_beat_novelty(
    beat_vectors: np.ndarray, beat_energy: np.ndarray, beat_times: np.ndarray, params: Dict[str, Any]
) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    ssm = cosine_similarity_matrix(beat_vectors)
    k = int(min(max(16, params["kernel_size_frames"]), max(16, (ssm.shape[0] // 6) * 2)))
    n_ssm = novelty_from_ssm(ssm, kernel_size_frames=k)

    # Harmonic/rhythmic/energy changes at beat resolution.
    harm = np.zeros(len(beat_vectors), dtype=np.float32)
    for i in range(1, len(beat_vectors)):
        a = beat_vectors[i - 1]
        b = beat_vectors[i]
        harm[i] = 1.0 - float(np.dot(a, b) / ((np.linalg.norm(a) * np.linalg.norm(b)) + 1e-8))
    n_harm = _norm1(harm)
    n_energy = _norm1(np.abs(np.diff(beat_energy, prepend=beat_energy[0])))

    n_total = _norm1(0.55 * n_ssm + 0.25 * n_harm + 0.20 * n_energy)
    beat_hop = float(np.median(np.diff(beat_times))) if len(beat_times) > 1 else 0.5
    peaks = detect_boundaries(
        n_total,
        hop_sec=beat_hop,
        peak_prominence=params["peak_prominence"],
        peak_min_distance_sec=params["peak_min_distance_sec"],
    )
    peaks = peaks[(peaks > 0) & (peaks < len(beat_times) - 1)]
    boundary_times = beat_times[peaks]
    return ssm, n_total, boundary_times


def _maybe_fast_mode(params: Dict[str, Any]) -> Dict[str, Any]:
    out = dict(params)
    if out.get("fast_mode"):
        out["hop_sec"] = float(min(1.0, out["hop_sec"] * 1.75))
    return out


def _create_debug_plots(ssm: np.ndarray, novelty: np.ndarray) -> Dict[str, str]:
    artifacts: Dict[str, str] = {}
    try:
        import matplotlib.pyplot as plt

        temp_dir = Path(tempfile.mkdtemp(prefix="analyzer_debug_"))

        ssm_path = temp_dir / "ssm_heatmap.png"
        plt.figure(figsize=(6, 6))
        plt.imshow(ssm, origin="lower", cmap="magma", aspect="auto")
        plt.title("Self-Similarity Matrix")
        plt.colorbar()
        plt.tight_layout()
        plt.savefig(ssm_path, dpi=150)
        plt.close()

        novelty_path = temp_dir / "novelty_curve.png"
        plt.figure(figsize=(8, 3))
        plt.plot(novelty)
        plt.title("Novelty Curve")
        plt.tight_layout()
        plt.savefig(novelty_path, dpi=150)
        plt.close()

        artifacts = {
            "ssm_heatmap_png": str(ssm_path),
            "novelty_curve_png": str(novelty_path),
        }
    except Exception:
        artifacts = {}
    return artifacts


def analyze_file(
    file_path: str,
    preset_id: Optional[str] = None,
    params_override: Optional[Dict[str, Any]] = None,
) -> AnalyzeResult:
    _set_determinism()

    resolved_preset = get_preset(preset_id or DEFAULT_PRESET_ID)
    resolved_params_raw = resolve_params(preset_id or DEFAULT_PRESET_ID, params_override)
    resolved_params_raw = _maybe_fast_mode(resolved_params_raw)
    params = AnalysisParams.model_validate(resolved_params_raw).model_dump()

    full_audio, sr = load_audio(
        file_path,
        target_sr=16000,
        normalize=True,
        trim_leading_silence=False,
    )
    content_start_sec = detect_content_start_sec(full_audio, sr)
    start_sample = int(content_start_sec * sr)
    audio = full_audio[start_sample:] if start_sample < len(full_audio) - int(5 * sr) else full_audio
    local_duration = duration_sec(audio, sr)

    beat_times = _build_beat_grid(audio, sr)
    beat_vectors, beat_energy = _beat_synchronous_features(audio, sr, beat_times)
    beat_mid = (beat_times[:-1] + beat_times[1:]) * 0.5

    ssm, novelty, boundary_times = _boundaries_from_beat_novelty(beat_vectors, beat_energy, beat_times, params)
    rep_score = repetition_score(ssm)

    segments_raw = boundaries_to_segments(boundary_times, duration=local_duration)
    merged_segments = merge_short_segments(
        segments_raw,
        embeddings=beat_vectors,
        frame_times=beat_mid,
        min_segment_sec=params["min_segment_sec"],
    )

    seg_embeds: List[np.ndarray] = []
    seg_energy: List[float] = []
    for seg in merged_segments:
        mask = (beat_mid >= seg["start"]) & (beat_mid < seg["end"])
        if not np.any(mask):
            idx = int(np.argmin(np.abs(beat_mid - ((seg["start"] + seg["end"]) * 0.5))))
            seg_embeds.append(beat_vectors[idx])
            seg_energy.append(float(beat_energy[idx]))
        else:
            seg_embeds.append(np.mean(beat_vectors[mask], axis=0))
            seg_energy.append(float(np.mean(beat_energy[mask])))

    labeled = label_segments_v2(
        merged_segments,
        np.asarray(seg_embeds, dtype=np.float32),
        np.asarray(seg_energy, dtype=np.float32),
    )

    # Restore absolute times in original file domain.
    for seg in labeled:
        seg["start"] = float(seg["start"] + content_start_sec)
        seg["end"] = float(seg["end"] + content_start_sec)

    markers = markers_from_segments(
        labeled,
        novelty=novelty,
        frame_times=beat_mid + content_start_sec,
        energy_peak_top_n=params["energy_peak_top_n"],
        drop_detection=params["drop_detection"],
        content_start_sec=content_start_sec,
        intro_highlight_guard_sec=max(16.0, params["min_segment_sec"]),
    )

    debug_artifacts = _create_debug_plots(ssm, novelty)

    result = AnalyzeResult(
        segments=[SegmentOut(start=s["start"], end=s["end"], label=s["label"], confidence=s["confidence"]) for s in labeled],
        markers_suggested=[MarkerOut(**m) for m in markers],
        debug=DebugOut(
            params_resolved=json.loads(json.dumps({**params, "content_start_sec": content_start_sec})),
            preset_used=PresetUsed(id=resolved_preset["id"], name=resolved_preset["name"]),
            override_used=bool(params_override),
            similarity_matrix=ssm.astype(float).tolist(),
            novelty_curve=novelty.astype(float).tolist(),
            repetition_score=rep_score.astype(float).tolist(),
            artifacts=debug_artifacts,
        ),
    )
    return result
