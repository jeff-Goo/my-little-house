import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { createRelayServer } from '../server/relay.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ARCADE = path.join(ROOT, 'arcade');
const RUN_E2E = process.argv.includes('--e2e');
const SHOTS_IDX = process.argv.indexOf('--shots');
const SHOTS_DIR = SHOTS_IDX >= 0 && process.argv[SHOTS_IDX + 1]
  ? path.resolve(process.argv[SHOTS_IDX + 1])
  : '';

function readArcade(file) {
  return readFileSync(path.join(ARCADE, file), 'utf8');
}

function loadProtocol(extra = {}) {
  const ctx = vm.createContext({ URL, ...extra });
  ctx.window = ctx;
  vm.runInContext(readArcade('net-protocol.js'), ctx, { filename: 'net-protocol.js' });
  return ctx.houseNetProtocol;
}

class JsonWs {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.queue = [];
    this.waiters = [];
    this.closed = new Promise(resolve => {
      this.ws.addEventListener('close', ev => {
        this.closeEvent = { code: ev.code, reason: ev.reason };
        for (const w of this.waiters.splice(0)) {
          clearTimeout(w.timer);
          w.reject(new Error(`WS closed (${ev.code}) waiting for ${w.label}`));
        }
        resolve(this.closeEvent);
      });
    });
    this.opened = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', () => resolve(), { once: true });
      this.ws.addEventListener('error', err => reject(err), { once: true });
    });
    this.ws.addEventListener('message', ev => {
      const msg = JSON.parse(String(ev.data));
      const idx = this.waiters.findIndex(w => w.pred(msg));
      if (idx >= 0) {
        const [w] = this.waiters.splice(idx, 1);
        clearTimeout(w.timer);
        w.resolve(msg);
      } else {
        this.queue.push(msg);
      }
    });
  }
  send(obj) {
    this.ws.send(JSON.stringify({ v: 1, ...obj }));
  }
  next(pred = () => true, label = 'message', timeoutMs = 3000) {
    const idx = this.queue.findIndex(pred);
    if (idx >= 0) return Promise.resolve(this.queue.splice(idx, 1)[0]);
    return new Promise((resolve, reject) => {
      const entry = { pred, label, resolve, reject, timer: null };
      entry.timer = setTimeout(() => {
        const i = this.waiters.indexOf(entry);
        if (i >= 0) this.waiters.splice(i, 1);
        reject(new Error(`Timed out waiting for ${label}`));
      }, timeoutMs);
      this.waiters.push(entry);
    });
  }
  close() {
    if (this.ws.readyState < 2) this.ws.close();
  }
}

async function openClient(port) {
  const client = new JsonWs(`ws://127.0.0.1:${port}/ws`);
  await client.opened;
  return client;
}

function encodeClientTextFrame(text) {
  const payload = Buffer.from(text, 'utf8');
  const mask = randomBytes(4);
  const header = payload.length < 126
    ? Buffer.from([0x81, 0x80 | payload.length])
    : Buffer.from([0x81, 0x80 | 126, payload.length >> 8, payload.length & 255]);
  const masked = Buffer.alloc(payload.length);
  for (let i = 0; i < payload.length; i++) masked[i] = payload[i] ^ mask[i & 3];
  return Buffer.concat([header, mask, masked]);
}

function rawUpgrade(port, pathName = '/ws') {
  return new Promise((resolve, reject) => {
    const key = randomBytes(16).toString('base64');
    const expected = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    const sock = net.connect(port, '127.0.0.1', () => {
      sock.write(
        `GET ${pathName} HTTP/1.1\r\n` +
        `Host: 127.0.0.1:${port}\r\n` +
        `Upgrade: websocket\r\n` +
        `Connection: Upgrade\r\n` +
        `Sec-WebSocket-Key: ${key}\r\n` +
        `Sec-WebSocket-Version: 13\r\n\r\n`
      );
    });
    let buf = Buffer.alloc(0);
    const onData = chunk => {
      buf = Buffer.concat([buf, chunk]);
      const end = buf.indexOf('\r\n\r\n');
      if (end < 0) return;
      sock.off('data', onData);
      const headerText = buf.subarray(0, end).toString('utf8');
      const rest = buf.subarray(end + 4);
      resolve({ sock, headerText, expected, rest });
    };
    sock.on('data', onData);
    sock.once('error', reject);
  });
}

