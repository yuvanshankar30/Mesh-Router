import UIKit

// Where things sit on the keyboard's screen, at the sizes of real phones, against voice-look.md.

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

final class Screen {
    let keyboard = KeyboardView()
    let at: String
    var tapped: [KeyboardAction] = []

    init(_ width: CGFloat, _ size: UIContentSizeCategory = .large, globe: Bool = false) {
        at = "at \(Int(width)) \(size.rawValue.dropFirst(23))\(globe ? " with globe" : "")"
        keyboard.traitOverrides.preferredContentSizeCategory = size
        keyboard.updateTraitsIfNeeded()
        keyboard.globe.isHidden = !globe
        keyboard.frame = CGRect(x: 0, y: 0, width: width, height: keyboard.height(for: width))
        keyboard.onAction = { [unowned self] in tapped.append($0) }
        show(KeyboardState())
    }

    func show(_ state: KeyboardState, _ notice: KeyboardNotice? = nil, last: Bool = false) {
        keyboard.show(state, notice: notice, barOffersLast: last)
        keyboard.setNeedsLayout()
        keyboard.layoutIfNeeded()
        for button in all(KeyButton.self, in: keyboard) { button.layoutIfNeeded() }
    }
    func show(_ phase: KeyboardState.Phase) {
        var state = KeyboardState()
        state.phase = phase
        show(state)
    }
    func card(_ text: String, _ titles: [String]) {
        show(KeyboardState(), KeyboardNotice(
            text: text, buttons: titles.map { KeyboardButton(title: $0, action: $0 == "Discard" ? .discard : .dictate) }))
    }
    var buttons: [KeyButton] { all(KeyButton.self, in: keyboard).filter(shown) }
    func button(_ name: String) -> KeyButton? {
        buttons.first { $0.title == name || $0.accessibilityLabel == name }
    }
    /// What shows of a button, in the keyboard.
    func face(_ name: String) -> CGRect {
        button(name).map { $0.convert($0.faceFrame, to: keyboard) } ?? .null
    }
    func label(_ text: String) -> UILabel? {
        all(UILabel.self, in: keyboard).first { shown($0) && ($0.attributedText?.string ?? $0.text) == text }
    }
    func tap(_ name: String) { button(name)?.sendActions(for: .touchUpInside) }
    /// What a finger at the middle of `rect` would touch.
    func hit(_ rect: CGRect) -> UIView? { keyboard.hitTest(CGPoint(x: rect.midX, y: rect.midY), with: nil) }
}

let phases: [KeyboardState.Phase] = [.starting, .listening, .writing(slow: false), .writing(slow: true)]

// The look's own numbers.
do {
    let screen = Screen(393)
    check(screen.keyboard.bounds.height == 248, "248 high")
    check(screen.face("Dictate") == CGRect(x: 8, y: 90, width: 377, height: 64), "Dictate \(screen.face("Dictate"))")
    check(screen.face("Tone").height == 36 && screen.button("Tone")!.bounds.height == 44, "a 36 pill, 44 to touch")
    check(screen.face("Space").width == 99 && screen.face("Space").height == 48, "space \(screen.face("Space"))")
    check(screen.face("Delete").width == 52 && screen.face("Return").width == 64, "delete and return")
    screen.show(.listening)
    check(screen.face("Cancel dictation") == CGRect(x: 8, y: 120, width: 110, height: 64), "Cancel")
    check(screen.face("Done") == CGRect(x: 124, y: 120, width: 261, height: 64), "Done \(screen.face("Done"))")
    let sideways = Screen(852)
    check(sideways.keyboard.bounds.height == 176, "176 high sideways")
    check(sideways.face("Dictate").width == 640 && sideways.face("Dictate").midX == 426, "640 in the middle")
}

