// The list of languages is from FreeFlow (`AppState.swift`). MIT License, Copyright (c) 2026 Zach Latta.
import Foundation
import NaturalLanguage

/// The languages a person can choose, as Whisper and the clean-up prompt name them.
nonisolated enum DictationLanguage {
    /// The TypeScript twin, with each language's own name, is in `dictationModel.ts`.
    static let names = [
        "en": "English", "es": "Spanish", "fr": "French", "de": "German", "it": "Italian", "pt": "Portuguese",
        "nl": "Dutch", "ru": "Russian", "ja": "Japanese", "ko": "Korean", "zh": "Chinese", "ar": "Arabic",
        "hi": "Hindi", "tr": "Turkish", "pl": "Polish", "uk": "Ukrainian", "sv": "Swedish", "no": "Norwegian",
        "da": "Danish", "fi": "Finnish", "cs": "Czech", "el": "Greek", "he": "Hebrew", "vi": "Vietnamese",
        "th": "Thai", "id": "Indonesian", "ro": "Romanian", "hu": "Hungarian", "ca": "Catalan",
    ]

    /// Whisper reports "german" or "de". Null for a language not in the list.
    static func code(_ reported: String?) -> String? {
        guard let reported = reported?.lowercased() else { return nil }
        return names[reported] != nil ? reported : names.first { $0.value.lowercased() == reported }?.key
    }

    /// The language of these words, for our own checks and rules only: no model is told a guess.
    /// Speech on the iPhone knows only `PhoneSpeech.languages`, so there no other one can be meant. `preferred` are the
    /// iPhone's own languages: a few words fit many languages, and then one of these is the likely one.
    static func guess(_ text: String, onPhone: Bool, preferred: [String] = Locale.preferredLanguages) -> String? {
        let recognizer = NLLanguageRecognizer()
        if onPhone { recognizer.languageConstraints = PhoneSpeech.languages.sorted().map { NLLanguage($0) } }
        recognizer.processString(text)
        let guesses = recognizer.languageHypotheses(withMaximum: 5)
        guard let (first, sureness) = guesses.max(by: { $0.value < $1.value }) else { return nil }
        if sureness > 0.8 { return first.rawValue }
        let own = preferred.compactMap { Locale(identifier: $0).language.languageCode?.identifier }
        return own.first { guesses[NLLanguage($0)] ?? 0 > 0.05 } ?? first.rawValue
    }
}
