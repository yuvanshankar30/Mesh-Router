import Foundation

/// The text field being typed into, as the keyboard sees it.
@MainActor
protocol KeyboardField: AnyObject {
    /// Without it everything works but dictating.
    var hasFullAccess: Bool { get }
    /// Changes when the cursor goes to another field.
    var id: UUID? { get }
    var before: String? { get }
    var after: String? { get }
    /// Whether a line break is only that. Where Return says Send or Go, one might send the text.
    var takesLines: Bool { get }
    func insert(_ text: String)
    func deleteBackward()
}

/// Turns what the person does, and what the microphone reports, into what the screen shows.
/// One per keyboard process: a dictation being written outlives the view that started it.
@MainActor
final class KeyboardModel {
    static let silentStreamLimit: TimeInterval = 6
    static let slowAfter: TimeInterval = 3
    static let tooShort = 0.3
    /// After a cut-in, how long closing the keyboard still counts as "closed mid-sentence".
    static let closingGrace: TimeInterval = 0.3
    /// How long iOS may take to show us what was typed.
    static let typingLag: TimeInterval = 0.5
    /// A word is over when no letter came for this long. Until then a finished text waits.
    static let wordPause: TimeInterval = 1

    private(set) var state = KeyboardState() {
        didSet {
            guard state != oldValue else { return }
            // Never "Listening": the open mic would hear it.
            if state.phase == .starting, oldValue.phase == .idle { onSay?("Starting") }
            if state.message != oldValue.message, let messageText { onSay?(messageText) }
            onChange?()
        }
    }
    /// Whether dictation lies over the keys: the work under way, or a card. Nothing covers them by itself.
    private(set) var isVoiceOpen = false {
        didSet { if isVoiceOpen != oldValue { onChange?() } }
    }
    var onChange: (() -> Void)?
    /// What VoiceOver should say.
    var onSay: ((String) -> Void)?
    /// Dictation put this text in at the cursor, or took so many characters out before it.
    var onEdit: ((_ inserted: String, _ deleted: Int) -> Void)?
    weak var field: (any KeyboardField)?
    /// What typing knows of the text before the cursor. The field tells of the last keys only later.
    var typedBefore: (() -> String)?
    /// The write or retone under way.
    private(set) var work: Task<Void, Never>?

    private let store: DictationStore
    private let writer: any DictationWriting
    private let recorder: any DictationRecorder
    /// The speech model on the iPhone, when this keyboard has one.
    private let phone: PhoneSpeech?
    /// Bytes iOS lets this keyboard use. Nil when unknown.
    private let room: () -> Int?
    /// Why a recording can't even start: a call, Lockdown Mode, an old iOS.
    private let blocker: () -> RecorderProblem?
    /// How long real sound may take: longer over Bluetooth.
    private let startLimit: () -> TimeInterval
    private let now: () -> Date

    /// Since Dictate, then since the first sound, then since Done.
    private var since = Date.distantPast
    private var lastSound = Date.distantPast
    /// Set between a cut-in and the write that follows it.
    private var cutInSeconds: Double?
    private var finishing = false
    private var retoning = false
    private var evenIfQuiet = false
    /// Between `appear` and `disappear`: a failure outside it was seen by nobody.
    private var isOpen = false
    /// Why the kept recording has no text yet, once the person was told.
    private var toldProblem: DictationProblem?
    /// Numbers each request, so a cancelled or replaced one changes nothing.
    private var request = 0
    /// Where the text may go by itself. Nil means it waits under Insert last.
    private var target: Spot?
    private var typedAt = Date.distantPast
    /// The last key left the cursor in a word.
    private var isInWord = false
    /// A finished text that waits for the end of the word being typed.
    private var wordEnd: CheckedContinuation<Void, Never>?
    /// What Undo would remove, where it went, and the words as heard.
    private var inserted: (text: String, heard: String, spot: Spot)?
    /// With an empty `inserted`: the text deleted right before it, which a late field may still show.
    private var justRemoved = ""
    /// What a cancelled or failed Try tone again brings back.
    private var before: (message: KeyboardMessage?, canUsePlainWords: Bool) = (nil, false)

    private struct Spot: Equatable {
        var id: UUID?
        var before: String
        var after: String
    }

