from __future__ import annotations

import os
import re
import shutil
import subprocess
from pathlib import Path
from typing import Callable, Optional

from models import (
    AudioSettings,
    ReframeKeyframe,
    RemovalRegion,
    StudioEffectItem,
    SubtitleCue,
    SubtitleStyle,
    TimeRange,
    VideoAdjustments,
    VideoFxSettings,
)
from services.audio_enhancer import (
    HAS_DEEPFILTER,
    HAS_NOISEREDUCE,
    build_two_pass_loudnorm_filter,
    build_vocal_polish_filters,
    isolate_voice_studio,
)
from services.creator_overlays import (
    build_white_balance_filter,
    render_pip_overlay_png,
    render_product_tag_png,
)
from services.fx_processor import apply_fx_pass, has_active_fx
from services.job_manager import JobCancelledError, job_manager, run_ffmpeg_with_progress
from services.media import probe_video
from services.motion_engine import (
    ClipSequenceItem,
    PipOverlayItem,
    ProductTagOverlay,
    SpeedRampSegment,
    VoiceoverTrack,
    WhiteBalanceSettings,
    ZoomCue,
    build_zoompan_filter,
    remap_intervals_to_output,
    remap_subtitles_with_pieces,
    remap_zoom_cues_to_output,
    resolve_keep_ranges_with_sequence,
    split_keep_ranges_with_ramps,
)
from services.object_remover import (
    HAS_LAMA,
    HAS_OPENCV,
    apply_object_removal_pass,
    build_ffmpeg_delogo_filters,
)
from services.smart_reframe import HAS_MEDIAPIPE, build_smart_crop_expr
from services.subtitle_engine import write_ass_file
from services.subtitle_renderer import build_png_subtitle_concat

_FFMPEG_INFO_CACHE: Optional[dict] = None


def _detect_frei0r_dir() -> Optional[str]:
    for env_key in ("FREI0R_PATH", "FREI0R_PLUGIN_PATH"):
        val = os.environ.get(env_key)
        if val and Path(val).exists():
            return val
    for candidate in (
        "/opt/homebrew/lib/frei0r-1",
        "/opt/homebrew/opt/frei0r/lib/frei0r-1",
        "/usr/local/lib/frei0r-1",
    ):
        if Path(candidate).exists():
            return candidate
    return None


