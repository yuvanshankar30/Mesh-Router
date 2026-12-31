import AVFoundation
import Foundation

// The whole way from the microphone's file to the text in the field, over real connections to a stand-in for Groq.

let groq = try StandIn(script: CommandLine.arguments[1], key: testKey)
try FileManager.default.createDirectory(at: testRoot, withIntermediateDirectories: true)
let voice = try spoken("Um, send the report to Sam at half past nine tonight, and don't forget the pictures.", in: testRoot)
check(voice.count > 3 * 16_000, "this Mac speaks: \(Double(voice.count) / 16_000) s")

let words = "Um, send the report to Sam tonight, and don't forget the pictures."
let plain = "Send the report to Sam tonight, and don't forget the pictures."
let cleaned = "Send the report to Sam tonight, and do not forget the pictures."
let hears: [String: Any] = ["text": words]
let cleans: [String: Any] = ["text": cleaned]

func steps(_ change: [String: Any], _ base: [String: Any]) -> [String: Any] { base.merging(change) { $1 } }

/// The key saved, the connection opened, then one dictation.
func normal() async {
    await groq.plan(["speech": [hears], "chat": [cleans]])
    let phone = Phone(voice, key: .none)
    phone.model.handle(.dictate)
    check(phone.model.state.message == .problem(.noKey), "says that a key is missing")
    check(try! await phone.engine.saveKey("gsk_wrong") == .refused, "a wrong key is refused")
    check(try! await phone.engine.saveKey("xai-\(testKey)") == .notGroq, "a Grok key is not sent")
    check(phone.store.keyState == .none, "neither is saved")
    check(try! await phone.engine.saveKey(testKey) == .works, "the right key works")
    phone.model.appear()
    await phone.dictate()
    check(phone.field.text == cleaned && phone.field.inserts == 1, "text, once: \(phone.field.text)")
    check(phone.store.kept == nil && phone.store.last == nil, "nothing left behind")
    let asked = await groq.asked()
    check(asked.map(\.kind) == ["models", "models", "speech", "chat"], "asked: \(asked.map(\.kind))")
    check(asked[2].model == "whisper-large-v3" && asked[2].language == nil, "the accurate model, any language")
    check(asked[3].user == DictationCleanup.wrapped(plain), "only the words: \(asked[3].user)")

    // Groq got the speech itself.
    let sent = testRoot.appending(path: "sent.m4a")
    try! await groq.sound().write(to: sent)
    let file = try! AVAudioFile(forReading: sent)
    let seconds = Double(file.length) / file.fileFormat.sampleRate
    check(abs(seconds - Double(voice.count) / 16_000) < 0.2, "the whole recording arrived: \(seconds) s")
    check(try! !DictationAudio.measure(sent).silent, "and it has sound")
}

func settings() async {
    for tone in Tone.allCases {
        await groq.plan(["speech": [hears], "chat": [cleans]])
        let phone = Phone(voice, tone: tone)
        var settings = phone.store.settings
        settings.ownInstructions = "Sound like a pirate."
        settings.language = "en"
        settings.words = ["Sam", "half passed = half past"]
        phone.store.settings = settings
        await phone.dictate()
        let asked = await groq.asked()
        check(phone.field.text == (tone == .exact ? words : cleaned) && phone.field.inserts == 1, "\(tone): \(phone.field.text)")
        check(asked.map(\.kind) == (tone == .exact ? ["speech"] : ["speech", "chat"]), "\(tone) asks \(asked.map(\.kind))")
        check(asked[0].language == "en" && asked[0].prompt == "Sam, half past", "\(tone): language and words go along")
        guard tone != .exact else { continue }
        check(asked[1].system.hasPrefix(DictationCleanup.rules), "\(tone): the rules come first")
        check(asked[1].system.contains(DictationCleanup.style(settings)), "\(tone): then its style")
    }
    // The Watch's copy, over the message the iPhone sends it, and its recorder's m4a.
    let phone = Phone(voice, tone: .casual)
    guard case .key(let key, let settings)? = PhoneDictation(
        message: PhoneDictation.key(testKey, phone.store.settings).message)
    else { return check(false, "the Watch understands the iPhone") }
    let watch = makeStore(.key(key))
    watch.settings = settings
    let m4a = testRoot.appending(path: "prompt.m4a")
    try! DictationAudio.encode(record(watch, voice), to: m4a, gain: 1)
    watch.discardKept()
    await groq.plan(["speech": [hears], "chat": [cleans]])
    let result = try? await DictationEngine(store: watch).write(m4a)
    check(result?.text == cleaned && watch.last?.text == cleaned, "an m4a, as the app and the Watch record")
    check(await groq.asked().last?.system.contains("Casual") == true, "in the iPhone's tone")
}

