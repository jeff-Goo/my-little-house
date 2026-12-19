// Notebook J.app — native macOS shell for the Notebook J studio.
//
// 1. Finds the repo and `node` (env → Info.plist stamped at build time → common install paths
//    → login shell), so launching from Finder / Launchpad works without a terminal PATH.
// 2. Spawns `node <repo>/tools/studio-server.mjs --repo <repo>` and waits for
//    `STUDIO_READY <url>` on stdout.
// 3. Shows the studio UI in a WKWebView (Web Audio may autoplay → startup chime on boot),
//    with native file pickers, alert/confirm/prompt sheets, standard menus, and an
//    "unsaved changes?" check before closing or quitting.
// 4. Stops the server cleanly (SIGTERM, then SIGKILL after 2 s) when the app quits.
//
// Zero dependencies: AppKit + WebKit only. No user paths are hardcoded here.

import AppKit
import Foundation
import WebKit

// MARK: - Entry point

@main
@MainActor
struct NotebookStudioMain {
    static func main() {
        let app = NSApplication.shared
        let delegate = AppDelegate()
        app.delegate = delegate
        app.setActivationPolicy(.regular)
        withExtendedLifetime(delegate) {
            app.run()
        }
    }
}

// MARK: - Discovery helpers (nonisolated, safe to run off the main thread)

private let serverScript = "tools/studio-server.mjs"

private func expand(_ path: String) -> String {
    ((path as NSString).expandingTildeInPath as NSString).standardizingPath
}

private func isRepo(_ path: String) -> Bool {
    FileManager.default.fileExists(atPath: (path as NSString).appendingPathComponent(serverScript))
}

/// NBJ_REPO env → Info.plist NBJRepoPath (stamped by build-app.sh) → walk up from the bundle
/// (dev builds live in <repo>/desktop/notebook-studio/.build/).
private func findRepo() -> String? {
    var candidates: [String] = []
    if let env = ProcessInfo.processInfo.environment["NBJ_REPO"], !env.isEmpty { candidates.append(env) }
    if let stamped = Bundle.main.object(forInfoDictionaryKey: "NBJRepoPath") as? String, !stamped.isEmpty {
        candidates.append(stamped)
    }
    var url = Bundle.main.bundleURL
    for _ in 0..<6 {
        url.deleteLastPathComponent()
        candidates.append(url.path)
    }
    for candidate in candidates {
        let path = expand(candidate)
        if isRepo(path) { return path }
    }
    return nil
}

/// NBJ_NODE env → Info.plist NBJNodePath → PATH → Homebrew / nvm / Volta / asdf / conda → login shell.
private func findNode() -> String? {
    let fm = FileManager.default
    let env = ProcessInfo.processInfo.environment
    let home = NSHomeDirectory()
    var candidates: [String] = []

    if let explicit = env["NBJ_NODE"], !explicit.isEmpty { candidates.append(explicit) }
    if let stamped = Bundle.main.object(forInfoDictionaryKey: "NBJNodePath") as? String, !stamped.isEmpty {
        candidates.append(stamped)
    }
    for dir in (env["PATH"] ?? "").split(separator: ":") where !dir.isEmpty {
        candidates.append("\(dir)/node")
    }
    candidates += ["/opt/homebrew/bin/node", "/usr/local/bin/node"]
    candidates += [
        "\(home)/.volta/bin/node",
        "\(home)/.asdf/shims/node",
        "\(home)/.local/share/fnm/aliases/default/bin/node",
        "\(home)/.nodenv/shims/node",
    ]
    let nvmDir = "\(home)/.nvm/versions/node"
    if let versions = try? fm.contentsOfDirectory(atPath: nvmDir) {
        let newestFirst = versions.sorted { $0.compare($1, options: .numeric) == .orderedDescending }
        candidates += newestFirst.map { "\(nvmDir)/\($0)/bin/node" }
    }
    for conda in ["miniconda3", "anaconda3", "miniforge3", "mambaforge", "opt/miniconda3", "opt/anaconda3"] {
        candidates.append("\(home)/\(conda)/bin/node")
    }
    candidates += ["/opt/homebrew/Caskroom/miniconda/base/bin/node", "/opt/homebrew/Caskroom/miniforge/base/bin/node"]

    for candidate in candidates {
        let path = expand(candidate)
        if fm.isExecutableFile(atPath: path) { return path }
    }
    return loginShellNode()
}

