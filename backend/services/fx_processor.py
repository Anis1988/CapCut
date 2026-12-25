from __future__ import annotations

import importlib.util
import math
import subprocess
from pathlib import Path
from typing import Any, Optional

from models import (
    BackgroundEffectSettings,
    MakeupSettings,
    ParticleEffectSettings,
    VideoFxSettings,
)
from services.job_manager import JobCancelledError, job_manager

HAS_OPENCV = (
    importlib.util.find_spec("cv2") is not None
    and importlib.util.find_spec("numpy") is not None
)
HAS_MEDIAPIPE = importlib.util.find_spec("mediapipe") is not None

# MediaPipe 468 FaceMesh landmark loops for realistic makeup masks
FACE_OVAL_IDX = [
    10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379,
    378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127,
    162, 21, 54, 103, 67, 109,
]
LIPS_OUTER_IDX = [
    61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 375, 321, 405, 314, 17,
    84, 181, 91, 146,
]
LIPS_INNER_IDX = [
    78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308, 324, 318, 402, 317, 14,
    87, 178, 88, 95,
]
LEFT_EYE_IDX = [
    33, 246, 161, 160, 159, 158, 157, 173, 133, 155, 154, 153, 145, 144, 163, 7,
]
RIGHT_EYE_IDX = [
    362, 398, 384, 385, 386, 387, 388, 466, 263, 249, 390, 373, 374, 380, 381, 382,
]
LEFT_BROW_IDX = [70, 63, 105, 66, 107, 55, 65, 52, 53, 46]
RIGHT_BROW_IDX = [300, 293, 334, 296, 336, 285, 295, 282, 283, 276]


def has_active_fx(fx: Optional[VideoFxSettings]) -> bool:
    if fx is None:
        return False
    return bool(
        fx.makeup.enabled
        or fx.background.mode != "none"
        or fx.particles.effect != "none"
    )


def _hex_to_bgr(hex_color: str) -> tuple[int, int, int]:
    cleaned = hex_color.strip().lstrip("#")
    if len(cleaned) != 6:
        return (90, 74, 201)
    try:
        r = int(cleaned[0:2], 16)
        g = int(cleaned[2:4], 16)
        b = int(cleaned[4:6], 16)
        return (b, g, r)
    except ValueError:
        return (90, 74, 201)


def _create_detectors(fx: VideoFxSettings) -> dict[str, Any]:
    """Lazy-initializes MediaPipe FaceMesh / SelfieSegmentation (with OpenCV fallbacks)."""
    import cv2  # type: ignore

    need_seg = fx.background.mode != "none" or (
        fx.particles.effect != "none" and fx.particles.behind_person
    )
    need_face = fx.makeup.enabled

    det: dict[str, Any] = {
        "face_mesh": None,
        "selfie_seg": None,
        "face_cascade": None,
    }

    if HAS_MEDIAPIPE:
        try:
            import mediapipe as mp  # type: ignore

            if hasattr(mp, "solutions"):
                if need_face and hasattr(mp.solutions, "face_mesh"):
                    det["face_mesh"] = mp.solutions.face_mesh.FaceMesh(
                        static_image_mode=False,
                        max_num_faces=3,
                        refine_landmarks=True,
                        min_detection_confidence=0.45,
                        min_tracking_confidence=0.45,
                    )
                if need_seg and hasattr(mp.solutions, "selfie_segmentation"):
                    det["selfie_seg"] = mp.solutions.selfie_segmentation.SelfieSegmentation(
                        model_selection=1
                    )
        except Exception:
            pass

    if need_face and det["face_mesh"] is None:
        cascade_path = Path(cv2.data.haarcascades) / "haarcascade_frontalface_default.xml"
        if cascade_path.exists():
            det["face_cascade"] = cv2.CascadeClassifier(str(cascade_path))

    return det


def _close_detectors(det: dict[str, Any]) -> None:
    for key in ("face_mesh", "selfie_seg"):
        obj = det.get(key)
        if obj is not None:
            try:
                obj.close()
            except Exception:
                pass


