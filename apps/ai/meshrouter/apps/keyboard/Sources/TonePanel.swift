import UIKit

/// The six tones, over the keys.
final class TonePanel: UIView {
    var onChoose: ((Tone) -> Void)?

    private(set) var choices = Tone.allCases.map { _ in KeyButton("", place: .farRight) }

    init() {
        super.init(frame: .zero)
        for (choice, tone) in zip(choices, Tone.allCases) {
            choice.title = tone.title
            choice.corner = 16
            choice.addAction(UIAction { [weak self] _ in self?.onChoose?(tone) }, for: .touchUpInside)
            addSubview(choice)
        }
        scaleFonts(traitCollection)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    func scaleFonts(_ traits: UITraitCollection) {
        for choice in choices {
            choice.setFont(
                TextScale.font(16, .medium, traits), symbol: TextScale.font(16, .semibold, traits), lines: 2)
        }
    }

    func show(_ chosen: Tone) {
        for (choice, tone) in zip(choices, Tone.allCases) {
            choice.symbol = tone == chosen ? "checkmark" : nil
            choice.traits = tone == chosen ? [.button, .selected] : .button
        }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let sizes = KeySizes(width: bounds.width)
        // Sideways three rows would be too low to hit.
        let columns = sizes.isSideways ? 3 : 2
        let rows = choices.count / columns
        let width = (bounds.width - 2 * sizes.side - CGFloat(columns - 1) * 6) / CGFloat(columns)
        let height = (bounds.height - sizes.top - sizes.bottom - CGFloat(rows - 1) * 6) / CGFloat(rows)
        for (index, choice) in choices.enumerated() {
            choice.frame = CGRect(
                x: sizes.side + CGFloat(index % columns) * (width + 6),
                y: sizes.top + CGFloat(index / columns) * (height + 6), width: max(0, width), height: max(0, height))
        }
    }
}
