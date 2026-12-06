#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
BEND="${BEND:-bend}"
if ! command -v "$BEND" >/dev/null 2>&1; then
  BEND="$(mise which --tool github:bendlang/bend@2.0.40 bend)"
fi
"$BEND" PROOF.bend --verdict
