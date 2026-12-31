import CoreText
import UIKit

/// The emoji page: a grid that scrolls sideways, and under it a sign for each group. `ABC` and delete in that
/// row are the surface's own keys, so this view lets their touches through.
final class EmojiPage: UIView, UICollectionViewDataSource, UICollectionViewDelegateFlowLayout {
    static let recentKey = TypingStore.recentEmoji
    /// The plain emoji to the tone last picked for it.
    static let tonesKey = TypingStore.emojiTones
    static let recentLimit = 30

    /// The signs under the grid: an SF Symbol and what VoiceOver calls it. Recent first.
    private static let marks: [(symbol: String, name: String)] = [
        ("clock", "Recent"), ("face.smiling", "Smileys and People"), ("pawprint", "Animals and Nature"),
        ("fork.knife", "Food and Drink"), ("soccerball", "Activity"), ("car", "Travel and Places"),
        ("lightbulb", "Objects"), ("number", "Symbols"), ("flag", "Flags"),
    ]

    /// The emoji of each sign after recent, without those this phone's font can't draw as one.
    nonisolated static let groups: [[String]] = {
        let newer = Set(EmojiList.newer.split(whereSeparator: \.isWhitespace).map(String.init))
        return EmojiList.groups.map { group in
            group.split(whereSeparator: \.isWhitespace).map(String.init).filter { !newer.contains($0) || draws($0) }
        }
    }()

    /// Emoji with skin tones: the plain one to its five.
    nonisolated static let tones: [String: [String]] = Dictionary(
        uniqueKeysWithValues: EmojiList.tones.split(separator: "\n").map { line in
            let all = line.split(separator: " ").map(String.init)
            return (all[0], Array(all.dropFirst()))
        })

    /// A toned emoji back to the plain one.
    nonisolated private static let plain: [String: String] = Dictionary(
        tones.flatMap { plain, toned in toned.map { ($0, plain) } }, uniquingKeysWith: { first, _ in first })

    /// Reads the lists before the page is first opened, which would wait for them.
    static func warm() {
        Task.detached(priority: .utility) { _ = (groups.count, plain.count) }
    }

    nonisolated static func draws(_ emoji: String) -> Bool {
        let font = CTFontCreateWithName("AppleColorEmoji" as CFString, 30, nil)
        let line = CTLineCreateWithAttributedString(
            NSAttributedString(string: emoji, attributes: [kCTFontAttributeName as NSAttributedString.Key: font]))
        let runs = CTLineGetGlyphRuns(line) as NSArray
        // One glyph, from the emoji font: a missing sign comes apart or falls back to another.
        guard runs.count == 1, let run = runs.firstObject, CTRunGetGlyphCount(run as! CTRun) == 1,
            let used = (CTRunGetAttributes(run as! CTRun) as NSDictionary)[kCTFontAttributeName]
        else { return false }
        return CTFontCopyPostScriptName(used as! CTFont) as String == "AppleColorEmoji"
    }

    var onPick: ((String) -> Void)?
    /// A finger landed on an emoji or a sign: time for the click.
    var onTouch: ((KeyKind) -> Void)?

    private let defaults: UserDefaults
    private let layout = UICollectionViewFlowLayout()
    private(set) lazy var grid = UICollectionView(frame: .zero, collectionViewLayout: layout)
    private(set) var signs: [UIButton] = []
    private let underSign = UIView()
    /// The group whose sign is marked.
    private(set) var group = 1
    /// The row of six that a held emoji opens.
    let toneRow = UIView()
    private(set) var toneChoices: [UIButton] = []
    private var toneOf = ""
    private var highlighted: Int?
    /// The recents as they were when the page opened: they don't move under the finger.
    private(set) var shownRecent: [String] = []
    /// Where the surface's own keys are.
    private var holes: [CGRect] = []
    private var sizes = KeySizes(width: 402)

