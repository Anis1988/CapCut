from __future__ import annotations

import math
import subprocess
from pathlib import Path
from typing import Literal, Optional

from PIL import Image, ImageDraw, ImageFont, ImageOps

from services.job_manager import JobCancelledError, job_manager
from services.video_processor import _video_encoder_args, get_ffmpeg_capabilities

RevealMode = Literal["wipe_lr", "wipe_bounce", "split_lr"]


def _resolve_reveal_dims(aspect_ratio: str, resolution: str) -> tuple[int, int]:
    base_short = {"720p": 720, "1080p": 1080, "4k": 2160}.get(resolution, 1080)
    if aspect_ratio == "16:9":
        h = base_short
        w = int(round(h * 16 / 9))
    elif aspect_ratio == "1:1":
        w = h = base_short
    elif aspect_ratio == "4:5":
        w = base_short
        h = int(round(w * 5 / 4))
    else:
        w = base_short
        h = int(round(w * 16 / 9))
    w = max(2, w - (w % 2))
    h = max(2, h - (h % 2))
    return w, h


def _load_font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    candidates = [
        "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
        "/System/Library/Fonts/Helvetica.ttc",
        "/System/Library/Fonts/SFNS.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    ]
    for path in candidates:
        if Path(path).exists():
            try:
                return ImageFont.truetype(path, size=size)
            except Exception:
                continue
    return ImageFont.load_default()


def _prepare_cover_image(img_path: Path, width: int, height: int) -> Image.Image:
    with Image.open(img_path) as raw:
        oriented = ImageOps.exif_transpose(raw).convert("RGB")
        return ImageOps.fit(oriented, (width, height), method=Image.Resampling.LANCZOS, centering=(0.5, 0.5))


def _draw_pill_label(
    draw: ImageDraw.ImageDraw,
    text: str,
    x: int,
    y: int,
    font: ImageFont.FreeTypeFont | ImageFont.ImageFont,
    align_right: bool = False,
) -> None:
    if not text.strip():
        return
    bbox = draw.textbbox((0, 0), text, font=font)
    tw = bbox[2] - bbox[0]
    th = bbox[3] - bbox[1]
    pad_x = max(14, int(th * 0.75))
    pad_y = max(8, int(th * 0.42))
    box_w = tw + pad_x * 2
    box_h = th + pad_y * 2
    bx0 = x - box_w if align_right else x
    by0 = y
    draw.rounded_rectangle(
        [bx0, by0, bx0 + box_w, by0 + box_h],
        radius=box_h // 2,
        fill=(12, 15, 24, 190),
        outline=(255, 255, 255, 160),
        width=2,
    )
    draw.text((bx0 + pad_x, by0 + pad_y - bbox[1]), text, font=font, fill=(255, 255, 255, 255))


def capture_video_frame_png(
    video_path: Path,
    timestamp: float,
    out_png: Path,
) -> dict:
    """Extracts a crisp, tone-mapped PNG frame from video_path at the given timestamp."""
    caps = get_ffmpeg_capabilities()
    ffmpeg_bin = caps["ffmpeg_bin"]
    t = max(0.0, float(timestamp))

    cmd = [
        ffmpeg_bin,
        "-y",
        "-v", "error",
        "-ss", f"{t:.3f}",
        "-i", str(video_path),
        "-frames:v", "1",
        "-q:v", "2",
        str(out_png),
    ]
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0 or not out_png.exists():
        raise RuntimeError(f"Could not capture frame at {t:.2f}s: {res.stderr.strip()}")

    with Image.open(out_png) as img:
        w, h = img.size
    return {"width": w, "height": h}


def render_before_after_video(
    before_path: Path,
    after_path: Path,
    output_video: Path,
    mode: RevealMode = "wipe_lr",
    duration: float = 4.0,
    fps: int = 30,
    aspect_ratio: str = "9:16",
    resolution: str = "1080p",
    before_label: str = "BEFORE",
    after_label: str = "AFTER",
    show_labels: bool = True,
    job_id: Optional[str] = None,
) -> Path:
    """Renders an animated Before & After slider wipe or side-by-side split reveal at 10-bit Master quality."""
    if not before_path.exists() or not after_path.exists():
        raise FileNotFoundError("Both Before and After images must exist.")

    caps = get_ffmpeg_capabilities()
    ffmpeg_bin = caps["ffmpeg_bin"]
    out_w, out_h = _resolve_reveal_dims(aspect_ratio, resolution)
    fps = max(24, min(60, int(fps)))
    dur = max(1.5, min(12.0, float(duration)))
    total_frames = max(1, int(round(dur * fps)))

    job_manager.update(job_id, progress=6.0, stage="Preparing Before & After frames", message="Scaling images...")
    before_img = _prepare_cover_image(before_path, out_w, out_h)
    after_img = _prepare_cover_image(after_path, out_w, out_h)

    font_size = max(22, int(round(min(out_w, out_h) * 0.036)))
    font = _load_font(font_size)
    label_y = int(round(out_h * 0.14)) if aspect_ratio == "9:16" else int(round(out_h * 0.06))
    margin_x = int(round(out_w * 0.05))
    divider_w = max(4, int(round(out_w * 0.005)))
    handle_r = max(18, int(round(min(out_w, out_h) * 0.028)))

    use_10bit = bool(caps.get("hevc_encoder"))
    codec_choice = "hevc_10bit" if use_10bit else "h264"
    use_hw = bool(caps.get("hardware_encoder") or caps.get("hevc_encoder"))

    def _run_encode(hw_flag: bool) -> None:
        v_args, enc_label = _video_encoder_args(hw_flag, caps, resolution, "master", codec_choice)
        cmd = [
            ffmpeg_bin,
            "-y",
            "-v", "error",
            "-f", "rawvideo",
            "-pix_fmt", "rgb24",
            "-s", f"{out_w}x{out_h}",
            "-r", str(fps),
            "-i", "pipe:0",
            "-f", "lavfi",
            "-i", f"anullsrc=r=48000:cl=stereo:d={dur:.3f}",
            "-map", "0:v:0",
            "-map", "1:a:0",
            *v_args,
            "-colorspace", "bt709",
            "-color_primaries", "bt709",
            "-color_trc", "bt709",
            "-c:a", "aac", "-b:a", "192k", "-ar", "48000",
            "-shortest",
            "-movflags", "+faststart",
            str(output_video),
        ]

        proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE)
        assert proc.stdin is not None

        try:
            for i in range(total_frames):
                if job_id and job_manager.is_cancelled(job_id):
                    proc.kill()
                    raise JobCancelledError("Cancelled by user.")

                u = i / max(1, total_frames - 1)
                if mode == "split_lr":
                    split_ratio = 0.5
                elif mode == "wipe_bounce":
                    # Hold 0.12 -> sweep to 0.92 -> sweep back to 0.12 -> finish at 0.88
                    if u < 0.12:
                        split_ratio = 0.12
                    elif u < 0.50:
                        p = (u - 0.12) / 0.38
                        eased = 0.5 - 0.5 * math.cos(math.pi * p)
                        split_ratio = 0.12 + 0.78 * eased
                    elif u < 0.85:
                        p = (u - 0.50) / 0.35
                        eased = 0.5 - 0.5 * math.cos(math.pi * p)
                        split_ratio = 0.90 - 0.78 * eased
                    else:
                        p = (u - 0.85) / 0.15
                        eased = 0.5 - 0.5 * math.cos(math.pi * p)
                        split_ratio = 0.12 + 0.78 * eased
                else:
                    # wipe_lr: hold briefly on Before, glide smoothly to After, hold briefly
                    if u < 0.12:
                        split_ratio = 0.0
                    elif u > 0.86:
                        split_ratio = 1.0
                    else:
                        p = (u - 0.12) / 0.74
                        split_ratio = 0.5 - 0.5 * math.cos(math.pi * p)

                split_x = int(round(split_ratio * out_w))
                # Left side shows After (revealed), right side shows Before (being wiped away)
                # For split_lr, left is Before and right is After (classic side-by-side)
                if mode == "split_lr":
                    frame = before_img.copy()
                    right_crop = after_img.crop((split_x, 0, out_w, out_h))
                    frame.paste(right_crop, (split_x, 0))
                else:
                    frame = before_img.copy()
                    if split_x > 0:
                        left_crop = after_img.crop((0, 0, split_x, out_h))
                        frame.paste(left_crop, (0, 0))

                overlay = Image.new("RGBA", (out_w, out_h), (0, 0, 0, 0))
                draw = ImageDraw.Draw(overlay)

                # Glowing vertical divider line + slider handle
                if 2 < split_x < out_w - 2:
                    draw.rectangle(
                        [split_x - divider_w * 2, 0, split_x + divider_w * 2, out_h],
                        fill=(34, 211, 238, 70),
                    )
                    draw.rectangle(
                        [split_x - divider_w // 2, 0, split_x + divider_w // 2, out_h],
                        fill=(255, 255, 255, 245),
                    )
                    if mode != "split_lr":
                        cy = out_h // 2
                        draw.ellipse(
                            [split_x - handle_r, cy - handle_r, split_x + handle_r, cy + handle_r],
                            fill=(14, 17, 26, 225),
                            outline=(255, 255, 255, 255),
                            width=3,
                        )
                        tri = max(6, handle_r // 3)
                        draw.polygon(
                            [(split_x - tri - 3, cy), (split_x - 3, cy - tri), (split_x - 3, cy + tri)],
                            fill=(34, 211, 238, 255),
                        )
                        draw.polygon(
                            [(split_x + tri + 3, cy), (split_x + 3, cy - tri), (split_x + 3, cy + tri)],
                            fill=(34, 211, 238, 255),
                        )

                if show_labels:
                    if mode == "split_lr":
                        _draw_pill_label(draw, before_label, margin_x, label_y, font, align_right=False)
                        _draw_pill_label(draw, after_label, out_w - margin_x, label_y, font, align_right=True)
                    else:
                        if split_x > margin_x + 120:
                            _draw_pill_label(draw, after_label, margin_x, label_y, font, align_right=False)
                        if split_x < out_w - margin_x - 120:
                            _draw_pill_label(draw, before_label, out_w - margin_x, label_y, font, align_right=True)

                composited = Image.alpha_composite(frame.convert("RGBA"), overlay).convert("RGB")
                proc.stdin.write(composited.tobytes())

                if i % max(1, fps // 4) == 0 or i == total_frames - 1:
                    pct = 10.0 + ((i + 1) / total_frames) * 86.0
                    job_manager.update(
                        job_id,
                        progress=round(pct, 1),
                        stage=f"Rendering Before/After · {enc_label}",
                        message=f"Frame {i + 1} / {total_frames}",
                    )
        finally:
            try:
                proc.stdin.close()
            except Exception:
                pass

        _, stderr_bytes = proc.communicate()
        if proc.returncode != 0:
            raise RuntimeError(stderr_bytes.decode("utf-8", errors="ignore").strip() or "Before/After encode failed.")

    try:
        _run_encode(use_hw)
    except JobCancelledError:
        output_video.unlink(missing_ok=True)
        raise
    except RuntimeError:
        if not use_hw:
            raise
        _run_encode(False)

    return output_video
