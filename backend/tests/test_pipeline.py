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

    # 1. Health check
    r = client.get("/api/health")
    assert r.status_code == 200 and r.json()["ffmpeg"] is True, f"Health check failed: {r.text}"
    print("[PASS] /api/health")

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

        # 3. Media streaming
        r = client.get(meta["video_url"])
        assert r.status_code == 200 and len(r.content) > 1000
        print("[PASS] /media video streaming")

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
                "padding_seconds": 0.08,
            },
        )
        assert r.status_code == 200, f"detect-cuts failed: {r.text}"
        cuts = r.json()
        assert cuts["filler_count"] == 2, f"Expected 2 fillers, got {cuts}"
        assert cuts["silence_count"] >= 1, f"Expected >=1 silence gap, got {cuts}"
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
        parts = r.json()["parts"]
        assert len(parts) == 2
        print(f"[PASS] /split-plan ({len(parts)} parts)")

        # 6. Export MP4 with cut + subtitles
        r = client.post(
            f"/api/projects/{pid}/export",
            json={
                "cut_ranges": [{"start": 2.1, "end": 3.8}],
                "subtitles": [
                    {"id": "cue_0", "start": 0.2, "end": 1.8, "text": "Testing CapCut Studio", "words": []},
                ],
                "burn_subtitles": True,
                "resolution": "720p",
                "output_name": "smoke_test",
            },
        )
        assert r.status_code == 200, f"export failed: {r.text}"
        exp = r.json()
        assert exp["size_bytes"] > 1000
        print(f"[PASS] /export ({exp['filename']}, {exp['size_bytes']} bytes)")


if __name__ == "__main__":
    run_smoke_tests()
    print("\nALL SMOKE TESTS PASSED!")
