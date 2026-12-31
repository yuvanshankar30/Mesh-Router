import Foundation

/// The words and buttons of the keyboard. English only, like the Watch.
struct KeyboardButton: Equatable {
    var title: String
    var action: KeyboardAction
}

/// A message with its buttons.
struct KeyboardNotice: Equatable {
    /// Only said to VoiceOver: the bar shows it as Insert last.
    static let waiting = "Your last text is waiting."

    var text: String
    /// The main one last.
    var buttons: [KeyboardButton]
    /// A line in the bar. Otherwise a card over the keys.
    var isNote = false
}

extension KeyboardMessage {
    /// Says the recording is kept only when there is one.
    func text(kept: Bool) -> String {
        kept ? text : text.replacingOccurrences(of: " Your recording is kept.", with: "")
    }

    /// The most room each kind of card or note can need, with its buttons.
    static let longest: [(KeyboardMessage, [String])] = [
        (.problem(.limit(seconds: 5_400)), ["Discard", "Send anyway"]),
        (.problem(.keyUnreadable), ["Discard", "Retry"]),
        (.problem(.lost), ["Discard", "Retry"]),
        (.problem(.blocked), ["Discard", "Retry"]),
        (.microphone(.noSound), ["Insert last", "Try again"]),
        (.microphone(.lockdownMode), ["Insert last"]),
        (.needsFullAccess, []),
        (.plainWords(.cleanupLimit), ["Try tone again"]),
        (.problem(.modelMissing), ["Discard", "Retry"]),
        (.problem(.keyboardTooSmall), ["Discard", "Retry"]),
        (.problem(.modelStopped), ["Discard", "Try again"]),
        (.problem(.languageNotOnPhone), ["Discard", "Retry"]),
    ]

    var text: String {
        switch self {
        case .needsFullAccess:
            "To dictate, turn on Full Access: Settings > General > Keyboard > Keyboards > MeshRouter."
        case .problem(let problem): Self.text(problem)
        case .plainWords(.cleanupSlow): "Plain words used: clean-up was slow."
        case .plainWords(.cleanupLimit): "Plain words used: Groq’s limit is reached."
        case .plainWords(.cleanupFailed): "Plain words used: clean-up didn’t work."
        case .plainWords(.cleanupOffline): "Plain words used: no internet."
        case .nothingToWrite: "Nothing to write."
        case .cutOff(let seconds): "You were cut off at \(Self.clock(seconds))."
        case .microphone(.oldSystem): "This needs iOS 26. Dictate in the MeshRouter app, then tap Insert last."
        case .microphone(.noSound): "The mic didn’t start. Dictate in the MeshRouter app, then tap Insert last."
        case .microphone(.notAllowed): "The mic is off for MeshRouter. Turn it on in MeshRouter > Dictation."
        case .microphone(.inCall): "You can’t dictate during a call."
        case .microphone(.lockdownMode):
            "Lockdown Mode blocks the mic here. Use the MeshRouter app, then tap Insert last."
        }
    }

    private static func text(_ problem: DictationProblem) -> String {
        switch problem {
        case .noKey: "Add your Groq key in MeshRouter > Dictation."
        case .badKey: "Groq refused your key. Replace it in MeshRouter > Dictation."
        case .keyUnreadable: "Your Groq key can’t be read yet. Unlock your iPhone, then try again."
        case .offline: "No internet. Your recording is kept."
        case .lost: "The connection broke. Try another network. Your recording is kept."
        case .slow: "Groq took too long. Your recording is kept."
        case .limit(let seconds?):
            "Groq’s limit is reached. Try again in \(DictationProblem.wait(seconds)). Your recording is kept."
        case .limit(nil): "Groq’s limit is reached. Try again later. Your recording is kept."
        // Shorter than the app's words, to stay within two lines.
        case .blocked: "Groq blocked this. Turn off your VPN or check your key. Your recording is kept."
        case .heardNothing: "Didn’t hear anything."
        // Never shown: a slip says nothing.
        case .tooShort: ""
        case .tooLong: "This recording is too long. The limit is 5 minutes."
        case .failed: "That didn’t work. Your recording is kept."
        case .modelMissing: "Download the model in MeshRouter > Dictation, or choose Groq there."
        case .keyboardTooSmall:
            "Too little memory here. Dictate in the MeshRouter app, then tap Insert last."
        case .modelStopped: "The model stopped twice. Try again, or choose Groq in MeshRouter > Dictation."
        case .languageNotOnPhone:
            "The model doesn’t know this language. Choose another or Groq in MeshRouter."
        }
    }

    static func clock(_ seconds: Double) -> String {
        String(format: "%d:%02d", Int(seconds) / 60, Int(seconds) % 60)
    }
}

