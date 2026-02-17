from __future__ import annotations

from typing import Any

import numpy as np


def boundaries_to_segments(boundary_times: np.ndarray, duration: float) -> list[dict[str, Any]]:
    points = [0.0]
    points.extend(sorted(float(x) for x in boundary_times if 0.0 < float(x) < duration))
    points.append(duration)

    segments = []
    for i in range(len(points) - 1):
        start = points[i]
        end = points[i + 1]
        if end - start <= 1e-3:
            continue
        segments.append({"start": start, "end": end})
    return segments


def _segment_mean_embedding(segment: dict[str, float], embeddings: np.ndarray, frame_times: np.ndarray) -> np.ndarray:
    mask = (frame_times >= segment["start"]) & (frame_times < segment["end"])
    if not np.any(mask):
        idx = int(np.argmin(np.abs(frame_times - ((segment["start"] + segment["end"]) / 2))))
        return embeddings[idx]
    return np.mean(embeddings[mask], axis=0)


def _cosine(a: np.ndarray, b: np.ndarray) -> float:
    return float(np.dot(a, b) / ((np.linalg.norm(a) * np.linalg.norm(b)) + 1e-8))


def merge_short_segments(
    segments: list[dict[str, float]],
    embeddings: np.ndarray,
    frame_times: np.ndarray,
    min_segment_sec: float,
) -> list[dict[str, float]]:
    if len(segments) <= 1:
        return segments

    merged = [dict(s) for s in segments]
    changed = True

    while changed and len(merged) > 1:
        changed = False
        for i, seg in enumerate(list(merged)):
            seg_len = seg["end"] - seg["start"]
            if seg_len >= min_segment_sec:
                continue

            left_idx = i - 1 if i > 0 else None
            right_idx = i + 1 if i < len(merged) - 1 else None

            if left_idx is None and right_idx is None:
                continue

            emb_seg = _segment_mean_embedding(seg, embeddings, frame_times)

            candidates = []
            if left_idx is not None:
                emb_left = _segment_mean_embedding(merged[left_idx], embeddings, frame_times)
                candidates.append((left_idx, _cosine(emb_seg, emb_left)))
            if right_idx is not None:
                emb_right = _segment_mean_embedding(merged[right_idx], embeddings, frame_times)
                candidates.append((right_idx, _cosine(emb_seg, emb_right)))

            best_idx = sorted(candidates, key=lambda x: x[1], reverse=True)[0][0]

            if best_idx < i:
                merged[best_idx]["end"] = seg["end"]
                del merged[i]
            else:
                merged[best_idx]["start"] = seg["start"]
                del merged[i]

            changed = True
            break

    return merged
