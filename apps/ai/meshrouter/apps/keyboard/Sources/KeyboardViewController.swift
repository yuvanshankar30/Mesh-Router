import UIKit

/// Info.plist names this class, so its Objective-C name stays as it is.
/// It only connects: `TypingModel` and `KeyboardModel` decide what typing and dictating do, `KeySurface` has the
/// keys, `KeyboardView` shows everything, `WebRecorder` records.
@objc(KeyboardViewController)
final class KeyboardViewController: UIInputViewController, KeyboardField, TypingField {
    /// iOS may make a new controller in the same process, while a dictation is still being written.
    private static let recorder = WebRecorder()
    /// Costs nothing until speech on the iPhone is chosen.
    private static let speech = LocalSpeechBridge.make()
    private static let model: KeyboardModel = {
        let model = KeyboardModel(
            store: .shared, writer: DictationEngine.shared, recorder: recorder, blocker: { recorder.blocker },
            startLimit: { recorder.startLimit }, phone: speech, room: { ProcessRoom.limit })
        DictationEngine.shared.phone = speech
        model.onEdit = { typing.fieldWasEdited(inserted: $0, deleted: $1) }
        model.typedBefore = { typing.textBefore }
        return model
    }()
    private static let typing: TypingModel = {
        let typing = TypingModel(store: TypingStore()) {
            guard let words = Bundle.main.url(forResource: "English", withExtension: "bin") else {
                throw CocoaError(.fileNoSuchFile)
            }
            // Mapped, so it takes next to nothing of the memory iOS allows a keyboard.
            let english = Locale.preferredLanguages.first { $0.hasPrefix("en") } ?? "en"
            return try WordEngine(
                data: Data(contentsOf: words, options: .mappedIfSafe), region: EnglishRegion(language: english))
        }
        typing.onEdit = { model.typed(inWord: typing.isInWord) }
        return typing
    }()
    private static var knowsPhoneWords = false

    private let keys = KeySurface()
    private lazy var keyboard = KeyboardView(keys: keys)
    private lazy var haptic = UIImpactFeedbackGenerator(style: .light, view: view)
    private var timer: Timer?
    private var model: KeyboardModel { Self.model }
    private var typing: TypingModel { Self.typing }
    private var showsLearnedWords = false
    /// Between `viewWillAppear` and `viewWillDisappear`.
    private var isUp = false
    /// The field whose touches the keys are following.
    private var touchedField: UUID?
    private var width: CGFloat = 0
    private lazy var height = view.heightAnchor.constraint(equalToConstant: KeySizes(width: 402).height)

