#!/bin/bash
# Runs MeshRouter's checks on this computer. GitHub runs the same ones for every pull request (.github/workflows).
#
#   ./checks.sh all            every part below
#   ./checks.sh web gate       only these parts
#   ./checks.sh types          types-server, types-web, types-phone and types-shared
#   ./checks.sh translations   translations-phone and translations-web
#   ./checks.sh install        the Mac and Linux install scripts, with stand-in tools. Needs a Mac
#   ./checks.sh apple          dictation, modules, watch, mac and iphone. Needs a Mac with Xcode; iphone also needs CocoaPods
#   ./checks.sh scripts        type check, lint and test the app scripts
#
# Prints one PASS or FAIL line per part and exits with 1 if any part failed or could not run.
# Parts run side by side while their memory fits, at most CHECKS_MAX_PARTS (4) at once.
# CHECKS_MEMORY_GB=4 sets a smaller memory limit; CHECKS_MAX_PARTS=2 runs fewer parts at once.

# Bash 3.2, the one on every Mac, has to be able to run this.
set -euo pipefail
root=$(cd "$(dirname "$0")" && pwd -P)
app=$root/apps/ai/meshrouter

types='types-server types-web types-phone types-shared'
translations='translations-phone translations-web'
apple='dictation modules watch mac iphone'
all="$types $translations gate install scripts shared phone web server $apple"

part_app-packages() { pnpm install --frozen-lockfile; }

# The linter is also the type checker. One check of the whole app can need about 12 GB, so it runs per area.
part_types-server() { pnpm run check --no-fmt apps/server; }
part_types-web() { pnpm run check --no-fmt apps/web; }
part_types-phone() { pnpm run check --no-fmt apps/mobile; }
part_types-shared() {
  pnpm run check --no-fmt packages oxlint-plugin-meshrouter native .pnpmfile.cjs vite.config.ts vite.i18n-audit.config.ts
}

part_translations-phone() { node scripts/i18n-check.ts apps/mobile; }
part_translations-web() { node scripts/i18n-check.ts apps/web; }

