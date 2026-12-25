from __future__ import annotations

from pathlib import Path
from typing import Optional

from models import SubtitleCue, SubtitleStyle, TimeRange, WordToken


def merge_ranges(ranges: list[TimeRange], min_gap: float = 0.04) -> list[TimeRange]:
    """Sorts and merges overlapping or nearly touching time ranges."""
    cleaned = [r for r in ranges if r.end > r.start + 0.01]
    if not cleaned:
        return []
    cleaned.sort(key=lambda r: r.start)
    merged: list[TimeRange] = [TimeRange(start=cleaned[0].start, end=cleaned[0].end)]
    for curr in cleaned[1:]:
        last = merged[-1]
        if curr.start <= last.end + min_gap:
            last.end = max(last.end, curr.end)
        else:
            merged.append(TimeRange(start=curr.start, end=curr.end))
    return merged


def compute_keep_ranges(
    window_start: float,
    window_end: float,
    cut_ranges: list[TimeRange],
    min_keep_duration: float = 0.25,
) -> list[TimeRange]:
    """
    Inverts cut_ranges inside [window_start, window_end] into kept playback intervals.
    Merges adjacent cuts separated by micro-slivers shorter than min_keep_duration
    so deleted silences + adjacent fillers never leave glitchy 1-3 frame blips.
    """
    if window_end <= window_start:
        return []
    merged_cuts = merge_ranges(cut_ranges, min_gap=max(0.04, min_keep_duration))
    keeps: list[TimeRange] = []
    cursor = window_start

    for cut in merged_cuts:
        if cut.end <= window_start:
            continue
        if cut.start >= window_end:
            break
        s = max(window_start, cut.start)
        e = min(window_end, cut.end)
        if s > cursor + 0.05:
            keeps.append(TimeRange(start=round(cursor, 3), end=round(s, 3)))
        cursor = max(cursor, e)

    if window_end > cursor + 0.05:
        keeps.append(TimeRange(start=round(cursor, 3), end=round(window_end, 3)))
    return keeps


def _map_time_to_output(
    orig_t: float,
    keep_ranges: list[TimeRange],
    speed: float = 1.0,
    join_overlaps: Optional[list[float]] = None,
) -> Optional[float]:
    """Maps an original video timestamp to its exact timestamp after cuts, dissolves, and speed."""
    elapsed = 0.0
    for idx, seg in enumerate(keep_ranges):
        if idx > 0 and join_overlaps and idx - 1 < len(join_overlaps):
            elapsed = max(0.0, elapsed - join_overlaps[idx - 1])
        if orig_t < seg.start:
            return None
        if seg.start <= orig_t <= seg.end:
            return round((elapsed + (orig_t - seg.start)) / max(speed, 0.25), 3)
        elapsed += seg.end - seg.start
    return None


def remap_subtitles(
    subtitles: list[SubtitleCue],
    keep_ranges: list[TimeRange],
    speed: float = 1.0,
    join_overlaps: Optional[list[float]] = None,
) -> list[SubtitleCue]:
    """Re-times all subtitle cues and word-level karaoke timestamps after cuts, dissolves & speed."""
    if not keep_ranges or not subtitles:
        return []

    remapped: list[SubtitleCue] = []
    for cue in subtitles:
        if cue.words:
            new_words: list[WordToken] = []
            for w in cue.words:
                if w.deleted:
                    continue
                for idx, seg in enumerate(keep_ranges):
                    ov_start = max(w.start, seg.start)
                    ov_end = min(w.end, seg.end)
                    if ov_end - ov_start >= 0.03:
                        mapped_s = _map_time_to_output(ov_start, keep_ranges, speed, join_overlaps)
                        mapped_e = _map_time_to_output(ov_end, keep_ranges, speed, join_overlaps)
                        if mapped_s is not None and mapped_e is not None and mapped_e > mapped_s:
                            new_words.append(
                                w.model_copy(update={"start": mapped_s, "end": mapped_e})
                            )
                        break
            if new_words:
                remapped.append(
                    SubtitleCue(
                        id=cue.id,
                        start=new_words[0].start,
                        end=new_words[-1].end,
                        text=" ".join(w.text for w in new_words).strip(),
                        words=new_words,
                    )
                )
        else:
            for seg in keep_ranges:
                ov_start = max(cue.start, seg.start)
                ov_end = min(cue.end, seg.end)
                if ov_end - ov_start >= 0.08:
                    mapped_s = _map_time_to_output(ov_start, keep_ranges, speed, join_overlaps)
                    mapped_e = _map_time_to_output(ov_end, keep_ranges, speed, join_overlaps)
                    if mapped_s is not None and mapped_e is not None and mapped_e > mapped_s:
                        remapped.append(
                            SubtitleCue(
                                id=f"{cue.id}_{len(remapped)}",
                                start=mapped_s,
                                end=mapped_e,
                                text=cue.text,
                                words=[],
                            )
                        )
    return remapped


def _fmt_srt_time(seconds: float) -> str:
    ms = int(round(max(0.0, seconds) * 1000))
    h, rem = divmod(ms, 3_600_000)
    m, rem = divmod(rem, 60_000)
    s, ms = divmod(rem, 1000)
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"


def _fmt_vtt_time(seconds: float) -> str:
    return _fmt_srt_time(seconds).replace(",", ".")


