import Foundation
import Observation

/// What a dictation gave back: the text, and why plain words were used if they were.
struct Heard: Equatable {
    var text: String
    var notice: String? = nil
    /// All of it was taken back, or only fillers were said: what was said, for "Use plain words". `text` is empty.
    var plainWords: String? = nil
}

/// A recording that ended without Done being tapped.
nonisolated enum RecordingEnd: Equatable {
    case timeLimit, cutOff

    /// Under the engine's 300 seconds, so a full recording is never refused as too long.
    static let longest: TimeInterval = 295

    /// Nil while it still records. A recorder that stopped early was cut off, as by a call.
    static func of(recording: Bool, after elapsed: Duration) -> RecordingEnd? {
        if recording { return nil }
        return elapsed >= .seconds(longest - 1) ? .timeLimit : .cutOff
    }

    var notice: String {
        switch self {
        case .timeLimit: "Stopped at the 5 minute limit."
        case .cutOff: "The recording was cut off."
        }
    }
}

extension Tone {
    /// The name the phone's Dictation tab shows.
    nonisolated var name: String {
        switch self {
        case .formal: "Formal"
        case .clean: "Clean"
        case .casual: "Casual"
        case .short: "Short"
        case .exact: "Exact words"
        case .own: "My own instructions"
        }
    }

    /// The shorter name beside "Listening" on the Watch, as the keyboard's tone button has it.
    nonisolated var shortName: String { self == .own ? "My own" : name }
}

extension PlainReason {
    /// Shown beside the text when the tone asked for clean-up and plain words were used instead.
    nonisolated var notice: String {
        switch self {
        case .cleanupSlow: "Plain words used: clean-up was slow."
        case .cleanupLimit: "Plain words used: Groq’s limit is reached."
        case .cleanupFailed: "Plain words used: clean-up didn’t work."
        // Only with speech on the iPhone, which the Watch never uses.
        case .cleanupOffline: "Plain words used: no internet."
        }
    }
}

extension DictationProblem {
    /// Plain words for the prompt screen.
    nonisolated var watchMessage: String {
        switch self {
        case .noKey: "Add your Groq key in the Dictation tab of MeshRouter on your iPhone."
        case .keyUnreadable: "Your Groq key can’t be read right now. Try again."
        case .badKey: "Groq refused your key. Replace it in MeshRouter on your iPhone."
        case .offline: "No internet. Try again."
        case .lost: "The connection broke. Try another network."
        case .blocked: "Groq blocked this. Turn off your VPN or check your key’s permissions."
        case .slow: "Groq took too long. Try again."
        case .limit(let seconds?): "Groq’s limit is reached. Try again in \(DictationProblem.wait(seconds))."
        case .limit(nil): "Groq’s limit is reached. Try again later."
        case .heardNothing, .tooShort: "Didn’t hear anything."
        case .tooLong: "This recording is too long. The limit is 5 minutes."
        // The last four only with speech on the iPhone, which the Watch never uses.
        case .failed, .modelMissing, .keyboardTooSmall, .modelStopped, .languageNotOnPhone:
            "That didn’t work. Try again."
        }
    }
}

/// The buttons under a prompt, top to bottom. The first is the white one.
nonisolated enum PromptButton: Equatable {
    case send, tryAgain, writeAgain, speakAgain

    /// With text already there, sending it comes first, and the kept sound only adds to it.
    static func under(canRetry: Bool, isEmpty: Bool) -> [PromptButton] {
        if !canRetry { return [.send, .speakAgain] }
        return isEmpty ? [.tryAgain, .speakAgain] : [.send, .writeAgain, .speakAgain]
    }
}

/// Transient microphone and recording messages shown on the prompt screen.
nonisolated struct PromptNotices: Equatable {
    var cut: String?
    var notice: String?
    var problem: String?
    /// Offered beside "Nothing to write."
    var plainWords: String?
    /// Whether `plainWords` join the text, or take its place as the words of Speak again do.
    var joinsText = true
    /// True when `problem` came from microphone access being denied in Settings.
    var microphoneDenied = false

    mutating func clearAll() {
        cut = nil
        notice = nil
        problem = nil
        plainWords = nil
        joinsText = true
        microphoneDenied = false
    }

    /// Not a problem: clean-up left nothing of what was said.
    mutating func showNothingToWrite(_ said: String, joinsText: Bool) {
        notice = "Nothing to write."
        plainWords = said
        self.joinsText = joinsText
    }

    /// The text after "Use plain words".
    func usingPlainWords(in text: String) -> String {
        guard let plainWords else { return text }
        return joinsText ? Dictation.adding(plainWords, to: text) : plainWords
    }

    mutating func showProblem(_ message: String?, microphoneDenied: Bool = false) {
        problem = message
        self.microphoneDenied = message != nil && microphoneDenied
    }

    /// Typing clears a failure; emptying the text with no retryable sound also clears recording notes.
    mutating func textChanged(isEmpty: Bool, canRetry: Bool) {
        problem = nil
        microphoneDenied = false
        if plainWords != nil {
            plainWords = nil
            joinsText = true
            notice = nil
        }
        if isEmpty, !canRetry {
            cut = nil
            notice = nil
        }
    }

    /// Returning from Settings after allowing the microphone clears the permission message.
    mutating func becameActive(microphoneGranted: Bool) {
        if microphoneGranted, microphoneDenied {
            problem = nil
            microphoneDenied = false
        }
    }
}

