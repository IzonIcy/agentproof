import Foundation

enum DemoData {
    static func sessions(now: Date = Date()) -> [AgentSession] {
        [
            AgentSession(
                id: "demo-claude",
                kind: .claude,
                pid: 4201,
                projectName: "agentbar",
                workingDirectory: "~/Developer/GitHub/agentbar",
                tty: "ttys004",
                state: .waiting,
                lastActivityAt: now.addingTimeInterval(-42),
                terminalAppName: "Terminal",
                terminalBundleId: "com.apple.Terminal",
                terminalPid: 4000
            ),
            AgentSession(
                id: "demo-codex",
                kind: .codex,
                pid: 4417,
                projectName: "t3code",
                workingDirectory: "~/Developer/GitHub/t3code",
                tty: "ttys007",
                state: .running,
                lastActivityAt: now.addingTimeInterval(-1),
                terminalAppName: "Ghostty",
                terminalBundleId: "com.mitchellh.ghostty",
                terminalPid: 4100
            ),
            AgentSession(
                id: "demo-opencode",
                kind: .opencode,
                pid: 4590,
                projectName: "Lumi-Term",
                workingDirectory: "~/Developer/GitHub/Lumi-Term",
                tty: "ttys009",
                state: .running,
                lastActivityAt: now.addingTimeInterval(-3),
                terminalAppName: "Terminal",
                terminalBundleId: "com.apple.Terminal",
                terminalPid: 4000
            ),
            AgentSession(
                id: "demo-aider",
                kind: .aider,
                pid: 4633,
                projectName: "config",
                workingDirectory: "~/Developer/GitHub/config",
                tty: "ttys011",
                state: .waiting,
                lastActivityAt: now.addingTimeInterval(-186),
                terminalAppName: "iTerm2",
                terminalBundleId: "com.googlecode.iterm2",
                terminalPid: 4200
            ),
        ]
    }

    static func t3(now: Date = Date()) -> [T3Session] {
        [
            T3Session(
                id: "3528bdb7-1468-4a19-927f-8dddf82265e2",
                title: "Fill Wikimedia job application form",
                provider: "opencode",
                state: .waiting,
                updatedAt: now.addingTimeInterval(-95),
                environmentId: "demo-environment"
            ),
            T3Session(
                id: "7f5ca689-605b-4ced-9dce-d60d9b13f096",
                title: "Reading T3 Code application threads",
                provider: "opencode",
                state: .running,
                updatedAt: now.addingTimeInterval(-2),
                environmentId: "demo-environment"
            ),
        ]
    }
}
