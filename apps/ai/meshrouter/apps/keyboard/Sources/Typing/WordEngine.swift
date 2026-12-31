import Foundation
import CoreGraphics

nonisolated struct KeyFrame: Sendable {
    let letter: Character
    let frame: CGRect
}

nonisolated struct TouchPoint: Sendable {
    let x: CGFloat
    let y: CGFloat
    let time: TimeInterval
}

nonisolated struct TypedKey: Sendable {
    let letter: Character
    let point: CGPoint
}

nonisolated struct WordGuess: Sendable, Equatable {
    let word: String
    let score: Double
}

nonisolated struct TapCorrection: Sendable, Equatable {
    let guesses: [WordGuess]
    let replacement: String?
}

nonisolated struct KeyLayout: Sendable {
    var centers = [CGPoint](repeating: .zero, count: 26)
    var pitch = 1.0
    var ready = false

    init(_ keys: [KeyFrame] = []) {
        var seen = Set<Int>()
        for key in keys {
            guard let byte = key.letter.asciiValue, (97...122).contains(byte | 32),
                  key.frame.midX.isFinite, key.frame.midY.isFinite else { continue }
            let index = Int(byte | 32) - 97
            centers[index] = CGPoint(x: key.frame.midX, y: key.frame.midY)
            seen.insert(index)
        }
        guard seen.count == 26 else { return }
        let span = centers.map(\.x)
        pitch = (span.max()! - span.min()!) / 9
        ready = pitch.isFinite && pitch > 0
    }
}

nonisolated struct Candidates {
    var items = [WordGuess]()
    var cutoff: Double { items.count < 5 ? -.infinity : items[4].score }

    mutating func add(_ word: String, _ score: Double) {
        guard score > cutoff else { return }
        if let i = items.firstIndex(where: { $0.word.lowercased() == word.lowercased() }) {
            guard score > items[i].score else { return }
            items.remove(at: i)
        }
        let i = items.firstIndex(where: { $0.score < score }) ?? items.count
        items.insert(WordGuess(word: word, score: score), at: i)
        if items.count > 5 { items.removeLast() }
    }

    func cased(_ typed: String) -> [WordGuess] {
        guard typed.first?.isUppercase == true else { return items }
        let caps = typed.count > 1 && typed == typed.uppercased()
        return items.map { guess in
            let word: String
            if caps { word = guess.word.uppercased() }
            else if guess.word.contains(where: \.isUppercase) { word = guess.word }
            else { word = guess.word.prefix(1).uppercased() + guess.word.dropFirst() }
            return WordGuess(word: word, score: guess.score)
        }
    }
}

nonisolated struct UserWord: Sendable {
    let word: String
    let lower: String
    let bytes: [UInt8]
    let count: Int
    // Names from Contacts stand behind the common words, of which the least has 170.
    var weight: Int { count == 0 ? 165 : count == 1 ? 160 : min(255, 215 + count * 4) }

    init?(_ word: String, count: Int) {
        guard (1...48).contains(word.utf8.count),
              word.allSatisfy({ $0.isLetter || $0 == "'" || $0 == "’" }) else { return nil }
        self.word = word
        self.lower = WordEngine.normalized(word)
        self.count = count
        self.bytes = WordEngine.key(word.folding(options: .diacriticInsensitive, locale: nil))
    }
}

nonisolated struct Vocabulary: Sendable {
    var keys = KeyLayout()
    var personal = [String: UserWord]()
    var history = [String: UserWord]()
    var singletons = [String]() // Normalized keys, oldest first.
    var saturated = false

    func each(_ body: (UserWord) -> Void) {
        for entry in personal.values { body(entry) }
        for entry in history.values { body(entry) }
    }
}

