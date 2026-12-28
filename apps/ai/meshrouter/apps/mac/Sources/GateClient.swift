// The gate's requests. Cookies pass through here to the web view's store and nowhere else:
// this session keeps no cookies, no cache and no credentials.
import Foundation

enum SessionState: Equatable, Sendable { case signedIn, signedOut, unavailable }

/// Why connecting stopped, as the words to show.
struct ConnectProblem: Error, Equatable { let text: String }

enum FinishAnswer {
    case waiting
    case connected([HTTPCookie])
    case stopped(String)
}

/// A redirect would resend the code and verifier somewhere else.
final class NoRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(
        _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest
    ) async -> URLRequest? { nil }
}

struct GateClient: Sendable {
    let origin: Origin
    private let session: URLSession

    init(origin: Origin) {
        self.origin = origin
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpCookieStorage = nil
        configuration.httpShouldSetCookies = false
        configuration.urlCache = nil
        configuration.urlCredentialStorage = nil
        configuration.timeoutIntervalForRequest = 15
        session = URLSession(configuration: configuration, delegate: NoRedirects(), delegateQueue: nil)
    }

    /// The stored cookies this gate would receive.
    static func cookies(_ all: [HTTPCookie], for origin: Origin) -> [HTTPCookie] {
        all.filter {
            ($0.name == "__Host-mr_session" || $0.name == "mr_session")
                && $0.domain.lowercased() == origin.host
                && (!$0.isSecure || origin.scheme == "https")
                && ($0.expiresDate.map { $0 > Date() } ?? true)
        }
    }

    func check(cookies: [HTTPCookie], timeout: TimeInterval = 15) async -> SessionState {
        var request = URLRequest(url: origin.url("/gate/session"))
        request.timeoutInterval = timeout
        for (name, value) in HTTPCookie.requestHeaderFields(with: Self.cookies(cookies, for: origin)) {
            request.setValue(value, forHTTPHeaderField: name)
        }
        guard let (_, response) = try? await session.data(for: request),
              let status = (response as? HTTPURLResponse)?.statusCode else { return .unavailable }
        switch status {
        case 200: return .signedIn
        case 401: return .signedOut
        default: return .unavailable
        }
    }

    private func post(_ path: String, _ body: [String: String], cookies: [HTTPCookie] = []) async
        -> (Data, HTTPURLResponse)? {
        var request = URLRequest(url: origin.url(path))
        request.httpMethod = "POST"
        for (name, value) in HTTPCookie.requestHeaderFields(with: Self.cookies(cookies, for: origin)) {
            request.setValue(value, forHTTPHeaderField: name)
        }
        request.setValue(origin.string, forHTTPHeaderField: "Origin")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try? JSONEncoder().encode(body)
        guard let (data, response) = try? await session.data(for: request),
              let http = response as? HTTPURLResponse else { return nil }
        return (data, http)
    }

    /// Claims the code. The answer is the number the website shows.
    func connect(code: String, challenge: String, name: String) async throws(ConnectProblem) -> String {
        let answer = await post("/gate/app/connect", ["code": code, "challenge": challenge, "name": name])
        guard let (data, http) = answer, http.statusCode == 200,
              let body = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        else { throw ConnectProblem(text: ConnectText.problem(status: answer?.1.statusCode)) }
        if let number = body["number"] as? String, number.wholeMatch(of: /[0-9]{4}/) != nil { return number }
        if let number = body["number"] as? Int, (0..<10000).contains(number) {
            return String(format: "%04d", number)
        }
        throw ConnectProblem(text: ConnectText.offline)
    }

    /// Asks whether the website has approved. A lost or busy answer is asked again.
    func finish(code: String, verifier: String, cookies: [HTTPCookie]) async -> FinishAnswer {
        guard let (_, http) = await post(
            "/gate/app/connect/finish", ["code": code, "verifier": verifier], cookies: cookies)
        else { return .waiting }
        switch http.statusCode {
        case 204:
            let url = origin.url("/gate/app/connect/finish")
            let fresh = Self.cookies(Self.responseCookies(http, url: url), for: origin)
            return fresh.isEmpty ? .stopped(ConnectText.offline) : .connected(fresh)
        case 401, 403, 404: return .stopped(ConnectText.problem(status: http.statusCode))
        default: return .waiting
        }
    }

    static func responseCookies(_ response: HTTPURLResponse, url: URL) -> [HTTPCookie] {
        var headers: [String: String] = [:]
        for case let (name as String, value as String) in response.allHeaderFields {
            headers[name] = value
        }
        return HTTPCookie.cookies(withResponseHeaderFields: headers, for: url)
    }
}
