import Foundation

/// The text field as typing sees it.
@MainActor
protocol TypingField: AnyObject {
    /// Changes when the cursor goes to another field.
    var id: UUID? { get }
    /// iOS answers late, and gives only a part.
    var before: String? { get }
    var after: String? { get }
    var hasSelection: Bool { get }
    var traits: TypingTraits { get }
    func insert(_ text: String)
    /// One character, or all that is selected.
    func deleteBackward()
    func moveCursor(by count: Int)
}

/// Turns what fingers do on the keys into text: capitals, corrections, suggestions, swiped words.
/// One per keyboard process, as the word engine it asks. Nothing of what is typed is logged.
@MainActor
final class TypingModel {
    /// Two taps on shift within this lock it.
    static let doubleTap: TimeInterval = 0.35
    /// Two spaces within this end a sentence.
    static let doubleSpace: TimeInterval = 0.8
    static let saveEvery: TimeInterval = 30
    /// How much of the text before the cursor counts.
    private static let longestText = 1_000

    private(set) var state = TypingState() {
        didSet { if state != oldValue { onChange?() } }
    }
    var onChange: (() -> Void)?
    /// Once after each change of the text by typing.
    var onEdit: (() -> Void)?
    weak var field: (any TypingField)?
    /// iOS draws no globe of its own.
    var hasGlobe = false {
        didSet { if hasGlobe != oldValue { refresh() } }
    }
    var settings: TypingSettings {
        didSet {
            guard settings != oldValue else { return }
            store.settings = settings
            askAnew()
            refresh()
        }
    }
    /// The question under way.
    private(set) var work: Task<Void, Never>?

    private let store: TypingStore
    private let load: @Sendable () throws -> any WordBrain
    private let now: () -> Date
    private let wait: (TimeInterval, @escaping @MainActor () -> Void) -> Void

    /// Nil until it is loaded, or without its file: then everything types, but nothing is suggested.
    private var brain: (any WordBrain)?
    private var isLoading = false
    private var loads = 0
    private var hasUnsaved = false
    private var savedAt: Date
    private var letters: [KeyFrame] = []
    private var names: [String] = []
    private var shortcuts: [String: String] = [:]

    private var traits = TypingTraits()
    private var fieldID: UUID?
    /// Our own copy of the text before the cursor, as the field's is late.
    private var text = ""
    /// What the field said last of the text after the cursor. Typing never changes it, so another one means that
    /// the cursor has moved.
    private var tail = ""
    /// When we last moved the cursor, which the field tells late.
    private var movedAt = Date.distantPast
    /// It has given some text since the cursor came to it. Some fields never do, and then only our copy counts.
    private var givesText = false
    private var editedAt = Date.distantPast
    private var looksAgain = false
    private var isEdited = false
    /// Words the person wanted as typed in this field.
    private var kept: Set<String> = []

    /// Where the word at the cursor comes from.
    private enum Origin {
        case typed
        /// The cursor came to it. Never corrected before a letter of it changes.
        case found
        /// Dictated or swiped: never corrected.
        case given
    }
    private var origin = Origin.found
    /// Where the fingers landed for the word's letters.
    private var taps: [TypedKey] = []

    /// The correction just made, until the next key.
    private var correction: Correction?
    /// The word just swiped, until the next key.
    private var swiped: Swiped?
    /// After a swiped word: a space comes before the next letter, digit or swipe.
    private var owesSpace = false
    /// The space before the cursor came with a picked word: marks go before it, and one tap on space is swallowed.
    private var ownSpace = false
    /// The person's last space, if nothing was typed since.
    private var spacedAt: Date?

    private struct Correction {
        var typed: String
        var put: String
        var mark: String
        var spelling: String
        var taps: [TypedKey]
    }

    private struct Swiped {
        var word: String
        /// With the space that went in before it.
        var length: Int
        var guesses: [String]
        var owedSpace: Bool
    }

    private var shift = ShiftState.off
    /// The person tapped shift, so the text does not decide.
    private var isShiftSet = false
    private var shiftTappedAt: Date?
    private var isShiftHeld = false
    private var typedWithShift = false

    private var page = KeyPage.letters
    private var pageBefore = KeyPage.letters
    private var typedOnPage = false

    private var movesCursor = false

