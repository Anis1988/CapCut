#!/usr/bin/env bash
set -euo pipefail

export PATH="/opt/homebrew/opt/ffmpeg-full/bin:/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:/usr/local/sbin:$HOME/.local/bin:$HOME/.cargo/bin:/usr/bin:/bin:/usr/sbin:/sbin:${PATH:-}"
export HF_HUB_VERBOSITY="${HF_HUB_VERBOSITY:-error}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
PORT="${CAPCUT_PORT:-8000}"
URL="http://127.0.0.1:${PORT}"

CACHE_DIR="$HOME/Library/Caches/CapCutStudio"
LOG_DIR="$HOME/Library/Logs"
mkdir -p "$CACHE_DIR" "$LOG_DIR"
LOG_FILE="$LOG_DIR/CapCutStudio-update.log"
REQ_HASH_FILE="$CACHE_DIR/requirements.sha256"
PKG_HASH_FILE="$CACHE_DIR/package.sha256"
SRC_HASH_FILE="$CACHE_DIR/frontend_src.sha256"

DO_PULL=1
SILENT=0
FORCE_BUILD=0
for arg in "$@"; do
  case "$arg" in
    --no-pull) DO_PULL=0 ;;
    --silent) SILENT=1 ;;
    --force-build) FORCE_BUILD=1 ;;
  esac
done

notify() {
  if [ "$SILENT" -eq 0 ]; then
    osascript -e "display notification \"$1\" with title \"CapCut Studio Updater\"" >/dev/null 2>&1 || true
  fi
}

dialog_info() {
  if [ "$SILENT" -eq 0 ]; then
    osascript -e "display dialog \"$1\" with title \"CapCut Studio\" buttons {\"OK\"} default button \"OK\"" >/dev/null 2>&1 || true
  fi
}

dialog_error() {
  if [ "$SILENT" -eq 0 ]; then
    osascript -e "display alert \"CapCut Studio Update Failed\" message \"$1\" as critical" >/dev/null 2>&1 || true
  else
    echo "Error: $1" >&2
  fi
}

echo "=== CapCut Studio Update ($(date)) ===" >>"$LOG_FILE"

cd "$ROOT_DIR"
PULLED_NEW=0

if [ "$DO_PULL" -eq 1 ]; then
  notify "Checking GitHub for the latest CapCut Studio updates..."
  BEFORE_SHA="$(git rev-parse HEAD 2>/dev/null || echo "")"
  if ! git fetch origin main >>"$LOG_FILE" 2>&1; then
    dialog_error "Could not reach GitHub. Check your internet connection and try again."
    exit 1
  fi
  REMOTE_SHA="$(git rev-parse origin/main 2>/dev/null || echo "")"

  if [ -n "$REMOTE_SHA" ] && [ "$BEFORE_SHA" != "$REMOTE_SHA" ]; then
    notify "Downloading latest update..."
    if ! git pull --ff-only origin main >>"$LOG_FILE" 2>&1; then
      dialog_error "Local changes prevented automatic update. Check ~/Library/Logs/CapCutStudio-update.log."
      exit 1
    fi
    PULLED_NEW=1
  fi
fi

# 1. Sync Python backend dependencies only if venv is missing or requirements.txt changed
cd "$ROOT_DIR/backend"
CUR_REQ_HASH="$(shasum -a 256 requirements.txt | awk '{print $1}')"
OLD_REQ_HASH="$(cat "$REQ_HASH_FILE" 2>/dev/null || echo "")"

