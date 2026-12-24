#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if ! command -v ffmpeg >/dev/null 2>&1; then
  echo "Error: ffmpeg is not installed. Install it first (macOS: brew install ffmpeg)."
  exit 1
fi

# Prefer Python 3.12 / 3.11 / 3.13 because faster-whisper's native dependencies
# (onnxruntime, ctranslate2, av) may not have prebuilt wheels for Python 3.14+.
PYTHON_BIN=""
for candidate in python3.12 python3.11 python3.13 python3.10 python3; do
  if command -v "$candidate" >/dev/null 2>&1; then
    PYTHON_BIN="$candidate"
    break
  fi
done

if [ -z "$PYTHON_BIN" ]; then
  echo "Error: Python 3.10–3.13 is required. Install it with: brew install python@3.12"
  exit 1
fi

PY_VER="$("$PYTHON_BIN" -c 'import sys; print(f"{sys.version_info.major}.{sys.version_info.minor}")')"
echo "==> Setting up Python backend (using $PYTHON_BIN / Python $PY_VER)..."

cd "$ROOT_DIR/backend"

# Recreate .venv if it was created with a different Python version
if [ -d ".venv" ]; then
  VENV_VER="$("$ROOT_DIR/backend/.venv/bin/python" -c 'import sys; print(f"{sys.version_info.major}.{sys.version_info.minor}")' 2>/dev/null || echo "")"
  if [ "$VENV_VER" != "$PY_VER" ]; then
    echo "==> Recreating .venv for Python $PY_VER (was $VENV_VER)..."
    rm -rf .venv
  fi
fi

if [ ! -d ".venv" ]; then
  "$PYTHON_BIN" -m venv .venv
fi

source .venv/bin/activate
python -m pip install --upgrade pip >/dev/null 2>&1 || true

if ! pip install -r requirements.txt; then
  echo ""
  echo "Error: Failed to install Python dependencies with Python $PY_VER."
  echo "faster-whisper requires prebuilt wheels (Python 3.11–3.13 recommended)."
  echo "Fix on macOS: brew install python@3.12 && rm -rf backend/.venv && ./start.sh"
  exit 1
fi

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
