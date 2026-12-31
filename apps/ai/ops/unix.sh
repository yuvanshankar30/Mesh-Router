# What mac/meshrouter.sh and linux/meshrouter.sh, and their install-runner.sh, have in common.
# Read by those scripts, not run. It has to work with bash 3.2 (macOS) and with GNU tools (Linux).
# Each script sets here (its own folder), runner (where the program and chats are) and port.
# meshrouter.sh also sets source (the app's source), app, this ("this Mac" or "this computer") and
# note, and has refuse_other_services, replace_services, stop_server_step, lan_open and close_lan.

. "$here/../mac/names.sh"
# Where the chats are.
data=$(data_folder "$runner")

stop() { echo "$1" >&2; exit 1; }
answers() { curl -fsS -m 3 -o /dev/null "http://127.0.0.1:$port${OLD_WELL_KNOWN}environment" 2>/dev/null; }
version() { cat "$1/meshrouter-version" 2>/dev/null || echo "unknown version"; }
gate_token() { "$runner/MeshRouter" "$here/../gate-token.mjs" "$1" "$runner/app/dist/bin.mjs" "$data" "${@:2}"; }
# This script, ready to copy into a terminal.
command_path() { printf '%q' "$here/meshrouter.sh"; }

# The words and flags after the action. What is not a flag here stays in args.
read_args() {
  replace= website= open_lan= tailscale= address=
  args=()
  while [ $# -gt 0 ]; do
    case $1 in
      --replace) replace=1 ;;
      --website) website=1 ;;
      --lan) open_lan=1 ;;
      --tailscale) tailscale=1 ;;
      --address)
        [ -n "${2:-}" ] || stop "--address needs an address, such as https://vm.example.com"
        address=$2
        shift ;;
      *) args+=("$1") ;;
    esac
    shift
  done
  [ -z "$tailscale" ] || [ -z "$address" ] || stop "Use --tailscale or --address, not both."
}

ask_tunnel_token() {
  [ -n "$website" ] && [ ! -f "$app/tunnel-token" ] && [ -t 0 ] || return 0
  local text
  echo
  echo "Tunnel token: lets the MeshRouter site reach $this. In the Cloudflare dashboard, make a"
  echo "tunnel for $this and copy the install command it shows. See apps/ai/ops/README.md."
  read -rsp "Paste it here (nothing shows), or press Return to do this later: " text
  echo
  [ -n "$text" ] || return 0
  text=$(grep -oE 'eyJ[A-Za-z0-9+/=_-]{20,}' <<<"$text" | tail -1) ||
    stop "That is not a tunnel token (they start with eyJ). Run install --website again to retry."
  (umask 077 && printf '%s\n' "$text" >"$app/tunnel-token")
}

# Builds this copy of the app, unless it is the installed one. Sets new and had (the two versions)
# and work (the folder whose app folder is the program to install).
build() {
  had=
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
        # The iPhone app's packages are a third of all, and the server needs none.
        pnpm install --frozen-lockfile --filter '!@meshrouter/mobile' &&
        MESHROUTER_GATE=0 pnpm build &&
        pnpm --filter ./apps/server deploy --prod --legacy --ignore-scripts "$work/app" &&
        node scripts/trim-server-install.ts "$work/app"
    ) || stop "The build failed. The installed version was not changed."
    echo "$new" >"$work/app/meshrouter-version"
    backup_chats "$work/app/dist/bin.mjs" "$runner/app/dist/bin.mjs"
  fi
}

# Installs what build made. --lan is turned on with it, and taken back if it does not start.
start_version() {
  local had_lan=
  [ ! -f "$runner/lan" ] || had_lan=1
  [ -z "$open_lan" ] || { mkdir -p "$runner" && touch "$runner/lan"; }
  "$here/install-runner.sh" "$work/app" || {
    # The service may be set up already, and would let the network in once it does start.
    [ -n "$had_lan" ] || { rm -f "$runner/lan"; close_lan; }
    go_back "$had" "$new"
  }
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
  stop_server_step >&2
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
  # The new script takes over, because this file may just have changed. An update shows no code.
  MESHROUTER_NO_LINK=1 exec "$here/meshrouter.sh" install ${replace:+--replace}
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
  MESHROUTER_NODE="$runner/MeshRouter" "$here/install-runner.sh" "$runner/app" || {
    # It can stop before the service is written again.
    [ "$1" = on ] || close_lan
    stop "MeshRouter did not start. See $runner/server.log"
  }
  if [ "$1" = on ]; then
    echo "Phones on your network can now reach $this. What they send is not encrypted there."
    echo "For a code: $(command_path) link"
  else
    echo "It is closed to your network now. A link made with --tailscale or --address still works."
    tailscale_note
  fi
}

# Tailscale keeps passing its address on to this port, also after an update or uninstall.
tailscale_note() {
  [[ $(tailscale serve status 2>/dev/null || true) == *"127.0.0.1:$port"* ]] || return 0
  echo "Devices in your tailnet can still open port $port. To stop that: tailscale serve --https=443 --set-path=/ off"
}

# The ways a phone or another computer can get to this one. The first argument goes above them.
choices() {
  local command
  command=$(command_path)
  echo "$1"
  echo "  With Tailscale on both devices (safest, works anywhere):  $command link --tailscale"
  echo "  On the same network, not encrypted:                       $command lan on, then $command link"
  echo "  With an address of your own:                              $command link --address https://…"
}

