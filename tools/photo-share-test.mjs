// Shared Photo Gallery (照片厅) / Memory Hall (回忆馆): protocol, relay ACL and P2P photo sync.
// Run: node tools/photo-share-test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createRelayServer } from '../server/relay.mjs';

const read = f => readFileSync(new URL('../arcade/' + f, import.meta.url), 'utf8');
const tick = (ms = 0) => new Promise(r => setTimeout(r, ms));

function loadProtocol() {
  const ctx = vm.createContext({ URL });
  vm.runInContext(read('net-protocol.js'), ctx);
  return ctx.houseNetProtocol;
}

test('protocol: photo rooms opt-in, private rooms never shared, presence sub', () => {
  const p = loadProtocol();
  assert.deepEqual([...p.PUBLIC_ROOMS], ['大厅', '影院']);
  assert.deepEqual([...p.OPTIONAL_ROOMS], ['大厅', '影院', '花园', '网络房', '音乐室', '游戏室', '照片厅', '回忆馆']);
  assert.deepEqual([...p.NEVER_SHARED], ['日记室', '编程室']);
  const up = p.validateClientMessage({ v: 1, type: 'update_rooms', allowedRooms: ['照片厅', '日记室', '编程室', '回忆馆', 'x'] });
  assert.equal(up.ok, true);
  assert.deepEqual([...up.msg.allowedRooms], ['大厅', '影院', '照片厅', '回忆馆']);
  assert.deepEqual([...p.validateClientMessage({ v: 1, type: 'update_rooms' }).msg.allowedRooms], ['大厅', '影院']);
  const base = { v: 1, type: 'presence', seq: 1, room: '照片厅', x: -500, z: 0, yaw: 0, moving: false, seatId: null };
  assert.equal(p.validateClientMessage(base).msg.x, -160);
  assert.equal(p.validateClientMessage(base).msg.sub, -1);
  assert.equal(p.validateClientMessage({ ...base, sub: 7 }).msg.sub, 7);
  assert.equal(p.validateClientMessage({ ...base, sub: 99 }).msg.sub, 19);
  assert.equal(p.validateClientMessage({ ...base, sub: -9 }).msg.sub, -1);
  assert.equal(p.validateClientMessage({ ...base, sub: 1.5 }).ok, false);
  assert.equal(p.validateClientMessage({ ...base, sub: '3' }).ok, false);
});

function client(port) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const inbox = [], waiters = [];
  ws.onmessage = e => {
    const msg = JSON.parse(e.data);
    const i = waiters.findIndex(w => w.match(msg));
    if (i >= 0) waiters.splice(i, 1)[0].resolve(msg);
    else inbox.push(msg);
  };
  const opened = new Promise(r => { ws.onopen = r; });
  return {
    opened, ws, inbox,
    send: m => ws.send(JSON.stringify({ v: 1, ...m })),
    next(match, label, ms = 3000) {
      const i = inbox.findIndex(match);
      if (i >= 0) return Promise.resolve(inbox.splice(i, 1)[0]);
      return new Promise((resolve, reject) => {
        const w = { match, resolve: m => { clearTimeout(t); resolve(m); } };
        const t = setTimeout(() => { waiters.splice(waiters.indexOf(w), 1); reject(new Error('timeout: ' + label)); }, ms);
        waiters.push(w);
      });
    },
    none(match) { return !inbox.some(match); },
  };
}

