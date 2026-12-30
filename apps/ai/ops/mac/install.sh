#!/bin/sh
# Installs (or updates) the MeshRouter tunnel watcher as a LaunchAgent of the current user.
# MESHROUTER_NO_LAUNCHCTL=1 writes the files without loading anything.
set -eu

label=com.example.meshrouter.tunnel
app="$HOME/Library/Application Support/MeshRouter"
plist="$HOME/Library/LaunchAgents/$label.plist"
here=$(cd "$(dirname "$0")" && pwd)
port=47821
token="$app/tunnel-token"
cloudflared=$(command -v cloudflared || true)
node=$(command -v node || true)

usage() {
  echo "usage: install.sh [--port N] [--token-file PATH] [--cloudflared PATH] [--node PATH]" >&2
  exit 2
}
while [ $# -gt 0 ]; do
  [ $# -ge 2 ] || usage
  case $1 in
    --port) port=$2 ;;
    --token-file) token=$2 ;;
    --cloudflared) cloudflared=$2 ;;
    --node) node=$2 ;;
    *) usage ;;
  esac
  shift 2
done

case $port in '' | *[!0-9]*) usage ;; esac
for path in "$token" "$cloudflared" "$node"; do
  case $path in
    /*) ;;
    *) echo "needs an absolute path (is cloudflared and node installed?): '$path'" >&2; exit 1 ;;
  esac
done
[ -x "$cloudflared" ] || { echo "not executable: $cloudflared" >&2; exit 1; }
[ -x "$node" ] || { echo "not executable: $node" >&2; exit 1; }

mkdir -p "$app" "$HOME/Library/LaunchAgents"
chmod 700 "$app"
cp "$here/meshrouter-tunnel.mjs" "$here/../old-names.env" "$app/"
"$node" -e '
  const [file, port, tokenFile, cloudflared, logFile] = process.argv.slice(1);
  const config = { port: Number(port), tokenFile, cloudflared, logFile };
  require("node:fs").writeFileSync(file, JSON.stringify(config, null, 2) + "\n", { mode: 0o600 });
' "$app/config.json" "$port" "$token" "$cloudflared" "$app/tunnel.log"

# Escapes for XML, then for the sed replacement.
value() {
  printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g' -e 's/[\\&|]/\\&/g'
}
sed -e "s|__NODE__|$(value "$node")|" \
  -e "s|__SCRIPT__|$(value "$app/meshrouter-tunnel.mjs")|" \
  -e "s|__CONFIG__|$(value "$app/config.json")|" \
  -e "s|__ERRORLOG__|$(value "$app/launchd-error.log")|" \
  "$here/$label.plist.template" >"$plist"

if [ -f "$token" ]; then
  chmod 600 "$token"
else
  echo "No token file yet at $token. The watcher waits for it."
fi

if [ "${MESHROUTER_NO_LAUNCHCTL:-}" = 1 ]; then
  echo "Wrote $plist (not loaded)."
  exit 0
fi
domain="gui/$(id -u)"
launchctl bootout "$domain/$label" 2>/dev/null || true
# bootout can return before the old job is gone.
tries=0
until launchctl bootstrap "$domain" "$plist" 2>/dev/null; do
  tries=$((tries + 1))
  [ "$tries" -lt 15 ] || { echo "launchctl bootstrap failed for $plist" >&2; exit 1; }
  sleep 1
done
echo "Installed and started $label. Check it with status.sh."
