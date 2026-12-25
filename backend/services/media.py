from __future__ import annotations

import json
import math
import re
import shutil
import struct
import subprocess
import sys
from pathlib import Path
from typing import Optional

_HAS_ZSCALE_TONEMAP_CACHE: Optional[bool] = None
_FFMPEG_BIN_CACHE: Optional[str] = None
_FFPROBE_BIN_CACHE: Optional[str] = None


def _get_ffmpeg_bin() -> str:
    global _FFMPEG_BIN_CACHE
    if _FFMPEG_BIN_CACHE is not None:
        return _FFMPEG_BIN_CACHE
    for candidate in (
        "/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg",
        "/usr/local/opt/ffmpeg-full/bin/ffmpeg",
    ):
        if Path(candidate).exists():
            _FFMPEG_BIN_CACHE = candidate
            return _FFMPEG_BIN_CACHE
    _FFMPEG_BIN_CACHE = shutil.which("ffmpeg") or "ffmpeg"
    return _FFMPEG_BIN_CACHE


def _get_ffprobe_bin() -> str:
    global _FFPROBE_BIN_CACHE
    if _FFPROBE_BIN_CACHE is not None:
        return _FFPROBE_BIN_CACHE
    for candidate in (
        "/opt/homebrew/opt/ffmpeg-full/bin/ffprobe",
        "/usr/local/opt/ffmpeg-full/bin/ffprobe",
    ):
        if Path(candidate).exists():
            _FFPROBE_BIN_CACHE = candidate
            return _FFPROBE_BIN_CACHE
    _FFPROBE_BIN_CACHE = shutil.which("ffprobe") or "ffprobe"
    return _FFPROBE_BIN_CACHE


def _has_zscale_tonemap() -> bool:
    global _HAS_ZSCALE_TONEMAP_CACHE
    if _HAS_ZSCALE_TONEMAP_CACHE is not None:
        return _HAS_ZSCALE_TONEMAP_CACHE
    try:
        out = subprocess.run(
            [_get_ffmpeg_bin(), "-hide_banner", "-filters"],
            capture_output=True,
            text=True,
            timeout=8,
        ).stdout
        _HAS_ZSCALE_TONEMAP_CACHE = bool(re.search(r"\bzscale\b", out) and re.search(r"\btonemap\b", out))
    except Exception:
        _HAS_ZSCALE_TONEMAP_CACHE = False
    return _HAS_ZSCALE_TONEMAP_CACHE


def probe_video(video_path: Path) -> dict:
    """Extracts video metadata (duration, dimensions, fps, audio, codecs, HDR color tags) via ffprobe."""
    cmd = [
        _get_ffprobe_bin(),
        "-v", "quiet",
        "-print_format", "json",
        "-show_format",
        "-show_streams",
        str(video_path),
    ]
    result = subprocess.run(cmd, capture_output=True, text=True, check=True)
    data = json.loads(result.stdout)

    video_stream = next(
        (
            s
            for s in data.get("streams", [])
            if s.get("codec_type") == "video" and not s.get("disposition", {}).get("attached_pic")
        ),
        None,
    )
    audio_stream = next((s for s in data.get("streams", []) if s.get("codec_type") == "audio"), None)
    if not video_stream:
        raise ValueError("Uploaded file does not contain a valid video stream.")

    fmt = data.get("format", {})
    duration = float(fmt.get("duration") or video_stream.get("duration") or 0.0)
    width = int(video_stream.get("width", 1920))
    height = int(video_stream.get("height", 1080))

    # Respect iPhone / mobile vertical rotation metadata (side_data_list or tags.rotate)
    rotated = False
    for side in video_stream.get("side_data_list", []):
        if "rotation" in side:
            try:
                if abs(int(round(float(side["rotation"])))) in (90, 270):
                    rotated = True
                    break
            except (TypeError, ValueError):
                pass
    if not rotated:
        tag_rot = (video_stream.get("tags") or {}).get("rotate")
        if tag_rot is not None:
            try:
                if abs(int(round(float(tag_rot)))) in (90, 270):
                    rotated = True
            except (TypeError, ValueError):
                pass
    if rotated:
        width, height = height, width

    fps_raw = video_stream.get("avg_frame_rate") or video_stream.get("r_frame_rate") or "30/1"
    try:
        if "/" in fps_raw:
            num, den = fps_raw.split("/")
            fps = round(float(num) / max(float(den), 1.0), 3)
        else:
            fps = round(float(fps_raw), 3)
        if fps <= 0 or fps > 240:
            fps = 30.0
    except Exception:
        fps = 30.0

    video_codec = (video_stream.get("codec_name") or "").lower()
    video_profile = (video_stream.get("profile") or "").lower()
    pix_fmt = (video_stream.get("pix_fmt") or "").lower()
    audio_codec = (audio_stream.get("codec_name") or "").lower() if audio_stream else ""
    audio_channels = int(audio_stream.get("channels", 2)) if audio_stream else 0

    color_transfer = (video_stream.get("color_transfer") or "").lower()
    color_primaries = (video_stream.get("color_primaries") or "").lower()
    color_space = (video_stream.get("color_space") or "").lower()
    is_hdr = (
        color_transfer in ("arib-std-b67", "smpte2084")
        or color_primaries == "bt2020"
        or ("10" in pix_fmt and color_transfer not in ("", "bt709", "unknown"))
    )

    return {
        "duration": round(duration, 3),
        "width": width,
        "height": height,
        "fps": fps,
        "has_audio": audio_stream is not None,
        "size_bytes": video_path.stat().st_size,
        "video_codec": video_codec,
        "video_profile": video_profile,
        "pix_fmt": pix_fmt,
        "audio_codec": audio_codec,
        "audio_channels": audio_channels,
        "color_transfer": color_transfer,
        "color_primaries": color_primaries,
        "color_space": color_space,
        "is_hdr": is_hdr,
        "format_name": (fmt.get("format_name") or "").lower(),
    }


