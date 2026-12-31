import AppKit
import Network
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

let gate = Origin(url: url("https://meshrouter.example.com"))!

// Site address
let testGate = ["MESHROUTER_GATE_URL": "http://127.0.0.1:47890"]
#if DEBUG
check(Gate.site(built: nil, environment: testGate)?.string == "http://127.0.0.1:47890", "debug override")
check(Gate.site(built: gate.string, environment: ["MESHROUTER_GATE_URL": "file:///tmp/x"]) == nil, "bad override ignored")
#else
check(Gate.site(built: nil, environment: testGate) == nil, "release ignores override")
#endif
check(Gate.site(built: "https://site.test", environment: [:])?.string == "https://site.test", "built address")
for none in [nil, "", "https://example.com", "https://meshrouter.example.com", "http://site.test", "site.test"] {
    check(Gate.site(built: none, environment: [:]) == nil, "no site for \(none ?? "nil")")
}
check(Origin(url: url("https://MeshRouter.example.com:443/x")) == gate, "case and default port")
check(Origin(url: url("https://user@meshrouter.example.com/")) == nil, "no user info")
check(gate.string == "https://meshrouter.example.com", "origin string")

// Connect a Phone
check(ConnectDevice(showing: false, site: gate) == .thisMac, "this Mac's page")
check(ConnectDevice(showing: false, site: nil) == .thisMac, "this Mac's page, no website")
check(ConnectDevice(showing: true, site: gate) == .website(gate.url("/signin/connect")), "on the website")
check(ConnectDevice(showing: nil, site: gate) == .startFirst, "no page")
check(ConnectDevice(showing: nil, site: nil) == .startFirst, "no page, no website")
check(
    ConnectDevice.startFirstWords(site: nil) == "Start MeshRouter on this Mac, then try again.",
    "start first words")
check(
    ConnectDevice.startFirstWords(site: gate) == "Choose View > Show This Mac Only, then try again.",
    "start first words with a website")

// What to open: every row of the launch order
for local in [LocalState.running, .tooOld, .none] {
    check(launch(site: .signedIn, local: local) == .site, "the site knows the app")
}
check(launch(site: .signedIn, local: .running, usedThisMac: true) == .thisMac, "this Mac first once used")
for local in [LocalState.tooOld, .none] {
    check(launch(site: .signedIn, local: local, usedThisMac: true) == .site, "this Mac away: the site")
}
for state in [SessionState.signedOut, .unavailable, nil] {
    check(launch(site: state, local: .running) == .thisMac, "a server here: \(String(describing: state))")
}
for local in [LocalState.tooOld, .none] {
    check(launch(site: .signedOut, local: local) == .connect, "signed out")
    check(launch(site: .unavailable, local: local) == .unreachable, "no answer")
}
for local in [LocalState.running, .tooOld, .none] {
    for used in [true, false] {
        // The site is left unasked only where its answer changes nothing.
        let answers = [SessionState.signedIn, .signedOut, .unavailable, nil].map {
            launch(site: $0, local: local, usedThisMac: used)
        }
        let same = answers.allSatisfy { $0 == answers[0] }
        check(asksSite(local: local, usedThisMac: used) || same, "unasked site: \(local) \(used)")
    }
}
check(!asksSite(local: .running, usedThisMac: true), "this Mac opens without the site")
check(launch(site: nil, local: .none) == .notRunning(tooOld: false), "nothing running")
check(
    launch(site: .signedOut, local: .none, usedThisMac: true) == .notRunning(tooOld: false),
    "used this Mac, its server is away: no code")
check(launch(site: .signedIn, local: .none, usedThisMac: true) == .site, "used this Mac, the site knows the app")
check(launch(site: nil, local: .tooOld) == .notRunning(tooOld: true), "too old")

// What stays on screen while the app looks again
for problem in [Shown.offline, .notRunning(tooOld: false), .notRunning(tooOld: true)] {
    check(problem.changed(to: .loading) == problem, "\(problem) stays while trying again")
    check(problem.changed(to: .web) == .web, "\(problem) goes once there is a page")
}
check(Shown.offline.changed(to: .notRunning(tooOld: false)) == .notRunning(tooOld: false), "another problem takes its place")
check(Shown.web.changed(to: .loading) == .loading && Shown.nothing.changed(to: .loading) == .loading, "a page gives way at once")

