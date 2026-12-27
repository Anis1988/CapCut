from __future__ import annotations

from pathlib import Path
from typing import Optional

from services.job_manager import JobCancelledError, job_manager, run_ffmpeg_with_progress
from services.media import probe_video
from services.video_processor import _video_encoder_args, get_ffmpeg_capabilities

try:
    import cv2  # type: ignore
    import numpy as np  # type: ignore

    HAS_CV2 = True
except Exception:
    cv2 = None
    np = None
    HAS_CV2 = False

VALID_TRANSITIONS = {
    "none",
    "fade",
    "slideleft",
    "slideright",
    "wipeleft",
    "wiperight",
    "circleopen",
    "dissolve",
}


def _resolve_stitch_dims(
    first_w: int,
    first_h: int,
    orientation: str,
    resolution: str,
) -> tuple[int, int]:
    base_short = {"720p": 720, "1080p": 1080, "4k": 2160}.get(resolution, min(first_w, first_h))
    if orientation == "9:16":
        w = base_short
        h = int(round(w * 16 / 9))
    elif orientation == "16:9":
        h = base_short
        w = int(round(h * 16 / 9))
    elif orientation == "1:1":
        w = h = base_short
    else:
        if resolution == "source":
            w, h = first_w, first_h
        elif first_w >= first_h:
            h = base_short
            w = int(round(first_w * (h / max(1, first_h))))
        else:
            w = base_short
            h = int(round(first_h * (w / max(1, first_w))))

    w = max(2, w - (w % 2))
    h = max(2, h - (h % 2))
    return w, h


def _pick_clip_trim_window(
    clip_path: Path,
    full_duration: float,
    target_duration: float,
    trim_focus: str = "smart",
) -> tuple[float, float]:
    """
    Chooses the cleanest [start, end] slice of length `target_duration` inside a clip.
    - 'smart': avoids shaky start/stop edges and scores sampled frames by center-weighted
      sharpness (Laplacian variance) + exposure quality so the product is clear and in focus.
    - 'middle': centered window.
    - 'start': beginning of the clip.
    - 'end': end of the clip.
    """
    dur = max(0.05, float(full_duration))
    want = max(0.2, float(target_duration))
    if dur <= want + 0.05:
        return 0.0, round(dur, 4)

    if trim_focus == "start":
        return 0.0, round(want, 4)
    if trim_focus == "end":
        return round(max(0.0, dur - want), 4), round(dur, 4)
    if trim_focus == "middle" or not HAS_CV2:
        start = max(0.0, (dur - want) / 2.0)
        return round(start, 4), round(start + want, 4)

    margin = min(0.35, dur * 0.14)
    lo = min(max(0.0, margin), max(0.0, dur - want))
    hi = max(lo, dur - want - margin)
    if hi - lo < 0.12:
        start = max(0.0, (dur - want) / 2.0)
        return round(start, 4), round(start + want, 4)

    best_center = (lo + hi) / 2.0 + want / 2.0
    best_score = -1.0

    cap = cv2.VideoCapture(str(clip_path))
    if cap.isOpened():
        try:
            n_samples = min(9, max(4, int(round((hi - lo) * 2.5)) + 3))
            for i in range(n_samples):
                frac = i / max(1, n_samples - 1)
                center_t = lo + frac * (hi - lo) + (want / 2.0)
                cap.set(cv2.CAP_PROP_POS_MSEC, center_t * 1000.0)
                ok, frame = cap.read()
                if not ok or frame is None:
                    continue
                h, w = frame.shape[:2]
                scale = min(1.0, 240.0 / max(1, max(w, h)))
                if scale < 1.0:
                    frame = cv2.resize(frame, (max(32, int(w * scale)), max(32, int(h * scale))))
                gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
                gh, gw = gray.shape[:2]
                cy1, cy2 = int(gh * 0.17), max(int(gh * 0.83), int(gh * 0.17) + 8)
                cx1, cx2 = int(gw * 0.17), max(int(gw * 0.83), int(gw * 0.17) + 8)
                roi = gray[cy1:cy2, cx1:cx2]
                sharpness = float(cv2.Laplacian(roi, cv2.CV_64F).var())
                mean_luma = float(np.mean(roi))
                exposure_ok = 1.0 - min(0.65, abs(mean_luma - 128.0) / 160.0)
                center_bias = 1.0 - 0.18 * abs(frac - 0.5)
                score = sharpness * exposure_ok * center_bias
                if score > best_score:
                    best_score = score
                    best_center = center_t
        except Exception:
            pass
        finally:
            cap.release()

    start = max(0.0, min(dur - want, best_center - want / 2.0))
    return round(start, 4), round(start + want, 4)


def _clean_clip_label(name: str, index: int) -> str:
    stem = Path(name).stem.strip()
    if not stem:
        return f"Clip {index}"
    return stem[:32]


