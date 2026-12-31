import Foundation

/// The word engine as typing sees it. Tests bring their own.
nonisolated protocol WordBrain: AnyObject, Sendable {
    func setKeys(_ keys: [KeyFrame])
    func swipe(_ path: [TouchPoint], before: String) -> [WordGuess]
    func correct(_ keys: [TypedKey], typed: String, before: String) -> TapCorrection
    func complete(_ prefix: String, before: String) -> [WordGuess]
    func next(after before: String) -> [WordGuess]
    func addPersonal(_ words: [String])
    func learn(_ word: String)
    var learned: Data { get }
    func restore(learned: Data)
}

nonisolated extension WordEngine: WordBrain {}

/// What typing wants to know about the text before the cursor. It can be answered on any thread.
nonisolated struct WordQuestion: Sendable {
    /// Empty between words.
    var word: String
    var before: String
    var keys: [TypedKey]

    func answer(from brain: any WordBrain) -> WordAnswer {
        if word.isEmpty { return WordAnswer(next: brain.next(after: before).map(\.word)) }
        let correction = brain.correct(keys, typed: word, before: before)
        return WordAnswer(
            replacement: correction.replacement, guesses: correction.guesses.map(\.word),
            completions: brain.complete(word, before: before).map(\.word))
    }
}

/// Each list has the best first.
nonisolated struct WordAnswer: Sendable {
    /// What a space should put in the word's place.
    var replacement: String?
    var guesses: [String] = []
    var completions: [String] = []
    /// After a finished word.
    var next: [String] = []
}
