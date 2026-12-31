#!/bin/bash
# Tests mac/meshrouter.sh with stand-ins for git, node, pnpm, launchctl, wrangler and the other tools,
# in a temporary folder with its own HOME. Nothing on this computer is installed, stopped or contacted.
set -euo pipefail

ops=$(cd "$(dirname "$0")/.." && pwd -P)
node=$(command -v node) || { echo "needs Node" >&2; exit 1; }
[ "$(uname)" = Darwin ] || { echo "needs a Mac: the installer uses plutil and cp -c" >&2; exit 1; }
tmp=$(mktemp -d "${TMPDIR:-/tmp}/meshrouter-install.XXXXXX")
tmp=$(cd "$tmp" && pwd -P)
trap 'rm -rf "$tmp"' EXIT

fake=$tmp/fake home=$tmp/home repo=$tmp/repo bin=$tmp/bin
app="$home/Library/Application Support/MeshRouter"
runner=$app/runner
agents=$home/Library/LaunchAgents
script=$repo/apps/ai/ops/mac/meshrouter.sh
mkdir -p "$fake/loaded" "$fake/secrets" "$home" "$bin" "$repo/apps/ai/meshrouter" "$repo/apps/ai/gate/node_modules/wrangler/bin"
cp -R "$ops" "$repo/apps/ai/ops"

# A stand-in tool: its body comes on stdin.
tool() {
  { printf '#!/bin/bash\nfake=%q runner=%q node=%q\n' "$fake" "$runner" "$node"; cat; } >"$bin/$1"
  chmod +x "$bin/$1"
}

tool uname <<'END'
echo Darwin
END
# macOS mktemp ignores TMPDIR.
tool mktemp <<'END'
exec /usr/bin/mktemp -d "$TMPDIR/it's-a-build.XXXXXX"
END
tool sleep <<'END'
exit 0
END
tool df <<'END'
printf 'Filesystem Size Used Avail\nx 500 1 400\n'
END
tool nc <<'END'
[ -f "$fake/port-busy" ]
END
tool cloudflared <<'END'
echo "cloudflared version 2026.1.0"
END
tool npx <<'END'
echo "npx must not run in a test" >&2
exit 1
END
tool cp <<'END'
echo "$*" >>"$fake/cp.log"
exec /bin/cp "$@"
END
# The server answers when its service is loaded, unless this version is the one set to fail.
tool curl <<'END'
[ -f "$fake/loaded/com.example.meshrouter.server" ] || exit 7
[ ! -f "$fake/broken" ] || ! grep -qxF "$(cat "$runner/app/meshrouter-version")" "$fake/broken"
END
tool launchctl <<'END'
echo "$*" >>"$fake/launchctl.log"
case $1 in
  print) [[ $2 != */* || $2 != *meshrouter* ]] || cat "$fake/loaded/${2##*/}" 2>/dev/null ;;
  bootstrap) printf '\tpath = %s\n' "$3" >"$fake/loaded/$(basename "$3" .plist)" ;;
  bootout) rm "$fake/loaded/${2##*/}" 2>/dev/null ;;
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

# The installed server: the backup command and the gate's sessions.
cat >"$fake/server.mjs" <<'END'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const fake = process.env.FAKE_DIR;
const args = process.argv.slice(2);
const here = path.join(import.meta.dirname, "..");
const version = readFileSync(path.join(here, "meshrouter-version"), "utf8").trim();
const option = (name) => args[args.indexOf(name) + 1];

