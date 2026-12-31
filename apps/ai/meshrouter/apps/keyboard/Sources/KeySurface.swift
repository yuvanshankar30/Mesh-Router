import UIKit

/// The keys under the bar: one surface for every finger, with the keys, their pop-ups and the emoji page on
/// it. `KeyTable` says where the keys are and `TouchTracker` what the fingers mean; this only draws and passes on.
final class KeySurface: UIView, KeyArea {
    var onEvent: ((KeyEvent) -> Void)?
    var onTouch: ((KeyKind) -> Void)?
    var onLetters: (([KeyFrame]) -> Void)?
    var globe: UIControl { globeKey }

    private(set) var look = KeyLook()
    private(set) var table: KeyTable?
    /// Made once and used again: the first `table.places.count` show.
    private(set) var faces: [KeyFace] = []
    let bubble = KeyBubble()
    let accents = AccentRow()
    /// The line behind a swiping finger.
    let trail = CAShapeLayer()
    private let trailView = UIView()
    /// Made when first asked for.
    private(set) var emoji: EmojiPage?

    private let tracker = TouchTracker()
    private let globeKey = UIButton(type: .custom)
    private let defaults: UserDefaults
    private var drawing = TouchTracker.Drawing()
    private var link: CADisplayLink?
    private var sentLetters: [CGRect] = []
    private var isGlobeDown = false
    /// The clock of the touches. A test sets its own.
    var now: () -> TimeInterval = { ProcessInfo.processInfo.systemUptime }
    var isTicking: Bool { link != nil }

    /// `defaults` keeps the recent emoji and their skin tones.
    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        super.init(frame: .zero)
        backgroundColor = KeyPaint.back
        // Nothing here may fall back to the system's blue.
        tintColor = KeyPaint.text
        isMultipleTouchEnabled = true
        // Pop-ups draw over the bar.
        clipsToBounds = false

        trail.fillColor = nil
        trail.lineWidth = 6
        trail.lineCap = .round
        trail.lineJoin = .round
        trailView.isUserInteractionEnabled = false
        trailView.layer.addSublayer(trail)
        globeKey.isHidden = true
        globeKey.accessibilityLabel = "Next keyboard"
        globeKey.accessibilityTraits = .keyboardKey
        globeKey.addAction(
            UIAction { [weak self] _ in
                self?.onTouch?(.globe)
                self?.pressGlobe(true)
            }, for: .touchDown)
        globeKey.addAction(UIAction { [weak self] _ in self?.pressGlobe(true) }, for: .touchDragEnter)
        globeKey.addAction(
            UIAction { [weak self] _ in self?.pressGlobe(false) },
            for: [.touchUpInside, .touchUpOutside, .touchCancel, .touchDragExit])
        bubble.isHidden = true
        accents.isHidden = true
        for view in [trailView, globeKey, bubble, accents] { addSubview(view) }

        tracker.onEvent = { [weak self] in self?.onEvent?($0) }
        tracker.onTouch = { [weak self] in self?.onTouch?($0) }
        registerForTraitChanges([UITraitUserInterfaceStyle.self, UITraitAccessibilityContrast.self]) {
            (view: Self, _) in view.redraw()
        }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    // MARK: KeyArea

    func show(_ new: KeyLook) {
        guard new != look else { return }
        let old = look
        look = new
        tracker.look = new
        guard bounds.width > 0 else { return setNeedsLayout() }
        if table == nil || (old.page, old.rows, old.hasGlobe) != (new.page, new.rows, new.hasGlobe) {
            rebuild()
        } else {
            redraw()
        }
    }

    func cancelTouches() {
        tracker.cancelAll()
        emoji?.hideTones()
        isGlobeDown = false
        refresh()
    }

    func freeMemory() {
        guard let page = emoji, page.isHidden else { return }
        page.removeFromSuperview()
        emoji = nil
    }

    /// The recent emoji were cleared.
    func reloadEmoji() {
        if let emoji, !emoji.isHidden { emoji.open() }
    }

