"""Build English.bin with Python 3. No network calls."""
import json
import math
from pathlib import Path
import re
import struct
import sys

here = Path(__file__).resolve().parent
output = here.parents[1] / "Resources/Typing/English.bin"
words = {}
# Keep these out of all indexes. Only ordinary profanity can be learned locally.
exclusions = (here / "excluded.txt").read_text()
filters = {}
for row in exclusions.splitlines():
    kind, *items = row.split()
    filters[kind] = items
excluded = re.compile("|".join(filters["contains"]) + "|^(" + "|".join(filters["exact"] + filters["never"]) + ")$")


def add(word, weight):
    key = word.lower()
    if excluded.search(key) or not re.fullmatch("[a-z]+'?[a-z]*", key):
        return
    if len(key) <= 25 and weight > words.get(key, ("", 0))[1]:
        words[key] = (word, weight)


if len(sys.argv) != 2:
    sys.exit("usage: build.py /path/to/extracted/wordlist-english/package")
source = Path(sys.argv[1])
package = json.loads((source / "package.json").read_text())
if (package["name"], package["version"]) != ("wordlist-english", "1.2.1"):
    sys.exit("Expected wordlist-english 1.2.1")

tiers = {10: 150, 20: 137, 35: 115, 40: 98, 50: 82, 55: 66, 60: 51, 70: 37}
base = {}
for tier, weight in tiers.items():
    for dialect in ("english", "american"):
        for word in json.loads((source / f"{dialect}-words-{tier}.json").read_text()):
            base.setdefault(word.lower(), (word, weight))

common = (here / "common.txt").read_text().split()
modern = (here / "modern.txt").read_text().split()
for rank, word in enumerate(common):
    add(word, round(252 - 10 * math.log2(1 + rank / 17)))
if len(words) != 5000:
    sys.exit(f"Expected 5000 distinct ranked spellings, found {len(words)}")
for rank, word in enumerate(modern):
    add(word, max(154, 184 - rank // 18))
novel = len((words.keys() & {w.lower() for w in modern}) - base.keys() - {w.lower() for w in common})
if novel < 1500:
    sys.exit(f"Only {novel} modern entries outside SCOWL")

contexts = {}
for line in (here / "next.txt").read_text().splitlines():
    key, *choices = line.split()
    key = key.lower()
    if key in contexts or not 3 <= len(choices) <= 5 or len(set(choices)) != len(choices):
        sys.exit(f"Check context {key}")
    for word in [*key.split("_"), *choices]:
        if excluded.search(word.lower()):
            sys.exit(f"Filtered word in context {key}")
        add(word, 153)
    contexts[key] = choices
if len(contexts) < 1501 or "*" not in contexts:
    sys.exit("Incomplete context table")

# Preserve real ambiguities such as well/we'll. Omitted apostrophes should
# match the contraction when its plain spelling isn't in the phone ranking.
aliases = {key.replace("'", "") for key in words if "'" in key} - words.keys()
for key, (word, weight) in base.items():
    if len(key) >= 2 and key not in aliases and key not in {"teh", "adn", "alot", "thankyou"}:
        add(word, weight)

# A sorted table of byte offsets keeps follower strings out of the Swift heap.
rows = bytearray()
positions = [0]
for key, choices in sorted(contexts.items()):
    rows += (key + " " + " ".join(choices)).encode("ascii")
    positions.append(len(rows))
index = struct.pack(f"<{len(positions) + 1}I", len(contexts), *positions)
readme = (here.parents[1] / "Sources/Typing/README.md").read_text()
notices = readme.split("## Notices from Copyright")[1].split("```text")[1].split("```")[0]
copyright_text = (source / "Copyright").read_text()
for start, stop in [("  Copyright 2000", "Alan Beale"), ("  This software and database", "The 40 level"),
                    ("  Copyright (c) J Ross", "The 95 level"), ("The VarCon package", None)]:
    block = copyright_text[copyright_text.index(start):]
    if stop:
        block = block[:block.index(stop)]
    if block.strip() not in notices:
        sys.exit(f"Missing notice starting with {start}")
credit = "MeshRouter modified SCOWL, wordlist-english 1.2.1" + notices
# Protect common borrowed words and command names without ranking them as English suggestions.
keep = sorted(set((here / "keep.txt").read_text().split()) - words.keys())
exclusions += "keep " + " ".join(keep) + "\n"
if len(exclusions.encode()) >= 8192:
    sys.exit("Filter table exceeds reader limit")
tail = index + rows + exclusions.encode() + b"\0" + credit.encode()
print(len(base), "source spellings,", novel, "modern spellings absent from SCOWL")
records, letters, groups = bytearray(), bytearray(), [[] for _ in range(26 * 26)]
for index, (_, (word, weight)) in enumerate(sorted(words.items(), key=lambda p: p[0].replace("'", ""))):
    spelling = word.replace("'", "").encode("ascii")
    records += struct.pack("<IBBBB", len(letters), len(spelling), weight, max(0, word.find("'")), 0)
    letters += spelling
    key = spelling.lower()
    groups[(key[0] - 97) * 26 + key[-1] - 97].append(index)
offsets, ids = [0], []
for group in groups:
    ids.extend(group)
    offsets.append(len(ids))
header = struct.pack("<4sII", b"MRE2", len(words), len(letters))
data = header + records + struct.pack(f"<{len(offsets)+len(ids)}I", *offsets, *ids) + letters + tail
if len(data) >= 4000000:
    sys.exit("Data exceeds keyboard budget.")
output.write_bytes(data)
print(len(words), "words,", len(contexts), "contexts,", len(data), "bytes")
