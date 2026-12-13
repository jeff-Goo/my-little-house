import AppKit
import Foundation
import ImageIO
import Network
import UniformTypeIdentifiers
import WebKit

private let loopback = "127.0.0.1"

/// Serves only the bundled web tree. It runs on its own serial queue.
private final class ArcadeServer {
    private let listener: NWListener
    private let root: URL
    private let queue = DispatchQueue(label: "house.static-server")
    private static let mime: [String: String] = [
        "html": "text/html; charset=utf-8", "js": "text/javascript; charset=utf-8",
        "css": "text/css; charset=utf-8", "json": "application/json",
        "svg": "image/svg+xml", "png": "image/png", "jpg": "image/jpeg",
        "jpeg": "image/jpeg", "webp": "image/webp", "gif": "image/gif",
        "ico": "image/x-icon", "pdf": "application/pdf", "woff2": "font/woff2", "mp3": "audio/mpeg",
        "ogg": "audio/ogg", "wav": "audio/wav", "mp4": "video/mp4", "webm": "video/webm"
    ]

    init(root: URL, port: NWEndpoint.Port = .any) throws {
        self.root = root.standardizedFileURL.resolvingSymlinksInPath()
        let params = NWParameters.tcp
        params.requiredInterfaceType = .loopback
        params.requiredLocalEndpoint = .hostPort(host: .ipv4(IPv4Address(loopback)!), port: port)
        listener = try NWListener(using: params)
    }

    func start(onReady: @escaping (Result<UInt16, Error>) -> Void) {
        listener.stateUpdateHandler = { [weak self] state in
            switch state {
            case .ready:
                if let port = self?.listener.port { onReady(.success(port.rawValue)) }
            case .failed(let error): onReady(.failure(error))
            default: break
            }
        }
        listener.newConnectionHandler = { [weak self] connection in
            guard let self else { connection.cancel(); return }
            connection.start(queue: self.queue)
            self.queue.asyncAfter(deadline: .now() + 10) { [weak connection] in connection?.cancel() }
            self.receive(connection, Data())
        }
        listener.start(queue: queue)
    }

    func stop() { listener.cancel() }

    private func receive(_ connection: NWConnection, _ prefix: Data) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 8192) { [weak self] chunk, _, done, error in
            guard let self, error == nil else { connection.cancel(); return }
            var buffer = prefix
            if let chunk { buffer.append(chunk) }
            if buffer.count > 16_384 {
                self.reply(connection, "431 Request Header Fields Too Large")
            } else if let end = buffer.range(of: Data("\r\n\r\n".utf8)) {
                let header = String(decoding: buffer[..<end.lowerBound], as: UTF8.self)
                self.handle(connection, header)
            } else if done {
                connection.cancel()
            } else {
                self.receive(connection, buffer)
            }
        }
    }

    private func handle(_ connection: NWConnection, _ header: String) {
        let lines = header.components(separatedBy: "\r\n")
        let request = lines[0].split(separator: " ")
        guard request.count == 3, request[2] == "HTTP/1.1" || request[2] == "HTTP/1.0" else {
            reply(connection, "400 Bad Request"); return
        }
        let hosts = lines.dropFirst().compactMap { line -> String? in
            let field = line.split(separator: ":", maxSplits: 1)
            guard field.count == 2, field[0].lowercased() == "host" else { return nil }
            return field[1].trimmingCharacters(in: .whitespaces)
        }
        guard let port = listener.port, hosts == ["\(loopback):\(port.rawValue)"] else {
            reply(connection, "403 Forbidden"); return
        }
        guard request[0] == "GET" || request[0] == "HEAD" else {
            reply(connection, "405 Method Not Allowed", fields: "Allow: GET, HEAD\r\n"); return
        }
        let target = request[1].split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false)[0]
        guard let path = target.removingPercentEncoding, path.hasPrefix("/arcade/"),
              !path.contains("\\"), !path.unicodeScalars.contains(where: CharacterSet.controlCharacters.contains) else {
            reply(connection, "404 Not Found"); return
        }
        let relative = String(path.dropFirst("/arcade/".count))
        let components = relative.split(separator: "/", omittingEmptySubsequences: false)
        guard relative.isEmpty || components.allSatisfy({ !$0.isEmpty && !$0.hasPrefix(".") }) else {
            reply(connection, "404 Not Found"); return
        }
        let file = root.appendingPathComponent(relative.isEmpty ? "index.html" : relative)
            .standardizedFileURL.resolvingSymlinksInPath()
        guard file.path.hasPrefix(root.path + "/"),
              let type = Self.mime[file.pathExtension.lowercased()],
              let values = try? file.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey]),
              values.isRegularFile == true, let size = values.fileSize else {
            reply(connection, "404 Not Found"); return
        }
        let headOnly = request[0] == "HEAD"
        let body = headOnly ? Data() : (try? Data(contentsOf: file, options: .mappedIfSafe))
        guard let body else { reply(connection, "404 Not Found"); return }
        reply(connection, "200 OK", type: type, length: headOnly ? size : body.count, body: body)
    }

    private func reply(_ connection: NWConnection, _ status: String,
                       type: String = "text/plain", length: Int = 0, body: Data = Data(), fields: String = "") {
        let header = "HTTP/1.1 \(status)\r\nContent-Type: \(type)\r\nContent-Length: \(length)\r\n" +
            "Connection: close\r\nX-Content-Type-Options: nosniff\r\n" +
            "Cross-Origin-Resource-Policy: same-origin\r\nContent-Security-Policy: frame-ancestors 'self'\r\n" +
            fields + "\r\n"
        var payload = Data(header.utf8)
        if !body.isEmpty { payload.append(body) }
        connection.send(content: payload, contentContext: .finalMessage, isComplete: true,
                        completion: .contentProcessed { [weak self, connection] error in
            if error != nil { connection.cancel(); return }
            self?.queue.asyncAfter(deadline: .now() + 1.0) { connection.cancel() }
        })
    }
}

