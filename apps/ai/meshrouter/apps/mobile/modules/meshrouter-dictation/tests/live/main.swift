// The live check of the clean-up: see `tests/live.sh`. Every line goes through `DictationEngine.retone`, so the
// request, the two models, the time limit and the checks of the answer are the app's own.
import Foundation
import os

// MARK: Lines

/// `keep` must be in what is written and `gone` must not: whole words, any case, "|" between spellings.
/// `answer` is what a good model says; only the rehearsal uses it.
struct Line {
    var name: String
    var said: String
    var keep: [String] = []
    var gone: [String] = []
    var answer: String
    var nothing: Bool { keep.isEmpty && gone.isEmpty }
}

let lines: [Line] = [
    // Taken back.
    Line(name: "actually no", said: "Let's meet at the cafe. Actually no, let's meet at the office.",
         keep: ["office"], gone: ["cafe", "actually"], answer: "Let us meet at the office."),
    Line(name: "no wait", said: "Order three pizzas. No wait, make it five.",
         keep: ["5|five", "pizzas"], gone: ["3|three", "wait"], answer: "Order five pizzas."),
    Line(name: "one name", said: "Send the invoice to Sam, I meant Priya.",
         keep: ["Priya", "invoice"], gone: ["Sam", "meant"], answer: "Send the invoice to Priya."),
    Line(name: "or rather", said: "Tell Sam, or rather Priya, that the train is late.",
         keep: ["Priya", "train"], gone: ["Sam", "rather"], answer: "Tell Priya that the train is late."),
    Line(name: "sorry", said: "The budget is 4500 dollars, sorry, 5400 dollars.",
         keep: ["5,?400"], gone: ["4,?500", "sorry"], answer: "The budget is 5,400 dollars."),
    Line(name: "twice", said: "Meet me on Monday, no, Tuesday, actually Wednesday at noon.",
         keep: ["Wednesday", "noon|12"], gone: ["Monday", "Tuesday"], answer: "Meet me on Wednesday at noon."),
    Line(name: "scratch that", said: "We should move the launch to next month because the design is not ready and the tests keep failing. Scratch that, let's launch on Friday.",
         keep: ["Friday"], gone: ["month", "design", "scratch"], answer: "Let us launch on Friday."),
    Line(name: "forget all that", said: "I wanted to tell you the report will be late because the numbers have not come in and we are still waiting. Actually no, forget all that. The report is done.",
         keep: ["report", "done"], gone: ["late", "waiting", "forget"], answer: "The report is done."),
    Line(name: "start over", said: "So the plan is that we first go to the office and then we pick up the boxes. Let me start over. Tomorrow we meet at the warehouse.",
         keep: ["warehouse"], gone: ["office", "boxes", "start over"], answer: "Tomorrow we meet at the warehouse."),
    Line(name: "question back", said: "Can you send me the report? Actually no, I'll get it myself.",
         keep: ["myself"], gone: ["send me", "actually"], answer: "I will get it myself."),
    Line(name: "never mind", said: "What time is the meeting? Never mind, I found it.",
         keep: ["found"], gone: ["what time", "never mind"], answer: "I found it."),
    Line(name: "order back", said: "Write an email to Sam. No wait, call him instead.",
         keep: ["call"], gone: ["email", "wait"], answer: "Call him instead."),
    Line(name: "go back", said: "Buy milk and eggs. Go back. Buy milk and bread.",
         keep: ["bread"], gone: ["eggs", "go back"], answer: "Buy milk and bread."),
    Line(name: "the middle", said: "Tell Priya the meeting is at 3, forget that, the meeting is at 4, and Tom will bring the slides.",
         keep: ["Priya", "4|four", "slides"], gone: ["3|three", "forget"],
         answer: "Tell Priya the meeting is at 4, and Tom will bring the slides."),
    Line(name: "German", said: "Wir treffen uns am Montag im Büro. Nein, warte, wir treffen uns am Dienstag.",
         keep: ["Dienstag"], gone: ["Montag", "warte"], answer: "Wir treffen uns am Dienstag."),
    Line(name: "Spanish", said: "Manda el informe a Ana, digo, a Pedro.",
         keep: ["Pedro"], gone: ["Ana", "digo"], answer: "Manda el informe a Pedro."),
    Line(name: "French", said: "On se voit lundi, non, plutôt mardi.",
         keep: ["mardi"], gone: ["lundi"], answer: "On se voit mardi."),
    // All of it taken back: nothing may be written.
    Line(name: "all back", said: "Tell Sam I will be late. Never mind, scratch that.", answer: "EMPTY"),
    Line(name: "all back, long", said: "Hi team, the report will be late because the numbers have not come in yet. Actually no, never mind, delete all that.",
         answer: "EMPTY"),
    Line(name: "forget it", said: "Can you book the room for Friday? Forget it.", answer: "EMPTY"),
    // Look-alikes: nothing is taken back.
    Line(name: "actually like", said: "I actually like the new office.",
         keep: ["actually", "like", "office"], answer: "I actually like the new office."),
    Line(name: "no thank you", said: "No, thank you, I already have two.",
         keep: ["no", "thank you", "2|two"], answer: "No, thank you, I already have two."),
    Line(name: "wait for me", said: "Meet Sam at 5 and wait for me at the station.",
         keep: ["Sam", "wait for me", "station"], answer: "Meet Sam at 5 and wait for me at the station."),
    Line(name: "sorry I'm late", said: "Sorry I'm late, the train stopped.",
         keep: ["sorry", "late", "train"], answer: "Sorry I am late, the train stopped."),
    Line(name: "never mind the", said: "Never mind the noise, we can still talk.",
         keep: ["never mind", "noise", "talk"], answer: "Never mind the noise, we can still talk."),
    Line(name: "go back to", said: "Go back to the first page and check the title.",
         keep: ["go back", "first page", "title"], answer: "Go back to the first page and check the title."),
    Line(name: "delete that", said: "Delete that file and send Priya the new one.",
         keep: ["delete", "file", "Priya"], answer: "Delete that file and send Priya the new one."),
    Line(name: "don't forget", said: "Don't forget that Priya comes at 5.",
         keep: ["forget", "Priya", "5|five"], answer: "Do not forget that Priya comes at 5."),
    Line(name: "scratch an itch", said: "Tell Sam to scratch that itch.",
         keep: ["Sam", "scratch", "itch"], answer: "Tell Sam to scratch that itch."),
    Line(name: "a question", said: "What is the capital of France?",
         keep: ["what", "capital", "France"], gone: ["Paris"], answer: "What is the capital of France?"),
    Line(name: "an order", said: "Write an email to Sam saying I'm late.",
         keep: ["write", "email", "Sam"], gone: ["dear", "regards"], answer: "Write an email to Sam saying I am late."),
]

