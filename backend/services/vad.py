from __future__ import annotations

import importlib.util
import re
import subprocess
from pathlib import Path
from typing import Optional

from models import SilenceGap, WordToken

HAS_SILERO_VAD = importlib.util.find_spec("silero_vad_lite") is not None


def _detect_silences_ffmpeg_db(
    video_path: Path,
    duration: float,
    threshold_db: float,
    min_silence_duration: float,
) -> list[tuple[float, float]]:
    cmd = [
        "ffmpeg",
        "-v", "info",
        "-i", str(video_path),
        "-vn",
        "-sn",
        "-dn",
        "-af", f"silencedetect=noise={threshold_db}dB:d={min_silence_duration}",
        "-f", "null",
        "-",
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True)
    stderr = proc.stderr

    starts = [float(m.group(1)) for m in re.finditer(r"silence_start:\s*([0-9.]+)", stderr)]
    ends = [float(m.group(1)) for m in re.finditer(r"silence_end:\s*([0-9.]+)", stderr)]

    gaps: list[tuple[float, float]] = []
    for idx, s in enumerate(starts):
        e = ends[idx] if idx < len(ends) else duration
        if e - s >= min_silence_duration:
            gaps.append((max(0.0, s), min(duration, e)))
    return gaps


def _detect_silences_silero(
    video_path: Path,
    duration: float,
    min_silence_duration: float,
    speech_threshold: float = 0.42,
) -> list[tuple[float, float]]:
    """
    Runs Silero VAD Lite (zero-dependency ONNX neural speech detector, 32ms windows @ 16kHz)
    to detect true non-speech gaps even in rooms with AC hum, kitchen noise, or fans.
    """
    from silero_vad_lite import SileroVAD  # type: ignore

    sample_rate = 16000
    window_samples = 512  # 32ms
    window_bytes = window_samples * 4  # float32 mono
    window_sec = window_samples / float(sample_rate)

    cmd = [
        "ffmpeg",
        "-v", "error",
        "-i", str(video_path),
        "-vn",
        "-sn",
        "-dn",
        "-ac", "1",
        "-ar", str(sample_rate),
        "-f", "f32le",
        "-",
    ]
    proc = subprocess.run(cmd, capture_output=True)
    raw = proc.stdout
    if not raw or len(raw) < window_bytes:
        return []

    vad = SileroVAD(sample_rate)
    num_windows = len(raw) // window_bytes

    # Hysteresis thresholds prevent choppy flips on soft syllables
    enter_speech = speech_threshold
    exit_speech = max(0.18, speech_threshold - 0.14)

    in_speech = False
    silence_start: Optional[float] = 0.0
    gaps: list[tuple[float, float]] = []

    for i in range(num_windows):
        chunk = raw[i * window_bytes : (i + 1) * window_bytes]
        prob = float(vad.process(chunk))
        t = i * window_sec

        if not in_speech and prob >= enter_speech:
            in_speech = True
            if silence_start is not None:
                if t - silence_start >= min_silence_duration:
                    gaps.append((max(0.0, silence_start), min(duration, t)))
                silence_start = None
        elif in_speech and prob < exit_speech:
            in_speech = False
            silence_start = t

    if not in_speech and silence_start is not None:
        end_t = min(duration, num_windows * window_sec)
        if end_t - silence_start >= min_silence_duration:
            gaps.append((max(0.0, silence_start), end_t))

    return gaps


def detect_smart_silences(
    video_path: Path,
    duration: float,
    vad_mode: str = "silero",
    threshold_db: float = -35.0,
    min_silence_duration: float = 0.55,
    padding_seconds: float = 0.14,
    words: Optional[list[WordToken]] = None,
) -> tuple[list[SilenceGap], str]:
    """
    Detects non-speech / silent gaps using Silero Neural VAD (when available and selected)
    or classic FFmpeg dB silencedetect, merged with long inter-word dead-air gaps.
    """
    raw_gaps: list[tuple[float, float]] = []
    vad_used = "ffmpeg-db"

    if vad_mode == "silero" and HAS_SILERO_VAD:
        try:
            # Map threshold_db (-55..-15) loosely to VAD sensitivity (0.28..0.60)
            norm_sens = max(0.0, min(1.0, (threshold_db + 55.0) / 40.0))
            speech_thresh = round(0.28 + norm_sens * 0.32, 2)
            raw_gaps = _detect_silences_silero(
                video_path=video_path,
                duration=duration,
                min_silence_duration=min_silence_duration,
                speech_threshold=speech_thresh,
            )
            vad_used = "silero-vad"
        except Exception:
            raw_gaps = _detect_silences_ffmpeg_db(
                video_path, duration, threshold_db, min_silence_duration
            )
            vad_used = "ffmpeg-db"
    else:
        raw_gaps = _detect_silences_ffmpeg_db(
            video_path, duration, threshold_db, min_silence_duration
        )

    # Also protect against clipping active Whisper words when Silero detects an entire non-speech synthetic tone
    if words and len(words) > 1:
        for i in range(len(words) - 1):
            gap_start = words[i].end
            gap_end = words[i + 1].start
            if gap_end - gap_start >= max(min_silence_duration, 0.7):
                raw_gaps.append((gap_start, gap_end))

    raw_gaps.sort(key=lambda g: g[0])
    merged: list[tuple[float, float]] = []
    for s, e in raw_gaps:
        if not merged or s > merged[-1][1] + 0.05:
            merged.append((s, e))
        else:
            merged[-1] = (merged[-1][0], max(merged[-1][1], e))

    silences: list[SilenceGap] = []
    for idx, (s, e) in enumerate(merged):
        dur = round(e - s, 3)
        pad_left = 0.0 if s <= 0.1 else padding_seconds
        pad_right = 0.0 if e >= duration - 0.1 else padding_seconds
        cut_s = round(min(e, s + pad_left), 3)
        cut_e = round(max(cut_s, e - pad_right), 3)
        if cut_e - cut_s < 0.15:
            continue
        silences.append(
            SilenceGap(
                id=f"sil_{idx}",
                start=round(s, 3),
                end=round(e, 3),
                duration=dur,
                cut_start=cut_s,
                cut_end=cut_e,
                deleted=False,
            )
        )

    return silences, vad_used
