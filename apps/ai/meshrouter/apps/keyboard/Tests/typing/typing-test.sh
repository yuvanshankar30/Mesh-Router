#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../.."
export DEVELOPER_DIR=${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}
temp=$(mktemp -d "${TMPDIR:-/tmp}/typing.XXXXXX")
trap 'rm -rf "$temp"' EXIT
flags=(-swift-version 6 -default-isolation MainActor -warnings-as-errors -module-cache-path "${TMPDIR:-/tmp}/typing-cache")
xcrun --sdk iphoneos swiftc "${flags[@]}" -emit-sil -wmo -o /dev/null -module-name Keyboard \
    -application-extension -target arm64-apple-ios18.0 Sources/Typing/*.swift
xcrun --sdk macosx swiftc "${flags[@]}" -target arm64-apple-macosx15.0 -O -wmo -j 1 \
    -o "$temp/run" Sources/Typing/*.swift Tests/typing/main.swift
"$temp/run" "$@"
