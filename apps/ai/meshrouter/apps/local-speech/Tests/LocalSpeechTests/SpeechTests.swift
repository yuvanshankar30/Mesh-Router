import AVFoundation
import XCTest

@testable import LocalSpeech

final class SpeechTests: XCTestCase {
    private func temporary(_ name: String) -> URL {
        FileManager.default.temporaryDirectory.appending(path: "\(UUID().uuidString)-\(name)")
    }

    func testTheHeaderOpensAsSixteenKilohertzMono() throws {
        let pcm = temporary("sound.pcm")
        let wav = temporary("sound.wav")
        defer { for url in [pcm, wav] { try? FileManager.default.removeItem(at: url) } }
        let samples = (0..<40_000).map { Int16(truncatingIfNeeded: $0 &* 7) }
        // A keyboard that was ended can leave half a sample.
        try (samples.withUnsafeBytes { Data($0) } + Data([1])).write(to: pcm)
        try WaveFile.write(pcm, to: wav)
        let file = try AVAudioFile(forReading: wav, commonFormat: .pcmFormatInt16, interleaved: true)
        XCTAssertEqual(file.fileFormat.sampleRate, 16_000)
        XCTAssertEqual(file.fileFormat.channelCount, 1)
        XCTAssertEqual(file.length, 40_000)
        let buffer = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: 40_000)!
        var read: [Int16] = []
        while file.framePosition < file.length {
            try file.read(into: buffer)
            read += UnsafeBufferPointer(start: buffer.int16ChannelData![0], count: Int(buffer.frameLength))
        }
        XCTAssertEqual(read, samples)
    }

    func testAnEmptyFolderIsAnErrorAndHearsNothing() async {
        let speech = ParakeetSpeech()
        do {
            try await speech.load(from: temporary("nothing"))
            XCTFail("loaded nothing")
        } catch {}
        do {
            _ = try await speech.hear(temporary("sound.m4a"), language: nil)
            XCTFail("heard without a model")
        } catch {}
    }

    /// The real model, only when it is here already: `LOCAL_SPEECH_MODEL=<folder> swift test --filter RealModel`.
    /// Shows that the words are right on this Mac. It says nothing about a keyboard's memory.
    func testRealModel() async throws {
        guard let folder = ProcessInfo.processInfo.environment["LOCAL_SPEECH_MODEL"] else {
            throw XCTSkip("LOCAL_SPEECH_MODEL is not set")
        }
        for file in ModelFiles.parakeetUltra.files {
            let sum = try ModelFiles.checksum(of: URL(filePath: folder).appending(path: file.path))
            XCTAssertEqual(sum, file.sha256, file.path)
        }
        let speech = ParakeetSpeech()
        let clock = ContinuousClock()
        print("load", try await clock.measure { try await speech.load(from: URL(filePath: folder)) })
        for (voice, language, words) in [
            ("Samantha", "en", "Can we move the meeting to Thursday at noon? I will bring the new drawings."),
            ("Anna", "de", "Können wir das Treffen auf Donnerstag verschieben? Ich bringe die neuen Zeichnungen mit."),
        ] {
            let sound = temporary("say.wav")
            defer { try? FileManager.default.removeItem(at: sound) }
            let say = Process()
            say.executableURL = URL(filePath: "/usr/bin/say")
            say.arguments = ["-v", voice, "--data-format=LEI16@16000", "-o", sound.path, words]
            try say.run()
            say.waitUntilExit()
            for hint in [nil, language] {
                var heard = ""
                let time = try await clock.measure { heard = try await speech.hear(sound, language: hint) }
                print(language, hint ?? "automatic", time, heard)
                XCTAssertEqual(Self.plain(heard), Self.plain(words))
            }
        }
    }

    private static func plain(_ text: String) -> [String] {
        text.lowercased().split { !$0.isLetter && !$0.isNumber }.map(String.init)
    }
}
