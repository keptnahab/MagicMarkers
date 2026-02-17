from __future__ import annotations

from typing import Any, Dict, List, Literal, Optional

from pydantic import BaseModel, Field, model_validator

from .presets import DEFAULT_PRESET_ID


class NoveltyWeights(BaseModel):
    w_ssm: float = Field(ge=0.0, le=1.0)
    w_energy: float = Field(ge=0.0, le=1.0)

    @model_validator(mode="after")
    def validate_sum(self) -> "NoveltyWeights":
        if abs((self.w_ssm + self.w_energy) - 1.0) > 0.05:
            raise ValueError("novelty_weights must sum to ~1.0")
        return self


class AnalysisParams(BaseModel):
    window_sec: float = Field(default=2.5, ge=1.0, le=6.0)
    hop_sec: float = Field(default=0.25, ge=0.1, le=1.0)
    kernel_size_frames: int = Field(default=64, ge=16, le=128)
    peak_prominence: float = Field(default=0.18, ge=0.05, le=0.5)
    peak_min_distance_sec: float = Field(default=10.0, ge=4.0, le=30.0)
    repetition_threshold: float = Field(default=0.84, ge=0.6, le=0.95)
    min_segment_sec: float = Field(default=8.0, ge=4.0, le=20.0)
    boundary_snap_to_beats: bool = True
    novelty_weights: NoveltyWeights = Field(default_factory=lambda: NoveltyWeights(w_ssm=0.75, w_energy=0.25))
    drop_detection: bool = True
    energy_peak_top_n: int = Field(default=3, ge=0, le=5)
    trim_leading_silence: bool = False
    fast_mode: bool = False
    embedding_model_name: str = "MIT/ast-finetuned-audioset-10-10-0.4593"
    pca_components: int = Field(default=64, ge=8, le=256)


class AnalyzeRequest(BaseModel):
    file_path: str
    preset_id: Optional[str] = DEFAULT_PRESET_ID
    params: Optional[Dict[str, Any]] = None


class SegmentOut(BaseModel):
    start: float
    end: float
    label: str
    confidence: float


class MarkerOut(BaseModel):
    time_sec: float
    label: str
    confidence: float
    source: Literal["segment", "highlight", "drop"]


class PresetUsed(BaseModel):
    id: str
    name: str


class DebugOut(BaseModel):
    params_resolved: Dict[str, Any]
    preset_used: PresetUsed
    override_used: bool
    similarity_matrix: List[List[float]]
    novelty_curve: List[float]
    repetition_score: List[float]
    artifacts: Dict[str, str] = Field(default_factory=dict)


class AnalyzeResult(BaseModel):
    segments: List[SegmentOut]
    markers_suggested: List[MarkerOut]
    debug: DebugOut


class JobStatus(BaseModel):
    job_id: str
    status: Literal["queued", "running", "completed", "failed"]
    error: Optional[str] = None


class JobResult(JobStatus):
    result: Optional[AnalyzeResult] = None
