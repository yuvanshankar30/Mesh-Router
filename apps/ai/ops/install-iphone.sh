#!/bin/bash
# Builds MeshRouter for your own iPhone, with its keyboard and Apple Watch app inside, and installs
# it. A free Apple ID is enough. In plain words, step by step: docs/guides/install-iphone.md
#   install-iphone.sh            check, build, install and open
#   install-iphone.sh check      only say what is still missing
#   install-iphone.sh build      build and sign without a phone, so that the install is quick later
#   install-iphone.sh rehearse   build and check the app without a phone, Apple ID or signing
#
# Set these the first time. After an install they are remembered on this Mac, outside this repo.
#   MESHROUTER_GATE_URL  your site, such as https://meshrouter.example.com. Leave it out if you have
#                        none: the iPhone and Watch apps then connect straight to your computers.
#                        To stop using a site that is remembered, set it to nothing: MESHROUTER_GATE_URL=
#   MESHROUTER_APP_ID    your app id, such as com.example.meshrouter. Keep the same one for good:
#                        another id is another app, without your chats and sign-in.
#   MESHROUTER_TEAM      only if Xcode has several teams
# For one run only, never remembered:
#   MESHROUTER_SITE_LATER=1  install although the site can't connect the app yet
#   MESHROUTER_KEEP_PROJECT=1  build the project as it was made last, which is quicker.
#                        Not for the weekly renewal: whether Xcode makes new profiles in a kept
#                        project has not been tried
#   MESHROUTER_NO_WATCH=1    leave the Watch app out, if Apple refuses to sign it
#
# It never asks for a password. Xcode has the Apple ID. With a free one the app opens for 7 days;
# run this again to renew it.
set -euo pipefail
export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer LANG=en_US.UTF-8

command=${1:-install}
case "$command" in
  install | check | build | rehearse) ;;
  *) echo "usage: install-iphone.sh [check|build|rehearse]" >&2; exit 2 ;;
esac

ops="$(cd "$(dirname "$0")" && pwd)"
mobile="$(cd "$ops/../meshrouter/apps/mobile" && pwd)"
work="$HOME/Library/Caches/MeshRouter-iphone"
# Shared by a rehearsal and an install, so the second one is quicker.
built="$work/rehearsal/build"
saved="$HOME/Library/Application Support/MeshRouter/iphone-install.txt"
log="$work/build.log"
# Says how the project was made last: with the Watch app or not, and for which website.
made="$work/project-made-for"
node="$HOME/.nvm/versions/node/v26.15.1/bin"
export PATH="$node:$PATH"
mkdir -p "$work"

stop() { echo "$1" >&2; exit 1; }
missing=0
ok() { echo "  ok       $1"; }
no() { echo "  MISSING  $1"; missing=$((missing + 1)); }
note() { echo "  note     $1"; }
remembered() { sed -n "s/^$1=//p" "$saved" 2>/dev/null | head -1; }

# A hosted copy's settings file, when there is one, names the site and the app id.
setting() { node "$ops/../gate/scripts/settings.mjs" get "$1"; }
if [ -n "${MESHROUTER_SETTINGS:-}" ] || [ -f "$ops/../settings.json" ]; then
  MESHROUTER_GATE_URL=$(setting origin)
  MESHROUTER_APP_ID=$(setting appBundleId)
fi

