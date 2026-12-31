import CryptoKit
import Foundation
import XCTest

@testable import LocalSpeech

/// Stands in for Hugging Face. No network.
private final class Server: URLProtocol, @unchecked Sendable {
    struct Request: Sendable {
        var path: String
        var range: String?
        var cellular: Bool
    }
    struct State: Sendable {
        var files: [String: Data] = [:]
        var requests: [Request] = []
        /// Sends this many bytes and then loses the connection.
        var breaksAfter: Int?
        var ignoresRange = false
        var status: Int?
        var hangs = false
    }
    static let state = Locked(State())

    static var configuration: URLSessionConfiguration {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [Server.self]
        return configuration
    }
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}
    override func startLoading() {
        let path = String(request.url!.path.dropFirst(3))
        let range = request.value(forHTTPHeaderField: "Range")
        let state = Self.state.with { state in
            state.requests.append(Request(path: path, range: range, cellular: request.allowsCellularAccess))
            return state
        }
        var data = state.files[path] ?? Data()
        var status = state.status ?? (state.files[path] == nil ? 404 : 200)
        if status == 200, !state.ignoresRange, let range, let start = Int(range.dropFirst(6).dropLast()) {
            data = data.dropFirst(start)
            status = 206
        }
        let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        if let stop = state.breaksAfter, data.count > stop {
            client?.urlProtocol(self, didLoad: Data(data.prefix(stop)))
            if state.hangs { return }
            // The session drops bytes that come with the error.
            Thread.sleep(forTimeInterval: 0.05)
            client?.urlProtocol(self, didFailWithError: URLError(.networkConnectionLost))
            return
        }
        client?.urlProtocol(self, didLoad: Data(data))
        client?.urlProtocolDidFinishLoading(self)
    }
}

final class DownloadTests: XCTestCase {
    private var folder: URL!
    private let small = Data("vocabulary".utf8)
    private let large = Data((0..<200_000).map { UInt8(truncatingIfNeeded: $0 &* 31) })

    override func setUp() {
        folder = FileManager.default.temporaryDirectory.appending(path: "local-speech-\(UUID().uuidString)/model")
        try! FileManager.default.createDirectory(
            at: folder.deletingLastPathComponent(), withIntermediateDirectories: true)
        let files = ["vocab.json": small, "Encoder.mlmodelc/weights/weight.bin": large]
        Server.state.with { $0 = Server.State(files: files) }
    }
    override func tearDown() { try? FileManager.default.removeItem(at: folder.deletingLastPathComponent()) }

    private func files(hash: String? = nil) -> ModelFiles {
        func sum(_ data: Data) -> String { SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined() }
        return ModelFiles(source: URL(string: "https://example.com/m/")!, files: [
            .init(path: "vocab.json", size: small.count, sha256: sum(small)),
            .init(path: "Encoder.mlmodelc/weights/weight.bin", size: large.count, sha256: hash ?? sum(large)),
        ])
    }
    private func download(hash: String? = nil, space: Int = .max) -> (ModelDownload, Locked<[ModelDownload.State]>) {
        let seen = Locked<[ModelDownload.State]>([])
        let download = ModelDownload(
            files: files(hash: hash), folder: folder, mark: "complete", configuration: Server.configuration,
            freeSpace: { space }, onChange: { state in seen.with { $0.append(state) } })
        return (download, seen)
    }
    private func end(_ download: ModelDownload) async -> ModelDownload.State {
        for _ in 0..<2_000 {
            switch download.state {
            case .downloading, .waitingForWiFi: try? await Task.sleep(for: .milliseconds(2))
            default: return download.state
            }
        }
        return download.state
    }
    private var marked: Bool { FileManager.default.fileExists(atPath: folder.appending(path: "complete").path) }
    private var requests: [Server.Request] { Server.state.with { $0.requests } }

    func testTheRealListIsWhole() {
        let model = ModelFiles.parakeetUltra
        XCTAssertEqual(model.bytes, 632_160_123)
        XCTAssertEqual(Set(model.files.map(\.path)).count, model.files.count)
        XCTAssertTrue(model.files.allSatisfy { $0.sha256.count == 64 && $0.size > 0 })
        XCTAssertTrue(model.source.absoluteString.contains("95eaa59a39d4394f047a4dc5cce480388a60d1b6"))
        for part in ["Preprocessor", "Encoder", "Decoder", "JointDecisionv3"] {
            for file in ["model.mil", "coremldata.bin", "weights/weight.bin"] {
                XCTAssertTrue(model.files.contains { $0.path == "\(part).mlmodelc/\(file)" }, "\(part) \(file)")
            }
        }
    }

