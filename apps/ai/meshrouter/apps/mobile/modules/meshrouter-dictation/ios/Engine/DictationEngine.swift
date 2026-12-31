import Foundation
import os

/// The engine as the keyboard and the Watch see it, so their tests can bring a fake.
public nonisolated protocol DictationWriting: Sendable {
    /// The keyboard opened or the tone changed: opens the line to Groq if the next dictation needs it. Loads no model.
    func open()

    /// A recording is about to start: opens the connection to Groq without the key, or loads the iPhone's own model.
    /// Call at touch down.
    func warm()

    /// The tones that work now, in the order shown. Any other saved tone writes as Clean does.
    var tones: [Tone] { get }

    /// Why the iPhone can't write Casual and Short itself now. Null when it can, and when Groq writes the tones.
    var toneObstacle: ToneObstacle? { get }

    /// Turns a recording into text in the saved tone: `.pcm` as `DictationNames.keptSoundFile` says, or `.m4a`.
    /// Saves the text in the store before it returns, and then deletes the kept recording if that was `audio`.
    /// The text is empty, with `heard` filled and no `plainBecause`, when the speaker took all of it back or said
    /// only fillers: insert nothing and show no error. Then nothing is saved, and a text that waited still does.
    /// Always ends within its time limits. Throws `DictationProblem`, or `CancellationError` when its task is cancelled.
    func write(
        _ audio: URL, evenIfQuiet: Bool, onStage: (@Sendable (DictationStage) -> Void)?
    ) async throws -> DictationResult

    /// Cleans up words already heard once more, in the tone saved now. Saves nothing.
    func retone(_ heard: String) async throws -> DictationResult
}

public nonisolated extension DictationWriting {
    func open() { warm() }
    var tones: [Tone] { Tone.allCases }
    var toneObstacle: ToneObstacle? { nil }
}

