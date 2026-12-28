// Records from inside the keyboard. iOS refuses a keyboard native recording, but a tiny web page in
// it may use getUserMedia, under the MeshRouter app's microphone permission. Undocumented by Apple.
//
// Adapted from these MIT projects; keep their notices (README.md holds the licence texts):
// FreePhoneWisprFlow (c) 2026 Aniketh Malipeddi, parakeet-keyboard (c) 2026 Timothy Grozier,
// ios-keyboard-dictation (c) 2026 Stephan Cilliers, OpenWhispr (c) 2024 OpenWhispr Team (giving
// music back), Hex (c) 2026 Christopher Langton (last block, Lockdown Mode).

import AVFoundation
import CallKit
import UIKit
import WebKit

final class WebRecorder: NSObject, DictationRecorder {
    var onEvent: ((RecorderEvent) -> Void)?

    /// Lockdown Mode was found while nothing was being recorded.
    var onLocked: (() -> Void)?

    /// Real sound must come within this. AirPods need about 2 s, other headsets longer.
    private(set) var startLimit: TimeInterval = 3

    /// The page must be in the keyboard's view, or WebKit pauses it.
    weak var host: UIView? {
        didSet { if let webView, let host, webView.superview !== host { host.addSubview(webView) } }
    }

    /// Without Bluetooth, a page that gives no sound by now is replaced once.
    private static let secondTryAfter = 1.5
    /// Longer than the page's own 250 ms wait for the last block.
    private static let finishLimit = 0.5

    private var webView: WKWebView?
    private var loaded = false
    private var health = PageHealth()
    /// A page was replaced for not answering. Not again until one answers.
    private var replaced = false
    /// Numbers each recording, so late messages from an old one are ignored.
    private var session = 0
    private var recording = false
    private var heard = false
    private var secondTry = false
    private var startedAt = Date.distantPast
    private var file: FileHandle?
    private var bytes = 0
    private var heartbeat: Timer?
    private var finished: CheckedContinuation<Void, Never>?
    private var locked = false
    /// Held from `load`: a new observer doesn't know the calls yet.
    private var calls: CXCallObserver?

    func load() {
        guard #available(iOS 26, *), let host else { return }
        if calls == nil { calls = CXCallObserver() }
        if let webView {
            if webView.superview !== host { host.addSubview(webView) }
            return
        }
        let configuration = WKWebViewConfiguration()
        configuration.allowsInlineMediaPlayback = true
        configuration.mediaTypesRequiringUserActionForPlayback = []
        configuration.websiteDataStore = .nonPersistent()
        configuration.userContentController.add(WeakHandler(self), name: "mic")
        let view = WKWebView(frame: CGRect(x: 0, y: 0, width: 2, height: 2), configuration: configuration)
        view.uiDelegate = self
        view.navigationDelegate = self
        view.isUserInteractionEnabled = false
        view.accessibilityElementsHidden = true
        view.alpha = 0.02
        host.addSubview(view)
        // getUserMedia needs an https origin. Nothing is fetched from it.
        view.loadHTMLString(Self.page, baseURL: URL(string: "https://keyboard.invalid/"))
        webView = view
    }

    /// Why a recording can't even start, known without trying.
    var blocker: RecorderProblem? {
        guard #available(iOS 26, *) else { return .oldSystem }
        if calls?.calls.contains(where: { !$0.hasEnded }) == true { return .inCall }
        return locked ? .lockdownMode : nil
    }

