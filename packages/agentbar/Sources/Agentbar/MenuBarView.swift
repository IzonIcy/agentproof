import AppKit
import Foundation
import SwiftUI

extension Color {
    static let agentbarAccent = Color(nsColor: NSColor(name: nil) { appearance in
        appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
            ? NSColor(red: 0.48, green: 0.66, blue: 1.0, alpha: 1)
            : NSColor(red: 0.18, green: 0.36, blue: 0.70, alpha: 1)
    })

    static let agentbarAttention = Color(nsColor: NSColor(name: nil) { appearance in
        appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
            ? NSColor(red: 0.87, green: 0.64, blue: 0.38, alpha: 1)
            : NSColor(red: 0.66, green: 0.40, blue: 0.12, alpha: 1)
    })

    static let agentbarIdle = Color(nsColor: NSColor(name: nil) { appearance in
        appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
            ? NSColor(red: 0.52, green: 0.72, blue: 0.66, alpha: 1)
            : NSColor(red: 0.22, green: 0.46, blue: 0.40, alpha: 1)
    })
}

@MainActor
final class MenuBarState: ObservableObject {
    @Published var hoveredID: String?
    @Published var query: String = ""
    @Published var isSearchFocused = false
    @Published var searchHovered = false
    @Published var settledExpanded = false
}

struct MenuBarView: View {
    @ObservedObject var store: SessionStore
    @StateObject private var state = MenuBarState()
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @FocusState private var searchFocused: Bool

    private var needsYou: [AgentSession] {
        store.sessions.filter(\.needsYou).sorted { $0.lastActivityAt < $1.lastActivityAt }
    }

    private var running: [AgentSession] {
        store.sessions
            .filter { !$0.needsYou && $0.state == .running }
            .sorted { $0.lastActivityAt > $1.lastActivityAt }
    }

    private var idle: [AgentSession] {
        store.sessions
            .filter { !$0.needsYou && $0.state == .idle }
            .sorted { $0.lastActivityAt > $1.lastActivityAt }
    }

    private var settled: [AgentSession] {
        store.sessions
            .filter {
                !$0.needsYou && ($0.state == .done || $0.state == .failed || $0.state == .aborted || $0.state == .exited)
            }
            .sorted { $0.lastActivityAt > $1.lastActivityAt }
    }

    private var visibleNeedsYou: [AgentSession] { filter(needsYou) }
    private var visibleRunning: [AgentSession] { filter(running) }
    private var visibleIdle: [AgentSession] { filter(idle) }
    private var visibleSettled: [AgentSession] { filter(settled) }

    private var visibleSessions: [AgentSession] {
        visibleNeedsYou + visibleRunning + visibleIdle + visibleSettled
    }

    private var sections: [InboxSection] {
        var result: [InboxSection] = []
        if !visibleNeedsYou.isEmpty {
            result.append(InboxSection(
                id: "needsYou",
                title: "Needs attention",
                color: .agentbarAttention,
                count: visibleNeedsYou.count,
                items: visibleNeedsYou,
                collapsible: false,
                expanded: true
            ))
        }
        if !visibleRunning.isEmpty {
            result.append(InboxSection(
                id: "running",
                title: "Working",
                color: .agentbarAccent,
                count: visibleRunning.count,
                items: visibleRunning,
                collapsible: false,
                expanded: true
            ))
        }
        if !visibleIdle.isEmpty {
            result.append(InboxSection(
                id: "idle",
                title: "Idle",
                color: .agentbarIdle,
                count: visibleIdle.count,
                items: visibleIdle,
                collapsible: false,
                expanded: true
            ))
        }
        if !visibleSettled.isEmpty {
            result.append(InboxSection(
                id: "settled",
                title: "Settled",
                color: .secondary,
                count: visibleSettled.count,
                items: state.settledExpanded ? visibleSettled : [],
                collapsible: true,
                expanded: state.settledExpanded
            ))
        }
        return result
    }

    private var listHeight: CGFloat {
        var height: CGFloat = 16
        for (index, section) in sections.enumerated() {
            height += 22
            if !section.items.isEmpty {
                height += 2
                height += CGFloat(section.items.count) * 44
                height += CGFloat(max(0, section.items.count - 1)) * 1
            }
            if index < sections.count - 1 { height += 10 }
        }
        return height
    }

