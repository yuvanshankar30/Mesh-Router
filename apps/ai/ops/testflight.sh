#!/bin/bash
# Puts MeshRouter for iPhone, with the Apple Watch app inside, on TestFlight.
#   testflight.sh check     say what is missing. Changes nothing and contacts nobody.
#   testflight.sh archive   build and sign the archive. Xcode talks to Apple to sign it.
#   testflight.sh upload    send that archive to App Store Connect, after you type yes.
# Needs a paid Apple Developer Program membership. See docs/guides/apple-release.md.
#
# Set these. None is stored in this repo.
#   MESHROUTER_APP_ID    your app id, such as com.example.meshrouter
#   MESHROUTER_TEAM      your 10-character Apple team id
#   MESHROUTER_GATE_URL  your site, such as https://meshrouter.example.com. Leave it out if you have
#                        none: the app then connects straight to your computers, without the Watch app
# MESHROUTER_BUILD_NUMBER is optional. Without it the build number is the UTC time, so it rises.
set -euo pipefail
export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer LANG=en_US.UTF-8

command=${1:-}
case "$command" in
  check | archive | upload) ;;
  *) echo "usage: testflight.sh check|archive|upload" >&2; exit 2 ;;
esac

ops="$(cd "$(dirname "$0")" && pwd)"
mobile="$(cd "$ops/../meshrouter/apps/mobile" && pwd)"
watch="$mobile/../watch"
work="$HOME/Library/Caches/MeshRouter-testflight"
archive="$work/MeshRouter.xcarchive"
node="$HOME/.nvm/versions/node/v26.15.1/bin"
export PATH="$node:$PATH"
export APP_VARIANT=production T3CODE_IOS_PERSONAL_TEAM=0 CI=1
app_id=${MESHROUTER_APP_ID:-} gate=${MESHROUTER_GATE_URL:-} team=${MESHROUTER_TEAM:-}
if [ -n "${MESHROUTER_SETTINGS:-}" ] || [ -f "$mobile/../../../settings.json" ]; then
  gate=$(node "$mobile/../../../gate/scripts/settings.mjs" get origin)
  app_id=$(node "$mobile/../../../gate/scripts/settings.mjs" get appBundleId)
fi
# With no website the app connects straight to your computers, and carries the example address. The
# Watch app has nothing to talk to then.
if [ -n "$gate" ]; then export MESHROUTER_GATE_URL=$gate
else unset MESHROUTER_GATE_URL; export MESHROUTER_NO_WATCH=1; fi
no_watch() { [ "${MESHROUTER_NO_WATCH:-}" = 1 ]; }
export MESHROUTER_APP_ID=$app_id
mkdir -p "$work"

stop() { echo "$1" >&2; exit 1; }
missing=0
ok() { echo "  ok       $1"; }
no() { echo "  MISSING  $1"; missing=$((missing + 1)); }

check_settings() {
  echo "Your settings"
  if [[ ! $app_id =~ ^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$ ]]; then
    no "MESHROUTER_APP_ID: set it to your own app id, such as com.yourname.meshrouter"
  elif [[ $app_id == com.example.* ]]; then
    no "MESHROUTER_APP_ID: com.example ids are placeholders; use your own"
  else ok "MESHROUTER_APP_ID"; fi
  if [ -z "$gate" ]; then
    ok "No website: the app connects straight to your computers, and the Watch app is left out"
  elif [[ ! $gate =~ ^https://[A-Za-z0-9.-]+(:[0-9]+)?$ ]]; then
    no "MESHROUTER_GATE_URL: set it to your site, https://host with nothing after it"
  elif [[ $gate =~ (^https://|\.)example\.(com|org|net)(:|$) ]]; then
    no "MESHROUTER_GATE_URL: that is the placeholder address; use your own site"
  else ok "MESHROUTER_GATE_URL"; fi
  if [[ $team =~ ^[A-Z0-9]{10}$ ]]; then ok "MESHROUTER_TEAM"
  else no "MESHROUTER_TEAM: your team id, from developer.apple.com/account > Membership details"; fi
}

check_tools() {
  echo "This Mac"
  local version sdks
  version=$(xcodebuild -version 2>/dev/null | awk 'NR==1 {print $2}') || version=
  # App Store Connect takes only builds made with Xcode 26 or later.
  if [ "${version%%.*}" -ge 26 ] 2>/dev/null; then ok "Xcode $version"
  else no "Xcode 26 or later in /Applications"; fi
  sdks=$(xcodebuild -showsdks 2>/dev/null) || sdks=
  if grep -q -- '-sdk iphoneos' <<<"$sdks"; then ok "iOS SDK"
  else no "iOS platform: Xcode > Settings > Components"; fi
  if no_watch; then :
  elif grep -q -- '-sdk watchos' <<<"$sdks"; then ok "watchOS SDK"
  else no "watchOS platform: Xcode > Settings > Components"; fi
  if [ -x "$node/node" ]; then ok "Node 26.15.1"; else no "Node: nvm install 26.15.1"; fi
  if [ -x "$mobile/node_modules/.bin/expo" ]; then ok "Packages"
  else no "Packages: run pnpm install in apps/ai/meshrouter"; fi
  if command -v pod >/dev/null; then ok "CocoaPods"; else no "CocoaPods: brew install cocoapods"; fi

  # Xcode keeps the teams of the signed-in Apple Accounts. Only the free or paid fact is read out.
  local account
  account=$(defaults export com.apple.dt.Xcode - 2>/dev/null | python3 -I -c '
import plistlib, sys
wanted = sys.argv[1]
found = plistlib.loads(sys.stdin.buffer.read()).get("IDEProvisioningTeamByIdentifier", {})
teams = [t for group in found.values() for t in group]
if wanted: teams = [t for t in teams if t.get("teamID") == wanted]
if not teams: print("none")
elif any(not t.get("isFreeProvisioningTeam") for t in teams): print("paid")
else: print("free")' "$team" 2>/dev/null) || account=none
  case "$account${team:+ team}" in
    "paid team") ok "Xcode is signed in to your paid team" ;;
    "free team") no "Paid Apple Developer Program: MESHROUTER_TEAM is a free Personal Team" ;;
    "none team") no "Xcode > Settings > Apple Accounts: no account with team MESHROUTER_TEAM" ;;
    paid) ok "Xcode has a paid team (set MESHROUTER_TEAM to choose it)" ;;
    free) no "Paid Apple Developer Program: Xcode has only a free Personal Team" ;;
    *) no "Xcode > Settings > Apple Accounts: add your Apple Account" ;;
  esac
}

