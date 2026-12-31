import UIKit

// Draws the whole keyboard in every state, light and dark, at 402 wide and 3x, so a picture lies one to one on
// a screenshot of Apple's. Only when KEYBOARD_PICTURES names a folder.

guard let folder = ProcessInfo.processInfo.environment["KEYBOARD_PICTURES"], !folder.isEmpty else {
    print("keyboard pictures: KEYBOARD_PICTURES not set, skipped")
    exit(0)
}
let output = URL(fileURLWithPath: folder, isDirectory: true)
try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)

func every(_ view: UIView) -> [UIView] { [view] + view.subviews.flatMap(every) }

/// What one picture shows.
struct Shot {
    var state = KeyboardState()
    var notice: KeyboardNotice?
    var barOffersLast = false
    var isVoiceOpen = false
    var typing = TypingState()
    var settings = TypingSettings()
    var width: CGFloat = 402
    /// Taps and level steps after the state is shown.
    var after: (KeyboardView) -> Void = { _ in }
}

func button(_ name: String, in view: UIView) -> KeyButton? {
    every(view).compactMap { $0 as? KeyButton }.first { $0.title == name || $0.accessibilityLabel == name }
}

func tap(_ name: String) -> (KeyboardView) -> Void {
    { keyboard in
        guard let found = button(name, in: keyboard) else { return print("FAIL: no \(name) to tap") }
        found.sendActions(for: .touchUpInside)
    }
}

var failures = 0

func draw(_ name: String, _ shot: Shot) {
    for (style, look, glass) in [
        (UIUserInterfaceStyle.light, "light", UIColor(red: 226 / 255, green: 227 / 255, blue: 232 / 255, alpha: 1)),
        (.dark, "dark", UIColor(red: 43 / 255, green: 43 / 255, blue: 45 / 255, alpha: 1)),
    ] {
        let sizes = KeySizes(width: shot.width)
        let keyboard = KeyboardView(keys: KeySurface())
        keyboard.traitOverrides.userInterfaceStyle = style
        keyboard.traitOverrides.displayScale = 3
        keyboard.traitOverrides.preferredContentSizeCategory = .large
        keyboard.updateTraitsIfNeeded()
        keyboard.frame = CGRect(x: 0, y: 0, width: shot.width, height: sizes.height)
        keyboard.layoutIfNeeded()
        keyboard.show(shot.settings, hasFullAccess: true, hasLearnedWords: true)
        keyboard.show(shot.typing)
        keyboard.show(shot.state, notice: shot.notice, barOffersLast: shot.barOffersLast, isVoiceOpen: shot.isVoiceOpen)
        keyboard.layoutIfNeeded()
        shot.after(keyboard)
        for view in every(keyboard) {
            view.traitOverrides.displayScale = 3
            view.updateTraitsIfNeeded()
        }
        keyboard.setNeedsLayout()
        keyboard.layoutIfNeeded()
        for view in every(keyboard) {
            view.layoutIfNeeded()
            view.setNeedsDisplay()
        }
        let format = UIGraphicsImageRendererFormat()
        format.scale = 3
        format.opaque = true
        let image = UIGraphicsImageRenderer(size: keyboard.bounds.size, format: format).image { context in
            glass.setFill()
            context.fill(keyboard.bounds)
            keyboard.layer.render(in: context.cgContext)
        }
        do {
            try image.pngData()!.write(to: output.appendingPathComponent("whole-\(look)-\(name).png"))
        } catch {
            failures += 1
            print("FAIL: \(name): \(error)")
        }
    }
}

let words = [Suggestion(text: "path", kind: .typed), Suggestion(text: "paths"), Suggestion(text: "pathway")]

func typing(
    _ suggestions: [Suggestion] = words, inWord: Bool = true, atStart: Bool = false,
    look: (inout KeyLook) -> Void = { _ in }
) -> TypingState {
    var state = TypingState(suggestions: suggestions, isInWord: inWord, isAtStart: atStart)
    look(&state.look)
    return state
}

