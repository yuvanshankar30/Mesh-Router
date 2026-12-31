import Foundation
import Security

/// A computer the iPhone handed over, with the key it made for this Watch alone.
nonisolated struct DirectComputer: Codable, Equatable, Identifiable, Sendable {
    var id: String
    var label: String
    var address: String
    var key: String
    /// Someone removed this Watch on that computer, so it has no key until the iPhone adds it again.
    var removed: Bool? = nil

    /// The list in the iPhone's answer, which may be empty. Nil for anything else, such as an unreadable
    /// Keychain there or an older iPhone app's empty answer: the Watch then keeps what it has.
    static func list(in message: [String: Any]) -> [DirectComputer]? {
        guard message["state"] as? String == "list", let list = message["list"] as? Data else { return nil }
        return try? JSONDecoder().decode([DirectComputer].self, from: list)
    }
}

/// Where the list lives. Tests bring one that keeps it in memory.
nonisolated protocol ComputerVault: Sendable {
    /// Nil when there is none or it can't be read now.
    func read() -> [DirectComputer]?
    func save(_ list: [DirectComputer])
}

/// The Watch's own Keychain, for this device only, never in a backup.
nonisolated struct KeychainComputers: ComputerVault {
    private var item: [CFString: Any] {
        [
            kSecClass: kSecClassGenericPassword,
            kSecAttrService: "meshrouter.watch",
            kSecAttrAccount: "computers",
        ]
    }

    func read() -> [DirectComputer]? {
        var query = item
        query[kSecReturnData] = true
        query[kSecMatchLimit] = kSecMatchLimitOne
        var found: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &found) == errSecSuccess, let data = found as? Data
        else { return nil }
        return try? JSONDecoder().decode([DirectComputer].self, from: data)
    }

    /// The old list always goes, also when the new one can't be written: a removed key must not stay.
    func save(_ list: [DirectComputer]) {
        SecItemDelete(item as CFDictionary)
        guard let data = try? JSONEncoder().encode(list) else { return }
        let values: [CFString: Any] = [
            kSecValueData: data,
            kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        ]
        SecItemAdd(item.merging(values) { $1 } as CFDictionary, nil)
    }
}

/// Follows no redirect, which would take the key to another address.
nonisolated private final class StaysThere: NSObject, URLSessionTaskDelegate {
    func urlSession(
        _: URLSession, task _: URLSessionTask, willPerformHTTPRedirection _: HTTPURLResponse,
        newRequest _: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void
    ) {
        completionHandler(nil)
    }
}

/// The computers that this Watch asks itself, without a website. Each answers the calls of the gate.
@MainActor
final class Direct {
    static let shared = Direct()

    let vault: any ComputerVault
    private let session: URLSession

    /// Tests pass `settings` that answer in place of the computers.
    init(settings: URLSessionConfiguration = .ephemeral, vault: any ComputerVault = KeychainComputers()) {
        self.vault = vault
        // The key is the only thing that says who asks.
        settings.httpCookieStorage = nil
        settings.httpShouldSetCookies = false
        settings.requestCachePolicy = .reloadIgnoringLocalCacheData
        settings.urlCache = nil
        session = URLSession(configuration: settings, delegate: StaysThere(), delegateQueue: nil)
    }

    func line(to computer: DirectComputer) -> Line { Line(computer: computer, session: session) }

    struct Line: WatchCalls {
        let computer: DirectComputer
        let session: URLSession

        func ask(_ path: String, query: [String: String], body: Data?) async throws -> Data {
            guard let address = URL(string: computer.address), ["http", "https"].contains(address.scheme),
                var parts = URLComponents(url: address.appending(path: "api/" + path), resolvingAgainstBaseURL: false)
            else { throw GateError.refused("computer_slow") }
            if !query.isEmpty { parts.queryItems = query.map { URLQueryItem(name: $0.key, value: $0.value) } }
            var request = URLRequest(url: parts.url!)
            // The list is asked for again soon. Stopping agents also waits for the linked computers.
            request.timeoutInterval = path == "watch/home" ? 10 : path == "watch/stop-agents" ? 45 : 30
            request.setValue("Bearer \(computer.key)", forHTTPHeaderField: "Authorization")
            if let body {
                request.httpMethod = "POST"
                request.httpBody = body
                request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            }
            let data: Data
            let response: URLResponse
            do {
                (data, response) = try await session.data(for: request)
            } catch is CancellationError {
                throw CancellationError()
            } catch let error as URLError where error.code == .cancelled {
                throw CancellationError()
            } catch let error as URLError where error.code == .notConnectedToInternet {
                throw GateError.offline
            } catch {
                throw GateError.refused("computer_slow")
            }
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            if (200..<300).contains(status) {
                // One without these calls yet answers with its web page.
                guard response.mimeType == "application/json" else { throw GateError.refused("old_computer") }
                return data
            }
            if status == 401 { throw GateError.needsPhone(computer.label) }
            let code = (try? JSONDecoder().decode([String: String].self, from: data))?["error"] ?? ""
            // Without a web page it has nothing there.
            throw GateError.refused(status == 404 && code.isEmpty ? "old_computer" : code)
        }
    }
}