if (args[0] === "pair") {
  appendFileSync(path.join(fake, "pair.log"), `${args.join(" ")}\n`);
  if (existsSync(path.join(fake, "pair-fails"))) {
    console.error("Could not talk to Tailscale.");
    process.exit(1);
  }
  console.log("Pairing URL: https://fake.example/pair#token=MADEUPCODE");
} else if (args[0] === "backup") {
  const old = existsSync(path.join(here, "no-backup-command"));
  if (args.includes("--help")) console.log(old ? "usage: meshrouter [cwd]" : "meshrouter backup [--out] [--keep]");
  else if (old) writeFileSync(path.join(fake, "server-started"), version);
  else if (existsSync(path.join(fake, "backup-fails"))) process.exit(1);
  else {
    mkdirSync(path.join(option("--base-dir"), "backups", `meshrouter-backup-${Date.now()}`), {
      recursive: true,
    });
    appendFileSync(path.join(fake, "backups.log"), `${version} ${option("--base-dir")}\n`);
  }
} else {
  const file = path.join(process.env.MESHROUTER_HOME, "sessions.json");
  const sessions = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];
  const save = (list) => {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(list));
  };
  if (args[2] === "list") console.log(JSON.stringify(sessions));
  else if (args[2] === "revoke") save(sessions.filter((item) => item.sessionId !== args[3]));
  else {
    if (existsSync(path.join(fake, "bad-reply"))) {
      console.error("private server diagnostic");
      console.log("private server reply");
      process.exit(0);
    }
    if (existsSync(path.join(fake, "no-token"))) {
      console.log("{}");
      process.exit(0);
    }
    const issued = {
      sessionId: `session-${sessions.length + 1}`,
      client: { label: option("--label") },
      issuedAt: new Date(Date.UTC(2026, 0, sessions.length + 1)).toISOString(),
      expiresAt: new Date(Date.now() + 90 * 86400000).toISOString(),
      lastConnectedAt: existsSync(path.join(fake, "gate-connects")) ? new Date().toISOString() : null,
    };
    save([...sessions, issued]);
    console.log(JSON.stringify({ ...issued, token: `token-${sessions.length + 1}` }));
  }
}
END

cat >"$repo/apps/ai/gate/package.json" <<'END'
{ "devDependencies": { "wrangler": "4.0.0" } }
END
cat >"$repo/apps/ai/gate/node_modules/wrangler/bin/wrangler.js" <<'END'
const { readFileSync, writeFileSync } = require("node:fs");
const [, verb, name] = process.argv.slice(2);
if (verb === "list") {
  if (require("node:fs").existsSync(`${process.env.FAKE_DIR}/no-network`)) {
    console.log("listing the names");
    console.error("the network is down");
    process.exit(1);
  }
  console.log(readFileSync(`${process.env.FAKE_DIR}/secret-list`, "utf8"));
}
if (verb === "put") writeFileSync(`${process.env.FAKE_DIR}/secrets/${name}`, readFileSync(0));
// The secret is saved, but the answer never arrives.
if (verb === "put" && require("node:fs").existsSync(`${process.env.FAKE_DIR}/answer-lost`)) {
  console.error("private upload diagnostic");
  process.exit(1);
}
END
example_gate='{ "routes": [{ "pattern": "meshrouter.example.com" }], "vars": { "K": "YOUR_KEY" } }'
own_gate='// Comments may name example.com.
{ "name": "gate", "routes": [{ "pattern": "chat.test" }] }'
echo "$example_gate" >"$repo/apps/ai/gate/wrangler.jsonc"
echo "[]" >"$fake/secret-list"
echo main >"$fake/branch"
echo "v1 (2026-01-01)" >"$fake/head"

sandbox() {
  env -i HOME="$home" PATH="$bin:/usr/bin:/bin" TMPDIR="$tmp" MESHROUTER_GATE_WAIT_SECONDS=0 FAKE_DIR="$fake" "$@"
}
# A missing stand-in would reach the real tool.
for name in launchctl git node pnpm curl nc cloudflared npx; do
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
installed() { [ "$(cat "$runner/app/meshrouter-version")" = "$1" ]; }
backups() { [ "$(cat "$fake/backups.log" 2>/dev/null | wc -l | tr -d ' ')" = "$1" ]; }
loaded() { [ -f "$fake/loaded/$1" ]; }
absent() { [ ! -e "$1" ]; }
chats_kept() { [ "$(cat "$runner/data/userdata/chat")" = "my chat" ]; }
server=com.example.meshrouter.server
v1="v1 (2026-01-01)" v2="v2 (2026-01-02)" v3="v3 (2026-01-03)" v4="v4 (2026-01-04)" v5="v5 (2026-01-05)"

