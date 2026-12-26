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
    @ObservationIgnored private var recorder: AVAudioRecorder?
    @ObservationIgnored private var meter: Task<Void, Never>?
    @ObservationIgnored private var testing = false
    private let file = FileManager.default.temporaryDirectory.appending(path: "prompt.m4a")
    private let longest: TimeInterval = 300

    func start() async throws {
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
            let audio = AVAudioSession.sharedInstance()
            try audio.setCategory(.record, mode: .default)
            try audio.setActive(true)
            let recorder = try AVAudioRecorder(url: file, settings: [
                AVFormatIDKey: kAudioFormatMPEG4AAC,
                AVSampleRateKey: 16_000,
                AVNumberOfChannelsKey: 1,
                AVEncoderBitRateKey: 32_000,
            ])
            recorder.isMeteringEnabled = true
            guard recorder.record(forDuration: longest) else { throw Failure.broken }
            self.recorder = recorder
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

    private func measure() {
        guard let recorder, recorder.isRecording else { return }
        recorder.updateMeters()
        let level = max(0, min(1, (Double(recorder.averagePower(forChannel: 0)) + 50) / 45))
        levels = Array(levels.dropFirst()) + [level]
    }

    /// The recording, or null when nothing was being recorded.
    func finish() -> URL? {
        guard recorder != nil || testing else { return nil }
        halt()
        return file
    }

    func discard() {
        halt()
        try? FileManager.default.removeItem(at: file)
    }

    private func halt() {
        meter?.cancel()
        recorder?.stop()
        recorder = nil
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
}
