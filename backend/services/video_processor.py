from __future__ import annotations

import subprocess
from pathlib import Path
from typing import Optional

from models import AudioSettings, SubtitleCue, SubtitleStyle, TimeRange, VideoAdjustments
from services.subtitle_engine import compute_keep_ranges, remap_subtitles, write_ass_file


def _resolve_target_dimensions(
    src_w: int,
    src_h: int,
    aspect_ratio: str,
    resolution: str,
) -> tuple[int, int]:
    base_short = {"720p": 720, "1080p": 1080, "4k": 2160}.get(resolution, min(src_w, src_h))

    if aspect_ratio == "16:9":
        h = base_short
        w = int(round(h * 16 / 9))
    elif aspect_ratio == "9:16":
        w = base_short
        h = int(round(w * 16 / 9))
    elif aspect_ratio == "1:1":
        w = h = base_short
    elif aspect_ratio == "4:5":
        w = base_short
        h = int(round(w * 5 / 4))
    else:
        if resolution == "source":
            w, h = src_w, src_h
        else:
            if src_w >= src_h:
                h = base_short
                w = int(round(src_w * (h / src_h)))
            else:
                w = base_short
                h = int(round(src_h * (w / src_w)))

    w = max(2, w - (w % 2))
    h = max(2, h - (h % 2))
    return w, h


def _build_atempo_chain(speed: float) -> str:
    """Chains FFmpeg atempo filters to support any speed between 0.25x and 4.0x."""
    filters: list[str] = []
    remaining = speed
    while remaining > 2.0:
        filters.append("atempo=2.0")
        remaining /= 2.0
    while remaining < 0.5:
        filters.append("atempo=0.5")
        remaining /= 0.5
    filters.append(f"atempo={remaining:.4f}")
    return ",".join(filters)


def _escape_ffmpeg_path(path: Path) -> str:
    """Escapes file paths for FFmpeg filter arguments across POSIX and Windows."""
    s = str(path.resolve()).replace("\\", "/")
    s = s.replace(":", "\\:").replace("'", "\\'")
    return s


def _color_filter_chain(adj: VideoAdjustments) -> list[str]:
    filters: list[str] = []
    brightness = adj.brightness
    contrast = adj.contrast
    saturation = adj.saturation

    if adj.preset == "cinematic":
        contrast = round(contrast * 1.12, 3)
        saturation = round(saturation * 0.88, 3)
        filters.append("colorbalance=rs=0.03:gs=0.0:bs=-0.04:rm=0.02:bm=-0.02")
    elif adj.preset == "vibrant":
        contrast = round(contrast * 1.08, 3)
        saturation = round(saturation * 1.32, 3)
    elif adj.preset == "bw":
        saturation = 0.0
        contrast = round(contrast * 1.15, 3)
    elif adj.preset == "warm":
        filters.append("colorbalance=rs=0.08:gs=0.02:bs=-0.06")
    elif adj.preset == "cool":
        filters.append("colorbalance=rs=-0.05:gs=0.01:bs=0.08")

    if abs(brightness) > 0.001 or abs(contrast - 1.0) > 0.001 or abs(saturation - 1.0) > 0.001:
        filters.append(f"eq=brightness={brightness:.3f}:contrast={contrast:.3f}:saturation={saturation:.3f}")

    return filters


