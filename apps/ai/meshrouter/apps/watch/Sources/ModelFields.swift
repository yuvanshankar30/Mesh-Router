import SwiftUI

/// The model of one account, and the options that model really has.
struct ModelFields: View {
    var account: Account
    @Binding var picks: Picks

    private var model: AIModel? { account.models.first { $0.id == picks.model } }

    var body: some View {
        Picker("Model", selection: chosenModel) {
            Section("Model") {
                ForEach(account.models) { Text($0.name).tag($0.id) }
            }
        }
        ForEach(model?.options ?? []) { option in
            if let choices = option.choices {
                Picker(option.label, selection: text(option)) {
                    Section(option.label) {
                        ForEach(choices) { Text($0.label).tag($0.id) }
                    }
                }
            } else {
                Toggle(option.label, isOn: flag(option))
            }
        }
    }

    private var chosenModel: Binding<String> {
        Binding {
            picks.model
        } set: { id in
            var wanted = picks
            wanted.model = id
            picks = Picks(account, wanted: wanted)
        }
    }

    private func value(_ option: ModelOption) -> OptionValue {
        picks.options.first { $0.id == option.id }?.value ?? option.value
    }

    private func set(_ option: ModelOption, _ value: OptionValue) {
        // Written once: until the next redraw, the binding still reads the old choice.
        var new = picks
        new.options.removeAll { $0.id == option.id }
        new.options.append(SentOption(id: option.id, value: value))
        picks = new
    }

    private func text(_ option: ModelOption) -> Binding<String> {
        Binding {
            if case .text(let id) = value(option) { id } else { "" }
        } set: { set(option, .text($0)) }
    }

    private func flag(_ option: ModelOption) -> Binding<Bool> {
        Binding {
            value(option) == option.on
        } set: { on in
            if let value = on ? option.on : option.off { set(option, value) }
        }
    }
}

/// Changes the model or options of a chat that already exists, from the next reply on.
struct ChatOptionsView: View {
    var chat: Chat
    var computer: String
    @Binding var picks: Picks?

    @Environment(Model.self) private var model
    @State private var account: Account?
    @State private var draft: Picks?
    @State private var problem: String?

    var body: some View {
        NavigationStack {
            List {
                if let account, let draft {
                    ModelFields(account: account, picks: Binding { draft } set: { new in
                        self.draft = new
                        picks = new
                    })
                    Text("Used from your next reply.").font(.footnote).foregroundStyle(.secondary)
                        .listRowBackground(Color.clear)
                } else if let problem {
                    Text(problem).font(.footnote).foregroundStyle(.secondary).listRowBackground(Color.clear)
                } else {
                    ProgressView().listRowBackground(Color.clear).accessibilityLabel("Loading models")
                }
            }
            .pickerStyle(.navigationLink)
            .navigationTitle("Model")
        }
        .task {
            if let known = model.knownAccounts(on: computer) { offer(known) }
            do {
                offer(try await model.accounts(on: computer))
            } catch {
                problem = model.explain(error)
            }
        }
    }

    private func offer(_ accounts: [Account]) {
        guard let found = accounts.first(where: { $0.id == chat.account }) else {
            account = nil
            return problem = "This chat's account can't be changed here."
        }
        problem = nil
        draft = Picks(found, wanted: picks ?? Picks(chat))
        account = found
    }
}
