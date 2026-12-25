import AppKit
import ApplicationServices
import CoreAudio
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
import os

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

/// An image file or image bytes as a JPEG data URL of at most 320 px and 64 KB, or "" when it cannot be read.
private func coverDataUrl(from file: URL) -> String {
    coverDataUrl(from: CGImageSourceCreateWithURL(file as CFURL, nil))
}

private func coverDataUrl(from bytes: Data) -> String {
    coverDataUrl(from: CGImageSourceCreateWithData(bytes as CFData, nil))
}

private func coverDataUrl(from source: CGImageSource?) -> String {
    let options: [CFString: Any] = [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceThumbnailMaxPixelSize: 320
    ]
    guard let source,
          let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return "" }
    for quality in [0.82, 0.65, 0.45, 0.25] {
        let out = NSMutableData()
        guard let dest = CGImageDestinationCreateWithData(out, UTType.jpeg.identifier as CFString, 1, nil) else { return "" }
        CGImageDestinationAddImage(dest, image, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
        guard CGImageDestinationFinalize(dest) else { return "" }
        let url = "data:image/jpeg;base64," + (out as Data).base64EncodedString()
        if url.utf8.count <= 64 * 1024 { return url }
    }
    return ""
}

/// The current Apple Music track's sleeve. Each track is asked for at most three times, one at a time.
private final class ArtworkCache: @unchecked Sendable {
    private let lock = NSLock()
    private var key = "", url = "", pending = false, tries = 0

    /// The cached sleeve ("" if none yet) and whether the caller should fetch it now.
    func cover(for track: String) -> (url: String, fetch: Bool) {
        lock.lock()
        defer { lock.unlock() }
        if track != key { key = track; url = ""; pending = false; tries = 0 }
        guard url.isEmpty, !pending, tries < 3 else { return (url, false) }
        pending = true
        tries += 1
        return ("", true)
    }

    /// Ends a fetch. False when it brought nothing or the track has changed since.
    func store(_ found: String, for track: String) -> Bool {
        lock.lock()
        defer { lock.unlock() }
        guard track == key else { return false }
        pending = false
        url = found
        return !found.isEmpty
    }
}

/// "Song - Artist" from a window title of the NetEase app. macOS names other apps' windows only for an app
/// that already has Screen Recording permission; the check here never asks for it.
private func neteaseWindowTrack(pid: pid_t) -> (title: String, artist: String)? {
    guard CGPreflightScreenCaptureAccess(),
          let windows = CGWindowListCopyWindowInfo([.optionAll], kCGNullWindowID) as? [[String: Any]] else { return nil }
    for window in windows {
        guard let owner = window[kCGWindowOwnerPID as String] as? NSNumber, owner.int32Value == pid,
              let name = window[kCGWindowName as String] as? String,
              let track = songAndArtist(name) else { continue }
        return track
    }
    return nil
}

/// "Song - Artist" split at the last dash, or nil for the app's own name and for titles of any other shape.
private func songAndArtist(_ name: String) -> (title: String, artist: String)? {
    guard let cut = name.range(of: " - ", options: .backwards) else { return nil }
    let title = name[..<cut.lowerBound].trimmingCharacters(in: .whitespacesAndNewlines)
    let artist = name[cut.upperBound...].trimmingCharacters(in: .whitespacesAndNewlines)
    let own = ["网易云音乐", "NeteaseMusic"]
    if title.isEmpty || artist.isEmpty || own.contains(title) || own.contains(artist) { return nil }
    return (String(title.prefix(120)), String(artist.prefix(120)))
}

// MARK: - What Apple Music and the NetEase app are playing

/// The two apps the hall's console knows, by the names the page uses for them.
private let musicApps = ["music": "com.apple.Music", "netease": "com.netease.163music"]

private func musicAppPid(_ app: String) -> pid_t? {
    guard let bundle = musicApps[app] else { return nil }
    return NSRunningApplication.runningApplications(withBundleIdentifier: bundle).first?.processIdentifier
}

private struct NativeTrack: Sendable {
    var title = "", artist = "", cover = ""
    var state = ""                       // "playing", "paused", "stopped" or "" (unknown)
    var dur = 0.0, pos = 0.0             // seconds; `pos` was true at `at`
    var at = Date()
    var position: Double {
        let now = state == "playing" ? pos + max(0, Date().timeIntervalSince(at)) : pos
        return dur > 0 ? min(dur, now) : now
    }
}

/// The last thing each app said about itself. Notifications write on the main thread, status reads off it.
private final class NativeTrackCache: @unchecked Sendable {
    private let lock = NSLock()
    private var tracks: [String: NativeTrack] = [:]
    subscript(app: String) -> NativeTrack? {
        get { lock.lock(); defer { lock.unlock() }; return tracks[app] }
        set { lock.lock(); defer { lock.unlock() }; tracks[app] = newValue }
    }
}

private final class Answer<Value>: @unchecked Sendable {
    var value: Value?
}

/// The system's Now Playing record, loaded by name so that nothing links against a private framework.
/// macOS 15.4 and later answer only Apple's own entitled programs: there this simply finds nothing, and
/// every caller has another way.
private final class MediaRemoteBridge: Sendable {
    private typealias Info = @convention(c) (DispatchQueue, @escaping @convention(block) (NSDictionary?) -> Void) -> Void
    private typealias Client = @convention(c) (DispatchQueue, @escaping @convention(block) (NSObject?) -> Void) -> Void
    private typealias Register = @convention(c) (DispatchQueue) -> Void
    static let changes = ["kMRMediaRemoteNowPlayingInfoDidChangeNotification",
                          "kMRMediaRemoteNowPlayingApplicationIsPlayingDidChangeNotification"]
    private let info: Info?
    private let client: Client?
    private let register: Register?

    init() {
        let handle = dlopen("/System/Library/PrivateFrameworks/MediaRemote.framework/MediaRemote", RTLD_LAZY)
        func symbol<T>(_ name: String, _ type: T.Type) -> T? {
            guard let handle, let found = dlsym(handle, name) else { return nil }
            return unsafeBitCast(found, to: type)
        }
        info = symbol("MRMediaRemoteGetNowPlayingInfo", Info.self)
        client = symbol("MRMediaRemoteGetNowPlayingClient", Client.self)
        register = symbol("MRMediaRemoteRegisterForNowPlayingNotifications", Register.self)
    }

    /// Changes are then posted on the main queue's NotificationCenter.
    func subscribe() { register?(DispatchQueue.main) }

    /// The track of Apple Music or NetEase if one of them owns Now Playing. Waits up to a second:
    /// never call it on the main thread.
    func nowPlaying() -> (app: String, track: NativeTrack)? {
        guard let client, let info else { return nil }
        let queue = DispatchQueue.global(qos: .userInitiated)
        let owner = Answer<String>(), asked = DispatchSemaphore(value: 0)
        client(queue) { object in
            for name in ["bundleIdentifier", "parentApplicationBundleIdentifier"] {
                let selector = NSSelectorFromString(name)
                guard let object, object.responds(to: selector),
                      let bundle = object.perform(selector)?.takeUnretainedValue() as? String else { continue }
                if let app = musicApps.first(where: { $0.value == bundle })?.key { owner.value = app; break }
            }
            asked.signal()
        }
        guard asked.wait(timeout: .now() + 0.5) == .success, let app = owner.value else { return nil }
        let found = Answer<NativeTrack>(), read = DispatchSemaphore(value: 0)
        info(queue) { record in
            defer { read.signal() }
            guard let record else { return }
            func value(_ key: String) -> Any? { record["kMRMediaRemoteNowPlayingInfo" + key] }
            func number(_ key: String) -> Double? {
                guard let n = (value(key) as? NSNumber)?.doubleValue, n.isFinite, n >= 0 else { return nil }
                return n
            }
            var track = NativeTrack()
            track.title = String((value("Title") as? String ?? "").prefix(120))
            track.artist = String((value("Artist") as? String ?? "").prefix(120))
            track.dur = number("Duration") ?? 0
            track.pos = number("ElapsedTime") ?? 0
            if let rate = number("PlaybackRate") { track.state = rate > 0 ? "playing" : "paused" }
            if let stamp = value("Timestamp") as? Date { track.at = stamp }
            if let art = value("ArtworkData") as? Data, art.count <= 8_388_608 { track.cover = coverDataUrl(from: art) }
            found.value = track
        }
        guard read.wait(timeout: .now() + 0.5) == .success, let track = found.value, !track.title.isEmpty else { return nil }
        return (app, track)
    }
}

/// The NetEase app through Accessibility, only where that is already allowed (it never asks): its 控制 menu
/// says 暂停 while it plays and 播放 while it does not, and a window may be named after the song.
private func neteaseAccessibility(pid: pid_t) -> (playing: Bool?, title: String, artist: String) {
    var found: (playing: Bool?, title: String, artist: String) = (nil, "", "")
    guard AXIsProcessTrusted() else { return found }
    let app = AXUIElementCreateApplication(pid)
    AXUIElementSetMessagingTimeout(app, 0.4)             // a busy app must not stall the console
    func read(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
        var value: CFTypeRef?
        return AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success ? value : nil
    }
    func list(_ element: AXUIElement, _ name: String) -> [AXUIElement] {
        ((read(element, name) as? [AnyObject]) ?? []).compactMap {
            CFGetTypeID($0) == AXUIElementGetTypeID() ? ($0 as! AXUIElement) : nil
        }
    }
    func title(_ element: AXUIElement) -> String { read(element, kAXTitleAttribute) as? String ?? "" }
    if let bar = read(app, kAXMenuBarAttribute), CFGetTypeID(bar) == AXUIElementGetTypeID() {
        for heading in list(bar as! AXUIElement, kAXChildrenAttribute) where ["控制", "Controls"].contains(title(heading)) {
            for menu in list(heading, kAXChildrenAttribute) {
                for item in list(menu, kAXChildrenAttribute) {
                    if ["暂停", "Pause"].contains(title(item)) { found.playing = true }
                    else if ["播放", "Play"].contains(title(item)) { found.playing = false }
                }
            }
        }
    }
    for window in list(app, kAXWindowsAttribute) {
        if let track = songAndArtist(title(window)) { found.title = track.title; found.artist = track.artist; break }
    }
    return found
}

