# Offline English typing

## Wire the keyboard

Include `Sources/Typing/*.swift` in the keyboard extension and in the Swift checks that compile callers.
Copy `Resources/Typing/English.bin` into the extension's bundle resources as `English.bin`, uncompressed.
Keep one engine for the keyboard's lifetime.

```swift
func loadWords() throws -> WordEngine {
    guard let url = Bundle.main.url(forResource: "English", withExtension: "bin") else {
        throw CocoaError(.fileNoSuchFile)
    }
    return try WordEngine(data: Data(contentsOf: url, options: .mappedIfSafe))
}
```

- If loading fails, keep ordinary key entry available. The engine retains the mapped data. It validates byte ranges before queries and decodes individual results on demand.
- Call `setKeys` after each layout change with all 26 letter frames. Use the same point coordinates for touches. Pass monotonic seconds for swipe samples. Supply the actual hit letter and point for each tap. A missing tap history still allows spelling edits.
- Pass the document text preceding the current word as `before`. Use `complete` while typing and `next` after a boundary. Run `swipe` on lift. Scores rank at most five guesses per query. The caller handles sentence capitalization and swipe shift state.
- On space use `correct(...).replacement` only if non-nil and the text still matches. Keep the original for undo. Call `learn` on an explicit keep or undo. Two keeps protect a spelling across saves. `forget` removes a personal or learned entry. `addPersonal` imports up to 1,024 words without including them in the saved history.
- Keep `learned` private on device and call `restore(learned:)` after loading. It contains readable words and counts. Do not learn from secure fields, log text or send history to a server. History holds up to 4,096 spellings. If all are protected and another is kept, automatic replacement stops to avoid forgetting a choice.
- Engine calls are nonisolated and thread safe. Use a background queue for decoding, especially swipes. Discard stale results after edits or layout changes.

## Data and credit

The included file uses macOS `/usr/share/dict/words` (Web2, Webster's Second International, American English).
The [FreeBSD dictionary notice](https://cgit.freebsd.org/src/tree/share/dict/README) and local
`/usr/share/dict/README` report that the 1934 copyright lapsed according to the supplier.
This is the public-domain fallback. The notice supplies no separate modern license grant.
The original common-word rankings, contextual choices and exclusion list are part of this MIT project.
There are 90,000 entries and 92 contexts including the default. Frequency weights are estimates.
The longer tail uses letter-triple likelihood from the common list and includes uncommon and dated words.
The swipe and edit indexes use English letters and omit apostrophes. Display spelling retains case and apostrophes.

To rebuild the included file on macOS, run from `apps/ai/meshrouter/apps/keyboard`.

```sh
python3 scripts/typing/build.py
Tests/typing/typing-test.sh
```

For an optional corpus-weighted build, run the commands below from the same folder. This replaces the binary.
Check the download, run the benchmark again and ship the following credit with that build.
The checked-in binary contains no gwordlist data.

> English frequency data adapted from [gwordlist](https://github.com/hackerb9/gwordlist)
> by hackerb9, derived from [Google Books Ngram](https://books.google.com/ngrams/).
> [CC BY 3.0 Unported](https://creativecommons.org/licenses/by/3.0/).
> MeshRouter filtered spellings, rescaled counts, combined them with original rankings and added lookup indexes.

The [source notice](https://github.com/hackerb9/gwordlist#what-can-this-be-used-for)
distinguishes the data license from the source programs. Only the table is used.
See the [license terms](https://creativecommons.org/licenses/by/3.0/legalcode.en).

```sh
freq=$(mktemp)
curl -fL https://github.com/hackerb9/gwordlist/raw/refs/heads/master/frequency-alpha-alldicts.txt -o "$freq" &&
  python3 scripts/typing/build.py "$freq" &&
  Tests/typing/typing-test.sh
rm -f "$freq"
```

## Checks and limits

`Tests/typing/typing-test.sh` emits Swift 6 SIL for iOS 18 and runs optimized Mac tests with the same actor isolation.
The fixed vocabulary has 500 common words and 100 longer words. It overlaps the common rankings.
Two seeds test jittered, rounded paths on a 390-point layout. Normal target noise is 7 points per axis with a
3-point shared offset and 1.2-point sample noise. A separate run uses 11-point target noise.
Each normal run includes 150 neighbor hits, 150 omissions, 150 extra taps and 150 adjacent swaps.
Tap accuracy counts the actual replacement on space. Pass `--debug` to see individual misses.

Timing is elapsed time in milliseconds. The ten-letter case averages 100 calls on a 60-sample path.
Memory is the change in the Mac process's Mach physical footprint, including tests and allocator overhead.
It does not measure peak dirty pages on an iPhone. Check that separately in the extension with real touches,
rotation, rapid edits, a full vocabulary, undo and relaunch. Synthetic accuracy does not predict accuracy on personal text.