# Reads the settings the native project would be made from, without making it.
check_app() {
  echo "The app's settings"
  if [ ! -x "$mobile/node_modules/.bin/expo" ] || [ ! -x "$node/node" ]; then
    no "Not checked: needs Node and packages"
    return
  fi
  if ! (cd "$mobile" && node_modules/.bin/expo config --type introspect --json) \
    >"$work/config.json" 2>"$work/config.log"; then
    no "The app's config does not load. See $work/config.log"
    return
  fi
  local out
  out=$(python3 -I - "$work/config.json" "$watch" "$mobile" <<'PY'
import json, plistlib, subprocess, sys

config = json.load(open(sys.argv[1]))
watch, mobile = sys.argv[2], sys.argv[3]
ios = config["ios"]
info, rights = ios["infoPlist"], ios.get("entitlements", {})
watch_info = plistlib.load(open(watch + "/Info.plist", "rb"))

def say(good, text, fix=""):
    print(("  ok       " + text) if good else ("  MISSING  " + text + (": " + fix if fix else "")))

say(bool(config.get("version")) and bool(ios.get("buildNumber")),
    "Version %s; the iPhone app, extensions and watch app share it and one build number"
    % config.get("version"))
for key, what in [("NSMicrophoneUsageDescription", "microphone"),
                  ("NSCameraUsageDescription", "camera"),
                  ("NSPhotoLibraryUsageDescription", "photo library"),
                  ("NSPhotoLibraryAddUsageDescription", "saving to photos"),
                  ("NSLocalNetworkUsageDescription", "local network"),
                  ("NSFaceIDUsageDescription", "Face ID")]:
    say(bool(info.get(key)), "Permission text: " + what, "add " + key)
say(bool(watch_info.get("NSMicrophoneUsageDescription")), "Permission text: watch microphone")
for name, plist in [("iPhone", info), ("Watch", watch_info)]:
    say(plist.get("ITSAppUsesNonExemptEncryption") is False, name + " export compliance setting")
say(bool(ios.get("privacyManifests")), "iPhone privacy manifest")
try:
    plistlib.load(open(watch + "/PrivacyInfo.xcprivacy", "rb"))
    say(True, "Watch privacy manifest")
except Exception:
    say(False, "Watch privacy manifest")
say("aps-environment" in rights, "Push notifications capability")
say(bool(rights.get("com.apple.security.application-groups")), "App group (widgets, sharing)")
for name, path in [("iPhone", mobile + "/" + ios["icon"]),
                   ("Watch", watch + "/Assets.xcassets/AppIcon.appiconset/icon.png")]:
    shown = subprocess.run(["sips", "-g", "pixelWidth", "-g", "pixelHeight", "-g", "hasAlpha", path],
                           capture_output=True, text=True).stdout.split()
    say("1024" == shown[shown.index("pixelWidth:") + 1] == shown[shown.index("pixelHeight:") + 1]
        and shown[shown.index("hasAlpha:") + 1] == "no",
        name + " icon is 1024 x 1024 without transparency")
PY
) || { no "Could not read the app's settings"; return; }
  echo "$out"
  missing=$((missing + $(grep -c '^  MISSING' <<<"$out" || true)))
}

run_check() {
  missing=0
  check_settings
  check_tools
  check_app
  echo "Only you can do these, and this script cannot see them"
  echo "  -        Accept Apple's agreements (developer.apple.com and App Store Connect)"
  echo "  -        Create the app record in App Store Connect with your app id"
  if [ "$missing" -eq 0 ]; then echo "Nothing is missing here."; return 0; fi
  echo "$missing missing."
  return 1
}

