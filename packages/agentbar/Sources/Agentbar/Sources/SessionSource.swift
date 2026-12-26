import Foundation

protocol SessionSource: Sendable {
    var kind: SessionKind { get }
    func scan() async -> [AgentSession]
}
