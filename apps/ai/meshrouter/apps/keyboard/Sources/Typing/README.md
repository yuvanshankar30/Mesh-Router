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
- Call `setKeys` after each layout change with all 26 letter frames. Use the same point coordinates for touches. Pass monotonic seconds for swipe samples. Supply the actual hit letter and point for each tap. Without matching touches, only familiar mistakes, personal suggestions and punctuation or case changes can trigger a replacement.
- Pass the document text preceding the current word as `before`. Use `complete` while typing and `next` after a boundary. Run `swipe` on lift. Scores rank at most five guesses per query. The caller handles sentence capitalization and swipe shift state.
- On space use `correct(...).replacement` only if non-nil and the text still matches. Keep the original for undo. Call `learn` on an explicit keep or undo. Two keeps protect a spelling across saves. One undo protects lowercase `i`. `forget` removes a personal or learned entry. `addPersonal` imports up to 1,024 words without including them in the saved history.
- Keep `learned` private on device and call `restore(learned:)` after loading. It contains readable words and counts. Do not learn from secure fields, log text or send history to a server. History holds up to 4,096 spellings. If all are protected and another is kept, automatic replacement stops to avoid forgetting a choice.
- Engine calls are nonisolated and thread safe. Use a background queue for decoding, especially swipes. Discard stale results after edits or layout changes.

## Rebuild and credit

