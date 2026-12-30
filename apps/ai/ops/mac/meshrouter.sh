#!/bin/bash
# MeshRouter on this Mac, one command each. Chats and projects are never deleted.
#   meshrouter.sh install     checks what is needed, then builds, installs and starts it
#                             (--website: also asks for the tunnel token a website needs)
#   meshrouter.sh update      gets the newest version of main and installs it
#   meshrouter.sh undo        goes back to the version before (run it again to go forward)
#   meshrouter.sh status      shows the version, server, tunnel and gate token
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
. "$here/names.sh"
data=$(data_folder "$runner")
# What install-runner.sh notes while the version changes: before, after, and the backup.
note="$runner/switch.note"
agents="$HOME/Library/LaunchAgents"
port=47821
domain="gui/$(id -u)"
replace=
website=

stop() { echo "$1" >&2; exit 1; }
answers() { curl -fsS -m 3 -o /dev/null "http://127.0.0.1:$port${OLD_WELL_KNOWN}environment" 2>/dev/null; }
version() { cat "$1/meshrouter-version" 2>/dev/null || echo "unknown version"; }
gate_token() { "$runner/MeshRouter" "$here/../gate-token.mjs" "$1" "$runner/app/dist/bin.mjs" "$data" "${@:2}"; }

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

ask_tunnel_token() {
  [ -n "$website" ] && [ ! -f "$app/tunnel-token" ] && [ -t 0 ] || return 0
  local text
  echo
  echo "Tunnel token: lets the MeshRouter site reach this Mac. In the Cloudflare dashboard, make a"
  echo "tunnel for this Mac and copy the install command it shows. See apps/ai/ops/README.md."
  read -rsp "Paste it here (nothing shows), or press Return to do this later: " text
  echo
  [ -n "$text" ] || return 0
  text=$(grep -oE 'eyJ[A-Za-z0-9+/=_-]{20,}' <<<"$text" | tail -1) ||
    stop "That is not a tunnel token (they start with eyJ). Run install --website again to retry."
  (umask 077 && printf '%s\n' "$text" >"$app/tunnel-token")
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

# Backs up the chats before the version changes, with the first of the given servers that has the
# command: the newer one first, which has the newer backup and can read an older database.
backup_chats() {
  local node="$runner/MeshRouter" server help
  # install-runner.sh does the same when run by hand. This also covers putting a version back.
  export MESHROUTER_BACKED_UP=1
  [ -d "$data" ] || return 0
  [ -x "$node" ] || node=node
  for server in "$@"; do
    [ -f "$server" ] || continue
    # A version without the command prints other help. Without --help it would start a server.
    help=$("$node" "$server" backup --help </dev/null 2>/dev/null) || true
    [[ $help == *--keep* ]] || continue
    echo "Backing up the chats first."
    # The same accounts the service sees, whatever this Terminal has set.
    env -u CLAUDE_CONFIG_DIR -u CODEX_HOME "$node" "$server" backup --base-dir "$data" </dev/null ||
      stop "The backup failed, so the installed version was not changed."
    return 0
  done
  stop "Neither version can back up the chats, so the installed version was not changed."
}

# Puts back the version that ran before the change noted in switch.note, and starts it.
way_back() {
  local old from='' dir
  read -r old <"$note"
  for dir in "$runner/app" "$runner/app.old" "$runner/app.new"; do
    [ ! -d "$dir" ] || [ "$(version "$dir")" != "$old" ] || { from=$dir; break; }
  done
  [ -n "$from" ] || return 1
  if [ "$from" = "$runner/app.new" ]; then
    rm -rf "$runner/app"
    mv "$from" "$runner/app"
    from=$runner/app
  fi
  export MESHROUTER_BACKED_UP=1
  # The server's own copy of Node does, so a missing or changed Node cannot stop this.
  MESHROUTER_NODE="$([ -x "$runner/MeshRouter" ] && echo "$runner/MeshRouter")" \
    "$here/install-runner.sh" "$from"
}

# The version before did not start either: says how to go back to the chats as they were.
explain_restore() {
  local old new backup='' dir newer=''
  { read -r old; read -r new; read -r backup || true; } <"$note"
  for dir in "$runner/app" "$runner/app.old"; do
    [ ! -d "$dir" ] || [ "$(version "$dir")" != "$new" ] || newer=$dir
  done
  echo "Version $old did not start. Your chats are safe. See $runner/server.log" >&2
  [ -n "$backup" ] && [ -n "$newer" ] || stop "No backup from before the change was noted."
  echo "If it can't open chats that $new upgraded, go back to the backup from before the change." >&2
  echo "What was written since stays in ${data##*/}.upgraded. Run:" >&2
  # Stopped first, or the service would make a new folder while it is being restored.
  printf '  launchctl bootout %q\n' "$domain/com.example.meshrouter.server" >&2
  printf '  mv %q %q\n' "$data" "$data.upgraded" >&2
  printf '  %q %q restore %q --into %q\n' "$runner/MeshRouter" "$newer/dist/bin.mjs" \
    "$data.upgraded/${backup#"$data/"}" "$data" >&2
  stop "Then run meshrouter.sh install, and sign in to your accounts again."
}

# An install or undo that stopped halfway left a note. The next run finishes going back first.
finish_way_back() {
  [ -f "$note" ] || return 0
  local old new
  { read -r old; read -r new; } <"$note"
  echo "An earlier change from $old to $new stopped halfway. Going back to $old."
  replace_services "$1"
  way_back || explain_restore
  stop "Version $old is back. Run this again to make the change."
}

install() {
  refuse_other_services all
  # Before anything that can refuse to go on: the service may be down.
  finish_way_back all
  check_needs
  # The daily reminder runs from here even when no tunnel is set up.
  mkdir -p "$app"
  chmod 700 "$app"
  ask_tunnel_token
  local new work had=
  # Only changes to the app itself make a new version.
  new=$(git -C "$source" log -1 --format='%h (%cs)' -- .)
  [ -z "$(git -C "$source" status --porcelain -- .)" ] || new="$new with local changes"
  [ ! -d "$runner/app" ] || had=$(version "$runner/app")
  if [ "$new" = "$had" ] && [[ $new != *changes ]]; then
    echo "Version $new is already built. Setting up its services again."
    work="$runner"
  else
    echo "Building version $new. This takes a few minutes."
    work=$(mktemp -d)
    # Not quoted into the trap's text: the path may hold any character.
    built=$work
    trap 'rm -rf "$built"' EXIT
    (
      cd "$source" &&
        pnpm install --frozen-lockfile &&
        MESHROUTER_GATE=0 pnpm build &&
        pnpm --filter ./apps/server deploy --prod --legacy --ignore-scripts "$work/app"
    ) || stop "The build failed. The installed version was not changed."
    echo "$new" >"$work/app/meshrouter-version"
    backup_chats "$work/app/dist/bin.mjs" "$runner/app/dist/bin.mjs"
  fi
  replace_services all
  "$here/install-runner.sh" "$work/app" || go_back "$had" "$new"
  if [ -f "$app/tunnel-token" ]; then
    "$here/install.sh" --node "$runner/MeshRouter"
  elif [ -f "$runner/lan" ]; then
    echo "Phones on your network can reach it. To stop that: meshrouter.sh lan off"
  else
    echo "Only this computer can reach it. For a phone: meshrouter.sh lan on"
  fi
  install_reminder
  echo "Installed version $new."
  check_gate_token
}

# Only a website uses the gate token, and only with a tunnel.
check_gate_token() {
  [ ! -f "$app/tunnel-token" ] || gate_token check || true
}

# The server reads this choice when install-runner.sh writes its service, so it outlasts an update.
lan() {
  case $1 in
    on | off) ;;
    *) stop "Use: meshrouter.sh lan on, or meshrouter.sh lan off" ;;
  esac
  refuse_other_services ours
  finish_way_back ours
  [ -d "$runner/app" ] || stop "Install MeshRouter first."
  replace_services ours
  if [ "$1" = on ]; then touch "$runner/lan"; else rm -f "$runner/lan"; fi
  MESHROUTER_NODE="$runner/MeshRouter" "$here/install-runner.sh" "$runner/app" ||
    stop "MeshRouter did not start. See $runner/server.log"
  if [ "$1" = on ]; then
    echo "Phones on your network can now reach this Mac. What they send is not encrypted there."
  else
    echo "Only this Mac can reach it now."
  fi
}

