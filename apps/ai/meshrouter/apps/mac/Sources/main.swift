import AppKit

// A second copy would be a second window, unless it is here to replace the first.
if Updater.replaced() == nil, let id = Bundle.main.bundleIdentifier,
   let other = NSRunningApplication.runningApplications(withBundleIdentifier: id)
       .first(where: { $0 != .current && !$0.isTerminated }) {
    other.activate()
    exit(0)
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
