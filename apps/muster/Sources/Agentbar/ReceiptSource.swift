import Foundation

struct ReceiptStatus: Decodable {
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

    static func state(_ raw: String, needsYou: Bool) -> SessionState? {
        if needsYou { return .waiting }
        switch raw.lowercased() {
        case "running":
            return .running
        case "waiting":
            return .waiting
        default:
            return nil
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
        return plain.date(from: raw) ?? .distantPast
    }
}

final class ReceiptWatcher: @unchecked Sendable {
    private let roots: [URL]

    init(roots: [URL]? = nil) {
        self.roots = roots ?? ReceiptWatcher.defaultRoots()
    }

    func poll() -> [ReceiptSession] {
        var sessions: [ReceiptSession] = []
        let fileManager = FileManager.default
        for root in roots {
            guard let children = try? fileManager.contentsOfDirectory(at: root, includingPropertiesForKeys: nil) else {
                continue
            }
            for child in children {
                let statusURL = child.appendingPathComponent("status.json")
                guard let data = try? Data(contentsOf: statusURL),
                      let status = ReceiptStatusParser.parse(data),
                      let state = ReceiptStatusParser.state(status.state, needsYou: status.needsYou) else {
                    continue
                }
                sessions.append(ReceiptSession(
                    id: status.id,
                    title: status.title,
                    state: state,
                    needsYou: status.needsYou,
                    updatedAt: ReceiptStatusParser.date(status.updatedAt),
                    cwd: status.cwd,
                    tty: status.tty,
                    repo: status.repo,
                    summary: status.summary,
                    receiptPath: child.path
                ))
            }
        }
        sessions.sort { $0.updatedAt > $1.updatedAt }
        return Array(sessions.prefix(8))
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
