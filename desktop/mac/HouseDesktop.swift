import AppKit
import ApplicationServices
import CoreMedia
import CryptoKit
import Foundation
import ImageIO
import Network
import QuartzCore
import ScreenCaptureKit
import Security
import UniformTypeIdentifiers
import WebKit

/// Captures audio emitted by this app (and its WebKit helper processes) at the macOS OS layer,
/// bypassing WKWebView CORS / createMediaElementSource limitations (works for Bilibili, YouTube,
/// Douyin, NetEase VIP, iQiyi, Netflix, and local media with zero host echo).
@available(macOS 13.0, *)
private final class AppAudioCapturer: NSObject, SCStreamOutput, @unchecked Sendable {
    private let queue = DispatchQueue(label: "house.sck-audio", qos: .userInteractive)
    private let onAudio: @Sendable (Data, UInt32) -> Void
    private var stream: SCStream?
    private var silenceTail = 0
    private var stopped = false

    init(onAudio: @escaping @Sendable (Data, UInt32) -> Void) {
        self.onAudio = onAudio
        super.init()
    }

    func start(completion: @escaping @Sendable (Bool) -> Void) {
        SCShareableContent.getExcludingDesktopWindows(false, onScreenWindowsOnly: false) { [weak self] content, error in
            guard let self, !self.stopped, let content, error == nil, let display = content.displays.first else {
                completion(false); return
            }
            let myPid = ProcessInfo.processInfo.processIdentifier
            let myBundle = Bundle.main.bundleIdentifier ?? "app.mylittlehouse.sevendoors"
            let included = content.applications.filter { app in
                app.processID == myPid || app.bundleIdentifier == myBundle || app.bundleIdentifier.hasPrefix("com.apple.WebKit")
            }
            guard !included.isEmpty else { completion(false); return }
            let filter = SCContentFilter(display: display, including: included, exceptingWindows: [])
            let cfg = SCStreamConfiguration()
            cfg.width = 2
            cfg.height = 2
            cfg.minimumFrameInterval = CMTime(value: 1, timescale: 1)
            cfg.capturesAudio = true
            cfg.excludesCurrentProcessAudio = false
            cfg.sampleRate = 48_000
            cfg.channelCount = 2
            let sc = SCStream(filter: filter, configuration: cfg, delegate: nil)
            do {
                try sc.addStreamOutput(self, type: .audio, sampleHandlerQueue: self.queue)
            } catch {
                completion(false); return
            }
            sc.startCapture { [weak self] startErr in
                guard let self else { completion(false); return }
                if startErr != nil || self.stopped {
                    sc.stopCapture { _ in }
                    completion(false)
                    return
                }
                self.queue.async { self.stream = sc }
                completion(true)
            }
        }
    }

    func stop() {
        stopped = true
        queue.async {
            guard let sc = self.stream else { return }
            self.stream = nil
            sc.stopCapture { _ in }
        }
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
        guard !stopped, type == .audio, sampleBuffer.isValid,
              let fmt = CMSampleBufferGetFormatDescription(sampleBuffer),
              let asbdPtr = CMAudioFormatDescriptionGetStreamBasicDescription(fmt) else { return }
        let asbd = asbdPtr.pointee
        let frames = CMSampleBufferGetNumSamples(sampleBuffer)
        let rate = Int(asbd.mSampleRate.rounded())
        guard frames > 0, rate >= 8000, rate <= 96000 else { return }
        let isFloat = (asbd.mFormatFlags & kAudioFormatFlagIsFloat) != 0
        let isNonInterleaved = (asbd.mFormatFlags & kAudioFormatFlagIsNonInterleaved) != 0
        guard isFloat, asbd.mBitsPerChannel == 32 else { return }

        var needed = 0
        CMSampleBufferGetAudioBufferListWithRetainedBlockBuffer(
            sampleBuffer, bufferListSizeNeededOut: &needed, bufferListOut: nil, bufferListSize: 0,
            blockBufferAllocator: nil, blockBufferMemoryAllocator: nil, flags: 0, blockBufferOut: nil)
        guard needed > 0 else { return }
        let raw = UnsafeMutableRawPointer.allocate(byteCount: needed, alignment: MemoryLayout<AudioBufferList>.alignment)
        defer { raw.deallocate() }
        let ablPtr = raw.bindMemory(to: AudioBufferList.self, capacity: 1)
        var block: CMBlockBuffer?
        let status = CMSampleBufferGetAudioBufferListWithRetainedBlockBuffer(
            sampleBuffer, bufferListSizeNeededOut: nil, bufferListOut: ablPtr, bufferListSize: needed,
            blockBufferAllocator: nil, blockBufferMemoryAllocator: nil, flags: 0, blockBufferOut: &block)
        guard status == noErr else { return }
        let buffers = UnsafeMutableAudioBufferListPointer(ablPtr)
        guard !buffers.isEmpty else { return }

        var pcm = Data(count: frames * 4)
        var loud = false
        pcm.withUnsafeMutableBytes { outRaw in
            let out = outRaw.bindMemory(to: Int16.self)
            if isNonInterleaved {
                guard let lPtr = buffers[0].mData?.bindMemory(to: Float32.self, capacity: frames) else { return }
                let rPtr = (buffers.count > 1 ? buffers[1].mData?.bindMemory(to: Float32.self, capacity: frames) : nil) ?? lPtr
                let lCount = Int(buffers[0].mDataByteSize) / 4
                let rCount = buffers.count > 1 ? Int(buffers[1].mDataByteSize) / 4 : lCount
                let n = min(frames, lCount, rCount)
                for i in 0..<n {
                    let l = lPtr[i], r = rPtr[i]
                    if abs(l) > 1e-4 || abs(r) > 1e-4 { loud = true }
                    out[i * 2] = Int16(max(-1, min(1, l)) * 32767).littleEndian
                    out[i * 2 + 1] = Int16(max(-1, min(1, r)) * 32767).littleEndian
                }
            } else {
                let ch = max(1, Int(asbd.mChannelsPerFrame))
                guard let src = buffers[0].mData?.bindMemory(to: Float32.self, capacity: frames * ch) else { return }
                let n = min(frames, Int(buffers[0].mDataByteSize) / (4 * ch))
                for i in 0..<n {
                    let l = src[i * ch], r = ch > 1 ? src[i * ch + 1] : l
                    if abs(l) > 1e-4 || abs(r) > 1e-4 { loud = true }
                    out[i * 2] = Int16(max(-1, min(1, l)) * 32767).littleEndian
                    out[i * 2 + 1] = Int16(max(-1, min(1, r)) * 32767).littleEndian
                }
            }
        }
        if loud { silenceTail = 3 }
        else if silenceTail > 0 { silenceTail -= 1 }
        else { return }
        onAudio(pcm, UInt32(rate))
    }
}

private let loopback = "127.0.0.1"

/// 32 random bytes as 64 lowercase hex characters, fresh on every launch.
private func makeTvToken() -> String {
    var bytes = [UInt8](repeating: 0, count: 32)
    if SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) != errSecSuccess {
        var rng = SystemRandomNumberGenerator()   // also a CSPRNG on Apple platforms
        for i in bytes.indices { bytes[i] = UInt8.random(in: .min ... .max, using: &rng) }
    }
    return bytes.map { String(format: "%02x", $0) }.joined()
}

/// CGImage -> JPEG (quality 0.84: the loopback hop to 127.0.0.1 is effectively free, so a cleaner
/// source frame without mosquito noise lets WebRTC's H.264 spend its bitrate on real detail).
/// Runs on the background encode queue only.
private func encodeJpeg(_ image: CGImage) -> Data? {
    let out = NSMutableData()
    guard let dest = CGImageDestinationCreateWithData(out, UTType.jpeg.identifier as CFString, 1, nil) else { return nil }
    CGImageDestinationAddImage(dest, image, [kCGImageDestinationLossyCompressionQuality: 0.84] as CFDictionary)
    guard CGImageDestinationFinalize(dest) else { return nil }
    return out as Data
}

/// Dedicated host NSView wrapping WallWebView so CoreAnimation 3D homography transforms
/// live on a layer we own (never fighting WKWebView's internal layer geometry).
private final class WallHostView: NSView {
    var passThrough = false
    /// TV-bezel colour 48 pt past every edge, behind the page: a frame where the page and its cutout
    /// disagree shows more bezel instead of the window. Only for the parked, below-the-house screen.
    let skirt = CALayer()
    func showSkirt(_ show: Bool) {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        skirt.frame = bounds.insetBy(dx: -48, dy: -48)
        skirt.isHidden = !show
        CATransaction.commit()
    }
    override func hitTest(_ point: NSPoint) -> NSView? {
        passThrough ? nil : super.hitTest(point)
    }
}

/// Frame 0 of the web opening (arcade/index.html #bootSplash): the same sky stops and the same ember
/// at 50% / 38% from the top, so lifting this cover over the painted page is invisible.
private final class SplashView: NSView {
    private let sky = CAGradientLayer()
    private let ember = CAGradientLayer()

    override init(frame: NSRect) {
        super.init(frame: frame)
        wantsLayer = true
        func color(_ hex: Int, _ alpha: CGFloat = 1) -> CGColor {
            NSColor(srgbRed: CGFloat(hex >> 16 & 255) / 255, green: CGFloat(hex >> 8 & 255) / 255,
                    blue: CGFloat(hex & 255) / 255, alpha: alpha).cgColor
        }
        // The layer is not flipped: y = 1 is the top.
        sky.colors = [color(0x171233), color(0x4a2f5e), color(0xd9774f)]
        sky.locations = [0, 0.55, 1]
        sky.startPoint = CGPoint(x: 0.5, y: 1)
        sky.endPoint = CGPoint(x: 0.5, y: 0)
        ember.type = .radial
        ember.colors = [color(0xfff6dc), color(0xffd982), color(0xffb85c, 0.45), color(0xff9646, 0)]
        ember.locations = [0, 0.16, 0.34, 1]
        ember.startPoint = CGPoint(x: 0.5, y: 0.5)
        ember.endPoint = CGPoint(x: 1, y: 1)
        layer?.addSublayer(sky)
        layer?.addSublayer(ember)
        needsLayout = true
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    override func layout() {
        super.layout()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        sky.frame = bounds
        ember.frame = CGRect(x: bounds.midX - 48, y: bounds.height * 0.62 - 48, width: 96, height: 96)
        CATransaction.commit()
    }
}

/// WKWebView subclass that passes clicks/drags through to the 3D house canvas while parked on the 3D wall.
private final class WallWebView: WKWebView {
    var passThrough = false
    override func hitTest(_ point: NSPoint) -> NSView? {
        passThrough ? nil : super.hitTest(point)
    }
}

/// Serves only the bundled web tree, plus one token-protected Shared TV WebSocket.
/// Every piece of mutable state is confined to its own serial queue.
/// HOUSE_WALL_PERF=1 prints one line a second about the wall screen (parked or not) to stderr.
private struct WallPerf {
    static let enabled = ProcessInfo.processInfo.environment["HOUSE_WALL_PERF"] == "1"
    /// Added to the house page: stamps each quad with its send time and reports the frame pace.
    static let script = """
    (() => {
      let last = 0, from = 0, gaps = [];
      const tick = now => {
        if (last) gaps.push(now - last); else from = now;
        last = now;
        if (now - from >= 1000) {
          gaps.sort((a, b) => a - b);
          window.webkit.messageHandlers.houseBrowser.postMessage(
            { action: 'wallPerf', p95: gaps[Math.floor((gaps.length - 1) * 0.95)] || 0 });
          gaps = []; from = now;
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    })();
    """
    private var received = 0
    private var applied = 0
    private var ages: [Double] = []
    private var lastApply: UInt64?
    private var worstGap = 0.0

    mutating func receive() { received += 1 }

    mutating func apply(sentAt: Double?) {
        applied += 1
        if let sentAt { ages.append(Date().timeIntervalSince1970 * 1000 - sentAt) }
        let now = DispatchTime.now().uptimeNanoseconds
        if let lastApply {
            // A second or more without a quad is standing still, not a stall.
            let gap = Double(now - lastApply) / 1_000_000
            if gap < 1000 { worstGap = max(worstGap, gap) }
        }
        lastApply = now
    }

    mutating func report(parked: Bool, frameP95: Double) {
        ages.sort()
        func age(_ q: Double) -> Double { ages.isEmpty ? 0 : ages[Int(Double(ages.count - 1) * q)] }
        fputs(String(format: "[wall] %@  quads %d/%d applied  age p50 %.1f p95 %.1f ms  worst gap %.1f ms  house rAF p95 %.1f ms\n",
                     parked ? "parked    " : "not parked", applied, received, age(0.5), age(0.95), worstGap, frameP95), stderr)
        received = 0; applied = 0; worstGap = 0; ages.removeAll(keepingCapacity: true)
    }
}

/// HOUSE_BOOT_LOG=1 prints start-up timings (milliseconds since launch) to stderr.
private enum BootLog {
    static let enabled = ProcessInfo.processInfo.environment["HOUSE_BOOT_LOG"] == "1"
    static let start = DispatchTime.now()
    static func note(_ event: String) {
        guard enabled else { return }
        let ms = Double(DispatchTime.now().uptimeNanoseconds - start.uptimeNanoseconds) / 1_000_000
        fputs(String(format: "[boot] %8.1f ms  %@\n", ms, event), stderr)
    }
}

private final class ArcadeServer: @unchecked Sendable {
    private let listener: NWListener
    private let root: URL
    /// True inside the signed .app, whose files never change while it runs; false for run.sh.
    private let immutableBundle: Bool
    private let tvToken: String
    private let queue = DispatchQueue(label: "house.static-server")
    private var nextConnectionID = 0
    private var idleTimeouts: [Int: DispatchWorkItem] = [:]
    /// Text assets kept in memory (serial `queue` only); a hit is re-checked with `stat`.
    private var cache: [String: Asset] = [:]
    private var cacheBytes = 0
    private static let cacheTypes: Set<String> = ["html", "js", "css", "json", "svg"]
    private static let cacheFileLimit = 2 * 1024 * 1024
    private static let cacheTotalLimit = 24 * 1024 * 1024
    private static let headerWait = 10.0
    private static let keepAliveIdle = 15.0

    private struct Asset {
        let file: URL
        let mtime: Date
        let size: Int
        let type: String
        let data: Data
    }
    /// A connection that stays open after the reply: its id and the bytes already read past the request.
    private struct KeepAlive {
        let id: Int
        let rest: Data
    }
    /// The one live Shared TV socket (a new one replaces the old one).
    private var tvClient: NWConnection?
    private var tvFrameInFlight = false
    private var tvAudioInFlight = 0
    private static let tvAudioBacklog = 8
    private static let wsMaxClientPayload = 65_536
    private static let wsGUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
    private static let mime: [String: String] = [
        "html": "text/html; charset=utf-8", "js": "text/javascript; charset=utf-8",
        "css": "text/css; charset=utf-8", "json": "application/json",
        "svg": "image/svg+xml", "png": "image/png", "jpg": "image/jpeg",
        "jpeg": "image/jpeg", "webp": "image/webp", "gif": "image/gif",
        "ico": "image/x-icon", "pdf": "application/pdf", "woff2": "font/woff2", "mp3": "audio/mpeg",
        "m4a": "audio/mp4",
        "ogg": "audio/ogg", "wav": "audio/wav", "mp4": "video/mp4", "webm": "video/webm"
    ]

    init(root: URL, port: NWEndpoint.Port = .any, tvToken: String) throws {
        let folder = root.standardizedFileURL.resolvingSymlinksInPath()
        self.root = folder
        let resources = Bundle.main.resourceURL?.standardizedFileURL.resolvingSymlinksInPath().path
        immutableBundle = Bundle.main.bundleURL.pathExtension == "app"
            && (resources.map { folder.path.hasPrefix($0 + "/") } ?? false)
        self.tvToken = tvToken
        let params = NWParameters.tcp
        params.requiredInterfaceType = .loopback
        params.requiredLocalEndpoint = .hostPort(host: .ipv4(IPv4Address(loopback)!), port: port)
        listener = try NWListener(using: params)
    }

    func start(onReady: @escaping (Result<UInt16, Error>) -> Void) {
        listener.stateUpdateHandler = { [weak self] state in
            switch state {
            case .ready:
                // Read the page and its scripts before the window asks for them.
                self?.prewarm()
                if let port = self?.listener.port { onReady(.success(port.rawValue)) }
            case .failed(let error): onReady(.failure(error))
            default: break
            }
        }
        listener.newConnectionHandler = { [weak self] connection in
            guard let self else { connection.cancel(); return }
            let id = self.nextConnectionID
            self.nextConnectionID &+= 1
            connection.stateUpdateHandler = { [weak self, weak connection] state in
                switch state {
                case .failed:
                    self?.idleTimeouts.removeValue(forKey: id)?.cancel()
                    connection?.cancel()
                case .cancelled:
                    self?.idleTimeouts.removeValue(forKey: id)?.cancel()
                default: break
                }
            }
            connection.start(queue: self.queue)
            self.arm(id, connection, Self.headerWait)
            self.receive(connection, id, Data())
        }
        listener.start(queue: queue)
    }

