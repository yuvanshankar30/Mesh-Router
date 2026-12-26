#!/bin/bash
# Makes build/release/MeshRouter-<version>.zip for other people's Macs: signed with a Developer ID
# and notarized by Apple. README.md has the one-time setup.
#
# The certificate and the notary password stay in this Mac's keychain. Only their names are used:
#   MESHROUTER_NOTARY_PROFILE  the saved notarytool profile (default: meshrouter)
#   MESHROUTER_SIGN_IDENTITY   which Developer ID, if the keychain has more than one
set -euo pipefail
cd "$(dirname "$0")"

fail() { printf '%s\n' "$@" >&2; exit 1; }
[ $# -eq 0 ] || { echo "usage: ./release.sh" >&2; exit 2; }

profile=${MESHROUTER_NOTARY_PROFILE:-meshrouter}
wanted=${MESHROUTER_SIGN_IDENTITY:-}

# Lines like: 1) <SHA-1> "Developer ID Application: Name (TEAM)". The sort drops the number, so a
# certificate that is in two keychains counts once.
identities=$(security find-identity -v -p codesigning | sed -n 's/^ *[0-9]*) //p' \
  | grep '"Developer ID Application: ' | grep -F -- "$wanted" | sort -u || true)
[ -n "$identities" ] || fail \
  "No valid Developer ID Application certificate${wanted:+ matching \"$wanted\"} in the keychain." \
  "Nothing was built or sent. See \"Release\" in README.md."
[ "$(printf '%s\n' "$identities" | wc -l)" -eq 1 ] || fail \
  "More than one Developer ID Application certificate matches:" "$identities" \
  "Set MESHROUTER_SIGN_IDENTITY to the name or the long code of one. Nothing was built or sent."
identity=${identities%% *}

# A person agrees to each release. Nothing before this point talks to Apple.
[ -t 0 ] || fail "Run this in a terminal: it asks before it sends anything to Apple."
echo "This signs MeshRouter as ${identities#* }"
echo "and uploads it to Apple with the notary profile \"$profile\"."
read -r -p "Type yes to go on: " answer || true
[ "$answer" = yes ] || fail "Stopped. Nothing was built or sent."

checked=$(xcrun notarytool history --keychain-profile "$profile" 2>&1) || fail "$checked" \
  "The notary profile \"$profile\" does not work. Nothing was built or uploaded." \
  "See \"Release\" in README.md."

# Work outside the repo: a synced folder such as Documents adds file attributes codesign refuses.
work=$(mktemp -d "${TMPDIR:-/tmp}/meshrouter-release.XXXXXX")
trap 'rm -rf "$work"' EXIT
rm -rf build/release

pack() { ditto -c -k --norsrc --keepParent "$1" "$2"; }

./build.sh
app="$work/MeshRouter.app"
ditto --norsrc build/MeshRouter.app "$app"
# Notarizing needs the hardened runtime, which blocks the microphone without the entitlement.
codesign --force --options runtime --timestamp --entitlements release.entitlements \
  -s "$identity" "$app"
codesign --verify --strict "$app"

echo "Uploading to Apple. The answer usually takes a few minutes."
pack "$app" "$work/upload.zip"
# notarytool can succeed when Apple's answer is no, so the status decides.
result="$work/result.json"
xcrun notarytool submit "$work/upload.zip" --keychain-profile "$profile" --wait \
  --output-format json > "$result" || true
status=$(plutil -extract status raw -o - "$result" 2>/dev/null) || status=unknown
if [ "$status" != Accepted ]; then
  cat "$result" >&2
  if id=$(plutil -extract id raw -o - "$result" 2>/dev/null); then
    xcrun notarytool log "$id" --keychain-profile "$profile" >&2 || true
  fi
  fail "Apple did not answer Accepted (status: $status). No release was made."
fi

# The ticket goes inside the app, so it opens on a Mac that is offline too.
xcrun stapler staple "$app"
version=$(plutil -extract CFBundleShortVersionString raw -o - "$app/Contents/Info.plist")
zip="MeshRouter-$version.zip"
pack "$app" "$work/$zip"

# Check what people will get: the app that comes out of the zip.
ditto -x -k "$work/$zip" "$work/unpacked"
codesign --verify --strict "$work/unpacked/MeshRouter.app"
xcrun stapler validate "$work/unpacked/MeshRouter.app"
verdict=$(spctl --assess --type execute -vv "$work/unpacked/MeshRouter.app" 2>&1) || true
# "accepted" alone is not enough: a Mac with Gatekeeper off accepts everything.
case "$verdict" in
  *"source=Notarized Developer ID"*) ;;
  *) fail "$verdict" "macOS would not open this app without a warning. No release was made." ;;
esac

mkdir -p build/release
mv "$work/$zip" build/release/
echo "Released $(pwd)/build/release/$zip"
