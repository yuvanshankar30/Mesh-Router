import SwiftUI

@main
struct MeshRouterWatchApp: App {
    @State private var model = Model(dictation: .shared)
    @State private var dictation = Dictation.shared
    @Environment(\.scenePhase) private var scene

    init() {
        // The iPhone coming into reach is a chance to get or change the key and the computers.
        PhoneLink.shared.whenReachable = { [model] in
            Task { await Dictation.shared.sync() }
            Task { await model.syncComputers() }
        }
        PhoneLink.shared.whenComputersChange = { [model] ids in Task { await model.computersChanged(ids) } }
        PhoneLink.shared.activate()
    }

    var body: some Scene {
        WindowGroup {
            Group {
                switch model.phase {
                case .loading: LateSpinner(label: "Loading")
                case .signedOut: SignInView()
                case .ready: HomeView().id(model.screen)
                }
            }
            .environment(model)
            .environment(dictation)
            // When the Watch opens and the iPhone is near, take its key and settings.
            .task(id: scene) {
                guard scene == .active else { return }
                await dictation.sync()
            }
            .task(id: scene) {
                guard scene == .active else { return }
                await model.syncComputers()
            }
            .task(id: scene) {
                guard scene == .active else { return }
                while !Task.isCancelled {
                    // Signed out too: the iPhone may be able to vouch by now.
                    await model.refresh()
                    try? await Task.sleep(for: .seconds(15))
                }
            }
        }
    }
}

/// Shows only when the wait is long enough to notice, so a quick answer does not flash.
struct LateSpinner: View {
    var label: LocalizedStringKey
    @State private var isLate = false

    var body: some View {
        ProgressView()
            .accessibilityLabel(label)
            .opacity(isLate ? 1 : 0)
            .task {
                try? await Task.sleep(for: .milliseconds(300))
                isLate = true
            }
    }
}

struct SignInButton: View {
    @Environment(Model.self) private var model

    var body: some View {
        Button {
            Task { await model.signIn(asked: true) }
        } label: {
            if model.signingIn { ProgressView().accessibilityLabel("Signing in") } else { Text("Sign in with iPhone") }
        }
        .disabled(model.signingIn)
    }
}

/// The first screen while no computer is known.
struct SignInView: View {
    @Environment(Model.self) private var model

    var body: some View {
        ScrollView {
            VStack(spacing: 10) {
                Text("MeshRouter").font(.headline)
                Text(model.hasWebsite
                    ? "Open MeshRouter on your iPhone to sign in here."
                    : "Add a computer in MeshRouter on your iPhone. It shows here by itself.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                if model.hasWebsite {
                    SignInButton()
                        .buttonStyle(.borderedProminent)
                        .tint(.white)
                        .foregroundStyle(.black)
                }
                if let problem = model.signInProblem {
                    Text(problem).font(.footnote).foregroundStyle(.red).multilineTextAlignment(.center)
                }
            }
            .padding(.horizontal, 4)
        }
    }
}
