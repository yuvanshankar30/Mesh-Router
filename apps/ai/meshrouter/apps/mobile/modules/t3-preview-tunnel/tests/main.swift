// Runs the listener on this Mac for socks-listener.test.ts.
import Foundation

enum T3Loopback { static let standInHost = "t3lo.test" }

setbuf(stdout, nil)
let password = CommandLine.arguments[1]
let tunnelUrl: String? = CommandLine.arguments.count > 2 ? CommandLine.arguments[2] : nil
let listener = T3SocksListener(password: password) { port, done in
  print("asked \(port)")
  done(tunnelUrl)
}
listener.start(onReady: { print($0) })
dispatchMain()
