#!/bin/bash
# Checks the pure rules and the web view's handling of new windows. Needs no gate or network.
set -euo pipefail
cd "$(dirname "$0")"
export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer
mkdir -p build/test
sources=(Sources/Core.swift Sources/GateClient.swift Sources/WebController.swift)
for mode in release debug; do
  flags=()
  [ $mode = debug ] && flags=(-D DEBUG)
  xcrun swiftc -j 2 -swift-version 6 -warnings-as-errors -target arm64-apple-macosx15.0 \
    ${flags[@]+"${flags[@]}"} -o build/test/$mode "${sources[@]}" Tests/main.swift
  build/test/$mode
done
