import Foundation
import Security

/// Where the key lives. Tests bring one that keeps it in memory.
public nonisolated protocol KeyVault: Sendable {
    func read() -> KeyState
    func save(_ key: String) throws
    func remove() throws
}

/// The Keychain, in `DictationNames.keychainGroup`, for this device only, after its first unlock.
public nonisolated struct KeychainVault: KeyVault {
    public init() {}

    private var item: [CFString: Any] {
        var item: [CFString: Any] = [
            kSecClass: kSecClassGenericPassword,
            kSecAttrService: DictationNames.keychainService,
            kSecAttrAccount: DictationNames.keychainAccount,
        ]
        if let group = DictationNames.keychainGroup { item[kSecAttrAccessGroup] = group }
        return item
    }

    public func read() -> KeyState {
        var query = item
        query[kSecReturnData] = true
        query[kSecMatchLimit] = kSecMatchLimitOne
        var found: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &found)
        return Self.state(status, found as? Data)
    }

    /// Only "not found" means there is no key. Every other failure means it can't be read now.
    static func state(_ status: OSStatus, _ data: Data?) -> KeyState {
        if status == errSecItemNotFound { return .none }
        guard status == errSecSuccess, let data, let key = String(data: data, encoding: .utf8), !key.isEmpty
        else { return .unreadable }
        return .key(key)
    }

    public func save(_ key: String) throws {
        let values: [CFString: Any] = [
            kSecValueData: Data(key.utf8),
            kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        ]
        var status = SecItemUpdate(item as CFDictionary, values as CFDictionary)
        if status == errSecItemNotFound {
            status = SecItemAdd(item.merging(values) { $1 } as CFDictionary, nil)
        }
        guard status == errSecSuccess else { throw DictationProblem.failed }
    }

    public func remove() throws {
        let status = SecItemDelete(item as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw DictationProblem.failed }
    }
}