    /// Numbers each question, so a late answer changes nothing.
    private var question = 0
    private var isAsked = false
    /// Only ever about the text as it is now.
    private var answer: WordAnswer?
    /// They stay until the answer for the new text is there.
    private var suggestions: [Suggestion] = []
    /// The word they are about, and what stood before it.
    private var suggestedFor = (word: "", before: "")
    /// Its word is not in the text yet.
    private var swipePath: [TouchPoint]?

    init(
        store: TypingStore, brain: @escaping @Sendable () throws -> any WordBrain, now: @escaping () -> Date = Date.init,
        wait: @escaping (TimeInterval, @escaping @MainActor () -> Void) -> Void = { seconds, act in
            Task {
                try? await Task.sleep(for: .seconds(seconds))
                act()
            }
        }
    ) {
        self.store = store
        self.now = now
        self.wait = wait
        load = brain
        settings = store.settings
        savedAt = now()
    }

    /// Or recent emoji: whether there is something to clear.
    var hasLearnedWords: Bool { hasUnsaved || store.hasLearned || store.hasEmoji }

    // MARK: Opening and closing

    func opened() {
        loadBrain()
        startField()
        refresh()
    }

    func closed() {
        dropSwipe()
        forgetLastKey()
        isShiftHeld = false
        movesCursor = false
        saveLearned()
    }

    /// The text or the cursor changed, by our hand or not.
    func fieldChanged() {
        if let field, field.id == fieldID, field.traits != traits {
            let old = traits
            let took = takesWords
            traits = field.traits
            // What was typed before is not for a field that has become private.
            if took, !takesWords {
                dropSwipe()
                arrive()
            }
            // Only another set of keys turns the page: an app may change its return key at any letter.
            if traits.rows != old.rows || traits.opensOnNumbers != old.opensOnNumbers { goHome() }
            askAnew()
        }
        readField()
        refresh()
    }

    /// Dictation put this text in, or took so many characters out.
    func fieldWasEdited(inserted: String = "", deleted: Int = 0) {
        text.removeLast(min(deleted, text.count))
        text += inserted
        textChanged()
        taps = []
        origin = .given
        // Typing goes on with a word of its own.
        owesSpace = !inserted.isEmpty && isPlain && TypingRules.needsSpace(after: text)
        refresh()
    }

    /// A word is being typed, or a number. Dictated text waits for its end.
    var isInWord: Bool { text.last.map { $0.isLetter || $0.isNumber || TypingRules.isApostrophe($0) } == true }

    /// The text before the cursor. The field tells of the last keys only later.
    var textBefore: String {
        readField()
        return text
    }

    private func startField() {
        guard let field else { return }
        fieldID = field.id
        traits = field.traits
        text = seenText
        tail = field.after ?? ""
        givesText = !text.isEmpty || !tail.isEmpty
        editedAt = .distantPast
        movedAt = .distantPast
        kept = []
        shift = .off
        isShiftSet = false
        isShiftHeld = false
        shiftTappedAt = nil
        movesCursor = false
        suggestions = TypingRules.emptyPlaces
        dropSwipe()
        goHome()
        arrive()
    }

    private var seenText: String { String((field?.before ?? "").suffix(Self.longestText)) }

    /// Takes over what the field says, once that can be trusted. True if the cursor is somewhere else now.
    @discardableResult
    private func readField() -> Bool {
        guard let field else { return false }
        if field.id != fieldID {
            startField()
            return true
        }
        let seen = seenText
        let after = field.after ?? ""
        if !seen.isEmpty || !after.isEmpty { givesText = true }
        guard givesText else { return false }
        if now().timeIntervalSince(movedAt) >= KeyboardModel.typingLag {
            let isElsewhere = !Self.isSameTail(after, tail)
            tail = after
            if isElsewhere {
                // Told with the new place, so the text before it is not an old one.
                text = seen
                dropSwipe()
                arrive()
                return true
            }
        }
        if seen == text { return false }
        // It may give less than we know, or more.
        let agrees = !seen.isEmpty && !text.isEmpty && (text.hasSuffix(seen) || seen.hasSuffix(text))
        guard now().timeIntervalSince(editedAt) >= KeyboardModel.typingLag else {
            if !agrees { lookAgain() }
            return false
        }
        text = seen
        if agrees { return false }
        dropSwipe()
        arrive()
        return true
    }