def stitch_video_clips(
    clip_paths: list[Path],
    output_video: Path,
    transition: str = "fade",
    transition_duration: float = 0.5,
    orientation: str = "auto",
    resolution: str = "source",
    clip_duration: Optional[float] = None,
    trim_focus: str = "smart",
    mute_clips: bool = False,
    clip_labels: Optional[list[str]] = None,
    job_id: Optional[str] = None,
) -> dict:
    """
    Stitches multiple video clips into a single high-quality master file with optional transitions.
    When `clip_duration` is set (e.g. 1.0s for a 1-Sec Product Montage), automatically extracts
    the sharpest `clip_duration`-second segment from every clip so N clips become an N-second video.
    Also returns exact non-overlapping `segments` boundaries so every clip can be selected,
    edited, or deleted individually on the timeline right after stitching.
    """
    if len(clip_paths) < 2:
        raise ValueError("Provide at least 2 clips to stitch together.")

    caps = get_ffmpeg_capabilities()
    ffmpeg_bin = caps["ffmpeg_bin"]
    script_flag = caps["filter_flag"]

    fixed_clip_dur = (
        max(0.25, min(15.0, float(clip_duration)))
        if clip_duration is not None and float(clip_duration) > 0.05
        else None
    )

    infos: list[dict] = []
    trim_windows: list[tuple[float, float]] = []
    for idx, p in enumerate(clip_paths):
        stage_lbl = (
            f"Finding best {fixed_clip_dur:.1f}s shot in clip {idx + 1}/{len(clip_paths)}"
            if fixed_clip_dur is not None
            else f"Analyzing clip {idx + 1} of {len(clip_paths)}"
        )
        job_manager.update(
            job_id,
            progress=4.0 + (idx / max(1, len(clip_paths))) * 10.0,
            stage=stage_lbl,
            message=p.name,
        )
        info = probe_video(p)
        if info["duration"] <= 0.05:
            raise ValueError(f"Clip {p.name} has invalid duration.")
        infos.append(info)
        if fixed_clip_dur is not None:
            t_start, t_end = _pick_clip_trim_window(
                p, info["duration"], fixed_clip_dur, trim_focus=trim_focus
            )
            trim_windows.append((t_start, t_end))
        else:
            trim_windows.append((0.0, float(info["duration"])))

    first = infos[0]
    out_w, out_h = _resolve_stitch_dims(first["width"], first["height"], orientation, resolution)
    norm_fps = int(round(max(24.0, min(60.0, float(first.get("fps") or 30.0)))))

    trans_mode = transition if transition in VALID_TRANSITIONS else "fade"
    trans_sec = max(0.0, min(1.5, float(transition_duration)))
    use_xfade = trans_mode != "none" and trans_sec >= 0.08
    if trans_mode == "dissolve":
        trans_mode = "fade"

    use_10bit = bool(caps.get("hevc_encoder"))
    working_pix = "yuv420p10le" if use_10bit else "yuv420p"
    can_tonemap = bool(caps.get("has_zscale") and caps.get("has_tonemap"))

    filter_parts: list[str] = []
    seg_durations: list[float] = []

    for idx, info in enumerate(infos):
        t_start, t_end = trim_windows[idx]
        seg_dur = max(0.05, round(t_end - t_start, 4))
        seg_durations.append(seg_dur)

        v_chain: list[str] = []
        if fixed_clip_dur is not None:
            v_chain.append(f"trim=start={t_start:.4f}:end={t_end:.4f}")
            v_chain.append("setpts=PTS-STARTPTS")
        if info.get("is_hdr") and can_tonemap:
            v_chain.append(
                "zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,"
                "tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv"
            )
        v_chain.extend([
            f"scale={out_w}:{out_h}:force_original_aspect_ratio=increase:flags=lanczos",
            f"crop={out_w}:{out_h}",
            "setsar=1",
            f"fps={norm_fps}",
            f"format={working_pix}",
            "settb=AVTB",
            "setpts=PTS-STARTPTS",
        ])
        filter_parts.append(f"[{idx}:v]{','.join(v_chain)}[v{idx}]")

        if info.get("has_audio") and not mute_clips:
            a_chain: list[str] = []
            if fixed_clip_dur is not None:
                a_chain.append(f"atrim=start={t_start:.4f}:end={t_end:.4f}")
            a_chain.extend([
                "aformat=sample_rates=48000:channel_layouts=stereo",
                "asetpts=PTS-STARTPTS",
            ])
            if fixed_clip_dur is not None and not use_xfade and seg_dur > 0.04:
                fade_d = min(0.008, seg_dur / 6.0)
                st_out = max(0.0, seg_dur - fade_d)
                a_chain.append(f"afade=t=in:st=0:d={fade_d:.4f}")
                a_chain.append(f"afade=t=out:st={st_out:.4f}:d={fade_d:.4f}")
            filter_parts.append(f"[{idx}:a]{','.join(a_chain)}[a{idx}]")
        else:
            filter_parts.append(
                f"anullsrc=r=48000:cl=stereo,atrim=duration={seg_dur:.4f},asetpts=PTS-STARTPTS[a{idx}]"
            )

    n = len(infos)
    boundaries: list[float] = [0.0]

    if not use_xfade:
        concat_in = "".join(f"[v{i}][a{i}]" for i in range(n))
        filter_parts.append(f"{concat_in}concat=n={n}:v=1:a=1[vout][aout]")
        running = 0.0
        for sd in seg_durations:
            running += sd
            boundaries.append(running)
        total_dur = running
    else:
        v_prev = "v0"
        a_prev = "a0"
        running_dur = seg_durations[0]

        for idx in range(1, n):
            seg_dur = seg_durations[idx]
            d = round(min(trans_sec, running_dur / 3.0, seg_dur / 3.0), 4)
            v_out = "vout" if idx == n - 1 else f"vx{idx}"
            a_out = "aout" if idx == n - 1 else f"ax{idx}"
            if d >= 0.05:
                offset = round(max(0.0, running_dur - d), 4)
                filter_parts.append(
                    f"[{v_prev}][v{idx}]xfade=transition={trans_mode}:duration={d:.4f}:offset={offset:.4f}[{v_out}]"
                )
                filter_parts.append(
                    f"[{a_prev}][a{idx}]acrossfade=d={d:.4f}:c1=tri:c2=tri[{a_out}]"
                )
                boundaries.append(offset + d / 2.0)
                running_dur = running_dur + seg_dur - d
            else:
                filter_parts.append(f"[{v_prev}][v{idx}]concat=n=2:v=1:a=0[{v_out}]")
                filter_parts.append(f"[{a_prev}][a{idx}]concat=n=2:v=0:a=1[{a_out}]")
                boundaries.append(running_dur)
                running_dur += seg_dur
            v_prev = v_out
            a_prev = a_out

        boundaries.append(running_dur)
        total_dur = running_dur

    segments: list[dict] = []
    for idx in range(n):
        raw_name = clip_labels[idx] if clip_labels and idx < len(clip_labels) else clip_paths[idx].name
        s_t = round(max(0.0, boundaries[idx]), 3)
        e_t = round(max(s_t + 0.05, boundaries[idx + 1]), 3)
        segments.append(
            {
                "id": f"stitch_clip_{idx + 1}",
                "index": idx + 1,
                "label": _clean_clip_label(raw_name, idx + 1),
                "start": s_t,
                "end": e_t,
            }
        )

    filter_script = output_video.with_suffix(".stitch.filter.txt")
    filter_script.write_text(";\n".join(filter_parts), encoding="utf-8")

    codec_choice = "hevc_10bit" if use_10bit else "h264"
    use_hw = bool(caps.get("hardware_encoder") or caps.get("hevc_encoder"))

    def _build_cmd(hw_flag: bool) -> tuple[list[str], str]:
        v_args, enc_label = _video_encoder_args(hw_flag, caps, resolution, "master", codec_choice)
        cmd = [ffmpeg_bin, "-y", "-v", "error"]
        for p in clip_paths:
            cmd.extend(["-i", str(p)])
        cmd.extend([
            script_flag, str(filter_script),
            "-map", "[vout]",
            "-map", "[aout]",
            *v_args,
            "-colorspace", "bt709",
            "-color_primaries", "bt709",
            "-color_trc", "bt709",
            "-c:a", "aac", "-b:a", "320k", "-ar", "48000",
            "-movflags", "+faststart",
            str(output_video),
        ])
        return cmd, enc_label

    primary_cmd, primary_label = _build_cmd(use_hw)
    stage_prefix = (
        f"Building {n}×{fixed_clip_dur:.1f}s montage"
        if fixed_clip_dur is not None
        else f"Stitching {n} clips"
    )
    try:
        try:
            run_ffmpeg_with_progress(
                cmd=primary_cmd,
                total_duration=total_dur,
                job_id=job_id,
                progress_start=16.0,
                progress_end=84.0,
                stage=f"{stage_prefix} · {primary_label}",
            )
        except JobCancelledError:
            output_video.unlink(missing_ok=True)
            raise
        except RuntimeError:
            if not use_hw:
                raise
            fallback_cmd, fallback_label = _build_cmd(False)
            run_ffmpeg_with_progress(
                cmd=fallback_cmd,
                total_duration=total_dur,
                job_id=job_id,
                progress_start=16.0,
                progress_end=84.0,
                stage=f"{stage_prefix} · {fallback_label}",
            )
    finally:
        filter_script.unlink(missing_ok=True)

    return {
        "clip_count": n,
        "duration": round(total_dur, 3),
        "width": out_w,
        "height": out_h,
        "fps": norm_fps,
        "clip_duration": fixed_clip_dur,
        "segments": segments,
    }
