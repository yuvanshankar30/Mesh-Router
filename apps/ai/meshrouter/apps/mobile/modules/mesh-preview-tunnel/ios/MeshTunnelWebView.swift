import ExpoModulesCore
import Network
import WebKit

/// A webview whose loopback is another environment's: `localhost` requests go to a SOCKS
/// listener in this process, which carries each connection over the environment's tunnel.
final class MeshTunnelWebView: ExpoView, WKNavigationDelegate, WKUIDelegate {
  let onAccessRequest = EventDispatcher()
  let onNavigationChange = EventDispatcher()
  let onLoadError = EventDispatcher()
  let onPageScroll = EventDispatcher()

  private var webView: WKWebView?
  private var proxyPort: UInt16?
  private var environmentId: String?
  private var pendingUrl: String?
  private var requestedUrl: URL?
  /// A link that failed before its page committed leaves the old page current, so retry it.
  private var failedUrl: URL?
  private var observations: [NSKeyValueObservation] = []
  private var reportedScrollY: CGFloat = 0
  private var scrolledDistance: CGFloat = 0
  private var lastOffsetY: CGFloat = 0
  private var topInset: CGFloat = 0
  private var keyboardShown = false
  private var reportedProgress: Double = 0
  private var lastCrash: Date?
  /// Whether the load under way, or the last one, got as far as showing its page.
  private var committed = false

  /// JavaScript remounts the view for another environment, so only the first one counts.
  func setEnvironment(_ environmentId: String) {
    guard self.environmentId == nil else { return }
    self.environmentId = environmentId
    MeshEnvironmentProxy.forEnvironment(environmentId).attach(self) { [weak self] port in
      self?.proxyPort = port
      self?.attachWebView()
    }
  }

