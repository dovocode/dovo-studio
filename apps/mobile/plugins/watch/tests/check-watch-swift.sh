#!/usr/bin/env bash
# Runs the Watch request code that needs no watchOS SDK, and checks the syntax of the rest.
set -euo pipefail
watch="$(cd "$(dirname "$0")/.." && pwd)"
keyboard="$watch/../keyboard"
output="$(mktemp -d)"
server=""
trap '[[ -z "$server" ]] || kill "$server"; rm -rf "$output"' EXIT
swiftc -parse "$watch"/ios/*.swift "$watch"/shared/*.swift "$watch"/watchos/*.swift
swiftc -swift-version 5 -o "$output/watch-tests" \
  "$keyboard/ios/KeyboardRuntimeRoute.swift" \
  "$watch/shared/WatchRuntimeRequests.swift" \
  "$watch/tests/main.swift"
node "$keyboard/tests/runtime-server.mjs" > "$output/computers.json" &
server=$!
until [[ -s "$output/computers.json" ]]; do
  kill -0 "$server"
  sleep 0.1
done
DOVO_KEYBOARD_COMPUTERS="$(cat "$output/computers.json")" "$output/watch-tests"
