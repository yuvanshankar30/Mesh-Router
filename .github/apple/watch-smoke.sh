#!/bin/bash
# Proves that a built Watch app runs: `watch-smoke.sh path/to/the.app`. Starts one simulator, opens
# the app, and fails if it dies within 30 seconds, leaves a crash report or lacks its first screen's
# text, read from a screenshot.
# Screenshots go to $SHOTS. Needs no account, gate or computer.
set -euo pipefail
app=$1
here=$(cd "$(dirname "$0")" && pwd -P)
source "$here/simulator.sh"

name=$(newest_device watchOS 'Apple Watch')
new_simulator "$name"
bundle=$(bundle_of "$app")
xcrun simctl install "$created" "$app"

# A simulator's app is a process of this Mac, so it can be asked whether it still lives.
pid=$(xcrun simctl launch "$created" "$bundle" | awk '{print $2}')
sleep 30
xcrun simctl io "$created" screenshot "$SHOTS/watch-after-30s.png"
if ! kill -0 "$pid" 2>/dev/null; then
  crashed || true
  echo "::error::Watch app was gone 30 seconds after it opened"
  exit 1
fi
if crashed; then exit 1; fi
echo "Watch app is still running after 30 seconds"

swiftc -o "$work/ocr" "$here/ocr.swift"
text=$("$work/ocr" "$SHOTS/watch-after-30s.png")
echo "$text"
grep -qF MeshRouter <<<"$text" || { echo "::error::the Watch app's first screen does not say MeshRouter"; exit 1; }
echo "Watch app shows its first screen"
