// Node only: Hall 256k Jukebox (protocol, relay queue, WebRTC music/voice/screen separation,
// houseMusicBridge, stereo 6.1 remote stage), Host background keepalive (relay 3-strike heartbeat,
// Swift App Nap + native timer, Win32 WebView2 anti-throttling), and browser whole-page fullscreen.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import { createRelayServer } from '../server/relay.mjs';

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

async function openClient(port) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const log = [];
  let closed = false;
  ws.addEventListener('message', e => log.push(JSON.parse(String(e.data))));
  ws.addEventListener('close', () => { closed = true; });
  await new Promise((ok, fail) => { ws.addEventListener('open', ok, { once: true }); ws.addEventListener('error', fail, { once: true }); });
  const until = async (pred, label) => {
    for (let i = 0; i < 300; i++) {
      const hit = log.find(pred);
      if (hit) return hit;
      await new Promise(r => setTimeout(r, 10));
    }
    throw new Error('Timed out waiting for ' + label);
  };
  return {
    log, until, isClosed: () => closed, close: () => ws.close(),
    send: o => ws.send(JSON.stringify({ v: 1, ...o })),
  };
}

test('net-protocol: stereo_request, stereo_queue_op, and rtc_state musicSharing validation', () => {
  const ctx = vm.createContext({ URL });
  vm.runInContext(read('arcade/net-protocol.js'), ctx);
  const { validateClientMessage: v } = ctx.houseNetProtocol;

  const r1 = v({ v: 1, type: 'rtc_state', mic: false, speaking: false, sharing: false, radio: false, musicSharing: true, musicStreamId: 'house-music-123' });
  assert.equal(r1.ok, true);
  assert.equal(r1.msg.musicSharing, true);
  assert.equal(r1.msg.musicStreamId, 'house-music-123');

  const rBad = v({ v: 1, type: 'rtc_state', mic: false, speaking: false, sharing: false, radio: false, musicSharing: true, musicStreamId: 'bad id!@#' });
  assert.equal(rBad.ok, true);
  assert.equal(rBad.msg.musicStreamId, '');

  const q1 = v({ v: 1, type: 'stereo_request', query: '晴天 周杰伦', url: '' });
  assert.equal(q1.ok, true);
  assert.equal(q1.msg.query, '晴天 周杰伦');

  const qUrl = v({ v: 1, type: 'stereo_request', query: '', url: 'https://music.163.com/#/song?id=186016' });
  assert.equal(qUrl.ok, true);
  assert.match(qUrl.msg.url, /music\.163\.com/);

  assert.equal(v({ v: 1, type: 'stereo_request', query: '', url: 'https://evil.example.com/x' }).ok, false);
  assert.equal(v({ v: 1, type: 'stereo_request', query: '   ', url: '' }).ok, false);

  assert.equal(v({ v: 1, type: 'stereo_queue_op', op: 'play', id: 'abcd1234' }).ok, true);
  assert.equal(v({ v: 1, type: 'stereo_queue_op', op: 'clear', id: '' }).ok, true);
  assert.equal(v({ v: 1, type: 'stereo_queue_op', op: 'drop', id: '1' }).ok, false);
});