    /// iOS gives a longer or a shorter part of the same text. A line break alone comes and goes in some apps.
    private static func isSameTail(_ one: String, _ other: String) -> Bool {
        let (one, other) = (one == "\n" ? "" : one, other == "\n" ? "" : other)
        if one.isEmpty || other.isEmpty { return one == other }
        return one.hasPrefix(other) || other.hasPrefix(one)
    }

    private func lookAgain() {
        guard !looksAgain else { return }
        looksAgain = true
        wait(KeyboardModel.typingLag) { [weak self] in
            self?.looksAgain = false
            self?.fieldChanged()
        }
    }

    /// The cursor stands at a place that typing did not bring it to.
    private func arrive() {
        forgetLastKey()
        origin = .found
        taps = []
    }

    private func forgetLastKey() {
        correction = nil
        swiped = nil
        owesSpace = false
        ownSpace = false
        spacedAt = nil
        askAnew()
    }

    private func goHome() {
        page = traits.opensOnNumbers ? .numbers : .letters
        pageBefore = page
        typedOnPage = false
    }

    // MARK: Keys

    func handle(_ event: KeyEvent) {
        // First whether the cursor is still where the finger wrote its word.
        if readField() { updateShift() }
        finishSwipe()
        switch event {
        case .text(let sign, let point): type(sign, at: point)
        case .variant(let sign):
            typedOnPage = true
            edit(insert: spaceIfOwed(before: sign) + sign)
            if sign.first?.isLetter == true { useShift() }
        case .emoji(let sign): edit(insert: sign)
        case .space: space()
        case .enter: enter()
        case .shiftDown: shiftDown()
        case .shiftUp: shiftUp()
        case .page(let next):
            pageBefore = page
            page = next
            typedOnPage = false
        case .pageBack:
            page = pageBefore
            typedOnPage = false
        case .delete(let step): delete(step)
        case .swipe(let path): swipe(path)
        case .cursor(let step): moveCursor(step)
        }
        refresh()
    }

    private func type(_ sign: String, at point: CGPoint) {
        typedOnPage = true
        if sign.count == 1, let letter = sign.first, letter.isLetter {
            let isCapital = shownShift != .off
            edit(insert: spaceIfOwed(before: sign) + (isCapital ? sign.uppercased() : sign))
            taps.append(TypedKey(letter: letter, point: point))
            useShift()
        } else if let mark = sign.first, sign.count == 1, TypingRules.marks.contains(mark) {
            let owed = owesSpace
            end(with: sign)
            // "Hello" swiped, a full stop, then "how": its space is still missing.
            owesSpace = owed
        } else {
            put(spaceIfOwed(before: sign) + sign)
        }
        if sign == "'" { showLetters() }
    }

    private func spaceIfOwed(before sign: String) -> String {
        owesSpace && sign.first.map { $0.isLetter || $0.isNumber } == true ? " " : ""
    }

    private func space() {
        if typedOnPage { showLetters() }
        if ownSpace {
            ownSpace = false
        } else if endsSentence {
            return edit(delete: 1, insert: ". ")
        } else {
            end(with: " ")
        }
        spacedAt = now()
    }

    private var endsSentence: Bool {
        guard settings.periodShortcut, isPlain, let spacedAt, text.last == " " else { return false }
        return now().timeIntervalSince(spacedAt) <= Self.doubleSpace
            && text.dropLast().last.map(TypingRules.endsWord) == true
    }

    private func enter() {
        guard canEnter else { return }
        showLetters()
        end(with: "\n")
        // The text may have been sent, and nothing of it is here to put back.
        if traits.enter != .line {
            correction = nil
            // A search keeps its text, and then iOS tells of no change.
            lookAgain()
        }
    }

    private var canEnter: Bool {
        !traits.enterNeedsText || !text.isEmpty || field?.after?.isEmpty == false || field?.hasSelection == true
    }

    /// From numbers and symbols back to the letters, unless the field is about numbers.
    private func showLetters() {
        guard page != .emoji, !traits.opensOnNumbers else { return }
        page = .letters
        typedOnPage = false
    }