// The connect code
let code = String(repeating: "aB3_-", count: 8) + "xyz"
check(connectCode("MR-\(code)") == code, "code")
check(connectCode("  MR-\(code)\n") == code, "code with spaces")
for bad in [
    "", code, "MR-", "mr-\(code)", "MR-\(code)x", "MR-\(code.dropLast())", "MR-\(code) MR-\(code)",
    "https://meshrouter.example.com/MR-\(code)", "MR-\(code.dropLast())=",
] {
    check(connectCode(bad) == nil, "not a code: \(bad)")
}
for (status, text) in [
    (403, "That code was used or is too old. Get a new one."), (429, "Too many tries. Wait a minute."),
    (401, "Update your website first, then try again."), (404, "Update your website first, then try again."),
    (500, "No connection. Try again."), (nil, "No connection. Try again."),
] as [(Int?, String)] {
    check(ConnectText.problem(status: status) == text, "text for \(status ?? 0)")
}

// PKCE, RFC 7636 appendix B
check(PKCE.challenge(for: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk") == "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM", "challenge")
let verifier = PKCE.verifier()
let shape = #"^[A-Za-z0-9_-]{43}$"#
check(verifier.range(of: shape, options: .regularExpression) != nil, "verifier shape the gate accepts")
check(PKCE.challenge(for: verifier).range(of: shape, options: .regularExpression) != nil, "challenge shape")
check(PKCE.verifier() != verifier, "verifiers differ")

// A replaced app
@MainActor func appCopyChecks() throws {
    let files = FileManager.default
    let folder = files.temporaryDirectory.appending(path: "meshrouter-test-\(UUID())")
    defer { try? files.removeItem(at: folder) }
    let app = folder.appending(path: "Test.app")
    let info = app.appending(path: "Contents/Info.plist")
    let note = app.appending(path: "Contents/Resources/note.txt")
    for part in ["MacOS", "Resources"] {
        try files.createDirectory(at: app.appending(path: "Contents/\(part)"), withIntermediateDirectories: true)
    }
    try files.copyItem(at: url("file:///usr/bin/true"), to: app.appending(path: "Contents/MacOS/Test"))
    try Data("a".utf8).write(to: note)
    try PropertyListSerialization.data(
        fromPropertyList: ["CFBundleIdentifier": "com.example.test", "CFBundleExecutable": "Test", "CFBundleVersion": "2"],
        format: .xml, options: 0).write(to: info)
    let sign = Process()
    sign.executableURL = url("file:///usr/bin/codesign")
    sign.arguments = ["--force", "-s", "-", app.path()]
    sign.standardError = FileHandle.nullDevice
    try sign.run()
    sign.waitUntilExit()
    check(AppCopy.build(at: app) == "2", "build on disk")
    check(AppCopy.startableBuild(at: app, id: "com.example.test") == "2", "whole copy of the same app")
    check(AppCopy.startableBuild(at: app, id: "com.example.other") == nil, "other bundle id refused")
    try Data("b".utf8).write(to: note)
    check(AppCopy.startableBuild(at: app, id: "com.example.test") == nil, "broken signature refused")
    check(AppCopy.build(at: folder) == nil, "no app")
}
try appCopyChecks()
check(mayRestartAlone(for: "2", tried: nil, active: false, idle: 0), "in the background")
check(mayRestartAlone(for: "2", tried: "1", active: true, idle: 60), "nobody there")
check(!mayRestartAlone(for: "2", tried: nil, active: true, idle: 59), "in use")
check(!mayRestartAlone(for: "2", tried: "2", active: false, idle: 600), "once per build")

// This Mac's page asking for a pairing token means its session is over
check(asksToPair(url("http://127.0.0.1:47891/pair"), isSite: false), "session over")
check(!asksToPair(url("http://127.0.0.1:47891/c/1"), isSite: false), "session fine")
check(!asksToPair(gate.url("/pair"), isSite: true), "the site has its own way")
check(!asksToPair(nil, isSite: false), "no page")

// A repeated paste
var pasted = Verifiers()
let first = pasted.verifier(for: "a")
check(pasted.verifier(for: "a") == first, "same code, same verifier")
let second = pasted.verifier(for: "b")
check(second != first, "new code, new verifier")
pasted.clear()
check(pasted.verifier(for: "b") != second, "cleared after success")

// Whether to say that only this Mac is shown
check(showedSite(lastShown: "site", ranBefore: true), "showed the site")
check(showedSite(lastShown: nil, ranBefore: true), "an older copy only showed the site")
check(!showedSite(lastShown: nil, ranBefore: false), "first run")
check(!showedSite(lastShown: "mac", ranBefore: true), "showed this Mac")
check(lastShownAfterThisMac(site: .unavailable, showedSite: true) == "site", "an outage keeps the website")
check(lastShownAfterThisMac(site: .unavailable, showedSite: false) == "mac", "offline, used this Mac")
check(lastShownAfterThisMac(site: .signedOut, showedSite: true) == "mac", "signed out")
check(lastShownAfterThisMac(site: nil, showedSite: false) == "mac", "no website")
check(!notesSite(lastShown: "mac"), "the site standing in for this Mac is not the person's choice")
check(notesSite(lastShown: "site") && notesSite(lastShown: nil), "the site is noted")

// When this Mac's server is opened again by itself
var reopening = Reopening()
check((0..<7).map { _ in reopening.nextPause() } == [2, 4, 8, 16, 32, 60, 60], "asked less and less often")
reopening.pageLoaded()
check(reopening.nextPause() == 2, "a page that loaded starts over")
check(reopening.opens(.running), "a server that is back is opened")
reopening.pageFailed(serverAnswered: true, isSite: true)
check(reopening.opens(.running), "a website that failed does not hold this Mac's server back")
reopening.pageFailed(serverAnswered: true, isSite: false)
check(!reopening.opens(.running) && !reopening.opens(.running), "a server whose page fails is not opened again")
check(!reopening.opens(.none) && reopening.opens(.running), "until it was restarted")

// Navigation
func decide(_ text: String, main: Bool = true, new: Bool = false, download: Bool = false) -> NavigationDecision {
    navigationDecision(url: url(text), gate: gate, isMainFrame: main, newWindow: new, wantsDownload: download)
}
check(decide("https://meshrouter.example.com/c/1?x=2") == .allow, "gate page")
check(decide("about:blank") == .allow, "blank")
check(decide("blob:https://meshrouter.example.com/1234") == .allow, "gate blob")
for other in [
    "https://example.com/", "http://meshrouter.example.com/", "https://meshrouter.example.com:8443/",
    "https://meshrouter.example.com.evil.example/", "https://meshrouter.example.com@evil.example/", "https://example.com/",
] {
    check(decide(other) == .openExternal, "external \(other)")
}
for refused in ["file:///etc/passwd", "mailto:a@b.c", "javascript:alert(1)", "data:text/html,x", "blob:https://example.com/1"] {
    check(decide(refused) == .refuse, "refused \(refused)")
}
func decideLink(_ text: String, main: Bool = true, new: Bool = false) -> NavigationDecision {
    navigationDecision(url: url(text), gate: gate, isMainFrame: main, newWindow: new, fromGatePage: true)
}
for link in ["mailto:a@example.com", "VSCODE://vscode-remote/ssh-remote+x/y", "zed://ssh/x", "jetbrains://gateway/ssh"] {
    check(decideLink(link) == .openExternal, "app link \(link)")
    check(decideLink(link, main: false, new: true) == .openExternal, "app link in a new window \(link)")
    check(decideLink(link, main: false) == .refuse, "app link in a frame \(link)")
    check(decide(link) == .refuse, "app link from a framed page \(link)")
}
for refused in ["file:///etc/passwd", "javascript:alert(1)", "tel:1"] {
    check(decideLink(refused) == .refuse, "still refused \(refused)")
}
check(decide("blob:https://meshrouter.example.com/1", download: true) == .download, "blob download")
check(decide("data:text/plain,x", download: true) == .download, "data download")
check(decide("https://meshrouter.example.com/env/mac/f", download: true) == .download, "gate download")
check(decide("https://example.com/f", download: true) == .openExternal, "external download")
check(decide("file:///etc/passwd", download: true) == .refuse, "file download")
check(decide("about:srcdoc", main: false) == .allow, "frame srcdoc")
check(decide("tel:1", main: false) == .refuse, "frame scheme")
check(decide("https://example.com/", main: false, new: true) == .allow, "new window decided later")
check(decide("file:///x", main: false, new: true) == .refuse, "new window scheme")

// The site's sign-in pages go to the browser. This Mac's page and the site never open each other here.
let here = Origin(url: url("http://127.0.0.1:47891"))!
for page in ["/signin/connect", "/signin/app?challenge=x"] {
    check(decide("https://meshrouter.example.com\(page)") == .openExternal, "sign-in page \(page)")
}
func decideHere(_ text: String) -> NavigationDecision {
    navigationDecision(url: url(text), gate: here, isMainFrame: true, isSite: false)
}
check(decideHere("http://127.0.0.1:47891/c/1") == .allow, "this Mac's page")
check(decideHere("https://meshrouter.example.com/") == .openExternal, "this Mac's page to the site")
check(decide("http://127.0.0.1:47891/") == .openExternal, "the site to this Mac's page")

// Dialog titles
check(dialogTitle(from: here, gate: here) == "MeshRouter", "own dialog")
for stranger in ["http://127.0.0.1:47892", "https://127.0.0.1:47891", "http://[::1]:47891"] {
    check(dialogTitle(from: Origin(url: url(stranger)), gate: here) != "MeshRouter", "not ours: \(stranger)")
}
check(dialogTitle(from: nil, gate: here) != "MeshRouter", "opaque frame")

// Microphone
let other = Origin(url: url("https://example.com"))
check(allowsCapture(origin: here, frameOrigin: here, microphoneOnly: true, gate: here), "mic for this Mac's page")
check(!allowsCapture(origin: here, frameOrigin: here, microphoneOnly: false, gate: here), "no camera for this Mac's page")
check(!allowsCapture(origin: gate, frameOrigin: gate, microphoneOnly: true, gate: here), "no mic for the site there")
check(allowsCapture(origin: gate, frameOrigin: gate, microphoneOnly: true, gate: gate), "mic")
check(!allowsCapture(origin: gate, frameOrigin: gate, microphoneOnly: false, gate: gate), "camera")
check(!allowsCapture(origin: other, frameOrigin: other, microphoneOnly: true, gate: gate), "other origin")
check(!allowsCapture(origin: gate, frameOrigin: other, microphoneOnly: true, gate: gate), "other frame")
check(!allowsCapture(origin: gate, frameOrigin: nil, microphoneOnly: true, gate: gate), "sandboxed frame")
check(Origin(scheme: "https", host: "meshrouter.example.com", port: 0) == gate, "WebKit port 0")
check(Origin(scheme: "", host: "", port: 0) == nil, "opaque origin")

// Session cookie, with made-up values
func cookies(_ header: String, _ origin: Origin) -> [HTTPCookie] {
    let address = origin.url("/gate/app/connect/finish")
    let response = HTTPURLResponse(url: address, statusCode: 204, httpVersion: nil, headerFields: ["Set-Cookie": header])!
    return GateClient.cookies(GateClient.responseCookies(response, url: address), for: origin)
}
let live = cookies("__Host-mr_session=test; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400; Secure", gate)
check(live.count == 1 && live[0].isHTTPOnly && live[0].isSecure && live[0].domain == "meshrouter.example.com", "live cookie")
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
    controller.openExternal = {
        opened.append($0.absoluteString)
        return $0.scheme != "zed"
    }
    var said: [String] = []
    controller.tell = { said.append($0) }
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

    // The page's side of a restart (siteUpdate.ts).
    var restarts = 0
    controller.onRestart = { restarts += 1 }
    var ready = await controller.canRestart()
    check(!ready, "a page that cannot tell is not ready")
    _ = await run("""
        window.meshrouterMac = { ready: () => true, save: () => false };
        window.webkit.messageHandlers.meshrouterRestart.postMessage(null);
        return "ok";
        """)
    await wait { restarts == 1 }
    ready = await controller.canRestart()
    let kept = await controller.save()
    check(restarts == 1 && ready && !kept, "page asks, and is asked: \(restarts) \(ready) \(kept)")

    // "Connect a Phone" in the menu reaches the page.
    _ = await run("window.phone = 0; addEventListener('meshrouter:connect-phone', () => phone++); return 'ok'")
    controller.connectPhone()
    let phone = await run("return String(window.phone)")
    check(phone == "1", "connect a phone event: \(phone)")

    // The page's count of chats that need the person (threadNotifications.ts) is the Dock badge.
    func badge(_ count: Int) async {
        _ = await run("window.webkit.messageHandlers.meshrouterBadge?.postMessage(\(count)); return 'ok'")
        try? await Task.sleep(for: .milliseconds(200))
    }
    var label: String? { NSApp.dockTile.badgeLabel }
    await badge(3)
    check(label == "3", "badge: \(label ?? "none")")
    await badge(0)
    check(label == nil, "no badge for none: \(label ?? "none")")
    await badge(2)
    _ = await run("""
        const f = document.createElement("iframe");
        f.sandbox = "allow-scripts";
        f.srcdoc = "<script>webkit.messageHandlers.meshrouterBadge?.postMessage(9)</script>";
        document.body.append(f);
        return "ok";
        """)
    try? await Task.sleep(for: .milliseconds(500))
    check(label == "2", "a framed page sets no badge: \(label ?? "none")")
    controller.point(at: Origin(url: url("https://other.test"))!, isSite: true)
    await badge(7)
    check(label == "2", "another origin sets no badge: \(label ?? "none")")
    controller.point(at: gate, isSite: true)

    // The web app's "Open folder" (macFolder.ts). The website must not get a path of this Mac.
    let pickFolder = """
        try {
            return await window.webkit.messageHandlers.meshrouterPickFolder.postMessage("~/Code") ?? "none";
        } catch { return "refused"; }
        """
    var startedAt: String?
    controller.chooseFolder = { startedAt = $0?.path; return URL(filePath: "/tmp/My app", directoryHint: .isDirectory) }
    var folder = await run(pickFolder)
    check(folder == "refused" && startedAt == nil, "no folder for the website: \(folder)")
    controller.point(at: gate, isSite: false)
    folder = await run(pickFolder)
    check(folder == "/tmp/My app" && startedAt == NSHomeDirectory() + "/Code", "folder: \(folder) \(startedAt ?? "")")
    controller.chooseFolder = { _ in nil }
    folder = await run(pickFolder)
    check(folder == "none", "folder window cancelled: \(folder)")
    controller.point(at: gate, isSite: true)

    // The web app's thread pop-out: it must be told there is no second window.
    let popout = await run("return window.open('about:blank', 'p', 'popup') === null ? 'none' : 'window'")
    check(popout == "none", "pop-out refused: \(popout)")

    _ = await run("location.href = 'https://example.com/c'; return 'ok'")
    await wait { opened.count == 3 }
    check(opened.last == "https://example.com/c", "top-level navigation: \(opened)")
    check(controller.webView.url.map { Origin(url: $0) == gate } == true, "stays on the gate")

    _ = await run("location.href = 'mailto:a@example.com'; return 'ok'")
    await wait { opened.count == 4 }
    check(opened.last == "mailto:a@example.com", "email link: \(opened)")

    _ = await run("window.open('vscode://file/x', '_blank'); return 'ok'")
    await wait { opened.count == 5 }
    check(opened.last == "vscode://file/x", "editor link in a new window: \(opened)")
    check(said.isEmpty, "nothing to say: \(said)")

    _ = await run("location.assign('zed://ssh/x'); return 'ok'")
    await wait { !said.isEmpty }
    check(said == ["No app on this Mac opens that link."], "no app for a link: \(said)")

    _ = await run("location.href = 'tel:1'; return 'ok'")
    // A page framed in the app may not open one, not even through the top window.
    _ = await run("""
        const f = document.createElement("iframe");
        f.sandbox = "allow-scripts allow-top-navigation allow-popups";
        f.srcdoc = "<script>open('mailto:b@example.com'); top.location.href = 'mailto:c@example.com'</script>";
        document.body.append(f);
        return "ok";
        """)
    try? await Task.sleep(for: .milliseconds(500))
    check(opened.count == 6, "other schemes and framed pages go nowhere: \(opened)")

    // "Connect a device" opens the gate's sign-in page in a new window.
    _ = await run("window.open('\(gate.string)/signin/connect', '_blank'); return 'ok'")
    await wait { opened.count == 7 }
    check(opened.last == "\(gate.string)/signin/connect", "sign-in page in a new window: \(opened)")

    controller.unload()
    check(NSApp.dockTile.badgeLabel == nil, "no badge without a page")
}

/// A gate on this Mac whose computer is off. It gives every address the gate's own answer.
@MainActor func offlineComputerChecks() async {
    let listener = try! NWListener(using: .tcp, on: .any)
    listener.newConnectionHandler = { connection in
        connection.start(queue: .main)
        connection.receive(minimumIncompleteLength: 1, maximumLength: 65536) { _, _, _, _ in
            let body = #"{"error":"computer_offline"}"#
            let head = "HTTP/1.1 503 Service Unavailable\r\nContent-Type: application/json\r\n"
            let rest = "Content-Length: \(body.utf8.count)\r\nConnection: close\r\n\r\n\(body)"
            connection.send(content: Data((head + rest).utf8), completion: .contentProcessed { _ in connection.cancel() })
        }
    }
    listener.start(queue: .main)
    await wait { (listener.port?.rawValue ?? 0) > 0 }
    let here = Origin(url: url("http://127.0.0.1:\(listener.port!.rawValue)"))!
    let controller = WebController(gate: here, dataStore: .nonPersistent())
    var (loaded, failed, asked) = (0, 0, 0)
    var answered: Bool?
    var said: [String] = []
    controller.onPageLoaded = { loaded += 1 }
    controller.onLoadFailed = { failed += 1; answered = $0 }
    controller.tell = { said.append($0) }
    controller.chooseDestination = { _ in asked += 1; return nil }
    controller.webView.loadHTMLString("<a href='/env/mac/f' download='f.txt'>f</a>", baseURL: here.url("/"))
    await wait { loaded == 1 }

    _ = try? await controller.webView.evaluateJavaScript("document.querySelector('a').click()")
    await wait { said.count == 1 }
    check(said == ["That computer is off."] && asked == 0, "download from an offline computer: \(said) \(asked)")

    _ = try? await controller.webView.evaluateJavaScript("location.href = '/env/mac/page'; 1")
    await wait { said.count == 2 }
    check(said.last == "That computer is off." && failed == 0, "page of an offline computer: \(said) \(failed)")

    _ = try? await controller.webView.evaluateJavaScript("location.href = '/'; 1")
    await wait { failed == 1 }
    check(failed == 1 && said.count == 2 && answered == true, "the gate itself out of reach: \(failed) \(said)")
    listener.cancel()

    controller.webView.load(URLRequest(url: here.url("/")))
    await wait { failed == 2 }
    check(answered == false, "nothing answers")
    for _ in 0..<4 { controller.webViewWebContentProcessDidTerminate(controller.webView) }
    check(failed == 3 && answered == true, "a page that keeps dying: \(failed)")
}

/// A server on this Mac's loopback. It answers each request and keeps what it was asked.
@MainActor final class FakeServer {
    private let listener: NWListener
    var requests: [String] = []
    var answer: (String) -> (status: String, headers: String, body: String) = { _ in ("200 OK", "", "") }

    init() async {
        let parameters = NWParameters.tcp
        parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
        listener = try! NWListener(using: parameters)
        listener.newConnectionHandler = { [weak self] connection in
            connection.start(queue: .main)
            connection.receive(minimumIncompleteLength: 1, maximumLength: 65536) { data, _, _, _ in
                MainActor.assumeIsolated {
                    guard let self else { return }
                    let request = String(decoding: data ?? Data(), as: UTF8.self)
                    self.requests.append(request)
                    let (status, headers, body) = self.answer(request)
                    let text = "HTTP/1.1 \(status)\r\n\(headers)Content-Length: \(body.utf8.count)\r\n"
                        + "Connection: close\r\n\r\n\(body)"
                    connection.send(content: Data(text.utf8), completion: .contentProcessed { _ in connection.cancel() })
                }
            }
        }
        listener.start(queue: .main)
        await wait { (listener.port?.rawValue ?? 0) > 0 }
    }

    var port: Int { Int(listener.port?.rawValue ?? 0) }
    var origin: Origin { Origin(url: url("http://127.0.0.1:\(port)"))! }
    func stop() { listener.cancel() }
}

@MainActor func signInHeaderChecks() async {
    let server = await FakeServer()
    server.answer = { _ in ("200 OK", "Content-Type: text/html\r\nx-meshrouter-signin: 1\r\n", "<p>sign in</p>") }
    for isSite in [true, false] {
        let controller = WebController(gate: gate, dataStore: .nonPersistent())
        controller.point(at: server.origin, isSite: isSite)
        var (signedOut, loaded, failed) = (0, 0, 0)
        controller.onSignedOut = { signedOut += 1 }
        controller.onPageLoaded = { loaded += 1 }
        controller.onLoadFailed = { _ in failed += 1 }
        controller.loadApp()
        await wait { signedOut + loaded == 1 }
        try? await Task.sleep(for: .milliseconds(200))
        check(
            isSite ? signedOut == 1 && loaded == 0 && failed == 0 : signedOut == 0 && loaded == 1,
            "sign-in header, site \(isSite): \(signedOut) \(loaded) \(failed)")
    }
    server.stop()
}

/// This Mac's page is never loaded again by itself: the app checks who is listening first.
@MainActor func localReloadChecks() async {
    let server = await FakeServer()
    defer { server.stop() }
    server.answer = { _ in ("200 OK", "Content-Type: text/html\r\n", "<p>here</p>") }
    let controller = WebController(gate: gate, dataStore: .nonPersistent())
    controller.point(at: server.origin, isSite: false)
    var (loaded, asked) = (0, 0)
    controller.onPageLoaded = { loaded += 1 }
    controller.onLocalReload = { asked += 1 }
    controller.loadApp()
    await wait { loaded == 1 }
    let before = server.requests.count
    controller.reload()
    controller.webViewWebContentProcessDidTerminate(controller.webView)
    try? await Task.sleep(for: .milliseconds(500))
    check(asked == 2 && server.requests.count == before, "reload and crash: \(asked) \(server.requests.count - before)")
}

@MainActor func gateClientChecks() async {
    let server = await FakeServer()
    let client = GateClient(origin: server.origin)
    server.answer = { _ in ("200 OK", "", #"{"number":"0427"}"#) }
    let number = try? await client.connect(code: "c", challenge: "h", name: "Mac")
    check(number == "0427", "number: \(number ?? "none")")
    let sent = server.requests.last ?? ""
    check(
        sent.hasPrefix("POST /gate/app/connect HTTP/1.1") && sent.contains("Origin: \(server.origin.string)\r\n")
            && !sent.lowercased().contains("sec-fetch"), "connect request")
    for (status, text) in [("403 Forbidden", ConnectText.spent), ("429 Too Many Requests", ConnectText.tooMany),
                           ("401 Unauthorized", ConnectText.oldSite)] {
        server.answer = { _ in (status, "", "{}") }
        do {
            _ = try await client.connect(code: "c", challenge: "h", name: "Mac")
            check(false, "connect \(status)")
        } catch {
            check(error.text == text, "connect \(status): \(error.text)")
        }
    }
    func finish(_ status: String, _ headers: String = "") async -> FinishAnswer {
        server.answer = { _ in (status, headers, "") }
        return await client.finish(code: "c", verifier: "v", cookies: [])
    }
    if case .waiting = await finish("202 Accepted") {} else { check(false, "202 waits") }
    if case .waiting = await finish("429 Too Many Requests") {} else { check(false, "429 asks again") }
    if case .stopped(let text) = await finish("403 Forbidden") { check(text == ConnectText.spent, "refused") }
    else { check(false, "403 stops") }
    if case .connected(let cookies) = await finish(
        "204 No Content", "Set-Cookie: mr_session=test; Path=/; HttpOnly\r\n") {
        check(cookies.map(\.name) == ["mr_session"], "cookie")
    } else {
        check(false, "204 connects")
    }
    // The old session goes along, so the gate can end it.
    let old = HTTPCookie(properties: [.name: "mr_session", .value: "old", .domain: "127.0.0.1", .path: "/"])!
    _ = await client.finish(code: "c", verifier: "v", cookies: [old])
    check(server.requests.last?.contains("Cookie: mr_session=old\r\n") == true, "old session sent")
    // Following a redirect would hand the code and verifier on.
    let count = server.requests.count
    _ = await finish("307 Temporary Redirect", "Location: \(server.origin.string)/elsewhere\r\n")
    check(server.requests.count == count + 1, "no redirect: \(server.requests.count - count)")
    server.stop()
}

@MainActor func localServerChecks() async throws {
    let files = FileManager.default
    let base = files.temporaryDirectory.appending(path: "meshrouter-test-\(UUID())")
    defer { try? files.removeItem(at: base) }
    try files.createDirectory(at: base.appending(path: "userdata"), withIntermediateDirectories: true)
    let file = base.appending(path: "userdata/server-runtime.json")
    let asked = base.appending(path: "asked.txt")
    let script = base.appending(path: "cli.sh")
    let server = await FakeServer()
    defer { server.stop() }
    try Data("""
        printf '%s\\n' "$@" > '\(asked.path(percentEncoded: false))'
        echo '{"pairUrl":"\(server.origin.string)/pair#token=test"}'
        """.utf8).write(to: script)
    let cli = ["/bin/sh", script.path(percentEncoded: false)]

    func write(pid: Int32 = getpid(), origin: String? = nil, cli: [String]? = cli, mode: Int = 0o600) throws {
        var record: [String: Any] = ["version": 1, "pid": pid, "port": server.port, "origin": origin ?? server.origin.string]
        record["cli"] = cli
        try? files.removeItem(at: file)
        try JSONSerialization.data(withJSONObject: record).write(to: file)
        try files.setAttributes([.posixPermissions: mode], ofItemAtPath: file.path(percentEncoded: false))
    }
    func find(meshRouter: Bool = true, user: uid_t = getuid()) -> (LocalState, LocalServer?) {
        LocalServer.find(in: [LocalServer.Folder(base: base, meshRouter: meshRouter)], user: user)
    }

    let home = URL(filePath: "/home")
    let runner = "/home/Library/Application Support/MeshRouter/runner"
    check(
        LocalServer.folders(home: home).map { $0.base.path(percentEncoded: false) } == [
            "\(runner)/data", "\(runner)/\(OldNames.dataFolder)", "/home/.meshrouter", "/home/\(OldNames.homeFolder)",
        ], "new and older data folders")
    check(LocalServer.folders(home: home).map(\.meshRouter) == [true, true, true, false], "the last can be another app's")

    try write()
    check(find().0 == .running, "a server that runs is found")
    check(find(user: getuid() + 1) == (.none, nil), "another owner's file")
    for mode in [0o620, 0o602, 0o666] {
        try write(mode: mode)
        check(find() == (.none, nil), "writable by others \(mode)")
    }
    try write(cli: nil)
    check(find() == (.tooOld, nil), "old MeshRouter")
    check(find(meshRouter: false) == (.none, nil), "another app's server is never opened")
    try write(cli: ["node", "bin.mjs"])
    check(find() == (.none, nil), "a program by name")
    for outside in [
        "http://localhost:\(server.port)", "http://192.0.2.1:\(server.port)", "https://127.0.0.1:\(server.port)",
        "http://127.0.0.1.example.com:\(server.port)", "http://127.0.0.1:1",
    ] {
        try write(origin: outside)
        check(find() == (.none, nil), "outside address \(outside)")
    }
    // A dead server, or another program, while something else listens on the port.
    let ended = Process()
    ended.executableURL = url("file:///usr/bin/true")
    try ended.run()
    ended.waitUntilExit()
    let other = Process()
    other.executableURL = url("file:///bin/sleep")
    other.arguments = ["30"]
    try other.run()
    defer { other.terminate() }
    for pid in [ended.processIdentifier, other.processIdentifier, 0] {
        try write(pid: pid)
        check(find() == (.none, nil), "not the listener")
    }
    check(server.requests.isEmpty, "no request for any of those: \(server.requests.count)")

    try write()
    guard let local = find().1 else { return check(false, "found again") }
    func cookie(_ name: String, _ domain: String = "127.0.0.1") -> HTTPCookie {
        HTTPCookie(properties: [.name: name, .value: "test", .domain: domain, .path: "/"])!
    }
    let all = [
        cookie("\(OldNames.sessionCookie)1_a"), cookie("mr_session"), cookie("\(OldNames.sessionCookie)2_b", "site.test"),
        cookie("other"),
    ]
    check(LocalServer.cookies(all, for: local.address).map(\.name) == ["\(OldNames.sessionCookie)1_a"], "only its own cookies")

    server.answer = { _ in ("200 OK", "", #"{"authenticated":true}"#) }
    var entry = await local.entry(cookies: all)
    check(entry == local.address.url("/"), "signed in opens the app")
    let sent = server.requests.last ?? ""
    check(
        sent.hasPrefix("GET /api/auth/session ") && sent.contains("Cookie: \(OldNames.sessionCookie)1_a=test\r\n"),
        "asks with its own cookie only")
    check(!files.fileExists(atPath: asked.path(percentEncoded: false)), "no pairing when signed in")

    server.answer = { _ in ("200 OK", "", #"{"authenticated":false}"#) }
    entry = await local.entry(cookies: [])
    check(entry?.absoluteString == "\(server.origin.string)/pair#token=test", "pairs: \(entry?.path() ?? "none")")
    let arguments = ((try? String(contentsOf: asked, encoding: .utf8)) ?? "").split(separator: "\n").map(String.init)
    check(
        arguments.starts(with: ["auth", "pairing", "create", "--base-dir"])
            && arguments.dropFirst(5) == [
                "--base-url", server.origin.string, "--ttl", "1m", "--label", "MeshRouter for Mac", "--json",
            ], "pairing command: \(arguments)")

    try Data("echo '{\"pairUrl\":\"https://example.com/pair#token=test\"}'".utf8).write(to: script)
    entry = await local.entry(cookies: [])
    check(entry == nil, "a link elsewhere is not opened")
    server.answer = { _ in ("500 Internal Server Error", "", "") }
    entry = await local.entry(cookies: [])
    check(entry == nil, "a broken server is not opened")
}

NSApplication.shared.setActivationPolicy(.prohibited)
Task { @MainActor in
    await webViewChecks()
    await offlineComputerChecks()
    await signInHeaderChecks()
    await localReloadChecks()
    await gateClientChecks()
    do { try await localServerChecks() } catch { check(false, "local server: \(error)") }
    print("\(checks - failures)/\(checks) checks passed")
    exit(failures == 0 ? 0 : 1)
}
RunLoop.main.run(until: Date().addingTimeInterval(60))
print("FAIL: timed out")
exit(1)
