from __future__ import annotations

import os
import re
import subprocess
from pathlib import Path
from typing import Optional

from faster_whisper import WhisperModel

from models import SilenceGap, SubtitleCue, WordToken

_MODEL_CACHE: dict[str, WhisperModel] = {}

DEFAULT_FILLER_WORDS = [
    "hmm", "hm", "hein", "euh", "uh", "um", "ah", "er", "erm",
    "mm", "mhm", "ben", "bah", "like", "you know", "du coup",
]

# Prompting Whisper with hesitations prevents it from silently stripping "hmm", "hein", "euh", "um".
VERBATIM_PROMPT = (
    "Umm, hmm, uh, hein, euh, ah, er, mm, mhm, ben, bah... "
    "Transcribe every word verbatim including all hesitations, pauses, and filler sounds."
)


def _get_model(model_size: str) -> WhisperModel:
    if model_size not in _MODEL_CACHE:
        device = os.getenv("WHISPER_DEVICE", "cpu")
        compute_type = os.getenv("WHISPER_COMPUTE_TYPE", "int8" if device == "cpu" else "float16")
        _MODEL_CACHE[model_size] = WhisperModel(model_size, device=device, compute_type=compute_type)
    return _MODEL_CACHE[model_size]


def _normalize_word(text: str) -> str:
    cleaned = re.sub(r"[^\w\s']", "", text.lower(), flags=re.UNICODE).strip()
    return cleaned


def _collapse_repeats(word: str) -> str:
    """Collapses elongated filler spellings like 'hmmmm' -> 'hm', 'euuuuh' -> 'euh', 'heinnn' -> 'hein'."""
    return re.sub(r"(.)\1+", r"\1", word)


def detect_filler_words(words: list[WordToken], filler_words: list[str]) -> list[WordToken]:
    """Flags single-word and multi-word filler matches (e.g. 'hmm', 'hein', 'you know')."""
    normalized_targets = [_normalize_word(f) for f in filler_words if f.strip()]
    single_exact = {t for t in normalized_targets if " " not in t}
    single_collapsed = {_collapse_repeats(t) for t in single_exact if len(t) >= 2}
    multi_phrases = [t.split() for t in normalized_targets if " " in t]

    updated = [w.model_copy(update={"is_filler": False}) for w in words]
    norm_tokens = [_normalize_word(w.text) for w in updated]

    # Single-word filler matching (exact + elongated variants)
    for idx, norm in enumerate(norm_tokens):
        if not norm:
            continue
        collapsed = _collapse_repeats(norm)
        if norm in single_exact or (collapsed in single_collapsed and len(norm) <= 8):
            updated[idx].is_filler = True

    # Multi-word phrase filler matching (e.g., "you know", "du coup")
    for phrase in multi_phrases:
        plen = len(phrase)
        for i in range(len(norm_tokens) - plen + 1):
            if norm_tokens[i : i + plen] == phrase:
                for j in range(i, i + plen):
                    updated[j].is_filler = True

    return updated


def detect_silences(
    video_path: Path,
    duration: float,
    threshold_db: float = -35.0,
    min_silence_duration: float = 0.55,
    padding_seconds: float = 0.08,
    words: Optional[list[WordToken]] = None,
) -> list[SilenceGap]:
    """Detects silent gaps using FFmpeg silencedetect + inter-word dead air."""
    cmd = [
        "ffmpeg",
        "-v", "info",
        "-i", str(video_path),
        "-af", f"silencedetect=noise={threshold_db}dB:d={min_silence_duration}",
        "-f", "null",
        "-",
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True)
    stderr = proc.stderr

    starts = [float(m.group(1)) for m in re.finditer(r"silence_start:\s*([0-9.]+)", stderr)]
    ends = [float(m.group(1)) for m in re.finditer(r"silence_end:\s*([0-9.]+)", stderr)]

    raw_gaps: list[tuple[float, float]] = []
    for idx, s in enumerate(starts):
        e = ends[idx] if idx < len(ends) else duration
        if e - s >= min_silence_duration:
            raw_gaps.append((max(0.0, s), min(duration, e)))

    # Also detect long inter-word dead-air gaps missed when background room tone is loud
    if words and len(words) > 1:
        for i in range(len(words) - 1):
            gap_start = words[i].end
            gap_end = words[i + 1].start
            if gap_end - gap_start >= max(min_silence_duration, 0.7):
                raw_gaps.append((gap_start, gap_end))

    # Merge overlapping gaps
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
        # Keep subtle natural breathing room on each edge unless gap is at very start/end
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
    return silences