run install
check "install works" ok
check "install runs the server" loaded $server
check "the server's pairing output is discarded" grep -qx /dev/null \
  <(plutil -extract StandardOutPath raw -o - "$agents/$server.plist")
check "the iPhone app's packages are not fetched" grep -qxF -- "install --frozen-lockfile --filter !@meshrouter/mobile" "$fake/packages"
check "the server is trimmed before it is installed" test -f "$runner/app/trimmed"
check "Node takes no second room on the disk" grep -qF -- "-c $bin/node $runner/MeshRouter.new" "$fake/cp.log"
check "the reminder folder is private without a tunnel" test "$(stat -f %Lp "$app")" = 700
check "install has nothing to back up" backups 0
mkdir -p "$runner/data/userdata"
echo "my chat" >"$runner/data/userdata/chat"
run install
check "installing again is safe" ok
check "the same version needs no backup" backups 0
mv "$bin/cloudflared" "$tmp/cloudflared"
run install
check "without a website, cloudflared is not needed" ok
run install --website
check "a website needs cloudflared" failed
check "and says so" says "cloudflared 2025.7.0"
mkdir -p "$app"
echo token >"$app/tunnel-token"
run install
check "so does a saved tunnel token" says "cloudflared 2025.7.0"
rm "$app/tunnel-token"
mv "$tmp/cloudflared" "$bin/cloudflared"

echo "$v2" >"$fake/next"
echo feature >"$fake/branch"
run update
check "update refuses another branch" failed
check "and says which" says "on feature"
echo main >"$fake/branch"
echo " M file" >"$fake/dirty"
run update
check "update refuses a changed copy" failed
rm "$fake/dirty"
check "a refused update changes nothing" installed "$v1"

run update
check "update works" ok
check "update installs the new version" installed "$v2"
check "update backs up first, with the new version's command" grep -q "^$v2 $runner/data\$" "$fake/backups.log"

echo "$v3" >"$fake/next"
touch "$fake/backup-fails"
run update
check "a failed backup stops the update" failed
check "with the version unchanged" installed "$v2"
rm "$fake/backup-fails"

touch "$fake/build-fails"
run install
check "a failed build stops the update" failed
check "with the version unchanged" installed "$v2"
rm "$fake/build-fails"
touch "$fake/trim-fails"
run install
check "a failed trim stops the update" failed
check "with the version unchanged" installed "$v2"
rm "$fake/trim-fails"

echo "$v3" >"$fake/broken"
run install
check "a version that does not start fails the update" failed
check "and goes back" installed "$v2"
check "and keeps running" loaded $server
check "with the chats kept" chats_kept
rm "$fake/broken"

run install
count=$(wc -l <"$fake/backups.log" | tr -d ' ')
run undo
check "undo works" ok
check "undo goes back" installed "$v2"
check "undo backs up first" backups $((count + 1))

# A version from before the backup command must never be started by asking it for a backup.
touch "$runner/app/no-backup-command"
echo "$v4" >"$fake/head"
run install
check "updating an old version works" ok
check "the new build backs it up" grep -q "^$v4 " "$fake/backups.log"
check "the old one was not started" absent "$fake/server-started"

run status
check "status shows the version and server" says "answers on port"
check "status shows what undo gives" says "undo gives:"

