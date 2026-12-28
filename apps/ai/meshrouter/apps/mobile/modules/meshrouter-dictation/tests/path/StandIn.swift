import AVFoundation
import Foundation

/// Where the stand-in listens. `test.sh` puts this in place of Groq's address in a copy of `DictationNames.swift`.
nonisolated(unsafe) var standInAddress = ""

/// Runs `groq.mjs`, and speaks to it apart from the engine.
nonisolated final class StandIn: @unchecked Sendable {
    /// What the stand-in noted about one request.
    struct Asked: Decodable {
        var kind: String
        var method: String
        var newConnection: Bool
        var auth: String
        var keyElsewhere: Bool
        var bytes: Int
        /// How long its answer took, as planned.
        var ms: Double?
        var model: String?
        var language: String?
        var prompt: String?
        var messages: [[String: String]]?
        var system: String { messages?.first?["content"] ?? "" }
        var user: String { messages?.last?["content"] ?? "" }
    }

    private let process = Process()
    private let input = Pipe()
    let output = Pipe()

    init(script: String, key: String) throws {
        process.executableURL = URL(filePath: "/usr/bin/env")
        process.arguments = ["node", script, key]
        process.standardInput = input
        process.standardOutput = output
        try process.run()
        let port = String(decoding: output.fileHandleForReading.availableData, as: UTF8.self)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        standInAddress = "http://127.0.0.1:\(port)"
    }

    /// Its input closes, so it ends by itself.
    func stop() {
        try? input.fileHandleForWriting.close()
        process.waitUntilExit()
    }

    private func call(_ path: String, _ body: Data? = nil) async -> Data {
        var request = URLRequest(url: URL(string: standInAddress + path)!)
        if let body {
            request.httpMethod = "POST"
            request.httpBody = body
        }
        return try! await URLSession.shared.data(for: request).0
    }

    /// Also forgets what was asked before.
    func plan(_ plan: [String: Any]) async { _ = await call("/plan", try! JSONSerialization.data(withJSONObject: plan)) }
    /// Without the warming requests, which hold no key.
    func asked() async -> [Asked] { await all().filter { $0.auth != "none" } }
    func all() async -> [Asked] { try! JSONDecoder().decode([Asked].self, from: await call("/seen")) }
    func sound() async -> Data { await call("/sound") }
}

/// A sentence spoken by this Mac's own voice, as 16 kHz mono samples.
nonisolated func spoken(_ words: String, in folder: URL) throws -> [Int16] {
    let file = folder.appending(path: "say.wav")
    let say = try Process.run(
        URL(filePath: "/usr/bin/say"),
        arguments: ["-o", file.path, "--file-format=WAVE", "--data-format=LEI16@16000", words])
    say.waitUntilExit()
    let sound = try AVAudioFile(forReading: file, commonFormat: .pcmFormatInt16, interleaved: true)
    let buffer = AVAudioPCMBuffer(pcmFormat: sound.processingFormat, frameCapacity: AVAudioFrameCount(sound.length))!
    try sound.read(into: buffer)
    return Array(UnsafeBufferPointer(start: buffer.int16ChannelData![0], count: Int(buffer.frameLength)))
}

/// The microphone of the keyboard, but it "hears" the same samples each time.
@MainActor
final class SpokenRecorder: DictationRecorder {
    var onEvent: ((RecorderEvent) -> Void)?
    var samples: [Int16] = []
    private var seconds: Double { Double(samples.count) / 16_000 }
    func load() {}
    func start(into file: URL) {
        try! FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try! samples.withUnsafeBytes { Data($0) }.write(to: file)
        onEvent?(.started)
    }
    func finish() async -> Double { seconds }
    func stop() -> Double { seconds }
}

/// The text field, which counts what is typed into it.
@MainActor
final class CountingField: KeyboardField {
    let hasFullAccess = true
    let id: UUID? = UUID()
    var text = ""
    var inserts = 0
    var before: String? { text }
    var after: String? { "" }
    let takesLines = true
    func insert(_ new: String) {
        text += new
        inserts += 1
    }
    func deleteBackward() { text.removeLast() }
}

/// One keyboard with the real model, engine and store. Only the microphone, the field and Groq are stand-ins.
@MainActor
final class Phone {
    let store: DictationStore
    let engine: DictationEngine
    let recorder = SpokenRecorder()
    let field = CountingField()
    let model: KeyboardModel

    init(_ samples: [Int16], key: KeyState = .key(testKey), tone: Tone = .formal, limitScale: Double = 1) {
        store = makeStore(key, tone: tone)
        engine = DictationEngine(store: store, limitScale: limitScale)
        model = KeyboardModel(store: store, writer: engine, recorder: recorder)
        recorder.samples = samples
        model.field = field
        model.appear()
    }

    /// Dictate, Done, and until the keyboard rests. Milliseconds from Done to the text.
    @discardableResult func dictate() async -> Double {
        model.handle(.dictate)
        return await until { model.handle(.done) }
    }

    func until(_ act: () -> Void) async -> Double {
        let started = ContinuousClock.now
        act()
        await model.work?.value
        return (ContinuousClock.now - started) / .milliseconds(1)
    }
}
