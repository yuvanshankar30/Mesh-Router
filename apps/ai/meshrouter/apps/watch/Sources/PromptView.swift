import AVFoundation
import SwiftUI
import WatchKit

/// Speak, check what was heard, send. Typing works too.
struct PromptView: View {
    /// Sends the text, then closes this screen. The id stays the same when the same text is sent again.
    var send: (String, UUID) async throws -> Void

    private enum Step: Equatable {
        case leftOver, starting, listening, hearing, checking, sending
    }

    @Environment(Model.self) private var model
    @Environment(Dictation.self) private var dictation
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var scene
    @State private var recorder = Recorder()
    @State private var step = Step.starting
    @State private var text = ""
    @State private var notices = PromptNotices()
    @State private var takingLong = false
    @State private var id = UUID()
    @State private var work: Task<Void, Never>?

    var body: some View {
        // A stack, not a Group: a Group would report every change of step as leaving the screen.
        ZStack {
            switch step {
            case .leftOver: leftOver
            case .starting, .listening:
                // Scrolls only when large text no longer fits the screen.
                ViewThatFits(in: .vertical) {
                    listening
                    ScrollView { listening }
                }
            case .hearing: hearing
            case .checking, .sending: checking
            }
        }
        .onChange(of: recorder.ended) {
            if recorder.ended != nil, step == .listening { hear() }
        }
        .onChange(of: text) {
            id = UUID()
            notices.textChanged(isEmpty: isEmpty, canRetry: dictation.canRetry)
        }
        .onChange(of: scene) {
            if scene == .active {
                notices.becameActive(microphoneGranted: AVAudioApplication.shared.recordPermission == .granted)
            }
        }
        .onAppear {
            if work == nil {
                if dictation.offersLeftOver() { step = .leftOver } else { listen() }
            }
        }
        .onDisappear {
            work?.cancel()
            // Only the microphone: the Watch's text input may also count as leaving, and the sound must
            // survive it. The screens that show the prompt delete it when it is really closed.
            recorder.stop()
        }
    }

    /// "Listening · Formal", or just "Listening" without a key.
    private var listeningLine: String {
        dictation.toneName.map { "Listening · \($0)" } ?? "Listening"
    }

    /// What VoiceOver reads for the line: "Listening, tone Formal".
    private var spokenListeningLine: String {
        dictation.toneName.map { "Listening, tone \($0)" } ?? "Listening"
    }

    private var listening: some View {
        VStack(spacing: 12) {
            HStack(spacing: 3) {
                ForEach(Array(recorder.levels.enumerated()), id: \.offset) { _, level in
                    Capsule().fill(.white).frame(width: 4, height: 4 + 36 * level)
                }
            }
            .frame(height: 44)
            .animation(reduceMotion ? nil : .linear(duration: 0.08), value: recorder.levels)
            .accessibilityHidden(true)
            Text(step == .listening ? listeningLine : " ").font(.footnote).foregroundStyle(.secondary)
                .accessibilityHidden(step != .listening)
                .accessibilityLabel(step == .listening ? spokenListeningLine : "")
            Button { hear() } label: {
                Image(systemName: "stop.fill").font(.title3).frame(width: 52, height: 52)
            }
            .buttonStyle(.plain)
            .background(.red, in: .circle)
            .disabled(step != .listening)
            .accessibilityLabel("Done")
            .accessibilityHint("Stops listening and writes it down")
        }
    }

    /// Last time the app ended or the prompt was closed before the text came.
    private var leftOver: some View {
        ScrollView {
            VStack(spacing: 8) {
                Text("Your last recording wasn’t written down.").font(.footnote).multilineTextAlignment(.center)
                Button { write(adding: false) } label: { Label("Write it down", systemImage: "text.quote") }
                    .buttonStyle(.borderedProminent).tint(.white).foregroundStyle(.black)
                Button(role: .destructive) { listen() } label: { Label("Discard", systemImage: "trash") }
            }
        }
    }