mv "$repo/apps/ai/gate/wrangler.jsonc" "$tmp/wrangler.jsonc"
run renew
check "renew stops without the gate's configuration" failed
check "and says how to make it" says "pnpm settings"
mv "$tmp/wrangler.jsonc" "$repo/apps/ai/gate/wrangler.jsonc"
run renew
check "renew stops on example values" failed
check "and says so" says "example values"
check "and issues nothing" absent "$runner/data/sessions.json"
echo "$own_gate" >"$repo/apps/ai/gate/wrangler.jsonc"
run renew 'mac; rm -rf /'
check "renew refuses an unsafe name" failed
touch "$fake/no-network"
run renew
check "renew stops when it can't ask Cloudflare" failed
check "and says what Cloudflare's program said" says "the network is down"
check "and issues nothing then" absent "$runner/data/sessions.json"
rm "$fake/no-network"
touch "$fake/bad-reply"
run renew
check "renew stops on a broken server reply" failed
private_output_hidden() { ! says "private "; }
check "renew keeps the server response private" private_output_hidden
rm "$fake/bad-reply"
touch "$fake/no-token"
run renew
check "an empty reply leaves the gate alone" absent "$fake/secrets/MESH_TOKEN_MAC"
rm "$fake/no-token"
sessions() { [ "$(grep -o sessionId "$runner/data/sessions.json" | wc -l | tr -d ' ')" = "$1" ]; }
run renew
check "renew works" ok
check "renew saves the secret for this Mac" grep -qx token-1 "$fake/secrets/MESH_TOKEN_MAC"
echo '{ "name": "gate", "vars": { "GATE_SETTINGS": { "computers": [{ "id": "studio-3", "tokenSecret": "OTHER_NAME" }] } } }' \
  >"$repo/apps/ai/gate/wrangler.jsonc"
run renew studio-3
check "renew uses the secret's name from the settings" grep -q token- "$fake/secrets/OTHER_NAME"
rm "$runner/data/sessions.json"
echo "$own_gate" >"$repo/apps/ai/gate/wrangler.jsonc"
run renew
run renew studio-2
check "renew takes another name" grep -qx token-2 "$fake/secrets/MESH_TOKEN_STUDIO_2"
check "the old token stays until the gate uses the new one" sessions 2
touch "$fake/gate-connects"
run renew
check "only this computer's older tokens end once the gate uses the new one" sessions 2
check "renew says so" says "older ones were ended"
rm "$fake/gate-connects"
touch "$fake/answer-lost"
run renew
check "renew fails when the answer is lost" failed
check "renew keeps the upload response private" private_output_hidden
check "and ends no token" sessions 3
rm "$fake/answer-lost"

# gate-token.mjs check and remind around the token's last week. The real message program is at a
# fixed path, so a preload stands in for it and logs what would have opened.
cat >"$tmp/osascript-hook.mjs" <<'END'
import { appendFileSync } from "node:fs";
import { createRequire, syncBuiltinESMExports } from "node:module";

const require = createRequire(import.meta.url);
const childProcess = require("node:child_process");
const run = childProcess.execFileSync;
childProcess.execFileSync = (file, args, options) => {
  if (file === "/usr/bin/osascript" || file === "osascript") {
    appendFileSync(`${process.env.FAKE_DIR}/messages`, `${JSON.stringify(args ?? [])}\n`);
    return "";
  }
  return run.call(childProcess, file, args, options);
};
syncBuiltinESMExports();
END
hook=$("$node" -e 'console.log(require("node:url").pathToFileURL(process.argv[1]).href)' "$tmp/osascript-hook.mjs")
in_days() { "$node" -e 'console.log(new Date(Date.now() + Number(process.argv[1]) * 86400000).toISOString())' -- "$1"; }
set_gate_token() {
  mkdir -p "$tmp/chats"
  printf '[{"sessionId":"gate-1","client":{"label":"gate"},"issuedAt":"2026-01-01T00:00:00.000Z","expiresAt":"%s","lastConnectedAt":null}]\n' \
    "$1" >"$tmp/chats/sessions.json"
  rm -f "$tmp/chats/gate-token-ends"
}
gate_token() {
  status=0
  sandbox "$node" --import "$hook" "$ops/gate-token.mjs" "$1" "$runner/app/dist/bin.mjs" "$tmp/chats" \
    >"$tmp/out" 2>&1 </dev/null || status=$?
}
messages() { [ "$(cat "$fake/messages" 2>/dev/null | wc -l | tr -d ' ')" = "$1" ]; }
message_says() { grep -qF -- "$1" "$fake/messages"; }

