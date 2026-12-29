# Where this code came from

MeshRouter is an unofficial fork based on the T3 Code source (https://github.com/pingdotgg/t3code, MIT, see `LICENSE`).
It is not made, endorsed or supported by the T3 Code team.

- Source: a local T3 Code fork, branch `mesh-deck/accounts`, commit `06b604ad10738f1581565692f61d2d8981fd40a9`, plus its uncommitted edits on 2026-12-26.
- Closest T3 Code commit: `cc5d6e613c2d91f64993571bc1a32c112c942278` (2026-12-25). Found by comparing files, see [Bring in T3 Code updates](../../../docs/guides/update-from-t3-code.md). Change this line after every update.
- SHA-256 of the sorted list of file hashes: `916492d6354c3bd1cbaed12b7b815ac0ac0237120722e450100509d3033ae315` (6,962 files). This folder had 8,867 files when measured on 2026-12-26 (8,990 now after later additions), so the hash can't be checked against it.
- Left out: desktop, `apps/mobile-nitro`, web Settings pages other than Providers, marketing, docs site, relay, evals, vendored references, editor settings and private notes.
- This is its own pnpm workspace with its own lockfile. The root pnpm, turbo and Biome setup does not include it.

Tools: Node 26.15.1 and pnpm 12.26.0.
