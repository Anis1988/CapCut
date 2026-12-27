from __future__ import annotations

import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from services.media import probe_video
from services.stitcher import stitch_video_clips


def test_one_second_product_montage() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        tmp_dir = Path(tmp)
        clips: list[Path] = []
        durations = [2.5, 3.5, 4.0, 3.0]
        colors = ["red", "green", "blue", "yellow"]
        labels = ["serum.mp4", "blush.mp4", "mascara.mp4", "gloss.mp4"]

        for idx, (dur, color) in enumerate(zip(durations, colors)):
            p = tmp_dir / f"product_{idx}.mp4"
            subprocess.run(
                [
                    "ffmpeg", "-y", "-v", "error",
                    "-f", "lavfi", "-i", f"color=c={color}:s=320x568:d={dur}:r=30",
                    "-f", "lavfi", "-i", f"sine=frequency={440 + idx * 80}:duration={dur}:sample_rate=48000",
                    "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
                    "-c:a", "aac", "-b:a", "128k",
                    str(p),
                ],
                check=True,
            )
            clips.append(p)

        out_mp4 = tmp_dir / "montage_4s.mp4"
        res = stitch_video_clips(
            clip_paths=clips,
            output_video=out_mp4,
            transition="none",
            transition_duration=0.0,
            orientation="9:16",
            resolution="720p",
            clip_duration=1.0,
            trim_focus="smart",
            mute_clips=True,
            clip_labels=labels,
        )
        info = probe_video(out_mp4)
        assert res["clip_count"] == 4
        assert 3.8 <= info["duration"] <= 4.25, f"Expected ~4.0s montage, got {info['duration']}s"
        segs = res.get("segments") or []
        assert len(segs) == 4, f"Expected 4 selectable clip segments, got {len(segs)}"
        assert segs[0]["label"] == "serum" and segs[0]["start"] == 0.0 and segs[0]["end"] == 1.0
        assert segs[3]["label"] == "gloss" and segs[3]["start"] == 3.0 and segs[3]["end"] == 4.0
        print(
            f"[PASS] 1-Sec Product Montage ({len(segs)} selectable clips -> "
            f"{info['duration']}s, {info['width']}x{info['height']})"
        )


if __name__ == "__main__":
    test_one_second_product_montage()
    print("ALL STITCH MONTAGE TESTS PASSED")