/// The Watch's copy of the Groq key and settings from the iPhone, and the voice prompt's way to write speech down.
@MainActor
@Observable
final class Dictation {
    static let shared = Dictation()
    /// What the prompt records into. One name, so there is never more than one.
    static let recordingFile = FileManager.default.temporaryDirectory.appending(path: "prompt.m4a")

    @ObservationIgnored let recording: URL
    /// A finished recording waits here until there is text, so it survives the app ending. iOS may empty the
    /// temporary folder.
    @ObservationIgnored private let finished: URL
    /// How long a dictation without a key waits for the iPhone to give one.
    @ObservationIgnored var phoneWait = Duration.seconds(2)
    @ObservationIgnored private var keyRefused = false
    /// Whether the website may write speech down when there is no key. `Model` knows who is signed in.
    @ObservationIgnored var asksWebsite: () -> Bool = { true }
    /// While signed out nothing is asked of the iPhone and nothing from it is kept.
    @ObservationIgnored private var signedOut: Bool
    @ObservationIgnored private let store: DictationStore
    @ObservationIgnored private let engine: any DictationWriting
    @ObservationIgnored private let gate: Gate

    private(set) var settings: DictationSettings
    private(set) var key: KeyState
    /// The last dictation failed and its sound is still here for Try again.
    private(set) var canRetry = false
    /// The sound is being written down, or was when the prompt closed: nobody decided about it yet.
    @ObservationIgnored private var isWriting = false
    /// The app ended or the prompt was left before the text arrived, and a finished recording is still here. The
    /// next prompt offers it.
    private(set) var hasLeftOver = false

    init(
        store: DictationStore = .shared, engine: any DictationWriting = DictationEngine.shared, gate: Gate = .shared,
        recording: URL = Dictation.recordingFile,
        signedOut: Bool = Dictation.isSignedOut(.standard, .shared)
    ) {
        self.store = store
        self.engine = engine
        self.gate = gate
        settings = store.settings
        key = store.keyState
        self.recording = recording
        finished = store.folder.appending(path: "prompt.m4a")
        self.signedOut = signedOut
        // Cut off before Done: such a file may not even open.
        try? FileManager.default.removeItem(at: recording)
        store.useLast()
        store.dropOldThings(now: .now)
        // The app may have ended halfway through a sign-out.
        if signedOut { signOut() } else { hasLeftOver = isFresh(now: .now) }
    }

    /// Signed out of the website, and with no computer from the iPhone that needs the key too.
    static func isSignedOut(_ store: UserDefaults, _ direct: Direct) -> Bool {
        store.bool(forKey: "signedOut") && (direct.vault.read() ?? []).isEmpty
    }

    /// Removes the key, the tone and other settings, the last text and the sound.
    func signOut() {
        signedOut = true
        keyRefused = false
        try? store.removeKey()
        store.settings = DictationSettings()
        discard()
        settings = store.settings
        key = store.keyState
    }

    func signedIn() async {
        guard signedOut else { return }
        signedOut = false
        await sync()
    }

    /// With a key the shared engine writes speech down in the saved tone. Without one the gate does, as before.
    var usesEngine: Bool {
        if case .none = key { return false }
        return true
    }

    /// The tone in use, in short, shown beside "Listening" on the prompt screen. Nil with the gate, which has no tone.
    var toneName: String? { usesEngine ? settings.tone.shortName : nil }

    /// What the prompt screen says for a failure it knows more about than `Model` does, else nil.
    nonisolated static func words(for error: Error) -> String? {
        switch error {
        case let problem as DictationProblem: problem.watchMessage
        // No key on the Watch and none on the gate: only a key on the iPhone helps.
        case GateError.refused("voice_unavailable"): DictationProblem.noKey.watchMessage
        case GateError.signedOut: "You’re signed out. Close this to sign in again."
        default: nil
        }
    }

    /// Words written later join what is already there, and never take its place.
    nonisolated static func adding(_ heard: String, to text: String) -> String {
        let before = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return before.isEmpty ? heard : before + " " + heard
    }

