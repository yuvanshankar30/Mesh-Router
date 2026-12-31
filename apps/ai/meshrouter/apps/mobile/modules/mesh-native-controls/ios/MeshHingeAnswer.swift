import Foundation

/// iPhones that fold. Add new folding models here.
let meshFoldingModels: Set<String> = ["iPhone19,4"]

/// The model this app runs on. In the simulator: the model it stands in for.
func meshModelIdentifier() -> String {
  if let simulated = ProcessInfo.processInfo.environment["SIMULATOR_MODEL_IDENTIFIER"] {
    return simulated
  }
  var info = utsname()
  uname(&info)
  return withUnsafeBytes(of: &info.machine) { bytes in
    String(decoding: bytes.prefix(while: { $0 != 0 }), as: UTF8.self)
  }
}

/// Whether this phone has a hinge. iOS 27 also reports a hinge on ordinary iPhones after a
/// push or a keyboard, so there the first answer counts for good. A folding model may still
/// turn true later, and never turns back.
func hingeAnswer(known: Bool?, reported: Bool, foldingModel: Bool) -> Bool {
  if foldingModel { return known == true || reported }
  return known ?? reported
}
