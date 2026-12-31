#!/bin/bash
# Installs (or updates) this Mac's own MeshRouter server as a LaunchAgent, so the Mac can be chosen
# as a runner whenever it is awake. MeshRouter, its data and its port are not touched.
#   install-runner.sh <folder made by: pnpm --filter ./apps/server deploy --prod --legacy --ignore-scripts DIR>
# meshrouter.sh builds that folder and runs this. The version it replaces is kept in runner/app.old.
set -eu

label=com.example.meshrouter.server
port=47821
runner="$HOME/Library/Application Support/MeshRouter/runner"
plist="$HOME/Library/LaunchAgents/$label.plist"
here=$(cd "$(dirname "$0")" && pwd)
. "$here/../unix.sh"
source=${1:?the server folder}
[ -f "$source/dist/bin.mjs" ] || { echo "no server in $source" >&2; exit 1; }
node=${MESHROUTER_NODE:-$(command -v node)}
# The agents' programs, as a new Terminal window would find them.
path=$(/bin/zsh -lic 'print -r -- "PATH=$PATH"' 2>/dev/null | sed -n 's/^PATH=//p' | tail -1)

backup_before_switch
mkdir -p "$HOME/Library/LaunchAgents"
stage_version cp -cR

launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
switch_version
# "meshrouter.sh lan on" leaves this file. Without it only this Mac can reach the server.
lan=
[ ! -f "$runner/lan" ] || lan=1
RUNNER=$runner DATA=$data PORT=$port AGENT_PATH=$path LAN=$lan OLD_ENV=$OLD_ENV "$node" -e '
  const { readFileSync, writeFileSync } = require("node:fs");
  const xml = (s) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
  const { RUNNER, DATA, PORT, AGENT_PATH, LAN, OLD_ENV } = process.env;
  const [template, plist] = process.argv.slice(1);
  let text = readFileSync(template, "utf8");
  // A set host would win over MESHROUTER_LAN, so it has to go.
  if (LAN) text = text.replace(/<key>MESHROUTER_HOST<\/key>(\s*)<string>127\.0\.0\.1<\/string>/,
    "<key>MESHROUTER_LAN</key>$1<string>true</string>");
  // Under the old names too: undo starts the version before with this same file.
  text = text.replace(/<key>MESHROUTER_(\w+)<\/key>(\s*)(<string>.*<\/string>)/g,
    `$&$2<key>${OLD_ENV}$1</key>$2$3`);
  writeFileSync(plist, text.replaceAll("__RUNNER__", xml(RUNNER))
    .replaceAll("__DATA__", xml(DATA)).replaceAll("__PORT__", PORT).replaceAll("__PATH__", xml(AGENT_PATH)));
' "$here/$label.plist.template" "$plist"
plutil -lint -s "$plist"
for _ in 1 2 3 4 5; do launchctl bootstrap "gui/$(id -u)" "$plist" 2>/dev/null && break; sleep 1; done
wait_for_server