    /// Connections accepted so far (for the boot log).
    func connectionCount(_ done: @escaping @Sendable (Int) -> Void) {
        queue.async { [self] in done(nextConnectionID) }
    }

    /// (Re)starts the connection's idle timer, replacing the previous one.
    private func arm(_ id: Int, _ connection: NWConnection, _ seconds: Double) {
        idleTimeouts[id]?.cancel()
        let timeout = DispatchWorkItem { [weak self, weak connection] in
            self?.idleTimeouts[id] = nil
            connection?.cancel()
        }
        idleTimeouts[id] = timeout
        queue.asyncAfter(deadline: .now() + seconds, execute: timeout)
    }

    func stop() {
        queue.async { [self] in
            if let client = tvClient { dropTvClient(client) }
        }
        listener.cancel()
    }

    /// Serves the request already in `prefix` (pipelining) before reading more.
    private func receive(_ connection: NWConnection, _ id: Int, _ prefix: Data) {
        if consume(connection, id, prefix) { return }
        connection.receive(minimumIncompleteLength: 1, maximumLength: 8192) { [weak self] chunk, _, done, error in
            guard let self, error == nil else { connection.cancel(); return }
            var buffer = prefix
            if let chunk { buffer.append(chunk) }
            if done && buffer.range(of: Data("\r\n\r\n".utf8)) == nil && buffer.count <= 16_384 {
                connection.cancel()
            } else {
                self.receive(connection, id, buffer)
            }
        }
    }

    /// True once `buffer` holds a whole request header (or too much of one) and it was answered.
    private func consume(_ connection: NWConnection, _ id: Int, _ buffer: Data) -> Bool {
        let end = buffer.range(of: Data("\r\n\r\n".utf8))
        if (end.map { $0.upperBound - buffer.startIndex } ?? buffer.count) > 16_384 {
            reply(connection, "431 Request Header Fields Too Large")
            return true
        }
        guard let end else { return false }
        let header = String(decoding: buffer[..<end.lowerBound], as: UTF8.self)
        handle(connection, id, header, rest: Data(buffer[end.upperBound...]))
        return true
    }

    private func handle(_ connection: NWConnection, _ id: Int, _ header: String, rest: Data) {
        let lines = header.components(separatedBy: "\r\n")
        let request = lines[0].split(separator: " ")
        guard request.count == 3, request[2] == "HTTP/1.1" || request[2] == "HTTP/1.0" else {
            reply(connection, "400 Bad Request"); return
        }
        let fields = lines.dropFirst().compactMap { line -> (name: String, value: String)? in
            let field = line.split(separator: ":", maxSplits: 1)
            guard field.count == 2 else { return nil }
            return (field[0].trimmingCharacters(in: .whitespaces).lowercased(),
                    field[1].trimmingCharacters(in: .whitespaces))
        }
        let values = { (name: String) in fields.filter { $0.name == name }.map(\.value) }
        guard let port = listener.port, values("host") == ["\(loopback):\(port.rawValue)"] else {
            reply(connection, "403 Forbidden"); return
        }
        guard request[0] == "GET" || request[0] == "HEAD" else {
            reply(connection, "405 Method Not Allowed", fields: "Allow: GET, HEAD\r\n"); return
        }
        let parts = request[1].split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false)
        let target = parts[0]
        if target == "/tv-stream" {
            upgradeTv(connection, id, request: request, query: parts.count > 1 ? parts[1] : "",
                      values: values, port: port.rawValue, rest: rest)
            return
        }
        // Keep the connection only for a plain HTTP/1.1 request without a body.
        let connectionTokens = values("connection").flatMap { $0.split(separator: ",") }
            .map { $0.trimmingCharacters(in: .whitespaces).lowercased() }
        let keep = request[2] == "HTTP/1.1" && !connectionTokens.contains("close")
            && values("content-length").allSatisfy({ $0 == "0" }) && values("transfer-encoding").isEmpty
        let next = keep ? KeepAlive(id: id, rest: rest) : nil
        let headOnly = request[0] == "HEAD"
        guard let path = target.removingPercentEncoding, path.hasPrefix("/arcade/"),
              !path.contains("\\"), !path.unicodeScalars.contains(where: CharacterSet.controlCharacters.contains),
              let asset = asset(String(path.dropFirst("/arcade/".count)), headOnly: headOnly) else {
            reply(connection, "404 Not Found", keepAlive: next); return
        }
        reply(connection, "200 OK", type: asset.type, length: asset.size,
              body: headOnly ? Data() : asset.data, keepAlive: next)
    }

    /// The file behind `/arcade/<relative>`: from memory when unchanged, else checked and read.
    private func asset(_ relative: String, headOnly: Bool) -> Asset? {
        let components = relative.split(separator: "/", omittingEmptySubsequences: false)
        guard relative.isEmpty || components.allSatisfy({ !$0.isEmpty && !$0.hasPrefix(".") }) else { return nil }
        if let hit = cache[relative] {
            if immutableBundle { return hit }
            let now = try? FileManager.default.attributesOfItem(atPath: hit.file.path)
            if now?[.type] as? FileAttributeType == .typeRegular,
               now?[.modificationDate] as? Date == hit.mtime, now?[.size] as? Int == hit.size {
                return hit
            }
            cache[relative] = nil
            cacheBytes -= hit.size
        }
        let file = root.appendingPathComponent(relative.isEmpty ? "index.html" : relative)
            .standardizedFileURL.resolvingSymlinksInPath()
        let kind = file.pathExtension.lowercased()
        guard file.path.hasPrefix(root.path + "/"), let type = Self.mime[kind],
              let attributes = try? FileManager.default.attributesOfItem(atPath: file.path),
              attributes[.type] as? FileAttributeType == .typeRegular,
              let size = attributes[.size] as? Int, let mtime = attributes[.modificationDate] as? Date else { return nil }
        let cacheable = Self.cacheTypes.contains(kind) && size <= Self.cacheFileLimit
        var data = Data()
        // Cached bytes are a private copy; media stays memory-mapped.
        if !headOnly {
            guard let read = try? Data(contentsOf: file, options: cacheable ? [] : .mappedIfSafe) else { return nil }
            data = read
        }
        let asset = Asset(file: file, mtime: mtime, size: headOnly ? size : data.count, type: type, data: data)
        if cacheable && !headOnly && data.count == size {
            if cacheBytes + size > Self.cacheTotalLimit {
                cache.removeAll()
                cacheBytes = 0
            }
            cache[relative] = asset
            cacheBytes += size
        }
        return asset
    }

    private func prewarm() {
        guard let page = asset("index.html", headOnly: false) else { return }
        _ = asset("", headOnly: false)
        let html = String(decoding: page.data, as: UTF8.self)
        for source in ["<link rel=\"stylesheet\" href=\"([^\"?#:]+)\">", "<script src=\"([^\"?#:]+)\"></script>"] {
            guard let pattern = try? NSRegularExpression(pattern: source) else { continue }
            for match in pattern.matches(in: html, range: NSRange(html.startIndex..., in: html)) {
                if let name = Range(match.range(at: 1), in: html) { _ = asset(String(html[name]), headOnly: false) }
            }
        }
    }

    private func reply(_ connection: NWConnection, _ status: String,
                       type: String = "text/plain", length: Int = 0, body: Data = Data(), fields: String = "",
                       keepAlive: KeepAlive? = nil) {
        let persistence = keepAlive == nil ? "Connection: close\r\n"
            : "Connection: keep-alive\r\nKeep-Alive: timeout=15\r\n"
        let header = "HTTP/1.1 \(status)\r\nContent-Type: \(type)\r\nContent-Length: \(length)\r\n" +
            persistence + "X-Content-Type-Options: nosniff\r\n" +
            "Cross-Origin-Resource-Policy: same-origin\r\nContent-Security-Policy: frame-ancestors 'self'\r\n" +
            fields + "\r\n"
        var payload = Data(header.utf8)
        if !body.isEmpty { payload.append(body) }
        if let next = keepAlive {
            // No idle timer while a body is sending. Not .finalMessage: that would half-close TCP.
            idleTimeouts.removeValue(forKey: next.id)?.cancel()
            connection.send(content: payload, contentContext: .defaultMessage, isComplete: true,
                            completion: .contentProcessed { [weak self, connection] error in
                guard let self, error == nil else { connection.cancel(); return }
                self.arm(next.id, connection, Self.keepAliveIdle)
                self.receive(connection, next.id, next.rest)
            })
            return
        }
        connection.send(content: payload, contentContext: .finalMessage, isComplete: true,
                        completion: .contentProcessed { [weak self, connection] error in
            if error != nil { connection.cancel(); return }
            self?.queue.asyncAfter(deadline: .now() + 1.0) { connection.cancel() }
        })
    }

    // MARK: Shared TV WebSocket (RFC 6455, server side, loopback only)

    /// Compares every byte of the secret no matter where the first mismatch is.
    private static func constantTimeEqual(_ given: String, _ secret: String) -> Bool {
        let a = Array(given.utf8), b = Array(secret.utf8)
        var diff: UInt8 = a.count == b.count ? 0 : 1
        for i in b.indices { diff |= (i < a.count ? a[i] : 0) ^ b[i] }
        return diff == 0
    }

    private func upgradeTv(_ connection: NWConnection, _ id: Int, request: [Substring], query: Substring,
                           values: (String) -> [String], port: UInt16, rest: Data) {
        guard request[0] == "GET", request[2] == "HTTP/1.1" else {
            reply(connection, "400 Bad Request"); return
        }
        guard values("origin") == ["http://\(loopback):\(port)"] else {
            reply(connection, "403 Forbidden"); return
        }
        let tokens = query.split(separator: "&").filter { $0.hasPrefix("token=") }
            .map { String($0.dropFirst("token=".count)).removingPercentEncoding }
        guard tokens.count == 1, let given = tokens[0], Self.constantTimeEqual(given, tvToken) else {
            reply(connection, "403 Forbidden"); return
        }
        let upgrade = values("upgrade")
        let connectionTokens = values("connection").flatMap { $0.split(separator: ",") }
            .map { $0.trimmingCharacters(in: .whitespaces).lowercased() }
        let keys = values("sec-websocket-key")
        guard upgrade.count == 1, upgrade[0].lowercased() == "websocket", connectionTokens.contains("upgrade"),
              keys.count == 1, let rawKey = Data(base64Encoded: keys[0]), rawKey.count == 16 else {
            reply(connection, "400 Bad Request"); return
        }
        guard values("sec-websocket-version") == ["13"] else {
            reply(connection, "426 Upgrade Required", fields: "Sec-WebSocket-Version: 13\r\n"); return
        }
        let accept = Data(Insecure.SHA1.hash(data: Data((keys[0] + Self.wsGUID).utf8))).base64EncodedString()
        // A long-lived socket: the 10-second HTTP idle timeout no longer applies.
        idleTimeouts.removeValue(forKey: id)?.cancel()
        if let old = tvClient { closeWs(old, code: 1001) }
        tvClient = connection
        tvFrameInFlight = false
        tvAudioInFlight = 0
        let response = "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
            "Sec-WebSocket-Accept: \(accept)\r\n\r\n"
        connection.send(content: Data(response.utf8), completion: .contentProcessed { [weak self] error in
            if error != nil { self?.dropTvClient(connection) }
        })
        readWs(connection, rest, ended: false)
    }

    private enum ClientFrame {
        case incomplete
        case invalid(UInt16)
        case frame(opcode: UInt8, payload: Data, length: Int)
    }

    /// Parses one client frame from the front of `buffer` (whose indices start at 0).
    private static func parseClientFrame(_ buffer: Data) -> ClientFrame {
        guard buffer.count >= 2 else { return .incomplete }
        let b0 = buffer[0], b1 = buffer[1]
        // RFC 6455: RSV1-3 must be 0 when no extensions are negotiated.
        guard b0 & 0x70 == 0 else { return .invalid(1002) }
        let opcode = b0 & 0x0F
        guard [0x0, 0x1, 0x2, 0x8, 0x9, 0xA].contains(opcode) else { return .invalid(1002) }
        guard b1 & 0x80 != 0 else { return .invalid(1002) }          // clients must mask
        var length = UInt64(b1 & 0x7F)
        var offset = 2
        if length == 126 {
            guard buffer.count >= 4 else { return .incomplete }
            length = UInt64(buffer[2]) << 8 | UInt64(buffer[3])
            guard length >= 126 else { return .invalid(1002) }       // non-minimal length encoding
            offset = 4
        } else if length == 127 {
            guard buffer.count >= 10 else { return .incomplete }
            guard buffer[2] & 0x80 == 0 else { return .invalid(1002) }
            length = (2..<10).reduce(UInt64(0)) { $0 << 8 | UInt64(buffer[$1]) }
            guard length > 65_535 else { return .invalid(1002) }     // non-minimal length encoding
            offset = 10
        }
        if opcode & 0x08 != 0 && (length > 125 || b0 & 0x80 == 0) { return .invalid(1002) }
        if opcode == 0x8 && length == 1 { return .invalid(1002) }    // Close payload cannot be 1 byte
        guard length <= UInt64(wsMaxClientPayload) else { return .invalid(1009) }
        let total = offset + 4 + Int(length)
        guard buffer.count >= total else { return .incomplete }
        let mask = [buffer[offset], buffer[offset + 1], buffer[offset + 2], buffer[offset + 3]]
        var payload = Data(buffer[(offset + 4)..<total])
        for i in payload.indices { payload[i] ^= mask[i & 3] }
        return .frame(opcode: opcode, payload: payload, length: total)
    }

    /// Reads client frames forever: Close -> Close + cancel, Ping -> Pong, anything else is ignored.
    private func readWs(_ connection: NWConnection, _ pending: Data, ended: Bool) {
        guard tvClient === connection else { return }
        var buffer = pending
        while true {
            switch Self.parseClientFrame(buffer) {
            case .incomplete:
                if ended { dropTvClient(connection); return }
                let unread = buffer
                connection.receive(minimumIncompleteLength: 1, maximumLength: 65_536) { [weak self] chunk, _, done, error in
                    guard let self else { connection.cancel(); return }
                    if error != nil { self.dropTvClient(connection); return }
                    var next = unread
                    if let chunk { next.append(chunk) }
                    self.readWs(connection, next, ended: done)
                }
                return
            case .invalid(let code):
                closeWs(connection, code: code)
                return
            case .frame(let opcode, let payload, let length):
                buffer = Data(buffer.dropFirst(length))
                switch opcode {
                case 0x8:
                    // Echo the peer's status code (if any) and finish the closing handshake.
                    closeWs(connection, payload: payload.count >= 2 ? Data(payload.prefix(2)) : Data())
                    return
                case 0x9:
                    connection.send(content: Self.wsFrame(opcode: 0xA, [payload]),
                                    completion: .contentProcessed { [weak self] error in
                        if error != nil { self?.dropTvClient(connection) }
                    })
                default:
                    break
                }
            }
        }
    }

    /// An unmasked server frame; handles every RFC 6455 payload length form.
    private static func wsFrame(opcode: UInt8, _ parts: [Data]) -> Data {
        let length = parts.reduce(0) { $0 + $1.count }
        var frame = Data(capacity: length + 10)
        frame.append(0x80 | opcode)
        if length < 126 {
            frame.append(UInt8(length))
        } else if length <= 65_535 {
            frame.append(126)
            frame.append(UInt8(length >> 8))
            frame.append(UInt8(length & 0xFF))
        } else {
            frame.append(127)
            let wide = UInt64(length)
            for shift in stride(from: 56, through: 0, by: -8) { frame.append(UInt8((wide >> UInt64(shift)) & 0xFF)) }
        }
        for part in parts { frame.append(part) }
        return frame
    }

    private func closeWs(_ connection: NWConnection, code: UInt16) {
        closeWs(connection, payload: Data([UInt8(code >> 8), UInt8(code & 0xFF)]))
    }

    private func closeWs(_ connection: NWConnection, payload: Data) {
        forgetTvClient(connection)
        connection.send(content: Self.wsFrame(opcode: 0x8, [payload]), completion: .contentProcessed { _ in
            connection.cancel()
        })
    }

    private func forgetTvClient(_ connection: NWConnection) {
        guard tvClient === connection else { return }
        tvClient = nil
        tvFrameInFlight = false
        tvAudioInFlight = 0
    }

    private func dropTvClient(_ connection: NWConnection) {
        forgetTvClient(connection)
        connection.cancel()
    }

    /// Closes the Shared TV socket (the native side stopped sharing).
    func closeTvClient() {
        queue.async { [self] in
            if let client = tvClient { closeWs(client, code: 1000) }
        }
    }

    /// Thread-safe. One JPEG as [0x01] + jpeg. Latest frame wins: while the previous video
    /// frame is still being sent, this one is dropped (the next tick brings a fresher one).
    func sendTvFrame(_ jpeg: Data) {
        queue.async { [self] in
            guard let client = tvClient, !tvFrameInFlight, !jpeg.isEmpty else { return }
            tvFrameInFlight = true
            client.send(content: Self.wsFrame(opcode: 0x2, [Data([0x01]), jpeg]),
                        completion: .contentProcessed { [weak self] error in
                guard let self, self.tvClient === client else { return }
                self.tvFrameInFlight = false
                if error != nil { self.dropTvClient(client) }
            })
        }
    }

