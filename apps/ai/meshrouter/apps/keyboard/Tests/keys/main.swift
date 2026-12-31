import UIKit

// The key area as Mac Catalyst draws it: what is on screen, the pop-ups, the colours, VoiceOver and the emoji
// page. No app, window or simulator. KEYBOARD_PICTURES=<folder> also draws pictures to look at.

var failures = 0
func check(_ condition: Bool, _ name: @autoclosure () -> String) {
    if condition { return }
    failures += 1
    print("FAIL: \(name())")
}

let suite = "keys-test-\(ProcessInfo.processInfo.processIdentifier)"
let defaults = UserDefaults(suiteName: suite)!
defaults.removePersistentDomain(forName: suite)

/// A key surface in a keyboard of this width, with the model's part played for page keys.
final class Keys {
    let surface: KeySurface
    let width: CGFloat
    var said: [String] = []
    var clicks: [KeyKind] = []
    var letters: [KeyFrame] = []
    var sent = 0
    var time: TimeInterval = 0

    init(_ width: CGFloat = 402, _ look: KeyLook = KeyLook(), style: UIUserInterfaceStyle = .light) {
        self.width = width
        surface = KeySurface(defaults: defaults)
        surface.now = { [unowned self] in time }
        surface.traitOverrides.userInterfaceStyle = style
        surface.traitOverrides.displayScale = 3
        surface.onEvent = { [unowned self] event in
            switch event {
            case .text(let text, _): said.append("text \(text)")
            case .variant(let text): said.append("variant \(text)")
            case .emoji(let text): said.append("emoji \(text)")
            case .space: said.append("space")
            case .enter: said.append("enter")
            case .shiftDown: said.append("shift down")
            case .shiftUp: said.append("shift up")
            case .page(let page):
                said.append("page \(page)")
                var next = surface.look
                next.page = page
                surface.show(next)
            case .pageBack: said.append("back")
            case .delete: said.append("delete")
            case .swipe: said.append("swipe")
            case .cursor: said.append("cursor")
            }
        }
        surface.onTouch = { [unowned self] in clicks.append($0) }
        surface.onLetters = { [unowned self] in
            letters = $0
            sent += 1
        }
        surface.frame = CGRect(x: 0, y: 0, width: width, height: KeySizes(width: width).area)
        surface.show(look)
        lay()
    }

    func lay() {
        surface.updateTraitsIfNeeded()
        surface.setNeedsLayout()
        surface.layoutIfNeeded()
    }

    var sizes: KeySizes { KeySizes(width: width) }
    var faces: [KeyFace] { surface.faces.filter { !$0.isHidden } }
    func face(_ kind: KeyKind) -> KeyFace? { faces.first { $0.place.kind == kind } }
    func face(_ text: String) -> KeyFace? { face(.text(text)) }
    func mid(_ kind: KeyKind) -> CGPoint {
        let frame = face(kind)!.frame
        return CGPoint(x: frame.midX, y: frame.midY)
    }
    func press(_ text: String, id: Int = 1) { surface.touchDown(id, at: mid(.text(text)), time: time) }
    func wait(_ seconds: TimeInterval) {
        time += seconds
        surface.tick(at: time)
    }
    func lift(_ point: CGPoint, id: Int = 1) { surface.touchUp(id, at: point, time: time) }
    func take() -> [String] {
        defer { said = [] }
        return said
    }
}

func look(_ page: KeyPage = .letters, _ rows: KeyRows = .normal, shift: ShiftState = .off, enter: EnterKey = .line,
    globe: Bool = false) -> KeyLook
{
    var look = KeyLook()
    (look.page, look.rows, look.shift, look.enter, look.hasGlobe) = (page, rows, shift, enter, globe)
    return look
}

