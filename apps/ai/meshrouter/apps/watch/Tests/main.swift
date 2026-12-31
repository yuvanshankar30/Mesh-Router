import CryptoKit
import Foundation

// Checks sign-in, the gate's answers, sending, stopping and a lost connection.
// Every request is answered here, so nothing reaches a network.

var failures = 0
var checks = 0

func check(_ condition: Bool, _ name: String, line: Int = #line) {
    checks += 1
    if !condition {
        failures += 1
        print("FAIL line \(line): \(name)")
    }
}

func thrown(_ work: () async throws -> some Any) async -> Error? {
    do {
        _ = try await work()
        return nil
    } catch {
        return error
    }
}

/// The iPhone, in place of `PhoneLink.swift`, which needs a watch.
final class PhoneLink {
    static let shared = PhoneLink()
    var answer: Result<String, PhoneLinkError> = .success("one-time-code")
    private(set) var challenges: [String] = []
    /// What the iPhone says about the dictation key, or nil when it can't be asked.
    var dictationReply: PhoneDictation?
    var dictationDelay = Duration.zero
    private(set) var dictationAsks = 0

    func code(for challenge: String) async throws -> String {
        challenges.append(challenge)
        return try answer.get()
    }

    /// The computers added to the iPhone by address, or nil when it can't be asked.
    var computersReply: [DirectComputer]?
    private(set) var computerAsks = 0

    func computers() async -> [DirectComputer]? {
        computerAsks += 1
        return computersReply
    }

    func dictation() async -> PhoneDictation? {
        dictationAsks += 1
        try? await Task.sleep(for: dictationDelay)
        return dictationReply
    }
}

struct Sent {
    var method: String
    var path: String
    var query: String?
    var origin: String?
    var body: [String: Any]
}

indirect enum Reply {
    case answer(Int, String)
    case lost(URLError.Code)
    case never
    /// No connection, but only once the test says so.
    case cutOff(DispatchSemaphore)
    case first(Reply, then: Reply)
    /// Sends the caller on to another address.
    case redirect(String)
    /// Answers only when the test calls `FakeGate.release()`.
    case held(Int, String)
}

