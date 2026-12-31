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

    mutating func tap(_ word: String, error: Int?) -> [TypedKey] {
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
            let f = Double(51 + index(50)) / 100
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
struct Accuracy {
    var first = 0
    var three = 0
    var fixed = 0
    var changed = 0

    func check(_ count: Int) {
        precondition(first * 100 >= count * 90 && three * 100 >= count * 97)
        precondition(changed * 200 < count)
        if fixed * 100 < count * 85 { print("Below 85% tap target", fixed, "/", count) }
    }
}

func run(_ name: String, _ words: ArraySlice<String>, seed: UInt64, total: inout Accuracy) {
    var rng = Noise(seed: seed)
    var top = 0, three = 0, correct = 0, changed = 0, wrong = 0
    var swipeTime = 0.0, tapTime = 0.0, completionTime = 0.0
    var misses = [String](), mistakes = [String](), falseChanges = [String]()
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

        let bad = rng.tap(word.lowercased(), error: i % 4)
        let typed = String(bad.map(\.letter))
        t = now()
        let fix = engine.correct(bad, typed: typed, before: "")
        tapTime += now() - t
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
    total.changed += changed
    let n = Double(words.count)
    let path = rng.swipe("department", count: 60)
    let t = now()
    for _ in 0..<100 { _ = engine.swipe(path, before: "") }
    let time = (now() - t) / 100
    print("seed", seed, name, words.count, "total, first/top3/fixed/changed", top, three, correct, changed, byType, "wrong", wrong)
    print("mean ms swipe/10 letters 60 points/correct/complete", swipeTime / n, time, tapTime / n, completionTime / n)
    print("footprint delta bytes", footprint() - baseline)
    if Double(top) / n < 0.9 || Double(three) / n < 0.97 || Double(correct) / n < 0.85 || Double(changed) / n >= 0.005 {
        print("Below target", name, seed)
    }
    print("missed top 3", misses, "false changes", falseChanges)
    if CommandLine.arguments.contains("--debug") { print("tap errors", mistakes) }
}
func fixture(_ name: String) throws -> [String] {
    try String(contentsOfFile: "Tests/typing/" + name + ".txt", encoding: .utf8)
        .split(separator: "\n").map(String.init)
}
let outside = try fixture("outside").flatMap { $0.split(separator: " ").map(String.init) }
let protected = try fixture("protected").map { $0.split(separator: " ").map(String.init) }
let messages = try fixture("messages")
precondition(outside.count == 100 && Set(protected.flatMap { $0 }).count >= 110)

func checkMessages(seed: UInt64) {
    var rng = Noise(seed: seed)
    for (name, words) in zip(["names", "acronyms", "foreign", "code"], protected) {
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
}
stress()
