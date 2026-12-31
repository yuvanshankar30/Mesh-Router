import CoreGraphics
import Foundation

// What the parts of the keyboard say to each other. `KeyArea` reports what the fingers do, `TypingModel` decides
// what that types, `KeyboardView` shows it. No UIKit here, so the tests run on a Mac.

/// The measures of one keyboard width. They never depend on what is shown, so no state changes the height.
struct KeySizes: Equatable {
    let width: CGFloat

    /// The widest iPhone is 440 upright, the narrowest 568 sideways.
    var isSideways: Bool { width > 500 }
    /// Suggestions, settings and the mic. Pop-ups of the top row draw over it: a keyboard can't draw above itself.
    var bar: CGFloat { isSideways ? 38 : 44 }
    /// Of one key.
    var key: CGFloat { isSideways ? 32 : width < 414 ? 43 : 45 }
    var rowGap: CGFloat { isSideways ? 8 : 11 }
    var columnGap: CGFloat { 6 }
    var top: CGFloat { isSideways ? 4 : 8 }
    var bottom: CGFloat { isSideways ? 2 : 3 }
    /// Left and right of the keys and the bar. Sideways Apple keeps clear of the corners.
    var side: CGFloat {
        guard isSideways else { return 6.5 }
        return max(width < 700 ? 72 : width < 896 ? 79 : 121, (width - 760) / 2)
    }
    /// The key area under the bar, with `top` and `bottom` in it.
    var area: CGFloat { top + 4 * key + 3 * rowGap + bottom }
    /// 260 on a 402 wide iPhone, 268 from 414, 196 sideways.
    var height: CGFloat { bar + area }
}

enum KeyPage: Equatable, CaseIterable { case letters, numbers, symbols, emoji }

/// What a key does.
enum KeyKind: Hashable {
    /// Types this. Letters are in lower case here; shift is the typing model's. Also ".com".
    case text(String)
    case shift, delete, space, enter, globe
    /// `ABC`, `123`, `#+=` and the emoji key.
    case page(KeyPage)
}

/// The keys a field asks for.
enum KeyRows: Equatable {
    case normal
    /// Web address: `.` `/` `.com` in place of space.
    case web
    /// Space, `@` and `.`
    case email
    /// Web search: space and `.`
    case search
    /// Space, `@` and `#`
    case social
    /// A pad of digits. The text is its third key, "." or ",", where a field takes decimals.
    case digits(decimal: String?)
}

enum ShiftState: Equatable { case off, once, locked }

/// What stands on the return key.
struct EnterKey: Equatable {
    /// An SF Symbol, or `title`.
    var symbol: String?
    var title: String?
    /// For VoiceOver.
    var name: String
    /// Black in light, white in dark, as this keyboard has no blue.
    var isAccent = false
    var isEnabled = true

    static let line = EnterKey(symbol: "return", name: "Return")
    static let next = EnterKey(symbol: "chevron.right", name: "Next")
    static let search = EnterKey(symbol: "magnifyingglass", name: "Search", isAccent: true)
    static let go = EnterKey(symbol: "arrow.right", name: "Go", isAccent: true)
    static let send = EnterKey(symbol: "arrow.up", name: "Send", isAccent: true)
    static let done = EnterKey(symbol: "checkmark", name: "Done", isAccent: true)
    static let join = EnterKey(title: "Join", name: "Join", isAccent: true)
    static let route = EnterKey(title: "Route", name: "Route", isAccent: true)
    static let proceed = EnterKey(title: "Continue", name: "Continue", isAccent: true)
    static let emergency = EnterKey(title: "SOS", name: "Emergency call")
}

/// Everything the key area shows.
struct KeyLook: Equatable {
    var page = KeyPage.letters
    var rows = KeyRows.normal
    var shift = ShiftState.off
    var enter = EnterKey.line
    /// Only when iOS draws no globe of its own.
    var hasGlobe = false
    /// Whether a finger sliding over the letters writes a word here.
    var swipes = true
}

/// What fingers did on the key area, in order.
enum KeyEvent {
    /// A key was let go, or the next finger came down. `at` is where its finger first landed.
    case text(String, at: CGPoint)
    /// Picked from the row that a held key opens, exactly as shown there: shift is already in it.
    case variant(String)
    case emoji(String)
    case space
    case enter
    /// On touch down, and when that finger has left. What is typed between them is in capitals.
    case shiftDown
    case shiftUp
    /// On touch down.
    case page(KeyPage)
    /// The finger slid on from the page key and typed a key: back to the page before.
    case pageBack
    case delete(DeleteStep)
    /// One finger over the letters, in the coordinates of `onLetters`.
    case swipe([TouchPoint])
    /// The held space bar as a trackpad.
    case cursor(CursorStep)
}

enum DeleteStep: Equatable {
    case character
    /// After a long hold.
    case words(Int)
}

enum CursorStep: Equatable {
    case began
    /// Characters, to the left below zero.
    case moved(Int)
    case ended
}

struct Suggestion: Equatable {
    enum Kind: Equatable {
        /// The letters as typed, shown in quotes. Picking it keeps them.
        case typed
        case word
        /// What the next space puts in place of the letters: shown on a pill.
        case correction
    }

    var text: String
    var kind = Kind.word
}

/// Everything typing shows.
struct TypingState: Equatable {
    var look = KeyLook()
    /// Left, middle, right. An empty text is an empty place. No places at all where the field or the settings want none.
    var suggestions: [Suggestion] = []
    /// Letters stand right before the cursor.
    var isInWord = false
    /// Nothing stands before the cursor on this line.
    var isAtStart = true
}

/// The switches of the settings panel, with the names iOS gives them.
struct TypingSettings: Codable, Equatable {
    var autoCorrection = true
    var predictiveText = true
    var slideToType = true
    var autoCapitalization = true
    /// Two spaces end a sentence.
    var periodShortcut = true
    var smartPunctuation = true
    /// Needs Full Access.
    var haptics = false
}