  private func attachWebView() {
    guard webView == nil, let proxyPort, let environmentId else { return }
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = MeshEnvironmentProxy.forEnvironment(environmentId)
      .store(proxyPort: proxyPort)
    let webView = WKWebView(frame: bounds, configuration: configuration)
    webView.navigationDelegate = self
    webView.uiDelegate = self
    webView.allowsBackForwardNavigationGestures = true
    // The page scrolls under the browser bar, like Safari; `topInset` keeps its top clear.
    webView.scrollView.contentInsetAdjustmentBehavior = .never
    webView.isOpaque = false
    applyTopInset(to: webView)
    webView.isInspectable = true
    addSubview(webView)
    self.webView = webView
    observations = [
      webView.observe(\.url) { [weak self] _, _ in self?.reportNavigation() },
      webView.observe(\.title) { [weak self] _, _ in self?.reportNavigation() },
      webView.observe(\.isLoading) { [weak self] _, _ in self?.reportNavigation() },
      webView.observe(\.estimatedProgress) { [weak self] webView, _ in
        guard let self,
          MeshPreviewUrls.progressStep(webView.estimatedProgress) != self.reportedProgress
        else { return }
        self.reportNavigation()
      },
      webView.observe(\.canGoBack) { [weak self] _, _ in self?.reportNavigation() },
      webView.observe(\.canGoForward) { [weak self] _, _ in self?.reportNavigation() },
      webView.observe(\.themeColor) { [weak self] _, _ in self?.reportNavigation() },
      webView.observe(\.underPageBackgroundColor) { [weak self] _, _ in self?.reportNavigation() },
      webView.scrollView.observe(\.contentOffset) { [weak self] scrollView, _ in
        self?.reportScroll(scrollView)
      },
    ]
    for name in [
      UIResponder.keyboardWillShowNotification, UIResponder.keyboardWillHideNotification,
    ] {
      NotificationCenter.default.addObserver(
        self, selector: #selector(keyboardChanged(_:)), name: name, object: nil)
    }
    if let pendingUrl { load(pendingUrl) }
  }

  /// WebKit makes room for the keyboard itself, so the home indicator's room goes away with it.
  @objc private func keyboardChanged(_ notification: Notification) {
    keyboardShown = notification.name == UIResponder.keyboardWillShowNotification
    if let webView { applyBottomInsets(to: webView) }
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    webView?.frame = bounds
    if let webView { applyBottomInsets(to: webView) }
  }

  override func safeAreaInsetsDidChange() {
    super.safeAreaInsetsDidChange()
    if let webView { applyBottomInsets(to: webView) }
  }

  /// The end of a page rests above the home indicator, and the scroll indicator runs from under
  /// the bar to there.
  private func applyBottomInsets(to webView: WKWebView) {
    let bottom = keyboardShown ? 0 : safeAreaInsets.bottom
    if webView.scrollView.contentInset.bottom != bottom {
      webView.scrollView.contentInset.bottom = bottom
    }
    let insets = UIEdgeInsets(top: topInset, left: 0, bottom: safeAreaInsets.bottom, right: 0)
    if webView.scrollView.verticalScrollIndicatorInsets != insets {
      webView.scrollView.verticalScrollIndicatorInsets = insets
    }
  }

  func load(_ url: String) {
    guard let webView else {
      pendingUrl = url
      return
    }
    pendingUrl = nil
    guard let target = URL(string: url).map(MeshLoopback.standIn), webView.url != target else {
      return
    }
    failedUrl = nil
    requestedUrl = target
    webView.load(URLRequest(url: target))
  }

  /// Opens `url`, even when it is the address already showing.
  func navigate(_ url: String) {
    guard let webView else {
      pendingUrl = url
      return
    }
    guard let target = URL(string: url).map(MeshLoopback.standIn) else { return }
    failedUrl = nil
    requestedUrl = target
    webView.load(URLRequest(url: target))
  }

  func setTopInset(_ inset: CGFloat) {
    guard inset != topInset else { return }
    topInset = inset
    if let webView { applyTopInset(to: webView) }
  }

  /// A page resting at its top stays there when the bar grows or shrinks.
  private func applyTopInset(to webView: WKWebView) {
    let scrollView = webView.scrollView
    let atTop = scrollView.contentOffset.y <= -scrollView.contentInset.top + 1
    scrollView.contentInset.top = topInset
    applyBottomInsets(to: webView)
    if atTop { scrollView.contentOffset.y = -topInset }
  }

  func goBack() { webView?.goBack() }
  func goForward() { webView?.goForward() }
  func stopLoading() { webView?.stopLoading() }
  // After a failed load the webview may show no page or the previous one, so retry what failed.
  func reload() {
    guard let environmentId else { return reloadPage() }
    MeshEnvironmentProxy.forEnvironment(environmentId).ensureListening { [weak self] _ in
      self?.reloadPage()
    }
  }

  private func reloadPage() {
    guard let webView else { return }
    if let target = failedUrl ?? (webView.url == nil ? requestedUrl : nil) {
      // Stopping a retry before commit still leaves the previous page current.
      webView.load(URLRequest(url: target))
    } else {
      webView.reload()
    }
  }

  /// Reports how far the user has scrolled, in steps, enough for the bar to follow its direction.
  private func reportScroll(_ scrollView: UIScrollView) {
    // Rubber-banding past either end isn't scrolling, or the bounce back would flip the bar.
    let top = -scrollView.adjustedContentInset.top
    let bottom = max(
      top,
      scrollView.contentSize.height - scrollView.bounds.height
        + scrollView.adjustedContentInset.bottom
    )
    let offset = min(max(scrollView.contentOffset.y, top), bottom)
    defer { lastOffsetY = offset }
    // WebKit's own offset changes while loading aren't the user scrolling.
    let userScrolling = scrollView.isTracking || scrollView.isDragging || scrollView.isDecelerating
    if userScrolling { scrolledDistance = max(0, scrolledDistance + offset - lastOffsetY) }
    if offset <= top + 1 { scrolledDistance = 0 }
    let y = scrolledDistance
    guard abs(y - reportedScrollY) >= 24 || (y == 0 && reportedScrollY != 0) else { return }
    reportedScrollY = y
    onPageScroll(["y": y])
  }

  /// `finished` marks a page that loaded well, which is what takes an error cover away.
  private func reportNavigation(finished: Bool = false) {
    guard let webView else { return }
    reportedProgress = MeshPreviewUrls.progressStep(webView.estimatedProgress)
    onNavigationChange([
      "url": webView.url.map(MeshLoopback.shown)?.absoluteString ?? "",
      "title": webView.title ?? "",
      "loading": webView.isLoading,
      "progress": reportedProgress,
      "finished": finished,
      "committed": committed,
      "canGoBack": webView.canGoBack,
      "canGoForward": webView.canGoForward,
      // What Safari tints its bar with: the page's theme-color, else its background.
      "pageColor": Self.hex(webView.themeColor ?? webView.underPageBackgroundColor) ?? "",
    ])
  }

  private static func hex(_ color: UIColor?) -> String? {
    var (red, green, blue, alpha): (CGFloat, CGFloat, CGFloat, CGFloat) = (0, 0, 0, 0)
    guard let color, color.getRed(&red, green: &green, blue: &blue, alpha: &alpha), alpha > 0
    else { return nil }
    let byte = { (value: CGFloat) in Int((min(max(value, 0), 1) * 255).rounded()) }
    return String(format: "#%02x%02x%02x", byte(red), byte(green), byte(blue))
  }

  func webView(
    _ webView: WKWebView,
    didFailProvisionalNavigation navigation: WKNavigation!,
    withError error: Error
  ) {
    let nsError = error as NSError
    if !MeshPreviewUrls.isCancellation(domain: nsError.domain, code: nsError.code) {
      let failing = nsError.userInfo[NSURLErrorFailingURLStringErrorKey] as? String
      failedUrl = failing.flatMap(URL.init(string:)) ?? requestedUrl
    }
    reportError(error)
  }

  private static let allowedSchemes: Set<String> = ["http", "https", "about", "data", "blob"]

  /// Links and redirects to loopback go to the stand-in host, which is the one the proxy carries.
  func webView(
    _ webView: WKWebView,
    decidePolicyFor navigationAction: WKNavigationAction,
    decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void
  ) {
    guard let url = navigationAction.request.url, let scheme = url.scheme?.lowercased() else {
      return decisionHandler(.cancel)
    }
    if MeshPreviewUrls.opensAnotherApp(url) {
      // Only a tapped link leaves this app; a page cannot send the person away by itself.
      if navigationAction.navigationType == .linkActivated { UIApplication.shared.open(url) }
      return decisionHandler(.cancel)
    }
    guard Self.allowedSchemes.contains(scheme) else { return decisionHandler(.cancel) }
    guard navigationAction.targetFrame?.isMainFrame ?? true else { return decisionHandler(.allow) }
    if navigationAction.navigationType == .linkActivated || navigationAction.navigationType == .backForward {
      failedUrl = nil
    }
    var target = MeshLoopback.standIn(url)
    if target == url {
      // A form's body cannot be rewritten, so only a plain visit is.
      guard navigationAction.request.httpMethod ?? "GET" == "GET",
        let restored = MeshPreviewUrls.restoringLocalhost(url)
      else { return decisionHandler(.allow) }
      target = restored
    }
    decisionHandler(.cancel)
    // The same request at the new address, so a form keeps its method, headers and body.
    var request = navigationAction.request
    request.url = target
    requestedUrl = target
    webView.load(request)
  }

  func webView(
    _ webView: WKWebView,
    decidePolicyFor navigationResponse: WKNavigationResponse,
    decisionHandler: @escaping @MainActor @Sendable (WKNavigationResponsePolicy) -> Void
  ) {
    if navigationResponse.canShowMIMEType { return decisionHandler(.allow) }
    decisionHandler(.cancel)
    guard navigationResponse.isForMainFrame else { return }
    onLoadError([
      "code": 0,
      "description": "",
      "url": navigationResponse.response.url.map(MeshLoopback.shown)?.absoluteString ?? "",
      "cause": "download",
    ])
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    let now = Date()
    let reloads = MeshPreviewUrls.reloadsAfterCrash(last: lastCrash, now: now)
    lastCrash = now
    committed = false
    if reloads { return reload() }
    onLoadError([
      "code": 0,
      "description": "",
      "url": webView.url.map(MeshLoopback.shown)?.absoluteString ?? "",
      "cause": "crashed",
    ])
  }

  /// A link or script that asks for a new window opens here: there is only this one.
  func webView(
    _ webView: WKWebView,
    createWebViewWith configuration: WKWebViewConfiguration,
    for navigationAction: WKNavigationAction,
    windowFeatures: WKWindowFeatures
  ) -> WKWebView? {
    if MeshPreviewUrls.isWeb(navigationAction.request.url) { webView.load(navigationAction.request) }
    return nil
  }

  func webView(
    _ webView: WKWebView,
    runJavaScriptAlertPanelWithMessage message: String,
    initiatedByFrame frame: WKFrameInfo,
    completionHandler: @escaping @MainActor @Sendable () -> Void
  ) {
    let reply = MeshPanelReply<Bool>(unanswered: false) { _ in completionHandler() }
    let alert = panel(from: frame, message: message)
    alert.addAction(
      UIAlertAction(title: Self.systemText("OK"), style: .default) { _ in reply.send(true) })
    show(alert)
  }

  func webView(
    _ webView: WKWebView,
    runJavaScriptConfirmPanelWithMessage message: String,
    initiatedByFrame frame: WKFrameInfo,
    completionHandler: @escaping @MainActor @Sendable (Bool) -> Void
  ) {
    let reply = MeshPanelReply<Bool>(unanswered: false, completionHandler)
    let alert = panel(from: frame, message: message)
    alert.addAction(
      UIAlertAction(title: Self.systemText("Cancel"), style: .cancel) { _ in reply.send(false) })
    alert.addAction(
      UIAlertAction(title: Self.systemText("OK"), style: .default) { _ in reply.send(true) })
    show(alert)
  }

  func webView(
    _ webView: WKWebView,
    runJavaScriptTextInputPanelWithPrompt prompt: String,
    defaultText: String?,
    initiatedByFrame frame: WKFrameInfo,
    completionHandler: @escaping @MainActor @Sendable (String?) -> Void
  ) {
    let reply = MeshPanelReply<String?>(unanswered: nil, completionHandler)
    let alert = panel(from: frame, message: prompt)
    alert.addTextField { $0.text = defaultText }
    alert.addAction(
      UIAlertAction(title: Self.systemText("Cancel"), style: .cancel) { _ in reply.send(nil) })
    alert.addAction(
      UIAlertAction(title: Self.systemText("OK"), style: .default) { [weak alert] _ in
        reply.send(alert?.textFields?.first?.text ?? "")
      })
    show(alert)
  }

  private func panel(from frame: WKFrameInfo, message: String) -> UIAlertController {
    UIAlertController(
      title: MeshPreviewUrls.panelTitle(host: frame.securityOrigin.host),
      message: message,
      preferredStyle: .alert
    )
  }

  /// With nowhere to show it the alert is dropped, which answers the page at once.
  private func show(_ alert: UIAlertController) {
    var presenter = window?.rootViewController
    while let next = presenter?.presentedViewController, !next.isBeingDismissed { presenter = next }
    presenter?.present(alert, animated: true)
  }

  /// The button words iOS already has in the person's language.
  private static func systemText(_ key: String) -> String {
    Bundle(for: UIAlertController.self).localizedString(forKey: key, value: key, table: nil)
  }

  func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
    committed = false
  }

