import Foundation

// The keyboard's model with a fake microphone, writer and text field, and a real store in a temporary folder.

var failures = 0
func check(_ condition: Bool, _ name: String, line: Int = #line) {
    if condition { return }
    failures += 1
    print("FAIL line \(line): \(name)")
}

final class FakeRecorder: DictationRecorder {
    var onEvent: ((RecorderEvent) -> Void)?
    var file: URL?
    var log: [String] = []
    var seconds = 2.0
    func load() { log.append("load") }
    func start(into file: URL) {
        self.file = file
        log.append("start")
        try? Data(count: 64).write(to: file)
    }
    func finish() async -> Double {
        log.append("finish")
        return seconds
    }
    @discardableResult func stop() -> Double {
        log.append("stop")
        return seconds
    }
    func send(_ event: RecorderEvent) { onEvent?(event) }
}

/// Does what the engine does to the store: saves before it returns, then drops the recording.
nonisolated final class FakeWriter: DictationWriting, @unchecked Sendable {
    let store: DictationStore
    var text = "Hello there."
    var heard = "hello there"
    var plain: PlainReason?
    var problem: DictationProblem?
    var retoned = "Good day."
    var retonePlain: PlainReason?
    /// While set, requests wait.
    var hold = false
    /// The text was already there when Cancel came.
    var missesCancel = false
    var opened = 0
    var warmed = 0
    /// The tones that work.
    var tones = Tone.allCases
    var toneObstacle: ToneObstacle?
    var writes: [Bool] = []
    var retones = 0
    var cancelled = 0

    /// Set for speech on the iPhone. The engine loads its model at `warm` too.
    var phone: PhoneSpeech?

    init(store: DictationStore) { self.store = store }
    func open() { opened += 1 }
    func warm() {
        warmed += 1
        if store.settings.speech == .phone { phone?.prepare() }
    }

    private func wait() async throws {
        if missesCancel {
            while hold { try? await Task.sleep(for: .milliseconds(1)) }
            return
        }
        do {
            while hold { try await Task.sleep(for: .milliseconds(1)) }
            try Task.checkCancellation()
        } catch {
            cancelled += 1
            throw error
        }
    }

    func write(
        _ audio: URL, evenIfQuiet: Bool, onStage: (@Sendable (DictationStage) -> Void)?
    ) async throws -> DictationResult {
        writes.append(evenIfQuiet)
        try await wait()
        if let problem { throw problem }
        if store.settings.speech == .phone, let phone { _ = try await phone.hear(audio, language: nil) }
        // As the engine: nothing to write saves nothing, and an earlier text stays.
        if !text.isEmpty { store.save(text) }
        store.discardKept()
        return DictationResult(text: text, heard: heard, plainBecause: plain)
    }

    func retone(_ heard: String) async throws -> DictationResult {
        retones += 1
        try await wait()
        return DictationResult(text: retoned, heard: heard, plainBecause: retonePlain)
    }
}

/// Loads and hears at once, unless told to wait.
nonisolated final class FakePhoneModel: PhoneModel, @unchecked Sendable {
    var holdsLoad = false
    var holdsHear = false
    var loads = 0
    func load(from folder: URL) async throws {
        loads += 1
        while holdsLoad { try? await Task.sleep(for: .milliseconds(1)) }
    }
    func hear(_ sound: URL, language: String?) async throws -> String {
        while holdsHear { try? await Task.sleep(for: .milliseconds(1)) }
        return "words"
    }
    func unload() {}
}

final class FakeField: KeyboardField {
    var hasFullAccess = true
    var id: UUID? = UUID()
    var text = ""
    var tail = ""
    /// Set while iOS still shows the keyboard an older text.
    var stale: String?
    var before: String? { stale ?? text }
    var after: String? { tail }
    var takesLines = true
    func insert(_ new: String) { text += new }
    func deleteBackward() { if !text.isEmpty { text.removeLast() } }
}

nonisolated struct FakeVault: KeyVault {
    var state = KeyState.key("gsk_test")
    func read() -> KeyState { state }
    func save(_ key: String) throws {}
    func remove() throws {}
}

final class Clock {
    var time = Date()
}

/// One keyboard process. `reopened()` is the next one, after iOS ended it: same files and settings.
final class Rig {
    let folder: URL
    let suite: String
    let store: DictationStore
    let writer: FakeWriter
    let recorder = FakeRecorder()
    let field = FakeField()
    let clock = Clock()
    let model: KeyboardModel
    private final class Box { var blocker: RecorderProblem?; var limit = 3.0; var said: [String] = [] }
    private let box = Box()
    var blocker: RecorderProblem? {
        get { box.blocker }
        set { box.blocker = newValue }
    }
    var startLimit: Double {
        get { box.limit }
        set { box.limit = newValue }
    }
    var said: [String] { box.said }

    let phoneModel = FakePhoneModel()

    init(key: KeyState = .key("gsk_test"), previous: Rig? = nil, onPhone: Bool = false, megabytes: Int? = nil) {
        let name = UUID().uuidString
        folder = previous?.folder ?? FileManager.default.temporaryDirectory.appending(path: "keyboard-\(name)")
        suite = previous?.suite ?? "meshrouter.keyboard.test.\(name)"
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        store = previous?.store ?? DictationStore(folder: folder, suite: suite, vault: FakeVault(state: key))
        writer = FakeWriter(store: store)
        if onPhone {
            var settings = store.settings
            settings.speech = .phone
            store.settings = settings
            try? FileManager.default.createDirectory(at: store.phoneModelFolder, withIntermediateDirectories: true)
            try? Data().write(to: store.phoneModelFolder.appending(path: DictationNames.phoneModelMark))
        }
        let phone = PhoneSpeech(store: store, model: phoneModel, isKeyboard: true)
        writer.phone = phone
        let clock = clock
        let box = box
        model = KeyboardModel(
            store: store, writer: writer, recorder: recorder, blocker: { box.blocker },
            startLimit: { box.limit }, phone: phone,
            room: { megabytes.map { $0 * 1_048_576 } }, now: { clock.time })
        model.onSay = { box.said.append($0) }
        model.field = field
        model.appear()
    }

    func reopened(megabytes: Int? = nil) -> Rig { Rig(previous: self, megabytes: megabytes) }

    func pass(_ seconds: Double) {
        clock.time += seconds
        model.tick()
    }
    func listen(_ seconds: Double = 2) {
        model.handle(.dictate)
        recorder.send(.started)
        clock.time += seconds
        recorder.send(.level(0.5))
        model.tick()
    }
    func settle() async { await model.work?.value }
    /// Lets a request reach the writer.
    func reach() async { try? await Task.sleep(for: .milliseconds(20)) }
    func dictate() async {
        listen()
        model.handle(.done)
        await settle()
    }
    var state: KeyboardState { model.state }
    var titles: [String] { model.buttons.map(\.title) }

    deinit {
        UserDefaults().removePersistentDomain(forName: suite)
    }
}

// Opening.
do {
    let rig = Rig()
    check(rig.writer.opened == 1 && rig.recorder.log == ["load"], "the line and the recorder's page on opening")
    check(rig.writer.warmed == 0, "no model for somebody who only types")
    check(rig.store.keyboardSeenAt != nil, "seen is marked with Full Access")
    check(rig.state.tone == .formal && rig.state.message == nil, "formal first")
    rig.model.touchDown()
    check(rig.writer.warmed == 1, "warm at touch down")
    rig.model.handle(.setTone(.short))
    check(rig.state.tone == .short && rig.store.settings.tone == .short, "tone stays as chosen")
    check(rig.writer.opened == 2 && rig.writer.warmed == 1, "the writer hears of another tone, and loads nothing for it")
}

