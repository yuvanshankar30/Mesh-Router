import Foundation

/// Stands in for the package of the same name in `test.sh`, so the bridge to it compiles without a download.
/// The app's build uses the real one.
public final class ParakeetSpeech: Sendable {
    public init() {}
    public func load(from folder: URL) async throws {}
    public func unload() {}
    public func hear(_ sound: URL, language: String?) async throws -> String { "" }
}
