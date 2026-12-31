import CoreGraphics
import Foundation

// Which key is where, and what fingers on them mean, with made-up times. No views: this runs on the Mac.

var failures = 0
func check(_ condition: Bool, _ name: @autoclosure () -> String) {
    if condition { return }
    failures += 1
    print("FAIL: \(name())")
}

let widths: [CGFloat] = [320, 375, 393, 402, 430, 440, 568, 667, 852, 874, 956]
let allRows: [KeyRows] = [.normal, .web, .email, .search, .social, .digits(decimal: nil), .digits(decimal: ".")]
let room: CGFloat = 0.01

func look(_ page: KeyPage = .letters, _ rows: KeyRows = .normal, globe: Bool = false, swipes: Bool = true) -> KeyLook {
    var look = KeyLook()
    (look.page, look.rows, look.hasGlobe, look.swipes) = (page, rows, globe, swipes)
    return look
}

func key(_ table: KeyTable, _ kind: KeyKind) -> CGRect { table.places.first { $0.kind == kind }?.frame ?? .null }
func key(_ table: KeyTable, _ text: String) -> CGRect { key(table, .text(text)) }
func near(_ a: CGFloat, _ b: CGFloat) -> Bool { abs(a - b) <= 0.5 }

// MARK: The table

do {
    let table = KeyTable(look: look(), width: 402)
    let q = key(table, "q")
    check(near(q.minX, 6.5) && near(q.width, 33.5) && near(q.height, 43) && near(q.minY, 8), "q at 402: \(q)")
    check(near(key(table, "a").minX, 26.3), "a starts at 26.3: \(key(table, "a"))")
    check(near(key(table, .shift).width, 45.3) && near(key(table, .shift).minX, 6.5), "shift \(key(table, .shift))")
    check(near(key(table, "z").minX, 65.7), "z \(key(table, "z"))")
    check(near(key(table, .delete).minX, 350.1), "delete \(key(table, .delete))")
    check(near(key(table, .page(.numbers)).width, 43.4), "123 \(key(table, .page(.numbers)))")
    let space = key(table, .space)
    check(near(space.minX, 105.25) && near(space.width, 191.5), "space \(space)")
    let enter = key(table, .enter)
    check(near(enter.minX, 302.75) && near(enter.width, 92.75), "return \(enter)")
    let tops = Set(table.places.map(\.frame.minY)).sorted()
    check(tops.count == 4 && zip(tops, tops.dropFirst()).allSatisfy { near($1 - $0, 54) }, "rows 54 apart: \(tops)")
    check(table.letters.count == 26, "26 letters for the word engine")
    check(table.places.contains { $0.kind == .page(.emoji) }, "an emoji key, as the strip is not ours")
    check(!table.places.contains { $0.kind == .globe }, "no globe unless asked")
    check(KeySizes(width: 402).height == 260 && KeySizes(width: 414).height == 268, "260 high, 268 from 414")
    check(KeySizes(width: 874).height == 196, "196 sideways")
}

for width in widths {
    let sizes = KeySizes(width: width)
    for rows in allRows {
        for page in KeyPage.allCases {
            for globe in [false, true] {
                let table = KeyTable(look: look(page, rows, globe: globe), width: width)
                let at = "at \(Int(width)) \(rows) \(page)\(globe ? " globe" : "")"
                check(!table.places.isEmpty, "keys \(at)")
                for (index, place) in table.places.enumerated() {
                    let frame = place.frame
                    check(
                        frame.minX >= -room && frame.maxX <= width + room && frame.minY >= -room
                            && frame.maxY <= sizes.area + room, "inside \(at): \(place)")
                    check(frame.width >= 12 && frame.height >= 30, "big enough \(at): \(place)")
                    for other in table.places.dropFirst(index + 1) {
                        check(!frame.insetBy(dx: room, dy: room).intersects(other.frame), "no overlap \(at): \(place) \(other)")
                    }
                }
                check(table.places.contains { $0.kind == .globe } == (globe && (table.isPad || page != .emoji)), "globe \(at)")
                if page == .letters, !table.isPad {
                    check(table.letters.count == 26, "letters \(at)")
                    check(table.places.contains { $0.kind == .enter }, "return \(at)")
                } else {
                    check(table.letters.isEmpty, "no letters \(at)")
                }
                // The middle of every key finds it, the globe aside.
                for place in table.places where place.kind != .globe {
                    let found = table.place(at: CGPoint(x: place.frame.midX, y: place.frame.midY))
                    check(found == place, "found \(at): \(place)")
                }
                // Out to every edge, a finger is on some key, but for the empty cell of a pad.
                for x in [0, width / 2, width - 0.5] {
                    for y in [0, sizes.area - 0.5] {
                        let point = CGPoint(x: x, y: y)
                        let found = table.place(at: point)
                        let empty = table.blank.map { $0.insetBy(dx: -sizes.side - 3, dy: -12).contains(point) } ?? false
                        check(found != nil || empty, "a key at \(point) \(at)")
                    }
                }
                // Pop-ups fit between the bar's top and the edges, at every key.
                for place in table.places {
                    if case .text = place.kind, !table.isPad {
                        let head = table.bubbleHead(place.frame)
                        check(
                            head.minX >= 2 - room && head.maxX <= width - 2 + room && head.minY >= -sizes.bar - room
                                && head.maxY <= place.frame.midY, "bubble \(at): \(place) \(head)")
                        check(head.width > place.frame.width, "a bubble wider than its key \(at)")
                    }
                    let frames = table.accentFrames(place)
                    check(frames.count == (place.accents.isEmpty ? 0 : place.accents.count + 1), "cells \(at)")
                    for (index, cell) in frames.enumerated() {
                        check(
                            cell.minX >= 2 - room && cell.maxX <= width - 2 + room && cell.minY >= -sizes.bar - room
                                && cell.maxY <= place.frame.minY + room, "accent \(at): \(place) \(cell)")
                        for other in frames.dropFirst(index + 1) {
                            check(!cell.intersects(other), "cells apart \(at): \(place)")
                        }
                    }
                }
            }
        }
    }
}

