from __future__ import annotations

import importlib.util
import subprocess
from pathlib import Path
from typing import Any, Optional

from PIL import Image

from models import RemovalRegion
from services.job_manager import JobCancelledError, job_manager

HAS_OPENCV = (
    importlib.util.find_spec("cv2") is not None
    and importlib.util.find_spec("numpy") is not None
)
HAS_LAMA = (
    importlib.util.find_spec("simple_lama_inpainting") is not None
    and importlib.util.find_spec("torch") is not None
)

_CV2_MOD: Any = None
_NP_MOD: Any = None
_LAMA_MODEL: Any = None
_LAMA_FAILED = False


def _load_cv2() -> tuple[Any, Any]:
    global _CV2_MOD, _NP_MOD
    if _CV2_MOD is None or _NP_MOD is None:
        import cv2  # type: ignore
        import numpy as np  # type: ignore

        _CV2_MOD = cv2
        _NP_MOD = np
    return _CV2_MOD, _NP_MOD


def _get_lama_model() -> Any:
    """Lazy-loads free Big-LaMa neural inpainting model (Apple Silicon MPS / CUDA / CPU)."""
    global _LAMA_MODEL, _LAMA_FAILED
    if _LAMA_FAILED or not HAS_LAMA:
        return None
    if _LAMA_MODEL is not None:
        return _LAMA_MODEL

    try:
        import torch  # type: ignore
        from simple_lama_inpainting import SimpleLama  # type: ignore

        if torch.cuda.is_available():
            device = torch.device("cuda")
        elif hasattr(torch.backends, "mps") and torch.backends.mps.is_available():
            device = torch.device("mps")
        else:
            device = torch.device("cpu")

        try:
            model = SimpleLama(device=device)
            # Quick 64x64 warmup check to verify MPS supports LaMa's FFT ops on this PyTorch build
            test_img = Image.new("RGB", (64, 64), (128, 128, 128))
            test_mask = Image.new("L", (64, 64), 0)
            _ = model(test_img, test_mask)
            _LAMA_MODEL = model
            return _LAMA_MODEL
        except Exception:
            if device.type != "cpu":
                _LAMA_MODEL = SimpleLama(device=torch.device("cpu"))
                return _LAMA_MODEL
            raise
    except Exception:
        _LAMA_FAILED = True
        return None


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


def _shift_mask(mask: Any, dx: int, dy: int) -> Any:
    cv2, np = _load_cv2()
    if dx == 0 and dy == 0:
        return mask
    h, w = mask.shape[:2]
    mat = np.float32([[1, 0, dx], [0, 1, dy]])
    return cv2.warpAffine(mask, mat, (w, h), flags=cv2.INTER_NEAREST, borderValue=0)


def _inpaint_roi(roi_bgr: Any, roi_mask: Any, method: str, frame_min_dim: int) -> Any:
    """Inpaints a cropped BGR ROI using Big-LaMa AI, OpenCV Telea, or feathered Blur."""
    cv2, np = _load_cv2()

    if method == "blur":
        k = max(15, int(round(frame_min_dim * 0.04)) | 1)
        blurred = cv2.GaussianBlur(roi_bgr, (k, k), 0)
        feather = cv2.GaussianBlur(roi_mask.astype(np.float32) / 255.0, (11, 11), 0)[..., None]
        return (blurred * feather + roi_bgr * (1.0 - feather)).astype(np.uint8)

    if method == "lama":
        lama = _get_lama_model()
        if lama is not None:
            try:
                rh, rw = roi_bgr.shape[:2]
                # Dilate mask slightly for cleaner edge blending
                dilated = cv2.dilate(roi_mask, np.ones((7, 7), np.uint8), iterations=1)
                roi_rgb = cv2.cvtColor(roi_bgr, cv2.COLOR_BGR2RGB)
                pil_img = Image.fromarray(roi_rgb)
                pil_mask = Image.fromarray(dilated, mode="L")
                res_pil = lama(pil_img, pil_mask)
                res_np = np.array(res_pil)
                if res_np.shape[0] != rh or res_np.shape[1] != rw:
                    res_np = cv2.resize(res_np, (rw, rh), interpolation=cv2.INTER_LINEAR)
                inpainted_bgr = cv2.cvtColor(res_np, cv2.COLOR_RGB2BGR)
                feather = cv2.GaussianBlur(dilated.astype(np.float32) / 255.0, (9, 9), 0)[..., None]
                return (inpainted_bgr * feather + roi_bgr * (1.0 - feather)).astype(np.uint8)
            except Exception:
                pass  # Fall through smoothly to OpenCV Telea

    # Fast OpenCV Telea content-aware inpainting
    radius = max(3, min(12, int(round(frame_min_dim * 0.008))))
    inpainted = cv2.inpaint(roi_bgr, roi_mask, radius, cv2.INPAINT_TELEA)
    dilated = cv2.dilate(roi_mask, np.ones((5, 5), np.uint8), iterations=1)
    feather = cv2.GaussianBlur(dilated.astype(np.float32) / 255.0, (9, 9), 0)[..., None]
    return (inpainted * feather + roi_bgr * (1.0 - feather)).astype(np.uint8)


