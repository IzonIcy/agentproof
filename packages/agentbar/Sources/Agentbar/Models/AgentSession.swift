import Foundation

enum SessionKind: String, Codable, CaseIterable, Sendable {
    case process
    case t3code
    case receipt
}

enum SessionState: String, Codable, Sendable {
    case running
    case waiting
    case idle
    case exited
    case done
    case failed
    case aborted
}

struct AgentSession: Identifiable, Equatable, Sendable {
    let id: String
    let kind: SessionKind
    let name: String
    let state: SessionState
    let needsYou: Bool
    let lastActivityAt: Date
    let pid: Int32?
    let tty: String?
    let threadCode: String?
    let receiptId: String?
    let receiptPath: String?
    let threadPath: String?
    let detail: String?
}
