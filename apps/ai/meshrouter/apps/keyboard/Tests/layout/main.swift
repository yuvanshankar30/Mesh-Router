import UIKit

// The bar, dictation, tones and settings on the keyboard's screen, at the sizes of real phones. The keys are a
// stand-in here: `Tests/keys` checks the real ones.

var failures = 0
func check(_ condition: Bool, _ name: String) {
    if condition { return }
    failures += 1
    print("FAIL: \(name)")
}

func all<View: UIView>(_ type: View.Type, in view: UIView) -> [View] {
    view.subviews.flatMap { (($0 as? View).map { [$0] } ?? []) + all(type, in: $0) }
}

func shown(_ view: UIView) -> Bool {
    !view.isHidden && view.alpha > 0 && (view.superview.map(shown) ?? true)
}

final class StandInKeys: UIView, KeyArea {
    var onEvent: ((KeyEvent) -> Void)?
    var onTouch: ((KeyKind) -> Void)?
    var onLetters: (([KeyFrame]) -> Void)?
    let globe: UIControl = UIButton()
    var looks: [KeyLook] = []
    var cancels = 0
    func show(_ look: KeyLook) { looks.append(look) }
    func cancelTouches() { cancels += 1 }
    func freeMemory() {}
}

let words = [Suggestion(text: "path", kind: .typed), Suggestion(text: "paths"), Suggestion(text: "pathway")]

func typing(
    _ suggestions: [Suggestion] = words, inWord: Bool = true, atStart: Bool = false
) -> TypingState {
    TypingState(suggestions: suggestions, isInWord: inWord, isAtStart: atStart)
}

func card(_ text: String, _ titles: [String]) -> KeyboardNotice {
    KeyboardNotice(
        text: text,
        buttons: titles.map { KeyboardButton(title: $0, action: $0 == "Discard" ? .discard : .dictate) })
}

func note(_ message: KeyboardMessage, button: String? = nil) -> KeyboardNotice {
    KeyboardNotice(
        text: message.text,
        buttons: button.map { [KeyboardButton(title: $0, action: .tryToneAgain)] } ?? [], isNote: true)
}

func state(_ phase: KeyboardState.Phase = .idle, _ change: (inout KeyboardState) -> Void = { _ in }) -> KeyboardState {
    var state = KeyboardState()
    state.phase = phase
    change(&state)
    return state
}

final class Screen {
    let keys = StandInKeys()
    let keyboard: KeyboardView
    let sizes: KeySizes
    let at: String
    var tapped: [KeyboardAction] = []
    var voice: [Bool] = []
    var picked: [Suggestion] = []
    var saved: [TypingSettings] = []
    var forgot = 0
    var warmed = 0
    var time = 100.0

    init(_ width: CGFloat, _ category: UIContentSizeCategory = .large) {
        at = "at \(Int(width)) \(category.rawValue.dropFirst(23))"
        sizes = KeySizes(width: width)
        keyboard = KeyboardView(keys: keys)
        keyboard.traitOverrides.preferredContentSizeCategory = category
        keyboard.updateTraitsIfNeeded()
        keyboard.frame = CGRect(x: 0, y: 0, width: width, height: sizes.height)
        keyboard.now = { [unowned self] in time }
        keyboard.onAction = { [unowned self] in tapped.append($0) }
        keyboard.onTouchDown = { [unowned self] in warmed += 1 }
        keyboard.onVoice = { [unowned self] in voice.append($0) }
        keyboard.onSuggestion = { [unowned self] in picked.append($0) }
        keyboard.onSettings = { [unowned self] in saved.append($0) }
        keyboard.onForgetWords = { [unowned self] in forgot += 1 }
        show()
    }

    func layout() {
        keyboard.setNeedsLayout()
        keyboard.layoutIfNeeded()
        for view in all(UIView.self, in: keyboard) { view.layoutIfNeeded() }
    }

    func show(
        _ state: KeyboardState = KeyboardState(), _ notice: KeyboardNotice? = nil, last: Bool = false,
        open: Bool = false
    ) {
        // Long enough after whatever closed before, so touches count again.
        time += 1
        keyboard.show(state, notice: notice, barOffersLast: last, isVoiceOpen: open)
        layout()
    }
    func type(_ typing: TypingState) {
        keyboard.show(typing)
        layout()
    }
    func settings(_ settings: TypingSettings = TypingSettings(), access: Bool = true, learned: Bool = true) {
        keyboard.show(settings, hasFullAccess: access, hasLearnedWords: learned)
        layout()
    }

