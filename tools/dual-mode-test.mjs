// Day 6 dual-mode checks: sharper Shared TV defaults (rtc.js), the 📡 tvlive emote, and the
// LIVE ⇄ DIRECT hand-off helpers in cinema-sync.js. Pure Node: node tools/dual-mode-test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readArcade = f => readFileSync(path.join(ROOT, 'arcade', f), 'utf8');
const flush = async (n = 8) => { for (let i = 0; i < n; i++) await new Promise(r => setImmediate(r)); };

// ------------------------------------------------------------ rtc.js harness (fake clock + timers)

function makeRtcHarness(storage = {}) {
  let clock = 1_000_000;
  class FakeDate extends Date { static now() { return clock; } }
  const intervals = [];
  const senders = [];
  let stats = { fps: 24, limit: 'none' };
  let frames = 0, bytes = 0;
  class FakePC {
    constructor() { this.senders = []; }
    addTrack(track) {
      const sender = {
        track,
        params: [],
        getParameters: () => ({ encodings: [{}] }),
        setParameters(p) { this.params.push(JSON.parse(JSON.stringify(p))); return Promise.resolve(); },
        getStats: () => {
          frames += Math.round(stats.fps * 2);
          bytes += 500_000;
          const report = new Map([['o', {
            type: 'outbound-rtp', kind: 'video', timestamp: clock, bytesSent: bytes, framesEncoded: frames,
            framesPerSecond: stats.fps, frameWidth: 1280, frameHeight: 720, qualityLimitationReason: stats.limit,
          }]]);
          return Promise.resolve(report);
        },
      };
      this.senders.push(sender);
      if (track.kind === 'video') senders.push(sender);
      return sender;
    }
    removeTrack() {}
    close() {}
  }
  const ctx = vm.createContext({
    URL, TextEncoder, Date: FakeDate, setTimeout, clearTimeout,
    setInterval: (fn, ms) => { intervals.push({ fn, ms }); return intervals.length; },
    clearInterval: () => {},
    RTCPeerConnection: FakePC,
    localStorage: { getItem: k => (k in storage ? storage[k] : null), setItem: (k, v) => { storage[k] = String(v); } },
  });
  ctx.window = ctx;
  vm.runInContext(readArcade('net-protocol.js'), ctx, { filename: 'net-protocol.js' });
  vm.runInContext(readArcade('rtc.js'), ctx, { filename: 'rtc.js' });
  return {
    rtc: ctx.houseRtc, senders, storage,
    advance: ms => { clock += ms; },
    setStats: s => { stats = { ...stats, ...s }; },
    async qualityTick() {
      const q = intervals.filter(i => i.ms === 2000).pop();
      assert.ok(q, 'adaptive quality monitor is running');
      q.fn();
      await flush();
    },
  };
}

const lastScale = sender => {
  const p = sender.params[sender.params.length - 1];
  return p ? p.encodings[0].scaleResolutionDownBy : undefined;
};

test('rtc.js: crisp HD defaults, bitrates and persisted smooth choice', () => {
  const src = readArcade('rtc.js');
  assert.match(src, /VIDEO_BITRATE = \{ smooth: 2_400_000, hd: 3_600_000 \}/);
  assert.match(src, /FILM_BOX = \{ smooth: \{ w: 960, h: 540 \}, hd: \{ w: 1280, h: 720 \} \}/);
  assert.match(src, /SCALE_STEPS = \[1, 1\.5\];/);
  assert.match(src, /WARMUP_MS = 8_000/);
  assert.match(src, /BAD_TICKS_TO_STEP = 3/);
  assert.match(src, /HEALTHY_RECOVER_MS = 6_000/);

  assert.equal(makeRtcHarness().rtc.state().videoQuality, 'hd', "default preset is 'hd'");
  assert.equal(makeRtcHarness({ 'house-video-quality': 'smooth' }).rtc.state().videoQuality, 'smooth');
  assert.equal(makeRtcHarness({ 'house-video-quality': 'junk' }).rtc.state().videoQuality, 'hd');

  const h = makeRtcHarness();
  assert.equal(h.rtc.setVideoQuality('smooth'), 'smooth');
  assert.equal(h.storage['house-video-quality'], 'smooth', 'choice persisted under QUALITY_KEY');
  assert.equal(typeof h.rtc.setContentHint, 'function');
  assert.ok(Object.isFrozen(h.rtc));
});

