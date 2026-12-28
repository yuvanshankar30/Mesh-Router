// swift-tools-version: 6.2
import PackageDescription

let package = Package(
    name: "LocalSpeech",
    platforms: [.iOS(.v18), .macOS(.v15)],
    products: [.library(name: "LocalSpeech", targets: ["LocalSpeech"])],
    dependencies: [
        // No traits: its speech-making and speaker parts, and their extra binaries, stay out.
        .package(url: "https://github.com/FluidInference/FluidAudio.git", exact: "0.18.8", traits: []),
    ],
    targets: [
        .target(name: "LocalSpeech", dependencies: [.product(name: "FluidAudio", package: "FluidAudio")]),
        .testTarget(name: "LocalSpeechTests", dependencies: ["LocalSpeech"]),
    ]
)