    /// Puts a space, a mark or a line break after the word, and what is better in the word's place.
    private func end(with mark: String) {
        if ownSpace, mark != "\n" {
            let smart = smart(mark, after: String(text.dropLast()))
            edit(delete: 1 + smart.instead, insert: smart.sign + " ")
            ownSpace = true
        } else if let better = replacement() {
            let done = Correction(typed: word, put: better + mark, mark: mark, spelling: spelling, taps: taps)
            // Apps send, search or go on when they get a line break and nothing else.
            if mark == "\n" {
                replace(word, with: better)
                edit(insert: mark)
            } else {
                replace(word, with: done.put)
            }
            correction = done
        } else {
            put(mark)
        }
    }

    private func put(_ sign: String) {
        let smart = smart(sign, after: text)
        edit(delete: smart.instead, insert: smart.sign)
    }

    private func smart(_ sign: String, after text: String) -> (sign: String, instead: Int) {
        guard settings.smartPunctuation, traits.rows == .normal, !traits.isPrivate else { return (sign, 0) }
        if traits.smartDashes, let joined = TypingRules.joined(sign, after: text) { return joined }
        return (traits.smartQuotes ? TypingRules.curled(sign, after: text) : sign, 0)
    }

    private func delete(_ step: DeleteStep) {
        if field?.hasSelection == true {
            field?.deleteBackward()
            textChanged()
            origin = .found
            isEdited = true
            return
        }
        switch step {
        case .character:
            if correction != nil { return putBack(withMark: false) }
            if let swiped {
                edit(delete: swiped.length)
                owesSpace = swiped.owedSpace
            } else {
                edit(delete: 1)
            }
        case .words(let count):
            var length = TypingRules.length(ofLastWords: count, in: text)
            // Our copy ends here. The text may go on: iOS gives only a part, and a held delete never waits for it.
            if length == text.count, case let seen = seenText, seen.count > text.count {
                text = seen
                length = TypingRules.length(ofLastWords: count, in: text)
            }
            edit(delete: max(1, length))
        }
    }

    /// The letters as typed, in place of their correction.
    private func putBack(withMark: Bool) {
        guard let correction else { return }
        replace(correction.put, with: correction.typed + (withMark ? correction.mark : ""))
        if !withMark { taps = correction.taps }
        keep(correction.typed, spelling: correction.spelling)
    }

    private func moveCursor(_ step: CursorStep) {
        switch step {
        case .began:
            movesCursor = true
            arrive()
        case .moved(let count):
            field?.moveCursor(by: count)
            if count < 0 {
                let passed = text.suffix(-count)
                tail = passed + tail
                text.removeLast(passed.count)
            } else {
                let passed = tail.prefix(count)
                text += passed
                tail.removeFirst(passed.count)
            }
            editedAt = now()
            movedAt = editedAt
        case .ended:
            movesCursor = false
            askAnew()
        }
    }

    // MARK: Shift

    private func shiftDown() {
        isShiftHeld = true
        typedWithShift = false
        isShiftSet = true
        if shift == .locked {
            shift = .off
            shiftTappedAt = nil
        } else if let shiftTappedAt, now().timeIntervalSince(shiftTappedAt) <= Self.doubleTap {
            shift = .locked
            self.shiftTappedAt = nil
        } else {
            shift = shift == .off ? .once : .off
            shiftTappedAt = now()
        }
    }

    private func shiftUp() {
        guard isShiftHeld else { return }
        isShiftHeld = false
        guard typedWithShift else { return }
        shift = .off
        isShiftSet = false
    }

    /// While its finger is down, all is in capitals.
    private var shownShift: ShiftState { isShiftHeld && shift == .off ? .once : shift }

    private func useShift() {
        guard shift != .locked else { return }
        shift = .off
        isShiftSet = false
    }

    private func updateShift() {
        guard shift != .locked, !isShiftSet, !isShiftHeld else { return }
        shift = wantsCapital(after: owesSpace ? text + " " : text) ? .once : .off
    }

    private func wantsCapital(after text: String) -> Bool {
        settings.autoCapitalization && isPlain && TypingRules.wantsCapital(after: text, traits.capitals)
    }

    /// For a whole word: where the field wants only capitals, all of it.
    private func cased(_ word: String, _ shift: ShiftState) -> String {
        TypingRules.cased(word, shift != .off && traits.capitals == .all ? .locked : shift)
    }

