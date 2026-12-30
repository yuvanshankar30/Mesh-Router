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
    @State private var leaving = false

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

    private func note(_ text: String) -> some View {
        Text(text).font(.footnote).foregroundStyle(.secondary).listRowBackground(Color.clear)
    }

    var body: some View {
        NavigationStack(path: $path) {
            List {
                Button { starting = true } label: {
                    Label("New chat", systemImage: "mic.fill").font(.headline)
                }
                .listItemTint(.white.opacity(0.22))
                .disabled(!model.home.computers.contains(where: \.canStart))
                if let problem = model.problem {
                    note(problem)
                } else {
                    ForEach(model.home.notes, id: \.self) { note($0) }
                }
                ForEach(rows) { row in
                    NavigationLink(value: ChatLink(computer: row.computer.id, id: row.chat.id, title: row.chat.title)) {
                        ChatRow(chat: row.chat, computer: row.computer.name)
                    }
                }
                Section {
                    Button("Sign out", role: .destructive) { leaving = true }
                }
            }
            .navigationTitle("MeshRouter")
            .confirmationDialog("Sign out?", isPresented: $leaving, titleVisibility: .visible) {
                Button("Sign out", role: .destructive) { Task { await model.signOut() } }
            }
            .refreshable { await model.refresh() }
            .navigationDestination(for: ChatLink.self) { ChatView(link: $0) }
            .sheet(isPresented: $starting, onDismiss: model.promptClosed) {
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

    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(chat.title).font(.body).lineLimit(typeSize.isAccessibilitySize ? nil : 2)
            // Side by side, large text would squeeze both, so they stack.
            let line = typeSize.isAccessibilitySize
                ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2))
                : AnyLayout(HStackLayout(spacing: 4))
            line {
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
        case .working: Label("Working", systemImage: "circle.dotted").foregroundStyle(.secondary)
        case .waiting: Label("Needs you", systemImage: "hand.raised.fill").foregroundStyle(.orange)
        case .failed: Label("Failed", systemImage: "exclamationmark.circle.fill").foregroundStyle(.red)
        case .done: EmptyView()
        }
    }
}