def _get_person_mask(
    frame_bgr: Any,
    detectors: dict[str, Any],
    state: dict[str, Any],
) -> Any:
    """Returns a smooth float32 [0..1] matte of the person (1.0 = person, 0.0 = background)."""
    import cv2  # type: ignore
    import numpy as np  # type: ignore

    h, w = frame_bgr.shape[:2]
    seg = detectors.get("selfie_seg")

    if seg is not None:
        rgb = cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2RGB)
        res = seg.process(rgb)
        raw_mask = getattr(res, "segmentation_mask", None)
        if raw_mask is not None:
            mask = np.clip(raw_mask.astype(np.float32), 0.0, 1.0)
            # Sharpen transition slightly then feather edges for natural hair/shoulders
            mask = np.clip((mask - 0.25) / 0.55, 0.0, 1.0)
            k = max(5, int(round(min(w, h) * 0.012)) | 1)
            mask = cv2.GaussianBlur(mask, (k, k), 0)
            prev = state.get("prev_person_mask")
            if prev is not None and prev.shape == mask.shape:
                mask = 0.65 * mask + 0.35 * prev
            state["prev_person_mask"] = mask
            return mask

    # Graceful fallback when MediaPipe SelfieSegmentation isn't installed: soft portrait oval matte
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    nx = (xx - w * 0.5) / max(1.0, w * 0.34)
    ny = (yy - h * 0.54) / max(1.0, h * 0.48)
    dist = np.sqrt(nx * nx + ny * ny)
    mask = np.clip(1.0 - (dist - 0.72) / 0.35, 0.0, 1.0)
    return mask.astype(np.float32)


def _apply_background_effect(
    frame_bgr: Any,
    person_mask: Any,
    bg_cfg: BackgroundEffectSettings,
) -> Any:
    import cv2  # type: ignore
    import numpy as np  # type: ignore

    if bg_cfg.mode == "none":
        return frame_bgr

    h, w = frame_bgr.shape[:2]
    alpha = person_mask[..., None]

    if bg_cfg.mode == "bokeh":
        k = max(15, int(round(min(w, h) * (0.025 + bg_cfg.blur_strength * 0.065))) | 1)
        bg = cv2.GaussianBlur(frame_bgr, (k, k), 0)
        return (frame_bgr * alpha + bg * (1.0 - alpha)).astype(np.uint8)

    if bg_cfg.mode == "bw_bg":
        gray = cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2GRAY)
        bg = cv2.cvtColor(gray, cv2.COLOR_GRAY2BGR)
        return (frame_bgr * alpha + bg * (1.0 - alpha)).astype(np.uint8)

    if bg_cfg.mode == "studio_dim":
        k = max(11, int(round(min(w, h) * 0.025)) | 1)
        bg = (cv2.GaussianBlur(frame_bgr, (k, k), 0).astype(np.float32) * 0.42).astype(np.uint8)
        return (frame_bgr * alpha + bg * (1.0 - alpha)).astype(np.uint8)

    if bg_cfg.mode == "color_bg":
        bgr = _hex_to_bgr(bg_cfg.bg_color)
        # Subtle vertical studio gradient from bg_color to slightly darker shade
        grad = np.linspace(1.12, 0.72, h, dtype=np.float32)[:, None, None]
        base = np.array(bgr, dtype=np.float32)[None, None, :]
        bg = np.clip(base * grad, 0, 255).astype(np.uint8)
        bg = np.broadcast_to(bg, (h, w, 3)).copy()
        return (frame_bgr * alpha + bg * (1.0 - alpha)).astype(np.uint8)

    if bg_cfg.mode == "neon_aura":
        aura_bgr = np.array(_hex_to_bgr(bg_cfg.aura_color), dtype=np.float32)
        dil_k = max(15, int(round(min(w, h) * 0.035)) | 1)
        dilated = cv2.dilate(person_mask, np.ones((dil_k, dil_k), np.uint8), iterations=1)
        glow_k = max(21, int(round(min(w, h) * 0.06)) | 1)
        halo = cv2.GaussianBlur(dilated, (glow_k, glow_k), 0)
        rim = np.clip(halo - person_mask * 0.9, 0.0, 1.0)[..., None]
        dimmed_bg = (frame_bgr.astype(np.float32) * 0.72)
        bg_with_glow = np.clip(dimmed_bg + rim * aura_bgr[None, None, :] * 1.15, 0, 255)
        return np.clip(frame_bgr.astype(np.float32) * alpha + bg_with_glow * (1.0 - alpha), 0, 255).astype(np.uint8)

    return frame_bgr


