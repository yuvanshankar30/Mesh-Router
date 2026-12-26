import Foundation
import WatchConnectivity

enum PhoneLinkError: Error {
    case phoneAway
    case phoneLocked
    case phoneSilent
    case phoneOffline
    case phoneSignedOut

    var message: String {
        switch self {
        case .phoneAway: "Can't reach your iPhone. Keep it close with Bluetooth on, then try again."
        case .phoneLocked: "Your iPhone restarted. Unlock it once, then try again."
        case .phoneSilent: "Your iPhone didn't answer. Unlock it, open MeshRouter, then try again."
        case .phoneOffline: "Your iPhone can't connect. Check its internet, then try again."
        case .phoneSignedOut: "Sign in to MeshRouter on your iPhone, then try again."
        }
    }
}

/// Asks the iPhone app, which is signed in, to vouch for this watch. Only a one-time code comes
/// back, and it works only with the secret that never leaves the watch.
@MainActor
final class PhoneLink: NSObject, WCSessionDelegate {
    static let shared = PhoneLink()
    private var ready: [CheckedContinuation<Void, Never>] = []

    func activate() {
        guard WCSession.isSupported() else { return }
        WCSession.default.delegate = self
        WCSession.default.activate()
    }

    private func activated() async {
        if WCSession.default.activationState == .activated { return }
        await withCheckedContinuation { ready.append($0) }
    }

    func code(for challenge: String) async throws -> String {
        guard WCSession.isSupported() else { throw PhoneLinkError.phoneAway }
        await activated()
        guard WCSession.default.isReachable else {
            // Only a phone that restarted needs unlocking first. After that it answers while locked.
            throw WCSession.default.iOSDeviceNeedsUnlockAfterRebootForReachability
                ? PhoneLinkError.phoneLocked : PhoneLinkError.phoneAway
        }
        let (code, error): (String?, String?) = try await withCheckedThrowingContinuation { done in
            // Both are called off the main thread, which the compiler can't know.
            WCSession.default.sendMessage(["challenge": challenge]) { @Sendable answer in
                done.resume(returning: (answer["code"] as? String, answer["error"] as? String))
            } errorHandler: { @Sendable error in
                let away = (error as? WCError)?.code == .notReachable
                done.resume(throwing: away ? PhoneLinkError.phoneAway : PhoneLinkError.phoneSilent)
            }
        }
        if let code { return code }
        switch error {
        case "signed_out": throw PhoneLinkError.phoneSignedOut
        case "offline": throw PhoneLinkError.phoneOffline
        default: throw GateError.refused(error ?? "")
        }
    }

    nonisolated func session(_: WCSession, activationDidCompleteWith _: WCSessionActivationState, error _: Error?) {
        Task { @MainActor in
            ready.forEach { $0.resume() }
            ready = []
        }
    }
}
