import UIKit

/// Shows a `KeyboardState`, with the sizes of voice-look.md. No letters: the globe goes back to
/// Apple's keyboard. From above: the bar (tone, status, Undo), the zone (Dictate, or listening, or a card), the keys.
final class KeyboardView: UIView {
    var onAction: ((KeyboardAction) -> Void)?
    var onTouchDown: (() -> Void)?
    var onText: ((String) -> Void)?
    var onDelete: ((_ held: Bool) -> Void)?
    /// The text size changed, so `height(for:)` did too.
    var onResize: (() -> Void)?

    let globe = KeyButton(symbol: "globe", label: "Next keyboard")
    /// What the person sees now.
    private(set) var state = KeyboardState()
    private(set) var isPanelOpen = false
    /// When the panel closed by itself, and for how long touches then do nothing: a finger on its way to a tone
    /// would hit Cancel or Discard, which delete the recording.
    private var panelLeftAt = -CFTimeInterval.infinity
    private static let panelGrace = 0.5
    var now: () -> CFTimeInterval = CACurrentMediaTime
    private var notice: KeyboardNotice?
    private var barOffersLast = false

    private let tone = KeyButton(
        "Formal", symbol: "chevron.down", place: .after, gap: 4, label: "Tone", hint: "Shows six tones")
    private let status = UILabel()
    private let last = KeyButton("Insert last")
    private let plain = KeyButton(
        "Use plain words", label: "Use plain words", hint: "Puts in your words without clean-up")
    private let undo = KeyButton("Undo", hint: "Removes the text just inserted")

    private let idle = UIView()
    private let dictate = KeyButton(
        "Dictate", symbol: "mic.fill", color: Palette.hero, words: Palette.onHero, hint: "Starts listening")
    private let note = UIView()
    private let noteScroll = UIScrollView()
    private let noteText = UILabel()
    private let noteButton = KeyButton("", color: .clear, words: Palette.accentText)

    private let work = UIView()
    private let level = LevelView()
    private let cancel = KeyButton("Cancel", color: Palette.quiet, label: "Cancel dictation")
    private let done = KeyButton(
        "Done", symbol: "checkmark", color: Palette.hero, words: Palette.onHero,
        hint: "Stops listening and writes it down")
    private let busy = FaceView()
    private let spinner = UIActivityIndicatorView(style: .medium)

    private let card = UIView()
    private let cardScroll = UIScrollView()
    private let cardText = UILabel()
    private let grey = KeyButton("", color: Palette.inner)
    private let main = KeyButton("", color: Palette.accent, words: Palette.onAccent)

    private let panel = UIView()
    private let choices = Tone.allCases.map { _ in KeyButton("", place: .farRight) }

    private let keys = UIView()
    private let comma = KeyButton(",", label: "Comma")
    private let period = KeyButton(".", label: "Full stop")
    private let question = KeyButton("?", label: "Question mark")
    private let space = KeyButton("space", label: "Space")
    private let delete = KeyButton(symbol: "delete.left", label: "Delete")
    private let enter = KeyButton(symbol: "return", label: "Return")