test('rtc.js adaptPolicy: 8 s warmup, 3 bad ticks, max 1.5x, 6 s recovery at >= 15 fps', () => {
  const { adaptPolicy } = makeRtcHarness().rtc;
  const t0 = 50_000;
  const bad = { measured: true, fps: 24, limitReason: 'bandwidth' };
  const tv = t => ({ t, kind: 'tv', moving: true });
  let st = { scaleDown: 1, badTicks: 0, healthySince: 0, screenStartedAt: t0 };

  // Unmeasured first read only seeds the deltas.
  assert.deepEqual({ ...adaptPolicy(st, { measured: false, fps: 0, limitReason: 'cpu' }, tv(t0 + 9000)) },
    { scaleDown: 1, badTicks: 0, healthySince: 0 });
  // Warmup: bandwidth-limited reads inside the first 8 s never count.
  for (let t = t0 + 2000; t < t0 + 8000; t += 2000) {
    st = { ...st, ...adaptPolicy(st, bad, tv(t)) };
    assert.equal(st.scaleDown, 1);
    assert.equal(st.badTicks, 0, 'warmup never accumulates bad ticks');
  }
  // After warmup: tick 1 and 2 hold, tick 3 steps 1 -> 1.5.
  st = { ...st, ...adaptPolicy(st, bad, tv(t0 + 8000)) };
  assert.equal(st.scaleDown, 1); assert.equal(st.badTicks, 1);
  st = { ...st, ...adaptPolicy(st, bad, tv(t0 + 10_000)) };
  assert.equal(st.scaleDown, 1); assert.equal(st.badTicks, 2);
  st = { ...st, ...adaptPolicy(st, bad, tv(t0 + 12_000)) };
  assert.equal(st.scaleDown, 1.5, 'third consecutive bad tick steps down');
  // Never below 1.5x (no 480x270 potato), however long the pressure lasts.
  for (let t = t0 + 14_000; t < t0 + 60_000; t += 2000) st = { ...st, ...adaptPolicy(st, bad, tv(t)) };
  assert.equal(st.scaleDown, 1.5);

  // A good read in between resets the bad streak.
  let s2 = { scaleDown: 1, badTicks: 2, healthySince: 0, screenStartedAt: t0 };
  s2 = { ...s2, ...adaptPolicy(s2, { measured: true, fps: 24, limitReason: 'none' }, tv(t0 + 20_000)) };
  assert.equal(s2.badTicks, 0);

  // Recovery: 6 s of limitReason 'none' at >= 15 fps returns to 1.0.
  const ok15 = { measured: true, fps: 15, limitReason: 'none' };
  let r = { scaleDown: 1.5, badTicks: 0, healthySince: 0, screenStartedAt: t0 };
  r = { ...r, ...adaptPolicy(r, ok15, tv(t0 + 100_000)) };
  assert.equal(r.healthySince, t0 + 100_000);
  r = { ...r, ...adaptPolicy(r, ok15, tv(t0 + 104_000)) };
  assert.equal(r.scaleDown, 1.5, 'not yet 6 s');
  r = { ...r, ...adaptPolicy(r, ok15, tv(t0 + 106_000)) };
  assert.equal(r.scaleDown, 1, 'recovered after 6 s');
  // 14 fps on a moving source is not "healthy": the timer resets and no recovery happens.
  let r2 = { scaleDown: 1.5, badTicks: 0, healthySince: t0, screenStartedAt: t0 };
  r2 = { ...r2, ...adaptPolicy(r2, { measured: true, fps: 14, limitReason: 'none' }, tv(t0 + 100_000)) };
  assert.equal(r2.scaleDown, 1.5); assert.equal(r2.healthySince, 0);
  // A still source recovers at any fps.
  let r3 = { scaleDown: 1.5, badTicks: 0, healthySince: t0 + 100_000, screenStartedAt: t0 };
  r3 = { ...r3, ...adaptPolicy(r3, { measured: true, fps: 1, limitReason: 'none' }, { t: t0 + 106_000, kind: 'tv', moving: false }) };
  assert.equal(r3.scaleDown, 1);
});

