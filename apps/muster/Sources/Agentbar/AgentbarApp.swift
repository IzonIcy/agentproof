import AppKit
import Combine
import SwiftUI
import UserNotifications

@MainActor
final class AppModel: ObservableObject {
    @Published var sessions: [AgentSession] = []
    @Published var t3Sessions: [T3Session] = []
    @Published var receiptSessions: [ReceiptSession] = []
    @Published var lastPoll = Date()
    @Published var hasLoaded = false
    @Published var scanFailed = false
    @Published var t3Failed = false
    @Published var overrides = SessionOverrides.load()

    var runningCount: Int {
        AgentInbox.running(sessions: sessions, t3Sessions: t3Sessions, receiptSessions: receiptSessions, overrides: overrides, now: lastPoll).count
    }

    var waitingCount: Int {
        AgentInbox.waiting(sessions: sessions, t3Sessions: t3Sessions, receiptSessions: receiptSessions, overrides: overrides, now: lastPoll).count
    }

    func snooze(_ id: String, minutes: Int) {
        overrides.snooze(id, until: Date().addingTimeInterval(TimeInterval(minutes * 60)))
    }

    func settle(_ id: String) {
        overrides.settle(id)
    }

    func wake(_ id: String) {
        overrides.wake(id)
    }

    func unsettle(_ id: String) {
        overrides.unsettle(id)
    }
}