  func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
    failedUrl = nil
    committed = true
    // Clear until now, so the app's sheet shows rather than a white flash. From here a page
    // without its own colours needs white under its black text, also in dark mode.
    webView.isOpaque = true
    webView.backgroundColor = .white
    reportNavigation()
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    reportNavigation(finished: true)
  }

  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
    reportError(error)
  }

  private func reportError(_ error: Error) {
    let error = error as NSError
    if MeshPreviewUrls.isCancellation(domain: error.domain, code: error.code) { return }
    committed = false
    let failingUrl = (error.userInfo[NSURLErrorFailingURLStringErrorKey] as? String)
      .flatMap(URL.init(string:)).map(MeshLoopback.shown)?.absoluteString
    onLoadError([
      "code": error.code,
      "description": error.localizedDescription,
      "url": failingUrl ?? "",
      "debug": "\(error.domain) \(error.code), port \(proxyPort.map(String.init) ?? "none"), " + MeshTunnelDiagnostics.shared.summary,
      "cause": environmentId
        .flatMap { MeshEnvironmentProxy.forEnvironment($0).lastFailure?.rawValue } ?? "",
    ])
  }
}

/// Each environment keeps one listener on one port for the app's life, restarted there if iOS tore
/// it down, and one in-memory data store pointed at it, so cookies survive closing or maximizing a
/// page and never reach another environment's pages. A store saved on disk kept an old launch's
/// proxy port on devices. Access requests go to the newest live view. Main thread only.
private final class MeshEnvironmentProxy {
  nonisolated(unsafe) private static var proxies: [String: MeshEnvironmentProxy] = [:]