func rgb(_ color: UIColor?, _ view: UIView) -> [Int] {
    var (red, green, blue, alpha): (CGFloat, CGFloat, CGFloat, CGFloat) = (0, 0, 0, 0)
    color?.resolvedColor(with: view.traitCollection).getRed(&red, green: &green, blue: &blue, alpha: &alpha)
    return [red, green, blue, alpha].map { Int(($0 * 255).rounded()) }
}
/// Any colour with much more blue than red and green.
func isBlue(_ rgb: [Int]) -> Bool { rgb[3] > 0 && rgb[2] > rgb[0] + 20 && rgb[2] > rgb[1] + 20 }

// MARK: What is on screen

do {
    let keys = Keys()
    check(keys.surface.table != nil && keys.faces.count == 32, "32 keys: \(keys.faces.count)")
    let q = keys.face("q")!
    check(abs(q.frame.minX - 6.5) < 0.5 && q.frame.width > 33 && q.frame.minY == 8, "q: \(q.frame)")
    check(q.layer.cornerRadius == 8 && q.layer.cornerCurve == .continuous, "radius 8, continuous")
    check(q.layer.shadowOpacity == 0, "no shadow")
    check(keys.surface.clipsToBounds == false && keys.surface.isMultipleTouchEnabled, "unclipped, many fingers")
    var alpha: CGFloat = 1
    keys.surface.backgroundColor?.getWhite(nil, alpha: &alpha)
    check(alpha > 0 && alpha < 0.01, "a background iOS does not drop touches on")
    check(keys.letters.count == 26 && keys.sent == 1, "the letters' places, once")
    check(keys.letters.first { $0.letter == "q" }?.frame == q.frame, "in this view's coordinates")

    let made = keys.surface.faces
    keys.surface.show(look(.numbers))
    keys.lay()
    check(keys.face("1") != nil && keys.face("q") == nil, "numbers")
    check(keys.surface.faces.prefix(made.count).elementsEqual(made, by: ===), "keys are used again")
    check(keys.sent == 1, "no letters on numbers, and nothing to send")
    keys.surface.show(look())
    keys.lay()
    check(keys.sent == 1, "the same places are not sent twice")
    keys.surface.frame.size.width = 440
    keys.surface.frame.size.height = KeySizes(width: 440).area
    keys.lay()
    check(keys.sent == 2 && keys.letters.count == 26, "another width, other places")
}

for width in [320, 375, 402, 440, 667, 874, 956] as [CGFloat] {
    for rows: KeyRows in [.normal, .web, .email, .search, .social, .digits(decimal: ",")] {
        for page in KeyPage.allCases {
            let keys = Keys(width, look(page, rows, globe: true))
            let bounds = keys.surface.bounds.insetBy(dx: -0.01, dy: -0.01)
            for face in keys.faces {
                check(bounds.contains(face.frame), "on screen at \(width) \(rows) \(page): \(face.frame)")
                check(face.title == nil || face.subviews.compactMap { $0 as? UILabel }.allSatisfy {
                    $0.isHidden || $0.intrinsicContentSize.width <= face.bounds.width + 14
                }, "words fit at \(width) \(rows) \(page): \(face.title ?? "")")
                if let caption = face.caption, !caption.isEmpty, let small = face.subviews.compactMap({ $0 as? UILabel }).first(where: { $0.text == caption }) {
                    check(face.bounds.contains(small.frame) && small.font.pointSize >= 8, "letters inside their digit at \(width): \(small.frame)")
                    let digit = face.subviews.compactMap { $0 as? UILabel }.first { $0.text == face.title }!
                    let foot = digit.frame.midY + digit.font.capHeight / 2
                    let top = small.frame.midY - small.font.capHeight / 2
                    check(foot < top - 1, "and clear of it at \(width): \(foot) \(top)")
                }
            }
        }
    }
}

