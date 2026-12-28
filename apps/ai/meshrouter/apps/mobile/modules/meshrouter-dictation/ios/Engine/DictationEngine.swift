import Foundation
import NaturalLanguage
import os

/// The engine as the keyboard and the Watch see it, so their tests can bring a fake.
public nonisolated protocol DictationWriting: Sendable {
    /// Opens the connection to Groq without the key. Call when the keyboard opens and at touch down.
    func warm()

    /// Turns a recording into text in the saved tone: `.pcm` as `DictationNames.keptSoundFile` says, or `.m4a`.
    /// Saves the text in the store before it returns, and then deletes the kept recording if that was `audio`.
    /// Always ends within its time limits. Throws `DictationProblem`, or `CancellationError` when its task is cancelled.
    func write(
        _ audio: URL, evenIfQuiet: Bool, onStage: (@Sendable (DictationStage) -> Void)?
    ) async throws -> DictationResult

    /// Cleans up words already heard once more, in the tone saved now. Saves nothing.
    func retone(_ heard: String) async throws -> DictationResult
}

/// With speech on the iPhone the recording stays there, and only its words go to Groq, for the tone.
/// Otherwise it sends only the recording, its words and the owner's own settings, and only to Groq.
/// Nothing here takes text from around the cursor, so no request can hold any.
public nonisolated final class DictationEngine: DictationWriting {
    public static let shared = DictationEngine(store: .shared)
    /// Seconds. The recorder stops here and writes what it has.
    public static let longestRecording = 300.0

    private static let speechModels = ["whisper-large-v3-turbo", "whisper-large-v3"]

    public let store: DictationStore
    private let line: DictationLine
    /// Tests shrink the time limits with this.
    private let limitScale: Double
    private let phoneSpeech = OSAllocatedUnfairLock<PhoneSpeech?>(initialState: nil)

    /// The speech model on this iPhone. The app and the keyboard set it as they start; the Watch never does.
    public var phone: PhoneSpeech? {
        get { phoneSpeech.withLock { $0 } }
        set { phoneSpeech.withLock { $0 = newValue } }
    }

    /// Tests bring a configuration whose `protocolClasses` answer in place of Groq.
    public init(store: DictationStore, configuration: URLSessionConfiguration = .ephemeral, limitScale: Double = 1) {
        self.store = store
        self.line = DictationLine(configuration, warmAgainAfter: 100 * limitScale)
        self.limitScale = limitScale
    }

    public func warm() {
        let settings = store.settings
        if settings.speech == .phone {
            phone?.prepare()
            guard settings.tone != .exact, case .key = store.keyState else { return }
        }
        line.warm()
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
        let clock = ContinuousClock()
        let started = clock.now
        if store.settings.speech == .phone {
            return try await writeOnPhone(audio, evenIfQuiet: evenIfQuiet, onStage: onStage)
        }
        let key = try readKey()
        let settings = store.settings
        let ownRecording = Self.same(audio, store.keptSound)
        let recording = ownRecording ? store.kept?.startedAt : nil
        var times = StageTimes()

        onStage?(.preparing)
        let sound = try await prepare(audio, evenIfQuiet: evenIfQuiet)
        times.preparing = Self.milliseconds(clock.now - started)

        onStage?(.speech)
        let speechStarted = clock.now
        let answer = try await hear(sound, key: key, settings: settings)
        times.speech = Self.milliseconds(clock.now - speechStarted)

        var heard = answer.spoken(insisted: evenIfQuiet, prompt: WordList(settings.words).prompt)
        let english = settings.language.map { $0 == "en" } ?? answer.isEnglish
        if english, settings.tone != .exact { heard = DictationHeard.withoutFillers(heard) }
        heard = WordList(settings.words).fix(heard)
        guard !heard.isEmpty else { throw DictationProblem.heardNothing }

        var result = DictationResult(text: heard, heard: heard)
        if settings.tone != .exact {
            onStage?(.cleanUp)
            let cleanUpStarted = clock.now
            (result.text, result.plainBecause) = try await cleanUp(
                heard, language: settings.language ?? (answer.isGerman ? "de" : nil), key: key, settings: settings)
            times.cleanUp = Self.milliseconds(clock.now - cleanUpStarted)
        }

        try Task.checkCancellation()
        if ownRecording { store.finishKept(result.text, startedAt: recording) } else { store.saveFromApp(result.text) }
        times.total = Self.milliseconds(clock.now - started)
        result.times = times
        DictationLog.times(times)
        return result
    }

    /// The same, with the iPhone's own model. Never asks Groq for speech, whatever goes wrong.
    private func writeOnPhone(
        _ audio: URL, evenIfQuiet: Bool, onStage: (@Sendable (DictationStage) -> Void)?
    ) async throws -> DictationResult {
        let clock = ContinuousClock()
        let started = clock.now
        let settings = store.settings
        let ownRecording = Self.same(audio, store.keptSound)
        let recording = ownRecording ? store.kept?.startedAt : nil
        var times = StageTimes()

        guard let phone else { throw DictationProblem.modelMissing }
        onStage?(.preparing)
        try await checkSound(audio, evenIfQuiet: evenIfQuiet)
        times.preparing = Self.milliseconds(clock.now - started)

        onStage?(.speech)
        let speechStarted = clock.now
        var heard = try await phone.hear(audio, language: settings.language)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        times.speech = Self.milliseconds(clock.now - speechStarted)

        let language = settings.language ?? NLLanguageRecognizer.dominantLanguage(for: heard)?.rawValue
        if language == "en", settings.tone != .exact { heard = DictationHeard.withoutFillers(heard) }
        heard = WordList(settings.words).fix(heard)
        guard !heard.isEmpty else { throw DictationProblem.heardNothing }

        var result = DictationResult(text: heard, heard: heard)
        if settings.tone != .exact {
            switch store.keyState {
            // Without a key there is no tone, and the screens say so beforehand.
            case .none: break
            case .unreadable: result.plainBecause = .cleanupFailed
            case .key(let key):
                onStage?(.cleanUp)
                let cleanUpStarted = clock.now
                (result.text, result.plainBecause) = try await cleanUp(
                    heard, language: language, key: key, settings: settings)
                times.cleanUp = Self.milliseconds(clock.now - cleanUpStarted)
            }
        }

        try Task.checkCancellation()
        if ownRecording { store.finishKept(result.text, startedAt: recording) } else { store.saveFromApp(result.text) }
        times.total = Self.milliseconds(clock.now - started)
        result.times = times
        DictationLog.times(times)
        return result
    }

    public func retone(_ heard: String) async throws -> DictationResult {
        let clock = ContinuousClock()
        let started = clock.now
        let key = try readKey()
        let settings = store.settings
        var result = DictationResult(text: heard, heard: heard)
        if settings.tone != .exact {
            // Whisper's answer is gone by now, so the phone names the language.
            let language = settings.language ?? NLLanguageRecognizer.dominantLanguage(for: heard)?.rawValue
            (result.text, result.plainBecause) = try await cleanUp(
                heard, language: language, key: key, settings: settings)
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
    /// into AAC; any other goes as it is.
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
                return Sound(aac: data, seconds: seconds)
            }
            let level = try DictationAudio.measure(audio)
            try Self.check(seconds: level.seconds)
            if level.silent, !evenIfQuiet { throw DictationProblem.heardNothing }
            try store.makeFolder()
            let m4a = store.folder.appending(path: "upload-\(UUID().uuidString).m4a")
            defer { try? FileManager.default.removeItem(at: m4a) }
            try DictationAudio.encode(audio, to: m4a, gain: level.gain)
            return Sound(aac: try Data(contentsOf: m4a), seconds: level.seconds)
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
    /// or when this one is blocked or retired.
    private func hear(_ sound: Sound, key: String, settings: DictationSettings) async throws -> DictationHeard {
        let limit = (5 + sound.seconds / 10) * limitScale
        var model = 0
        var retried = false
        var wait: Int?
        var limited = false
        while true {
            let response: HTTPURLResponse
            let data: Data
            do {
                let request = speechRequest(sound.aac, model: Self.speechModels[model], key: key, settings: settings)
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
                throw error.code == .timedOut ? DictationProblem.slow : DictationProblem.offline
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
                    limited = true
                    let seconds = response.value(forHTTPHeaderField: "retry-after").flatMap(Double.init)
                        .map { Int(min(max($0, 0), 86_400).rounded(.up)) }
                    wait = [wait, seconds].compactMap { $0 }.min()
                }
                if model + 1 < Self.speechModels.count {
                    model += 1
                    continue
                }
                throw limited ? DictationProblem.limit(seconds: wait) : DictationProblem.failed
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

    /// Never fails: a late, refused or bad clean-up gives the plain words and the reason.
    /// The second model is tried when the first gives an error, within the same time.
    private func cleanUp(
        _ heard: String, language: String?, key: String, settings: DictationSettings
    ) async throws -> (String, PlainReason?) {
        let extra = Double(max(0, DictationCleanup.wordCount(heard) - 100)) / 100
        let clock = ContinuousClock()
        let deadline = clock.now + .seconds((1.5 + extra) * limitScale)
        var reason = PlainReason.cleanupFailed
        for model in DictationCleanup.models {
            let left = deadline - clock.now
            guard left > .zero else { return (heard, .cleanupSlow) }
            var request = DictationLine.authorized(DictationNames.groqChat, key: key)
            request.httpMethod = "POST"
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try? JSONSerialization.data(
                withJSONObject: DictationCleanup.body(model: model, heard: heard, settings: settings))
            let response: HTTPURLResponse
            let data: Data
            do {
                (data, response) = try await line.send(request, limit: Double(Self.milliseconds(left)) / 1_000)
            } catch let error as URLError {
                if settings.speech == .phone, Self.isOffline(error) { return (heard, .cleanupOffline) }
                if error.code != .timedOut { return (heard, .cleanupFailed) }
                line.renew()
                return (heard, .cleanupSlow)
            }
            DictationLog.status("clean-up", response.statusCode)
            switch response.statusCode {
            case 200:
                guard let reply = try? JSONDecoder().decode(Reply.self, from: data),
                      let choice = reply.choices.first, choice.finish_reason != "length",
                      let text = choice.message.content,
                      let accepted = DictationCleanup.accept(
                          text, heard: heard, tone: settings.tone, language: language)
                else { return (heard, .cleanupFailed) }
                return (accepted, nil)
            case 401:
                return (heard, .cleanupFailed)
            case 429:
                reason = .cleanupLimit
            default:
                reason = .cleanupFailed
            }
        }
        return (heard, reason)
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
