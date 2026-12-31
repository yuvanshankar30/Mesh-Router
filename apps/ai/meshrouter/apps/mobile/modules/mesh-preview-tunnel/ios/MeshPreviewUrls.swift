import Foundation
import Network

/// Real iPhones never send loopback addresses to a webview's proxy (the simulator does), so the
/// view loads them under a stand-in host the proxy does carry, and shows `localhost` instead.
/// It is as long as `localhost`, so the proxy can swap the two in plain HTTP without
/// changing a message's length.
enum MeshLoopback {
  static let standInHost = "mesh.test"

  static func isLoopbackHost(_ host: String) -> Bool {
    let host = host.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "[]"))
    if host == "localhost" || host.hasSuffix(".localhost") { return true }
    if let address = IPv4Address(host) { return address.rawValue.first == 127 }
    if let address = IPv6Address(host) { return address.isLoopback }
    return false
  }

  static func standIn(_ url: URL) -> URL {
    guard let host = url.host(percentEncoded: false), isLoopbackHost(host) else { return url }
    return replacingHost(url, with: standInHost)
  }

  static func shown(_ url: URL) -> URL {
    guard url.host(percentEncoded: false)?.lowercased() == standInHost else { return url }
    return replacingHost(url, with: "localhost")
  }

  private static func replacingHost(_ url: URL, with host: String) -> URL {
    guard var components = URLComponents(url: url, resolvingAgainstBaseURL: false) else {
      return url
    }
    components.host = host
    return components.url ?? url
  }
}

/// What the preview decides about pages, apart from the view so `tests/` can run it on a Mac.
enum MeshPreviewUrls {
  // Match only the stand-in bytes, even if an outer redirect encoded the percent signs again.
  // Decoding the whole query would also change unrelated values such as state.
  private static let callbackHost = MeshLoopback.standInHost.map { character in
    let literal = NSRegularExpression.escapedPattern(for: String(character))
    let bytes = [String(character), character.uppercased()].map {
      String($0.utf8.first!, radix: 16)
    }.joined(separator: "|")
    return "(?:\(literal)|%(?:25)*(?:\(bytes)))"
  }.joined()

  /// A page elsewhere, such as a sign-in provider, that was handed an address on the stand-in
  /// host (`redirect_uri=http://mesh.test:5173/done`, plain or percent-encoded) knows it only as
  /// `localhost`. Returns the address to open instead, or nil to open `url` as it is.
  static func restoringLocalhost(_ url: URL) -> URL? {
    guard isWeb(url),
      let host = url.host(percentEncoded: false)?.lowercased(),
      host != MeshLoopback.standInHost, !MeshLoopback.isLoopbackHost(host)
    else { return nil }
    let text = url.absoluteString
    // Only what follows the host, so the page that opens is still the one that was named.
    guard let scheme = text.range(of: "://"),
      let start = text[scheme.upperBound...].firstIndex(where: { "/?#".contains($0) })
    else { return nil }
    let rest = String(text[start...])
    let restored = rest.replacingOccurrences(
      of: callbackHost, with: "localhost", options: [.regularExpression, .caseInsensitive])
    guard restored != rest else { return nil }
    return URL(string: String(text[..<start]) + restored)
  }

  /// Whether a new window's address can be shown; `about:blank` and other schemes are dropped.
  static func isWeb(_ url: URL?) -> Bool {
    let scheme = url?.scheme?.lowercased()
    return scheme == "http" || scheme == "https"
  }

  /// Links another app on this device answers.
  static func opensAnotherApp(_ url: URL) -> Bool {
    let scheme = url.scheme?.lowercased()
    return scheme == "mailto" || scheme == "tel"
  }

  /// A load that was stopped, or turned away by this view itself, is not a failure to show.
  static func isCancellation(domain: String, code: Int) -> Bool {
    (domain == NSURLErrorDomain && code == NSURLErrorCancelled)
      // "Frame load interrupted": the response was not one a page can show.
      || (domain == "WebKitErrorDomain" && code == 102)
  }

  /// Load progress in steps of 5%, so the loading line does not report every byte.
  static func progressStep(_ progress: Double) -> Double {
    (min(max(progress, 0), 1) * 20).rounded(.down) / 20
  }

  /// A page whose process died is reloaded, unless it just died: then it would only die again.
  static func reloadsAfterCrash(last: Date?, now: Date) -> Bool {
    last.map { now.timeIntervalSince($0) >= 10 } ?? true
  }

  /// The title of a page's own alert: the host the person sees in the address bar.
  static func panelTitle(host: String) -> String {
    host.lowercased() == MeshLoopback.standInHost ? "localhost" : host
  }
}