func state(_ phase: KeyboardState.Phase = .idle, _ change: (inout KeyboardState) -> Void = { _ in }) -> KeyboardState {
    var state = KeyboardState()
    state.phase = phase
    change(&state)
    return state
}

func card(_ message: KeyboardMessage, _ titles: [String]) -> Shot {
    var shot = Shot()
    shot.notice = KeyboardNotice(
        text: message.text,
        buttons: titles.map { KeyboardButton(title: $0, action: $0 == "Discard" ? .discard : .dictate) })
    shot.isVoiceOpen = true
    return shot
}

func note(_ message: KeyboardMessage, _ button: String? = nil, _ change: (inout KeyboardState) -> Void) -> Shot {
    var shot = Shot()
    shot.typing = typing(inWord: false)
    shot.state = state(.idle, change)
    shot.notice = KeyboardNotice(
        text: message.text, buttons: button.map { [KeyboardButton(title: $0, action: .tryToneAgain)] } ?? [],
        isNote: true)
    return shot
}

draw("letters", Shot(typing: typing()))
draw(
    "correction",
    Shot(typing: typing([Suggestion(text: "teh", kind: .typed), Suggestion(text: "the", kind: .correction), Suggestion(text: "tech")])))
draw(
    "start",
    Shot(typing: typing(
        [Suggestion(text: "The"), Suggestion(text: "I"), Suggestion(text: "Thanks")], inWord: false, atStart: true
    ) { $0.shift = .once }))
draw("numbers", Shot(typing: typing { $0.page = .numbers }))
draw("symbols", Shot(typing: typing { $0.page = .symbols }))
draw("emoji", Shot(typing: typing([], inWord: false) { $0.page = .emoji }))
draw("web", Shot(typing: typing([], inWord: false, atStart: true) { $0.rows = .web; $0.enter = .go }))
draw("email", Shot(typing: typing([], inWord: false, atStart: true) { $0.rows = .email }))
draw("digits", Shot(typing: typing([], inWord: false, atStart: true) { $0.rows = .digits(decimal: ".") }))
draw("search", Shot(typing: typing { $0.rows = .search; $0.enter = .search }))

draw("starting", Shot(state: state(.starting), isVoiceOpen: true))
let listening = Shot(
    state: state(.listening) { $0.seconds = 7; $0.level = 0.6 }, isVoiceOpen: true,
    after: { keyboard in
        // Without a window no display link runs: a few steps by hand.
        guard let level = every(keyboard).compactMap({ $0 as? LevelView }).first else { return }
        level.isCalm = { false }
        for step in 0..<64 {
            level.hear(abs(sin(Double(step) * 0.55)) * (step % 9 == 0 ? 0.2 : 0.8))
            level.step(at: Double(step) * 0.2)
        }
        level.step(at: 64 * 0.2 + 1)
    })
draw("listening", listening)
draw("writing", Shot(state: state(.writing(slow: false)), isVoiceOpen: true))
draw("writing-closed", Shot(state: state(.writing(slow: false)), typing: typing(inWord: false)))

draw("card-full-access", card(.needsFullAccess, []))
draw("card-offline", card(.problem(.offline), ["Discard", "Retry"]))
draw("card-limit", card(.problem(.limit(seconds: 5_400)), ["Discard", "Send anyway"]))
draw("card-no-key", card(.problem(.noKey), []))
draw("card-heard-nothing", card(.problem(.heardNothing), ["Discard", "Send anyway"]))
draw("card-cut-off", card(.cutOff(seconds: 42), ["Discard", "Write it"]))
draw("card-old-system", card(.microphone(.oldSystem), ["Insert last"]))
draw("card-no-sound", card(.microphone(.noSound), ["Insert last", "Try again"]))
draw("card-lockdown", card(.microphone(.lockdownMode), ["Insert last"]))
var keptWithLast = card(.problem(.offline), ["Discard", "Retry"])
keptWithLast.barOffersLast = true
draw("card-insert-last", keptWithLast)

