from __future__ import annotations

import json
import subprocess
import threading
import time
import uuid
from dataclasses import dataclass, field
from typing import Any, Callable, Iterator, Optional


class JobCancelledError(RuntimeError):
    """Raised when a user cancels an active background render or transcription job."""


@dataclass
class JobRecord:
    job_id: str
    kind: str
    status: str = "queued"  # queued | running | completed | cancelled | failed
    progress: float = 0.0
    stage: str = "Starting..."
    message: str = ""
    result: Any = None
    error: Optional[str] = None
    created_at: float = field(default_factory=time.time)
    updated_at: float = field(default_factory=time.time)
    cancel_event: threading.Event = field(default_factory=threading.Event)
    processes: list[subprocess.Popen] = field(default_factory=list)

    def to_public_dict(self) -> dict[str, Any]:
        return {
            "job_id": self.job_id,
            "kind": self.kind,
            "status": self.status,
            "progress": round(self.progress, 1),
            "stage": self.stage,
            "message": self.message,
            "result": self.result,
            "error": self.error,
        }


class JobManager:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._jobs: dict[str, JobRecord] = {}

    def create(self, kind: str, stage: str = "Queued") -> JobRecord:
        job_id = uuid.uuid4().hex[:12]
        rec = JobRecord(job_id=job_id, kind=kind, status="queued", stage=stage)
        with self._lock:
            self._jobs[job_id] = rec
            if len(self._jobs) > 100:
                finished = sorted(
                    (j for j in self._jobs.values() if j.status in ("completed", "cancelled", "failed")),
                    key=lambda j: j.created_at,
                )
                for old in finished[:-50]:
                    self._jobs.pop(old.job_id, None)
        return rec

    def get(self, job_id: str) -> Optional[JobRecord]:
        with self._lock:
            return self._jobs.get(job_id)

    def has_active_jobs(self) -> bool:
        with self._lock:
            return any(j.status in ("queued", "running") for j in self._jobs.values())

    def is_cancelled(self, job_id: Optional[str]) -> bool:
        if not job_id:
            return False
        rec = self.get(job_id)
        return bool(rec and rec.cancel_event.is_set())

    def update(
        self,
        job_id: Optional[str],
        *,
        progress: Optional[float] = None,
        stage: Optional[str] = None,
        message: Optional[str] = None,
        status: Optional[str] = None,
    ) -> None:
        if not job_id:
            return
        with self._lock:
            rec = self._jobs.get(job_id)
            if not rec or rec.status in ("cancelled", "completed", "failed"):
                return
            if progress is not None:
                rec.progress = max(0.0, min(100.0, float(progress)))
            if stage is not None:
                rec.stage = stage
            if message is not None:
                rec.message = message
            if status is not None:
                rec.status = status
            rec.updated_at = time.time()

    def register_process(self, job_id: Optional[str], proc: subprocess.Popen) -> None:
        if not job_id:
            return
        with self._lock:
            rec = self._jobs.get(job_id)
            if rec:
                rec.processes.append(proc)
                if rec.cancel_event.is_set():
                    try:
                        proc.terminate()
                    except Exception:
                        pass

    def unregister_process(self, job_id: Optional[str], proc: subprocess.Popen) -> None:
        if not job_id:
            return
        with self._lock:
            rec = self._jobs.get(job_id)
            if rec and proc in rec.processes:
                rec.processes.remove(proc)

    def complete(self, job_id: str, result: Any) -> None:
        with self._lock:
            rec = self._jobs.get(job_id)
            if not rec or rec.status == "cancelled":
                return
            rec.status = "completed"
            rec.progress = 100.0
            rec.stage = "Done"
            rec.result = result
            rec.updated_at = time.time()

    def fail(self, job_id: str, error: str) -> None:
        with self._lock:
            rec = self._jobs.get(job_id)
            if not rec or rec.status == "cancelled":
                return
            rec.status = "failed"
            rec.stage = "Failed"
            rec.error = error
            rec.updated_at = time.time()

    def cancel(self, job_id: str) -> bool:
        with self._lock:
            rec = self._jobs.get(job_id)
            if not rec:
                return False
            rec.cancel_event.set()
            rec.status = "cancelled"
            rec.stage = "Cancelled"
            rec.message = "Cancelled by user"
            rec.updated_at = time.time()
            procs = list(rec.processes)

        for p in procs:
            try:
                p.terminate()
            except Exception:
                pass
        for p in procs:
            try:
                p.wait(timeout=1.5)
            except Exception:
                try:
                    p.kill()
                except Exception:
                    pass
        return True

    def launch(self, kind: str, stage: str, target: Callable[[str], Any]) -> JobRecord:
        rec = self.create(kind=kind, stage=stage)

        def runner() -> None:
            self.update(rec.job_id, status="running", progress=1.0, stage=stage)
            try:
                result = target(rec.job_id)
                if self.is_cancelled(rec.job_id):
                    return
                self.complete(rec.job_id, result)
            except JobCancelledError:
                self.cancel(rec.job_id)
            except Exception as exc:
                if self.is_cancelled(rec.job_id):
                    return
                self.fail(rec.job_id, str(exc))

        t = threading.Thread(target=runner, daemon=True)
        t.start()
        return rec

    def sse_events(self, job_id: str) -> Iterator[str]:
        last_sent = ""
        while True:
            rec = self.get(job_id)
            if not rec:
                yield f"data: {json.dumps({'status': 'failed', 'error': 'Job not found'})}\n\n"
                return

            payload = json.dumps(rec.to_public_dict())
            if payload != last_sent:
                yield f"data: {payload}\n\n"
                last_sent = payload

            if rec.status in ("completed", "cancelled", "failed"):
                return
            time.sleep(0.2)


