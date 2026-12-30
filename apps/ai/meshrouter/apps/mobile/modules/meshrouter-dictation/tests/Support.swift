import AVFoundation
import Foundation
import os

// MARK: Checks

nonisolated(unsafe) var failures = 0
nonisolated(unsafe) var checks = 0

nonisolated func check(_ ok: Bool, _ what: String, line: Int = #line) {
    checks += 1
    if !ok {
        failures += 1
        print("FAIL line \(line): \(what)")
    }
}

nonisolated(nonsending) func problem<T>(_ work: () async throws -> T) async -> (any Error)? {
    do {
        _ = try await work()
        return nil
    } catch {
        return error
    }
}

/// Bytes of memory this process holds.
nonisolated func footprint() -> Int {
    var info = task_vm_info_data_t()
    var count = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<natural_t>.size)
    _ = withUnsafeMutablePointer(to: &info) {
        $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) {
            task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &count)
        }
    }
    return Int(info.phys_footprint)
}

// MARK: Groq

/// One request the engine made.
nonisolated struct Sent: Sendable {
    var url: URL
    var method: String
    var key: String?
    var body: Data
    var text: String { String(decoding: body, as: UTF8.self) }
    var isSpeech: Bool { url == DictationNames.groqSpeech }
    var isChat: Bool { url == DictationNames.groqChat }
    var model: String {
        if isChat {
            return ((try? JSONSerialization.jsonObject(with: body)) as? [String: Any])?["model"] as? String ?? ""
        }
        return text.components(separatedBy: "name=\"model\"\r\n\r\n").dropFirst().first?
            .components(separatedBy: "\r\n").first ?? ""
    }
}

nonisolated enum Answer: Sendable {
    case reply(Int, String, [String: String] = [:])
    case never
    case fail(URLError.Code)
    case redirect(String)
}

/// Stands in for Groq.
nonisolated final class Groq: URLProtocol, @unchecked Sendable {
    struct State: Sendable {
        var sent: [Sent] = []
        var answer: @Sendable (Sent) -> Answer = { _ in .reply(500, "") }
    }
    static let state = OSAllocatedUnfairLock(initialState: State())

    static func answers(_ answer: @escaping @Sendable (Sent) -> Answer) {
        state.withLock { $0 = State(sent: [], answer: answer) }
    }
    static var sent: [Sent] { state.withLock { $0.sent } }

    static var configuration: URLSessionConfiguration {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [Groq.self]
        return configuration
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        var body = request.httpBody ?? Data()
        if let stream = request.httpBodyStream {
            stream.open()
            var buffer = [UInt8](repeating: 0, count: 65_536)
            while true {
                let count = stream.read(&buffer, maxLength: buffer.count)
                if count <= 0 { break }
                body.append(buffer, count: count)
            }
            stream.close()
        }
        let sent = Sent(
            url: request.url!, method: request.httpMethod ?? "",
            key: request.value(forHTTPHeaderField: "Authorization"), body: body)
        let answer = Self.state.withLock {
            $0.sent.append(sent)
            return $0.answer(sent)
        }
        switch answer {
        case .reply(let status, let json, let headers):
            respond(status, headers)
            client?.urlProtocol(self, didLoad: Data(json.utf8))
            client?.urlProtocolDidFinishLoading(self)
        case .never:
            break
        case .fail(let code):
            client?.urlProtocol(self, didFailWithError: URLError(code))
        case .redirect(let target):
            let response = HTTPURLResponse(
                url: request.url!, statusCode: 307, httpVersion: nil, headerFields: ["Location": target])!
            var next = request
            next.url = URL(string: target)
            client?.urlProtocol(self, wasRedirectedTo: next, redirectResponse: response)
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocolDidFinishLoading(self)
        }
    }

    private func respond(_ status: Int, _ headers: [String: String]) {
        let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: headers)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
    }
}

nonisolated func json(_ value: Any) -> String {
    String(decoding: try! JSONSerialization.data(withJSONObject: value), as: UTF8.self)
}

