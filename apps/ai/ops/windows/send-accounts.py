#!/usr/bin/env python3
"""Run on the Mac: gives the Windows PC this Mac's AI accounts for MeshRouter. Prints no secret.

  python3 send-accounts.py            every account's settings, the OpenCode keys and the skills
  python3 send-accounts.py --logins   stopgap: lends the PC short Claude and ChatGPT sign-ins
  python3 send-accounts.py --dry-run  sends nothing, shows what would go
  python3 send-accounts.py --here     registers the same accounts in this Mac's own runner instead

Claude, ChatGPT and Antigravity: the PC signs in by itself, once per account (../sign-in.sh, or the
account's settings in MeshRouter). The list printed at the end says which ones still need it.
--logins sends only the short-lived access token, inside SSH, which works for hours (Claude) or days
(ChatGPT). The refresh token stays here, because two computers that share one sign each other out. A
sign-in made on the PC itself is never replaced.
OpenCode: API keys, which do not expire. Its other sign-ins renew themselves, so they stay here. Skills go to one shared folder, E:\\ai\\skills, that every
agent on the PC reads.
"""
import base64
import getpass
import hashlib
import json
import os
import pathlib
import re
import subprocess
import sys
import time
import tomllib
import urllib.error
import urllib.request

PC = os.environ.get("MESHROUTER_PC", "pc")
HOME = pathlib.Path.home()
HERE = pathlib.Path(__file__).resolve().parent
ROOT = r"E:\ai\accounts"
CODEX_EXE = r"E:\ai\tools\node_modules\@openai\codex-win32-x64\vendor\x86_64-pc-windows-msvc\bin\codex.exe"
AGY_EXE = r"E:\ai\tools\agy\agy.exe"
OPENCODE_EXE = r"E:\ai\tools\node_modules\opencode-windows-x64\bin\opencode.exe"
logins_only = "--logins" in sys.argv[1:]

# Claude's own skills that need tools only the Claude apps have.
APP_SKILLS = {"android-widget-builder", "iphone-widget-builder", "built-in-browser", "chrome-browser",
              "computer-use", "import-memory", "morning"}
CLAUDE_SETTINGS = {"model", "effortLevel", "modelSettings", "autoCompactWindow", "includeCoAuthoredBy", "attribution"}
CODEX_SETTINGS = ("model", "model_reasoning_effort", "service_tier")
# numes: the owner does not allow private code there.
SKIP_OPENCODE = {"numes"}

here = "--here" in sys.argv[1:]
RUNNER = HOME / "Library/Application Support/MeshRouter/runner/t3/userdata"

files, instances, notes = [], {}, []


def read(path):
    try:
        return json.loads(pathlib.Path(path).read_text())
    except (OSError, ValueError):
        return None


def add(to, text, **how):
    files.append({"to": to, "text": text if isinstance(text, str) else json.dumps(text), **how})


def when(seconds):
    return time.strftime("%b %d %H:%M", time.localtime(seconds))


def usable(name, expires):
    if expires > time.time() + 300:
        notes.append(f"{name}: the Mac's short sign-in lasts until {when(expires)}")
        return True
    notes.append(f"{name}: EXPIRED on this Mac, not sent. Use it here once, then run this again")
    return False


def without_mesh(text):
    """The mesh command line stays on the Mac, so its section does too."""
    return re.sub(r"^## [^\n]*\bmesh\b.*?(?=^## |\Z)", "", text, flags=re.M | re.S | re.I)


def claude_accounts():
    yield "default", HOME / ".claude", HOME / ".claude.json"
    for config in sorted(HOME.glob(".claude-*/.claude.json")) + sorted(HOME.glob(".claude-accounts/*/.claude.json")):
        yield config.parent.name.removeprefix(".claude-"), config.parent, config


