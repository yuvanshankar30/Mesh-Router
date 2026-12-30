# Where this code came from

MeshRouter is an unofficial fork of https://github.com/pingdotgg/t3code (MIT, see `LICENSE`).
It is not made, endorsed or supported by that team.

- Source: a local fork, branch `mesh-deck/accounts`, commit `06b604ad10738f1581565692f61d2d8981fd40a9`, plus its uncommitted edits on 2026-12-26.
- Closest original commit: `cc5d6e613c2d91f64993571bc1a32c112c942278` (2026-12-25). Found by comparing files, see [Bring in updates from the original project](../../../docs/guides/update-from-upstream.md). Change this line after every update.
- SHA-256 of the sorted list of file hashes: `916492d6354c3bd1cbaed12b7b815ac0ac0237120722e450100509d3033ae315` (6,962 files). This folder had 8,867 files when measured on 2026-12-26 (8,990 now after later additions), so the hash can't be checked against it.
- Left out: desktop, `apps/mobile-nitro`, web Settings pages other than Providers, marketing, docs site, relay, evals, vendored references, editor settings and private notes.
- This is its own pnpm workspace with its own lockfile. The root pnpm, turbo and Biome setup does not include it.

Tools: Node 26.15.1 and pnpm 12.26.0.
