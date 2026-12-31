import ExpoModulesCore
import MeshRouterDictation
import WatchConnectivity

/// Vouches for this iPhone's own watch app. The watch sends the public half of a secret it keeps;
/// the gate answers this phone's session with a one-time code that works only with that secret.
/// It also hands the watch the dictation key and settings, and the computers added by address with
/// the keys made for the watch.
/// Native, because the watch can wake the app in the background, before any JavaScript runs.
public final class WatchLinkSubscriber: ExpoAppDelegateSubscriber, WCSessionDelegate {
  /// A Watch was paired or left, or the app was put on it or taken off.
  static let watchChanged = Notification.Name("meshrouter.watchChanged")

  static var isWatchReady: Bool {
    guard WCSession.isSupported() else { return false }
    let session = WCSession.default
    return session.activationState == .activated && session.isPaired && session.isWatchAppInstalled
  }

  /// Tells the watch which computers there are, also while it is out of reach: iOS delivers the
  /// last one later. Before the session is ready it can't be sent, and goes when it is.
  static func sendComputerIds() {
    guard isWatchReady, let ids = PhoneComputers.context(WatchComputerStore.read()) else { return }
    try? WCSession.default.updateApplicationContext(ids)
  }

  public func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    if WCSession.isSupported() {
      WCSession.default.delegate = self
      WCSession.default.activate()
    }
    return false
  }

  public func session(
    _ session: WCSession,
    didReceiveMessage message: [String: Any],
    replyHandler: @escaping ([String: Any]) -> Void
  ) {
    // Asked before any challenge: the Watch wants the dictation key and settings. This can run before the
    // first unlock after a restart, so an unreadable Keychain is said as such and is never taken for no key.
    if PhoneDictation.isRequest(message) {
      let store = DictationStore.shared
      return replyHandler(PhoneDictation(store.keyState, settings: store.settings).message)
    }
    if PhoneComputers.isRequest(message) {
      return replyHandler(PhoneComputers.answer(WatchComputerStore.read()))
    }
    guard
      let challenge = message["challenge"] as? String,
      let origin = Bundle.main.object(forInfoDictionaryKey: "MeshRouterGateURL") as? String,
      let url = URL(string: origin + "/gate/app/watch"),
      // A build nobody gave a website has the example address, which gets nothing.
      let host = url.host, host != "example.com", !host.hasSuffix(".example.com"),
      let body = try? JSONEncoder().encode(["challenge": challenge])
    else { return replyHandler([:]) }
    // The session cookie is in the shared store, where the app's own requests keep it.
    var request = URLRequest(url: url, timeoutInterval: 20)
    request.httpMethod = "POST"
    request.httpBody = body
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue(origin, forHTTPHeaderField: "Origin")
    URLSession.shared.dataTask(with: request) { data, response, _ in
      let answer = data.flatMap { try? JSONDecoder().decode([String: String].self, from: $0) }
      if (response as? HTTPURLResponse)?.statusCode == 200, let code = answer?["code"] {
        replyHandler(["code": code])
      } else {
        // No code: the watch then asks the person to sign in on the phone.
        replyHandler([:])
      }
    }.resume()
  }

  public func session(
    _ session: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: Error?
  ) {
    watchDidChange()
  }

  public func sessionWatchStateDidChange(_ session: WCSession) {
    watchDidChange()
  }

  private func watchDidChange() {
    Self.sendComputerIds()
    NotificationCenter.default.post(name: Self.watchChanged, object: nil)
  }

  public func sessionDidBecomeInactive(_ session: WCSession) {}

  /// The person switched to another watch.
  public func sessionDidDeactivate(_ session: WCSession) {
    session.activate()
  }
}
