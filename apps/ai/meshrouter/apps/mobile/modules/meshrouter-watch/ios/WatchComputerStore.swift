import Foundation
import Security

/// The computers the Watch may reach, with the keys made for it. In this iPhone's Keychain only:
/// readable after its first unlock, so the Watch gets an answer while the app sleeps, and never in
/// a backup.
enum WatchComputerStore {
  struct Failure: Error {}

  private static let item: [CFString: Any] = [
    kSecClass: kSecClassGenericPassword,
    kSecAttrService: "meshrouter.watch",
    kSecAttrAccount: "computers",
  ]

  static func read() -> PhoneComputers.Saved {
    var query = item
    query[kSecReturnData] = true
    query[kSecMatchLimit] = kSecMatchLimitOne
    var found: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &found)
    if status == errSecItemNotFound { return .none }
    guard status == errSecSuccess, let data = found as? Data else { return .unreadable }
    return .list(data)
  }

  static func save(_ list: Data) throws {
    let values: [CFString: Any] = [
      kSecValueData: list,
      kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
    ]
    var status = SecItemUpdate(item as CFDictionary, values as CFDictionary)
    if status == errSecItemNotFound {
      status = SecItemAdd(item.merging(values) { $1 } as CFDictionary, nil)
    }
    guard status == errSecSuccess else { throw Failure() }
  }
}
