// The web view and its rules: navigation, new windows, microphone, files, dialogs and downloads.
import AppKit
import WebKit

@MainActor
final class WebController: NSObject {
    /// What the window shows: the site, or this Mac's own server.
    private(set) var gate: Origin
    private(set) var isSite = true
    let webView: WKWebView

    /// A page of the gate finished loading, or the gate refused one.
    var onPageLoaded: () -> Void = {}
    /// The page cannot be loaded.
    var onLoadFailed: (_ serverAnswered: Bool) -> Void = { _ in }
    /// The person pressed "Restart now" in the page.
    var onRestart: () -> Void = {}
    /// The site answered with its sign-in page.
    var onSignedOut: () -> Void = {}
    /// This Mac's page has to be opened again, which starts with checking who is listening.
    var onLocalReload: () -> Void = {}
    /// False when no app opens it.
    var openExternal: (URL) -> Bool = { NSWorkspace.shared.open($0) }
    /// Says something went wrong. Nil shows an alert.
    var tell: ((String) -> Void)?
    /// Where to save a download of this name. Nil asks with a save panel.
    var chooseDestination: ((String) -> URL?)?
    /// The folder to open, given where to start. Nil asks with an open panel.
    var chooseFolder: ((URL?) -> URL?)?

    /// Windows a page opened blank and will point somewhere. They are never shown.
    private var popups: [WKWebView] = []
    private var downloads: [ObjectIdentifier: (temporary: URL, destination: URL)] = [:]
    private var crashes: [Date] = []
    private var isPickingFolder = false

    /// The web app asks for a "popup" to move a thread into its own window. There is one window, so
    /// it is told no. WebKit does not pass this word on to the app, so the page has to hear it.
    private static let oneWindow = """
        const open = window.open.bind(window);
        window.open = (url, target, features) => features === "popup" ? null : open(url, target, features);
        """