test('net-protocol: sanitization, validation, clock offset, and playback projection', () => {
  const proto = loadProtocol();
  assert.ok(Object.isFrozen(proto));
  assert.equal(proto.sanitizeText('  \u202eAlice\x07\u2066  ', 24), 'Alice');
  // Unicode codepoints: emoji must not be truncated mid-surrogate
  const hearts = '😀'.repeat(30);
  assert.equal(Array.from(proto.sanitizeText(hearts, 10)).length, 10);
  assert.equal(proto.sanitizeShirt('#3B82F6'), '#3b82f6');
  assert.equal(proto.sanitizeShirt('red'), '#e52521');
  assert.equal(proto.sanitizeMediaUrl('https://www.youtube.com/watch?v=abc12345'), 'https://www.youtube.com/watch?v=abc12345');
  assert.equal(proto.sanitizeMediaUrl('file:///media/demo/movie.mp4'), '');
  assert.equal(proto.sanitizeMediaUrl('blob:https://example.com/123'), '');
  assert.equal(proto.sanitizeMediaUrl('https://user:pass@example.com/v'), '');
  assert.equal(proto.sanitizeMediaUrl('javascript:alert(1)'), '');

  // Empty/control-only name defaults to '朋友'
  const cr = proto.validateClientMessage({ v: 1, type: 'create_room', name: '\x01\u202e  ', shirt: '#112233', allowedRooms: ['花园', '日记室'] });
  assert.equal(cr.ok, true);
  assert.equal(cr.msg.name, '朋友');
  assert.deepEqual([...cr.msg.allowedRooms], ['大厅', '影院', '花园']);

  // Presence clamps coords and caps room length to 24
  const pr = proto.validateClientMessage({
    v: 1, type: 'presence', seq: 3, room: '房间'.repeat(20), x: 999, z: -999, yaw: 1.5, moving: true, seatId: 'seat-4',
  });
  assert.equal(pr.ok, true);
  assert.equal(Array.from(pr.msg.room).length, 24);
  assert.equal(pr.msg.x, 160);   // widened for the 20-door photo gallery hallway
  assert.equal(pr.msg.z, -60);   // widened to [-60, 80] for the walkable outdoor town
  assert.equal(pr.msg.sub, -1);
  assert.equal(pr.msg.lv, 0);
  assert.equal(proto.validateClientMessage({ v: 2, type: 'ping', t0: 1 }).ok, false);
  assert.equal(proto.validateClientMessage({ v: 1, type: 'claim_seat', seatId: 'seat-99' }).ok, false);

  // Clock offset selects minimum-RTT sample
  const offset = proto.computeClockOffset([
    { t0: 1000, t1: 1200, serverTime: 1500 },
    { t0: 2000, t1: 2020, serverTime: 2510 },
  ]);
  assert.equal(offset, 500);

  // Playback projection advances only while playing
  assert.equal(proto.projectPlaybackPos({ playing: true, pos: 10, rate: 1.5, serverTime: 1000 }, 3000), 13);
  assert.equal(proto.projectPlaybackPos({ playing: false, pos: 10, rate: 1.5, serverTime: 1000 }, 3000), 10);
});

