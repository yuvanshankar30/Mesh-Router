// The spacing and capital rules are adapted from FreePhoneWisprFlow (`TextCleanup.fit`).
// MIT License, Copyright (c) 2026 Aniketh Malipeddi.
import Foundation

/// Fits a finished text to the cursor: the space before and after, and the first capital.
/// The text around the cursor is used here and goes nowhere else.
public nonisolated enum TextFit {
    /// Only words that are never names, so "John" keeps its capital.
    private static let commonWords = Set(
        """
        a about actually after all also am an and any are as at basically be because before but by can could \
        did do does for from had has have he her his how if in into is it it's just like maybe my no not of on \
        or our please probably really she should so some than that that's the their then there they this to was \
        we we're were what when where which while who why with would yes you you're your
        """.split(separator: " ").map(String.init))

    /// `exactly` changes only the spaces around it.
    public static func fit(_ text: String, before: String?, after: String?, exactly: Bool = false) -> String {
        var text = text
        guard !text.isEmpty else { return text }
        let before = before ?? "", after = after ?? ""

        let lastWritten = before.last { $0 != " " && $0 != "\t" }
        if !exactly, let lastWritten, !".?!:\n…。？！".contains(lastWritten) {
            let first = text.prefix { $0.isLetter || $0 == "'" || $0 == "’" }
            if commonWords.contains(first.lowercased().replacingOccurrences(of: "’", with: "'")) {
                text = first.lowercased() + text.dropFirst(first.count)
            }
        }
        if !exactly, let next = after.first(where: { !$0.isWhitespace }), next.isLetter, next.isLowercase,
           text.hasSuffix("."), !text.hasSuffix("..") {
            text.removeLast()
        }
        // A straight quote opens at the start or after a space or bracket. Anywhere else it closes.
        let opensQuote = before.last == "\""
            && (before.dropLast().last.map { $0.isWhitespace || "([{".contains($0) } ?? true)
        if let last = before.last, let first = text.first, !last.isWhitespace, !first.isWhitespace,
           !opensQuote, !"([{“‘@#/".contains(last), !".,;:!?)]}".contains(first), !(unspaced(last) && unspaced(first)) {
            text = " " + text
        }
        if let next = after.first, let last = text.last, next.isLetter || next.isNumber,
           !(unspaced(last) && unspaced(next)) {
            text += " "
        }
        return text
    }

    /// For a field where a line break might send the text: paragraphs and numbered lines join with a space,
    /// bullets with a comma. One line starting with "- " is no list: "- 5 degrees".
    public static func oneLine(_ text: String) -> String {
        func isBullet(_ line: String) -> Bool { ["- ", "* ", "• "].contains { line.hasPrefix($0) } }
        let lines = text.split(whereSeparator: \.isNewline).map { $0.trimmingCharacters(in: .whitespaces) }
        guard lines.count > 1 else { return lines.first ?? "" }
        let isList = lines.filter(isBullet).count > 1
        var line = ""
        var afterBullet = false
        for var piece in lines {
            let isBullet = isList && isBullet(piece)
            if isBullet { piece = piece.dropFirst(2).trimmingCharacters(in: .whitespaces) }
            guard !piece.isEmpty else { continue }
            let ended = line.last.map { ".,;:!?…".contains($0) } ?? true
            line += line.isEmpty ? piece : (isBullet && afterBullet && !ended ? ", " : " ") + piece
            afterBullet = isBullet
        }
        return line
    }

    /// Chinese and Japanese writing, which puts no spaces between sentences.
    private static func unspaced(_ character: Character) -> Bool {
        character.unicodeScalars.first.map {
            (0x3000...0x30FF).contains($0.value) || (0x4E00...0x9FFF).contains($0.value)
                || (0xFF00...0xFF60).contains($0.value)
        } ?? false
    }
}

