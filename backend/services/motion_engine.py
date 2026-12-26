from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, Field

from models import SubtitleCue, TimeRange, WordToken
from services.subtitle_engine import compute_keep_ranges


class ClipSequenceItem(BaseModel):
    id: str
    source_start: float = Field(..., ge=0.0)
    source_end: float = Field(..., ge=0.0)
    kind: Literal["original", "copied", "moved"] = "original"
    label: Optional[str] = None
    ignore_cuts: bool = False


class SpeedRampSegment(BaseModel):
    id: str
    label: str = "Timelapse"
    start: float = Field(..., ge=0.0)
    end: float = Field(..., ge=0.0)
    speed: float = Field(default=2.0, ge=0.25, le=8.0)
    mute_audio: bool = False
    enabled: bool = True


class ZoomCue(BaseModel):
    id: str
    label: str = "Close-Up"
    start: float = Field(..., ge=0.0)
    end: float = Field(..., ge=0.0)
    x: float = Field(default=0.5, ge=0.0, le=1.0)
    y: float = Field(default=0.5, ge=0.0, le=1.0)
    scale: float = Field(default=1.75, ge=1.05, le=3.0)
    ease_sec: float = Field(default=0.35, ge=0.05, le=1.5)
    enabled: bool = True


class VoiceoverTrack(BaseModel):
    id: str
    label: str = "Voiceover"
    filename: str
    start_time: float = Field(default=0.0, ge=0.0)
    duration: float = Field(default=0.0, ge=0.0)
    volume: float = Field(default=1.0, ge=0.0, le=2.5)
    mute_original: bool = False
    enabled: bool = True


class WhiteBalanceSettings(BaseModel):
    temperature: float = Field(default=0.0, ge=-1.0, le=1.0)
    tint: float = Field(default=0.0, ge=-1.0, le=1.0)


class ProductTagOverlay(BaseModel):
    id: str
    brand: str = ""
    product: str = ""
    shade: str = ""
    start: float = Field(default=0.0, ge=0.0)
    end: float = Field(default=4.0, ge=0.0)
    position: Literal["top-left", "top-right", "bottom-left", "bottom-right"] = "top-left"
    theme: Literal["glass", "rose", "cream", "dark"] = "glass"
    enabled: bool = True


class PipOverlayItem(BaseModel):
    id: str
    label: str = "Study Card"
    filename: str
    start: float = Field(default=0.0, ge=0.0)
    end: float = Field(default=5.0, ge=0.0)
    layout: Literal["card-tr", "card-tl", "card-br", "card-bl", "split-top", "split-bottom"] = "card-tr"
    scale: float = Field(default=0.38, ge=0.18, le=0.65)
    rounded: bool = True
    enabled: bool = True


def resolve_keep_ranges_with_sequence(
    window_start: float,
    window_end: float,
    cut_ranges: list[TimeRange],
    clip_sequence: Optional[list[ClipSequenceItem]] = None,
    min_keep_duration: float = 0.25,
) -> list[TimeRange]:
    """
    Resolves ordered source TimeRanges to render.
    - When `clip_sequence` is empty, behaves identically to `compute_keep_ranges`.
    - When `clip_sequence` is provided (from Cut/Copy/Paste A-B rearrangements),
      preserves the exact user-chosen clip order while still removing deleted fillers/silences
      inside each clip (and safely preserving copied/moved silent B-roll clips).
    """
    if not clip_sequence:
        return compute_keep_ranges(
            window_start, window_end, cut_ranges, min_keep_duration=min_keep_duration
        )

    ordered: list[TimeRange] = []
    for item in clip_sequence:
        s = max(window_start, min(window_end, float(item.source_start)))
        e = max(window_start, min(window_end, float(item.source_end)))
        if e - s <= 0.03:
            continue

        if item.ignore_cuts or not cut_ranges:
            ordered.append(TimeRange(start=round(s, 3), end=round(e, 3)))
            continue

        sub_keeps = compute_keep_ranges(s, e, cut_ranges, min_keep_duration=min_keep_duration)
        if sub_keeps:
            ordered.extend(sub_keeps)
        elif item.kind in ("copied", "moved"):
            # If user intentionally copied/moved a silent B-roll span, keep it instead of dropping it
            ordered.append(TimeRange(start=round(s, 3), end=round(e, 3)))

    return ordered


