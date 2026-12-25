#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

echo "==> 1/2 Type-checking & building Frontend (tsc + vite build)..."
cd "$ROOT_DIR/frontend"
npm run build

echo "==> 2/2 Running Backend end-to-end FFmpeg smoke tests..."
cd "$ROOT_DIR/backend"
source .venv/bin/activate
python -m pip install -q -r requirements.txt httpx
python tests/test_pipeline.py