# A code and link for a phone or another computer. The server's pair command makes them.
link() {
  [ -d "$runner/app" ] || stop "Install MeshRouter first."
  answers || stop "MeshRouter is not running. Look at: $(command_path) status"
  local how=()
  if [ -n "$tailscale" ]; then
    how=(--tailscale)
  elif [ -n "$address" ]; then
    how=(--address "$address")
  elif ! lan_open; then
    choices "Other devices can't reach this computer yet. Pick one:"
    return 1
  fi
  "$runner/MeshRouter" "$runner/app/dist/bin.mjs" pair --base-dir "$data" ${how[@]+"${how[@]}"}
}

# How install ends: with a code, or with how to get one. A code that fails leaves the install be.
offer_code() {
  local again
  if [ -n "$tailscale$address" ] || lan_open; then
    [ -z "${MESHROUTER_NO_LINK:-}" ] || return 0
    echo
    again="$(command_path) link${tailscale:+ --tailscale}"
    [ -z "$address" ] || again="$again --address $(printf '%q' "$address")"
    (link) || echo "MeshRouter is installed, but there is no code yet (see above). Try again: $again"
  elif [ ! -f "$app/tunnel-token" ]; then
    # A website connects phones itself.
    tailscale_note
    choices "It is not open to your network. For a phone: meshrouter.sh lan on, or pick another way:"
  fi
}

# Only a website uses the gate token, and only with a tunnel.
check_gate_token() {
  [ ! -f "$app/tunnel-token" ] || gate_token check || true
}

# The rest is for install-runner.sh, which also sets source (the new server folder) and node.

# Run by hand, install-runner.sh backs the chats up before the version changes. meshrouter.sh
# already has.
backup_before_switch() {
  [ -z "${MESHROUTER_BACKED_UP:-}" ] && [ -d "$data" ] &&
    ! cmp -s "$runner/app/meshrouter-version" "$source/meshrouter-version" || return 0
  local server
  for server in "$source/dist/bin.mjs" "$runner/app/dist/bin.mjs"; do
    [ -f "$server" ] || continue
    # A version without the command prints other help. Without --help it would start a server.
    case $("$node" "$server" backup --help </dev/null 2>/dev/null || true) in *--keep*) ;; *) continue ;; esac
    echo "Backing up the chats first."
    env -u CLAUDE_CONFIG_DIR -u CODEX_HOME "$node" "$server" backup --base-dir "$data" </dev/null ||
      stop "The backup failed, so the installed version was not changed."
    return 0
  done
  stop "Neither version can back up the chats, so the installed version was not changed."
}

# Puts the new program and its own copy of Node beside the installed ones. The arguments are the
# command that copies a folder. Then notes the change, so a run that stops halfway can be put back.
stage_version() {
  mkdir -p "$runner/projects"
  chmod 700 "$runner"
  rm -rf "$runner/app.new"
  "$@" "$source" "$runner/app.new"
  # Its own copy, so an nvm upgrade cannot break it and macOS asks about folders under its own name.
  # Moved into place, because a program whose file is overwritten while it runs can be stopped.
  # On a Mac -c shares the file's room on the disk. Elsewhere cp may not know it.
  cp -c "$node" "$runner/MeshRouter.new" 2>/dev/null || cp "$node" "$runner/MeshRouter.new"
  [ -n "$("$runner/MeshRouter.new" -v 2>/dev/null)" ] ||
    { rm -rf "$runner/MeshRouter.new" "$runner/app.new"; stop "$node does not work as a copy. Use Node from https://nodejs.org"; }
  mv -f "$runner/MeshRouter.new" "$runner/MeshRouter"

  # Noted before the switch and cleared after a checked start. An earlier note stays: it names the
  # last version that was seen to work.
  local note=$runner/switch.note latest dir
  if [ -d "$runner/app" ] && [ ! -f "$note" ] &&
    ! cmp -s "$runner/app/meshrouter-version" "$runner/app.new/meshrouter-version"; then
    latest=$(ls -d "$data/backups"/meshrouter-backup-* 2>/dev/null | tail -1) || true
    for dir in app app.new; do
      version "$runner/$dir"
    done >"$note.tmp"
    echo "$latest" >>"$note.tmp"
    mv "$note.tmp" "$note"
  fi
}

# With the server stopped. Installing the same version again must not replace the earlier version
# kept for undo.
switch_version() {
  if [ -d "$runner/app" ] && ! cmp -s "$runner/app/meshrouter-version" "$runner/app.new/meshrouter-version"; then
    rm -rf "$runner/app.old"
    mv "$runner/app" "$runner/app.old"
  fi
  rm -rf "$runner/app"
  mv "$runner/app.new" "$runner/app"
}

# Ends install-runner.sh: 0 once the server answers, 1 if it does not in 90 seconds.
wait_for_server() {
  # The first start waits for the login shell, up to a minute.
  for _ in $(seq 90); do
    curl -fsS -m 2 -o /dev/null "http://127.0.0.1:$port${OLD_WELL_KNOWN}environment" 2>/dev/null &&
      { rm -f "$runner/switch.note"; echo "Runner answers on port $port"; exit 0; }
    sleep 1
  done
  echo "The runner did not answer. See $runner/server.log" >&2
  exit 1
}
