import Foundation
import CoreGraphics
setbuf(__stdoutp, nil)

struct Noise {
    var seed: UInt64
    mutating func random() -> Double {
        seed = seed &* 6364136223846793005 &+ 1442695040888963407
        return Double(seed >> 32) / 4294967296
    }
    mutating func offset(_ sigma: Double) -> Double {
        (random() + random() + random() + random() - 2) * sqrt(3) * sigma
    }
    mutating func index(_ count: Int) -> Int { Int(random() * Double(count)) }

    mutating func swipe(_ word: String, count: Int? = nil, sigma: Double = 7) -> [TouchPoint] {
        var raw: [CGPoint] = []
        let bias = CGPoint(x: offset(3), y: offset(3))
        for letter in word {
            let center = centers[letter]!
            let p = CGPoint(x: center.x + bias.x + offset(sigma), y: center.y + bias.y + offset(sigma))
            if let prev = raw.last {
                let n = max(3, Int(hypot(p.x - prev.x, p.y - prev.y) / (14 + random() * 12)))
                for j in 1..<n {
                    let f = Double(j) / Double(n)
                    raw.append(CGPoint(x: prev.x + (p.x - prev.x) * f, y: prev.y + (p.y - prev.y) * f))
                }
            }
            raw.append(p)
        }
        let n = count ?? raw.count
        var path = [TouchPoint]()
        for i in 0..<n {
            let j = i * (raw.count - 1) / (n - 1)
            let a = raw[max(0, j - 1)], b = raw[j], c = raw[min(raw.count - 1, j + 1)]
            let smooth = j == 0 || j + 1 == raw.count ? 0 : 0.21
            let x = b.x + (a.x + c.x - 2 * b.x) * smooth + offset(1.2)
            let y = b.y + (a.y + c.y - 2 * b.y) * smooth + offset(1.2)
            path.append(TouchPoint(x: x, y: y, time: Double(i) / 100))
        }
        return path
    }

    mutating func tap(_ word: String, error: Int?, landing: ClosedRange<Int> = 51...100, near: Bool = false) -> [TypedKey] {
        var taps = word.map { letter in
            let p = centers[letter]!
            return TypedKey(letter: letter, point: CGPoint(x: p.x + offset(6), y: p.y + offset(6)))
        }
        guard let error else { return taps }
        let i = index(taps.count)
        let p = centers[taps[i].letter]!
        let options = frames.filter { frame in
            let q = centers[frame.letter]!
            let d = hypot(p.x - q.x, p.y - q.y)
            return d > 0 && d < 60
        }
        let other = options[index(options.count)].letter
        let q = centers[other]!
        switch error {
        case 0:
            let f = near ? 0.51 + random() * 0.28 : Double(landing.lowerBound + index(landing.count)) / 100
            taps[i] = TypedKey(letter: other, point: CGPoint(x: p.x + f * (q.x - p.x), y: p.y + f * (q.y - p.y)))
        case 1:
            taps.remove(at: i)
        case 2:
            let letter = random() < 0.4 ? taps[i].letter : other
            taps.insert(TypedKey(letter: letter, point: centers[letter]!), at: i)
        default:
            let choices = (1..<taps.count).filter { taps[$0].letter != taps[$0 - 1].letter }
            let j = choices[index(choices.count)]
            taps.swapAt(j, j - 1)
        }
        return taps
    }
}

func footprint() -> Int {
    var vm = task_vm_info_data_t()
    var size = mach_msg_type_number_t(MemoryLayout.size(ofValue: vm) / 4)
    let result = withUnsafeMutablePointer(to: &vm) {
        $0.withMemoryRebound(to: integer_t.self, capacity: Int(size)) {
            task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &size)
        }
    }
    precondition(result == KERN_SUCCESS)
    return Int(vm.phys_footprint)
}