The included file is a **modified version of SCOWL**, from the English, American, British, Canadian and Australian
word tiers 10, 20, 35, 40, 50, 55, 60 and 70 of
[wordlist-english 1.2.1](https://www.npmjs.com/package/wordlist-english/v/1.2.1).
Credit to Kevin Atkinson and the SCOWL contributors, including Alan Beale for 12Dicts and the Supplement.
The original distribution's `Copyright` file documents public-domain contributions including MWords and the
UK English Wordlist With Frequency Classification. This build uses unaccented ASCII spellings, without
the level 80 or 95 lists. The package cites UKACD for tier 80 and accent information.
The SCOWL, WordNet, UKACD, VarCon and Ispell notices below travel inside the binary.
Preserve them in distributed copies and supporting documentation. Display the UKACD notice
prominently with the app's third-party credits.

From the keyboard folder, point the builder at the extracted npm package folder containing `Copyright`,
`package.json` and the JSON lists. No npm installation is required.

```sh
python3 scripts/typing/build.py /path/to/package
Tests/typing/typing-test.sh
```

The builder combines the tiers with hand-ranked phone English, a modern supplement, and one- and
two-word contexts. Weights estimate usefulness in messages. They are not measured corpus counts.
A spelling that only some regions use (`colour`, `apologize`) carries their flags. It is never corrected on any phone,
but only a phone set to one of its regions offers it. `EnglishRegion` picks the region from the phone's language.
A word of the hand-ranked phone English is American too, whatever the tiers say (`cancelled`, `theatre`).
`asis.txt` lists short tokens (`env`, `tmux`, `etc`, `cm`, `thurs`) that are never changed and never offered for another word.
`fixes.txt` lists common misspellings with the words they stand for, also where that is two words (`alot`).
A name whose small form is an everyday word (`Will`, `Mark`) is not in the list, and an everyday word is never
replaced by a name.
Filtering removes unsupported spellings. An explicit keep can teach ordinary profanity.
The never-offer list also applies to personal names and restored history. The keep list protects
borrowed words and technical terms from correction without adding them to the suggestion rankings.
The file stores letter sequences without apostrophes, original case, apostrophe positions, lookup indexes
and a sorted context table. Longer contexts take priority. A sentence boundary uses the start row.

## Tests

The first 500 words were sampled from separately written phone scenarios. Another 100 longer words,
150 inflected forms, 100 modern terms and 200 less frequent spellings complete the fixed set.
The original examples overlap the hand rankings. The builder never reads the tests.
A separate group of 100 words must stay outside the hand lists. Some are absent from SCOWL too.
Another 128 inputs check names, acronyms, borrowed words and code with and without tap positions.
They include intentionally protected spellings and measure regressions, not unseen vocabulary.
A second set of 128 words was frozen before merging the code list. All but `readme` remain
outside the dictionary and hand lists. It measures unfamiliar text at sentence start and in the middle of a sentence.
Everyday messages measure unwanted edits, successful repairs and wrong replacements separately.
Two seeds produce target jitter of 7 points per axis, a shared 3-point bias and 1.2-point sample noise
on a 390-point layout. A stress run uses 11-point target jitter. Mistakes rotate between neighboring
hits, omissions, extra taps and swaps. Neighbor hits land 51–100% of the distance to the
other key’s center. The original 51–79% range also runs for both seeds. Ambiguous edits
stay in the suggestion bar. The first suggestion must be correct for at least 83% of each
ranked group and 85% combined. The tests report the same targets for automatic replacements
and enforce separate minimum fixes and maximum wrong replacements for each group and seed
at both ranges. Only an actual space replacement counts as fixed. Run
`Tests/typing/typing-test.sh --strict-taps` to require the original 83% and 85% automatic
replacement targets as well. Four separate bands repeat
the same 500 cases from border to center. Rare words are tested for unwanted changes only. Use `--debug` for misses.

The test emits Swift 6 SIL for iOS 18 and runs optimized Mac checks. Timings are elapsed milliseconds.
The ten-letter test averages 100 calls on a 60-point stroke. Mac physical footprint deltas include the
test process and allocator overhead. Verify peak dirty memory separately on an iPhone with rapid edits,
rotation, undo, relaunch and a full history.

## Notices from Copyright

```text
Copyright 2000-2016 by Kevin Atkinson

  Permission to use, copy, modify, distribute and sell these word
  lists, the associated scripts, the output created from the scripts,
  and its documentation for any purpose is hereby granted without fee,
  provided that the above copyright notice appears in all copies and
  that both that copyright notice and this permission notice appear in
  supporting documentation. Kevin Atkinson makes no representations
  about the suitability of this array for any purpose. It is provided
  "as is" without express or implied warranty.

The WordNet database, which was used in the creation of the
Inflections database, is under the following copyright:

  This software and database is being provided to you, the LICENSEE,
  by Princeton University under the following license.  By obtaining,
  using and/or copying this software and database, you agree that you
  have read, understood, and will comply with these terms and
  conditions.:

  Permission to use, copy, modify and distribute this software and
  database and its documentation for any purpose and without fee or
  royalty is hereby granted, provided that you agree to comply with
  the following copyright notice and statements, including the
  disclaimer, and that the same appear on ALL copies of the software,
  database and documentation, including modifications that you make
  for internal use or for distribution.

  WordNet 1.6 Copyright 1997 by Princeton University.  All rights
  reserved.

  THIS SOFTWARE AND DATABASE IS PROVIDED "AS IS" AND PRINCETON
  UNIVERSITY MAKES NO REPRESENTATIONS OR WARRANTIES, EXPRESS OR
  IMPLIED.  BY WAY OF EXAMPLE, BUT NOT LIMITATION, PRINCETON
  UNIVERSITY MAKES NO REPRESENTATIONS OR WARRANTIES OF MERCHANT-
  ABILITY OR FITNESS FOR ANY PARTICULAR PURPOSE OR THAT THE USE OF THE
  LICENSED SOFTWARE, DATABASE OR DOCUMENTATION WILL NOT INFRINGE ANY
  THIRD PARTY PATENTS, COPYRIGHTS, TRADEMARKS OR OTHER RIGHTS.

  The name of Princeton University or Princeton may not be used in
  advertising or publicity pertaining to distribution of the software
  and/or database.  Title to copyright in this software, database and
  any associated documentation shall at all times remain with
  Princeton University and LICENSEE agrees to preserve same.

UK Advanced Cryptics Dictionary (UKACD)

  Copyright (c) J Ross Beresford 1993-1999. All Rights Reserved.

  The following restriction is placed on the use of this publication:
  if The UK Advanced Cryptics Dictionary is used in a software package
  or redistributed in any form, the copyright notice must be
  prominently displayed and the text of this document must be included
  verbatim.

  There are no other restrictions: I would like to see the list
  distributed as widely as possible.

The VarCon package was used to create the American, British, Canadian,
and Australian word list.  It is under the following copyright:

  Copyright 2000-2016 by Kevin Atkinson

  Permission to use, copy, modify, distribute and sell this array, the
  associated software, and its documentation for any purpose is hereby
  granted without fee, provided that the above copyright notice appears
  in all copies and that both that copyright notice and this permission
  notice appear in supporting documentation. Kevin Atkinson makes no
  representations about the suitability of this array for any
  purpose. It is provided "as is" without express or implied warranty.

  Copyright 2016 by Benjamin Titze

  Permission to use, copy, modify, distribute and sell this array, the
  associated software, and its documentation for any purpose is hereby
  granted without fee, provided that the above copyright notice appears
  in all copies and that both that copyright notice and this permission
  notice appear in supporting documentation. Benjamin Titze makes no
  representations about the suitability of this array for any
  purpose. It is provided "as is" without express or implied warranty.

  Since the original words lists come from the Ispell distribution:

  Copyright 1993, Geoff Kuenning, Granada Hills, CA
  All rights reserved.

  Redistribution and use in source and binary forms, with or without
  modification, are permitted provided that the following conditions
  are met:

  1. Redistributions of source code must retain the above copyright
     notice, this list of conditions and the following disclaimer.
  2. Redistributions in binary form must reproduce the above copyright
     notice, this list of conditions and the following disclaimer in the
     documentation and/or other materials provided with the distribution.
  3. All modifications to the source code must be clearly marked as
     such.  Binary redistributions based on modified source code
     must be clearly marked as modified versions in the documentation
     and/or other materials provided with the distribution.
  (clause 4 removed with permission from Geoff Kuenning)
  5. The name of Geoff Kuenning may not be used to endorse or promote
     products derived from this software without specific prior
     written permission.

  THIS SOFTWARE IS PROVIDED BY GEOFF KUENNING AND CONTRIBUTORS ``AS IS'' AND
  ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
  IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE
  ARE DISCLAIMED.  IN NO EVENT SHALL GEOFF KUENNING OR CONTRIBUTORS BE LIABLE
  FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
  DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS
  OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION)
  HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT
  LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY
  OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF
  SUCH DAMAGE.
```
