import CryptoKit
import Foundation

enum GateError: Error, Equatable {
    case signedOut
    case offline
    case refused(String)

    var message: String {
        switch self {
        case .signedOut: "You're signed out."
        case .offline: "No connection. Try again."
        case .refused("computer_offline"), .refused("computer_slow"): "That computer isn't answering."
        case .refused("slow_down"), .refused("rate_limited"): "Too many tries. Wait a minute."
        case .refused("voice_unavailable"): "Voice typing isn't set up."
        case .refused("voice_failed"): "Couldn't hear that. Try again."
        case .refused("too_large"): "That recording is too long."
        case .refused: "That didn't work. Try again."
        }
    }
}

struct Home: Codable, Equatable {
    var computers: [Computer]
}

struct Computer: Codable, Equatable, Identifiable {
    struct Project: Codable, Equatable, Identifiable, Hashable {
        var id: String
        var title: String
    }
    var id: String
    /// What the gate's settings call it. An older gate does not say.
    var label: String?
    var online: Bool
    var projects: [Project]
    var threads: [ChatSummary]

    var name: String { label ?? id }
}

enum ChatState: String, Codable {
    case working, waiting, failed, done
}

struct ChatSummary: Codable, Equatable, Identifiable {
    var id: String
    var project: String
    var title: String
    var updatedAt: String
    var state: ChatState
    var account: String
    var model: String
}

struct Chat: Codable, Equatable {
    struct Message: Codable, Equatable, Identifiable {
        var id: String
        var mine: Bool
        var text: String
        var cut: Bool
        var at: String
    }
    var id: String
    var title: String
    var state: ChatState
    var run: String?
    var account: String
    var model: String
    var options: [SentOption]
    var messages: [Message]
}

struct Account: Codable, Equatable, Identifiable, Hashable {
    var id: String
    var kind: String
    var name: String
    var model: String
    var models: [AIModel]

    var service: String {
        switch kind {
        case "claudeAgent": "Claude"
        case "codex": "ChatGPT"
        case "antigravity": "Antigravity"
        default: kind
        }
    }
}

struct AIModel: Codable, Equatable, Identifiable, Hashable {
    var id: String
    var name: String
    var options: [ModelOption]
}

/// A list of `choices`, or a switch between `on` and `off`.
struct ModelOption: Codable, Equatable, Identifiable, Hashable {
    struct Choice: Codable, Equatable, Identifiable, Hashable {
        var id: String
        var label: String
    }
    var id: String
    var label: String
    var choices: [Choice]?
    var on: OptionValue?
    var off: OptionValue?
    var value: OptionValue

    func allows(_ value: OptionValue) -> Bool {
        if let choices { return choices.contains { .text($0.id) == value } }
        return value == on || value == off
    }
}

enum OptionValue: Codable, Equatable, Hashable {
    case text(String)
    case flag(Bool)

    init(from decoder: Decoder) throws {
        let one = try decoder.singleValueContainer()
        if let flag = try? one.decode(Bool.self) { self = .flag(flag) } else { self = .text(try one.decode(String.self)) }
    }

    func encode(to encoder: Encoder) throws {
        var one = encoder.singleValueContainer()
        switch self {
        case .text(let text): try one.encode(text)
        case .flag(let flag): try one.encode(flag)
        }
    }
}

struct SentOption: Codable, Equatable {
    var id: String
    var value: OptionValue
}

/// Which account and model answer, and how.
struct Picks: Codable, Equatable {
    var account: String
    var model: String
    var options: [SentOption]

    /// `wanted` as far as this account still has it, and the model's own defaults for the rest.
    init(_ account: Account, wanted: Picks? = nil) {
        let model = account.models.first { $0.id == wanted?.model } ?? account.models.first { $0.id == account.model }
        self.account = account.id
        self.model = model?.id ?? account.model
        options = (model?.options ?? []).map { option in
            let before = wanted?.options.first { $0.id == option.id }?.value
            return SentOption(id: option.id, value: before.flatMap { option.allows($0) ? $0 : nil } ?? option.value)
        }
    }

    init(_ chat: Chat) {
        account = chat.account
        model = chat.model
        options = chat.options
    }
}

private struct Message: Encodable {
    var computer: String
    var id: String
    var text: String
    var thread: String?
    var project: String?
    var account: String?
    var model: String?
    var options: [SentOption]?

    init(_ text: String, id: UUID, on computer: String, thread: String? = nil, project: String? = nil, picks: Picks?) {
        self.computer = computer
        self.id = id.uuidString.lowercased()
        self.text = text
        self.thread = thread
        self.project = project
        account = picks?.account
        model = picks?.model
        options = picks?.options
    }
}

/// The sign-in gate in front of every computer. The session is a cookie the system keeps and sends.
@MainActor
final class Gate {
    static let shared = Gate()

    let origin: URL = {
        #if DEBUG
        if let test = ProcessInfo.processInfo.environment["MESHROUTER_GATE_URL"], let url = URL(string: test) {
            return url
        }
        #endif
        // From the hosting settings, through the build setting MESHROUTER_GATE_URL.
        guard let live = Bundle.main.object(forInfoDictionaryKey: "MeshRouterGateURL") as? String,
              let url = URL(string: live), url.host() != nil
        else { fatalError("This build has no gate address. Build it with MESHROUTER_GATE_URL set.") }
        return url
    }()

