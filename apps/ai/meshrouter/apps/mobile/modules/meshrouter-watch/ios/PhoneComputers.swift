import Foundation

/// What the iPhone tells the Watch about the computers added to it by address. The Watch tests
/// compile this too, so it knows neither the Keychain nor Apple's phone link.
enum PhoneComputers {
  /// What the Keychain says. Only `none` means that there is no list.
  nonisolated enum Saved: Equatable {
    case list(Data)
    case none
    case unreadable
  }

  /// The parts the Watch needs. The session and its end stay here.
  nonisolated private struct Computer: Codable {
    let id, label, address, key: String
    /// The Watch was removed on that computer.
    let removed: Bool?
  }

  nonisolated static func isRequest(_ message: [String: Any]) -> Bool {
    message["computers"] as? Int == 1
  }

  /// `unreadable`, as before the first unlock after a restart, makes the Watch keep what it has.
  nonisolated static func answer(_ saved: Saved) -> [String: Any] {
    guard let computers = computers(in: saved), let list = try? JSONEncoder().encode(computers)
    else { return ["state": "unreadable"] }
    return ["state": "list", "list": list]
  }

  /// Which computers there are, for a Watch that is out of reach now. Ids only, never a key:
  /// watchOS keeps this context outside the Keychain. Nil when it is not known.
  nonisolated static func context(_ saved: Saved) -> [String: Any]? {
    computers(in: saved).map { ["computerIds": $0.map(\.id)] }
  }

  nonisolated private static func computers(in saved: Saved) -> [Computer]? {
    switch saved {
    case .list(let data): try? JSONDecoder().decode([Computer].self, from: data)
    case .none: []
    case .unreadable: nil
    }
  }
}
