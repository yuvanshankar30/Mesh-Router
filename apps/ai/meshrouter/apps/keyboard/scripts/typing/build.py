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
# Flags read by Lexicon.View.
AS_IS, NAME, SMALL = 1, 2, 4
# Where a spelling belongs, if not everywhere. The same numbers as EnglishRegion.
REGIONS = {"american": 8, "british": 16, "canadian": 32, "australian": 64}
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


def read(name):
    return (here / name).read_text().split()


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

# Spellings of one region or some, "color" and "colour". Each is a word everywhere, but only its own regions offer it.
# The source has no "maths".
regions, regional = {"maths": 16 | 64}, {"maths": ("maths", 115)}
everywhere = {
    word.lower() for tier in tiers for word in json.loads((source / f"english-words-{tier}.json").read_text())
}
for tier, weight in tiers.items():
    for dialect, bit in REGIONS.items():
        for word in json.loads((source / f"{dialect}-words-{tier}.json").read_text()):
            key = word.lower()
            if key not in everywhere:
                regions[key] = regions.get(key, 0) | bit
                if key not in base:
                    regional.setdefault(key, (word, weight))

# Misspellings, one of them a rare word in SCOWL, and what they become.
fixes = {}
for line in (here / "fixes.txt").read_text().splitlines():
    key, *right = line.split()
    if key in fixes or not right:
        sys.exit(f"Check fix {key}")
    fixes[key] = right

common, modern, as_is = read("common.txt"), read("modern.txt"), read("asis.txt")
ranked = {word.lower() for word in common}
written = {word.lower() for word in modern}
# Everyday words that a name may share its letters with.
plain = {key for key, (_, weight) in base.items() if weight >= tiers[40]}


# Rarer ones that are English words in small letters too.
also_small = set(
    "aurora beau corolla corona dale dell docker emery hector jasmine jean manila mastodon paisley piper rowan "
    "san showtime sprite supercharger surrey wifi ides".split()
)


def is_name(word):
    return word[0].isupper() and word[1:].islower() and word.lower() not in ranked


for rank, word in enumerate(common):
    add(word, round(252 - 10 * math.log2(1 + rank / 17)))
if len(words) != 5000:
    sys.exit(f"Expected 5000 distinct ranked spellings, found {len(words)}")
for rank, word in enumerate(modern):
    # "rose" and "led" are words first. Shift still gives the name.
    if word.lower() in plain and (is_name(word) or word.isupper()):
        continue
    add(word, max(154, 184 - rank // 18))
for word in as_is:
    # "wed" is a weekday more often than a wedding or "we'd".
    if word in words or word in regional or word in base and word != "wed":
        sys.exit(f"{word} is a word already")
    add(word, 153)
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
        if not (is_name(word) and word.lower() in plain):
            add(word, 153)
    contexts[key] = choices
if len(contexts) < 1501 or "*" not in contexts:
    sys.exit("Incomplete context table")

# Preserve real ambiguities such as well/we'll. Omitted apostrophes should
# match the contraction when its plain spelling isn't in the phone ranking.
aliases = {key.replace("'", "") for key in words if "'" in key} - words.keys()
for key, (word, weight) in base.items():
    if len(key) >= 2 and key not in aliases and key not in fixes and key not in {"teh", "adn", "thankyou"}:
        add(word, weight)

# "colour" is as common where it is used as "color" is in the hand ranking.
SPELLINGS = [("our", "or"), ("re", "er"), ("is", "iz"), ("ys", "yz"), ("ll", "l"), ("nce", "nse"), ("ey", "ay"),
             ("tis", "tic"), ("ewelle", "ewel"), ("gement", "gment"), ("gh", "g"), ("ageing", "aging"), ("py", "pa")]
for key, (word, weight) in regional.items():
    for theirs, american in SPELLINGS:
        for at in (found.start() for found in re.finditer(theirs, key)):
            twin = key[:at] + american + key[at + len(theirs):]
            if regions.get(twin, 0) & 8 and not regions[key] & 8 and twin in words:
                weight = max(weight, words[twin][1])
    if key not in aliases and key not in fixes:
        add(word, weight)

for key, right in fixes.items():
    if key in words or any(word.lower() not in words for word in right):
        sys.exit(f"Check fix {key}")
    # "=" keeps them apart from the contexts in the same table.
    contexts["=" + key] = right


def flags(key, word):
    # A stretched word is only what the person wrote: "sooo" is no guess for "so".
    stretched = re.search(r"(.)\1\1", key) or (
        key in ranked and key not in base and key[-1] == key[-2:-1] and key[:-1] in ranked
    )
    value = AS_IS if stretched or key in as_is else 0
    if is_name(word):
        value |= NAME
    # Mostly meant with their capital, though the small word exists.
    if key in also_small or key in plain and key not in {"i", "august", "french", "china", "android", "twitter", "valentine"}:
        value |= SMALL
    # Names are the same everywhere.
    where = regions.get(key, 0)
    # The hand lists are American phone English: "cancelled" and "theatre" are written there too.
    if where and (key in ranked or key in written):
        where |= REGIONS["american"]
    if where != sum(REGIONS.values()) and not is_name(word):
        value |= where
    return value


# A sorted table of byte offsets keeps follower strings out of the Swift heap.
rows = bytearray()
positions = [0]
for key, choices in sorted(contexts.items()):
    rows += (key + " " + " ".join(choices)).encode("ascii")
    positions.append(len(rows))
index = struct.pack(f"<{len(positions) + 1}I", len(contexts), *positions)
readme = (here.parents[1] / "Sources/Typing/README.md").read_text()
notices = readme.split("## Notices from Copyright")[1].split("```text")[1].split("```")[0]
app_notices = (here.parents[1] / "licenses/SCOWL.txt").read_text()
copyright_text = (source / "Copyright").read_text()
for start, stop in [("  Copyright 2000", "Alan Beale"), ("  This software and database", "The 40 level"),
                    ("  Copyright (c) J Ross", "The 95 level"), ("The VarCon package", None)]:
    block = copyright_text[copyright_text.index(start):]
    if stop:
        block = block[:block.index(stop)]
    if block.strip() not in notices or block.strip() not in app_notices:
        sys.exit(f"Missing notice starting with {start}")
credit = "MeshRouter modified SCOWL, wordlist-english 1.2.1" + notices
# Protect common borrowed words and command names without ranking them as English suggestions.
keep = sorted(set(read("keep.txt")))
exclusions += "keep " + " ".join(keep) + "\n"
if len(exclusions.encode()) >= 8192:
    sys.exit("Filter table exceeds reader limit")
tail = index + rows + exclusions.encode() + b"\0" + credit.encode()
print(len(base), "source spellings,", novel, "modern spellings absent from SCOWL")
records, letters, groups = bytearray(), bytearray(), [[] for _ in range(26 * 26)]
for index, (key, (word, weight)) in enumerate(sorted(words.items(), key=lambda p: p[0].replace("'", ""))):
    spelling = word.replace("'", "").encode("ascii")
    records += struct.pack("<IBBBB", len(letters), len(spelling), weight, max(0, word.find("'")), flags(key, word))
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