    private let session: URLSession = {
        let settings = URLSessionConfiguration.default
        settings.httpCookieStorage = .shared
        settings.requestCachePolicy = .reloadIgnoringLocalCacheData
        settings.urlCache = nil
        settings.timeoutIntervalForRequest = 30
        return URLSession(configuration: settings)
    }()

    private var reportedAt = Date.distantPast

    private func call(_ path: String, query: [String: String] = [:], type: String? = nil, body: Data? = nil) async throws -> Data {
        var parts = URLComponents(url: origin.appending(path: "gate/" + path), resolvingAgainstBaseURL: false)!
        if !query.isEmpty { parts.queryItems = query.map { URLQueryItem(name: $0.key, value: $0.value) } }
        var request = URLRequest(url: parts.url!)
        request.setValue(origin.absoluteString, forHTTPHeaderField: "Origin")
        if let body {
            request.httpMethod = "POST"
            request.httpBody = body
            request.setValue(type ?? "application/json", forHTTPHeaderField: "Content-Type")
            if type != nil { request.timeoutInterval = 90 }
        }
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: request)
        } catch is CancellationError {
            throw CancellationError()
        } catch let error as URLError where error.code == .cancelled {
            throw CancellationError()
        } catch {
            throw GateError.offline
        }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if (200..<300).contains(status) { return data }
        let code = (try? JSONDecoder().decode([String: String].self, from: data))?["error"] ?? ""
        throw code == "signed_out" ? GateError.signedOut : GateError.refused(code)
    }

    private func read<T: Decodable>(_ path: String, _ query: [String: String] = [:]) async throws -> T {
        try decode(await call(path, query: query))
    }

    private func write<T: Decodable>(_ path: String, _ body: some Encodable) async throws -> T {
        try decode(await call(path, body: JSONEncoder().encode(body)))
    }

    private func decode<T: Decodable>(_ data: Data) throws -> T {
        guard let value = try? JSONDecoder().decode(T.self, from: data) else { throw GateError.refused("bad_answer") }
        return value
    }

    func home() async throws -> Home { try await read("watch/home") }

    func chat(_ id: String, on computer: String) async throws -> Chat {
        try await read("watch/thread", ["computer": computer, "thread": id])
    }

    func accounts(on computer: String) async throws -> [Account] {
        let answer: [String: [Account]] = try await read("watch/accounts", ["computer": computer])
        return answer["accounts"] ?? []
    }

    /// `id` names the message, so sending the same one again after a lost answer never doubles it.
    /// Without `picks` the chat keeps its model and options.
    func reply(_ text: String, id: UUID, in chat: Chat, picks: Picks?, on computer: String) async throws {
        let message = Message(text, id: id, on: computer, thread: chat.id, picks: picks)
        let _: [String: String] = try await write("watch/send", message)
    }

    func start(_ text: String, id: UUID, project: String, picks: Picks, on computer: String) async throws -> String {
        let message = Message(text, id: id, on: computer, project: project, picks: picks)
        let answer: [String: String] = try await write("watch/send", message)
        return answer["thread"] ?? id.uuidString.lowercased()
    }

    func stop(_ chat: Chat, on computer: String) async throws {
        guard let run = chat.run else { return }
        let _: [String: String] = try await write("watch/stop", ["computer": computer, "thread": chat.id, "run": run])
    }

    func transcribe(_ recording: URL) async throws -> String {
        let answer: [String: String] = try decode(await call("transcribe", type: "audio/mp4", body: Data(contentsOf: recording)))
        return answer["text"] ?? ""
    }

    /// Tells the gate a person is here. Nothing else renews the session's idle time.
    func reportActivity() {
        guard Date.now.timeIntervalSince(reportedAt) > 300 else { return }
        reportedAt = .now
        Task {
            do { _ = try await call("active", body: Data()) } catch { reportedAt = .distantPast }
        }
    }

    /// Trades a one-time code, and the secret only this watch knows, for a session.
    func redeem(code: String, verifier: String) async throws {
        _ = try await call("app/session", body: JSONEncoder().encode(["code": code, "verifier": verifier]))
    }

    func signOut() async {
        _ = try? await call("signout", body: Data())
        for cookie in HTTPCookieStorage.shared.cookies(for: origin) ?? [] { HTTPCookieStorage.shared.deleteCookie(cookie) }
    }
}

/// The secret half of a sign-in and what may be shown of it.
struct SignInSecret {
    let verifier: String
    let challenge: String

    init() {
        var generator = SystemRandomNumberGenerator()
        let bytes = (0..<32).map { _ in UInt8.random(in: .min ... .max, using: &generator) }
        verifier = Self.base64url(Data(bytes))
        challenge = Self.base64url(Data(SHA256.hash(data: Data(verifier.utf8))))
    }

    private static func base64url(_ data: Data) -> String {
        data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }
}
