#!/bin/bash
# Checks sign-in, the gate's answers, sending, stopping and dictation on this Mac. Needs no watch, gate or network.
set -euo pipefail
cd "$(dirname "$0")"
export DEVELOPER_DIR=${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}
mkdir -p build/test
# The shared dictation engine, as the Watch app compiles it.
engine=(../mobile/modules/meshrouter-dictation/ios/Engine/*.swift)
# Every file, as the Watch app builds it. Not -typecheck: that stops before Swift looks for data races.
xcrun --sdk watchos swiftc -emit-sil -wmo -o /dev/null -module-name Watch -swift-version 6 \
  -default-isolation MainActor -warnings-as-errors -target arm64-apple-watchos10.0 "${engine[@]}" Sources/*.swift
# The same actor isolation as the app. The recorder and the screens need a watch.
build() {
  xcrun swiftc -j 2 -swift-version 6 -default-isolation MainActor -warnings-as-errors \
    -target arm64-apple-macosx15.0 "$@" \
    Sources/Gate.swift Sources/Direct.swift Sources/Blocks.swift Sources/Model.swift Sources/Dictation.swift "${engine[@]}" \
    ../mobile/modules/meshrouter-watch/ios/{PhoneAnswer,PhoneComputers}.swift
}
build -o build/test/run Tests/main.swift
build/test/run
# PhoneLink.swift needs a watch too, so it is built against a stand-in.
xcrun swiftc -j 2 -swift-version 6 -target arm64-apple-macosx15.0 -static -emit-library -emit-module \
  -module-name WatchConnectivity -emit-module-path build/test/WatchConnectivity.swiftmodule \
  -o build/test/libWatchConnectivity.a Tests/Phone/WatchConnectivity.swift
build -o build/test/phone -I build/test -L build/test -lWatchConnectivity Sources/PhoneLink.swift Tests/Phone/main.swift
build/test/phone