# Set to nothing means no website, whatever is remembered.
gate=${MESHROUTER_GATE_URL-$(remembered site || true)}
gate=${gate%/}
app_id=${MESHROUTER_APP_ID:-$(remembered app || true)}
if [ "$command" = rehearse ]; then
  gate=${gate:-https://meshrouter.example.com}
  app_id=${app_id:-com.example.meshrouter}
fi
# No website: an empty setting must not reach the build.
[ -n "$gate" ] || unset MESHROUTER_GATE_URL
team='' phone='' watch=''

check_settings() {
  echo "Your settings"
  local before
  if [[ ! $app_id =~ ^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$ ]]; then
    no "MESHROUTER_APP_ID: set it to your app id, such as com.yourname.meshrouter"
  elif [[ $app_id == com.example.* ]] && [ "$command" != rehearse ]; then
    no "MESHROUTER_APP_ID: com.example ids are placeholders; use your own"
  else ok "App id $app_id"; fi
  before=$(remembered app || true)
  if [ -n "$before" ] && [ "$before" != "$app_id" ] && [ "$command" != rehearse ]; then
    no "This Mac installed $before before. $app_id would be a second, empty app. Use $before."
    echo "           If you do want a second app, delete $saved first."
  fi
  if [ -z "$gate" ]; then
    ok "No website: the apps connect straight to your computers"
  elif [[ ! $gate =~ ^https://[A-Za-z0-9.-]+(:[0-9]+)?$ ]]; then
    no "MESHROUTER_GATE_URL: set it to your site, https://host with nothing after it"
  elif [[ $gate =~ (^https://|\.)example\.(com|org|net)(:|$) ]] && [ "$command" != rehearse ]; then
    no "MESHROUTER_GATE_URL: that is the placeholder address; use your own site"
  else ok "Site $gate"; fi
}

check_mac() {
  echo "This Mac"
  local version sdks free need=20
  version=$(xcodebuild -version 2>/dev/null | awk 'NR==1 {print $2}') || version=
  if [ "${version%%.*}" -ge 26 ] 2>/dev/null; then ok "Xcode $version"
  else no "Xcode 26 or later: install it from the App Store, open it once and accept its licence"; fi
  sdks=$(xcodebuild -showsdks 2>/dev/null) || sdks=
  if grep -q -- '-sdk iphoneos' <<<"$sdks"; then ok "iOS parts of Xcode"
  else no "iOS parts: Xcode > Settings > Components > iOS > Get"; fi
  if [ "${MESHROUTER_NO_WATCH:-}" = 1 ]; then :
  elif grep -q -- '-sdk watchos' <<<"$sdks"; then ok "watchOS parts of Xcode"
  else no "watchOS parts: Xcode > Settings > Components > watchOS > Get"; fi
  if [ -x "$node/node" ]; then ok "Node 26.15.1"; else no "Node: run nvm install 26.15.1"; fi
  if [ -x "$mobile/node_modules/.bin/expo" ]; then ok "Packages"
  else no "Packages: run pnpm install in $(cd "$mobile/../.." && pwd)"; fi
  if command -v pod >/dev/null; then ok "CocoaPods"; else no "CocoaPods: run brew install cocoapods"; fi
  # A build that is already there is reused, so less is needed.
  [ ! -d "$built/Build/Products" ] || need=8
  free=$(df -g "$work" | awk 'NR==2 {print $4}')
  if [ "$free" -ge "$need" ] 2>/dev/null; then ok "$free GB free"
  else no "Disk space: $free GB free, $need GB needed. Empty the Bin or delete large files"; fi
}

# Prints "ok ID", "none", "waiting" (an Apple ID without teams yet), "changed", or "several" and
# one line per team. Reads no email address or password.
find_team() {
  defaults export com.apple.dt.Xcode - 2>/dev/null | python3 -I -c '
import plistlib, sys
wanted, before = sys.argv[1], sys.argv[2]
try: prefs = plistlib.loads(sys.stdin.buffer.read())
except Exception: prefs = {}
groups = prefs.get("IDEProvisioningTeamByIdentifier", {}).values()
teams = {t["teamID"]: t for group in groups for t in group if t.get("teamID")}
lists = prefs.get("DVTDeveloperAccountManagerAppleIDLists", {})
if wanted: print("ok " + wanted if wanted in teams else "none")
elif before: print("ok " + before if before in teams else "changed")
elif len(teams) == 1: print("ok " + next(iter(teams)))
elif teams:
    print("several")
    for i, t in teams.items():
        kind = "free" if t.get("isFreeProvisioningTeam") else "paid"
        print("           MESHROUTER_TEAM=%s  %s (%s)" % (i, t.get("teamName", ""), kind))
else: print("waiting" if any(lists.values()) else "none")
' "${MESHROUTER_TEAM:-}" "$(remembered team || true)"
}

# The team ids of the Apple Development certificates in the keychain: the unit (OU) of each. A
# certificate is public; no key or password is read.
certificate_teams() {
  security find-certificate -a -c "Apple Development" -p 2>/dev/null | python3 -I -c '
import re, subprocess, sys
seen = []
for one in re.findall("-----BEGIN CERTIFICATE-----.*?-----END CERTIFICATE-----", sys.stdin.read(), re.S):
    read = subprocess.run(["openssl", "x509", "-noout", "-subject", "-nameopt", "multiline", "-checkend", "0"],
                          input=one + "\n", capture_output=True, text=True)
    unit = re.search(r"organizationalUnitName\s*=\s*([A-Z0-9]{10})\s*$", read.stdout, re.M)
    if read.returncode == 0 and unit and unit[1] not in seen: seen.append(unit[1])
print("\n".join(seen))'
}

# For when Xcode's settings can't be read: mostly macOS's settings service is stuck. Xcodebuild then says
# itself whether the account works.
team_without_settings() {
  local teams
  defaults read -g AppleLocale >/dev/null 2>&1 ||
    note "The settings service of macOS does not answer. Restarting the Mac repairs it"
  team=${MESHROUTER_TEAM:-$(remembered team || true)}
  if [ -n "$team" ]; then ok "Team given; not checked"; return; fi
  teams=$(certificate_teams) || teams=
  if [ -z "$teams" ]; then
    no "Signing certificate. Make one: Xcode > Settings > Apple Accounts > your Apple ID > Manage
           Certificates > + > Apple Development > Done"
  elif [ "$(grep -c . <<<"$teams")" -gt 1 ]; then
    no "Several teams. Put the one you want in front of the command and keep to it:"
    sed 's/^/           MESHROUTER_TEAM=/' <<<"$teams"
  else team=$teams; ok "Team found from your signing certificate"; fi
}

check_account() {
  echo "Your Apple ID"
  local found
  if ! defaults read com.apple.dt.Xcode >/dev/null 2>&1; then team_without_settings; return; fi
  found=$(find_team) || found=none
  # Xcode can take long to save its teams. A certificate names the team too.
  case "$found" in
    waiting | none) if [ -n "$(certificate_teams)" ]; then team_without_settings; return; fi ;;
  esac
  case "$found" in
    ok\ *) team=${found#ok }; ok "Xcode is signed in" ;;
    waiting) no "Xcode has your Apple ID but no team yet: open Xcode > Settings > Apple Accounts, click
           your Apple ID and wait until Personal Team shows. Accept what Apple asks" ;;
    changed) no "Xcode is no longer signed in to the Apple ID that installed this app. Add that one again
           in Xcode > Settings > Apple Accounts. Another Apple ID can't update the app" ;;
    several*) no "Several teams. Put the one you want in front of the command and keep to it:"
      echo "${found#several?}" ;;
    *) no "Apple ID in Xcode: open Xcode > Settings > Apple Accounts > + > Apple Account, and sign in
           there. A free one is enough. Never type its password in this window" ;;
  esac
}

check_site() {
  [ -n "$gate" ] || return 0
  echo "Your site"
  local said
  if [[ ! $gate =~ ^https:// ]]; then note "Not checked: no address"; return; fi
  if said=$("$ops/check-gate.sh" "$gate" 2>&1); then ok "Ready to connect the app with a code"
  elif [ "${MESHROUTER_SITE_LATER:-}" = 1 ]; then
    note "Your site can't connect the app yet. Update it, then sign in in the app"
  else no "$said"; fi
}

# One line per real iPhone or Watch: kind, udid, paired, reachable, developer mode, system version.
list_devices() {
  xcrun devicectl list devices --json-output "$work/devices.json" >/dev/null 2>&1 || return 1
  python3 -I - "$work/devices.json" <<'PY'
import json, sys

def find(tree, *names):
    """The first value with one of these names, at any depth. Xcode versions move them around."""
    for name in names:
        queue = [tree]
        while queue:
            node = queue.pop(0)
            if isinstance(node, dict):
                if node.get(name) is not None: return node[name]
                queue += node.values()
            elif isinstance(node, list): queue += node
    return None

for device in json.load(open(sys.argv[1]))["result"]["devices"]:
    kind = find(device, "productFamily", "deviceType")
    if kind not in ("iPhone", "appleWatch"): continue
    if "simulated" in (find(device, "fidelity"), find(device, "reality")): continue
    version = find(device, "osVersionNumber")
    if isinstance(version, dict): version = version.get("stringValue")
    developer = find(device, "developerModeStatus")
    if isinstance(developer, dict): developer = next(iter(developer), None)
    # "disconnected" only means idle; "unavailable" means out of reach.
    away = "unavailable" in (find(device, "tunnelState"),
                             device.get("properties", {}).get("connection", {}).get("state"))
    print(kind, find(device, "udid") or device["identifier"],
          "paired" if find(device, "pairingState") == "paired" else "unpaired",
          "away" if away else "here", str(developer or "unknown").lower(), version or "0")
PY
}

# "locked", "unlocked", or "unknown".
lock_state() {
  xcrun devicectl device info lockState --device "$1" --timeout 20 \
    --json-output "$work/lock.json" >/dev/null 2>&1 || { echo unknown; return; }
  python3 -I -c '
import json, sys
state = json.load(open(sys.argv[1])).get("result", {}).get("passcodeRequired")
print({True: "locked", False: "unlocked"}.get(state, "unknown"))' "$work/lock.json" 2>/dev/null || echo unknown
}

check_devices() {
  local devices phones kind udid paired reach developer version steps
  echo "Your iPhone"
  devices=$(list_devices) || { no "Xcode can't list devices: open Xcode once, then try again"; return; }
  phones=$(grep '^iPhone ' <<<"$devices" || true)
  # An iPhone that is here wins over one used earlier.
  if grep -q ' here ' <<<"$phones"; then phones=$(grep ' here ' <<<"$phones"); fi
  steps="Settings > Privacy & Security > Developer Mode > on > Restart. After the restart, unlock it"
  if [ -z "$phones" ]; then
    if ioreg -p IOUSB -w0 2>/dev/null | grep -q iPhone; then
      no "The cable works, but the iPhone doesn't trust this Mac yet: unlock it, tap Trust, type its
           passcode"
    else no "iPhone: connect it with a cable, unlock it and tap Trust. Still not found? Click it in
           Xcode > Open Developer Tool > Device Hub, then Pair"; fi
    return
  fi
  if [ "$(grep -c . <<<"$phones")" -gt 1 ]; then
    no "Several iPhones: leave only yours connected"
    return
  fi
  read -r kind udid paired reach developer version <<<"$phones"
  if [ "$paired" != paired ]; then no "Trust: unlock the iPhone, tap Trust and type its passcode"; return; fi
  if [ "$reach" = away ]; then no "iPhone out of reach: connect it with a cable and unlock it"; return; fi
  phone=$udid
  ok "iPhone connected"
  if [ "${version%%.*}" -ge 18 ] 2>/dev/null; then ok "iOS $version"
  else no "iOS $version is too old: the app needs iOS 18 or later"; fi
  case "$developer" in
    enabled) ok "Developer Mode" ;;
    disabled) no "Developer Mode on the iPhone: $steps
           and tap Enable" ;;
    *) note "Could not see if Developer Mode is on. It must be: $steps" ;;
  esac
  case "$(lock_state "$phone")" in
    unlocked) ok "Unlocked" ;;
    locked) no "The iPhone is locked: unlock it and keep it unlocked" ;;
    *) note "Could not see if the iPhone is unlocked. Unlock it" ;;
  esac

  [ "${MESHROUTER_NO_WATCH:-}" != 1 ] || return 0
  # The iPhone app does not need the Watch, so nothing here stops the install.
  echo "Your Apple Watch"
  devices=$(grep '^appleWatch .* paired here ' <<<"$devices" || true)
  if [ -z "$devices" ]; then
    note "No Watch found. No Watch? Ignore this. Else its app may not install this time: put the"
    echo "           Watch on and unlock it. In Xcode > Open Developer Tool > Device Hub click + > Pair"
    echo "           Nearby Device and follow the steps. Then run this command again"
    return
  fi
  read -r kind udid paired reach developer version <<<"$(head -1 <<<"$devices")"
  if ! [ "${version%%.*}" -ge 10 ] 2>/dev/null; then
    note "watchOS $version is too old: the Watch app needs watchOS 10 or later"
  elif [ "$developer" = disabled ]; then
    note "Developer Mode is off on the Watch, so its app can't open. On the Watch: Settings >"
    echo "           Privacy & Security > Developer Mode > on > Restart, then Turn On. Run this again after"
  else watch=$udid; ok "Watch connected, watchOS $version"; fi
}