extension KeyboardState {
    /// At the right of the bar.
    var status: String? {
        switch phase {
        case .idle: nil
        case .starting: "Starting…"
        case .listening:
            "Listening " + KeyboardMessage.clock(seconds)
                + (seconds < 270 ? "" : " of " + KeyboardMessage.clock(DictationEngine.longestRecording))
        case .writing where isPreparing: "Getting ready…"
        case .writing(slow: false): "Writing…"
        case .writing(slow: true): "Taking longer than usual"
        }
    }
}

extension KeyboardModel {
    private static let insertLast = KeyboardButton(title: "Insert last", action: .insertLast)

    /// The message's buttons, the main one last.
    var buttons: [KeyboardButton] {
        let discard = KeyboardButton(title: "Discard", action: .discard)
        let again = KeyboardButton(title: "Try again", action: .dictate)
        let last = state.canInsertLast ? [Self.insertLast] : []
        switch state.message {
        case .plainWords:
            return state.canUndo ? [KeyboardButton(title: "Try tone again", action: .tryToneAgain)] : []
        case .cutOff:
            return [discard, KeyboardButton(title: "Write it", action: .retry(evenIfQuiet: false))]
        case .problem(.heardNothing) where hasRecording:
            return [discard, KeyboardButton(title: "Send anyway", action: .retry(evenIfQuiet: true))]
        case .problem(.modelStopped):
            let ready = KeyboardButton(title: "Try again", action: .tryModelAgain)
            return (hasRecording ? [discard] : last) + [ready]
        // Try again would record over the kept one.
        case .problem where hasRecording, .microphone where hasRecording:
            return [discard, KeyboardButton(title: "Retry", action: .retry(evenIfQuiet: false))]
        case .microphone(.noSound): return last + [again]
        case .microphone(.oldSystem), .microphone(.lockdownMode), .problem(.keyboardTooSmall): return last
        // Only the settings help here, and the next opening looks again.
        case nil, .nothingToWrite, .needsFullAccess, .problem(.noKey), .problem(.modelMissing),
             .problem(.languageNotOnPhone): return []
        // Without a button the card would be a dead end.
        default: return [again]
        }
    }

    var notice: KeyboardNotice? {
        guard state.phase == .idle, let messageText else { return nil }
        switch state.message {
        case .plainWords, .nothingToWrite:
            return KeyboardNotice(text: messageText, buttons: buttons, isNote: true)
        default:
            return KeyboardNotice(text: messageText, buttons: buttons)
        }
    }

    /// A text waits, and no open card offers it.
    var barOffersLast: Bool {
        state.phase == .idle && state.canInsertLast
            && !(isVoiceOpen && notice?.buttons.contains(Self.insertLast) == true)
    }
}

extension KeyboardState {
    /// Why `tone` can't be chosen, or nil when it works. Apple Intelligence helps only where speech stays on the
    /// iPhone, and without a key that is where any tone works.
    func whyOff(_ tone: Tone) -> String? {
        if tones.contains(tone) { return nil }
        guard !tones.isEmpty, [.casual, .short].contains(tone) else { return "Needs a Groq key" }
        return switch toneObstacle {
        case .stopped: "Off for a day: iOS stopped it twice"
        case .language(let name): "Needs a Groq key in \(name)"
        case .noModel, nil: "Needs a Groq key or Apple Intelligence"
        }
    }

    /// Why the saved tone isn't used now.
    var toneNote: String? {
        guard let why = whyOff(tone) else { return nil }
        if tone == .own { return "\(tone.title) need a Groq key" }
        return "\(tone.title) \(why.hasPrefix("Off") ? "is " : "")\(why.prefix(1).lowercased())\(why.dropFirst())"
    }

    /// Under the six tones, when some don't work.
    var tonesNote: String? {
        if tones.isEmpty { return "Tones need a Groq key." }
        if tones.contains(.own) { return nil }
        let needs = if tones.contains(.casual) { "My own instructions need a Groq key." } else {
            switch toneObstacle {
            case .stopped:
                "Casual and Short are off for a day: iOS stopped Apple’s model twice. A Groq key turns on all tones."
            case .language(let name): "In \(name), Casual and Short need a Groq key. So do My own instructions."
            case .noModel, nil:
                "Casual and Short need a Groq key or Apple Intelligence, My own instructions a Groq key."
            }
        }
        if toneInUse == tone { return needs }
        return "\(needs) Until then, \(tone.title) \(tone == .own ? "write" : "writes") like Clean."
    }
}

extension Tone {
    var title: String {
        switch self {
        case .formal: "Formal"
        case .clean: "Clean"
        case .casual: "Casual"
        case .short: "Short"
        case .exact: "Exact words"
        case .own: "My own instructions"
        }
    }
    /// On the tone button.
    var shortTitle: String { self == .own ? "My own" : title }
}
