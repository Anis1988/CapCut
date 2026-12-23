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

    # Handle rotation metadata if present (common on iPhone/Android vertical videos)
    for sd in video_stream.get("side_data_list", []):
        rotation = sd.get("rotation")
        if rotation in (90, -90, 270, -270):
            width, height = height, width
            break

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
    }


def extract_waveform(video_path: Path, num_bars: int = 360) -> list[float]:
    """Extracts normalized audio peak amplitudes (0.0 to 1.0) using FFmpeg."""
    cmd = [
        "ffmpeg",
        "-v", "error",
        "-i", str(video_path),
        "-ac", "1",
        "-ar", "4000",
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
    """Generates evenly spaced timeline filmstrip thumbnails."""
    thumb_dir.mkdir(parents=True, exist_ok=True)
    if duration <= 0.1:
        return []

    interval = max(duration / count, 0.5)
    fps_filter = f"fps=1/{interval:.4f},scale=160:-1"
    pattern = str(thumb_dir / "thumb_%03d.jpg")

    cmd = [
        "ffmpeg",
        "-y",
        "-v", "error",
        "-i", str(video_path),
        "-vf", fps_filter,
        "-frames:v", str(count),
        "-q:v", "6",
        pattern,
    ]
    subprocess.run(cmd, capture_output=True)

    files = sorted(thumb_dir.glob("thumb_*.jpg"))
    return [f.name for f in files]