// Typing with speech on the iPhone: the model comes with the finger on the mic.
do {
    let rig = Rig(onPhone: true)
    rig.model.typed()
    rig.model.fieldChanged()
    rig.model.handle(.setTone(.clean))
    await rig.reach()
    check(rig.phoneModel.loads == 0 && rig.writer.warmed == 0, "typing loads no model: \(rig.phoneModel.loads)")
    rig.model.touchDown()
    await rig.reach()
    check(rig.phoneModel.loads == 1, "touching the mic does")
}

// Words that will be written without another touch on the mic: what writes them is readied all the same.
do {
    let rig = Rig()
    rig.listen()
    var warmed = rig.writer.warmed
    rig.model.handle(.setTone(.casual))
    check(rig.writer.warmed == warmed + 1, "another tone while it listens")
    rig.model.disappear(rig.field)
    rig.model.appear()
    warmed = rig.writer.warmed
    rig.model.handle(.retry(evenIfQuiet: false))
    check(rig.writer.warmed == warmed + 1, "Write it")
    await rig.settle()
    check(rig.field.text == "Hello there.", "written: \(rig.field.text)")
}

// Only some tones work, as without a key.
do {
    let rig = Rig(key: .none, onPhone: true)
    check(rig.state.hasTone && rig.state.tones == Tone.allCases && rig.state.tonesNote == nil, "all of them")
    rig.writer.tones = [.formal, .clean, .exact]
    rig.model.appear()
    check(rig.state.hasTone && rig.state.tones == [.formal, .clean, .exact], "the writer says which, at each opening")
    check(rig.state.toneInUse == .formal && rig.state.whyOff(.formal) == nil, "a tone that works")
    check(rig.state.whyOff(.casual) == "Needs a Groq key or Apple Intelligence" && rig.state.whyOff(.short) == rig.state.whyOff(.casual), "why not")
    check(rig.state.whyOff(.own) == "Needs a Groq key", "Apple's model never writes these")
    check(rig.state.tonesNote?.hasPrefix("Casual and Short need") == true, "the note names them")
    rig.store.settings.tone = .casual
    rig.model.appear()
    check(rig.state.tonesNote?.hasSuffix("Until then, Casual writes like Clean.") == true, "and says what happens to the saved one")
    check(rig.state.tone == .casual && rig.state.toneInUse == .clean, "a saved tone that doesn't work writes as Clean")
    check(rig.store.settings.tone == .casual, "and stays saved for when it does")

    // The true reason: iOS stopped Apple's model, or it doesn't know the language.
    rig.writer.toneObstacle = .language("Polish")
    rig.model.appear()
    check(rig.state.toneNote == "Casual needs a Groq key in Polish" && rig.state.whyOff(.own) == "Needs a Groq key", "an unknown language: \(rig.state.toneNote ?? "nothing")")
    check(rig.state.tonesNote?.contains("Apple Intelligence") == false, "which Apple Intelligence can't change")
    rig.writer.toneObstacle = .stopped
    rig.model.appear()
    check(rig.state.whyOff(.short) == "Off for a day: iOS stopped it twice", "stopped by iOS")
    check(rig.state.toneNote == "Casual is off for a day: iOS stopped it twice", "in the settings too: \(rig.state.toneNote ?? "nothing")")
    check(rig.state.tonesNote?.hasPrefix("Casual and Short are off for a day") == true, "and under the tones")

    // Try tone again can bring one back.
    rig.writer.plain = .cleanupFailed
    await rig.dictate()
    rig.writer.tones = [.formal, .clean, .casual, .short, .exact]
    rig.writer.toneObstacle = nil
    rig.model.handle(.tryToneAgain)
    await rig.settle()
    check(rig.state.toneInUse == .casual && rig.state.toneObstacle == nil, "it works again")
    check(rig.state.tonesNote == "My own instructions need a Groq key.", "only one left")

    rig.writer.tones = []
    rig.model.appear()
    check(rig.state.toneInUse == .casual && rig.state.whyOff(.casual) == "Needs a Groq key", "with Groq and no key nothing is written")
    check(rig.state.tonesNote == "Tones need a Groq key.", "so all need one")
}

// Without Full Access.
do {
    let rig = Rig()
    rig.field.hasFullAccess = false
    rig.recorder.log = []
    let opened = rig.writer.opened
    rig.model.appear()
    rig.model.touchDown()
    rig.model.handle(.setTone(.short))
    check(rig.state.message == nil && !rig.model.isVoiceOpen && !rig.state.hasTone, "nothing in the way of typing")
    rig.model.handle(.dictate)
    check(rig.state.message == .needsFullAccess && rig.state.phase == .idle, "asks for Full Access at the tap")
    check(rig.model.isVoiceOpen, "in a card")
    check(rig.recorder.log.isEmpty && rig.writer.opened == opened && rig.writer.warmed == 0, "no web page or connection without it")
}

// Start and done.
do {
    let rig = Rig()
    rig.model.handle(.dictate)
    check(rig.state.phase == .starting && rig.recorder.log.last == "start", "starting")
    check(rig.recorder.file != rig.store.keptSound, "records beside the kept file until there is sound")
    rig.recorder.send(.level(0.3))
    check(rig.state.phase == .starting, "not listening before real sound")
    rig.recorder.send(.started)
    check(rig.state.phase == .listening, "listening at the first sound")
    check((try? Data(contentsOf: rig.store.keptSound))?.count == 64, "the new sound is now the kept one")
    rig.clock.time += 7
    rig.recorder.send(.level(0.4))
    rig.model.tick()
    check(rig.state.seconds == 7 && rig.state.level == 0.4, "timer and level")
    rig.model.handle(.done)
    check(rig.state.phase == .writing(slow: false) && rig.store.kept?.stage == .writing, "Done is saved at once")
    await rig.settle()
    check(rig.recorder.log.last == "finish", "Done waits for the last block")
    check(rig.field.text == "Hello there.", "inserted")
    check(rig.state.phase == .idle && rig.state.canUndo && rig.state.canUsePlainWords, "undo and plain words")
    check(rig.store.last == nil && !rig.state.canInsertLast, "used, so not offered again")
    rig.model.fieldChanged()
    check(rig.state.canUndo, "our own insert keeps Undo")
}

// Done before any sound is a cancel.
do {
    let rig = Rig()
    rig.model.handle(.dictate)
    rig.model.handle(.done)
    check(rig.state.phase == .idle && rig.store.kept == nil && rig.writer.writes.isEmpty, "nothing sent")
}

// Undo and plain words.
do {
    let rig = Rig()
    rig.field.text = "Note: "
    await rig.dictate()
    rig.model.handle(.usePlainWords)
    check(rig.field.text == "Note: hello there", "plain words replace the text")
    check(rig.state.canUndo && !rig.state.canUsePlainWords, "still undoable")
    rig.model.handle(.undo)
    check(rig.field.text == "Note: " && !rig.state.canUndo, "undo removes only what was inserted")
}

// All of it taken back: nothing goes in, and Dictate is there again.
do {
    let rig = Rig()
    rig.field.text = "Note: "
    rig.writer.text = ""
    rig.writer.heard = "buy milk. scratch that"
    await rig.dictate()
    check(rig.field.text == "Note: " && rig.state.phase == .idle && rig.store.kept == nil, "nothing inserted")
    check(rig.store.last == nil && !rig.state.canInsertLast && !rig.state.canUndo, "nothing to undo or insert")
    check(rig.model.notice == KeyboardNotice(text: "Nothing to write.", buttons: [], isNote: true), "said calmly")
    check(rig.said.contains("Nothing to write.") && !rig.said.contains("Text inserted"), "and to VoiceOver")
    rig.model.fieldChanged()
    check(rig.state.canUsePlainWords, "the way back stays")
    rig.model.handle(.usePlainWords)
    check(rig.field.text == "Note: buy milk. scratch that", "plain words go where the text would have")
    check(rig.state.canUndo && !rig.state.canUsePlainWords && rig.model.notice == nil, "and can be undone")
}

