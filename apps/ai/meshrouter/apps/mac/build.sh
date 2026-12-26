#!/bin/bash
# Makes build/MeshRouter.app. `./build.sh debug` allows MESHROUTER_GATE_URL.
set -euo pipefail
cd "$(dirname "$0")"
export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer

mode=${1:-release}
case "$mode" in
  release) flags=(-O) ;;
  debug) flags=(-Onone -g -D DEBUG) ;;
  *) echo "usage: ./build.sh [debug]" >&2; exit 2 ;;
esac

setting() { node ../../../gate/scripts/settings.mjs get "$1"; }
gate=$(setting origin)
bundle=$(setting appBundleId)

app=build/MeshRouter.app
rm -rf "$app" build/AppIcon.iconset
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources" build/AppIcon.iconset

xcrun swiftc -j 2 -swift-version 6 -warnings-as-errors -target arm64-apple-macosx15.0 \
  "${flags[@]}" -o "$app/Contents/MacOS/MeshRouter" Sources/*.swift

icon=../mobile/assets/meshrouter/icon.png
for size in 16 32 128 256 512; do
  sips -z $size $size "$icon" --out build/AppIcon.iconset/icon_${size}x${size}.png >/dev/null
  double=$((size * 2))
  sips -z $double $double "$icon" --out build/AppIcon.iconset/icon_${size}x${size}@2x.png >/dev/null
done
iconutil -c icns build/AppIcon.iconset -o "$app/Contents/Resources/AppIcon.icns"
rm -rf build/AppIcon.iconset

plist="$app/Contents/Info.plist"
cat > "$plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key><string>en</string>
  <key>CFBundleExecutable</key><string>MeshRouter</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundleIdentifier</key><string></string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>CFBundleName</key><string>MeshRouter</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSApplicationCategoryType</key><string>public.app-category.developer-tools</string>
  <key>LSMinimumSystemVersion</key><string>15.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSMicrophoneUsageDescription</key><string>Lets you speak your prompts.</string>
  <key>NSPrincipalClass</key><string>NSApplication</string>
</dict>
</plist>
PLIST
plutil -replace CFBundleIdentifier -string "$bundle.mac" "$plist"
plutil -insert MeshRouterGateURL -string "$gate" "$plist"
# The test gate is plain http.
if [ "$mode" = debug ]; then
  plutil -insert NSAppTransportSecurity -json '{"NSAllowsLocalNetworking":true}' "$plist"
fi
plutil -lint -s "$plist"

# Quiet unless it fails.
signed=$(codesign --force -s - "$app" 2>&1) || { echo "$signed" >&2; exit 1; }
echo "Built $mode $(pwd)/$app"
