#!/bin/bash
# Proves that a built app runs: `smoke.sh phone|watch path/to/the.app`. Starts one simulator, opens
# the app, and fails if it dies within 30 seconds, leaves a crash report or lacks its first screen's
# text, read from a screenshot.
# Screenshots go to $SHOTS. Needs no account, gate or computer.
set -euo pipefail
kind=$1 app=$2
here=$(cd "$(dirname "$0")" && pwd -P)
mkdir -p "$SHOTS"

# The newest device of the newest system on this Mac.
read -r udid name < <(xcrun simctl list devices available -j | python3 -I -c '
import json, re, sys
system, family = {"phone": ("iOS", "iPhone"), "watch": ("watchOS", "Apple Watch")}[sys.argv[1]]
found = []
for runtime, devices in json.load(sys.stdin)["devices"].items():
    version = re.search(r"SimRuntime\.%s-([0-9-]+)$" % system, runtime)
    if not version:
        continue
    for device in devices:
        if device["name"].startswith(family):
            number = max([int(n) for n in re.findall(r"\d+", device["name"])] or [0])
            found.append(([int(n) for n in version[1].split("-")], number, "Pro" in device["name"], device))
if not found:
    sys.exit("No %s simulator on this Mac." % family)
best = max(found, key=lambda f: f[:3])[3]
print(best["udid"], best["name"])
' "$kind")
echo "Simulator: $name"
xcrun simctl boot "$udid"
xcrun simctl bootstatus "$udid" -b >/dev/null

bundle=$(/usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' "$app/Info.plist")
xcrun simctl install "$udid" "$app"
reports=~/Library/Logs/DiagnosticReports
mkdir -p "$reports"
touch "$SHOTS/.started"

crashed() {
  local found
  found=$(find "$reports" -name 'MeshRouter*' -newer "$SHOTS/.started")
  [[ -z $found ]] && return 1
  cp $found "$SHOTS"/ 2>/dev/null || true
  echo "::error::$kind app crashed: $(basename "$(head -1 <<<"$found")")"
}

# A simulator's app is a process of this Mac, so it can be asked whether it still lives.
pid=$(xcrun simctl launch "$udid" "$bundle" | awk '{print $2}')
sleep 30
xcrun simctl io "$udid" screenshot "$SHOTS/0-$kind-after-30s.png"
if ! kill -0 "$pid" 2>/dev/null; then
  crashed || true
  echo "::error::$kind app was gone 30 seconds after it opened"
  exit 1
fi
if crashed; then exit 1; fi
echo "$kind app is still running after 30 seconds"

swiftc -o "$SHOTS/.ocr" "$here/ocr.swift"
text=$("$SHOTS/.ocr" "$SHOTS/0-$kind-after-30s.png")
echo "$text"
# Fails unless the screen shows each of these. The phone has never signed in, so it is on Welcome.
if [[ $kind == watch ]]; then wanted=("MeshRouter"); else wanted=("Welcome to MeshRouter"); fi
# Words can wrap onto two lines, so they are compared as one line.
oneline=$(tr '\n' ' ' <<<"$text")
for words in "${wanted[@]}"; do
  grep -qF "$words" <<<"$oneline" || { echo "::error::the $kind app's first screen does not say: $words"; exit 1; }
done
echo "$kind app shows its first screen"

# For the eye only: the same screen with large text and dark, each from a fresh launch.
if [[ $kind == phone ]]; then
  again() {
    xcrun simctl terminate "$udid" "$bundle" || true
    xcrun simctl launch "$udid" "$bundle" >/dev/null
    sleep 10
    xcrun simctl io "$udid" screenshot "$SHOTS/1-phone-$1.png"
  }
  xcrun simctl ui "$udid" content_size accessibility-extra-large
  again large-text
  xcrun simctl ui "$udid" content_size large
  xcrun simctl ui "$udid" appearance dark
  again dark
  if crashed; then exit 1; fi
fi