// All writes under lock. Each query takes a single copy-on-write snapshot
// before touching mapped data, so a swipe never blocks a layout change.
nonisolated final class WordEngine: @unchecked Sendable {
    let lexicon: Lexicon
    let region: EnglishRegion
    private let lock = NSLock()
    private var state = Vocabulary()
    var vocabulary: Vocabulary { lock.withLock { state } }

    init(data: Data, region: EnglishRegion = .american) throws {
        lexicon = try Lexicon(data: data)
        self.region = region
    }

    func setKeys(_ keys: [KeyFrame]) {
        let layout = KeyLayout(keys)
        lock.withLock { state.keys = layout }
    }

    static func normalized(_ text: String) -> String {
        text.lowercased().replacingOccurrences(of: "’", with: "'")
    }

    static func key(_ word: String) -> [UInt8] {
        let bytes = normalized(word).utf8.filter { $0 != 39 }
        return bytes.allSatisfy { (97...122).contains($0) } ? bytes : []
    }

    private func allowed(_ entry: UserWord, learned: Bool) -> Bool {
        let letters = String(decoding: entry.bytes, as: UTF8.self)
        return learned ? !lexicon.neverOffer(letters) : !lexicon.excluded(letters)
    }

    func addPersonal(_ words: [String]) {
        lock.withLock {
            for name in words {
                for part in name.split(whereSeparator: { $0.isWhitespace || "-‐‑".contains($0) }) {
                    guard state.personal.count < 1024 else { return }
                    let spelling = part.last == "." ? part.dropLast() : part
                    // Keep the spelling of everyday words shared by names, such as Bill.
                    if let entry = UserWord(self.spelling(String(spelling)), count: 0), allowed(entry, learned: false) {
                        state.personal[entry.lower] = entry
                    }
                }
            }
        }
    }

    // Do not learn sentence capitalization as part of an ordinary word.
    private func spelling(_ word: String) -> String {
        guard word.first?.isUppercase == true, !word.dropFirst().contains(where: \.isUppercase) else {
            return word
        }
        let key = Self.key(word)
        let lower = Self.normalized(word)
        return lexicon.read { view in
            var i = view.boundary(key)
            while view.matches(i, key) {
                if view.word(i) == lower { return lower }
                i += 1
            }
            return word
        }
    }

    func learn(_ word: String) {
        guard word.utf8.count <= 48 else { return }
        let key = Self.normalized(word)
        lock.withLock {
            let count = min(10, (state.history[key]?.count ?? 0) + 1)
            guard let entry = UserWord(spelling(word), count: count), allowed(entry, learned: true) else { return }
            if count == 1 && state.history.count == 4096 {
                if !state.singletons.isEmpty {
                    let old = state.singletons.removeFirst()
                    state.history.removeValue(forKey: old)
                } else {
                    // Never silently start replacing kept spellings after eviction.
                    state.saturated = true
                    return
                }
            }
            if count == 1 { state.singletons.append(key) }
            if count == 2 { state.singletons.removeAll { $0 == key } }
            state.history[key] = entry
        }
    }

    func forget(_ word: String) {
        let key = Self.normalized(word)
        lock.withLock {
            if state.history.removeValue(forKey: key) != nil {
                state.singletons.removeAll { $0 == key }
                state.saturated = false
            }
            state.personal.removeValue(forKey: key)
        }
    }

    private nonisolated struct Saved: Encodable {
        let words: [String: Int]
        let saturated: Bool
        // Old saves mixed one-time entries into words, with no ordering.
        let singletons: [String]?
    }

    var learned: Data {
        let snapshot = vocabulary
        var words = [String: Int]()
        for entry in snapshot.history.values where entry.count > 1 { words[entry.word] = entry.count }
        let saved = Saved(words: words, saturated: snapshot.saturated,
                          singletons: snapshot.singletons.compactMap { snapshot.history[$0]?.word })
        return (try? JSONEncoder().encode(saved)) ?? Data()
    }

    // Decode values independently so one damaged count or spelling cannot erase an undo.
    private nonisolated struct Item<T: Decodable>: Decodable {
        let value: T?
        init(from decoder: Decoder) throws {
            value = try? decoder.singleValueContainer().decode(T.self)
        }
    }

    private nonisolated struct Restored: Decodable {
        let words: [String: Item<Int>]
        let saturated: Bool
        let singletons: [Item<String>]?
    }

    func restore(learned: Data) {
        guard learned.count <= 300_000,
              let saved = try? JSONDecoder().decode(Restored.self, from: learned),
              saved.words.count + (saved.singletons?.count ?? 0) <= 4096 else { return }
        var history = [String: UserWord]()
        var singletons = [String]()
        func restoreWord(_ word: String, count: Int) {
            guard (1...10).contains(count), word.utf8.count <= 48,
                  let entry = UserWord(spelling(word), count: count),
                  allowed(entry, learned: true), history[entry.lower] == nil else { return }
            history[entry.lower] = entry
            if count == 1 { singletons.append(entry.lower) }
        }
        for (word, count) in saved.words {
            if let value = count.value { restoreWord(word, count: value) }
        }
        for word in saved.singletons ?? [] {
            if let value = word.value { restoreWord(value, count: 1) }
        }
        lock.withLock {
            state.history = history
            state.singletons = singletons
            state.saturated = saved.saturated && history.count == 4096 && singletons.isEmpty
        }
    }

    static func sentenceStart(_ before: String) -> Bool {
        guard let last = before.last(where: { !$0.isWhitespace || $0.isNewline }) else { return true }
        return last.isNewline || ".!?".contains(last)
    }

    func context(_ text: String) -> [String] {
        let words = followers(text)
        return lexicon.read { view in
            words.filter { word in
                let key = Self.key(word), i = view.boundary(key)
                return !view.matches(i, key) || !view.isElsewhere(i, region)
            }
        }
    }

    private func followers(_ text: String) -> [String] {
        let end = text.suffix(80).reversed().drop(while: { $0 == " " || $0 == "\t" })
        let word = String(end.prefix(while: { $0.isLetter || $0 == "'" || $0 == "’" }).reversed())
        guard !word.isEmpty else { return [] }
        let last = Self.normalized(word)
        let previous = end.dropFirst(word.count).drop(while: { $0 == " " || $0 == "\t" })
        let first = previous.prefix(while: { $0.isLetter || $0 == "'" || $0 == "’" })
        if !first.isEmpty {
            let pair = Self.normalized(String(first.reversed())) + "_" + last
            let guesses = lexicon.followers(pair)
            if !guesses.isEmpty { return guesses }
        }
        return lexicon.followers(last)
    }

    func next(after before: String) -> [WordGuess] {
        let choices = context(before)
        let result = choices.isEmpty && Self.sentenceStart(before) ? lexicon.followers("*") : choices
        return result.prefix(5).enumerated().map { WordGuess(word: $0.element, score: Double(5 - $0.offset)) }
    }

    func complete(_ prefix: String, before: String) -> [WordGuess] {
        guard !prefix.isEmpty else { return next(after: before) }
        guard prefix.utf8.count <= 48 else { return [] }
        let key = Self.key(prefix)
        let lower = Self.normalized(prefix)
        let context = context(before)
        var best = Candidates()
        if !key.isEmpty {
            lexicon.read { view in
                for i in view.boundary(key)..<view.boundary(key, upper: true) {
                    let score = Double(view.weight(i))
                    guard score > best.cutoff, !view.isElsewhere(i, region) || view.length(i) == key.count else { continue }
                    let word = view.word(i)
                    if !lower.contains("'") || word.lowercased().hasPrefix(lower) { best.add(word, score) }
                }
            }
            for (i, word) in context.enumerated() where word.lowercased().hasPrefix(lower) {
                best.add(word, 280 - Double(i))
            }
        }
        vocabulary.each { entry in
            if entry.lower.hasPrefix(lower) || (!key.isEmpty && !lower.contains("'") && entry.bytes.starts(with: key)) {
                best.add(entry.word, Double(entry.weight + (entry.count > 0 ? 40 : 0)))
            }
        }
        return best.cased(prefix)
    }
}