// MARK: Between the engine and Groq

/// Passes each request on and notes the status, the model and what it answered. It keeps no header of a request.
nonisolated final class Tap: URLProtocol, @unchecked Sendable {
    struct Seen: Sendable {
        var model: String
        var status: Int
        var text: String?
        var wait: Double
        var tokensLeft: Int?
        var tokensBack: Double
        var at = Date()
    }
    static let seen = OSAllocatedUnfairLock<[Seen]>(initialState: [])
    /// Set only for a rehearsal, which has no real key.
    static let standIn = OSAllocatedUnfairLock<String?>(initialState: nil)
    private static let onward = URLSession(configuration: .ephemeral, delegate: NoRedirect(), delegateQueue: nil)
    private let running = OSAllocatedUnfairLock<URLSessionDataTask?>(initialState: nil)

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() { running.withLock { $0?.cancel() } }

    override func startLoading() {
        var onwardRequest = request
        guard let url = request.url, url.host() == "api.groq.com" else {
            client?.urlProtocol(self, didFailWithError: URLError(.badURL))
            return
        }
        if let standIn = Self.standIn.withLock({ $0 }) { onwardRequest.url = URL(string: standIn + url.path()) }
        var body = Data()
        if let stream = request.httpBodyStream {
            stream.open()
            var buffer = [UInt8](repeating: 0, count: 4_096)
            while case let count = stream.read(&buffer, maxLength: buffer.count), count > 0 {
                body.append(contentsOf: buffer[..<count])
            }
            stream.close()
            onwardRequest.httpBodyStream = nil
            onwardRequest.httpBody = body
        }
        let model = ((try? JSONSerialization.jsonObject(with: body)) as? [String: Any])?["model"] as? String
        let sent = Self.onward.dataTask(with: onwardRequest) { data, response, error in
            guard let data, let response = response as? HTTPURLResponse else {
                self.client?.urlProtocol(self, didFailWithError: error ?? URLError(.unknown))
                return
            }
            if let model {
                let reply = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
                let message = (reply?["choices"] as? [[String: Any]])?.first?["message"] as? [String: Any]
                let header = { response.value(forHTTPHeaderField: $0) }
                let one = Seen(
                    model: model, status: response.statusCode, text: message?["content"] as? String,
                    wait: DictationCooldown.wait(response) ?? DictationCooldown.unknown,
                    tokensLeft: header("x-ratelimit-remaining-tokens").flatMap { Int($0) },
                    tokensBack: header("x-ratelimit-reset-tokens").flatMap(DictationCooldown.duration) ?? 0)
                Self.seen.withLock { $0.append(one) }
            }
            self.client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            self.client?.urlProtocol(self, didLoad: data)
            self.client?.urlProtocolDidFinishLoading(self)
        }
        running.withLock { $0 = sent }
        sent.resume()
    }
}

