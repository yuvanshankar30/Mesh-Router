import ExpoModulesCore
import notify

/// The engine for JavaScript. Its shapes are in `apps/mobile/src/native/meshrouterDictation.types.ts`.
/// The key goes in and never comes back out.
// Unchecked: `sendEvent` is safe from any thread, and `changeToken` is touched only by create and destroy.
public final class DictationModule: Module, @unchecked Sendable {
  private let jobs = DictationJobs()
  private var changeToken: Int32?

  public func definition() -> ModuleDefinition {
    Name("MeshRouterDictation")
    Events("onStage", "onChange", "onPhoneModel")

    // The keyboard is another process, so its changes arrive as a Darwin notification.
    OnCreate { [weak self] in
      guard let self else { return }
      DictationStore.shared.dropOldThings()
      self.observeChanges()
      PhoneModelStore.find()
      PhoneModelStore.shared?.onChange = { [weak self] state in
        self?.sendEvent("onPhoneModel", state)
      }
    }
    OnDestroy {
      if let token = self.changeToken { notify_cancel(token) }
      self.changeToken = nil
    }
    OnAppBecomesActive { DictationStore.shared.dropOldThings() }

    AsyncFunction("getState") { () throws -> [String: Any] in
      let store = DictationStore.shared
      var state: [String: Any] = ["settings": try Self.dictionary(store.settings)]
      switch store.keyState {
      case .key: state["key"] = "saved"
      case .none: state["key"] = "none"
      case .unreadable: state["key"] = "unreadable"
      }
      state["keyboardSeenAt"] = store.keyboardSeenAt.map(Self.milliseconds)
      state["worksUntil"] = SigningExpiry.earliest.map(Self.milliseconds)
      state["tones"] = DictationEngine.shared.tones.map(\.rawValue)
      if let model = PhoneModelStore.shared {
        var phone = model.state
        phone["totalBytes"] = model.totalBytes
        phone["supported"] = model.isSupported
        phone["usedBytes"] = model.usedBytes
        phone["keyboardFits"] = store.keyboardRoom.map { $0 >= PhoneSpeech.neededRoom }
        state["phone"] = phone
      }
      return state
    }
    Function("downloadPhoneModel") { PhoneModelStore.shared?.start() }
    Function("stopPhoneModel") { PhoneModelStore.shared?.stop() }
    AsyncFunction("deletePhoneModel") { try PhoneModelStore.shared?.delete() }
    AsyncFunction("saveKey") { (key: String) async throws -> String in
      try await DictationEngine.shared.saveKey(key).rawValue
    }
    AsyncFunction("removeKey") { try DictationStore.shared.removeKey() }
    AsyncFunction("saveSettings") { (values: [String: Any]) throws in
      let data = try JSONSerialization.data(withJSONObject: values)
      DictationStore.shared.settings = try JSONDecoder().decode(DictationSettings.self, from: data)
    }

    Function("warm") { DictationEngine.shared.warm() }
    AsyncFunction("write") {
      (uri: URL, jobId: String, evenIfQuiet: Bool) async -> [String: Any] in
      let onStage = self.stageSender(jobId)
      return await self.outcome(jobId) {
        try await DictationEngine.shared.write(uri, evenIfQuiet: evenIfQuiet, onStage: onStage)
      }
    }
    AsyncFunction("retone") { (heard: String, jobId: String) async -> [String: Any] in
      await self.outcome(jobId) { try await DictationEngine.shared.retone(heard) }
    }
    Function("cancel") { (jobId: String) in self.jobs.cancel(jobId) }

    AsyncFunction("getHistory") { () -> [[String: Any]] in
      DictationStore.shared.history.map {
        var line: [String: Any] = ["id": $0.id.uuidString, "text": $0.text, "at": Self.milliseconds($0.at)]
        line["heard"] = $0.heard
        return line
      }
    }
    AsyncFunction("deleteHistory") { (id: String) in
      if let id = UUID(uuidString: id) { DictationStore.shared.deleteHistory(id) }
    }
    AsyncFunction("clearHistory") { DictationStore.shared.clearHistory() }
  }

  private func observeChanges() {
    var token: Int32 = 0
    let status = notify_register_dispatch(
      DictationNames.changedNotification, &token, DispatchQueue.main
    ) { [weak self] _ in self?.sendEvent("onChange") }
    if status == NOTIFY_STATUS_OK { changeToken = token }
  }

  private func stageSender(_ jobId: String) -> @Sendable (DictationStage) -> Void {
    { [weak self] stage in
      self?.sendEvent("onStage", ["jobId": jobId, "stage": stage.rawValue])
    }
  }

  /// Never throws: every reason is data for JavaScript, and none holds the key.
  private func outcome(
    _ jobId: String, _ work: @escaping @Sendable () async throws -> DictationResult
  ) async -> [String: Any] {
    do {
      let result = try await jobs.run(jobId, work)
      var values: [String: Any] = [
        "ok": true, "text": result.text, "heard": result.heard, "totalMs": result.times.total,
      ]
      values["plainBecause"] = result.plainBecause?.rawValue
      return values
    } catch is CancellationError {
      return ["ok": false, "problem": "cancelled"]
    } catch {
      let problem = error as? DictationProblem ?? .failed
      var values: [String: Any] = ["ok": false, "problem": problem.code]
      if case .limit(let seconds) = problem { values["waitSeconds"] = seconds }
      return values
    }
  }

  /// A missing language stays missing.
  private static func dictionary(_ settings: DictationSettings) throws -> Any {
    try JSONSerialization.jsonObject(with: JSONEncoder().encode(settings))
  }

  private static func milliseconds(_ date: Date) -> Double {
    (date.timeIntervalSince1970 * 1_000).rounded()
  }
}
