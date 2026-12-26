import Foundation

struct ReceiptStatus: Decodable, Equatable, Sendable {
    let id: String
    let title: String
    let state: String
    let needsYou: Bool
    let updatedAt: String
    let cwd: String
    let tty: String?
    let repo: String?
    let summary: String?
}

enum ReceiptStatusParser {
    static func parse(_ data: Data) -> ReceiptStatus? {
        try? JSONDecoder().decode(ReceiptStatus.self, from: data)
    }

    static func state(_ raw: String) -> SessionState {
        switch raw.lowercased() {
        case "running":
            return .running
        case "waiting":
            return .waiting
        case "done":
            return .done
        case "failed":
            return .failed
        case "aborted":
            return .aborted
        default:
            return .idle
        }
    }

    static func date(_ raw: String) -> Date {
        let withFraction = ISO8601DateFormatter()
        withFraction.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = withFraction.date(from: raw) {
            return date
        }
        let plain = ISO8601DateFormatter()
        plain.formatOptions = [.withInternetDateTime]
        return plain.date(from: raw) ?? Date.distantPast
    }
}

actor ReceiptSource: SessionSource {
    let kind: SessionKind = .receipt
    private let roots: [URL]

    init(roots: [URL]? = nil) {
        self.roots = roots ?? ReceiptSource.defaultRoots()
    }

    func scan() async -> [AgentSession] {
        var sessions: [AgentSession] = []
        let fileManager = FileManager.default
        for root in roots {
            guard let children = try? fileManager.contentsOfDirectory(at: root, includingPropertiesForKeys: nil) else {
                continue
            }
            for child in children {
                let statusURL = child.appendingPathComponent("status.json")
                guard let data = try? Data(contentsOf: statusURL),
                      let status = ReceiptStatusParser.parse(data) else {
                    continue
                }
                sessions.append(AgentSession(
                    id: "receipt-\(status.id)",
                    kind: .receipt,
                    name: status.title,
                    state: ReceiptStatusParser.state(status.state),
                    needsYou: status.needsYou,
                    lastActivityAt: ReceiptStatusParser.date(status.updatedAt),
                    pid: nil,
                    tty: status.tty,
                    threadCode: nil,
                    receiptId: status.id,
                    receiptPath: child.path,
                    threadPath: nil,
                    detail: status.summary ?? status.repo ?? status.cwd
                ))
            }
        }
        return sessions
    }

    static func defaultRoots() -> [URL] {
        var roots: [URL] = []
        let home = FileManager.default.homeDirectoryForCurrentUser
        roots.append(home.appendingPathComponent(".receipt/sessions"))
        roots.append(home.appendingPathComponent(".capy/receipts"))
        let configURL = home.appendingPathComponent(".config/agentbar/config.json")
        if let data = try? Data(contentsOf: configURL),
           let config = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let configured = config["receiptRoots"] as? [String] {
            for path in configured {
                roots.append(URL(fileURLWithPath: (path as NSString).expandingTildeInPath))
            }
        }
        return roots
    }
}
