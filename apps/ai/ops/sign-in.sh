#!/bin/bash
# Signs an AI account in on the PC or this Mac's runner. You finish it in your browser.
#   sign-in.sh pc|mac chatgpt lightningpersonal
#   sign-in.sh pc|mac claude  default|new|third
# Each computer keeps its own sign-in, which it renews by itself. Antigravity: use the account's
# settings in MeshRouter.
set -euo pipefail
where=${1:-} service=${2:-} name=${3:-}
[[ $name =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]] || { sed -n '3,6p' "$0"; exit 2; }
pc=${MESHROUTER_PC:-pc}
codex='E:\ai\tools\node_modules\@openai\codex-win32-x64\vendor\x86_64-pc-windows-msvc\bin\codex.exe'
claude='E:\ai\claude\node_modules\@anthropic-ai\claude-code\bin\claude.exe'
need="if(!(Test-Path \$h)){'No such account folder: '+\$h; exit 1}"
# The first of these folders that exists. The runner uses this Mac's own account folders.
folder() {
  local home
  for home in "$@"; do [ -d "$home" ] && { echo "$home"; return; }; done
  echo "No such account folder: $1" >&2
  return 1
}
case "$where $service" in
  "pc chatgpt")
    ssh -t "$pc" "\$h='E:\\ai\\accounts\\codex\\$name'; $need; \$env:CODEX_HOME=\$h; & '$codex' login --device-auth" ;;
  "pc claude")
    ssh -t "$pc" "\$h='E:\\ai\\accounts\\claude\\$name'; $need; \$env:CLAUDE_CONFIG_DIR=\$h; & '$claude' auth login" ;;
  "mac chatgpt")
    if [ "$name" = default ]; then own="$HOME/.codex"; else own="$HOME/.codex-accounts/$name"; fi
    home=$(folder "$HOME/Library/Application Support/MeshRouter/runner/accounts/codex/$name" "$own")
    CODEX_HOME="$home" codex login --device-auth ;;
  "mac claude")
    # Claude names its Keychain entry after CLAUDE_CONFIG_DIR, so the default account leaves it unset.
    if [ "$name" = default ]; then env -u CLAUDE_CONFIG_DIR claude auth login; exit; fi
    home=$(folder "$HOME/.claude-$name" "$HOME/.claude-accounts/$name")
    CLAUDE_CONFIG_DIR="$home" claude auth login ;;
  *) sed -n '3,6p' "$0"; exit 2 ;;
esac