test('relay: live update_rooms (host only), guest relocation, sub + redaction, allowedRooms on peer_joined', async () => {
  const relay = createRelayServer({ port: 0, heartbeatMs: 0 });
  const { port } = await relay.start();
  try {
    const host = client(port);
    await host.opened;
    host.send({ type: 'create_room', name: '房主', shirt: '#e52521', allowedRooms: [] });
    const created = await host.next(m => m.type === 'room_created', 'created');
    assert.deepEqual(created.allowedRooms, ['大厅', '影院']);

    const guest = client(port);
    await guest.opened;
    guest.send({ type: 'knock', roomId: created.roomId, inviteCode: created.inviteCode, name: '客人', shirt: '#123456' });
    const req = await host.next(m => m.type === 'knock_request', 'knock');
    host.send({ type: 'admit', knockId: req.knockId });
    const welcome = await guest.next(m => m.type === 'welcome', 'welcome');
    const joined = await host.next(m => m.type === 'peer_joined', 'joined');
    assert.deepEqual(joined.allowedRooms, ['大厅', '影院']);
    assert.equal(joined.peer.sub, -1);
    assert.deepEqual(welcome.allowedRooms, ['大厅', '影院']);

    // Photo gallery closed: guest presence there is dropped.
    guest.send({ type: 'presence', seq: 1, room: '照片厅', x: 90, z: 1, yaw: 0, moving: false, seatId: null, sub: 2 });
    await tick(80);
    assert.ok(host.none(m => m.type === 'peer_presence'));

    // A guest cannot toggle rooms.
    guest.send({ type: 'update_rooms', allowedRooms: ['照片厅'] });
    await tick(80);
    assert.ok(host.none(m => m.type === 'rooms_updated') && guest.none(m => m.type === 'rooms_updated'));

    // Host opens 照片厅 (and tries 日记室, which is never shared).
    host.send({ type: 'update_rooms', allowedRooms: ['大厅', '影院', '照片厅', '日记室'] });
    const [hu, gu] = await Promise.all([
      host.next(m => m.type === 'rooms_updated', 'host rooms_updated'),
      guest.next(m => m.type === 'rooms_updated', 'guest rooms_updated'),
    ]);
    assert.deepEqual(hu.allowedRooms, ['大厅', '影院', '照片厅']);
    assert.deepEqual(gu.allowedRooms, ['大厅', '影院', '照片厅']);
    await guest.next(m => m.type === 'peer_presence' && m.peerId === created.peerId, 'host presence re-sent');

    // Guest walks into album 2 far down the hallway.
    guest.send({ type: 'presence', seq: 2, room: '照片厅', x: 90, z: 1, yaw: 0, moving: false, seatId: null, sub: 2 });
    const gp = await host.next(m => m.type === 'peer_presence' && m.peerId === welcome.peerId, 'guest in album');
    assert.equal(gp.room, '照片厅');
    assert.equal(gp.sub, 2);
    assert.equal(gp.x, 90);

    // 'sub' outside 照片厅 is always -1; a private host room redacts sub too.
    host.send({ type: 'presence', seq: 3, room: '日记室', x: 3, z: 3, yaw: 0, moving: false, seatId: null, sub: 5 });
    const hidden = await guest.next(m => m.type === 'peer_presence' && m.peerId === created.peerId && m.seq === 3, 'redacted');
    assert.equal(hidden.room, '');
    assert.equal(hidden.sub, -1);
    assert.equal(hidden.x, 0);

    // Host closes 照片厅 while the guest stands in it: the guest is moved to 大厅 for everyone.
    host.send({ type: 'update_rooms', allowedRooms: ['回忆馆'] });
    const [hu2] = await Promise.all([
      host.next(m => m.type === 'rooms_updated', 'host rooms_updated 2'),
      guest.next(m => m.type === 'rooms_updated', 'guest rooms_updated 2'),
    ]);
    assert.deepEqual(hu2.allowedRooms, ['大厅', '影院', '回忆馆']);
    const moved = await host.next(m => m.type === 'peer_presence' && m.peerId === welcome.peerId, 'guest moved');
    assert.deepEqual([moved.room, moved.sub, moved.x, moved.z], ['大厅', -1, 0, 0]);
    guest.ws.close();
    host.ws.close();
  } finally {
    await relay.close();
  }
});

// ------------------------------------------------------------ P2P photo sync over a fake DataChannel

const JPEG = n => { const b = new Uint8Array(n); b[0] = 0xff; b[1] = 0xd8; b[n - 1] = 0xd9; return new Blob([b], { type: 'image/jpeg' }); };