test('bare-VM safety & client privacy/sync guards', () => {
  // Load all 4 browser multiplayer scripts without DOM or GL, plus partial M4 global to verify canRender()
  const ctx = vm.createContext({ URL, URLSearchParams, M4: {}, setTimeout, clearTimeout });
  ctx.window = ctx;
  for (const f of ['net-protocol.js', 'avatars.js', 'cinema-sync.js', 'net.js']) {
    vm.runInContext(readArcade(f), ctx, { filename: f });
  }
  assert.ok(Object.isFrozen(ctx.houseNetProtocol));
  assert.ok(Object.isFrozen(ctx.houseAvatars));
  assert.ok(Object.isFrozen(ctx.houseCinemaSync));
  assert.ok(Object.isFrozen(ctx.houseNet));
  // Drawing with partial renderer globals (M4 without draw/gl) must not throw
  ctx.houseAvatars.upsertPeer({ peerId: 'p1', name: 'A', shirt: '#112233', room: '影院', x: 0, z: 0, yaw: 0, moving: false, seatId: 'seat-4' });
  assert.doesNotThrow(() => ctx.houseAvatars.draw(0.016, '影院'));

  // Verify cinema-sync restores playbackRate on reset/stop and broadcasts on sub-second seeked
  const sent = [];
  const listeners = new Map();
  const fakeVideo = {
    readyState: 2,
    currentSrc: 'blob:http://127.0.0.1/demo',
    paused: false,
    currentTime: 20,
    playbackRate: 1,
    addEventListener(type, fn) { listeners.set(type, fn); },
    play() { this.paused = false; return Promise.resolve(); },
    pause() { this.paused = true; },
  };
  let role = 'host';
  const syncCtx = vm.createContext({
    URL,
    Date,
    setTimeout,
    clearTimeout,
    document: {
      getElementById: id => (id === 'cinemaVideo' ? fakeVideo : null),
      querySelector: () => null,
      createElement: () => ({ style: {}, classList: { add() {}, remove() {}, toggle() {} }, append() {}, appendChild() {}, remove() {}, replaceChildren() {}, setAttribute() {}, addEventListener() {} }),
      body: { append() {}, appendChild() {} },
    },
    houseCinema: { currentTitle: () => '/media/films/folder/MyFilm.mkv' },
    scene: '影院',
    houseNet: {
      isHost: () => role === 'host',
      isGuest: () => role === 'guest',
      sendCinemaState: st => sent.push(st),
    },
  });
  syncCtx.window = syncCtx;
  vm.runInContext(readArcade('net-protocol.js'), syncCtx, { filename: 'net-protocol.js' });
  vm.runInContext(readArcade('cinema-sync.js'), syncCtx, { filename: 'cinema-sync.js' });

  syncCtx.houseCinemaSync.tick();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].mode, 'file');
  assert.equal(sent[0].src, '');
  assert.equal(sent[0].title, 'MyFilm'); // stripped folder and extension

  // Sub-second seeked triggers immediate publish
  fakeVideo.currentTime = 20.25;
  listeners.get('seeked')();
  assert.equal(sent.length, 2);
  assert.equal(sent[1].pos, 20.25);

  // Guest drift nudge adjusts playbackRate, and reset() restores savedRate
  role = 'guest';
  fakeVideo.playbackRate = 1.25;
  fakeVideo.currentTime = 20.0;
  syncCtx.houseCinemaSync.onSync({
    mode: 'file', src: '', title: 'MyFilm', playing: true, pos: 20.6, rate: 1.25, revision: 2, serverTime: Date.now(),
  });
  syncCtx.houseCinemaSync.tick();
  assert.notEqual(fakeVideo.playbackRate, 1.25); // nudged to catch up
  syncCtx.houseCinemaSync.reset();
  assert.equal(fakeVideo.playbackRate, 1.25); // restored cleanly
});