test('rtc.js adaptPolicy: Shared TV is never downscaled on low fps; films still are', () => {
  const { adaptPolicy } = makeRtcHarness().rtc;
  const t0 = 10_000;
  for (const moving of [false, true]) {
    let st = { scaleDown: 1, badTicks: 0, healthySince: 0, screenStartedAt: t0 };
    for (let t = t0 + 10_000; t < t0 + 70_000; t += 2000) {
      st = { ...st, ...adaptPolicy(st, { measured: true, fps: 1, limitReason: 'none' }, { t, kind: 'tv', moving }) };
    }
    assert.equal(st.scaleDown, 1, `static homepage on the TV (moving=${moving}) keeps full resolution`);
    assert.equal(st.badTicks, 0);
  }
  // CPU limits do count for the TV.
  let cpu = { scaleDown: 1, badTicks: 0, healthySince: 0, screenStartedAt: t0 };
  for (let i = 0; i < 3; i++) cpu = { ...cpu, ...adaptPolicy(cpu, { measured: true, fps: 24, limitReason: 'cpu' }, { t: t0 + 10_000 + i * 2000, kind: 'tv', moving: true }) };
  assert.equal(cpu.scaleDown, 1.5);
  // A playing local film at 5 fps steps down after 3 ticks; a paused one does not.
  let film = { scaleDown: 1, badTicks: 0, healthySince: 0, screenStartedAt: t0 };
  for (let i = 0; i < 3; i++) film = { ...film, ...adaptPolicy(film, { measured: true, fps: 5, limitReason: 'none' }, { t: t0 + 10_000 + i * 2000, kind: 'film', moving: true }) };
  assert.equal(film.scaleDown, 1.5);
  let paused = { scaleDown: 1, badTicks: 0, healthySince: 0, screenStartedAt: t0 };
  for (let i = 0; i < 5; i++) paused = { ...paused, ...adaptPolicy(paused, { measured: true, fps: 0, limitReason: 'none' }, { t: t0 + 10_000 + i * 2000, kind: 'film', moving: false }) };
  assert.equal(paused.scaleDown, 1);
});

