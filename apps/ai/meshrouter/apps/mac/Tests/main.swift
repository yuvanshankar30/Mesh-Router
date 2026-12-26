import AppKit
import WebKit

var failures = 0
var checks = 0

@MainActor func check(_ condition: Bool, _ name: String, line: Int = #line) {
    checks += 1
    if !condition {
        failures += 1
        print("FAIL line \(line): \(name)")
    }
}

func url(_ text: String) -> URL { URL(string: text)! }

let address = "https://ai.kite.example"
let gate = Origin(url: url(address))!

// Gate address
#if DEBUG
check(Gate.origin(environment: ["MESHROUTER_GATE_URL": "http://127.0.0.1:47890"], live: address)?.string == "http://127.0.0.1:47890", "debug override")
check(Gate.origin(environment: ["MESHROUTER_GATE_URL": "file:///tmp/x"], live: address) == gate, "bad override ignored")
#else
check(Gate.origin(environment: ["MESHROUTER_GATE_URL": "http://127.0.0.1:47890"], live: address) == gate, "release ignores override")
#endif
check(Gate.origin(environment: [:], live: address) == gate, "built-in gate")
check(Gate.origin(environment: [:], live: nil) == nil, "no gate without an address")
check(Origin(url: url("https://AI.kite.example:443/x")) == gate, "case and default port")
check(Origin(url: url("https://user@ai.kite.example/")) == nil, "no user info")
check(gate.string == "https://ai.kite.example", "origin string")