/// The owner's words, one per line: `Kubernetes`, or `cooper netties = Kubernetes` for a known mishearing.
public nonisolated struct WordList: Sendable {
    /// Groq takes 224 tokens. Unusual words can be two bytes a token, so this stays under it.
    static let longestPrompt = 440

    private let lines: [String]
    public init(_ lines: [String]) { self.lines = lines }

    private var entries: [(heard: String?, typed: String)] {
        lines.compactMap { line in
            let parts = line.split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false)
                .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            guard let typed = parts.last, !typed.isEmpty else { return nil }
            if parts.count == 1 { return (nil, typed) }
            return (parts[0].isEmpty ? nil : parts[0], typed)
        }
    }

    /// What to spell right. A sign-off or an address on the right side is something to type, and no vocabulary.
    private var spellings: [String] {
        entries.filter { $0.heard == nil || (!$0.typed.contains(",") && $0.typed.split(separator: " ").count <= 4) }
            .map(\.typed)
    }

    /// The right spellings for Groq's speech model, within its 224 tokens. Null when there are none.
    public var prompt: String? {
        var seen = Set<String>()
        var prompt = ""
        for spelling in spellings where seen.insert(spelling).inserted {
            let longer = prompt.isEmpty ? spelling : prompt + ", " + spelling
            if longer.utf8.count <= Self.longestPrompt { prompt = longer }
        }
        return prompt.isEmpty ? nil : prompt
    }

    /// The right spellings for the clean-up, each once. A phone's list can be long, so only its first 2,000 bytes.
    var terms: [String] {
        var seen = Set<String>()
        var size = 0
        return spellings.filter {
            guard seen.insert($0.lowercased()).inserted, size + $0.utf8.count <= 2_000 else { return false }
            size += $0.utf8.count + 2
            return true
        }
    }

    /// What to type when the whole dictation is the left side of a "heard = right" line, exactly as the line has it.
    /// Capitals, accents and the marks around it don't count. FreeFlow's voice macros work like this.
    func command(_ text: String) -> String? {
        func plain(_ text: String) -> String {
            text.folding(options: [.caseInsensitive, .diacriticInsensitive, .widthInsensitive], locale: nil)
                .trimmingCharacters(in: .whitespacesAndNewlines.union(.punctuationCharacters))
        }
        let said = plain(text)
        guard !said.isEmpty else { return nil }
        return entries.first { $0.heard.map(plain) == said }?.typed
    }
    /// Whether `text` is what `command` gave.
    func isCommand(_ text: String) -> Bool { entries.contains { $0.heard != nil && $0.typed == text } }

    /// Replaces the known mishearings.
    public func fix(_ text: String) -> String {
        let pairs = entries.compactMap { entry in entry.heard.map { (heard: $0, typed: entry.typed) } }
        return pairs.sorted { $0.heard.count > $1.heard.count }.reduce(text) { text, pair in
            let pattern = #"(?<!\w)"# + NSRegularExpression.escapedPattern(for: pair.heard) + #"(?!\w)"#
            return DictationPattern.replace(
                pattern, in: text, with: NSRegularExpression.escapedTemplate(for: pair.typed))
        }
    }
}

/// Case-blind regular expressions.
nonisolated enum DictationPattern {
    /// Building one takes longer than using it on a short text, and the same few come again and again.
    /// `NSCache` may be used from any thread, and iOS empties it when memory is short.
    private nonisolated(unsafe) static let built = {
        let built = NSCache<NSString, NSRegularExpression>()
        built.countLimit = 200
        return built
    }()

    static func regex(_ pattern: String) -> NSRegularExpression? {
        if let regex = built.object(forKey: pattern as NSString) { return regex }
        guard let regex = try? NSRegularExpression(pattern: pattern, options: .caseInsensitive) else { return nil }
        built.setObject(regex, forKey: pattern as NSString)
        return regex
    }

    static func replace(_ pattern: String, in text: String, with template: String) -> String {
        guard let regex = regex(pattern) else { return text }
        return regex.stringByReplacingMatches(
            in: text, range: NSRange(text.startIndex..., in: text), withTemplate: template)
    }

    static func matches(_ pattern: String, in text: String) -> [String] {
        ranges(pattern, in: text).map { (text as NSString).substring(with: $0) }
    }

    /// `part` finds only what lies in it, but the pattern still sees what stands around it.
    static func ranges(_ pattern: String, in text: String, within part: NSRange? = nil) -> [NSRange] {
        guard let regex = regex(pattern) else { return [] }
        return regex.matches(
            in: text, options: [.withTransparentBounds, .withoutAnchoringBounds], range: part ?? NSRange(text.startIndex..., in: text)
        ).map(\.range)
    }
}
