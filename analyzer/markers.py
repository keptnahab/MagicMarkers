from __future__ import annotations

from collections import defaultdict
from typing import Any

import numpy as np


def markers_from_segments(
    segments: list[dict[str, Any]],
    novelty: np.ndarray,
    frame_times: np.ndarray,
    energy_peak_top_n: int,
    drop_detection: bool,
    content_start_sec: float = 0.0,
    intro_highlight_guard_sec: float = 18.0,
) -> list[dict[str, Any]]:
    markers: list[dict[str, Any]] = []
    counters = defaultdict(int)
    min_gap_sec = 6.0
    last_added_time = -1e9

    for i, seg in enumerate(segments):
        label_raw = seg["label"].lower()
        label = label_raw.upper()
        is_first = i == 0
        is_last = i == len(segments) - 1

        keep_boundary = (
            is_first
            or is_last
            or (label_raw != "unknown" and seg["confidence"] >= 0.45)
            or (label_raw == "unknown" and seg["confidence"] >= 0.80)
        )
        if not keep_boundary:
            continue
        if seg["start"] - last_added_time < min_gap_sec and not is_first and not is_last:
            continue

        if label == "UNKNOWN":
            label = "SECTION"
        counters[label] += 1
        numbered_label = label if label in {"INTRO", "OUTRO", "DROP", "BREAK", "SECTION"} else f"{label} {counters[label]}"
        markers.append(
            {
                "time_sec": float(seg["start"]),
                "label": numbered_label,
                "confidence": float(seg["confidence"]),
                "source": "segment",
            }
        )
        last_added_time = float(seg["start"])

    boundary_times = np.array([s["start"] for s in segments], dtype=np.float32)
    if energy_peak_top_n > 0 and len(novelty) > 0:
        frame_hop = float(np.median(np.diff(frame_times))) if len(frame_times) > 1 else 0.25
        min_highlight_gap_frames = max(1, int(np.ceil(10.0 / max(frame_hop, 1e-6))))
        idx_sorted = np.argsort(novelty)[::-1]
        taken = 0
        chosen_idx: list[int] = []
        for idx in idx_sorted:
            if novelty[idx] < 0.75:
                continue
            if any(abs(idx - cidx) < min_highlight_gap_frames for cidx in chosen_idx):
                continue
            t = float(frame_times[idx])
            if t < content_start_sec + intro_highlight_guard_sec:
                continue
            if np.any(np.abs(boundary_times - t) < 8.0):
                continue
            markers.append(
                {
                    "time_sec": t,
                    "label": f"HIGHLIGHT {taken + 1}",
                    "confidence": float(min(1.0, novelty[idx] + 0.15)),
                    "source": "highlight",
                }
            )
            taken += 1
            chosen_idx.append(int(idx))
            if taken >= energy_peak_top_n:
                break

    if drop_detection:
        for seg in segments:
            if seg["label"] == "drop":
                if any(abs(m["time_sec"] - seg["start"]) < 0.5 for m in markers):
                    continue
                markers.append(
                    {
                        "time_sec": float(seg["start"]),
                        "label": "DROP",
                        "confidence": float(seg["confidence"]),
                        "source": "drop",
                    }
                )

    markers.sort(key=lambda x: x["time_sec"])
    return markers
