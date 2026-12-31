import CoreGraphics
import Foundation

// What typing does, with made-up words, clock and text field, and at the end once with the real word list.
// One block for each rule. Everything here is made up.

var failures = 0
func check(_ condition: Bool, _ name: String, line: Int = #line) {
    if condition { return }
    failures += 1
    print("FAIL line \(line): \(name)")
}
func same<T: Equatable>(_ got: T, _ wanted: T, _ name: String, line: Int = #line) {
    check(got == wanted, "\(name): \(got), not \(wanted)", line: line)
}

/// Knows what it is told. Asked from any thread, as the real one.
nonisolated final class FakeBrain: WordBrain, @unchecked Sendable {
    private let lock = NSLock()
    var fixes: [String: String] = [:]
    var longer: [String: [String]] = [:]
    var near: [String: [String]] = [:]
    var following = ["you", "the", "to"]
    var swipes = ["hello", "hells", "jello"]
    var keys: [KeyFrame] = []
    var asked: [(word: String, before: String, keys: [TypedKey])] = []
    var swipedAfter: [String] = []
    var names: [String] = []
    var kept: [String] = []
    /// Of `correct` on the main thread, which the person waits for.
    var askedOnMain = 0
    /// While set, questions from other threads wait.
    var hold = false

    private func waited() {
        if Thread.isMainThread { return }
        while hold { usleep(500) }
    }
    func setKeys(_ keys: [KeyFrame]) { self.keys = keys }
    func swipe(_ path: [TouchPoint], before: String) -> [WordGuess] {
        waited()
        lock.withLock { swipedAfter.append(before) }
        return swipes.map { WordGuess(word: $0, score: 1) }
    }
    func correct(_ keys: [TypedKey], typed: String, before: String) -> TapCorrection {
        waited()
        lock.withLock {
            if Thread.isMainThread { askedOnMain += 1 }
            asked.append((typed, before, keys))
        }
        let better = fixes[typed.lowercased()].map { typed.first?.isUppercase == true ? $0.capitalized : $0 }
        let guesses = [better].compactMap { $0 } + (near[typed.lowercased()] ?? [])
        return TapCorrection(guesses: guesses.map { WordGuess(word: $0, score: 1) }, replacement: better)
    }
    func complete(_ prefix: String, before: String) -> [WordGuess] {
        (longer[prefix.lowercased()] ?? []).map { WordGuess(word: $0, score: 1) }
    }
    func next(after before: String) -> [WordGuess] {
        waited()
        return following.map { WordGuess(word: $0, score: 1) }
    }
    func addPersonal(_ words: [String]) { names += words }
    func learn(_ word: String) { kept.append(word) }
    var learned: Data { Data(kept.joined(separator: " ").utf8) }
    func restore(learned: Data) { kept = String(decoding: learned, as: UTF8.self).split(separator: " ").map(String.init) }
}

final class FakeField: TypingField {
    var id: UUID? = UUID()
    var text = ""
    var tail = ""
    /// Set while iOS still shows the keyboard an older text, or only a part.
    var shown: String?
    var selection = ""
    var traits = TypingTraits()
    var before: String? { shown ?? text }
    var after: String? { tail }
    var hasSelection: Bool { !selection.isEmpty }
    var deletes = 0
    var inserts: [String] = []
    func insert(_ new: String) {
        inserts.append(new)
        selection = ""
        text += new
    }
    func deleteBackward() {
        deletes += 1
        if !selection.isEmpty { return selection = "" }
        if !text.isEmpty { text.removeLast() }
    }
    func moveCursor(by count: Int) {
        for _ in 0..<abs(count) {
            if count < 0, let last = text.popLast() { tail = String(last) + tail }
            if count > 0, !tail.isEmpty { text.append(tail.removeFirst()) }
        }
    }
}

let layout: [KeyFrame] = ["qwertyuiop", "asdfghjkl", "zxcvbnm"].enumerated().flatMap { row, letters in
    letters.enumerated().map { place, letter in
        KeyFrame(
            letter: letter,
            frame: CGRect(
                x: 6.5 + (Double(10 - letters.count) / 2 + Double(place)) * 39.5, y: 8 + Double(row) * 54, width: 33.5,
                height: 43))
    }
}
func middle(_ letter: Character) -> CGPoint {
    let frame = layout.first { $0.letter == letter }!.frame
    return CGPoint(x: frame.midX, y: frame.midY)
}

final class Rig {
    final class Time {
        var now = Date()
        var waits: [@MainActor () -> Void] = []
    }
    let time = Time()
    let brain = FakeBrain()
    let field = FakeField()
    let suite = "meshrouter.typing.test.\(UUID().uuidString)"
    let folder = FileManager.default.temporaryDirectory.appending(path: "typing-\(UUID().uuidString)")
    let store: TypingStore
    let model: TypingModel
    var edits = 0

    init(
        _ text: String = "", traits: TypingTraits = TypingTraits(), english: Bool = true,
        brain load: (@Sendable () throws -> any WordBrain)? = nil
    ) async {
        store = TypingStore(defaults: UserDefaults(suiteName: suite)!, folder: folder, isEnglish: english)
        let time = time
        let brain = brain
        model = TypingModel(store: store, brain: load ?? { brain }, now: { time.now }, wait: { time.waits.append($1) })
        field.text = text
        field.traits = traits
        model.field = field
        model.setKeys(layout)
        model.onEdit = { [weak self] in self?.edits += 1 }
        model.opened()
        await settle()
    }
    deinit { UserDefaults().removePersistentDomain(forName: suite) }

