import AppKit
import CryptoKit
import Foundation
import ImageIO
import Network
import QuartzCore
import Security
import UniformTypeIdentifiers
import WebKit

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

/// WKWebView subclass that passes clicks/drags through to the 3D house canvas while parked on the 3D wall.
private final class WallWebView: WKWebView {
    var passThrough = false
    override func hitTest(_ point: NSPoint) -> NSView? {
        passThrough ? nil : super.hitTest(point)
    }
}

/// Serves only the bundled web tree, plus one token-protected Shared TV WebSocket.
/// Every piece of mutable state is confined to its own serial queue.
private final class ArcadeServer: @unchecked Sendable {
    private let listener: NWListener
    private let root: URL
    private let tvToken: String
    private let queue = DispatchQueue(label: "house.static-server")
    private var nextConnectionID = 0
    private var idleTimeouts: [Int: DispatchWorkItem] = [:]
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
        "ogg": "audio/ogg", "wav": "audio/wav", "mp4": "video/mp4", "webm": "video/webm"
    ]

    init(root: URL, port: NWEndpoint.Port = .any, tvToken: String) throws {
        self.root = root.standardizedFileURL.resolvingSymlinksInPath()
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
                if let port = self?.listener.port { onReady(.success(port.rawValue)) }
            case .failed(let error): onReady(.failure(error))
            default: break
            }
        }
        listener.newConnectionHandler = { [weak self] connection in
            guard let self else { connection.cancel(); return }
            let id = self.nextConnectionID
            self.nextConnectionID &+= 1
            let timeout = DispatchWorkItem { [weak self, weak connection] in
                self?.idleTimeouts[id] = nil
                connection?.cancel()
            }
            self.idleTimeouts[id] = timeout
            connection.start(queue: self.queue)
            self.queue.asyncAfter(deadline: .now() + 10, execute: timeout)
            self.receive(connection, id, Data())
        }
        listener.start(queue: queue)
    }

    func stop() {
        queue.async { [self] in
            if let client = tvClient { dropTvClient(client) }
        }
        listener.cancel()
    }

    private func receive(_ connection: NWConnection, _ id: Int, _ prefix: Data) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 8192) { [weak self] chunk, _, done, error in
            guard let self, error == nil else { connection.cancel(); return }
            var buffer = prefix
            if let chunk { buffer.append(chunk) }
            if buffer.count > 16_384 {
                self.reply(connection, "431 Request Header Fields Too Large")
            } else if let end = buffer.range(of: Data("\r\n\r\n".utf8)) {
                let header = String(decoding: buffer[..<end.lowerBound], as: UTF8.self)
                self.handle(connection, id, header, rest: Data(buffer[end.upperBound...]))
            } else if done {
                connection.cancel()
            } else {
                self.receive(connection, id, buffer)
            }
        }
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
    private var wallBaseSize = NSSize(width: 1120, height: 560)
    /// Last validated playback report from the wall page's main-frame <video>: { t, paused, rate }.
    private var screenMedia: [String: Any]?
    private var screenMediaAt = Date.distantPast
    private var screenMediaSentAt = Date.distantPast
    private static let mediaHandler = "houseMedia"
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
    private var tvTimer: Timer?
    private var tvGeneration = 0
    private var tvSnapshotID = 0
    private var tvSnapshotInFlight = false
    private var tvSnapshotStartedAt = Date.distantPast
    private var tvEncodeBusy = false
    /// Snapshot width in pixels: 1280 (HD, default) or 960 (smooth), chosen by the house page.
    private var tvTargetWidth: Double = 1280
    // Mouse-look pointer lock (WKWebView has no usable Pointer Lock API of its own).
    private var pointerLocked = false
    private var mouseDisassociated = false
    private var cursorHidden = false
    private var pointerLockId = 0
    private var prevAcceptsMouseMoved = false
    private var mouseMonitor: Any?
    private var lockDeltaX: Double = 0
    private var lockDeltaY: Double = 0
    private var lockFlushTimer: Timer?
    private let tvEncodeQueue = DispatchQueue(label: "house.tv-encode", qos: .userInitiated)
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
      const isMseHost = /(^|\\.)(youtube\\.com|bilibili\\.com|douyin\\.com|vimeo\\.com)$/.test(host);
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
        const v = pick();
        if (branch && branch.v === v && readable(v) && branch.tap.ctx.state === 'running') return;
        closeBranch();
        if (!v || !readable(v)) return;
        busy = true;
        try {
          const tap = await tapFor(v);
          if (tap && active && !branch && pick() === v && readable(v)) openBranch(v, tap);
        } catch (_) {
        } finally { busy = false; }
      };
      const onPlay = () => { check(); };
      Object.defineProperty(window, '__houseTvTap', { value: on => {
        if (on) {
          if (!active) {
            active = true;
            document.addEventListener('play', onPlay, true);
            timer = setInterval(check, 1000);
          }
          check();
        } else {
          active = false;
          clearInterval(timer);
          timer = 0;
          document.removeEventListener('play', onPlay, true);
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
        let url = URL(string: "http://\(loopback):\(port)/arcade/")!
        origin = url
        let config = WKWebViewConfiguration()
        if #available(macOS 12.3, *) { config.preferences.isElementFullscreenEnabled = true }
        let cutoutEnabled = WKWebView.instancesRespond(to: Selector(("_setDrawsBackground:")))
        let bridge = """
        Object.defineProperty(window, 'houseDesktop', {
          value: Object.freeze({native: true, cutout: \(cutoutEnabled ? "true" : "false"),
            tvShare: true, pointerLock: true, tvToken: '\(tvToken)', postMessage(value) {
            window.webkit.messageHandlers.houseBrowser.postMessage(value);
          }}), enumerable: true
        });
        """
        config.userContentController.addUserScript(WKUserScript(
            source: bridge, injectionTime: .atDocumentStart, forMainFrameOnly: true))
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
        window.backgroundColor = NSColor(calibratedRed: 0.035, green: 0.027, blue: 0.043, alpha: 1)
        window.collectionBehavior.insert(.fullScreenPrimary)
        window.contentMinSize = NSSize(width: 720, height: 540)
        window.contentView = content
        window.center()
        window.delegate = self
        self.window = window
        house = base
        keyMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            guard let self, event.keyCode == 53, event.window === self.window else { return event }
            // Mouse-look first: Esc only shows the cursor again, it never also leaves the room.
            if self.pointerLocked {
                if !event.isARepeat { self.unlockPointer(notifyHouse: true) }
                return nil
            }
            // Holding Esc must never chain from cursor unlock into closing screens or leaving the room.
            if event.isARepeat { return nil }
            guard self.screen != nil, !self.parked else { return event }
            // Esc from the child content cannot bubble into the house DOM.
            // Respect the same overlay priority as the browser: multiplayer dialogs before cinema/webroom.
            self.house?.evaluateJavaScript("(window.houseNet?.handleEscape?.() || (window.houseCinema?.isOpen?.() ? (window.houseCinema.handleEscape(), true) : (window.houseWebRoom?.handleEscape ? (window.houseWebRoom.handleEscape(), true) : (window.houseWebRoom?.close?.(), true))))")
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
        config.userContentController.addUserScript(WKUserScript(
            source: Self.tvAudioTap, injectionTime: .atDocumentEnd, forMainFrameOnly: true, in: Self.tvWorld))
        config.userContentController.add(self, contentWorld: Self.tvWorld, name: Self.tvAudioHandler)
        let web = WallWebView(frame: NSRect(origin: .zero, size: wallBaseSize), configuration: config)
        web.wantsLayer = true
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
        fillVideoActive = false
        parkToken &+= 1
        clearScreenMedia()
        guard let screen else { return }
        self.screen = nil
        observations.removeAll()
        // The controller retains its handler (self): drop it so nothing outlives the screen.
        screen.configuration.userContentController.removeScriptMessageHandler(forName: Self.mediaHandler)
        screen.configuration.userContentController.removeScriptMessageHandler(
            forName: Self.tvAudioHandler, contentWorld: Self.tvWorld)
        screen.configuration.userContentController.removeAllUserScripts()
        if #available(macOS 12.0, *) { screen.pauseAllMediaPlayback(completionHandler: nil) }
        screen.stopLoading()
        screen.removeFromSuperview()
        browserError = nil
        commandURL = nil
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

    /// Reorder WallWebView below/above house in-place without detaching it, so WebKit media never pauses.
    private func setWallBelowHouse(_ below: Bool) {
        guard supportsCutout, let content = window?.contentView,
              let house, let screen else { return }
        let bottomView: NSView = below ? screen : house
        let ctx = Unmanaged.passUnretained(bottomView).toOpaque()
        content.sortSubviews({ a, b, rawCtx in
            guard let rawCtx else { return .orderedSame }
            let bottom = Unmanaged<NSView>.fromOpaque(rawCtx).takeUnretainedValue()
            if a === bottom && b !== bottom { return .orderedAscending }
            if b === bottom && a !== bottom { return .orderedDescending }
            return .orderedSame
        }, context: ctx)
    }

    private func setWallVisible(_ web: WallWebView, visible: Bool) {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        if visible {
            web.isHidden = false
            web.layer?.opacity = 1
        } else if parked && keepAudioActive {
            // Keep WKWebView non-hidden so WebKit PageVisibility stays active and YouTube/Bilibili never pause!
            web.isHidden = false
            web.layer?.opacity = 0
        } else {
            web.isHidden = true
            web.layer?.opacity = 1
        }
        CATransaction.commit()
    }

    private func placeWallQuad(_ web: WallWebView, quad: [String: Double]) {
        guard let content = window?.contentView,
              let blx = quad["blx"], let bly = quad["bly"],
              let brx = quad["brx"], let bry = quad["bry"],
              let trx = quad["trx"], let tryy = quad["try"],
              let tlx = quad["tlx"], let tly = quad["tly"],
              let viewport = quad["viewportHeight"],
              [blx, bly, brx, bry, trx, tryy, tlx, tly, viewport].allSatisfy(\.isFinite),
              viewport > 0 else {
            setWallVisible(web, visible: false)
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
            setWallVisible(web, visible: false)
            return
        }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        if let layer = web.layer {
            if layer.anchorPoint != .zero { layer.anchorPoint = .zero }
            if layer.position != .zero { layer.position = .zero }
            layer.transform = t
            layer.opacity = 1
        }
        web.isHidden = false
        CATransaction.commit()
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
          if (!active) {
            document.documentElement.classList.remove('__houseWallFill', '__houseWallParked');
            window.dispatchEvent(new Event('resize'));
            return;
          }
          const host = location.hostname || '', path = location.pathname || '';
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
        guard let screen else { return }
        parked = true
        keepAudioActive = keepAudio
        parkToken &+= 1
        let token = parkToken
        screen.passThrough = true
        applyWallFill(screen, active: fillVideo, isParked: true)
        if keepAudio {
            // Capture playing videos before transition; retry only if this park token is still active.
            screen.evaluateJavaScript("""
            (() => {
              const vs = [...document.querySelectorAll('video')].filter(v => !v.paused && !v.ended);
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
        screen.layer?.transform = CATransform3DIdentity
        screen.frame = NSRect(origin: .zero, size: wallBaseSize)
        CATransaction.commit()
        if let quad { placeWallQuad(screen, quad: quad) }
        else { setWallVisible(screen, visible: false) }
    }

    private func placeScreen(_ web: WallWebView, rect: [String: Double]) {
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
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        web.layer?.transform = CATransform3DIdentity
        web.layer?.opacity = 1
        web.frame = wanted.intersection(content.bounds)
        web.isHidden = web.frame.isEmpty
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
    private func lockPointer(id: Int) {
        guard let window, window.isKeyWindow, NSApp.isActive, screen == nil || parked else {
            house?.evaluateJavaScript("window.housePointerUnlocked?.(\(id));", completionHandler: nil)
            return
        }
        if pointerLocked {
            pointerLockId = id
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
        lockDeltaX = 0
        lockDeltaY = 0
        prevAcceptsMouseMoved = window.acceptsMouseMovedEvents
        window.acceptsMouseMovedEvents = true
        if !cursorHidden { cursorHidden = true; NSCursor.hide() }
        if let mouseMonitor { NSEvent.removeMonitor(mouseMonitor) }
        mouseMonitor = NSEvent.addLocalMonitorForEvents(matching: [.mouseMoved, .leftMouseDragged, .rightMouseDragged, .leftMouseDown, .leftMouseUp]) { [weak self] event in
            guard let self, self.pointerLocked, event.window === self.window else { return event }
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
        let timer = Timer(timeInterval: 0.016, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.flushPointerDeltas() }
        }
        RunLoop.main.add(timer, forMode: .common)
        lockFlushTimer = timer
    }

    /// ~60 fps: one batched JS call per frame instead of one per mouse event.
    private func flushPointerDeltas() {
        guard pointerLocked else { return }
        guard window?.isKeyWindow == true, NSApp.isActive else { unlockPointer(notifyHouse: true); return }
        let dx = lockDeltaX, dy = lockDeltaY
        lockDeltaX = 0
        lockDeltaY = 0
        guard dx != 0 || dy != 0, dx.isFinite, dy.isFinite else { return }
        let js = String(format: "window.housePointerMove?.(%.3f,%.3f);", dx, dy)
        house?.evaluateJavaScript(js, completionHandler: nil)
    }

    /// Always safe to call: every step is guarded and reassociation retries until CG succeeds.
    private func unlockPointer(notifyHouse: Bool) {
        let wasLocked = pointerLocked
        let releasedId = pointerLockId
        pointerLocked = false
        if let mouseMonitor { NSEvent.removeMonitor(mouseMonitor) }
        mouseMonitor = nil
        lockFlushTimer?.invalidate()
        lockFlushTimer = nil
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
            house?.evaluateJavaScript("window.housePointerUnlocked?.(\(releasedId));", completionHandler: nil)
        }
    }

    func windowDidResignKey(_ notification: Notification) {
        unlockPointer(notifyHouse: true)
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
        unlockPointer(notifyHouse: true)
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
        tvTick()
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
        guard wasSharing else { return }
        server?.closeTvClient()
        if notifyHouse {
            house?.evaluateJavaScript("window.dispatchEvent(new Event('house:tv-native-stopped'));", completionHandler: nil)
        }
    }

    /// One paced frame: per-snapshot IDs prevent expired callbacks from clearing newer guards,
    /// and generation validation happens before sending encoded JPEGs to prevent cross-session leaks.
    private func tvTick() {
        guard tvSharing, let web = screen else { return }   // no screen yet: just skip this tick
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
        guard tvSharing, let web = screen, message.webView === web, message.frameInfo.isMainFrame,
              message.world.name == Self.tvWorldName,
              let frameURL = website(message.frameInfo.request.url), frameURL.host == web.url?.host,
              let body = message.body as? [String: Any], body.count == 2,
              let rate = Self.number(body["sr"]), rate >= 8000, rate <= 96000, rate == rate.rounded(),
              let text = body["pcm"] as? String, !text.isEmpty, text.utf8.count <= 65_536,
              let pcm = Data(base64Encoded: text), pcm.count >= 4, pcm.count % 4 == 0,
              let server else { return }
        server.sendTvAudio(pcm, sampleRate: UInt32(rate))
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        if message.name == Self.mediaHandler { receiveMedia(message); return }
        if message.name == Self.tvAudioHandler { receiveTvAudio(message); return }
        guard message.name == "houseBrowser", message.webView === house, message.frameInfo.isMainFrame,
              let frameURL = message.frameInfo.request.url, isHouseURL(frameURL),
              let data = message.body as? [String: Any], let action = data["action"] as? String else { return }
        if action == "startTvShare" { startTvShare(width: Self.tvWidth(data["width"])); return }
        if action == "stopTvShare" { stopTvShare(notifyHouse: false); return }
        if action == "tvQuality" { tvTargetWidth = Self.tvWidth(data["width"]); return }
        if action == "lockPointer" { lockPointer(id: Int(Self.number(data["id"]) ?? 0)); return }
        if action == "unlockPointer" { unlockPointer(notifyHouse: false); return }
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
            if let screen, parked {
                if let quad = data["quad"] as? [String: Double] { placeWallQuad(screen, quad: quad) }
                else { setWallVisible(screen, visible: false) }
            }
            return
        }
        let existed = screen != nil
        guard let web = action == "open" ? (screen ?? makeScreen()) : screen else { return }
        if action == "open" && parked {
            parked = false
            parkToken &+= 1
            web.passThrough = false
            setWallBelowHouse(false)
            applyWallFill(web, active: (data["fillVideo"] as? Bool) ?? false, isParked: false)
        } else if action == "open" {
            setWallBelowHouse(false)
            if let fill = data["fillVideo"] as? Bool {
                applyWallFill(web, active: fill, isParked: false)
            }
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
        default: break
        }
    }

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
        house.callAsyncJavaScript("window.houseWebRoom?.nativeState(state); window.houseCinema?.nativeState?.(state);", arguments: ["state": state],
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
        if webView === screen { commandURL = nil; sendState(webView) }
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        sendState(webView)
        if let web = screen, webView === web, fillVideoActive { applyWallFill(web, active: true) }
        // A new document gets a fresh, dormant tap: wake it while the Shared TV is live.
        if let web = screen, webView === web, tvSharing { setTvTap(true) }
    }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        showError(error, in: webView)
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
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