part_web() {
  cd apps/web
  node node_modules/playwright/cli.js install --only-shell chromium
  pnpm exec vp test run --project unit --project browser
}
part_server() {
  cd apps/server
  node node_modules/playwright-core/cli.js install --only-shell chromium
  pnpm exec vp test run
}
# Each package starts its own test workers, so only two packages run at once.
part_shared() {
  pnpm exec vp run --no-cache --fail-if-no-match --parallel --concurrency-limit 2 \
    --filter './packages/*' --filter ./oxlint-plugin-meshrouter test
}
part_phone() {
  cd apps/mobile
  pnpm exec vp test run --project unit --project react
  # Plain Node: these stand in for Expo, so vitest leaves them alone.
  node --test plugins/*.test.cjs
}
# The gate is its own package with its own lockfile.
part_gate() {
  cd "$root/apps/ai/gate"
  pnpm install --frozen-lockfile
  pnpm typecheck
  pnpm test
}
# Each uses its own temporary HOME, so nothing on this computer is installed or stopped.
part_install() {
  python3 "$root/apps/ai/ops/test/voice-key.test.py"
  node --test "$root/apps/ai/ops/compare-copies.test.mjs"
  # Its stand-ins still use the Mac's own tools.
  [[ $(uname) != Darwin ]] || python3 "$root/apps/ai/ops/install-iphone.test.py"
  "$root/apps/ai/ops/test/install.test.sh"
  "$root/apps/ai/ops/test/linux-install.test.sh"
}
part_scripts() {
  local failed=0
  pnpm run check --no-fmt scripts || failed=1
  cd scripts
  pnpm exec vp test run --config ../vite.config.ts --dir . || failed=1
  return $failed
}

part_dictation() {
  apps/mobile/modules/meshrouter-dictation/test.sh
  apps/mobile/modules/meshrouter-dictation/tests/path/test.sh
  apps/keyboard/test.sh
  apps/local-speech/test.sh
}
# The phone's own native views and its text converter.
part_modules() {
  apps/mobile/modules/mesh-highlights/tests/run.sh
  apps/mobile/modules/mesh-composer-editor/tests/run-ios.sh
  apps/mobile/modules/mesh-review-diff/tests/run-ios.sh
}
part_watch() { apps/watch/test.sh; }
part_mac() { apps/mac/test.sh; }
# Builds for the simulator without signing, and starts no simulator.
part_iphone() {
  cd apps/mobile
  EXPO_NO_GIT_STATUS=1 pnpm exec expo prebuild --platform ios --no-install --clean
  cd ios
  export LANG=en_US.UTF-8 # CocoaPods stops where the locale is not UTF-8.
  pod install
  local product=build/Build/Products/Debug-iphonesimulator/MeshRouter.app
  rm -rf "$product" # An older build must not pass for this one.
  # ARCHS because the terminal library has no Intel simulator slice.
  # PROJECT_ROOT because Xcode shortens /private/tmp to /tmp, and the widgets step then finds no files.
  PROJECT_ROOT=$app/apps/mobile xcodebuild -quiet -workspace MeshRouter.xcworkspace -scheme MeshRouter -configuration Debug \
    -destination 'generic/platform=iOS Simulator' -derivedDataPath build \
    ARCHS=arm64 CODE_SIGNING_ALLOWED=NO build
  test -d "$product/Watch/MeshRouterWatch.app"
  test -d "$product/PlugIns/MeshRouterKeyboard.appex"
  # A type of the dictation engine, so each really compiled it in.
  grep -rq DictationNames "$product/PlugIns/MeshRouterKeyboard.appex"
  grep -rq DictationNames "$product/Watch/MeshRouterWatch.app"
}

# About how much memory a part needs at its peak, in GB.
memory_of() {
  case $1 in
    types-* | web | server) echo 4 ;;
    shared | phone) echo 3 ;;
    iphone) echo 12 ;;
    *) echo 1 ;;
  esac
}

# Prints what is wrong with this computer's Node or pnpm, or nothing.
wrong_tools() {
  local want have
  want=$(sed -n 's/^ *"node": "\([0-9.]*\)".*/\1/p' "$app/package.json")
  have=$(node --version 2>/dev/null) || have=none
  [ "$have" = "v$want" ] || { echo "needs Node $want, found $have"; return; }
  want=$(sed -n 's/^ *"packageManager": "pnpm@\([0-9.]*\)".*/\1/p' "$app/package.json")
  have=$(cd "$app" && pnpm --version 2>/dev/null) || have='none that works'
  [ "$have" = "$want" ] || echo "needs pnpm $want, found $have"
}

# Prints why a part cannot run here, or nothing.
missing_for() {
  case $1 in
    dictation | modules | watch | mac | iphone)
      if [ "$(uname)" != Darwin ] || ! xcodebuild -version >/dev/null 2>&1; then
        echo 'needs a Mac with Xcode'
        return
      fi
      ;;
  esac
  case $1 in
    install)
      [ "$(uname)" = Darwin ] || echo 'needs a Mac'
      command -v node >/dev/null || echo 'needs Node'
      return
      ;;
    dictation | modules | watch | mac) return ;;
    iphone) command -v pod >/dev/null || { echo 'needs CocoaPods'; return; } ;;
  esac
  echo "$tools_problem"
}

parts=()
add() {
  local part
  for part; do
    case " ${parts[*]-} " in *" $part "*) ;; *) parts+=("$part") ;; esac
  done
}
for name; do
  case $name in
    all) add $all ;;
    types) add $types ;;
    translations) add $translations ;;
    apple) add $apple ;;
    *)
      case " $all " in
        *" $name "*) add "$name" ;;
        *) echo "Unknown part: $name. Parts: all types translations apple $all" >&2; exit 2 ;;
      esac
      ;;
  esac