    init(
        store: DictationStore, writer: any DictationWriting, recorder: any DictationRecorder,
        blocker: @escaping () -> RecorderProblem? = { nil }, startLimit: @escaping () -> TimeInterval = { 3 },
        phone: PhoneSpeech? = nil, room: @escaping () -> Int? = { nil }, now: @escaping () -> Date = Date.init
    ) {
        self.store = store
        self.writer = writer
        self.recorder = recorder
        self.blocker = blocker
        self.startLimit = startLimit
        self.phone = phone
        self.room = room
        self.now = now
        recorder.onEvent = { [weak self] in self?.receive($0) }
    }

    /// Whether a recording waits for Retry, Send anyway or Write it.
    var hasRecording: Bool { store.kept != nil }
    var messageText: String? { state.message?.text(kept: hasRecording) }

    /// Whether `tick` has anything to do.
    var isBusy: Bool { state.phase != .idle }

    /// What makes dictating impossible until something outside the keyboard changes. Said at a tap on the mic.
    private var standing: KeyboardMessage? {
        if let field, !field.hasFullAccess { return .needsFullAccess }
        if let problem = blocker(), problem == .oldSystem || problem == .lockdownMode { return .microphone(problem) }
        if usesPhone { return (phone.map(\.obstacle) ?? .modelMissing).map { .problem($0) } }
        return store.keyState == .none ? .problem(.noKey) : nil
    }

    private var usesPhone: Bool { store.settings.speech == .phone }

    // MARK: Opening and closing

    func appear() {
        isOpen = true
        // Another keyboard may have left the mic on.
        isVoiceOpen = isRecording
        store.dropOldThings(now: now())
        var next = state
        next.tone = store.settings.tone
        next.hasTone = field?.hasFullAccess == true
        if next.hasTone { (next.tones, next.toneObstacle) = (writer.tones, writer.toneObstacle) }
        next.canInsertLast = store.last != nil
        if next.phase == .idle { next.message = nil }
        state = next
        if let field, field.hasFullAccess {
            store.markKeyboardSeen()
            // Before the model loads, or the app could not say yet whether it will fit.
            if let bytes = room() { store.noteKeyboardRoom(bytes) }
            // No model for somebody who only types: `warm` loads that, at the mic.
            writer.open()
            recorder.load()
            if state.phase == .idle, let kept = store.kept {
                switch kept.stage {
                case .listening: tellOf(kept)
                // Done was pressed and the keyboard ended before the text was saved: finish it, but never paste it.
                case .writing: write(into: nil)
                }
            }
        }
    }

    /// Why the kept recording has no text yet.
    private func tellOf(_ kept: KeptRecording) {
        if let problem = toldProblem ?? notedProblem { state.message = .problem(problem) } else { askAboutCutOff(kept) }
    }

    private var isRecording: Bool { state.phase == .starting || state.phase == .listening }

    /// Shows the work under way, or the card.
    func openVoice() {
        if isWriting || notice?.isNote == false { isVoiceOpen = true }
    }

    /// Back to the keys. What is being written still goes in at the cursor, and a recording stays kept.
    func closeVoice() {
        guard isVoiceOpen, !isRecording else { return }
        if state.phase == .idle, !hasRecording { state.message = nil }
        isVoiceOpen = false
    }

    private var isWriting: Bool {
        if case .writing = state.phase { true } else { false }
    }

    /// The told problem, for the next keyboard process: a note on the sound file itself, so it goes with it.
    private var notedProblem: DictationProblem? {
        get {
            var code = [UInt8](repeating: 0, count: 32)
            let count = getxattr(store.keptSound.path, Self.problemNote, &code, 32, 0, 0)
            guard count > 0 else { return nil }
            let name = String(decoding: code.prefix(count), as: UTF8.self)
            // The wait of a limit is over or unknown by then.
            return [.noKey, .keyUnreadable, .badKey, .offline, .lost, .slow, .limit(seconds: nil), .blocked, .heardNothing, .tooLong,
                    .failed, .modelMissing, .keyboardTooSmall, .modelStopped, .languageNotOnPhone]
                .first { $0.code == name }
        }
        set {
            guard let code = newValue.map({ Array($0.code.utf8) }) else { return }
            setxattr(store.keptSound.path, Self.problemNote, code, code.count, 0, 0)
        }
    }
    private static let problemNote = "meshrouter.problem"

