import AppKit

enum SessionActions {
    static func focus(_ session: AgentSession) {
        switch session.kind {
        case .process:
            FocusTerminal.focus(session)
        case .receipt:
            ReceiptAction.open(session)
        case .t3code:
            OpenT3Thread.open(session)
        }
    }
}