test('rtc.js live: Shared TV warmup + 3-tick step, setContentHint, setVideoQuality resets the scaler', async () => {
  const h = makeRtcHarness();
  const { rtc } = h;
  rtc.configure({ iceServers: [] }, { peerId: 'host-1', role: 'host', send: () => true });
  rtc.onPeerJoined('guest-1');
  const video = { kind: 'video', contentHint: '', stop() {}, addEventListener() {} };
  const stream = { getVideoTracks: () => [video], getTracks: () => [video] };
  assert.equal(rtc.startExternalStream(stream, 'tv', () => {}), true);
  assert.equal(video.contentHint, 'motion', "Shared TV starts as 'motion'");
  await flush();
  const sender = h.senders[0];
  assert.ok(sender, 'video sender added');
  let p = sender.params[sender.params.length - 1];
  assert.equal(p.encodings[0].maxBitrate, 3_600_000);
  assert.equal(p.encodings[0].scaleResolutionDownBy, 1);
  assert.equal(p.degradationPreference, 'maintain-framerate');

  // Static homepage: razor-sharp text, and low fps never downscales the TV.
  assert.equal(rtc.setContentHint('detail'), 'detail');
  assert.equal(video.contentHint, 'detail');
  h.setStats({ fps: 0.5, limit: 'none' });
  for (let i = 0; i < 15; i++) { h.advance(2000); await h.qualityTick(); }
  assert.equal(lastScale(sender), 1, 'static TV page keeps 1.0x');
  assert.equal(rtc.setContentHint('motion'), 'motion');
  assert.equal(video.contentHint, 'motion');
  assert.equal(rtc.setContentHint('bogus'), 'motion');

  // Bandwidth pressure: 3 consecutive bad ticks -> 1.5x, never 2x.
  h.setStats({ fps: 24, limit: 'bandwidth' });
  h.advance(2000); await h.qualityTick();
  h.advance(2000); await h.qualityTick();
  assert.equal(lastScale(sender), 1, 'two bad ticks are not enough');
  h.advance(2000); await h.qualityTick();
  assert.equal(lastScale(sender), 1.5);
  for (let i = 0; i < 10; i++) { h.advance(2000); await h.qualityTick(); }
  assert.equal(lastScale(sender), 1.5, 'max scaleDown is 1.5');

  // A preset switch is a fresh start: full resolution + new 8 s warmup.
  assert.equal(rtc.setVideoQuality('smooth'), 'smooth');
  await flush();
  p = sender.params[sender.params.length - 1];
  assert.equal(p.encodings[0].scaleResolutionDownBy, 1);
  assert.equal(p.encodings[0].maxBitrate, 2_400_000);
  for (let i = 0; i < 3; i++) { h.advance(2000); await h.qualityTick(); }
  assert.equal(lastScale(sender), 1, 'still inside the new warmup window');

  // Recovery path at full speed: 1.5x -> 1.0 after 6 s healthy.
  for (let i = 0; i < 4; i++) { h.advance(2000); await h.qualityTick(); }
  assert.equal(lastScale(sender), 1.5);
  h.setStats({ fps: 24, limit: 'none' });
  for (let i = 0; i < 4; i++) { h.advance(2000); await h.qualityTick(); }
  assert.equal(lastScale(sender), 1, 'recovered to full resolution');

  rtc.stopScreenShare();
  rtc.reset();
});

// ------------------------------------------------------------ protocol

test("net-protocol.js: EMOTES includes tvlive '📡' and the relay validator accepts it", () => {
  const ctx = vm.createContext({ URL, TextEncoder });
  ctx.window = ctx;
  vm.runInContext(readArcade('net-protocol.js'), ctx, { filename: 'net-protocol.js' });
  const proto = ctx.houseNetProtocol;
  assert.equal(proto.EMOTES.tvlive, '📡');
  assert.ok(Object.isFrozen(proto.EMOTES));
  assert.equal(proto.validateClientMessage({ v: 1, type: 'emote', kind: 'tvlive' }).ok, true);
  assert.equal(proto.validateClientMessage({ v: 1, type: 'emote', kind: 'tvlive2' }).ok, false);
});

// ------------------------------------------------------------ cinema-sync.js hand-off

function makeSyncHarness() {
  const sent = [];
  const env = { handling: false, shareKind: '' };
  const ctx = vm.createContext({ URL, TextEncoder, Date, scene: '影院' });
  ctx.window = ctx;
  ctx.document = { getElementById: () => null, querySelector: () => null };   // no body: banner skipped
  ctx.houseNet = {
    isHost: () => true, isGuest: () => false,
    sendCinemaState: s => { sent.push({ ...s }); return true; },
    isTvHandlingSite: () => env.handling,
  };
  ctx.houseRtc = { state: () => ({ shareKind: env.shareKind }) };
  vm.runInContext(readArcade('net-protocol.js'), ctx, { filename: 'net-protocol.js' });
  vm.runInContext(readArcade('cinema-sync.js'), ctx, { filename: 'cinema-sync.js' });
  return { sync: ctx.houseCinemaSync, sent, env };
}

const YT = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=5&si=track';
const BILI = 'https://www.bilibili.com/video/BV1xx411c7mD?spm=123';
const VIMEO = 'https://vimeo.com/76979871';
const DOUYIN = 'https://www.douyin.com/video/7300000000000000000';

