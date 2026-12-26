import Foundation
import Darwin

struct RawProcess {
    let pid: Int32
    let ppid: Int32
    let tty: String
    let stat: String
    let elapsed: TimeInterval
    let cpuSeconds: Double
    let command: String
    let args: [String]
}

func runProcess(_ path: String, _ args: [String]) -> String? {
    let process = Process()
    process.executableURL = URL(fileURLWithPath: path)
    process.arguments = args
    let stdout = Pipe()
    process.standardOutput = stdout
    process.standardError = FileHandle.nullDevice
    do {
        try process.run()
    } catch {
        return nil
    }
    let data = stdout.fileHandleForReading.readDataToEndOfFile()
    process.waitUntilExit()
    guard process.terminationStatus == 0 else { return nil }
    return String(data: data, encoding: .utf8)
}

enum AgentDetector {
    private static let exactNames: [String: AgentKind] = [
        "claude": .claude,
        "claude-code": .claude,
        "codex": .codex,
        "opencode": .opencode,
        "gemini": .gemini,
        "droid": .droid,
        "aider": .aider,
    ]

    private static let scriptPatterns: [(String, AgentKind)] = [
        ("@anthropic-ai/claude-code", .claude),
        ("claude-code", .claude),
        ("@openai/codex", .codex),
        ("opencode-ai", .opencode),
        ("@google/gemini-cli", .gemini),
        ("gemini-cli", .gemini),
        ("factory-ai", .droid),
        ("aider-chat", .aider),
    ]

    private static let interpreters: Set<String> = [
        "node", "bun", "deno", "python", "python3", "tsx", "npx", "uv", "uvx", "env",
    ]

    static func detect(args: [String]) -> AgentKind? {
        guard let first = args.first else { return nil }
        let base = URL(fileURLWithPath: first).lastPathComponent.lowercased()
        if base == "agentbar" || base.hasPrefix("agentbar-") { return nil }
        if let kind = exactNames[base] { return kind }
        guard interpreters.contains(base) else { return nil }
        for arg in args.dropFirst() {
            if arg.hasPrefix("-") { continue }
            let lower = arg.lowercased()
            let argBase = URL(fileURLWithPath: lower).lastPathComponent
            if let kind = exactNames[argBase] { return kind }
            for (needle, kind) in scriptPatterns where lower.contains(needle) {
                return kind
            }
        }
        return nil
    }
}

enum TerminalCatalog {
    private static let bundleIdsByName: [String: String] = [
        "terminal": "com.apple.Terminal",
        "iterm2": "com.googlecode.iterm2",
        "ghostty": "com.mitchellh.ghostty",
        "warp": "dev.warp.Warp-Stable",
        "alacritty": "org.alacritty",
        "kitty": "net.kovidgoyal.kitty",
        "wezterm": "com.github.wez.wezterm",
        "hyper": "co.zeit.hyper",
        "tabby": "org.tabby",
        "visual studio code": "com.microsoft.VSCode",
        "cursor": "com.todesktop.230313mzl4w4u92",
        "windsurf": "com.exafunction.windsurf",
        "zed": "dev.zed.Zed",
        "lumiterm": "com.lumiterm.LumiTerm",
        "lumi term": "com.lumiterm.LumiTerm",
        "t3 code": "com.t3tools.t3code",
        "t3 code (nightly)": "com.t3tools.t3code",
        "t3 code (alpha)": "com.t3tools.t3code",
    ]

    static func appName(from command: String) -> String? {
        let first = command.split(separator: " ", maxSplits: 1).first.map(String.init) ?? command
        guard let range = first.range(of: ".app/") else { return nil }
        let prefix = first[..<range.lowerBound]
        guard let slash = prefix.lastIndex(of: "/") else { return nil }
        return String(prefix[prefix.index(after: slash)...])
    }

    static func bundleId(forAppName name: String) -> String? {
        bundleIdsByName[name.lowercased()]
    }
}

final class ProcessWatcher: @unchecked Sendable {
    private struct History {
        var cpuTotal: Double
        var lastActive: Date
    }

    private var history: [Int32: History] = [:]
    private let idleGrace: TimeInterval = 4.5
    private let cpuEpsilon = 0.01
    private(set) var lastScanFailed = false