    // MARK: The text

    /// Every key's change goes through here. What hangs on the last key ends; the caller sets what is new.
    private func edit(delete count: Int = 0, insert new: String = "") {
        guard let field else { return }
        let wasInWord = !word.isEmpty
        if count > 0 {
            // A selection goes first, and is not one of them.
            if field.hasSelection { field.deleteBackward() }
            for _ in 0..<count { field.deleteBackward() }
            let gone = text.suffix(count)
            taps.removeLast(min(taps.count, gone.count(where: \.isLetter)))
            text.removeLast(gone.count)
        }
        if !new.isEmpty {
            field.insert(new)
            text += new
        }
        textChanged()
        isEdited = true
        if isShiftHeld, !new.isEmpty { typedWithShift = true }
        if word.isEmpty || new.contains(where: { !$0.isLetter && !TypingRules.isApostrophe($0) }) {
            origin = .typed
            taps = []
        } else if !wasInWord {
            origin = new.isEmpty ? .found : .typed
        } else if origin == .found {
            origin = .typed
        }
    }

    private func textChanged() {
        if text.utf8.count > 2 * Self.longestText { text = String(text.suffix(Self.longestText)) }
        editedAt = now()
        shiftTappedAt = nil
        // Tapped off for this place only.
        if shift == .off { isShiftSet = false }
        forgetLastKey()
    }

    /// Only what differs is taken out, so the field flickers less.
    private func replace(_ old: String, with new: String) {
        let same = old.commonPrefix(with: new).count
        edit(delete: old.count - same, insert: String(new.dropFirst(same)))
    }

    // MARK: Words

    /// Neither an address nor a number.
    private var isPlain: Bool {
        guard !traits.isPrivate else { return false }
        switch traits.rows {
        case .normal, .search, .social: return true
        case .web, .email, .digits: return false
        }
    }

    /// Whether the word engine has a say in this field.
    private var takesWords: Bool { isPlain && traits.corrects }

    /// At the cursor: letters and apostrophes, or a text shortcut of the phone.
    private var word: String {
        if !shortcuts.isEmpty {
            let token = TypingRules.token(in: text)
            if shortcuts[token.lowercased()] != nil { return token }
        }
        return TypingRules.word(in: text)
    }

    private var before: String { String(text.dropLast(word.count)) }

    /// A capital that only the word's place gave is not part of its spelling.
    private var spelling: String {
        let word = word
        return TypingRules.wantsCapital(after: before, traits.capitals) ? word.prefix(1).lowercased() + word.dropFirst() : word
    }

    /// Letters follow the cursor, so those before it are only a part.
    private var isInsideWord: Bool { field?.after?.first?.isLetter == true }

    /// What the next space, mark or return puts in the word's place. Asks at once if there is no answer yet.
    private func replacement() -> String? {
        let word = word
        guard settings.autoCorrection, takesWords, origin == .typed, !word.isEmpty, !isInsideWord,
              !kept.contains(word.lowercased()) else { return nil }
        if let long = shortcuts[word.lowercased()] {
            let long = word.first?.isUppercase == true ? TypingRules.capitalized(long) : long
            return long == word ? nil : long
        }
        guard let brain, TypingRules.canCorrect(word, after: before) else { return nil }
        if answer == nil {
            question += 1
            isAsked = true
            answer = wordQuestion.answer(from: brain)
        }
        guard let better = answer?.replacement.map(styled), better != word else { return nil }
        // A capital in the middle of a sentence is the person's: a name. Only its apostrophe may be missing.
        if word.first?.isUppercase == true, spelling == word,
           better.filter(\.isLetter).lowercased() != word.filter(\.isLetter).lowercased() { return nil }
        return better
    }

    /// With the apostrophe this field gets.
    private func styled(_ word: String) -> String {
        smart("'", after: "a").sign == "’" ? word.replacingOccurrences(of: "'", with: "’") : word
    }

    /// The person wants this word as it is.
    private func keep(_ word: String, spelling: String) {
        kept.insert(word.lowercased())
        guard takesWords, let brain, shortcuts[word.lowercased()] == nil else { return }
        brain.learn(spelling)
        hasUnsaved = true
        if now().timeIntervalSince(savedAt) >= Self.saveEvery { saveLearned() }
    }