/// The gate, and each computer the Watch asks itself. `replies` are taken by path, or by host and path; one
/// nobody expected gets a 500.
nonisolated final class FakeGate: URLProtocol, @unchecked Sendable {
    nonisolated(unsafe) static var replies: [String: Reply] = [:]
    nonisolated(unsafe) static var requests: [URLRequest] = []
    nonisolated(unsafe) static var bodies: [Data] = []
    nonisolated(unsafe) static var held: [() -> Void] = []
    static let lock = NSLock()

    static func release() {
        let all = lock.withLock {
            defer { held = [] }
            return held
        }
        all.forEach { $0() }
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        var body = Data()
        if let stream = request.httpBodyStream {
            stream.open()
            var buffer = [UInt8](repeating: 0, count: 4096)
            while case let read = stream.read(&buffer, maxLength: buffer.count), read > 0 {
                body.append(contentsOf: buffer[0..<read])
            }
            stream.close()
        }
        let reply = Self.lock.withLock {
            Self.requests.append(request)
            Self.bodies.append(body)
            let url = request.url!
            let path = Self.replies[url.host()! + url.path] == nil ? url.path : url.host()! + url.path
            if case .first(let now, let next) = Self.replies[path] {
                Self.replies[path] = next
                return now
            }
            return Self.replies[path] ?? .answer(500, #"{"error":"unexpected"}"#)
        }
        switch reply {
        case .answer(let status, let text): answer(status, text)
        case .held(let status, let text):
            Self.lock.withLock { Self.held.append { self.answer(status, text) } }
        case .lost(let code):
            client?.urlProtocol(self, didFailWithError: URLError(code))
        case .cutOff(let go):
            go.wait()
            client?.urlProtocol(self, didFailWithError: URLError(.notConnectedToInternet))
        case .redirect(let to):
            let response = HTTPURLResponse(url: request.url!, statusCode: 302, httpVersion: nil, headerFields: ["Location": to])!
            client?.urlProtocol(self, wasRedirectedTo: URLRequest(url: URL(string: to)!), redirectResponse: response)
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocolDidFinishLoading(self)
        case .never, .first:
            break
        }
    }

    private func answer(_ status: Int, _ text: String) {
        let type = text.hasPrefix("<") ? "text/html; charset=utf-8" : "application/json"
        let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: ["Content-Type": type])!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(text.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
}

/// Waits until the gate was asked for `path`.
func reached(_ path: String) async throws {
    for _ in 0..<500 where !sent().contains(where: { $0.path == path }) { try await Task.sleep(for: .milliseconds(10)) }
}

/// Settings kept in memory, so a test leaves nothing on this Mac.
nonisolated final class Memory: UserDefaults, @unchecked Sendable {
    private var values: [String: Any] = [:]
    override func dictionaryRepresentation() -> [String: Any] { values }
    override func object(forKey key: String) -> Any? { values[key] }
    override func data(forKey key: String) -> Data? { values[key] as? Data }
    override func string(forKey key: String) -> String? { values[key] as? String }
    override func bool(forKey key: String) -> Bool { values[key] as? Bool ?? false }
    override func set(_ value: Any?, forKey key: String) { values[key] = value }
    override func set(_ value: Bool, forKey key: String) { values[key] = value }
    override func removeObject(forKey key: String) { values[key] = nil }
}

/// The Watch's own Keychain, kept in memory so a test leaves nothing on this Mac.
nonisolated final class MemoryKeyVault: KeyVault, @unchecked Sendable {
    private let lock = NSLock()
    private var state: KeyState
    init(_ state: KeyState = .none) { self.state = state }
    func read() -> KeyState { lock.withLock { state } }
    private var _saves = 0
    var saves: Int { lock.withLock { _saves } }
    func save(_ key: String) throws {
        lock.withLock {
            _saves += 1
            state = .key(key)
        }
    }
    func remove() throws { lock.withLock { state = .none } }
}

/// The Watch's list of computers, kept in memory.
nonisolated final class MemoryComputers: ComputerVault, @unchecked Sendable {
    private let lock = NSLock()
    private var list: [DirectComputer]?
    init(_ list: [DirectComputer]? = nil) { self.list = list }
    func read() -> [DirectComputer]? { lock.withLock { list } }
    func save(_ list: [DirectComputer]) { lock.withLock { self.list = list } }
}

/// The shared engine, with the result the test chose. Saves its text like the real one.
nonisolated final class FakeEngine: DictationWriting, @unchecked Sendable {
    private let lock = NSLock()
    private var _result = DictationResult(text: "Hello.", heard: "hello")
    private var _problem: DictationProblem?
    private var _store: DictationStore?
    private var _writes = 0
    private var _warms = 0

    var result: DictationResult {
        get { lock.withLock { _result } }
        set { lock.withLock { _result = newValue } }
    }
    var problem: DictationProblem? {
        get { lock.withLock { _problem } }
        set { lock.withLock { _problem = newValue } }
    }
    var store: DictationStore? {
        get { lock.withLock { _store } }
        set { lock.withLock { _store = newValue } }
    }
    private var _sounds: [Data?] = []
    var writes: Int { lock.withLock { _writes } }
    /// What was in each file it was given.
    var sounds: [Data?] { lock.withLock { _sounds } }
    var warms: Int { lock.withLock { _warms } }

    func warm() { lock.withLock { _warms += 1 } }
    func write(
        _ audio: URL, evenIfQuiet: Bool, onStage: (@Sendable (DictationStage) -> Void)?
    ) async throws -> DictationResult {
        let (result, problem, store) = lock.withLock {
            _writes += 1
            _sounds.append(try? Data(contentsOf: audio))
            return (_result, _problem, _store)
        }
        if let problem { throw problem }
        store?.save(result.text)
        return result
    }
    func retone(_ heard: String) async throws -> DictationResult { result }
}

let settings = URLSessionConfiguration.ephemeral
settings.protocolClasses = [FakeGate.self]
let gate = Gate(settings: settings, origin: URL(string: "https://meshrouter.test")!)
/// No computer was handed over by the iPhone.
let nobody = direct(MemoryComputers())
func direct(_ vault: MemoryComputers) -> Direct {
    let settings = URLSessionConfiguration.ephemeral
    settings.protocolClasses = [FakeGate.self]
    return Direct(settings: settings, vault: vault)
}

func expect(_ replies: [String: Reply]) {
    FakeGate.lock.withLock {
        FakeGate.replies = Dictionary(uniqueKeysWithValues: replies.map { ("/gate/" + $0.key, $0.value) })
        FakeGate.requests = []
        FakeGate.bodies = []
    }
}

func sent() -> [Sent] {
    FakeGate.lock.withLock {
        zip(FakeGate.requests, FakeGate.bodies).map { request, body in
            Sent(
                method: request.httpMethod ?? "",
                path: String(request.url!.path.dropFirst("/gate/".count)),
                query: request.url!.query,
                origin: request.value(forHTTPHeaderField: "Origin"),
                body: (try? JSONSerialization.jsonObject(with: body)) as? [String: Any] ?? [:]
            )
        }
    }
}

/// The gate refuses a POST that does not say it comes from the gate's own origin.
func posted(_ path: String) -> Bool {
    sent().contains { $0.path == path && $0.method == "POST" && $0.origin == gate.origin.absoluteString }
}

/// What the gate keeps of a verifier, as `challengeOf` in the gate computes it.
func challenge(of verifier: String) -> String {
    Data(SHA256.hash(data: Data(verifier.utf8))).base64EncodedString()
        .replacingOccurrences(of: "+", with: "-")
        .replacingOccurrences(of: "/", with: "_")
        .replacingOccurrences(of: "=", with: "")
}

let signedOut = Reply.answer(401, #"{"error":"signed_out"}"#)
let homeJSON = #"""
{"computers":[{"id":"mac","label":"MacBook","online":true,"projects":[{"id":"p1","title":"Site"}],"threads":[
{"id":"t1","project":"p1","title":"Fix it","updatedAt":"2026-01-01T00:00:00Z","state":"working","account":"a1","model":"m1"}]}]}
"""#
let chatJSON = #"""
{"id":"t1","title":"Fix it","state":"working","run":"r1","account":"a1","model":"m1",
"options":[{"id":"effort","value":"high"},{"id":"fast","value":true}],
"messages":[{"id":"x","mine":true,"text":"hi","cut":false,"at":"2026-01-01T00:00:00Z"}]}
"""#

// Reading the gate's answers
expect(["watch/home": .answer(200, homeJSON)])
let home = try await gate.home()
check(home.computers.first?.name == "MacBook", "computer name")
check(home.computers.first?.threads.first?.state == .working, "chat state")
check(sent().first?.method == "GET" && sent().first?.origin == gate.origin.absoluteString, "read is a GET with its origin")

expect(["watch/thread": .answer(200, chatJSON)])
let chat = try await gate.chat("t1", on: "mac")
check(chat.run == "r1" && chat.messages.map(\.text) == ["hi"], "chat")
check(chat.options == [SentOption(id: "effort", value: .text("high")), SentOption(id: "fast", value: .flag(true))], "options")
check(Set(sent().first?.query?.split(separator: "&").map(String.init) ?? []) == ["computer=mac", "thread=t1"], "chat query")

expect(["watch/accounts": .answer(200, #"""
{"accounts":[{"id":"a1","kind":"claudeAgent","name":"Main","model":"m1","models":[{"id":"m1","name":"One","options":[
{"id":"effort","label":"Effort","choices":[{"id":"low","label":"Low"},{"id":"high","label":"High"}],"value":"low"},
{"id":"fast","label":"Fast","on":true,"off":false,"value":false}]}]}]}
"""#)])
let accounts = try await gate.accounts(on: "mac")
check(accounts.first?.serviceName == "Claude", "account service")
let picks = Picks(accounts[0], wanted: Picks(chat))
check(picks.options == chat.options, "wanted options kept")
let stale = Picks(accounts[0], wanted: Picks(accounts[0]))
check(stale.options.map(\.value) == [.text("low"), .flag(false)], "model defaults")

for (status, text, error) in [
    (401, #"{"error":"signed_out"}"#, GateError.signedOut),
    (503, #"{"error":"computer_offline"}"#, .refused("computer_offline")),
    (502, "<html>Bad gateway</html>", .refused("")),
    (200, "<html>Sign in to this Wi-Fi</html>", .refused("bad_answer")),
    (200, #"{"computers":"none"}"#, .refused("bad_answer")),
] {
    expect(["watch/home": .answer(status, text)])
    let got = await thrown { try await gate.home() }
    check(got as? GateError == error, "answer \(status) \(text)")
}

// A computer that is slow, off or refuses the key
func computer(_ id: String, online: Bool = false, problem: String? = nil) -> Computer {
    Computer(id: id, label: id == "pc" ? "PC" : "MacBook", online: online, problem: problem, projects: [], threads: [])
}
let busyMac = Home(computers: [computer("mac", problem: "slow")]).keeping(home)
check(busyMac.computers[0].threads == home.computers[0].threads, "a slow computer keeps its chats")
check(busyMac.computers[0].canStart && busyMac.notes == ["MacBook isn't answering."], "a slow computer can still be picked")
check(!computer("mac", problem: "slow").canStart, "nothing known of a slow computer")
let macOff = Home(computers: [computer("pc", online: true), computer("mac")]).keeping(home)
check(macOff.computers[1].threads.isEmpty && !macOff.computers[1].canStart, "one that is off keeps none")
check(macOff.notes == ["MacBook is off."], "says which computer is off")
check(Home(computers: [computer("pc"), computer("mac")]).notes == ["No computer is on."], "all off")
check(Home(computers: [computer("pc", problem: "token"), computer("mac")]).notes.count == 2, "wrong key and one off")
check(Computer(id: "studio", online: true, projects: [], threads: []).name == "studio", "one without a name shows its id")
check(home.notes.isEmpty && Home(computers: []).notes.isEmpty, "nothing to say")

// Answers without raw marks
check(Block.parse("""
## Result ##
It **works**.

- one

```ts
if (a) {

  # b
}
```
| Page | Before \\| after |
| :-- | --: |
| Home | 410 ms |

#1 of `a | b`
""") == [
    Block(kind: .heading, text: "Result"),
    Block(kind: .text, text: "It **works**.\n\n- one"),
    Block(kind: .code, text: "if (a) {\n\n  # b\n}"),
    Block(kind: .text, text: "**Page · Before | after**\nHome · 410 ms\n\n#1 of `a | b`"),
], "headings, code and tables")
check(Block.parse("""
| | Before | After |
|---|---|---|
| tests | | fail |
""") == [Block(kind: .text, text: "**– · Before · After**\ntests · – · fail")], "empty cells keep their place")
check(Block.parse("| | |\n|---|---|\n| a | b |").map(\.text) == ["a · b"], "an empty heading row is left out")
check(Block.parse("Look:\n````\n```\ncut") == [Block(kind: .text, text: "Look:"), Block(kind: .code, text: "```\ncut")], "code that never ends")
check(Block.parse("hi").map(\.text) == ["hi"] && Block.parse("```x```").first?.kind == .text, "plain text")

// Sending
let id = UUID()
expect(["watch/send": .answer(200, #"{"thread":"t1"}"#)])
try await gate.reply("go on", id: id, in: chat, picks: nil, on: "mac")
var body = sent().first?.body ?? [:]
check(posted("watch/send"), "reply is a POST with its origin")
check(body["text"] as? String == "go on" && body["thread"] as? String == "t1" && body["computer"] as? String == "mac", "reply body")
check(body["id"] as? String == id.uuidString.lowercased(), "message id")
check(body["model"] == nil && body["account"] == nil && body["options"] == nil, "no picks keeps the chat's")

expect(["watch/send": .answer(200, #"{"thread":"t2"}"#)])
let started = try await gate.start("new", id: id, project: "p1", picks: picks, on: "mac")
body = sent().first?.body ?? [:]
check(started == "t2", "new chat id")
check(posted("watch/send"), "start is a POST with its origin")
check(body["project"] as? String == "p1" && body["thread"] == nil, "start body")
check(body["account"] as? String == "a1" && body["model"] as? String == "m1", "start picks")
check((body["options"] as? [[String: Any]])?.count == 2, "start options")

// Stopping
expect(["watch/stop": .answer(200, "{}")])
try await gate.stop(chat, on: "mac")
body = sent().first?.body ?? [:]
check(sent().map(\.path) == ["watch/stop"], "stop request")
check(posted("watch/stop"), "stop is a POST with its origin")
check(body["computer"] as? String == "mac" && body["thread"] as? String == "t1" && body["run"] as? String == "r1", "stop body")
var idle = chat
idle.run = nil
expect([:])
try await gate.stop(idle, on: "mac")
check(sent().isEmpty, "nothing to stop sends nothing")
expect(["watch/stop": .answer(503, #"{"error":"computer_slow"}"#)])
var got = await thrown { try await gate.stop(chat, on: "mac") }
check((got as? GateError)?.message == "That computer isn't answering.", "stop refused")

// The job's agents
check(chat.agents == nil, "a gate that counts no agents")
expect(["watch/thread": .answer(200, chatJSON.replacingOccurrences(of: #""run":"r1","#, with: #""run":"r1","agents":{"running":3,"stoppable":2},"#))])
let busy = try await gate.chat("t1", on: "mac")
check(busy.agents == Chat.Agents(running: 3, stoppable: 2), "agent count")
check(busy.agents?.label == "3 agents running", "agents shown")
check(Chat.Agents(running: 1, stoppable: 1).label == "1 agent running", "one agent shown")
check(busy.agents?.stopQuestion == "1 can't be stopped here.", "says what stays")
check(Chat.Agents(running: 2, stoppable: 2).stopQuestion == "The chat keeps going.", "nothing stays")
expect(["watch/thread": .answer(200, chatJSON.replacingOccurrences(of: #""run":"r1","#, with: #""run":"r1","agents":{"running":1,"stoppable":1,"unreached":1},"#))])
check(try await gate.chat("t1", on: "mac").agents?.stopQuestion == "Some agents can't be reached.", "says what was not reached")
expect(["watch/stop-agents": .answer(200, #"{"unreached":"1"}"#)])
check(try await gate.stopAgents(of: busy, on: "mac") == false, "a computer that was not reached")
expect(["watch/stop-agents": .answer(200, "{}")])
check(try await gate.stopAgents(of: busy, on: "mac"), "every computer reached")
body = sent().first?.body ?? [:]
check(sent().map(\.path) == ["watch/stop-agents"], "stop agents request")
check(posted("watch/stop-agents"), "stopping agents is a POST with its origin")
check(body.count == 2 && body["computer"] as? String == "mac" && body["thread"] as? String == "t1", "stop agents body")
expect(["watch/stop-agents": .answer(502, #"{"error":"stop_incomplete"}"#)])
got = await thrown { try await gate.stopAgents(of: busy, on: "mac") }
check((got as? GateError)?.message == "Could not stop every agent.", "not every agent stopped")

// A lost connection
for code in [URLError.Code.notConnectedToInternet, .networkConnectionLost, .timedOut] {
    expect(["watch/send": .lost(code)])
    got = await thrown { try await gate.reply("go on", id: id, in: chat, picks: nil, on: "mac") }
    check(got as? GateError == .offline, "lost send \(code.rawValue)")
}
expect(["watch/send": .answer(200, #"{"thread":"t1"}"#)])
try await gate.reply("go on", id: id, in: chat, picks: nil, on: "mac")
check(sent().first?.body["id"] as? String == id.uuidString.lowercased(), "the repeat has the same id")
expect(["watch/stop": .lost(.networkConnectionLost)])
got = await thrown { try await gate.stop(chat, on: "mac") }
check(got as? GateError == .offline, "lost stop")

expect(["watch/home": .never])
let waiting = Task { try await gate.home() }
for _ in 0..<500 where sent().isEmpty { try await Task.sleep(for: .milliseconds(10)) }
waiting.cancel()
got = await thrown { try await waiting.value }
check(got is CancellationError, "cancelled is not offline")

// A build with no website asks nobody, not the iPhone either.
expect([:])
let asked0 = PhoneLink.shared.challenges.count
let bare = Model(gate: Gate(settings: settings), direct: nobody, store: Memory())
check(bare.phase == .loading, "nothing known before the iPhone was asked")
await bare.refresh()
await bare.syncComputers()
await bare.signIn(asked: true)
check(bare.phase == .signedOut && sent().isEmpty, "no website, no requests")
check(PhoneLink.shared.challenges.count == asked0, "no website, no code asked of the iPhone")

// Sign-in state
let store = Memory()
var model = Model(gate: gate, direct: nobody, store: store)
check(model.phase == .loading, "nothing known at first")

expect(["watch/home": signedOut, "app/session": .answer(400, #"{"error":"bad_code"}"#)])
await model.refresh()
check(model.phase == .signedOut && model.signInProblem == nil, "a quiet try fails quietly")

PhoneLink.shared.answer = .failure(.phoneSignedOut)
await model.signIn(asked: true)
check(model.signInProblem == "Sign in to your website in MeshRouter on your iPhone first.", "iPhone signed out")
PhoneLink.shared.answer = .failure(.phoneMissing)
await model.signIn(asked: true)
check(model.signInProblem == "Open MeshRouter on your iPhone, then try again.", "no iPhone")

// The watch goes on trying by itself, and signs in once the iPhone can vouch.
expect(["watch/home": signedOut])
await model.refresh()
check(model.phase == .signedOut && !model.signingIn, "still signed out")
check(model.signInProblem == "Open MeshRouter on your iPhone, then try again.", "a quiet try keeps the message")
PhoneLink.shared.answer = .success("one-time-code")
let go = DispatchSemaphore(value: 0)
expect(["watch/home": signedOut, "app/session": .cutOff(go)])
let quiet = Task { await model.refresh() }
for _ in 0..<500 where !sent().contains(where: { $0.path == "app/session" }) { try await Task.sleep(for: .milliseconds(10)) }
check(!model.signingIn, "a quiet try does not spin the button")
let tap = Task { await model.signIn(asked: true) }
for _ in 0..<500 where !model.signingIn { try await Task.sleep(for: .milliseconds(10)) }
check(model.signingIn && model.signInProblem == nil, "a tap meanwhile does")
go.signal()
await quiet.value
await tap.value
check(sent().filter { $0.path == "app/session" }.count == 1, "and waits for the try under way")
check(model.signInProblem == GateError.offline.message && !model.signingIn, "then says why it failed")
expect(["watch/home": .first(signedOut, then: .answer(200, homeJSON)), "app/session": .answer(200, "{}")])
await model.refresh()
check(model.phase == .ready && model.signInProblem == nil, "signs in by itself after a failed try")
store.removeObject(forKey: "home")
model = Model(gate: gate, direct: nobody, store: store)

PhoneLink.shared.answer = .success("one-time-code")
expect(["app/session": .lost(.notConnectedToInternet)])
await model.signIn(asked: true)
check(model.signInProblem == GateError.offline.message && model.phase == .signedOut, "sign in with no connection")

expect(["app/session": .answer(200, "{}"), "watch/home": .answer(200, homeJSON)])
await model.signIn(asked: true)
check(model.phase == .ready && model.home == home && model.signInProblem == nil, "signed in")
check(!model.signingIn, "done signing in")
check(posted("app/session"), "sign in is a POST with its origin")
let traded = sent().first?.body ?? [:]
let verifier = traded["verifier"] as? String ?? ""
check(traded["code"] as? String == "one-time-code", "code sent")
check(verifier.count == 43 && !PhoneLink.shared.challenges.contains(verifier), "the iPhone never sees the verifier")
check(PhoneLink.shared.challenges.last == challenge(of: verifier), "the challenge is the verifier's hash")

// A saved list stays hidden until the gate confirms the session.
model = Model(gate: gate, direct: nobody, store: store)
check(model.phase == .loading && model.home.computers.isEmpty, "saved titles hidden before the first answer")
expect(["watch/home": .lost(.notConnectedToInternet)])
await model.refresh()
check(model.home.computers.isEmpty, "offline cannot confirm who signed in")
check(model.problem == "No connection. Try again.", "says it is offline")
check(model.explain(GateError.offline) == "No connection. Try again.", "screens say it too")
check(model.explain(CancellationError()) == nil, "cancelling says nothing")
expect(["watch/home": .answer(200, homeJSON)])
await model.refresh()
check(model.problem == nil, "back online")

// Kept in memory only: a cookie without an expiry date is never written to this Mac.
let cookies = HTTPCookieStorage.shared
cookies.setCookie(HTTPCookie(properties: [
    .domain: gate.origin.host()!, .path: "/", .name: "session", .value: "test", .secure: "TRUE",
])!)
check(cookies.cookies(for: gate.origin)?.isEmpty == false, "session cookie kept")
model.remember("mac", as: "computer")
expect(["signout": .answer(200, "{}")])
await model.signOut()
check(model.remembered("computer") == nil, "sign-out clears the previous computer")
check(posted("signout"), "sign out is a POST with its origin")
check(cookies.cookies(for: gate.origin)?.isEmpty != false, "session cookie removed")
check(model.phase == .signedOut && model.home.computers.isEmpty, "signed out")
check(sent().map(\.path) == ["signout"], "tells the gate")
check(store.data(forKey: "home") == nil, "saved home removed")
let asked = PhoneLink.shared.challenges.count
expect(["watch/home": signedOut])
await model.refresh()
check(model.phase == .signedOut && PhoneLink.shared.challenges.count == asked, "stays signed out until asked")

// Signing in again lets the watch sign itself back in later.
expect(["app/session": .answer(200, "{}"), "watch/home": .answer(200, homeJSON)])
await model.signIn(asked: true)
check(model.phase == .ready && store.object(forKey: "signedOut") == nil, "signed in again")
model.remember("p1", as: "project.mac")
let slow = #"{"computers":[{"id":"mac","online":false,"problem":"slow","threads":[],"projects":[]}]}"#
expect(["watch/home": .first(signedOut, then: .answer(200, slow)), "app/session": .answer(200, "{}")])
let before = PhoneLink.shared.challenges.count
await model.refresh()
check(model.phase == .ready && model.home.computers.first?.threads.isEmpty == true, "a new session cannot inherit a title")
check(model.remembered("project.mac") == nil, "a new session cannot inherit a project")
check(PhoneLink.shared.challenges.count == before + 1, "tries by itself again")

// What a computer answered is shown at once the next time, from memory only, and goes on sign-out.
check(model.knownAccounts(on: "mac") == nil && model.knownChat("t1", on: "mac") == nil, "nothing known before it is asked")
expect(["watch/accounts": .answer(200, #"{"accounts":[{"id":"a1","kind":"codex","name":"Main","model":"m1","models":[]}]}"#)])
let listed = try await model.accounts(on: "mac")
expect(["watch/thread": .answer(200, chatJSON)])
let seen = try await model.chat("t1", on: "mac")
check(model.knownAccounts(on: "mac") == listed && model.knownChat("t1", on: "mac") == seen, "kept for the next look")
check(model.knownAccounts(on: "pc") == nil && model.knownChat("t1", on: "pc") == nil, "each computer has its own")
for id in ["t2", "meshrouter", "t4", "t5", "t6", "t7", "t8", "t8"] {
    expect(["watch/thread": .answer(200, chatJSON)])
    _ = try await model.chat(id, on: "mac")
}
check(model.knownChat("t1", on: "mac") == seen, "eight chats are kept, also when the last is asked again")
expect(["watch/thread": .answer(200, chatJSON)])
_ = try await model.chat("t9", on: "mac")
check(model.knownChat("t1", on: "mac") == nil && model.knownChat("t2", on: "mac") != nil, "the oldest one goes first")
expect(["signout": .answer(200, "{}")])
await model.signOut()
check(model.knownAccounts(on: "mac") == nil && model.knownChat("t1", on: "mac") == nil, "gone on sign-out")
expect(["app/session": .answer(200, "{}"), "watch/home": .answer(200, homeJSON)])
await model.signIn(asked: true)

// One asked before signing out is not kept after it.
expect(["watch/thread": .held(200, chatJSON), "signout": .answer(200, "{}")])
let lateChat = Task { try await model.chat("t1", on: "mac") }
try await reached("watch/thread")
await model.signOut()
FakeGate.release()
_ = try await lateChat.value
check(model.knownChat("t1", on: "mac") == nil, "a late chat is not kept")
expect(["app/session": .answer(200, "{}"), "watch/home": .answer(200, homeJSON)])
await model.signIn(asked: true)

// What was asked before signing out never shows after it.
expect(["watch/home": .held(200, homeJSON), "signout": .answer(200, "{}")])
var late = Task { await model.refresh() }
try await reached("watch/home")
await model.signOut()
FakeGate.release()
await late.value
check(model.phase == .signedOut && model.home.computers.isEmpty, "a late list does not come back")
check(store.data(forKey: "home") == nil, "a late list is not saved")

// Nor does a sign-in the watch began by itself.
expect(["app/session": .answer(200, "{}"), "watch/home": .answer(200, homeJSON)])
await model.signIn(asked: true)
expect(["watch/home": signedOut, "app/session": .held(200, "{}"), "signout": .answer(200, "{}")])
late = Task { await model.refresh() }
try await reached("app/session")
await model.signOut()
FakeGate.release()
await late.value
check(model.phase == .signedOut && store.bool(forKey: "signedOut"), "a late sign-in does not come back")
check(sent().filter { $0.path == "signout" }.count == 2, "and its session ends")

// Unless someone asked to sign in again meanwhile: that try is then theirs.
expect(["app/session": .answer(200, "{}"), "watch/home": .answer(200, homeJSON)])
await model.signIn(asked: true)
expect(["watch/home": .first(signedOut, then: .answer(200, homeJSON)), "app/session": .held(200, "{}"), "signout": .answer(200, "{}")])
late = Task { await model.refresh() }
try await reached("app/session")
await model.signOut()
let back = Task { await model.signIn(asked: true) }
for _ in 0..<500 where !model.signingIn { try await Task.sleep(for: .milliseconds(10)) }
FakeGate.release()
await late.value
await back.value
check(model.phase == .ready && !store.bool(forKey: "signedOut"), "a tap after signing out signs in")
check(sent().filter { $0.path == "signout" }.count == 1, "and keeps its session")

// Sign out clears the screen at once, however long the gate takes.
func giveSession() {
    cookies.setCookie(HTTPCookie(properties: [
        .domain: gate.origin.host()!, .path: "/", .name: "session", .value: "test", .secure: "TRUE",
    ])!)
}
expect(["app/session": .answer(200, "{}"), "watch/home": .answer(200, homeJSON)])
await model.signIn(asked: true)
giveSession()
expect(["signout": .held(200, "{}"), "app/session": .answer(200, "{}"), "watch/home": .answer(200, homeJSON)])
late = Task { await model.signOut() }
try await reached("signout")
check(model.phase == .signedOut && model.home.computers.isEmpty, "signed out before the gate answers")
check(store.data(forKey: "home") == nil, "nothing saved while the gate is silent")
let again = Task { await model.signIn(asked: true) }
try await Task.sleep(for: .milliseconds(100))
check(!sent().contains { $0.path == "app/session" }, "signing in waits for the sign-out")
FakeGate.release()
await late.value
await again.value
check(model.phase == .ready && sent().map(\.path) == ["signout", "app/session", "watch/home"], "then signs in")

// The app ended before the gate heard of the sign-out: the next look finishes it.
store.set(true, forKey: "signedOut")
giveSession()
expect(["signout": .answer(200, "{}"), "watch/home": .answer(200, homeJSON)])
model = Model(gate: gate, direct: nobody, store: store)
await model.refresh()
check(model.phase == .signedOut && sent().map(\.path) == ["signout"], "finishes the sign-out")
check(!gate.hasSession && store.data(forKey: "home") == nil, "and forgets")
expect([:])
await model.refresh()
check(sent().isEmpty, "only once")

// The screen turns off while the watch signs itself in.
expect(["app/session": .answer(200, "{}"), "watch/home": .answer(200, homeJSON)])
await model.signIn(asked: true)
expect(["watch/home": signedOut, "app/session": .never])
late = Task { await model.refresh() }
try await reached("app/session")
late.cancel()
await late.value
check(model.phase == .signedOut && model.home.computers.isEmpty, "cancelling renewal cannot restore expired titles")

// An iPhone that never answers
got = await thrown { try await answer(within: .milliseconds(20)) { (_: @escaping @Sendable (Result<Int, any Error>) -> Void) in } }
check(got as? PhoneLinkError == .phoneMissing, "stops waiting for the iPhone")
check(try await answer(within: .seconds(5)) { $0(.success(7)); $0(.success(8)) } == 7, "the first answer counts")
got = await thrown { try await answer(within: .seconds(5)) { (done: @escaping @Sendable (Result<Int, any Error>) -> Void) in done(.failure(PhoneLinkError.phoneSignedOut)) } }
check(got as? PhoneLinkError == .phoneSignedOut, "why the iPhone refused")

// Dictation on the Watch: its copy of the key and settings, the engine or the gate, and plain words
let vault = MemoryKeyVault()
let folder = FileManager.default.temporaryDirectory.appending(path: "watch-tests-\(UUID().uuidString)")
try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
let suite = "watch.tests.\(UUID().uuidString)"
let dictStore = DictationStore(folder: folder, suite: suite, vault: vault)
let engine = FakeEngine()
engine.store = dictStore
let recording = FileManager.default.temporaryDirectory.appending(path: "watch-test-\(UUID().uuidString).m4a")
func record() { try! Data("sound".utf8).write(to: recording) }
func kept() -> Bool { FileManager.default.fileExists(atPath: recording.path) }
record()
let dictation = Dictation(store: dictStore, engine: engine, gate: gate, recording: recording)
check(!kept(), "a sound left over is deleted at app start")
record()
defer {
    try? FileManager.default.removeItem(at: folder)
    try? FileManager.default.removeItem(at: recording)
    UserDefaults.standard.removePersistentDomain(forName: suite)
}

check(dictation.key == .none && !dictation.usesEngine && dictation.toneName == nil, "no key uses the gate")

// The iPhone's three answers, and the empty one an older iPhone app gives
var casual = DictationSettings()
casual.tone = .casual
casual.language = "de"
casual.words = ["Kubernetes"]
let keyed = PhoneDictation.key("gsk_watch_test", casual)
check(PhoneDictation(message: keyed.message) == keyed, "the key answer with its settings")
check(PhoneDictation(message: ["state": "removed"]) == .removed, "the removed answer")
check(PhoneDictation(message: ["state": "unreadable"]) == .unreadable, "the unreadable answer")
check(PhoneDictation(message: [:]) == nil, "an empty answer from an older iPhone app")
check(PhoneDictation(message: ["state": "something else"]) == nil, "an unknown answer")
check(PhoneDictation(message: ["state": "key", "key": ""]) == nil, "a key answer with no key is unknown")

// A key from the iPhone is kept in the Watch's own Keychain, with its tone and settings
PhoneLink.shared.dictationReply = PhoneDictation(message: keyed.message)
await dictation.sync()
check(vault.read() == .key("gsk_watch_test") && dictStore.keyState == .key("gsk_watch_test"), "the key is kept on the Watch")
check(dictation.key == .key("gsk_watch_test") && dictation.settings == casual, "the Watch keeps the settings")
check(dictation.usesEngine && dictation.toneName == "Casual", "with a key the engine is used and the tone is shown")
let warms = engine.warms
dictation.warm()
check(engine.warms == warms + 1, "with a key the connection is warmed")

// Only "removed" deletes it. An unreadable or unknown answer, or no answer, keeps key and settings
PhoneLink.shared.dictationReply = .unreadable
await dictation.sync()
check(vault.read() == .key("gsk_watch_test") && dictation.settings == casual, "an unreadable key on the iPhone keeps the Watch's copy")
PhoneLink.shared.dictationReply = PhoneDictation(message: ["state": "something else"])
await dictation.sync()
check(vault.read() == .key("gsk_watch_test") && dictation.settings == casual, "an unknown answer keeps the Watch's copy")
PhoneLink.shared.dictationReply = PhoneDictation(message: [:])
await dictation.sync()
check(vault.read() == .key("gsk_watch_test") && dictation.settings == casual, "an empty answer keeps the Watch's copy")
PhoneLink.shared.dictationReply = nil
await dictation.sync()
check(vault.read() == .key("gsk_watch_test") && dictation.settings == casual, "an iPhone that is away changes nothing")
dictation.receive(PhoneDictation(message: ["state": "key", "key": "gsk_other", "settings": Data("not json".utf8)]))
check(vault.read() == .key("gsk_other") && dictation.settings == DictationSettings(), "a key with unreadable settings uses the defaults")

var history = casual
history.keepsHistory = true
dictation.receive(.key("gsk_watch_test", history))
check(dictation.settings == casual && !dictStore.settings.keepsHistory, "the Watch keeps no history, even when the iPhone does")

var own = DictationSettings()
own.tone = .own
dictation.receive(.key("gsk_watch_test", own))
check(dictation.toneName == "My own", "the tone name beside Listening is short")

PhoneLink.shared.dictationReply = .removed
await dictation.sync()
check(vault.read() == .none && dictation.key == .none && !dictation.usesEngine && dictation.toneName == nil, "removed deletes the Watch's key")
let coldWarms = engine.warms
dictation.warm()
check(engine.warms == coldWarms, "without a key nothing is warmed")

// With a key the engine writes it down in the saved tone and saves the text
dictation.receive(keyed)
expect(["transcribe": .answer(200, #"{"text":"from the gate"}"#)])
let written = try await dictation.transcribe(recording)
check(engine.writes == 1 && written == Heard(text: "Hello.", notice: nil), "with a key the engine writes it down")
check(sent().isEmpty, "with a key the gate is not asked")
check(dictStore.last?.text == "Hello.", "the engine saved the last text")
dictation.textShown()
check(dictStore.last == nil, "the Watch has no Insert last, so the last text is let go once shown")

// Plain words were used instead of clean-up
record()
engine.result = DictationResult(text: "Hello there.", heard: "um hello there", plainBecause: .cleanupSlow)
let plain = try await dictation.transcribe(recording)
check(plain == Heard(text: "Hello there.", notice: "Plain words used: clean-up was slow."), "the plain-words notice")
// All of it taken back: not "didn't hear anything", and what was said can still be used
record()
let usualResult = engine.result
engine.result = DictationResult(text: "", heard: "call Sam, never mind", plainBecause: nil)
let nothing = try await dictation.transcribe(recording)
check(nothing == Heard(text: "", notice: nil, plainWords: "call Sam, never mind"), "nothing to write keeps the words")
check(!kept() && !dictation.canRetry, "and the sound goes")
engine.result = usualResult
var offer = PromptNotices()
offer.showNothingToWrite("call Sam, never mind", joinsText: true)
check(offer.usingPlainWords(in: "Hi.") == "Hi. call Sam, never mind", "after Try again they join the text")
offer.showNothingToWrite("call Sam, never mind", joinsText: false)
check(offer.usingPlainWords(in: "Hi.") == "call Sam, never mind", "after Speak again they take its place")
check(offer.notice == "Nothing to write." && offer.problem == nil && offer.plainWords != nil, "said calmly, with the words")
offer.textChanged(isEmpty: false, canRetry: false)
check(offer == PromptNotices(), "typing or using them ends it")
check(PlainReason.cleanupLimit.notice == "Plain words used: Groq’s limit is reached.", "plain words because of a limit")
check(PlainReason.cleanupFailed.notice == "Plain words used: clean-up didn’t work.", "plain words because clean-up failed")
check(Tone.allCases.map(\.name) == ["Formal", "Clean", "Casual", "Short", "Exact words", "My own instructions"], "tone names")
check(Tone.allCases.map(\.shortName) == ["Formal", "Clean", "Casual", "Short", "Exact words", "My own"], "short tone names beside Listening")
check(DictationProblem.limit(seconds: 125).watchMessage == "Groq’s limit is reached. Try again in 3 min.", "a wait before trying again")
check(DictationProblem.badKey.watchMessage == "Groq refused your key. Replace it in MeshRouter on your iPhone.", "a refused key")
check(DictationProblem.offline.watchMessage == "No internet. Try again." && DictationProblem.slow.watchMessage == "Groq took too long. Try again.", "offline and slow")
check(DictationProblem.lost.watchMessage == "The connection broke. Try another network.", "a broken connection")
check(DictationProblem.blocked.watchMessage == "Groq blocked this. Turn off your VPN or check your key’s permissions.", "blocked by Groq")
check(DictationProblem.failed.watchMessage == "That didn’t work. Try again.", "a failed try")
check(DictationProblem.heardNothing.watchMessage == "Didn’t hear anything." && DictationProblem.tooShort.watchMessage == "Didn’t hear anything.", "nothing heard")

// A problem from the engine comes through as itself
record()
engine.problem = .keyUnreadable
let unreadable = await thrown { try await dictation.transcribe(recording) }
check(unreadable as? DictationProblem == .keyUnreadable, "the engine's problem comes through")
check((unreadable as? DictationProblem)?.watchMessage == "Your Groq key can’t be read right now. Try again.", "an unreadable key says so")
engine.problem = nil

// Without a key the gate writes it down, as before
dictation.receive(.removed)
check(!dictation.usesEngine && dictation.toneName == nil, "without a key no tone is shown")
let writes = engine.writes
expect(["transcribe": .answer(200, #"{"text":"from the gate"}"#)])
record()
let gated = try await dictation.transcribe(recording)
check(gated == Heard(text: "from the gate", notice: nil), "without a key the gate writes it down")
check(engine.writes == writes, "without a key the engine is not asked")
check(posted("transcribe"), "the gate gets the recording")

// The engine gets the sound that was recorded, and the same one again on Try again
dictation.receive(keyed)
try Data("the first sound".utf8).write(to: recording)
engine.problem = .offline
_ = await thrown { try await dictation.transcribe(recording) }
engine.problem = nil
_ = try await dictation.transcribe(recording)
check(engine.sounds.suffix(2) == [Data("the first sound".utf8), Data("the first sound".utf8)], "Try again sends the same sound")

// The Keychain is written only for a new key
dictation.receive(keyed)
let saves = vault.saves
dictation.receive(keyed)
check(vault.saves == saves, "the same key is not written again")
dictation.receive(.key("gsk_changed", casual))
check(vault.saves == saves + 1, "a new key is written")

// Which buttons in which state: the first is the white one
check(PromptButton.under(canRetry: false, isEmpty: false) == [.send, .speakAgain], "text to check")
check(PromptButton.under(canRetry: false, isEmpty: true) == [.send, .speakAgain], "nothing to send and nothing kept")
check(PromptButton.under(canRetry: true, isEmpty: true) == [.tryAgain, .speakAgain], "a failed dictation")
check(PromptButton.under(canRetry: true, isEmpty: false) == [.send, .writeAgain, .speakAgain], "with text there, Send stays first")
check(Dictation.adding("and more.", to: "Typed.") == "Typed. and more." && Dictation.adding("Heard.", to: "  ") == "Heard.", "written again, the words are added")

// What the screen says, and which failures offer no Try again
let tab = "Add your Groq key in the Dictation tab of MeshRouter on your iPhone."
check(Dictation.words(for: GateError.refused("voice_unavailable")) == tab && DictationProblem.noKey.watchMessage == tab, "no key on the Watch or the gate says what to do")
check(Dictation.words(for: GateError.signedOut) == "You’re signed out. Close this to sign in again.", "signed out is said")
check(Dictation.words(for: GateError.offline) == nil && Dictation.words(for: CancellationError()) == nil, "the rest is Model's to say")
dictation.receive(.removed)
PhoneLink.shared.dictationReply = nil
record()
expect(["transcribe": .answer(503, #"{"error":"voice_unavailable"}"#)])
_ = await thrown { try await dictation.transcribe(recording) }
check(!dictation.canRetry, "no Try again without any key")
dictation.receive(keyed)
record()
engine.problem = .tooLong
_ = await thrown { try await dictation.transcribe(recording) }
check(!dictation.canRetry, "no Try again for a recording that is too long")
engine.problem = nil

// The iPhone's side of the answer
check(PhoneDictation(.key("gsk_a"), settings: casual) == .key("gsk_a", casual), "the iPhone gives its key")
check(PhoneDictation(.unreadable, settings: casual) == .unreadable, "a locked iPhone does not say removed")
check(PhoneDictation(.none, settings: casual) == .removed, "no key is removed")

// Lose no recording: a failure keeps the sound for Try again, and only text or letting go deletes it
check(dictation.phoneWait == .seconds(2), "a dictation waits 2 seconds for the iPhone at most")
dictation.receive(keyed)
for problem in [DictationProblem.offline, .limit(seconds: 60), .slow, .failed, .badKey] {
    record()
    engine.problem = problem
    _ = await thrown { try await dictation.transcribe(recording) }
    check(kept() && dictation.canRetry, "\(problem.code) keeps the sound")
}
// The refused key: Try again asks the iPhone, which has a new one by now
let asks = PhoneLink.shared.dictationAsks
PhoneLink.shared.dictationReply = .key("gsk_new", casual)
engine.problem = nil
let retried = try await dictation.transcribe(recording)
check(PhoneLink.shared.dictationAsks == asks + 1 && vault.read() == .key("gsk_new"), "after a refused key the iPhone is asked")
check(retried.text == "Hello there." && !kept() && !dictation.canRetry, "Try again sends the same sound, deleted when the text arrives")
record()
_ = try await dictation.transcribe(recording)
check(PhoneLink.shared.dictationAsks == asks + 1, "with a working key the iPhone is not asked before a dictation")
record()
engine.problem = .offline
_ = await thrown { try await dictation.transcribe(recording) }
dictation.discard()
check(!kept() && !dictation.canRetry, "Speak again and leaving the screen delete the sound")
record()
engine.problem = .heardNothing
_ = await thrown { try await dictation.transcribe(recording) }
check(!dictation.canRetry, "nothing heard offers no Try again")
engine.problem = nil

// Without a key the iPhone is asked right before the dictation
dictation.receive(.removed)
PhoneLink.shared.dictationReply = keyed
var askedBefore = PhoneLink.shared.dictationAsks
var engineWrites = engine.writes
record()
_ = try await dictation.transcribe(recording)
check(PhoneLink.shared.dictationAsks == askedBefore + 1 && engine.writes == engineWrites + 1, "a key fetched just in time is used at once")

// A silent iPhone is not waited for, and its late key is still kept
dictation.receive(.removed)
dictation.phoneWait = .milliseconds(50)
PhoneLink.shared.dictationDelay = .milliseconds(400)
askedBefore = PhoneLink.shared.dictationAsks
engineWrites = engine.writes
expect(["transcribe": .lost(.notConnectedToInternet)])
record()
let lost = await thrown { try await dictation.transcribe(recording) }
check(lost as? GateError == .offline && engine.writes == engineWrites, "a slow iPhone leaves the gate to write")
check(kept() && dictation.canRetry, "a gate error keeps the sound")
check(PhoneLink.shared.dictationAsks == askedBefore + 1, "the iPhone is asked once, not in a loop")
try await Task.sleep(for: .milliseconds(600))
check(vault.read() == .key("gsk_watch_test"), "a late key is still kept")
PhoneLink.shared.dictationDelay = .zero
dictation.discard()

// A recording that ends by itself is noticed, and stops before the engine's limit
check(RecordingEnd.of(recording: true, after: .seconds(400)) == nil, "still recording")
check(RecordingEnd.of(recording: false, after: .seconds(20)) == .cutOff, "stopped early: cut off")
check(RecordingEnd.of(recording: false, after: .seconds(295)) == .timeLimit, "stopped at the limit")
check(RecordingEnd.longest < DictationEngine.longestRecording, "the recorder stops before the engine's limit")
check(RecordingEnd.timeLimit.notice == "Stopped at the 5 minute limit." && RecordingEnd.cutOff.notice == "The recording was cut off.", "why it stopped")

// Signing out removes the key, settings, last text and sound, and no late answer brings the key back
PhoneLink.shared.dictationReply = keyed
await dictation.sync()
dictStore.save("still here")
record()
let out = Model(gate: gate, direct: nobody, store: Memory(), dictation: dictation)
PhoneLink.shared.dictationDelay = .milliseconds(200)
let lateAnswer = Task { await dictation.sync() }
try await Task.sleep(for: .milliseconds(50))
expect(["signout": .answer(200, "{}")])
await out.signOut()
await lateAnswer.value
PhoneLink.shared.dictationDelay = .zero
check(vault.read() == .none && dictation.key == .none && dictation.toneName == nil, "signing out removes the key, late answers too")
check(dictation.settings == DictationSettings() && dictStore.settings == DictationSettings(), "and the tone settings")
check(dictStore.last == nil && !kept(), "and the last text and sound")
let askedSignedOut = PhoneLink.shared.dictationAsks
await dictation.sync()
record()
expect(["transcribe": .answer(200, #"{"text":"x"}"#)])
_ = try await dictation.transcribe(recording)
dictation.receive(keyed)
check(PhoneLink.shared.dictationAsks == askedSignedOut && vault.read() == .none, "signed out: nothing is asked or received")
await dictation.signedIn()
check(vault.read() == .key("gsk_watch_test") && PhoneLink.shared.dictationAsks == askedSignedOut + 1, "after signing in the iPhone is asked once")
let restarted = Dictation(store: dictStore, engine: engine, gate: gate, recording: recording, signedOut: true)
check(vault.read() == .none && !restarted.usesEngine, "a sign-out cut short is finished at the next start")

// A finished recording survives the app ending, and the next prompt offers it
await dictation.signedIn()
dictation.receive(keyed)
dictation.discard()
let finished = folder.appending(path: "prompt.m4a")
func isThere() -> Bool { FileManager.default.fileExists(atPath: finished.path) }
func started(signedOut: Bool = false) -> Dictation {
    Dictation(store: dictStore, engine: engine, gate: gate, recording: recording, signedOut: signedOut)
}
record()
check(dictation.sound == recording, "before Done the sound is the recorder's")
dictation.keepRecording()
check(isThere() && !kept() && dictation.sound == finished, "Done moves it out of the temporary folder")
check(!dictation.offersLeftOver(), "in the same app it is not left over")
engine.problem = .offline
_ = await thrown { try await dictation.transcribe(dictation.sound) }
check(isThere() && dictation.canRetry, "a failure keeps it")
engine.problem = nil
record()
var next = started()
check(next.hasLeftOver && next.offersLeftOver() && isThere(), "a new start finds it")
check(!kept(), "but not one cut off before Done")
next.promptClosed()
check(next.offersLeftOver() && isThere(), "closing without deciding offers it again")
engine.problem = .offline
_ = await thrown { try await next.transcribe(next.sound) }
next.promptClosed()
check(next.offersLeftOver() && isThere(), "so does closing after a failure that may pass")
engine.problem = .heardNothing
_ = await thrown { try await next.transcribe(next.sound) }
next.promptClosed()
check(!next.offersLeftOver() && !isThere(), "but not after one that would only repeat")
engine.problem = nil
// Closed while it is still being written: the prompt cancels the work and says so before or after that ends.
for (name, endsFirst) in [("before", false), ("after", true)] {
    PhoneLink.shared.dictationDelay = .milliseconds(200)
    engine.problem = .badKey
    record()
    dictation.keepRecording()
    next = started()
    let closing = next
    // Groq refused the key, so the next try asks the iPhone first, and that takes a while.
    _ = await thrown { try await closing.transcribe(closing.sound) }
    engine.problem = nil
    let work = Task { try await closing.transcribe(closing.sound) }
    try await Task.sleep(for: .milliseconds(50))
    work.cancel()
    if endsFirst { _ = await work.result }
    closing.promptClosed()
    _ = await work.result
    check(closing.offersLeftOver() && isThere(), "closing while writing keeps it, \(name) the work ended")
    closing.discard()
    check(!closing.offersLeftOver() && !isThere(), "Discard still deletes it")
}
PhoneLink.shared.dictationDelay = .zero
record()
dictation.keepRecording()
next = started()
_ = try await next.transcribe(next.sound)
check(!isThere() && !next.offersLeftOver(), "text deletes it")
check(engine.sounds.last == Data("sound".utf8), "the same sound was written down")
for (name, leave) in [
    ("Discard", { $0.discard() }), ("signing out", { $0.signOut() }),
    ("an hour", { check(!$0.offersLeftOver(now: .now.addingTimeInterval(3_700)), "too old to offer") }),
] as [(String, (Dictation) -> Void)] {
    await dictation.signedIn()
    record()
    dictation.keepRecording()
    next = started()
    check(next.hasLeftOver, "there before \(name)")
    leave(next)
    check(!isThere() && !next.hasLeftOver, "\(name) deletes it")
}
record()
dictation.keepRecording()
try FileManager.default.setAttributes([.modificationDate: Date(timeIntervalSinceNow: -3_700)], ofItemAtPath: finished.path)
check(!started().hasLeftOver && !isThere(), "an old one goes at the start")
record()
dictation.keepRecording()
check(!started(signedOut: true).hasLeftOver && !isThere(), "signed out: it goes too")
dictation.receive(keyed)

// A session ending while the prompt is open clears its draft before another sign-in.
let held = Model(gate: gate, direct: nobody, store: Memory(), dictation: dictation)
dictation.receive(keyed)
PhoneLink.shared.answer = .failure(.phoneMissing)
record()
expect(["watch/home": signedOut])
let tries = PhoneLink.shared.challenges.count
await held.refresh()
check(PhoneLink.shared.challenges.count == tries + 1, "the session ended and could not be renewed")
check(held.phase == .signedOut && !kept() && vault.read() == .none, "the prompt loses its sound and key")
held.promptClosed()
check(!kept(), "closing the prompt cannot restore its sound")
// With no prompt open it signs out at once
let noPrompt = Model(gate: gate, direct: nobody, store: Memory(), dictation: dictation)
await dictation.signedIn()
dictation.receive(keyed)
await noPrompt.refresh()
check(noPrompt.phase == .signedOut && vault.read() == .none, "a session that ends with no prompt open signs out at once")
PhoneLink.shared.answer = .success("one-time-code")

// Watch polls quickly while a chat's agents are still running, even after the chat's own reply ends.
let idleWithAgents = Chat(
    id: "t2", title: "Job", state: .done,
    agents: Chat.Agents(running: 2, stoppable: 2, unreached: nil),
    problem: nil, run: nil, account: "a1", model: "m1", options: [], messages: []
)
let idleNoAgents = Chat(
    id: "meshrouter", title: "Done", state: .done,
    agents: Chat.Agents(running: 0, stoppable: 0, unreached: nil),
    problem: nil, run: nil, account: "a1", model: "m1", options: [], messages: []
)
check(idleWithAgents.needsQuickPoll, "running job agents keep quick polling active")
check(!idleNoAgents.needsQuickPoll, "finished job stops quick polling")

// Microphone permission and recording messages clear once they no longer apply.
var notices = PromptNotices()
notices.showProblem("Allow the microphone for MeshRouter in Settings, or type here.", microphoneDenied: true)
notices.becameActive(microphoneGranted: false)
check(notices.problem != nil && notices.microphoneDenied, "denied microphone message stays while permission is still denied")
notices.becameActive(microphoneGranted: true)
check(notices.problem == nil && !notices.microphoneDenied, "denied microphone message clears when permission is granted")

notices.showProblem("No internet. Try again.")
notices.becameActive(microphoneGranted: true)
check(notices.problem == "No internet. Try again.", "unrelated problem is not cleared by microphone permission")

notices.cut = RecordingEnd.cutOff.notice
notices.notice = PlainReason.cleanupSlow.notice
notices.textChanged(isEmpty: false, canRetry: false)
check(notices.problem == nil && notices.cut != nil && notices.notice != nil, "editing non-empty text clears problem but keeps recording notes")
notices.textChanged(isEmpty: true, canRetry: false)
check(notices.cut == nil && notices.notice == nil, "clearing all text without retryable sound clears stale recording notes")

// Computers that the iPhone handed over, asked without a website.
let phoneList = #"""
[{"id":"env-s","label":"Studio","address":"http://192.0.2.7:3773","key":"key-s","sessionId":"session-s","ends":"2027-01-01T00:00:00Z"},
{"id":"env-a","label":"Attic","address":"https://attic.test","key":"key-a","sessionId":"session-a","ends":"2027-01-01T00:00:00Z"}]
"""#
let savedList = PhoneComputers.Saved.list(Data(phoneList.utf8))
let handed = DirectComputer.list(in: PhoneComputers.answer(savedList)) ?? []
check(PhoneComputers.isRequest(["computers": 1]) && !PhoneComputers.isRequest(PhoneDictation.request), "the question for the computers")
check(handed.map(\.id) == ["env-s", "env-a"] && handed.first?.key == "key-s", "the iPhone's list arrives")
let handedText = String(decoding: PhoneComputers.answer(savedList)["list"] as? Data ?? Data(), as: UTF8.self)
check(!handedText.contains("session-s"), "the session stays on the iPhone")
check(DirectComputer.list(in: PhoneComputers.answer(.none)) == [], "an iPhone with no computers says so")
check(DirectComputer.list(in: PhoneComputers.answer(.unreadable)) == nil, "a locked iPhone is no answer")
check(DirectComputer.list(in: PhoneComputers.answer(.list(Data("broken".utf8)))) == nil, "nor is a broken list")
check(DirectComputer.list(in: [:]) == nil, "nor is an older iPhone app's empty answer")
check(PhoneComputers.context(savedList) as? [String: [String]] == ["computerIds": ["env-s", "env-a"]], "the context has ids only")
check(PhoneComputers.context(.unreadable) == nil, "and is not sent when they are not known")

func ownHome(_ id: String, _ label: String, chat: String) -> String {
    #"{"computers":[{"id":"\#(id)","label":"\#(label)","online":true,"projects":[{"id":"p1","title":"Site"}],"threads":[{"id":"\#(chat)","project":"p1","title":"On \#(label)","updatedAt":"2026-01-01T00:00:00Z","state":"working","account":"a1","model":"m1"}]}]}"#
}
let studioHome = Reply.answer(200, ownHome("env-s", "Studio", chat: "t1"))
let atticHome = Reply.answer(200, ownHome("env-a", "Attic", chat: "t9"))
func expectOwn(_ replies: [String: Reply]) {
    expect([:])
    FakeGate.lock.withLock {
        FakeGate.replies = Dictionary(uniqueKeysWithValues: replies.map { key, value in
            let at = key.firstIndex(of: " ")!
            return (key[..<at] + "/api/watch/" + key[key.index(after: at)...], value)
        })
    }
}
func requests(to host: String) -> [URLRequest] { FakeGate.lock.withLock { FakeGate.requests.filter { $0.url?.host() == host } } }
let studioHost = "192.0.2.7"

// No website and one computer: it lists, reads, sends and stops.
let ownVault = MemoryComputers()
let ownStore = Memory()
let noWebsite = Gate(settings: settings)
func ownModel(dictation: Dictation? = nil) -> Model {
    Model(gate: noWebsite, direct: direct(ownVault), store: ownStore, dictation: dictation)
}
var mine = ownModel()
PhoneLink.shared.computersReply = nil
expect([:])
await mine.syncComputers()
await mine.refresh()
check(mine.phase == .signedOut && sent().isEmpty, "nothing to show and nobody to ask yet")
PhoneLink.shared.computersReply = [handed[0]]
expectOwn(["\(studioHost) home": studioHome])
await mine.syncComputers()
check(mine.phase == .ready && !mine.isSignedIn, "a computer needs no sign-in")
check(ownVault.read() == [handed[0]], "the key is in the Watch's Keychain")
check(!ownStore.dictionaryRepresentation().values.contains { value in
    (value as? Data).map { String(decoding: $0, as: UTF8.self).contains("key-s") } ?? "\(value)".contains("key-s")
}, "and nowhere else")
check(mine.home.computers.map(\.name) == ["Studio"] && mine.home.computers[0].threads.map(\.title) == ["On Studio"], "its chats")
check(mine.notes.isEmpty && !mine.isWaiting, "nothing to say")
var asked1 = requests(to: studioHost)
check(asked1.count == 1 && asked1[0].value(forHTTPHeaderField: "Authorization") == "Bearer key-s", "asked with its own key")
check(asked1[0].url?.absoluteString == "http://192.0.2.7:3773/api/watch/home", "at its own address")

expectOwn(["\(studioHost) thread": .answer(200, chatJSON), "\(studioHost) accounts": .answer(200, #"{"accounts":[]}"#)])
let ownChat = try await mine.chat("t1", on: "env-s")
check(ownChat.title == "Fix it" && mine.knownChat("t1", on: "env-s") == ownChat, "reads a chat")
check(try await mine.accounts(on: "env-s").isEmpty, "reads the accounts")
expectOwn(["\(studioHost) send": .answer(200, #"{"thread":"t2"}"#), "\(studioHost) stop": .answer(200, "{}"), "\(studioHost) stop-agents": .answer(200, "{}")])
try await mine.reply("go on", id: id, in: ownChat, picks: nil, on: "env-s")
check(try await mine.start("new", id: id, project: "p1", picks: picks, on: "env-s") == "t2", "starts a chat")
try await mine.stop(ownChat, on: "env-s")
check(try await mine.stopAgents(of: ownChat, on: "env-s"), "stops the agents")
asked1 = requests(to: studioHost)
check(asked1.map { $0.url!.lastPathComponent } == ["send", "send", "stop", "stop-agents"], "sends and stops there")
check(asked1.allSatisfy { $0.httpMethod == "POST" && $0.value(forHTTPHeaderField: "Authorization") == "Bearer key-s" }, "each with the key")
check(sent()[0].body["text"] as? String == "go on" && sent()[2].body["run"] as? String == "r1", "with the usual bodies")
check(FakeGate.lock.withLock { FakeGate.requests.allSatisfy { $0.url?.host() == studioHost } }, "and nobody else is asked")

// The key goes nowhere else.
expectOwn(["\(studioHost) home": .redirect("https://elsewhere.test/api/watch/home"), "elsewhere.test home": studioHome])
await mine.refresh()
check(requests(to: "elsewhere.test").isEmpty, "a redirect is not followed")
check(mine.notes == ["Studio isn't answering."], "it counts as no answer")
check(mine.home.computers[0].threads.count == 1, "the last chats stay")

// Opened again: the last list is there at once.
mine = ownModel()
check(mine.phase == .ready && mine.home.computers.first?.threads.first?.title == "On Studio", "the saved chats show at once")

// What a computer may say.
for (reply, words) in [
    (Reply.answer(401, #"{"error":"computer_token"}"#), "Open MeshRouter on your iPhone to connect Studio again."),
    (.answer(404, "Not Found"), "Update MeshRouter on Studio first."),
    // What a version from before the Watch's calls says: its web page.
    (.answer(200, "<!doctype html>"), "Update MeshRouter on Studio first."),
    (.lost(.cannotConnectToHost), "Studio isn't answering."),
    (.answer(502, "<html>"), "Studio isn't answering."),
] {
    expectOwn(["\(studioHost) home": reply])
    await mine.refresh()
    check(mine.notes == [words], words)
}
check(mine.home.computers[0].threads.count == 1, "chats stay through all of it")
expectOwn(["\(studioHost) thread": .answer(401, #"{"error":"computer_token"}"#)])
got = await thrown { try await mine.chat("t1", on: "env-s") }
check(mine.explain(got!) == "Open MeshRouter on your iPhone to connect Studio again.", "an open chat says it too")
expectOwn(["\(studioHost) send": .lost(.timedOut)])
got = await thrown { try await mine.reply("go on", id: id, in: ownChat, picks: nil, on: "env-s") }
check(got.flatMap(mine.explain) == "That computer isn't answering.", "a lost message says so")
expectOwn(["\(studioHost) home": .lost(.notConnectedToInternet)])
await mine.refresh()
check(mine.problem == GateError.offline.message, "the Watch itself has no connection")
expectOwn(["\(studioHost) home": studioHome])
await mine.refresh()
check(mine.notes.isEmpty, "all well again")

// A refused key: the iPhone is asked for a new one, and the computer again with it.
var renewed = handed[0]
renewed.key = "key-s2"
PhoneLink.shared.computersReply = [renewed]
expectOwn(["\(studioHost) home": .first(.answer(401, #"{"error":"computer_token"}"#), then: studioHome)])
await mine.refresh()
check(mine.notes.isEmpty && ownVault.read() == [renewed], "a renewed key is taken at once")
check(requests(to: studioHost).map { $0.value(forHTTPHeaderField: "Authorization") } == ["Bearer key-s", "Bearer key-s2"], "and used")

// Removed on the computer: the iPhone passes that on and makes no new key by itself.
_ = try? await mine.chat("t1", on: "env-s")
var ended = renewed
ended.key = ""
ended.removed = true
let endedList = PhoneComputers.Saved.list(Data(#"[{"id":"env-s","label":"Studio","address":"http://192.0.2.7:3773","key":"","sessionId":"s","ends":"x","removed":true}]"#.utf8))
check(DirectComputer.list(in: PhoneComputers.answer(endedList)) == [ended], "the iPhone says that the Watch was removed")
PhoneLink.shared.computersReply = [ended]
expectOwn(["\(studioHost) home": .answer(401, #"{"error":"computer_token"}"#)])
await mine.refresh()
check(mine.notes == ["This Watch was removed from Studio. To connect it again, remove Studio on your iPhone, then add it."], "it says how to get it back")
check(mine.home.computers[0].threads.isEmpty && mine.knownChat("t1", on: "env-s") == nil, "its chats leave the Watch")
let asksWhenRemoved = PhoneLink.shared.computerAsks
expectOwn([:])
await mine.refresh()
check(requests(to: studioHost).isEmpty && PhoneLink.shared.computerAsks == asksWhenRemoved, "and nobody is asked again")
PhoneLink.shared.computersReply = [renewed]
expectOwn(["\(studioHost) home": studioHome])
await mine.syncComputers()
check(mine.notes.isEmpty && mine.home.computers[0].threads.count == 1, "added again, it is back")

// One slow computer does not hold the others, and its answer still counts.
PhoneLink.shared.computersReply = [renewed, handed[1]]
expectOwn(["\(studioHost) home": .held(200, ownHome("env-s", "Studio", chat: "meshrouter")), "attic.test home": atticHome])
mine.patience = .milliseconds(50)
let slowLook = Task { await mine.syncComputers(); await mine.refresh() }
for _ in 0..<500 where mine.home.computers.count < 2 || mine.notes.isEmpty { try await Task.sleep(for: .milliseconds(10)) }
check(mine.home.computers.map(\.name) == ["Attic", "Studio"], "both listed, by name")
check(mine.notes == ["Studio isn't answering."] && mine.home.computers[0].online, "only the slow one is slow")
check(mine.home.computers[1].threads.map(\.id) == ["t1"], "with its last chats")
FakeGate.release()
await slowLook.value
check(mine.notes.isEmpty && mine.home.computers[1].threads.map(\.id) == ["meshrouter"], "a late answer still counts")
mine.patience = .seconds(4)

// Removed on the iPhone: it goes at once, with its key, chats and choices. An answer under way is not kept.
expectOwn(["\(studioHost) thread": .answer(200, chatJSON), "attic.test thread": .answer(200, chatJSON), "\(studioHost) accounts": .answer(200, #"{"accounts":[]}"#)])
_ = try await mine.chat("t9", on: "env-a")
_ = try await mine.chat("t1", on: "env-s")
_ = try await mine.accounts(on: "env-s")
for computer in ["env-s", "env-a"] {
    mine.remember("p1", as: "project.\(computer)")
    mine.remember("a1", as: "account.\(computer)")
    mine.remember(picks, on: computer)
}
mine.remember("env-s", as: "computer")
expectOwn(["\(studioHost) home": .held(200, ownHome("env-s", "Studio", chat: "t4")), "attic.test home": atticHome])
let lateLook = Task { await mine.refresh() }
for _ in 0..<500 where requests(to: studioHost).isEmpty { try await Task.sleep(for: .milliseconds(10)) }
await mine.computersChanged(["env-a"])
check(mine.home.computers.map(\.id) == ["env-a"] && ownVault.read() == [handed[1]], "the removed one and its key are gone")
FakeGate.release()
await lateLook.value
check(mine.home.computers.map(\.id) == ["env-a"], "its late answer does not come back")
check(mine.knownChat("t1", on: "env-s") == nil && mine.knownAccounts(on: "env-s") == nil, "nor what it said")
let left = ownStore.dictionaryRepresentation()
check(!left.keys.contains { $0.contains("env-s") } && left["last.computer"] == nil, "nor what was chosen there")
check(!String(decoding: ownStore.data(forKey: "directHome") ?? Data(), as: UTF8.self).contains("env-s"), "nor its saved list")
check(mine.knownChat("t9", on: "env-a") != nil && mine.remembered("project.env-a") == "p1", "the other one keeps everything")
for id in ["t10", "t11", "t12", "t13", "t14", "t15", "t16"] {
    expectOwn(["attic.test thread": .answer(200, chatJSON)])
    _ = try await mine.chat(id, on: "env-a")
}
check(mine.knownChat("t9", on: "env-a") != nil, "a removed computer's chats leave their places to the other's")
got = await thrown { try await mine.chat("t1", on: "env-s") }
check(got != nil && requests(to: "meshrouter.example.com").isEmpty, "the example website is never asked instead")

// The ids name one that the Watch does not have: it asks for the list. No answer keeps what there is.
PhoneLink.shared.computersReply = nil
var asksBefore = PhoneLink.shared.computerAsks
await mine.computersChanged(["env-a", "env-s"])
check(PhoneLink.shared.computerAsks == asksBefore + 1 && ownVault.read() == [handed[1]], "asks, and keeps what it has")
asksBefore = PhoneLink.shared.computerAsks
await mine.computersChanged(["env-a"])
check(PhoneLink.shared.computerAsks == asksBefore, "nothing new, nothing asked")
PhoneLink.shared.computersReply = []
await mine.syncComputers()
check(mine.phase == .signedOut && ownVault.read() == [], "the last one removed leaves the first screen")

// Voice typing with no website and no key says what it always said, and sends nothing.
let voiceVault = DictationStore(folder: folder, suite: suite, vault: MemoryKeyVault())
let silent = Dictation(store: voiceVault, engine: engine, gate: noWebsite, recording: recording, signedOut: false)
PhoneLink.shared.dictationReply = nil
record()
expect([:])
got = await thrown { try await silent.transcribe(recording) }
check(got.flatMap(Dictation.words) == DictationProblem.noKey.watchMessage && sent().isEmpty, "no website and no Groq key")

// A website and a computer of one's own together.
let bothStore = Memory()
let bothVault = MemoryComputers([handed[0]])
let bothKey = MemoryKeyVault(.key("gsk_watch_test"))
let bothDictation = Dictation(
    store: DictationStore(folder: folder, suite: suite, vault: bothKey), engine: engine, gate: gate,
    recording: recording, signedOut: false)
let both = Model(gate: gate, direct: direct(bothVault), store: bothStore, dictation: bothDictation)
func expectBoth(_ website: [String: Reply], studio: Reply = .answer(200, ownHome("env-s", "Studio", chat: "t5"))) {
    expect(website)
    FakeGate.lock.withLock { FakeGate.replies["\(studioHost)/api/watch/home"] = studio }
}
PhoneLink.shared.answer = .failure(.phoneMissing)
expectBoth(["watch/home": signedOut])
await both.refresh()
check(both.phase == .ready && both.home.computers.map(\.name) == ["Studio"] && !both.isSignedIn, "signed out, one's own computer shows")
let screenBefore = both.screen
expectBoth(["watch/home": signedOut])
await both.refresh()
check(both.screen == screenBefore, "and asking the website again closes nothing")
PhoneLink.shared.answer = .success("one-time-code")
expectBoth(["app/session": .answer(200, "{}"), "watch/home": .answer(200, homeJSON)])
await both.signIn(asked: true)
await both.refresh()
check(both.home.computers.map(\.name) == ["MacBook", "Studio"], "the website's first, then one's own")
check(requests(to: studioHost).allSatisfy { $0.value(forHTTPHeaderField: "Origin") == nil }, "each asked in its own way")
check(requests(to: "meshrouter.test").allSatisfy { $0.value(forHTTPHeaderField: "Authorization") == nil }, "the website never sees the key")
FakeGate.lock.withLock { FakeGate.replies["/gate/watch/thread"] = .answer(200, chatJSON) }
_ = try await both.chat("t1", on: "mac")
check(sent().last?.path == "watch/thread" && requests(to: "meshrouter.test").count == 4, "the website's chat comes from the website")

// The same computer by both ways shows once. The way that works is the one that shows.
expectBoth(["watch/home": .answer(200, homeJSON)], studio: studioHome)
await both.refresh()
check(both.home.computers.map(\.id) == ["env-s"], "one computer, asked by the Watch itself")
check(both.known == ["mac", "env-s"], "a chat open through the website stays open")
expectBoth(["watch/home": .answer(200, homeJSON)], studio: .lost(.cannotConnectToHost))
await both.refresh()
check(both.home.computers.map(\.id) == ["mac"] && both.notes.isEmpty, "through the website while only that works")
expectBoth(["watch/home": .lost(.notConnectedToInternet)], studio: .lost(.cannotConnectToHost))
await both.refresh()
check(both.home.computers.map(\.id) == ["env-s"], "and once with neither")
expectBoth(["watch/home": .answer(200, homeJSON)])
await both.refresh()
check(both.home.computers.map(\.id) == ["mac", "env-s"], "two computers stay two")

expectBoth(["watch/home": .lost(.notConnectedToInternet)], studio: .answer(401, "{}"))
PhoneLink.shared.computersReply = nil
await both.refresh()
check(both.notes == ["No connection. Try again.", "Open MeshRouter on your iPhone to connect Studio again."], "both can have something to say")
both.remember("p1", as: "project.mac")
both.remember("p1", as: "project.env-s")
expect(["signout": .answer(200, "{}")])
await both.signOut()
check(both.home.computers.map(\.id) == ["env-s"] && both.phase == .ready, "signing out removes only the website's computers")
check(both.screen == screenBefore + 1, "and closes what was open from it")
check(both.remembered("project.mac") == nil && both.remembered("project.env-s") == "p1", "and only its choices")
check(bothVault.read() == [handed[0]] && bothKey.read() == .key("gsk_watch_test"), "one's own computers and the voice key stay")
// The next start of the app: the key and a recording not yet written down are still there.
check(bothStore.bool(forKey: "signedOut") && !Dictation.isSignedOut(bothStore, direct(bothVault)), "a restart signs dictation out of nothing")
check(Dictation.isSignedOut(bothStore, direct(MemoryComputers([]))), "with no computers a cut-off sign-out is finished")
record()
bothDictation.keepRecording()
let bothAgain = Dictation(
    store: DictationStore(folder: folder, suite: suite, vault: bothKey), engine: engine, gate: gate,
    recording: recording, signedOut: Dictation.isSignedOut(bothStore, direct(bothVault)))
check(bothAgain.usesEngine && bothAgain.hasLeftOver, "after a restart the key and the recording stay")
bothAgain.discard()
// With no key only a key helps: the website has nothing to say to someone who signed out of it.
bothDictation.receive(.removed)
PhoneLink.shared.dictationReply = nil
record()
expect(["transcribe": signedOut])
got = await thrown { try await bothDictation.transcribe(recording) }
check(got.flatMap(Dictation.words) == tab && !bothDictation.canRetry && sent().isEmpty, "signed out, with one's own computers and no key")
bothDictation.receive(keyed)
await both.computersChanged([])
check(both.phase == .signedOut && bothKey.read() == .none, "with neither left the voice key goes too")
expect([:])
got = await thrown { try await both.reply("private", id: id, in: ownChat, picks: nil, on: "env-s") }
check(got != nil && sent().isEmpty, "the website hears nothing meant for a removed computer")

print(failures == 0 ? "\(checks) checks passed" : "\(failures) of \(checks) checks failed")
exit(failures == 0 ? 0 : 1)
