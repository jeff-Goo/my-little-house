import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { createRelayServer, mintTurnCredentials } from '../server/relay.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ARCADE = path.join(ROOT, 'arcade');
const DEPLOY = path.join(ROOT, 'deploy/hk-vps');
const RUN_E2E = process.argv.includes('--e2e');
const SHOTS_IDX = process.argv.indexOf('--shots');
const SHOTS_DIR = SHOTS_IDX >= 0 && process.argv[SHOTS_IDX + 1]
  ? path.resolve(process.argv[SHOTS_IDX + 1])
  : '';

const readArcade = f => readFileSync(path.join(ARCADE, f), 'utf8');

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
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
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
  send(obj) { this.ws.send(JSON.stringify({ v: 1, ...obj })); }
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
  close() { if (this.ws.readyState < 2) this.ws.close(); }
}

async function openClient(port) {
  const c = new JsonWs(`ws://127.0.0.1:${port}/ws`);
  await c.opened;
  return c;
}

test('Phase 2 protocol extensions, TURN HMAC-SHA1 vector, and HK VPS deploy kit checks', () => {
  const ctx = vm.createContext({ URL, TextEncoder });
  ctx.window = ctx;
  vm.runInContext(readArcade('net-protocol.js'), ctx, { filename: 'net-protocol.js' });
  const proto = ctx.houseNetProtocol;
  assert.ok(proto.OPTIONAL_ROOMS.includes('音乐室'));
  assert.ok(Object.isFrozen(proto.RTC_LIMITS));
  assert.equal(proto.RTC_LIMITS.maxSdpBytes, 16384);
  assert.equal(proto.RTC_LIMITS.maxIceBatch, 8);

  // Valid & invalid RTC / cinema live / piano / pet_cat messages
  assert.equal(proto.validateClientMessage({ v: 1, type: 'cinema_state', mode: 'live', src: '', title: '直播', playing: true, pos: 0, rate: 1 }).ok, true);
  assert.equal(proto.validateClientMessage({ v: 1, type: 'rtc_offer', to: 'guest-1', sdp: 'v=0\r\n' }).ok, true);
  assert.equal(proto.validateClientMessage({ v: 1, type: 'rtc_offer', to: 'guest-1', sdp: 'a'.repeat(16385) }).ok, false);
  assert.equal(proto.validateClientMessage({ v: 1, type: 'rtc_ice', to: 'guest-1', cands: [{ candidate: 'cand:1', sdpMid: '0', sdpMLineIndex: 0 }] }).ok, true);
  assert.equal(proto.validateClientMessage({ v: 1, type: 'rtc_ice', to: 'guest-1', cands: Array.from({ length: 9 }, () => ({ candidate: 'c' })) }).ok, false);
  assert.equal(proto.validateClientMessage({ v: 1, type: 'rtc_state', mic: true, speaking: false, sharing: true }).ok, true);
  assert.equal(proto.validateClientMessage({ v: 1, type: 'piano_note', key: 12, vel: 0.8 }).ok, true);
  assert.equal(proto.validateClientMessage({ v: 1, type: 'piano_note', key: 25, vel: 0.8 }).ok, false);
  assert.equal(proto.validateClientMessage({ v: 1, type: 'piano_note', key: -13, vel: 0.8 }).ok, false);
  for (const key of [-12, 13, 24]) assert.equal(proto.validateClientMessage({ v: 1, type: 'piano_note', key, vel: 0.8 }).ok, true);
  assert.equal(proto.validateClientMessage({ v: 1, type: 'pet_cat', room: '大厅' }).ok, true);

  // TURN HMAC-SHA1 vector & placeholder rejection
  const secret = 'test-turn-secret-hex-0123456789';
  const expiresAt = 1797264000_000;
  const urls = ['turns:turn.example.com:5349?transport=tcp'];
  const creds = mintTurnCredentials({ peerId: 'host-abcd', expiresAt, turnSecret: secret, turnUrls: urls });
  const expectedUser = '1797264000:host-abcd';
  const expectedPass = createHmac('sha1', secret).update(expectedUser).digest('base64');
  assert.equal(creds.relayOnlyDefault, true);
  assert.equal(creds.iceServers[0].username, expectedUser);
  assert.equal(creds.iceServers[0].credential, expectedPass);
  assert.deepEqual(mintTurnCredentials({ peerId: 'host-abcd', expiresAt, turnSecret: 'CHANGE_ME_HEX_SECRET', turnUrls: urls }).iceServers, []);
  assert.deepEqual(mintTurnCredentials({ peerId: 'host-abcd', expiresAt, turnSecret: '', turnUrls: urls }).iceServers, []);

  // HK VPS deploy kit static verification
  const bashCheck = spawnSync('bash', ['-n', path.join(DEPLOY, 'setup-ubuntu.sh')], { encoding: 'utf8' });
  assert.equal(bashCheck.status, 0, bashCheck.stderr);
  const turnConf = readFileSync(path.join(DEPLOY, 'turnserver.conf'), 'utf8');
  assert.match(turnConf, /use-auth-secret/);
  assert.match(turnConf, /no-cli/);
  assert.match(turnConf, /denied-peer-ip=10\.0\.0\.0/);
  assert.match(turnConf, /denied-peer-ip=198\.18\.0\.0/);
  const svc = readFileSync(path.join(DEPLOY, 'house-relay.service'), 'utf8');
  assert.match(svc, /ProtectSystem=strict/);
  assert.match(svc, /--host 127\.0\.0\.1/);
});

