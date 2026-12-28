import Foundation
import SwiftUI

enum AgentKind: String, CaseIterable, Identifiable {
    case claude, codex, opencode, gemini, droid, aider

    var id: String { rawValue }

    var displayName: String {
        switch self {
        case .claude: return "Claude Code"
        case .codex: return "Codex"
        case .opencode: return "OpenCode"
        case .gemini: return "Gemini CLI"
        case .droid: return "Droid"
        case .aider: return "Aider"
        }
    }

    var symbolName: String {
        switch self {
        case .claude: return "sparkle"
        case .codex: return "chevron.left.forwardslash.chevron.right"
        case .opencode: return "square.stack.3d.up"
        case .gemini: return "diamond.fill"
        case .droid: return "cpu"
        case .aider: return "wrench.and.screwdriver.fill"
        }
    }

    var tint: Color {
        switch self {
        case .claude: return Color(red: 0.90, green: 0.48, blue: 0.28)
        case .codex: return Color(red: 0.35, green: 0.62, blue: 0.95)
        case .opencode: return Color(red: 0.60, green: 0.46, blue: 0.95)
        case .gemini: return Color(red: 0.24, green: 0.68, blue: 0.88)
        case .droid: return Color(red: 0.22, green: 0.74, blue: 0.62)
        case .aider: return Color(red: 0.42, green: 0.74, blue: 0.36)
        }
    }
}

enum SessionState: String, Hashable {
    case running
    case waiting
}

enum FocusTarget: Hashable {
    case process(AgentSession)
    case t3(T3Session)
    case receipt(ReceiptSession)
}

struct AgentSession: Identifiable, Hashable {
    let id: String
    let kind: AgentKind
    let pid: Int32
    let projectName: String
    let workingDirectory: String?
    let tty: String?
    let state: SessionState
    let lastActivityAt: Date
    let terminalAppName: String?
    let terminalBundleId: String?
    let terminalPid: Int32?
}

struct T3Session: Identifiable, Hashable {
    let id: String
    let title: String
    let provider: String
    let state: SessionState
    let updatedAt: Date
    let environmentId: String?
}

struct ReceiptSession: Identifiable, Hashable {
    let id: String
    let title: String
    let state: SessionState
    let needsYou: Bool
    let updatedAt: Date
    let cwd: String
    let tty: String?
    let repo: String?
    let summary: String?
    let receiptPath: String
}

func relativeTime(_ date: Date, now: Date = Date()) -> String {
    let seconds = max(0, Int(now.timeIntervalSince(date)))
    if seconds < 5 { return "just now" }
    if seconds < 60 { return "\(seconds)s ago" }
    if seconds < 3600 { return "\(seconds / 60)m ago" }
    if seconds < 86400 { return "\(seconds / 3600)h ago" }
    return "\(seconds / 86400)d ago"
}

func compactRelativeTime(_ date: Date, now: Date = Date()) -> String {
    let seconds = max(0, Int(now.timeIntervalSince(date)))
    if seconds < 5 { return "now" }
    if seconds < 60 { return "\(seconds)s" }
    if seconds < 3600 { return "\(seconds / 60)m" }
    if seconds < 86400 { return "\(seconds / 3600)h" }
    return "\(seconds / 86400)d"
}

func compactDuration(_ interval: TimeInterval) -> String {
    let seconds = max(0, Int(interval))
    if seconds < 60 { return "\(seconds)s" }
    if seconds < 3600 { return "\(seconds / 60)m" }
    if seconds < 86400 { return "\(seconds / 3600)h" }
    return "\(seconds / 86400)d"
}

enum AgentInbox {
    static func waiting(
        sessions: [AgentSession],
        t3Sessions: [T3Session],
        receiptSessions: [ReceiptSession] = [],
        overrides: SessionOverrides = .empty,
        now: Date = Date()
    ) -> [BarItem] {
        let process = sessions.filter { $0.state == .waiting }.map { BarItem.process($0) }
        let t3 = t3Sessions.filter { $0.state == .waiting }.map { BarItem.t3($0) }
        let receipts = receiptSessions.filter { $0.state == .waiting }.map { BarItem.receipt($0) }
        return (process + t3 + receipts)
            .filter { !overrides.isHidden($0.id, now: now) }
            .sorted { $0.lastActivity < $1.lastActivity }
    }

    static func running(
        sessions: [AgentSession],
        t3Sessions: [T3Session],
        receiptSessions: [ReceiptSession] = [],
        overrides: SessionOverrides = .empty,
        now: Date = Date()
    ) -> [BarItem] {
        let process = sessions.filter { $0.state == .running }.map { BarItem.process($0) }
        let t3 = t3Sessions.filter { $0.state == .running }.map { BarItem.t3($0) }
        let receipts = receiptSessions.filter { $0.state == .running }.map { BarItem.receipt($0) }
        return (process + t3 + receipts)
            .filter { !overrides.isHidden($0.id, now: now) }
            .sorted { $0.lastActivity > $1.lastActivity }
    }

    static func snoozed(
        sessions: [AgentSession],
        t3Sessions: [T3Session],
        receiptSessions: [ReceiptSession] = [],
        overrides: SessionOverrides,
        now: Date = Date()
    ) -> [BarItem] {
        let all = sessions.map { BarItem.process($0) }
            + t3Sessions.map { BarItem.t3($0) }
            + receiptSessions.map { BarItem.receipt($0) }
        return all
            .filter { overrides.snoozeRemaining($0.id, now: now) != nil }
            .sorted { (overrides.snoozedUntil[$0.id] ?? .distantFuture) < (overrides.snoozedUntil[$1.id] ?? .distantFuture) }
    }

    static func settled(
        sessions: [AgentSession],
        t3Sessions: [T3Session],
        receiptSessions: [ReceiptSession] = [],
        overrides: SessionOverrides
    ) -> [BarItem] {
        let all = sessions.map { BarItem.process($0) }
            + t3Sessions.map { BarItem.t3($0) }
            + receiptSessions.map { BarItem.receipt($0) }
        return all
            .filter { overrides.settled.contains($0.id) }
            .sorted { $0.lastActivity > $1.lastActivity }
    }

    static func filtered(_ items: [BarItem], query: String) -> [BarItem] {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return items }
        return items.filter { $0.matches(trimmed) }
    }

    static func ordered(
        sessions: [AgentSession],
        t3Sessions: [T3Session],
        receiptSessions: [ReceiptSession] = [],
        query: String,
        overrides: SessionOverrides = .empty,
        now: Date = Date(),
        includeSnoozed: Bool = false,
        includeSettled: Bool = false
    ) -> [BarItem] {
        var items = filtered(waiting(sessions: sessions, t3Sessions: t3Sessions, receiptSessions: receiptSessions, overrides: overrides, now: now), query: query)
            + filtered(running(sessions: sessions, t3Sessions: t3Sessions, receiptSessions: receiptSessions, overrides: overrides, now: now), query: query)
        if includeSnoozed {
            items += filtered(snoozed(sessions: sessions, t3Sessions: t3Sessions, receiptSessions: receiptSessions, overrides: overrides, now: now), query: query)
        }
        if includeSettled {
            items += filtered(settled(sessions: sessions, t3Sessions: t3Sessions, receiptSessions: receiptSessions, overrides: overrides), query: query)
        }
        return items
    }
}
