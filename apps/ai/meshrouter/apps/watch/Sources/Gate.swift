import CryptoKit
import Foundation

enum GateError: Error, Equatable {
    case signedOut
    case offline
    case refused(String)
    /// This computer no longer takes the key that the iPhone made for the Watch.
    case needsPhone(String)

    var message: String {
        switch self {
        case .signedOut: "You're signed out."
        case .offline: "No connection. Try again."
        case .needsPhone(let name): "Open MeshRouter on your iPhone to connect \(name) again."
        case .refused("old_computer"): "Update MeshRouter on that computer first."
        case .refused("computer_offline"), .refused("computer_slow"): "That computer isn't answering."
        case .refused("computer_token"): "The gate's key for that computer is wrong or expired. Issue a new one on it."
        case .refused("slow_down"), .refused("rate_limited"): "Too many tries. Wait a minute."
        case .refused("voice_unavailable"): "Voice typing isn't set up."
        case .refused("voice_failed"): "Couldn't hear that. Try again."
        case .refused("too_large"): "That recording is too long."
        case .refused("stop_incomplete"): "Could not stop every agent."
        case .refused: "That didn't work. Try again."
        }
    }
}

struct Home: Codable, Equatable {
    var computers: [Computer]

    /// This answer, with what `last` knew of each computer that was only too slow to answer.
    func keeping(_ last: Home) -> Home {
        var home = self
        for (at, computer) in computers.enumerated() where computer.isSlow {
            guard let known = last.computers.first(where: { $0.id == computer.id }) else { continue }
            home.computers[at].projects = known.projects
            home.computers[at].threads = known.threads
        }
        return home
    }

    /// What the person should know about computers whose chats may be missing or old.
    var notes: [String] {
        if !computers.isEmpty, computers.allSatisfy({ !$0.online && $0.problem == nil }) { return ["No computer is on."] }
        return computers.filter { !$0.online }.map { computer in
            switch computer.problem {
            case "token": "The gate's key for \(computer.name) is wrong or expired. Issue a new one on that computer."
            case "slow": "\(computer.name) isn't answering."
            case "key": GateError.needsPhone(computer.name).message
            case "removed": "This Watch was removed from \(computer.name). To connect it again, remove \(computer.name) on your iPhone, then add it."
            case "old": "Update MeshRouter on \(computer.name) first."
            default: "\(computer.name) is off."
            }
        }
    }
}

struct Computer: Codable, Equatable, Identifiable {
    struct Project: Codable, Equatable, Identifiable, Hashable {
        var id: String
        var title: String
    }
    var id: String
    /// What the gate's settings or the computer itself call it. An older gate sends none.
    var label: String? = nil
    var online: Bool
    /// "token" when the computer answers but refuses the gate's key, "slow" when it did not answer in time.
    /// For one the Watch asks itself: "key" when it refuses the Watch's key, "removed" when someone removed the
    /// Watch there, "old" when it can't answer a Watch.
    var problem: String?
    var projects: [Project]
    var threads: [ChatSummary]

    var isSlow: Bool { problem == "slow" }
    /// Whether both are one computer, asked in two ways. No two computers have the same chat.
    func isSame(as other: Computer) -> Bool {
        let chats = Set(threads.map(\.id))
        return other.threads.contains { chats.contains($0.id) }
    }
    /// Whether a new chat can be tried there. A slow computer often answers the next time.
    var canStart: Bool { online || (isSlow && !projects.isEmpty) }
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
        /// "server" or "agent" when one of those wrote it to the chat's agent. Nil for the person and for answers.
        var from: String?
        var text: String
        var cut: Bool
        var at: String
    }
    /// The running agents of the chat's job, nested ones too.
    struct Agents: Codable, Equatable {
        var running: Int
        /// Those that end when the gate stops the job. A provider's own agent does so only with its parent.
        var stoppable: Int
        /// Linked computers that did not answer, so their agents are not counted. Nil from an older gate.
        var unreached: Int?

        var label: String { "\(running) \(running == 1 ? "agent" : "agents") running" }

        var stopQuestion: String {
            // One short sentence, so that the Stop button under it stays on the screen.
            if let unreached, unreached > 0 { return "Some agents can't be reached." }
            let others = running - stoppable
            if others > 0 { return "\(others) can't be stopped here." }
            return "The chat keeps going."
        }
    }
    var id: String
    var title: String
    var state: ChatState
    /// Nil from a gate that does not count them.
    var agents: Agents?
    /// Why the last answer failed, when the computer says.
    var problem: String?
    var run: String?
    var account: String
    var model: String
    var options: [SentOption]
    var messages: [Message]

    /// True while the chat itself or any agent in its job is still running, so the view should poll frequently.
    var needsQuickPoll: Bool { state == .working || (agents?.running ?? 0) > 0 }
}

