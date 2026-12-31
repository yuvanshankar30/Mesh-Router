#!/usr/bin/env python3
"""Asks for the Groq API key for MeshRouter's gate voice typing, checks it with Groq and saves it.

  python3 set-voice-key.py

The key goes to two places and is never shown:
  - the live site's secret GROQ_API_KEY, for the gate's voice typing. It stays on the gate and
    is never sent to a phone or Watch. The iPhone app, its keyboard and the Watch use the owner's
    own Groq key from Keychain when one is saved.
  - this Mac's Keychain (item "meshrouter.groq"), for testing on this Mac
"""
import getpass
import pathlib
import re
import subprocess
import sys
import urllib.error
import urllib.request

GATE = pathlib.Path(__file__).resolve().parent.parent / "gate"


class NoRedirects(urllib.request.HTTPRedirectHandler):
    """The key is only for the models endpoint."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def check(key):
    """The speech models this key can use, or a reason it cannot be used."""
    request = urllib.request.Request(
        "https://api.groq.com/openai/v1/models",
        headers={"authorization": f"Bearer {key}", "user-agent": "meshrouter"},
    )
    try:
        with urllib.request.build_opener(NoRedirects()).open(request, timeout=20) as response:
            body = response.read().decode()
    except urllib.error.HTTPError as error:
        error.close()
        if error.code in (401, 403):
            return None, "Groq refused this key."
        return None, f"Groq answered with error {error.code}. Try again in a minute."
    except OSError:
        return None, "Groq could not be reached. Check the internet connection."
    return sorted(set(re.findall(r'"(whisper[^"]*)"', body))), None


def settings(*command):
    """Runs the gate's settings command. Its own message says what is wrong with them."""
    done = subprocess.run(["node", "scripts/settings.mjs", *command], cwd=GATE, text=True, stdout=subprocess.PIPE)
    if done.returncode != 0:
        sys.exit("Stopped. No key was asked for or saved.")
    return done.stdout.strip()


def main():
    if not sys.stdin.isatty():
        sys.exit("Run this in a Terminal window, so the key can be typed.")
    settings()  # wrangler reads the Worker's name from the file this makes.
    site = settings("get", "origin")
    voice_secret = settings("get", "voiceSecret")
    print("\nMeshRouter voice mode: Groq API key")
    print("Make one at https://console.groq.com/keys, then paste it here.")
    print("Nothing shows while you paste. Press Return when done.\n")
    for _ in range(5):
        key = getpass.getpass("Groq API key: ").strip()
        if not re.fullmatch(r"gsk_[A-Za-z0-9]{20,200}", key):
            print("That doesn't look like a Groq key. They start with gsk_. Try again.\n")
            continue
        print("Checking it with Groq...")
        models, problem = check(key)
        if problem:
            print(problem + "\n")
            continue
        break
    else:
        sys.exit("Stopped after 5 tries. Nothing was saved.")
    print("The key works. Speech models: " + (", ".join(models or []) or "none listed"))

    print("Saving it to this Mac's Keychain...")
    # Through stdin, so the key is never in a process list.
    saved = subprocess.run(
        ["/usr/bin/security", "-i"],
        input=f"add-generic-password -U -a meshrouter -s meshrouter.groq -w {key}\n",
        text=True,
        capture_output=True,
    )
    print("  saved" if saved.returncode == 0 else "  NOT saved (the live site can still use it)")

    print(f"Saving it to {site}...")
    put = subprocess.run(
        [str(GATE / "node_modules/.bin/wrangler"), "secret", "put", voice_secret],
        input=key,
        text=True,
        capture_output=True,
        cwd=GATE,
    )
    if put.returncode != 0:
        sys.exit("  NOT saved there. Run `npx wrangler login` in apps/ai/gate, then run this again.")
    print("  saved\n\nDone. You can close this tab.")


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        sys.exit("\nStopped. Run this again before relying on voice mode.")
