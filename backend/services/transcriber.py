from __future__ import annotations

import os
import re
import subprocess
from difflib import SequenceMatcher
from pathlib import Path
from typing import Callable, Optional

from faster_whisper import WhisperModel

from models import RetakeGroup, SilenceGap, SubtitleCue, WordToken
from services.job_manager import JobCancelledError, job_manager

try:
    import mlx_whisper  # type: ignore

    HAS_MLX_WHISPER = True
except Exception:
    mlx_whisper = None
    HAS_MLX_WHISPER = False

_MODEL_CACHE: dict[str, WhisperModel] = {}

MLX_MODEL_REPOS = {
    "tiny": "mlx-community/whisper-tiny-mlx",
    "base": "mlx-community/whisper-base-mlx",
    "small": "mlx-community/whisper-small-mlx",
    "medium": "mlx-community/whisper-medium-mlx",
}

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
        cpu_threads = max(2, min(8, os.cpu_count() or 4))
        _MODEL_CACHE[model_size] = WhisperModel(
            model_size,
            device=device,
            compute_type=compute_type,
            cpu_threads=cpu_threads,
        )
    return _MODEL_CACHE[model_size]


def _normalize_word(text: str) -> str:
    return re.sub(r"[^\w\s']", "", text.lower(), flags=re.UNICODE).strip()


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

    for idx, norm in enumerate(norm_tokens):
        if not norm:
            continue
        collapsed = _collapse_repeats(norm)
        if norm in single_exact or (collapsed in single_collapsed and len(norm) <= 8):
            updated[idx].is_filler = True

    for phrase in multi_phrases:
        plen = len(phrase)
        for i in range(len(norm_tokens) - plen + 1):
            if norm_tokens[i : i + plen] == phrase:
                for j in range(i, i + plen):
                    updated[j].is_filler = True

    return updated


def detect_retakes(words: list[WordToken]) -> tuple[list[WordToken], list[RetakeGroup]]:
    """
    Detects repeated sentences and stumbled false starts (auto-retakes) so earlier
    failed takes can be removed in one click while keeping the final clean take.
    """
    updated = [w.model_copy(update={"is_retake": False}) for w in words]
    if len(updated) < 4:
        return updated, []

    # Group into spoken utterances separated by sentence punctuation or pauses > 0.42s
    utterances: list[list[int]] = []
    current: list[int] = []

    for idx, w in enumerate(updated):
        if current:
            prev = updated[current[-1]]
            pause = w.start - prev.end
            ends_sentence = prev.text.strip().endswith((".", "!", "?"))
            if ends_sentence or pause >= 0.42:
                utterances.append(current)
                current = []
        current.append(idx)
    if current:
        utterances.append(current)

    def clean_tokens(indices: list[int]) -> list[str]:
        return [
            _normalize_word(updated[i].text)
            for i in indices
            if not updated[i].is_filler and _normalize_word(updated[i].text)
        ]

    retakes: list[RetakeGroup] = []
    marked_indices: set[int] = set()

    for u_idx in range(len(utterances) - 1):
        idxs_a = utterances[u_idx]
        toks_a = clean_tokens(idxs_a)
        if len(toks_a) < 2:
            continue

        start_a = updated[idxs_a[0]].start
        end_a = updated[idxs_a[-1]].end

        best_match: Optional[tuple[float, str, list[int]]] = None

        # Compare against up to the next 3 utterances within 25 seconds
        for v_idx in range(u_idx + 1, min(len(utterances), u_idx + 4)):
            idxs_b = utterances[v_idx]
            start_b = updated[idxs_b[0]].start
            if start_b - end_a > 25.0:
                break
            toks_b = clean_tokens(idxs_b)
            if len(toks_b) < 2:
                continue

            # 1. False start / restarted prefix match (e.g. "Today we're going" -> "Today we're going to cook")
            prefix_len = 0
            for ta, tb in zip(toks_a, toks_b):
                if ta == tb:
                    prefix_len += 1
                else:
                    break

            is_false_start = (
                prefix_len >= 2
                and len(toks_a) <= len(toks_b) + 2
                and (prefix_len / len(toks_a)) >= 0.65
            )

            # 2. Full repeated sentence similarity
            str_a = " ".join(toks_a)
            str_b = " ".join(toks_b)
            sim = SequenceMatcher(None, str_a, str_b).ratio()

            if is_false_start:
                score = max(sim, prefix_len / len(toks_a))
                best_match = (score, "False start / restarted sentence", idxs_b)
                break
            elif len(toks_a) >= 3 and sim >= 0.64:
                best_match = (sim, "Repeated sentence take", idxs_b)
                break

        if best_match is not None:
            score, reason, kept_idxs = best_match
            for i in idxs_a:
                updated[i].is_retake = True
                marked_indices.add(i)
            take_text = " ".join(updated[i].text for i in idxs_a).strip()
            kept_text = " ".join(updated[i].text for i in kept_idxs).strip()
            retakes.append(
                RetakeGroup(
                    id=f"retake_{len(retakes)}",
                    start=start_a,
                    end=end_a,
                    word_ids=[updated[i].id for i in idxs_a],
                    take_text=take_text,
                    kept_text=kept_text,
                    similarity=round(float(score), 2),
                    reason=reason,
                    deleted=False,
                )
            )

    return updated, retakes