// Typing ends it, and the cursor elsewhere in the same text does too.
for typed in [true, false] {
    let rig = Rig()
    rig.writer.text = ""
    await rig.dictate()
    rig.field.text = "Moved "
    if typed { rig.model.typed() } else { rig.model.fieldChanged() }
    check(rig.model.notice == nil && !rig.state.canUsePlainWords, "note gone, typed \(typed)")
    rig.model.handle(.usePlainWords)
    check(rig.field.text == "Moved ", "nothing pasted elsewhere")
}

// Nothing to write after the person moved on: an earlier text still waits, and what was said is in the history.
do {
    let rig = Rig()
    rig.store.settings.keepsHistory = true
    rig.store.save("Earlier.")
    rig.model.appear()
    rig.writer.text = ""
    rig.writer.hold = true
    rig.listen()
    rig.model.handle(.done)
    await rig.reach()
    rig.field.id = UUID()
    rig.writer.hold = false
    await rig.settle()
    check(rig.field.text.isEmpty && rig.store.last?.text == "Earlier.", "the earlier text is untouched")
    check(rig.state.message == .nothingToWrite && !rig.state.canUsePlainWords, "no plain words elsewhere")
    check(rig.model.barOffersLast && !rig.said.contains(KeyboardNotice.waiting), "Insert last in the bar")
    check(rig.store.history.map(\.text) == [rig.writer.heard, "Earlier."], "the words are not lost")
}

// Tone again may find that all was taken back.
do {
    let rig = Rig()
    rig.writer.plain = .cleanupLimit
    await rig.dictate()
    rig.writer.retoned = ""
    rig.model.handle(.tryToneAgain)
    await rig.settle()
    check(rig.field.text.isEmpty && rig.state.message == .nothingToWrite, "the plain words go")
    rig.model.handle(.usePlainWords)
    check(rig.field.text == "hello there", "and can come back")
}

// The same while iOS still shows the text just deleted, and then no longer.
do {
    let rig = Rig()
    rig.writer.plain = .cleanupLimit
    await rig.dictate()
    rig.writer.retoned = ""
    rig.field.stale = rig.field.text
    rig.model.handle(.tryToneAgain)
    await rig.settle()
    rig.model.fieldChanged()
    rig.field.stale = nil
    rig.model.fieldChanged()
    check(rig.state.message == .nothingToWrite && rig.state.canUsePlainWords, "a late field keeps the way back")
    rig.model.handle(.usePlainWords)
    check(rig.field.text == "hello there", "and it works")
}

// Lines, and a field where Return may send.
do {
    let list = "Buy:\n- Milk\n- Eggs"
    for (takesLines, text) in [(true, "Note: Buy:\n- Milk\n- Eggs"), (false, "Note: Buy: Milk, Eggs")] {
        let rig = Rig()
        rig.field.text = "Note: "
        rig.field.takesLines = takesLines
        rig.writer.text = list
        await rig.dictate()
        check(rig.field.text == text, "lines \(takesLines): \(rig.field.text)")
        rig.model.handle(.undo)
        check(rig.field.text == "Note: ", "undo removes exactly that: \(rig.field.text)")
        rig.store.save(list)
        rig.model.disappear(rig.field)
        rig.model.appear()
        rig.model.handle(.insertLast)
        check(rig.field.text == text, "Insert last too: \(rig.field.text)")
    }
}

// A saved command keeps its capital, its last period and its dash.
do {
    for saved in ["The Example Street 5.", "- 5"] {
        let rig = Rig()
        var settings = rig.store.settings
        settings.words = ["my line = " + saved]
        rig.store.settings = settings
        rig.field.text = "I live in"
        rig.field.tail = " now"
        rig.field.takesLines = false
        rig.writer.text = saved
        await rig.dictate()
        check(rig.field.text == "I live in " + saved, "typed exactly: \(rig.field.text)")
    }
}

// A finished text never splits the word being typed.
do {
    func written() async -> Rig {
        let rig = Rig()
        rig.listen()
        rig.model.handle(.done)
        rig.field.text = "so hel"
        rig.model.typed(inWord: true)
        await rig.reach()
        return rig
    }
    let rig = await written()
    check(rig.field.text == "so hel", "it waits: \(rig.field.text)")
    rig.field.text = "so help "
    rig.model.typedBefore = { "so help " }
    rig.model.typed()
    await rig.settle()
    check(rig.field.text == "so help Hello there.", "for the end of the word: \(rig.field.text)")
    let paused = await written()
    paused.pass(1.1)
    await paused.settle()
    check(paused.field.text == "so hel Hello there.", "or a pause: \(paused.field.text)")
    let left = await written()
    left.model.disappear(left.field)
    await left.settle()
    check(left.field.text == "so hel" && left.state.phase == .idle, "and never keeps a closed keyboard busy")
    let cancelled = await written()
    cancelled.model.handle(.cancel)
    await cancelled.settle()
    check(cancelled.field.text == "so hel", "nor a cancelled one")
    // The field shows an older text.
    let late = Rig()
    late.field.text = "so help"
    late.field.stale = "so "
    late.model.typedBefore = { "so help" }
    await late.dictate()
    check(late.field.text == "so help Hello there.", "a space after what was typed last: \(late.field.text)")
}

// Undo goes as soon as anything else happens.
do {
    let rig = Rig()
    await rig.dictate()
    rig.field.text += " x"
    rig.model.typed()
    check(!rig.state.canUndo, "typing ends Undo")
    let other = Rig()
    await other.dictate()
    other.field.id = UUID()
    other.model.fieldChanged()
    check(!other.state.canUndo, "another field ends Undo")
    other.model.handle(.undo)
    check(other.field.text == "Hello there.", "and nothing is deleted")
}

// Cancel while listening.
do {
    let rig = Rig()
    rig.listen()
    rig.model.handle(.cancel)
    check(rig.recorder.log.last == "stop" && rig.store.kept == nil, "mic off, sound deleted")
    check(rig.state.phase == .idle && rig.writer.writes.isEmpty, "nothing sent")
}

// Cancel while writing.
do {
    let rig = Rig()
    rig.writer.hold = true
    rig.listen()
    rig.model.handle(.done)
    await rig.reach()
    let work = rig.model.work
    rig.model.handle(.cancel)
    await work?.value
    check(rig.writer.cancelled == 1, "request stopped")
    check(rig.field.text.isEmpty && rig.store.kept == nil && rig.state.phase == .idle, "nothing inserted, sound deleted")
}

// Cancel before the last block is in: nothing is sent.
do {
    let rig = Rig()
    rig.listen()
    rig.model.handle(.done)
    let work = rig.model.work
    rig.model.handle(.cancel)
    await work?.value
    check(rig.writer.writes.isEmpty && rig.recorder.log.last == "stop", "cancelled while finishing, mic not touched again")
}

// Slow.
do {
    let rig = Rig()
    rig.writer.hold = true
    rig.listen()
    rig.model.handle(.done)
    rig.pass(3.1)
    check(rig.state.phase == .writing(slow: true), "taking longer than usual")
    rig.writer.hold = false
    await rig.settle()
    check(rig.state.phase == .idle && rig.field.text == "Hello there.", "then it arrives")
}