// The globe is a real control over its key, and only when asked for.
do {
    let keys = Keys()
    check(keys.surface.globe.isHidden, "no globe")
    keys.surface.show(look(globe: true))
    keys.lay()
    let globe = keys.surface.globe
    let face = keys.face(.globe)
    check(!globe.isHidden && face != nil && globe.frame.contains(face!.frame), "a globe over its key: \(globe.frame)")
    check(globe.accessibilityLabel == "Next keyboard" && face?.isAccessibilityElement == false, "VoiceOver meets it once")
    let index = keys.surface.subviews.firstIndex(of: globe)!
    check(keys.surface.subviews.firstIndex(of: face!)! < index, "above the keys")
    globe.sendActions(for: .touchDown)
    check(keys.clicks.last == .globe && rgb(face!.backgroundColor, face!) == [196, 196, 200, 255], "clicks, pressed")
    globe.sendActions(for: .touchUpInside)
    check(rgb(face!.backgroundColor, face!) == [255, 255, 255, 255], "let go")
    keys.surface.show(look(.emoji, globe: true))
    keys.lay()
    check(globe.isHidden, "none under the emoji")
}

// MARK: Pop-ups stay in the keyboard and under the bar's top

for width in [320, 402, 440, 874] as [CGFloat] {
    let keys = Keys(width)
    let sizes = keys.sizes
    for page: KeyPage in [.letters, .numbers, .symbols] {
        keys.surface.show(look(page))
        keys.lay()
        for face in keys.faces {
            guard case .text(let text) = face.place.kind else { continue }
            keys.press(text)
            let head = keys.surface.bubble.head
            check(!keys.surface.bubble.isHidden, "a bubble on \(text) at \(width)")
            check(
                head.minX >= 1.99 && head.maxX <= width - 1.99 && head.minY >= -sizes.bar - 0.01,
                "bubble of \(text) inside at \(width): \(head)")
            check(keys.surface.bubble.frame.contains(face.frame.insetBy(dx: 1, dy: 1)), "covers \(text)")
            keys.wait(0.45)
            if !face.place.accents.isEmpty {
                let row = keys.surface.accents
                check(!row.isHidden && keys.surface.bubble.isHidden, "the row in place of the bubble on \(text)")
                check(
                    row.frame.minX >= 1.99 && row.frame.maxX <= width - 1.99 && row.frame.minY >= -sizes.bar - 0.01,
                    "row of \(text) inside at \(width): \(row.frame)")
                check(row.cells.filter { !$0.isHidden }.count == face.place.accents.count + 1, "every cell of \(text)")
                check(row.cells.filter { !$0.isHidden }.allSatisfy { $0.intrinsicContentSize.width <= $0.bounds.width + 6 },
                    "cells fit \(text) at \(width)")
            }
            keys.surface.touchCancel(1)
            check(keys.surface.bubble.isHidden && keys.surface.accents.isHidden, "gone on lift \(text)")
        }
        check(keys.said.isEmpty, "a cancelled finger types nothing")
    }
}

// MARK: Fingers through the surface

do {
    let keys = Keys()
    keys.press("t")
    check(keys.surface.isTicking, "a display link while a finger is down")
    check(keys.surface.bubble.title == "t" && keys.clicks == [.text("t")], "bubble t, a click")
    keys.lift(keys.mid(.text("t")))
    check(!keys.surface.isTicking && keys.surface.bubble.isHidden, "no display link after the lift")
    check(keys.take() == ["text t"], "t")

    // Shift shows on the key and the letters.
    keys.surface.show(look(shift: .once))
    keys.press("e")
    check(keys.surface.bubble.title == "E" && keys.face("e")?.title == "E", "capitals")
    keys.lift(keys.mid(.text("e")))
    _ = keys.take()

    // A swipe draws its trail and no bubble.
    keys.surface.show(look())
    keys.press("h")
    for (step, letter) in ["g", "f", "d", "s", "a"].enumerated() {
        keys.time += 0.03
        keys.surface.touchMove(1, to: keys.mid(.text(letter)), time: keys.time)
        check(step < 1 || keys.surface.bubble.isHidden, "no bubble in a swipe")
    }
    check(keys.surface.trail.path != nil && keys.surface.trail.lineWidth == 6, "a trail")
    keys.lift(keys.mid(.text("a")))
    check(keys.surface.trail.path == nil && keys.take() == ["swipe"], "gone at the lift")

    // Held space: every sign goes blank.
    keys.surface.touchDown(1, at: keys.mid(.space), time: keys.time)
    keys.wait(0.41)
    check(keys.face("q")!.subviews.allSatisfy { $0 is UILabel ? $0.alpha == 0 : true }, "blank keys")
    keys.lift(keys.mid(.space))
    check(keys.face("q")!.subviews.allSatisfy { $0 is UILabel ? $0.alpha == 1 : true }, "and back")
    _ = keys.take()

    // `cancelTouches` forgets the fingers: no key is pressed, nothing typed.
    keys.press("a")
    keys.surface.cancelTouches()
    keys.lift(keys.mid(.text("a")))
    check(keys.take().isEmpty && !keys.surface.isTicking && keys.surface.bubble.isHidden, "cancelled")
}