/// Web content has no bridge. The script handler is installed exclusively on
/// the local house view, and accepts only main-frame messages from its origin.
@MainActor
private final class Desktop: NSObject, NSApplicationDelegate, WKScriptMessageHandler,
                             WKNavigationDelegate, WKUIDelegate {
    private let root: URL
    private var server: ArcadeServer?
    private var origin: URL?
    private var window: NSWindow?
    private var house: WKWebView?
    private var screen: WKWebView?
    private let browserData = WKWebsiteDataStore.default()
    private var observations: [NSKeyValueObservation] = []
    private var keyMonitor: Any?
    private var browserError: String?
    private var commandURL: URL?
    private var parked = false
    private var liveLoopID: UInt64 = 0
    private var snapshotInFlight = false
    private let portKey = "house-desktop-loopback-port"

    init(root: URL) { self.root = root }

    func applicationDidFinishLaunching(_ notification: Notification) {
        let saved = UInt16(exactly: UserDefaults.standard.integer(forKey: portKey))
            .flatMap { NWEndpoint.Port(rawValue: $0) }
        startServer(port: saved ?? .any)
    }

    private func startServer(port: NWEndpoint.Port) {
        do {
            let server = try ArcadeServer(root: root, port: port)
            self.server = server
            server.start { [weak self, weak server] result in
                DispatchQueue.main.async {
                    guard let self, let server, self.server === server else { return }
                    switch result {
                    case .success(let selected):
                        UserDefaults.standard.set(Int(selected), forKey: self.portKey)
                        self.showHouse(port: selected)
                    case .failure(let error):
                        server.stop()
                        if port != .any { self.startServer(port: .any) }
                        else { self.fail(error.localizedDescription) }
                    }
                }
            }
        } catch {
            if port != .any { startServer(port: .any) }
            else { fail(error.localizedDescription) }
        }
    }

    private func fail(_ message: String) {
        let alert = NSAlert()
        alert.messageText = "无法启动我的小屋"
        alert.informativeText = message
        alert.runModal()
        NSApp.terminate(nil)
    }

    private func showHouse(port: UInt16) {
        guard house == nil else { return }
        let url = URL(string: "http://\(loopback):\(port)/arcade/")!
        origin = url
        let config = WKWebViewConfiguration()
        if #available(macOS 12.3, *) { config.preferences.isElementFullscreenEnabled = true }
        let bridge = """
        Object.defineProperty(window, 'houseDesktop', {
          value: Object.freeze({native: true, postMessage(value) {
            window.webkit.messageHandlers.houseBrowser.postMessage(value);
          }}), enumerable: true
        });
        """
        config.userContentController.addUserScript(WKUserScript(
            source: bridge, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        config.userContentController.add(self, name: "houseBrowser")
        let base = WKWebView(frame: .zero, configuration: config)
        base.navigationDelegate = self
        base.uiDelegate = self
        // CSS pixels are Cocoa points at this zoom, regardless of Retina scale.
        base.pageZoom = 1
        let frame = NSRect(x: 0, y: 0, width: 1360, height: 880)
        let content = NSView(frame: frame)
        base.frame = content.bounds
        base.autoresizingMask = [.width, .height]
        content.addSubview(base)
        let window = NSWindow(contentRect: frame, styleMask: [.titled, .closable, .miniaturizable, .resizable],
                              backing: .buffered, defer: false)
        window.title = "我的小屋 · 七扇门"
        window.contentMinSize = NSSize(width: 720, height: 540)
        window.contentView = content
        window.center()
        self.window = window
        house = base
        keyMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            guard let self, event.keyCode == 53, event.window === self.window, self.screen != nil, !self.parked else { return event }
            // Esc from the child content cannot bubble into the house DOM.
            self.house?.evaluateJavaScript("window.houseWebRoom?.handleEscape ? window.houseWebRoom.handleEscape() : window.houseWebRoom?.close()")
            return nil
        }
        base.load(URLRequest(url: url))
        window.makeKeyAndOrderFront(nil)
        NSApp.activate()
    }

    private func makeScreen() -> WKWebView? {
        guard let content = window?.contentView else { return nil }
        let config = WKWebViewConfiguration()
        config.websiteDataStore = browserData
        config.mediaTypesRequiringUserActionForPlayback = []
        let web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.customUserAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15"
        web.isHidden = true
        content.addSubview(web)
        screen = web
        let sync: (WKWebView) -> Void = { [weak self] view in
            DispatchQueue.main.async { self?.sendState(view) }
        }
        observations = [
            web.observe(\.url, options: .new) { view, _ in sync(view) },
            web.observe(\.title, options: .new) { view, _ in sync(view) },
            web.observe(\.isLoading, options: .new) { view, _ in sync(view) },
            web.observe(\.canGoBack, options: .new) { view, _ in sync(view) },
            web.observe(\.canGoForward, options: .new) { view, _ in sync(view) },
        ]
        return web
    }

    private func closeScreen() {
        parked = false
        liveLoopID &+= 1
        snapshotInFlight = false
        guard let screen else { return }
        self.screen = nil
        observations.removeAll()
        if #available(macOS 12.0, *) { screen.pauseAllMediaPlayback(completionHandler: nil) }
        screen.stopLoading()
        screen.removeFromSuperview()
        browserError = nil
        commandURL = nil
        window?.makeFirstResponder(house)
    }

    private func encodeSnapshotJPEG(_ image: NSImage, quality: CGFloat) -> String? {
        guard let cg = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else { return nil }
        let out = NSMutableData()
        guard let dest = CGImageDestinationCreateWithData(out as CFMutableData, UTType.jpeg.identifier as CFString, 1, nil) else { return nil }
        let opts: [CFString: Any] = [kCGImageDestinationLossyCompressionQuality: quality]
        CGImageDestinationAddImage(dest, cg, opts as CFDictionary)
        guard CGImageDestinationFinalize(dest) else { return nil }
        return "data:image/jpeg;base64," + (out as Data).base64EncodedString()
    }

    private func captureWallFrame(loopID: UInt64, width: Int, quality: CGFloat) {
        guard parked, loopID == liveLoopID, let screen, !snapshotInFlight else { return }
        snapshotInFlight = true
        let snapConfig = WKSnapshotConfiguration()
        snapConfig.snapshotWidth = NSNumber(value: width)
        screen.takeSnapshot(with: snapConfig) { [weak self] image, _ in
            DispatchQueue.main.async {
                guard let self else { return }
                self.snapshotInFlight = false
                guard self.parked, loopID == self.liveLoopID else { return }
                if let image, let dataURL = self.encodeSnapshotJPEG(image, quality: quality) {
                    self.house?.callAsyncJavaScript("window.houseWebRoom?.applySnapshot?.(url)",
                                                    arguments: ["url": dataURL], in: nil, in: .page, completionHandler: nil)
                }
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.065) { [weak self] in
                    self?.captureWallFrame(loopID: loopID, width: 768, quality: 0.72)
                }
            }
        }
    }

    private func bringScreenInFront(_ web: WKWebView) {
        guard let content = window?.contentView, let house else { return }
        web.removeFromSuperview()
        content.addSubview(web, positioned: .above, relativeTo: house)
        web.isHidden = false
    }

    private func parkScreen(keepAudio: Bool) {
        guard let screen, let content = window?.contentView, let house else { return }
        parked = true
        liveLoopID &+= 1
        let loopID = liveLoopID
        if !keepAudio {
            if #available(macOS 12.0, *) { screen.pauseAllMediaPlayback(completionHandler: nil) }
        }
        // Keep the WebKit view compositing behind the opaque 3D house canvas so live video keeps rendering!
        screen.removeFromSuperview()
        content.addSubview(screen, positioned: .below, relativeTo: house)
        screen.isHidden = false
        window?.makeFirstResponder(house)
        captureWallFrame(loopID: loopID, width: 960, quality: 0.80)
    }

    private func placeScreen(_ web: WKWebView, rect: [String: Double]) {
        guard let content = window?.contentView,
              let x = rect["x"], let y = rect["y"], let width = rect["width"],
              let height = rect["height"], let viewport = rect["viewportHeight"],
              [x,y,width,height,viewport].allSatisfy(\.isFinite),
              width > 0, height > 0, viewport > 0 else { web.isHidden = true; return }
        // Reconcile CSS layout viewport units with content-view points and
        // translate top-left DOM coordinates into the bottom-left Cocoa view.
        let scale = content.bounds.height / viewport
        let wanted = NSRect(x: x * scale, y: content.bounds.height - (y + height) * scale,
                            width: width * scale, height: height * scale)
        web.frame = wanted.intersection(content.bounds)
        web.isHidden = web.frame.isEmpty
    }

    private func isHouseURL(_ url: URL) -> Bool {
        guard let origin else { return false }
        return url.scheme == origin.scheme && url.host == origin.host && url.port == origin.port
    }

    private func website(_ url: URL?) -> URL? {
        guard let url, url.scheme == "https" || url.scheme == "http", let host = url.host, !host.isEmpty,
              url.user == nil, url.password == nil, !isHouseURL(url) else { return nil }
        return url
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "houseBrowser", message.webView === house, message.frameInfo.isMainFrame,
              let frameURL = message.frameInfo.request.url, isHouseURL(frameURL),
              let data = message.body as? [String: Any], let action = data["action"] as? String else { return }
        if action == "close" { closeScreen(); return }
        if action == "park" {
            let keepAudio = (data["keepAudio"] as? Bool) ?? false
            parkScreen(keepAudio: keepAudio)
            return
        }
        let existed = screen != nil
        guard let web = action == "open" ? (screen ?? makeScreen()) : screen else { return }
        if action == "open" && parked {
            parked = false
            liveLoopID &+= 1
            snapshotInFlight = false
            bringScreenInFront(web)
        }
        if let rect = data["rect"] as? [String: Double] { placeScreen(web, rect: rect) }
        switch action {
        case "open", "navigate":
            if let text = data["url"] as? String, !text.isEmpty {
                guard let url = website(URL(string: text)) else {
                    browserError = "此网址无法在网络房打开"
                    commandURL = nil
                    sendState(web)
                    return
                }
                if action == "open", existed, web.url?.absoluteString == url.absoluteString || commandURL?.absoluteString == url.absoluteString {
                    sendState(web)
                } else {
                    load(url, in: web)
                }
            } else if action == "open" { sendState(web) }
        case "back": browserError = nil; commandURL = nil; web.goBack()
        case "forward": browserError = nil; commandURL = nil; web.goForward()
        case "reload":
            if browserError != nil, let commandURL { load(commandURL, in: web) }
            else { browserError = nil; commandURL = nil; web.reload() }
        default: break
        }
    }

    private func load(_ url: URL, in web: WKWebView) {
        browserError = nil
        commandURL = url
        web.load(URLRequest(url: url))
        sendState(web)
    }

    private func sendState(_ web: WKWebView) {
        guard web === screen, let house else { return }
        let state: [String: Any] = [
            "url": (commandURL ?? web.url)?.absoluteString ?? "",
            "title": web.title ?? "", "loading": web.isLoading,
            "canGoBack": web.canGoBack, "canGoForward": web.canGoForward,
            "error": browserError ?? ""
        ]
        // Pass JSON as an argument so web-provided strings never become JS source.
        house.callAsyncJavaScript("window.houseWebRoom?.nativeState(state)", arguments: ["state": state],
                                  in: nil, in: .page, completionHandler: nil)
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { decisionHandler(.cancel); return }
        if webView === house {
            let main = action.targetFrame?.isMainFrame == true
            let local = isHouseURL(url) && (url.path == "/arcade" || url.path.hasPrefix("/arcade/"))
            // Local game pages and blank frames use the base content tree.
            if local || (!main && url.absoluteString == "about:blank") {
                decisionHandler(.allow)
            } else {
                if action.navigationType == .linkActivated, let external = website(url) {
                    NSWorkspace.shared.open(external)
                }
                decisionHandler(.cancel)
            }
        } else if action.targetFrame?.isMainFrame == true || action.targetFrame == nil {
            decisionHandler(website(url) == nil ? .cancel : .allow)
        } else {
            decisionHandler(isHouseURL(url) || url.isFileURL ? .cancel : .allow)
        }
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = website(navigationAction.request.url) {
            if webView === screen { load(url, in: webView) }
            else { NSWorkspace.shared.open(url) }
        }
        return nil
    }

    // Display native file selection for the local HTML inputs on supported hosts.
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        guard let window else { completionHandler(nil); return }
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.canChooseFiles = !parameters.allowsDirectories
        panel.beginSheetModal(for: window) { response in
            completionHandler(response == .OK ? panel.urls : nil)
        }
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        if webView === screen { browserError = nil; sendState(webView) }
    }
    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        if webView === screen { commandURL = nil; sendState(webView) }
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { sendState(webView) }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        showError(error, in: webView)
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        showError(error, in: webView)
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        if webView === house { closeScreen(); house?.reload() }
        if webView === screen {
            browserError = "页面进程已结束 · 请重新加载"
            sendState(webView)
        }
    }
    private func showError(_ error: Error, in webView: WKWebView) {
        let ns = error as NSError
        guard ns.code != NSURLErrorCancelled else { return }
        if webView === house {
            FileHandle.standardError.write(Data("HouseDesktop navigation error: \(error.localizedDescription)\n".utf8))
            return
        }
        guard webView === screen else { return }
        browserError = error.localizedDescription
        sendState(webView)
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    func applicationWillTerminate(_ notification: Notification) {
        if let keyMonitor { NSEvent.removeMonitor(keyMonitor) }
        house?.configuration.userContentController.removeScriptMessageHandler(forName: "houseBrowser")
        closeScreen()
        server?.stop()
    }
}

