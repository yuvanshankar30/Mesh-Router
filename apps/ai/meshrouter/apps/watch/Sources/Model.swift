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

/// Everything the screens share: who is signed in, and what the computers last said.
@MainActor
@Observable
final class Model {
    enum Phase {
        case loading, signedOut, ready
    }

    private(set) var phase = Phase.loading
    private(set) var home = Home(computers: [])
    private(set) var problem: String?
    private(set) var signInProblem: String?
    /// Someone asked to sign in and it is on its way. A try by the watch itself does not show.
    private(set) var signingIn = false
    @ObservationIgnored private var entering: Task<Void, any Error>?
    /// Changes when someone signs out, so that what was asked before it is not shown after it.
    private(set) var visit = 0
    /// Telling the gate about a sign-out, which can take a while.
    @ObservationIgnored private var leaving: Task<Void, Never>?
    @ObservationIgnored private let gate: Gate
    @ObservationIgnored private let store: UserDefaults
    @ObservationIgnored private let dictation: Dictation?
    /// Kept for a slow computer only after the gate confirms the session.
    @ObservationIgnored private var cached: Home?
    /// What a computer last answered, so a screen opened again shows it at once while it asks anew. In memory
    /// only, and gone on sign-out.
    @ObservationIgnored private var accountLists: [String: [Account]] = [:]
    @ObservationIgnored private var chats: [String: Chat] = [:]
    @ObservationIgnored private var chatOrder: [String] = []

    init(gate: Gate = .shared, store: UserDefaults = .standard, dictation: Dictation? = nil) {
        self.gate = gate
        self.store = store
        self.dictation = dictation
        guard let data = store.data(forKey: "home"), let saved = try? JSONDecoder().decode(Home.self, from: data) else { return }
        cached = saved
    }

    var hasWebsite: Bool { gate.hasWebsite }

    func refresh() async {
        // With no website there is nobody to ask.
        guard hasWebsite else { return phase = .signedOut }
        guard entering == nil else { return }
        // Signed out, but the app ended before the gate heard of it.
        if !signingIn, store.bool(forKey: "signedOut") {
            forget()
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
            forget()
            await signIn(asked: false)
        } catch let error as GateError {
            problem = error.message
            if phase == .loading { phase = .ready }
        } catch {
            // Cancelled: another refresh follows.
        }
    }

    private func show(_ answer: Home) {
        home = answer.keeping(cached ?? home)
        cached = nil
        store.set(try? JSONEncoder().encode(home), forKey: "home")
        problem = nil
        phase = .ready
        if let dictation { Task { await dictation.signedIn() } }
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
            if store.bool(forKey: "signedOut") { return forget() }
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

    private func forget() {
        dictation?.signOut()
        visit += 1
        home = Home(computers: [])
        cached = nil
        accountLists = [:]
        chats = [:]
        chatOrder = []
        problem = nil
        store.removeObject(forKey: "home")
        for key in store.dictionaryRepresentation().keys where key.hasPrefix("last.") || key.hasPrefix("picks.") {
            store.removeObject(forKey: key)
        }
        phase = .signedOut
    }

    /// For the screens that call the gate themselves.
    func explain(_ error: Error) -> String? {
        if error is CancellationError { return nil }
        if error as? GateError == .signedOut {
            Task { await refresh() }
            return nil
        }
        return (error as? GateError)?.message ?? "That didn't work. Try again."
    }

    func accounts(on computer: String) async throws -> [Account] {
        let visit = visit
        let found = try await gate.accounts(on: computer)
        if visit == self.visit { accountLists[computer] = found }
        return found
    }

    func knownAccounts(on computer: String) -> [Account]? { accountLists[computer] }

    func chat(_ id: String, on computer: String) async throws -> Chat {
        let visit = visit
        let found = try await gate.chat(id, on: computer)
        if visit == self.visit {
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
