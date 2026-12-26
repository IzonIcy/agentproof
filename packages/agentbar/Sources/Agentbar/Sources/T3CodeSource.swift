import Foundation

struct T3Thread: Equatable, Sendable {
    let threadId: String
    let title: String
    let status: String
    let pendingRequestCount: Int
    let providerInstanceId: String?
    let model: String?
    let worktreePath: String?
}

enum T3ThreadParser {
    static func parse(_ output: String) -> [T3Thread] {
        guard let data = output.data(using: .utf8),
              let json = try? JSONSerialization.jsonObject(with: data) else {
            return []
        }
        let rawThreads: [[String: Any]]
        if let array = json as? [[String: Any]] {
            rawThreads = array
        } else if let dict = json as? [String: Any], let array = dict["threads"] as? [[String: Any]] {
            rawThreads = array
        } else {
            return []
        }
        return rawThreads.compactMap { dict in
            guard let threadId = dict["threadId"] as? String ?? dict["id"] as? String else {
                return nil
            }
            return T3Thread(
                threadId: threadId,
                title: dict["title"] as? String ?? "Untitled thread",
                status: dict["status"] as? String ?? "unknown",
                pendingRequestCount: dict["pendingRequestCount"] as? Int ?? 0,
                providerInstanceId: dict["providerInstanceId"] as? String,
                model: dict["model"] as? String,
                worktreePath: dict["worktreePath"] as? String
            )
        }
    }

    static func needsYou(_ thread: T3Thread) -> Bool {
        thread.pendingRequestCount > 0 || thread.status.lowercased().contains("needs input")
    }

    static func state(_ thread: T3Thread) -> SessionState {
        let status = thread.status.lowercased()
        if status.contains("needs input") || thread.pendingRequestCount > 0 {
            return .waiting
        }
        if status.contains("running") || status.contains("working") {
            return .running
        }
        if status.contains("failed") || status.contains("error") {
            return .failed
        }
        if status.contains("completed") || status.contains("done") {
            return .done
        }
        if status.contains("cancelled") || status.contains("stopped") || status.contains("aborted") {
            return .aborted
        }
        return .idle
    }
}

actor T3CodeSource: SessionSource {
    let kind: SessionKind = .t3code

    func scan() async -> [AgentSession] {
        guard let output = runT3() else { return [] }
        let threads = T3ThreadParser.parse(output)
        return threads.map { thread in
            let needsYou = T3ThreadParser.needsYou(thread)
            return AgentSession(
                id: "t3-\(thread.threadId)",
                kind: .t3code,
                name: thread.title,
                state: needsYou ? .waiting : T3ThreadParser.state(thread),
                needsYou: needsYou,
                lastActivityAt: Date(),
                pid: nil,
                tty: nil,
                threadCode: thread.threadId,
                receiptId: nil,
                receiptPath: nil,
                threadPath: thread.worktreePath,
                detail: "\(thread.providerInstanceId ?? "unknown")/\(thread.model ?? "unknown")"
            )
        }
    }

    private func runT3() -> String? {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/env")
        process.arguments = ["t3", "thread", "list", "--json"]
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
        guard process.terminationStatus == 0 else { return nil }
        return String(data: data, encoding: .utf8)
    }
}
