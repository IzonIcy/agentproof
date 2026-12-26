import Foundation
import Testing
@testable import Agentbar

@Suite("ProcessParser")
struct ProcessParserTests {
    @Test func parsesPSOutputAndMatchesAgents() {
        let output = """
        PID PPID COMM TTY ELAPSED TIME
        400 300 /Users/ryan/.local/bin/claude ttys003 01:02 0:00.12
        500 1 /usr/bin/codex ?? 00:10 0:00.01
        600 1 /bin/zsh ttys004 00:05 0:00.00
        """
        let entries = ProcessParser.parse(output)
        #expect(entries.count == 3)
        #expect(entries[0].pid == 400)
        #expect(entries[0].tty == "/dev/ttys003")
        #expect(ProcessParser.agentName(comm: entries[0].comm) == "claude")
        #expect(entries[1].tty == nil)
        #expect(ProcessParser.agentName(comm: entries[1].comm) == "codex")
        #expect(ProcessParser.agentName(comm: entries[2].comm) == nil)
    }

    @Test func normalizesTTY() {
        #expect(ProcessParser.normalizeTTY("ttys003") == "/dev/ttys003")
        #expect(ProcessParser.normalizeTTY("/dev/ttys003") == "/dev/ttys003")
        #expect(ProcessParser.normalizeTTY("??") == nil)
    }
}

@Suite("ReceiptStatusParser")
struct ReceiptStatusParserTests {
    @Test func parsesStatusAndDate() {
        let json = """
        {"id":"r1","title":"Fix retry","state":"waiting","needsYou":true,"updatedAt":"2026-12-25T22:54:42.196Z","cwd":"/tmp/repo","tty":"/dev/ttys003","repo":"IzonIcy/Lumi-Term","summary":"Need input"}
        """
        let status = ReceiptStatusParser.parse(Data(json.utf8))
        #expect(status != nil)
        #expect(status?.id == "r1")
        #expect(status?.title == "Fix retry")
        #expect(ReceiptStatusParser.state(status?.state ?? "") == .waiting)
        #expect(status?.needsYou == true)
        #expect(status?.tty == "/dev/ttys003")
        let date = ReceiptStatusParser.date(status?.updatedAt ?? "")
        #expect(date.timeIntervalSince1970 > 0)
    }
}

@Suite("T3ThreadParser")
struct T3ThreadParserTests {
    @Test func parsesArrayAndNeedsInput() {
        let json = """
        [
          {"threadId":"t1","title":"Fix retry","status":"needs input","pendingRequestCount":1,"providerInstanceId":"codex","model":"gpt-6-luna","worktreePath":"/tmp/repo"},
          {"threadId":"t2","title":"Ship it","status":"running","pendingRequestCount":0}
        ]
        """
        let threads = T3ThreadParser.parse(json)
        #expect(threads.count == 2)
        #expect(T3ThreadParser.needsYou(threads[0]))
        #expect(T3ThreadParser.state(threads[0]) == .waiting)
        #expect(!T3ThreadParser.needsYou(threads[1]))
        #expect(T3ThreadParser.state(threads[1]) == .running)
    }

    @Test func parsesThreadsObject() {
        let json = """
        {"threads":[{"id":"t3","title":"Done","status":"completed"}]}
        """
        let threads = T3ThreadParser.parse(json)
        #expect(threads.count == 1)
        #expect(threads[0].threadId == "t3")
        #expect(T3ThreadParser.state(threads[0]) == .done)
    }
}

@Suite("SessionMerger")
struct SessionMergerTests {
    @Test func replacesScannedKindsAndSortsNeedsYouFirst() {
        let now = Date()
        let oldProcess = AgentSession(
            id: "process-1",
            kind: .process,
            name: "claude",
            state: .running,
            needsYou: false,
            lastActivityAt: now,
            pid: 1,
            tty: nil,
            threadCode: nil,
            receiptId: nil,
            receiptPath: nil,
            threadPath: nil,
            detail: nil
        )
        let oldReceipt = AgentSession(
            id: "receipt-1",
            kind: .receipt,
            name: "Fix retry",
            state: .waiting,
            needsYou: true,
            lastActivityAt: now,
            pid: nil,
            tty: nil,
            threadCode: nil,
            receiptId: "1",
            receiptPath: "/tmp/r",
            threadPath: nil,
            detail: nil
        )
        let newProcess = AgentSession(
            id: "process-2",
            kind: .process,
            name: "codex",
            state: .idle,
            needsYou: false,
            lastActivityAt: now,
            pid: 2,
            tty: nil,
            threadCode: nil,
            receiptId: nil,
            receiptPath: nil,
            threadPath: nil,
            detail: nil
        )
        let merged = SessionMerger.merge(
            existing: [oldProcess, oldReceipt],
            incoming: [newProcess],
            scannedKinds: [.process]
        )
        #expect(merged.count == 2)
        #expect(merged[0].id == "receipt-1")
        #expect(merged[1].id == "process-2")
    }
}
