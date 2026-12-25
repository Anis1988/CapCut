#!/usr/bin/env bash
set -euo pipefail

export PATH="/opt/homebrew/opt/ffmpeg-full/bin:/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:/usr/local/sbin:$HOME/.local/bin:$HOME/.cargo/bin:/usr/bin:/bin:/usr/sbin:/sbin:${PATH:-}"

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

echo "==> Preparing CapCut Studio production build (Apple Silicon optimized)..."
chmod +x "$ROOT_DIR/start.sh" "$ROOT_DIR/test.sh" "$ROOT_DIR/install_mac_app.sh" "$ROOT_DIR/mac/"*.sh 2>/dev/null || true

# Stop any stale background instance first so updated backend + freshly built frontend load cleanly
bash "$ROOT_DIR/mac/stop_studio.sh" --silent || true

# Always force a fresh production build of frontend/dist so the Mac app has the latest UI
echo "==> Building latest frontend production bundle..."
if ! bash "$ROOT_DIR/mac/update_studio.sh" --no-pull --force-build --silent; then
  echo "Error: Build failed. Recent log lines from ~/Library/Logs/CapCutStudio-update.log:" >&2
  tail -n 30 "$HOME/Library/Logs/CapCutStudio-update.log" >&2 || true
  exit 1
fi

# Choose Applications install target (/Applications preferred for Spotlight, fallback to ~/Applications)
INSTALL_DIR="/Applications"
if [ ! -w "$INSTALL_DIR" ]; then
  INSTALL_DIR="$HOME/Applications"
  mkdir -p "$INSTALL_DIR"
fi

# Generate crisp macOS .icns app icon using Pillow (already installed in backend/.venv) + iconutil
ICON_TMP="$(mktemp -d)"
cleanup() { rm -rf "$ICON_TMP"; }
trap cleanup EXIT

APP_ICNS="$ICON_TMP/AppIcon.icns"
"$ROOT_DIR/backend/.venv/bin/python" - "$ICON_TMP" <<'PY' 2>/dev/null || true
import subprocess
import sys
from pathlib import Path
from PIL import Image, ImageDraw

out_dir = Path(sys.argv[1])
iconset = out_dir / "AppIcon.iconset"
iconset.mkdir(parents=True, exist_ok=True)

size = 1024
img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
draw = ImageDraw.Draw(img)

margin = 64
radius = 210
draw.rounded_rectangle([margin, margin, size - margin, size - margin], radius=radius, fill=(14, 17, 26, 255))
draw.rounded_rectangle(
    [margin + 10, margin + 10, size - margin - 10, size - margin - 10],
    radius=radius - 10,
    outline=(34, 211, 238, 220),
    width=18,
)
draw.polygon([(365, 295), (365, 729), (735, 512)], fill=(34, 211, 238, 255))
draw.polygon([(415, 375), (415, 649), (645, 512)], fill=(14, 17, 26, 255))
draw.ellipse([660, 260, 745, 345], fill=(232, 121, 249, 255))

for s in (16, 32, 64, 128, 256, 512):
    img.resize((s, s), Image.Resampling.LANCZOS).save(iconset / f"icon_{s}x{s}.png")
    img.resize((s * 2, s * 2), Image.Resampling.LANCZOS).save(iconset / f"icon_{s}x{s}@2x.png")

subprocess.run(["iconutil", "-c", "icns", str(iconset), "-o", str(out_dir / "AppIcon.icns")], check=True)
PY

make_app_bundle() {
  local app_name="$1"
  local bundle_id="$2"
  local target_script="$3"
  local app_path="${INSTALL_DIR}/${app_name}.app"
  local script_src="${ICON_TMP}/${bundle_id}.applescript"

  rm -rf "$app_path"

  cat >"$script_src" <<APPLESCRIPT
try
  do shell script "/bin/bash " & quoted form of "${target_script}"
on error errMsg
  display alert "${app_name}" message errMsg as critical
end try
APPLESCRIPT

  osacompile -o "$app_path" "$script_src"

  /usr/libexec/PlistBuddy -c "Set :CFBundleIdentifier ${bundle_id}" "$app_path/Contents/Info.plist" 2>/dev/null \
    || /usr/libexec/PlistBuddy -c "Add :CFBundleIdentifier string ${bundle_id}" "$app_path/Contents/Info.plist"
  /usr/libexec/PlistBuddy -c "Set :CFBundleName ${app_name}" "$app_path/Contents/Info.plist" 2>/dev/null \
    || /usr/libexec/PlistBuddy -c "Add :CFBundleName string ${app_name}" "$app_path/Contents/Info.plist"
  /usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString 4.2" "$app_path/Contents/Info.plist" 2>/dev/null \
    || /usr/libexec/PlistBuddy -c "Add :CFBundleShortVersionString string 4.2" "$app_path/Contents/Info.plist"

  if [ -f "$APP_ICNS" ]; then
    cp "$APP_ICNS" "$app_path/Contents/Resources/applet.icns"
  fi

  touch "$app_path"
  xattr -cr "$app_path" 2>/dev/null || true
  codesign --force --deep --sign - "$app_path" >/dev/null 2>&1 || true
  echo "  [OK] Created: ${app_path}"
}

echo "==> Creating native macOS app launchers in ${INSTALL_DIR}..."
make_app_bundle "CapCut Studio" "com.anis1988.capcut-studio" "${ROOT_DIR}/mac/launch_studio.sh"
make_app_bundle "Update CapCut Studio" "com.anis1988.capcut-studio.updater" "${ROOT_DIR}/mac/update_studio.sh"
make_app_bundle "Quit CapCut Studio" "com.anis1988.capcut-studio.quit" "${ROOT_DIR}/mac/stop_studio.sh"

if [ -d "$HOME/Desktop" ]; then
  ln -sfn "${INSTALL_DIR}/CapCut Studio.app" "$HOME/Desktop/CapCut Studio.app"
  echo "  [OK] Added Desktop shortcut: $HOME/Desktop/CapCut Studio.app"
fi

echo ""
echo "Done! Everything is ready with zero Terminal needed:"
echo "  - Launch:  Double-click 'CapCut Studio' on Desktop or in ${INSTALL_DIR} (drag it to the Dock!)"
echo "  - Update:  Double-click 'Update CapCut Studio' in ${INSTALL_DIR}"
echo "  - Stop:    Double-click 'Quit CapCut Studio' in ${INSTALL_DIR} when finished editing"