// Retry.
do {
    let rig = Rig()
    rig.writer.problem = .offline
    await rig.dictate()
    check(rig.state.message == .problem(.offline) && rig.titles == ["Discard", "Retry"], "offline offers Retry")
    check(rig.store.kept != nil, "recording kept")
    rig.writer.problem = nil
    rig.model.handle(.retry(evenIfQuiet: false))
    await rig.settle()
    check(rig.field.text == "Hello there." && rig.state.message == nil, "retry inserts")
}

// Send anyway, and it stays "anyway" through a later Retry.
do {
    let rig = Rig()
    rig.writer.problem = .heardNothing
    await rig.dictate()
    check(rig.titles == ["Discard", "Send anyway"], "heard nothing")
    rig.writer.problem = .offline
    rig.model.handle(.retry(evenIfQuiet: true))
    await rig.settle()
    rig.writer.problem = nil
    rig.model.handle(.retry(evenIfQuiet: false))
    await rig.settle()
    check(rig.writer.writes == [false, true, true], "sent even if quiet")
    check(rig.field.text == "Hello there.", "inserted")
}

// Discard, and a slip.
do {
    let rig = Rig()
    rig.writer.problem = .slow
    await rig.dictate()
    rig.model.handle(.discard)
    check(rig.store.kept == nil && rig.state.message == nil && rig.titles.isEmpty, "discarded")
    rig.writer.problem = .tooShort
    await rig.dictate()
    check(rig.store.kept == nil && rig.state.message == nil, "a slip says nothing")
}

// Plain words and tone again.
do {
    let rig = Rig()
    rig.writer.plain = .cleanupSlow
    rig.writer.text = "hello there"
    await rig.dictate()
    check(rig.state.message == .plainWords(.cleanupSlow) && rig.titles == ["Try tone again"], "says why")
    check(!rig.state.canUsePlainWords, "already plain")
    rig.model.handle(.tryToneAgain)
    await rig.settle()
    check(rig.field.text == "Good day." && rig.state.message == nil, "replaced by the toned text")
    check(rig.state.canUndo && rig.state.canUsePlainWords, "and can go back")
}

// Tone again, and the person moves on meanwhile.
do {
    let rig = Rig()
    rig.writer.plain = .cleanupLimit
    await rig.dictate()
    rig.writer.hold = true
    rig.model.handle(.tryToneAgain)
    await rig.reach()
    rig.field.id = UUID()
    rig.field.text = ""
    rig.model.fieldChanged()
    rig.writer.hold = false
    await rig.settle()
    check(rig.field.text.isEmpty && rig.store.last?.text == "Good day." && rig.state.canInsertLast, "offered, not pasted")
}

// Closed while listening: keep, send nothing, ask next time.
do {
    let rig = Rig()
    rig.listen(45)
    rig.recorder.seconds = 45
    rig.model.disappear(rig.field)
    check(rig.recorder.log.last == "stop" && rig.writer.writes.isEmpty, "mic off, nothing sent")
    check(rig.store.kept?.stage == .listening && rig.store.kept?.seconds == 45, "kept")
    let next = rig.reopened()
    check(next.state.message == .cutOff(seconds: 45), "asks")
    check(next.titles == ["Discard", "Write it"], "Write it or Discard")
    check(next.state.message?.text == "You were cut off at 0:45.", "with the time")
    check(next.writer.writes.isEmpty, "not sent by itself")
    next.model.handle(.retry(evenIfQuiet: false))
    await next.settle()
    check(next.field.text == "Hello there.", "written when asked")
}

// Ended without a goodbye: the length comes from the file.
do {
    let rig = Rig()
    rig.listen()
    try? Data(count: 96_000).write(to: rig.store.keptSound)
    let next = rig.reopened()
    check(next.state.message == .cutOff(seconds: 3), "asks with the length of the file")
    rig.model.handle(.cancel)
}

// Closed while writing, request goes on: Insert last, never pasted.
do {
    let rig = Rig()
    rig.writer.hold = true
    rig.listen()
    rig.model.handle(.done)
    await rig.reach()
    rig.model.disappear(rig.field)
    rig.model.appear()
    check(rig.state.phase == .writing(slow: false) && rig.writer.writes.count == 1, "still writing, not sent twice")
    rig.writer.hold = false
    await rig.settle()
    check(rig.field.text.isEmpty && rig.state.canInsertLast, "waits under Insert last")
    rig.model.handle(.insertLast)
    check(rig.field.text == "Hello there." && rig.store.last == nil && !rig.state.canInsertLast, "inserted once")
    check(rig.state.canUndo, "and can be undone")
}

// Opened again after iOS ended the keyboard mid-write: finishes by itself, pastes nothing.
do {
    let rig = Rig()
    rig.writer.hold = true
    rig.listen()
    rig.model.handle(.done)
    let next = rig.reopened()
    await next.settle()
    check(next.writer.writes == [false] && next.field.text.isEmpty, "finished, not pasted")
    check(next.state.canInsertLast && next.store.kept == nil, "under Insert last")
    rig.model.handle(.cancel)
}

// A sound cuts in: write what was heard.
do {
    let rig = Rig()
    rig.listen()
    rig.recorder.send(.interrupted)
    check(rig.recorder.log.last == "stop" && rig.state.phase == .writing(slow: false), "stops")
    rig.pass(0.4)
    await rig.settle()
    check(rig.field.text == "Hello there.", "written")
}

// The sound that cuts in is the keyboard closing: nothing is sent.
do {
    let rig = Rig()
    rig.listen()
    rig.recorder.send(.interrupted)
    rig.model.disappear(rig.field)
    check(rig.store.kept?.stage == .listening && rig.writer.writes.isEmpty, "kept, not sent")
}

// Six seconds without data.
do {
    let rig = Rig()
    rig.listen()
    rig.pass(6.1)
    check(rig.state.phase == .writing(slow: false), "a stalled mic stops")
    rig.pass(0.4)
    await rig.settle()
    check(rig.field.text == "Hello there.", "and writes")
}

// No sound at 3 s.
do {
    let rig = Rig()
    rig.model.handle(.dictate)
    rig.pass(2.9)
    check(rig.state.phase == .starting, "still waiting")
    rig.pass(0.2)
    check(rig.state.phase == .idle && rig.state.message == .microphone(.noSound), "gives up")
    check(rig.recorder.log.last == "stop" && rig.store.kept == nil, "mic off")
    check(rig.state.message?.text.contains("Insert last") == true, "names the way out")
    rig.recorder.send(.started)
    check(rig.state.phase == .idle, "a late start changes nothing")
}

// Over Bluetooth the same wait is longer: sound at 4 s is a good start.
do {
    let rig = Rig()
    rig.startLimit = 6
    rig.model.handle(.dictate)
    rig.pass(4)
    rig.recorder.send(.started)
    check(rig.state.phase == .listening, "sound at 4 s on Bluetooth is Listening")
    let silent = Rig()
    silent.startLimit = 6
    silent.model.handle(.dictate)
    silent.pass(5.9)
    check(silent.state.phase == .starting, "still waiting on Bluetooth")
    silent.pass(0.2)
    check(silent.state.message == .microphone(.noSound), "but not for ever")
}

// A text waits and a recording was cut off: Insert last leaves the recording in reach.
do {
    let rig = Rig()
    rig.store.save("Earlier text.")
    rig.listen(45)
    rig.recorder.seconds = 45
    rig.model.disappear(rig.field)
    rig.model.appear()
    check(rig.state.message == .cutOff(seconds: 45) && rig.model.barOffersLast, "both are offered")
    rig.model.handle(.insertLast)
    check(rig.field.text == "Earlier text." && rig.store.last == nil, "the waiting text is in")
    check(rig.state.message == .cutOff(seconds: 45) && rig.titles == ["Discard", "Write it"], "the recording still asks")
    check(rig.model.notice?.isNote == false && !rig.model.barOffersLast, "in a card")
    rig.model.handle(.retry(evenIfQuiet: false))
    await rig.settle()
    check(rig.field.text.hasSuffix("Hello there.") && rig.store.kept == nil, "and can be written")
}