    private func askAboutCutOff(_ kept: KeptRecording) {
        // A keyboard ended without warning never noted the length: the file tells it.
        let size = (try? store.keptSound.resourceValues(forKeys: [.fileSizeKey]))?.fileSize ?? 0
        let seconds = kept.seconds > 0 ? kept.seconds : Double(size) / 32_000
        if seconds < Self.tooShort { store.discardKept() } else { state.message = .cutOff(seconds: seconds) }
    }

    /// iOS may close an old keyboard after the new one is already up: that one changes nothing.
    func disappear(_ leaving: any KeyboardField) {
        guard leaving === field else { return }
        isOpen = false
        defer { goOn() }
        phone?.closed()
        forgetUndo()
        target = nil
        switch state.phase {
        case .starting:
            recorder.stop()
            dropNewSound()
            rest()
        case .listening:
            // Nothing is sent. The next keyboard asks.
            keepForLater(seconds: recorder.stop())
        case .writing:
            if let seconds = cutInSeconds { keepForLater(seconds: seconds) }
        case .idle:
            break
        }
    }

    private func keepForLater(seconds: Double) {
        if seconds < Self.tooShort { store.discardKept() } else { store.updateKept(.listening, seconds: seconds) }
        rest()
    }

    // MARK: Actions

    func touchDown() {
        if field?.hasFullAccess == true { writer.warm() }
    }

    /// iOS can bring back a keyboard it never said had gone, after another one took this model over. It takes
    /// the model back with `connect`; what it showed may be old, so its tap counts only if that is still true.
    func handle(
        _ action: KeyboardAction, from keyboard: any KeyboardField, showing seen: KeyboardState, connect: () -> Void
    ) {
        if field !== keyboard {
            connect()
            guard state == seen else { return }
        }
        handle(action)
    }

    func handle(_ action: KeyboardAction) {
        switch action {
        case .dictate: dictate()
        case .done: done()
        case .cancel: cancel()
        case .retry(let quiet): retry(evenIfQuiet: quiet)
        case .discard:
            store.discardKept()
            state.message = nil
            isVoiceOpen = false
        case .tryModelAgain: tryModelAgain()
        case .undo: undo()
        case .usePlainWords: usePlainWords()
        case .tryToneAgain: tryToneAgain()
        case .insertLast: insertLast()
        case .setTone(let tone):
            var settings = store.settings
            settings.tone = tone
            store.settings = settings
            state.tone = tone
            // Another tone may need Groq, or need it no longer. While the mic is on, the next words need it now.
            if field?.hasFullAccess == true { if isRecording { writer.warm() } else { writer.open() } }
        }
    }

    /// Something was typed. Call after its text is in the field.
    func typed(inWord: Bool = false) {
        typedAt = now()
        isInWord = inWord
        defer { if !isTypingWord { goOn() } }
        forgetUndo()
        dropTargetElsewhere()
        if target != nil { target = spot() }
    }

    /// The text or the cursor changed, by our hand or not.
    func fieldChanged() {
        dropTargetElsewhere()
        // iOS may tell of typed text only now. That is no moving away.
        if target != nil, now().timeIntervalSince(typedAt) < Self.typingLag { target = spot() }
        if inserted != nil, !isStillAtInsertion { forgetUndo() }
    }

    private func dictate() {
        guard state.phase == .idle else { return }
        guard field != nil else { return }
        if let standing { return open(standing) }
        // A new recording would take the kept one's place. Its card says what can be done with it.
        if let kept = store.kept {
            if notice?.isNote != false { tellOf(kept) }
            if hasRecording { return openVoice() }
        }
        if !usesPhone, store.keyState == .unreadable { return open(.problem(.keyUnreadable)) }
        if let problem = blocker() { return open(.microphone(problem)) }
        writer.warm()
        forgetUndo()
        evenIfQuiet = false
        since = now()
        var next = state
        next.phase = .starting
        next.message = nil
        next.level = 0
        next.seconds = 0
        isVoiceOpen = true
        state = next
        recorder.start(into: newSound)
    }

    private func open(_ message: KeyboardMessage) {
        state.message = message
        isVoiceOpen = true
    }

    /// A new recording has a file of its own, so the kept one stays until there is real sound.
    private var newSound: URL { store.folder.appending(path: "new-" + DictationNames.keptSoundFile) }

    private func dropNewSound() { try? FileManager.default.removeItem(at: newSound) }

    /// Puts the new recording in the kept one's place. The recorder's open file moves with it.
    private func keepNewSound() throws {
        var file = try store.beginKept()
        toldProblem = nil
        guard rename(newSound.path, file.path) == 0 else {
            store.discardKept()
            throw DictationProblem.failed
        }
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? file.setResourceValues(values)
    }