    // MARK: Keys

    override func layoutSubviews() {
        super.layoutSubviews()
        if bounds.width > 0, table?.sizes.width != bounds.width { rebuild() }
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        // No finger is left on a keyboard that has gone, and no display link keeps it alive.
        if window == nil { cancelTouches() }
    }

    /// The row of skin tones may reach above the keys.
    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        if let page = emoji, !page.isHidden, !page.toneRow.isHidden, page.toneRow.frame.contains(point) { return true }
        return super.point(inside: point, with: event)
    }

    /// Other keys, at once: changing pages has no animation.
    private func rebuild() {
        guard bounds.width > 0 else { return }
        let table = KeyTable(look: look, width: bounds.width)
        self.table = table
        tracker.table = table
        UIView.performWithoutAnimation {
            while faces.count < table.places.count {
                let face = KeyFace(frame: .zero)
                face.onActivate = { [weak self] in self?.activate($0) ?? false }
                face.onVariant = { [weak self] in self?.pickVariant($0) }
                insertSubview(face, at: faces.count)
                faces.append(face)
            }
            for (index, face) in faces.enumerated() {
                face.isHidden = index >= table.places.count
                if !face.isHidden { face.frame = table.places[index].frame }
            }
            trailView.frame = bounds
            placeGlobe(table)
            showEmoji(table)
            redraw()
            for face in faces { face.layoutIfNeeded() }
        }
        let letters = table.letters
        guard !letters.isEmpty, letters.map(\.frame) != sentLetters else { return }
        sentLetters = letters.map(\.frame)
        onLetters?(letters)
    }

    private func placeGlobe(_ table: KeyTable) {
        let place = table.places.first { $0.kind == .globe }
        globeKey.isHidden = place == nil
        // Half of each gap is its own too.
        if let place {
            globeKey.frame = place.frame.insetBy(dx: -table.sizes.columnGap / 2, dy: -table.sizes.rowGap / 2)
        }
    }

    private func pressGlobe(_ down: Bool) {
        isGlobeDown = down
        redraw()
    }

    private func showEmoji(_ table: KeyTable) {
        guard look.page == .emoji, !table.isPad else {
            emoji?.isHidden = true
            emoji?.hideTones()
            return
        }
        let page = emoji ?? makeEmoji()
        page.place(table)
        guard page.isHidden else { return }
        page.isHidden = false
        page.open()
    }

    private func makeEmoji() -> EmojiPage {
        let page = EmojiPage(defaults: defaults)
        page.isHidden = true
        page.onTouch = { [weak self] in self?.onTouch?($0) }
        page.onPick = { [weak self] text in
            guard let self else { return }
            // A held delete goes first.
            tracker.commitAll(at: now())
            onEvent?(.emoji(text))
            refresh()
        }
        insertSubview(page, aboveSubview: trailView)
        emoji = page
        return page
    }

    // MARK: Fingers

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
        // A touch on the emoji grid comes up here too, and is the grid's.
        for touch in touches.sorted(by: { $0.timestamp < $1.timestamp }) where touch.view === self {
            touchDown(Self.id(touch), at: touch.location(in: self), time: touch.timestamp)
        }
    }

    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent?) {
        for touch in touches {
            // Every sample the screen took, for the shape of a swipe.
            for sample in event?.coalescedTouches(for: touch) ?? [touch] {
                touchMove(Self.id(touch), to: sample.location(in: self), time: sample.timestamp)
            }
        }
    }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) {
        for touch in touches.sorted(by: { $0.timestamp < $1.timestamp }) {
            touchUp(Self.id(touch), at: touch.location(in: self), time: touch.timestamp)
        }
    }

    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent?) {
        for touch in touches { touchCancel(Self.id(touch)) }
    }

    private static func id(_ touch: UITouch) -> Int { ObjectIdentifier(touch).hashValue }

    func touchDown(_ id: Int, at point: CGPoint, time: TimeInterval) {
        tracker.down(id, at: point, time: time)
        refresh(at: time)
    }

    func touchMove(_ id: Int, to point: CGPoint, time: TimeInterval) {
        tracker.move(id, to: point, time: time)
        refresh(at: time)
    }

    func touchUp(_ id: Int, at point: CGPoint, time: TimeInterval) {
        tracker.up(id, at: point, time: time)
        refresh(at: time)
    }

    func touchCancel(_ id: Int) {
        tracker.cancel(id)
        refresh()
    }

    /// Time passing under a held finger.
    func tick(at time: TimeInterval) {
        tracker.tick(time)
        refresh(at: time)
    }

    @objc private func step(_ link: CADisplayLink) { tick(at: now()) }

    // MARK: VoiceOver

    private func activate(_ place: KeyPlace) -> Bool {
        let events: [KeyEvent]
        switch place.kind {
        case .shift: events = [.shiftDown, .shiftUp]
        case .delete: events = [.delete(.character)]
        case .space: events = [.space]
        case .enter: events = look.enter.isEnabled ? [.enter] : []
        case .page(let page): events = [.page(page)]
        case .text(let text): events = [.text(text, at: CGPoint(x: place.frame.midX, y: place.frame.midY))]
        case .globe: return false
        }
        if !events.isEmpty { send(events, from: place.kind) }
        return true
    }

    private func pickVariant(_ text: String) { send([.variant(text)], from: .text(text)) }

    private func send(_ events: [KeyEvent], from key: KeyKind) {
        onTouch?(key)
        tracker.commitAll(at: now())
        for event in events { onEvent?(event) }
        refresh()
    }

    // MARK: Drawing

    /// What the fingers are doing now. A display link runs only while one is down.
    private func refresh(at time: TimeInterval? = nil) {
        let old = drawing
        drawing = tracker.drawing(at: time ?? now())
        if old.pressed != drawing.pressed || old.isTrackpad != drawing.isTrackpad { drawFaces() }
        if old.bubble != drawing.bubble { drawBubble() }
        if old.accents != drawing.accents { drawAccents() }
        if old.trail != drawing.trail { drawTrail() }
        if tracker.needsTicks, link == nil {
            let link = CADisplayLink(target: self, selector: #selector(step(_:)))
            link.add(to: .main, forMode: .common)
            self.link = link
        } else if !tracker.needsTicks {
            link?.invalidate()
            link = nil
        }
    }

    /// Everything again, after another look or other colours.
    private func redraw() {
        drawFaces()
        drawBubble()
        drawAccents()
        drawTrail()
    }

    private func drawFaces() {
        guard let table else { return }
        for (face, place) in zip(faces, table.places) {
            let isPressed = drawing.pressed.contains(place) || place.kind == .globe && isGlobeDown
            face.show(place, look: look, sizes: table.sizes, isPressed: isPressed, isBlank: drawing.isTrackpad)
        }
    }

    private func drawBubble() {
        guard let table, let place = drawing.bubble, case .text(let text) = place.kind else {
            bubble.isHidden = true
            return
        }
        let isCapital = look.shift != .off && text.count == 1
        bubble.show(
            isCapital ? text.uppercased() : text, key: place.frame, head: table.bubbleHead(place.frame),
            sideways: table.sizes.isSideways)
        bubble.isHidden = false
    }

    private func drawAccents() {
        guard let table, let row = drawing.accents else {
            accents.isHidden = true
            return
        }
        accents.show(row.cells, frames: row.frames, picked: row.picked, sideways: table.sizes.isSideways)
        accents.isHidden = false
    }

    private func drawTrail() {
        let path = UIBezierPath()
        if drawing.trail.count > 1 {
            path.move(to: drawing.trail[0])
            for point in drawing.trail.dropFirst() { path.addLine(to: point) }
        }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        trail.strokeColor = KeyPaint.trail.resolvedColor(with: traitCollection).cgColor
        trail.path = path.isEmpty ? nil : path.cgPath
        CATransaction.commit()
    }
}