// Without a recording Insert last clears the message.
do {
    let rig = Rig()
    rig.store.save("Dictated in the app.")
    rig.model.appear()
    check(rig.model.notice == nil && rig.model.barOffersLast && !rig.model.isVoiceOpen, "the bar offers what waits")
    rig.model.handle(.dictate)
    check(!rig.model.barOffersLast, "not while the mic starts")
    rig.pass(3.1)
    check(rig.titles == ["Insert last", "Try again"] && !rig.model.barOffersLast, "the way out has its button")
    rig.model.handle(.insertLast)
    check(rig.state.message == nil && rig.model.notice == nil && !rig.model.isVoiceOpen, "the keys are back")
}

// A failure the person was told of is not sent again by opening the keyboard.
for problem in [DictationProblem.limit(seconds: 600), .heardNothing, .badKey, .lost, .blocked] {
    let rig = Rig()
    rig.writer.problem = problem
    await rig.dictate()
    for _ in 1...5 {
        rig.model.disappear(rig.field)
        rig.model.appear()
        await rig.settle()
        check(rig.state.message == .problem(problem) && rig.titles.first == "Discard", "\(problem): says it again")
    }
    let next = rig.reopened()
    await next.settle()
    check(rig.writer.writes.count == 1 && next.writer.writes.isEmpty, "\(problem): sent once")
    var told = problem
    if case .limit = problem { told = .limit(seconds: nil) }
    check(next.store.kept != nil && next.state.message == .problem(told), "\(problem): a new process says it too")
    check(next.titles == rig.titles, "\(problem): with the same buttons")
    next.model.handle(.discard)
    next.model.handle(.dictate)
    next.recorder.send(.started)
    next.recorder.seconds = 45
    next.model.disappear(next.field)
    check(next.reopened().state.message == .cutOff(seconds: 45), "\(problem): not said of the next recording")
}

// Failed behind a closed keyboard, nobody was told: the next opening finishes it.
do {
    let rig = Rig()
    rig.writer.hold = true
    rig.writer.problem = .offline
    rig.listen()
    rig.model.handle(.done)
    await rig.reach()
    rig.model.disappear(rig.field)
    rig.writer.hold = false
    await rig.settle()
    rig.writer.problem = nil
    rig.model.appear()
    await rig.settle()
    check(rig.writer.writes.count == 2 && rig.state.canInsertLast && rig.store.kept == nil, "finished later")
}

// What can't work is said at the tap, and never covers the keys by itself.
do {
    let none = Rig(key: .none)
    check(none.state.message == nil && none.model.notice == nil && !none.model.isVoiceOpen, "no key, no word of it")
    none.model.handle(.dictate)
    check(none.state.message == .problem(.noKey) && none.titles.isEmpty, "but at the tap")
    check(none.model.isVoiceOpen && !none.recorder.log.contains("start"), "in a card, and nothing is recorded")
    let locked = Rig()
    locked.blocker = .lockdownMode
    check(locked.state.message == nil, "nor of Lockdown Mode")
    locked.model.handle(.dictate)
    check(locked.state.message == .microphone(.lockdownMode) && locked.model.isVoiceOpen, "before the tap")
    let old = Rig()
    old.blocker = .oldSystem
    old.store.save("Dictated in the app.")
    old.model.appear()
    check(old.state.message == nil && old.model.barOffersLast, "old system: the way out is in the bar")
    old.model.handle(.dictate)
    check(old.state.message == .microphone(.oldSystem) && old.titles == ["Insert last"], "and in the card")
    check(!old.model.barOffersLast, "only once")
    old.model.handle(.insertLast)
    check(old.state.message == nil && !old.model.isVoiceOpen && old.field.text == "Dictated in the app.", "then typing goes on")
    old.model.handle(.dictate)
    check(old.state.message == .microphone(.oldSystem), "and the next tap says it again")
    let call = Rig()
    call.blocker = .inCall
    call.model.appear()
    check(call.state.message == nil, "a call ends, so it is said only at the tap")
    call.model.handle(.dictate)
    check(call.state.message == .microphone(.inCall) && call.model.isVoiceOpen, "at the tap")
}

// What lies over the keys: the work and the cards, each until it is done or put away.
do {
    let rig = Rig()
    check(!rig.model.isVoiceOpen, "nothing at opening")
    rig.model.openVoice()
    check(!rig.model.isVoiceOpen, "nothing to open")
    var shown: [String] = []
    rig.model.onChange = { shown.append("\(rig.state.phase) \(rig.model.isVoiceOpen)") }
    rig.model.handle(.dictate)
    check(rig.model.isVoiceOpen, "starting covers them")
    rig.model.closeVoice()
    check(rig.model.isVoiceOpen, "and stays")
    rig.recorder.send(.started)
    rig.model.closeVoice()
    check(rig.model.isVoiceOpen, "listening too")
    check(!shown.contains("starting false") && !shown.contains("listening false"), "at no moment uncovered: \(shown)")
    rig.clock.time += 2
    rig.writer.hold = true
    rig.model.handle(.done)
    await rig.reach()
    check(rig.model.isVoiceOpen, "Done keeps it")
    rig.model.closeVoice()
    check(!rig.model.isVoiceOpen && rig.state.phase == .writing(slow: false), "writing goes on behind the keys")
    rig.model.openVoice()
    check(rig.model.isVoiceOpen, "and can be looked at again")
    rig.model.closeVoice()
    rig.field.text += "ab"
    rig.model.typed()
    rig.writer.hold = false
    await rig.settle()
    check(rig.field.text == "ab Hello there.", "still in at the cursor: \(rig.field.text)")
    check(!rig.model.isVoiceOpen, "and closed")
    await rig.dictate()
    check(!rig.model.isVoiceOpen && rig.state.canUndo, "the text in, the keys are back")
}

// A failure stays where the work was, and a kept recording is reached by a tap on the mic.
do {
    let rig = Rig()
    rig.writer.problem = .offline
    await rig.dictate()
    check(rig.model.isVoiceOpen, "a card over the keys")
    rig.model.closeVoice()
    check(rig.state.message == .problem(.offline) && !rig.model.isVoiceOpen, "put away, still there")
    let sound = try? Data(contentsOf: rig.store.keptSound)
    rig.recorder.log = []
    rig.model.handle(.dictate)
    check(rig.model.isVoiceOpen && rig.titles == ["Discard", "Retry"], "the mic brings it back")
    check(rig.recorder.log.isEmpty && (try? Data(contentsOf: rig.store.keptSound)) == sound, "and records and deletes nothing")
    rig.model.disappear(rig.field)
    rig.model.appear()
    check(!rig.model.isVoiceOpen && rig.model.notice?.isNote == false, "closed at the next opening")
    rig.model.openVoice()
    check(rig.model.isVoiceOpen, "but in reach")
    rig.writer.hold = true
    rig.model.handle(.retry(evenIfQuiet: false))
    await rig.reach()
    rig.model.closeVoice()
    rig.writer.hold = false
    await rig.settle()
    check(rig.state.message == .problem(.offline) && !rig.model.isVoiceOpen, "failed behind the keys: it stays there")
    rig.model.openVoice()
    rig.model.handle(.discard)
    check(rig.store.kept == nil && rig.model.notice == nil && !rig.model.isVoiceOpen, "discarded")
}

