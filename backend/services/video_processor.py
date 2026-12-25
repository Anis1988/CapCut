from __future__ import annotations

import re
import shutil
import subprocess
from pathlib import Path
from typing import Callable, Optional

from models import (
    AudioSettings,
    ReframeKeyframe,
    RemovalRegion,
    SubtitleCue,
    SubtitleStyle,
    TimeRange,
    VideoAdjustments,
)
from services.audio_enhancer import HAS_NOISEREDUCE, isolate_voice_studio
from services.job_manager import JobCancelledError, job_manager, run_ffmpeg_with_progress
from services.object_remover import (
    HAS_LAMA,
    HAS_OPENCV,
    apply_object_removal_pass,
    build_ffmpeg_delogo_filters,
)
from services.smart_reframe import HAS_MEDIAPIPE, build_smart_crop_expr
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


def _test_encoder_cmd(ffmpeg_bin: str, enc_args: list[str]) -> bool:
    cmd = [
        ffmpeg_bin,
        "-v", "error",
        "-f", "lavfi", "-i", "color=c=black:s=128x128:d=0.1:r=24",
        *enc_args,
        "-f", "null",
        "-",
    ]
    try:
        res = subprocess.run(cmd, capture_output=True, timeout=8)
        return res.returncode == 0
    except Exception:
        return False


