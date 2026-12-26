import Foundation
import Observation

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
    private(set) var signingIn = false
    @ObservationIgnored private let store = UserDefaults.standard

    init() {
        guard let data = store.data(forKey: "home"), let saved = try? JSONDecoder().decode(Home.self, from: data) else { return }
        home = saved
        phase = .ready
    }

    func refresh() async {
        do {
            home = try await Gate.shared.home()
            store.set(try? JSONEncoder().encode(home), forKey: "home")
            problem = nil
            phase = .ready
        } catch GateError.signedOut {
            await signIn(asked: false)
        } catch let error as GateError {
            problem = error.message
            if phase == .loading { phase = .ready }
        } catch {
            // Cancelled: another refresh follows.
        }
    }

    /// Signs in through the iPhone. `asked` is false when the watch tries by itself.
    func signIn(asked: Bool) async {
        guard !signingIn else { return }
        // Someone who signed out stays signed out until they ask.
        if !asked, store.bool(forKey: "signedOut") { return forget() }
        signingIn = true
        defer { signingIn = false }
        signInProblem = nil
        do {
            try await exchange()
            store.removeObject(forKey: "signedOut")
            home = try await Gate.shared.home()
            store.set(try? JSONEncoder().encode(home), forKey: "home")
            problem = nil
            phase = .ready
        } catch {
            forget()
            guard asked else { return }
            signInProblem = switch error {
            case PhoneLinkError.phoneSignedOut: "Sign in to MeshRouter on your iPhone first."
            case PhoneLinkError.phoneMissing: "Open MeshRouter on your iPhone, then try again."
            case let error as GateError: error.message
            default: "Couldn't sign you in."
            }
        }
    }

    private func exchange() async throws {
        #if DEBUG
        // The simulator test signs in without an iPhone.
        let test = ProcessInfo.processInfo.environment
        if let code = test["MR_TEST_CODE"], let verifier = test["MR_TEST_VERIFIER"] {
            return try await Gate.shared.redeem(code: code, verifier: verifier)
        }
        #endif
        let secret = SignInSecret()
        let code = try await PhoneLink.shared.code(for: secret.challenge)
        try await Gate.shared.redeem(code: code, verifier: secret.verifier)
    }

    func signOut() async {
        store.set(true, forKey: "signedOut")
        await Gate.shared.signOut()
        forget()
    }

    private func forget() {
        home = Home(computers: [])
        store.removeObject(forKey: "home")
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
        try await Gate.shared.accounts(on: computer)
    }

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