/// Presses 控制 → 暂停 in the NetEase app. Unlike the play/pause media key it can never start anything, or reach
/// another player. False when Accessibility is not allowed or the menu has no such item.
private func neteasePressPause(pid: pid_t) -> Bool {
    guard AXIsProcessTrusted() else { return false }
    let app = AXUIElementCreateApplication(pid)
    AXUIElementSetMessagingTimeout(app, 0.4)
    func read(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
        var value: CFTypeRef?
        return AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success ? value : nil
    }
    func list(_ element: AXUIElement) -> [AXUIElement] {
        ((read(element, kAXChildrenAttribute) as? [AnyObject]) ?? []).compactMap {
            CFGetTypeID($0) == AXUIElementGetTypeID() ? ($0 as! AXUIElement) : nil
        }
    }
    func title(_ element: AXUIElement) -> String { read(element, kAXTitleAttribute) as? String ?? "" }
    guard let bar = read(app, kAXMenuBarAttribute), CFGetTypeID(bar) == AXUIElementGetTypeID() else { return false }
    for heading in list(bar as! AXUIElement) where ["控制", "Controls"].contains(title(heading)) {
        for menu in list(heading) {
            for item in list(menu) where ["暂停", "Pause"].contains(title(item)) {
                return AXUIElementPerformAction(item, kAXPressAction as CFString) == .success
            }
        }
    }
    return false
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

/// The house page. Plain game keys have no text to edit on the 3D canvas: AppKit's empty command for them ends
/// here. (`noop:` is in no SDK header, so there is no #selector for it.)
private final class HouseWebView: WKWebView {
    override func doCommand(by selector: Selector) {
        if NSStringFromSelector(selector) == "noop:" { return }
        // Esc reaches the page as a DOM key event; AppKit's cancel command for it has no other taker but the beep.
        if NSStringFromSelector(selector) == "cancelOperation:" { return }
        super.doCommand(by: selector)
    }
    override func noResponder(for eventSelector: Selector) {
        if eventSelector == #selector(NSResponder.keyDown(with:)) { return }
        super.noResponder(for: eventSelector)
    }
}

/// WebKit hands a key the page did not use back to AppKit. It climbs the responder chain to the window, and
/// the window's last answer is the system beep, once per key repeat. Here an unused key is simply unused.
private final class HouseWindow: NSWindow {
    override func keyDown(with event: NSEvent) {
        // Unhandled plain keys returning from WKWebView must never trigger NSBeep().
    }
    override func noResponder(for eventSelector: Selector) {
        if eventSelector == #selector(NSResponder.keyDown(with:)) { return }
        super.noResponder(for: eventSelector)
    }
    override func doCommand(by selector: Selector) {
        if NSStringFromSelector(selector) == "noop:" { return }
        super.doCommand(by: selector)
    }
}

/// WKWebView subclass that passes clicks/drags through to the 3D house canvas while parked on the 3D wall.
private final class WallWebView: WKWebView {
    var passThrough = false
    override func hitTest(_ point: NSPoint) -> NSView? {
        passThrough ? nil : super.hitTest(point)
    }
    override func doCommand(by selector: Selector) {
        if NSStringFromSelector(selector) == "noop:" { return }
        if NSStringFromSelector(selector) == "cancelOperation:" { return }
        super.doCommand(by: selector)
    }
    override func noResponder(for eventSelector: Selector) {
        if eventSelector == #selector(NSResponder.keyDown(with:)) { return }
        super.noResponder(for: eventSelector)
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
    /// The hall music broadcast's own socket, so it never takes Shared TV's place. 20 ms a message.
    private var musicClient: NWConnection?
    private var musicAudioInFlight = 0
    private static let musicAudioBacklog = 16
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
            if let client = musicClient { dropTvClient(client) }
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
        if target == "/music-stream" {
            upgradeTv(connection, id, request: request, query: parts.count > 1 ? parts[1] : "",
                      values: values, port: port.rawValue, rest: rest, music: true)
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
                           values: (String) -> [String], port: UInt16, rest: Data, music: Bool = false) {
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
        if music {
            if let old = musicClient { closeWs(old, code: 1001) }
            musicClient = connection
            musicAudioInFlight = 0
        } else {
            if let old = tvClient { closeWs(old, code: 1001) }
            tvClient = connection
            tvFrameInFlight = false
            tvAudioInFlight = 0
        }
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
        guard tvClient === connection || musicClient === connection else { return }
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
        if musicClient === connection {
            musicClient = nil
            musicAudioInFlight = 0
        }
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

    /// Closes the hall music socket (the native side stopped broadcasting).
    func closeMusicClient() {
        queue.async { [self] in
            if let client = musicClient { closeWs(client, code: 1000) }
        }
    }

    /// Thread-safe. PCM as [0x03] + uint32LE(sampleRate) + interleaved Int16LE stereo.
    func sendMusicAudio(_ pcm: Data, sampleRate: UInt32) {
        queue.async { [self] in
            guard let client = musicClient, !pcm.isEmpty, musicAudioInFlight < Self.musicAudioBacklog else { return }
            musicAudioInFlight += 1
            let header = Data([0x03, UInt8(sampleRate & 0xFF), UInt8((sampleRate >> 8) & 0xFF),
                               UInt8((sampleRate >> 16) & 0xFF), UInt8(sampleRate >> 24)])
            client.send(content: Self.wsFrame(opcode: 0x2, [header, pcm]),
                        completion: .contentProcessed { [weak self] error in
                guard let self, self.musicClient === client else { return }
                self.musicAudioInFlight = max(0, self.musicAudioInFlight - 1)
                if error != nil { self.dropTvClient(client) }
            })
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

// MARK: - The wall page's sound, through the house's acoustic stage

/// What the house asks of the wall page's sound (audio-stage.js, action 'audioStage').
private struct WallStageRequest: Sendable, Equatable {
    static let modes: Set<String> = ["headphones", "speakers"]
    static let presets: Set<String> = ["cinema", "studio", "hifi", "vocal", "night"]
    static let devices: Set<String> = ["flat", "airpods", "overear", "macbook"]
    var mode = "headphones"
    var preset = "cinema"
    static let depths: Set<String> = ["natural", "wide", "imax"]
    var device = "flat"           // what the sound comes out of
    var depth = "wide"            // how far out of the head the room reaches
    var hall = false
    var yaw = 0.0                 // 0 looks north (-z), + turns right
    var x = 0.0
    var z = 1.5
    var playing = false
    var meters = false
    var source = "web"            // whose sound is tapped: the wall page, "music" or "netease"
    var listenOnly = false        // only for the friends' broadcast: never mute or replace the host's own sound
    static let sources: Set<String> = ["web", "music", "netease"]
}

/// One second-order filter (the Audio EQ Cookbook, transposed direct form II).
private struct StageFilter {
    enum Kind { case lowpass, highpass, peak, lowShelf, highShelf }
    private var b0: Float = 1, b1: Float = 0, b2: Float = 0, a1: Float = 0, a2: Float = 0
    private var z1: Float = 0, z2: Float = 0

    mutating func tune(_ kind: Kind, _ hz: Float, q: Float = 0.7071, gain: Float = 0, rate: Float) {
        let w: Float = 2 * Float.pi * min(hz, rate * 0.45) / rate
        let c: Float = cosf(w), s: Float = sinf(w)
        let alpha: Float = s / (2 * q)
        let a: Float = powf(10, gain / 40)
        var n0: Float = 1, n1: Float = 0, n2: Float = 0, d0: Float = 1, d1: Float = 0, d2: Float = 0
        switch kind {
        case .lowpass:
            n1 = 1 - c; n0 = n1 / 2; n2 = n0
            d0 = 1 + alpha; d1 = -2 * c; d2 = 1 - alpha
        case .highpass:
            n1 = -(1 + c); n0 = -n1 / 2; n2 = n0
            d0 = 1 + alpha; d1 = -2 * c; d2 = 1 - alpha
        case .peak:
            n0 = 1 + alpha * a; n1 = -2 * c; n2 = 1 - alpha * a
            d0 = 1 + alpha / a; d1 = n1; d2 = 1 - alpha / a
        case .lowShelf, .highShelf:
            let k: Float = kind == .lowShelf ? c : -c            // the high shelf is the low one mirrored
            let sign: Float = kind == .lowShelf ? 1 : -1
            let root: Float = 2 * sqrtf(a) * alpha
            let up: Float = a + 1, down: Float = a - 1
            n0 = a * (up - down * k + root)
            n1 = sign * 2 * a * (down - up * k)
            n2 = a * (up - down * k - root)
            d0 = up + down * k + root
            d1 = sign * -2 * (down + up * k)
            d2 = up + down * k - root
        }
        b0 = n0 / d0; b1 = n1 / d0; b2 = n2 / d0
        a1 = d1 / d0; a2 = d2 / d0
    }

    @inline(__always) mutating func run(_ x: Float) -> Float {
        let y: Float = b0 * x + z1
        z1 = b1 * x - a1 * y + z2
        z2 = b2 * x - a2 * y
        return y
    }
}

/// The acoustic stage itself: stereo in, stereo out, in the audio device's own callback.
/// All memory is taken in `init`. The audio thread never allocates and never waits: settings and meters
/// cross over through one small mailbox that it only ever *tries* to open; if the control side holds it for
/// those few nanoseconds, the audio thread looks again one callback later.
private final class WallStageDSP: @unchecked Sendable {
    struct Reading {
        var callbacks = 0         // since the start
        var inputs = 0            // of these, how many brought sound buffers
        var peak: Float = 0       // the loudest input sample since the last reading
        var levels = [Float](repeating: 0, count: 9)      // RMS: L, R, C, LFE, side, rear, top, west and east gallery
    }
    private struct Shared { var fresh = false, callbacks = 0, inputs = 0, peak: Float = 0, frames = 0 }
    private struct State {
        var write = 0, callbacks = 0, inputs = 0, peak: Float = 0, frames = 0
        var fade: Float = 0
        var loud: Float = 0, cut: Float = 0, squeeze: Float = 1          // compressor: mean square, dB, gain
        var holdGain: Float = 1                                          // what `squeeze` is heading for
        var limit: Float = 1, ceiling: Float = 1, hold = 0               // limiter
        var ahead = 0
        var ringing = false                                              // the diffuse tail holds sound
        var l1: Float = 0, l2: Float = 0, l3: Float = 0, r1: Float = 0, r2: Float = 0, r3: Float = 0
        var farL: Float = 0, farL2: Float = 0, farR: Float = 0, farR2: Float = 0    // the hall heard from outside
    }
    /// Places in the parameter block: 19 speakers of six values, then these.
    /// `device` starts 14 values (see `device(_:)`); `feedback` starts four, one per line of the diffuse tail;
    /// `bounce` starts six: two delays, then each wall's left and right level.
    private enum P {
        static let head = 114, speakers = 115, theatre = 116, control = 117, walls = 118, width = 119, sub = 120, post = 121
        static let warm = 122, low = 123, mud = 124, presence = 125, air = 126, airHz = 127, clean = 128
        static let cross = 129, wallHz = 130, subBell = 131, subBoost = 132, device = 133
        static let feedback = 147
        static let threshold = 151, slope = 152, knee = 153, attack = 154, release = 155, bounce = 156
        /// The one-pole coefficient of the doorway low-pass heard from outside the hall; 1 = indoors, no filter.
        static let outer = 162, count = 163
    }
    private static let speakerCount = 19, ringSize = 16384, ringCount = 11, chunk = 128, lookAhead = 64
    private static let filterCount = 55, meterCount = 9

    /// Cinema: L R C Ls Rs Lb Rb Tfl Tfr Trl Trr. Hall: the overhead screen's pair, the console's, the gallery's four.
    /// (x, y, z, ring, feed, own delay in ms): the same places and feeds as audio-stage.js.
    private static let speakers: [(x: Double, y: Double, z: Double, ring: Int, feed: Double, late: Double)] = [
        (-6.8, 1.55, -4.55, 0, 0.82, 0), (6.8, 1.55, -4.55, 1, 0.82, 0), (0, 0.48, -4.64, 2, 0.88, 0),
        (-11.4, 2.45, 1.6, 3, 1.35, 11), (11.4, 2.45, 1.6, 3, -1.35, 14),
        (-3.4, 2.55, 5.55, 4, 1.15, 19), (3.4, 2.55, 5.55, 4, -1.15, 23),
        (-4.1, 4.75, -1.6, 5, 1, 15), (4.1, 4.75, -1.6, 6, 1, 18), (-4.1, 4.75, 2.0, 5, 1, 21), (4.1, 4.75, 2.0, 6, 1, 24),
        (-4.8, 5.2, -7.2, 0, 0.9, 0), (4.8, 5.2, -7.2, 1, 0.9, 0),
        (6.05, 1.0, 18.22, 0, 0.9, 0), (6.05, 1.0, 19.58, 1, 0.9, 0),
        (-5.7, 4.1, -5.5, 9, 0.44, 14), (5.7, 4.1, -5.5, 10, 0.44, 17), (-5.7, 4.1, 13.5, 9, 0.44, 20), (5.7, 4.1, 13.5, 10, 0.44, 23),
    ]
    /// Early reflections in ms, left ear then right ear: a damped theatre, then a tight control room.
    private static let reflections: [Double] = [
        18.3, 22.9, 27.1, 31.7, 36.3, 41.1, 46.7, 51.3, 19.1, 23.7, 28.7, 33.3, 37.9, 43.1, 48.3, 51.9,
        12.1, 13.7, 15.3, 17.3, 19.1, 21.7, 24.1, 26.3, 12.7, 14.3, 16.1, 17.9, 20.3, 22.3, 24.7, 26.9,
    ]
    /// The diffuse tail: four delay lines (samples at 48 kHz, primes) that feed each other, 22 ms after the direct sound.
    private static let tailPrimes: [Double] = [1409, 1783, 2111, 2557]
    /// How loud the few early taps and the tail are in the room's wet level: together about the browser's convolver.
    private static let earlyShare: Float = 0.25, tailShare: Float = 0.48
    private static let reflectionSigns: [Float] = [1, -1, -1, 1, -1, 1, 1, -1, -1, 1, -1, -1, 1, 1, -1, 1]

    /// Shared jukebox: the dry stereo input, before any processing here, on its way to the host's friends.
    /// One producer (the audio thread) and one consumer; the two positions cross over through `captureLock`,
    /// which the audio thread only tries to open.
    private static let captureFrames = 16384
    private struct Cursor { var write = 0, read = 0 }
    private let captureLock = UnsafeMutablePointer<os_unfair_lock>.allocate(capacity: 1)
    private let captureShared = UnsafeMutablePointer<Cursor>.allocate(capacity: 1)
    private let captureLocal = UnsafeMutablePointer<Cursor>.allocate(capacity: 1)        // the audio thread's own
    private let captureRing = UnsafeMutablePointer<Int16>.allocate(capacity: WallStageDSP.captureFrames * 2)
    private let broadcastFlag = UnsafeMutablePointer<UInt32>.allocate(capacity: 1)

    private let rate: Float
    private let live: Bool
    private let lock = UnsafeMutablePointer<os_unfair_lock>.allocate(capacity: 1)
    private let shared = UnsafeMutablePointer<Shared>.allocate(capacity: 1)
    private let state = UnsafeMutablePointer<State>.allocate(capacity: 1)
    private let mail = UnsafeMutablePointer<Float>.allocate(capacity: P.count)
    private let aim = UnsafeMutablePointer<Float>.allocate(capacity: P.count)
    private let now = UnsafeMutablePointer<Float>.allocate(capacity: P.count)
    private let tuned = UnsafeMutablePointer<Float>.allocate(capacity: P.count)
    private let filters = UnsafeMutablePointer<StageFilter>.allocate(capacity: WallStageDSP.filterCount)
    private let rings = UnsafeMutablePointer<Float>.allocate(capacity: WallStageDSP.ringSize * WallStageDSP.ringCount)
    private let shadows = UnsafeMutablePointer<Float>.allocate(capacity: WallStageDSP.speakerCount * 2)
    private let sources = UnsafeMutablePointer<Int>.allocate(capacity: WallStageDSP.speakerCount)
    private let tapDelay = UnsafeMutablePointer<Int>.allocate(capacity: 32)
    private let tapGain = UnsafeMutablePointer<Float>.allocate(capacity: 32)
    private let damp = UnsafeMutablePointer<Float>.allocate(capacity: 4)
    private let tail = UnsafeMutablePointer<Float>.allocate(capacity: WallStageDSP.ringSize * 4)
    private let tailDamp = UnsafeMutablePointer<Float>.allocate(capacity: 4)
    private let tailLength = UnsafeMutablePointer<Int>.allocate(capacity: 4)
    private let ahead = UnsafeMutablePointer<Float>.allocate(capacity: WallStageDSP.lookAhead * 2)
    private let scratch = UnsafeMutablePointer<Float>.allocate(capacity: WallStageDSP.chunk * 7)
    private let energy = UnsafeMutablePointer<Float>.allocate(capacity: WallStageDSP.meterCount)
    private let sharedEnergy = UnsafeMutablePointer<Float>.allocate(capacity: WallStageDSP.meterCount)

    /// `live` false: a probe. It listens for the first real sample and plays nothing.
    init(rate: Double, live: Bool, request: WallStageRequest) {
        self.rate = Float(rate)
        self.live = live
        lock.initialize(to: os_unfair_lock())
        captureLock.initialize(to: os_unfair_lock())
        captureShared.initialize(to: Cursor())
        captureLocal.initialize(to: Cursor())
        captureRing.initialize(repeating: 0, count: Self.captureFrames * 2)
        broadcastFlag.initialize(to: 0)
        shared.initialize(to: Shared())
        state.initialize(to: State())
        for block in [mail, aim, now, tuned] { block.initialize(repeating: 0, count: P.count) }
        filters.initialize(repeating: StageFilter(), count: Self.filterCount)
        rings.initialize(repeating: 0, count: Self.ringSize * Self.ringCount)
        shadows.initialize(repeating: 0, count: Self.speakerCount * 2)
        sources.initialize(repeating: 0, count: Self.speakerCount)
        tapDelay.initialize(repeating: 0, count: 32)
        tapGain.initialize(repeating: 0, count: 32)
        damp.initialize(repeating: 0, count: 4)
        tail.initialize(repeating: 0, count: Self.ringSize * 4)
        tailDamp.initialize(repeating: 0, count: 4)
        tailLength.initialize(repeating: 1, count: 4)
        for (i, prime) in Self.tailPrimes.enumerated() {
            tailLength[i] = min(Self.ringSize - 1, Int((prime * rate / 48000).rounded()))
        }
        ahead.initialize(repeating: 0, count: Self.lookAhead * 2)
        scratch.initialize(repeating: 0, count: Self.chunk * 7)
        energy.initialize(repeating: 0, count: Self.meterCount)
        sharedEnergy.initialize(repeating: 0, count: Self.meterCount)
        for (i, speaker) in Self.speakers.enumerated() { sources[i] = speaker.ring * Self.ringSize }
        for (i, ms) in Self.reflections.enumerated() {
            tapDelay[i] = Int(ms / 1000 * rate)
            tapGain[i] = Self.reflectionSigns[i % 16] * Float(exp(-ms / 30))
        }
        let r = self.rate
        filters[3].tune(.peak, 3100, q: 1.1, gain: 2.2, rate: r)
        filters[4].tune(.highpass, 145, rate: r)
        filters[5].tune(.lowpass, 7500, rate: r)
        filters[6].tune(.lowpass, 6500, rate: r)
        for side in 0..<2 {
            filters[37 + side].tune(.lowpass, 7500, rate: r)
            filters[39 + side].tune(.highpass, 65, rate: r)
            filters[51 + side].tune(.highpass, 20, rate: r)
            filters[7 + side].tune(.highpass, 1100, rate: r)
            filters[9 + side].tune(.lowpass, 11500, rate: r)
            filters[14 + side].tune(.highpass, 180, rate: r)
            filters[16 + side].tune(.highpass, 34, rate: r)
            filters[18 + side].tune(.peak, 240, q: 1, gain: -1.8, rate: r)
            filters[20 + side].tune(.peak, 3200, q: 0.9, gain: 1.8, rate: r)
            filters[22 + side].tune(.peak, 58, q: 0.9, gain: 2, rate: r)
        }
        // Before the device starts nobody else reads these: begin exactly where the listener stands.
        fill(aim, request)
        now.update(from: aim, count: P.count)
        mail.update(from: aim, count: P.count)
        retune()
    }

    deinit {
        lock.deallocate(); shared.deallocate(); state.deallocate()
        for block in [mail, aim, now, tuned, rings, shadows, tapGain, damp, tail, tailDamp, ahead, scratch, energy, sharedEnergy] { block.deallocate() }
        filters.deallocate(); sources.deallocate(); tapDelay.deallocate(); tailLength.deallocate()
        captureLock.deallocate(); captureShared.deallocate(); captureLocal.deallocate()
        captureRing.deallocate(); broadcastFlag.deallocate()
    }

    // MARK: control side

    func set(_ request: WallStageRequest) {
        let wanted = UnsafeMutablePointer<Float>.allocate(capacity: P.count)
        defer { wanted.deallocate() }
        wanted.initialize(repeating: 0, count: P.count)
        fill(wanted, request)
        os_unfair_lock_lock(lock)                       // this side may wait; the audio thread only tries
        mail.update(from: wanted, count: P.count)
        shared.pointee.fresh = true
        os_unfair_lock_unlock(lock)
    }

    func read() -> Reading {
        var out = Reading()
        os_unfair_lock_lock(lock)
        let seen = shared.pointee
        shared.pointee.peak = 0
        shared.pointee.frames = 0
        for i in 0..<Self.meterCount {
            out.levels[i] = seen.frames > 0 ? (sharedEnergy[i] / Float(seen.frames)).squareRoot() : 0
            sharedEnergy[i] = 0
        }
        os_unfair_lock_unlock(lock)
        out.callbacks = seen.callbacks
        out.inputs = seen.inputs
        out.peak = seen.peak
        return out
    }

    func setBroadcast(_ active: Bool) {
        if active && broadcastFlag.pointee == 0 {
            os_unfair_lock_lock(captureLock)
            captureShared.pointee.read = captureShared.pointee.write      // nothing stale goes out
            os_unfair_lock_unlock(captureLock)
        }
        broadcastFlag.pointee = active ? 1 : 0
    }

    /// What has arrived since the last call: interleaved Int16LE stereo and its sample rate.
    func drainBroadcastPcm() -> (Data, UInt32)? {
        os_unfair_lock_lock(captureLock)
        let cursor = captureShared.pointee
        os_unfair_lock_unlock(captureLock)
        let frames = cursor.write - cursor.read
        guard frames > 0, frames <= Self.captureFrames else { return nil }
        var pcm = Data(count: frames * 4)
        pcm.withUnsafeMutableBytes { (raw: UnsafeMutableRawBufferPointer) -> Void in
            let out = raw.bindMemory(to: Int16.self)
            for n in 0..<frames {
                let at = (cursor.read + n) % Self.captureFrames * 2
                out[n * 2] = captureRing[at].littleEndian
                out[n * 2 + 1] = captureRing[at + 1].littleEndian
            }
        }
        os_unfair_lock_lock(captureLock)
        captureShared.pointee.read = cursor.write
        os_unfair_lock_unlock(captureLock)
        return (pcm, UInt32(rate.rounded()))
    }

    private struct Tone {
        var low = 0.0, mud = 0.0, presence = 0.0, air = 0.0, airHz = 10000.0, sub = 0.0, clean = 18.0
        var threshold = 0.0, ratio = 1.0, knee = 0.0, attack = 0.003, release = 0.25, post = 0.0
    }
    private static func tone(_ preset: String) -> Tone {
        switch preset {
        case "studio": return Tone(low: 0, mud: -1.4, presence: 1.5, air: 1.9, airHz: 9500, sub: 0.6, clean: 28,
                                   threshold: -14, ratio: 2, knee: 12, attack: 0.015, release: 0.18, post: 0.8)
        case "hifi": return Tone(low: 1, mud: -0.6, presence: 0, air: 1.2, sub: 1.5)
        case "vocal": return Tone(low: -2, mud: -2, presence: 3.5, air: 0.5, sub: -1)
        case "night": return Tone(low: -3, mud: -1, presence: 2, air: 0, sub: -2.5,
                                  threshold: -18, ratio: 4.5, knee: 12, attack: 0.006, release: 0.28, post: -3.5)
        default: return Tone(low: 1.5, mud: -0.5, presence: 0.5, air: 0, sub: 1.4)
        }
    }

    /// The output device's correction, the same table as audio-stage.js: how much of the 65 Hz high-pass (0 or 1),
    /// low shelf (Hz, dB), three bells (Hz, Q, dB each), high shelf (Hz, dB).
    private static func device(_ name: String) -> [Double] {
        switch name {
        case "airpods": return [0, 45, 1.6, 280, 1.1, -2.0, 3000, 1.2, 1.5, 5800, 2.2, -1.4, 11500, 2.2]
        case "overear": return [0, 50, 1.2, 240, 1.0, -1.5, 3200, 1.1, 1.4, 5800, 2.2, 0, 10500, 1.6]
        case "macbook": return [1, 45, 0, 110, 1.2, 2.4, 340, 1.2, -2.2, 3400, 1.1, 1.8, 9000, 1.4]
        default: return [0, 45, 0, 280, 1.1, 0, 3000, 1.2, 0, 5800, 2.2, 0, 11500, 0]
        }
    }

    /// Everything that needs trigonometry happens here, off the audio thread.
    private func fill(_ p: UnsafeMutablePointer<Float>, _ request: WallStageRequest) {
        let hall = request.hall, headphones = request.mode == "headphones", rate = Double(self.rate)
        let ear = 1.7, rightX = cos(request.yaw), rightZ = sin(request.yaw)
        var stage = 1.0, console = 0.0
        if hall {                                                // the console joins in only close to it, at equal power
            let near = distance(request.x - 6.05, ear - 1.0, request.z - 18.9)
            let t = max(0, min(1, 1 - near / 5.5))
            console = 0.55 * t * t * (3 - 2 * t)
            stage = (1 - console * console).squareRoot()
        }
        // Outside the front doors the hall falls away, silent 28 m out, duller all the way; its room sound is
        // gone after 8 m. The same curve as audio-stage.js.
        var outGain = 1.0, outRoom = 1.0, outer = 1.0
        if hall && request.z > 21.5 {
            let x = request.x * 0.65, z = request.z - 21.5
            let outDist = (x * x + z * z).squareRoot()
            let outRatio = max(0, min(1, outDist / 28.0))
            outGain = outRatio >= 1 ? 0 : pow(1 - outRatio, 1.85) * cos(outRatio * Double.pi * 0.5)
            let outCutoff = 20000 * pow(650.0 / 20000, pow(outRatio, 0.72))
            outRoom = max(0, 1 - outDist / 8)
            outer = 1 - exp(-2 * Double.pi * min(outCutoff, rate * 0.45) / rate)
        }
        p[P.outer] = Float(outer)
        // How far the room reaches out of the head: the wet level, and everything that is not in front.
        let wet = (request.depth == "natural" ? 0.62 : request.depth == "imax" ? 1.45 : 1.0) * outRoom
        let around = request.depth == "natural" ? 0.80 : request.depth == "imax" ? 1.32 : 1.0
        for (i, speaker) in Self.speakers.enumerated() {
            let dx = speaker.x - request.x, dy = speaker.y - ear, dz = speaker.z - request.z
            let away = max(0.3, distance(dx, dy, dz))
            let lateral = max(-1, min(1, (dx * rightX + dz * rightZ) / away))
            let front = (dx * rightZ - dz * rightX) / away
            let reference = hall ? 7.0 : 4.2, rolloff = hall ? 0.42 : 0.55, limit = hall ? 50.0 : 40.0
            let level = reference / (reference + rolloff * (min(limit, max(reference, away)) - reference))
            var gain = speaker.feed * level * (hall ? 0.6 : 0.5)
            if i == 11 || i == 12 { gain *= stage } else if i == 13 || i == 14 { gain *= console }
            if (3...10).contains(i) || i >= 15 { gain *= around }
            if (i >= 11) != hall { gain = 0 }
            // Woodworth: the far ear hears a sphere's detour later, softer and darker.
            let angle = asin(lateral), detour = 0.0875 / 343 * (angle + sin(angle))
            let behind = 1 - 0.50 * max(0, -front)
            for ear in 0..<2 {
                let shade = max(0, ear == 0 ? lateral : -lateral)        // how far this ear is turned away
                let lit = max(0, ear == 0 ? -lateral : lateral)
                let late = speaker.late / 1000 + max(0, ear == 0 ? detour : -detour)
                let cutoff = min(18000 * pow(3000.0 / 18000, shade) * behind, rate * 0.45)
                p[i * 6 + ear] = Float(gain * (1 + 0.18 * lit - 0.58 * shade))      // 9 dB between the ears
                p[i * 6 + 2 + ear] = Float(late * rate + 2)
                p[i * 6 + 4 + ear] = Float(1 - exp(-2 * Double.pi * cutoff / rate))
            }
        }
        let tone = Self.tone(request.preset), studio = request.preset == "studio"
        p[P.head] = headphones ? 1 : 0
        p[P.speakers] = headphones ? 0 : 0.88
        p[P.theatre] = headphones && !studio ? Float((hall ? 0.27 : 0.25) * wet) : 0
        p[P.control] = headphones && studio ? Float(0.16 * wet) : 0
        // Each line of the tail loses 60 dB in the room's own decay time.
        let decay = studio ? 0.30 : hall ? 0.82 : 0.64
        for i in 0..<4 { p[P.feedback + i] = Float(pow(10, -3 * Double(tailLength[i]) / (decay * rate))) }
        p[P.width] = hall ? 1.10 : 1.14
        p[P.sub] = Float((hall ? 0.72 : 0.60) * pow(10, tone.sub / 20))
        p[P.low] = Float(tone.low); p[P.mud] = Float(tone.mud)
        p[P.presence] = Float(tone.presence); p[P.air] = Float(tone.air)
        p[P.airHz] = Float(tone.airHz); p[P.clean] = Float(tone.clean)
        p[P.warm] = request.preset == "hifi" ? 1 : 0
        for (i, value) in Self.device(request.device).enumerated() { p[P.device + i] = Float(value) }
        // The first bounce off the west and the east wall, each from where that wall lies for this head.
        p[P.walls] = headphones ? Float(0.075 * outRoom) : 0
        p[P.wallHz] = hall ? 5200 : 3800
        let half = hall ? 6.1 : 12.0, x = max(-half, min(half, request.x))
        for wall in 0..<2 {
            let away = wall == 0 ? x + half : half - x
            let angle = ((wall == 0 ? -rightX : rightX) + 1) * Double.pi / 4
            p[P.bounce + wall] = Float(max(0.014, min(0.048, 2 * away / 343)) * rate)
            p[P.bounce + 2 + wall * 2] = Float(cos(angle) + 0.18 * sin(angle))       // no wall is heard by one ear alone
            p[P.bounce + 3 + wall * 2] = Float(sin(angle) + 0.18 * cos(angle))
        }
        p[P.cross] = hall ? 70 : 80
        p[P.subBell] = hall ? 58 : 55; p[P.subBoost] = hall ? 1.6 : 1.5
        // The same make-up rule as the browser's compressor: 60 % of what a full-scale signal loses.
        let slope = 1 - 1 / tone.ratio, makeUp = 0.6 * max(0, -tone.threshold) * slope
        p[P.threshold] = Float(tone.threshold); p[P.slope] = Float(slope); p[P.knee] = Float(tone.knee)
        p[P.attack] = Float(1 - exp(-16 / (tone.attack * rate)))
        p[P.release] = Float(1 - exp(-16 / (tone.release * rate)))
        p[P.post] = Float(pow(10, (makeUp + tone.post) / 20) * outGain)
    }

    private func distance(_ x: Double, _ y: Double, _ z: Double) -> Double { (x * x + y * y + z * z).squareRoot() }

    // MARK: audio thread

    func render(_ input: UnsafePointer<AudioBufferList>, _ output: UnsafeMutablePointer<AudioBufferList>) {
        let outs = UnsafeMutableAudioBufferListPointer(output)
        for i in 0..<outs.count {
            if let data = outs[i].mData { memset(data, 0, Int(outs[i].mDataByteSize)) }
        }
        state.pointee.callbacks += 1
        // The device's own inputs (a headset's microphone, switched off) come first; the tap is the last stream.
        let ins = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: input))
        if ins.count > 0, let raw = ins[ins.count - 1].mData, ins[ins.count - 1].mNumberChannels > 0 {
            state.pointee.inputs += 1
            let channels = Int(ins[ins.count - 1].mNumberChannels)
            let frames = Int(ins[ins.count - 1].mDataByteSize) / (4 * channels)
            process(raw.assumingMemoryBound(to: Float.self), channels, frames, outs)
        }
        guard os_unfair_lock_trylock(lock) else { return }
        if shared.pointee.fresh {
            aim.update(from: mail, count: P.count)
            shared.pointee.fresh = false
        }
        shared.pointee.callbacks = state.pointee.callbacks
        shared.pointee.inputs = state.pointee.inputs
        shared.pointee.peak = max(shared.pointee.peak, state.pointee.peak)
        shared.pointee.frames += state.pointee.frames
        for i in 0..<Self.meterCount { sharedEnergy[i] += energy[i]; energy[i] = 0 }
        os_unfair_lock_unlock(lock)
        state.pointee.peak = 0
        state.pointee.frames = 0
    }

    private static func pcm16(_ value: Float) -> Int16 {
        value.isFinite ? Int16(max(-1, min(1, value)) * 32767) : 0
    }

    private func capture(_ source: UnsafeMutablePointer<Float>, _ channels: Int, _ second: Int, _ frames: Int) {
        if os_unfair_lock_trylock(captureLock) {
            captureLocal.pointee.read = captureShared.pointee.read
            os_unfair_lock_unlock(captureLock)
        }
        var write = captureLocal.pointee.write
        let count = min(frames, max(0, Self.captureFrames - (write - captureLocal.pointee.read)))   // full: drop
        for n in 0..<count {
            let at = write % Self.captureFrames * 2
            captureRing[at] = Self.pcm16(source[n * channels])
            captureRing[at + 1] = Self.pcm16(source[n * channels + second])
            write += 1
        }
        captureLocal.pointee.write = write
        if os_unfair_lock_trylock(captureLock) {
            captureShared.pointee.write = write
            os_unfair_lock_unlock(captureLock)
        }
    }

    private func process(_ source: UnsafeMutablePointer<Float>, _ channels: Int, _ frames: Int,
                         _ outs: UnsafeMutableAudioBufferListPointer) {
        let second = channels > 1 ? 1 : 0
        if broadcastFlag.pointee != 0 { capture(source, channels, second, frames) }
        var peak = state.pointee.peak
        for n in 0..<frames { peak = max(peak, max(abs(source[n * channels]), abs(source[n * channels + second]))) }
        state.pointee.peak = peak.isFinite ? peak : 0
        guard live, outs.count > 0, let first = outs[0].mData, outs[0].mNumberChannels > 0 else { return }
        let left = first.assumingMemoryBound(to: Float.self), stride = Int(outs[0].mNumberChannels)
        var right: UnsafeMutablePointer<Float>?
        if stride > 1 { right = left + 1 }
        else if outs.count > 1, outs[1].mNumberChannels == 1 { right = outs[1].mData?.assumingMemoryBound(to: Float.self) }
        let total = min(frames, Int(outs[0].mDataByteSize) / (4 * stride))
        let outL = scratch, outR = scratch + Self.chunk
        var done = 0
        while done < total {
            let count = min(Self.chunk, total - done)
            render(source + done * channels, channels, second, count)
            for n in 0..<count {
                let at = (done + n) * stride
                if let right { left[at] = outL[n]; right[at] = outR[n] }
                else { left[at] = (outL[n] + outR[n]) * 0.5 }
            }
            done += count
        }
        state.pointee.frames += total
    }

    /// Follows the settings that shape filters; only what really moved is computed again.
    private func retune() {
        func moved(_ range: ClosedRange<Int>) -> Bool {
            var any = false
            for i in range where abs(now[i] - tuned[i]) > 0.001 * max(1, abs(now[i])) { any = true }
            if any { for i in range { tuned[i] = now[i] } }
            return any
        }
        let r = rate
        // Linkwitz-Riley, 24 dB an octave: every path runs through two equal Butterworth filters.
        if moved(P.cross...P.cross) {
            let cross = now[P.cross]
            for i in 0..<3 {                                                 // left, right, centre
                filters[i].tune(.highpass, cross, rate: r)
                filters[34 + i].tune(.highpass, cross, rate: r)
            }
            filters[11].tune(.lowpass, cross, rate: r)
            filters[12].tune(.lowpass, cross, rate: r)
        }
        if moved(P.wallHz...P.wallHz) { for i in 0..<2 { filters[53 + i].tune(.lowpass, now[P.wallHz], rate: r) } }
        if moved(P.subBell...P.subBoost) {
            filters[13].tune(.peak, now[P.subBell], q: 0.9, gain: now[P.subBoost], rate: r)
        }
        let d = P.device
        if moved((d + 1)...(d + 13)) {
            for i in 0..<2 {
                filters[41 + i].tune(.lowShelf, now[d + 1], gain: now[d + 2], rate: r)
                filters[43 + i].tune(.peak, now[d + 3], q: now[d + 4], gain: now[d + 5], rate: r)
                filters[45 + i].tune(.peak, now[d + 6], q: now[d + 7], gain: now[d + 8], rate: r)
                filters[47 + i].tune(.peak, now[d + 9], q: now[d + 10], gain: now[d + 11], rate: r)
                filters[49 + i].tune(.highShelf, now[d + 12], gain: now[d + 13], rate: r)
            }
        }
        if moved(P.low...P.clean) {
            for i in 0..<2 {
                filters[24 + i].tune(.highpass, now[P.clean], rate: r)
                filters[26 + i].tune(.lowShelf, 90, gain: now[P.low], rate: r)
                filters[28 + i].tune(.peak, 260, q: 1, gain: now[P.mud], rate: r)
                filters[30 + i].tune(.peak, 3100, q: 1, gain: now[P.presence], rate: r)
                filters[32 + i].tune(.highShelf, now[P.airHz], gain: now[P.air], rate: r)
            }
        }
    }

    /// The highest point between samples b and c, at a quarter, a half and three quarters (Catmull-Rom): 4x true peak.
    @inline(__always) private static func between(_ a: Float, _ b: Float, _ c: Float, _ d: Float) -> Float {
        let first: Float = 0.8671875 * b + 0.2265625 * c - 0.0703125 * a - 0.0234375 * d
        let middle: Float = 0.5625 * (b + c) - 0.0625 * (a + d)
        let last: Float = 0.2265625 * b + 0.8671875 * c - 0.0234375 * a - 0.0703125 * d
        return max(abs(first), max(abs(middle), abs(last)))
    }

    /// The diffuse tail: a feedback delay network. Four lines, each darkened by velvet, are mixed by an orthogonal
    /// 4x4 Hadamard matrix (it keeps the energy, so only `feedback` decides the decay) and fed back. Lines 0 and 2
    /// start with the left channel, 1 and 3 with the right; the ears hear different pairs, so the tail surrounds the head.
    private func diffuse(_ outL: UnsafeMutablePointer<Float>, _ outR: UnsafeMutablePointer<Float>, _ start: Int, _ count: Int,
                         from: Float, up: Float) {
        let size = Self.ringSize, mask = size - 1
        if from < 1e-5 && up <= 0 {
            if state.pointee.ringing {                      // silent now: nothing old may sound at the next start
                memset(tail, 0, size * 4 * MemoryLayout<Float>.stride)
                for i in 0..<4 { tailDamp[i] = 0 }
                state.pointee.ringing = false
            }
            return
        }
        state.pointee.ringing = true
        let roomL = rings + 7 * size, roomR = rings + 8 * size
        let line1 = tail + size, line2 = tail + 2 * size, line3 = tail + 3 * size
        let n0 = tailLength[0], n1 = tailLength[1], n2 = tailLength[2], n3 = tailLength[3]
        let g0 = now[P.feedback], g1 = now[P.feedback + 1], g2 = now[P.feedback + 2], g3 = now[P.feedback + 3]
        let velvet: Float = 1 - expf(-2 * Float.pi * 5500 / rate), before = Int(0.022 * rate)
        var d0 = tailDamp[0], d1 = tailDamp[1], d2 = tailDamp[2], d3 = tailDamp[3], level = from
        for n in 0..<count {
            let i = start + n
            d0 += (tail[(i - n0) & mask] - d0) * velvet
            d1 += (line1[(i - n1) & mask] - d1) * velvet
            d2 += (line2[(i - n2) & mask] - d2) * velvet
            d3 += (line3[(i - n3) & mask] - d3) * velvet
            let a: Float = d0 * g0, b: Float = d1 * g1, c: Float = d2 * g2, d: Float = d3 * g3
            let inL: Float = roomL[(i - before) & mask] * 0.5 + 1e-18      // the constant keeps the lines out of denormals
            let inR: Float = roomR[(i - before) & mask] * 0.5 + 1e-18
            let at = i & mask
            tail[at] = inL + 0.5 * (a + b + c + d)
            line1[at] = inR + 0.5 * (a - b + c - d)
            line2[at] = inL + 0.5 * (a + b - c - d)
            line3[at] = inR + 0.5 * (a - b - c + d)
            level += up
            let wet: Float = level * Self.tailShare
            outL[n] += (d0 - d2) * wet
            outR[n] += (d1 - d3) * wet
        }
        tailDamp[0] = d0; tailDamp[1] = d1; tailDamp[2] = d2; tailDamp[3] = d3
    }

    /// At most `chunk` frames, into the first two scratch rows.
    private func render(_ source: UnsafeMutablePointer<Float>, _ channels: Int, _ second: Int, _ count: Int) {
        let size = Self.ringSize, mask = size - 1, f = filters
        let outL = scratch, outR = scratch + Self.chunk, bass = scratch + 2 * Self.chunk
        let flatL = scratch + 3 * Self.chunk, flatR = scratch + 4 * Self.chunk
        let accL = scratch + 5 * Self.chunk, accR = scratch + 6 * Self.chunk
        let start = state.pointee.write

        // Settings that move per chunk; the six mix gains also ramp inside it.
        let step: Float = 1 / Float(count), glide: Float = 1 - expf(-Float(count) / (0.03 * rate))
        let head0 = now[P.head], spk0 = now[P.speakers], theatre0 = now[P.theatre], control0 = now[P.control], post0 = now[P.post]
        let walls0 = now[P.walls]
        for i in P.head..<P.bounce { now[i] += (aim[i] - now[i]) * glide }
        now[P.outer] += (aim[P.outer] - now[P.outer]) * glide
        retune()
        let wallsUp = (now[P.walls] - walls0) * step
        let headUp = (now[P.head] - head0) * step, spkUp = (now[P.speakers] - spk0) * step, postUp = (now[P.post] - post0) * step
        let theatreUp = (now[P.theatre] - theatre0) * step, controlUp = (now[P.control] - control0) * step
        let width = now[P.width], sub = now[P.sub]

        // 1. The feeds of every speaker, into their rings.
        for n in 0..<count {
            let i = (start + n) & mask
            var l = source[n * channels], r = source[n * channels + second]
            if !l.isFinite { l = 0 }
            if !r.isFinite { r = 0 }
            l += 1e-18; r += 1e-18                                   // keeps the filters out of denormals
            let mid = (l + r) * 0.5, side = (l - r) * 0.5
            let mainL = f[34].run(f[0].run(l)), mainR = f[35].run(f[1].run(r))
            let centre = f[36].run(f[2].run(f[3].run(mid)))
            let around = f[5].run(f[4].run(side)), rear = f[6].run(around)
            let topL = f[9].run(f[7].run(l)) * 0.50, topR = f[10].run(f[8].run(r)) * 0.50
            let low = f[13].run(f[12].run(f[11].run(mid)))
            rings[i] = mainL; rings[size + i] = mainR; rings[2 * size + i] = centre
            rings[3 * size + i] = around; rings[4 * size + i] = rear
            rings[5 * size + i] = topL; rings[6 * size + i] = topR
            let roomL = f[14].run(l), roomR = f[15].run(r)
            let fillL = f[37].run(roomL), fillR = f[38].run(roomR)
            rings[7 * size + i] = roomL; rings[8 * size + i] = roomR
            rings[9 * size + i] = fillL; rings[10 * size + i] = fillR
            energy[7] += fillL * fillL; energy[8] += fillR * fillR
            bass[n] = low * sub
            let wide = side * width
            flatL[n] = f[22].run(f[20].run(f[18].run(f[16].run(mid + wide))))
            flatR[n] = f[23].run(f[21].run(f[19].run(f[17].run(mid - wide))))
            accL[n] = bass[n]; accR[n] = bass[n]
            energy[0] += l * l; energy[1] += r * r; energy[2] += centre * centre; energy[3] += low * low
            energy[4] += around * around; energy[5] += rear * rear; energy[6] += (topL * topL + topR * topR) * 0.5
        }

        // 2. Each speaker to both ears: time, level and head shadow, all gliding.
        let k: Float = 1 - expf(-1 / (0.03 * rate))
        for s in 0..<Self.speakerCount {
            for ear in 0..<2 {
                let g = s * 6 + ear, d = g + 2, h = g + 4
                if abs(aim[g]) + abs(now[g]) < 1e-5 {
                    now[g] = aim[g]; now[d] = aim[d]; now[h] = aim[h]; shadows[s * 2 + ear] = 0
                    continue
                }
                let ring = rings + sources[s], out = ear == 0 ? accL : accR
                var gain = now[g], delay = now[d], bright = now[h], z = shadows[s * 2 + ear]
                for n in 0..<count {
                    gain += (aim[g] - gain) * k
                    delay += (aim[d] - delay) * k
                    bright += (aim[h] - bright) * k
                    let whole = Int(delay), part = delay - Float(whole), at = start + n - whole
                    let a = ring[at & mask], b = ring[(at - 1) & mask]
                    z += (a + (b - a) * part - z) * bright
                    out[n] += z * gain
                }
                now[g] = gain; now[d] = delay; now[h] = bright; shadows[s * 2 + ear] = z
            }
        }

        // 3. The room: eight early reflections an ear, every other one from across.
        for room in 0..<2 {
            let from = room == 0 ? theatre0 : control0, up = room == 0 ? theatreUp : controlUp
            if from < 1e-5 && up <= 0 { continue }
            let soft: Float = 1 - expf(-2 * Float.pi * (room == 0 ? 6000 : 8200) / rate)
            for ear in 0..<2 {
                let taps = room * 16 + ear * 8, out = ear == 0 ? accL : accR
                var z = damp[room * 2 + ear], level = from
                for n in 0..<count {
                    var sum: Float = 0
                    for t in 0..<8 {
                        let ring = rings + (7 + (ear + t) % 2) * size
                        sum += ring[(start + n - tapDelay[taps + t]) & mask] * tapGain[taps + t]
                    }
                    z += (sum - z) * soft
                    level += up
                    out[n] += z * level * Self.earlyShare
                }
                damp[room * 2 + ear] = z
            }
        }
        diffuse(accL, accR, start, count, from: theatre0 + control0, up: theatreUp + controlUp)

        // The two side walls: their delays glide slowly (80 ms), so walking bends no pitch.
        if walls0 < 1e-5 && wallsUp <= 0 {
            for i in P.bounce..<P.outer { now[i] = aim[i] }
        } else {
            let slow: Float = 1 - expf(-1 / (0.08 * rate))
            for wall in 0..<2 {
                let ring = rings + (7 + wall) * size, d = P.bounce + wall, g = P.bounce + 2 + wall * 2
                var delay = now[d], toL = now[g], toR = now[g + 1], level = walls0
                for n in 0..<count {
                    delay += (aim[d] - delay) * slow
                    toL += (aim[g] - toL) * slow
                    toR += (aim[g + 1] - toR) * slow
                    level += wallsUp
                    let whole = Int(delay), part = delay - Float(whole), at = start + n - whole
                    let a = ring[at & mask], b = ring[(at - 1) & mask]
                    let echo = f[53 + wall].run(a + (b - a) * part) * level
                    accL[n] += echo * toL
                    accR[n] += echo * toR
                }
                now[d] = delay; now[g] = toL; now[g + 1] = toR
            }
        }

        // 4. Tone, tube warmth, compressor, output device, look-ahead true-peak limiter (-1 dBTP).
        var s = state.pointee
        var head = head0, spk = spk0, post = post0
        let threshold = aim[P.threshold], slope = aim[P.slope], knee = max(0.01, aim[P.knee])
        let attack = aim[P.attack], release = aim[P.release]
        let listen: Float = 1 - expf(-1 / (0.010 * rate)), follow: Float = 1 - expf(-1 / (0.002 * rate))
        let recover: Float = 1 - expf(-1 / (0.120 * rate)), rise: Float = 1 / (0.060 * rate)
        let top: Float = 0.891, window = Self.lookAhead
        let warm = now[P.warm], thin = now[P.device], outer = now[P.outer]
        for n in 0..<count {
            head += headUp; spk += spkUp; post += postUp
            var l = accL[n] * head + flatL[n] * spk, r = accR[n] * head + flatR[n] * spk
            l = f[32].run(f[30].run(f[28].run(f[26].run(f[24].run(l)))))
            r = f[33].run(f[31].run(f[29].run(f[27].run(f[25].run(r)))))
            // The square adds the second harmonic and nothing else; the 20 Hz high-pass takes its offset away.
            let tubeL = f[51].run(l + 0.018 * (l * l - 0.12)), tubeR = f[52].run(r + 0.018 * (r * r - 0.12))
            l += (tubeL - l) * warm; r += (tubeR - r) * warm
            s.loud += (max(l * l, r * r) - s.loud) * listen
            if n & 15 == 0 {
                var wanted: Float = 0
                if slope > 0 {
                    let over: Float = 10 * log10f(s.loud + 1e-12) - threshold
                    if over >= knee / 2 { wanted = over * slope }
                    else if over > -knee / 2 { let into = over + knee / 2; wanted = slope * into * into / (2 * knee) }
                }
                s.cut += (wanted - s.cut) * (wanted > s.cut ? attack : release)
                s.holdGain = powf(10, -s.cut / 20)
            }
            s.squeeze += (s.holdGain - s.squeeze) * follow
            let gain = s.squeeze * post
            l *= gain; r *= gain
            let thinL = f[39].run(l), thinR = f[40].run(r)
            l += (thinL - l) * thin; r += (thinR - r) * thin
            l = f[49].run(f[47].run(f[45].run(f[43].run(f[41].run(l)))))
            r = f[50].run(f[48].run(f[46].run(f[44].run(f[42].run(r)))))
            // Peaks between the samples count too.
            let betweenL = Self.between(s.l3, s.l2, s.l1, l)
            let betweenR = Self.between(s.r3, s.r2, s.r1, r)
            s.l3 = s.l2; s.l2 = s.l1; s.l1 = l
            s.r3 = s.r2; s.r2 = s.r1; s.r1 = r
            let peak = max(max(abs(l), abs(r)), max(betweenL, betweenR))
            let safe: Float = peak > top ? top / peak : 1
            if safe <= s.limit { s.limit = safe; s.hold = window + 8 }
            else if s.hold > 0 { s.hold -= 1 }
            else { s.limit += (1 - s.limit) * recover }
            s.ceiling += (s.limit - s.ceiling) * 0.075
            let oldL = ahead[s.ahead], oldR = ahead[window + s.ahead]
            ahead[s.ahead] = l; ahead[window + s.ahead] = r
            s.ahead = s.ahead + 1 == window ? 0 : s.ahead + 1
            s.fade = min(1, s.fade + rise)
            let level = s.ceiling * s.fade
            var farL = max(-top, min(top, oldL * level)), farR = max(-top, min(top, oldR * level))
            if outer < 0.9999 {                              // two gentle poles: the sound through a doorway
                s.farL += (farL - s.farL) * outer; s.farL2 += (s.farL - s.farL2) * outer
                s.farR += (farR - s.farR) * outer; s.farR2 += (s.farR - s.farR2) * outer
                farL = s.farL2; farR = s.farR2
            } else {
                s.farL = farL; s.farL2 = farL; s.farR = farR; s.farR2 = farR
            }
            outL[n] = farL
            outR[n] = farR
        }
        s.write = (start + count) & mask
        state.pointee = s
    }
}

/// The wall page's sound, taken at the system's audio layer and played back through WallStageDSP.
/// A process tap on this app's own WebKit helpers feeds a private aggregate device; nothing is recorded.
///
/// The same tap serves the Apple Music and NetEase apps when the page asks for one of them.
///
/// The page must never fall silent because of this. macOS may hand out a tap that delivers only zeros when
/// audio capture is not allowed, so the first tap leaves the page's own sound alone ("probe") and only
/// listens. The muting tap replaces it after real samples have arrived. Any failure removes everything.
@available(macOS 14.2, *)
private final class NativeWallAudioStage: @unchecked Sendable {
    /// One tap, its device and its engine.
    private final class Link {
        let tap: AudioObjectID, device: AudioObjectID, dsp: WallStageDSP, live: Bool
        let processes: Set<AudioObjectID>, rate: Double, openedAt: TimeInterval
        var proc: AudioDeviceIOProcID?
        var callbacks = 0, inputs = 0, movedAt: TimeInterval, fedAt: TimeInterval, heardAt: TimeInterval
        var announced = false, doubted = false, idle = 0
        init(tap: AudioObjectID, device: AudioObjectID, dsp: WallStageDSP, live: Bool, processes: Set<AudioObjectID>, rate: Double, at now: TimeInterval) {
            self.tap = tap; self.device = device; self.dsp = dsp; self.live = live
            self.processes = processes; self.rate = rate
            openedAt = now; movedAt = now; fedAt = now; heardAt = now
        }
    }
    private typealias Responsible = @convention(c) (pid_t) -> pid_t

    private let queue = DispatchQueue(label: "house.wall-audio-stage", qos: .userInitiated)
    private let onState: @Sendable (String, String) -> Void
    private let onLevels: @Sendable ([Float]) -> Void
    private let onPcm: @Sendable (Data, UInt32) -> Void
    // Everything below lives on `queue`.
    private var broadcasting = false
    private var pump: DispatchSourceTimer?
    private var request: WallStageRequest?
    private var link: Link?
    private var timer: DispatchSourceTimer?
    private var quick = false
    private var watching = false
    private var proven = false            // real samples arrive: the next tap may mute at once
    private var allowed = false           // they have arrived since launch: silence is not a missing permission
    private var tries = 0, failures = 0, probes = 0
    private var nextScan: TimeInterval = 0, nextCheck: TimeInterval = 0
    private var lastState = ""

    init(onState: @escaping @Sendable (String, String) -> Void, onLevels: @escaping @Sendable ([Float]) -> Void,
         onPcm: @escaping @Sendable (Data, UInt32) -> Void) {
        self.onState = onState
        self.onLevels = onLevels
        self.onPcm = onPcm
    }

    /// Safari's audio helper has the same bundle id as ours. Only the system's own record of who is
    /// responsible for a process tells them apart; without it no web page is tapped at all.
    private static let responsible: Responsible? = {
        guard let symbol = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "responsibility_get_pid_responsible_for_pid") else { return nil }
        return unsafeBitCast(symbol, to: Responsible.self)
    }()

    // MARK: from the main thread

    func run(_ wanted: WallStageRequest) { queue.async { self.follow(wanted) } }
    func stop() { queue.async { self.halt() } }
    /// While on, the tapped sound is handed to `onPcm` every 20 ms.
    func setBroadcast(_ active: Bool) { queue.async { self.broadcast(active) } }
    /// The app is quitting: wait for the tap to go, but never hang on it.
    func shutdown() {
        let done = DispatchSemaphore(value: 0)
        queue.async { self.halt(); done.signal() }
        _ = done.wait(timeout: .now() + 1)
    }

    // MARK: on the queue

    private var clock: TimeInterval { ProcessInfo.processInfo.systemUptime }

    private func broadcast(_ active: Bool) {
        guard active != broadcasting else { return }
        broadcasting = active
        pump?.cancel()
        pump = nil
        link?.dsp.setBroadcast(active)
        guard active else { return }
        let source = DispatchSource.makeTimerSource(queue: queue)
        source.schedule(deadline: .now(), repeating: 0.02, leeway: .milliseconds(3))
        source.setEventHandler { [weak self] in
            guard let self, let chunk = self.link?.dsp.drainBroadcastPcm() else { return }
            self.onPcm(chunk.0, chunk.1)
        }
        pump = source
        source.resume()
    }

    private func say(_ state: String, _ detail: String = "") {
        // A listen-only tap is not the house's stage: it has nothing to report but a missing permission.
        let shown = request?.listenOnly == true && state != "permission" ? "off" : state
        guard shown != lastState else { return }
        lastState = shown
        onState(shown, detail)
    }

    private func follow(_ wanted: WallStageRequest) {
        let old = request
        request = wanted
        if old == nil {
            lastState = ""
            say("waiting")
            watchOutputDevice()
        }
        if old == nil || wanted.playing && old?.playing == false { retry(after: 0) }
        if old != wanted { link?.dsp.set(wanted) }
        if timer == nil || quick != wanted.meters { startTimer(quick: wanted.meters) }
        if let old, old.source != wanted.source || old.listenOnly != wanted.listenOnly {   // never go on tapping the app that was left
            probes = 0; failures = 0                     // a new source gets its full set of tries at once
            retry(after: 0)
            lastState = ""
            say("waiting")
            reopen()
        }
    }

    private func halt() {
        guard request != nil || link != nil else { return }
        request = nil
        timer?.cancel()
        timer = nil
        close()
        say("off")
    }

    private func retry(after seconds: TimeInterval) {
        tries = 0; failures = 0; probes = 0
        nextScan = clock + seconds
    }

    private func startTimer(quick: Bool) {
        timer?.cancel()
        self.quick = quick
        let source = DispatchSource.makeTimerSource(queue: queue)
        source.schedule(deadline: .now(), repeating: quick ? 0.083 : 0.25, leeway: .milliseconds(20))
        source.setEventHandler { [weak self] in self?.tick() }
        timer = source
        source.resume()
    }

    private func tick() {
        guard let request else { return }
        let now = clock
        if let link { watch(link, request, now); return }
        guard now >= nextScan, failures < 5, probes < 6 else { return }
        // Once a second for 15 tries; then only a slow look, for players that never report "play".
        tries += 1
        nextScan = now + (tries < 15 ? 1 : 5)
        guard request.source != "web" || Self.responsible != nil else { failures = 5; say("unavailable", "process-owner"); return }
        let sounding = Self.helpers(for: request.source).filter { $0.running }.map { $0.id }
        if !sounding.isEmpty { attach(Set(sounding), request, now) }
    }

    private func watch(_ link: Link, _ request: WallStageRequest, _ now: TimeInterval) {
        let seen = link.dsp.read()
        if seen.callbacks != link.callbacks { link.callbacks = seen.callbacks; link.movedAt = now }
        if seen.inputs != link.inputs { link.inputs = seen.inputs; link.fedAt = now }
        if now - link.movedAt > 2 { fail("no-callbacks"); return }
        if now - link.fedAt > 2 { fail("no-input"); return }
        if seen.peak > 1e-5 {
            link.heardAt = now
            if !link.live {
                allowed = true
                probes = 0
                if !request.listenOnly {
                    proven = true
                    reopen()
                    return
                }
            }
        }
        if link.live {
            if !link.announced && link.inputs > 0 { link.announced = true; failures = 0; say("live") }
            if request.meters { onLevels(levels(seen.levels, request)) }
            // A playing page that gives nothing for ten seconds: stop muting it and listen again.
            if !request.playing { link.heardAt = now }
            else if now - link.heardAt > 10 { proven = false; say("waiting"); reopen(); return }
        } else if request.playing {
            if !allowed && now - link.openedAt > 6 && !link.doubted { link.doubted = true; say("permission", "silent-tap") }
            if !allowed && now - link.openedAt > 10 { probes += 1; close(); nextScan = now; return }
        }
        guard now >= nextCheck else { return }
        nextCheck = now + 1
        let present = Self.helpers(for: request.source), sounding = Set(present.filter { $0.running }.map { $0.id })
        if !link.processes.isSubset(of: present.map { $0.id }) || !sounding.isSubset(of: link.processes) { reopen(); return }
        link.idle = sounding.isEmpty ? link.idle + 1 : 0
        if link.idle > 45 { reopen(); return }                   // long paused: let the output device sleep
        if let rate = Self.read(link.device, kAudioDevicePropertyNominalSampleRate, 0.0), abs(rate - link.rate) > 1 { reopen() }
    }

    private func levels(_ raw: [Float], _ request: WallStageRequest) -> [Float] {
        if request.mode == "speakers" { return [raw[0], raw[1], 0, 0, 0, 0, 0] }
        // The hall has no side or rear pair: those two places carry its west and east gallery.
        return request.hall ? [raw[0], raw[1], 0, raw[3], raw[7], raw[8], 0] : Array(raw.prefix(7))
    }

    private func reopen() {
        close()
        tries = 0
        nextScan = clock
        tick()
        if link == nil && lastState == "live" { say("waiting") }
    }

    private func fail(_ detail: String) {
        close()
        failures += 1
        nextScan = clock + Double(failures * 2)
        say("unavailable", detail)
    }

    private func attach(_ processes: Set<AudioObjectID>, _ request: WallStageRequest, _ now: TimeInterval) {
        let live = proven && !request.listenOnly
        let description = CATapDescription(stereoMixdownOfProcesses: Array(processes))
        description.uuid = UUID()
        description.name = "House wall sound"
        description.isPrivate = true
        description.muteBehavior = live ? .mutedWhenTapped : .unmuted
        var tap = AudioObjectID(kAudioObjectUnknown)
        let tapped = AudioHardwareCreateProcessTap(description, &tap)
        guard tapped == noErr, tap != AudioObjectID(kAudioObjectUnknown) else { fail("tap \(tapped)"); return }

        let system = AudioObjectID(kAudioObjectSystemObject)
        guard let format = Self.read(tap, kAudioTapPropertyFormat, AudioStreamBasicDescription()),
              format.mFormatID == kAudioFormatLinearPCM, format.mFormatFlags & kAudioFormatFlagIsFloat != 0,
              format.mBitsPerChannel == 32, format.mFormatFlags & kAudioFormatFlagIsNonInterleaved == 0,
              let speaker = Self.read(system, kAudioHardwarePropertyDefaultOutputDevice, AudioObjectID(kAudioObjectUnknown)),
              let speakerUID = Self.text(speaker, kAudioDevicePropertyDeviceUID) else {
            AudioHardwareDestroyProcessTap(tap)
            fail("format")
            return
        }
        let plan: [String: Any] = [
            kAudioAggregateDeviceNameKey: "House wall sound",
            kAudioAggregateDeviceUIDKey: "house.wall-audio." + UUID().uuidString,
            kAudioAggregateDeviceMainSubDeviceKey: speakerUID,
            kAudioAggregateDeviceIsPrivateKey: true,
            kAudioAggregateDeviceIsStackedKey: false,
            kAudioAggregateDeviceSubDeviceListKey: [[kAudioSubDeviceUIDKey: speakerUID]],
            kAudioAggregateDeviceTapListKey: [[kAudioSubTapUIDKey: description.uuid.uuidString,
                                               kAudioSubTapDriftCompensationKey: true] as [String: Any]],
        ]
        var device = AudioObjectID(kAudioObjectUnknown)
        let made = AudioHardwareCreateAggregateDevice(plan as CFDictionary, &device)
        guard made == noErr, device != AudioObjectID(kAudioObjectUnknown) else {
            AudioHardwareDestroyProcessTap(tap)
            fail("device \(made)")
            return
        }
        let known = Self.read(device, kAudioDevicePropertyNominalSampleRate, 0.0) ?? 0
        let rate = known > 0 ? known : format.mSampleRate
        let dsp = WallStageDSP(rate: max(8000, min(192_000, rate)), live: live, request: request)
        let link = Link(tap: tap, device: device, dsp: dsp, live: live, processes: processes, rate: rate, at: now)
        self.link = link                                         // from here on close() takes everything down
        if broadcasting { dsp.setBroadcast(true) }
        nextCheck = now + 1
        guard rate >= 8000, rate <= 192_000 else { fail("rate"); return }

        let status = AudioDeviceCreateIOProcIDWithBlock(&link.proc, device, nil) { _, input, _, output, _ in
            dsp.render(input, output)
        }
        guard status == noErr, let proc = link.proc else { fail("ioproc \(status)"); return }
        guard silenceMicrophones(device, proc) else { fail("inputs"); return }
        let started = AudioDeviceStart(device, proc)
        guard started == noErr else { fail("start \(started)"); return }
    }

    /// Stops first, so the page's own sound is back before anything is freed.
    private func close() {
        guard let link else { return }
        self.link = nil
        if let proc = link.proc {
            AudioDeviceStop(link.device, proc)
            AudioDeviceDestroyIOProcID(link.device, proc)
        }
        AudioHardwareDestroyAggregateDevice(link.device)
        AudioHardwareDestroyProcessTap(link.tap)
        let dsp = link.dsp
        queue.asyncAfter(deadline: .now() + 0.5) { withExtendedLifetime(dsp) {} }      // outlives a last late callback
    }

    /// A headset's microphone belongs to the same device as its speakers. Only the tap (the last input
    /// stream) is wanted: every other input is switched off, so no microphone is ever opened.
    private func silenceMicrophones(_ device: AudioObjectID, _ proc: AudioDeviceIOProcID) -> Bool {
        var address = Self.address(kAudioDevicePropertyStreams, kAudioObjectPropertyScopeInput)
        var size: UInt32 = 0
        guard AudioObjectGetPropertyDataSize(device, &address, 0, nil, &size) == noErr else { return false }
        let streams = Int(size) / MemoryLayout<AudioObjectID>.size
        if streams <= 1 { return true }
        // struct AudioHardwareIOProcStreamUsage { void *mIOProc; UInt32 mNumberStreams; UInt32 mStreamIsOn[]; }
        let bytes = 12 + 4 * streams
        let usage = UnsafeMutableRawPointer.allocate(byteCount: bytes + 4, alignment: 8)
        defer { usage.deallocate() }
        memset(usage, 0, bytes + 4)
        usage.storeBytes(of: unsafeBitCast(proc, to: UnsafeMutableRawPointer.self), as: UnsafeMutableRawPointer.self)
        usage.storeBytes(of: UInt32(streams), toByteOffset: 8, as: UInt32.self)
        usage.storeBytes(of: 1, toByteOffset: 12 + 4 * (streams - 1), as: UInt32.self)
        var wanted = Self.address(kAudioDevicePropertyIOProcStreamUsage, kAudioObjectPropertyScopeInput)
        return AudioObjectSetPropertyData(device, &wanted, 0, nil, UInt32(bytes), usage) == noErr
    }

    /// The audio system's processes of one source, and whether they are sounding: this app's own WebKit
    /// helpers for the wall page; for a music app its own processes and the helpers it is responsible for
    /// (NetEase plays through helper processes).
    static func helpers(for source: String) -> [(id: AudioObjectID, running: Bool)] {
        let web = source == "web"
        var app = "", pids: Set<pid_t> = []
        if web {
            guard responsible != nil else { return [] }
        } else {
            app = musicApps[source] ?? ""
            pids = Set(NSRunningApplication.runningApplications(withBundleIdentifier: app).map { $0.processIdentifier })
            guard !pids.isEmpty else { return [] }
        }
        let system = AudioObjectID(kAudioObjectSystemObject), mine = responsible?(getpid()) ?? getpid()
        var address = Self.address(kAudioHardwarePropertyProcessObjectList), size: UInt32 = 0
        guard AudioObjectGetPropertyDataSize(system, &address, 0, nil, &size) == noErr, size >= 4 else { return [] }
        var ids = [AudioObjectID](repeating: 0, count: Int(size) / MemoryLayout<AudioObjectID>.size)
        let status = ids.withUnsafeMutableBytes { raw -> OSStatus in
            guard let base = raw.baseAddress else { return -1 }
            return AudioObjectGetPropertyData(system, &address, 0, nil, &size, base)
        }
        guard status == noErr else { return [] }
        return ids.prefix(Int(size) / MemoryLayout<AudioObjectID>.size).compactMap { id -> (id: AudioObjectID, running: Bool)? in
            guard let pid = Self.read(id, kAudioProcessPropertyPID, pid_t(0)), pid > 0 else { return nil }
            let bundle = Self.text(id, kAudioProcessPropertyBundleID) ?? ""
            if web {
                guard bundle.hasPrefix("com.apple.WebKit"), responsible?(pid) == mine else { return nil }
            } else {
                guard bundle == app || bundle.hasPrefix(app + ".") || pids.contains(pid)
                        || responsible.map({ pids.contains($0(pid)) }) == true else { return nil }
            }
            return (id, (Self.read(id, kAudioProcessPropertyIsRunningOutput, UInt32(0)) ?? 0) != 0)
        }
    }

    /// Headphones plugged in, another output chosen: start again on the new device. Registered once.
    private func watchOutputDevice() {
        guard !watching else { return }
        var address = Self.address(kAudioHardwarePropertyDefaultOutputDevice)
        let status = AudioObjectAddPropertyListenerBlock(AudioObjectID(kAudioObjectSystemObject), &address, queue) { [weak self] _, _ in
            guard let self, self.request != nil else { return }
            self.close()
            self.retry(after: 0.3)
        }
        watching = status == noErr
    }

    private static func address(_ selector: AudioObjectPropertySelector,
                                _ scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal) -> AudioObjectPropertyAddress {
        AudioObjectPropertyAddress(mSelector: selector, mScope: scope, mElement: kAudioObjectPropertyElementMain)
    }

    /// One plain C value of an audio object.
    private static func read<T>(_ id: AudioObjectID, _ selector: AudioObjectPropertySelector, _ blank: T) -> T? {
        var at = address(selector), value = blank, size = UInt32(MemoryLayout<T>.size)
        let status = withUnsafeMutablePointer(to: &value) { AudioObjectGetPropertyData(id, &at, 0, nil, &size, $0) }
        return status == noErr ? value : nil
    }

    private static func text(_ id: AudioObjectID, _ selector: AudioObjectPropertySelector) -> String? {
        var at = address(selector), value: Unmanaged<CFString>?, size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
        let status = withUnsafeMutablePointer(to: &value) { AudioObjectGetPropertyData(id, &at, 0, nil, &size, $0) }
        guard status == noErr, let value else { return nil }
        return value.takeRetainedValue() as String
    }
}

/// One wall owner's page ("stereo", "cinema", "webroom" or "study") and everything known about it. Each
/// keeps its own WKWebView, so going to another room never costs a film or a song its place.
@MainActor
private final class WallSlot {
    static let owners: Set<String> = ["stereo", "cinema", "webroom", "study"]
    let owner: String
    var host: WallHostView?
    var web: WallWebView?
    var observations: [NSKeyValueObservation] = []
    var browserError: String?
    var commandURL: URL?
    var parked = false
    var keepAudio = true
    var fillVideo = false
    /// The player left this screen's room (or another screen took over): hidden, all media held.
    var suspended = false
    var parkToken = 0
    var baseSize = NSSize(width: 1120, height: 560)
    var shownQuad: [String: Double]?
    /// Last validated playback report from the wall page's main-frame <video>: { t, paused, rate }.
    var media: [String: Any]?
    var mediaAt = Date.distantPast
    var mediaSentAt = Date.distantPast
    /// The wall page belongs to the private study: it is never captured for Shared TV.
    var isPrivate = false
    var privateRequested = false
    var lastCoverUrl = ""
    var lastCoverDataUrl = ""
    var fetchingCoverUrl = ""
    var lastStereoMeta: [String: Any] = [:]
    init(owner: String) { self.owner = owner }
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
    /// Every wall owner's slot. `slot` is the one being worked on, `activeOwner` the one on the wall now:
    /// the two differ only inside withSlot(). The properties below all read and write `slot`.
    private var slots: [String: WallSlot] = [:]
    private var slot = WallSlot(owner: "webroom")
    private var activeOwner = "webroom"
    private var screenHost: WallHostView? { get { slot.host } set { slot.host = newValue } }
    private var screen: WallWebView? { get { slot.web } set { slot.web = newValue } }
    private let browserData = WKWebsiteDataStore.default()
    private var observations: [NSKeyValueObservation] { get { slot.observations } set { slot.observations = newValue } }
    private var keyMonitor: Any?
    private var keepAliveActivity: NSObjectProtocol?
    private var keepAliveTimer: Timer?
    private var browserError: String? { get { slot.browserError } set { slot.browserError = newValue } }
    private var commandURL: URL? { get { slot.commandURL } set { slot.commandURL = newValue } }
    private var parked: Bool { get { slot.parked } set { slot.parked = newValue } }
    private var keepAudioActive: Bool { get { slot.keepAudio } set { slot.keepAudio = newValue } }
    private var fillVideoActive: Bool { get { slot.fillVideo } set { slot.fillVideo = newValue } }
    private var supportsCutout = false
    private var parkToken: Int { get { slot.parkToken } set { slot.parkToken = newValue } }
    private var wallPerf = WallPerf()
    private var wallBaseSize: NSSize { get { slot.baseSize } set { slot.baseSize = newValue } }
    /// The parked quad now on screen, the one waiting for the next vsync, and the link that delivers it.
    private var shownWallQuad: [String: Double]? { get { slot.shownQuad } set { slot.shownQuad = newValue } }
    private var pendingWallQuad: [String: Double]?
    private var holdMonitor: Any?
    private var wallDisplayLink: AnyObject?
    private var screenMedia: [String: Any]? { get { slot.media } set { slot.media = newValue } }
    private var screenMediaAt: Date { get { slot.mediaAt } set { slot.mediaAt = newValue } }
    private var screenMediaSentAt: Date { get { slot.mediaSentAt } set { slot.mediaSentAt = newValue } }
    private static let mediaHandler = "houseMedia"
    private static let stereoMetaHandler = "houseStereoMeta"
    private var lastCoverUrl: String { get { slot.lastCoverUrl } set { slot.lastCoverUrl = newValue } }
    private var lastCoverDataUrl: String { get { slot.lastCoverDataUrl } set { slot.lastCoverDataUrl = newValue } }
    private var fetchingCoverUrl: String { get { slot.fetchingCoverUrl } set { slot.fetchingCoverUrl = newValue } }
    private var lastStereoMeta: [String: Any] { get { slot.lastStereoMeta } set { slot.lastStereoMeta = newValue } }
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
    private var screenPrivate: Bool { get { slot.isPrivate } set { slot.isPrivate = newValue } }
    private var privateRequested: Bool { get { slot.privateRequested } set { slot.privateRequested = newValue } }
    private var tvTimer: Timer?
    private var tvGeneration = 0
    private var tvSnapshotID = 0
    private var tvSnapshotInFlight = false
    private var tvSnapshotStartedAt = Date.distantPast
    private var tvEncodeBusy = false
    private var sckAudioCapturer: AnyObject?
    private var sckAudioActive = false
    private var sckAudioDeniedNotified = false
    /// What the house wants done with the wall page's sound (nil: nothing), and the NativeWallAudioStage doing it.
    private var stageRequest: WallStageRequest?
    private var wallStage: AnyObject?
    private var musicShareSource: String?        // non-nil while the hall music is broadcast to friends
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
    private let artworkCache = ArtworkCache()
    private let trackCache = NativeTrackCache()
    private let mediaRemote = MediaRemoteBridge()
    /// The play state last sent to the house for each music app: what the stage treats as "playing".
    private var nativeStates: [String: String] = [:]
    private var nowPlayingRefresh: DispatchWorkItem?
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
        watchMusicApps()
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
        let audioStage = ProcessInfo.processInfo.isOperatingSystemAtLeast(
            OperatingSystemVersion(majorVersion: 14, minorVersion: 2, patchVersion: 0))
        // With HOUSE_WALL_PERF each quad carries its send time.
        let outgoing = WallPerf.enabled ? "value && value.action === 'quad' ? { ...value, sentAt: Date.now() } : value" : "value"
        let bridge = """
        Object.defineProperty(window, 'houseDesktop', {
          value: Object.freeze({native: true, cutout: \(cutoutEnabled ? "true" : "false"),
            tvShare: true, pointerLock: true, stereo: true, audioStage: \(audioStage ? "true" : "false"), tvToken: '\(tvToken)', musicShare: \(audioStage ? "true" : "false"), postMessage(value) {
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
        let base = HouseWebView(frame: .zero, configuration: config)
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
        let window = HouseWindow(contentRect: frame, styleMask: [.titled, .closable, .miniaturizable, .resizable],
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
        // Holding Option or Command lends the cursor while mouse-look is on; immersion.js owns the rules and asks for
        // the lock back on release. The page hears these keys itself, and hearing them twice changes nothing. What it
        // cannot hear is a shortcut the menu bar takes (⌘C, ⌘W, ⌘Q): that hold must not end in a new lock.
        holdMonitor = NSEvent.addLocalMonitorForEvents(matching: [.flagsChanged, .keyDown]) { [weak self] event in
            guard let self, event.window === self.window else { return event }
            let flags = event.modifierFlags
            if event.type == .keyDown {
                if flags.contains(.command) { self.house?.evaluateJavaScript("window.houseImmersion?.holdChord?.();") }
                return event
            }
            let key: (code: String, down: Bool)
            switch event.keyCode {
            case 55: key = ("MetaLeft", flags.contains(.command))
            case 54: key = ("MetaRight", flags.contains(.command))
            case 58: key = ("AltLeft", flags.contains(.option))
            case 61: key = ("AltRight", flags.contains(.option))
            default: return event
            }
            self.house?.evaluateJavaScript("window.houseImmersion?.\(key.down ? "holdDown" : "holdUp")?.('\(key.code)');")
            return event
        }
        base.load(URLRequest(url: url))
        window.makeKeyAndOrderFront(nil)
        window.makeFirstResponder(base)
        NSApp.activate()
    }

    /// Keys belong to the house unless a web page is docked in front of it.
    private func focusHouse() {
        guard screen == nil || parked, let window, let house, window.firstResponder !== house else { return }
        window.makeFirstResponder(house)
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
        host.autoresizingMask = []             // a window resize must never rewrite a transformed frame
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
                DispatchQueue.main.async {
                    guard let self, let owner = self.slotFor(view) else { return }
                    self.withSlot(owner) { self.clearScreenMedia() }
                }
                sync(view)
            },
            web.observe(\.title, options: .new) { view, _ in sync(view) },
            web.observe(\.isLoading, options: .new) { view, _ in sync(view) },
            web.observe(\.canGoBack, options: .new) { view, _ in sync(view) },
            web.observe(\.canGoForward, options: .new) { view, _ in sync(view) },
        ]
        return web
    }

    // MARK: Wall slots

    private func slotFor(_ web: WKWebView) -> WallSlot? {
        slots.values.first { $0.web === web }
    }

    /// Runs `body` against another owner's slot, then returns to the one that was current.
    private func withSlot(_ other: WallSlot, _ body: () -> Void) {
        let previous = slot
        slot = other
        body()
        slot = previous
    }

    /// Holds or releases every sound and video of the current slot's page; WebKit resumes where it stopped.
    private func setSuspended(_ held: Bool) {
        guard slot.suspended != held else { return }
        slot.suspended = held
        if #available(macOS 12.0, *) { screen?.setAllMediaPlaybackSuspended(held, completionHandler: nil) }
    }

    /// The current slot leaves the wall but keeps its page: hidden, silent and out of the pointer's way.
    private func suspendScreen() {
        guard let screen, let host = screenHost else { return }
        parked = true
        parkToken &+= 1
        screen.passThrough = true
        host.passThrough = true
        shownWallQuad = nil
        setSuspended(true)
        setWall(host, hidden: true, opacity: 1)
    }

    /// Makes `owner` the screen on the wall. The previous owner is suspended, never destroyed: another
    /// screen is only ever opened from another room.
    private func activate(_ owner: String) {
        if owner != activeOwner {
            stopWallDisplayLink()
            if tvSharing { setTvTap(false) }
            suspendScreen()
            activeOwner = owner
        }
        let next = slots[owner] ?? WallSlot(owner: owner)
        slots[owner] = next
        guard next !== slot else { return }
        slot = next
        if tvSharing { setTvTap(true) }
    }

    private func closeAllScreens() {
        for other in Array(slots.values) where other.owner != activeOwner { withSlot(other) { closeScreen() } }
        closeScreen()
    }

    /// Destroys the current slot's page.
    private func closeScreen() {
        let onWall = slot.owner == activeOwner
        // The TV is the screen: no screen, no Shared TV (tell the house page so it ends the share).
        if tvSharing && onWall { stopTvShare(notifyHouse: true) }
        parked = false
        screenPrivate = false
        privateRequested = false
        fillVideoActive = false
        parkToken &+= 1
        clearScreenMedia()
        if onWall { stopWallDisplayLink() }
        slots[slot.owner] = nil
        let host = screenHost
        self.screenHost = nil
        guard let screen else { host?.removeFromSuperview(); return }
        self.screen = nil
        syncWallAudio()                                         // no screen: the tap and its device go now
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
        slot.suspended = false
        slot.media = nil
        if onWall { window?.makeFirstResponder(house) }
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
            shownWallQuad = nil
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
            shownWallQuad = nil
            setWallVisible(host, visible: false)
            return
        }
        shownWallQuad = quad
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

    /// This process moves a layer at once, but the house's cutout for the same camera reaches the glass
    /// one frame later (WebKit's GPU process swaps it). So while the camera moves, a quad is held for the
    /// next vsync; a still or barely moving one is placed at once. Turning away hides without delay.
    private func applyWallQuad(_ quad: [String: Double]?) {
        guard parked, let host = screenHost else { return }
        guard let quad else {
            stopWallDisplayLink()
            shownWallQuad = nil
            setWallVisible(host, visible: false)
            return
        }
        if #available(macOS 14.0, *), let shown = shownWallQuad, Self.wallQuadMoved(shown, quad), let window {
            pendingWallQuad = quad                              // one slot: the newest wins
            if let link = wallDisplayLink as? CADisplayLink {
                link.isPaused = false
            } else {
                let link = window.displayLink(target: self, selector: #selector(onWallDisplayLink(_:)))
                link.add(to: .main, forMode: .common)
                wallDisplayLink = link
            }
            return
        }
        pendingWallQuad = nil
        placeWallQuad(host, quad: quad)
    }

    private static func wallQuadMoved(_ a: [String: Double], _ b: [String: Double]) -> Bool {
        b.contains { abs($0.value - (a[$0.key] ?? .infinity)) > 0.5 }
    }

    @objc private func onWallDisplayLink(_ sender: AnyObject) {
        guard parked, let host = screenHost, let quad = pendingWallQuad else {
            // Nothing arrived since the last tick: sleep until the camera moves again.
            if #available(macOS 14.0, *) { (wallDisplayLink as? CADisplayLink)?.isPaused = true }
            return
        }
        pendingWallQuad = nil
        placeWallQuad(host, quad: quad)
    }

    /// The link retains its target: every way off the wall ends it.
    private func stopWallDisplayLink() {
        pendingWallQuad = nil
        if #available(macOS 14.0, *) { (wallDisplayLink as? CADisplayLink)?.invalidate() }
        wallDisplayLink = nil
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
          if (isNetease && !window.__houseNeteaseLrc) {
            const cache = new Map(), inflight = new Set();
            const parseLrc = raw => {
              const out = [];
              for (const line of String(raw || '').split(/\\r?\\n/)) {
                const tags = [...line.matchAll(/\\[(\\d{1,3}):(\\d{1,2})(?:\\.(\\d{1,3}))?\\]/g)];
                if (!tags.length) continue;
                const text = line.replace(/\\[\\d{1,3}:\\d{1,2}(?:\\.\\d{1,3})?\\]/g, '').trim();
                if (!text) continue;
                for (const m of tags) {
                  const ms = m[3] ? Number(m[3].padEnd(3, '0').slice(0, 3)) / 1000 : 0;
                  out.push({ t: Number(m[1]) * 60 + Number(m[2]) + ms, text });
                }
              }
              out.sort((a, b) => a.t - b.t);
              return out;
            };
            const parseSec = str => {
              const a = document.querySelector('audio');
              if (a && Number.isFinite(a.currentTime) && a.currentTime > 0) return a.currentTime;
              const m = /(\\d{1,3}):(\\d{1,2})/.exec(String(str || ''));
              return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
            };
            const songIdNow = () => {
              const link = document.querySelector('#g_player a[href*="song?id="], .m-playbar a[href*="song?id="]');
              const m1 = /song\\?id=(\\d{1,16})/.exec(link?.getAttribute('href') || '');
              if (m1) return m1[1];
              const m2 = /song\\?id=(\\d{1,16})/.exec(location.hash || location.search || '');
              return m2 ? m2[1] : '';
            };
            const ensure = id => {
              if (!id || cache.has(id) || inflight.has(id)) return;
              inflight.add(id);
              fetch('/api/song/lyric?id=' + id + '&lv=1&kv=1&tv=-1', { credentials: 'same-origin' })
                .then(r => r.ok ? r.json() : null)
                .then(data => {
                  const parsed = parseLrc(data?.lrc?.lyric || '');
                  cache.set(id, parsed);
                })
                .catch(() => {})
                .finally(() => { inflight.delete(id); });
            };
            const read = (id, timeStr) => {
              if (id) ensure(id);
              const lrc = id ? cache.get(id) : null;
              if (lrc && lrc.length) {
                const sec = parseSec(timeStr) + 0.15;
                let idx = 0;
                for (let i = 0; i < lrc.length; i++) { if (lrc[i].t <= sec) idx = i; else break; }
                return { texts: lrc.map(x => x.text), activeIdx: idx };
              }
              const rawLines = [...document.querySelectorAll('#g_playlist .listlyric p, .listlyric p')]
                .filter(p => (p.textContent || '').trim());
              if (rawLines.length) {
                return { texts: rawLines.map(p => (p.textContent || '').trim()), activeIdx: rawLines.findIndex(p => p.classList.contains('z-sel')) };
              }
              return { texts: [], activeIdx: -1 };
            };
            window.__houseNeteaseLrc = { songIdNow, read };
          }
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
                const songId = window.__houseNeteaseLrc?.songIdNow?.() || '';
                const songUrl = songId ? 'https://music.163.com/#/song?id=' + songId : '';
                const rawTitle = (nameNode?.textContent || '').trim();
                const rawArtist = (artNode?.textContent || '').trim();
                const timeStr = (timeNode?.textContent || '').trim();
                const lrc = window.__houseNeteaseLrc?.read?.(songId, timeStr) || { texts: [], activeIdx: -1 };
                let hiCover = (imgNode?.getAttribute('src') || '').trim().replace(/param=\\d+y\\d+/i, 'param=420y420');
                if (hiCover.startsWith('//')) hiCover = 'https:' + hiCover;
                else if (/^http:\\/\\//i.test(hiCover)) hiCover = hiCover.replace(/^http:\\/\\//i, 'https://');
                if (!rawTitle && !songUrl) return;
                const sig = [rawTitle, rawArtist, isPlaying ? 1 : 0, timeStr, songUrl, hiCover, lrc.texts.length, lrc.activeIdx].join('|');
                if (sig === lastSig) return;
                lastSig = sig;
                try {
                  window.webkit.messageHandlers.houseStereoMeta.postMessage({
                    title: rawTitle.slice(0, 120), artist: rawArtist.slice(0, 120),
                    playing: isPlaying, time: timeStr.slice(0, 40),
                    lyrics: lrc.texts.slice(0, 160), activeIdx: lrc.activeIdx, coverUrl: hiCover.slice(0, 512), songUrl,
                  });
                } catch (_) {}
              };
              pushLite();
              window.__houseNeteaseMetaTimer = setInterval(pushLite, 500);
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
                const songId = window.__houseNeteaseLrc?.songIdNow?.() || '';
                const songUrl = songId ? 'https://music.163.com/#/song?id=' + songId : '';
                const lrc = window.__houseNeteaseLrc?.read?.(songId, timeStr) || { texts: [], activeIdx: -1 };
                const texts = lrc.texts;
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
                    d.textContent = isPlaying ? '♪ 正在加载歌词 / 纯音乐 ♪' : '点顶部「选歌 / 网易云主页」选择曲目播放';
                    lyricsEl.appendChild(d);
                  }
                  lastActiveIdx = -1;
                }
                let curIdx = lastActiveIdx;
                if (texts.length) {
                  const activeIdx = lrc.activeIdx;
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
        setSuspended(false)
        syncWallAudio()
        parkToken &+= 1
        let token = parkToken
        let mine = slot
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
                    guard self != nil, mine.parked, mine.keepAudio, !mine.suspended, mine.parkToken == token,
                          let web = mine.web else { return }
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
        stopWallDisplayLink()
        shownWallQuad = nil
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
        if urgent { syncWallAudio() }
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
        focusHouse()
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
        focusHouse()                              // never leave the keys on a parked page or the bare window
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
        syncWallAudio()                                         // guests must get the page's own sound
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
        syncWallAudio()
        guard wasSharing else { return }
        server?.closeTvClient()
        if notifyHouse {
            house?.evaluateJavaScript("window.dispatchEvent(new Event('house:tv-native-stopped'));", completionHandler: nil)
        }
    }

    // MARK: The wall page's sound

    /// { mode, preset, device, depth, room, webTapEnabled, webTapActive, listenerYaw, listenerX, listenerZ, meters } from audio-stage.js.
    private func receiveAudioStage(_ data: [String: Any]) {
        var request = WallStageRequest()
        guard Self.boolean(data["webTapEnabled"]) == true, Self.boolean(data["webTapActive"]) == true,
              let mode = data["mode"] as? String, WallStageRequest.modes.contains(mode),      // 'bypass' is not one of them
              let preset = data["preset"] as? String, WallStageRequest.presets.contains(preset) else {
            stageRequest = nil
            syncWallAudio()
            return
        }
        request.mode = mode
        request.preset = preset
        if let device = data["device"] as? String, WallStageRequest.devices.contains(device) { request.device = device }
        if let depth = data["depth"] as? String, WallStageRequest.depths.contains(depth) { request.depth = depth }
        request.hall = (data["room"] as? String) == "hall"
        request.yaw = max(-7, min(7, Self.number(data["listenerYaw"]) ?? 0))
        request.x = max(-60, min(60, Self.number(data["listenerX"]) ?? 0))
        request.z = max(-60, min(60, Self.number(data["listenerZ"]) ?? 0))
        request.meters = Self.boolean(data["meters"]) ?? false
        if let source = data["tapSource"] as? String, WallStageRequest.sources.contains(source) { request.source = source }
        stageRequest = request
        syncWallAudio()
    }

    /// The one place that decides. A wall page: only for a screen that is up (or parked with its sound on),
    /// never for the private study. A music app: only while it runs. Neither while Shared TV captures.
    private func syncWallAudio() {
        guard #available(macOS 14.2, *) else { return }
        var wanted = stageRequest
        // Friends keep hearing the host's source when the host's own stage would not tap it: the host walked
        // out of the hall, uses the speakers, or plays without the stage.
        if let source = musicShareSource,
           wanted == nil || wanted?.source != source || (source == "web" && wanted?.hall != true) {
            var listen = WallStageRequest()
            listen.source = source
            listen.hall = true
            listen.listenOnly = true
            wanted = listen
        }
        guard var request = wanted else {
            (wallStage as? NativeWallAudioStage)?.stop()
            return
        }
        let web = request.source == "web"
        let shared = musicShareSource == request.source
        if shared && !web && tvSharing { request.listenOnly = true }     // Shared TV: never mute under its capture
        let onWall = (request.listenOnly ? slots["stereo"] : nil) ?? slots[activeOwner] ?? slot
        let sounding = web ? onWall.web != nil && !tvSharing && !onWall.isPrivate && !onWall.suspended
                                && !(onWall.parked && !onWall.keepAudio)
                           : (!tvSharing || shared) && musicAppPid(request.source) != nil
        guard sounding else {
            (wallStage as? NativeWallAudioStage)?.stop()
            return
        }
        request.playing = web ? (onWall.media?["paused"] as? Bool) == false || (onWall.lastStereoMeta["playing"] as? Bool) == true
                              : nativeStates[request.source] == "playing"
        let stage: NativeWallAudioStage
        if let have = wallStage as? NativeWallAudioStage {
            stage = have
        } else {
            stage = NativeWallAudioStage(onState: { [weak self] state, detail in
                DispatchQueue.main.async { [weak self] in
                    self?.tellAudioStage(["type": "audioStageTap", "state": state, "detail": detail])
                }
            }, onLevels: { [weak self] levels in
                DispatchQueue.main.async { [weak self] in
                    self?.tellAudioStage(["type": "audioStageLevels", "levels": levels.map { Double($0) }])
                }
            }, onPcm: { [server] pcm, sampleRate in
                server?.sendMusicAudio(pcm, sampleRate: sampleRate)
            })
            wallStage = stage
        }
        stage.setBroadcast(shared)
        stage.run(request)
    }

    /// Shared jukebox. `wanted` is the house's hint of what is playing: the wall page or a music app.
    private func startMusicShare(_ wanted: String?) {
        guard #available(macOS 14.2, *) else { return }
        musicShareSource = wanted.flatMap { WallStageRequest.sources.contains($0) ? $0 : nil }
            ?? stageRequest?.source
            ?? ["music", "netease"].first(where: { nativeStates[$0] == "playing" && musicAppPid($0) != nil })
            ?? "web"
        syncWallAudio()
    }

    private func stopMusicShare() {
        guard musicShareSource != nil else { return }
        musicShareSource = nil
        if #available(macOS 14.2, *) { (wallStage as? NativeWallAudioStage)?.setBroadcast(false) }
        server?.closeMusicClient()
        syncWallAudio()
    }

    /// Prevents macOS App Nap and WKWebView background throttling while online so a host
    /// who Alt-Tabs or switches apps during a mini-game never drops the multiplayer room.
    private func setKeepAlive(_ active: Bool) {
        if active {
            if keepAliveActivity == nil {
                keepAliveActivity = ProcessInfo.processInfo.beginActivity(
                    options: [.userInitiatedAllowingIdleSystemSleep, .latencyCritical],
                    reason: "MyLittleHouse active multiplayer session"
                )
            }
            if keepAliveTimer == nil {
                let timer = Timer(timeInterval: 5.0, repeats: true) { [weak self] _ in
                    Task { @MainActor [weak self] in
                        _ = try? await self?.house?.evaluateJavaScript("window.houseNet?.keepAliveTick?.()")
                    }
                }
                RunLoop.main.add(timer, forMode: .common)
                keepAliveTimer = timer
            }
        } else {
            keepAliveTimer?.invalidate()
            keepAliveTimer = nil
            if let activity = keepAliveActivity {
                ProcessInfo.processInfo.endActivity(activity)
                keepAliveActivity = nil
            }
        }
    }

    private func tellAudioStage(_ payload: [String: Any]) {
        house?.callAsyncJavaScript("window.houseAudioStage?.onNativeTap?.(payload);",
                                   arguments: ["payload": payload], in: nil, in: .page, completionHandler: nil)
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
        let app = payload["app"] as? String ?? "", state = payload["state"] as? String
        DispatchQueue.main.async { [weak self] in
            if let state, let self, self.nativeStates[app] != state {
                self.nativeStates[app] = state
                self.syncWallAudio()
            }
            self?.house?.evaluateJavaScript("window.houseStereo?.onNativeStatus?.(\(json));", completionHandler: nil)
        }
    }

    /// Asks Apple Music for the sleeve of the track it is playing and sends it on by itself, so a slow
    /// answer never holds up the play controls. The song's name travels as an argument, never as script text.
    private nonisolated func fetchArtwork(title: String, artist: String, key: String, cache: ArtworkCache) {
        let script = """
        on run argv
          set outPath to item 1 of argv
          tell application "Music"
            if name of current track is not (item 2 of argv) then return "changed"
            if (count of artworks of current track) is 0 then return "none"
            set pic to raw data of artwork 1 of current track
          end tell
          set f to open for access (POSIX file outPath) with write permission
          try
            set eof f to 0
            write pic to f
            close access f
          on error
            close access f
            return "none"
          end try
          return "ok"
        end run
        """
        DispatchQueue.global(qos: .utility).async { [weak self] in
            let file = FileManager.default.temporaryDirectory.appendingPathComponent("house-cover-\(UUID().uuidString)")
            defer { try? FileManager.default.removeItem(at: file) }
            guard let self else { return }
            let (rc, out, _) = self.runProcess("/usr/bin/osascript", ["-e", script, file.path, title], timeout: 8.0)
            let cover = rc == 0 && out == "ok" ? coverDataUrl(from: file) : ""
            guard cache.store(cover, for: key) else { return }
            self.sendStereoStatus(["app": "music", "coverOnly": true, "title": title, "artist": artist, "coverDataUrl": cover])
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

    // MARK: Apple Music and NetEase, live

    /// Registered once, at launch. Music announces every change itself; the rest comes from the workspace
    /// and, where macOS still allows it, from Now Playing.
    private func watchMusicApps() {
        // AppKit holds distributed notifications back while this app is in the background, which is exactly
        // when the listener is changing songs over in Music.
        DistributedNotificationCenter.default().addObserver(self, selector: #selector(musicPlayerChanged(_:)),
            name: NSNotification.Name("com.apple.Music.playerInfo"), object: nil, suspensionBehavior: .deliverImmediately)
        let workspace = NSWorkspace.shared.notificationCenter
        workspace.addObserver(self, selector: #selector(applicationLaunched(_:)), name: NSWorkspace.didLaunchApplicationNotification, object: nil)
        workspace.addObserver(self, selector: #selector(applicationQuit(_:)), name: NSWorkspace.didTerminateApplicationNotification, object: nil)
        mediaRemote.subscribe()
        for name in MediaRemoteBridge.changes {
            NotificationCenter.default.addObserver(self, selector: #selector(nowPlayingChanged(_:)), name: NSNotification.Name(name), object: nil)
        }
    }

    @objc private func musicPlayerChanged(_ notification: Notification) {
        guard let info = notification.userInfo, musicAppPid("music") != nil else { return }
        let state = (info["Player State"] as? String ?? "").lowercased()
        guard ["playing", "paused", "stopped"].contains(state) else { return }
        var track = NativeTrack()
        track.state = state
        track.title = String((info["Name"] as? String ?? "").prefix(120))
        track.artist = String((info["Artist"] as? String ?? "").prefix(120))
        track.dur = max(0, Self.number(info["Total Time"]) ?? 0) / 1000
        // The notification carries no position: the same song goes on from where it was, a new one from the top.
        if let old = trackCache["music"], old.title == track.title, old.artist == track.artist {
            track.pos = old.position
            track.cover = old.cover
        }
        trackCache["music"] = track
        var payload = Self.payload("music", track, inferred: false)
        if !track.title.isEmpty {
            let key = track.title + "\t" + track.artist
            let (cover, fetch) = artworkCache.cover(for: key)
            if !cover.isEmpty { payload["coverDataUrl"] = cover }
            if fetch { fetchArtwork(title: track.title, artist: track.artist, key: key, cache: artworkCache) }
        }
        sendStereoStatus(payload)
    }

    private func musicApp(of notification: Notification) -> String? {
        let running = notification.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication
        return musicApps.first { $0.value == running?.bundleIdentifier }?.key
    }

    @objc private func applicationLaunched(_ notification: Notification) {
        guard let app = musicApp(of: notification) else { return }
        sendStereoStatus(["app": app, "running": true, "state": "stopped", "title": "", "artist": ""])
    }

    @objc private func applicationQuit(_ notification: Notification) {
        guard let app = musicApp(of: notification) else { return }
        trackCache[app] = nil
        sendStereoStatus(["app": app, "running": false, "state": "stopped", "title": "", "artist": ""])
        syncWallAudio()
    }

    /// Several notifications arrive for one change: read once, shortly after the last.
    @objc private func nowPlayingChanged(_ notification: Notification) {
        nowPlayingRefresh?.cancel()
        let work = DispatchWorkItem { [weak self] in
            for app in ["music", "netease"] where musicAppPid(app) != nil { self?.handleStereo(["app": app, "cmd": "status"]) }
        }
        nowPlayingRefresh = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3, execute: work)
    }

    private nonisolated static func payload(_ app: String, _ track: NativeTrack, inferred: Bool) -> [String: Any] {
        var payload: [String: Any] = ["app": app, "running": true, "state": track.state, "title": track.title,
                                      "artist": track.artist, "pos": track.position, "dur": track.dur, "inferred": inferred]
        if !track.cover.isEmpty { payload["coverDataUrl"] = track.cover }
        return payload
    }

    /// Without Apple Events: what Now Playing, the app's own announcements, Accessibility, a window title and
    /// the audio system can still tell. `inferred` marks a play state that is a good guess, not a statement.
    /// Waits on other processes: never on the main thread.
    private nonisolated func observedTrack(_ app: String, pid: pid_t) -> (track: NativeTrack, inferred: Bool) {
        if let now = mediaRemote.nowPlaying(), now.app == app {
            var track = now.track
            if track.cover.isEmpty, let old = trackCache[app], old.title == track.title { track.cover = old.cover }
            trackCache[app] = track
            if !track.state.isEmpty { return (track, false) }
        }
        var sounding: Bool?
        if #available(macOS 14.2, *) { sounding = NativeWallAudioStage.helpers(for: app).contains { $0.running } }
        var track = NativeTrack()
        if app == "music" {
            if let told = trackCache[app] { return (told, false) }
        } else {
            let seen = neteaseAccessibility(pid: pid)
            track.title = seen.title
            track.artist = seen.artist
            if track.title.isEmpty, let window = neteaseWindowTrack(pid: pid) {
                track.title = window.title
                track.artist = window.artist
            }
            if sounding == true || seen.playing == true { track.state = "playing" }
            else if sounding == false || seen.playing == false { track.state = "paused" }
            return (track, !(seen.playing == true))
        }
        if let sounding { track.state = sounding ? "playing" : "paused" }
        return (track, true)
    }

    /// "Pause" must never start NetEase, and the media key goes to whoever played last. So: only when NetEase is
    /// seen playing; its own menu first; the key only while Apple Music is certainly not playing.
    private nonisolated func pauseNetease(pid: pid_t, musicPid: pid_t?) -> String {
        let menu = neteaseAccessibility(pid: pid).playing
        if menu == false { return "" }
        var sounding = false
        if #available(macOS 14.2, *) { sounding = NativeWallAudioStage.helpers(for: "netease").contains { $0.running } }
        guard menu == true || sounding else { return "" }
        if neteasePressPause(pid: pid) { return "" }
        if musicPid != nil {
            let (rc, state, _) = runProcess("/usr/bin/osascript", ["-e", "tell application \"Music\" to player state as string"])
            var musicPlaying = rc == 0 && state.trimmingCharacters(in: .whitespacesAndNewlines) == "playing"
            if rc != 0, #available(macOS 14.2, *) { musicPlaying = NativeWallAudioStage.helpers(for: "music").contains { $0.running } }
            if musicPlaying { return "Apple Music 正在播放，未发送媒体键；请在网易云音乐里暂停" }
        }
        return postMediaKey(16) ? "" : "提示：开启「系统设置 → 辅助功能」授权后可一键暂停网易云，或使用键盘 F8 媒体键"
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

        let pid = musicAppPid(app)
        let musicPid = app == "netease" && cmd == "pause" ? musicAppPid("music") : nil
        let artwork = artworkCache

        stereoQueue.async { [weak self] in
            guard let self else { return }

            if cmd == "launch" {
                let bundle = musicApps[app] ?? ""
                let (rc, _, _) = self.runProcess("/usr/bin/open", ["-b", bundle])
                if rc != 0 { _ = self.runProcess("/usr/bin/open", ["-a", app == "music" ? "Music" : "NeteaseMusic"]) }
                // Already open: say nothing about the song, so a playing one is not reported as stopped.
                if pid == nil {
                    self.sendStereoStatus(["app": app, "running": true, "state": "stopped",
                        "hint": app == "music" ? "已启动 Apple Music，点播放即可同步" : "已启动网易云音乐，可直接在网易云或音响面板控制播放"])
                }
                return
            }

            if app == "music" {
                guard let pid else {
                    self.sendStereoStatus(["app": "music", "running": false, "state": "stopped", "title": "", "artist": "", "volume": 60])
                    return
                }
                let automation = "请在「系统设置 → 隐私与安全性 → 自动化」中允许我的小屋控制「音乐」"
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
                var hint = ""
                if let s = actionScript {
                    let (rc, _, err) = self.runProcess("/usr/bin/osascript", ["-e", s])
                    if rc != 0 && err.contains("-1743") {
                        // Refused: the keyboard's media keys can still carry the transport.
                        let key: Int32? = cmd == "next" ? 17 : cmd == "prev" ? 18 : cmd == "volume" ? nil : 16
                        let sent = key.map { self.postMediaKey($0) } ?? false
                        hint = sent ? "已改用媒体键控制 · " + automation : automation
                    }
                }
                let query = """
                tell application "Music"
                  set st to player state as string
                  set v to sound volume
                  if st is "playing" or st is "paused" then
                    set t to name of current track
                    set a to artist of current track
                    set playedSecs to 0
                    set totalSecs to 0
                    try
                      set playedSecs to (player position) as integer
                    end try
                    try
                      set totalSecs to (duration of current track) as integer
                    end try
                    return st & tab & v & tab & playedSecs & tab & totalSecs & tab & t & tab & a
                  else
                    return st & tab & v & tab & 0 & tab & 0 & tab & "" & tab & ""
                  end if
                end tell
                """
                let (rc, out, err) = self.runProcess("/usr/bin/osascript", ["-e", query])
                if rc != 0 {
                    // The song already known stays on the screen.
                    let denied = err.contains("-1743")
                    let seen = self.observedTrack("music", pid: pid)
                    var payload = Self.payload("music", seen.track, inferred: seen.inferred)
                    payload["permissionDenied"] = denied
                    if !hint.isEmpty { payload["hint"] = hint }
                    else if denied { payload["hint"] = automation }
                    else if seen.track.title.isEmpty { payload["hint"] = "暂时读不到 Apple Music 的曲目 · " + automation }
                    self.sendStereoStatus(payload)
                    return
                }
                let cols = out.components(separatedBy: "\t")
                var track = NativeTrack()
                track.state = cols.indices.contains(0) ? cols[0] : "stopped"
                let vol = cols.indices.contains(1) ? (Int(cols[1]) ?? 60) : 60
                track.pos = cols.indices.contains(2) ? Double(Int(cols[2]) ?? 0) : 0
                track.dur = cols.indices.contains(3) ? Double(Int(cols[3]) ?? 0) : 0
                track.title = cols.indices.contains(4) ? cols[4] : ""
                track.artist = cols.indices.contains(5) ? cols[5] : ""
                var fetchKey = ""
                if !track.title.isEmpty {
                    let key = track.title + "\t" + track.artist
                    let (cover, fetch) = artwork.cover(for: key)
                    track.cover = cover
                    if fetch { fetchKey = key }
                }
                self.trackCache["music"] = track
                var payload = Self.payload("music", track, inferred: false)
                payload["volume"] = vol
                self.sendStereoStatus(payload)
                if !fetchKey.isEmpty { self.fetchArtwork(title: track.title, artist: track.artist, key: fetchKey, cache: artwork) }
                return
            }

            // NetEase Cloud Music (com.netease.163music)
            var hint = ""
            if cmd == "volume", let v = volVal {
                _ = self.runProcess("/usr/bin/osascript", ["-e", "set volume output volume \(v)"])
            } else if cmd == "pause" {
                if let pid { hint = self.pauseNetease(pid: pid, musicPid: musicPid) }
            } else if cmd == "playpause" || cmd == "play" {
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
            var payload: [String: Any] = ["app": "netease", "running": false, "state": "stopped", "title": "", "artist": ""]
            if let pid {
                let seen = self.observedTrack("netease", pid: pid)
                payload = Self.payload("netease", seen.track, inferred: seen.inferred)
                if hint.isEmpty && seen.track.title.isEmpty {
                    hint = "未读到网易云歌名（macOS 15.4 起限制第三方读取播放信息）· 播放状态与声场不受影响；可在「系统设置 → 隐私与安全性」为我的小屋开启「辅助功能」或「屏幕录制」后重开再试"
                }
            }
            payload["volume"] = sysVol
            payload["hint"] = hint
            self.sendStereoStatus(payload)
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
        let wasPlaying = (lastStereoMeta["playing"] as? Bool) == true
        lastStereoMeta = payload
        if playing != wasPlaying { syncWallAudio() }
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
        if action == "startMusicShare" { startMusicShare(data["source"] as? String); return }
        if action == "stopMusicShare" { stopMusicShare(); return }
        if action == "keepAlive" { setKeepAlive(Self.boolean(data["active"]) ?? false); return }
        if action == "stopTvShare" { stopTvShare(notifyHouse: false); return }
        if action == "tvQuality" { tvTargetWidth = Self.tvWidth(data["width"]); return }
        if action == "wallPerf" { if WallPerf.enabled { wallPerf.report(parked: parked, frameP95: Self.number(data["p95"]) ?? 0) }; return }
        if action == "lockPointer" { lockPointer(id: Int(Self.number(data["id"]) ?? 0), game: Self.boolean(data["game"]) ?? false); return }
        if action == "unlockPointer" { unlockPointer(notifyHouse: false); return }
        if action == "stereo" { handleStereo(data); return }
        if action == "audioStage" { receiveAudioStage(data); return }
        if action == "reading" { handleReading(data); return }
        // A docked screen needs the real cursor.
        if action == "open" { unlockPointer(notifyHouse: true) }
        // Each owner has its own page. No owner named: the network room's, as before there were four.
        let named = data["owner"] as? String ?? ""
        let owner = WallSlot.owners.contains(named) ? named : "webroom"
        if action == "close" {
            if let other = slots[owner] { withSlot(other) { closeScreen() } }
            if owner == activeOwner { slot = slots[owner] ?? WallSlot(owner: owner) }
            return
        }
        // "The player left this room": hold the page where it is, without taking the wall from anyone.
        if action == "park" && Self.boolean(data["suspend"]) == true {
            if let other = slots[owner] { withSlot(other) { suspendScreen() } }
            syncWallAudio()
            return
        }
        // Only opening, or coming back to a page that exists, puts an owner on the wall.
        if action == "open" || ((action == "park" || action == "navigate") && slots[owner]?.web != nil) {
            activate(owner)
        }
        if owner != activeOwner {
            if action == "fill", let other = slots[owner], let web = other.web {
                withSlot(other) { applyWallFill(web, active: (data["fillVideo"] as? Bool) ?? false) }
            }
            return
        }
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
            if screen != nil, parked, !slot.suspended {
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
        if action == "open" { setSuspended(false) }
        defer { if action == "open" || action == "navigate" { syncWallAudio() } }
        if action == "open" && parked {
            parked = false
            parkToken &+= 1
            stopWallDisplayLink()
            shownWallQuad = nil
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
            "error": browserError ?? "", "owner": slot.owner
        ]
        if let screenMedia { state["media"] = screenMedia }
        // Pass JSON as an argument so web-provided strings never become JS source.
        // A page's address and title go only to the screen that owns it.
        house.callAsyncJavaScript("({ webroom: window.houseWebRoom, cinema: window.houseCinema, stereo: window.houseStereo, study: window.houseStudy })[state.owner]?.nativeState?.(state);", arguments: ["state": state],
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
            if let owner = slotFor(webView) { withSlot(owner) { load(url, in: webView) } }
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
        if webView === house { setKeepAlive(false); stopMusicShare(); unlockPointer(notifyHouse: false) }
        if let owner = slotFor(webView) { withSlot(owner) { browserError = nil; clearScreenMedia(); sendState(webView) } }
    }
    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        if webView === house { unlockPointer(notifyHouse: false) }
        if let owner = slotFor(webView) {
            withSlot(owner) { screenPrivate = privateRequested; commandURL = nil; sendState(webView) }
            syncWallAudio()
        }
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        // A fallback only: the page's own splashPainted should lift the cover first.
        if webView === house {
            BootLog.note("didFinish")
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in self?.liftSplash() }
        }
        sendState(webView)
        if let owner = slotFor(webView), let web = owner.web {
            withSlot(owner) {
                if fillVideoActive { applyWallFill(web, active: true) }
                else if let h = web.url?.host?.lowercased(), h == "music.163.com" || h.hasSuffix(".music.163.com") {
                    applyWallFill(web, active: false)
                }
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
        focusHouse()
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
        if webView === house { setKeepAlive(false); stopMusicShare(); unlockPointer(notifyHouse: false); closeAllScreens(); house?.reload() }
        if let owner = slotFor(webView) {
            owner.browserError = "页面进程已结束 · 请重新加载"
            withSlot(owner) { sendState(webView) }
        }
    }
    private func showError(_ error: Error, in webView: WKWebView) {
        let ns = error as NSError
        guard ns.code != NSURLErrorCancelled else { return }
        if webView === house {
            FileHandle.standardError.write(Data("HouseDesktop navigation error: \(error.localizedDescription)\n".utf8))
            return
        }
        guard let owner = slotFor(webView) else { return }
        owner.browserError = error.localizedDescription
        withSlot(owner) { sendState(webView) }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    func applicationWillTerminate(_ notification: Notification) {
        setKeepAlive(false)
        unlockPointer(notifyHouse: false)
        if let keyMonitor { NSEvent.removeMonitor(keyMonitor) }
        house?.configuration.userContentController.removeScriptMessageHandler(forName: "houseBrowser")
        closeAllScreens()
        stopWallDisplayLink()
        musicShareSource = nil
        if #available(macOS 14.2, *) { (wallStage as? NativeWallAudioStage)?.shutdown() }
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
