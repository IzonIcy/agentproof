// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "Agentbar",
    platforms: [.macOS(.v14)],
    products: [
        .executable(name: "Agentbar", targets: ["Agentbar"]),
    ],
    targets: [
        .executableTarget(
            name: "Agentbar",
            path: "Sources/Agentbar"
        ),
        .testTarget(
            name: "AgentbarTests",
            dependencies: ["Agentbar"],
            path: "Tests/AgentbarTests"
        ),
    ]
)
