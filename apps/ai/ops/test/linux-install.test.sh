#!/bin/bash
# Tests linux/meshrouter.sh with stand-ins for git, node, pnpm, systemctl, loginctl and the other
# tools, in a temporary folder with its own HOME, on Linux or a Mac. Nothing on this computer is
# installed, stopped or contacted. It does not show that real systemd reads the unit files.
set -euo pipefail

ops=$(cd "$(dirname "$0")/.." && pwd -P)
node=$(command -v node) || { echo "needs Node" >&2; exit 1; }
tmp=$(mktemp -d "${TMPDIR:-/tmp}/meshrouter-linux.XXXXXX")
tmp=$(cd "$tmp" && pwd -P)
trap 'rm -rf "${tmp:?}"' EXIT
. "$ops/old-names.env"

# Spaces and % in HOME: both mean something in a unit file.
fake=$tmp/fake home="$tmp/my home 100%" repo=$tmp/repo bin=$tmp/bin
app="$home/.local/share/meshrouter"
runner=$app/runner
units=$home/.config/systemd/user
script=$repo/apps/ai/ops/linux/meshrouter.sh
server=meshrouter-server.service
tunnel=meshrouter-tunnel.service
unit=$units/$server
mkdir -p "$fake/loaded" "$fake/secrets" "$home" "$bin" "$repo/apps/ai/meshrouter" "$repo/apps/ai/gate/node_modules/wrangler/bin"
cp -R "$ops" "$repo/apps/ai/ops"
echo "MemTotal: 8000000 kB" >"$fake/meminfo"

# A stand-in tool: its body comes on stdin.
tool() {
  { printf '#!/bin/bash\nfake=%q runner=%q node=%q\n' "$fake" "$runner" "$node"; cat; } >"$bin/$1"
  chmod +x "$bin/$1"
}
# Takes away the marker files that steer the stand-ins.
unset_fake() {
  local name
  for name; do rm -f "${fake:?}/${name:?}"; done
}

tool uname <<'END'
echo Linux
END
tool id <<'END'
case $1 in
  -u) if [ -f "$fake/root" ]; then echo 0; else echo 1000; fi ;;
  -un) echo meshrouter ;;
  *) exit 64 ;;