    var body: some View {
        VStack(spacing: 0) {
            header
            Divider().opacity(0.4)
            content
            Divider().opacity(0.4)
            footer
        }
        .frame(width: 380)
        .task { await store.refresh() }
        .onChange(of: searchFocused) { _, focused in
            state.isSearchFocused = focused
        }
    }

    @ViewBuilder
    private var content: some View {
        if !store.hasLoaded && store.sessions.isEmpty {
            loadingState
        } else if store.sessions.isEmpty {
            emptyState
        } else if visibleSessions.isEmpty && !state.query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            searchEmptyState
        } else if sections.isEmpty {
            emptyState
        } else {
            list
        }
    }

    private var header: some View {
        VStack(spacing: 8) {
            HStack(spacing: 8) {
                AgentbarMark(size: 20)
                Text("Muster")
                    .font(.system(size: 13, weight: .semibold))
                Spacer(minLength: 8)
                summaryView
                Button {
                    Task { await store.refresh() }
                } label: {
                    Image(systemName: "arrow.clockwise")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(.secondary)
                        .frame(width: 26, height: 26)
                        .contentShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                }
                .buttonStyle(PressableButtonStyle(reduceMotion: reduceMotion))
                .help("Refresh")
            }
            searchField
        }
        .padding(.horizontal, 12)
        .padding(.top, 10)
        .padding(.bottom, 8)
    }

    private var summaryView: some View {
        HStack(spacing: 4) {
            if needsYou.count > 0 {
                Text("\(needsYou.count) need you")
                    .foregroundStyle(Color.agentbarAttention)
            }
            if needsYou.count > 0 && running.count > 0 {
                Text("·")
                    .foregroundStyle(.tertiary)
            }
            if running.count > 0 {
                Text("\(running.count) running")
                    .foregroundStyle(.secondary)
            }
            if needsYou.isEmpty && running.isEmpty {
                Text("no agents")
                    .foregroundStyle(.tertiary)
            }
        }
        .font(.system(size: 11))
        .lineLimit(1)
    }

    private var searchField: some View {
        HStack(spacing: 6) {
            Image(systemName: "magnifyingglass")
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(.secondary)
            TextField("Search agents", text: $state.query)
                .textFieldStyle(.plain)
                .font(.system(size: 13))
                .focused($searchFocused)
            if !state.query.isEmpty {
                Button {
                    state.query = ""
                    searchFocused = true
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .font(.system(size: 12))
                        .foregroundStyle(.tertiary)
                        .frame(width: 18, height: 18)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .help("Clear search")
            }
        }
        .padding(.horizontal, 8)
        .frame(height: 30)
        .background(
            RoundedRectangle(cornerRadius: 7, style: .continuous)
                .fill(searchFill)
        )
        .overlay(
            RoundedRectangle(cornerRadius: 7, style: .continuous)
                .strokeBorder(Color.primary.opacity(searchFocused ? 0.12 : 0), lineWidth: 1)
        )
        .onHover { state.searchHovered = $0 }
    }

    private var searchFill: Color {
        if searchFocused { return Color.primary.opacity(0.07) }
        if state.searchHovered { return Color.primary.opacity(0.06) }
        return Color.primary.opacity(0.035)
    }

    private var list: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 10) {
                ForEach(sections) { section in
                    VStack(alignment: .leading, spacing: 2) {
                        sectionHeader(section)
                        if !section.items.isEmpty {
                            rows(section.items)
                        }
                    }
                }
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 8)
        }
        .frame(height: min(listHeight, 440))
        .scrollIndicators(.automatic)
    }

    @ViewBuilder
    private func sectionHeader(_ section: InboxSection) -> some View {
        if section.collapsible {
            Button {
                state.settledExpanded.toggle()
            } label: {
                sectionHeaderLabel(section)
            }
            .buttonStyle(.plain)
        } else {
            sectionHeaderLabel(section)
        }
    }

    private func sectionHeaderLabel(_ section: InboxSection) -> some View {
        HStack(spacing: 6) {
            Circle()
                .fill(section.color)
                .frame(width: 6, height: 6)
            Text(section.title)
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(.secondary)
            Text("\(section.count)")
                .font(.system(size: 11, weight: .medium).monospacedDigit())
                .foregroundStyle(.tertiary)
            Spacer()
            if section.collapsible {
                Image(systemName: section.expanded ? "chevron.down" : "chevron.right")
                    .font(.system(size: 9, weight: .semibold))
                    .foregroundStyle(.tertiary)
            }
        }
        .padding(.horizontal, 8)
        .frame(height: 22)
        .contentShape(Rectangle())
    }

    private func rows(_ items: [AgentSession]) -> some View {
        VStack(spacing: 1) {
            ForEach(items) { session in
                AgentRow(session: session, isHovered: state.hoveredID == session.id) {
                    SessionActions.focus(session)
                }
                .onHover { hovering in
                    if hovering {
                        state.hoveredID = session.id
                    } else if state.hoveredID == session.id {
                        state.hoveredID = nil
                    }
                }
            }
        }
    }

    private func filter(_ sessions: [AgentSession]) -> [AgentSession] {
        let trimmed = state.query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return sessions }
        return sessions.filter { $0.matches(trimmed) }
    }

    private var searchEmptyState: some View {
        VStack(spacing: 8) {
            Image(systemName: "magnifyingglass")
                .font(.system(size: 20, weight: .regular))
                .foregroundStyle(.tertiary)
            Text("No agents match “\(state.query)”")
                .font(.system(size: 13, weight: .medium))
                .multilineTextAlignment(.center)
                .lineLimit(2)
                .truncationMode(.middle)
            Button("Clear search") {
                state.query = ""
                searchFocused = true
            }
            .buttonStyle(.bordered)
            .controlSize(.small)
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, 24)
        .padding(.vertical, 28)
    }

    private var loadingState: some View {
        VStack(spacing: 10) {
            ProgressView()
                .controlSize(.small)
            Text("Scanning for agents…")
                .font(.subheadline)
                .foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, 28)
        .padding(.vertical, 36)
    }

    private var emptyState: some View {
        VStack(spacing: 10) {
            AgentbarMark(size: 44)
            Text("All quiet")
                .font(.title3.weight(.semibold))
            Text("No agents running. Start one in Terminal or T3 Code.")
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
                .lineSpacing(2)
            Button(action: openTerminal) {
                Label("Open Terminal", systemImage: "terminal")
            }
            .buttonStyle(.bordered)
            .controlSize(.regular)
            .padding(.top, 2)
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, 28)
        .padding(.vertical, 28)
    }

    private func openTerminal() {
        NSWorkspace.shared.open(URL(fileURLWithPath: "/System/Applications/Utilities/Terminal.app"))
    }

    private var footer: some View {
        HStack(spacing: 6) {
            Text("Local only · no telemetry")
                .font(.system(size: 10))
                .foregroundStyle(.tertiary)
            Spacer()
            Button("Quit") {
                NSApplication.shared.terminate(nil)
            }
            .buttonStyle(.plain)
            .font(.system(size: 10, weight: .medium))
            .foregroundStyle(.secondary)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 8)
    }
}

