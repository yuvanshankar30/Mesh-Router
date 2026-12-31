import UIKit

/// The pressed key grown upward: its sign large, above the finger.
final class KeyBubble: UIView {
    private let shape = CAShapeLayer()
    private let label = UILabel()
    /// The wide top with the sign, and the key under it, in the surface's coordinates.
    private(set) var head = CGRect.zero
    private(set) var key = CGRect.zero
    var title: String? { label.text }

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        accessibilityElementsHidden = true
        shape.lineWidth = 1
        shape.shadowColor = UIColor.black.cgColor
        shape.shadowRadius = 6
        shape.shadowOffset = CGSize(width: 0, height: 2)
        layer.addSublayer(shape)
        label.textAlignment = .center
        label.adjustsFontSizeToFitWidth = true
        label.minimumScaleFactor = 0.5
        addSubview(label)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    func show(_ text: String, key newKey: CGRect, head newHead: CGRect, sideways: Bool) {
        head = newHead
        key = newKey
        frame = head.union(key)
        let path = Self.outline(
            head: head.offsetBy(dx: -frame.minX, dy: -frame.minY), key: key.offsetBy(dx: -frame.minX, dy: -frame.minY))
        shape.path = path.cgPath
        shape.shadowPath = path.cgPath
        let dark = traitCollection.userInterfaceStyle == .dark
        shape.fillColor = KeyPaint.bubble.resolvedColor(with: traitCollection).cgColor
        shape.strokeColor = traitCollection.accessibilityContrast == .high
            ? KeyPaint.edge.resolvedColor(with: traitCollection).cgColor : nil
        shape.shadowOpacity = dark ? 0.5 : 0.25
        label.text = text
        label.font = .systemFont(ofSize: sideways ? 30 : 36)
        label.textColor = KeyPaint.text
        label.frame = head.offsetBy(dx: -frame.minX, dy: -frame.minY).insetBy(dx: 2, dy: 0)
    }

    /// The head, a neck curving in to the key, and the key, as one shape.
    static func outline(head: CGRect, key: CGRect) -> UIBezierPath {
        let round: CGFloat = 12
        let corner: CGFloat = 8
        let top = head.maxY - 8
        let bottom = key.minY + 8
        let middle = (top + bottom) / 2
        let path = UIBezierPath()
        path.move(to: CGPoint(x: key.minX, y: key.maxY - corner))
        path.addLine(to: CGPoint(x: key.minX, y: bottom))
        path.addCurve(
            to: CGPoint(x: head.minX, y: top), controlPoint1: CGPoint(x: key.minX, y: middle),
            controlPoint2: CGPoint(x: head.minX, y: middle))
        path.addLine(to: CGPoint(x: head.minX, y: head.minY + round))
        path.addQuadCurve(to: CGPoint(x: head.minX + round, y: head.minY), controlPoint: head.origin)
        path.addLine(to: CGPoint(x: head.maxX - round, y: head.minY))
        path.addQuadCurve(to: CGPoint(x: head.maxX, y: head.minY + round), controlPoint: CGPoint(x: head.maxX, y: head.minY))
        path.addLine(to: CGPoint(x: head.maxX, y: top))
        path.addCurve(
            to: CGPoint(x: key.maxX, y: bottom), controlPoint1: CGPoint(x: head.maxX, y: middle),
            controlPoint2: CGPoint(x: key.maxX, y: middle))
        path.addLine(to: CGPoint(x: key.maxX, y: key.maxY - corner))
        path.addQuadCurve(to: CGPoint(x: key.maxX - corner, y: key.maxY), controlPoint: CGPoint(x: key.maxX, y: key.maxY))
        path.addLine(to: CGPoint(x: key.minX + corner, y: key.maxY))
        path.addQuadCurve(to: CGPoint(x: key.minX, y: key.maxY - corner), controlPoint: CGPoint(x: key.minX, y: key.maxY))
        path.close()
        return path
    }
}

/// The row a held key opens. The one under the finger is filled.
final class AccentRow: UIView {
    private(set) var cells: [UILabel] = []
    private let picked = UIView()
    private(set) var pickedIndex = 0

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        accessibilityElementsHidden = true
        layer.cornerRadius = 10
        layer.cornerCurve = .continuous
        layer.shadowColor = UIColor.black.cgColor
        layer.shadowRadius = 6
        layer.shadowOffset = CGSize(width: 0, height: 3)
        picked.layer.cornerRadius = 7
        picked.layer.cornerCurve = .continuous
        addSubview(picked)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    func show(_ signs: [String], frames: [CGRect], picked index: Int, sideways: Bool) {
        frame = frames.dropFirst().reduce(frames.first ?? .zero) { $0.union($1) }
        while cells.count < signs.count {
            let label = UILabel()
            label.textAlignment = .center
            label.adjustsFontSizeToFitWidth = true
            label.minimumScaleFactor = 0.6
            addSubview(label)
            cells.append(label)
        }
        pickedIndex = index
        for (position, label) in cells.enumerated() {
            let shown = position < signs.count && position < frames.count
            label.isHidden = !shown
            guard shown else { continue }
            label.text = signs[position]
            label.font = .systemFont(ofSize: signs[position].count > 1 ? 17 : sideways ? 20 : 22)
            label.textColor = position == index ? KeyPaint.onAccent : KeyPaint.text
            label.frame = frames[position].offsetBy(dx: -frame.minX, dy: -frame.minY)
        }
        if index < frames.count {
            picked.frame = frames[index].offsetBy(dx: -frame.minX, dy: -frame.minY).insetBy(dx: 1, dy: 3)
        }
        picked.backgroundColor = KeyPaint.accent
        backgroundColor = KeyPaint.bubble
        let dark = traitCollection.userInterfaceStyle == .dark
        layer.shadowOpacity = dark ? 0.5 : 0.25
        layer.shadowPath = UIBezierPath(roundedRect: bounds, cornerRadius: 10).cgPath
        layer.borderWidth = traitCollection.accessibilityContrast == .high ? 1 : 0
        layer.borderColor = KeyPaint.edge.resolvedColor(with: traitCollection).cgColor
    }
}