def detect_silences(
    video_path: Path,
    duration: float,
    threshold_db: float = -35.0,
    min_silence_duration: float = 0.55,
    padding_seconds: float = 0.14,
    words: Optional[list[WordToken]] = None,
) -> list[SilenceGap]:
    """Detects silent gaps using FFmpeg silencedetect (audio-only fast path) + inter-word dead air."""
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

    raw_gaps: list[tuple[float, float]] = []
    for idx, s in enumerate(starts):
        e = ends[idx] if idx < len(ends) else duration
        if e - s >= min_silence_duration:
            raw_gaps.append((max(0.0, s), min(duration, e)))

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


def _transcribe_with_mlx(
    video_path: Path,
    duration: float,
    language: Optional[str],
    model_size: str,
    job_id: Optional[str] = None,
) -> tuple[list[WordToken], str, float]:
    repo = MLX_MODEL_REPOS.get(model_size, MLX_MODEL_REPOS["base"])
    job_manager.update(
        job_id,
        progress=12.0,
        stage="Transcribing on Apple Silicon GPU (MLX)",
        message=f"Running {model_size} model...",
    )
    out = mlx_whisper.transcribe(
        str(video_path),
        path_or_hf_repo=repo,
        language=language or None,
        word_timestamps=True,
        initial_prompt=VERBATIM_PROMPT,
    )
    if job_manager.is_cancelled(job_id):
        raise JobCancelledError("Transcription cancelled by user.")

    words: list[WordToken] = []
    idx = 0
    for seg in out.get("segments", []):
        for w in seg.get("words", []) or []:
            text = (w.get("word") or "").strip()
            if not text:
                continue
            words.append(
                WordToken(
                    id=f"w_{idx}",
                    text=text,
                    start=round(max(0.0, float(w.get("start", 0.0))), 3),
                    end=round(min(duration, float(w.get("end", 0.0))), 3),
                    probability=round(float(w.get("probability", 1.0)), 3),
                    is_filler=False,
                    is_retake=False,
                    deleted=False,
                )
            )
            idx += 1

    detected_lang = out.get("language") or language or "en"
    job_manager.update(job_id, progress=82.0, stage="Scanning fillers, retakes & silences")
    return words, detected_lang, 0.99


def transcribe_video(
    video_path: Path,
    duration: float,
    language: Optional[str] = None,
    model_size: str = "base",
    engine: str = "auto",
    filler_words: Optional[list[str]] = None,
    silence_threshold_db: float = -35.0,
    min_silence_duration: float = 0.55,
    padding_seconds: float = 0.14,
    max_words_per_cue: int = 4,
    job_id: Optional[str] = None,
    on_progress: Optional[Callable[[float, str], None]] = None,
) -> dict:
    """
    Runs local word-level transcription (Apple Silicon MLX GPU if available, else
    multi-threaded faster-whisper) + filler, retake, and silence detection.
    """
    use_mlx = HAS_MLX_WHISPER and engine in ("auto", "mlx")
    words: list[WordToken] = []
    detected_lang = language or "en"
    lang_prob = 0.0
    engine_used = "faster-whisper"

    if use_mlx:
        try:
            words, detected_lang, lang_prob = _transcribe_with_mlx(
                video_path, duration, language, model_size, job_id=job_id
            )
            engine_used = "mlx-whisper (GPU)"
        except JobCancelledError:
            raise
        except Exception:
            use_mlx = False

    if not use_mlx:
        job_manager.update(
            job_id,
            progress=5.0,
            stage="Loading Whisper model",
            message=f"Preparing faster-whisper ({model_size})...",
        )
        model = _get_model(model_size)
        segments, info = model.transcribe(
            str(video_path),
            language=language or None,
            word_timestamps=True,
            vad_filter=False,  # Keep raw audio so short fillers like "hmm" / "hein" aren't dropped
            initial_prompt=VERBATIM_PROMPT,
        )
        detected_lang = info.language or (language or "en")
        lang_prob = round(float(info.language_probability or 0.0), 3)

        idx = 0
        safe_dur = max(0.1, duration)
        for segment in segments:
            if job_manager.is_cancelled(job_id):
                raise JobCancelledError("Transcription cancelled by user.")

            pct = 8.0 + min(1.0, float(segment.end) / safe_dur) * 74.0
            msg = f"{int(segment.end)}s / {int(duration)}s ({detected_lang.upper()})"
            job_manager.update(job_id, progress=pct, stage="Transcribing speech", message=msg)
            if on_progress:
                on_progress(pct, msg)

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
                        is_retake=False,
                        deleted=False,
                    )
                )
                idx += 1

    if job_manager.is_cancelled(job_id):
        raise JobCancelledError("Transcription cancelled by user.")

    job_manager.update(job_id, progress=86.0, stage="Detecting fillers, retakes & silences", message="Analyzing...")
    active_fillers = filler_words if filler_words is not None else DEFAULT_FILLER_WORDS
    words = detect_filler_words(words, active_fillers)
    words, retakes = detect_retakes(words)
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
    retake_time = sum(max(0.0, r.end - r.start) for r in retakes)
    silence_time = sum(max(0.0, s.cut_end - s.cut_start) for s in silences)

    job_manager.update(job_id, progress=98.0, stage="Finalizing transcript", message=f"{len(words)} words")

    return {
        "language": detected_lang,
        "language_probability": lang_prob,
        "engine_used": engine_used,
        "words": words,
        "silences": silences,
        "retakes": retakes,
        "subtitles": subtitles,
        "filler_count": sum(1 for w in words if w.is_filler),
        "silence_count": len(silences),
        "retake_count": len(retakes),
        "estimated_time_saved": round(filler_time + retake_time + silence_time, 2),
    }
