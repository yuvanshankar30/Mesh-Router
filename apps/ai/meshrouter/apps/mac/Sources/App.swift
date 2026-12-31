// One window that shows the web app, from the site or from this Mac, or the screen that says why not.
import AppKit
import SwiftUI
import WebKit

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    private let site = Gate.site()
    private lazy var client = site.map { GateClient(origin: $0) }
    // Without a site the window points nowhere until this Mac's server is found.
    private lazy var web = WebController(
        gate: site ?? Origin(scheme: "https", host: "nowhere.invalid", port: nil)!, dataStore: .default())
    private let connectModel = ConnectModel()
    private var connecting: Task<Void, Never>?
    /// What "Try again" does.
    private var retry: () -> Void = {}
    private var window: NSWindow!
    private var shown = Shown.nothing
    /// Asking what to open. The words of a problem stay on screen meanwhile.
    private var isLooking = false
    private var reopening = Reopening()
    /// Outdates the answers of checks that are still on their way.
    private var generation = 0
    private var colourWatchers: [NSKeyValueObservation] = []
    private let updater = Updater()
    private var resume: Resume?
    private var verifiers = Verifiers()
    /// An older copy of the app ran here.
    private var ranBefore = false
    private lazy var restartItem = {
        let item = NSMenuItem(title: "Restart to Update", action: #selector(restartToUpdate), keyEquivalent: "")
        item.target = self
        item.isHidden = true
        return item
    }()

    private static let zoomKey = "pageZoom"
    private static let lastShownKey = "lastShown"

    func applicationDidFinishLaunching(_ notification: Notification) {
        guard let old = Updater.replaced() else { return open() }
        Task {
            guard await Updater.waitForEnd(of: old) else {
                old.activate()
                exit(0)
            }
            open()
        }
    }

    private func open() {
        resume = Updater.takeResume()
        // Read before the updater writes it.
        ranBefore = UserDefaults.standard.string(forKey: "runningBuild") != nil
        NSApp.mainMenu = makeMenu()
        makeWindow()
        let zoom = UserDefaults.standard.double(forKey: Self.zoomKey)
        if zoom > 0 { web.webView.pageZoom = zoom }
        web.onPageLoaded = { [weak self] in
            self?.reopening.pageLoaded()
            self?.recheck()
        }
        web.onLoadFailed = { [weak self] in self?.loadFailed(serverAnswered: $0) }
        web.onSignedOut = { [weak self] in self?.siteSignedOut() }
        web.onRestart = { [weak self] in self?.restartToUpdate() }
        web.onLocalReload = { [weak self] in self?.reopenThisMac() }
        watchColours()
        start()
        updater.isReady = { [weak self] in await self?.canRestart() ?? false }
        updater.offer = { [weak self] in
            self?.restartItem.isHidden = false
            self?.web.offerRestart()
        }
        updater.resume = { [weak self] in self?.currentPlace() ?? Resume() }
        updater.start()
        // A restart in the background stays there.
        if resume == nil { NSApp.activate() }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
        guard window != nil else { return false }
        showWindow()
        return false
    }

    func applicationDidBecomeActive(_ notification: Notification) {
        guard window != nil else { return }
        updater.check()
        switch shown {
        case .web:
            // Not from recheck(): a pairing link that just loaded is on /pair too.
            if asksToPair(web.webView.url, isSite: web.isSite), !web.webView.isLoading {
                reopenThisMac()
            } else {
                recheck()
            }
        case .offline, .notRunning: if !isLooking { retry() }
        case .nothing, .loading, .connect: break
        }
    }

    // MARK: Restarting into a new copy

    private func canRestart() async -> Bool {
        // Going full screen again would pull a person who is elsewhere to this window.
        if window.styleMask.contains(.fullScreen), !NSApp.isActive { return false }
        guard window.attachedSheet == nil, NSApp.modalWindow == nil, !connectModel.busy
        else { return false }
        return shown == .web ? await web.canRestart() : !isLooking
    }

    private func currentPlace() -> Resume {
        let place: Resume.Window = if window.styleMask.contains(.fullScreen) { .fullScreen }
            else if window.isMiniaturized { .minimized }
            else if window.isVisible || NSApp.isHidden { .open } else { .closed }
        return Resume(page: shown == .web ? web.page : nil, window: place)
    }

    @objc private func restartToUpdate() {
        Task {
            guard await web.save() else {
                return tell("A file you edited is not saved yet.", "Save it, then restart.")
            }
            if await !updater.restart() {
                tell("The new version could not be started.", "Quit MeshRouter and open it again.")
            }
        }
    }

    private func tell(_ message: String, _ advice: String) {
        let alert = NSAlert()
        alert.messageText = message
        alert.informativeText = advice
        showWindow()
        alert.beginSheetModal(for: window)
    }

    // MARK: What to open

    private func storedCookies() async -> [HTTPCookie] {
        await web.webView.configuration.websiteDataStore.httpCookieStore.allCookies()
    }

    private func checkSite(timeout: TimeInterval = 15) async -> SessionState? {
        guard let client else { return nil }
        return await client.check(cookies: await storedCookies(), timeout: timeout)
    }

    private func findLocal() async -> (LocalState, LocalServer?) {
        await Task.detached { LocalServer.find() }.value
    }

    /// Starts over: what is on screen is dropped, and answers still on their way no longer count.
    private func begin(_ again: @escaping () -> Void) -> Int {
        stopConnecting()
        retry = again
        generation += 1
        return generation
    }

    private func start() {
        let current = begin { [weak self] in self?.start() }
        show(.loading)
        Task {
            let (local, server) = await findLocal()
            // A server here is a good answer already, so the site gets less time, and none when
            // this Mac was chosen last.
            let usedThisMac = UserDefaults.standard.string(forKey: Self.lastShownKey) == "mac"
            var state: SessionState?
            if asksSite(local: local, usedThisMac: usedThisMac) {
                state = await checkSite(timeout: local == .running ? 3 : 15)
            }
            guard current == generation else { return }
            await follow(state, local, server, current)
        }
    }

    private func follow(_ state: SessionState?, _ local: LocalState, _ server: LocalServer?, _ current: Int) async {
        let lastShown = UserDefaults.standard.string(forKey: Self.lastShownKey)
        switch launch(site: state, local: local, usedThisMac: lastShown == "mac") {
        case .site: showSite(noted: notesSite(lastShown: lastShown))
        case .thisMac:
            guard let server, await openThisMac(server, current) else {
                guard current == generation else { return }
                var answer = state
                if answer == nil { answer = await checkSite() }
                guard current == generation else { return }
                return await follow(answer, .none, nil, current)
            }
            guard current == generation else { return }
            let usedSite = showedSite(lastShown: lastShown, ranBefore: ranBefore)
            note(lastShownAfterThisMac(site: state, showedSite: usedSite))
            if site != nil, usedSite {
                tell("Showing this Mac only.", "To see all your computers, choose View > Show All Computers.")
            }
        case .connect: showConnect()
        case .unreachable: showUnavailable(.offline)
        case .notRunning(let tooOld): showUnavailable(.notRunning(tooOld: tooOld))
        }
    }

    /// False if this Mac's server would not let the app in.
    private func openThisMac(_ server: LocalServer, _ current: Int, at page: URL? = nil) async -> Bool {
        guard let url = await server.entry(cookies: await storedCookies()) else { return false }
        // Something newer was asked for meanwhile.
        if current == generation { showWeb(server.address, isSite: false, at: url, page: page) }
        return true
    }

    /// Only a choice is noted, not a reload or a fallback.
    private func note(_ shown: String) { UserDefaults.standard.set(shown, forKey: Self.lastShownKey) }

    private func showSite(noted: Bool = true) {
        guard let site else { return }
        if noted { note("site") }
        showWeb(site, isSite: true)
    }

    private func loadFailed(serverAnswered: Bool) {
        reopening.pageFailed(serverAnswered: serverAnswered, isSite: web.isSite)
        _ = begin { [weak self] in self?.start() }
        showUnavailable(web.isSite ? .offline : .notRunning(tooOld: false))
    }

    /// Looks for a sign-out while the site is on screen. Being offline changes nothing here.
    private func recheck() {
        guard shown == .web, web.isSite else { return }
        let current = generation
        Task {
            let state = await checkSite()
            guard current == generation, shown == .web, state == .signedOut else { return }
            siteSignedOut()
        }
    }

    private func siteSignedOut() {
        let current = begin { [weak self] in self?.start() }
        web.unload()
        show(.loading)
        Task {
            let (local, server) = await findLocal()
            guard current == generation else { return }
            await follow(.signedOut, local, server, current)
        }
    }

    @objc private func showAllComputers() {
        guard !(shown == .web && web.isSite) else { return }
        let current = begin { [weak self] in self?.showAllComputers() }
        web.unload()
        show(.loading)
        showWindow()
        Task {
            let state = await checkSite()
            guard current == generation else { return }
            switch state {
            case .signedIn: showSite()
            case .signedOut: showConnect()
            case .unavailable, nil: showUnavailable(.offline)
            }
        }
    }

    @objc private func showThisMacOnly() {
        note("mac")
        guard !(shown == .web && !web.isSite) || asksToPair(web.webView.url, isSite: web.isSite) else { return }
        showWindow()
        reopenThisMac()
    }

    /// Checks who is listening before anything is sent, pairs again if the session is over, and
    /// comes back to the page it was on.
    private func reopenThisMac() {
        let page = web.page
        let current = begin { [weak self] in self?.reopenThisMac() }
        web.unload()
        show(.loading)
        Task {
            let (local, server) = await findLocal()
            guard current == generation else { return }
            if let server, await openThisMac(server, current, at: page) { return }
            guard current == generation else { return }
            showUnavailable(.notRunning(tooOld: local == .tooOld))
        }
    }

    @objc private func openWebsite() {
        if let site { NSWorkspace.shared.open(site.url("/")) }
    }

    @objc private func connectPhone() {
        switch ConnectDevice(showing: shown == .web ? web.isSite : nil, site: site) {
        case .thisMac:
            showWindow()
            web.connectPhone()
        case .website(let url): NSWorkspace.shared.open(url)
        case .startFirst:
            if window.attachedSheet == nil { tell(ConnectDevice.startFirstWords(site: site), "") }
        }
    }

    // MARK: Connecting with a code from the website

    private func pasteCode() {
        guard !connectModel.busy, let client else { return }
        connectModel.message = nil
        guard let code = connectCode(NSPasteboard.general.string(forType: .string) ?? "") else {
            connectModel.message = ConnectText.notACode
            return
        }
        connectModel.busy = true
        connecting = Task { await connect(client, code: code) }
    }

    private func stopConnecting() {
        connecting?.cancel()
        connecting = nil
        connectModel.busy = false
        connectModel.number = nil
        connectModel.message = nil
    }

    private func connect(_ client: GateClient, code: String) async {
        let verifier = verifiers.verifier(for: code)
        let name = Host.current().localizedName ?? "Mac"
        var problem = ConnectText.spent
        do {
            let number = try await client.connect(
                code: code, challenge: PKCE.challenge(for: verifier), name: name)
            guard !Task.isCancelled else { return }
            connectModel.number = number
            // The code lives 5 minutes.
            let deadline = ContinuousClock.now + .seconds(300)
            waiting: while ContinuousClock.now < deadline {
                try? await Task.sleep(for: .seconds(2))
                guard !Task.isCancelled else { return }
                let answer = await client.finish(code: code, verifier: verifier, cookies: await storedCookies())
                guard !Task.isCancelled else { return }
                switch answer {
                case .waiting: continue
                case .stopped(let text):
                    problem = text
                    break waiting
                case .connected(let cookies):
                    let store = web.webView.configuration.websiteDataStore.httpCookieStore
                    for cookie in cookies { await store.setCookie(cookie) }
                    let state = await checkSite()
                    guard !Task.isCancelled else { return }
                    // No answer is not a no: the code is spent, and the site has its own "Try again".
                    guard state != .signedOut else { break waiting }
                    verifiers.clear()
                    stopConnecting()
                    generation += 1
                    showSite()
                    showWindow()
                    return
                }
            }
        } catch {
            guard !Task.isCancelled else { return }
            problem = error.text
        }
        connecting = nil
        connectModel.busy = false
        connectModel.number = nil
        connectModel.message = problem
    }

    // MARK: Screens

    private func showWeb(_ origin: Origin, isSite: Bool, at url: URL? = nil, page: URL? = nil) {
        web.point(at: origin, isSite: isSite)
        show(.web)
        if let url, url.path() == "/pair" {
            // A pairing link is loaded as it is, once.
            web.webView.load(URLRequest(url: url))
        } else {
            web.loadApp(at: page ?? resume?.page)
        }
        resume = nil
        window.makeFirstResponder(web.webView)
    }

    private func showConnect() {
        web.unload()
        show(.connect)
    }

    private func showUnavailable(_ screen: Shown) {
        web.unload()
        show(screen)
        if case .notRunning = screen { waitForThisMac() }
    }

    /// Opens this Mac's server as soon as it is back, for example after an update restarted it.
    private func waitForThisMac() {
        let current = generation
        let pause = reopening.nextPause()
        Task {
            while true {
                try? await Task.sleep(for: .seconds(pause))
                guard current == generation, case .notRunning = shown else { return }
                let (local, _) = await findLocal()
                guard current == generation, case .notRunning = shown else { return }
                if reopening.opens(local) { return retry() }
            }
        }
    }

    private func retryScreen(_ title: String, _ advice: String?) -> NSView {
        NSHostingView(rootView: RetryScreen(title: title, advice: advice) { [weak self] in self?.retry() })
    }

    @discardableResult
    private func show(_ next: Shown) -> Bool {
        isLooking = next == .loading
        let next = shown.changed(to: next)
        guard next != shown else { return false }
        shown = next
        let view: NSView = switch next {
        case .web: web.webView
        case .connect:
            NSHostingView(rootView: ConnectScreen(
                model: connectModel, paste: { [weak self] in self?.pasteCode() },
                cancel: { [weak self] in self?.stopConnecting() }))
        case .offline: retryScreen("Can't reach MeshRouter", "Check your internet connection.")
        case .notRunning(tooOld: false):
            retryScreen("MeshRouter isn't running on this Mac", "Start it, then try again.")
        case .notRunning(tooOld: true): retryScreen("MeshRouter on this Mac needs an update first.", nil)
        case .nothing, .loading: NSView()
        }
        // The window keeps its size whatever the new view would like.
        let frame = window.frame
        (view as? NSHostingView<ConnectScreen>)?.sizingOptions = []
        (view as? NSHostingView<RetryScreen>)?.sizingOptions = []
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
        switch resume?.window {
        case nil: window.makeKeyAndOrderFront(nil)
        case .open: if NSApp.isActive { window.makeKeyAndOrderFront(nil) } else { window.orderFront(nil) }
        case .closed: break
        case .minimized: window.miniaturize(nil)
        case .fullScreen:
            window.makeKeyAndOrderFront(nil)
            window.toggleFullScreen(nil)
        }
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
        switch shown {
        case .web: web.reload()
        case .offline, .notRunning: if !isLooking { retry() }
        case .nothing, .loading, .connect: break
        }
    }

    @objc private func showAbout() {
        let info = Bundle.main.infoDictionary ?? [:]
        let build = [AppCopy.buildKey, "MeshRouterCommit"].compactMap { info[$0] as? String }
        NSApp.orderFrontStandardAboutPanel(options: [.version: build.joined(separator: ", ")])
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
            item("About MeshRouter", #selector(showAbout), target: self),
            restartItem,
            .separator(),
            item("Connect a Phone…", #selector(connectPhone), target: self),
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
        // Without a site address there is only this Mac.
        let places = site == nil ? [] : [
            item("Show All Computers", #selector(showAllComputers), target: self),
            item("Show This Mac Only", #selector(showThisMacOnly), target: self),
            item("Open Website in Browser", #selector(openWebsite), target: self),
            .separator(),
        ]
        _ = menu("View", [
            item("Reload", #selector(reloadPage), "r", target: self),
            .separator(),
        ] + places + [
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
