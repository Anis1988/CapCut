from __future__ import annotations

import json
import logging
import mimetypes
import os
import re
import shutil
import subprocess
import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator, Literal, Optional

os.environ.setdefault("HF_HUB_VERBOSITY", "error")
logging.getLogger("huggingface_hub").setLevel(logging.ERROR)
logging.getLogger("huggingface_hub.utils._http").setLevel(logging.ERROR)

from fastapi import Body, FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, PlainTextResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from PIL import Image, ImageOps
from pydantic import BaseModel, Field

from models import (
    DetectCutsRequest,
    DetectCutsResponse,
    ExportRequest,
    ExportSplitsRequest,
    FxPreviewRequest,
    HighlightRequest,
    HighlightResponse,
    ProjectMetadata,
    ProjectStatePayload,
    ProjectSummary,
    RemovalPreviewRequest,
    SmartReframeRequest,
    SmartReframeResponse,
    SplitPlanRequest,
    SplitPlanResponse,
    SubtitleCue,
    SubtitleExportRequest,
    TranscribeRequest,
    TranscribeResponse,
    WordToken,
)
from services.audio_enhancer import HAS_DEEPFILTER, HAS_NOISEREDUCE
from services.before_after import capture_video_frame_png, render_before_after_video
from services.custom_dictionary import (
    MAKEUP_STARTER_TERMS,
    NURSING_STARTER_TERMS,
    apply_dictionary_to_transcript,
    load_dictionary,
    save_dictionary,
)
from services.fx_processor import preview_fx_frame
from services.highlights import find_best_highlights
from services.idle_watchdog import idle_watchdog
from services.job_manager import job_manager
from services.media import (
    ensure_browser_preview,
    extract_waveform,
    generate_thumbnails,
    probe_video,
)
from services.motion_engine import (
    ClipSequenceItem,
    PipOverlayItem,
    ProductTagOverlay,
    SpeedRampSegment,
    VoiceoverTrack,
    WhiteBalanceSettings,
    ZoomCue,
    remap_subtitles_with_pieces,
    resolve_keep_ranges_with_sequence,
    split_keep_ranges_with_ramps,
)
from services.object_remover import HAS_LAMA, HAS_OPENCV, preview_object_removal_frame
from services.smart_reframe import HAS_MEDIAPIPE, analyze_smart_reframe
from services.splitter import compute_split_plan, export_split_parts
from services.stitcher import stitch_video_clips
from services.subtitle_engine import generate_srt, generate_vtt
from services.transcriber import (
    HAS_MLX_WHISPER,
    HAS_PARAKEET_MLX,
    detect_filler_words,
    detect_retakes,
    detect_silences,
    transcribe_video,
)
from services.vad import HAS_SILERO_VAD
from services.video_processor import get_ffmpeg_capabilities, render_video

BASE_DIR = Path(__file__).resolve().parent
STORAGE_DIR = BASE_DIR / "storage"
STORAGE_DIR.mkdir(parents=True, exist_ok=True)
FRONTEND_DIST_DIR = BASE_DIR.parent / "frontend" / "dist"
MOVIES_EXPORT_DIR = Path.home() / "Movies" / "CapCut Studio"
STYLE_PRESETS_FILE = STORAGE_DIR / "style_presets.json"
CUSTOM_DICTIONARY_FILE = STORAGE_DIR / "custom_dictionary.json"

STREAM_CHUNK_MAX_BYTES = 2 * 1024 * 1024

