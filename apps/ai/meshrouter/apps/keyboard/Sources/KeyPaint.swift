import UIKit

/// The colours of the keys, by eye beside Apple's. No blue, and no background: iOS draws its glass behind.
enum KeyPaint {
    /// iOS drops a touch on a fully clear point of a keyboard.
    static let back = UIColor(white: 0.5, alpha: 1 / 255)
    static let text = pair(.black, .white)
    static let key = pair(.white, UIColor(white: 1, alpha: 0.27))
    static let pressed = pair(rgb(196, 196, 200), UIColor(white: 1, alpha: 0.4))
    /// Shift on or locked: white in light as ever, light in dark, the sign black in both.
    static let shiftKey = pair(.white, UIColor(white: 214 / 255, alpha: 1))
    static let shiftSign = UIColor.black
    /// Search, Go, Send, Done, Join: black in light, white in dark.
    static let accent = pair(.black, .white)
    static let onAccent = pair(.white, .black)
    static let accentPressed = pair(rgb(60, 60, 67), rgb(196, 196, 200))
    /// A bubble lies over other keys and the bar, so it lets nothing through.
    static let bubble = pair(.white, rgb(104, 104, 106))
    /// Under the sign of the emoji group that shows.
    static let mark = pair(UIColor(white: 0, alpha: 0.1), UIColor(white: 1, alpha: 0.16))
    static let trail = text.withAlphaComponent(0.25)
    static let faded = text.withAlphaComponent(0.45)
    /// With Increase Contrast, round each key.
    static let edge = pair(UIColor(white: 0, alpha: 0.5), UIColor(white: 1, alpha: 0.6))
    /// A return key that can't be pressed keeps its place, faint.
    static let disabled: CGFloat = 0.32

    private static func rgb(_ red: CGFloat, _ green: CGFloat, _ blue: CGFloat) -> UIColor {
        UIColor(red: red / 255, green: green / 255, blue: blue / 255, alpha: 1)
    }

    private static func pair(_ light: UIColor, _ dark: UIColor) -> UIColor {
        UIColor { $0.userInterfaceStyle == .dark ? dark : light }
    }
}
