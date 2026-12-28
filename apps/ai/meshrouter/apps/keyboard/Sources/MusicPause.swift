import Foundation

/// Other audio that was paused for a recording, and when it may go on (as in OpenWhispr).
final class MusicPause {
    /// WebKit gives up its audio session a moment after the mic stops. A session of ours started before that
    /// would only cut into WebKit's, and the music would stay paused.
    static let wait: TimeInterval = 0.5
    /// iOS may freeze the keyboard as it closes. Music that starts by itself long after is worse than none.
    static let latest = Duration.seconds(5)

    struct Session {
        var isOtherPlaying: () -> Bool
        /// Takes the audio, which pauses the others.
        var take: () -> Bool
        /// Lets it go, and tells the others to go on or not.
        var end: (_ othersGoOn: Bool) -> Void
    }

    private let session: Session
    private let now: () -> ContinuousClock.Instant
    private let after: (TimeInterval, @escaping @MainActor () -> Void) -> Void
    private var isHeld = false
    private var isRecording = false
    /// By a clock that goes on while the phone sleeps.
    private var stoppedAt = ContinuousClock.now
    /// Numbers each wait, so only the newest counts.
    private var waiting = 0

    init(
        session: Session, now: @escaping () -> ContinuousClock.Instant = { .now },
        after: @escaping (TimeInterval, @escaping @MainActor () -> Void) -> Void
    ) {
        self.session = session
        self.now = now
        self.after = after
    }

    func recordingStarts() {
        isRecording = true
        if !isHeld, session.isOtherPlaying() { isHeld = session.take() }
    }

    /// Also for a page that never says "released".
    func recordingStopped() {
        isRecording = false
        stoppedAt = now()
        giveBackSoon()
    }

    /// The page's audio is closed: the wait counts from here, but not the age.
    func pageReleased() { giveBackSoon() }

    private func giveBackSoon() {
        guard isHeld, !isRecording else { return }
        waiting += 1
        let mine = waiting
        after(Self.wait) { [weak self] in
            if let self, mine == waiting { giveBack() }
        }
    }

    private func giveBack() {
        guard isHeld, !isRecording else { return }
        isHeld = false
        guard now() - stoppedAt <= Self.latest else { return session.end(false) }
        // Already playing again: leave it alone. A session cut into sends no notice until taken back.
        if !session.isOtherPlaying() { _ = session.take() }
        session.end(true)
    }
}
