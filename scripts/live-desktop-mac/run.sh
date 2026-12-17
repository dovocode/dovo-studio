#!/usr/bin/env bash
set -euo pipefail
umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SUPPORT_DIR="$HOME/Library/Application Support/DovoLiveDesktop"
VENV_DIR="$SUPPORT_DIR/venv"
MODELS_DIR="$SUPPORT_DIR/models"
APP_DIR="$HOME/Applications/SkydiveLive.app"
LEGACY_DIR="/tmp/skydive-mac"

mkdir -p "$MODELS_DIR"/{parakeet-redux,smart-turn,skydive} "$SUPPORT_DIR/run"
chmod 700 "$SUPPORT_DIR/run"

# Only import files from our own cache. Keep the originals usable by older launchers.
import_model() {
  local src="$1" dst="$2" tmp
  [[ ! -s "$dst" && -f "$src" && -O "$src" && ! -L "$src" && -s "$src" ]] || return 0
  tmp="$(mktemp "$dst.XXXXXX")"
  if cp -c "$src" "$tmp" 2>/dev/null || cp "$src" "$tmp"; then
    mv -f "$tmp" "$dst"
  else
    rm -f "$tmp"
    return 1
  fi
}

download() {
  local dst="$MODELS_DIR/$1" tmp
  [[ ! -s "$dst" ]] || return 0
  tmp="$(mktemp "$dst.XXXXXX")"
  if curl -fsSL --retry 2 -o "$tmp" "$2" && [[ -s "$tmp" ]]; then
    mv -f "$tmp" "$dst"
  else
    rm -f "$tmp"
    echo "Failed to download $1" >&2
    return 1
  fi
}

for dir in parakeet-redux smart-turn; do
  for file in "$LEGACY_DIR/models/$dir/"*; do
    import_model "$file" "$MODELS_DIR/$dir/${file##*/}"
  done
done

# The supervisor runs this in its audio worker after launching the native app.
if [[ "${1:-}" == --prepare-audio ]]; then
  base="https://huggingface.co/Olicorne/parakeet-tdt-0.6b-v3-redux-onnx/resolve/main"
  download parakeet-redux/encoder-model.onnx "$base/w2a8/encoder-model.w2a8.onnx"
  download parakeet-redux/decoder_joint-model.onnx "$base/int8/decoder_joint-model.int8.onnx"
  download parakeet-redux/nemo128.onnx "$base/nemo128.onnx"
  download parakeet-redux/vocab.txt "$base/vocab.txt"
  download parakeet-redux/config.json "$base/config.json"
  download smart-turn/smart-turn-v3.2-cpu.onnx \
    "https://huggingface.co/pipecat-ai/smart-turn-v3/resolve/main/smart-turn-v3.2-cpu.onnx"
  exit 0
fi

if [[ ! -x "$VENV_DIR/bin/python" || ! -f "$VENV_DIR/.ready" ]]; then
  packages=(mlx-lm onnxruntime onnx-asr numpy pillow transformers)
  if command -v uv >/dev/null; then
    [[ -x "$VENV_DIR/bin/python" ]] || uv venv --python 3.12 "$VENV_DIR"
    uv pip install --python "$VENV_DIR/bin/python" "${packages[@]}"
  else
    python3.12 -m venv "$VENV_DIR"
    "$VENV_DIR/bin/python" -m pip install "${packages[@]}"
  fi
  touch "$VENV_DIR/.ready"
fi

mkdir -p "$HOME/Applications"
STAGE="$(mktemp -d "$HOME/Applications/.skydive-build.XXXXXX")"
trap 'rm -rf "$STAGE"' EXIT
BUNDLE="$STAGE/SkydiveLive.app"
mkdir -p "$BUNDLE/Contents/MacOS" "$BUNDLE/Contents/Resources"
REVISION="$(git -C "$SCRIPT_DIR" rev-parse --short=12 HEAD 2>/dev/null || echo dev)"
PLIST="$BUNDLE/Contents/Info.plist"
cat > "$PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key><string>SkydiveLive</string>
  <key>CFBundleIdentifier</key><string>dev.dovo.skydive-live</string>
  <key>CFBundleName</key><string>Dovo Live Desktop</string>
  <key>CFBundleDisplayName</key><string>Dovo Live Desktop</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.4.0</string>
  <key>CFBundleVersion</key><string>5</string>
  <key>DovoBuildRevision</key><string>$REVISION</string>
  <key>LSMinimumSystemVersion</key><string>14.0</string>
  <key>LSUIElement</key><true/>
  <key>NSMicrophoneUsageDescription</key>
  <string>Dovo Live Desktop listens for local voice commands processed on-device.</string>
  <key>NSScreenCaptureUsageDescription</key>
  <string>Dovo Live Desktop reads visible controls on your active display to locate targets locally.</string>