def _probe_filters(ffmpeg_bin: str) -> dict[str, bool]:
    env = os.environ.copy()
    fdir = _detect_frei0r_dir()
    if fdir:
        env["FREI0R_PATH"] = fdir
    try:
        out = subprocess.run(
            [ffmpeg_bin, "-hide_banner", "-filters"],
            capture_output=True,
            text=True,
            timeout=10,
            env=env,
        ).stdout
        return {
            "has_libass": bool(re.search(r"\bass\b", out)),
            "has_zscale": bool(re.search(r"\bzscale\b", out)),
            "has_tonemap": bool(re.search(r"\btonemap\b", out)),
            "has_sidechaincompress": bool(re.search(r"\bsidechaincompress\b", out)),
            "has_frei0r": bool(re.search(r"\bfrei0r\b", out)) and fdir is not None,
        }
    except Exception:
        return {
            "has_libass": False,
            "has_zscale": False,
            "has_tonemap": False,
            "has_sidechaincompress": False,
            "has_frei0r": False,
        }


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
    flt = _probe_filters(default_bin)

    for candidate in (
        "/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg",
        "/usr/local/opt/ffmpeg-full/bin/ffmpeg",
    ):
        if Path(candidate).exists():
            cand_flt = _probe_filters(candidate)
            if cand_flt["has_libass"] or (not flt["has_frei0r"] and cand_flt["has_frei0r"]):
                chosen_bin = candidate
                flt = cand_flt
                break

    flag = _detect_filter_flag_for_bin(chosen_bin)
    hw = _probe_hardware_capabilities(chosen_bin)
    _FFMPEG_INFO_CACHE = {
        "ffmpeg_bin": chosen_bin,
        "frei0r_dir": _detect_frei0r_dir(),
        "has_libass": flt["has_libass"],
        "has_zscale": flt["has_zscale"],
        "has_tonemap": flt["has_tonemap"],
        "has_sidechaincompress": flt["has_sidechaincompress"],
        "has_frei0r": flt["has_frei0r"],
        "filter_flag": flag,
        "subtitle_backend": "libass" if flt["has_libass"] else "pillow_overlay",
        "hardware_encoder": hw["hardware_encoder"],
        "hevc_encoder": hw["hevc_encoder"],
        "prores_encoder": hw["prores_encoder"],
        "videotoolbox_qscale": hw["videotoolbox_qscale"],
        "opencv_available": HAS_OPENCV,
        "lama_available": HAS_LAMA,
        "mediapipe_available": HAS_MEDIAPIPE,
        "noisereduce_available": HAS_NOISEREDUCE,
        "deepfilter_available": HAS_DEEPFILTER,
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
    vt_qscale = bool(caps.get("videotoolbox_qscale"))
    hw_h264 = caps.get("hardware_encoder")
    hw_hevc = caps.get("hevc_encoder")
    hw_prores = caps.get("prores_encoder")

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

    if video_codec == "hevc_10bit":
        if use_hw and hw_hevc == "hevc_videotoolbox":
            if vt_qscale:
                q_val = {"balanced": "64", "high": "75", "master": "88"}.get(quality_tier, "75")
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
                "master": {"720p": "20M", "1080p": "40M", "4k": "85M"},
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
            cq = {"balanced": "22", "high": "18", "master": "13"}.get(quality_tier, "18")
            return (["-c:v", "hevc_nvenc", "-preset", "p5", "-cq", cq, "-tag:v", "hvc1"], "GPU HEVC NVENC")
        crf = {"balanced": "22", "high": "18", "master": "14"}.get(quality_tier, "18")
        preset = {"balanced": "fast", "high": "medium", "master": "slow"}.get(quality_tier, "medium")
        return (
            ["-c:v", "libx265", "-preset", preset, "-crf", crf, "-pix_fmt", "yuv420p10le", "-tag:v", "hvc1"],
            f"CPU libx265 10-bit (CRF {crf})",
        )

    if use_hw and hw_h264 == "h264_videotoolbox":
        if vt_qscale:
            q_val = {"balanced": "64", "high": "75", "master": "88"}.get(quality_tier, "75")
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
            "master": {"720p": "22M", "1080p": "42M", "4k": "85M"},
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
        cq = {"balanced": "22", "high": "18", "master": "13"}.get(quality_tier, "18")
        return (["-c:v", "h264_nvenc", "-preset", "p5", "-cq", cq, "-pix_fmt", "yuv420p"], "GPU H.264 NVENC")

    if use_hw and hw_h264 == "h264_qsv":
        gq = {"balanced": "22", "high": "18", "master": "14"}.get(quality_tier, "18")
        return (["-c:v", "h264_qsv", "-global_quality", gq, "-pix_fmt", "yuv420p"], "GPU H.264 QSV")

    crf = {"balanced": "21", "high": "18", "master": "13"}.get(quality_tier, "18")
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


def _build_studio_effect_filters(
    items: list[StudioEffectItem],
    has_frei0r: bool,
) -> list[str]:
    filters: list[str] = []
    for fx in items:
        if not fx.enabled:
            continue
        k = max(0.05, min(1.0, float(fx.intensity)))
        spd = max(0.2, min(3.0, float(fx.speed)))
        enable = ""
        if fx.end > fx.start:
            enable = f":enable='between(t,{fx.start:.3f},{fx.end:.3f})'"

        if fx.type == "gaussian_blur":
            sigma = max(1.0, k * 14.0)
            filters.append(f"gblur=sigma={sigma:.2f}{enable}")
        elif fx.type == "motion_blur":
            steps = max(2, int(round(3 + k * 7)))
            filters.append(f"tmix=frames={steps}:weights='{' '.join(['1'] * steps)}'{enable}")
        elif fx.type == "glow":
            if has_frei0r:
                filters.append(f"frei0r=filter_name=glow:filter_params='{k:.2f}'{enable}")
            else:
                filters.append(f"eq=brightness={(0.05 * k):.3f}:contrast={(1.0 + 0.14 * k):.3f}{enable}")
        elif fx.type == "rgb_split":
            shift = max(2, int(round(k * 14)))
            filters.append(f"rgbashift=rh=-{shift}:bh={shift}:rv={shift // 2}{enable}")
        elif fx.type == "chromatic_aberration":
            shift = max(1, int(round(k * 7)))
            filters.append(f"rgbashift=rh=-{shift}:bh={shift}{enable}")
        elif fx.type == "film_grain":
            strength = max(4, int(round(k * 28)))
            filters.append(f"noise=alls={strength}:allf=t+u{enable}")
        elif fx.type == "vhs":
            shift = max(1, int(round(k * 6)))
            filters.append(f"rgbashift=rh=-{shift}:bh={shift},noise=alls={int(6 + k * 14)}:allf=t{enable}")
        elif fx.type == "glitch":
            shift = max(4, int(round(k * 24)))
            filters.append(f"rgbashift=rh=-{shift}:bh={shift}:rv={shift},noise=alls={int(8 + k * 20)}:allf=t{enable}")
        elif fx.type == "camera_shake":
            amp = max(2.0, k * 14.0)
            filters.append(
                f"crop=iw-{int(amp*2)}:ih-{int(amp*2)}:"
                f"'{amp:.1f}+{amp:.1f}*sin(t*{35*spd:.1f})':'{amp:.1f}+{amp:.1f}*cos(t*{43*spd:.1f})',"
                f"scale=iw+{int(amp*2)}:ih+{int(amp*2)}:flags=lanczos{enable}"
            )
        elif fx.type == "zoom_pulse":
            amp = k * 0.12
            filters.append(
                f"crop=iw/(1+{amp:.3f}*0.5*(1+sin(t*{4.2*spd:.2f}))):ih/(1+{amp:.3f}*0.5*(1+sin(t*{4.2*spd:.2f}))),"
                f"scale=iw:ih:flags=lanczos{enable}"
            )
        elif fx.type == "light_leak":
            filters.append(f"eq=brightness={(0.08 * k):.3f}:saturation={(1.0 + 0.25 * k):.3f}{enable}")
    return filters


def _color_filter_chain(
    adj: VideoAdjustments,
    white_balance: Optional[WhiteBalanceSettings] = None,
) -> list[str]:
    filters: list[str] = []
    brightness = adj.brightness
    contrast = adj.contrast
    saturation = adj.saturation

    wb_flt = build_white_balance_filter(white_balance)
    if wb_flt:
        filters.append(wb_flt)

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

    if adj.detail_enhance:
        filters.append("hqdn3d=1.2:1.2:3:3,unsharp=5:5:0.45:3:3:0.15")

    return filters


def _punch_in_suffix(idx: int, src_w: int, src_h: int, enabled: bool, scale: float) -> str:
    if not enabled or idx % 2 == 0 or scale <= 1.01:
        return ""
    z = max(1.02, min(1.2, float(scale)))
    cw = max(16, int(round(src_w / z)))
    ch = max(16, int(round(src_h / z)))
    cw -= cw % 2
    ch -= ch % 2
    cx = max(0, (src_w - cw) // 2)
    cy = max(0, (src_h - ch) // 2)
    return f",crop={cw}:{ch}:{cx}:{cy},scale={src_w}:{src_h}:flags=lanczos,setsar=1"


def _build_seamless_audio_chain(
    keep_ranges: list[TimeRange],
    duration: float,
    crossfade_sec: float,
    filter_parts: list[str],
    audio_src_ref: str = "0:a",
) -> str:
    """
    Joins kept/reordered/copied audio segments with click-free triangular crossfades.
    Handles both monotonic cuts (`nxt.start >= curr.end`) and reordered/pasted jumps
    (`nxt.start < curr.end`) by borrowing safe padding from the untouched source stream.
    """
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
        curr_dur = curr.end - curr.start
        nxt_dur = nxt.end - nxt.start
        if nxt.start >= curr.end:
            avail_pad = (nxt.start - curr.end) / 2.0
        else:
            avail_pad = min(max(0.0, duration - curr.end), max(0.0, nxt.start))
        half = min(crossfade_sec / 2.0, avail_pad, curr_dur / 4.0, nxt_dur / 4.0)
        half_overlaps.append(round(half, 4) if half >= 0.006 else 0.0)

    for idx, seg in enumerate(keep_ranges):
        left_pad = half_overlaps[idx - 1] if idx > 0 else 0.0
        right_pad = half_overlaps[idx] if idx < n_segs - 1 else 0.0
        a_start = max(0.0, seg.start - left_pad)
        a_end = min(duration, seg.end + right_pad)
        seg_parts = [
            f"atrim=start={a_start:.4f}:end={a_end:.4f}",
            "asetpts=PTS-STARTPTS",
        ]
        # Add a tiny 4ms de-click fade on any hard boundary that couldn't crossfade
        seg_len = max(0.01, a_end - a_start)
        if idx > 0 and left_pad < 0.006 and seg_len > 0.02:
            seg_parts.append("afade=t=in:st=0:d=0.004")
        if idx < n_segs - 1 and right_pad < 0.006 and seg_len > 0.02:
            seg_parts.append(f"afade=t=out:st={max(0.0, seg_len - 0.004):.4f}:d=0.004")
        filter_parts.append(f"[{audio_src_ref}]{','.join(seg_parts)}[a{idx}]")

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


def _extract_trimmed_intermediate(
    input_video: Path,
    trimmed_path: Path,
    keep_ranges: list[TimeRange],
    ffmpeg_bin: str,
    script_flag: str,
    high_prec: bool,
    job_id: Optional[str],
) -> Path:
    parts: list[str] = []
    inputs: list[str] = []
    for idx, seg in enumerate(keep_ranges):
        parts.append(f"[0:v]trim=start={seg.start:.4f}:end={seg.end:.4f},setpts=PTS-STARTPTS[v{idx}]")
        parts.append(f"[0:a]atrim=start={seg.start:.4f}:end={seg.end:.4f},asetpts=PTS-STARTPTS[a{idx}]")
        inputs.append(f"[v{idx}][a{idx}]")
    parts.append(f"{''.join(inputs)}concat=n={len(keep_ranges)}:v=1:a=1[vout][aout]")

    script = trimmed_path.with_suffix(".txt")
    script.write_text(";\n".join(parts), encoding="utf-8")
    crf = "10" if high_prec else "15"
    total_keep = sum(r.end - r.start for r in keep_ranges)
    try:
        cmd = [
            ffmpeg_bin, "-y", "-v", "error", "-i", str(input_video),
            script_flag, str(script),
            "-map", "[vout]", "-map", "[aout]?",
            "-c:v", "libx264", "-preset", "ultrafast", "-crf", crf, "-pix_fmt", "yuv420p",
            "-c:a", "pcm_s16le", "-ar", "48000",
            str(trimmed_path),
        ]
        run_ffmpeg_with_progress(
            cmd=cmd,
            total_duration=total_keep,
            job_id=job_id,
            progress_start=0.0,
            progress_end=12.0,
            stage="Pre-trimming active spans for AI FX",
        )
        return trimmed_path
    except Exception:
        trimmed_path.unlink(missing_ok=True)
        return input_video
    finally:
        script.unlink(missing_ok=True)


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
    video_fx: Optional[VideoFxSettings] = None,
    speed_ramps: Optional[list[SpeedRampSegment]] = None,
    zoom_cues: Optional[list[ZoomCue]] = None,
    voiceover_tracks: Optional[list[VoiceoverTrack]] = None,
    white_balance: Optional[WhiteBalanceSettings] = None,
    product_tags: Optional[list[ProductTagOverlay]] = None,
    pip_overlays: Optional[list[PipOverlayItem]] = None,
    clip_sequence: Optional[list[ClipSequenceItem]] = None,
    project_dir: Optional[Path] = None,
    job_id: Optional[str] = None,
    progress_start: float = 0.0,
    progress_end: float = 100.0,
    on_fraction: Optional[Callable[[float, str], None]] = None,
    skip_inpaint_pass: bool = False,
    skip_fx_pass: bool = False,
) -> Path:
    caps = get_ffmpeg_capabilities()
    ffmpeg_bin = caps["ffmpeg_bin"]
    has_libass = caps["has_libass"]
    has_frei0r = bool(caps.get("has_frei0r"))
    script_flag = caps["filter_flag"]

    w_end = duration if window_end is None else min(duration, window_end)
    min_keep = max(0.0, min(1.0, adjustments.min_keep_duration))
    has_custom_sequence = bool(clip_sequence)
    keep_ranges = resolve_keep_ranges_with_sequence(
        window_start,
        w_end,
        cut_ranges,
        clip_sequence=clip_sequence,
        min_keep_duration=min_keep,
    )
    if not keep_ranges:
        raise ValueError("All video segments are deleted. Keep at least one clip to export.")

    try:
        src_probe = probe_video(input_video)
    except Exception:
        src_probe = {}
    src_is_hdr = bool(src_probe.get("is_hdr", False))
    src_trc = str(src_probe.get("color_transfer") or "")

    regions = removal_regions or []
    active_inpaint = [r for r in regions if r.enabled and r.points and r.method != "delogo"]
    active_delogo = [
        r for r in regions if r.enabled and r.points and (r.method == "delogo" or not HAS_OPENCV)
    ]

    active_ramps = [r for r in (speed_ramps or []) if r.enabled and r.end > r.start + 0.05]
    active_zooms = [z for z in (zoom_cues or []) if z.enabled and z.end > z.start + 0.08 and z.scale > 1.02]
    active_tags = [
        t for t in (product_tags or [])
        if t.enabled and t.end > t.start + 0.05 and (t.brand.strip() or t.product.strip() or t.shade.strip())
    ]
    active_pips = [p for p in (pip_overlays or []) if p.enabled and p.end > p.start + 0.05 and p.filename]

    asset_base_dir = project_dir if project_dir is not None else input_video.parent
    resolved_vos: list[tuple[VoiceoverTrack, Path]] = []
    for vo in (voiceover_tracks or []):
        if not vo.enabled or not vo.filename:
            continue
        vp = asset_base_dir / Path(vo.filename).name
        if vp.exists():
            resolved_vos.append((vo, vp))
    mute_orig_by_vo = any(vo.mute_original for vo, _ in resolved_vos)

    effective_input = input_video
    temp_trimmed_path: Optional[Path] = None
    temp_inpaint_path: Optional[Path] = None
    temp_fx_path: Optional[Path] = None
    temp_denoised_wav: Optional[Path] = None
    temp_overlay_dir: Optional[Path] = None
    render_p_start = progress_start
    high_prec = bool(adjustments.high_precision_ai or adjustments.quality_tier == "master")

    do_inpaint = bool(active_inpaint and HAS_OPENCV and not skip_inpaint_pass)
    do_fx = bool(has_active_fx(video_fx) and HAS_OPENCV and not skip_fx_pass)
    active_keep_ranges = keep_ranges

    total_span = max(0.1, w_end - window_start)
    kept_span = sum(r.end - r.start for r in keep_ranges)
    if (
        (do_inpaint or do_fx)
        and has_audio
        and not has_custom_sequence
        and not active_ramps
        and not active_zooms
        and not active_tags
        and not active_pips
        and kept_span < total_span * 0.85
        and len(keep_ranges) <= 40
    ):
        candidate_trim = output_video.with_suffix(".trimmed.mp4")
        trimmed = _extract_trimmed_intermediate(
            input_video=input_video,
            trimmed_path=candidate_trim,
            keep_ranges=keep_ranges,
            ffmpeg_bin=ffmpeg_bin,
            script_flag=script_flag,
            high_prec=high_prec,
            job_id=job_id,
        )
        if trimmed != input_video and trimmed.exists():
            temp_trimmed_path = trimmed
            effective_input = trimmed
            cursor = 0.0
            rebased: list[TimeRange] = []
            for r in keep_ranges:
                d = r.end - r.start
                rebased.append(TimeRange(start=round(cursor, 3), end=round(cursor + d, 3)))
                cursor += d
            active_keep_ranges = rebased
            keep_ranges = rebased
            duration = cursor
            window_start = 0.0
            w_end = cursor
            render_p_start = min(progress_end, progress_start + 12.0)

    if do_inpaint:
        share = 0.30 if do_fx else 0.45
        mid_progress = render_p_start + (progress_end - render_p_start) * share
        temp_inpaint_path = output_video.with_suffix(".inpaint.mp4")
        effective_input = apply_object_removal_pass(
            input_video=effective_input,
            output_video=temp_inpaint_path,
            regions=active_inpaint,
            ffmpeg_bin=ffmpeg_bin,
            job_id=job_id,
            progress_start=render_p_start,
            progress_end=mid_progress,
            high_precision=high_prec,
        )
        render_p_start = mid_progress

    if do_fx and video_fx is not None:
        mid_progress = render_p_start + (progress_end - render_p_start) * (0.62 if do_inpaint else 0.42)
        temp_fx_path = output_video.with_suffix(".fx.mp4")
        effective_input = apply_fx_pass(
            input_video=effective_input,
            output_video=temp_fx_path,
            fx=video_fx,
            ffmpeg_bin=ffmpeg_bin,
            job_id=job_id,
            progress_start=render_p_start,
            progress_end=mid_progress,
            high_precision=high_prec,
        )
        render_p_start = mid_progress

    use_external_denoise = bool(
        has_audio
        and not mute_orig_by_vo
        and audio.denoise
        and audio.denoise_mode in ("neural", "studio")
        and (HAS_NOISEREDUCE or HAS_DEEPFILTER)
    )
    if use_external_denoise:
        candidate_wav = output_video.with_suffix(".clean.wav")
        cleaned_wav = isolate_voice_studio(
            input_video=effective_input,
            out_wav=candidate_wav,
            ffmpeg_bin=ffmpeg_bin,
            mode=audio.denoise_mode,
            strength=audio.denoise_strength,
            job_id=job_id,
        )
        if cleaned_wav is not None and cleaned_wav.exists():
            temp_denoised_wav = cleaned_wav
        else:
            use_external_denoise = False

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

    vo_input_indices: list[tuple[VoiceoverTrack, Path, int]] = []
    for vo, vp in resolved_vos:
        vo_input_indices.append((vo, vp, next_idx))
        next_idx += 1

    audio_src_ref = f"{clean_audio_idx}:a" if clean_audio_idx is not None else "0:a"

    out_w, out_h = _resolve_target_dimensions(src_width, src_height, adjustments.aspect_ratio, resolution)
    speed = max(0.25, min(4.0, adjustments.speed))
    cut_style = adjustments.cut_style
    crossfade_sec = max(0.0, min(0.25, adjustments.cut_crossfade_ms / 1000.0))
    norm_fps = int(round(max(24.0, min(60.0, src_fps or 30.0))))

    is_10bit_out = adjustments.video_codec in ("hevc_10bit", "prores")
    working_pix_fmt = "yuv420p10le" if is_10bit_out else "yuv420p"
    preserve_hdr = bool(src_is_hdr and adjustments.hdr_mode == "preserve_hdr" and is_10bit_out)
    apply_hdr_tonemap = bool(
        src_is_hdr
        and adjustments.hdr_mode == "auto_tonemap"
        and caps.get("has_zscale")
        and caps.get("has_tonemap")
        and temp_inpaint_path is None
        and temp_fx_path is None
    )

    filter_parts: list[str] = []
    join_overlaps: list[float] = []
    n_segs = len(active_keep_ranges)
    ramp_pieces = split_keep_ranges_with_ramps(active_keep_ranges, active_ramps, global_speed=speed)
    used_piecewise_ramps = bool(active_ramps and ramp_pieces)
    include_orig_audio = bool(has_audio and not mute_orig_by_vo)
    v_branch_count = len(ramp_pieces) if used_piecewise_ramps else n_segs

    v_pre: list[str] = []
    if active_delogo:
        v_pre.extend(build_ffmpeg_delogo_filters(active_delogo, src_width, src_height))
    if apply_hdr_tonemap:
        v_pre.append(
            f"zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,"
            f"tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format={working_pix_fmt}"
        )

    if v_pre:
        if v_branch_count > 1:
            split_pads = "".join(f"[vpre{i}]" for i in range(v_branch_count))
            filter_parts.append(f"[0:v]{','.join(v_pre)},split={v_branch_count}{split_pads}")
        else:
            filter_parts.append(f"[0:v]{','.join(v_pre)}[vpre]")

    def _src_v_pad(idx: int) -> str:
        if not v_pre:
            return "0:v"
        return f"vpre{idx}" if v_branch_count > 1 else "vpre"

    punch_enabled = bool(adjustments.auto_punch_in and n_segs > 1)
    punch_scale = float(adjustments.punch_in_scale)

    if used_piecewise_ramps:
        concat_inputs: list[str] = []
        for idx, p in enumerate(ramp_pieces):
            p_start = p["start"]
            p_end = p["end"]
            p_spd = p["speed"]
            p_out_dur = max(0.02, (p_end - p_start) / p_spd)
            punch = _punch_in_suffix(idx, src_width, src_height, punch_enabled, punch_scale)
            pts_expr = f"(PTS-STARTPTS)/{p_spd:.4f}" if abs(p_spd - 1.0) > 0.01 else "PTS-STARTPTS"
            filter_parts.append(
                f"[{_src_v_pad(idx)}]trim=start={p_start:.4f}:end={p_end:.4f}{punch},setpts={pts_expr}[v{idx}]"
            )
            concat_inputs.append(f"[v{idx}]")
            if include_orig_audio:
                if p["mute_audio"]:
                    filter_parts.append(
                        f"anullsrc=r=48000:cl=stereo,atrim=duration={p_out_dur:.4f},asetpts=PTS-STARTPTS[a{idx}]"
                    )
                else:
                    a_seg_parts = [
                        f"atrim=start={p_start:.4f}:end={p_end:.4f}",
                        "asetpts=PTS-STARTPTS",
                        "aformat=sample_rates=48000:channel_layouts=stereo",
                    ]
                    if abs(p_spd - 1.0) > 0.01:
                        a_seg_parts.append(_build_atempo_chain(p_spd))
                    declick = min(0.008, p_out_dur / 4.0)
                    if declick >= 0.003:
                        st_out_a = max(0.0, p_out_dur - declick)
                        a_seg_parts.append(f"afade=t=in:st=0:d={declick:.4f}")
                        a_seg_parts.append(f"afade=t=out:st={st_out_a:.4f}:d={declick:.4f}")
                    filter_parts.append(f"[{audio_src_ref}]{','.join(a_seg_parts)}[a{idx}]")
                concat_inputs.append(f"[a{idx}]")

        if include_orig_audio:
            filter_parts.append(f"{''.join(concat_inputs)}concat=n={len(ramp_pieces)}:v=1:a=1[vcat][acat]")
        else:
            filter_parts.append(f"{''.join(concat_inputs)}concat=n={len(ramp_pieces)}:v=1:a=0[vcat]")
        effective_duration = ramp_pieces[-1]["out_end"] if ramp_pieces else 0.1
    else:
        if n_segs == 1:
            seg = active_keep_ranges[0]
            filter_parts.append(
                f"[{_src_v_pad(0)}]trim=start={seg.start:.4f}:end={seg.end:.4f},setpts=PTS-STARTPTS[vcat]"
            )
            if include_orig_audio:
                filter_parts.append(
                    f"[{audio_src_ref}]atrim=start={seg.start:.4f}:end={seg.end:.4f},asetpts=PTS-STARTPTS[acat]"
                )
            total_pre_speed = seg.end - seg.start
        elif cut_style == "dissolve" and crossfade_sec >= 0.03:
            for idx, seg in enumerate(active_keep_ranges):
                punch = _punch_in_suffix(idx, src_width, src_height, punch_enabled, punch_scale)
                filter_parts.append(
                    f"[{_src_v_pad(idx)}]trim=start={seg.start:.4f}:end={seg.end:.4f}{punch},"
                    f"fps={norm_fps},format={working_pix_fmt},settb=AVTB,setpts=PTS-STARTPTS[v{idx}]"
                )
                if include_orig_audio:
                    filter_parts.append(
                        f"[{audio_src_ref}]atrim=start={seg.start:.4f}:end={seg.end:.4f},asetpts=PTS-STARTPTS[a{idx}]"
                    )

            v_prev = "v0"
            a_prev = "a0"
            running_dur = active_keep_ranges[0].end - active_keep_ranges[0].start

            for idx in range(1, n_segs):
                seg_dur = active_keep_ranges[idx].end - active_keep_ranges[idx].start
                d = round(min(crossfade_sec, running_dur / 3.0, seg_dur / 3.0), 4)
                v_out = "vcat" if idx == n_segs - 1 else f"vx{idx}"
                a_out = "acat" if idx == n_segs - 1 else f"ax{idx}"

                if d >= 0.03:
                    offset = round(max(0.0, running_dur - d), 4)
                    filter_parts.append(
                        f"[{v_prev}][v{idx}]xfade=transition=fade:duration={d:.4f}:offset={offset:.4f}[{v_out}]"
                    )
                    if include_orig_audio:
                        filter_parts.append(
                            f"[{a_prev}][a{idx}]acrossfade=d={d:.4f}:c1=tri:c2=tri[{a_out}]"
                        )
                    running_dur = running_dur + seg_dur - d
                    join_overlaps.append(d)
                else:
                    filter_parts.append(f"[{v_prev}][v{idx}]concat=n=2:v=1:a=0[{v_out}]")
                    if include_orig_audio:
                        filter_parts.append(f"[{a_prev}][a{idx}]concat=n=2:v=0:a=1[{a_out}]")
                    running_dur = running_dur + seg_dur
                    join_overlaps.append(0.0)

                v_prev = v_out
                a_prev = a_out

            total_pre_speed = running_dur
        elif cut_style == "seamless" and include_orig_audio and crossfade_sec >= 0.012:
            v_inputs: list[str] = []
            for idx, seg in enumerate(active_keep_ranges):
                punch = _punch_in_suffix(idx, src_width, src_height, punch_enabled, punch_scale)
                filter_parts.append(
                    f"[{_src_v_pad(idx)}]trim=start={seg.start:.4f}:end={seg.end:.4f}{punch},setpts=PTS-STARTPTS[v{idx}]"
                )
                v_inputs.append(f"[v{idx}]")
            filter_parts.append(f"{''.join(v_inputs)}concat=n={n_segs}:v=1:a=0[vcat]")
            _build_seamless_audio_chain(
                active_keep_ranges, duration, crossfade_sec, filter_parts, audio_src_ref=audio_src_ref
            )
            total_pre_speed = sum(r.end - r.start for r in active_keep_ranges)
        else:
            concat_inputs_std: list[str] = []
            for idx, seg in enumerate(active_keep_ranges):
                seg_dur = seg.end - seg.start
                punch = _punch_in_suffix(idx, src_width, src_height, punch_enabled, punch_scale)
                filter_parts.append(
                    f"[{_src_v_pad(idx)}]trim=start={seg.start:.4f}:end={seg.end:.4f}{punch},setpts=PTS-STARTPTS[v{idx}]"
                )
                concat_inputs_std.append(f"[v{idx}]")
                if include_orig_audio:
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
                    concat_inputs_std.append(f"[a{idx}]")

            if include_orig_audio:
                filter_parts.append(f"{''.join(concat_inputs_std)}concat=n={n_segs}:v=1:a=1[vcat][acat]")
            else:
                filter_parts.append(f"{''.join(concat_inputs_std)}concat=n={n_segs}:v=1:a=0[vcat]")
            total_pre_speed = sum(r.end - r.start for r in active_keep_ranges)

        effective_duration = total_pre_speed / speed

    v_label = "vcat"

    if not used_piecewise_ramps and abs(speed - 1.0) > 0.01:
        filter_parts.append(f"[{v_label}]setpts=PTS/{speed:.4f}[vspd]")
        v_label = "vspd"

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

    if active_zooms:
        mapped_zooms = remap_zoom_cues_to_output(
            active_zooms, ramp_pieces, join_overlaps=join_overlaps or None
        )
        zoompan_flt = build_zoompan_filter(mapped_zooms, out_w=out_w, out_h=out_h, fps=norm_fps)
        if zoompan_flt:
            filter_parts.append(
                f"[{v_label}]fps={norm_fps},{zoompan_flt},format={working_pix_fmt},setsar=1[vzoom]"
            )
            v_label = "vzoom"

    v_post: list[str] = _color_filter_chain(adjustments, white_balance=white_balance)
    if video_fx and video_fx.studio_effects and temp_trimmed_path is None:
        v_post.extend(_build_studio_effect_filters(video_fx.studio_effects, has_frei0r))

    if adjustments.fade_in > 0.05:
        v_post.append(f"fade=t=in:st=0:d={adjustments.fade_in:.2f}")
    if adjustments.fade_out > 0.05 and effective_duration > adjustments.fade_out:
        st_out = max(0.0, effective_duration - adjustments.fade_out)
        v_post.append(f"fade=t=out:st={st_out:.2f}:d={adjustments.fade_out:.2f}")

    if v_post:
        filter_parts.append(f"[{v_label}]{','.join(v_post)}[vgraded]")
        v_label = "vgraded"

    # Render PiP Screenshots & Product Callout Tag PNGs (supports moved & duplicated clips)
    overlay_inputs: list[tuple[Path, int, int, list[tuple[float, float]]]] = []
    if active_pips or active_tags:
        temp_overlay_dir = output_video.parent / f".ovl_{output_video.stem}"
        temp_overlay_dir.mkdir(parents=True, exist_ok=True)

        for idx, pip in enumerate(active_pips):
            src_img = asset_base_dir / Path(pip.filename).name
            if not src_img.exists():
                continue
            occurrences = remap_intervals_to_output(
                pip.start, pip.end, ramp_pieces, join_overlaps=join_overlaps or None
            )
            if not occurrences:
                continue
            png_path, ox, oy = render_pip_overlay_png(
                pip, src_img, out_w, out_h, temp_overlay_dir / f"pip_{idx}.png"
            )
            overlay_inputs.append((png_path, ox, oy, occurrences))

        for idx, tag in enumerate(active_tags):
            occurrences = remap_intervals_to_output(
                tag.start, tag.end, ramp_pieces, join_overlaps=join_overlaps or None
            )
            if not occurrences:
                continue
            png_path, ox, oy = render_product_tag_png(
                tag, out_w, out_h, temp_overlay_dir / f"tag_{idx}.png"
            )
            overlay_inputs.append((png_path, ox, oy, occurrences))

    overlay_input_paths: list[Path] = []
    for idx, (png_path, ox, oy, occurrences) in enumerate(overlay_inputs):
        ov_idx = next_idx
        next_idx += 1
        overlay_input_paths.append(png_path)
        next_lbl = f"vovl{idx}"
        enable_expr = "+".join(f"between(t,{s_out:.3f},{e_out:.3f})" for s_out, e_out in occurrences)
        filter_parts.append(
            f"[{v_label}][{ov_idx}:v]overlay=x={ox}:y={oy}:enable='{enable_expr}'[{next_lbl}]"
        )
        v_label = next_lbl

    ass_path: Optional[Path] = None
    png_sub_dir: Optional[Path] = None
    png_manifest_path: Optional[Path] = None
    png_overlay_y = 0

    if burn_subtitles and subtitle_style.enabled and subtitles:
        remapped = remap_subtitles_with_pieces(
            subtitles, ramp_pieces, join_overlaps=join_overlaps or None
        )
        if remapped:
            if has_libass:
                ass_path = output_video.with_suffix(".ass")
                write_ass_file(remapped, subtitle_style, ass_path, play_res_x=out_w, play_res_y=out_h)
                filter_parts.append(f"[{v_label}]ass=filename='{_escape_ffmpeg_path(ass_path)}'[vout]")
                v_label = "vout"
            else:
                png_sub_dir = output_video.parent / f".subs_{output_video.stem}"
                built = build_png_subtitle_concat(
                    remapped, subtitle_style, png_sub_dir, out_w=out_w, out_h=out_h
                )
                if built is not None:
                    png_manifest_path, png_overlay_y = built

    if png_manifest_path is not None:
        sub_input_idx = next_idx
        next_idx += 1
        filter_parts.append(
            f"[{v_label}][{sub_input_idx}:v]overlay=x=0:y={png_overlay_y}:eof_action=pass[vsub]"
        )
        v_label = "vsub"

    a_label: Optional[str] = None
    if include_orig_audio:
        a_chain: list[str] = []
        if not used_piecewise_ramps and abs(speed - 1.0) > 0.01:
            a_chain.append(_build_atempo_chain(speed))
        if audio.denoise and not use_external_denoise:
            a_chain.append("afftdn=nf=-25")
        if audio.vocal_polish:
            a_chain.extend(build_vocal_polish_filters())
        if audio.normalize:
            if audio.two_pass_loudnorm:
                measure_src = temp_denoised_wav if temp_denoised_wav is not None else effective_input
                pre_for_measure = build_vocal_polish_filters() if audio.vocal_polish else []
                a_chain.append(
                    build_two_pass_loudnorm_filter(
                        audio_source=measure_src,
                        ffmpeg_bin=ffmpeg_bin,
                        target_lufs=audio.target_lufs,
                        pre_filters=pre_for_measure,
                        job_id=job_id,
                    )
                )
            else:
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

    if vo_input_indices:
        vo_labels: list[str] = []
        for idx, (vo, _vp, inp_idx) in enumerate(vo_input_indices):
            delay_ms = max(0, int(round(vo.start_time * 1000.0)))
            vo_chain = ["aformat=sample_rates=48000:channel_layouts=stereo"]
            if audio.denoise:
                vo_chain.append("afftdn=nf=-25")
            if audio.vocal_polish:
                vo_chain.extend(build_vocal_polish_filters())
            if audio.normalize:
                target_i = max(-24.0, min(-10.0, float(audio.target_lufs)))
                vo_chain.append(f"loudnorm=I={target_i:.1f}:TP=-1.5:LRA=11")
            if abs(vo.volume - 1.0) > 0.01:
                vo_chain.append(f"volume={vo.volume:.2f}")
            if delay_ms > 0:
                vo_chain.append(f"adelay={delay_ms}|{delay_ms}")
            vo_chain.append(f"apad=whole_dur={effective_duration:.3f}")
            vo_chain.append(f"atrim=start=0:end={effective_duration:.3f}")
            vo_chain.append("asetpts=PTS-STARTPTS")
            lbl = f"avo{idx}"
            filter_parts.append(f"[{inp_idx}:a]{','.join(vo_chain)}[{lbl}]")
            vo_labels.append(lbl)

        if len(vo_labels) == 1:
            vo_combined = vo_labels[0]
        else:
            inputs_str = "".join(f"[{l}]" for l in vo_labels)
            filter_parts.append(
                f"{inputs_str}amix=inputs={len(vo_labels)}:duration=longest:dropout_transition=1:normalize=0[avomix]"
            )
            vo_combined = "avomix"

        if a_label:
            filter_parts.append(
                f"[{a_label}]aformat=sample_rates=48000:channel_layouts=stereo[aorig_pad]"
            )
            filter_parts.append(
                f"[aorig_pad][{vo_combined}]amix=inputs=2:duration=first:dropout_transition=2:normalize=0[avoice_all]"
            )
            a_label = "avoice_all"
        else:
            a_label = vo_combined

    if use_music and music_idx is not None:
        filter_parts.append(
            f"[{music_idx}:a]atrim=start=0:end={effective_duration:.3f},asetpts=PTS-STARTPTS,"
            f"aformat=sample_rates=48000:channel_layouts=stereo,"
            f"volume={audio.music_volume:.2f}[abgm]"
        )
        if a_label:
            if audio.music_ducking and caps.get("has_sidechaincompress"):
                filter_parts.append(
                    f"[{a_label}]aformat=sample_rates=48000:channel_layouts=stereo,asplit=2[avoice][asc]"
                )
                filter_parts.append(
                    "[abgm][asc]sidechaincompress=threshold=0.03:ratio=6:attack=25:release=350:makeup=1[abgm_duck]"
                )
                filter_parts.append(
                    "[avoice][abgm_duck]amix=inputs=2:duration=first:dropout_transition=2:normalize=0[amix]"
                )
            else:
                filter_parts.append(
                    f"[{a_label}][abgm]amix=inputs=2:duration=first:dropout_transition=2:normalize=0[amix]"
                )
            a_label = "amix"
        else:
            a_label = "abgm"

    filter_script = output_video.with_suffix(".filter.txt")
    filter_script.write_text(";\n".join(filter_parts), encoding="utf-8")

    is_prores = adjustments.video_codec == "prores"
    a_bitrate = adjustments.audio_bitrate or "256k"

    if preserve_hdr:
        out_trc = src_trc if src_trc in ("arib-std-b67", "smpte2084") else "arib-std-b67"
        color_tag_args = [
            "-colorspace", "bt2020nc",
            "-color_primaries", "bt2020",
            "-color_trc", out_trc,
        ]
    else:
        color_tag_args = [
            "-colorspace", "bt709",
            "-color_primaries", "bt709",
            "-color_trc", "bt709",
        ]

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
        for _vo, vp, _inp_idx in vo_input_indices:
            c.extend(["-i", str(vp)])
        for png_p in overlay_input_paths:
            c.extend(["-i", str(png_p)])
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
        c.extend(color_tag_args)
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
        if temp_overlay_dir and temp_overlay_dir.exists():
            shutil.rmtree(temp_overlay_dir, ignore_errors=True)
        if temp_trimmed_path and temp_trimmed_path.exists():
            temp_trimmed_path.unlink(missing_ok=True)
        if temp_inpaint_path and temp_inpaint_path.exists():
            temp_inpaint_path.unlink(missing_ok=True)
        if temp_fx_path and temp_fx_path.exists():
            temp_fx_path.unlink(missing_ok=True)
        if temp_denoised_wav and temp_denoised_wav.exists():
            temp_denoised_wav.unlink(missing_ok=True)

    return output_video
