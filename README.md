# CapCut Studio v2.0 (Personal Edition)

A local-first, GPU-accelerated CapCut-style desktop web video editor built for personal use — powered by **React + TypeScript + Tailwind CSS**, **FastAPI**, **FFmpeg (Apple Silicon VideoToolbox / CPU)**, **Whisper (`mlx-whisper` GPU / `faster-whisper`)**, and **OpenCV**. No subscriptions, no watermarks, and no cloud upload limits.

## Features

- **Magic Object Eraser (Circle / Brush to Remove)**
  - Pause on any frame, click **Start Drawing on Video**, and **circle around (Lasso)**, **highlight brush**, or **box select** any unwanted object.
  - Supports **Smart Content-Aware Inpainting** (ROI-accelerated OpenCV Telea), **Soft Blur**, or **Fast FFmpeg Delogo**, with per-object start/end time ranges and **instant single-frame erase preview**.
- **Smart Auto-Cut (Fillers, Auto-Retakes & Silences)**
  - Auto-detects filler words (`hmm`, `hein`, `euh`, `uh`, `um`, custom words), **repeated sentences / false starts (Auto-Retakes)**, and silent gaps.
  - **Natural Cut Flow**: zero-drift J/L-cut audio micro-crossfades (`Seamless Audio`), optional `Smooth Blend` video+audio dissolves, speech-safe margins, and micro-sliver absorption.
- **Faster Transcription & Live SSE Progress + Cancel**
  - Automatically uses **`mlx-whisper` (Apple Silicon Metal GPU)** when available, falling back to multi-threaded `faster-whisper`.
  - Real-time SSE progress bars (`%` + FFmpeg encode speed) and instant **Cancel** buttons for transcription, single MP4 export, and batch split exports.
- **Apple Silicon / GPU Hardware Encoding**
  - Auto-probes `h264_videotoolbox` (macOS), `h264_nvenc`, and `h264_qsv` for 5–10× faster exports with automatic CPU `libx264` fallback.
- **AI Highlight / Best-Clip Finder & Parallel Batch Split**
  - Ranks the best viral/self-contained moments from long videos by hook phrases, vocal energy, and speaking pace — load directly into the **Parallel Batch Export** queue (up to 4 concurrent FFmpeg workers + ZIP bundle).
- **Smart Auto-Reframe & Platform Export Presets**
  - Tracks faces and subject motion (`OpenCV`) to generate smooth dynamic crop keyframes when converting `16:9` → `9:16`, `1:1`, or `4:5`.
  - One-click **TikTok, Instagram Reels, YouTube Shorts, YouTube HD/4K, and Square 1:1** presets with `-14 LUFS` loudness normalization and toggleable **Safe-Zone Overlay Guides**.
- **Auto-Subtitles & Burn-in**
  - 5 CapCut presets (**Bold Pop / Hormozi**, **Karaoke**, **Classic Box**, **Minimal**, **Neon Glow**), `.SRT`/`.VTT` export, and automatic burn-in via `libass` or built-in Pillow RGBA PNG overlay (works even on Homebrew default FFmpeg without `libass`).
- **Project Auto-Save & Recent Projects Drawer**
  - Every edit auto-saves locally to `state.json`. Reopen any past project from the **Projects** drawer, clear old exports, or delete projects to reclaim disk space.

## Quick Start

```bash
git pull origin main
chmod +x start.sh test.sh
./test.sh   # Verify TypeScript build + end-to-end FFmpeg/OpenCV/GPU pipeline
./start.sh  # Launch backend (8000) & frontend (5173)
```

Open **http://localhost:5173** in Chrome or Safari.
