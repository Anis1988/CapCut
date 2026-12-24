from __future__ import annotations

import json
import math
import struct
import subprocess
from pathlib import Path
from typing import Any


def probe_video(video_path: Path) -> dict[str, Any]:
    cmd = [
        "ffprobe",
        "-v", "error",
        "-print_format", "json",
        "-show_format",
        "-show_streams",
        str(video_path),
    ]
    result = subprocess.run(cmd, capture_output=True, text=True, check=True)
    data = json.loads(result.stdout)

    video_stream = next((s for s in data.get("streams", []) if s.get("codec_type") == "video"), None)
    audio_stream = next((s for s in data.get("streams", []) if s.get("codec_type") == "audio"), None)
    fmt = data.get("format", {})

    if not video_stream:
        raise ValueError("Uploaded file does not contain a valid video stream.")

    duration = float(fmt.get("duration") or video_stream.get("duration") or 0.0)
    width = int(video_stream.get("width", 1920))
    height = int(video_stream.get("height", 1080))

    # Handle rotation metadata (common on iPhone/Android vertical videos)
    for sd in video_stream.get("side_data_list", []):
        rotation = sd.get("rotation")
        if rotation is not None:
            try:
                rot_int = int(round(float(rotation)))
                if rot_int in (90, -90, 270, -270):
                    width, height = height, width
                    break
            except (ValueError, TypeError):
                pass

    fps_raw = video_stream.get("avg_frame_rate") or video_stream.get("r_frame_rate") or "30/1"
    if "/" in fps_raw:
        num, den = fps_raw.split("/")
        fps = float(num) / float(den) if float(den) != 0 else 30.0
    else:
        fps = float(fps_raw)

    return {
        "duration": round(duration, 3),
        "width": width,
        "height": height,
        "fps": round(fps, 2),
        "has_audio": audio_stream is not None,
        "size_bytes": video_path.stat().st_size,
        "video_codec": (video_stream.get("codec_name") or "").lower(),
        "pix_fmt": (video_stream.get("pix_fmt") or "").lower(),
        "audio_codec": (audio_stream.get("codec_name") or "").lower() if audio_stream else "",
    }


def ensure_browser_preview(video_path: Path, proj_dir: Path, info: dict[str, Any]) -> str:
    """
    Returns a browser-playable filename in proj_dir.
    If the uploaded file is already H.264/yuv420p MP4 (with browser-safe audio),
    streams it directly. Otherwise generates a fast H.264 preview.mp4 for HTML5 playback
    (common for iPhone .MOV HEVC/ProRes, 10-bit HDR, .MKV, or .AVI files) while keeping
    the full-quality original for final FFmpeg export.
    """
    ext = video_path.suffix.lower()
    is_browser_safe = (
        ext == ".mp4"
        and info.get("video_codec") == "h264"
        and info.get("pix_fmt") in ("yuv420p", "yuvj420p")
        and (not info.get("has_audio") or info.get("audio_codec") in ("aac", "mp3", "opus"))
    )
    if is_browser_safe:
        return video_path.name

    preview_name = "preview.mp4"
    preview_path = proj_dir / preview_name
    cmd = [
        "ffmpeg",
        "-y",
        "-v", "error",
        "-i", str(video_path),
        "-c:v", "libx264",
        "-preset", "ultrafast",
        "-crf", "24",
        "-pix_fmt", "yuv420p",
        "-vf", "scale='min(1280,iw)':-2",
        "-movflags", "+faststart",
    ]
    if info.get("has_audio"):
        cmd.extend(["-c:a", "aac", "-b:a", "128k"])
    else:
        cmd.append("-an")
    cmd.append(str(preview_path))

    proc = subprocess.run(cmd, capture_output=True, text=True)
    if proc.returncode == 0 and preview_path.exists() and preview_path.stat().st_size > 0:
        return preview_name
    return video_path.name


def extract_waveform(video_path: Path, num_bars: int = 360) -> list[float]:
    """Extracts normalized audio peak amplitudes (0.0 to 1.0) using FFmpeg (audio-only fast path)."""
    cmd = [
        "ffmpeg",
        "-v", "error",
        "-i", str(video_path),
        "-vn",
        "-sn",
        "-dn",
        "-ac", "1",
        "-ar", "2000",
        "-f", "s16le",
        "-",
    ]
    proc = subprocess.run(cmd, capture_output=True)
    raw = proc.stdout
    if not raw or len(raw) < 4:
        return [0.05] * num_bars

    total_samples = len(raw) // 2
    samples = struct.unpack(f"<{total_samples}h", raw[: total_samples * 2])
    chunk_size = max(1, total_samples // num_bars)

    peaks: list[float] = []
    for i in range(0, total_samples, chunk_size):
        chunk = samples[i : i + chunk_size]
        if not chunk:
            continue
        rms = math.sqrt(sum(s * s for s in chunk) / len(chunk)) / 32768.0
        peaks.append(rms)
        if len(peaks) >= num_bars:
            break

    max_peak = max(peaks) if peaks else 1.0
    if max_peak <= 0.001:
        return [0.05] * num_bars

    normalized = [round(min(1.0, max(0.04, p / max_peak)), 3) for p in peaks]
    while len(normalized) < num_bars:
        normalized.append(0.04)
    return normalized[:num_bars]


def generate_thumbnails(video_path: Path, thumb_dir: Path, duration: float, count: int = 12) -> list[str]:
    """Generates evenly spaced timeline filmstrip thumbnails using fast keyframe seeking."""
    thumb_dir.mkdir(parents=True, exist_ok=True)
    if duration <= 0.1:
        return []

    actual_count = max(1, min(count, int(math.ceil(duration)) + 1))
    generated: list[str] = []

    for idx in range(actual_count):
        ts = min(max(0.0, duration - 0.1), (idx / max(1, actual_count)) * duration)
        out_file = thumb_dir / f"thumb_{idx + 1:03d}.jpg"
        cmd = [
            "ffmpeg",
            "-y",
            "-v", "error",
            "-ss", f"{ts:.3f}",
            "-i", str(video_path),
            "-frames:v", "1",
            "-vf", "scale=160:-1",
            "-q:v", "6",
            str(out_file),
        ]
        res = subprocess.run(cmd, capture_output=True)
        if res.returncode == 0 and out_file.exists():
            generated.append(out_file.name)

    return generated