def _apply_makeup_on_face_landmarks(
    frame_bgr: Any,
    landmarks: Any,
    makeup: MakeupSettings,
) -> Any:
    import cv2  # type: ignore
    import numpy as np  # type: ignore

    h, w = frame_bgr.shape[:2]
    out = frame_bgr.copy()

    def pts_from(indices: list[int]) -> Any:
        return np.array(
            [[int(round(landmarks[i].x * w)), int(round(landmarks[i].y * h))] for i in indices],
            dtype=np.int32,
        )

    face_pts = pts_from(FACE_OVAL_IDX)
    fx1, fy1, fw, fh = cv2.boundingRect(face_pts)
    fx1, fy1 = max(0, fx1 - 12), max(0, fy1 - 12)
    fx2, fy2 = min(w, fx1 + fw + 24), min(h, fy1 + fh + 24)
    if fx2 <= fx1 + 16 or fy2 <= fy1 + 16:
        return out

    # 1. Edge-preserving Skin Smoothing (excludes eyes, brows, and lips so details stay crisp)
    if makeup.skin_smooth > 0.02:
        skin_mask = np.zeros((h, w), dtype=np.uint8)
        cv2.fillPoly(skin_mask, [face_pts], 255)
        for exclude in (LEFT_EYE_IDX, RIGHT_EYE_IDX, LEFT_BROW_IDX, RIGHT_BROW_IDX, LIPS_OUTER_IDX):
            cv2.fillPoly(skin_mask, [pts_from(exclude)], 0)

        roi = out[fy1:fy2, fx1:fx2]
        roi_mask = skin_mask[fy1:fy2, fx1:fx2]
        smooth_roi = cv2.bilateralFilter(roi, d=9, sigmaColor=55, sigmaSpace=55)
        feather = cv2.GaussianBlur(roi_mask.astype(np.float32) / 255.0, (15, 15), 0)[..., None]
        strength = float(makeup.skin_smooth) * 0.72
        out[fy1:fy2, fx1:fx2] = np.clip(
            smooth_roi * (feather * strength) + roi * (1.0 - feather * strength), 0, 255
        ).astype(np.uint8)

    # 2. Lipstick / Lip Tint (outer lips minus inner mouth opening, preserving natural texture)
    if makeup.lip_intensity > 0.02:
        lip_mask = np.zeros((h, w), dtype=np.uint8)
        cv2.fillPoly(lip_mask, [pts_from(LIPS_OUTER_IDX)], 255)
        cv2.fillPoly(lip_mask, [pts_from(LIPS_INNER_IDX)], 0)

        lx1, ly1, lw, lh = cv2.boundingRect(pts_from(LIPS_OUTER_IDX))
        lx1, ly1 = max(0, lx1 - 8), max(0, ly1 - 8)
        lx2, ly2 = min(w, lx1 + lw + 16), min(h, ly1 + lh + 16)
        if lx2 > lx1 + 4 and ly2 > ly1 + 4:
            lip_roi = out[ly1:ly2, lx1:lx2].astype(np.float32)
            l_alpha = cv2.GaussianBlur(lip_mask[ly1:ly2, lx1:lx2].astype(np.float32) / 255.0, (7, 7), 0)[..., None]
            lip_bgr = np.array(_hex_to_bgr(makeup.lip_color), dtype=np.float32)[None, None, :]
            # Soft-light / multiply hybrid preserves natural specular lip sheen
            tinted = lip_roi * 0.45 + (lip_roi * lip_bgr / 255.0) * 0.85 + lip_bgr * 0.18
            k = float(makeup.lip_intensity) * 0.78
            out[ly1:ly2, lx1:lx2] = np.clip(
                tinted * (l_alpha * k) + lip_roi * (1.0 - l_alpha * k), 0, 255
            ).astype(np.uint8)

    # 3. Soft Cheek Blush (feathered radial glow on left & right cheekbones)
    if makeup.blush_intensity > 0.02:
        blush_mask = np.zeros((h, w), dtype=np.float32)
        blush_r = max(10, int(round(fw * 0.13)))
        for idx in (205, 425):
            cx = int(round(landmarks[idx].x * w))
            cy = int(round(landmarks[idx].y * h))
            cv2.circle(blush_mask, (cx, cy), blush_r, 1.0, thickness=-1)
        blur_k = max(15, (blush_r * 2) | 1)
        blush_roi_mask = cv2.GaussianBlur(blush_mask[fy1:fy2, fx1:fx2], (blur_k, blur_k), 0)[..., None]
        blush_bgr = np.array(_hex_to_bgr(makeup.blush_color), dtype=np.float32)[None, None, :]
        roi_f = out[fy1:fy2, fx1:fx2].astype(np.float32)
        b_strength = float(makeup.blush_intensity) * 0.36
        out[fy1:fy2, fx1:fx2] = np.clip(
            blush_bgr * (blush_roi_mask * b_strength) + roi_f * (1.0 - blush_roi_mask * b_strength),
            0,
            255,
        ).astype(np.uint8)

    # 4. Eye Brighten & Subtle Lash Contrast
    if makeup.eye_brighten > 0.02:
        eye_mask = np.zeros((h, w), dtype=np.uint8)
        for eye_loop in (LEFT_EYE_IDX, RIGHT_EYE_IDX):
            cv2.fillPoly(eye_mask, [pts_from(eye_loop)], 255)
        e_alpha = cv2.GaussianBlur(eye_mask[fy1:fy2, fx1:fx2].astype(np.float32) / 255.0, (9, 9), 0)[..., None]
        roi_f = out[fy1:fy2, fx1:fx2].astype(np.float32)
        bright = np.clip((roi_f - 120.0) * 1.14 + 132.0, 0, 255)
        e_k = float(makeup.eye_brighten) * 0.55
        out[fy1:fy2, fx1:fx2] = np.clip(
            bright * (e_alpha * e_k) + roi_f * (1.0 - e_alpha * e_k), 0, 255
        ).astype(np.uint8)

    return out


