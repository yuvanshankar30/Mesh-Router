import Foundation
import Observation

/// Why the iPhone could not vouch for this watch.
enum PhoneLinkError: Error {
    case phoneMissing
    case phoneSignedOut
}

/// Waits for an answer that comes through a callback, but not for ever: the iPhone can stay silent.
func answer<Value: Sendable>(
    within limit: Duration, _ ask: (@escaping @Sendable (Result<Value, any Error>) -> Void) -> Void
) async throws -> Value {
    // Only what comes first counts, the answer or the end of the wait.
    let (answers, first) = AsyncThrowingStream<Value, any Error>.makeStream()
    let clock = Task {
        try await Task.sleep(for: limit)
        first.finish(throwing: PhoneLinkError.phoneMissing)
    }
    defer { clock.cancel() }
    ask { result in
        switch result {
        case .success(let value):
            first.yield(value)
            first.finish()
        case .failure(let error): first.finish(throwing: error)
        }
    }
    for try await answer in answers { return answer }
    throw CancellationError()
}

/// Everything the screens share: who is signed in to the website, which computers the iPhone handed over, and
/// what all of them last said. A build without a website has only the second kind.
@MainActor
@Observable
final class Model {
    enum Phase {
        case loading, signedOut, ready
    }

    /// What is known of the website's session. `unsure` when it could not be asked.
    private enum Website {
        case unknown, signedOut, unsure, signedIn
    }

    private var website = Website.unknown
    /// The website's computers.
    private var listed = Home(computers: [])
    /// The computers the iPhone handed over, and what each last said. One that never answered has no entry.
    private var direct: [DirectComputer]
    private var answers: [String: Computer]
    /// Whether the iPhone was asked for them, answer or not.
    private var askedPhone = false

    var phase: Phase {
        if !direct.isEmpty { return .ready }
        switch hasWebsite ? website : askedPhone ? .signedOut : .unknown {
        case .unknown: return .loading
        case .signedOut: return .signedOut
        case .unsure, .signedIn: return .ready
        }
    }