    func settle() async {
        var last: Task<Void, Never>?
        while model.work != last {
            last = model.work
            await last?.value
        }
    }
    func pass(_ seconds: Double) {
        time.now += seconds
        let waits = time.waits
        time.waits = []
        for act in waits { act() }
    }
    /// Taps each sign's key, a tenth of a second apart. A capital is only what shift makes of it.
    func type(_ signs: String) {
        for sign in signs {
            switch sign {
            case " ": model.handle(.space)
            case "\n": model.handle(.enter)
            case _ where sign.isLetter: model.handle(.text(String(sign), at: middle(sign)))
            default: model.handle(.text(String(sign), at: .zero))
            }
            time.now += 0.1
        }
    }
    func tapShift() {
        model.handle(.shiftDown)
        model.handle(.shiftUp)
    }
    func delete(_ step: DeleteStep = .character) { model.handle(.delete(step)) }
    func swipe() { model.handle(.swipe([TouchPoint(x: 1, y: 1, time: 0), TouchPoint(x: 90, y: 1, time: 0.2)])) }
    var state: TypingState { model.state }
    var shift: ShiftState { state.look.shift }
    var words: [String] { state.suggestions.map(\.text) }
    var kinds: [Suggestion.Kind] { state.suggestions.map(\.kind) }
}

func traits(_ change: (inout TypingTraits) -> Void) -> TypingTraits {
    var traits = TypingTraits()
    change(&traits)
    return traits
}
let addresses = [KeyRows.web, .email, .digits(decimal: ".")]

// 1. Shift.
do {
    let rig = await Rig("so ")
    same(rig.shift, .off, "small letters inside a sentence")
    rig.tapShift()
    same(rig.shift, .once, "one tap")
    rig.type("ab")
    same(rig.field.text, "so Ab", "for one letter")
    rig.time.now += 1
    rig.tapShift()
    rig.time.now += 0.5
    rig.tapShift()
    same(rig.shift, .off, "a slow second tap turns it off")
    rig.time.now += 1
    rig.tapShift()
    rig.time.now += 0.3
    rig.tapShift()
    same(rig.shift, .locked, "two quick taps lock")
    rig.type("cd e")
    same(rig.field.text, "so AbCD E", "until")
    rig.tapShift()
    same(rig.shift, .off, "a tap ends the lock")
    rig.tapShift()
    same(rig.shift, .once, "and is not the first of two")
}
do {
    let rig = await Rig("so ")
    rig.model.handle(.shiftDown)
    rig.type("ab")
    same(rig.shift, .once, "the held shift shows")
    rig.model.handle(.shiftUp)
    same(rig.field.text, "so AB", "everything in capitals while it is down")
    same(rig.shift, .off, "off after that")
}
do {
    let rig = await Rig()
    same(rig.shift, .once, "on at the start")
    rig.model.handle(.shiftDown)
    rig.type("a")
    rig.model.handle(.shiftUp)
    same(rig.field.text, "A", "slid from shift to a letter, though it was on")
    let off = await Rig()
    off.tapShift()
    off.model.fieldChanged()
    same(off.shift, .off, "the person turned it off, and the field's late word changes nothing")
    off.type("a")
    same(off.field.text, "a", "small at the start")
    let on = await Rig("so ")
    on.tapShift()
    on.model.fieldChanged()
    on.type(" ")
    same(on.shift, .once, "nor what the person turned on")
}

// 2. Capitals.
do {
    for (text, wants) in [
        ("", true), ("Hi", false), ("Hi ", false), ("Hi.", false), ("Hi. ", true), ("Hi! ", true), ("Hi? ", true),
        ("Hi… ", true), ("“Hi.” ", true), ("(Hi.) ", true), ("Hi, ", false), ("Hi\n", true), ("Hi\n ", true),
        ("Hi. “", true), ("so \"", false), ("Hi.\" ", true),
    ] {
        same(await Rig(text).shift, wants ? .once : .off, "after \(text.debugDescription)")
    }
    let words = traits { $0.capitals = .words }
    same(await Rig("one ", traits: words).shift, .once, "each word")
    same(await Rig("one", traits: words).shift, .off, "not inside one")
    same(await Rig("", traits: traits { $0.capitals = .none }).shift, .off, "none")
    let all = await Rig("one", traits: traits { $0.capitals = .all })
    all.type("two")
    same(all.field.text, "oneTWO", "all")
    for rows in addresses { same(await Rig("", traits: traits { $0.rows = rows }).shift, .off, "none in \(rows)") }
    let off = await Rig()
    off.model.settings.autoCapitalization = false
    same(off.shift, .off, "not without the setting")
    off.type("a. b")
    same(off.field.text, "a. b", "nor later")
    let on = await Rig()
    on.type("a. b")
    same(on.field.text, "A. B", "looked at again after each key")
    // A swiped word waits for its space.
    let names = await Rig("", traits: words)
    names.swipe()
    await names.settle()
    names.type("b")
    same(names.field.text, "Hello B", "the space that is owed counts")
}

// 3. Two spaces.
do {
    let rig = await Rig()
    rig.type("ab  ")
    same(rig.field.text, "Ab. ", "two spaces")
    same(rig.shift, .once, "then a capital")
    rig.type(" ")
    same(rig.field.text, "Ab.  ", "a third is a space")
    let slow = await Rig("ab")
    slow.type(" ")
    slow.time.now += 0.8
    slow.type(" ")
    same(slow.field.text, "ab  ", "not when slow")
    let closed = await Rig("(5)")
    closed.type("  ")
    same(closed.field.text, "(5). ", "after a bracket")
    let mark = await Rig("ab,")
    mark.type("  ")
    same(mark.field.text, "ab,  ", "not after a mark")
    let off = await Rig("ab")
    off.model.settings.periodShortcut = false
    off.type("  ")
    same(off.field.text, "ab  ", "not without the setting")
    for traits in addresses.map({ rows in traits { $0.rows = rows } }) + [traits { $0.isPrivate = true }] {
        let rig = await Rig("ab", traits: traits)
        rig.type("  ")
        same(rig.field.text, "ab  ", "not in \(traits.rows), private \(traits.isPrivate)")
    }
}

// 4. Smart punctuation.
do {
    let rig = await Rig()
    rig.type("\"ab\" ('c' it's a--b...")
    same(rig.field.text, "“Ab” (‘c’ it’s a—b…", "curled and joined")
    let plain = "\"ab\" it's a--b..."
    let off = await Rig("x ")
    off.model.settings.smartPunctuation = false
    off.type(plain)
    same(off.field.text, "x " + plain, "not without the setting")
    for traits in [
        traits { $0.smartQuotes = false; $0.smartDashes = false }, traits { $0.isPrivate = true },
        traits { $0.rows = .search }, traits { $0.rows = .web },
    ] {
        let rig = await Rig("x ", traits: traits)
        rig.type(plain)
        same(rig.field.text, "x " + plain, "not in \(traits)")
    }
}