def _apply_makeup_fallback_haar(
    frame_bgr: Any,
    face_cascade: Any,
    makeup: MakeupSettings,
) -> Any:
    """Pure-OpenCV face beauty fallback if MediaPipe FaceMesh isn't installed."""
    import cv2  # type: ignore
    import numpy as np  # type: ignore

    gray = cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2GRAY)
    faces = face_cascade.detectMultiScale(gray, scaleFactor=1.15, minNeighbors=4, minSize=(48, 48))
    if len(faces) == 0:
        return frame_bgr

    out = frame_bgr.copy()
    for (x, y, fw, fh) in faces:
        roi = out[y : y + fh, x : x + fw]
        if roi.size == 0:
            continue
        if makeup.skin_smooth > 0.02:
            smooth = cv2.bilateralFilter(roi, d=9, sigmaColor=55, sigmaSpace=55)
            ycrcb = cv2.cvtColor(roi, cv2.COLOR_BGR2YCrCb)
            skin = cv2.inRange(ycrcb, np.array([0, 133, 77]), np.array([255, 173, 127]))
            alpha = cv2.GaussianBlur(skin.astype(np.float32) / 255.0, (13, 13), 0)[..., None] * float(makeup.skin_smooth) * 0.65
            out[y : y + fh, x : x + fw] = np.clip(smooth * alpha + roi * (1.0 - alpha), 0, 255).astype(np.uint8)
    return out