def render_video(
    input_video: Path,
    output_video: Path,
    duration: float,
    src_width: int,
    src_height: int,
    has_audio: bool,
    cut_ranges: list[TimeRange],
    subtitles: list[SubtitleCue],
    subtitle_style: SubtitleStyle,
    adjustments: VideoAdjustments,
    audio: AudioSettings,
    resolution: str = "1080p",
    burn_subtitles: bool = True,
    window_start: float = 0.0,
    window_end: Optional[float] = None,
    music_path: Optional[Path] = None,
) -> Path:
    """Renders an edited video using FFmpeg with cuts, reframe, color, audio, and ASS subtitles."""
    w_end = duration if window_end is None else min(duration, window_end)
    keep_ranges = compute_keep_ranges(window_start, w_end, cut_ranges)
    if not keep_ranges:
        raise ValueError("All video segments are deleted. Keep at least one clip to export.")

    out_w, out_h = _resolve_target_dimensions(src_width, src_height, adjustments.aspect_ratio, resolution)
    speed = max(0.25, min(4.0, adjustments.speed))
    effective_duration = sum(r.end - r.start for r in keep_ranges) / speed

    filter_parts: list[str] = []
    concat_inputs: list[str] = []

    for idx, seg in enumerate(keep_ranges):
        filter_parts.append(f"[0:v]trim=start={seg.start:.3f}:end={seg.end:.3f},setpts=PTS-STARTPTS[v{idx}]")
        concat_inputs.append(f"[v{idx}]")
        if has_audio:
            filter_parts.append(f"[0:a]atrim=start={seg.start:.3f}:end={seg.end:.3f},asetpts=PTS-STARTPTS[a{idx}]")
            concat_inputs.append(f"[a{idx}]")

    n_segs = len(keep_ranges)
    if has_audio:
        filter_parts.append(f"{''.join(concat_inputs)}concat=n={n_segs}:v=1:a=1[vcat][acat]")
    else:
        filter_parts.append(f"{''.join(concat_inputs)}concat=n={n_segs}:v=1:a=0[vcat]")

    v_label = "vcat"

    # Speed adjustment
    if abs(speed - 1.0) > 0.01:
        filter_parts.append(f"[{v_label}]setpts=PTS/{speed:.4f}[vspd]")
        v_label = "vspd"

    # Aspect ratio / reframe
    if adjustments.reframe_mode == "blur" and adjustments.aspect_ratio != "original":
        filter_parts.append(f"[{v_label}]split=2[vbg_in][vfg_in]")
        filter_parts.append(
            f"[vbg_in]scale={out_w}:{out_h}:force_original_aspect_ratio=increase,"
            f"crop={out_w}:{out_h},boxblur=24:4[vbg]"
        )
        filter_parts.append(
            f"[vfg_in]scale={out_w}:{out_h}:force_original_aspect_ratio=decrease[vfg]"
        )
        filter_parts.append("[vbg][vfg]overlay=(W-w)/2:(H-h)/2[vref]")
        v_label = "vref"
    elif adjustments.reframe_mode == "fit":
        filter_parts.append(
            f"[{v_label}]scale={out_w}:{out_h}:force_original_aspect_ratio=decrease,"
            f"pad={out_w}:{out_h}:(ow-iw)/2:(oh-ih)/2:black[vref]"
        )
        v_label = "vref"
    else:
        filter_parts.append(
            f"[{v_label}]scale={out_w}:{out_h}:force_original_aspect_ratio=increase,"
            f"crop={out_w}:{out_h}[vref]"
        )
        v_label = "vref"

    # Color adjustments & filters
    v_post: list[str] = _color_filter_chain(adjustments)

    # Fade in / out
    if adjustments.fade_in > 0.05:
        v_post.append(f"fade=t=in:st=0:d={adjustments.fade_in:.2f}")
    if adjustments.fade_out > 0.05 and effective_duration > adjustments.fade_out:
        st_out = max(0.0, effective_duration - adjustments.fade_out)
        v_post.append(f"fade=t=out:st={st_out:.2f}:d={adjustments.fade_out:.2f}")

    # Burn-in ASS subtitles
    ass_path: Optional[Path] = None
    if burn_subtitles and subtitle_style.enabled and subtitles:
        remapped = remap_subtitles(subtitles, keep_ranges, speed=speed)
        if remapped:
            ass_path = output_video.with_suffix(".ass")
            write_ass_file(remapped, subtitle_style, ass_path, play_res_x=out_w, play_res_y=out_h)
            v_post.append(f"ass='{_escape_ffmpeg_path(ass_path)}'")

    if v_post:
        filter_parts.append(f"[{v_label}]{','.join(v_post)}[vout]")
        v_label = "vout"

    # Audio pipeline
    a_label: Optional[str] = None
    use_music = music_path is not None and music_path.exists()

    if has_audio:
        a_chain: list[str] = []
        if abs(speed - 1.0) > 0.01:
            a_chain.append(_build_atempo_chain(speed))
        if audio.denoise:
            a_chain.append("afftdn=nf=-25")
        if audio.normalize:
            a_chain.append("loudnorm=I=-16:TP=-1.5:LRA=11")
        if abs(audio.volume - 1.0) > 0.01:
            a_chain.append(f"volume={audio.volume:.2f}")
        if adjustments.fade_in > 0.05:
            a_chain.append(f"afade=t=in:st=0:d={adjustments.fade_in:.2f}")
        if adjustments.fade_out > 0.05 and effective_duration > adjustments.fade_out:
            st_out = max(0.0, effective_duration - adjustments.fade_out)
            a_chain.append(f"afade=t=out:st={st_out:.2f}:d={adjustments.fade_out:.2f}")

        if a_chain:
            filter_parts.append(f"[acat]{','.join(a_chain)}[amain]")
            a_label = "amain"
        else:
            a_label = "acat"

    if use_music:
        filter_parts.append(
            f"[1:a]atrim=start=0:end={effective_duration:.3f},asetpts=PTS-STARTPTS,"
            f"volume={audio.music_volume:.2f}[abgm]"
        )
        if a_label:
            filter_parts.append(f"[{a_label}][abgm]amix=inputs=2:duration=first:dropout_transition=2[amix]")
            a_label = "amix"
        else:
            a_label = "abgm"

    # Write filtergraph to script file to avoid OS arg length limits on videos with many cuts
    filter_script = output_video.with_suffix(".filter.txt")
    filter_script.write_text(";\n".join(filter_parts), encoding="utf-8")

    cmd = ["ffmpeg", "-y", "-v", "error", "-i", str(input_video)]
    if use_music:
        cmd.extend(["-stream_loop", "-1", "-i", str(music_path)])

    cmd.extend(["-filter_complex_script", str(filter_script), "-map", f"[{v_label}]"])
    if a_label:
        cmd.extend(["-map", f"[{a_label}]", "-c:a", "aac", "-b:a", "192k"])
    else:
        cmd.append("-an")

    cmd.extend([
        "-c:v", "libx264",
        "-preset", "fast",
        "-crf", "20",
        "-pix_fmt", "yuv420p",
        "-movflags", "+faststart",
        str(output_video),
    ])

    try:
        result = subprocess.run(cmd, capture_output=True, text=True)
        if result.returncode != 0:
            raise RuntimeError(f"FFmpeg render failed: {result.stderr[-800:]}")
    finally:
        filter_script.unlink(missing_ok=True)
        if ass_path and ass_path.exists():
            ass_path.unlink(missing_ok=True)

    return output_video