job_manager = JobManager()


def run_ffmpeg_with_progress(
    cmd: list[str],
    total_duration: float,
    job_id: Optional[str] = None,
    progress_start: float = 0.0,
    progress_end: float = 100.0,
    stage: str = "Rendering video",
    on_fraction: Optional[Callable[[float, str], None]] = None,
) -> None:
    """
    Runs an FFmpeg command with `-progress pipe:1 -nostats` so live % completion,
    encoding speed, and instant cancellation work smoothly.
    """
    if job_manager.is_cancelled(job_id):
        raise JobCancelledError("Cancelled before FFmpeg started.")

    full_cmd = [cmd[0], "-progress", "pipe:1", "-nostats", *cmd[1:]]
    proc = subprocess.Popen(
        full_cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        bufsize=1,
    )
    job_manager.register_process(job_id, proc)

    stderr_chunks: list[str] = []

    def _drain_stderr() -> None:
        if proc.stderr:
            for line in proc.stderr:
                stderr_chunks.append(line)

    stderr_thread = threading.Thread(target=_drain_stderr, daemon=True)
    stderr_thread.start()

    speed_str = ""
    safe_dur = max(0.1, float(total_duration))

    try:
        if proc.stdout:
            for raw_line in proc.stdout:
                if job_manager.is_cancelled(job_id):
                    try:
                        proc.terminate()
                    except Exception:
                        pass
                    raise JobCancelledError("Render cancelled by user.")

                line = raw_line.strip()
                if line.startswith("speed="):
                    val = line.split("=", 1)[1].strip()
                    if val and val != "N/A":
                        speed_str = val
                elif line.startswith("out_time_us="):
                    val = line.split("=", 1)[1].strip()
                    try:
                        us = int(val)
                        if us >= 0:
                            frac = max(0.0, min(0.99, (us / 1_000_000.0) / safe_dur))
                            pct = progress_start + frac * (progress_end - progress_start)
                            msg = f"{int(round(frac * 100))}% ({speed_str})" if speed_str else f"{int(round(frac * 100))}%"
                            if on_fraction:
                                on_fraction(frac, msg)
                            else:
                                job_manager.update(job_id, progress=pct, stage=stage, message=msg)
                    except ValueError:
                        pass
                elif line == "progress=end":
                    if on_fraction:
                        on_fraction(1.0, "Finalizing...")
                    else:
                        job_manager.update(job_id, progress=progress_end, stage=stage, message="Finalizing...")

        ret = proc.wait()
        stderr_thread.join(timeout=2.0)

        if job_manager.is_cancelled(job_id):
            raise JobCancelledError("Render cancelled by user.")

        if ret != 0:
            err_text = "".join(stderr_chunks)[-1000:]
            raise RuntimeError(f"FFmpeg render failed: {err_text}")
    finally:
        job_manager.unregister_process(job_id, proc)
