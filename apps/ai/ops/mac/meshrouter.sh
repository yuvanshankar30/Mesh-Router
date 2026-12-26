#!/bin/bash
# MeshRouter on this Mac, one command each. Chats and projects are never deleted.
#   meshrouter.sh install     checks what is needed, then builds, installs and starts it
#   meshrouter.sh update      gets the newest version and installs it
#   meshrouter.sh undo        goes back to the version before (run it again to go forward)
#   meshrouter.sh status      shows the version, server, tunnel and gate token
#   meshrouter.sh renew       gives the gate a new token for this Mac
#   meshrouter.sh uninstall   removes the program (--remove-token: the tunnel token too)
# Every one is safe to run again. install, update and undo restart the server, which stops agents
# that are working right then.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
source=$(cd "$here/../../meshrouter" && pwd)
app="$HOME/Library/Application Support/MeshRouter"
runner="$app/runner"
port=47821
domain="gui/$(id -u)"

stop() { echo "$1" >&2; exit 1; }
answers() { curl -fsS -m 3 -o /dev/null "http://127.0.0.1:$port/.well-known/t3/environment" 2>/dev/null; }
version() { cat "$1/meshrouter-version" 2>/dev/null || echo "unknown version"; }
gate_token() { "$runner/MeshRouter" "$here/../gate-token.mjs" "$1" "$runner/app/dist/bin.mjs" "$runner/t3" "${@:2}"; }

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
  found=$(cloudflared --version 2>/dev/null | awk '{ print $3; exit }') || true
  [ "$(printf '%s\n' 2025.7.0 "${found:-0}" | sort -V | head -1)" = 2025.7.0 ] ||
    need "cloudflared 2025.7.0 or newer (found: ${found:-none}). Run: brew install cloudflared, or get it from https://developers.cloudflare.com/tunnel/downloads/"
  free=$(df -g "$HOME" | awk 'NR == 2 { print $4 }')
  [ "$free" -ge 8 ] || need "8 GB of free disk space (found: $free GB)"
  launchctl print "$domain" >/dev/null 2>&1 || need "You to be signed in at its own screen, so background programs can start"
  if [ ! -d "$runner/app" ] && nc -z 127.0.0.1 "$port" 2>/dev/null; then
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

ask_tunnel_token() {
  [ ! -f "$app/tunnel-token" ] && [ -t 0 ] || return 0
  local text
  echo
  echo "Tunnel token: lets the MeshRouter site reach this Mac. In the Cloudflare dashboard, make a"
  echo "tunnel for this Mac and copy the install command it shows. See apps/ai/ops/README.md."
  read -rsp "Paste it here (nothing shows), or press Return to do this later: " text
  echo
  [ -n "$text" ] || return 0
  text=$(grep -oE 'eyJ[A-Za-z0-9+/=_-]{20,}' <<<"$text" | tail -1) ||
    stop "That is not a tunnel token (they start with eyJ). Run install again to retry."
  mkdir -p "$app"
  chmod 700 "$app"
  (umask 077 && printf '%s\n' "$text" >"$app/tunnel-token")
}

# Once a day, opens a message when the gate's token is in its last week.
install_reminder() {
  local label=com.example.meshrouter.token plist value
  plist="$HOME/Library/LaunchAgents/$label.plist"
  cp "$here/../gate-token.mjs" "$app/gate-token.mjs"
  plutil -create xml1 "$plist"
  plutil -insert Label -string "$label" "$plist"
  plutil -insert StartCalendarInterval -json '{"Hour": 10, "Minute": 0}' "$plist"
  plutil -insert ProgramArguments -array "$plist"
  for value in "$runner/MeshRouter" "$app/gate-token.mjs" remind "$runner/app/dist/bin.mjs" "$runner/t3"; do
    plutil -insert ProgramArguments -string "$value" -append "$plist"
  done
  launchctl bootout "$domain/$label" 2>/dev/null || true
  launchctl bootstrap "$domain" "$plist" || echo "The daily token check did not start. Run install again." >&2
}