/// Last resort: ask an interactive login zsh (which loads .zprofile / .zshrc, e.g. nvm).
/// Output goes to a temp file, never a pipe, so shell background helpers can't hang us.
private func loginShellNode() -> String? {
    let fm = FileManager.default
    let out = fm.temporaryDirectory.appendingPathComponent("nbj-node-\(UUID().uuidString).txt")
    defer { try? fm.removeItem(at: out) }
    let shell = Process()
    shell.executableURL = URL(fileURLWithPath: "/bin/zsh")
    shell.arguments = ["-ilc", "command -v node > \"$NBJ_OUT\" 2>/dev/null"]
    var env = ProcessInfo.processInfo.environment
    env["NBJ_OUT"] = out.path
    shell.environment = env
    shell.standardInput = FileHandle.nullDevice
    shell.standardOutput = FileHandle.nullDevice
    shell.standardError = FileHandle.nullDevice
    do { try shell.run() } catch { return nil }
    let deadline = Date().addingTimeInterval(5)
    while shell.isRunning && Date() < deadline { usleep(50_000) }
    if shell.isRunning { shell.terminate() }
    guard let text = try? String(contentsOf: out, encoding: .utf8) else { return nil }
    let path = text.trimmingCharacters(in: .whitespacesAndNewlines)
    return path.hasPrefix("/") && fm.isExecutableFile(atPath: path) ? path : nil
}

private func htmlEscape(_ s: String) -> String {
    s.replacingOccurrences(of: "&", with: "&amp;")
        .replacingOccurrences(of: "<", with: "&lt;")
        .replacingOccurrences(of: ">", with: "&gt;")
        .replacingOccurrences(of: "\"", with: "&quot;")
}

/// Splits a byte stream into lines. Called from a pipe's background thread.
private final class LineReader: @unchecked Sendable {
    private var buffer = Data()
    private let lock = NSLock()
    private let onLine: @Sendable (String) -> Void

    init(_ onLine: @escaping @Sendable (String) -> Void) {
        self.onLine = onLine
    }

    func feed(_ data: Data) {
        lock.lock()
        buffer.append(data)
        var lines: [String] = []
        while let newline = buffer.firstIndex(of: 0x0A) {
            lines.append(String(decoding: buffer[buffer.startIndex..<newline], as: UTF8.self))
            buffer.removeSubrange(buffer.startIndex...newline)
        }
        lock.unlock()
        for line in lines {
            let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmed.isEmpty { onLine(trimmed) }
        }
    }
}

