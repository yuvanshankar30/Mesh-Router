#!/bin/sh
# Installs (or updates) this Mac's own MeshRouter server as a LaunchAgent, so the Mac can be chosen
# as a runner whenever it is awake. T3 Code, its data and its port are not touched.
#   install-runner.sh <folder made by: pnpm --filter ./apps/server deploy --prod --legacy --ignore-scripts DIR>
# meshrouter.sh builds that folder and runs this. The version it replaces is kept in runner/app.old.
set -eu

label=com.example.meshrouter.server
port=47821
runner="$HOME/Library/Application Support/MeshRouter/runner"
plist="$HOME/Library/LaunchAgents/$label.plist"
here=$(cd "$(dirname "$0")" && pwd)
source=${1:?the server folder}
[ -f "$source/dist/bin.mjs" ] || { echo "no server in $source" >&2; exit 1; }
node=$(command -v node)
# The agents' programs, as a new Terminal window would find them.
path=$(/bin/zsh -lic 'print -r -- "PATH=$PATH"' 2>/dev/null | sed -n 's/^PATH=//p' | tail -1)

mkdir -p "$runner/projects" "$HOME/Library/LaunchAgents"
chmod 700 "$runner"
rm -rf "$runner/app.new"
cp -cR "$source" "$runner/app.new"
# Its own copy, so an nvm upgrade cannot break it and macOS asks about folders under its own name.
# Moved into place, because macOS can stop a program whose file is overwritten while it runs.
cp "$node" "$runner/MeshRouter.new"
[ -n "$("$runner/MeshRouter.new" -v 2>/dev/null)" ] || { rm -rf "$runner/MeshRouter.new" "$runner/app.new"; echo "$node does not work as a copy. Use Node from https://nodejs.org" >&2; exit 1; }
mv -f "$runner/MeshRouter.new" "$runner/MeshRouter"

launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
# Installing the same version again must not replace the earlier version kept for undo.
if [ -d "$runner/app" ] && ! cmp -s "$runner/app/meshrouter-version" "$runner/app.new/meshrouter-version"; then
  rm -rf "$runner/app.old"
  mv "$runner/app" "$runner/app.old"
fi
rm -rf "$runner/app"
mv "$runner/app.new" "$runner/app"
RUNNER=$runner PORT=$port AGENT_PATH=$path "$node" -e '
  const { readFileSync, writeFileSync } = require("node:fs");
  const xml = (s) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
  const { RUNNER, PORT, AGENT_PATH } = process.env;
  const [template, plist] = process.argv.slice(1);
  writeFileSync(plist, readFileSync(template, "utf8").replaceAll("__RUNNER__", xml(RUNNER))
    .replaceAll("__PORT__", PORT).replaceAll("__PATH__", xml(AGENT_PATH)));
' "$here/$label.plist.template" "$plist"
plutil -lint -s "$plist"
for _ in 1 2 3 4 5; do launchctl bootstrap "gui/$(id -u)" "$plist" 2>/dev/null && break; sleep 1; done
# The first start waits for the login shell, up to a minute.
for _ in $(seq 90); do
  curl -fsS -m 2 -o /dev/null "http://127.0.0.1:$port/.well-known/t3/environment" 2>/dev/null && { echo "Runner answers on port $port"; exit 0; }
  sleep 1
done
echo "The runner did not answer. See $runner/server.log" >&2
exit 1
