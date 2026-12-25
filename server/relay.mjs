import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { constants, readFileSync } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { createWebSocketServer } from './ws-lite.mjs';

const defaultArcadeDir = fileURLToPath(new URL('../arcade/', import.meta.url));
const defaultSiteDir = fileURLToPath(new URL('../site/', import.meta.url));
const defaultDownloadsDir = fileURLToPath(new URL('../downloads/', import.meta.url));
const protocolSource = readFileSync(new URL('../arcade/net-protocol.js', import.meta.url), 'utf8');
const sandbox = { URL };
runInNewContext(protocolSource, sandbox, { filename: 'net-protocol.js' });
const { VERSION, PUBLIC_ROOMS, NEVER_SHARED, LIMITS, EMOTES, validateClientMessage } = sandbox.houseNetProtocol;
// The study's game table: the same rules and table the players' own pages run.
const chessSandbox = {};
runInNewContext(readFileSync(new URL('../arcade/study-chess.js', import.meta.url), 'utf8'), chessSandbox, { filename: 'study-chess.js' });
const chessTable = chessSandbox.houseChess;
const CHESS_ROOM = '日记室';

const MIME_TYPES = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.gif', 'image/gif'],
  ['.webp', 'image/webp'],
  ['.avif', 'image/avif'],
  ['.svg', 'image/svg+xml'],
  ['.ico', 'image/x-icon'],
  ['.woff', 'font/woff'],
  ['.woff2', 'font/woff2'],
  ['.mp3', 'audio/mpeg'],
  ['.m4a', 'audio/mp4'],
  ['.ogg', 'audio/ogg'],
  ['.wav', 'audio/wav'],
  ['.mp4', 'video/mp4'],
  ['.webm', 'video/webm'],
  ['.pdf', 'application/pdf'],
  ['.xml', 'application/xml; charset=utf-8'],
  ['.txt', 'text/plain; charset=utf-8'],
  ['.ttf', 'font/ttf'],
]);

const SITE_ROOT_FILES = new Set(['feed.xml', 'search-index.json', 'robots.txt', 'favicon.svg']);
const SITE_SECTIONS = new Set(['notes', 'toolbox', 'games', 'house', 'about', 'files']);

const DOWNLOAD_MIME = new Map([
  ['.dmg', 'application/octet-stream'],
  ['.exe', 'application/octet-stream'],
  ['.zip', 'application/zip'],
]);

const ASSET_CACHE_EXTS = new Set(['.css', '.js', '.mjs', '.svg', '.ico', '.woff', '.woff2', '.ttf', '.png', '.jpg', '.jpeg', '.webp', '.avif', '.gif']);

function empty(res, status, headers) {
  const out = status >= 400
    ? { 'Content-Type': 'text/plain; charset=utf-8', ...(headers || {}) }
    : headers;
  res.writeHead(status, out);
  res.end();
}

function restrictedSegment(segment) {
  return segment.startsWith('.') || /[\\\x00-\x1f\x7f]/.test(segment);
}

async function sendSafeFile(req, res, baseDir, relative, mimeMap, attachmentName = '') {
  let file;
  try {
    const segments = relative.split('/');
    const mime = mimeMap.get(path.extname(relative).toLowerCase());
    if (!mime || segments.some(segment => !segment || restrictedSegment(segment))) return empty(res, 404);

    const root = await realpath(baseDir);
    const target = await realpath(path.join(root, ...segments));
    const canonical = path.relative(root, target);
    if (!canonical || path.isAbsolute(canonical) || canonical.split(path.sep).some(restrictedSegment)
      || mimeMap.get(path.extname(target).toLowerCase()) !== mime) return empty(res, 404);

    file = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = await file.stat();
    if (!stat.isFile()) return empty(res, 404);
    const ext = path.extname(target).toLowerCase();
    const headers = { 'Content-Type': mime, 'Content-Length': stat.size };
    if (ASSET_CACHE_EXTS.has(ext) && !attachmentName) {
      const etag = `"${stat.size.toString(16)}-${Math.trunc(stat.mtimeMs).toString(16)}"`;
      headers['Cache-Control'] = 'public, max-age=600, stale-while-revalidate=3600';
      headers.ETag = etag;
      if (req.headers['if-none-match'] === etag) {
        res.writeHead(304, { 'Cache-Control': headers['Cache-Control'], ETag: etag });
        return res.end();
      }
    }
    if (attachmentName) headers['Content-Disposition'] = `attachment; filename*=UTF-8''${encodeURIComponent(attachmentName)}`;
    res.writeHead(200, headers);
    if (req.method === 'HEAD') return res.end();
    await pipeline(file.createReadStream(), res);
  } catch {
    if (!res.headersSent) empty(res, 404);
    else res.destroy();
  } finally {
    await file?.close().catch(() => {});
  }
}