    var buttons: [KeyButton] { all(KeyButton.self, in: keyboard).filter(shown) }
    func button(_ name: String) -> KeyButton? {
        buttons.first { $0.title == name || $0.accessibilityLabel == name }
    }
    /// What shows of a button, in the keyboard.
    func face(_ name: String) -> CGRect {
        button(name).map { $0.convert($0.faceFrame, to: keyboard) } ?? .null
    }
    func frame(_ view: UIView) -> CGRect { view.convert(view.bounds, to: keyboard) }
    func label(_ text: String) -> UILabel? {
        all(UILabel.self, in: keyboard).first { shown($0) && ($0.attributedText?.string ?? $0.text) == text }
    }
    func tap(_ name: String) {
        check(button(name) != nil, "\(name) to tap \(at)")
        button(name)?.sendActions(for: .touchUpInside)
        layout()
    }
    func press(_ name: String) {
        button(name)?.sendActions(for: .touchDown)
        layout()
    }
    func hit(_ rect: CGRect) -> UIView? { keyboard.hitTest(CGPoint(x: rect.midX, y: rect.midY), with: nil) }
    /// Whether a finger at the middle of `name` reaches it.
    func reaches(_ name: String) -> Bool {
        guard let button = button(name) else { return false }
        return hit(face(name)) === button
    }
    var keyArea: CGRect { CGRect(x: 0, y: sizes.bar, width: sizes.width, height: sizes.area) }
    var bar: CGRect { CGRect(x: 0, y: 0, width: sizes.width, height: sizes.bar) }
    var row: SettingsRow? { all(SettingsRow.self, in: keyboard).first { shown($0) } }
    func settingsRow(_ title: String) -> SettingsRow? {
        all(SettingsRow.self, in: keyboard).first { shown($0) && $0.title == title }
    }
    var scroll: UIScrollView? { all(SettingsPanel.self, in: keyboard).first?.scroll }

    /// Nothing in the bar lies over anything else, is cut at an edge or is too small to hit.
    func checkBar(_ name: String) {
        let width = sizes.width
        let bar = all(TopBar.self, in: keyboard)[0]
        let things = bar.subviews.filter { shown($0) && !($0.frame.isEmpty) && ($0 is KeyButton || $0 is UILabel) }
        let visible = things.map { view in
            (view, (view as? KeyButton).map { $0.convert($0.faceFrame, to: keyboard) } ?? frame(view))
        }
        for (view, place) in visible {
            let title = (view as? KeyButton)?.accessibilityLabel ?? (view as? UILabel)?.text ?? ""
            check(self.bar.insetBy(dx: -0.5, dy: -0.5).contains(place), "\(title) inside the bar, \(name) \(at): \(place)")
            check(place.minX >= sizes.side - 0.5 && place.maxX <= width - sizes.side + 0.5, "\(title) has its margin, \(name) \(at): \(place)")
        }
        for (index, (view, place)) in visible.enumerated() {
            for (other, next) in visible.dropFirst(index + 1) {
                let names = [view, other].map { ($0 as? KeyButton)?.accessibilityLabel ?? ($0 as? UILabel)?.text ?? "?" }
                check(!place.insetBy(dx: 0.5, dy: 0.5).intersects(next), "\(names) apart, \(name) \(at): \(place) \(next)")
            }
        }
    }
}

let phases: [KeyboardState.Phase] = [.starting, .listening, .writing(slow: false), .writing(slow: true)]
let widths: [CGFloat] = [320, 375, 402, 440, 667, 874, 956]
let categories: [UIContentSizeCategory] = [.large, .extraExtraExtraLarge, .accessibilityExtraExtraExtraLarge]

// The bar's own numbers.
do {
    let screen = Screen(402)
    screen.type(typing())
    check(screen.sizes.height == 260 && screen.keyboard.bounds.height == 260, "260 high")
    check(screen.face("Dictate") == CGRect(x: 361.5, y: 5, width: 34, height: 34), "mic face \(screen.face("Dictate"))")
    let mic = screen.button("Dictate")!
    check(screen.frame(mic).maxX == 402 && screen.frame(mic).height == 44 && screen.frame(mic).width >= 44, "44 to touch, to the edge")
    let gear = screen.button("Keyboard settings")!
    check(screen.frame(gear) == CGRect(x: 316.5, y: 0, width: 40, height: 44), "settings \(screen.frame(gear))")
    let places = ["“path”", "paths", "pathway"].map { screen.frame(screen.button($0)!) }
    check(places[0].minX == 6.5 && abs(places[2].maxX - 314.5) < 0.01, "308 for the words \(places)")
    check(places.map(\.width).allSatisfy { abs($0 - 308.0 / 3) < 0.01 }, "three equal places")
    let lines = all(TopBar.self, in: screen.keyboard)[0].subviews.filter { !($0 is KeyButton) && $0.bounds.size == CGSize(width: 1, height: 24) && shown($0) }
    check(lines.count == 2, "two lines between them: \(lines.count)")
    check(screen.keyboard.subviews.last === screen.keys && !screen.keyboard.clipsToBounds, "keys last and unclipped")
    check(screen.keys.frame == CGRect(x: 0, y: 44, width: 402, height: 216), "key area \(screen.keys.frame)")
    let sideways = Screen(874)
    check(sideways.keyboard.bounds.height == 196 && sideways.keys.frame.minY == 38, "sideways")
    check(sideways.face("Dictate").maxX == 874 - 79, "clear of the corners \(sideways.face("Dictate"))")
}

