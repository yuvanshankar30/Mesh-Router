#!/bin/bash
# Reads changed file names on stdin and prints the areas whose checks must run.
# A file that no rule names runs everything, so a new folder is never skipped by mistake.
set -euo pipefail

web=false server=false phone=false shared=false gate=false mac=false iphone=false
everything() { web=true server=true phone=true shared=true gate=true mac=true iphone=true; }

while IFS= read -r file; do
  case $file in
    # The gate's sign-in page imports from here.
    apps/ai/meshrouter/apps/web/src/gate/*) web=true gate=true ;;
    apps/ai/meshrouter/apps/web/*) web=true ;;
    # The web app's build reads the server's version.
    apps/ai/meshrouter/apps/server/package.json) server=true web=true ;;
    # The iPhone app's list of licences reads the versions in here.
    apps/ai/meshrouter/apps/server/src/device/deviceToolVersions.json) server=true iphone=true ;;
    apps/ai/meshrouter/apps/server/*) server=true ;;
    # The Mac app takes its icon from here.
    apps/ai/meshrouter/apps/mobile/assets/*) phone=true iphone=true mac=true ;;
    apps/ai/meshrouter/apps/mobile/*) phone=true iphone=true ;;
    apps/ai/meshrouter/apps/mac/*) mac=true ;;
    # The Watch app is built as part of the iPhone app.
    apps/ai/meshrouter/apps/watch/*) iphone=true ;;
    apps/ai/gate/*) gate=true ;;
    .github/apple/*) iphone=true ;;
    '') ;;
    docs/* | apps/ai/meshrouter/docs/* | skills/* | README.md | apps/ai/README.md | apps/ai/meshrouter/*.md) ;;
    *) everything ;;
  esac
done

types=()
if $server; then types+=('{"area":"server","paths":"apps/server"}'); fi
if $web; then types+=('{"area":"web","paths":"apps/web"}'); fi
if $phone; then types+=('{"area":"phone","paths":"apps/mobile"}'); fi
if $shared; then
  types+=('{"area":"shared","paths":"packages oxlint-plugin-meshrouter native .pnpmfile.cjs vite.config.ts vite.i18n-audit.config.ts"}')
fi

for area in web server phone shared gate mac iphone; do echo "$area=${!area}"; done
(IFS=,; echo "types=[${types[*]-}]")
