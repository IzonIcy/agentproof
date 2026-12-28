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
}

@MainActor
final class PopoverState: ObservableObject {
    @Published var hoveredID: String?
    @Published var selectedID: String?
    @Published var query: String = ""
    @Published var isSearchFocused = false
    @Published var searchHovered = false
    @Published var focusSearchRequest = 0
    @Published var snoozedExpanded = false
    @Published var settledExpanded = false
}

struct PopoverView: View {
    @ObservedObject var model: AppModel
    @ObservedObject var state: PopoverState
    let useMaterial: Bool
    let snapshot: Bool
    let onFocus: (FocusTarget) -> Void
    let onRefresh: () -> Void
    let onClose: () -> Void
    let onQuit: () -> Void

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @FocusState private var searchFocused: Bool

    private var allWaiting: [BarItem] {
        AgentInbox.waiting(sessions: model.sessions, t3Sessions: model.t3Sessions, receiptSessions: model.receiptSessions, overrides: model.overrides, now: model.lastPoll)
    }

    private var allRunning: [BarItem] {
        AgentInbox.running(sessions: model.sessions, t3Sessions: model.t3Sessions, receiptSessions: model.receiptSessions, overrides: model.overrides, now: model.lastPoll)
    }

    private var allSnoozed: [BarItem] {
        AgentInbox.snoozed(sessions: model.sessions, t3Sessions: model.t3Sessions, receiptSessions: model.receiptSessions, overrides: model.overrides, now: model.lastPoll)
    }

    private var allSettled: [BarItem] {
        AgentInbox.settled(sessions: model.sessions, t3Sessions: model.t3Sessions, receiptSessions: model.receiptSessions, overrides: model.overrides)
    }

    private var waitingItems: [BarItem] {
        AgentInbox.filtered(allWaiting, query: state.query)
    }

    private var runningItems: [BarItem] {
        AgentInbox.filtered(allRunning, query: state.query)
    }

    private var snoozedItems: [BarItem] {
        AgentInbox.filtered(allSnoozed, query: state.query)
    }

    private var settledItems: [BarItem] {
        AgentInbox.filtered(allSettled, query: state.query)
    }

    private var visibleItems: [BarItem] { waitingItems + runningItems + snoozedItems + settledItems }
    private var allItems: [BarItem] { allWaiting + allRunning + allSnoozed + allSettled }

    private var navigableItems: [BarItem] {
        waitingItems + runningItems
            + (state.snoozedExpanded ? snoozedItems : [])
            + (state.settledExpanded ? settledItems : [])
    }