// Suggestions: quotes for the typed word, a pill for the correction, empty places keep their room.
do {
    let screen = Screen(402)
    screen.type(typing([Suggestion(text: "teh", kind: .typed), Suggestion(text: "the", kind: .correction), Suggestion(text: "")]))
    check(screen.button("“teh”") != nil && screen.button("the") != nil, "quotes")
    check(screen.button("the")!.color != .clear && screen.button("“teh”")!.color == .clear, "the correction on a pill")
    check(screen.frame(screen.button("the")!).minX > 100, "the middle place stays")
    screen.tap("the")
    screen.tap("“teh”")
    check(screen.picked.map(\.text) == ["the", "teh"] && screen.picked.map(\.kind) == [.correction, .typed], "picked \(screen.picked)")
    let right = CGRect(x: 250, y: 10, width: 10, height: 10)
    check(!(screen.hit(right) is KeyButton), "an empty place can't be tapped")
    screen.type(typing([Suggestion(text: "a very long word that never fits in its place"), Suggestion(text: "b"), Suggestion(text: "c")]))
    screen.checkBar("long word")
}

// Rule 6: between words the left place goes to a pill, the others keep their words.
do {
    let screen = Screen(402)
    screen.type(typing(atStart: true))
    check(screen.button("Tone") == nil && screen.button("“path”") != nil, "in a word only words")
    screen.type(typing(inWord: false, atStart: true))
    check(screen.button("Tone") != nil && screen.button("“path”") == nil, "tone takes the left place")
    check(screen.button("paths") != nil && screen.button("pathway") != nil, "the others stay")
    screen.type(typing(inWord: false, atStart: false))
    check(screen.button("Tone") == nil && screen.button("“path”") != nil, "not in the middle of a line")
    screen.type(typing([], inWord: true, atStart: false))
    check(screen.button("Tone") != nil, "a field without suggestions")
    screen.show(state { $0.hasTone = false })
    check(screen.button("Tone") == nil, "no tone to choose")

    screen.type(typing(inWord: false))
    let lost = card("No internet. Your recording is kept.", ["Discard", "Retry"])
    screen.show(KeyboardState(), lost)
    check(screen.button("Recording kept") != nil && screen.label(lost.text) == nil, "a kept recording is a pill")
    check(screen.reaches("Dictate"), "and the mic stays")
    screen.checkBar("kept")
    screen.tap("Recording kept")
    check(screen.voice == [true], "tap opens")
    screen.show(KeyboardState(), lost, last: true)
    check(screen.button("Recording kept") != nil && screen.button("Insert last") != nil && screen.button("pathway") != nil, "two pills")
    check(screen.frame(screen.button("Recording kept")!).maxX <= screen.frame(screen.button("Insert last")!).minX, "side by side")
    screen.checkBar("two pills")
    let shownLines = all(TopBar.self, in: screen.keyboard)[0].subviews.filter { !($0 is KeyButton) && $0.bounds.size == CGSize(width: 1, height: 24) && shown($0) }
    check(shownLines.count == 1, "one line, none between the pills: \(shownLines.count)")
    screen.show(KeyboardState(), last: true)
    screen.tap("Insert last")
    check(screen.tapped == [.insertLast], "insert last")
}

