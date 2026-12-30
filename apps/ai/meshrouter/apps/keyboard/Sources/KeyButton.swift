import UIKit

/// The keyboard's colours. The background stays clear: iOS draws its own behind it.
enum Palette {
    static let text = color(0x27272A, 0xF5F5F5)
    /// The same fill as a letter key.
    static let key = color(0xFFFFFF, 0xFFFFFF, darkAlpha: 0.27)
    static let suggestion = color(0x4A4A4C, 0xE5E5E7)
    static let line = color(0x000000, 0xFFFFFF, lightAlpha: 0.1, darkAlpha: 0.15)
    /// iOS drops touches on fully clear points in a keyboard.
    static let touchable = UIColor(white: 0.5, alpha: 1 / 255)
    static let card = color(0xFFFFFF, 0x1A1B1B)
    /// A grey button on a card.
    static let inner = color(0xF4F4F5, 0xF5F5F5, darkAlpha: 0.18)
    static let accent = color(0x1C1C1C, 0xEEEEEE)
    static let onAccent = color(0xFFFFFF, 0x191919)
    /// A text button on a card.
    static let accentText = text
    /// The voice buttons (Dictate, Done and the writing box): white in both looks.
    static let hero = UIColor.white
    static let heroDown = color(0xE4E4E7, 0xE4E4E7)
    static let onHero = color(0x1C1C1C, 0x1C1C1C)
    /// Cancel beside them, grey so it does not compete.
    static let quiet = color(0x000000, 0xF5F5F5, lightAlpha: 0.08, darkAlpha: 0.18)
    /// The hairline around the white buttons. Stronger with Increase Contrast.
    static let edge = UIColor {
        $0.accessibilityContrast == .high
            ? UIColor(red: 107 / 255, green: 107 / 255, blue: 112 / 255, alpha: 1)
            : UIColor(white: 0, alpha: 0.12)
    }

    private static func color(
        _ light: Int, _ dark: Int, lightAlpha: CGFloat = 1, darkAlpha: CGFloat = 1
    ) -> UIColor {
        func plain(_ hex: Int, _ alpha: CGFloat) -> UIColor {
            let part = { (shift: Int) in CGFloat(hex >> shift & 255) / 255 }
            return UIColor(red: part(16), green: part(8), blue: part(0), alpha: alpha)
        }
        return UIColor { $0.userInterfaceStyle == .dark ? plain(dark, darkAlpha) : plain(light, lightAlpha) }
    }
}

/// Apple's body text at each setting. `UIFontMetrics` does the same on a phone but nothing on a Mac,
/// where the layout is tested.
enum TextScale {
    private static let bodySizes: [UIContentSizeCategory: CGFloat] = [
        .extraSmall: 14, .small: 15, .medium: 16, .large: 17, .extraLarge: 19, .extraExtraLarge: 21,
        .extraExtraExtraLarge: 23, .accessibilityMedium: 28, .accessibilityLarge: 33,
    ]

    /// The bar, the list and the buttons stop at `limit`, as the keyboard's height never changes.
    static func points(
        _ value: CGFloat, _ traits: UITraitCollection, upTo limit: UIContentSizeCategory = .extraExtraLarge
    ) -> CGFloat {
        let wanted = traits.preferredContentSizeCategory
        let category = wanted == .unspecified ? .large : min(wanted, limit)
        return value * (bodySizes[category] ?? 17) / 17
    }

    static func font(
        _ value: CGFloat, _ weight: UIFont.Weight, _ traits: UITraitCollection,
        upTo limit: UIContentSizeCategory = .extraExtraLarge
    ) -> UIFont {
        .systemFont(ofSize: points(value, traits, upTo: limit), weight: weight)
    }
}

extension UIView {
    /// Fades in or out. Off to touches at once, so a second tap never lands on what is leaving.
    func setShown(_ shows: Bool, animated: Bool) {
        isUserInteractionEnabled = shows
        accessibilityElementsHidden = !shows
        let alpha: CGFloat = shows ? 1 : 0
        guard self.alpha != alpha else { return }
        guard animated else { return self.alpha = alpha }
        let time = shows && !UIAccessibility.isReduceMotionEnabled ? 0.2 : 0.15
        UIView.animate(
            withDuration: time, delay: 0, options: [.curveEaseOut, .allowUserInteraction, .beginFromCurrentState]
        ) { self.alpha = alpha }
    }
}

/// What shows of a button.
final class FaceView: UIView {
    /// A white voice button: hairline edge and soft shadow, and under a finger it turns grey instead of fading.
    var raised = false { didSet { setNeedsLayout() } }
    /// An edge only with Increase Contrast.
    var outlined = false { didSet { setNeedsLayout() } }
    /// Only for a raised face. The colour changes at once, so Reduce Motion has nothing to turn off.
    var isPressed = false { didSet { paint() } }

    override init(frame: CGRect) {
        super.init(frame: frame)
        layer.cornerCurve = .continuous
        registerForTraitChanges([UITraitAccessibilityContrast.self, UITraitUserInterfaceStyle.self]) {
            (face: Self, _) in face.setNeedsLayout()
        }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override func layoutSubviews() {
        super.layoutSubviews()
        paint()
    }

    private func paint() {
        let high = traitCollection.accessibilityContrast == .high
        // These are capsules, and a continuous curve on a capsule's edge leaves a thin line at each end.
        if raised || outlined { layer.cornerCurve = .circular }
        layer.borderWidth = high && (raised || outlined) ? 1.5 : raised ? 0.5 : 0
        layer.borderColor = Palette.edge.resolvedColor(with: traitCollection).cgColor
        guard raised else { return }
        backgroundColor = isPressed ? Palette.heroDown : Palette.hero
        layer.shadowColor = UIColor.black.cgColor
        layer.shadowOffset = CGSize(width: 0, height: 2)
        layer.shadowRadius = 3
        layer.shadowOpacity = isPressed ? 0.08 : 0.18
        let round = min(layer.cornerRadius, bounds.width / 2, bounds.height / 2)
        layer.shadowPath = CGPath(roundedRect: bounds, cornerWidth: round, cornerHeight: round, transform: nil)
    }
}

/// A key or button. Its frame is what can be touched; the face inside it is what shows.
final class KeyButton: UIControl {
    enum SymbolPlace { case before, after, farRight }

