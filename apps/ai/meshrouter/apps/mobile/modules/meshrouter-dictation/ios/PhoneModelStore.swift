import Foundation

/// The speech model's files on this iPhone, for the Dictation tab. The app fills it in from
/// `apps/mobile/local-speech-start`; without that, speech on the iPhone isn't offered.
open class PhoneModelStore: @unchecked Sendable {
  nonisolated(unsafe) public static var shared: PhoneModelStore?

  /// Told about each step of a download, on any thread.
  public var onChange: (([String: Any]) -> Void)?

  public init() {}

  /// Whether this iPhone has the memory and the chip for it.
  open var isSupported: Bool { false }
  open var totalBytes: Int { 0 }
  /// Bytes all of it takes on this iPhone now.
  open var usedBytes: Int { 0 }
  /// `state` and `bytes`, as `PhoneModelState` in `meshrouterDictation.types.ts` has them.
  open var state: [String: Any] { [:] }
  open func start() {}
  /// Keeps what has arrived.
  open func stop() {}
  /// Also goes back to Groq.
  open func delete() throws {}

  /// Finds the app's part by its Objective-C name.
  static func find() {
    let start = NSClassFromString("MeshRouterLocalSpeechStart") as? NSObject.Type
    _ = start?.perform(NSSelectorFromString("start"))
  }
}
