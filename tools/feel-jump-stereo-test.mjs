import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = rel => readFileSync(join(root, rel), 'utf8');
const get = (ctx, expr) => vm.runInContext(expr, ctx);

function runBare(files, extra = {}) {
  const ctx = vm.createContext({
    Math, Number, Object, Array, Set, Map, Float32Array, Float64Array, Int32Array, JSON,
    Date, RegExp, Error, TypeError, RangeError, isFinite, isNaN,
    performance: { now: () => 0 },
    console,
    ...extra,
  });
  ctx.globalThis = ctx;
  for (const rel of files) vm.runInContext(read(rel), ctx, { filename: rel });
  return ctx;
}

test('1. 1P walking is rock-steady (zero bob/sway/roll/breath); gentle landing dip and reducedMotion/reset stay bit-identical', () => {
  const ctx = runBare(['arcade/camera-rig.js']);
  const R = get(ctx, 'cameraRig');
  const f = () => R.frame({ firstPerson: true, x: 1, z: 2, face: 0.4, aspect: 1.6, dt: 1 / 60 });

  R.reset();
  const legacy = R.firstPersonViewProj(1, 2, 0.4, 1.6);
  assert.deepEqual([...f().viewProj], [...legacy], 'bit-identical to legacy before update()');

  // Walking and sprinting for a long time: the horizon never moves.
  for (let i = 0; i < 240; i++) {
    R.update(1 / 60, { firstPerson: true, moving: true, walk: 0.18 * i, speed: i > 120 ? 9 : 4.5, jumpY: 0, landed: 0 });
    assert.deepEqual([...f().viewProj], [...legacy], `walking frame ${i} has zero wobble`);
  }
  // Standing still: no breathing either.
  for (let i = 0; i < 120; i++) R.update(1 / 60, { firstPerson: true, moving: false, jumpY: 0, landed: 0 });
  assert.deepEqual([...f().viewProj], [...legacy], 'idle has zero breathing');

  // Landing cushion: gentle (<= 0.026 m), then settles back exactly.
  R.update(1 / 60, { firstPerson: true, moving: false, jumpY: 0, landed: 6.0 });
  let lowest = Infinity;
  for (let i = 0; i < 120; i++) {
    R.update(1 / 60, { firstPerson: true, moving: false, jumpY: 0, landed: 0 });
    lowest = Math.min(lowest, f().eyeLocal.y);
  }
  assert.ok(lowest < 1.7 && lowest >= 1.7 - 0.026 - 1e-9, `landing dip is gentle (low=${lowest})`);
  assert.deepEqual([...f().viewProj], [...legacy], 'dip settles back to the exact legacy camera');

  R.update(1 / 60, { firstPerson: true, moving: false, jumpY: 0, landed: 6.0 });
  R.update(1 / 60, { firstPerson: true, moving: false, jumpY: 0, landed: 0 });
  R.setReducedMotion(true);
  assert.deepEqual([...f().viewProj], [...legacy], 'reducedMotion restores exact legacy 1P camera');
  R.setReducedMotion(false);
  R.update(1 / 60, { firstPerson: true, moving: false, jumpY: 0, landed: 6.0 });
  R.reset();
  assert.deepEqual([...f().viewProj], [...legacy], 'reset() clears the dip');
});

test('2. Click-floor-to-walk disabled in home.js while Space is rebound to Jump in room.js', () => {
  const home = read('arcade/home.js');
  const room = read('arcade/room.js');
  assert.doesNotMatch(home, /type\s*===\s*'floor'\)\s*destination\s*=\s*point/, 'clickWorld no longer walks on floor click');
  assert.match(home, /type\s*===\s*'stereo'\)\s*houseStereo\.openDesk\(\)/, 'clickWorld opens Hall Stereo');
  assert.doesNotMatch(room, /\['KeyE','Enter','Space'\]\.includes\(e\.code\)\s*&&\s*nearbyDoor/, 'Space no longer triggers doors');
  assert.match(room, /if\s*\(e\.code\s*===\s*'Space'\)/, 'dedicated Space jump handler present');
  assert.match(room, /kid\.jumpBuffer\s*=\s*0\.11/, 'jump buffer present');
  assert.match(room, /function\s+jumpCeiling\s*\(/, 'ceiling headroom clamp present');
});

