import Foundation

struct SessionOverrides: Codable, Equatable {
    var snoozedUntil: [String: Date] = [:]
    var settled: Set<String> = []

    static let empty = SessionOverrides()
    private static let storageKey = "com.agentbar.overrides"

    static func load() -> SessionOverrides {
        guard let data = UserDefaults.standard.data(forKey: storageKey),
              let decoded = try? JSONDecoder().decode(SessionOverrides.self, from: data) else {
            return SessionOverrides()
        }
        return decoded
    }

    func isHidden(_ id: String, now: Date = Date()) -> Bool {
        if settled.contains(id) { return true }
        if let until = snoozedUntil[id], until > now { return true }
        return false
    }

    func snoozeRemaining(_ id: String, now: Date = Date()) -> TimeInterval? {
        guard let until = snoozedUntil[id], until > now else { return nil }
        return until.timeIntervalSince(now)
    }

    mutating func snooze(_ id: String, until: Date) {
        settled.remove(id)
        snoozedUntil[id] = until
        save()
    }

    mutating func settle(_ id: String) {
        snoozedUntil.removeValue(forKey: id)
        settled.insert(id)
        save()
    }

    mutating func wake(_ id: String) {
        snoozedUntil.removeValue(forKey: id)
        save()
    }

    mutating func unsettle(_ id: String) {
        settled.remove(id)
        save()
    }

    mutating func prune(now: Date, presentIDs: Set<String>) {
        let beforeSnoozed = snoozedUntil
        let beforeSettled = settled
        snoozedUntil = snoozedUntil.filter { $0.value > now && presentIDs.contains($0.key) }
        settled = settled.filter { presentIDs.contains($0) }
        if snoozedUntil != beforeSnoozed || settled != beforeSettled {
            save()
        }
    }

    private func save() {
        guard let data = try? JSONEncoder().encode(self) else { return }
        UserDefaults.standard.set(data, forKey: Self.storageKey)
    }
}
