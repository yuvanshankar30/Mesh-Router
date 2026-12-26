#!/usr/bin/env python3
"""Copies this Mac's agent skills and Claude agents to the PC's shared folder, for every account there.

  python3 send-skills.py --dry-run  sends nothing, shows what would go
  python3 send-skills.py            sends them (needs `ssh pc`, or the name in MESHROUTER_PC)

A skill that is already in E:\\ai\\skills is left as it is. Codex, OpenCode and Antigravity read that
folder; each Claude account gets a link per skill. Never sends a file that holds a key.
"""
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HOME = Path.home()
HERE = Path(__file__).resolve().parent
PC = os.environ.get("MESHROUTER_PC", "pc")
# Work only inside the app they came with; the ChatGPT ones still show up in the ChatGPT accounts.
APP_ONLY = {
    "Claude app": "android-widget-builder iphone-widget-builder built-in-browser chrome-browser computer-use import-memory morning",
    "ChatGPT": "plugin-management visualize create-pet pets update-pet template-creator Spreadsheets Presentations documents "
    "excel-live-control plan spreadsheet presentation document sites sites-remix video-understanding maintain-space "
    "manage-schedules organize-space page-comments write-page generate-audio google-docs google-drive "
    "google-drive-comments google-sheets google-slides",
    "macOS": "appkit-interop build-run-debug liquid-glass packaging-notarization signing-entitlements swiftpm-macos "
    "swiftui-patterns telemetry test-triage view-refactor window-management ios-app-intents ios-debugger-agent "
    "ios-ettrace-performance ios-memgraph-leaks ios-simulator-browser swiftui-liquid-glass "
    "swiftui-performance-audit swiftui-ui-patterns swiftui-view-refactor xcode-project-setup vorssaint",
    "mesh": "route",
}
SKIP_PLUGINS = {"defense-factory": "ChatGPT"}  # Codex Security: its skills call that plugin's own tools
SKIP_FOLDERS = {".trash", "node_modules", ".git", ".system", "__pycache__"}
KEY = re.compile(
    r"gsk_\w{20}|sk-[\w-]{20}|github_pat_\w{20}|sb_secret_\w{20}|AIza[\w-]{30}|gh[pousr]_\w{30}|xox[abp]-\w|-----BEGIN [A-Z ]*PRIVATE KEY"
)
TEXT = {".md", ".py", ".sh", ".mjs", ".js", ".ts", ".json", ".yaml", ".yml", ".toml", ".txt"}


def roots():
    claude = [HOME / ".claude", HOME / ".claude-new", *(HOME / ".claude-accounts").glob("*")]
    yield from (folder / "skills" for folder in claude)
    installed = json.loads((HOME / ".claude/plugins/installed_plugins.json").read_text())["plugins"]
    yield from (Path(one["installPath"]) for versions in installed.values() for one in versions)
    for codex in [HOME / ".codex", *(HOME / ".codex-accounts").glob("*")]:
        yield from (codex / "skills", codex / "plugins/cache")
    yield from (HOME / ".agents/skills", HOME / ".gemini/skills", HOME / ".gemini/config/plugins")
    yield HOME / ".config/opencode/skills"


def find(folder):
    if folder.name in SKIP_FOLDERS or not folder.is_dir():
        return
    if (folder / "SKILL.md").is_file():
        yield folder
        return
    for child in sorted(folder.iterdir()):
        if child.is_dir():
            yield from find(child)


def skill_name(folder):
    found = re.search(r"^name:\s*[\"']?([^\"'\n]+)", (folder / "SKILL.md").read_text(errors="replace"), re.M)
    return found.group(1).strip() if found else folder.name


def texts(folder):
    return (f for f in folder.rglob("*") if f.is_file() and f.suffix in TEXT)


skipped = {name: why for why, names in APP_ONLY.items() for name in names.split()}
chosen, left_out = {}, {}
for root in roots():
    for folder in find(root):
        name = skill_name(folder)
        plugin = next((SKIP_PLUGINS[p] for p in SKIP_PLUGINS if p in folder.parts), None)
        if name in skipped or plugin:
            left_out[name] = skipped.get(name, plugin)
        elif not re.fullmatch(r"[A-Za-z0-9._-]+", name):
            left_out[name] = "its name"
        elif any(KEY.search(f.read_text(errors="replace")) for f in folder.rglob("*") if f.is_file() and f.stat().st_size < 2e6):
            left_out[name] = "it may hold a key"
        else:
            chosen.setdefault(name, folder)

