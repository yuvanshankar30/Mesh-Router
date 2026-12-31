import UIKit

/// The switches of the keyboard, in one list over the keys.
final class SettingsPanel: UIView {
    var onChange: ((TypingSettings) -> Void)?
    var onTone: (() -> Void)?
    var onForgetWords: (() -> Void)?

    private enum Clearing { case no, asking, done }

    private static let switches: [(String, WritableKeyPath<TypingSettings, Bool>)] = [
        ("Auto-Correction", \.autoCorrection), ("Predictive Text", \.predictiveText),
        ("Slide to Type", \.slideToType), ("Auto-Capitalization", \.autoCapitalization),
        ("“.” Shortcut", \.periodShortcut), ("Smart Punctuation", \.smartPunctuation), ("Haptics", \.haptics),
    ]

    private(set) var settings = TypingSettings()
    private var hasFullAccess = true
    private var hasLearnedWords = false
    private var hasTone = true
    private var clearing = Clearing.no

    let scroll = UIScrollView()
    private let list = UIView()
    private let toneRow = SettingsRow("Tone")
    private let switchRows = SettingsPanel.switches.map { SettingsRow($0.0) }
    private let clearRow = SettingsRow("Clear Words and Emoji")
    private let footer = UILabel()
    private let keep = KeyButton("Cancel", color: Palette.inner, label: "Cancel")
    private let clear = KeyButton("Clear", color: Palette.accent, words: Palette.onAccent)

    private var rows: [SettingsRow] { [toneRow] + switchRows + [clearRow] }

