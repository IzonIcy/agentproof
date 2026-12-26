import Foundation

final class T3Watcher: @unchecked Sendable {
    private let dbPath = NSString(string: "~/.t3/userdata/statev2.sqlite").expandingTildeInPath
    private let environmentPath = NSString(string: "~/.t3/userdata/environment-id").expandingTildeInPath
    private(set) var lastReadFailed = false

    private struct Row: Decodable {
        let id: String
        let title: String
        let provider: String
        let updatedAt: String
        let status: String
    }

    private lazy var environmentId: String? = {
        guard let raw = try? String(contentsOfFile: environmentPath, encoding: .utf8) else { return nil }
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }()

    private let isoFormatter: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter
    }()

    private let plainISOFormatter = ISO8601DateFormatter()

    func poll(now: Date = Date()) -> [T3Session] {
        guard FileManager.default.fileExists(atPath: dbPath) else {
            lastReadFailed = false
            return []
        }
        let query = """
        SELECT t.thread_id AS id, t.title AS title, t.default_provider AS provider, t.updated_at AS updatedAt, \
        COALESCE(s.status, '') AS status
        FROM orchestration_v2_projection_threads t
        LEFT JOIN projection_thread_sessions s ON s.thread_id = t.thread_id
        WHERE t.archived_at IS NULL AND t.deleted_at IS NULL
        ORDER BY t.updated_at DESC LIMIT 30
        """
        guard let output = runProcess("/usr/bin/sqlite3", ["-readonly", "-json", dbPath, query]),
              let data = output.data(using: .utf8),
              let rows = try? JSONDecoder().decode([Row].self, from: data) else {
            lastReadFailed = true
            return []
        }
        lastReadFailed = false

        var sessions: [T3Session] = []
        for row in rows {
            let updated = isoFormatter.date(from: row.updatedAt) ?? plainISOFormatter.date(from: row.updatedAt) ?? .distantPast
            let status = row.status.lowercased()
            let running = ["running", "starting", "working", "streaming", "busy", "in_progress"].contains(status)
            let ready = status == "ready"
            let recent = now.timeIntervalSince(updated) < 15 * 60
            guard running || ready || recent else { continue }
            let title = row.title.trimmingCharacters(in: .whitespacesAndNewlines)
            sessions.append(T3Session(
                id: row.id,
                title: title.isEmpty ? "Untitled thread" : title,
                provider: row.provider,
                state: running ? .running : .waiting,
                updatedAt: updated,
                environmentId: environmentId
            ))
        }
        return Array(sessions.prefix(6))
    }
}
