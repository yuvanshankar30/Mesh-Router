/// Whether the recorder's web page is worth keeping. A sound page answers a device listing at once;
/// one that doesn't is the one whose microphone request would hang.
struct PageHealth {
    /// A little under the shortest wait for sound, because the model's clock starts a moment earlier.
    private static let hopeless = 2.9

    private(set) var answered = false
    /// The recording under way was asked for before the page had answered.
    private var cold = false

    mutating func answer() { answered = true }
    mutating func startRecording() { cold = !answered }

    /// A second after loading, with nothing being recorded.
    var replaceWhenIdle: Bool { !answered }
    /// No sound after 1.5 s. A cold start needs about 1.9 s, so a page that has answered since gets to finish.
    var replaceSilentStart: Bool { !(cold && answered) }
    /// Stopped after `waited` seconds. A page that gave no sound in all that time would give none next time:
    /// it can hang without an error, and it outlives the keyboard's closing.
    static func replaceStopped(heard: Bool, waited: Double) -> Bool { !heard && waited >= hopeless }
}
