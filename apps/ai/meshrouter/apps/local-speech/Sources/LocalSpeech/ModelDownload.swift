import Foundation

/// Brings the model's files into the folder the app and the keyboard share. Only while the app is open, and only
/// over Wi-Fi. A stopped download goes on where it was, also after the app was closed.
public final class ModelDownload: Sendable {
    public enum State: Equatable, Sendable {
        /// Bytes that are here already: 0 before the first try, more after a stop.
        case missing(Int)
        case downloading(Int)
        case waitingForWiFi(Int)
        /// Less than `neededSpace` is free.
        case noSpace
        case failed
        case ready
    }

    public static let neededSpace = 2_000_000_000

    public let files: ModelFiles
    private let folder: URL
    private let mark: URL
    private let configuration: URLSessionConfiguration
    private let freeSpace: @Sendable () -> Int
    private let onChange: @Sendable (State) -> Void

    private struct Job {
        var task: Task<Void, Never>?
        /// Stopped, but maybe still writing its last bytes. The next one waits for it.
        var ending: Task<Void, Never>?
        var number = 0
        var state: State?
        var toldAt = ContinuousClock.now - .seconds(1)
    }
    private let job = Locked(Job())

    /// `mark` is the name of the file written last, once every other one is there and checked.
    /// `onChange` comes at most four times a second while the bytes arrive, on any thread.
    public init(
        files: ModelFiles = .parakeetUltra, folder: URL, mark: String,
        configuration: URLSessionConfiguration = .ephemeral, freeSpace: (@Sendable () -> Int)? = nil,
        onChange: @escaping @Sendable (State) -> Void
    ) {
        self.files = files
        self.folder = folder
        self.mark = folder.appending(path: mark)
        let configuration = configuration.copy() as! URLSessionConfiguration
        configuration.allowsCellularAccess = false
        configuration.waitsForConnectivity = true
        configuration.urlCache = nil
        configuration.httpCookieStorage = nil
        configuration.timeoutIntervalForRequest = 60
        self.configuration = configuration
        self.freeSpace = freeSpace ?? {
            let parent = folder.deletingLastPathComponent()
            let values = try? parent.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey])
            // Unknown is no reason to refuse.
            return values?.volumeAvailableCapacityForImportantUsage.map(Int.init) ?? .max
        }
        self.onChange = onChange
    }

    public var state: State {
        if let state = job.with({ $0.state }) { return state }
        return FileManager.default.fileExists(atPath: mark.path) ? .ready : .missing(bytesHere)
    }

    /// Bytes of finished files and of the one half done, whatever the state.
    public var bytesHere: Int {
        files.files.reduce(0) { sum, file in
            let done = Self.size(place(file)) ?? Self.size(part(file)) ?? 0
            return sum + min(done, file.size)
        }
    }

    public func start() {
        let number = job.with { job -> Int? in
            guard job.task == nil else { return nil }
            job.number += 1
            return job.number
        }
        guard let number, state != .ready else { return }
        guard freeSpace() >= Self.neededSpace - bytesHere else { return settle(number, .noSpace) }
        tell(number, .downloading(bytesHere), always: true)
        let ending = job.with { $0.ending }
        let task = Task { [self] in
            await ending?.value
            do {
                try await bring(number)
                settle(number, nil)
            } catch is CancellationError {
                // `stop` or `delete` has said so already.
            } catch let error as URLError where Self.isInterrupted(error) {
                settle(number, nil)
            } catch let error as CocoaError where error.code == .fileWriteOutOfSpace {
                settle(number, .noSpace)
            } catch {
                settle(number, .failed)
            }
        }
        job.with { if $0.number == number, $0.state != nil { $0.task = task } else { task.cancel() } }
    }

    /// Keeps what has arrived.
    public func stop() {
        let stopped = job.with { job -> Bool in
            guard let task = job.task else { return false }
            task.cancel()
            job.ending = task
            job.task = nil
            job.number += 1
            job.state = nil
            return true
        }
        if stopped { onChange(state) }
    }

    /// Deletes the model, or what there is of it.
    public func delete() throws {
        job.with { job in
            job.task?.cancel()
            job.ending = job.task ?? job.ending
            job.task = nil
            job.number += 1
            job.state = nil
        }
        // First the mark, so half a model never counts as one.
        for url in [mark, folder] where FileManager.default.fileExists(atPath: url.path) {
            try FileManager.default.removeItem(at: url)
        }
        onChange(state)
    }

    // MARK: Steps

    private func bring(_ number: Int) async throws {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        var shared = folder
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? shared.setResourceValues(values)

        var before = 0
        for file in files.files {
            try Task.checkCancellation()
            // A finished file was checked before it got its name.
            if Self.size(place(file)) != file.size { try await bring(file, before: before, number) }
            before += file.size
        }
        try Task.checkCancellation()
        try Data().write(to: mark)
    }

    private func bring(_ file: ModelFiles.File, before: Int, _ number: Int) async throws {
        let part = part(file)
        try FileManager.default.createDirectory(
            at: part.deletingLastPathComponent(), withIntermediateDirectories: true)
        if (Self.size(part) ?? 0) > file.size { try FileManager.default.removeItem(at: part) }
        if Self.size(part) != file.size {
            let transfer = try Transfer(
                to: part, longest: file.size,
                onBytes: { [weak self] in self?.tell(number, .downloading(before + $0)) },
                onWaiting: { [weak self] in self?.tell(number, .waitingForWiFi(before + $0), always: true) })
            try await transfer.run(files.source.appending(path: file.path), configuration)
        }
        try Task.checkCancellation()
        guard Self.size(part) == file.size, try ModelFiles.checksum(of: part) == file.sha256 else {
            try? FileManager.default.removeItem(at: part)
            throw URLError(.cannotDecodeContentData)
        }
        try Task.checkCancellation()
        try? FileManager.default.removeItem(at: place(file))
        try FileManager.default.moveItem(at: part, to: place(file))
    }

    private func place(_ file: ModelFiles.File) -> URL { folder.appending(path: file.path) }
    private func part(_ file: ModelFiles.File) -> URL { folder.appending(path: file.path + ".part") }

    private static func size(_ url: URL) -> Int? {
        (try? FileManager.default.attributesOfItem(atPath: url.path)[.size] as? NSNumber)?.intValue
    }

    /// The connection went away, as when the person left the app: nothing is wrong with the download.
    private static func isInterrupted(_ error: URLError) -> Bool {
        [.networkConnectionLost, .notConnectedToInternet, .timedOut, .dataNotAllowed, .cancelled,
         .backgroundSessionWasDisconnected].contains(error.code)
    }

    /// Only the download under way may speak.
    private func tell(_ number: Int, _ state: State, always: Bool = false) {
        let tells = job.with { job -> Bool in
            guard job.number == number else { return false }
            let now = ContinuousClock.now
            job.state = state
            guard always || now - job.toldAt >= .milliseconds(250) else { return false }
            job.toldAt = now
            return true
        }
        if tells { onChange(state) }
    }

    /// The end. Null leaves it to the files to say.
    private func settle(_ number: Int, _ state: State?) {
        let tells = job.with { job -> Bool in
            guard job.number == number else { return false }
            job.task = nil
            job.number += 1
            job.state = state
            return true
        }
        if tells { onChange(self.state) }
    }
}