test('cinema-sync.js isDirectEligible: YouTube / Bilibili / Vimeo only (Douyin stays live)', () => {
  const { sync } = makeSyncHarness();
  assert.equal(sync.isDirectEligible(YT), true);
  assert.equal(sync.isDirectEligible(BILI), true);
  assert.equal(sync.isDirectEligible(VIMEO), true);
  assert.equal(sync.isDirectEligible(DOUYIN), false);
  assert.equal(sync.isDirectEligible('https://b23.tv/abc123'), false, 'short b23.tv waits for canonical BV redirect');
  assert.equal(sync.isDirectEligible('https://www.youtube.com/'), false, 'homepage is not a video');
  assert.equal(sync.isDirectEligible('https://www.bilibili.com/'), false);
  assert.equal(sync.isDirectEligible('https://example.com/watch?v=dQw4w9WgXcQ'), false);
  assert.equal(sync.isDirectEligible(''), false);
  assert.equal(sync.isDirectEligible(undefined), false);
});

test("cinema-sync.js liveToSite: LIVE -> DIRECT in one message, never a 'none' flash", () => {
  const { sync, sent, env } = makeSyncHarness();
  env.shareKind = 'tv';
  sync.broadcastLive('房主的电视');
  assert.equal(sent.at(-1).mode, 'live');
  assert.equal(sync.isHostLive(), true);

  assert.equal(sync.liveToSite('https://example.com/', 'x', null), false, 'ineligible page keeps live');
  assert.equal(sync.isHostLive(), true);

  assert.equal(sync.liveToSite(YT, 'Never Gonna', { t: 42, paused: false, rate: 1 }), true);
  const site = sent.at(-1);
  assert.equal(site.mode, 'site');
  assert.equal(site.src, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'tracking params dropped');
  assert.equal(site.title, 'Never Gonna');
  assert.equal(site.playing, true);
  assert.ok(site.pos >= 42 && site.pos < 43, 'position carried over from the native player');
  assert.equal(sync.isHostLive(), false);
  assert.equal(sync.hostSiteKind(), 'youtube');

  // The Shared TV then tears down; the rtc state change must not broadcast anything.
  env.shareKind = '';
  sync.stopLiveSilent();
  sync.broadcastLiveStop();
  sync.tick();
  assert.deepEqual(sent.map(s => s.mode).filter(m => m !== 'site'), ['live'],
    "exactly: live -> site (no 'none' in between or after)");
});

test('cinema-sync.js stopLiveSilent clears hostLive without sending', () => {
  const { sync, sent } = makeSyncHarness();
  sync.broadcastLive('TV');
  const n = sent.length;
  sync.stopLiveSilent();
  assert.equal(sync.isHostLive(), false);
  assert.equal(sent.length, n, 'no message sent');
  sync.broadcastLiveStop();
  assert.equal(sent.length, n, 'a later broadcastLiveStop is a no-op too');
});

test('cinema-sync.js publishSite is suppressed while isTvHandlingSite() is true', () => {
  const { sync, sent, env } = makeSyncHarness();
  env.handling = true;
  sync.broadcastSite(DOUYIN, '抖音', { t: 1, paused: false, rate: 1 });
  sync.updateSiteMedia(BILI, 'B站', { t: 3, paused: false, rate: 1 });
  sync.tick(true);
  assert.equal(sent.length, 0, 'no stale Douyin / Bilibili banner before the Shared TV starts');
  assert.equal(sync.hostSiteKind(), '');

  env.handling = false;
  sync.broadcastSite(BILI, 'B站', { t: 3, paused: false, rate: 1 });
  assert.equal(sent.at(-1).mode, 'site');
  assert.equal(sent.at(-1).src, 'https://www.bilibili.com/video/BV1xx411c7mD');

  // DIRECT -> LIVE: once the TV takes over again, the host keeps the guests' last picture
  // (no 'none' flash) until broadcastLive() replaces it.
  const n = sent.length;
  env.handling = true;
  sync.updateSiteMedia('https://www.bilibili.com/', '首页', null);
  sync.tick(true);
  assert.equal(sent.length, n, 'nothing sent while the Shared TV is starting');
  sync.broadcastLive('房主的电视');
  assert.equal(sent.at(-1).mode, 'live');
  assert.ok(!sent.some(s => s.mode === 'none'));
});

// ------------------------------------------------------------ wiring (bare VM + source)