// The rows a field asks for.
do {
    let web = KeyTable(look: look(.letters, .web), width: 402)
    check(web.places.filter { $0.kind == .space }.isEmpty, "no space in a web address")
    let parts = [".", "/", ".com"].map { key(web, $0) }
    check(parts.allSatisfy { !$0.isNull } && near(parts[0].width, parts[2].width), ". / .com share the room: \(parts)")
    let dot = web.places.first { $0.kind == .text(".") }!
    check(dot.accents == [".org", ".net", ".edu", ".com"], "endings on the full stop: \(dot.accents)")
    let com = web.places.first { $0.kind == .text(".com") }!
    check(KeyTable.cells(com, capital: false) == [".com", ".org", ".net", ".edu"], "endings on .com")

    let email = KeyTable(look: look(.letters, .email), width: 402)
    check(near(key(email, "@").width, 43.4) && near(key(email, ".").width, 43.4) && !key(email, .space).isNull, "email")
    check(key(email, "@").minX < key(email, ".").minX && near(key(email, .enter).width, 92.75), "email order")

    let search = KeyTable(look: look(.letters, .search), width: 402)
    check(near(key(search, ".").width, 33.5) && near(key(search, .enter).width, 63.1), "search: a . and a 63 return")

    let social = KeyTable(look: look(.letters, .social), width: 402)
    check(!key(social, "@").isNull && !key(social, "#").isNull && !key(social, .space).isNull, "social: @ and #")

    let numbers = KeyTable(look: look(.numbers), width: 402)
    check(numbers.places.prefix(10).map(\.kind) == "1234567890".map { .text(String($0)) }, "digits on top")
    check(!key(numbers, .page(.symbols)).isNull && !key(numbers, .page(.letters)).isNull, "#+= and ABC")
    let marks = ".,?!'".map { key(numbers, String($0)) }
    check(near(marks[0].width, 49.3) && near(marks[0].minX, 65.75), "five marks fill z to m: \(marks[0])")
    let symbols = KeyTable(look: look(.symbols), width: 402)
    check(!key(symbols, "€").isNull && !key(symbols, .page(.numbers)).isNull, "symbols")

    let pad = KeyTable(look: look(.letters, .digits(decimal: nil)), width: 402)
    check(pad.isPad && pad.blank != nil && pad.places.count == 11, "digits, 0 and delete: \(pad.places.count)")
    check(pad.places.first { $0.kind == .text("2") }?.under == "ABC", "letters under digits")
    check(pad.places.first { $0.kind == .text("9") }?.under == "WXYZ", "letters under 9")
    check(pad.places.allSatisfy { $0.accents.isEmpty }, "a pad offers nothing on a hold")
    check(pad.place(at: CGPoint(x: pad.blank!.midX, y: pad.blank!.midY)) == nil, "the empty cell is no key")
    let decimal = KeyTable(look: look(.letters, .digits(decimal: ",")), width: 402)
    check(decimal.blank == nil && !key(decimal, ",").isNull, "the decimal mark")
    let both = KeyTable(look: look(.letters, .digits(decimal: ","), globe: true), width: 402)
    check(!key(both, .globe).isNull && !key(both, ",").isNull, "a globe and a decimal mark share the cell")

    let sideways = KeyTable(look: look(), width: 874)
    check(near(sideways.sizes.side, 79), "sideways keeps clear of the corners")
    let p = sideways.pitch
    check(near(key(sideways, .shift).width, 1.3 * p - 6) && near(key(sideways, .enter).width, 2 * p - 6), "sideways keys")

    let emoji = KeyTable(look: look(.emoji), width: 402)
    check(emoji.places.map(\.kind) == [.page(.letters), .delete], "ABC and delete under the emoji")
}

