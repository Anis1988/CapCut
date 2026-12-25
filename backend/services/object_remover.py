from __future__ import annotations

import importlib.util
import subprocess
from pathlib import Path
from typing import Any, Optional

from models import RemovalRegion
from services.job_manager import JobCancelledError, job_manager

HAS_OPENCV = (
    importlib.util.find_spec("cv2") is not None
    and importlib.util.find_spec("numpy") is not None
)

_CV2_MOD: Any = None
_NP_MOD: Any = None


def _load_cv2() -> tuple[Any, Any]:
    global _CV2_MOD, _NP_MOD
    if _CV2_MOD is None or _NP_MOD is None:
        import cv2  # type: ignore
        import numpy as np  # type: ignore

        _CV2_MOD = cv2
        _NP_MOD = np
    return _CV2_MOD, _NP_MOD


def _rasterize_region_mask(region: RemovalRegion, width: int, height: int) -> Any:
    """Converts normalized lasso/brush/box coordinates into a uint8 binary mask."""
    cv2, np = _load_cv2()
    mask = np.zeros((height, width), dtype=np.uint8)
    pts = region.points
    if not pts:
        return mask

    pixel_pts = np.array(
        [[int(round(p.x * (width - 1))), int(round(p.y * (height - 1)))] for p in pts],
        dtype=np.int32,
    )

    if region.tool == "box" and len(pixel_pts) >= 2:
        x1, y1 = int(pixel_pts[:, 0].min()), int(pixel_pts[:, 1].min())
        x2, y2 = int(pixel_pts[:, 0].max()), int(pixel_pts[:, 1].max())
        cv2.rectangle(mask, (x1, y1), (x2, y2), 255, thickness=-1)
    elif region.tool == "lasso" and len(pixel_pts) >= 3:
        cv2.fillPoly(mask, [pixel_pts], 255)
        border_px = max(3, int(round(width * 0.006)))
        cv2.polylines(mask, [pixel_pts], isClosed=True, color=255, thickness=border_px)
    else:
        thickness = max(6, int(round(max(0.01, region.brush_size) * width)))
        if len(pixel_pts) == 1:
            cv2.circle(mask, tuple(pixel_pts[0]), thickness // 2, 255, thickness=-1)
        else:
            cv2.polylines(mask, [pixel_pts], isClosed=False, color=255, thickness=thickness, lineType=cv2.LINE_AA)

    return mask


def _inpaint_frame_with_regions(
    frame: Any,
    compiled_regions: list[tuple[RemovalRegion, Any, tuple[int, int, int, int]]],
    timestamp: float,
) -> Any:
    """Applies active removal regions on a single BGR frame using ROI-accelerated inpainting."""
    cv2, np = _load_cv2()
    out = frame
    h, w = frame.shape[:2]

    for region, full_mask, (rx1, ry1, rx2, ry2) in compiled_regions:
        if not region.enabled:
            continue
        if region.end > region.start and not (region.start - 0.05 <= timestamp <= region.end + 0.05):
            continue

        roi = out[ry1:ry2, rx1:rx2]
        roi_mask = full_mask[ry1:ry2, rx1:rx2]
        if roi.size == 0 or not np.any(roi_mask):
            continue

        if out is frame:
            out = frame.copy()
            roi = out[ry1:ry2, rx1:rx2]

        if region.method == "blur":
            k = max(15, int(round(min(w, h) * 0.04)) | 1)
            blurred = cv2.GaussianBlur(roi, (k, k), 0)
            feather = cv2.GaussianBlur(roi_mask.astype(np.float32) / 255.0, (11, 11), 0)[..., None]
            out[ry1:ry2, rx1:rx2] = (blurred * feather + roi * (1.0 - feather)).astype(np.uint8)
        else:
            radius = max(3, min(12, int(round(min(w, h) * 0.008))))
            inpainted = cv2.inpaint(roi, roi_mask, radius, cv2.INPAINT_TELEA)
            dilated = cv2.dilate(roi_mask, np.ones((5, 5), np.uint8), iterations=1)
            feather = cv2.GaussianBlur(dilated.astype(np.float32) / 255.0, (9, 9), 0)[..., None]
            out[ry1:ry2, rx1:rx2] = (inpainted * feather + roi * (1.0 - feather)).astype(np.uint8)

    return out


def _compile_regions(
    regions: list[RemovalRegion], width: int, height: int
) -> list[tuple[RemovalRegion, Any, tuple[int, int, int, int]]]:
    _, np = _load_cv2()
    compiled: list[tuple[RemovalRegion, Any, tuple[int, int, int, int]]] = []
    pad = max(36, int(round(min(width, height) * 0.05)))

    for reg in regions:
        if not reg.enabled or not reg.points:
            continue
        mask = _rasterize_region_mask(reg, width, height)
        ys, xs = np.where(mask > 0)
        if ys.size == 0:
            continue
        rx1 = max(0, int(xs.min()) - pad)
        ry1 = max(0, int(ys.min()) - pad)
        rx2 = min(width, int(xs.max()) + pad + 1)
        ry2 = min(height, int(ys.max()) + pad + 1)
        compiled.append((reg, mask, (rx1, ry1, rx2, ry2)))
    return compiled


def preview_object_removal_frame(
    video_path: Path,
    timestamp: float,
    regions: list[RemovalRegion],
    out_png: Path,
) -> Path:
    """Extracts a single frame at timestamp, applies object removal, and saves a PNG preview."""
    if not HAS_OPENCV:
        raise RuntimeError("OpenCV is not installed. Run: pip install opencv-python-headless")

    cv2, _ = _load_cv2()
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        raise RuntimeError("Could not open video for removal preview.")
    try:
        cap.set(cv2.CAP_PROP_POS_MSEC, max(0.0, timestamp) * 1000.0)
        ok, frame = cap.read()
        if not ok or frame is None:
            cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
            ok, frame = cap.read()
        if not ok or frame is None:
            raise RuntimeError("Could not decode frame at requested timestamp.")

        h, w = frame.shape[:2]
        compiled = _compile_regions(regions, w, h)
        cleaned = _inpaint_frame_with_regions(frame, compiled, timestamp)
        cv2.imwrite(str(out_png), cleaned)
        return out_png
    finally:
        cap.release()


def build_ffmpeg_delogo_filters(
    regions: list[RemovalRegion],
    width: int,
    height: int,
) -> list[str]:
    """Fast pure-FFmpeg delogo fallback when OpenCV is unavailable or user selects delogo."""
    filters: list[str] = []
    for reg in regions:
        if not reg.enabled or not reg.points:
            continue
        xs = [p.x * width for p in reg.points]
        ys = [p.y * height for p in reg.points]
        pad = max(4.0, reg.brush_size * width * 0.5) if reg.tool == "brush" else 4.0
        x = max(1, int(round(min(xs) - pad)))
        y = max(1, int(round(min(ys) - pad)))
        x2 = min(width - 2, int(round(max(xs) + pad)))
        y2 = min(height - 2, int(round(max(ys) + pad)))
        bw = max(4, x2 - x)
        bh = max(4, y2 - y)
        if x + bw >= width - 1:
            bw = max(4, width - 2 - x)
        if y + bh >= height - 1:
            bh = max(4, height - 2 - y)
        enable = ""
        if reg.end > reg.start:
            enable = f":enable='between(t,{reg.start:.3f},{reg.end:.3f})'"
        filters.append(f"delogo=x={x}:y={y}:w={bw}:h={bh}{enable}")
    return filters


def apply_object_removal_pass(
    input_video: Path,
    output_video: Path,
    regions: list[RemovalRegion],
    ffmpeg_bin: str = "ffmpeg",
    job_id: Optional[str] = None,
    progress_start: float = 0.0,
    progress_end: float = 45.0,
) -> Path:
    """
    Runs ROI-accelerated OpenCV inpainting over highlighted regions and muxes
    clean intermediate video with original audio for downstream FFmpeg rendering.
    """
    active = [r for r in regions if r.enabled and r.points and r.method != "delogo"]
    if not active or not HAS_OPENCV:
        return input_video

    cv2, _ = _load_cv2()
    cap = cv2.VideoCapture(str(input_video))
    if not cap.isOpened():
        raise RuntimeError("Failed to open video for object removal.")

    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    fps = float(cap.get(cv2.CAP_PROP_FPS) or 30.0)
    if fps <= 0.1 or fps > 240.0:
        fps = 30.0
    total_frames = max(1, int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 1))

    compiled = _compile_regions(active, width, height)
    if not compiled:
        cap.release()
        return input_video

    cmd = [
        ffmpeg_bin,
        "-y",
        "-v", "error",
        "-f", "rawvideo",
        "-pix_fmt", "bgr24",
        "-s", f"{width}x{height}",
        "-r", f"{fps:.4f}",
        "-i", "pipe:0",
        "-i", str(input_video),
        "-map", "0:v:0",
        "-map", "1:a?",
        "-c:v", "libx264",
        "-preset", "ultrafast",
        "-crf", "16",
        "-pix_fmt", "yuv420p",
        "-c:a", "copy",
        str(output_video),
    ]

    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE)
    job_manager.register_process(job_id, proc)

    frame_idx = 0
    try:
        while True:
            if job_manager.is_cancelled(job_id):
                raise JobCancelledError("Object removal cancelled by user.")

            ok, frame = cap.read()
            if not ok or frame is None:
                break

            ts = frame_idx / fps
            cleaned = _inpaint_frame_with_regions(frame, compiled, ts)
            if proc.stdin:
                proc.stdin.write(cleaned.tobytes())

            frame_idx += 1
            if frame_idx % 12 == 0:
                frac = min(0.99, frame_idx / total_frames)
                pct = progress_start + frac * (progress_end - progress_start)
                job_manager.update(
                    job_id,
                    progress=pct,
                    stage="Removing highlighted objects",
                    message=f"Inpainting frame {frame_idx}/{total_frames}",
                )

        if proc.stdin:
            proc.stdin.close()
        stderr = proc.stderr.read().decode("utf-8", errors="ignore") if proc.stderr else ""
        ret = proc.wait()
        if job_manager.is_cancelled(job_id):
            raise JobCancelledError("Object removal cancelled by user.")
        if ret != 0:
            raise RuntimeError(f"Object removal FFmpeg pipe failed: {stderr[-600:]}")

        job_manager.update(job_id, progress=progress_end, stage="Object removal complete")
        return output_video
    finally:
        cap.release()
        job_manager.unregister_process(job_id, proc)