    init() {
        super.init(frame: .zero)
        // Nothing here may fall back to the system's blue.
        tintColor = Palette.text
        dictate.raised = true
        done.raised = true
        busy.raised = true
        cancel.outlined = true
        status.textColor = Palette.text
        status.textAlignment = .right
        status.adjustsFontSizeToFitWidth = true
        status.minimumScaleFactor = 0.7
        for label in [noteText, cardText] {
            label.textColor = Palette.text
            label.numberOfLines = 0
        }
        for (box, corner) in [(note, 16.0), (card, 24), (busy, 32)] {
            box.backgroundColor = box === busy ? Palette.hero : Palette.card
            box.layer.cornerRadius = corner
            box.layer.cornerCurve = .continuous
        }
        noteButton.side = 14
        for button in [grey, main] { button.side = 16 }
        for button in [tone, last, plain, undo] {
            button.faceInsets = UIEdgeInsets(top: 4, left: 0, bottom: 4, right: 0)
        }
        for (choice, name) in zip(choices, Tone.allCases) {
            choice.title = name.title
            choice.corner = 16
            choice.traits = [.button]
        }
        busy.isAccessibilityElement = true
        busy.accessibilityLabel = "Writing"
        busy.accessibilityValue = "busy"
        spinner.color = Palette.onHero
        spinner.isAccessibilityElement = false

        cardScroll.addSubview(cardText)
        add([dictate, note], to: idle)
        noteScroll.addSubview(noteText)
        add([noteScroll, noteButton], to: note)
        add([level, cancel, done, busy], to: work)
        add([spinner], to: busy)
        add([cardScroll, grey, main], to: card)
        add(choices, to: panel)
        let row = [globe, comma, period, question, space, delete, enter]
        for key in row {
            key.corner = 12
            key.side = 4
            key.traits = .keyboardKey
        }
        add(row, to: keys)
        add([tone, status, last, plain, undo, idle, work, card, panel, keys], to: self)
        // Holding Delete repeats, so it can't also show its large picture.
        delete.showsLargeContentViewer = false
        addInteraction(UILargeContentViewerInteraction())

        connect()
        scaleFonts()
        registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) { (view: Self, _) in
            view.scaleFonts()
            view.onResize?()
        }
        update(animated: false)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    private func add(_ views: [UIView], to parent: UIView) { views.forEach(parent.addSubview) }

    // MARK: Taps

    private func connect() {
        on(plain) { $0.onAction?(.usePlainWords) }
        on(undo) { $0.onAction?(.undo) }
        on(last) { $0.onAction?(.insertLast) }
        on(cancel) { $0.onAction?(.cancel) }
        on(done) { $0.onAction?(.done) }
        on(noteButton) { $0.press($0.notice?.buttons.last) }
        on(main) { $0.press($0.notice?.buttons.last) }
        on(grey) { $0.press($0.notice?.buttons.first) }
        on(tone) { $0.openPanel(!$0.isPanelOpen) }
        for (choice, tone) in zip(choices, Tone.allCases) {
            on(choice) {
                $0.onAction?(.setTone(tone))
                $0.openPanel(false)
            }
        }
        // The mic opens as the finger lands.
        dictate.addAction(UIAction { [weak self] _ in self?.startDictating() }, for: .touchDown)
        for (key, text) in [(comma, ","), (period, "."), (question, "?"), (space, " "), (enter, "\n")] {
            on(key) { $0.onText?(text) }
        }
        delete.addAction(UIAction { [weak self] _ in self?.onDelete?(true) }, for: .touchDown)
        delete.addAction(
            UIAction { [weak self] _ in self?.onDelete?(false) },
            for: [.touchUpInside, .touchUpOutside, .touchCancel])
    }

    private func on(_ button: KeyButton, _ action: @escaping (KeyboardView) -> Void) {
        button.addAction(
            UIAction { [weak self] _ in
                if let self { action(self) }
            }, for: .touchUpInside)
    }

    private func press(_ button: KeyboardButton?) {
        if let button { onAction?(button.action) }
    }

    private func startDictating() {
        onTouchDown?()
        onAction?(.dictate)
    }

    private func openPanel(_ open: Bool) {
        guard open != isPanelOpen else { return }
        isPanelOpen = open
        update(animated: true)
        UIAccessibility.post(notification: .layoutChanged, argument: open ? choices[0] : tone)
    }