if [ ! -x "$ROOT_DIR/backend/.venv/bin/uvicorn" ] || [ "$CUR_REQ_HASH" != "$OLD_REQ_HASH" ]; then
  notify "Updating AI & video engine packages..."
  if command -v uv >/dev/null 2>&1; then
    if [ ! -d ".venv" ]; then
      uv venv --python 3.12 .venv >>"$LOG_FILE" 2>&1 || uv venv .venv >>"$LOG_FILE" 2>&1
    fi
    # shellcheck disable=SC1091
    source .venv/bin/activate
    uv pip install -r requirements.txt >>"$LOG_FILE" 2>&1
  else
    PYTHON_BIN=""
    for candidate in python3.12 python3.11 python3.13 python3.10 python3; do
      if command -v "$candidate" >/dev/null 2>&1; then
        PYTHON_BIN="$candidate"
        break
      fi
    done
    if [ -z "$PYTHON_BIN" ]; then
      dialog_error "Python 3.12 not found. Install it with: brew install python@3.12"
      exit 1
    fi
    if [ ! -d ".venv" ]; then
      "$PYTHON_BIN" -m venv .venv >>"$LOG_FILE" 2>&1
    fi
    # shellcheck disable=SC1091
    source .venv/bin/activate
    pip install -r requirements.txt >>"$LOG_FILE" 2>&1
  fi
  echo "$CUR_REQ_HASH" >"$REQ_HASH_FILE"
fi

# 2. Rebuild production frontend bundle whenever packages changed, source files changed, dist is missing, or forced
cd "$ROOT_DIR/frontend"
CUR_PKG_HASH="$(shasum -a 256 package.json package-lock.json 2>/dev/null | shasum -a 256 | awk '{print $1}')"
OLD_PKG_HASH="$(cat "$PKG_HASH_FILE" 2>/dev/null || echo "")"
CUR_SRC_HASH="$(find src index.html package.json vite.config.ts -type f 2>/dev/null | LC_ALL=C sort | xargs shasum -a 256 | shasum -a 256 | awk '{print $1}')"
OLD_SRC_HASH="$(cat "$SRC_HASH_FILE" 2>/dev/null || echo "")"
NEED_FRONTEND_BUILD=0

if [ ! -d "node_modules" ] || [ "$CUR_PKG_HASH" != "$OLD_PKG_HASH" ]; then
  notify "Installing updated UI packages..."
  npm install --no-audit --no-fund >>"$LOG_FILE" 2>&1
  echo "$CUR_PKG_HASH" >"$PKG_HASH_FILE"
  NEED_FRONTEND_BUILD=1
fi

if [ "$FORCE_BUILD" -eq 1 ] || [ ! -f "dist/index.html" ] || [ "$PULLED_NEW" -eq 1 ] || [ "$CUR_SRC_HASH" != "$OLD_SRC_HASH" ]; then
  NEED_FRONTEND_BUILD=1
fi

if [ "$NEED_FRONTEND_BUILD" -eq 1 ]; then
  notify "Building fast production app bundle..."
  rm -rf dist
  if ! npm run build >>"$LOG_FILE" 2>&1; then
    dialog_error "Frontend build failed. Check ~/Library/Logs/CapCutStudio-update.log."
    exit 1
  fi
  echo "$CUR_SRC_HASH" >"$SRC_HASH_FILE"
fi

# 3. If the background server was running and we updated or rebuilt, restart it cleanly
WAS_RUNNING=0
if curl -sf "${URL}/api/health" >/dev/null 2>&1; then
  WAS_RUNNING=1
fi

if [ "$WAS_RUNNING" -eq 1 ] && { [ "$PULLED_NEW" -eq 1 ] || [ "$NEED_FRONTEND_BUILD" -eq 1 ]; }; then
  bash "$ROOT_DIR/mac/stop_studio.sh" --silent
  bash "$ROOT_DIR/mac/launch_studio.sh"
fi

if [ "$PULLED_NEW" -eq 1 ]; then
  LATEST_MSG="$(cd "$ROOT_DIR" && git log -1 --pretty=format:'%s' 2>/dev/null || echo 'Latest version')"
  dialog_info "CapCut Studio is updated to the latest version!\n\nLatest change: ${LATEST_MSG}"
elif [ "$NEED_FRONTEND_BUILD" -eq 1 ] && [ "$DO_PULL" -eq 1 ]; then
  dialog_info "CapCut Studio rebuilt with the latest UI and is ready!"
elif [ "$DO_PULL" -eq 1 ]; then
  dialog_info "CapCut Studio is already up to date!"
fi