// PKCE, RFC 7636 appendix B
check(PKCE.challenge(for: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk") == "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM", "challenge")
let verifier = PKCE.verifier()
let shape = #"^[A-Za-z0-9_-]{43}$"#
check(verifier.range(of: shape, options: .regularExpression) != nil, "verifier shape the gate accepts")
check(PKCE.challenge(for: verifier).range(of: shape, options: .regularExpression) != nil, "challenge shape")
check(PKCE.verifier() != verifier, "verifiers differ")

// Callback
check(SignInCallback.code(from: url("meshrouter://signin?code=abc_-1")) == "abc_-1", "callback")
for bad in [
    "meshrouter://other?code=a", "https://signin?code=a", "meshrouter://signin", "meshrouter://signin?code=",
    "meshrouter:signin?code=a", "meshrouter://signin.example.com?code=a",
] {
    check(SignInCallback.code(from: url(bad)) == nil, "refused callback \(bad)")
}

// Navigation
func decide(_ text: String, main: Bool = true, new: Bool = false, download: Bool = false) -> NavigationDecision {
    navigationDecision(url: url(text), gate: gate, isMainFrame: main, newWindow: new, wantsDownload: download)
}
check(decide("https://ai.kite.example/c/1?x=2") == .allow, "gate page")
check(decide("about:blank") == .allow, "blank")
check(decide("blob:https://ai.kite.example/1234") == .allow, "gate blob")
for other in [
    "https://example.com/", "http://ai.kite.example/", "https://ai.kite.example:8443/",
    "https://ai.kite.example.evil.example/", "https://ai.kite.example@evil.example/", "https://kite.example/",
] {
    check(decide(other) == .openExternal, "external \(other)")
}
for refused in ["file:///etc/passwd", "mailto:a@b.c", "javascript:alert(1)", "data:text/html,x", "meshrouter://signin?code=a", "blob:https://example.com/1"] {
    check(decide(refused) == .refuse, "refused \(refused)")
}
check(decide("blob:https://ai.kite.example/1", download: true) == .download, "blob download")
check(decide("data:text/plain,x", download: true) == .download, "data download")
check(decide("https://ai.kite.example/env/mac/f", download: true) == .download, "gate download")
check(decide("https://example.com/f", download: true) == .openExternal, "external download")
check(decide("file:///etc/passwd", download: true) == .refuse, "file download")
check(decide("about:srcdoc", main: false) == .allow, "frame srcdoc")
check(decide("tel:1", main: false) == .refuse, "frame scheme")
check(decide("https://example.com/", main: false, new: true) == .allow, "new window decided later")
check(decide("file:///x", main: false, new: true) == .refuse, "new window scheme")

// Microphone
let other = Origin(url: url("https://example.com"))
check(allowsCapture(origin: gate, frameOrigin: gate, microphoneOnly: true, gate: gate), "mic")
check(!allowsCapture(origin: gate, frameOrigin: gate, microphoneOnly: false, gate: gate), "camera")
check(!allowsCapture(origin: other, frameOrigin: other, microphoneOnly: true, gate: gate), "other origin")
check(!allowsCapture(origin: gate, frameOrigin: other, microphoneOnly: true, gate: gate), "other frame")
check(!allowsCapture(origin: gate, frameOrigin: nil, microphoneOnly: true, gate: gate), "sandboxed frame")
check(Origin(scheme: "https", host: "ai.kite.example", port: 0) == gate, "WebKit port 0")
check(Origin(scheme: "", host: "", port: 0) == nil, "opaque origin")

// Session cookie, with made-up values
func cookies(_ header: String, _ origin: Origin) -> [HTTPCookie] {
    let address = origin.url("/gate/app/session")
    let response = HTTPURLResponse(url: address, statusCode: 204, httpVersion: nil, headerFields: ["Set-Cookie": header])!
    return GateClient.cookies(GateClient.responseCookies(response, url: address), for: origin)
}
let live = cookies("__Host-mr_session=test; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400; Secure", gate)
check(live.count == 1 && live[0].isHTTPOnly && live[0].isSecure && live[0].domain == "ai.kite.example", "live cookie")
let local = Origin(url: url("http://127.0.0.1:47890"))!
check(cookies("mr_session=test; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400", local).count == 1, "test cookie")
check(GateClient.cookies(live, for: local).isEmpty, "live cookie stays with the live gate")
check(cookies("other=test; Path=/", gate).isEmpty, "only the session cookie")

// The web view itself, with a page given to it as the gate's. Nothing is fetched or stored.
@MainActor func wait(_ done: () -> Bool) async {
    for _ in 0..<100 where !done() { try? await Task.sleep(for: .milliseconds(50)) }
}

@MainActor func webViewChecks() async {
    let controller = WebController(gate: gate, dataStore: .nonPersistent())
    var opened: [String] = []
    var loaded = 0
    controller.openExternal = { opened.append($0.absoluteString) }
    controller.onPageLoaded = { loaded += 1 }
    controller.webView.loadHTMLString("<p>test</p>", baseURL: gate.url("/"))
    await wait { loaded == 1 }
    check(loaded == 1, "page loads")

    func run(_ script: String) async -> String {
        // Runs as a click would, so window.open is allowed.
        let value = try? await controller.webView.callAsyncJavaScript(script, contentWorld: .page)
        return value as? String ?? ""
    }

    // WebKit ignores a delegate method whose name is slightly wrong, so ask for each by its own.
    for name in [
        "webView:decidePolicyForNavigationAction:preferences:decisionHandler:",
        "webView:decidePolicyForNavigationResponse:decisionHandler:",
        "webView:didFinishNavigation:", "webView:didFailProvisionalNavigation:withError:",
        "webViewWebContentProcessDidTerminate:", "webView:navigationAction:didBecomeDownload:",
        "webView:navigationResponse:didBecomeDownload:",
        "webView:createWebViewWithConfiguration:forNavigationAction:windowFeatures:", "webViewDidClose:",
        "webView:requestMediaCapturePermissionForOrigin:initiatedByFrame:type:decisionHandler:",
        "webView:runOpenPanelWithParameters:initiatedByFrame:completionHandler:",
        "webView:runJavaScriptAlertPanelWithMessage:initiatedByFrame:completionHandler:",
        "webView:runJavaScriptConfirmPanelWithMessage:initiatedByFrame:completionHandler:",
        "webView:runJavaScriptTextInputPanelWithPrompt:defaultText:initiatedByFrame:completionHandler:",
        "download:decideDestinationUsingResponse:suggestedFilename:completionHandler:",
        "downloadDidFinish:", "download:didFailWithError:resumeData:",
    ] {
        check(controller.responds(to: NSSelectorFromString(name)), "delegate method \(name)")
    }

    // A download the way the web app makes one (proposedPlan.ts), revoking the address at once.
    let saved = FileManager.default.temporaryDirectory.appending(path: "meshrouter-test-\(UUID()).md")
    var suggested = ""
    controller.chooseDestination = { suggested = $0; return saved }
    _ = await run("""
        const u = URL.createObjectURL(new Blob(["plan"], { type: "text/markdown" }));
        const a = document.createElement("a");
        a.href = u; a.download = "plan.md"; a.click();
        setTimeout(() => URL.revokeObjectURL(u), 0);
        return "ok";
        """)
    await wait { FileManager.default.fileExists(atPath: saved.path()) }
    check(suggested == "plan.md", "download name: \(suggested)")
    check((try? String(contentsOf: saved, encoding: .utf8)) == "plan", "download saved")
    try? FileManager.default.removeItem(at: saved)

    // The web app's own way of opening a link (localApi.ts openExternal).
    let result = await run("""
        const w = window.open("", "_blank");
        if (!w) return "blocked";
        w.opener = null;
        const a = w.document.createElement("a");
        a.href = "https://example.com/a"; a.rel = "noreferrer";
        w.document.body.append(a); a.click();
        return "ok";
        """)
    await wait { opened.count == 1 }
    check(result == "ok" && opened == ["https://example.com/a"], "blank window then link: \(result) \(opened)")

    _ = await run("window.open('https://example.com/b', '_blank', 'noopener,noreferrer'); return 'ok'")
    await wait { opened.count == 2 }
    check(opened.last == "https://example.com/b", "window.open: \(opened)")

    // The web app's thread pop-out: it must be told there is no second window.
    let popout = await run("return window.open('about:blank', 'p', 'popup') === null ? 'none' : 'window'")
    check(popout == "none", "pop-out refused: \(popout)")

    _ = await run("location.href = 'https://example.com/c'; return 'ok'")
    await wait { opened.count == 3 }
    check(opened.last == "https://example.com/c", "top-level navigation: \(opened)")
    check(controller.webView.url.map { Origin(url: $0) == gate } == true, "stays on the gate")

    _ = await run("location.href = 'mailto:a@example.com'; return 'ok'")
    try? await Task.sleep(for: .milliseconds(300))
    check(opened.count == 3, "other schemes go nowhere: \(opened)")
}

NSApplication.shared.setActivationPolicy(.prohibited)
Task { @MainActor in
    await webViewChecks()
    print("\(checks - failures)/\(checks) checks passed")
    exit(failures == 0 ? 0 : 1)
}
RunLoop.main.run(until: Date().addingTimeInterval(60))
print("FAIL: timed out")
exit(1)
