import UIKit

/// What a tap opens over the keys, besides dictation.
enum KeyboardPanel: Equatable { case tones, settings }

/// The bar over the keys: suggestions or pills at the left, then the settings button and the mic.
final class TopBar: UIView {
    struct Content: Equatable {
        var state = KeyboardState()
        var notice: KeyboardNotice?
        var barOffersLast = false
        var typing = TypingState()
        /// Dictation or a card lies over the keys.
        var isVoiceOpen = false
        var panel: KeyboardPanel?
    }

    private(set) var content = Content()

    var onAction: ((KeyboardAction) -> Void)?
    /// The finger lands on the mic.
    var onMic: (() -> Void)?
    /// The button left of the mic: settings, or back to the keys.
    var onToggle: (() -> Void)?
    var onTone: (() -> Void)?
    /// Writing, or the card of a kept recording, is asked for.
    var onOpenVoice: (() -> Void)?
    var onSuggestion: ((Suggestion) -> Void)?

    static let micFace: CGFloat = 34
    private static let pill: CGFloat = 32
    private static let gap: CGFloat = 6

    private let tone = KeyButton(
        "Formal", symbol: "chevron.down", place: .after, gap: 4, label: "Tone", hint: "Shows six tones")
    private let status = UILabel()
    private let title = UILabel()
    private let writing = KeyButton("Writing…", hint: "Shows dictation")
    private let kept = KeyButton("Recording kept", hint: "Shows what you can do with it")
    private let last = KeyButton("Insert last")
    private let plain = KeyButton(
        "Use plain words", label: "Use plain words", hint: "Puts in your words without clean-up")
    private let undo = KeyButton("Undo", label: "Undo", hint: "Removes the text just inserted")
    private let note = UILabel()
    private let noteButton = KeyButton("")
    private let words = (0..<3).map { _ in KeyButton("", color: .clear, words: Palette.suggestion) }
    private let lines = (0..<2).map { _ in UIView() }
    private let toggle = KeyButton(symbol: "gearshape", color: .clear, label: "Keyboard settings")
    private let mic = KeyButton(
        symbol: "mic.fill", color: Palette.hero, words: Palette.onHero, label: "Dictate", hint: "Starts listening")

    private var pills: [KeyButton] { [tone, writing, kept, last, plain, undo, noteButton] }

