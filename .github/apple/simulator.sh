# Shared by watch-smoke.sh and phone-tests.sh. Expects $SHOTS.
# shellcheck shell=bash

# newest_device SYSTEM FAMILY: prints the id and name of the newest device of the newest system here.
newest_device() {
  xcrun simctl list devices available -j | python3 -I -c '
import json, re, sys
system, family = sys.argv[1:]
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
' "$1" "$2"
}

start_device() {
  xcrun simctl bootstatus "$1" -b >/dev/null
  # Otherwise the first keyboard is covered by a lesson on sliding between keys.
  xcrun simctl spawn "$1" defaults write com.apple.keyboard.preferences DidShowContinuousPathIntroduction -bool true
}

bundle_of() {
  /usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' "$1/Info.plist"
}

reports=~/Library/Logs/DiagnosticReports
mkdir -p "$reports"
started=$(mktemp)

# Succeeds, and keeps the reports, if a MeshRouter app crashed since this script began.
crashed() {
  local found
  found=$(find "$reports" -name 'MeshRouter*' -newer "$started")
  [[ -n $found ]] || return 1
  while IFS= read -r report; do cp "$report" "$SHOTS"/; done <<<"$found"
  echo "::error::the app crashed: $(basename "$(head -1 <<<"$found")")"
}
