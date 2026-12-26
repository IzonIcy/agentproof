import AppKit

enum OpenT3Thread {
    static func open(_ session: AgentSession) {
        if let path = session.threadPath, !path.isEmpty {
            let process = Process()
            process.executableURL = URL(fileURLWithPath: "/usr/bin/env")
            process.arguments = ["t3", "app", path]
            do {
                try process.run()
                process.waitUntilExit()
                if process.terminationStatus == 0 {
                    return
                }
            } catch {
            }
        }
        if let app = NSWorkspace.shared.runningApplications.first(where: {
            $0.localizedName?.contains("T3 Code") == true
        }) {
            app.activate(options: [.activateAllWindows])
            return
        }
        let appURL = URL(fileURLWithPath: "/Applications/T3 Code.app")
        if FileManager.default.fileExists(atPath: appURL.path) {
            NSWorkspace.shared.open(appURL)
        }
    }
}
