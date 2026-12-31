// Runs MeshPreviewUrls on this Mac for preview-urls.test.ts: one answer per line.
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
          MeshPreviewUrls.restoringLocalhost(url)?.absoluteString ?? "-",
          MeshPreviewUrls.isWeb(url) ? "web" : "-",
          MeshPreviewUrls.opensAnotherApp(url) ? "app" : "-",
        ].joined(separator: " "))
    }
    guard arguments.isEmpty else { return }
    print([0.0, 0.049, 0.05, 0.349, 0.996, 1, 1.5].map(MeshPreviewUrls.progressStep))
    let start = Date(timeIntervalSince1970: 0)
    print(
      [nil, 1, 9.9, 10].map { (later: Double?) in
        MeshPreviewUrls.reloadsAfterCrash(
          last: later == nil ? nil : start, now: start.addingTimeInterval(later ?? 0))
      })
    print([MeshLoopback.standInHost, MeshLoopback.standInHost.uppercased(), "example.com", ""].map(MeshPreviewUrls.panelTitle))
    print(
      [
        (NSURLErrorDomain, NSURLErrorCancelled), ("WebKitErrorDomain", 102),
        (NSURLErrorDomain, 102), (NSURLErrorDomain, NSURLErrorCannotConnectToHost),
      ].map(MeshPreviewUrls.isCancellation))
  }
}