</dict>
</plist>
PLIST

SIGN_ID="$(security find-identity -v -p codesigning 2>/dev/null | awk '/Developer ID Application|Apple Development/{print $2; exit}' || true)"
SIGN_ID="${SIGN_ID:--}"
SDK="$(xcrun --sdk macosx --show-sdk-version)"
SOURCE="$STAGE/SkydiveOverlay.swift"
cp "$SCRIPT_DIR/SkydiveOverlay.swift" "$SOURCE"
FINGERPRINT="Contents/Resources/build-fingerprint"
{
  shasum -a 256 "$SOURCE" "$PLIST" | awk '{print $1}'
  printf '%s\n' "$SIGN_ID" "$SDK"
} > "$BUNDLE/$FINGERPRINT"

if [[ -x "$APP_DIR/Contents/MacOS/SkydiveLive" ]] && cmp -s "$BUNDLE/$FINGERPRINT" "$APP_DIR/$FINGERPRINT" &&
   codesign --verify --deep --strict "$APP_DIR"; then
  echo "Using verified $APP_DIR"
else
  swiftc -O -target arm64-apple-macosx14.0 \
    -framework AppKit -framework ApplicationServices -framework AVFoundation \
    -framework Accelerate -framework CoreAudio -framework CoreGraphics \
    -framework QuartzCore -framework Vision -framework ScreenCaptureKit \
    "$SOURCE" -o "$BUNDLE/Contents/MacOS/SkydiveLive"
  codesign --force --sign "$SIGN_ID" --identifier dev.dovo.skydive-live "$BUNDLE"
  codesign --verify --deep --strict "$BUNDLE"
  # macOS renamex_np(RENAME_SWAP) exchanges two non-empty directories in one operation.
  "$VENV_DIR/bin/python" - "$BUNDLE" "$APP_DIR" <<'PY'
import ctypes
import os
import sys

source, dest = map(os.fsencode, sys.argv[1:])
if os.path.islink(dest):
    raise SystemExit("Refusing to replace a symlinked app")
if not os.path.exists(dest):
    os.rename(source, dest)
elif ctypes.CDLL(None, use_errno=True).renamex_np(source, dest, 0x00000002):
    err = ctypes.get_errno()
    raise OSError(err, os.strerror(err))
PY
fi
rm -rf "$STAGE"
trap - EXIT

for file in /tmp/skydive-sub1g/*Skydive*.gguf /tmp/skydive-sub1g/*/*Skydive*.gguf; do
  import_model "$file" "$MODELS_DIR/skydive/${file##*/}"
done

mkdir -p "$LEGACY_DIR"
[[ -O "$LEGACY_DIR" && ! -L "$LEGACY_DIR" ]] || { echo "Unsafe directory: $LEGACY_DIR" >&2; exit 1; }
launcher() {
  local path="$SUPPORT_DIR/start-$1.sh" tmp
  tmp="$(mktemp "$path.XXXXXX")"
  printf '#!/usr/bin/env bash\nexec %q --mode %s "$@"\n' "$SCRIPT_DIR/run.sh" "$2" > "$tmp"
  chmod 700 "$tmp"
  mv -f "$tmp" "$path"
  ln -sfn "$path" "$LEGACY_DIR/start-$1.sh"
}
launcher voice ptt
launcher text text

EXTRA_ARGS=()
if command -v llama-server >/dev/null || curl -fs --max-time 1 --noproxy '*' http://127.0.0.1:18310/health >/dev/null; then
  EXTRA_ARGS+=(--local-models "$MODELS_DIR/skydive")
fi
exec "$VENV_DIR/bin/python" -B "$SCRIPT_DIR/skydive_mac.py" \
  --overlay-bin "$APP_DIR/Contents/MacOS/SkydiveLive" \
  --prepare-audio --stt-dir "$MODELS_DIR/parakeet-redux" \
  --smart-turn-model "$MODELS_DIR/smart-turn/smart-turn-v3.2-cpu.onnx" \
  ${EXTRA_ARGS[@]+"${EXTRA_ARGS[@]}"} "$@"
