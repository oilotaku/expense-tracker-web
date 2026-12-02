// swift-tools-version:5.9
// Foundation-only logic shared with the app target (XcodeGen also compiles ExpenseTracker/Core/Logic
// into the app), split out so `swift test` runs on Linux and macOS without SwiftUI.
import PackageDescription

let package = Package(
    name: "ExpenseTrackerLogic",
    platforms: [.macOS(.v13), .iOS(.v17)],
    targets: [
        .target(name: "ExpenseTrackerLogic", path: "ExpenseTracker/Core/Logic"),
        .testTarget(name: "LogicTests", dependencies: ["ExpenseTrackerLogic"], path: "Tests/LogicTests"),
    ]
)