function makePair({ encodedSize = 40_000 } = {}) {
  const state = { allowed: ['大厅', '影院'], encodedSize, open: false, chunks: 0, controls: [] };
  const host = vm.createContext({ setTimeout, clearTimeout, setInterval, clearInterval, Blob, JSON, Date, Math });
  const guest = vm.createContext({ setTimeout, clearTimeout, setInterval, clearInterval, Blob, JSON, Date, Math });
  host.window = host;
  guest.window = guest;
  const guestArrayBuffer = vm.runInContext('ArrayBuffer', guest);
  const deliver = (ctx, from, payload) => setTimeout(() => {
    if (!state.open) return;
    let data = payload;
    if (typeof payload !== 'string') {
      data = new guestArrayBuffer(payload.byteLength);
      new Uint8Array(data).set(new Uint8Array(payload));
    }
    ctx.housePhotoSync.onDataMessage(from, data);
  }, 0);
  const channel = { readyState: 'open', bufferedAmount: 0, addEventListener() {}, removeEventListener() {} };
  host.houseRtc = {
    setDataPeer(id, on) {
      if (on && !state.open) { state.open = true; setTimeout(() => host.housePhotoSync.onDataOpen(id), 0); }
      if (!on && state.open) {
        state.open = false;
        setTimeout(() => { host.housePhotoSync.onDataClose(id); guest.housePhotoSync.onDataClose('host-1'); }, 0);
      }
      return true;
    },
    sendData(id, payload) {
      if (!state.open) return false;
      if (typeof payload === 'string') state.controls.push(JSON.parse(payload)); else state.chunks++;
      deliver(guest, 'host-1', payload);
      return true;
    },
    dataChannel: () => (state.open ? channel : null),
    dataMaxMessageSize: () => 0,
  };
  guest.houseRtc = {
    sendData(id, payload) { if (!state.open) return false; deliver(host, 'guest-1', payload); return true; },
    dataChannel: () => (state.open ? channel : null),
  };
  host.houseNet = { peerAllowedRooms: () => state.allowed.slice() };
  guest.houseNet = { canEnterRoom: room => state.allowed.includes(room) };
  // Host canvas encoder stand-ins: always a fresh JPEG of a chosen size (no EXIF by construction).
  host.createImageBitmap = async () => ({ width: 4000, height: 3000, close() {} });
  host.document = { createElement: () => ({ getContext: () => ({ drawImage() {} }), toBlob: cb => cb(JPEG(state.encodedSize)) }) };
  const gallery = { calls: [], remote: false, albums: null, blobs: [] };
  guest.houseGalleryRemote = () => gallery.remote;
  guest.houseGallerySync = {
    enterGuestIsolation: () => { gallery.calls.push('isolate'); gallery.remote = true; gallery.albums = []; },
    clearRemote: () => { gallery.calls.push('clear'); gallery.albums = []; },
    enterRemote: list => { gallery.calls.push('enter'); gallery.remote = true; gallery.albums = list; },
    updateRemote: list => { gallery.calls.push('update'); gallery.albums = list; },
    applyPhotoBlob: (id, tier, blob) => { gallery.blobs.push({ id, tier, size: blob.size }); },
    leaveRemote: () => { gallery.calls.push('leave'); gallery.remote = false; gallery.albums = null; },
    showMemoryPhoto() {},
  };
  vm.runInContext(`
    var albums = [
      { name: '海边/旅行', story: '第一天\\n' + ['', 'Users', 'example', 'secret', 'path.txt'].join('/') + '\\n看海', music: { secret: true }, typed: { 'b.jpg': '自己写的话' },
        wall: { 'a.jpg': 1000 },
        photos: [
          { name: 'a.jpg', taken: 1000, caption: 'A', video: false, thumb: TH, blob: FULL },
          { name: 'b.jpg', taken: 2000, caption: 'B', video: false, thumb: TH, blob: FULL },
          { name: 'clip.mov', taken: 3000, caption: '', video: true, thumb: TH, blob: VIDEO },
        ] },
      { name: '家', story: '', typed: {}, wall: {}, photos: [{ name: 'c.jpg', taken: 5, video: false, thumb: TH, blob: FULL }] },
    ];
    function onWall(album, photo) { const w = album.wall || {}; return Object.hasOwn(w, photo.name) && w[photo.name] === (photo.taken ?? null); }
    function captionOf(album, photo) { const t = album.typed || {}; return photo.name in t ? t[photo.name] : photo.caption || ''; }
  `, Object.assign(host, { TH: JPEG(900), FULL: JPEG(5000), VIDEO: new Blob(['not a picture'], { type: 'video/mp4' }) }));
  for (const ctx of [host, guest]) {
    vm.runInContext(read('net-protocol.js'), ctx);
    vm.runInContext(read('photo-sync.js'), ctx);
  }
  host.housePhotoSync.onHostSessionStart(['大厅', '影院']);
  guest.housePhotoSync.onGuestSessionStart('host-1', ['大厅', '影院']);
  const setAllowed = list => {
    state.allowed = ['大厅', '影院', ...list];
    host.housePhotoSync.onPermissionsChanged(state.allowed, { role: 'host', peers: [{ peerId: 'guest-1', role: 'guest', allowedRooms: state.allowed }] });
    guest.housePhotoSync.onPermissionsChanged(state.allowed, { role: 'guest' });
  };
  return { host, guest, state, gallery, setAllowed };
}

const settle = async (check, label, ms = 3000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (check()) return; await tick(10); }
  assert.fail('timeout: ' + label);
};

