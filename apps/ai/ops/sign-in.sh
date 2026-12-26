#!/bin/bash
# Signs an AI account in on the PC or this Mac's runner. You finish it in your browser.
#   sign-in.sh pc  chatgpt lightningpersonal
#   sign-in.sh mac chatgpt lightningpersonal
#   sign-in.sh pc  claude  default|new|third
set -euo pipefail
where=${1:-} service=${2:-} name=${3:-}
[[ $name =~ ^[a-z0-9]+$ ]] || { sed -n '3,5p' "$0"; exit 2; }
codex='E:\ai\tools\node_modules\@openai\codex-win32-x64\vendor\x86_64-pc-windows-msvc\bin\codex.exe'
claude='E:\ai\claude\node_modules\@anthropic-ai\claude-code\bin\claude.exe'
need="if(!(Test-Path \$h)){'No such account folder: '+\$h; exit 1}"
case "$where $service" in
  "pc chatgpt")
    ssh -t ypc "\$h='E:\\ai\\accounts\\codex\\$name'; $need; \$env:CODEX_HOME=\$h; & '$codex' login --device-auth" ;;
  "pc claude")
    ssh -t ypc "\$h='E:\\ai\\accounts\\claude\\$name'; $need; \$env:CLAUDE_CONFIG_DIR=\$h; & '$claude' auth login" ;;
  "mac chatgpt")
    home="$HOME/Library/Application Support/MeshRouter/runner/accounts/codex/$name"
    [ -d "$home" ] || { echo "No such account folder: $home" >&2; exit 1; }
    CODEX_HOME="$home" codex login --device-auth ;;
  *) sed -n '3,5p' "$0"; exit 2 ;;
esac
