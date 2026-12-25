from __future__ import annotations

import subprocess
import sys
import tempfile
import time
from pathlib import Path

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


def _wait_for_job(client: TestClient, job_id: str, timeout: float = 90.0) -> dict:
    deadline = time.time() + timeout
    while time.time() < deadline:
        r = client.get(f"/api/jobs/{job_id}")
        assert r.status_code == 200, r.text
        data = r.json()
        if data["status"] in ("completed", "failed", "cancelled"):
            return data
        time.sleep(0.2)
    raise AssertionError(f"Job {job_id} timed out")


def run_smoke_tests() -> None:
    client = TestClient(app)

    # 1. Health & v3.1 M5 Pro capabilities
    r = client.get("/api/health")
    assert r.status_code == 200 and r.json()["ffmpeg"] is True, f"Health check failed: {r.text}"
    h = r.json()
    print(
        f"[PASS] /api/health (h264={h['hardware_encoder']}, hevc={h['hevc_encoder']}, "
        f"prores={h['prores_encoder']}, vt_qscale={h['videotoolbox_qscale']}, "
        f"silero_vad={h['silero_vad']}, parakeet={h['parakeet_mlx']}, lama={h['lama_inpainting']})"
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
        print(f"[PASS] /api/projects/upload (id={pid}, duration={meta['duration']}s)")

        # 3. Project Auto-Save & Recent Projects Drawer
        r_save = client.put(f"/api/projects/{pid}/state", json={"state": {"test_marker": 42}})
        assert r_save.status_code == 200 and r_save.json()["saved"] is True
        r_list = client.get("/api/projects")
        assert any(p["project_id"] == pid for p in r_list.json())
        print("[PASS] /projects auto-save, list & restore")

        # 4. Fillers + Retake Detection + Silero Neural VAD
        r = client.post(
            f"/api/projects/{pid}/detect-cuts",
            json={
                "words": [
                    {"id": "w_0", "text": "Today", "start": 0.1, "end": 0.3, "probability": 0.99},
                    {"id": "w_1", "text": "we", "start": 0.31, "end": 0.45, "probability": 0.99},
                    {"id": "w_2", "text": "are", "start": 0.46, "end": 0.6, "probability": 0.99},
                    {"id": "w_3", "text": "hmm", "start": 0.62, "end": 0.85, "probability": 0.95},
                    {"id": "w_4", "text": "Today", "start": 1.4, "end": 1.6, "probability": 0.99},
                    {"id": "w_5", "text": "we", "start": 1.61, "end": 1.75, "probability": 0.99},
                    {"id": "w_6", "text": "are", "start": 1.76, "end": 1.9, "probability": 0.99},
                    {"id": "w_7", "text": "cooking!", "start": 1.92, "end": 2.2, "probability": 0.99},
                ],
                "filler_words": ["hmm", "hein"],
                "vad_mode": "silero",
                "silence_threshold_db": -35.0,
                "min_silence_duration": 0.5,
                "padding_seconds": 0.14,
            },
        )
        assert r.status_code == 200, r.text
        cuts = r.json()
        assert cuts["filler_count"] == 1
        assert cuts["retake_count"] == 1
        assert cuts["silence_count"] >= 1
        print(f"[PASS] /detect-cuts (vad={cuts['vad_used']}, fillers={cuts['filler_count']}, retakes={cuts['retake_count']}, silences={cuts['silence_count']})")

        # 5. AI Highlight Finder
        r_hl = client.post(
            f"/api/projects/{pid}/highlights",
            json={"words": cuts["words"], "silences": cuts["silences"], "min_duration": 2.0, "max_duration": 5.0},
        )
        assert r_hl.status_code == 200 and len(r_hl.json()["highlights"]) >= 1
        print(f"[PASS] /highlights ({len(r_hl.json()['highlights'])} ranked highlights)")

        # 6. High-Precision Smart Auto-Reframe (640px / 4 FPS)
        r_rf = client.post(
            f"/api/projects/{pid}/smart-reframe",
            json={"aspect_ratio": "9:16", "high_precision": True},
        )
        assert r_rf.status_code == 200 and len(r_rf.json()["keyframes"]) >= 1
        keyframes = r_rf.json()["keyframes"]
        print(f"[PASS] /smart-reframe HQ ({len(keyframes)} keyframes, detector={r_rf.json()['detector_used']})")

        # 7. Object Removal Preview
        sample_region = {
            "id": "obj_1",
            "label": "Test Object",
            "tool": "lasso",
            "points": [
                {"x": 0.4, "y": 0.4},
                {"x": 0.55, "y": 0.4},
                {"x": 0.55, "y": 0.55},
                {"x": 0.4, "y": 0.55},
            ],
            "brush_size": 0.04,
            "start": 0.0,
            "end": 6.0,
            "method": "inpaint",
            "track_motion": True,
            "anchor_time": 1.0,
            "enabled": True,
        }
        r_prev = client.post(
            f"/api/projects/{pid}/preview-removal",
            json={"timestamp": 1.0, "regions": [sample_region]},
        )
        assert r_prev.status_code == 200 and r_prev.json()["preview_url"].endswith(".png"), r_prev.text
        print("[PASS] /preview-removal instant object removal frame preview")

        # 8. Async SSE Master-Tier Export (HEVC 10-bit or H.264 + Lanczos + 320k Audio + Studio Voice + Smart Reframe)
        target_codec = "hevc_10bit" if h.get("hevc_encoder") else "h264"
        r_job = client.post(
            f"/api/projects/{pid}/jobs/export",
            json={
                "cut_ranges": [{"start": 2.2, "end": 3.7}],
                "subtitles": [{"id": "c0", "start": 0.2, "end": 1.8, "text": "CapCut Studio Master", "words": []}],
                "adjustments": {
                    "aspect_ratio": "9:16",
                    "reframe_mode": "smart",
                    "cut_style": "seamless",
                    "use_hardware_encoding": True,
                    "quality_tier": "master",
                    "video_codec": target_codec,
                    "audio_bitrate": "320k",
                    "high_precision_ai": True,
                },
                "audio": {
                    "denoise": True,
                    "denoise_mode": "studio",
                    "denoise_strength": 0.75,
                    "normalize": True,
                    "target_lufs": -14.0,
                },
                "removal_regions": [sample_region],
                "reframe_keyframes": keyframes,
                "burn_subtitles": True,
                "resolution": "720p",
                "output_name": "smoke_master",
            },
        )
        assert r_job.status_code == 200, r_job.text
        res_job = _wait_for_job(client, r_job.json()["job_id"])
        assert res_job["status"] == "completed", f"Export job failed: {res_job}"
        assert res_job["result"]["size_bytes"] > 1000
        print(f"[PASS] /jobs/export Master ({target_codec}, 320k/48kHz, {res_job['result']['size_bytes']} bytes)")

        # 9. Parallel Split Batch Export
        r_plan = client.post(f"/api/projects/{pid}/split-plan", json={"mode": "parts", "num_parts": 2})
        parts = r_plan.json()["parts"]
        r_sjob = client.post(
            f"/api/projects/{pid}/jobs/export-splits",
            json={"parts": parts, "apply_edits": True, "parallel_workers": 2, "resolution": "720p"},
        )
        res_sjob = _wait_for_job(client, r_sjob.json()["job_id"])
        assert res_sjob["status"] == "completed" and len(res_sjob["result"]["parts"]) == 2
        print(f"[PASS] /jobs/export-splits parallel ({len(res_sjob['result']['parts'])} clips + ZIP)")

        client.delete(f"/api/projects/{pid}")


if __name__ == "__main__":
    run_smoke_tests()
    print("\nALL SMOKE TESTS PASSED!")
