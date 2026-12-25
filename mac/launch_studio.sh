#!/usr/bin/env bash
set -euo pipefail

# Ensure Apple Silicon & Intel Homebrew tools are visible when launched from Finder / Dock
export PATH="/opt/homebrew/opt/ffmpeg-full/bin:/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:/usr/local/sbin:$HOME/.local/bin:$HOME/.cargo/bin:/usr/bin:/bin:/usr/sbin:/sbin:${PATH:-}"
export HF_HUB_VERBOSITY="${HF_HUB_VERBOSITY:-error}"

for fdir in "/opt/homebrew/lib/frei0r-1" "/opt/homebrew/opt/frei0r/lib/frei0r-1" "/usr/local/lib/frei0r-1"; do
  if [ -d "$fdir" ]; then
    export FREI0R_PATH="${FREI0R_PATH:-$fdir}"
    break
  fi
done

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
HOST="127.0.0.1"
PORT="${CAPCUT_PORT:-8000}"
URL="http://${HOST}:${PORT}"

CACHE_DIR="$HOME/Library/Caches/CapCutStudio"
LOG_DIR="$HOME/Library/Logs"
mkdir -p "$CACHE_DIR" "$LOG_DIR"
PID_FILE="$CACHE_DIR/server.pid"
LOG_FILE="$LOG_DIR/CapCutStudio.log"

echo "=== Launch requested ($(date)) ===" >>"$LOG_FILE"

notify() {
  osascript -e "display notification \"$1\" with title \"CapCut Studio\"" >/dev/null 2>&1 || true
}

open_app_window() {
  local browsers=(
    "Google Chrome|/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
    "Brave Browser|/Applications/Brave Browser.app/Contents/MacOS/Brave Browser"
    "Microsoft Edge|/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"
    "Chromium|/Applications/Chromium.app/Contents/MacOS/Chromium"
  )
  for entry in "${browsers[@]}"; do
    local app_name="${entry%%|*}"
    local bin_path="${entry#*|}"
    if [ -x "$bin_path" ]; then
      nohup "$bin_path" --app="$URL" </dev/null >/dev/null 2>&1 &
      osascript -e "tell application \"${app_name}\" to activate" </dev/null >/dev/null 2>&1 || true
      return 0
    fi
  done
  open "$URL" </dev/null >/dev/null 2>&1
}

# Build once automatically if production bundle or venv is missing
if [ ! -x "$ROOT_DIR/backend/.venv/bin/uvicorn" ] || [ ! -f "$ROOT_DIR/frontend/dist/index.html" ]; then
  notify "First-time setup in progress (this only happens once)..."
  bash "$ROOT_DIR/mac/update_studio.sh" --no-pull --silent || {
    echo "Initial setup failed. Check ~/Library/Logs/CapCutStudio-update.log." >&2
    exit 1
  }
fi

# Start FastAPI single-server production engine if not already listening
if ! curl -sf "${URL}/api/health" >/dev/null 2>&1; then
  cd "$ROOT_DIR/backend"
  echo "=== Starting CapCut Studio server ($(date)) ===" >>"$LOG_FILE"
  nohup "$ROOT_DIR/backend/.venv/bin/uvicorn" main:app \
    --host "$HOST" \
    --port "$PORT" \
    --workers 1 \
    </dev/null >>"$LOG_FILE" 2>&1 &
  SERVER_PID=$!
  echo "$SERVER_PID" >"$PID_FILE"

  READY=0
  for _ in $(seq 1 120); do
    if curl -sf "${URL}/api/health" >/dev/null 2>&1; then
      READY=1
      break
    fi
    if ! kill -0 "$SERVER_PID" 2>/dev/null; then
      break
    fi
    sleep 0.25
  done

  if [ "$READY" -ne 1 ]; then
    TAIL_ERR="$(tail -n 10 "$LOG_FILE" 2>/dev/null || true)"
    echo "CapCut Studio failed to start. Recent log output:" >&2
    echo "$TAIL_ERR" >&2
    exit 1
  fi
fi

open_app_window