// MARK: - App delegate

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKUIDelegate, WKNavigationDelegate {
    private var window: NSWindow?
    private var webView: WKWebView?
    private var server: Process?
    private var serverURL: URL?
    private var repoPath: String?
    private var nodePath: String?
    private var logTail: [String] = []
    private var generation = 0
    private var readyTimeout: Task<Void, Never>?
    private var exitConfirmed = false

    // MARK: Lifecycle

    func applicationDidFinishLaunching(_ notification: Notification) {
        buildMenu()
        buildWindow()
        showBooting()
        startServer()
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        true
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        if exitConfirmed || serverURL == nil { return .terminateNow }
        Task {
            let ok = await self.confirmLeave()
            if ok { self.exitConfirmed = true }
            NSApp.reply(toApplicationShouldTerminate: ok)
        }
        return .terminateLater
    }

    func applicationWillTerminate(_ notification: Notification) {
        stopServer()
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        if exitConfirmed { return true }
        Task {
            if await self.confirmLeave() {
                self.exitConfirmed = true
                NSApp.terminate(nil)
            }
        }
        return false
    }

    // MARK: Window

    private func buildWindow() {
        let config = WKWebViewConfiguration()
        config.mediaTypesRequiringUserActionForPlayback = []   // startup chime may play right away
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        config.applicationNameForUserAgent = "NotebookJStudio/1.0"

        let web = WKWebView(frame: .zero, configuration: config)
        web.uiDelegate = self
        web.navigationDelegate = self
        web.allowsBackForwardNavigationGestures = false
        web.allowsMagnification = true
        web.underPageBackgroundColor = .black
        if #available(macOS 13.3, *) { web.isInspectable = true }
        webView = web

        let win = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 1280, height: 840),
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        win.title = "Notebook J"
        win.minSize = NSSize(width: 960, height: 640)
        win.backgroundColor = .black
        win.isReleasedWhenClosed = false
        win.collectionBehavior.insert(.fullScreenPrimary)
        win.contentView = web
        win.delegate = self
        win.center()
        win.setFrameAutosaveName("NotebookJ.MainWindow")
        win.makeKeyAndOrderFront(nil)
        window = win
    }

    private func showBooting() {
        let html = """
        <!doctype html><meta charset="utf-8"><style>
        html,body{margin:0;height:100%;background:#000}
        body{display:grid;place-items:center;border-radius:9px 9px 0 0;
          background:repeating-conic-gradient(#9c9583 0 25%,#e7e0cb 0 50%) 0 0/2px 2px;
          font:700 13px Geneva,"PingFang SC",sans-serif;color:#141210}
        .box{background:#fbf8ee;border:1px solid #141210;padding:3px;box-shadow:3px 3px 0 #141210}
        .in{border:2px solid #141210;padding:16px 26px}
        </style><div class="box"><div class="in">正在启动 Notebook J…</div></div>
        """
        webView?.loadHTMLString(html, baseURL: nil)
    }

    private func showProblem(_ title: String, detail: String, command: String? = nil) {
        let log = logTail.suffix(30).joined(separator: "\n")
        var parts = "<h1>\(htmlEscape(title))</h1><p>\(htmlEscape(detail))</p>"
        if let command {
            parts += "<p>在终端里可以这样试：</p><pre class=\"cmd\">$ \(htmlEscape(command))</pre>"
        }
        if !log.isEmpty {
            parts += "<p>后台最后的输出：</p><pre>\(htmlEscape(log))</pre>"
        }
        parts += "<p class=\"hint\">修好后按 ⌘R 重试。</p>"
        let html = """
        <!doctype html><meta charset="utf-8"><style>
        html,body{margin:0;min-height:100%;background:#000}
        body{display:grid;place-items:center;padding:30px;box-sizing:border-box;
          background:repeating-conic-gradient(#9c9583 0 25%,#e7e0cb 0 50%) 0 0/2px 2px;
          font:13px/1.5 Geneva,"PingFang SC",sans-serif;color:#141210}
        .box{background:#fbf8ee;border:1px solid #141210;padding:3px;box-shadow:3px 3px 0 #141210;max-width:720px}
        .in{border:2px solid #141210;padding:16px 20px}
        h1{font-size:16px;margin:0 0 8px} p{margin:8px 0}
        pre{background:#12110f;color:#e9f2d8;padding:10px;font:12px/1.5 Monaco,monospace;white-space:pre-wrap;max-height:300px;overflow:auto;user-select:text}
        pre.cmd{background:#f2eddd;color:#141210;border:1px solid #141210}
        .hint{font-weight:700}
        </style><div class="box"><div class="in">\(parts)</div></div>
        """
        webView?.loadHTMLString(html, baseURL: nil)
    }

    // MARK: Server process

    private func startServer() {
        generation += 1
        let gen = generation
        serverURL = nil
        logTail.removeAll()
        Task {
            let found = await Task.detached { () -> (String?, String?) in
                (findRepo(), findNode())
            }.value
            guard gen == self.generation else { return }
            self.launch(repo: self.repoPath ?? found.0, node: self.nodePath ?? found.1, generation: gen)
        }
    }

    private func launch(repo: String?, node: String?, generation gen: Int) {
        guard let repo else {
            showProblem(
                "找不到 Notebook J 仓库",
                detail: "没找到 tools/studio-server.mjs。请在仓库里重新运行 desktop/notebook-studio/build-app.sh，或者用 NBJ_REPO 指定仓库位置。",
                command: "open --env NBJ_REPO=/path/to/your/repo -a \"Notebook J\""
            )
            return
        }
        guard let node else {
            showProblem(
                "找不到 node",
                detail: "Notebook J 的后台需要 Node.js 22 或更新的版本。装好后重新运行 build-app.sh（会把 node 的位置记进 App）。",
                command: "brew install node"
            )
            return
        }
        repoPath = repo
        nodePath = node

        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: node)
        proc.arguments = [(repo as NSString).appendingPathComponent(serverScript), "--repo", repo]
        proc.currentDirectoryURL = URL(fileURLWithPath: repo)
        var env = ProcessInfo.processInfo.environment
        let nodeDir = (node as NSString).deletingLastPathComponent
        let searchPath = [nodeDir, env["PATH"] ?? "", "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"]
        env["PATH"] = searchPath.filter { !$0.isEmpty }.joined(separator: ":")
        env["NBJ_STUDIO_APP"] = "1"
        proc.environment = env
        proc.standardInput = FileHandle.nullDevice

        let out = Pipe()
        let err = Pipe()
        proc.standardOutput = out
        proc.standardError = err
        let outReader = LineReader { line in
            Task { @MainActor in self.handleStdout(line, generation: gen) }
        }
        let errReader = LineReader { line in
            Task { @MainActor in self.appendLog(line, generation: gen) }
        }
        out.fileHandleForReading.readabilityHandler = { handle in
            let data = handle.availableData
            if data.isEmpty { handle.readabilityHandler = nil } else { outReader.feed(data) }
        }
        err.fileHandleForReading.readabilityHandler = { handle in
            let data = handle.availableData
            if data.isEmpty { handle.readabilityHandler = nil } else { errReader.feed(data) }
        }
        proc.terminationHandler = { finished in
            let status = finished.terminationStatus
            Task { @MainActor in self.serverExited(status: status, generation: gen) }
        }

        do {
            try proc.run()
        } catch {
            showProblem("后台没能启动", detail: error.localizedDescription, command: "node tools/studio-server.mjs --repo .")
            return
        }
        server = proc

        readyTimeout?.cancel()
        readyTimeout = Task {
            try? await Task.sleep(nanoseconds: 30_000_000_000)
            guard !Task.isCancelled, gen == self.generation, self.serverURL == nil else { return }
            self.showProblem(
                "后台 30 秒还没准备好",
                detail: "studio-server 一直没有打印 STUDIO_READY。",
                command: "node tools/studio-server.mjs --repo ."
            )
        }
    }

    private func appendLog(_ line: String, generation gen: Int) {
        guard gen == generation else { return }
        logTail.append(line)
        if logTail.count > 60 { logTail.removeFirst(logTail.count - 60) }
        FileHandle.standardError.write(Data("[studio] \(line)\n".utf8))
    }

    private func handleStdout(_ line: String, generation gen: Int) {
        guard gen == generation else { return }
        appendLog(line, generation: gen)
        guard serverURL == nil, line.hasPrefix("STUDIO_READY ") else { return }
        let raw = String(line.dropFirst("STUDIO_READY ".count)).trimmingCharacters(in: .whitespaces)
        guard let url = URL(string: raw), url.scheme == "http" else { return }
        serverURL = url
        readyTimeout?.cancel()
        webView?.load(URLRequest(url: url))
    }

    private func serverExited(status: Int32, generation gen: Int) {
        guard gen == generation else { return }
        server = nil
        let wasReady = serverURL != nil
        serverURL = nil
        readyTimeout?.cancel()
        showProblem(
            wasReady ? "后台意外退出了（代码 \(status)）" : "后台没启动成功（代码 \(status)）",
            detail: wasReady ? "刚才没存储的修改可能丢了。按 ⌘R 重启后台。" : "看看下面的输出找原因。",
            command: "node tools/studio-server.mjs --repo ."
        )
    }

    private func stopServer() {
        generation += 1          // ignore anything the old process still prints
        readyTimeout?.cancel()
        guard let proc = server else { return }
        server = nil
        serverURL = nil
        (proc.standardOutput as? Pipe)?.fileHandleForReading.readabilityHandler = nil
        (proc.standardError as? Pipe)?.fileHandleForReading.readabilityHandler = nil
        guard proc.isRunning else { return }
        proc.terminate()   // SIGTERM → studio-server exits cleanly
        let deadline = Date().addingTimeInterval(2)
        while proc.isRunning && Date() < deadline { usleep(50_000) }
        if proc.isRunning { kill(proc.processIdentifier, SIGKILL) }
    }

    // MARK: Unsaved changes

    /// true = OK to leave (nothing unsaved, saved successfully, or user chose "不存储").
    private func confirmLeave() async -> Bool {
        guard serverURL != nil, let web = webView else { return true }
        let dirty = await jsBool(web, #"return !!(window.NotebookJ && window.NotebookJ.hasUnsavedChanges && window.NotebookJ.hasUnsavedChanges() === true);"#)
        guard dirty else { return true }

        let alert = NSAlert()
        alert.alertStyle = .warning
        alert.messageText = "还有没存储的修改"
        alert.informativeText = "笔记或网站配置改了还没存储。要先存储吗？"
        alert.addButton(withTitle: "存储")
        alert.addButton(withTitle: "取消")
        alert.addButton(withTitle: "不存储")
        switch await runSheet(alert) {
        case .alertFirstButtonReturn:
            let stillDirty = await jsBool(web, #"""
                if (window.NotebookJ && window.NotebookJ.save) { await window.NotebookJ.save(); }
                return !!(window.NotebookJ && window.NotebookJ.hasUnsavedChanges && window.NotebookJ.hasUnsavedChanges() === true);
                """#)
            if stillDirty {
                let again = NSAlert()
                again.messageText = "还有没存完的修改"
                again.informativeText = "请在窗口里把剩下的修改存储好（⌘S），再关闭。"
                again.addButton(withTitle: "好")
                _ = await runSheet(again)
                return false
            }
            return true
        case .alertThirdButtonReturn:
            return true
        default:
            return false
        }
    }

    private func jsBool(_ web: WKWebView, _ body: String) async -> Bool {
        do {
            let result = try await web.callAsyncJavaScript(body, arguments: [:], in: nil, contentWorld: .page)
            return (result as? Bool) ?? false
        } catch {
            return false
        }
    }

    private func runSheet(_ alert: NSAlert) async -> NSApplication.ModalResponse {
        guard let win = window, win.isVisible else { return alert.runModal() }
        return await withCheckedContinuation { cont in
            alert.beginSheetModal(for: win) { response in
                cont.resume(returning: response)
            }
        }
    }

    // MARK: WKUIDelegate — native panels

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo) async {
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "好")
        _ = await runSheet(alert)
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo) async -> Bool {
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "好")
        alert.addButton(withTitle: "取消")
        return await runSheet(alert) == .alertFirstButtonReturn
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String,
                 defaultText: String?, initiatedByFrame frame: WKFrameInfo) async -> String? {
        let alert = NSAlert()
        alert.messageText = prompt
        alert.addButton(withTitle: "好")
        alert.addButton(withTitle: "取消")
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 320, height: 24))
        field.stringValue = defaultText ?? ""
        alert.accessoryView = field
        alert.window.initialFirstResponder = field
        return await runSheet(alert) == .alertFirstButtonReturn ? field.stringValue : nil
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo) async -> [URL]? {
        let panel = NSOpenPanel()
        panel.canChooseFiles = true
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.prompt = "选择"
        panel.message = "选一个照片或 PDF 放进 Notebook J"
        guard let win = window, win.isVisible else {
            return panel.runModal() == .OK ? panel.urls : nil
        }
        let response = await withCheckedContinuation { cont in
            panel.beginSheetModal(for: win) { result in
                cont.resume(returning: result)
            }
        }
        return response == .OK ? panel.urls : nil
    }

    /// target="_blank" / window.open → default browser, never a new in-app window.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = navigationAction.request.url, ["http", "https", "mailto"].contains(url.scheme?.lowercased() ?? "") {
            NSWorkspace.shared.open(url)
        }
        return nil
    }

    // MARK: WKNavigationDelegate

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        if serverURL != nil { webView.reload() }
    }

    // MARK: Menu actions

    @objc private func reloadPage(_ sender: Any?) {
        if server == nil {
            showBooting()
            startServer()
            return
        }
        guard serverURL != nil else { return }   // still starting up
        Task {
            if await self.confirmLeave() { self.webView?.reload() }
        }
    }

    @objc private func restartServer(_ sender: Any?) {
        Task {
            guard await self.confirmLeave() else { return }
            self.stopServer()
            self.showBooting()
            self.startServer()
        }
    }

    @objc private func zoomIn(_ sender: Any?) {
        guard let web = webView else { return }
        web.pageZoom = min(2.0, web.pageZoom + 0.1)
    }

    @objc private func zoomOut(_ sender: Any?) {
        guard let web = webView else { return }
        web.pageZoom = max(0.6, web.pageZoom - 0.1)
    }

    @objc private func zoomReset(_ sender: Any?) {
        webView?.pageZoom = 1.0
    }

    @objc private func revealRepo(_ sender: Any?) {
        guard let repo = repoPath else { NSSound.beep(); return }
        NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: repo)])
    }

    // MARK: Menu bar

    private func item(_ title: String, _ action: String, _ key: String = "",
                      _ mods: NSEvent.ModifierFlags = .command, own: Bool = false) -> NSMenuItem {
        let it = NSMenuItem(title: title, action: NSSelectorFromString(action), keyEquivalent: key)
        it.keyEquivalentModifierMask = mods
        if own { it.target = self }
        return it
    }

    private func submenu(_ title: String, _ items: [NSMenuItem]) -> NSMenuItem {
        let top = NSMenuItem(title: title, action: nil, keyEquivalent: "")
        let menu = NSMenu(title: title)
        items.forEach { menu.addItem($0) }
        top.submenu = menu
        return top
    }

    /// Note: ⌘S ⌘N ⌘K ⌘B ⌘I ⌘M ⌘E ⌘1–7 ⌘\ belong to the web UI, so no native menu claims them.
    private func buildMenu() {
        let main = NSMenu()

        main.addItem(submenu("Notebook J", [
            item("关于 Notebook J", "orderFrontStandardAboutPanel:", "", []),
            .separator(),
            item("隐藏 Notebook J", "hide:", "h"),
            item("隐藏其他", "hideOtherApplications:", "h", [.command, .option]),
            item("全部显示", "unhideAllApplications:", "", []),
            .separator(),
            item("退出 Notebook J", "terminate:", "q"),
        ]))

        main.addItem(submenu("编辑", [
            item("撤销", "undo:", "z"),
            item("重做", "redo:", "z", [.command, .shift]),
            .separator(),
            item("剪切", "cut:", "x"),
            item("拷贝", "copy:", "c"),
            item("粘贴", "paste:", "v"),
            item("粘贴并匹配样式", "pasteAsPlainText:", "v", [.command, .option, .shift]),
            item("全选", "selectAll:", "a"),
            .separator(),
            item("表情与符号", "orderFrontCharacterPalette:", " ", [.command, .control]),
        ]))

        main.addItem(submenu("显示", [
            item("重新载入", "reloadPage:", "r", own: true),
            item("重启后台", "restartServer:", "r", [.command, .option], own: true),
            .separator(),
            item("实际大小", "zoomReset:", "0", own: true),
            item("放大", "zoomIn:", "=", own: true),
            item("缩小", "zoomOut:", "-", own: true),
            .separator(),
            item("进入全屏幕", "toggleFullScreen:", "f", [.command, .control]),
        ]))

        let windowMenu = submenu("窗口", [
            item("关闭窗口", "performClose:", "w"),
            item("最小化", "performMiniaturize:", "", []),   // no ⌘M: the editor uses it for math
            item("缩放", "performZoom:", "", []),
            .separator(),
            item("前置全部窗口", "arrangeInFront:", "", []),
        ])
        main.addItem(windowMenu)

        main.addItem(submenu("帮助", [
            item("在 Finder 中显示仓库", "revealRepo:", "", [], own: true),
        ]))

        NSApp.mainMenu = main
        NSApp.windowsMenu = windowMenu.submenu
    }
}
