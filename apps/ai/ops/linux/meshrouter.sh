#!/bin/bash
# MeshRouter on this Linux computer, server or virtual machine, one command each. It runs as your own
# systemd user service, never as root. Chats and projects are never deleted.
#   meshrouter.sh install     checks what is needed, then builds, installs and starts it
#                             (--website: also asks for the tunnel token a website needs.
#                             --lan, --tailscale, --address URL: ends with a code for a phone)
#   meshrouter.sh update      gets the newest version of main and installs it
#   meshrouter.sh undo        goes back to the version before (run it again to go forward)
#   meshrouter.sh status      shows the version, server, tunnel and gate token
#   meshrouter.sh link        shows a code and link for a phone or another computer
#                             (--tailscale or --address URL, or first: lan on)
#   meshrouter.sh lan on|off  lets phones on your network reach this computer, or stops that (off at first)
#   meshrouter.sh renew [ID]  gives the gate a new token for this computer (ID: its name there, linux)
#   meshrouter.sh uninstall   removes the program (--remove-token: the tunnel token too)
# Every one is safe to run again. install, update and undo back up the chats before the version
# changes. Those and lan restart the server, which stops agents that are working right then. A
# MeshRouter service that this script did not set up is left alone: install, update, undo, lan and
# uninstall stop and say so, unless --replace is given.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
source=$(cd "$here/../../meshrouter" && pwd)
app="${XDG_DATA_HOME:-$HOME/.local/share}/meshrouter"
runner="$app/runner"
# What install-runner.sh notes while the version changes: before, after, and the backup.
note="$runner/switch.note"
units="$HOME/.config/systemd/user"
server_unit=meshrouter-server.service
tunnel_unit=meshrouter-tunnel.service
port=47821
this="this computer"
. "$here/../unix.sh"
# Unset when you got here with su or sudo -i. systemctl --user needs it.
[ -n "${XDG_RUNTIME_DIR:-}" ] || export XDG_RUNTIME_DIR="/run/user/$(id -u)"

check_system() {
  [ "$(uname)" = Linux ] ||
    stop "This is the Linux installer. For a Mac see apps/ai/ops/mac, for Windows apps/ai/ops/windows."
  [ "$(id -u)" != 0 ] ||
    stop "Run this as an ordinary user, not root: agents run as that user. To make one: sudo adduser meshrouter. Then sign in as it."
  systemctl --user show-environment >/dev/null 2>&1 || {
    echo "Nothing was changed. systemd user services do not answer (systemctl --user)." >&2
    echo "If you got here with su or sudo -i, sign in as $(id -un) directly (ssh or the screen) and run this again." >&2
    echo "Without systemd, build and run MeshRouter by hand, and keep that terminal open:" >&2
    printf '  cd %q && pnpm install && pnpm build && node apps/server/dist/bin.mjs serve\n' "$source" >&2
    exit 1
  }
}

