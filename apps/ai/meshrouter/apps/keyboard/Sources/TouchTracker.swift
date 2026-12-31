import CoreGraphics
import Foundation

/// What fingers on the keys mean: which key, and when it types. No views here: touches and their times go in,
/// `KeyEvent`s come out through `onEvent`, and `drawing(at:)` says what to show.
///
/// `onEvent` may change `look` and `table` at once (a page key does), so nothing here holds on to them
/// across a call of it.
final class TouchTracker {
    /// The row a held key opens.
    struct Accents: Equatable {
        var key: KeyPlace
        /// The key's own sign first.
        var cells: [String]
        var frames: [CGRect]
        var picked = 0
    }

    struct Drawing: Equatable {
        var pressed: [KeyPlace] = []
        /// The key whose sign is shown large over it.
        var bubble: KeyPlace?
        var accents: Accents?
        var trail: [CGPoint] = []
        /// The space bar is a trackpad: the signs go blank.
        var isTrackpad = false
    }

    static let holdTime: TimeInterval = 0.4
    static let firstDelete: TimeInterval = 0.12
    static let deleteWait: TimeInterval = 0.5
    static let deleteEvery: TimeInterval = 0.1
    static let wordsAfter = 21
    static let wordsEvery: TimeInterval = 0.354
    static let trailTime: TimeInterval = 0.25
    /// Points of finger for one character of the cursor, when it moves slowly.
    static let cursorStep: CGFloat = 9

    var look = KeyLook()
    var table: KeyTable?
    var onEvent: ((KeyEvent) -> Void)?
    /// A finger landed on a key, or a held delete repeats.
    var onTouch: ((KeyKind) -> Void)?

    private enum Role {
        /// Types when let go.
        case key
        case shift
        case page
        case delete
        case swipe
        case accents(Accents, openedAt: CGFloat)
        case trackpad
        /// Already typed: its end does nothing.
        case spent
    }

    private struct Finger {
        let id: Int
        var role: Role
        /// Where it landed.
        let first: KeyPlace
        /// The key it would type if let go now.
        var under: KeyPlace
        let start: CGPoint
        let began: TimeInterval
        var point: CGPoint
        var time: TimeInterval
        var farthest: CGFloat = 0
        var travelled: CGFloat = 0
        var path: [TouchPoint] = []
        /// The next step of a held delete.
        var due: TimeInterval = 0
        var deleted = 0
        /// The trackpad's rest of a character.
        var carry: CGFloat = 0
        /// Shift slid on to this letter, and a second finger has typed it already.
        var typed: KeyPlace?
    }

    private var fingers: [Finger] = []

    /// A display link is worth running only then.
    var needsTicks: Bool { !fingers.isEmpty }

    // MARK: Touches

    func down(_ id: Int, at point: CGPoint, time: TimeInterval) {
        // Nothing types beside a cursor being moved.
        guard !fingers.contains(where: { if case .trackpad = $0.role { true } else { false } }) else { return }
        // The next finger types what the ones before it are on.
        for other in fingers.map(\.id) { commit(other, at: time) }
        guard let table, let key = table.place(at: point) else { return }
        if key.kind == .enter, !look.enter.isEnabled { return }

        var finger = Finger(
            id: id, role: .key, first: key, under: key, start: point, began: time, point: point, time: time)
        var event: KeyEvent?
        switch key.kind {
        case .shift:
            finger.role = .shift
            event = .shiftDown
        case .page(let page) where page != .emoji:
            finger.role = .page
            event = .page(page)
        case .delete:
            finger.role = .delete
            finger.due = time + Self.firstDelete
        case .text:
            finger.path = [TouchPoint(x: point.x, y: point.y, time: time)]
        default: break
        }
        fingers.append(finger)
        onTouch?(key.kind)
        guard let event else { return }
        onEvent?(event)
        // The page changed under the finger.
        if case .page = event, let index = index(of: id), let now = self.table?.place(at: fingers[index].point) {
            fingers[index].under = now
        }
    }

