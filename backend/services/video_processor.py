from __future__ import annotations

import re
import shutil
import subprocess
from pathlib import Path
from typing import Optional

from models import AudioSettings, SubtitleCue, SubtitleStyle, TimeRange, VideoAdjustments
from services.subtitle_engine import compute_keep_ranges, remap_subtitles, write_ass_file
from services.subtitle_renderer import build_png_subtitle_concat

_FFMPEG_INFO_CACHE: Optional[dict] = None


def _binary_has_libass(ffmpeg_bin: str) -> bool:
    try:
        out = subprocess.run(
            [ffmpeg_bin, "-hide_banner", "-filters"],
            capture_output=True,
            text=True,
            timeout=10,
        ).stdout
        return bool(re.search(r"\bass\b", out))
    except Exception:
        return False


def _detect_filter_flag_for_bin(ffmpeg_bin: str) -> str:
    try:
        ver_out = subprocess.run(
            [ffmpeg_bin, "-version"], capture_output=True, text=True, timeout=10
        ).stdout
        match = re.search(r"ffmpeg version\s+(?:n)?(\d+)\.(\d+)", ver_out)
        if match:
            major, minor = int(match.group(1)), int(match.group(2))
            if major > 7 or (major == 7 and minor >= 1):
                return "-/filter_complex"
            return "-filter_complex_script"

        help_out = subprocess.run(
            [ffmpeg_bin, "-hide_banner", "-h", "full"],
            capture_output=True,
            text=True,
            timeout=10,
        ).stdout
        return "-filter_complex_script" if "-filter_complex_script" in help_out else "-/filter_complex"
    except Exception:
        return "-/filter_complex"


def get_ffmpeg_capabilities() -> dict:
    """
    Resolves the best available FFmpeg binary (auto-preferring Homebrew ffmpeg-full if
    the default ffmpeg lacks libass), checks libass support, and picks the right
    filter_complex file flag (-/filter_complex vs -filter_complex_script).
    """
    global _FFMPEG_INFO_CACHE
    if _FFMPEG_INFO_CACHE is not None:
        return _FFMPEG_INFO_CACHE

    default_bin = shutil.which("ffmpeg") or "ffmpeg"
    chosen_bin = default_bin
    has_libass = _binary_has_libass(default_bin)

    # Check keg-only Homebrew ffmpeg-full locations if default ffmpeg lacks libass
    if not has_libass:
        for candidate in (
            "/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg",
            "/usr/local/opt/ffmpeg-full/bin/ffmpeg",
        ):
            if Path(candidate).exists() and _binary_has_libass(candidate):
                chosen_bin = candidate
                has_libass = True
                break

    flag = _detect_filter_flag_for_bin(chosen_bin)
    _FFMPEG_INFO_CACHE = {
        "ffmpeg_bin": chosen_bin,
        "has_libass": has_libass,
        "filter_flag": flag,
        "subtitle_backend": "libass" if has_libass else "pillow_overlay",
    }
    return _FFMPEG_INFO_CACHE


def detect_filter_script_flag() -> str:
    return get_ffmpeg_capabilities()["filter_flag"]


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