def _probe_hardware_capabilities(ffmpeg_bin: str) -> dict:
    """Probes H.264, HEVC 10-bit, ProRes hardware encoders and Apple Silicon -q:v support."""
    try:
        enc_out = subprocess.run(
            [ffmpeg_bin, "-hide_banner", "-encoders"],
            capture_output=True,
            text=True,
            timeout=10,
        ).stdout
    except Exception:
        enc_out = ""

    hw_h264: Optional[str] = None
    hw_hevc: Optional[str] = None
    hw_prores: Optional[str] = None
    vt_qscale = False

    for cand in ("h264_videotoolbox", "h264_nvenc", "h264_qsv"):
        if cand in enc_out and _test_encoder_cmd(ffmpeg_bin, ["-c:v", cand, "-pix_fmt", "yuv420p"]):
            hw_h264 = cand
            break

    if hw_h264 == "h264_videotoolbox":
        vt_qscale = _test_encoder_cmd(
            ffmpeg_bin, ["-c:v", "h264_videotoolbox", "-q:v", "72", "-pix_fmt", "yuv420p"]
        )

    for cand in ("hevc_videotoolbox", "hevc_nvenc", "hevc_qsv"):
        if cand in enc_out:
            args = (
                ["-c:v", cand, "-profile:v", "main10", "-pix_fmt", "p010le", "-tag:v", "hvc1"]
                if cand == "hevc_videotoolbox"
                else ["-c:v", cand, "-pix_fmt", "yuv420p"]
            )
            if _test_encoder_cmd(ffmpeg_bin, args):
                hw_hevc = cand
                break

    if "prores_videotoolbox" in enc_out and _test_encoder_cmd(
        ffmpeg_bin, ["-c:v", "prores_videotoolbox", "-profile:v", "3"]
    ):
        hw_prores = "prores_videotoolbox"
    elif "prores_ks" in enc_out:
        hw_prores = "prores_ks"

    return {
        "hardware_encoder": hw_h264,
        "hevc_encoder": hw_hevc,
        "prores_encoder": hw_prores,
        "videotoolbox_qscale": vt_qscale,
    }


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
    global _FFMPEG_INFO_CACHE
    if _FFMPEG_INFO_CACHE is not None:
        return _FFMPEG_INFO_CACHE

    default_bin = shutil.which("ffmpeg") or "ffmpeg"
    chosen_bin = default_bin
    has_libass = _binary_has_libass(default_bin)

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
    hw = _probe_hardware_capabilities(chosen_bin)
    _FFMPEG_INFO_CACHE = {
        "ffmpeg_bin": chosen_bin,
        "has_libass": has_libass,
        "filter_flag": flag,
        "subtitle_backend": "libass" if has_libass else "pillow_overlay",
        "hardware_encoder": hw["hardware_encoder"],
        "hevc_encoder": hw["hevc_encoder"],
        "prores_encoder": hw["prores_encoder"],
        "videotoolbox_qscale": hw["videotoolbox_qscale"],
        "opencv_available": HAS_OPENCV,
        "lama_available": HAS_LAMA,
        "mediapipe_available": HAS_MEDIAPIPE,
        "noisereduce_available": HAS_NOISEREDUCE,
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


def _video_encoder_args(
    use_hw: bool,
    caps: dict,
    resolution: str,
    quality_tier: str,
    video_codec: str,
) -> tuple[list[str], str]:
    """Returns (ffmpeg_video_args, human_label) tuned for Apple Silicon M-series & CPU fallback."""
    vt_qscale = bool(caps.get("videotoolbox_qscale"))
    hw_h264 = caps.get("hardware_encoder")
    hw_hevc = caps.get("hevc_encoder")
    hw_prores = caps.get("prores_encoder")

    # 1. Apple ProRes 422 HQ (Zero-compromise studio master .mov)
    if video_codec == "prores":
        if use_hw and hw_prores == "prores_videotoolbox":
            return (
                ["-c:v", "prores_videotoolbox", "-profile:v", "3", "-pix_fmt", "p210le"],
                "GPU ProRes 422 HQ",
            )
        return (
            ["-c:v", "prores_ks", "-profile:v", "3", "-vendor", "apl0", "-pix_fmt", "yuv422p10le"],
            "CPU ProRes 422 HQ",
        )

    # 2. HEVC / H.265 10-bit (Crisp gradients, zero banding, Apple/QuickTime hvc1 tag)
    if video_codec == "hevc_10bit":
        if use_hw and hw_hevc == "hevc_videotoolbox":
            if vt_qscale:
                q_val = {"balanced": "64", "high": "75", "master": "85"}.get(quality_tier, "75")
                return (
                    [
                        "-c:v", "hevc_videotoolbox",
                        "-profile:v", "main10",
                        "-pix_fmt", "p010le",
                        "-q:v", q_val,
                        "-tag:v", "hvc1",
                        "-allow_sw", "1",
                    ],
                    f"GPU HEVC 10-bit (Q{q_val})",
                )
            b_map = {
                "balanced": {"720p": "6M", "1080p": "12M", "4k": "28M"},
                "high": {"720p": "10M", "1080p": "20M", "4k": "45M"},
                "master": {"720p": "16M", "1080p": "32M", "4k": "70M"},
            }
            br = b_map.get(quality_tier, b_map["high"]).get(resolution, "20M")
            return (
                [
                    "-c:v", "hevc_videotoolbox",
                    "-profile:v", "main10",
                    "-pix_fmt", "p010le",
                    "-b:v", br,
                    "-tag:v", "hvc1",
                    "-allow_sw", "1",
                ],
                f"GPU HEVC 10-bit ({br})",
            )
        if use_hw and hw_hevc == "hevc_nvenc":
            cq = {"balanced": "22", "high": "18", "master": "14"}.get(quality_tier, "18")
            return (["-c:v", "hevc_nvenc", "-preset", "p5", "-cq", cq, "-tag:v", "hvc1"], "GPU HEVC NVENC")
        crf = {"balanced": "22", "high": "18", "master": "15"}.get(quality_tier, "18")
        preset = {"balanced": "fast", "high": "medium", "master": "slow"}.get(quality_tier, "medium")
        return (
            ["-c:v", "libx265", "-preset", preset, "-crf", crf, "-pix_fmt", "yuv420p10le", "-tag:v", "hvc1"],
            f"CPU libx265 10-bit (CRF {crf})",
        )

    # 3. H.264 High Profile (Universal maximum compatibility)
    if use_hw and hw_h264 == "h264_videotoolbox":
        if vt_qscale:
            q_val = {"balanced": "64", "high": "75", "master": "86"}.get(quality_tier, "75")
            return (
                [
                    "-c:v", "h264_videotoolbox",
                    "-profile:v", "high",
                    "-q:v", q_val,
                    "-allow_sw", "1",
                    "-pix_fmt", "yuv420p",
                ],
                f"GPU H.264 VideoToolbox (Q{q_val})",
            )
        b_map = {
            "balanced": {"720p": "6M", "1080p": "12M", "4k": "26M"},
            "high": {"720p": "10M", "1080p": "20M", "4k": "45M"},
            "master": {"720p": "18M", "1080p": "35M", "4k": "75M"},
        }
        br = b_map.get(quality_tier, b_map["high"]).get(resolution, "20M")
        return (
            [
                "-c:v", "h264_videotoolbox",
                "-profile:v", "high",
                "-b:v", br,
                "-allow_sw", "1",
                "-pix_fmt", "yuv420p",
            ],
            f"GPU H.264 VideoToolbox ({br})",
        )

    if use_hw and hw_h264 == "h264_nvenc":
        cq = {"balanced": "22", "high": "18", "master": "14"}.get(quality_tier, "18")
        return (["-c:v", "h264_nvenc", "-preset", "p5", "-cq", cq, "-pix_fmt", "yuv420p"], "GPU H.264 NVENC")

    if use_hw and hw_h264 == "h264_qsv":
        gq = {"balanced": "22", "high": "18", "master": "15"}.get(quality_tier, "18")
        return (["-c:v", "h264_qsv", "-global_quality", gq, "-pix_fmt", "yuv420p"], "GPU H.264 QSV")

    crf = {"balanced": "21", "high": "18", "master": "14"}.get(quality_tier, "18")
    preset = {"balanced": "fast", "high": "medium", "master": "slow"}.get(quality_tier, "medium")
    return (
        ["-c:v", "libx264", "-preset", preset, "-crf", crf, "-pix_fmt", "yuv420p"],
        f"CPU libx264 (CRF {crf})",
    )


def _build_atempo_chain(speed: float) -> str:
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
    audio_src_ref: str = "0:a",
) -> str:
    n_segs = len(keep_ranges)
    if n_segs == 1:
        seg = keep_ranges[0]
        filter_parts.append(
            f"[{audio_src_ref}]atrim=start={seg.start:.4f}:end={seg.end:.4f},asetpts=PTS-STARTPTS[acat]"
        )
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
            f"[{audio_src_ref}]atrim=start={a_start:.4f}:end={a_end:.4f},asetpts=PTS-STARTPTS[a{idx}]"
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
    removal_regions: Optional[list[RemovalRegion]] = None,
    reframe_keyframes: Optional[list[ReframeKeyframe]] = None,
    job_id: Optional[str] = None,
    progress_start: float = 0.0,
    progress_end: float = 100.0,
    on_fraction: Optional[Callable[[float, str], None]] = None,
    skip_inpaint_pass: bool = False,
) -> Path:
    caps = get_ffmpeg_capabilities()
    ffmpeg_bin = caps["ffmpeg_bin"]
    has_libass = caps["has_libass"]
    script_flag = caps["filter_flag"]

    w_end = duration if window_end is None else min(duration, window_end)
    min_keep = max(0.0, min(1.0, adjustments.min_keep_duration))
    keep_ranges = compute_keep_ranges(window_start, w_end, cut_ranges, min_keep_duration=min_keep)
    if not keep_ranges:
        raise ValueError("All video segments are deleted. Keep at least one clip to export.")

    regions = removal_regions or []
    active_inpaint = [r for r in regions if r.enabled and r.points and r.method != "delogo"]
    active_delogo = [
        r for r in regions if r.enabled and r.points and (r.method == "delogo" or not HAS_OPENCV)
    ]

    effective_input = input_video
    temp_inpaint_path: Optional[Path] = None
    temp_denoised_wav: Optional[Path] = None
    render_p_start = progress_start
    high_prec = bool(adjustments.high_precision_ai or adjustments.quality_tier == "master")

    if active_inpaint and HAS_OPENCV and not skip_inpaint_pass:
        mid_progress = progress_start + (progress_end - progress_start) * 0.45
        temp_inpaint_path = output_video.with_suffix(".inpaint.mp4")
        effective_input = apply_object_removal_pass(
            input_video=input_video,
            output_video=temp_inpaint_path,
            regions=active_inpaint,
            ffmpeg_bin=ffmpeg_bin,
            job_id=job_id,
            progress_start=progress_start,
            progress_end=mid_progress,
            high_precision=high_prec,
        )
        render_p_start = mid_progress

    use_studio_denoise = bool(has_audio and audio.denoise and audio.denoise_mode == "studio" and HAS_NOISEREDUCE)
    if use_studio_denoise:
        candidate_wav = output_video.with_suffix(".clean.wav")
        cleaned_wav = isolate_voice_studio(
            input_video=effective_input,
            out_wav=candidate_wav,
            ffmpeg_bin=ffmpeg_bin,
            strength=audio.denoise_strength,
            job_id=job_id,
        )
        if cleaned_wav is not None and cleaned_wav.exists():
            temp_denoised_wav = cleaned_wav
        else:
            use_studio_denoise = False

    next_idx = 1
    clean_audio_idx: Optional[int] = None
    if temp_denoised_wav is not None:
        clean_audio_idx = next_idx
        next_idx += 1

    use_music = music_path is not None and music_path.exists()
    music_idx: Optional[int] = None
    if use_music:
        music_idx = next_idx
        next_idx += 1

    audio_src_ref = f"{clean_audio_idx}:a" if clean_audio_idx is not None else "0:a"

    out_w, out_h = _resolve_target_dimensions(src_width, src_height, adjustments.aspect_ratio, resolution)
    speed = max(0.25, min(4.0, adjustments.speed))
    cut_style = adjustments.cut_style
    crossfade_sec = max(0.0, min(0.25, adjustments.cut_crossfade_ms / 1000.0))

    filter_parts: list[str] = []
    join_overlaps: list[float] = []
    n_segs = len(keep_ranges)

    src_v_label = "0:v"
    if active_delogo:
        delogo_filters = build_ffmpeg_delogo_filters(active_delogo, src_width, src_height)
        if delogo_filters:
            filter_parts.append(f"[0:v]{','.join(delogo_filters)}[vdelogo]")
            src_v_label = "vdelogo"

    if n_segs == 1:
        seg = keep_ranges[0]
        filter_parts.append(
            f"[{src_v_label}]trim=start={seg.start:.4f}:end={seg.end:.4f},setpts=PTS-STARTPTS[vcat]"
        )
        if has_audio:
            filter_parts.append(
                f"[{audio_src_ref}]atrim=start={seg.start:.4f}:end={seg.end:.4f},asetpts=PTS-STARTPTS[acat]"
            )
        total_pre_speed = seg.end - seg.start
    elif cut_style == "dissolve" and crossfade_sec >= 0.03:
        norm_fps = int(round(max(24.0, min(60.0, src_fps or 30.0))))
        for idx, seg in enumerate(keep_ranges):
            filter_parts.append(
                f"[{src_v_label}]trim=start={seg.start:.4f}:end={seg.end:.4f},"
                f"fps={norm_fps},format=yuv420p,settb=AVTB,setpts=PTS-STARTPTS[v{idx}]"
            )
            if has_audio:
                filter_parts.append(
                    f"[{audio_src_ref}]atrim=start={seg.start:.4f}:end={seg.end:.4f},asetpts=PTS-STARTPTS[a{idx}]"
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
                f"[{src_v_label}]trim=start={seg.start:.4f}:end={seg.end:.4f},setpts=PTS-STARTPTS[v{idx}]"
            )
            v_inputs.append(f"[v{idx}]")
        filter_parts.append(f"{''.join(v_inputs)}concat=n={n_segs}:v=1:a=0[vcat]")
        _build_seamless_audio_chain(keep_ranges, duration, crossfade_sec, filter_parts, audio_src_ref=audio_src_ref)
        total_pre_speed = sum(r.end - r.start for r in keep_ranges)
    else:
        concat_inputs: list[str] = []
        for idx, seg in enumerate(keep_ranges):
            seg_dur = seg.end - seg.start
            filter_parts.append(
                f"[{src_v_label}]trim=start={seg.start:.4f}:end={seg.end:.4f},setpts=PTS-STARTPTS[v{idx}]"
            )
            concat_inputs.append(f"[v{idx}]")
            if has_audio:
                declick = min(0.008, seg_dur / 4.0)
                if declick >= 0.003:
                    fade_out_st = max(0.0, seg_dur - declick)
                    filter_parts.append(
                        f"[{audio_src_ref}]atrim=start={seg.start:.4f}:end={seg.end:.4f},asetpts=PTS-STARTPTS,"
                        f"afade=t=in:st=0:d={declick:.4f},afade=t=out:st={fade_out_st:.4f}:d={declick:.4f}[a{idx}]"
                    )
                else:
                    filter_parts.append(
                        f"[{audio_src_ref}]atrim=start={seg.start:.4f}:end={seg.end:.4f},asetpts=PTS-STARTPTS[a{idx}]"
                    )
                concat_inputs.append(f"[a{idx}]")

        if has_audio:
            filter_parts.append(f"{''.join(concat_inputs)}concat=n={n_segs}:v=1:a=1[vcat][acat]")
        else:
            filter_parts.append(f"{''.join(concat_inputs)}concat=n={n_segs}:v=1:a=0[vcat]")
        total_pre_speed = sum(r.end - r.start for r in keep_ranges)

    effective_duration = total_pre_speed / speed
    v_label = "vcat"

    if abs(speed - 1.0) > 0.01:
        filter_parts.append(f"[{v_label}]setpts=PTS/{speed:.4f}[vspd]")
        v_label = "vspd"

    # High-precision Lanczos scaling preserves razor-sharp 4K/1080p edges during reframing
    if adjustments.reframe_mode == "blur" and adjustments.aspect_ratio != "original":
        filter_parts.append(f"[{v_label}]split=2[vbg_in][vfg_in]")
        filter_parts.append(
            f"[vbg_in]scale={out_w}:{out_h}:force_original_aspect_ratio=increase:flags=lanczos,"
            f"crop={out_w}:{out_h},boxblur=24:4[vbg]"
        )
        filter_parts.append(
            f"[vfg_in]scale={out_w}:{out_h}:force_original_aspect_ratio=decrease:flags=lanczos[vfg]"
        )
        filter_parts.append("[vbg][vfg]overlay=(W-w)/2:(H-h)/2[vref]")
        v_label = "vref"
    elif adjustments.reframe_mode == "fit":
        filter_parts.append(
            f"[{v_label}]scale={out_w}:{out_h}:force_original_aspect_ratio=decrease:flags=lanczos,"
            f"pad={out_w}:{out_h}:(ow-iw)/2:(oh-ih)/2:black[vref]"
        )
        v_label = "vref"
    elif adjustments.reframe_mode == "smart" and reframe_keyframes and adjustments.aspect_ratio != "original":
        x_expr = build_smart_crop_expr(reframe_keyframes, axis="x", max_offset_expr="iw-ow")
        y_expr = build_smart_crop_expr(reframe_keyframes, axis="y", max_offset_expr="ih-oh")
        filter_parts.append(
            f"[{v_label}]scale={out_w}:{out_h}:force_original_aspect_ratio=increase:flags=lanczos,"
            f"crop={out_w}:{out_h}:'{x_expr}':'{y_expr}'[vref]"
        )
        v_label = "vref"
    else:
        filter_parts.append(
            f"[{v_label}]scale={out_w}:{out_h}:force_original_aspect_ratio=increase:flags=lanczos,"
            f"crop={out_w}:{out_h}[vref]"
        )
        v_label = "vref"

    v_post: list[str] = _color_filter_chain(adjustments)

    if adjustments.fade_in > 0.05:
        v_post.append(f"fade=t=in:st=0:d={adjustments.fade_in:.2f}")
    if adjustments.fade_out > 0.05 and effective_duration > adjustments.fade_out:
        st_out = max(0.0, effective_duration - adjustments.fade_out)
        v_post.append(f"fade=t=out:st={st_out:.2f}:d={adjustments.fade_out:.2f}")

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
        sub_input_idx = next_idx
        next_idx += 1
        filter_parts.append(
            f"[{v_label}][{sub_input_idx}:v]overlay=x=0:y={png_overlay_y}:eof_action=pass[vsub]"
        )
        v_label = "vsub"

    a_label: Optional[str] = None
    if has_audio:
        a_chain: list[str] = []
        if abs(speed - 1.0) > 0.01:
            a_chain.append(_build_atempo_chain(speed))
        if audio.denoise and not use_studio_denoise:
            a_chain.append("afftdn=nf=-25")
        if audio.normalize:
            target_i = max(-24.0, min(-10.0, float(audio.target_lufs)))
            a_chain.append(f"loudnorm=I={target_i:.1f}:TP=-1.5:LRA=11")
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

    if use_music and music_idx is not None:
        filter_parts.append(
            f"[{music_idx}:a]atrim=start=0:end={effective_duration:.3f},asetpts=PTS-STARTPTS,"
            f"volume={audio.music_volume:.2f}[abgm]"
        )
        if a_label:
            filter_parts.append(f"[{a_label}][abgm]amix=inputs=2:duration=first:dropout_transition=2[amix]")
            a_label = "amix"
        else:
            a_label = "abgm"

    filter_script = output_video.with_suffix(".filter.txt")
    filter_script.write_text(";\n".join(filter_parts), encoding="utf-8")

    is_prores = adjustments.video_codec == "prores"
    a_bitrate = adjustments.audio_bitrate or "256k"

    def _build_cmd(use_hw_flag: bool, codec_override: Optional[str] = None) -> tuple[list[str], str]:
        codec = codec_override or adjustments.video_codec
        v_args, enc_label = _video_encoder_args(
            use_hw_flag, caps, resolution, adjustments.quality_tier, codec
        )

        c = [ffmpeg_bin, "-y", "-v", "error", "-i", str(effective_input)]
        if temp_denoised_wav is not None:
            c.extend(["-i", str(temp_denoised_wav)])
        if use_music and music_path is not None:
            c.extend(["-stream_loop", "-1", "-i", str(music_path)])
        if png_manifest_path is not None:
            c.extend(["-f", "concat", "-safe", "0", "-i", str(png_manifest_path)])

        c.extend([script_flag, str(filter_script), "-map", f"[{v_label}]"])
        if a_label:
            if is_prores and codec == "prores":
                c.extend(["-map", f"[{a_label}]", "-c:a", "pcm_s16le", "-ar", "48000"])
            else:
                c.extend(["-map", f"[{a_label}]", "-c:a", "aac", "-b:a", a_bitrate, "-ar", "48000"])
        else:
            c.append("-an")

        c.extend(v_args)
        if not is_prores:
            c.extend(["-movflags", "+faststart"])
        c.append(str(output_video))
        return c, enc_label

    use_hw = bool(adjustments.use_hardware_encoding)
    primary_cmd, primary_label = _build_cmd(use_hw)

    try:
        try:
            run_ffmpeg_with_progress(
                cmd=primary_cmd,
                total_duration=effective_duration,
                job_id=job_id,
                progress_start=render_p_start,
                progress_end=progress_end,
                stage=f"Encoding · {primary_label}",
                on_fraction=on_fraction,
            )
        except JobCancelledError:
            output_video.unlink(missing_ok=True)
            raise
        except RuntimeError:
            if not use_hw:
                raise
            # Graceful CPU fallback (also handles macOS VideoToolbox parallel session limits)
            fallback_cmd, fallback_label = _build_cmd(False)
            job_manager.update(
                job_id,
                stage=f"Retrying with {fallback_label}",
                message="Hardware encoder fallback",
            )
            run_ffmpeg_with_progress(
                cmd=fallback_cmd,
                total_duration=effective_duration,
                job_id=job_id,
                progress_start=render_p_start,
                progress_end=progress_end,
                stage=f"Encoding · {fallback_label}",
                on_fraction=on_fraction,
            )
    finally:
        filter_script.unlink(missing_ok=True)
        if ass_path and ass_path.exists():
            ass_path.unlink(missing_ok=True)
        if png_sub_dir and png_sub_dir.exists():
            shutil.rmtree(png_sub_dir, ignore_errors=True)
        if temp_inpaint_path and temp_inpaint_path.exists():
            temp_inpaint_path.unlink(missing_ok=True)
        if temp_denoised_wav and temp_denoised_wav.exists():
            temp_denoised_wav.unlink(missing_ok=True)

    return output_video