    private func done() {
        switch state.phase {
        // Nothing has been heard yet.
        case .starting: return cancel()
        case .listening: break
        default: return
        }
        let seconds = now().timeIntervalSince(since)
        // Saved first: if the keyboard ends now, the next one finishes it.
        store.updateKept(.writing, seconds: seconds)
        target = spot()
        finishing = true
        showWriting()
        request += 1
        let mine = request
        work = Task {
            // Cancelled already: a newer recording must not be finished by this one.
            guard mine == request else { return }
            let recorded = await recorder.finish()
            guard mine == request else { return }
            finishing = false
            store.updateKept(.writing, seconds: recorded)
            await send(mine)
        }
    }

    private func cancel() {
        switch state.phase {
        case .starting:
            recorder.stop()
            dropNewSound()
            return rest()
        case .listening:
            recorder.stop()
            store.discardKept()
        case .writing:
            if finishing { recorder.stop() }
            work?.cancel()
            // A retone has no recording of its own; an older cut-off one isn't touched.
            if !retoning { store.discardKept() }
        case .idle:
            return
        }
        let wasRetoning = retoning
        rest()
        if wasRetoning { offerUndoAgain(before.message) }
    }

    /// The inserted text is still there and unchanged: give back what was offered for it.
    private func offerUndoAgain(_ message: KeyboardMessage?) {
        guard isStillAtInsertion else { return }
        var next = state
        next.message = message
        next.canUndo = true
        next.canUsePlainWords = before.canUsePlainWords
        state = next
    }

    private func retry(evenIfQuiet quiet: Bool) {
        guard state.phase == .idle, field?.hasFullAccess == true else { return }
        guard store.kept != nil else {
            state.message = nil
            return isVoiceOpen = false
        }
        forgetUndo()
        evenIfQuiet = evenIfQuiet || quiet
        store.updateKept(.writing, seconds: store.kept?.seconds ?? 0)
        write(into: spot())
    }

    private func tryModelAgain() {
        guard state.phase == .idle else { return }
        phone?.tryAgain()
        if store.kept != nil { return retry(evenIfQuiet: false) }
        state.message = nil
        isVoiceOpen = false
        writer.warm()
    }

    private func undo() {
        guard state.phase == .idle, state.canUndo, isStillAtInsertion, let inserted else { return forgetUndo() }
        remove(inserted.text)
        forgetUndo()
    }

    private func usePlainWords() {
        guard state.phase == .idle, state.canUsePlainWords, isStillAtInsertion, let inserted else { return }
        remove(inserted.text)
        insert(inserted.heard, heard: inserted.heard)
        state.message = nil
    }

    private func tryToneAgain() {
        guard state.phase == .idle, isStillAtInsertion, let old = inserted else { return }
        target = old.spot
        retoning = true
        before = (state.message, state.canUsePlainWords)
        showWriting()
        request += 1
        let mine = request
        work = Task {
            let result = try? await writer.retone(old.heard)
            guard mine == request else { return }
            retoning = false
            state.phase = .idle
            // It can bring back a tone that iOS had stopped.
            (state.tones, state.toneObstacle) = (writer.tones, writer.toneObstacle)
            isVoiceOpen = false
            guard let result, result.plainBecause == nil else {
                let why = KeyboardMessage.plainWords(result?.plainBecause ?? .cleanupFailed)
                state.message = why
                offerUndoAgain(why)
                return
            }
            state.message = nil
            if target != nil, isStillAtInsertion {
                remove(old.text)
                if result.text.isEmpty { return wroteNothing(heard: old.heard, at: spot(), removed: old.text) }
                insert(result.text, heard: old.heard)
            } else if result.text.isEmpty {
                forgetUndo()
            } else {
                // The person moved on: offer it, don't paste it.
                let waiting = store.last
                store.save(result.text, heard: old.heard)
                keepWaiting(waiting, with: result.text)
                forgetUndo()
                offerLast()
            }
        }
    }

    private func insertLast() {
        guard state.phase == .idle, field != nil, let last = store.last else { return state.canInsertLast = false }
        insert(last.text, heard: last.text)
        store.useLast()
        var next = state
        next.canInsertLast = false
        // A kept recording is reached only through its message.
        if hasRecording { return state = next }
        next.message = nil
        state = next
        isVoiceOpen = false
    }

