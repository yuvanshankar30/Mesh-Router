#!/bin/bash
# MeshRouter on this Mac, one command each. Chats and projects are never deleted.
#   meshrouter.sh install     checks what is needed, then builds, installs and starts it
#                             (--website: also asks for the tunnel token a website needs.
#                             --lan, --tailscale, --address URL: ends with a code for a phone)
#   meshrouter.sh update      gets the newest version of main and installs it
#   meshrouter.sh undo        goes back to the version before (run it again to go forward)
#   meshrouter.sh status      shows the version, server, tunnel and gate token
#   meshrouter.sh link        shows a code and link for a phone or another computer
#                             (--tailscale or --address URL, or first: lan on)
#   meshrouter.sh lan on|off  lets phones on your network reach this Mac, or stops that (off at first)
#   meshrouter.sh renew [ID]  gives the gate a new token for this Mac (ID: its name there, mac)
#   meshrouter.sh uninstall   removes the program (--remove-token: the tunnel token too)
# Every one is safe to run again. install, update and undo back up the chats before the version
# changes. Those and lan restart the server, which stops agents that are working right then. A
# MeshRouter service that this script did not set up is left alone: install, update, undo, lan and
# uninstall stop and say so, unless --replace is given.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
source=$(cd "$here/../../meshrouter" && pwd)
app="$HOME/Library/Application Support/MeshRouter"
runner="$app/runner"
# What install-runner.sh notes while the version changes: before, after, and the backup.
note="$runner/switch.note"
agents="$HOME/Library/LaunchAgents"
port=47821
domain="gui/$(id -u)"
this="this Mac"
. "$here/../unix.sh"

check_needs() {
  local missing=() found copy free
  need() { missing+=("$1"); }
  [ "$(uname)" = Darwin ] || stop "This is the Mac installer. For Windows see apps/ai/ops/windows."
  [ "$(id -u)" != 0 ] || stop "Run this without sudo: it installs for your own account."
  git --version >/dev/null 2>&1 || need "Git. Run: xcode-select --install"
  if found=$(node -p process.versions.node 2>/dev/null) && [ "${found%%.*}" -ge 26 ]; then
    # The server runs from its own copy of Node, and Homebrew's Node can't be copied.
    copy=$(mktemp -d)
    cp "$(command -v node)" "$copy/node"
    [ -n "$("$copy/node" -v 2>/dev/null)" ] ||
      need "Node from https://nodejs.org/en/download. The one found, $(command -v node), only works where it is (Homebrew's is like that)"
    rm -rf "$copy"
  else
    need "Node 26 or newer from https://nodejs.org/en/download (found: ${found:-none})"
  fi
  pnpm --version >/dev/null 2>&1 || need "pnpm. Run: npm install -g pnpm@12.26.0 (put sudo in front if it says permission denied)"
  # Only a website has a tunnel.
  if [ -n "$website" ] || [ -f "$app/tunnel-token" ]; then
    found=$(cloudflared --version 2>/dev/null | awk '{ print $3; exit }') || true
    [ "$(printf '%s\n' 2025.7.0 "${found:-0}" | sort -V | head -1)" = 2025.7.0 ] ||
      need "cloudflared 2025.7.0 or newer (found: ${found:-none}). Run: brew install cloudflared, or get it from https://developers.cloudflare.com/tunnel/downloads/"
  fi
  free=$(df -g "$HOME" | awk 'NR == 2 { print $4 }')
  [ "$free" -ge 8 ] || need "8 GB of free disk space (found: $free GB)"
  launchctl print "$domain" >/dev/null 2>&1 || need "You to be signed in at its own screen, so background programs can start"
  # With --replace, the service about to be stopped may be what holds the port.
  if [ ! -d "$runner/app" ] && { [ -z "$replace" ] || [ -z "$(in_the_way all)" ]; } &&
    nc -z 127.0.0.1 "$port" 2>/dev/null; then
    need "Port $port. Another program is using it"
  fi
  if [ "${#missing[@]}" -gt 0 ]; then
    echo "Nothing was changed. This Mac still needs:" >&2
    printf '  - %s\n' "${missing[@]}" >&2
    stop "Then open a new Terminal window and run this again."
  fi
  command -v claude codex opencode agy >/dev/null ||
    echo "Note: no agent program was found. Install Claude Code, Codex, OpenCode or Antigravity too."
}

# Once a day, opens a message when the gate's token is in its last week.
install_reminder() {
  local label=com.example.meshrouter.token plist value
  plist="$agents/$label.plist"
  cp "$here/../gate-token.mjs" "$here/../old-names.env" "$app/"
  plutil -create xml1 "$plist"
  plutil -insert Label -string "$label" "$plist"
  plutil -insert MeshRouterInstall -bool true "$plist"
  plutil -insert StartCalendarInterval -json '{"Hour": 10, "Minute": 0}' "$plist"
  plutil -insert ProgramArguments -array "$plist"
  for value in "$runner/MeshRouter" "$app/gate-token.mjs" remind "$runner/app/dist/bin.mjs" "$data"; do
    plutil -insert ProgramArguments -string "$value" -append "$plist"
  done
  launchctl bootout "$domain/$label" 2>/dev/null || true
  launchctl bootstrap "$domain" "$plist" || echo "The daily token check did not start. Run install again." >&2
}

