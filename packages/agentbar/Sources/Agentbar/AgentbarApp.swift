import SwiftUI

@main
struct AgentbarApp: App {
    @StateObject private var store = SessionStore()

    var body: some Scene {
        MenuBarExtra {
            MenuBarView(store: store)
        } label: {
            MenuBarLabel(store: store)
        }
        .menuBarExtraStyle(.window)
    }
}

struct MenuBarLabel: View {
    @ObservedObject var store: SessionStore

    var body: some View {
        HStack(spacing: 4) {
            AgentbarMark(size: 16)
            Text(labelText)
        }
        .task { store.start() }
    }

    private var labelText: String {
        let running = store.sessions.filter { $0.state == .running }.count
        let needsYou = store.sessions.filter(\.needsYou).count
        if store.sessions.isEmpty {
            return "No agents"
        }
        if needsYou > 0 {
            return "\(needsYou) need you · \(running) running"
        }
        return "\(running) running"
    }
}
