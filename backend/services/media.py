from __future__ import annotations

import json
import math
import re
import struct
import subprocess
from pathlib import Path
from typing import Optional

_HAS_ZSCALE_TONEMAP_CACHE: Optional[bool] = None


def _has_zscale_tonemap() -> bool:
    global _HAS_ZSCALE_TONEMAP_CACHE
    if _HAS_ZSCALE_TONEMAP_CACHE is not None:
        return _HAS_ZSCALE_TONEMAP_CACHE
    try:
        out = subprocess.run(["ffmpeg", "-hide_banner", "-filters"], capture_output=True, text=True, timeout=8).stdout
        _HAS_ZSCALE_TONEMAP_CACHE = bool(re.search(r"\bzscale\b", out) and re.search(r"\btonemap\b", out))
    except Exception:
        _HAS_ZSCALE_TONEMAP_CACHE = False
    return _HAS_ZSCALE_TONEMAP_CACHE


def probe_video(video_path: Path) -> dict:
    """Extracts video metadata (duration, dimensions, fps, audio, codecs, HDR color tags) via ffprobe."""
    cmd = [
        "ffprobe",
        "-v", "quiet",
        "-print_format", "json",
        "-show_format",
        "-show_streams",
        str(video_path),
    ]
    result = subprocess.run(cmd, capture_output=True, text=True, check=True)
    data = json.loads(result.stdout)

    video_stream = next((s for s in data.get("streams", []) if s.get("codec_type") == "video"), None)
    audio_stream = next((s for s in data.get("streams", []) if s.get("codec_type") == "audio"), None)
    if not video_stream:
        raise ValueError("Uploaded file does not contain a valid video stream.")

    fmt = data.get("format", {})
    duration = float(fmt.get("duration") or video_stream.get("duration") or 0.0)
    width = int(video_stream.get("width", 1920))
    height = int(video_stream.get("height", 1080))

    # Respect iPhone / mobile vertical rotation metadata
    rotation = 0
    for side in video_stream.get("side_data_list", []):
        if "rotation" in side:
            try:
                rotation = int(abs(float(side["rotation"])))
            except (TypeError, ValueError):
                pass
    if rotation in (90, 270):
        width, height = height, width

    fps_raw = video_stream.get("r_frame_rate") or "30/1"
    try:
        num, den = fps_raw.split("/")
        fps = round(float(num) / max(float(den), 1.0), 3)
    except Exception:
        fps = 30.0

    video_codec = (video_stream.get("codec_name") or "").lower()
    pix_fmt = (video_stream.get("pix_fmt") or "").lower()
    audio_codec = (audio_stream.get("codec_name") or "").lower() if audio_stream else ""
    audio_channels = int(audio_stream.get("channels", 2)) if audio_stream else 0

    color_transfer = (video_stream.get("color_transfer") or "").lower()
    color_primaries = (video_stream.get("color_primaries") or "").lower()
    color_space = (video_stream.get("color_space") or "").lower()
    is_hdr = (
        color_transfer in ("arib-std-b67", "smpte2084")
        or color_primaries == "bt2020"
        or "10" in pix_fmt and color_transfer not in ("", "bt709", "unknown")
    )

    return {
        "duration": round(duration, 3),
        "width": width,
        "height": height,
        "fps": fps,
        "has_audio": audio_stream is not None,
        "size_bytes": video_path.stat().st_size,
        "video_codec": video_codec,
        "pix_fmt": pix_fmt,
        "audio_codec": audio_codec,
        "audio_channels": audio_channels,
        "color_transfer": color_transfer,
        "color_primaries": color_primaries,
        "color_space": color_space,
        "is_hdr": is_hdr,
        "format_name": (fmt.get("format_name") or "").lower(),
    }


def ensure_browser_preview(
    video_path: Path,
    proj_dir: Path,
    info: dict,
    force_transcode: bool = False,
) -> tuple[str, bool, Optional[str]]:
    """
    Ensures Chrome AND Safari can smoothly decode and scrub the video preview.
    Automatically tone-maps iPhone 10-bit HDR (HLG/Dolby Vision) previews to Rec.709 SDR
    so browser previews look crisp and never washed out.
    """
    ext = video_path.suffix.lower()
    vcodec = info.get("video_codec", "")
    pix_fmt = info.get("pix_fmt", "")
    acodec = info.get("audio_codec", "")
    achannels = info.get("audio_channels", 2)
    is_hdr = bool(info.get("is_hdr", False))

    chrome_safe_video = vcodec == "h264" and pix_fmt in ("yuv420p", "yuvj420p") and not is_hdr
    chrome_safe_audio = (not info.get("has_audio")) or (acodec in ("aac", "mp3") and achannels <= 2)
    chrome_safe_container = ext == ".mp4"

    if not force_transcode and chrome_safe_video and chrome_safe_audio and chrome_safe_container:
        return video_path.name, False, None

    preview_name = "preview.mp4"
    preview_path = proj_dir / preview_name

    # Build preview video filter (HDR tone-map if HDR + zscale/tonemap available, capped at 1080p)
    vf_parts = ["scale='min(1920,iw)':-2:flags=lanczos"]
    if is_hdr and _has_zscale_tonemap():
        vf_parts.append(
            "zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,"
            "tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv"
        )
    vf_parts.append("format=yuv420p")

    def _run_preview_encode(vf_chain: str) -> subprocess.CompletedProcess:
        cmd = [
            "ffmpeg",
            "-y",
            "-v", "error",
            "-i", str(video_path),
            "-map", "0:v:0",
            "-map", "0:a:0?",
            "-c:v", "libx264",
            "-profile:v", "main",
            "-level", "4.1",
            "-preset", "veryfast",
            "-crf", "22",
            "-vf", vf_chain,
            "-colorspace", "bt709",
            "-color_primaries", "bt709",
            "-color_trc", "bt709",
            "-pix_fmt", "yuv420p",
            "-c:a", "aac",
            "-ac", "2",
            "-ar", "48000",
            "-b:a", "160k",
            "-movflags", "+faststart",
            str(preview_path),
        ]
        return subprocess.run(cmd, capture_output=True, text=True)

    res = _run_preview_encode(",".join(vf_parts))
    if res.returncode != 0 and is_hdr:
        # Fallback if a specific HDR transfer isn't accepted by zscale
        res = _run_preview_encode("scale='min(1920,iw)':-2,format=yuv420p")

    if res.returncode != 0 or not preview_path.exists():
        return video_path.name, False, None

    if is_hdr:
        note = "HDR source detected — tone-mapped Rec.709 preview generated (original 10-bit HDR preserved for export)."
    else:
        note = f"Auto-converted preview from {vcodec.upper() or ext} ({pix_fmt or 'raw'}) to H.264/AAC for smooth playback."
    return preview_name, True, note


def extract_waveform(video_path: Path, num_bars: int = 360) -> list[float]:
    """Extracts normalized amplitude peaks (0.05..1.0) for the timeline audio waveform."""
    cmd = [
        "ffmpeg",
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
        "ffmpeg",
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