esac
END
# macOS mktemp ignores TMPDIR.
tool mktemp <<'END'
exec /usr/bin/mktemp -d "$TMPDIR/it's-a-build.XXXXXX"
END
tool sleep <<'END'
exit 0
END
tool df <<'END'
[ "$1" = -Pk ] || exit 64
printf 'Filesystem 1024-blocks Used Available Capacity Mounted\nx 100000000 1 %s 1%% /\n' "$(cat "$fake/free" 2>/dev/null || echo 90000000)"
END
tool cloudflared <<'END'
echo "cloudflared version 2026.1.0"
END
tool npx <<'END'
echo "npx must not run in a test" >&2
exit 1
END
# Shows what it passes on. Only the server's own pair command changes that.
tool tailscale <<'END'
[ "$*" = "serve status" ] || { echo "tailscale $* must not run in a test" >&2; exit 1; }
cat "$fake/tailscale-serves" 2>/dev/null || echo "No serve config"
END
# The login shell the agents' PATH comes from.
tool loginshell <<'END'
echo "noise from a profile"
echo "PATH=$HOME/agents bin:/opt/100%/bin:/usr/bin"
END
# The server answers when its service runs, unless this version is the one set to fail. Elsewhere,
# something listens only when the port is set busy (7: nothing does).
tool curl <<'END'
for url; do :; done
case $url in
  */.well-known/*)
    [ -f "$fake/loaded/meshrouter-server.service" ] || exit 7
    [ ! -f "$fake/broken" ] || ! grep -qxF "$(cat "$runner/app/meshrouter-version")" "$fake/broken" ;;
  *)
    [ ! -f "$fake/port-busy" ] || exit 52
    exit 7 ;;
esac
END
# A file in loaded/ is a running service: it holds the path of the unit systemd loaded.
tool systemctl <<'END'
[ "$1" = --user ] || exit 64
shift
[ -n "${XDG_RUNTIME_DIR:-}" ] && [ ! -f "$fake/no-systemd" ] || { echo "Failed to connect to bus" >&2; exit 1; }
echo "$*" >>"$fake/systemctl.log"
command=$1
for last; do :; done
units="$HOME/.config/systemd/user"
case $command in
  show-environment | daemon-reload | reset-failed | enable | disable) ;;
  restart) echo "$units/$last" >"$fake/loaded/$last" ;;
  stop) rm -f "${fake:?}/loaded/${last:?}" ;;
  is-active) [ -f "$fake/loaded/$last" ] ;;
  show)
    if [ -f "$fake/loaded/$last" ]; then cat "$fake/loaded/$last"
    elif [ -f "$units/$last" ]; then echo "$units/$last"; fi ;;
  *) exit 64 ;;
esac
END
tool loginctl <<'END'
echo "$*" >>"$fake/loginctl.log"
case " $* " in
  *" enable-linger "*) [ ! -f "$fake/no-linger" ] && touch "$fake/lingering" ;;
  *" show-user "*) if [ -f "$fake/lingering" ]; then echo yes; else echo no; fi ;;
  *) exit 64 ;;
esac
END
tool git <<'END'
[ "$1" != -C ] || shift 2
case $1 in
  --version) echo "git version 2" ;;
  log) cat "$fake/head" ;;
  status) cat "$fake/dirty" 2>/dev/null || true ;;
  symbolic-ref) cat "$fake/branch" ;;
  pull) [ ! -f "$fake/next" ] || mv "$fake/next" "$fake/head" ;;
  *) exit 64 ;;
esac
END
tool node <<'END'
case $1 in
  -p) echo 26.0.0 ;;
  -v) echo v26.0.0 ;;
  scripts/trim-server-install.ts)
    [ ! -f "$fake/trim-fails" ] || exit 1
    touch "$2/trimmed" ;;
  *) FAKE_DIR=$fake exec "$node" "$@" ;;
esac
END
tool pnpm <<'END'
case $1 in
  --version) [ ! -f "$fake/no-pnpm" ] && echo 12.0.0 ;;
  install) echo "$*" >"$fake/packages" ;;
  build) [ ! -f "$fake/build-fails" ] ;;
  --filter)
    for target; do :; done
    mkdir -p "$target/dist"
    cp "$fake/server.mjs" "$target/dist/bin.mjs" ;;
  *) exit 64 ;;
esac
END

# The installed server: the backup and pair commands and the gate's sessions.
cat >"$fake/server.mjs" <<'END'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const fake = process.env.FAKE_DIR;
const args = process.argv.slice(2);
const option = (name) => args[args.indexOf(name) + 1];
const version = readFileSync(path.join(import.meta.dirname, "..", "meshrouter-version"), "utf8").trim();

if (args[0] === "backup") {
  if (args.includes("--help")) console.log("meshrouter backup [--out] [--keep]");
  else {
    mkdirSync(path.join(option("--base-dir"), "backups", `meshrouter-backup-${Date.now()}`), {
      recursive: true,
    });
    appendFileSync(path.join(fake, "backups.log"), `${version}\n`);
  }
} else if (args[0] === "pair") {
  appendFileSync(path.join(fake, "pair.log"), `${args.join(" ")}\n`);
  if (existsSync(path.join(fake, "pair-fails"))) {
    console.error("Could not talk to Tailscale.");
    process.exit(1);
  }
  console.log("Pairing URL: https://fake.example/pair#token=MADEUPCODE\nToken: MADEUPCODE");
} else {
  const file = path.join(process.env.MESHROUTER_HOME, "sessions.json");
  const sessions = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];
  if (args[2] === "list") console.log(JSON.stringify(sessions));
  else if (args[2] === "issue") {
    const issued = {
      sessionId: `session-${sessions.length + 1}`,
      client: { label: option("--label") },
      issuedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 90 * 86400000).toISOString(),
      lastConnectedAt: null,
    };
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify([...sessions, issued]));
    console.log(JSON.stringify({ ...issued, token: "made-up-gate-token" }));
  }
}
END
cat >"$repo/apps/ai/gate/package.json" <<'END'
{ "devDependencies": { "wrangler": "4.0.0" } }
END
cat >"$repo/apps/ai/gate/node_modules/wrangler/bin/wrangler.js" <<'END'
const { readFileSync, writeFileSync } = require("node:fs");
const [, verb, name] = process.argv.slice(2);
if (verb === "put") writeFileSync(`${process.env.FAKE_DIR}/secrets/${name}`, readFileSync(0));
END
echo '{ "name": "gate", "routes": [{ "pattern": "chat.test" }] }' >"$repo/apps/ai/gate/wrangler.jsonc"
echo main >"$fake/branch"
echo "v1 (2026-01-01)" >"$fake/head"

sandbox() {
  env -i HOME="$home" PATH="$bin:/usr/bin:/bin" TMPDIR="$tmp" SHELL="$bin/loginshell" FAKE_DIR="$fake" \
    MESHROUTER_MEMINFO="$fake/meminfo" MESHROUTER_GATE_WAIT_SECONDS=0 "$@"
}
# A missing stand-in would reach the real tool.
for name in systemctl loginctl git node pnpm curl tailscale cloudflared npx; do
  [ "$(sandbox /bin/bash -c "command -v $name")" = "$bin/$name" ] || { echo "no stand-in for $name" >&2; exit 1; }
done

failures=0
check() {
  local what=$1
  shift
  if "$@"; then echo "ok   $what"; else echo "FAIL $what"; sed 's/^/     | /' "$tmp/out"; failures=$((failures + 1)); fi
}
run() { status=0; sandbox "$script" "$@" >"$tmp/out" 2>&1 </dev/null || status=$?; }
ok() { [ "$status" = 0 ]; }
failed() { [ "$status" != 0 ]; }
says() { grep -qF -- "$1" "$tmp/out"; }
silent() { ! says "$1"; }
installed() { [ "$(cat "$runner/app/meshrouter-version")" = "$1" ]; }
backups() { [ "$(cat "$fake/backups.log" 2>/dev/null | wc -l | tr -d ' ')" = "$1" ]; }
running() { [ -f "$fake/loaded/$1" ]; }
absent() { [ ! -e "$1" ]; }
chats_kept() { [ "$(cat "$runner/data/userdata/chat")" = "my chat" ]; }
has_line() { grep -qxF -- "$2" "$1"; }
private() { case $(ls -ld "$1") in "$2"*) true ;; *) false ;; esac; }
paired() { [ "$(tail -n 1 "$fake/pair.log" 2>/dev/null)" = "pair --base-dir $runner/data$1" ]; }
codes() { cat "$fake/pair.log" 2>/dev/null | wc -l | tr -d ' '; }
pairs() { [ "$(codes)" = "$1" ]; }
unit_path=${runner//\%/%%}
v1="v1 (2026-01-01)" v2="v2 (2026-01-02)" v3="v3 (2026-01-03)"

# Checks first: nothing is changed until all of it is there.
nothing_changed() { absent "$app" && absent "$units" && absent "$fake/loaded/$server"; }
run link
check "link needs an install" failed
check "and says so" says "Install MeshRouter first"
touch "$fake/root"
run install
check "root is refused" failed
check "with the way to make a user" says "Run this as an ordinary user, not root: agents run as that user. To make one: sudo adduser meshrouter. Then sign in as it."
check "and nothing changed" nothing_changed
unset_fake root
touch "$fake/no-systemd"
run install
check "without systemd user services it stops" failed
check "and names the command to run by hand" says "node apps/server/dist/bin.mjs serve"
check "and nothing changed" nothing_changed
unset_fake no-systemd
touch "$fake/no-pnpm" "$fake/port-busy"
echo 1000000 >"$fake/free"
run install
check "missing needs stop it" failed
check "naming pnpm" says "pnpm. Run:"
check "the disk" says "8 GB of free disk space"
check "and the port" says "Port 47821"
check "and nothing changed" nothing_changed
unset_fake no-pnpm port-busy free

# A plain install: this computer only, with the ways to open it up, and no code.
run install
check "install works" ok
check "install runs the server" running $server
check "the iPhone app's packages are not fetched" grep -qxF -- "install --frozen-lockfile --filter !@meshrouter/mobile" "$fake/packages"
check "the server is trimmed before it is installed" test -f "$runner/app/trimmed"
check "the unit carries the marker" test "$(head -n 1 "$unit")" = "# MeshRouterInstall"
check "the server's pairing output is discarded" has_line "$unit" "StandardOutput=null"
check "errors are kept" has_line "$unit" "StandardError=append:$unit_path/server.log"
check "it starts again after a crash" has_line "$unit" "Restart=always"
check "for this computer only" has_line "$unit" 'Environment="MESHROUTER_HOST=127.0.0.1"'
check "on its port" has_line "$unit" 'Environment="MESHROUTER_PORT=47821"'
check "spaces and % in HOME are written as systemd reads them" has_line "$unit" \
  "ExecStart=:\"$unit_path/MeshRouter\" \"$unit_path/app/dist/bin.mjs\" serve"
check "so is the working folder" has_line "$unit" "WorkingDirectory=$unit_path/projects"
check "and the data folder" has_line "$unit" "Environment=\"MESHROUTER_HOME=$unit_path/data\""
check "PATH is the login shell's" has_line "$unit" "Environment=\"PATH=${home//\%/%%}/agents bin:/opt/100%%/bin:/usr/bin\""
check "the program folder is private" private "$app" drwx------
check "and so is the runner" private "$runner" drwx------
check "it keeps running after sign out" grep -qx -- "--no-ask-password enable-linger meshrouter" "$fake/loginctl.log"
check "it prints the choices" says "For a phone: meshrouter.sh lan on"
check "Tailscale among them" says "link --tailscale"
check "and an address of your own" says "link --address https://"
check "and shows no code" pairs 0
check "no tunnel without a website" absent "$units/$tunnel"
mkdir -p "$runner/data/userdata"
echo "my chat" >"$runner/data/userdata/chat"
run install
check "installing again is safe" ok
check "the same version needs no backup" backups 0

touch "$fake/no-linger"
run install
check "a refused linger does not fail install" ok
check "and says how to turn it on" says "MeshRouter stops when you sign out. To keep it on: sudo loginctl enable-linger meshrouter"
unset_fake no-linger
check "nothing about a tailnet without Tailscale" silent "tailnet"
echo "|-- / proxy http://127.0.0.1:47821" >"$fake/tailscale-serves"
off="tailscale serve --https=443 --set-path=/ off"
run install
check "install says that Tailscale still lets devices in" says "Devices in your tailnet can still open port 47821"
check "and how to stop that" says "$off"
run lan off
check "so does lan off" says "$off"
unset_fake tailscale-serves
echo "MemTotal: 2000000 kB" >"$fake/meminfo"
run install
check "a small computer gets a note" says "less than 4 GB"
check "and still installs" ok
echo "MemTotal: 8000000 kB" >"$fake/meminfo"

# link
run link
check "link with nothing open stops" failed
check "and says so" says "Other devices can't reach this computer yet. Pick one:"
check "with no code made" pairs 0
run link --tailscale
check "link --tailscale works" ok
check "and asks pair for Tailscale" paired " --tailscale"
check "and shows the code" says "MADEUPCODE"
run link --address https://vm.example.com
check "link --address works" ok
check "and passes the address on" paired " --address https://vm.example.com"
run link --address
check "--address needs an address" says "--address needs an address"
run link --tailscale --address https://vm.example.com
check "--tailscale and --address together are refused" says "not both"
unset_fake "loaded/$server"
run link --tailscale
check "link with the server down stops" failed
check "and says where to look" says "MeshRouter is not running"
echo "$unit" >"$fake/loaded/$server"

# install with a way in ends with a code.
run install --tailscale
check "install --tailscale ends with a code" says "MADEUPCODE"
check "through Tailscale" paired " --tailscale"
run install --address https://vm.example.com
check "install --address ends with that link" paired " --address https://vm.example.com"
touch "$fake/pair-fails"
run install --tailscale
check "a link that fails does not fail install" ok
check "it shows the error" says "Could not talk to Tailscale"
check "says the server is installed" says "MeshRouter is installed, but there is no code yet"
check "and how to try again" says "link --tailscale"
unset_fake pair-fails

# lan
run lan
check "lan needs on or off" failed
run lan on
check "lan on works" ok
check "lan on lets the network in" has_line "$unit" 'Environment="MESHROUTER_LAN=true"'
check "with no fixed host left" has_line "$unit" "UnsetEnvironment=MESHROUTER_HOST ${OLD_ENV}HOST"
check "and names the next step" says "For a code: "
run status
check "status says lan is on" says "lan:        on"
check "status shows the server" says "answers on port 47821"
check "and no tunnel" says "tunnel:     not installed"
run link
check "with lan on, link needs no flag" paired ""
run lan off
check "lan off works" ok
check "lan off is for this computer only again" has_line "$unit" 'Environment="MESHROUTER_HOST=127.0.0.1"'
run install --lan
check "install --lan turns lan on" has_line "$unit" 'Environment="MESHROUTER_LAN=true"'
check "and ends with a code" says "MADEUPCODE"

# update
echo "$v2" >"$fake/next"
echo feature >"$fake/branch"
run update
check "update refuses another branch" failed
check "and says which" says "on feature"
echo main >"$fake/branch"
echo " M file" >"$fake/dirty"
run update
check "update refuses a changed copy" failed
unset_fake dirty
before=$(codes)
run update
check "update works" ok
check "update installs the new version" installed "$v2"
check "update backs up first" backups 1
check "update keeps lan on" has_line "$unit" 'Environment="MESHROUTER_LAN=true"'
check "update prints no code" silent "MADEUPCODE"
check "and makes none" pairs "$before"

# A version that can't be trimmed, then one that does not start.
echo "$v3" >"$fake/head"
touch "$fake/trim-fails"
run install
check "a failed trim stops the update" failed
check "with the version unchanged" installed "$v2"
unset_fake trim-fails
echo "$v3" >"$fake/broken"
run install
check "a version that does not start fails the update" failed
check "and goes back" installed "$v2"
check "and keeps running" running $server
check "with the chats kept" chats_kept
run lan off
run install --lan
check "--lan with a version that does not start fails" failed
check "and lan stays off" absent "$runner/lan"
check "in the service too" has_line "$unit" 'Environment="MESHROUTER_HOST=127.0.0.1"'
unset_fake broken
run install
check "the next install works" installed "$v3"

run undo
check "undo works" ok
check "undo goes back" installed "$v2"
run status
check "status shows what undo gives" says "undo gives: $v3"

# A change of version that stopped between moving the old program away and moving the new one in.
rm -rf "${runner:?}/app.old"
mv "$runner/app" "$runner/app.old"
unset_fake "loaded/$server"
printf '%s\n%s\n\n' "$v2" "v9 (2026-01-09)" >"$runner/switch.note"
touch "$fake/no-pnpm"
run install
check "the next run sees the stopped change" says "stopped halfway"
check "puts the earlier version back without the build tools" installed "$v2"
check "running" running $server
check "and clears the note" absent "$runner/switch.note"
unset_fake no-pnpm

# Neither version starts.
echo "$v3" >"$fake/head"
printf '%s\n%s\n' "$v2" "$v3" >"$fake/broken"
run install
check "with neither version starting, the update fails" failed
check "it says how to restore the backup" says " restore "
check "after stopping the service" says "systemctl --user stop $server"
unset_fake broken
run install
check "the next run finishes the way back" installed "$v2"

echo "|-- / proxy http://127.0.0.1:47821" >"$fake/tailscale-serves"
run uninstall
check "uninstall works" ok
check "uninstall names what Tailscale still passes on" says "tailscale serve --https=443 --set-path=/ off"
unset_fake tailscale-serves
check "uninstall removes the program" absent "$runner/app"
check "and the unit" absent "$unit"
check "and stops the server" absent "$fake/loaded/$server"
check "uninstall keeps the chats" chats_kept
run install
check "uninstall forgets lan" has_line "$unit" 'Environment="MESHROUTER_HOST=127.0.0.1"'
run uninstall

# A first install with --lan whose server does not answer in time may still start later.
closed() { has_line "$unit" 'Environment="MESHROUTER_HOST=127.0.0.1"' && ! grep -q LAN= "$unit"; }
cp "$fake/head" "$fake/broken"
run install --lan
check "a first install with --lan that does not answer fails" failed
check "and leaves the service closed to the network" closed
check "running, so that it can still come up" running $server
unset_fake broken
run status
check "status says lan is off" says "lan:        off"

# lan off when the service cannot be written again, such as with a full disk.
run lan on
cp "$repo/apps/ai/ops/linux/install-runner.sh" "$tmp/install-runner.sh"
printf '#!/bin/bash\nexit 1\n' >"$repo/apps/ai/ops/linux/install-runner.sh"
rm -f "${runner:?}/lan"
run status
check "status reads the service, not the choice" says "lan:        on"
run lan off
check "lan off that cannot finish fails" failed
check "and still closes the service" closed
cp "$tmp/install-runner.sh" "$repo/apps/ai/ops/linux/install-runner.sh"
run uninstall

# Someone's own service under this script's name.
printf '[Service]\nExecStart=/elsewhere/server\n' >"$unit"
cp "$unit" "$tmp/other.service"
left_alone() { cmp -s "$unit" "$tmp/other.service"; }
for action in install uninstall "lan on"; do
  run $action
  check "$action stops at a unit without the marker" failed
  check "$action names it" says "$server"
  check "$action mentions --replace" says "--replace"
  check "$action leaves it" left_alone
done
run install --replace
check "--replace installs" ok
check "--replace keeps the other file under another name" cmp -s "$unit.replaced" "$tmp/other.service"

# Another service that runs from the same folder.
other=old-meshrouter.service
printf '[Service]\nExecStart=%s/app/dist/bin.mjs\n' "${runner//\%/%%}" >"$units/$other"
echo "$units/$other" >"$fake/loaded/$other"
run install
check "another service using this folder stops install" failed
check "and is named" says "$other"
check "and keeps running" running $other
run install --replace
check "--replace stops it" absent "$fake/loaded/$other"
check "and renames it" test -f "$units/$other.replaced"

printf '[Service]\nExecStart=/elsewhere/server\n' >"$units/$other"
run install
check "a MeshRouter service with its own folder is not in the way" ok

# This script's names, but loaded from a file kept elsewhere.
rm -f "${unit:?}"
echo "/etc/systemd/user/$server" >"$fake/loaded/$server"
run install
check "a unit loaded from elsewhere stops install" failed
check "nothing is written over it" absent "$unit"
unset_fake "loaded/$server"

# install-runner.sh run by hand, over an installed version.
run install
mkdir -p "$tmp/manual/dist"
cp "$fake/server.mjs" "$tmp/manual/dist/bin.mjs"
echo "v9 (2026-01-09)" >"$tmp/manual/meshrouter-version"
count=$(wc -l <"$fake/backups.log" | tr -d ' ')
status=0
sandbox "$repo/apps/ai/ops/linux/install-runner.sh" "$tmp/manual" >"$tmp/out" 2>&1 </dev/null || status=$?
check "installing by hand works" ok
check "and backs up first" backups $((count + 1))

# A website: the tunnel and the gate token.
run uninstall
(umask 077 && echo "made-up-tunnel-token" >"$app/tunnel-token")
run install
check "install with a tunnel token works" ok
check "the tunnel service runs" running $tunnel
check "it carries the marker" test "$(head -n 1 "$units/$tunnel")" = "# MeshRouterInstall"
check "the token is not in its unit" bash -c '! grep -q made-up-tunnel-token "$1"' _ "$units/$tunnel"
check "nor in the output" silent "made-up-tunnel-token"
check "the watcher is told where the token is" grep -qF "$app/tunnel-token" "$app/config.json"
check "the token file stays private" private "$app/tunnel-token" -rw-------
check "no choices for a website" silent "Pick one"
check "the gate token is checked" says "gate token"
run status
check "status shows the tunnel" says "tunnel:     watcher running"
run renew
check "renew works" ok
check "renew calls this computer linux" grep -qx made-up-gate-token "$fake/secrets/MESH_TOKEN_LINUX"
check "and prints no token" silent "made-up-gate-token"
run uninstall
check "uninstall stops the tunnel" absent "$fake/loaded/$tunnel"
check "and keeps its token" test -f "$app/tunnel-token"
run uninstall --remove-token
check "--remove-token removes it" absent "$app/tunnel-token"

no_code_saved() { ! grep -rqF MADEUPCODE "$home"; }
check "no code is kept in any file or log" no_code_saved

# An install from before MeshRouter had its own names keeps its folder, and its unit has only the old names.
run uninstall
rm -rf "${runner:?}"
mkdir -p "$runner/$OLD_DATA_FOLDER/userdata"
run install
older="Environment=\"${OLD_ENV}HOME=$unit_path/$OLD_DATA_FOLDER\""
check "an older install keeps its data folder" has_line "$unit" "Environment=\"MESHROUTER_HOME=$unit_path/$OLD_DATA_FOLDER\""
check "undo gives the older program its folder" has_line "$unit" "$older"
check "and makes no second one" absent "$runner/data"
run status
check "status shows that folder" says "folder:     $runner/$OLD_DATA_FOLDER"
run lan on
check "the older program gets lan too" has_line "$unit" "Environment=\"${OLD_ENV}LAN=true\""
grep -v MESHROUTER_ "$unit" >"$tmp/older.service"
cp "$tmp/older.service" "$unit"
run status
check "status reads an older unit" says "lan:        on"
run lan off
check "lan off closes both names" has_line "$unit" "Environment=\"${OLD_ENV}HOST=127.0.0.1\""
check "for good" closed

if [ $failures != 0 ]; then echo "$failures failed."; exit 1; fi
echo "All Linux install checks passed."
