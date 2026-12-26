import SwiftUI
import WatchKit

/// Speak, check what was heard, send. Typing works too.
struct PromptView: View {
    /// Sends the text, then closes this screen. The id stays the same when the same text is sent again.
    var send: (String, UUID) async throws -> Void

    private enum Step: Equatable {
        case starting, listening, hearing, checking, sending
    }

    @Environment(Model.self) private var model
    @State private var recorder = Recorder()
    @State private var step = Step.starting
    @State private var text = ""
    @State private var problem: String?
    @State private var id = UUID()
    @State private var work: Task<Void, Never>?

    var body: some View {
        // A stack, not a Group: a Group would report every change of step as leaving the screen.
        ZStack {
            switch step {
            case .starting, .listening: listening
            case .hearing: ProgressView("Writing it down…")
            case .checking, .sending: checking
            }
        }
        .onChange(of: text) { id = UUID() }
        .onAppear { if work == nil { listen() } }
        .onDisappear {
            work?.cancel()
            recorder.discard()
        }
    }

    private var listening: some View {
        VStack(spacing: 12) {
            HStack(spacing: 3) {
                ForEach(Array(recorder.levels.enumerated()), id: \.offset) { _, level in
                    Capsule().fill(.white).frame(width: 4, height: 4 + 36 * level)
                }
            }
            .frame(height: 44)
            .animation(.linear(duration: 0.08), value: recorder.levels)
            .accessibilityHidden(true)
            Text(step == .listening ? "Listening" : " ").font(.footnote).foregroundStyle(.secondary)
            Button { hear() } label: {
                Image(systemName: "stop.fill").font(.title3).frame(width: 52, height: 52)
            }
            .buttonStyle(.plain)
            .background(.red, in: .circle)
            .disabled(step != .listening)
            .accessibilityLabel("Done")
        }
    }

    private var checking: some View {
        ScrollView {
            VStack(spacing: 8) {
                // A watch text field shows one line, so the whole prompt is shown apart from it.
                if text.isEmpty {
                    TextField("Type here", text: $text)
                } else {
                    Text(text).frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 8)
                }
                if let problem {
                    Text(problem).font(.footnote).foregroundStyle(.red).multilineTextAlignment(.center)
                }
                Button { submit() } label: {
                    if step == .sending { ProgressView() } else { Label("Send", systemImage: "arrow.up") }
                }
                .buttonStyle(.borderedProminent)
                .tint(.white)
                .foregroundStyle(.black)
                .disabled(step == .sending || text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                Button("Speak again", systemImage: "mic.fill") { listen() }.disabled(step == .sending)
                if !text.isEmpty {
                    TextField("Edit", text: $text).disabled(step == .sending)
                }
            }
        }
    }

    private func listen() {
        problem = nil
        step = .starting
        work = Task {
            do {
                try await recorder.start()
                step = .listening
                WKInterfaceDevice.current().play(.start)
            } catch is CancellationError {
            } catch Recorder.Failure.notAllowed {
                show("Allow the microphone for MeshRouter in Settings, or type here.")
            } catch {
                show("The microphone isn't available. You can type here.")
            }
        }
    }

    private func hear() {
        guard let recording = recorder.finish() else { return }
        WKInterfaceDevice.current().play(.stop)
        step = .hearing
        work = Task {
            defer { recorder.discard() }
            do {
                let heard = try await Gate.shared.transcribe(recording)
                if heard.isEmpty { return show("Didn't hear anything.") }
                text = heard
                id = UUID()
                show(nil)
            } catch {
                show(model.explain(error))
            }
        }
    }

    private func submit() {
        problem = nil
        step = .sending
        Gate.shared.reportActivity()
        work = Task {
            do {
                try await send(text.trimmingCharacters(in: .whitespacesAndNewlines), id)
                WKInterfaceDevice.current().play(.success)
            } catch {
                WKInterfaceDevice.current().play(.failure)
                // The computer said no to this one, and would say the same to its repeat.
                if error as? GateError == .refused("computer_refused") { id = UUID() }
                show(model.explain(error))
            }
        }
    }

    private func show(_ message: String?) {
        problem = message
        step = .checking
    }
}