@main
private enum Main {
    @MainActor static func main() {
        guard CommandLine.arguments.count == 2 else {
            FileHandle.standardError.write(Data("Usage: HouseDesktop /path/to/arcade\n".utf8))
            exit(2)
        }
        let root = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
        guard FileManager.default.isReadableFile(atPath: root.appendingPathComponent("index.html").path) else {
            FileHandle.standardError.write(Data("The arcade directory must contain index.html\n".utf8))
            exit(2)
        }
        let app = NSApplication.shared
        app.setActivationPolicy(.regular)
        let menu = NSMenu()
        let application = NSMenuItem()
        let commands = NSMenu()
        commands.addItem(withTitle: "退出我的小屋", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        application.submenu = commands
        menu.addItem(application)
        let edit = NSMenuItem()
        edit.submenu = NSMenu(title: "编辑")
        for (title, selector, key) in [
            ("剪切", "cut:", "x"), ("复制", "copy:", "c"),
            ("粘贴", "paste:", "v"), ("全选", "selectAll:", "a")
        ] {
            edit.submenu?.addItem(withTitle: title, action: NSSelectorFromString(selector), keyEquivalent: key)
        }
        menu.addItem(edit)
        app.mainMenu = menu
        let delegate = Desktop(root: root)
        app.delegate = delegate
        withExtendedLifetime(delegate) { app.run() }
    }
}
