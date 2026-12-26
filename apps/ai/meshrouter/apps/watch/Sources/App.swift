import SwiftUI

@main
struct MeshRouterWatchApp: App {
    @State private var model = Model()
    @Environment(\.scenePhase) private var scene

    init() { PhoneLink.shared.activate() }

    var body: some Scene {
        WindowGroup {
            Group {
                switch model.phase {
                case .loading: ProgressView()
                case .signedOut: SignInView()
                case .ready: HomeView()
                }
            }
            .environment(model)
            .task(id: scene) {
                guard scene == .active else { return }
                while !Task.isCancelled {
                    if model.phase != .signedOut { await model.refresh() }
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
                Text("Open MeshRouter on your iPhone to sign in here.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                Button {
                    Task { await model.signIn(asked: true) }
                } label: {
                    if model.signingIn { ProgressView() } else { Text("Sign in with iPhone") }
                }
                .buttonStyle(.borderedProminent)
                .tint(.white)
                .foregroundStyle(.black)
                .disabled(model.signingIn)
                if let problem = model.signInProblem {
                    Text(problem).font(.footnote).foregroundStyle(.red).multilineTextAlignment(.center)
                }
            }
            .padding(.horizontal, 4)
        }
    }
}
