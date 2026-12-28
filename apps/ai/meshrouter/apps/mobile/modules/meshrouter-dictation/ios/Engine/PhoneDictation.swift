import Foundation

/// The iPhone's answer when the Watch asks for the key and settings over Apple's phone link.
public nonisolated enum PhoneDictation: Equatable, Sendable {
    case key(String, DictationSettings)
    /// The only answer that makes the Watch delete its copy.
    case removed
    /// The iPhone can't read its Keychain now.
    case unreadable

    /// What the Watch sends.
    public static var request: [String: Any] { ["dictation": true] }
    public static func isRequest(_ message: [String: Any]) -> Bool { message["dictation"] as? Bool == true }

    public var message: [String: Any] {
        switch self {
        case .key(let key, let settings):
            var message: [String: Any] = ["state": "key", "key": key]
            // The Watch has no speech model of its own.
            var settings = settings
            settings.speech = .groq
            message["settings"] = try? JSONEncoder().encode(settings)
            return message
        case .removed: return ["state": "removed"]
        case .unreadable: return ["state": "unreadable"]
        }
    }

    /// Null for anything unknown, such as an older iPhone app's empty answer: the Watch keeps what it has.
    public init?(message: [String: Any]) {
        switch message["state"] as? String {
        case "key":
            guard let key = message["key"] as? String, !key.isEmpty else { return nil }
            let settings = (message["settings"] as? Data)
                .flatMap { try? JSONDecoder().decode(DictationSettings.self, from: $0) }
            self = .key(key, settings ?? DictationSettings())
        case "removed": self = .removed
        case "unreadable": self = .unreadable
        default: return nil
        }
    }
}