var frames = [KeyFrame]()
for (row, letters) in ["qwertyuiop", "asdfghjkl", "zxcvbnm"].enumerated() {
    for (i, c) in letters.enumerated() {
        let x = (Double(10 - letters.count) / 2 + Double(i)) * 39
        frames.append(KeyFrame(letter: c, frame: CGRect(x: x, y: Double(row * 48), width: 39, height: 48)))
    }
}
let centers = Dictionary(uniqueKeysWithValues: frames.map { ($0.letter, CGPoint(x: $0.frame.midX, y: $0.frame.midY)) })
let words = try String(contentsOfFile: "Tests/typing/words.txt", encoding: .utf8).split(whereSeparator: \.isWhitespace).map(String.init)
precondition(words.count == 1050 && Set(words).count == 1050)
let url = URL(fileURLWithPath: "Resources/Typing/English.bin")
let baseline = footprint()
func now() -> Double { ProcessInfo.processInfo.systemUptime * 1000 }
let start = now()
let data = try Data(contentsOf: url, options: .mappedIfSafe)
let engine = try WordEngine(data: data)
engine.setKeys(frames)
print("load ms", now() - start, "bytes", data.count, "footprint delta", footprint() - baseline)

var loadTimes = [Double]()
for _ in 0..<10 {
    let t = now()
    let mapped = try Data(contentsOf: url, options: .mappedIfSafe)
    _ = try WordEngine(data: mapped)
    loadTimes.append(now() - t)
}
print("median warm load ms", loadTimes.sorted()[5])
// Replay the original automatic replacement thresholds independently of the safer scoring checks.
let strictTaps = CommandLine.arguments.contains("--strict-taps")
struct Accuracy {
    var first = 0
    var three = 0
    var fixed = 0
    var nearFixed = 0
    var nearFirst = 0
    var changed = 0

    func check(_ count: Int) {
        precondition(first * 100 >= count * 90 && three * 100 >= count * 97)
        precondition(changed * 200 < count && nearFirst * 100 >= count * 85)
        if nearFixed * 100 < count * 85 {
            print("Below 85% near-border replacement target", nearFixed, "/", count)
            if strictTaps { exit(1) }
        }
        if fixed * 100 < count * 85 { print("Below 85% tap target", fixed, "/", count) }
    }
}

