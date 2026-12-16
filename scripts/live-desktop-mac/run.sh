#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WORK_DIR="/tmp/skydive-mac"
VENV_DIR="$WORK_DIR/.venv"
MODELS_DIR="$WORK_DIR/models"
APP_DIR="$HOME/Applications/SkydiveLive.app"
APP_BIN="$APP_DIR/Contents/MacOS/SkydiveLive"
APP_PLIST="$APP_DIR/Contents/Info.plist"

mkdir -p "$MODELS_DIR/parakeet-redux" "$MODELS_DIR/smart-turn" "$HOME/Applications" "$APP_DIR/Contents/MacOS"

echo "=== Dovo Live Desktop · Skydive Native macOS (< 1 GB Local Stack) ==="

# 1. Build native macOS ~/Applications/SkydiveLive.app bundle (stable TCC location + Team ID signing when available)
cat > "$APP_PLIST" << 'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key>
  <string>SkydiveLive</string>
  <key>CFBundleIdentifier</key>
  <string>dev.dovo.skydive-live</string>
  <key>CFBundleName</key>
  <string>Dovo Live Desktop</string>
  <key>CFBundleDisplayName</key>
  <string>Dovo Live Desktop</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>0.3.1</string>
  <key>CFBundleVersion</key>
  <string>4</string>
  <key>LSUIElement</key>
  <true/>
  <key>NSMicrophoneUsageDescription</key>
  <string>Dovo Live Desktop listens for local voice commands processed 100% on-device.</string>
  <key>NSScreenCaptureUsageDescription</key>
  <string>Dovo Live Desktop reads visible UI elements on your active display to ground voice commands locally.</string>
</dict>
</plist>
PLIST

if [[ ! -x "$APP_BIN" || "$SCRIPT_DIR/SkydiveOverlay.swift" -nt "$APP_BIN" ]]; then
  echo "[1/4] Compiling native macOS $APP_DIR (AppKit + AVFoundation + ScreenCaptureKit + Vision ANE + AX)..."
  swiftc -O \
    -framework AppKit \
    -framework ApplicationServices \
    -framework AVFoundation \
    -framework CoreGraphics \
    -framework QuartzCore \
    -framework Vision \
    -framework ScreenCaptureKit \
    "$SCRIPT_DIR/SkydiveOverlay.swift" -o "$APP_BIN"
  # Prefer an existing stable Developer ID / Apple Development cert hash so macOS TCC persists across rebuilds
  SIGN_ID="$(security find-identity -v -p codesigning 2>/dev/null | awk '/Developer ID Application|Apple Development/{print $2; exit}' || true)"
  if [[ -n "$SIGN_ID" ]]; then
    codesign --force --sign "$SIGN_ID" --identifier dev.dovo.skydive-live "$APP_DIR" >/dev/null 2>&1 \
      || codesign --force --sign - --identifier dev.dovo.skydive-live "$APP_DIR" >/dev/null 2>&1 \
      || true
  else
    codesign --force --sign - --identifier dev.dovo.skydive-live "$APP_DIR" >/dev/null 2>&1 || true
  fi
else
  echo "[1/4] SkydiveLive.app up-to-date: $APP_DIR"
fi

# 2. Isolated Python 3.12 venv with Apple Silicon MLX + ONNX Runtime
if [[ ! -x "$VENV_DIR/bin/python" ]]; then
  echo "[2/4] Creating isolated Python venv at $VENV_DIR..."
  if command -v uv >/dev/null 2>&1; then
    uv venv --python 3.12 "$VENV_DIR"
    uv pip install --python "$VENV_DIR/bin/python" -q \
      mlx-lm onnxruntime onnx-asr sounddevice numpy pillow transformers
  else
    python3 -m venv "$VENV_DIR"
    "$VENV_DIR/bin/pip" install -q \
      mlx-lm onnxruntime onnx-asr sounddevice numpy pillow transformers
  fi
else
  echo "[2/4] Python venv ready: $VENV_DIR"
fi