    init(defaults: UserDefaults) {
        self.defaults = defaults
        super.init(frame: .zero)
        layout.scrollDirection = .horizontal
        layout.minimumLineSpacing = 0
        layout.minimumInteritemSpacing = 0
        grid.backgroundColor = .clear
        grid.showsHorizontalScrollIndicator = false
        grid.alwaysBounceHorizontal = true
        grid.dataSource = self
        grid.delegate = self
        grid.register(Cell.self, forCellWithReuseIdentifier: "emoji")
        addSubview(grid)
        let hold = UILongPressGestureRecognizer(target: self, action: #selector(held(_:)))
        hold.minimumPressDuration = 0.4
        grid.addGestureRecognizer(hold)

        underSign.isUserInteractionEnabled = false
        underSign.backgroundColor = KeyPaint.mark
        addSubview(underSign)
        for (index, mark) in Self.marks.enumerated() {
            let sign = UIButton(type: .custom)
            sign.setImage(
                UIImage(systemName: mark.symbol, withConfiguration: UIImage.SymbolConfiguration(pointSize: 16)),
                for: .normal)
            sign.accessibilityLabel = mark.name
            sign.addAction(UIAction { [weak self] _ in self?.onTouch?(.page(.emoji)) }, for: .touchDown)
            sign.addAction(UIAction { [weak self] _ in self?.go(to: index) }, for: .touchUpInside)
            addSubview(sign)
            signs.append(sign)
        }

        toneRow.isHidden = true
        toneRow.layer.cornerRadius = 10
        toneRow.layer.cornerCurve = .continuous
        toneRow.layer.shadowColor = UIColor.black.cgColor
        toneRow.layer.shadowOpacity = 0.3
        toneRow.layer.shadowRadius = 6
        toneRow.layer.shadowOffset = CGSize(width: 0, height: 3)
        for index in 0...5 {
            let choice = UIButton(type: .custom)
            choice.titleLabel?.font = .systemFont(ofSize: 28)
            choice.layer.cornerRadius = 7
            choice.addAction(UIAction { [weak self] _ in self?.pickTone(index) }, for: .touchUpInside)
            toneRow.addSubview(choice)
            toneChoices.append(choice)
        }
        addSubview(toneRow)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    // MARK: Where things are

    /// `table` is the emoji page's: it says where `ABC` and delete are.
    func place(_ table: KeyTable) {
        sizes = table.sizes
        frame = CGRect(x: 0, y: 0, width: sizes.width, height: sizes.area)
        holes = table.places.map(\.frame)
        guard let back = holes.first, let delete = holes.last else { return }
        let rows: CGFloat = sizes.isSideways ? 3 : 4
        let columns: CGFloat = sizes.isSideways ? 13 : 8
        let height = min(42, floor(back.minY / rows))
        let width = sizes.width - 2 * sizes.side
        grid.frame = CGRect(x: sizes.side, y: back.minY - rows * height, width: width, height: rows * height)
        layout.itemSize = CGSize(width: floor(width / columns), height: height)
        let start = back.maxX + 2
        let each = (delete.minX - 2 - start) / CGFloat(signs.count)
        for (index, sign) in signs.enumerated() {
            sign.frame = CGRect(x: start + CGFloat(index) * each, y: back.minY, width: each, height: back.height)
        }
        layout.invalidateLayout()
        hideTones()
        setMark(group)
    }

    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        if !toneRow.isHidden, toneRow.frame.contains(point) { return true }
        return super.point(inside: point, with: event) && !holes.contains { hole in
            // To the keyboard's lower edge, but not up into the last row of emoji.
            point.y >= hole.minY && point.x >= hole.minX - 3 && point.x <= hole.maxX + 3
        }
    }

    // MARK: Showing

    /// Each time the page comes up: the recents as they are now, then the first group that has something.
    func open() {
        hideTones()
        shownRecent = recent
        signs[0].isEnabled = !shownRecent.isEmpty
        grid.reloadData()
        go(to: shownRecent.isEmpty ? 1 : 0)
    }

    var recent: [String] { defaults.stringArray(forKey: Self.recentKey) ?? [] }

    private var chosen: [String: String] {
        defaults.dictionary(forKey: Self.tonesKey) as? [String: String] ?? [:]
    }

    /// An emoji as the grid shows it: in the tone last picked for it. Recents stay as they were typed.
    private func shown(at indexPath: IndexPath) -> String {
        if indexPath.section == 0 { return shownRecent[indexPath.item] }
        let emoji = Self.groups[indexPath.section - 1][indexPath.item]
        return chosen[emoji] ?? emoji
    }

    func numberOfSections(in collectionView: UICollectionView) -> Int { Self.groups.count + 1 }

    func collectionView(_ collectionView: UICollectionView, numberOfItemsInSection section: Int) -> Int {
        section == 0 ? shownRecent.count : Self.groups[section - 1].count
    }

    func collectionView(
        _ collectionView: UICollectionView, cellForItemAt indexPath: IndexPath
    ) -> UICollectionViewCell {
        let cell = collectionView.dequeueReusableCell(withReuseIdentifier: "emoji", for: indexPath) as! Cell
        let emoji = shown(at: indexPath)
        cell.label.text = emoji
        cell.accessibilityLabel = emoji
        let toned = Self.tones[Self.plain[emoji] ?? emoji] ?? []
        cell.accessibilityCustomActions = toned.isEmpty ? nil : toned.map { tone in
            UIAccessibilityCustomAction(name: tone) { [weak self] _ in
                self?.pick(tone)
                return true
            }
        }
        return cell
    }

    func collectionView(
        _ collectionView: UICollectionView, layout collectionViewLayout: UICollectionViewLayout,
        insetForSectionAt section: Int
    ) -> UIEdgeInsets {
        // A gap between the groups, none where there is nothing.
        section == 0 && shownRecent.isEmpty ? .zero : UIEdgeInsets(top: 0, left: 0, bottom: 0, right: 10)
    }

    func collectionView(_ collectionView: UICollectionView, didHighlightItemAt indexPath: IndexPath) {
        onTouch?(.text(shown(at: indexPath)))
    }

    func collectionView(_ collectionView: UICollectionView, didSelectItemAt indexPath: IndexPath) {
        collectionView.deselectItem(at: indexPath, animated: false)
        // A tap beside an open row of tones only closes it.
        if !toneRow.isHidden { return hideTones() }
        pick(shown(at: indexPath))
    }

    private func pick(_ emoji: String) {
        let plain = Self.plain[emoji] ?? emoji
        if Self.tones[plain] != nil {
            var tones = chosen
            tones[plain] = emoji == plain ? nil : emoji
            defaults.set(tones, forKey: Self.tonesKey)
        }
        let list = [emoji] + recent.filter { $0 != emoji }
        defaults.set(Array(list.prefix(Self.recentLimit)), forKey: Self.recentKey)
        onPick?(emoji)
    }

    // MARK: Groups

    private func go(to section: Int) {
        hideTones()
        guard collectionView(grid, numberOfItemsInSection: section) > 0 else { return }
        grid.layoutIfNeeded()
        let start = layout.layoutAttributesForItem(at: IndexPath(item: 0, section: section))?.frame.minX ?? 0
        let end = max(0, layout.collectionViewContentSize.width - grid.bounds.width)
        grid.setContentOffset(CGPoint(x: min(start, end), y: 0), animated: false)
        setMark(section)
    }

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        // Not while a tap on a sign moves the grid: it has marked its own.
        guard scrollView.isTracking || scrollView.isDecelerating else { return }
        setMark(section(at: scrollView.contentOffset.x + layout.itemSize.width / 2))
    }

