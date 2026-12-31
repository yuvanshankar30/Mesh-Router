import Foundation
import notify
import os

/// The speech model without one.
nonisolated final class FakeModel: PhoneModel {
    struct State: Sendable {
        var words = "um can we move the meeting to noon"
        var log: [String] = []
        var holdsLoad = false
        var holdsHear = false
        var failure: DictationProblem?
    }
    let state = OSAllocatedUnfairLock(initialState: State())
    var log: [String] { state.withLock { $0.log } }
    func set(_ change: @Sendable (inout State) -> Void) { state.withLock { change(&$0) } }

    func load(from folder: URL) async throws {
        set { $0.log.append("load") }
        while state.withLock({ $0.holdsLoad }) { try? await Task.sleep(for: .milliseconds(1)) }
    }
    func hear(_ sound: URL, language: String?) async throws -> String {
        set { $0.log.append("hear \(language ?? "any")") }
        while state.withLock({ $0.holdsHear }) { try? await Task.sleep(for: .milliseconds(1)) }
        if let failure = state.withLock({ $0.failure }) { throw failure }
        return state.withLock { $0.words }
    }
    func unload() { set { $0.log.append("unload") } }
}

nonisolated func addModel(_ store: DictationStore) {
    try! FileManager.default.createDirectory(at: store.phoneModelFolder, withIntermediateDirectories: true)
    try! Data().write(to: store.phoneModelFolder.appending(path: DictationNames.phoneModelMark))
}

nonisolated func makePhone(
    _ key: KeyState = .key(testKey), tone: Tone = .formal, downloaded: Bool = true, keyboard: Bool = true
) -> (DictationStore, DictationEngine, FakeModel) {
    let store = makeStore(key, tone: tone)
    var settings = store.settings
    settings.speech = .phone
    store.settings = settings
    if downloaded { addModel(store) }
    let engine = makeEngine(store)
    let model = FakeModel()
    engine.phone = PhoneSpeech(store: store, model: model, isKeyboard: keyboard)
    return (store, engine, model)
}