    init(gate: Origin, dataStore: WKWebsiteDataStore) {
        self.gate = gate
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = dataStore
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
        configuration.preferences.isElementFullscreenEnabled = true
        configuration.userContentController.addUserScript(
            WKUserScript(source: Self.oneWindow, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        webView = WKWebView(frame: .zero, configuration: configuration)
        super.init()
        webView.navigationDelegate = self
        webView.uiDelegate = self
        configuration.userContentController.add(self, name: Self.restartMessage)
        configuration.userContentController.add(self, name: Self.badgeMessage)
        configuration.userContentController.addScriptMessageHandler(
            self, contentWorld: .page, name: Self.pickFolderMessage)
        webView.allowsMagnification = false
        #if DEBUG
        webView.isInspectable = true
        #endif
    }

    func point(at origin: Origin, isSite: Bool) {
        popups.removeAll()
        gate = origin
        self.isSite = isSite
    }

    /// Opens the app, on the page it was on if that is one of the gate's own.
    func loadApp(at page: URL? = nil) {
        webView.load(URLRequest(url: page.flatMap(ownPage) ?? gate.url("/")))
    }

    /// A pairing link holds a token, so it is never a page to come back to.
    private func ownPage(_ url: URL) -> URL? {
        let path = url.path()
        return Origin(url: url) == gate && !path.hasPrefix("/env/") && !path.hasPrefix("/signin/")
            && path != "/pair" ? url : nil
    }

    var page: URL? { webView.url.flatMap(ownPage) }

    // MARK: Restarting (apps/web/src/lib/siteUpdate.ts is the page's side)

    private static let restartMessage = "meshrouterRestart"
    /// apps/web/src/threadNotifications.ts is the page's side.
    private static let badgeMessage = "meshrouterBadge"
    /// apps/web/src/lib/macFolder.ts is the page's side.
    private static let pickFolderMessage = "meshrouterPickFolder"

    /// Asks the page to save, and whether a restart would lose or interrupt anything. A page from
    /// before this question cannot tell, so the answer is no.
    func canRestart() async -> Bool {
        guard downloads.isEmpty, webView.microphoneCaptureState == .none else { return false }
        let answer = try? await webView.callAsyncJavaScript(
            "return window.meshrouterMac?.ready() === true", contentWorld: .page)
        return answer as? Bool == true
    }

    /// Saves the page's work for a restart the person asked for. False while an edited file is unsaved.
    func save() async -> Bool {
        let answer = try? await webView.callAsyncJavaScript(
            "return window.meshrouterMac?.save() !== false", contentWorld: .page)
        return answer as? Bool != false
    }

    func offerRestart() {
        webView.evaluateJavaScript("window.meshrouterMac?.offerRestart(); null") { _, _ in }
    }

    /// "Connect a Phone" from the menu. The page's sidebar listens for it.
    func connectPhone() {
        webView.evaluateJavaScript("window.dispatchEvent(new Event('meshrouter:connect-phone')); null") { _, _ in }
    }

    /// Stops the signed-out page and its sockets.
    func unload() {
        popups.removeAll()
        // The next page counts again.
        NSApp.dockTile.badgeLabel = nil
        webView.load(URLRequest(url: URL(string: "about:blank")!))
    }

    func reload() {
        guard isSite else { return onLocalReload() }
        // A file from a computer opened in the window has no way back, so reload the app instead.
        if page != nil {
            webView.reload()
        } else {
            loadApp()
        }
    }

    private func openOutside(_ url: URL) {
        if !openExternal(url) { say("No app on this Mac opens that link.") }
    }

    private func say(_ message: String) {
        if let tell { return tell(message) }
        let alert = NSAlert()
        alert.messageText = message
        if let window = webView.window { alert.beginSheetModal(for: window) } else { alert.runModal() }
    }

    /// Whether the gate's own page asked, not a page framed in it. Only for app links: a load the
    /// app itself starts has no source frame.
    private func isAppLink(_ url: URL, from action: WKNavigationAction) -> Bool {
        guard appLinkSchemes.contains(url.scheme?.lowercased() ?? "") else { return false }
        let source = action.sourceFrame.securityOrigin
        return action.sourceFrame.isMainFrame
            && Origin(scheme: source.protocol, host: source.host, port: source.port) == gate
    }

    private func discard(_ popup: WKWebView) {
        popup.stopLoading()
        popups.removeAll { $0 === popup }
    }
}

// MARK: - Navigation

extension WebController: WKNavigationDelegate {
    func webView(
        _ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
        preferences: WKWebpagePreferences
    ) async -> (WKNavigationActionPolicy, WKWebpagePreferences) {
        guard let url = action.request.url else { return (.cancel, preferences) }
        let decision = navigationDecision(
            url: url, gate: gate,
            isMainFrame: action.targetFrame?.isMainFrame ?? false,
            newWindow: action.targetFrame == nil,
            wantsDownload: action.shouldPerformDownload,
            fromGatePage: isAppLink(url, from: action), isSite: isSite)
        let isPopup = webView !== self.webView
        switch decision {
        case .allow:
            // A blank window that now has somewhere to go on the gate goes there in this window.
            if isPopup, action.targetFrame?.isMainFrame == true, url.scheme != "about" {
                discard(webView)
                openOnGate(url)
                return (.cancel, preferences)
            }
            return (.allow, preferences)
        case .download:
            return (.download, preferences)
        case .openExternal:
            openOutside(url)
            if isPopup { discard(webView) }
            return (.cancel, preferences)
        case .refuse:
            return (.cancel, preferences)
        }
    }

    func webView(
        _ webView: WKWebView, decidePolicyFor response: WKNavigationResponse
    ) async -> WKNavigationResponsePolicy {
        let http = response.response as? HTTPURLResponse
        // The gate marks its sign-in page, so it is stopped before anything is drawn.
        if isSite, response.isForMainFrame, let http, let url = http.url, Origin(url: url) == gate,
           http.value(forHTTPHeaderField: "x-meshrouter-signin") == "1" {
            if webView === self.webView { onSignedOut() }
            return .cancel
        }
        let disposition = http?.value(forHTTPHeaderField: "Content-Disposition")?.lowercased()
        if disposition?.hasPrefix("attachment") == true { return .download }
        if response.isForMainFrame, let http, http.statusCode >= 500 {
            // A computer that is off is not the gate being out of reach, so the app stays.
            if http.url?.path().hasPrefix("/env/") == true {
                say(problem(with: http, otherwise: "That page didn't load.") ?? "")
            } else {
                onLoadFailed(true)
            }
            return .cancel
        }
        return response.canShowMIMEType ? .allow : .download
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard webView === self.webView, let url = webView.url, Origin(url: url) == gate else { return }
        onPageLoaded()
    }

    func webView(
        _ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!,
        withError error: any Error
    ) {
        guard webView === self.webView else { return }
        let error = error as NSError
        // Cancelled, or turned into a download.
        if error.domain == NSURLErrorDomain, error.code == NSURLErrorCancelled { return }
        if error.domain == "WebKitErrorDomain", error.code == 102 { return }
        onLoadFailed(false)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        guard webView === self.webView else { return discard(webView) }
        // A page that keeps dying must not reload forever.
        crashes = crashes.filter { $0.timeIntervalSinceNow > -60 } + [Date()]
        if crashes.count > 3 { onLoadFailed(true) } else if isSite { loadApp() } else { onLocalReload() }
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }
}

extension WebController: WKScriptMessageHandler {
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard isFromGatePage(message) else { return }
        switch message.name {
        case Self.restartMessage: onRestart()
        case Self.badgeMessage:
            // How many chats need the person.
            NSApp.dockTile.badgeLabel = (message.body as? Int).flatMap { $0 > 0 ? String($0) : nil }
        default: break
        }
    }

    /// Whether the window's own page sent it, not a page framed in it or one from elsewhere.
    private func isFromGatePage(_ message: WKScriptMessage) -> Bool {
        let frame = message.frameInfo.securityOrigin
        return message.webView === webView && message.frameInfo.isMainFrame
            && Origin(scheme: frame.protocol, host: frame.host, port: frame.port) == gate
    }
}

extension WebController: WKScriptMessageHandlerWithReply {
    /// Answers with the chosen folder's path, or null. Only this Mac's own server gets one: a path
    /// here means nothing to the website, whose computers are elsewhere.
    func userContentController(
        _ controller: WKUserContentController, didReceive message: WKScriptMessage
    ) async -> (Any?, String?) {
        guard message.name == Self.pickFolderMessage, !isSite, isFromGatePage(message) else {
            return (nil, "Not available here.")
        }
        guard !isPickingFolder else { return (NSNull(), nil) }
        isPickingFolder = true
        defer { isPickingFolder = false }
        let start = (message.body as? String).map {
            URL(filePath: ($0 as NSString).expandingTildeInPath, directoryHint: .isDirectory)
        }
        let folder = if let chooseFolder { chooseFolder(start) } else { await askForFolder(start) }
        // Without the slash a folder URL ends in, which would hide a space at the end of its name.
        return (folder?.path ?? NSNull(), nil)
    }

