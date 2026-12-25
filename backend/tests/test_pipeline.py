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
from models import WordToken  # noqa: E402
from services.transcriber import refine_word_timestamps_with_energy  # noqa: E402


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


def _make_sample_music(path: Path) -> None:
    cmd = [
        "ffmpeg",
        "-y",
        "-v", "error",
        "-f", "lavfi", "-i", "sine=frequency=220:duration=4",
        "-c:a", "aac",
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

    # 1. Health & v4.1 capabilities
    r = client.get("/api/health")
    assert r.status_code == 200 and r.json()["ffmpeg"] is True, f"Health check failed: {r.text}"
    h = r.json()
    print(
        f"[PASS] /api/health (h264={h['hardware_encoder']}, hevc={h['hevc_encoder']}, "
        f"tonemap={h['zscale_tonemap']}, ducking={h['sidechain_ducking']}, "
        f"mediapipe={h['mediapipe']}, subs={h['subtitle_backend']})"
    )

    with tempfile.TemporaryDirectory() as tmp:
        sample = Path(tmp) / "sample.mp4"
        bgm = Path(tmp) / "bgm.m4a"
        _make_sample_video(sample)
        _make_sample_music(bgm)

        # 2. Upload video + music
        with sample.open("rb") as fh:
            r = client.post("/api/projects/upload", files={"file": ("sample.mp4", fh, "video/mp4")})
        assert r.status_code == 200, f"Upload failed: {r.text}"
        meta = r.json()
        pid = meta["project_id"]
        with bgm.open("rb") as fh:
            rm = client.post(f"/api/projects/{pid}/music", files={"file": ("bgm.m4a", fh, "audio/mp4")})
        assert rm.status_code == 200, rm.text
        music_filename = rm.json()["music_filename"]
        print(f"[PASS] /api/projects/upload + /music (id={pid}, hdr={meta['is_hdr']})")

        # 3. Waveform-locked word timestamp tightening
        rough_words = [
            WordToken(id="w0", text="Hello", start=0.05, end=2.12),
            WordToken(id="w1", text="World", start=3.92, end=5.95),
        ]
        tight_words, did_refine = refine_word_timestamps_with_energy(sample, rough_words, 6.0)
        assert did_refine is True and len(tight_words) == 2
        print("[PASS] Waveform-locked tight word timestamp alignment")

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
        assert cuts["filler_count"] == 1 and cuts["retake_count"] == 1
        print(f"[PASS] /detect-cuts (vad={cuts['vad_used']}, fillers={cuts['filler_count']}, retakes={cuts['retake_count']})")

        # 5. Smart Auto-Reframe HQ
        r_rf = client.post(
            f"/api/projects/{pid}/smart-reframe",
            json={"aspect_ratio": "9:16", "high_precision": True},
        )
        assert r_rf.status_code == 200 and len(r_rf.json()["keyframes"]) >= 1
        keyframes = r_rf.json()["keyframes"]
        print(f"[PASS] /smart-reframe HQ ({len(keyframes)} keyframes, detector={r_rf.json()['detector_used']})")

        # 6. AI Makeup + Auto-Person Background + Random Sparkles Frame Preview
        sample_fx = {
            "makeup": {
                "enabled": True,
                "preset": "soft_glam",
                "skin_smooth": 0.5,
                "lip_intensity": 0.4,
                "lip_color": "#C94A5A",
                "blush_intensity": 0.3,
                "blush_color": "#E87A86",
                "eye_brighten": 0.3,
            },
            "background": {
                "mode": "bokeh",
                "blur_strength": 0.65,
                "bg_color": "#111827",
                "aura_color": "#22D3EE",
            },
            "particles": {
                "effect": "sparkles",
                "density": 0.5,
                "behind_person": True,
                "seed": 42,
            },
        }
        r_fx = client.post(
            f"/api/projects/{pid}/preview-fx",
            json={"timestamp": 1.0, "video_fx": sample_fx},
        )
        assert r_fx.status_code == 200 and r_fx.json()["preview_url"].endswith(".png"), r_fx.text
        print("[PASS] /preview-fx instant AI Makeup + Bokeh BG + Random Sparkles preview")

        # 7. Clean-Plate + Smart Silhouette Object Removal Preview
        sample_region = {
            "id": "obj_1",
            "label": "Static Clutter",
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
            "track_motion": False,
            "clean_plate": True,
            "temporal_stabilize": True,
            "smart_silhouette": True,
            "anchor_time": 1.0,
            "enabled": True,
        }
        r_prev = client.post(
            f"/api/projects/{pid}/preview-removal",
            json={"timestamp": 1.0, "regions": [sample_region]},
        )
        assert r_prev.status_code == 200 and r_prev.json()["preview_url"].endswith(".png"), r_prev.text
        print("[PASS] /preview-removal with Smart Silhouette Snap")

        # 8. Full v4.1 Mastering Export with AI Makeup + Background FX + Random Sparkles
        target_codec = "hevc_10bit" if h.get("hevc_encoder") else "h264"
        r_job = client.post(
            f"/api/projects/{pid}/jobs/export",
            json={
                "cut_ranges": [{"start": 2.2, "end": 3.7}],
                "subtitles": [
                    {
                        "id": "c0",
                        "start": 0.2,
                        "end": 1.8,
                        "text": "AI FX Master Test",
                        "words": [
                            {"id": "w0", "text": "AI", "start": 0.2, "end": 0.6},
                            {"id": "w1", "text": "FX", "start": 0.6, "end": 1.1},
                            {"id": "w2", "text": "Test", "start": 1.1, "end": 1.8},
                        ],
                    }
                ],
                "subtitle_style": {
                    "enabled": True,
                    "preset": "hormozi",
                    "animate_pop": True,
                },
                "adjustments": {
                    "aspect_ratio": "9:16",
                    "reframe_mode": "smart",
                    "cut_style": "dissolve",
                    "cut_crossfade_ms": 80,
                    "use_hardware_encoding": True,
                    "quality_tier": "master",
                    "video_codec": target_codec,
                    "audio_bitrate": "320k",
                    "high_precision_ai": True,
                    "hdr_mode": "auto_tonemap",
                    "detail_enhance": True,
                    "auto_punch_in": True,
                    "punch_in_scale": 1.06,
                },
                "audio": {
                    "denoise": True,
                    "denoise_mode": "studio",
                    "denoise_strength": 0.75,
                    "vocal_polish": True,
                    "normalize": True,
                    "two_pass_loudnorm": True,
                    "target_lufs": -14.0,
                    "music_filename": music_filename,
                    "music_volume": 0.22,
                    "music_ducking": True,
                },
                "removal_regions": [sample_region],
                "reframe_keyframes": keyframes,
                "video_fx": sample_fx,
                "burn_subtitles": True,
                "resolution": "720p",
                "output_name": "smoke_v41_fx",
            },
        )
        assert r_job.status_code == 200, r_job.text
        res_job = _wait_for_job(client, r_job.json()["job_id"])
        assert res_job["status"] == "completed", f"v4.1 FX export failed: {res_job}"
        assert res_job["result"]["size_bytes"] > 1000
        print(f"[PASS] /jobs/export v4.1 Master + AI Makeup/BG/Sparkles ({res_job['result']['size_bytes']} bytes)")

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
