import UIKit

/// The app's waveform: 64 bars, the newest at the right. Draws again only while it runs.
final class LevelView: UIView {
    private static let count = 64
    private static let easing = 0.1

    private(set) var bars = [Double](repeating: 0, count: count)
    private var from = [Double](repeating: 0, count: count)
    private var changedAt: CFTimeInterval = 0
    private var loudest = 0.0
    private var link: CADisplayLink?
    /// Reduce Motion. A test sets its own, because some Macs have it on.
    var isCalm = { UIAccessibility.isReduceMotionEnabled }
    private var calm: Bool { isCalm() }

    var isRunning = false {
        didSet {
            guard isRunning != oldValue else { return }
            loudest = 0
            bars = bars.map { _ in 0 }
            from = bars
            setNeedsDisplay()
            updateLink()
        }
    }

    init() {
        super.init(frame: .zero)
        isOpaque = false
        backgroundColor = .clear
        contentMode = .redraw
        isUserInteractionEnabled = false
        accessibilityElementsHidden = true
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    func hear(_ level: Double) { loudest = max(loudest, min(1, level)) }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        updateLink()
    }

    private func updateLink() {
        let wanted = isRunning && window != nil
        guard wanted != (link != nil) else { return }
        link?.invalidate()
        link = wanted ? CADisplayLink(target: self, selector: #selector(frame(_:))) : nil
        link?.preferredFrameRateRange = CAFrameRateRange(minimum: 30, maximum: 60, preferred: 60)
        link?.add(to: .main, forMode: .common)
    }

    @objc private func frame(_ link: CADisplayLink) { step(at: link.timestamp) }

    /// One new bar every 80 ms, the loudest since the last. With Reduce Motion four a second.
    func step(at time: CFTimeInterval) {
        if time - changedAt >= (calm ? 0.25 : 0.08) {
            from = bars.indices.map { shown($0, at: time) }
            bars = bars.dropFirst() + [loudest]
            loudest = 0
            changedAt = time
            setNeedsDisplay()
        } else if !calm {
            setNeedsDisplay()
        }
        drawnAt = time
    }
    private var drawnAt: CFTimeInterval = 0

    private func shown(_ bar: Int, at time: CFTimeInterval) -> Double {
        let left = 1 - min(1, max(0, (time - changedAt) / Self.easing))
        return calm ? bars[bar] : bars[bar] + (from[bar] - bars[bar]) * left * left
    }

    override func draw(_ rect: CGRect) {
        let step = (bounds.width - 2) / CGFloat(Self.count - 1)
        for bar in bars.indices {
            let level = isRunning ? shown(bar, at: drawnAt) : 0
            let height = 2 + max(0, bounds.height - 22) * level
            Palette.text.withAlphaComponent(0.22 + 0.78 * level).setFill()
            let frame = CGRect(x: CGFloat(bar) * step, y: bounds.midY - height / 2, width: 2, height: height)
            UIBezierPath(roundedRect: frame, cornerRadius: 1).fill()
        }
    }
}
