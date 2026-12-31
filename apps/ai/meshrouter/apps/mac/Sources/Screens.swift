// The native screens, in the gate sign-in page's colours and the phone app's words.
import AppKit
import SwiftUI

@MainActor @Observable
final class ConnectModel {
    var busy = false
    /// Shown while the website has to approve.
    var number: String? {
        didSet { announce(number.map(ConnectText.approve)) }
    }
    var message: String? {
        didSet { announce(message) }
    }

    /// VoiceOver does not notice text that appears by itself.
    private func announce(_ text: String?) {
        if let text { AccessibilityNotification.Announcement(text).post() }
    }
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
    static let gatePrimary = pair(0x18181b, 0xf1f1f1)
    static let gateOnPrimary = pair(0xffffff, 0x0a0a0a)
    static let gateError = pair(0xb91c1c, 0xf87171)
}

private struct PrimaryButton: ButtonStyle {
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 14, weight: .medium))
            .foregroundStyle(Color(nsColor: .gateOnPrimary))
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

struct ConnectScreen: View {
    let model: ConnectModel
    let paste: () -> Void
    let cancel: () -> Void

    var body: some View {
        Screen {
            Image(nsImage: NSApplication.shared.applicationIconImage)
                .resizable()
                .frame(width: 88, height: 88)
                .accessibilityHidden(true)
            Text("Connect to your website").font(.system(size: 22, weight: .semibold))
            if let number = model.number {
                Text(ConnectText.approve(number))
                Button("Cancel", action: cancel)
                    .buttonStyle(PrimaryButton())
                    .keyboardShortcut(.cancelAction)
            } else {
                Button(action: paste) {
                    HStack(spacing: 8) {
                        Text("Paste code")
                        if model.busy { ProgressView().controlSize(.small).tint(Color(nsColor: .gateOnPrimary)) }
                    }
                }
                .buttonStyle(PrimaryButton())
                .disabled(model.busy)
                .keyboardShortcut(.defaultAction)
            }
            Text(model.message ?? " ")
                .foregroundStyle(Color(nsColor: .gateError))
        }
    }
}

struct RetryScreen: View {
    let title: String
    let advice: String?
    let retry: () -> Void

    var body: some View {
        Screen {
            Text(title).font(.system(size: 22, weight: .semibold))
            if let advice { Text(advice) }
            Button("Try again", action: retry)
                .buttonStyle(PrimaryButton())
                .keyboardShortcut(.defaultAction)
        }
    }
}
