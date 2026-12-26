// The pure rules: the gate's address, PKCE, the sign-in callback, where the web view may go and
// who may use the microphone. test.sh checks these.
import CryptoKit
import Foundation

/// Scheme, host and port. Everything that decides trust compares these.
struct Origin: Equatable, Sendable {
    let scheme: String
    let host: String
    let port: Int

    /// `port` 0 or nil means the scheme's default, as WebKit reports it.
    init?(scheme: String?, host: String?, port: Int?) {
        guard let scheme = scheme?.lowercased(), scheme == "https" || scheme == "http",
              let host = host?.lowercased(), !host.isEmpty else { return nil }
        self.scheme = scheme
        self.host = host
        let given = port ?? 0
        self.port = given > 0 ? given : (scheme == "https" ? 443 : 80)
    }

    init?(url: URL) {
        guard url.user(percentEncoded: true) == nil, url.password(percentEncoded: true) == nil
        else { return nil }
        self.init(scheme: url.scheme, host: url.host(percentEncoded: true), port: url.port)
    }

    /// The form a browser sends in the Origin header.
    var string: String {
        let usual = scheme == "https" ? 443 : 80
        let name = host.contains(":") && !host.hasPrefix("[") ? "[\(host)]" : host
        return port == usual ? "\(scheme)://\(name)" : "\(scheme)://\(name):\(port)"
    }

    func url(_ path: String) -> URL { URL(string: string + path)! }
}

enum Gate {
    /// Where build.sh put the address from the hosting settings.
    static var live: String? {
        Bundle.main.object(forInfoDictionaryKey: "MeshRouterGateURL") as? String
    }

    /// Only a debug build reads MESHROUTER_GATE_URL. A release build does not contain the name.
    static func origin(
        environment: [String: String] = ProcessInfo.processInfo.environment, live: String? = live
    ) -> Origin? {
        #if DEBUG
        if let text = environment["MESHROUTER_GATE_URL"], let url = URL(string: text),
           let origin = Origin(url: url) {
            return origin
        }
        #endif
        return live.flatMap { URL(string: $0) }.flatMap { Origin(url: $0) }
    }
}

enum PKCE {
    static func base64URL(_ data: Data) -> String {
        data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    static func verifier() -> String {
        var generator = SystemRandomNumberGenerator()
        return base64URL(Data((0..<32).map { _ in UInt8.random(in: .min ... .max, using: &generator) }))
    }

    static func challenge(for verifier: String) -> String {
        base64URL(Data(SHA256.hash(data: Data(verifier.utf8))))
    }
}

enum SignInCallback {
    static let scheme = "meshrouter"

    /// The one-time code of `meshrouter://signin?code=...`, or nil for any other address.
    static func code(from url: URL) -> String? {
        guard url.scheme?.lowercased() == scheme, url.host(percentEncoded: true) == "signin",
              let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems,
              let code = items.first(where: { $0.name == "code" })?.value, !code.isEmpty
        else { return nil }
        return code
    }
}

enum NavigationDecision: Equatable { case allow, download, openExternal, refuse }

/// Where a navigation may go. `newWindow` is a request that has no frame yet.
func navigationDecision(
    url: URL, gate: Origin, isMainFrame: Bool, newWindow: Bool = false, wantsDownload: Bool = false
) -> NavigationDecision {
    let scheme = url.scheme?.lowercased() ?? ""
    let isWeb = scheme == "http" || scheme == "https"
    let isGate = isWeb && Origin(url: url) == gate
    let isGateBlob = scheme == "blob"
        && URL(string: String(url.absoluteString.dropFirst(5))).flatMap(Origin.init(url:)) == gate

    if wantsDownload {
        if isGate || isGateBlob || scheme == "data" { return .download }
        return isWeb ? .openExternal : .refuse
    }
    // A new window is decided where it is created, which has the window's features.
    if newWindow { return isWeb || scheme == "blob" || scheme == "about" ? .allow : .refuse }
    if !isMainFrame {
        return isWeb || ["about", "blob", "data"].contains(scheme) ? .allow : .refuse
    }
    if isGate || isGateBlob || url.absoluteString == "about:blank" { return .allow }
    return isWeb ? .openExternal : .refuse
}

/// The microphone, for the gate's own frames. The camera never.
func allowsCapture(origin: Origin?, frameOrigin: Origin?, microphoneOnly: Bool, gate: Origin) -> Bool {
    microphoneOnly && origin == gate && frameOrigin == gate
}
