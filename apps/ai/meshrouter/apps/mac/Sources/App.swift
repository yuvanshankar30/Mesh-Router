// One window that shows the sign-in screen, the offline message or the web app.
import AppKit
import AuthenticationServices
import SwiftUI
import WebKit

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    private enum Shown { case nothing, loading, web, signIn, offline }

    private let gate: Origin = {
        guard let gate = Gate.origin() else { fatalError("Build the app with build.sh: it has no gate address.") }
        return gate
    }()
    private lazy var client = GateClient(origin: gate)
    private lazy var web = WebController(gate: gate, dataStore: .default())
    private let signInModel = SignInModel()
    private var window: NSWindow!
    private var shown = Shown.nothing
    private var authSession: ASWebAuthenticationSession?
    /// Outdates the answers of checks that are still on their way.
    private var generation = 0
    private var colourWatchers: [NSKeyValueObservation] = []

    private static let zoomKey = "pageZoom"

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.mainMenu = makeMenu()
        makeWindow()
        let zoom = UserDefaults.standard.double(forKey: Self.zoomKey)
        if zoom > 0 { web.webView.pageZoom = zoom }
        web.onPageLoaded = { [weak self] in self?.recheck() }
        web.onLoadFailed = { [weak self] in self?.showOffline() }
        watchColours()
        start()
        NSApp.activate()
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
        showWindow()
        return false
    }

    func applicationDidBecomeActive(_ notification: Notification) {
        if shown == .web { recheck() } else if shown == .offline { start() }
    }

    // MARK: Session

    private func storedCookies() async -> [HTTPCookie] {
        await web.webView.configuration.websiteDataStore.httpCookieStore.allCookies()
    }

    private func checkSession() async -> SessionState {
        await client.check(cookies: await storedCookies())
    }

    private func start() {
        generation += 1
        let current = generation
        show(.loading)
        Task {
            let state = await checkSession()
            guard current == generation else { return }
            switch state {
            case .signedIn: showWeb()
            case .signedOut: showSignIn()
            case .unavailable: showOffline()
            }
        }
    }

    /// Looks for a sign-out while the web app is on screen. Being offline changes nothing here.
    private func recheck() {
        guard shown == .web else { return }
        let current = generation
        Task {
            let state = await checkSession()
            guard current == generation, shown == .web, state == .signedOut else { return }
            generation += 1
            showSignIn()
        }
    }

    private func signIn() {
        guard !signInModel.busy else { return }
        signInModel.busy = true
        signInModel.failed = false
        let verifier = PKCE.verifier()
        let url = gate.url("/signin/app?challenge=\(PKCE.challenge(for: verifier))")
        // The system calls this off the main thread.
        let finished: @Sendable (URL?, (any Error)?) -> Void = { [weak self] callback, error in
            let cancelled = (error as? ASWebAuthenticationSessionError)?.code == .canceledLogin
            let code = callback.flatMap(SignInCallback.code(from:))
            Task { @MainActor in await self?.finishSignIn(code: code, verifier: verifier, cancelled: cancelled) }
        }
        let session = ASWebAuthenticationSession(
            url: url, callback: .customScheme(SignInCallback.scheme), completionHandler: finished)
        session.presentationContextProvider = self
        authSession = session
        if !session.start() {
            signInModel.busy = false
            signInModel.failed = true
        }
    }

    private func finishSignIn(code: String?, verifier: String, cancelled: Bool) async {
        authSession = nil
        defer { signInModel.busy = false }
        if cancelled { return }
        do {
            guard let code else { throw SignInError() }
            let cookies = try await client.redeem(code: code, verifier: verifier)
            let store = web.webView.configuration.websiteDataStore.httpCookieStore
            for cookie in cookies { await store.setCookie(cookie) }
            guard await checkSession() == .signedIn else { throw SignInError() }
            generation += 1
            showWeb()
            showWindow()
        } catch {
            signInModel.failed = true
        }
    }

    // MARK: Screens

    private func showWeb() {
        guard show(.web) else { return }
        web.loadApp()
        window.makeFirstResponder(web.webView)
    }

    private func showSignIn() {
        web.unload()
        show(.signIn)
    }

    private func showOffline() {
        generation += 1
        show(.offline)
    }

    @discardableResult
    private func show(_ next: Shown) -> Bool {
        guard next != shown else { return false }
        shown = next
        let view: NSView = switch next {
        case .web: web.webView
        case .signIn: NSHostingView(rootView: SignInScreen(model: signInModel) { [weak self] in self?.signIn() })
        case .offline: NSHostingView(rootView: OfflineScreen { [weak self] in self?.start() })
        case .nothing, .loading: NSView()
        }
        // The window keeps its size whatever the new view would like.
        let frame = window.frame
        (view as? NSHostingView<SignInScreen>)?.sizingOptions = []
        (view as? NSHostingView<OfflineScreen>)?.sizingOptions = []
        window.contentView = view
        window.setFrame(frame, display: true)
        matchColours()
        #if DEBUG
        FileHandle.standardError.write(Data("screen: \(next)\n".utf8))
        #endif
        return true
    }

    // MARK: Window

    private func makeWindow() {
        window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 1280, height: 820),
            styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = "MeshRouter"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.titlebarSeparatorStyle = .none
        window.isReleasedWhenClosed = false
        window.tabbingMode = .disallowed
        window.collectionBehavior = [.fullScreenPrimary]
        window.contentMinSize = NSSize(width: 800, height: 560)
        window.center()
        window.setFrameAutosaveName("main")
        window.makeKeyAndOrderFront(nil)
    }

    @objc private func showWindow() {
        window.makeKeyAndOrderFront(nil)
        NSApp.activate()
    }

    /// The title bar takes the page's colour, and light or dark buttons to suit it.
    private func watchColours() {
        let changed: @Sendable (WKWebView, Any) -> Void = { [weak self] _, _ in
            Task { @MainActor in self?.matchColours() }
        }
        colourWatchers = [
            web.webView.observe(\.themeColor, changeHandler: changed),
            web.webView.observe(\.underPageBackgroundColor, changeHandler: changed),
        ]
    }

    private func matchColours() {
        let page = shown == .web ? web.webView.themeColor ?? web.webView.underPageBackgroundColor : nil
        guard let colour = page?.usingColorSpace(.sRGB) else {
            window.standardWindowButton(.closeButton)?.superview?.appearance = nil
            window.backgroundColor = .gateBackground
            return
        }
        let light = 0.299 * colour.redComponent + 0.587 * colour.greenComponent + 0.114 * colour.blueComponent
        // Setting the appearance would change what the page sees as the system's, so only the
        // title bar's own view gets it.
        window.standardWindowButton(.closeButton)?.superview?.appearance =
            NSAppearance(named: light > 0.5 ? .aqua : .darkAqua)
        window.backgroundColor = colour
    }

    // MARK: Menus

    @objc private func reloadPage() {
        if shown == .web { web.reload() } else if shown == .offline { start() }
    }

    @objc private func actualSize() { setZoom(1) }
    @objc private func zoomIn() { setZoom(web.webView.pageZoom * 1.1) }
    @objc private func zoomOut() { setZoom(web.webView.pageZoom / 1.1) }

    private func setZoom(_ zoom: CGFloat) {
        web.webView.pageZoom = min(max(zoom, 0.5), 3)
        UserDefaults.standard.set(Double(web.webView.pageZoom), forKey: Self.zoomKey)
    }

    /// WebKit gives the page each shortcut first; a menu gets only what the page leaves.
    private func makeMenu() -> NSMenu {
        let main = NSMenu()
        func menu(_ title: String, _ items: [NSMenuItem]) -> NSMenu {
            let menu = NSMenu(title: title)
            items.forEach(menu.addItem)
            let holder = NSMenuItem()
            holder.submenu = menu
            main.addItem(holder)
            return menu
        }
        func item(
            _ title: String, _ action: Selector, _ key: String = "",
            _ modifiers: NSEvent.ModifierFlags = .command, target: AnyObject? = nil
        ) -> NSMenuItem {
            let item = NSMenuItem(title: title, action: action, keyEquivalent: key)
            item.keyEquivalentModifierMask = modifiers
            item.target = target
            return item
        }

        _ = menu("MeshRouter", [
            item("About MeshRouter", #selector(NSApplication.orderFrontStandardAboutPanel(_:))),
            .separator(),
            item("Hide MeshRouter", #selector(NSApplication.hide(_:)), "h"),
            item("Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]),
            item("Show All", #selector(NSApplication.unhideAllApplications(_:))),
            .separator(),
            item("Quit MeshRouter", #selector(NSApplication.terminate(_:)), "q"),
        ])
        _ = menu("Edit", [
            item("Undo", Selector(("undo:")), "z"),
            item("Redo", Selector(("redo:")), "z", [.command, .shift]),
            .separator(),
            item("Cut", #selector(NSText.cut(_:)), "x"),
            item("Copy", #selector(NSText.copy(_:)), "c"),
            item("Paste", #selector(NSText.paste(_:)), "v"),
            item("Paste and Match Style", #selector(NSTextView.pasteAsPlainText(_:)), "v", [.command, .option, .shift]),
            item("Delete", #selector(NSText.delete(_:))),
            item("Select All", #selector(NSText.selectAll(_:)), "a"),
        ])
        _ = menu("View", [
            item("Reload", #selector(reloadPage), "r", target: self),
            .separator(),
            item("Actual Size", #selector(actualSize), "0", target: self),
            item("Zoom In", #selector(zoomIn), "=", target: self),
            item("Zoom Out", #selector(zoomOut), "-", target: self),
            .separator(),
            item("Enter Full Screen", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control]),
        ])
        NSApp.windowsMenu = menu("Window", [
            item("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"),
            item("Zoom", #selector(NSWindow.performZoom(_:))),
            item("Close", #selector(NSWindow.performClose(_:)), "w"),
            .separator(),
            item("MeshRouter", #selector(showWindow), target: self),
            item("Bring All to Front", #selector(NSApplication.arrangeInFront(_:))),
        ])
        return main
    }
}

extension AppDelegate: ASWebAuthenticationPresentationContextProviding {
    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        window
    }
}