    func pick(_ suggestion: Suggestion) {
        let hasMoved = readField()
        finishSwipe()
        defer { refresh() }
        guard !hasMoved, !suggestion.text.isEmpty, state.suggestions.contains(suggestion) else { return }
        if suggestion.kind == .typed, correction != nil { return putBack(withMark: true) }
        guard isAboutTheWord else { return }
        let word = swiped?.word ?? word
        // One that is there already is enough. Then ours is owed, for a letter.
        let hasSpace = field?.after?.first == " "
        let space = hasSpace ? "" : " "
        if word.isEmpty {
            // Those of the word just ended are still there until the new ones come.
            guard answer != nil else { return }
            edit(insert: (TypingRules.needsSpace(after: text) ? " " : "") + suggestion.text + space)
        } else if suggestion.kind == .typed {
            if replacement() != nil { keep(word, spelling: spelling) }
            edit(insert: space)
        } else {
            replace(word, with: suggestion.text + space)
        }
        ownSpace = !hasSpace
        owesSpace = hasSpace
        if hasSpace { origin = .given }
        useShift()
    }

    /// The suggestions on screen may be a key or two old: they still fit a word that went on, but no other.
    private var isAboutTheWord: Bool {
        let word = swiped?.word ?? word
        return suggestedFor.before == String(text.dropLast(word.count))
            && (word == suggestedFor.word || !suggestedFor.word.isEmpty && word.hasPrefix(suggestedFor.word))
    }

    // MARK: Swiping

    private func swipe(_ path: [TouchPoint]) {
        guard state.look.swipes else { return }
        let before = text
        swipePath = path
        ask { $0.swipe(path, before: before) } then: { [weak self] in
            self?.readField()
            self?.finishSwipe($0)
            self?.refresh()
        }
    }

    /// Puts the swiped word in. Without `guesses` another key came first, so it asks here and now.
    private func finishSwipe(_ guesses: [WordGuess]? = nil) {
        guard let path = swipePath, let brain else { return }
        dropSwipe()
        let space = TypingRules.needsSpace(after: text) ? " " : ""
        var shift = shownShift
        // The capital was decided without the space that goes in first.
        if shift == .off, !isShiftSet, wantsCapital(after: text + space) { shift = .once }
        let words = (guesses ?? brain.swipe(path, before: text)).map { cased(styled($0.word), shift) }
        guard let word = words.first else { return }
        let added = space + word
        let owedSpace = owesSpace
        edit(insert: added)
        swiped = Swiped(word: word, length: added.count, guesses: words, owedSpace: owedSpace)
        owesSpace = true
        origin = .given
        useShift()
    }

    private func dropSwipe() {
        if swipePath != nil { question += 1 }
        swipePath = nil
    }

    // MARK: Questions to the word engine

    /// Asks off the main thread. Only the answer to the newest question counts.
    private func ask<Answer: Sendable>(
        _ ask: @escaping @Sendable (any WordBrain) -> Answer, then use: @escaping @MainActor (Answer) -> Void
    ) {
        guard let brain else { return }
        question += 1
        let mine = question
        let asked = Task.detached(priority: .userInitiated) { ask(brain) }
        work = Task { [weak self] in
            let answer = await asked.value
            if self?.question == mine { use(answer) }
        }
    }

    private var wordQuestion: WordQuestion {
        let spelled = word.lowercased().filter(\.isLetter)
        var keys = taps
        if String(keys.map(\.letter)) != spelled {
            // Not typed here, or not all of it: the middle of each key.
            keys = spelled.compactMap { letter in
                letters.first { $0.letter == letter }.map {
                    TypedKey(letter: letter, point: CGPoint(x: $0.frame.midX, y: $0.frame.midY))
                }
            }
        }
        return WordQuestion(word: word, before: before, keys: keys)
    }

    private func askAnew() {
        // An answer on its way is about the text before.
        if swipePath == nil { question += 1 }
        answer = nil
        isAsked = false
    }