    private var answered: Home {
        Home(computers: direct.compactMap { answers[$0.id] }
            .sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending })
    }

    /// The website's computers, then the others by name. One that is both shows once: asked by the Watch
    /// itself, or through the website while only that way works.
    var home: Home {
        let websiteWorks = website == .signedIn && problem == nil
        let own = answered.computers.filter { one in
            one.online || !websiteWorks || !listed.computers.contains { $0.online && $0.isSame(as: one) }
        }
        return Home(computers: listed.computers.filter { one in !own.contains { $0.isSame(as: one) } } + own)
    }
    /// Every computer that can be asked, also by the way that `home` leaves out. An open chat may use it.
    var known: Set<String> { Set(listed.computers.map(\.id) + direct.map(\.id)) }
    /// What went wrong with the website, or with the Watch's own connection.
    private(set) var problem: String?
    /// What the list says above the chats.
    var notes: [String] { problem.map { [$0] + answered.notes } ?? home.notes }
    /// Some computer has not said anything yet, so an empty list is no answer.
    var isWaiting: Bool { direct.contains { answers[$0.id] == nil } }
    var isSignedIn: Bool { hasWebsite && (website == .signedIn || website == .unsure) }
    var isSignedOut: Bool { hasWebsite && website == .signedOut }
    private(set) var signInProblem: String?
    /// Someone asked to sign in and it is on its way. A try by the watch itself does not show.
    private(set) var signingIn = false
    @ObservationIgnored private var entering: Task<Void, any Error>?
    /// Changes when someone signs out, so that what was asked before it is not shown after it.
    private(set) var visit = 0
    /// Changes when chats of the website that may be open must go from the screen.
    private(set) var screen = 0
    /// Telling the gate about a sign-out, which can take a while.
    @ObservationIgnored private var leaving: Task<Void, Never>?
    @ObservationIgnored private let gate: Gate
    @ObservationIgnored private let own: Direct
    @ObservationIgnored private var syncing: Task<Void, Never>?
    /// How long a computer may take before it shows as slow. Its answer still counts afterwards.
    @ObservationIgnored var patience = Duration.seconds(4)
    @ObservationIgnored private let store: UserDefaults
    @ObservationIgnored private let dictation: Dictation?
    /// Kept for a slow computer only after the gate confirms the session.
    @ObservationIgnored private var cached: Home?
    /// What a computer last answered, so a screen opened again shows it at once while it asks anew. In memory
    /// only, and gone on sign-out.
    @ObservationIgnored private var accountLists: [String: [Account]] = [:]
    @ObservationIgnored private var chats: [String: Chat] = [:]
    @ObservationIgnored private var chatOrder: [String] = []

    init(gate: Gate = .shared, direct: Direct = .shared, store: UserDefaults = .standard, dictation: Dictation? = nil) {
        self.gate = gate
        own = direct
        self.direct = direct.vault.read() ?? []
        // Theirs shows at once: only this iPhone's owner can have put it there.
        let known = store.data(forKey: "directHome").flatMap { try? JSONDecoder().decode([Computer].self, from: $0) } ?? []
        answers = Dictionary(known.map { ($0.id, $0) }, uniquingKeysWith: { $1 })
        self.store = store
        self.dictation = dictation
        dictation?.asksWebsite = { [weak self] in self.map { $0.website != .signedOut || $0.direct.isEmpty } ?? true }
        guard let data = store.data(forKey: "home"), let saved = try? JSONDecoder().decode(Home.self, from: data) else { return }
        cached = saved
    }

    var hasWebsite: Bool { gate.hasWebsite }

    /// Asks everyone at the same time. Each answer shows as it comes, so a slow computer holds up no other.
    func refresh() async {
        await withTaskGroup(of: Void.self) { group in
            group.addTask { await self.refreshWebsite() }
            for computer in direct { group.addTask { await self.refresh(computer) } }
        }
        // The iPhone may have a new key by now. Nothing else would tell the Watch.
        if direct.contains(where: { answers[$0.id]?.problem == "key" }) { await syncComputers() }
    }

    private func refreshWebsite() async {
        // With no website there is nobody to ask.
        guard hasWebsite, entering == nil else { return }
        // Signed out, but the app ended before the gate heard of it.
        if !signingIn, store.bool(forKey: "signedOut") {
            if website != .signedOut { forget() }
            if gate.hasSession { await endSession() }
            return
        }
        let visit = visit
        do {
            let answer = try await gate.home()
            if visit == self.visit { show(answer) }
        } catch _ where visit != self.visit {
        } catch GateError.signedOut {
            // The phone can vouch for a different person. Drop navigation, prompts and
            // the cached list before the exchange, even if renewal is later cancelled.
            // Once is enough: the Watch goes on asking, and what is open then belongs to other computers.
            if website != .signedOut { forget() }
            await signIn(asked: false)
        } catch let error as GateError {
            problem = error.message
            if website == .unknown { website = .unsure }
        } catch {
            // Cancelled: another refresh follows.
        }
    }

    private func show(_ answer: Home) {
        listed = answer.keeping(cached ?? listed)
        cached = nil
        store.set(try? JSONEncoder().encode(listed), forKey: "home")
        problem = nil
        website = .signedIn
        if let dictation { Task { await dictation.signedIn() } }
    }

    /// Asks the iPhone which computers were added to it by address. No answer changes nothing.
    func syncComputers() async {
        let task = syncing ?? Task {
            defer { syncing = nil }
            let list = await PhoneLink.shared.computers()
            askedPhone = true
            if let list { await receive(list) }
            // Whoever signed out of the website lost the dictation key with it. These computers need it too.
            if !direct.isEmpty { await dictation?.signedIn() }
        }
        syncing = task
        await task.value
    }

    /// The iPhone says which there are, also when it was away. One it removed goes at once, with its key.
    func computersChanged(_ ids: [String]) async {
        keep(direct.filter { ids.contains($0.id) })
        if !ids.allSatisfy({ id in direct.contains { $0.id == id } }) { await syncComputers() }
    }

    private func receive(_ list: [DirectComputer]) async {
        guard list != direct else { return }
        let changed = list.filter { !direct.contains($0) }
        keep(list)
        await withTaskGroup(of: Void.self) { group in
            for computer in changed { group.addTask { await self.refresh(computer) } }
        }
    }

    /// Makes `list` the computers there are, and deletes everything of those no longer in it.
    private func keep(_ list: [DirectComputer]) {
        guard list != direct else { return }
        let gone = direct.map(\.id).filter { id in !list.contains { $0.id == id } }
        direct = list
        own.vault.save(list)
        for id in gone { forgetAnswers(of: id) }
        if !gone.isEmpty {
            saveAnswers()
            forgetChoices { key in gone.contains { isChoice(key, on: $0) } }
        }
        if list.isEmpty, hasWebsite, website == .signedOut { dictation?.signOut() }
    }

    private func forgetAnswers(of id: String) {
        answers[id] = nil
        accountLists[id] = nil
        keepChats(on: { $0 != id })
    }

    private func keepChats(on stays: (String) -> Bool) {
        chatOrder = chatOrder.filter { key in stays(String(key.prefix { $0 != " " })) }
        chats = chats.filter { chatOrder.contains($0.key) }
    }

    private func refresh(_ computer: DirectComputer) async {
        // It would only refuse. What it said before goes too: the Watch may not be its owner's any more.
        if computer.removed == true {
            forgetAnswers(of: computer.id)
            place(computer, problem: "removed")
            return saveAnswers()
        }
        let clock = Task {
            try await Task.sleep(for: patience)
            place(computer, problem: "slow")
        }
        defer { clock.cancel() }
        do {
            guard var answer = try await own.line(to: computer).home().computers.first else {
                return place(computer, problem: "slow")
            }
            answer.id = computer.id
            // Answered after it was removed, or for a key that was replaced.
            guard direct.contains(computer) else { return }
            answers[computer.id] = answer
            if !hasWebsite { problem = nil }
            saveAnswers()
        } catch is CancellationError {
            // Another refresh follows.
        } catch GateError.offline {
            if !hasWebsite { problem = GateError.offline.message }
            place(computer, problem: "slow")
        } catch GateError.needsPhone {
            place(computer, problem: "key")
        } catch {
            place(computer, problem: error as? GateError == .refused("old_computer") ? "old" : "slow")
        }
    }

    /// Its last chats stay on the screen, also with a refused key: a new one brings the same ones back.
    private func place(_ computer: DirectComputer, problem: String) {
        guard direct.contains(computer) else { return }
        var known = answers[computer.id]
            ?? Computer(id: computer.id, label: computer.label, online: false, projects: [], threads: [])
        known.online = false
        known.problem = problem
        answers[computer.id] = known
    }

    private func saveAnswers() {
        store.set(try? JSONEncoder().encode(direct.compactMap { answers[$0.id] }), forKey: "directHome")
    }

    /// Signs in through the iPhone. `asked` is false when the watch tries by itself.
    func signIn(asked: Bool) async {
        guard hasWebsite else { return }
        if asked {
            guard !signingIn else { return }
            signingIn = true
            signInProblem = nil
        } else {
            guard entering == nil else { return }
            // Someone who signed out stays signed out until they ask.
            if store.bool(forKey: "signedOut") { return website != .signedOut ? forget() : () }
        }
        defer { if asked { signingIn = false } }
        // A sign-out still on its way would remove the new session.
        await leaving?.value
        // A tap during the watch's own try waits for that one.
        let entry = entering ?? Task {
            defer { entering = nil }
            try await enter()
        }
        entering = entry
        do {
            try await withTaskCancellationHandler {
                try await entry.value
            } onCancel: {
                // Not when someone tapped meanwhile and waits for it too.
                Task { @MainActor in if !signingIn { entry.cancel() } }
            }
        } catch is CancellationError where !asked {
            // The screen turned off. The next refresh tries again.
        } catch {
            guard asked else { return }
            forget()
            signInProblem = switch error {
            case PhoneLinkError.phoneSignedOut: "Sign in to your website in MeshRouter on your iPhone first."
            case PhoneLinkError.phoneMissing: "Open MeshRouter on your iPhone, then try again."
            case let error as GateError: error.message
            default: "Couldn't sign you in."
            }
        }
    }

    private func enter() async throws {
        let before = visit
        try await exchange()
        // Signed out meanwhile, and nobody has asked again: that session ends too.
        guard before == visit || signingIn else { return await endSession() }
        store.removeObject(forKey: "signedOut")
        let visit = visit
        let answer = try await gate.home()
        guard visit == self.visit else { return }
        show(answer)
        signInProblem = nil
    }

    private func exchange() async throws {
        #if DEBUG
        // The simulator test signs in without an iPhone.
        let test = ProcessInfo.processInfo.environment
        if let code = test["MR_TEST_CODE"], let verifier = test["MR_TEST_VERIFIER"] {
            return try await gate.redeem(code: code, verifier: verifier)
        }
        #endif
        let secret = SignInSecret()
        let code = try await PhoneLink.shared.code(for: secret.challenge)
        try await gate.redeem(code: code, verifier: secret.verifier)
    }

    func signOut() async {
        store.set(true, forKey: "signedOut")
        forget()
        await endSession()
    }

    private func endSession() async {
        let task = leaving ?? Task {
            await gate.signOut()
            leaving = nil
        }
        leaving = task
        await task.value
    }

    func promptClosed() {
        dictation?.promptClosed()
    }

    /// Forgets everything of the website. The computers the iPhone handed over stay, and with them the
    /// dictation key.
    private func forget() {
        let mine = Set(direct.map(\.id))
        if mine.isEmpty { dictation?.signOut() }
        visit += 1
        if !listed.computers.isEmpty { screen += 1 }
        listed = Home(computers: [])
        cached = nil
        accountLists = accountLists.filter { mine.contains($0.key) }
        keepChats(on: mine.contains)
        problem = nil
        store.removeObject(forKey: "home")
        forgetChoices { key in !mine.contains { isChoice(key, on: $0) } }
        website = .signedOut
    }

    private func forgetChoices(where goes: (String) -> Bool) {
        for key in store.dictionaryRepresentation().keys where key.hasPrefix("last.") || key.hasPrefix("picks.") {
            if goes(key) { store.removeObject(forKey: key) }
        }
    }

    /// Whether the saved choice `key` is about `computer`.
    private func isChoice(_ key: String, on computer: String) -> Bool {
        if key == "last.computer" { return remembered("computer") == computer }
        return key == "last.project.\(computer)" || key == "last.account.\(computer)" || key.hasPrefix("picks.\(computer).")
    }

    /// Who answers for `computer`. The website hears nothing about one that was removed meanwhile.
    private func calls(for computer: String) throws -> any WatchCalls {
        if let found = direct.first(where: { $0.id == computer }) { return own.line(to: found) }
        guard listed.computers.contains(where: { $0.id == computer }) else { throw GateError.refused("computer_offline") }
        return gate
    }

    /// Whether an answer may still be kept: its computer is still there, and nobody signed out meanwhile.
    private func isStill(_ asked: any WatchCalls, visit: Int) -> Bool {
        if let asked = asked as? Direct.Line { return direct.contains(asked.computer) }
        return visit == self.visit
    }

    /// `id` names the message, so sending the same one again after a lost answer never doubles it.
    func reply(_ text: String, id: UUID, in chat: Chat, picks: Picks?, on computer: String) async throws {
        try await calls(for: computer).reply(text, id: id, in: chat, picks: picks, on: computer)
    }

    func start(_ text: String, id: UUID, project: String, picks: Picks, on computer: String) async throws -> String {
        try await calls(for: computer).start(text, id: id, project: project, picks: picks, on: computer)
    }

    func stop(_ chat: Chat, on computer: String) async throws {
        try await calls(for: computer).stop(chat, on: computer)
    }

    /// False when a linked computer did not answer, so agents there may still run.
    func stopAgents(of chat: Chat, on computer: String) async throws -> Bool {
        try await calls(for: computer).stopAgents(of: chat, on: computer)
    }

    /// For the screens that make a call themselves.
    func explain(_ error: Error) -> String? {
        if error is CancellationError { return nil }
        if error as? GateError == .signedOut {
            Task { await refresh() }
            return nil
        }
        return (error as? GateError)?.message ?? "That didn't work. Try again."
    }

    func accounts(on computer: String) async throws -> [Account] {
        let (visit, calls) = (visit, try calls(for: computer))
        let found = try await calls.accounts(on: computer)
        if isStill(calls, visit: visit) { accountLists[computer] = found }
        return found
    }

    func knownAccounts(on computer: String) -> [Account]? { accountLists[computer] }

    func chat(_ id: String, on computer: String) async throws -> Chat {
        let (visit, calls) = (visit, try calls(for: computer))
        let found = try await calls.chat(id, on: computer)
        if isStill(calls, visit: visit) {
            // A few chats are plenty on a Watch, which has little memory. The one asked longest ago goes.
            let key = "\(computer) \(id)"
            chatOrder.removeAll { $0 == key }
            if chatOrder.count >= 8 { chats[chatOrder.removeFirst()] = nil }
            chatOrder.append(key)
            chats[key] = found
        }
        return found
    }

    func knownChat(_ id: String, on computer: String) -> Chat? { chats["\(computer) \(id)"] }

    /// What each account was last asked to use, so the next chat starts the same way.
    func rememberedPicks(_ account: Account, on computer: String) -> Picks {
        let saved = store.data(forKey: "picks.\(computer).\(account.id)")
        return Picks(account, wanted: saved.flatMap { try? JSONDecoder().decode(Picks.self, from: $0) })
    }

    func remember(_ picks: Picks, on computer: String) {
        store.set(try? JSONEncoder().encode(picks), forKey: "picks.\(computer).\(picks.account)")
    }

    /// The computer, project and account the last new chat used.
    func remembered(_ key: String) -> String? { store.string(forKey: "last.\(key)") }
    func remember(_ value: String, as key: String) { store.set(value, forKey: "last.\(key)") }
}