async function serveStatic(req, res, arcadeDir, siteDir = defaultSiteDir, downloadsDir = defaultDownloadsDir) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET' && req.method !== 'HEAD') return empty(res, 405, { Allow: 'GET, HEAD' });

  const question = req.url.indexOf('?');
  const pathname = question < 0 ? req.url : req.url.slice(0, question);
  const query = question < 0 ? '' : req.url.slice(question + 1);
  if (pathname === '/') {
    if (/(?:^|&)(?:room|invite)=/.test(query)) {
      return empty(res, 302, { Location: '/arcade/' + req.url.slice(question) });
    }
    return sendSafeFile(req, res, siteDir, 'index.html', MIME_TYPES);
  }
  if (pathname === '/healthz') {
    const body = '{"ok":true}';
    res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
    return res.end(req.method === 'HEAD' ? undefined : body);
  }
  if (pathname.length > 1 && SITE_ROOT_FILES.has(pathname.slice(1))) {
    return sendSafeFile(req, res, siteDir, pathname.slice(1), MIME_TYPES);
  }
  if (pathname.startsWith('/site/')) {
    let relative;
    try { relative = decodeURIComponent(pathname.slice('/site/'.length)).replace(/\/+$/, '') || 'index.html'; }
    catch { return empty(res, 404); }
    const lastSeg = relative.slice(relative.lastIndexOf('/') + 1);
    if (!path.extname(lastSeg)) relative += '/index.html';
    return sendSafeFile(req, res, siteDir, relative, MIME_TYPES);
  }
  const trimmed = pathname.slice(1);
  const firstSlash = trimmed.indexOf('/');
  const firstSeg = firstSlash < 0 ? trimmed : trimmed.slice(0, firstSlash);
  if (SITE_SECTIONS.has(firstSeg)) {
    let relative;
    try { relative = decodeURIComponent(trimmed).replace(/\/+$/, ''); }
    catch { return empty(res, 404); }
    if (!relative) return empty(res, 404);
    const lastSeg = relative.slice(relative.lastIndexOf('/') + 1);
    if (!path.extname(lastSeg)) {
      if (firstSeg === 'games' && firstSlash > 0 && !pathname.endsWith('/')) {
        return empty(res, 302, { Location: pathname + '/' + (question < 0 ? '' : req.url.slice(question)) });
      }
      relative += '/index.html';
    }
    return sendSafeFile(req, res, siteDir, relative, MIME_TYPES);
  }
  if (pathname.startsWith('/downloads/')) {
    let relative;
    try { relative = decodeURIComponent(pathname.slice('/downloads/'.length)); }
    catch { return empty(res, 404); }
    if (!relative || relative.includes('/')) return empty(res, 404);
    return sendSafeFile(req, res, downloadsDir, relative, DOWNLOAD_MIME, relative);
  }
  if (!pathname.startsWith('/arcade/')) return empty(res, 404);
  let relative;
  try { relative = decodeURIComponent(pathname.slice('/arcade/'.length)) || 'index.html'; }
  catch { return empty(res, 404); }
  return sendSafeFile(req, res, arcadeDir, relative, MIME_TYPES);
}

export function mintTurnCredentials({ peerId, expiresAt, turnSecret, turnUrls }) {
  if (!turnSecret || typeof turnSecret !== 'string' || /^CHANGE_ME/i.test(turnSecret)
    || !Array.isArray(turnUrls) || !turnUrls.length) {
    return { iceServers: [], relayOnlyDefault: false, expiresAt };
  }
  const username = Math.floor(expiresAt / 1000) + ':' + peerId;
  const credential = createHmac('sha1', turnSecret).update(username).digest('base64');
  return { iceServers: [{ urls: turnUrls, username, credential }], relayOnlyDefault: true, expiresAt };
}

function hex(bytes) {
  return randomBytes(bytes).toString('hex');
}

function send(ws, type, fields) {
  ws.sendJson({ v: VERSION, type, ...fields });
}

function broadcast(room, type, fields, except) {
  for (const { ws } of room.peers.values()) {
    if (ws !== except) send(ws, type, fields);
  }
}

function broadcastRoomAllowed(room, requiredRoom, type, fields, except) {
  for (const other of room.peers.values()) {
    if (other.ws === except) continue;
    if (other.info.role === 'host' || other.allowedRooms.includes(requiredRoom)) {
      send(other.ws, type, fields);
    }
  }
}

// Only this peer ever learns `token`; it lets them take their slot back after a dropped connection.
function makePeer(ws, peerId, role, allowedRooms, { name, shirt }) {
  return {
    ws, allowedRooms, token: hex(24), offline: false, graceTimer: null, heldSeat: null,
    presenceBucket: { tokens: 6, last: performance.now() },
    pianoBucket: { tokens: 40, last: performance.now() },
    hatBucket: { tokens: 12, last: performance.now() },
    catBucket: { tokens: 8, last: performance.now() },
    chessBucket: { tokens: 12, last: performance.now() },
    probeBucket: { tokens: 1, last: performance.now() },
    chatTimes: [], emoteTimes: [], tableTimes: [], arenaTimes: [], seatTimes: [], petTimes: [], roomsTimes: [], jukeboxTimes: [], lastSeq: 0,
    info: {
      peerId, name, shirt, role, room: PUBLIC_ROOMS[0], sub: -1, x: 0, z: 0, lv: 0, yaw: 0, moving: false, seatId: null, ps: 0, pn: 0, y: 0,
      mic: false, speaking: false, sharing: false, radio: false, musicSharing: false, musicStreamId: '',
      musicTrackId: '', boombox: false,
    },
  };
}

const FAST_GAMES = new Set(['starlight-arena', 'sunset-circuit', 'fire-ice', 'splash-dash']);

// Every pair of players negotiates on its own, so one player talks to up to six friends at once: a microphone, the
// hall's music and a film started together are three offers to each, plus the answers to theirs. A dropped one
// leaves that pair silent.
const RTC_SDP_RATE = { perSec: 12, burst: 48 }, RTC_ICE_RATE = { perSec: 120, burst: 240 };

function takeRateSlot(times, now, max = 5, windowMs = 5000) {
  while (times.length && now - times[0] >= windowMs) times.shift();
  if (times.length >= max) return false;
  times.push(now);
  return true;
}

function takeToken(bucket, now, ratePerSec, burst) {
  const dt = Math.max(0, (now - bucket.last) / 1000);
  bucket.last = now;
  bucket.tokens = Math.min(burst, bucket.tokens + dt * ratePerSec);
  if (bucket.tokens < 1) return false;
  bucket.tokens -= 1;
  return true;
}

function visiblePeerInfo(targetPeer, viewerPeer) {
  const info = targetPeer.info;
  if (viewerPeer.info.role === 'host' || viewerPeer.allowedRooms.includes(info.room)) return info;
  // Redact host's location and orientation when inside a room not open to this guest.
  return { ...info, room: '', sub: -1, x: 0, z: 0, lv: 0, yaw: 0, moving: false, seatId: null, ps: 0, pn: 0, y: 0, hat: 0 };
}

// One peer's current position, as each other peer is allowed to see it.
function broadcastPresence(room, target) {
  const { peerId } = target.info;
  const serverTime = Date.now();
  for (const other of room.peers.values()) {
    if (other === target) continue;
    const visible = visiblePeerInfo(target, other);
    send(other.ws, 'peer_presence', {
      peerId, seq: target.lastSeq, room: visible.room, sub: visible.sub, x: visible.x, z: visible.z, lv: visible.lv === 1 ? 1 : 0,
      yaw: visible.yaw, moving: visible.moving, seatId: visible.seatId, ps: visible.ps, pn: visible.pn, y: visible.y || 0, serverTime,
      ...(visible.hat ? { hat: visible.hat } : {}),
    });
  }
}

