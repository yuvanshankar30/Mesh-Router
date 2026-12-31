import Foundation

/// Every fixed name the app, keyboard and Watch must agree on.
/// The TypeScript twin is `apps/mobile/src/native/meshrouterDictationNames.ts`.
public nonisolated enum DictationNames {
    public static let keyboardSuffix = ".keyboard"
    public static let watchSuffix = ".watchkitapp"
    public static let appGroupPrefix = "group."

    /// The iPhone app's bundle id, whichever of the three asks.
    public static let appID = appID(from: Bundle.main.bundleIdentifier ?? "")
    public static func appID(from bundleID: String) -> String {
        for suffix in [keyboardSuffix, watchSuffix] where bundleID.hasSuffix(suffix) {
            return String(bundleID.dropLast(suffix.count))
        }
        return bundleID
    }

    /// Null on the Watch, which shares nothing with the iPhone's storage.
    public static var appGroup: String? {
        #if os(iOS)
        appGroupPrefix + appID
        #else
        nil
        #endif
    }
    /// iOS lets an app group name serve as a Keychain access group. Null means the app's own Keychain.
    public static var keychainGroup: String? { appGroup }
    public static let keychainService = "meshrouter.dictation"
    public static let keychainAccount = "groq"

    /// Inside the app group's folder, or Application Support where there is none.
    public static let folder = "Dictation"
    public static let lastFile = "last.json"
    public static let historyFile = "history.json"
    public static let keptFile = "kept.json"
    /// 16 kHz mono signed 16-bit little-endian samples, no header.
    public static let keptSoundFile = "kept.pcm"

    public static let settingsKey = "dictation.settings"
    public static let keyboardSeenKey = "dictation.keyboardSeenAt"
    public static let keyboardRoomKey = "dictation.keyboardRoom"

    /// The speech model's files, inside `folder`. Ends in its version, so another version starts empty.
    public static let phoneModelFolder = "parakeet-ultra-95eaa59a"
    /// Written into that folder last, once every file is there and checked.
    public static let phoneModelMark = "complete"
    static let appCompiledKey = "dictation.compiled.app"
    static let keyboardCompiledKey = "dictation.compiled.keyboard"
    /// In a process's own preferences: the install its compiled copies of the model belong to.
    static let compiledForKey = "dictation.compiledFor"
    /// Before a model's name: until when Groq's limit on it lasts.
    static let cooldownKey = "dictation.cooldown."

    /// Darwin notification the store posts after a change, so the open app sees what the keyboard did.
    public static var changedNotification: String { appID + ".dictation.changed" }

    /// The only host the key may ever be sent to.
    public static let groqHost = "api.groq.com"
    public static let groqModels = URL(string: "https://api.groq.com/openai/v1/models")!
    public static let groqSpeech = URL(string: "https://api.groq.com/openai/v1/audio/transcriptions")!
    public static let groqChat = URL(string: "https://api.groq.com/openai/v1/chat/completions")!
}