run_check() {
  check_settings
  check_mac
  if [ "$command" != rehearse ]; then
    check_account
    if [ "$command" != build ]; then
      check_site
      check_devices
    fi
  fi
  if [ "$missing" -gt 0 ]; then
    echo
    stop "$missing missing. Nothing was built. Do what the MISSING lines say, then run the same command again."
  fi
}

# Known failures of Xcode and the iPhone, in plain words. The full text is in the log.
explain() {
  local out="$1"
  has() { grep -qiE "$1" "$out"; }
  if has "match the entitlements file's value for the com.apple.security.application-groups" ||
    { has 'No Accounts|No profiles for' && ! defaults read com.apple.dt.Xcode >/dev/null 2>&1; }; then
    # Seen with Xcode 27.3: xcodebuild makes the profiles without the app group, Xcode adds it.
    echo "Xcode itself has to make the signing files, once:"
    echo "  1. open $mobile/ios/MeshRouter.xcworkspace and choose your iPhone at the top."
    local targets="MeshRouter, MeshRouterKeyboard and MeshRouterWatch"
    [ "${MESHROUTER_NO_WATCH:-}" != 1 ] || targets="MeshRouter and MeshRouterKeyboard"
    echo "  2. Click MeshRouter at the top left, then Signing & Capabilities. For each of the targets"
    echo "     $targets: Team > your name (Personal Team)."
    echo "  3. Wait until no red text is left. Then run the same command again, with"
    echo "     MESHROUTER_KEEP_PROJECT=1 in front."
  elif has 'No Account for Team|Unable to log in with account|session has expired|No Accounts'; then
    echo "Xcode has to sign in again: Xcode > Settings > Apple Accounts, click your Apple ID, sign in."
  elif has "watchkitapp.*(profile|provision|device)|profile.*watchkitapp"; then
    echo "Apple did not sign the Watch app. To install only the iPhone app and keyboard for now, put"
    echo "MESHROUTER_NO_WATCH=1 in front of the same command."
  elif has 'cannot be registered to your development team|MismatchedApplicationIdentifier|does not match the installed'; then
    echo "The app id $app_id belongs to another Apple ID or team. Use the Apple ID you used before."
    echo "Don't delete the app from the iPhone: that also deletes its chats and sign-in."
  elif has 'maximum (number of )?App ID|App ID limit'; then
    echo "Apple's free limit of 10 app ids is reached. This app needs 3. Try again when the old ones end,"
    echo "at most 7 days from now."
  elif has 'maximum number of (installed )?apps|free developer (profile|account)'; then
    echo "The iPhone already has 3 apps from free Apple IDs. Delete another one, not MeshRouter."
  elif has 'maximum number of (registered )?(devices|iPhone)|device limit'; then
    echo "Apple's free limit of 3 devices is reached. Try again when the old ones end, at most 7 days."
  elif has 'maximum number of certificates'; then
    echo "Too many signing certificates: Xcode > Settings > Apple Accounts > your team > Manage"
    echo "Certificates. Delete an old Apple Development one there."
  elif has 'License Agreement|agreement.*(accept|updated)|PLA Update'; then
    echo "Apple has a new agreement: sign in at developer.apple.com/account, accept it, try again."
  elif has 'errSecInternalComponent|User interaction is not allowed'; then
    echo "macOS did not let Xcode use its signing key. Unlock this Mac, run the command again, and click"
    echo "Always Allow when macOS asks. It wants the password of this Mac, not of your Apple ID."
  elif has 'Developer Mode (is )?(disabled|not enabled)|enable Developer Mode'; then
    echo "Turn on Developer Mode: Settings > Privacy & Security > Developer Mode."
  elif has 'device (is|was) (passcode )?(locked|protected)|Unlock .* to continue|kAMDMobileImageMounterDeviceLocked'; then
    echo "The iPhone is locked. Unlock it and keep it unlocked."
  elif has 'No space left on device|not enough (disk|storage)|insufficient (storage|space)'; then
    echo "There is not enough free space on the Mac or the iPhone."
  elif has 'is not installed\. Please download|platform .* is not installed'; then
    echo "Xcode misses a part for your iPhone or Watch: Xcode > Settings > Components."
  elif has 'Communication with Apple failed|Internet connection appears to be offline|network connection was lost'; then
    echo "Apple could not be reached. Check the internet connection and try again."
  else
    grep -E "error:|ERROR:" "$out" | sort -u | head -8 || true
  fi
}
build_failed() { explain "$1" >&2; stop "The build failed, so nothing was installed. Everything is in $log"; }