    func start(into url: URL) {
        stop()
        bytes = 0
        load()
        if let blocker { return report(.failed(blocker)) }
        try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        // Keeps the protection of a file the store already made.
        if !FileManager.default.fileExists(atPath: url.path) {
            FileManager.default.createFile(
                atPath: url.path, contents: nil,
                attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication])
        }
        guard let handle = try? FileHandle(forWritingTo: url), (try? handle.truncate(atOffset: 0)) != nil else {
            return report(.failed(.noSound))
        }
        file = handle
        recording = true
        heard = false
        secondTry = false
        startedAt = Date()
        startLimit = usesBluetooth ? 6 : 3
        music.recordingStarts()
        heartbeat = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.beat() }
        }
        health.startRecording()
        open()
    }

    func finish() async -> Double {
        guard recording else { return seconds }
        let mine = session
        run("micStop(true)")
        await withCheckedContinuation { continuation in
            finished = continuation
            Task { [weak self] in
                try? await Task.sleep(for: .seconds(Self.finishLimit))
                if self?.session == mine { self?.resumeFinish() }
            }
        }
        // Cancelled or restarted meanwhile: that already closed it.
        return session == mine ? stop() : seconds
    }

    @discardableResult func stop() -> Double {
        guard recording else { return seconds }
        recording = false
        session += 1
        heartbeat?.invalidate()
        heartbeat = nil
        run("micStop(false)")
        try? file?.close()
        file = nil
        resumeFinish()
        music.recordingStopped()
        if PageHealth.replaceStopped(heard: heard, waited: Date().timeIntervalSince(startedAt)) {
            discardPage()
            load()
        }
        return seconds
    }

    /// Tells the page that the keyboard is still there, unless iOS freed it without a word.
    private func beat() {
        if host != nil { return run("micBeat()") }
        report(heard ? .interrupted : .failed(.noSound))
    }

    private var seconds: Double { Double(bytes) / 32_000 }

    private func open() {
        session += 1
        let mine = session
        if loaded { run("micStart(\(mine))") }
        guard !secondTry, !usesBluetooth else { return }
        Task { [weak self] in
            try? await Task.sleep(for: .seconds(Self.secondTryAfter))
            guard let self, recording, !heard, session == mine, health.replaceSilentStart else { return }
            retry()
        }
    }

    private func retry() {
        secondTry = true
        discardPage()
        load()
        open()
    }

    private func discardPage() {
        run("micStop(false)")
        webView?.stopLoading()
        webView?.configuration.userContentController.removeScriptMessageHandler(forName: "mic")
        webView?.removeFromSuperview()
        webView = nil
        loaded = false
        health = PageHealth()
    }

    private func checkHealth(of view: WKWebView) {
        Task { [weak self] in
            try? await Task.sleep(for: .seconds(1))
            guard let self, view === webView, !recording, !locked, !replaced, health.replaceWhenIdle else { return }
            replaced = true
            discardPage()
            load()
        }
    }

    private func run(_ script: String) {
        if loaded { webView?.evaluateJavaScript(script, completionHandler: nil) }
    }

    private func report(_ event: RecorderEvent) { onEvent?(event) }

    private func resumeFinish() {
        finished?.resume()
        finished = nil
    }

    private var usesBluetooth: Bool {
        let route = AVAudioSession.sharedInstance().currentRoute
        return (route.inputs + route.outputs).contains {
            [.bluetoothA2DP, .bluetoothHFP, .bluetoothLE].contains($0.portType)
        }
    }

    // MARK: Music

    /// WebKit pauses other audio and never tells it to go on. So pause it with a session of our own,
    /// and end that one with the notice once WebKit has let go.
    private let music = MusicPause(
        session: MusicPause.Session(
            isOtherPlaying: { AVAudioSession.sharedInstance().isOtherAudioPlaying },
            take: {
                let audio = AVAudioSession.sharedInstance()
                return (try? audio.setCategory(.playback)) != nil && (try? audio.setActive(true)) != nil
            },
            end: { othersGoOn in
                try? AVAudioSession.sharedInstance().setActive(
                    false, options: othersGoOn ? .notifyOthersOnDeactivation : [])
            }),
        after: { seconds, act in
            Task {
                try? await Task.sleep(for: .seconds(seconds))
                await act()
            }
        })

    // MARK: The page's messages

    private func receive(_ body: [String: Any]) {
        guard let type = body["type"] as? String else { return }
        if type == "released" { return music.pageReleased() }
        if type == "healthy" {
            replaced = false
            return health.answer()
        }
        if type == "locked" {
            locked = true
            if recording { report(.failed(.lockdownMode)) } else { onLocked?() }
            return
        }
        guard recording, body["id"] as? Int == session else { return }
        switch type {
        case "pcm":
            guard let text = body["data"] as? String, let data = Data(base64Encoded: text) else { return }
            guard (try? file?.write(contentsOf: data)) != nil else { return lost() }
            bytes += data.count
            if !heard {
                heard = true
                report(.started)
            }
            report(.level(body["level"] as? Double ?? 0))
        case "stopped":
            resumeFinish()
        case "interrupted":
            lost()
        case "failed":
            if body["name"] as? String == "NotAllowedError" { report(.failed(.notAllowed)) } else { lost() }
        default:
            break
        }
    }

    /// The sound stopped coming. What was heard is kept; with nothing heard yet, one fresh page.
    private func lost() {
        if finished != nil { return resumeFinish() }
        if heard { return report(.interrupted) }
        if secondTry { report(.failed(.noSound)) } else { retry() }
    }

    // MARK: The page

    /// 1,024-sample blocks of 16 kHz mono. Silent blocks before the first sound are dropped.
    private static let page = """
    <!doctype html><meta charset="utf-8"><script>
    let ctx = null, stream = null, src = null, node = null, current = 0, beat = 0, watch = null, flushed = null;
    const post = (m) => webkit.messageHandlers.mic.postMessage(m);
    const release = (s) => s.getTracks().forEach((t) => t.stop());
    // From near-silence (0) to loud (1) in decibels, as OpenWhispr does: without voice processing the mic
    // is about 25 dB quieter, and a straight scale would hardly move for normal speech.
    const loudness = (rms) => Math.max(0, Math.min(1, (20 * Math.log10(rms * 17.8) + 50) / 50));
    // A suspended context doesn't open the mic, so no orange dot.
    function warm() {
      if (ctx) return;
      try { ctx = new AudioContext({ sampleRate: 16000 }); } catch (e) { try { ctx = new AudioContext(); } catch (e2) { return; } }
      ctx.suspend().catch(() => {});
    }
    function drop() { const c = ctx; ctx = null; return c ? c.close().catch(() => {}) : Promise.resolve(); }
    function micBeat() { beat = Date.now(); }
    async function micStart(id) {
      if (current) await micStop(false);
      current = id; beat = Date.now();
      try {
        // A context made before AirPods connected can come up at 0 Hz.
        if (ctx && !(ctx.sampleRate > 0)) drop();
        warm();
        const c = ctx;
        const asked = navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1,
          echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
        let m;
        try { [m] = await Promise.all([asked, c.resume()]); }
        catch (error) { asked.then(release, () => {}); throw error; }
        // Stopped or restarted while the mic was opening: let it go.
        if (current !== id) return release(m);
        stream = m;
        let heard = false, sum = 0, count = 0, position = 0;
        const lost = () => { if (current === id) post({ type: "interrupted", id }); };
        const track = m.getAudioTracks()[0];
        track.onended = lost;
        track.onmute = () => { if (heard) lost(); };
        c.onstatechange = () => { if (c.state !== "running") lost(); };
        const step = c.sampleRate / 16000;
        src = c.createMediaStreamSource(m);
        node = c.createScriptProcessor(1024, 1, 1);
        node.onaudioprocess = (event) => {
          if (current !== id && !flushed) return;
          const input = event.inputBuffer.getChannelData(0);
          let energy = 0;
          for (let i = 0; i < input.length; i++) energy += input[i] * input[i];
          if (!heard && energy === 0) return;
          heard = true;
          const out = new Int16Array(Math.ceil(input.length / step) + 1);
          let n = 0;
          for (let i = 0; i < input.length; i++) {
            sum += input[i]; count++; position++;
            if (position >= step) {
              position -= step;
              out[n++] = Math.max(-1, Math.min(1, sum / count)) * 32767;
              sum = 0; count = 0;
            }
          }
          const bytes = new Uint8Array(out.buffer, 0, n * 2);
          let text = "";
          for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
          post({ type: "pcm", id, data: btoa(text), level: loudness(Math.sqrt(energy / input.length)) });
          if (flushed) flushed();
        };
        src.connect(node); node.connect(c.destination);
        // If the keyboard goes away without saying stop, turn the mic off.
        watch = setInterval(() => { if (Date.now() - beat > 5000) micStop(false); }, 1000);
      } catch (error) {
        if (current !== id) return;
        // The mic may be open already, and the 5 s watch isn't running yet.
        micStop(false);
        post({ type: "failed", id, name: (error && error.name) || "" });
      }
    }
    // With `flush`, waits for the block the processor still holds, so the last word isn't cut.
    async function micStop(flush) {
      // A second stop, as from Cancel, ends the wait for the last block at once.
      if (flushed) flushed();
      if (!current) return;
      const id = current, c = ctx, m = stream, a = src, n = node;
      current = 0;
      clearInterval(watch);
      if (flush && n && c && c.state === "running") {
        await new Promise((resolve) => {
          const timer = setTimeout(() => flushed && flushed(), 250);
          flushed = () => { clearTimeout(timer); flushed = null; resolve(); };
        });
      }
      // A new recording may have begun while we waited: leave its parts alone.
      if (stream === m) stream = src = node = null;
      if (ctx === c) ctx = null;
      try { if (n) n.disconnect(); if (a) a.disconnect(); } catch (e) {}
      if (m) release(m);
      post({ type: "stopped", id });
      if (c) { c.onstatechange = null; try { await c.close(); } catch (e) {} }
      if (!current) { post({ type: "released" }); warm(); }
    }
    navigator.mediaDevices && navigator.mediaDevices.addEventListener("devicechange", () => { if (!current && ctx) { drop(); warm(); } });
    // Lockdown Mode leaves WebKit without these.
    if (!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) || typeof AudioContext === "undefined") post({ type: "locked" });
    else {
      warm();
      // Starts WebKit's media process without opening the mic: the first start then takes about
      // 0.5 s instead of 1.9 s. The answer also shows that the page works.
      navigator.mediaDevices.enumerateDevices().then(() => post({ type: "healthy" }), () => {});
    }
    </script>
    """
}