for width in [320.0, 375, 393, 440, 667, 956] {
    for size in [UIContentSizeCategory.large, .extraExtraExtraLarge, .accessibilityExtraExtraExtraLarge] {
        for globe in [false, true] {
            let screen = Screen(width, size, globe: globe)
            let at = screen.at
            let height = screen.keyboard.bounds.height
            let sideways = width > 500
            check(height <= (sideways ? 236 : 400), "not too high \(at): \(height)")
            if size == .large, width > 320 { check(height == (sideways ? 176 : 248), "height \(at): \(height)") }

            // Keys.
            let names = ["Next keyboard", "Comma", "Full stop", "Question mark", "Space", "Delete", "Return"]
            let row = names.compactMap { screen.button($0) }
            check(row.count == names.count - (globe ? 0 : 1) - (globe && width == 320 ? 1 : 0), "keys \(at): \(row.count)")
            check(screen.face("Space").width >= 63.5, "space \(at): \(screen.face("Space").width)")
            check(row.allSatisfy { !$0.isCramped && $0.faceFrame.width >= 44 && $0.faceFrame.height >= 44 }, "keys fit \(at)")
            check(row.last!.frame.maxX == width && row.first!.frame.minX == 0, "touches count to the edges \(at)")
            check(zip(row, row.dropFirst()).allSatisfy { abs($0.frame.maxX - $1.frame.minX) < 0.01 }, "and between keys \(at)")
            let keys = screen.face("Space")
            check(screen.button("Tone")!.frame.width <= 132, "tone button \(at)")

            // Nothing jumps.
            let tone = screen.face("Tone")
            var places: Set<String> = []
            for phase in phases {
                screen.show(phase)
                places.insert("\(screen.face("Cancel dictation"))")
                check(screen.face("Tone") == tone && screen.face("Space") == keys, "nothing jumps \(at), \(phase)")
                check(screen.button("Dictate") == nil, "no Dictate \(at), \(phase)")
                let isWriting = phase != .starting && phase != .listening
                check((screen.button("Done") == nil) == isWriting, "Done \(at), \(phase)")
                if !isWriting { check(screen.button("Done")!.isEnabled == (phase == .listening), "on \(at), \(phase)") }
                check(screen.button("Tone")!.isEnabled != isWriting, "tone off while writing \(at)")
                var state = KeyboardState()
                state.phase = phase
                check(screen.label(state.status!) != nil, "status \(at), \(phase)")
            }
            check(places.count == 1, "Cancel stays put \(at): \(places)")

            // Every message, with its buttons, in the place of Dictate.
            for (message, titles) in KeyboardMessage.longest {
                if case .plainWords = message { continue }
                screen.card(message.text, titles)
                check(screen.button("Dictate") == nil, "a card hides Dictate \(at), \(message)")
                guard let label = screen.label(message.text), let scroll = label.superview as? UIScrollView else {
                    check(false, "text shown \(at), \(message)")
                    continue
                }
                let needs = label.sizeThatFits(CGSize(width: label.bounds.width, height: .infinity)).height
                check(label.bounds.height >= needs - 1, "text not cut \(at): \(label.bounds.height) of \(needs), \(message)")
                if size == .large {
                    check(scroll.bounds.height >= label.bounds.height, "nor scrolled \(at), \(message)")
                }
                check(scroll.bounds.height >= 40, "some lines show \(at), \(message): \(scroll.bounds.height)")
                let text = scroll.convert(scroll.bounds, to: screen.keyboard)
                for title in titles {
                    let button = screen.face(title)
                    check(button.height == 44 && !screen.button(title)!.isCramped, "\(title) fits \(at)")
                    check(!button.intersects(text) && button.maxY <= keys.minY, "\(title) has its place \(at)")
                    check(screen.hit(button) === screen.button(title), "\(title) can be tapped \(at)")
                }
                check(screen.face("Tone") == tone && screen.face("Space") == keys, "a card moves nothing \(at)")
            }

            // Notes stay beside Dictate.
            for (text, title) in [
                (KeyboardMessage.plainWords(.cleanupLimit).text, "Try tone again"), (KeyboardNotice.waiting, "Insert last"),
            ] {
                screen.show(KeyboardState(), KeyboardNotice(
                    text: text, buttons: [KeyboardButton(title: title, action: .insertLast)], isNote: true))
                let label = screen.label(text)!
                let needs = label.sizeThatFits(CGSize(width: label.bounds.width, height: .infinity)).height
                check(label.bounds.height >= needs - 1, "note fits \(at): \(label.bounds.height) of \(needs)")
                check(!screen.button(title)!.isCramped, "\(title) fits \(at)")
                check(screen.hit(screen.face("Dictate")) === screen.button("Dictate"), "Dictate stays \(at)")
                let scroll = label.superview!
                if size != .accessibilityExtraExtraExtraLarge {
                    check(scroll.bounds.height >= label.bounds.height, "note without scrolling \(at)")
                }
                let place = scroll.convert(scroll.bounds, to: screen.keyboard)
                check(!screen.face("Dictate").intersects(place) && place.maxY <= keys.minY, "note has its place \(at)")
            }

            // The fullest bar.
            var state = KeyboardState()
            state.tone = .exact
            state.canUndo = true
            state.canUsePlainWords = true
            screen.show(state)
            let bar = ["Tone", "Use plain words", "Undo"].map(screen.face)
            check(bar[0].maxX < bar[1].minX && bar[1].maxX < bar[2].minX, "bar \(at): \(bar)")

            // Undo beside a text that waits.
            state.canUsePlainWords = false
            screen.show(state, last: true)
            // On the narrowest phone with larger text "Insert last" may be shortened, but never too small to hit.
            let pills = ["Insert last", "Undo"].map { screen.button($0)! }
            check(pills.allSatisfy { !$0.isCramped } || (width == 320 && size != .large), "pills fit \(at)")
            check(pills.allSatisfy { $0.bounds.width >= 60 }, "and can be hit \(at): \(pills.map(\.bounds.width))")
            check(screen.face("Tone").maxX < screen.face("Insert last").minX, "and beside the tone \(at)")

            // The tone panel.
            screen.show(KeyboardState())
            screen.tap("Tone")
            screen.show(KeyboardState())
            let choices = Tone.allCases.compactMap { screen.button($0.title) }
            check(choices.count >= 6 && screen.button("Dictate") == nil && screen.button("Space") == nil, "panel \(at)")
            check(choices.allSatisfy { $0.bounds.height >= 44 && !$0.isCramped }, "choices fit \(at)")
        }
    }
}

