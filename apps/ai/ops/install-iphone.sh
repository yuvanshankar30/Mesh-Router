#!/bin/bash
# Builds MeshRouter for the connected iPhone, with the Apple Watch app inside, and installs it.
#   install-iphone.sh           build and install
#   install-iphone.sh check     only say what is still missing
# Needs an Apple ID in Xcode > Settings > Apple Accounts. With a free Apple ID the app opens for
# 7 days; run this again to renew it. Set MESHROUTER_TEAM if the Apple ID has several teams.
set -euo pipefail
export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer LANG=en_US.UTF-8
unset MESHROUTER_GATE_URL MESHROUTER_APP_BUNDLE_ID # Always the site in the settings.
mobile="$(cd "$(dirname "$0")/../meshrouter/apps/mobile" && pwd)"
work="$HOME/Library/Caches/MeshRouter-iphone"
mkdir -p "$work"
node="$HOME/.nvm/versions/node/v26.15.1/bin"
export PATH="$node:$PATH"
stop() { echo "$1" >&2; exit 1; }
setting() { "$node/node" "$mobile/../../../gate/scripts/settings.mjs" get "$1"; }

team=${MESHROUTER_TEAM:-$(defaults export com.apple.dt.Xcode - | python3 -c '
import plistlib, sys
found = plistlib.loads(sys.stdin.buffer.read()).get("IDEProvisioningTeamByIdentifier", {})
teams = {t["teamID"]: t for group in found.values() for t in group}
paid = [i for i, t in teams.items() if not t.get("isFreeProvisioningTeam")]
print((paid or list(teams) or [""])[0])')}
[ -n "$team" ] || stop "Add your Apple ID first: Xcode > Settings > Apple Accounts > +"

xcrun devicectl list devices --json-output "$work/devices.json" >/dev/null
phone=$(python3 - "$work/devices.json" <<'PY'
import json, sys
for d in json.load(open(sys.argv[1]))["result"]["devices"]:
    if d["hardwareProperties"].get("deviceType") != "iPhone": continue
    if d["hardwareProperties"].get("reality") == "simulated": continue
    if d["connectionProperties"].get("pairingState") != "paired": continue
    print(d["hardwareProperties"]["udid"]); break
PY
)
[ -n "$phone" ] || stop "Connect your iPhone with a cable, unlock it and tap Trust."
[ -x "$node/node" ] || stop "Node 26.15.1 is missing: nvm install 26.15.1"
[ -x "$mobile/node_modules/.bin/expo" ] || stop "Packages are missing: run pnpm install in apps/ai/meshrouter"
site=$(setting origin)
bundle=$(setting appBundleId)
echo "Apple team and iPhone found. The app will use $site."
[ "${1:-}" != check ] || exit 0

export APP_VARIANT=production T3CODE_IOS_PERSONAL_TEAM=1 CI=1
export T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID=$bundle
cd "$mobile"
echo "Preparing the project..."
node_modules/.bin/expo prebuild --platform ios --no-install --clean >"$work/build.log" 2>&1 \
  && pod install --project-directory=ios >>"$work/build.log" 2>&1 \
  || stop "That failed. See $work/build.log"
gate=$(/usr/libexec/PlistBuddy -c "Print :MeshRouterGateURL" ios/MeshRouter/Info.plist)
[ "$gate" = "$site" ] || stop "The app would use $gate, not $site."
echo "Building. The first time takes 10 to 20 minutes..."
xcodebuild -workspace ios/MeshRouter.xcworkspace -scheme MeshRouter -configuration Release \
  -destination "id=$phone" -derivedDataPath "$work/build" -allowProvisioningUpdates \
  -allowProvisioningDeviceRegistration DEVELOPMENT_TEAM="$team" CODE_SIGN_STYLE=Automatic \
  DEBUG_INFORMATION_FORMAT=dwarf build >>"$work/build.log" 2>&1 \
  || { grep -E "error:" "$work/build.log" | sort -u | head -8 >&2; stop "See $work/build.log"; }
app="$work/build/Build/Products/Release-iphoneos/MeshRouter.app"
[ -d "$app/Watch/MeshRouterWatch.app" ] || stop "The watch app is missing from the build."
gate=$(/usr/libexec/PlistBuddy -c "Print :MeshRouterGateURL" "$app/Watch/MeshRouterWatch.app/Info.plist")
[ "$gate" = "$site" ] || stop "The watch app would use $gate, not $site."
xcrun devicectl device install app --device "$phone" "$app" >>"$work/build.log" 2>&1 \
  || stop "Couldn't install it. Unlock the iPhone and try again. See $work/build.log"
echo "Installed. If the iPhone says the developer isn't trusted, open Settings > General >"
echo "VPN & Device Management and trust your Apple ID. The watch app follows in the Watch app."
