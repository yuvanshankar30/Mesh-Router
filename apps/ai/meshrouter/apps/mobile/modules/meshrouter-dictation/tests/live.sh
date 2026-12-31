#!/bin/bash
# Says about 30 corrections and look-alikes, as text, to the engine's real clean-up at Groq, and prints PASS or FAIL.
# Run it in Terminal: it asks for your Groq key with hidden typing. The key stays in memory, goes only to
# api.groq.com, and is never printed, saved, or given to a command as an argument. Nothing else is saved.
#   tests/live.sh               the app's default tone, Formal
#   tests/live.sh --tone clean  another tone: clean, casual or short
#   tests/live.sh --rehearse    no key and no network: a stand-in on this Mac answers (needs Node)
# It keeps to 10 requests a minute and waits when Groq says a limit is reached, so a run takes a few minutes.
set +x +a
set -euo pipefail
cd "$(dirname "$0")/.."
export DEVELOPER_DIR=${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}
build() {
  mkdir -p build/live
  echo "Building..."
  xcrun swiftc -j 2 -swift-version 6 -default-isolation MainActor -target arm64-apple-macosx15.0 \
    -o build/live/run ios/Engine/*.swift tests/live/*.swift
}

for argument in "$@"; do
  [ "$argument" = --rehearse ] && build && exec build/live/run "$@"
done
unset key
# Before the build, so that a key pasted early is never shown.
IFS= read -rsp "Groq key (hidden): " key
echo
build
# printf is part of the shell, so the key is in no process's arguments.
printf '%s\n' "$key" | build/live/run "$@"