func run(_ name: String, _ words: ArraySlice<String>, seed: UInt64, total: inout Accuracy) {
    var rng = Noise(seed: seed)
    var top = 0, three = 0, correct = 0, changed = 0, wrong = 0
    var swipeTime = 0.0, tapTime = 0.0, completionTime = 0.0
    var misses = [String](), mistakes = [String](), falseChanges = [String]()
    var nearFixed = 0, nearWrong = 0, nearFirst = 0
    var byType = [0, 0, 0, 0]
    for (i, word) in words.enumerated() {
        if name == "rare" {
            let good = rng.tap(word.lowercased(), error: nil)
            if let change = engine.correct(good, typed: word, before: "").replacement {
                falseChanges.append(word + "=>" + change)
            }
            continue
        }
        let path = rng.swipe(word.lowercased())
        var t = now()
        let guesses = engine.swipe(path, before: "")
        swipeTime += now() - t
        if guesses.first?.word == word { top += 1 }
        if guesses.prefix(3).contains(where: { $0.word == word }) { three += 1 }
        else { misses.append(word + "=>" + (guesses.first?.word ?? "-")) }

        // Replay the original near-border test from the same random state.
        var nearNoise = rng
        let bad = rng.tap(word.lowercased(), error: i % 4)
        let typed = String(bad.map(\.letter))
        t = now()
        let fix = engine.correct(bad, typed: typed, before: "")
        tapTime += now() - t
        let nearResult: TapCorrection
        if i % 4 == 0 {
            let near = nearNoise.tap(word.lowercased(), error: 0, near: true)
            nearResult = engine.correct(near, typed: String(near.map(\.letter)), before: "")
        } else {
            nearResult = fix
        }
        if nearResult.replacement == word { nearFixed += 1 }
        else if nearResult.replacement != nil { nearWrong += 1 }
        if nearResult.guesses.first?.word == word { nearFirst += 1 }
        if fix.replacement == word { correct += 1; byType[i % 4] += 1 }
        else if fix.replacement != nil { wrong += 1 }
        if fix.replacement != word { mistakes.append(word + "/" + typed + "=>" + (fix.replacement ?? "-")) }
        let good = rng.tap(word.lowercased(), error: nil)
        if let change = engine.correct(good, typed: word, before: "").replacement {
            changed += 1
            falseChanges.append(word + "=>" + change)
        }
        t = now()
        _ = engine.complete(String(word.prefix(1 + i % 4)), before: "the ")
        completionTime += now() - t
    }
    if name == "rare" {
        print(seed, "rare changes", falseChanges.count, falseChanges)
        precondition(falseChanges.isEmpty)
        return
    }
    total.first += top
    total.three += three
    total.fixed += correct
    total.nearFixed += nearFixed
    total.nearFirst += nearFirst
    total.changed += changed
    let n = Double(words.count)
    let path = rng.swipe("department", count: 60)
    let t = now()
    for _ in 0..<100 { _ = engine.swipe(path, before: "") }
    let time = (now() - t) / 100
    print("seed", seed, name, words.count, "total, first/top3/fixed/changed", top, three, correct, changed, byType, "wrong", wrong)
    print("mean ms swipe/10 letters 60 points/correct/complete", swipeTime / n, time, tapTime / n, completionTime / n)
    print("footprint delta bytes", footprint() - baseline)
    print("missed top 3", misses, "false changes", falseChanges)
    if CommandLine.arguments.contains("--debug") { print("tap errors", mistakes) }
    print("Near-border fixed/wrong/first", name, seed, nearFixed, nearWrong, nearFirst, "of", words.count)
    // Check actual space replacements and wrong replacements separately. The two fixed seeds
    // exercise the original border slips and the wider range up to the next key's center.
    let limits: (near: Int, nearWrong: Int, wide: Int, wideWrong: Int)
    switch name {
    case "common": limits = seed == 42 ? (399, 9, 390, 16) : (396, 10, 383, 12)
    case "long": limits = (98, 0, 98, 0)
    case "inflected": limits = seed == 42 ? (124, 4, 123, 7) : (125, 3, 123, 3)
    // Lowercase slips toward brand names stay suggestions.
    case "modern": limits = seed == 42 ? (86, 7, 85, 8) : (86, 1, 84, 2)
    case "outside": limits = seed == 42 ? (49, 2, 44, 2) : (46, 4, 43, 4)
    default: preconditionFailure(name)
    }
    precondition(nearFixed >= limits.near && nearWrong <= limits.nearWrong &&
                 correct >= limits.wide && wrong <= limits.wideWrong && changed == 0, name)
    if name == "outside" { return }
    if Double(nearFixed) / n < 0.83 {
        print("Below 83% near-border replacement target", name, nearFixed, "/", words.count)
        if strictTaps { exit(1) }
    }
    if Double(top) / n < 0.9 || Double(three) / n < 0.97 || Double(nearFirst) / n < 0.83 {
        FileHandle.standardError.write(Data("Below target: \(name), seed \(seed)\n".utf8))
        exit(1)
    }
}
func fixture(_ name: String) throws -> [String] {
    try String(contentsOfFile: "Tests/typing/" + name + ".txt", encoding: .utf8)
        .split(separator: "\n").map(String.init)
}
let outside = try fixture("outside").flatMap { $0.split(separator: " ").map(String.init) }
let protected = try fixture("protected").map { $0.split(separator: " ").map(String.init) }
let messages = try fixture("messages")
precondition(Set(outside).count == 100 && protected.count == 4 && Set(protected.flatMap { $0 }).count >= 110)
let unseen = try fixture("unseen").map { $0.split(separator: " ").map(String.init) }
let unseenKeys = Set(unseen.flatMap { $0 }.map { $0.lowercased() })
precondition(unseen.count == 4 && unseenKeys.count == 128)
for name in ["common", "modern", "next", "keep"] {
    let source = try String(contentsOfFile: "scripts/typing/" + name + ".txt", encoding: .utf8)
    let ranked = source.lowercased().split(whereSeparator: { $0.isWhitespace || $0 == "_" }).map(String.init)
    let handList = Set(ranked)
    precondition(handList.isDisjoint(with: outside) && handList.isDisjoint(with: unseenKeys),
                 "Keep outside words independent of hand lists")
}

// Freeze the old sample for comparison. The merged code list now protects readme.
let codeTokens = Set(try String(contentsOfFile: "scripts/typing/asis.txt", encoding: .utf8)
    .split(whereSeparator: \.isWhitespace).map(String.init))