    private var sections: [InboxSection] {
        var result: [InboxSection] = []
        if !waitingItems.isEmpty {
            result.append(InboxSection(
                id: "waiting",
                title: "Needs attention",
                color: .agentbarAttention,
                count: waitingItems.count,
                items: waitingItems,
                mode: .active,
                collapsible: false,
                expanded: true
            ))
        }
        if !runningItems.isEmpty {
            result.append(InboxSection(
                id: "running",
                title: "Working",
                color: .agentbarAccent,
                count: runningItems.count,
                items: runningItems,
                mode: .active,
                collapsible: false,
                expanded: true
            ))
        }
        if !snoozedItems.isEmpty {
            result.append(InboxSection(
                id: "snoozed",
                title: "Snoozed",
                color: .secondary,
                count: snoozedItems.count,
                items: state.snoozedExpanded ? snoozedItems : [],
                mode: .snoozed,
                collapsible: true,
                expanded: state.snoozedExpanded
            ))
        }
        if !settledItems.isEmpty {
            result.append(InboxSection(
                id: "settled",
                title: "Settled",
                color: .secondary,
                count: settledItems.count,
                items: state.settledExpanded ? settledItems : [],
                mode: .settled,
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
        .background(background)
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .strokeBorder(Color.primary.opacity(0.08), lineWidth: 0.5)
        )
        .onChange(of: state.query) { _, _ in
            let items = navigableItems
            if !items.contains(where: { $0.id == state.selectedID }) {
                state.selectedID = items.first?.id
            }
        }
        .onChange(of: searchFocused) { _, focused in
            state.isSearchFocused = focused
        }
        .onChange(of: state.focusSearchRequest) { _, _ in
            searchFocused = true
        }
    }

    @ViewBuilder
    private var content: some View {
        if model.scanFailed && allItems.isEmpty {
            errorState
        } else if !model.hasLoaded && allItems.isEmpty {
            loadingState
        } else if allItems.isEmpty {
            emptyState
        } else if visibleItems.isEmpty {
            searchEmptyState
        } else {
            list
        }
    }

    @ViewBuilder
    private var background: some View {
        if useMaterial {
            ZStack {
                VisualEffectView(material: .popover, blendingMode: .behindWindow)
                Color(nsColor: .windowBackgroundColor).opacity(0.35)
            }
        } else {
            Color(nsColor: .windowBackgroundColor)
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
                Button(action: onRefresh) {
                    Image(systemName: "arrow.clockwise")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(.secondary)
                        .frame(width: 26, height: 26)
                        .contentShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                }
                .buttonStyle(PressableButtonStyle(reduceMotion: reduceMotion))
                .help("Refresh (⌘R)")
            }
            searchField
        }
        .padding(.horizontal, 12)
        .padding(.top, 10)
        .padding(.bottom, 8)
    }

    private var summaryView: some View {
        HStack(spacing: 4) {
            if model.waitingCount > 0 {
                Text("\(model.waitingCount) need you")
                    .foregroundStyle(Color.agentbarAttention)
            }
            if model.waitingCount > 0 && model.runningCount > 0 {
                Text("·")
                    .foregroundStyle(.tertiary)
            }
            if model.runningCount > 0 {
                Text("\(model.runningCount) running")
                    .foregroundStyle(.secondary)
            }
            if model.waitingCount == 0 && model.runningCount == 0 {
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
            if snapshot {
                Text("Search agents")
                    .font(.system(size: 13))
                    .foregroundStyle(.tertiary)
                    .frame(maxWidth: .infinity, alignment: .leading)
            } else {
                TextField("Search agents", text: $state.query)
                    .textFieldStyle(.plain)
                    .font(.system(size: 13))
                    .focused($searchFocused)
            }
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

    @ViewBuilder
    private var list: some View {
        if snapshot {
            listContent
        } else {
            ScrollView {
                listContent
            }
            .frame(height: min(listHeight, 440))
            .scrollIndicators(.automatic)
        }
    }

    private var listContent: some View {
        VStack(alignment: .leading, spacing: 10) {
            ForEach(sections) { section in
                VStack(alignment: .leading, spacing: 2) {
                    sectionHeader(section)
                    if !section.items.isEmpty {
                        rows(section.items, mode: section.mode)
                    }
                }
            }
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 8)
    }

    @ViewBuilder
    private func sectionHeader(_ section: InboxSection) -> some View {
        if section.collapsible {
            Button {
                toggleSection(section.id)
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

    private func toggleSection(_ id: String) {
        switch id {
        case "snoozed": state.snoozedExpanded.toggle()
        case "settled": state.settledExpanded.toggle()
        default: break
        }
    }

    private func rows(_ items: [BarItem], mode: RowMode) -> some View {
        VStack(spacing: 1) {
            ForEach(items) { item in
                AgentRow(
                    item: item,
                    now: model.lastPoll,
                    isHovered: state.hoveredID == item.id,
                    isSelected: state.selectedID == item.id,
                    mode: mode,
                    snoozeUntil: model.overrides.snoozedUntil[item.id]
                ) {
                    onFocus(item.focusTarget)
                }
                .contextMenu { rowMenu(item, mode: mode) }
                .onHover { hovering in
                    if hovering {
                        state.hoveredID = item.id
                    } else if state.hoveredID == item.id {
                        state.hoveredID = nil
                    }
                }
            }
        }
    }

    @ViewBuilder
    private func rowMenu(_ item: BarItem, mode: RowMode) -> some View {
        Button("Jump") { onFocus(item.focusTarget) }
        Divider()
        switch mode {
        case .active:
            Button("Snooze 15 minutes") { model.snooze(item.id, minutes: 15) }
            Button("Snooze 1 hour") { model.snooze(item.id, minutes: 60) }
            Divider()
            Button("Settle") { model.settle(item.id) }
        case .snoozed:
            Button("Wake now") { model.wake(item.id) }
            Button("Settle") { model.settle(item.id) }
        case .settled:
            Button("Unsettle") { model.unsettle(item.id) }
        }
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
                state.focusSearchRequest += 1
            }
            .buttonStyle(.bordered)
            .controlSize(.small)
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, 24)
        .padding(.vertical, 28)
    }

    private var errorState: some View {
        VStack(spacing: 10) {
            Image(systemName: "exclamationmark.triangle")
                .font(.system(size: 22, weight: .regular))
                .foregroundStyle(Color.agentbarAttention)
            Text("Couldn't scan running processes")
                .font(.headline)
            Text("Muster couldn't read the process table. Try again.")
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
            Button("Retry", action: onRefresh)
                .buttonStyle(.bordered)
                .controlSize(.regular)
                .padding(.top, 2)
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, 28)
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
            if model.t3Failed {
                Text("T3 Code unavailable")
                    .font(.system(size: 10))
                    .foregroundStyle(Color.agentbarAttention)
                    .help("Muster couldn't read the T3 Code thread database")
            } else {
                Text("↑↓ move · ↵ jump · ⌘F search")
                    .font(.system(size: 10))
                    .foregroundStyle(.tertiary)
                    .help("Arrow keys move selection, Return jumps, Command-F searches")
            }
            Spacer()
            Button("Quit", action: onQuit)
                .buttonStyle(.plain)
                .font(.system(size: 10, weight: .medium))
                .foregroundStyle(.secondary)
                .help("Quit (⌘Q)")
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 8)
    }
}

enum RowMode: Equatable {
    case active
    case snoozed
    case settled
}

private struct InboxSection: Identifiable {
    let id: String
    let title: String
    let color: Color
    let count: Int
    let items: [BarItem]
    let mode: RowMode
    let collapsible: Bool
    let expanded: Bool
}

enum BarItem: Identifiable {
    case process(AgentSession)
    case t3(T3Session)
    case receipt(ReceiptSession)

    var id: String {
        switch self {
        case .process(let session): return "process-\(session.id)"
        case .t3(let session): return "t3-\(session.id)"
        case .receipt(let session): return "receipt-\(session.id)"
        }
    }

    var state: SessionState {
        switch self {
        case .process(let session): return session.state
        case .t3(let session): return session.state
        case .receipt(let session): return session.state
        }
    }

    var lastActivity: Date {
        switch self {
        case .process(let session): return session.lastActivityAt
        case .t3(let session): return session.updatedAt
        case .receipt(let session): return session.updatedAt
        }
    }

    var focusTarget: FocusTarget {
        switch self {
        case .process(let session): return .process(session)
        case .t3(let session): return .t3(session)
        case .receipt(let session): return .receipt(session)
        }
    }

    var title: String {
        switch self {
        case .process(let session): return session.projectName
        case .t3(let session): return session.title
        case .receipt(let session): return session.title
        }
    }

    var subtitle: String {
        switch self {
        case .process(let session):
            var parts = [session.kind.displayName]
            if let app = session.terminalAppName { parts.append(app) }
            if let tty = session.tty { parts.append(tty) }
            return parts.joined(separator: " · ")
        case .t3(let session):
            return "T3 Code · \(session.provider)"
        case .receipt(let session):
            let location = session.repo ?? URL(fileURLWithPath: session.cwd).lastPathComponent
            return "Receipt · \(location)"
        }
    }

    var symbolName: String {
        switch self {
        case .process(let session): return session.kind.symbolName
        case .t3: return "bubble.left.and.bubble.right.fill"
        case .receipt: return "checkmark.seal.fill"
        }
    }

    var stateColor: Color {
        state == .waiting ? .agentbarAttention : .agentbarAccent
    }

    var searchText: String {
        switch self {
        case .process(let session):
            return [
                session.projectName,
                session.kind.displayName,
                session.terminalAppName ?? "",
                session.tty ?? "",
                session.workingDirectory ?? ""
            ].joined(separator: " ")
        case .t3(let session):
            return [session.title, "T3 Code", session.provider].joined(separator: " ")
        case .receipt(let session):
            return [
                session.title,
                "Receipt",
                session.repo ?? "",
                session.cwd,
                session.summary ?? ""
            ].joined(separator: " ")
        }
    }

    func matches(_ query: String) -> Bool {
        searchText.localizedCaseInsensitiveContains(query)
    }
}

struct AgentRow: View {
    let item: BarItem
    let now: Date
    let isHovered: Bool
    let isSelected: Bool
    let mode: RowMode
    let snoozeUntil: Date?
    let action: () -> Void

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Button(action: action) {
            HStack(spacing: 9) {
                statusTile
                VStack(alignment: .leading, spacing: 1) {
                    Text(item.title)
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(.primary)
                        .lineLimit(1)
                    Text(item.subtitle)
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
            .opacity(mode == .settled ? 0.72 : 1)
        }
        .buttonStyle(PressableRowStyle(reduceMotion: reduceMotion))
        .accessibilityLabel(accessibilityLabel)
    }

    private var accessibilityLabel: String {
        let status: String
        switch mode {
        case .active: status = item.state == .waiting ? "waiting for you" : "running"
        case .snoozed: status = "snoozed"
        case .settled: status = "settled"
        }
        return "\(item.title), \(status), \(item.subtitle)"
    }

    private var tileColor: Color {
        mode == .settled ? .secondary : item.stateColor
    }

    private var statusTile: some View {
        ZStack {
            RoundedRectangle(cornerRadius: 6, style: .continuous)
                .fill(tileColor.opacity(0.14))
            Image(systemName: item.symbolName)
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(tileColor)
        }
        .frame(width: 24, height: 24)
    }

    private var trailing: some View {
        HStack(spacing: 6) {
            if isSelected {
                Text("Jump")
                    .font(.system(size: 10, weight: .medium))
                    .foregroundStyle(tileColor)
                    .padding(.horizontal, 5)
                    .padding(.vertical, 2)
                    .background(
                        RoundedRectangle(cornerRadius: 4, style: .continuous)
                            .fill(tileColor.opacity(0.12))
                    )
                    .overlay(
                        RoundedRectangle(cornerRadius: 4, style: .continuous)
                            .strokeBorder(tileColor.opacity(0.28), lineWidth: 0.5)
                    )
            }
            if mode == .snoozed, let snoozeUntil {
                HStack(spacing: 3) {
                    Image(systemName: "clock")
                        .font(.system(size: 9, weight: .medium))
                    Text(compactDuration(snoozeUntil.timeIntervalSince(now)))
                }
                .font(.system(size: 11).monospacedDigit())
                .foregroundStyle(.tertiary)
            } else {
                Text(compactRelativeTime(item.lastActivity, now: now))
                    .font(.system(size: 11).monospacedDigit())
                    .foregroundStyle(.tertiary)
            }
        }
    }

    private var fillColor: Color {
        if isSelected { return Color.primary.opacity(0.08) }
        if isHovered { return Color.primary.opacity(0.05) }
        return .clear
    }

    private var strokeColor: Color {
        isSelected ? Color.primary.opacity(0.10) : .clear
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

struct PressableRowStyle: ButtonStyle {
    let reduceMotion: Bool

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.98 : 1)
            .animation(reduceMotion ? nil : .easeOut(duration: 0.12), value: configuration.isPressed)
    }
}

struct PressableButtonStyle: ButtonStyle {
    let reduceMotion: Bool

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.94 : 1)
            .animation(reduceMotion ? nil : .easeOut(duration: 0.12), value: configuration.isPressed)
    }
}
