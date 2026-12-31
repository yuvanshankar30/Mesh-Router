import CoreGraphics
import Foundation

/// One key of the area under the bar: what it does and where its face is.
struct KeyPlace: Equatable {
    var kind: KeyKind
    /// In the key area's coordinates: y 0 is the bar's lower edge.
    var frame: CGRect
    /// The letters under a digit of a pad.
    var under: String?
    /// What holding it offers besides its own sign, in lower case.
    var accents: [String] = []
}

/// Which keys there are and where, for one look and width. Also where the pop-ups of a key go. No views.
struct KeyTable: Equatable {
    let sizes: KeySizes
    let places: [KeyPlace]
    /// The empty cell of a pad of digits: a finger there is on no key.
    let blank: CGRect?
    let isPad: Bool

    /// One letter and the gap beside it.
    var pitch: CGFloat { (sizes.width - 2 * sizes.side + sizes.columnGap) / 10 }

    /// How far delete reaches toward the letters.
    static let deleteReach: CGFloat = 8
    /// Pop-ups keep this far from the left and right edges.
    static let edge: CGFloat = 2
    /// The row of emoji signs under the grid.
    static func emojiRow(_ sizes: KeySizes) -> CGFloat { sizes.isSideways ? 32 : 40 }

    init(look: KeyLook, width: CGFloat) {
        let sizes = KeySizes(width: width)
        self.sizes = sizes
        let side = sizes.side
        let gap = sizes.columnGap
        let pitch = (width - 2 * side + gap) / 10
        let letter = pitch - gap
        let height = sizes.key
        // Sideways the keys beside the letters are wider and those of the last row narrower.
        let shiftWidth = sizes.isSideways ? 1.3 * pitch - 6 : 1.25 * pitch - 4
        let small = sizes.isSideways ? pitch - 6 : 1.25 * pitch - 6
        func y(_ row: Int) -> CGFloat { sizes.top + CGFloat(row) * (height + sizes.rowGap) }

        var places: [KeyPlace] = []
        var blank: CGRect?
        // A pad of digits types nothing but its digits and mark.
        let pad = if case .digits = look.rows { true } else { false }
        func add(_ kind: KeyKind, _ x: CGFloat, _ row: Int, _ width: CGFloat, under: String? = nil) {
            var place = KeyPlace(kind: kind, frame: CGRect(x: x, y: y(row), width: width, height: height), under: under)
            if case .text(let text) = kind, !pad { place.accents = Self.accents(text, rows: look.rows, row: row) }
            places.append(place)
        }
        func line(_ keys: String, _ row: Int, from start: CGFloat) {
            for (index, key) in keys.enumerated() {
                add(.text(String(key)), start + CGFloat(index) * pitch, row, letter)
            }
        }
        func delete() { add(.delete, width - side - shiftWidth, 2, shiftWidth) }

        isPad = pad
        if case .digits(let decimal) = look.rows {
            let column = (width - 2 * side - 2 * gap) / 3
            func x(_ index: Int) -> CGFloat { side + CGFloat(index) * (column + gap) }
            let letters: [String] = ["", "ABC", "DEF", "GHI", "JKL", "MNO", "PQRS", "TUV", "WXYZ"]
            for (index, under) in letters.enumerated() {
                add(.text("\(index + 1)"), x(index % 3), index / 3, column, under: under)
            }
            // iOS asks for a globe of ours on some phones, so it shares the cell with the decimal key.
            if let decimal, look.hasGlobe {
                add(.globe, x(0), 3, (column - gap) / 2)
                add(.text(decimal), x(0) + (column + gap) / 2, 3, (column - gap) / 2)
            } else if let decimal {
                add(.text(decimal), x(0), 3, column)
            } else if look.hasGlobe {
                add(.globe, x(0), 3, column)
            } else {
                blank = CGRect(x: x(0), y: y(3), width: column, height: height)
            }
            add(.text("0"), x(1), 3, column, under: "")
            add(.delete, x(2), 3, column)
        } else if look.page == .emoji {
            let row = Self.emojiRow(sizes)
            let top = sizes.area - sizes.bottom - row
            places.append(KeyPlace(kind: .page(.letters), frame: CGRect(x: side, y: top, width: small, height: row)))
            places.append(
                KeyPlace(kind: .delete, frame: CGRect(x: width - side - shiftWidth, y: top, width: shiftWidth, height: row)))
        } else {
            switch look.page {
            case .letters:
                line("qwertyuiop", 0, from: side)
                line("asdfghjkl", 1, from: side + pitch / 2)
                add(.shift, side, 2, shiftWidth)
                line("zxcvbnm", 2, from: side + 1.5 * pitch)
                delete()
            case .numbers, .symbols, .emoji:
                let numbers = look.page == .numbers
                line(numbers ? "1234567890" : "[]{}#%^*+=", 0, from: side)
                line(numbers ? "-/:;()$&@\"" : "_\\|~<>€£¥•", 1, from: side)
                add(.page(numbers ? .symbols : .numbers), side, 2, shiftWidth)
                // Five marks fill the room of the seven letters.
                let mark = (7 * pitch - 30) / 5
                for (index, key) in ".,?!'".enumerated() {
                    add(.text(String(key)), side + 1.5 * pitch + CGFloat(index) * (mark + gap), 2, mark)
                }
                delete()
            }

            var x = side
            add(.page(look.page == .letters ? .numbers : .letters), x, 3, small)
            x += small + gap
            if look.hasGlobe {
                add(.globe, x, 3, small)
                x += small + gap
            }
            add(.page(.emoji), x, 3, small)
            x += small + gap
            let factor: CGFloat = look.rows == .search ? 1.75 : sizes.isSideways ? 2 : 2.5
            let enter = factor * pitch - 6
            let enterX = width - side - enter
            let room = enterX - gap - x
            switch look.rows {
            case .normal, .digits:
                add(.space, x, 3, room)
            case .web:
                let each = (room - 2 * gap) / 3
                for (index, key) in [".", "/", ".com"].enumerated() {
                    add(.text(key), x + CGFloat(index) * (each + gap), 3, each)
                }
            case .email, .social:
                let each = small
                add(.space, x, 3, room - 2 * (each + gap))
                let keys = look.rows == .email ? ["@", "."] : ["@", "#"]
                for (index, key) in keys.enumerated() {
                    add(.text(key), x + room - CGFloat(2 - index) * (each + gap) + gap, 3, each)
                }
            case .search:
                let dot = pitch - 6
                add(.space, x, 3, room - dot - gap)
                add(.text("."), x + room - dot, 3, dot)
            }
            add(.enter, enterX, 3, enter)
        }
        self.places = places
        self.blank = blank
    }