  nonisolated(unsafe) private static var foregroundObserver: NSObjectProtocol?

  static func forEnvironment(_ environmentId: String) -> MeshEnvironmentProxy {
    if let proxy = proxies[environmentId] { return proxy }
    // A real device can drop listening sockets while the app is suspended; the simulator never does.
    foregroundObserver = foregroundObserver ?? NotificationCenter.default.addObserver(
      forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main
    ) { _ in
      for proxy in proxies.values { proxy.ensureListening { _ in } }
    }
    let proxy = MeshEnvironmentProxy()
    proxies[environmentId] = proxy
    return proxy
  }

  private var views: [WeakView] = []
  private var listener: MeshSocksListener?
  private var port: UInt16?
  private var waiting: [(UInt16) -> Void] = []
  private var dataStore: WKWebsiteDataStore?
  /// Kept for the app's life, like the port: the data store holds both.
  private let password = UUID().uuidString

  func store(proxyPort: UInt16) -> WKWebsiteDataStore {
    if let dataStore { return dataStore }
    let store = WKWebsiteDataStore.nonPersistent()
    var proxy = ProxyConfiguration(
      socksv5Proxy: .hostPort(host: "127.0.0.1", port: NWEndpoint.Port(rawValue: proxyPort)!)
    )
    // Only the stand-in host belongs to the environment; everything else loads directly.
    proxy.matchDomains = [MeshLoopback.standInHost]
    proxy.allowFailover = false
    proxy.applyCredential(username: MeshSocksListener.username, password: password)
    store.proxyConfigurations = [proxy]
    dataStore = store
    return store
  }

