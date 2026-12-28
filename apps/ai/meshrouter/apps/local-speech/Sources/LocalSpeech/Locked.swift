import os

/// A value behind a lock.
final class Locked<Value>: Sendable {
    private let lock: OSAllocatedUnfairLock<Value>
    init(_ value: sending Value) { lock = OSAllocatedUnfairLock(uncheckedState: value) }
    func with<Result>(_ body: (inout Value) throws -> Result) rethrows -> Result {
        try lock.withLockUnchecked(body)
    }
}
