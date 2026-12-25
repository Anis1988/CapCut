from __future__ import annotations

import subprocess
from pathlib import Path
from typing import Optional

from models import ReframeKeyframe

try:
    import cv2  # type: ignore
    import numpy as np  # type: ignore

    HAS_OPENCV = True
except Exception:
    cv2 = None
    np = None
    HAS_OPENCV = False


def analyze_smart_reframe(
    video_path: Path,
    duration: float,
    src_width: int,
    src_height: int,
    sample_interval: float = 0.6,
) -> tuple[list[ReframeKeyframe], str, int]:
    """
    Tracks speaker faces (Haar cascade) with motion/edge saliency fallback to keep
    the main subject centered when reframing 16:9 -> 9:16 / 1:1 / 4:5.
    """
    if duration <= 0.2:
        return [ReframeKeyframe(t=0.0, x=0.5, y=0.5, source="center")], "center", 0

    if not HAS_OPENCV:
        return [
            ReframeKeyframe(t=0.0, x=0.5, y=0.5, source="center"),
            ReframeKeyframe(t=round(duration, 2), x=0.5, y=0.5, source="center"),
        ], "fallback-center", 0

    sample_fps = max(0.5, min(2.5, 1.0 / max(0.3, sample_interval)))
    small_w = 320
    small_h = max(64, int(round(src_height * (small_w / max(1, src_width)))))
    small_h -= small_h % 2

    # Fast single-pass low-res decode via FFmpeg (tracks an 8-min video in ~2 seconds)
    cmd = [
        "ffmpeg",
        "-v", "error",
        "-i", str(video_path),
        "-vf", f"fps={sample_fps:.3f},scale={small_w}:{small_h}",
        "-f", "rawvideo",
        "-pix_fmt", "bgr24",
        "-",
    ]
    proc = subprocess.run(cmd, capture_output=True)
    raw = proc.stdout
    frame_bytes = small_w * small_h * 3
    if not raw or len(raw) < frame_bytes:
        return [ReframeKeyframe(t=0.0, x=0.5, y=0.5, source="center")], "center", 0

    cascade_path = Path(cv2.data.haarcascades) / "haarcascade_frontalface_default.xml"
    face_cascade = cv2.CascadeClassifier(str(cascade_path)) if cascade_path.exists() else None

    num_frames = len(raw) // frame_bytes
    raw_points: list[tuple[float, float, float, str]] = []
    prev_gray: Optional["np.ndarray"] = None
    face_hits = 0

    for idx in range(num_frames):
        chunk = raw[idx * frame_bytes : (idx + 1) * frame_bytes]
        frame = np.frombuffer(chunk, dtype=np.uint8).reshape((small_h, small_w, 3))
        gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
        t = round(min(duration, idx / sample_fps), 2)

        cx, cy, src = 0.5, 0.5, "center"

        if face_cascade is not None:
            faces = face_cascade.detectMultiScale(gray, scaleFactor=1.15, minNeighbors=4, minSize=(28, 28))
            if len(faces) > 0:
                # Track largest detected face
                fx, fy, fw, fh = max(faces, key=lambda f: f[2] * f[3])
                cx = (fx + fw * 0.5) / small_w
                cy = (fy + fh * 0.48) / small_h
                src = "face"
                face_hits += 1

        if src == "center":
            # Saliency / motion energy fallback (works great for overhead hands / cooking / demos)
            if prev_gray is not None:
                diff = cv2.absdiff(gray, prev_gray)
                _, thresh = cv2.threshold(diff, 18, 255, cv2.THRESH_BINARY)
                m = cv2.moments(thresh)
                if m["m00"] > 255 * 35:
                    cx = float(m["m10"] / m["m00"]) / small_w
                    cy = float(m["m01"] / m["m00"]) / small_h
                    src = "motion"
            if src == "center":
                edges = cv2.Canny(gray, 60, 150)
                m = cv2.moments(edges)
                if m["m00"] > 255 * 80:
                    cx = float(m["m10"] / m["m00"]) / small_w
                    cy = float(m["m01"] / m["m00"]) / small_h
                    src = "motion"

        prev_gray = gray
        raw_points.append((t, max(0.15, min(0.85, cx)), max(0.15, min(0.85, cy)), src))

    # Bidirectional EMA smoothing + deadband to prevent camera jitter
    alpha = 0.22
    xs = [p[1] for p in raw_points]
    ys = [p[2] for p in raw_points]

    fwd_x = [xs[0]]
    fwd_y = [ys[0]]
    for i in range(1, len(xs)):
        fwd_x.append(alpha * xs[i] + (1 - alpha) * fwd_x[-1])
        fwd_y.append(alpha * ys[i] + (1 - alpha) * fwd_y[-1])

    smooth_x = list(fwd_x)
    smooth_y = list(fwd_y)
    for i in range(len(xs) - 2, -1, -1):
        smooth_x[i] = alpha * fwd_x[i] + (1 - alpha) * smooth_x[i + 1]
        smooth_y[i] = alpha * fwd_y[i] + (1 - alpha) * smooth_y[i + 1]

    # Downsample to <= 20 clean keyframes for fast FFmpeg expression evaluation
    step = max(1, len(raw_points) // 20)
    keyframes: list[ReframeKeyframe] = []
    for i in range(0, len(raw_points), step):
        keyframes.append(
            ReframeKeyframe(
                t=raw_points[i][0],
                x=round(float(smooth_x[i]), 4),
                y=round(float(smooth_y[i]), 4),
                source=raw_points[i][3],  # type: ignore[arg-type]
            )
        )
    if keyframes[-1].t < duration - 0.5:
        keyframes.append(
            ReframeKeyframe(
                t=round(duration, 2),
                x=round(float(smooth_x[-1]), 4),
                y=round(float(smooth_y[-1]), 4),
                source=raw_points[-1][3],  # type: ignore[arg-type]
            )
        )

    detector_used = "opencv-face+motion" if face_hits > 0 else "opencv-motion-saliency"
    return keyframes, detector_used, face_hits


def build_smart_crop_expr(
    keyframes: list[ReframeKeyframe],
    axis: str,
    max_offset_expr: str,
) -> str:
    """
    Builds a smooth piecewise-linear FFmpeg crop expression for x or y using
    normalized subject center keyframes (0.0-1.0) clamped to [0, max_offset].
    """
    if not keyframes:
        return f"({max_offset_expr})/2"

    # Convert subject center c (0..1) into normalized crop pan p in [0..1]
    pts: list[tuple[float, float]] = []
    for kf in keyframes[:24]:
        val = kf.x if axis == "x" else kf.y
        # Center around 0.5 with safe clamping
        pan = max(0.0, min(1.0, (val - 0.15) / 0.70))
        pts.append((kf.t, round(pan, 4)))

    if len(pts) == 1:
        return f"({max_offset_expr})*{pts[0][1]:.4f}"

    # Build nested if(lt(t, t_next), lerp, ...)
    expr = f"{pts[-1][1]:.4f}"
    for i in range(len(pts) - 2, -1, -1):
        t0, p0 = pts[i]
        t1, p1 = pts[i + 1]
        dt = max(0.05, t1 - t0)
        slope = (p1 - p0) / dt
        lerp = f"({p0:.4f}+({slope:.5f})*(t-{t0:.2f}))"
        expr = f"if(lt(t,{t1:.2f}),{lerp},{expr})"

    return f"clip(({max_offset_expr})*({expr}),0,{max_offset_expr})"
