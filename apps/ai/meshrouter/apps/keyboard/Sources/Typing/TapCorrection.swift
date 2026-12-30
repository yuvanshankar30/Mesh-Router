import Foundation

nonisolated extension WordEngine {
    func correct(_ keys: [TypedKey], typed: String, before: String) -> TapCorrection {
        let unchanged = TapCorrection(guesses: [], replacement: nil)
        guard (1...48).contains(typed.utf8.count) else { return unchanged }
        let original = Self.key(typed)
        guard (1...25).contains(original.count) else { return unchanged }
        let lower = Self.normalized(typed)
        let snapshot = vocabulary
        let kept = snapshot.saturated || snapshot.personal[lower] != nil || (snapshot.history[lower]?.count ?? 0) >= 2
        let layout = snapshot.keys
        let context = context(before)
        let touches = keys.filter { $0.letter.isLetter }
        let aligned = layout.ready && touches.count == original.count && touches.indices.allSatisfy {
            touches[$0].letter.asciiValue.map { $0 | 32 } == original[$0]
        }
        var best = Candidates()
        var exact = false
        var apostrophe = false

        func score(_ word: String, _ weight: Int, cost: Double) {
            let normalized = word.lowercased()
            var value = Double(weight) - cost
            if cost == 0 {
                if normalized == lower {
                    exact = true
                    value += 250
                } else if normalized.contains("'") && !lower.contains("'") {
                    apostrophe = true
                    value += 130
                } else { return }
            }
            if context.contains(word) { value += 50 }
            best.add(word, value)
        }

        lexicon.read { view in
            func lookup(_ key: [UInt8], _ cost: Double) {
                var i = view.boundary(key)
                while view.matches(i, key) {
                    let weight = view.weight(i)
                    if Double(weight + 50) - cost > best.cutoff { score(view.word(i), weight, cost: cost) }
                    i += 1
                }
            }

            lookup(original, 0)
            snapshot.each { entry in
                if entry.bytes == original { score(entry.word, entry.weight, cost: 0) }
            }
            if original.count < 2 || lower.contains("'") { return }
            var edit = original
            for i in original.indices {
                let byte = original[i]
                edit.remove(at: i)
                lookup(edit, i > 0 && original[i - 1] == byte ? 5 : 34)
                edit.insert(byte, at: i)

                if i + 1 < original.count && byte != original[i + 1] {
                    edit.swapAt(i, i + 1)
                    lookup(edit, 6)
                    edit.swapAt(i, i + 1)
                }

                for c in UInt8(97)...122 where c != byte {
                    var cost = 42.0
                    if aligned {
                        let target = layout.centers[Int(c) - 97]
                        let point = touches[i].point
                        let distance = hypot(point.x - target.x, point.y - target.y) / layout.pitch
                        if !distance.isFinite || distance > 1.85 { continue }
                        cost = max(1, 86 * (distance * distance - 0.26))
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
                    lookup(edit, repeated ? 10 : 29)
                }
                edit.remove(at: i)
            }

            if original.count >= 5 {
                for cut in 1..<original.count {
                    let a = Array(original[..<cut]), b = Array(original[cut...])
                    let x = view.boundary(a), y = view.boundary(b)
                    if view.matches(x, a), view.matches(y, b), min(view.weight(x), view.weight(y)) >= 100 {
                        let first = view.word(x), second = view.word(y)
                        let pair = lexicon.contexts[first.lowercased()]?.contains(second) == true
                        let value = Double(view.weight(x) + view.weight(y)) / 2 - (pair ? 8 : 75)
                        best.add(first + " " + second, value)
                    }
                }
            }
        }

        let guesses = best.cased(typed)
        guard let first = guesses.first, !kept, !exact, lower != "hell",
              first.word != typed, first.score >= 100,
              original.count > 1 || lower == "i" else {
            return TapCorrection(guesses: guesses, replacement: nil)
        }
        let mixedCase = typed.dropFirst().contains(where: \.isUppercase) && typed != typed.uppercased()
        let replace = !mixedCase && (apostrophe || !lower.contains("'"))
        return TapCorrection(guesses: guesses, replacement: replace ? first.word : nil)
    }
}
