import SwiftUI

/// Where a new chat runs and which account answers, then the prompt.
struct NewChatView: View {
    var started: (ChatLink) -> Void

    @Environment(Model.self) private var model
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var computer = ""
    @State private var project = ""
    @State private var account = ""
    @State private var accounts: [Account]?
    @State private var picks: Picks?
    @State private var problem: String?
    @State private var speaking = false
    @State private var sending = false

    private var online: [Computer] { model.home.computers.filter(\.canStart) }
    private var projects: [Computer.Project] { online.first { $0.id == computer }?.projects ?? [] }
    private var chosen: Account? { accounts?.first { $0.id == account } }

    var body: some View {
        NavigationStack {
            // Swapped, not pushed: SwiftUI rebuilds a pushed screen until two copies compare equal,
            // and a screen that holds a closure never does.
            if speaking {
                PromptView { text, id in try await start(text, id) }
                    .toolbar {
                        // In place of the sheet's own X, which would close the choices too.
                        ToolbarItem(placement: .cancellationAction) {
                            // Leaving now would forget the message's id, and a repeat would start a second chat.
                            Button("Back", systemImage: "chevron.left") { speaking = false }.disabled(sending)
                        }
                    }
            } else {
                options
            }
        }
        .onAppear {
            guard computer.isEmpty else { return }
            let last = model.remembered("computer")
            computer = (online.first { $0.id == last } ?? online.first)?.id ?? ""
        }
        // Back from the prompt. Closing the whole sheet is told by the screen that shows it.
        .onChange(of: speaking) { if !speaking { model.promptClosed() } }
        .task(id: computer) { await load() }
    }

    private var chosenAccount: Binding<String> {
        Binding { account } set: { choose($0) }
    }

    private func choose(_ id: String) {
        account = id
        picks = chosen.map { model.rememberedPicks($0, on: computer) }
    }

    private var options: some View {
        List {
            Button { speak() } label: {
                Label("Speak", systemImage: "mic.fill").font(.headline)
            }
            .listItemTint(.white.opacity(0.22))
            .disabled(chosen == nil || picks == nil || project.isEmpty)
            if let problem {
                Text(problem).font(.footnote).foregroundStyle(.red).listRowBackground(Color.clear)
            }
            Picker("Runner", selection: $computer) {
                Section("Runner") {
                    ForEach(online) { Text($0.name).tag($0.id) }
                }
            }
            Picker("Project", selection: $project) {
                Section("Project") {
                    ForEach(projects) { Text($0.title).tag($0.id) }
                }
            }
            if let accounts {
                Picker("Account", selection: chosenAccount) {
                    Section("Account") {
                        ForEach(accounts) { one in
                            VStack(alignment: .leading) {
                                if let service = one.serviceName {
                                    Text(service)
                                    Text(one.name).font(.caption2).foregroundStyle(.secondary)
                                } else {
                                    Text(one.name)
                                }
                            }
                            // Wrapped, an address gets hyphens it does not have; at accessibility sizes let it wrap so it is not cut off.
                            .lineLimit(typeSize.isAccessibilitySize ? nil : 1)
                            .truncationMode(.middle)
                            .tag(one.id)
                        }
                    }
                }
            } else if problem == nil {
                ProgressView().accessibilityLabel("Loading accounts")
            }
            if let chosen, let picks {
                ModelFields(account: chosen, picks: Binding { picks } set: { self.picks = $0 })
            }
        }
        .pickerStyle(.navigationLink)
        .navigationTitle("New chat")
    }

    private func load() async {
        guard !computer.isEmpty else { return }
        let last = model.remembered("project.\(computer)")
        project = (projects.first { $0.id == last } ?? projects.first)?.id ?? ""
        problem = projects.isEmpty ? "Add a project on this computer first." : nil
        accounts = nil
        picks = nil
        // Asked before: Speak works at once, and the answer below puts right what changed.
        if let known = model.knownAccounts(on: computer) { offer(known) }
        do {
            let found = try await model.accounts(on: computer)
            if found != accounts { offer(found) }
            if found.isEmpty { problem = "No account is signed in on this computer." }
        } catch {
            if let message = model.explain(error) { problem = message }
        }
    }

    private func offer(_ found: [Account]) {
        accounts = found
        if let chosen, let picks {
            self.picks = Picks(chosen, wanted: picks)
        } else if !speaking {
            // While speaking the choice stays: the computer refuses an account it no longer has.
            choose(found.toStartWith(remembered: model.remembered("account.\(computer)"))?.id ?? "")
        }
    }

    private func speak() {
        model.remember(computer, as: "computer")
        model.remember(project, as: "project.\(computer)")
        model.remember(account, as: "account.\(computer)")
        if let picks { model.remember(picks, on: computer) }
        speaking = true
    }

    private func start(_ text: String, _ id: UUID) async throws {
        guard let picks else { return }
        sending = true
        defer { sending = false }
        let thread = try await Gate.shared.start(text, id: id, project: project, picks: picks, on: computer)
        started(ChatLink(computer: computer, id: thread, title: text))
        await model.refresh()
    }
}