set_gate_token "$(in_days 30.5)"
rm -f "$fake/messages"
gate_token check
check "a token with 30 days left is fine" ok
check "and says until when it works" says "works until"
gate_token remind
check "remind works well before the last week" ok
check "remind opens no message then" messages 0

set_gate_token "$(in_days 3.5)"
gate_token check
check "a token with 3 days left warns" ok
check "and says it runs out soon" says "RUNS OUT SOON"
rm -f "$fake/messages"
gate_token remind
check "remind works in the last week" ok
check "remind opens the message once" messages 1
check "and says it runs out soon" message_says "RUNS OUT SOON"

set_gate_token "$(in_days -1)"
gate_token check
check "a token that ran out says so" ok
check "and says it ran out" says "RAN OUT"

run uninstall
check "uninstall works" ok
check "uninstall removes the program" absent "$runner/app"
check "uninstall stops the server" absent "$fake/loaded/$server"
check "uninstall keeps the chats" chats_kept

# install-runner.sh run by hand, over an installed version.
run install
mkdir -p "$tmp/manual/dist"
cp "$fake/server.mjs" "$tmp/manual/dist/bin.mjs"
echo "v9 (2026-01-09)" >"$tmp/manual/meshrouter-version"
by_hand() {
  status=0
  sandbox "$repo/apps/ai/ops/mac/install-runner.sh" "$tmp/manual" >"$tmp/out" 2>&1 </dev/null || status=$?
}
had=$(cat "$runner/app/meshrouter-version")
count=$(wc -l <"$fake/backups.log" | tr -d ' ')
touch "$fake/backup-fails"
by_hand
check "installing by hand stops when the backup fails" failed
check "with the version unchanged" installed "$had"
rm "$fake/backup-fails"
by_hand
check "installing by hand works" ok
check "and backs up first" backups $((count + 1))

# Someone's own service that runs from the same folder.
other=com.other.meshrouter.server
mkdir -p "$agents"
printf '<string>%s/runner/app/dist/bin.mjs</string>\n' "$app" >"$agents/$other.plist"
cp "$agents/$other.plist" "$tmp/other.plist"
touch "$fake/loaded/$other" "$fake/port-busy"
: >"$fake/launchctl.log"
untouched() { cmp -s "$agents/$other.plist" "$tmp/other.plist" && loaded $other && ! grep -q "bootout.*$other" "$fake/launchctl.log"; }
for action in install update undo uninstall; do
  [ $action != undo ] || mkdir -p "$runner/app.old"
  run $action
  check "$action stops at another service" failed
  check "$action names it and the flag" says "$other"
  check "$action mentions --replace" says "--replace"
  check "$action leaves it untouched" untouched
done
rm -rf "$runner/app.old"
run install --replace
check "--replace installs" ok
check "--replace stops the other service" absent "$fake/loaded/$other"
check "--replace keeps its file under another name" cmp -s "$agents/$other.plist.replaced" "$tmp/other.plist"

# One with its own folder is not in uninstall's way, and stays.
printf '<string>/elsewhere/bin.mjs</string>\n' >"$agents/$other.plist"
cp "$agents/$other.plist" "$tmp/other.plist"
touch "$fake/loaded/$other"
: >"$fake/launchctl.log"
run install
check "install stops at a service with its own folder" failed
run uninstall
check "uninstall leaves it alone" ok
check "still untouched" untouched