def _draw_random_particles(
    frame_bgr: Any,
    timestamp: float,
    cfg: ParticleEffectSettings,
    person_mask: Optional[Any] = None,
) -> Any:
    """Renders deterministic animated effects (sparkles, bokeh orbs, hearts, confetti, snow) in random places."""
    if cfg.effect == "none":
        return frame_bgr

    import cv2  # type: ignore
    import numpy as np  # type: ignore

    h, w = frame_bgr.shape[:2]
    count = max(8, int(round(12 + cfg.density * 48)))
    rng = np.random.default_rng(int(cfg.seed) + 101)

    overlay = np.zeros((h, w, 3), dtype=np.float32)
    alpha_map = np.zeros((h, w), dtype=np.float32)

    xs = rng.uniform(0.03, 0.97, size=count)
    ys = rng.uniform(0.03, 0.97, size=count)
    phases = rng.uniform(0.0, math.tau, size=count)
    speeds = rng.uniform(0.04, 0.16, size=count)
    sizes = rng.uniform(0.6, 1.45, size=count)
    color_idx = rng.integers(0, 5, size=count)

    min_dim = float(min(w, h))

    if cfg.effect == "sparkles":
        palette = [(255, 255, 255), (190, 245, 255), (210, 225, 255), (255, 235, 195), (255, 215, 245)]
        for i in range(count):
            twinkle = 0.5 + 0.5 * math.sin(timestamp * (2.6 + speeds[i] * 14.0) + phases[i])
            if twinkle < 0.25:
                continue
            cx = int(round(((xs[i] + math.sin(timestamp * 0.3 + phases[i]) * 0.015) % 1.0) * w))
            cy = int(round(((ys[i] - timestamp * speeds[i] * 0.15) % 1.0) * h))
            r = max(4, int(round(min_dim * 0.018 * sizes[i] * twinkle)))
            col = palette[int(color_idx[i])]
            # 4-point star flare + bright core
            cv2.line(overlay, (cx - r, cy), (cx + r, cy), col, max(1, r // 5), cv2.LINE_AA)
            cv2.line(overlay, (cx, cy - r), (cx, cy + r), col, max(1, r // 5), cv2.LINE_AA)
            diag = int(r * 0.55)
            cv2.line(overlay, (cx - diag, cy - diag), (cx + diag, cy + diag), col, 1, cv2.LINE_AA)
            cv2.line(overlay, (cx - diag, cy + diag), (cx + diag, cy - diag), col, 1, cv2.LINE_AA)
            cv2.circle(overlay, (cx, cy), max(2, r // 3), col, -1, cv2.LINE_AA)
            cv2.circle(alpha_map, (cx, cy), r, float(0.85 * twinkle), -1, cv2.LINE_AA)
        alpha_map = cv2.GaussianBlur(alpha_map, (9, 9), 0)

    elif cfg.effect == "bokeh_orbs":
        palette = [(255, 220, 140), (245, 180, 255), (150, 235, 255), (170, 255, 215), (255, 195, 165)]
        for i in range(count):
            pulse = 0.65 + 0.35 * math.sin(timestamp * 1.4 + phases[i])
            cx = int(round(((xs[i] + math.sin(timestamp * 0.25 + phases[i]) * 0.03) % 1.0) * w))
            cy = int(round(((ys[i] - timestamp * speeds[i] * 0.25) % 1.0) * h))
            r = max(10, int(round(min_dim * 0.042 * sizes[i])))
            col = palette[int(color_idx[i])]
            cv2.circle(overlay, (cx, cy), r, col, -1, cv2.LINE_AA)
            cv2.circle(alpha_map, (cx, cy), r, float(0.28 * pulse), -1, cv2.LINE_AA)
        k = max(15, int(round(min_dim * 0.03)) | 1)
        overlay = cv2.GaussianBlur(overlay, (k, k), 0)
        alpha_map = cv2.GaussianBlur(alpha_map, (k, k), 0)

    elif cfg.effect == "hearts":
        palette = [(120, 95, 255), (165, 110, 255), (140, 155, 255), (190, 130, 255), (90, 75, 240)]
        for i in range(count):
            cx = int(round(((xs[i] + math.sin(timestamp * 1.3 + phases[i]) * 0.025) % 1.0) * w))
            cy = int(round(((ys[i] - timestamp * speeds[i] * 0.65) % 1.0) * h))
            r = max(6, int(round(min_dim * 0.016 * sizes[i])))
            col = palette[int(color_idx[i])]
            # Classic heart shape from 2 top circles + bottom triangle
            cv2.circle(overlay, (cx - r // 2, cy - r // 3), r // 2 + 1, col, -1, cv2.LINE_AA)
            cv2.circle(overlay, (cx + r // 2, cy - r // 3), r // 2 + 1, col, -1, cv2.LINE_AA)
            tri = np.array([[cx - r, cy - r // 6], [cx + r, cy - r // 6], [cx, cy + r]], dtype=np.int32)
            cv2.fillPoly(overlay, [tri], col, cv2.LINE_AA)
            cv2.circle(alpha_map, (cx, cy), int(r * 1.15), 0.55, -1, cv2.LINE_AA)
        alpha_map = cv2.GaussianBlur(alpha_map, (5, 5), 0)

    elif cfg.effect == "confetti":
        palette = [(80, 210, 255), (120, 235, 130), (255, 145, 110), (245, 120, 230), (95, 185, 255)]
        for i in range(count):
            cx = int(round(((xs[i] + math.sin(timestamp * 2.0 + phases[i]) * 0.04) % 1.0) * w))
            cy = int(round(((ys[i] + timestamp * speeds[i] * 1.2) % 1.0) * h))
            rw = max(4, int(round(min_dim * 0.012 * sizes[i])))
            rh = max(2, int(round(rw * (0.4 + 0.6 * abs(math.cos(timestamp * 4.5 + phases[i]))))))
            col = palette[int(color_idx[i])]
            cv2.rectangle(overlay, (cx - rw, cy - rh), (cx + rw, cy + rh), col, -1, cv2.LINE_AA)
            cv2.rectangle(alpha_map, (cx - rw, cy - rh), (cx + rw, cy + rh), 0.82, -1, cv2.LINE_AA)

    elif cfg.effect == "snow":
        for i in range(count):
            cx = int(round(((xs[i] + math.sin(timestamp * 1.1 + phases[i]) * 0.025) % 1.0) * w))
            cy = int(round(((ys[i] + timestamp * speeds[i] * 0.85) % 1.0) * h))
            r = max(2, int(round(min_dim * 0.006 * sizes[i])))
            cv2.circle(overlay, (cx, cy), r, (255, 255, 255), -1, cv2.LINE_AA)
            cv2.circle(alpha_map, (cx, cy), r, 0.72, -1, cv2.LINE_AA)
        alpha_map = cv2.GaussianBlur(alpha_map, (5, 5), 0)

    if cfg.behind_person and person_mask is not None:
        alpha_map = alpha_map * (1.0 - person_mask)

    a = np.clip(alpha_map, 0.0, 1.0)[..., None]
    if cfg.effect in ("sparkles", "bokeh_orbs"):
        # Additive screen-like glow for light effects
        blended = frame_bgr.astype(np.float32) + overlay * a
    else:
        blended = overlay * a + frame_bgr.astype(np.float32) * (1.0 - a)
    return np.clip(blended, 0, 255).astype(np.uint8)


def _process_single_frame(
    frame_bgr: Any,
    timestamp: float,
    fx: VideoFxSettings,
    detectors: dict[str, Any],
    state: dict[str, Any],
) -> Any:
    import cv2  # type: ignore

    out = frame_bgr
    need_seg = fx.background.mode != "none" or (
        fx.particles.effect != "none" and fx.particles.behind_person
    )
    person_mask = _get_person_mask(out, detectors, state) if need_seg else None

    # 1. Background effect (around auto-detected person)
    if fx.background.mode != "none" and person_mask is not None:
        out = _apply_background_effect(out, person_mask, fx.background)

    # 2. Makeup & Beauty filter (on auto-detected face(s))
    if fx.makeup.enabled:
        face_mesh = detectors.get("face_mesh")
        if face_mesh is not None:
            rgb = cv2.cvtColor(out, cv2.COLOR_BGR2RGB)
            res = face_mesh.process(rgb)
            multi = getattr(res, "multi_face_landmarks", None) or []
            for face_lms in multi:
                out = _apply_makeup_on_face_landmarks(out, face_lms.landmark, fx.makeup)
        elif detectors.get("face_cascade") is not None:
            out = _apply_makeup_fallback_haar(out, detectors["face_cascade"], fx.makeup)

    # 3. Random-place animated particle / visual effects (over video or behind person)
    if fx.particles.effect != "none":
        out = _draw_random_particles(out, timestamp, fx.particles, person_mask=person_mask)

    return out


def preview_fx_frame(
    video_path: Path,
    timestamp: float,
    fx: VideoFxSettings,
    out_png: Path,
) -> Path:
    """Renders AI Makeup + Person Background + Random Effects on a single frame for instant preview."""
    if not HAS_OPENCV:
        raise RuntimeError("OpenCV is not installed. Run: pip install opencv-python-headless")

    import cv2  # type: ignore

    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        raise RuntimeError("Could not open video for FX preview.")

    detectors = _create_detectors(fx)
    try:
        cap.set(cv2.CAP_PROP_POS_MSEC, max(0.0, timestamp) * 1000.0)
        ok, frame = cap.read()
        if not ok or frame is None:
            cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
            ok, frame = cap.read()
        if not ok or frame is None:
            raise RuntimeError("Could not decode frame at requested timestamp.")

        processed = _process_single_frame(frame, timestamp, fx, detectors, {})
        cv2.imwrite(str(out_png), processed)
        return out_png
    finally:
        cap.release()
        _close_detectors(detectors)


def apply_fx_pass(
    input_video: Path,
    output_video: Path,
    fx: VideoFxSettings,
    ffmpeg_bin: str = "ffmpeg",
    job_id: Optional[str] = None,
    progress_start: float = 0.0,
    progress_end: float = 40.0,
    high_precision: bool = False,
) -> Path:
    """Applies AI Makeup, Auto-Person Background Effects, and Random-Place Effects across all frames."""
    if not has_active_fx(fx) or not HAS_OPENCV:
        return input_video

    import cv2  # type: ignore

    cap = cv2.VideoCapture(str(input_video))
    if not cap.isOpened():
        raise RuntimeError("Failed to open video for AI FX pass.")

    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    fps = float(cap.get(cv2.CAP_PROP_FPS) or 30.0)
    if fps <= 0.1 or fps > 240.0:
        fps = 30.0
    total_frames = max(1, int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 1))

    detectors = _create_detectors(fx)
    inter_crf = "10" if high_precision else "15"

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

    state: dict[str, Any] = {}
    frame_idx = 0
    try:
        while True:
            if job_manager.is_cancelled(job_id):
                raise JobCancelledError("AI FX pass cancelled by user.")

            ok, frame = cap.read()
            if not ok or frame is None:
                break

            ts = frame_idx / fps
            processed = _process_single_frame(frame, ts, fx, detectors, state)
            if proc.stdin:
                proc.stdin.write(processed.tobytes())

            frame_idx += 1
            if frame_idx % 8 == 0:
                frac = min(0.99, frame_idx / total_frames)
                pct = progress_start + frac * (progress_end - progress_start)
                job_manager.update(
                    job_id,
                    progress=pct,
                    stage="Applying AI Makeup & Visual FX",
                    message=f"Frame {frame_idx}/{total_frames}",
                )

        if proc.stdin:
            proc.stdin.close()
        stderr = proc.stderr.read().decode("utf-8", errors="ignore") if proc.stderr else ""
        ret = proc.wait()
        if job_manager.is_cancelled(job_id):
            raise JobCancelledError("AI FX pass cancelled by user.")
        if ret != 0:
            raise RuntimeError(f"AI FX FFmpeg pipe failed: {stderr[-600:]}")

        job_manager.update(job_id, progress=progress_end, stage="AI FX pass complete")
        return output_video
    finally:
        cap.release()
        _close_detectors(detectors)
        job_manager.unregister_process(job_id, proc)