/// One file, added to what is there of it already.
private final class Transfer: NSObject, URLSessionDataDelegate, Sendable {
    private struct Progress {
        var bytes: Int
        var failure: (any Error)?
        var done: CheckedContinuation<Void, any Error>?
    }
    private let file: FileHandle
    private let longest: Int
    private let progress: Locked<Progress>
    private let onBytes: @Sendable (Int) -> Void
    private let onWaiting: @Sendable (Int) -> Void

    init(
        to url: URL, longest: Int, onBytes: @escaping @Sendable (Int) -> Void,
        onWaiting: @escaping @Sendable (Int) -> Void
    ) throws {
        if !FileManager.default.fileExists(atPath: url.path) {
            guard FileManager.default.createFile(atPath: url.path, contents: nil) else {
                throw CocoaError(.fileWriteUnknown)
            }
        }
        file = try FileHandle(forWritingTo: url)
        progress = Locked(Progress(bytes: Int(try file.seekToEnd())))
        self.longest = longest
        self.onBytes = onBytes
        self.onWaiting = onWaiting
    }

    func run(_ url: URL, _ configuration: URLSessionConfiguration) async throws {
        defer { try? file.close() }
        var request = URLRequest(url: url)
        request.allowsCellularAccess = false
        let start = progress.with { $0.bytes }
        if start > 0 { request.setValue("bytes=\(start)-", forHTTPHeaderField: "Range") }
        let session = URLSession(configuration: configuration, delegate: self, delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }
        let task = session.dataTask(with: request)
        try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { done in
                progress.with { $0.done = done }
                task.resume()
            }
        } onCancel: {
            task.cancel()
        }
        try Task.checkCancellation()
    }

    func urlSession(_ session: URLSession, taskIsWaitingForConnectivity task: URLSessionTask) {
        onWaiting(progress.with { $0.bytes })
    }

    func urlSession(
        _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest
    ) async -> URLRequest? {
        guard request.url?.scheme == "https" else { return nil }
        var request = request
        request.setValue(task.originalRequest?.value(forHTTPHeaderField: "Range"), forHTTPHeaderField: "Range")
        return request
    }

    func urlSession(
        _ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse
    ) async -> URLSession.ResponseDisposition {
        do {
            switch (response as? HTTPURLResponse)?.statusCode {
            case 206: break
            case 200:
                // The whole file, whatever was asked for.
                try file.truncate(atOffset: 0)
                progress.with { $0.bytes = 0 }
            default: throw URLError(.badServerResponse)
            }
            return .allow
        } catch {
            progress.with { $0.failure = error }
            return .cancel
        }
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        guard progress.with({ $0.failure == nil }) else { return }
        do {
            let bytes = progress.with { progress -> Int in
                progress.bytes += data.count
                return progress.bytes
            }
            guard bytes <= longest else { throw URLError(.dataLengthExceedsMaximum) }
            try file.write(contentsOf: data)
            onBytes(bytes)
        } catch {
            progress.with { $0.failure = error }
            dataTask.cancel()
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: (any Error)?) {
        let (done, failure) = progress.with { progress in
            defer { progress.done = nil }
            return (progress.done, progress.failure ?? error)
        }
        if let failure { done?.resume(throwing: failure) } else { done?.resume() }
    }
}