// Rules 1 to 5 and 7, at every width and text size.
for width in widths {
    for category in categories {
        let screen = Screen(width, category)
        let at = screen.at
        screen.type(typing(inWord: false, atStart: true))
        func same(_ name: String) {
            check(screen.keyboard.bounds.height == screen.sizes.height && screen.keys.frame == screen.keyArea, "height stays, \(name) \(at)")
            screen.checkBar(name)
        }

        same("start of a line")
        check(screen.button("Tone") != nil && screen.reaches("Dictate") && screen.reaches("Keyboard settings"), "rest \(at)")

        screen.type(typing())
        same("in a word")
        check(screen.button("“path”") != nil && screen.button("paths") != nil, "words \(at)")

        for phase in phases.prefix(2) {
            screen.show(state(phase), open: true)
            same("\(phase)")
            check(screen.button("Dictate") == nil && screen.button("Keyboard settings") == nil && screen.button("Show keys") == nil, "buttons away, \(phase) \(at)")
            check(screen.button("“path”") == nil && screen.button("Tone") != nil, "tone and status, \(phase) \(at)")
            let status = screen.label(state(phase).status!)
            check(status != nil && abs(screen.frame(status!).maxX - (width - screen.sizes.side)) < 0.01, "status to the edge, \(phase) \(at)")
        }
        screen.show(state(.listening) { $0.seconds = 275 }, open: true)
        same("long listening")

        screen.show(state(.writing(slow: true)), open: true)
        same("writing open")
        check(screen.reaches("Show keys") && screen.button("Dictate") == nil, "keys again while writing \(at)")
        check(!screen.button("Tone")!.isEnabled, "tone off while writing \(at)")

        screen.show(state(.writing(slow: false)))
        same("writing closed")
        check(screen.button("Writing…") != nil && screen.button("“path”") == nil, "a pill, no words \(at)")
        check(screen.button("Dictate")?.isEnabled == false, "mic off \(at)")
        check(screen.keys.alpha == 1 && screen.button("Cancel dictation") == nil, "keys back \(at)")
        screen.voice = []
        screen.tap("Writing…")
        check(screen.voice == [true], "the pill opens \(at)")

        screen.show(KeyboardState(), card("Offline.", ["Discard", "Retry"]), last: true, open: true)
        same("a card")
        check(screen.button("Dictate") == nil, "the mic is never over a card \(at)")
        check(screen.reaches("Show keys") && screen.reaches("Insert last"), "insert last beside the card \(at)")

        // Rule 5: notes, plain words and Undo.
        let undone = state { $0.canUndo = true }
        screen.type(typing())
        screen.show(undone, note(.plainWords(.cleanupLimit), button: "Try tone again"))
        same("plain note")
        check(screen.reaches("Try tone again") && screen.button("“path”") == nil, "note button \(at)")
        check(screen.button("Try tone again")!.accessibilityLabel == "Try tone again", "whole name for VoiceOver \(at)")
        if width >= 375 { check(screen.label(KeyboardMessage.plainWords(.cleanupLimit).text) != nil, "note text \(at)") }
        if width >= 375 && category == .large {
            check(screen.reaches("Undo"), "undo stays \(at) \(screen.buttons.map { "\($0.accessibilityLabel ?? "") \($0.title ?? "-") \(screen.face($0.accessibilityLabel ?? "").width)" })")
        }
        screen.show(undone, note(.plainWords(.cleanupOffline), button: "Try tone again"), last: true)
        same("plain note and insert last")
        check(screen.reaches("Insert last"), "insert last stays \(at)")

        screen.show(state { $0.canUsePlainWords = true }, note(.nothingToWrite), last: true)
        same("nothing to write")
        check(screen.reaches("Use plain words") && screen.reaches("Insert last"), "plain words \(at)")

        screen.tapped = []
        screen.show(state { $0.canUndo = true; $0.canUsePlainWords = true })
        same("undo and plain words")
        check(screen.reaches("Use plain words"), "plain words \(at)")
        screen.tap("Use plain words")
        if screen.button("Undo") != nil { screen.tap("Undo") }
        check(screen.tapped.first == .usePlainWords && (width < 375 || screen.tapped == [.usePlainWords, .undo]), "they act \(at): \(screen.tapped)")

        screen.show(undone)
        same("undo alone")
        check(screen.reaches("Undo"), "undo \(at)")
        if width >= 402 && category == .large { check(screen.button("Tone") != nil, "tone when it fits \(at)") }

        // Rule 4: titles.
        screen.show()
        screen.tap("Keyboard settings")
        same("settings open")
        check(screen.label("Keyboard settings") != nil && screen.reaches("Show keys") && screen.reaches("Dictate"), "title \(at)")
        screen.tap("Show keys")
        check(screen.button("Keyboard settings") != nil && screen.keys.alpha == 1 && screen.keys.isUserInteractionEnabled, "and back \(at)")

        // Dictation view: level 72, 12, buttons 64, in the middle. Sideways one row.
        var places: Set<String> = []
        for phase in phases {
            screen.show(state(phase), open: true)
            let cancel = screen.face("Cancel dictation")
            places.insert("\(cancel)")
            check(cancel.size == CGSize(width: 110, height: 64) && cancel.minX == screen.sizes.side, "Cancel \(at) \(cancel)")
            check(screen.keyArea.contains(cancel) && screen.reaches("Cancel dictation"), "Cancel inside \(at)")
            check(screen.keys.alpha == 0 && !screen.keys.isUserInteractionEnabled, "keys covered \(at)")
            let isWriting = phase != .starting && phase != .listening
            check((screen.button("Done") == nil) == isWriting, "Done \(at), \(phase)")
            if !isWriting {
                check(screen.button("Done")!.isEnabled == (phase == .listening), "on \(at), \(phase)")
                check(screen.face("Done").maxX == width - screen.sizes.side && screen.face("Done").minY == cancel.minY, "Done beside \(at)")
            }
        }
        check(places.count == 1, "Cancel stays put \(at): \(places)")
        screen.show(state(.listening), open: true)
        let level = screen.frame(all(LevelView.self, in: screen.keyboard)[0])
        if width > 500 {
            check(level.height == 64 && level.midY == screen.face("Done").midY, "one row sideways \(at) \(level)")
        } else {
            check(level.height == 72 && screen.face("Done").minY - level.maxY == 12, "level over the buttons \(at) \(level)")
            check(level.minY - screen.keyArea.minY - screen.sizes.top == screen.keyArea.maxY - screen.sizes.bottom - screen.face("Done").maxY, "centred \(at)")
        }

        // Every message with its buttons, as a card.
        for (message, titles) in KeyboardMessage.longest {
            if case .plainWords = message { continue }
            screen.show(KeyboardState(), card(message.text, titles), open: true)
            check(screen.button("Dictate") == nil && screen.keys.alpha == 0, "a card covers the keys \(at), \(message)")
            guard let label = screen.label(message.text), let scroll = label.superview as? UIScrollView else {
                check(false, "text shown \(at), \(message)")
                continue
            }
            let needs = label.sizeThatFits(CGSize(width: label.bounds.width, height: .infinity)).height
            check(label.bounds.height >= needs - 1, "text not cut \(at): \(label.bounds.height) of \(needs), \(message)")
            if category == .large { check(scroll.bounds.height >= label.bounds.height, "nor scrolled \(at), \(message)") }
            check(scroll.bounds.height >= min(40, label.bounds.height), "some lines show \(at), \(message): \(scroll.bounds.height)")
            check(scroll.contentSize.height >= label.bounds.height, "and the rest scrolls \(at), \(message)")
            let words = screen.frame(scroll)
            let box = screen.frame(scroll.superview!)
            check(box.height >= 124 && screen.keyArea.insetBy(dx: 0, dy: 1.9).contains(box), "card inside \(at), \(message): \(box)")
            for title in titles {
                let button = screen.face(title)
                check(button.height == 44 && !screen.button(title)!.isCramped, "\(title) fits \(at)")
                check(!button.intersects(words) && box.contains(button), "\(title) has its place \(at)")
                check(screen.reaches(title), "\(title) can be tapped \(at)")
            }
        }

        // Tones: six choices, two columns, three sideways.
        screen.time += 1
        screen.show()
        screen.type(typing(inWord: false, atStart: true))
        screen.tap("Tone")
        let choices = Tone.allCases.compactMap { screen.button($0.title) }
        check(choices.count == 6 && screen.keys.alpha == 0, "tones \(at): \(choices.count)")
        check(Set(choices.map { screen.frame($0).minX }).count == (width > 500 ? 3 : 2), "columns \(at)")
        check(choices.allSatisfy { $0.bounds.height >= 44 && !$0.isCramped && screen.keyArea.contains(screen.frame($0)) }, "choices fit \(at)")
        check(screen.label("Tone") != nil && screen.reaches("Show keys"), "title \(at)")
        screen.checkBar("tones")
        // Without a key the note takes some of their height, and none of it is cut.
        let some: [Tone] = [.formal, .clean, .exact]
        let without: [([Tone], ToneObstacle?)] = [
            ([], nil), (some, .noModel), (some, .language("Vietnamese")), (some, .stopped), (some + [.casual, .short], nil),
        ]
        for (tones, obstacle) in without {
            screen.show(state { $0.tones = tones; $0.toneObstacle = obstacle; $0.tone = tones.contains(.casual) ? .own : .casual })
            let note = screen.label(screen.keyboard.state.tonesNote ?? "")
            check(note != nil, "note for \(tones.count) tones \(at)")
            guard let note else { continue }
            let place = screen.frame(note)
            check(note.sizeThatFits(CGSize(width: place.width, height: .infinity)).height <= place.height, "note whole \(at)")
            check(note.font.pointSize >= 9.5, "and readable \(at): \(note.font.pointSize)")
            check(screen.keyArea.contains(place) && choices.allSatisfy { !screen.frame($0).intersects(place) }, "note has its place \(at): \(place)")
            check(choices.allSatisfy { $0.bounds.height >= 44 && !$0.isCramped }, "choices still fit \(at): \(choices[0].bounds.height)")
        }
        screen.show()
        screen.tap("Show keys")
        check(screen.keys.alpha == 1 && screen.button("Formal") == nil || screen.button("Tone") != nil, "back \(at)")

        // Settings: one list that scrolls inside the same height.
        screen.settings()
        screen.tap("Keyboard settings")
        let scroll = screen.scroll!
        check(screen.frame(scroll).minY == screen.sizes.bar + screen.sizes.top, "list place \(at)")
        check(screen.frame(scroll).maxY == screen.sizes.height - screen.sizes.bottom, "to the bottom \(at)")
        check(scroll.contentSize.height > scroll.bounds.height, "scrolls \(at)")
        let rows = all(SettingsRow.self, in: screen.keyboard).filter(shown)
        check(rows.map(\.title) == ["Tone", "Auto-Correction", "Predictive Text", "Slide to Type", "Auto-Capitalization", "“.” Shortcut", "Smart Punctuation", "Haptics", "Clear Words and Emoji"], "rows \(rows.map(\.title))")
        check(rows.allSatisfy { $0.bounds.height >= 44 && $0.frame.width == scroll.bounds.width }, "row sizes \(at)")
        check(zip(rows, rows.dropFirst()).allSatisfy { $0.frame.maxY == $1.frame.minY }, "one under the other \(at)")
        for row in rows {
            for label in all(UILabel.self, in: row).filter({ shown($0) && !($0.text ?? "").isEmpty }) {
                check(row.bounds.insetBy(dx: -0.5, dy: -0.5).contains(label.frame), "\(label.text!) inside its row \(at)")
                if let toggle = row.toggle { check(!label.frame.intersects(toggle.frame), "\(label.text!) beside the switch \(at)") }
            }
        }
        check(screen.label("What you type stays on this iPhone. Learned words and recent emoji are kept only in this keyboard.") != nil, "footer \(at)")
    }
}