# Whether nothing under this script's name is someone else's: the file carries this script's marker
# and runs exactly the program it installs, and what is loaded under the name came from that file.
is_ours() {
  local plist="$agents/$1.plist" program loaded
  case $1 in
    com.example.meshrouter.server) program="$runner/app/dist/bin.mjs" ;;
    com.example.meshrouter.tunnel) program="$app/meshrouter-tunnel.mjs" ;;
    *) program="$app/gate-token.mjs" ;;
  esac
  [ ! -f "$plist" ] ||
    { [ "$(plutil -extract MeshRouterInstall raw -o - "$plist" 2>/dev/null)" = true ] &&
      [ "$(plutil -extract ProgramArguments.1 raw -o - "$plist" 2>/dev/null)" = "$program" ]; } || return 1
  loaded=$(launchctl print "$domain/$1" 2>/dev/null) || return 0
  [ -f "$plist" ] || return 1
  loaded=$(sed -n 's/^[[:space:]]*path = //p' <<<"$loaded" | head -1)
  [ -z "$loaded" ] || [ "$loaded" = "$plist" ]
}

# MeshRouter services that this script did not set up: under another name, running another program,
# or loaded from a file kept elsewhere. "all" lists every one. "ours" lists only those that undo or
# uninstall would break: they use this folder, or have this script's names.
in_the_way() {
  local plist label
  for plist in "$agents"/*.meshrouter.{server,tunnel,token}.plist; do
    [ -f "$plist" ] || continue
    label=$(basename "$plist" .plist)
    [[ $label != com.example.* ]] || continue
    # Another one's daily check holds no port, so it only counts if it uses this folder.
    grep -qF "$app/" "$plist" || [[ $1 == all && $label != *.token ]] || continue
    echo "$label"
  done
  for label in com.example.meshrouter.{server,tunnel,token}; do
    is_ours "$label" || echo "$label"
  done
}

refuse_other_services() {
  local found
  found=$(in_the_way "$1")
  [ -n "$found" ] && [ -z "$replace" ] || return 0
  echo "Nothing was changed. This Mac already has a MeshRouter service that this script did not set up:" >&2
  sed 's/^/  - /' <<<"$found" >&2
  stop "To stop it and use this install instead, run this again with --replace."
}

# Only after --replace. The service's file is renamed, not deleted, so it can be put back.
replace_services() {
  local label
  [ -n "$replace" ] || return 0
  for label in $(in_the_way "$1"); do
    echo "Stopping $label, which this install replaces."
    launchctl bootout "$domain/$label" 2>/dev/null || true
    for _ in {1..30}; do launchctl print "$domain/$label" >/dev/null 2>&1 || break; sleep 1; done
    [ ! -f "$agents/$label.plist" ] || mv "$agents/$label.plist" "$agents/$label.plist.replaced"
  done
}

# Whether the service lets the network in. The file runner/lan is only the choice for the next time
# the service is written. A service from before has only the old names.
server_plist="$agents/com.example.meshrouter.server.plist"
lan_named() { [ "$(plutil -extract "EnvironmentVariables.$1LAN" raw -o - "$server_plist" 2>/dev/null)" = true ]; }
lan_open() { lan_named MESHROUTER_ || lan_named "$OLD_ENV"; }

# Closes a service that lets the network in, whatever else went wrong.
close_lan() {
  lan_open || return 0
  launchctl bootout "$domain/com.example.meshrouter.server" 2>/dev/null || true
  local start
  for start in MESHROUTER_ "$OLD_ENV"; do
    ! lan_named "$start" ||
      { plutil -insert "EnvironmentVariables.${start}HOST" -string 127.0.0.1 "$server_plist" &&
        plutil -remove "EnvironmentVariables.${start}LAN" "$server_plist"; } || break
  done
  if ! lan_open; then
    for _ in 1 2 3 4 5; do launchctl bootstrap "$domain" "$server_plist" 2>/dev/null && break; sleep 1; done
  else
    rm -f "${server_plist:?}"
  fi
}

stop_server_step() { printf '  launchctl bootout %q\n' "$domain/com.example.meshrouter.server"; }

install() {
  refuse_other_services all
  # Before anything that can refuse to go on: the service may be down.
  finish_way_back all
  check_needs
  # The daily reminder runs from here even when no tunnel is set up.
  mkdir -p "$app"
  chmod 700 "$app"
  ask_tunnel_token
  build
  replace_services all
  start_version
  if [ -f "$app/tunnel-token" ]; then
    "$here/install.sh" --node "$runner/MeshRouter"
  elif [ -f "$runner/lan" ]; then
    echo "Phones on your network can reach it. To stop that: meshrouter.sh lan off"
  fi
  install_reminder
  echo "Installed version $new."
  check_gate_token
  offer_code
}

status() {
  [ -d "$runner/app" ] || stop "MeshRouter is not installed."
  echo "version:    $(version "$runner/app")"
  echo "folder:     $data"
  [ ! -d "$runner/app.old" ] || echo "undo gives: $(version "$runner/app.old")"
  [ ! -f "$note" ] || echo "A change of version stopped halfway. Run install to finish going back."
  if answers; then echo "server:     answers on port $port"; else echo "server:     NO ANSWER, see $runner/server.log"; fi
  if lan_open; then echo "lan:        on"; else echo "lan:        off"; fi
  check_gate_token
  if [ -f "$app/config.json" ]; then "$here/status.sh"; else echo "tunnel:     not installed"; fi
}

action=${1:-}
[ $# -eq 0 ] || shift
read_args "$@"
case $action in
  install) install ;;
  update) update ;;
  undo) undo ;;
  status) status ;;
  link) link ;;
  lan) lan "${args[0]:-}" ;;
  renew)
    [ -d "$runner/app" ] || stop "Install MeshRouter first."
    gate_token renew "${args[0]:-mac}" ;;
  uninstall)
    refuse_other_services ours
    replace_services ours
    "$here/uninstall.sh" ${args[@]+"${args[@]}"}
    echo "Your chats and projects are still in $runner. Installing again picks them up."
    tailscale_note ;;
  *) sed -n '2,/^set /{/^#/s/^# \{0,1\}//p;}' "$0" >&2; exit 2 ;;
esac
