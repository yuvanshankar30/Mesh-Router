import Foundation

/// What typing keeps between openings: the switches, the learned words and the recent emoji. This is the keyboard's own place, not
/// the app group, so it works without Full Access and the app can't read it.
@MainActor
final class TypingStore {
    private static let key = "typing.settings"
    private static let file = "learned-words"
    /// `EmojiPage` writes these two: the newest emoji, and the skin tone last picked for one.
    nonisolated static let recentEmoji = "keyboard.emoji.recent"
    nonisolated static let emojiTones = "keyboard.emoji.tones"

    private let defaults: UserDefaults
    private let folder: URL
    private let isEnglish: Bool
    /// Whether there are learned words to forget.
    private(set) var hasLearned: Bool

    /// `isEnglish`: whether the phone's first language is. Our words are English only.
    init(
        defaults: UserDefaults = .standard, folder: URL = .applicationSupportDirectory,
        isEnglish: Bool = Locale.preferredLanguages.first?.hasPrefix("en") == true
    ) {
        self.defaults = defaults
        self.folder = folder
        self.isEnglish = isEnglish
        hasLearned = FileManager.default.fileExists(atPath: folder.appending(path: Self.file).path)
    }

    var settings: TypingSettings {
        get {
            if let data = defaults.data(forKey: Self.key),
               let saved = try? JSONDecoder().decode(TypingSettings.self, from: data) {
                return saved
            }
            // Correcting another language into English would spoil it.
            return TypingSettings(autoCorrection: isEnglish, predictiveText: isEnglish)
        }
        set { defaults.set(try? JSONEncoder().encode(newValue), forKey: Self.key) }
    }

    var hasEmoji: Bool { [Self.recentEmoji, Self.emojiTones].contains { defaults.object(forKey: $0) != nil } }

    /// The learned words, as the word engine writes them.
    var learnedFile: URL { folder.appending(path: Self.file) }

    func save(learned: Data) {
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try? learned.write(to: learnedFile, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        var file = learnedFile
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? file.setResourceValues(values)
        hasLearned = true
    }

    /// Learned words and emoji. `hasLearned` stays true if iOS would not delete the file.
    func clear() {
        try? FileManager.default.removeItem(at: learnedFile)
        hasLearned = FileManager.default.fileExists(atPath: learnedFile.path)
        for key in [Self.recentEmoji, Self.emojiTones] { defaults.removeObject(forKey: key) }
    }
}
