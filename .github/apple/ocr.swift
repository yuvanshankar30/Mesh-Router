// Prints the text in a screenshot, one line each. For the Watch, which no UI test tool drives.
import Foundation
import Vision

let request = VNRecognizeTextRequest()
let handler = VNImageRequestHandler(url: URL(fileURLWithPath: CommandLine.arguments[1]))
try handler.perform([request])
for found in request.results ?? [] { print(found.topCandidates(1).first?.string ?? "") }
