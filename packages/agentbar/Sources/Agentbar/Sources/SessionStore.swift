import Combine
import Foundation

enum SessionMerger {
    static func merge(
        existing: [AgentSession],
        incoming: [AgentSession],
        scannedKinds: Set<SessionKind>
    ) -> [AgentSession] {
        let kept = existing.filter { !scannedKinds.contains($0.kind) }
        let merged = kept + incoming
        return merged.sorted { lhs, rhs in
            if lhs.needsYou != rhs.needsYou {
                return lhs.needsYou && !rhs.needsYou
            }
            let lhsRank = stateRank(lhs.state)
            let rhsRank = stateRank(rhs.state)
            if lhsRank != rhsRank {
                return lhsRank < rhsRank
            }
            return lhs.lastActivityAt > rhs.lastActivityAt
        }
    }

    static func stateRank(_ state: SessionState) -> Int {
        switch state {
        case .waiting:
            return 0
        case .running:
            return 1
        case .idle:
            return 2
        case .done:
            return 3
        case .failed:
            return 4
        case .aborted:
            return 5
        case .exited:
            return 6
        }
    }
}

@MainActor
final class SessionStore: ObservableObject {
    @Published private(set) var sessions: [AgentSession] = []
    @Published private(set) var hasLoaded = false
    private let sources: [any SessionSource]
    private var pollTask: Task<Void, Never>?

    init(sources: [any SessionSource] = SessionStore.defaultSources()) {
        self.sources = sources
    }

    nonisolated static func defaultSources() -> [any SessionSource] {
        [ProcessSource(), ReceiptSource(), T3CodeSource()]
    }

    func start() {
        guard pollTask == nil else { return }
        pollTask = Task { [weak self] in
            while !Task.isCancelled {
                await self?.refresh()
                try? await Task.sleep(for: .seconds(3))
            }
        }
    }

    func stop() {
        pollTask?.cancel()
        pollTask = nil
    }

    func refresh() async {
        var incoming: [AgentSession] = []
        var scannedKinds = Set<SessionKind>()
        for source in sources {
            scannedKinds.insert(source.kind)
            incoming.append(contentsOf: await source.scan())
        }
        sessions = SessionMerger.merge(
            existing: sessions,
            incoming: incoming,
            scannedKinds: scannedKinds
        )
        hasLoaded = true
    }
}
