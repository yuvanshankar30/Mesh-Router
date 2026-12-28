// Reading how long to wait is copied from FreeFlow's `LLMCooldownManager` and changed.
// MIT License, Copyright (c) 2026 Zach Latta.
import Foundation

/// How long a model Groq limited is left alone, so the next dictation doesn't ask it for nothing.
nonisolated enum DictationCooldown {
    /// Groq's limits start again within a day, so a longer time is a mistake.
    static let longest: TimeInterval = 24 * 3_600
    /// Used when Groq gives no time.
    static let unknown: TimeInterval = 60

    /// The wait Groq names in a 429, or null. The day's spent requests come first: Groq also sends a shorter
    /// `retry-after` with them.
    static func wait(_ response: HTTPURLResponse) -> TimeInterval? {
        func header(_ name: String) -> TimeInterval? {
            response.value(forHTTPHeaderField: name).flatMap(duration)
        }
        let left = response.value(forHTTPHeaderField: "x-ratelimit-remaining-requests")
            .flatMap { Double($0.trimmingCharacters(in: .whitespacesAndNewlines)) }
        if let left, left <= 0, let reset = header("x-ratelimit-reset-requests") { return reset }
        return header("retry-after") ?? header("x-ratelimit-reset-tokens")
    }

    /// Seconds in "2", "7.66s", "120ms", "2m59.56s" or "1h0m0s". Null for anything else.
    static func duration(_ text: String) -> TimeInterval? {
        let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if let seconds = Double(text) {
            return seconds.isFinite && seconds >= 0 ? min(seconds, longest) : nil
        }
        var total = 0.0
        var number = ""
        var rest = text[...]
        while let next = rest.first {
            if next.isASCII, next.isNumber || next == "." {
                number.append(next)
                rest.removeFirst()
                continue
            }
            guard let value = Double(number) else { return nil }
            number = ""
            // "ms" before "m".
            let units: [(String, Double)] = [("ms", 0.001), ("h", 3_600), ("m", 60), ("s", 1)]
            guard let (unit, seconds) = units.first(where: { rest.hasPrefix($0.0) }) else { return nil }
            total += value * seconds
            rest.removeFirst(unit.count)
        }
        return number.isEmpty && !text.isEmpty && total.isFinite ? min(total, longest) : nil
    }
}
