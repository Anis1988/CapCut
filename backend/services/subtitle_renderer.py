from __future__ import annotations

from pathlib import Path
from typing import Optional

from PIL import Image, ImageDraw, ImageFilter, ImageFont

from models import SubtitleCue, SubtitleStyle

_BOLD_FONT_CANDIDATES = [
    "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
    "/Library/Fonts/Arial Bold.ttf",
    "/System/Library/Fonts/Helvetica.ttc",
    "/System/Library/Fonts/Supplemental/Impact.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    "C:/Windows/Fonts/arialbd.ttf",
]

_REGULAR_FONT_CANDIDATES = [
    "/System/Library/Fonts/Supplemental/Arial.ttf",
    "/Library/Fonts/Arial.ttf",
    "/System/Library/Fonts/Helvetica.ttc",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
    "C:/Windows/Fonts/arial.ttf",
]


def _hex_to_rgba(hex_color: str, alpha: int = 255) -> tuple[int, int, int, int]:
    cleaned = hex_color.strip().lstrip("#")
    if len(cleaned) != 6:
        cleaned = "FFFFFF"
    try:
        r = int(cleaned[0:2], 16)
        g = int(cleaned[2:4], 16)
        b = int(cleaned[4:6], 16)
        return (r, g, b, alpha)
    except ValueError:
        return (255, 255, 255, alpha)


def _load_font(size: int, bold: bool = True) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    candidates = _BOLD_FONT_CANDIDATES if bold else _REGULAR_FONT_CANDIDATES
    for path in candidates:
        if Path(path).exists():
            try:
                return ImageFont.truetype(path, size=size)
            except Exception:
                continue
    try:
        return ImageFont.load_default(size=size)
    except TypeError:
        return ImageFont.load_default()


def _expand_caption_events(
    subtitles: list[SubtitleCue],
    style: SubtitleStyle,
) -> list[tuple[float, float, list[tuple[str, bool]]]]:
    """Expands subtitle cues into timed token lists (word-by-word for hormozi/karaoke)."""
    events: list[tuple[float, float, list[tuple[str, bool]]]] = []

    for cue in subtitles:
        if not cue.text.strip():
            continue

        if style.preset in ("hormozi", "karaoke") and cue.words:
            for active_idx, active_word in enumerate(cue.words):
                w_start = active_word.start
                w_end = cue.words[active_idx + 1].start if active_idx + 1 < len(cue.words) else cue.end
                if w_end <= w_start:
                    w_end = active_word.end
                if w_end <= w_start + 0.01:
                    continue
                tokens = [
                    (w.text.upper() if style.uppercase else w.text, idx == active_idx)
                    for idx, w in enumerate(cue.words)
                ]
                events.append((w_start, w_end, tokens))
        else:
            raw_words = cue.text.strip().split()
            tokens = [(w.upper() if style.uppercase else w, False) for w in raw_words]
            if tokens and cue.end > cue.start + 0.01:
                events.append((cue.start, cue.end, tokens))

    events.sort(key=lambda e: e[0])
    return events


def _wrap_tokens(
    tokens: list[tuple[str, bool]],
    draw: ImageDraw.ImageDraw,
    font: ImageFont.FreeTypeFont | ImageFont.ImageFont,
    active_font: ImageFont.FreeTypeFont | ImageFont.ImageFont,
    max_width: int,
    space_w: float,
) -> list[list[tuple[str, bool, float]]]:
    lines: list[list[tuple[str, bool, float]]] = []
    current_line: list[tuple[str, bool, float]] = []
    current_w = 0.0

    for text, is_active in tokens:
        f = active_font if is_active else font
        tw = float(draw.textlength(text, font=f))
        added_w = tw if not current_line else space_w + tw
        if current_line and (current_w + added_w) > max_width:
            lines.append(current_line)
            current_line = [(text, is_active, tw)]
            current_w = tw
        else:
            current_line.append((text, is_active, tw))
            current_w += added_w

    if current_line:
        lines.append(current_line)
    return lines


