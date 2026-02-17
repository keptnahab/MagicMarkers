from __future__ import annotations

import hashlib
import json
import os
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import librosa
import numpy as np

CACHE_DIR = Path(os.getenv("ANALYZER_CACHE_DIR", ".analyzer_cache"))


@dataclass
class EmbeddingOutput:
    embeddings: np.ndarray
    frame_times: np.ndarray
    backend: str
    model_name: str
    cache_hit: bool


def _frame_audio(audio: np.ndarray, sr: int, window_sec: float, hop_sec: float) -> tuple[np.ndarray, np.ndarray]:
    win = max(1, int(window_sec * sr))
    hop = max(1, int(hop_sec * sr))

    if len(audio) < win:
        padded = np.zeros(win, dtype=np.float32)
        padded[: len(audio)] = audio
        audio = padded

    starts = np.arange(0, max(1, len(audio) - win + 1), hop)
    if starts[-1] != len(audio) - win:
        starts = np.append(starts, max(0, len(audio) - win))

    windows = np.stack([audio[s : s + win] for s in starts], axis=0)
    centers = (starts + win / 2) / sr
    return windows.astype(np.float32), centers.astype(np.float32)


def _cache_key(file_hash: str, key_payload: dict[str, Any]) -> str:
    payload = json.dumps({"file_hash": file_hash, **key_payload}, sort_keys=True)
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def _save_cache(key: str, embeddings: np.ndarray, frame_times: np.ndarray, backend: str, model_name: str) -> None:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    np.save(CACHE_DIR / f"{key}.emb.npy", embeddings)
    np.save(CACHE_DIR / f"{key}.times.npy", frame_times)
    with open(CACHE_DIR / f"{key}.meta.json", "w", encoding="utf-8") as f:
        json.dump({"backend": backend, "model_name": model_name}, f)


def _load_cache(key: str) -> EmbeddingOutput | None:
    emb_path = CACHE_DIR / f"{key}.emb.npy"
    times_path = CACHE_DIR / f"{key}.times.npy"
    meta_path = CACHE_DIR / f"{key}.meta.json"
    if not (emb_path.exists() and times_path.exists() and meta_path.exists()):
        return None
    embeddings = np.load(emb_path)
    frame_times = np.load(times_path)
    with open(meta_path, "r", encoding="utf-8") as f:
        meta = json.load(f)
    return EmbeddingOutput(
        embeddings=embeddings,
        frame_times=frame_times,
        backend=meta["backend"],
        model_name=meta["model_name"],
        cache_hit=True,
    )


def _pca_whiten(x: np.ndarray, n_components: int) -> np.ndarray:
    x_centered = x - np.mean(x, axis=0, keepdims=True)
    u, s, _ = np.linalg.svd(x_centered, full_matrices=False)
    n = min(n_components, u.shape[1])
    proj = u[:, :n] * s[:n]
    scale = np.std(proj, axis=0, keepdims=True) + 1e-6
    return proj / scale


def _fallback_logmel_embeddings(windows: np.ndarray, sr: int, n_components: int) -> np.ndarray:
    feats = []
    for w in windows:
        mel = librosa.feature.melspectrogram(y=w, sr=sr, n_mels=64, hop_length=max(64, int(0.01 * sr)))
        logmel = librosa.power_to_db(mel + 1e-9)
        feats.append(np.concatenate([logmel.mean(axis=1), logmel.std(axis=1)], axis=0))
    x = np.asarray(feats, dtype=np.float32)
    return _pca_whiten(x, n_components=n_components)


def _ast_embeddings(windows: np.ndarray, sr: int, model_name: str, batch_size: int = 16) -> np.ndarray:
    import torch
    from transformers import AutoFeatureExtractor, ASTModel

    torch.manual_seed(42)
    if torch.cuda.is_available():
        torch.cuda.manual_seed_all(42)

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")

    feature_extractor = AutoFeatureExtractor.from_pretrained(model_name, local_files_only=True)
    model = ASTModel.from_pretrained(model_name, local_files_only=True).to(device)
    model.eval()

    out_chunks: list[np.ndarray] = []
    with torch.no_grad():
        for start in range(0, len(windows), batch_size):
            batch = windows[start : start + batch_size]
            features = feature_extractor(list(batch), sampling_rate=sr, return_tensors="pt", padding=True)
            features = {k: v.to(device) for k, v in features.items()}
            hidden = model(**features).last_hidden_state[:, 0, :]
            out_chunks.append(hidden.cpu().numpy())

    return np.concatenate(out_chunks, axis=0).astype(np.float32)


def compute_embeddings(
    audio: np.ndarray,
    sr: int,
    file_hash: str,
    params: dict[str, Any],
    preset_id: str,
    override_used: bool,
) -> EmbeddingOutput:
    windows, frame_times = _frame_audio(audio, sr, params["window_sec"], params["hop_sec"])
    key = _cache_key(
        file_hash,
        {
            "model_name": params.get("embedding_model_name"),
            "window_sec": params["window_sec"],
            "hop_sec": params["hop_sec"],
            "preset_id": preset_id,
            "override_used": override_used,
            "params_hash": hashlib.sha256(json.dumps(params, sort_keys=True).encode("utf-8")).hexdigest(),
        },
    )

    cached = _load_cache(key)
    if cached is not None:
        return cached

    model_name = params.get("embedding_model_name", "MIT/ast-finetuned-audioset-10-10-0.4593")
    backend = "logmel_pca"

    try:
        embeddings = _ast_embeddings(windows, sr, model_name=model_name)
        embeddings = _pca_whiten(embeddings, n_components=params.get("pca_components", 64))
        backend = "ast"
    except Exception:
        embeddings = _fallback_logmel_embeddings(windows, sr=sr, n_components=params.get("pca_components", 64))
        model_name = "logmel_pca_fallback"

    _save_cache(key, embeddings, frame_times, backend=backend, model_name=model_name)

    return EmbeddingOutput(
        embeddings=embeddings,
        frame_times=frame_times,
        backend=backend,
        model_name=model_name,
        cache_hit=False,
    )
