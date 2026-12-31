// The loudness boost, the soft limit, leaving finger taps out of the level and encoding in blocks
// are adapted from OpenWhispr (`DirectDictationAudio.swift`, `DirectAudioEncoder.swift`).
// MIT License, Copyright (c) 2024 OpenWhispr Team.
import AVFoundation
import Foundation

/// Work on a recording, always in blocks: a keyboard has little memory.
nonisolated enum DictationAudio {
    static let sampleRate = 16_000
    private static let blockSamples = 16_000
    /// 20 ms.
    private static let frameSamples = 320
    private static let targetPeak: Float = 0.7 * 32_767
    /// 30 dB.
    private static let largestGain: Float = 31.6
    /// dBFS after the boost. Low on purpose: only near-silence is stopped, anything else is sent.
    private static let silenceLevel: Float = -45

    struct Level {
        var seconds: Double
        var gain: Float
        var silent: Bool
    }

    /// Reads 16 kHz mono signed 16-bit samples, block by block.
    private static func blocks(of pcm: URL, _ body: (UnsafeBufferPointer<Int16>) throws -> Void) throws {
        let input = try FileHandle(forReadingFrom: pcm)
        defer { try? input.close() }
        // Each block is freed before the next is read.
        while try autoreleasepool(invoking: {
            guard let block = try input.read(upToCount: blockSamples * 2), block.count > 1 else { return false }
            try block.withUnsafeBytes { raw in
                let samples = (0..<(raw.count / 2)).map {
                    Int16(littleEndian: raw.loadUnaligned(fromByteOffset: $0 * 2, as: Int16.self))
                }
                try samples.withUnsafeBufferPointer(body)
            }
            return true
        }) {}
    }

    /// The same for any sound file iOS can open, its first channel only.
    private static func blocks(of file: AVAudioFile, _ body: (UnsafeBufferPointer<Int16>) -> Void) throws {
        guard let buffer = AVAudioPCMBuffer(
            pcmFormat: file.processingFormat, frameCapacity: AVAudioFrameCount(blockSamples))
        else { throw DictationProblem.failed }
        while file.framePosition < file.length {
            let more = try autoreleasepool {
                try file.read(into: buffer)
                guard let channel = buffer.int16ChannelData?[0], buffer.frameLength > 0 else { return false }
                body(UnsafeBufferPointer(start: channel, count: Int(buffer.frameLength)))
                return true
            }
            if !more { return }
        }
    }

    /// Of a `.pcm` recording as the keyboard writes it, or of a sound file such as `.m4a`.
    static func measure(_ audio: URL) throws -> Level {
        var peaks: [Int] = []
        var loudness: [Float] = []
        var count = 0
        var rate = Double(sampleRate)
        var frame = frameSamples
        let add = { (samples: UnsafeBufferPointer<Int16>) in
            count += samples.count
            var start = 0
            while start < samples.count {
                let end = min(start + frame, samples.count)
                var peak = 0
                var squares: Float = 0
                for index in start..<end {
                    let value = Int(samples[index])
                    peak = max(peak, abs(value))
                    squares += Float(value) * Float(value)
                }
                peaks.append(peak)
                loudness.append((squares / Float(end - start)).squareRoot())
                start = end
            }
        }
        if audio.pathExtension.lowercased() == "pcm" {
            try blocks(of: audio, add)
        } else {
            let file = try AVAudioFile(forReading: audio, commonFormat: .pcmFormatInt16, interleaved: false)
            rate = file.processingFormat.sampleRate
            frame = max(1, Int(rate / 50))
            try blocks(of: file, add)
        }
        // The level speech holds for 140 ms. A finger tap is shorter, so it can't set it.
        var sustained = 0
        let window = min(7, peaks.count)
        if window > 0 {
            for start in 0...(peaks.count - window) {
                sustained = max(sustained, peaks[start..<(start + window)].sorted()[window / 2])
            }
        }
        let ceiling = sustained * 3
        let peak = peaks.filter { $0 <= ceiling }.max() ?? sustained
        let gain = peak > 0 ? min(max(targetPeak / Float(peak), 1), largestGain) : 1
        let loudest = zip(peaks, loudness).filter { $0.0 <= ceiling }.map(\.1).max() ?? 0
        let decibels = 20 * log10(max(loudest * gain / 32_767, 0.000_001))
        return Level(seconds: Double(count) / rate, gain: gain, silent: decibels < silenceLevel)
    }

    /// Above 0.8 of full scale a boosted sample is rounded off rather than cut flat.
    static func boosted(_ sample: Int16, gain: Float) -> Int16 {
        let loud = Float(sample) * gain
        let knee: Float = 0.8 * 32_767
        guard abs(loud) > knee else { return Int16(loud.rounded()) }
        let room = 32_767 - knee
        let bent = knee + room * tanh((abs(loud) - knee) / room)
        return Int16((loud < 0 ? -bent : bent).rounded())
    }

    /// Writes the boosted sound as AAC, 16 kHz mono at 32 kbps. The file is finished on return.
    static func encode(_ pcm: URL, to m4a: URL, gain: Float) throws {
        let file = try AVAudioFile(
            forWriting: m4a,
            settings: [
                AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: Double(sampleRate),
                AVNumberOfChannelsKey: 1, AVEncoderBitRateKey: 32_000,
            ],
            commonFormat: .pcmFormatInt16, interleaved: true)
        guard let buffer = AVAudioPCMBuffer(
            pcmFormat: file.processingFormat, frameCapacity: AVAudioFrameCount(blockSamples)),
            let channel = buffer.int16ChannelData?[0]
        else { throw DictationProblem.failed }
        try blocks(of: pcm) { samples in
            for index in samples.indices { channel[index] = boosted(samples[index], gain: gain) }
            buffer.frameLength = AVAudioFrameCount(samples.count)
            try file.write(from: buffer)
        }
    }

    /// The same m4a without the room iOS leaves free in it, over 20 KB, which is most of a short dictation's
    /// upload. The sound is not touched. Anything it doesn't fully know comes back as it is.
    static func compact(_ m4a: Data) -> Data {
        let file = [UInt8](m4a)
        guard let top = atoms(file, in: 0..<file.count), top.contains(where: { $0.type == "ftyp" }),
              !top.contains(where: { $0.type == "moof" })
        else { return m4a }
        let free = top.filter { $0.type == "free" }.map(\.all)
        guard !free.isEmpty else { return m4a }
        // The index names each block of sound by its place in the file, so those after the room move up.
        var tables = top.filter { $0.type == "moov" }
        for type in ["trak", "mdia", "minf", "stbl"] {
            tables = tables.flatMap { atoms(file, in: $0.body) ?? [] }.filter { $0.type == type }
        }
        let places = tables.flatMap { atoms(file, in: $0.body) ?? [] }.filter { $0.type == "stco" || $0.type == "co64" }
        guard !places.isEmpty else { return m4a }
        var result = file
        for table in places {
            let width = table.type == "stco" ? 4 : 8
            let body = table.body
            guard body.count >= 8 else { return m4a }
            let count = number(file, body.lowerBound + 4, 4)
            guard count == UInt64((body.count - 8) / width) else { return m4a }
            for start in stride(from: body.lowerBound + 8, to: body.lowerBound + 8 + Int(count) * width, by: width) {
                let place = number(file, start, width)
                let gone = free.reduce(UInt64(0)) { UInt64($1.upperBound) <= place ? $0 + UInt64($1.count) : $0 }
                guard place >= gone else { return m4a }
                for index in 0..<width {
                    result[start + index] = UInt8(truncatingIfNeeded: (place - gone) >> (8 * (width - 1 - index)))
                }
            }
        }
        for range in free.reversed() { result.removeSubrange(range) }
        return Data(result)
    }

    /// One box of an m4a file.
    private struct Atom {
        var type: String
        var all: Range<Int>
        var body: Range<Int>
    }

    /// Null unless the atoms fill `range` exactly. Sizes are read as 64 bits: a Watch's `Int` is 32.
    private static func atoms(_ file: [UInt8], in range: Range<Int>) -> [Atom]? {
        var found: [Atom] = []
        var start = range.lowerBound
        while start < range.upperBound {
            guard range.upperBound - start >= 8 else { return nil }
            var size = number(file, start, 4)
            var header = 8
            if size == 1 {
                guard range.upperBound - start >= 16 else { return nil }
                size = number(file, start + 8, 8)
                header = 16
            }
            guard size >= UInt64(header), size <= UInt64(range.upperBound - start) else { return nil }
            let end = start + Int(size)
            let type = String(decoding: file[(start + 4)..<(start + 8)], as: UTF8.self)
            found.append(Atom(type: type, all: start..<end, body: (start + header)..<end))
            start = end
        }
        return found
    }

    private static func number(_ file: [UInt8], _ start: Int, _ width: Int) -> UInt64 {
        file[start..<(start + width)].reduce(0) { $0 << 8 | UInt64($1) }
    }

    /// Seconds of an m4a file, guessed from its size at 32 kbps when it can't be opened.
    static func length(of m4a: URL, bytes: Int) -> Double {
        guard let file = try? AVAudioFile(forReading: m4a) else { return Double(bytes) / 4_000 }
        return Double(file.length) / file.fileFormat.sampleRate
    }
}