extension WebRecorder: WKUIDelegate, WKNavigationDelegate, WKScriptMessageHandler {
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard webView === self.webView else { return }
        loaded = true
        checkHealth(of: webView)
        // Dictate was pressed before the page was there.
        if recording { run("micStart(\(session))") }
    }

    func webView(
        _ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
        initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
        decisionHandler: @escaping @MainActor (WKPermissionDecision) -> Void
    ) {
        decisionHandler(webView === self.webView && type == .microphone ? .grant : .deny)
    }

    /// Left unanswered, WebKit shows its own alert and iOS ends the whole keyboard.
    @available(iOS 16, *)
    func webView(
        _ webView: WKWebView, showLockdownModeFirstUseMessage message: String,
        completionHandler: @escaping @MainActor (WKDialogResult) -> Void
    ) {
        completionHandler(.handled)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        guard webView === self.webView else { return }
        discardPage()
        if recording { lost() }
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.webView === webView, let body = message.body as? [String: Any] else { return }
        receive(body)
    }
}

/// WebKit holds on to its message handler; this avoids a retain cycle.
private final class WeakHandler: NSObject, WKScriptMessageHandler {
    weak var target: (any WKScriptMessageHandler)?
    init(_ target: any WKScriptMessageHandler) { self.target = target }
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(controller, didReceive: message)
    }
}