precondition(unseenKeys.intersection(codeTokens) == ["readme"])
precondition(codeTokens.count == 232)
for token in codeTokens {
    precondition(engine.correct([], typed: token, before: "").replacement == nil, token)
}
let corrections = try String(contentsOfFile: "scripts/typing/fixes.txt", encoding: .utf8)
let pairs = corrections.split(separator: "\n")
precondition(pairs.count == 314)
for line in pairs {
    let pair = line.split(separator: " ", maxSplits: 1)
    precondition(engine.correct([], typed: String(pair[0]), before: "").replacement == String(pair[1]), String(line))
}

engine.lexicon.read { view in
    for word in unseenKeys.subtracting(codeTokens) {
        let key = WordEngine.key(word)
        precondition(!view.matches(view.boundary(key), key), "Replace newly listed example " + word)
    }
}
let categories = ["names", "acronyms", "foreign", "code"]
var unseenNoise = Noise(seed: 12073)
for (name, group) in zip(categories, unseen) {
    for prefix in ["", "check "] {
        var changes = [String]()
        for word in group {
            let keys = unseenNoise.tap(word.lowercased(), error: nil)
            if let change = engine.correct(keys, typed: word, before: prefix).replacement {
                changes.append(word + "=>" + change)
            }
        }
        print("Unseen", name, prefix.isEmpty ? "start" : "middle", "changes", changes.count, "/", group.count, changes)
    }
}

// Same words, error position, neighbor and random seed from the border through the center.
for band in [51...64, 65...78, 79...89, 90...100] {
    var rng = Noise(seed: 848)
    var fixed = 0, wrong = 0, top = 0
    for word in words.prefix(500) {
        let keys = rng.tap(word.lowercased(), error: 0, landing: band)
        let result = engine.correct(keys, typed: String(keys.map(\.letter)), before: "")
        if result.replacement == word { fixed += 1 }
        else if result.replacement != nil { wrong += 1 }
        if result.guesses.prefix(3).contains(where: { $0.word == word }) { top += 1 }
    }
    print("Neighbor landing %", band, "of 500, fixed/wrong/top3", fixed, wrong, top)
}

func checkMessages(seed: UInt64) {
    var rng = Noise(seed: seed)
    for (name, words) in zip(categories, protected) {
        var changed = [String]()
        for word in words {
            let good = rng.tap(word.lowercased(), error: nil)
            for keys in [[], good] {
                if let wrong = engine.correct(keys, typed: word, before: "Ask ").replacement {
                    changed.append(word + "=>" + wrong)
                }
            }
        }
        print(seed, name, "changes", changed.count, "/", words.count * 2, changed)
        precondition(changed.isEmpty, "Avoid replacing names, acronyms, borrowed words and code")
    }
    var clean = 0, changes = 0, errors = 0, fixed = 0, wrong = 0, top3 = 0
    for message in messages {
        var before = ""
        for token in message.split(separator: " ") {
            let word = String(token)
            let good = rng.tap(word.lowercased(), error: nil)
            clean += 1
            if engine.correct(good, typed: word, before: before).replacement != nil { changes += 1 }
            if word.count >= 3 {
                let bad = rng.tap(word.lowercased(), error: rng.index(4))
                var typed = String(bad.map(\.letter))
                if word.first!.isUppercase { typed = typed.prefix(1).uppercased() + typed.dropFirst() }
                if word == word.uppercased() { typed = typed.uppercased() }
                let result = engine.correct(bad, typed: typed, before: before)
                errors += 1
                if result.replacement == word { fixed += 1 }
                else if result.replacement != nil { wrong += 1 }
                if result.guesses.prefix(3).contains(where: { $0.word == word }) { top3 += 1 }
            }
            before += word + " "
        }
    }
    // One slip for "split" gives "spilt", which is a word in most regions.
    precondition(changes == 0 && fixed >= (seed == 42 ? 110 : 115) && wrong <= (seed == 42 ? 4 : 2))
    print(seed, "messages changed", changes, "/", clean, "mistakes", errors, "fixed/wrong/top3", fixed, wrong, top3)
}

