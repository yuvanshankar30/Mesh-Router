#!/bin/bash
# Installs (or updates) this computer's MeshRouter server as a systemd user service, and the tunnel's
# service when there is a tunnel token.
#   install-runner.sh <folder made by: pnpm --filter ./apps/server deploy --prod --legacy --ignore-scripts DIR>
# meshrouter.sh builds that folder and runs this. The version it replaces is kept in runner/app.old.
set -eu

port=47821
app="${XDG_DATA_HOME:-$HOME/.local/share}/meshrouter"
runner="$app/runner"
units="$HOME/.config/systemd/user"
server_unit=meshrouter-server.service
tunnel_unit=meshrouter-tunnel.service
here=$(cd "$(dirname "$0")" && pwd)
. "$here/../unix.sh"
source=${1:?the server folder}
[ -f "$source/dist/bin.mjs" ] || { echo "no server in $source" >&2; exit 1; }
node=${MESHROUTER_NODE:-$(command -v node)}
[ -n "${XDG_RUNTIME_DIR:-}" ] || export XDG_RUNTIME_DIR="/run/user/$(id -u)"
# The agents' programs, as a new terminal would find them.
path=$("${SHELL:-/bin/bash}" -lic 'printf "PATH=%s\n" "$PATH"' </dev/null 2>/dev/null | sed -n 's/^PATH=//p' | tail -n 1) || true
path=${path:-$PATH}

# A value inside double quotes in a unit file: \ and " are escaped, and % is doubled.
quoted() {
  local value=$1
  value=${value//\\/\\\\}
  value=${value//\"/\\\"}
  printf '"%s"' "${value//\%/%%}"
}
# A path that takes the rest of its line. Spaces and $ stay as they are.
rest() { printf '%s' "${1//\%/%%}"; }
# One of our settings. Under the old name too: undo starts the version before with this same file.
setting() { printf 'Environment=%s\n' "$(quoted "MESHROUTER_$1=$2")" "$(quoted "$OLD_ENV$1=$2")"; }

backup_before_switch
stage_version cp -a
mkdir -p "$units"
systemctl --user stop "$server_unit" 2>/dev/null || true
switch_version

# "meshrouter.sh lan on" leaves this file. Without it only this computer can reach the server.
if [ -f "$runner/lan" ]; then
  # A set host would win over MESHROUTER_LAN, so there is none.
  reach="UnsetEnvironment=MESHROUTER_HOST ${OLD_ENV}HOST
$(setting LAN true)"
else
  reach=$(setting HOST 127.0.0.1)
fi
# ":" keeps systemd from reading $ in a command. The server prints a live pairing code, so its
# output is not kept.
cat >"$units/$server_unit.new" <<UNIT
# MeshRouterInstall
[Unit]
Description=MeshRouter server

[Service]
ExecStartPre=:-/bin/sh -c 'if [ -n "\$(find "\$0" -size +10240k 2>/dev/null)" ]; then mv -f "\$0" "\$0.1"; fi' $(quoted "$runner/server.log")
ExecStart=:$(quoted "$runner/MeshRouter") $(quoted "$runner/app/dist/bin.mjs") serve
WorkingDirectory=$(rest "$runner/projects")
Environment=$(quoted "PATH=$path")
$(setting HOME "$data")
$reach
$(setting PORT "$port")
$(setting NO_BROWSER 1)
$(setting TELEMETRY_ENABLED false)
Environment="DO_NOT_TRACK=1"
Restart=always
RestartSec=5
StandardOutput=null
StandardError=append:$(rest "$runner/server.log")

[Install]
WantedBy=default.target
UNIT
mv -f "$units/$server_unit.new" "$units/$server_unit"
systemctl --user daemon-reload
systemctl --user enable "$server_unit" >/dev/null 2>&1 ||
  echo "Could not set MeshRouter to start by itself. Run: systemctl --user enable $server_unit" >&2
systemctl --user reset-failed "$server_unit" >/dev/null 2>&1 || true
# A failed start shows below, where it gets no answer.
systemctl --user restart "$server_unit" || true

# The tunnel is for a website only: the same watcher as on a Mac, which runs cloudflared while the
# server answers. The token stays in its file.
cloudflared=$(command -v cloudflared || true)
if [ -f "$app/tunnel-token" ] && [ -n "$cloudflared" ]; then
  chmod 600 "$app/tunnel-token"
  cp "$here/../mac/meshrouter-tunnel.mjs" "$here/../old-names.env" "$app/"
  "$runner/MeshRouter" -e '
    const [file, port, tokenFile, cloudflared, logFile] = process.argv.slice(1);
    const config = { port: Number(port), tokenFile, cloudflared, logFile };
    require("node:fs").writeFileSync(file, JSON.stringify(config, null, 2) + "\n", { mode: 0o600 });
  ' "$app/config.json" "$port" "$app/tunnel-token" "$cloudflared" "$app/tunnel.log"
  cat >"$units/$tunnel_unit" <<UNIT
# MeshRouterInstall
[Unit]
Description=MeshRouter tunnel

[Service]
ExecStart=:$(quoted "$runner/MeshRouter") $(quoted "$app/meshrouter-tunnel.mjs") $(quoted "$app/config.json")
Restart=always
RestartSec=30
StandardOutput=null
StandardError=append:$(rest "$app/tunnel-error.log")

[Install]
WantedBy=default.target
UNIT
  systemctl --user daemon-reload
  { systemctl --user enable "$tunnel_unit" >/dev/null 2>&1 && systemctl --user restart "$tunnel_unit"; } ||
    echo "The tunnel did not start. See $app/tunnel-error.log" >&2
fi

wait_for_server