    func poll(now: Date = Date()) -> [AgentSession] {
        guard let processes = ProcessSampler.sample() else {
            lastScanFailed = true
            return []
        }
        lastScanFailed = false
        guard !processes.isEmpty else { return [] }

        var children: [Int32: [Int32]] = [:]
        for process in processes.values {
            children[process.ppid, default: []].append(process.pid)
        }

        let candidates = processes.values.filter { process in
            process.pid != getpid() && AgentDetector.detect(args: process.args) != nil
        }
        let candidatePids = Set(candidates.map(\.pid))

        var sessions: [AgentSession] = []
        var livePids = Set<Int32>()

        for process in candidates {
            guard let kind = AgentDetector.detect(args: process.args) else { continue }
            if isAncestorAgent(process, candidatePids: candidatePids, processes: processes) { continue }
            if process.ppid <= 1 { continue }
            let tty = process.tty == "??" ? nil : process.tty
            let terminal = TerminalCatalog.terminalAncestor(for: process.pid, processes: processes)
            if tty == nil && terminal == nil && process.command.contains(" serve ") { continue }

            let cpuNow = subtreeCPU(process.pid, processes: processes, children: children)
            let stopped = process.stat.contains("T")
            let previous = history[process.pid]
            let active: Bool
            let lastActive: Date
            if let previous {
                let advanced = max(0, cpuNow - previous.cpuTotal) > cpuEpsilon
                active = advanced
                lastActive = advanced ? now : previous.lastActive
            } else {
                active = process.elapsed < 3
                lastActive = active ? now : now.addingTimeInterval(-(idleGrace + 1))
            }
            let idleFor = now.timeIntervalSince(lastActive)
            let state: SessionState = (stopped || (!active && idleFor > idleGrace)) ? .waiting : .running
            history[process.pid] = History(cpuTotal: cpuNow, lastActive: lastActive)
            livePids.insert(process.pid)

            let cwd = ProcessSampler.workingDirectory(for: process.pid)
            let projectName = cwd.map { URL(fileURLWithPath: $0).lastPathComponent } ?? kind.displayName

            sessions.append(AgentSession(
                id: "pid-\(process.pid)",
                kind: kind,
                pid: process.pid,
                projectName: projectName.isEmpty ? kind.displayName : projectName,
                workingDirectory: cwd,
                tty: tty,
                state: state,
                lastActivityAt: lastActive,
                terminalAppName: terminal?.name,
                terminalBundleId: terminal?.bundleId,
                terminalPid: terminal?.pid
            ))
        }

        history = history.filter { livePids.contains($0.key) }
        return sessions.sorted { lhs, rhs in
            if lhs.state != rhs.state { return lhs.state == .waiting }
            return lhs.lastActivityAt > rhs.lastActivityAt
        }
    }

    private func isAncestorAgent(_ process: RawProcess, candidatePids: Set<Int32>, processes: [Int32: RawProcess]) -> Bool {
        var current = process.ppid
        var hops = 0
        while current > 1 && hops < 40 {
            if candidatePids.contains(current) { return true }
            guard let parent = processes[current] else { break }
            current = parent.ppid
            hops += 1
        }
        return false
    }

    private func subtreeCPU(_ pid: Int32, processes: [Int32: RawProcess], children: [Int32: [Int32]]) -> Double {
        var total = processes[pid]?.cpuSeconds ?? 0
        var stack = children[pid] ?? []
        var seen = Set<Int32>()
        while let child = stack.popLast() {
            guard seen.insert(child).inserted else { continue }
            total += processes[child]?.cpuSeconds ?? 0
            stack.append(contentsOf: children[child] ?? [])
        }
        return total
    }
}

enum ProcessSampler {
    static func sample() -> [Int32: RawProcess]? {
        guard let output = runProcess("/bin/ps", ["-axo", "pid=,ppid=,tty=,stat=,etime=,time=,command=", "-ww"]) else {
            return nil
        }
        var result: [Int32: RawProcess] = [:]
        for line in output.split(whereSeparator: \.isNewline) {
            if let entry = parse(String(line)) {
                result[entry.pid] = entry
            }
        }
        return result
    }

    static func parse(_ line: String) -> RawProcess? {
        let parts = line.split(maxSplits: 6, omittingEmptySubsequences: true, whereSeparator: { $0 == " " || $0 == "\t" })
        guard parts.count == 7,
              let pid = Int32(parts[0]),
              let ppid = Int32(parts[1]) else { return nil }
        let tty = String(parts[2])
        let stat = String(parts[3])
        let elapsed = parseElapsed(String(parts[4]))
        let cpu = parseElapsed(String(parts[5]))
        let command = String(parts[6]).trimmingCharacters(in: .whitespaces)
        let args = command.split(separator: " ").map(String.init)
        return RawProcess(pid: pid, ppid: ppid, tty: tty, stat: stat, elapsed: elapsed, cpuSeconds: cpu, command: command, args: args)
    }

    static func parseElapsed(_ text: String) -> TimeInterval {
        var days = 0.0
        var remainder = text
        if let dash = text.firstIndex(of: "-") {
            days = Double(text[..<dash]) ?? 0
            remainder = String(text[text.index(after: dash)...])
        }
        let pieces = remainder.split(separator: ":").compactMap { Double($0) }
        switch pieces.count {
        case 3:
            return days * 86400 + pieces[0] * 3600 + pieces[1] * 60 + pieces[2]
        case 2:
            return days * 86400 + pieces[0] * 60 + pieces[1]
        case 1:
            return days * 86400 + pieces[0]
        default:
            return 0
        }
    }

    static func workingDirectory(for pid: Int32) -> String? {
        var info = proc_vnodepathinfo()
        let size = Int32(MemoryLayout<proc_vnodepathinfo>.size)
        let result = proc_pidinfo(pid, Int32(PROC_PIDVNODEPATHINFO), 0, &info, size)
        guard result == size else { return nil }
        let path = withUnsafePointer(to: &info.pvi_cdir.vip_path) { pointer in
            pointer.withMemoryRebound(to: CChar.self, capacity: Int(MAXPATHLEN)) { String(cString: $0) }
        }
        return path.isEmpty ? nil : path
    }
}

extension TerminalCatalog {
    static func terminalAncestor(for pid: Int32, processes: [Int32: RawProcess]) -> (pid: Int32, name: String, bundleId: String?)? {
        var current = processes[pid]?.ppid ?? 0
        var hops = 0
        while current > 1 && hops < 40 {
            guard let entry = processes[current] else { break }
            if let name = appName(from: entry.command) {
                return (current, name, bundleId(forAppName: name))
            }
            current = entry.ppid
            hops += 1
        }
        return nil
    }
}