struct Account: Codable, Equatable, Identifiable, Hashable {
    var id: String
    var kind: String
    var name: String
    var model: String
    var models: [AIModel]
    /// Sent for an API account: its provider's name.
    var service: String?

    /// Nil for a service without a name here; the account's own name then says enough.
    var serviceName: String? {
        if let service { return service }
        return switch kind {
        case "claudeAgent": "Claude"
        case "codex": "ChatGPT"
        case "antigravity": "Antigravity"
        case "opencode": "OpenCode"
        case "githubCopilot": "GitHub Copilot"
        case "cursor", "grok": "Grok Build"
        case "kiro": "Kiro"
        case "muse": "Muse Code"
        case "fx": "fx"
        case "pi": "Pi"
        default: nil
        }
    }
}

extension [Account] {
    /// The account last used here, else one of the person's own. An API account costs money for
    /// every message, so it comes last.
    func toStartWith(remembered: String?) -> Account? {
        let own = filter { $0.service == nil }
        return first { $0.id == remembered } ?? own.first { $0.kind == "claudeAgent" } ?? own.first ?? first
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

/// The Watch's calls. The website's gate and a computer itself take the same ones.
@MainActor
protocol WatchCalls {
    func ask(_ path: String, query: [String: String], body: Data?) async throws -> Data
}

extension WatchCalls {
    private func read<T: Decodable>(_ path: String, _ query: [String: String] = [:]) async throws -> T {
        try decode(await ask(path, query: query, body: nil))
    }

    private func write<T: Decodable>(_ path: String, _ body: some Encodable) async throws -> T {
        try decode(await ask(path, query: [:], body: JSONEncoder().encode(body)))
    }

    func decode<T: Decodable>(_ data: Data) throws -> T {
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

    /// False when a linked computer did not answer, so agents there may still run.
    func stopAgents(of chat: Chat, on computer: String) async throws -> Bool {
        let answer: [String: String] = try await write("watch/stop-agents", ["computer": computer, "thread": chat.id])
        return answer["unreached"] == nil
    }
}

/// The sign-in gate in front of every computer. The session is a cookie the system keeps and sends.
@MainActor
final class Gate: WatchCalls {
    static let shared = Gate()

    let origin: URL

    /// False in a build nobody gave a website, which only has the example address.
    var hasWebsite: Bool {
        let host = origin.host() ?? ""
        return host != "example.com" && !host.hasSuffix(".example.com")
    }

    private static let built: URL = {
        #if DEBUG
        if let test = ProcessInfo.processInfo.environment["MESHROUTER_GATE_URL"], let url = URL(string: test) {
            return url
        }
        #endif
        // Set when the app is built (see Info.plist).
        let built = Bundle.main.object(forInfoDictionaryKey: "MeshRouterGateURL") as? String
        return URL(string: built ?? "") ?? URL(string: "https://meshrouter.example.com")!
    }()

    private let session: URLSession

    /// Tests pass `settings` that answer in place of the gate.
    init(settings: URLSessionConfiguration = .default, origin: URL? = nil) {
        self.origin = origin ?? Gate.built
        settings.httpCookieStorage = .shared
        settings.requestCachePolicy = .reloadIgnoringLocalCacheData
        settings.urlCache = nil
        settings.timeoutIntervalForRequest = 30
        session = URLSession(configuration: settings)
    }

    private var reportedAt = Date.distantPast

    private func call(_ path: String, query: [String: String] = [:], type: String? = nil, body: Data? = nil) async throws -> Data {
        // The example address gets nothing.
        guard hasWebsite else { throw GateError.refused("computer_offline") }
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

    func ask(_ path: String, query: [String: String], body: Data?) async throws -> Data {
        try await call(path, query: query, body: body)
    }

    func transcribe(_ recording: URL) async throws -> String {
        guard hasWebsite else { throw GateError.refused("voice_unavailable") }
        let audio = DictationAudio.compact(try Data(contentsOf: recording))
        let answer: [String: String] = try decode(await call("transcribe", type: "audio/mp4", body: audio))
        return answer["text"] ?? ""
    }

    /// Tells the gate a person is here. Nothing else renews the session's idle time.
    func reportActivity() {
        guard hasWebsite, Date.now.timeIntervalSince(reportedAt) > 300 else { return }
        reportedAt = .now
        Task {
            do { _ = try await call("active", body: Data()) } catch { reportedAt = .distantPast }
        }
    }

    /// Trades a one-time code, and the secret only this watch knows, for a session.
    func redeem(code: String, verifier: String) async throws {
        _ = try await call("app/session", body: JSONEncoder().encode(["code": code, "verifier": verifier]))
    }

    var hasSession: Bool { HTTPCookieStorage.shared.cookies(for: origin)?.isEmpty == false }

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