    private func askForFolder(_ start: URL?) async -> URL? {
        let panel = NSOpenPanel()
        panel.canChooseFiles = false
        panel.canChooseDirectories = true
        panel.canCreateDirectories = true
        panel.prompt = "Open"
        panel.directoryURL = start
        return await present(panel) == .OK ? panel.url : nil
    }
}

// MARK: - New windows, permissions and dialogs

extension WebController: WKUIDelegate {
    func webView(
        _ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
        for action: WKNavigationAction, windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        let url = action.request.url
        let address = url?.absoluteString ?? ""
        if address.isEmpty || address == "about:blank" {
            if popups.count >= 4 { return nil }
            let popup = WKWebView(frame: .zero, configuration: configuration)
            popup.navigationDelegate = self
            popup.uiDelegate = self
            popups.append(popup)
            return popup
        }
        guard let url else { return nil }
        let isWeb = url.scheme == "http" || url.scheme == "https"
        if isWeb ? Origin(url: url) != gate : isAppLink(url, from: action) {
            openOutside(url)
        } else if isWeb, isSite, isSignInPage(url) {
            openOutside(url)
        } else if isWeb {
            openOnGate(url)
        } else if url.scheme == "blob" {
            webView.startDownload(using: action.request) { $0.delegate = self }
        }
        return nil
    }

    /// A gate address meant for another window: a computer's file is saved, a page is shown here.
    private func openOnGate(_ url: URL) {
        guard Origin(url: url) == gate else {
            webView.startDownload(using: URLRequest(url: url)) { $0.delegate = self }
            return
        }
        if url.path().hasPrefix("/env/") {
            webView.startDownload(using: URLRequest(url: url)) { $0.delegate = self }
        } else {
            webView.load(URLRequest(url: url))
        }
    }

    func webViewDidClose(_ webView: WKWebView) {
        discard(webView)
    }