# After a new version did not start: puts the one before back, and stops with a failure either way.
go_back() {
  local had=$1 new=$2
  [ -f "$note" ] || stop "Version $new did not start. Your chats are safe. See $runner/server.log"
  echo "Version $new did not start, so $had is being put back." >&2
  way_back || explain_restore
  stop "The update failed. Still on version $had. Your chats are safe."
}

undo() {
  refuse_other_services ours
  finish_way_back ours
  [ -d "$runner/app.old" ] || stop "There is no earlier version to go back to."
  local from to
  from=$(version "$runner/app")
  to=$(version "$runner/app.old")
  backup_chats "$runner/app/dist/bin.mjs" "$runner/app.old/dist/bin.mjs"
  replace_services ours
  if "$here/install-runner.sh" "$runner/app.old"; then
    echo "Now on version $to. Your chats are kept. Run undo again to return to $from."
    return
  fi
  echo "Version $to did not start, so $from is being put back." >&2
  way_back || explain_restore
  stop "Still on version $from. A common reason: an older version can't open chats that a newer one has upgraded."
}

status() {
  [ -d "$runner/app" ] || stop "MeshRouter is not installed."
  echo "version:    $(version "$runner/app")"
  echo "folder:     $data"
  [ ! -d "$runner/app.old" ] || echo "undo gives: $(version "$runner/app.old")"
  [ ! -f "$note" ] || echo "A change of version stopped halfway. Run install to finish going back."
  if answers; then echo "server:     answers on port $port"; else echo "server:     NO ANSWER, see $runner/server.log"; fi
  if [ -f "$runner/lan" ]; then echo "lan:        on"; else echo "lan:        off"; fi
  check_gate_token
  if [ -f "$app/config.json" ]; then "$here/status.sh"; else echo "tunnel:     not installed"; fi
}

