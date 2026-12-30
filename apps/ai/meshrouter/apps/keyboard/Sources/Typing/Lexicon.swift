import Foundation

// Offsets are relative to the mapped bytes, including when data is a slice.
nonisolated struct Lexicon: Sendable {
    enum Failure: Error { case invalidData }

    let data: Data
    let count: Int
    let contexts: [String: [String]]
    private let excludedParts: [String]
    private let excludedWords: Set<String>

    func excluded(_ lower: String) -> Bool {
        excludedWords.contains(lower) || excludedParts.contains { lower.contains($0) }
    }

    init(data: Data) throws {
        let (count, context) = try data.withUnsafeBytes { raw -> (Int, String) in
            guard (12..<4_000_000).contains(raw.count), raw.prefix(4).elementsEqual("MRE1".utf8) else {
                throw Failure.invalidData
            }
            let count = Int(raw.loadUnaligned(fromByteOffset: 4, as: UInt32.self))
            let size = Int(raw.loadUnaligned(fromByteOffset: 8, as: UInt32.self))
            let view = View(raw: raw, count: count)
            let end = view.letters + size
            guard count > 0, end < raw.count else { throw Failure.invalidData }
            // Validate all addresses once before the inner loops index key centers.
            for i in 0..<count {
                let offset = view.number(12 + 8 * i)
                let length = Int(raw[16 + 8 * i])
                guard (1...25).contains(length), offset + length <= size,
                      Int(raw[18 + 8 * i]) < length, view.id(i) < count else { throw Failure.invalidData }
            }
            for i in 0..<676 {
                guard view.start(i) <= view.start(i + 1), view.start(i + 1) <= count else {
                    throw Failure.invalidData
                }
            }
            for i in view.letters..<end where !(97...122).contains(raw[i] | 32) {
                throw Failure.invalidData
            }
            guard raw.count - end < 65_536 else { throw Failure.invalidData }
            return (count, String(decoding: raw[end...], as: UTF8.self))
        }
        self.data = data
        self.count = count
        var table = [String: [String]]()
        for line in context.split(separator: "\n") {
            let words = line.split(separator: " ").map(String.init)
            if let first = words.first { table[first] = Array(words.dropFirst()) }
        }
        excludedParts = table.removeValue(forKey: "contains") ?? []
        excludedWords = Set(table.removeValue(forKey: "exact") ?? [])
        contexts = table
    }

    func read<T>(_ body: (View) -> T) -> T {
        data.withUnsafeBytes { body(View(raw: $0, count: count)) }
    }

    nonisolated struct View {
        let raw: UnsafeRawBufferPointer
        let count: Int
        var buckets: Int { 12 + 8 * count }
        var indices: Int { buckets + 677 * 4 }
        var letters: Int { indices + count * 4 }

        func number(_ offset: Int) -> Int { Int(raw.loadUnaligned(fromByteOffset: offset, as: UInt32.self)) }
        func id(_ i: Int) -> Int { number(indices + 4 * i) }
        func start(_ group: Int) -> Int { number(buckets + 4 * group) }
        func weight(_ i: Int) -> Int { Int(raw[17 + i * 8]) }
        func length(_ i: Int) -> Int { Int(raw[16 + i * 8]) }
        func bytes(_ i: Int) -> Slice<UnsafeRawBufferPointer> {
            let base = letters + number(12 + 8 * i)
            return raw[base..<(base + length(i))]
        }

        func word(_ i: Int) -> String {
            let offset = Int(raw[18 + i * 8])
            let chars = bytes(i)
            if offset == 0 { return String(decoding: chars, as: UTF8.self) }
            var result = Array(chars)
            result.insert(39, at: offset)
            return String(decoding: result, as: UTF8.self)
        }

        // Lower bound. For the upper bound, skip every equal prefix.
        func boundary(_ key: [UInt8], upper: Bool = false) -> Int {
            var low = 0, high = count
            while low < high {
                let i = (low + high) / 2
                let base = letters + number(12 + 8 * i)
                let n = length(i)
                var less = n < key.count || upper
                for j in 0..<min(n, key.count) {
                    let c = raw[base + j] | 32
                    if c != key[j] {
                        less = c < key[j]
                        break
                    }
                }
                if less { low = i + 1 } else { high = i }
            }
            return low
        }

        func matches(_ i: Int, _ key: [UInt8]) -> Bool {
            guard i < count, length(i) == key.count else { return false }
            let base = letters + number(12 + 8 * i)
            for j in key.indices where raw[base + j] | 32 != key[j] { return false }
            return true
        }
    }
}
