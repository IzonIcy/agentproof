import AppKit

enum ReceiptAction {
    static func open(_ session: ReceiptSession) {
        let directory = URL(fileURLWithPath: session.receiptPath)
        let html = directory.appendingPathComponent("receipt.html")
        if FileManager.default.fileExists(atPath: html.path) {
            NSWorkspace.shared.open(html)
        } else {
            NSWorkspace.shared.open(directory)
        }
    }
}