    init() {
        super.init(frame: .zero)
        list.backgroundColor = Palette.card
        list.layer.cornerRadius = 16
        list.layer.cornerCurve = .continuous
        list.clipsToBounds = true
        footer.text = "What you type stays on this iPhone. Learned words and recent emoji are kept only in this keyboard."
        footer.textColor = Palette.text.withAlphaComponent(0.65)
        footer.numberOfLines = 0
        scroll.addSubview(list)
        scroll.addSubview(footer)
        addSubview(scroll)
        rows.forEach(list.addSubview)
        [keep, clear].forEach(clearRow.addSubview)

        toneRow.opens = true
        toneRow.addAction(UIAction { [weak self] _ in self?.onTone?() }, for: .touchUpInside)
        clearRow.addAction(UIAction { [weak self] _ in self?.ask() }, for: .touchUpInside)
        keep.addAction(UIAction { [weak self] _ in self?.answer(.no) }, for: .touchUpInside)
        clear.addAction(UIAction { [weak self] _ in self?.answer(.done) }, for: .touchUpInside)
        for (row, (name, key)) in zip(switchRows, Self.switches) {
            let toggle = UISwitch()
            toggle.preferredStyle = .sliding
            toggle.onTintColor = Palette.accent
            toggle.accessibilityLabel = name
            toggle.addAction(
                UIAction { [weak self, weak toggle] _ in
                    guard let self, let toggle else { return }
                    settings[keyPath: key] = toggle.isOn
                    paint(toggle)
                    onChange?(settings)
                }, for: .valueChanged)
            row.toggle = toggle
        }
        scaleFonts(traitCollection)
        fill()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    func scaleFonts(_ traits: UITraitCollection) {
        for row in rows {
            row.setFonts(TextScale.font(16, .regular, traits), note: TextScale.font(12, .regular, traits))
        }
        for button in [keep, clear] { button.setFont(TextScale.font(15, .medium, traits)) }
        footer.font = TextScale.font(12, .regular, traits)
        setNeedsLayout()
    }

    func show(_ new: TypingSettings, hasFullAccess access: Bool, hasLearnedWords learned: Bool) {
        settings = new
        hasFullAccess = access
        hasLearnedWords = learned
        if !learned, clearing == .asking { clearing = .no }
        // iOS would not delete them, so nothing says that they are gone.
        if learned, clearing == .done { clearing = .no }
        fill()
    }

    /// `tone` is nil where there is none to choose. `note` says why the saved one isn't used.
    func show(tone: String?, note: String?, canChange: Bool) {
        // Asked at every change of the bar.
        guard hasTone != (tone != nil) || tone != nil && toneRow.value != tone || toneRow.note != note
            || toneRow.isEnabled != canChange
        else { return }
        hasTone = tone != nil
        if let tone { toneRow.value = tone }
        toneRow.note = note
        toneRow.accessibilityHint = note
        toneRow.isEnabled = canChange
        toneRow.isHidden = !hasTone
        setNeedsLayout()
    }

    /// As at the first opening: at the top, with nothing asked.
    func reset() {
        clearing = .no
        scroll.contentOffset = .zero
        fill()
    }

    private func ask() {
        if clearing == .no, hasLearnedWords { answer(.asking) }
    }

    private func answer(_ new: Clearing) {
        clearing = new
        if new == .done {
            hasLearnedWords = false
            onForgetWords?()
        }
        fill()
        UIAccessibility.post(notification: .layoutChanged, argument: new == .asking ? keep : clearRow)
    }

    private func fill() {
        for (row, (_, key)) in zip(switchRows, Self.switches) {
            guard let toggle = row.toggle else { continue }
            // Haptics need Full Access. The person's choice stays stored.
            let blocked = key == \TypingSettings.haptics && !hasFullAccess
            toggle.isOn = !blocked && settings[keyPath: key]
            toggle.isEnabled = !blocked
            toggle.accessibilityHint = blocked ? "Needs Full Access" : nil
            row.note = blocked ? "Needs Full Access" : nil
            row.isDimmed = blocked
            paint(toggle)
        }
        switch clearing {
        case .no: clearRow.title = "Clear Words and Emoji"
        case .asking: clearRow.title = "Clear learned words and recent emoji?"
        case .done: clearRow.title = "Words and emoji cleared"
        }
        clearRow.isDimmed = clearing == .no && !hasLearnedWords
        // Enabled while asking: a disabled control takes no touches for the buttons in it. `ask` does nothing then.
        clearRow.isEnabled = clearing == .asking || clearing == .no && hasLearnedWords
        // VoiceOver reads the two buttons in place of the row.
        clearRow.isAccessibilityElement = clearing != .asking
        keep.isHidden = clearing != .asking
        clear.isHidden = clearing != .asking
        setNeedsLayout()
    }

    /// The accent is nearly white in dark, so the thumb turns dark there while on.
    private func paint(_ toggle: UISwitch) {
        let on = toggle.isOn
        toggle.thumbTintColor = UIColor { on && $0.userInterfaceStyle == .dark ? Palette.onHero : .white }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let sizes = KeySizes(width: bounds.width)
        scroll.frame = CGRect(
            x: sizes.side, y: sizes.top, width: max(0, bounds.width - 2 * sizes.side),
            height: max(0, bounds.height - sizes.top - sizes.bottom))
        let width = scroll.bounds.width
        var y: CGFloat = 0
        for row in rows where !row.isHidden {
            var trailing: CGFloat = 0
            if row === clearRow, clearing == .asking {
                let first = max(64, keep.naturalWidth)
                let second = max(64, clear.naturalWidth)
                trailing = first + second + 14
                keep.faceInsets = UIEdgeInsets(top: 6, left: 0, bottom: 6, right: 0)
                clear.faceInsets = keep.faceInsets
            }
            row.trailing = trailing
            let height = row.height(width: width)
            row.frame = CGRect(x: 0, y: y, width: width, height: height)
            row.showsLine = y > 0
            if trailing > 0 {
                let second = max(64, clear.naturalWidth)
                clear.frame = CGRect(x: width - 8 - second, y: (height - 44) / 2, width: second, height: 44)
                let first = max(64, keep.naturalWidth)
                keep.frame = CGRect(x: clear.frame.minX - 6 - first, y: (height - 44) / 2, width: first, height: 44)
            }
            y += height
        }
        list.frame = CGRect(x: 0, y: 0, width: width, height: y)
        let words = footer.sizeThatFits(CGSize(width: width - 28, height: .infinity))
        footer.frame = CGRect(x: 14, y: y + 8, width: width - 28, height: ceil(words.height))
        scroll.contentSize = CGSize(width: width, height: footer.frame.maxY + 4)
    }
}

/// One line of the list: a name, and a switch, a value or nothing.
final class SettingsRow: UIControl {
    var title: String { didSet { label.text = title; accessibilityLabel = title; setNeedsLayout() } }
    /// Small, under the name.
    var note: String? { didSet { small.text = note; setNeedsLayout() } }
    var value: String? { didSet { detail.text = value; accessibilityValue = value; setNeedsLayout() } }
    /// Shows a chevron.
    var opens = false { didSet { chevron.isHidden = !opens } }
    var isDimmed = false { didSet { paint() } }
    var showsLine = false { didSet { line.isHidden = !showsLine } }
    /// Room taken at the right by buttons.
    var trailing: CGFloat = 0 { didSet { setNeedsLayout() } }
    var toggle: UISwitch? {
        didSet {
            guard let toggle else { return }
            addSubview(toggle)
            // The switch is what VoiceOver reads.
            isAccessibilityElement = false
            label.isAccessibilityElement = false
        }
    }

