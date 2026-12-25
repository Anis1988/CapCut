from __future__ import annotations

from pathlib import Path
from typing import Optional

from models import SubtitleCue, SubtitleStyle, TimeRange, WordToken


def merge_ranges(ranges: list[TimeRange], min_gap: float = 0.02) -> list[TimeRange]:
    valid = [r for r in ranges if r.end > r.start + 0.01]
    if not valid:
        return []
    valid.sort(key=lambda r: r.start)
    merged: list[TimeRange] = [TimeRange(start=valid[0].start, end=valid[0].end)]
    for r in valid[1:]:
        if r.start <= merged[-1].end + min_gap:
            merged[-1].end = max(merged[-1].end, r.end)
        else:
            merged.append(TimeRange(start=r.start, end=r.end))
    return merged


def compute_keep_ranges(
    start: float,
    end: float,
    cut_ranges: list[TimeRange],
    min_keep_duration: float = 0.25,
) -> list[TimeRange]:
    """
    Returns kept intervals within [start, end] after subtracting cut_ranges.
    Absorbs tiny micro-slivers shorter than min_keep_duration trapped between cuts
    (e.g. a 100ms breath blip between a silence and 'hmm') for natural continuation.
    """
    merged_cuts = merge_ranges(cut_ranges, min_gap=max(0.02, min_keep_duration))
    cursor = start
    keeps: list[TimeRange] = []

    for cut in merged_cuts:
        c_start = max(start, cut.start)
        c_end = min(end, cut.end)
        if c_end <= c_start:
            continue
        if c_start > cursor + 0.03:
            keeps.append(TimeRange(start=round(cursor, 3), end=round(c_start, 3)))
        cursor = max(cursor, c_end)

    if end > cursor + 0.03:
        keeps.append(TimeRange(start=round(cursor, 3), end=round(end, 3)))

    # Drop any ultra-short leading/trailing fragments if longer segments exist
    if len(keeps) > 1 and min_keep_duration > 0.05:
        filtered = [k for k in keeps if (k.end - k.start) >= min_keep_duration]
        if filtered:
            keeps = filtered

    return keeps


def _map_interval_to_output(
    src_start: float,
    src_end: float,
    keep_ranges: list[TimeRange],
    speed: float = 1.0,
    join_overlaps: Optional[list[float]] = None,
) -> Optional[tuple[float, float]]:
    """Maps a source interval [src_start, src_end] onto the concatenated/blended output timeline."""
    out_cursor = 0.0
    mapped_start: Optional[float] = None
    mapped_end: Optional[float] = None

    for idx, seg in enumerate(keep_ranges):
        if idx > 0 and join_overlaps and (idx - 1) < len(join_overlaps):
            out_cursor = max(0.0, out_cursor - join_overlaps[idx - 1])

        seg_len = seg.end - seg.start
        overlap_s = max(src_start, seg.start)
        overlap_e = min(src_end, seg.end)
        if overlap_e > overlap_s + 0.01:
            local_s = out_cursor + (overlap_s - seg.start)
            local_e = out_cursor + (overlap_e - seg.start)
            if mapped_start is None:
                mapped_start = local_s
            mapped_end = local_e
        out_cursor += seg_len

    if mapped_start is None or mapped_end is None or mapped_end <= mapped_start:
        return None
    return (round(mapped_start / speed, 3), round(mapped_end / speed, 3))


def remap_subtitles(
    subtitles: list[SubtitleCue],
    keep_ranges: list[TimeRange],
    speed: float = 1.0,
    join_overlaps: Optional[list[float]] = None,
) -> list[SubtitleCue]:
    """Re-times all subtitles and word tokens to stay synced after cutting fillers/silences."""
    remapped: list[SubtitleCue] = []
    for cue in subtitles:
        if cue.words:
            kept_words: list[WordToken] = []
            for w in cue.words:
                if w.deleted:
                    continue
                mapped = _map_interval_to_output(
                    w.start, w.end, keep_ranges, speed=speed, join_overlaps=join_overlaps
                )
                if mapped:
                    kept_words.append(
                        w.model_copy(update={"start": mapped[0], "end": mapped[1]})
                    )
            if not kept_words:
                continue
            remapped.append(
                SubtitleCue(
                    id=cue.id,
                    start=kept_words[0].start,
                    end=kept_words[-1].end,
                    text=" ".join(w.text for w in kept_words),
                    words=kept_words,
                )
            )
        else:
            mapped = _map_interval_to_output(
                cue.start, cue.end, keep_ranges, speed=speed, join_overlaps=join_overlaps
            )
            if not mapped:
                continue
            remapped.append(
                SubtitleCue(
                    id=cue.id,
                    start=mapped[0],
                    end=mapped[1],
                    text=cue.text,
                    words=[],
                )
            )
    return remapped


def _fmt_srt_time(sec: float) -> str:
    ms = int(round(max(0.0, sec) * 1000))
    hours = ms // 3_600_000
    ms %= 3_600_000
    mins = ms // 60_000
    ms %= 60_000
    secs = ms // 1000
    ms %= 1000
    return f"{hours:02d}:{mins:02d}:{secs:02d},{ms:03d}"