// 5. Auto-correction.
do {
    for mark in [" ", "\n", ".", ",", "?", "!", ";", ":", ")"] {
        let rig = await Rig("so ")
        rig.brain.fixes = ["teh": "the"]
        rig.type("teh" + mark)
        same(rig.field.text, "so the" + mark, "corrected at \(mark.debugDescription)")
        same(rig.edits, 4, "told once for each key")
    }
    let rig = await Rig()
    rig.brain.fixes = ["teh": "the", "dont": "don't", "abteh": "wrong"]
    rig.type("teh ")
    same(rig.field.text, "The ", "keeps the capital")
    same(rig.field.deletes, 2, "takes out only what differs")
    rig.type("dont ")
    same(rig.field.text, "The don’t ", "with this field's apostrophe")
    // The real places of the taps, and the middles where the word was not typed here.
    let last = rig.brain.asked.last!
    same(last.word, "dont", "asked about the word")
    same(last.before, "The ", "and what stands before it")
    let taps = await Rig("so ")
    taps.model.handle(.text("h", at: CGPoint(x: 1, y: 2)))
    taps.model.handle(.text("i", at: CGPoint(x: 3, y: 4)))
    taps.type(" ")
    same(taps.brain.asked.last!.keys.map(\.point), [CGPoint(x: 1, y: 2), CGPoint(x: 3, y: 4)], "where the fingers landed")
    // Apps act on a line break that comes alone.
    for enter in [EnterKey.line, .send, .search, .go] {
        let rig = await Rig("so ", traits: traits { $0.enter = enter })
        rig.brain.fixes = ["teh": "the"]
        rig.type("teh\n")
        same(rig.field.text, "so the\n", "corrected before \(enter)")
        same(rig.field.inserts.last, "\n", "and the line break by itself")
    }
    let moved = await Rig("so h")
    moved.type("i ")
    same(moved.brain.asked.last!.keys.map(\.point), [middle("h"), middle("i")], "the middle of each key")
}
do {
    let fixes = ["teh": "the", "teH": "the"]
    for (text, traits, what) in [
        ("so ", traits { $0.corrects = false }, "the field refuses"), ("so ", traits { $0.isPrivate = true }, "private"),
        ("so ", traits { $0.rows = .web }, "web"), ("so ", traits { $0.rows = .email }, "email"),
        ("so 4", TypingTraits(), "a digit before it"), ("me@", TypingTraits(), "part of an address"),
    ] {
        let rig = await Rig(text, traits: traits)
        rig.brain.fixes = fixes
        rig.type("teh ")
        same(rig.field.text, text + "teh ", "not corrected: \(what)")
    }
    let off = await Rig("so ")
    off.brain.fixes = fixes
    off.model.settings.autoCorrection = false
    off.type("teh")
    await off.settle()
    check(!off.kinds.contains(.correction) && off.words[1] == "the", "no pill without the setting, only a word: \(off.words)")
    off.type(" ")
    same(off.field.text, "so teh ", "nor a change")
    let inner = await Rig("so ")
    inner.brain.fixes = fixes
    inner.type("te")
    inner.tapShift()
    inner.type("h ")
    same(inner.field.text, "so teH ", "a capital inside")
    let part = await Rig("so ")
    part.brain.fixes = fixes
    part.field.tail = "re"
    part.type("teh ")
    same(part.field.text, "so teh ", "only the first part of a word")
    let name = await Rig("so ")
    name.brain.fixes = ["arun": "around", "im": "I'm"]
    name.tapShift()
    name.type("arun ")
    same(name.field.text, "so Arun ", "a capital that the person chose")
    name.tapShift()
    name.type("im ")
    same(name.field.text, "so Arun I’m ", "though its apostrophe is put in")
    let web = await Rig("so ")
    web.brain.fixes = ["www": "wow"]
    web.type("www.")
    same(web.field.text, "so www.", "the start of an address")
    let there = await Rig("so teh")
    there.brain.fixes = fixes
    there.type(" ")
    same(there.field.text, "so teh ", "a word that nobody typed now")
}
// The phone's own text shortcuts, and names.
do {
    let rig = await Rig("so ")
    rig.model.setPhoneWords([("omw", "on my way!"), ("@@", "me@example.com"), ("Will", "Will"), ("mia", "Mia")])
    await rig.settle()
    same(rig.brain.names, ["Will", "Mia"], "names go to the word engine")
    rig.type("omw")
    await rig.settle()
    check(rig.state.suggestions[1] == Suggestion(text: "on my way!", kind: .correction), "shown before: \(rig.words)")
    rig.type(" @@ ")
    same(rig.field.text, "so on my way! me@example.com ", "written out")
    rig.delete()
    same(rig.field.text, "so on my way! @@", "and taken back")
    check(rig.brain.kept.isEmpty, "a shortcut is not a word to learn")
    let first = await Rig()
    first.model.setPhoneWords([("omw", "on my way!")])
    first.type("omw ")
    same(first.field.text, "On my way! ", "with a capital at the start")
}