    /// The store holds one text and `new` took the place of `waiting`, which nobody has used yet. Puts it back,
    /// before `new` when that has to wait too.
    private func keepWaiting(_ waiting: SavedText?, with new: String?) {
        guard let waiting, let last = store.last, last.id != waiting.id else { return }
        // Alone it keeps its own hour. Joined, both get the new text's, so that one is not dropped early.
        store.putBackLast(new.map { SavedText(text: waiting.text + " " + $0, at: last.at) } ?? waiting)
    }

    /// The text waits in the store. The bar offers it; VoiceOver hears it once.
    private func offerLast() {
        state.canInsertLast = true
        if isOpen { onSay?(KeyboardNotice.waiting) }
    }

    // MARK: The microphone

    private func receive(_ event: RecorderEvent) {
        let phase = state.phase
        guard phase == .starting || phase == .listening else { return }
        switch event {
        case .started:
            guard phase == .starting else { return }
            do { try keepNewSound() } catch {
                recorder.stop()
                dropNewSound()
                return rest(saying: .problem(.failed))
            }
            since = now()
            lastSound = since
            state.phase = .listening
        case .level(let level):
            guard phase == .listening else { return }
            lastSound = now()
            state.level = level
        case .interrupted:
            if phase == .listening { cutIn() } else { micFailed(.noSound) }
        case .failed(let problem):
            micFailed(problem)
        }
    }

    private func micFailed(_ problem: RecorderProblem) {
        recorder.stop()
        // Nothing heard yet: an older recording is not this one's to drop.
        if state.phase == .starting { dropNewSound() } else { store.discardKept() }
        rest(saying: .microphone(problem))
    }

    /// Another sound took over: write what was heard, unless the keyboard is closing too.
    private func cutIn() {
        let seconds = recorder.stop()
        guard seconds >= Self.tooShort else {
            store.discardKept()
            return rest()
        }
        cutInSeconds = seconds
        target = spot()
        showWriting()
    }

    /// Call a few times a second while `isBusy`.
    func tick() {
        let time = now()
        if !isTypingWord { goOn() }
        switch state.phase {
        case .starting:
            if time.timeIntervalSince(since) >= startLimit() { micFailed(.noSound) }
        case .listening:
            state.seconds = time.timeIntervalSince(since)
            if state.seconds >= DictationEngine.longestRecording {
                done()
            } else if time.timeIntervalSince(lastSound) >= Self.silentStreamLimit {
                cutIn()
            }
        case .writing:
            if let seconds = cutInSeconds, time.timeIntervalSince(since) >= Self.closingGrace {
                cutInSeconds = nil
                store.updateKept(.writing, seconds: seconds)
                start()
            }
            if state.isPreparing {
                if waitsForModel { break }
                state.isPreparing = false
                since = time
            }
            if time.timeIntervalSince(since) >= Self.slowAfter { state.phase = .writing(slow: true) }
        case .idle:
            break
        }
    }

    // MARK: Writing

    private func showWriting() {
        since = now()
        var next = state
        next.phase = .writing(slow: false)
        next.isPreparing = waitsForModel
        next.message = nil
        next.level = 0
        next.canUndo = false
        next.canUsePlainWords = false
        state = next
    }

    /// The first load can take a minute, so the screen says so.
    private var waitsForModel: Bool {
        guard usesPhone, !retoning, let phone else { return false }
        return phone.obstacle == nil && !phone.isReady
    }

    private func write(into spot: Spot?) {
        // No finger landed on the mic for these words.
        writer.warm()
        target = spot
        inserted = nil
        showWriting()
        start()
    }

    private func start() {
        inserted = nil
        request += 1
        let mine = request
        work = Task { await send(mine) }
    }