test('photo sync: nothing shared by default, memory-only manifest, chunked transfer, ACL, revoke', async () => {
  const { host, guest, state, gallery, setAllowed } = makePair();
  host.housePhotoSync.onPeerJoined('guest-1');
  await tick(30);
  assert.equal(state.open, false, 'no channel while 照片厅 / 回忆馆 are closed');
  assert.equal(state.controls.length, 0);

  // Only 回忆馆: only the starred photo is listed, without story, music, wall map or paths.
  assert.equal(gallery.remote, true, 'guest enters read-only isolation immediately at welcome (B5)');
  setAllowed(['回忆馆']);
  await settle(() => gallery.albums && gallery.albums.length === 1, 'memory manifest');
  const m1 = state.controls.find(m => m.t === 'manifest');
  assert.equal(m1.mode, 'memory');
  assert.equal(m1.albums.length, 1);
  assert.equal(m1.albums[0].photos.length, 1);
  const only = m1.albums[0].photos[0];
  assert.match(only.id, /^[0-9a-f]{8}$/);
  assert.equal(only.star, true);
  assert.equal(m1.albums[0].story, '');
  const wire = JSON.stringify(m1);
  for (const leak of ['music', 'wall', 'typed', 'secret', '/Users', 'blob']) assert.ok(!wire.includes(leak), leak);
  assert.equal(gallery.albums[0].photos[0]._remote, true);
  assert.equal(gallery.albums[0].music, null);

  // Covers / starred thumbs are prefetched in 16 KiB chunks and reassembled exactly.
  await settle(() => gallery.blobs.length >= 1, 'thumb arrives');
  assert.deepEqual(gallery.blobs[0], { id: only.id, tier: 'thumb', size: 40_000 });
  assert.equal(state.chunks, Math.ceil(40_000 / 16384));

  // A forged request for an unlisted id is refused.
  guest.houseRtc.sendData('host-1', JSON.stringify({ t: 'get', gen: m1.gen, req: 999, id: 'deadbeef', tier: 'hd' }));
  await settle(() => state.controls.some(m => m.t === 'err' && m.req === 999), 'denied');
  assert.equal(state.controls.find(m => m.req === 999).reason, 'denied');

  // Opening 照片厅: full manifest, typed words win, story keeps lines but drops the local path line.
  setAllowed(['照片厅', '回忆馆']);
  await settle(() => state.controls.filter(m => m.t === 'manifest').length === 2 && gallery.albums.length === 2, 'all manifest');
  const m2 = state.controls.filter(m => m.t === 'manifest')[1];
  assert.equal(m2.mode, 'all');
  assert.equal(m2.albums[0].name, '海边/旅行');
  assert.equal(m2.albums[0].story, '第一天\n看海');
  assert.equal(m2.albums[0].photos[1].caption, '自己写的话');
  assert.equal(m2.albums[0].photos[0].id, only.id, 'session ids are stable');
  assert.deepEqual(gallery.calls, ['isolate', 'update', 'update']);

  // HD of the video: poster only (the mp4 never leaves the host).
  const video = m2.albums[0].photos[2];
  assert.equal(video.video, true);
  guest.housePhotoSync.request(video.id, 'hd', true);
  await settle(() => gallery.blobs.some(b => b.id === video.id), 'video poster');

  // Host edits albums: generation bumps and a fresh manifest is pushed.
  host.housePhotoSync.onHostAlbumsChanged();
  await settle(() => state.controls.filter(m => m.t === 'manifest').length === 3, 'regenerated');
  assert.equal(state.controls.filter(m => m.t === 'manifest')[2].gen, m2.gen + 1);

  // Host view nudge is throttled and only goes to 照片厅 guests.
  host.housePhotoSync.notifyHostView(1, 0);
  host.housePhotoSync.notifyHostView(0, 1);
  await settle(() => state.controls.some(m => m.t === 'view'), 'view');
  await tick(50);
  assert.equal(state.controls.filter(m => m.t === 'view').length, 1);

  // Closing both rooms: revoke wipes remote photos while staying isolated; teardown restores local albums.
  setAllowed([]);
  await settle(() => state.controls.some(m => m.t === 'revoke'), 'revoke');
  await settle(() => gallery.calls.includes('clear') && gallery.albums.length === 0, 'cleared');
  assert.equal(gallery.remote, true, 'guest stays read-only isolated after revocation (B5)');
  await settle(() => !state.open, 'channel closed', 3000);
  assert.equal(guest.housePhotoSync.debug().thumbs, 0);
  host.housePhotoSync.onSessionEnd();
  guest.housePhotoSync.onSessionEnd();
  assert.equal(gallery.calls.at(-1), 'leave');
  assert.equal(gallery.remote, false, 'local albums restored only on full teardown');
});