test('net.js / cinema.js / tvbridge.js wiring is in place and bare-VM safe', () => {
  const ctx = vm.createContext({ URL, URLSearchParams, TextEncoder });
  ctx.window = ctx;
  for (const f of ['net-protocol.js', 'rtc.js', 'tvbridge.js', 'cinema-sync.js', 'net.js']) {
    vm.runInContext(readArcade(f), ctx, { filename: f });
  }
  assert.equal(typeof ctx.houseNet.requestLiveTv, 'function');
  assert.equal(typeof ctx.houseNet.isTvHandlingSite, 'function');
  assert.equal(ctx.houseNet.isTvHandlingSite(), false, 'offline: never handling');
  assert.equal(ctx.houseNet.requestLiveTv(), false, 'offline guest request is a no-op');
  for (const k of ['isDirectEligible', 'liveToSite', 'stopLiveSilent']) assert.equal(typeof ctx.houseCinemaSync[k], 'function');

  const net = readArcade('net.js');
  assert.match(net, /'✨ 清晰 720p（默认）'/);
  assert.match(net, /'⚡ 省流 540p'/);
  assert.match(net, /videoQuality === 'smooth' \? 'smooth' : 'hd'/);
  assert.match(net, /DIRECT_STABLE_MS = 1200/);
  assert.match(net, /setContentHint\(screenPlaying\(\) \? 'motion' : 'detail'\)/);
  assert.match(net, /'✨ 恢复满屏自动高清同步'/);
  assert.match(net, /kind: 'tvlive'/);
  // The hand-off sends the site state BEFORE the silent teardown.
  const hand = net.slice(net.indexOf('function handOffToDirect'), net.indexOf('function requestLiveTv'));
  assert.ok(hand.indexOf('liveToSite') < hand.indexOf('stopTvShareSilent()'));
  const silent = net.slice(net.indexOf('function stopTvShareSilent'), net.indexOf('function isDirectCandidate'));
  assert.doesNotMatch(silent, /broadcastStop/);

  const cinema = readArcade('cinema.js');
  for (const k of ['isStreamFilled', 'currentStreamUrl', 'currentStreamMedia']) assert.match(cinema, new RegExp(`\\b${k}\\b.*=>`));
  assert.match(cinema, /WALL_FILL_BASE_W = WALL_BASE_W, WALL_FILL_BASE_H = WALL_BASE_H/);
  const remoteSite = cinema.slice(cinema.indexOf('function openRemoteSite'));
  assert.ok(remoteSite.indexOf('closeLiveStream()') < remoteSite.indexOf('const native ='), 'live stream closed first');
  // Codex B1/M3/M5 regressions: manual stop preserved on tvlive, tvStartGen guards async start, qualityGen guards applyScale.
  const tvReq = net.slice(net.indexOf('function onTvLiveRequest'), net.indexOf('function resumeAutoDirect'));
  assert.match(tvReq, /tvManualStop/);
  assert.match(tvReq, /isDirectCandidate\(\)/);
  assert.doesNotMatch(tvReq, /tvManualStop\s*=\s*false/);
  assert.match(net, /startGen !== tvStartGen/);
  const rtcSrc = readArcade('rtc.js');
  assert.match(rtcSrc, /expectedQGen === qualityGen/);
  assert.match(rtcSrc, /countMediaPeers\('screen'\) >= maxPeers\(\)/);

  const tv = readArcade('tvbridge.js');
  assert.match(tv, /MAX_W = 960, MAX_H = 540/);
  assert.match(tv, /HD_W = 1280, HD_H = 720/);
  assert.match(tv, /const hd = !\(options && options\.hd === false\);/);
  assert.match(tv, /imageSmoothingQuality = 'high'/);

  const sync = readArcade('cinema-sync.js');
  assert.match(sync, /'📡 改看房主直播'/);
  assert.match(sync, /requestLiveTv/);

  const swift = readFileSync(path.join(ROOT, 'desktop/mac/HouseDesktop.swift'), 'utf8');
  assert.match(swift, /kCGImageDestinationLossyCompressionQuality: 0\.84/);
  assert.match(swift, /private var tvTargetWidth: Double = 1280/);
});