// Held with the largest text, a button that changed its words shows the new ones.
do {
    let pill = KeyButton("Formal")
    pill.title = "Short"
    check(pill.largeContentTitle == "Short" && pill.accessibilityLabel == "Short", "new words: \(pill.largeContentTitle ?? "none")")
}

// The mic: warms and dictates as the finger lands, and closes what is open.
do {
    let screen = Screen(402)
    screen.press("Dictate")
    check(screen.warmed == 1 && screen.tapped == [.dictate], "on touch down \(screen.tapped)")
    screen.tap("Keyboard settings")
    screen.press("Dictate")
    check(screen.keyboard.panel == nil && screen.tapped == [.dictate, .dictate], "from the settings too")
}

// Settings and what they call.
do {
    let screen = Screen(402)
    screen.settings()
    screen.tap("Keyboard settings")
    func toggle(_ name: String) -> UISwitch { screen.settingsRow(name)!.toggle! }
    check(toggle("Auto-Correction").isOn && !toggle("Haptics").isOn, "as stored")
    toggle("Auto-Correction").isOn = false
    toggle("Auto-Correction").sendActions(for: .valueChanged)
    toggle("Haptics").isOn = true
    toggle("Haptics").sendActions(for: .valueChanged)
    var expected = TypingSettings()
    expected.autoCorrection = false
    check(screen.saved.first == expected, "the whole value at once")
    expected.haptics = true
    check(screen.saved.last == expected, "and it keeps the last one")

    var on = TypingSettings()
    on.haptics = true
    screen.settings(on, access: false)
    check(!toggle("Haptics").isOn && !toggle("Haptics").isEnabled && screen.label("Needs Full Access") != nil, "haptics need Full Access")
    toggle("Slide to Type").isOn = false
    toggle("Slide to Type").sendActions(for: .valueChanged)
    check(screen.saved.last?.haptics == true && screen.saved.last?.slideToType == false, "the choice stays stored")

    // Clear asks in place.
    screen.settings(learned: true)
    let row = screen.settingsRow("Clear Words and Emoji")!
    check(row.isEnabled, "can clear")
    row.sendActions(for: .touchUpInside)
    screen.layout()
    check(screen.settingsRow("Clear learned words and recent emoji?") != nil && screen.button("Cancel") != nil && screen.forgot == 0, "asks")
    let title = all(UILabel.self, in: screen.settingsRow("Clear learned words and recent emoji?")!).first { $0.text == "Clear learned words and recent emoji?" }!
    check(screen.frame(title).maxX <= screen.face("Cancel").minX && screen.face("Cancel").maxX < screen.face("Clear").minX, "beside its buttons")
    screen.scroll!.contentOffset.y = screen.scroll!.contentSize.height - screen.scroll!.bounds.height
    check(screen.reaches("Cancel") && screen.reaches("Clear"), "a finger reaches them")
    screen.tap("Cancel")
    check(screen.settingsRow("Clear Words and Emoji") != nil && screen.forgot == 0, "cancelled")
    screen.settingsRow("Clear Words and Emoji")!.sendActions(for: .touchUpInside)
    screen.layout()
    screen.tap("Clear")
    check(screen.forgot == 1 && screen.settingsRow("Words and emoji cleared") != nil && screen.button("Clear") == nil, "cleared")
    screen.settings(learned: false)
    check(screen.settingsRow("Words and emoji cleared") != nil, "still said")
    screen.settings(learned: true)
    check(screen.settingsRow("Clear Words and Emoji")?.isEnabled == true, "not once there is something again")
    screen.settings(learned: false)
    screen.tap("Show keys")
    screen.tap("Keyboard settings")
    let empty = screen.settingsRow("Clear Words and Emoji")!
    check(!empty.isEnabled && empty.isDimmed, "nothing to clear is dimmed")
    empty.sendActions(for: .touchUpInside)
    screen.layout()
    check(screen.button("Clear") == nil, "and asks nothing")

    // Tone from the settings goes back to the settings.
    screen.tapped = []
    screen.settingsRow("Tone")!.sendActions(for: .touchUpInside)
    screen.layout()
    check(screen.button("Casual") != nil && screen.keyboard.panel == .tones, "tones over the settings")
    screen.tap("Casual")
    check(screen.tapped == [.setTone(.casual)] && screen.keyboard.panel == .settings, "back to the settings")
    screen.show(state { $0.hasTone = false })
    check(screen.settingsRow("Tone") == nil && screen.settingsRow("Haptics") != nil, "no tone row without tones")
}