    private func send(_ mine: Int) async {
        let waiting = store.last
        let outcome: Result<DictationResult, any Error>
        do {
            outcome = .success(try await writer.write(store.keptSound, evenIfQuiet: evenIfQuiet, onStage: nil))
        } catch {
            outcome = .failure(error)
        }
        if case .success(let result) = outcome, !result.text.isEmpty, mine == request, isOpen, target != nil, isTypingWord {
            await withCheckedContinuation { wordEnd = $0 }
        }
        guard mine == request else {
            // Cancelled just after the text was saved: that text goes, the one before it stays.
            if case .success = outcome { keepWaiting(waiting, with: nil) }
            return
        }
        var next = state
        next.phase = .idle
        next.canInsertLast = store.last != nil
        state = next
        switch outcome {
        case .success(let result):
            isVoiceOpen = false
            // Nothing was saved for it, so a text that waited still does.
            if result.text.isEmpty { return wroteNothing(heard: result.heard, at: target) }
            guard let target, target == spot() else {
                keepWaiting(waiting, with: result.text)
                return offerLast()
            }
            insert(result.text, heard: result.heard)
            if waiting == nil { store.useLast() } else { keepWaiting(waiting, with: nil) }
            var done = state
            done.canInsertLast = store.last != nil
            done.message = result.plainBecause.map { .plainWords($0) }
            state = done
        case .failure(is CancellationError):
            isVoiceOpen = false
        // The card is where the work was: over the keys, or closed.
        case .failure(let error):
            let problem = error as? DictationProblem ?? .failed
            if problem == .tooShort {
                isVoiceOpen = false
                return store.discardKept()
            }
            // Told once, it is the person's to send again. Failed behind a closed keyboard, the next one finishes it.
            if isOpen {
                store.updateKept(.listening, seconds: store.kept?.seconds ?? 0)
                toldProblem = problem
                notedProblem = problem
            }
            state.message = .problem(problem)
        }
    }

    /// Text put in now would split the word.
    private var isTypingWord: Bool { isInWord && now().timeIntervalSince(typedAt) < Self.wordPause }

    private func goOn() {
        wordEnd?.resume()
        wordEnd = nil
    }

    // MARK: The field

    private func spot() -> Spot? {
        field.map { Spot(id: $0.id, before: $0.before ?? "", after: $0.after ?? "") }
    }

    /// The text must not follow the person into another field.
    private func dropTargetElsewhere() {
        if target?.id != field?.id { target = nil }
    }

    private func insert(_ text: String, heard: String) {
        guard let field else { return }
        let fitted = TextFit.fit(
            field.takesLines ? text : TextFit.oneLine(text), before: typedBefore?() ?? field.before, after: field.after,
            exactly: WordList(store.settings.words).isCommand(text))
        field.insert(fitted)
        onEdit?(fitted, 0)
        onSay?("Text inserted")
        guard let spot = spot() else { return }
        inserted = (fitted, heard, spot)
        var next = state
        next.canUndo = true
        next.canUsePlainWords = text != heard
        state = next
    }

    /// Clean-up left nothing to write. Where the text would have gone, "Use plain words" still puts in what was said.
    /// With that place gone, what was said stays in the history. `removed` is what was just deleted there, which iOS
    /// may still show.
    private func wroteNothing(heard: String, at target: Spot?, removed: String = "") {
        var next = state
        next.message = .nothingToWrite
        next.canUndo = false
        if let target, target == spot(), !heard.isEmpty {
            inserted = ("", heard, target)
            justRemoved = removed
            next.canUsePlainWords = true
        } else if !heard.isEmpty {
            store.listInHistory(heard)
        }
        state = next
    }

    private func remove(_ text: String) {
        guard !text.isEmpty else { return }
        for _ in text { field?.deleteBackward() }
        onEdit?("", text.count)
    }

    /// iOS gives only part of the text before the cursor, and may lag behind our insert.
    private var isStillAtInsertion: Bool {
        guard let inserted, let here = spot(), here.id == inserted.spot.id, here.after == inserted.spot.after else {
            return false
        }
        // Nothing went in: every text ends with nothing, so only the very same place counts.
        if inserted.text.isEmpty {
            return here.before == inserted.spot.before || here.before + justRemoved == inserted.spot.before
        }
        return here.before == inserted.spot.before || here.before.hasSuffix(inserted.text)
            || (!here.before.isEmpty && inserted.text.hasSuffix(here.before))
    }

    private func forgetUndo() {
        inserted = nil
        var next = state
        next.canUndo = false
        next.canUsePlainWords = false
        switch next.message {
        case .plainWords, .nothingToWrite: next.message = nil
        default: break
        }
        state = next
    }

    /// Back to idle with nothing under way: to the keys, or to a card over them.
    private func rest(saying message: KeyboardMessage? = nil) {
        request += 1
        finishing = false
        retoning = false
        cutInSeconds = nil
        target = nil
        var next = state
        next.phase = .idle
        next.level = 0
        next.seconds = 0
        next.message = message
        state = next
        if message == nil { isVoiceOpen = false }
        goOn()
    }
}
