import AppKit

enum ReceiptAction {
    static func open(_ session: AgentSession) {
        if let tty = session.tty, !tty.isEmpty {
            FocusTerminal.focus(session)
            return
        }
        if let path = session.receiptPath {
            NSWorkspace.shared.open(URL(fileURLWithPath: path))
        }
    }
}