# The background programs had other names before. Left running, the old server would keep the port.
remove_old_agents() {
  local plist label
  for plist in "$HOME/Library/LaunchAgents"/*.meshrouter.{server,tunnel}.plist; do
    label=$(basename "$plist" .plist)
    [[ $label != com.example.* ]] && grep -qF "$app/" "$plist" 2>/dev/null || continue
    launchctl bootout "$domain/$label" 2>/dev/null || true
    for _ in {1..30}; do launchctl print "$domain/$label" >/dev/null 2>&1 || break; sleep 1; done
    rm -f "$plist"
  done
}

install() {
  check_needs
  ask_tunnel_token
  local new work
  # Only changes to the app itself make a new version.
  new=$(git -C "$source" log -1 --format='%h (%cs)' -- .)
  [ -z "$(git -C "$source" status --porcelain -- .)" ] || new="$new with local changes"
  if [ "$new" = "$(version "$runner/app")" ] && [[ $new != *changes ]]; then
    echo "Version $new is already built. Setting up its services again."
    work="$runner"
  else
    echo "Building version $new. This takes a few minutes."
    work=$(mktemp -d)
    # shellcheck disable=SC2064 # The folder's name is fixed here on purpose.
    trap "rm -rf '$work'" EXIT
    (
      cd "$source" &&
        pnpm install --frozen-lockfile &&
        MESHROUTER_GATE=0 pnpm build &&
        pnpm --filter ./apps/server deploy --prod --legacy --ignore-scripts "$work/app"
    ) || stop "The build failed. The installed version was not changed."
    echo "$new" >"$work/app/meshrouter-version"
  fi
  remove_old_agents
  "$here/install-runner.sh" "$work/app" ||
    stop "The new version did not start. Your chats are safe. To go back: $here/meshrouter.sh undo"
  if [ -f "$app/tunnel-token" ]; then
    "$here/install.sh" --node "$runner/MeshRouter"
  else
    echo "No tunnel yet, so only this Mac can reach the server. Run install again to add it."
  fi
  install_reminder
  echo "Installed version $new."
  gate_token check || true
}

undo() {
  [ -d "$runner/app.old" ] || stop "There is no earlier version to go back to."
  local from to
  from=$(version "$runner/app")
  to=$(version "$runner/app.old")
  if "$here/install-runner.sh" "$runner/app.old"; then
    echo "Now on version $to. Your chats are kept. Run undo again to return to $from."
    return
  fi
  echo "Version $to did not start, so $from is being put back." >&2
  "$here/install-runner.sh" "$runner/app.old"
  stop "Still on version $from. A common reason: an older version can't open chats that a newer one has upgraded."
}

status() {
  [ -d "$runner/app" ] || stop "MeshRouter is not installed."
  echo "version:    $(version "$runner/app")"
  [ ! -d "$runner/app.old" ] || echo "undo gives: $(version "$runner/app.old")"
  if answers; then echo "server:     answers on port $port"; else echo "server:     NO ANSWER, see $runner/server.log"; fi
  gate_token check || true
  if [ -f "$app/config.json" ]; then "$here/status.sh"; else echo "tunnel:     not installed"; fi
}

action=${1:-}
[ $# -eq 0 ] || shift
case $action in
  install) install ;;
  # The new script takes over, because this file may just have changed.
  update) git -C "$here" pull --ff-only && exec "$here/meshrouter.sh" install ;;
  undo) undo ;;
  status) status ;;
  renew)
    [ -d "$runner/app" ] || stop "Install MeshRouter first."
    gate_token renew mac ;;
  uninstall)
    remove_old_agents
    "$here/uninstall.sh" "$@"
    echo "Your chats and projects are still in $runner. Installing again picks them up." ;;
  *) sed -n '2,8p' "$0" | cut -c3- >&2; exit 2 ;;
esac