for name, folder, config in claude_accounts():
    service = "Claude Code-credentials"
    if name != "default":
        service += "-" + hashlib.sha256(str(folder).encode()).hexdigest()[:8]
    found = subprocess.run(
        ["security", "find-generic-password", "-s", service, "-a", getpass.getuser(), "-w"],
        capture_output=True, text=True, timeout=30,
    )
    login = (json.loads(found.stdout) if found.returncode == 0 else {}).get("claudeAiOauth")
    if not login:
        continue
    about = read(config) or {}
    label = (about.get("oauthAccount") or {}).get("emailAddress", name)
    home = f"claude/{name}"
    if logins_only and usable(f"Claude {label}", login["expiresAt"] / 1000):
        keep = ("accessToken", "expiresAt", "scopes", "subscriptionType", "rateLimitTier")
        add(f"{home}/.credentials.json", {"claudeAiOauth": {k: login[k] for k in keep if k in login}}, login=True)
    instances["claudeAgent" if name == "default" else f"claude_{name}"] = {
        "driver": "claudeAgent", "displayName": label, "enabled": True, "usageAccess": "allowed",
        "config": {"homePath": rf"{ROOT}\claude\{name}"},
    }
    if logins_only:
        continue
    add(f"{home}/.claude.json", {"hasCompletedOnboarding": True, "oauthAccount": about.get("oauthAccount")}, merge="missing")
    settings = read(folder / "settings.json") or {}
    add(f"{home}/settings.json", {k: v for k, v in settings.items() if k in CLAUDE_SETTINGS}, merge="keys")
    if (folder / "CLAUDE.md").is_file():
        add(f"{home}/CLAUDE.md", without_mesh((folder / "CLAUDE.md").read_text()), merge="missing")


def accepts(url, headers):
    """False only when the service itself refuses the sign-in (signed out elsewhere, for example)."""
    try:
        urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=15).close()
    except urllib.error.HTTPError as error:
        return error.code != 401
    except OSError:
        pass
    return True


codex = [("default", HOME / ".codex")] + [(p.name, p) for p in sorted((HOME / ".codex-accounts").iterdir()) if p.is_dir()]
for name, folder in codex:
    auth = read(folder / "auth.json") or {}
    tokens = auth.get("tokens") or {}
    if not tokens.get("access_token"):
        continue
    part = tokens["access_token"].split(".")[1]
    claims = json.loads(base64.urlsafe_b64decode(part + "=" * (-len(part) % 4)))
    plan = (claims.get("https://api.openai.com/auth") or {}).get("chatgpt_plan_type", "")
    email = (claims.get("https://api.openai.com/profile") or {}).get("email", name)
    label = f"{email} ({plan})" if plan else email
    home = f"codex/{name}"
    works = accepts(
        "https://chatgpt.com/backend-api/wham/usage",
        {"Authorization": f"Bearer {tokens['access_token']}",
         "ChatGPT-Account-Id": tokens.get("account_id") or "", "User-Agent": "codex-cli"},
    )
    if not works:
        notes.append(f"Codex {label}: SIGNED OUT on this Mac too, so it is hidden. Sign in to it here, then run this again")
    elif logins_only and usable(f"Codex {label}", claims["exp"]):
        now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        add(f"{home}/auth.json", {**auth, "tokens": {**tokens, "refresh_token": ""}, "last_refresh": now}, login=True)
    instances["codex" if name == "default" else f"codex_{name}"] = {
        "driver": "codex", "displayName": label, "enabled": works, "usageAccess": "allowed",
        "config": {"homePath": rf"{ROOT}\codex\{name}", "binaryPath": CODEX_EXE},
    }
    if logins_only:
        continue
    try:
        config = tomllib.loads((folder / "config.toml").read_text())
    except (OSError, ValueError):
        config = {}
    lines = [f"{k} = {json.dumps(config[k])}" for k in CODEX_SETTINGS if isinstance(config.get(k), str)]
    add(f"{home}/config.toml", "\n".join(lines) + "\n", merge="missing")
    if (folder / "AGENTS.md").is_file():
        add(f"{home}/AGENTS.md", without_mesh((folder / "AGENTS.md").read_text()), merge="missing")

