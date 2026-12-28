import UIKit

/// Info.plist names this class, so its Objective-C name stays as it is.
/// It only connects: `KeyboardModel` decides, `KeyboardView` shows, `WebRecorder` records.
@objc(KeyboardViewController)
final class KeyboardViewController: UIInputViewController, KeyboardField {
    /// iOS may make a new controller in the same process, while a dictation is still being written.
    private static let recorder = WebRecorder()
    /// Costs nothing until speech on the iPhone is chosen.
    private static let speech = LocalSpeechBridge.make()
    private static let model: KeyboardModel = {
        let model = KeyboardModel(
            store: .shared, writer: DictationEngine.shared, recorder: recorder, blocker: { recorder.blocker },
            startLimit: { recorder.startLimit }, phone: speech, room: { ProcessRoom.limit })
        DictationEngine.shared.phone = speech
        recorder.onLocked = { model.becameBlocked() }
        return model
    }()

    private let keyboard = KeyboardView()
    private var timer: Timer?
    private var deleting: Timer?
    private var model: KeyboardModel { Self.model }
    private lazy var height = view.heightAnchor.constraint(equalToConstant: 248)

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
        keyboard.onAction = { [weak self] in
            guard let self else { return }
            model.handle($0, from: self, showing: keyboard.state, connect: takeModel)
        }
        keyboard.onTouchDown = { [weak self] in self?.model.touchDown() }
        keyboard.onText = { [weak self] in self?.type($0) }
        keyboard.onDelete = { [weak self] in self?.delete(held: $0) }
        keyboard.onResize = { [weak self] in self?.view.setNeedsLayout() }
        keyboard.globe.addTarget(self, action: #selector(handleInputModeList(from:with:)), for: .allTouchEvents)
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        takeModel()
    }

    /// Makes this keyboard the one the shared model works for.
    private func takeModel() {
        Self.recorder.host = view
        model.field = self
        model.onChange = { [weak self] in self?.render() }
        model.onSay = { words in
            // Queued, or a second announcement cuts the first off.
            UIAccessibility.post(
                notification: .announcement,
                argument: NSAttributedString(string: words, attributes: [.accessibilitySpeechQueueAnnouncement: true]))
        }
        model.appear()
        render()
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        delete(held: false)
        // Never leave the mic on behind a closed keyboard. The recording is kept.
        model.disappear(self)
        timer?.invalidate()
        timer = nil
    }

    override func didReceiveMemoryWarning() {
        super.didReceiveMemoryWarning()
        Self.speech.drop()
    }

    override func viewWillLayoutSubviews() {
        super.viewWillLayoutSubviews()
        if keyboard.globe.isHidden == needsInputModeSwitchKey {
            keyboard.globe.isHidden.toggle()
            keyboard.setNeedsLayout()
        }
        followAppearance()
        let wanted = keyboard.height(for: view.bounds.width)
        if view.bounds.width > 0, height.constant != wanted { height.constant = wanted }
    }

    /// A field can ask for a dark keyboard in a light app.
    private func followAppearance() {
        let style: UIUserInterfaceStyle = textDocumentProxy.keyboardAppearance == .dark ? .dark : .unspecified
        if keyboard.overrideUserInterfaceStyle != style { keyboard.overrideUserInterfaceStyle = style }
    }

    override func textDidChange(_ textInput: (any UITextInput)?) {
        super.textDidChange(textInput)
        followAppearance()
        model.fieldChanged()
    }

    override func selectionDidChange(_ textInput: (any UITextInput)?) {
        super.selectionDidChange(textInput)
        model.fieldChanged()
    }

    private func render() {
        keyboard.show(model.state, notice: model.notice, barOffersLast: model.barOffersLast)
        if model.isBusy, timer == nil {
            timer = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in
                MainActor.assumeIsolated { self?.model.tick() }
            }
        } else if !model.isBusy {
            timer?.invalidate()
            timer = nil
        }
    }

    // MARK: Basic keys

    private func type(_ text: String) {
        click()
        textDocumentProxy.insertText(text)
        model.typed()
    }

    /// The system's key click, but never into an open microphone.
    private func click() {
        if model.state.phase != .starting, model.state.phase != .listening { UIDevice.current.playInputClick() }
    }

    /// Once at once, then repeating while held.
    private func delete(held: Bool) {
        deleting?.invalidate()
        deleting = nil
        guard held else { return }
        click()
        textDocumentProxy.deleteBackward()
        model.typed()
        deleting = Timer.scheduledTimer(withTimeInterval: 0.4, repeats: false) { [weak self] _ in
            MainActor.assumeIsolated {
                self?.deleting = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { _ in
                    MainActor.assumeIsolated {
                        self?.textDocumentProxy.deleteBackward()
                        self?.model.typed()
                    }
                }
            }
        }
    }

    // MARK: KeyboardField. `hasFullAccess` comes from UIKit.

    var id: UUID? { documentID(of: textDocumentProxy) }
    var before: String? { textDocumentProxy.documentContextBeforeInput }
    var after: String? { textDocumentProxy.documentContextAfterInput }
    var takesLines: Bool { (textDocumentProxy.returnKeyType ?? .default) == .default }
    func insert(_ text: String) { textDocumentProxy.insertText(text) }
    func deleteBackward() { textDocumentProxy.deleteBackward() }
}

private final class ClickingInputView: UIInputView, UIInputViewAudioFeedback {
    var enableInputClicksWhenVisible: Bool { true }
}
