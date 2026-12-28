import Foundation
import os

/// The only code that talks to Groq. Redirects are refused, so the key goes nowhere else.
nonisolated final class DictationLine: Sendable {
    private let configuration: URLSessionConfiguration
    private let sessions: OSAllocatedUnfairLock<(current: URLSession, retired: URLSession?)>
    /// Seconds. The system closes a connection that was idle for 120 (measured on a Mac with HTTP/2).
    private let warmAgainAfter: Double
    private let warmAgain = OSAllocatedUnfairLock<Task<Void, Never>?>(initialState: nil)

    init(_ configuration: URLSessionConfiguration, warmAgainAfter: Double = 100) {
        self.warmAgainAfter = warmAgainAfter
        let configuration = configuration.copy() as! URLSessionConfiguration
        configuration.urlCache = nil
        configuration.httpCookieStorage = nil
        configuration.waitsForConnectivity = false
        self.configuration = configuration
        sessions = OSAllocatedUnfairLock(initialState: (Self.session(configuration), nil))
    }

    deinit {
        warmAgain.withLock { $0?.cancel() }
        sessions.withLock {
            $0.current.finishTasksAndInvalidate()
            $0.retired?.finishTasksAndInvalidate()
        }
    }

    private static func session(_ configuration: URLSessionConfiguration) -> URLSession {
        URLSession(configuration: configuration, delegate: DictationNoRedirect(), delegateQueue: nil)
    }

    /// The next request opens a new connection.
    func renew() {
        let fresh = Self.session(configuration)
        // The session just left is closed one renewal later: another request may be about to start on it,
        // and starting one on a closed session ends the process.
        sessions.withLock {
            $0.retired?.finishTasksAndInvalidate()
            $0 = (fresh, $0.current)
        }
    }

    /// Opens the connection with a request that has no key in it. Twice more while nothing is sent, so it is
    /// still open after the longest recording. Not when `isNeeded` says no by then.
    func warm(while isNeeded: @escaping @Sendable () -> Bool) {
        touch()
        let wait = warmAgainAfter
        let again = Task { [weak self] in
            for _ in 0..<2 {
                guard (try? await Task.sleep(for: .seconds(wait))) != nil, isNeeded() else { return }
                self?.touch()
            }
        }
        warmAgain.withLock {
            $0?.cancel()
            $0 = again
        }
    }

    /// Lets the connection close by itself.
    func rest() { warmAgain.withLock { $0?.cancel() } }

    private func touch() {
        var request = URLRequest(url: DictationNames.groqModels)
        request.httpMethod = "HEAD"
        request.timeoutInterval = 10
        let head = request
        sessions.withLock { $0.current.dataTask(with: head).resume() }
    }

    /// Never takes longer than `limit` seconds. Throws `URLError`, or `CancellationError`.
    func send(_ request: URLRequest, limit: Double) async throws -> (Data, HTTPURLResponse) {
        try Task.checkCancellation()
        warmAgain.withLock { $0?.cancel() }
        var timed = request
        timed.timeoutInterval = limit
        let final = timed
        let session = sessions.withLock { $0.current }
        do {
            return try await withThrowingTaskGroup(of: (Data, HTTPURLResponse).self) { group in
                group.addTask {
                    let (data, response) = try await session.data(for: final)
                    guard let response = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
                    return (data, response)
                }
                group.addTask {
                    try await Task.sleep(for: .seconds(limit))
                    throw URLError(.timedOut)
                }
                defer { group.cancelAll() }
                guard let first = try await group.next() else { throw URLError(.unknown) }
                return first
            }
        } catch {
            try Task.checkCancellation()
            throw error
        }
    }

    static func authorized(_ url: URL, key: String) -> URLRequest {
        var request = URLRequest(url: url)
        request.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization")
        return request
    }
}

private nonisolated final class DictationNoRedirect: NSObject, URLSessionTaskDelegate, Sendable {
    func urlSession(
        _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest
    ) async -> URLRequest? { nil }
}

/// Stage times and status codes, in debug builds only. Never text and never the key.
nonisolated enum DictationLog {
    static func status(_ what: String, _ code: Int) {
        #if DEBUG
        Logger(subsystem: DictationNames.keychainService, category: "engine")
            .debug("\(what, privacy: .public) status \(code)")
        #endif
    }

    /// How much memory is used after the speech model did something, and how much iOS allows.
    static func room(_ after: String) {
        #if DEBUG
        let used = ProcessRoom.used / 1_048_576, limit = (ProcessRoom.limit ?? 0) / 1_048_576
        Logger(subsystem: DictationNames.keychainService, category: "engine")
            .debug("model \(after, privacy: .public): \(used) MB of \(limit)")
        #endif
    }

    static func times(_ times: StageTimes) {
        #if DEBUG
        Logger(subsystem: DictationNames.keychainService, category: "engine").debug(
            "ms preparing \(times.preparing) speech \(times.speech) cleanUp \(times.cleanUp) total \(times.total)")
        #endif
    }
}
