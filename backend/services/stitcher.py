from __future__ import annotations

from pathlib import Path
from typing import Optional

from services.job_manager import JobCancelledError, job_manager, run_ffmpeg_with_progress
from services.media import probe_video
from services.video_processor import _video_encoder_args, get_ffmpeg_capabilities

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


def stitch_video_clips(
    clip_paths: list[Path],
    output_video: Path,
    transition: str = "fade",
    transition_duration: float = 0.5,
    orientation: str = "auto",
    resolution: str = "source",
    job_id: Optional[str] = None,
) -> dict:
    """Stitches multiple video clips into a single high-quality master file with optional transitions."""
    if len(clip_paths) < 2:
        raise ValueError("Provide at least 2 clips to stitch together.")

    caps = get_ffmpeg_capabilities()
    ffmpeg_bin = caps["ffmpeg_bin"]
    script_flag = caps["filter_flag"]

    infos: list[dict] = []
    for idx, p in enumerate(clip_paths):
        job_manager.update(
            job_id,
            progress=4.0 + (idx / max(1, len(clip_paths))) * 8.0,
            stage=f"Analyzing clip {idx + 1} of {len(clip_paths)}",
            message=p.name,
        )
        info = probe_video(p)
        if info["duration"] <= 0.05:
            raise ValueError(f"Clip {p.name} has invalid duration.")
        infos.append(info)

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
    for idx, info in enumerate(infos):
        v_chain: list[str] = []
        if info.get("is_hdr") and can_tonemap:
            v_chain.append(
                f"zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,"
                f"tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv"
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

        if info.get("has_audio"):
            filter_parts.append(
                f"[{idx}:a]aformat=sample_rates=48000:channel_layouts=stereo,asetpts=PTS-STARTPTS[a{idx}]"
            )
        else:
            filter_parts.append(
                f"anullsrc=r=48000:cl=stereo,atrim=duration={info['duration']:.4f},asetpts=PTS-STARTPTS[a{idx}]"
            )

    n = len(infos)
    if not use_xfade:
        concat_in = "".join(f"[v{i}][a{i}]" for i in range(n))
        filter_parts.append(f"{concat_in}concat=n={n}:v=1:a=1[vout][aout]")
        total_dur = sum(i["duration"] for i in infos)
    else:
        v_prev = "v0"
        a_prev = "a0"
        running_dur = float(infos[0]["duration"])

        for idx in range(1, n):
            seg_dur = float(infos[idx]["duration"])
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
                running_dur = running_dur + seg_dur - d
            else:
                filter_parts.append(f"[{v_prev}][v{idx}]concat=n=2:v=1:a=0[{v_out}]")
                filter_parts.append(f"[{a_prev}][a{idx}]concat=n=2:v=0:a=1[{a_out}]")
                running_dur += seg_dur
            v_prev = v_out
            a_prev = a_out

        total_dur = running_dur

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
    try:
        try:
            run_ffmpeg_with_progress(
                cmd=primary_cmd,
                total_duration=total_dur,
                job_id=job_id,
                progress_start=14.0,
                progress_end=84.0,
                stage=f"Stitching {n} clips · {primary_label}",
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
                progress_start=14.0,
                progress_end=84.0,
                stage=f"Stitching {n} clips · {fallback_label}",
            )
    finally:
        filter_script.unlink(missing_ok=True)

    return {
        "clip_count": n,
        "duration": total_dur,
        "width": out_w,
        "height": out_h,
        "fps": norm_fps,
    }