func phoneSpeech() async {
    // The choice: old, missing or unknown settings mean Groq.
    for old in ["{}", #"{"tone":"clean"}"#, #"{"speech":"cloud"}"#] {
        let settings = try? JSONDecoder().decode(DictationSettings.self, from: Data(old.utf8))
        check(settings?.speech == .groq, "Groq stays the default: \(old)")
    }

    // The words go to Groq for the tone, never the sound.
    do {
        let (store, engine, model) = makePhone()
        Groq.answers { $0.isChat ? chat("Can we move the meeting to noon?") : .reply(500, "") }
        let sound = record(store)
        let result = try? await engine.write(sound)
        check(result?.text == "Can we move the meeting to noon?" && result?.heard == "can we move the meeting to noon", "heard here, tone by Groq: \(String(describing: result))")
        check(result?.plainBecause == nil, "no warning")
        check(Groq.sent.count == 1 && Groq.sent.allSatisfy(\.isChat), "one request, for the tone")
        check(model.log == ["load", "hear any"], "\(model.log)")
        check(store.kept == nil && store.last?.text == "Can we move the meeting to noon?", "saved, recording gone")
    }

    // Nothing at all leaves the phone.
    for (key, tone) in [(KeyState.key(testKey), Tone.exact), (.none, .formal), (.none, .exact)] {
        let (store, engine, _) = makePhone(key, tone: tone)
        Groq.answers { _ in .reply(200, "{}") }
        let sound = record(store)
        engine.warm()
        let result = try? await engine.write(sound)
        check(result?.text == (tone == .exact ? "um can we move the meeting to noon" : "can we move the meeting to noon"), "\(tone): \(String(describing: result))")
        check(result?.plainBecause == nil, "nothing to explain")
        check(Groq.sent.isEmpty, "\(key) \(tone): nothing sent")
    }

    // Words still come when the tone can't.
    for (answer, reason) in [
        (Answer.fail(.notConnectedToInternet), PlainReason.cleanupOffline), (.reply(401, ""), .cleanupFailed),
        (.reply(429, ""), .cleanupLimit), (.never, .cleanupSlow),
    ] {
        let (store, engine, _) = makePhone()
        Groq.answers { _ in answer }
        let sound = record(store)
        let result = try? await engine.write(sound)
        check(result?.text == "can we move the meeting to noon" && result?.plainBecause == reason, "\(reason): \(String(describing: result))")
        check(Groq.sent.allSatisfy(\.isChat), "no speech request")
    }
    do {
        let (store, engine, _) = makePhone(.unreadable)
        Groq.answers { _ in .reply(200, "{}") }
        let sound = record(store)
        let result = try? await engine.write(sound)
        check(result?.plainBecause == .cleanupFailed && Groq.sent.isEmpty, "a locked key still gives the words")
    }

    // The connection to Groq is kept open only while a tone needs it, however the settings changed.
    for (name, leave) in [
        ("Exact words", { store, _ in store.settings.tone = .exact }),
        ("no key", { store, _ in try? store.removeKey() }),
        ("Exact words and warm", { store, engine in
            store.settings.tone = .exact
            engine.warm()
        }),
    ] as [(String, (DictationStore, DictationEngine) -> Void)] {
        let store = makePhone().0
        let engine = makeEngine(store, limitScale: 0.003)
        Groq.answers { _ in .reply(401, "") }
        engine.warm()
        leave(store, engine)
        try? await Task.sleep(for: .milliseconds(900))
        check(Groq.sent.count == 1, "\(name): not used again: \(Groq.sent.count)")
    }

    // A finished download turns it on only when the keyboard is known to have the memory.
    do {
        let store = makePhone().0
        check(!PhoneSpeech.mayStartByItself(store), "not before the keyboard has measured")
        store.noteKeyboardRoom(130 * 1_048_576)
        check(!PhoneSpeech.mayStartByItself(store), "not with too little")
        store.noteKeyboardRoom(131 * 1_048_576)
        check(PhoneSpeech.mayStartByItself(store), "by itself when it fits")
        store.settings.language = "ja"
        check(!PhoneSpeech.mayStartByItself(store), "not for a language it doesn't know")
    }

    // A recording goes by the language it began with, whatever is chosen meanwhile.
    do {
        let (store, engine, _) = makePhone()
        store.settings.language = "ja"
        check(engine.phone?.obstacle == .languageNotOnPhone, "Japanese is not on the iPhone")
        let sound = record(store)
        check((try? await engine.phone?.hear(sound, language: "de")) != nil, "but the German recording is heard")
        store.settings.language = "de"
        check(await problem { try await engine.phone?.hear(sound, language: "ja") } as? DictationProblem == .languageNotOnPhone, "a Japanese one is not")
    }

    // After the words are there, all is as with Groq: saved commands, the answer check, the second model, limits, history.
    do {
        let (store, engine, model) = makePhone()
        var settings = store.settings
        settings.words = ["my sign off = Best regards, Sam"]
        settings.keepsHistory = true
        store.settings = settings
        model.set { $0.words = "My sign off." }
        Groq.answers { _ in .reply(500, "") }
        let command = record(store)
        let typed = try? await engine.write(command)
        check(typed?.text == "Best regards, Sam" && typed?.plainBecause == nil, "a saved command: \(String(describing: typed))")
        check(Groq.sent.isEmpty, "and nothing sent for it")

        model.set { $0.words = "can we move the meeting to noon" }
        let (first, second) = (DictationCleanup.models[0], DictationCleanup.models[1])
        Groq.answers { $0.model == first ? .reply(429, "", ["retry-after": "60"]) : chat("Can we move the meeting to noon?") }
        let limited = record(store)
        check((try? await engine.write(limited))?.text == "Can we move the meeting to noon?", "the second model")
        check(Groq.sent.map(\.model) == [first, second] && store.isCoolingDown(first), "asked after the first: \(Groq.sent.map(\.model))")
        check(store.history.first?.heard == "can we move the meeting to noon", "original words in the history")
        check(Groq.sent.allSatisfy { !$0.text.contains("English") }, "a guessed language is not told")
        Groq.answers { _ in chat("Can we move the meeting to noon?") }
        let next = record(store)
        _ = try? await engine.write(next)
        check(Groq.sent.map(\.model) == [second], "the limit is remembered")

        Groq.answers { _ in chat("Sure, here is a poem about the sea and the sky.") }
        let answered = record(store)
        let result = try? await engine.write(answered)
        check(result?.text == "can we move the meeting to noon" && result?.plainBecause == .cleanupFailed, "an answer is no clean-up: \(String(describing: result))")
        check(Groq.sent.allSatisfy(\.isChat), "no speech request")
    }

    // Never Groq in its place.
    func refuses(_ expected: DictationProblem, _ made: (DictationStore, DictationEngine, FakeModel)) async {
        Groq.answers { $0.isChat ? chat("x") : speech("x") }
        let sound = record(made.0)
        check(await problem { try await made.1.write(sound) } as? DictationProblem == expected, "\(expected)")
        check(Groq.sent.isEmpty && !made.2.log.contains { $0.hasPrefix("hear") }, "\(expected): nothing sent or heard")
        check(made.0.kept != nil, "\(expected): recording kept")
    }
    await refuses(.modelMissing, makePhone(downloaded: false))
    do {
        let made = makePhone()
        made.1.phone = nil
        await refuses(.modelMissing, made)
    }
    do {
        let made = makePhone()
        var settings = made.0.settings
        settings.language = "ja"
        made.0.settings = settings
        await refuses(.languageNotOnPhone, made)
    }
    do {
        let made = makePhone()
        made.0.noteKeyboardRoom(130 * 1_048_576)
        await refuses(.keyboardTooSmall, made)
        made.0.noteKeyboardRoom(131 * 1_048_576)
        check(made.1.phone?.obstacle == nil, "131 MB is enough")
        made.0.noteKeyboardRoom(130 * 1_048_576)
        let app = PhoneSpeech(store: made.0, model: FakeModel(), isKeyboard: false)
        check(app.obstacle == nil, "the app has its own room")
    }

    // Silence, slips and cancelling, as with Groq.
    do {
        let (store, engine, model) = makePhone()
        Groq.answers { _ in chat("Can we move the meeting to noon?") }
        let quiet = record(store, samples(seconds: 1, level: 0))
        check(await problem { try await engine.write(quiet) } as? DictationProblem == .heardNothing, "silence asks first")
        check(model.log.isEmpty, "and is not heard")
        check((try? await engine.write(quiet, evenIfQuiet: true))?.text == "Can we move the meeting to noon?", "Send anyway")
        model.set { $0.words = "  " }
        let empty = record(store)
        check(await problem { try await engine.write(empty) } as? DictationProblem == .heardNothing, "no words")
        model.set { $0.words = "one"; $0.holdsHear = true }
        let slow = record(store)
        let work = Task { try await engine.write(slow) }
        try? await Task.sleep(for: .milliseconds(100))
        work.cancel()
        model.set { $0.holdsHear = false }
        check(await problem { try await work.value } is CancellationError, "cancelled")
        check(store.last?.text != "one", "and nothing saved")
    }

    // One load, however often it is asked for, and memory given back only when idle.
    do {
        let (store, engine, model) = makePhone()
        model.set { $0.holdsLoad = true }
        engine.warm()
        engine.warm()
        let sound = record(store)
        Groq.answers { _ in chat("Can we move the meeting to noon?") }
        let work = Task { try await engine.write(sound) }
        try? await Task.sleep(for: .milliseconds(100))
        check(engine.phone?.isReady == false, "not ready while loading")
        engine.phone?.drop()
        model.set { $0.holdsLoad = false }
        check((try? await work.value)?.text == "Can we move the meeting to noon?", "waited for the model")
        check(model.log == ["load", "hear any"], "loaded once: \(model.log)")
        check(engine.phone?.isReady == true, "ready")
        engine.phone?.drop()
        check(model.log.last == "unload" && engine.phone?.isReady == false, "dropped")
        let next = record(store)
        check((try? await engine.write(next))?.text == "Can we move the meeting to noon?", "and loaded again when needed")
    }

    // iOS ending the process twice in a row, whether while loading or hearing.
    for hearing in [false, true] {
        let store = makePhone().0
        for time in 1...2 {
            let model = FakeModel()
            let process = PhoneSpeech(store: store, model: model, isKeyboard: true)
            check(process.obstacle == nil, "time \(time) is allowed")
            process.prepare()
            if hearing {
                // Loading ends well each time and must not hide it.
                while !process.isReady { try? await Task.sleep(for: .milliseconds(1)) }
                try? await Task.sleep(for: .milliseconds(20))
                model.set { $0.holdsHear = true }
                let sound = record(store)
                Task { _ = try? await process.hear(sound, language: nil) }
            } else {
                model.set { $0.holdsLoad = true }
            }
            // The process ends here: this one simply never finishes, and the next one starts from the files.
            try? await Task.sleep(for: .milliseconds(100))
        }
        let third = FakeModel()
        let process = PhoneSpeech(store: store, model: third, isKeyboard: true)
        check(process.obstacle == .modelStopped, "hearing \(hearing): not a third time")
        // Leaving the field and coming back is not asking for it.
        for time in 1...2 {
            process.prepare()
            try? await Task.sleep(for: .milliseconds(20))
            check(third.log.isEmpty, "nor loaded, opening \(time)")
            process.closed()
            check(process.obstacle == .modelStopped, "hearing \(hearing): still stopped after closing \(time)")
        }
        check(PhoneSpeech(store: store, model: third, isKeyboard: false).obstacle == nil, "the app may, a person asks there")
        process.tryAgain()
        check(process.obstacle == nil, "until the person says so")
    }

    // Closed on purpose while loading is no fault.
    do {
        let (store, engine, model) = makePhone()
        model.set { $0.holdsLoad = true }
        engine.phone?.prepare()
        try? await Task.sleep(for: .milliseconds(50))
        check(store.unfinished(.loading) == 1, "noted")
        engine.phone?.closed()
        check(store.unfinished(.loading) == 0, "forgotten when closed")
        engine.phone?.prepare()
        check(store.unfinished(.loading) == 1, "noted again when it opens")
        model.set { $0.holdsLoad = false }
        try? await Task.sleep(for: .milliseconds(50))
        check(store.unfinished(.loading) == 0, "and gone once done")
    }

    // Back, but only to type: `open` loads nothing, and what still runs from before the closing counts again.
    do {
        let (store, engine, model) = makePhone(.none)
        engine.open()
        await pause(50)
        check(model.log.isEmpty, "opening loads nothing: \(model.log)")
        model.set { $0.holdsHear = true }
        let sound = record(store)
        let work = Task { try await engine.write(sound) }
        await until { model.log.last == "hear any" }
        engine.phone?.closed()
        check(store.unfinished(.hearing) == 0, "forgotten when closed")
        engine.open()
        check(store.unfinished(.hearing) == 1, "noted again when the keyboard is back")
        model.set { $0.holdsHear = false }
        _ = try? await work.value
        check(store.unfinished(.hearing) == 0 && engine.phone?.isReady == true, "and the model stays for that keyboard")
    }

    // Closing takes back only its own note, not that of a process iOS ended before.
    do {
        let (store, engine, model) = makePhone()
        store.begin(.loading)
        store.begin(.hearing)
        model.set { $0.holdsLoad = true }
        engine.phone?.prepare()
        try? await Task.sleep(for: .milliseconds(50))
        check(store.unfinished(.loading) == 2, "the second try")
        engine.phone?.closed()
        engine.phone?.closed()
        check(store.unfinished(.loading) == 1 && store.unfinished(.hearing) == 1, "the first stop is remembered")
        model.set { $0.holdsLoad = false }
        try? await Task.sleep(for: .milliseconds(50))
        check(store.unfinished(.loading) == 0, "until it loads well")
    }

    // Cancelling does not wait for the first load, which can take a minute. The load goes on for the next one.
    do {
        let (store, engine, model) = makePhone()
        model.set { $0.holdsLoad = true }
        Groq.answers { _ in chat("Can we move the meeting to noon?") }
        let sound = record(store)
        let work = Task { try await engine.write(sound) }
        try? await Task.sleep(for: .milliseconds(100))
        let ended = OSAllocatedUnfairLock(initialState: false)
        let watcher = Task {
            let cancelled = await problem { try await work.value } is CancellationError
            ended.withLock { $0 = true }
            return cancelled
        }
        work.cancel()
        try? await Task.sleep(for: .milliseconds(200))
        check(ended.withLock { $0 }, "cancelled while still loading")
        model.set { $0.holdsLoad = false }
        check(await watcher.value, "as cancelled")
        let next = record(store)
        check((try? await engine.write(next))?.text == "Can we move the meeting to noon?", "the next one works")
        check(model.log == ["load", "hear any"], "with the same load: \(model.log)")
    }

    // The model's copy of the sound goes with the recording, also when iOS ended the process that made it.
    do {
        let store = makePhone().0
        _ = record(store)
        let copy = store.folder.appending(path: "hear-left.wav")
        try? Data([1]).write(to: copy)
        store.discardKept()
        check(!FileManager.default.fileExists(atPath: copy.path), "Discard deletes the copy too")
    }

    check(PhoneSpeech.knows(nil) && PhoneSpeech.knows("de") && !PhoneSpeech.knows("ja"), "languages it knows")

    await compiledCopies()
    await idleModel()
    oldModels()

    // The Watch has no model.
    do {
        var settings = DictationSettings()
        settings.speech = .phone
        settings.tone = .casual
        let sent = PhoneDictation(message: PhoneDictation.key(testKey, settings).message)
        settings.speech = .groq
        check(sent == .key(testKey, settings), "the Watch's copy says Groq")
    }
}

