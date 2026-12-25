from __future__ import annotations

from pathlib import Path
from typing import Optional

from PIL import Image, ImageDraw, ImageFont, ImageOps

from services.motion_engine import (
    PipOverlayItem,
    ProductTagOverlay,
    WhiteBalanceSettings,
)


def _clamp(val: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, val))


def build_white_balance_filter(wb: Optional[WhiteBalanceSettings]) -> Optional[str]:
    """Converts Warm/Cool temperature & Green/Magenta tint into a 10-bit-safe FFmpeg colorbalance filter."""
    if wb is None:
        return None
    temp = _clamp(float(wb.temperature), -1.0, 1.0)
    tint = _clamp(float(wb.tint), -1.0, 1.0)
    if abs(temp) < 0.005 and abs(tint) < 0.005:
        return None

    r = _clamp(temp * 0.22 + tint * 0.08, -0.35, 0.35)
    g = _clamp(-tint * 0.18, -0.35, 0.35)
    b = _clamp(-temp * 0.22 + tint * 0.08, -0.35, 0.35)
    rh, gh, bh = r * 0.72, g * 0.72, b * 0.72

    return (
        f"colorbalance="
        f"rs={r:.3f}:gs={g:.3f}:bs={b:.3f}:"
        f"rm={r:.3f}:gm={g:.3f}:bm={b:.3f}:"
        f"rh={rh:.3f}:gh={gh:.3f}:bh={bh:.3f}"
    )


