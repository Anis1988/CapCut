from __future__ import annotations

import json
import mimetypes
import re
import shutil
import uuid
from pathlib import Path
from typing import Iterator

from fastapi import FastAPI, File, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, PlainTextResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles

from models import (
    DetectCutsRequest,
    DetectCutsResponse,
    ExportRequest,
    ExportSplitsRequest,
    ProjectMetadata,
    SplitPlanRequest,
    SplitPlanResponse,
    SubtitleExportRequest,
    TranscribeRequest,
    TranscribeResponse,
)
from services.media import (
    ensure_browser_preview,
    extract_waveform,
    generate_thumbnails,
    probe_video,
)
from services.splitter import compute_split_plan, export_split_parts
from services.subtitle_engine import compute_keep_ranges, generate_srt, generate_vtt, remap_subtitles
from services.transcriber import detect_filler_words, detect_silences, transcribe_video
from services.video_processor import render_video

BASE_DIR = Path(__file__).resolve().parent
STORAGE_DIR = BASE_DIR / "storage"
STORAGE_DIR.mkdir(parents=True, exist_ok=True)

STREAM_CHUNK_MAX_BYTES = 2 * 1024 * 1024  # 2 MB bounded chunks prevent Vite proxy stalls on Chrome

app = FastAPI(title="CapCut Studio API", version="1.3.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.mount("/media", StaticFiles(directory=str(STORAGE_DIR)), name="media")


def _project_dir(project_id: str) -> Path:
    p = STORAGE_DIR / project_id
    if not p.exists():
        raise HTTPException(status_code=404, detail="Project not found.")
    return p


def _load_meta(project_id: str) -> dict:
    meta_path = _project_dir(project_id) / "meta.json"
    if not meta_path.exists():
        raise HTTPException(status_code=404, detail="Project metadata missing.")
    return json.loads(meta_path.read_text(encoding="utf-8"))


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


@app.get("/api/health")
def health() -> dict:
    return {"status": "ok", "ffmpeg": shutil.which("ffmpeg") is not None}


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
        info = probe_video(video_path)
    except Exception as exc:
        shutil.rmtree(proj_dir, ignore_errors=True)
        raise HTTPException(status_code=400, detail=f"Invalid video file: {exc}") from exc

    preview_filename, preview_transcoded, preview_note = ensure_browser_preview(video_path, proj_dir, info)
    waveform = extract_waveform(video_path, num_bars=360) if info["has_audio"] else [0.05] * 360
    thumb_files = generate_thumbnails(video_path, proj_dir / "thumbs", info["duration"], count=12)
    thumbnails = [f"/media/{project_id}/thumbs/{name}" for name in thumb_files]

    meta = {
        "project_id": project_id,
        "filename": file.filename or video_filename,
        "video_filename": video_filename,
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
        "video_codec": info.get("video_codec", ""),
        "audio_codec": info.get("audio_codec", ""),
        "preview_transcoded": preview_transcoded,
        "preview_note": preview_note,
    }
    (proj_dir / "meta.json").write_text(json.dumps(meta), encoding="utf-8")
    return ProjectMetadata(**meta)


@app.api_route("/api/projects/{project_id}/stream", methods=["GET", "HEAD"])
def stream_project_video(project_id: str, request: Request) -> Response:
    """Explicit HTTP 206 byte-range streamer compatible with both Chrome and Safari."""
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


@app.post("/api/projects/{project_id}/rebuild-preview", response_model=ProjectMetadata)
def rebuild_project_preview(project_id: str) -> ProjectMetadata:
    """Forces a fresh Chrome-safe H.264/AAC preview.mp4 rebuild for an existing project."""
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
    meta["video_url"] = f"/api/projects/{project_id}/stream?v={uuid.uuid4().hex[:6]}"
    (proj_dir / "meta.json").write_text(json.dumps(meta), encoding="utf-8")
    return ProjectMetadata(**meta)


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
            filler_words=req.filler_words,
            silence_threshold_db=req.silence_threshold_db,
            min_silence_duration=req.min_silence_duration,
            padding_seconds=req.padding_seconds,
            max_words_per_cue=req.max_words_per_cue,
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Transcription failed: {exc}") from exc

    return TranscribeResponse(**result)


@app.post("/api/projects/{project_id}/detect-cuts", response_model=DetectCutsResponse)
def api_detect_cuts(project_id: str, req: DetectCutsRequest) -> DetectCutsResponse:
    meta = _load_meta(project_id)
    video_path = _project_dir(project_id) / meta["video_filename"]

    updated_words = detect_filler_words(req.words, req.filler_words)
    silences = detect_silences(
        video_path=video_path,
        duration=meta["duration"],
        threshold_db=req.silence_threshold_db,
        min_silence_duration=req.min_silence_duration,
        padding_seconds=req.padding_seconds,
        words=updated_words,
    )
    filler_time = sum(max(0.0, w.end - w.start) for w in updated_words if w.is_filler)
    silence_time = sum(max(0.0, s.cut_end - s.cut_start) for s in silences)

    return DetectCutsResponse(
        words=updated_words,
        silences=silences,
        filler_count=sum(1 for w in updated_words if w.is_filler),
        silence_count=len(silences),
        estimated_time_saved=round(filler_time + silence_time, 2),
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
def api_export_subtitles(project_id: str, req: SubtitleExportRequest) -> PlainTextResponse:
    meta = _load_meta(project_id)
    keeps = compute_keep_ranges(0.0, meta["duration"], req.cut_ranges)
    remapped = remap_subtitles(req.subtitles, keeps, speed=req.speed)
    content = generate_srt(remapped) if req.format == "srt" else generate_vtt(remapped)
    media_type = "application/x-subrip" if req.format == "srt" else "text/vtt"
    return PlainTextResponse(
        content=content,
        media_type=media_type,
        headers={"Content-Disposition": f'attachment; filename="subtitles.{req.format}"'},
    )


@app.post("/api/projects/{project_id}/export")
def api_export_video(project_id: str, req: ExportRequest) -> dict:
    meta = _load_meta(project_id)
    proj_dir = _project_dir(project_id)
    out_dir = proj_dir / "exports"
    out_dir.mkdir(parents=True, exist_ok=True)

    safe_name = "".join(c if c.isalnum() or c in ("-", "_") else "_" for c in req.output_name).strip("_")
    filename = f"{safe_name or 'edited_video'}.mp4"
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
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc

    return {
        "filename": filename,
        "download_url": f"/api/projects/{project_id}/download/{filename}",
        "preview_url": f"/media/{project_id}/exports/{filename}",
        "size_bytes": out_path.stat().st_size,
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