app = FastAPI(title="CapCut Studio API", version="5.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

PASSIVE_IDLE_PATHS = {"/api/health", "/api/system/idle-status", "/api/system/shutdown"}


@app.middleware("http")
async def _track_user_activity(request: Request, call_next):
    if request.url.path not in PASSIVE_IDLE_PATHS:
        idle_watchdog.touch(request.url.path)
    return await call_next(request)


@app.on_event("startup")
def _start_idle_watchdog() -> None:
    if os.environ.get("CAPCUT_DISABLE_WATCHDOG", "").lower() not in ("1", "true", "yes"):
        idle_watchdog.start(job_manager.has_active_jobs)


app.mount("/media", StaticFiles(directory=str(STORAGE_DIR)), name="media")


class StitchedSegmentMeta(BaseModel):
    id: str
    index: int
    label: str
    start: float
    end: float


class ProjectMetadataV2(ProjectMetadata):
    stitched_segments: list[StitchedSegmentMeta] = Field(default_factory=list)


class ShutdownRequest(BaseModel):
    reason: str = "manual"
    close_windows: bool = False
    notify: bool = False


class RevealInFinderRequest(BaseModel):
    path: Optional[str] = None
    project_id: Optional[str] = None
    filename: Optional[str] = None


class StylePresetPayload(BaseModel):
    id: Optional[str] = None
    name: str
    description: str = ""
    category: str = "custom"
    adjustments: dict[str, Any] = {}
    subtitleStyle: dict[str, Any] = {}
    audio: dict[str, Any] = {}
    videoFx: dict[str, Any] = {}
    showSafeZone: bool = False


class DictionaryPayload(BaseModel):
    terms: list[str] = Field(default_factory=list)


class ApplyDictionaryRequest(BaseModel):
    words: list[WordToken] = Field(default_factory=list)
    subtitles: list[SubtitleCue] = Field(default_factory=list)
    terms: Optional[list[str]] = None


class ExportRequestV2(ExportRequest):
    speed_ramps: list[SpeedRampSegment] = Field(default_factory=list)
    zoom_cues: list[ZoomCue] = Field(default_factory=list)
    voiceover_tracks: list[VoiceoverTrack] = Field(default_factory=list)
    white_balance: Optional[WhiteBalanceSettings] = None
    product_tags: list[ProductTagOverlay] = Field(default_factory=list)
    pip_overlays: list[PipOverlayItem] = Field(default_factory=list)
    clip_sequence: list[ClipSequenceItem] = Field(default_factory=list)


class SubtitleExportRequestV2(SubtitleExportRequest):
    speed_ramps: list[SpeedRampSegment] = Field(default_factory=list)
    clip_sequence: list[ClipSequenceItem] = Field(default_factory=list)


class CaptureFrameRequest(BaseModel):
    timestamp: float = Field(default=0.0, ge=0.0)
    slot: Literal["before", "after"] = "before"


class BeforeAfterRenderRequest(BaseModel):
    before_filename: str
    after_filename: str
    mode: Literal["wipe_lr", "wipe_bounce", "split_lr"] = "wipe_lr"
    duration: float = Field(default=4.0, ge=1.5, le=12.0)
    fps: int = Field(default=30, ge=24, le=60)
    aspect_ratio: Literal["9:16", "16:9", "1:1", "4:5"] = "9:16"
    resolution: Literal["720p", "1080p", "4k"] = "1080p"
    before_label: str = "BEFORE"
    after_label: str = "AFTER"
    show_labels: bool = True
    output_name: str = "before_after_reveal"


class VoiceoverTranscribeRequest(BaseModel):
    filename: str
    start_time: float = Field(default=0.0, ge=0.0)
    language: Optional[str] = None
    model_size: str = "large-v3-turbo"
    engine: str = "auto"
    max_words_per_cue: int = 4


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _is_localhost(request: Request) -> bool:
    client_host = request.client.host if request.client else ""
    return client_host in ("127.0.0.1", "::1", "localhost", "testclient")


def _copy_to_movies_folder(src_path: Path, filename: str) -> Optional[Path]:
    try:
        MOVIES_EXPORT_DIR.mkdir(parents=True, exist_ok=True)
        safe_name = Path(filename).name
        dest_path = MOVIES_EXPORT_DIR / safe_name
        shutil.copy2(src_path, dest_path)
        return dest_path
    except OSError:
        return None


def _load_style_presets() -> list[dict[str, Any]]:
    if not STYLE_PRESETS_FILE.exists():
        return []
    try:
        data = json.loads(STYLE_PRESETS_FILE.read_text(encoding="utf-8"))
        return data if isinstance(data, list) else []
    except Exception:
        return []


def _save_style_presets(items: list[dict[str, Any]]) -> None:
    STYLE_PRESETS_FILE.write_text(json.dumps(items, indent=2), encoding="utf-8")


def _has_hf_token() -> bool:
    if os.environ.get("HF_TOKEN") or os.environ.get("HUGGING_FACE_HUB_TOKEN"):
        return True
    hf_home = Path(os.environ.get("HF_HOME", str(Path.home() / ".cache" / "huggingface")))
    token_file = hf_home / "token"
    try:
        return token_file.exists() and bool(token_file.read_text(encoding="utf-8").strip())
    except OSError:
        return False


def _project_dir(project_id: str) -> Path:
    safe_id = Path(project_id).name
    p = STORAGE_DIR / safe_id
    if not p.exists():
        raise HTTPException(status_code=404, detail="Project not found.")
    return p


def _load_meta(project_id: str) -> dict:
    meta_path = _project_dir(project_id) / "meta.json"
    if not meta_path.exists():
        raise HTTPException(status_code=404, detail="Project metadata missing.")
    return json.loads(meta_path.read_text(encoding="utf-8"))


def _dir_size(path: Path) -> int:
    total = 0
    for f in path.rglob("*"):
        if f.is_file():
            try:
                total += f.stat().st_size
            except OSError:
                pass
    return total


def _file_chunk_iterator(path: Path, start: int, length: int, buf_size: int = 65536) -> Iterator[bytes]:
    with path.open("rb") as f:
        f.seek(start)
        remaining = length
        while remaining > 0:
            data = f.read(min(buf_size, remaining))
            if not data:
                break
            remaining -= len(data)
            yield data


def _guess_video_mime(path: Path) -> str:
    ext = path.suffix.lower()
    if ext == ".mp4":
        return "video/mp4"
    if ext == ".webm":
        return "video/webm"
    if ext == ".mov":
        return "video/quicktime"
    guessed, _ = mimetypes.guess_type(str(path))
    return guessed or "video/mp4"


def _probe_audio_duration(audio_path: Path) -> float:
    try:
        res = subprocess.run(
            [
                "ffprobe",
                "-v", "error",
                "-show_entries", "format=duration",
                "-of", "default=noprint_wrappers=1:nokey=1",
                str(audio_path),
            ],
            capture_output=True,
            text=True,
            timeout=10,
        )
        return max(0.1, float(res.stdout.strip() or 0.0))
    except Exception:
        return 0.0


def _normalize_stitched_segments(segments: Optional[list[dict]], actual_duration: float) -> list[dict]:
    if not segments:
        return []
    dur = max(0.1, round(float(actual_duration), 3))
    out: list[dict] = []
    for idx, seg in enumerate(segments):
        s = round(max(0.0, min(dur, float(seg.get("start", 0.0)))), 3)
        e = round(max(s + 0.02, min(dur, float(seg.get("end", dur)))), 3)
        if idx == len(segments) - 1:
            e = dur
        out.append(
            {
                "id": str(seg.get("id") or f"stitch_clip_{idx + 1}"),
                "index": int(seg.get("index") or (idx + 1)),
                "label": str(seg.get("label") or f"Clip {idx + 1}"),
                "start": s,
                "end": e,
            }
        )
    return out


def _build_project_meta(
    project_id: str,
    proj_dir: Path,
    video_path: Path,
    display_name: str,
    stitched_segments: Optional[list[dict]] = None,
) -> dict:
    info = probe_video(video_path)
    preview_filename, preview_transcoded, preview_note = ensure_browser_preview(video_path, proj_dir, info)
    waveform = extract_waveform(video_path, num_bars=360) if info["has_audio"] else [0.05] * 360
    thumb_files = generate_thumbnails(video_path, proj_dir / "thumbs", info["duration"], count=12)
    thumbnails = [f"/media/{project_id}/thumbs/{name}" for name in thumb_files]
    norm_segments = _normalize_stitched_segments(stitched_segments, info["duration"])
    now = _utc_now()
    meta = {
        "project_id": project_id,
        "filename": display_name,
        "video_filename": video_path.name,
        "preview_filename": preview_filename,
        "video_url": f"/api/projects/{project_id}/stream",
        "duration": info["duration"],
        "width": info["width"],
        "height": info["height"],
        "fps": info["fps"],
        "has_audio": info["has_audio"],
        "size_bytes": info["size_bytes"],
        "waveform": waveform,
        "thumbnails": thumbnails,
        "stitched_segments": norm_segments,
        "video_codec": info.get("video_codec", ""),
        "audio_codec": info.get("audio_codec", ""),
        "pix_fmt": info.get("pix_fmt", ""),
        "color_transfer": info.get("color_transfer", ""),
        "color_primaries": info.get("color_primaries", ""),
        "color_space": info.get("color_space", ""),
        "is_hdr": bool(info.get("is_hdr", False)),
        "preview_transcoded": preview_transcoded,
        "preview_note": preview_note,
        "created_at": now,
        "updated_at": now,
    }
    (proj_dir / "meta.json").write_text(json.dumps(meta), encoding="utf-8")
    return meta


@app.get("/api/health")
def health() -> dict:
    caps = get_ffmpeg_capabilities()
    return {
        "status": "ok",
        "ffmpeg": shutil.which("ffmpeg") is not None,
        "hardware_encoder": caps["hardware_encoder"],
        "hevc_encoder": caps["hevc_encoder"],
        "prores_encoder": caps["prores_encoder"],
        "videotoolbox_qscale": caps["videotoolbox_qscale"],
        "subtitle_backend": caps["subtitle_backend"],
        "zscale_tonemap": bool(caps.get("has_zscale") and caps.get("has_tonemap")),
        "sidechain_ducking": bool(caps.get("has_sidechaincompress")),
        "frei0r_available": bool(caps.get("has_frei0r")),
        "mlx_whisper": HAS_MLX_WHISPER,
        "parakeet_mlx": HAS_PARAKEET_MLX,
        "silero_vad": HAS_SILERO_VAD,
        "opencv": HAS_OPENCV,
        "lama_inpainting": HAS_LAMA,
        "mediapipe": HAS_MEDIAPIPE,
        "noisereduce": HAS_NOISEREDUCE,
        "deepfilternet": HAS_DEEPFILTER,
        "hf_authenticated": _has_hf_token(),
        "idle_timeout_seconds": idle_watchdog.timeout_seconds,
    }


@app.post("/api/system/heartbeat")
def system_heartbeat() -> dict:
    idle_watchdog.touch("heartbeat")
    return idle_watchdog.status(job_manager.has_active_jobs())


@app.get("/api/system/idle-status")
def system_idle_status() -> dict:
    return idle_watchdog.status(job_manager.has_active_jobs())


@app.post("/api/system/shutdown")
def shutdown_server(
    request: Request,
    payload: Optional[ShutdownRequest] = Body(default=None),
) -> dict:
    if not _is_localhost(request):
        raise HTTPException(status_code=403, detail="Shutdown is only allowed from localhost.")

    reason = payload.reason if payload else "manual"
    close_windows = bool(payload.close_windows) if payload else False
    notify = bool(payload.notify) if payload else (reason == "idle")

    idle_watchdog.trigger_shutdown(
        reason=reason,
        close_windows=close_windows,
        notify=notify,
        delay_seconds=0.25,
    )
    return {"shutting_down": True, "reason": reason}


@app.post("/api/system/reveal-in-finder")
def reveal_in_finder(req: RevealInFinderRequest, request: Request) -> dict:
    if not _is_localhost(request):
        raise HTTPException(status_code=403, detail="Finder reveal is only allowed from localhost.")

    target: Optional[Path] = None
    if req.project_id and req.filename:
        safe_name = Path(req.filename).name
        movies_candidate = MOVIES_EXPORT_DIR / safe_name
        export_candidate = _project_dir(req.project_id) / "exports" / safe_name
        if movies_candidate.exists():
            target = movies_candidate
        elif export_candidate.exists():
            copied = _copy_to_movies_folder(export_candidate, safe_name)
            target = copied if copied and copied.exists() else export_candidate
        else:
            raise HTTPException(status_code=404, detail="Exported file not found.")
    elif req.path:
        candidate = Path(req.path).expanduser().resolve()
        allowed_roots = (STORAGE_DIR.resolve(), MOVIES_EXPORT_DIR.resolve())
        if not any(candidate == root or root in candidate.parents for root in allowed_roots):
            raise HTTPException(status_code=403, detail="Path is outside allowed export folders.")
        if not candidate.exists():
            MOVIES_EXPORT_DIR.mkdir(parents=True, exist_ok=True)
            target = MOVIES_EXPORT_DIR
        else:
            target = candidate
    else:
        MOVIES_EXPORT_DIR.mkdir(parents=True, exist_ok=True)
        target = MOVIES_EXPORT_DIR

    try:
        if sys.platform == "darwin":
            cmd = ["open", "-R", str(target)] if target.is_file() else ["open", str(target)]
            subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        elif sys.platform.startswith("linux"):
            open_target = target.parent if target.is_file() else target
            subprocess.Popen(["xdg-open", str(open_target)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Could not open Finder: {exc}") from exc

    return {"revealed": True, "path": str(target), "folder": str(MOVIES_EXPORT_DIR)}


@app.get("/api/dictionary")
def get_custom_dictionary() -> dict[str, Any]:
    return {
        "terms": load_dictionary(CUSTOM_DICTIONARY_FILE),
        "makeup_pack": MAKEUP_STARTER_TERMS,
        "nursing_pack": NURSING_STARTER_TERMS,
    }


@app.put("/api/dictionary")
def update_custom_dictionary(payload: DictionaryPayload) -> dict[str, Any]:
    saved = save_dictionary(CUSTOM_DICTIONARY_FILE, payload.terms)
    return {"terms": saved, "count": len(saved)}


@app.post("/api/dictionary/apply")
def apply_custom_dictionary(req: ApplyDictionaryRequest) -> dict[str, Any]:
    terms = req.terms if req.terms is not None else load_dictionary(CUSTOM_DICTIONARY_FILE)
    words, subs, count = apply_dictionary_to_transcript(req.words, req.subtitles, terms)
    return {
        "words": [w.model_dump() if hasattr(w, "model_dump") else w for w in words],
        "subtitles": [s.model_dump() if hasattr(s, "model_dump") else s for s in subs],
        "corrections": count,
    }


@app.get("/api/style-presets")
def list_style_presets() -> list[dict[str, Any]]:
    return _load_style_presets()


@app.post("/api/style-presets")
def save_style_preset(payload: StylePresetPayload) -> dict[str, Any]:
    clean_name = payload.name.strip()
    if not clean_name:
        raise HTTPException(status_code=400, detail="Preset name cannot be empty.")

    presets = _load_style_presets()
    preset_id = payload.id or f"custom_{uuid.uuid4().hex[:8]}"
    record = {
        "id": preset_id,
        "name": clean_name,
        "description": payload.description.strip(),
        "category": payload.category if payload.category in ("makeup", "nursing", "custom") else "custom",
        "builtIn": False,
        "adjustments": payload.adjustments,
        "subtitleStyle": payload.subtitleStyle,
        "audio": payload.audio,
        "videoFx": payload.videoFx,
        "showSafeZone": bool(payload.showSafeZone),
        "updated_at": _utc_now(),
    }
    presets = [p for p in presets if p.get("id") != preset_id]
    presets.insert(0, record)
    _save_style_presets(presets)
    return record


@app.delete("/api/style-presets/{preset_id}")
def delete_style_preset(preset_id: str) -> dict[str, Any]:
    presets = _load_style_presets()
    next_presets = [p for p in presets if p.get("id") != preset_id]
    _save_style_presets(next_presets)
    return {"deleted": True, "id": preset_id}


@app.post("/api/projects/{project_id}/save-to-movies/{filename}")
def save_export_to_movies(project_id: str, filename: str) -> dict[str, str]:
    safe_name = Path(filename).name
    src_path = _project_dir(project_id) / "exports" / safe_name
    if not src_path.exists():
        raise HTTPException(status_code=404, detail="Export file not found.")
    dest = _copy_to_movies_folder(src_path, safe_name)
    if dest is None:
        raise HTTPException(status_code=500, detail="Could not write to ~/Movies/CapCut Studio.")
    return {"saved_path": str(dest), "folder": str(MOVIES_EXPORT_DIR)}


@app.post("/api/projects/{project_id}/pip-image")
def upload_pip_image(
    project_id: str,
    file: UploadFile = File(...),
) -> dict[str, Any]:
    proj_dir = _project_dir(project_id)
    pip_id = f"pip_{uuid.uuid4().hex[:8]}"
    ext = Path(file.filename or "image.png").suffix.lower() or ".png"
    raw_path = proj_dir / f"{pip_id}_raw{ext}"
    out_filename = f"{pip_id}.png"
    out_path = proj_dir / out_filename

    with raw_path.open("wb") as buffer:
        shutil.copyfileobj(file.file, buffer)

    try:
        with Image.open(raw_path) as raw:
            oriented = ImageOps.exif_transpose(raw).convert("RGBA")
            w, h = oriented.size
            oriented.save(out_path, format="PNG")
    except Exception as exc:
        out_path.unlink(missing_ok=True)
        raise HTTPException(status_code=400, detail=f"Invalid image file: {exc}") from exc
    finally:
        raw_path.unlink(missing_ok=True)

    return {
        "id": pip_id,
        "filename": out_filename,
        "original_name": file.filename or out_filename,
        "url": f"/media/{project_id}/{out_filename}",
        "width": w,
        "height": h,
    }


@app.post("/api/projects/{project_id}/voiceover")
def upload_voiceover_recording(
    project_id: str,
    file: UploadFile = File(...),
    start_time: float = Form(0.0),
    label: str = Form("Voiceover"),
) -> dict[str, Any]:
    proj_dir = _project_dir(project_id)
    vo_id = f"vo_{uuid.uuid4().hex[:8]}"
    ext = Path(file.filename or "recording.webm").suffix.lower() or ".webm"
    raw_path = proj_dir / f"{vo_id}_raw{ext}"
    wav_filename = f"{vo_id}.wav"
    wav_path = proj_dir / wav_filename

    with raw_path.open("wb") as buffer:
        shutil.copyfileobj(file.file, buffer)

    ffmpeg_bin = get_ffmpeg_capabilities()["ffmpeg_bin"]
    try:
        res = subprocess.run(
            [
                ffmpeg_bin,
                "-y",
                "-v", "error",
                "-i", str(raw_path),
                "-vn",
                "-ac", "2",
                "-ar", "48000",
                "-c:a", "pcm_s16le",
                str(wav_path),
            ],
            capture_output=True,
            text=True,
            timeout=60,
        )
        if res.returncode != 0 or not wav_path.exists():
            raise RuntimeError(res.stderr.strip() or "Could not convert voiceover audio.")
    except Exception as exc:
        wav_path.unlink(missing_ok=True)
        raise HTTPException(status_code=400, detail=f"Voiceover processing failed: {exc}") from exc
    finally:
        raw_path.unlink(missing_ok=True)

    dur = round(_probe_audio_duration(wav_path), 2)
    return {
        "id": vo_id,
        "label": label.strip() or "Voiceover",
        "filename": wav_filename,
        "url": f"/media/{project_id}/{wav_filename}",
        "start_time": round(max(0.0, float(start_time)), 2),
        "duration": dur,
        "volume": 1.0,
        "mute_original": False,
        "enabled": True,
    }


@app.post("/api/projects/{project_id}/voiceover/transcribe")
def transcribe_voiceover_track(project_id: str, req: VoiceoverTranscribeRequest) -> dict[str, Any]:
    proj_dir = _project_dir(project_id)
    wav_path = proj_dir / Path(req.filename).name
    if not wav_path.exists():
        raise HTTPException(status_code=404, detail="Voiceover file not found.")

    dur = max(0.5, _probe_audio_duration(wav_path))
    try:
        result = transcribe_video(
            video_path=wav_path,
            duration=dur,
            language=req.language,
            model_size=req.model_size,
            engine=req.engine,
            vad_mode="db",
            tight_timestamps=True,
            filler_words=[],
            silence_threshold_db=-40.0,
            min_silence_duration=0.8,
            padding_seconds=0.1,
            max_words_per_cue=req.max_words_per_cue,
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Voiceover transcription failed: {exc}") from exc

    dict_terms = load_dictionary(CUSTOM_DICTIONARY_FILE)
    if dict_terms:
        _, fixed_subs, _ = apply_dictionary_to_transcript(
            result.get("words", []), result.get("subtitles", []), dict_terms
        )
        result["subtitles"] = fixed_subs

    offset = max(0.0, float(req.start_time))
    shifted_cues = []
    for cue in result.get("subtitles", []):
        c_dict = cue.model_dump() if hasattr(cue, "model_dump") else dict(cue)
        c_dict["start"] = round(float(c_dict["start"]) + offset, 3)
        c_dict["end"] = round(float(c_dict["end"]) + offset, 3)
        shifted_words = []
        for w in c_dict.get("words", []):
            w_dict = w.model_dump() if hasattr(w, "model_dump") else dict(w)
            w_dict["start"] = round(float(w_dict["start"]) + offset, 3)
            w_dict["end"] = round(float(w_dict["end"]) + offset, 3)
            shifted_words.append(w_dict)
        c_dict["words"] = shifted_words
        shifted_cues.append(c_dict)

    return {
        "language": result.get("language", "en"),
        "engine_used": result.get("engine_used", "whisper"),
        "subtitles": shifted_cues,
    }


@app.post("/api/projects/{project_id}/capture-frame")
def capture_project_frame(project_id: str, req: CaptureFrameRequest) -> dict[str, Any]:
    meta = _load_meta(project_id)
    proj_dir = _project_dir(project_id)
    video_path = proj_dir / (meta.get("preview_filename") or meta["video_filename"])
    if not video_path.exists():
        video_path = proj_dir / meta["video_filename"]
    if not video_path.exists():
        raise HTTPException(status_code=404, detail="Video file not found.")

    filename = f"ba_{req.slot}_{uuid.uuid4().hex[:6]}.png"
    out_png = proj_dir / filename
    try:
        dims = capture_video_frame_png(video_path, req.timestamp, out_png)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc

    return {
        "filename": filename,
        "url": f"/media/{project_id}/{filename}",
        "width": dims["width"],
        "height": dims["height"],
        "timestamp": round(req.timestamp, 2),
    }


@app.post("/api/before-after/upload")
def upload_before_after_image(
    file: UploadFile = File(...),
    slot: str = Form("before"),
    project_id: Optional[str] = Form(None),
) -> dict[str, Any]:
    safe_slot = "after" if slot == "after" else "before"
    if project_id:
        target_dir = _project_dir(project_id)
        media_prefix = f"/media/{Path(project_id).name}"
    else:
        target_dir = STORAGE_DIR / "_before_after"
        target_dir.mkdir(parents=True, exist_ok=True)
        media_prefix = "/media/_before_after"

    ext = Path(file.filename or "photo.png").suffix.lower() or ".png"
    filename = f"ba_{safe_slot}_{uuid.uuid4().hex[:6]}{ext}"
    out_path = target_dir / filename
    with out_path.open("wb") as buffer:
        shutil.copyfileobj(file.file, buffer)

    return {
        "filename": filename,
        "url": f"{media_prefix}/{filename}",
    }


@app.post("/api/before-after/jobs/render")
def start_before_after_job(
    req: BeforeAfterRenderRequest,
    project_id: Optional[str] = None,
) -> dict[str, str]:
    if project_id:
        base_dir = _project_dir(project_id)
        pid_key = Path(project_id).name
    else:
        base_dir = STORAGE_DIR / "_before_after"
        base_dir.mkdir(parents=True, exist_ok=True)
        pid_key = "_before_after"

    before_path = base_dir / Path(req.before_filename).name
    after_path = base_dir / Path(req.after_filename).name
    if not before_path.exists():
        alt = STORAGE_DIR / "_before_after" / Path(req.before_filename).name
        if alt.exists():
            before_path = alt
    if not after_path.exists():
        alt = STORAGE_DIR / "_before_after" / Path(req.after_filename).name
        if alt.exists():
            after_path = alt

    if not before_path.exists() or not after_path.exists():
        raise HTTPException(status_code=404, detail="Before or After image not found.")

    out_dir = base_dir / "exports"
    out_dir.mkdir(parents=True, exist_ok=True)
    safe_name = "".join(c if c.isalnum() or c in ("-", "_") else "_" for c in req.output_name).strip("_")
    filename = f"{safe_name or 'before_after_reveal'}.mp4"
    out_path = out_dir / filename

    def _run(job_id: str) -> dict[str, Any]:
        render_before_after_video(
            before_path=before_path,
            after_path=after_path,
            output_video=out_path,
            mode=req.mode,
            duration=req.duration,
            fps=req.fps,
            aspect_ratio=req.aspect_ratio,
            resolution=req.resolution,
            before_label=req.before_label,
            after_label=req.after_label,
            show_labels=req.show_labels,
            job_id=job_id,
        )
        saved_movies_path = _copy_to_movies_folder(out_path, filename)
        return {
            "filename": filename,
            "download_url": f"/media/{pid_key}/exports/{filename}",
            "preview_url": f"/media/{pid_key}/exports/{filename}?v={uuid.uuid4().hex[:6]}",
            "size_bytes": out_path.stat().st_size,
            "saved_path": str(saved_movies_path) if saved_movies_path else None,
        }

    rec = job_manager.launch("before-after", "Rendering Before & After reveal", _run)
    return {"job_id": rec.job_id}


@app.get("/api/projects", response_model=list[ProjectSummary])
def list_projects() -> list[ProjectSummary]:
    summaries: list[ProjectSummary] = []
    for child in STORAGE_DIR.iterdir():
        if not child.is_dir() or child.name.startswith("_"):
            continue
        meta_path = child / "meta.json"
        if not meta_path.exists():
            continue
        try:
            meta = json.loads(meta_path.read_text(encoding="utf-8"))
        except Exception:
            continue
        state_path = child / "state.json"
        thumbs = meta.get("thumbnails") or []
        updated = meta.get("updated_at") or meta.get("created_at")
        if state_path.exists():
            try:
                st_mtime = datetime.fromtimestamp(state_path.stat().st_mtime, tz=timezone.utc).isoformat()
                if not updated or st_mtime > updated:
                    updated = st_mtime
            except OSError:
                pass
        summaries.append(
            ProjectSummary(
                project_id=meta["project_id"],
                filename=meta.get("filename", "video.mp4"),
                duration=float(meta.get("duration", 0.0)),
                width=int(meta.get("width", 1920)),
                height=int(meta.get("height", 1080)),
                thumbnail=thumbs[0] if thumbs else None,
                disk_bytes=_dir_size(child),
                has_saved_state=state_path.exists(),
                updated_at=updated,
            )
        )

    summaries.sort(key=lambda s: s.updated_at or "", reverse=True)
    return summaries


@app.get("/api/projects/{project_id}")
def get_project_with_state(project_id: str) -> dict:
    meta = _load_meta(project_id)
    if not str(meta.get("video_url", "")).startswith("/api/projects/"):
        meta["video_url"] = f"/api/projects/{project_id}/stream"
    state_path = _project_dir(project_id) / "state.json"
    saved_state = None
    if state_path.exists():
        try:
            saved_state = json.loads(state_path.read_text(encoding="utf-8"))
        except Exception:
            saved_state = None
    return {"meta": ProjectMetadataV2(**meta).model_dump(), "state": saved_state}


@app.put("/api/projects/{project_id}/state")
def save_project_state(project_id: str, payload: ProjectStatePayload) -> dict:
    proj_dir = _project_dir(project_id)
    now = _utc_now()
    (proj_dir / "state.json").write_text(json.dumps(payload.state), encoding="utf-8")

    meta_path = proj_dir / "meta.json"
    if meta_path.exists():
        try:
            meta = json.loads(meta_path.read_text(encoding="utf-8"))
            meta["updated_at"] = now
            meta_path.write_text(json.dumps(meta), encoding="utf-8")
        except Exception:
            pass
    return {"saved": True, "updated_at": now}


@app.delete("/api/projects/{project_id}")
def delete_project(project_id: str) -> dict:
    proj_dir = _project_dir(project_id)
    shutil.rmtree(proj_dir, ignore_errors=True)
    return {"deleted": True, "project_id": project_id}


@app.post("/api/projects/{project_id}/cleanup-exports")
def cleanup_project_exports(project_id: str) -> dict:
    proj_dir = _project_dir(project_id)
    exports_dir = proj_dir / "exports"
    freed = 0
    if exports_dir.exists():
        freed = _dir_size(exports_dir)
        shutil.rmtree(exports_dir, ignore_errors=True)
    return {"freed_bytes": freed}


@app.post("/api/projects/upload", response_model=ProjectMetadata)
def upload_project_video(file: UploadFile = File(...)) -> ProjectMetadata:
    project_id = uuid.uuid4().hex[:12]
    proj_dir = STORAGE_DIR / project_id
    proj_dir.mkdir(parents=True, exist_ok=True)

    ext = Path(file.filename or "video.mp4").suffix.lower() or ".mp4"
    video_filename = f"source{ext}"
    video_path = proj_dir / video_filename

    with video_path.open("wb") as buffer:
        shutil.copyfileobj(file.file, buffer)

    try:
        meta = _build_project_meta(project_id, proj_dir, video_path, file.filename or video_filename)
    except Exception as exc:
        shutil.rmtree(proj_dir, ignore_errors=True)
        raise HTTPException(status_code=400, detail=f"Invalid video file: {exc}") from exc

    return ProjectMetadata(**meta)


@app.post("/api/projects/jobs/stitch")
def start_stitch_project_job(
    files: list[UploadFile] = File(...),
    transition: str = Form("fade"),
    transition_duration: float = Form(0.5),
    orientation: str = Form("auto"),
    resolution: str = Form("source"),
    project_name: str = Form("Stitched_Video"),
    clip_duration: float = Form(0.0),
    trim_focus: str = Form("smart"),
    mute_clips: bool = Form(False),
) -> dict:
    if len(files) < 2:
        raise HTTPException(status_code=400, detail="Please select at least 2 video clips to stitch.")

    project_id = uuid.uuid4().hex[:12]
    proj_dir = STORAGE_DIR / project_id
    clips_dir = proj_dir / "_clips"
    clips_dir.mkdir(parents=True, exist_ok=True)

    clip_paths: list[Path] = []
    clip_labels: list[str] = []
    try:
        for idx, up in enumerate(files):
            orig_name = up.filename or f"clip_{idx + 1}.mp4"
            ext = Path(orig_name).suffix.lower() or ".mp4"
            clip_path = clips_dir / f"clip_{idx:03d}{ext}"
            with clip_path.open("wb") as buffer:
                shutil.copyfileobj(up.file, buffer)
            clip_paths.append(clip_path)
            clip_labels.append(orig_name)
    except Exception as exc:
        shutil.rmtree(proj_dir, ignore_errors=True)
        raise HTTPException(status_code=400, detail=f"Failed to save clips: {exc}") from exc

    safe_title = "".join(c if c.isalnum() or c in ("-", "_", " ") else "_" for c in project_name).strip()
    display_name = f"{safe_title or 'Stitched_Video'}.mp4"
    stitched_path = proj_dir / "source.mp4"
    fixed_dur = float(clip_duration) if clip_duration and float(clip_duration) > 0.05 else None
    safe_focus = trim_focus if trim_focus in ("smart", "middle", "start", "end") else "smart"

    def _run(job_id: str) -> dict:
        try:
            stitch_res = stitch_video_clips(
                clip_paths=clip_paths,
                output_video=stitched_path,
                transition=transition,
                transition_duration=transition_duration,
                orientation=orientation,
                resolution=resolution,
                clip_duration=fixed_dur,
                trim_focus=safe_focus,
                mute_clips=bool(mute_clips),
                clip_labels=clip_labels,
                job_id=job_id,
            )
            job_manager.update(
                job_id,
                progress=88.0,
                stage="Building browser preview & waveform",
                message="Finalizing stitched timeline...",
            )
            meta = _build_project_meta(
                project_id,
                proj_dir,
                stitched_path,
                display_name,
                stitched_segments=stitch_res.get("segments"),
            )
            # Pre-seed saved state so each stitched clip is selectable/editable right away & on reload
            norm_segs = meta.get("stitched_segments") or []
            if norm_segs:
                initial_manual = [
                    {
                        "id": seg["id"],
                        "start": seg["start"],
                        "end": seg["end"],
                        "deleted": False,
                        "label": seg["label"],
                    }
                    for seg in norm_segs
                ]
                (proj_dir / "state.json").write_text(
                    json.dumps({"manualSegments": initial_manual}),
                    encoding="utf-8",
                )
            return ProjectMetadataV2(**meta).model_dump()
        except Exception:
            shutil.rmtree(proj_dir, ignore_errors=True)
            raise
        finally:
            shutil.rmtree(clips_dir, ignore_errors=True)

    stage_title = (
        f"Creating {len(clip_paths)}×{fixed_dur:.1f}s montage"
        if fixed_dur is not None
        else f"Stitching {len(clip_paths)} clips"
    )
    rec = job_manager.launch("stitch", stage_title, _run)
    return {"job_id": rec.job_id}


@app.api_route("/api/projects/{project_id}/stream", methods=["GET", "HEAD"])
def stream_project_video(project_id: str, request: Request) -> Response:
    meta = _load_meta(project_id)
    proj_dir = _project_dir(project_id)
    preview_name = meta.get("preview_filename") or meta["video_filename"]
    file_path = proj_dir / preview_name
    if not file_path.exists():
        file_path = proj_dir / meta["video_filename"]
    if not file_path.exists():
        raise HTTPException(status_code=404, detail="Video file not found.")

    file_size = file_path.stat().st_size
    content_type = _guess_video_mime(file_path)
    range_header = request.headers.get("range")

    base_headers = {
        "Accept-Ranges": "bytes",
        "Cache-Control": "no-store",
    }

    if request.method == "HEAD":
        return Response(
            status_code=200,
            headers={**base_headers, "Content-Length": str(file_size), "Content-Type": content_type},
        )

    if not range_header:
        return FileResponse(path=file_path, media_type=content_type, headers=base_headers)

    match = re.match(r"bytes=(\d*)-(\d*)", range_header.strip())
    if not match:
        raise HTTPException(status_code=416, detail="Invalid Range header.")

    start_str, end_str = match.groups()
    if start_str == "" and end_str == "":
        raise HTTPException(status_code=416, detail="Empty Range header.")

    if start_str == "":
        suffix = int(end_str)
        start = max(0, file_size - suffix)
        end = file_size - 1
    else:
        start = int(start_str)
        if end_str:
            end = min(int(end_str), file_size - 1)
        else:
            end = min(start + STREAM_CHUNK_MAX_BYTES - 1, file_size - 1)

    if start >= file_size or start > end:
        return Response(
            status_code=416,
            headers={"Content-Range": f"bytes */{file_size}"},
        )

    chunk_len = end - start + 1
    headers = {
        **base_headers,
        "Content-Range": f"bytes {start}-{end}/{file_size}",
        "Content-Length": str(chunk_len),
    }
    return StreamingResponse(
        _file_chunk_iterator(file_path, start, chunk_len),
        status_code=206,
        media_type=content_type,
        headers=headers,
    )


@app.post("/api/projects/{project_id}/rebuild-preview", response_model=ProjectMetadataV2)
def rebuild_project_preview(project_id: str) -> ProjectMetadataV2:
    meta = _load_meta(project_id)
    proj_dir = _project_dir(project_id)
    video_path = proj_dir / meta["video_filename"]
    if not video_path.exists():
        raise HTTPException(status_code=404, detail="Original source video not found.")

    info = probe_video(video_path)
    preview_filename, preview_transcoded, preview_note = ensure_browser_preview(
        video_path, proj_dir, info, force_transcode=True
    )
    meta["preview_filename"] = preview_filename
    meta["preview_transcoded"] = preview_transcoded
    meta["preview_note"] = preview_note
    meta["is_hdr"] = bool(info.get("is_hdr", False))
    meta["color_transfer"] = info.get("color_transfer", "")
    meta["color_primaries"] = info.get("color_primaries", "")
    meta["video_url"] = f"/api/projects/{project_id}/stream?v={uuid.uuid4().hex[:6]}"
    meta["updated_at"] = _utc_now()
    (proj_dir / "meta.json").write_text(json.dumps(meta), encoding="utf-8")
    return ProjectMetadataV2(**meta)


@app.post("/api/projects/{project_id}/music")
def upload_background_music(project_id: str, file: UploadFile = File(...)) -> dict:
    proj_dir = _project_dir(project_id)
    ext = Path(file.filename or "music.mp3").suffix.lower() or ".mp3"
    music_filename = f"bgm{ext}"
    music_path = proj_dir / music_filename

    with music_path.open("wb") as buffer:
        shutil.copyfileobj(file.file, buffer)

    return {
        "music_filename": music_filename,
        "original_name": file.filename or music_filename,
        "music_url": f"/media/{project_id}/{music_filename}",
    }


@app.get("/api/jobs/{job_id}")
def get_job_status(job_id: str) -> dict:
    rec = job_manager.get(job_id)
    if not rec:
        raise HTTPException(status_code=404, detail="Job not found.")
    return rec.to_public_dict()


@app.get("/api/jobs/{job_id}/stream")
def stream_job_progress(job_id: str) -> StreamingResponse:
    if not job_manager.get(job_id):
        raise HTTPException(status_code=404, detail="Job not found.")
    return StreamingResponse(
        job_manager.sse_events(job_id),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@app.post("/api/jobs/{job_id}/cancel")
def cancel_job(job_id: str) -> dict:
    ok = job_manager.cancel(job_id)
    if not ok:
        raise HTTPException(status_code=404, detail="Job not found.")
    return {"cancelled": True, "job_id": job_id}


@app.post("/api/projects/{project_id}/jobs/transcribe")
def start_transcribe_job(project_id: str, req: TranscribeRequest) -> dict:
    meta = _load_meta(project_id)
    video_path = _project_dir(project_id) / meta["video_filename"]

    def _run(job_id: str) -> dict:
        res = transcribe_video(
            video_path=video_path,
            duration=meta["duration"],
            language=req.language,
            model_size=req.model_size,
            engine=req.engine,
            vad_mode=req.vad_mode,
            tight_timestamps=req.tight_timestamps,
            filler_words=req.filler_words,
            silence_threshold_db=req.silence_threshold_db,
            min_silence_duration=req.min_silence_duration,
            padding_seconds=req.padding_seconds,
            max_words_per_cue=req.max_words_per_cue,
            job_id=job_id,
        )
        dict_terms = load_dictionary(CUSTOM_DICTIONARY_FILE)
        if dict_terms:
            fixed_words, fixed_subs, _ = apply_dictionary_to_transcript(
                res["words"], res["subtitles"], dict_terms
            )
            res["words"] = fixed_words
            res["subtitles"] = fixed_subs
        return TranscribeResponse(**res).model_dump()

    rec = job_manager.launch("transcribe", "Preparing transcription", _run)
    return {"job_id": rec.job_id}


@app.post("/api/projects/{project_id}/jobs/export")
def start_export_job(project_id: str, req: ExportRequestV2) -> dict:
    meta = _load_meta(project_id)
    proj_dir = _project_dir(project_id)
    out_dir = proj_dir / "exports"
    out_dir.mkdir(parents=True, exist_ok=True)

    safe_name = "".join(c if c.isalnum() or c in ("-", "_") else "_" for c in req.output_name).strip("_")
    ext = ".mov" if req.adjustments.video_codec == "prores" else ".mp4"
    filename = f"{safe_name or 'edited_video'}{ext}"
    out_path = out_dir / filename
    music_path = (proj_dir / req.audio.music_filename) if req.audio.music_filename else None

    def _run(job_id: str) -> dict:
        render_video(
            input_video=proj_dir / meta["video_filename"],
            output_video=out_path,
            duration=meta["duration"],
            src_width=meta["width"],
            src_height=meta["height"],
            has_audio=meta["has_audio"],
            cut_ranges=req.cut_ranges,
            subtitles=req.subtitles,
            subtitle_style=req.subtitle_style,
            adjustments=req.adjustments,
            audio=req.audio,
            resolution=req.resolution,
            burn_subtitles=req.burn_subtitles,
            music_path=music_path,
            src_fps=meta.get("fps", 30.0),
            removal_regions=req.removal_regions,
            reframe_keyframes=req.reframe_keyframes,
            video_fx=req.video_fx,
            speed_ramps=req.speed_ramps,
            zoom_cues=req.zoom_cues,
            voiceover_tracks=req.voiceover_tracks,
            white_balance=req.white_balance,
            product_tags=req.product_tags,
            pip_overlays=req.pip_overlays,
            clip_sequence=req.clip_sequence,
            project_dir=proj_dir,
            job_id=job_id,
        )
        saved_movies_path = _copy_to_movies_folder(out_path, filename)
        return {
            "filename": filename,
            "download_url": f"/api/projects/{project_id}/download/{filename}",
            "preview_url": f"/media/{project_id}/exports/{filename}",
            "size_bytes": out_path.stat().st_size,
            "saved_path": str(saved_movies_path) if saved_movies_path else None,
        }

    rec = job_manager.launch("export", "Preparing FFmpeg render", _run)
    return {"job_id": rec.job_id}


@app.post("/api/projects/{project_id}/jobs/export-splits")
def start_export_splits_job(project_id: str, req: ExportSplitsRequest) -> dict:
    meta = _load_meta(project_id)
    proj_dir = _project_dir(project_id)
    out_dir = proj_dir / "exports"
    music_path = (proj_dir / req.audio.music_filename) if req.audio.music_filename else None

    def _run(job_id: str) -> dict:
        return export_split_parts(
            input_video=proj_dir / meta["video_filename"],
            out_dir=out_dir,
            project_id=project_id,
            duration=meta["duration"],
            src_width=meta["width"],
            src_height=meta["height"],
            has_audio=meta["has_audio"],
            parts=req.parts,
            apply_edits=req.apply_edits,
            cut_ranges=req.cut_ranges,
            subtitles=req.subtitles,
            subtitle_style=req.subtitle_style,
            adjustments=req.adjustments,
            audio=req.audio,
            resolution=req.resolution,
            burn_subtitles=req.burn_subtitles,
            music_path=music_path,
            src_fps=meta.get("fps", 30.0),
            removal_regions=req.removal_regions,
            reframe_keyframes=req.reframe_keyframes,
            video_fx=req.video_fx,
            parallel_workers=req.parallel_workers,
            job_id=job_id,
        )

    rec = job_manager.launch("export-splits", "Starting parallel batch export", _run)
    return {"job_id": rec.job_id}


@app.post("/api/projects/{project_id}/highlights", response_model=HighlightResponse)
def api_find_highlights(project_id: str, req: HighlightRequest) -> HighlightResponse:
    meta = _load_meta(project_id)
    clips = find_best_highlights(
        duration=meta["duration"],
        waveform=meta.get("waveform") or [],
        words=req.words,
        silences=req.silences,
        target_duration=req.target_duration,
        min_duration=req.min_duration,
        max_duration=req.max_duration,
        max_clips=req.max_clips,
    )
    return HighlightResponse(highlights=clips)


@app.post("/api/projects/{project_id}/smart-reframe", response_model=SmartReframeResponse)
def api_smart_reframe(project_id: str, req: SmartReframeRequest) -> SmartReframeResponse:
    meta = _load_meta(project_id)
    proj_dir = _project_dir(project_id)
    video_path = proj_dir / (meta.get("preview_filename") or meta["video_filename"])
    if not video_path.exists():
        video_path = proj_dir / meta["video_filename"]

    keyframes, detector_used, face_hits = analyze_smart_reframe(
        video_path=video_path,
        duration=meta["duration"],
        src_width=meta["width"],
        src_height=meta["height"],
        sample_interval=req.sample_interval,
        high_precision=req.high_precision,
    )
    return SmartReframeResponse(
        keyframes=keyframes,
        detector_used=detector_used,
        face_hits=face_hits,
    )


@app.post("/api/projects/{project_id}/preview-removal")
def api_preview_removal(project_id: str, req: RemovalPreviewRequest) -> dict:
    meta = _load_meta(project_id)
    proj_dir = _project_dir(project_id)
    video_path = proj_dir / (meta.get("preview_filename") or meta["video_filename"])
    if not video_path.exists():
        video_path = proj_dir / meta["video_filename"]

    out_name = f"removal_preview_{uuid.uuid4().hex[:6]}.png"
    out_png = proj_dir / out_name
    for old in proj_dir.glob("removal_preview_*.png"):
        old.unlink(missing_ok=True)

    try:
        preview_object_removal_frame(video_path, req.timestamp, req.regions, out_png)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc

    return {"preview_url": f"/media/{project_id}/{out_name}"}


@app.post("/api/projects/{project_id}/preview-fx")
def api_preview_fx(project_id: str, req: FxPreviewRequest) -> dict:
    meta = _load_meta(project_id)
    proj_dir = _project_dir(project_id)
    video_path = proj_dir / (meta.get("preview_filename") or meta["video_filename"])
    if not video_path.exists():
        video_path = proj_dir / meta["video_filename"]

    out_name = f"fx_preview_{uuid.uuid4().hex[:6]}.png"
    out_png = proj_dir / out_name
    for old in proj_dir.glob("fx_preview_*.png"):
        old.unlink(missing_ok=True)

    try:
        preview_fx_frame(video_path, req.timestamp, req.video_fx, out_png)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc

    return {"preview_url": f"/media/{project_id}/{out_name}"}


@app.post("/api/projects/{project_id}/transcribe", response_model=TranscribeResponse)
def api_transcribe(project_id: str, req: TranscribeRequest) -> TranscribeResponse:
    meta = _load_meta(project_id)
    video_path = _project_dir(project_id) / meta["video_filename"]

    try:
        result = transcribe_video(
            video_path=video_path,
            duration=meta["duration"],
            language=req.language,
            model_size=req.model_size,
            engine=req.engine,
            vad_mode=req.vad_mode,
            tight_timestamps=req.tight_timestamps,
            filler_words=req.filler_words,
            silence_threshold_db=req.silence_threshold_db,
            min_silence_duration=req.min_silence_duration,
            padding_seconds=req.padding_seconds,
            max_words_per_cue=req.max_words_per_cue,
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Transcription failed: {exc}") from exc

    dict_terms = load_dictionary(CUSTOM_DICTIONARY_FILE)
    if dict_terms:
        fixed_words, fixed_subs, _ = apply_dictionary_to_transcript(
            result["words"], result["subtitles"], dict_terms
        )
        result["words"] = fixed_words
        result["subtitles"] = fixed_subs

    return TranscribeResponse(**result)


@app.post("/api/projects/{project_id}/detect-cuts", response_model=DetectCutsResponse)
def api_detect_cuts(project_id: str, req: DetectCutsRequest) -> DetectCutsResponse:
    meta = _load_meta(project_id)
    video_path = _project_dir(project_id) / meta["video_filename"]

    updated_words = detect_filler_words(req.words, req.filler_words)
    updated_words, retakes = detect_retakes(updated_words)
    silences, vad_used = detect_silences(
        video_path=video_path,
        duration=meta["duration"],
        vad_mode=req.vad_mode,
        threshold_db=req.silence_threshold_db,
        min_silence_duration=req.min_silence_duration,
        padding_seconds=req.padding_seconds,
        words=updated_words,
    )
    filler_time = sum(max(0.0, w.end - w.start) for w in updated_words if w.is_filler)
    retake_time = sum(max(0.0, r.end - r.start) for r in retakes)
    silence_time = sum(max(0.0, s.cut_end - s.cut_start) for s in silences)

    return DetectCutsResponse(
        words=updated_words,
        silences=silences,
        retakes=retakes,
        vad_used=vad_used,
        filler_count=sum(1 for w in updated_words if w.is_filler),
        silence_count=len(silences),
        retake_count=len(retakes),
        estimated_time_saved=round(filler_time + retake_time + silence_time, 2),
    )


@app.post("/api/projects/{project_id}/split-plan", response_model=SplitPlanResponse)
def api_split_plan(project_id: str, req: SplitPlanRequest) -> SplitPlanResponse:
    meta = _load_meta(project_id)
    parts, total_eff = compute_split_plan(
        duration=meta["duration"],
        mode=req.mode,
        target_duration=req.target_duration,
        num_parts=req.num_parts,
        smart_snap=req.smart_snap,
        snap_window=req.snap_window,
        cut_ranges=req.cut_ranges,
        words=req.words,
        silences=req.silences,
    )
    return SplitPlanResponse(parts=parts, total_effective_duration=total_eff)


@app.post("/api/projects/{project_id}/export-subtitles")
def api_export_subtitles(project_id: str, req: SubtitleExportRequestV2) -> PlainTextResponse:
    meta = _load_meta(project_id)
    keeps = resolve_keep_ranges_with_sequence(
        0.0,
        meta["duration"],
        req.cut_ranges,
        clip_sequence=req.clip_sequence,
    )
    pieces = split_keep_ranges_with_ramps(keeps, req.speed_ramps, global_speed=req.speed)
    remapped = remap_subtitles_with_pieces(req.subtitles, pieces)
    content = generate_srt(remapped) if req.format == "srt" else generate_vtt(remapped)
    media_type = "application/x-subrip" if req.format == "srt" else "text/vtt"
    return PlainTextResponse(
        content=content,
        media_type=media_type,
        headers={"Content-Disposition": f'attachment; filename="subtitles.{req.format}"'},
    )


@app.post("/api/projects/{project_id}/export")
def api_export_video(project_id: str, req: ExportRequestV2) -> dict:
    meta = _load_meta(project_id)
    proj_dir = _project_dir(project_id)
    out_dir = proj_dir / "exports"
    out_dir.mkdir(parents=True, exist_ok=True)

    safe_name = "".join(c if c.isalnum() or c in ("-", "_") else "_" for c in req.output_name).strip("_")
    ext = ".mov" if req.adjustments.video_codec == "prores" else ".mp4"
    filename = f"{safe_name or 'edited_video'}{ext}"
    out_path = out_dir / filename
    music_path = (proj_dir / req.audio.music_filename) if req.audio.music_filename else None

    try:
        render_video(
            input_video=proj_dir / meta["video_filename"],
            output_video=out_path,
            duration=meta["duration"],
            src_width=meta["width"],
            src_height=meta["height"],
            has_audio=meta["has_audio"],
            cut_ranges=req.cut_ranges,
            subtitles=req.subtitles,
            subtitle_style=req.subtitle_style,
            adjustments=req.adjustments,
            audio=req.audio,
            resolution=req.resolution,
            burn_subtitles=req.burn_subtitles,
            music_path=music_path,
            src_fps=meta.get("fps", 30.0),
            removal_regions=req.removal_regions,
            reframe_keyframes=req.reframe_keyframes,
            video_fx=req.video_fx,
            speed_ramps=req.speed_ramps,
            zoom_cues=req.zoom_cues,
            voiceover_tracks=req.voiceover_tracks,
            white_balance=req.white_balance,
            product_tags=req.product_tags,
            pip_overlays=req.pip_overlays,
            clip_sequence=req.clip_sequence,
            project_dir=proj_dir,
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc

    saved_movies_path = _copy_to_movies_folder(out_path, filename)
    return {
        "filename": filename,
        "download_url": f"/api/projects/{project_id}/download/{filename}",
        "preview_url": f"/media/{project_id}/exports/{filename}",
        "size_bytes": out_path.stat().st_size,
        "saved_path": str(saved_movies_path) if saved_movies_path else None,
    }


@app.post("/api/projects/{project_id}/export-splits")
def api_export_splits(project_id: str, req: ExportSplitsRequest) -> dict:
    meta = _load_meta(project_id)
    proj_dir = _project_dir(project_id)
    out_dir = proj_dir / "exports"
    music_path = (proj_dir / req.audio.music_filename) if req.audio.music_filename else None

    try:
        return export_split_parts(
            input_video=proj_dir / meta["video_filename"],
            out_dir=out_dir,
            project_id=project_id,
            duration=meta["duration"],
            src_width=meta["width"],
            src_height=meta["height"],
            has_audio=meta["has_audio"],
            parts=req.parts,
            apply_edits=req.apply_edits,
            cut_ranges=req.cut_ranges,
            subtitles=req.subtitles,
            subtitle_style=req.subtitle_style,
            adjustments=req.adjustments,
            audio=req.audio,
            resolution=req.resolution,
            burn_subtitles=req.burn_subtitles,
            music_path=music_path,
            src_fps=meta.get("fps", 30.0),
            removal_regions=req.removal_regions,
            reframe_keyframes=req.reframe_keyframes,
            video_fx=req.video_fx,
            parallel_workers=req.parallel_workers,
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/projects/{project_id}/download/{filename}")
def api_download_export(project_id: str, filename: str) -> FileResponse:
    safe_name = Path(filename).name
    file_path = _project_dir(project_id) / "exports" / safe_name
    if not file_path.exists():
        raise HTTPException(status_code=404, detail="Export file not found.")
    return FileResponse(path=file_path, filename=safe_name)


@app.get("/", include_in_schema=False)
@app.get("/{full_path:path}", include_in_schema=False)
def serve_frontend_spa(full_path: str = "") -> Response:
    """Serves the pre-built production frontend (frontend/dist) for fast single-server Mac app launches."""
    clean = full_path.lstrip("/")
    if clean == "api" or clean.startswith("api/") or clean == "media" or clean.startswith("media/"):
        raise HTTPException(status_code=404, detail="Not found.")

    dist_root = FRONTEND_DIST_DIR.resolve()
    if not dist_root.exists():
        return PlainTextResponse(
            "CapCut Studio production bundle not built yet. Run ./install_mac_app.sh or ./start.sh.",
            status_code=503,
        )

    if clean:
        candidate = (dist_root / clean).resolve()
        if candidate.is_file() and dist_root in candidate.parents:
            headers = (
                {"Cache-Control": "public, max-age=31536000, immutable"}
                if clean.startswith("assets/")
                else {"Cache-Control": "no-cache"}
            )
            return FileResponse(path=candidate, headers=headers)

    index_file = dist_root / "index.html"
    if not index_file.exists():
        return PlainTextResponse(
            "CapCut Studio index.html missing. Run ./install_mac_app.sh to rebuild the app bundle.",
            status_code=503,
        )
    return FileResponse(path=index_file, headers={"Cache-Control": "no-cache"})