# This script's names, but not this script's folder.
rm "$agents/$other.plist" "$fake/loaded/$other"
printf '<string>/elsewhere/bin.mjs</string>\n' >"$agents/$server.plist"
touch "$fake/loaded/$server"
run install
check "install leaves a same-named service alone" failed
run uninstall
check "so does uninstall" failed
check "it keeps running" loaded $server

rm "$agents/$server.plist" "$fake/loaded/$server" "$fake/port-busy"

# A change of version that stopped between moving the old program away and moving the new one in.
run install
had=$(cat "$runner/app/meshrouter-version")
rm -rf "$runner/app.old"
mv "$runner/app" "$runner/app.old"
printf '%s\n%s\n\n' "$had" "v9 (2026-01-09)" >"$runner/switch.note"
run install
check "the next run sees the stopped change" says "stopped halfway"
check "puts the earlier version back" installed "$had"
check "and clears the note" absent "$runner/switch.note"

# Neither version starts.
echo "v6 (2026-01-06)" >"$fake/head"
printf '%s\n%s\n' "$had" "v6 (2026-01-06)" >"$fake/broken"
run install
check "with neither version starting, the update fails" failed
check "it keeps the note" test -f "$runner/switch.note"
check "it says how to restore the backup" says " restore "
rm "$fake/broken"
run install
check "the next run finishes the way back" installed "$had"

# Finishing the way back needs neither the build tools nor a copy that may be updated.
stop_halfway() {
  had=$(cat "$runner/app/meshrouter-version")
  rm -rf "$runner/app.old"
  mv "$runner/app" "$runner/app.old"
  rm "$fake/loaded/$server"
  printf '%s\n%s\n\n' "$had" "v9 (2026-01-09)" >"$runner/switch.note"
}
stop_halfway
touch "$fake/no-pnpm"
run install
check "a missing tool does not keep the service down" loaded $server
check "with the earlier version back" installed "$had"
rm "$fake/no-pnpm"
stop_halfway
echo feature >"$fake/branch"
run update
check "update finishes the way back before it looks at the copy" installed "$had"
check "and clears the note there too" absent "$runner/switch.note"
echo main >"$fake/branch"

# Exactly the program this script installs, without this script's marker.
run uninstall
printf '<?xml version="1.0"?><plist version="1.0"><dict><key>ProgramArguments</key><array><string>x</string><string>%s</string></array></dict></plist>\n' \
  "$runner/app/dist/bin.mjs" >"$agents/$server.plist"
cp "$agents/$server.plist" "$tmp/unmarked.plist"
run install
check "install stops at a job without the marker" failed
check "and leaves that file alone" cmp -s "$agents/$server.plist" "$tmp/unmarked.plist"
run install --replace
check "--replace takes it over" ok
run install
check "and its own jobs carry the marker" ok

# Each of this script's names, taken by a job that runs something else.
plist_of() {
  printf '<?xml version="1.0"?><plist version="1.0"><dict><key>ProgramArguments</key><array><string>x</string><string>%s</string></array></dict></plist>\n' "$1"
}
for label in $server com.example.meshrouter.token; do
  run uninstall
  plist_of "$runner/app/other.mjs" >"$agents/$label.plist"
  cp "$agents/$label.plist" "$tmp/taken.plist"
  run install
  check "install stops at another job named $label" says "$label"
  check "and leaves its file alone" cmp -s "$agents/$label.plist" "$tmp/taken.plist"
  rm "$agents/$label.plist"
done

# Our own file, but what is loaded under the name came from another.
run install
printf '\tpath = /elsewhere/%s.plist\n' "$server" >"$fake/loaded/$server"
run uninstall
check "a job loaded from another file is left running" loaded $server
check "and uninstall says so" says "$server"

