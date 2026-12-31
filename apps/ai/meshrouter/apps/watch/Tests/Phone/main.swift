// PhoneLink.swift with an iPhone that never answers.
import Foundation
import WatchConnectivity

/// Why asking the iPhone ended, or nil if it is still waiting after 10 seconds.
func ask() async throws -> (any Error)? {
    var got: (any Error)?
    let asking = Task {
        do { _ = try await PhoneLink.shared.code(for: "challenge") } catch { got = error }
    }
    // Without a limit this never ends, so the test does not wait on the task.
    for _ in 0..<100 where got == nil { try await Task.sleep(for: .milliseconds(100)) }
    asking.cancel()
    return got
}

var passed = true
func check(_ condition: Bool, _ name: String) {
    if !condition { passed = false }
    print(condition ? name : "FAILED: \(name)")
}

// The app waits 5 seconds for the link to the iPhone to start.
check(try await ask() as? PhoneLinkError == .phoneMissing, "a link that never starts is given up on")
// Then for the answer itself. The test does not sit through the app's 20 seconds.
check(PhoneLink.shared.replyLimit == .seconds(20), "the iPhone has 20 seconds to answer")
WCSession.default.activationState = .activated
WCSession.default.isReachable = true
PhoneLink.shared.replyLimit = .milliseconds(50)
check(try await ask() as? PhoneLinkError == .phoneMissing, "a silent iPhone is given up on")

// The dictation key and settings over the same link.
check(await PhoneLink.shared.dictation() == nil, "a silent iPhone gives no key")
PhoneLink.shared.replyLimit = .seconds(5)
var casual = DictationSettings()
casual.tone = .casual
casual.language = "de"
casual.words = ["Kubernetes"]
WCSession.default.reply = PhoneDictation.key("gsk_watch_test", casual).message
check(await PhoneLink.shared.dictation() == .key("gsk_watch_test", casual), "the iPhone's key and settings arrive")
check(WCSession.default.sent.last?["dictation"] as? Bool == true, "the watch asks for the key")
WCSession.default.reply = PhoneDictation.removed.message
check(await PhoneLink.shared.dictation() == .removed, "the key was removed")
WCSession.default.reply = PhoneDictation.unreadable.message
check(await PhoneLink.shared.dictation() == .unreadable, "the key can't be read now")
WCSession.default.reply = [:]
check(await PhoneLink.shared.dictation() == nil, "an empty answer from an older iPhone app is unknown")

// The computers over the same link.
check(await PhoneLink.shared.computers() == nil, "an older iPhone app knows no computers")
let one = #"[{"id":"env-s","label":"Studio","address":"http://192.0.2.7:3773","key":"key-s"}]"#
WCSession.default.reply = PhoneComputers.answer(.list(Data(one.utf8)))
let studio = DirectComputer(id: "env-s", label: "Studio", address: "http://192.0.2.7:3773", key: "key-s")
check(await PhoneLink.shared.computers() == [studio], "the iPhone's computers arrive")
check(PhoneComputers.isRequest(WCSession.default.sent.last ?? [:]), "the watch asks for them")
WCSession.default.reply = PhoneComputers.answer(.unreadable)
check(await PhoneLink.shared.computers() == nil, "a locked iPhone changes nothing")
WCSession.default.isReachable = false
check(await PhoneLink.shared.computers() == nil, "nor does one that is away")
var told: [[String]] = []
PhoneLink.shared.whenComputersChange = { told.append($0) }
PhoneLink.shared.session(.default, didReceiveApplicationContext: PhoneComputers.context(.list(Data(one.utf8))) ?? [:])
PhoneLink.shared.session(.default, didReceiveApplicationContext: ["something": "else"])
try await Task.sleep(for: .milliseconds(100))
check(told == [["env-s"]], "the ids come also from an iPhone that is away")

// The iPhone coming into reach, once per event.
var reached = 0
PhoneLink.shared.whenReachable = { reached += 1 }
PhoneLink.shared.activate()
func reachability(_ reachable: Bool) async throws {
    WCSession.default.isReachable = reachable
    WCSession.default.delegate?.sessionReachabilityDidChange(.default)
    try await Task.sleep(for: .milliseconds(100))
}
try await reachability(false)
check(reached == 0, "an iPhone going out of reach asks nothing")
try await reachability(true)
check(reached == 1, "an iPhone coming into reach is noticed once")
exit(passed ? 0 : 1)
