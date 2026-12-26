import SwiftUI

struct ChatView: View {
    var link: ChatLink

    @Environment(Model.self) private var model
    @State private var chat: Chat?
    @State private var problem: String?
    @State private var speaking = false
    @State private var stopping = false
    @State private var choosing = false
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
                        }
                    } else if problem == nil {
                        ProgressView().frame(maxWidth: .infinity)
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
                Button("Model", systemImage: "slider.horizontal.3") { choosing = true }.disabled(chat == nil)
                Button("Reply", systemImage: "mic.fill") { speaking = true }.disabled(chat == nil)
            }
        }
        .sheet(isPresented: $speaking) {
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
        while !Task.isCancelled {
            do {
                chat = try await Gate.shared.chat(link.id, on: link.computer)
                problem = nil
            } catch {
                if let message = model.explain(error) { problem = message }
            }
            soon -= 1
            let quick = chat?.state == .working || (turn > 0 && soon > 0) || chat == nil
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
}

struct MessageView: View {
    var message: Chat.Message

    private var text: AttributedString {
        let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
        return (try? AttributedString(markdown: message.text, options: options)) ?? AttributedString(message.text)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(text)
            if message.cut {
                Text("Read the rest on your iPhone or computer.").font(.caption2).foregroundStyle(.secondary)
            }
        }
        .padding(message.mine ? 8 : 0)
        .background(message.mine ? Color.white.opacity(0.16) : .clear, in: .rect(cornerRadius: 12))
        .frame(maxWidth: .infinity, alignment: message.mine ? .trailing : .leading)
    }
}
