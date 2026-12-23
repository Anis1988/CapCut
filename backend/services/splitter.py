from __future__ import annotations

import math
import zipfile
from pathlib import Path
from typing import Optional

from models import (
    AudioSettings,
    SilenceGap,
    SplitPart,
    SubtitleCue,
    SubtitleStyle,
    TimeRange,
    VideoAdjustments,
    WordToken,
)
from services.subtitle_engine import compute_keep_ranges
from services.video_processor import render_video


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
    """Finds the most natural split point (sentence end or silence pause) near target_time."""
    win_start = max(min_bound + 2.0, target_time - snap_window)
    win_end = min(max_bound - 2.0, target_time + snap_window)
    if win_end <= win_start:
        return round(target_time, 3)

    candidates: list[tuple[float, float]] = []  # (score, timestamp)

    # Prefer sentence boundaries (. ! ?)
    for w in words:
        if w.deleted:
            continue
        if win_start <= w.end <= win_end and w.text.strip().endswith((".", "!", "?")):
            dist_penalty = abs(w.end - target_time) / max(1.0, snap_window)
            candidates.append((2.0 - dist_penalty, w.end))

    # Also consider acoustic silence gaps
    for s in silences:
        mid = (s.start + s.end) / 2.0
        if win_start <= mid <= win_end:
            dist_penalty = abs(mid - target_time) / max(1.0, snap_window)
            bonus = min(0.8, s.duration / 2.0)
            candidates.append((1.6 + bonus - dist_penalty, mid))

    # Fallback: inter-word gaps > 0.25s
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
    """Splits a long video (e.g. 8 minutes) into clean shorter clips."""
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
) -> dict:
    """Renders each split part and packages them into a ZIP archive."""
    out_dir.mkdir(parents=True, exist_ok=True)
    rendered_files: list[dict] = []

    effective_cuts = cut_ranges if apply_edits else []
    effective_adj = adjustments if apply_edits else VideoAdjustments()
    effective_audio = audio if apply_edits else AudioSettings()
    effective_burn = burn_subtitles if apply_edits else False

    for part in parts:
        safe_title = "".join(c if c.isalnum() or c in ("-", "_") else "_" for c in part.title).strip("_")
        filename = f"{part.index:02d}_{safe_title or f'part_{part.index}'}.mp4"
        out_path = out_dir / filename

        render_video(
            input_video=input_video,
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
        )
        rendered_files.append(
            {
                "part_id": part.id,
                "title": part.title,
                "filename": filename,
                "download_url": f"/api/projects/{project_id}/download/{filename}",
                "size_bytes": out_path.stat().st_size,
            }
        )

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
