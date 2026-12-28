#!/bin/bash
# Checks what the keyboard does, on this Mac with a fake microphone and writer. Needs no phone, key or network.
set -euo pipefail
cd "$(dirname "$0")"
export DEVELOPER_DIR=${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}
engine=../mobile/modules/meshrouter-dictation/ios/Engine
mkdir -p build/test
# Every file, as the iPhone app builds it. Not -typecheck: that stops before Swift looks for data races.
# A stand-in takes the place of the speech model's package.
xcrun --sdk iphoneos swiftc -emit-module -emit-module-path build/test/LocalSpeech.swiftmodule -parse-as-library \
  -module-name LocalSpeech -swift-version 6 -target arm64-apple-ios18.0 Tests/stand-in/LocalSpeech.swift
xcrun --sdk iphoneos swiftc -emit-sil -wmo -o /dev/null -module-name Keyboard -swift-version 6 \
  -default-isolation MainActor -warnings-as-errors -application-extension -target arm64-apple-ios18.0 \
  -I build/test "$engine"/*.swift Sources/*.swift
# The same actor isolation as the keyboard. Files with UIKit or WebKit need a phone and stay out, and so does
# the bridge to the speech model's package: the tests bring a fake model.
sources=()
while IFS= read -r file; do sources+=("$file"); done < <(grep -L -E '^import (UIKit|WebKit|LocalSpeech)' Sources/*.swift)
xcrun swiftc -j 2 -swift-version 6 -default-isolation MainActor -warnings-as-errors \
  -target arm64-apple-macosx15.0 -o build/test/run "$engine"/*.swift "${sources[@]}" Tests/main.swift
build/test/run
node Tests/page.mjs
# The screen's frames, with UIKit as Mac Catalyst has it. No app, window or simulator.
sdk=$(xcrun --sdk macosx --show-sdk-path)
screen=()
while IFS= read -r file; do screen+=("$file"); done < <(grep -L -E '^import (WebKit|LocalSpeech)|UIInputViewController' Sources/*.swift)
xcrun swiftc -j 2 -swift-version 6 -default-isolation MainActor -warnings-as-errors \
  -target arm64-apple-ios18.0-macabi -sdk "$sdk" -Fsystem "$sdk/System/iOSSupport/System/Library/Frameworks" \
  -o build/test/layout "$engine"/*.swift "${screen[@]}" Tests/layout/main.swift
build/test/layout