    var title: String? { didSet { if title != oldValue { fill() } } }
    var symbol: String? { didSet { if symbol != oldValue { fill() } } }
    var faceInsets = UIEdgeInsets.zero { didSet { setNeedsLayout() } }
    /// Nil means fully round.
    var corner: CGFloat?
    /// Between the face's edge and its words.
    var side: CGFloat = 12
    var traits = UIAccessibilityTraits.button
    var raised: Bool {
        get { face.raised }
        set { face.raised = newValue }
    }
    var outlined: Bool {
        get { face.outlined }
        set { face.outlined = newValue }
    }

    /// The face's fill. A raised face keeps its own white.
    var color: UIColor? {
        get { face.backgroundColor }
        set { face.backgroundColor = newValue }
    }

    private let face = FaceView()
    private let label = UILabel()
    private let icon = UIImageView()
    private let place: SymbolPlace
    private let gap: CGFloat
    /// VoiceOver says another name than the title.
    private let named: Bool

    init(
        _ title: String? = nil, symbol: String? = nil, place: SymbolPlace = .before, gap: CGFloat = 8,
        color: UIColor = Palette.key, words: UIColor = Palette.text, label name: String? = nil, hint: String? = nil
    ) {
        self.title = title
        self.symbol = symbol
        self.place = place
        self.gap = gap
        named = name != nil
        super.init(frame: .zero)
        face.backgroundColor = color
        face.isUserInteractionEnabled = false
        label.textColor = words
        label.adjustsFontSizeToFitWidth = true
        label.minimumScaleFactor = 0.7
        icon.tintColor = words
        icon.contentMode = .center
        addSubview(face)
        face.addSubview(label)
        face.addSubview(icon)
        isAccessibilityElement = true
        accessibilityLabel = name
        accessibilityHint = hint
        showsLargeContentViewer = true
        fill()
    }

    private func fill() {
        label.text = title
        icon.image = symbol.flatMap { UIImage(systemName: $0) }
        largeContentTitle = accessibilityLabel ?? title
        largeContentImage = icon.image
        if !named { accessibilityLabel = title }
        setNeedsLayout()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    func setFont(_ font: UIFont, symbol: UIFont? = nil, lines: Int = 1) {
        label.font = font
        label.numberOfLines = lines
        icon.preferredSymbolConfiguration = UIImage.SymbolConfiguration(font: symbol ?? font)
        setNeedsLayout()
    }

    /// The face's width with everything readable.
    var naturalWidth: CGFloat {
        let words = title == nil ? 0 : ceil(label.intrinsicContentSize.width)
        let sign = symbol == nil ? 0 : iconSize.width
        return words + sign + (words > 0 && sign > 0 ? gap : 0) + 2 * side
    }

    /// Where the face is, in this view.
    var faceFrame: CGRect { bounds.inset(by: faceInsets) }
    /// Whether the words are cut or shrunk.
    var isCramped: Bool {
        title != nil && label.sizeThatFits(CGSize(width: label.bounds.width, height: .infinity)).height
            > label.bounds.height + 1
            || label.numberOfLines == 1 && label.intrinsicContentSize.width > label.bounds.width + 1
    }

    private var iconSize: CGSize { icon.image.map { _ in icon.sizeThatFits(.zero) } ?? .zero }

    override func layoutSubviews() {
        super.layoutSubviews()
        face.frame = faceFrame
        let size = face.bounds.size
        face.layer.cornerRadius = corner ?? size.height / 2
        face.setNeedsLayout()
        let sign = iconSize
        let taken = symbol == nil || title == nil ? 0 : sign.width + gap
        let room = max(0, size.width - 2 * side - taken)
        let fits = label.sizeThatFits(CGSize(width: room, height: size.height))
        let words = title == nil ? .zero : CGSize(width: min(room, ceil(fits.width)), height: min(size.height, fits.height))
        var x = place == .farRight ? side : (size.width - words.width - (title == nil ? sign.width : taken)) / 2
        let signX: CGFloat
        switch place {
        case .before:
            signX = x
            x += title == nil ? 0 : taken
        case .after: signX = x + words.width + gap
        case .farRight: signX = size.width - side - sign.width
        }
        label.frame = CGRect(x: x, y: (size.height - words.height) / 2, width: words.width, height: words.height)
        icon.frame = CGRect(x: signX, y: (size.height - sign.height) / 2, width: sign.width, height: sign.height)
    }

    override var isHighlighted: Bool {
        didSet {
            guard isHighlighted != oldValue else { return }
            if face.raised { return face.isPressed = isHighlighted }
            if isHighlighted { return face.alpha = 0.7 }
            UIView.animate(withDuration: 0.1, delay: 0, options: .allowUserInteraction) { self.face.alpha = self.rest }
        }
    }
    override var isEnabled: Bool {
        didSet { if isEnabled != oldValue { face.alpha = rest } }
    }
    private var rest: CGFloat { isEnabled ? 1 : 0.45 }

    override var accessibilityTraits: UIAccessibilityTraits {
        get { isEnabled ? traits : traits.union(.notEnabled) }
        set { traits = newValue }
    }
}