    private var isEmpty: Bool { text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    private var hearing: some View {
        VStack(spacing: 8) {
            ProgressView("Writing it down…")
            if let cut = notices.cut {
                Text(cut).font(.footnote).foregroundStyle(.secondary)
            }
            if takingLong {
                Text("Taking longer than usual").font(.footnote).foregroundStyle(.secondary)
            }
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
                // Right under the text, so the person sees why clean-up didn't touch it.
                if let cut = notices.cut {
                    Text(cut).font(.footnote).foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 8)
                }
                if let notice = notices.notice {
                    Text(notice).font(.footnote).foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 8)
                }
                if notices.plainWords != nil {
                    Button("Use plain words") {
                        text = notices.usingPlainWords(in: text)
                    }
                }
                if let problem = notices.problem {
                    Text(problem).font(.footnote).foregroundStyle(.red).multilineTextAlignment(.center)
                }
                let buttons = PromptButton.under(canRetry: dictation.canRetry, isEmpty: isEmpty)
                ForEach(buttons, id: \.self) { kind in
                    if kind == buttons.first {
                        button(kind)
                            .buttonStyle(.borderedProminent).tint(.white).foregroundStyle(.black)
                            // The system hardly dims a white button.
                            .opacity(kind == .send && isEmpty ? 0.4 : 1)
                    } else {
                        button(kind)
                    }
                }
                if !text.isEmpty {
                    TextField("Edit", text: $text).disabled(step == .sending)
                }
            }
        }
    }

    private func button(_ kind: PromptButton) -> some View {
        Button {
            switch kind {
            case .send: submit()
            case .tryAgain, .writeAgain: write(adding: true)
            case .speakAgain: listen()
            }
        } label: {
            switch kind {
            case .send:
                if step == .sending { ProgressView().accessibilityLabel("Sending") } else { Label("Send", systemImage: "arrow.up") }
            case .tryAgain: Label("Try again", systemImage: "arrow.clockwise")
            case .writeAgain: Label("Write down again", systemImage: "arrow.clockwise")
            case .speakAgain: Label("Speak again", systemImage: "mic.fill")
            }
        }
        .disabled(step == .sending || (kind == .send && isEmpty))
    }

    private func discard() {
        recorder.discard()
        dictation.discard()
    }

    private func listen() {
        discard()
        notices.clearAll()
        takingLong = false
        step = .starting
        dictation.warm()
        work = Task {
            do {
                try await recorder.start()
                step = .listening
                WKInterfaceDevice.current().play(.start)
            } catch is CancellationError {
            } catch Recorder.Failure.notAllowed {
                show("Allow the microphone for MeshRouter in Settings, or type here.", microphoneDenied: true)
            } catch {
                show("The microphone isn't available. You can type here.")
            }
        }
    }

    private func hear() {
        guard recorder.finish() != nil else { return }
        dictation.keepRecording()
        notices.cut = recorder.ended?.notice
        WKInterfaceDevice.current().play(.stop)
        write(adding: false)
    }

    /// Also Try again, with the same sound.
    private func write(adding: Bool) {
        notices.showProblem(nil)
        notices.notice = nil
        notices.plainWords = nil
        step = .hearing
        takingLong = false
        let slow = Task {
            try? await Task.sleep(for: .seconds(3))
            if !Task.isCancelled, step == .hearing { takingLong = true }
        }
        work = Task {
            defer { slow.cancel() }
            do {
                let heard = try await dictation.transcribe(dictation.sound)
                if let plain = heard.plainWords {
                    notices.showNothingToWrite(plain, joinsText: adding)
                    step = .checking
                    return AccessibilityNotification.Announcement("Nothing to write.").post()
                }
                if heard.text.isEmpty { return show("Didn’t hear anything.") }
                text = adding ? Dictation.adding(heard.text, to: text) : heard.text
                id = UUID()
                notices.notice = heard.notice
                dictation.textShown()
                show(nil)
            } catch {
                show(explain(error))
            }
        }
    }

    /// `Model` always sees the error, as it signs in again when the session ended.
    private func explain(_ error: Error) -> String? {
        let usual = model.explain(error)
        return Dictation.words(for: error) ?? usual
    }

    private func submit() {
        notices.showProblem(nil)
        step = .sending
        Gate.shared.reportActivity()
        work = Task {
            do {
                try await send(text.trimmingCharacters(in: .whitespacesAndNewlines), id)
                // Sent without the sound that Try again kept, so it isn't offered next time.
                dictation.discard()
                WKInterfaceDevice.current().play(.success)
            } catch {
                WKInterfaceDevice.current().play(.failure)
                // The computer said no to this one, and would say the same to its repeat.
                if error as? GateError == .refused("computer_refused") { id = UUID() }
                show(explain(error))
            }
        }
    }

    private func show(_ message: String?, microphoneDenied: Bool = false) {
        notices.showProblem(message, microphoneDenied: microphoneDenied)
        step = .checking
        // VoiceOver hears what came of it: the problem, or the text to check.
        AccessibilityNotification.Announcement(message ?? text).post()
    }
}