  func attach(_ view: MeshTunnelWebView, onReady: @escaping (UInt16) -> Void) {
    views = views.filter { $0.view != nil } + [WeakView(view: view)]
    ensureListening(onReady)
  }

  /// Starts the listener, or restarts it on its port if iOS tore it down.
  func ensureListening(_ onReady: @escaping (UInt16) -> Void) {
    if let port, listener?.isListening == true { return onReady(port) }
    waiting.append(onReady)
    guard waiting.count == 1 else { return }
    startListener(attempt: 0)
  }

  private func startListener(attempt: Int) {
    listener?.stop()
    let listener = MeshSocksListener(password: password) { [weak self] port, completion in
      MeshTunnelAccess.shared.request(
        ask: { requestId in
          DispatchQueue.main.async {
            guard let view = self?.views.last(where: { $0.view != nil })?.view else {
              return MeshTunnelAccess.shared.resolve(requestId: requestId, url: nil)
            }
            view.onAccessRequest(["requestId": requestId, "port": Int(port)])
          }
        },
        completion: completion
      )
    }
    self.listener = listener
    listener.start(
      port: port,
      onReady: { [weak self] port in DispatchQueue.main.async { self?.ready(port) } },
      onFailed: { [weak self, weak listener] in
        DispatchQueue.main.async {
          guard let self, let listener, self.listener === listener else { return }
          if self.waiting.isEmpty { return self.ensureListening { _ in } }
          // Startup failed before it was ready: try again shortly, then give the waiters up so
          // a later reload starts over instead of queueing behind a listener that never came.
          guard attempt < 4 else {
            self.listener = nil
            self.waiting = []
            return
          }
          DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
            guard self.listener === listener, !self.waiting.isEmpty else { return }
            self.startListener(attempt: attempt + 1)
          }
        }
      }
    )
  }

  var lastFailure: MeshTunnelFailure? { listener?.lastFailure }

  private func ready(_ port: UInt16) {
    self.port = port
    let waiting = self.waiting
    self.waiting = []
    for onReady in waiting { onReady(port) }
  }
}

/// WebKit crashes the app when a page's panel is never answered, so one that goes away without
/// a button press answers itself.
@MainActor
private final class MeshPanelReply<Value: Sendable> {
  private var handler: (@MainActor @Sendable (Value) -> Void)?
  private let unanswered: Value

  init(unanswered: Value, _ handler: @escaping @MainActor @Sendable (Value) -> Void) {
    self.unanswered = unanswered
    self.handler = handler
  }

  func send(_ value: Value) {
    handler?(value)
    handler = nil
  }

  deinit {
    guard let handler else { return }
    let value = unanswered
    Task { @MainActor in handler(value) }
  }
}

private struct WeakView {
  weak var view: MeshTunnelWebView?
}
