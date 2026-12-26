// The gate's two requests. Cookies pass through here to the web view's store and nowhere else:
// this session keeps no cookies, no cache and no credentials.
import Foundation

enum SessionState: Equatable, Sendable { case signedIn, signedOut, unavailable }

struct SignInError: Error {}

/// A redirect would resend the code and verifier somewhere else.
private final class NoRedirects: NSObject, URLSessionTaskDelegate {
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

    func check(cookies: [HTTPCookie]) async -> SessionState {
        var request = URLRequest(url: origin.url("/gate/session"))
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

    /// Trades the one-time code and the secret for the session cookie.
    func redeem(code: String, verifier: String) async throws -> [HTTPCookie] {
        let url = origin.url("/gate/app/session")
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue(origin.string, forHTTPHeaderField: "Origin")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(["code": code, "verifier": verifier])
        let (_, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse, http.statusCode == 204 else { throw SignInError() }
        let cookies = Self.cookies(Self.responseCookies(http, url: url), for: origin)
        guard !cookies.isEmpty else { throw SignInError() }
        return cookies
    }

    static func responseCookies(_ response: HTTPURLResponse, url: URL) -> [HTTPCookie] {
        var headers: [String: String] = [:]
        for case let (name as String, value as String) in response.allHeaderFields {
            headers[name] = value
        }
        return HTTPCookie.cookies(withResponseHeaderFields: headers, for: url)
    }
}