check_needs() {
  local missing=() found copy free busy memory
  need() { missing+=("$1"); }
  command -v curl >/dev/null || need "curl. Install it with your system's installer, such as: sudo apt install curl"
  git --version >/dev/null 2>&1 || need "Git. Install it with your system's installer, such as: sudo apt install git"
  if found=$(node -p process.versions.node 2>/dev/null) && [ "${found%%.*}" -ge 26 ]; then
    # The server runs from its own copy of Node. Some system packages only work where they are.
    copy=$(mktemp -d)
    cp "$(command -v node)" "$copy/node"
    [ "$("$copy/node" -v 2>/dev/null)" = "v$found" ] ||
      need "Node from https://nodejs.org/en/download. The one found, $(command -v node), only works where it is"
    rm -rf "${copy:?}"
  else
    need "Node 26 or newer from https://nodejs.org/en/download (found: ${found:-none})"
  fi
  pnpm --version >/dev/null 2>&1 || need "pnpm. Run: npm install -g pnpm@12.26.0 (put sudo in front if it says permission denied)"
  # Only a website has a tunnel.
  if [ -n "$website" ] || [ -f "$app/tunnel-token" ]; then
    found=$(cloudflared --version 2>/dev/null | awk '{ print $3; exit }') || true
    [ "$(printf '%s\n' 2025.7.0 "${found:-0}" | sort -V | head -1)" = 2025.7.0 ] ||
      need "cloudflared 2025.7.0 or newer (found: ${found:-none}). Get it from https://developers.cloudflare.com/tunnel/downloads/"
  fi
  free=$(df -Pk "$HOME" | awk 'NR == 2 { print int($4 / 1048576) }')
  [ "$free" -ge 8 ] || need "8 GB of free disk space (found: $free GB)"
  # With --replace, the service about to be stopped may be what holds the port. curl says 7 when
  # nothing listens there.
  if command -v curl >/dev/null && [ ! -d "$runner/app" ] && { [ -z "$replace" ] || [ -z "$(in_the_way)" ]; }; then
    busy=0
    curl -s -o /dev/null -m 2 "http://127.0.0.1:$port/" 2>/dev/null || busy=$?
    [ "$busy" = 7 ] || need "Port $port. Another program is using it"
  fi
  if [ "${#missing[@]}" -gt 0 ]; then
    echo "Nothing was changed. This computer still needs:" >&2
    printf '  - %s\n' "${missing[@]}" >&2
    stop "Then open a new terminal and run this again."
  fi
  # A computer sold as 4 GB reports a little less.
  memory=$(awk '/^(MemTotal|SwapTotal):/ { kb += $2 } END { print int(kb / 1024) }' \
    "${MESHROUTER_MEMINFO:-/proc/meminfo}" 2>/dev/null) || memory=
  [ -z "$memory" ] || [ "$memory" -ge 3600 ] ||
    echo "Note: less than 4 GB of memory and swap together. If the build fails, add swap and run this again."
  command -v claude codex opencode agy >/dev/null ||
    echo "Note: no agent program was found. Install Claude Code, Codex, OpenCode or Antigravity too."
}

# A path as a unit file writes it, where % is doubled.
in_unit() { printf '%s' "${1//\%/%%}"; }

# Whether nothing under this script's name is someone else's: the file carries this script's marker
# and uses this folder, and what systemd loads under the name is that file.
is_ours() {
  local file="$units/$1" loaded
  if [ -f "$file" ]; then
    [ "$(head -n 1 "$file")" = "# MeshRouterInstall" ] && grep -qF "$(in_unit "$app/")" "$file" || return 1
  fi
  loaded=$(systemctl --user show -p FragmentPath --value "$1" 2>/dev/null) || return 0
  [ -z "$loaded" ] || [ "$loaded" = "$file" ]
}