// Without a key: the tone button stays, and what doesn't work is dimmed and says why.
do {
    let screen = Screen(402)
    let some = state { $0.tones = [.formal, .clean, .exact]; $0.tone = .casual }
    screen.show(some)
    let pill = screen.button("Tone")
    check(pill?.title == "Clean" && pill?.accessibilityValue == "Clean, in place of Casual", "the pill says what is written: \(pill?.title ?? "none")")
    screen.tap("Tone")
    let casual = screen.button("Casual")!, own = screen.button("My own instructions")!
    check(Tone.allCases.filter { screen.button($0.title)?.isEnabled == true } == [.formal, .clean, .exact], "three to choose")
    check(casual.accessibilityValue == "Needs a Groq key or Apple Intelligence" && own.accessibilityValue == "Needs a Groq key", "why not")
    check(casual.accessibilityTraits.isSuperset(of: [.notEnabled, .selected]) && casual.symbol == "checkmark", "the saved one keeps its mark")
    check(screen.button("Clean")!.accessibilityValue == nil, "nothing to say about one that works")
    check(screen.hit(screen.face("Casual")) !== screen.keys, "a tap on it types nothing")
    screen.show(state { $0.tones = Tone.allCases; $0.tone = .casual })
    check(Tone.allCases.allSatisfy { screen.button($0.title)!.isEnabled } && casual.accessibilityValue == nil, "a key brings them back")
    check(screen.keyboard.state.tonesNote == nil && casual.bounds.height >= 56, "and the note goes")

    screen.tap("Show keys")
    screen.show(some)
    screen.tap("Keyboard settings")
    let row = screen.settingsRow("Tone")!
    check(row.value == "Clean" && row.note == "Casual needs a Groq key or Apple Intelligence", "the settings say so too: \(row.note ?? "nothing")")
    let words = screen.label(row.note!)!
    check(row.accessibilityHint == row.note && words.intrinsicContentSize.width <= words.bounds.width, "whole")
    for obstacle in [.stopped, .language("Vietnamese")] as [ToneObstacle] {
        screen.show(state { $0.tones = [.formal, .clean, .exact]; $0.toneObstacle = obstacle; $0.tone = .casual })
        let words = screen.label(row.note!)!
        check(words.intrinsicContentSize.width <= words.bounds.width, "whole: \(row.note!)")
    }
    screen.show(state { $0.tones = Tone.allCases; $0.tone = .casual })
    check(row.value == "Casual" && row.note == nil && row.bounds.height == 44, "and stop when it works")
}

