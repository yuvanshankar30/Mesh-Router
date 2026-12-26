# Where this code came from

MeshRouter is an unofficial fork based on the T3 Code source (https://github.com/pingdotgg/t3code, MIT, see `LICENSE`).
It is not made, endorsed or supported by the T3 Code team.

- Source: a local T3 Code fork, branch `mesh-deck/accounts`, commit `06b604ad10738f1581565692f61d2d8981fd40a9`, plus its uncommitted edits on 2026-12-26.
- SHA-256 of the sorted list of file hashes: `916492d6354c3bd1cbaed12b7b815ac0ac0237120722e450100509d3033ae315` (6,962 files).
- Left out: desktop, both mobile apps, marketing, docs site, relay, evals, vendored references, editor settings and private notes.
- This is its own pnpm workspace with its own lockfile. The root pnpm, turbo and Biome setup does not include it.

Tools: Node 26.15.1 and pnpm 12.26.0.