// Gaps, the room above row 1, and delete's reach.
do {
    let table = KeyTable(look: look(), width: 402)
    func at(_ x: CGFloat, _ y: CGFloat) -> KeyKind? { table.place(at: CGPoint(x: x, y: y))?.kind }
    check(at(3, 1) == .text("q"), "the corner is q's")
    check(at(2, 80) == .text("a"), "left of a")
    let m = key(table, "m")
    check(at(340, m.midY) == .delete, "delete reaches toward m")
    check(at(337, m.midY) == .text("m"), "but not onto it")
    check(at(399, 210) == .enter, "the bottom corner is return's")
    let globe = KeyTable(look: look(globe: true), width: 402)
    let sign = key(globe, .globe)
    check(globe.place(at: CGPoint(x: sign.midX, y: sign.midY))?.kind != .globe, "the globe is its control's")
}

// MARK: Fingers

func say(_ event: KeyEvent) -> String {
    switch event {
    case .text(let text, _): "text \(text)"
    case .variant(let text): "variant \(text)"
    case .emoji(let text): "emoji \(text)"
    case .space: "space"
    case .enter: "enter"
    case .shiftDown: "shift down"
    case .shiftUp: "shift up"
    case .page(let page): "page \(page)"
    case .pageBack: "back"
    case .delete(.character): "delete"
    case .delete(.words(let count)): "words \(count)"
    case .swipe: "swipe"
    case .cursor(.began): "cursor"
    case .cursor(.moved(let steps)): "moved \(steps)"
    case .cursor(.ended): "cursor ended"
    }
}

/// A tracker and, as the typing model does, the page it asks for.
final class Rig {
    let tracker = TouchTracker()
    let width: CGFloat
    var said: [String] = []
    var events: [KeyEvent] = []
    var clicks: [KeyKind] = []
    private var pageBefore = KeyPage.letters
    var look: KeyLook { didSet { follow() } }

    init(_ width: CGFloat = 402, _ look: KeyLook = KeyLook()) {
        self.width = width
        self.look = look
        follow()
        tracker.onEvent = { [unowned self] event in
            events.append(event)
            said.append(say(event))
            if case .page(let page) = event {
                pageBefore = self.look.page
                self.look.page = page
            }
            if case .pageBack = event { self.look.page = pageBefore }
        }
        tracker.onTouch = { [unowned self] in clicks.append($0) }
    }

    private func follow() {
        tracker.look = look
        tracker.table = KeyTable(look: look, width: width)
    }

    var table: KeyTable { tracker.table! }
    func mid(_ kind: KeyKind) -> CGPoint {
        let frame = key(table, kind)
        precondition(!frame.isNull, "no key \(kind) on \(look.page)")
        return CGPoint(x: frame.midX, y: frame.midY)
    }
    func mid(_ text: String) -> CGPoint { mid(.text(text)) }
    func tap(_ kind: KeyKind, at time: TimeInterval, id: Int = 1) {
        // Found before the touch: a page key changes the keys as the finger lands.
        let point = mid(kind)
        tracker.down(id, at: point, time: time)
        tracker.up(id, at: point, time: time + 0.05)
    }
    func take() -> [String] {
        defer { said = []; events = [] }
        return said
    }
    /// A finger along a line, in steps, a sample every `every` seconds.
    func drag(_ id: Int, from: CGPoint, to: CGPoint, start: TimeInterval, steps: Int, every: TimeInterval = 0.02) {
        for step in 1...steps {
            let part = CGFloat(step) / CGFloat(steps)
            tracker.move(
                id, to: CGPoint(x: from.x + (to.x - from.x) * part, y: from.y + (to.y - from.y) * part),
                time: start + Double(step) * every)
        }
    }
}

// A text key types when let go, at the point the finger landed on.
do {
    let rig = Rig()
    let spot = CGPoint(x: rig.mid("e").x + 4, y: rig.mid("e").y - 3)
    rig.tracker.down(1, at: spot, time: 0)
    check(rig.said.isEmpty && rig.clicks == [.text("e")], "clicks at the touch, types later")
    check(rig.tracker.drawing(at: 0).bubble?.kind == .text("e"), "a bubble at once")
    rig.tracker.up(1, at: CGPoint(x: spot.x + 2, y: spot.y), time: 0.08)
    guard case .text(let text, let at) = rig.events.first else { fatalError("nothing typed") }
    check(text == "e" && at == spot, "e, where it landed")
    check(rig.tracker.drawing(at: 0.1) == TouchTracker.Drawing() && !rig.tracker.needsTicks, "all gone on lift")
}

