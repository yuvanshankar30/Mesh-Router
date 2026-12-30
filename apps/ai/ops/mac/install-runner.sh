#!/bin/sh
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
. "$here/names.sh"
data=$(data_folder "$runner")
source=${1:?the server folder}
[ -f "$source/dist/bin.mjs" ] || { echo "no server in $source" >&2; exit 1; }
node=${MESHROUTER_NODE:-$(command -v node)}
# The agents' programs, as a new Terminal window would find them.
path=$(/bin/zsh -lic 'print -r -- "PATH=$PATH"' 2>/dev/null | sed -n 's/^PATH=//p' | tail -1)

# Run by hand, this backs the chats up before the version changes. meshrouter.sh already has.
if [ -z "${MESHROUTER_BACKED_UP:-}" ] && [ -d "$data" ] &&
  ! cmp -s "$runner/app/meshrouter-version" "$source/meshrouter-version"; then
  backed_up=
  for server in "$source/dist/bin.mjs" "$runner/app/dist/bin.mjs"; do
    [ -f "$server" ] || continue
    # A version without the command prints other help. Without --help it would start a server.
    case $("$node" "$server" backup --help </dev/null 2>/dev/null || true) in *--keep*) ;; *) continue ;; esac
    echo "Backing up the chats first."
    env -u CLAUDE_CONFIG_DIR -u CODEX_HOME "$node" "$server" backup --base-dir "$data" </dev/null ||
      { echo "The backup failed, so the installed version was not changed." >&2; exit 1; }
    backed_up=1
    break
  done
  [ -n "$backed_up" ] ||
    { echo "Neither version can back up the chats, so the installed version was not changed." >&2; exit 1; }
fi

mkdir -p "$runner/projects" "$HOME/Library/LaunchAgents"
chmod 700 "$runner"
rm -rf "$runner/app.new"
cp -cR "$source" "$runner/app.new"
# Its own copy, so an nvm upgrade cannot break it and macOS asks about folders under its own name.
# Moved into place, because macOS can stop a program whose file is overwritten while it runs.
cp "$node" "$runner/MeshRouter.new"
[ -n "$("$runner/MeshRouter.new" -v 2>/dev/null)" ] || { rm -rf "$runner/MeshRouter.new" "$runner/app.new"; echo "$node does not work as a copy. Use Node from https://nodejs.org" >&2; exit 1; }
mv -f "$runner/MeshRouter.new" "$runner/MeshRouter"

# Noted before the switch and cleared after a checked start, so a run that stops halfway can be put
# back. An earlier note stays: it names the last version that was seen to work.
note=$runner/switch.note
if [ -d "$runner/app" ] && [ ! -f "$note" ] &&
  ! cmp -s "$runner/app/meshrouter-version" "$runner/app.new/meshrouter-version"; then
  latest=$(ls -d "$data/backups"/meshrouter-backup-* 2>/dev/null | tail -1)
  for version in app app.new; do
    cat "$runner/$version/meshrouter-version" 2>/dev/null || echo "unknown version"
  done >"$note.tmp"
  echo "$latest" >>"$note.tmp"
  mv "$note.tmp" "$note"
fi

launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
# Installing the same version again must not replace the earlier version kept for undo.
if [ -d "$runner/app" ] && ! cmp -s "$runner/app/meshrouter-version" "$runner/app.new/meshrouter-version"; then
  rm -rf "$runner/app.old"
  mv "$runner/app" "$runner/app.old"
fi
rm -rf "$runner/app"
mv "$runner/app.new" "$runner/app"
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
# The first start waits for the login shell, up to a minute.
for _ in $(seq 90); do
  curl -fsS -m 2 -o /dev/null "http://127.0.0.1:$port${OLD_WELL_KNOWN}environment" 2>/dev/null && { rm -f "$note"; echo "Runner answers on port $port"; exit 0; }
  sleep 1
done
echo "The runner did not answer. See $runner/server.log" >&2
exit 1