    init() {
        super.init(frame: .zero)
        mic.raised = true
        for label in [status, title, note] {
            label.textColor = Palette.text
            label.adjustsFontSizeToFitWidth = true
            label.minimumScaleFactor = 0.7
        }
        status.textAlignment = .right
        note.numberOfLines = 2
        for line in lines { line.backgroundColor = Palette.line }
        for button in pills + words { button.side = 10 }
        toggle.side = 0
        mic.side = 0
        ([note, status, title] as [UIView] + lines + words + pills + [toggle, mic]).forEach(addSubview)
        // No fade for these.
        for view in lines as [UIView] + words { view.isHidden = true }

        on(toggle) { $0.onToggle?() }
        on(tone) { $0.onTone?() }
        on(writing) { $0.onOpenVoice?() }
        on(kept) { $0.onOpenVoice?() }
        on(last) { $0.onAction?(.insertLast) }
        on(plain) { $0.onAction?(.usePlainWords) }
        on(undo) { $0.onAction?(.undo) }
        on(noteButton) { bar in
            if let button = bar.content.notice?.buttons.last { bar.onAction?(button.action) }
        }
        for (index, button) in words.enumerated() {
            on(button) { bar in
                let suggestions = bar.content.typing.suggestions
                if index < suggestions.count, !suggestions[index].text.isEmpty { bar.onSuggestion?(suggestions[index]) }
            }
        }
        // The mic opens as the finger lands.
        mic.addAction(UIAction { [weak self] _ in self?.onMic?() }, for: .touchDown)
        scaleFonts(traitCollection)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    private func on(_ button: KeyButton, _ action: @escaping (TopBar) -> Void) {
        button.addAction(
            UIAction { [weak self] _ in
                if let self { action(self) }
            }, for: .touchUpInside)
    }

    func scaleFonts(_ traits: UITraitCollection) {
        let pill = TextScale.font(14, .medium, traits)
        for button in pills { button.setFont(pill) }
        tone.setFont(pill, symbol: TextScale.font(11, .semibold, traits))
        undo.setFont(pill, symbol: TextScale.font(14, .semibold, traits))
        for button in words { button.setFont(TextScale.font(17, .regular, traits)) }
        status.font = .monospacedDigitSystemFont(ofSize: TextScale.points(14, traits), weight: .medium)
        title.font = TextScale.font(15, .semibold, traits)
        noteFont = TextScale.points(13, traits)
        // The mic and the gear are pictures, not words.
        mic.setFont(.systemFont(ofSize: 17, weight: .medium))
        toggle.setFont(.systemFont(ofSize: 17, weight: .regular))
        setNeedsLayout()
    }
    private var noteFont: CGFloat = 13

    func show(_ new: Content, animated: Bool) {
        var same = new
        (same.state.level, same.state.seconds) = (content.state.level, content.state.seconds)
        let changed = same != content || new.state.status != content.state.status
        content = new
        if changed { arrange(animated: animated) }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        arrange(animated: false)
    }

    // MARK: Which of the seven bars

    private func arrange(animated: Bool) {
        guard bounds.width > 0 else { return }
        let state = content.state
        let notice = content.notice
        let side = KeySizes(width: bounds.width).side
        let height = bounds.height

        let face = CGRect(
            x: bounds.width - side - Self.micFace, y: (height - Self.micFace) / 2,
            width: Self.micFace, height: Self.micFace)
        let micTouch = CGRect(x: face.minX - 5, y: 0, width: bounds.width - face.minX + 5, height: height)
        mic.frame = micTouch
        mic.faceInsets = UIEdgeInsets(top: face.minY, left: 5, bottom: face.minY, right: side)
        toggle.frame = CGRect(x: micTouch.minX - 40, y: 0, width: 40, height: height)
        // What is left of the two buttons.
        let room = side...max(side, toggle.frame.minX - 2)

        let isWriting = if case .writing = state.phase { true } else { false }
        let isWorking = state.phase == .starting || state.phase == .listening || isWriting && content.isVoiceOpen
        let isCovered = content.isVoiceOpen || content.panel != nil

        var shown: [KeyButton: CGRect] = [:]
        var statusFrame: CGRect?
        var titleFrame: CGRect?
        var noteFrame: CGRect?
        var places: [(index: Int, frame: CGRect)] = []
        // Keyed by the place at the right of the line.
        var dividers: [Int: CGFloat] = [:]
        var showsToggle = true
        var showsMic = true
        var micOn = true

        if isWorking {
            var x = room.lowerBound
            if state.hasTone {
                let width = min(132, tone.naturalWidth)
                shown[tone] = CGRect(x: x, y: 0, width: width, height: height)
                x += width + Self.gap
            }
            showsMic = false
            showsToggle = isWriting
            let end = isWriting ? toggle.frame.minX - Self.gap : bounds.width - side
            statusFrame = CGRect(x: x, y: 0, width: max(0, end - x), height: height)
        } else if isWriting {
            writing.title = state.status
            shown[writing] = CGRect(
                x: room.lowerBound, y: 0, width: min(writing.naturalWidth, room.upperBound - side), height: height)
            micOn = false
        } else if content.isVoiceOpen {
            showsMic = false
            if content.barOffersLast {
                let width = min(last.naturalWidth, room.upperBound - side)
                shown[last] = CGRect(x: room.upperBound - width, y: 0, width: width, height: height)
            }
        } else if let panel = content.panel {
            title.text = panel == .tones ? "Tone" : "Keyboard settings"
            titleFrame = CGRect(
                x: room.lowerBound + 6, y: 0, width: max(0, room.upperBound - side - 6), height: height)
        } else if notice?.isNote == true || state.canUndo || state.canUsePlainWords {
            (shown, noteFrame) = afterDictation(room: room, height: height)
        } else {
            let suggestions = content.typing.suggestions
            // Where there are no suggestions, nothing competes with a pill.
            let between = !content.typing.isInWord || suggestions.isEmpty
            var buttons: [KeyButton] = []
            if between {
                if notice?.isNote == false { buttons.append(kept) }
                if content.barOffersLast { buttons.append(last) }
                if buttons.isEmpty, state.hasTone, content.typing.isAtStart || suggestions.isEmpty {
                    buttons.append(tone)
                }
            }
            let count = suggestions.isEmpty ? buttons.count : max(3, buttons.count)
            let whole = room.upperBound - room.lowerBound
            var x = room.lowerBound
            for index in 0..<count {
                if index < buttons.count {
                    let button = buttons[index]
                    let natural = button.naturalWidth + 4
                    // A pill wider than its third takes what it needs, up to half.
                    let place = suggestions.isEmpty
                        ? min(natural, whole / CGFloat(buttons.count))
                        : max(whole / 3, min(natural, whole / 2))
                    shown[button] = CGRect(x: x, y: 0, width: min(button.naturalWidth, place - 4), height: height)
                    x += place
                } else {
                    let width = (room.upperBound - x) / CGFloat(count - index)
                    // Two pills can leave no room for the last word on a narrow phone. No line between pills.
                    if width >= 40 {
                        places.append((index, CGRect(x: x, y: 0, width: width, height: height)))
                        if index > 0 { dividers[index] = x }
                    }
                    x += width
                }
            }
        }

        // Frames first, without moving what is already on screen, then the fade.
        let inset = max(0, (height - Self.pill) / 2)
        for button in pills {
            if let frame = shown[button] {
                UIView.performWithoutAnimation {
                    button.faceInsets = UIEdgeInsets(top: inset, left: 0, bottom: inset, right: 0)
                    button.frame = frame
                    button.layoutIfNeeded()
                }
            }
            button.setShown(shown[button] != nil, animated: animated)
        }
        tone.title = state.toneInUse.shortTitle
        tone.symbol = content.panel == .tones ? "chevron.up" : "chevron.down"
        tone.accessibilityValue = state.toneInUse == state.tone
            ? state.tone.title : "\(state.toneInUse.title), in place of \(state.tone.title)"
        tone.isEnabled = !isWriting

        if let statusFrame {
            status.frame = statusFrame
            if let words = state.status, words != status.text { status.text = words }
        }
        status.setShown(statusFrame != nil, animated: animated)
        if let titleFrame { title.frame = titleFrame }
        title.setShown(titleFrame != nil, animated: animated)
        if let noteFrame, let notice { fit(notice.text, into: noteFrame) }
        note.setShown(noteFrame != nil, animated: animated)

        showWords(places, inset: inset)
        let correction = content.typing.suggestions.firstIndex { $0.kind == .correction }
        for (index, line) in lines.enumerated() {
            let right = index + 1
            // The correction's pill needs no lines beside it.
            line.isHidden = dividers[right] == nil || correction == right || correction == index
            if let x = dividers[right] { line.frame = CGRect(x: x - 0.5, y: (height - 24) / 2, width: 1, height: 24) }
        }

        toggle.symbol = isCovered ? "keyboard" : "gearshape"
        toggle.accessibilityLabel = isCovered ? "Show keys" : "Keyboard settings"
        toggle.largeContentTitle = toggle.accessibilityLabel
        toggle.setShown(showsToggle, animated: animated)
        mic.setShown(showsMic, animated: animated)
        mic.isEnabled = micOn
    }

    private func showWords(_ places: [(index: Int, frame: CGRect)], inset: CGFloat) {
        let suggestions = content.typing.suggestions
        for (index, button) in words.enumerated() {
            guard let place = places.first(where: { $0.index == index }), index < suggestions.count,
                !suggestions[index].text.isEmpty
            else {
                button.isHidden = true
                continue
            }
            let suggestion = suggestions[index]
            UIView.performWithoutAnimation {
                button.title = suggestion.kind == .typed ? "“\(suggestion.text)”" : suggestion.text
                button.color = suggestion.kind == .correction ? Palette.key : .clear
                button.faceInsets = UIEdgeInsets(top: inset, left: 3, bottom: inset, right: 3)
                button.side = 6
                button.frame = place.frame
                button.isHidden = false
                button.layoutIfNeeded()
            }
        }
    }

    // MARK: After a dictation

    /// The note, its button, plain words, Insert last and Undo. What doesn't fit gets shorter names, and at
    /// last Undo goes.
    private func afterDictation(
        room: ClosedRange<CGFloat>, height: CGFloat
    ) -> (pills: [KeyButton: CGRect], note: CGRect?) {
        let state = content.state
        let notice = content.notice?.isNote == true ? content.notice : nil
        let action = notice?.buttons.last?.title
        let whole = room.upperBound - room.lowerBound
        var buttons: [KeyButton] = []
        var noteWidth: CGFloat = 0
        var needed: CGFloat = 0
        var toneWidth: CGFloat = 0

        // Level 0 is tried with the tone first.
        for (level, withTone) in [(0, true), (0, false), (1, false), (2, false), (3, false), (4, false)] {
            if withTone, !state.hasTone { continue }
            toneWidth = withTone ? min(132, tone.naturalWidth) : 0
            noteButton.title = level >= 3 && action == "Try tone again" ? "Try again" : action
            noteButton.accessibilityLabel = action
            plain.title = level >= 1 ? "Plain words" : "Use plain words"
            undo.title = level >= 2 ? nil : "Undo"
            undo.symbol = level >= 2 ? "arrow.uturn.backward" : nil
            buttons = []
            if action != nil { buttons.append(noteButton) }
            if state.canUsePlainWords { buttons.append(plain) }
            if content.barOffersLast { buttons.append(last) }
            if state.canUndo, level < 4 { buttons.append(undo) }
            // Before Undo goes, the note may be set a little smaller.
            let size = level >= 3 ? max(10, noteFont - 1) : noteFont
            noteWidth = notice.map { width(for: $0.text, size: size, upTo: whole) } ?? 0
            needed = buttons.reduce(0) { $0 + $1.naturalWidth } + noteWidth + toneWidth
            needed += CGFloat(max(0, buttons.count - 1 + (notice == nil ? 0 : 1) + (withTone ? 1 : 0))) * Self.gap
            if needed <= whole { break }
        }

        var frames: [KeyButton: CGRect] = [:]
        let widths = buttons.map(\.naturalWidth)
        let taken = widths.reduce(0, +) + CGFloat(max(0, buttons.count - 1)) * Self.gap
        let squeeze = min(1, whole / max(1, taken))
        var x = room.upperBound
        for (button, width) in zip(buttons, widths).reversed() {
            frames[button] = CGRect(x: x - width * squeeze, y: 0, width: width * squeeze, height: height)
            x -= (width + Self.gap) * squeeze
        }
        var start = room.lowerBound
        if toneWidth > 0 {
            frames[tone] = CGRect(x: start, y: 0, width: toneWidth, height: height)
            start += toneWidth + Self.gap
        }
        guard notice != nil else { return (frames, nil) }
        let end = buttons.isEmpty ? room.upperBound : x
        // Too little room to read anything: VoiceOver has said it already.
        let noteFrame = CGRect(x: start + 4, y: 0, width: end - start - 4, height: height)
        return (frames, noteFrame.width >= 56 ? noteFrame : nil)
    }

    private func fits(_ text: String, width: CGFloat, font: UIFont) -> Bool {
        let box = CGSize(width: width, height: .infinity)
        let size = (text as NSString).boundingRect(
            with: box, options: .usesLineFragmentOrigin, attributes: [.font: font], context: nil)
        return size.height <= 2 * font.lineHeight + 1
    }

    /// The narrowest place that shows `text` in two lines.
    private func width(for text: String, size: CGFloat, upTo limit: CGFloat) -> CGFloat {
        let font = UIFont.systemFont(ofSize: size)
        return stride(from: 56, through: limit, by: 2).first { fits(text, width: $0 - 4, font: font) }.map { $0 + 4 } ?? limit
    }

    private func fit(_ text: String, into frame: CGRect) {
        var size = noteFont
        while size > 10, !fits(text, width: frame.width, font: .systemFont(ofSize: size)) { size -= 0.5 }
        note.font = .systemFont(ofSize: size)
        note.text = text
        note.frame = frame
    }
}