def split_keep_ranges_with_ramps(
    keep_ranges: list[TimeRange],
    speed_ramps: Optional[list[SpeedRampSegment]],
    global_speed: float = 1.0,
) -> list[dict]:
    """Splits active keep_ranges along enabled SpeedRampSegment boundaries."""
    active_ramps = [
        r for r in (speed_ramps or [])
        if r.enabled and r.end > r.start + 0.05
    ]
    active_ramps.sort(key=lambda r: r.start)

    base_speed = max(0.25, min(4.0, float(global_speed)))
    pieces: list[dict] = []
    out_cursor = 0.0

    for seg in keep_ranges:
        cuts = {round(seg.start, 4), round(seg.end, 4)}
        for r in active_ramps:
            if seg.start + 0.02 < r.start < seg.end - 0.02:
                cuts.add(round(r.start, 4))
            if seg.start + 0.02 < r.end < seg.end - 0.02:
                cuts.add(round(r.end, 4))

        pts = sorted(cuts)
        for i in range(len(pts) - 1):
            a, b = pts[i], pts[i + 1]
            if b - a < 0.02:
                continue
            mid = (a + b) / 2.0
            matched = next((r for r in active_ramps if r.start <= mid <= r.end), None)
            ramp_mult = float(matched.speed) if matched else 1.0
            eff_speed = max(0.25, min(8.0, base_speed * ramp_mult))
            mute = bool(matched.mute_audio) if matched else False
            out_dur = (b - a) / eff_speed
            pieces.append(
                {
                    "start": a,
                    "end": b,
                    "speed": eff_speed,
                    "mute_audio": mute,
                    "out_start": out_cursor,
                    "out_end": out_cursor + out_dur,
                }
            )
            out_cursor += out_dur

    return pieces


def _piece_output_offsets(
    pieces: list[dict],
    join_overlaps: Optional[list[float]] = None,
) -> list[tuple[float, float, float, float, float]]:
    """Returns (src_start, src_end, eff_speed, out_start, out_end) accounting for dissolve overlaps."""
    rows: list[tuple[float, float, float, float, float]] = []
    cursor = 0.0
    for idx, p in enumerate(pieces):
        if idx > 0 and join_overlaps and idx - 1 < len(join_overlaps):
            cursor = max(0.0, cursor - (join_overlaps[idx - 1] / p["speed"]))
        dur = (p["end"] - p["start"]) / p["speed"]
        rows.append((p["start"], p["end"], p["speed"], cursor, cursor + dur))
        cursor += dur
    return rows


def _group_contiguous_passages(
    rows: list[tuple[float, float, float, float, float]],
) -> list[list[tuple[float, float, float, float, float]]]:
    """
    Groups consecutive output rows that are contiguous in source time (e.g. split only by a speed ramp).
    Non-contiguous jumps (cuts, moved clips, or duplicated copied clips) start a fresh passage so
    subtitles and overlays move or duplicate accurately without stretching across jumps.
    """
    if not rows:
        return []
    passages: list[list[tuple[float, float, float, float, float]]] = [[rows[0]]]
    for row in rows[1:]:
        prev = passages[-1][-1]
        if abs(row[0] - prev[1]) <= 0.05:
            passages[-1].append(row)
        else:
            passages.append([row])
    return passages


def _map_interval_in_passage(
    start: float,
    end: float,
    passage: list[tuple[float, float, float, float, float]],
    min_dur: float = 0.04,
) -> Optional[tuple[float, float]]:
    out_a: Optional[float] = None
    out_b: Optional[float] = None
    for s, e, spd, os_, _oe in passage:
        ov_s = max(start, s)
        ov_e = min(end, e)
        if ov_e <= ov_s + 0.01:
            continue
        ma = os_ + (ov_s - s) / spd
        mb = os_ + (ov_e - s) / spd
        if out_a is None or ma < out_a:
            out_a = ma
        if out_b is None or mb > out_b:
            out_b = mb
    if out_a is None or out_b is None or out_b - out_a < min_dur:
        return None
    return round(out_a, 3), round(out_b, 3)


def remap_intervals_to_output(
    start: float,
    end: float,
    pieces: list[dict],
    join_overlaps: Optional[list[float]] = None,
    min_dur: float = 0.04,
) -> list[tuple[float, float]]:
    """
    Maps a source-timeline [start, end] interval onto every matching occurrence in the
    post-cut / post-sequence / post-speed output timeline.
    """
    rows = _piece_output_offsets(pieces, join_overlaps)
    if not rows or end <= start + 0.02:
        return []
    out: list[tuple[float, float]] = []
    for passage in _group_contiguous_passages(rows):
        mapped = _map_interval_in_passage(start, end, passage, min_dur=min_dur)
        if mapped:
            out.append(mapped)
    return out


def remap_interval_to_output(
    start: float,
    end: float,
    pieces: list[dict],
    join_overlaps: Optional[list[float]] = None,
) -> Optional[tuple[float, float]]:
    """Backward-compatible helper returning the first mapped output interval."""
    hits = remap_intervals_to_output(start, end, pieces, join_overlaps=join_overlaps)
    return hits[0] if hits else None


def map_source_time_to_output(
    t: float,
    pieces: list[dict],
    join_overlaps: Optional[list[float]] = None,
) -> Optional[float]:
    rows = _piece_output_offsets(pieces, join_overlaps)
    if not rows:
        return None
    for s, e, spd, os_, _oe in rows:
        if s <= t <= e:
            return os_ + (t - s) / spd
    for s, _e, _spd, os_, _oe in rows:
        if t <= s:
            return os_
    return rows[-1][4]