// MARK: Colours, in light, dark and with Increase Contrast, and nothing blue

for style: UIUserInterfaceStyle in [.light, .dark] {
    for high in [false, true] {
        let keys = Keys(402, style: style)
        keys.surface.traitOverrides.accessibilityContrast = high ? .high : .normal
        keys.lay()
        let at = "\(style == .dark ? "dark" : "light")\(high ? ", high contrast" : "")"
        let dark = style == .dark
        let q = keys.face("q")!
        check(rgb(q.backgroundColor, q) == (dark ? [255, 255, 255, 69] : [255, 255, 255, 255]), "key fill \(at)")
        check(rgb(q.ink, q) == (dark ? [255, 255, 255, 255] : [0, 0, 0, 255]), "words \(at): \(rgb(q.ink, q))")
        check(q.layer.borderWidth == (high ? 1 : 0), "an edge only with Increase Contrast \(at)")
        keys.press("q")
        check(keys.face("q")!.layer.borderWidth == (high ? 1 : 0), "edge while pressed \(at)")
        keys.lift(keys.mid(.text("q")))
        keys.surface.touchDown(2, at: keys.mid(.delete), time: keys.time)
        let delete = keys.face(.delete)!
        check(
            rgb(delete.backgroundColor, delete) == (dark ? [255, 255, 255, 102] : [196, 196, 200, 255])
                && delete.symbol == "delete.left.fill", "delete pressed \(at)")
        keys.surface.touchCancel(2)
        check(keys.face(.delete)?.symbol == "delete.left", "let go \(at)")

        keys.surface.show(look(shift: .once))
        let shift = keys.face(.shift)!
        check(shift.symbol == "shift.fill" && rgb(shift.ink, shift) == [0, 0, 0, 255], "shift on \(at)")
        check(rgb(shift.backgroundColor, shift) == (dark ? [214, 214, 214, 255] : [255, 255, 255, 255]), "shift fill \(at)")
        keys.surface.show(look(shift: .locked))
        check(keys.face(.shift)?.symbol == "capslock.fill", "locked \(at)")

        keys.surface.show(look(enter: .search))
        let enter = keys.face(.enter)!
        check(enter.symbol == "magnifyingglass", "search sign \(at)")
        check(rgb(enter.backgroundColor, enter) == (dark ? [255, 255, 255, 255] : [0, 0, 0, 255]), "accent \(at)")
        check(rgb(enter.ink, enter) == (dark ? [0, 0, 0, 255] : [255, 255, 255, 255]), "accent sign \(at)")
        var off = EnterKey.search
        off.isEnabled = false
        keys.surface.show(look(enter: off))
        check(rgb(enter.ink, enter)[3] == 82, "not enabled: sign at 32% \(at): \(rgb(enter.ink, enter))")
        check(rgb(enter.backgroundColor, enter) == rgb(keys.face("q")!.backgroundColor, enter), "and a plain fill \(at)")
        check(enter.accessibilityTraits.contains(.notEnabled), "and says so \(at)")
        keys.surface.show(look(enter: .join))
        check(keys.face(.enter)?.title == "Join", "Join \(at)")

        // Everything with a colour, with a bubble, a row and a trail up.
        keys.surface.show(look(shift: .once, enter: .search))
        keys.press("e")
        keys.wait(0.45)
        let surface = keys.surface
        var colors = keys.faces.flatMap { [rgb($0.backgroundColor, $0), rgb($0.ink, $0)] }
        colors += surface.accents.cells.map { rgb($0.textColor, surface) }
        colors += surface.accents.subviews.map { rgb($0.backgroundColor, surface) }
        colors += [rgb(surface.accents.backgroundColor, surface), rgb(surface.tintColor, surface)]
        check(!colors.contains(where: isBlue), "nothing blue \(at): \(colors.filter(isBlue))")
        check(rgb(surface.tintColor, surface) != [0, 122, 255, 255], "no system tint \(at)")
        surface.cancelTouches()
    }
}

