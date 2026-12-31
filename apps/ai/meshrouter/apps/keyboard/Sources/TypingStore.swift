import Foundation

/// What typing keeps between openings: the switches and the learned words. This is the keyboard's own place, not
/// the app group, so it works without Full Access and the app can't read it.
@MainActor
final class TypingStore {
    private static let key = "typing.settings"
    private static let file = "learned-words"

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

    func clearLearned() {
        try? FileManager.default.removeItem(at: learnedFile)
        hasLearned = false
    }
}
