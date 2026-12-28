// The list of languages is from FreeFlow (`AppState.swift`). MIT License, Copyright (c) 2026 Zach Latta.
import Foundation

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
}