// The voice buttons are white in both looks, with dark words. Nothing is the system's blue.
for style in [UIUserInterfaceStyle.light, .dark] {
    for high in [false, true] {
        let screen = Screen(393)
        screen.keyboard.traitOverrides.userInterfaceStyle = style
        screen.keyboard.traitOverrides.accessibilityContrast = high ? .high : .normal
        screen.keyboard.updateTraitsIfNeeded()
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
            let label = all(UILabel.self, in: button)[0]
            check(rgb(label.textColor) == [28, 28, 28, 255], "\(name) words, \(at)")
            button.isHighlighted = true
            check(rgb(face(button).backgroundColor) == [228, 228, 231, 255] && face(button).alpha == 1, "\(name) pressed, \(at)")
            button.isHighlighted = false
            check(rgb(face(button).backgroundColor) == white, "\(name) let go, \(at)")
        }
        isWhite("Dictate")
        screen.show(.listening)
        isWhite("Done")
        let cancel = face(screen.button("Cancel dictation")!)
        cancel.layoutIfNeeded()
        check(rgb(cancel.backgroundColor) != white && cancel.layer.borderWidth == (high ? 1.5 : 0), "Cancel grey, \(at)")
        screen.show(.writing(slow: false))
        let busy = all(FaceView.self, in: screen.keyboard).first { $0.accessibilityLabel == "Writing" }!
        busy.layoutIfNeeded()
        check(rgb(busy.backgroundColor) == white && busy.layer.shadowOpacity > 0, "writing box white, \(at)")
        for view in all(UIView.self, in: screen.keyboard) {
            let tint = rgb(view.tintColor)
            check(tint[2] - tint[0] < 30, "no blue, \(at): \(type(of: view)) \(tint)")
        }
    }
}