def build_subtitle_cues(words: list[WordToken], max_words_per_cue: int = 4) -> list[SubtitleCue]:
    """Groups word-level tokens into readable caption cues respecting punctuation & pauses."""
    if not words:
        return []

    cues: list[SubtitleCue] = []
    bucket: list[WordToken] = []

    def flush() -> None:
        if not bucket:
            return
        text = " ".join(w.text.strip() for w in bucket).strip()
        cues.append(
            SubtitleCue(
                id=f"cue_{len(cues)}",
                start=bucket[0].start,
                end=bucket[-1].end,
                text=text,
                words=list(bucket),
            )
        )
        bucket.clear()

    for word in words:
        if bucket:
            pause = word.start - bucket[-1].end
            cue_dur = word.end - bucket[0].start
            ends_sentence = bucket[-1].text.strip().endswith((".", "!", "?"))
            if len(bucket) >= max_words_per_cue or pause > 0.65 or cue_dur > 3.2 or ends_sentence:
                flush()
        bucket.append(word)

    flush()
    return cues


def transcribe_video(
    video_path: Path,
    duration: float,
    language: Optional[str] = None,
    model_size: str = "base",
    filler_words: Optional[list[str]] = None,
    silence_threshold_db: float = -35.0,
    min_silence_duration: float = 0.55,
    padding_seconds: float = 0.08,
    max_words_per_cue: int = 4,
) -> dict:
    """Runs local faster-whisper word-level transcription + filler & silence detection."""
    model = _get_model(model_size)
    segments, info = model.transcribe(
        str(video_path),
        language=language or None,
        word_timestamps=True,
        vad_filter=False,  # Keep raw audio so short fillers like "hmm" / "hein" aren't dropped
        initial_prompt=VERBATIM_PROMPT,
    )

    words: list[WordToken] = []
    idx = 0
    for segment in segments:
        if not segment.words:
            continue
        for w in segment.words:
            text = (w.word or "").strip()
            if not text:
                continue
            words.append(
                WordToken(
                    id=f"w_{idx}",
                    text=text,
                    start=round(max(0.0, float(w.start)), 3),
                    end=round(min(duration, float(w.end)), 3),
                    probability=round(float(w.probability), 3),
                    is_filler=False,
                    deleted=False,
                )
            )
            idx += 1

    active_fillers = filler_words if filler_words is not None else DEFAULT_FILLER_WORDS
    words = detect_filler_words(words, active_fillers)
    silences = detect_silences(
        video_path=video_path,
        duration=duration,
        threshold_db=silence_threshold_db,
        min_silence_duration=min_silence_duration,
        padding_seconds=padding_seconds,
        words=words,
    )
    subtitles = build_subtitle_cues(words, max_words_per_cue=max_words_per_cue)

    filler_time = sum(max(0.0, w.end - w.start) for w in words if w.is_filler)
    silence_time = sum(max(0.0, s.cut_end - s.cut_start) for s in silences)

    return {
        "language": info.language or (language or "en"),
        "language_probability": round(float(info.language_probability or 0.0), 3),
        "words": words,
        "silences": silences,
        "subtitles": subtitles,
        "filler_count": sum(1 for w in words if w.is_filler),
        "silence_count": len(silences),
        "estimated_time_saved": round(filler_time + silence_time, 2),
    }
