// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "Agentbar",
    platforms: [.macOS(.v14)],
    targets: [
        .executableTarget(
            name: "Agentbar",
            path: "Sources/Agentbar"
        )
    ]
)
