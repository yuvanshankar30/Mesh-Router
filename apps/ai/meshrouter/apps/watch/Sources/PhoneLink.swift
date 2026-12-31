import Foundation
import WatchConnectivity

/// Asks the iPhone app, which is signed in, to vouch for this watch. Only a one-time code comes
/// back, and it works only with the secret that never leaves the watch. The dictation key and the
/// computers that need no website come over the same link.
@MainActor
final class PhoneLink: NSObject, WCSessionDelegate {
    static let shared = PhoneLink()
    /// The iPhone app asks the gate for the code first, so this is generous.
    var replyLimit = Duration.seconds(20)
    /// Called each time the iPhone comes into reach.
    var whenReachable: () -> Void = {}
    /// Called with the ids of the computers on the iPhone when they changed there, also when it is away again.
    var whenComputersChange: ([String]) -> Void = { _ in }
    private var ready: [@Sendable (Result<Void, any Error>) -> Void] = []

    func activate() {
        guard WCSession.isSupported() else { return }
        WCSession.default.delegate = self
        WCSession.default.activate()
    }

    private func activated() async throws {
        if WCSession.default.activationState == .activated { return }
        try await answer(within: .seconds(5)) { ready.append($0) }
    }

    func code(for challenge: String) async throws -> String {
        guard WCSession.isSupported() else { throw PhoneLinkError.phoneMissing }
        try await activated()
        guard WCSession.default.isReachable else { throw PhoneLinkError.phoneMissing }
        let code: String? = try await answer(within: replyLimit) { done in
            // Both are called off the main thread, which the compiler can't know.
            WCSession.default.sendMessage(["challenge": challenge]) { @Sendable answer in
                done(.success(answer["code"] as? String))
            } errorHandler: { @Sendable _ in
                done(.failure(PhoneLinkError.phoneMissing))
            }
        }
        guard let code else { throw PhoneLinkError.phoneSignedOut }
        return code
    }

    /// Asks the iPhone for the Groq key and settings. Nil when it can't be asked or its answer is unknown.
    func dictation() async -> PhoneDictation? {
        await ask(PhoneDictation.request) { PhoneDictation(message: $0) }
    }

    /// Asks the iPhone for the computers added to it by address. Nil when it can't be asked or can't say.
    func computers() async -> [DirectComputer]? {
        await ask(["computers": 1]) { DirectComputer.list(in: $0) }
    }

    private func ask<Answer: Sendable>(
        _ message: [String: Any], _ read: @escaping @Sendable ([String: Any]) -> Answer?
    ) async -> Answer? {
        guard WCSession.isSupported() else { return nil }
        do {
            try await activated()
            guard WCSession.default.isReachable else { return nil }
            let reply: Answer? = try await answer(within: replyLimit) { done in
                // Both are called off the main thread, which the compiler can't know.
                WCSession.default.sendMessage(message) { @Sendable message in
                    done(.success(read(message)))
                } errorHandler: { @Sendable _ in
                    done(.failure(PhoneLinkError.phoneMissing))
                }
            }
            return reply
        } catch {
            return nil
        }
    }

    nonisolated func session(_: WCSession, activationDidCompleteWith _: WCSessionActivationState, error _: Error?) {
        Task { @MainActor in
            ready.forEach { $0(.success(())) }
            ready = []
        }
    }

    nonisolated func sessionReachabilityDidChange(_: WCSession) {
        Task { @MainActor in
            if WCSession.default.isReachable { whenReachable() }
        }
    }

    nonisolated func session(_: WCSession, didReceiveApplicationContext context: [String: Any]) {
        guard let ids = context["computerIds"] as? [String] else { return }
        Task { @MainActor in whenComputersChange(ids) }
    }
}