def _build_seamless_audio_chain(
    keep_ranges: list[TimeRange],
    duration: float,
    crossfade_sec: float,
    filter_parts: list[str],
) -> str:
    """
    Zero-drift J/L-cut audio micro-crossfade:
    Borrows `half` seconds from the cut gap on each side of a splice, then overlaps
    by `2 * half` with `acrossfade`. Output audio duration equals exact video duration
    with zero A/V drift and zero clicks/pops.
    """
    n_segs = len(keep_ranges)
    if n_segs == 1:
        seg = keep_ranges[0]
        filter_parts.append(f"[0:a]atrim=start={seg.start:.4f}:end={seg.end:.4f},asetpts=PTS-STARTPTS[acat]")
        return "acat"

    half_overlaps: list[float] = []
    for i in range(n_segs - 1):
        curr = keep_ranges[i]
        nxt = keep_ranges[i + 1]
        gap = max(0.0, nxt.start - curr.end)
        curr_dur = curr.end - curr.start
        nxt_dur = nxt.end - nxt.start
        half = min(crossfade_sec / 2.0, gap / 2.0, curr_dur / 4.0, nxt_dur / 4.0)
        half_overlaps.append(round(half, 4) if half >= 0.006 else 0.0)

    for idx, seg in enumerate(keep_ranges):
        left_pad = half_overlaps[idx - 1] if idx > 0 else 0.0
        right_pad = half_overlaps[idx] if idx < n_segs - 1 else 0.0
        a_start = max(0.0, seg.start - left_pad)
        a_end = min(duration, seg.end + right_pad)
        filter_parts.append(
            f"[0:a]atrim=start={a_start:.4f}:end={a_end:.4f},asetpts=PTS-STARTPTS[a{idx}]"
        )

    prev = "a0"
    for idx in range(1, n_segs):
        half = half_overlaps[idx - 1]
        out = "acat" if idx == n_segs - 1 else f"ax{idx}"
        if half >= 0.006:
            d = round(2.0 * half, 4)
            filter_parts.append(f"[{prev}][a{idx}]acrossfade=d={d:.4f}:c1=tri:c2=tri[{out}]")
        else:
            filter_parts.append(f"[{prev}][a{idx}]concat=n=2:v=0:a=1[{out}]")
        prev = out

    return "acat"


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
    src_fps: float = 30.0,
) -> Path:
    """
    Renders an edited video using FFmpeg with seamless cuts, reframe, color,
    audio enhancement, and synced subtitles (libass when available, or automatic
    Pillow transparent PNG overlay fallback for Homebrew FFmpeg builds without libass).
    """
    caps = get_ffmpeg_capabilities()
    ffmpeg_bin = caps["ffmpeg_bin"]
    has_libass = caps["has_libass"]
    script_flag = caps["filter_flag"]

    w_end = duration if window_end is None else min(duration, window_end)
    min_keep = max(0.0, min(1.0, adjustments.min_keep_duration))
    keep_ranges = compute_keep_ranges(window_start, w_end, cut_ranges, min_keep_duration=min_keep)
    if not keep_ranges:
        raise ValueError("All video segments are deleted. Keep at least one clip to export.")

    out_w, out_h = _resolve_target_dimensions(src_width, src_height, adjustments.aspect_ratio, resolution)
    speed = max(0.25, min(4.0, adjustments.speed))
    cut_style = adjustments.cut_style
    crossfade_sec = max(0.0, min(0.25, adjustments.cut_crossfade_ms / 1000.0))

    filter_parts: list[str] = []
    join_overlaps: list[float] = []
    n_segs = len(keep_ranges)

    if n_segs == 1:
        seg = keep_ranges[0]
        filter_parts.append(
            f"[0:v]trim=start={seg.start:.4f}:end={seg.end:.4f},setpts=PTS-STARTPTS[vcat]"
        )
        if has_audio:
            filter_parts.append(
                f"[0:a]atrim=start={seg.start:.4f}:end={seg.end:.4f},asetpts=PTS-STARTPTS[acat]"
            )
        total_pre_speed = seg.end - seg.start
    elif cut_style == "dissolve" and crossfade_sec >= 0.03:
        norm_fps = int(round(max(24.0, min(60.0, src_fps or 30.0))))
        for idx, seg in enumerate(keep_ranges):
            filter_parts.append(
                f"[0:v]trim=start={seg.start:.4f}:end={seg.end:.4f},"
                f"fps={norm_fps},format=yuv420p,settb=AVTB,setpts=PTS-STARTPTS[v{idx}]"
            )
            if has_audio:
                filter_parts.append(
                    f"[0:a]atrim=start={seg.start:.4f}:end={seg.end:.4f},asetpts=PTS-STARTPTS[a{idx}]"
                )

        v_prev = "v0"
        a_prev = "a0"
        running_dur = keep_ranges[0].end - keep_ranges[0].start

        for idx in range(1, n_segs):
            seg_dur = keep_ranges[idx].end - keep_ranges[idx].start
            d = round(min(crossfade_sec, running_dur / 3.0, seg_dur / 3.0), 4)
            v_out = "vcat" if idx == n_segs - 1 else f"vx{idx}"
            a_out = "acat" if idx == n_segs - 1 else f"ax{idx}"

            if d >= 0.03:
                offset = round(max(0.0, running_dur - d), 4)
                filter_parts.append(
                    f"[{v_prev}][v{idx}]xfade=transition=fade:duration={d:.4f}:offset={offset:.4f}[{v_out}]"
                )
                if has_audio:
                    filter_parts.append(
                        f"[{a_prev}][a{idx}]acrossfade=d={d:.4f}:c1=tri:c2=tri[{a_out}]"
                    )
                running_dur = running_dur + seg_dur - d
                join_overlaps.append(d)
            else:
                filter_parts.append(f"[{v_prev}][v{idx}]concat=n=2:v=1:a=0[{v_out}]")
                if has_audio:
                    filter_parts.append(f"[{a_prev}][a{idx}]concat=n=2:v=0:a=1[{a_out}]")
                running_dur = running_dur + seg_dur
                join_overlaps.append(0.0)

            v_prev = v_out
            a_prev = a_out

        total_pre_speed = running_dur
    elif cut_style == "seamless" and has_audio and crossfade_sec >= 0.012:
        v_inputs: list[str] = []
        for idx, seg in enumerate(keep_ranges):
            filter_parts.append(
                f"[0:v]trim=start={seg.start:.4f}:end={seg.end:.4f},setpts=PTS-STARTPTS[v{idx}]"
            )
            v_inputs.append(f"[v{idx}]")
        filter_parts.append(f"{''.join(v_inputs)}concat=n={n_segs}:v=1:a=0[vcat]")
        _build_seamless_audio_chain(keep_ranges, duration, crossfade_sec, filter_parts)
        total_pre_speed = sum(r.end - r.start for r in keep_ranges)
    else:
        concat_inputs: list[str] = []
        for idx, seg in enumerate(keep_ranges):
            seg_dur = seg.end - seg.start
            filter_parts.append(
                f"[0:v]trim=start={seg.start:.4f}:end={seg.end:.4f},setpts=PTS-STARTPTS[v{idx}]"
            )
            concat_inputs.append(f"[v{idx}]")
            if has_audio:
                declick = min(0.008, seg_dur / 4.0)
                if declick >= 0.003:
                    fade_out_st = max(0.0, seg_dur - declick)
                    filter_parts.append(
                        f"[0:a]atrim=start={seg.start:.4f}:end={seg.end:.4f},asetpts=PTS-STARTPTS,"
                        f"afade=t=in:st=0:d={declick:.4f},afade=t=out:st={fade_out_st:.4f}:d={declick:.4f}[a{idx}]"
                    )
                else:
                    filter_parts.append(
                        f"[0:a]atrim=start={seg.start:.4f}:end={seg.end:.4f},asetpts=PTS-STARTPTS[a{idx}]"
                    )
                concat_inputs.append(f"[a{idx}]")

        if has_audio:
            filter_parts.append(f"{''.join(concat_inputs)}concat=n={n_segs}:v=1:a=1[vcat][acat]")
        else:
            filter_parts.append(f"{''.join(concat_inputs)}concat=n={n_segs}:v=1:a=0[vcat]")
        total_pre_speed = sum(r.end - r.start for r in keep_ranges)

    effective_duration = total_pre_speed / speed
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

    # Color adjustments & fades
    v_post: list[str] = _color_filter_chain(adjustments)

    if adjustments.fade_in > 0.05:
        v_post.append(f"fade=t=in:st=0:d={adjustments.fade_in:.2f}")
    if adjustments.fade_out > 0.05 and effective_duration > adjustments.fade_out:
        st_out = max(0.0, effective_duration - adjustments.fade_out)
        v_post.append(f"fade=t=out:st={st_out:.2f}:d={adjustments.fade_out:.2f}")

    # Subtitle burn-in preparation
    use_music = music_path is not None and music_path.exists()
    ass_path: Optional[Path] = None
    png_sub_dir: Optional[Path] = None
    png_manifest_path: Optional[Path] = None
    png_overlay_y = 0

    if burn_subtitles and subtitle_style.enabled and subtitles:
        remapped = remap_subtitles(
            subtitles, keep_ranges, speed=speed, join_overlaps=join_overlaps or None
        )
        if remapped:
            if has_libass:
                ass_path = output_video.with_suffix(".ass")
                write_ass_file(remapped, subtitle_style, ass_path, play_res_x=out_w, play_res_y=out_h)
                v_post.append(f"ass=filename='{_escape_ffmpeg_path(ass_path)}'")
            else:
                png_sub_dir = output_video.parent / f".subs_{output_video.stem}"
                built = build_png_subtitle_concat(
                    remapped, subtitle_style, png_sub_dir, out_w=out_w, out_h=out_h
                )
                if built is not None:
                    png_manifest_path, png_overlay_y = built

    if v_post:
        filter_parts.append(f"[{v_label}]{','.join(v_post)}[vout]")
        v_label = "vout"

    if png_manifest_path is not None:
        sub_input_idx = 2 if use_music else 1
        filter_parts.append(
            f"[{v_label}][{sub_input_idx}:v]overlay=x=0:y={png_overlay_y}:eof_action=pass[vsub]"
        )
        v_label = "vsub"

    # Audio pipeline
    a_label: Optional[str] = None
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

    filter_script = output_video.with_suffix(".filter.txt")
    filter_script.write_text(";\n".join(filter_parts), encoding="utf-8")

    cmd = [ffmpeg_bin, "-y", "-v", "error", "-i", str(input_video)]
    if use_music:
        cmd.extend(["-stream_loop", "-1", "-i", str(music_path)])
    if png_manifest_path is not None:
        cmd.extend(["-f", "concat", "-safe", "0", "-i", str(png_manifest_path)])

    cmd.extend([script_flag, str(filter_script), "-map", f"[{v_label}]"])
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
        if png_sub_dir and png_sub_dir.exists():
            shutil.rmtree(png_sub_dir, ignore_errors=True)

    return output_video
