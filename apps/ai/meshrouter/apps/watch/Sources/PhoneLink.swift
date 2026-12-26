import Foundation
import WatchConnectivity

enum PhoneLinkError: Error {
    case phoneMissing
    case phoneSignedOut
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
        guard WCSession.isSupported() else { throw PhoneLinkError.phoneMissing }
        await activated()
        guard WCSession.default.isReachable else { throw PhoneLinkError.phoneMissing }
        let code: String? = try await withCheckedThrowingContinuation { done in
            // Both are called off the main thread, which the compiler can't know.
            WCSession.default.sendMessage(["challenge": challenge]) { @Sendable answer in
                done.resume(returning: answer["code"] as? String)
            } errorHandler: { @Sendable _ in
                done.resume(throwing: PhoneLinkError.phoneMissing)
            }
        }
        guard let code else { throw PhoneLinkError.phoneSignedOut }
        return code
    }

    nonisolated func session(_: WCSession, activationDidCompleteWith _: WCSessionActivationState, error _: Error?) {
        Task { @MainActor in
            ready.forEach { $0.resume() }
            ready = []
        }
    }
}