def _compile_regions(
    regions: list[RemovalRegion], width: int, height: int
) -> list[dict[str, Any]]:
    _, np = _load_cv2()
    compiled: list[dict[str, Any]] = []
    pad = max(48, int(round(min(width, height) * 0.08)))

    for reg in regions:
        if not reg.enabled or not reg.points:
            continue
        mask = _rasterize_region_mask(reg, width, height)
        ys, xs = np.where(mask > 0)
        if ys.size == 0:
            continue
        bx1, by1, bx2, by2 = int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1
        compiled.append(
            {
                "region": reg,
                "mask": mask,
                "bbox": (bx1, by1, bx2, by2),
                "pad": pad,
            }
        )
    return compiled


def _apply_compiled_on_frame(
    frame: Any,
    compiled_regions: list[dict[str, Any]],
    timestamp: float,
    offsets: Optional[dict[str, tuple[int, int]]] = None,
) -> Any:
    _, np = _load_cv2()
    out = frame
    h, w = frame.shape[:2]
    min_dim = min(w, h)

    for entry in compiled_regions:
        reg: RemovalRegion = entry["region"]
        if not reg.enabled:
            continue
        if reg.end > reg.start and not (reg.start - 0.05 <= timestamp <= reg.end + 0.05):
            continue

        dx, dy = (offsets or {}).get(reg.id, (0, 0))
        mask = _shift_mask(entry["mask"], dx, dy)
        bx1, by1, bx2, by2 = entry["bbox"]
        pad = entry["pad"]

        rx1 = max(0, bx1 + dx - pad)
        ry1 = max(0, by1 + dy - pad)
        rx2 = min(w, bx2 + dx + pad)
        ry2 = min(h, by2 + dy + pad)
        if rx2 <= rx1 + 4 or ry2 <= ry1 + 4:
            continue

        roi_mask = mask[ry1:ry2, rx1:rx2]
        if not np.any(roi_mask):
            continue

        if out is frame:
            out = frame.copy()

        roi = out[ry1:ry2, rx1:rx2]
        out[ry1:ry2, rx1:rx2] = _inpaint_roi(roi, roi_mask, reg.method, min_dim)

    return out