test('3. Hall Hi-Fi Stereo: bare-VM safe, console draws, footprint collider clear of 照片厅 door & Arch 2 plant, native bridge', () => {
  const src = read('arcade/stereo.js');
  assert.doesNotMatch(src, /innerHTML|fetch\s*\(|eval\s*\(/, 'zero XSS/network/eval');
  assert.equal(src.match(/localStorage\./g).length, 3, 'storage only through the store helper (welcome BGM, hearth switch)');

  // Bare VM safety
  const bare = runBare(['arcade/stereo.js']);
  const S0 = get(bare, 'houseStereo');
  assert.equal(Object.isFrozen(S0), true);
  assert.equal(bare.houseStereo, S0, 'houseStereo exposed on globalThis');
  assert.equal(S0.draw(), 0);
  assert.equal(S0.action(), null);

  // Collider footprint in house-levels.js: blocks stereo console, leaves 照片厅 doorway & walkway open
  const lvCtx = runBare(['arcade/house-levels.js']);
  const L = get(lvCtx, 'houseLevels');
  assert.equal(L.walkable(6.1, 18.9, 0), false, 'stereo console footprint blocks walking into it');
  assert.equal(L.walkable(5.0, 18.9, 0), true, 'plenty of room to walk in front of stereo');
  assert.equal(L.walkable(6.1, 10.5, 0), true, '照片厅 doorway approach clear');
  assert.equal(L.walkable(4.5, 6.0, 0), true, 'Arch 2 aisle clear');

  // Draw count <= 5 and native status bridge
  const roomSrc = read('arcade/room.js');
  const slice = (a, b) => roomSrc.slice(roomSrc.indexOf(a), roomSrc.indexOf(b, roomSrc.indexOf(a)));
  const gl = {
    ARRAY_BUFFER: 1, STATIC_DRAW: 2, DYNAMIC_DRAW: 3,
    createBuffer: () => ({}), bindBuffer() {}, bufferData() {}, bufferSubData() {}, drawArrays() {},
  };
  const harness = slice('const mul =', '// The pre-B1a') +
    slice('const A = 0.5', 'const CUBE =') +
    slice('const rgb =', 'const box =') +
    slice('// Static scenery shares', 'const anisotropy') + `
    const glCache = { mesh: 1 };
    let silhouetteColor = null, structureLog = null, cutawayState = null, activeGroup = null;
    function emit(b, m, c, t, g, group) { globalThis.__draws++; globalThis.__groups.add(group); }
    let scene = '大厅', kid = { x: 5.0, y: 0, z: 18.9, level: 0, seated: null }, clock = 1.5;
    const inRoom = () => false;
  `;
  const posted = [];
  const ctx = runBare([], {
    gl, __draws: 0, __groups: new Set(),
    window: { houseDesktop: { native: true, stereo: true, postMessage: v => posted.push(v) } },
  });
  vm.runInContext(harness + src, ctx);
  const S = get(ctx, 'houseStereo');

  assert.equal(S.action()?.kind, 'stereo', 'action triggers within reach of Hall Stereo');
  const d = S.draw();
  assert.ok(d > 0 && d <= 15, `console + screen draws <= 15 (got ${d})`);
  assert.equal(get(ctx, '__groups').has('stereo'), true);
  assert.equal(get(ctx, '__groups').has('town'), false);

  // Native bridge receives Apple Music & NetEase status cleanly
  S.onNativeStatus({ app: 'music', running: true, state: 'playing', title: '稻香', artist: '周杰伦', volume: 75 });
  assert.equal(S.isPlaying(), true);
  S.onNativeStatus({ app: 'music', running: false, state: 'stopped' });
  assert.equal(S.isPlaying(), false);
  S.onNativeStatus({ app: 'netease', running: true, volume: 65, hint: '已启动网易云音乐' });
  assert.equal(S.isPlaying(), false);
});

test('4. Overhead giant music screen: geometry, picking box, dock camera, wall quad, ownership handoff', () => {
  const src = read('arcade/stereo.js');
  assert.doesNotMatch(src, /innerHTML|fetch\s*\(|eval\s*\(/);
  const room = read('arcade/room.js'), house = read('arcade/house.js'), home = read('arcade/home.js');
  assert.match(room, /emit\(QUAD, chain\(translate\(cutout\.x, cutout\.y, cutout\.z\), rotY\(cutout\.ry \|\| 0\), rotX\(cutout\.rx \|\| 0\), scale\(cutout\.w, cutout\.h, 1\)\)/);
  assert.match(room, /cameraRig\.frame\(\{ firstPerson, x: kid\.x, y: inRoom\(\) \? 0 : kidLocalY\(\), z: kid\.z, face: kid\.face,/);
  assert.match(room, /houseStereo\.dockCamera/);
  assert.match(room, /houseStereo\.syncWallViewport/);
  assert.match(room, /0\.090 : 0\.080/);
  assert.match(house, /stereoScreen/);
  assert.match(home, /type==='stereoScreen'\)\s*houseStereo\.openMusicScreen\(\)/);
  assert.match(read('arcade/index.html'), /id="stereoWallBar"/);
  for (const file of ['arcade/webroom.js', 'arcade/cinema.js']) assert.doesNotMatch(read(file), /releaseWall\?\.\(\)/, 'no screen destroys another');
  assert.match(read('arcade/media-rooms.js'), /houseStereo\.isOpen\?\.\(\)/);

  const roomSrc = read('arcade/room.js');
  const slice = (a, b) => roomSrc.slice(roomSrc.indexOf(a), roomSrc.indexOf(b, roomSrc.indexOf(a)));
  const gl = { ARRAY_BUFFER: 1, STATIC_DRAW: 2, DYNAMIC_DRAW: 3, createBuffer: () => ({}), bindBuffer() {}, bufferData() {},
    bufferSubData() {}, drawArrays() {}, createTexture: () => ({}), bindTexture() {}, texImage2D() {}, texParameteri() {},
    texSubImage2D() { globalThis.__subs++; }, TEXTURE_2D: 1, RGBA: 2, UNSIGNED_BYTE: 3, TEXTURE_MIN_FILTER: 4, TEXTURE_MAG_FILTER: 5,
    TEXTURE_WRAP_S: 6, TEXTURE_WRAP_T: 7, LINEAR: 8, CLAMP_TO_EDGE: 9 };
  const g2d = new Proxy({}, { get: (_, k) => k === 'createRadialGradient' || k === 'createLinearGradient' ? () => ({ addColorStop() {} }) : () => {} , set: () => true });
  const posted = [];
  const harness = slice('const mul =', '// The pre-B1a') + slice('const A = 0.5', 'const CUBE =') +
    slice('const rgb =', 'const box =') + slice('// Static scenery shares', 'const anisotropy') + `
    const glCache = { mesh: 1 };
    let silhouetteColor = null, structureLog = null, cutawayState = { hiddenGroups: new Set() }, activeGroup = null;
    const draws = [], lights = [];
    function emit(b, m, c, t, g, group) { draws.push({ b, m, t, group }); }
    function addLight(m, model, color, alpha, group) { lights.push({ alpha, group }); return true; }
    const QUAD = { quad: true };
    let scene = '大厅', kid = { x: 0, y: 0, z: 2, level: 0, seated: null }, clock = 1.5, projection = null;
    const inRoom = () => false;
    const cameraRig = { reducedMotion: false };
  `;
  const clicks = {};
  const mkEl = (id, hidden) => ({ hidden, style: {}, attrs: {}, addEventListener(t, fn) { if (t === 'click') clicks[id] = fn; },
    setAttribute(k, v) { this.attrs[k] = v; } });
  const els = new Map();
  const ctx = runBare([], {
    gl, __subs: 0,
    document: { createElement: () => ({ width: 0, height: 0, getContext: () => g2d }), getElementById: id => els.get(id) || (els.set(id, mkEl(id, id === 'stereoWallBar')), els.get(id)) },
    Image: class { set src(v) { this._s = v; Promise.resolve().then(() => this.onload?.()); } },
    window: { houseDesktop: { native: true, cutout: true, postMessage: v => posted.push(v) } },
  });
  vm.runInContext(harness + src, ctx);
  const S = get(ctx, 'houseStereo');

  // geometry / picking
  assert.deepEqual(JSON.parse(JSON.stringify(S.SCREEN_CENTER)), { x: 0, y: 6.95, z: -7.4 });
  assert.deepEqual(JSON.parse(JSON.stringify(S.SCREEN_BOX)), { min: [-3.06, 5.15, -7.8], max: [3.06, 8.9, -7.05] });

  // draw budget: frame + hangers + live stage in group 'stereo', halo via addLight
  const d = S.draw();
  const stereoDraws = get(ctx, 'draws');
  assert.ok(d > 0 && d <= 15, `console + screen <= 15 draws (got ${d})`);
  assert.ok(stereoDraws.every(x => x.group === 'stereo'));
  const texDraws = stereoDraws.filter(x => x.t);
  assert.equal(texDraws.length, 1, 'one live stage draw');
  const lights = get(ctx, 'lights');
  assert.equal(lights.length, 1);
  assert.ok(lights[0].alpha === 0.18 || lights[0].alpha === 0.35);
  S.draw();
  assert.equal(get(ctx, '__subs'), 0, 'idle stage is not repainted every frame');

  // dock camera: not docked -> cam untouched; docked -> aims at the screen
  const cam = { view: new Float32Array(16).fill(0), eyeLocal: { x: 0, y: 1.7, z: 2 } };
  cam.view[10] = 1;
  assert.equal(S.dockCamera(cam, 16 / 9, 1 / 60), cam);
  assert.equal(S.openMusicScreen(), true);
  assert.equal(S.isOpen(), true);
  assert.equal(S.isWallDocked(), true);
  let docked = S.dockCamera(cam, 16 / 9, 1 / 60);
  assert.notEqual(docked, cam);
  for (let i = 0; i < 40; i++) docked = S.dockCamera(cam, 16 / 9, 1 / 60);
  assert.ok(Math.abs(docked.eyeLocal.y - 6.401) < 0.01 && Math.abs(docked.eyeLocal.z + 2.844) < 0.01, 'docked eye at 16:9');
  get(ctx, 'draws').length = 0;
  assert.equal(S.draw() > 0, true);
  assert.equal(get(ctx, 'draws').filter(x => x.t).length, 0, 'no stage draw while the native page projects');

  // projectWallQuad: front-on dock sees the screen as a convex quad
  const q = S.projectWallQuad(docked.viewProj, 1280, 720, 0);
  assert.ok(q && q.blx < q.brx && q.tly < q.bly, 'quad projected');
  assert.ok(q.brx - q.blx > 600, 'screen fills most of the view');
  // opens native page once settled, then parks with a quad + base size
  assert.equal(S.syncWallViewport(docked.viewProj, 1280, 720), null);
  assert.equal(posted.at(-1).action, 'open');
  S.parkWall();
  const park = posted.at(-1);
  assert.equal(park.action, 'park');
  assert.equal(park.keepAudio, true);
  assert.equal(park.baseWidth, 1280);
  assert.equal(park.baseHeight, 720);
  const cut = S.syncWallViewport(docked.viewProj, 1280, 720);
  assert.ok(cut && cut.rx === 0.12 && cut.ry === 0 && Math.abs(cut.y - 6.9482) < 1e-4 && Math.abs(cut.z + 7.3851) < 1e-4 && cut.w === 5.76 && cut.h === 3.24, 'cutout for room.js');
  assert.equal(S.isOpen(), false, 'parked is not docked');

  // leaving the hall hides the overlay; native audio keeps playing (no close)
  vm.runInContext("scene = '照片厅'", ctx);
  assert.equal(S.syncWallViewport(docked.viewProj, 1280, 720), null);
  assert.equal(posted.at(-1).action, 'quad');
  assert.equal(posted.at(-1).quad, null);
  assert.ok(!posted.some(m => m.action === 'close'));
  vm.runInContext("scene = '大厅'", ctx);

  // (a) re-opening after park resumes the live page instead of reloading it
  assert.equal(S.openMusicScreen(), true);
  let d2 = cam;
  for (let i = 0; i < 40; i++) d2 = S.dockCamera(cam, 16 / 9, 1 / 60);
  S.syncWallViewport(d2.viewProj, 1280, 720);
  const reopen = posted.at(-1);
  assert.equal(reopen.action, 'open');
  assert.equal(reopen.resume, true, 'reopen after park resumes');

  // (b) Vinyl -> Pick on music.163.com never navigates
  assert.equal(els.get('stereoWallPick').attrs['aria-pressed'], 'true');
  clicks.stereoWallVinyl();
  assert.equal(els.get('stereoWallVinyl').attrs['aria-pressed'], 'true');
  assert.equal(els.get('stereoWallPick').attrs['aria-pressed'], 'false');
  const before = posted.length;
  clicks.stereoWallPick();
  assert.equal(els.get('stereoWallVinyl').attrs['aria-pressed'], 'false');
  assert.equal(els.get('stereoWallPick').attrs['aria-pressed'], 'true');
  assert.ok(!posted.slice(before).some(m => m.action === 'navigate'), 'no navigate while on music.163.com');
  S.nativeState({ url: 'https://music.163.com/#/song?id=123' });
  clicks.stereoWallPick();
  assert.ok(!posted.slice(before).some(m => m.action === 'navigate'), 'no navigate on music.163.com hash route');
  S.nativeState({ url: 'https://example.com/x' });   // navigated away -> Pick navigates back to music.163.com
  clicks.stereoWallPick();
  assert.ok(posted.slice(before).some(m => m.action === 'navigate' && m.url === 'https://music.163.com/'), 'navigates back when away from music.163.com');

  // (c) live NetEase state: isPlaying, lyrics/title/time, parked vinyl => quad null + WebGL stage
  assert.equal(S.isPlaying(), false);
  S.onWebVinylState({ title: '晴天', artist: '周杰伦', playing: true, time: '01:23 / 04:15',
    lyrics: ['a', 'b', 'c', 'd', 'e'], activeIdx: 2, coverDataUrl: 'data:image/png;base64,AAAA' });
  assert.equal(S.isPlaying(), true);
  clicks.stereoWallVinyl();
  S.parkWall();
  const park2 = posted.at(-1);
  assert.equal(park2.action, 'park'); assert.equal(park2.quad, null); assert.equal(park2.fillVideo, true);
  assert.equal(S.syncWallViewport(d2.viewProj, 1280, 720), null, 'no cutout in parked vinyl mode');
  assert.ok(!posted.slice(before).some(m => m.action === 'quad' && m.quad), 'no non-null quad');
  get(ctx, 'draws').length = 0;
  S.draw();
  assert.equal(get(ctx, 'draws').filter(x => x.t).length, 1, 'WebGL stage draws while parked in vinyl mode');
  assert.equal(S.isPlaying(), true);

  // (d) closing / releasing clears the live state
  S.closeWall();
  assert.equal(S.isPlaying(), false);
  S.openMusicScreen();
  S.onWebVinylState({ title: 't', playing: true, lyrics: [], activeIdx: -1 });
  assert.equal(S.isPlaying(), true);
  S.closeWall();
  assert.equal(S.isPlaying(), false);
  assert.ok(posted.every(m => m.action === 'stereo' || m.owner === 'stereo'), 'every wall message names the hall');
  // ownership: closing again posts nothing
  const n = posted.length;
  S.closeWall();
  assert.equal(posted.length, n);
  assert.equal(S.isOpen(), false);
});

// A tiny DOM: enough for the listening deck (#desk) and the 2D stage, with every painted text recorded.
function stereoHarness({ houseNet = null, native = false } = {}) {
  const src = read('arcade/stereo.js'), roomSrc = read('arcade/room.js');
  const slice = (a, b) => roomSrc.slice(roomSrc.indexOf(a), roomSrc.indexOf(b, roomSrc.indexOf(a)));
  class El {
    constructor(tag) {
      Object.assign(this, { tagName: tag.toUpperCase(), children: [], parent: null, style: {}, attrs: {}, on: {}, className: '', hidden: false, disabled: false, text: '' });
      const names = () => this.className.split(' ').filter(Boolean);
      this.classList = {
        contains: c => names().includes(c), add: c => { if (!names().includes(c)) this.className = [...names(), c].join(' '); },
        remove: c => { this.className = names().filter(n => n !== c).join(' '); },
        toggle: (c, on) => (on ? this.classList.add(c) : this.classList.remove(c)),
      };
    }
    get textContent() { return this.text + this.children.map(c => c.textContent).join(''); }
    set textContent(v) { this.children = []; this.text = String(v); }
    get isConnected() { return this === desk || !!this.parent?.isConnected; }
    appendChild(c) { c.parent = this; this.children.push(c); return c; }
    replaceChildren() { for (const c of this.children) c.parent = null; this.children = []; this.text = ''; }
    setAttribute(k, v) { this.attrs[k] = v; }
    addEventListener(t, fn) { (this.on[t] ||= new Set()).add(fn); }
    removeEventListener(t, fn) { this.on[t]?.delete(fn); }
    fire(t) { for (const fn of [...(this.on[t] || [])]) fn({ target: this }); }
    all() { return this.children.flatMap(c => [c, ...c.all()]); }
    find(cls) { return this.all().find(e => e.classList.contains(cls)); }
    button(text) { return this.all().find(e => e.tagName === 'BUTTON' && !e.hidden && e.textContent.includes(text)); }
  }
  const desk = new El('dialog');
  desk.open = false;
  desk.showModal = () => { desk.open = true; };
  desk.close = () => { if (desk.open) { desk.open = false; desk.fire('close'); } };
  const painted = [], fills = [], clock = { now: 1_000_000 }, posted = [], opened = [], bar = new El('div');
  bar.hidden = true;
  const g2d = new Proxy({ fillText: s => painted.push(s), fillRect: (...r) => fills.push(r) }, {
    get: (t, k) => t[k] ?? (/Gradient$/.test(String(k)) ? () => ({ addColorStop() {} }) : () => {}), set: () => true });
  const gl = new Proxy({ createBuffer: () => ({}), createTexture: () => ({}) }, { get: (t, k) => t[k] ?? (/^[A-Z0-9_]+$/.test(String(k)) ? k : () => {}) });
  const window = { houseNet, open: (...a) => opened.push(a) };
  if (native) window.houseDesktop = { native: true, stereo: true, postMessage: v => posted.push(v) };
  const ctx = runBare([], {
    gl, window, desk, Date: { now: () => clock.now }, setTimeout: () => 0, setInterval: () => 1, clearInterval() {},
    document: { createElement: t => (t === 'canvas' ? { getContext: () => g2d } : new El(t)), addEventListener() {},
      getElementById: id => (id === 'stereoWallBar' ? bar : id.startsWith('stereoWall') ? new El('button') : null) },
  });
  vm.runInContext(slice('const mul =', '// The pre-B1a') + slice('const A = 0.5', 'const CUBE =') + slice('const rgb =', 'const box =') +
    slice('// Static scenery shares', 'const anisotropy') + `
    const glCache = { mesh: 1 };
    let silhouetteColor = null, structureLog = null, cutawayState = null, activeGroup = null, calm = false;
    const QUAD = {}, reducedMotion = () => calm;
    function emit() {}
    function addLight() {}
    let scene = '大厅', kid = { x: 5.0, y: 0, z: 18.9, level: 0, seated: null }, clock = 1.5;
    const inRoom = () => false, houseSky = { hourNow: () => 12 };
  ` + src, ctx);
  const S = get(ctx, 'houseStereo');
  // One painted frame of the overhead screen: the texts, and how full the progress bar is (0..1).
  const frame = () => {
    painted.length = fills.length = 0;
    vm.runInContext('clock += 1', ctx);
    const draws = S.draw(), [track, fill] = fills.filter(r => r[1] === 536);
    return { draws, texts: [...painted], progress: track ? fill[2] / track[2] : null };
  };
  return { S, ctx, desk, clock, posted, opened, frame };
}

test('4b. welcome BGM and the hall hearth', () => {
  const store = new Map(), made = [], ramps = [];
  const M = stereoHarness();
  const { S, ctx } = M;
  ctx.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) };
  const noop = () => {};
  ctx.window.AudioContext = function () {
    this.currentTime = 0; this.destination = {}; this.resume = noop;
    this.createGain = () => ({ gain: { value: 1, cancelScheduledValues: noop, setValueAtTime: noop,
      linearRampToValueAtTime: (v, t) => ramps.push([v, t]), exponentialRampToValueAtTime: noop }, connect: noop });
    this.createOscillator = () => ({ type: 'sine', frequency: { value: 440 }, connect: noop, start: noop, stop: noop });
  };
  ctx.Audio = class { constructor() { this.paused = true; this.volume = 1; made.push(this); }
    play() { this.paused = false; return Promise.resolve(); } pause() { this.paused = true; } };

  store.set('house-welcome-bgm', 'off');
  assert.equal(S.welcome(), false, 'a manual pause is remembered');
  store.delete('house-welcome-bgm');
  assert.equal(S.welcome(), true);
  assert.equal(S.isPlaying(), true);
  assert.deepEqual(ramps.at(-1), [0.12, 2.5]);
  assert.equal(S.welcome(), false, 'never on top of something already playing');

  assert.equal(made.length, 0, 'nothing before a gesture');
  vm.runInContext('kid = { x: -8.9, y: 0, z: 4.2 };', ctx);
  assert.equal(S.fireTarget(), 0.06, 'ducked under music');
  S.openDesk('local');
  M.desk.button('暂停').fire('click');
  assert.equal(store.get('house-welcome-bgm'), 'off');
  assert.equal(S.fireTarget(), 0.32);
  vm.runInContext('kid = { x: -3.9, y: 0, z: 4.2 };', ctx);
  assert.ok(S.fireTarget() > 0.1 && S.fireTarget() < 0.2, 'fades with distance');
  vm.runInContext('kid = { x: 1.5, y: 0, z: 4.2 };', ctx);
  assert.equal(S.fireTarget(), 0);
  vm.runInContext("kid = { x: -8.9, y: 0, z: 4.2 }; scene = '影院';", ctx);
  assert.equal(S.fireTarget(), 0);
  vm.runInContext("scene = '大厅';", ctx);
  ctx.window.houseRtc = { state: () => ({ speaking: false, remotePeers: [{ speaking: true }] }) };
  assert.equal(S.fireTarget(), 0.06, 'ducked under a friend talking');
  delete ctx.window.houseRtc;
  assert.equal(S.lightFire(), true);
  assert.match(made.at(-1).src, /tavern-fire\.m4a$/);
  assert.equal(made.at(-1).loop, true);
  S.tickFire();
  assert.ok(made.at(-1).volume > 0 && !made.at(-1).paused);
  ctx.window.houseAmbient.setOff(true);
  assert.equal(store.get('house-ambient-sfx'), 'off');
  assert.equal(S.fireTarget(), 0);
  assert.ok(existsSync(new URL('../arcade/games/liars-tavern/sfx/tavern-fire.m4a', import.meta.url)));
});

test('5. Listening deck: five source sleeves in #desk, .stereo-deck leaves with the dialog, sleeves and controls reach the same APIs', () => {
  const H = stereoHarness({ native: true }), { S, desk, posted } = H;
  S.openDesk();
  assert.equal(desk.open, true);
  assert.equal(desk.classList.contains('stereo-deck'), true);
  const sleeves = desk.all().filter(e => e.classList.contains('deck-sleeve'));
  assert.deepEqual(sleeves.map(e => e.children.find(c => c.tagName === 'STRONG').textContent), ['网易云巨幕', '网易云 App', 'Apple Music', '无损黑胶', '小屋 BGM']);
  assert.equal(desk.find('deck-host').hidden, true, 'no host card on your own');
  // Choosing a record swaps only the panel: the turntable is not rebuilt.
  const root = desk.find('deck-body');
  desk.button('Apple Music').fire('click');
  assert.equal(desk.find('deck-body'), root);
  assert.equal(desk.find('sleeve-music').attrs['aria-pressed'], 'true');
  desk.button('播放 / 暂停').fire('click');
  assert.deepEqual({ ...posted.at(-1) }, { action: 'stereo', app: 'music', cmd: 'playpause' });
  S.onNativeStatus({ app: 'music', running: true, state: 'playing', title: '稻香', artist: '周杰伦', volume: 75 });
  assert.equal(root.classList.contains('is-playing'), true);
  assert.equal(desk.find('deck-title').textContent, '稻香');
  S.onNativeStatus({ app: 'music', running: false, state: 'stopped' });
  assert.equal(root.classList.contains('is-playing'), false);
  desk.find('sleeve-netease').fire('click');
  desk.button('打开网易云').fire('click');
  assert.deepEqual({ ...posted.at(-1) }, { action: 'stereo', app: 'netease', cmd: 'launch' });
  // The big-screen sleeve docks the overhead screen, and the deck puts itself away.
  desk.find('sleeve-screen').fire('click');
  assert.equal(S.isOpen(), true);
  assert.equal(desk.open, false);
  assert.equal(desk.classList.contains('stereo-deck'), false);
  S.closeWall();
  S.openDesk('album');
  assert.equal(desk.classList.contains('stereo-deck'), true);
  desk.close();
  assert.equal(desk.className, '', 'Esc / 关闭 leaves a plain #desk for the next sheet');
});

test('6. Golden notes rise from the console only while music plays, at no extra draw; none with reduced motion', () => {
  const H = stereoHarness(), { S, ctx } = H;
  vm.runInContext('const batches = [], packed = updateDynamicBatch; updateDynamicBatch = (b, items) => { batches.push(items); return packed(b, items); };', ctx);
  const items = () => { const d = S.draw(); return { d, items: get(ctx, 'batches').at(-1) }; };
  const idle = items();
  S.applyRemoteState({ source: 'local', title: '小屋 BGM', playing: true, pos: 0, dur: 0 });
  const on = items(), notes = on.items.slice(idle.items.length);
  assert.ok(notes.length >= 12, 'notes: ' + notes.length);
  assert.ok(on.d <= 15 && on.d === idle.d, `draws ${idle.d} -> ${on.d}`);
  assert.ok(notes.every(n => n.y > 0.85 && n.y < 2.8 && Math.abs(n.z - S.POS.z) < 0.9 && n.x < S.POS.x + 0.1 && n.x > S.POS.x - 0.7), 'over the console, inside the hall');
  vm.runInContext('calm = true', ctx);
  assert.equal(items().items.length, idle.items.length);
});

test('7. broadcastStereo: only the host sends; at once on a change, every 1.5 s while the song just runs on', () => {
  const sent = [];
  let host = false;
  const H = stereoHarness({ native: true, houseNet: { isHost: () => host, sendStereoState: p => { sent.push(JSON.parse(JSON.stringify(p))); return true; } } });
  const { S, clock } = H, lyrics = Array.from({ length: 20 }, (_, i) => '第' + i + '句');
  const web = extra => S.onWebVinylState({ title: '晴天', artist: '周杰伦', playing: true, time: '01:23 / 04:29', lyrics, activeIdx: 10, ...extra });
  S.openMusicScreen();
  S.nativeState({ url: 'https://music.163.com/#/song?id=186016' });
  web();
  assert.equal(sent.length, 0, 'offline or guest: silent');
  host = true;
  web();
  assert.deepEqual(sent, [{ source: 'netease', url: 'https://music.163.com/#/song?id=186016', title: '晴天', artist: '周杰伦', playing: true,
    pos: 83, dur: 269, rate: 1, lyricWindow: lyrics.slice(7, 14), lyricActive: 3 }]);
  clock.now += 500; web({ time: '01:24 / 04:29' });
  assert.equal(sent.length, 1, 'steady progress is throttled');
  clock.now += 1000; web({ time: '01:25 / 04:29' });
  assert.equal(sent.length, 2); assert.equal(sent[1].pos, 85);
  web({ time: '01:25 / 04:29', activeIdx: 11 });
  assert.equal(sent.length, 3, 'a new lyric line goes out at once'); assert.equal(sent[2].lyricWindow[sent[2].lyricActive], '第11句');
  web({ activeIdx: 1 }); assert.deepEqual([sent[3].lyricActive, sent[3].lyricWindow[1]], [1, '第1句'], 'start of the song');
  web({ activeIdx: 19 }); assert.equal(sent[4].lyricWindow[sent[4].lyricActive], '第19句', 'end of the song');
  web({ activeIdx: -1 }); assert.equal(sent[5].lyricActive, -1);
  web({ activeIdx: -1, playing: false }); assert.equal(sent[6].playing, false);
  for (const p of sent) assert.ok(p.lyricWindow.length <= 7 && p.lyricActive >= -1 && p.lyricActive < 7);
  S.closeWall();
  assert.deepEqual([sent.at(-1).source, sent.at(-1).playing, sent.at(-1).url], ['none', false, '']);
  S.onNativeStatus({ app: 'music', running: true, state: 'playing', title: '稻香', artist: '周杰伦' });
  assert.deepEqual([sent.at(-1).source, sent.at(-1).title, sent.at(-1).url], ['music', '稻香', '']);
  // A page outside music.163.com is never shared.
  S.openMusicScreen(); S.nativeState({ url: 'https://example.com/private' }); web({ title: 'x' });
  assert.equal(sent.at(-1).url, '');
});

test('8. applyRemoteState: a guest sees the host song run on, lyrics and the sync button; own music wins; null clears', () => {
  const H = stereoHarness(), { S, desk, clock, frame, opened } = H;
  const sync = { source: 'netease', url: 'https://music.163.com/#/song?id=186016', title: '晴天', artist: '周杰伦', playing: true, pos: 83, dur: 269, rate: 1,
    lyricWindow: ['一', '二', '三', '四', '五', '六', '七'], lyricActive: 3, serverTime: 5000 };
  assert.equal(S.isPlaying(), false);
  S.applyRemoteState(sync, 7000);                       // the relay stamped it 2 s ago
  assert.equal(S.isPlaying(), true, 'console VU bars and the overhead record spin');
  let f = frame();
  for (const s of ['晴天', '周杰伦', '01:25 / 04:29', ...sync.lyricWindow]) assert.ok(f.texts.includes(s), s);
  assert.ok(f.draws <= 15);
  clock.now += 10_000;
  f = frame();
  assert.ok(f.texts.includes('01:35 / 04:29'), 'live progress'); assert.ok(Math.abs(f.progress - 95 / 269) < 1e-9);
  clock.now += 1e6;
  assert.ok(frame().texts.includes('04:29 / 04:29'), 'never past the end');
  S.applyRemoteState({ ...sync, serverTime: 9000 }, 7000);
  assert.ok(frame().texts.includes('01:23 / 04:29'), 'a clock that runs ahead never rewinds');
  S.applyRemoteState({ ...sync, playing: false }, 99_000);
  clock.now += 5000;
  assert.equal(S.isPlaying(), false);
  assert.ok(frame().texts.includes('01:23 / 04:29'), 'paused stays put');
  // The deck: host card with one click to the same song; a foreign link from the wire never opens.
  S.applyRemoteState(sync, 5000);
  S.openDesk();
  const card = desk.find('deck-host');
  assert.equal(card.hidden, false);
  assert.match(card.textContent, /房主正在播：晴天/);
  card.button('同款网易云').fire('click');
  assert.equal(opened.at(-1)[0], sync.url);
  for (const url of ['https://music.163.com.evil.example/', 'javascript:alert(1)', 'https://evil.example/music.163.com']) {
    S.applyRemoteState({ ...sync, url }, 5000);
    assert.equal(card.all().find(e => e.tagName === 'BUTTON').hidden, true, 'foreign link hides the sync button');
  }
  S.applyRemoteState({ source: 'local', title: '小屋 BGM', playing: true, pos: 0, dur: 0 });
  assert.ok(card.button('同步小屋 BGM'));
  S.applyRemoteState({ source: 'music', title: '稻香', playing: true, pos: 0, dur: 0 });
  assert.equal(card.all().find(e => e.tagName === 'BUTTON').hidden, true, 'Apple Music cannot be joined');
  // My own music takes the screen back; the host card stays as an offer.
  S.onNativeStatus({ app: 'music', running: true, state: 'playing', title: '我的歌', artist: '我' });
  f = frame();
  assert.ok(f.texts.includes('我的歌') && !f.texts.includes('稻香'));
  assert.equal(card.hidden, false);
  S.onNativeStatus({ app: 'music', running: false, state: 'stopped' });
  for (const gone of [null, { source: 'none' }, { source: 'constructor' }]) {
    S.applyRemoteState(sync, 5000); assert.equal(S.isPlaying(), true);
    S.applyRemoteState(gone, 5000);
    assert.equal(S.isPlaying(), false); assert.equal(card.hidden, true); assert.ok(!frame().texts.includes('晴天'));
  }
  // Junk on the wire is trimmed, never thrown.
  S.applyRemoteState({ source: 'local', title: 7, playing: 1, pos: NaN, dur: -4, lyricWindow: Array(50).fill({}), lyricActive: 40 }, NaN);
  assert.ok(frame().texts.length > 0);
  // With the Mac bridge the same button docks the player's own overhead screen on the host's song.
  const M = stereoHarness({ native: true });
  M.S.applyRemoteState(sync, 5000);
  M.S.openDesk();
  M.desk.button('在顶部大屏打开同款网易云').fire('click');
  assert.equal(M.S.isOpen(), true); assert.equal(M.desk.open, false);
});

test('9. Bidirectional switch: 小屋 BGM -> 网易云 pauses BGM & docks screen; 网易云 -> 小屋 BGM hides parked wall & switches back', () => {
  const M = stereoHarness({ native: true });
  const { S, desk, posted, frame, ctx } = M;
  const noop = () => {};
  ctx.window.AudioContext = function () {
    this.currentTime = 0; this.destination = {}; this.resume = noop;
    this.createGain = () => ({ gain: { value: 1, setValueAtTime: noop, linearRampToValueAtTime: noop, exponentialRampToValueAtTime: noop }, connect: noop });
    this.createOscillator = () => ({ type: 'sine', frequency: { value: 440 }, connect: noop, start: noop, stop: noop });
  };
  S.openDesk('local');
  desk.button('播放').fire('click');
  assert.equal(S.isPlaying(), true, 'local BGM started');
  assert.ok(frame().texts.some(t => /小屋 BGM/.test(t)), 'stage initially shows 小屋 BGM');
  assert.equal(S.openMusicScreen(), true);
  assert.equal(S.isWallDocked(), true, 'NetEase wall docked');
  assert.equal(S.isPlaying(), false, 'local BGM paused on switch to NetEase');
  const cam = S.dockCamera({ eyeLocal: { x: 0, y: 1.7, z: 0 }, view: new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]) }, 16 / 9, 1.0);
  S.syncWallViewport(cam.viewProj, 1280, 720);
  S.onWebVinylState({ title: '晴天', artist: '周杰伦', playing: true, time: '00:10 / 04:29', lyrics: ['故事的小黄花'], activeIdx: 0 });
  assert.equal(S.isPlaying(), true);
  S.parkWall();
  posted.length = 0;
  S.openDesk('local');
  desk.button('播放').fire('click');
  assert.ok(posted.some(m => m.action === 'park' && m.keepAudio === false && m.quad === null), 'parked NetEase muted & hidden');
  assert.ok(frame().texts.some(t => /小屋 BGM/.test(t)), 'stage switches back to 小屋 BGM');
  assert.equal(S.openMusicScreen(), true);
  assert.equal(S.isWallDocked(), true);
  assert.ok(!frame().texts.some(t => /小屋 BGM/.test(t)), 'stage leaves 小屋 BGM when returning to NetEase');
});

test('10. Dual-Mac real-time NetEase sync: host prefers songUrl over homepage, guest follow emits syncStereo on song change / pause / clear', () => {
  const sent = [];
  const H = stereoHarness({ native: true, houseNet: { isHost: () => true, sendStereoState: p => { sent.push(JSON.parse(JSON.stringify(p))); return true; } } });
  H.S.openMusicScreen();
  H.S.onWebVinylState({
    title: '晴天', artist: '周杰伦', playing: true, time: '00:15 / 04:29',
    lyrics: ['故事的小黄花'], activeIdx: 0, songUrl: 'https://music.163.com/#/song?id=186016',
  });
  assert.equal(sent.at(-1).url, 'https://music.163.com/#/song?id=186016', 'host broadcasts exact songUrl even when wall.url is homepage');

  const G = stereoHarness({ native: true });
  const id = new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
  G.S.applyRemoteState({
    source: 'netease', url: 'https://music.163.com/#/song?id=186016', title: '晴天', artist: '周杰伦',
    playing: true, pos: 40, dur: 269, rate: 1, lyricWindow: ['故事的小黄花'], lyricActive: 0, serverTime: 5000,
  }, 5000);
  G.S.openDesk();
  G.desk.button('在顶部大屏打开同款网易云').fire('click');
  const cam = G.S.dockCamera({ eyeLocal: { x: 0, y: 1.7, z: 0 }, view: id }, 16 / 9, 1.0);
  G.S.syncWallViewport(cam.viewProj, 1280, 720);
  G.posted.length = 0;

  // Host switches song -> guest automatically receives syncStereo with new songId
  G.S.applyRemoteState({
    source: 'netease', url: 'https://music.163.com/#/song?id=185811', title: '稻香', artist: '周杰伦',
    playing: true, pos: 5, dur: 223, rate: 1, lyricWindow: [], lyricActive: -1, serverTime: 6000,
  }, 6000);
  const s1 = G.posted.find(m => m.action === 'syncStereo');
  assert.ok(s1, 'guest emits syncStereo on host song change');
  assert.equal(s1.songId, '185811');
  assert.equal(s1.playing, true);

  // Host pauses -> guest emits syncStereo playing: false
  G.posted.length = 0;
  G.S.applyRemoteState({
    source: 'netease', url: 'https://music.163.com/#/song?id=185811', title: '稻香', artist: '周杰伦',
    playing: false, pos: 12, dur: 223, rate: 1, lyricWindow: [], lyricActive: -1, serverTime: 7000,
  }, 7000);
  const s2 = G.posted.find(m => m.action === 'syncStereo');
  assert.ok(s2 && s2.playing === false, 'guest emits syncStereo pause');

  // Guest closes wall -> follow stops, no further syncStereo
  G.S.closeWall();
  G.posted.length = 0;
  G.S.applyRemoteState({
    source: 'netease', url: 'https://music.163.com/#/song?id=99999', title: '七里香', artist: '周杰伦',
    playing: true, pos: 0, dur: 299, rate: 1, lyricWindow: [], lyricActive: -1, serverTime: 8000,
  }, 8000);
  assert.equal(G.posted.some(m => m.action === 'syncStereo'), false, 'closing wall disables follow mode');
});

test('11. One sound at a time: each source that starts pauses the others, once, and a late status cannot take it back', () => {
  const M = stereoHarness({ native: true });
  const { S, ctx, posted, clock } = M;
  const toasts = [], tapped = [];
  let album = 0;
  ctx.indoorToast = text => toasts.push(text);
  ctx.window.houseStopWelcomeBgm = () => (album ? (album = 0, true) : false);
  ctx.window.houseAudioStage = { webStatus: () => ({}), setWebSource: (...a) => tapped.push(a), setRoom() {}, watchLevels() {}, getSpectrum: () => false,
    onChange: () => () => {}, getState: () => ({ mode: 'headphones' }), getChannelLevels: () => ({}), stopChannelSweep() {} };
  const sent = (app, cmd) => posted.filter(m => m.action === 'stereo' && m.app === app && m.cmd === cmd).length;
  const web = () => posted.filter(m => m.action === 'syncStereo' && m.playing === false).length;

  assert.equal(S.openMusicScreen(), true);
  const cam = S.dockCamera({ eyeLocal: { x: 0, y: 1.7, z: 0 }, view: new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]) }, 16 / 9, 1.0);
  S.syncWallViewport(cam.viewProj, 1280, 720);
  S.onWebVinylState({ title: '晴天', artist: '周杰伦', playing: true });
  S.parkWall();
  album = 1; posted.length = 0;

  // NetEase app starts: the parked page is paused and muted, the album song stops.
  S.onNativeStatus({ app: 'netease', running: true, state: 'playing', title: '稻香' });
  assert.equal(web(), 1);
  assert.ok(posted.some(m => m.action === 'park' && m.keepAudio === false));
  assert.equal(album, 0);
  assert.equal(S.preferredSource(), 'netease');
  assert.deepEqual(tapped.at(-1), ['hall', true, 'netease']);
  assert.match(toasts.at(-1), /已自动暂停网易云巨幕、小屋 BGM，切换至网易云 App 6\.1 声场/);

  // The page's last "playing" arrives late: ignored, nothing flips back.
  S.onWebVinylState({ title: '晴天', artist: '周杰伦', playing: true });
  assert.equal(sent('netease', 'pause'), 0);

  // Apple Music starts: NetEase is told to pause exactly once.
  S.onNativeStatus({ app: 'music', running: true, state: 'playing', title: '夜曲' });
  assert.equal(sent('netease', 'pause'), 1);
  assert.deepEqual(tapped.at(-1), ['hall', true, 'music']);
  S.onNativeStatus({ app: 'netease', running: true, state: 'playing', title: '稻香' });
  assert.equal(sent('music', 'pause'), 0, 'a stale report does not take the hall back');
  S.onNativeStatus({ app: 'netease', running: true, state: 'playing', title: '稻香' });
  clock.now += 10000;
  S.onNativeStatus({ app: 'netease', running: true, state: 'playing', title: '稻香' });
  assert.equal(sent('music', 'pause'), 0, 'nor later, when the pause simply did not work');

  // A title read off a window never interrupts anything.
  S.onNativeStatus({ app: 'netease', running: true, state: 'stopped' });
  S.onNativeStatus({ app: 'netease', running: true, state: 'playing', title: '?', inferred: true });
  assert.equal(sent('music', 'pause'), 0);

  // The page plays again: both apps pause and it gets its voice back.
  clock.now += 10000; posted.length = 0;
  S.onWebVinylState({ title: '晴天', artist: '周杰伦', playing: false });
  S.onWebVinylState({ title: '晴天', artist: '周杰伦', playing: true });
  assert.equal(sent('music', 'pause'), 1);
  assert.equal(sent('netease', 'pause'), 1);
  assert.ok(posted.some(m => m.action === 'park' && m.keepAudio === true));
  assert.equal(S.preferredSource(), 'web');
  assert.deepEqual(tapped.at(-1), ['hall', true, 'web']);

  // Choosing the NetEase sleeve while the page plays: the page stays the source until the app is started.
  S.openDesk('local');
  M.desk.find('sleeve-netease').fire('click');
  M.desk.button('打开网易云 App').fire('click');
  assert.equal(S.preferredSource(), 'netease');
  assert.deepEqual(tapped.at(-1), ['hall', true, 'netease'], 'handed over at once');
});