keys, providers, spare = {}, {}, 0
sources = [("default", HOME / ".local/share/opencode/auth.json", HOME / ".config/opencode/opencode.json")]
sources += [(p.name, p / "data/opencode/auth.json", p / "config/opencode/opencode.json")
            for p in sorted((HOME / ".opencode-accounts").iterdir())]
for name, auth, config in sources:
    if name in SKIP_OPENCODE:
        continue
    for provider, value in (read(auth) or {}).items():
        if value.get("type") != "api":
            notes.append(f"OpenCode {provider} of '{name}' is a sign-in, not a key: not sent. Sign in to it on the PC")
        elif provider == "openrouter" and provider not in keys and not accepts(
            "https://openrouter.ai/api/v1/key", {"Authorization": f"Bearer {value.get('key')}"}
        ):
            notes.append(f"OpenRouter key of '{name}' no longer works, skipped")
        elif provider in keys:
            spare += keys[provider] != value
        else:
            keys[provider] = value
    for provider, value in ((read(config) or {}).get("provider") or {}).items():
        if "localhost" not in json.dumps(value) and "127.0.0.1" not in json.dumps(value):
            providers.setdefault(provider, value)
if keys:
    add("opencode/data/opencode/auth.json", keys, merge="signins")
    add("opencode/config/opencode/opencode.json", {"$schema": "https://opencode.ai/config.json", "provider": providers})
    notes.append(f"OpenCode: {len(keys)} services ({', '.join(sorted(keys))}); {spare} spare keys for the same services not sent")
    instances["opencode"] = {
        "driver": "opencode", "displayName": "OpenCode", "enabled": True, "usageAccess": "allowed", "config": {"binaryPath": OPENCODE_EXE},
        "environment": [
            {"name": "XDG_DATA_HOME", "value": ROOT + r"\opencode\data", "sensitive": False},
            {"name": "XDG_CONFIG_HOME", "value": ROOT + r"\opencode\config", "sensitive": False},
        ],
    }

# Only these two Google accounts have Gemini Pro. An account's keychain can hold two sign-ins.
AGY = {
    "google_one": ("google-account@example.net", None),
    "google_two": ("owner.two@example.net", HOME / ".agy2/Library/Keychains/login.keychain-db"),
}
for name, (email, keychain) in AGY.items():
    instances[f"antigravity_{name}"] = {
        "driver": "antigravity", "displayName": email, "enabled": True, "usageAccess": "allowed",
        "config": {"enabled": True, "authMethod": "oauth-personal", "binaryPath": AGY_EXE},
    }
    if not here:
        # The sign-in holds the renewal key, so it stays on this Mac.
        notes.append(f"Antigravity {email}: sign in once in its settings in MeshRouter, on the PC")
        continue
    for item in ("antigravity", "antigravity-unified"):
        found = subprocess.run(
            ["security", "find-generic-password", "-s", "gemini", "-a", item, "-w", *([str(keychain)] if keychain else [])],
            capture_output=True, text=True, timeout=30,
        )
        text = found.stdout.strip().removeprefix("go-keyring-base64:")
        try:
            login = json.loads(text if text.startswith("{") else base64.b64decode(text))
        except ValueError:
            continue
        if login.get("id_token_email") != email:
            continue
        # MeshRouter keeps each Antigravity account in a folder named after its id's hash.
        home = f"antigravity/{hashlib.sha256(f'antigravity_{name}'.encode()).hexdigest()}/antigravity-acp"
        token = "antigravity-oauth-token" + ("-unified" if item.endswith("unified") else "")
        add(f"{home}/{token}", login, merge="missing")
        if item.endswith("unified"):
            add(f"{home}/{token}-session", "", merge="missing")
        break
    else:
        del instances[f"antigravity_{name}"]
        notes.append(f"Antigravity {email}: NOT signed in on this Mac")