prepare() {
  echo "Preparing the project..."
  export MESHROUTER_IOS_PERSONAL_TEAM_BUNDLE_ID=$app_id
  [ -z "$gate" ] || export MESHROUTER_GATE_URL=$gate
  # This leaves out what a free Apple ID can't sign: push, Sign in with Apple, and with them the
  # widgets and the share sheet. The normal build keeps them.
  export APP_VARIANT=production MESHROUTER_IOS_PERSONAL_TEAM=1 CI=1
  # Xcode shortens /private/tmp to /tmp, and the bundler then finds no files.
  export PROJECT_ROOT=$mobile
  cd "$mobile"
  local made_for="watch $gate"
  [ "${MESHROUTER_NO_WATCH:-}" != 1 ] || made_for="no-watch $gate"
  if [ "${MESHROUTER_KEEP_PROJECT:-}" = 1 ] && [ "$(cat "$made" 2>/dev/null || echo "watch $gate")" != "$made_for" ]; then
    echo "Making the project again: it was made for another website, or not with the same Watch choice. MESHROUTER_KEEP_PROJECT is ignored."
    MESHROUTER_KEEP_PROJECT=
  elif [ "${MESHROUTER_KEEP_PROJECT:-}" = 1 ]; then
    echo "Using the project as it is."
    : >"$log"
    return
  fi
  echo "$made_for" >"$made"
  # A server update leaves the iPhone app's packages as they were, so they are brought up to date here.
  (cd ../.. && pnpm install --frozen-lockfile) >"$log" 2>&1 \
    || stop "Getting the packages failed. Check the internet connection and run this again. Everything is in $log"
  # Higher each time, so that iOS sees an update.
  export MESHROUTER_BUILD_NUMBER=${MESHROUTER_BUILD_NUMBER:-$(date -u +%Y%m%d%H%M)}
  node_modules/.bin/expo prebuild --platform ios --no-install --clean >>"$log" 2>&1 \
    || stop "That failed. Everything is in $log"
  pod install --project-directory=ios >>"$log" 2>&1 \
    || stop "Getting the iPhone libraries failed. Check the internet connection and run this again. Everything is in $log"
}