// The tone pill: opens, chooses, goes back to where it was.
do {
    let screen = Screen(402)
    screen.tap("Tone")
    check(screen.button("My own instructions")?.bounds.height ?? 0 >= 56, "choice size")
    screen.tap("Casual")
    check(screen.tapped == [.setTone(.casual)] && screen.keyboard.panel == nil && screen.keys.alpha == 1, "back to the keys")
    screen.show(state(.listening), open: true)
    screen.tap("Tone")
    check(screen.button("Casual") != nil && screen.button("Done") == nil, "over dictation")
    screen.tap("Tone")
    check(screen.button("Done") != nil && screen.keyboard.panel == nil, "a second tap goes back")
    screen.tap("Tone")
    screen.tap("Casual")
    check(screen.button("Done") != nil, "chosen: back to dictation")
}

// The settings button shows `keyboard` and goes back from whatever lies over the keys.
do {
    let screen = Screen(402)
    screen.show(state(.writing(slow: false)), open: true)
    screen.tap("Show keys")
    check(screen.voice == [false], "asks to close")
    screen.show(state(.writing(slow: false)))
    check(screen.keys.alpha == 1 && screen.reaches("Writing…"), "keys and Writing…")
    // The person closed it, so the keys answer at once.
    check(screen.hit(CGRect(x: 100, y: 100, width: 2, height: 2)) === screen.keys, "at once")
}

// Touches after closing by itself.
do {
    let screen = Screen(402)
    let middle = CGRect(x: 200, y: 150, width: 2, height: 2)
    screen.show(state(.writing(slow: false)), open: true)
    check(screen.keys.cancels == 1, "covered keys forget their fingers")
    screen.show(KeyboardState())
    check(screen.hit(middle) === screen.keyboard, "the keys wait")
    check(screen.reaches("Dictate"), "the bar does not")
    screen.time += 0.35
    check(screen.hit(middle) === screen.keys, "0.3 s")

    // A panel that closes by itself: the whole keyboard waits half a second.
    screen.show(state(.listening), open: true)
    screen.tap("Tone")
    screen.show(state(.writing(slow: false)), open: true)
    check(screen.keyboard.panel == nil && !(screen.hit(screen.face("Cancel dictation")) is KeyButton), "not at once")
    screen.time += 0.55
    check(screen.reaches("Cancel dictation"), "soon after")

    screen.show(state(.listening), open: true)
    screen.tap("Tone")
    screen.show(KeyboardState(), card("Offline.", ["Discard", "Retry"]), open: true)
    check(screen.keyboard.panel == nil && !(screen.hit(screen.face("Discard")) is KeyButton), "a card closes the tones")
    screen.time += 0.55
    check(screen.reaches("Discard"), "soon after")

    // Text went in while the tones were open over dictation.
    screen.show(state(.writing(slow: false)), open: true)
    screen.show(state(.listening), open: true)
    screen.tap("Tone")
    screen.show(KeyboardState())
    check(screen.keyboard.panel == nil && screen.keys.alpha == 1, "nothing to go back to")

    // Settings stay when something else changes, and close when dictation starts.
    screen.time += 1
    screen.tap("Keyboard settings")
    screen.show(state { $0.canUndo = true })
    check(screen.keyboard.panel == .settings, "stays")
    screen.show(state(.starting), open: true)
    check(screen.keyboard.panel == nil && screen.button("Cancel dictation") != nil, "dictation closes it")

    screen.show()
    screen.tap("Keyboard settings")
    screen.keyboard.closePanels()
    screen.layout()
    check(screen.keyboard.panel == nil && screen.keys.alpha == 1, "back to the keys at each opening")
}

// The key area is told its first look, then only what changed.
do {
    let screen = Screen(402)
    screen.type(TypingState())
    check(screen.keys.looks == [KeyLook()], "told at the start")
    var numbers = typing()
    numbers.look.page = .numbers
    screen.type(numbers)
    screen.type(numbers)
    check(screen.keys.looks == [KeyLook(), numbers.look], "look \(screen.keys.looks.count)")
}