/// With speech on the iPhone the recording stays there, and only its words go to Groq, for the tone. Without a key
/// nothing goes there: the iPhone cleans the words up itself.
/// Otherwise it sends only the recording, its words and the owner's own settings, and only to Groq.
/// Nothing here takes text from around the cursor, so no request can hold any.
public nonisolated final class DictationEngine: DictationWriting {
    public static let shared = DictationEngine(store: .shared, textModel: SystemText.model)
    /// Seconds. The recorder stops here and writes what it has.
    public static let longestRecording = 300.0

    /// FreeFlow's first choice: fewer wrong words. Turbo is a little faster.
    static let speechModels = ["whisper-large-v3", "whisper-large-v3-turbo"]

    public let store: DictationStore
    private let line: DictationLine
    /// Tests shrink the time limits with this.
    private let limitScale: Double
    private let phoneSpeech = OSAllocatedUnfairLock<PhoneSpeech?>(initialState: nil)
    /// The text model on this iPhone, for the tones the rules can't write.
    let phoneText: PhoneText?

    /// The speech model on this iPhone. The app and the keyboard set it as they start; the Watch never does.
    public var phone: PhoneSpeech? {
        get { phoneSpeech.withLock { $0 } }
        set {
            newValue?.whenClosed { [phoneText] in phoneText?.closed() }
            phoneSpeech.withLock { $0 = newValue }
        }
    }

    /// Tests bring a configuration whose `protocolClasses` answer in place of Groq, and a text model of their own.
    public init(
        store: DictationStore, configuration: URLSessionConfiguration = .ephemeral, limitScale: Double = 1,
        textModel: (any TextModel)? = nil, isKeyboard: Bool? = nil
    ) {
        self.store = store
        self.line = DictationLine(configuration, warmAgainAfter: 100 * limitScale)
        self.limitScale = limitScale
        self.phoneText = textModel.map { PhoneText(store: store, model: $0, limitScale: limitScale, isKeyboard: isKeyboard) }
    }

    public func warm() {
        let settings = store.settings
        if settings.speech == .phone {
            phone?.prepare()
            if store.keyState == .none, let phoneText, phoneText.canWrite(settings.tone, language: settings.language) {
                phoneText.prewarm()
            }
        }
        open()
    }

    public func open() {
        phone?.reopened()
        phoneText?.reopened()
        guard Self.needsGroq(store) else { return line.rest() }
        line.warm { [store] in Self.needsGroq(store) }
    }

    public var tones: [Tone] {
        let settings = store.settings
        if store.keyState != .none { return Tone.allCases }
        guard settings.speech == .phone else { return [] }
        return Tone.allCases.filter {
            [.formal, .clean, .exact].contains($0) || phoneText?.canWrite($0, language: settings.language) == true
        }
    }

    public var toneObstacle: ToneObstacle? {
        let settings = store.settings
        guard store.keyState == .none, settings.speech == .phone else { return nil }
        guard let phoneText else { return .noModel }
        return phoneText.obstacle(language: settings.language)
    }

    /// False when the next dictation stays on the iPhone, words included.
    private static func needsGroq(_ store: DictationStore) -> Bool {
        let settings = store.settings
        guard settings.speech == .phone else { return true }
        guard settings.tone != .exact, case .key = store.keyState else { return false }
        return true
    }

    /// Checks a new key with Groq and saves it unless it was refused or isn't Groq's.
    public func saveKey(_ key: String) async throws -> KeyCheck {
        let key = key.trimmingCharacters(in: .whitespacesAndNewlines)
        guard key.hasPrefix("gsk_"), key.count > 4,
              key.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "_" || $0 == "-") })
        else { return .notGroq }
        var check = KeyCheck.unchecked
        do {
            let request = DictationLine.authorized(DictationNames.groqModels, key: key)
            let (_, response) = try await line.send(request, limit: 8 * limitScale)
            DictationLog.status("key", response.statusCode)
            if response.statusCode == 200 { check = .works }
            if response.statusCode == 401 { return .refused }
        } catch is URLError {
            // Saved all the same: there may be no internet right now.
        }
        try store.saveKey(key)
        return check
    }

    public func write(
        _ audio: URL, evenIfQuiet: Bool = false, onStage: (@Sendable (DictationStage) -> Void)? = nil
    ) async throws -> DictationResult {
        // Read once, so that a change of settings meanwhile can't send a recording that should stay here.
        let settings = store.settings
        // Nothing is asked of Groq without a key. The iPhone's own model needs none.
        let groqKey = settings.speech == .groq ? try readKey() : nil
        let clock = ContinuousClock()
        let started = clock.now
        let ownRecording = Self.same(audio, store.keptSound)
        let recording = ownRecording ? store.kept?.startedAt : nil
        var times = StageTimes()

        var (heard, language, named) = if let groqKey {
            try await hearWithGroq(
                audio, evenIfQuiet: evenIfQuiet, key: groqKey, settings: settings, times: &times, onStage: onStage)
        } else {
            try await hearOnPhone(audio, evenIfQuiet: evenIfQuiet, settings: settings, times: &times, onStage: onStage)
        }

        // From here on both are the same.
        if language == "en", settings.tone != .exact { heard = DictationHeard.withoutFillers(heard) }
        let words = WordList(settings.words)
        let command = words.command(heard)
        heard = command ?? words.fix(heard)
        guard !heard.isEmpty else { throw DictationProblem.heardNothing }

        var result = DictationResult(text: heard, heard: heard)
        if settings.tone != .exact, command == nil {
            let cleanUpStarted = clock.now
            (result.text, result.plainBecause) = try await toned(
                heard, language: language, named: named, key: groqKey.map(KeyState.key) ?? store.keyState,
                settings: settings, onStage: onStage)
            times.cleanUp = Self.milliseconds(clock.now - cleanUpStarted)
        }

        try Task.checkCancellation()
        if ownRecording {
            store.finishKept(result.text, heard: heard, startedAt: recording)
        } else {
            store.saveFromApp(result.text, heard: heard)
        }
        times.total = Self.milliseconds(clock.now - started)
        result.times = times
        DictationLog.times(times)
        return result
    }

    /// `language` is what our own checks go by, `named` what the clean-up model is told.
    private typealias Words = (heard: String, language: String?, named: String?)

    private func hearWithGroq(
        _ audio: URL, evenIfQuiet: Bool, key: String, settings: DictationSettings, times: inout StageTimes,
        onStage: (@Sendable (DictationStage) -> Void)?
    ) async throws -> Words {
        let clock = ContinuousClock()
        let started = clock.now
        onStage?(.preparing)
        let sound = try await prepare(audio, evenIfQuiet: evenIfQuiet)
        times.preparing = Self.milliseconds(clock.now - started)

        onStage?(.speech)
        let speechStarted = clock.now
        let answer = try await hear(sound, key: key, settings: settings)
        times.speech = Self.milliseconds(clock.now - speechStarted)
        let language = settings.language ?? answer.languageCode
        return (answer.spoken(insisted: evenIfQuiet, prompt: WordList(settings.words).prompt), language, language)
    }

    /// Never asks Groq for speech, whatever goes wrong.
    private func hearOnPhone(
        _ audio: URL, evenIfQuiet: Bool, settings: DictationSettings, times: inout StageTimes,
        onStage: (@Sendable (DictationStage) -> Void)?
    ) async throws -> Words {
        guard let phone else { throw DictationProblem.modelMissing }
        let clock = ContinuousClock()
        let started = clock.now
        onStage?(.preparing)
        try await checkSound(audio, evenIfQuiet: evenIfQuiet)
        times.preparing = Self.milliseconds(clock.now - started)

        onStage?(.speech)
        let speechStarted = clock.now
        let heard = try await phone.hear(audio, language: settings.language)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        times.speech = Self.milliseconds(clock.now - speechStarted)
        // The model names no language, so the phone guesses it from the words.
        return (heard, settings.language ?? DictationLanguage.guess(heard, onPhone: true), settings.language)
    }

    public func retone(_ heard: String) async throws -> DictationResult {
        let clock = ContinuousClock()
        let started = clock.now
        let settings = store.settings
        let onPhone = settings.speech == .phone
        // Speech on the iPhone needs no key, and neither do its words.
        let key = onPhone ? store.keyState : .key(try readKey())
        var result = DictationResult(text: heard, heard: heard)
        if settings.tone != .exact, !WordList(settings.words).isCommand(heard) {
            // What the speech model said of the language is gone by now, so the phone guesses it.
            let language = settings.language ?? DictationLanguage.guess(heard, onPhone: onPhone)
            (result.text, result.plainBecause) = try await toned(
                heard, language: language, named: settings.language, key: key, settings: settings, isAskedFor: true, onStage: nil)
            result.times.cleanUp = Self.milliseconds(clock.now - started)
        }
        try Task.checkCancellation()
        result.times.total = Self.milliseconds(clock.now - started)
        return result
    }

    // MARK: Steps

    private func readKey() throws -> String {
        switch store.keyState {
        case .key(let key): key
        case .none: throw DictationProblem.noKey
        case .unreadable: throw DictationProblem.keyUnreadable
        }
    }

    private struct Sound: Sendable {
        var aac: Data
        var seconds: Double
    }

    /// Off the caller's thread. Every recording is checked for silence. A `.pcm` one is also boosted and made
    /// into AAC; any other keeps its sound as it is.
    private func prepare(_ audio: URL, evenIfQuiet: Bool) async throws -> Sound {
        let store = store
        let work = Task.detached(priority: .userInitiated) { () throws -> Sound in
            if audio.pathExtension.lowercased() != "pcm" {
                let data = try Data(contentsOf: audio)
                let seconds = DictationAudio.length(of: audio, bytes: data.count)
                try Self.check(seconds: data.isEmpty ? 0 : seconds)
                // A file that can't be read is sent: any doubt sends it.
                if !evenIfQuiet, (try? DictationAudio.measure(audio))?.silent == true {
                    throw DictationProblem.heardNothing
                }
                return Sound(aac: DictationAudio.compact(data), seconds: seconds)
            }
            let level = try DictationAudio.measure(audio)
            try Self.check(seconds: level.seconds)
            if level.silent, !evenIfQuiet { throw DictationProblem.heardNothing }
            try store.makeFolder()
            let m4a = store.folder.appending(path: "upload-\(UUID().uuidString).m4a")
            defer { try? FileManager.default.removeItem(at: m4a) }
            try DictationAudio.encode(audio, to: m4a, gain: level.gain)
            return Sound(aac: DictationAudio.compact(try Data(contentsOf: m4a)), seconds: level.seconds)
        }
        do {
            let sound = try await work.value
            try Task.checkCancellation()
            return sound
        } catch let problem as DictationProblem {
            throw problem
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw DictationProblem.failed
        }
    }

    /// Length and silence only: the model on the iPhone takes the recording as it is.
    private func checkSound(_ audio: URL, evenIfQuiet: Bool) async throws {
        let level: DictationAudio.Level
        do {
            level = try await Task.detached(priority: .userInitiated) { try DictationAudio.measure(audio) }.value
        } catch {
            throw DictationProblem.failed
        }
        try Task.checkCancellation()
        try Self.check(seconds: level.seconds)
        if level.silent, !evenIfQuiet { throw DictationProblem.heardNothing }
    }

    private static func check(seconds: Double) throws {
        if seconds < 0.3 { throw DictationProblem.tooShort }
        // The recorder stops at the limit; its last block may run a little over.
        if seconds > longestRecording + 5 { throw DictationProblem.tooLong }
    }

    /// One retry on a new connection for a lost, slow or broken one. The other model at a limit, a server error,
    /// or when this one is blocked or retired. A model at its limit goes last, but is never left out: the saved
    /// time may be wrong.
    private func hear(_ sound: Sound, key: String, settings: DictationSettings) async throws -> DictationHeard {
        let limit = (5 + sound.seconds / 10) * limitScale
        let limited = Self.speechModels.filter { store.isCoolingDown($0) }
        let models = Self.speechModels.filter { !limited.contains($0) } + limited
        var model = 0
        var retried = false
        var wait: Int?
        var atLimit = false
        var blocked = true
        while true {
            let response: HTTPURLResponse
            let data: Data
            do {
                let request = speechRequest(sound.aac, model: models[model], key: key, settings: settings)
                (data, response) = try await line.send(request, limit: limit)
            } catch let error as URLError {
                if Self.isOffline(error) {
                    throw DictationProblem.offline
                }
                if !retried {
                    retried = true
                    line.renew()
                    continue
                }
                throw error.code == .timedOut ? DictationProblem.slow : DictationProblem.lost
            }
            let status = response.statusCode
            DictationLog.status("speech", status)
            switch status {
            case 200:
                if let heard = try? JSONDecoder().decode(DictationHeard.self, from: data) { return heard }
                // An answer cut off on its way can arrive without an error.
                guard !retried else { throw DictationProblem.failed }
                retried = true
                line.renew()
            case 401:
                throw DictationProblem.badKey
            case 413:
                throw DictationProblem.tooLong
            default:
                if status == 429 {
                    atLimit = true
                    let seconds = DictationCooldown.wait(response)
                    store.coolDown(models[model], seconds: seconds ?? DictationCooldown.unknown)
                    wait = [wait, seconds.map { Int($0.rounded(.up)) }].compactMap { $0 }.min()
                }
                blocked = blocked && status == 403
                if model + 1 < models.count {
                    model += 1
                    continue
                }
                if atLimit { throw DictationProblem.limit(seconds: wait) }
                throw blocked ? DictationProblem.blocked : DictationProblem.failed
            }
        }
    }

    private func speechRequest(_ aac: Data, model: String, key: String, settings: DictationSettings) -> URLRequest {
        let boundary = "dictation-\(UUID().uuidString)"
        var body = Data()
        var fields = [("model", model), ("response_format", "verbose_json"), ("temperature", "0")]
        if let language = settings.language, !language.isEmpty { fields.append(("language", language)) }
        if let words = WordList(settings.words).prompt { fields.append(("prompt", words)) }
        for (name, value) in fields {
            body.append(Data(
                "--\(boundary)\r\nContent-Disposition: form-data; name=\"\(name)\"\r\n\r\n\(value)\r\n".utf8))
        }
        body.append(Data(
            "--\(boundary)\r\nContent-Disposition: form-data; name=\"file\"; filename=\"speech.m4a\"\r\nContent-Type: audio/mp4\r\n\r\n"
                .utf8))
        body.append(aac)
        body.append(Data("\r\n--\(boundary)--\r\n".utf8))
        var request = DictationLine.authorized(DictationNames.groqSpeech, key: key)
        request.httpMethod = "POST"
        request.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")
        request.httpBody = body
        return request
    }

    /// The words in the chosen tone, and why the tone is missing when it should be there. What the speaker took back
    /// is gone all the same: the rules on the iPhone take the place of a model that didn't answer.
    private func toned(
        _ heard: String, language: String?, named: String?, key: KeyState, settings: DictationSettings,
        isAskedFor: Bool = false, onStage: (@Sendable (DictationStage) -> Void)?
    ) async throws -> (String, PlainReason?) {
        if case .key(let key) = key {
            onStage?(.cleanUp)
            let (text, reason) = try await cleanUp(heard, language: language, named: named, key: key, settings: settings)
            guard let reason else { return (text, nil) }
            let clean = DictationRules.clean(heard, language: language)
            return (clean, clean.isEmpty ? nil : reason)
        }
        let clean = DictationRules.clean(heard, language: language)
        guard !clean.isEmpty else { return ("", nil) }
        if key == .unreadable { return (clean, .cleanupFailed) }
        if settings.tone == .formal {
            return (DictationRules.formal(clean, language: language, words: WordList(settings.words).terms), nil)
        }
        guard let phoneText, phoneText.couldWrite(settings.tone, language: language) else { return (clean, nil) }
        // After iOS ended the keyboard over it, only a person starts it again, with Try tone again.
        guard isAskedFor || phoneText.canWrite(settings.tone, language: language) else { return (clean, .cleanupFailed) }
        onStage?(.cleanUp)
        return try await phoneText.write(clean, language: language, settings: settings)
    }

    /// Never fails: a late, refused or bad clean-up gives the plain words and the reason.
    /// The second model is tried when the first gives an error or a bad answer, within the same time. A model at
    /// its limit isn't asked. `language` is what our check of the answer goes by, `named` what the model is told.
    private func cleanUp(
        _ heard: String, language: String?, named: String?, key: String, settings: DictationSettings
    ) async throws -> (String, PlainReason?) {
        let extra = Double(max(0, DictationCleanup.wordCount(heard) - 100)) / 100
        let clock = ContinuousClock()
        // The plain words still hold what the speaker took back, so there a longer wait is worth it.
        let usual = DictationCleanup.hasCorrection(heard) ? 6 : 1.5
        let deadline = clock.now + .seconds((usual + extra) * limitScale)
        var failed = false
        for model in DictationCleanup.models where !store.isCoolingDown(model) {
            let left = deadline - clock.now
            guard left > .zero else { return (heard, failed ? .cleanupFailed : .cleanupSlow) }
            var request = DictationLine.authorized(DictationNames.groqChat, key: key)
            request.httpMethod = "POST"
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try? JSONSerialization.data(
                withJSONObject: DictationCleanup.body(model: model, heard: heard, settings: settings, language: named))
            let response: HTTPURLResponse
            let data: Data
            do {
                (data, response) = try await line.send(request, limit: Double(Self.milliseconds(left)) / 1_000)
            } catch let error as URLError {
                if settings.speech == .phone, Self.isOffline(error) { return (heard, .cleanupOffline) }
                if error.code != .timedOut { return (heard, .cleanupFailed) }
                line.renew()
                return (heard, failed ? .cleanupFailed : .cleanupSlow)
            }
            DictationLog.status("clean-up", response.statusCode)
            switch response.statusCode {
            case 200:
                failed = true
                guard let reply = try? JSONDecoder().decode(Reply.self, from: data),
                      let choice = reply.choices.first, choice.finish_reason != "length",
                      let text = choice.message.content
                else { continue }
                switch DictationCleanup.judge(
                    text, heard: heard, settings: settings, language: language, named: named) {
                case .good(let text): return (text, nil)
                // The words themselves made it recite its rules: the next model would too.
                case .copiedPrompt: return (heard, .cleanupFailed)
                case .refused: continue
                }
            case 401:
                return (heard, .cleanupFailed)
            case 429:
                store.coolDown(model, seconds: DictationCooldown.wait(response) ?? DictationCooldown.unknown)
            default:
                failed = true
            }
        }
        return (heard, failed ? .cleanupFailed : .cleanupLimit)
    }

    private static func isOffline(_ error: URLError) -> Bool {
        [.notConnectedToInternet, .dataNotAllowed, .internationalRoamingOff, .callIsActive].contains(error.code)
    }

    private struct Reply: Decodable {
        struct Choice: Decodable {
            struct Message: Decodable { var content: String? }
            var message: Message
            var finish_reason: String?
        }
        var choices: [Choice]
    }

    private static func milliseconds(_ duration: Duration) -> Int {
        Int(duration.components.seconds * 1_000 + duration.components.attoseconds / 1_000_000_000_000_000)
    }

    private static func same(_ first: URL, _ second: URL) -> Bool {
        first.resolvingSymlinksInPath().path == second.resolvingSymlinksInPath().path
    }
}