test('relay: jukebox queue requests, host-only ops, welcome sync, and rtc_state musicSharing', async () => {
  const relay = createRelayServer({ port: 0, heartbeatMs: 0, joinTimeoutMs: 0 });
  const { port } = await relay.start();
  const sockets = [];
  try {
    const host = await openClient(port); sockets.push(host);
    host.send({ type: 'create_room', name: 'VIP房主', shirt: '#e52521' });
    const created = await host.until(m => m.type === 'room_created', 'room_created');
    assert.deepEqual(created.jukeboxQueue, []);

    const guest = await openClient(port); sockets.push(guest);
    guest.send({ type: 'knock', roomId: created.roomId, inviteCode: created.inviteCode, name: '好友A', shirt: '#3b82f6' });
    const knock = await host.until(m => m.type === 'knock_request', 'knock');
    host.send({ type: 'admit', knockId: knock.knockId });
    const welcome = await guest.until(m => m.type === 'welcome', 'welcome');
    assert.deepEqual(welcome.jukeboxQueue, []);

    // Guest requests a song -> both host & guest receive stereo_queue
    guest.send({ type: 'stereo_request', query: '夜曲 周杰伦', url: '' });
    const qHost = await host.until(m => m.type === 'stereo_queue', 'host queue');
    const qGuest = await guest.until(m => m.type === 'stereo_queue', 'guest queue');
    assert.equal(qHost.queue.length, 1);
    assert.equal(qHost.queue[0].query, '夜曲 周杰伦');
    assert.equal(qGuest.queue.length, 1);
    const id = qHost.queue[0].id;

    // Guest cannot clear host queue
    host.log.length = 0;
    guest.send({ type: 'stereo_queue_op', op: 'clear', id: '' });
    guest.send({ type: 'ping', t0: 1 });
    await guest.until(m => m.type === 'pong' && m.t0 === 1, 'pong');
    assert.equal(host.log.filter(m => m.type === 'stereo_queue').length, 0);

    // Host broadcasts musicSharing rtc_state
    host.send({ type: 'rtc_state', mic: false, speaking: false, sharing: false, radio: false, musicSharing: true, musicStreamId: 'jukebox-s1' });
    const rs = await guest.until(m => m.type === 'peer_rtc_state' && m.musicSharing === true, 'musicSharing');
    assert.equal(rs.musicStreamId, 'jukebox-s1');

    // Host plays queued item -> removed from pending queue and broadcast
    host.log.length = 0; guest.log.length = 0;
    host.send({ type: 'stereo_queue_op', op: 'play', id });
    const after = await guest.until(m => m.type === 'stereo_queue', 'after play');
    assert.equal(after.queue.length, 0);
  } finally {
    for (const s of sockets) s.close();
    await relay.close();
  }
});

test('relay: 3-strike heartbeat tolerance and any-message liveness reset', async () => {
  const relay = createRelayServer({ port: 0, heartbeatMs: 60, joinTimeoutMs: 0 });
  const { port } = await relay.start();
  try {
    const c = await openClient(port);
    c.send({ type: 'create_room', name: '房主', shirt: '#e52521' });
    await c.until(m => m.type === 'room_created', 'room_created');
    // Sending app-level pings keeps the connection alive even across multiple heartbeat ticks
    for (let i = 0; i < 4; i++) {
      await new Promise(r => setTimeout(r, 45));
      c.send({ type: 'ping', t0: 100 + i });
    }
    assert.equal(c.isClosed(), false);
    c.close();
  } finally {
    await relay.close();
  }
});

test('rtc.js & tvbridge.js: bare-VM safe, music stream APIs & houseMusicBridge exported', () => {
  const ctx = vm.createContext({ URL, setTimeout, clearTimeout, setInterval, clearInterval });
  vm.runInContext(read('arcade/net-protocol.js'), ctx);
  vm.runInContext(read('arcade/rtc.js'), ctx);
  vm.runInContext(read('arcade/tvbridge.js'), ctx);
  assert.equal(typeof ctx.houseRtc.startMusicStream, 'function');
  assert.equal(typeof ctx.houseRtc.stopMusicStream, 'function');
  assert.equal(ctx.houseRtc.state().musicSharing, false);
  assert.equal(typeof ctx.houseMusicBridge.supported, 'function');
  assert.equal(typeof ctx.houseMusicBridge.start, 'function');
  assert.equal(typeof ctx.houseMusicBridge.stop, 'function');
  assert.equal(ctx.houseMusicBridge.supported(), false);
});

