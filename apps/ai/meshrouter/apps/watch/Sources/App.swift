import SwiftUI

@main
struct MeshRouterWatchApp: App {
    @State private var model = Model(dictation: .shared)
    @State private var dictation = Dictation.shared
    @Environment(\.scenePhase) private var scene

    init() {
        // The iPhone coming into reach is a chance to get or change the key.
        PhoneLink.shared.whenReachable = { Task { await Dictation.shared.sync() } }
        PhoneLink.shared.activate()
    }

    var body: some Scene {
        WindowGroup {
            Group {
                switch model.phase {
                case .loading: ProgressView().accessibilityLabel("Loading")
                case .signedOut: SignInView()
                case .ready: HomeView().id(model.visit)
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
                while !Task.isCancelled {
                    // Signed out too: the iPhone may be able to vouch by now.
                    await model.refresh()
                    try? await Task.sleep(for: .seconds(15))
                }
            }
        }
    }
}

struct SignInView: View {
    @Environment(Model.self) private var model

    var body: some View {
        ScrollView {
            VStack(spacing: 10) {
                Text("MeshRouter").font(.headline)
                Text(model.hasWebsite
                    ? "Open MeshRouter on your iPhone to sign in here."
                    : "The Watch app needs your own website. Your iPhone works without one.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                if model.hasWebsite {
                    Button {
                        Task { await model.signIn(asked: true) }
                    } label: {
                        if model.signingIn { ProgressView().accessibilityLabel("Signing in") } else { Text("Sign in with iPhone") }
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(.white)
                    .foregroundStyle(.black)
                    .disabled(model.signingIn)
                }
                if let problem = model.signInProblem {
                    Text(problem).font(.footnote).foregroundStyle(.red).multilineTextAlignment(.center)
                }
            }
            .padding(.horizontal, 4)
        }
    }
}
