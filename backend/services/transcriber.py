from __future__ import annotations

import importlib.util
import os
import re
from difflib import SequenceMatcher
from pathlib import Path
from typing import Any, Callable, Optional

from models import RetakeGroup, SilenceGap, SubtitleCue, WordToken
from services.job_manager import JobCancelledError, job_manager
from services.vad import HAS_SILERO_VAD, detect_smart_silences

HAS_MLX_WHISPER = importlib.util.find_spec("mlx_whisper") is not None
HAS_PARAKEET_MLX = importlib.util.find_spec("parakeet_mlx") is not None

_MODEL_CACHE: dict[str, Any] = {}
_PARAKEET_MODEL: Any = None

MLX_MODEL_REPOS = {
    "tiny": "mlx-community/whisper-tiny-mlx",
    "base": "mlx-community/whisper-base-mlx",
    "small": "mlx-community/whisper-small-mlx",
    "medium": "mlx-community/whisper-medium-mlx",
    "large-v3-turbo": "mlx-community/whisper-large-v3-turbo",
    "large-v3": "mlx-community/whisper-large-v3-mlx",
}

PARAKEET_MODEL_REPO = "mlx-community/parakeet-tdt-0.6b-v3"
PARAKEET_SUPPORTED_LANGS = {
    None, "", "en", "fr", "es", "de", "it", "pt", "nl", "pl", "ru", "uk", "sv", "da", "fi", "ro",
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


def _get_whisper_model(model_size: str) -> Any:
    if model_size not in _MODEL_CACHE:
        from faster_whisper import WhisperModel

        device = os.getenv("WHISPER_DEVICE", "cpu")
        compute_type = os.getenv("WHISPER_COMPUTE_TYPE", "int8" if device == "cpu" else "float16")
        cpu_threads = max(2, min(12, os.cpu_count() or 6))
        _MODEL_CACHE[model_size] = WhisperModel(
            model_size,
            device=device,
            compute_type=compute_type,
            cpu_threads=cpu_threads,
        )
    return _MODEL_CACHE[model_size]


def _get_parakeet_model() -> Any:
    global _PARAKEET_MODEL
    if _PARAKEET_MODEL is None:
        from parakeet_mlx import from_pretrained  # type: ignore

        _PARAKEET_MODEL = from_pretrained(PARAKEET_MODEL_REPO)
    return _PARAKEET_MODEL


def _normalize_word(text: str) -> str:
    return re.sub(r"[^\w\s']", "", text.lower(), flags=re.UNICODE).strip()


def _collapse_repeats(word: str) -> str:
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
    """Detects repeated sentences and stumbled false starts (auto-retakes)."""
    updated = [w.model_copy(update={"is_retake": False}) for w in words]
    if len(updated) < 4:
        return updated, []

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

    for u_idx in range(len(utterances) - 1):
        idxs_a = utterances[u_idx]
        toks_a = clean_tokens(idxs_a)
        if len(toks_a) < 2:
            continue

        start_a = updated[idxs_a[0]].start
        end_a = updated[idxs_a[-1]].end

        best_match: Optional[tuple[float, str, list[int]]] = None

        for v_idx in range(u_idx + 1, min(len(utterances), u_idx + 4)):
            idxs_b = utterances[v_idx]
            start_b = updated[idxs_b[0]].start
            if start_b - end_a > 25.0:
                break
            toks_b = clean_tokens(idxs_b)
            if len(toks_b) < 2:
                continue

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

            sim = SequenceMatcher(None, " ".join(toks_a), " ".join(toks_b)).ratio()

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
            retakes.append(
                RetakeGroup(
                    id=f"retake_{len(retakes)}",
                    start=start_a,
                    end=end_a,
                    word_ids=[updated[i].id for i in idxs_a],
                    take_text=" ".join(updated[i].text for i in idxs_a).strip(),
                    kept_text=" ".join(updated[i].text for i in kept_idxs).strip(),
                    similarity=round(float(score), 2),
                    reason=reason,
                    deleted=False,
                )
            )

    return updated, retakes


def detect_silences(
    video_path: Path,
    duration: float,
    vad_mode: str = "silero",
    threshold_db: float = -35.0,
    min_silence_duration: float = 0.55,
    padding_seconds: float = 0.14,
    words: Optional[list[WordToken]] = None,
) -> tuple[list[SilenceGap], str]:
    return detect_smart_silences(
        video_path=video_path,
        duration=duration,
        vad_mode=vad_mode,
        threshold_db=threshold_db,
        min_silence_duration=min_silence_duration,
        padding_seconds=padding_seconds,
        words=words,
    )


def build_subtitle_cues(words: list[WordToken], max_words_per_cue: int = 4) -> list[SubtitleCue]:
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


def _transcribe_with_parakeet(
    video_path: Path,
    duration: float,
    language: Optional[str],
    job_id: Optional[str] = None,
) -> tuple[list[WordToken], str, float]:
    job_manager.update(
        job_id,
        progress=12.0,
        stage="Transcribing on Apple Silicon GPU (Parakeet MLX)",
        message="Loading parakeet-tdt-0.6b-v3...",
    )
    model = _get_parakeet_model()
    if job_manager.is_cancelled(job_id):
        raise JobCancelledError("Transcription cancelled by user.")

    job_manager.update(
        job_id,
        progress=30.0,
        stage="Transcribing on Apple Silicon GPU (Parakeet MLX)",
        message="Running chunked GPU inference...",
    )
    result = model.transcribe(str(video_path), chunk_duration=120.0, overlap_duration=15.0)
    if job_manager.is_cancelled(job_id):
        raise JobCancelledError("Transcription cancelled by user.")

    words: list[WordToken] = []
    cur_text = ""
    cur_start: Optional[float] = None
    cur_end = 0.0

    def flush_word() -> None:
        nonlocal cur_text, cur_start, cur_end
        cleaned = cur_text.strip()
        if cleaned and cur_start is not None:
            words.append(
                WordToken(
                    id=f"w_{len(words)}",
                    text=cleaned,
                    start=round(max(0.0, cur_start), 3),
                    end=round(min(duration, max(cur_start + 0.04, cur_end)), 3),
                    probability=0.98,
                    is_filler=False,
                    is_retake=False,
                    deleted=False,
                )
            )
        cur_text = ""
        cur_start = None
        cur_end = 0.0

    for sentence in getattr(result, "sentences", []) or []:
        tokens = getattr(sentence, "tokens", None) or []
        if not tokens:
            sent_words = (getattr(sentence, "text", "") or "").split()
            if sent_words:
                s_start = float(getattr(sentence, "start", 0.0))
                s_end = float(getattr(sentence, "end", s_start + 0.5))
                step = (s_end - s_start) / len(sent_words)
                for idx, sw in enumerate(sent_words):
                    words.append(
                        WordToken(
                            id=f"w_{len(words)}",
                            text=sw,
                            start=round(max(0.0, s_start + idx * step), 3),
                            end=round(min(duration, s_start + (idx + 1) * step), 3),
                            probability=0.95,
                        )
                    )
            continue

        for tok in tokens:
            raw = str(getattr(tok, "text", ""))
            t_start = float(getattr(tok, "start", 0.0))
            t_end = float(getattr(tok, "end", t_start))
            if not raw:
                continue

            starts_new = raw.startswith((" ", "\u2581"))
            piece = raw.replace("\u2581", " ").strip()
            if not piece:
                continue

            if starts_new and cur_text:
                flush_word()
            if cur_start is None:
                cur_start = t_start
            cur_text += piece
            cur_end = max(cur_end, t_end)
        flush_word()

    job_manager.update(job_id, progress=82.0, stage="Scanning fillers, retakes & Silero VAD")
    return words, (language or "en"), 0.99


def _transcribe_with_mlx(
    video_path: Path,
    duration: float,
    language: Optional[str],
    model_size: str,
    job_id: Optional[str] = None,
) -> tuple[list[WordToken], str, float]:
    import mlx_whisper  # type: ignore

    repo = MLX_MODEL_REPOS.get(model_size, MLX_MODEL_REPOS["large-v3-turbo"])
    job_manager.update(
        job_id,
        progress=12.0,
        stage=f"Transcribing on Apple Silicon GPU (MLX {model_size})",
        message=f"Running {repo}...",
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
    job_manager.update(job_id, progress=82.0, stage="Scanning fillers, retakes & Silero VAD")
    return words, detected_lang, 0.99


def transcribe_video(
    video_path: Path,
    duration: float,
    language: Optional[str] = None,
    model_size: str = "large-v3-turbo",
    engine: str = "auto",
    vad_mode: str = "silero",
    filler_words: Optional[list[str]] = None,
    silence_threshold_db: float = -35.0,
    min_silence_duration: float = 0.55,
    padding_seconds: float = 0.14,
    max_words_per_cue: int = 4,
    job_id: Optional[str] = None,
    on_progress: Optional[Callable[[float, str], None]] = None,
) -> dict:
    """
    Runs local word-level transcription:
      1. parakeet-mlx (Apple Silicon GPU — ultra-fast for EN/FR/EU)
      2. mlx-whisper (Apple Silicon GPU — supports up to large-v3-turbo & large-v3, 99 languages incl. Arabic)
      3. faster-whisper (Multi-threaded CPU fallback)
    """
    words: list[WordToken] = []
    detected_lang = language or "en"
    lang_prob = 0.0
    engine_used = f"faster-whisper ({model_size})"
    completed_asr = False

    # If user explicitly picked large-v3 or large-v3-turbo with auto engine, prefer MLX Whisper when available
    # unless they explicitly requested parakeet.
    explicit_max_whisper = model_size in ("large-v3-turbo", "large-v3")
    can_parakeet = HAS_PARAKEET_MLX and (
        engine == "parakeet"
        or (engine == "auto" and not explicit_max_whisper and language in PARAKEET_SUPPORTED_LANGS)
    )
    if can_parakeet:
        try:
            words, detected_lang, lang_prob = _transcribe_with_parakeet(
                video_path, duration, language, job_id=job_id
            )
            engine_used = "parakeet-mlx (GPU)"
            completed_asr = True
        except JobCancelledError:
            raise
        except Exception:
            completed_asr = False

    if not completed_asr and HAS_MLX_WHISPER and engine in ("auto", "mlx", "parakeet"):
        try:
            words, detected_lang, lang_prob = _transcribe_with_mlx(
                video_path, duration, language, model_size, job_id=job_id
            )
            engine_used = f"mlx-whisper ({model_size})"
            completed_asr = True
        except JobCancelledError:
            raise
        except Exception:
            completed_asr = False

    if not completed_asr:
        job_manager.update(
            job_id,
            progress=5.0,
            stage="Loading Whisper model",
            message=f"Preparing faster-whisper ({model_size})...",
        )
        model = _get_whisper_model(model_size)
        segments, info = model.transcribe(
            str(video_path),
            language=language or None,
            word_timestamps=True,
            vad_filter=False,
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

    job_manager.update(
        job_id,
        progress=86.0,
        stage="Detecting fillers, retakes & silences",
        message="Running Silero Neural VAD..." if (vad_mode == "silero" and HAS_SILERO_VAD) else "Scanning gaps...",
    )
    active_fillers = filler_words if filler_words is not None else DEFAULT_FILLER_WORDS
    words = detect_filler_words(words, active_fillers)
    words, retakes = detect_retakes(words)
    silences, vad_used = detect_smart_silences(
        video_path=video_path,
        duration=duration,
        vad_mode=vad_mode,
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
        "vad_used": vad_used,
        "words": words,
        "silences": silences,
        "retakes": retakes,
        "subtitles": subtitles,
        "filler_count": sum(1 for w in words if w.is_filler),
        "silence_count": len(silences),
        "retake_count": len(retakes),
        "estimated_time_saved": round(filler_time + retake_time + silence_time, 2),
    }