// A card without a recording is gone once it is put away.
do {
    let rig = Rig()
    rig.model.handle(.dictate)
    rig.pass(3.1)
    check(rig.state.message == .microphone(.noSound) && rig.model.isVoiceOpen, "no sound")
    rig.model.closeVoice()
    check(rig.state.message == nil && !rig.model.isVoiceOpen, "nothing is left of it")
    rig.model.handle(.dictate)
    rig.model.handle(.cancel)
    check(!rig.model.isVoiceOpen, "Cancel goes back to the keys")
}

// The tone tried again, looked at and done.
do {
    let rig = Rig()
    rig.writer.plain = .cleanupLimit
    await rig.dictate()
    rig.writer.hold = true
    rig.model.handle(.tryToneAgain)
    await rig.reach()
    check(!rig.model.isVoiceOpen, "it covers nothing")
    rig.model.openVoice()
    rig.writer.hold = false
    await rig.settle()
    check(rig.field.text == "Good day." && !rig.model.isVoiceOpen, "and leaves nothing open")
}

// Typing hears of each change dictation makes to the text.
do {
    let rig = Rig()
    var told: [String] = []
    rig.model.onEdit = { told.append("+\($0) -\($1)") }
    await rig.dictate()
    rig.model.handle(.usePlainWords)
    rig.model.handle(.undo)
    check(told == ["+Hello there. -0", "+ -12", "+hello there -0", "+ -11"], "\(told)")
}

// Every card has a way on, unless only the settings help.
do {
    let rig = Rig()
    rig.model.handle(.dictate)
    try? FileManager.default.removeItem(at: rig.folder.appending(path: "new-" + DictationNames.keptSoundFile))
    rig.recorder.send(.started)
    check(rig.titles == ["Try again"], "failed without a recording")
}

// A second keyboard came and went over the first, which iOS never closed.
do {
    let rig = Rig()
    let first = rig.field
    var connected = 0
    func connect() {
        connected += 1
        rig.model.field = first
        rig.model.appear()
    }
    let seen = rig.state
    var second: FakeField? = FakeField()
    rig.model.field = second
    rig.model.appear()
    rig.model.disappear(second!)
    second = nil
    rig.model.handle(.dictate, from: first, showing: seen, connect: connect)
    check(connected == 1 && rig.state.phase == .starting, "Dictate on the first one works")
    rig.recorder.send(.started)
    rig.model.disappear(first)
    check(rig.recorder.log.last == "stop" && rig.state.phase == .idle, "and closing it turns the mic off")
    // Now it shows an old screen: a tap on it only brings the new one.
    rig.model.field = nil
    rig.model.handle(.discard, from: first, showing: seen, connect: connect)
    check(rig.store.kept != nil && rig.state.message != nil, "Discard on an old screen deletes nothing")
}

// What the recorder can't do.
do {
    let rig = Rig()
    rig.model.handle(.dictate)
    rig.recorder.send(.failed(.oldSystem))
    check(rig.state.phase == .idle && rig.state.message?.text.contains("iOS 26") == true, "old system")
}

// The five-minute limit.
do {
    let rig = Rig()
    rig.listen()
    rig.recorder.send(.level(0.1))
    rig.clock.time += DictationEngine.longestRecording
    rig.recorder.send(.level(0.1))
    rig.model.tick()
    await rig.settle()
    check(rig.recorder.log.last == "finish" && rig.field.text == "Hello there.", "writes at the limit")
}

// Late result into another field.
do {
    let rig = Rig()
    rig.writer.hold = true
    rig.listen()
    rig.model.handle(.done)
    await rig.reach()
    rig.field.id = UUID()
    rig.writer.hold = false
    await rig.settle()
    check(rig.field.text.isEmpty && rig.state.canInsertLast && rig.store.last?.text == "Hello there.", "Insert last")
}

// Typing while writing doesn't count as moving away.
do {
    let rig = Rig()
    rig.writer.hold = true
    rig.listen()
    rig.model.handle(.done)
    rig.field.text += ","
    rig.model.typed()
    rig.writer.hold = false
    await rig.settle()
    check(rig.field.text == ", Hello there.", "inserted after it, with its space")
}

// Nor when iOS shows its text only later, even after more than one notice.
do {
    let rig = Rig()
    rig.writer.hold = true
    rig.listen()
    rig.model.handle(.done)
    await rig.reach()
    rig.field.stale = ""
    rig.field.text += ","
    rig.model.typed()
    rig.model.fieldChanged()
    rig.field.stale = nil
    rig.clock.time += 0.1
    rig.model.fieldChanged()
    rig.writer.hold = false
    await rig.settle()
    check(rig.field.text == ", Hello there." && !rig.state.canInsertLast, "inserted after a late key, with its space")
}

// But a cursor moved later is moving away.
do {
    let rig = Rig()
    rig.field.text = "One two"
    rig.writer.hold = true
    rig.listen()
    rig.model.handle(.done)
    await rig.reach()
    rig.field.text += ","
    rig.model.typed()
    rig.clock.time += 1
    rig.field.text = "One"
    rig.field.tail = " two,"
    rig.model.fieldChanged()
    rig.writer.hold = false
    await rig.settle()
    check(rig.field.text == "One" && rig.state.canInsertLast, "the cursor moved, so it waits")
}

// A text that waits is never dropped by the next dictation.
for keepsHistory in [false, true] {
    let rig = Rig()
    rig.store.settings.keepsHistory = keepsHistory
    rig.store.save("Earlier.")
    rig.model.appear()
    await rig.dictate()
    check(rig.field.text == "Hello there." && rig.store.last?.text == "Earlier.", "the earlier text still waits")
    check(rig.state.canInsertLast && rig.model.barOffersLast, "and shows")
    check(rig.state.canUndo, "beside Undo")
    // Now one that has to wait too.
    rig.writer.text = "Second."
    rig.writer.hold = true
    rig.listen()
    rig.model.handle(.done)
    await rig.reach()
    rig.field.id = UUID()
    rig.field.text = ""
    rig.writer.hold = false
    await rig.settle()
    check(rig.store.last?.text == "Earlier. Second." && rig.field.text.isEmpty, "both wait")
    let history = keepsHistory ? ["Second.", "Hello there.", "Earlier."] : []
    check(rig.store.history.map(\.text) == history, "each once in the history: \(rig.store.history.map(\.text))")
    rig.model.handle(.insertLast)
    check(rig.field.text == "Earlier. Second." && rig.store.last == nil, "and both go in")
}

// It keeps its own hour, and a full history loses nothing for it.
do {
    let rig = Rig()
    rig.store.settings.keepsHistory = true
    for number in 1..<DictationStore.longestHistory { rig.store.save("\(number)") }
    let waiting = SavedText(text: "Earlier.", at: Date().addingTimeInterval(-3_000))
    rig.store.putBackLast(waiting)
    await rig.dictate()
    check(rig.store.last == waiting, "the same text with the same time")
    check(rig.store.history.count == DictationStore.longestHistory, "history \(rig.store.history.count)")
}

// Nor by one that is cancelled just as its text arrives.
do {
    let rig = Rig()
    rig.store.save("Earlier.")
    rig.writer.missesCancel = true
    rig.writer.hold = true
    rig.listen()
    rig.model.handle(.done)
    await rig.reach()
    let work = rig.model.work
    rig.model.handle(.cancel)
    rig.writer.hold = false
    await work?.value
    check(rig.store.last?.text == "Earlier." && rig.field.text.isEmpty, "cancelled, and the earlier text stays")
}