draw("note-plain", note(.plainWords(.cleanupLimit), "Try tone again") { $0.canUndo = true })
draw("note-nothing", note(.nothingToWrite) { $0.canUsePlainWords = true })
draw("undo", Shot(state: state { $0.canUndo = true; $0.canUsePlainWords = true }, typing: typing(inWord: false)))
draw("insert-last", Shot(barOffersLast: true, typing: typing(inWord: false)))
var kept = card(.problem(.offline), ["Discard", "Retry"])
kept.isVoiceOpen = false
kept.typing = typing(inWord: false)
draw("recording-kept", kept)
kept.barOffersLast = true
draw("recording-kept-insert-last", kept)

draw("tones", Shot(typing: typing([], inWord: false, atStart: true), after: tap("Tone")))
// Without a key: Apple Intelligence on or off, with a saved tone that doesn't work, and Groq chosen.
func tones(_ tones: [Tone], _ tone: Tone) -> KeyboardState { state { $0.tones = tones; $0.tone = tone } }
let rules: [Tone] = [.formal, .clean, .exact]
let atStart = typing([], inWord: false, atStart: true)
draw("start-no-key", Shot(state: tones(rules, .casual), typing: atStart))
draw("tones-no-key", Shot(state: tones(rules, .casual), typing: atStart, after: tap("Tone")))
draw("tones-stopped", Shot(state: state { $0.tones = rules; $0.toneObstacle = .stopped; $0.tone = .casual }, typing: atStart, after: tap("Tone")))
draw("tones-no-key-apple", Shot(state: tones(rules + [.casual, .short], .casual), typing: atStart, after: tap("Tone")))
draw("tones-groq-no-key", Shot(state: tones([], .formal), typing: atStart, after: tap("Tone")))
draw("settings-no-key", Shot(state: tones(rules, .casual), typing: typing(), after: tap("Keyboard settings")))
draw("settings", Shot(typing: typing(), after: tap("Keyboard settings")))
draw(
    "settings-end",
    Shot(typing: typing(), after: { keyboard in
        tap("Keyboard settings")(keyboard)
        keyboard.layoutIfNeeded()
        for panel in every(keyboard).compactMap({ $0 as? SettingsPanel }) {
            panel.layoutIfNeeded()
            panel.scroll.contentOffset.y = panel.scroll.contentSize.height - panel.scroll.bounds.height
        }
    }))
draw(
    "settings-clear",
    Shot(typing: typing(), after: { keyboard in
        tap("Keyboard settings")(keyboard)
        keyboard.layoutIfNeeded()
        for panel in every(keyboard).compactMap({ $0 as? SettingsPanel }) {
            every(panel).compactMap { $0 as? SettingsRow }.first { $0.title == "Clear Words and Emoji" }?
                .sendActions(for: .touchUpInside)
            panel.layoutIfNeeded()
            panel.scroll.contentOffset.y = panel.scroll.contentSize.height - panel.scroll.bounds.height
        }
    }))

draw("sideways-letters", Shot(typing: typing(), width: 874))
draw("sideways-digits", Shot(typing: typing([], inWord: false, atStart: true) { $0.rows = .digits(decimal: ".") }, width: 874))
var sidewaysListening = listening
sidewaysListening.width = 874
draw("sideways-listening", sidewaysListening)
draw("sideways-tones-no-key", Shot(state: tones(rules, .casual), typing: atStart, width: 874, after: tap("Tone")))
draw("sideways-settings", Shot(typing: typing(), width: 874, after: tap("Keyboard settings")))

if failures > 0 {
    print("\(failures) failed")
    exit(1)
}
print("keyboard pictures: drawn into \(output.path)")
