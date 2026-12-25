#!/usr/bin/env bash
# Runs the keyboard code that needs no iOS SDK, and checks the syntax of the rest.
set -euo pipefail
keyboard="$(cd "$(dirname "$0")/../plugins/keyboard" && pwd)"
output="$(mktemp -d)"
server=""
trap '[[ -z "$server" ]] || kill "$server"; rm -rf "$output"' EXIT
swiftc -parse "$keyboard"/ios/*.swift
swiftc -swift-version 5 -o "$output/keyboard-tests" \
  "$keyboard/ios/KeyboardRuntimeRoute.swift" \
  "$keyboard/ios/KeyboardDictationRecording.swift" \
  "$keyboard/ios/KeyboardRuntimeClient.swift" \
  "$keyboard/tests/main.swift"
node "$keyboard/tests/runtime-server.mjs" > "$output/computers.json" &
server=$!
until [[ -s "$output/computers.json" ]]; do
  kill -0 "$server"
  sleep 0.1
done
DOVO_KEYBOARD_COMPUTERS="$(cat "$output/computers.json")" "$output/keyboard-tests"
