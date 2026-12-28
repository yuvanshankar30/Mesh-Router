import AVFoundation
import Foundation
import Observation

@MainActor
@Observable
final class Recorder {
    enum Failure: Error {
        case notAllowed
        case broken
    }

    /// The last levels, 0 to 1, newest last.
    private(set) var levels = [Double](repeating: 0, count: 15)
    /// Set when the recording stops by itself.
    private(set) var ended: RecordingEnd?
    @ObservationIgnored private var started = ContinuousClock.now
    /// Turning the audio session on and off can take a while, so it happens off the main thread, in order.
    private static let session = DispatchQueue(label: "meshrouter.audio-session")
    @ObservationIgnored private var recorder: AVAudioRecorder?
    @ObservationIgnored private var meter: Task<Void, Never>?
    @ObservationIgnored private var testing = false
    private let file = Dictation.recordingFile

    func start() async throws {
        ended = nil
        #if DEBUG
        // Simulator tests use a made-up recording: the simulator's microphone is the Mac's.
        if let test = ProcessInfo.processInfo.environment["MR_TEST_RECORDING"] {
            try? FileManager.default.removeItem(at: file)
            try FileManager.default.copyItem(at: URL(filePath: test), to: file)
            testing = true
            return
        }
        #endif
        guard await AVAudioApplication.requestRecordPermission() else { throw Failure.notAllowed }
        try Task.checkCancellation()
        do {
            try await Self.activate()
        } catch {
            throw Failure.broken
        }
        // The screen can be left while the session starts.
        try Task.checkCancellation()
        do {
            let recorder = try AVAudioRecorder(url: file, settings: [
                AVFormatIDKey: kAudioFormatMPEG4AAC,
                AVSampleRateKey: 16_000,
                AVNumberOfChannelsKey: 1,
                AVEncoderBitRateKey: 32_000,
            ])
            recorder.isMeteringEnabled = true
            guard recorder.record(forDuration: RecordingEnd.longest) else { throw Failure.broken }
            self.recorder = recorder
            started = .now
        } catch {
            throw Failure.broken
        }
        meter = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .milliseconds(80))
                self?.measure()
            }
        }
    }

    private static func activate() async throws {
        try await withCheckedThrowingContinuation { (done: CheckedContinuation<Void, any Error>) in
            session.async {
                done.resume(with: Result {
                    let audio = AVAudioSession.sharedInstance()
                    try audio.setCategory(.record, mode: .default)
                    try audio.setActive(true)
                })
            }
        }
    }

    private func measure() {
        guard let recorder, ended == nil else { return }
        ended = RecordingEnd.of(recording: recorder.isRecording, after: started.duration(to: .now))
        guard ended == nil else { return }
        recorder.updateMeters()
        let level = max(0, min(1, (Double(recorder.averagePower(forChannel: 0)) + 50) / 45))
        levels = Array(levels.dropFirst()) + [level]
    }

    /// The recording, or null when nothing was being recorded.
    func finish() -> URL? {
        guard recorder != nil || testing else { return nil }
        // It may have stopped since the last look.
        measure()
        stop()
        return file
    }

    func discard() {
        stop()
        try? FileManager.default.removeItem(at: file)
    }

    /// Lets the microphone go and leaves the file.
    func stop() {
        meter?.cancel()
        recorder?.stop()
        recorder = nil
        Self.session.async {
            try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        }
    }
}