// 6. Undo.
do {
    let rig = await Rig("so ")
    rig.brain.fixes = ["teh": "the"]
    rig.type("teh ")
    await rig.settle()
    same(rig.words, ["teh", "you", "the"], "the typed word stays in reach")
    same(rig.kinds, [.typed, .word, .word], "in quotes")
    rig.delete()
    same(rig.field.text, "so teh", "the first delete puts it back")
    same(rig.brain.kept, ["teh"], "and it is learned once")
    rig.type(" ")
    same(rig.field.text, "so teh ", "then it stays")
    rig.type("teh.")
    same(rig.field.text, "so teh teh.", "later too")
    rig.delete()
    same(rig.field.text, "so teh teh", "a delete is a delete again")
    same(rig.brain.kept, ["teh"], "not learned again")
}
do {
    let rig = await Rig("so ")
    rig.brain.fixes = ["teh": "the"]
    rig.type("teh,")
    await rig.settle()
    rig.model.pick(rig.state.suggestions[0])
    same(rig.field.text, "so teh,", "picking it puts it back with the mark")
    let later = await Rig("so ")
    later.brain.fixes = ["teh": "the"]
    later.type("teh a")
    later.delete()
    later.delete()
    same(later.field.text, "so the", "not after another key")
    let sent = await Rig("so ", traits: traits { $0.enter = .send })
    sent.brain.fixes = ["teh": "the"]
    sent.type("teh\n")
    sent.field.text = ""
    sent.delete()
    same(sent.field.text, "", "not into a field that was just sent")
    // A search keeps its text and tells nobody.
    let search = await Rig("so ", traits: traits { $0.enter = .search })
    search.brain.fixes = ["teh": "the"]
    search.type("teh\n")
    search.field.text = "so the"
    search.pass(1)
    await search.settle()
    check(search.state.isInWord, "looked at again after Search")
    // At the start of a sentence the capital is not the word's own.
    let start = await Rig()
    start.brain.fixes = ["teh": "the"]
    start.type("teh ")
    start.delete()
    same(start.field.text, "Teh", "back with its capital")
    same(start.brain.kept, ["teh"], "learned without it")
}

// 7. Suggestions.
do {
    let rig = await Rig("so ")
    same(rig.words, ["the", "you", "to"], "between words the best in the middle")
    rig.brain.longer = ["he": ["he", "hello", "help", "held"]]
    rig.type("he")
    await rig.settle()
    same(rig.words, ["he", "hello", "help"], "the letters, then the best two, none twice")
    same(rig.kinds, [.typed, .word, .word], "with their kinds")
    rig.brain.fixes = ["hel": "her"]
    rig.brain.near = ["hel": ["hey"]]
    rig.brain.longer["hel"] = ["help"]
    rig.type("l")
    await rig.settle()
    same(rig.words, ["hel", "her", "hey"], "what a space does stands in the middle")
    same(rig.kinds, [.typed, .correction, .word], "as a correction")
    let start = await Rig()
    same(start.words, ["The", "You", "To"], "in capitals where the next letter is one")
    start.tapShift()
    same(start.words, ["the", "you", "to"], "and as shift goes")
    let nothing = await Rig("so ")
    nothing.type("xq")
    await nothing.settle()
    same(nothing.words, ["xq", "", ""], "empty places stay")
    let inside = await Rig("so ")
    inside.field.tail = "rld"
    inside.type("wo")
    await inside.settle()
    same(inside.words, ["", "", ""], "none for a part of a word")
    for traits in addresses.map({ rows in traits { $0.rows = rows } })
        + [traits { $0.isPrivate = true }, traits { $0.corrects = false }] {
        let rig = await Rig("so ", traits: traits)
        check(rig.words.isEmpty && rig.brain.asked.isEmpty, "no places in \(traits)")
    }
    start.model.settings.predictiveText = false
    check(start.words.isEmpty, "nor without the setting")
}
// Old ones stay until the new ones are there, and an old answer changes nothing.
do {
    let rig = await Rig("so ")
    rig.brain.longer = ["h": ["hi"], "he": ["hello"]]
    let old = rig.words
    rig.brain.hold = true
    rig.type("h")
    same(rig.words, old, "still the old ones")
    let late = rig.model.work
    rig.type("e")
    same(rig.words, old, "still")
    var shown: [String] = []
    rig.model.onChange = { shown += rig.words }
    rig.brain.hold = false
    await rig.settle()
    await late?.value
    rig.model.onChange = nil
    check(!shown.contains("hi"), "the old answer is dropped, whichever comes first")
    same(rig.words, ["he", "hello", ""], "then the new ones")
    // The answer is there, so space does not ask again. Without one it asks at once.
    rig.brain.askedOnMain = 0
    rig.type(" ")
    same(rig.brain.askedOnMain, 0, "space uses the answer it has")
    rig.brain.hold = true
    rig.type("he")
    rig.type(" ")
    same(rig.brain.askedOnMain, 1, "or asks at once, one time")
    // Those of the ended word are not for the next.
    rig.brain.hold = false
    await rig.settle()
    rig.type("he")
    await rig.settle()
    rig.brain.hold = true
    rig.type(" ")
    let text = rig.field.text
    rig.model.pick(rig.state.suggestions[1])
    same(rig.field.text, text, "a tap on an old one does nothing")
    rig.brain.hold = false
}

// 8. Picking one.
do {
    let rig = await Rig("so ")
    rig.brain.longer = ["he": ["hello", "help"]]
    rig.type("he")
    await rig.settle()
    rig.model.pick(rig.state.suggestions[1])
    same(rig.field.text, "so hello ", "the word and a space")
    same(rig.edits, 3, "told once")
    rig.type(",")
    same(rig.field.text, "so hello, ", "the mark goes before our space")
    rig.type(" ")
    same(rig.field.text, "so hello, ", "one space is swallowed")
    rig.time.now += 1
    rig.type(" ")
    same(rig.field.text, "so hello,  ", "only one")
    rig.type("\nx")
    await rig.settle()
    rig.model.pick(rig.state.suggestions[0])
    rig.type("...")
    same(rig.field.text, "so hello,  \nX… ", "three points as well")
    await rig.settle()
    rig.model.pick(rig.state.suggestions[1])
    same(rig.field.text, "so hello,  \nX… You ", "the next word")
    rig.delete()
    same(rig.field.text, "so hello,  \nX… You", "delete takes one character")
}
do {
    let rig = await Rig("so ")
    rig.brain.fixes = ["teh": "the"]
    rig.type("teh")
    await rig.settle()
    rig.model.pick(rig.state.suggestions[0])
    same(rig.field.text, "so teh ", "the letters as typed")
    same(rig.brain.kept, ["teh"], "are learned where a correction stood")
    rig.type("he")
    await rig.settle()
    rig.model.pick(rig.state.suggestions[0])
    same(rig.brain.kept, ["teh"], "and not where none did")
    let digit = await Rig("so 5")
    digit.model.pick(digit.state.suggestions[1])
    same(digit.field.text, "so 5 you ", "a space first where one is missing")
    digit.field.text = "elsewhere"
    digit.pass(1)
    digit.model.pick(Suggestion(text: "you"))
    same(digit.field.text, "elsewhere", "not once the cursor has gone")
    // In the middle of a text one space is enough, and a letter still gets one.
    let middle = await Rig("so ")
    middle.field.tail = " now"
    middle.model.fieldChanged()
    middle.type("he")
    await middle.settle()
    middle.model.pick(Suggestion(text: middle.words[0], kind: middle.kinds[0]))
    same(middle.field.text + "|" + middle.field.tail, "so he| now", "no second space")
    middle.type("a")
    same(middle.field.text, "so he a", "one before a letter")
    // The words on screen are a few keys old.
    let old = await Rig("so ")
    old.brain.longer = ["he": ["hello", "help"]]
    old.type("he")
    await old.settle()
    old.brain.hold = true
    old.type("l")
    old.model.pick(old.state.suggestions[1])
    same(old.field.text, "so hello ", "they fit the word that went on")
    old.brain.hold = false
    await old.settle()
    old.type("he")
    await old.settle()
    old.brain.hold = true
    old.delete()
    old.delete()
    old.type("x")
    old.model.pick(old.state.suggestions[1])
    same(old.field.text, "so hello x", "and not another one")
    old.brain.hold = false
}

