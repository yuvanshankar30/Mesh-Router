import UIKit

/// The keyboard's colours. The background stays clear: iOS draws its own behind it.
enum Palette {
    static let text = color(0x27272A, 0xF5F5F5)
    static let key = color(0xFFFFFF, 0xF5F5F5, darkAlpha: 0.18)
    static let card = color(0xFFFFFF, 0x1A1B1B)
    /// A grey button on a card.
    static let inner = color(0xF4F4F5, 0xF5F5F5, darkAlpha: 0.18)
    static let accent = color(0x1B4ED8, 0x346BF1)
    static let onAccent = UIColor.white
    /// A text button on a card.
    static let accentText = color(0x1B4ED8, 0x4B7CF3)

    private static func color(_ light: Int, _ dark: Int, darkAlpha: CGFloat = 1) -> UIColor {
        func plain(_ hex: Int, _ alpha: CGFloat) -> UIColor {
            let part = { (shift: Int) in CGFloat(hex >> shift & 255) / 255 }
            return UIColor(red: part(16), green: part(8), blue: part(0), alpha: alpha)
        }
        return UIColor { $0.userInterfaceStyle == .dark ? plain(dark, darkAlpha) : plain(light, 1) }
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

    private let face = UIView()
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
        face.layer.cornerCurve = .continuous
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
