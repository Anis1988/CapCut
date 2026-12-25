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


def _refine_mask_silhouette(frame: Any, mask: Any, bbox: tuple[int, int, int, int]) -> Any:
    """
    Smart Silhouette Snap using OpenCV GrabCut on the drawn ROI so a rough circle or box
    tightly hugs the actual object contour (less background needs reconstruction).
    """
    cv2, np = _load_cv2()
    h, w = frame.shape[:2]
    bx1, by1, bx2, by2 = bbox
    margin = max(16, int(round(min(w, h) * 0.03)))
    rx1 = max(0, bx1 - margin)
    ry1 = max(0, by1 - margin)
    rx2 = min(w, bx2 + margin)
    ry2 = min(h, by2 + margin)
    if rx2 - rx1 < 16 or ry2 - ry1 < 16:
        return mask

    roi = frame[ry1:ry2, rx1:rx2]
    roi_mask = mask[ry1:ry2, rx1:rx2]
    gc_mask = np.full(roi_mask.shape, cv2.GC_BGD, dtype=np.uint8)
    gc_mask[roi_mask > 0] = cv2.GC_PR_FGD

    # Mark inner core as probable/definite foreground if area is large enough
    eroded = cv2.erode(roi_mask, np.ones((7, 7), np.uint8), iterations=1)
    if np.count_nonzero(eroded) > 25:
        gc_mask[eroded > 0] = cv2.GC_FGD

    bgd_model = np.zeros((1, 65), np.float64)
    fgd_model = np.zeros((1, 65), np.float64)
    try:
        cv2.grabCut(roi, gc_mask, None, bgd_model, fgd_model, 3, cv2.GC_INIT_WITH_MASK)
        refined_roi = np.where((gc_mask == cv2.GC_FGD) | (gc_mask == cv2.GC_PR_FGD), 255, 0).astype(np.uint8)
        # Keep only if GrabCut produced a sensible non-empty mask (at least 15% of original area)
        if np.count_nonzero(refined_roi) >= max(25, int(np.count_nonzero(roi_mask) * 0.15)):
            refined_roi = cv2.dilate(refined_roi, np.ones((5, 5), np.uint8), iterations=1)
            out_mask = mask.copy()
            out_mask[ry1:ry2, rx1:rx2] = refined_roi
            return out_mask
    except Exception:
        pass
    return mask


def _shift_mask(mask: Any, dx: int, dy: int) -> Any:
    cv2, np = _load_cv2()
    if dx == 0 and dy == 0:
        return mask
    h, w = mask.shape[:2]
    mat = np.float32([[1, 0, dx], [0, 1, dy]])
    return cv2.warpAffine(mask, mat, (w, h), flags=cv2.INTER_NEAREST, borderValue=0)


def _inpaint_roi_raw(roi_bgr: Any, roi_mask: Any, method: str, frame_min_dim: int) -> tuple[Any, Any]:
    """Returns (inpainted_bgr_full_roi, soft_feather_alpha_0_to_1)."""
    cv2, np = _load_cv2()

    if method == "blur":
        k = max(15, int(round(frame_min_dim * 0.04)) | 1)
        blurred = cv2.GaussianBlur(roi_bgr, (k, k), 0)
        feather = cv2.GaussianBlur(roi_mask.astype(np.float32) / 255.0, (11, 11), 0)[..., None]
        return blurred, feather

    if method == "lama":
        lama = _get_lama_model()
        if lama is not None:
            try:
                rh, rw = roi_bgr.shape[:2]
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
                return inpainted_bgr, feather
            except Exception:
                pass

    radius = max(3, min(12, int(round(frame_min_dim * 0.008))))
    inpainted = cv2.inpaint(roi_bgr, roi_mask, radius, cv2.INPAINT_TELEA)
    dilated = cv2.dilate(roi_mask, np.ones((5, 5), np.uint8), iterations=1)
    feather = cv2.GaussianBlur(dilated.astype(np.float32) / 255.0, (9, 9), 0)[..., None]
    return inpainted, feather


def _compile_regions(
    regions: list[RemovalRegion],
    width: int,
    height: int,
    high_precision: bool = False,
    anchor_frame: Optional[Any] = None,
) -> list[dict[str, Any]]:
    _, np = _load_cv2()
    compiled: list[dict[str, Any]] = []
    pad_ratio = 0.14 if high_precision else 0.08
    pad = max(64 if high_precision else 48, int(round(min(width, height) * pad_ratio)))

    for reg in regions:
        if not reg.enabled or not reg.points:
            continue
        mask = _rasterize_region_mask(reg, width, height)
        ys, xs = np.where(mask > 0)
        if ys.size == 0:
            continue
        bbox = (int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1)

        if reg.smart_silhouette and anchor_frame is not None:
            mask = _refine_mask_silhouette(anchor_frame, mask, bbox)
            ys, xs = np.where(mask > 0)
            if ys.size > 0:
                bbox = (int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1)

        compiled.append(
            {
                "region": reg,
                "mask": mask,
                "bbox": bbox,
                "pad": pad,
            }
        )
    return compiled


def _match_patch_luminance(patch_bgr: Any, curr_roi_bgr: Any, roi_mask: Any) -> Any:
    """Adjusts a static clean-plate patch slightly to follow subtle ambient light changes."""
    _, np = _load_cv2()
    border = roi_mask == 0
    if np.count_nonzero(border) < 40:
        return patch_bgr
    curr_mean = curr_roi_bgr[border].mean(axis=0)
    patch_mean = patch_bgr[border].mean(axis=0)
    delta = np.clip(curr_mean - patch_mean, -28.0, 28.0)
    return np.clip(patch_bgr.astype(np.float32) + delta[None, None, :], 0, 255).astype(np.uint8)


