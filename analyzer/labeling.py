from __future__ import annotations

from collections import defaultdict
from typing import Any, Dict, List, Optional

import numpy as np


def _cosine(a: np.ndarray, b: np.ndarray) -> float:
    return float(np.dot(a, b) / ((np.linalg.norm(a) * np.linalg.norm(b)) + 1e-8))


def group_repeated_segments(seg_embeds: np.ndarray, threshold: float) -> List[List[int]]:
    n = len(seg_embeds)
    if n == 0:
        return []

    parent = list(range(n))

    def find(x: int) -> int:
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    def union(a: int, b: int) -> None:
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[rb] = ra

    for i in range(n):
        for j in range(i + 1, n):
            # Ignore adjacent pairs to avoid over-grouping transient local similarity.
            if abs(i - j) <= 1:
                continue
            sim = _cosine(seg_embeds[i], seg_embeds[j])
            if sim >= threshold:
                union(i, j)

    groups = defaultdict(list)
    for i in range(n):
        groups[find(i)].append(i)
    return sorted(groups.values(), key=lambda g: (len(g), g[0]), reverse=True)


def _segment_stats(
    segments: list[dict[str, Any]],
    embeddings: np.ndarray,
    frame_times: np.ndarray,
    rms_interp: np.ndarray,
    duration: float,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    seg_embeds = []
    seg_energy = []
    seg_pos = []

    for seg in segments:
        mask = (frame_times >= seg["start"]) & (frame_times < seg["end"])
        if not np.any(mask):
            idx = int(np.argmin(np.abs(frame_times - ((seg["start"] + seg["end"]) / 2))))
            emb = embeddings[idx]
            energy = float(rms_interp[idx])
        else:
            emb = np.mean(embeddings[mask], axis=0)
            energy = float(np.mean(rms_interp[mask]))
        seg_embeds.append(emb)
        seg_energy.append(energy)
        seg_pos.append(seg["start"] / max(duration, 1e-8))

    return np.asarray(seg_embeds), np.asarray(seg_energy), np.asarray(seg_pos)


def label_segments(
    segments: list[dict[str, Any]],
    embeddings: np.ndarray,
    frame_times: np.ndarray,
    rms_interp: np.ndarray,
    duration: float,
    repetition_threshold: float,
    drop_detection: bool,
) -> list[dict[str, Any]]:
    if not segments:
        return []

    seg_embeds, seg_energy, seg_pos = _segment_stats(segments, embeddings, frame_times, rms_interp, duration)

    n = len(segments)
    sim = np.zeros((n, n), dtype=np.float32)
    repetition_strength = np.zeros(n, dtype=np.float32)

    for i in range(n):
        for j in range(n):
            sim[i, j] = _cosine(seg_embeds[i], seg_embeds[j])
        non_adj = [sim[i, j] for j in range(n) if abs(j - i) > 1]
        repetition_strength[i] = float(max(non_adj)) if non_adj else 0.0

    repeated_groups = group_repeated_segments(seg_embeds, repetition_threshold)

    labels = ["unknown"] * n
    confidences = np.clip(0.3 + 0.5 * repetition_strength + 0.2 * (seg_energy / (np.max(seg_energy) + 1e-6)), 0.0, 1.0)

    median_energy = float(np.median(seg_energy))

    if repetition_strength[0] < 0.55 and seg_energy[0] <= median_energy:
        labels[0] = "intro"
        confidences[0] = max(confidences[0], 0.65)

    if n > 1:
        tail_down = seg_energy[-1] <= seg_energy[-2]
        if tail_down or repetition_strength[-1] < 0.5:
            labels[-1] = "outro"
            confidences[-1] = max(confidences[-1], 0.65)

    chorus_group: Optional[List[int]] = None
    best_score = -1.0
    for g in repeated_groups:
        if len(g) < 2:
            continue
        g_energy = float(np.mean(seg_energy[g]))
        score = len(g) + (0.5 if g_energy > median_energy else 0.0)
        if score > best_score:
            best_score = score
            chorus_group = g

    chorus_energy = median_energy
    if chorus_group is not None:
        chorus_energy = float(np.mean(seg_energy[chorus_group]))
        for idx in chorus_group:
            if labels[idx] == "unknown":
                labels[idx] = "chorus"
                confidences[idx] = max(confidences[idx], 0.7)

    verse_group = None
    for g in repeated_groups:
        if chorus_group is not None and set(g) == set(chorus_group):
            continue
        if len(g) >= 2 and float(np.mean(seg_energy[g])) <= chorus_energy:
            verse_group = g
            break
    if verse_group is not None:
        for idx in verse_group:
            if labels[idx] == "unknown":
                labels[idx] = "verse"
                confidences[idx] = max(confidences[idx], 0.62)

    for i in range(1, n - 1):
        if labels[i] != "unknown":
            continue
        if seg_pos[i] > 0.45 and repetition_strength[i] < 0.5:
            labels[i] = "bridge"
            confidences[i] = max(confidences[i], 0.58)

    if drop_detection and n >= 3:
        peak_idx = int(np.argmax(seg_energy))
        if labels[peak_idx] == "unknown" and seg_energy[peak_idx] > median_energy * 1.25:
            labels[peak_idx] = "drop"
            confidences[peak_idx] = max(confidences[peak_idx], 0.66)
            if peak_idx > 0 and labels[peak_idx - 1] == "unknown" and seg_energy[peak_idx - 1] < median_energy:
                labels[peak_idx - 1] = "break"
                confidences[peak_idx - 1] = max(confidences[peak_idx - 1], 0.55)

    output = []
    for i, seg in enumerate(segments):
        output.append(
            {
                "start": float(seg["start"]),
                "end": float(seg["end"]),
                "label": labels[i],
                "confidence": float(np.clip(confidences[i], 0.0, 1.0)),
                "repetition_strength": float(repetition_strength[i]),
                "energy": float(seg_energy[i]),
            }
        )
    return output


def label_segments_v2(segments: List[Dict[str, float]], seg_embeds: np.ndarray, seg_energy: np.ndarray) -> List[Dict[str, Any]]:
    """Beat/bar-oriented labeling from stable segment descriptors."""
    n = len(segments)
    if n == 0:
        return []

    duration = max(1e-6, float(segments[-1]["end"]))
    sim = np.zeros((n, n), dtype=np.float32)
    for i in range(n):
        for j in range(n):
            sim[i, j] = _cosine(seg_embeds[i], seg_embeds[j])

    repetition = np.zeros(n, dtype=np.float32)
    for i in range(n):
        non_adj = [sim[i, j] for j in range(n) if abs(i - j) > 1]
        repetition[i] = float(max(non_adj)) if non_adj else 0.0

    groups = group_repeated_segments(seg_embeds, threshold=0.80)
    labels = ["unknown"] * n
    conf = np.clip(0.35 + 0.45 * repetition + 0.2 * (seg_energy / (np.max(seg_energy) + 1e-6)), 0.0, 1.0)
    med_energy = float(np.median(seg_energy))

    labels[0] = "intro"
    conf[0] = max(conf[0], 0.75)
    if n > 1:
        labels[-1] = "outro"
        conf[-1] = max(conf[-1], 0.70)

    chorus_group = None
    best = -1.0
    for g in groups:
        if len(g) < 2:
            continue
        score = float(len(g)) + 0.6 * float(np.mean(seg_energy[g]) >= med_energy)
        if score > best:
            best = score
            chorus_group = g
    if chorus_group:
        for idx in chorus_group:
            if idx not in (0, n - 1):
                labels[idx] = "chorus"
                conf[idx] = max(conf[idx], 0.72)

    for g in groups:
        if chorus_group and set(g) == set(chorus_group):
            continue
        if len(g) >= 2:
            g_energy = float(np.mean(seg_energy[g]))
            if g_energy <= med_energy * 1.1:
                for idx in g:
                    if labels[idx] == "unknown":
                        labels[idx] = "verse"
                        conf[idx] = max(conf[idx], 0.64)
                break

    for i, seg in enumerate(segments):
        if labels[i] != "unknown":
            continue
        pos = seg["start"] / duration
        if 0.45 <= pos <= 0.85 and repetition[i] < 0.6:
            labels[i] = "bridge"
            conf[i] = max(conf[i], 0.60)

    return [
        {
            "start": float(segments[i]["start"]),
            "end": float(segments[i]["end"]),
            "label": labels[i],
            "confidence": float(np.clip(conf[i], 0.0, 1.0)),
            "repetition_strength": float(repetition[i]),
            "energy": float(seg_energy[i]),
        }
        for i in range(n)
    ]