# What a free Apple ID can sign, and that every part belongs to this app and site.
check_product() {
  # A build with no website carries the example address.
  python3 -I - "$1" "$app_id" "${gate:-https://meshrouter.example.com}" "$mobile" "$2" <<'PY' || stop "The app is not right, so it was not installed. Everything is in $log"
import os, plistlib, re, subprocess, sys

app, app_id, gate, mobile, signed = sys.argv[1:]
group = "group." + app_id
bad = []
def need(good, text):
    if not good: bad.append(text)

def info(path):
    with open(path + "/Info.plist", "rb") as file: return plistlib.load(file)

keyboard, watch = app + "/PlugIns/MeshRouterKeyboard.appex", app + "/Watch/MeshRouterWatch.app"
no_watch = os.environ.get("MESHROUTER_NO_WATCH") == "1"
for path, name in ((keyboard, "keyboard"),) if no_watch else ((keyboard, "keyboard"), (watch, "Watch app")):
    if not os.path.isdir(path): sys.exit("The %s is missing from the build." % name)
extensions = sorted(os.listdir(app + "/PlugIns"))
need(extensions == ["MeshRouterKeyboard.appex"], "Unexpected extensions, each uses up an app id: %s" % extensions)
main, keys = info(app), info(keyboard)
wrist = None if no_watch else info(watch)

for got, end in ((main, ""), (keys, ".keyboard"), (wrist, ".watchkitapp")):
    if not got: continue
    need(got["CFBundleIdentifier"] == app_id + end, "Wrong id: " + got["CFBundleIdentifier"])
    for key in ("CFBundleShortVersionString", "CFBundleVersion"):
        need(got[key] == main[key], "%s has another %s" % (got["CFBundleIdentifier"], key))
    need(got.get("NSMicrophoneUsageDescription"), got["CFBundleIdentifier"] + " has no microphone text")
for got in filter(None, (main, wrist)): need(got.get("MeshRouterGateURL") == gate, "The app would use another site")
need(main.get("NSCameraUsageDescription"), "The app has no camera text")
need("audio" in main.get("UIBackgroundModes", []), "The app can't record in the background")
need(no_watch or wrist.get("WKCompanionAppBundleIdentifier") == app_id, "The Watch app belongs to another iPhone app")
extension = keys["NSExtension"]
need(extension["NSExtensionPointIdentifier"] == "com.apple.keyboard-service", "The keyboard is no keyboard")
need(extension["NSExtensionAttributes"].get("RequestsOpenAccess") is True, "The keyboard can't ask for Full Access")
need(os.path.getsize(app + "/main.jsbundle") > 1_000_000, "The app's own code is missing")

# Signed: what the parts really ask for. Unsigned: what the project would ask for.
free = {"com.apple.security.application-groups", "keychain-access-groups", "application-identifier",
        "com.apple.developer.team-identifier", "get-task-allow"}
def rights(path, source):
    if signed == "signed":
        read = subprocess.run(["codesign", "-d", "--entitlements", "-", "--xml", path], capture_output=True)
        return plistlib.loads(read.stdout) if read.stdout else {}
    if not source: return {}
    text = open(source, encoding="utf8").read().replace("$(APP_GROUP_IDENTIFIER)", group)
    return plistlib.loads(re.sub(r"\$\(AppIdentifierPrefix\)", "TEAM.", text).encode())
for path, source, shares in ((app, mobile + "/ios/MeshRouter/MeshRouter.entitlements", True),
                             (keyboard, mobile + "/../keyboard/MeshRouterKeyboard.entitlements", True),
                             (watch, None, False)):
    if no_watch and path == watch: continue
    got, name = rights(path, source), os.path.basename(path)
    extra = sorted(set(got) - free)
    need(not extra, "%s asks for what a free Apple ID can't sign: %s" % (name, ", ".join(extra)))
    if shares:
        need(got.get("com.apple.security.application-groups") == [group], name + " has the wrong app group")
        need(any(one.endswith("." + group) for one in got.get("keychain-access-groups", [])),
             name + " can't share the Groq key")
if bad: sys.exit("\n".join(bad))
print("Checked: app, keyboard and %s, version %s (%s), iOS %s or later." % (
    "no Watch app" if no_watch else "Watch app, watchOS %s or later" % wrist["MinimumOSVersion"],
    main["CFBundleShortVersionString"], main["CFBundleVersion"], main["MinimumOSVersion"]))
PY
}