// Another finger lands: the first key types at once, then the second starts.
do {
    let rig = Rig()
    rig.tracker.down(1, at: rig.mid("t"), time: 0)
    rig.tracker.down(2, at: rig.mid("h"), time: 0.03)
    check(rig.said == ["text t"], "t at once: \(rig.said)")
    check(rig.tracker.drawing(at: 0.03).bubble?.kind == .text("h"), "the bubble is h's")
    rig.tracker.up(1, at: rig.mid("t"), time: 0.06)
    rig.tracker.up(2, at: rig.mid("h"), time: 0.09)
    check(rig.take() == ["text t", "text h"], "t then h, each once")
}

// A finger that slides to another key without swiping types the one it leaves from.
do {
    let rig = Rig(402, look(swipes: false))
    let start = rig.mid("a")
    rig.tracker.down(1, at: start, time: 0)
    rig.drag(1, from: start, to: rig.mid("s"), start: 0, steps: 4)
    check(rig.tracker.drawing(at: 0.1).bubble?.kind == .text("s"), "the bubble follows")
    rig.tracker.up(1, at: rig.mid("s"), time: 0.2)
    guard case .text(let text, let at) = rig.events.first else { fatalError() }
    check(text == "s" && at == start && rig.events.count == 1, "s, with the landing point")
    // Onto a key that is no letter: the last letter it was on stays.
    rig.events = []
    rig.said = []
    rig.tracker.down(2, at: rig.mid("p"), time: 1)
    rig.tracker.move(2, to: rig.mid(.delete), time: 1.1)
    rig.tracker.up(2, at: rig.mid(.delete), time: 1.2)
    check(rig.take() == ["text p"], "p, not a delete")
}

// Shift: down on touch, up at its end, and a slide on to a letter types it in between.
do {
    let rig = Rig()
    rig.tracker.down(1, at: rig.mid(.shift), time: 0)
    check(rig.said == ["shift down"], "shift down on touch")
    rig.tracker.up(1, at: rig.mid(.shift), time: 0.1)
    check(rig.take() == ["shift down", "shift up"], "and up at its end")

    rig.tracker.down(1, at: rig.mid(.shift), time: 1)
    rig.drag(1, from: rig.mid(.shift), to: rig.mid("t"), start: 1, steps: 5)
    check(rig.tracker.drawing(at: 1.1).bubble?.kind == .text("t"), "a bubble on the letter slid to")
    check(rig.tracker.drawing(at: 1.1).pressed.contains { $0.kind == .shift }, "shift stays down")
    rig.tracker.up(1, at: rig.mid("t"), time: 1.2)
    check(rig.take() == ["shift down", "text t", "shift up"], "one capital")

    // A second finger types while shift is held.
    rig.tracker.down(1, at: rig.mid(.shift), time: 2)
    rig.tracker.down(2, at: rig.mid("a"), time: 2.1)
    rig.tracker.up(2, at: rig.mid("a"), time: 2.2)
    rig.tracker.down(3, at: rig.mid("b"), time: 2.3)
    rig.tracker.up(3, at: rig.mid("b"), time: 2.4)
    rig.tracker.up(1, at: rig.mid(.shift), time: 2.5)
    check(rig.take() == ["shift down", "text a", "text b", "shift up"], "shift held over two letters")

    // Slid on to a letter, then another finger lands: typed once.
    rig.tracker.down(1, at: rig.mid(.shift), time: 3)
    rig.tracker.move(1, to: rig.mid("r"), time: 3.1)
    rig.tracker.down(2, at: rig.mid("u"), time: 3.2)
    rig.tracker.up(1, at: rig.mid("r"), time: 3.3)
    rig.tracker.up(2, at: rig.mid("u"), time: 3.4)
    check(rig.take() == ["shift down", "text r", "shift up", "text u"], "r once, then u")
}

