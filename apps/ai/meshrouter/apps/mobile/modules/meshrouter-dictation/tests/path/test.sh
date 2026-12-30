#!/bin/bash
# Drives the real engine and the keyboard's model from a spoken sound file to the text in the field, over real
# connections to a stand-in for Groq on this Mac, and prints the times. Needs Node. No phone, key or network.
set -euo pipefail
cd "$(dirname "$0")/../.."
export DEVELOPER_DIR=${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}
keyboard=../../../keyboard/Sources
mkdir -p build/path
# The one change to the engine: where Groq is.
sed 's#"https://api.groq.com#standInAddress + "#' ios/Engine/DictationNames.swift >build/path/DictationNames.swift
[ "$(grep -c standInAddress build/path/DictationNames.swift)" = 3 ]
sources=(build/path/DictationNames.swift)
for file in ios/Engine/*.swift; do [ "${file##*/}" = DictationNames.swift ] || sources+=("$file"); done
# Files with UIKit or WebKit need a phone and stay out, and so does the bridge to the speech model's package.
while IFS= read -r file; do sources+=("$file"); done < <(grep -L -E '^import (UIKit|WebKit|LocalSpeech)' "$keyboard"/*.swift "$keyboard"/Typing/*.swift)
xcrun swiftc -j 2 -O -D DEBUG -swift-version 6 -default-isolation MainActor -warnings-as-errors \
  -target arm64-apple-macosx15.0 -o build/path/run "${sources[@]}" tests/Support.swift tests/path/*.swift
# The system's log of this run, debug lines included.
OS_ACTIVITY_MODE=debug OS_ACTIVITY_DT_MODE=1 build/path/run tests/path/groq.mjs 2>build/path/log
grep -q 'speech status 200' build/path/log
if grep -E 'gsk_|report to Sam' build/path/log; then echo 'FAIL: the key or the words were logged'; exit 1; fi
