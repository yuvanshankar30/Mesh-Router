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

/// Speech to text on this iPhone: when it may run, one thing at a time, and how long the model and the copies iOS
/// compiles of it are kept. Nothing here uses the network.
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
    private let caches: URL
    /// Differs after an install or an iOS update, when iOS compiles the model again.
    private let install: String
    /// How long a loaded model stays after the last words.
    let idle: Duration
    /// And after a load that no recording has followed yet. Longer than the longest recording.
    let unused: Duration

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
        /// `prepare` announced a recording that has not come yet.
        var isExpected = false
        /// Unloads the model when its time is up.
        var rest: Task<Void, Never>?
        /// The last work on the compiled copies, so the next waits for it.
        var copies: Task<Void, Never>?
        var whenClosed: (@Sendable () -> Void)?
    }
    private let state = OSAllocatedUnfairLock(initialState: State())

    public init(
        store: DictationStore, model: any PhoneModel, isKeyboard: Bool, caches: URL = PhoneSpeech.ownCaches,
        install: String = PhoneSpeech.thisInstall, idle: Duration? = nil, unused: Duration = .seconds(310)
    ) {
        self.store = store
        self.model = model
        self.isKeyboard = isKeyboard
        self.caches = caches
        self.install = install
        self.idle = idle ?? .seconds(isKeyboard ? 30 : 120)
        self.unused = unused
        tidy()
    }

    /// The caches folder of this process. A Mac's is shared with other programs, and only tests run this there.
    public static var ownCaches: URL {
        #if os(macOS) || targetEnvironment(macCatalyst)
        URL.temporaryDirectory.appending(path: "meshrouter-caches")
        #else
        URL.cachesDirectory
        #endif
    }

    /// The iOS build and where this install lies.
    public static var thisInstall: String {
        var size = 0
        sysctlbyname("kern.osversion", nil, &size, nil, 0)
        var build = [UInt8](repeating: 0, count: size)
        sysctlbyname("kern.osversion", &build, &size, nil, 0)
        return String(decoding: build.prefix { $0 != 0 }, as: UTF8.self) + "|" + Bundle.main.bundlePath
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

    /// A recording is about to start: loads now, so the words come sooner, and keeps the model while it goes on.
    /// Loads nothing when it is loaded, loading or not allowed.
    public func prepare() {
        reopened()
        finish(state.withLock { state in
            state.isExpected = true
            state.rest?.cancel()
            return state.hearing == 0 && state.isLoaded && rest(&state)
        })
        guard obstacle == nil else { return }
        _ = loading()
    }

    /// The person wants it once more after it was stopped.
    public func tryAgain() { PhoneWork.allCases.forEach(store.end) }

    /// Runs at each `closed`. The engine tells its text model with it.
    func whenClosed(_ action: (@Sendable () -> Void)?) { state.withLock { $0.whenClosed = action } }

    /// The keyboard closed, or the app went behind another. iOS may end the process now without a fault of ours.
    /// The model goes at once, or when what it is doing ends.
    public func closed() {
        let (running, unloads) = state.withLock { state -> (Set<PhoneWork>, Bool) in
            let running = isKeyboard && !state.isClosed ? state.running : []
            state.isClosed = true
            state.isExpected = false
            return (running, Self.letGo(&state))
        }
        state.withLock { $0.whenClosed }?()
        // Only the notes of this process. Those iOS left by ending an earlier one still count.
        running.forEach(store.takeBack)
        finish(unloads)
        tidy()
    }

    /// Gives the memory back, unless it is at work.
    public func drop() {
        finish(state.withLock { Self.letGo(&$0) })
    }

    /// Deletes the compiled copies once the model is gone. Never while it is loaded or loading.
    public func tidy() {
        state.withLock { state in
            guard state.loading == nil, !store.hasPhoneModel else { return }
            _ = Self.next(&state) { [store, caches, isKeyboard] in
                Self.deleteCopies(in: caches)
                UserDefaults.standard.removeObject(forKey: DictationNames.compiledForKey)
                store.noteCompiled(nil, keyboard: isKeyboard)
            }
        }
    }

    /// Marks an idle, loaded model as gone. True: the caller unloads it, with `finish`.
    private static func letGo(_ state: inout State) -> Bool {
        guard state.hearing == 0, state.isLoaded else { return false }
        state.isLoaded = false
        state.loading = nil
        state.rest?.cancel()
        return true
    }

    private func finish(_ unloads: Bool) {
        guard unloads else { return }
        model.unload()
        tidy()
    }

    /// The model has nothing to do now. After `closed` it goes at once, and true says so. Else it goes later.
    private func rest(_ state: inout State) -> Bool {
        if state.isClosed { return Self.letGo(&state) }
        state.rest?.cancel()
        let time = state.isExpected ? unused : idle
        state.rest = Task { [weak self] in
            guard (try? await Task.sleep(for: time)) != nil, let self else { return }
            // Cancelled under the same lock: what came meanwhile keeps the model.
            finish(self.state.withLock { Task.isCancelled ? false : Self.letGo(&$0) })
        }
        return false
    }

    // MARK: Compiled copies

    /// One thing at a time on the copies, off the caller's thread.
    private static func next(_ state: inout State, _ work: @escaping @Sendable () -> Void) -> Task<Void, Never> {
        let before = state.copies
        let task = Task.detached(priority: .utility) {
            await before?.value
            work()
        }
        state.copies = task
        return task
    }

    /// Where iOS puts what it compiles of a model for this process. What it keeps for the Neural Engine is out of reach.
    private static func copies(in caches: URL) -> [URL] {
        let name = "com.apple.e5rt.e5bundlecache"
        let own = Bundle.main.bundleIdentifier ?? ProcessInfo.processInfo.processName
        return [caches.appending(path: name), caches.appending(path: own).appending(path: name)]
    }

    private static func deleteCopies(in caches: URL) {
        for folder in copies(in: caches) { try? FileManager.default.removeItem(at: folder) }
    }

    /// Bytes the copies take on disk.
    private static func size(in caches: URL) -> Int {
        let key = URLResourceKey.totalFileAllocatedSizeKey
        var bytes = 0
        for folder in copies(in: caches) {
            let files = FileManager.default.enumerator(at: folder, includingPropertiesForKeys: [key])
            while let file = files?.nextObject() as? URL {
                bytes += (try? file.resourceValues(forKeys: [key]))?.totalFileAllocatedSize ?? 0
            }
        }
        return bytes
    }

    // MARK: Words

    public func hear(_ sound: URL, language: String?) async throws -> String {
        reopened()
        if let obstacle = obstacle(for: language) { throw obstacle }
        let work = state.withLock { state in
            let before = state.last
            state.hearing += 1
            state.isExpected = false
            state.rest?.cancel()
            let next = Task { [self] () throws -> String in
                defer {
                    finish(self.state.withLock { state in
                        state.hearing -= 1
                        return state.hearing == 0 && state.isLoaded && rest(&state)
                    })
                }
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
            // iOS compiles again after an install or an update anyway, so only one set of copies is ever kept.
            let cleared = Self.next(&state) { [caches, install] in
                guard UserDefaults.standard.string(forKey: DictationNames.compiledForKey) != install else { return }
                Self.deleteCopies(in: caches)
                UserDefaults.standard.set(install, forKey: DictationNames.compiledForKey)
            }
            let loading = Task { [self] in
                await cleared.value
                do {
                    try await noted(.loading) { try await model.load(from: folder) }
                    finish(self.state.withLock { state in
                        state.isLoaded = true
                        _ = Self.next(&state) { [store, caches, isKeyboard] in
                            store.noteCompiled(Self.size(in: caches), keyboard: isKeyboard)
                        }
                        return state.hearing == 0 && rest(&state)
                    })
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

    /// The keyboard is back: notes again what still runs from before it closed, and keeps the model for it as
    /// before. Loads nothing.
    func reopened() {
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