// Page keys: on touch down. Slid on to a key and let go: that key, then back.
do {
    let rig = Rig()
    rig.tap(.page(.numbers), at: 0)
    check(rig.take() == ["page numbers"] && rig.look.page == .numbers, "123 on touch down")
    rig.tap(.page(.letters), at: 1)
    check(rig.take() == ["page letters"], "ABC on touch down")

    rig.tracker.down(1, at: rig.mid(.page(.numbers)), time: 2)
    check(rig.said == ["page numbers"], "before the finger leaves")
    check(rig.tracker.drawing(at: 2).pressed.map(\.kind) == [.page(.letters)], "the key now under it is pressed")
    let seven = rig.mid("7")
    rig.drag(1, from: rig.mid(.page(.letters)), to: seven, start: 2, steps: 6)
    check(rig.tracker.drawing(at: 2.2).bubble?.kind == .text("7"), "bubble on 7")
    rig.tracker.up(1, at: seven, time: 2.3)
    check(rig.take() == ["page numbers", "text 7", "back"], "7, then back to letters")
    check(rig.look.page == .letters, "letters again")

    // Held with one thumb while another types: the number, no way back.
    rig.tracker.down(1, at: rig.mid(.page(.numbers)), time: 3)
    rig.tap(.text("1"), at: 3.1, id: 2)
    rig.tracker.up(1, at: rig.mid(.page(.letters)), time: 3.3)
    check(rig.take() == ["page numbers", "text 1"] && rig.look.page == .numbers, "stays on numbers")

    // Emoji types at lift, on the key.
    rig.look.page = .letters
    rig.tracker.down(1, at: rig.mid(.page(.emoji)), time: 4)
    check(rig.said.isEmpty, "not before the lift")
    rig.tracker.up(1, at: rig.mid(.page(.emoji)), time: 4.1)
    check(rig.take() == ["page emoji"], "emoji page")
    // Another finger that lands meanwhile means a key it sees, not an emoji.
    rig.look.page = .letters
    rig.tracker.down(1, at: rig.mid(.page(.emoji)), time: 4.5)
    let space = rig.mid(.space)
    rig.tracker.down(2, at: space, time: 4.55)
    rig.tracker.up(2, at: space, time: 4.6)
    check(rig.look.page == .letters && !rig.take().contains("page emoji"), "no page under a second finger")
    rig.tracker.cancelAll()
    rig.look.page = .letters
    _ = rig.take()
    rig.tracker.down(1, at: rig.mid(.page(.emoji)), time: 5)
    rig.tracker.up(1, at: rig.mid("q"), time: 5.1)
    check(rig.take().isEmpty, "not off the key")
}

// Swipe: on letters, one finger, after it left its key by 8 and went 0.9 of a pitch.
do {
    let rig = Rig()
    let h = rig.mid("h")
    rig.tracker.down(1, at: h, time: 0)
    rig.tracker.move(1, to: CGPoint(x: h.x - 20, y: h.y), time: 0.05)
    check(rig.tracker.drawing(at: 0.05).trail.isEmpty, "not yet: it went half a key")
    rig.drag(1, from: CGPoint(x: h.x - 20, y: h.y), to: rig.mid("e"), start: 0.05, steps: 5)
    check(rig.tracker.drawing(at: 0.15).bubble == nil && rig.tracker.drawing(at: 0.15).pressed.isEmpty, "no bubble")
    check(!rig.tracker.drawing(at: 0.15).trail.isEmpty, "a trail")
    check(rig.tracker.drawing(at: 2).trail.isEmpty, "of the last quarter second only")
    rig.drag(1, from: rig.mid("e"), to: rig.mid("l"), start: 0.15, steps: 5)
    rig.tracker.up(1, at: rig.mid("l"), time: 0.3)
    check(rig.take() == ["swipe"], "one swipe, no letters")

    rig.tracker.down(1, at: h, time: 1)
    rig.drag(1, from: h, to: rig.mid("e"), start: 1, steps: 5)
    rig.drag(1, from: rig.mid("e"), to: rig.mid("o"), start: 1.1, steps: 5)
    rig.tracker.up(1, at: rig.mid("o"), time: 1.3)
    guard case .swipe(let path) = rig.events.last else { fatalError("no swipe") }
    check(path.count >= 10 && path.first!.x == h.x && path.first!.time == 1, "the path from the landing on")
    check(abs(path.last!.x - rig.mid("o").x) < 0.1 && path.last!.time == 1.3, "to the lift")
    _ = rig.take()

    // Short and quick: a sloppy tap on the first key.
    rig.tracker.down(1, at: rig.mid("f"), time: 2)
    let slip = CGPoint(x: rig.mid("f").x + 40, y: rig.mid("f").y)
    rig.tracker.move(1, to: slip, time: 2.04)
    rig.tracker.up(1, at: slip, time: 2.07)
    check(rig.take() == ["text f"], "f, not a swipe")

    // A second finger ends it first.
    rig.tracker.down(1, at: rig.mid("c"), time: 3)
    rig.drag(1, from: rig.mid("c"), to: rig.mid("a"), start: 3, steps: 6)
    rig.tracker.down(2, at: rig.mid("t"), time: 3.3)
    check(rig.said == ["swipe"], "swipe at once: \(rig.said)")
    rig.tracker.up(1, at: rig.mid("a"), time: 3.4)
    rig.tracker.up(2, at: rig.mid("t"), time: 3.45)
    check(rig.take() == ["swipe", "text t"], "then the tap")

    // Not where the field does not swipe, nor on numbers, nor from shift.
    for plain in [look(swipes: false), look(.numbers)] {
        let other = Rig(402, plain)
        let first = plain.page == .numbers ? "1" : "q"
        let last = plain.page == .numbers ? "8" : "i"
        other.tracker.down(1, at: other.mid(first), time: 0)
        other.drag(1, from: other.mid(first), to: other.mid(last), start: 0, steps: 8)
        other.tracker.up(1, at: other.mid(last), time: 0.5)
        check(other.take() == ["text \(last)"], "no swipe on \(plain.page) \(plain.swipes)")
    }
    // Shift may rest while the other finger writes a word.
    rig.tracker.down(1, at: rig.mid(.shift), time: 4)
    rig.tracker.down(2, at: rig.mid("h"), time: 4.1)
    rig.drag(2, from: rig.mid("h"), to: rig.mid("q"), start: 4.1, steps: 6)
    rig.tracker.up(2, at: rig.mid("q"), time: 4.4)
    rig.tracker.up(1, at: rig.mid(.shift), time: 4.5)
    check(rig.take() == ["shift down", "swipe", "shift up"], "a capital word")
}

