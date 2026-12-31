import UIKit

/// One key as it looks and as VoiceOver meets it. Touches go to the surface behind it.
/// The text size setting changes nothing here, as on Apple's keys.
final class KeyFace: UIView {
    private(set) var place = KeyPlace(kind: .space, frame: .zero)
    /// VoiceOver's tap.
    var onActivate: ((KeyPlace) -> Bool)?
    /// VoiceOver picking a sign that a hold offers.
    var onVariant: ((String) -> Void)?

    /// The SF Symbol it shows, if it shows one.
    private(set) var symbol: String?
    var title: String? { label.isHidden ? nil : label.text }
    var caption: String? { under.text }
    /// The colour of the words or the sign.
    var ink: UIColor { label.textColor }

    private let label = UILabel()
    private let under = UILabel()
    private let icon = UIImageView()
    private var lift: CGFloat = 0
    private var isBlank = false
    private var hasEdge = true
    private var shown: Shown?

    /// Everything a key's look comes from, but the light or dark of the screen.
    private struct Shown: Equatable {
        let place: KeyPlace
        let look: KeyLook
        let sizes: KeySizes
        let isPressed: Bool
        let isBlank: Bool

        /// Only what this key shows of the look: shift says nothing to a return key.
        init(_ place: KeyPlace, _ look: KeyLook, _ sizes: KeySizes, isPressed: Bool, isBlank: Bool) {
            var seen = KeyLook()
            seen.rows = look.rows
            if look.page == .emoji { seen.page = .emoji }
            switch place.kind {
            case .shift: seen.shift = look.shift
            case .text(let text) where text.count == 1 && text.first?.isLetter == true:
                seen.shift = look.shift == .off ? .off : .once
            case .enter: seen.enter = look.enter
            default: break
            }
            self.place = place
            self.look = seen
            self.sizes = sizes
            self.isPressed = isPressed
            self.isBlank = isBlank
        }
    }
    /// Measured on a picture of Apple's keyboard: how far above the middle the small letters are centred.
    private static let lift: CGFloat = 1.3

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        layer.cornerRadius = 8
        layer.cornerCurve = .continuous
        for text in [label, under] {
            text.textAlignment = .center
            text.adjustsFontSizeToFitWidth = true
            text.minimumScaleFactor = 0.6
            text.baselineAdjustment = .alignCenters
            addSubview(text)
        }
        icon.contentMode = .center
        addSubview(icon)
        // A layer's colour does not follow the look on its own.
        registerForTraitChanges([UITraitUserInterfaceStyle.self, UITraitAccessibilityContrast.self]) {
            (face: Self, _) in face.paintEdge()
        }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    /// `isBlank` while the space bar is a trackpad: no key says anything.
    func show(_ new: KeyPlace, look: KeyLook, sizes: KeySizes, isPressed: Bool, isBlank blank: Bool) {
        // Each touch asks every key: only the one that changed does the work.
        let next = Shown(new, look, sizes, isPressed: isPressed, isBlank: blank)
        guard next != shown else { return }
        let look = next.look
        shown = next
        place = new
        let isPad = if case .digits = look.rows { true } else { false }
        let sideways = sizes.isSideways
        // Under the emoji, `ABC` and delete stand on no key.
        let isPlain = !isPad && look.page == .emoji
        var fill: UIColor = isPressed ? KeyPaint.pressed : isPlain ? .clear : KeyPaint.key
        var color = KeyPaint.text
        var words: String?
        var size: CGFloat = 18
        var sign: String?
        var name = ""
        var value: String?
        var traits: UIAccessibilityTraits = .keyboardKey
        lift = 0
        under.text = nil

        switch new.kind {
        case .text(let text):
            let isLetter = text.count == 1 && text.first?.isLetter == true
            let isCapital = isLetter && look.shift != .off
            words = isCapital ? text.uppercased() : text
            name = isCapital ? "capital \(text.uppercased())" : text
            if isPad {
                size = sideways ? 20 : 25
                under.text = new.under
                // 1 stands level with the digits that have letters; 0 has the whole key.
                if new.under != nil, text != "0", text.first?.isNumber == true { lift = sideways ? 5.5 : 7 }
            } else if text.count > 1 {
                size = 18
            } else if isLetter {
                size = sideways ? 21 : isCapital ? 22 : 25
                if !isCapital { lift = Self.lift }
            } else {
                size = sideways ? 19 : 22
            }
        case .shift:
            sign = look.shift == .off ? "shift" : look.shift == .once ? "shift.fill" : "capslock.fill"
            if look.shift != .off {
                fill = KeyPaint.shiftKey
                color = KeyPaint.shiftSign
            }
            name = "Shift"
            value = look.shift == .off ? "off" : look.shift == .once ? "on" : "locked"
        case .delete:
            sign = isPressed ? "delete.left.fill" : "delete.left"
            name = "Delete"
        case .space:
            name = "Space"
        case .enter:
            sign = look.enter.symbol
            words = look.enter.title
            name = look.enter.name
            if !look.enter.isEnabled {
                fill = KeyPaint.key
                color = KeyPaint.text.withAlphaComponent(KeyPaint.disabled)
                traits.insert(.notEnabled)
            } else if look.enter.isAccent {
                fill = isPressed ? KeyPaint.accentPressed : KeyPaint.accent
                color = KeyPaint.onAccent
            }
        case .globe:
            sign = "globe"
        case .page(let page):
            switch page {
            case .numbers: (words, name) = ("123", "Numbers")
            case .symbols: (words, name, size) = ("#+=", "Symbols", 14)
            case .letters: (words, name) = ("ABC", "Letters")
            case .emoji: (sign, name) = ("face.smiling", "Emoji")
            }
        }

        // The last row's words and signs sit a little high, as the lower case letters do.
        if !isPad, !isPlain, new.frame.minY > sizes.top + 2.5 * (sizes.key + sizes.rowGap) { lift = Self.lift }

        backgroundColor = fill
        hasEdge = !isPlain
        paintEdge()

        label.isHidden = words == nil
        label.text = words
        label.font = .systemFont(ofSize: size)
        label.textColor = color
        under.isHidden = under.text == nil
        under.textColor = color
        symbol = sign
        icon.isHidden = sign == nil
        icon.image = sign.flatMap {
            UIImage(systemName: $0, withConfiguration: UIImage.SymbolConfiguration(pointSize: 19, weight: .regular))
        }
        icon.tintColor = color

        // The globe is the control above it.
        isAccessibilityElement = new.kind != .globe
        accessibilityLabel = name
        accessibilityValue = value
        accessibilityTraits = traits
        let offers = KeyTable.cells(new, capital: look.shift != .off).dropFirst()
        accessibilityCustomActions = offers.isEmpty ? nil : offers.map { offer in
            UIAccessibilityCustomAction(name: offer) { [weak self] _ in
                self?.onVariant?(offer)
                return true
            }
        }
        setBlank(blank)
        setNeedsLayout()
    }