test('photo sync: oversized encodes are refused instead of sent', async () => {
  const { host, state, gallery, guest, setAllowed } = makePair({ encodedSize: 3 * 1024 * 1024 });
  host.housePhotoSync.onPeerJoined('guest-1');
  setAllowed(['照片厅']);
  await settle(() => gallery.albums && gallery.albums.length > 0, 'manifest');
  await settle(() => state.controls.some(m => m.t === 'err' && m.reason === 'unavailable'), 'too big refused');
  assert.equal(state.chunks, 0);
  assert.equal(gallery.blobs.length, 0);
  host.housePhotoSync.onSessionEnd();
  guest.housePhotoSync.onSessionEnd();
});

test('Codex B3/B5 regressions: guest rejects unauthorized & stale manifests and stays isolated on channel close', async () => {
  const { host, guest, state, gallery, setAllowed } = makePair();
  host.housePhotoSync.onPeerJoined('guest-1');
  setAllowed(['回忆馆']);
  await settle(() => gallery.albums && gallery.albums.length === 1, 'memory manifest');
  const m1 = state.controls.find(m => m.t === 'manifest');
  // Unauthorized 'all' manifest while guest only has 回忆馆 must be rejected.
  guest.housePhotoSync.onDataMessage('host-1', JSON.stringify({
    t: 'manifest', gen: m1.gen + 1, mode: 'all',
    albums: [{ name: 'Leak', story: '', photos: [{ id: '11223344', name: 'x.jpg', taken: 1, video: false, caption: '', star: false, w: 10, h: 10 }] }],
  }));
  assert.equal(gallery.albums.length, 1);
  assert.notEqual(gallery.albums[0].name, 'Leak');
  // Revoke, then inject stale manifest with gen <= m1.gen -> must be rejected!
  setAllowed([]);
  await settle(() => gallery.albums.length === 0, 'cleared');
  guest.housePhotoSync.onDataMessage('host-1', JSON.stringify({
    t: 'manifest', gen: m1.gen, mode: 'memory',
    albums: [{ name: 'Stale', story: '', photos: [{ id: '11223344', name: 'x.jpg', taken: 1, video: false, caption: '', star: true, w: 10, h: 10 }] }],
  }));
  assert.equal(gallery.albums.length, 0);
  assert.equal(gallery.remote, true, 'still isolated after stale manifest attempt');
  host.housePhotoSync.onSessionEnd();
  guest.housePhotoSync.onSessionEnd();
  assert.equal(gallery.remote, false);
});

test('Codex B1/B2 regressions: relay preserves unequal guest ACLs on unrelated update_rooms & never rate-limits pure revoke', async () => {
  const relay = createRelayServer({ host: '127.0.0.1', port: 0, heartbeatMs: 0 });
  const { port } = await relay.start();
  const host = client(port), guestA = client(port), guestB = client(port);
  try {
    await Promise.all([host.opened, guestA.opened, guestB.opened]);
    host.send({ type: 'create_room', name: '房主', shirt: '#e52521', allowedRooms: ['照片厅', '回忆馆'] });
    const created = await host.next(m => m.type === 'room_created', 'created');
    guestA.send({ type: 'knock', roomId: created.roomId, inviteCode: created.inviteCode, name: 'A', shirt: '#112233' });
    const kA = await host.next(m => m.type === 'knock_request', 'kA');
    host.send({ type: 'admit', knockId: kA.knockId, allowedRooms: ['照片厅', '回忆馆'] });
    await guestA.next(m => m.type === 'welcome', 'wA');
    guestB.send({ type: 'knock', roomId: created.roomId, inviteCode: created.inviteCode, name: 'B', shirt: '#332211' });
    const kB = await host.next(m => m.type === 'knock_request', 'kB');
    // Guest B admitted with 回忆馆 only (NO 照片厅!)
    host.send({ type: 'admit', knockId: kB.knockId, allowedRooms: ['回忆馆'] });
    const wB = await guestB.next(m => m.type === 'welcome', 'wB');
    assert.ok(!wB.allowedRooms.includes('照片厅'));
    // Toggle an unrelated room (花园): Guest B MUST NOT suddenly gain 照片厅!
    host.send({ type: 'update_rooms', allowedRooms: ['照片厅', '回忆馆', '花园'] });
    const uB = await guestB.next(m => m.type === 'rooms_updated', 'uB');
    assert.ok(uB.allowedRooms.includes('花园'));
    assert.ok(!uB.allowedRooms.includes('照片厅'), 'Guest B must NOT gain 照片厅 on unrelated toggle (B1)');
    // Exhaust the 6-per-5s addition rate limit, then issue a pure revocation closing 回忆馆 -> MUST succeed!
    for (let i = 0; i < 7; i++) {
      host.send({ type: 'update_rooms', allowedRooms: i % 2 ? ['照片厅', '回忆馆', '花园'] : ['照片厅', '回忆馆', '音乐室'] });
      await host.next(m => m.type === 'rooms_updated', 'loop ' + i);
    }
    host.send({ type: 'update_rooms', allowedRooms: [] });
    const revokedB = await guestB.next(m => m.type === 'rooms_updated' && !m.allowedRooms.includes('回忆馆'), 'revokedB');
    assert.deepEqual(revokedB.allowedRooms, ['大厅', '影院']);
  } finally {
    host.ws.close(); guestA.ws.close(); guestB.ws.close();
    await relay.close();
  }
});