    func move(_ id: Int, to point: CGPoint, time: TimeInterval) {
        guard let index = index(of: id), let table else { return }
        var finger = fingers[index]
        let before = finger.point
        let waited = time - finger.time
        finger.travelled += hypot(point.x - before.x, point.y - before.y)
        finger.farthest = max(finger.farthest, hypot(point.x - finger.start.x, point.y - finger.start.y))
        finger.point = point
        finger.time = time
        if !finger.path.isEmpty { finger.path.append(TouchPoint(x: point.x, y: point.y, time: time)) }

        var event: KeyEvent?
        switch finger.role {
        case .key:
            if startsSwipe(finger) {
                finger.role = .swipe
            } else if let near = table.place(at: point) {
                // A letter that slides off the letters keeps the last one it was on.
                if case .text = finger.first.kind {
                    if case .text = near.kind { finger.under = near }
                } else {
                    finger.under = near
                }
            }
        case .shift, .page:
            if let near = table.place(at: point) { finger.under = near }
        case .accents(var accents, let openedAt):
            accents.picked = abs(point.x - openedAt) < 6 ? 0 : Self.cell(at: point.x, in: accents.frames)
            finger.role = .accents(accents, openedAt: openedAt)
        case .trackpad:
            // Faster fingers go further. The speed is in points per sixtieth of a second, so a phone that
            // reports 120 times a second moves the same.
            let sideways = point.x - before.x
            let step = abs(sideways) / CGFloat(min(max(waited, 1.0 / 240), 1.0 / 30) * 60)
            finger.carry += sideways * Self.gain(step)
            let characters = Int(finger.carry / Self.cursorStep)
            if characters != 0 {
                finger.carry -= CGFloat(characters) * Self.cursorStep
                event = .cursor(.moved(characters))
            }
        case .swipe, .delete, .spent: break
        }
        fingers[index] = finger
        if let event { onEvent?(event) }
    }

    func up(_ id: Int, at point: CGPoint, time: TimeInterval) {
        move(id, to: point, time: time)
        // What a hold was due counts, even if no tick came.
        tick(time)
        guard let index = index(of: id) else { return }
        let finger = fingers.remove(at: index)
        var events: [KeyEvent] = []
        switch finger.role {
        case .key: events = typing(finger)
        case .swipe: events = [swiped(finger, at: time)]
        case .accents(let accents, _): events = [picked(accents, finger)]
        case .page:
            if let text = slid(finger) { events = [.text(text, at: finger.point), .pageBack] }
        case .shift:
            if let text = slid(finger), finger.typed != finger.under { events = [.text(text, at: finger.point)] }
            events.append(.shiftUp)
        case .delete:
            if finger.deleted == 0 { events = [.delete(.character)] }
        case .trackpad: events = [.cursor(.ended)]
        case .spent: break
        }
        for event in events { onEvent?(event) }
    }

    /// The system took the touch away: it types nothing.
    func cancel(_ id: Int) {
        guard let index = index(of: id) else { return }
        let finger = fingers.remove(at: index)
        switch finger.role {
        case .shift: onEvent?(.shiftUp)
        case .trackpad: onEvent?(.cursor(.ended))
        default: break
        }
    }

    func cancelAll() {
        for id in fingers.map(\.id) { cancel(id) }
    }

    /// Types what the fingers are on now, as when another one lands.
    func commitAll(at time: TimeInterval) {
        for id in fingers.map(\.id) { commit(id, at: time) }
    }

    // MARK: Time

    func tick(_ time: TimeInterval) {
        for id in fingers.map(\.id) {
            guard let index = index(of: id) else { continue }
            var finger = fingers[index]
            var event: KeyEvent?
            // The first one clicked as the finger landed.
            var repeats = false
            switch finger.role {
            case .delete:
                // Half a microsecond of slack for times that were added up.
                guard time >= finger.due - 5e-7 else { continue }
                repeats = finger.deleted > 0
                if finger.deleted < Self.wordsAfter {
                    event = .delete(.character)
                    finger.deleted += 1
                    let wait = finger.deleted == 1
                        ? Self.deleteWait : finger.deleted == Self.wordsAfter ? Self.wordsEvery : Self.deleteEvery
                    finger.due += wait
                    // A late tick never deletes several at once.
                    if finger.due <= time { finger.due = time + wait }
                } else {
                    event = .delete(.words(2))
                    finger.due += Self.wordsEvery
                    if finger.due <= time { finger.due = time + Self.wordsEvery }
                }
            case .key:
                guard time - finger.began >= Self.holdTime - 5e-7 else { continue }
                if finger.first.kind == .space, finger.farthest <= 16 {
                    finger.role = .trackpad
                    event = .cursor(.began)
                } else if case .text = finger.first.kind, finger.farthest <= 10, !finger.under.accents.isEmpty,
                    let table
                {
                    let cells = KeyTable.cells(finger.under, capital: look.shift != .off)
                    let accents = Accents(key: finger.under, cells: cells, frames: table.accentFrames(finger.under))
                    finger.role = .accents(accents, openedAt: finger.point.x)
                } else {
                    continue
                }
            default: continue
            }
            fingers[index] = finger
            if repeats { onTouch?(.delete) }
            if let event { onEvent?(event) }
        }
    }

    // MARK: What to draw

