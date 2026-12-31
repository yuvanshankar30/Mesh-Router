#!/bin/bash
# Tests the download of the speech model and the sound files, on this Mac with made-up files.
# Swift fetches the FluidAudio package once. No model is downloaded.
set -euo pipefail
cd "$(dirname "$0")"
export DEVELOPER_DIR=${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}
swift test