for seed: UInt64 in [42, 1987] {
    var total = Accuracy()
    run("common", words[..<500], seed: seed, total: &total)
    run("long", words[500..<600], seed: seed, total: &total)
    total.check(600)
    run("inflected", words[600..<750], seed: seed, total: &total)
    run("modern", words[750..<850], seed: seed, total: &total)
    total.check(850)
    checkMessages(seed: seed)
    run("outside", outside[...], seed: seed, total: &total)
    run("rare", words[850...], seed: seed, total: &total)
}

func replacement(_ word: String) -> String? { engine.correct([], typed: word, before: "").replacement }
func examples() {
    func check(_ ok: Bool, _ hint: String = "", line: Int = #line) {
        if !ok { FileHandle.standardError.write(Data("Check failed on line \(line) \(hint)\n".utf8)) }
        precondition(ok)
    }
    check((try? WordEngine(data: Data(data.prefix(256)))) == nil)
    check(engine.next(after: "Can you ").first?.word == "please")
    check(engine.next(after: "can. You ").first?.word == "are")
    check(engine.next(after: "thank ").first?.word == "you")
    check(engine.next(after: "good. ").first?.word == "I")
    check(engine.complete("MOR", before: "good ").first?.word == "MORNING")
    check(engine.complete("Hel", before: "").contains { $0.word == "Hello" })
    check(engine.correct([], typed: "thankyou", before: "").guesses.contains { $0.word == "thank you" })
    for (typed, expected) in [("dont", "don't"), ("im", "I'm"), ("DONT", "DON'T"), ("Teh", "The")] {
        check(replacement(typed) == expected, "Unexpected correction of \(typed)")
    }
    for (typed, expected) in [
        ("i'm", "I'm"), ("i’ll", "I'll"), ("i've", "I've"), ("i'd", "I'd"), ("monday", "Monday"), ("january", "January"),
        ("english", "English"), ("london", "London"), ("iphone", "iPhone"), ("alot", "a lot"), ("Alot", "A lot"),
        ("definately", "definitely"), ("seperate", "separate"), ("independant", "independent"), ("calender", "calendar"),
        ("publically", "publicly"), ("tommorow", "tomorrow"), ("DEFINATELY", "DEFINITELY"),
    ] {
        check(replacement(typed) == expected, "\(typed) became \(replacement(typed) ?? "nothing")")
    }
    // Words of people who write code, small words that are also names, and stretched ones stay as they are.
    for typed in [
        "args", "npx", "todo", "env", "auth", "vm", "ur", "tmux", "dev", "git", "id", "api", "mark", "rose", "max",
        "san", "ides", "wifi", "march", "target", "windows", "arun", "hellooo", "sooo", "it's",
    ] {
        check(replacement(typed) == nil, "\(typed) became \(replacement(typed) ?? "nothing")")
    }
    check(engine.correct([], typed: "helloo", before: "").guesses.allSatisfy { $0.word != "hellooo" })
    var clean = Noise(seed: 5)
    func swiped(_ word: String) -> [String] {
        engine.swipe(clean.swipe(word, sigma: 1), before: "").map(\.word)
    }
    check(!swiped("hello").contains("hellooo") && !swiped("so").contains("sooo"))
    for word in ["mark", "rose", "grace", "chase", "max"] {
        check(swiped(word).first == word, "swiped \(word) gave \(swiped(word))")
    }
    check(replacement("well") == nil)
    check(replacement("i") == "I")
    check(replacement("shit") == nil)
    check(replacement("we’ll") == nil)
    check(replacement("r2d2") == nil)
    check(engine.swipe([], before: "").isEmpty)
    engine.addPersonal(["Zerovia", "fuck"])
    check(replacement("zerovua") == "Zerovia")
    var rng = Noise(seed: 77)
    check(engine.swipe(rng.swipe("zerovia"), before: "").first?.word == "Zerovia")
    check(engine.complete("zerov", before: "").first?.word == "Zerovia")
    check(replacement("zerovia") == "Zerovia", "a name typed small")
    let common = [engine.complete("an", before: ""), engine.complete("ma", before: "")]
    let names = ["Anna", "Andy", "Mason", "Max", "Bill", "Art", "Drew", "Faith", "Joy", "Rich", "Summer", "Angelo", "Marge"]
    engine.addPersonal(names)
    check([engine.complete("an", before: ""), engine.complete("ma", before: "")] == common, "names before common words")
    for word in ["bill", "art", "drew", "faith", "joy", "rich", "summer"] {
        check(swiped(word).first == word, "swiped \(word) gave \(swiped(word))")
        check(replacement(word) == nil, "\(word) became a name")
    }
    names.forEach(engine.forget)
    engine.learn("teh")
    engine.learn("teh")
    check(replacement("teh") == nil)
    let saved = engine.learned
    engine.forget("teh")
    check(replacement("teh") == "the")
    engine.restore(learned: saved)
    check(replacement("teh") == nil)
    check(!engine.complete("fuc", before: "").contains { $0.word == "fuck" })
    engine.learn("fuck")
    check(engine.complete("fuc", before: "").contains { $0.word == "fuck" })
    engine.forget("fuck")
    check(!engine.complete("fuc", before: "").contains { $0.word == "fuck" })
    print("Behavior checks passed")
}
examples()

