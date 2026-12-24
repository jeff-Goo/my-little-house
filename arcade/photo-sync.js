/* Shared Photo Gallery (照片厅) and Memory Hall (回忆馆) for room guests.
   Photos travel ONLY over the WebRTC 'house-photos' DataChannel, host -> guest, peer to peer.
   The relay never sees a photo, a caption or an album name.
   Classic script, bare-VM safe: no DOM, canvas or WebRTC is touched until a room session asks.

   Wire protocol (JSON control messages <= 64 KiB, then binary chunks):
     host -> guest  { t:'manifest', gen, mode:'all'|'memory', albums:[{ name, story, photos:[{ id, name,
                      taken, video, caption, star, w, h, depth? }] }] }   depth: 'tb' | 'lr' (3D photos only)
                    { t:'blob', gen, req, size, mime:'image/jpeg' } + chunks
                    { t:'err', gen, req, reason }   { t:'view', gen, albumIdx, photoIdx, albumName }
                    { t:'revoke', gen }
     guest -> host  { t:'get', gen, req, id, tier:'thumb'|'hd' }   { t:'cancel', gen, req }
     chunk          8-byte header (DataView, big endian: req u32, seq u16, last u16) + <= 16 KiB payload */
(() => {
  'use strict';
  const root = typeof window !== 'undefined' ? window : globalThis;

  const GALLERY = '照片厅', MEMORY = '回忆馆';
  const MAX_CONTROL = 64 * 1024;
  const MAX_GET_MESSAGE = 1024;
  const CHUNK = 16 * 1024, HEADER = 8;
  const HIGH_WATER = 256 * 1024, LOW_WATER = 64 * 1024, DRAIN_TIMEOUT_MS = 4000;
  const TIERS = Object.freeze({
    thumb: Object.freeze({ max: 512, quality: 0.8, cap: 256 * 1024 }),
    hd: Object.freeze({ max: 1600, quality: 0.85, cap: 2 * 1024 * 1024 }),
  });
  const HOST_CACHE = 30;                 // encoded blobs kept by the host
  const HOST_QUEUE = 24;                 // pending gets per guest
  const GUEST_THUMBS = 60, GUEST_HD = 3, GUEST_BYTES = 24 * 1024 * 1024;
  const MAX_INFLIGHT = 4, REQUEST_TIMEOUT_MS = 20000;
  const VIEW_MS = 1000;
  const MAX_ALBUMS = 20, MAX_PHOTOS = 4000;
  const ID_RE = /^[0-9a-f]{8}$/;

  const net = () => root.houseNet;
  const rtc = () => root.houseRtc;
  const gallery = () => root.houseGallerySync;
  const protocol = () => root.houseNetProtocol;

  // ------------------------------------------------------------ small helpers

  function utf8Bytes(text) {
    if (typeof TextEncoder === 'function') return new TextEncoder().encode(text).length;
    let n = 0;
    for (const char of text) {
      const code = char.codePointAt(0);
      n += code <= 0x7f ? 1 : code <= 0x7ff ? 2 : code <= 0xffff ? 3 : 4;
    }
    return n;
  }

  function localRef(text) {
    const p = protocol();
    if (p && typeof p.sanitizeText === 'function') return text && !p.sanitizeText(text, 4000);
    return /\b(?:blob|file):|(?:^|\s)(?:[a-z]:[\\/]|\\\\|\/(?:Users|home|private|tmp|var|Volumes|storage)\/)/i.test(text);
  }

  // One line of plain text: no control characters, bidi tricks or local paths.
  function cleanLine(value, max) {
    if (typeof value !== 'string') return '';
    const p = protocol();
    if (p && typeof p.sanitizeText === 'function') return p.sanitizeText(value, max);
    return Array.from(value.replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim())
      .slice(0, max).join('');
  }

  // Multi-line story: keep line breaks, drop any line that names a local path.
  function cleanStory(value, max) {
    if (typeof value !== 'string') return '';
    const lines = value.replace(/\r\n?/g, '\n').split('\n')
      .map(line => line.replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, ''))
      .filter(line => !localRef(line.trim()));
    return Array.from(lines.join('\n').trim()).slice(0, max).join('');
  }

  // Base file name only: never a folder path.
  function cleanName(value) {
    const base = String(typeof value === 'string' ? value : '').split(/[\\/]/).pop();
    return cleanLine(base, 120);
  }

  function randomId() {
    const c = root.crypto;
    if (c && typeof c.getRandomValues === 'function') {
      const a = new Uint32Array(1);
      c.getRandomValues(a);
      return a[0].toString(16).padStart(8, '0');
    }
    return Math.floor(Math.random() * 0x100000000).toString(16).padStart(8, '0');
  }

  const isBlob = v => typeof Blob === 'function' && v instanceof Blob;
  // 3D depth photos carry 'tb' | 'lr'; anything else (missing, junk, hostile) is no depth at all.
  const validDepth = v => (v === 'tb' || v === 'lr' ? v : undefined);
  // 3D portal photos: 'ply' | 'splat' and the cover's aspect. Their H3D1 scene never leaves the
  // host: guests get the 2D cover (thumb and hd tiers), so byte caps and the JPEG-only blob
  // protocol stay exactly as they are and a 4 MB scene can never stall the channel.
  const PORTAL_MIME = 'application/x-house-3d';
  const validPortal = v => (v === 'ply' || v === 'splat' ? v : undefined);
  const validAspect = v => (typeof v === 'number' && isFinite(v) && v >= 0.5 && v <= 2.2 ? Math.round(v * 1000) / 1000 : undefined);
  // A packed colour + depth image needs more pixels per tier; the byte caps stay the same.
  const DEPTH_TIERS = Object.freeze({ thumb: Object.freeze({ max: 1024, quality: 0.9 }), hd: Object.freeze({ max: 1600, quality: 0.9 }) });
  const later = fn => setTimeout(fn, 0);

  // Wait until the channel buffer falls under the low-water mark (returns false if stalled/closed).
  function drain(dc) {
    if (!dc || dc.readyState !== 'open') return Promise.resolve(false);
    if (dc.bufferedAmount <= HIGH_WATER) return Promise.resolve(true);
    return new Promise(resolve => {
      let done = false;
      const finish = ok => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        clearInterval(poll);
        try { dc.removeEventListener('bufferedamountlow', onLow); } catch {}
        resolve(ok);
      };
      const onLow = () => finish(dc.readyState === 'open' && dc.bufferedAmount <= HIGH_WATER);
      try { dc.addEventListener('bufferedamountlow', onLow); } catch {}
      const poll = setInterval(() => {
        if (dc.readyState !== 'open') finish(false);
        else if (dc.bufferedAmount <= LOW_WATER) finish(true);
      }, 200);
      const timer = setTimeout(() => finish(dc.readyState === 'open' && dc.bufferedAmount <= HIGH_WATER), DRAIN_TIMEOUT_MS);
    });
  }

  function controlLimit(peerId) {
    const r = rtc();
    const max = r && typeof r.dataMaxMessageSize === 'function' ? r.dataMaxMessageSize(peerId) : 0;
    return max > 0 ? Math.min(MAX_CONTROL, max) : MAX_CONTROL;
  }

  function sendControl(peerId, message) {
    const r = rtc();
    if (!r || typeof r.sendData !== 'function') return false;
    const text = JSON.stringify(message);
    if (utf8Bytes(text) > controlLimit(peerId)) return false;
    return r.sendData(peerId, text);
  }

  // ------------------------------------------------------------ session state

  let role = null;                      // 'host' | 'guest' | null

  // Host
  let hostGen = 0;
  let photoIds = typeof WeakMap === 'function' ? new WeakMap() : null;   // photo object -> session id
  let dims = typeof WeakMap === 'function' ? new WeakMap() : null;       // photo object -> { w, h } (never stored)
  const idIndex = new Map();            // session id -> { album, photo, ai, pi }
  const hostPeers = new Map();          // peerId -> { open, mode, listed, queue, job, busy, revokeTimer }
  const encodeCache = new Map();        // `${id}:${tier}` -> Blob (LRU, newest last)
  let viewTimer = 0, viewLastAt = 0, viewPending = null;

  // Guest
  let hostId = null, guestAllowed = [];
  let guestGen = -1, guestMaxGen = -1, guestMode = '', guestIds = new Map();   // id -> photo object in the remote albums
  let remoteAlbums = [];
  const thumbs = new Map(), hds = new Map();                 // id -> Blob (LRU, newest last)
  let cachedBytes = 0;
  const queue = [];                                          // { id, tier }
  const inflight = new Map();                                // req -> { id, tier, gen, recv, timer }
  const failed = new Set();                                  // `${id}:${tier}` refused this generation
  let nextReq = 1;
  let nudge = null;                                          // DOM banner (guest)

  const hasPhotoRoom = list => Array.isArray(list) && (list.includes(GALLERY) || list.includes(MEMORY));
  const modeFor = list => (!Array.isArray(list) ? '' : list.includes(GALLERY) ? 'all'
    : list.includes(MEMORY) ? 'memory' : '');

  // ============================================================ HOST

  const peerAllowed = peerId => {
    const n = net();
    const list = n && typeof n.peerAllowedRooms === 'function' ? n.peerAllowedRooms(peerId) : [];
    return Array.isArray(list) ? list : [];
  };

  function hostAlbums() {
    if (root.houseGalleryRemote && root.houseGalleryRemote()) return [];   // never re-share a host's albums
    return typeof albums !== 'undefined' && Array.isArray(albums) ? albums : [];
  }

  function starred(album, photo) {
    try { return typeof onWall === 'function' && !!onWall(album, photo); } catch { return false; }
  }

  function captionText(album, photo) {
    try { return typeof captionOf === 'function' ? String(captionOf(album, photo) || '') : ''; } catch { return ''; }
  }

  function idFor(photo) {
    let id = photoIds && photoIds.get(photo);
    if (!id) {
      do id = randomId(); while (idIndex.has(id));
      if (photoIds) photoIds.set(photo, id);
    }
    return id;
  }

  // Everything the guest may see, and nothing else: no music, wall maps, typed maps or paths.
  function buildManifest(mode, maxBytes = MAX_CONTROL) {
    const out = [], listed = new Set();
    for (const [ai, album] of hostAlbums().slice(0, MAX_ALBUMS).entries()) {
      if (!album || !Array.isArray(album.photos)) continue;
      const photos = [];
      for (const [pi, photo] of album.photos.entries()) {
        if (!photo) continue;
        const star = starred(album, photo);
        if (mode === 'memory' && !star) continue;
        const id = idFor(photo);
        const size = (dims && dims.get(photo)) || { w: 0, h: 0 };
        idIndex.set(id, { album, photo, ai, pi });
        listed.add(id);
        const entry = {
          id, name: cleanName(photo.name), taken: Number.isFinite(photo.taken) ? photo.taken : null,
          video: !!photo.video, caption: cleanLine(captionText(album, photo), 200), star,
          w: size.w, h: size.h,
        };
        const portal = photo.video ? undefined : validPortal(photo.portal);
        const depth = photo.video || portal ? undefined : validDepth(photo.depth);
        if (depth) entry.depth = depth;
        if (portal) {
          entry.portal = portal;
          const aspect = validAspect(photo.portalAspect);
          if (aspect) entry.portalAspect = aspect;
        }
        photos.push(entry);
      }
      if (mode === 'memory' && !photos.length) continue;
      out.push({ name: cleanLine(album.name, 120) || '相册', story: mode === 'all' ? cleanStory(album.story, 2000) : '', photos });
    }
    return fitManifest({ t: 'manifest', gen: hostGen, mode, albums: out }, listed, maxBytes);
  }

  // Keep one control message under the negotiated SCTP limit (<= 64 KiB): drop words first, then trim.
  function fitManifest(message, listed, maxBytes = MAX_CONTROL) {
    const cap = Math.max(1024, Math.min(MAX_CONTROL, maxBytes || MAX_CONTROL));
    const fits = () => utf8Bytes(JSON.stringify(message)) <= cap;
    if (fits()) return { message, listed };
    for (const a of message.albums) for (const p of a.photos) p.caption = '';
    if (fits()) return { message, listed };
    for (const a of message.albums) a.story = '';
    while (!fits()) {
      const longest = message.albums.reduce((best, a) => (a.photos.length > best.photos.length ? a : best),
        message.albums[0]);
      if (!longest || longest.photos.length <= 1) break;
      const cut = longest.photos.splice(Math.ceil(longest.photos.length * 0.8));
      for (const p of cut) listed.delete(p.id);
    }
    return { message, listed };
  }

  function hostState(peerId) {
    let st = hostPeers.get(peerId);
    if (!st) {
      st = { open: false, mode: '', listed: new Set(), queue: [], job: null, busy: false, revokeTimer: 0 };
      hostPeers.set(peerId, st);
    }
    return st;
  }

  // The host's albums are read from disk the first time a guest may see them. True while waiting;
  // sendManifest() rechecks role, channel and permissions afterwards. A failed read shares nothing.
  let albumsPending = false, albumsFailed = false;
  function awaitAlbums() {
    if (typeof galleryLoaded === 'undefined' || galleryLoaded || typeof ensureGalleryLoaded !== 'function') return false;
    if (root.houseGalleryRemote && root.houseGalleryRemote()) return false;
    if (albumsFailed) return false;
    if (!albumsPending) {
      albumsPending = true;
      ensureGalleryLoaded().then(() => {
        albumsPending = false;
        albumsFailed = !galleryLoaded;
        for (const [id, st] of hostPeers) if (st.open) sendManifest(id);
        albumsFailed = false;                      // the next guest or change tries again
      });
    }
    return true;
  }

  function sendManifest(peerId) {
    const st = hostPeers.get(peerId);
    if (role !== 'host' || !st || !st.open) return;
    const mode = modeFor(peerAllowed(peerId));     // recheck right before every manifest
    if (!mode) { revokePeer(peerId); return; }
    if (awaitAlbums()) return;                     // every open guest gets its manifest once they are read
    const { message, listed } = buildManifest(mode, controlLimit(peerId));
    st.queue.length = 0;
    if (st.job) st.job.cancelled = true;
    if (!sendControl(peerId, message)) return;     // only commit listed set if manifest actually sent
    st.mode = mode;
    st.listed = listed;
  }

  function revokePeer(peerId) {
    const st = hostPeers.get(peerId);
    if (!st) return;
    st.mode = '';
    st.listed = new Set();
    st.queue.length = 0;
    if (st.job) st.job.cancelled = true;
    if (st.open) sendControl(peerId, { t: 'revoke', gen: hostGen });
    // Let the revoke arrive, then close the channel (voice and screen share stay untouched).
    clearTimeout(st.revokeTimer);
    st.revokeTimer = setTimeout(() => {
      if (hostPeers.get(peerId) === st && !modeFor(peerAllowed(peerId)) && rtc()) rtc().setDataPeer(peerId, false);
    }, 1500);
  }

  // Is this guest allowed to receive this photo right now?
  function authorized(peerId, st, id) {
    if (role !== 'host' || hostPeers.get(peerId) !== st || !st.open) return false;
    const mode = modeFor(peerAllowed(peerId));
    if (!mode || mode !== st.mode || !st.listed.has(id)) return false;
    const ref = idIndex.get(id);
    if (!ref) return false;
    return mode === 'all' || starred(ref.album, ref.photo);
  }

  function cacheGet(key) {
    const blob = encodeCache.get(key);
    if (!blob) return null;
    encodeCache.delete(key);
    encodeCache.set(key, blob);
    return blob;
  }

  function cachePut(key, blob) {
    encodeCache.delete(key);
    encodeCache.set(key, blob);
    while (encodeCache.size > HOST_CACHE) encodeCache.delete(encodeCache.keys().next().value);
  }

  function sourceFor(photo, tier) {
    const thumb = isBlob(photo.thumb) ? photo.thumb : null;
    if (photo.video || validPortal(photo.portal)) return thumb; // videos & 3D portals only share their JPEG cover
    const full = isBlob(photo.blob) && photo.blob.type !== PORTAL_MIME ? photo.blob : null;
    return tier === 'hd' ? full || thumb : thumb || full;
  }

  // Re-encode through a canvas: a fresh JPEG has no EXIF, GPS or maker notes.
  async function encode(photo, tier) {
    const spec = TIERS[tier];
    const source = sourceFor(photo, tier);
    if (!spec || !source || typeof createImageBitmap !== 'function'
      || typeof document === 'undefined' || !document.createElement) return null;
    const bmp = await createImageBitmap(source);
    try {
      const deep = !photo.video && validDepth(photo.depth) ? DEPTH_TIERS[tier] : null;
      let max = deep ? deep.max : spec.max, quality = deep ? deep.quality : spec.quality;
      for (let attempt = 0; attempt < 5; attempt++) {
        let c;
        if (deep && typeof housePhotoDepth !== 'undefined' && typeof housePhotoDepth.shrinkPacked === 'function') {
          c = housePhotoDepth.shrinkPacked(bmp, photo.depth, max).canvas;
        } else {
          const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
          const w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k));
          c = document.createElement('canvas');
          c.width = w;
          c.height = h;
          c.getContext('2d').drawImage(bmp, 0, 0, w, h);
        }
        const blob = await new Promise(ok => c.toBlob(ok, 'image/jpeg', quality));
        c.width = c.height = 0;
        if (blob && blob.size > 0 && blob.size <= spec.cap) {
          if (dims) dims.set(photo, { w: bmp.width, h: bmp.height });
          return blob;
        }
        quality = Math.max(0.5, quality - 0.12);
        max = Math.round(max * 0.8);
      }
      return null;
    } finally {
      if (bmp && typeof bmp.close === 'function') bmp.close();
    }
  }

  function chunkPayload(peerId) {
    const r = rtc();
    const max = r && typeof r.dataMaxMessageSize === 'function' ? r.dataMaxMessageSize(peerId) : 0;
    if (max > HEADER) return Math.max(64, Math.min(CHUNK, max - HEADER));
    return CHUNK;
  }

  async function serve(peerId, st, job) {
    const gen = hostGen;
    const ok = () => !job.cancelled && gen === hostGen && authorized(peerId, st, job.id)
      && !!(rtc() && rtc().dataChannel(peerId));
    if (!ok()) return;
    const key = job.id + ':' + job.tier;
    let blob = cacheGet(key);
    if (!blob) {
      try { blob = await encode(idIndex.get(job.id).photo, job.tier); } catch { blob = null; }
      if (blob && gen === hostGen) cachePut(key, blob);
    }
    if (!ok()) return;
    if (!blob) {
      sendControl(peerId, { t: 'err', gen, req: job.req, reason: 'unavailable' });
      return;
    }
    let bytes;
    try { bytes = new Uint8Array(await blob.arrayBuffer()); } catch { bytes = null; }
    if (!bytes || !ok()) return;
    if (!sendControl(peerId, { t: 'blob', gen, req: job.req, size: bytes.length, mime: 'image/jpeg' })) return;
    const payload = chunkPayload(peerId);
    const last = Math.max(0, Math.ceil(bytes.length / payload) - 1);
    for (let seq = 0; seq <= last; seq++) {
      const drained = await drain(rtc() && rtc().dataChannel(peerId));
      if (!drained || !ok()) {                        // abort on buffer stall or revoked ACL
        if (!job.cancelled && gen === hostGen && authorized(peerId, st, job.id)) {
          sendControl(peerId, { t: 'err', gen, req: job.req, reason: 'aborted' });
        }
        return;
      }
      const part = bytes.subarray(seq * payload, Math.min(bytes.length, (seq + 1) * payload));
      const frame = new Uint8Array(HEADER + part.length);
      const view = new DataView(frame.buffer);
      view.setUint32(0, job.req >>> 0);
      view.setUint16(4, seq);
      view.setUint16(6, last);
      frame.set(part, HEADER);
      if (!rtc().sendData(peerId, frame.buffer)) return;
    }
  }

  async function pump(peerId) {
    const st = hostPeers.get(peerId);
    if (!st || st.busy) return;
    st.busy = true;
    try {
      while (st.queue.length && hostPeers.get(peerId) === st) {
        st.job = st.queue.shift();
        try { await serve(peerId, st, st.job); } catch { /* one bad photo never stops the queue */ }
        st.job = null;
      }
    } finally {
      st.busy = false;
    }
  }

  function hostMessage(peerId, data) {
    const st = hostPeers.get(peerId);
    if (!st || typeof data !== 'string' || utf8Bytes(data) > MAX_GET_MESSAGE) return;
    let msg;
    try { msg = JSON.parse(data); } catch { return; }
    if (!msg || typeof msg !== 'object' || !Number.isInteger(msg.req) || msg.req < 1 || msg.req > 0xffffffff) return;
    if (msg.t === 'cancel') {
      const i = st.queue.findIndex(job => job.req === msg.req);
      if (i >= 0) st.queue.splice(i, 1);
      if (st.job && st.job.req === msg.req) st.job.cancelled = true;
      return;
    }
    if (msg.t !== 'get') return;
    const refuse = reason => sendControl(peerId, { t: 'err', gen: hostGen, req: msg.req, reason });
    if (!modeFor(peerAllowed(peerId))) { refuse('denied'); revokePeer(peerId); return; }
    if (msg.gen !== hostGen) { refuse('stale'); return; }
    if (typeof msg.id !== 'string' || !ID_RE.test(msg.id) || !Object.hasOwn(TIERS, msg.tier)
      || !authorized(peerId, st, msg.id)) { refuse('denied'); return; }
    if (st.queue.length >= HOST_QUEUE) { refuse('busy'); return; }
    st.queue.push({ req: msg.req, id: msg.id, tier: msg.tier, cancelled: false });
    pump(peerId);
  }

  // Sync (or stop syncing) one guest according to the rooms it may enter.
  function hostSyncPeer(peerId) {
    if (role !== 'host') return;
    const r = rtc();
    if (modeFor(peerAllowed(peerId))) {
      const st = hostState(peerId);
      clearTimeout(st.revokeTimer);
      if (r && typeof r.setDataPeer === 'function') r.setDataPeer(peerId, true);
      if (st.open) sendManifest(peerId);
    } else if (hostPeers.has(peerId)) {
      revokePeer(peerId);
    }
  }

  function clearHost() {
    for (const [peerId, st] of hostPeers) {
      clearTimeout(st.revokeTimer);
      st.queue.length = 0;
      if (st.job) st.job.cancelled = true;
      if (rtc() && typeof rtc().setDataPeer === 'function') rtc().setDataPeer(peerId, false);
    }
    hostPeers.clear();
    idIndex.clear();
    encodeCache.clear();
    photoIds = typeof WeakMap === 'function' ? new WeakMap() : null;
    dims = typeof WeakMap === 'function' ? new WeakMap() : null;
    clearTimeout(viewTimer);
    viewTimer = 0;
    viewPending = null;
  }

  // gallery.js calls this after every successful commitAlbums() on the host.
  function onHostAlbumsChanged() {
    hostGen++;
    idIndex.clear();
    encodeCache.clear();
    if (role !== 'host') return;
    for (const [peerId, st] of hostPeers) if (st.open) sendManifest(peerId);
  }

  // Synchronous revocation before the WebSocket round-trip when host unchecks a photo room.
  function onLocalRevoke(nextRooms) {
    if (role !== 'host') return;
    hostGen++;
    const nextMode = modeFor(nextRooms);
    for (const [peerId, st] of hostPeers) {
      const peerMode = modeFor(peerAllowed(peerId));
      if (!nextMode || !peerMode) {
        revokePeer(peerId);
      } else if (st.mode === 'all' && peerMode !== 'all') {
        st.queue.length = 0;
        if (st.job) st.job.cancelled = true;
        st.listed = new Set();
        st.mode = '';
      }
    }
  }

  function sendView() {
    viewTimer = 0;
    const v = viewPending;
    viewPending = null;
    if (!v || role !== 'host') return;
    viewLastAt = Date.now();
    const album = hostAlbums()[v.albumIdx];
    if (!album) return;
    const albumName = cleanLine(album.name, 120) || '相册';
    for (const [peerId, st] of hostPeers) {
      // Only guests who may walk into 照片厅 are invited to follow.
      if (!st.open || st.mode !== 'all' || modeFor(peerAllowed(peerId)) !== 'all') continue;
      sendControl(peerId, { t: 'view', gen: hostGen, albumIdx: v.albumIdx, photoIdx: v.photoIdx, albumName });
    }
  }

  // Host entered an album or opened a photo: nudge guests, at most once a second.
  function notifyHostView(albumIdx, photoIdx) {
    if (role !== 'host' || !Number.isInteger(albumIdx) || albumIdx < 0 || albumIdx >= MAX_ALBUMS) return;
    viewPending = { albumIdx, photoIdx: Number.isInteger(photoIdx) && photoIdx >= 0 ? photoIdx : -1 };
    if (viewTimer) return;
    const wait = Math.max(0, VIEW_MS - (Date.now() - viewLastAt));
    viewTimer = setTimeout(sendView, wait);
  }

  // ============================================================ GUEST

  function lruTouch(map, id) {
    const blob = map.get(id);
    if (!blob) return null;
    map.delete(id);
    map.set(id, blob);
    return blob;
  }

  function forget(map, id, field) {
    const blob = map.get(id);
    if (!blob) return;
    map.delete(id);
    cachedBytes -= blob.size;
    const photo = guestIds.get(id);
    if (photo && photo[field] === blob) photo[field] = null;   // GPU textures already made stay
  }

  function trimCaches() {
    while (hds.size > GUEST_HD) forget(hds, hds.keys().next().value, 'blob');
    while (thumbs.size > GUEST_THUMBS) forget(thumbs, thumbs.keys().next().value, 'thumb');
    while (cachedBytes > GUEST_BYTES && (hds.size || thumbs.size)) {
      if (hds.size) forget(hds, hds.keys().next().value, 'blob');
      else forget(thumbs, thumbs.keys().next().value, 'thumb');
    }
  }

  function dropHd() {
    for (const id of [...hds.keys()]) forget(hds, id, 'blob');
  }

  function cancelAll(tell) {
    for (const [req, job] of inflight) {
      clearTimeout(job.timer);
      if (tell) sendControl(hostId, { t: 'cancel', gen: job.gen, req });
    }
    inflight.clear();
    queue.length = 0;
  }

  function clearGuest() {
    cancelAll(false);
    thumbs.clear();
    hds.clear();
    cachedBytes = 0;
    failed.clear();
    guestIds = new Map();
    remoteAlbums = [];
    guestGen = -1;
    guestMode = '';
    hideNudge();
  }

  // Wipe remote photos while staying in Guest read-only isolation (revocation or channel drop).
  function clearGuestRemote() {
    clearGuest();
    const g = gallery();
    if (g && typeof g.clearRemote === 'function') {
      try { g.clearRemote(); } catch {}
    } else if (g && typeof g.leaveRemote === 'function') {
      try { g.leaveRemote(); } catch {}
    }
  }

  // Complete Guest session teardown ONLY: restore the guest's own untouched local albums.
  function leaveGuestRemote() {
    clearGuest();
    guestMaxGen = -1;
    const g = gallery();
    if (g && typeof g.leaveRemote === 'function') {
      try { g.leaveRemote(); } catch {}
    }
  }

  function pumpGuest() {
    while (inflight.size < MAX_INFLIGHT && queue.length) {
      const job = queue.shift();
      if (!guestIds.has(job.id) || (job.tier === 'hd' ? hds : thumbs).has(job.id)) continue;
      const req = nextReq++;
      if (nextReq > 0xffffffff) nextReq = 1;
      if (!sendControl(hostId, { t: 'get', gen: guestGen, req, id: job.id, tier: job.tier })) {
        queue.length = 0;                   // the channel is gone: a new manifest restarts us
        return;
      }
      const entry = { id: job.id, tier: job.tier, gen: guestGen, recv: null, timer: 0 };
      entry.timer = setTimeout(() => {
        if (inflight.get(req) !== entry) return;
        inflight.delete(req);
        sendControl(hostId, { t: 'cancel', gen: entry.gen, req });
        pumpGuest();
      }, REQUEST_TIMEOUT_MS);
      inflight.set(req, entry);
    }
  }

  // gallery.js / memories.js / album-library.js ask for a picture they want to show.
  function request(id, tier = 'thumb', urgent = false) {
    if (role !== 'guest' || guestGen < 0 || typeof id !== 'string' || !guestIds.has(id)) return false;
    if (tier !== 'thumb' && tier !== 'hd') return false;
    const cache = tier === 'hd' ? hds : thumbs;
    const have = lruTouch(cache, id);
    if (have) {
      const photo = guestIds.get(id);
      const field = tier === 'hd' ? 'blob' : 'thumb';
      if (photo && photo[field] !== have) later(() => applyBlob(id, tier, have));
      return true;
    }
    const key = id + ':' + tier;
    if (failed.has(key)) return false;
    for (const job of inflight.values()) if (job.id === id && job.tier === tier) return true;
    const at = queue.findIndex(job => job.id === id && job.tier === tier);
    if (at >= 0) {
      if (urgent && at > 0) queue.unshift(queue.splice(at, 1)[0]);
      return true;
    }
    if (urgent) queue.unshift({ id, tier });            // the lightbox jumps ahead of wall thumbs
    else queue.push({ id, tier });
    if (queue.length > 400) queue.length = 400;
    pumpGuest();
    return true;
  }

  function applyBlob(id, tier, blob) {
    const g = gallery();
    if (!g || typeof g.applyPhotoBlob !== 'function') return;
    try {
      const result = g.applyPhotoBlob(id, tier, blob);
      if (result && typeof result.catch === 'function') result.catch(() => {});
    } catch {}
  }

  function validManifest(msg) {
    const allowedMode = modeFor(guestAllowed);
    if (!allowedMode) return null;
    if (!Number.isInteger(msg.gen) || msg.gen < 0 || msg.gen <= guestMaxGen
      || (msg.mode !== 'all' && msg.mode !== 'memory')
      || (msg.mode === 'all' && allowedMode !== 'all')
      || !Array.isArray(msg.albums) || msg.albums.length > MAX_ALBUMS) return null;
    const ids = new Map(), list = [];
    let count = 0;
    for (const a of msg.albums) {
      if (!a || typeof a !== 'object' || !Array.isArray(a.photos)) return null;
      const album = {
        name: cleanLine(a.name, 120) || '相册', story: msg.mode === 'all' ? cleanStory(a.story, 2000) : '',
        music: null, typed: {}, wall: {}, _remote: true, photos: [],
      };
      for (const p of a.photos) {
        if (++count > MAX_PHOTOS || !p || typeof p !== 'object' || typeof p.id !== 'string'
          || !ID_RE.test(p.id) || ids.has(p.id)) return null;
        const star = p.star === true;
        if (msg.mode === 'memory' && !star) return null;
        const photo = {
          id: p.id, name: cleanName(p.name) || '照片', caption: cleanLine(p.caption, 200),
          taken: Number.isFinite(p.taken) ? p.taken : null, video: p.video === true, star,
          w: Number.isInteger(p.w) && p.w > 0 && p.w <= 20000 ? p.w : 0,
          h: Number.isInteger(p.h) && p.h > 0 && p.h <= 20000 ? p.h : 0,
          thumb: thumbs.get(p.id) || null, blob: hds.get(p.id) || null, _remote: true,
        };
        const portal = p.video === true ? undefined : validPortal(p.portal);
        const depth = p.video === true || portal ? undefined : validDepth(p.depth);
        if (depth) photo.depth = depth;
        if (portal) {
          photo.portal = portal;
          const aspect = validAspect(p.portalAspect);
          if (aspect) photo.portalAspect = aspect;
        }
        ids.set(p.id, photo);
        album.photos.push(photo);
      }
      if (album.photos.length) list.push(album);
    }
    return { ids, list };
  }

  function onManifest(msg) {
    const parsed = validManifest(msg);
    if (!parsed) return;
    // A new generation: in-flight transfers of the old one are dropped (stale chunks never match).
    cancelAll(true);
    failed.clear();
    for (const id of [...thumbs.keys()]) if (!parsed.ids.has(id)) forget(thumbs, id, 'thumb');
    for (const id of [...hds.keys()]) if (!parsed.ids.has(id)) forget(hds, id, 'blob');
    guestMaxGen = msg.gen;
    guestGen = msg.gen;
    guestMode = msg.mode;
    guestIds = parsed.ids;
    remoteAlbums = parsed.list;
    const g = gallery();
    if (g) {
      try {
        if (root.houseGalleryRemote && root.houseGalleryRemote()) g.updateRemote(remoteAlbums);
        else g.enterRemote(remoteAlbums);
      } catch {}
    }
    // Eagerly fetch door covers, then the starred memory-wall frames.
    for (const album of remoteAlbums) if (album.photos[0]) request(album.photos[0].id, 'thumb');
    for (const album of remoteAlbums) for (const photo of album.photos) if (photo.star) request(photo.id, 'thumb');
  }

  function onBlobHeader(msg) {
    const job = inflight.get(msg.req);
    if (!job || msg.gen !== guestGen || job.gen !== guestGen || job.recv) return;
    const cap = TIERS[job.tier].cap;
    if (!Number.isInteger(msg.size) || msg.size < 4 || msg.size > cap || msg.mime !== 'image/jpeg') {
      finishJob(msg.req, job, true);
      return;
    }
    job.recv = { size: msg.size, buf: new Uint8Array(msg.size), off: 0, next: 0, last: -1 };
  }

  function finishJob(req, job, bad) {
    clearTimeout(job.timer);
    inflight.delete(req);
    if (bad) {
      failed.add(job.id + ':' + job.tier);
      sendControl(hostId, { t: 'cancel', gen: job.gen, req });
    }
    pumpGuest();
  }

  function onChunk(data) {
    if (!(data instanceof ArrayBuffer) || data.byteLength <= HEADER || data.byteLength > HEADER + CHUNK) return;
    const view = new DataView(data);
    const req = view.getUint32(0), seq = view.getUint16(4), last = view.getUint16(6);
    const job = inflight.get(req);
    if (!job || !job.recv || job.gen !== guestGen) return;           // stale or unknown: dropped
    const r = job.recv;
    const len = data.byteLength - HEADER;
    if (seq !== r.next || (r.last >= 0 && last !== r.last) || seq > last || r.off + len > r.size) {
      finishJob(req, job, true);
      return;
    }
    r.last = last;
    r.buf.set(new Uint8Array(data, HEADER), r.off);
    r.off += len;
    r.next++;
    if (seq !== last) return;
    // Complete: must fill the announced size exactly and look like a JPEG.
    if (r.off !== r.size || r.buf[0] !== 0xff || r.buf[1] !== 0xd8) {
      finishJob(req, job, true);
      return;
    }
    finishJob(req, job, false);
    if (!guestIds.has(job.id) || typeof Blob !== 'function') return;
    const blob = new Blob([r.buf], { type: 'image/jpeg' });
    const cache = job.tier === 'hd' ? hds : thumbs;
    const old = cache.get(job.id);
    if (old) cachedBytes -= old.size;
    cache.delete(job.id);
    cache.set(job.id, blob);
    cachedBytes += blob.size;
    trimCaches();
    if (cache.get(job.id) === blob) applyBlob(job.id, job.tier, blob);
  }

  // ------------------------------------------------------------ guest nudge banner

  function hideNudge() {
    if (!nudge) return;
    clearTimeout(nudge.timer);
    try { nudge.el.remove(); } catch {}
    nudge = null;
  }

  function onView(msg) {
    if (msg.gen !== guestGen || guestMode !== 'all' || !guestAllowed.includes(GALLERY)) return;
    const n = net();
    if (n && typeof n.canEnterRoom === 'function' && !n.canEnterRoom(GALLERY)) return;
    const albumIdx = msg.albumIdx, album = remoteAlbums[albumIdx];
    if (!Number.isInteger(albumIdx) || !album) return;
    const photoIdx = Number.isInteger(msg.photoIdx) && msg.photoIdx >= 0 && msg.photoIdx < album.photos.length
      ? msg.photoIdx : -1;
    if (typeof document === 'undefined' || !document.body || !document.createElement) return;
    hideNudge();
    const el = document.createElement('button');
    el.type = 'button';
    el.id = 'photoNudge';
    el.textContent = `📷 房主正在看《${album.name}》· 点我跟去`;   // textContent only
    el.style.cssText = 'position:fixed;left:50%;top:14px;transform:translateX(-50%);z-index:60;'
      + 'padding:8px 16px;border:0;border-radius:999px;background:#fff7e6;color:#4a2e14;'
      + 'font:15px system-ui,sans-serif;box-shadow:0 4px 18px rgba(0,0,0,.25);cursor:pointer;max-width:90vw;'
      + 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
    el.addEventListener('click', event => {
      event.stopPropagation();
      el.blur();
      hideNudge();
      if (role !== 'guest' || remoteAlbums[albumIdx] !== album || typeof travel !== 'function') return;
      const index = remoteAlbums.indexOf(album);
      if (photoIdx >= 0) travel(GALLERY, index, photoIdx);
      else travel(GALLERY, index);
    });
    document.body.appendChild(el);
    nudge = { el, timer: setTimeout(hideNudge, 8000) };
  }

  function guestMessage(peerId, data) {
    if (peerId !== hostId) return;                     // only the host may send photos
    if (typeof data !== 'string') { onChunk(data); return; }
    if (utf8Bytes(data) > MAX_CONTROL) return;
    let msg;
    try { msg = JSON.parse(data); } catch { return; }
    if (!msg || typeof msg !== 'object') return;
    if (msg.t === 'manifest') onManifest(msg);
    else if (msg.t === 'blob') onBlobHeader(msg);
    else if (msg.t === 'err') {
      if (msg.gen !== guestGen) return;
      const job = inflight.get(msg.req);
      if (job) finishJob(msg.req, job, msg.reason !== 'stale' && msg.reason !== 'busy' && msg.reason !== 'aborted');
    } else if (msg.t === 'view') {
      if (msg.gen === guestGen) onView(msg);
    } else if (msg.t === 'revoke') {
      if (Number.isInteger(msg.gen) && msg.gen < guestMaxGen) return;
      if (Number.isInteger(msg.gen)) guestMaxGen = Math.max(guestMaxGen, msg.gen);
      clearGuestRemote();
    }
  }

  let visibilityHooked = false;
  function hookVisibility() {
    if (visibilityHooked || typeof document === 'undefined' || typeof document.addEventListener !== 'function') return;
    visibilityHooked = true;
    document.addEventListener('visibilitychange', () => { if (document.hidden) dropHd(); });
  }

  // ============================================================ lifecycle (called by net.js)

  function onHostSessionStart() {
    onSessionEnd();
    role = 'host';
    hostGen++;
  }

  function onGuestSessionStart(hostPeerId, allowedRooms) {
    onSessionEnd();
    role = 'guest';
    hostId = typeof hostPeerId === 'string' ? hostPeerId : null;
    guestAllowed = Array.isArray(allowedRooms) ? allowedRooms.slice() : [];
    guestMaxGen = -1;
    // Immediately freeze & stash guest's local albums for the whole session before WebRTC connects.
    const g = gallery();
    if (g && typeof g.enterGuestIsolation === 'function') {
      try { g.enterGuestIsolation(); } catch {}
    }
    hookVisibility();
  }

  function onPeerJoined(peerId) {
    if (role === 'host' && typeof peerId === 'string') hostSyncPeer(peerId);
  }

  function onPeerLeft(peerId) {
    if (role === 'host') {
      const st = hostPeers.get(peerId);
      if (!st) return;
      clearTimeout(st.revokeTimer);
      st.queue.length = 0;
      if (st.job) st.job.cancelled = true;
      hostPeers.delete(peerId);
      if (rtc() && typeof rtc().setDataPeer === 'function') rtc().setDataPeer(peerId, false);
    } else if (role === 'guest' && peerId === hostId) {
      clearGuestRemote();
    }
  }

  function onPermissionsChanged(allowedRooms, info) {
    if (role === 'host') {
      hostGen++;
      const peers = info && Array.isArray(info.peers) ? info.peers : [];
      for (const p of peers) if (p && p.role === 'guest' && typeof p.peerId === 'string') hostSyncPeer(p.peerId);
      return;
    }
    if (role !== 'guest') return;
    guestAllowed = Array.isArray(allowedRooms) ? allowedRooms.slice() : [];
    if (!hasPhotoRoom(guestAllowed)) { clearGuestRemote(); return; }
    // Lost 照片厅 but kept 回忆馆: wipe full albums immediately until the host's memory manifest arrives.
    if (guestMode === 'all' && !guestAllowed.includes(GALLERY)) clearGuestRemote();
  }

  function onDataOpen(peerId) {
    if (role === 'host') {
      const st = hostPeers.get(peerId);
      if (!st) { if (rtc()) rtc().setDataPeer(peerId, false); return; }
      st.open = true;
      sendManifest(peerId);
    }
    // Guest: wait for the host's manifest.
  }

  function onDataMessage(peerId, data) {
    if (role === 'host') hostMessage(peerId, data);
    else if (role === 'guest') guestMessage(peerId, data);
  }

  function onDataClose(peerId) {
    if (role === 'host') {
      const st = hostPeers.get(peerId);
      if (!st) return;
      st.open = false;
      st.queue.length = 0;
      if (st.job) st.job.cancelled = true;
    } else if (role === 'guest' && peerId === hostId) {
      clearGuestRemote();
    }
  }

  function onSessionEnd() {
    if (role === 'host') clearHost();
    if (role === 'guest') leaveGuestRemote();
    role = null;
    hostId = null;
    guestAllowed = [];
    guestMaxGen = -1;
  }

  function debug() {
    return {
      role, hostGen, guestGen, guestMaxGen, guestMode, hostPeers: hostPeers.size, encodeCache: encodeCache.size,
      thumbs: thumbs.size, hds: hds.size, cachedBytes, inflight: inflight.size, queued: queue.length,
    };
  }

  root.housePhotoSync = Object.freeze({
    // lifecycle (net.js)
    onHostSessionStart, onGuestSessionStart, onPeerJoined, onPeerLeft, onPermissionsChanged, onLocalRevoke, onSessionEnd,
    // transport (rtc.js via net.js)
    onDataOpen, onDataMessage, onDataClose,
    // gallery hooks
    onHostAlbumsChanged, notifyHostView, request,
    debug,
  });
})();
