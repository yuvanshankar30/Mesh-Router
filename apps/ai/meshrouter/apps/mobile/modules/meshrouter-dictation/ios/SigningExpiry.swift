import Foundation

/// When the app or its keyboard stops opening: the earlier end of their signing profiles.
/// Null without a profile, as in the simulator and the App Store.
enum SigningExpiry {
  static let earliest: Date? = [
    Bundle.main.bundleURL,
    Bundle.main.builtInPlugInsURL?.appending(path: "MeshRouterKeyboard.appex"),
  ]
  .compactMap { $0.flatMap { expiry(of: $0.appending(path: "embedded.mobileprovision")) } }
  .min()

  /// A profile is a signed envelope around a plain XML property list.
  private static func expiry(of profile: URL) -> Date? {
    guard let data = try? Data(contentsOf: profile),
      let start = data.range(of: Data("<?xml".utf8)),
      let end = data.range(of: Data("</plist>".utf8), in: start.lowerBound..<data.endIndex),
      let list = try? PropertyListSerialization.propertyList(
        from: data[start.lowerBound..<end.upperBound], format: nil) as? [String: Any]
    else { return nil }
    return list["ExpirationDate"] as? Date
  }
}