nonisolated func speech(
    _ text: String, language: String = "English", noSpeech: Double = 0.01, logprob: Double = -0.2
) -> Answer {
    .reply(200, json([
        "text": text, "language": language,
        "segments": [["text": text, "no_speech_prob": noSpeech, "avg_logprob": logprob]],
    ]))
}

nonisolated func chat(_ text: String, finish: String = "stop") -> Answer {
    .reply(200, json(["choices": [["message": ["content": text], "finish_reason": finish]]]))
}

/// Groq hearing `heard` and cleaning it up as `cleaned`.
nonisolated func groq(_ heard: String, _ cleaned: String, language: String = "English") {
    Groq.answers { $0.isChat ? chat(cleaned) : speech(heard, language: language) }
}

extension DictationCleanup {
    /// The answer to use, or null.
    nonisolated static func accept(
        _ answer: String, heard: String, tone: Tone, language: String? = nil, words: [String] = []
    ) -> String? {
        var settings = DictationSettings()
        settings.tone = tone
        settings.words = words
        let verdict = judge(answer, heard: heard, settings: settings, language: language, named: language)
        if case .good(let text) = verdict { return text }
        return nil
    }
}

// MARK: Store

nonisolated final class MemoryVault: KeyVault, Sendable {
    private let state = OSAllocatedUnfairLock(initialState: KeyState.none)
    init(_ start: KeyState = .none) { state.withLock { $0 = start } }
    func read() -> KeyState { state.withLock { $0 } }
    func save(_ key: String) throws { state.withLock { $0 = .key(key) } }
    func remove() throws { state.withLock { $0 = .none } }
}

nonisolated let testKey = "gsk_test0000"
nonisolated let testRoot = FileManager.default.temporaryDirectory.appending(path: "dictation-\(UUID().uuidString)")
nonisolated(unsafe) var testSuites: [String] = []

nonisolated func makeStore(_ key: KeyState = .key(testKey), tone: Tone = .formal) -> DictationStore {
    let name = "meshrouter.dictation.test.\(UUID().uuidString)"
    testSuites.append(name)
    let store = DictationStore(folder: testRoot.appending(path: name), suite: name, vault: MemoryVault(key))
    var settings = DictationSettings()
    settings.tone = tone
    store.settings = settings
    return store
}

/// Limits at a tenth: speech 0.5 s and up, clean-up 0.15 s. Fast answers still fit.
nonisolated func makeEngine(_ store: DictationStore, limitScale: Double = 1) -> DictationEngine {
    DictationEngine(store: store, configuration: Groq.configuration, limitScale: limitScale)
}

// MARK: Sound

/// A tone as the keyboard records it, with taps (30 ms at full scale) at the given seconds.
nonisolated func samples(seconds: Double, level: Int, taps: [Double] = []) -> [Int16] {
    var samples = (0..<Int(seconds * 16_000)).map {
        Int16(Double(level) * sin(Double($0) * 2 * .pi * 220 / 16_000))
    }
    for tap in taps {
        for index in Int(tap * 16_000)..<Int((tap + 0.03) * 16_000) { samples[index] = index % 2 == 0 ? 32_000 : -32_000 }
    }
    return samples
}

/// Every sample of a sound file, as the phone would play it.
nonisolated func decoded(_ url: URL) -> [Int16] {
    let file = try! AVAudioFile(forReading: url, commonFormat: .pcmFormatInt16, interleaved: true)
    let buffer = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: AVAudioFrameCount(file.length))!
    try! file.read(into: buffer)
    return Array(UnsafeBufferPointer(start: buffer.int16ChannelData![0], count: Int(buffer.frameLength)))
}

nonisolated func record(_ store: DictationStore, _ sound: [Int16] = samples(seconds: 1, level: 3_000)) -> URL {
    let url = try! store.beginKept()
    let handle = try! FileHandle(forWritingTo: url)
    try! handle.write(contentsOf: sound.withUnsafeBytes { Data($0) })
    try! handle.close()
    store.updateKept(.writing, seconds: Double(sound.count) / 16_000)
    return url
}