// 9. Swiping.
do {
    let rig = await Rig()
    rig.swipe()
    await rig.settle()
    same(rig.field.text, "Hello", "a capital at the start")
    same(rig.words, ["Hello", "Hells", "Jello"], "the word and the next two")
    check(rig.state.isInWord, "letters stand before the cursor")
    rig.brain.swipes = ["there"]
    rig.swipe()
    await rig.settle()
    same(rig.field.text, "Hello there", "a space between")
    same(rig.brain.swipedAfter.last, "Hello", "asked with the text before")
    rig.type(",")
    same(rig.field.text, "Hello there,", "none before a mark")
    rig.swipe()
    await rig.settle()
    same(rig.field.text, "Hello there, there", "one after it")
    rig.type("a")
    same(rig.field.text, "Hello there, there a", "and before a letter")
    rig.swipe()
    await rig.settle()
    rig.type("5 ")
    same(rig.field.text, "Hello there, there a there 5 ", "and a digit")
    same(rig.edits, 8, "told once for each")
}
do {
    let rig = await Rig("so ")
    rig.swipe()
    await rig.settle()
    rig.swipe()
    await rig.settle()
    rig.delete()
    same(rig.field.text, "so hello", "the first delete takes the whole word and its space")
    rig.type("a")
    same(rig.field.text, "so hello a", "and the space before that is still owed")
    let once = await Rig("so ")
    once.swipe()
    await once.settle()
    once.type(" ")
    same(once.field.text, "so hello ", "space is a space")
    once.delete()
    same(once.field.text, "so hello", "and delete a delete")
    once.tapShift()
    once.time.now += 0.1
    once.tapShift()
    once.type(" ")
    once.swipe()
    await once.settle()
    same(once.field.text, "so hello HELLO", "locked: all of it")
    once.model.pick(once.state.suggestions[1])
    same(once.field.text, "so hello HELLS ", "another guess in its place")
    let none = await Rig("so ")
    none.brain.swipes = []
    none.swipe()
    await none.settle()
    same(none.field.text, "so ", "no guess, no text")
    same(none.edits, 0, "and no edit")
}
// Marks after a swiped word, and capitals.
do {
    let rig = await Rig()
    rig.swipe()
    await rig.settle()
    rig.type(".how")
    same(rig.field.text, "Hello. How", "the space after a mark is still owed")
    let next = await Rig("Hi.")
    next.swipe()
    await next.settle()
    same(next.field.text, "Hi. Hello", "a capital for a swiped word after a mark")
    let all = await Rig("", traits: traits { $0.capitals = .all })
    all.swipe()
    await all.settle()
    same(all.field.text, "HELLO", "all of it where the field wants capitals")
    all.type(" ")
    await all.settle()
    same(all.words, ["THE", "YOU", "TO"], "as the suggestions")
    all.brain.longer = ["he": ["hello"]]
    all.type("he")
    await all.settle()
    same(all.words, ["HE", "HELLO", ""], "and the longer words")
    let once = await Rig("so ")
    once.brain.longer = ["he": ["hello"]]
    once.type("he")
    await once.settle()
    once.tapShift()
    same(once.words, ["he", "hello", ""], "but shift inside a word changes no suggestion")
    let secret = await Rig("", traits: traits { $0.isPrivate = true })
    check(!secret.state.look.swipes, "no swiping in a private field")
}
// The cursor has gone while the finger wrote, or while the word was looked for.
do {
    let rig = await Rig("so ")
    rig.brain.hold = true
    rig.swipe()
    rig.field.text = "Elsewhere "
    rig.field.tail = "x"
    rig.type("a")
    same(rig.field.text, "Elsewhere a", "the swiped word is not for this place")
    rig.brain.hold = false
    await rig.settle()
    same(rig.field.text, "Elsewhere a", "nor later")
    let answer = await Rig("so ")
    answer.brain.hold = true
    answer.swipe()
    answer.field.text = "Elsewhere "
    answer.field.tail = "x"
    answer.brain.hold = false
    await answer.settle()
    same(answer.field.text, "Elsewhere ", "nor by itself")
}
// The text after the cursor tells of another place at once.
do {
    let rig = await Rig("so ")
    rig.brain.fixes = ["teh": "the"]
    rig.type("teh")
    rig.field.text = "so"
    rig.field.tail = " teh"
    rig.model.fieldChanged()
    rig.type(" ")
    same(rig.field.text, "so ", "a tap elsewhere, and then a space")
    let line = await Rig("so ")
    line.type("a")
    line.field.shown = "so "
    line.field.tail = "\n"
    line.model.fieldChanged()
    line.type("b")
    check(line.state.isInWord, "a line break alone is no other place")
}
// A swiped word is not corrected, and one whose answer is late keeps its place.
do {
    let rig = await Rig("so ")
    rig.brain.fixes = ["hello": "wrong"]
    rig.swipe()
    await rig.settle()
    rig.type(" ")
    same(rig.field.text, "so hello ", "left as it is")
    let late = await Rig("so ")
    late.brain.hold = true
    late.swipe()
    same(late.field.text, "so ", "not there yet")
    late.type("a")
    same(late.field.text, "so hello a", "but before the next key")
    late.brain.hold = false
    await late.settle()
    same(late.field.text, "so hello a", "and only once")
}