// Nothing to write: a note without a button, and Dictate stays.
for width in [320.0, 393, 667] {
    for size in [UIContentSizeCategory.large, .extraExtraExtraLarge, .accessibilityExtraExtraExtraLarge] {
        let screen = Screen(width, size)
        let text = KeyboardMessage.nothingToWrite.text
        var state = KeyboardState()
        state.canUsePlainWords = true
        for last in [false, true] {
            state.canInsertLast = last
            screen.show(state, KeyboardNotice(text: text, buttons: [], isNote: true), last: last)
            guard let label = screen.label(text) else {
                check(false, "note shown \(screen.at)")
                continue
            }
            let needs = label.sizeThatFits(CGSize(width: label.bounds.width, height: .infinity)).height
            check(label.bounds.height >= needs - 1, "note fits \(screen.at): \(label.bounds.height) of \(needs)")
            check(screen.hit(screen.face("Dictate")) === screen.button("Dictate"), "Dictate stays \(screen.at)")
            check(screen.buttons.allSatisfy { !($0.title ?? "").isEmpty || $0.accessibilityLabel != nil }, "no blank button \(screen.at)")
            let pills = (last ? ["Use plain words", "Insert last"] : ["Use plain words"]).map {
                screen.button($0) ?? screen.button("Plain words")
            }
            if !last, size == .large { check(screen.button("Use plain words") != nil, "alone it has its whole name \(screen.at)") }
            check(pills.allSatisfy { $0 != nil && $0!.bounds.width >= 60 }, "pills can be hit \(screen.at), \(last)")
            check(screen.face("Tone").maxX < screen.face(last ? "Insert last" : "Use plain words").minX, "beside the tone \(screen.at), \(last)")
        }
    }
}

// Without a tone to choose, nothing else moves and the status has more room.
for width in [320.0, 393, 667] {
    let screen = Screen(width)
    let places = ["Space", "Dictate"].map(screen.face)
    screen.tap("Tone")
    var state = KeyboardState()
    state.hasTone = false
    screen.show(state)
    check(screen.button("Tone") == nil && !screen.keyboard.isPanelOpen, "no tone at \(width)")
    check(["Space", "Dictate"].map(screen.face) == places, "nothing moves at \(width)")
    state.phase = .writing(slow: false)
    state.isPreparing = true
    screen.show(state)
    check(screen.label("Getting ready…") != nil, "getting ready at \(width)")
}

// Large text really is larger, so the checks above mean something.
do {
    let sizes = [UIContentSizeCategory.large, .extraExtraExtraLarge, .accessibilityExtraExtraExtraLarge].map { size in
        let screen = Screen(393, size)
        screen.card("No internet. Your recording is kept.", ["Discard", "Retry"])
        return screen.label("No internet. Your recording is kept.")!.font.pointSize
    }
    check(sizes[0] == 16 && sizes[1] > 21 && sizes[2] > 30, "text sizes \(sizes)")
    check(Screen(393, .accessibilityExtraExtraExtraLarge).keyboard.bounds.height > 300, "and the keyboard grows")
}

// The panel chooses and closes; writing closes it.
do {
    let screen = Screen(393)
    screen.tap("Tone")
    check(screen.button("My own instructions")?.bounds.size == CGSize(width: 185.5, height: 56), "choice size")
    check(screen.button("Formal") != nil && screen.tapped.isEmpty, "open")
    screen.tap("Casual")
    check(screen.tapped == [.setTone(.casual)] && !screen.keyboard.isPanelOpen, "chosen and closed")
    screen.tap("Tone")
    screen.show(.writing(slow: false))
    check(!screen.keyboard.isPanelOpen && screen.button("Cancel dictation") != nil, "writing closes it")
}

// Closed by itself under a finger on its way to a tone: that tap must not delete the recording.
for closes in ["writing", "a card"] {
    let screen = Screen(393)
    var time = 100.0
    screen.keyboard.now = { time }
    screen.show(.listening)
    screen.tap("Tone")
    if closes == "writing" { screen.show(.writing(slow: false)) } else { screen.card("Offline.", ["Discard", "Retry"]) }
    let name = closes == "writing" ? "Cancel dictation" : "Discard"
    check(screen.button(name) != nil && !(screen.hit(screen.face(name)) is KeyButton), "\(name) not at once")
    time += 0.6
    check(screen.hit(screen.face(name)) === screen.button(name), "\(name) soon after")
}

// VoiceOver's two-finger tap never starts over a kept recording.
do {
    let screen = Screen(393)
    screen.card("No internet. Your recording is kept.", ["Discard", "Retry"])
    _ = screen.keyboard.accessibilityPerformMagicTap()
    check(screen.tapped.isEmpty, "nothing over a card")
    screen.show(.listening)
    _ = screen.keyboard.accessibilityPerformMagicTap()
    screen.show(KeyboardState())
    _ = screen.keyboard.accessibilityPerformMagicTap()
    check(screen.tapped == [.done, .dictate], "Done, then Dictate: \(screen.tapped)")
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
