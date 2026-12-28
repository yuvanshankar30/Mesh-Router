import Foundation

/// The microphone behind the keyboard. The real one is a small web page; tests bring a fake.
@MainActor
protocol DictationRecorder: AnyObject {
    /// Called on the main thread, and never again after `finish` or `stop` until the next `start`.
    var onEvent: ((RecorderEvent) -> Void)? { get set }

    /// Gets ready with the microphone off. Call when the keyboard appears.
    func load()
    /// Turns the microphone on and writes sound to `file`, in the form of `DictationNames.keptSoundFile`.
    func start(into file: URL)
    /// Waits for the last block of sound, then turns the microphone off. Returns the seconds recorded.
    func finish() async -> Double
    /// Microphone off at once, for Cancel and closing. The file keeps what it has. Returns the seconds recorded.
    @discardableResult func stop() -> Double
}

enum RecorderEvent: Equatable {
    /// The first sound that isn't pure zero: only now is it "Listening".
    case started
    /// Loudness from 0 to 1.
    case level(Double)
    /// Another sound took over, or no data came for 6 seconds. The microphone is off; write what was heard.
    case interrupted
    /// Nothing was recorded.
    case failed(RecorderProblem)
}

enum RecorderProblem: Equatable {
    /// Below iOS 26.
    case oldSystem
    /// No real sound within 3 seconds.
    case noSound
    case notAllowed
    case inCall
    case lockdownMode
}
