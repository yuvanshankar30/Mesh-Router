// The web view and its rules: navigation, new windows, microphone, files, dialogs and downloads.
import AppKit
import WebKit

@MainActor
final class WebController: NSObject {
    let gate: Origin
    let webView: WKWebView

    /// A page of the gate finished loading, or the gate refused one.
    var onPageLoaded: () -> Void = {}
    /// The page cannot be loaded.
    var onLoadFailed: () -> Void = {}
    var openExternal: (URL) -> Void = { NSWorkspace.shared.open($0) }
    /// Where to save a download of this name. Nil asks with a save panel.
    var chooseDestination: ((String) -> URL?)?

    /// Windows a page opened blank and will point somewhere. They are never shown.
    private var popups: [WKWebView] = []
    private var downloads: [ObjectIdentifier: (temporary: URL, destination: URL)] = [:]
    private var crashes: [Date] = []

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
        webView.allowsMagnification = false
        #if DEBUG
        webView.isInspectable = true
        #endif
    }

    func loadApp() {
        webView.load(URLRequest(url: gate.url("/")))
    }

    /// Stops the signed-out page and its sockets.
    func unload() {
        popups.removeAll()
        webView.load(URLRequest(url: URL(string: "about:blank")!))
    }

    func reload() {
        // A file from a computer opened in the window has no way back, so reload the app instead.
        if let url = webView.url, Origin(url: url) == gate, !url.path().hasPrefix("/env/") {
            webView.reload()
        } else {
            loadApp()
        }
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
            wantsDownload: action.shouldPerformDownload)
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
            openExternal(url)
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
        let disposition = http?.value(forHTTPHeaderField: "Content-Disposition")?.lowercased()
        if disposition?.hasPrefix("attachment") == true { return .download }
        if response.isForMainFrame, let status = http?.statusCode, status >= 500 {
            onLoadFailed()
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
        onLoadFailed()
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        guard webView === self.webView else { return discard(webView) }
        // A page that keeps dying must not reload forever.
        crashes = crashes.filter { $0.timeIntervalSinceNow > -60 } + [Date()]
        if crashes.count > 3 { onLoadFailed() } else { loadApp() }
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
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
        if isWeb, Origin(url: url) != gate {
            openExternal(url)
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
        let host = frame.securityOrigin.host
        alert.messageText = host == gate.host ? "MeshRouter" : "A page inside MeshRouter says"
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
            downloadFailed()
        }
    }

    func download(_ download: WKDownload, didFailWithError error: any Error, resumeData: Data?) {
        if downloads.removeValue(forKey: ObjectIdentifier(download)) != nil { downloadFailed() }
    }

    private func downloadFailed() {
        let alert = NSAlert()
        alert.messageText = "The download failed."
        if let window = webView.window { alert.beginSheetModal(for: window) } else { alert.runModal() }
    }
}
