// Runs the listener on this Mac for socks-listener.test.ts. No tunnel is ever granted.
import Foundation

enum T3Loopback { static let standInHost = "t3lo.test" }

setbuf(stdout, nil)
let listener = T3SocksListener(password: CommandLine.arguments[1]) { completion in
  print("asked")
  completion(nil)
}
listener.start(onReady: { print($0) })
dispatchMain()