/// Speech works and clean-up doesn't: the plain words arrive, with the reason.
func badCleanUp() async {
    for (name, steps, why, most) in [
        ("401", [["status": 401]], PlainReason.cleanupFailed, 1),
        ("429", [["status": 429, "headers": ["retry-after": "7"]]], .cleanupLimit, 2),
        ("500", [["status": 500]], .cleanupFailed, 2),
        ("slow", [["delay": 5_000]], .cleanupSlow, 1),
        ("one byte at a time", [["text": cleaned, "fault": "drip"]], .cleanupSlow, 1),
        ("cut off", [["text": cleaned, "fault": "cut"]], .cleanupFailed, 1),
        ("cut off, no length", [["text": cleaned, "fault": "cutChunked"]], .cleanupFailed, 2),
        ("dropped", [["fault": "drop"]], .cleanupFailed, 1),
        ("stopped at its limit", [["text": "Send the report", "finish": "length"]], .cleanupFailed, 2),
        ("a page, not JSON", [["raw": "<html>busy</html>"]], .cleanupFailed, 2),
        ("talk", [["text": "Sure! Here is the text: \(cleaned)"]], .cleanupFailed, 2),
        ("obeys", [["text": "Dear Sam, please find the report attached. Best regards"]], .cleanupFailed, 2),
        ("empty", [["text": ""]], .cleanupFailed, 2),
    ] as [(String, [[String: Any]], PlainReason, Int)] {
        await groq.plan(["speech": [hears], "chat": steps])
        let phone = Phone(voice)
        let ms = await phone.dictate()
        check(phone.field.text == plain && phone.field.inserts == 1, "\(name): plain words, once: \(phone.field.text)")
        check(phone.model.state.message == .plainWords(why), "\(name): says why: \(String(describing: phone.model.state.message))")
        check(ms < 3_000, "\(name): in time: \(ms)")
        let tries = await groq.asked().filter { $0.kind == "chat" }.count
        check(tries == most, "\(name): \(tries) tries")
        check(phone.store.kept == nil, "\(name): nothing to retry")
    }
    // All of it taken back: nothing is typed, and nothing went wrong.
    await groq.plan(["speech": [["text": "Send the report to Sam tonight. Never mind, scratch that."]], "chat": [["text": "EMPTY"]]])
    let nothing = Phone(voice)
    await nothing.dictate()
    check(nothing.field.text.isEmpty && nothing.store.last == nil && nothing.store.kept == nil, "nothing typed or left: \(nothing.field.text)")
    check(nothing.model.state.message != .plainWords(.cleanupFailed), "no complaint: \(String(describing: nothing.model.state.message))")
    await groq.plan(["speech": [hears], "chat": [["status": 500], cleans]])
    let phone = Phone(voice)
    await phone.dictate()
    check(phone.field.text == cleaned, "the second model cleans up")
}

/// No words at first: the recording stays, the person is told, and Retry brings the text once.
func badSpeech() async {
    for (name, steps, problem, most) in [
        ("401", [["status": 401]], DictationProblem.badKey, 1),
        ("429", [["status": 429, "headers": ["retry-after": "7"]]], .limit(seconds: 7), 2),
        ("500", [["status": 500]], .failed, 2),
        ("no answer", [["fault": "hang"]], .slow, 2),
        ("one byte at a time", [["text": words, "fault": "drip"]], .slow, 2),
        ("dropped", [["fault": "drop"]], .lost, 2),
        ("cut off", [["text": words, "fault": "cut"]], .lost, 2),
        ("cut off, no length", [["text": words, "fault": "cutChunked"]], .failed, 2),
    ] as [(String, [[String: Any]], DictationProblem, Int)] {
        await groq.plan(["speech": steps, "chat": [cleans]])
        let phone = Phone(voice, limitScale: 0.2)
        await phone.dictate()
        check(phone.model.state.message == .problem(problem), "\(name): \(String(describing: phone.model.state.message))")
        check(phone.field.inserts == 0 && phone.store.kept != nil, "\(name): no text, recording kept")
        let tries = await groq.asked().count
        check(tries == most, "\(name): \(tries) tries")

        await groq.plan(["speech": [hears], "chat": [cleans]])
        _ = await phone.until { phone.model.handle(.retry(evenIfQuiet: false)) }
        check(phone.field.text == cleaned && phone.field.inserts == 1, "\(name): Retry works: \(phone.field.text)")
    }
    // One bad answer is not seen by the person.
    for first in [["fault": "drop"], ["fault": "cut"], ["fault": "cutChunked"], ["status": 500], ["status": 429]] as [[String: Any]] {
        await groq.plan(["speech": [first, hears], "chat": [cleans]])
        let phone = Phone(voice)
        await phone.dictate()
        check(phone.field.text == cleaned && phone.field.inserts == 1, "after \(first): \(phone.field.text)")
    }
    // Groq moved the page, perhaps to somewhere else: the key doesn't follow.
    await groq.plan(["speech": [["status": 307, "headers": ["location": standInAddress + "/elsewhere/transcriptions"]]]])
    let phone = Phone(voice)
    await phone.dictate()
    check(await groq.asked().count == 2 && phone.field.inserts == 0, "a redirect is not followed")
}

