// Stands in for Apple's framework, which a Mac does not have: an iPhone that stays silent unless told to answer.
import Foundation

public enum WCSessionActivationState: Sendable { case notActivated, activated }

public protocol WCSessionDelegate: AnyObject {
    func session(_ session: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: (any Error)?)
    func sessionReachabilityDidChange(_ session: WCSession)
    func session(_ session: WCSession, didReceiveApplicationContext applicationContext: [String: Any])
}

public final class WCSession: @unchecked Sendable {
    public static let `default` = WCSession()
    public static func isSupported() -> Bool { true }
    public weak var delegate: (any WCSessionDelegate)?
    public nonisolated(unsafe) var activationState = WCSessionActivationState.notActivated
    public nonisolated(unsafe) var isReachable = false
    /// What the iPhone answers, or nil to stay silent.
    public nonisolated(unsafe) var reply: [String: Any]?
    /// What the watch sent.
    public nonisolated(unsafe) var sent: [[String: Any]] = []
    public func activate() {}
    public func sendMessage(
        _ message: [String: Any], replyHandler: (@Sendable ([String: Any]) -> Void)?,
        errorHandler _: (@Sendable (any Error) -> Void)? = nil
    ) {
        sent.append(message)
        guard let reply else { return }
        let box = Box(value: reply)
        // Apple answers off the main thread.
        DispatchQueue.global().async { replyHandler?(box.value) }
    }

    private struct Box: @unchecked Sendable { let value: [String: Any] }
}