// MARK: VoiceOver

do {
    let keys = Keys()
    func element(_ kind: KeyKind) -> KeyFace { keys.face(kind)! }
    check(keys.faces.allSatisfy { $0.isAccessibilityElement && $0.accessibilityTraits.contains(.keyboardKey) }, "keys")
    check(element(.shift).accessibilityLabel == "Shift" && element(.shift).accessibilityValue == "off", "shift off")
    check(element(.delete).accessibilityLabel == "Delete" && element(.space).accessibilityLabel == "Space", "names")
    check(element(.page(.emoji)).accessibilityLabel == "Emoji", "emoji")
    check(element(.page(.numbers)).accessibilityLabel == "Numbers" && element(.enter).accessibilityLabel == "Return", "more")
    check(element(.text("a")).accessibilityLabel == "a", "a")
    check(element(.text("e")).accessibilityCustomActions?.map(\.name).first == "è", "accents as actions")
    keys.surface.show(look(shift: .locked))
    check(element(.text("a")).accessibilityLabel == "capital A", "capital A")
    check(element(.shift).accessibilityValue == "locked", "locked")
    keys.surface.show(look(shift: .once))
    check(element(.shift).accessibilityValue == "on", "on")
    keys.surface.show(look(enter: .search))
    check(element(.enter).accessibilityLabel == "Search", "the return key's name")

    // Activation types.
    keys.surface.show(look())
    check(element(.text("g")).accessibilityActivate(), "activates")
    check(element(.shift).accessibilityActivate(), "shift")
    check(element(.delete).accessibilityActivate(), "delete")
    check(element(.space).accessibilityActivate(), "space")
    check(element(.enter).accessibilityActivate(), "return")
    check(keys.take() == ["text g", "shift down", "shift up", "delete", "space", "enter"], "typed: \(keys.said)")
    let action = element(.text("e")).accessibilityCustomActions![0]
    _ = action.actionHandler?(action)
    check(keys.take() == ["variant è"], "an accent from the actions")
    check(element(.page(.numbers)).accessibilityActivate() && keys.face("1") != nil, "to numbers")
}

// MARK: Emoji

