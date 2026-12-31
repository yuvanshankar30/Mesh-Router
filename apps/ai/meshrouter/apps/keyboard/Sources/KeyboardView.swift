import UIKit

/// The keyboard's screen: the bar, and under it the keys. Dictation, the tones or the settings lie over the keys,
/// one at a time. The height comes from `KeySizes` alone, so nothing shown here ever changes it.
final class KeyboardView: UIView {
    var onAction: ((KeyboardAction) -> Void)?
    /// The finger is on its way to the mic: warm up.
    var onTouchDown: (() -> Void)?
    /// The person opens or closes what lies over the keys for dictation: a card, or Writing.
    var onVoice: ((_ open: Bool) -> Void)?
    var onSuggestion: ((Suggestion) -> Void)?
    var onSettings: ((TypingSettings) -> Void)?
    var onForgetWords: (() -> Void)?

    /// What the person sees now.
    private(set) var state = KeyboardState()
    private(set) var panel: KeyboardPanel?
    var now: () -> CFTimeInterval = CACurrentMediaTime

    /// When a panel closed by itself, and for how long touches then do nothing: a finger on its way to a tone
    /// would hit Cancel or Discard, which delete the recording.
    private var panelLeftAt = -CFTimeInterval.infinity
    private static let panelGrace = 0.5
    /// The same for the keys when dictation leaves by itself: a finger on its way to Cancel would type.
    private var voiceLeftAt = -CFTimeInterval.infinity
    private static let voiceGrace = 0.3

    private var notice: KeyboardNotice?
    private var barOffersLast = false
    private var isVoiceOpen = false
    private var typing = TypingState()
    private var isClosingVoice = false
    private var tonesOpen = false
    private var settingsOpen = false

    private let keys: any KeyArea
    private let bar = TopBar()
    private let voice = VoiceArea()
    private let tones = TonePanel()
    private let settings = SettingsPanel()

    init(keys: any KeyArea) {
        self.keys = keys
        super.init(frame: .zero)
        // Nothing here may fall back to the system's blue.
        tintColor = Palette.text
        backgroundColor = Palette.touchable
        // The keys last: their pop-ups draw over the bar.
        [bar, voice, tones, settings, keys].forEach(addSubview)
        for view in [voice, tones, settings] {
            view.alpha = 0
            view.isUserInteractionEnabled = false
        }
        addInteraction(UILargeContentViewerInteraction())
        // Or keys that are never told of a change would not be told at all.
        keys.show(typing.look)
        connect()
        registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) { (view: Self, _) in view.scaleFonts() }
        scaleFonts()
        update(animated: false)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    private func connect() {
        bar.onAction = { [weak self] in self?.onAction?($0) }
        voice.onAction = { [weak self] in self?.onAction?($0) }
        bar.onMic = { [weak self] in self?.startDictating() }
        bar.onSuggestion = { [weak self] in self?.onSuggestion?($0) }
        bar.onOpenVoice = { [weak self] in self?.onVoice?(true) }
        bar.onTone = { [weak self] in
            guard let self else { return }
            tonesOpen.toggle()
            panelChanged()
        }
        bar.onToggle = { [weak self] in self?.toggle() }
        tones.onChoose = { [weak self] in
            guard let self else { return }
            // Back to where the tones were opened from: the keys, dictation or the settings.
            tonesOpen = false
            onAction?(.setTone($0))
            panelChanged()
        }
        settings.onTone = { [weak self] in
            guard let self else { return }
            tonesOpen = true
            panelChanged()
        }
        settings.onChange = { [weak self] in self?.onSettings?($0) }
        settings.onForgetWords = { [weak self] in self?.onForgetWords?() }
    }

    // MARK: Taps

    /// The settings button: opens the settings, or goes back to the keys from whatever lies over them.
    private func toggle() {
        if panel != nil || isVoiceCovering {
            let voiceWasOpen = isVoiceCovering
            tonesOpen = false
            settingsOpen = false
            // Dictation closes first, or it would show for a moment under the panel that leaves.
            if voiceWasOpen {
                isClosingVoice = true
                onVoice?(false)
            }
            panelChanged()
        } else {
            settings.reset()
            settingsOpen = true
            panelChanged()
        }
    }

    private func panelChanged() {
        update(animated: window != nil)
        let first: UIView? = panel == .tones ? tones.choices.first : panel == .settings ? settings : nil
        UIAccessibility.post(notification: .layoutChanged, argument: first)
    }