    private func askForWords() {
        guard !isAsked, swipePath == nil, swiped == nil, takesWords,
              settings.predictiveText || settings.autoCorrection && !word.isEmpty, brain != nil else { return }
        isAsked = true
        let wanted = wordQuestion
        ask { wanted.answer(from: $0) } then: { [weak self] in
            self?.answer = $0
            self?.refresh()
        }
    }

    // MARK: What it shows

    private func refresh() {
        if isEdited {
            isEdited = false
            onEdit?()
        }
        guard !movesCursor else { return }
        updateShift()
        askForWords()
        updateSuggestions()
        var look = KeyLook(page: page, rows: traits.rows, shift: shownShift, enter: traits.enter, hasGlobe: hasGlobe)
        look.enter.isEnabled = canEnter
        look.swipes = settings.slideToType && page == .letters && brain != nil && swipesHere && !traits.isPrivate
        state = TypingState(
            look: look, suggestions: suggestions, isInWord: !word.isEmpty, isAtStart: text.last?.isNewline ?? true)
    }

    private var swipesHere: Bool {
        switch traits.rows {
        case .normal, .search, .social: true
        case .web, .email, .digits: false
        }
    }

    private func updateSuggestions() {
        guard settings.predictiveText, takesWords, brain != nil || isLoading else { return suggestions = [] }
        if let swiped {
            suggestedFor = (swiped.word, String(text.dropLast(swiped.word.count)))
            return suggestions = TypingRules.places(swiped: swiped.guesses)
        }
        guard let answer else { return }
        let word = word
        suggestedFor = (word, before)
        if word.isEmpty {
            suggestions = TypingRules.places(
                next: answer.next.map { cased(styled($0), shownShift) }, taken: correction?.typed)
        } else if isInsideWord {
            suggestions = TypingRules.emptyPlaces
        } else {
            // If a space should change the word, near words come first, else longer ones.
            let others = answer.replacement == nil
                ? answer.completions + answer.guesses : answer.guesses + answer.completions
            let isLoud = traits.capitals == .all && shownShift != .off
            suggestions = TypingRules.places(
                typed: word, correction: replacement(),
                others: others.map { isLoud ? TypingRules.cased(styled($0), .locked) : styled($0) })
        }
    }

    // MARK: The word engine

    /// Where the letters are, in the coordinates of the touches.
    func setKeys(_ frames: [KeyFrame]) {
        letters = frames
        // Those of the word at the cursor landed on the old places.
        taps = []
        brain?.setKeys(frames)
    }

    /// The phone's own list: names from Contacts, and the text shortcuts from its settings.
    func setPhoneWords(_ entries: [(input: String, text: String)]) {
        // A name differs in capitals at most. As a shortcut it would turn "will" into "Will".
        let isName = { (entry: (input: String, text: String)) in entry.input.lowercased() == entry.text.lowercased() }
        names = entries.filter(isName).map(\.text)
        shortcuts = [:]
        for entry in entries where !isName(entry) && !entry.input.isEmpty {
            shortcuts[entry.input.lowercased()] = entry.text
        }
        brain?.addPersonal(names)
        askAnew()
        refresh()
    }

    private func loadBrain() {
        guard brain == nil, !isLoading else { return }
        isLoading = true
        loads += 1
        let mine = loads
        let load = load
        let file = store.learnedFile
        let loaded = Task.detached(priority: .userInitiated) { () -> (any WordBrain)? in
            guard let brain = try? load() else { return nil }
            if let learned = try? Data(contentsOf: file) { brain.restore(learned: learned) }
            return brain
        }
        work = Task { [weak self] in
            let brain = await loaded.value
            guard let self, mine == loads else { return }
            isLoading = false
            self.brain = brain
            if !letters.isEmpty { brain?.setKeys(letters) }
            if !names.isEmpty { brain?.addPersonal(names) }
            askAnew()
            refresh()
        }
    }

    private func saveLearned() {
        guard hasUnsaved, let brain else { return }
        store.save(learned: brain.learned)
        hasUnsaved = false
        savedAt = now()
    }

    /// Forgets every learned word and the recent emoji. A new engine takes over, as this one can't forget them all.
    func clearLearned() {
        store.clear()
        hasUnsaved = false
        dropSwipe()
        forgetLastKey()
        kept = []
        suggestions = TypingRules.emptyPlaces
        brain = nil
        isLoading = false
        loadBrain()
        refresh()
    }
}
