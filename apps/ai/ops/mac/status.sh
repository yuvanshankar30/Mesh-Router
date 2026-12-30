#!/bin/sh
# Read-only: the LaunchAgent, whether MeshRouter answers, the tunnel process and the last log lines.
set -u

label=com.example.meshrouter.tunnel
app="$HOME/Library/Application Support/MeshRouter"
here=$(cd "$(dirname "$0")" && pwd)
. "$here/names.sh"
config="$app/config.json"

if [ ! -f "$config" ]; then
  echo "Not installed."
  exit 1
fi
field() {
  plutil -extract "$1" raw -o - "$config"
}
port=$(field port)
token=$(field tokenFile)

pid=
if [ "${MESHROUTER_NO_LAUNCHCTL:-}" != 1 ]; then
  pid=$(launchctl print "gui/$(id -u)/$label" 2>/dev/null | awk '$1 == "pid" { print $3 }')
fi
if [ -n "$pid" ]; then
  echo "watcher:  running, pid $pid"
else
  echo "watcher:  not running"
fi
if curl -fsS -m 3 -o /dev/null "http://127.0.0.1:$port${OLD_WELL_KNOWN}environment" 2>/dev/null; then
  echo "MeshRouter:  answers on port $port"
else
  echo "MeshRouter:  no answer on port $port"
fi
if [ -n "$pid" ] && pgrep -P "$pid" >/dev/null; then
  echo "tunnel:   running"
else
  echo "tunnel:   not running"
fi
if [ -f "$token" ]; then
  echo "token:    $token (present)"
else
  echo "token:    $token (missing)"
fi
echo "--- $app/tunnel.log"
tail -n 15 "$app/tunnel.log" 2>/dev/null || echo "(empty)"