# Phones on your network: off at first, and the choice outlasts an update.
rm -f "$agents/$server.plist" "$fake/loaded/$server"
run uninstall
env_of() { plutil -extract "EnvironmentVariables.$1" raw -o - "$agents/$server.plist" 2>/dev/null; }
this_mac_only() { [ "$(env_of MESHROUTER_HOST)" = 127.0.0.1 ] && ! env_of MESHROUTER_LAN >/dev/null; }
on_the_network() { [ "$(env_of MESHROUTER_LAN)" = true ] && ! env_of MESHROUTER_HOST >/dev/null; }
run lan on
check "lan needs an install" failed
run install
check "a new install is for this Mac only" this_mac_only
check "and says how to reach it from a phone" says "For a phone: meshrouter.sh lan on"
run lan
check "lan needs on or off" failed
run lan on
check "lan on works" ok
check "lan on lets the network in" on_the_network
check "with the server running" loaded $server
run status
check "status says lan is on" says "lan:        on"
echo "v7 (2026-01-07)" >"$fake/head"
run install
check "an update works with lan on" installed "v7 (2026-01-07)"
check "and keeps it on" on_the_network
run lan off
check "lan off works" ok
check "lan off is for this Mac only again" this_mac_only
run lan on
run uninstall
run install
check "uninstall forgets lan" this_mac_only
run uninstall
cp "$fake/head" "$fake/broken"
run install --lan
check "a first install with --lan that does not answer fails" failed
check "and leaves the service closed to the network" this_mac_only
check "running, so that it can still come up" loaded $server
rm "$fake/broken"
run status
check "status says lan is off" says "lan:        off"

# The tunnel token is for a website only: asked with --website, and an existing one keeps working.
# Runs the script in a terminal of its own, and presses Return when asked for the token.
in_terminal() {
  status=0
  python3 - env -i HOME="$home" PATH="$bin:/usr/bin:/bin" TMPDIR="$tmp" FAKE_DIR="$fake" \
    "$script" "$@" >"$tmp/out" 2>&1 <<'END' || status=$?
import os, pty, select, sys

pid, terminal = pty.fork()
if pid == 0:
    os.execv("/usr/bin/env", ["env", *sys.argv[2:]])
seen, answered = b"", False
while True:
    if not select.select([terminal], [], [], 120)[0]:
        os.kill(pid, 9)
        break
    try:
        data = os.read(terminal, 4096)
    except OSError:
        break
    if not data:
        break
    seen += data
    if not answered and b"Paste it here" in seen:
        os.write(terminal, b"\n")
        answered = True
sys.stdout.buffer.write(seen)
sys.exit(os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1]) & 255)
END
}
silent() { ! says "$1"; }
in_terminal install
check "install without --website works" ok
check "and asks for no tunnel token" silent "Tunnel token:"
check "and checks no gate token" silent "gate token"
run status
check "status without a tunnel checks no gate token" silent "gate token"
in_terminal install --website
check "install --website works" ok
check "and asks for the tunnel token" says "Tunnel token:"
(umask 077 && echo "made-up" >"$app/tunnel-token")
in_terminal install
check "an existing token keeps working" loaded com.example.meshrouter.tunnel
check "without asking again" silent "Tunnel token:"
check "and the gate token is checked" says "gate token"
run uninstall --remove-token

