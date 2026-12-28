import Foundation

/// In the order shown. The raw values are stored and sent, so they never change.
public nonisolated enum Tone: String, Codable, Sendable, CaseIterable {
    case formal, clean, casual, short
    /// No clean-up request at all.
    case exact
    /// The owner's own instructions, beside the fixed rules and never instead of them.
    case own
}

/// Where speech becomes text. The raw values are stored and sent, so they never change.
public nonisolated enum SpeechPlace: String, Codable, Sendable {
    case groq
    /// The model on the iPhone. The sound never leaves it.
    case phone
}

public nonisolated struct DictationSettings: Codable, Equatable, Sendable {
    public static let longestInstructions = 1_000

    public var tone = Tone.formal
    public var ownInstructions = ""
    /// Two-letter code, or null for automatic.
    public var language: String?
    /// The word list as typed, one line each. `WordList` reads it.
    public var words: [String] = []
    public var keepsHistory = false
    public var speech = SpeechPlace.groq

    public init() {}

    /// A phone and a Watch can run different versions, so a missing or unknown value means its default.
    public init(from decoder: any Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        tone = (try? values.decode(Tone.self, forKey: .tone)) ?? .formal
        ownInstructions = (try? values.decode(String.self, forKey: .ownInstructions)) ?? ""
        language = try? values.decode(String.self, forKey: .language)
        words = (try? values.decode([String].self, forKey: .words)) ?? []
        keepsHistory = (try? values.decode(Bool.self, forKey: .keepsHistory)) ?? false
        speech = (try? values.decode(SpeechPlace.self, forKey: .speech)) ?? .groq
    }
}

public nonisolated enum KeyState: Equatable, Sendable {
    case key(String)
    /// Never saved, or removed.
    case none
    /// The Keychain can't be read now, as before the first unlock after a restart. Never treat it as `none`.
    case unreadable
}

/// What saving a key found. The raw values are sent to JavaScript.
public nonisolated enum KeyCheck: String, Sendable {
    /// Saved.
    case works
    /// Groq said no. Not saved; an earlier key stays.
    case refused
    /// Doesn't look like Groq's, such as xAI's "xai-…". Not sent anywhere and not saved.
    case notGroq
    /// Saved, but Groq couldn't be asked.
    case unchecked
}

public nonisolated enum DictationStage: String, Sendable {
    /// Loudness, silence check and AAC.
    case preparing
    case speech
    case cleanUp
}

/// Why there is no text. Cancelling throws `CancellationError` instead.
public nonisolated enum DictationProblem: Error, Equatable, Sendable {
    case noKey
    case keyUnreadable
    case badKey
    /// The phone has no internet.
    case offline
    /// It has, but the connection to Groq broke twice.
    case lost
    case slow
    /// Seconds to wait, when Groq said.
    case limit(seconds: Int?)
    /// Groq refused every speech model (403): a VPN, or a key without these models.
    case blocked
    /// Ask "Send anyway?", then call `write` with `evenIfQuiet`.
    case heardNothing
    /// Under 0.3 seconds: a slip, so say nothing.
    case tooShort
    case tooLong
    case failed
    /// The next four only with speech on the iPhone. The model isn't downloaded.
    case modelMissing
    /// iOS gives this keyboard less memory than the model needs.
    case keyboardTooSmall
    /// iOS ended the process twice in a row while the model worked. `PhoneSpeech.tryAgain` allows it again.
    case modelStopped
    case languageNotOnPhone

    /// The name JavaScript knows it by.
    public var code: String {
        switch self {
        case .noKey: "noKey"
        case .keyUnreadable: "keyUnreadable"
        case .badKey: "badKey"
        case .offline: "offline"
        case .lost: "lost"
        case .slow: "slow"
        case .limit: "limit"
        case .blocked: "blocked"
        case .heardNothing: "heardNothing"
        case .tooShort: "tooShort"
        case .tooLong: "tooLong"
        case .failed: "failed"
        case .modelMissing: "modelMissing"
        case .keyboardTooSmall: "keyboardTooSmall"
        case .modelStopped: "modelStopped"
        case .languageNotOnPhone: "languageNotOnPhone"
        }
    }

    /// How long to wait at a limit, for the keyboard and the Watch. Rounded up. Hours only over 90 minutes.
    /// The app says the same in `dictationMessages.ts`.
    public static func wait(_ seconds: Int) -> String {
        if seconds < 60 { return "\(max(1, seconds)) s" }
        if seconds <= 5_400 { return "\((seconds + 59) / 60) min" }
        return "\((seconds + 3_599) / 3_600) h"
    }
}

/// Why the plain words were used although the tone asked for clean-up. The raw values are sent to JavaScript.
public nonisolated enum PlainReason: String, Codable, Sendable {
    case cleanupSlow, cleanupLimit, cleanupFailed
    /// Only with speech on the iPhone: with Groq there would be no words either.
    case cleanupOffline
}

/// Milliseconds. Holds no text, so a debug build may log it.
public nonisolated struct StageTimes: Equatable, Sendable {
    public var preparing = 0
    public var speech = 0
    public var cleanUp = 0
    public var total = 0
    public init() {}
}

public nonisolated struct DictationResult: Equatable, Sendable {
    public var text: String
    /// The words before clean-up, for "Use plain words" and `retone`.
    public var heard: String
    public var plainBecause: PlainReason?
    public var times: StageTimes

    public init(text: String, heard: String, plainBecause: PlainReason? = nil, times: StageTimes = StageTimes()) {
        self.text = text
        self.heard = heard
        self.plainBecause = plainBecause
        self.times = times
    }
}

/// The one recording kept in case something goes wrong. Its sound is at `DictationStore.keptSound`.
public nonisolated struct KeptRecording: Codable, Equatable, Sendable {
    public enum Stage: String, Codable, Sendable {
        /// The keyboard closed mid-sentence: ask before sending.
        case listening
        /// The person pressed Done: finish it without asking.
        case writing
    }
    public var stage: Stage
    public var seconds: Double
    /// Our own date, because file dates change.
    public var startedAt: Date

    public init(stage: Stage, seconds: Double, startedAt: Date) {
        self.stage = stage
        self.seconds = seconds
        self.startedAt = startedAt
    }
}

/// A finished text: the one waiting under "Insert last", or a line of the history.
public nonisolated struct SavedText: Codable, Equatable, Identifiable, Sendable {
    public var id: UUID
    public var text: String
    public var at: Date
    /// The words before clean-up. Only in the history, and only when they differ from the text.
    public var heard: String?
    /// Only for a last text dictated in the app: the keyboard's waiting text in front of it, or empty.
    var waited: String?

    public init(id: UUID = UUID(), text: String, at: Date) {
        self.id = id
        self.text = text
        self.at = at
    }
}