func refusedSound() async {
    for (name, samples, message) in [
        ("silence", [Int16](repeating: 0, count: 48_000), KeyboardMessage.problem(.heardNothing)),
        ("a slip", Array(voice.prefix(3_000)), nil),
        ("over 5 minutes", samples(seconds: 306, level: 3_000), .problem(.tooLong)),
    ] as [(String, [Int16], KeyboardMessage?)] {
        await groq.plan([:])
        let phone = Phone(samples)
        await phone.dictate()
        check(phone.model.state.message == message, "\(name): \(String(describing: phone.model.state.message))")
        check(await groq.asked().isEmpty && phone.field.inserts == 0, "\(name): nothing sent or typed")
    }
}

/// Milliseconds from Done to the text, and the part that isn't Groq's.
func times() async {
    /// The one warming request is answered, and the answer is back here.
    func opened() async {
        while await groq.all().first?.ms == nil { try? await Task.sleep(for: .milliseconds(5)) }
        try? await Task.sleep(for: .milliseconds(50))
    }
    func median(_ times: [Double]) -> Double { times.sorted()[times.count / 2] }
    let long = Array(repeatElement(voice, count: 1 + 300 * 16_000 / voice.count).joined().prefix(300 * 16_000))
    print("Done to text, ms (median of 5)       all   Groq   app")
    for (name, samples, tone, plan) in [
        ("5 s, no delay", voice, Tone.formal, [:]),
        ("5 s, exact words, no delay", voice, .exact, [:]),
        ("30 s, no delay", Array(long.prefix(30 * 16_000)), .formal, [:]),
        ("5 min, no delay", long, .formal, [:]),
        ("5 s, usual delays", voice, .formal, ["connect": 120, "uplink": 5_000, "speech": 400, "chat": 300]),
        ("30 s, usual delays", Array(long.prefix(30 * 16_000)), .formal,
         ["connect": 120, "uplink": 5_000, "speech": 550, "chat": 400]),
    ] as [(String, [Int16], Tone, [String: Double])] {
        await groq.plan([:])
        let phone = Phone(samples, tone: tone)
        await opened()
        var all: [Double] = [], own: [Double] = []
        for _ in 0..<5 {
            await groq.plan([
                "connect": plan["connect"] ?? 0, "uplink": plan["uplink"] ?? 0,
                "speech": [steps(["delay": plan["speech"] ?? 0], hears)],
                "chat": [steps(["delay": plan["chat"] ?? 0], cleans)],
            ])
            phone.model.handle(.dictate)
            // Speaking takes longer than opening the connection, which Dictate began.
            await opened()
            let ms = await phone.until { phone.model.handle(.done) }
            let asked = await groq.asked()
            check(phone.field.inserts == all.count + 1, "\(name): once each")
            check(!asked.contains(where: \.newConnection), "\(name): on a connection opened before Done")
            all.append(ms)
            own.append(ms - asked.compactMap(\.ms).reduce(0, +))
        }
        let row = [median(all), median(all) - median(own), median(own)].map { String(format: "%6.0f", $0) }
        print(name.padding(toLength: 34, withPad: " ", startingAt: 0), row.joined(separator: " "))
    }
}

/// The key is in no setting or file. `test.sh` looks through the log.
func secrets() async {
    var files = 0
    for name in try! FileManager.default.subpathsOfDirectory(atPath: testRoot.path) {
        guard let data = try? Data(contentsOf: testRoot.appending(path: name)) else { continue }
        files += 1
        check(data.range(of: Data(testKey.utf8)) == nil, "no key in \(name)")
    }
    check(files > 0, "files looked at")
    for suite in testSuites {
        let saved = UserDefaults.standard.persistentDomain(forName: suite)?.values.compactMap { $0 as? Data } ?? []
        check(!saved.isEmpty && !saved.contains { $0.range(of: Data(testKey.utf8)) != nil }, "no key in the settings")
    }
}

/// After every plan.
func keyStayedInItsHeader() async {
    check(await groq.all().allSatisfy { !$0.keyElsewhere }, "no key outside its header")
}

let parts: [() async -> Void] = [normal, settings, badCleanUp, badSpeech, refusedSound, times, secrets]
for part in parts {
    await part()
    await keyStayedInItsHeader()
}
groq.stop()
for suite in testSuites { UserDefaults.standard.removePersistentDomain(forName: suite) }
try? FileManager.default.removeItem(at: testRoot)
print("\(checks) checks, \(failures) failed")
exit(failures == 0 ? 0 : 1)