# A code and link for a phone or another computer. The server's pair command makes them.
codes() { cat "$fake/pair.log" 2>/dev/null | wc -l | tr -d ' '; }
pairs() { [ "$(codes)" = "$1" ]; }
paired() { [ "$(tail -n 1 "$fake/pair.log" 2>/dev/null)" = "pair --base-dir $runner/data$1" ]; }
rm -f "${fake:?}/pair.log"
run link
check "link needs an install" says "Install MeshRouter first"
run install
check "a plain install gives the choices" says "link --tailscale"
check "all three of them" says "link --address https://"
check "and no code" pairs 0
run link
check "link with nothing open stops" failed
check "and says why" says "Other devices can't reach this computer yet. Pick one:"
run link --tailscale
check "link --tailscale asks pair for Tailscale" paired " --tailscale"
run link --address https://vm.example.com
check "link --address passes it on" paired " --address https://vm.example.com"
run link --tailscale --address https://vm.example.com
check "--tailscale and --address together are refused" says "not both"
run install --tailscale
check "install --tailscale ends with a code" says "MADEUPCODE"
touch "$fake/pair-fails"
run install --address https://vm.example.com
check "a link that fails does not fail install" ok
check "it shows the error" says "Could not talk to Tailscale"
check "and says the server is installed" says "MeshRouter is installed, but there is no code yet"
rm -f "${fake:?}/pair-fails"
run install --lan
check "install --lan turns lan on" on_the_network
check "and ends with a code" says "MADEUPCODE"
check "with no flag to pair" paired ""
run lan on
check "lan on names the way to a code" says "For a code: "
before=$(codes)
echo "v8 (2026-01-08)" >"$fake/next"
run update
check "update with lan on works" ok
check "and prints no code" silent "MADEUPCODE"
check "and makes none" pairs "$before"
run lan off
echo "v10 (2026-01-10)" >"$fake/head"
echo "v10 (2026-01-10)" >"$fake/broken"
run install --lan
check "--lan with a version that does not start fails" failed
check "and lan stays off" absent "$runner/lan"
check "in the service too" this_mac_only
rm -f "${fake:?}/broken" "${fake:?}/loaded/${server:?}"
run link --tailscale
check "link with the server down says where to look" says "MeshRouter is not running"
# The installed stand-in server holds the text itself.
no_code_saved() { ! grep -rqF --exclude=bin.mjs MADEUPCODE "$home"; }
check "no code is kept in any file or log" no_code_saved
# An install from before MeshRouter had its own names keeps its folder.
. "$ops/old-names.env"
rm -rf "$runner"
mkdir -p "$runner/$OLD_DATA_FOLDER/userdata"
echo "my chat" >"$runner/$OLD_DATA_FOLDER/userdata/chat"
echo "$v1" >"$fake/head"
run install
check "an older install keeps its data folder" test "$(env_of MESHROUTER_HOME)" = "$runner/$OLD_DATA_FOLDER"
check "and makes no second one" absent "$runner/data"
run status
check "status shows that folder" says "folder:     $runner/$OLD_DATA_FOLDER"
: >"$fake/backups.log"
echo "$v2" >"$fake/head"
run install
check "an update backs that folder up" grep -qx "$v2 $runner/$OLD_DATA_FOLDER" "$fake/backups.log"
run undo
# The program that undo brings back can be one that only knows the old names.
for name in HOME HOST PORT NO_BROWSER TELEMETRY_ENABLED; do
  check "undo gives the older program its $name" test "$(env_of "$OLD_ENV$name")" = "$(env_of "MESHROUTER_$name")"
done
run lan on
check "with lan on too" test "$(env_of "${OLD_ENV}LAN")/$(env_of "${OLD_ENV}HOST" || true)" = true/
echo "[{\"name\": \"${OLD_TOKEN_SECRET}MAC\"}]" >"$fake/secret-list"
run renew
check "renew keeps a secret's old name" test -s "$fake/secrets/${OLD_TOKEN_SECRET}MAC"
echo "[{\"name\": \"${OLD_TOKEN_SECRET}MAC\"}, {\"name\": \"MESH_TOKEN_MAC\"}]" >"$fake/secret-list"
rm "$fake/secrets/"*
run renew
check "but not when the new one is there" test -s "$fake/secrets/MESH_TOKEN_MAC"
rm "$repo/apps/ai/ops/old-names.env"
run status
check "without the names file it stops" failed
check "and says which" says "old-names.env is missing"

if [ $failures != 0 ]; then echo "$failures failed."; exit 1; fi
echo "All install checks passed."
