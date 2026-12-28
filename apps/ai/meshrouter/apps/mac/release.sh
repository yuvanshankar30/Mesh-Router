#!/bin/bash
# Makes a notarized build/release/MeshRouter.zip that opens on any Apple silicon Mac.
#   ./release.sh            build, sign with Developer ID, notarize, staple, zip and verify
#   ./release.sh --dry-run  build, sign ad hoc and zip. Contacts nobody and needs no Apple account
# See docs/guides/apple-release.md.
#
# Set these. None is stored in this repo or printed.
#   MESHROUTER_GATE_URL        optional. Your site, such as https://meshrouter.example.com. Without it
#                              the app opens only this Mac's own server
#   MESHROUTER_SIGN_IDENTITY   the name of your "Developer ID Application" certificate in the keychain
#   MESHROUTER_NOTARY_PROFILE  the name of your `xcrun notarytool store-credentials` profile
#   MESHROUTER_APP_ID          optional. The Mac app's id becomes this with .mac added
set -euo pipefail
cd "$(dirname "$0")"
export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer

case "${1:-}" in
  "") dry= ;;
  --dry-run) dry=1 ;;
  *) echo "usage: ./release.sh [--dry-run]" >&2; exit 2 ;;
esac
gate=${MESHROUTER_GATE_URL:-} identity=${MESHROUTER_SIGN_IDENTITY:-}
profile=${MESHROUTER_NOTARY_PROFILE:-} app_id=${MESHROUTER_APP_ID:-}
stop() { echo "$1" >&2; echo "Nothing was released." >&2; exit 1; }
if [ -n "${MESHROUTER_SETTINGS:-}" ] || [ -f ../../../settings.json ]; then
  gate=$(node ../../../gate/scripts/settings.mjs get origin)
  app_id=$(node ../../../gate/scripts/settings.mjs get appBundleId 2>/dev/null) || app_id=${MESHROUTER_APP_ID:-}
fi

# Runs a command quietly. On failure shows what it said, without the keychain names.
quiet() {
  local said
  said=$("$@" 2>&1) && return 0
  [ -z "$identity" ] || said=${said//"$identity"/[identity]}
  [ -z "$profile" ] || said=${said//"$profile"/[profile]}
  echo "$said" >&2
  stop "That step failed."
}

# Everything that can be missing is checked before anything is built.
[ -d "$DEVELOPER_DIR" ] || stop "Install Xcode in /Applications."
if [ -n "$gate" ]; then
  [[ $gate =~ ^https://[A-Za-z0-9.-]+(:[0-9]+)?$ ]] ||
    stop "Set MESHROUTER_GATE_URL to your site, https://host with nothing after it."
fi
if [ -n "$app_id" ]; then
  [[ $app_id =~ ^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$ ]] ||
    stop "MESHROUTER_APP_ID must be a reverse-DNS id, such as com.example.meshrouter."
fi
if [ -z "$dry" ]; then
  [[ ! $gate =~ (^https://|\.)example\.(com|org|net)(:|$) ]] ||
    stop "MESHROUTER_GATE_URL is the placeholder address. Use your own site."
  [ -n "$identity" ] || stop "Set MESHROUTER_SIGN_IDENTITY to the name of your Developer ID Application
certificate. List the names with: security find-identity -v -p codesigning
No certificate yet? Follow docs/guides/apple-release.md."
  # Without the line's number, so a certificate that is in two keychains counts once.
  found=$(security find-identity -v -p codesigning | sed -n 's/^ *[0-9]*) //p' |
    grep 'Developer ID Application' | sort -u | grep -cF -- "$identity" || true)
  [ "$found" = 1 ] || stop "MESHROUTER_SIGN_IDENTITY must match exactly one valid Developer ID Application
certificate in the keychain; it matches $found. See: security find-identity -v -p codesigning"
  [ -n "$profile" ] || stop "Set MESHROUTER_NOTARY_PROFILE to your notary profile's name. To make one:
  xcrun notarytool store-credentials NAME --apple-id YOUR_APPLE_ID --team-id YOUR_TEAM
It asks for an app-specific password from account.apple.com."
  xcrun notarytool history --keychain-profile "$profile" >/dev/null 2>&1 ||
    stop "The notary profile does not work. Make it again with: xcrun notarytool store-credentials"
fi

./build.sh
out=build/release
app=$out/MeshRouter.app
zip=$out/MeshRouter.zip
rm -rf "$out"
mkdir -p "$out"
ditto build/MeshRouter.app "$app"
plist="$app/Contents/Info.plist"
[ -z "$gate" ] || plutil -replace MeshRouterGateURL -string "$gate" "$plist"
[ -z "$app_id" ] || plutil -replace CFBundleIdentifier -string "$app_id.mac" "$plist"
plutil -lint -s "$plist"

sign=(codesign --force --options runtime --entitlements MeshRouter.entitlements)
if [ -n "$dry" ]; then
  quiet "${sign[@]}" --sign - "$app"
else
  quiet "${sign[@]}" --timestamp --sign "$identity" "$app"
fi
quiet codesign --verify --deep --strict "$app"
# codesign's description names the certificate, so only the facts are picked out of it.
details=$(codesign --display --verbose=2 "$app" 2>&1)
grep -q 'flags=.*runtime' <<<"$details" || stop "The hardened runtime is off."
rights=$(codesign --display --entitlements - --xml "$app" 2>/dev/null)
grep -q 'com.apple.security.device.audio-input' <<<"$rights" || stop "The microphone entitlement is missing."
ditto -c -k --norsrc --keepParent "$app" "$zip"

if [ -n "$dry" ]; then
  echo "Dry run passed: $(pwd)/$zip"
  echo "Not done: Developer ID signature, notarization, stapling and the Gatekeeper check."
  echo "Other Macs block this zip."
  exit 0
fi

echo "Sending to Apple's notary service and waiting..."
answer=$out/notary.plist
xcrun notarytool submit "$zip" --keychain-profile "$profile" --wait --timeout 30m \
  --output-format plist >"$answer" 2>/dev/null || true
status=$(/usr/libexec/PlistBuddy -c 'Print :status' "$answer" 2>/dev/null || true)
id=$(/usr/libexec/PlistBuddy -c 'Print :id' "$answer" 2>/dev/null || true)
rm -f "$answer"
[ "$status" = Accepted ] || stop "Apple did not accept the app: ${status:-no answer}.
See why with: xcrun notarytool log ${id:-SUBMISSION_ID} --keychain-profile YOUR_PROFILE"
quiet xcrun stapler staple "$app"
# A zip cannot be stapled, so zip the stapled app again.
rm "$zip"
ditto -c -k --norsrc --keepParent "$app" "$zip"

# Check what a person who downloads it gets.
rm -rf "$out/check"
ditto -x -k "$zip" "$out/check"
quiet codesign --verify --deep --strict "$out/check/MeshRouter.app"
quiet xcrun stapler validate "$out/check/MeshRouter.app"
quiet spctl --assess --type execute "$out/check/MeshRouter.app"
rm -rf "$out/check"
echo "Released: $(pwd)/$zip"
