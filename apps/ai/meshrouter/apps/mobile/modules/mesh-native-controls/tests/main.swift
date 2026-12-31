// Runs the hinge answer on this Mac for hinge-answer.test.ts.
// Each argument is known:reported:foldingModel, for example nil:true:false.
import Foundation

func bool(_ word: Substring) -> Bool? { word == "nil" ? nil : word == "true" }

for argument in CommandLine.arguments.dropFirst() {
  if argument == "model" {
    print(meshModelIdentifier())
    continue
  }
  let words = argument.split(separator: ":")
  print(hingeAnswer(known: bool(words[0]), reported: bool(words[1])!, foldingModel: bool(words[2])!))
}