    /// Thread-safe. PCM as [0x02] + uint32LE(sampleRate) + interleaved Int16LE stereo.
    func sendTvAudio(_ pcm: Data, sampleRate: UInt32) {
        queue.async { [self] in
            guard let client = tvClient, !pcm.isEmpty, tvAudioInFlight < Self.tvAudioBacklog else { return }
            tvAudioInFlight += 1
            let header = Data([0x02, UInt8(sampleRate & 0xFF), UInt8((sampleRate >> 8) & 0xFF),
                               UInt8((sampleRate >> 16) & 0xFF), UInt8(sampleRate >> 24)])
            client.send(content: Self.wsFrame(opcode: 0x2, [header, pcm]),
                        completion: .contentProcessed { [weak self] error in
                guard let self, self.tvClient === client else { return }
                self.tvAudioInFlight = max(0, self.tvAudioInFlight - 1)
                if error != nil { self.dropTvClient(client) }
            })
        }
    }
}

/// Web content has no bridge. The script handler is installed exclusively on
/// the local house view, and accepts only main-frame messages from its origin.
@MainActor
private final class Desktop: NSObject, NSApplicationDelegate, NSWindowDelegate, WKScriptMessageHandler,
                             WKNavigationDelegate, WKUIDelegate {
    private let root: URL
    private var server: ArcadeServer?
    private var origin: URL?
    private var window: NSWindow?
    private var house: WKWebView?
    private var bootOverlay: NSView?
    private var screenHost: WallHostView?
    private var screen: WallWebView?
    private let browserData = WKWebsiteDataStore.default()
    private var observations: [NSKeyValueObservation] = []
    private var keyMonitor: Any?
    private var browserError: String?
    private var commandURL: URL?
    private var parked = false
    private var keepAudioActive = true
    private var fillVideoActive = false
    private var supportsCutout = false
    private var parkToken = 0
    private var wallPerf = WallPerf()
    private var wallBaseSize = NSSize(width: 1120, height: 560)
    /// Last validated playback report from the wall page's main-frame <video>: { t, paused, rate }.
    private var screenMedia: [String: Any]?
    private var screenMediaAt = Date.distantPast
    private var screenMediaSentAt = Date.distantPast
    private static let mediaHandler = "houseMedia"
    private static let stereoMetaHandler = "houseStereoMeta"
    private var lastCoverUrl = ""
    private var lastCoverDataUrl = ""
    private var fetchingCoverUrl = ""
    private var lastStereoMeta: [String: Any] = [:]
    /// The ONE <video> picker shared by the reporter and syncMedia: a playing video always wins,
    /// then the largest. Multi-<video> feeds (Douyin) must report and control the same element.
    private static let videoPicker = """
      const pick = () => {
        let best = null, bestArea = -1;
        for (const v of document.querySelectorAll('video')) {
          if (!(v.readyState >= 1) && v.paused) continue;
          const area = (v.videoWidth || v.clientWidth || 0) * (v.videoHeight || v.clientHeight || 0)
            + (v.paused ? 0 : 1e9);
          if (area > bestArea) { best = v; bestArea = area; }
        }
        return best;
      };
    """
    /// Read-only reporter: never touches the DOM, only reads the picked <video> and posts 3 numbers
    /// (plus the clip id on douyin.com, whose feed URL never changes while scrolling).
    private static let mediaReporter = """
    (() => {
      'use strict';
      const handler = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.houseMedia;
      if (!handler) return;
    \(videoPicker)
      const host = String(location.hostname || '').toLowerCase();
      const isDouyin = host === 'douyin.com' || host.endsWith('.douyin.com');
      const douyinVid = v => {
        const own = v.closest && v.closest('[data-e2e-vid]');
        const slide = own || document.querySelector('[data-e2e="feed-active-video"][data-e2e-vid], [data-e2e="feed-active-video"] [data-e2e-vid]');
        const vid = slide ? String(slide.getAttribute('data-e2e-vid') || '') : '';
        return /^\\d{15,22}$/.test(vid) ? vid : '';
      };
      const report = () => {
        try {
          const v = pick();
          if (!v) return;
          const t = Number(v.currentTime), rate = Number(v.playbackRate);
          if (!Number.isFinite(t) || t < 0 || !Number.isFinite(rate)) return;
          const message = { t, paused: Boolean(v.paused), rate };
          if (isDouyin) {
            const vid = douyinVid(v);
            if (vid) message.vid = vid;
          }
          handler.postMessage(message);
        } catch (_) {}
      };
      for (const type of ['play', 'pause', 'seeked', 'ratechange', 'loadedmetadata']) {
        document.addEventListener(type, report, true);
      }
      setInterval(report, 1500);
    })();
    """
    private let portKey = "house-desktop-loopback-port"

    // MARK: Shared TV state
    /// Per-launch secret for the loopback /tv-stream socket; only the local house page sees it.
    private let tvToken = makeTvToken()
    private var tvSharing = false
    /// The wall page belongs to the private study: it is never captured for Shared TV.
    private var screenPrivate = false
    private var privateRequested = false
    private var tvTimer: Timer?
    private var tvGeneration = 0
    private var tvSnapshotID = 0
    private var tvSnapshotInFlight = false
    private var tvSnapshotStartedAt = Date.distantPast
    private var tvEncodeBusy = false
    private var sckAudioCapturer: AnyObject?
    private var sckAudioActive = false
    private var sckAudioDeniedNotified = false
    /// Snapshot width in pixels: 1280 (HD, default) or 960 (smooth), chosen by the house page.
    private var tvTargetWidth: Double = 1280
    // Mouse-look pointer lock (WKWebView has no usable Pointer Lock API of its own).
    private var pointerLocked = false
    private var mouseDisassociated = false
    private var cursorHidden = false
    private var pointerLockId = 0
    // A cabinet game owns the lock: buttons and wheel are forwarded too.
    private var pointerGame = false
    private var heldButtons = Set<Int>()
    private var lockScroll = 0.0
    private var prevAcceptsMouseMoved = false
    private var mouseMonitor: Any?
    private var lockDeltaX: Double = 0
    private var lockDeltaY: Double = 0
    private var lockFlushTimer: Timer?
    private var lockDisplayLink: AnyObject?
    private let tvEncodeQueue = DispatchQueue(label: "house.tv-encode", qos: .userInitiated)
    private let stereoQueue = DispatchQueue(label: "house.stereo", qos: .userInitiated)
    private static let tvAudioHandler = "houseTvAudio"
    private static let tvWorldName = "houseTvTap"
    /// The audio tap lives in its own JS world: page scripts can neither see nor post to it.
    private static let tvWorld = WKContentWorld.world(name: tvWorldName)
    /// Dormant until window.__houseTvTap(true). Reuses ONE document-level AudioContext, taps only
    /// readable MSE/same-origin media on known MSE hosts (never risks silencing cross-origin media),
    /// and sends 3 trailing silent frames when audio pauses so the receiver ring flushes cleanly.
    private static let tvAudioTap = """
    (() => {
      'use strict';
      if (window.__houseTvTap) return;
      const handler = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.houseTvAudio;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!handler || typeof AC !== 'function') return;
    \(videoPicker)
      const host = String(location.hostname || '').toLowerCase();
      const isMseHost = /(^|\\.)(youtube\\.com|bilibili\\.com|douyin\\.com|vimeo\\.com|iqiyi\\.com|netflix\\.com|music\\.163\\.com)$/.test(host);
      const pickMedia = () => {
        const v = pick();
        if (v && (!v.paused || v.currentSrc)) return v;
        const audios = [...document.querySelectorAll('audio')].filter(a => a.currentSrc && !a.ended);
        return audios.find(a => !a.paused) || audios[0] || v || null;
      };
      // One shared document AudioContext + WeakMap<video, MediaElementAudioSourceNode>.
      // source -> ctx.destination stays connected permanently so the host always hears full stereo sound.
      const taps = window.__houseTvTaps || (window.__houseTvTaps = new WeakMap());
      let sharedCtx = null, active = false, branch = null, timer = 0, busy = false;
      const readable = v => {
        const src = String(v.currentSrc || '');
        if (src.startsWith('blob:')) return isMseHost || v.crossOrigin === 'anonymous';
        return src.startsWith(location.origin + '/');
      };
      const running = ctx => ctx.state === 'running' ? Promise.resolve(true) : Promise.race([
        Promise.resolve().then(() => ctx.resume()).then(() => ctx.state === 'running', () => false),
        new Promise(done => setTimeout(() => done(false), 1000)),
      ]);
      const getSharedCtx = async () => {
        if (sharedCtx && sharedCtx.state !== 'closed') return (await running(sharedCtx)) ? sharedCtx : null;
        let ctx;
        try { ctx = new AC(); } catch (_) { return null; }
        // Never bind a video to a suspended AudioContext: that would silence the host.
        if (!(await running(ctx))) { ctx.close().catch(() => {}); return null; }
        sharedCtx = ctx;
        return ctx;
      };
      const tapFor = async v => {
        if (!readable(v)) return null;
        const cached = taps.get(v);
        if (cached) return (await running(cached.ctx)) ? cached : null;
        const ctx = await getSharedCtx();
        if (!ctx || !readable(v) || taps.has(v)) return taps.get(v) || null;
        let source;
        try { source = ctx.createMediaElementSource(v); } catch (_) { return null; }
        source.connect(ctx.destination);
        const tap = { ctx, source };
        taps.set(v, tap);
        return tap;
      };
      const toBase64 = bytes => {
        let s = '';
        for (let i = 0; i < bytes.length; i += 0x2000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x2000));
        return btoa(s);
      };
      const openBranch = (v, tap) => {
        const { ctx, source } = tap;
        const node = ctx.createScriptProcessor(2048, 2, 2);
        const mute = ctx.createGain();
        mute.gain.value = 0;
        let silenceTail = 0;
        node.onaudioprocess = event => {
          if (!active) return;
          const input = event.inputBuffer;
          const left = input.getChannelData(0);
          const right = input.numberOfChannels > 1 ? input.getChannelData(1) : left;
          const n = left.length;
          let loud = false;
          for (let i = 0; i < n; i++) {
            if (Math.abs(left[i]) > 1e-4 || Math.abs(right[i]) > 1e-4) { loud = true; break; }
          }
          if (loud) silenceTail = 3;
          else if (silenceTail > 0) silenceTail--;
          else return;
          const pcm = new DataView(new ArrayBuffer(n * 4));
          for (let i = 0; i < n; i++) {
            pcm.setInt16(i * 4, Math.max(-1, Math.min(1, left[i])) * 32767, true);
            pcm.setInt16(i * 4 + 2, Math.max(-1, Math.min(1, right[i])) * 32767, true);
          }
          try { handler.postMessage({ sr: ctx.sampleRate, pcm: toBase64(new Uint8Array(pcm.buffer)) }); } catch (_) {}
        };
        source.connect(node);
        node.connect(mute);
        mute.connect(ctx.destination);
        branch = { v, tap, node, mute };
      };
      // Removes only the capture branch; source -> speakers is never touched.
      const closeBranch = () => {
        const b = branch;
        branch = null;
        if (!b) return;
        b.node.onaudioprocess = null;
        try { b.tap.source.disconnect(b.node); } catch (_) {}
        try { b.node.disconnect(); } catch (_) {}
        try { b.mute.disconnect(); } catch (_) {}
      };
      const check = async () => {
        if (!active || busy) return;
        const v = pickMedia();
        if (branch && branch.v === v && readable(v) && branch.tap.ctx.state === 'running') return;
        closeBranch();
        if (!v || !readable(v)) return;
        busy = true;
        try {
          const tap = await tapFor(v);
          if (tap && active && !branch && pickMedia() === v && readable(v)) openBranch(v, tap);
        } catch (_) {
        } finally { busy = false; }
      };
      const onPlay = () => { check(); };
      const GESTURES = ['pointerdown', 'keydown', 'click'];
      Object.defineProperty(window, '__houseTvTap', { value: on => {
        if (on) {
          if (!active) {
            active = true;
            document.addEventListener('play', onPlay, true);
            for (const g of GESTURES) document.addEventListener(g, onPlay, true);
            timer = setInterval(check, 1000);
          }
          check();
        } else {
          active = false;
          clearInterval(timer);
          timer = 0;
          document.removeEventListener('play', onPlay, true);
          for (const g of GESTURES) document.removeEventListener(g, onPlay, true);
          closeBranch();
        }
      } });
    })();
    """

    init(root: URL) { self.root = root }

    func applicationDidFinishLaunching(_ notification: Notification) {
        let saved = UInt16(exactly: UserDefaults.standard.integer(forKey: portKey))
            .flatMap { NWEndpoint.Port(rawValue: $0) }
        startServer(port: saved ?? .any)
    }

    private func startServer(port: NWEndpoint.Port) {
        do {
            let server = try ArcadeServer(root: root, port: port, tvToken: tvToken)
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
        BootLog.note("showHouse")
        let url = URL(string: "http://\(loopback):\(port)/arcade/")!
        origin = url
        let config = WKWebViewConfiguration()
        if #available(macOS 12.3, *) { config.preferences.isElementFullscreenEnabled = true }
        let cutoutEnabled = WKWebView.instancesRespond(to: Selector(("_setDrawsBackground:")))
        // With HOUSE_WALL_PERF each quad carries its send time.
        let outgoing = WallPerf.enabled ? "value && value.action === 'quad' ? { ...value, sentAt: Date.now() } : value" : "value"
        let bridge = """
        Object.defineProperty(window, 'houseDesktop', {
          value: Object.freeze({native: true, cutout: \(cutoutEnabled ? "true" : "false"),
            tvShare: true, pointerLock: true, stereo: true, tvToken: '\(tvToken)', postMessage(value) {
            window.webkit.messageHandlers.houseBrowser.postMessage(\(outgoing));
          }}), enumerable: true
        });
        if (!window.__renderConfig) window.__renderConfig = { maxDpr: 1.5 };
        """
        config.userContentController.addUserScript(WKUserScript(
            source: bridge, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        if WallPerf.enabled {
            config.userContentController.addUserScript(WKUserScript(
                source: WallPerf.script, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        }
        config.userContentController.add(self, name: "houseBrowser")
        let base = WKWebView(frame: .zero, configuration: config)
        if cutoutEnabled {
            base.setValue(false, forKey: "drawsBackground")
        }
        supportsCutout = cutoutEnabled
        base.navigationDelegate = self
        base.uiDelegate = self
        // CSS pixels are Cocoa points at this zoom, regardless of Retina scale.
        base.pageZoom = 1
        let frame = NSRect(x: 0, y: 0, width: 1360, height: 880)
        let content = NSView(frame: frame)
        content.wantsLayer = true
        content.layer?.masksToBounds = true
        base.frame = content.bounds
        base.autoresizingMask = [.width, .height]
        content.addSubview(base)
        let window = NSWindow(contentRect: frame, styleMask: [.titled, .closable, .miniaturizable, .resizable],
                              backing: .buffered, defer: false)
        window.title = "我的小屋 · 七扇门"
        window.backgroundColor = NSColor(calibratedRed: 0.086, green: 0.071, blue: 0.157, alpha: 1)
        window.collectionBehavior.insert(.fullScreenPrimary)
        window.contentMinSize = NSSize(width: 720, height: 540)
        window.contentView = content
        // Frame 0 of the opening covers WKWebView until the page has painted the same picture.
        let splash = SplashView(frame: content.bounds)
        splash.autoresizingMask = [.width, .height]
        content.addSubview(splash)
        bootOverlay = splash
        Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: 4_000_000_000)
            self?.liftSplash()
        }
        window.center()
        window.delegate = self
        self.window = window
        house = base
        keyMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            guard let self, event.keyCode == 53, event.window === self.window else { return event }
            // Mouse-look first: Esc only shows the cursor again, it never also leaves the room.
            if self.pointerLocked {
                if !event.isARepeat { self.unlockPointer(notifyHouse: true, reason: "escape") }
                return nil
            }
            // Holding Esc must never chain from cursor unlock into closing screens or leaving the room.
            if event.isARepeat { return nil }
            guard self.screen != nil, !self.parked else { return event }
            // Esc from the child content cannot bubble into the house DOM.
            // Respect the same overlay priority as the browser: multiplayer dialogs before cinema/webroom.
            self.house?.evaluateJavaScript("(window.houseNet?.handleEscape?.() || (window.houseStudy?.isOpen?.() ? (window.houseStudy.handleEscape(), true) : (window.houseStereo?.isOpen?.() ? (window.houseStereo.handleEscape(), true) : (window.houseCinema?.isOpen?.() ? (window.houseCinema.handleEscape(), true) : (window.houseWebRoom?.handleEscape ? (window.houseWebRoom.handleEscape(), true) : (window.houseWebRoom?.close?.(), true))))))")
            return nil
        }
        base.load(URLRequest(url: url))
        window.makeKeyAndOrderFront(nil)
        NSApp.activate()
    }

    private func makeScreen() -> WallWebView? {
        guard let content = window?.contentView else { return nil }
        let config = WKWebViewConfiguration()
        config.websiteDataStore = browserData
        config.mediaTypesRequiringUserActionForPlayback = []
        if #available(macOS 12.3, *) { config.preferences.isElementFullscreenEnabled = true }
        config.allowsAirPlayForMediaPlayback = true
        config.userContentController.addUserScript(WKUserScript(
            source: Self.mediaReporter, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        config.userContentController.add(self, name: Self.mediaHandler)
        config.userContentController.add(self, name: Self.stereoMetaHandler)
        config.userContentController.addUserScript(WKUserScript(
            source: Self.tvAudioTap, injectionTime: .atDocumentEnd, forMainFrameOnly: true, in: Self.tvWorld))
        config.userContentController.add(self, contentWorld: Self.tvWorld, name: Self.tvAudioHandler)
        let host = WallHostView(frame: NSRect(origin: .zero, size: wallBaseSize))
        host.wantsLayer = true
        host.layerContentsRedrawPolicy = .never
        host.isHidden = true
        host.layer?.masksToBounds = false
        host.skirt.backgroundColor = CGColor(srgbRed: 0x16 / 255.0, green: 0x12 / 255.0, blue: 0x14 / 255.0, alpha: 1)
        host.skirt.zPosition = -1
        host.skirt.isHidden = true
        host.layer?.addSublayer(host.skirt)
        let web = WallWebView(frame: host.bounds, configuration: config)
        web.autoresizingMask = [.width, .height]
        web.wantsLayer = true
        web.navigationDelegate = self
        web.uiDelegate = self
        web.customUserAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15"
        host.addSubview(web)
        content.addSubview(host)
        screenHost = host
        screen = web
        let sync: (WKWebView) -> Void = { [weak self] view in
            DispatchQueue.main.async { self?.sendState(view) }
        }
        observations = [
            web.observe(\.url, options: .new) { [weak self] view, _ in
                // Same-document (SPA) video switches never start a provisional navigation.
                DispatchQueue.main.async { self?.clearScreenMedia() }
                sync(view)
            },
            web.observe(\.title, options: .new) { view, _ in sync(view) },
            web.observe(\.isLoading, options: .new) { view, _ in sync(view) },
            web.observe(\.canGoBack, options: .new) { view, _ in sync(view) },
            web.observe(\.canGoForward, options: .new) { view, _ in sync(view) },
        ]
        return web
    }

    private func closeScreen() {
        // The TV is the screen: no screen, no Shared TV (tell the house page so it ends the share).
        if tvSharing { stopTvShare(notifyHouse: true) }
        parked = false
        screenPrivate = false
        privateRequested = false
        fillVideoActive = false
        parkToken &+= 1
        clearScreenMedia()
        let host = screenHost
        self.screenHost = nil
        guard let screen else { host?.removeFromSuperview(); return }
        self.screen = nil
        observations.removeAll()
        // The controller retains its handler (self): drop it so nothing outlives the screen.
        screen.configuration.userContentController.removeScriptMessageHandler(forName: Self.mediaHandler)
        screen.configuration.userContentController.removeScriptMessageHandler(forName: Self.stereoMetaHandler)
        screen.configuration.userContentController.removeScriptMessageHandler(
            forName: Self.tvAudioHandler, contentWorld: Self.tvWorld)
        screen.configuration.userContentController.removeAllUserScripts()
        if #available(macOS 12.0, *) { screen.pauseAllMediaPlayback(completionHandler: nil) }
        screen.stopLoading()
        screen.removeFromSuperview()
        host?.removeFromSuperview()
        browserError = nil
        commandURL = nil
        lastCoverUrl = ""
        lastCoverDataUrl = ""
        fetchingCoverUrl = ""
        lastStereoMeta.removeAll()
        window?.makeFirstResponder(house)
    }

    /// Closed-form 2D projective homography mapping [0,W]x[0,H] (bottom-left Cocoa coords)
    /// onto arbitrary 3D-projected screen corners (bl, br, tr, tl) in GPU CoreAnimation hardware!
    private func wallHomography(width W: CGFloat, height H: CGFloat,
                                bl: CGPoint, br: CGPoint, tr: CGPoint, tl: CGPoint) -> CATransform3D? {
        guard W > 0, H > 0 else { return nil }
        let dx1 = br.x - tr.x, dy1 = br.y - tr.y
        let dx2 = tl.x - tr.x, dy2 = tl.y - tr.y
        let sx = bl.x - br.x + tr.x - tl.x
        let sy = bl.y - br.y + tr.y - tl.y
        let det = dx1 * dy2 - dx2 * dy1
        guard det.isFinite, abs(det) > 1e-6 else { return nil }
        let g = (sx * dy2 - sy * dx2) / det
        let h = (dx1 * sy - dy1 * sx) / det
        guard g.isFinite, h.isFinite, 1 + g > 0.05, 1 + h > 0.05, 1 + g + h > 0.05 else { return nil }
        let a = (br.x - bl.x + g * br.x) / W
        let b = (tl.x - bl.x + h * tl.x) / H
        let c = bl.x
        let d = (br.y - bl.y + g * br.y) / W
        let e = (tl.y - bl.y + h * tl.y) / H
        let f = bl.y
        let gW = g / W, hH = h / H
        guard [a, b, c, d, e, f, gW, hH].allSatisfy(\.isFinite) else { return nil }
        var t = CATransform3DIdentity
        t.m11 = a;  t.m12 = d;  t.m13 = 0; t.m14 = gW
        t.m21 = b;  t.m22 = e;  t.m23 = 0; t.m24 = hH
        t.m31 = 0;  t.m32 = 0;  t.m33 = 1; t.m34 = 0
        t.m41 = c;  t.m42 = f;  t.m43 = 0; t.m44 = 1
        return t
    }

    /// Reorder WallHostView below/above house in-place without detaching it, so WebKit media never pauses.
    private func setWallBelowHouse(_ below: Bool) {
        guard supportsCutout, let content = window?.contentView,
              let house, let host = screenHost else { return }
        let bottomView: NSView = below ? host : house
        let ctx = Unmanaged.passUnretained(bottomView).toOpaque()
        content.sortSubviews({ a, b, rawCtx in
            guard let rawCtx else { return .orderedSame }
            let bottom = Unmanaged<NSView>.fromOpaque(rawCtx).takeUnretainedValue()
            if a === bottom && b !== bottom { return .orderedAscending }
            if b === bottom && a !== bottom { return .orderedDescending }
            return .orderedSame
        }, context: ctx)
    }

    private func setWallVisible(_ host: WallHostView, visible: Bool) {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        if visible {
            setWall(host, hidden: false, opacity: 1)
        } else if parked && keepAudioActive {
            // Keep WKWebView non-hidden so WebKit PageVisibility stays active and YouTube/Bilibili/NetEase never pause!
            setWall(host, hidden: false, opacity: 0)
        } else {
            setWall(host, hidden: true, opacity: 1)
        }
        CATransaction.commit()
    }

    /// A parked wall is placed every frame: touch visibility only when it really changes.
    private func setWall(_ host: WallHostView, hidden: Bool, opacity: Float) {
        if host.isHidden != hidden { host.isHidden = hidden }
        if let layer = host.layer, layer.opacity != opacity { layer.opacity = opacity }
    }

    private func placeWallQuad(_ host: WallHostView, quad: [String: Double]) {
        guard let content = window?.contentView,
              let blx = quad["blx"], let bly = quad["bly"],
              let brx = quad["brx"], let bry = quad["bry"],
              let trx = quad["trx"], let tryy = quad["try"],
              let tlx = quad["tlx"], let tly = quad["tly"],
              let viewport = quad["viewportHeight"],
              [blx, bly, brx, bry, trx, tryy, tlx, tly, viewport].allSatisfy(\.isFinite),
              viewport > 0 else {
            setWallVisible(host, visible: false)
            return
        }
        let scale = content.bounds.height / viewport
        let Hc = content.bounds.height
        let bl = CGPoint(x: blx * scale, y: Hc - bly * scale)
        let br = CGPoint(x: brx * scale, y: Hc - bry * scale)
        let tr = CGPoint(x: trx * scale, y: Hc - tryy * scale)
        let tl = CGPoint(x: tlx * scale, y: Hc - tly * scale)
        guard let t = wallHomography(width: wallBaseSize.width, height: wallBaseSize.height,
                                     bl: bl, br: br, tr: tr, tl: tl) else {
            setWallVisible(host, visible: false)
            return
        }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        if let layer = host.layer {
            if layer.anchorPoint != .zero { layer.anchorPoint = .zero }
            if layer.position != .zero { layer.position = .zero }
            layer.transform = t
        }
        setWall(host, hidden: false, opacity: 1)
        CATransaction.commit()
    }

    /// Messages arrive in order on the main thread, so the newest quad is simply placed. Waiting for the
    /// house's next presentation made the TV trail its cutout by one or two frames, unevenly.
    private func applyWallQuad(_ quad: [String: Double]?) {
        guard parked, let host = screenHost else { return }
        if let quad { placeWallQuad(host, quad: quad) }
        else { setWallVisible(host, visible: false) }
    }

    /// Full-bleed video mode inside the 3D wall screen (hides YouTube/Bilibili search bar & page chrome
    /// while preserving subtitles & controls, and leaves non-video pages like GitHub / YouTube Home untouched).
    private func applyWallFill(_ web: WallWebView, active: Bool, isParked: Bool? = nil) {
        fillVideoActive = active
        let parkedNow = isParked ?? parked
        let js = """
        (() => {
          const active = \(active ? "true" : "false");
          const isParked = \(parkedNow ? "true" : "false");
          let style = document.getElementById('__houseWallFillCSS');
          if (!style) {
            style = document.createElement('style');
            style.id = '__houseWallFillCSS';
            style.textContent = `
              html.__houseWallFill, html.__houseWallFill body {
                overflow: hidden !important; background: #000 !important;
              }
              html.__houseWallFill ytd-masthead,
              html.__houseWallFill #masthead-container,
              html.__houseWallFill #below,
              html.__houseWallFill #secondary,
              html.__houseWallFill #guide,
              html.__houseWallFill tp-yt-app-drawer,
              html.__houseWallFill ytd-mini-guide-renderer { display: none !important; }
              html.__houseWallFill ytd-watch-flexy,
              html.__houseWallFill #page-manager,
              html.__houseWallFill #primary,
              html.__houseWallFill #player,
              html.__houseWallFill #player-container-outer,
              html.__houseWallFill #player-container-inner,
              html.__houseWallFill #player-container,
              html.__houseWallFill ytd-player,
              html.__houseWallFill #container.ytd-player {
                transform: none !important; contain: none !important; overflow: visible !important;
              }
              html.__houseWallFill #movie_player,
              html.__houseWallFill .html5-video-player {
                position: fixed !important; inset: 0 !important;
                width: 100vw !important; height: 100vh !important;
                max-width: none !important; max-height: none !important;
                margin: 0 !important; padding: 0 !important;
                z-index: 2147483647 !important; background: #000 !important;
              }
              html.__houseWallFill #movie_player .html5-video-container,
              html.__houseWallFill .html5-video-player .html5-video-container {
                width: 100% !important; height: 100% !important;
              }
              html.__houseWallFill #movie_player video,
              html.__houseWallFill .html5-video-player video {
                position: absolute !important; inset: 0 !important;
                width: 100% !important; height: 100% !important;
                left: 0 !important; top: 0 !important;
                object-fit: contain !important;
              }
              /* Bilibili: hide top header, comments AND the bottom white danmaku-send bar */
              html.__houseWallFill .bili-header,
              html.__houseWallFill .right-container,
              html.__houseWallFill #commentapp,
              html.__houseWallFill .bpx-player-sending-area,
              html.__houseWallFill .bpx-player-sending-bar,
              html.__houseWallFill .bpx-player-dm-root-sending { display: none !important; }
              html.__houseWallFill .bpx-player-container {
                position: fixed !important; inset: 0 !important;
                width: 100vw !important; height: 100vh !important;
                max-width: none !important; max-height: none !important;
                z-index: 2147483647 !important; background: #000 !important;
              }
              html.__houseWallFill .bpx-player-primary-area,
              html.__houseWallFill .bpx-player-video-area,
              html.__houseWallFill .bpx-player-video-perch,
              html.__houseWallFill .bpx-player-video-wrap {
                width: 100% !important; height: 100% !important;
              }
              html.__houseWallFill .bpx-player-video-wrap video {
                width: 100% !important; height: 100% !important;
                object-fit: contain !important;
              }
              /* Netflix, iQIYI, Douyin full-bleed players + strip danmaku/comment input & login nudges */
              html.__houseWallFill .watch-video,
              html.__houseWallFill .NFPlayer,
              html.__houseWallFill .iqp-player,
              html.__houseWallFill #flashbox,
              html.__houseWallFill .xgplayer {
                position: fixed !important; inset: 0 !important;
                width: 100vw !important; height: 100vh !important;
                max-width: none !important; max-height: none !important;
                z-index: 2147483647 !important; background: #000 !important;
              }
              html.__houseWallFill .watch-video video,
              html.__houseWallFill .iqp-player video,
              html.__houseWallFill .xgplayer video {
                width: 100% !important; height: 100% !important;
                object-fit: contain !important;
              }
              html.__houseWallFill .xgplayer xg-danmu-send,
              html.__houseWallFill .xgplayer [class*="danmaku-input"],
              html.__houseWallFill .xgplayer [class*="danmu-input"],
              html.__houseWallFill .xgplayer [class*="danmu-send"],
              html.__houseWallFill .xgplayer [class*="DanmakuInput"],
              html.__houseWallFill .xgplayer [class*="login-guide"],
              html.__houseWallFill .xgplayer [class*="LoginGuide"],
              html.__houseWallFill .xgplayer [class*="clarity-tip"],
              html.__houseWallFill .xgplayer [class*="quality-tip"],
              html.__houseWallFill .xgplayer .xg-center-grid,
              html.__houseWallFill .iqp-barrage-input { display: none !important; }
              /* While parked in 3D roaming: pure uninterrupted cinema (hide bottom control bars, keep subtitles) */
              html.__houseWallFill.__houseWallParked xg-controls,
              html.__houseWallFill.__houseWallParked .xgplayer-controls,
              html.__houseWallFill.__houseWallParked .bpx-player-control-wrap,
              html.__houseWallFill.__houseWallParked .ytp-chrome-bottom,
              html.__houseWallFill.__houseWallParked .ytp-chrome-top,
              html.__houseWallFill.__houseWallParked .ytp-gradient-bottom,
              html.__houseWallFill.__houseWallParked .ytp-gradient-top,
              html.__houseWallFill.__houseWallParked .iqp-bottom { opacity: 0 !important; pointer-events: none !important; }
              video.__houseWallFillVideo {
                position: fixed !important; inset: 0 !important;
                width: 100vw !important; height: 100vh !important;
                max-width: none !important; max-height: none !important;
                z-index: 2147483647 !important; background: #000 !important;
                object-fit: contain !important;
              }
            `;
            (document.head || document.documentElement).appendChild(style);
          }
          document.querySelectorAll('video.__houseWallFillVideo').forEach(v => v.classList.remove('__houseWallFillVideo'));
          document.querySelectorAll('[data-house-hidden]').forEach(el => {
            el.style.removeProperty('display');
            el.removeAttribute('data-house-hidden');
          });
          const host = location.hostname || '', path = location.pathname || '';
          const isNetease = /(^|\\.)music\\.163\\.com$/i.test(host);
          if (!active) {
            document.documentElement.classList.remove('__houseWallFill', '__houseWallParked');
            if (window.__houseNeteaseVinyl) window.__houseNeteaseVinyl.set(false, false);
            if (isNetease && !window.__houseNeteaseMetaTimer && window.webkit?.messageHandlers?.houseStereoMeta) {
              let lastSig = '';
              const pushLite = () => {
                if (window.__houseNeteaseVinyl?.active?.()) return;
                const ply = document.querySelector('#g_player .ply, .m-playbar .ply');
                const isPlaying = !!(ply && (ply.classList.contains('pas') || /暂停/.test(ply.title || '')));
                const nameNode = document.querySelector('#g_player .fc1.f-fl, .m-playbar .name');
                const artNode = document.querySelector('#g_player .by, .m-playbar .by');
                const imgNode = document.querySelector('#g_player .head img, .m-playbar .head img');
                const timeNode = document.querySelector('#g_player .time, .m-playbar .time');
                const link = document.querySelector('#g_player a[href*="song?id="], .m-playbar a[href*="song?id="]');
                const idm = /song\\?id=(\\d{1,16})/.exec(link?.getAttribute('href') || '');
                const songUrl = idm ? 'https://music.163.com/#/song?id=' + idm[1] : '';
                const rawTitle = (nameNode?.textContent || '').trim();
                const rawArtist = (artNode?.textContent || '').trim();
                const timeStr = (timeNode?.textContent || '').trim();
                let hiCover = (imgNode?.getAttribute('src') || '').trim().replace(/param=\\d+y\\d+/i, 'param=420y420');
                if (hiCover.startsWith('//')) hiCover = 'https:' + hiCover;
                else if (/^http:\\/\\//i.test(hiCover)) hiCover = hiCover.replace(/^http:\\/\\//i, 'https://');
                if (!rawTitle && !songUrl) return;
                const sig = [rawTitle, rawArtist, isPlaying ? 1 : 0, timeStr, songUrl, hiCover].join('|');
                if (sig === lastSig) return;
                lastSig = sig;
                try {
                  window.webkit.messageHandlers.houseStereoMeta.postMessage({
                    title: rawTitle.slice(0, 120), artist: rawArtist.slice(0, 120),
                    playing: isPlaying, time: timeStr.slice(0, 40),
                    lyrics: [], activeIdx: -1, coverUrl: hiCover.slice(0, 512), songUrl,
                  });
                } catch (_) {}
              };
              pushLite();
              window.__houseNeteaseMetaTimer = setInterval(pushLite, 900);
            }
            window.dispatchEvent(new Event('resize'));
            return;
          }
          if (isNetease) {
            document.documentElement.classList.remove('__houseWallFill', '__houseWallParked');
            if (!window.__houseNeteaseVinyl) {
              const vs = document.createElement('style');
              vs.id = '__houseNeteaseVinylCSS';
              vs.textContent = `
                #__houseVinylStage {
                  position: fixed !important; inset: 0 !important; z-index: 2147483646 !important;
                  display: none; flex-direction: column;
                  background: radial-gradient(ellipse at 28% 48%, #473828 0%, #2d231a 55%, #1d1610 100%);
                  color: #f3ece2; font-family: "PingFang SC", "Hiragino Sans GB", -apple-system, sans-serif;
                  overflow: hidden; user-select: none;
                }
                #__houseVinylStage.on { display: flex !important; }
                #__houseVinylStage .hv-main {
                  flex: 1; display: grid; grid-template-columns: 44% 56%; align-items: center;
                  padding: 36px 56px 16px; min-height: 0; gap: 24px;
                }
                #__houseVinylStage .hv-left {
                  position: relative; display: flex; align-items: center; justify-content: center;
                  height: 100%;
                }
                #__houseVinylStage .hv-arm-hub {
                  position: absolute; top: 8%; left: 50%; width: 22px; height: 22px; margin-left: -11px;
                  border-radius: 50%; background: #f6f1e9; box-shadow: 0 2px 10px rgba(0,0,0,.45);
                  z-index: 4;
                }
                #__houseVinylStage .hv-arm {
                  position: absolute; top: calc(8% + 11px); left: 50%; width: 7px; height: 148px;
                  margin-left: -3.5px; background: linear-gradient(180deg, #faf6f0, #d8cfc4);
                  border-radius: 4px; transform-origin: 50% 0;
                  transform: rotate(-36deg); transition: transform .55s cubic-bezier(.22,1,.36,1);
                  box-shadow: 0 4px 12px rgba(0,0,0,.45); z-index: 3;
                }
                #__houseVinylStage .hv-arm::after {
                  content: ''; position: absolute; bottom: -10px; left: -6px;
                  width: 19px; height: 28px; border-radius: 4px; background: #f3ece2;
                  transform: rotate(22deg); box-shadow: 0 2px 8px rgba(0,0,0,.5);
                }
                #__houseVinylStage.playing .hv-arm { transform: rotate(-16deg); }
                #__houseVinylStage .hv-disc {
                  width: min(360px, 34vw, 56vh); height: min(360px, 34vw, 56vh);
                  border-radius: 50%; padding: 14px;
                  background: rgba(255, 236, 210, 0.08);
                  box-shadow: 0 20px 54px rgba(0, 0, 0, .55), inset 0 0 0 1px rgba(255,255,255,.06);
                  display: flex; align-items: center; justify-content: center;
                }
                #__houseVinylStage .hv-vinyl {
                  width: 100%; height: 100%; border-radius: 50%;
                  background:
                    repeating-radial-gradient(circle at 50% 50%,
                      rgba(255,255,255,.045) 0px, rgba(255,255,255,.045) 1px,
                      rgba(12,10,9,0) 2px, rgba(12,10,9,0) 6px),
                    radial-gradient(circle at 50% 50%, #1d1a18 0%, #0b0a09 62%, #191614 100%);
                  display: flex; align-items: center; justify-content: center;
                  animation: hvSpin 24s linear infinite; animation-play-state: paused;
                  box-shadow: inset 0 0 24px rgba(0,0,0,.9);
                }
                #__houseVinylStage.playing .hv-vinyl { animation-play-state: running; }
                @keyframes hvSpin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
                #__houseVinylStage .hv-cover {
                  width: 64%; height: 64%; border-radius: 50%; object-fit: cover;
                  background: radial-gradient(circle at 35% 35%, #d6985e, #6b4328 65%, #2b1a10 100%);
                  border: 5px solid #141110; box-shadow: 0 0 18px rgba(0,0,0,.6);
                }
                #__houseVinylStage .hv-right {
                  display: flex; flex-direction: column; height: 82%; min-height: 0;
                  justify-content: center; padding-right: 18px;
                }
                #__houseVinylStage .hv-title {
                  font-size: clamp(22px, 2.5vw, 34px); font-weight: 600; color: #fff8ee;
                  margin: 0 0 8px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
                }
                #__houseVinylStage .hv-meta {
                  font-size: 14px; color: rgba(235, 220, 200, .64); margin: 0 0 22px;
                  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
                }
                #__houseVinylStage .hv-lyrics {
                  flex: 1; min-height: 0; overflow-y: auto; scrollbar-width: none;
                  -webkit-mask-image: linear-gradient(180deg, transparent 0%, #000 18%, #000 78%, transparent 100%);
                  mask-image: linear-gradient(180deg, transparent 0%, #000 18%, #000 78%, transparent 100%);
                  padding: 40px 0 80px;
                }
                #__houseVinylStage .hv-lyrics::-webkit-scrollbar { display: none; }
                #__houseVinylStage .hv-line {
                  font-size: clamp(15px, 1.45vw, 20px); line-height: 2.25;
                  color: rgba(235, 222, 205, .36); transition: color .28s, font-size .28s, transform .28s;
                  white-space: pre-wrap;
                }
                #__houseVinylStage .hv-line.active {
                  color: #ffffff; font-weight: 600; font-size: clamp(18px, 1.75vw, 24px);
                  text-shadow: 0 2px 16px rgba(255, 215, 160, .28);
                }
                #__houseVinylStage .hv-bar {
                  height: 64px; padding: 0 28px; display: flex; align-items: center; justify-content: space-between;
                  background: rgba(16, 12, 9, .46); border-top: 1px solid rgba(255, 235, 210, .08);
                }
                #__houseVinylStage.parked .hv-bar { opacity: .72; pointer-events: none; }
                #__houseVinylStage .hv-mini {
                  display: flex; align-items: center; gap: 12px; min-width: 0; max-width: 34%;
                }
                #__houseVinylStage .hv-mini img {
                  width: 40px; height: 40px; border-radius: 6px; object-fit: cover;
                  background: #3a2a1e;
                }
                #__houseVinylStage .hv-mini-txt { min-width: 0; }
                #__houseVinylStage .hv-mini-name {
                  font-size: 14px; font-weight: 600; color: #fff6ea;
                  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
                }
                #__houseVinylStage .hv-mini-art {
                  font-size: 12px; color: rgba(235,220,200,.6);
                  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
                }
                #__houseVinylStage .hv-ctrl { display: flex; align-items: center; gap: 14px; }
                #__houseVinylStage .hv-ctrl button {
                  border: 0; background: rgba(255,244,230,.1); color: #fff6ea;
                  width: 38px; height: 38px; border-radius: 50%; cursor: pointer;
                  font-size: 16px; display: inline-flex; align-items: center; justify-content: center;
                }
                #__houseVinylStage .hv-ctrl button.hv-play {
                  width: 44px; height: 44px; background: rgba(255,244,230,.22); font-size: 18px;
                }
                #__houseVinylStage .hv-ctrl button:hover { background: rgba(255,244,230,.28); }
                #__houseVinylStage .hv-time { font-size: 12px; color: rgba(235,220,200,.68); min-width: 96px; text-align: right; }
              `;
              (document.head || document.documentElement).appendChild(vs);
              const root = document.createElement('div');
              root.id = '__houseVinylStage';
              const main = document.createElement('div'); main.className = 'hv-main';
              const left = document.createElement('div'); left.className = 'hv-left';
              const hub = document.createElement('div'); hub.className = 'hv-arm-hub';
              const arm = document.createElement('div'); arm.className = 'hv-arm';
              const disc = document.createElement('div'); disc.className = 'hv-disc';
              const vinyl = document.createElement('div'); vinyl.className = 'hv-vinyl';
              const cover = document.createElement('img'); cover.className = 'hv-cover'; cover.alt = '';
              vinyl.appendChild(cover); disc.appendChild(vinyl); left.append(hub, arm, disc);
              const right = document.createElement('div'); right.className = 'hv-right';
              const titleEl = document.createElement('h1'); titleEl.className = 'hv-title';
              const metaEl = document.createElement('p'); metaEl.className = 'hv-meta';
              const lyricsEl = document.createElement('div'); lyricsEl.className = 'hv-lyrics';
              right.append(titleEl, metaEl, lyricsEl);
              main.append(left, right);
              const bar = document.createElement('div'); bar.className = 'hv-bar';
              const mini = document.createElement('div'); mini.className = 'hv-mini';
              const miniImg = document.createElement('img'); miniImg.alt = '';
              const miniTxt = document.createElement('div'); miniTxt.className = 'hv-mini-txt';
              const miniName = document.createElement('div'); miniName.className = 'hv-mini-name';
              const miniArt = document.createElement('div'); miniArt.className = 'hv-mini-art';
              miniTxt.append(miniName, miniArt); mini.append(miniImg, miniTxt);
              const ctrl = document.createElement('div'); ctrl.className = 'hv-ctrl';
              const mkB = (txt, cls, sel) => {
                const b = document.createElement('button'); b.type = 'button'; b.textContent = txt;
                if (cls) b.className = cls;
                b.addEventListener('click', () => {
                  const target = document.querySelector(sel);
                  if (target) target.click();
                });
                return b;
              };
              const prevB = mkB('⏮', '', '#g_player .prv, .m-playbar .prv');
              const playB = mkB('▶', 'hv-play', '#g_player .ply, .m-playbar .ply');
              const nextB = mkB('⏭', '', '#g_player .nxt, .m-playbar .nxt');
              ctrl.append(prevB, playB, nextB);
              const timeEl = document.createElement('div'); timeEl.className = 'hv-time';
              bar.append(mini, ctrl, timeEl);
              root.append(main, bar);
              (document.body || document.documentElement).appendChild(root);
              let on = false, timer = 0, lastLyricSig = '', lastActiveIdx = -1, openedList = false, lastMetaSig = '';
              const metaHandler = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.houseStereoMeta;
              const sync = () => {
                if (!on) return;
                const ply = document.querySelector('#g_player .ply, .m-playbar .ply');
                const isPlaying = !!(ply && (ply.classList.contains('pas') || /暂停/.test(ply.title || '')));
                root.classList.toggle('playing', isPlaying);
                playB.textContent = isPlaying ? '⏸' : '▶';
                const nameNode = document.querySelector('#g_player .fc1.f-fl, .m-playbar .name');
                const artNode = document.querySelector('#g_player .by, .m-playbar .by');
                const imgNode = document.querySelector('#g_player .head img, .m-playbar .head img');
                const timeNode = document.querySelector('#g_player .time, .m-playbar .time');
                const rawTitle = (nameNode?.textContent || '').trim();
                const rawArtist = (artNode?.textContent || '').trim();
                const title = rawTitle || '网易云音乐 · 大厅黑胶大屏';
                const artist = rawArtist || '切回选歌界面点播歌曲，此处将同步黑胶与歌词';
                const timeStr = (timeNode?.textContent || '').trim();
                titleEl.textContent = title;
                metaEl.textContent = artist ? '歌手：' + artist : '';
                miniName.textContent = title;
                miniArt.textContent = artist;
                timeEl.textContent = timeStr;
                const rawSrc = (imgNode?.getAttribute('src') || '').trim();
                let hiCover = '';
                if (rawSrc) {
                  let hi = rawSrc.replace(/param=\\d+y\\d+/i, 'param=420y420');
                  if (hi.startsWith('//')) hi = 'https:' + hi;
                  else if (/^http:\\/\\//i.test(hi)) hi = hi.replace(/^http:\\/\\//i, 'https://');
                  hiCover = hi;
                  if (cover.src !== hi) cover.src = hi;
                  if (miniImg.src !== rawSrc) miniImg.src = rawSrc;
                }
                const rawLines = [...document.querySelectorAll('#g_playlist .listlyric p, .listlyric p')];
                if (!rawLines.length && !openedList) {
                  const listBtn = document.querySelector('#g_player .icn-list, .m-playbar .icn-list');
                  if (listBtn) { openedList = true; listBtn.click(); }
                }
                const lines = rawLines.filter(p => (p.textContent || '').trim());
                const texts = lines.map(p => (p.textContent || '').trim());
                const sig = texts.join('\\n');
                if (sig !== lastLyricSig) {
                  lastLyricSig = sig;
                  lyricsEl.replaceChildren();
                  if (texts.length) {
                    texts.forEach(t => {
                      const d = document.createElement('div'); d.className = 'hv-line'; d.textContent = t;
                      lyricsEl.appendChild(d);
                    });
                  } else {
                    const d = document.createElement('div'); d.className = 'hv-line active';
                    d.textContent = isPlaying ? '♪ 正在播放 · 畅听音乐中 ♪' : '点顶部「选歌 / 网易云主页」选择曲目播放';
                    lyricsEl.appendChild(d);
                  }
                  lastActiveIdx = -1;
                }
                let curIdx = lastActiveIdx;
                if (lines.length) {
                  const activeIdx = lines.findIndex(p => p.classList.contains('z-sel'));
                  if (activeIdx >= 0) curIdx = activeIdx;
                  if (activeIdx >= 0 && activeIdx !== lastActiveIdx) {
                    lastActiveIdx = activeIdx;
                    const nodes = lyricsEl.children;
                    for (let i = 0; i < nodes.length; i++) nodes[i].classList.toggle('active', i === activeIdx);
                    const cur = nodes[activeIdx];
                    if (cur) cur.scrollIntoView({ behavior: 'smooth', block: 'center' });
                  }
                }
                if (metaHandler) {
                  const sLink = document.querySelector('#g_player a[href*="song?id="], .m-playbar a[href*="song?id="]');
                  const sidm = /song\\?id=(\\d{1,16})/.exec(sLink?.getAttribute('href') || '');
                  const songUrl = sidm ? 'https://music.163.com/#/song?id=' + sidm[1] : '';
                  const mSig = [title, artist, isPlaying ? 1 : 0, timeStr, curIdx, hiCover, texts.length, songUrl].join('|');
                  if (mSig !== lastMetaSig) {
                    lastMetaSig = mSig;
                    try {
                      metaHandler.postMessage({
                        title: rawTitle.slice(0, 120),
                        artist: rawArtist.slice(0, 120),
                        playing: isPlaying,
                        time: timeStr.slice(0, 40),
                        lyrics: texts.slice(0, 160),
                        activeIdx: curIdx,
                        coverUrl: hiCover.slice(0, 512),
                        songUrl,
                      });
                    } catch (_) {}
                  }
                }
              };
              window.__houseNeteaseVinyl = {
                active() { return on; },
                set(enable, parkedNow) {
                  on = !!enable;
                  root.classList.toggle('on', on);
                  root.classList.toggle('parked', !!parkedNow);
                  if (on) {
                    sync();
                    if (!timer) timer = setInterval(sync, 450);
                  } else if (timer) {
                    clearInterval(timer); timer = 0;
                  }
                }
              };
            }
            window.__houseNeteaseVinyl.set(true, isParked);
            return;
          }
          const isYT = /(^|\\.)youtube\\.com$/i.test(host);
          const isBili = /(^|\\.)bilibili\\.com$/i.test(host);
          const isNetflix = /(^|\\.)netflix\\.com$/i.test(host);
          const isIqiyi = /(^|\\.)iqiyi\\.com$/i.test(host);
          const isDouyin = /(^|\\.)douyin\\.com$/i.test(host);
          if (isYT && !/^\\/(watch|shorts|live|embed)\\b/i.test(path)) {
            document.documentElement.classList.remove('__houseWallFill', '__houseWallParked');
            return;
          }
          if (isBili && !/^\\/(video|bangumi|cheese|festival)\\b/i.test(path) && !/^live\\./i.test(host)) {
            document.documentElement.classList.remove('__houseWallFill', '__houseWallParked');
            return;
          }
          if (isNetflix && !/^\\/watch\\b/i.test(path)) {
            document.documentElement.classList.remove('__houseWallFill', '__houseWallParked');
            return;
          }
          if (isIqiyi && !/^\\/(v_|w_)/i.test(path)) {
            document.documentElement.classList.remove('__houseWallFill', '__houseWallParked');
            return;
          }
          if (isDouyin && !/^\\/(video|jingxuan|discover|user|follow)/i.test(path) && path === '/') {
            const playing = [...document.querySelectorAll('video')].some(v => !v.paused && v.videoWidth >= 160);
            if (!playing) { document.documentElement.classList.remove('__houseWallFill', '__houseWallParked'); return; }
          }
          const vids = [...document.querySelectorAll('video')].filter(v => (v.videoWidth >= 160 && v.videoHeight >= 90) || !v.paused);
          if (!vids.length) {
            document.documentElement.classList.remove('__houseWallFill', '__houseWallParked');
            return;
          }
          const hasKnown = !!document.querySelector('#movie_player, .html5-video-player, .bpx-player-container, .watch-video, .NFPlayer, .iqp-player, .xgplayer');
          document.documentElement.classList.add('__houseWallFill');
          document.documentElement.classList.toggle('__houseWallParked', isParked);
          // Hide Douyin dynamic login-quality toast & danmaku-send box (which use hashed class names).
          if (isDouyin) {
            document.querySelectorAll('.xgplayer div, .xgplayer span, .xgplayer button').forEach(el => {
              if (el.children.length > 4) return;
              const txt = (el.textContent || '').trim();
              if (/^(登录后可发布弹幕|当前观看.+1080P|发条弹幕)/.test(txt)) {
                const box = el.closest('div') || el;
                box.setAttribute('data-house-hidden', '1');
                box.style.setProperty('display', 'none', 'important');
              }
            });
          }
          if (!hasKnown) {
            const best = vids.sort((a, b) => (b.videoWidth * b.videoHeight) - (a.videoWidth * a.videoHeight))[0];
            best.classList.add('__houseWallFillVideo');
          }
          window.dispatchEvent(new Event('resize'));
        })();
        """
        web.evaluateJavaScript(js, completionHandler: nil)
    }

    private func parkScreen(keepAudio: Bool, fillVideo: Bool, quad: [String: Double]?) {
        guard let screen, let host = screenHost else { return }
        parked = true
        keepAudioActive = keepAudio
        parkToken &+= 1
        let token = parkToken
        host.passThrough = true
        screen.passThrough = true
        applyWallFill(screen, active: fillVideo, isParked: true)
        if keepAudio {
            // Capture playing videos before transition; retry only if this park token is still active.
            screen.evaluateJavaScript("""
            (() => {
              const vs = [...document.querySelectorAll('video, audio')].filter(v => !v.paused && !v.ended);
              window.__houseParkGuard = { token: \(token), videos: vs };
            })();
            """, completionHandler: nil)
            for delay in [0.08, 0.26] {
                DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
                    guard let self, self.parked, self.keepAudioActive, self.parkToken == token,
                          let web = self.screen else { return }
                    web.evaluateJavaScript("""
                    (() => {
                      const g = window.__houseParkGuard;
                      if (!g || g.token !== \(token)) return;
                      g.videos.forEach(v => { if (v.paused && !v.ended) v.play().catch(() => {}); });
                    })();
                    """, completionHandler: nil)
                }
            }
        } else {
            if #available(macOS 12.0, *) { screen.pauseAllMediaPlayback(completionHandler: nil) }
        }
        window?.makeFirstResponder(house)
        setWallBelowHouse(true)
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        host.layer?.transform = CATransform3DIdentity
        host.frame = NSRect(origin: .zero, size: wallBaseSize)
        screen.frame = host.bounds
        CATransaction.commit()
        host.showSkirt(supportsCutout)
        if let quad { placeWallQuad(host, quad: quad) }
        else { setWallVisible(host, visible: false) }
    }

    private func placeScreen(_ host: WallHostView, rect: [String: Double]) {
        guard let content = window?.contentView,
              let x = rect["x"], let y = rect["y"], let width = rect["width"],
              let height = rect["height"], let viewport = rect["viewportHeight"],
              [x,y,width,height,viewport].allSatisfy(\.isFinite),
              width > 0, height > 0, viewport > 0 else { host.isHidden = true; return }
        // Reconcile CSS layout viewport units with content-view points and
        // translate top-left DOM coordinates into the bottom-left Cocoa view.
        let scale = content.bounds.height / viewport
        let wanted = NSRect(x: x * scale, y: content.bounds.height - (y + height) * scale,
                            width: width * scale, height: height * scale)
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        host.layer?.transform = CATransform3DIdentity
        host.layer?.opacity = 1
        host.frame = wanted.intersection(content.bounds)
        screen?.frame = host.bounds
        host.isHidden = host.frame.isEmpty
        CATransaction.commit()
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

    private func clearScreenMedia() {
        screenMedia = nil
        screenMediaAt = .distantPast
        screenMediaSentAt = .distantPast
    }

    /// A JSON number that is not a boolean (NSNumber bridges both).
    private static func number(_ value: Any?) -> Double? {
        guard let n = value as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID() else { return nil }
        let d = n.doubleValue
        return d.isFinite ? d : nil
    }

    private static func boolean(_ value: Any?) -> Bool? {
        guard let n = value as? NSNumber, CFGetTypeID(n) == CFBooleanGetTypeID() else { return nil }
        return n.boolValue
    }

    private func receiveMedia(_ message: WKScriptMessage) {
        guard let web = screen, message.webView === web, message.frameInfo.isMainFrame,
              let frameURL = website(message.frameInfo.request.url),
              frameURL.host == web.url?.host,
              let body = message.body as? [String: Any], body.count == 3 || body.count == 4,
              let t = Self.number(body["t"]), t >= 0, t < 1e7,
              let paused = Self.boolean(body["paused"]),
              let rawRate = Self.number(body["rate"]) else { return }
        // Optional Douyin clip id: only from douyin.com pages, digits only, 15-22 long.
        var vid: String?
        if body.count == 4 {
            let host = frameURL.host?.lowercased() ?? ""
            guard host == "douyin.com" || host.hasSuffix(".douyin.com"),
                  let raw = body["vid"] as? String,
                  raw.range(of: "^[0-9]{15,22}$", options: .regularExpression) != nil else { return }
            vid = raw
        }
        let rate = min(2.0, max(0.5, rawRate))
        let now = Date()
        var urgent = true
        if let old = screenMedia, let oldT = old["t"] as? Double,
           let oldPaused = old["paused"] as? Bool, let oldRate = old["rate"] as? Double {
            let expected = oldT + (oldPaused ? 0 : now.timeIntervalSince(screenMediaAt) * oldRate)
            urgent = oldPaused != paused || oldRate != rate || abs(t - expected) > 1.0
                || (old["vid"] as? String) != vid
        }
        var media: [String: Any] = ["t": (t * 100).rounded() / 100, "paused": paused, "rate": rate]
        if let vid { media["vid"] = vid }
        screenMedia = media
        screenMediaAt = now
        // Pause/play/seek/rate go out at once; steady playback is a ~1.5 s heartbeat at most.
        if urgent || now.timeIntervalSince(screenMediaSentAt) >= 1.4 {
            screenMediaSentAt = now
            sendState(web)
        }
    }

    // MARK: Pointer lock (mouse-look)

    /// Hides and freezes the cursor and streams raw mouse deltas into the house page.
    /// Only while the house window is key and no docked screen needs the cursor.
    private func lockPointer(id: Int, game: Bool) {
        guard let window, window.isKeyWindow, NSApp.isActive, screen == nil || parked else {
            house?.evaluateJavaScript("window.housePointerUnlocked?.(\(id));", completionHandler: nil)
            return
        }
        if pointerLocked {
            releaseGameButtons()
            pointerLockId = id
            pointerGame = game
            return
        }
        // Only enter mouse-look if Core Graphics actually disassociates the cursor.
        guard CGAssociateMouseAndMouseCursorPosition(0) == .success else {
            house?.evaluateJavaScript("window.housePointerUnlocked?.(\(id));", completionHandler: nil)
            return
        }
        mouseDisassociated = true
        pointerLocked = true
        pointerLockId = id
        pointerGame = game
        lockScroll = 0
        lockDeltaX = 0
        lockDeltaY = 0
        prevAcceptsMouseMoved = window.acceptsMouseMovedEvents
        window.acceptsMouseMovedEvents = true
        if !cursorHidden { cursorHidden = true; NSCursor.hide() }
        if let mouseMonitor { NSEvent.removeMonitor(mouseMonitor) }
        mouseMonitor = NSEvent.addLocalMonitorForEvents(matching: [.mouseMoved, .leftMouseDragged, .rightMouseDragged, .otherMouseDragged,
                                                                  .leftMouseDown, .leftMouseUp, .rightMouseDown, .rightMouseUp,
                                                                  .otherMouseDown, .otherMouseUp, .scrollWheel]) { [weak self] event in
            guard let self, self.pointerLocked, event.window === self.window else { return event }
            if self.pointerGame {
                if self.forwardGameInput(event) { return nil }
            } else if [.rightMouseDown, .rightMouseUp, .otherMouseDown, .otherMouseUp, .otherMouseDragged, .scrollWheel].contains(event.type) {
                return event
            }
            // Retarget left clicks while locked to the center crosshair so a HUD bar under
            // the frozen real cursor can never hijack or miss a 3D world click.
            if event.type == .leftMouseDown {
                self.house?.evaluateJavaScript("window.housePointerClick?.();", completionHandler: nil)
                return nil
            }
            if event.type == .leftMouseUp { return nil }
            let dx = Double(event.deltaX), dy = Double(event.deltaY)
            if dx.isFinite { self.lockDeltaX += min(200, max(-200, dx)) }
            if dy.isFinite { self.lockDeltaY += min(200, max(-200, dy)) }
            return event
        }
        lockFlushTimer?.invalidate()
        lockFlushTimer = nil
        if #available(macOS 14.0, *) {
            if let old = lockDisplayLink as? CADisplayLink { old.invalidate() }
            let link = window.displayLink(target: self, selector: #selector(onLockDisplayLink(_:)))
            link.add(to: .main, forMode: .common)
            lockDisplayLink = link
        } else {
            let timer = Timer(timeInterval: 0.016, repeats: true) { [weak self] _ in
                MainActor.assumeIsolated { self?.flushPointerDeltas() }
            }
            RunLoop.main.add(timer, forMode: .common)
            lockFlushTimer = timer
        }
    }

    /// Buttons and wheel for a cabinet game. Returns true when the event was consumed.
    private func forwardGameInput(_ event: NSEvent) -> Bool {
        let down: Bool, button: Int
        switch event.type {
        case .leftMouseDown, .leftMouseUp: (button, down) = (0, event.type == .leftMouseDown)
        case .rightMouseDown, .rightMouseUp: (button, down) = (2, event.type == .rightMouseDown)
        case .otherMouseDown, .otherMouseUp:
            guard event.buttonNumber == 2 else { return true }
            (button, down) = (1, event.type == .otherMouseDown)
        case .scrollWheel:
            forwardGameScroll(event)
            return true
        default: return false
        }
        // The newest aim reaches the game before the shot does.
        flushPointerDeltas()
        guard pointerLocked else { return true }
        if down {
            heldButtons.insert(button)
        } else if heldButtons.remove(button) == nil {
            return true
        }
        house?.evaluateJavaScript("window.housePointerButton?.(\(button),\(down));", completionHandler: nil)
        return true
    }

    private func forwardGameScroll(_ event: NSEvent) {
        // Trackpad momentum must not spin through the weapons.
        guard event.momentumPhase.isEmpty else { return }
        let delta = Double(event.scrollingDeltaY)
        guard delta.isFinite, delta != 0 else { return }
        if event.hasPreciseScrollingDeltas {
            lockScroll += delta
            guard abs(lockScroll) >= 12 else { return }
        } else {
            lockScroll = delta
        }
        let step = lockScroll > 0 ? -1 : 1
        lockScroll = 0
        house?.evaluateJavaScript("window.housePointerWheel?.(\(step));", completionHandler: nil)
    }

    private func releaseGameButtons() {
        for button in heldButtons.sorted() {
            house?.evaluateJavaScript("window.housePointerButton?.(\(button),false);", completionHandler: nil)
        }
        heldButtons.removeAll()
    }

    @objc private func onLockDisplayLink(_ sender: AnyObject) {
        flushPointerDeltas()
    }

    /// ~60 fps: one batched JS call per frame instead of one per mouse event.
    private func flushPointerDeltas() {
        guard pointerLocked else { return }
        guard window?.isKeyWindow == true, NSApp.isActive else { unlockPointer(notifyHouse: true, reason: "blur"); return }
        let dx = lockDeltaX, dy = lockDeltaY
        lockDeltaX = 0
        lockDeltaY = 0
        guard dx != 0 || dy != 0, dx.isFinite, dy.isFinite else { return }
        let js = String(format: "window.housePointerMove?.(%.3f,%.3f);", dx, dy)
        house?.evaluateJavaScript(js, completionHandler: nil)
    }

    /// Always safe to call: every step is guarded and reassociation retries until CG succeeds.
    /// `reason` tells the house why: "escape" (the key monitor only), "blur", or nil.
    private func unlockPointer(notifyHouse: Bool, reason: String? = nil) {
        let wasLocked = pointerLocked
        let releasedId = pointerLockId
        pointerLocked = false
        releaseGameButtons()
        pointerGame = false
        if let mouseMonitor { NSEvent.removeMonitor(mouseMonitor) }
        mouseMonitor = nil
        lockFlushTimer?.invalidate()
        lockFlushTimer = nil
        if #available(macOS 14.0, *), let link = lockDisplayLink as? CADisplayLink {
            link.invalidate()
        }
        lockDisplayLink = nil
        lockDeltaX = 0
        lockDeltaY = 0
        if wasLocked {
            window?.acceptsMouseMovedEvents = prevAcceptsMouseMoved
        }
        if mouseDisassociated {
            if CGAssociateMouseAndMouseCursorPosition(1) == .success {
                mouseDisassociated = false
            }
        }
        if cursorHidden { cursorHidden = false; NSCursor.unhide() }
        if notifyHouse && wasLocked {
            let why = reason.map { ",'\($0)'" } ?? ""
            house?.evaluateJavaScript("window.housePointerUnlocked?.(\(releasedId)\(why));", completionHandler: nil)
        }
    }

    func windowDidResignKey(_ notification: Notification) {
        unlockPointer(notifyHouse: true, reason: "blur")
    }

    func windowDidBecomeKey(_ notification: Notification) {
        checkHouseAfterReturn()
    }

    func applicationDidBecomeActive(_ notification: Notification) {
        checkHouseAfterReturn()
    }

    /// WebKit can drop the house's WebGL context while the app is in the background: ask the page to
    /// recover, and keep a parked wall screen behind the house.
    private func checkHouseAfterReturn() {
        house?.evaluateJavaScript("window.houseCheckGl?.()", completionHandler: nil)
        if parked { setWallBelowHouse(true) }
    }

    func windowWillClose(_ notification: Notification) {
        unlockPointer(notifyHouse: false)
    }

    func windowWillEnterFullScreen(_ notification: Notification) {
        unlockPointer(notifyHouse: true)
    }

    func windowWillExitFullScreen(_ notification: Notification) {
        unlockPointer(notifyHouse: true)
    }

    func applicationWillResignActive(_ notification: Notification) {
        unlockPointer(notifyHouse: true, reason: "blur")
    }

    // Full screen dropped the lock on the way in or out: take it back once the window has settled.
    func windowDidEnterFullScreen(_ notification: Notification) {
        house?.evaluateJavaScript("window.houseImmersion?.relock();", completionHandler: nil)
    }

    func windowDidExitFullScreen(_ notification: Notification) {
        house?.evaluateJavaScript("window.houseImmersion?.relock();", completionHandler: nil)
    }

    // MARK: Shared TV

    private static func tvWidth(_ value: Any?) -> Double {
        (number(value) ?? 1280) >= 1280 ? 1280 : 960
    }

    private func startTvShare(width: Double) {
        guard server != nil else { return }
        tvTargetWidth = width
        tvGeneration &+= 1
        tvSharing = true
        tvSnapshotInFlight = false
        tvEncodeBusy = false
        tvTimer?.invalidate()
        let timer = Timer(timeInterval: 1.0 / 24.0, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.tvTick() }
        }
        RunLoop.main.add(timer, forMode: .common)
        tvTimer = timer
        setTvTap(true)
        startAppAudioCapture(generation: tvGeneration)
        tvTick()
    }

    private func startAppAudioCapture(generation: Int) {
        stopAppAudioCapture()
        guard #available(macOS 13.0, *), let srv = server else { return }
        let cap = AppAudioCapturer { pcm, rate in
            srv.sendTvAudio(pcm, sampleRate: rate)
        }
        sckAudioCapturer = cap
        cap.start { [weak self] ok in
            DispatchQueue.main.async { [weak self] in
                guard let self, self.tvSharing, self.tvGeneration == generation else {
                    cap.stop(); return
                }
                self.sckAudioActive = ok
                if !ok && !self.sckAudioDeniedNotified {
                    self.sckAudioDeniedNotified = true
                    self.house?.evaluateJavaScript(
                        "window.dispatchEvent(new CustomEvent('house:tv-audio-status', { detail: 'denied' }));",
                        completionHandler: nil)
                }
            }
        }
    }

    private func stopAppAudioCapture() {
        sckAudioActive = false
        if #available(macOS 13.0, *), let cap = sckAudioCapturer as? AppAudioCapturer {
            cap.stop()
        }
        sckAudioCapturer = nil
    }

    private func stopTvShare(notifyHouse: Bool) {
        let wasSharing = tvSharing
        tvSharing = false
        tvGeneration &+= 1
        tvSnapshotID &+= 1
        tvTimer?.invalidate()
        tvTimer = nil
        tvSnapshotInFlight = false
        tvEncodeBusy = false
        setTvTap(false)
        stopAppAudioCapture()
        guard wasSharing else { return }
        server?.closeTvClient()
        if notifyHouse {
            house?.evaluateJavaScript("window.dispatchEvent(new Event('house:tv-native-stopped'));", completionHandler: nil)
        }
    }

    /// One paced frame: per-snapshot IDs prevent expired callbacks from clearing newer guards,
    /// and generation validation happens before sending encoded JPEGs to prevent cross-session leaks.
    private func tvTick() {
        guard tvSharing, !screenPrivate, let web = screen else { return }   // no screen yet: just skip this tick
        if tvSnapshotInFlight {
            // A snapshot that never calls back must not freeze the stream.
            guard Date().timeIntervalSince(tvSnapshotStartedAt) > 2 else { return }
            tvSnapshotInFlight = false
        }
        let config = WKSnapshotConfiguration()
        config.snapshotWidth = NSNumber(value: max(320, Int((tvTargetWidth / max(1.0, window?.backingScaleFactor ?? 2.0)).rounded())))
        config.afterScreenUpdates = false
        let generation = tvGeneration
        tvSnapshotID &+= 1
        let snapID = tvSnapshotID
        tvSnapshotInFlight = true
        tvSnapshotStartedAt = Date()
        web.takeSnapshot(with: config) { [weak self] image, _ in
            MainActor.assumeIsolated {
                guard let self, self.tvGeneration == generation else { return }
                if self.tvSnapshotID == snapID { self.tvSnapshotInFlight = false }
                guard self.tvSharing, !self.tvEncodeBusy, let image, let server = self.server else { return }
                var rect = NSRect(origin: .zero, size: image.size)
                guard let cgImage = image.cgImage(forProposedRect: &rect, context: nil, hints: nil) else { return }
                self.tvEncodeBusy = true
                self.tvEncodeQueue.async { [weak self] in
                    let jpeg = encodeJpeg(cgImage)
                    DispatchQueue.main.async { [weak self] in
                        guard let self, self.tvGeneration == generation else { return }
                        self.tvEncodeBusy = false
                        if self.tvSharing, let jpeg { server.sendTvFrame(jpeg) }
                    }
                }
            }
        }
    }

    /// Wakes or sleeps the dormant audio tap inside the wall page (its own JS world).
    private func setTvTap(_ on: Bool) {
        guard let screen else { return }
        screen.callAsyncJavaScript("window.__houseTvTap?.(on);", arguments: ["on": on],
                                   in: nil, in: Self.tvWorld, completionHandler: nil)
    }

    private func receiveTvAudio(_ message: WKScriptMessage) {
        guard tvSharing, !screenPrivate, !sckAudioActive, let web = screen, message.webView === web, message.frameInfo.isMainFrame,
              message.world.name == Self.tvWorldName,
              let frameURL = website(message.frameInfo.request.url), frameURL.host == web.url?.host,
              let body = message.body as? [String: Any], body.count == 2,
              let rate = Self.number(body["sr"]), rate >= 8000, rate <= 96000, rate == rate.rounded(),
              let text = body["pcm"] as? String, !text.isEmpty, text.utf8.count <= 65_536,
              let pcm = Data(base64Encoded: text), pcm.count >= 4, pcm.count % 4 == 0,
              let server else { return }
        server.sendTvAudio(pcm, sampleRate: UInt32(rate))
    }

    private nonisolated func runProcess(_ path: String, _ args: [String], timeout: TimeInterval = 4.0) -> (Int32, String, String) {
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: path)
        proc.arguments = args
        let outPipe = Pipe(), errPipe = Pipe()
        proc.standardOutput = outPipe
        proc.standardError = errPipe
        let done = DispatchSemaphore(value: 0)
        proc.terminationHandler = { _ in done.signal() }
        do {
            try proc.run()
        } catch {
            return (-1, "", error.localizedDescription)
        }
        let group = DispatchGroup()
        var outData = Data(), errData = Data()
        group.enter()
        DispatchQueue.global(qos: .utility).async {
            outData = outPipe.fileHandleForReading.readDataToEndOfFile()
            group.leave()
        }
        group.enter()
        DispatchQueue.global(qos: .utility).async {
            errData = errPipe.fileHandleForReading.readDataToEndOfFile()
            group.leave()
        }
        if done.wait(timeout: .now() + timeout) == .timedOut {
            proc.terminate()
            return (-2, "", "timeout")
        }
        guard group.wait(timeout: .now() + 1.0) == .success else {
            return (proc.terminationStatus, "", "pipe-timeout")
        }
        let outStr = String(data: outData, encoding: .utf8) ?? ""
        let errStr = String(data: errData, encoding: .utf8) ?? ""
        return (proc.terminationStatus, outStr.trimmingCharacters(in: .whitespacesAndNewlines), errStr.trimmingCharacters(in: .whitespacesAndNewlines))
    }

    private nonisolated func sendStereoStatus(_ payload: [String: Any]) {
        guard let bytes = try? JSONSerialization.data(withJSONObject: payload),
              let json = String(data: bytes, encoding: .utf8) else { return }
        DispatchQueue.main.async { [weak self] in
            self?.house?.evaluateJavaScript("window.houseStereo?.onNativeStatus?.(\(json));", completionHandler: nil)
        }
    }

    private nonisolated func postMediaKey(_ keyType: Int32) -> Bool {
        guard AXIsProcessTrusted() else { return false }
        func send(down: Bool) {
            let flags = NSEvent.ModifierFlags(rawValue: down ? 0xa00 : 0xb00)
            let data1 = Int((keyType << 16) | ((down ? 0xa : 0xb) << 8))
            if let ev = NSEvent.otherEvent(
                with: .systemDefined, location: .zero, modifierFlags: flags,
                timestamp: 0, windowNumber: 0, context: nil, subtype: 8, data1: data1, data2: -1
            ), let cg = ev.cgEvent {
                cg.post(tap: .cghidEventTap)
            }
        }
        DispatchQueue.main.async {
            send(down: true)
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.02) { send(down: false) }
        }
        return true
    }

    // The study's Apple Books shortcut; nothing else is accepted. WeRead is shown on the wall.
    private func handleReading(_ data: [String: Any]) {
        guard let app = data["app"] as? String, let cmd = data["cmd"] as? String else { return }
        let workspace = NSWorkspace.shared
        switch (app, cmd) {
        case ("books", "launch"):
            let url = workspace.urlForApplication(withBundleIdentifier: "com.apple.iBooksX")
                ?? URL(fileURLWithPath: "/System/Applications/Books.app")
            workspace.openApplication(at: url, configuration: NSWorkspace.OpenConfiguration())
        default:
            return
        }
    }

    private func handleStereo(_ data: [String: Any]) {
        let app = (data["app"] as? String) ?? "music"
        let cmd = (data["cmd"] as? String) ?? "status"
        let volVal = Self.number(data["value"]).map { max(0, min(100, Int($0.rounded()))) }
        guard ["music", "netease"].contains(app),
              ["status", "playpause", "play", "pause", "next", "prev", "launch", "volume", "openweb"].contains(cmd) else { return }

        if cmd == "openweb" && app == "netease" {
            if let u = URL(string: "https://music.163.com") { NSWorkspace.shared.open(u) }
            return
        }

        let musicRunning = NSWorkspace.shared.runningApplications.contains { $0.bundleIdentifier == "com.apple.Music" }
        let neteaseRunning = NSWorkspace.shared.runningApplications.contains { $0.bundleIdentifier == "com.netease.163music" }

        stereoQueue.async { [weak self] in
            guard let self else { return }

            if app == "music" {
                if cmd == "launch" {
                    let (rc, _, _) = self.runProcess("/usr/bin/open", ["-b", "com.apple.Music"])
                    if rc != 0 { _ = self.runProcess("/usr/bin/open", ["-a", "Music"]) }
                    self.sendStereoStatus(["app": "music", "running": true, "state": "stopped", "hint": "已启动 Apple Music，点播放即可同步"])
                    return
                }
                if !musicRunning && cmd == "status" {
                    self.sendStereoStatus(["app": "music", "running": false, "state": "stopped", "title": "", "artist": "", "volume": 60])
                    return
                }
                var actionScript: String? = nil
                switch cmd {
                case "playpause": actionScript = "tell application \"Music\" to playpause"
                case "play": actionScript = "tell application \"Music\" to play"
                case "pause": actionScript = "tell application \"Music\" to pause"
                case "next": actionScript = "tell application \"Music\" to next track"
                case "prev": actionScript = "tell application \"Music\" to previous track"
                case "volume":
                    if let v = volVal { actionScript = "tell application \"Music\" to set sound volume to \(v)" }
                default: break
                }
                if let s = actionScript {
                    let (rc, _, err) = self.runProcess("/usr/bin/osascript", ["-e", s])
                    if rc != 0 && err.contains("-1743") {
                        self.sendStereoStatus(["app": "music", "running": true, "permissionDenied": true,
                            "hint": "请在「系统设置 → 隐私与安全性 → 自动化」中允许我的小屋控制「音乐」"])
                        return
                    }
                }
                let query = """
                tell application "Music"
                  set st to player state as string
                  set v to sound volume
                  if st is "playing" or st is "paused" then
                    set t to name of current track
                    set a to artist of current track
                    return st & tab & v & tab & t & tab & a
                  else
                    return st & tab & v & tab & "" & tab & ""
                  end if
                end tell
                """
                let (rc, out, err) = self.runProcess("/usr/bin/osascript", ["-e", query])
                if rc != 0 {
                    let denied = err.contains("-1743")
                    self.sendStereoStatus(["app": "music", "running": musicRunning, "permissionDenied": denied,
                        "state": "stopped", "title": "", "artist": "",
                        "hint": denied ? "请在「系统设置 → 隐私与安全性 → 自动化」中允许我的小屋控制「音乐」" : "未连接到 Apple Music"])
                    return
                }
                let cols = out.components(separatedBy: "\t")
                let st = cols.indices.contains(0) ? cols[0] : "stopped"
                let vol = cols.indices.contains(1) ? (Int(cols[1]) ?? 60) : 60
                let title = cols.indices.contains(2) ? cols[2] : ""
                let artist = cols.indices.contains(3) ? cols[3] : ""
                self.sendStereoStatus(["app": "music", "running": true, "state": st, "volume": vol, "title": title, "artist": artist])
                return
            }

            // NetEase Cloud Music (com.netease.163music)
            if cmd == "launch" {
                let (rc, _, _) = self.runProcess("/usr/bin/open", ["-b", "com.netease.163music"])
                if rc != 0 { _ = self.runProcess("/usr/bin/open", ["-a", "NeteaseMusic"]) }
                self.sendStereoStatus(["app": "netease", "running": true, "hint": "已启动网易云音乐，可直接在网易云或音响面板控制播放"])
                return
            }
            var hint = ""
            if cmd == "volume", let v = volVal {
                _ = self.runProcess("/usr/bin/osascript", ["-e", "set volume output volume \(v)"])
            } else if cmd == "playpause" || cmd == "play" || cmd == "pause" {
                if !self.postMediaKey(16) {
                    hint = "提示：开启「系统设置 → 辅助功能」授权后可一键遥控网易云播放/切歌，或使用键盘 F8 媒体键"
                }
            } else if cmd == "next" {
                if !self.postMediaKey(17) {
                    hint = "提示：开启「系统设置 → 辅助功能」授权后可一键切下一首，或使用键盘 F9 媒体键"
                }
            } else if cmd == "prev" {
                if !self.postMediaKey(18) {
                    hint = "提示：开启「系统设置 → 辅助功能」授权后可一键切上一首，或使用键盘 F7 媒体键"
                }
            }
            let (_, volOut, _) = self.runProcess("/usr/bin/osascript", ["-e", "output volume of (get volume settings)"])
            let sysVol = Int(volOut) ?? 60
            self.sendStereoStatus(["app": "netease", "running": neteaseRunning, "volume": sysVol, "hint": hint])
        }
    }

    private func receiveStereoMeta(_ message: WKScriptMessage) {
        guard let web = screen, message.webView === web, message.frameInfo.isMainFrame,
              let frameHost = message.frameInfo.request.url?.host?.lowercased(),
              frameHost == "163.com" || frameHost.hasSuffix(".163.com"),
              let body = message.body as? [String: Any] else { return }
        let title = String((body["title"] as? String ?? "").prefix(120))
        let artist = String((body["artist"] as? String ?? "").prefix(120))
        let playing = Self.boolean(body["playing"]) ?? false
        let time = String((body["time"] as? String ?? "").prefix(40))
        let rawLyrics = (body["lyrics"] as? [String]) ?? []
        let lyrics = Array(rawLyrics.prefix(160).map { String($0.prefix(200)) })
        let activeIdx = Int(Self.number(body["activeIdx"]) ?? -1)
        let coverUrl = String((body["coverUrl"] as? String ?? "").prefix(512))
        let rawSongUrl = String((body["songUrl"] as? String ?? "").prefix(120))
        let songUrl = rawSongUrl.range(of: #"^https://music\.163\.com/#/song\?id=\d{1,16}$"#, options: .regularExpression) != nil ? rawSongUrl : ""
        var payload: [String: Any] = [
            "title": title, "artist": artist, "playing": playing,
            "time": time, "lyrics": lyrics, "activeIdx": activeIdx, "coverUrl": coverUrl, "songUrl": songUrl
        ]
        if !coverUrl.isEmpty && coverUrl == lastCoverUrl && !lastCoverDataUrl.isEmpty {
            payload["coverDataUrl"] = lastCoverDataUrl
        }
        lastStereoMeta = payload
        forwardStereoMeta(payload)
        if !coverUrl.isEmpty && coverUrl != lastCoverUrl && coverUrl != fetchingCoverUrl,
           let u = URL(string: coverUrl), u.scheme == "https",
           let h = u.host?.lowercased(),
           h == "126.net" || h.hasSuffix(".126.net") || h == "163.com" || h.hasSuffix(".163.com") {
            fetchingCoverUrl = coverUrl
            var req = URLRequest(url: u, cachePolicy: .returnCacheDataElseLoad, timeoutInterval: 5.0)
            req.httpMethod = "GET"
            URLSession.shared.dataTask(with: req) { [weak self] data, resp, err in
                let dataUrl: String?
                if err == nil, let data, data.count > 0, data.count <= 1_048_576,
                   let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode),
                   let rawMime = http.mimeType?.lowercased(), rawMime.hasPrefix("image/") {
                    dataUrl = "data:\(rawMime);base64,\(data.base64EncodedString())"
                } else {
                    dataUrl = nil
                }
                DispatchQueue.main.async { [weak self] in
                    guard let self else { return }
                    if self.fetchingCoverUrl == coverUrl { self.fetchingCoverUrl = "" }
                    guard self.screen === web, let dataUrl else { return }
                    self.lastCoverUrl = coverUrl
                    self.lastCoverDataUrl = dataUrl
                    if (self.lastStereoMeta["coverUrl"] as? String) == coverUrl {
                        self.lastStereoMeta["coverDataUrl"] = dataUrl
                        self.forwardStereoMeta(self.lastStereoMeta)
                    }
                }
            }.resume()
        }
    }

    private func forwardStereoMeta(_ payload: [String: Any]) {
        house?.callAsyncJavaScript("window.houseStereo?.onWebVinylState?.(payload);",
                                   arguments: ["payload": payload], in: nil, in: .page, completionHandler: nil)
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        if message.name == Self.mediaHandler { receiveMedia(message); return }
        if message.name == Self.stereoMetaHandler { receiveStereoMeta(message); return }
        if message.name == Self.tvAudioHandler { receiveTvAudio(message); return }
        guard message.name == "houseBrowser", message.webView === house, message.frameInfo.isMainFrame,
              let frameURL = message.frameInfo.request.url, isHouseURL(frameURL),
              let data = message.body as? [String: Any], let action = data["action"] as? String else { return }
        if action == "splashPainted" {
            BootLog.note("splashPainted")
            logConnections(after: 0)
            logConnections(after: 3)
            liftSplash()
            return
        }
        if action == "startTvShare" { startTvShare(width: Self.tvWidth(data["width"])); return }
        if action == "stopTvShare" { stopTvShare(notifyHouse: false); return }
        if action == "tvQuality" { tvTargetWidth = Self.tvWidth(data["width"]); return }
        if action == "wallPerf" { if WallPerf.enabled { wallPerf.report(parked: parked, frameP95: Self.number(data["p95"]) ?? 0) }; return }
        if action == "lockPointer" { lockPointer(id: Int(Self.number(data["id"]) ?? 0), game: Self.boolean(data["game"]) ?? false); return }
        if action == "unlockPointer" { unlockPointer(notifyHouse: false); return }
        if action == "stereo" { handleStereo(data); return }
        if action == "reading" { handleReading(data); return }
        // A docked screen needs the real cursor.
        if action == "open" { unlockPointer(notifyHouse: true) }
        if action == "close" { closeScreen(); return }
        if action == "park" {
            if let bw = data["baseWidth"] as? Double, let bh = data["baseHeight"] as? Double,
               bw.isFinite, bh.isFinite, bw >= 320, bh >= 200 {
                wallBaseSize = NSSize(width: bw, height: bh)
            } else {
                wallBaseSize = NSSize(width: 1120, height: 560)
            }
            let keepAudio = (data["keepAudio"] as? Bool) ?? false
            let fillVideo = (data["fillVideo"] as? Bool) ?? false
            parkScreen(keepAudio: keepAudio, fillVideo: fillVideo, quad: data["quad"] as? [String: Double])
            return
        }
        if action == "fill" {
            if let screen { applyWallFill(screen, active: (data["fillVideo"] as? Bool) ?? false) }
            return
        }
        if action == "quad" {
            if screen != nil, parked {
                if WallPerf.enabled { wallPerf.receive() }
                applyWallQuad(data["quad"] as? [String: Double])
                if WallPerf.enabled { wallPerf.apply(sentAt: Self.number(data["sentAt"])) }
            }
            return
        }
        let existed = screen != nil
        guard let web = action == "open" ? (screen ?? makeScreen()) : screen,
              let host = screenHost else { return }
        if action == "open" { host.showSkirt(false) }
        if action == "open" && parked {
            parked = false
            parkToken &+= 1
            host.passThrough = false
            web.passThrough = false
            setWallBelowHouse(false)
            applyWallFill(web, active: (data["fillVideo"] as? Bool) ?? false, isParked: false)
        } else if action == "open" {
            host.passThrough = false
            web.passThrough = false
            setWallBelowHouse(false)
            applyWallFill(web, active: (data["fillVideo"] as? Bool) ?? false, isParked: false)
        }
        if let rect = data["rect"] as? [String: Double] { placeScreen(host, rect: rect) }
        switch action {
        case "open", "navigate":
            privateRequested = (data["private"] as? Bool) == true
            if privateRequested {
                screenPrivate = true
                if tvSharing { stopTvShare(notifyHouse: true) }
            }
            if let text = data["url"] as? String, !text.isEmpty {
                guard let url = website(URL(string: text)) else {
                    browserError = "此网址无法在网络房打开"
                    commandURL = nil
                    sendState(web)
                    return
                }
                let isResume = (data["resume"] as? Bool) == true
                let webHost = web.url?.host?.lowercased() ?? ""
                let reqHost = url.host?.lowercased() ?? ""
                let sameMusicHost = webHost == reqHost && (webHost == "music.163.com" || webHost.hasSuffix(".music.163.com"))
                if action == "open", existed,
                   web.url?.absoluteString == url.absoluteString
                   || commandURL?.absoluteString == url.absoluteString
                   || (isResume && web.url != nil)
                   || (sameMusicHost && web.url != nil) {
                    screenPrivate = privateRequested
                    sendState(web)
                } else {
                    // A private page stays uncaptured until the next one has replaced it (didCommit).
                    load(url, in: web)
                }
            } else if action == "open" { sendState(web) }
        case "key":
            // The house's arrow keys, played on the wall page. Only these four names ever reach it.
            if let key = data["key"] as? String, let keyCode = Self.wallKeyCodes[key] {
                web.callAsyncJavaScript(Self.wallKeyScript, arguments: ["key": key, "keyCode": keyCode],
                                        in: nil, in: .page, completionHandler: nil)
            }
        case "back": clearScreenMedia(); browserError = nil; commandURL = nil; web.goBack()
        case "forward": clearScreenMedia(); browserError = nil; commandURL = nil; web.goForward()
        case "reload":
            clearScreenMedia()
            if browserError != nil, let commandURL { load(commandURL, in: web) }
            else { browserError = nil; commandURL = nil; web.reload() }
        case "syncMedia":
            if let fn = data["func"] as? String {
                let val = Self.number(data["value"]) ?? 0
                let js = """
                (() => {
                \(Self.videoPicker)
                  const v = pick();
                  if (!v) return;
                  if (fn === 'playVideo') v.play?.()?.catch?.(() => {});
                  else if (fn === 'pauseVideo') v.pause?.();
                  else if (fn === 'seekTo' && Number.isFinite(val) && val >= 0) v.currentTime = val;
                  else if (fn === 'setPlaybackRate' && Number.isFinite(val)) v.playbackRate = Math.max(0.5, Math.min(2, val));
                })();
                """
                web.callAsyncJavaScript(js, arguments: ["fn": fn, "val": val], in: nil, in: .page, completionHandler: nil)
            }
        case "syncStereo":
            if let h = web.url?.host?.lowercased(), h == "163.com" || h.hasSuffix(".163.com") {
                let rawId = String((data["songId"] as? String ?? "").prefix(16))
                let songId = rawId.range(of: #"^\d{1,16}$"#, options: .regularExpression) != nil ? rawId : ""
                let playing = Self.boolean(data["playing"]) ?? false
                let pos = max(0, Self.number(data["pos"]) ?? 0)
                let dur = max(0, Self.number(data["dur"]) ?? 0)
                let js = """
                (() => {
                  const ply = document.querySelector('#g_player .ply, .m-playbar .ply');
                  const isPlaying = !!(ply && (ply.classList.contains('pas') || /暂停/.test(ply.title || '')));
                  const link = document.querySelector('#g_player a[href*="song?id="], .m-playbar a[href*="song?id="]');
                  const curId = (/song\\?id=(\\d{1,16})/.exec(link?.getAttribute('href') || '') || [])[1] || '';
                  if (songId && songId !== curId) {
                    const wantHash = '#/song?id=' + songId;
                    if (location.hash !== wantHash) location.hash = wantHash;
                    if (playing) {
                      clearInterval(window.__houseStereoPlayRetry);
                      let tries = 0;
                      window.__houseStereoPlayRetry = setInterval(() => {
                        tries++;
                        try {
                          const doc = document.getElementById('g_iframe')?.contentDocument || document;
                          const btn = doc.querySelector('[data-res-id="' + songId + '"][data-res-action="play"], .m-lycifo [data-res-action="play"], .u-btn2-2.u-btni-addply');
                          if (btn) { btn.click(); clearInterval(window.__houseStereoPlayRetry); return; }
                        } catch (_) {}
                        if (tries >= 10) clearInterval(window.__houseStereoPlayRetry);
                      }, 450);
                    }
                    return;
                  }
                  if (ply && isPlaying !== playing) ply.click();
                  if (dur > 0 && Number.isFinite(pos) && pos >= 0 && pos < dur) {
                    const audio = document.querySelector('audio');
                    let cur = audio && Number.isFinite(audio.currentTime) ? audio.currentTime : NaN;
                    if (!Number.isFinite(cur)) {
                      const t = (document.querySelector('#g_player .time, .m-playbar .time')?.textContent || '');
                      const m = /(\\d+):(\\d{1,2})/.exec(t);
                      if (m) cur = +m[1] * 60 + +m[2];
                    }
                    if (!Number.isFinite(cur) || Math.abs(cur - pos) > 2.5) {
                      if (audio && Number.isFinite(audio.duration) && audio.duration > 0) {
                        audio.currentTime = Math.min(audio.duration - 0.2, pos);
                      } else {
                        const bar = document.querySelector('.m-pbar .barbg');
                        if (bar) {
                          const r = bar.getBoundingClientRect();
                          if (r.width > 10) {
                            const cx = r.left + r.width * Math.max(0, Math.min(0.99, pos / dur));
                            const cy = r.top + r.height / 2;
                            bar.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: cx, clientY: cy }));
                            window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: cx, clientY: cy }));
                          }
                        }
                      }
                    }
                  }
                })();
                """
                web.callAsyncJavaScript(js, arguments: ["songId": songId, "playing": playing, "pos": pos, "dur": dur], in: nil, in: .page, completionHandler: nil)
            }
        default: break
        }
    }

    private static let wallKeyCodes: [String: Int] = [
        "ArrowLeft": 37, "ArrowUp": 38, "ArrowRight": 39, "ArrowDown": 40,
    ]
    /// `key` and `keyCode` arrive as arguments, never spliced into the source. The page sees a
    /// keydown / keyup; if nothing claims it, up and down scroll and left and right seek a playing video.
    private static let wallKeyScript = """
    let doc = document;
    let target = doc.activeElement;
    // Same-origin frames (NetEase, some document viewers) hold the focus themselves.
    while (target && target.tagName === 'IFRAME') {
      let inner = null;
      try { inner = target.contentDocument; } catch (_) {}
      if (!inner) break;
      doc = inner;
      target = inner.activeElement;
    }
    // Never type into a search box or a comment field.
    if (!target || target.isContentEditable || /^(INPUT|TEXTAREA|SELECT|IFRAME)$/.test(target.tagName)) target = doc.body || doc.documentElement;
    const videos = [...doc.querySelectorAll('video')].filter(v => !v.paused && !v.ended);
    const video = videos.sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0];
    const before = video ? video.currentTime : 0;
    const make = type => {
      const event = new KeyboardEvent(type, { key, code: key, bubbles: true, cancelable: true, composed: true });
      Object.defineProperty(event, 'keyCode', { get: () => keyCode });
      Object.defineProperty(event, 'which', { get: () => keyCode });
      return event;
    };
    const down = make('keydown');
    target.dispatchEvent(down);
    target.dispatchEvent(make('keyup'));
    if (down.defaultPrevented) return;
    if (key === 'ArrowLeft' || key === 'ArrowRight') {
      // A player that already moved has handled it: never seek twice.
      if (video && Math.abs(video.currentTime - before) < 0.5) video.currentTime = Math.max(0, before + (key === 'ArrowRight' ? 5 : -5));
      return;
    }
    const step = key === 'ArrowDown' ? 260 : -260;
    const scrolls = el => el && el.scrollHeight > el.clientHeight + 4
      && /(auto|scroll)/.test((el.ownerDocument.defaultView || window).getComputedStyle(el).overflowY);
    let box = doc.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
    while (box && box !== doc.body && box !== doc.documentElement && !scrolls(box)) box = box.parentElement;
    if (box && box !== doc.body && box !== doc.documentElement) box.scrollBy({ top: step, behavior: 'smooth' });
    else (doc.defaultView || window).scrollBy({ top: step, behavior: 'smooth' });
    """

    private func load(_ url: URL, in web: WKWebView) {
        clearScreenMedia()
        browserError = nil
        commandURL = url
        web.load(URLRequest(url: url))
        sendState(web)
    }

    private func sendState(_ web: WKWebView) {
        guard web === screen, let house else { return }
        var state: [String: Any] = [
            "url": (commandURL ?? web.url)?.absoluteString ?? "",
            "title": web.title ?? "", "loading": web.isLoading,
            "canGoBack": web.canGoBack, "canGoForward": web.canGoForward,
            "error": browserError ?? ""
        ]
        if let screenMedia { state["media"] = screenMedia }
        // Pass JSON as an argument so web-provided strings never become JS source.
        house.callAsyncJavaScript("window.houseWebRoom?.nativeState(state); window.houseCinema?.nativeState?.(state); window.houseStereo?.nativeState?.(state); window.houseStudy?.nativeState?.(state);", arguments: ["state": state],
                                  in: nil, in: .page, completionHandler: nil)
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { decisionHandler(.cancel); return }
        if webView === house {
            let main = action.targetFrame?.isMainFrame == true
            let local = isHouseURL(url) && (url.path == "/arcade" || url.path.hasPrefix("/arcade/"))
            // Local game pages and blank frames use the base content tree.
            // Local PDFs are shown from a blob: URL of this same origin, in a child frame only.
            let port = origin?.port ?? 0
            let localBlob = !main && url.scheme == "blob" && url.absoluteString.hasPrefix("blob:http://\(loopback):\(port)/")
            if local || localBlob || (!main && url.absoluteString == "about:blank") {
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

    @available(macOS 12.0, *)
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        decisionHandler(webView === house && origin.host == loopback ? .prompt : .deny)
    }

    // Display native file selection for the local HTML inputs on supported hosts.
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        guard webView === house, let window else { completionHandler(nil); return }
        unlockPointer(notifyHouse: true)
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.canChooseFiles = !parameters.allowsDirectories
        panel.beginSheetModal(for: window) { response in
            completionHandler(response == .OK ? panel.urls : nil)
        }
    }

    // Native macOS sheets for alert() / confirm() / prompt() in the local house view.
    // Without these WKUIDelegate methods, WKWebView silently returns false/null, breaking
    // folder re-import confirmation, removeDoor/takeDown, captions, saves delete, and .house restore.
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        guard webView === house, let window else { completionHandler(); return }
        unlockPointer(notifyHouse: true)
        let alert = NSAlert()
        alert.messageText = "我的小屋"
        alert.informativeText = message
        alert.addButton(withTitle: "好")
        alert.beginSheetModal(for: window) { _ in
            completionHandler()
        }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        guard webView === house, let window else { completionHandler(false); return }
        unlockPointer(notifyHouse: true)
        let alert = NSAlert()
        alert.messageText = "我的小屋"
        alert.informativeText = message
        alert.addButton(withTitle: "确定")
        alert.addButton(withTitle: "取消")
        alert.beginSheetModal(for: window) { response in
            completionHandler(response == .alertFirstButtonReturn)
        }
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String,
                 defaultText: String?, initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping (String?) -> Void) {
        guard webView === house, let window else { completionHandler(nil); return }
        unlockPointer(notifyHouse: true)
        let alert = NSAlert()
        alert.messageText = "我的小屋"
        alert.informativeText = prompt
        alert.addButton(withTitle: "确定")
        alert.addButton(withTitle: "取消")
        let input = NSTextField(frame: NSRect(x: 0, y: 0, width: 320, height: 24))
        input.stringValue = defaultText ?? ""
        alert.accessoryView = input
        alert.window.initialFirstResponder = input
        alert.beginSheetModal(for: window) { response in
            completionHandler(response == .alertFirstButtonReturn ? input.stringValue : nil)
        }
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        if webView === house { unlockPointer(notifyHouse: false) }
        if webView === screen { browserError = nil; clearScreenMedia(); sendState(webView) }
    }
    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        if webView === house { unlockPointer(notifyHouse: false) }
        if webView === screen { screenPrivate = privateRequested; commandURL = nil; sendState(webView) }
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        // A fallback only: the page's own splashPainted should lift the cover first.
        if webView === house {
            BootLog.note("didFinish")
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in self?.liftSplash() }
        }
        sendState(webView)
        if let web = screen, webView === web {
            if fillVideoActive { applyWallFill(web, active: true) }
            else if let h = web.url?.host?.lowercased(), h == "music.163.com" || h.hasSuffix(".music.163.com") {
                applyWallFill(web, active: false)
            }
        }
        // A new document gets a fresh, dormant tap: wake it while the Shared TV is live.
        if let web = screen, webView === web, tvSharing { setTvTap(true) }
    }
    private func logConnections(after seconds: Double) {
        guard BootLog.enabled else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + seconds) { [weak self] in
            self?.server?.connectionCount { BootLog.note("connections accepted: \($0)") }
        }
    }
    private func liftSplash() {
        guard let splash = bootOverlay else { return }
        bootOverlay = nil
        NSAnimationContext.runAnimationGroup({ ctx in
            ctx.duration = 0.12
            splash.animator().alphaValue = 0
        }, completionHandler: {
            Task { @MainActor in splash.removeFromSuperview() }
        })
    }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        if webView === house { liftSplash() }
        showError(error, in: webView)
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if webView === house { liftSplash() }
        showError(error, in: webView)
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        if webView === house { unlockPointer(notifyHouse: false); closeScreen(); house?.reload() }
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
        unlockPointer(notifyHouse: false)
        if let keyMonitor { NSEvent.removeMonitor(keyMonitor) }
        house?.configuration.userContentController.removeScriptMessageHandler(forName: "houseBrowser")
        closeScreen()
        server?.stop()
    }
}

@main
private enum Main {
    @MainActor static func main() {
        BootLog.note("launch")
        let root: URL
        if CommandLine.arguments.count >= 2 && !CommandLine.arguments[1].hasPrefix("-") {
            root = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
        } else if let bundled = Bundle.main.resourceURL?.appendingPathComponent("arcade", isDirectory: true),
                  FileManager.default.isReadableFile(atPath: bundled.appendingPathComponent("index.html").path) {
            root = bundled
        } else {
            FileHandle.standardError.write(Data("Usage: HouseDesktop /path/to/arcade\n".utf8))
            exit(2)
        }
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