/// What the app and the keyboard share. Safe from any thread, and from both processes at once:
/// everything is read from disk each time and files are written whole, in one step.
public nonisolated final class DictationStore: Sendable {
    /// The app group on iPhone, the app's own storage on the Watch or when the group is missing.
    public static let shared: DictationStore = {
        let group = DictationNames.appGroup
        let container = group.flatMap { FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: $0) }
        return DictationStore(
            folder: (container ?? URL.applicationSupportDirectory).appending(path: DictationNames.folder),
            suite: container == nil ? nil : group, vault: KeychainVault())
    }()

    /// History lines kept, newest first.
    public static let longestHistory = 50
    /// Seconds after which the kept recording and the last text are dropped.
    public static let longestKept: TimeInterval = 3_600

    public let folder: URL
    private let suite: String?
    private let vault: any KeyVault

    /// `suite` names the shared preferences; null means the app's own.
    public init(folder: URL, suite: String?, vault: any KeyVault) {
        self.folder = folder
        self.suite = suite
        self.vault = vault
    }

    // MARK: Key

    public var keyState: KeyState { vault.read() }
    /// Saves without asking Groq. A person's new key goes through `DictationEngine.saveKey`.
    public func saveKey(_ key: String) throws {
        try vault.save(key)
        clearCooldowns()
        changed()
    }
    /// Also deletes the kept recording.
    public func removeKey() throws {
        try vault.remove()
        clearCooldowns()
        discardKept()
        changed()
    }

    // MARK: Settings

    private var preferences: UserDefaults { suite.flatMap { UserDefaults(suiteName: $0) } ?? .standard }

    /// Turning history off also does what `clearHistory` does.
    public var settings: DictationSettings {
        get {
            preferences.data(forKey: DictationNames.settingsKey)
                .flatMap { try? JSONDecoder().decode(DictationSettings.self, from: $0) } ?? DictationSettings()
        }
        set {
            var new = newValue
            new.ownInstructions = String(new.ownInstructions.prefix(DictationSettings.longestInstructions))
            let turnedOff = settings.keepsHistory && !new.keepsHistory
            preferences.set(try? JSONEncoder().encode(new), forKey: DictationNames.settingsKey)
            if turnedOff { clearHistory() }
            changed()
        }
    }

    // MARK: Limits

    /// Whether Groq's limit on this model still lasts. Kept here because the keyboard's process ends often.
    /// Only the model's name and a time are saved.
    func isCoolingDown(_ model: String, now: Date = Date()) -> Bool {
        guard let until = preferences.object(forKey: DictationNames.cooldownKey + model) as? Date else { return false }
        // Further off than any limit: the clock was changed.
        return until > now && until.timeIntervalSince(now) <= DictationCooldown.longest
    }
    func coolDown(_ model: String, seconds: TimeInterval, now: Date = Date()) {
        preferences.set(now.addingTimeInterval(seconds), forKey: DictationNames.cooldownKey + model)
    }
    /// Another key has limits of its own.
    private func clearCooldowns() {
        for model in DictationEngine.speechModels + DictationCleanup.models {
            preferences.removeObject(forKey: DictationNames.cooldownKey + model)
        }
    }

    // MARK: Insert last

    /// The text not used yet, for at most an hour. `DictationEngine.write` puts it here.
    public var last: SavedText? {
        read(SavedText.self, DictationNames.lastFile).flatMap { Self.old($0.at, Date()) ? nil : $0 }
    }
    /// Call once the text is in a field.
    public func useLast() {
        delete(DictationNames.lastFile)
        changed()
    }

    /// Puts back a text another one took the place of. It is in the history already.
    public func putBackLast(_ text: SavedText) {
        locked { _ = write(text, DictationNames.lastFile) }
        changed()
    }

    // MARK: History

    /// Newest first. Empty unless the person turned it on.
    public var history: [SavedText] {
        settings.keepsHistory ? read([SavedText].self, DictationNames.historyFile) ?? [] : []
    }
    public func deleteHistory(_ id: UUID) {
        locked {
            let rest = (read([SavedText].self, DictationNames.historyFile) ?? []).filter { $0.id != id }
            write(rest, DictationNames.historyFile)
        }
        changed()
    }
    /// Lists words that went nowhere, so they are not lost. The last text stays.
    public func listInHistory(_ text: String) {
        guard settings.keepsHistory else { return }
        locked { list(SavedText(text: text, at: Date())) }
        changed()
    }
    private func list(_ line: SavedText) {
        let before = read([SavedText].self, DictationNames.historyFile) ?? []
        write(Array(([line] + before).prefix(Self.longestHistory)), DictationNames.historyFile)
    }
    /// Also deletes the kept recording and the last text.
    public func clearHistory() {
        locked {
            delete(DictationNames.historyFile)
            delete(DictationNames.lastFile)
            deleteKept()
        }
        changed()
    }

    /// Makes a finished text the last one, and adds it to the history when that is on.
    public func save(_ text: String, heard: String? = nil) {
        locked { _ = keep(text, heard: heard) }
        changed()
    }

    /// Saves a text the app has put in its own field. It takes the place of the app's text before it, but the
    /// keyboard's text that still waits stays, in front.
    public func saveFromApp(_ text: String, heard: String? = nil) {
        locked { _ = keep(text, heard: heard, after: last.map { $0.waited ?? $0.text } ?? "") }
        changed()
    }

    /// Saves the text of the kept recording that began at `startedAt`, then deletes that recording. When the
    /// other process finished or discarded it meanwhile, nothing is saved. A newer recording stays.
    func finishKept(_ text: String, heard: String?, startedAt: Date?) {
        locked {
            let now = kept?.startedAt
            if startedAt != nil, now == nil { return }
            if keep(text, heard: heard), now == startedAt { deleteKept() }
        }
        changed()
    }

    /// False when the text could not be written, so the recording must stay. Call inside `locked`.
    private func keep(_ text: String, heard: String?, after waited: String? = nil) -> Bool {
        // All of it was taken back: there is nothing to insert or to list, and the text before it stays.
        if text.isEmpty { return true }
        var saved = SavedText(text: text, at: Date())
        if settings.keepsHistory {
            var line = saved
            line.heard = heard == text ? nil : heard
            list(line)
        }
        if let waited {
            saved.waited = waited
            if !waited.isEmpty { saved.text = waited + " " + text }
        }
        return write(saved, DictationNames.lastFile)
    }

    // MARK: Kept recording

    public var keptSound: URL { folder.appending(path: DictationNames.keptSoundFile) }
    public var kept: KeptRecording? {
        read(KeptRecording.self, DictationNames.keptFile).flatMap { Self.old($0.startedAt, Date()) ? nil : $0 }
    }
    /// Drops the one before, marks a new one as listening, and returns the empty file for its sound.
    public func beginKept() throws -> URL {
        try makeFolder()
        let begun = locked {
            deleteKept()
            return FileManager.default.createFile(
                atPath: keptSound.path, contents: nil,
                attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication])
                && write(KeptRecording(stage: .listening, seconds: 0, startedAt: Date()), DictationNames.keptFile)
        }
        changed()
        guard begun else { throw DictationProblem.failed }
        Self.leaveOutOfBackups(keptSound)
        return keptSound
    }
    /// The person pressed Done, or the sound was cut off after `seconds`.
    public func updateKept(_ stage: KeptRecording.Stage, seconds: Double) {
        locked {
            guard var kept = read(KeptRecording.self, DictationNames.keptFile) else { return }
            kept.stage = stage
            kept.seconds = seconds
            write(kept, DictationNames.keptFile)
        }
        changed()
    }
    public func discardKept() {
        locked { deleteKept() }
        changed()
    }
    private func deleteKept() {
        delete(DictationNames.keptFile)
        delete(DictationNames.keptSoundFile)
        // The speech model's copy of it, when iOS ended the process that made it.
        let files = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? []
        for file in files where file.pathExtension == "wav" { try? FileManager.default.removeItem(at: file) }
    }

    // MARK: Speech on the iPhone

    public var phoneModelFolder: URL { folder.appending(path: DictationNames.phoneModelFolder) }
    /// Every file is there and checked.
    public var hasPhoneModel: Bool {
        FileManager.default.fileExists(atPath: phoneModelFolder.appending(path: DictationNames.phoneModelMark).path)
    }

    /// Bytes iOS lets the keyboard use, as the keyboard measured it. Null until it has.
    public var keyboardRoom: Int? { preferences.object(forKey: DictationNames.keyboardRoomKey) as? Int }
    public func noteKeyboardRoom(_ bytes: Int) {
        // It changes by a few bytes each time, and each change redraws the app's screen.
        let megabytes = bytes / 1_048_576 * 1_048_576
        guard megabytes != keyboardRoom else { return }
        preferences.set(megabytes, forKey: DictationNames.keyboardRoomKey)
        changed()
    }

    /// How often in a row the keyboard began this work and never ended it.
    func unfinished(_ work: PhoneWork) -> Int { read(Int.self, work.rawValue + ".json") ?? 0 }
    func begin(_ work: PhoneWork) { write(unfinished(work) + 1, work.rawValue + ".json") }
    func end(_ work: PhoneWork) { delete(work.rawValue + ".json") }
    /// Forgets the last `begin`, and none before it.
    func takeBack(_ work: PhoneWork) {
        let before = unfinished(work) - 1
        if before > 0 { write(before, work.rawValue + ".json") } else { end(work) }
    }

    /// Bytes of the copies iOS compiled of the model, for the app and the keyboard together.
    public var compiledBytes: Int {
        [DictationNames.appCompiledKey, DictationNames.keyboardCompiledKey]
            .reduce(0) { $0 + preferences.integer(forKey: $1) }
    }
    /// What one of the two measured. Null or less than a megabyte: it has none.
    public func noteCompiled(_ bytes: Int?, keyboard: Bool) {
        let key = keyboard ? DictationNames.keyboardCompiledKey : DictationNames.appCompiledKey
        // Whole megabytes, as they are shown: each change redraws the app's screen.
        let kept = (bytes ?? 0) / 1_000_000 * 1_000_000
        guard kept != preferences.integer(forKey: key) else { return }
        if kept > 0 { preferences.set(kept, forKey: key) } else { preferences.removeObject(forKey: key) }
        changed()
    }

    // MARK: Housekeeping

    /// Set only by the keyboard, which can write here only with Full Access.
    public var keyboardSeenAt: Date? { preferences.object(forKey: DictationNames.keyboardSeenKey) as? Date }
    public func markKeyboardSeen() {
        preferences.set(Date(), forKey: DictationNames.keyboardSeenKey)
        changed()
    }
    /// Call when the keyboard or the app opens: iOS runs nothing of ours on a timer.
    public func dropOldThings(now: Date = Date()) {
        let dropped = locked {
            let kept = read(KeptRecording.self, DictationNames.keptFile).map { Self.old($0.startedAt, now) } ?? false
            let last = read(SavedText.self, DictationNames.lastFile).map { Self.old($0.at, now) } ?? false
            if kept { deleteKept() }
            if last { delete(DictationNames.lastFile) }
            return kept || last
        }
        if dropped { changed() }
        // Sound an ended process left behind: a recording without its mark, a half-made upload, or the model's copy.
        let files = (try? FileManager.default.contentsOfDirectory(
            at: folder, includingPropertiesForKeys: [.contentModificationDateKey])) ?? []
        // A model of another version, which nothing else would delete.
        for file in files where file.lastPathComponent.hasPrefix("parakeet-")
            && file.lastPathComponent != DictationNames.phoneModelFolder {
            try? FileManager.default.removeItem(at: file)
        }
        let marked = FileManager.default.fileExists(atPath: folder.appending(path: DictationNames.keptFile).path)
        for file in files where ["m4a", "wav"].contains(file.pathExtension) || (file.pathExtension == "pcm" && !marked) {
            let changedAt = try? file.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate
            if let changedAt, Self.old(changedAt, now) { try? FileManager.default.removeItem(at: file) }
        }
    }

    // MARK: Files

    /// One change at a time, over all threads and both processes. Never call it inside itself. After a second it
    /// goes on without the lock: saving a text matters more.
    private func locked<Value>(_ change: () -> Value) -> Value {
        try? makeFolder()
        let file = open(folder.appending(path: "lock").path, O_CREAT | O_RDWR | O_CLOEXEC, 0o600)
        guard file >= 0 else { return change() }
        defer { close(file) }
        for _ in 0..<500 {
            if flock(file, LOCK_EX | LOCK_NB) == 0 { break }
            usleep(2_000)
        }
        return change()
    }

    private static func old(_ date: Date, _ now: Date) -> Bool { now.timeIntervalSince(date) > longestKept }

    func makeFolder() throws {
        try FileManager.default.createDirectory(
            at: folder, withIntermediateDirectories: true,
            attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication])
        Self.leaveOutOfBackups(folder)
    }

    private static func leaveOutOfBackups(_ url: URL) {
        var url = url
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? url.setResourceValues(values)
    }

    private func read<Value: Decodable>(_ type: Value.Type, _ name: String) -> Value? {
        (try? Data(contentsOf: folder.appending(path: name)))
            .flatMap { try? JSONDecoder().decode(type, from: $0) }
    }

    @discardableResult
    private func write(_ value: some Encodable, _ name: String) -> Bool {
        do {
            try makeFolder()
            let url = folder.appending(path: name)
            try JSONEncoder().encode(value)
                .write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            Self.leaveOutOfBackups(url)
            return true
        } catch {
            return false
        }
    }

    private func delete(_ name: String) {
        try? FileManager.default.removeItem(at: folder.appending(path: name))
    }

    private func changed() {
        CFNotificationCenterPostNotification(
            CFNotificationCenterGetDarwinNotifyCenter(),
            CFNotificationName(DictationNames.changedNotification as CFString), nil, nil, true)
    }
}
