/* Shared TV bridge (Mac app host only): turns the native wall screen into one MediaStream.
   The Mac app snapshots its own wall WKWebView (JPEG) and taps the page's <video> audio (PCM),
   and pushes both over a token-protected loopback WebSocket. This file paints the frames on a
   canvas and plays the PCM into a MediaStream destination for WebRTC. It is NEVER routed to the
   host's speakers, so the host hears no echo.
   Classic script, bare-VM safe: nothing touches the DOM, WebSocket or AudioContext until start(). */
(() => {
  'use strict';
  const root = typeof window !== 'undefined' ? window : globalThis;

  // 1280x720 HD is the default (matches houseRtc's default 'hd' preset); options.hd === false asks for
  // the lighter 'smooth' 960x540. The Mac app snapshots at the matching width.
  const MAX_W = 960, MAX_H = 540, FPS = 24;
  const HD_W = 1280, HD_H = 720;
  // Detached canvases may be throttled by WebKit: keep the capture canvas in the DOM, invisible.
  const OFFSCREEN_CSS = 'position:fixed;left:-9999px;top:-9999px;width:2px;height:2px;opacity:0.01;pointer-events:none;';
  const MAX_MESSAGE_BYTES = 4 * 1024 * 1024;
  const JITTER_MAX_S = 0.30;          // the audio ring never holds more than this
  const OPEN_TIMEOUT_MS = 4000;
  const BACKDROP = '#0b0910';

  let session = null;                 // the one active Shared TV session
  let music = null;                   // the one active hall music broadcast (its own socket and context)
  let gestureArmed = false;
  const stats = { rx: 0, pulled: 0 };
  if (typeof root === 'object' && root) {
    root.__tvAudioStats = () => ({ rx: stats.rx, pulled: stats.pulled, state: session?.ac?.state || 'none', ring: session?.ring?.size || 0 });
  }

  const desktop = () => root.houseDesktop;

  function supported() {
    const d = desktop();
    return !!(d && d.native && d.tvShare && typeof d.tvToken === 'string' && d.tvToken
      && typeof d.postMessage === 'function');
  }

  const active = () => !!session;

  function post(action, extra) {
    const d = desktop();
    if (!d || typeof d.postMessage !== 'function') return;
    try { d.postMessage(Object.assign({ action }, extra || {})); } catch { /* the native side is gone */ }
  }

  // Fit inside the session's box (960x540, or 1280x720 for HD), keep the aspect ratio,
  // even numbers (video encoders need them).
  // High-quality resampling keeps text and thumbnails crisp when the snapshot is scaled into the canvas.
  function smoothing(g) {
    if (!g) return;
    try { g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high'; } catch { /* older engines */ }
  }

  function fit(width, height, maxW = MAX_W, maxH = MAX_H) {
    let w = Number(width) || 0, h = Number(height) || 0;
    if (!(w > 0 && h > 0)) { w = maxW; h = maxH; }
    const scale = Math.min(1, maxW / w, maxH / h);
    const even = n => Math.max(2, Math.floor((n * scale) / 2) * 2);
    return { w: even(w), h: even(h) };
  }

  function paintBackdrop(s) {
    const g = s.g;
    g.fillStyle = BACKDROP;
    g.fillRect(0, 0, s.canvas.width, s.canvas.height);
    g.fillStyle = 'rgba(255, 230, 190, 0.75)';
    g.font = '32px "PingFang SC", sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('📺 正在连接房主的电视…', s.canvas.width / 2, s.canvas.height / 2);
  }

  // ------------------------------------------------------------ video (type 0x01)

  function drawBitmap(s, image, width, height) {
    if (session !== s) return;
    const size = fit(width, height, s.maxW, s.maxH);
    // Resize only when the aspect changes: resizing clears the canvas and costs a reallocation.
    if (Math.abs(size.w / size.h - s.canvas.width / s.canvas.height) > 0.01
        || size.w > s.canvas.width || size.h > s.canvas.height) {
      s.canvas.width = size.w;
      s.canvas.height = size.h;
    }
    smoothing(s.g);   // a canvas resize resets the 2D context state
    try { s.g.drawImage(image, 0, 0, s.canvas.width, s.canvas.height); } catch { /* a broken frame */ return; }
    // Push every decoded frame into WebRTC immediately instead of waiting for WebKit's capture tick.
    const track = s.videoTrack;
    if (track && typeof track.requestFrame === 'function') {
      try { track.requestFrame(); } catch {}
    }
  }

  function decodeWithImage(blob) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('decode')); };
      img.src = url;
    });
  }

  // Latest frame wins: while one JPEG decodes, only the newest waiting frame is kept.
  function pumpFrames(s) {
    if (session !== s || s.decoding || !s.pendingBlob) return;
    const blob = s.pendingBlob;
    s.pendingBlob = null;
    s.decoding = true;
    const done = () => {
      s.decoding = false;
      pumpFrames(s);
    };
    if (typeof root.createImageBitmap === 'function') {
      root.createImageBitmap(blob).then(bitmap => {
        drawBitmap(s, bitmap, bitmap.width, bitmap.height);
        if (bitmap.close) bitmap.close();
        done();
      }, done);
    } else {
      decodeWithImage(blob).then(img => {
        drawBitmap(s, img, img.naturalWidth, img.naturalHeight);
        done();
      }, done);
    }
  }

  function onFrame(s, bytes) {
    if (bytes.byteLength < 4) return;
    s.pendingBlob = new Blob([bytes], { type: 'image/jpeg' });
    pumpFrames(s);
  }

  // ------------------------------------------------------------ audio (type 0x02)

  function newRing(capacity) {
    return { l: new Float32Array(capacity), r: new Float32Array(capacity), read: 0, size: 0, primed: false };
  }

  function ringPush(ring, l, r) {
    const cap = ring.l.length;
    const write = (ring.read + ring.size) % cap;
    ring.l[write] = l;
    ring.r[write] = r;
    if (ring.size < cap) ring.size++;
    else ring.read = (ring.read + 1) % cap;   // full: drop the oldest sample (bounded latency)
  }

  // Int16LE interleaved stereo -> Float32 L/R, linearly resampled to the bridge context rate.
  // Shared by the TV (type 0x02) and the hall music broadcast (type 0x03): same header layout.
  function onAudio(s, view) {
    if (!s.ring || view.byteLength < 5) return;
    stats.rx++;
    if (s.ac && s.ac.state !== 'running') wakeAudio();
    const sampleRate = view.getUint32(1, true);
    if (!(sampleRate >= 8000 && sampleRate <= (s.maxRate || 96000))) return;
    const frames = Math.floor((view.byteLength - 5) / 4);
    if (!frames) return;
    const step = sampleRate / s.ac.sampleRate;    // input samples per output sample
    const rs = s.resample;
    if (rs.rate !== sampleRate) { rs.rate = sampleRate; rs.pos = 0; }
    const sample = (i, ch) => {
      if (i < 0) return ch ? rs.lastR : rs.lastL;
      return view.getInt16(5 + i * 4 + ch * 2, true) / 32768;
    };
    // rs.pos is the read position relative to this packet; -1 is the previous packet's last sample.
    let pos = rs.pos;
    while (pos < frames - 1) {
      const i = Math.floor(pos), f = pos - i;
      const l0 = sample(i, 0), r0 = sample(i, 1);
      const l1 = sample(i + 1, 0), r1 = sample(i + 1, 1);
      ringPush(s.ring, l0 + (l1 - l0) * f, r0 + (r1 - r0) * f);
      pos += step;
    }
    rs.lastL = sample(frames - 1, 0);
    rs.lastR = sample(frames - 1, 1);
    rs.pos = pos - frames;
    if (!s.ring.primed && s.ring.size >= s.prime) s.ring.primed = true;
  }

  function pullAudio(s, event) {
    const out = event.outputBuffer;
    const left = out.getChannelData(0);
    const right = out.numberOfChannels > 1 ? out.getChannelData(1) : left;
    const ring = s.ring;
    const n = left.length;
    if (!ring || !ring.primed) { left.fill(0); if (right !== left) right.fill(0); return; }
    stats.pulled++;
    const cap = ring.l.length;
    let k = 0;
    for (; k < n && ring.size > 0; k++) {
      left[k] = ring.l[ring.read];
      right[k] = ring.r[ring.read];
      ring.read = (ring.read + 1) % cap;
      ring.size--;
    }
    if (k < n) {
      // Underrun: pad with silence and wait for a fresh cushion before playing again.
      left.fill(0, k);
      if (right !== left) right.fill(0, k);
      ring.primed = false;
    }
  }

  function wakeAudio() {
    for (const s of [session, music]) {
      if (s && s.ac && s.ac.state !== 'running' && s.ac.resume) s.ac.resume().catch(() => {});
    }
  }

  // Auto start has no user gesture: the next click or key press wakes a suspended context.
  function armGesture() {
    if (gestureArmed || typeof document === 'undefined' || !document.addEventListener) return;
    gestureArmed = true;
    for (const type of ['pointerdown', 'keydown', 'touchend']) document.addEventListener(type, wakeAudio, true);
  }

  function setupAudio(s) {
    const AC = root.AudioContext || root.webkitAudioContext;
    if (typeof AC !== 'function') return [];
    let ac = null;
    try {
      ac = s.acOptions ? new AC(s.acOptions) : new AC();
      if (typeof ac.createScriptProcessor !== 'function' || typeof ac.createMediaStreamDestination !== 'function') {
        if (ac.close) ac.close().catch(() => {});
        return [];
      }
      const node = ac.createScriptProcessor(2048, 0, 2);
      const dest = ac.createMediaStreamDestination();
      const sink = ac.createGain ? ac.createGain() : null;
      node.onaudioprocess = event => pullAudio(s, event);
      node.connect(dest);                      // never audible on ac.destination: the host must not hear an echo
      // WebKit only keeps a ScriptProcessorNode actively pulling when rooted at ac.destination;
      // route through a zero-gain sink so onaudioprocess runs continuously with 0.000 host echo.
      if (sink && ac.destination) {
        sink.gain.value = 0;
        node.connect(sink);
        sink.connect(ac.destination);
      }
      s.ac = ac;
      s.node = node;
      s.dest = dest;
      s.sink = sink;
      s.ring = newRing(Math.ceil(ac.sampleRate * JITTER_MAX_S));
      s.prime = Math.min(s.ring.l.length - 1, 2048);
      s.resample = { rate: 0, pos: 0, lastL: 0, lastR: 0 };
      if (ac.state !== 'running' && ac.resume) ac.resume().catch(() => {});
      armGesture();
      return dest.stream.getAudioTracks();
    } catch {
      if (ac && ac.close) ac.close().catch(() => {});
      return [];
    }
  }

  // ------------------------------------------------------------ socket

  function onMessage(s, event) {
    if (session !== s || !(event.data instanceof ArrayBuffer)) return;
    const data = event.data;
    if (data.byteLength < 2 || data.byteLength > MAX_MESSAGE_BYTES) return;
    const view = new DataView(data);
    const type = view.getUint8(0);
    if (type === 0x01) onFrame(s, new Uint8Array(data, 1));
    else if (type === 0x02) onAudio(s, view);
  }

  function teardown(s, notifyNative) {
    if (!s || s.closed) return;
    s.closed = true;
    if (session === s) session = null;
    if (notifyNative) post('stopTvShare');
    if (s.abort) s.abort();
    if (s.ws) {
      s.ws.onopen = s.ws.onmessage = s.ws.onclose = s.ws.onerror = null;
      try { s.ws.close(1000); } catch {}
      s.ws = null;
    }
    for (const t of s.tracks) { try { t.stop(); } catch {} }
    s.tracks = [];
    if (s.node) {
      s.node.onaudioprocess = null;
      try { s.node.disconnect(); } catch {}
    }
    if (s.sink) {
      try { s.sink.disconnect(); } catch {}
    }
    if (s.ac && s.ac.close) s.ac.close().catch(() => {});
    s.ring = null;
    s.node = s.dest = s.sink = s.ac = null;
    s.pendingBlob = null;
    if (s.canvas) {
      s.canvas.width = 2; s.canvas.height = 2;
      try { if (s.canvas.parentNode) s.canvas.parentNode.removeChild(s.canvas); } catch {}
    }
    s.videoTrack = null;
    if (root.removeEventListener) root.removeEventListener('house:tv-native-stopped', s.onNativeStop);
  }

  // The session ended on its own (socket closed, native screen closed): tell the owner once.
  function ended(s) {
    if (s.closed) return;
    const cb = s.onEnd;
    teardown(s, true);
    if (typeof cb === 'function') { try { cb(); } catch {} }
  }

  function stop() {
    const s = session;
    if (!s) { post('stopTvShare'); return false; }
    teardown(s, true);
    return true;
  }

  function start(options) {
    if (!supported()) return Promise.reject(new Error('unsupported'));
    if (typeof WebSocket !== 'function' || typeof document === 'undefined' || !document.createElement) {
      return Promise.reject(new Error('unsupported'));
    }
    if (session) teardown(session, true);
    const hd = !(options && options.hd === false);
    const s = {
      ws: null, canvas: null, g: null, videoTrack: null, tracks: [], closed: false, decoding: false, pendingBlob: null,
      maxW: hd ? HD_W : MAX_W, maxH: hd ? HD_H : MAX_H,
      ac: null, node: null, dest: null, ring: null, prime: 0, resample: null,
      onEnd: options && typeof options.onEnd === 'function' ? options.onEnd : null,
      onNativeStop: null, abort: null,
    };
    try {
      s.canvas = document.createElement('canvas');
      s.canvas.width = s.maxW;
      s.canvas.height = s.maxH;
      s.g = s.canvas.getContext('2d', { alpha: false }) || s.canvas.getContext('2d');
      if (s.g) { s.g.imageSmoothingEnabled = true; s.g.imageSmoothingQuality = 'high'; }
    } catch { s.g = null; }
    if (!s.g || typeof s.canvas.captureStream !== 'function') return Promise.reject(new Error('canvas'));
    paintBackdrop(s);
    let canvasStream;
    try { canvasStream = s.canvas.captureStream(FPS); } catch { return Promise.reject(new Error('canvas')); }
    const videoTracks = canvasStream.getVideoTracks();
    if (!videoTracks.length) return Promise.reject(new Error('canvas'));
    session = s;
    s.videoTrack = videoTracks[0];
    s.tracks.push(...videoTracks);
    if (document.body) {
      try {
        s.canvas.style.cssText = OFFSCREEN_CSS;
        s.canvas.setAttribute('aria-hidden', 'true');
        document.body.appendChild(s.canvas);
      } catch { /* still works detached, just maybe throttled */ }
    }
    const audioTracks = setupAudio(s);
    s.tracks.push(...audioTracks);
    s.onNativeStop = () => ended(s);
    if (root.addEventListener) root.addEventListener('house:tv-native-stopped', s.onNativeStop);

    post('startTvShare', { width: s.maxW });
    const port = typeof location !== 'undefined' ? String(location.port || '') : '';
    const url = `ws://127.0.0.1:${port}/tv-stream?token=${encodeURIComponent(desktop().tvToken)}`;
    return new Promise((resolve, reject) => {
      let settled = false;
      const fail = () => {
        if (settled) { ended(s); return; }
        settled = true;
        teardown(s, true);
        reject(new Error('socket'));
      };
      let ws;
      try { ws = new WebSocket(url); } catch { fail(); return; }
      ws.binaryType = 'arraybuffer';
      s.ws = ws;
      const timer = setTimeout(() => { if (!settled) fail(); }, OPEN_TIMEOUT_MS);
      // stop() before the socket opened: settle the promise instead of leaving it hanging.
      s.abort = () => {
        s.abort = null;
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new Error('stopped'));
      };
      ws.onopen = () => {
        clearTimeout(timer);
        if (settled || s.closed) return;
        let stream;
        try {
          stream = typeof MediaStream === 'function' ? new MediaStream([...videoTracks, ...audioTracks]) : canvasStream;
        } catch (err) {
          settled = true;
          teardown(s, true);
          reject(err);
          return;
        }
        settled = true;
        resolve({ stream, stop: () => { if (!s.closed) teardown(s, true); } });
      };
      ws.onmessage = event => onMessage(s, event);
      ws.onerror = () => { clearTimeout(timer); fail(); };
      ws.onclose = () => { clearTimeout(timer); fail(); };
    });
  }

  // Switch the live session between 960x540 and 1280x720; the next start() uses options.hd.
  function setQuality(hd) {
    const s = session;
    if (!s) return false;
    const maxW = hd ? HD_W : MAX_W, maxH = hd ? HD_H : MAX_H;
    if (s.maxW === maxW && s.maxH === maxH) return true;
    s.maxW = maxW;
    s.maxH = maxH;
    // Shrinking needs an explicit resize (drawBitmap only grows or changes aspect).
    const size = fit(s.canvas.width, s.canvas.height, maxW, maxH);
    if (size.w < s.canvas.width || size.h < s.canvas.height) { s.canvas.width = size.w; s.canvas.height = size.h; }
    post('tvQuality', { width: maxW });
    return true;
  }

  // ------------------------------------------------------------ hall music broadcast (audio only)

  const MUSIC_SOURCES = ['web', 'music', 'netease'];

  function musicSupported() {
    const d = desktop();
    return !!(d && d.native && d.musicShare && typeof d.tvToken === 'string' && d.tvToken
      && typeof d.postMessage === 'function');
  }
  const musicActive = () => !!music;

  function musicTeardown(s, notifyNative) {
    if (!s || s.closed) return;
    s.closed = true;
    if (music === s) music = null;
    if (notifyNative) post('stopMusicShare');
    if (s.abort) s.abort();
    if (s.ws) {
      s.ws.onopen = s.ws.onmessage = s.ws.onclose = s.ws.onerror = null;
      try { s.ws.close(1000); } catch {}
      s.ws = null;
    }
    for (const t of s.tracks) { try { t.stop(); } catch {} }
    s.tracks = [];
    if (s.node) {
      s.node.onaudioprocess = null;
      try { s.node.disconnect(); } catch {}
    }
    if (s.sink) { try { s.sink.disconnect(); } catch {} }
    if (s.ac && s.ac.close) s.ac.close().catch(() => {});
    s.ring = null;
    s.node = s.dest = s.sink = s.ac = null;
  }

  function musicEnded(s) {
    if (s.closed) return;
    const cb = s.onEnd;
    musicTeardown(s, true);
    if (typeof cb === 'function') { try { cb(); } catch {} }
  }

  function musicStop() {
    const s = music;
    if (!s) { post('stopMusicShare'); return false; }
    musicTeardown(s, true);
    return true;
  }

  // Which Mac audio is tapped: the hall's wall page, Apple Music or the NetEase app.
  function musicSetSource(source) {
    if (!music || !MUSIC_SOURCES.includes(source) || music.source === source) return false;
    music.source = source;
    post('startMusicShare', { source });
    return true;
  }

  function musicStart(options) {
    if (!musicSupported()) return Promise.reject(new Error('unsupported'));
    if (typeof WebSocket !== 'function' || typeof MediaStream !== 'function') return Promise.reject(new Error('unsupported'));
    if (music) musicTeardown(music, false);
    const source = options && MUSIC_SOURCES.includes(options.source) ? options.source : '';
    const s = {
      ws: null, tracks: [], closed: false, source, maxRate: 192000, acOptions: { sampleRate: 48000 },
      ac: null, node: null, dest: null, sink: null, ring: null, prime: 0, resample: null,
      onEnd: options && typeof options.onEnd === 'function' ? options.onEnd : null, abort: null,
    };
    const tracks = setupAudio(s);
    if (!tracks.length) return Promise.reject(new Error('audio'));
    for (const track of tracks) { if ('contentHint' in track) { try { track.contentHint = 'music'; } catch {} } }
    s.tracks.push(...tracks);
    music = s;
    post('startMusicShare', source ? { source } : undefined);
    const port = typeof location !== 'undefined' ? String(location.port || '') : '';
    const url = `ws://127.0.0.1:${port}/music-stream?token=${encodeURIComponent(desktop().tvToken)}`;
    return new Promise((resolve, reject) => {
      let settled = false, timer = 0;
      const fail = () => {
        clearTimeout(timer);
        if (settled) { musicEnded(s); return; }
        settled = true;
        musicTeardown(s, true);
        reject(new Error('socket'));
      };
      let ws;
      try { ws = new WebSocket(url); } catch { fail(); return; }
      ws.binaryType = 'arraybuffer';
      s.ws = ws;
      timer = setTimeout(() => { if (!settled) fail(); }, OPEN_TIMEOUT_MS);
      s.abort = () => {
        s.abort = null;
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new Error('stopped'));
      };
      ws.onopen = () => {
        clearTimeout(timer);
        if (settled || s.closed) return;
        let stream;
        try { stream = new MediaStream(tracks); } catch (err) {
          settled = true;
          musicTeardown(s, true);
          reject(err);
          return;
        }
        settled = true;
        resolve({ stream, stop: () => { if (!s.closed) musicTeardown(s, true); } });
      };
      ws.onmessage = event => {
        if (music !== s || !(event.data instanceof ArrayBuffer)) return;
        const data = event.data;
        if (data.byteLength < 2 || data.byteLength > MAX_MESSAGE_BYTES) return;
        const view = new DataView(data);
        if (view.getUint8(0) === 0x03) onAudio(s, view);
      };
      ws.onerror = fail;
      ws.onclose = fail;
    });
  }

  root.houseTvBridge = Object.freeze({ supported, active, start, stop, setQuality });
  root.houseMusicBridge = Object.freeze({
    supported: musicSupported, active: musicActive, start: musicStart, stop: musicStop, setSource: musicSetSource,
  });
})();