    func webView(
        _ webView: WKWebView, decideMediaCapturePermissionsFor origin: WKSecurityOrigin,
        initiatedBy frame: WKFrameInfo, type: WKMediaCaptureType
    ) async -> WKPermissionDecision {
        let allowed = allowsCapture(
            origin: Origin(scheme: origin.protocol, host: origin.host, port: origin.port),
            frameOrigin: Origin(
                scheme: frame.securityOrigin.protocol, host: frame.securityOrigin.host,
                port: frame.securityOrigin.port),
            microphoneOnly: type == .microphone, gate: gate)
        return allowed ? .grant : .deny
    }

    func webView(
        _ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
        initiatedByFrame frame: WKFrameInfo
    ) async -> [URL]? {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.canChooseFiles = true
        return await present(panel) == .OK ? panel.urls : nil
    }

    func webView(
        _ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo
    ) async {
        _ = await ask(message, buttons: ["OK"], from: frame)
    }

    func webView(
        _ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo
    ) async -> Bool {
        await ask(message, buttons: ["OK", "Cancel"], from: frame) == .alertFirstButtonReturn
    }

    func webView(
        _ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String,
        defaultText: String?, initiatedByFrame frame: WKFrameInfo
    ) async -> String? {
        let field = NSTextField(string: defaultText ?? "")
        field.frame = NSRect(x: 0, y: 0, width: 260, height: 24)
        let response = await ask(prompt, buttons: ["OK", "Cancel"], from: frame, accessory: field)
        return response == .alertFirstButtonReturn ? field.stringValue : nil
    }

    private func ask(
        _ message: String, buttons: [String], from frame: WKFrameInfo, accessory: NSView? = nil
    ) async -> NSApplication.ModalResponse {
        let alert = NSAlert()
        // Name whoever else is asking, so a framed page cannot pose as the app.
        let origin = frame.securityOrigin
        alert.messageText = dialogTitle(
            from: Origin(scheme: origin.protocol, host: origin.host, port: origin.port), gate: gate)
        alert.informativeText = message
        alert.accessoryView = accessory
        buttons.forEach { alert.addButton(withTitle: $0) }
        if let accessory { alert.window.initialFirstResponder = accessory }
        guard let window = webView.window else { return alert.runModal() }
        return await alert.beginSheetModal(for: window)
    }

    private func present(_ panel: NSSavePanel) async -> NSApplication.ModalResponse {
        guard let window = webView.window else { return panel.runModal() }
        return await panel.beginSheetModal(for: window)
    }
}

// MARK: - Downloads

extension WebController: WKDownloadDelegate {
    func download(
        _ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String
    ) async -> URL? {
        if let problem = problem(with: response, otherwise: Self.downloadFailed) {
            say(problem)
            return nil
        }
        let chosen = if let chooseDestination {
            chooseDestination(suggestedFilename)
        } else {
            await askWhereToSave(suggestedFilename)
        }
        guard let destination = chosen else { return nil }
        // Downloads go to a temporary place first, so a failed one leaves a replaced file alone.
        guard let folder = try? FileManager.default.url(
            for: .itemReplacementDirectory, in: .userDomainMask, appropriateFor: destination, create: true)
        else { return nil }
        let temporary = folder.appending(path: destination.lastPathComponent)
        downloads[ObjectIdentifier(download)] = (temporary, destination)
        return temporary
    }

    private func askWhereToSave(_ name: String) async -> URL? {
        let panel = NSSavePanel()
        panel.directoryURL = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first
        panel.nameFieldStringValue = name
        panel.canCreateDirectories = true
        return await present(panel) == .OK ? panel.url : nil
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let files = downloads.removeValue(forKey: ObjectIdentifier(download)) else { return }
        do {
            _ = try FileManager.default.replaceItemAt(files.destination, withItemAt: files.temporary)
            // Bounces the Downloads folder in the Dock.
            DistributedNotificationCenter.default().post(
                name: Notification.Name("com.apple.DownloadFileFinished"), object: files.destination.path())
        } catch {
            say(Self.downloadFailed)
        }
    }

    func download(_ download: WKDownload, didFailWithError error: any Error, resumeData: Data?) {
        if downloads.removeValue(forKey: ObjectIdentifier(download)) != nil { say(Self.downloadFailed) }
    }

    private static let downloadFailed = "The download failed."
}