// Holding a key with accents opens them after 0.4 s.
do {
    let rig = Rig()
    let e = rig.mid("e")
    rig.tracker.down(1, at: e, time: 0)
    rig.tracker.tick(0.39)
    check(rig.tracker.drawing(at: 0.39).accents == nil, "not at 0.39")
    rig.tracker.tick(0.4)
    let row = rig.tracker.drawing(at: 0.4).accents
    check(row?.cells == ["e", "è", "é", "ê", "ë", "ē", "ė", "ę"], "the row: \(row?.cells ?? [])")
    check(rig.tracker.drawing(at: 0.4).bubble == nil, "the bubble has become the row")
    rig.tracker.up(1, at: CGPoint(x: e.x + 5, y: e.y), time: 0.8)
    check(rig.take() == ["text e"], "under 6 points: its own sign, as a tap would type it")

    rig.tracker.down(1, at: e, time: 1)
    rig.tracker.tick(1.4)
    let cell = rig.tracker.drawing(at: 1.4).accents!.frames[2]
    rig.tracker.move(1, to: CGPoint(x: cell.midX, y: e.y), time: 1.5)
    check(rig.tracker.drawing(at: 1.5).accents?.picked == 2, "slid to é")
    rig.tracker.up(1, at: CGPoint(x: cell.midX, y: e.y), time: 1.6)
    check(rig.take() == ["variant é"], "é")

    // In capitals where shift is on, and past the row's end its last cell.
    rig.look.shift = .once
    rig.tracker.down(1, at: rig.mid("s"), time: 2)
    rig.tracker.tick(2.4)
    check(rig.tracker.drawing(at: 2.4).accents?.cells == ["S", "ẞ", "Ś", "Š"], "capitals")
    rig.tracker.up(1, at: CGPoint(x: 401, y: 0), time: 2.5)
    check(rig.take() == ["variant Š"], "the end cell")
    rig.look.shift = .off

    // Near the right edge the row runs to the left.
    rig.tracker.down(1, at: rig.mid("o"), time: 3)
    rig.tracker.tick(3.4)
    let right = rig.tracker.drawing(at: 3.4).accents!
    check(right.frames[1].midX < right.frames[0].midX, "toward the middle")
    check(right.frames.allSatisfy { $0.maxX <= 400 && $0.minX >= 2 }, "inside the edges")
    rig.tracker.cancel(1)
    check(rig.take().isEmpty, "a cancelled hold types nothing")

    // Moved more than 10: no row.
    rig.tracker.down(1, at: e, time: 4)
    rig.tracker.move(1, to: CGPoint(x: e.x + 12, y: e.y), time: 4.1)
    rig.tracker.move(1, to: e, time: 4.2)
    rig.tracker.tick(4.6)
    check(rig.tracker.drawing(at: 4.6).accents == nil, "moved: no row")
    rig.tracker.up(1, at: e, time: 4.7)
    _ = rig.take()

    // Keys without accents keep their bubble; a slow tap still types.
    rig.tracker.down(1, at: rig.mid("q"), time: 5)
    rig.tracker.tick(5.5)
    check(rig.tracker.drawing(at: 5.5).accents == nil && rig.tracker.drawing(at: 5.5).bubble != nil, "q has none")
    rig.tracker.up(1, at: rig.mid("q"), time: 5.6)
    check(rig.take() == ["text q"], "q")

    // A second finger takes the picked one first.
    rig.tracker.down(1, at: rig.mid("a"), time: 6)
    rig.tracker.tick(6.4)
    rig.tracker.down(2, at: rig.mid("b"), time: 6.5)
    rig.tracker.up(1, at: rig.mid("a"), time: 6.6)
    rig.tracker.up(2, at: rig.mid("b"), time: 6.7)
    check(rig.take() == ["text a", "text b"], "a then b")
}

