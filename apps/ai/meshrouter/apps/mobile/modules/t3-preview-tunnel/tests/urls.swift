// Runs T3PreviewUrls on this Mac for preview-urls.test.ts: one answer per line.
import Foundation

@main
enum UrlsCheck {
  static func main() {
    let arguments = Array(CommandLine.arguments.dropFirst())
    for text in arguments {
      guard let url = URL(string: text) else {
        print("unreadable")
        continue
      }
      print(
        [
          T3PreviewUrls.restoringLocalhost(url)?.absoluteString ?? "-",
          T3PreviewUrls.isWeb(url) ? "web" : "-",
          T3PreviewUrls.opensAnotherApp(url) ? "app" : "-",
        ].joined(separator: " "))
    }
    guard arguments.isEmpty else { return }
    print([0.0, 0.049, 0.05, 0.349, 0.996, 1, 1.5].map(T3PreviewUrls.progressStep))
    let start = Date(timeIntervalSince1970: 0)
    print(
      [nil, 1, 9.9, 10].map { (later: Double?) in
        T3PreviewUrls.reloadsAfterCrash(
          last: later == nil ? nil : start, now: start.addingTimeInterval(later ?? 0))
      })
    print([T3Loopback.standInHost, T3Loopback.standInHost.uppercased(), "example.com", ""].map(T3PreviewUrls.panelTitle))
    print(
      [
        (NSURLErrorDomain, NSURLErrorCancelled), ("WebKitErrorDomain", 102),
        (NSURLErrorDomain, 102), (NSURLErrorDomain, NSURLErrorCannotConnectToHost),
      ].map(T3PreviewUrls.isCancellation))
  }
}