// 10. Delete.
do {
    let rig = await Rig("one two  three ")
    rig.delete()
    same(rig.field.text, "one two  three", "one character")
    rig.delete(.words(2))
    same(rig.field.text, "one ", "two words with their spaces")
    let lines = await Rig("one\ntwo")
    lines.delete(.words(2))
    same(lines.field.text, "one\n", "never past a line break")
    lines.delete(.words(2))
    same(lines.field.text, "one", "which is a step of its own")
    let empty = await Rig()
    empty.field.text = "more"
    empty.field.shown = ""
    empty.delete()
    same(empty.field.text, "mor", "what we can't see is deleted too")
    // iOS shows only the last lines, and the next ones once those are gone. A held delete never waits for them.
    let long = await Rig("three four")
    long.field.text = "one two\nthree four"
    long.field.shown = "three four"
    long.delete(.words(2))
    long.time.now += 0.354
    long.field.shown = "one two\n"
    long.delete(.words(2))
    long.time.now += 0.354
    long.field.shown = "one two"
    long.delete(.words(2))
    same(long.field.text, "", "a held delete goes on past what we knew")
    let address = await Rig("so " + String(repeating: "a", count: 50))
    address.delete(.words(2))
    same(address.field.text.count, 13, "a long word without a space goes in steps")
    // Some fields tell nothing, ever.
    let silent = await Rig()
    silent.field.shown = ""
    silent.brain.fixes = ["teh": "the"]
    silent.type("so teh")
    silent.pass(1)
    silent.type(" ")
    same(silent.field.text, "So the ", "our copy is all there is")
    let chosen = await Rig("one two ")
    chosen.field.selection = "three four"
    chosen.delete(.words(2))
    same(chosen.field.text, "one two ", "only what is selected")
    same(chosen.field.deletes, 1, "in one step")
    let over = await Rig("so ")
    over.brain.fixes = ["teh": "the"]
    over.type("teh")
    over.field.selection = "three"
    over.type(" ")
    same(over.field.text, "so the ", "what is selected is not counted as part of the word")
}

// 11. Pages.
do {
    let rig = await Rig("so ")
    rig.model.handle(.page(.numbers))
    rig.type(" ")
    same(rig.state.look.page, .numbers, "nothing was typed there")
    rig.type("5")
    same(rig.state.look.page, .numbers, "more may come")
    rig.type(" ")
    same(rig.state.look.page, .letters, "space goes back")
    for sign in ["\n", "'"] {
        rig.model.handle(.page(.symbols))
        rig.type(sign)
        same(rig.state.look.page, .letters, "\(sign.debugDescription) goes back")
    }
    rig.model.handle(.page(.numbers))
    rig.type("5")
    rig.model.handle(.pageBack)
    same(rig.state.look.page, .letters, "slid from the page key")
    rig.model.handle(.page(.emoji))
    rig.model.handle(.emoji("🙂"))
    same(rig.state.look.page, .emoji, "emoji stay")
    rig.field.id = UUID()
    rig.model.fieldChanged()
    same(rig.state.look.page, .letters, "another field")
    rig.field.traits.opensOnNumbers = true
    rig.model.fieldChanged()
    same(rig.state.look.page, .numbers, "that wants numbers")
    rig.type("1 2")
    same(rig.state.look.page, .numbers, "and keeps them")
    rig.field.traits = traits { $0.rows = .web }
    rig.model.fieldChanged()
    same(rig.state.look.rows, .web, "other keys")
    same(rig.state.look.page, .letters, "from their first page")
    rig.model.handle(.page(.numbers))
    rig.field.traits.enter = .go
    rig.model.fieldChanged()
    check(rig.state.look.page == .numbers && rig.state.look.enter == .go, "another return key turns no page")
}

// 12. Return.
do {
    let rig = await Rig("", traits: traits { $0.enter = .search; $0.enterNeedsText = true })
    check(!rig.state.look.enter.isEnabled, "off without text")
    rig.type("\n")
    same(rig.field.text, "", "and does nothing")
    rig.type("a")
    check(rig.state.look.enter.isEnabled, "on with text")
    rig.type("\n")
    same(rig.field.text, "A\n", "a line break")
    let after = await Rig("", traits: traits { $0.enterNeedsText = true })
    after.field.tail = "x"
    after.model.fieldChanged()
    check(after.state.look.enter.isEnabled, "text after the cursor counts")
    let chosen = await Rig("", traits: traits { $0.enterNeedsText = true })
    chosen.field.selection = "x"
    chosen.model.fieldChanged()
    check(chosen.state.look.enter.isEnabled, "and selected text")
}

// 13. Where words can be swiped.
do {
    for (rows, swipes) in [
        (KeyRows.normal, true), (.search, true), (.social, true), (.web, false), (.email, false), (.digits(decimal: nil), false),
    ] {
        same(await Rig("", traits: traits { $0.rows = rows }).state.look.swipes, swipes, "swipes in \(rows)")
    }
    let rig = await Rig()
    rig.model.handle(.page(.numbers))
    check(!rig.state.look.swipes, "only on the letters")
    rig.model.handle(.page(.letters))
    rig.model.settings.slideToType = false
    check(!rig.state.look.swipes, "only with the setting")
    let missing = await Rig("so ") { throw CocoaError(.fileNoSuchFile) }
    check(!missing.state.look.swipes && missing.words.isEmpty, "not without the word list")
    missing.type("teh  \"a\"")
    missing.swipe()
    same(missing.field.text, "so teh. “A”", "but everything else types")
}

