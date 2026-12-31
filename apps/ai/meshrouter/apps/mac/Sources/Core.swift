// The pure rules: the site's address, what to open, the connect code, where the web view may go and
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
    /// release.sh writes your own address into the app's Info.plist.
    static let key = "MeshRouterGateURL"

    /// The site, or nil for a build without one. The example address is none.
    /// Only a debug build reads MESHROUTER_GATE_URL. A release build does not contain the name.
    static func site(
        built: String? = Bundle.main.object(forInfoDictionaryKey: key) as? String,
        environment: [String: String] = ProcessInfo.processInfo.environment
    ) -> Origin? {
        #if DEBUG
        if let text = environment["MESHROUTER_GATE_URL"], let url = URL(string: text),
           let origin = Origin(url: url) {
            return origin
        }
        #endif
        guard let built, let url = URL(string: built), let origin = Origin(url: url), origin.scheme == "https",
              origin.host != "example.com", !origin.host.hasSuffix(".example.com")
        else { return nil }
        return origin
    }
}

/// The MeshRouter server on this Mac: one that can be opened, one too old for that, or none.
enum LocalState: Equatable, Sendable { case running, tooOld, none }

/// What the window shows.
enum Shown: Equatable {
    case nothing, loading, web, connect, offline, notRunning(tooOld: Bool)

    /// Trying again keeps the words of a problem on screen until the answer is there, so the window never goes blank.
    func changed(to next: Shown) -> Shown {
        guard next == .loading else { return next }
        return switch self {
        case .offline, .notRunning: self
        case .nothing, .loading, .web, .connect: next
        }
    }
}

enum Launch: Equatable { case site, thisMac, connect, unreachable, notRunning(tooOld: Bool) }

/// What to open, on launch and when the site session ends. `site` is nil without a site address.
/// A person who used this Mac's server last gets it again, even when signed in to the site, and has
/// no use for a code while it is away for a moment.
func launch(site: SessionState?, local: LocalState, usedThisMac: Bool = false) -> Launch {
    if site == .signedIn, !(usedThisMac && local == .running) { return .site }
    if local == .running { return .thisMac }
    switch site {
    case .signedOut where usedThisMac: return .notRunning(tooOld: local == .tooOld)
    case .signedOut: return .connect
    case .unavailable: return .unreachable
    case .signedIn, nil: return .notRunning(tooOld: local == .tooOld)
    }
}

/// Whether the site's answer can change what `launch` opens. With this Mac chosen last and its
/// server running it cannot, so the app does not wait for the network first.
func asksSite(local: LocalState, usedThisMac: Bool) -> Bool { !(usedThisMac && local == .running) }

/// The code of a copied `MR-<code>`, or nil for any other text.
func connectCode(_ text: String) -> String? {
    let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard text.wholeMatch(of: /MR-[A-Za-z0-9_-]{43}/) != nil else { return nil }
    return String(text.dropFirst(3))
}

/// The same code pasted again sends the same challenge, so a lost answer can be asked for again.
struct Verifiers {
    private var last: (code: String, verifier: String)?

    mutating func verifier(for code: String) -> String {
        if let last, last.code == code { return last.verifier }
        let verifier = PKCE.verifier()
        last = (code, verifier)
        return verifier
    }

    mutating func clear() { last = nil }
}

/// This Mac's page asking for a pairing token: its session is over, and the person has no token.
func asksToPair(_ url: URL?, isSite: Bool) -> Bool { !isSite && url?.path() == "/pair" }

/// Whether the app showed the site last. An older copy kept no note and only ever showed the site.
func showedSite(lastShown: String?, ranBefore: Bool) -> Bool {
    lastShown.map { $0 == "site" } ?? ranBefore
}

/// What to note after this Mac opened by itself. A website that only did not answer in time stays the
/// choice of a person who used it last.
func lastShownAfterThisMac(site: SessionState?, showedSite: Bool) -> String {
    site == .unavailable && showedSite ? "site" : "mac"
}

/// Whether to note the site after it opened by itself. It only stands in for this Mac while that is away.
func notesSite(lastShown: String?) -> Bool { lastShown != "mac" }

/// When this Mac's server is opened again by itself after its page went away.
struct Reopening {
    /// Seconds between looks. A server that runs but does not let the app in is asked less and less often.
    private var pause = 2
    /// The server ran when its page failed, so asking again would fail again until it was restarted.
    private var needsRestart = false

