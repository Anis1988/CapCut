from __future__ import annotations

import importlib.util
import subprocess
from pathlib import Path
from typing import Any, Optional

from models import ReframeKeyframe

HAS_OPENCV = (
    importlib.util.find_spec("cv2") is not None
    and importlib.util.find_spec("numpy") is not None
)
HAS_MEDIAPIPE = importlib.util.find_spec("mediapipe") is not None


def _create_mediapipe_face_detector() -> Any:
    if not HAS_MEDIAPIPE:
        return None
    try:
        import mediapipe as mp  # type: ignore

        if hasattr(mp, "solutions") and hasattr(mp.solutions, "face_detection"):
            return mp.solutions.face_detection.FaceDetection(
                model_selection=1, min_detection_confidence=0.45
            )
    except Exception:
        pass
    return None


def analyze_smart_reframe(
    video_path: Path,
    duration: float,
    src_width: int,
    src_height: int,
    sample_interval: float = 0.6,
    high_precision: bool = False,
) -> tuple[list[ReframeKeyframe], str, int]:
    """
    Tracks speaker faces (MediaPipe BlazeFace when available, else multi-angle OpenCV
    frontal + profile cascades) with motion/edge saliency fallback.
    In high_precision mode (ideal for Apple Silicon M-series), runs at 4 FPS / 640px
    with up to 48 smooth keyframes.
    """
    if duration <= 0.2:
        return [ReframeKeyframe(t=0.0, x=0.5, y=0.5, source="center")], "center", 0

    if not HAS_OPENCV:
        return [
            ReframeKeyframe(t=0.0, x=0.5, y=0.5, source="center"),
            ReframeKeyframe(t=round(duration, 2), x=0.5, y=0.5, source="center"),
        ], "fallback-center", 0

    import cv2  # type: ignore
    import numpy as np  # type: ignore

    eff_interval = min(sample_interval, 0.25) if high_precision else sample_interval
    sample_fps = max(0.5, min(4.0, 1.0 / max(0.25, eff_interval)))
    small_w = 640 if high_precision else 320
    small_h = max(64, int(round(src_height * (small_w / max(1, src_width)))))
    small_h -= small_h % 2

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

    mp_detector = _create_mediapipe_face_detector()
    frontal_path = Path(cv2.data.haarcascades) / "haarcascade_frontalface_default.xml"
    profile_path = Path(cv2.data.haarcascades) / "haarcascade_profileface.xml"
    frontal_cascade = cv2.CascadeClassifier(str(frontal_path)) if frontal_path.exists() else None
    profile_cascade = cv2.CascadeClassifier(str(profile_path)) if profile_path.exists() else None

    num_frames = len(raw) // frame_bytes
    raw_points: list[tuple[float, float, float, str]] = []
    prev_gray: Optional[Any] = None
    face_hits = 0

    try:
        for idx in range(num_frames):
            chunk = raw[idx * frame_bytes : (idx + 1) * frame_bytes]
            frame = np.frombuffer(chunk, dtype=np.uint8).reshape((small_h, small_w, 3))
            gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
            t = round(min(duration, idx / sample_fps), 2)

            cx, cy, src = 0.5, 0.5, "center"

            if mp_detector is not None:
                try:
                    rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
                    res = mp_detector.process(rgb)
                    detections = getattr(res, "detections", None) or []
                    if detections:
                        best = max(
                            detections,
                            key=lambda d: d.location_data.relative_bounding_box.width
                            * d.location_data.relative_bounding_box.height,
                        )
                        bb = best.location_data.relative_bounding_box
                        cx = float(bb.xmin + bb.width * 0.5)
                        cy = float(bb.ymin + bb.height * 0.45)
                        src = "face"
                        face_hits += 1
                except Exception:
                    pass

            if src == "center" and frontal_cascade is not None:
                min_face = (40, 40) if high_precision else (26, 26)
                faces = frontal_cascade.detectMultiScale(
                    gray, scaleFactor=1.12, minNeighbors=4, minSize=min_face
                )
                if len(faces) == 0 and profile_cascade is not None:
                    faces = profile_cascade.detectMultiScale(
                        gray, scaleFactor=1.12, minNeighbors=4, minSize=min_face
                    )
                if len(faces) > 0:
                    fx, fy, fw, fh = max(faces, key=lambda f: f[2] * f[3])
                    cx = (fx + fw * 0.5) / small_w
                    cy = (fy + fh * 0.48) / small_h
                    src = "face"
                    face_hits += 1

            if src == "center":
                if prev_gray is not None:
                    diff = cv2.absdiff(gray, prev_gray)
                    _, thresh = cv2.threshold(diff, 18, 255, cv2.THRESH_BINARY)
                    m = cv2.moments(thresh)
                    if m["m00"] > 255 * (80 if high_precision else 35):
                        cx = float(m["m10"] / m["m00"]) / small_w
                        cy = float(m["m01"] / m["m00"]) / small_h
                        src = "motion"
                if src == "center":
                    edges = cv2.Canny(gray, 60, 150)
                    m = cv2.moments(edges)
                    if m["m00"] > 255 * (160 if high_precision else 80):
                        cx = float(m["m10"] / m["m00"]) / small_w
                        cy = float(m["m01"] / m["m00"]) / small_h
                        src = "motion"

            prev_gray = gray
            raw_points.append((t, max(0.15, min(0.85, cx)), max(0.15, min(0.85, cy)), src))
    finally:
        if mp_detector is not None:
            try:
                mp_detector.close()
            except Exception:
                pass

    alpha = 0.18 if high_precision else 0.22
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

    max_kfs = 48 if high_precision else 20
    step = max(1, len(raw_points) // max_kfs)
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

    suffix = "-hq" if high_precision else ""
    if mp_detector is not None and face_hits > 0:
        detector_used = f"mediapipe-blazeface{suffix}"
    elif face_hits > 0:
        detector_used = f"opencv-face+motion{suffix}"
    else:
        detector_used = f"opencv-motion-saliency{suffix}"
    return keyframes, detector_used, face_hits


def build_smart_crop_expr(
    keyframes: list[ReframeKeyframe],
    axis: str,
    max_offset_expr: str,
) -> str:
    if not keyframes:
        return f"({max_offset_expr})/2"

    pts: list[tuple[float, float]] = []
    for kf in keyframes[:48]:
        val = kf.x if axis == "x" else kf.y
        pan = max(0.0, min(1.0, (val - 0.15) / 0.70))
        pts.append((kf.t, round(pan, 4)))

    if len(pts) == 1:
        return f"({max_offset_expr})*{pts[0][1]:.4f}"

    expr = f"{pts[-1][1]:.4f}"
    for i in range(len(pts) - 2, -1, -1):
        t0, p0 = pts[i]
        t1, p1 = pts[i + 1]
        dt = max(0.05, t1 - t0)
        slope = (p1 - p0) / dt
        lerp = f"({p0:.4f}+({slope:.5f})*(t-{t0:.2f}))"
        expr = f"if(lt(t,{t1:.2f}),{lerp},{expr})"

    return f"clip(({max_offset_expr})*({expr}),0,{max_offset_expr})"