// Nor by a tone tried again that comes too late.
do {
    let rig = Rig()
    rig.store.save("Earlier.")
    rig.writer.plain = .cleanupLimit
    await rig.dictate()
    check(rig.titles == ["Try tone again"] && rig.model.barOffersLast, "the bar offers the waiting one")
    rig.writer.hold = true
    rig.model.handle(.tryToneAgain)
    await rig.reach()
    rig.field.id = UUID()
    rig.model.fieldChanged()
    rig.writer.hold = false
    await rig.settle()
    check(rig.store.last?.text == "Earlier. Good day.", "both wait after a late tone")
}

// Three different texts for the three key problems; no talking without a key.
do {
    let texts = [DictationProblem.noKey, .badKey, .keyUnreadable].map { KeyboardMessage.problem($0).text }
    check(Set(texts).count == 3, "noKey, badKey and keyUnreadable differ")
    let none = Rig(key: .none)
    none.model.handle(.dictate)
    check(none.state.message == .problem(.noKey) && !none.recorder.log.contains("start"), "no key, no recording")
    let locked = Rig(key: .unreadable)
    locked.model.handle(.dictate)
    check(locked.state.message == .problem(.keyUnreadable), "unreadable is not missing")
    check(KeyboardMessage.problem(.limit(seconds: 90)).text.contains("2 min"), "wait time")
}

// The system gives no field identifier: reading it must not crash.
do {
    final class Proxy: NSObject { @objc var documentIdentifier: NSUUID? }
    let proxy = Proxy()
    check(documentID(of: proxy) == nil, "nil identifier")
    let id = UUID()
    proxy.documentIdentifier = id as NSUUID
    check(documentID(of: proxy) == id, "known identifier")
    check(documentID(of: NSObject()) == nil, "no such property")
}

// A known field, then none: Insert last.
do {
    let rig = Rig()
    rig.writer.hold = true
    rig.listen()
    rig.model.handle(.done)
    await rig.reach()
    rig.field.id = nil
    rig.writer.hold = false
    await rig.settle()
    check(rig.field.text.isEmpty && rig.state.canInsertLast, "nil is not the known field")
}

// Typing in another field doesn't bring the text along.
for noticed in [false, true] {
    let rig = Rig()
    rig.field.text = "field A "
    rig.writer.hold = true
    rig.listen()
    rig.model.handle(.done)
    await rig.reach()
    let first = rig.field.id
    rig.field.id = UUID()
    rig.field.text = "field B "
    if noticed {
        rig.model.fieldChanged()
        // Back in the first field: it was left, so the text still waits.
        rig.field.id = first
        rig.field.text = "field A "
    }
    rig.field.text += ","
    rig.model.typed()
    rig.writer.hold = false
    await rig.settle()
    check(rig.field.text.hasSuffix(",") && rig.state.canInsertLast, "Insert last, noticed \(noticed)")
}

// The mic never starts over an older recording: it opens its card, or says what stands in the way.
for problem in [RecorderProblem.inCall, .lockdownMode, .oldSystem, .noSound, .notAllowed] {
    let rig = Rig()
    rig.writer.problem = .offline
    await rig.dictate()
    let sound = Data(repeating: 7, count: 100)
    try? sound.write(to: rig.store.keptSound)
    let lasting = problem == .lockdownMode || problem == .oldSystem
    if lasting || problem == .inCall { rig.blocker = problem }
    rig.recorder.log = []
    rig.model.handle(.dictate)
    check(!rig.recorder.log.contains("start"), "\(problem): not even started")
    check(rig.state.message == (lasting ? .microphone(problem) : .problem(.offline)), "\(problem): says why")
    check(rig.model.isVoiceOpen, "\(problem): in a card")
    check(rig.store.kept != nil && (try? Data(contentsOf: rig.store.keptSound)) == sound, "\(problem): recording kept")
    check(rig.titles == ["Discard", "Retry"], "\(problem): and reachable")
    rig.model.closeVoice()
    rig.model.openVoice()
    check(rig.titles == ["Discard", "Retry"], "\(problem): also once put away")
}

// Nor do Cancel and closing touch it.
do {
    let rig = Rig()
    rig.writer.problem = .offline
    await rig.dictate()
    rig.model.handle(.dictate)
    rig.model.handle(.cancel)
    check(rig.store.kept != nil && rig.state.message == .problem(.offline), "its card stays")
    rig.model.handle(.dictate)
    rig.model.disappear(rig.field)
    check(rig.store.kept != nil, "closing keeps it")
}

// A failed or cancelled Try tone again leaves Undo and the button.
for cancelled in [false, true] {
    let rig = Rig()
    rig.writer.plain = .cleanupFailed
    await rig.dictate()
    if cancelled {
        rig.writer.hold = true
        rig.model.handle(.tryToneAgain)
        await rig.reach()
        let work = rig.model.work
        rig.model.handle(.cancel)
        rig.writer.hold = false
        await work?.value
    } else {
        rig.writer.retonePlain = .cleanupFailed
        rig.model.handle(.tryToneAgain)
        await rig.settle()
    }
    check(rig.state.canUndo && rig.state.canUsePlainWords, "undo is back, cancelled \(cancelled)")
    check(rig.titles == ["Try tone again"] && rig.field.text == "Hello there.", "button is back, cancelled \(cancelled)")
}

// An old keyboard closing late.
do {
    let rig = Rig()
    let old = FakeField()
    rig.listen()
    rig.recorder.log = []
    rig.model.disappear(old)
    check(rig.state.phase == .listening && rig.recorder.log.isEmpty, "the new one goes on")
}

// VoiceOver.
do {
    let rig = Rig()
    await rig.dictate()
    check(rig.said == ["Starting", "Text inserted"], "starting and inserted, never Listening: \(rig.said)")
    rig.writer.problem = .offline
    await rig.dictate()
    check(rig.said.last == KeyboardMessage.problem(.offline).text, "the message")
}

// The text went to Insert last: said once, and a note shows it.
do {
    let rig = Rig()
    rig.writer.hold = true
    rig.listen()
    rig.model.handle(.done)
    await rig.reach()
    rig.field.id = UUID()
    rig.writer.hold = false
    await rig.settle()
    check(rig.said == ["Starting", "Your last text is waiting."], "says where the text is: \(rig.said)")
    check(rig.model.barOffersLast, "and shows it")
}

// The status line.
do {
    var state = KeyboardState()
    state.phase = .listening
    state.seconds = 269
    check(state.status == "Listening 4:29", "time")
    state.seconds = 272
    check(state.status == "Listening 4:32 of 5:00", "near the limit")
    check(KeyboardMessage.problem(.limit(seconds: 5_400)).text.contains("90 min"), "minutes up to 90")
    check(KeyboardMessage.problem(.limit(seconds: 5_401)).text.contains("2 h"), "then hours")
}

// Nothing recorded, so nothing is said to be kept.
do {
    let rig = Rig()
    rig.model.handle(.dictate)
    // The new file is gone: it can't take the kept one's place.
    try? FileManager.default.removeItem(at: rig.folder.appending(path: "new-" + DictationNames.keptSoundFile))
    rig.recorder.send(.started)
    check(rig.state.message == .problem(.failed) && rig.store.kept == nil, "failed, nothing kept")
    check(rig.model.messageText == "That didn’t work.", "no promise of a recording")
}

