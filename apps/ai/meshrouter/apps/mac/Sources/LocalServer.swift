// This Mac's own MeshRouter server: finding it, and MeshRouter's one-use pairing to get in. Being able to run
// its program on its own data, as the same macOS user, is the proof.
import Foundation

struct LocalServer: Equatable, Sendable {
    /// The data folder the server runs on.
    let base: URL
    let address: Origin
    /// The server's program and its entry file.
    let cli: [String]

    struct Folder {
        let base: URL
        /// False for the older folder in the person's home, where a server without `cli` is another app and not an old MeshRouter.
        let meshRouter: Bool
    }

    static func folders(home: URL = FileManager.default.homeDirectoryForCurrentUser) -> [Folder] {
        let runner = home.appending(path: "Library/Application Support/MeshRouter/runner")
        return [
            Folder(base: runner.appending(path: "data"), meshRouter: true),
            Folder(base: runner.appending(path: OldNames.dataFolder), meshRouter: true),
            Folder(base: home.appending(path: ".meshrouter"), meshRouter: true),
            Folder(base: home.appending(path: OldNames.homeFolder), meshRouter: false),
        ]
    }

    private struct Record: Decodable {
        let pid: Int32
        let port: Int
        let origin: String
        let cli: [String]?
    }

    /// The first folder with a server that runs. Nothing is sent to any address. Blocks on `lsof`.
    static func find(in folders: [Folder] = folders(), user: uid_t = getuid()) -> (LocalState, LocalServer?) {
        var state = LocalState.none
        for folder in folders {
            let file = folder.base.appending(path: "userdata/server-runtime.json")
            guard let record = read(file, user: user), let address = loopback(record.origin, port: record.port),
                  listens(pid: record.pid, at: address) else { continue }
            guard let cli = record.cli, cli.count == 2, cli.allSatisfy({ $0.hasPrefix("/") }) else {
                if folder.meshRouter, record.cli == nil { state = .tooOld }
                continue
            }
            return (.running, LocalServer(base: folder.base, address: address, cli: cli))
        }
        return (state, nil)
    }

    /// Only a plain file of this user's that nobody else can write is believed: it names a program to run.
    private static func read(_ file: URL, user: uid_t) -> Record? {
        guard let about = try? FileManager.default.attributesOfItem(atPath: file.path(percentEncoded: false)),
              about[.type] as? FileAttributeType == .typeRegular,
              (about[.ownerAccountID] as? NSNumber)?.uint32Value == user,
              let mode = (about[.posixPermissions] as? NSNumber)?.intValue, mode & 0o022 == 0,
              let data = try? Data(contentsOf: file) else { return nil }
        return try? JSONDecoder().decode(Record.self, from: data)
    }

    /// The recorded address, only if it is this Mac's loopback by number.
    private static func loopback(_ text: String, port: Int) -> Origin? {
        guard (1...65535).contains(port), let url = URL(string: text), let origin = Origin(url: url),
              origin.scheme == "http", ["127.0.0.1", "::1", "[::1]"].contains(origin.host), origin.port == port
        else { return nil }
        return origin
    }

    /// Whether that process is the one listening. Without root `lsof` sees only this user's programs,
    /// so a dead server, another user's program or another listener on the port gets no request.
    private static func listens(pid: Int32, at address: Origin) -> Bool {
        guard pid > 0 else { return false }
        // The address's own family: another program may hold the same port in the other one.
        let family = address.host == "127.0.0.1" ? "4" : "6"
        let output = run(
            "/usr/sbin/lsof",
            ["-a", "-nP", "-p", "\(pid)", "-i\(family)TCP:\(address.port)", "-sTCP:LISTEN", "-t"])
        return output?.split(whereSeparator: \.isNewline).contains("\(pid)") == true
    }

    /// The program's output, or nil if it failed or took over 30 seconds.
    private static func run(_ program: String, _ arguments: [String]) -> String? {
        let process = Process()
        let pipe = Pipe()
        process.executableURL = URL(filePath: program)
        process.arguments = arguments
        process.standardInput = FileHandle.nullDevice
        process.standardOutput = pipe
        process.standardError = FileHandle.nullDevice
        guard (try? process.run()) != nil else { return nil }
        let pid = process.processIdentifier
        let limit = DispatchSource.makeTimerSource(queue: .global())
        limit.setEventHandler { kill(pid, SIGKILL) }
        limit.schedule(deadline: .now() + 30)
        limit.resume()
        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit()
        limit.cancel()
        return process.terminationStatus == 0 ? String(data: data, encoding: .utf8) : nil
    }

    /// The server's session cookies, and no others.
    static func cookies(_ all: [HTTPCookie], for address: Origin) -> [HTTPCookie] {
        let bare = { (host: String) in host.trimmingCharacters(in: ["[", "]"]) }
        return all.filter {
            $0.name.hasPrefix(OldNames.sessionCookie) && bare($0.domain) == bare(address.host) && !$0.isSecure
                && ($0.expiresDate.map { $0 > Date() } ?? true)
        }
    }

    /// The address to open: the app if the server knows these cookies, else a one-use pairing link.
    /// Nil if neither works. The link is never logged or put in a command line.
    func entry(cookies: [HTTPCookie]) async -> URL? {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpCookieStorage = nil
        configuration.httpShouldSetCookies = false
        configuration.urlCache = nil
        configuration.urlCredentialStorage = nil
        configuration.connectionProxyDictionary = [:]
        configuration.timeoutIntervalForRequest = 5
        let session = URLSession(configuration: configuration, delegate: NoRedirects(), delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }
        var request = URLRequest(url: address.url("/api/auth/session"))
        for (name, value) in HTTPCookie.requestHeaderFields(with: Self.cookies(cookies, for: address)) {
            request.setValue(value, forHTTPHeaderField: name)
        }
        guard let (data, response) = try? await session.data(for: request),
              (response as? HTTPURLResponse)?.statusCode == 200,
              let body = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let signedIn = body["authenticated"] as? Bool else { return nil }
        if signedIn { return address.url("/") }
        return await Task.detached { pair() }.value
    }

    private func pair() -> URL? {
        let output = Self.run(cli[0], [
            cli[1], "auth", "pairing", "create", "--base-dir", base.path(percentEncoded: false),
            "--base-url", address.string, "--ttl", "1m", "--label", "MeshRouter for Mac", "--json",
        ])
        guard let output,
              let body = try? JSONSerialization.jsonObject(with: Data(output.utf8)) as? [String: Any],
              let link = (body["pairUrl"] as? String).flatMap(URL.init(string:)),
              Origin(url: link) == address, link.path() == "/pair" else { return nil }
        return link
    }
}