/// Waits for work that goes on off this thread, for two seconds at most.
nonisolated(nonsending) func until(_ done: () -> Bool) async {
    for _ in 0..<400 where !done() { try? await Task.sleep(for: .milliseconds(5)) }
}

nonisolated func pause(_ milliseconds: Int) async { try? await Task.sleep(for: .milliseconds(milliseconds)) }

nonisolated func exists(_ url: URL) -> Bool { FileManager.default.fileExists(atPath: url.path) }

/// The two places where iOS keeps what it compiled, inside a caches folder of the test's own.
nonisolated func copyFolders(_ caches: URL) -> [URL] {
    let name = "com.apple.e5rt.e5bundlecache"
    return [caches.appending(path: name), caches.appending(path: ProcessInfo.processInfo.processName).appending(path: name)]
}

nonisolated func addCopies(_ caches: URL) {
    for folder in copyFolders(caches) {
        try! FileManager.default.createDirectory(at: folder.appending(path: "build"), withIntermediateDirectories: true)
        try! Data(repeating: 1, count: 1_500_000).write(to: folder.appending(path: "build/model.bin"))
    }
}

nonisolated func hasCopies(_ caches: URL) -> Bool { copyFolders(caches).allSatisfy(exists) }
nonisolated func hasNoCopies(_ caches: URL) -> Bool { !copyFolders(caches).contains(where: exists) }

