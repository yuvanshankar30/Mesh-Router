import Foundation

/// Everything the keyboard's screen shows.
struct KeyboardState: Equatable {
    enum Phase: Equatable {
        case idle
        /// Microphone asked for, no real sound yet.
        case starting
        case listening
        /// `slow` after 3 seconds: "Taking longer than usual".
        case writing(slow: Bool)
    }

    var phase = Phase.idle
    /// The saved one, for the app and the Watch too.
    var tone = Tone.formal
    /// The tones that work now. The others show, but can't be chosen.
    var tones = Tone.allCases
    /// Why the iPhone can't write Casual and Short itself.
    var toneObstacle: ToneObstacle?
    /// False without Full Access: the keyboard can't dictate then.
    var hasTone = true
    /// Done was pressed before the speech model on the iPhone was loaded.
    var isPreparing = false
    var level = 0.0
    var seconds = 0.0
    var message: KeyboardMessage?
    /// Until anything else is typed or the cursor moves.
    var canUndo = false
    /// Beside Undo, when clean-up changed the words.
    var canUsePlainWords = false
    /// A finished text waits in the store.
    var canInsertLast = false

    /// What the next text is written in: Clean, when the saved tone doesn't work now. Without any, nothing is written.
    var toneInUse: Tone { tones.isEmpty || tones.contains(tone) ? tone : .clean }
}

/// Everything there is to say. Each brings its own buttons.
enum KeyboardMessage: Equatable {
    /// Without Full Access everything works but dictating.
    case needsFullAccess
    /// Retry and Discard, except `heardNothing`: Send anyway and Discard. `noKey` and `badKey` point to the app.
    case problem(DictationProblem)
    /// Try tone again.
    case plainWords(PlainReason)
    /// All that was said was taken back, or was only filler: nothing went in. A note without a button.
    case nothingToWrite
    /// Closed while listening: Write it and Discard.
    case cutOff(seconds: Double)
    /// Says why, and the way out: dictate in the MeshRouter app, come back, Insert last.
    case microphone(RecorderProblem)
}

enum KeyboardAction: Equatable {
    case dictate, done, cancel
    /// Also "Send anyway" and "Write it".
    case retry(evenIfQuiet: Bool)
    case discard
    /// After iOS ended the speech model twice.
    case tryModelAgain
    case undo, usePlainWords, tryToneAgain, insertLast
    case setTone(Tone)
}
