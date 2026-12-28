import Foundation

/// UIKit calls `documentIdentifier` never nil, yet returns nil around a field change, and reading it
/// from Swift then crashes. Asking through Objective-C can't (as in Hex and TapType).
func documentID(of proxy: Any) -> UUID? {
    guard let proxy = proxy as? NSObject, proxy.responds(to: NSSelectorFromString("documentIdentifier")) else {
        return nil
    }
    return proxy.value(forKey: "documentIdentifier") as? UUID
}
