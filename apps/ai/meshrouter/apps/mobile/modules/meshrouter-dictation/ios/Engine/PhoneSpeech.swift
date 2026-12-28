import Foundation
import os

/// The speech model on the iPhone. `apps/local-speech` is the real one, tests bring a fake. The Engine never
/// imports that package, because the Watch compiles the Engine too and has no such model.
public nonisolated protocol PhoneModel: Sendable {
    /// Loads the files in this folder. The first time takes up to a minute.
    func load(from folder: URL) async throws
    /// The words of a `.pcm` recording, as `DictationNames.keptSoundFile` says, or of any sound file.
    /// Empty when there were none.
    func hear(_ sound: URL, language: String?) async throws -> String
    func unload()
}

/// Speech to text on this iPhone: when it may run, and one thing at a time. Nothing here uses the network.
public nonisolated final class PhoneSpeech: Sendable {
    /// iOS ends a keyboard that uses more memory than its limit. The model needs this much of it.
    public static let neededRoom = 131 * 1_048_576
    /// Two in a row that never came back: iOS ended the process each time.
    static let longestRow = 2

    /// The languages Parakeet Ultra knows.
    public static let languages: Set<String> = [
        "bg", "cs", "da", "de", "el", "en", "es", "et", "fi", "fr", "hr", "hu", "it", "lt", "lv", "mt", "nl", "pl",
        "pt", "ro", "ru", "sk", "sl", "sv", "uk",
    ]
    /// Null, for a language it finds itself, is always fine.
    public static func knows(_ language: String?) -> Bool { language.map(languages.contains) ?? true }

    /// Whether a finished download may turn speech on the iPhone on by itself. Only when the keyboard has measured
    /// enough memory: else dictation there could stop working. A person can still choose it in the Dictation tab.
    public static func mayStartByItself(_ store: DictationStore) -> Bool {
        guard let room = store.keyboardRoom else { return false }
        return room >= neededRoom && knows(store.settings.language)
    }

    private let store: DictationStore
    private let model: any PhoneModel
    private let isKeyboard: Bool

    private struct State {
        var loading: Task<Void, any Error>?
        var isLoaded = false
        /// The last thing asked of the model, so the next waits for it.
        var last: Task<String, any Error>?
        /// Recordings heard now or waiting for it.
        var hearing = 0
        var running: Set<PhoneWork> = []
        /// Between `closed` and the next use, nothing is noted: iOS may end the process then, and that is no fault.
        var isClosed = false
    }
    private let state = OSAllocatedUnfairLock(initialState: State())

    public init(store: DictationStore, model: any PhoneModel, isKeyboard: Bool) {
        self.store = store
        self.model = model
        self.isKeyboard = isKeyboard
    }

    /// Why it can't be used now, with the language chosen now, or null.
    public var obstacle: DictationProblem? { obstacle(for: store.settings.language) }

    private func obstacle(for language: String?) -> DictationProblem? {
        if !Self.knows(language) { return .languageNotOnPhone }
        if !store.hasPhoneModel { return .modelMissing }
        if isKeyboard, let room = store.keyboardRoom, room < Self.neededRoom { return .keyboardTooSmall }
        // Only the keyboard starts by itself, on a recording it still has. In the app a person asks each time.
        if isKeyboard, state.withLock({ $0.running.isEmpty }),
           PhoneWork.allCases.contains(where: { store.unfinished($0) >= Self.longestRow }) {
            return .modelStopped
        }
        return nil
    }

    /// False while the model is still loading.
    public var isReady: Bool { state.withLock { $0.isLoaded } }

    /// Starts loading, so the words come sooner. Does nothing when it is loaded, loading or not allowed.
    public func prepare() {
        reopened()
        guard obstacle == nil else { return }
        _ = loading()
    }

    /// The person wants it once more after it was stopped.
    public func tryAgain() { PhoneWork.allCases.forEach(store.end) }

    /// The keyboard closed, or the app went behind another. iOS may end the process now without a fault of ours.
    public func closed() {
        let running = state.withLock { state -> Set<PhoneWork> in
            defer { state.isClosed = true }
            return isKeyboard && !state.isClosed ? state.running : []
        }
        // Only the notes of this process. Those iOS left by ending an earlier one still count.
        running.forEach(store.takeBack)
    }

    /// Gives the memory back, unless it is at work.
    public func drop() {
        let unloads = state.withLock { state -> Bool in
            guard state.hearing == 0, state.isLoaded else { return false }
            state.isLoaded = false
            state.loading = nil
            return true
        }
        if unloads { model.unload() }
    }

    public func hear(_ sound: URL, language: String?) async throws -> String {
        reopened()
        if let obstacle = obstacle(for: language) { throw obstacle }
        let work = state.withLock { state in
            let before = state.last
            state.hearing += 1
            let next = Task { [self] () throws -> String in
                defer { self.state.withLock { $0.hearing -= 1 } }
                _ = await before?.result
                try Task.checkCancellation()
                if let obstacle = obstacle(for: language) { throw obstacle }
                try await loaded()
                let words = try await noted(.hearing) { try await model.hear(sound, language: language) }
                DictationLog.room("heard")
                return words
            }
            state.last = next
            return next
        }
        do {
            return try await withTaskCancellationHandler { try await work.value } onCancel: { work.cancel() }
        } catch let error as DictationProblem {
            throw error
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw DictationProblem.failed
        }
    }

    /// Waits for the model. Cancelling ends the wait at once, and the load goes on for the next recording.
    private func loaded() async throws {
        let loading = loading()
        let done = AsyncStream<Void> { done in
            Task {
                _ = await loading.result
                done.finish()
            }
        }
        for await _ in done {}
        // By now the file can be another recording's.
        try Task.checkCancellation()
        try await loading.value
    }

    private func loading() -> Task<Void, any Error> {
        state.withLock { state in
            if let loading = state.loading { return loading }
            let folder = store.phoneModelFolder
            let loading = Task { [self] in
                do {
                    try await noted(.loading) { try await model.load(from: folder) }
                    self.state.withLock { $0.isLoaded = true }
                    DictationLog.room("loaded")
                } catch {
                    self.state.withLock { $0.loading = nil }
                    throw error
                }
            }
            state.loading = loading
            return loading
        }
    }

    /// Leaves a note on disk while the model works. If iOS ends the process, the next one finds it. Loading and
    /// hearing count apart: a keyboard that loads well and always ends while hearing must be noticed too.
    private func noted<Value>(_ work: PhoneWork, _ body: () async throws -> Value) async throws -> Value {
        let notes = state.withLock { state -> Bool in
            state.running.insert(work)
            return isKeyboard && !state.isClosed
        }
        if notes { store.begin(work) }
        defer {
            if isKeyboard { store.end(work) }
            state.withLock { _ = $0.running.remove(work) }
        }
        return try await body()
    }

    /// Notes again what still runs from before the keyboard closed.
    private func reopened() {
        let running = state.withLock { state -> Set<PhoneWork> in
            defer { state.isClosed = false }
            return isKeyboard && state.isClosed ? state.running : []
        }
        for work in running { store.begin(work) }
    }
}

/// What the model may be doing when iOS ends the process.
nonisolated enum PhoneWork: String, CaseIterable, Sendable {
    case loading, hearing
}

/// What iOS lets this process use.
public nonisolated enum ProcessRoom {
    /// Bytes used now.
    public static var used: Int {
        var info = task_vm_info_data_t()
        var count = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<natural_t>.size)
        let result = withUnsafeMutablePointer(to: &info) {
            $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) {
                task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &count)
            }
        }
        return result == KERN_SUCCESS ? Int(info.phys_footprint) : 0
    }

    /// Bytes this process may use in all. Null where iOS sets no limit, as in the simulator and on a Mac.
    public static var limit: Int? {
        #if os(iOS) && !targetEnvironment(simulator) && !targetEnvironment(macCatalyst)
        let left = os_proc_available_memory()
        return left > 0 ? used + left : nil
        #else
        return nil
        #endif
    }
}