    func drawing(at time: TimeInterval) -> Drawing {
        var drawing = Drawing()
        for finger in fingers {
            var shown: KeyPlace?
            switch finger.role {
            case .key:
                // Return and the emoji key type only with the finger on them.
                let off = (finger.first.kind == .enter || finger.first.kind == .page(.emoji))
                    && finger.under.kind != finger.first.kind
                if finger.first.kind == .space { shown = finger.first } else if !off { shown = finger.under }
            case .shift:
                // Shift stays down while its finger is on a letter.
                drawing.pressed.append(finger.first)
                if case .text = finger.under.kind { shown = finger.under }
            case .page:
                shown = finger.under
            case .delete:
                shown = finger.first
            case .accents(let accents, _):
                drawing.accents = accents
                drawing.pressed.append(finger.under)
                drawing.bubble = nil
            case .trackpad:
                drawing.isTrackpad = true
            case .swipe:
                drawing.trail = finger.path.filter { $0.time >= time - Self.trailTime }.map { CGPoint(x: $0.x, y: $0.y) }
                drawing.bubble = nil
            case .spent: break
            }
            guard let shown else { continue }
            drawing.pressed.append(shown)
            if case .text = shown.kind, table?.isPad == false { drawing.bubble = shown }
        }
        return drawing
    }

    // MARK: Parts

    private func index(of id: Int) -> Int? { fingers.firstIndex { $0.id == id } }

    /// Another finger landed: this one types now.
    private func commit(_ id: Int, at time: TimeInterval) {
        guard let index = index(of: id) else { return }
        var finger = fingers[index]
        var events: [KeyEvent] = []
        switch finger.role {
        case .key:
            // The page turns when its own finger is let go: the one that lands now meant a key of this page.
            if finger.first.kind == .page(.emoji) { return }
            events = typing(finger)
            finger.role = .spent
        case .swipe:
            events = [swiped(finger, at: time)]
            finger.role = .spent
        case .accents(let accents, _):
            events = [picked(accents, finger)]
            finger.role = .spent
        case .page:
            guard let text = slid(finger) else { return }
            events = [.text(text, at: finger.point), .pageBack]
            finger.role = .spent
        case .shift:
            guard let text = slid(finger), finger.typed != finger.under else { return }
            events = [.text(text, at: finger.point)]
            finger.typed = finger.under
        case .delete:
            // It goes on repeating, but the first one comes before the next key.
            guard finger.deleted == 0 else { return }
            events = [.delete(.character)]
            finger.deleted = 1
            finger.due = time + Self.deleteWait
        case .trackpad, .spent: return
        }
        fingers[index] = finger
        for event in events { onEvent?(event) }
    }

    private func typing(_ finger: Finger) -> [KeyEvent] {
        switch finger.first.kind {
        case .text:
            guard case .text(let text) = finger.under.kind else { return [] }
            return [.text(text, at: finger.start)]
        case .space: return [.space]
        case .enter: return finger.under.kind == .enter && look.enter.isEnabled ? [.enter] : []
        case .page(.emoji): return finger.under.kind == .page(.emoji) ? [.page(.emoji)] : []
        default: return []
        }
    }

    /// The letter a finger from shift or a page key has slid on to.
    private func slid(_ finger: Finger) -> String? {
        guard case .text(let text) = finger.under.kind,
            KeyTable.distance(finger.point, finger.first.frame) > 0
        else { return nil }
        return text
    }

    private func startsSwipe(_ finger: Finger) -> Bool {
        guard look.swipes, look.page == .letters, let table, !table.isPad,
            case .text(let text) = finger.first.kind, text.count == 1, text.first?.isLetter == true,
            KeyTable.distance(finger.point, finger.first.frame) >= 8,
            hypot(finger.point.x - finger.start.x, finger.point.y - finger.start.y) >= 0.9 * table.pitch
        else { return false }
        // One finger writes a word. Shift may rest on its key.
        return !fingers.contains { other in
            guard other.id != finger.id else { return false }
            switch other.role {
            case .shift, .spent: return false
            default: return true
            }
        }
    }

    private func swiped(_ finger: Finger, at time: TimeInterval) -> KeyEvent {
        // A flick that short and quick is a sloppy tap on the key it began on.
        if time - finger.began < 0.1, finger.travelled < 1.3 * (table?.pitch ?? 0),
            case .text(let text) = finger.first.kind
        {
            return .text(text, at: finger.start)
        }
        return .swipe(finger.path)
    }

    private func picked(_ accents: Accents, _ finger: Finger) -> KeyEvent {
        // The key's own sign is typed as a tap would: shift, smart quotes and correction apply.
        if accents.picked == 0, case .text(let text) = accents.key.kind { return .text(text, at: finger.start) }
        return .variant(accents.cells[accents.picked])
    }

    /// The cell under a finger that is this far along; the end one past the row.
    private static func cell(at x: CGFloat, in frames: [CGRect]) -> Int {
        frames.indices.min { abs(frames[$0].midX - x) < abs(frames[$1].midX - x) } ?? 0
    }

    /// How much further the cursor goes for a finger moving `step` points in a sixtieth of a second.
    static func gain(_ step: CGFloat) -> CGFloat {
        if step <= 2 { return 1 + 0.04 * step * step }
        if step <= 5.92 { return 1.16 + 0.16 * (step - 2) }
        return 1.787 * pow(step / 5.92, 0.389)
    }
}