test('browser whole-page fullscreen never unlocks mouse-look; sub-element fullscreen still does', () => {
  const home = read('arcade/home.js'), imm = read('arcade/immersion.js');
  const between = (src, from, to) => {
    const a = src.indexOf(from), b = src.indexOf(to, a);
    assert.ok(a >= 0 && b > a);
    return src.slice(a, b + to.length);
  };
  const MOUSE_LOOK = between(home.slice(home.indexOf('// ---------------------------------------------------------------- mouse-look')), '(()=>{', '\n})();');
  const fsListeners = [];
  let requested = 0, exited = 0, lockedEl = null;
  const docEl = {
    requestFullscreen() { requested++; env.document.fullscreenElement = docEl; fsListeners.forEach(f => f()); },
  };
  const body = { classList: { toggle() {}, add() {}, remove() {} }, appendChild() {} };
  const env = vm.createContext({
    console,
    performance: { now: () => 1000 },
    setTimeout: () => 0, requestAnimationFrame: () => {},
    matchMedia: () => ({ matches: true }),
    document: {
      body, documentElement: docEl, activeElement: body, hidden: false, fullscreenElement: null,
      get pointerLockElement() { return lockedEl; },
      exitFullscreen() { exited++; env.document.fullscreenElement = null; fsListeners.forEach(f => f()); },
      exitPointerLock() { lockedEl = null; },
      getElementById: () => null, createElement: () => ({ classList: { toggle() {}, add() {}, remove() {} }, appendChild() {}, replaceChildren() {}, setAttribute() {}, addEventListener() {} }),
      querySelector: () => null,
      addEventListener: (t, f) => { if (t === 'fullscreenchange') fsListeners.push(f); },
    },
    addEventListener: () => {},
    canvas: { clientWidth: 800, clientHeight: 600, requestPointerLock() { lockedEl = env.canvas; } },
    menuOpen: false, shown: -1, playing: false, switching: false, desk: { open: false }, scene: '大厅',
    kid: { x: 0, z: 0, face: 0, seated: null, level: 0 }, keys: new Set(),
    cameraInput: () => true, clearKeys: () => {}, resetPointers: () => {},
    currentRoomName: () => '大厅', inRoom: () => false, byChair: () => false, nearbyDoor: () => undefined,
    indoorFocus: () => null, galleryKey: () => false, firstPerson: false, musicOn: true,
  });
  env.window = env;
  vm.runInContext(MOUSE_LOOK, env);
  vm.runInContext(imm, env);

  assert.equal(env.houseFullscreen.supported(), true);
  assert.equal(env.houseFullscreen.active(), false);
  env.houseFullscreen.toggle();
  assert.equal(requested, 1);
  assert.equal(env.houseFullscreen.active(), true);
  // Whole-page fullscreen MUST NOT count as a cursor-blocking surface
  assert.equal(env.houseLook.surface(), false);
  assert.equal(env.houseLook.blocked(), false);

  // Sub-element fullscreen (e.g. a <video>) MUST still count as a blocking surface
  env.document.fullscreenElement = { tagName: 'VIDEO' };
  assert.equal(env.houseLook.surface(), true);

  env.document.fullscreenElement = docEl;
  env.houseFullscreen.toggle();
  assert.equal(exited, 1);
  assert.equal(env.houseFullscreen.active(), false);
});

test('native keepAlive wiring present in macOS Swift, Windows C++20, and net.js', () => {
  const swift = read('desktop/mac/HouseDesktop.swift');
  const win = read('desktop/win/src/dcomp_shell.cpp');
  const net = read('arcade/net.js');
  assert.match(swift, /beginActivity\(/);
  assert.match(swift, /action == "keepAlive"/);
  assert.match(swift, /window\.houseNet\?\.keepAliveTick\?\.\(\)/);
  assert.match(swift, /\/music-stream/);
  assert.match(win, /--disable-background-timer-throttling/);
  assert.match(win, /SetThreadExecutionState/);
  assert.match(net, /keepAliveTick/);
  assert.match(net, /action:\s*'keepAlive'/);
});