    private let label = UILabel()
    private let small = UILabel()
    private let detail = UILabel()
    private let chevron = UIImageView(image: UIImage(systemName: "chevron.right"))
    private let line = UIView()

    init(_ title: String) {
        self.title = title
        super.init(frame: .zero)
        label.text = title
        label.numberOfLines = 2
        small.numberOfLines = 2
        for view in [label, small, detail] {
            view.textColor = Palette.text
            view.adjustsFontSizeToFitWidth = true
            view.minimumScaleFactor = 0.7
        }
        detail.textAlignment = .right
        chevron.tintColor = Palette.text
        chevron.preferredSymbolConfiguration = UIImage.SymbolConfiguration(pointSize: 13, weight: .semibold)
        chevron.contentMode = .center
        chevron.isHidden = true
        line.backgroundColor = Palette.line
        [label, small, detail, chevron, line].forEach(addSubview)
        isAccessibilityElement = true
        accessibilityLabel = title
        paint()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    func setFonts(_ font: UIFont, note: UIFont) {
        label.font = font
        detail.font = font
        small.font = note
        setNeedsLayout()
    }

    private func paint() {
        label.alpha = isDimmed ? 0.45 : 1
        small.alpha = isDimmed ? 0.65 : 1
        detail.alpha = isEnabled ? 0.65 : 0.3
        chevron.alpha = detail.alpha
    }

    override var isEnabled: Bool { didSet { paint() } }
    override var isHighlighted: Bool {
        didSet { backgroundColor = isHighlighted && (opens || toggle == nil) ? Palette.quiet : .clear }
    }
    override var accessibilityTraits: UIAccessibilityTraits {
        get { isEnabled ? .button : [.button, .notEnabled] }
        set {}
    }

    private var taken: CGFloat {
        if let toggle { return toggle.intrinsicContentSize.width + 20 }
        if opens { return min(150, detail.intrinsicContentSize.width) + 40 }
        return trailing
    }

    func height(width: CGFloat) -> CGFloat {
        let room = CGSize(width: max(1, width - 14 - max(14, taken)), height: .infinity)
        let words = label.sizeThatFits(room).height + (note == nil ? 0 : small.sizeThatFits(room).height)
        return max(44, ceil(words) + 10)
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let room = max(0, bounds.width - 14 - max(14, taken))
        let box = CGSize(width: room, height: .infinity)
        let first = ceil(label.sizeThatFits(box).height)
        let second = note == nil ? 0 : ceil(small.sizeThatFits(box).height)
        let top = (bounds.height - first - second) / 2
        label.frame = CGRect(x: 14, y: top, width: room, height: first)
        small.frame = CGRect(x: 14, y: top + first, width: room, height: second)
        if let toggle {
            let size = toggle.intrinsicContentSize
            toggle.frame = CGRect(
                x: bounds.width - 12 - size.width, y: (bounds.height - size.height) / 2,
                width: size.width, height: size.height)
        }
        chevron.frame = CGRect(x: bounds.width - 28, y: 0, width: 16, height: bounds.height)
        let value = opens ? min(150, ceil(detail.intrinsicContentSize.width)) : 0
        detail.frame = CGRect(x: chevron.frame.minX - 6 - value, y: 0, width: value, height: bounds.height)
        line.frame = CGRect(x: 14, y: 0, width: bounds.width - 14, height: 0.5)
    }
}