    func scrollViewWillBeginDragging(_ scrollView: UIScrollView) { hideTones() }

    /// The group whose columns reach this far along the grid.
    func section(at x: CGFloat) -> Int {
        var found = shownRecent.isEmpty ? 1 : 0
        for section in 0...Self.groups.count where collectionView(grid, numberOfItemsInSection: section) > 0 {
            let first = layout.layoutAttributesForItem(at: IndexPath(item: 0, section: section))
            if let first, first.frame.minX <= x { found = section }
        }
        return found
    }

    private func setMark(_ section: Int) {
        group = section
        for (index, sign) in signs.enumerated() {
            sign.tintColor = index == section ? KeyPaint.text : KeyPaint.faded
            sign.alpha = sign.isEnabled ? 1 : 0.35
            sign.accessibilityTraits = index == section ? [.button, .selected] : .button
        }
        let sign = signs[section].frame
        let round = min(30, sign.width, sign.height)
        underSign.frame = CGRect(x: sign.midX - round / 2, y: sign.midY - round / 2, width: round, height: round)
        underSign.layer.cornerRadius = round / 2
    }

    // MARK: Skin tones

    @objc private func held(_ gesture: UILongPressGestureRecognizer) {
        let point = gesture.location(in: self)
        switch gesture.state {
        case .began:
            if let indexPath = grid.indexPathForItem(at: gesture.location(in: grid)) { showTones(at: indexPath) }
        case .changed: highlight(tone(at: point))
        case .ended:
            // Slid on to one, or else the row stays for a tap.
            if let index = tone(at: point) { pickTone(index) }
        default: break
        }
    }