func compiledCopies() async {
    func tempCaches() -> URL { testRoot.appending(path: "caches-\(UUID().uuidString)") }

    // Deleted before the first load after an install or an iOS update, and kept until the next one.
    do {
        let store = makePhone().0
        let caches = tempCaches()
        let (first, second) = (UUID().uuidString, UUID().uuidString)
        addCopies(caches)
        for (install, stays) in [(first, false), (first, true), (second, false)] {
            let model = FakeModel()
            model.set { $0.holdsLoad = true }
            let phone = PhoneSpeech(store: store, model: model, isKeyboard: false, caches: caches, install: install)
            check(hasCopies(caches), "nothing goes before a load is wanted")
            phone.prepare()
            await until { model.log == ["load"] }
            check(stays ? hasCopies(caches) : hasNoCopies(caches), "stays \(stays) by the time of the load")
            addCopies(caches)
            model.set { $0.holdsLoad = false }
            await until { phone.isReady }
        }
        // Three million bytes and a little, in whole megabytes.
        await until { store.compiledBytes == 3_000_000 }
        check(store.compiledBytes == 3_000_000, "measured after a load: \(store.compiledBytes)")
    }

    // The app's and the keyboard's add up, and each is noted once.
    do {
        let store = makeStore()
        var token: Int32 = 0
        var changed: Int32 = 0
        notify_register_check(DictationNames.changedNotification, &token)
        defer { notify_cancel(token) }
        func posted() async -> Bool {
            await pause(50)
            notify_check(token, &changed)
            return changed != 0
        }
        _ = await posted()
        store.noteCompiled(36_500_000, keyboard: false)
        check(await posted(), "told")
        store.noteCompiled(36_900_000, keyboard: false)
        check(await !posted(), "not again for the same megabytes")
        store.noteCompiled(234_000_000, keyboard: true)
        check(store.compiledBytes == 270_000_000, "both: \(store.compiledBytes)")
        store.noteCompiled(nil, keyboard: true)
        check(store.compiledBytes == 36_000_000, "one left: \(store.compiledBytes)")
    }

    // Without a model they go, at the start and when the keyboard closes.
    do {
        let store = makePhone(downloaded: false).0
        let caches = tempCaches()
        addCopies(caches)
        store.noteCompiled(3_000_000, keyboard: true)
        let phone = PhoneSpeech(store: store, model: FakeModel(), isKeyboard: true, caches: caches)
        await until { hasNoCopies(caches) && store.compiledBytes == 0 }
        check(hasNoCopies(caches) && store.compiledBytes == 0, "gone without a model")
        addCopies(caches)
        phone.closed()
        await until { hasNoCopies(caches) }
        check(hasNoCopies(caches), "and on closing")
    }

    // Never while the model is loaded or loading.
    do {
        let store = makePhone().0
        let caches = tempCaches()
        let model = FakeModel()
        model.set { $0.holdsLoad = true }
        let phone = PhoneSpeech(store: store, model: model, isKeyboard: false, caches: caches)
        phone.prepare()
        await until { model.log == ["load"] }
        addCopies(caches)
        try? FileManager.default.removeItem(at: store.phoneModelFolder)
        phone.tidy()
        await pause(50)
        check(hasCopies(caches), "kept while loading")
        model.set { $0.holdsLoad = false }
        await until { phone.isReady }
        phone.tidy()
        await pause(50)
        check(hasCopies(caches), "and while loaded")
        phone.drop()
        await until { hasNoCopies(caches) && store.compiledBytes == 0 }
        check(hasNoCopies(caches) && store.compiledBytes == 0, "gone once the model is unloaded too")
    }
    UserDefaults.standard.removeObject(forKey: DictationNames.compiledForKey)
}

