import SwiftUI

struct ChatView: View {
    var link: ChatLink

    @Environment(Model.self) private var model
    @State private var chat: Chat?
    /// The computer has answered since this screen opened. Until then the chat may show an old model.
    @State private var fresh = false
    @State private var problem: String?
    @State private var speaking = false
    @State private var stopping = false
    @State private var choosing = false
    @State private var confirming = false
    @State private var stoppingAgents = false
    /// Why the last stop of the agents did not finish. Kept while the chat is looked at again.
    @State private var stopProblem: String?
    /// The model and options chosen for the next reply. After it, the chat itself remembers them.
    @State private var picks: Picks?
    /// Changes after a send or a stop, to look again at once.
    @State private var turn = 0

    var body: some View {
        ScrollViewReader { scroll in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 8) {
                    if let chat {
                        ForEach(chat.messages) { MessageView(message: $0) }
                        StateMark(state: chat.state).font(.footnote)
                        if chat.state == .waiting {
                            Text("Answer this one on your iPhone or computer.").font(.footnote).foregroundStyle(.secondary)
                        } else if chat.state == .failed {
                            Text(chat.problem ?? "See why on your iPhone or computer.").font(.footnote).foregroundStyle(.secondary)
                        }
                        if let agents = chat.agents, agents.running > 0 {
                            Label(agents.label, systemImage: "person.2.fill").font(.footnote)
                            if agents.stoppable > 0 {
                                Button("Stop agents", systemImage: "stop.fill", role: .destructive) { confirming = true }
                                    .disabled(stoppingAgents)
                            }
                        }
                        if let stopProblem {
                            Text(stopProblem).font(.footnote).foregroundStyle(.red)
                        }
                    } else if problem == nil {
                        ProgressView().frame(maxWidth: .infinity).accessibilityLabel("Loading chat")
                    }
                    if let problem {
                        Text(problem).font(.footnote).foregroundStyle(.red)
                    }
                    Color.clear.frame(height: 1).id("end")
                }
                .padding(.horizontal, 4)
            }
            .onChange(of: chat?.messages.last?.id) { scroll.scrollTo("end", anchor: .bottom) }
        }
        .navigationTitle(chat?.title ?? link.title)
        .toolbar {
            ToolbarItemGroup(placement: .bottomBar) {
                if chat?.state == .working {
                    Button("Stop", systemImage: "stop.fill") { stop() }.tint(.red).disabled(stopping)
                }
                Spacer()
                Button("Model", systemImage: "slider.horizontal.3") { choosing = true }.disabled(!fresh)
                Button("Reply", systemImage: "mic.fill") { speaking = true }.disabled(chat == nil)
            }
        }
        .confirmationDialog("Stop agents?", isPresented: $confirming, titleVisibility: .visible) {
            Button("Stop", role: .destructive) { stopAgents() }
        } message: {
            Text(chat?.agents?.stopQuestion ?? "")
        }
        .sheet(isPresented: $speaking, onDismiss: model.promptClosed) {
            NavigationStack {
                PromptView { text, id in
                    guard let chat else { return }
                    try await Gate.shared.reply(text, id: id, in: chat, picks: picks, on: link.computer)
                    picks = nil
                    speaking = false
                    turn += 1
                }
            }
        }
        .sheet(isPresented: $choosing) {
            if let chat { ChatOptionsView(chat: chat, computer: link.computer, picks: $picks) }
        }
        .task(id: turn) { await follow() }
        .onAppear { Gate.shared.reportActivity() }
    }

    /// Looks often while an answer is being written, and now and then otherwise.
    private func follow() async {
        var soon = 3
        // Seen before: show it at once, and look again below.
        if chat == nil { chat = model.knownChat(link.id, on: link.computer) }
        while !Task.isCancelled {
            do {
                chat = try await model.chat(link.id, on: link.computer)
                fresh = true
                problem = nil
            } catch {
                if let message = model.explain(error) { problem = message }
            }
            soon -= 1
            let quick = chat?.needsQuickPoll == true || (turn > 0 && soon > 0) || chat == nil
            try? await Task.sleep(for: .seconds(quick ? 2 : 10))
        }
    }

    private func stop() {
        guard let chat else { return }
        stopping = true
        Task {
            defer { stopping = false }
            do {
                try await Gate.shared.stop(chat, on: link.computer)
                turn += 1
            } catch {
                problem = model.explain(error)
            }
        }
    }

    private func stopAgents() {
        guard let chat else { return }
        stoppingAgents = true
        stopProblem = nil
        Task {
            defer { stoppingAgents = false }
            do {
                if try await !Gate.shared.stopAgents(of: chat, on: link.computer) {
                    stopProblem = "A linked computer isn't answering. Agents there were not stopped."
                }
            } catch {
                stopProblem = model.explain(error)
            }
            turn += 1
        }
    }
}

struct MessageView: View {
    var message: Chat.Message

    private func styled(_ text: String) -> AttributedString {
        let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
        return (try? AttributedString(markdown: text, options: options)) ?? AttributedString(text)
    }

    /// Sighted users tell the senders apart by the look; VoiceOver needs the words.
    private var sender: String {
        if message.mine { return "You" }
        return switch message.from {
        case "server": "MeshRouter"
        case "agent": "Another agent"
        default: "Answer"
        }
    }

    var body: some View {
        let blocks = Block.parse(message.text)
        VStack(alignment: .leading, spacing: 4) {
            if message.from == "agent" { Text("From another agent").font(.caption2).foregroundStyle(.secondary) }
            VStack(alignment: .leading, spacing: 6) {
                ForEach(Array(blocks.enumerated()), id: \.offset) { _, block in
                    switch block.kind {
                    case .text: Text(styled(block.text))
                    case .heading: Text(styled(block.text)).font(.headline)
                    case .code:
                        Text(block.text).font(.system(.caption2, design: .monospaced))
                            .typesettingLanguage(.unhyphenated)
                            .padding(6)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(.white.opacity(0.1), in: .rect(cornerRadius: 8))
                    }
                }
            }
            .font(message.from == "server" ? .footnote : .body)
            .foregroundStyle(message.from == "server" ? .secondary : .primary)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text("\(sender): \(Text(styled(blocks.map(\.text).joined(separator: "\n"))))"))
            if message.cut {
                Text("Read the rest on your iPhone or computer.").font(.caption2).foregroundStyle(.secondary)
            }
        }
        .padding(message.mine ? 8 : 0)
        .background(message.mine ? Color.white.opacity(0.16) : .clear, in: .rect(cornerRadius: 12))
        .frame(maxWidth: .infinity, alignment: message.mine ? .trailing : .leading)
    }
}

extension TypesettingLanguage {
    /// No language, so the system has no rules to hyphenate by.
    static let unhyphenated = explicit(Locale.Language(identifier: "zxx"))
}