// 14. Emoji, accents and ".com".
do {
    let rig = await Rig("so ")
    rig.brain.fixes = ["cafe": "wrong", "café": "wrong"]
    rig.model.handle(.emoji("👍🏽"))
    rig.type(" caf")
    rig.model.handle(.variant("é"))
    check(rig.state.isInWord, "an accent belongs to the word")
    rig.type(" ")
    same(rig.field.text, "so 👍🏽 café ", "as they are, and not corrected")
    rig.swipe()
    await rig.settle()
    rig.model.handle(.variant("é"))
    same(rig.field.text, "so 👍🏽 café hello é", "after a swiped word with its space")
    let web = await Rig("example", traits: traits { $0.rows = .web })
    web.model.handle(.text(".com", at: .zero))
    same(web.field.text, "example.com", ".com")
}

// 15. The cursor.
do {
    let rig = await Rig("so ")
    rig.brain.fixes = ["teh": "the"]
    rig.brain.longer = ["te": ["ten"]]
    rig.type("teh")
    await rig.settle()
    let words = rig.words
    let edits = rig.edits
    rig.model.handle(.cursor(.began))
    rig.model.handle(.cursor(.moved(-1)))
    // iOS has not noticed yet.
    rig.field.shown = "so teh"
    rig.model.fieldChanged()
    same(rig.words, words, "they stay while it moves")
    rig.model.handle(.cursor(.ended))
    await rig.settle()
    same(rig.field.text, "so te", "moved")
    same(rig.brain.asked.last?.word, "te", "then asked about where it stands")
    same(rig.edits, edits, "no edit")
    rig.field.shown = nil
    rig.model.handle(.cursor(.began))
    rig.model.handle(.cursor(.moved(9)))
    rig.model.handle(.cursor(.ended))
    rig.type(" ")
    same(rig.field.text, "so teh ", "the word had ended, so it stays")
}

// 16. Dictation.
do {
    let rig = await Rig("so ")
    rig.brain.fixes = ["teh": "the", "tehx": "wrong"]
    rig.field.insert("say teh")
    rig.model.fieldWasEdited(inserted: "say teh")
    same(rig.edits, 0, "not typing")
    rig.type(" ")
    same(rig.field.text, "so say teh ", "never corrected")
    rig.field.insert("teh")
    rig.model.fieldWasEdited(inserted: "teh")
    rig.type("x ")
    same(rig.field.text, "so say teh teh x ", "a letter after it starts a word")
    rig.type("teh ")
    same(rig.field.text, "so say teh teh x the ", "what is typed after it is")
    for _ in 0..<4 { rig.field.deleteBackward() }
    rig.model.fieldWasEdited(deleted: 4)
    rig.delete()
    same(rig.field.text, "so say teh teh x", "nothing is put back once it changed the text")
}
// Both models on one field: dictation tells typing what it did, once each time.
do {
    final class Both: KeyboardField, TypingField {
        let field = FakeField()
        let hasFullAccess = true
        let takesLines = true
        var id: UUID? { field.id }
        var before: String? { field.before }
        var after: String? { field.after }
        var hasSelection: Bool { false }
        var traits: TypingTraits { field.traits }
        func insert(_ text: String) { field.insert(text) }
        func deleteBackward() { field.deleteBackward() }
        func moveCursor(by count: Int) { field.moveCursor(by: count) }
    }
    final class Quiet: DictationRecorder {
        var onEvent: ((RecorderEvent) -> Void)?
        func load() {}
        func start(into file: URL) {}
        func finish() async -> Double { 0 }
        func stop() -> Double { 0 }
    }
    nonisolated final class Silent: DictationWriting {
        func warm() {}
        func write(_ audio: URL, evenIfQuiet: Bool, onStage: (@Sendable (DictationStage) -> Void)?) async throws
            -> DictationResult { throw CancellationError() }
        func retone(_ heard: String) async throws -> DictationResult { throw CancellationError() }
    }
    nonisolated struct Vault: KeyVault {
        func read() -> KeyState { .key("gsk_test") }
        func save(_ key: String) throws {}
        func remove() throws {}
    }
    let rig = await Rig()
    let both = Both()
    let dictation = DictationStore(folder: rig.folder, suite: rig.suite, vault: Vault())
    dictation.save("Dictated teh")
    let keyboard = KeyboardModel(store: dictation, writer: Silent(), recorder: Quiet())
    keyboard.field = both
    keyboard.onEdit = { rig.model.fieldWasEdited(inserted: $0, deleted: $1) }
    rig.model.field = both
    rig.model.onEdit = { keyboard.typed() }
    rig.model.opened()
    keyboard.appear()
    await rig.settle()
    rig.brain.fixes = ["teh": "the"]
    keyboard.handle(.insertLast)
    check(keyboard.state.canUndo && !rig.state.isAtStart, "in, and typing knows")
    keyboard.handle(.undo)
    check(both.field.text.isEmpty && rig.state.isAtStart && rig.shift == .once, "out again")
    dictation.save("Dictated teh")
    keyboard.handle(.insertLast)
    keyboard.appear()
    keyboard.handle(.insertLast)
    rig.type(" ")
    same(both.field.text, "Dictated teh ", "not corrected")
    check(!keyboard.state.canUndo, "and typing ends its Undo")
}

