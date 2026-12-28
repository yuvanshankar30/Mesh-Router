#!/bin/bash
# Checks that a MeshRouter website supports code sign-in for the Mac and iPhone apps.
#   check-gate.sh https://meshrouter.example.com
# Sends {} to /gate/app/connect with the site's Origin. A new gate answers 403 {"error":"refused"}.
# An older gate answers 401. Anything else stops with exit code 1.
set -euo pipefail

raw=${1:-}
if [ -z "$raw" ]; then
  echo "usage: check-gate.sh <site-url>" >&2
  exit 2
fi

url=${raw%/}
if [[ ! $url =~ ^https?://[A-Za-z0-9.-]+(:[0-9]+)?$ ]]; then
  echo "Give a site address like https://meshrouter.example.com with no path after it." >&2
  exit 2
fi

body=$(mktemp)
trap 'rm -f "$body"' EXIT

status=$(curl -sS -m 10 -o "$body" -w "%{http_code}" \
  -X POST \
  -H "Origin: $url" \
  -H "Content-Type: application/json" \
  --data '{}' \
  "$url/gate/app/connect" 2>/dev/null) || {
  echo "Update your website first. ($url did not answer.)" >&2
  exit 1
}

compact=$(tr -d ' \t\r\n' <"$body")
if [ "$status" = "403" ] && [ "$compact" = '{"error":"refused"}' ]; then
  echo "OK: $url is ready for code sign-in."
  exit 0
fi

echo "Update your website first. ($url answered HTTP $status.)" >&2
exit 1