    // MARK: Which key

    /// The nearest key, out to every edge and in the gaps. Not the globe: iOS wants a control's touches for that.
    func place(at point: CGPoint) -> KeyPlace? {
        if let blank, blank.insetBy(dx: -sizes.columnGap / 2, dy: -sizes.rowGap / 2).contains(point) { return nil }
        var best: (place: KeyPlace, away: CGFloat, off: CGFloat)?
        for place in places where place.kind != .globe {
            var frame = place.frame
            if place.kind == .delete {
                frame.origin.x -= Self.deleteReach
                frame.size.width += Self.deleteReach
            }
            let away = Self.distance(point, frame)
            let off = hypot(point.x - frame.midX, point.y - frame.midY)
            if best == nil || away < best!.away || away == best!.away && off < best!.off {
                best = (place, away, off)
            }
        }
        return best?.place
    }

    /// From a point to the nearest point of a frame; 0 inside.
    static func distance(_ point: CGPoint, _ frame: CGRect) -> CGFloat {
        hypot(
            max(frame.minX - point.x, 0, point.x - frame.maxX),
            max(frame.minY - point.y, 0, point.y - frame.maxY))
    }

    /// The 26 letters, for the word engine. Empty on every other page.
    var letters: [KeyFrame] {
        places.compactMap { place in
            guard case .text(let text) = place.kind, text.count == 1, let letter = text.first,
                ("a"..."z").contains(letter)
            else { return nil }
            return KeyFrame(letter: letter, frame: place.frame)
        }
    }