# Updates come from main only, so a half-finished branch never becomes the installed version.
update() {
  local branch changes
  refuse_other_services all
  finish_way_back all
  branch=$(git -C "$here" symbolic-ref --short -q HEAD) || branch=
  [ "$branch" = main ] ||
    stop "Nothing was changed. Update installs only main, and this copy is on ${branch:-no branch}."
  changes=$(git -C "$here" status --porcelain) || stop "Nothing was changed. Git could not read this copy."
  [ -z "$changes" ] ||
    stop "Nothing was changed. Update needs a clean copy, and this one has changes of its own."
  git -C "$here" pull --ff-only || stop "Getting the newest version failed. Nothing was installed."
  # The new script takes over, because this file may just have changed.
  exec "$here/meshrouter.sh" install ${replace:+--replace}
}

action=${1:-}
[ $# -eq 0 ] || shift
args=()
for arg; do
  case $arg in
    --replace) replace=1 ;;
    --website) website=1 ;;
    *) args+=("$arg") ;;
  esac
done
case $action in
  install) install ;;
  update) update ;;
  undo) undo ;;
  status) status ;;
  lan) lan "${args[0]:-}" ;;
  renew)
    [ -d "$runner/app" ] || stop "Install MeshRouter first."
    gate_token renew "${args[0]:-mac}" ;;
  uninstall)
    refuse_other_services ours
    replace_services ours
    "$here/uninstall.sh" ${args[@]+"${args[@]}"}
    echo "Your chats and projects are still in $runner. Installing again picks them up." ;;
  *) sed -n '2,/^set /{/^#/s/^# \{0,1\}//p;}' "$0" >&2; exit 2 ;;
esac
