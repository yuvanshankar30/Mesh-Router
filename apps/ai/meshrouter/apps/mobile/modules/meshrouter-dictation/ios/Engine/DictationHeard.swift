// The stock phrases, subtitle credits and their no-speech threshold are from FreeFlow
// (`TranscriptTextCore.swift`). MIT License, Copyright (c) 2026 Zach Latta.
// Removing "um" is adapted from FreePhoneWisprFlow (`TextCleanup.clean`).
// MIT License, Copyright (c) 2026 Aniketh Malipeddi.
import Foundation

/// Groq's `verbose_json` answer, and what is kept of it.
nonisolated struct DictationHeard: Decodable {
    struct Segment: Decodable {
        var text: String?
        var no_speech_prob: Double?
        var avg_logprob: Double?
    }
    var text: String?
    var language: String?
    var segments: [Segment]?

    /// The two-letter code of what Whisper heard, for the languages we know.
    var languageCode: String? { DictationLanguage.code(language) }

    private var all: String { (text ?? "").trimmingCharacters(in: .whitespacesAndNewlines) }

    /// Silence makes Whisper invent words. Its own doubts about them are the sign.
    /// `insisted` is "Send anyway": then doubt alone never leaves nothing.
    /// `prompt` is the word list sent along, which Whisper may repeat back on noise.
    func spoken(insisted: Bool, prompt: String? = nil) -> String {
        guard let segments, !segments.isEmpty else { return all }
        func doubtful(_ segment: Segment) -> Bool {
            (segment.no_speech_prob ?? 0) > 0.6 && (segment.avg_logprob ?? 0) < -0.6
        }
        func madeUp(_ text: String) -> Bool { Self.isStock(text) || Self.isRun(text, of: prompt) }
        // Beside good segments a doubtful one may be real, quiet speech: it goes only when it is also a known echo.
        let kept = (segments.allSatisfy(doubtful) ? [] : segments)
            .filter { !(doubtful($0) && madeUp($0.text ?? "")) }
            .map { $0.text ?? "" }.joined()
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let noSpeech = segments.allSatisfy { ($0.no_speech_prob ?? 0) >= 0.1 }
        let result = noSpeech && madeUp(kept) ? "" : kept
        return result.isEmpty && insisted ? all : result
    }

    private static let stock: Set<String> = Set(
        [
            "you", "thank you", "thank you for watching", "thank you very much", "thank you so much",
            "thanks for watching", "please subscribe", "like and subscribe", "subtitles by",
            "Subtitles by the Amara.org community", "Subtitles made by the community of Amara.org",
            "Subtitles created by the Amara.org community", "Untertitel im Auftrag des ZDF",
            "Untertitel im Auftrag des ZDF für funk", "Untertitelung im Auftrag des ZDF",
            "Untertitelung im Auftrag des ZDF für funk", "Untertitelung des ZDF", "Untertitelung des ZDF für funk",
            "Untertitel der Amara.org-Community", "Untertitelung aufgrund der Amara.org-Community",
            "Sous-titres réalisés par la communauté d'Amara.org", "Sous-titres réalisés para la communauté d'Amara.org",
            "Sous-titrage Société Radio-Canada", "Sous-titrage ST' 501",
            "Subtítulos realizados por la comunidad de Amara.org", "Subtítulos por la comunidad de Amara.org",
            "Subtitulado por la comunidad de Amara.org", "Sottotitoli creati dalla comunità Amara.org",
            "Sottotitoli e revisione a cura di QTSS", "Sottotitoli a cura di QTSS", "Legendas pela comunidade Amara.org",
            "Legendas pela comunidade de Amara.org", "Ondertitels ingediend door de Amara.org gemeenschap",
            "Ondertiteld door de Amara.org gemeenschap", "Ondertiteling door de Amara.org gemeenschap",
            "Napisy stworzone przez społeczność Amara.org", "Napisy wykonane przez społeczność Amara.org",
            "Undertekster av Ai-Media", "Undertekster af Ai-Media", "Altyazı M.K.", "Субтитры сделал DimaTorzok",
            "Субтитры создавал DimaTorzok", "Субтитры подготовлены сообществом Amara.org",
            "Редактор субтитров А.Синецкая Корректор А.Егорова", "字幕by索兰娅", "字幕由Amara.org社区提供", "字幕志愿者 杨茜茜",
            "ترجمة نانسي قنقر",
        ].map(plain))

    private static func plain(_ text: String) -> String {
        text.folding(options: [.caseInsensitive, .diacriticInsensitive, .widthInsensitive], locale: nil)
            .split { !$0.isLetter && !$0.isNumber }.joined(separator: " ")
    }

    private static func isStock(_ text: String) -> Bool {
        var words = plain(text)
        // A credit line may end in a year.
        words = DictationPattern.replace(#" (19|20)\d\d$"#, in: words, with: "")
        return stock.contains(words)
    }

    /// The whole prompt, or words in a row from it.
    private static func isRun(_ text: String, of prompt: String?) -> Bool {
        let words = plain(text)
        return !words.isEmpty && " \(plain(prompt ?? "")) ".contains(" \(words) ")
    }

    /// The sounds of each language that are no word in it: "um" is one in German and Portuguese.
    private static let fillers = [
        "en": "u+m+|u+h+m*|e+r+m+", "de": "[äö]+h+m*", "fr": "e+u+h+", "it": "e+h+m+", "nl": "e+h+m+", "es": "e+h+m+",
    ]

    /// All capitals, as in "UM", is a name, and "um" in an email or web address stays.
    static func withoutFillers(_ text: String, language: String? = "en") -> String {
        guard let sounds = language.flatMap({ fillers[$0] }) else { return text }
        let filler = #"(?<![\w'@/-])(?<!\w\.)(?!(?-i:[A-Z]{2,})(?![\w'-]))(?:"# + sounds + #")(?![\w'/-]|[.@]\w)"#
        var result = DictationPattern.replace(
            // "At 5, uh, no, 6" keeps a comma: it shows that something is taken back.
            #"([^\s.?!]\s+[^\s,.?!]+),\s*"# + filler + #",(?!\s*(?:no|nah|wait|sorry|actually|i\s+mean|or\s+rather|scratch|never\s?mind)\b)\s*"#,
            in: text, with: "$1 ")
        result = DictationPattern.replace(filler + #"[,…]*[ \t]*"#, in: result, with: "")
        guard result != text else { return text }
        for (pattern, template) in [
            (#",(?:\s*,)+"#, ","), (#",\s*([.?!])"#, "$1"), (#"([.?!])\s+\.(?!\.)"#, "$1"),
            (#"\s+\.(?=\s|$)"#, "."), (#"^[\s,.?!]+"#, ""),
        ] {
            result = DictationPattern.replace(pattern, in: result, with: template)
        }
        result = result.trimmingCharacters(in: .whitespacesAndNewlines)
        if text.first?.isUppercase == true, let first = result.first, first.isLowercase {
            result = first.uppercased() + result.dropFirst()
        }
        return result
    }
}
