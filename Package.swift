// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "Amphi",
    platforms: [.macOS(.v13)],
    targets: [
        .executableTarget(
            name: "Amphi",
            path: "Sources/Amphi",
            linkerSettings: [.linkedLibrary("sqlite3")]
        )
    ]
)