    /// UIKit's own input view, but one whose keys can click (as in Hex).
    override func loadView() {
        super.loadView()
        let system = inputView
        let input = ClickingInputView(frame: system?.frame ?? .zero, inputViewStyle: system?.inputViewStyle ?? .keyboard)
        input.allowsSelfSizing = system?.allowsSelfSizing ?? false
        input.autoresizingMask = system?.autoresizingMask ?? []
        input.translatesAutoresizingMaskIntoConstraints = system?.translatesAutoresizingMaskIntoConstraints ?? true
        inputView = input
        if viewIfLoaded !== input { view = input }
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        // Or iOS puts its own mic key beside ours.
        hasDictationKey = true
        keyboard.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(keyboard)
        height.priority = UILayoutPriority(999)
        NSLayoutConstraint.activate([
            keyboard.topAnchor.constraint(equalTo: view.topAnchor),
            keyboard.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            keyboard.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            keyboard.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            height,
        ])
        fitHeight()
        keyboard.onAction = { [weak self] in
            guard let self else { return }
            model.handle($0, from: self, showing: keyboard.state, connect: takeModels)
        }
        keyboard.onTouchDown = { [weak self] in self?.model.touchDown() }
        keyboard.onVoice = { [weak self] in
            guard let self, connect() else { return }
            if $0 { model.openVoice() } else { model.closeVoice() }
        }
        keyboard.onSuggestion = { [weak self] in
            guard let self, connect() else { return }
            answerTouch()
            typing.pick($0)
        }
        keyboard.onSettings = { [weak self] in
            self?.typing.settings = $0
            self?.showSettings()
        }
        keyboard.onForgetWords = { [weak self] in
            self?.typing.clearLearned()
            self?.keys.reloadEmoji()
            self?.showSettings()
        }
        keys.onEvent = { [weak self] in
            guard let self, connect() else { return }
            typing.handle($0)
            if showsLearnedWords != typing.hasLearnedWords { showSettings() }
        }
        keys.onTouch = { [weak self] _ in self?.answerTouch() }
        keys.onLetters = { [weak self] in self?.typing.setKeys($0) }
        keys.globe.addTarget(self, action: #selector(handleInputModeList(from:with:)), for: .allTouchEvents)
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        isUp = true
        fitHeight()
        keyboard.closePanels()
        takeModels()
        learnPhoneWords()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        // iOS waits at the screen's edges for its own gestures, which makes the outer keys late.
        for gesture in view.window?.gestureRecognizers ?? [] { gesture.delaysTouchesBegan = false }
        EmojiPage.warm()
    }

    /// iOS can bring back a keyboard it never said had gone, after another one took the models over. One that has
    /// gone takes nothing back: its last touches may end after that. False if the models work for another.
    private func connect() -> Bool {
        if model.field !== self, isUp { takeModels() }
        return model.field === self
    }

    /// Makes this keyboard the one the shared models work for.
    private func takeModels() {
        Self.recorder.host = view
        model.field = self
        model.onChange = { [weak self] in self?.render() }
        model.onSay = { words in
            // Queued, or a second announcement cuts the first off.
            UIAccessibility.post(
                notification: .announcement,
                argument: NSAttributedString(string: words, attributes: [.accessibilitySpeechQueueAnnouncement: true]))
        }
        typing.field = self
        typing.onChange = { [weak self] in self?.renderTyping() }
        touchedField = id
        typing.opened()
        model.appear()
        render()
        renderTyping()
        showSettings()
    }

    /// Names from Contacts and the phone's text shortcuts. They stay in this process.
    private func learnPhoneWords() {
        guard !Self.knowsPhoneWords else { return }
        Self.knowsPhoneWords = true
        // iOS answers on another thread.
        requestSupplementaryLexicon { @Sendable lexicon in
            Task { @MainActor in
                Self.typing.setPhoneWords(lexicon.entries.map { (input: $0.userInput, text: $0.documentText) })
            }
        }
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        isUp = false
        keys.cancelTouches()
        // iOS may close an old keyboard after the new one is already up.
        if typing.field === self { typing.closed() }
        // Never leave the mic on behind a closed keyboard. The recording is kept.
        model.disappear(self)
        timer?.invalidate()
        timer = nil
    }

    override func didReceiveMemoryWarning() {
        super.didReceiveMemoryWarning()
        Self.speech.drop()
        keys.freeMemory()
    }

    override func viewWillLayoutSubviews() {
        super.viewWillLayoutSubviews()
        if typing.field === self { typing.hasGlobe = needsInputModeSwitchKey }
        followAppearance()
        fitHeight()
    }

    /// Only another width changes it, so nothing that is shown moves the app behind.
    private func fitHeight() {
        guard view.bounds.width > 0, view.bounds.width != width else { return }
        width = view.bounds.width
        height.constant = KeySizes(width: width).height
    }

    /// A field can ask for a dark keyboard in a light app, or for a light one in a dark app.
    private func followAppearance() {
        let style: UIUserInterfaceStyle = switch textDocumentProxy.keyboardAppearance {
        case .dark: .dark
        case .light: .light
        default: .unspecified
        }
        if keyboard.overrideUserInterfaceStyle != style { keyboard.overrideUserInterfaceStyle = style }
    }

    override func textDidChange(_ textInput: (any UITextInput)?) {
        super.textDidChange(textInput)
        followAppearance()
        fieldChanged()
    }

    override func selectionDidChange(_ textInput: (any UITextInput)?) {
        super.selectionDidChange(textInput)
        fieldChanged()
    }

    private func fieldChanged() {
        guard model.field === self else { return }
        // A finger that is still down belongs to the field before.
        if touchedField != id {
            touchedField = id
            keys.cancelTouches()
        }
        model.fieldChanged()
        typing.fieldChanged()
    }

    private func renderTyping() {
        keys.show(typing.state.look)
        keyboard.show(typing.state)
        if showsLearnedWords != typing.hasLearnedWords { showSettings() }
    }

    private func showSettings() {
        showsLearnedWords = typing.hasLearnedWords
        keyboard.show(typing.settings, hasFullAccess: hasFullAccess, hasLearnedWords: showsLearnedWords)
    }

    private func render() {
        keyboard.show(
            model.state, notice: model.notice, barOffersLast: model.barOffersLast, isVoiceOpen: model.isVoiceOpen)
        if model.isBusy, timer == nil {
            timer = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in
                MainActor.assumeIsolated { self?.model.tick() }
            }
        } else if !model.isBusy {
            timer?.invalidate()
            timer = nil
        }
    }

    /// The system's key click, and a tap to feel where the person wants one. Never into an open microphone.
    private func answerTouch() {
        guard model.state.phase != .starting, model.state.phase != .listening else { return }
        UIDevice.current.playInputClick()
        guard typing.settings.haptics, hasFullAccess else { return }
        haptic.impactOccurred()
        haptic.prepare()
    }

    // MARK: KeyboardField and TypingField. `hasFullAccess` comes from UIKit.

    var id: UUID? { documentID(of: textDocumentProxy) }
    var before: String? { textDocumentProxy.documentContextBeforeInput }
    var after: String? { textDocumentProxy.documentContextAfterInput }
    var takesLines: Bool { (textDocumentProxy.returnKeyType ?? .default) == .default }
    var hasSelection: Bool { textDocumentProxy.selectedText?.isEmpty == false }
    var traits: TypingTraits { TypingTraits(textDocumentProxy) }
    func insert(_ text: String) { textDocumentProxy.insertText(text) }
    func deleteBackward() { textDocumentProxy.deleteBackward() }
    func moveCursor(by count: Int) { textDocumentProxy.adjustTextPosition(byCharacterOffset: count) }
}

private final class ClickingInputView: UIInputView, UIInputViewAudioFeedback {
    var enableInputClicksWhenVisible: Bool { true }
}
