#!/bin/sh
# Stops and removes the LaunchAgents. The token file is kept unless --remove-token is given, and
# the runner's threads and projects (runner/data, runner/projects) are always kept.
# MeshRouter is not touched.
set -eu

label=com.example.meshrouter.tunnel
app="$HOME/Library/Application Support/MeshRouter"
plist="$HOME/Library/LaunchAgents/$label.plist"
server=com.example.meshrouter.server
reminder=com.example.meshrouter.token

case "${1:-}" in
  '' | --remove-token) ;;
  *) echo "usage: uninstall.sh [--remove-token]" >&2; exit 2 ;;
esac

if [ "${MESHROUTER_NO_LAUNCHCTL:-}" != 1 ]; then
  launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
  launchctl bootout "gui/$(id -u)/$server" 2>/dev/null || true
  launchctl bootout "gui/$(id -u)/$reminder" 2>/dev/null || true
fi
rm -rf "$app/runner/app" "$app/runner/app.new" "$app/runner/app.old"
rm -f "$app/runner/switch.note" "$app/runner/lan"
rm -f "$HOME/Library/LaunchAgents/$reminder.plist" "$app/gate-token.mjs"
rm -f "$HOME/Library/LaunchAgents/$server.plist" "$app/runner/MeshRouter" "$app/runner/server.log"
rm -f "$plist" "$app/old-names.env" "$app/meshrouter-tunnel.mjs" "$app/config.json" \
  "$app/tunnel.log" "$app/tunnel.log.1" "$app/launchd-error.log"
if [ "${1:-}" = --remove-token ]; then
  rm -f "$app/tunnel-token"
fi
rmdir "$app" 2>/dev/null || echo "Kept $app (it still holds files)."
echo "Removed $label, $server and $reminder."
