from __future__ import annotations

import hashlib
from pathlib import Path

import librosa
import numpy as np


def file_sha256(file_path: str) -> str:
    digest = hashlib.sha256()
    with open(file_path, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def load_audio(
    file_path: str,
    target_sr: int = 16000,
    normalize: bool = True,
    trim_leading_silence: bool = False,
) -> tuple[np.ndarray, int]:
    if not Path(file_path).exists():
        raise FileNotFoundError(file_path)

    audio, sr = librosa.load(file_path, sr=target_sr, mono=True)

    if trim_leading_silence:
        intervals = librosa.effects.split(audio, top_db=40)
        if len(intervals) > 0:
            start = intervals[0][0]
            audio = audio[start:]

    if normalize and audio.size > 0:
        rms = np.sqrt(np.mean(np.square(audio))) + 1e-8
        audio = np.clip(audio / rms * 0.1, -1.0, 1.0)

    return audio.astype(np.float32), sr


def duration_sec(audio: np.ndarray, sr: int) -> float:
    return float(len(audio) / sr)


def detect_content_start_sec(audio: np.ndarray, sr: int) -> float:
    """Find first stable musical content, robust against a single transient click."""
    if len(audio) == 0:
        return 0.0

    hop = max(64, int(0.02 * sr))
    frame = max(hop * 2, int(0.08 * sr))
    rms = librosa.feature.rms(y=audio, frame_length=frame, hop_length=hop)[0]
    if len(rms) == 0:
        return 0.0

    floor = float(np.percentile(rms, 20))
    peak = float(np.percentile(rms, 95))
    threshold = floor + 0.18 * max(1e-7, peak - floor)

    # Need sustained activity: 8 consecutive frames (~160 ms at 20 ms hop)
    sustain = 8
    active = (rms >= threshold).astype(np.int32)
    if len(active) < sustain:
        return 0.0

    run = np.convolve(active, np.ones(sustain, dtype=np.int32), mode="valid")
    idx = np.where(run >= sustain)[0]
    if len(idx) == 0:
        return 0.0

    start_frame = int(idx[0])
    start_sample = start_frame * hop
    return float(start_sample / sr)
