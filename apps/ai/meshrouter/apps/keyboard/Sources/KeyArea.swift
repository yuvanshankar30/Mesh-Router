import UIKit

/// The keys under the bar. `KeySurface` in the keyboard; a test may bring its own.
/// Its frame goes from the bar to the keyboard's edges, `KeySizes.area` high. Pop-ups draw above that frame,
/// over the bar, so nothing around it may clip it or lie over it.
protocol KeyArea: UIView {
    var onEvent: ((KeyEvent) -> Void)? { get set }
    /// A finger landed on a key: time for the click.
    var onTouch: ((KeyKind) -> Void)? { get set }
    /// Where the 26 letters are, in this view's coordinates, each time that changes.
    var onLetters: (([KeyFrame]) -> Void)? { get set }
    /// iOS wants the touches of a real control for its keyboard list.
    var globe: UIControl { get }
    func show(_ look: KeyLook)
    /// Forgets every finger that is down. Nothing more is typed by them.
    func cancelTouches()
    /// iOS is short of memory.
    func freeMemory()
}