def remap_subtitles_with_pieces(
    subtitles: list[SubtitleCue],
    pieces: list[dict],
    join_overlaps: Optional[list[float]] = None,
) -> list[SubtitleCue]:
    """
    Remaps subtitle cues and word timings across cuts, Cut/Copy/Paste clip rearrangements,
    and variable-speed ramps. Moved clips shift their captions; copied clips duplicate captions
    cleanly at each occurrence.
    """
    rows = _piece_output_offsets(pieces, join_overlaps)
    if not rows or not subtitles:
        return []

    passages = _group_contiguous_passages(rows)
    remapped: list[SubtitleCue] = []

    for p_idx, passage in enumerate(passages):
        p_src_min = min(r[0] for r in passage)
        p_src_max = max(r[1] for r in passage)

        for cue in subtitles:
            if cue.end <= p_src_min + 0.01 or cue.start >= p_src_max - 0.01:
                continue

            if cue.words:
                new_words: list[WordToken] = []
                for w in cue.words:
                    if w.deleted:
                        continue
                    mw = _map_interval_in_passage(w.start, w.end, passage, min_dur=0.025)
                    if mw:
                        new_words.append(w.model_copy(update={"start": mw[0], "end": mw[1]}))
                if not new_words:
                    continue
                remapped.append(
                    cue.model_copy(
                        update={
                            "id": f"{cue.id}_p{p_idx}" if len(passages) > 1 else cue.id,
                            "start": new_words[0].start,
                            "end": new_words[-1].end,
                            "text": " ".join(w.text for w in new_words).strip() or cue.text,
                            "words": new_words,
                        }
                    )
                )
            else:
                mapped_cue = _map_interval_in_passage(cue.start, cue.end, passage, min_dur=0.04)
                if not mapped_cue:
                    continue
                remapped.append(
                    cue.model_copy(
                        update={
                            "id": f"{cue.id}_p{p_idx}" if len(passages) > 1 else cue.id,
                            "start": mapped_cue[0],
                            "end": mapped_cue[1],
                            "words": [],
                        }
                    )
                )

    remapped.sort(key=lambda c: (c.start, c.end))
    return remapped


def remap_zoom_cues_to_output(
    zoom_cues: Optional[list[ZoomCue]],
    pieces: list[dict],
    join_overlaps: Optional[list[float]] = None,
) -> list[dict]:
    """Projects source-timeline Click-to-Zoom cues onto every matching occurrence in the output timeline."""
    rows = _piece_output_offsets(pieces, join_overlaps)
    if not rows or not zoom_cues:
        return []

    mapped: list[dict] = []
    for cue in zoom_cues:
        if not cue.enabled or cue.end <= cue.start + 0.08 or cue.scale <= 1.02:
            continue
        occurrences = remap_intervals_to_output(
            cue.start, cue.end, pieces, join_overlaps=join_overlaps, min_dur=0.12
        )
        for out_a, out_b in occurrences:
            ease = max(0.05, min(float(cue.ease_sec), (out_b - out_a) / 2.2))
            mapped.append(
                {
                    "start": round(out_a, 4),
                    "end": round(out_b, 4),
                    "x": max(0.0, min(1.0, float(cue.x))),
                    "y": max(0.0, min(1.0, float(cue.y))),
                    "scale": max(1.05, min(3.0, float(cue.scale))),
                    "ease": round(ease, 4),
                }
            )

    mapped.sort(key=lambda c: c["start"])
    return mapped


def build_zoompan_filter(
    mapped_cues: list[dict],
    out_w: int,
    out_h: int,
    fps: int,
) -> Optional[str]:
    """Builds a smooth cosine-eased FFmpeg zoompan filter targeting exact (x, y) focal points."""
    if not mapped_cues:
        return None

    t_expr = f"(on/{fps:.4f})"
    z_terms: list[str] = []
    for c in mapped_cues:
        s = c["start"]
        e = c["end"]
        r = c["ease"]
        delta = round(c["scale"] - 1.0, 4)
        ramp = f"min(1,min(({t_expr}-{s:.4f})/{r:.4f},({e:.4f}-{t_expr})/{r:.4f}))"
        eased = f"(0.5-0.5*cos(PI*clip({ramp},0,1)))"
        z_terms.append(f"if(between({t_expr},{s:.4f},{e:.4f}),{delta:.4f}*{eased},0)")

    z_expr = "1+" + "+".join(z_terms)

    fx_expr = "0.5"
    fy_expr = "0.5"
    for c in reversed(mapped_cues):
        s = c["start"]
        e = c["end"]
        fx_expr = f"if(between({t_expr},{s:.4f},{e:.4f}),{c['x']:.4f},{fx_expr})"
        fy_expr = f"if(between({t_expr},{s:.4f},{e:.4f}),{c['y']:.4f},{fy_expr})"

    x_expr = f"clip(({fx_expr})*iw-(iw/zoom/2),0,iw-iw/zoom)"
    y_expr = f"clip(({fy_expr})*ih-(ih/zoom/2),0,ih-ih/zoom)"

    return (
        f"zoompan=z='{z_expr}':x='{x_expr}':y='{y_expr}'"
        f":d=1:s={out_w}x{out_h}:fps={fps}"
    )
