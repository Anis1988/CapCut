from __future__ import annotations

import subprocess
import sys
import tempfile
from pathlib import Path

# Allow running from repo root or backend/
BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from fastapi.testclient import TestClient  # noqa: E402
from main import app  # noqa: E402
from services.video_processor import get_ffmpeg_capabilities  # noqa: E402


def _make_sample_video(path: Path) -> None:
    """Creates a 6-second 720p MP4 with 2s tone + 2s silence + 2s tone."""
    cmd = [
        "ffmpeg",
        "-y",
        "-v", "error",
        "-f", "lavfi", "-i", "testsrc=duration=6:size=1280x720:rate=30",
        "-f", "lavfi", "-i", "sine=frequency=440:duration=2",
        "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono:d=2",
        "-f", "lavfi", "-i", "sine=frequency=660:duration=2",
        "-filter_complex", "[1:a][2:a][3:a]concat=n=3:v=0:a=1[aout]",
        "-map", "0:v", "-map", "[aout]",
        "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-shortest",
        str(path),
    ]
    subprocess.run(cmd, check=True)


def run_smoke_tests() -> None:
    client = TestClient(app)

    # 1. Health check & FFmpeg capability detection
    r = client.get("/api/health")
    assert r.status_code == 200 and r.json()["ffmpeg"] is True, f"Health check failed: {r.text}"
    caps = get_ffmpeg_capabilities()
    print(
        f"[PASS] /api/health (flag={caps['filter_flag']}, subtitle_backend={caps['subtitle_backend']}, bin={caps['ffmpeg_bin']})"
    )

    with tempfile.TemporaryDirectory() as tmp:
        sample = Path(tmp) / "sample.mp4"
        _make_sample_video(sample)

        # 2. Upload
        with sample.open("rb") as fh:
            r = client.post("/api/projects/upload", files={"file": ("sample.mp4", fh, "video/mp4")})
        assert r.status_code == 200, f"Upload failed: {r.text}"
        meta = r.json()
        pid = meta["project_id"]
        assert meta["duration"] >= 5.5
        assert len(meta["waveform"]) == 360
        assert len(meta["thumbnails"]) >= 1
        print(f"[PASS] /api/projects/upload (id={pid}, duration={meta['duration']}s, thumbs={len(meta['thumbnails'])})")

        # 3. Safari & Chrome HTTP 206 byte-range video streaming
        r_safari = client.get(meta["video_url"], headers={"Range": "bytes=0-1"})
        assert r_safari.status_code == 206 and len(r_safari.content) == 2
        r_chrome = client.get(meta["video_url"], headers={"Range": "bytes=0-"})
        assert r_chrome.status_code == 206 and r_chrome.headers.get("content-type") == "video/mp4"
        assert r_chrome.content[4:8] == b"ftyp"
        print("[PASS] /stream HTTP 206 Range streaming (Safari 0-1 & Chrome 0-)")

        # 4. Silence & filler detection
        r = client.post(
            f"/api/projects/{pid}/detect-cuts",
            json={
                "words": [
                    {"id": "w_0", "text": "Hello", "start": 0.2, "end": 0.8, "probability": 0.99, "is_filler": False, "deleted": False},
                    {"id": "w_1", "text": "hmm", "start": 1.0, "end": 1.4, "probability": 0.95, "is_filler": False, "deleted": False},
                    {"id": "w_2", "text": "hein", "start": 4.2, "end": 4.6, "probability": 0.92, "is_filler": False, "deleted": False},
                ],
                "filler_words": ["hmm", "hein"],
                "silence_threshold_db": -35.0,
                "min_silence_duration": 0.5,
                "padding_seconds": 0.14,
            },
        )
        assert r.status_code == 200, f"detect-cuts failed: {r.text}"
        cuts = r.json()
        assert cuts["filler_count"] == 2
        assert cuts["silence_count"] >= 1
        print(f"[PASS] /detect-cuts (fillers={cuts['filler_count']}, silences={cuts['silence_count']})")

        # 5. Split plan
        r = client.post(
            f"/api/projects/{pid}/split-plan",
            json={
                "mode": "parts",
                "num_parts": 2,
                "smart_snap": True,
                "cut_ranges": [{"start": 2.0, "end": 3.8}],
                "words": [],
                "silences": cuts["silences"],
            },
        )
        assert r.status_code == 200, f"split-plan failed: {r.text}"
        assert len(r.json()["parts"]) == 2
        print("[PASS] /split-plan (2 parts)")

        # 6a. Export MP4 — Seamless J/L-cut + Word-level Hormozi subtitle burn-in
        r = client.post(
            f"/api/projects/{pid}/export",
            json={
                "cut_ranges": [
                    {"start": 1.8, "end": 2.5},
                    {"start": 2.6, "end": 3.8},
                ],
                "subtitles": [
                    {
                        "id": "cue_0",
                        "start": 0.2,
                        "end": 1.7,
                        "text": "Seamless Cut Test",
                        "words": [
                            {"id": "w0", "text": "Seamless", "start": 0.2, "end": 0.7, "probability": 0.99, "is_filler": False, "deleted": False},
                            {"id": "w1", "text": "Cut", "start": 0.7, "end": 1.1, "probability": 0.99, "is_filler": False, "deleted": False},
                            {"id": "w2", "text": "Test", "start": 1.1, "end": 1.7, "probability": 0.99, "is_filler": False, "deleted": False},
                        ],
                    },
                ],
                "adjustments": {
                    "cut_style": "seamless",
                    "cut_crossfade_ms": 50,
                    "min_keep_duration": 0.25,
                },
                "burn_subtitles": True,
                "resolution": "720p",
                "output_name": "smoke_seamless",
            },
        )
        assert r.status_code == 200, f"seamless export failed: {r.text}"
        assert r.json()["size_bytes"] > 1000
        print(f"[PASS] /export seamless + subtitles ({r.json()['filename']}, {r.json()['size_bytes']} bytes)")

        # 6b. Export MP4 — Smooth Dissolve (video xfade + audio acrossfade)
        r = client.post(
            f"/api/projects/{pid}/export",
            json={
                "cut_ranges": [{"start": 2.1, "end": 3.8}],
                "subtitles": [
                    {"id": "cue_0", "start": 0.2, "end": 1.8, "text": "Dissolve Cut Test", "words": []},
                ],
                "adjustments": {
                    "cut_style": "dissolve",
                    "cut_crossfade_ms": 80,
                    "min_keep_duration": 0.25,
                },
                "burn_subtitles": True,
                "resolution": "720p",
                "output_name": "smoke_dissolve",
            },
        )
        assert r.status_code == 200, f"dissolve export failed: {r.text}"
        assert r.json()["size_bytes"] > 1000
        print(f"[PASS] /export dissolve + subtitles ({r.json()['filename']}, {r.json()['size_bytes']} bytes)")


if __name__ == "__main__":
    run_smoke_tests()
    print("\nALL SMOKE TESTS PASSED!")
