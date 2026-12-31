import UIKit

/// The six tones, over the keys. Those that don't work now are dimmed, and a note under them says why.
final class TonePanel: UIView {
    var onChoose: ((Tone) -> Void)?

    private(set) var choices = Tone.allCases.map { _ in KeyButton("", place: .farRight) }
    private let note = UILabel()
    private var noteFont: CGFloat = 12
    /// Two lines of words, and never too low to hit.
    private var lowest: CGFloat = 44

    init() {
        super.init(frame: .zero)
        for (choice, tone) in zip(choices, Tone.allCases) {
            choice.title = tone.title
            choice.corner = 16
            choice.addAction(UIAction { [weak self] _ in self?.onChoose?(tone) }, for: .touchUpInside)
            addSubview(choice)
        }
        note.textColor = Palette.text.withAlphaComponent(0.65)
        note.numberOfLines = 0
        note.isHidden = true
        addSubview(note)
        scaleFonts(traitCollection)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    func scaleFonts(_ traits: UITraitCollection) {
        for choice in choices {
            choice.setFont(
                TextScale.font(16, .medium, traits), symbol: TextScale.font(16, .semibold, traits), lines: 2)
        }
        noteFont = TextScale.points(12, traits)
        lowest = max(44, ceil(2 * TextScale.font(16, .medium, traits).lineHeight) + 4)
        setNeedsLayout()
    }

    /// The saved tone keeps its mark, also when it doesn't work now.
    func show(_ state: KeyboardState) {
        for (choice, tone) in zip(choices, Tone.allCases) {
            choice.symbol = tone == state.tone ? "checkmark" : nil
            choice.traits = tone == state.tone ? [.button, .selected] : .button
            let need = state.need(of: tone)
            choice.isEnabled = need == nil
            choice.accessibilityValue = need.map { "Needs \($0)" }
        }
        guard note.text != state.tonesNote else { return }
        note.text = state.tonesNote
        note.isHidden = note.text == nil
        setNeedsLayout()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let sizes = KeySizes(width: bounds.width)
        // Sideways three rows would be too low to hit.
        let columns = sizes.isSideways ? 3 : 2
        let rows = choices.count / columns
        let width = (bounds.width - 2 * sizes.side - CGFloat(columns - 1) * 6) / CGFloat(columns)
        let room = bounds.height - sizes.top - sizes.bottom - CGFloat(rows - 1) * 6
        var taken: CGFloat = 0
        if !note.isHidden {
            let limit = CGSize(width: bounds.width - 2 * sizes.side - 16, height: room - CGFloat(rows) * lowest - 6)
            var size = noteFont
            var words: CGFloat
            repeat {
                note.font = .systemFont(ofSize: size)
                words = ceil(note.sizeThatFits(CGSize(width: limit.width, height: .infinity)).height)
                size -= 0.5
            } while words > limit.height && size >= 9
            taken = words + 6
            note.frame = CGRect(x: sizes.side + 8, y: bounds.height - sizes.bottom - words, width: limit.width, height: words)
        }
        let height = (room - taken) / CGFloat(rows)
        for (index, choice) in choices.enumerated() {
            choice.frame = CGRect(
                x: sizes.side + CGFloat(index % columns) * (width + 6),
                y: sizes.top + CGFloat(index / columns) * (height + 6), width: max(0, width), height: max(0, height))
        }
    }
}