// Delete: after 0.12 s or at the lift, then from 0.5 s on every 0.1 s, and after 21 two words at a time.
do {
    let rig = Rig()
    let spot = rig.mid(.delete)
    rig.tracker.down(1, at: spot, time: 0)
    check(rig.said.isEmpty && rig.tracker.drawing(at: 0).pressed.map(\.kind) == [.delete], "pressed, nothing yet")
    rig.tracker.up(1, at: spot, time: 0.05)
    check(rig.take() == ["delete"], "a quick tap deletes at the lift")

    rig.tracker.down(1, at: spot, time: 10)
    rig.tracker.tick(10.11)
    check(rig.said.isEmpty, "not before 0.12")
    var times: [TimeInterval] = []
    // Every sixtieth of a second, as a display link would.
    var time = 10.0
    while times.count < 25, time < 20 {
        time += 1.0 / 600
        let before = rig.said.count
        rig.tracker.tick(time)
        if rig.said.count > before { times.append(time - 10) }
        check(rig.said.count - before <= 1, "one at a time")
    }
    func about(_ value: TimeInterval, _ want: TimeInterval) -> Bool { abs(value - want) < 0.004 }
    check(about(times[0], 0.12), "first at 0.12: \(times[0])")
    check(about(times[1], 0.62) && about(times[2], 0.72) && about(times[3], 0.82), "then 0.5, then each 0.1: \(times[1...3])")
    check(about(times[20] - times[19], 0.1), "up to 21 characters")
    check(about(times[21] - times[20], 0.354) && about(times[22] - times[21], 0.354), "then every 0.354")
    check(rig.said.prefix(21).allSatisfy { $0 == "delete" } && rig.said[21] == "words 2", "two words: \(rig.said.suffix(5))")
    rig.tracker.up(1, at: spot, time: time + 0.01)
    check(rig.said.count == 25, "nothing more at the lift")
    check(rig.clicks.filter { $0 == .delete }.count == 26, "a click for the tap, the hold and each repeat: \(rig.clicks.count)")
    _ = rig.take()

    // Cancelled before it deleted anything: nothing.
    rig.tracker.down(1, at: spot, time: 30)
    rig.tracker.cancel(1)
    rig.tracker.tick(31)
    check(rig.take().isEmpty, "a cancelled delete deletes nothing")

    // A late tick deletes once.
    rig.tracker.down(1, at: spot, time: 40)
    rig.tracker.tick(43)
    check(rig.take() == ["delete"], "no burst after a stall")
    rig.tracker.cancel(1)

    // A letter typed before delete's first step comes after it.
    rig.tracker.down(1, at: spot, time: 50)
    rig.tracker.down(2, at: rig.mid("x"), time: 50.05)
    rig.tracker.up(2, at: rig.mid("x"), time: 50.08)
    rig.tracker.up(1, at: spot, time: 50.1)
    check(rig.take() == ["delete", "text x"], "in order")
}

