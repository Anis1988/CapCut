#!/usr/bin/env bash
set -euo pipefail

export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:${PATH:-}"

PORT="${CAPCUT_PORT:-8000}"
URL="http://127.0.0.1:${PORT}"
PID_FILE="$HOME/Library/Caches/CapCutStudio/server.pid"
SILENT=0
if [ "${1:-}" = "--silent" ]; then
  SILENT=1
fi

STOPPED=0

# 1. Try graceful localhost shutdown endpoint first
if curl -sf -X POST "${URL}/api/system/shutdown" >/dev/null 2>&1; then
  STOPPED=1
  for _ in $(seq 1 20); do
    if ! curl -sf "${URL}/api/health" >/dev/null 2>&1; then
      break
    fi
    sleep 0.2
  done
fi

# 2. Ensure saved PID is terminated
if [ -f "$PID_FILE" ]; then
  PID="$(cat "$PID_FILE" 2>/dev/null || true)"
  if [ -n "$PID" ] && kill -0 "$PID" 2>/dev/null; then
    kill "$PID" 2>/dev/null || true
    STOPPED=1
    sleep 0.5
    if kill -0 "$PID" 2>/dev/null; then
      kill -9 "$PID" 2>/dev/null || true
    fi
  fi
  rm -f "$PID_FILE"
fi

# 3. Clean up any remaining uvicorn process listening on PORT
if command -v lsof >/dev/null 2>&1; then
  PORT_PIDS="$(lsof -ti "tcp:${PORT}" -sTCP:LISTEN 2>/dev/null || true)"
  for p in $PORT_PIDS; do
    CMDLINE="$(ps -p "$p" -o command= 2>/dev/null || true)"
    if echo "$CMDLINE" | grep -q "uvicorn"; then
      kill "$p" 2>/dev/null || true
      STOPPED=1
    fi
  done
fi

if [ "$SILENT" -eq 0 ]; then
  if [ "$STOPPED" -eq 1 ]; then
    osascript -e 'display notification "Background engine stopped and memory freed." with title "CapCut Studio"' >/dev/null 2>&1 || true
  else
    osascript -e 'display notification "CapCut Studio is not currently running." with title "CapCut Studio"' >/dev/null 2>&1 || true
  fi
fi
