import Foundation

nonisolated extension WordEngine {
    func correct(_ keys: [TypedKey], typed: String, before: String) -> TapCorrection {
        let unchanged = TapCorrection(guesses: [], replacement: nil)
        guard (1...48).contains(typed.utf8.count) else { return unchanged }
        let original = Self.key(typed)
        guard (1...25).contains(original.count) else { return unchanged }
        let lower = Self.normalized(typed)
        guard !lexicon.excluded(lower) else { return unchanged }
        let snapshot = vocabulary
        let isPersonal = snapshot.personal[lower] != nil
        let kept = snapshot.saturated || lexicon.keep.contains(lower)
            || (snapshot.history[lower]?.count ?? 0) >= (lower == "i" ? 1 : 2)
        let layout = snapshot.keys
        let context = context(before)
        let touches = keys.filter { $0.letter.isLetter }
        let aligned = layout.ready && touches.count == original.count && touches.indices.allSatisfy {
            touches[$0].letter.asciiValue.map { $0 | 32 } == original[$0]
        }
        var best = Candidates()
        // Spellings of other regions are not offered, but may be what was meant.
        var elsewhere = Candidates()
        var exact = false
        let isSmall = typed == typed.lowercased()
        // The same letters, listed only with a capital: "monday", "i'm".
        var needsCapital = false
        // A name never takes the place of a word in small letters.
        var names = Set<String>()
        let fix = lexicon.fix(lower)
        if let fix { best.add(fix, 400) }

        func score(_ word: String, _ weight: Int, cost: Double, isSmallToo: Bool = false, isElsewhere: Bool = false) {
            let normalized = word.lowercased()
            // Frequency breaks ties. A clear touch or transposition should
            // still beat a much more frequent but less plausible edit.
            var value = (weight >= 100 ? 160 + 0.36 * Double(weight - 160) : Double(weight)) - cost
            if cost > 0 && weight < 135 { value -= 22 }
            if cost > 0 && normalized.contains("'") { value -= 12 }
            if cost == 0 {
                if normalized == lower {
                    needsCapital = isSmall && !isSmallToo && Self.hasOwnCapital(word)
                    exact = typed != "i" && !needsCapital
                    value += 250
                } else if normalized.contains("'") && !lower.contains("'") {
                    value += 130
                } else { return }
            }
            if context.contains(word) { value += 50 }
            if cost > 0 && isElsewhere { elsewhere.add(word, value) } else { best.add(word, value) }
        }

        lexicon.read { view in
            func lookup(_ key: [UInt8], _ cost: Double) {
                var i = view.boundary(key)
                while view.matches(i, key) {
                    if cost == 0 || !view.isAsIs(i) {
                        let word = view.word(i)
                        if cost > 0, view.isName(i) { names.insert(word) }
                        score(word, view.weight(i), cost: cost, isSmallToo: view.isSmallToo(i) || view.isName(i),
                              isElsewhere: view.isElsewhere(i, region))
                    }
                    i += 1
                }
            }

            lookup(original, 0)
            snapshot.each { entry in
                if entry.bytes == original {
                    if entry.lower != lower && !entry.lower.contains("'") {
                        // Keep a contact's accents in suggestions, even if the plain spelling exists.
                        best.add(entry.word, 520)
                    } else {
                        score(entry.word, entry.weight, cost: 0)
                    }
                } else if entry.count != 1 && original.count >= 3 && Self.oneEdit(original, entry.bytes) {
                    score(entry.word, entry.weight, cost: 30)
                }
            }
            if original.count < 2 || lower.contains("'") { return }
            var edit = original
            for i in original.indices {
                let byte = original[i]
                edit.remove(at: i)
                let repeated = i > 0 && original[i - 1] == byte
                var extraCost = original.count <= 3 ? 68.0 : 46.0
                // A brush against an adjacent key often precedes the intended tap.
                if aligned && i + 1 < original.count {
                    let gap = hypot(touches[i].point.x - touches[i + 1].point.x,
                                    touches[i].point.y - touches[i + 1].point.y)
                    if gap < 1.48 * layout.pitch { extraCost -= 18 }
                }
                lookup(edit, repeated ? 9 : extraCost)
                edit.insert(byte, at: i)

                if i + 1 < original.count && byte != original[i + 1] {
                    edit.swapAt(i, i + 1)
                    lookup(edit, 3)
                    edit.swapAt(i, i + 1)
                }

                for c in UInt8(97)...122 where c != byte {
                    var cost = 42.0
                    if aligned {
                        let target = layout.centers[Int(c) - 97]
                        let point = touches[i].point
                        let distance = hypot(point.x - target.x, point.y - target.y) / layout.pitch
                        if !distance.isFinite || distance > 1.85 { continue }
                        let hit = layout.centers[Int(byte) - 97]
                        let gap = hypot(target.x - hit.x, target.y - hit.y) / layout.pitch
                        let drift = hypot(point.x - hit.x, point.y - hit.y) / layout.pitch
                        // Require stronger language evidence for centered hits.
                        let offset = (distance - drift) / max(0.1, gap)
                        cost = max(1, 9 + 50 * (offset - 0.25)) + (drift < 0.2 ? 9 : 0)
                    }
                    edit[i] = c
                    lookup(edit, cost)
                }
                edit[i] = byte
            }

            for i in 0...original.count {
                edit.insert(97, at: i)
                for c in UInt8(97)...122 {
                    edit[i] = c
                    let repeated = i < original.count && original[i] == c
                    lookup(edit, repeated ? 12 : 21)
                }
                edit.remove(at: i)
            }

            if original.count >= 5 {
                for cut in 1..<original.count {
                    let a = Array(original[..<cut]), b = Array(original[cut...])
                    let x = view.boundary(a), y = view.boundary(b)
                    if view.matches(x, a), view.matches(y, b), !view.isAsIs(x), !view.isAsIs(y),
                       !view.isElsewhere(x, region), !view.isElsewhere(y, region), min(view.weight(x), view.weight(y)) >= 100 {
                        let first = view.word(x), second = view.word(y)
                        let pair = lexicon.followers(first.lowercased()).contains(second)
                        let value = Double(view.weight(x) + view.weight(y)) / 2 - (pair ? 15 : 105)
                        best.add(first + " " + second, value)
                    }
                }
            }
        }

        let guesses = best.cased(typed)
        guard let first = guesses.first, !kept, !exact, !isPersonal || needsCapital,
              first.word != typed, first.score >= 100,
              original.count > 1 || lower == "i" else {
            return TapCorrection(guesses: guesses, replacement: nil)
        }
        let suggest = TapCorrection(guesses: guesses, replacement: nil)
        let caps = typed.count > 1 && typed == typed.uppercased()
        let mixedCase = !caps && typed.dropFirst().contains(where: \.isUppercase)
        // Only the explicit misspelling table can split a compound or rewrite a long
        // all-caps word. Short acronyms and mixed-case identifiers stay as typed.
        let explicitFix = fix != nil && best.items.first?.word == fix
        guard !mixedCase, !lower.contains("'") || needsCapital,
              !first.word.contains(" ") || explicitFix,
              !isSmall || !names.contains(first.word) else { return suggest }
        let spelling = Self.key(first.word)
        if caps && (original.count <= 3 || (spelling != original && !explicitFix)) { return suggest }
        let familiarTypo = explicitFix || lower == "teh" || lower == "adn"
        // "5 cm", "20 pcs": after a number a short one is a unit.
        if (2...3).contains(original.count), before.last(where: { $0 != " " })?.isNumber == true,
           !familiarTypo, !first.word.contains("'") { return suggest }
        if spelling != original {
            let personal = snapshot.personal[Self.normalized(first.word)] != nil
            // A capital after another word is much more likely to be a name than a typo.
            if !caps && typed.first?.isUppercase == true {
                guard Self.sentenceStart(before), familiarTypo || personal || first.score >= 175 else {
                    return suggest
                }
            }
            guard aligned || familiarTypo || personal else { return suggest }
            // The center of the next key is still a possible slip. If several edits
            // explain the taps equally well, let the person choose from the bar.
            let close = guesses.count > 1 && first.score - guesses[1].score < 10
            // Another region's word stops it only when it fits clearly better, and is not just that region's
            // spelling, a letter apart: "traveling" must not stop "travelling".
            let better = elsewhere.items.first.map {
                $0.score - first.score >= 10 && !Self.oneEdit(Self.key($0.word), spelling)
            } ?? false
            if !familiarTypo && !personal && (close || better) {
                return suggest
            }
            // An English spelling variant is not a mistap.
            if lower.hasSuffix("iser") && first.word.lowercased().hasSuffix("izer") { return suggest }
        }
        return TapCorrection(guesses: guesses, replacement: first.word)
    }

    /// "Monday", "iPhone", "I'm". Not "API": a lower-case one may be meant.
    private static func hasOwnCapital(_ word: String) -> Bool {
        word.hasPrefix("I'") || word.count > 2 && word != word.lowercased() && word != word.uppercased()
    }

    // The small personal vocabulary has no mapped prefix index.
    private static func oneEdit(_ a: [UInt8], _ b: [UInt8]) -> Bool {
        if abs(a.count - b.count) > 1 { return false }
        let n = min(a.count, b.count)
        var i = 0
        while i < n && a[i] == b[i] { i += 1 }
        if i == n { return true }
        if a.count == b.count {
            let swapped = i + 1 < n && a[i] == b[i + 1] && a[i + 1] == b[i]
            let from = i + (swapped ? 2 : 1)
            return a[from...].elementsEqual(b[from...])
        }
        return a[(i + a.count - n)...].elementsEqual(b[(i + b.count - n)...])
    }
}
