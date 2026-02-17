from __future__ import annotations

from copy import deepcopy
from typing import Any

PRESETS: dict[str, dict[str, Any]] = {
    "pop_edm": {
        "id": "pop_edm",
        "name": "Pop / EDM",
        "params": {
            "window_sec": 2.5,
            "hop_sec": 0.25,
            "kernel_size_frames": 64,
            "peak_prominence": 0.18,
            "peak_min_distance_sec": 10.0,
            "repetition_threshold": 0.84,
            "min_segment_sec": 8.0,
            "boundary_snap_to_beats": True,
            "novelty_weights": {"w_ssm": 0.75, "w_energy": 0.25},
            "drop_detection": True,
            "energy_peak_top_n": 3,
        },
    },
    "rock_metal": {
        "id": "rock_metal",
        "name": "Rock / Metal",
        "params": {
            "window_sec": 3.0,
            "hop_sec": 0.50,
            "kernel_size_frames": 40,
            "peak_prominence": 0.12,
            "peak_min_distance_sec": 12.0,
            "repetition_threshold": 0.80,
            "min_segment_sec": 10.0,
            "boundary_snap_to_beats": False,
            "novelty_weights": {"w_ssm": 0.85, "w_energy": 0.15},
            "drop_detection": False,
            "energy_peak_top_n": 2,
        },
    },
    "acoustic": {
        "id": "acoustic",
        "name": "Singer/Songwriter / Acoustic",
        "params": {
            "window_sec": 4.0,
            "hop_sec": 0.50,
            "kernel_size_frames": 48,
            "peak_prominence": 0.10,
            "peak_min_distance_sec": 14.0,
            "repetition_threshold": 0.78,
            "min_segment_sec": 12.0,
            "boundary_snap_to_beats": False,
            "novelty_weights": {"w_ssm": 0.90, "w_energy": 0.10},
            "drop_detection": False,
            "energy_peak_top_n": 1,
        },
    },
}

DEFAULT_PRESET_ID = "pop_edm"


def _deep_merge(base: dict[str, Any], override: dict[str, Any]) -> dict[str, Any]:
    merged = deepcopy(base)
    for key, value in override.items():
        if isinstance(value, dict) and isinstance(merged.get(key), dict):
            merged[key] = _deep_merge(merged[key], value)
        else:
            merged[key] = value
    return merged


def get_preset(preset_id: str | None) -> dict[str, Any]:
    target_id = preset_id or DEFAULT_PRESET_ID
    if target_id not in PRESETS:
        raise ValueError(f"Unknown preset_id '{target_id}'. Available: {sorted(PRESETS)}")
    return deepcopy(PRESETS[target_id])


def resolve_params(preset_id: str | None = None, params_override: dict[str, Any] | None = None) -> dict[str, Any]:
    preset = get_preset(preset_id)
    params = preset["params"]
    if params_override:
        return _deep_merge(params, params_override)
    return deepcopy(params)