export function createRelayServer({
  arcadeDir = defaultArcadeDir,
  host = '127.0.0.1',
  port = 8790,
  turnSecret, turnUrls,
  hostPasscode = '',
  inviteTtlMs = 2 * 3600 * 1000,
  maxRooms = 16,
  heartbeatMs = 25_000,
  joinTimeoutMs = 10_000,
  reconnectGraceMs = 300_000,
} = {}) {
  const bindHost = host || '127.0.0.1';
  const root = path.resolve(arcadeDir);
  const rooms = new Map();
  const createRoomByIp = new Map();
  const sockets = createWebSocketServer();
  const server = createServer((req, res) => void serveStatic(req, res, root));
  const sessions = new Map();
  let shutdown;
  let stopping = false;
  const heartbeat = heartbeatMs > 0 ? setInterval(() => {
    for (const [ws, session] of sessions) {
      if (!ws.isOpen()) continue;
      if (session.awaitingPong) {
        session.missedPongs = (session.missedPongs || 0) + 1;
        if (session.missedPongs >= 3) {
          ws.close(1001, 'Heartbeat timeout');
          continue;
        }
      }
      session.awaitingPong = true;
      ws.ping();
    }
  }, heartbeatMs) : null;
  heartbeat?.unref();

  function allowCreateRoom(ip) {
    const now = Date.now();
    const list = createRoomByIp.get(ip) || [];
    while (list.length && now - list[0] >= 600_000) list.shift();
    if (list.length >= 12) return false;
    list.push(now);
    if (!createRoomByIp.has(ip) && createRoomByIp.size >= 512) {
      createRoomByIp.delete(createRoomByIp.keys().next().value);
    }
    createRoomByIp.set(ip, list);
    return true;
  }

  const requiredPassHash = hostPasscode && typeof hostPasscode === 'string' && hostPasscode.trim()
    ? createHash('sha256').update(hostPasscode.trim()).digest()
    : null;

  function createRoom(ws, session, msg) {
    if (!allowCreateRoom(session.ip)) {
      send(ws, 'error', { reason: 'room_limit' });
      return;
    }
    if (requiredPassHash) {
      const candidate = typeof msg.passcode === 'string' ? msg.passcode.trim() : '';
      const candHash = createHash('sha256').update(candidate).digest();
      if (!candidate || !timingSafeEqual(candHash, requiredPassHash)) {
        send(ws, 'error', { reason: 'invalid_passcode' });
        return;
      }
    }
    if (rooms.size >= maxRooms) {
      send(ws, 'error', { reason: 'room_limit' });
      return;
    }
    let roomId = hex(8);
    while (rooms.has(roomId)) roomId = hex(8);
    const inviteCode = hex(16);
    const peerId = 'host-' + hex(4);
    const expiresAt = Date.now() + inviteTtlMs;
    const peer = makePeer(ws, peerId, 'host', msg.allowedRooms, msg);
    const room = {
      roomId, inviteCode, expiresAt, host: peer, locked: false, allowedRooms: msg.allowedRooms,
      peers: new Map([[peerId, peer]]), pending: new Map(), seats: {},
      cinema: { mode: 'none', src: '', title: '', playing: false, pos: 0, rate: 1, revision: 0, serverTime: Date.now() },
      webroom: { url: '', title: '', revision: 0, serverTime: Date.now() },
      chess: chessTable.createTable(),   // the study's 象棋 / 五子棋 table
      xmasSanta: null,                   // { gifts, opened: [ids] } while the host's Santa gifts are out
      tableHosts: {},                    // game -> { hostId, players: Set<peerId> }, in order of arrival
      cinemaSharedControl: true,         // may guests work the cinema remote
      jukeboxQueue: [],                  // song requests waiting for the host, oldest first
      stereo: { source: 'none', url: '', title: '', artist: '', playing: false, pos: 0, dur: 0, rate: 1, lyricWindow: [], lyricActive: -1, revision: 0, serverTime: Date.now() },
    };
    rooms.set(roomId, room);
    Object.assign(session, { room, peer });
    sendRoomCreated(room);
  }

  // TURN credentials outlive the invite when a long evening is resumed.
  const rtcConfigFor = (room, peerId, resumed) => mintTurnCredentials({ peerId, turnSecret, turnUrls,
    expiresAt: resumed ? Math.max(room.expiresAt, Date.now() + 3600_000) : room.expiresAt });

  function sendRoomCreated(room, resumed = false) {
    const { ws, token, info: { peerId } } = room.host;
    send(ws, 'room_created', {
      rtcConfig: rtcConfigFor(room, peerId, resumed),
      roomId: room.roomId, inviteCode: room.inviteCode, peerId, expiresAt: room.expiresAt, allowedRooms: room.allowedRooms,
      seats: room.seats, cinema: room.cinema, webroom: room.webroom, stereo: room.stereo,
      chess: chessFor(room, room.host),
      tableHosts: tableHostMap(room), cinemaSharedControl: room.cinemaSharedControl, jukeboxQueue: room.jukeboxQueue,
      reconnectToken: token, reconnectGraceMs,
      ...(resumed && { resumed: true, locked: room.locked, serverTime: Date.now(),
        peers: [...room.peers.values()].filter(p => p !== room.host && !p.offline).map(p => ({ ...p.info, allowedRooms: p.allowedRooms })) }),
    });
  }

  function sendWelcome(room, peer, resumed = false) {
    const { peerId } = peer.info;
    send(peer.ws, 'welcome', {
      rtcConfig: rtcConfigFor(room, peerId, resumed),
      peerId, roomId: room.roomId, role: 'guest', hostName: room.host.info.name,
      allowedRooms: peer.allowedRooms,
      peers: [...room.peers.values()].filter(p => p !== peer && !p.offline).map(p => visiblePeerInfo(p, peer)),
      seats: room.seats, cinema: room.cinema,
      webroom: peer.allowedRooms.includes('网络房') ? room.webroom : null,
      chess: chessFor(room, peer),
      stereo: room.stereo, jukeboxQueue: room.jukeboxQueue,
      tableHosts: tableHostMap(room), cinemaSharedControl: room.cinemaSharedControl,
      xmasSanta: peer.allowedRooms.includes('大厅') ? room.xmasSanta : null,
      serverTime: Date.now(),
      reconnectToken: peer.token, reconnectGraceMs,
      ...(resumed && { resumed: true, hostOffline: room.host.offline }),
    });
  }

  // Only the host learns which rooms this guest may enter (it gates P2P photo sharing).
  function announceJoin(room, peer, resumed = false) {
    for (const other of room.peers.values()) {
      if (other === peer) continue;
      send(other.ws, 'peer_joined', { peer: visiblePeerInfo(peer, other), ...(resumed && { resumed: true }),
        ...(other === room.host && { allowedRooms: peer.allowedRooms }) });
    }
  }

  function rejectGuest(ws, reason) {
    send(ws, 'denied', { reason });
    ws.close();
  }

  function knock(ws, session, msg) {
    const room = rooms.get(msg.roomId);
    if (!room || room.locked || Date.now() >= room.expiresAt
      || msg.inviteCode.length !== room.inviteCode.length
      || !timingSafeEqual(Buffer.from(msg.inviteCode, 'hex'), Buffer.from(room.inviteCode, 'hex'))) {
      rejectGuest(ws, 'room_unavailable');
      return;
    }
    if (room.peers.size >= 1 + LIMITS.maxRoomGuests || room.pending.size >= LIMITS.maxRoomGuests) {
      rejectGuest(ws, 'room_full');
      return;
    }
    let knockId = hex(8);
    while (room.pending.has(knockId)) knockId = hex(8);
    room.pending.set(knockId, { ws, session, name: msg.name, shirt: msg.shirt });
    Object.assign(session, { room, knockId });
    send(ws, 'knocking', { knockId, roomId: room.roomId });
    send(room.host.ws, 'knock_request', { knockId, name: msg.name, shirt: msg.shirt });
  }

  function resolveKnock(room, knockId, reason, allowedRooms) {
    const pending = room.pending.get(knockId);
    if (!pending) return;
    room.pending.delete(knockId);
    const { ws, session } = pending;
    if (!ws.isOpen()) return;
    if (reason) return rejectGuest(ws, reason);
    if (Date.now() >= room.expiresAt) return rejectGuest(ws, 'invite_expired');
    if (room.peers.size >= 1 + LIMITS.maxRoomGuests) return rejectGuest(ws, 'room_full');

    let peerId = 'guest-' + hex(4);
    while (room.peers.has(peerId)) peerId = 'guest-' + hex(4);
    const peer = makePeer(ws, peerId, 'guest', allowedRooms ?? room.allowedRooms, pending);
    session.knockId = undefined;
    session.peer = peer;
    room.peers.set(peerId, peer);
    sendWelcome(room, peer);
    announceJoin(room, peer);
  }

  // Whoever stops working the cinema: a film stays up for the others, a live picture ends with its sender.
  function releaseCinema(room, peerId, except) {
    if (room.cinema.controllerId !== peerId) return;
    room.cinema = { ...room.cinema, controllerId: '', controllerName: '', revision: room.cinema.revision + 1,
      ...(room.cinema.mode === 'live' && { mode: 'none', src: '', title: '', playing: false, pos: 0, rate: 1, forced: false, serverTime: Date.now() }) };
    broadcast(room, 'cinema_sync', { cinema: room.cinema }, except);
  }
  // A guest may put their own picture on the cinema's screen only while standing in the cinema.
  const mayStream = (room, peer) => room.cinemaSharedControl && peer.allowedRooms.includes('影院') && peer.info.room === '影院';

  function clearSeat(room, peer) {
    const { seatId, peerId } = peer.info;
    if (seatId === null || room.seats[seatId] !== peerId) return false;
    delete room.seats[seatId];
    peer.info.seatId = null;
    return true;
  }

  // The study's game table, only ever told to those the study is open to (the host too: closed means closed).
  const chessFor = (room, peer) => (peer.allowedRooms.includes(CHESS_ROOM) ? chessTable.snapshot(room.chess) : null);
  function broadcastChess(room, except) {
    const chess = chessTable.snapshot(room.chess);
    for (const other of room.peers.values()) {
      if (other.ws !== except && other.allowedRooms.includes(CHESS_ROOM)) send(other.ws, 'chess_state', { chess });
    }
  }
  function leaveChess(room, peerId, except) {
    if (chessTable.act(room.chess, peerId, { op: 'stand' }).ok) broadcastChess(room, except);
  }

  // The first to sit down at a game runs its table; when they go, the next in line takes over.
  function tableHostMap(room) {
    return Object.fromEntries(Object.entries(room.tableHosts).map(([game, table]) => [game, table.hostId]));
  }
  function tableEnter(room, peerId, game) {
    const table = room.tableHosts[game];
    if (table) return void table.players.add(peerId);
    room.tableHosts[game] = { hostId: peerId, players: new Set([peerId]) };
    broadcast(room, 'table_host', { game, hostId: peerId });
  }
  function tableLeave(room, peerId, game) {
    const table = room.tableHosts[game];
    if (!table || !table.players.delete(peerId) || table.hostId !== peerId) return;
    const next = table.players.values().next().value ?? null;
    if (next === null) delete room.tableHosts[game];
    else table.hostId = next;
    broadcast(room, 'table_host', { game, hostId: next });
  }

  function removeGuest(room, peer, kicked = false) {
    const { peerId } = peer.info;
    if (!room.peers.delete(peerId)) return;
    clearTimeout(peer.graceTimer);
    if (clearSeat(room, peer)) broadcast(room, 'seat_update', { seats: room.seats });
    leaveChess(room, peerId, peer.ws);
    for (const game of Object.keys(room.tableHosts)) tableLeave(room, peerId, game);
    releaseCinema(room, peerId, peer.ws);
    if (kicked) {
      send(peer.ws, 'kicked');
      peer.ws.close();
    }
    broadcast(room, 'peer_left', { peerId });
  }

  function closeRoom(room) {
    if (rooms.get(room.roomId) !== room) return;
    rooms.delete(room.roomId);
    for (const member of room.peers.values()) clearTimeout(member.graceTimer);
    const notify = ({ ws }) => {
      if (ws === room.host.ws) return;
      send(ws, 'room_closed', { reason: 'host_left' });
      ws.close();
    };
    for (const member of room.peers.values()) notify(member);
    for (const pending of room.pending.values()) notify(pending);
  }

  // A socket that ended with a normal close was meant to end (an explicit leave, or a client too old to come
  // back). Anything else - a lost network, a refreshed page, a missed heartbeat - keeps its slot for a while.
  const meantToLeave = (session, code) => stopping || !(reconnectGraceMs > 0) || session.final || code === 1000 || code === 1005;

  function disconnect(session, code = 1000) {
    const { room, peer, knockId } = session;
    if (!room || rooms.get(room.roomId) !== room) return;
    if (knockId) room.pending.delete(knockId);
    // A socket that was already replaced by a reconnect says nothing about its peer any more.
    if (!peer || peer.ws !== session.ws || room.peers.get(peer.info.peerId) !== peer) return;
    if (!meantToLeave(session, code)) return holdSlot(room, peer);
    if (peer === room.host) closeRoom(room);
    else removeGuest(room, peer);
  }

  // Offline: the others see the peer go (clients that know no better treat it as leaving), but the name, the
  // open rooms and the cinema seat stay theirs until the grace period is over.
  function holdSlot(room, peer) {
    const { info } = peer, { peerId } = info, host = peer === room.host;
    peer.offline = true;
    peer.heldSeat = info.seatId;
    Object.assign(info, { moving: false, mic: false, speaking: false, sharing: false, radio: false,
      musicSharing: false, musicStreamId: '', musicTrackId: '', boombox: false });
    if (clearSeat(room, peer)) broadcast(room, 'seat_update', { seats: room.seats }, peer.ws);
    leaveChess(room, peerId, peer.ws);
    for (const game of Object.keys(room.tableHosts)) tableLeave(room, peerId, game);
    releaseCinema(room, peerId, peer.ws);
    if (host) broadcast(room, 'host_offline', { peerId, graceMs: reconnectGraceMs }, peer.ws);
    else {
      broadcast(room, 'peer_disconnected', { peerId, graceMs: reconnectGraceMs }, peer.ws);
      broadcast(room, 'peer_left', { peerId, offline: true }, peer.ws);
    }
    clearTimeout(peer.graceTimer);
    peer.graceTimer = setTimeout(() => {
      if (!peer.offline || rooms.get(room.roomId) !== room) return;
      if (host) closeRoom(room);
      else removeGuest(room, peer);
    }, reconnectGraceMs);
    peer.graceTimer.unref();
  }

  function reconnect(ws, session, msg) {
    const room = rooms.get(msg.roomId), peer = room?.peers.get(msg.peerId);
    const given = Buffer.from(msg.reconnectToken, 'hex'), token = Buffer.from(peer ? peer.token : hex(24), 'hex');
    if (given.length !== token.length || !timingSafeEqual(given, token) || !peer) {
      send(ws, 'reconnect_failed', { reason: 'session_expired' });
      ws.close();
      return;
    }
    // The old socket may still look alive from here: retire it the same way first.
    const old = peer.ws;
    if (!peer.offline) holdSlot(room, peer);
    clearTimeout(peer.graceTimer);
    peer.graceTimer = null;
    peer.ws = ws;
    peer.offline = false;
    old.close(4001, 'Replaced');
    Object.assign(session, { room, peer });
    const { info } = peer, seat = peer.heldSeat;
    peer.heldSeat = null;
    if (seat !== null && !room.seats[seat]) {
      room.seats[seat] = info.peerId;
      info.seatId = seat;
    }
    if (peer === room.host) {
      sendRoomCreated(room, true);
      for (const other of room.peers.values()) {
        if (other !== peer) send(other.ws, 'host_reconnected', { peerId: info.peerId, peer: visiblePeerInfo(peer, other) });
      }
      for (const [knockId, { name, shirt }] of room.pending) send(ws, 'knock_request', { knockId, name, shirt });
    } else {
      sendWelcome(room, peer, true);
      announceJoin(room, peer, true);
    }
    if (info.seatId !== null) broadcast(room, 'seat_update', { seats: room.seats }, ws);
  }

  function receive(ws, session, message) {
    // Any incoming frame proves the socket is alive, even if WebKit delayed a WS control pong in the background.
    session.awaitingPong = false;
    session.missedPongs = 0;
    let raw;
    try {
      raw = JSON.parse(message);
    } catch {
      raw = null; // Malformed frames still count against the general limit.
    }
    const now = performance.now();
    const isAdmitted = !!(session.peer && session.room && session.room.peers.has(session.peer.info.peerId));
    if (isAdmitted && raw?.type === 'rtc_ice') {
      if (!takeToken(session.rtcBucket, now, RTC_ICE_RATE.perSec, RTC_ICE_RATE.burst)) return;
    } else if (isAdmitted && (raw?.type === 'rtc_offer' || raw?.type === 'rtc_answer')) {
      if (!takeToken(session.rtcSdpBucket, now, RTC_SDP_RATE.perSec, RTC_SDP_RATE.burst)) return;
    } else if (isAdmitted && raw?.type === 'piano_note') {
      if (!takeToken(session.peer.pianoBucket, now, 25, 40)) return;
    } else if (isAdmitted && raw?.type === 'xmas_hat') {
      if (!takeToken(session.peer.hatBucket, now, 6, 12)) return;
    } else if (isAdmitted && raw?.type === 'cat_state') {
      if (!takeToken(session.peer.catBucket, now, 6, 8)) return;
    } else if (isAdmitted && raw?.type === 'chess_action') {
      if (!takeToken(session.peer.chessBucket, now, 6, 12)) return;
    } else if (isAdmitted && raw?.type === 'table_msg') {
      // Its own bucket: excess is dropped, never a disconnect. The shooter and the racer need 20 Hz and share
      // one allowance, so having both open cannot double it; the table games do not need it.
      const fast = FAST_GAMES.has(raw.game);
      if (!takeRateSlot(fast ? session.peer.arenaTimes : session.peer.tableTimes, now, fast ? 40 : 12, 2000)) return;
    } else if (!takeToken(session.msgBucket, now, 30, 60)) {
      session.final = true;                            // thrown out, not dropped: nothing is held
      ws.close(1008, 'Rate limit exceeded');
      return;
    }
    const { ok, msg } = validateClientMessage(raw);
    if (!ok) return;
    if (msg.type === 'ping') {
      if (msg.ts === undefined) return send(ws, 'pong', { t0: msg.t0, serverTime: Date.now() });
      // Round-trip probes: one a second per admitted client, the rest go unanswered.
      if (session.peer && takeToken(session.peer.probeBucket, now, 1, 1)) {
        send(ws, 'pong', { ts: msg.ts, serverTime: Date.now() });
      }
      return;
    }
    const { room, peer } = session;
    if (!room) {
      if (msg.type === 'create_room') {
        clearTimeout(session.joinTimer);
        createRoom(ws, session, msg);
      }
      if (msg.type === 'knock') {
        clearTimeout(session.joinTimer);
        knock(ws, session, msg);
      }
      if (msg.type === 'reconnect') {
        clearTimeout(session.joinTimer);
        reconnect(ws, session, msg);
      }
      return;
    }
    if (msg.type === 'leave') {
      session.final = true;
      disconnect(session);
      ws.close();
      return;
    }
    if (!peer || !room.peers.has(peer.info.peerId) || !rooms.has(room.roomId)) return;
    const isHost = peer === room.host;
    const { peerId, name } = peer.info;

    switch (msg.type) {
      case 'rtc_offer':
      case 'rtc_answer':
      case 'rtc_ice': {
        const target = room.peers.get(msg.to);
        if (!target || msg.to === peerId) break;
        const payload = msg.type === 'rtc_ice' ? { cands: msg.cands } : { sdp: msg.sdp };
        send(target.ws, msg.type, { from: peerId, ...payload });
        break;
      }
      case 'table_enter': {
        tableEnter(room, peerId, msg.game);
        // The newcomer is always told who runs the table, changed or not.
        send(ws, 'table_host', { game: msg.game, hostId: room.tableHosts[msg.game].hostId });
        break;
      }
      case 'table_leave':
        tableLeave(room, peerId, msg.game);
        break;
      case 'table_msg': {
        tableEnter(room, peerId, msg.game);
        // Identity comes from the session record only. Payloads are never logged.
        const envelope = {
          game: msg.game, from: peerId, name, shirt: peer.info.shirt,
          isHost: peerId === room.tableHosts[msg.game].hostId, payload: msg.payload, ts: Date.now(),
        };
        if (msg.to === null) {
          broadcast(room, 'table_msg', envelope, ws);
          break;
        }
        // A private message with an unknown target is dropped: falling back to broadcast would leak a hand.
        const target = room.peers.get(msg.to);
        if (target && target !== peer) send(target.ws, 'table_msg', envelope);
        break;
      }
      case 'rtc_state': {
        const state = { mic: msg.mic, speaking: msg.speaking, sharing: msg.sharing && (isHost || mayStream(room, peer)), radio: msg.radio,
          musicSharing: isHost && !!msg.musicSharing, musicStreamId: isHost && msg.musicSharing ? msg.musicStreamId : '',
          musicTrackId: isHost && msg.musicSharing ? msg.musicTrackId : '', boombox: isHost && !!msg.musicSharing && msg.boombox === true };
        Object.assign(peer.info, state);
        broadcast(room, 'peer_rtc_state', { peerId, ...state }, ws);
        break;
      }
      case 'piano_note':
        if (peer.info.room !== '音乐室' || !peer.allowedRooms.includes('音乐室')) break;
        broadcastRoomAllowed(room, '音乐室', 'piano_note', {
          peerId, name, shirt: peer.info.shirt, key: msg.key, vel: msg.vel, serverTime: Date.now(),
        }, ws);
        break;
      case 'chess_action': {
        if (!peer.allowedRooms.includes(CHESS_ROOM)) break;
        const { v, type, ...action } = msg;
        // Everyone in the study hears of it, the player too; a refused action only puts its own sender right.
        if (peer.info.room === CHESS_ROOM && chessTable.act(room.chess, peerId, action).ok) broadcastChess(room);
        else send(ws, 'chess_state', { chess: chessTable.snapshot(room.chess) });
        break;
      }
      case 'xmas_hat': {
        const { v, type, ...hat } = msg;
        if (msg.kind === 'santa' || msg.kind === 'reset') {      // the host's ceremony only
          if (!isHost) break;
          room.xmasSanta = msg.kind === 'santa' && msg.gifts.length ? { gifts: msg.gifts, opened: [] } : null;
          broadcastRoomAllowed(room, '大厅', 'xmas_hat', { ...hat, peerId, name }, ws);
          break;
        }
        if (NEVER_SHARED.includes(msg.room) || !peer.allowedRooms.includes(msg.room)) break;
        if (msg.kind === 'unbox') {                              // each box opens once; the first press wins
          const record = room.xmasSanta;
          if (!record?.gifts.some(g => g.id === msg.boxId) || record.opened.includes(msg.boxId)) break;
          record.opened.push(msg.boxId);
        }
        broadcastRoomAllowed(room, msg.room, 'xmas_hat', { ...hat, peerId, name }, ws);
        break;
      }
      case 'cat_state': {
        if (!isHost) break;
        const { v, type, ...cat } = msg;
        for (const other of room.peers.values()) {
          if (other === peer) continue;
          // A guest who may not see that room only learns that the cat is not theirs to follow.
          const visible = cat.room && other.allowedRooms.includes(cat.room);
          send(other.ws, 'cat_state', visible ? cat : { room: '', x: 0, z: 0, y: 0, face: 0, petting: false });
        }
        break;
      }
      case 'pet_cat':
        if (msg.room !== peer.info.room || !peer.allowedRooms.includes(msg.room)
          || !takeRateSlot(peer.petTimes, now, 3, 5000)) break;
        broadcastRoomAllowed(room, msg.room, 'pet_cat', { peerId, name, room: msg.room, ts: Date.now() }, ws);
        break;
      case 'admit':
        if (isHost) resolveKnock(room, msg.knockId, undefined, msg.allowedRooms);
        break;
      case 'deny':
        if (isHost) resolveKnock(room, msg.knockId, 'host_denied');
        break;
      case 'kick': {
        const target = room.peers.get(msg.peerId);
        if (isHost && target && target !== room.host) removeGuest(room, target, true);
        break;
      }
      case 'lock_room':
        if (!isHost) break;
        room.locked = msg.locked;
        if (room.locked) {
          for (const id of room.pending.keys()) resolveKnock(room, id, 'room_locked');
        }
        broadcast(room, 'room_locked', { locked: room.locked });
        break;
      case 'presence': {
        if (!isHost && !peer.allowedRooms.includes(msg.room)) break;
        // 20 Hz walking with a little over, so a start or stop sent at once still fits.
        if (!takeToken(peer.presenceBucket, performance.now(), 25, 6)) break;
        const { room: roomName, x, z, yaw, moving, seq } = msg;
        // 'lv' (0 = ground floor / town, 1 = upper gallery) only means something in the hall.
        const lv = roomName === '大厅' && msg.lv === 1 ? 1 : 0;
        // 'sub' (the open album) only means something inside the photo gallery.
        const sub = roomName === '照片厅' ? msg.sub : -1;
        Object.assign(peer.info, { room: roomName, sub, x, z, lv, yaw, moving, ps: msg.ps, pn: msg.pn, y: msg.y, hat: msg.hat || 0 });
        peer.lastSeq = seq;
        broadcastPresence(room, peer);
        if (roomName !== CHESS_ROOM) leaveChess(room, peerId);
        // A guest's live picture does not outstay their visit to the cinema.
        if (!isHost && roomName !== '影院' && room.cinema.mode === 'live') releaseCinema(room, peerId);
        break;
      }
      case 'update_rooms': {
        // Host-only live toggle of optional rooms (validated list, never 日记室 / 编程室).
        if (!isHost) break;
        const prevRoom = room.allowedRooms;
        const next = msg.allowedRooms;
        const isPureRevoke = next.every(r => prevRoom.includes(r));
        const peerRoomsMap = () => {
          const m = {};
          for (const o of room.peers.values()) if (o !== room.host) m[o.info.peerId] = o.allowedRooms;
          return m;
        };
        // Never rate-limit pure privacy revocations; if an addition hits the cap, snap host UI back.
        if (!isPureRevoke && !takeRateSlot(peer.roomsTimes, performance.now(), 6, 5000)) {
          send(ws, 'rooms_updated', { allowedRooms: prevRoom, peerRooms: peerRoomsMap() });
          break;
        }
        const added = next.filter(r => !prevRoom.includes(r));
        const removed = prevRoom.filter(r => !next.includes(r));
        room.allowedRooms = next;
        peer.allowedRooms = next;
        const moved = [];
        for (const other of room.peers.values()) {
          if (other === room.host) continue;
          // Preserve per-guest admission restrictions: only apply added/removed deltas, never broaden
          // an unrelated room that this guest was explicitly denied at admission.
          const updated = next.filter(r => PUBLIC_ROOMS.includes(r)
            || (!removed.includes(r) && (other.allowedRooms.includes(r) || added.includes(r))));
          other.allowedRooms = updated;
          if (!updated.includes(other.info.room)) {
            Object.assign(other.info, { room: PUBLIC_ROOMS[0], sub: -1, x: 0, z: 0, y: 0, lv: 0, moving: false });
            moved.push(other);
          }
        }
        // Send each peer its own authoritative effective list; send host the room list + per-peer map.
        send(ws, 'rooms_updated', { allowedRooms: next, peerRooms: peerRoomsMap() });
        for (const other of room.peers.values()) {
          if (other === room.host) continue;
          send(other.ws, 'rooms_updated', { allowedRooms: other.allowedRooms });
        }
        for (const other of moved) broadcastPresence(room, other);
        // Guests see (or stop seeing) the host in rooms that just opened or closed.
        broadcastPresence(room, room.host);
        if (next.includes('网络房') && room.webroom.url) {
          broadcastRoomAllowed(room, '网络房', 'webroom_sync', { webroom: room.webroom }, ws);
        }
        // Whoever the study closed on leaves its game table; whoever it opened to sees the board at once.
        for (const other of room.peers.values()) {
          if (!other.allowedRooms.includes(CHESS_ROOM)) chessTable.act(room.chess, other.info.peerId, { op: 'stand' });
        }
        if (added.includes(CHESS_ROOM) || removed.includes(CHESS_ROOM)) broadcastChess(room);
        break;
      }
      case 'claim_seat': {
        if (!takeRateSlot(peer.seatTimes, performance.now(), 6, 5000)) break;
        const { seatId } = msg;
        // A seat kept for someone whose connection dropped is taken too.
        const ownerPeerId = room.seats[seatId]
          || [...room.peers.values()].find(p => p.offline && p.heldSeat === seatId)?.info.peerId;
        if (ownerPeerId && ownerPeerId !== peerId) {
          send(ws, 'seat_denied', { seatId, ownerPeerId, ownerName: room.peers.get(ownerPeerId).info.name });
          break;
        }
        clearSeat(room, peer);
        room.seats[seatId] = peerId;
        peer.info.seatId = seatId;
        broadcast(room, 'seat_update', { seats: room.seats });
        break;
      }
      case 'release_seat':
        if (!takeRateSlot(peer.seatTimes, performance.now(), 6, 5000)) break;
        if (clearSeat(room, peer)) broadcast(room, 'seat_update', { seats: room.seats });
        break;
      case 'chat':
        if (takeRateSlot(peer.chatTimes, performance.now())) {
          broadcast(room, 'chat', { peerId, name, text: msg.text, ts: Date.now() });
        }
        break;
      case 'emote':
        if (takeRateSlot(peer.emoteTimes, performance.now())) {
          broadcast(room, 'emote', { peerId, name, kind: msg.kind, icon: EMOTES[msg.kind], ts: Date.now() });
        }
        break;
      case 'cinema_control_policy': {
        if (!isHost) break;
        room.cinemaSharedControl = msg.allowGuests;
        broadcast(room, 'cinema_control', { allowGuests: msg.allowGuests });
        if (!msg.allowGuests && room.cinema.controllerId && room.cinema.controllerId !== peerId) releaseCinema(room, room.cinema.controllerId);
        break;
      }
      case 'cinema_state': {
        const { mode, src, title, playing, pos, rate } = msg;
        // A guest may work the remote, and from inside the cinema show their own live picture in place of anyone's.
        // They may not close someone else's film, nor talk over a live picture except by opening a film themselves.
        if (!isHost) {
          if (!room.cinemaSharedControl || !peer.allowedRooms.includes('影院')) break;
          const live = room.cinema.mode === 'live', ownLive = live && room.cinema.controllerId === peerId;
          if (mode === 'none' ? !ownLive : mode === 'live' ? !mayStream(room, peer)
            : live && !ownLive && !(msg.takeover && mayStream(room, peer))) break;
        }
        room.cinema = { mode, src, title, playing, pos, rate, revision: room.cinema.revision + 1, serverTime: Date.now(),
          controllerId: peerId, controllerName: name, ...(msg.forced && { forced: true }) };
        broadcast(room, 'cinema_sync', { cinema: room.cinema });
        break;
      }
      case 'webroom_state': {
        if (!isHost) break;
        room.webroom = { url: msg.url, title: msg.title, revision: room.webroom.revision + 1, serverTime: Date.now() };
        broadcastRoomAllowed(room, '网络房', 'webroom_sync', { webroom: room.webroom }, ws);
        break;
      }
      case 'stereo_request': {
        if (!takeRateSlot(peer.jukeboxTimes, now, 6, 30_000)) break;
        const latest = { id: hex(4), fromPeerId: peerId, fromName: name, query: msg.query, url: msg.url, ts: Date.now() };
        room.jukeboxQueue.push(latest);
        while (room.jukeboxQueue.length > 12) room.jukeboxQueue.shift();
        // The sender too, so every screen shows the same queue.
        broadcast(room, 'stereo_queue', { queue: room.jukeboxQueue, latest });
        break;
      }
      case 'stereo_queue_op': {
        if (!isHost) break;
        // 'play' and 'remove' both take the song off the waiting list.
        room.jukeboxQueue = msg.op === 'clear' ? [] : room.jukeboxQueue.filter(item => item.id !== msg.id);
        broadcast(room, 'stereo_queue', { queue: room.jukeboxQueue, latest: null });
        break;
      }
      case 'stereo_state': {
        if (!isHost) break;
        const { source, url, title, artist, playing, pos, dur, rate, lyricWindow, lyricActive } = msg;
        room.stereo = {
          source, url, title, artist, playing, pos, dur, rate, lyricWindow, lyricActive,
          revision: room.stereo.revision + 1, serverTime: Date.now(),
        };
        broadcast(room, 'stereo_sync', { stereo: room.stereo });
        break;
      }
    }
  }

  server.on('upgrade', (req, socket, head) => {
    if (req.url.split('?')[0] !== '/ws') {
      socket.on('error', () => {});
      socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n', () => socket.destroy());
      return;
    }
    const ws = sockets.handleUpgrade(req, socket, head);
    if (!ws) return;
    const remoteIp = req.socket?.remoteAddress || 'local';
    const ip = (remoteIp === '127.0.0.1' || remoteIp === '::1' || remoteIp === '::ffff:127.0.0.1')
      ? String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || remoteIp
      : remoteIp;
    const session = {
      ip, ws,
      final: false,
      awaitingPong: false,
      rtcBucket: { tokens: RTC_ICE_RATE.burst, last: performance.now() },
      rtcSdpBucket: { tokens: RTC_SDP_RATE.burst, last: performance.now() },
      msgBucket: { tokens: 60, last: performance.now() },
      joinTimer: null,
    };
    if (joinTimeoutMs > 0) {
      session.joinTimer = setTimeout(() => {
        if (!session.room && ws.isOpen()) ws.close(1008, 'Join timeout');
      }, joinTimeoutMs);
      session.joinTimer.unref();
    }
    sessions.set(ws, session);
    ws.on('pong', () => { session.awaitingPong = false; session.missedPongs = 0; });
    ws.on('message', message => receive(ws, session, message));
    ws.on('close', code => {
      clearTimeout(session.joinTimer);
      sessions.delete(ws);
      disconnect(session, code);
    });
  });

  function getAddress() {
    return server.address();
  }

  function start() {
    return new Promise((resolve, reject) => {
      const onError = error => {
        server.off('error', onError);
        server.off('listening', onListen);
        reject(error);
      };
      const onListen = () => {
        server.off('error', onError);
        resolve(getAddress());
      };
      server.once('error', onError);
      server.once('listening', onListen);
      try {
        server.listen(port, bindHost);
      } catch (error) {
        onError(error);
      }
    });
  }

  function close() {
    shutdown ??= new Promise((resolve, reject) => {
      stopping = true;
      for (const room of rooms.values()) for (const peer of room.peers.values()) clearTimeout(peer.graceTimer);
      if (heartbeat) clearInterval(heartbeat);
      for (const s of sessions.values()) clearTimeout(s.joinTimer);
      const drained = Promise.all(Array.from(sockets.clients, ws => new Promise(done => ws.once('close', done))));
      sockets.close();
      server.close(error => {
        if (error && error.code !== 'ERR_SERVER_NOT_RUNNING') reject(error);
        else resolve(drained);
      });
      server.closeIdleConnections?.();
    });
    return shutdown;
  }

  function stats() {
    return { rooms: rooms.size, connections: sockets.clients.size };
  }

  return { server, start, close, getAddress, stats };
}

async function main(args) {
  const options = {
    turnSecret: process.env.TURN_SECRET,
    turnUrls: (process.env.TURN_URLS || '').split(',').map(url => url.trim()).filter(Boolean),
    hostPasscode: (process.env.HOST_PASSCODE || '').trim(),
  };
  const flags = new Map([['--host', 'host'], ['--port', 'port'], ['--arcade', 'arcadeDir']]);
  for (let index = 0; index < args.length; index += 2) {
    const key = flags.get(args[index]);
    const value = args[index + 1];
    if (!key || !value || value.startsWith('--')) throw new Error('Invalid relay arguments');
    if (key === 'port' && (!/^\d+$/.test(value) || Number(value) > 65535)) throw new Error('Invalid relay port');
    options[key] = key === 'port' ? Number(value) : value;
  }

  const relay = createRelayServer(options);
  const address = await relay.start();
  console.log(`Relay listening on ${address.address}:${address.port}`);
  const stop = () => {
    relay.close().catch(error => {
      console.error(error.message);
      process.exitCode = 1;
    });
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(error => {
    console.error(`Relay: ${error.message}`);
    process.exitCode = 1;
  });
}