// ------------------------------------------------------------ opt-in real browser runs: node tools/photo-share-test.mjs --e2e
if (process.argv.includes('--e2e')) {
  const { existsSync, mkdtempSync } = await import('node:fs');
  const { spawn } = await import('node:child_process');
  const { tmpdir } = await import('node:os');
  const path = await import('node:path');

  class Cdp {
    constructor(url) {
      this.ws = new WebSocket(url);
      this.id = 0;
      this.pending = new Map();
      this.errors = [];
      this.opened = new Promise((ok, fail) => { this.ws.onopen = ok; this.ws.onerror = fail; });
      this.ws.onmessage = ev => {
        const msg = JSON.parse(String(ev.data));
        if (msg.id && this.pending.has(msg.id)) {
          const { ok, fail } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) fail(new Error(msg.error.message)); else ok(msg.result);
        } else if (msg.method === 'Runtime.exceptionThrown') {
          this.errors.push(msg.params.exceptionDetails?.exception?.description || msg.params.exceptionDetails?.text);
        }
      };
    }
    send(method, params = {}, sessionId) {
      const id = ++this.id;
      return new Promise((ok, fail) => {
        this.pending.set(id, { ok, fail });
        this.ws.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }));
      });
    }
    async eval(sessionId, expression) {
      const res = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
      if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
      return res.result?.value;
    }
    async waitFor(sessionId, expression, label, ms = 15_000) {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        if (await this.eval(sessionId, expression)) return true;
        await tick(120);
      }
      throw new Error('Timed out waiting for ' + label);
    }
  }

  const box = room => `document.querySelector('#mpPanel input[type=checkbox][value="${room}"]')`;
  const JPG_FN = `const jpg = (color, w, h) => new Promise(ok => { const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d'); g.fillStyle = color; g.fillRect(0, 0, w, h); c.toBlob(ok, 'image/jpeg', 0.9); });`;

  // Host with two albums (one ★), a guest admitted with no photo rooms open.
  async function session({ guestRtc }) {
    const bin = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium'].filter(Boolean).find(p => existsSync(p));
    assert.ok(bin, 'Chrome binary not found');
    const relay = createRelayServer({ port: 0, heartbeatMs: 25_000 });
    const { port } = await relay.start();
    const chrome = spawn(bin, ['--headless=new', '--remote-debugging-port=0',
      `--user-data-dir=${mkdtempSync(path.join(tmpdir(), 'photo-e2e-'))}`, '--window-size=1280,800',
      '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
      '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows', '--no-first-run', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
    const cleanup = async () => { cdp?.ws.close(); chrome.kill('SIGKILL'); await relay.close(); };
    let cdp;
    try {
      const endpoint = await new Promise((ok, fail) => {
        let err = '';
        const t = setTimeout(() => fail(new Error('Chrome did not start')), 15_000);
        chrome.stderr.on('data', c => { err += c; const m = err.match(/DevTools listening on (ws:\/\/\S+)/); if (m) { clearTimeout(t); ok(m[1]); } });
      });
      cdp = new Cdp(endpoint);
      await cdp.opened;
      const openTab = async url => {
        const { browserContextId } = await cdp.send('Target.createBrowserContext');
        const { targetId } = await cdp.send('Target.createTarget', { url, browserContextId, newWindow: true });
        const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
        await cdp.send('Runtime.enable', {}, sessionId);
        return sessionId;
      };
      const host = await openTab(`http://127.0.0.1:${port}/arcade/`);
      await cdp.waitFor(host, 'Boolean(window.houseNet && window.houseGallerySync && document.getElementById("mpTrigger"))', 'host page');
      await cdp.eval(host, `(async () => {
        document.querySelector('#menu button')?.click();
        await galleryReady;
        ${JPG_FN}
        const photo = async (name, taken, color) => ({ name, taken, caption: name + ' words', video: false,
          blob: await jpg(color, 1600, 1200), thumb: await jpg(color, 1024, 768) });
        await commitAlbums([
          { name: '海边', story: '第一天看海', music: null, typed: {}, wall: { 'a.jpg': 1000 },
            photos: [await photo('a.jpg', 1000, '#e33'), await photo('b.jpg', 2000, '#3e3')] },
          { name: '山里', story: '', music: null, typed: {}, wall: {}, photos: [await photo('c.jpg', 3000, '#33e')] },
        ]);
        await arrange(-1, 0);
        document.getElementById('mpTrigger').click();
        [...document.querySelectorAll('#mpPanel button')].find(b => b.textContent.includes('创建房间')).click();
      })()`);
      await cdp.waitFor(host, 'document.querySelector("#mpPanel input[readonly]")?.value', 'invite');
      const invite = await cdp.eval(host, 'document.querySelector("#mpPanel input[readonly]").value');
      const guest = await openTab(invite);
      await cdp.waitFor(guest, 'Boolean(document.getElementById("mpKnock"))', 'knock dialog');
      // Without WebRTC on the guest, no real transfer can interfere with gallery assertions.
      if (!guestRtc) await cdp.eval(guest, 'window.RTCPeerConnection = undefined');
      await cdp.eval(guest, `document.querySelector('#menu button')?.click();
        [...document.querySelectorAll('#mpKnock button')].find(b => b.textContent === '敲门').click();`);
      await cdp.waitFor(host, '[...document.querySelectorAll("#mpPanel button")].some(b => b.textContent === "允许")', 'admit');
      await cdp.eval(host, '[...document.querySelectorAll("#mpPanel button")].find(b => b.textContent === "允许").click()');
      await cdp.waitFor(guest, 'window.houseNet.isGuest() && !switching', 'guest online');
      return { cdp, host, guest, cleanup };
    } catch (error) {
      await cleanup();
      throw error;
    }
  }

  test('real Chrome: live photo-room toggles + read-only guest gallery, memory view, in-place blobs, revoke', async () => {
    const { cdp, host, guest, cleanup } = await session({ guestRtc: false });
    try {
      // Opt-in: both photo rooms start closed, the guest cannot walk in.
      assert.equal(await cdp.eval(host, `${box('照片厅')}.checked || ${box('回忆馆')}.checked`), false);
      assert.equal(await cdp.eval(guest, `travel('照片厅').then(() => currentRoomName())`), '大厅');
      assert.equal(await cdp.eval(guest, 'window.houseGalleryRemote() && albums.length === 0'), true, 'guest isolated immediately on welcome (B5)');

      // Live toggle over the relay.
      await cdp.eval(host, `${box('照片厅')}.click()`);
      await cdp.waitFor(guest, 'window.houseNet.canEnterRoom("照片厅") && !window.houseNet.canEnterRoom("回忆馆")', 'guest may enter 照片厅');

      // The guest's gallery shows remote albums (here handed over directly; transport is tested in node).
      await cdp.eval(guest, `(async () => {
        ${JPG_FN}
        window.__thumb = await jpg('#e33', 512, 384);
        window.__hd = await jpg('#e33', 1600, 1200);
        const p = (id, name, star) => ({ id, name, caption: name + ' 说明', taken: 1000, video: false, star, thumb: null, blob: null, _remote: true });
        window.__remote = [
          { name: '海边', story: '第一天看海', music: null, typed: {}, wall: {}, _remote: true, photos: [p('0000000a', 'a.jpg', true), p('0000000b', 'b.jpg', false)] },
          { name: '山里', story: '', music: null, typed: {}, wall: {}, _remote: true, photos: [p('0000000c', 'c.jpg', false)] },
        ];
        window.houseGallerySync.enterRemote(window.__remote);
      })()`);
      await cdp.waitFor(guest, 'window.houseGalleryRemote() && !switching && items.filter(i => i.type === "door").length === 2', 'remote hallway');
      assert.equal(await cdp.eval(guest, 'items.some(i => i.type === "easel")'), false, 'no 📁 easel for guests');
      assert.equal(await cdp.eval(guest, 'items.filter(i => i.type === "door").every(d => !d.cover && d.coverId)'), true);
      // A door cover arrives: swapped in place.
      await cdp.eval(guest, `window.houseGallerySync.applyPhotoBlob('0000000a', 'thumb', window.__thumb)`);
      assert.equal(await cdp.eval(guest, 'Boolean(items.find(d => d.coverId === "0000000a").cover)'), true);

      // Read-only everywhere.
      assert.equal(await cdp.eval(guest, 'commitAlbums([]).then(() => "wrote", e => e.message)'), 'guest_read_only');
      await cdp.eval(guest, 'backupAction()');
      assert.match(await cdp.eval(guest, 'menuNote.textContent'), /只读/);
      assert.equal(await cdp.eval(guest, 'onWall(albums[0], albums[0].photos[0]) && !onWall(albums[0], albums[0].photos[1])'), true);

      // Into album 0, photo 1: placeholders, read-only viewer, HD swapped into the open lightbox.
      await cdp.eval(guest, `travel('照片厅', 0, 1)`);
      await cdp.waitFor(guest, '!viewer.hidden && place === 0 && shown === 1 && !switching', 'guest lightbox');
      // a.jpg's thumb already arrived (door cover), b.jpg is still on its way.
      assert.equal(await cdp.eval(guest, '!items.find(i => i.pid === "0000000a").placeholder'), true);
      assert.equal(await cdp.eval(guest, 'items.find(i => i.pid === "0000000b").placeholder'), true);
      assert.equal(await cdp.eval(guest, 'document.querySelector(".viewer-star").hidden && document.querySelector(".viewer-note").hidden'), true);
      assert.equal(await cdp.eval(guest, 'window.houseNet.currentSub()'), 0);
      const before = await cdp.eval(guest, 'document.getElementById("big").getAttribute("src")');
      await cdp.eval(guest, `window.houseGallerySync.applyPhotoBlob('0000000b', 'hd', window.__hd)`);
      const after = await cdp.eval(guest, 'document.getElementById("big").getAttribute("src")');
      assert.ok(after && after !== before, 'HD swapped into the open viewer');
      assert.equal(await cdp.eval(guest, '!items.find(i => i.pid === "0000000b").placeholder'), true, 'wall frame upgraded in place');
      await cdp.eval(guest, 'toggleWall(1); writeCaption(1);');   // both must be no-ops
      assert.equal(await cdp.eval(guest, 'albums[0].photos[1].star'), false);
      await cdp.eval(guest, 'hide(); galleryPrompt()');
      assert.equal(await cdp.eval(guest, 'document.getElementById("photoButtons").hidden && document.getElementById("pickMusic").hidden'), true);
      assert.match(await cdp.eval(guest, 'galleryPrompt() || ""'), /只读/);

      // A new manifest with fewer albums while inside album 0 keeps things consistent.
      await cdp.eval(guest, 'window.houseGallerySync.updateRemote([window.__remote[0]])');
      await cdp.waitFor(guest, '!switching && albums.length === 1', 'update applied');

      // Memory-only view of a ★ photo.
      assert.equal(await cdp.eval(guest, 'window.houseGallerySync.showMemoryPhoto(0, 0)'), true);
      await cdp.waitFor(guest, '!viewer.hidden && document.getElementById("big").getAttribute("src")', 'memory photo');
      await cdp.eval(guest, 'hide()');

      // Host closes 照片厅 while the guest stands inside it: back to 大厅, remote albums wiped while staying isolated.
      await cdp.eval(host, `${box('照片厅')}.click()`);
      await cdp.waitFor(guest, 'window.houseGalleryRemote() && albums.length === 0 && currentRoomName() === "大厅" && !switching',
        'guest relocated and cleared', 20_000);
      assert.equal(await cdp.eval(host, 'albums.length'), 2, "the host's albums are untouched");
      // Leaving the room ends guest isolation and restores local mode cleanly.
      await cdp.eval(guest, 'window.housePhotoSync.onSessionEnd()');
      assert.equal(await cdp.eval(guest, 'window.houseGalleryRemote()'), false);
      assert.deepEqual(cdp.errors, [], 'no page exceptions');
    } finally {
      await cleanup();
    }
  });

  test('real Chrome: P2P photo transfer over the house-photos DataChannel', async t => {
    const { cdp, host, guest, cleanup } = await session({ guestRtc: true });
    try {
      await cdp.eval(host, `${box('回忆馆')}.click()`);
      let connected = true;
      try {
        await cdp.waitFor(guest, 'window.houseGalleryRemote() && albums.length === 1', 'memory manifest over WebRTC', 20_000);
      } catch { connected = false; }
      if (!connected) {
        t.skip('WebRTC ICE never connected between two local headless tabs on this machine (only a VPN/TUN host '
          + 'interface is offered). Transport logic is covered by the node two-context test above.');
        return;
      }
      assert.equal(await cdp.eval(guest, 'albums[0].photos.length'), 1);
      await cdp.waitFor(guest, 'albums[0].photos[0].thumb instanceof Blob', 'starred thumb over P2P', 20_000);
      await cdp.eval(host, `${box('照片厅')}.click()`);
      await cdp.waitFor(guest, 'albums.length === 2', 'full manifest', 20_000);
      await cdp.eval(host, `travel('照片厅', 1)`);
      await cdp.waitFor(guest, 'document.getElementById("photoNudge")?.textContent.includes("山里")', 'nudge banner');
      assert.deepEqual(cdp.errors, []);
    } finally {
      await cleanup();
    }
  });
}
