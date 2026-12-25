from __future__ import annotations

import math
import threading
import zipfile
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Optional

from models import (
    AudioSettings,
    ReframeKeyframe,
    RemovalRegion,
    SilenceGap,
    SplitPart,
    SubtitleCue,
    SubtitleStyle,
    TimeRange,
    VideoAdjustments,
    VideoFxSettings,
    WordToken,
)
from services.fx_processor import apply_fx_pass, has_active_fx
from services.job_manager import JobCancelledError, job_manager
from services.object_remover import HAS_OPENCV, apply_object_removal_pass
from services.subtitle_engine import compute_keep_ranges
from services.video_processor import get_ffmpeg_capabilities, render_video


def _effective_duration(start: float, end: float, cut_ranges: list[TimeRange]) -> float:
    keeps = compute_keep_ranges(start, end, cut_ranges)
    return round(sum(k.end - k.start for k in keeps), 2)


def _find_best_boundary(
    target_time: float,
    min_bound: float,
    max_bound: float,
    snap_window: float,
    words: list[WordToken],
    silences: list[SilenceGap],
) -> float:
    win_start = max(min_bound + 2.0, target_time - snap_window)
    win_end = min(max_bound - 2.0, target_time + snap_window)
    if win_end <= win_start:
        return round(target_time, 3)

    candidates: list[tuple[float, float]] = []

    for w in words:
        if w.deleted:
            continue
        if win_start <= w.end <= win_end and w.text.strip().endswith((".", "!", "?")):
            dist_penalty = abs(w.end - target_time) / max(1.0, snap_window)
            candidates.append((2.0 - dist_penalty, w.end))

    for s in silences:
        mid = (s.start + s.end) / 2.0
        if win_start <= mid <= win_end:
            dist_penalty = abs(mid - target_time) / max(1.0, snap_window)
            bonus = min(0.8, s.duration / 2.0)
            candidates.append((1.6 + bonus - dist_penalty, mid))

    for i in range(len(words) - 1):
        gap = words[i + 1].start - words[i].end
        mid = (words[i].end + words[i + 1].start) / 2.0
        if gap >= 0.25 and win_start <= mid <= win_end:
            dist_penalty = abs(mid - target_time) / max(1.0, snap_window)
            candidates.append((1.0 + min(0.5, gap) - dist_penalty, mid))

    if not candidates:
        return round(target_time, 3)

    candidates.sort(key=lambda item: item[0], reverse=True)
    return round(candidates[0][1], 3)


def compute_split_plan(
    duration: float,
    mode: str,
    target_duration: float,
    num_parts: int,
    smart_snap: bool,
    snap_window: float,
    cut_ranges: list[TimeRange],
    words: list[WordToken],
    silences: list[SilenceGap],
) -> tuple[list[SplitPart], float]:
    if duration <= 1.0:
        return [], 0.0

    if mode == "duration":
        chunk = max(5.0, target_duration)
        count = max(1, int(math.ceil(duration / chunk)))
    else:
        count = max(1, min(60, num_parts))
        chunk = duration / count

    boundaries = [0.0]
    for i in range(1, count):
        raw_t = min(duration - 1.0, i * chunk)
        if smart_snap and (words or silences):
            snapped = _find_best_boundary(
                target_time=raw_t,
                min_bound=boundaries[-1],
                max_bound=duration,
                snap_window=min(snap_window, chunk * 0.35),
                words=words,
                silences=silences,
            )
            boundaries.append(snapped)
        else:
            boundaries.append(round(raw_t, 3))
    boundaries.append(round(duration, 3))

    parts: list[SplitPart] = []
    for idx in range(len(boundaries) - 1):
        s = boundaries[idx]
        e = boundaries[idx + 1]
        if e - s < 0.5:
            continue
        eff = _effective_duration(s, e, cut_ranges)
        parts.append(
            SplitPart(
                id=f"part_{idx + 1}",
                index=idx + 1,
                title=f"Part {idx + 1}",
                start=round(s, 3),
                end=round(e, 3),
                duration=round(e - s, 2),
                effective_duration=eff,
            )
        )

    total_eff = round(sum(p.effective_duration for p in parts), 2)
    return parts, total_eff