// A field that answers late.
do {
    let rig = await Rig("so ")
    rig.brain.fixes = ["teh": "the"]
    rig.field.shown = "so "
    rig.type("te")
    rig.model.fieldChanged()
    rig.field.shown = "so t"
    rig.model.fieldChanged()
    await rig.settle()
    same(rig.brain.asked.last?.word, "te", "our own copy counts")
    rig.type("h")
    rig.type(" ")
    same(rig.field.text, "so the ", "and the word is whole")
    rig.field.shown = "so th"
    rig.model.fieldChanged()
    rig.delete()
    same(rig.field.text, "so teh", "the undo too")
    // It gives only a part, as iOS does. That is no other place.
    rig.field.shown = "teh"
    rig.pass(1)
    rig.model.fieldChanged()
    check(rig.state.isInWord, "still in the word")
    // Now the app has emptied it, which it says at once and we believe after half a second.
    rig.field.text = ""
    rig.field.shown = nil
    rig.type("x")
    rig.field.text = ""
    rig.model.fieldChanged()
    check(rig.state.isInWord, "it may only be late")
    rig.pass(0.5)
    await rig.settle()
    check(!rig.state.isInWord && rig.state.isAtStart && rig.shift == .once, "then it is right, without another key")
    same(rig.words, ["The", "You", "To"], "and so are the suggestions")
    // Another place in the same text ends the word and what is owed.
    rig.swipe()
    await rig.settle()
    rig.field.text = "Other"
    rig.pass(1)
    rig.type("s")
    same(rig.field.text, "Others", "nothing owed there")
    // Another field counts at once.
    rig.field.id = UUID()
    rig.field.text = "New. "
    rig.type("a")
    same(rig.field.text, "New. A", "another field")
}

// What is kept, and where.
do {
    let rig = await Rig("so ")
    rig.brain.fixes = ["teh": "the", "hte": "the"]
    check(!rig.model.hasLearnedWords, "nothing learned yet")
    rig.type("teh ")
    rig.delete()
    check(rig.model.hasLearnedWords && !rig.store.hasLearned, "learned, and written later")
    rig.model.closed()
    same(try? String(contentsOf: rig.store.learnedFile, encoding: .utf8), "teh", "when the keyboard closes")
    let values = try? rig.store.learnedFile.resourceValues(forKeys: [.isExcludedFromBackupKey])
    check(values?.isExcludedFromBackup == true, "not in backups")
    rig.model.opened()
    rig.pass(31)
    rig.type(" hte ")
    rig.delete()
    same(try? String(contentsOf: rig.store.learnedFile, encoding: .utf8), "teh hte", "or after half a minute")
    // The next keyboard process knows them.
    let brain = FakeBrain()
    let next = TypingModel(store: rig.store, brain: { brain })
    next.field = rig.field
    next.opened()
    await next.work?.value
    same(brain.kept, ["teh", "hte"], "read again")
    let fresh = FakeBrain()
    let cleared = TypingModel(store: rig.store, brain: { brain.kept.isEmpty ? brain : fresh })
    cleared.field = rig.field
    cleared.setKeys(layout)
    cleared.setPhoneWords([("Mia", "Mia")])
    cleared.opened()
    await cleared.work?.value
    let defaults = UserDefaults(suiteName: rig.suite)!
    defaults.set(["🙂"], forKey: TypingStore.recentEmoji)
    defaults.set(["👋": "👋🏽"], forKey: TypingStore.emojiTones)
    cleared.clearLearned()
    check(!cleared.hasLearnedWords && !rig.store.hasLearned, "cleared")
    check(!rig.store.hasEmoji, "with the recent emoji")
    defaults.set(["🙂"], forKey: TypingStore.recentEmoji)
    check(cleared.hasLearnedWords, "which are something to clear by themselves")
    defaults.removeObject(forKey: TypingStore.recentEmoji)
    await cleared.work?.value
    check(fresh.keys.count == 26 && fresh.names.last == "Mia", "the new word engine knows the keys and the names")
    cleared.closed()
    check(!rig.store.hasLearned, "and nothing is written back")
}
do {
    let rig = await Rig()
    same(rig.model.settings, TypingSettings(), "as the phone starts")
    rig.model.settings.haptics = true
    let again = TypingStore(defaults: UserDefaults(suiteName: rig.suite)!, folder: rig.folder, isEnglish: false)
    check(again.settings.haptics && again.settings.autoCorrection, "a choice stays")
    let other = await Rig(english: false)
    check(!other.model.settings.autoCorrection && !other.model.settings.predictiveText, "another language is left alone")
    check(other.model.settings.slideToType && other.model.settings.autoCapitalization, "the rest is on")
    check(other.words.isEmpty, "so nothing is suggested")
    UserDefaults(suiteName: rig.suite)!.set(Data("nonsense".utf8), forKey: "typing.settings")
    same(again.settings.haptics, false, "what can't be read starts anew")
}

// The real word list.
do {
    let file = URL(filePath: "Resources/Typing/English.bin")
    let rig = await Rig("so ") { try WordEngine(data: Data(contentsOf: file, options: .mappedIfSafe)) }
    rig.type("teh ")
    same(rig.field.text, "so the ", "teh")
    rig.delete()
    same(rig.field.text, "so teh", "and back")
    rig.type(" ")
    var path: [TouchPoint] = []
    var time = 0.0
    for (from, to) in zip("hello", "hello".dropFirst()) {
        let (start, end) = (middle(from), middle(to))
        for step in 0..<10 {
            let part = Double(step) / 10
            path.append(
                TouchPoint(x: start.x + (end.x - start.x) * part, y: start.y + (end.y - start.y) * part, time: time))
            time += 0.01
        }
    }
    path.append(TouchPoint(x: middle("o").x, y: middle("o").y, time: time))
    rig.model.handle(.swipe(path))
    await rig.settle()
    same(rig.field.text, "so teh hello", "a swipe over h-e-l-l-o")
    // The one question that a finger waits for: space, before the answer is there.
    let brain = try WordEngine(data: Data(contentsOf: file, options: .mappedIfSafe))
    brain.setKeys(layout)
    var times: [Double] = []
    for word in ["teh", "recieve", "definately", "becuase", "tomorow", "wierd", "seperately", "acommodation"] {
        let keys = word.map { TypedKey(letter: $0, point: middle($0)) }
        let start = ContinuousClock.now
        _ = WordQuestion(word: word, before: "I said that ", keys: keys).answer(from: brain)
        times.append((ContinuousClock.now - start) / .milliseconds(1))
    }
    times.sort()
    // Not checked: this Mac may be busy, and without optimization it takes fifty times as long.
    print(String(format: "a space without an answer waits %.2f ms here, %.2f at most", times[4], times[7]))
}

if failures > 0 {
    print("\(failures) failed")
    exit(1)
}
print("typing: all passed")