plist_value() { /usr/libexec/PlistBuddy -c "Print :$2" "$1/Info.plist" 2>/dev/null || true; }

# Every bundle in the archive must carry the app's version and build number.
verify_archive() {
  local app="$archive/Products/Applications/MeshRouter.app" version number bundle
  [ -d "$app" ] || stop "The archive has no MeshRouter.app."
  [ "$(ls "$archive/Products")" = Applications ] && [ "$(ls "$archive/Products/Applications")" = MeshRouter.app ] \
    || stop "The archive holds more than the app, so App Store Connect would not take it."
  local watch_app="$app/Watch/MeshRouterWatch.app"
  if no_watch; then
    [ ! -d "$watch_app" ] || stop "The archive has a watch app, which needs a website."
    watch_app=
  else [ -d "$watch_app" ] || stop "The watch app is missing from the archive."; fi
  [ -d "$app/PlugIns/MeshRouterKeyboard.appex" ] || stop "The keyboard is missing from the archive."
  version=$(plist_value "$app" CFBundleShortVersionString)
  number=$(plist_value "$app" CFBundleVersion)
  for bundle in "$app"/PlugIns/*.appex ${watch_app:+"$watch_app"}; do
    [ "$(plist_value "$bundle" CFBundleShortVersionString)" = "$version" ] &&
      [ "$(plist_value "$bundle" CFBundleVersion)" = "$number" ] ||
      stop "$(basename "$bundle") does not have version $version ($number)."
  done
  for bundle in "$app" "$app"/PlugIns/*.appex ${watch_app:+"$watch_app"}; do
    [ -f "$bundle/PrivacyInfo.xcprivacy" ] || stop "$(basename "$bundle") has no privacy manifest."
  done
  for bundle in "$app" ${watch_app:+"$watch_app"}; do
    [ "$(plist_value "$bundle" MeshRouterGateURL)" = "${gate:-https://meshrouter.example.com}" ] ||
      stop "$(basename "$bundle") does not use MESHROUTER_GATE_URL."
  done
  [ "$(plist_value "$app" CFBundleIdentifier)" = "$app_id" ] ||
    stop "The archive is for another app id than MESHROUTER_APP_ID."
  echo "Archive: version $version, build $number"
}

case "$command" in
  check) run_check ;;

  archive)
    run_check || stop "Nothing was built. Fix the lines marked MISSING."
    [ -z "$gate" ] || "$ops/check-gate.sh" "$gate" || stop "Nothing was built."
    export MESHROUTER_BUILD_NUMBER=${MESHROUTER_BUILD_NUMBER:-$(date -u +%Y%m%d%H%M)}
    cd "$mobile"
    rm -rf "$archive"
    echo "Preparing the project..."
    node_modules/.bin/expo prebuild --platform ios --no-install --clean >"$work/build.log" 2>&1 &&
      pod install --project-directory=ios >>"$work/build.log" 2>&1 ||
      stop "That failed. See $work/build.log"
    echo "Archiving. This takes 10 to 30 minutes..."
    xcodebuild -workspace ios/MeshRouter.xcworkspace -scheme MeshRouter -configuration Release \
      -destination "generic/platform=iOS" -derivedDataPath "$work/build" -archivePath "$archive" \
      -allowProvisioningUpdates DEVELOPMENT_TEAM="$team" CODE_SIGN_STYLE=Automatic \
      archive >>"$work/build.log" 2>&1 ||
      { grep -E "error:" "$work/build.log" | sort -u | head -8 >&2; stop "See $work/build.log"; }
    verify_archive
    echo "Next: testflight.sh upload"
    ;;

  upload)
    check_settings
    [ "$missing" -eq 0 ] || stop "Nothing was uploaded. Fix the lines marked MISSING."
    [ -d "$archive" ] || stop "Run testflight.sh archive first."
    verify_archive
    [ -t 0 ] || stop "Run upload in a terminal: it asks you to type yes."
    echo "This sends $app_id to App Store Connect. An uploaded build number cannot be used again."
    read -r -p "Type yes to upload: " answer
    [ "$answer" = yes ] || stop "Nothing was uploaded."
    options="$work/ExportOptions.plist"
    cat >"$options" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>upload</string>
  <key>signingStyle</key><string>automatic</string>
  <key>teamID</key><string>$team</string>
  <key>manageAppVersionAndBuildNumber</key><false/>
  <key>uploadSymbols</key><true/>
</dict>
</plist>
PLIST
    rm -rf "$work/export"
    xcodebuild -exportArchive -archivePath "$archive" -exportPath "$work/export" \
      -exportOptionsPlist "$options" -allowProvisioningUpdates >"$work/upload.log" 2>&1 ||
      { grep -E "error" "$work/upload.log" | sort -u | head -8 >&2; stop "See $work/upload.log"; }
    echo "Uploaded. App Store Connect processes the build before TestFlight shows it."
    ;;
esac
