#!/bin/bash
# Proves that a built Watch app runs: `watch-smoke.sh path/to/the.app`. Starts one simulator, opens
# the app, and fails if it dies within 30 seconds, leaves a crash report or lacks its first screen's
# text, read from a screenshot.
# Screenshots go to $SHOTS. Needs no account, gate or computer.
set -euo pipefail
app=$1
here=$(cd "$(dirname "$0")" && pwd -P)
source "$here/simulator.sh"
mkdir -p "$SHOTS"

read -r udid name < <(newest_device watchOS 'Apple Watch')
echo "Simulator: $name"
start_device "$udid"
bundle=$(bundle_of "$app")
xcrun simctl install "$udid" "$app"

# A simulator's app is a process of this Mac, so it can be asked whether it still lives.
pid=$(xcrun simctl launch "$udid" "$bundle" | awk '{print $2}')
sleep 30
xcrun simctl io "$udid" screenshot "$SHOTS/watch-after-30s.png"
if ! kill -0 "$pid" 2>/dev/null; then
  crashed || true
  echo "::error::Watch app was gone 30 seconds after it opened"
  exit 1
fi
if crashed; then exit 1; fi
echo "Watch app is still running after 30 seconds"

ocr=$(mktemp -d)/ocr
swiftc -o "$ocr" "$here/ocr.swift"
text=$("$ocr" "$SHOTS/watch-after-30s.png")
echo "$text"
grep -qF MeshRouter <<<"$text" || { echo "::error::the Watch app's first screen does not say MeshRouter"; exit 1; }
echo "Watch app shows its first screen"
