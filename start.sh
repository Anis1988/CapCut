#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if ! command -v ffmpeg >/dev/null 2>&1; then
  echo "Error: ffmpeg is not installed. Install it first (macOS: brew install ffmpeg)."
  exit 1
fi

echo "==> Setting up Python backend..."
cd "$ROOT_DIR/backend"
if [ ! -d ".venv" ]; then
  python3 -m venv .venv
fi
source .venv/bin/activate
pip install -q -r requirements.txt

echo "==> Setting up Frontend..."
cd "$ROOT_DIR/frontend"
if [ ! -d "node_modules" ]; then
  npm install
fi

cleanup() {
  echo ""
  echo "Shutting down CapCut Studio..."
  kill 0
}
trap cleanup EXIT

echo "==> Starting Backend on http://localhost:8000"
cd "$ROOT_DIR/backend"
"$ROOT_DIR/backend/.venv/bin/uvicorn" main:app --host 0.0.0.0 --port 8000 --reload &

echo "==> Starting Frontend on http://localhost:5173"
cd "$ROOT_DIR/frontend"
npm run dev -- --host &

wait