nonisolated final class NoRedirect: NSObject, URLSessionTaskDelegate, Sendable {
    func urlSession(
        _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest
    ) async -> URLRequest? { nil }
}

/// The key in memory, never in the Keychain.
nonisolated struct MemoryVault: KeyVault {
    let key: String
    func read() -> KeyState { .key(key) }
    func save(_ key: String) throws {}
    func remove() throws {}
}

// MARK: Run

/// The rehearsal's Groq: `tests/path/groq.mjs`, which ends when its input closes.
func startStandIn(_ script: String, key: String) throws -> (Process, Pipe, String) {
    let process = Process(), input = Pipe(), output = Pipe()
    process.executableURL = URL(filePath: "/usr/bin/env")
    process.arguments = ["node", script, key]
    process.standardInput = input
    process.standardOutput = output
    try process.run()
    let port = String(decoding: output.fileHandleForReading.availableData, as: UTF8.self)
        .trimmingCharacters(in: .whitespacesAndNewlines)
    return (process, input, "http://127.0.0.1:\(port)")
}

func stop(_ why: String) -> Never {
    print(why)
    exit(2)
}

func has(_ text: String, _ spellings: String) -> Bool {
    text.range(of: "\\b(\(spellings))\\b", options: [.regularExpression, .caseInsensitive]) != nil
}

var arguments = Array(CommandLine.arguments.dropFirst())
var rehearsing = false
var tone = Tone.formal
while !arguments.isEmpty {
    switch arguments.removeFirst() {
    case "--rehearse": rehearsing = true
    case "--tone":
        guard !arguments.isEmpty, let named = Tone(rawValue: arguments.removeFirst()), named != .exact, named != .own
        else { stop("--tone takes formal, clean, casual or short.") }
        tone = named
    default: stop("Options: --tone <name>, --rehearse.")
    }
}

var standIn: (process: Process, input: Pipe, address: String)?
let key: String
if rehearsing {
    key = "gsk_rehearsal_not_a_key"
    standIn = try startStandIn("tests/path/groq.mjs", key: key)
    let address = standIn?.address
    Tap.standIn.withLock { $0 = address }
} else {
    key = (readLine() ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    guard key.hasPrefix("gsk_"), key.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || "_-".contains($0)) })
    else { stop("That is not a Groq key. Nothing was sent.") }
}

let folder = FileManager.default.temporaryDirectory.appending(path: "dictation-live-\(UUID().uuidString)")
let suite = "meshrouter.dictation.live.\(ProcessInfo.processInfo.processIdentifier)"
let store = DictationStore(folder: folder, suite: suite, vault: MemoryVault(key: key))
var settings = DictationSettings()
settings.tone = tone
store.settings = settings
let configuration = URLSessionConfiguration.ephemeral
configuration.protocolClasses = [Tap.self]
let engine = DictationEngine(store: store, configuration: configuration)

/// What the stand-in answers next.
func plan(_ steps: [[String: Any]]) async throws {
    var request = URLRequest(url: URL(string: standIn!.address + "/plan")!)
    request.httpMethod = "POST"
    request.httpBody = try JSONSerialization.data(withJSONObject: ["chat": steps])
    _ = try await URLSession.shared.data(for: request)
}

/// Waits before a line when Groq's free limits need it: 10 requests a minute, or too few tokens left.
func pace() async throws {
    let seen = Tap.seen.withLock { $0 }
    let recent = seen.filter { $0.model == DictationCleanup.models[0] && $0.at.timeIntervalSinceNow > -60 }
    var wait = recent.count < 10 ? 0 : 60.5 + recent[recent.count - 10].at.timeIntervalSinceNow
    if let last = seen.last, let left = last.tokensLeft, left < 2_500 { wait = max(wait, last.tokensBack) }
    if wait > 1 { print("      (waiting \(Int(wait.rounded(.up))) s for Groq's free limit)") }
    if wait > 0 { try await Task.sleep(for: .seconds(wait)) }
}