test('relay Phase 2 signaling, room ACL isolation for piano/pet_cat, rate buckets, and TURN config', async () => {
  const relay = createRelayServer({
    port: 0, heartbeatMs: 0, joinTimeoutMs: 0,
    turnSecret: 'real-hex-secret-abcdef123456',
    turnUrls: ['turn:turn.example.com:3478?transport=udp'],
  });
  const { port } = await relay.start();
  try {
    // Host opens room with 音乐室 allowed by default
    const host = await openClient(port);
    host.send({ type: 'create_room', name: '房主', shirt: '#e52521', allowedRooms: ['音乐室'] });
    const created = await host.next(m => m.type === 'room_created', 'room_created');
    assert.equal(created.rtcConfig.relayOnlyDefault, true);
    assert.equal(created.rtcConfig.iceServers.length, 1);

    // Guest A admitted WITH 音乐室, Guest B admitted WITHOUT 音乐室
    const gA = await openClient(port);
    gA.send({ type: 'knock', roomId: created.roomId, inviteCode: created.inviteCode, name: '琴友', shirt: '#3b82f6' });
    const reqA = await host.next(m => m.type === 'knock_request', 'reqA');
    host.send({ type: 'admit', knockId: reqA.knockId, allowedRooms: ['音乐室'] });
    const wA = await gA.next(m => m.type === 'welcome', 'wA');
    assert.equal(wA.rtcConfig.iceServers.length, 1);

    const gB = await openClient(port);
    gB.send({ type: 'knock', roomId: created.roomId, inviteCode: created.inviteCode, name: '影友', shirt: '#10b981' });
    const reqB = await host.next(m => m.type === 'knock_request', 'reqB');
    host.send({ type: 'admit', knockId: reqB.knockId, allowedRooms: [] });
    const wB = await gB.next(m => m.type === 'welcome', 'wB');

    // Unicast RTC offer/answer/ice stamps `from` and delivers only to `to`
    host.send({ type: 'rtc_offer', to: wA.peerId, sdp: 'v=0\r\noffer-sdp' });
    const offer = await gA.next(m => m.type === 'rtc_offer', 'rtc_offer');
    assert.equal(offer.from, created.peerId);
    assert.equal(offer.sdp, 'v=0\r\noffer-sdp');
    gA.send({ type: 'rtc_answer', to: created.peerId, sdp: 'v=0\r\nanswer-sdp' });
    const answer = await host.next(m => m.type === 'rtc_answer', 'rtc_answer');
    assert.equal(answer.from, wA.peerId);
    host.send({ type: 'rtc_ice', to: wA.peerId, cands: [{ candidate: 'candidate:1', sdpMid: '0', sdpMLineIndex: 0 }] });
    const ice = await gA.next(m => m.type === 'rtc_ice', 'rtc_ice');
    assert.equal(ice.cands[0].candidate, 'candidate:1');

    // Host-only sharing enforcement on rtc_state
    gA.send({ type: 'rtc_state', mic: true, speaking: true, sharing: true });
    const gState = await host.next(m => m.type === 'peer_rtc_state' && m.peerId === wA.peerId, 'gA rtc_state');
    assert.equal(gState.mic, true);
    assert.equal(gState.speaking, true);
    assert.equal(gState.sharing, false);

    host.send({ type: 'rtc_state', mic: true, speaking: false, sharing: true });
    const hState = await gA.next(m => m.type === 'peer_rtc_state' && m.peerId === created.peerId, 'host rtc_state');
    assert.equal(hState.sharing, true);

    // Piano duet ACL & burst safety: Host enters 音乐室 and plays 35 rapid notes (must NOT disconnect!)
    host.send({ type: 'presence', seq: 1, room: '音乐室', x: 0, z: 0, yaw: 0, moving: false, seatId: null });
    for (let i = 0; i < 35; i++) host.send({ type: 'piano_note', key: i % 13, vel: 0.9 });
    const noteForA = await gA.next(m => m.type === 'piano_note', 'noteForA');
    assert.equal(noteForA.key, 0);
    // Verify gB (who does NOT have 音乐室 allowed) did NOT receive piano_note!
    host.send({ type: 'chat', text: 'sentinel' });
    await gB.next(m => m.type === 'chat' && m.text === 'sentinel', 'gB sentinel');
    assert.equal(gB.queue.some(m => m.type === 'piano_note'), false, 'guest without 音乐室 must not receive piano_note');

    // pet_cat: checks sender's current room + recipient ACL
    host.send({ type: 'pet_cat', room: '大厅' }); // host is in 音乐室, must be ignored
    host.send({ type: 'pet_cat', room: '音乐室' });
    const petA = await gA.next(m => m.type === 'pet_cat', 'petA');
    assert.equal(petA.room, '音乐室');
    host.send({ type: 'chat', text: 'sentinel2' });
    await gB.next(m => m.type === 'chat' && m.text === 'sentinel2', 'gB sentinel2');
    assert.equal(gB.queue.some(m => m.type === 'pet_cat'), false);

    // Unadmitted socket flooding rtc_ice hits msgBucket and gets closed (1008)
    const abuser = await openClient(port);
    for (let i = 0; i < 70; i++) abuser.send({ type: 'rtc_ice', to: created.peerId, cands: [{ candidate: 'x' }] });
    const closeEv = await abuser.closed;
    assert.equal(closeEv.code, 1008);

    host.close();
    await Promise.all([host.closed, gA.closed, gB.closed]);
  } finally {
    await relay.close();
  }
});