    /// With Increase Contrast only.
    private func paintEdge() {
        layer.borderWidth = hasEdge && traitCollection.accessibilityContrast == .high ? 1 : 0
        layer.borderColor = KeyPaint.edge.resolvedColor(with: traitCollection).cgColor
    }

    /// The signs fade, not the key.
    private func setBlank(_ blank: Bool) {
        let changes = blank != isBlank
        isBlank = blank
        let apply = { for view in [self.label, self.under, self.icon] { view.alpha = blank ? 0 : 1 } }
        guard changes, window != nil else { return apply() }
        UIView.animate(withDuration: 0.15, delay: 0, options: .beginFromCurrentState, animations: apply)
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        label.frame = bounds.insetBy(dx: 1, dy: 0).offsetBy(dx: 0, dy: -lift)
        // A key is 32 high sideways, too low for the upright place.
        let isLow = shown?.sizes.isSideways == true
        under.font = .systemFont(ofSize: isLow ? 8 : 10, weight: .medium)
        under.frame = isLow
            ? CGRect(x: 0, y: bounds.maxY - 11, width: bounds.width, height: 10)
            : CGRect(x: 0, y: bounds.midY + 5, width: bounds.width, height: 14)
        icon.frame = bounds.offsetBy(dx: 0, dy: -lift)
    }

    override func accessibilityActivate() -> Bool { onActivate?(place) ?? false }
}
