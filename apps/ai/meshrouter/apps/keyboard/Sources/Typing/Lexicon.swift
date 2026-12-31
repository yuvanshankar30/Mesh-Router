import Foundation

/// Whose spellings are offered. The numbers are flags in the word list.
nonisolated enum EnglishRegion: Int, Sendable, CaseIterable {
    case american = 8, british = 16, canadian = 32, australian = 64

    /// Of a phone's language, as "en-IN". Most of the world spells the British way.
    init(language: String) {
        let language = Locale.Language(identifier: language)
        let region = language.region?.identifier ?? ""
        switch region {
        case "CA": self = .canadian
        case "AU", "NZ": self = .australian
        default:
            let british = ["GB", "001", "150"]
            self = british.contains(region) || british.contains(language.parent?.region?.identifier ?? "")
                ? .british : .american
        }
    }
}

// Offsets are relative to the mapped bytes, including when data is a slice.
nonisolated struct Lexicon: Sendable {
    enum Failure: Error { case invalidData }

    let data: Data
    let count: Int
    private let table: Int
    private let excludedParts: [String]
    private let excludedWords: Set<String>

    private let blocked: Set<String>
    let keep: Set<String>

    func neverOffer(_ word: String) -> Bool {
        blocked.contains(word)
    }

    func excluded(_ lower: String) -> Bool {
        excludedWords.contains(lower) || excludedParts.contains { lower.contains($0) }
    }

    init(data: Data) throws {
        let (count, table, filters) = try data.withUnsafeBytes { raw -> (Int, Int, String) in
            guard (12..<4_000_000).contains(raw.count), raw.prefix(4).elementsEqual("MRE2".utf8) else {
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
            guard end + 8 <= raw.count else { throw Failure.invalidData }
            let rows = view.number(end)
            let base = end + 8 + 4 * rows
            guard base <= raw.count else { throw Failure.invalidData }
            var offset = 0
            for i in 0...rows {
                let next = view.number(end + 4 + i * 4)
                guard next >= offset, base + next <= raw.count else { throw Failure.invalidData }
                offset = next
            }
            let filters = raw[(base + offset)...].prefix(while: { $0 != 0 })
            guard filters.endIndex < raw.endIndex, filters.count < 8192 else { throw Failure.invalidData }
            return (count, end, String(decoding: filters, as: UTF8.self))
        }
        self.data = data
        self.count = count
        self.table = table
        var lists = [String: [String]]()
        for line in filters.split(separator: "\n") {
            let words = line.split(separator: " ").map(String.init)
            if let first = words.first { lists[first] = Array(words.dropFirst()) }
        }
        guard let parts = lists["contains"], let exact = lists["exact"],
              let never = lists["never"] else { throw Failure.invalidData }
        excludedParts = parts
        keep = Set(lists["keep"] ?? [])
        blocked = Set(never)
        excludedWords = Set(exact).union(blocked)
    }

    func followers(_ key: String) -> [String] {
        read { view in
            var low = 0, high = view.number(table)
            let base = table + 8 + 4 * high
            while low < high {
                let i = (low + high) / 2
                let start = base + view.number(table + 4 + i * 4)
                let end = base + view.number(table + 8 + i * 4)
                let row = view.raw[start..<end]
                let label = row.prefix(while: { $0 != 32 })
                if label.elementsEqual(key.utf8) {
                    return row.dropFirst(label.count).split(separator: 32).map { String(decoding: $0, as: UTF8.self) }
                }
                if label.lexicographicallyPrecedes(key.utf8) { low = i + 1 } else { high = i }
            }
            return []
        }
    }

    /// What a common misspelling becomes. Nil for everything else.
    func fix(_ lower: String) -> String? {
        let words = followers("=" + lower)
        return words.isEmpty ? nil : words.joined(separator: " ")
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
        /// Only ever what the person wrote, as "sooo" and "stdin": no guess for another word.
        func isAsIs(_ i: Int) -> Bool { raw[19 + i * 8] & 1 != 0 }
        /// Of a person, a place or a brand.
        func isName(_ i: Int) -> Bool { raw[19 + i * 8] & 2 != 0 }
        /// Listed with a capital, but a word without one too, as "March".
        func isSmallToo(_ i: Int) -> Bool { raw[19 + i * 8] & 4 != 0 }
        /// A right spelling, but of other regions: "color" on a British phone.
        func isElsewhere(_ i: Int, _ region: EnglishRegion) -> Bool {
            let regions = Int(raw[19 + i * 8]) & 0x78
            return regions != 0 && regions & region.rawValue == 0
        }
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
