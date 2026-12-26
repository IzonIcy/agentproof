import AppKit

enum FocusTerminal {
    static func focus(_ session: AgentSession) {
        if let tty = session.tty, !tty.isEmpty, focusByTTY(tty) {
            return
        }
        activateTerminalApp()
    }

    private static func focusByTTY(_ tty: String) -> Bool {
        let escaped = tty.replacingOccurrences(of: "\"", with: "\\\"")
        let terminalScript = """
        tell application "Terminal"
            activate
            repeat with w in windows
                repeat with t in tabs of w
                    if tty of t is "\(escaped)" then
                        set selected tab of w to t
                        set frontmost of w to true
                        return true
                    end if
                end repeat
            end repeat
        end tell
        return false
        """
        if runAppleScript(terminalScript) {
            return true
        }
        let itermScript = """
        tell application "iTerm2"
            activate
            repeat with w in windows
                repeat with t in tabs of w
                    repeat with s in sessions of t
                        if tty of s is "\(escaped)" then
                            select t
                            set frontmost of w to true
                            return true
                        end if
                    end repeat
                end repeat
            end repeat
        end tell
        return false
        """
        return runAppleScript(itermScript)
    }

    private static func runAppleScript(_ source: String) -> Bool {
        guard let script = NSAppleScript(source: source) else { return false }
        var error: NSDictionary?
        let result = script.executeAndReturnError(&error)
        return error == nil && result.booleanValue
    }

    private static func activateTerminalApp() {
        let names = ["Terminal", "iTerm2", "Ghostty", "Warp", "Alacritty", "kitty"]
        for name in names {
            if let app = NSWorkspace.shared.runningApplications.first(where: { $0.localizedName == name }) {
                app.activate(options: [.activateAllWindows])
                return
            }
        }
        NSWorkspace.shared.open(URL(fileURLWithPath: "/System/Applications/Utilities/Terminal.app"))
    }
}