final class PopoverPanel: NSPanel {
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }
}

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate, UNUserNotificationCenterDelegate {
    private let model = AppModel()
    private let popoverState = PopoverState()
    private let processWatcher = ProcessWatcher()
    private let t3Watcher = T3Watcher()
    private let receiptWatcher = ReceiptWatcher()
    private var statusItem: NSStatusItem!
    private var panel: PopoverPanel!
    private var hosting: NSHostingView<PopoverView>!
    private var timer: Timer?
    private var globalClickMonitor: Any?
    private var localClickMonitor: Any?
    private var localKeyMonitor: Any?
    private var queryCancellable: AnyCancellable?
    private var snoozedCancellable: AnyCancellable?
    private var settledCancellable: AnyCancellable?
    private var overridesCancellable: AnyCancellable?
    private var notificationsAuthorized = false
    private var previousWaitingIDs: Set<String> = []
    private var hasSeededWaiting = false
    private let pollQueue = DispatchQueue(label: "com.agentbar.poll", qos: .utility)
    private var isPolling = false
    private var tick = 0
    private let demoMode = CommandLine.arguments.contains("--demo")
    private let panelWidth: CGFloat = 380

    func applicationDidFinishLaunching(_ notification: Notification) {
        if CommandLine.arguments.contains("--dump") {
            runDump()
            return
        }
        if let path = optionValue("--snapshot") {
            runSnapshot(to: path)
            return
        }
        if let path = optionValue("--snapshot-hero") {
            runHeroSnapshot(to: path)
            return
        }
        if let path = optionValue("--snapshot-status") {
            runStatusSnapshot(to: path)
            return
        }
        setupStatusItem()
        setupPanel()
        setupNotifications()
        DistributedNotificationCenter.default().addObserver(
            forName: Notification.Name("com.agentbar.togglePanel"),
            object: nil,
            queue: .main
        ) { [weak self] _ in
            self?.togglePanel()
        }
        queryCancellable = popoverState.$query
            .dropFirst()
            .receive(on: RunLoop.main)
            .sink { [weak self] _ in
                DispatchQueue.main.async { self?.resizePanelPreservingTop() }
            }
        snoozedCancellable = popoverState.$snoozedExpanded
            .dropFirst()
            .receive(on: RunLoop.main)
            .sink { [weak self] _ in
                DispatchQueue.main.async { self?.resizePanelPreservingTop() }
            }
        settledCancellable = popoverState.$settledExpanded
            .dropFirst()
            .receive(on: RunLoop.main)
            .sink { [weak self] _ in
                DispatchQueue.main.async { self?.resizePanelPreservingTop() }
            }
        overridesCancellable = model.$overrides
            .dropFirst()
            .receive(on: RunLoop.main)
            .sink { [weak self] _ in
                DispatchQueue.main.async { self?.resizePanelPreservingTop() }
            }
        poll()
        let timer = Timer(timeInterval: 1.5, repeats: true) { [weak self] _ in
            DispatchQueue.main.async { self?.poll() }
        }
        RunLoop.main.add(timer, forMode: .common)
        self.timer = timer
    }

    func applicationWillTerminate(_ notification: Notification) {
        timer?.invalidate()
        removeClickMonitors()
    }

    private func optionValue(_ flag: String) -> String? {
        let args = CommandLine.arguments
        guard let index = args.firstIndex(of: flag), index + 1 < args.count else { return nil }
        return args[index + 1]
    }

    // MARK: - Polling

    private func poll() {
        if isPolling { return }
        isPolling = true
        tick += 1
        let includeT3 = tick == 1 || tick % 3 == 0
        let demo = demoMode
        let watcher = processWatcher
        let t3Watcher = self.t3Watcher
        let receiptWatcher = self.receiptWatcher
        pollQueue.async { [weak self] in
            let sessions = demo ? DemoData.sessions() : watcher.poll()
            let scanFailed = demo ? false : watcher.lastScanFailed
            let t3 = demo ? DemoData.t3() : (includeT3 ? t3Watcher.poll() : nil)
            let t3Failed = demo ? false : t3Watcher.lastReadFailed
            let receipts = demo ? DemoData.receipts() : receiptWatcher.poll()
            Task { @MainActor in
                guard let self else { return }
                self.model.sessions = sessions
                if let t3 { self.model.t3Sessions = t3 }
                self.model.receiptSessions = receipts
                self.model.lastPoll = Date()
                self.model.hasLoaded = true
                self.model.scanFailed = scanFailed
                self.model.t3Failed = t3Failed
                let presentIDs = Set(
                    self.model.sessions.map { BarItem.process($0).id }
                        + self.model.t3Sessions.map { BarItem.t3($0).id }
                        + self.model.receiptSessions.map { BarItem.receipt($0).id }
                )
                self.model.overrides.prune(now: Date(), presentIDs: presentIDs)
                self.notifyNewWaiting()
                self.isPolling = false
                self.refreshUI()
            }
        }
    }

    private func refreshUI() {
        updateStatusTitle()
        if panel.isVisible {
            resizePanelPreservingTop()
        }
    }

    private func resizePanelPreservingTop() {
        guard panel != nil, panel.isVisible else { return }
        let oldTop = panel.frame.maxY
        resizePanel()
        panel.setFrameTopLeftPoint(NSPoint(x: panel.frame.minX, y: oldTop))
    }

    func refresh() {
        poll()
    }

    // MARK: - Status item

    private func setupStatusItem() {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        if let button = statusItem.button {
            let image = statusIcon()
            image.isTemplate = true
            button.image = image
            button.imagePosition = .imageLeading
            button.target = self
            button.action = #selector(togglePanel)
        }
        updateStatusTitle()
    }

    private func statusIcon() -> NSImage {
        let image = statusIcon(color: .black)
        image.isTemplate = true
        return image
    }

    private func statusIcon(color: NSColor) -> NSImage {
        let size = NSSize(width: 18, height: 18)
        return NSImage(size: size, flipped: false) { _ in
            color.setFill()
            let bars: [(CGFloat, CGFloat)] = [(3, 7), (3, 13), (3, 10)]
            var x: CGFloat = 2.5
            for (width, height) in bars {
                let rect = NSRect(x: x, y: (18 - height) / 2, width: width, height: height)
                NSBezierPath(roundedRect: rect, xRadius: 1.5, yRadius: 1.5).fill()
                x += 5.5
            }
            return true
        }
    }

    private func statusTitle(running: Int, waiting: Int, font: NSFont, runningColor: NSColor, waitingColor: NSColor) -> NSAttributedString {
        let title = NSMutableAttributedString()
        let separator = NSAttributedString(string: "  ·  ", attributes: [
            .font: font,
            .foregroundColor: NSColor.tertiaryLabelColor,
        ])
        if running == 0 && waiting == 0 {
            title.append(NSAttributedString(string: "no agents", attributes: [
                .font: font,
                .foregroundColor: runningColor,
            ]))
            return title
        }
        if waiting > 0 {
            title.append(NSAttributedString(string: "\(waiting) need you", attributes: [
                .font: font,
                .foregroundColor: waitingColor,
            ]))
            if running > 0 { title.append(separator) }
        }
        if running > 0 {
            title.append(NSAttributedString(string: "\(running) running", attributes: [
                .font: font,
                .foregroundColor: runningColor,
            ]))
        }
        return title
    }

    private func updateStatusTitle() {
        guard let button = statusItem.button else { return }
        button.attributedTitle = statusTitle(
            running: model.runningCount,
            waiting: model.waitingCount,
            font: NSFont.systemFont(ofSize: 12, weight: .medium),
            runningColor: .labelColor,
            waitingColor: .systemOrange
        )
    }

    // MARK: - Panel

    private func setupPanel() {
        let rootView = PopoverView(
            model: model,
            state: popoverState,
            useMaterial: true,
            snapshot: false,
            onFocus: { [weak self] target in self?.focus(target) },
            onRefresh: { [weak self] in self?.refresh() },
            onClose: { [weak self] in self?.closePanel() },
            onQuit: { NSApp.terminate(nil) }
        )
        hosting = NSHostingView(rootView: rootView)
        let panel = PopoverPanel(
            contentRect: NSRect(x: 0, y: 0, width: panelWidth, height: 220),
            styleMask: [.nonactivatingPanel, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        panel.level = .statusBar
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = true
        panel.hidesOnDeactivate = false
        panel.titleVisibility = .hidden
        panel.titlebarAppearsTransparent = true
        panel.titlebarSeparatorStyle = .none
        panel.isMovableByWindowBackground = true
        panel.collectionBehavior = [.auxiliary, .stationary, .moveToActiveSpace, .fullScreenAuxiliary]
        panel.contentView = hosting
        applyRoundedCorners(to: panel)
        self.panel = panel
        resizePanel()
    }

    private func applyRoundedCorners(to panel: NSPanel) {
        let radius: CGFloat = 14
        for view in [panel.contentView, panel.contentView?.superview].compactMap({ $0 }) {
            view.wantsLayer = true
            view.layer?.cornerRadius = radius
            view.layer?.cornerCurve = .continuous
            view.layer?.masksToBounds = true
        }
    }

    private func resizePanel() {
        guard hosting != nil, panel != nil else { return }
        hosting.layoutSubtreeIfNeeded()
        let fitting = hosting.fittingSize
        let size = NSSize(width: panelWidth, height: max(120, ceil(fitting.height)))
        if abs(panel.frame.height - size.height) > 0.5 || abs(panel.frame.width - size.width) > 0.5 {
            panel.setContentSize(size)
        }
    }

    @objc private func togglePanel() {
        if panel.isVisible {
            closePanel()
        } else {
            showPanel()
        }
    }

    private func showPanel() {
        popoverState.query = ""
        popoverState.selectedID = orderedItems().first?.id
        resizePanel()
        guard let button = statusItem.button, let window = button.window else { return }
        let buttonRect = window.convertToScreen(button.convert(button.bounds, to: nil))
        let screen = window.screen ?? NSScreen.main
        var x = buttonRect.maxX - panel.frame.width
        if let visible = screen?.visibleFrame {
            x = min(max(x, visible.minX + 8), visible.maxX - panel.frame.width - 8)
        }
        let y = buttonRect.minY - panel.frame.height - 6
        panel.setFrameOrigin(NSPoint(x: x, y: y))
        panel.orderFrontRegardless()
        panel.makeKey()
        installClickMonitors()
        DispatchQueue.main.async { [weak self] in
            guard let self, self.panel.isVisible else { return }
            self.popoverState.focusSearchRequest += 1
        }
    }

    private func closePanel() {
        removeClickMonitors()
        panel.orderOut(nil)
    }

    private func installClickMonitors() {
        removeClickMonitors()
        globalClickMonitor = NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown]) { [weak self] _ in
            DispatchQueue.main.async { self?.closePanel() }
        }
        localClickMonitor = NSEvent.addLocalMonitorForEvents(matching: [.leftMouseDown]) { [weak self] event in
            guard let self, event.window !== self.panel else { return event }
            self.closePanel()
            return event
        }
        localKeyMonitor = NSEvent.addLocalMonitorForEvents(matching: [.keyDown]) { [weak self] event in
            guard let self, self.panel.isVisible else { return event }
            if event.keyCode == 53 {
                if !self.popoverState.query.isEmpty {
                    self.popoverState.query = ""
                    return nil
                }
                self.closePanel()
                return nil
            }
            if event.modifierFlags.contains(.command) {
                switch event.charactersIgnoringModifiers?.lowercased() {
                case "r":
                    self.refresh()
                    return nil
                case "q":
                    NSApp.terminate(nil)
                    return nil
                case "f":
                    self.popoverState.focusSearchRequest += 1
                    return nil
                default:
                    break
                }
            }
            if event.charactersIgnoringModifiers == "/" && !self.popoverState.isSearchFocused {
                self.popoverState.focusSearchRequest += 1
                return nil
            }
            switch event.keyCode {
            case 125:
                self.moveSelection(1)
                return nil
            case 126:
                self.moveSelection(-1)
                return nil
            case 36:
                self.activateSelection()
                return nil
            default:
                return event
            }
        }
    }

    private func removeClickMonitors() {
        if let monitor = globalClickMonitor {
            NSEvent.removeMonitor(monitor)
            globalClickMonitor = nil
        }
        if let monitor = localClickMonitor {
            NSEvent.removeMonitor(monitor)
            localClickMonitor = nil
        }
        if let monitor = localKeyMonitor {
            NSEvent.removeMonitor(monitor)
            localKeyMonitor = nil
        }
    }

    private func orderedItems() -> [BarItem] {
        AgentInbox.ordered(
            sessions: model.sessions,
            t3Sessions: model.t3Sessions,
            receiptSessions: model.receiptSessions,
            query: popoverState.query,
            overrides: model.overrides,
            now: model.lastPoll,
            includeSnoozed: popoverState.snoozedExpanded,
            includeSettled: popoverState.settledExpanded
        )
    }

    private func allItems() -> [BarItem] {
        model.sessions.map { BarItem.process($0) }
            + model.t3Sessions.map { BarItem.t3($0) }
            + model.receiptSessions.map { BarItem.receipt($0) }
    }

    // MARK: - Notifications

    private func setupNotifications() {
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        let jump = UNNotificationAction(identifier: "MUSTER_JUMP", title: "Jump", options: [.foreground])
        let snooze15 = UNNotificationAction(identifier: "MUSTER_SNOOZE_15", title: "Snooze 15m", options: [])
        let snooze60 = UNNotificationAction(identifier: "MUSTER_SNOOZE_60", title: "Snooze 1h", options: [])
        let category = UNNotificationCategory(
            identifier: "MUSTER_WAITING",
            actions: [jump, snooze15, snooze60],
            intentIdentifiers: [],
            options: []
        )
        center.setNotificationCategories([category])
        center.requestAuthorization(options: [.alert, .sound]) { [weak self] granted, _ in
            Task { @MainActor in
                self?.notificationsAuthorized = granted
            }
        }
    }

    private func notifyNewWaiting() {
        let waiting = AgentInbox.waiting(
            sessions: model.sessions,
            t3Sessions: model.t3Sessions,
            receiptSessions: model.receiptSessions,
            overrides: model.overrides,
            now: model.lastPoll
        )
        let currentIDs = Set(waiting.map(\.id))
        if !hasSeededWaiting {
            previousWaitingIDs = currentIDs
            hasSeededWaiting = true
            return
        }
        let newIDs = currentIDs.subtracting(previousWaitingIDs)
        previousWaitingIDs = currentIDs
        guard notificationsAuthorized else { return }
        for item in waiting where newIDs.contains(item.id) {
            let content = UNMutableNotificationContent()
            content.title = "\(item.title) needs you"
            content.body = item.subtitle
            content.sound = .default
            content.categoryIdentifier = "MUSTER_WAITING"
            content.userInfo = ["sessionID": item.id]
            let request = UNNotificationRequest(
                identifier: "waiting-\(item.id)-\(Int(Date().timeIntervalSince1970))",
                content: content,
                trigger: nil
            )
            UNUserNotificationCenter.current().add(request)
        }
    }

    private func handleNotification(action: String, sessionID: String?) {
        guard let sessionID else { return }
        switch action {
        case "MUSTER_JUMP":
            if let item = allItems().first(where: { $0.id == sessionID }) {
                focus(item.focusTarget)
            }
        case "MUSTER_SNOOZE_15":
            model.snooze(sessionID, minutes: 15)
        case "MUSTER_SNOOZE_60":
            model.snooze(sessionID, minutes: 60)
        default:
            break
        }
    }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        completionHandler([.banner, .sound])
    }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        let sessionID = response.notification.request.content.userInfo["sessionID"] as? String
        let action = response.actionIdentifier
        Task { @MainActor [weak self] in
            self?.handleNotification(action: action, sessionID: sessionID)
            completionHandler()
        }
    }

    private func moveSelection(_ delta: Int) {
        let items = orderedItems()
        guard !items.isEmpty else { return }
        let currentIndex = items.firstIndex { $0.id == popoverState.selectedID }
        let nextIndex: Int
        if let currentIndex {
            nextIndex = (currentIndex + delta + items.count) % items.count
        } else {
            nextIndex = delta > 0 ? 0 : items.count - 1
        }
        popoverState.selectedID = items[nextIndex].id
    }

    private func activateSelection() {
        let items = orderedItems()
        guard let selectedID = popoverState.selectedID,
              let item = items.first(where: { $0.id == selectedID }) else { return }
        focus(item.focusTarget)
    }

    private func focus(_ target: FocusTarget) {
        closePanel()
        switch target {
        case .process(let session):
            TerminalJumper.jump(to: session)
        case .t3(let session):
            T3Jumper.open(session)
        case .receipt(let session):
            ReceiptAction.open(session)
        }
    }

    // MARK: - CLI modes

    private func runDump() {
        var lastSessions: [AgentSession] = []
        for sample in 1...5 {
            let sessions = processWatcher.poll()
            lastSessions = sessions
            print("sample \(sample):")
            for session in sessions {
                print("  pid=\(session.pid) kind=\(session.kind.rawValue) state=\(session.state.rawValue) project=\(session.projectName) tty=\(session.tty ?? "-") terminal=\(session.terminalAppName ?? "-")")
            }
            if sample < 5 { Thread.sleep(forTimeInterval: 1.6) }
        }
        for session in lastSessions where session.state == .waiting {
            print("waiting: \(session.kind.rawValue) \(session.projectName)")
        }
        for row in t3Watcher.poll() {
            print("  t3 id=\(row.id) state=\(row.state.rawValue) provider=\(row.provider) title=\(row.title)")
        }
        for receipt in receiptWatcher.poll() {
            print("  receipt id=\(receipt.id) state=\(receipt.state.rawValue) title=\(receipt.title)")
        }
        exit(0)
    }

    private func collectSnapshotData() -> ([AgentSession], [T3Session], [ReceiptSession]) {
        if demoMode {
            return (DemoData.sessions(), DemoData.t3(), DemoData.receipts())
        }
        _ = processWatcher.poll()
        Thread.sleep(forTimeInterval: 1.7)
        return (processWatcher.poll(), t3Watcher.poll(), receiptWatcher.poll())
    }

    private func popoverImage(
        sessions: [AgentSession],
        t3Sessions: [T3Session],
        receiptSessions: [ReceiptSession]
    ) -> NSImage? {
        model.sessions = sessions
        model.t3Sessions = t3Sessions
        model.receiptSessions = receiptSessions
        model.lastPoll = Date()
        model.hasLoaded = true
        model.scanFailed = false
        model.t3Failed = false
        popoverState.selectedID = AgentInbox.ordered(
            sessions: sessions,
            t3Sessions: t3Sessions,
            receiptSessions: receiptSessions,
            query: ""
        ).first?.id
        let view = PopoverView(
            model: model,
            state: popoverState,
            useMaterial: false,
            snapshot: true,
            onFocus: { _ in },
            onRefresh: {},
            onClose: {},
            onQuit: {}
        )
        let renderer = ImageRenderer(content: view)
        renderer.scale = 2
        guard let cgImage = renderer.cgImage else { return nil }
        let rep = NSBitmapImageRep(cgImage: cgImage)
        let image = NSImage(size: NSSize(width: CGFloat(cgImage.width) / 2, height: CGFloat(cgImage.height) / 2))
        image.addRepresentation(rep)
        return image
    }

    private func statusItemImage(running: Int, waiting: Int) -> NSImage {
        let symbol = statusIcon(color: .white)
        let title = statusTitle(
            running: running,
            waiting: waiting,
            font: NSFont.systemFont(ofSize: 13, weight: .medium),
            runningColor: .white,
            waitingColor: .systemOrange
        )
        let symbolSize = symbol.size
        let textSize = title.size()
        let height: CGFloat = 24
        let width = ceil(symbolSize.width + (symbolSize.width > 0 ? 5 : 0) + textSize.width)
        let image = NSImage(size: NSSize(width: width, height: height))
        image.lockFocus()
        symbol.draw(in: NSRect(x: 0, y: (height - symbolSize.height) / 2, width: symbolSize.width, height: symbolSize.height))
        title.draw(at: NSPoint(x: symbolSize.width + (symbolSize.width > 0 ? 5 : 0), y: (height - textSize.height) / 2))
        image.unlockFocus()
        return image
    }

    private func runSnapshot(to path: String) {
        let (sessions, t3Rows, receiptRows) = collectSnapshotData()
        guard let image = popoverImage(sessions: sessions, t3Sessions: t3Rows, receiptSessions: receiptRows) else {
            FileHandle.standardError.write(Data("snapshot: renderer produced no image\n".utf8))
            exit(1)
        }
        writePNG(image, to: path)
    }

    private func runHeroSnapshot(to path: String) {
        let (sessions, t3Rows, receiptRows) = collectSnapshotData()
        guard let panel = popoverImage(sessions: sessions, t3Sessions: t3Rows, receiptSessions: receiptRows) else {
            FileHandle.standardError.write(Data("snapshot: renderer produced no image\n".utf8))
            exit(1)
        }
        let running = sessions.filter { $0.state == .running }.count
            + t3Rows.filter { $0.state == .running }.count
            + receiptRows.filter { $0.state == .running }.count
        let waiting = sessions.filter { $0.state == .waiting }.count
            + t3Rows.filter { $0.state == .waiting }.count
            + receiptRows.filter { $0.state == .waiting }.count
        let status = statusItemImage(running: running, waiting: waiting)

        let barHeight: CGFloat = 28
        let margin: CGFloat = 20
        let gap: CGFloat = 8
        let width = max(panel.size.width + margin * 2, 400)
        let height = barHeight + gap + panel.size.height + margin
        let canvas = NSImage(size: NSSize(width: width, height: height))
        canvas.lockFocus()
        NSColor(calibratedRed: 0.13, green: 0.14, blue: 0.16, alpha: 1).setFill()
        NSRect(x: 0, y: 0, width: width, height: height).fill()
        NSColor(calibratedRed: 0.075, green: 0.08, blue: 0.095, alpha: 1).setFill()
        NSRect(x: 0, y: height - barHeight, width: width, height: barHeight).fill()
        let statusRect = NSRect(
            x: width - margin - status.size.width,
            y: height - barHeight + (barHeight - status.size.height) / 2,
            width: status.size.width,
            height: status.size.height
        )
        status.draw(in: statusRect)
        let shadow = NSShadow()
        shadow.shadowBlurRadius = 18
        shadow.shadowOffset = NSSize(width: 0, height: -4)
        shadow.shadowColor = NSColor.black.withAlphaComponent(0.45)
        NSGraphicsContext.saveGraphicsState()
        shadow.set()
        panel.draw(in: NSRect(x: (width - panel.size.width) / 2, y: margin, width: panel.size.width, height: panel.size.height))
        NSGraphicsContext.restoreGraphicsState()
        canvas.unlockFocus()
        writePNG(canvas, to: path)
    }

    private func runStatusSnapshot(to path: String) {
        let (sessions, t3Rows, receiptRows) = collectSnapshotData()
        let running = sessions.filter { $0.state == .running }.count
            + t3Rows.filter { $0.state == .running }.count
            + receiptRows.filter { $0.state == .running }.count
        let waiting = sessions.filter { $0.state == .waiting }.count
            + t3Rows.filter { $0.state == .waiting }.count
            + receiptRows.filter { $0.state == .waiting }.count
        writePNG(statusItemImage(running: running, waiting: waiting), to: path)
    }

    private func writePNG(_ image: NSImage, to path: String) {
        guard let tiff = image.tiffRepresentation,
              let rep = NSBitmapImageRep(data: tiff),
              let data = rep.representation(using: .png, properties: [:]) else {
            FileHandle.standardError.write(Data("snapshot: png encode failed\n".utf8))
            exit(1)
        }
        do {
            try data.write(to: URL(fileURLWithPath: path))
            print("wrote \(path)")
        } catch {
            FileHandle.standardError.write(Data("snapshot: \(error)\n".utf8))
            exit(1)
        }
        exit(0)
    }
}