do {
    defaults.removePersistentDomain(forName: suite)
    check(EmojiPage.groups.count == 8 && EmojiPage.groups.allSatisfy { !$0.isEmpty }, "eight groups")
    let count = EmojiPage.groups.reduce(0) { $0 + $1.count }
    check(count <= 1923 && count >= 1898, "1,923 less what the font lacks: \(count)")
    check(EmojiPage.draws("😀") && EmojiPage.draws("🇺🇸") && !EmojiPage.draws("😀\u{200D}🧱"), "one sign or left out")
    check(EmojiPage.tones["👋"]?.count == 5 && EmojiPage.tones["😀"] == nil, "tones")

    let keys = Keys(402, look(.emoji))
    let page = keys.surface.emoji!
    check(!page.isHidden && page.superview === keys.surface, "the page is up")
    check(keys.faces.map(\.place.kind) == [.page(.letters), .delete], "ABC and delete of the keys")
    let back = keys.mid(.page(.letters))
    check(keys.surface.hitTest(back, with: nil) === keys.surface, "ABC's touches are the surface's")
    check(keys.surface.hitTest(keys.mid(.delete), with: nil) === keys.surface, "delete's too")
    check(page.signs.count == 9 && page.signs.allSatisfy { $0.frame.minX >= keys.face(.page(.letters))!.frame.maxX }, "nine signs")
    check(page.signs.last!.frame.maxX <= keys.face(.delete)!.frame.minX, "before delete")
    check(page.signs.map { $0.accessibilityLabel ?? "" }.first == "Recent", "named")
    check(page.shownRecent.isEmpty && !page.signs[0].isEnabled && page.group == 1, "no recents: opens at smileys")
    check(page.grid.frame.height == 168 && page.grid.frame.maxY <= keys.face(.delete)!.frame.minY, "4 rows of 42")

    func cell(_ grid: UICollectionView, _ path: IndexPath) -> EmojiPage.Cell {
        grid.setNeedsLayout()
        grid.layoutIfNeeded()
        return grid.cellForItem(at: path) as! EmojiPage.Cell
    }
    page.grid.layoutIfNeeded()
    let first = IndexPath(item: 0, section: 1)
    let smile = cell(page.grid, first)
    check(smile.label.text == "😀" && smile.label.font.pointSize == 30, "cells")
    check(smile.accessibilityLabel == "😀" && smile.accessibilityCustomActions == nil, "for VoiceOver")
    check(page.grid.visibleCells.count > 20, "cells on screen: \(page.grid.visibleCells.count)")
    page.collectionView(page.grid, didSelectItemAt: first)
    check(keys.take() == ["emoji 😀"], "a tap types it")
    check(defaults.stringArray(forKey: EmojiPage.recentKey) == ["😀"], "kept as recent")
    check(page.shownRecent.isEmpty, "the grid does not move under the finger")

    page.signs[8].sendActions(for: .touchUpInside)
    check(page.group == 8 && page.grid.contentOffset.x > 1000, "flags: \(page.group) \(page.grid.contentOffset.x)")
    check(page.signs[8].accessibilityTraits.contains(.selected), "its sign is marked")
    check(page.section(at: page.grid.contentOffset.x + 20) == 8, "and is the group in view")

    // Each point of the grid is the page's, down to the row of signs.
    for y in stride(from: page.grid.frame.minY + 1, to: page.grid.frame.maxY - 0.5, by: 1) {
        for x in [page.grid.frame.minX + 6, page.grid.frame.midX, page.grid.frame.maxX - 6] {
            let hit = keys.surface.hitTest(page.convert(CGPoint(x: x, y: y), to: keys.surface), with: nil)
            check(hit?.isDescendant(of: page) == true, "an emoji at \(x), \(y)")
        }
    }

    // Held, one with skin tones offers six.
    page.signs[1].sendActions(for: .touchUpInside)
    let wave = IndexPath(item: EmojiPage.groups[0].firstIndex(of: "👋")!, section: 1)
    page.grid.scrollToItem(at: wave, at: .centeredHorizontally, animated: false)
    page.grid.layoutIfNeeded()
    page.showTones(at: wave)
    check(!page.toneRow.isHidden && page.toneChoices.map { $0.title(for: .normal) ?? "" }.count == 6, "six")
    check(page.toneRow.frame.minX >= 2 && page.toneRow.frame.maxX <= 400 && page.toneRow.frame.minY >= -44, "inside: \(page.toneRow.frame)")
    let above = CGPoint(x: page.toneRow.frame.midX, y: page.toneRow.frame.midY)
    check(keys.surface.hitTest(above, with: nil) is UIButton, "touched even above the keys")
    page.pickTone(3)
    check(keys.take() == ["emoji 👋🏽"] && page.toneRow.isHidden, "medium")
    check(page.shownRecent.isEmpty && defaults.dictionary(forKey: EmojiPage.tonesKey)?["👋"] as? String == "👋🏽", "kept")
    let again = cell(page.grid, wave)
    check(again.label.text == "👋🏽", "the grid shows the tone last picked")
    check(again.accessibilityCustomActions?.count == 5, "tones for VoiceOver")

    // A tap beside an open row only closes it.
    page.showTones(at: wave)
    page.collectionView(page.grid, didSelectItemAt: first)
    check(page.toneRow.isHidden && keys.take().isEmpty, "closed, nothing typed")

    // At most 30 recents, newest first.
    for index in 0..<40 { page.collectionView(page.grid, didSelectItemAt: IndexPath(item: index, section: 2)) }
    let recent = defaults.stringArray(forKey: EmojiPage.recentKey)!
    check(recent.count == 30 && recent.first == EmojiPage.groups[1][39], "30, newest first")
    _ = keys.take()

    // ABC leaves; the page is dropped when memory is short and it does not show.
    keys.surface.freeMemory()
    check(keys.surface.emoji != nil, "kept while it shows")
    keys.surface.touchDown(1, at: back, time: keys.time)
    keys.lift(back)
    check(keys.take() == ["page letters"] && keys.face("q") != nil, "ABC")
    check(page.isHidden, "hidden")
    keys.surface.freeMemory()
    check(keys.surface.emoji == nil && page.superview == nil, "dropped")
    keys.surface.show(look(.emoji))
    keys.lay()
    let fresh = keys.surface.emoji!
    check(fresh.shownRecent.count == 30 && fresh.group == 0, "opens at recents")
    fresh.grid.layoutIfNeeded()
    check(fresh.signs[0].isEnabled, "recent sign on")

    // Delete works as the key does.
    keys.surface.touchDown(1, at: keys.mid(.delete), time: keys.time)
    keys.wait(0.13)
    keys.wait(0.5)
    keys.lift(keys.mid(.delete))
    check(keys.take() == ["delete", "delete"], "held delete")
}