# A new profile lasts the full 7 days; Xcode would otherwise reuse one that is about to end. One made
# in the last day stays: Xcode may have made it for a shell that can't reach the Apple ID.
# Only those of this team and app, its keyboard and its watch app.
remove_old_profiles() {
  python3 -I - "$app_id" "$team" <<'PY'
import datetime, glob, os, plistlib, subprocess, sys
fresh = datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None) + datetime.timedelta(days=6)
app, team = sys.argv[1], sys.argv[2]
ids = {app, app + ".keyboard", app + ".watchkitapp"}
for folder in ("Library/Developer/Xcode/UserData/Provisioning Profiles",
               "Library/MobileDevice/Provisioning Profiles"):
    for path in glob.glob(os.path.join(os.path.expanduser("~"), folder, "*.mobileprovision")):
        read = subprocess.run(["security", "cms", "-D", "-i", path], capture_output=True)
        if read.returncode: continue
        info = plistlib.loads(read.stdout)
        name = info.get("Entitlements", {}).get("application-identifier", "")
        if info["ExpirationDate"] > fresh: continue
        # The team id, a dot, then the bundle id.
        if name.partition(".")[2] in ids and team in info.get("TeamIdentifier", []): os.remove(path)
PY
}

# Whether the signed parts of the last build name this iPhone. Then a build needs no iPhone.
phone_is_known() {
  python3 -I - "$1" "$phone" <<'PY'
import glob, os, plistlib, subprocess, sys
app, phone = sys.argv[1:]
paths = [app] + glob.glob(app + "/PlugIns/*.appex") + glob.glob(app + "/Watch/*.app")
for path in paths:
    read = subprocess.run(["security", "cms", "-D", "-i", path + "/embedded.mobileprovision"], capture_output=True)
    try: known = plistlib.loads(read.stdout).get("ProvisionedDevices", [])
    except Exception: sys.exit(1)
    if phone not in known: sys.exit(1)
PY
}

