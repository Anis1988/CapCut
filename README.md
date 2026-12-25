# CapCut Studio v3.0 (100% Free & Local Edition)

A local-first, GPU-accelerated CapCut-style desktop web video editor powered exclusively by **100% free, open-source, on-device packages** — zero subscriptions, zero API keys, zero cloud uploads, and zero watermarks.

## Free Open-Source AI & Media Stack

| Capability | Open-Source Package(s) |
|---|---|
| **Neural Silence Detection** | `silero-vad-lite` (32ms ONNX neural speech detector, immune to AC/kitchen hum) |
| **Apple Silicon GPU Transcription** | `parakeet-mlx` (NVIDIA Parakeet TDT) + `mlx-whisper` + `faster-whisper` fallback |
| **AI Magic Object Eraser** | `simple-lama-inpainting` (Big-LaMa neural texture reconstruction on MPS/CPU) + OpenCV moving-object tracker |
| **Smart Auto-Reframe** | `mediapipe` (BlazeFace) + multi-angle OpenCV face & motion saliency tracker |
| **Studio Voice Isolation** | `noisereduce` (non-stationary spectral gating) + FFmpeg `loudnorm` |
| **GPU Video Encoding** | FFmpeg `h264_videotoolbox` (Apple Silicon) / `h264_nvenc` / `libx264` fallback |
| **Interactive Waveform & Timeline** | `wavesurfer.js` v7 + `RegionsPlugin` (drag silence cut edges directly on waveform) |
| **Frontend State & Performance** | `zustand` v5 + `zundo` (automatic 50-step Undo/Redo) + `@tanstack/react-virtual` (60 FPS long transcripts) |
| **Fast Python Setup** | `uv` + `backend/pyproject.toml` (auto-falls back to `python3.12 -m venv` + `pip`) |

## Quick Start

Optional free Homebrew speedups on macOS:
```bash
brew install uv           # 10-30x faster Python package installs
brew install ffmpeg-full  # Optional: native libass subtitle rendering (Arabic/RTL + emojis)
```

Then pull, test, and run:
```bash
git pull origin main
chmod +x start.sh test.sh
./test.sh   # Builds frontend & runs 9 end-to-end backend smoke tests
./start.sh  # Installs free AI packages & starts backend (8000) + frontend (5173)
```

> **Tip:** Set `CAPCUT_SKIP_LAMA=1 ./start.sh` if you want to skip downloading PyTorch (~500 MB) and stick with lightweight OpenCV object removal.

Open **http://localhost:5173** in Chrome or Safari.
