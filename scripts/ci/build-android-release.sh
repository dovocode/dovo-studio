#!/usr/bin/env bash
set -euo pipefail

mirror="$(dirname "$(realpath "$0")")/android-central-mirror.gradle"
log=$(mktemp)
trap 'rm -f "$log"' EXIT
build=(:app:assembleRelease --build-cache -PreactNativeArchitectures=x86_64)
if ./gradlew "${build[@]}" 2>&1 | tee "$log"; then
  exit 0
else
  status=$?
fi

# Gradle omits the repository URL when a plugin marker cannot be resolved.
if ! grep -Eq "could not resolve plugin artifact 'org\.jetbrains\.kotlin\.|Could not (GET|HEAD|get resource) 'https://(repo\.maven\.apache\.org/maven2|plugins\.gradle\.org/m2)/" "$log"; then
  exit "$status"
fi
echo "::warning::Gradle dependency resolution failed. Retrying once with Google's Maven Central mirror."
./gradlew "${build[@]}" --init-script "$mirror"
