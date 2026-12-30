#!/bin/bash
# Builds the iPhone app, with the Watch app inside, for the simulator into built/. Release, so the
# JavaScript is inside and no Metro is needed. Signed ad hoc, which needs no Apple account.
set -euo pipefail
export LANG=en_US.UTF-8 # CocoaPods stops without it
root=$(cd "$(dirname "$0")/../.." && pwd -P)
cd "$root/apps/ai/meshrouter/apps/mobile"
pnpm exec expo prebuild --platform ios --no-install
cd ios
pod install
# ARCHS because the terminal library has no Intel simulator slice.
PROJECT_ROOT="$(cd .. && pwd -P)" xcodebuild -quiet -workspace MeshRouter.xcworkspace -scheme MeshRouter \
  -configuration Release -destination 'generic/platform=iOS Simulator' -derivedDataPath build \
  ARCHS=arm64 CODE_SIGN_IDENTITY=- build
product=build/Build/Products/Release-iphonesimulator/MeshRouter.app
test -d "$product/Watch/MeshRouterWatch.app"
mkdir -p "$root/built"
cp -R "$product" "$root/built/"
