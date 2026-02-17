from __future__ import annotations

import asyncio
import uuid
from dataclasses import dataclass
from typing import Dict, Optional

from fastapi import FastAPI, HTTPException

from .pipeline import analyze_file
from .schemas import AnalyzeRequest, AnalyzeResult, JobResult, JobStatus

app = FastAPI(title="Offline Song Structure Analyzer", version="1.0.0")


@dataclass
class JobData:
    status: str
    result: Optional[AnalyzeResult] = None
    error: Optional[str] = None


JOBS: Dict[str, JobData] = {}


async def _run_job(job_id: str, req: AnalyzeRequest) -> None:
    JOBS[job_id].status = "running"
    try:
        result = await asyncio.to_thread(
            analyze_file,
            file_path=req.file_path,
            preset_id=req.preset_id,
            params_override=req.params,
        )
        JOBS[job_id].status = "completed"
        JOBS[job_id].result = result
    except Exception as exc:
        JOBS[job_id].status = "failed"
        JOBS[job_id].error = str(exc)


@app.post("/analyze", response_model=JobStatus)
async def analyze(req: AnalyzeRequest) -> JobStatus:
    job_id = str(uuid.uuid4())
    JOBS[job_id] = JobData(status="queued")
    asyncio.create_task(_run_job(job_id, req))
    return JobStatus(job_id=job_id, status="queued")


@app.get("/status/{job_id}", response_model=JobStatus)
async def status(job_id: str) -> JobStatus:
    job = JOBS.get(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="job not found")
    return JobStatus(job_id=job_id, status=job.status, error=job.error)


@app.get("/result/{job_id}", response_model=JobResult)
async def result(job_id: str) -> JobResult:
    job = JOBS.get(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="job not found")
    return JobResult(job_id=job_id, status=job.status, error=job.error, result=job.result)