private struct InboxSection: Identifiable {
    let id: String
    let title: String
    let color: Color
    let count: Int
    let items: [AgentSession]
    let collapsible: Bool
    let expanded: Bool
}

private extension AgentSession {
    var title: String {
        switch kind {
        case .process:
            return name.capitalized
        case .t3code, .receipt:
            return name
        }
    }

    var subtitle: String {
        switch kind {
        case .process:
            return detail ?? "process"
        case .t3code:
            return "T3 Code" + (detail.map { " · \($0)" } ?? "")
        case .receipt:
            return "Receipt" + (detail.map { " · \($0)" } ?? "")
        }
    }

    var symbolName: String {
        switch kind {
        case .process:
            switch name.lowercased() {
            case "claude": return "sparkle"
            case "codex": return "chevron.left.forwardslash.chevron.right"
            case "opencode": return "square.stack.3d.up"
            case "gemini": return "diamond.fill"
            case "droid": return "cpu"
            case "aider": return "wrench.and.screwdriver.fill"
            default: return "terminal"
            }
        case .t3code:
            return "bubble.left.and.bubble.right.fill"
        case .receipt:
            return "checkmark.seal.fill"
        }
    }

    var accentColor: Color {
        if needsYou || state == .waiting { return .agentbarAttention }
        switch state {
        case .waiting: return .agentbarAttention
        case .running: return .agentbarAccent
        case .idle: return .agentbarIdle
        case .failed: return .red
        case .done, .aborted, .exited: return .secondary
        }
    }