// Space: types at lift; held, it is a trackpad.
do {
    let rig = Rig()
    let space = rig.mid(.space)
    rig.tap(.space, at: 0)
    check(rig.take() == ["space"], "space")

    rig.tracker.down(1, at: space, time: 1)
    rig.tracker.tick(1.39)
    check(rig.said.isEmpty, "not at 0.39")
    rig.tracker.tick(1.4)
    check(rig.said == ["cursor"] && rig.tracker.drawing(at: 1.4).isTrackpad, "the trackpad")
    // Slowly: one character every 9 points or so, sideways only.
    var x = space.x
    var time = 1.5
    for _ in 1...36 {
        x += 1
        time += 1.0 / 60
        rig.tracker.move(1, to: CGPoint(x: x, y: space.y), time: time)
    }
    let slow = rig.said.filter { $0 == "moved 1" }.count
    check(slow == 4 && rig.said.count == 5, "4 characters for 36 slow points: \(rig.said)")
    rig.tracker.move(1, to: CGPoint(x: x, y: space.y - 100), time: time + 0.1)
    check(rig.said.count == 5, "up and down does nothing")
    // Another finger is ignored meanwhile.
    rig.tracker.down(2, at: rig.mid("a"), time: time + 0.2)
    rig.tracker.up(2, at: rig.mid("a"), time: time + 0.3)
    rig.tracker.up(1, at: CGPoint(x: x, y: space.y), time: time + 0.4)
    check(rig.said.last == "cursor ended" && !rig.said.contains("space") && !rig.said.contains("text a"), "ended: \(rig.said)")
    _ = rig.take()

    // Faster goes further, and to the left counts down.
    func steps(_ each: CGFloat, every: TimeInterval) -> Int {
        let rig = Rig()
        rig.tracker.down(1, at: space, time: 0)
        rig.tracker.tick(0.4)
        var x = space.x
        var time = 0.5
        for _ in 1...Int(abs(60 / each)) {
            x += each
            time += every
            rig.tracker.move(1, to: CGPoint(x: x, y: space.y), time: time)
        }
        return rig.events.reduce(0) { sum, event in
            if case .cursor(.moved(let steps)) = event { sum + steps } else { sum }
        }
    }
    let slowly = steps(1, every: 1.0 / 60)
    let fast = steps(12, every: 1.0 / 60)
    check(slowly == 6 && fast > slowly * 2 - 1, "faster goes further: \(slowly) \(fast)")
    check(steps(-1, every: 1.0 / 60) == -6, "to the left")
    check(steps(0.5, every: 1.0 / 120) == slowly, "the same on a 120 Hz screen")
    check(TouchTracker.gain(2) == 1.16 && abs(TouchTracker.gain(5.92) - 1.787) < 0.001, "the curve joins")

    // Far from where it landed: no trackpad, a space at the lift.
    rig.tracker.down(1, at: space, time: 5)
    rig.tracker.move(1, to: CGPoint(x: space.x + 30, y: space.y), time: 5.1)
    rig.tracker.tick(5.5)
    rig.tracker.up(1, at: CGPoint(x: space.x + 30, y: space.y), time: 5.6)
    check(rig.take() == ["space"], "no trackpad after a move")
}

// Return types at lift, on the key; not enabled, nothing.
do {
    let rig = Rig()
    rig.tap(.enter, at: 0)
    check(rig.take() == ["enter"], "return")
    rig.tracker.down(1, at: rig.mid(.enter), time: 1)
    rig.tracker.up(1, at: rig.mid("p"), time: 1.1)
    check(rig.take().isEmpty, "not off the key")
    rig.look.enter.isEnabled = false
    rig.clicks = []
    rig.tap(.enter, at: 2)
    check(rig.take().isEmpty && rig.clicks.isEmpty, "not enabled: nothing, no click")
}

// Cancel: nothing more is typed, but what began ends.
do {
    let rig = Rig()
    rig.tracker.down(1, at: rig.mid("g"), time: 0)
    rig.tracker.cancel(1)
    rig.tracker.down(2, at: rig.mid(.shift), time: 1)
    rig.tracker.move(2, to: rig.mid("j"), time: 1.1)
    rig.tracker.cancel(2)
    rig.tracker.down(3, at: rig.mid(.space), time: 2)
    rig.tracker.tick(2.5)
    rig.tracker.cancel(3)
    check(rig.take() == ["shift down", "shift up", "cursor", "cursor ended"], "began and ended")

    rig.tracker.down(1, at: rig.mid(.shift), time: 3)
    rig.tracker.down(2, at: rig.mid("k"), time: 3.1)
    rig.tracker.cancelAll()
    rig.tracker.up(1, at: rig.mid(.shift), time: 3.2)
    rig.tracker.up(2, at: rig.mid("k"), time: 3.2)
    check(rig.take() == ["shift down", "shift up"] && !rig.tracker.needsTicks, "all forgotten")
}

// Pads of digits have no bubble, and their empty cell no key.
do {
    let rig = Rig(402, look(.letters, .digits(decimal: nil)))
    rig.tracker.down(1, at: rig.mid("5"), time: 0)
    check(rig.tracker.drawing(at: 0).bubble == nil && rig.tracker.drawing(at: 0).pressed.count == 1, "pressed, no bubble")
    rig.tracker.up(1, at: rig.mid("5"), time: 0.1)
    let blank = rig.table.blank!
    rig.tracker.down(2, at: CGPoint(x: blank.midX, y: blank.midY), time: 1)
    rig.tracker.up(2, at: CGPoint(x: blank.midX, y: blank.midY), time: 1.1)
    check(rig.take() == ["text 5"], "nothing from the empty cell")
}

print(failures == 0 ? "touch: all checks passed" : "touch: \(failures) failed")
exit(failures == 0 ? 0 : 1)