test('relay HTTP static serving, security headers, traversal rejection, and /ws upgrade guards', async () => {
  const relay = createRelayServer({ port: 0, heartbeatMs: 0, joinTimeoutMs: 0 });
  const { port } = await relay.start();
  try {
    const health = await fetch(`http://127.0.0.1:${port}/healthz`);
    assert.equal(health.status, 200);
    assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(health.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(health.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await health.json(), { ok: true });

    const redir = await fetch(`http://127.0.0.1:${port}/?room=aaaa1111&invite=bbbb2222`, { redirect: 'manual' });
    assert.equal(redir.status, 302);
    assert.equal(redir.headers.get('location'), '/arcade/?room=aaaa1111&invite=bbbb2222');

    const index = await fetch(`http://127.0.0.1:${port}/arcade/index.html`);
    assert.equal(index.status, 200);
    assert.match(await index.text(), /net-protocol\.js/);

    for (const bad of ['/arcade/../server/relay.mjs', '/arcade/%2e%2e/server/relay.mjs', '/arcade/.DS_Store', '/server/relay.mjs']) {
      const r = await fetch(`http://127.0.0.1:${port}${bad}`);
      assert.equal(r.status, 404, `expected 404 for ${bad}`);
    }
    const method = await fetch(`http://127.0.0.1:${port}/healthz`, { method: 'POST' });
    assert.equal(method.status, 405);

    // Non-/ws upgrade gets 404 and closes cleanly
    const { sock, headerText } = await rawUpgrade(port, '/not-ws');
    assert.match(headerText, /^HTTP\/1\.1 404/);
    await new Promise(resolve => sock.once('close', resolve));
    assert.equal(relay.stats().connections, 0);
  } finally {
    await relay.close();
  }
});

test('relay full room lifecycle: knock/admit, private-room redaction, seats, chat, cinema sync, half-close FIN, and abuse caps', async () => {
  const relay = createRelayServer({ port: 0, heartbeatMs: 0, joinTimeoutMs: 0 });
  const { port } = await relay.start();
  try {
    const host = await openClient(port);
    host.send({ type: 'create_room', name: '小房主', shirt: '#e52521', allowedRooms: ['花园'] });
    const created = await host.next(m => m.type === 'room_created', 'room_created');
    assert.deepEqual(created.allowedRooms, ['大厅', '影院', '花园']);

    // Guest 1 knocks and is admitted
    const g1 = await openClient(port);
    g1.send({ type: 'knock', roomId: created.roomId, inviteCode: created.inviteCode, name: '好友A', shirt: '#3b82f6' });
    const [knocking, req1] = await Promise.all([
      g1.next(m => m.type === 'knocking', 'knocking'),
      host.next(m => m.type === 'knock_request', 'knock_request'),
    ]);
    assert.equal(req1.knockId, knocking.knockId);
    host.send({ type: 'admit', knockId: req1.knockId });
    const [welcome1, joined1] = await Promise.all([
      g1.next(m => m.type === 'welcome', 'welcome'),
      host.next(m => m.type === 'peer_joined', 'peer_joined'),
    ]);
    assert.equal(welcome1.role, 'guest');
    assert.equal(joined1.peer.name, '好友A');

    // Host moves to private room '日记室' -> guest receives redacted room ''
    host.send({ type: 'presence', seq: 1, room: '日记室', x: 3, z: -2, yaw: 1, moving: true, seatId: null });
    const redacted = await g1.next(m => m.type === 'peer_presence', 'redacted presence');
    assert.equal(redacted.room, '');
    assert.equal(redacted.x, 0);
    assert.equal(redacted.z, 0);

    // Guest presence in disallowed room '日记室' is silently dropped; allowed room '影院' propagates
    g1.send({ type: 'presence', seq: 1, room: '日记室', x: 1, z: 1, yaw: 0, moving: true, seatId: null });
    g1.send({ type: 'presence', seq: 2, room: '影院', x: 0.5, z: 2.5, yaw: 0.2, moving: false, seatId: null });
    const g1Pres = await host.next(m => m.type === 'peer_presence', 'g1 cinema presence');
    assert.equal(g1Pres.room, '影院');
    assert.equal(g1Pres.seq, 2);

    // Seat arbitration
    host.send({ type: 'claim_seat', seatId: 'seat-4' });
    const seatUpdate1 = await g1.next(m => m.type === 'seat_update', 'seat_update 1');
    assert.equal(seatUpdate1.seats['seat-4'], created.peerId);
    g1.send({ type: 'claim_seat', seatId: 'seat-4' });
    const denied = await g1.next(m => m.type === 'seat_denied', 'seat_denied');
    assert.equal(denied.seatId, 'seat-4');
    assert.equal(denied.ownerPeerId, created.peerId);
    g1.send({ type: 'claim_seat', seatId: 'seat-5' });
    const seatUpdate2 = await host.next(m => m.type === 'seat_update' && m.seats['seat-5'], 'seat_update 2');
    assert.equal(seatUpdate2.seats['seat-5'], welcome1.peerId);

    // Chat, emote, ping/pong, cinema_sync (guest ignored, host broadcasts)
    host.send({ type: 'chat', text: '准备开场！' });
    const chat = await g1.next(m => m.type === 'chat', 'chat');
    assert.equal(chat.text, '准备开场！');
    g1.send({ type: 'emote', kind: 'popcorn' });
    const emote = await host.next(m => m.type === 'emote', 'emote');
    assert.equal(emote.icon, '🍿');

    g1.send({ type: 'cinema_state', mode: 'site', src: 'https://www.youtube.com/watch?v=12345678', title: 'Hijack', playing: true, pos: 5, rate: 1 });
    host.send({ type: 'cinema_state', mode: 'file', src: 'file:///media/demo/a.mp4', title: 'Movie', playing: true, pos: 12, rate: 1 });
    const sync = await g1.next(m => m.type === 'cinema_sync', 'cinema_sync');
    assert.equal(sync.cinema.title, 'Movie');
    assert.equal(sync.cinema.src, '');
    assert.equal(sync.cinema.revision, 1);

    g1.send({ type: 'ping', t0: 12345 });
    const pong = await g1.next(m => m.type === 'pong', 'pong');
    assert.equal(pong.t0, 12345);
    assert.equal(typeof pong.serverTime, 'number');

    // Half-closed TCP FIN from a raw WebSocket guest releases seat and fires peer_left
    const { sock, headerText, expected } = await rawUpgrade(port, '/ws');
    assert.match(headerText, /^HTTP\/1\.1 101/);
    assert.ok(headerText.includes(expected));
    sock.write(encodeClientTextFrame(JSON.stringify({
      v: 1, type: 'knock', roomId: created.roomId, inviteCode: created.inviteCode, name: 'FIN访客', shirt: '#10b981',
    })));
    const req2 = await host.next(m => m.type === 'knock_request' && m.name === 'FIN访客', 'knock FIN');
    host.send({ type: 'admit', knockId: req2.knockId });
    const joined2 = await host.next(m => m.type === 'peer_joined' && m.peer.name === 'FIN访客', 'joined FIN');
    sock.write(encodeClientTextFrame(JSON.stringify({ v: 1, type: 'claim_seat', seatId: 'seat-2' })));
    await host.next(m => m.type === 'seat_update' && m.seats['seat-2'] === joined2.peer.peerId, 'FIN seat claim');
    // Half-close write side (FIN without Close frame)
    sock.end();
    const [seatReleased, peerLeft] = await Promise.all([
      host.next(m => m.type === 'seat_update' && !m.seats['seat-2'], 'FIN seat release'),
      host.next(m => m.type === 'peer_left' && m.peerId === joined2.peer.peerId, 'FIN peer_left'),
    ]);
    assert.equal(seatReleased.seats['seat-2'], undefined);
    assert.equal(peerLeft.peerId, joined2.peer.peerId);

    // Kick guest 1
    host.send({ type: 'kick', peerId: welcome1.peerId });
    await g1.next(m => m.type === 'kicked', 'kicked');
    await g1.closed;

    // Pending knock cap (6 max)
    const pendingClients = [];
    for (let i = 0; i < 6; i++) {
      const c = await openClient(port);
      c.send({ type: 'knock', roomId: created.roomId, inviteCode: created.inviteCode, name: `P${i}`, shirt: '#ffffff' });
      await c.next(m => m.type === 'knocking', `knocking ${i}`);
      pendingClients.push(c);
    }
    const overflow = await openClient(port);
    overflow.send({ type: 'knock', roomId: created.roomId, inviteCode: created.inviteCode, name: 'Overflow', shirt: '#ffffff' });
    const full = await overflow.next(m => m.type === 'denied', 'room_full');
    assert.equal(full.reason, 'room_full');
    await overflow.closed;

    // Lock room denies all pending knocks
    host.send({ type: 'lock_room', locked: true });
    for (const c of pendingClients) {
      const d = await c.next(m => m.type === 'denied', 'room_locked');
      assert.equal(d.reason, 'room_locked');
      await c.closed;
    }

    // Host leaving closes room cleanly
    host.close();
    await host.closed;
    for (let i = 0; i < 20 && relay.stats().rooms > 0; i++) await new Promise(r => setTimeout(r, 10));
    assert.equal(relay.stats().rooms, 0);
  } finally {
    await relay.close();
  }
});

test('relay timers and limits: unjoined timeout, invite expiry at admit, heartbeat drop, and global rate limit', async () => {
  const relay = createRelayServer({ port: 0, inviteTtlMs: 120, heartbeatMs: 80, joinTimeoutMs: 120 });
  const { port } = await relay.start();
  try {
    // 1) Unjoined socket closed by joinTimeoutMs
    const idle = await openClient(port);
    const idleClose = await idle.closed;
    assert.equal(idleClose.code, 1008);

    // 2) Invite expiry checked at admit
    const host = await openClient(port);
    host.send({ type: 'create_room', name: '房主', shirt: '#e52521' });
    const created = await host.next(m => m.type === 'room_created', 'room_created');
    const guest = await openClient(port);
    guest.send({ type: 'knock', roomId: created.roomId, inviteCode: created.inviteCode, name: '迟到', shirt: '#0000ff' });
    const req = await host.next(m => m.type === 'knock_request', 'knock_request');
    await new Promise(r => setTimeout(r, 150));
    host.send({ type: 'admit', knockId: req.knockId });
    const exp = await guest.next(m => m.type === 'denied', 'invite_expired');
    assert.equal(exp.reason, 'invite_expired');
    await guest.closed;

    // 3) Silent raw TCP client that ignores pings is closed by heartbeat timeout
    const { sock } = await rawUpgrade(port, '/ws');
    sock.write(encodeClientTextFrame(JSON.stringify({ v: 1, type: 'create_room', name: 'Silent', shirt: '#123456' })));
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('heartbeat did not close silent socket')), 1500);
      sock.once('close', () => { clearTimeout(t); resolve(); });
    });

    // 4) Global message rate limit (>60 burst) disconnects abuser with 1008
    const flood = await openClient(port);
    for (let i = 0; i < 70; i++) flood.send({ type: 'ping', t0: i });
    const floodClose = await flood.closed;
    assert.equal(floodClose.code, 1008);

    host.close();
    await host.closed;
  } finally {
    await relay.close();
  }
});

