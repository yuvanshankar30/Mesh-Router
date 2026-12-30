"""Build English.bin with Python 3. No network calls."""
import math
from pathlib import Path
import re
import struct
import sys

here = Path(__file__).resolve().parent
output = here.parents[1] / "Resources/Typing/English.bin"
words = {}
# Keep these out of all indexes. A user may still add them locally.
exclusions = (here / "excluded.txt").read_text()
filters = {}
for row in exclusions.splitlines():
    kind, *items = row.split()
    filters[kind] = items
excluded = re.compile("|".join(filters["contains"]) + "|^(" + "|".join(filters["exact"]) + ")$")


def add(word, weight):
    key = word.lower()
    if excluded.search(key) or not re.fullmatch("[a-z]+'?[a-z]*", key):
        return
    if len(key) <= 25 and weight > words.get(key, ("", 0))[1]:
        words[key] = (word, weight)


common = list(dict.fromkeys((here / "common.txt").read_text().split()))
for rank, word in enumerate(common):
    add(word, round(250 - 11 * math.log2(1 + rank / 15)))

contexts = {}
for line in (here / "next.txt").read_text().splitlines():
    key, *choices = line.split()
    contexts[key.lower()] = choices
    for word in [key, *choices]:
        add(word, 155)

aliases = {key.replace("'", "") for key in words if "'" in key} - words.keys()
if len(sys.argv) == 2:
    # gwordlist: rank, most common spelling, count, percentage, cumulative.
    with open(sys.argv[1]) as source:
        for row in source:
            fields = row.split()
            if len(fields) < 3 or not fields[0].replace(",", "").isdigit():
                continue
            word = fields[1]
            if len(word) < 3 or word.isupper() or word.lower() in aliases:
                continue
            count = int(fields[2].replace(",", ""))
            add(word, min(215, max(36, round(9 * math.log2(count + 1) - 63))))
            if len(words) >= 110000:
                break
elif len(sys.argv) == 1:
    # Low confidence tail. Estimate spelling likelihood with letter triples
    # from the hand-ranked vocabulary. Prefer common stems and affixes.
    from collections import Counter
    triples = Counter()
    for word in words:
        padded = "^" + word + "$"
        triples.update(padded[i:i+3] for i in range(len(word)))

    def likelihood(word):
        padded = "^" + word + "$"
        scores = [triples[padded[i:i+3]] for i in range(len(word))]
        return sum(math.log2(1 + s) for s in scores) / len(word) - len(word) * .07

    with open("/usr/share/dict/words") as source:
        candidates = [w.strip() for w in source if re.fullmatch("[a-z]{3,18}\n", w)]
    for word in sorted(candidates, key=likelihood, reverse=True):
        if word not in aliases and word not in {"teh", "adn", "alot", "thankyou", "wont"}:
            add(word, 70 - len(words) // 1800)
        if len(words) >= 90000:
            break
else:
    sys.exit("usage: build.py [frequency-alpha-alldicts.txt]")

if len(words) < 80000:
    sys.exit("Too few words. Check the source format.")
choices = "".join(k + " " + " ".join(v) + "\n" for k, v in contexts.items()) + exclusions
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
header = struct.pack("<4sII", b"MRE1", len(words), len(letters))
data = header + records + struct.pack(f"<{len(offsets)+len(ids)}I", *offsets, *ids) + letters + choices.encode()
if len(data) >= 4000000:
    sys.exit("Data exceeds keyboard budget.")
output.write_bytes(data)
print(len(words), "words,", len(contexts), "contexts,", len(data), "bytes")