// The mic is white in both looks with a dark sign. Nothing is the system's blue or green.
for style in [UIUserInterfaceStyle.light, .dark] {
    for high in [false, true] {
        let screen = Screen(402)
        screen.keyboard.traitOverrides.userInterfaceStyle = style
        screen.keyboard.traitOverrides.accessibilityContrast = high ? .high : .normal
        screen.keyboard.updateTraitsIfNeeded()
        screen.settings()
        let at = "\(style == .dark ? "dark" : "light")\(high ? ", high contrast" : "")"
        func face(_ button: KeyButton) -> FaceView { button.subviews.compactMap { $0 as? FaceView }.first! }
        func rgb(_ color: UIColor?) -> [Int] {
            var (red, green, blue, alpha): (CGFloat, CGFloat, CGFloat, CGFloat) = (0, 0, 0, 0)
            color?.resolvedColor(with: screen.keyboard.traitCollection)
                .getRed(&red, green: &green, blue: &blue, alpha: &alpha)
            return [red, green, blue, alpha].map { Int(($0 * 255).rounded()) }
        }
        let white = [255, 255, 255, 255]
        func isWhite(_ name: String) {
            guard let button = screen.button(name) else { return check(false, "\(name) shown, \(at)") }
            face(button).layoutIfNeeded()
            check(rgb(face(button).backgroundColor) == white, "\(name) white, \(at)")
            check(face(button).layer.borderWidth == (high ? 1.5 : 0.5), "\(name) edge, \(at)")
            check(face(button).layer.shadowOpacity > 0, "\(name) shadow, \(at)")
            button.isHighlighted = true
            check(rgb(face(button).backgroundColor) == [228, 228, 231, 255] && face(button).alpha == 1, "\(name) pressed, \(at)")
            button.isHighlighted = false
            check(rgb(face(button).backgroundColor) == white, "\(name) let go, \(at)")
        }
        isWhite("Dictate")
        screen.show(.init(phase: .listening), open: true)
        isWhite("Done")
        screen.show(state(.writing(slow: false)), open: true)
        let busy = all(FaceView.self, in: screen.keyboard).first { $0.accessibilityLabel == "Writing" }!
        busy.layoutIfNeeded()
        check(rgb(busy.backgroundColor) == white && shown(busy), "writing box white, \(at)")
        screen.show()
        screen.tap("Keyboard settings")
        let toggle = screen.settingsRow("Auto-Correction")!.toggle!
        let thumb = rgb(toggle.thumbTintColor)
        check(thumb != rgb(toggle.onTintColor), "thumb shows, \(at): \(thumb)")
        var views = all(UIView.self, in: screen.keyboard)
        views.append(screen.keyboard)
        for view in views where !(view is UISwitch) && !(view.superview is UISwitch) {
            for color in [view.tintColor, view.backgroundColor, (view as? UILabel)?.textColor] {
                let parts = rgb(color)
                check(parts[2] - parts[0] < 30 && parts[1] - parts[0] < 30, "no blue or green, \(at): \(type(of: view)) \(parts)")
            }
        }
        for view in all(UISwitch.self, in: screen.keyboard) {
            let parts = rgb(view.onTintColor)
            check(parts[0] == parts[1] || abs(parts[0] - parts[1]) < 10, "switch without green, \(at): \(parts)")
        }
    }
}

// VoiceOver's two-finger tap: Done while listening, never over a card.
do {
    let screen = Screen(402)
    screen.show(KeyboardState(), card("No internet. Your recording is kept.", ["Discard", "Retry"]), open: true)
    _ = screen.keyboard.accessibilityPerformMagicTap()
    check(screen.tapped.isEmpty, "nothing over a card")
    screen.show(state(.listening), open: true)
    _ = screen.keyboard.accessibilityPerformMagicTap()
    screen.show()
    _ = screen.keyboard.accessibilityPerformMagicTap()
    check(screen.tapped == [.done, .dictate], "Done, then Dictate: \(screen.tapped)")
}

// Large text really is larger, in the same height.
do {
    let sizes = categories.map { size in
        let screen = Screen(402, size)
        screen.show(KeyboardState(), card("No internet. Your recording is kept.", ["Discard", "Retry"]), open: true)
        return screen.label("No internet. Your recording is kept.")!.font.pointSize
    }
    check(sizes[0] == 16 && sizes[1] > 21 && sizes[2] > 30, "text sizes \(sizes)")
    let screen = Screen(402, .accessibilityExtraExtraExtraLarge)
    screen.type(typing())
    check(screen.button("paths")!.bounds.height == 44, "bar height stays")
}

// The level line: the loudest value of each 80 ms, the newest at the right.
do {
    let level = LevelView()
    // Steps by hand: without a window no display link runs, and the Mac's own Reduce Motion is left out.
    level.isCalm = { false }
    level.isRunning = true
    level.hear(0.2)
    level.hear(0.7)
    level.hear(0.1)
    level.step(at: 10)
    level.step(at: 10.05)
    check(level.bars.last == 0.7 && level.bars.dropLast().allSatisfy { $0 == 0 }, "one bar")
    level.step(at: 10.09)
    check(level.bars.suffix(2) == [0.7, 0], "then the next")
    level.isRunning = false
    check(level.bars.count == 64 && level.bars.allSatisfy { $0 == 0 }, "at rest")
    level.isCalm = { true }
    level.isRunning = true
    level.hear(0.7)
    level.step(at: 20)
    level.step(at: 20.09)
    check(level.bars.suffix(2) == [0, 0.7], "Reduce Motion: not yet")
    level.step(at: 20.26)
    check(level.bars.suffix(2) == [0.7, 0], "Reduce Motion: four a second")
}

if failures > 0 {
    print("\(failures) failed")
    exit(1)
}
print("keyboard screen: all passed")
