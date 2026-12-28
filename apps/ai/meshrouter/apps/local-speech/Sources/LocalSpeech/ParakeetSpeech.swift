import CoreML
import FluidAudio
import Foundation

/// Parakeet Ultra on the Neural Engine. The caller asks for one thing at a time.
public final class ParakeetSpeech: Sendable {
    /// Whether this iPhone has the memory and the Neural Engine for it. iOS shows a little less than was built in,
    /// so 5.5 GB stands for 6.
    public static var isSupported: Bool {
        ProcessInfo.processInfo.physicalMemory >= 5_500_000_000
            && MLComputeDevice.allComputeDevices.contains {
                if case .neuralEngine = $0 { true } else { false }
            }
    }

    private let manager = Locked<AsrManager?>(nil)

    public init() {
        // In debug builds FluidAudio would print the words it heard.
        AppLogger.minimumLevel = .error
        AppLogger.mirrorsToConsole = false
    }

    public func load(from folder: URL) async throws {
        Self.deleteLeftSound()
        // Up to a minute the first time, so not on one of Swift's few shared threads.
        let models: AsrModels = try await withCheckedThrowingContinuation { done in
            DispatchQueue.global(qos: .userInitiated).async {
                // The preprocessor on the CPU, the rest on CPU and Neural Engine: iOS stops a keyboard that uses the GPU.
                done.resume(with: Result { try AsrModels.loadLocal(from: folder, version: .ultra) })
            }
        }
        // One window of 15 s at a time, and longer recordings from disk: a keyboard has little memory.
        let config = ASRConfig(parallelChunkConcurrency: 1, streamingThreshold: ASRConstants.maxModelSamples)
        manager.with { $0 = AsrManager(config: config, models: models) }
    }

    public func unload() { manager.with { $0 = nil } }

    /// `sound` is a file iOS can open, or 16 kHz mono 16-bit samples without a header when it ends in `.pcm`.
    /// `language` is a two-letter code. Empty when there were no words.
    public func hear(_ sound: URL, language: String?) async throws -> String {
        guard let manager = manager.with({ $0 }) else { throw ASRError.notInitialized }
        var file = sound
        if sound.pathExtension.lowercased() == "pcm" {
            file = sound.deletingLastPathComponent().appending(path: "hear-\(UUID().uuidString).wav")
            do { try WaveFile.write(sound, to: file) } catch {
                try? FileManager.default.removeItem(at: file)
                throw error
            }
        }
        defer { if file != sound { try? FileManager.default.removeItem(at: file) } }
        var state = TdtDecoderState.make(decoderLayers: await manager.decoderLayerCount)
        do {
            return try await manager.transcribe(
                file, decoderState: &state, language: language.flatMap(Language.init(rawValue:))
            ).text
        } catch ASRError.invalidAudioData {
            // Shorter than the model can take.
            return ""
        }
    }

    /// FluidAudio keeps the samples of a long recording in a file while it works. A process iOS ended leaves it.
    private static func deleteLeftSound() {
        let folder = FileManager.default.temporaryDirectory
        for file in (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? []
        where file.lastPathComponent.hasPrefix("fluidaudio-streaming-") {
            try? FileManager.default.removeItem(at: file)
        }
    }
}