    /// Two fingers, twice: Dictate where it is offered, Done while listening.
    override func accessibilityPerformMagicTap() -> Bool {
        if state.phase == .listening { onAction?(.done) } else if offersDictate { startDictating() }
        return true
    }

    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        let hit = super.hitTest(point, with: event)
        return hit != nil && now() - panelLeftAt < Self.panelGrace ? self : hit
    }

    // MARK: Showing

    /// Never beside a card: one tap would delete the recording the card calls kept.
    private var offersDictate: Bool { state.phase == .idle && notice?.isNote != false && !isPanelOpen }

    func show(_ new: KeyboardState, notice newNotice: KeyboardNotice?, barOffersLast newLast: Bool = false) {
        let old = state
        let oldNotice = notice
        state = new
        notice = newNotice
        if let words = new.status, words != status.text { status.text = words }
        if new.phase == .listening { level.hear(new.level) }
        var same = new
        (same.level, same.seconds) = (old.level, old.seconds)
        guard same != old || newNotice != oldNotice || newLast != barOffersLast else { return }
        barOffersLast = newLast
        var closesPanel = newNotice != oldNotice
        if case .writing = new.phase { closesPanel = true }
        if !new.hasTone { closesPanel = true }
        if closesPanel, isPanelOpen {
            isPanelOpen = false
            panelLeftAt = now()
        }
        update(animated: window != nil)
        // Speech would be recorded, so a tap tells a VoiceOver user that the mic is on.
        if new.phase == .listening, old.phase != .listening, UIAccessibility.isVoiceOverRunning {
            UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        }
    }

    private func update(animated: Bool) {
        let isIdle = state.phase == .idle
        let listening = state.phase == .listening
        let writing = !isIdle && !listening && state.phase != .starting

        tone.isHidden = !state.hasTone
        tone.title = state.tone.shortTitle
        tone.symbol = isPanelOpen ? "chevron.up" : "chevron.down"
        tone.accessibilityValue = state.tone.title
        tone.isEnabled = !writing
        for (choice, name) in zip(choices, Tone.allCases) {
            choice.symbol = name == state.tone ? "checkmark" : nil
            choice.traits = name == state.tone ? [.button, .selected] : .button
        }
        // What fades out keeps its words meanwhile.
        if !isIdle {
            cancel.accessibilityHint = writing ? "Nothing is inserted" : "Deletes the recording"
            done.isEnabled = listening
        }
        if writing { spinner.startAnimating() } else { spinner.stopAnimating() }
        level.isRunning = listening
        if let notice, notice.isNote {
            noteText.attributedText = words(notice.text, Self.noteSize)
            noteScroll.contentOffset = .zero
            noteButton.title = notice.buttons.last?.title
            noteButton.isHidden = notice.buttons.isEmpty
        } else if let notice {
            cardText.attributedText = words(notice.text, Self.cardSize)
            cardScroll.contentOffset = .zero
            grey.title = notice.buttons.first?.title
            grey.accessibilityHint = notice.buttons.first?.action == .discard ? "Deletes the recording" : nil
            main.title = notice.buttons.last?.title
            grey.isHidden = notice.buttons.count < 2
            main.isHidden = notice.buttons.isEmpty
        }

        let slides = animated && offersDictate && idle.alpha > 0 && !UIAccessibility.isReduceMotionEnabled
        let place = dictate.frame
        setNeedsLayout()
        layoutIfNeeded()
        if slides, place != dictate.frame {
            let end = dictate.frame
            dictate.frame = place
            UIView.animate(withDuration: 0.2, delay: 0, options: [.curveEaseOut, .allowUserInteraction]) {
                self.dictate.frame = end
            }
        }

        let showsCard = isIdle && notice?.isNote == false
        fade(status, in: !isIdle, animated)
        fade(plain, in: isIdle && state.canUsePlainWords, animated)
        fade(undo, in: isIdle && state.canUndo, animated)
        fade(last, in: isIdle && barOffersLast, animated)
        fade(idle, in: offersDictate, animated)
        fade(note, in: notice?.isNote == true, animated)
        fade(work, in: !isIdle && !isPanelOpen, animated)
        fade(done, in: !writing, animated && !isIdle)
        fade(busy, in: writing, animated && !isIdle)
        fade(card, in: showsCard && !isPanelOpen, animated)
        fade(panel, in: isPanelOpen, animated)
        fade(keys, in: !isPanelOpen, animated)
    }

    /// Off to touches at once, so a second tap never lands on what is leaving.
    private func fade(_ view: UIView, in shows: Bool, _ animated: Bool) {
        view.isUserInteractionEnabled = shows
        let alpha: CGFloat = shows ? 1 : 0
        guard view.alpha != alpha else { return }
        guard animated else { return view.alpha = alpha }
        let time = shows && !UIAccessibility.isReduceMotionEnabled ? 0.2 : 0.15
        UIView.animate(
            withDuration: time, delay: 0, options: [.curveEaseOut, .allowUserInteraction, .beginFromCurrentState]
        ) { view.alpha = alpha }
    }

    // MARK: Text sizes

    private struct Size {
        var points: CGFloat, line: CGFloat, weight: UIFont.Weight, limit: UIContentSizeCategory
    }
    private static let bigSize = Size(points: 20, line: 25, weight: .semibold, limit: .extraExtraExtraLarge)
    private static let buttonSize = Size(points: 16, line: 23, weight: .medium, limit: .extraExtraExtraLarge)
    private static let barSize = Size(points: 14, line: 19, weight: .medium, limit: .extraExtraExtraLarge)
    private static let noteSize = Size(points: 14, line: 19, weight: .regular, limit: .accessibilityLarge)
    private static let cardSize = Size(points: 16, line: 22, weight: .regular, limit: .accessibilityLarge)

    private func scaled(_ value: CGFloat, _ limit: UIContentSizeCategory) -> CGFloat {
        let wanted = traitCollection.preferredContentSizeCategory
        let category = wanted == .unspecified ? .large : min(wanted, limit)
        return value * (Self.bodySizes[category] ?? 17) / 17
    }

    /// Apple's body text at each setting. `UIFontMetrics` does the same on a phone but nothing on a Mac,
    /// where the layout is tested.
    private static let bodySizes: [UIContentSizeCategory: CGFloat] = [
        .extraSmall: 14, .small: 15, .medium: 16, .large: 17, .extraLarge: 19, .extraExtraLarge: 21,
        .extraExtraExtraLarge: 23, .accessibilityMedium: 28, .accessibilityLarge: 33,
    ]

    private func font(_ size: Size, points: CGFloat? = nil, weight: UIFont.Weight? = nil) -> UIFont {
        .systemFont(ofSize: scaled(points ?? size.points, size.limit), weight: weight ?? size.weight)
    }

    private func scaleFonts() {
        dictate.setFont(font(Self.bigSize), symbol: font(Self.bigSize, points: 24))
        done.setFont(font(Self.bigSize), symbol: font(Self.bigSize, points: 22))
        for button in [cancel, noteButton, grey, main] { button.setFont(font(Self.buttonSize)) }
        for choice in choices { choice.setFont(font(Self.buttonSize), symbol: font(Self.buttonSize, weight: .semibold), lines: 2) }
        for button in [last, plain, undo] { button.setFont(font(Self.barSize)) }
        tone.setFont(font(Self.barSize), symbol: font(Self.barSize, points: 11, weight: .semibold))
        status.font = .monospacedDigitSystemFont(ofSize: scaled(14, Self.barSize.limit), weight: .medium)
        for key in [globe, comma, period, question, delete, enter] {
            key.setFont(font(Self.buttonSize, points: 20, weight: .regular))
        }
        space.setFont(font(Self.buttonSize, weight: .regular))
        if let notice, notice.isNote { noteText.attributedText = words(notice.text, Self.noteSize) }
        if let notice, !notice.isNote { cardText.attributedText = words(notice.text, Self.cardSize) }
        measured = nil
        setNeedsLayout()
    }

    private func words(_ text: String, _ size: Size) -> NSAttributedString {
        let font = font(size)
        let line = scaled(size.line, size.limit)
        let style = NSMutableParagraphStyle()
        style.minimumLineHeight = line
        style.maximumLineHeight = line
        return NSAttributedString(
            string: text,
            attributes: [.font: font, .paragraphStyle: style, .baselineOffset: (line - font.lineHeight) / 2])
    }

    private func textHeight(_ text: String, _ size: Size, width: CGFloat) -> CGFloat {
        let box = CGSize(width: max(1, width), height: .infinity)
        return ceil(words(text, size).boundingRect(with: box, options: .usesLineFragmentOrigin, context: nil).height)
    }

    // MARK: Layout

    /// The measures of one keyboard width: upright, or sideways with everything in one row.
    private struct Measures {
        var sideways: Bool
        var side: CGFloat
        var width: CGFloat
        var gap: CGFloat { sideways ? 6 : 8 }
        var keys: CGFloat { sideways ? 44 : 48 }
        var zoneRange: ClosedRange<CGFloat> { sideways ? 64...124 : 124...276 }
    }

    private func measures(for total: CGFloat) -> Measures {
        // The widest iPhone is 440 upright, the narrowest 568 sideways.
        let sideways = total > 500
        let room = total - safeAreaInsets.left - safeAreaInsets.right - 16
        let width = max(0, sideways ? min(640, room) : room)
        return Measures(sideways: sideways, side: safeAreaInsets.left + 8 + (room - width) / 2, width: width)
    }

    private var measured: (width: CGFloat, zone: CGFloat)?

    /// As high as the tallest card at this text size, so no state changes the keyboard's height.
    private func zoneHeight(_ frame: Measures) -> CGFloat {
        if let measured, measured.width == frame.width { return measured.zone }
        var need = frame.zoneRange.lowerBound
        for (message, buttons) in KeyboardMessage.longest {
            if case .plainWords = message {
                need = max(need, noteHeight(message.text, button: buttons.last, frame) + (frame.sideways ? 0 : 72))
            } else {
                need = max(need, cardHeight(message.text, buttons: buttons, frame))
            }
        }
        let zone = min(need, frame.zoneRange.upperBound)
        measured = (frame.width, zone)
        return zone
    }

    private func buttonWidth(_ title: String) -> CGFloat {
        let words = (title as NSString).size(withAttributes: [.font: font(Self.buttonSize)]).width
        return max(110, ceil(words) + 32)
    }

    private func cardTextWidth(buttons: [String], _ frame: Measures) -> CGFloat {
        guard frame.sideways, !buttons.isEmpty else { return frame.width - 28 }
        return frame.width - 28 - buttons.reduce(0) { $0 + buttonWidth($1) + 6 }
    }

    private func cardHeight(_ text: String, buttons: [String], _ frame: Measures) -> CGFloat {
        let words = textHeight(text, Self.cardSize, width: cardTextWidth(buttons: buttons, frame))
        if frame.sideways { return words + 16 }
        return words + (buttons.isEmpty ? 24 : 72)
    }

    private func noteWidth(_ frame: Measures) -> CGFloat { frame.sideways ? (frame.width - 6) / 2 : frame.width }

    private func noteHeight(_ text: String, button: String?, _ frame: Measures) -> CGFloat {
        let taken = button.map {
            ceil(($0 as NSString).size(withAttributes: [.font: font(Self.buttonSize)]).width) + 28
        } ?? 14
        return max(52, textHeight(text, Self.noteSize, width: noteWidth(frame) - 14 - taken) + 14)
    }

    /// 248 upright and 176 sideways, more only with larger text or on a very narrow phone.
    func height(for width: CGFloat) -> CGFloat {
        let frame = measures(for: width)
        return 44 + frame.keys + 4 * frame.gap + zoneHeight(frame)
    }

    override func safeAreaInsetsDidChange() {
        super.safeAreaInsetsDidChange()
        setNeedsLayout()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let frame = measures(for: bounds.width)
        let zone = CGRect(
            x: frame.side, y: 2 * frame.gap + 44, width: frame.width,
            height: bounds.height - 44 - frame.keys - 4 * frame.gap)
        layoutBar(frame)
        for view in [idle, work, card] { view.frame = zone }
        layoutIdle(zone.size, frame)
        layoutWork(zone.size, frame)
        layoutCard(zone.size, frame)
        panel.frame = CGRect(
            x: zone.minX, y: zone.minY, width: zone.width, height: zone.height + frame.gap + frame.keys)
        layoutPanel(frame)
        // To the edges, so touches beside a key still count.
        keys.frame = CGRect(x: 0, y: zone.maxY, width: bounds.width, height: bounds.height - zone.maxY)
        layoutKeys(frame)
    }

    private func layoutBar(_ frame: Measures) {
        let end = frame.side + frame.width
        // The bar keeps its height without the tone, so nothing below it moves.
        let toneWidth = state.hasTone ? min(132, tone.naturalWidth) : 0
        tone.frame = CGRect(x: frame.side, y: frame.gap, width: toneWidth, height: 44)
        status.frame = CGRect(
            x: tone.frame.maxX + 6, y: frame.gap, width: max(0, end - 6 - tone.frame.maxX - 6), height: 44)
        plain.title = "Use plain words"
        let room = end - tone.frame.maxX - 6
        let beside = state.canUndo ? undo.naturalWidth + 6 : barOffersLast ? last.naturalWidth + 6 : 0
        if plain.naturalWidth + beside > room { plain.title = "Plain words" }
        var x = end
        for (pill, shows) in [
            (undo, state.canUndo), (plain, state.canUsePlainWords), (last, barOffersLast),
        ] where shows {
            let width = max(0, min(pill.naturalWidth, x - tone.frame.maxX - 6))
            pill.frame = CGRect(x: x - width, y: frame.gap, width: width, height: 44)
            x -= width + 6
        }
    }

    private func layoutIdle(_ size: CGSize, _ frame: Measures) {
        guard let notice, notice.isNote else {
            dictate.frame = CGRect(x: 0, y: (size.height - 64) / 2, width: size.width, height: 64)
            return
        }
        let height = min(noteHeight(notice.text, button: notice.buttons.last?.title, frame), size.height)
        let width = noteWidth(frame)
        if frame.sideways {
            dictate.frame = CGRect(x: 0, y: (size.height - 64) / 2, width: width, height: 64)
            note.frame = CGRect(x: width + 6, y: (size.height - height) / 2, width: width, height: height)
        } else {
            let top = max(0, (size.height - 72 - height) / 2)
            dictate.frame = CGRect(x: 0, y: top, width: width, height: 64)
            note.frame = CGRect(x: 0, y: top + 72, width: width, height: min(height, size.height - top - 72))
        }
        let button = notice.buttons.isEmpty ? 0 : noteButton.naturalWidth
        let room = width - 14 - (notice.buttons.isEmpty ? 14 : button)
        place(noteText, notice.text, Self.noteSize, in: noteScroll, width: room) {
            let shown = min($0, note.bounds.height)
            return CGRect(x: 14, y: (note.bounds.height - shown) / 2, width: room, height: shown)
        }
        noteButton.frame = CGRect(x: width - button, y: (note.bounds.height - 44) / 2, width: button, height: 44)
    }

    /// Text that scrolls only where even the largest zone is too low for it.
    private func place(
        _ label: UILabel, _ text: String, _ size: Size, in scroll: UIScrollView, width: CGFloat,
        area: (_ needed: CGFloat) -> CGRect
    ) {
        let height = textHeight(text, size, width: width)
        scroll.frame = area(height)
        label.frame = CGRect(x: 0, y: 0, width: width, height: height)
        scroll.contentSize = label.frame.size
    }

    private func layoutWork(_ size: CGSize, _ frame: Measures) {
        if frame.sideways {
            let y = (size.height - 64) / 2
            cancel.frame = CGRect(x: 0, y: y, width: 110, height: 64)
            done.frame = CGRect(x: size.width - 200, y: y, width: 200, height: 64)
            level.frame = CGRect(x: 122, y: y + 6, width: max(0, size.width - 334), height: 52)
        } else {
            let top = (size.height - 124) / 2
            level.frame = CGRect(x: 0, y: top, width: size.width, height: 52)
            cancel.frame = CGRect(x: 0, y: top + 60, width: 110, height: 64)
            done.frame = CGRect(x: 116, y: top + 60, width: max(0, size.width - 116), height: 64)
        }
        busy.frame = done.frame
        spinner.center = CGPoint(x: busy.bounds.midX, y: busy.bounds.midY)
    }

    private func layoutCard(_ size: CGSize, _ frame: Measures) {
        guard let notice, !notice.isNote else { return }
        let titles = notice.buttons.map(\.title)
        let width = cardTextWidth(buttons: titles, frame)
        place(cardText, notice.text, Self.cardSize, in: cardScroll, width: width) {
            let centred = titles.isEmpty || frame.sideways
            let height = min($0, size.height - (centred ? 16 : 72))
            return CGRect(x: 14, y: centred ? (size.height - height) / 2 : 12, width: width, height: height)
        }
        guard let mainTitle = titles.last else { return }
        let greyWidth = titles.count > 1 ? buttonWidth(titles[0]) : 0
        let y = frame.sideways ? (size.height - 44) / 2 : size.height - 52
        let start = frame.sideways ? size.width - 8 - buttonWidth(mainTitle) : 8 + (greyWidth > 0 ? greyWidth + 6 : 0)
        main.frame = CGRect(x: start, y: y, width: max(0, size.width - 8 - start), height: 44)
        grey.frame = CGRect(x: start - 6 - greyWidth, y: y, width: greyWidth, height: 44)
    }

    private func layoutPanel(_ frame: Measures) {
        // Sideways three rows would be too low to hit.
        let columns = frame.sideways ? 3 : 2
        let rows = choices.count / columns
        let width = (panel.bounds.width - CGFloat(columns - 1) * 6) / CGFloat(columns)
        let height = (panel.bounds.height - CGFloat(rows - 1) * 6) / CGFloat(rows)
        for (index, choice) in choices.enumerated() {
            choice.frame = CGRect(
                x: CGFloat(index % columns) * (width + 6), y: CGFloat(index / columns) * (height + 6),
                width: width, height: height)
        }
    }

    private func layoutKeys(_ frame: Measures) {
        var row: [(key: KeyButton, width: CGFloat)] = [
            (comma, 44), (period, 44), (question, 44), (space, 0), (delete, 52), (enter, 64),
        ]
        if !globe.isHidden { row.insert((globe, 44), at: 0) }
        var gap: CGFloat = 6
        func spare() -> CGFloat { frame.width - row.reduce(0) { $0 + $1.width } - CGFloat(row.count - 1) * gap }
        if spare() < 64 {
            gap = 4
            for index in row.indices where row[index].width > 44 { row[index].width = 44 }
        }
        question.isHidden = spare() < 64
        if question.isHidden { row.removeAll { $0.key === question } }
        let wide = spare()
        var x = frame.side
        for (index, item) in row.enumerated() {
            let width = item.key === space ? wide : item.width
            // The frame is what can be touched: up to the middle of each gap, and to the keyboard's edges.
            let left = index == 0 ? x : gap / 2
            let right = index == row.count - 1 ? keys.bounds.width - x - width : gap / 2
            item.key.faceInsets = UIEdgeInsets(top: frame.gap, left: left, bottom: frame.gap, right: right)
            item.key.frame = CGRect(x: x - left, y: 0, width: left + width + right, height: keys.bounds.height)
            x += width + gap
        }
    }
}
