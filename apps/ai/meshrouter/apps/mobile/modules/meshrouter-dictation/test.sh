#!/bin/bash
# Checks the dictation engine on this Mac, with a stand-in for Groq. Needs no phone, key, microphone or network.
set -euo pipefail
cd "$(dirname "$0")"
export DEVELOPER_DIR=${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}
mkdir -p build/test
# As the app's pod compiles it (Swift 5), and as the keyboard and the Watch do (Swift 6, main actor by default).
for mode in "-swift-version 5" "-swift-version 6 -default-isolation MainActor"; do
  echo "== $mode"
  # shellcheck disable=SC2086
  xcrun swiftc -j 2 $mode -warnings-as-errors -target arm64-apple-macosx15.0 -o build/test/run \
    ios/Engine/*.swift tests/*.swift
  build/test/run
done
