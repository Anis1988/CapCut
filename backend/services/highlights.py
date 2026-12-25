from __future__ import annotations

import re
from models import HighlightClip, SilenceGap, WordToken

HOOK_PATTERNS = [
    r"\b(secret|mistake|never|always|important|best|worst|actually|finally|watch|look|tip|trick|hack|why|how to|stop|don't|first|second|third)\b",
    r"\b(astuce|secret|erreur|jamais|toujours|important|meilleur|regarde|voici|pourquoi|comment|attention)\b",
]


def _waveform_energy(waveform: list[float], duration: float, start: float, end: float) -> float:
    if not waveform or duration <= 0.1:
        return 0.5
    n = len(waveform)
    i0 = max(0, min(n - 1, int((start / duration) * n)))
    i1 = max(i0 + 1, min(n, int((end / duration) * n)))
    seg = waveform[i0:i1]
    return sum(seg) / max(1, len(seg))


def _group_sentences(words: list[WordToken]) -> list[dict]:
    active = [w for w in words if not w.deleted]
    if not active:
        return []

    sentences: list[dict] = []
    buf: list[WordToken] = []

    def flush() -> None:
        if not buf:
            return
        text = " ".join(w.text.strip() for w in buf).strip()
        sentences.append(
            {
                "start": buf[0].start,
                "end": buf[-1].end,
                "text": text,
                "words": list(buf),
            }
        )
        buf.clear()

    for w in active:
        if buf:
            pause = w.start - buf[-1].end
            ends_punct = buf[-1].text.strip().endswith((".", "!", "?"))
            if ends_punct or pause > 0.75 or (w.end - buf[0].start) > 12.0:
                flush()
        buf.append(w)
    flush()
    return sentences


def find_best_highlights(
    duration: float,
    waveform: list[float],
    words: list[WordToken],
    silences: list[SilenceGap],
    target_duration: float = 45.0,
    min_duration: float = 18.0,
    max_duration: float = 75.0,
    max_clips: int = 5,
) -> list[HighlightClip]:
    """
    Finds and ranks the most engaging self-contained highlight clips from a long video
    using transcript hooks, speaking pace, clean sentence boundaries, and vocal energy.
    """
    if duration <= 5.0:
        return []

    min_d = min(min_duration, duration * 0.4)
    max_d = min(max_duration, duration)
    target_d = max(min_d, min(max_d, target_duration))

    sentences = _group_sentences(words)
    candidates: list[dict] = []

    if sentences:
        # Build candidate clips aligned to natural sentence starts & ends
        for i in range(len(sentences)):
            s_start = sentences[i]["start"]
            for j in range(i, len(sentences)):
                s_end = sentences[j]["end"]
                dur = s_end - s_start
                if dur < min_d:
                    continue
                if dur > max_d:
                    break

                chunk_sents = sentences[i : j + 1]
                chunk_words = [w for s in chunk_sents for w in s["words"]]
                full_text = " ".join(s["text"] for s in chunk_sents).strip()
                first_sent = chunk_sents[0]["text"]

                # 1. Speaking pace & density (ideal 2.0 - 3.6 words/sec)
                wps = len(chunk_words) / max(1.0, dur)
                pace_score = max(0.0, 1.0 - abs(wps - 2.7) / 2.2)

                # 2. Vocal energy from waveform
                energy = _waveform_energy(waveform, duration, s_start, s_end)
                energy_score = min(1.0, energy * 1.4)

                # 3. Hook & engagement score
                hook_hits = 0
                reasons: list[str] = []
                lower_first = first_sent.lower()
                lower_full = full_text.lower()

                if "?" in first_sent or "?" in full_text:
                    hook_hits += 1
                    reasons.append("Strong question hook")
                if "!" in full_text:
                    hook_hits += 1
                for pat in HOOK_PATTERNS:
                    if re.search(pat, lower_first):
                        hook_hits += 2
                        reasons.append("Engaging opening phrase")
                        break
                    elif re.search(pat, lower_full):
                        hook_hits += 1
                        break

                if re.search(r"\b\d+\b", lower_full):
                    hook_hits += 1
                    reasons.append("Concrete steps / numbers")

                hook_score = min(1.0, hook_hits / 3.5)

                # 4. Target duration fit & low silence ratio
                dur_fit = max(0.0, 1.0 - abs(dur - target_d) / max(15.0, target_d))
                sil_time = sum(
                    max(0.0, min(s_end, sl.end) - max(s_start, sl.start)) for sl in silences
                )
                dead_air_ratio = sil_time / max(1.0, dur)
                flow_score = max(0.0, 1.0 - dead_air_ratio * 2.2)

                if pace_score >= 0.72:
                    reasons.append("Energetic pacing")
                if energy_score >= 0.65:
                    reasons.append("High vocal energy")
                if dead_air_ratio < 0.12:
                    reasons.append("Clean continuous flow")
                if not reasons:
                    reasons.append("Complete self-contained moment")

                raw_score = (
                    0.32 * hook_score
                    + 0.25 * pace_score
                    + 0.20 * energy_score
                    + 0.13 * flow_score
                    + 0.10 * dur_fit
                )
                score_100 = int(round(max(45, min(99, 40 + raw_score * 60))))

                # Short catchy title from opening sentence
                clean_title = re.sub(r"\s+", " ", first_sent).strip()
                if len(clean_title) > 46:
                    clean_title = clean_title[:43].rsplit(" ", 1)[0] + "..."

                candidates.append(
                    {
                        "start": round(max(0.0, s_start - 0.15), 2),
                        "end": round(min(duration, s_end + 0.2), 2),
                        "duration": round(min(duration, s_end + 0.2) - max(0.0, s_start - 0.15), 2),
                        "score": score_100,
                        "title": clean_title or "Highlight Moment",
                        "reasons": reasons[:3],
                        "preview_text": full_text[:180] + ("..." if len(full_text) > 180 else ""),
                    }
                )
    else:
        # Pure audio-energy highlight fallback when video hasn't been transcribed yet
        step = max(5.0, target_d * 0.4)
        t = 0.0
        while t + min_d <= duration:
            e = min(duration, t + target_d)
            energy = _waveform_energy(waveform, duration, t, e)
            score_100 = int(round(max(50, min(95, 45 + energy * 55))))
            candidates.append(
                {
                    "start": round(t, 2),
                    "end": round(e, 2),
                    "duration": round(e - t, 2),
                    "score": score_100,
                    "title": f"High-Energy Clip ({int(t // 60)}:{int(t % 60):02d})",
                    "reasons": ["High audio energy peak"],
                    "preview_text": "Transcribe the video for hook & sentence-aware highlight ranking.",
                }
            )
            t += step

    # Non-maximum suppression: pick top non-overlapping clips
    candidates.sort(key=lambda c: c["score"], reverse=True)
    selected: list[dict] = []
    for cand in candidates:
        overlaps = False
        for chosen in selected:
            inter = min(cand["end"], chosen["end"]) - max(cand["start"], chosen["start"])
            if inter > 0.25 * min(cand["duration"], chosen["duration"]):
                overlaps = True
                break
        if not overlaps:
            selected.append(cand)
            if len(selected) >= max_clips:
                break

    selected.sort(key=lambda c: c["score"], reverse=True)
    return [
        HighlightClip(
            id=f"hl_{idx + 1}",
            rank=idx + 1,
            title=item["title"],
            start=item["start"],
            end=item["end"],
            duration=item["duration"],
            score=item["score"],
            reasons=item["reasons"],
            preview_text=item["preview_text"],
        )
        for idx, item in enumerate(selected)
    ]
