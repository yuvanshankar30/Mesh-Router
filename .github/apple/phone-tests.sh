#!/bin/bash
# Uses the iPhone app in a simulator: `phone-tests.sh use|looks|small path/to/the.app`.
#   use     adds a computer, uses the chat list and every tab, sends a message, uses the terminal and a
#           localhost page
#   looks   takes pictures of the main screens in light, dark and the largest text
#   small   the same pictures on the smallest iPhone, in light and the largest text
# The computer is a real MeshRouter server on this Mac with made-up chats and a made-up agent, so
# no account, key or internet is needed. Pictures and results go to $SHOTS, or else to a new folder
# in ./screenshots.
set -euo pipefail
part=$1 app=$(cd "$2" && pwd -P)
[[ $part == use || $part == looks || $part == small ]] || { echo "Unknown part: $part" >&2; exit 2; }
here=$(cd "$(dirname "$0")" && pwd -P)
export SHOTS=${SHOTS:-$PWD/screenshots/$part-$(date +%Y%m%d-%H%M%S)}
source "$here/simulator.sh"
# The tests write there too, and they don't run in this folder.
SHOTS=$(cd "$SHOTS" && pwd -P)

(cd "$here/../../apps/ai/meshrouter" && exec node scripts/phone-tests/computer.ts --out "$work/computer.json") &
computer=$!
trap 'kill "$computer" 2>/dev/null && wait "$computer" || true; clean_up' EXIT

xcodebuild -quiet -project "$here/ui-tests/PhoneTests.xcodeproj" -scheme PhoneTests \
  -destination 'generic/platform=iOS Simulator' -derivedDataPath "$work/tests" ARCHS=arm64 build-for-testing

kind=$(newest_device iOS iPhone)
[[ $part != small ]] || kind='iPhone SE (3rd generation)'
new_simulator "$kind"
# Otherwise the first keyboard is covered by a lesson on sliding between keys.
xcrun simctl spawn "$created" defaults write com.apple.keyboard.preferences DidShowContinuousPathIntroduction -bool true
xcrun simctl install "$created" "$app"

for ((seconds = 0; ; seconds++)); do
  [[ ! -f $work/computer.json ]] || break
  if ! kill -0 "$computer" 2>/dev/null || ((seconds > 300)); then
    echo '::error::the made-up computer did not start'
    exit 1
  fi
  sleep 1
done
# A new simulator indexes itself for a while. On a small Mac that leaves the app no time to connect.
for ((seconds = 0; seconds < 180; seconds += 5)); do
  read -r _ load _ < <(sysctl -n vm.loadavg)
  ((${load%.*} >= 3 * $(sysctl -n hw.ncpu))) || break
  sleep 5
done
# give NAME FIELD: Xcode hands variables that start with TEST_RUNNER_ to the tests, without that part.
give() {
  local value
  value=$(plutil -extract "$2" raw -o - "$work/computer.json")
  export "TEST_RUNNER_$1=$value"
}
give ADDRESS address
give CODE code
give PAGE_PORT pagePort
give CHAT longChat
give CHANGED_CHAT changedChat
give FAILED_CHAT failedChat
give COMPUTER computer
bundle=$(bundle_of "$app")
export TEST_RUNNER_APP=$bundle TEST_RUNNER_SHOTS=$SHOTS

failed=0
# run_tests LOOK TEST...: LOOK names the pictures.
run_tests() {
  local look=$1 only=() passed
  shift
  for name; do only+=("-only-testing:PhoneTests/PhoneTests/$name"); done
  echo "::group::$look: $*"
  # A test starts the app again, which can fail on a busy Mac while the last one still runs.
  xcrun simctl terminate "$created" "$bundle" 2>/dev/null || true
  # Xcode refuses to run over an old result, which would then be counted below.
  rm -rf "${SHOTS:?}/$look.xcresult"
  TEST_RUNNER_LOOK=$look xcodebuild test-without-building -project "$here/ui-tests/PhoneTests.xcodeproj" \
    -scheme PhoneTests -destination "id=$created" -derivedDataPath "$work/tests" \
    -resultBundlePath "$SHOTS/$look.xcresult" "${only[@]}" || true
  echo "::endgroup::"
  # Counted, because Xcode also calls it a success when no test has the name.
  passed=$(xcrun xcresulttool get test-results summary --path "$SHOTS/$look.xcresult" --compact |
    plutil -extract passedTests raw -o - -) || passed=0
  if [[ $passed != "$#" ]]; then
    failed=1
    echo "::error::$look: $passed of $# tests passed. The steps are in $look.xcresult"
  fi
}

run_tests start testAddComputer
[[ $failed = 0 ]] || { crashed || true; exit 1; }
case $part in
  use)
    run_tests use testChat testChatRows testListControls testEveryTab testSendMessage testTerminal testLocalhostPage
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
# The app would still show the chats it remembers.
kill -0 "$computer" 2>/dev/null || { echo '::error::the made-up computer stopped during the tests'; failed=1; }
exit $failed