def _fmt_vtt_time(sec: float) -> str:
    return _fmt_srt_time(sec).replace(",", ".")


def _fmt_ass_time(sec: float) -> str:
    cs = int(round(max(0.0, sec) * 100))
    hours = cs // 360_000
    cs %= 360_000
    mins = cs // 6_000
    cs %= 6_000
    secs = cs // 100
    cs %= 100
    return f"{hours:d}:{mins:02d}:{secs:02d}.{cs:02d}"


def _hex_to_ass_bgr(hex_color: str, alpha: int = 0) -> str:
    cleaned = hex_color.strip().lstrip("#")
    if len(cleaned) != 6:
        cleaned = "FFFFFF"
    r, g, b = cleaned[0:2], cleaned[2:4], cleaned[4:6]
    return f"&H{alpha:02X}{b}{g}{r}".upper()


def _escape_ass_text(text: str) -> str:
    return text.replace("\\", "\\\\").replace("{", "\\{").replace("}", "\\}")


def generate_srt(subtitles: list[SubtitleCue]) -> str:
    lines: list[str] = []
    for idx, cue in enumerate(subtitles, start=1):
        lines.append(str(idx))
        lines.append(f"{_fmt_srt_time(cue.start)} --> {_fmt_srt_time(cue.end)}")
        lines.append(cue.text.strip())
        lines.append("")
    return "\n".join(lines)


def generate_vtt(subtitles: list[SubtitleCue]) -> str:
    lines = ["WEBVTT", ""]
    for cue in subtitles:
        lines.append(f"{_fmt_vtt_time(cue.start)} --> {_fmt_vtt_time(cue.end)}")
        lines.append(cue.text.strip())
        lines.append("")
    return "\n".join(lines)


def write_ass_file(
    subtitles: list[SubtitleCue],
    style: SubtitleStyle,
    out_path: Path,
    play_res_x: int = 1920,
    play_res_y: int = 1080,
) -> Path:
    """Generates a styled ASS subtitle file with CapCut presets & word-by-word highlighting."""
    scale_factor = min(play_res_x, play_res_y) / 1080.0
    font_size = max(24, int(round(style.font_size * scale_factor)))
    outline = max(1, int(round(style.outline_width * scale_factor)))

    primary = _hex_to_ass_bgr(style.primary_color, alpha=0)
    highlight = _hex_to_ass_bgr(style.highlight_color, alpha=0)
    outline_col = _hex_to_ass_bgr(style.outline_color, alpha=0)
    back_col = "&H80000000"

    bold = -1
    border_style = 1
    shadow = 2

    if style.preset == "classic":
        border_style = 3
        back_col = "&H96000000"
        shadow = 0
    elif style.preset == "minimal":
        bold = 0
        outline = max(1, outline // 2)
        shadow = 1
    elif style.preset == "neon":
        outline_col = highlight
        shadow = 3

    pos_x = play_res_x // 2
    pos_y = int(play_res_y * (max(10, min(95, style.position_y)) / 100.0))

    header = f"""[Script Info]
ScriptType: v4.00+
PlayResX: {play_res_x}
PlayResY: {play_res_y}
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,{style.font_name},{font_size},{primary},{highlight},{outline_col},{back_col},{bold},0,0,0,100,100,0,0,{border_style},{outline},{shadow},5,40,40,40,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    events: list[str] = []

    for cue in subtitles:
        if not cue.text.strip():
            continue

        if style.preset in ("hormozi", "karaoke") and cue.words:
            for active_idx, active_word in enumerate(cue.words):
                w_start = active_word.start
                w_end = cue.words[active_idx + 1].start if active_idx + 1 < len(cue.words) else cue.end
                if w_end <= w_start:
                    w_end = active_word.end
                if w_end <= w_start:
                    continue

                rendered_tokens: list[str] = []
                for idx, w in enumerate(cue.words):
                    token = w.text.upper() if style.uppercase else w.text
                    token = _escape_ass_text(token)
                    if idx == active_idx:
                        if style.preset == "hormozi":
                            rendered_tokens.append(
                                f"{{\\c{highlight}\\fscx112\\fscy112}}{token}{{\\c{primary}\\fscx100\\fscy100}}"
                            )
                        else:
                            rendered_tokens.append(f"{{\\c{highlight}}}{token}{{\\c{primary}}}")
                    else:
                        rendered_tokens.append(token)

                line_text = f"{{\\an5\\pos({pos_x},{pos_y})}}" + " ".join(rendered_tokens)
                events.append(
                    f"Dialogue: 0,{_fmt_ass_time(w_start)},{_fmt_ass_time(w_end)},Default,,0,0,0,,{line_text}"
                )
        else:
            txt = cue.text.upper() if style.uppercase else cue.text
            txt = _escape_ass_text(txt)
            line_text = f"{{\\an5\\pos({pos_x},{pos_y})}}{txt}"
            events.append(
                f"Dialogue: 0,{_fmt_ass_time(cue.start)},{_fmt_ass_time(cue.end)},Default,,0,0,0,,{line_text}"
            )

    out_path.write_text(header + "\n".join(events) + "\n", encoding="utf-8")
    return out_path
