import Foundation

/// Puts a header before the keyboard's bare samples, so that iOS can open them.
enum WaveFile {
    static let sampleRate = 16_000

    static func header(bytes: Int) -> Data {
        var header = Data()
        func add(_ text: String) { header.append(Data(text.utf8)) }
        func add(_ value: Int, _ size: Int) {
            for index in 0..<size { header.append(UInt8(truncatingIfNeeded: value >> (8 * index))) }
        }
        add("RIFF")
        add(36 + bytes, 4)
        add("WAVEfmt ")
        add(16, 4)
        // Plain samples, one channel.
        add(1, 2)
        add(1, 2)
        add(sampleRate, 4)
        add(sampleRate * 2, 4)
        add(2, 2)
        add(16, 2)
        add("data")
        add(bytes, 4)
        return header
    }

    static func write(_ pcm: URL, to wav: URL) throws {
        let input = try FileHandle(forReadingFrom: pcm)
        defer { try? input.close() }
        let bytes = Int(try input.seekToEnd()) / 2 * 2
        try input.seek(toOffset: 0)
        #if os(iOS)
        let options: Data.WritingOptions = .completeFileProtectionUntilFirstUserAuthentication
        #else
        let options: Data.WritingOptions = []
        #endif
        try header(bytes: bytes).write(to: wav, options: options)
        let output = try FileHandle(forWritingTo: wav)
        defer { try? output.close() }
        try output.seekToEnd()
        var left = bytes
        while left > 0 {
            let copied = try autoreleasepool { () throws -> Int in
                guard let block = try input.read(upToCount: min(left, 1 << 16)), !block.isEmpty else { return 0 }
                try output.write(contentsOf: block)
                return block.count
            }
            guard copied > 0 else { return }
            left -= copied
        }
    }
}
