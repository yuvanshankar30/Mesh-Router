import UIKit

/// Dictation over the keys: listening and writing, or the card of a message.
final class VoiceArea: UIView {
    var onAction: ((KeyboardAction) -> Void)?

    private let work = UIView()
    private let level = LevelView()
    private let cancel = KeyButton("Cancel", color: Palette.quiet, label: "Cancel dictation")
    private let done = KeyButton(
        "Done", symbol: "checkmark", color: Palette.hero, words: Palette.onHero,
        hint: "Stops listening and writes it down")
    private let busy = FaceView()
    private let spinner = UIActivityIndicatorView(style: .medium)

    private let card = UIView()
    private let scroll = UIScrollView()
    private let text = UILabel()
    private let grey = KeyButton("", color: Palette.inner)
    private let main = KeyButton("", color: Palette.accent, words: Palette.onAccent)

    private var notice: KeyboardNotice?

    init() {
        super.init(frame: .zero)
        done.raised = true
        busy.raised = true
        cancel.outlined = true
        text.textColor = Palette.text
        text.numberOfLines = 0
        card.backgroundColor = Palette.card
        card.layer.cornerRadius = 24
        card.layer.cornerCurve = .continuous
        busy.backgroundColor = Palette.hero
        busy.layer.cornerRadius = 32
        busy.isAccessibilityElement = true
        busy.accessibilityLabel = "Writing"
        busy.accessibilityValue = "busy"
        spinner.color = Palette.onHero
        spinner.isAccessibilityElement = false
        for button in [grey, main] { button.side = 16 }

        busy.addSubview(spinner)
        [level, cancel, done, busy].forEach(work.addSubview)
        scroll.addSubview(text)
        [scroll, grey, main].forEach(card.addSubview)
        [work, card].forEach(addSubview)
        for view in [work, card] {
            view.alpha = 0
            view.isUserInteractionEnabled = false
        }

        on(cancel) { $0.onAction?(.cancel) }
        on(done) { $0.onAction?(.done) }
        on(main) { $0.press($0.notice?.buttons.last) }
        on(grey) { $0.press($0.notice?.buttons.first) }
        scaleFonts(traitCollection)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    private func on(_ button: KeyButton, _ action: @escaping (VoiceArea) -> Void) {
        button.addAction(
            UIAction { [weak self] _ in
                if let self { action(self) }
            }, for: .touchUpInside)
    }

    private func press(_ button: KeyboardButton?) {
        if let button { onAction?(button.action) }
    }

    private var textFont = UIFont.systemFont(ofSize: 16)
    private var lineHeight: CGFloat = 22

    func scaleFonts(_ traits: UITraitCollection) {
        done.setFont(TextScale.font(20, .semibold, traits), symbol: TextScale.font(22, .semibold, traits))
        for button in [cancel, grey, main] { button.setFont(TextScale.font(16, .medium, traits)) }
        textFont = TextScale.font(16, .regular, traits, upTo: .accessibilityLarge)
        lineHeight = TextScale.points(22, traits, upTo: .accessibilityLarge)
        if let notice { text.attributedText = styled(notice.text) }
        setNeedsLayout()
    }

    /// What fades out keeps its words meanwhile.
    func show(_ state: KeyboardState, notice new: KeyboardNotice?, animated: Bool) {
        let isIdle = state.phase == .idle
        let listening = state.phase == .listening
        let writing = !isIdle && !listening && state.phase != .starting
        if listening { level.hear(state.level) }
        level.isRunning = listening
        if !isIdle {
            cancel.accessibilityHint = writing ? "Nothing is inserted" : "Deletes the recording"
            done.isEnabled = listening
        }
        if writing, !spinner.isAnimating {
            spinner.startAnimating()
            // A short wait shows no spinner.
            let late = CABasicAnimation(keyPath: "opacity")
            late.fromValue = 0
            late.toValue = 0
            late.duration = 0.3
            spinner.layer.add(late, forKey: "late")
        } else if !writing {
            spinner.stopAnimating()
        }
        let showsCard = isIdle && new?.isNote == false
        if showsCard, let new, new != notice {
            notice = new
            text.attributedText = styled(new.text)
            scroll.contentOffset = .zero
            grey.title = new.buttons.first?.title
            grey.accessibilityHint = new.buttons.first?.action == .discard ? "Deletes the recording" : nil
            main.title = new.buttons.last?.title
            grey.isHidden = new.buttons.count < 2
            main.isHidden = new.buttons.isEmpty
            setNeedsLayout()
            layoutIfNeeded()
        }
        if showsCard, card.alpha == 0 { scroll.contentOffset = .zero }
        // Done and the writing box take turns in one place.
        done.setShown(!writing, animated: animated && !isIdle)
        busy.setShown(writing, animated: animated && !isIdle)
        work.setShown(!isIdle, animated: animated)
        card.setShown(showsCard, animated: animated)
    }

    private func styled(_ words: String) -> NSAttributedString {
        let style = NSMutableParagraphStyle()
        style.minimumLineHeight = lineHeight
        style.maximumLineHeight = lineHeight
        return NSAttributedString(
            string: words,
            attributes: [
                .font: textFont, .paragraphStyle: style, .foregroundColor: Palette.text,
                .baselineOffset: (lineHeight - textFont.lineHeight) / 2,
            ])
    }

    private func textHeight(width: CGFloat) -> CGFloat {
        let box = CGSize(width: max(1, width), height: .infinity)
        let words = text.attributedText ?? NSAttributedString()
        return ceil(words.boundingRect(with: box, options: .usesLineFragmentOrigin, context: nil).height)
    }

    private func buttonWidth(_ button: KeyButton) -> CGFloat { max(110, button.naturalWidth) }

    override func layoutSubviews() {
        super.layoutSubviews()
        let sizes = KeySizes(width: bounds.width)
        let area = CGRect(
            x: sizes.side, y: sizes.top, width: max(0, bounds.width - 2 * sizes.side),
            height: max(0, bounds.height - sizes.top - sizes.bottom))
        work.frame = area
        layoutWork(area.size, sideways: sizes.isSideways)
        layoutCard(area, sideways: sizes.isSideways)
    }

    private func layoutWork(_ size: CGSize, sideways: Bool) {
        if sideways {
            let y = (size.height - 64) / 2
            cancel.frame = CGRect(x: 0, y: y, width: 110, height: 64)
            done.frame = CGRect(x: size.width - 200, y: y, width: 200, height: 64)
            level.frame = CGRect(x: 122, y: y, width: max(0, size.width - 334), height: 64)
        } else {
            let top = (size.height - 148) / 2
            level.frame = CGRect(x: 0, y: top, width: size.width, height: 72)
            cancel.frame = CGRect(x: 0, y: top + 84, width: 110, height: 64)
            done.frame = CGRect(x: 116, y: top + 84, width: max(0, size.width - 116), height: 64)
        }
        busy.frame = done.frame
        spinner.center = CGPoint(x: busy.bounds.midX, y: busy.bounds.midY)
    }

    private func layoutCard(_ area: CGRect, sideways: Bool) {
        guard let notice else { return }
        let buttons = notice.buttons.count
        let greyWidth = buttons > 1 ? buttonWidth(grey) : 0
        let mainWidth = buttons > 0 ? buttonWidth(main) : 0
        // Sideways the buttons stand beside the words.
        let beside = sideways && buttons > 0 ? mainWidth + greyWidth + CGFloat(buttons) * 6 : 0
        let textWidth = area.width - 28 - beside
        let words = textHeight(width: textWidth)
        let under: CGFloat = buttons == 0 || sideways ? 24 : 72
        let height = min(area.height, max(124, words + under))
        card.frame = CGRect(x: area.minX, y: area.minY + (area.height - height) / 2, width: area.width, height: height)

        let centred = buttons == 0 || sideways
        let shown = min(words, height - (centred ? 16 : 72))
        let y = centred ? (height - shown) / 2 : max(12, (height - 60 - shown) / 2)
        scroll.frame = CGRect(x: 14, y: y, width: textWidth, height: shown)
        text.frame = CGRect(x: 0, y: 0, width: textWidth, height: words)
        scroll.contentSize = text.frame.size

        guard buttons > 0 else { return }
        let top = sideways ? (height - 44) / 2 : height - 52
        let start = sideways ? area.width - 8 - mainWidth : 8 + (greyWidth > 0 ? greyWidth + 6 : 0)
        main.frame = CGRect(x: start, y: top, width: max(0, area.width - 8 - start), height: 44)
        grey.frame = CGRect(x: start - 6 - greyWidth, y: top, width: greyWidth, height: 44)
    }
}