# Prints when the app stops opening. Exits with 3 if the Watch is not in the Watch app's profile.
read_profiles() {
  python3 -I - "$1" "$watch" <<'PY'
import datetime, os, plistlib, subprocess, sys
app, watch = sys.argv[1:]
ends, watches = [], None
for part in ("", "PlugIns/MeshRouterKeyboard.appex/", "Watch/MeshRouterWatch.app/"):
    if part and not os.path.isdir(f"{app}/{part}"): continue
    path = f"{app}/{part}embedded.mobileprovision"
    read = subprocess.run(["security", "cms", "-D", "-i", path], capture_output=True)
    try:
        profile = plistlib.loads(read.stdout)
        ends.append(profile["ExpirationDate"])
        if part.startswith("Watch"): watches = profile.get("ProvisionedDevices", [])
    except Exception:
        ends.append(None)
if None in ends:
    print("It opens until an end date unknown: a signing profile could not be read.")
else:
    end = min(ends).replace(tzinfo=datetime.timezone.utc).astimezone()
    print(f"It opens until {end:%A %d %B %Y, %H:%M}. Run the same command again before or after then.")
sys.exit(3 if watch and watches is not None and watch not in watches else 0)
PY
}

# Waits for the person, or gives up at once if nobody is at the keyboard.
again() {
  echo "$1"
  [ -t 0 ] || return 1
  read -r -p "Press Return to try again, or Control-C to stop. " _
}

# Only an archive strips by itself. Without DEPLOYMENT_POSTPROCESSING a quarter of the app is names of functions.
build() { # settings for xcodebuild
  caffeinate -i xcodebuild -workspace ios/MeshRouter.xcworkspace -configuration Release \
    -derivedDataPath "$built" DEBUG_INFORMATION_FORMAT=dwarf \
    DEPLOYMENT_POSTPROCESSING=YES "$@" build >>"$log" 2>&1
}

# In one piece, so that bash has read all of it before a build of 20 minutes.
main() {
run_check
app="$built/Build/Products/Release-iphoneos/MeshRouter.app"
case "$command" in
  check)
    echo
    echo "Everything needed is there."
    exit 0
    ;;
  rehearse)
    work="$work/rehearsal"
    log="$work/build.log"
    mkdir -p "$work"
    prepare
    rm -rf "$app"
    echo "Building without signing (10 to 20 minutes)..."
    build -scheme MeshRouter -destination generic/platform=iOS CODE_SIGNING_ALLOWED=NO \
      || build_failed "$log"
    check_product "$app" unsigned
    echo "Not installed: this was a rehearsal. The app is $app"
    exit 0
    ;;
esac