def _load_font(size: int, bold: bool = True) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    candidates = (
        [
            "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
            "/System/Library/Fonts/Helvetica.ttc",
            "/System/Library/Fonts/SFNS.ttf",
            "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        ]
        if bold
        else [
            "/System/Library/Fonts/Supplemental/Arial.ttf",
            "/System/Library/Fonts/Helvetica.ttc",
            "/System/Library/Fonts/SFNS.ttf",
            "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        ]
    )
    for path in candidates:
        if Path(path).exists():
            try:
                return ImageFont.truetype(path, size=size)
            except Exception:
                continue
    return ImageFont.load_default()


def _theme_palette(theme: str) -> dict[str, tuple[int, int, int, int]]:
    if theme == "rose":
        return {
            "bg": (45, 16, 30, 218),
            "border": (244, 114, 182, 220),
            "accent": (244, 114, 182, 255),
            "title": (255, 255, 255, 255),
            "sub": (251, 207, 232, 240),
        }
    if theme == "cream":
        return {
            "bg": (250, 246, 240, 235),
            "border": (214, 196, 174, 240),
            "accent": (180, 120, 86, 255),
            "title": (28, 25, 23, 255),
            "sub": (87, 83, 78, 245),
        }
    if theme == "dark":
        return {
            "bg": (10, 12, 18, 235),
            "border": (63, 63, 70, 230),
            "accent": (34, 211, 238, 255),
            "title": (255, 255, 255, 255),
            "sub": (212, 212, 216, 235),
        }
    # glass (default)
    return {
        "bg": (16, 20, 30, 205),
        "border": (255, 255, 255, 140),
        "accent": (232, 121, 249, 255),
        "title": (255, 255, 255, 255),
        "sub": (228, 228, 231, 235),
    }


def render_product_tag_png(
    tag: ProductTagOverlay,
    out_w: int,
    out_h: int,
    out_png: Path,
) -> tuple[Path, int, int]:
    """Renders an aesthetic Product & Shade callout pill card PNG and returns (path, x, y)."""
    min_dim = min(out_w, out_h)
    is_vertical = out_h > out_w
    brand_font = _load_font(max(14, int(round(min_dim * 0.022))), bold=True)
    prod_font = _load_font(max(18, int(round(min_dim * 0.030))), bold=True)
    shade_font = _load_font(max(14, int(round(min_dim * 0.023))), bold=False)

    brand_txt = tag.brand.strip().upper()
    prod_txt = tag.product.strip() or "Product"
    shade_txt = f"Shade: {tag.shade.strip()}" if tag.shade.strip() else ""

    probe_img = Image.new("RGBA", (16, 16), (0, 0, 0, 0))
    probe_draw = ImageDraw.Draw(probe_img)

    lines: list[tuple[str, ImageFont.FreeTypeFont | ImageFont.ImageFont, str]] = []
    if brand_txt:
        lines.append((brand_txt, brand_font, "accent"))
    lines.append((prod_txt, prod_font, "title"))
    if shade_txt:
        lines.append((shade_txt, shade_font, "sub"))

    max_tw = 0
    line_heights: list[int] = []
    for text, fnt, _role in lines:
        bb = probe_draw.textbbox((0, 0), text, font=fnt)
        max_tw = max(max_tw, bb[2] - bb[0])
        line_heights.append(bb[3] - bb[1])

    pad_x = max(18, int(round(min_dim * 0.028)))
    pad_y = max(12, int(round(min_dim * 0.018)))
    dot_space = max(16, int(round(min_dim * 0.024)))
    gap_y = max(5, int(round(min_dim * 0.008)))

    card_w = min(int(round(out_w * 0.76)), max_tw + pad_x * 2 + dot_space)
    card_h = sum(line_heights) + gap_y * max(0, len(lines) - 1) + pad_y * 2

    canvas = Image.new("RGBA", (card_w + 8, card_h + 8), (0, 0, 0, 0))
    draw = ImageDraw.Draw(canvas)
    pal = _theme_palette(tag.theme)
    radius = max(14, int(round(card_h * 0.24)))

    # Soft shadow
    draw.rounded_rectangle(
        [4, 6, card_w + 4, card_h + 6],
        radius=radius,
        fill=(0, 0, 0, 95),
    )
    # Main card
    draw.rounded_rectangle(
        [2, 2, card_w + 2, card_h + 2],
        radius=radius,
        fill=pal["bg"],
        outline=pal["border"],
        width=2,
    )
    # Left accent bar
    bar_w = max(5, int(round(min_dim * 0.007)))
    draw.rounded_rectangle(
        [pad_x - 4, pad_y + 2, pad_x - 4 + bar_w, card_h - pad_y + 2],
        radius=bar_w // 2,
        fill=pal["accent"],
    )

    tx = pad_x + dot_space - 4
    ty = pad_y + 2
    for idx, (text, fnt, role) in enumerate(lines):
        bb = draw.textbbox((0, 0), text, font=fnt)
        draw.text((tx, ty - bb[1]), text, font=fnt, fill=pal[role])
        ty += line_heights[idx] + gap_y

    canvas.save(out_png, format="PNG")

    # Safe-zone aware placement
    margin_l = int(round(out_w * 0.045))
    margin_r = int(round(out_w * (0.18 if is_vertical else 0.045)))
    margin_t = int(round(out_h * (0.13 if is_vertical else 0.06)))
    margin_b = int(round(out_h * (0.24 if is_vertical else 0.12)))

    cw, ch = canvas.size
    if tag.position == "top-right":
        x = max(margin_l, out_w - margin_r - cw)
        y = margin_t
    elif tag.position == "bottom-left":
        x = margin_l
        y = max(margin_t, out_h - margin_b - ch)
    elif tag.position == "bottom-right":
        x = max(margin_l, out_w - margin_r - cw)
        y = max(margin_t, out_h - margin_b - ch)
    else:
        x = margin_l
        y = margin_t

    return out_png, int(x), int(y)


def render_pip_overlay_png(
    pip: PipOverlayItem,
    src_img_path: Path,
    out_w: int,
    out_h: int,
    out_png: Path,
) -> tuple[Path, int, int]:
    """Prepares a rounded floating PiP card or 50% top/bottom split-screen panel PNG and returns (path, x, y)."""
    is_vertical = out_h > out_w

    with Image.open(src_img_path) as raw:
        img = ImageOps.exif_transpose(raw).convert("RGBA")

    if pip.layout in ("split-top", "split-bottom"):
        panel_w = out_w
        panel_h = max(2, out_h // 2)
        bg = Image.new("RGBA", (panel_w, panel_h), (12, 15, 24, 245))
        fitted = ImageOps.contain(img, (panel_w - 24, panel_h - 24), method=Image.Resampling.LANCZOS)
        ox = (panel_w - fitted.width) // 2
        oy = (panel_h - fitted.height) // 2
        bg.paste(fitted, (ox, oy), fitted)

        draw = ImageDraw.Draw(bg)
        bar_y = panel_h - 4 if pip.layout == "split-top" else 0
        draw.rectangle([0, bar_y, panel_w, bar_y + 4], fill=(34, 211, 238, 220))
        bg.save(out_png, format="PNG")
        y_pos = 0 if pip.layout == "split-top" else out_h - panel_h
        return out_png, 0, int(y_pos)

    # Floating rounded card
    scale = _clamp(float(pip.scale), 0.18, 0.65)
    target_w = max(80, int(round(out_w * scale)))
    max_h = int(round(out_h * 0.48))
    aspect = img.height / max(1, img.width)
    target_h = int(round(target_w * aspect))
    if target_h > max_h:
        target_h = max_h
        target_w = max(80, int(round(target_h / max(0.05, aspect))))

    resized = img.resize((target_w, target_h), Image.Resampling.LANCZOS)
    radius = max(14, int(round(min(target_w, target_h) * 0.06))) if pip.rounded else 0

    if radius > 0:
        mask = Image.new("L", (target_w, target_h), 0)
        mdraw = ImageDraw.Draw(mask)
        mdraw.rounded_rectangle([0, 0, target_w - 1, target_h - 1], radius=radius, fill=255)
        card = Image.new("RGBA", (target_w, target_h), (0, 0, 0, 0))
        card.paste(resized, (0, 0), mask)
    else:
        card = resized

    pad = 8
    canvas = Image.new("RGBA", (target_w + pad * 2, target_h + pad * 2), (0, 0, 0, 0))
    cdraw = ImageDraw.Draw(canvas)
    cdraw.rounded_rectangle(
        [pad, pad + 3, pad + target_w, pad + target_h + 3],
        radius=radius,
        fill=(0, 0, 0, 110),
    )
    canvas.paste(card, (pad, pad), card)
    cdraw.rounded_rectangle(
        [pad, pad, pad + target_w - 1, pad + target_h - 1],
        radius=radius,
        outline=(255, 255, 255, 200),
        width=3,
    )
    canvas.save(out_png, format="PNG")

    margin_l = int(round(out_w * 0.04))
    margin_r = int(round(out_w * (0.17 if is_vertical else 0.04)))
    margin_t = int(round(out_h * (0.12 if is_vertical else 0.05)))
    margin_b = int(round(out_h * (0.23 if is_vertical else 0.10)))

    cw, ch = canvas.size
    if pip.layout == "card-tl":
        x, y = margin_l, margin_t
    elif pip.layout == "card-bl":
        x, y = margin_l, max(margin_t, out_h - margin_b - ch)
    elif pip.layout == "card-br":
        x, y = max(margin_l, out_w - margin_r - cw), max(margin_t, out_h - margin_b - ch)
    else:  # card-tr
        x, y = max(margin_l, out_w - margin_r - cw), margin_t

    return out_png, int(x), int(y)
