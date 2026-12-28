import os

/// Dictations in flight, so JavaScript can cancel one by its id. A cancel may arrive before its job.
nonisolated final class DictationJobs: Sendable {
  private struct State {
    var running: [String: Task<DictationResult, any Error>] = [:]
    var cancelledEarly: Set<String> = []
  }
  private let state = OSAllocatedUnfairLock(initialState: State())

  func run(
    _ id: String, _ work: @escaping @Sendable () async throws -> DictationResult
  ) async throws -> DictationResult {
    let started: Task<DictationResult, any Error>? = state.withLock {
      if $0.cancelledEarly.remove(id) != nil { return nil }
      let task = Task { try await work() }
      $0.running[id] = task
      return task
    }
    guard let task = started else { throw CancellationError() }
    defer { state.withLock { $0.running[id] = nil } }
    let result = try await task.value
    if task.isCancelled { throw CancellationError() }
    return result
  }

  func cancel(_ id: String) {
    state.withLock {
      if let task = $0.running[id] { task.cancel() } else { $0.cancelledEarly.insert(id) }
    }
  }
}
