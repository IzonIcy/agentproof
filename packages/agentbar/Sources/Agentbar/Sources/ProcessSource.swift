import Foundation

struct ProcessEntry: Equatable, Sendable {
    let pid: Int32
    let ppid: Int32
    let comm: String
    let tty: String?
    let etime: String
    let cpuTime: String
}

enum ProcessParser {
    static let agentNames = ["aider", "claude", "codex", "droid", "gemini", "opencode"]

    static func parse(_ output: String) -> [ProcessEntry] {
        output.split(whereSeparator: \.isNewline).compactMap { line in
            let parts = line.split(whereSeparator: \.isWhitespace).map(String.init)
            guard parts.count >= 6 else { return nil }
            guard let pid = Int32(parts[0]), let ppid = Int32(parts[1]) else { return nil }
            let ttyRaw = parts[parts.count - 3]
            let etime = parts[parts.count - 2]
            let cpuTime = parts[parts.count - 1]
            let comm = parts[2..<(parts.count - 3)].joined(separator: " ")
            guard !comm.isEmpty else { return nil }
            return ProcessEntry(
                pid: pid,
                ppid: ppid,
                comm: comm,
                tty: normalizeTTY(ttyRaw),
                etime: etime,
                cpuTime: cpuTime
            )
        }
    }

    static func agentName(comm: String) -> String? {
        let basename = comm.split(separator: "/").last.map(String.init) ?? comm
        return agentNames.first { $0 == basename }
    }

    static func normalizeTTY(_ raw: String) -> String? {
        if raw == "??" || raw.isEmpty { return nil }
        if raw.hasPrefix("/dev/") { return raw }
        return "/dev/\(raw)"
    }
}

actor ProcessSource: SessionSource {
    let kind: SessionKind = .process
    private var lastSeen: [Int32: (cpuTime: String, since: Date)] = [:]

    func scan() async -> [AgentSession] {
        guard let output = runPS() else { return [] }
        let entries = ProcessParser.parse(output)
        let now = Date()
        var sessions: [AgentSession] = []
        var seen = Set<Int32>()

        for entry in entries {
            guard let name = ProcessParser.agentName(comm: entry.comm) else { continue }
            seen.insert(entry.pid)
            let state: SessionState
            if let previous = lastSeen[entry.pid], previous.cpuTime == entry.cpuTime {
                state = now.timeIntervalSince(previous.since) >= 30 ? .idle : .running
                lastSeen[entry.pid] = (entry.cpuTime, previous.since)
            } else {
                state = .running
                lastSeen[entry.pid] = (entry.cpuTime, now)
            }
            sessions.append(AgentSession(
                id: "process-\(entry.pid)",
                kind: .process,
                name: name,
                state: state,
                needsYou: false,
                lastActivityAt: now,
                pid: entry.pid,
                tty: entry.tty,
                threadCode: nil,
                receiptId: nil,
                receiptPath: nil,
                threadPath: nil,
                detail: "pid \(entry.pid) · \(entry.tty ?? "no tty")"
            ))
        }

        lastSeen = lastSeen.filter { seen.contains($0.key) }
        return sessions
    }

    private func runPS() -> String? {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/bin/ps")
        process.arguments = ["-axo", "pid,ppid,comm,tty,etime,time"]
        let pipe = Pipe()
        process.standardOutput = pipe
        process.standardError = Pipe()
        do {
            try process.run()
        } catch {
            return nil
        }
        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit()
        return String(data: data, encoding: .utf8)
    }
}