    // MARK: Pop-ups

    /// The head of the bubble over a pressed key. A keyboard can't draw above itself: never above the bar's top.
    func bubbleHead(_ key: CGRect) -> CGRect {
        let width = key.width + 2 * min(12, 0.35 * key.width)
        let height = 1.15 * key.height
        let x = min(max(key.midX - width / 2, Self.edge), sizes.width - Self.edge - width)
        return CGRect(x: x, y: max(-sizes.bar, key.minY - 4 - height), width: width, height: height)
    }

    /// What holding this key offers: its own sign first. In capitals where shift gives them.
    static func cells(_ place: KeyPlace, capital: Bool) -> [String] {
        guard case .text(let text) = place.kind, !place.accents.isEmpty else { return [] }
        let all = [text] + place.accents
        guard capital else { return all }
        // Swift makes "SS" of ß, which is not what the key would type.
        return all.map { $0 == "ß" ? "ẞ" : $0.uppercased() }
    }

    /// Where the cells of a held key go, in the order of `cells`: the first over the key, the others toward the
    /// middle of the keyboard, all of them inside its edges and under the bar's top.
    func accentFrames(_ place: KeyPlace) -> [CGRect] {
        let count = place.accents.count + 1
        guard count > 1 else { return [] }
        let spacing: CGFloat = 2
        let key = place.frame
        // ".org" needs more room than a letter.
        let wide = place.accents.contains { $0.count > 1 }
        let room = sizes.width - 2 * Self.edge - CGFloat(count - 1) * spacing
        let width = min(wide ? max(44, key.width) : key.width, room / CGFloat(count))
        let height: CGFloat = sizes.isSideways ? 34 : 40
        let step = width + spacing
        let toRight = key.midX <= sizes.width / 2
        let first = key.midX - width / 2
        let total = CGFloat(count) * step - spacing
        let start = toRight ? first : first - CGFloat(count - 1) * step
        let left = min(max(start, Self.edge), sizes.width - Self.edge - total)
        let top = max(-sizes.bar, key.minY - 4 - height)
        return (0..<count).map { index in
            let column = toRight ? index : count - 1 - index
            return CGRect(x: left + CGFloat(column) * step, y: top, width: width, height: height)
        }
    }

    /// The lists of the English keyboard. A web address and a search offer endings on their full stop.
    private static func accents(_ text: String, rows: KeyRows, row: Int) -> [String] {
        let endings = [".org", ".net", ".edu", ".com"]
        if text == ".com" { return endings.filter { $0 != ".com" } }
        if text == ".", row == 3, rows == .web || rows == .search { return endings }
        switch text {
        case "a": return ["à", "á", "â", "ä", "æ", "ã", "å", "ā"]
        case "c": return ["ç", "ć", "č"]
        case "e": return ["è", "é", "ê", "ë", "ē", "ė", "ę"]
        case "i": return ["î", "ï", "í", "ī", "į", "ì"]
        case "l": return ["ł"]
        case "n": return ["ñ", "ń"]
        case "o": return ["ô", "ö", "ò", "ó", "œ", "ø", "ō", "õ"]
        case "s": return ["ß", "ś", "š"]
        case "u": return ["û", "ü", "ù", "ú", "ū"]
        case "y": return ["ÿ"]
        case "z": return ["ž", "ź", "ż"]
        case "-": return ["–", "—", "•"]
        case ".": return ["…"]
        case "'": return ["’", "‘", "`"]
        case "\"": return ["“", "”", "„", "«", "»"]
        case "$": return ["€", "£", "¥", "¢", "₩"]
        case "?": return ["¿"]
        case "!": return ["¡"]
        case "&": return ["§"]
        case "%": return ["‰"]
        case "/": return ["\\"]
        case "0": return ["°"]
        default: return []
        }
    }
}