    /// The same sound would only fail the same way.
    nonisolated private static func isFinal(_ error: Error) -> Bool {
        switch error {
        case DictationProblem.heardNothing, DictationProblem.tooShort, DictationProblem.tooLong, DictationProblem.noKey: true
        case GateError.refused("voice_unavailable"), GateError.refused("too_large"): true
        default: error is CancellationError
        }
    }

    /// Asks the iPhone when it is near and keeps what it says. A phone that is away or can't answer changes nothing.
    func sync() async {
        guard !signedOut, let answer = await PhoneLink.shared.dictation() else { return }
        receive(answer)
    }

    /// Takes the iPhone's answer. Only `removed` deletes the Watch's key; `unreadable`, an unknown answer or an empty one keeps it.
    func receive(_ answer: PhoneDictation?) {
        // An answer asked for before a sign-out can still come in after it.
        guard !signedOut else { return }
        switch answer {
        case .key(let newKey, let newSettings):
            // The same answer comes often: the Keychain is written only for a new key.
            if store.keyState != .key(newKey) { try? store.saveKey(newKey) }
            // History stays on the iPhone: the Watch could neither show nor delete its own.
            var mine = newSettings
            mine.keepsHistory = false
            store.settings = mine
        case .removed:
            try? store.removeKey()
        case .unreadable, nil:
            break
        }
        settings = store.settings
        key = store.keyState
    }

    /// Opens the connection to Groq before Done, so the speech has less to wait for.
    func warm() {
        if usesEngine { engine.warm() }
    }

    /// Writes the sound down, and deletes it only once there is text. After a failure it stays for Try again.
    func transcribe(_ recording: URL) async throws -> Heard {
        canRetry = false
        hasLeftOver = false
        isWriting = true
        // Closing the prompt cancels this, before or after it says so. The sound then stays for the next one.
        defer { if !Task.isCancelled { isWriting = false } }
        // The phone may have a key by now, or a new one for the key Groq refused.
        if !usesEngine || keyRefused { await askPhone() }
        try Task.checkCancellation()
        keyRefused = false
        do {
            let heard = try await write(recording)
            // Nobody is left to see the text.
            try Task.checkCancellation()
            if !heard.text.isEmpty || heard.plainWords != nil { try? FileManager.default.removeItem(at: recording) }
            return heard
        } catch {
            keyRefused = error as? DictationProblem == .badKey
            canRetry = !Self.isFinal(error) && FileManager.default.fileExists(atPath: recording.path)
            throw error
        }
    }

    /// Lets the sound go: on Speak again, Discard, Send and sign-out.
    func discard() {
        canRetry = false
        hasLeftOver = false
        isWriting = false
        store.useLast()
        try? FileManager.default.removeItem(at: recording)
        try? FileManager.default.removeItem(at: finished)
    }

    /// The prompt was left. A finished recording that nobody decided about, that was still being written down, or
    /// that Try again may still write down, is offered next time.
    func promptClosed() {
        if canRetry || isWriting { hasLeftOver = isFresh(now: .now) }
        if !hasLeftOver { discard() }
    }

    /// Done was tapped: from here on the sound is kept until there is text, in a folder that is in no backup.
    func keepRecording() {
        guard FileManager.default.fileExists(atPath: recording.path) else { return }
        try? store.makeFolder()
        try? FileManager.default.removeItem(at: finished)
        // Where it can't be moved it is written down from where it is.
        try? FileManager.default.moveItem(at: recording, to: finished)
    }

    /// The sound to write down.
    var sound: URL { FileManager.default.fileExists(atPath: finished.path) ? finished : recording }

    /// Whether to ask about a left-over recording before listening. After an hour it goes.
    func offersLeftOver(now: Date = .now) -> Bool {
        if hasLeftOver, !isFresh(now: now) { discard() }
        return hasLeftOver
    }

    private func isFresh(now: Date) -> Bool {
        let file = URL(filePath: finished.path)
        guard let at = try? file.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate
        else { return false }
        return now.timeIntervalSince(at) <= DictationStore.longestKept
    }

    /// An answer that comes after `phoneWait` is still kept.
    private func askPhone() async {
        _ = try? await answer(within: phoneWait) { done in
            Task {
                await sync()
                done(.success(()))
            }
        }
    }

    private func write(_ recording: URL) async throws -> Heard {
        switch store.keyState {
        case .none:
            // Signed out of the website, with one's own computers only: a key helps, and signing in again is not needed.
            guard asksWebsite() else { throw GateError.refused("voice_unavailable") }
            return Heard(text: try await gate.transcribe(recording))
        case .key, .unreadable:
            let result = try await engine.write(recording, evenIfQuiet: false, onStage: nil)
            return Heard(
                text: result.text, notice: result.plainBecause?.notice,
                plainWords: result.text.isEmpty && !result.heard.isEmpty ? result.heard : nil)
        }
    }

    /// The Watch has no Insert last, so the saved text is let go as soon as it is on the screen.
    func textShown() {
        store.useLast()
    }
}