ask = "(Get-ChildItem E:\\ai\\skills -Directory).Name -join ' '"
there = set(subprocess.run(["ssh", PC, ask], capture_output=True, text=True, check=True).stdout.split())
new = {name: folder for name, folder in chosen.items() if name not in there}
print(f"{len(chosen)} skills, {len(new)} new: {' '.join(sorted(new))}")
for why in sorted(set(left_out.values())):
    print(f"left out ({why}): {' '.join(sorted(n for n, w in left_out.items() if w == why))}")
if "--dry-run" in sys.argv[1:]:
    sys.exit()

with tempfile.TemporaryDirectory() as temp:
    out = Path(temp) / "out"
    ignore = shutil.ignore_patterns(*SKIP_FOLDERS, ".DS_Store", "*.pyc", ".env*")
    renamed = {folder.name: name for name, folder in chosen.items() if folder.name != name}
    old = re.compile(rf"(?<=/)({'|'.join(map(re.escape, renamed)) or '$^'})(?=/)")
    for name, folder in new.items():
        copy = out / "skills" / name
        shutil.copytree(folder, copy, ignore=ignore, symlinks=False, ignore_dangling_symlinks=True)
        # A plugin's skill may read files beside its `skills` folder. Those go to skill-plugins.
        plugin = folder.parent.parent if folder.parent.name == "skills" and (folder.parents[1] / "plugin.json").is_file() else None
        home = f"E:/ai/skill-plugins/{plugin.name if not plugin.name[0].isdigit() else plugin.parent.name}" if plugin else ""
        for file in texts(copy):
            text = before = file.read_text(errors="surrogateescape")
            # Siblings are now named after the skill, not after their old folder.
            text = re.sub(r"(?:\.\./)+[\w./-]+", lambda ref: old.sub(lambda m: renamed[m[1]], ref[0]), text)
            if plugin:
                text = re.sub(r"\$\{?(?:CLAUDE_)?PLUGIN_ROOT\}?", home, text)
                if file.parent == copy:
                    text = re.sub(r"(?<![\w./])\.\./\.\./(?=[\w])", f"{home}/", text)
            if text != before:
                file.write_text(text, errors="surrogateescape")
                target = Path(temp) / "out/skill-plugins" / home.rsplit("/", 1)[-1] if plugin else None
                if target and home in text and not target.exists():
                    shutil.copytree(plugin, target, ignore=ignore, symlinks=False, ignore_dangling_symlinks=True)
    agents = HOME / ".claude/agents"
    if agents.is_dir():
        shutil.copytree(agents, out / "agents", ignore=ignore)
        for file in texts(out / "agents"):
            file.write_text(file.read_text().replace("~/.claude/agents/", "E:/ai/agents/"))
    bad = [f for f in out.rglob("*") if f.is_file() and f.stat().st_size < 2e6 and KEY.search(f.read_text(errors="replace"))]
    if bad:
        sys.exit("Stopped, these may hold a key: " + ", ".join(str(f.relative_to(out)) for f in bad))
    pack = Path(temp) / "skills.tgz"
    subprocess.run(["tar", "--no-xattrs", "-czf", pack, "-C", out, "."], check=True, env={"COPYFILE_DISABLE": "1", "PATH": "/usr/bin:/bin"})
    print(f"sending {pack.stat().st_size // 1024} KB")
    subprocess.run(["scp", "-q", pack, f"{PC}:E:/ai/dl/skills.tgz"], check=True)
    subprocess.run(["scp", "-q", HERE / "receive-skills.ps1", f"{PC}:E:/ai/dl/receive-skills.ps1"], check=True)
subprocess.run(["ssh", PC, "powershell -NoProfile -ExecutionPolicy Bypass -File E:\\ai\\dl\\receive-skills.ps1"], check=True)