def _fmt_ass_time(seconds: float) -> str:
    cs = int(round(max(0.0, seconds) * 100))
    h, rem = divmod(cs, 360_000)
    m, rem = divmod(rem, 6_000)
    s, cs = divmod(rem, 100)
    return f"{h:d}:{m:02d}:{s:02d}.{cs:02d}"


def _hex_to_ass_color(hex_color: str, alpha: int = 0) -> str:
    """Converts #RRGGBB to ASS &HAABBGGRR format."""
    cleaned = hex_color.strip().lstrip("#")
    if len(cleaned) != 6:
        cleaned = "FFFFFF"
    r, g, b = cleaned[0:2], cleaned[2:4], cleaned[4:6]
    return f"&H{alpha:02X}{b}{g}{r}".upper()


def _escape_ass(text: str) -> str:
    return text.replace("\\", "\\\\").replace("{", "\\{").replace("}", "\\}").replace("\n", "\\N")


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
    play_res_x: int = 1080,
    play_res_y: int = 1920,
) -> Path:
    """
    Generates CapCut-style ASS subtitles with native libass spring pop-in (\t()) motion
    and word-by-word highlight presets (Hormozi Bold Pop, Karaoke, Classic Box, Minimal, Neon).
    """
    primary = _hex_to_ass_color(style.primary_color, 0)
    highlight = _hex_to_ass_color(style.highlight_color, 0)
    outline = _hex_to_ass_color(style.outline_color, 0)
    shadow_col = _hex_to_ass_color("#000000", 110)

    border_style = 1
    outline_w = style.outline_width
    shadow = 2
    bold = -1

    if style.preset == "classic":
        border_style = 3
        shadow_col = _hex_to_ass_color("#000000", 85)
        outline_w = max(6, style.outline_width + 4)
        shadow = 0
    elif style.preset == "minimal":
        bold = 0
        outline_w = max(1, style.outline_width // 2)
        shadow = 1
    elif style.preset == "neon":
        outline = highlight
        outline_w = max(3, style.outline_width)
        shadow = 4

    scale_factor = min(play_res_x, play_res_y) / 1080.0
    font_size = max(24, int(round(style.font_size * scale_factor)))
    pos_x = play_res_x // 2
    pos_y = int(play_res_y * (max(10, min(95, style.position_y)) / 100.0))

    header = [
        "[Script Info]",
        "ScriptType: v4.00+",
        f"PlayResX: {play_res_x}",
        f"PlayResY: {play_res_y}",
        "ScaledBorderAndShadow: yes",
        "",
        "[V4+ Styles]",
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, "
        "Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, "
        "Alignment, MarginL, MarginR, MarginV, Encoding",
        f"Style: Default,{style.font_name},{font_size},{primary},{highlight},{outline},{shadow_col},"
        f"{bold},0,0,0,100,100,0,0,{border_style},{outline_w},{shadow},5,40,40,40,1",
        "",
        "[Events]",
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ]

    events: list[str] = []
    use_pop = bool(style.animate_pop)
    # Crisp CapCut spring-in animation (scales 86% -> 106% -> 100% in 135ms)
    spring_in = r"\fscx86\fscy86\t(0,75,\fscx106\fscy106)\t(75,135,\fscx100\fscy100)" if use_pop else ""
    soft_fade = r"\fad(55,40)" if use_pop else ""

    for cue in subtitles:
        raw_text = cue.text.strip()
        if not raw_text:
            continue

        if style.preset in ("hormozi", "karaoke") and cue.words:
            for active_idx, active_word in enumerate(cue.words):
                w_start = active_word.start
                w_end = cue.words[active_idx + 1].start if active_idx + 1 < len(cue.words) else cue.end
                if w_end <= w_start:
                    w_end = active_word.end
                if w_end <= w_start:
                    continue

                rendered_words: list[str] = []
                for idx, w in enumerate(cue.words):
                    label = _escape_ass(w.text.upper() if style.uppercase else w.text)
                    if idx == active_idx:
                        if style.preset == "hormozi":
                            if use_pop:
                                rendered_words.append(
                                    f"{{\\c{highlight}\\fscx104\\fscy104\\t(0,70,\\fscx118\\fscy118)\\t(70,140,\\fscx112\\fscy112)}}{label}{{\\r}}"
                                )
                            else:
                                rendered_words.append(f"{{\\c{highlight}\\fscx112\\fscy112}}{label}{{\\r}}")
                        else:
                            rendered_words.append(f"{{\\c{highlight}}}{label}{{\\r}}")
                    else:
                        rendered_words.append(label)

                cue_intro = spring_in if (use_pop and active_idx == 0) else ""
                line_text = f"{{\\an5\\pos({pos_x},{pos_y}){cue_intro}}}" + " ".join(rendered_words)
                events.append(
                    f"Dialogue: 0,{_fmt_ass_time(w_start)},{_fmt_ass_time(w_end)},Default,,0,0,0,,{line_text}"
                )
        else:
            display_text = _escape_ass(raw_text.upper() if style.uppercase else raw_text)
            glow = "\\blur3" if style.preset == "neon" else ""
            line_text = f"{{\\an5\\pos({pos_x},{pos_y}){glow}{soft_fade}{spring_in}}}{display_text}"
            events.append(
                f"Dialogue: 0,{_fmt_ass_time(cue.start)},{_fmt_ass_time(cue.end)},Default,,0,0,0,,{line_text}"
            )

    out_path.write_text("\n".join(header + events) + "\n", encoding="utf-8")
    return out_path