// Every spelling of every region stays as typed, on every phone. Only the offers differ.
func regionChecks() throws {
    func check(_ ok: Bool, _ hint: String, line: Int = #line) {
        if !ok { FileHandle.standardError.write(Data("Check failed on line \(line) \(hint)\n".utf8)) }
        precondition(ok)
    }
    func taps(_ word: String) -> [TypedKey] {
        word.lowercased().compactMap { c in centers[c].map { TypedKey(letter: c, point: $0) } }
    }
    for (language, region) in [
        ("en-US", EnglishRegion.american), ("en", .american), ("en-PH", .american), ("en-GB", .british), ("en-IN", .british),
        ("en-IE", .british), ("en-ZA", .british), ("en-CA", .canadian), ("en-AU", .australian), ("en-NZ", .australian),
    ] {
        check(EnglishRegion(language: language) == region, language)
    }
    let messages = [
        "I want to apologise for that", "we should prioritise the work", "please analyse the data",
        "please summarise the call", "I memorise the words", "we categorise the bills", "to emphasise the point",
        "I learnt a lot", "cosy cafe", "the colour of my favourite centre", "maths is one metre away",
        "I want to apologize for the color of the center", "cups, etc. and some ice", "See you Wed at five", "see you wed",
        "Wed at five", "It is 5 cm wide", "back in 2 hrs or so", "6 oz", "20 pcs", "My bff is here", "gm everyone", "co worker",
        "Press alt and tab", "dept mgr said misc stuff", "hw is due", "the op said so", "Thurs or fri", "pre org com hr",
    ]
    for region in EnglishRegion.allCases {
        let test = try WordEngine(data: data, region: region)
        test.setKeys(frames)
        for message in messages {
            var before = ""
            for word in message.split(separator: " ").map(String.init) {
                let change = test.correct(taps(word), typed: word, before: before).replacement
                check(change == nil, "\(region): \(message): \(word) became \(change ?? "")")
                before += word + " "
            }
        }
        let regional = test.lexicon.read { view in
            (0..<view.count).filter { i in EnglishRegion.allCases.contains { view.isElsewhere(i, $0) } }.map(view.word)
        }
        check(regional.count > 5000, "\(regional.count) regional spellings")
        for word in regional {
            let change = test.correct(taps(word), typed: word, before: "the ").replacement
            check(change == nil, "\(region): \(word) became \(change ?? "")")
        }
        let (theirs, other) = region == .american ? ("color", "colour") : ("colour", "color")
        for prefix in ["colo", "col"] {
            let offers = test.complete(prefix, before: "").map(\.word)
            check(offers.contains(theirs) && !offers.contains(other), "\(region): \(prefix) offered \(offers)")
        }
        var rng = Noise(seed: 5)
        let swiped = test.swipe(rng.swipe(theirs, sigma: 1), before: "").map(\.word)
        check(swiped.first == theirs && !swiped.contains(other), "\(region): swiped \(swiped)")
        let typo = test.correct([], typed: theirs + "r", before: "").guesses.map(\.word)
        check(typo.first == theirs && !typo.contains(other), "\(region): \(typo)")
        let next = test.context("do me a ")
        check(next.allSatisfy { $0 != (region == .american ? "favour" : "favor") }, "\(region): \(next)")
        // The other spelling of the same word does not stop a slip being put right in the phone's own.
        let slips = region == .british || region == .australian
            ? [("realie", "realise"), ("organiation", "organisation"), ("travekling", "travelling")]
            : [("realie", "realize"), ("organiation", "organization")]
        for (slip, word) in slips + [("ave", "have")] {
            let change = test.correct(taps(slip), typed: slip, before: "the ").replacement
            check(change == word, "\(region): \(slip) became \(change ?? "nothing")")
        }
    }
    // Written in America too, though the word list's American tiers leave them out.
    let american = try WordEngine(data: data, region: .american)
    american.setKeys(frames)
    for word in ["cancelled", "cancelling", "theatre", "dreamt"] {
        let offers = american.complete(String(word.dropLast()), before: "").map(\.word)
        check(offers.contains(word), "\(word): \(offers)")
    }
    check(american.correct(taps("thearte"), typed: "thearte", before: "the ").replacement == "theatre", "thearte")
    print("Region checks passed")
}
try regionChecks()