def _render_caption_png(
    tokens: list[tuple[str, bool]],
    style: SubtitleStyle,
    out_w: int,
    strip_h: int,
    font_size: int,
    stroke_width: int,
    out_path: Path,
) -> None:
    img = Image.new("RGBA", (out_w, strip_h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    is_bold = style.preset != "minimal"
    font = _load_font(font_size, bold=is_bold)
    active_size = int(round(font_size * 1.12)) if style.preset == "hormozi" else font_size
    active_font = _load_font(active_size, bold=True)

    space_w = float(draw.textlength(" ", font=font)) * 1.15
    max_text_w = int(out_w * 0.86)
    lines = _wrap_tokens(tokens, draw, font, active_font, max_text_w, space_w)
    if not lines:
        img.save(out_path, "PNG")
        return

    line_height = int(round(active_size * 1.24))
    total_text_h = len(lines) * line_height
    start_y = max(8, (strip_h - total_text_h) // 2)

    primary_rgba = _hex_to_rgba(style.primary_color, 255)
    highlight_rgba = _hex_to_rgba(style.highlight_color, 255)
    outline_rgba = _hex_to_rgba(style.outline_color, 255)
    shadow_rgba = (0, 0, 0, 175)

    # Classic preset: draw semi-transparent rounded box behind text
    if style.preset == "classic":
        max_line_w = max(
            sum(w for _, _, w in ln) + space_w * max(0, len(ln) - 1) for ln in lines
        )
        pad_x = int(font_size * 0.45)
        pad_y = int(font_size * 0.25)
        box_l = max(8, int((out_w - max_line_w) / 2) - pad_x)
        box_r = min(out_w - 8, int((out_w + max_line_w) / 2) + pad_x)
        box_t = max(4, start_y - pad_y)
        box_b = min(strip_h - 4, start_y + total_text_h + pad_y)
        draw.rounded_rectangle(
            [box_l, box_t, box_r, box_b],
            radius=max(8, font_size // 4),
            fill=(0, 0, 0, 185),
        )

    # Neon preset: draw blurred glow layer under crisp text
    glow_img: Optional[Image.Image] = None
    glow_draw: Optional[ImageDraw.ImageDraw] = None
    if style.preset == "neon":
        glow_img = Image.new("RGBA", (out_w, strip_h), (0, 0, 0, 0))
        glow_draw = ImageDraw.Draw(glow_img)

    effective_stroke = stroke_width
    if style.preset == "minimal":
        effective_stroke = max(1, stroke_width // 2)
    elif style.preset == "classic":
        effective_stroke = max(1, stroke_width // 2)

    for line_idx, line in enumerate(lines):
        line_w = sum(w for _, _, w in line) + space_w * max(0, len(line) - 1)
        x = (out_w - line_w) / 2.0
        base_y = start_y + line_idx * line_height

        for word_text, is_active, tw in line:
            f = active_font if is_active else font
            y_offset = int((active_size - font_size) * 0.55) if not is_active else 0
            y = base_y + y_offset
            fill_col = highlight_rgba if is_active else primary_rgba
            stroke_col = highlight_rgba if style.preset == "neon" else outline_rgba

            if glow_draw is not None:
                glow_draw.text(
                    (x, y),
                    word_text,
                    font=f,
                    fill=highlight_rgba,
                    stroke_width=max(3, stroke_width + 2),
                    stroke_fill=highlight_rgba,
                )

            # Soft drop shadow
            if style.preset != "classic":
                draw.text(
                    (x + 2, y + 3),
                    word_text,
                    font=f,
                    fill=shadow_rgba,
                    stroke_width=effective_stroke,
                    stroke_fill=shadow_rgba,
                )

            draw.text(
                (x, y),
                word_text,
                font=f,
                fill=fill_col,
                stroke_width=effective_stroke,
                stroke_fill=stroke_col,
            )
            x += tw + space_w

    if glow_img is not None:
        glow_img = glow_img.filter(ImageFilter.GaussianBlur(radius=max(4, stroke_width * 2)))
        img = Image.alpha_composite(glow_img, img)

    img.save(out_path, "PNG")


def build_png_subtitle_concat(
    subtitles: list[SubtitleCue],
    style: SubtitleStyle,
    work_dir: Path,
    out_w: int,
    out_h: int,
) -> Optional[tuple[Path, int]]:
    """
    Renders subtitles to transparent RGBA PNG strips + an FFmpeg concat manifest.
    Works on EVERY FFmpeg build (including Homebrew default ffmpeg without libass).
    Returns (concat_manifest_path, overlay_y) or None if no captions to render.
    """
    events = _expand_caption_events(subtitles, style)
    if not events:
        return None

    work_dir.mkdir(parents=True, exist_ok=True)
    scale_factor = min(out_w, out_h) / 1080.0
    font_size = max(24, int(round(style.font_size * scale_factor)))
    stroke_width = max(1, int(round(style.outline_width * scale_factor)))

    strip_h = min(out_h, max(200, int(round(font_size * 4.8))))
    strip_h = max(2, strip_h - (strip_h % 2))

    pos_y = int(out_h * (max(10, min(95, style.position_y)) / 100.0))
    overlay_y = max(0, min(out_h - strip_h, pos_y - strip_h // 2))

    blank_name = "blank.png"
    Image.new("RGBA", (out_w, strip_h), (0, 0, 0, 0)).save(work_dir / blank_name, "PNG")

    concat_lines = ["ffconcat version 1.0"]
    cursor = 0.0
    rendered_count = 0

    for ev_start, ev_end, tokens in events:
        s = max(cursor, ev_start)
        if ev_end <= s + 0.015:
            continue
        if s - cursor > 0.01:
            concat_lines.append(f"file '{blank_name}'")
            concat_lines.append(f"duration {s - cursor:.4f}")

        img_name = f"sub_{rendered_count:04d}.png"
        _render_caption_png(
            tokens=tokens,
            style=style,
            out_w=out_w,
            strip_h=strip_h,
            font_size=font_size,
            stroke_width=stroke_width,
            out_path=work_dir / img_name,
        )
        concat_lines.append(f"file '{img_name}'")
        concat_lines.append(f"duration {ev_end - s:.4f}")
        cursor = ev_end
        rendered_count += 1

    if rendered_count == 0:
        return None

    # Trailing blank frame so the last caption disappears cleanly at its end timestamp
    concat_lines.append(f"file '{blank_name}'")
    concat_lines.append("duration 0.5000")
    concat_lines.append(f"file '{blank_name}'")

    manifest_path = work_dir / "subs.ffconcat"
    manifest_path.write_text("\n".join(concat_lines) + "\n", encoding="utf-8")
    return manifest_path, overlay_y