// MARK: Pictures

if let folder = ProcessInfo.processInfo.environment["KEYBOARD_PICTURES"] {
    try! FileManager.default.createDirectory(atPath: folder, withIntermediateDirectories: true)

    func draw(_ keys: Keys, _ name: String) {
        let sizes = keys.sizes
        let dark = keys.surface.traitCollection.userInterfaceStyle == .dark
        let glass = UIView(frame: CGRect(x: 0, y: 0, width: keys.width, height: sizes.height))
        glass.traitOverrides.displayScale = 3
        glass.traitOverrides.userInterfaceStyle = dark ? .dark : .light
        glass.backgroundColor = dark
            ? UIColor(red: 43 / 255, green: 43 / 255, blue: 45 / 255, alpha: 1)
            : UIColor(red: 226 / 255, green: 227 / 255, blue: 232 / 255, alpha: 1)
        keys.surface.frame = CGRect(x: 0, y: sizes.bar, width: keys.width, height: sizes.area)
        glass.addSubview(keys.surface)
        glass.updateTraitsIfNeeded()
        glass.layoutIfNeeded()
        // Without a screen, words and signs would be drawn at 1x and look soft.
        func sharpen(_ view: UIView) {
            view.contentScaleFactor = 3
            view.layer.setNeedsDisplay()
            view.subviews.forEach(sharpen)
        }
        sharpen(glass)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 3
        let image = UIGraphicsImageRenderer(size: glass.bounds.size, format: format).image {
            glass.layer.render(in: $0.cgContext)
        }
        try! image.pngData()!.write(to: URL(fileURLWithPath: folder).appendingPathComponent("keys-\(dark ? "dark" : "light")-\(name).png"))
        keys.surface.removeFromSuperview()
    }

    for style: UIUserInterfaceStyle in [.light, .dark] {
        func keys(_ wanted: KeyLook = KeyLook(), _ width: CGFloat = 402) -> Keys { Keys(width, wanted, style: style) }
        draw(keys(), "letters")
        draw(keys(look(shift: .once)), "shift")
        draw(keys(look(shift: .locked)), "lock")
        draw(keys(look(.numbers)), "numbers")
        draw(keys(look(.symbols)), "symbols")
        draw(keys(look(.letters, .web, enter: .go)), "web")
        draw(keys(look(.letters, .email, enter: .next)), "email")
        draw(keys(look(.letters, .search, enter: .search)), "search")
        draw(keys(look(.letters, .social, enter: .send)), "social")
        draw(keys(look(.letters, .digits(decimal: nil))), "digits")
        draw(keys(look(.letters, .digits(decimal: "."), globe: true)), "digits-decimal-globe")
        var off = EnterKey.join
        off.isEnabled = false
        draw(keys(look(enter: off, globe: true)), "globe-join-off")
        draw(keys(look(enter: .done)), "done")
        draw(keys(look(), 320), "narrow")
        draw(keys(look(), 440), "wide")
        draw(keys(look(), 874), "sideways")
        draw(keys(look(.numbers), 667), "sideways-numbers")

        for letter in ["q", "t", "p"] {
            let bubbled = keys()
            bubbled.press(letter)
            draw(bubbled, "bubble-\(letter)")
            bubbled.surface.cancelTouches()
        }
        for letter in ["e", "o"] {
            let held = keys(look(shift: letter == "o" ? .once : .off))
            held.press(letter)
            held.wait(0.45)
            if letter == "o" {
                held.surface.touchMove(1, to: CGPoint(x: held.mid(.text("o")).x - 70, y: held.mid(.text("o")).y), time: held.time)
            }
            draw(held, "accents-\(letter)")
            held.surface.cancelTouches()
        }
        let dotted = keys(look(.letters, .web, enter: .go))
        dotted.press(".com")
        dotted.wait(0.45)
        draw(dotted, "accents-com")
        dotted.surface.cancelTouches()

        let swiping = keys()
        swiping.press("h")
        for letter in ["g", "t", "r", "e", "d", "f", "g", "h", "j", "k", "l", "o"] {
            swiping.time += 0.015
            swiping.surface.touchMove(1, to: swiping.mid(.text(letter)), time: swiping.time)
        }
        draw(swiping, "trail")
        swiping.surface.cancelTouches()

        let cursor = keys()
        cursor.surface.touchDown(1, at: cursor.mid(.space), time: cursor.time)
        cursor.wait(0.45)
        draw(cursor, "trackpad")
        cursor.surface.cancelTouches()

        defaults.removePersistentDomain(forName: suite)
        draw(keys(look(.emoji)), "emoji")
        defaults.set(["😀", "👋🏽", "🎉", "❤️", "👍", "🔥", "😂", "✅", "🙏"], forKey: EmojiPage.recentKey)
        draw(keys(look(.emoji)), "emoji-recent")
        let toned = keys(look(.emoji))
        let wave = IndexPath(item: EmojiPage.groups[0].firstIndex(of: "👋")!, section: 1)
        toned.surface.emoji!.signs[1].sendActions(for: .touchUpInside)
        toned.surface.emoji!.grid.scrollToItem(at: wave, at: .centeredHorizontally, animated: false)
        toned.surface.emoji!.grid.layoutIfNeeded()
        toned.surface.emoji!.showTones(at: wave)
        draw(toned, "emoji-tones")
        draw(keys(look(.emoji), 874), "emoji-sideways")
        defaults.removePersistentDomain(forName: suite)
    }
}

defaults.removePersistentDomain(forName: suite)
print(failures == 0 ? "keys: all checks passed" : "keys: \(failures) failed")
exit(failures == 0 ? 0 : 1)