def _apply_compiled_on_frame(
    frame: Any,
    compiled_regions: list[dict[str, Any]],
    timestamp: float,
    offsets: Optional[dict[str, tuple[int, int]]] = None,
    temporal_state: Optional[dict[str, dict[str, Any]]] = None,
    clean_plates: Optional[dict[str, dict[str, Any]]] = None,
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

        # 1. Static Clean-Plate Mode (Zero Flicker & 10x faster on tripod/steady shots)
        if reg.clean_plate and clean_plates is not None and not reg.track_motion:
            plate = clean_plates.get(reg.id)
            if plate is None or plate["shape"] != roi.shape:
                inpainted_bgr, feather = _inpaint_roi_raw(roi, roi_mask, reg.method, min_dim)
                clean_plates[reg.id] = {
                    "patch": inpainted_bgr,
                    "feather": feather,
                    "shape": roi.shape,
                }
                plate = clean_plates[reg.id]
            adapted = _match_patch_luminance(plate["patch"], roi, roi_mask)
            feather = plate["feather"]
            out[ry1:ry2, rx1:rx2] = (adapted * feather + roi * (1.0 - feather)).astype(np.uint8)
            continue

        # 2. Dynamic Per-Frame Inpaint + Optional Motion-Gated Temporal EMA Stabilization
        inpainted_bgr, feather = _inpaint_roi_raw(roi, roi_mask, reg.method, min_dim)

        if reg.temporal_stabilize and temporal_state is not None:
            prev = temporal_state.get(reg.id)
            if prev is not None and prev["shape"] == inpainted_bgr.shape:
                # Measure border change; blend strongly when background is steady, adapt quickly on camera pans
                border = roi_mask == 0
                border_diff = (
                    float(np.mean(np.abs(roi[border].astype(np.float32) - prev["border_ref"])))
                    if np.count_nonzero(border) > 30 and prev.get("border_ref") is not None
                    else 25.0
                )
                if border_diff < 14.0:
                    alpha = 0.55  # Smooth out LaMa texture shimmer/boiling
                    inpainted_bgr = (
                        inpainted_bgr.astype(np.float32) * alpha
                        + prev["patch"].astype(np.float32) * (1.0 - alpha)
                    ).astype(np.uint8)

            border = roi_mask == 0
            temporal_state[reg.id] = {
                "patch": inpainted_bgr,
                "shape": inpainted_bgr.shape,
                "border_ref": roi[border].astype(np.float32).mean(axis=0) if np.count_nonzero(border) > 30 else None,
            }

        out[ry1:ry2, rx1:rx2] = (inpainted_bgr * feather + roi * (1.0 - feather)).astype(np.uint8)

    return out


def _compute_motion_offsets(
    video_path: Path,
    tracked_entries: list[dict[str, Any]],
    width: int,
    height: int,
    fps: float,
    total_frames: int,
    high_precision: bool = False,
) -> dict[str, dict[int, tuple[int, int]]]:
    if not tracked_entries:
        return {}

    cv2, np = _load_cv2()
    target_w = 720.0 if high_precision else 480.0
    scale = min(1.0, target_w / max(1, width))
    sw = max(64, int(round(width * scale)))
    sh = max(64, int(round(height * scale)))

    sample_step = max(1, int(round(fps / (15.0 if high_precision else 10.0))))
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
        compiled = _compile_regions(regions, w, h, high_precision=True, anchor_frame=frame)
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
    high_precision: bool = False,
) -> Path:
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

    # Grab an anchor frame for smart silhouette GrabCut refinement if requested
    anchor_frame = None
    if any(r.smart_silhouette for r in active):
        anchor_t = next((r.anchor_time for r in active if r.smart_silhouette), 0.0)
        cap.set(cv2.CAP_PROP_POS_MSEC, max(0.0, anchor_t) * 1000.0)
        ok_a, fr_a = cap.read()
        if ok_a and fr_a is not None:
            anchor_frame = fr_a
    cap.release()

    compiled = _compile_regions(
        active, width, height, high_precision=high_precision, anchor_frame=anchor_frame
    )
    if not compiled:
        return input_video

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
            input_video,
            tracked_entries,
            width,
            height,
            fps,
            total_frames,
            high_precision=high_precision,
        )

    using_lama = any(r.method == "lama" for r in active) and _get_lama_model() is not None
    using_plate = any(r.clean_plate and not r.track_motion for r in active)
    stage_label = (
        "Clean-Plate AI Object Eraser"
        if using_plate
        else ("AI LaMa Object Eraser (Flicker-Free)" if using_lama else "Removing highlighted objects")
    )

    inter_crf = "10" if high_precision else "15"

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
        "-crf", inter_crf,
        "-pix_fmt", "yuv420p",
        "-c:a", "copy",
        str(output_video),
    ]

    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE)
    job_manager.register_process(job_id, proc)

    temporal_state: dict[str, dict[str, Any]] = {}
    clean_plates: dict[str, dict[str, Any]] = {}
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
            cleaned = _apply_compiled_on_frame(
                frame,
                compiled,
                ts,
                offsets=offsets,
                temporal_state=temporal_state,
                clean_plates=clean_plates,
            )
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
