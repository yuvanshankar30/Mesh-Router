import SwiftUI

struct ChatLink: Hashable {
    var computer: String
    var id: String
    var title: String
}

struct HomeView: View {
    @Environment(Model.self) private var model
    @State private var path: [ChatLink] = []
    @State private var starting = false

    private struct Row: Identifiable {
        var computer: Computer
        var chat: ChatSummary
        var id: String { computer.id + chat.id }
    }

    private var rows: [Row] {
        model.home.computers
            .flatMap { computer in computer.threads.map { Row(computer: computer, chat: $0) } }
            .sorted { $0.chat.updatedAt > $1.chat.updatedAt }
    }

    private var anyoneOnline: Bool { model.home.computers.contains(where: \.online) }

    var body: some View {
        NavigationStack(path: $path) {
            List {
                Button { starting = true } label: {
                    Label("New chat", systemImage: "mic.fill").font(.headline)
                }
                .listItemTint(.white.opacity(0.22))
                .disabled(!anyoneOnline)
                if let problem = model.problem {
                    Text(problem).font(.footnote).foregroundStyle(.secondary).listRowBackground(Color.clear)
                } else if !anyoneOnline, !model.home.computers.isEmpty {
                    Text("No computer is on.").font(.footnote).foregroundStyle(.secondary).listRowBackground(Color.clear)
                }
                ForEach(rows) { row in
                    NavigationLink(value: ChatLink(computer: row.computer.id, id: row.chat.id, title: row.chat.title)) {
                        ChatRow(chat: row.chat, computer: row.computer.name)
                    }
                }
                Section {
                    Button("Sign out", role: .destructive) { Task { await model.signOut() } }
                }
            }
            .navigationTitle("MeshRouter")
            .refreshable { await model.refresh() }
            .navigationDestination(for: ChatLink.self) { ChatView(link: $0) }
            .sheet(isPresented: $starting) {
                NewChatView { link in
                    starting = false
                    path = [link]
                }
            }
        }
    }
}

struct ChatRow: View {
    var chat: ChatSummary
    var computer: String

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(chat.title).font(.body).lineLimit(2)
            HStack(spacing: 4) {
                StateMark(state: chat.state)
                Text(computer)
            }
            .font(.caption2)
            .foregroundStyle(.secondary)
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .combine)
    }
}

struct StateMark: View {
    var state: ChatState

    var body: some View {
        switch state {
        case .working: Label("Working", systemImage: "circle.dotted").foregroundStyle(.blue)
        case .waiting: Label("Needs you", systemImage: "hand.raised.fill").foregroundStyle(.orange)
        case .failed: Label("Failed", systemImage: "exclamationmark.circle.fill").foregroundStyle(.red)
        case .done: EmptyView()
        }
    }
}
