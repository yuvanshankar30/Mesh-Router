// The tests compile this beside the engine, where there is no module to import.
#if canImport(MeshRouterDictation)
import MeshRouterDictation
#endif

extension PhoneDictation {
    /// What the iPhone tells the Watch. An unreadable Keychain, as before the first unlock after a
    /// restart, is said as such: only a key that is really gone is `removed`.
    nonisolated init(_ state: KeyState, settings: DictationSettings) {
        self = switch state {
        case .key(let key): .key(key, settings)
        case .unreadable: .unreadable
        case .none: .removed
        }
    }
}
