import ExpoModulesCore
import WatchConnectivity

/// Vouches for this iPhone's own watch app. The watch sends the public half of a secret it keeps;
/// the gate answers this phone's session with a one-time code that works only with that secret.
/// Native, because the watch can wake the app in the background, before any JavaScript runs.
public final class WatchLinkSubscriber: ExpoAppDelegateSubscriber, WCSessionDelegate {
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
    guard
      let challenge = message["challenge"] as? String,
      let origin = Bundle.main.object(forInfoDictionaryKey: "MeshRouterGateURL") as? String,
      let url = URL(string: origin + "/gate/app/watch"),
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
        // No code: the watch tells the person why.
        replyHandler(["error": response == nil ? "offline" : answer?["error"] ?? "failed"])
      }
    }.resume()
  }

  public func session(
    _ session: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: Error?
  ) {}

  public func sessionDidBecomeInactive(_ session: WCSession) {}

  /// The person switched to another watch.
  public func sessionDidDeactivate(_ session: WCSession) {
    session.activate()
  }
}
