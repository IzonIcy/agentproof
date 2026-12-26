import AppKit

enum TerminalJumper {
    static func jump(to session: AgentSession) {
        if let tty = session.tty,
           let bundleId = session.terminalBundleId,
           let script = appleScript(bundleId: bundleId, tty: tty),
           runAppleScript(script) {
            return
        }
        if let pid = session.terminalPid, let app = NSRunningApplication(processIdentifier: pid) {
            app.activate(options: [.activateAllWindows])
            return
        }
        if let bundleId = session.terminalBundleId,
           let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundleId) {
            NSWorkspace.shared.openApplication(at: url, configuration: NSWorkspace.OpenConfiguration())
            return
        }
        NSSound.beep()
    }

    private static func appleScript(bundleId: String, tty: String) -> String? {
        let device = tty.hasPrefix("/dev/") ? tty : "/dev/\(tty)"
        switch bundleId {
        case "com.apple.Terminal":
            return """
            tell application "Terminal"
              activate
              repeat with w in windows
                repeat with t in tabs of w
                  if tty of t is "\(device)" then
                    set selected tab of w to t
                    set frontmost of w to true
                    return
                  end if
                end repeat
              end repeat
            end tell
            """
        case "com.googlecode.iterm2":
            return """
            tell application "iTerm"
              activate
              repeat with w in windows
                repeat with t in tabs of w
                  repeat with s in sessions of t
                    if tty of s is "\(device)" then
                      select w
                      select t
                      select s
                      return
                    end if
                  end repeat
                end repeat
              end repeat
            end tell
            """
        default:
            return nil
        }
    }

    @discardableResult
    private static func runAppleScript(_ source: String) -> Bool {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/osascript")
        process.arguments = ["-e", source]
        process.standardOutput = FileHandle.nullDevice
        process.standardError = FileHandle.nullDevice
        do {
            try process.run()
        } catch {
            return false
        }
        process.waitUntilExit()
        return process.terminationStatus == 0
    }
}

enum T3Jumper {
    static let bundleId = "com.t3tools.t3code"

    static func open(_ session: T3Session) {
        if let environmentId = session.environmentId,
           let url = URL(string: "t3code://app/chat/\(environmentId)/\(session.id)"),
           NSWorkspace.shared.open(url) {
            return
        }
        if let running = NSWorkspace.shared.runningApplications.first(where: { $0.bundleIdentifier == bundleId }) {
            running.activate(options: [.activateAllWindows])
            return
        }
        if let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundleId) {
            NSWorkspace.shared.openApplication(at: url, configuration: NSWorkspace.OpenConfiguration())
            return
        }
        NSSound.beep()
    }
}