def _build_preview_vf(width: int, height: int, is_hdr: bool, use_tonemap: bool) -> str:
    """Builds a quote-free, vertical-safe FFmpeg scale + optional HDR tone-map + yuv420p chain."""
    parts: list[str] = []
    if max(width, height) > 1280:
        parts.append("scale=1280:1280:force_original_aspect_ratio=decrease:flags=lanczos")
    parts.append("scale=trunc(iw/2)*2:trunc(ih/2)*2")
    if is_hdr and use_tonemap:
        parts.append(
            "zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,"
            "tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv"
        )
    parts.append("format=yuv420p")
    return ",".join(parts)


def ensure_browser_preview(
    video_path: Path,
    proj_dir: Path,
    info: dict,
    force_transcode: bool = False,
) -> tuple[str, bool, Optional[str]]:
    """
    Ensures Chrome AND Safari can smoothly decode and scrub the video preview.
    Normalizes VFR/4K/HDR/Spatial-Audio iPhone MOV clips to <=1280px 30fps H.264/yuv420p
    BT.709 + stereo AAC faststart MP4 while keeping the original file untouched for export.
    """
    ext = video_path.suffix.lower()
    vcodec = info.get("video_codec", "")
    vprofile = info.get("video_profile", "")
    pix_fmt = info.get("pix_fmt", "")
    acodec = info.get("audio_codec", "")
    achannels = info.get("audio_channels", 2)
    is_hdr = bool(info.get("is_hdr", False))

    chrome_safe_video = (
        vcodec == "h264"
        and "10" not in vprofile
        and pix_fmt == "yuv420p"
        and not is_hdr
    )
    chrome_safe_audio = (not info.get("has_audio")) or (acodec in ("aac", "mp3") and 0 < achannels <= 2)
    chrome_safe_container = ext == ".mp4"

    if not force_transcode and chrome_safe_video and chrome_safe_audio and chrome_safe_container:
        return video_path.name, False, None

    preview_name = "preview.mp4"
    preview_path = proj_dir / preview_name
    tmp_path = proj_dir / "preview.tmp.mp4"
    width = int(info.get("width") or 1280)
    height = int(info.get("height") or 720)
    has_audio = bool(info.get("has_audio"))
    can_tonemap = is_hdr and _has_zscale_tonemap()

    primary_bin = _get_ffmpeg_bin()
    alt_bin = shutil.which("ffmpeg")
    bins = [primary_bin] + ([alt_bin] if alt_bin and alt_bin != primary_bin else [])

    def _run_preview_encode(
        ffmpeg_bin: str,
        vf_chain: str,
        include_audio: bool,
        use_videotoolbox: bool,
    ) -> subprocess.CompletedProcess:
        tmp_path.unlink(missing_ok=True)
        cmd = [
            ffmpeg_bin,
            "-y",
            "-v", "error",
            "-i", str(video_path),
            "-map", "0:v:0",
        ]
        if include_audio:
            cmd.extend(["-map", "0:a:0?"])
        cmd.extend([
            "-map_metadata", "-1",
            "-map_chapters", "-1",
            "-sn",
            "-dn",
            "-vf", vf_chain,
            "-r", "30",
        ])
        if use_videotoolbox:
            cmd.extend(["-c:v", "h264_videotoolbox", "-b:v", "6M", "-allow_sw", "1"])
        else:
            cmd.extend(["-c:v", "libx264", "-preset", "veryfast", "-crf", "23"])
        cmd.extend([
            "-pix_fmt", "yuv420p",
            "-colorspace", "bt709",
            "-color_primaries", "bt709",
            "-color_trc", "bt709",
            "-color_range", "tv",
            "-movflags", "+faststart",
            "-max_muxing_queue_size", "2048",
        ])
        if include_audio:
            cmd.extend(["-c:a", "aac", "-ac", "2", "-ar", "48000", "-b:a", "160k"])
        else:
            cmd.append("-an")
        cmd.extend(["-f", "mp4", str(tmp_path)])
        return subprocess.run(cmd, capture_output=True, text=True)

    attempts: list[tuple[str, str, bool, bool, bool]] = []
    # (ffmpeg_bin, vf_chain, include_audio, use_videotoolbox, is_tonemapped)
    if can_tonemap:
        attempts.append((primary_bin, _build_preview_vf(width, height, True, True), has_audio, False, True))
    attempts.append((primary_bin, _build_preview_vf(width, height, is_hdr, False), has_audio, False, False))
    attempts.append((primary_bin, _build_preview_vf(width, height, is_hdr, False), has_audio, True, False))
    if has_audio:
        attempts.append((primary_bin, _build_preview_vf(width, height, is_hdr, False), False, False, False))
        attempts.append((primary_bin, _build_preview_vf(width, height, is_hdr, False), False, True, False))
    if len(bins) > 1:
        attempts.append((bins[1], _build_preview_vf(width, height, is_hdr, False), has_audio, False, False))

    last_err = ""
    for fbin, vf_chain, inc_audio, use_vt, tonemapped in attempts:
        try:
            res = _run_preview_encode(fbin, vf_chain, inc_audio, use_vt)
        except Exception as exc:
            last_err = str(exc)
            continue
        if res.returncode == 0 and tmp_path.exists() and tmp_path.stat().st_size > 1000:
            try:
                p_info = probe_video(tmp_path)
                if p_info["duration"] > 0.0:
                    tmp_path.replace(preview_path)
                    if is_hdr and tonemapped:
                        note = "HDR source detected — tone-mapped Rec.709 preview generated (original 10-bit HDR preserved for export)."
                    else:
                        note = f"Auto-converted preview from {vcodec.upper() or ext} ({pix_fmt or 'raw'}) to H.264/AAC for smooth playback."
                    return preview_name, True, note
            except Exception as exc:
                last_err = f"Preview probe failed: {exc}"
        else:
            stderr = (res.stderr or "").strip()
            if stderr:
                last_err = stderr.splitlines()[-1][:240]

    tmp_path.unlink(missing_ok=True)
    print(f"[media] Preview transcode failed for {video_path.name}: {last_err}", file=sys.stderr)
    return video_path.name, False, last_err or "Preview transcode failed."