test('Track B bare-VM safety & blind-review regressions (B1 PTT pending, B2 cross-session share, B3 relay-only fail-closed, M5 ducking)', async () => {
  // 1) Bare VM load with NO timers / NO DOM / NO RTCPeerConnection
  const bareCtx = vm.createContext({ URL, URLSearchParams, TextEncoder });
  bareCtx.window = bareCtx;
  for (const f of ['net-protocol.js', 'rtc.js', 'coop.js', 'avatars.js', 'cinema-sync.js', 'studio.js', 'net.js']) {
    vm.runInContext(readArcade(f), bareCtx, { filename: f });
  }
  assert.ok(Object.isFrozen(bareCtx.houseRtc));
  assert.ok(Object.isFrozen(bareCtx.houseCoop));
  assert.equal(bareCtx.houseRtc.state().supported, false);
  // m2 regression: playRemoteNote works without setTimeout in bare VM
  assert.doesNotThrow(() => vm.runInContext("pianoStudio.playRemoteNote(4, '#3b82f6', 'Friend')", bareCtx));

  // 2) Mock WebRTC environment for B1, B2, B3, M5
  let resolveMic, resolveShare;
  const createdPcs = [];
  const fakeVideo = { volume: 0.8, readyState: 2, currentSrc: 'blob:demo' };
  class FakePC {
    constructor(cfg) {
      this.cfg = cfg;
      this.signalingState = 'stable';
      this.closed = false;
      this.senders = [];
      createdPcs.push(this);
    }
    setConfiguration() { throw new Error('live policy change unsupported'); }
    addTrack(track) { const s = { track, getParameters: () => ({}), setParameters: () => Promise.resolve() }; this.senders.push(s); return s; }
    removeTrack(s) { this.senders = this.senders.filter(x => x !== s); }
    close() { this.closed = true; }
  }
  const makeTrack = kind => ({ kind, enabled: true, stopped: false, stop() { this.stopped = true; }, addEventListener() {} });

  const rtcCtx = vm.createContext({
    URL, TextEncoder, Date, setTimeout, clearTimeout, setInterval, clearInterval,
    RTCPeerConnection: FakePC,
    document: { getElementById: id => (id === 'cinemaVideo' ? fakeVideo : null) },
    navigator: {
      mediaDevices: {
        getUserMedia: () => new Promise(r => { resolveMic = r; }),
        getDisplayMedia: () => new Promise(r => { resolveShare = r; }),
      },
    },
  });
  rtcCtx.window = rtcCtx;
  vm.runInContext(readArcade('net-protocol.js'), rtcCtx, { filename: 'net-protocol.js' });
  vm.runInContext(readArcade('rtc.js'), rtcCtx, { filename: 'rtc.js' });
  const rtc = rtcCtx.houseRtc;
  const sent = [];
  rtc.configure(
    { iceServers: [{ urls: ['turns:turn.example.com:5349'], username: 'u', credential: 'p' }], relayOnlyDefault: false },
    { peerId: 'host-1', role: 'host', send: m => { sent.push(m); return true; } }
  );
  rtc.onPeerJoined('guest-1');

  // B1: PTT released while getUserMedia is pending -> returned track is stopped immediately
  const pttP = rtc.setPushToTalk(true);
  await rtc.setPushToTalk(false);
  const micTrack = makeTrack('audio');
  resolveMic({ getAudioTracks: () => [micTrack], getTracks: () => [micTrack] });
  await pttP;
  assert.equal(micTrack.stopped, true, 'mic track must stop when PTT was released before permission granted');

  // B2: Screen capture pending across session teardown -> stopped immediately if user rejoins as guest
  const shareP = rtc.startScreenShare();
  rtc.reset();
  rtc.configure(
    { iceServers: [{ urls: ['turns:turn.example.com:5349'], username: 'u', credential: 'p' }], relayOnlyDefault: false },
    { peerId: 'guest-2', role: 'guest', send: m => { sent.push(m); return true; } }
  );
  const screenTrack = makeTrack('video');
  resolveShare({ getVideoTracks: () => [screenTrack], getTracks: () => [screenTrack] });
  const shareOk = await shareP;
  assert.equal(shareOk, false);
  assert.equal(screenTrack.stopped, true, 'stale screen capture must stop when session changed');

  // B3: setRelayOnly(true) recreates PC with iceTransportPolicy:'relay' if setConfiguration throws
  rtc.onPeerJoined('host-2');
  await rtc.onOffer('host-2', 'v=0\r\n');
  assert.equal(createdPcs.length, 1);
  assert.equal(createdPcs[0].cfg.iceTransportPolicy, 'all');
  rtc.setRelayOnly(true);
  assert.equal(createdPcs[0].closed, true, 'old direct PC must be closed when setConfiguration fails');
  assert.equal(createdPcs.length, 2);
  assert.equal(createdPcs[1].cfg.iceTransportPolicy, 'relay');

  // M5: Ducking volume restoration does NOT inflate user adjustment (0.40 stays 0.40!)
  fakeVideo.volume = 0.8;
  rtc.onPeerRtcState('host-2', { mic: true, speaking: true, sharing: false });
  await new Promise(r => setTimeout(r, 220));
  assert.ok(fakeVideo.volume < 0.5, 'video volume should be ducked while peer speaks');
  fakeVideo.volume = 0.4; // user manually adjusts volume to 40% while ducked
  await new Promise(r => setTimeout(r, 60));
  rtc.onPeerRtcState('host-2', { mic: true, speaking: false, sharing: false });
  rtc.reset();
  assert.ok(Math.abs(fakeVideo.volume - 0.4) < 0.02, `expected ~0.40 restored volume, got ${fakeVideo.volume}`);
});