prepare
# The same destination as the last build, or Xcode builds more than what changed.
to="id=$phone"
if [ "$command" = build ] || { [ "${MESHROUTER_KEEP_PROJECT:-}" = 1 ] && phone_is_known "$app"; }; then
  to=generic/platform=iOS
fi
remove_old_profiles
signing=(-allowProvisioningUpdates -allowProvisioningDeviceRegistration DEVELOPMENT_TEAM="$team"
  CODE_SIGN_STYLE=Automatic)
[ "$command" != build ] && [ "${MESHROUTER_KEEP_PROJECT:-}" = 1 ] || rm -rf "$app"
if [ -n "$watch" ]; then
  # The Watch app opens only on a Watch that Apple knows. Building for the iPhone names the iPhone.
  echo "Telling Apple about your Watch..."
  build -scheme MeshRouterWatch -destination "id=$watch" -destination-timeout 60 "${signing[@]}" \
    || echo "That did not work. The iPhone goes on; the Watch is checked again at the end."
fi
echo "Building. The first time takes 10 to 20 minutes. macOS may ask to use a signing key: type the"
echo "password of this Mac and click Always Allow."
marks=$(wc -c <"$log")
build -scheme MeshRouter -destination "$to" -destination-timeout 60 "${signing[@]}" || {
  # Without the Apple ID, what Xcode itself signed with before can still be enough.
  tail -c "+$((marks + 1))" "$log" | grep -q "error: No Account" &&
    echo "The Apple ID can't be reached from here. Trying with what Xcode already made..." &&
    marks=$(wc -c <"$log") &&
    build -scheme MeshRouter -destination "$to" -destination-timeout 60 \
      DEVELOPMENT_TEAM="$team" CODE_SIGN_STYLE=Automatic
} || {
  # Only this build's lines: a Watch problem above must not be taken for this one.
  tail -c "+$((marks + 1))" "$log" >"$work/build-end.log"
  build_failed "$work/build-end.log"
}
check_product "$app" signed
if [ "$command" = build ]; then
  read_profiles "$app"
  echo "Built and signed, not installed. To install: connect the iPhone and run this command with"
  echo "MESHROUTER_KEEP_PROJECT=1 in front and without the word build."
  exit 0
fi

echo "Installing. Keep the iPhone unlocked."
until xcrun devicectl device install app --device "$phone" "$app" >"$work/install.log" 2>&1; do
  cat "$work/install.log" >>"$log"
  explain "$work/install.log"
  again "The iPhone did not take the app. Unlock it and check the cable." \
    || stop "Not installed. Run the same command again. Everything is in $log"
done
mkdir -p "$(dirname "$saved")"
printf 'site=%s\napp=%s\nteam=%s\n' "$gate" "$app_id" "$team" >"$saved"
echo "Installed on the iPhone."
known=yes
read_profiles "$app" || known=no

if [ -n "$watch" ] && [ "$known" = yes ] &&
  xcrun devicectl device install app --device "$watch" "$app/Watch/MeshRouterWatch.app" >>"$log" 2>&1; then
  echo "Installed on the Watch."
elif [ "$known" = no ]; then
  echo "The Watch app can't open yet: Apple has not been told about your Watch. Keep the Watch unlocked"
  echo "near the iPhone and run the same command again."
elif [ -d "$app/Watch" ]; then
  echo "Watch: open the Watch app on the iPhone, scroll down to MeshRouter and tap Install."
fi

until xcrun devicectl device process launch --device "$phone" "$app_id" >"$work/open.log" 2>&1; do
  cat "$work/open.log" >>"$log"
  echo
  echo "The iPhone did not open the app yet. The first time it asks you to trust yourself:"
  echo "  On the iPhone: Settings > General > VPN & Device Management > your Apple ID > Trust."
  again "It needs the internet for that. Keep the iPhone unlocked." || break
done

printf '\nNow on the iPhone:\n'
if [ -z "$gate" ]; then
  cat <<'TEXT'
  1. Open MeshRouter and tap Add a computer. On the computer, open MeshRouter and choose
     Connect a phone, and scan the code there.
TEXT
else
  cat <<'TEXT'
  1. Open MeshRouter and tap Scan website code. On your computer open your site, then the account
     menu > Devices > Connect a device, and scan the code there.
TEXT
fi
cat <<'TEXT'
  2. Open the Dictation tab. Paste your Groq key and allow the microphone.
  3. Turn on the keyboard: Settings > Apps > MeshRouter > Keyboards. Turn on MeshRouter, then
     Allow Full Access.
  4. In any app, hold the globe key and choose MeshRouter.
After 7 days the app stops opening. Run the same command again: nothing is lost. Don't delete the app.
TEXT
}
main
exit
