import Foundation

/// What a field asks of the keys, without UIKit.
struct TypingTraits: Equatable {
    /// Which words start with a capital.
    enum Capitals: Equatable { case none, words, sentences, all }

    var rows = KeyRows.normal
    var opensOnNumbers = false
    var enter = EnterKey.line
    /// Return is off while the field is empty.
    var enterNeedsText = false
    var capitals = Capitals.sentences
    /// Whether words may be corrected and suggested.
    var corrects = true
    var smartQuotes = true
    var smartDashes = true
    /// Passwords, codes, cards and user names: nothing is suggested, changed or learned.
    var isPrivate = false
}

/// What typing decides from the text before the cursor alone.
enum TypingRules {
    /// They end a word, and go before a space of ours.
    static let marks: Set<Character> = [".", ",", "?", "!", ";", ":", ")"]
    private static let openers: Set<Character> = ["“", "‘", "(", "[", "{", "«", "¿", "¡"]
    private static let closers: Set<Character> = ["”", "’", "\"", "'", ")", "]", "}", "»"]
    private static let sentenceEnds: Set<Character> = [".", "!", "?", "…"]
    /// A word right after one of these is part of an address, a name or a path.
    private static let joiners: Set<Character> = ["@", "#", "_", "/", "\\", ".", "~"]

    static func isApostrophe(_ sign: Character) -> Bool { sign == "'" || sign == "’" }

    /// The letters and apostrophes right before the cursor.
    static func word(in text: String) -> String {
        let run = text.reversed().prefix { $0.isLetter || isApostrophe($0) }
        return String(String(run.reversed()).drop(while: isApostrophe))
    }

    /// Everything up to the last space.
    static func token(in text: String) -> String {
        String(text.reversed().prefix { !$0.isWhitespace }.reversed())
    }

    /// Only plain words are corrected: no accents, no digit, no capital inside, no part of an address.
    static func canCorrect(_ word: String, after before: String) -> Bool {
        guard word.lowercased() != "www", word.allSatisfy({ $0.isASCII && $0.isLetter || isApostrophe($0) }),
              !word.dropFirst().contains(where: \.isUppercase) else { return false }
        guard let last = before.last else { return true }
        return !last.isNumber && !joiners.contains(last)
    }

    /// Whether the next letter is a capital.
    static func wantsCapital(after text: String, _ capitals: TypingTraits.Capitals) -> Bool {
        if capitals == .all { return true }
        if capitals == .none { return false }
        var rest = Substring(text)
        while let last = rest.last, isOpener(last, after: rest.dropLast()) { rest.removeLast() }
        guard let last = rest.last, !last.isNewline else { return true }
        guard last.isWhitespace else { return false }
        if capitals == .words { return true }
        while rest.last?.isWhitespace == true, rest.last?.isNewline == false { rest.removeLast() }
        while let last = rest.last, closers.contains(last) { rest.removeLast() }
        return rest.last.map { $0.isNewline || sentenceEnds.contains($0) } ?? true
    }

    private static func isOpener(_ sign: Character, after before: Substring) -> Bool {
        if openers.contains(sign) { return true }
        return (sign == "\"" || sign == "'") && opensQuote(after: before)
    }

    private static func opensQuote(after before: Substring) -> Bool {
        guard let last = before.last else { return true }
        return last.isWhitespace || openers.contains(last) || last == "—" || last == "–" || last == "-"
    }

    /// Two spaces after these end a sentence.
    static func endsWord(_ sign: Character) -> Bool { sign.isLetter || sign.isNumber || closers.contains(sign) }

    /// Whether a whole word that comes now needs a space first.
    static func needsSpace(after text: String) -> Bool {
        guard let last = text.last else { return false }
        if last.isLetter || last.isNumber || last == "…" || marks.contains(last) { return true }
        return closers.contains(last) && !isOpener(last, after: text.dropLast())
    }

    /// The quote that belongs here for a straight one, else `sign`.
    static func curled(_ sign: String, after text: String) -> String {
        switch sign {
        case "\"": opensQuote(after: text[...]) ? "“" : "”"
        case "'": opensQuote(after: text[...]) ? "‘" : "’"
        default: sign
        }
    }

    /// "--" and "..." become one sign: how many signs before the cursor it takes the place of.
    static func joined(_ sign: String, after text: String) -> (sign: String, instead: Int)? {
        if sign == "-", text.hasSuffix("-"), !text.hasSuffix("--") { return ("—", 1) }
        if sign == ".", text.hasSuffix(".."), !text.hasSuffix("...") { return ("…", 2) }
        return nil
    }

    /// More than this without a space is an address, or writing that has no spaces.
    static let longestWord = 20

    /// How many characters the last words are, with the spaces after them. A line break is a step of its own.
    static func length(ofLastWords count: Int, in text: String) -> Int {
        if text.last?.isNewline == true { return 1 }
        var rest = Substring(text)
        for _ in 0..<count {
            while let last = rest.last, last.isWhitespace, !last.isNewline { rest.removeLast() }
            for _ in 0..<longestWord where rest.last?.isWhitespace == false { rest.removeLast() }
        }
        return text.count - rest.count
    }

    /// Not "IPhone": that has its capital already.
    static func capitalized(_ word: String) -> String {
        guard let first = word.split(separator: " ").first, !first.dropFirst().contains(where: \.isUppercase) else { return word }
        return word.prefix(1).uppercased() + word.dropFirst()
    }

    static func cased(_ word: String, _ shift: ShiftState) -> String {
        switch shift {
        case .off: word
        case .once: capitalized(word)
        case .locked: word.uppercased()
        }
    }

    // MARK: Suggestions

    static let emptyPlaces = [Suggestion](repeating: Suggestion(text: ""), count: 3)

    /// In a word: the letters as typed, then the best two others.
    static func places(typed: String, correction: String?, others: [String]) -> [Suggestion] {
        var places = [Suggestion(text: typed, kind: .typed)]
        if let correction { places.append(Suggestion(text: correction, kind: .correction)) }
        for word in others where places.count < 3 && !places.contains(where: { $0.text == word }) {
            places.append(Suggestion(text: word))
        }
        return filled(places)
    }

    /// Between words: the best in the middle. `taken` is the word a correction has just replaced.
    static func places(next words: [String], taken: String?) -> [Suggestion] {
        let words = words.map { Suggestion(text: $0) } + emptyPlaces
        if let taken { return [Suggestion(text: taken, kind: .typed), words[0], words[1]] }
        return [words[1], words[0], words[2]]
    }

    /// After a swipe: the word, then the next guesses.
    static func places(swiped words: [String]) -> [Suggestion] { filled(words.prefix(3).map { Suggestion(text: $0) }) }

    private static func filled(_ places: [Suggestion]) -> [Suggestion] { Array((places + emptyPlaces).prefix(3)) }
}