# 3. Ensure <160 MB ONNX audio stack (Parakeet-Redux 25-EU + Smart-Turn v3.2) is cached
if [[ ! -s "$MODELS_DIR/parakeet-redux/encoder-model.onnx" || ! -s "$MODELS_DIR/smart-turn/smart-turn-v3.2-cpu.onnx" ]]; then
  echo "[3/4] Downloading 25-language Parakeet-Redux ONNX (199 MiB) + Smart-Turn v3.2 (8.7 MB)..."
  curl -sSL -o "$MODELS_DIR/parakeet-redux/encoder-model.onnx" \
    "https://huggingface.co/Olicorne/parakeet-tdt-0.6b-v3-redux-onnx/resolve/main/w2a8/encoder-model.w2a8.onnx" &
  curl -sSL -o "$MODELS_DIR/parakeet-redux/decoder_joint-model.onnx" \
    "https://huggingface.co/Olicorne/parakeet-tdt-0.6b-v3-redux-onnx/resolve/main/int8/decoder_joint-model.int8.onnx" &
  curl -sSL -o "$MODELS_DIR/parakeet-redux/nemo128.onnx" \
    "https://huggingface.co/Olicorne/parakeet-tdt-0.6b-v3-redux-onnx/resolve/main/nemo128.onnx" &
  curl -sSL -o "$MODELS_DIR/parakeet-redux/vocab.txt" \
    "https://huggingface.co/Olicorne/parakeet-tdt-0.6b-v3-redux-onnx/resolve/main/vocab.txt" &
  curl -sSL -o "$MODELS_DIR/parakeet-redux/config.json" \
    "https://huggingface.co/Olicorne/parakeet-tdt-0.6b-v3-redux-onnx/resolve/main/config.json" &
  curl -sSL -o "$MODELS_DIR/smart-turn/smart-turn-v3.2-cpu.onnx" \
    "https://huggingface.co/pipecat-ai/smart-turn-v3/resolve/main/smart-turn-v3.2-cpu.onnx" &
  wait
else
  echo "[3/4] Audio models cached: $MODELS_DIR"
fi

# 4. Auto-wire Metal Unified Qwen3.5-0.8B-Skydive server (port 18310)
LLAMA_PID=""
VISION_PID=""
cleanup() {
  [[ -n "$LLAMA_PID" ]] && kill "$LLAMA_PID" 2>/dev/null || true
  [[ -n "$VISION_PID" ]] && kill "$VISION_PID" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

EXTRA_ARGS=()
UNIFIED_GGUF="$(ls /tmp/skydive-sub1g/*Skydive*Q5_K_M*.gguf /tmp/skydive-sub1g/*/*Skydive*Q5_K_M*.gguf 2>/dev/null | head -n 1 || true)"
UNIFIED_MMPROJ="$(ls /tmp/skydive-sub1g/*mmproj*Skydive*.gguf /tmp/skydive-sub1g/*mmproj*.gguf 2>/dev/null | head -n 1 || true)"
MAI_GGUF="/tmp/skydive-minimal/models/MAI-UI-2B.Q4_K_M.gguf"
MAI_MMPROJ="/tmp/skydive-minimal/models/MAI-UI-2B.mmproj-Q8_0.gguf"

if curl -sf http://127.0.0.1:18310/health >/dev/null 2>&1; then
  echo "[4/4] Reusing warm Unified Qwen3.5-0.8B-Skydive Metal server (port 18310)"
  EXTRA_ARGS+=(--llama-endpoint http://127.0.0.1:18310)
elif [[ -n "$UNIFIED_GGUF" && -n "$UNIFIED_MMPROJ" ]] && command -v llama-server >/dev/null 2>&1; then
  echo "[4/4] Starting Unified 711 MB Qwen3.5-0.8B-Skydive Metal server (port 18310)..."
  llama-server -m "$UNIFIED_GGUF" --mmproj "$UNIFIED_MMPROJ" -ngl 99 --port 18310 --host 127.0.0.1 -c 4096 --jinja --reasoning off --image-min-tokens 1024 >/tmp/skydive-mac/llama-unified.log 2>&1 &
  LLAMA_PID=$!
  for _ in $(seq 1 40); do
    curl -sf http://127.0.0.1:18310/health >/dev/null 2>&1 && break
    sleep 0.25
  done
  EXTRA_ARGS+=(--llama-endpoint http://127.0.0.1:18310)
elif [[ -s "$MAI_GGUF" && -s "$MAI_MMPROJ" ]] && command -v llama-server >/dev/null 2>&1; then
  echo "[4/4] Starting MAI-UI-2B Metal unlabeled-icon server (port 18315)..."
  llama-server -m "$MAI_GGUF" --mmproj "$MAI_MMPROJ" -ngl 99 --port 18315 --host 127.0.0.1 -c 4096 --jinja >/tmp/skydive-mac/llama-mai.log 2>&1 &
  VISION_PID=$!
  for _ in $(seq 1 40); do
    curl -sf http://127.0.0.1:18315/health >/dev/null 2>&1 && break
    sleep 0.25
  done
  EXTRA_ARGS+=(--vision-endpoint http://127.0.0.1:18315)
else
  echo "[4/4] Launching with MLX Metal reflex brain + native AX/Vision OCR..."
fi

exec "$VENV_DIR/bin/python" "$SCRIPT_DIR/skydive_mac.py" \
  --overlay-bin "$APP_BIN" \
  --stt-dir "$MODELS_DIR/parakeet-redux" \
  --smart-turn-model "$MODELS_DIR/smart-turn/smart-turn-v3.2-cpu.onnx" \
  "${EXTRA_ARGS[@]}" \
  "$@"
