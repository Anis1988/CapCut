# CapCut Studio (Personal Edition)

A local-first, CapCut-inspired desktop web video editor built for personal use — powered by **React + TypeScript + Tailwind CSS**, **FastAPI**, **FFmpeg**, and **faster-whisper**. No subscriptions, no watermarks, no cloud upload limits, and full support for long HD/4K videos.

## Features

- **Auto-Subtitles & Animated Captions**
  - Local multilingual word-level transcription via `faster-whisper` (English, French, Arabic, and 90+ languages).
  - Live caption & karaoke word-by-word highlight preview directly on the video player.
  - Built-in CapCut-style presets (**Bold Pop / Hormozi**, **Karaoke**, **Classic**, **Minimal**, **Neon**).
  - Full `.srt` / `.vtt` export or direct styled burn-in (`.ass` via FFmpeg).
- **Smart Auto-Cut (Filler Words & Silence Removal)**
  - Automatically detects hesitation & filler words (`hmm`, `hein`, `euh`, `uh`, `um`, `ah`, `er`, `mm`, `ben`, `bah`, `like`, etc.) plus custom words you define.
  - Combines Whisper verbatim word timestamps (`initial_prompt`-guided) with FFmpeg acoustic silence detection (`silencedetect`).
  - Interactive transcript & timeline cut markers: click any word or gap to toggle Cut/Keep, or remove all in one click.
  - Live preview playback skips deleted sections in real time before rendering, and exported subtitles automatically re-time to match the edited video.
- **Smart Video Splitter (e.g., 8 min → Multiple Shorts)**
  - Split long videos by **Target Duration** (30s, 60s, 90s, 120s, custom) or **Number of Parts**.
  - **Sentence & Pause Snapping** avoids cutting mid-word by snapping split points to the nearest natural pause.
  - Optionally apply your filler/silence cuts, 9:16 reframe, color adjustments, and per-clip burned-in subtitles to every split clip.
  - Export individual parts or **Batch Export All as a ZIP**.
- **Core Video Editor Tools**
  - Visual multi-track timeline with audio waveform, playhead scrubbing, blade split (`S`), segment cut/restore, zoom, and Undo/Redo (`Cmd/Ctrl+Z`).
  - Aspect ratio reframing (`16:9`, `9:16`, `1:1`, `4:5`) with **Smart Crop**, **Blurred Background**, or **Letterbox**.
  - Color & filter adjustments (brightness, contrast, saturation, presets), speed control (`0.25x`–`4x`), and fade in/out transitions.
  - Audio enhancement (volume, FFmpeg noise reduction, loudness normalization) + background music mixing.

## Prerequisites

1. **FFmpeg** installed and on your `PATH`:
   - macOS: `brew install ffmpeg`
   - Ubuntu/Debian: `sudo apt install ffmpeg`
   - Windows: `winget install Gyan.FFmpeg`
2. **Python 3.10+**
3. **Node.js 18+**

## Quick Start

### Option 1: One-Command Launch (macOS / Linux)

```bash
chmod +x start.sh
./start.sh
```

Then open **http://localhost:5173** in your browser.

### Option 2: Manual Setup

**1. Start the Backend (FastAPI + FFmpeg + faster-whisper)**
```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate  # Windows: .venv\Scripts\activate
pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```

**2. Start the Frontend (React + Vite)**
```bash
cd frontend
npm install
npm run dev
```

### Option 3: Docker Compose

```bash
docker compose up --build
```

## Keyboard Shortcuts

| Shortcut | Action |
|---|---|
| `Space` | Play / Pause |
| `S` | Split clip at playhead |
| `J` / `L` | Jump back / forward 5 seconds |
| `Cmd/Ctrl + Z` | Undo |
| `Cmd/Ctrl + Shift + Z` | Redo |

## Architecture

```
CapCut/
├── backend/
│   ├── main.py                  # FastAPI routes & media streaming
│   ├── models.py                # Pydantic schemas
│   └── services/
│       ├── media.py             # ffprobe metadata, audio waveform peaks, thumbnails
│       ├── transcriber.py       # faster-whisper word transcription + filler/silence detection
│       ├── subtitle_engine.py   # SRT/VTT/ASS generator + cut-aware timestamp remapping
│       ├── video_processor.py   # FFmpeg render pipeline (cuts, reframe, color, audio, burn-in)
│       └── splitter.py          # Smart duration/part/sentence-aware splitter + ZIP batch export
└── frontend/
    └── src/
        ├── App.tsx              # Editor state, virtual cut-skipping playback, undo/redo
        ├── components/          # TopBar, MediaPanel, VideoPreview, Timeline, Inspector tabs, ExportModal
        ├── api/client.ts        # Backend REST client
        └── types/editor.ts      # TypeScript models
```
