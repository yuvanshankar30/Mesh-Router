// Moves to the new copy of the app when the one on disk is replaced while this one runs.
import AppKit
import Security

/// The app's bundle as it is on disk now. `Bundle.main` keeps answering with what was started.
enum AppCopy {
    static let buildKey = "CFBundleVersion"

    static func build(at app: URL) -> String? {
        guard let data = try? Data(contentsOf: app.appending(path: "Contents/Info.plist")),
              let info = try? PropertyListSerialization.propertyList(from: data, format: nil) as? [String: Any]
        else { return nil }
        return info[buildKey] as? String
    }

    /// The build of a copy that may be started: its signature holds and it is the same app. An ad hoc
    /// signature names no signer, so this shows a whole copy, not who made it.
    static func startableBuild(at app: URL, id: String) -> String? {
        var code: SecStaticCode?
        let whole = SecCSFlags(rawValue: kSecCSCheckAllArchitectures | kSecCSCheckNestedCode)
        var details: CFDictionary?
        guard SecStaticCodeCreateWithPath(app as CFURL, [], &code) == errSecSuccess, let code,
              SecStaticCodeCheckValidity(code, whole, nil) == errSecSuccess,
              SecCodeCopySigningInformation(code, [], &details) == errSecSuccess,
              let info = (details as? [String: Any])?[kSecCodeInfoPList as String] as? [String: Any],
              info["CFBundleIdentifier"] as? String == id
        else { return nil }
        return info[buildKey] as? String
    }
}

/// The app restarts by itself only while nobody is using it, and once per build, so a new copy that
/// somehow ends up as the old one cannot loop.
func mayRestartAlone(for build: String, tried: String?, active: Bool, idle: TimeInterval) -> Bool {
    tried != build && (!active || idle >= 60)
}

/// What the new copy needs to look like the one it replaces.
struct Resume: Codable, Equatable {
    enum Window: String, Codable { case open, closed, minimized, fullScreen }
    var page: URL?
    var window = Window.open
}

@MainActor
final class Updater {
    /// Whether a restart now loses and interrupts nothing.
    var isReady: () async -> Bool = { false }
    /// Shows "Restart now".
    var offer: () -> Void = {}
    var resume: () -> Resume = { Resume() }

    private var newBuild: String?
    private let app = Bundle.main.bundleURL
    private let id = Bundle.main.bundleIdentifier ?? ""
    private let running = Bundle.main.object(forInfoDictionaryKey: AppCopy.buildKey) as? String ?? ""
    private var checking = false
    private var restarting = false
    private var timer: Timer?

    private static let triedKey = "restartedForBuild"
    private static let resumeKey = "resume"
    static let argument = "--replaces"

    func start() {
        // Lets the program that replaces the app see which build is running.
        UserDefaults.standard.set(running, forKey: "runningBuild")
        let timer = Timer(timeInterval: 60, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.check() }
        }
        timer.tolerance = 10
        RunLoop.main.add(timer, forMode: .common)
        self.timer = timer
    }

    func check() {
        guard !checking, !restarting else { return }
        guard let build = AppCopy.build(at: app), build != running else { return newBuild = nil }
        checking = true
        Task {
            defer { checking = false }
            // A copy that is still being written fails here. The next check looks again.
            if build != newBuild { newBuild = await startable() == build ? build : nil }
            guard newBuild == build else { return }
            let idle = CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: anyInput)
            let tried = UserDefaults.standard.string(forKey: Self.triedKey)
            guard mayRestartAlone(for: build, tried: tried, active: NSApp.isActive, idle: idle),
                  await isReady(), await restart() else { return offer() }
        }
    }

    /// Starts the copy on disk and ends this one. False if that copy cannot be started.
    func restart() async -> Bool {
        guard !restarting else { return true }
        restarting = true
        defer { restarting = false }
        guard let build = await startable() else { return false }
        UserDefaults.standard.set(build, forKey: Self.triedKey)
        UserDefaults.standard.set(try? JSONEncoder().encode(resume()), forKey: Self.resumeKey)

        let configuration = NSWorkspace.OpenConfiguration()
        configuration.createsNewApplicationInstance = true
        configuration.activates = NSApp.isActive
        configuration.hides = NSApp.isHidden
        configuration.arguments = [Self.argument, String(ProcessInfo.processInfo.processIdentifier)]
        // This copy ends only once the new one runs, so a new one that cannot start changes nothing.
        guard (try? await NSWorkspace.shared.openApplication(at: app, configuration: configuration)) != nil
        else { return false }
        // WebKit writes the page's last saves within half a second.
        try? await Task.sleep(for: .seconds(1))
        NSApp.terminate(nil)
        return true
    }

    private func startable() async -> String? {
        let (app, id) = (app, id)
        return await Task.detached { AppCopy.startableBuild(at: app, id: id) }.value
    }

    // MARK: In the new copy

    /// The running copy that started this one to take its place.
    static func replaced(arguments: [String] = CommandLine.arguments) -> NSRunningApplication? {
        guard let at = arguments.firstIndex(of: argument), at + 1 < arguments.count,
              let pid = pid_t(arguments[at + 1]),
              let old = NSRunningApplication(processIdentifier: pid),
              old != .current, old.bundleIdentifier == Bundle.main.bundleIdentifier
        else { return nil }
        return old
    }

    /// Two copies must not share the page's storage. False if the old one stays.
    static func waitForEnd(of old: NSRunningApplication) async -> Bool {
        for _ in 0..<200 {
            if old.isTerminated { return true }
            try? await Task.sleep(for: .milliseconds(50))
        }
        return old.isTerminated
    }

    /// Read once, and only by a copy that was started to replace another.
    static func takeResume() -> Resume? {
        defer { UserDefaults.standard.removeObject(forKey: resumeKey) }
        guard CommandLine.arguments.contains(argument),
              let data = UserDefaults.standard.data(forKey: resumeKey) else { return nil }
        return try? JSONDecoder().decode(Resume.self, from: data)
    }
}

/// kCGAnyInputEventType, which Swift does not import.
private let anyInput = CGEventType(rawValue: ~0)!
