#!/bin/bash
# Checks what the keyboard does, on this Mac with a fake microphone and writer. Needs no phone, key or network.
# KEYBOARD_PICTURES=<folder> also draws the keyboard's screens into that folder.
set -euo pipefail
cd "$(dirname "$0")"
export DEVELOPER_DIR=${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}
engine=../mobile/modules/meshrouter-dictation/ios/Engine
mkdir -p build/test
# What is typed is never logged. No file of the keyboard logs anything, so none can.
if grep -rnE '\b(print|debugPrint|dump|NSLog|os_log|OSLog|Logger|DictationLog)\b' --include='*.swift' Sources; then
  echo 'FAIL: the keyboard must not log'
  exit 1
fi
# Every file, as the iPhone app builds it. Not -typecheck: that stops before Swift looks for data races.
# A stand-in takes the place of the speech model's package.
xcrun --sdk iphoneos swiftc -emit-module -emit-module-path build/test/LocalSpeech.swiftmodule -parse-as-library \
  -module-name LocalSpeech -swift-version 6 -target arm64-apple-ios18.0 Tests/stand-in/LocalSpeech.swift
xcrun --sdk iphoneos swiftc -emit-sil -wmo -o /dev/null -module-name Keyboard -swift-version 6 \
  -default-isolation MainActor -warnings-as-errors -application-extension -target arm64-apple-ios18.0 \
  -I build/test "$engine"/*.swift Sources/*.swift Sources/Typing/*.swift
# The same actor isolation as the keyboard. Files with UIKit or WebKit need a phone and stay out, and so does
# the bridge to the speech model's package: the tests bring a fake model.
sources=("$engine"/*.swift Sources/Typing/*.swift)
while IFS= read -r file; do sources+=("$file"); done < <(grep -L -E '^import (UIKit|WebKit|LocalSpeech)' Sources/*.swift)
swift=(xcrun swiftc -j 2 -swift-version 6 -default-isolation MainActor -warnings-as-errors)
logic() {
  "${swift[@]}" -target arm64-apple-macosx15.0 -o "build/test/$1" "${sources[@]}" "$2"
  "build/test/$1"
}
logic model Tests/main.swift
logic typing Tests/typing-model/main.swift
logic touch Tests/touch/main.swift
node Tests/page.mjs
# What needs UIKit, as Mac Catalyst has it. No app, window or simulator.
sdk=$(xcrun --sdk macosx --show-sdk-path)
screen() {
  local name=$1
  shift
  "${swift[@]}" -target arm64-apple-ios18.0-macabi -sdk "$sdk" \
    -Fsystem "$sdk/System/iOSSupport/System/Library/Frameworks" -o "build/test/$name" "$@" "Tests/$name/main.swift"
  "build/test/$name"
}
screen traits Sources/{KeyboardParts,TypingRules,FieldTraits}.swift Sources/Typing/*.swift
views=("$engine"/*.swift Sources/Typing/*.swift)
while IFS= read -r file; do views+=("$file"); done < <(grep -L -E '^import (WebKit|LocalSpeech)|UIInputViewController' Sources/*.swift)
screen keys "${views[@]}"
screen layout "${views[@]}"
if [ -n "${KEYBOARD_PICTURES:-}" ]; then screen pictures "${views[@]}"; fi
# The word engine's own tests, with its real word list.
Tests/typing/typing-test.sh