    var stateLabel: String {
        needsYou ? "needs you" : state.rawValue
    }

    var searchText: String {
        [title, subtitle, name, detail ?? "", threadCode ?? "", receiptId ?? ""].joined(separator: " ")
    }

    func matches(_ query: String) -> Bool {
        searchText.localizedCaseInsensitiveContains(query)
    }
}

private struct AgentRow: View {
    let session: AgentSession
    let isHovered: Bool
    let action: () -> Void

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Button(action: action) {
            HStack(spacing: 9) {
                statusTile
                VStack(alignment: .leading, spacing: 1) {
                    Text(session.title)
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(.primary)
                        .lineLimit(1)
                    Text(session.subtitle)
                        .font(.system(size: 11))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                Spacer(minLength: 6)
                trailing
            }
            .padding(.horizontal, 8)
            .frame(height: 44)
            .background(
                RoundedRectangle(cornerRadius: 7, style: .continuous)
                    .fill(fillColor)
            )
            .overlay(
                RoundedRectangle(cornerRadius: 7, style: .continuous)
                    .strokeBorder(strokeColor, lineWidth: 1)
            )
            .contentShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
        }
        .buttonStyle(PressableRowStyle(reduceMotion: reduceMotion))
        .accessibilityLabel("\(session.title), \(session.stateLabel), \(session.subtitle)")
    }

    private var statusTile: some View {
        ZStack {
            RoundedRectangle(cornerRadius: 6, style: .continuous)
                .fill(session.accentColor.opacity(0.14))
            Image(systemName: session.symbolName)
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(session.accentColor)
        }
        .frame(width: 24, height: 24)
    }

    private var trailing: some View {
        HStack(spacing: 6) {
            if isHovered {
                Text("Jump")
                    .font(.system(size: 10, weight: .medium))
                    .foregroundStyle(session.accentColor)
                    .padding(.horizontal, 5)
                    .padding(.vertical, 2)
                    .background(
                        RoundedRectangle(cornerRadius: 4, style: .continuous)
                            .fill(session.accentColor.opacity(0.12))
                    )
                    .overlay(
                        RoundedRectangle(cornerRadius: 4, style: .continuous)
                            .strokeBorder(session.accentColor.opacity(0.28), lineWidth: 0.5)
                    )
            }
            Text(compactRelativeTime(session.lastActivityAt))
                .font(.system(size: 11).monospacedDigit())
                .foregroundStyle(.tertiary)
        }
    }

    private var fillColor: Color {
        if isHovered { return Color.primary.opacity(0.06) }
        return .clear
    }

    private var strokeColor: Color {
        isHovered ? Color.primary.opacity(0.08) : .clear
    }
}

struct AgentbarMark: View {
    var size: CGFloat = 26

    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: size * 0.26, style: .continuous)
                .fill(Color.primary.opacity(0.06))
            HStack(alignment: .bottom, spacing: size * 0.10) {
                Capsule()
                    .fill(Color.agentbarAccent)
                    .frame(width: size * 0.12, height: size * 0.34)
                Capsule()
                    .fill(Color.primary.opacity(0.85))
                    .frame(width: size * 0.12, height: size * 0.56)
                Capsule()
                    .fill(Color.primary.opacity(0.35))
                    .frame(width: size * 0.12, height: size * 0.44)
            }
        }
        .frame(width: size, height: size)
    }
}

private func compactRelativeTime(_ date: Date, now: Date = Date()) -> String {
    let seconds = max(0, Int(now.timeIntervalSince(date)))
    if seconds < 5 { return "now" }
    if seconds < 60 { return "\(seconds)s" }
    if seconds < 3600 { return "\(seconds / 60)m" }
    if seconds < 86400 { return "\(seconds / 3600)h" }
    return "\(seconds / 86400)d"
}

private struct PressableRowStyle: ButtonStyle {
    let reduceMotion: Bool

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.98 : 1)
            .animation(reduceMotion ? nil : .easeOut(duration: 0.12), value: configuration.isPressed)
    }
}

private struct PressableButtonStyle: ButtonStyle {
    let reduceMotion: Bool

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.94 : 1)
            .animation(reduceMotion ? nil : .easeOut(duration: 0.12), value: configuration.isPressed)
    }
}