if (RUN_E2E) {
  function findChrome() {
    const candidates = [
      process.env.CHROME_PATH,
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    ].filter(Boolean);
    return candidates.find(p => existsSync(p));
  }

  class CdpClient {
    constructor(wsUrl) {
      this.ws = new WebSocket(wsUrl);
      this.id = 0;
      this.pending = new Map();
      this.events = [];
      this.opened = new Promise((resolve, reject) => {
        this.ws.addEventListener('open', resolve, { once: true });
        this.ws.addEventListener('error', reject, { once: true });
      });
      this.ws.addEventListener('message', ev => {
        const msg = JSON.parse(String(ev.data));
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve, reject } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) reject(new Error(`${msg.error.message}`));
          else resolve(msg.result);
        } else if (msg.method) {
          this.events.push(msg);
        }
      });
    }
    send(method, params = {}, sessionId) {
      const id = ++this.id;
      return new Promise((resolve, reject) => {
        this.pending.set(id, { resolve, reject });
        const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
        this.ws.send(JSON.stringify(payload));
      });
    }
    async eval(sessionId, expression) {
      const res = await this.send('Runtime.evaluate', {
        expression, awaitPromise: true, returnByValue: true,
      }, sessionId);
      if (res.exceptionDetails) {
        throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'Eval error');
      }
      return res.result?.value;
    }
    async waitFor(sessionId, fnExpr, label, timeoutMs = 10_000) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const v = await this.eval(sessionId, fnExpr);
        if (v) return v;
        await new Promise(r => setTimeout(r, 120));
      }
      throw new Error(`Timed out waiting for ${label}`);
    }
    close() { this.ws.close(); }
  }

  test('2-tab headless Chrome E2E: knock/admit, private-room ACL, cinema seats, chat/emote, SyncPlay, screenshots', async () => {
    const chromeBin = findChrome();
    assert.ok(chromeBin, 'Chrome binary not found');
    const relay = createRelayServer({ port: 0, heartbeatMs: 25_000, joinTimeoutMs: 10_000 });
    const { port } = await relay.start();
    const userDir = mkdtempSync(path.join(tmpdir(), 'mp-e2e-chrome-'));
    const chrome = spawn(chromeBin, [
      '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${userDir}`,
      '--window-size=1280,800', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
      '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
      '--no-first-run', '--no-default-browser-check', 'about:blank',
    ], { stdio: ['ignore', 'ignore', 'pipe'] });

    let cdp;
    try {
      const wsEndpoint = await new Promise((resolve, reject) => {
        let stderr = '';
        const t = setTimeout(() => reject(new Error('Chrome DevTools failed to start:\n' + stderr)), 15_000);
        chrome.stderr.on('data', chunk => {
          stderr += chunk.toString('utf8');
          const m = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
          if (m) { clearTimeout(t); resolve(m[1]); }
        });
        chrome.once('exit', code => { clearTimeout(t); reject(new Error(`Chrome exited (${code}): ${stderr}`)); });
      });

      cdp = new CdpClient(wsEndpoint);
      await cdp.opened;

      const openTab = async url => {
        const { browserContextId } = await cdp.send('Target.createBrowserContext');
        const { targetId } = await cdp.send('Target.createTarget', {
          url, width: 1280, height: 800, browserContextId, newWindow: true,
        });
        const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
        await cdp.send('Page.enable', {}, sessionId);
        await cdp.send('Runtime.enable', {}, sessionId);
        await cdp.send('Emulation.setDeviceMetricsOverride', {
          width: 1280, height: 800, deviceScaleFactor: 1, mobile: false,
        }, sessionId);
        return { sessionId, targetId, browserContextId };
      };

      // Host opens arcade and enters the hall
      const host = await openTab(`http://127.0.0.1:${port}/arcade/`);
      await cdp.waitFor(host.sessionId, 'Boolean(window.houseNet && document.getElementById("mpTrigger"))', 'host ready');
      await cdp.eval(host.sessionId, `
        document.querySelector('#menu button')?.click();
        document.getElementById('mpTrigger').click();
        const inputs = document.querySelectorAll('#mpPanel input');
        inputs[0].value = '小房主';
        inputs[1].value = '#e52521';
        [...document.querySelectorAll('#mpPanel button')].find(b => b.textContent.includes('创建联机房间')).click();
      `);
      const inviteUrl = await cdp.waitFor(
        host.sessionId,
        'document.querySelector("#mpPanel input[readonly]")?.value || ""',
        'host invite url'
      );
      assert.match(inviteUrl, /^http:\/\/127\.0\.0\.1:\d+\/arcade\/\?room=[a-f0-9]+&invite=[a-f0-9]+$/);

      // Guest opens invite URL directly, dismisses title overlay, and knocks
      const guest = await openTab(inviteUrl);
      await cdp.waitFor(guest.sessionId, 'Boolean(document.getElementById("mpKnock"))', 'guest knock dialog');
      await cdp.eval(guest.sessionId, `
        document.querySelector('#menu button')?.click();
        const inputs = document.querySelectorAll('#mpKnock input');
        inputs[0].value = '远方好友';
        inputs[1].value = '#3b82f6';
        [...document.querySelectorAll('#mpKnock button')].find(b => b.textContent === '敲门').click();
      `);

      // Host sees knock alert and clicks 允许
      await cdp.waitFor(
        host.sessionId,
        'Boolean([...document.querySelectorAll("#mpPanel button")].find(b => b.textContent === "允许"))',
        'host admit button'
      );
      await cdp.eval(host.sessionId, `
        [...document.querySelectorAll('#mpPanel button')].find(b => b.textContent === '开门').click();
      `);
      await cdp.waitFor(guest.sessionId, 'window.houseNet.isGuest() && !document.getElementById("mpKnock")', 'guest admitted');

      // Close Host panel so canvas is clear
      await cdp.eval(host.sessionId, 'document.getElementById("mpTrigger").click();');

      // Guest tries to enter private room '日记室' -> blocked with toast
      await cdp.eval(guest.sessionId, 'travel("日记室")');
      const blockedToast = await cdp.waitFor(
        guest.sessionId,
        '(!document.getElementById("mpToast").hidden) ? document.getElementById("mpToast").textContent : ""',
        'guest blocked toast'
      );
      assert.equal(blockedToast, '房主暂未开放该房间');
      assert.equal(await cdp.eval(guest.sessionId, 'scene'), '大厅');

      // Both travel to Cinema ('影院')
      await Promise.all([
        cdp.eval(host.sessionId, 'travel("影院")'),
        cdp.eval(guest.sessionId, 'travel("影院")'),
      ]);
      await Promise.all([
        cdp.waitFor(host.sessionId, 'scene === "影院" && !switching', 'host in cinema'),
        cdp.waitFor(guest.sessionId, 'scene === "影院" && !switching', 'guest in cinema'),
      ]);

      // Host sits in seat-4; Guest tries seat-4 (denied!), then sits in seat-5
      await cdp.eval(host.sessionId, 'houseCinema.sitIn("seat-4")');
      await cdp.waitFor(guest.sessionId, 'Boolean(document.querySelector("#mpOverlay .mp-tag"))', 'guest sees host tag');
      await new Promise(r => setTimeout(r, 300));
      const deniedOk = await cdp.eval(guest.sessionId, 'houseCinema.sitIn("seat-4")');
      assert.equal(deniedOk, false);
      const seatDeniedToast = await cdp.waitFor(
        guest.sessionId,
        'document.getElementById("mpToast").textContent.includes("占用") ? document.getElementById("mpToast").textContent : ""',
        'seat denied toast'
      );
      assert.match(seatDeniedToast, /占用/);

      await cdp.eval(guest.sessionId, 'houseCinema.sitIn("seat-5")');
      await new Promise(r => setTimeout(r, 400));

      // Host sends chat + popcorn emote + SyncPlay site broadcast
      await cdp.eval(host.sessionId, `
        const input = document.querySelector('#mpChatBar input');
        input.value = '电影开始啦！';
        document.querySelector('#mpChatBar form').requestSubmit();
        document.querySelector('#mpChatBar button[aria-label="popcorn"]').click();
        houseCinemaSync.broadcastSite('https://www.youtube.com/watch?v=dQw4w9WgXcQ', '一起看周末电影');
      `);

      const guestBanner = await cdp.waitFor(
        guest.sessionId,
        '(() => { const b = document.getElementById("mpCinemaBanner"); return b && !b.hidden ? b.textContent : ""; })()',
        'guest cinema sync banner'
      );
      assert.match(guestBanner, /一起看周末电影/);

      const guestBubble = await cdp.waitFor(
        guest.sessionId,
        'document.querySelector("#mpOverlay .mp-bubble")?.textContent || ""',
        'guest sees host chat bubble'
      );
      assert.equal(guestBubble, '电影开始啦！');

      // Allow a few animation frames for seated avatars & screen-space tags to settle
      await new Promise(r => setTimeout(r, 500));

      if (SHOTS_DIR) {
        mkdirSync(SHOTS_DIR, { recursive: true });
        for (const [name, sess] of [['01-host-cinema.png', host.sessionId], ['02-guest-cinema-sync.png', guest.sessionId]]) {
          const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, sess);
          writeFileSync(path.join(SHOTS_DIR, name), Buffer.from(data, 'base64'));
        }
      }

      // Check zero uncaught runtime exceptions across both tabs
      const exceptions = cdp.events.filter(e => e.method === 'Runtime.exceptionThrown');
      assert.equal(exceptions.length, 0, JSON.stringify(exceptions));
    } finally {
      cdp?.close();
      chrome.kill('SIGKILL');
      await new Promise(r => chrome.once('exit', r));
      rmSync(userDir, { recursive: true, force: true });
      await relay.close();
    }
  });
}
