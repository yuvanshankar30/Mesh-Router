// The two native screens, in the gate sign-in page's colours and the phone app's words.
import AppKit
import SwiftUI

@MainActor @Observable
final class SignInModel {
    var busy = false
    var failed = false
}

extension NSColor {
    /// A colour that follows light and dark, from 0xRRGGBB values.
    static func pair(_ light: Int, _ dark: Int) -> NSColor {
        NSColor(name: nil) { appearance in
            let hex = appearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua ? dark : light
            return NSColor(
                srgbRed: CGFloat(hex >> 16 & 0xff) / 255, green: CGFloat(hex >> 8 & 0xff) / 255,
                blue: CGFloat(hex & 0xff) / 255, alpha: 1)
        }
    }

    static let gateBackground = pair(0xfdfdfd, 0x000000)
    static let gateForeground = pair(0x18181b, 0xf5f5f5)
    static let gatePrimary = pair(0x1b4ed8, 0x346bf1)
    static let gateError = pair(0xb91c1c, 0xf87171)
}

private struct PrimaryButton: ButtonStyle {
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 14, weight: .medium))
            .foregroundStyle(.white)
            .padding(.horizontal, 16)
            .frame(height: 36)
            .background(Color(nsColor: .gatePrimary), in: RoundedRectangle(cornerRadius: 8))
            .opacity(!enabled ? 0.6 : configuration.isPressed ? 0.8 : 1)
    }
}

private struct Screen<Content: View>: View {
    @ViewBuilder var content: Content

    var body: some View {
        VStack(spacing: 20) { content }
            .padding(24)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .foregroundStyle(Color(nsColor: .gateForeground))
            .background(Color(nsColor: .gateBackground))
    }
}

struct SignInScreen: View {
    let model: SignInModel
    let signIn: () -> Void

    var body: some View {
        Screen {
            Image(nsImage: NSApplication.shared.applicationIconImage)
                .resizable()
                .frame(width: 88, height: 88)
                .accessibilityHidden(true)
            Text("MeshRouter").font(.system(size: 22, weight: .semibold))
            Button(action: signIn) {
                HStack(spacing: 8) {
                    Text("Continue with Google")
                    if model.busy { ProgressView().controlSize(.small).tint(.white) }
                }
            }
            .buttonStyle(PrimaryButton())
            .disabled(model.busy)
            .keyboardShortcut(.defaultAction)
            Text(model.failed ? "Couldn't sign you in." : " ")
                .foregroundStyle(Color(nsColor: .gateError))
        }
    }
}

struct OfflineScreen: View {
    let retry: () -> Void

    var body: some View {
        Screen {
            Text("Can't reach MeshRouter").font(.system(size: 22, weight: .semibold))
            Text("Check your internet connection.")
            Button("Try again", action: retry)
                .buttonStyle(PrimaryButton())
                .keyboardShortcut(.defaultAction)
        }
    }
}
