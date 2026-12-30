#!/bin/bash
# Uses the iPhone app in a simulator: `phone-tests.sh use|looks|small path/to/the.app`.
#   use     adds a computer, opens a chat, sends a message, uses the terminal and a localhost page
#   looks   takes pictures of the main screens in light, dark and the largest text
#   small   the same pictures on the smallest iPhone, in light and the largest text
# The computer is a real MeshRouter server on this Mac with made-up chats and a made-up agent, so
# no account, key or internet is needed. Pictures and results go to $SHOTS (default: ./screenshots).
set -euo pipefail
part=$1 app=$(cd "$2" && pwd -P)
here=$(cd "$(dirname "$0")" && pwd -P)
export SHOTS=${SHOTS:-$PWD/screenshots}
source "$here/simulator.sh"
mkdir -p "$SHOTS"
work=$(mktemp -d)

computer='' created=''
finish() {
  [[ -z $computer ]] || { kill "$computer" 2>/dev/null && wait "$computer" || true; }
  [[ -z $created ]] || xcrun simctl delete "$created" || true
  rm -rf "$work"
}
trap finish EXIT

(cd "$here/../../apps/ai/meshrouter" && exec node scripts/phone-tests/computer.ts --out "$work/computer.json") &
computer=$!

xcodebuild -quiet -project "$here/ui-tests/PhoneTests.xcodeproj" -scheme PhoneTests \
  -destination 'generic/platform=iOS Simulator' -derivedDataPath "$work/tests" ARCHS=arm64 build-for-testing

# A new simulator, so that nothing from before is on it and nothing stays behind.
read -r _ kind < <(newest_device iOS iPhone)
[[ $part != small ]] || kind='iPhone SE (3rd generation)'
echo "Simulator: $kind"
created=$(xcrun simctl create "MeshRouter tests" "$kind")
start_device "$created"
xcrun simctl install "$created" "$app"

until [[ -f $work/computer.json ]]; do
  kill -0 "$computer" 2>/dev/null || { echo '::error::the made-up computer did not start'; exit 1; }
  sleep 1
done
field() { plutil -extract "$1" raw -o - "$work/computer.json"; }
# Xcode hands variables that start with TEST_RUNNER_ to the tests, without that part.
export TEST_RUNNER_APP=$(bundle_of "$app") TEST_RUNNER_SHOTS=$SHOTS
export TEST_RUNNER_ADDRESS=$(field address) TEST_RUNNER_CODE=$(field code)
export TEST_RUNNER_PAGE_PORT=$(field pagePort) TEST_RUNNER_CHAT=$(field longChat)

failed=0
# run_tests LOOK TEST...: LOOK names the pictures.
run_tests() {
  local look=$1 only=()
  shift
  for name; do only+=("-only-testing:PhoneTests/PhoneTests/$name"); done
  echo "::group::$look: $*"
  TEST_RUNNER_LOOK=$look xcodebuild test-without-building -project "$here/ui-tests/PhoneTests.xcodeproj" \
    -scheme PhoneTests -destination "id=$created" -derivedDataPath "$work/tests" \
    -resultBundlePath "$SHOTS/$look.xcresult" "${only[@]}" || {
    failed=1
    echo "::error::$look: a test failed. Its video and steps are in $look.xcresult"
  }
  echo "::endgroup::"
}

run_tests start testAddComputer
[[ $failed = 0 ]] || exit 1
case $part in
  use)
    run_tests use testChat testSendMessage testTerminal testLocalhostPage
    ;;
  looks | small)
    run_tests light testLooks
    if [[ $part = looks ]]; then
      xcrun simctl ui "$created" appearance dark
      run_tests dark testLooks
      xcrun simctl ui "$created" appearance light
    fi
    xcrun simctl ui "$created" content_size accessibility-extra-extra-extra-large
    run_tests largest-text testLooks
    ;;
esac
if crashed; then failed=1; fi
exit $failed
