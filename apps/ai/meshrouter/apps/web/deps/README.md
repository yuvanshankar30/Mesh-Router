The Words tarball is built from a fork of [pierrecomputer/pierre](https://github.com/pierrecomputer/pierre). The tarball's `fork.json` records the source commit and the upstream base. The fork adds opt-in options, all off by default so default output stays byte-identical to upstream:

- `singleTilde: false`: only `~~` strikes.
- `windowsPaths`: backslashes in Windows drive paths stay.
- `codeMeta`: code fence info after the language becomes `data-meta`.
- `sourcePositions`: `data-sourcepos` byte ranges on list items, links, images, code blocks, math and directives.
- `directives`: the named remark-directive text and leaf directives.
- `escapeHtml`: raw HTML renders as escaped text.
- `leadingWhitespace`: spaces typed at the start of paragraph lines show, in `data-leading-whitespace` spans.
- `texDelimiters`: with `math`, `\(…\)` and `\[…\]` are math.
- `autolinkBoundaries`: end ASCII bare URLs before CJK/Arabic punctuation and keep trailing `_`/`~` when not closing emphasis.

To replace it, commit the parser change on a fork of pierrecomputer/pierre, run `moon run words:build`, then `npm pack` in `packages/words`. Name the archive with the version and the first eight characters of the commit, update the path in `apps/web/package.json`, and run `vp i`.

Change it with a new tarball, never with a pnpm patch: the next tarball would drop the patch without a trace.
