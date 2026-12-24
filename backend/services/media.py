from __future__ import annotations

import json
import math
import struct
import subprocess
import sys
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

    video_stream = next(
        (
            s
            for s in data.get("streams", [])
            if s.get("codec_type") == "video" and not s.get("disposition", {}).get("attached_pic")
        ),
        None,
    )
    audio_stream = next((s for s in data.get("streams", []) if s.get("codec_type") == "audio"), None)
    fmt = data.get("format", {})

    if not video_stream:
        raise ValueError("Uploaded file does not contain a valid video stream.")

    duration = float(fmt.get("duration") or video_stream.get("duration") or 0.0)
    width = int(video_stream.get("width", 1920))
    height = int(video_stream.get("height", 1080))

    # Handle rotation metadata (side_data_list in newer FFmpeg, tags.rotate in older FFmpeg)
    rotated = False
    for sd in video_stream.get("side_data_list", []):
        rotation = sd.get("rotation")
        if rotation is not None:
            try:
                if abs(int(round(float(rotation)))) in (90, 270):
                    rotated = True
                    break
            except (ValueError, TypeError):
                pass
    if not rotated:
        tag_rot = (video_stream.get("tags") or {}).get("rotate")
        if tag_rot is not None:
            try:
                if abs(int(round(float(tag_rot)))) in (90, 270):
                    rotated = True
            except (ValueError, TypeError):
                pass
    if rotated:
        width, height = height, width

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
        "video_profile": (video_stream.get("profile") or "").lower(),
        "pix_fmt": (video_stream.get("pix_fmt") or "").lower(),
        "color_transfer": (video_stream.get("color_transfer") or "").lower(),
        "audio_codec": (audio_stream.get("codec_name") or "").lower() if audio_stream else "",
        "audio_channels": int(audio_stream.get("channels", 0)) if audio_stream else 0,
    }


def _build_preview_vf(width: int, height: int) -> str:
    """Builds a quote-free, comma-safe FFmpeg scale + yuv420p filter chain."""
    parts: list[str] = []
    if max(width, height) > 1280:
        parts.append("scale=1280:1280:force_original_aspect_ratio=decrease")
    parts.append("scale=trunc(iw/2)*2:trunc(ih/2)*2")
    parts.append("format=yuv420p")
    return ",".join(parts)


def _run_preview_transcode(
    video_path: Path,
    preview_path: Path,
    width: int,
    height: int,
    include_audio: bool,
) -> subprocess.CompletedProcess:
    vf = _build_preview_vf(width, height)
    cmd = [
        "ffmpeg",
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
        "-vf", vf,
        "-c:v", "libx264",
        "-preset", "veryfast",
        "-crf", "23",
        "-pix_fmt", "yuv420p",
        "-colorspace", "bt709",
        "-color_primaries", "bt709",
        "-color_trc", "bt709",
        "-color_range", "tv",
        "-movflags", "+faststart",
        "-max_muxing_queue_size", "1024",
    ])
    if include_audio:
        cmd.extend(["-c:a", "aac", "-ac", "2", "-ar", "44100", "-b:a", "128k"])
    else:
        cmd.append("-an")
    cmd.extend(["-f", "mp4", str(preview_path)])
    return subprocess.run(cmd, capture_output=True, text=True)


def ensure_browser_preview(
    video_path: Path,
    proj_dir: Path,
    info: dict[str, Any],
    force_transcode: bool = False,
) -> tuple[str, bool, str | None]:
    """
    Returns (preview_filename, was_transcoded, error_note).
    Produces a clean H.264/yuv420p BT.709 + stereo AAC faststart MP4 playable in BOTH
    Chrome (FFmpegDemuxer) and Safari while keeping the original file for final export.
    """
    ext = video_path.suffix.lower()
    is_hdr = info.get("color_transfer", "") in ("arib-std-b67", "smpte2084")
    is_browser_safe = (
        not force_transcode
        and ext == ".mp4"
        and not is_hdr
        and info.get("video_codec") == "h264"
        and "10" not in info.get("video_profile", "")
        and info.get("pix_fmt") == "yuv420p"
        and (
            not info.get("has_audio")
            or (
                info.get("audio_codec") in ("aac", "mp3")
                and 0 < info.get("audio_channels", 2) <= 2
            )
        )
    )
    if is_browser_safe:
        return video_path.name, False, None

    preview_name = "preview.mp4"
    preview_path = proj_dir / preview_name
    tmp_path = proj_dir / "preview.tmp.mp4"
    tmp_path.unlink(missing_ok=True)

    proc = _run_preview_transcode(
        video_path,
        tmp_path,
        width=info.get("width", 1280),
        height=info.get("height", 720),
        include_audio=bool(info.get("has_audio")),
    )
    first_err = proc.stderr.strip()

    if proc.returncode != 0:
        print(
            f"[media] Preview transcode with audio failed ({first_err}); retrying video-only preview.",
            file=sys.stderr,
        )
        tmp_path.unlink(missing_ok=True)
        proc = _run_preview_transcode(
            video_path,
            tmp_path,
            width=info.get("width", 1280),
            height=info.get("height", 720),
            include_audio=False,
        )

    if proc.returncode == 0 and tmp_path.exists() and tmp_path.stat().st_size > 1000:
        try:
            preview_info = probe_video(tmp_path)
            if preview_info["duration"] > 0.1:
                tmp_path.replace(preview_path)
                return preview_name, True, None
        except Exception as exc:
            first_err = f"Preview probe failed: {exc}"
            print(f"[media] {first_err}", file=sys.stderr)

    err_msg = proc.stderr.strip() or first_err or "Unknown FFmpeg transcode error"
    tmp_path.unlink(missing_ok=True)
    print(f"[media] Falling back to original file {video_path.name}: {err_msg}", file=sys.stderr)
    return video_path.name, False, err_msg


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