    func showTones(at indexPath: IndexPath) {
        let emoji = shown(at: indexPath)
        let plain = Self.plain[emoji] ?? emoji
        guard let toned = Self.tones[plain], let cell = grid.layoutAttributesForItem(at: indexPath)?.frame else { return }
        toneOf = plain
        for (choice, title) in zip(toneChoices, [plain] + toned) {
            choice.setTitle(title, for: .normal)
            choice.accessibilityLabel = title
        }
        let each: CGFloat = 40
        let height: CGFloat = sizes.isSideways ? 36 : 44
        let width = each * CGFloat(toneChoices.count)
        let over = grid.convert(cell, to: self)
        toneRow.frame = CGRect(
            x: min(max(over.midX - width / 2, KeyTable.edge), sizes.width - KeyTable.edge - width),
            y: max(-sizes.bar, over.minY - height - 2), width: width, height: height)
        for (index, choice) in toneChoices.enumerated() {
            choice.frame = CGRect(x: CGFloat(index) * each, y: 0, width: each, height: height)
        }
        toneRow.backgroundColor = KeyPaint.bubble
        toneRow.layer.shadowPath = UIBezierPath(roundedRect: toneRow.bounds, cornerRadius: 10).cgPath
        highlight(nil)
        toneRow.isHidden = false
        UIAccessibility.post(notification: .layoutChanged, argument: toneChoices.first)
    }

    func hideTones() {
        toneRow.isHidden = true
    }

    private func tone(at point: CGPoint) -> Int? {
        guard !toneRow.isHidden, toneRow.frame.contains(point) else { return nil }
        return toneChoices.firstIndex { $0.frame.contains(convert(point, to: toneRow)) }
    }

    private func highlight(_ index: Int?) {
        highlighted = index
        for (position, choice) in toneChoices.enumerated() {
            choice.backgroundColor = position == highlighted ? KeyPaint.pressed : .clear
        }
    }

    func pickTone(_ index: Int) {
        guard !toneRow.isHidden, let toned = Self.tones[toneOf], index <= toned.count else { return }
        onTouch?(.text(toneOf))
        hideTones()
        pick(index == 0 ? toneOf : toned[index - 1])
        // The grid shows the new tone from now on.
        grid.reloadData()
    }

    final class Cell: UICollectionViewCell {
        let label = UILabel()

        override init(frame: CGRect) {
            super.init(frame: frame)
            label.font = .systemFont(ofSize: 30)
            label.textAlignment = .center
            contentView.addSubview(label)
            contentView.layer.cornerRadius = 8
            isAccessibilityElement = true
            accessibilityTraits = .keyboardKey
        }

        @available(*, unavailable)
        required init?(coder: NSCoder) { fatalError() }

        override func layoutSubviews() {
            super.layoutSubviews()
            label.frame = contentView.bounds
        }

        override var isHighlighted: Bool {
            didSet { contentView.backgroundColor = isHighlighted ? KeyPaint.pressed : .clear }
        }
    }
}