def extract_waveform(video_path: Path, num_bars: int = 360) -> list[float]:
    """Extracts normalized amplitude peaks (0.05..1.0) for the timeline audio waveform."""
    cmd = [
        _get_ffmpeg_bin(),
        "-v", "error",
        "-i", str(video_path),
        "-vn",
        "-sn",
        "-dn",
        "-ac", "1",
        "-ar", "4000",
        "-f", "s16le",
        "-",
    ]
    proc = subprocess.run(cmd, capture_output=True)
    raw = proc.stdout
    if not raw or len(raw) < 4:
        return [0.08] * num_bars

    total_samples = len(raw) // 2
    samples = struct.unpack(f"<{total_samples}h", raw[: total_samples * 2])
    bucket_size = max(1, total_samples // num_bars)

    peaks: list[float] = []
    for i in range(num_bars):
        start = i * bucket_size
        end = min(total_samples, start + bucket_size)
        if start >= total_samples:
            peaks.append(0.05)
            continue
        chunk = samples[start:end]
        rms = math.sqrt(sum(s * s for s in chunk) / max(1, len(chunk))) / 32768.0
        peaks.append(rms)

    max_peak = max(peaks) if peaks else 1.0
    if max_peak <= 1e-6:
        return [0.05] * num_bars

    return [round(max(0.05, min(1.0, p / max_peak)), 3) for p in peaks]


def generate_thumbnails(video_path: Path, out_dir: Path, duration: float, count: int = 12) -> list[str]:
    """Generates evenly spaced timeline filmstrip thumbnails."""
    out_dir.mkdir(parents=True, exist_ok=True)
    safe_duration = max(duration, 1.0)
    fps = max(count / safe_duration, 0.05)

    pattern = str(out_dir / "thumb_%02d.jpg")
    cmd = [
        _get_ffmpeg_bin(),
        "-y",
        "-v", "error",
        "-i", str(video_path),
        "-vf", f"fps={fps:.4f},scale=200:-1",
        "-frames:v", str(count),
        "-q:v", "5",
        pattern,
    ]
    subprocess.run(cmd, capture_output=True)
    files = sorted(p.name for p in out_dir.glob("thumb_*.jpg"))
    return files