func idleModel() async {
    let store = makePhone().0
    func made(keyboard: Bool = true, idle: Int = 100, unused: Int = 1_000) -> (PhoneSpeech, FakeModel) {
        let model = FakeModel()
        let phone = PhoneSpeech(
            store: store, model: model, isKeyboard: keyboard, idle: .milliseconds(idle), unused: .milliseconds(unused))
        return (phone, model)
    }
    func dictate(_ phone: PhoneSpeech) async { _ = try? await phone.hear(record(store), language: nil) }

    let keyboard = PhoneSpeech(store: store, model: FakeModel(), isKeyboard: true)
    let app = PhoneSpeech(store: store, model: FakeModel(), isKeyboard: false)
    check(keyboard.idle == .seconds(30) && app.idle == .seconds(120), "30 s in the keyboard, 120 s in the app")
    check(keyboard.unused == .seconds(310) && app.unused == .seconds(310), "longer than the longest recording")

    // After the last words.
    for isKeyboard in [true, false] {
        let (phone, model) = made(keyboard: isKeyboard)
        await dictate(phone)
        check(phone.isReady, "still here right after")
        await until { !phone.isReady }
        check(model.log == ["load", "hear any", "unload"], "\(isKeyboard): \(model.log)")
    }

    // A load that no recording followed waits longer, and so does a recording that is under way.
    do {
        let (phone, model) = made()
        phone.prepare()
        await until { phone.isReady }
        await pause(250)
        check(phone.isReady, "a recording may still be going on")
        await until { !phone.isReady }
        check(model.log == ["load", "unload"], "\(model.log)")
    }
    do {
        let (phone, model) = made()
        await dictate(phone)
        phone.prepare()
        await pause(250)
        check(phone.isReady, "the next recording has begun")
        model.set { $0.holdsHear = true }
        let work = Task { await dictate(phone) }
        await until { model.log.count == 3 }
        await pause(1_200)
        check(model.log.last != "unload", "never while it hears")
        // A third recording begins while the second is written.
        phone.prepare()
        model.set { $0.holdsHear = false }
        await work.value
        await pause(250)
        check(phone.isReady, "and not while the third goes on")
        await until { !phone.isReady }
        check(model.log == ["load", "hear any", "hear any", "unload"], "\(model.log)")
    }

    // Closed while idle: at once. And again the next time.
    do {
        let (phone, model) = made(idle: 60_000, unused: 60_000)
        for time in 1...2 {
            await dictate(phone)
            phone.closed()
            check(!phone.isReady && model.log.last == "unload", "closing \(time): \(model.log)")
        }
        check(model.log == ["load", "hear any", "unload", "load", "hear any", "unload"], "\(model.log)")
    }
    // Closed while loading or hearing: when that ends.
    do {
        let (phone, model) = made(idle: 60_000, unused: 60_000)
        model.set { $0.holdsLoad = true }
        phone.prepare()
        await until { model.log == ["load"] }
        phone.closed()
        model.set { $0.holdsLoad = false }
        await until { model.log.last == "unload" }
        check(model.log == ["load", "unload"] && !phone.isReady, "a load that ends after: \(model.log)")

        model.set { $0.holdsHear = true }
        let work = Task { await dictate(phone) }
        await until { model.log.last == "hear any" }
        phone.closed()
        check(model.log.last == "hear any", "not while it hears")
        model.set { $0.holdsHear = false }
        await work.value
        await until { model.log.last == "unload" }
        check(model.log.last == "unload" && !phone.isReady, "but right after: \(model.log)")
    }
    // Opened again before that ends: it stays.
    do {
        let (phone, model) = made(idle: 60_000, unused: 60_000)
        model.set { $0.holdsLoad = true }
        phone.prepare()
        await until { model.log == ["load"] }
        phone.closed()
        phone.prepare()
        model.set { $0.holdsLoad = false }
        await until { phone.isReady }
        await pause(50)
        check(model.log == ["load"] && phone.isReady, "\(model.log)")
    }
}

/// A model of another version is 632 MB nobody would ever delete.
func oldModels() {
    let store = makePhone().0
    let old = store.folder.appending(path: "parakeet-ultra-00000000")
    try! FileManager.default.createDirectory(at: old.appending(path: "Encoder.mlmodelc"), withIntermediateDirectories: true)
    try! Data([1]).write(to: old.appending(path: DictationNames.phoneModelMark))
    store.save("kept")
    store.dropOldThings()
    check(!exists(old), "the old model goes")
    check(store.hasPhoneModel && store.last?.text == "kept", "the current one and the rest stay")
}
