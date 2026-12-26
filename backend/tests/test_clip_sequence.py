from __future__ import annotations

import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from models import AudioSettings, SubtitleCue, SubtitleStyle, TimeRange, VideoAdjustments, WordToken
from services.media import probe_video
from services.motion_engine import (
    ClipSequenceItem,
    ZoomCue,
    remap_intervals_to_output,
    remap_subtitles_with_pieces,
    remap_zoom_cues_to_output,
    resolve_keep_ranges_with_sequence,
    split_keep_ranges_with_ramps,
)
from services.video_processor import render_video


def test_cut_move_and_copy_paste_remapping() -> None:
    subs = [
        SubtitleCue(
            id="c1",
            start=1.0,
            end=3.0,
            text="Intro clip",
            words=[
                WordToken(id="w1", text="Intro", start=1.0, end=1.8, probability=0.99, is_filler=False, deleted=False),
                WordToken(id="w2", text="clip", start=1.9, end=3.0, probability=0.99, is_filler=False, deleted=False),
            ],
        ),
        SubtitleCue(
            id="c2",
            start=4.5,
            end=5.5,
            text="Middle line",
            words=[],
        ),
    ]

    # 1. Copy [1..3] and paste at 5.0 -> total duration 6.0 + 2.0 = 8.0s
    copy_seq = [
        ClipSequenceItem(id="s1", source_start=0.0, source_end=5.0, kind="original"),
        ClipSequenceItem(id="s2", source_start=1.0, source_end=3.0, kind="copied"),
        ClipSequenceItem(id="s3", source_start=5.0, source_end=6.0, kind="original"),
    ]
    keeps = resolve_keep_ranges_with_sequence(0.0, 6.0, [], clip_sequence=copy_seq)
    pieces = split_keep_ranges_with_ramps(keeps, [], global_speed=1.0)
    assert abs(pieces[-1]["out_end"] - 8.0) < 0.01, f"Expected 8.0s, got {pieces[-1]['out_end']}"

    remapped_copy = remap_subtitles_with_pieces(subs, pieces)
    intro_hits = [c for c in remapped_copy if "Intro" in c.text]
    assert len(intro_hits) == 2, f"Expected duplicated subtitle in both spots, got {intro_hits}"
    assert abs(intro_hits[0].start - 1.0) < 0.05 and abs(intro_hits[0].end - 3.0) < 0.05
    assert abs(intro_hits[1].start - 5.0) < 0.05 and abs(intro_hits[1].end - 7.0) < 0.05

    # Overlay/Zoom inside copied clip appears twice without stretching
    ov_hits = remap_intervals_to_output(1.2, 2.6, pieces)
    assert len(ov_hits) == 2
    assert abs(ov_hits[0][0] - 1.2) < 0.05 and abs(ov_hits[1][0] - 5.2) < 0.05

    zooms = remap_zoom_cues_to_output(
        [ZoomCue(id="z1", start=1.2, end=2.6, x=0.5, y=0.5, scale=1.8)], pieces
    )
    assert len(zooms) == 2

    # 2. Cut [1..3] and move to end (after 6.0) -> total duration stays 6.0s
    move_seq = [
        ClipSequenceItem(id="m1", source_start=0.0, source_end=1.0, kind="original"),
        ClipSequenceItem(id="m2", source_start=3.0, source_end=6.0, kind="original"),
        ClipSequenceItem(id="m3", source_start=1.0, source_end=3.0, kind="moved"),
    ]
    keeps_m = resolve_keep_ranges_with_sequence(0.0, 6.0, [], clip_sequence=move_seq)
    pieces_m = split_keep_ranges_with_ramps(keeps_m, [], global_speed=1.0)
    assert abs(pieces_m[-1]["out_end"] - 6.0) < 0.01

    remapped_move = remap_subtitles_with_pieces(subs, pieces_m)
    moved_intro = next(c for c in remapped_move if "Intro" in c.text)
    assert abs(moved_intro.start - 4.0) < 0.05 and abs(moved_intro.end - 6.0) < 0.05
    print("[PASS] Cut/Move & Copy/Paste remapping for subtitles, overlays & zooms")


def test_lossless_single_pass_ffmpeg_export() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        tmp_dir = Path(tmp)
        src_mp4 = tmp_dir / "src.mp4"
        out_copy = tmp_dir / "out_copy.mp4"

        subprocess.run(
            [
                "ffmpeg", "-y", "-v", "error",
                "-f", "lavfi", "-i", "testsrc=duration=6:size=320x240:rate=30",
                "-f", "lavfi", "-i", "sine=frequency=440:duration=6:sample_rate=48000",
                "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
                "-c:a", "aac", "-b:a", "128k",
                str(src_mp4),
            ],
            check=True,
        )

        copy_seq = [
            ClipSequenceItem(id="s1", source_start=0.0, source_end=4.0, kind="original"),
            ClipSequenceItem(id="s2", source_start=1.0, source_end=3.0, kind="copied"),
            ClipSequenceItem(id="s3", source_start=4.0, source_end=6.0, kind="original"),
        ]
        render_video(
            input_video=src_mp4,
            output_video=out_copy,
            duration=6.0,
            src_width=320,
            src_height=240,
            has_audio=True,
            cut_ranges=[],
            subtitles=[],
            subtitle_style=SubtitleStyle(enabled=False),
            adjustments=VideoAdjustments(
                cut_style="seamless",
                cut_crossfade_ms=50,
                use_hardware_encoding=False,
                quality_tier="balanced",
                video_codec="h264",
            ),
            audio=AudioSettings(),
            resolution="source",
            burn_subtitles=False,
            clip_sequence=copy_seq,
        )
        info = probe_video(out_copy)
        assert 7.7 <= info["duration"] <= 8.3, f"Expected ~8.0s exported clip, got {info['duration']}s"
        print(f"[PASS] Single-pass FFmpeg Copy/Paste export ({info['duration']}s, {info['size_bytes']} bytes)")


if __name__ == "__main__":
    test_cut_move_and_copy_paste_remapping()
    test_lossless_single_pass_ffmpeg_export()
    print("ALL CLIP SEQUENCE TESTS PASSED")