// Paused music.
do {
    final class Audio {
        var playing = true
        var log: [String] = []
        var time = ContinuousClock.now
        var waits: [(seconds: Double, act: @MainActor () -> Void)] = []
        lazy var music = MusicPause(
            session: MusicPause.Session(
                isOtherPlaying: { self.playing },
                take: {
                    self.playing = false
                    self.log.append("take")
                    return true
                },
                end: { self.log.append($0 ? "give back" : "end") }),
            now: { self.time }, after: { self.waits.append(($0, $1)) })
        /// Ends the oldest wait, `late` seconds after its time.
        func wake(late: Double = 0) {
            let wait = waits.removeFirst()
            time += .seconds(wait.seconds + late)
            wait.act()
        }
    }
    let audio = Audio()
    audio.music.recordingStarts()
    audio.music.recordingStopped()
    audio.music.pageReleased()
    check(audio.log == ["take"] && audio.waits.map(\.seconds) == [0.5, 0.5], "not at once after released")
    audio.wake()
    check(audio.log == ["take"], "released starts the wait again")
    audio.wake()
    check(audio.log == ["take", "take", "give back"], "then it goes on")

    let silent = Audio()
    silent.music.recordingStarts()
    silent.music.recordingStopped()
    silent.wake()
    check(silent.log.last == "give back", "also when the page never says released")

    let frozen = Audio()
    frozen.music.recordingStarts()
    frozen.music.recordingStopped()
    frozen.wake(late: 60)
    check(frozen.log == ["take", "end"], "never by itself much later")

    let lateWord = Audio()
    lateWord.music.recordingStarts()
    lateWord.music.recordingStopped()
    lateWord.time += .seconds(60)
    lateWord.music.pageReleased()
    lateWord.wake()
    lateWord.wake()
    check(lateWord.log == ["take", "end"], "nor when released is heard much later")

    let again = Audio()
    again.music.recordingStarts()
    again.music.recordingStopped()
    again.music.recordingStarts()
    again.wake()
    check(again.log == ["take"], "not into the next recording")
    again.music.recordingStopped()
    again.wake()
    check(again.log.last == "give back", "but after it")

    let none = Audio()
    none.playing = false
    none.music.recordingStarts()
    none.music.recordingStopped()
    check(none.log.isEmpty && none.waits.isEmpty, "nothing played, nothing touched")
}

// Speech on the iPhone.
do {
    let rig = Rig(key: .none, onPhone: true)
    check(rig.state.message == nil && rig.state.hasTone, "no key is no obstacle, and the tone button is there")
    await rig.dictate()
    check(rig.field.text == "Hello there.", "written without a key: \(rig.field.text)")
    let groq = Rig(key: .none)
    groq.model.handle(.dictate)
    check(groq.state.message == .problem(.noKey), "with Groq a key is still needed")
    check(Rig(key: .none).state.hasTone && Rig(onPhone: true).state.hasTone, "the tone button stays otherwise")

    let locked = Rig(key: .unreadable, onPhone: true)
    locked.listen()
    check(locked.state.phase == .listening, "a locked key is no obstacle either")
    locked.model.handle(.cancel)
}

do {
    let rig = Rig(onPhone: true)
    try? FileManager.default.removeItem(at: rig.store.phoneModelFolder)
    let missing = rig.reopened()
    check(missing.state.message == nil, "nothing at opening")
    missing.model.handle(.dictate)
    check(missing.state.message == .problem(.modelMissing) && missing.titles.isEmpty, "says where to get the model")
    check(missing.state.phase == .idle && !missing.recorder.log.contains("start"), "and records nothing")
}

do {
    let rig = Rig(onPhone: true)
    var settings = rig.store.settings
    settings.language = "ja"
    rig.store.settings = settings
    let other = rig.reopened()
    other.model.handle(.dictate)
    check(other.state.message == .problem(.languageNotOnPhone), "a language it doesn't know")
    settings.speech = .groq
    rig.store.settings = settings
    let groq = rig.reopened()
    groq.model.handle(.dictate)
    check(groq.state.message == nil && groq.state.phase == .starting, "which Groq does")
}

do {
    let small = Rig(onPhone: true, megabytes: 130)
    small.model.handle(.dictate)
    check(small.state.message == .problem(.keyboardTooSmall), "130 MB is too little")
    check(small.phoneModel.loads == 0 && small.titles.isEmpty, "so nothing is loaded")
    small.store.save("From the app.")
    let after = small.reopened(megabytes: 130)
    after.model.handle(.dictate)
    check(after.titles == ["Insert last"], "the way out: \(after.titles)")
    after.model.handle(.insertLast)
    check(after.field.text == "From the app.", "works")
    let enough = small.reopened(megabytes: 131)
    enough.model.handle(.dictate)
    check(enough.state.phase == .starting, "131 MB is enough")
    let groq = Rig(megabytes: 77)
    groq.model.handle(.dictate)
    check(groq.state.phase == .starting && groq.store.keyboardRoom == 77 * 1_048_576, "measured with Groq too, for the app")
}

do {
    let first = Rig(onPhone: true)
    // The model starts loading at the first tap of this main-actor turn, so this still holds it.
    first.phoneModel.holdsLoad = true
    first.listen()
    first.model.handle(.done)
    await first.reach()
    check(first.state.status == "Getting ready…", "says it is getting ready: \(first.state.status ?? "nothing")")
    first.pass(40)
    check(first.state.status == "Getting ready…" && first.model.hasRecording, "for as long as it takes")
    first.phoneModel.holdsHear = true
    first.phoneModel.holdsLoad = false
    await first.reach()
    first.pass(0.1)
    check(first.state.status == "Writing…", "then it writes: \(first.state.status ?? "nothing")")
    first.pass(3)
    check(first.state.status == "Taking longer than usual", "and counts from there")
    first.phoneModel.holdsHear = false
    await first.settle()
    check(first.field.text == "Hello there." && !first.model.hasRecording, "the text comes")
}

// iOS ends the keyboard while the model works on a recording. Each opening takes that recording up again.
do {
    var rig = Rig(onPhone: true)
    await rig.reach()
    rig.phoneModel.holdsHear = true
    rig.listen()
    rig.model.handle(.done)
    await rig.reach()
    // Each one is kept: a test keyboard deletes the shared settings as it goes.
    var ended: [Rig] = []
    for time in 2...3 {
        ended.append(rig)
        // Ended without a word: the next one finds the recording and the note.
        rig = rig.reopened()
        rig.phoneModel.holdsHear = true
        await rig.reach()
        if time == 2 { check(rig.state.phase != .idle, "tried once more") }
    }
    check(rig.state.message == .problem(.modelStopped), "not a third time: \(rig.state)")
    check(rig.phoneModel.loads == 0, "nor loaded")
    check(rig.titles == ["Discard", "Try again"], "\(rig.titles)")
    rig.phoneModel.holdsHear = false
    rig.model.handle(.tryModelAgain)
    await rig.settle()
    check(rig.field.text == "Hello there." && !rig.model.hasRecording, "until the person says so")
    check(ended.count == 2, "after two")
}

do {
    let rig = Rig(onPhone: true)
    rig.writer.plain = .cleanupOffline
    await rig.dictate()
    check(rig.model.notice?.text == "Plain words used: no internet." && rig.titles == ["Try tone again"], "offline")
}

// The page's health.
do {
    var page = PageHealth()
    check(page.replaceWhenIdle && page.replaceSilentStart, "a silent page is replaced")
    page.startRecording()
    page.answer()
    check(!page.replaceWhenIdle && !page.replaceSilentStart, "a cold start on a sound page is left to finish")
    page.startRecording()
    check(page.replaceSilentStart, "a warm start with no sound is replaced")
    check(PageHealth.replaceStopped(heard: false, waited: 3), "no sound in the whole wait: a fresh page")
    check(PageHealth.replaceStopped(heard: false, waited: 6), "also over Bluetooth")
    check(!PageHealth.replaceStopped(heard: true, waited: 6), "a page that worked stays")
    check(!PageHealth.replaceStopped(heard: false, waited: 0.5), "a quick Cancel keeps it warm")
}

if failures > 0 {
    print("\(failures) failed")
    exit(1)
}
print("keyboard: all passed")