skills = {}
if not logins_only:
    plugins = (read(HOME / ".claude/plugins/installed_plugins.json") or {}).get("plugins", {})
    on = (read(HOME / ".claude/settings.json") or {}).get("enabledPlugins", {})
    # Later ones win: Claude's synced skills (newest copy last), then plugins, then the owner's own.
    found = sorted((HOME / ".claude/skills/synced").glob("*/*/SKILL.md"), key=lambda f: f.stat().st_mtime)
    synced = {f.parent.name for f in found} - APP_SKILLS
    found = [f for f in found if f.parent.name in synced]
    for plugin, installs in plugins.items():
        if on.get(plugin):
            found += sorted(pathlib.Path(installs[0]["installPath"]).glob("skills/*/SKILL.md"))
    found += sorted((HOME / ".claude/skills").glob("[!.]*/SKILL.md"))
    for file in found:
        skills[file.parent.name] = file.parent
        if "/skills/synced/" not in str(file):
            synced.discard(file.parent.name)
    for name, folder in skills.items():
        for file in folder.rglob("*"):
            if file.is_file() and "__pycache__" not in file.parts and file.name != ".DS_Store":
                add(f"skills/{name}/{file.relative_to(folder).as_posix()}", base64.b64encode(file.read_bytes()).decode(), base64=True)
    notes.append(f"Skills: {len(skills)} in the shared folder")

DEFAULT_MODEL = {"instanceId": "claudeAgent", "model": "claude-opus-5-6"}
if here:
    # This Mac's programs, folders and sign-ins are used as they are. Only Antigravity keeps its own.
    folders = {("claudeAgent" if n == "default" else f"claude_{n}"): f for n, f, _ in claude_accounts() if n != "default"}
    folders |= {("codex" if n == "default" else f"codex_{n}"): f for n, f in codex}
    for name, instance in instances.items():
        config = {k: v for k, v in instance["config"].items() if k not in ("homePath", "binaryPath")}
        instance["config"] = config | ({"homePath": str(folders[name])} if name in folders else {})
        instance.pop("environment", None)
    for file in files:
        target = RUNNER / "providers" / file["to"]
        if file["to"].startswith("antigravity/") and not target.exists():
            target.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
            target.touch(mode=0o600)
            target.write_text(file["text"])
    path = RUNNER / "settings.json"
    settings = read(path) or {}
    settings["providerInstances"] = (settings.get("providerInstances") or {}) | instances
    settings.setdefault("defaultModelSelection", DEFAULT_MODEL)
    path.with_suffix(".new").write_text(json.dumps(settings, indent=2))
    path.with_suffix(".new").replace(path)
    print(f"registered {len(instances)} accounts in this Mac's runner")
    sys.exit()

message = {"files": files, "instances": instances, "skills": sorted(skills), "syncedSkills": sorted(synced) if skills else [], "defaultModel": DEFAULT_MODEL}
if "--dry-run" in sys.argv[1:]:
    print(f"{len(files)} files, {len(json.dumps(message)) // 1024} KB, {len(instances)} accounts")
    print("\n".join(notes))
    sys.exit()
subprocess.run(["scp", "-q", str(HERE / "receive-accounts.mjs"), f"{PC}:E:/ai/setup/receive-accounts.mjs"], check=True)
sent = subprocess.run(
    ["ssh", PC, r"E:\ai\node\node.exe E:\ai\setup\receive-accounts.mjs"],
    input=json.dumps(message), text=True, capture_output=True, timeout=120,
)
lines = [line for line in sent.stdout.splitlines() if "skills/" not in line]
print("\n".join(lines + notes))
if sent.returncode:
    sys.exit("The PC reported an error: " + sent.stderr.strip()[-600:])