def export_split_parts(
    input_video: Path,
    out_dir: Path,
    project_id: str,
    duration: float,
    src_width: int,
    src_height: int,
    has_audio: bool,
    parts: list[SplitPart],
    apply_edits: bool,
    cut_ranges: list[TimeRange],
    subtitles: list[SubtitleCue],
    subtitle_style: SubtitleStyle,
    adjustments: VideoAdjustments,
    audio: AudioSettings,
    resolution: str,
    burn_subtitles: bool,
    music_path: Optional[Path] = None,
    src_fps: float = 30.0,
    removal_regions: Optional[list[RemovalRegion]] = None,
    reframe_keyframes: Optional[list[ReframeKeyframe]] = None,
    video_fx: Optional[VideoFxSettings] = None,
    parallel_workers: int = 4,
    job_id: Optional[str] = None,
) -> dict:
    out_dir.mkdir(parents=True, exist_ok=True)
    if not parts:
        raise ValueError("No split parts provided.")

    effective_cuts = cut_ranges if apply_edits else []
    effective_adj = adjustments if apply_edits else VideoAdjustments()
    effective_audio = audio if apply_edits else AudioSettings()
    effective_burn = burn_subtitles if apply_edits else False
    effective_regions = (removal_regions or []) if apply_edits else []
    effective_reframe = (reframe_keyframes or []) if apply_edits else []
    effective_fx = video_fx if apply_edits else None
    high_prec = bool(effective_adj.high_precision_ai or effective_adj.quality_tier == "master")

    shared_input = input_video
    shared_inpaint_tmp: Optional[Path] = None
    shared_fx_tmp: Optional[Path] = None
    render_base_pct = 2.0

    caps = get_ffmpeg_capabilities()
    active_inpaint = [r for r in effective_regions if r.enabled and r.points and r.method != "delogo"]
    if active_inpaint and HAS_OPENCV:
        shared_inpaint_tmp = out_dir / ".shared_inpaint.mp4"
        shared_input = apply_object_removal_pass(
            input_video=shared_input,
            output_video=shared_inpaint_tmp,
            regions=active_inpaint,
            ffmpeg_bin=caps["ffmpeg_bin"],
            job_id=job_id,
            progress_start=render_base_pct,
            progress_end=26.0,
            high_precision=high_prec,
        )
        render_base_pct = 26.0

    if has_active_fx(effective_fx) and effective_fx is not None and HAS_OPENCV:
        shared_fx_tmp = out_dir / ".shared_fx.mp4"
        shared_input = apply_fx_pass(
            input_video=shared_input,
            output_video=shared_fx_tmp,
            fx=effective_fx,
            ffmpeg_bin=caps["ffmpeg_bin"],
            job_id=job_id,
            progress_start=render_base_pct,
            progress_end=48.0,
            high_precision=high_prec,
        )
        render_base_pct = 48.0

    progress_lock = threading.Lock()
    part_fracs: dict[str, float] = {p.id: 0.0 for p in parts}
    total_parts = len(parts)
    workers = max(1, min(6, parallel_workers, total_parts))
    file_ext = ".mov" if effective_adj.video_codec == "prores" else ".mp4"

    def _update_aggregate(part_id: str, frac: float) -> None:
        with progress_lock:
            part_fracs[part_id] = max(part_fracs.get(part_id, 0.0), min(1.0, frac))
            avg = sum(part_fracs.values()) / max(1, total_parts)
            pct = render_base_pct + avg * (94.0 - render_base_pct)
            done = sum(1 for v in part_fracs.values() if v >= 0.999)
        job_manager.update(
            job_id,
            progress=pct,
            stage=f"Parallel Export ({workers}× workers)",
            message=f"{done}/{total_parts} clips done ({int(round(avg * 100))}%)",
        )

    def _render_one(part: SplitPart) -> tuple[int, dict]:
        if job_manager.is_cancelled(job_id):
            raise JobCancelledError("Batch export cancelled.")

        safe_title = "".join(c if c.isalnum() or c in ("-", "_") else "_" for c in part.title).strip("_")
        filename = f"{part.index:02d}_{safe_title or f'part_{part.index}'}{file_ext}"
        out_path = out_dir / filename

        render_video(
            input_video=shared_input,
            output_video=out_path,
            duration=duration,
            src_width=src_width,
            src_height=src_height,
            has_audio=has_audio,
            cut_ranges=effective_cuts,
            subtitles=subtitles if effective_burn else [],
            subtitle_style=subtitle_style,
            adjustments=effective_adj,
            audio=effective_audio,
            resolution=resolution,
            burn_subtitles=effective_burn,
            window_start=part.start,
            window_end=part.end,
            music_path=music_path if apply_edits else None,
            src_fps=src_fps,
            removal_regions=effective_regions,
            reframe_keyframes=effective_reframe,
            video_fx=effective_fx,
            job_id=job_id,
            on_fraction=lambda frac, _msg: _update_aggregate(part.id, frac),
            skip_inpaint_pass=shared_inpaint_tmp is not None,
            skip_fx_pass=shared_fx_tmp is not None,
        )
        _update_aggregate(part.id, 1.0)
        return part.index, {
            "part_id": part.id,
            "title": part.title,
            "filename": filename,
            "download_url": f"/api/projects/{project_id}/download/{filename}",
            "size_bytes": out_path.stat().st_size,
        }

    rendered_indexed: list[tuple[int, dict]] = []
    try:
        with ThreadPoolExecutor(max_workers=workers) as pool:
            futures = [pool.submit(_render_one, part) for part in parts]
            for fut in as_completed(futures):
                rendered_indexed.append(fut.result())
    finally:
        if shared_inpaint_tmp and shared_inpaint_tmp.exists():
            shared_inpaint_tmp.unlink(missing_ok=True)
        if shared_fx_tmp and shared_fx_tmp.exists():
            shared_fx_tmp.unlink(missing_ok=True)

    if job_manager.is_cancelled(job_id):
        raise JobCancelledError("Batch export cancelled.")

    rendered_indexed.sort(key=lambda item: item[0])
    rendered_files = [item[1] for item in rendered_indexed]

    job_manager.update(job_id, progress=96.0, stage="Packaging ZIP archive", message=f"Zipping {len(rendered_files)} clips...")
    zip_name = "all_split_clips.zip"
    zip_path = out_dir / zip_name
    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for item in rendered_files:
            zf.write(out_dir / item["filename"], arcname=item["filename"])

    return {
        "parts": rendered_files,
        "zip_filename": zip_name,
        "zip_download_url": f"/api/projects/{project_id}/download/{zip_name}",
    }