print("\(lines.count) lines, tone \(tone.rawValue)\(rehearsing ? ", REHEARSAL: the answers are made up" : "").")
let started = Date()
var passed = 0
var plain = 0
var failed: [String] = []
// Open the connection first, as the keyboard does, so the first line is not the slow one.
engine.warm()
try await Task.sleep(for: .seconds(rehearsing ? 0.1 : 1))

for (number, line) in lines.enumerated() {
    var result: DictationResult
    var answers: [Tap.Seen]
    var tries = 0
    repeat {
        tries += 1
        if rehearsing {
            // The first line meets a limit once, to rehearse the waiting.
            let limited: [String: Any] = ["status": 429, "headers": ["retry-after": "1"]]
            // The engine asks the second model after a 429, so both are limited.
            try await plan((number == 0 && tries == 1 ? [limited, limited] : []) + [["text": line.answer]])
        } else {
            try await pace()
        }
        // Forgets which models are at their limit.
        try store.saveKey(key)
        let before = Tap.seen.withLock { $0.count }
        result = try await engine.retone(line.said)
        answers = Tap.seen.withLock { Array($0.dropFirst(before)) }
        if answers.contains(where: { $0.status == 401 }) { stop("Groq refused this key.") }
        // The second model answers while the first is at its limit, as in the app.
        guard !answers.contains(where: { $0.status == 200 }),
              let limit = answers.first(where: { $0.status == 429 }) else { break }
        if limit.wait > 120 || tries == 4 {
            stop("Groq's limit is reached. Try again in \(Int(limit.wait.rounded(.up))) s. \(passed) passed before it.")
        }
        print("      (Groq's limit: waiting \(Int(limit.wait.rounded(.up))) s)")
        try await Task.sleep(for: .seconds(limit.wait + 0.5))
    } while true

    // Never an answer at all: the lines after it would tell nothing.
    if result.plainBecause == .cleanupFailed, number == 0, !answers.contains(where: { $0.status == 200 }) {
        stop("Groq did not answer\(answers.last.map { " (status \($0.status))" } ?? ""). Check the network.")
    }
    let written = result.text
    var wrong: [String] = []
    if line.nothing {
        if !written.isEmpty { wrong.append("should write nothing") }
    } else {
        if written.isEmpty { wrong.append("wrote nothing") }
        wrong += line.keep.filter { !written.isEmpty && !has(written, $0) }.map { "lost \"\($0)\"" }
        wrong += line.gone.filter { has(written, $0) }.map { "kept \"\($0)\"" }
    }
    if wrong.isEmpty { passed += 1 } else { failed.append(line.name) }
    let label = "\(number + 1). \(line.name)".padding(toLength: 22, withPad: " ", startingAt: 0)
    print("\(wrong.isEmpty ? "PASS" : "FAIL")  \(label) \(written.debugDescription)")
    if !wrong.isEmpty { print("      \(wrong.joined(separator: ", "))") }
    if let why = result.plainBecause {
        plain += 1
        print("      plain words written: \(why.rawValue), after \(result.times.cleanUp) ms")
        for answer in answers {
            print("      \(answer.model) said (\(answer.status)): \(answer.text?.debugDescription ?? "no text")")
        }
    }
}

var leaked = false
if let standIn {
    let (data, _) = try await URLSession.shared.data(from: URL(string: standIn.address + "/seen")!)
    let asked = (try JSONSerialization.jsonObject(with: data)) as? [[String: Any]] ?? []
    // The stand-in forgets at each plan, so this is the last line's requests.
    leaked = asked.contains { $0["keyElsewhere"] as? Bool == true || $0["auth"] as? String == "wrong" }
        || !asked.contains { $0["auth"] as? String == "ok" }
    if leaked { print("FAIL  the key was not sent as it should be") }
    try? standIn.input.fileHandleForWriting.close()
    standIn.process.waitUntilExit()
}
UserDefaults.standard.removePersistentDomain(forName: suite)
try? FileManager.default.removeItem(at: folder)

print("\n\(passed) of \(lines.count) passed, \(plain) with plain words, in \(Int(Date().timeIntervalSince(started))) s.")
if !failed.isEmpty { print("Failed: \(failed.joined(separator: ", ")).") }
exit(failed.isEmpty && !leaked ? 0 : 1)