func stress() {
    var rng = Noise(seed: 90125)
    var first = 0, three = 0
    for word in words.prefix(850) {
        let path = rng.swipe(word.lowercased(), sigma: 11)
        let guesses = engine.swipe(path, before: "")
        if guesses.first?.word == word { first += 1 }
        if guesses.prefix(3).contains(where: { $0.word == word }) { three += 1 }
    }
    print("Higher noise, seed 90125, first/top3", first, three)

    func token(_ i: Int) -> String {
        let suffix = [i / 676, (i / 26) % 26, i % 26].map { UInt8($0 + 97) }
        return "zexample" + String(decoding: suffix, as: UTF8.self)
    }
    for i in 0..<4096 { engine.learn(token(i)) }
    engine.addPersonal((4096..<5120).map(token))
    let saved = engine.learned
    print("Full vocabulary footprint delta bytes", footprint() - baseline)
    engine.restore(learned: saved)
    print("After restore footprint delta bytes", footprint() - baseline)
    precondition(engine.complete("zexample", before: "").count == 5)
    // The oldest one-time entries go first, even after a save and restore.
    for i in 0..<200 { engine.learn(token(5120 + i)) }
    let snapshot = engine.vocabulary
    precondition(snapshot.history.count == 4096 && snapshot.history[token(0)] == nil)
    for i in 5120..<5320 { precondition(snapshot.history[token(i)] != nil) }
    precondition(snapshot.history[token(4095)] != nil && snapshot.history["teh"]?.count == 2)
    var correction = [Double](), swipe = [Double]()
    for word in words.prefix(100) {
        let keys = rng.tap(word.lowercased(), error: 0)
        let typed = String(keys.map(\.letter))
        let path = rng.swipe(word.lowercased())
        let start = now()
        _ = engine.correct(keys, typed: typed, before: "the ")
        let middle = now()
        _ = engine.swipe(path, before: "the ")
        let end = now()
        correction.append(middle - start)
        swipe.append(end - middle)
    }
    for (kind, samples) in [("correction", correction), ("swipe", swipe)] {
        print("Full vocabulary", kind, "mean/p95/max ms", samples.reduce(0, +) / 100,
              samples.sorted()[94], samples.max()!)
    }
}
stress()
func regressions() throws {
    let test = try WordEngine(data: data)
    test.setKeys(frames)
    var failures = [String]()
    func expect(_ ok: Bool, _ label: String) {
        if !ok { failures.append(label) }
    }
    func fix(_ word: String, _ before: String = "") -> String? {
        test.correct([], typed: word, before: before).replacement
    }
    let filter = data.range(of: Data("contains ".utf8))!.lowerBound
    let end = data[filter...].firstIndex(of: 0)!
    expect((try? WordEngine(data: Data(data[..<end]))) == nil, "missing terminator")
    expect(data.range(of: Data("Copyright (c) J Ross Beresford 1993-1999".utf8)) != nil, "UKACD")
    for word in ["TEH", "IM", "HR", "Tuan", "Idris", "Mr", "tmux", "rsync", "amma", "appa", "hai", "standup", "por"] {
        expect(fix(word, "Ask ") == nil, word)
    }
    expect(fix("Teh", "Hello! ") == "The" && fix("Teh", "ask ") == nil, "sentence case")
    for word in ["scrap", "scrape", "scraped", "scraper", "scrapbook", "scrappy", "skyscraper",
                 "retardant", "swank", "Dickens", "Dickson", "snigger", "niggle", "Scunthorpe"] {
        expect(test.complete(word, before: "").contains { $0.word == word }, word)
    }
    var rng = Noise(seed: 812)
    for word in ["darkie", "darky", "wog", "dago", "yid", "squaw", "mongoloid", "cripple",
                 "midget", "coolie", "midgets", "coolies", "cripples", "squaws"] {
        test.addPersonal([word])
        test.learn(word)
        expect(test.vocabulary.personal[word] == nil && test.vocabulary.history[word] == nil, "never store " + word)
        expect(!test.complete(word, before: "").contains { $0.word == word } && fix(word) == nil, word)
        expect(!test.correct([], typed: word + "x", before: "").guesses.contains { $0.word == word }, "suggest " + word)
        expect(!test.swipe(rng.swipe(word, sigma: 0), before: "").contains { $0.word == word }, "swipe " + word)
    }
    for word in ["crap", "dick", "retard", "wank", "cunt", "crappy", "wanking", "retarded"] {
        expect(!test.complete(word, before: "").contains { $0.word == word }, word)
    }
    test.learn("Thanks")
    test.learn("Thanks")
    expect(test.complete("than", before: "many ").first?.word == "thanks", "Thanks")
    expect(test.complete("Iph", before: "").first?.word == "iPhone", "iPhone")
    expect(test.complete("Eb", before: "").contains { $0.word == "eBay" }, "eBay")
    test.learn("i")
    expect(fix("i") == nil, "undo i")
    test.learn("teh")
    expect(!test.correct([], typed: "teg", before: "").guesses.contains { $0.word == "teh" }, "single keep")
    test.addPersonal(["Mary Jane", "Jean-Luc", "Smith Jr.", "José", "Zoë", "Anne‑Marie", "user@example.com"])
    expect(test.vocabulary.personal["com"] == nil, "no email fragments")
    for word in ["Mary", "Jane", "Jean", "Luc", "Smith", "Jr", "José", "Zoë", "Anne", "Marie"] {
        expect(test.vocabulary.personal[word.lowercased()] != nil, word)
    }
    for (plain, name) in [("jose", "José"), ("zoe", "Zoë")] {
        expect(test.complete(plain, before: "").contains { $0.word == name }, "complete " + name)
        expect(test.correct([], typed: plain, before: "").guesses.first?.word == name, "correct " + name)
        expect(test.swipe(rng.swipe(plain, sigma: 0), before: "").contains { $0.word == name }, "swipe " + name)
        expect(fix(name) == nil, name)
    }
    for before in ["Thanks, ", "See you at 5 ", "Hello 😀 ", "unlistedword "] {
        expect(test.next(after: before).isEmpty, before)
    }
    expect(test.next(after: "end\n ").first?.word == "I", "newline")
    test.restore(learned: Data(#"{"words":{"teh":2,"bad word":1,"bad":99,"invalid":"x"},"singletons":[null],"saturated":true}"#.utf8))
    expect(test.vocabulary.history.count == 1 && test.vocabulary.history["teh"]?.count == 2, "partial restore")
    expect(!test.vocabulary.saturated, "room after partial restore")
    let full = Dictionary(uniqueKeysWithValues: (0..<4096).map { n in
        let suffix = [n / 676, n / 26 % 26, n % 26].map { UInt8(97 + $0) }
        return ("zfull" + String(decoding: suffix, as: UTF8.self), 2)
    })
    test.restore(learned: try JSONSerialization.data(withJSONObject: ["words": full, "saturated": false]))
    test.learn("another")
    expect(test.vocabulary.saturated && fix("teh") == nil, "protected capacity")
    test.forget("zfullaaa")
    expect(!test.vocabulary.saturated && fix("teh") == "the", "forget")
    print("Regression failures", failures)
    precondition(failures.isEmpty)
}
try regressions()