    func testBringsEveryFileAndMarksThemLast() async throws {
        let (download, seen) = download()
        XCTAssertEqual(download.state, .missing(0))
        download.start()
        let state = await end(download)
        XCTAssertEqual(state, .ready)
        XCTAssertTrue(marked)
        XCTAssertEqual(try Data(contentsOf: folder.appending(path: "Encoder.mlmodelc/weights/weight.bin")), large)
        XCTAssertEqual(seen.with { $0.last }, .ready)
        XCTAssertTrue(requests.allSatisfy { !$0.cellular }, "Wi-Fi only")
        // Nothing is left half done, and a second start asks for nothing.
        download.start()
        XCTAssertEqual(requests.count, 2)
        XCTAssertFalse(FileManager.default.fileExists(atPath: folder.appending(path: "vocab.json.part").path))
    }

    func testGoesOnWhereTheConnectionBroke() async {
        Server.state.with { $0.breaksAfter = 70_000 }
        let (first, _) = download()
        first.start()
        let half = await end(first)
        XCTAssertEqual(half, .missing(small.count + 70_000))
        XCTAssertFalse(marked, "half a model is never ready")
        // The next start of the app goes on from there.
        Server.state.with { $0.breaksAfter = nil }
        let (second, _) = download()
        XCTAssertEqual(second.state, .missing(small.count + 70_000))
        second.start()
        let state = await end(second)
        XCTAssertEqual(state, .ready)
        XCTAssertEqual(requests.last?.range, "bytes=70000-")
        XCTAssertEqual(requests.filter { $0.path == "vocab.json" }.count, 1, "a finished file is not asked for again")
    }

    func testStartsAFileAgainWhenTheServerSendsAllOfIt() async {
        Server.state.with { $0.breaksAfter = 70_000 }
        let (first, _) = download()
        first.start()
        _ = await end(first)
        Server.state.with { $0.breaksAfter = nil; $0.ignoresRange = true }
        first.start()
        let state = await end(first)
        XCTAssertEqual(state, .ready)
    }

    func testRefusesABadChecksum() async {
        let (download, _) = download(hash: String(repeating: "0", count: 64))
        download.start()
        let state = await end(download)
        XCTAssertEqual(state, .failed)
        XCTAssertFalse(marked)
        let part = folder.appending(path: "Encoder.mlmodelc/weights/weight.bin.part")
        XCTAssertFalse(FileManager.default.fileExists(atPath: part.path), "bad bytes are not kept")
        XCTAssertEqual(download.bytesHere, small.count, "what did arrive still takes room")
    }

    func testAnErrorPageIsAFailure() async {
        Server.state.with { $0.status = 503 }
        let (download, _) = download()
        download.start()
        let state = await end(download)
        XCTAssertEqual(state, .failed)
    }

    func testStopKeepsTheBytesAndGoesOn() async {
        Server.state.with { $0.breaksAfter = 70_000; $0.hangs = true }
        let (download, seen) = download()
        download.start()
        for _ in 0..<1_000 where download.state != .downloading(small.count + 70_000) {
            try? await Task.sleep(for: .milliseconds(2))
        }
        download.stop()
        XCTAssertEqual(download.state, .missing(small.count + 70_000))
        XCTAssertEqual(download.bytesHere, small.count + 70_000)
        XCTAssertEqual(seen.with { $0.last }, .missing(small.count + 70_000))
        Server.state.with { $0.breaksAfter = nil }
        download.start()
        let state = await end(download)
        XCTAssertEqual(state, .ready)
    }

    func testNeedsSpace() async {
        let (download, _) = download(space: 1_000_000_000)
        download.start()
        XCTAssertEqual(download.state, .noSpace)
        XCTAssertTrue(requests.isEmpty)
        XCTAssertEqual(download.bytesHere, 0)
    }

    func testCountsAndDeletesWhatIsHereWithoutSpace() async throws {
        Server.state.with { $0.breaksAfter = 70_000 }
        let (first, _) = download()
        first.start()
        _ = await end(first)
        let (second, _) = download(space: 0)
        second.start()
        XCTAssertEqual(second.state, .noSpace)
        XCTAssertEqual(second.bytesHere, small.count + 70_000)
        try second.delete()
        XCTAssertEqual(second.bytesHere, 0)
        XCTAssertEqual(second.state, .missing(0))
    }

    func testDeletes() async throws {
        let (download, _) = download()
        download.start()
        _ = await end(download)
        try download.delete()
        XCTAssertEqual(download.state, .missing(0))
        XCTAssertFalse(FileManager.default.fileExists(atPath: folder.path))
    }
}
