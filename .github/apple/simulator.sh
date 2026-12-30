# Shared by watch-smoke.sh and phone-tests.sh. Expects $SHOTS.
# shellcheck shell=bash
mkdir -p "$SHOTS"
work=$(mktemp -d)
created=''

clean_up() {
  [[ -z $created ]] || xcrun simctl delete "$created" || true
  rm -rf "${work:?}"
}
trap clean_up EXIT

# newest_device SYSTEM FAMILY: prints the name of the newest device of the newest system here.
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
            found.append(([int(n) for n in version[1].split("-")], number, device["name"].endswith("Pro"), device["name"]))
if not found:
    sys.exit("No %s simulator on this Mac." % family)
print(max(found)[3])
' "$1" "$2"
}

# new_simulator DEVICE: starts a new one, so that nothing from before is on it, as $created.
new_simulator() {
  echo "Simulator: $1"
  created=$(xcrun simctl create "MeshRouter tests" "$1")
  xcrun simctl bootstatus "$created" -b >/dev/null
}

bundle_of() {
  /usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' "$1/Info.plist"
}

reports=~/Library/Logs/DiagnosticReports
mkdir -p "$reports"
touch "$work/started"

# Succeeds, and keeps the reports, if a MeshRouter app crashed in a simulator since this script began.
crashed() {
  local found
  found=$(find "$reports" -name 'MeshRouter*' -newer "$work/started" -exec grep -l CoreSimulator {} +) || true
  [[ -n $found ]] || return 1
  while IFS= read -r report; do cp "$report" "$SHOTS"/; done <<<"$found"
  echo "::error::the app crashed: $(basename "$(head -1 <<<"$found")")"
}