    mutating func nextPause() -> Int {
        defer { pause = min(pause * 2, 60) }
        return pause
    }
    mutating func pageLoaded() { self = Reopening() }
    /// A page of the website says nothing about this Mac's server.
    mutating func pageFailed(serverAnswered: Bool, isSite: Bool) {
        if !isSite { needsRestart = serverAnswered }
    }
    mutating func opens(_ local: LocalState) -> Bool {
        if local != .running { needsRestart = false }
        return local == .running && !needsRestart
    }
}

/// What "Connect a Phone" does, given what the window shows: `isSite` of its web page, or nil when
/// it shows none. This Mac's page shows a code to scan itself. On the website, only a browser signed
/// in there may let a device in, so the app sends the person to it.
enum ConnectDevice: Equatable {
    case thisMac, website(URL), startFirst

    init(showing isSite: Bool?, site: Origin?) {
        self = switch (isSite, site) {
        case (false?, _): .thisMac
        case (true?, let site?): .website(site.url("/signin/connect"))
        default: .startFirst
        }
    }

    /// With a website, the window may show its screens while this Mac's server already runs.
    static func startFirstWords(site: Origin?) -> String {
        site == nil ? "Start MeshRouter on this Mac, then try again."
            : "Choose View > Show This Mac Only, then try again."
    }
}

enum ConnectText {
    static let spent = "That code was used or is too old. Get a new one."
    static let notACode = "That isn't a MeshRouter code."
    static let offline = "No connection. Try again."
    static let tooMany = "Too many tries. Wait a minute."
    static let oldSite = "Update your website first, then try again."

    static func approve(_ number: String) -> String {
        "Your website should show \(number). Choose Connect there."
    }

    /// What to say for the gate's status. Nil is no answer.
    static func problem(status: Int?) -> String {
        switch status {
        case 403: spent
        case 429: tooMany
        case 401, 404: oldSite
        default: offline
        }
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

enum NavigationDecision: Equatable { case allow, download, openExternal, refuse }

/// Email, and the editors the web app opens a remote folder in (contracts/src/editor.ts).
let appLinkSchemes: Set = ["mailto", "cursor", "jetbrains", "vscode", "vscode-insiders", "vscodium", "zed"]

/// The site's sign-in pages. They belong in a browser: Google refuses to run in a web view.
func isSignInPage(_ url: URL) -> Bool { url.path().hasPrefix("/signin/") }

/// Where a navigation may go. `gate` is what the window shows, the site or this Mac's server.
/// `newWindow` is a request that has no frame yet, and `fromGatePage` one made by the gate's own page
/// rather than by something framed in it.
func navigationDecision(
    url: URL, gate: Origin, isMainFrame: Bool, newWindow: Bool = false, wantsDownload: Bool = false,
    fromGatePage: Bool = false, isSite: Bool = true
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
    if fromGatePage, isMainFrame || newWindow, appLinkSchemes.contains(scheme) { return .openExternal }
    // A new window is decided where it is created, which has the window's features.
    if newWindow { return isWeb || scheme == "blob" || scheme == "about" ? .allow : .refuse }
    if !isMainFrame {
        return isWeb || ["about", "blob", "data"].contains(scheme) ? .allow : .refuse
    }
    if isSite, isGate, isSignInPage(url) { return .openExternal }
    if isGate || isGateBlob || url.absoluteString == "about:blank" { return .allow }
    return isWeb ? .openExternal : .refuse
}

/// What to say instead of using a reply that is only an error. Nil for a good one. A `blob:` or
/// `data:` address has no status.
func problem(with response: URLResponse, otherwise: String) -> String? {
    guard let status = (response as? HTTPURLResponse)?.statusCode, !(200..<300).contains(status)
    else { return nil }
    return status == 503 ? "That computer is off." : otherwise
}

/// The microphone, for the own frames of the page the window shows: the site or this Mac's server.
/// The camera never.
func allowsCapture(origin: Origin?, frameOrigin: Origin?, microphoneOnly: Bool, gate: Origin) -> Bool {
    microphoneOnly && origin == gate && frameOrigin == gate
}

/// Only the page the window shows speaks as the app: scheme, host and port must all match.
func dialogTitle(from origin: Origin?, gate: Origin) -> String {
    origin == gate ? "MeshRouter" : "A page inside MeshRouter says"
}