done
if [ ${#parts[@]} = 0 ]; then
  sed -n '2,/^$/{/^#/s/^# \{0,1\}//p;}' "$0"
  exit 2
fi

if [ "$(uname)" = Darwin ]; then
  total=$(($(/usr/sbin/sysctl -n hw.memsize) / 1073741824))
else
  total=$(($(awk '/^MemTotal/ { print $2 }' /proc/meminfo) / 1048576))
fi
# Leaves 6 GB for the system and your other apps.
budget=${CHECKS_MEMORY_GB:-$((total - 6))}
max_parts=${CHECKS_MAX_PARTS:-4}

# As on a build server: no questions, no telemetry. Two workers per suite keep the memory above true.
export CI=true VITEST_MAX_WORKERS=${VITEST_MAX_WORKERS:-2}
# The real path: some server tests fail in a temporary folder behind a link, as on every Mac.
TMPDIR=$(cd "${TMPDIR:-/tmp}" && pwd -P)
export TMPDIR
logs=$(mktemp -d "$TMPDIR/meshrouter-checks.XXXXXX")
failed=0 used=0
running=() # "pid part start"

fail() {
  failed=$((failed + 1))
  echo "FAIL $1 ($2)"
}

start() {
  set -m # The part gets its own process group, so that stopping it reaches everything in it.
  (
    set -euo pipefail
    cd "$app"
    "part_$1"
  ) >"$logs/$1.log" 2>&1 </dev/null &
  set +m
  running+=("$! $1 $SECONDS")
  used=$((used + $(memory_of "$1")))
}

# Reports the parts that have ended and keeps the others.
collect() {
  local entry pid part since status still=()
  for entry in ${running[@]+"${running[@]}"}; do
    read -r pid part since <<<"$entry"
    if kill -0 "$pid" 2>/dev/null; then
      still+=("$entry")
      continue
    fi
    status=0
    wait "$pid" 2>/dev/null || status=$?
    kill -- "-$pid" 2>/dev/null || true # Anything the part left behind.
    used=$((used - $(memory_of "$part")))
    if [ $status = 0 ]; then
      echo "PASS $part ($((SECONDS - since))s)"
    else
      fail "$part" "exit $status after $((SECONDS - since))s, see $logs/$part.log"
    fi
  done
  running=(${still[@]+"${still[@]}"})
}

# A process and everything it started, also what moved to its own group, such as a test browser.
tree_of() {
  ps -axo pid=,ppid= | awk -v root="$1" '
    { parent[$1] = $2 }
    END {
      for (pid in parent)
        for (p = pid; p > 1 && p in parent; p = parent[p])
          if (p == root) { print pid; break }
    }'
}

# Ctrl-C and kill: stops the parts this run started, and nothing else.
stop() {
  trap '' INT TERM HUP
  local entry pid part since pids=''
  for entry in ${running[@]+"${running[@]}"}; do
    read -r pid part since <<<"$entry"
    pids="$pids $(tree_of "$pid")"
    kill -- "-$pid" 2>/dev/null || true
    fail "$part" 'stopped before it finished'
  done
  if [ -n "$pids" ]; then
    kill $pids 2>/dev/null || true
    sleep 3
    kill -KILL $pids 2>/dev/null || true
  fi
  echo 'Stopped. The other parts did not run.'
  exit 130
}
trap stop INT TERM HUP

waiting=()
packages=''
tools_problem=$(wrong_tools)
for part in "${parts[@]}"; do
  reason=$(missing_for "$part")
  if [ -n "$reason" ]; then
    fail "$part" "did not run: $reason"
    continue
  fi
  waiting+=("$part")
  case $part in gate | install | dictation | modules | watch | mac) ;; *) packages=needed ;; esac
done

echo "Logs: $logs"
if [ -n "$packages" ]; then
  start app-packages
  before=$failed
  while [ ${#running[@]} -gt 0 ]; do sleep 1; collect; done
  if [ "$failed" != "$before" ]; then
    kept=()
    for part in "${waiting[@]}"; do
      case $part in
        gate | install | dictation | modules | watch | mac) kept+=("$part") ;;
        *) fail "$part" 'did not run: the packages were not installed' ;;
      esac
    done
    waiting=(${kept[@]+"${kept[@]}"})
  fi
fi

while [ ${#waiting[@]} -gt 0 ] || [ ${#running[@]} -gt 0 ]; do
  later=()
  for part in ${waiting[@]+"${waiting[@]}"}; do
    # A part that needs more than the whole limit runs alone.
    if [ ${#running[@]} = 0 ] ||
      { [ ${#running[@]} -lt "$max_parts" ] && [ $((used + $(memory_of "$part"))) -le "$budget" ]; }; then
      start "$part"
    else
      later+=("$part")
    fi
  done
  waiting=(${later[@]+"${later[@]}"})
  sleep 1
  collect
done

if [ $failed != 0 ]; then
  echo "$failed failed."
  exit 1
fi
echo 'Every part named above passed.'