    private func startDictating() {
        tonesOpen = false
        settingsOpen = false
        update(animated: window != nil)
        onTouchDown?()
        onAction?(.dictate)
    }

    /// Two fingers, twice: Dictate where the mic is offered, Done while listening.
    override func accessibilityPerformMagicTap() -> Bool {
        if state.phase == .listening {
            onAction?(.done)
        } else if state.phase == .idle, !isVoiceCovering {
            startDictating()
        }
        return true
    }

    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        guard let hit = super.hitTest(point, with: event) else { return nil }
        let time = now()
        if time - panelLeftAt < Self.panelGrace { return self }
        if time - voiceLeftAt < Self.voiceGrace, point.y >= KeySizes(width: bounds.width).bar { return self }
        return hit
    }

    // MARK: Showing

    /// Listening is always seen. Otherwise only when asked for, and a card only when there is one.
    private var isVoiceCovering: Bool {
        switch state.phase {
        case .starting, .listening: true
        case .writing: isVoiceOpen
        case .idle: isVoiceOpen && notice?.isNote == false
        }
    }

    func show(_ new: KeyboardState, notice newNotice: KeyboardNotice?, barOffersLast newLast: Bool, isVoiceOpen open: Bool) {
        let old = state
        let oldNotice = notice
        let wasCovering = isVoiceCovering
        state = new
        notice = newNotice
        barOffersLast = newLast
        isVoiceOpen = open
        let covers = isVoiceCovering

        let startsWriting =
            if case .writing = new.phase { if case .writing = old.phase { false } else { true } } else { false }
        var closed = false
        // Whatever comes up under a panel closes it, so it is seen.
        if covers, !wasCovering || newNotice != oldNotice || startsWriting {
            closed = panel != nil
            tonesOpen = false
            settingsOpen = false
        } else if tonesOpen, startsWriting || !new.hasTone || wasCovering && !covers {
            closed = true
            tonesOpen = false
        }
        if closed { panelLeftAt = now() }
        if wasCovering, !covers {
            if !isClosingVoice { voiceLeftAt = now() }
            isClosingVoice = false
        }
        update(animated: window != nil)
        // Speech would be recorded, so a tap tells a VoiceOver user that the mic is on.
        if new.phase == .listening, old.phase != .listening, UIAccessibility.isVoiceOverRunning {
            UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        }
    }

    func show(_ new: TypingState) {
        guard new != typing else { return }
        if new.look != typing.look { keys.show(new.look) }
        typing = new
        update(animated: false)
    }

    func show(_ new: TypingSettings, hasFullAccess: Bool, hasLearnedWords: Bool) {
        settings.show(new, hasFullAccess: hasFullAccess, hasLearnedWords: hasLearnedWords)
    }

    /// Back to the keys, at each opening.
    func closePanels() {
        tonesOpen = false
        settingsOpen = false
        isClosingVoice = false
        panelLeftAt = -.infinity
        voiceLeftAt = -.infinity
        settings.reset()
        update(animated: false)
    }

    private func update(animated: Bool) {
        panel = tonesOpen ? .tones : settingsOpen ? .settings : nil
        let covers = isVoiceCovering
        var writing = false
        if case .writing = state.phase { writing = true }
        bar.show(
            TopBar.Content(
                state: state, notice: notice, barOffersLast: barOffersLast, typing: typing, isVoiceOpen: covers,
                panel: panel),
            animated: animated)
        voice.show(state, notice: notice, animated: animated)
        tones.show(state)
        settings.show(tone: state.hasTone ? state.toneInUse.title : nil, note: state.toneNote, canChange: !writing)
        let showsKeys = panel == nil && !covers
        if !showsKeys, keys.isUserInteractionEnabled { keys.cancelTouches() }
        voice.setShown(covers && panel == nil, animated: animated)
        tones.setShown(panel == .tones, animated: animated)
        settings.setShown(panel == .settings, animated: animated)
        keys.setShown(showsKeys, animated: animated)
    }

    private func scaleFonts() {
        bar.scaleFonts(traitCollection)
        voice.scaleFonts(traitCollection)
        tones.scaleFonts(traitCollection)
        settings.scaleFonts(traitCollection)
        setNeedsLayout()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let sizes = KeySizes(width: bounds.width)
        bar.frame = CGRect(x: 0, y: 0, width: bounds.width, height: sizes.bar)
        let area = CGRect(x: 0, y: sizes.bar, width: bounds.width, height: sizes.area)
        for view in [voice, tones, settings, keys] as [UIView] { view.frame = area }
    }
}
