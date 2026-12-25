#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if ! command -v ffmpeg >/dev/null 2>&1; then
  echo "Error: ffmpeg is not installed. Install it first (macOS: brew install ffmpeg)."
  exit 1
fi

# Quiet non-fatal Hugging Face Hub unauthenticated download warnings unless overridden
export HF_HUB_VERBOSITY="${HF_HUB_VERBOSITY:-error}"

# Wire Homebrew frei0r plugin path if installed (zero extra downloads)
for fdir in "/opt/homebrew/lib/frei0r-1" "/opt/homebrew/opt/frei0r/lib/frei0r-1" "/usr/local/lib/frei0r-1"; do
  if [ -d "$fdir" ]; then
    export FREI0R_PATH="${FREI0R_PATH:-$fdir}"
    break
  fi
done

cd "$ROOT_DIR/backend"

# Prefer uv for 10-30x faster dependency installs if installed; otherwise use python3.12-3.13 + pip
if command -v uv >/dev/null 2>&1; then
  echo "==> Setting up Python backend with uv (fast resolver)..."
  if [ ! -d ".venv" ]; then
    uv venv --python 3.12 .venv 2>/dev/null || uv venv .venv
  fi
  source .venv/bin/activate
  uv pip install -r requirements.txt
else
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

  if [ -d ".venv" ]; then
    VENV_VER="$("$ROOT_DIR/backend/.venv/bin/python" -c 'import sys; print(f"{sys.version_info.major}.{sys.version_info.minor}")' 2>/dev/null || echo "")"
    if [ "$VENV_VER" != "$PY_VER" ]; then
      rm -rf .venv
    fi
  fi

  if [ ! -d ".venv" ]; then
    "$PYTHON_BIN" -m venv .venv
  fi

  source .venv/bin/activate
  python -m pip install --upgrade pip >/dev/null 2>&1 || true
  pip install -r requirements.txt
fi

echo "==> Setting up Frontend..."
cd "$ROOT_DIR/frontend"
npm install --no-audit --no-fund

cleanup() {
  echo ""
  echo "Shutting down CapCut Studio..."
  kill 0
}
trap cleanup EXIT

echo "==> Starting Backend on http://localhost:8000"
cd "$ROOT_DIR/backend"
"$ROOT_DIR/backend/.venv/bin/uvicorn" main:app --host 0.0.0.0 --port 8000 --reload --reload-exclude "storage/*" &

echo "==> Waiting for backend health check..."
BACKEND_OK=0
for i in $(seq 1 15); do
  if curl -sf http://127.0.0.1:8000/api/health >/dev/null 2>&1; then
    BACKEND_OK=1
    break
  fi
  sleep 1
done

if [ "$BACKEND_OK" -ne 1 ]; then
  echo "Error: Backend did not respond on http://127.0.0.1:8000/api/health. Check logs above."
  exit 1
fi

echo "==> Backend healthy! Starting Frontend on http://localhost:5173"
cd "$ROOT_DIR/frontend"
npm run dev -- --host &

wait
