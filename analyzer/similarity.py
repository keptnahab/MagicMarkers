from __future__ import annotations

import math

import librosa
import numpy as np
from scipy.ndimage import gaussian_filter, gaussian_filter1d
from scipy.signal import find_peaks


def cosine_similarity_matrix(embeddings: np.ndarray) -> np.ndarray:
    norm = np.linalg.norm(embeddings, axis=1, keepdims=True) + 1e-8
    unit = embeddings / norm
    ssm = unit @ unit.T
    ssm = np.clip((ssm + 1.0) / 2.0, 0.0, 1.0)
    return gaussian_filter(ssm, sigma=1.0)


def repetition_score(ssm: np.ndarray, k: int = 5) -> np.ndarray:
    t = ssm.shape[0]
    rep = np.zeros(t, dtype=np.float32)
    for i in range(t):
        row = np.concatenate([ssm[i, : max(0, i - 1)], ssm[i, min(t, i + 2) :]])
        if row.size == 0:
            rep[i] = 0.0
            continue
        topk = np.sort(row)[-min(k, row.size) :]
        rep[i] = float(np.mean(topk))
    return rep


def _checkerboard_kernel(size: int) -> np.ndarray:
    size = max(2, size)
    if size % 2 != 0:
        size += 1
    h = size // 2
    kernel = np.zeros((size, size), dtype=np.float32)
    kernel[:h, :h] = 1
    kernel[h:, h:] = 1
    kernel[:h, h:] = -1
    kernel[h:, :h] = -1
    return gaussian_filter(kernel, sigma=size / 12.0)


def novelty_from_ssm(ssm: np.ndarray, kernel_size_frames: int) -> np.ndarray:
    kernel = _checkerboard_kernel(kernel_size_frames)
    h = kernel.shape[0] // 2
    t = ssm.shape[0]
    novelty = np.zeros(t, dtype=np.float32)

    for i in range(h, t - h):
        patch = ssm[i - h : i + h, i - h : i + h]
        novelty[i] = float(np.sum(patch * kernel))

    novelty = np.maximum(novelty, 0.0)
    novelty = gaussian_filter1d(novelty, sigma=1.0)
    if novelty.max() > 0:
        novelty /= novelty.max()
    return novelty


def energy_novelty(audio: np.ndarray, sr: int, out_len: int) -> np.ndarray:
    frame_length = 2048
    hop = max(64, int(sr * 0.05))
    rms = librosa.feature.rms(y=audio, frame_length=frame_length, hop_length=hop)[0]
    delta = np.abs(np.diff(rms, prepend=rms[0]))
    delta = gaussian_filter1d(delta, sigma=1.0)
    if delta.max() > 0:
        delta /= delta.max()
    x_old = np.linspace(0.0, 1.0, num=len(delta), endpoint=True)
    x_new = np.linspace(0.0, 1.0, num=out_len, endpoint=True)
    return np.interp(x_new, x_old, delta).astype(np.float32)


def combined_novelty(ssm_novelty: np.ndarray, energy_nov: np.ndarray, w_ssm: float, w_energy: float) -> np.ndarray:
    out = w_ssm * ssm_novelty + w_energy * energy_nov
    if out.max() > 0:
        out = out / out.max()
    return out.astype(np.float32)


def detect_boundaries(novelty: np.ndarray, hop_sec: float, peak_prominence: float, peak_min_distance_sec: float) -> np.ndarray:
    distance = max(1, int(math.ceil(peak_min_distance_sec / hop_sec)))
    peaks, _ = find_peaks(novelty, prominence=peak_prominence, distance=distance)
    return peaks.astype(int)


def snap_boundaries_to_beats(boundary_times: np.ndarray, beat_times: np.ndarray, max_delta: float = 0.15) -> np.ndarray:
    if beat_times.size == 0:
        return boundary_times
    snapped = []
    for t in boundary_times:
        idx = int(np.argmin(np.abs(beat_times - t)))
        bt = float(beat_times[idx])
        snapped.append(bt if abs(bt - t) <= max_delta else float(t))
    return np.asarray(snapped, dtype=np.float32)
