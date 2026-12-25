#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

echo "==> 1/2 Installing & type-checking Frontend (tsc + vite build)..."
cd "$ROOT_DIR/frontend"
npm install --no-audit --no-fund
npm run build

echo "==> 2/2 Running Backend end-to-end AI + FFmpeg smoke tests..."
cd "$ROOT_DIR/backend"
source .venv/bin/activate
if command -v uv >/dev/null 2>&1; then
  uv pip install -q -r requirements.txt httpx
else
  python -m pip install -q -r requirements.txt httpx
fi
python tests/test_pipeline.py