def _compute_motion_offsets(
    video_path: Path,
    tracked_entries: list[dict[str, Any]],
    width: int,
    height: int,
    fps: float,
    total_frames: int,
) -> dict[str, dict[int, tuple[int, int]]]:
    """
    Free OpenCV motion tracker (multi-scale template matching on downscaled frames)
    that tracks a circled/boxed object forward & backward from its anchor_time.
    """
    if not tracked_entries:
        return {}

    cv2, np = _load_cv2()
    scale = min(1.0, 480.0 / max(1, width))
    sw = max(64, int(round(width * scale)))
    sh = max(64, int(round(height * scale)))

    # Sample every ~3 frames for fast tracking and interpolate smoothly
    sample_step = max(1, int(round(fps / 10.0)))
    sampled_grays: list[tuple[int, Any]] = []

    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        return {}
    try:
        idx = 0
        while True:
            ok, frame = cap.read()
            if not ok or frame is None:
                break
            if idx % sample_step == 0:
                small = cv2.resize(frame, (sw, sh), interpolation=cv2.INTER_AREA)
                sampled_grays.append((idx, cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)))
            idx += 1
    finally:
        cap.release()

    if len(sampled_grays) < 2:
        return {}

    all_tracks: dict[str, dict[int, tuple[int, int]]] = {}

    for entry in tracked_entries:
        reg: RemovalRegion = entry["region"]
        bx1, by1, bx2, by2 = entry["bbox"]
        anchor_frame = int(round(max(0.0, reg.anchor_time) * fps))

        # Find nearest sampled frame to anchor_frame
        anchor_pos = min(
            range(len(sampled_grays)),
            key=lambda i: abs(sampled_grays[i][0] - anchor_frame),
        )
        tx1 = max(0, int(round(bx1 * scale)))
        ty1 = max(0, int(round(by1 * scale)))
        tx2 = min(sw, max(tx1 + 12, int(round(bx2 * scale))))
        ty2 = min(sh, max(ty1 + 12, int(round(by2 * scale))))
        tw, th = tx2 - tx1, ty2 - ty1
        if tw < 8 or th < 8 or tw >= sw - 8 or th >= sh - 8:
            continue

        anchor_gray = sampled_grays[anchor_pos][1]
        base_tpl = anchor_gray[ty1:ty2, tx1:tx2].copy()
        search_margin = max(24, int(round(max(tw, th) * 0.65)))

        sample_offsets: dict[int, tuple[float, float]] = {anchor_pos: (0.0, 0.0)}

        def _track_direction(indices: list[int]) -> None:
            cur_x, cur_y = float(tx1), float(ty1)
            cur_tpl = base_tpl.copy()
            for s_idx in indices:
                gray = sampled_grays[s_idx][1]
                sx1 = max(0, int(round(cur_x)) - search_margin)
                sy1 = max(0, int(round(cur_y)) - search_margin)
                sx2 = min(sw, int(round(cur_x)) + tw + search_margin)
                sy2 = min(sh, int(round(cur_y)) + th + search_margin)
                patch = gray[sy1:sy2, sx1:sx2]
                if patch.shape[0] <= th or patch.shape[1] <= tw:
                    sample_offsets[s_idx] = (cur_x - tx1, cur_y - ty1)
                    continue

                res = cv2.matchTemplate(patch, cur_tpl, cv2.TM_CCOEFF_NORMED)
                _, max_val, _, max_loc = cv2.minMaxLoc(res)
                if max_val >= 0.45:
                    new_x = float(sx1 + max_loc[0])
                    new_y = float(sy1 + max_loc[1])
                    # Smooth update to avoid jitter
                    cur_x = 0.72 * new_x + 0.28 * cur_x
                    cur_y = 0.72 * new_y + 0.28 * cur_y
                    if max_val >= 0.72:
                        ix, iy = int(round(cur_x)), int(round(cur_y))
                        if 0 <= ix and ix + tw <= sw and 0 <= iy and iy + th <= sh:
                            cur_tpl = cv2.addWeighted(
                                cur_tpl, 0.85, gray[iy : iy + th, ix : ix + tw], 0.15, 0
                            )
                sample_offsets[s_idx] = (cur_x - tx1, cur_y - ty1)

        _track_direction(list(range(anchor_pos + 1, len(sampled_grays))))
        _track_direction(list(range(anchor_pos - 1, -1, -1)))

        # Interpolate sampled offsets to every frame index
        frame_map: dict[int, tuple[int, int]] = {}
        sorted_s = sorted(sample_offsets.keys())
        for k in range(len(sorted_s) - 1):
            i0, i1 = sorted_s[k], sorted_s[k + 1]
            f0, f1 = sampled_grays[i0][0], sampled_grays[i1][0]
            ox0, oy0 = sample_offsets[i0]
            ox1, oy1 = sample_offsets[i1]
            span = max(1, f1 - f0)
            for f in range(f0, f1 + 1):
                r = (f - f0) / span
                dx_full = int(round((ox0 + (ox1 - ox0) * r) / scale))
                dy_full = int(round((oy0 + (oy1 - oy0) * r) / scale))
                frame_map[f] = (dx_full, dy_full)

        last_s = sorted_s[-1]
        last_dx = int(round(sample_offsets[last_s][0] / scale))
        last_dy = int(round(sample_offsets[last_s][1] / scale))
        for f in range(sampled_grays[last_s][0], total_frames + 1):
            frame_map[f] = (last_dx, last_dy)

        all_tracks[reg.id] = frame_map

    return all_tracks


def preview_object_removal_frame(
    video_path: Path,
    timestamp: float,
    regions: list[RemovalRegion],
    out_png: Path,
) -> Path:
    """Extracts a single frame at timestamp, applies Big-LaMa / OpenCV removal, and saves PNG."""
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
        cleaned = _apply_compiled_on_frame(frame, compiled, timestamp)
        cv2.imwrite(str(out_png), cleaned)
        return out_png
    finally:
        cap.release()


def build_ffmpeg_delogo_filters(
    regions: list[RemovalRegion],
    width: int,
    height: int,
) -> list[str]:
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
    Runs ROI-accelerated Big-LaMa / OpenCV inpainting over highlighted regions
    (with optional moving-object tracking) and muxes clean intermediate video.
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
    cap.release()

    compiled = _compile_regions(active, width, height)
    if not compiled:
        return input_video

    # Track moving objects first if any region has track_motion=True
    tracked_entries = [e for e in compiled if e["region"].track_motion]
    motion_tracks: dict[str, dict[int, tuple[int, int]]] = {}
    if tracked_entries:
        job_manager.update(
            job_id,
            progress=progress_start + 1.0,
            stage="Tracking moving objects",
            message=f"Tracking {len(tracked_entries)} object(s) across frames...",
        )
        motion_tracks = _compute_motion_offsets(
            input_video, tracked_entries, width, height, fps, total_frames
        )

    using_lama = any(r.method == "lama" for r in active) and _get_lama_model() is not None
    stage_label = "AI LaMa Object Eraser" if using_lama else "Removing highlighted objects"

    cap = cv2.VideoCapture(str(input_video))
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
            offsets = {
                rid: fmap.get(frame_idx, (0, 0)) for rid, fmap in motion_tracks.items()
            }
            cleaned = _apply_compiled_on_frame(frame, compiled, ts, offsets=offsets)
            if proc.stdin:
                proc.stdin.write(cleaned.tobytes())

            frame_idx += 1
            if frame_idx % 8 == 0:
                frac = min(0.99, frame_idx / total_frames)
                pct = progress_start + frac * (progress_end - progress_start)
                job_manager.update(
                    job_id,
                    progress=pct,
                    stage=stage_label,
                    message=f"Frame {frame_idx}/{total_frames}",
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