if (RUN_E2E) {
  function findChrome() {
    return [
      process.env.CHROME_PATH,
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    ].filter(Boolean).find(p => existsSync(p));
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
          if (msg.error) reject(new Error(msg.error.message));
          else resolve(msg.result);
        } else if (msg.method) this.events.push(msg);
      });
    }
    send(method, params = {}, sessionId) {
      const id = ++this.id;
      return new Promise((resolve, reject) => {
        this.pending.set(id, { resolve, reject });
        this.ws.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }));
      });
    }
    async eval(sessionId, expression) {
      const res = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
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

  test('Phase 2 2-tab headless Chrome E2E: voice halo, live 3D cinema stream, Popcorn Constellation, Four-Hands Piano, Postcard', async () => {
    const chromeBin = findChrome();
    assert.ok(chromeBin, 'Chrome binary not found');
    const relay = createRelayServer({ port: 0, heartbeatMs: 25_000, joinTimeoutMs: 10_000 });
    const { port } = await relay.start();
    const userDir = mkdtempSync(path.join(tmpdir(), 'mp2-e2e-chrome-'));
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
        const t = setTimeout(() => reject(new Error('Chrome DevTools failed:\n' + stderr)), 15_000);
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
        return { sessionId };
      };

      // Host opens arcade, checks 音乐室, creates room
      const host = await openTab(`http://127.0.0.1:${port}/arcade/`);
      await cdp.waitFor(host.sessionId, 'Boolean(window.houseNet && window.houseRtc && window.houseCoop)', 'host phase2 modules');
      await cdp.eval(host.sessionId, `
        document.querySelector('#menu button')?.click();
        document.getElementById('mpTrigger').click();
        const inputs = document.querySelectorAll('#mpPanel input');
        inputs[0].value = '小房主';
        inputs[1].value = '#e52521';
        const musicBox = [...document.querySelectorAll('#mpPanel input[type="checkbox"]')].find(b => b.value === '音乐室');
        if (musicBox) musicBox.checked = true;
        [...document.querySelectorAll('#mpPanel button')].find(b => b.textContent.includes('创建联机房间')).click();
      `);
      const inviteUrl = await cdp.waitFor(host.sessionId, 'document.querySelector("#mpPanel input[readonly]")?.value || ""', 'invite url');

      // Guest joins via invite URL
      const guest = await openTab(inviteUrl);
      await cdp.waitFor(guest.sessionId, 'Boolean(document.getElementById("mpKnock"))', 'guest knock dialog');
      await cdp.eval(guest.sessionId, `
        document.querySelector('#menu button')?.click();
        const inputs = document.querySelectorAll('#mpKnock input');
        inputs[0].value = '音乐好友';
        inputs[1].value = '#3b82f6';
        [...document.querySelectorAll('#mpKnock button')].find(b => b.textContent === '敲门').click();
      `);
      await cdp.waitFor(host.sessionId, 'Boolean([...document.querySelectorAll("#mpPanel button")].find(b => b.textContent === "允许"))', 'admit btn');
      await cdp.eval(host.sessionId, `
        [...document.querySelectorAll('#mpPanel button')].find(b => b.textContent === '开门').click();
        document.getElementById('mpTrigger').click();
      `);
      await cdp.waitFor(guest.sessionId, 'window.houseNet.isGuest() && !document.getElementById("mpKnock")', 'guest online');

      // Both go to 影院 and sit side-by-side
      await Promise.all([cdp.eval(host.sessionId, 'travel("影院")'), cdp.eval(guest.sessionId, 'travel("影院")')]);
      await Promise.all([
        cdp.waitFor(host.sessionId, 'scene === "影院" && !switching', 'host cinema'),
        cdp.waitFor(guest.sessionId, 'scene === "影院" && !switching', 'guest cinema'),
      ]);
      await cdp.eval(host.sessionId, 'houseCinema.sitIn("seat-4")');
      await cdp.eval(guest.sessionId, 'houseCinema.sitIn("seat-5")');
      await cdp.waitFor(guest.sessionId, 'Boolean(document.querySelector("#mpOverlay .mp-tag"))', 'host tag visible');

      // Verify REAL WebRTC live screen share from Host -> Guest 3D Cinema wall screen + Popcorn Constellation!
      await cdp.eval(host.sessionId, `(() => {
        const c = document.createElement('canvas'); c.width = 640; c.height = 360;
        const g = c.getContext('2d');
        const drawCard = t => {
          const gr = g.createLinearGradient(0, 0, 640, 360);
          gr.addColorStop(0, '#ff6b6b'); gr.addColorStop(0.5, '#6c5ce7'); gr.addColorStop(1, '#ffd93d');
          g.fillStyle = gr; g.fillRect(0, 0, 640, 360);
          g.fillStyle = '#fff'; g.font = 'bold 42px sans-serif'; g.fillText('LIVE 3D CINEMA', 145, 195);
          g.fillStyle = 'rgba(255,255,255,0.85)'; g.fillRect(145 + ((t / 20) % 300), 230, 50, 12);
        };
        drawCard(0);
        setInterval(() => drawCard(Date.now()), 120);
        const liveCanvasStream = c.captureStream(15);
        if (!navigator.mediaDevices) Object.defineProperty(navigator, 'mediaDevices', { value: {}, configurable: true });
        navigator.mediaDevices.getDisplayMedia = async () => liveCanvasStream;
        [...document.querySelectorAll('#mpChatBar button')].find(b => b.textContent.includes('投浏览器标签页')).click();
        document.querySelector('#mpChatBar button[aria-label="popcorn"]').click();
      })()`);
      await cdp.eval(guest.sessionId, `
        document.querySelector('#mpChatBar button[aria-label="popcorn"]').click();
      `);

      const liveBanner = await cdp.waitFor(
        guest.sessionId,
        '(() => { const b = document.getElementById("mpCinemaBanner"); return b && !b.hidden ? b.textContent : ""; })()',
        'live cinema banner'
      );
      assert.match(liveBanner, /实时投屏/);
      const isLive = await cdp.waitFor(
        guest.sessionId,
        'houseCinema.isLiveStreaming() && !document.getElementById("cinemaWallStage").hidden',
        'REAL WebRTC live stream projected onto Guest #cinemaWallStage',
        12_000
      );
      assert.equal(isLive, true, 'live stream should project onto #cinemaWallStage');

      const hasConstellation = await cdp.waitFor(
        guest.sessionId,
        'Boolean(document.querySelector("#mpOverlay .mp-constellation"))',
        'Popcorn Constellation'
      );
      assert.equal(hasConstellation, true);

      // Postcard capture hook runs inside WebGL frame without error
      const postcardOk = await cdp.eval(host.sessionId, `
        new Promise(resolve => {
          const orig = HTMLAnchorElement.prototype.click;
          HTMLAnchorElement.prototype.click = function () {
            if (this.download && this.download.startsWith('合影-')) {
              HTMLAnchorElement.prototype.click = orig;
              resolve(this.download);
            } else orig.call(this);
          };
          houseCoop.capturePostcard({ room: '影院', peers: ['小房主', '音乐好友'], movieTitle: '实时投屏' });
        })
      `);
      assert.match(postcardOk, /^合影-\d{8}-\d{6}\.png$/);

      await new Promise(r => setTimeout(r, 400));
      if (SHOTS_DIR) {
        mkdirSync(SHOTS_DIR, { recursive: true });
        const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, guest.sessionId);
        writeFileSync(path.join(SHOTS_DIR, '01-cinema-live-constellation.png'), Buffer.from(data, 'base64'));
      }

      // Host clicks Stop Sharing -> Guest live stream closes cleanly via WebRTC/signaling!
      await cdp.eval(host.sessionId, `
        [...document.querySelectorAll('#mpChatBar button')].find(b => b.textContent.includes('停止直播')).click();
      `);
      const stoppedOnGuest = await cdp.waitFor(guest.sessionId, '!houseCinema.isLiveStreaming()', 'guest live stream stopped');
      assert.equal(stoppedOnGuest, true);

      // Four-Hands Piano Duet in 音乐室!
      await Promise.all([cdp.eval(host.sessionId, 'travel("音乐室")'), cdp.eval(guest.sessionId, 'travel("音乐室")')]);
      await Promise.all([
        cdp.waitFor(host.sessionId, 'scene === "音乐室" && !switching', 'host music'),
        cdp.waitFor(guest.sessionId, 'scene === "音乐室" && !switching', 'guest music'),
      ]);
      await Promise.all([cdp.eval(host.sessionId, 'housePiano.open()'), cdp.eval(guest.sessionId, 'housePiano.open()')]);
      await new Promise(r => setTimeout(r, 250));
      // Host strikes Do (key 0) -> Guest's key 0 glows with Host's shirt color #e52521
      await cdp.eval(host.sessionId, 'window.houseNet.sendPianoNote(0, 0.9)');
      const guestKeyLit = await cdp.waitFor(
        guest.sessionId,
        'pianoStudio.friend(0)?.name || ""',
        'guest remote piano key glow'
      );
      assert.equal(guestKeyLit, '小房主');

      if (SHOTS_DIR) {
        const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, guest.sessionId);
        writeFileSync(path.join(SHOTS_DIR, '02-music-duet.png'), Buffer.from(data, 'base64'));
      }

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