# MeshRouter services that this script did not set up: another one that uses this folder, or one
# under this script's names that it did not write.
in_the_way() {
  local file name
  for file in "$units"/*[Mm]esh[Rr]outer*.service; do
    [ -f "$file" ] || continue
    name=$(basename "$file")
    [ "$name" != "$server_unit" ] && [ "$name" != "$tunnel_unit" ] || continue
    ! grep -qF -e "$app/" -e "$(in_unit "$app/")" "$file" || echo "$name"
  done
  for name in "$server_unit" "$tunnel_unit"; do
    is_ours "$name" || echo "$name"
  done
}

refuse_other_services() {
  local found
  found=$(in_the_way)
  [ -n "$found" ] && [ -z "$replace" ] || return 0
  echo "Nothing was changed. This computer already has a MeshRouter service that this script did not set up:" >&2
  sed 's/^/  - /' <<<"$found" >&2
  stop "To stop it and use this install instead, run this again with --replace."
}

# Only after --replace. The service's file is renamed, not deleted, so it can be put back.
replace_services() {
  local name
  [ -n "$replace" ] || return 0
  for name in $(in_the_way); do
    echo "Stopping $name, which this install replaces."
    systemctl --user stop "$name" 2>/dev/null || true
    systemctl --user disable "$name" >/dev/null 2>&1 || true
    [ ! -f "$units/$name" ] || mv "$units/$name" "$units/$name.replaced"
  done
  systemctl --user daemon-reload
}

# Whether the service lets the network in. The file runner/lan is only the choice for the next time
# the service is written. A service from before has only the old name.
lan_open() {
  grep -qx -e 'Environment="MESHROUTER_LAN=true"' -e "Environment=\"${OLD_ENV}LAN=true\"" "$units/$server_unit" 2>/dev/null
}

# Closes a service that lets the network in, whatever else went wrong.
close_lan() {
  local file="$units/$server_unit"
  lan_open || return 0
  if sed -E -e '/^UnsetEnvironment=/d' \
    -e "s/^Environment=\"(MESHROUTER_|$OLD_ENV)LAN=true\"\$/Environment=\"\1HOST=127.0.0.1\"/" "$file" >"$file.new" &&
    mv -f "$file.new" "$file"; then
    systemctl --user daemon-reload
    systemctl --user restart "$server_unit" || true
  else
    systemctl --user stop "$server_unit" || true
    systemctl --user disable "$server_unit" >/dev/null 2>&1 || true
  fi
}

stop_server_step() { echo "  systemctl --user stop $server_unit"; }

# A user's services stop at sign-out unless the user may linger.
keep_after_sign_out() {
  local who
  who=$(id -un)
  loginctl --no-ask-password enable-linger "$who" >/dev/null 2>&1 ||
    echo "MeshRouter stops when you sign out. To keep it on: sudo loginctl enable-linger $who"
}

install() {
  check_system
  refuse_other_services
  # Before anything that can refuse to go on: the service may be down.
  finish_way_back all
  check_needs
  mkdir -p "$app"
  chmod 700 "$app"
  ask_tunnel_token
  build
  replace_services
  start_version
  keep_after_sign_out
  if [ -f "$runner/lan" ]; then
    echo "Phones on your network can reach it. To stop that: meshrouter.sh lan off"
  fi
  echo "Installed version $new."
  check_gate_token
  offer_code
}

status() {
  local who tunnel="not installed"
  [ -d "$runner/app" ] || stop "MeshRouter is not installed."
  echo "version:    $(version "$runner/app")"
  echo "folder:     $data"
  [ ! -d "$runner/app.old" ] || echo "undo gives: $(version "$runner/app.old")"
  [ ! -f "$note" ] || echo "A change of version stopped halfway. Run install to finish going back."
  if answers; then echo "server:     answers on port $port"; else echo "server:     NO ANSWER, see $runner/server.log"; fi
  if lan_open; then echo "lan:        on"; else echo "lan:        off"; fi
  who=$(id -un)
  [ "$(loginctl show-user "$who" -p Linger --value 2>/dev/null)" = yes ] ||
    echo "sign out:   MeshRouter stops. To keep it on: sudo loginctl enable-linger $who"
  check_gate_token
  if [ -f "$units/$tunnel_unit" ]; then
    if systemctl --user is-active --quiet "$tunnel_unit"; then tunnel="watcher running, see $app/tunnel.log"
    else tunnel="NOT RUNNING, see $app/tunnel.log"; fi
  fi
  echo "tunnel:     $tunnel"
}

uninstall() {
  case ${args[0]:-} in '' | --remove-token) ;; *) stop "Use: meshrouter.sh uninstall [--remove-token]" ;; esac
  check_system
  refuse_other_services
  replace_services
  local name
  for name in "$tunnel_unit" "$server_unit"; do
    [ -f "$units/$name" ] || continue
    systemctl --user stop "$name" 2>/dev/null || true
    systemctl --user disable "$name" >/dev/null 2>&1 || true
    rm -f "${units:?}/${name:?}"
  done
  systemctl --user daemon-reload
  rm -rf "${runner:?}/app" "${runner:?}/app.new" "${runner:?}/app.old"
  rm -f "${note:?}" "${runner:?}/lan" "${runner:?}/MeshRouter" "${runner:?}/server.log" "${runner:?}/server.log.1"
  rm -f "${app:?}/meshrouter-tunnel.mjs" "${app:?}/old-names.env" "${app:?}/config.json" "${app:?}/tunnel.log" "${app:?}/tunnel.log.1" \
    "${app:?}/tunnel-error.log"
  [ "${args[0]:-}" != --remove-token ] || rm -f "${app:?}/tunnel-token"
  rmdir "$app" 2>/dev/null || echo "Kept $app (it still holds files)."
  echo "Removed MeshRouter. Your chats and projects are still in $runner. Installing again picks them up."
  tailscale_note
}

action=${1:-}
[ $# -eq 0 ] || shift
read_args "$@"
case $action in
  install) install ;;
  update)
    check_system
    update ;;
  undo)
    check_system
    undo ;;
  status) status ;;
  link) link ;;
  lan)
    check_system
    lan "${args[0]:-}" ;;
  renew)
    [ -d "$runner/app" ] || stop "Install MeshRouter first."
    gate_token renew "${args[0]:-linux}" ;;
  uninstall) uninstall ;;
  *) sed -n '2,/^set /{/^#/s/^# \{0,1\}//p;}' "$0" >&2; exit 2 ;;
esac
