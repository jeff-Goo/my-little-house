#!/usr/bin/env node
// 「砂城 · 星光行动」: movement, ballistics, map, audio, draw budget and the native pointer bridge.
// No browser: the page's own scripts run in a VM with the real three.js, a stub renderer and a stub DOM.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);
const read = path => fs.readFileSync(new URL(path, root), 'utf8');
const DIR = 'arcade/games/starlight-arena/';
const html = read(DIR + 'index.html');
const SCRIPTS = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1]);
const PURE = ['tune.js', 'map.js', 'sim.js', 'range.js'];
let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log('  ✓ ' + name);
}
const plain = value => JSON.parse(JSON.stringify(value));
function core() {
  const c = vm.createContext({ console });
  for (const f of PURE) vm.runInContext(read(DIR + f), c, { filename: f });
  return c;
}
const { ArenaTune: T, ArenaMap: M, ArenaSim: S, ArenaRange: R } = core();

// ------------------------------------------------------------ the whole page, headless
function ctx2d() {
  return new Proxy({}, {
    get: (t, k) => k in t ? t[k]
      : ['createLinearGradient', 'createRadialGradient', 'createPattern'].includes(k) ? () => ({ addColorStop() {} })
      : ['getImageData', 'createImageData'].includes(k) ? (...a) => ({ data: new Uint8ClampedArray(a.at(-1) * a.at(-2) * 4) })
      : k === 'measureText' ? () => ({ width: 10 }) : () => {},
    set: (t, k, v) => { t[k] = v; return true; },
  });
}
async function page({ protocol = 'http:', early = null, lobby = false, AudioContext } = {}) {
  const listeners = {}, fetched = [], posted = [];
  const on = who => (type, fn) => { (listeners[who + type] ??= []).push(fn); };
  const emit = (who, type, event = {}) => { for (const fn of listeners[who + type] || []) fn({ preventDefault() {}, ...event }); };
  let clock = 1000, raf = [];
  const document = { createElement: tag => node(tag), createElementNS: (ns, tag) => node(tag), getElementById: id => ids[id], addEventListener: on('doc'),
    pointerLockElement: null, exitPointerLock() { this.pointerLockElement = null; emit('doc', 'pointerlockchange'); } };
  function node(tag, who = 'el') {
    return { tag, children: [], style: {}, className: '', textContent: '', width: 0, height: 0,
      appendChild(child) { this.children.push(child); return child; }, remove() {}, focus() {}, getContext: ctx2d, setAttribute() {},
      addEventListener: on(who), requestPointerLock() {
        document.pointerLockElement = this;
        emit('doc', 'pointerlockchange');
        return Promise.resolve();
      } };
  }
  const ids = { view: node('canvas', 'canvas'), hud: node('div'), app: node('div') };
  const c = vm.createContext({ console, document, performance: { now: () => clock }, location: { protocol },
    localStorage: { data: {}, getItem(k) { return this.data[k] ?? null; }, setItem(k, v) { this.data[k] = String(v); } },
    setTimeout: fn => { fn(); return 0; }, clearTimeout() {}, requestAnimationFrame: fn => raf.push(fn),
    addEventListener: on('win'), innerWidth: 1440, innerHeight: 900, devicePixelRatio: 2,
    fetch: url => { fetched.push(url); return Promise.resolve({ ok: false }); },
    Audio: function () { throw new Error('new Audio() is banned'); } });
  c.window = c;
  if (AudioContext) c.AudioContext = AudioContext;
  c.parent = { postMessage: m => posted.push(plain(m)) };
  vm.runInContext(read('arcade/vendor/three.min.js'), c);
  vm.runInContext(`THREE.WebGLRenderer = class {
    constructor() { const r = { calls: 0, triangles: 0 }; this.info = { render: r, reset() { r.calls = r.triangles = 0; } }; this.shadowMap = {}; }
    setPixelRatio(v) { this.ratio = v; } getPixelRatio() { return this.ratio; }
    setSize() {} clear() {} clearDepth() {} compile() {}
    render(scene, camera) {
      scene.updateMatrixWorld(); camera.updateMatrixWorld();
      scene.traverseVisible(o => {
        if (!(o.isMesh || o.isPoints || o.isLine) || (o.isInstancedMesh && !o.count)) return;
        this.info.render.calls++;
        const g = o.geometry;
        this.info.render.triangles += (g.index ? g.index.count : g.attributes.position.count) / 3 * (o.isInstancedMesh ? o.count : 1);
      });
    }
  };`, c);
  for (const src of SCRIPTS) if (!src.includes('vendor')) vm.runInContext(read(DIR + src), c, { filename: src });
  const tick = async (frames = 1) => {
    for (let i = 0; i < frames; i++) {
      clock += 1000 / 60;
      const queue = raf;
      raf = [];
      queue.forEach(fn => fn(clock));
      await 0;
    }
  };
  // Pick the range (3) on the launch card and start it.
  // Through the lobby and its briefing until the game is on screen.
  const enter = async digit => {
    tap(digit); tap('Enter');
    for (let i = 0; i < 200 && !inGame(); i++) await tick(1);
  };
  const inGame = () => ids.hud.className === '';
  const range = () => enter('Digit3');
  const tap = code => { emit('win', 'keydown', { code, repeat: false }); emit('win', 'keyup', { code }); };
  const texts = n => [n.textContent, ...n.children.flatMap(texts)].filter(Boolean);
  const hud = cls => texts(ids.hud.children.find(x => x.className === cls)).join(' | ');
  const fromRoom = data => emit('win', 'message', { source: c.parent, data: { v: 1, game: 'starlight-arena', ...data } });
  if (early) fromRoom(early);
  // The world is built over several frames behind the loading card.
  for (let i = 0; i < 400 && !posted.some(m => m.type === 'ready'); i++) await tick(1);
  if (!lobby) for (let i = 0; i < 400 && c.ArenaDebug && !c.ArenaDebug.precacheState().done; i++) await tick(1);
  return { c, posted, fetched, tick, tap, range, enter, ids, hud, emit, fromRoom, document };
}

// ------------------------------------------------------------ movement
function strafe(mode) {
  const w = S.createWorld(1), p = S.createPlayer(-27, -31, 0, 'ak');
  let t = 0;
  const step = input => { S.step(w, p, input, t); t += T.MOVE.TICK; };
  for (let i = 0; i < 128; i++) step({ r: true });
  const top = Math.hypot(p.vx, p.vz);
  let first = null, ticks = 0;
  for (let i = 1; i < 40; i++) {
    step(mode === 'counter' ? { l: true } : {});
    const accurate = Math.hypot(p.vx, p.vz) <= T.MOVE.accurate * T.WEAPONS.ak.speed;
    if (accurate && first === null) first = i;
    if (accurate) ticks++;
    else if (first !== null) break;
  }
  return { top, ms: first * T.MOVE.TICK * 1000, ticks };
}
await test('counter-strafe is accurate in 78 ms, a plain release in 203 ms, with a 125-140 ms window', () => {
  const counter = strafe('counter'), release = strafe('release');
  assert.ok(Math.abs(counter.top - 4.1) < .01, `AK top speed ${counter.top}`);
  assert.equal(counter.ms, 78.125);
  assert.equal(release.ms, 203.125);
  const window = counter.ticks * T.MOVE.TICK * 1000;
  assert.ok(window >= 125 && window <= 141, `window ${window}`);
});

// ------------------------------------------------------------ gunplay
await test('damage checkpoints', () => {
  const hp = (...a) => S.damage(...a).hp, bare = { helmet: false, armor: 0 };
  assert.equal(hp('ak', 'head', 52), 100);
  assert.equal(hp('m4', 'head', 0), 92);
  assert.equal(hp('awp', 'chest', 0), 112);
  assert.equal(hp('awp', 'leg', 0), 86);
  assert.equal(hp('deagle', 'head', 40), 100);
  assert.equal(hp('usp', 'head', 0), 71);
  assert.equal(hp('usp', 'head', 34, bare), 100);
  assert.deepEqual([T.WEAPONS.knife.slash, T.WEAPONS.knife.heavy, T.WEAPONS.knife.back], [40, 65, 3]);
});

await test('AK and M4 recoil tables are deterministic (6.2° and 3.8° climbs)', () => {
  const trace = id => Array.from({ length: T.WEAPONS[id].mag }, (_, i) => S.recoilAt(id, i));
  for (const [id, climb, left, right] of [['ak', 6.22, -1.99, 2.15], ['m4', 3.76, -1.05, .99]]) {
    const a = trace(id);
    assert.deepEqual(plain(a), plain(trace(id)));
    assert.deepEqual(plain(a[0]), [0, 0], 'the first shot is exact');
    const xs = a.map(p => p[0]), ys = a.map(p => p[1]);
    assert.ok(Math.abs(Math.max(...ys) - climb) < .01, `${id} climb ${Math.max(...ys)}`);
    assert.ok(Math.abs(Math.min(...xs) - left) < .01 && Math.abs(Math.max(...xs) - right) < .01, id + ' sweep');
  }
});

await test('held fire keeps its cadence, reload lands late, AWP unscopes into the bolt and restores', () => {
  const w = S.createWorld(3), p = S.createPlayer(0, 34, 0, 'ak');
  for (let t = 1; t < 2.001; t += 1 / 60) S.update(w, p, t, true);
  const shots = w.events.filter(e => e.type === 'shot').map(e => e.t);
  assert.ok(shots.length >= 10 && shots.length <= 11, `${shots.length} shots in 1 s`);
  assert.ok(shots.slice(1).every((t, i) => Math.abs(t - shots[i] - .1) < 1e-9));
  S.startReload(w, p, 3);
  S.update(w, p, 3 + T.WEAPONS.ak.lands - .01, false);
  assert.ok(p.inv.ak.mag < 30);
  S.update(w, p, 3 + T.WEAPONS.ak.lands + .01, false);
  assert.equal(p.inv.ak.mag, 30);
  S.switchTo(w, p, 'awp', 10);
  S.secondary(w, p, 12);
  assert.equal(p.scope, 1);
  assert.ok(S.fire(w, p, 12.5));
  assert.equal(p.scope, 0);
  S.update(w, p, 14.1, false);
  assert.equal(p.scope, 1);
  assert.deepEqual([...T.SCOPE.fov], [74, 30, 9]);
  assert.equal(T.SCOPE.settle, .18);
});

// ------------------------------------------------------------ map
await test('no spawn-to-spawn sightline: 0 of 38,088 rays open; the mid AWP lane is 44.5 m', () => {
  let tested = 0, open = 0;
  for (let ax = -11; ax <= 11; ax++) for (let az = 29; az <= 34; az++) {
    for (let bx = -11; bx <= 11; bx++) for (let bz = -34; bz <= -29; bz++) {
      for (const eye of [T.MOVE.eye, T.MOVE.crouchEye]) {
        tested++;
        if (M.visible([ax, eye, az], [bx, eye, bz])) open++;
      }
    }
  }
  assert.equal(tested, 38088);
  assert.equal(open, 0);
  assert.equal(M.visible([0, 1.63, 24.5], [0, 1.63, -20]), true);
  assert.equal(24.5 - -20, 44.5);
});

await test('Long is a dead-even meeting at about 12.2 s', () => {
  const at = from => M.pathLength(from, [32, 1]) / T.WEAPONS.knife.speed;
  const t = at(M.SPAWNS.T), ct = at(M.SPAWNS.CT);
  assert.ok(Math.abs(t - 12.2) < .4 && Math.abs(ct - 12.2) < .4, `${t} / ${ct}`);
  assert.ok(Math.abs(t - ct) <= .25, `${t} vs ${ct}`);
});

await test('range: stations are walkable and all 30 drill heads are visible from their viewpoint', () => {
  for (const s of Object.values(R.STATIONS)) {
    const y = M.floorY(s.x, s.z);
    assert.ok(y !== null && !M.blocked(s.x, s.z, y, .35, 1.83, .34), s.id);
  }
  assert.equal(R.HEADS.length, 30);
  for (const h of R.HEADS) {
    const [x, z] = h.from, y = M.floorY(h.x, h.z);
    assert.ok(y !== null && M.visible([x, M.floorY(x, z) + 1.63, z], [h.x, y + 1.66, h.z]), `hidden head ${h.x},${h.z}`);
  }
});

// ------------------------------------------------------------ audio
await test('sound is pure Web Audio: 17 valid clips, fetched in the background, never new Audio()', async () => {
  const names = ['ak47', 'm4s', 'awp', 'deagle', 'usp', 'glock', 'reload', 'bolt', 'knife', 'headshot-dink', 'he-boom',
    'smoke-hiss', 'step-stone-1', 'step-stone-2', 'step-sand-1', 'step-wood-1', 'body-hit'];
  const code = read(DIR + 'audio.js');
  const c = vm.createContext({ console });
  vm.runInContext(code, c);
  assert.deepEqual(Object.values(c.ArenaAudio.FILES).sort(), [...names].sort());
  for (const name of names) {
    const data = fs.readFileSync(new URL(`${DIR}sfx/${name}.m4a`, root));
    assert.equal(data.toString('ascii', 4, 8), 'ftyp', name);
    assert.ok(data.length > 4000 && data.length < 60000, name);
  }
  for (const f of SCRIPTS.filter(s => !s.includes('vendor'))) assert.doesNotMatch(read(DIR + f), /new Audio\(|createElement\(['"]audio/, f);
  assert.ok(code.includes("globalThis.fetch('./sfx/' + fileOf(name))"));
  for (const name of ['ak-shot', 'm4-shot', 'awp-shot', 'deagle-shot', 'usp-shot', 'mag-out', 'mag-in', 'bolt-rack',
    'headshot-dink', 'hit-tick', 'kill-thump', 'knife-swing', 'knife-hit', 'he-boom', 'smoke-hiss', 'c4-beep', 'flash-bang']) {
    assert.ok(c.ArenaAudio.RECIPES[name], 'recipe ' + name);
  }
  const boot = await page();
  assert.equal(boot.fetched.length, 0, 'nothing is fetched before a gesture');
});

// A Web Audio stand-in that starts suspended and counts what actually gets played.
function fakeAudio() {
  const log = { starts: 0, resumes: 0, context: null };
  const param = () => new Proxy({ value: 0 }, { get: (t, k) => k in t ? t[k] : () => {} });
  const audioNode = () => new Proxy({ start: () => { log.starts++; } }, {
    get: (t, k) => k in t ? t[k] : (t[k] = ['gain', 'frequency', 'Q', 'threshold', 'ratio', 'attack', 'release', 'playbackRate',
      'positionX', 'positionY', 'positionZ'].includes(k) ? param() : () => {}),
  });
  log.AudioContext = class {
    constructor() {
      Object.assign(this, { state: 'suspended', currentTime: 0, sampleRate: 100, destination: audioNode(), listeners: [] });
      for (const k of ['Gain', 'DynamicsCompressor', 'BiquadFilter', 'Convolver', 'Oscillator', 'BufferSource', 'Panner']) this['create' + k] = audioNode;
      log.context = this;
    }
    createBuffer(channels, length) { const data = new Float32Array(length); return { length, getChannelData: () => data }; }
    addEventListener(type, fn) { if (type === 'statechange') this.listeners.push(fn); }
    resume() { log.resumes++; return Promise.resolve(); }
    become(state) { this.state = state; this.listeners.forEach(fn => fn()); }
  };
  return log;
}

await test('audio: a waking context plays a fresh shot, drops a stale one, queues nothing unknown', () => {
  const log = fakeAudio();
  let ms = 0;
  const c = vm.createContext({ console, AudioContext: log.AudioContext, performance: { now: () => ms }, location: { protocol: 'file:' } });
  vm.runInContext(read(DIR + 'audio.js'), c);
  const A = c.ArenaAudio;
  A.unlock();
  const woken = (name, wait) => {
    log.context.state = 'suspended';
    const resumes = log.resumes;
    assert.equal(A.play(name), false);
    assert.ok(log.resumes > resumes, 'play() asks the context to resume');
    ms += wait;
    log.starts = 0;
    log.context.become('running');
    return log.starts;
  };
  const one = woken('ak-shot', 0);
  assert.ok(one > 0);
  assert.equal(woken('ak-shot', 149), one);
  assert.equal(woken('ak-shot', 200), 0, 'stale');
  log.context.state = 'suspended';
  log.starts = 0;
  assert.equal(A.play('desert-wind'), false, 'unknown names return false and queue nothing');
  log.context.become('running');
  assert.equal(log.starts, 0);
  log.context.state = 'suspended';
  for (let i = 0; i < 20; i++) A.play('ak-shot');
  log.starts = 0;
  log.context.become('running');
  assert.equal(log.starts, one * 8, 'the queue holds eight');
  log.starts = 0;
  log.context.become('running');
  assert.equal(log.starts, 0, 'played once');
});

await test('audio: native button down and pointer lock wake the sound; M and the button mute in the lobby', async () => {
  const log = fakeAudio(), g = await page({ AudioContext: log.AudioContext, lobby: true });
  await g.tick(3);
  g.fromRoom({ type: 'init', muted: false });
  g.fromRoom({ type: 'pointer_state', locked: false, mode: 'native' });
  assert.match(g.hud('lobby'), /🔊 \(M\)/);
  g.tap('KeyM');
  assert.match(g.hud('lobby'), /🔇 \(M\)/);
  g.tap('KeyM');
  assert.match(g.hud('lobby'), /🔊 \(M\)/);
  let before = log.resumes;
  g.fromRoom({ type: 'pointer_button', b: 0, down: true });
  assert.equal(log.resumes, before + 1, 'button down');
  g.fromRoom({ type: 'pointer_button', b: 0, down: false });
  assert.equal(log.resumes, before + 1);
  g.fromRoom({ type: 'pointer_state', locked: true, mode: 'native' });
  assert.equal(log.resumes, before + 2, 'pointer lock');
});

await test('audio: no reverb; a decoded shot is exactly one source and no oscillator; surfaces pick their step', async () => {
  const code = read(DIR + 'audio.js');
  assert.doesNotMatch(code, /createConvolver|desert-wind/);
  assert.doesNotMatch(read(DIR + 'main.js'), /echo/);
  const log = fakeAudio(), made = { oscillators: 0 };
  const c = vm.createContext({ console, location: { protocol: 'http:' }, setTimeout: fn => { fn(); return 0; },
    fetch: () => Promise.resolve({ ok: true, arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) }),
    AudioContext: class extends log.AudioContext {
      constructor() {
        super();
        const make = this.createOscillator;
        this.createOscillator = () => { made.oscillators++; return make(); };
        this.decodeAudioData = (data, ok) => ok({});
        this.state = 'running';
      }
    } });
  vm.runInContext(code, c);
  const A = c.ArenaAudio;
  A.unlock();
  for (let i = 0; i < 200; i++) await 0;
  for (const name of Object.keys(A.FILES)) {
    log.starts = 0; made.oscillators = 0;
    assert.equal(A.play(name), true);
    assert.equal(log.starts, 1, name);
    assert.equal(made.oscillators, 0, name);
  }
  assert.deepEqual([0, 1, 2].map(f => A.stepName('stone', f)), ['step-stone-1', 'step-stone-2', 'step-stone-1']);
  assert.equal(A.stepName('sand', 1), 'step-sand-1');
  assert.equal(A.stepName('wood', 0), 'step-wood-1');
  assert.equal(A.stepName(undefined, 0), 'step-stone-1');
});

await test('native lock: only a click in play asks; a stray lock in the lobby is handed back; Esc resumes a pause', async () => {
  const g = await page({ lobby: true });
  const wants = () => g.posted.filter(m => m.type === 'pointer' && m.want === true).length;
  const click = () => {
    const before = wants();
    g.emit('canvas', 'mousedown', { button: 0 });
    g.emit('win', 'mouseup', { button: 0 });
    return wants() - before;
  };
  const state = locked => g.fromRoom({ type: 'pointer_state', locked, mode: 'native' });
  await g.tick(3);
  g.fromRoom({ type: 'init' });
  state(false);
  assert.equal(click(), 0, 'lobby');
  g.fromRoom({ type: 'pointer_state', locked: true, mode: 'native' });
  assert.equal(g.posted.at(-1).want, false, 'stray lock released');
  assert.equal(g.ids.hud.className, 'inlobby');
  state(false);
  g.tap('Digit2'); g.tap('Enter');
  assert.equal(click(), 0, 'briefing');
  for (let i = 0; i < 200 && g.ids.hud.className === 'inlobby'; i++) await g.tick(1);
  assert.equal(click(), 0, 'pause card');
  g.c.ArenaDebug.play('defuse');
  assert.equal(click(), 1, 'play');
  g.tap('KeyB');
  assert.equal(click(), 0, 'shop');
  g.tap('KeyB');
  state(true);
  state(false);
  assert.equal(click(), 0, 'paused');
  await g.tick(30);
  let before = wants();
  g.tap('Escape');
  assert.equal(wants(), before + 1, 'Esc asks for the mouse back');
  assert.ok(!g.posted.some(m => m.type === 'exit'));
  state(true);
  state(false);
  g.tap('Escape');
  assert.ok(!g.posted.some(m => m.type === 'exit'), 'the Esc that freed the mouse does nothing more');
  g.c.ArenaDebug.showLobby();
  const find = (n, text) => n.textContent === text ? n : n.children.map(x => find(x, text)).find(Boolean);
  find(g.ids.hud, '⚙ 设置').onclick();
  assert.match(g.hud('overlay card'), /设置.*完成/s);
  assert.equal(click(), 0, 'settings');
  await g.tick(30);
  g.tap('Escape');
  assert.equal(click(), 0, 'lobby again');
  assert.ok(!g.posted.some(m => m.type === 'exit'), 'Esc only closed the settings');
});

await test('pause and settings panel: four tabs, state line, and the crosshair preview shares the HUD geometry', async () => {
  const g = await page();
  await g.range();
  g.tap('Escape');
  await g.tick(3);
  for (const word of [/暂停/, /操作与灵敏度/, /音频控制/, /准星工坊/, /键位总览/, /继续 \(Esc\)/, /返回大厅/, /返回小镇/]) assert.match(g.hud('overlay card'), word);
  const { crossShapes, gapFor } = g.c.ArenaHud;
  assert.equal(gapFor({ gap: 3 }, 0, 74, 900), 3);
  assert.deepEqual(plain(crossShapes({ size: 6, thick: 2 }, 3)[1]), { w: 6, h: 2, x: 6, y: 0 });
});

// ------------------------------------------------------------ stuck and clipping
const R0 = T.MOVE.radius, TUCK = T.MOVE.height - T.MOVE.crouchHeight;
// Is the hull inside something, judged the way step() judges a move?
function embedded(p) {
  const tall = T.MOVE.height - TUCK * p.crouch;
  return M.blocked(p.x, p.z, p.y + (p.onGround ? 0 : TUCK * p.crouch), R0, tall, p.onGround ? T.MOVE.stepUp : .02);
}
const inParapet = p => p.x > M.PARAPET[0] && p.x < M.PARAPET[1] && p.z > M.PARAPET[2] && p.z < M.PARAPET[3];
// Run forward, jump after `at` ticks, hold crouch over [down, up). Returns the player a second after it all.
function leap(x, z, yaw, at, down, up) {
  const w = S.createWorld(1), p = S.createPlayer(x, z, yaw, 'knife');
  let bad = 0;
  for (let i = 0; i < 220; i++) {
    S.step(w, p, { f: i < 140, jump: i >= at && i < at + 3, crouch: i >= down && i < up }, i * T.MOVE.TICK);
    if (embedded(p)) bad++;
  }
  return { p, bad };
}

await test('parapet: no run-up and jump off the catwalk ends inside it, and bullets still clear it', () => {
  let runs = 0, traps = 0;
  for (let z = -9.5; z <= 4.5; z += .5) for (const x of [9.5, 10.2, 11]) for (const turn of [-.5, 0, .5]) {
    for (let at = 0; at <= 48; at += 6) for (const crouch of [false, true]) {
      const { p, bad } = leap(x, z, Math.PI / 2 + turn, at, crouch ? at + 4 : 999, at + 60);
      runs++;
      if (bad || inParapet(p)) traps++;
    }
  }
  assert.equal(traps, 0, `${traps} of ${runs}`);
  assert.ok(runs > 4000, String(runs));
  assert.equal(M.visible([11, 2.6, -2], [0, 2.6, -2]), true, 'sight over the parapet at 2.6 m');
  assert.equal(M.raycast(11, 2.6, -2, -1, 0, 0, 11), null, 'and bullets');
  assert.equal(M.visible([11, 2.4, -2], [0, 2.4, -2]), false, 'still 2.5 m of cover');
  console.log(`    parapet sweep: ${traps} trapped of ${runs}`);
});

await test('crates: no crouch-jump release leaves the hull embedded, and unstick frees one that is', () => {
  let runs = 0, stuck = 0, climbed = 0;
  for (const s of M.solids.filter(s => s.kind === 'crate')) {
    const cx = (s.x0 + s.x1) / 2, cz = (s.z0 + s.z1) / 2;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const gap = (dx ? (s.x1 - s.x0) : (s.z1 - s.z0)) / 2 + 1.4, x = cx + dx * gap, z = cz + dz * gap;
      if (M.floorY(x, z) === null || M.blocked(x, z, M.floorY(x, z), R0, T.MOVE.height, T.MOVE.stepUp)) continue;
      for (let at = 0; at <= 24; at += 4) for (let hold = 4; hold <= 60; hold += 4) {
        const { p, bad } = leap(x, z, Math.atan2(dx, dz), at, at + 2, at + 2 + hold);
        runs++;
        if (bad) stuck++;
        if (p.y > s.y0 + 1) climbed++;
      }
    }
  }
  assert.equal(stuck, 0, `${stuck} of ${runs}`);
  assert.ok(runs > 2000 && climbed > 0, `${runs} runs, ${climbed} on top`);
  console.log(`    crate sweep: ${stuck} embedded of ${runs}`);
  // Forced in: 20 cm into the west face of the mid crate.
  const w = S.createWorld(1), p = S.createPlayer(1.2 - R0 + .2, -1.8, 0, 'knife');
  assert.ok(embedded(p));
  for (let i = 0; i < 7; i++) S.step(w, p, {}, i);
  assert.ok(embedded(p), 'left alone for 7 ticks');
  S.step(w, p, {}, 8);
  assert.ok(!embedded(p));
  const moved = Math.hypot(p.x - (1.2 - R0 + .2), p.z + 1.8);
  assert.ok(moved <= .25 + 1e-9 && p.y === 0, `moved ${moved} to ${p.x} ${p.y} ${p.z}`);
});

await test('random play: 0 stuck or embedded frames', () => {
  const starts = [M.SPAWNS.T, M.SPAWNS.CT, [11, 0], [11, -8], [0, 0], [32, 10], [24, -9], [-24, -6], [-31.5, 20], [-10, -5]];
  let frames = 0, bad = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const w = S.createWorld(seed), [x, z] = starts[seed % starts.length], p = S.createPlayer(x, z, 0, 'knife');
    assert.ok(!embedded(p), `start ${x},${z} is free`);
    let input = {};
    for (let i = 0; i < 64 * 60; i++) {
      if (i % 16 === 0) {
        p.yaw += (w.rng() - .5) * 2.4;
        input = { f: w.rng() < .85, b: w.rng() < .08, l: w.rng() < .25, r: w.rng() < .25, jump: w.rng() < .35, crouch: w.rng() < .3 };
      } else if (i % 16 === 8) input = { ...input, jump: w.rng() < .25, crouch: w.rng() < .4 };
      S.step(w, p, input, i * T.MOVE.TICK);
      w.events.length = 0;
      frames++;
      if (embedded(p) || inParapet(p)) bad++;
    }
  }
  assert.equal(bad, 0, `${bad} of ${frames}`);
  console.log(`    random play: ${bad} bad of ${frames} frames (${frames / 64 / 60} min)`);
});

// ------------------------------------------------------------ the page
await test('boots, plays every weapon and station within 80 draws and 180k triangles', async () => {
  assert.equal(SCRIPTS.length, 20);
  assert.doesNotMatch(html, /backdrop-filter|blur\(/);
  for (const f of SCRIPTS.filter(s => !s.includes('vendor'))) {
    assert.doesNotMatch(read(DIR + f), /PMREMGenerator|shadowMap\.enabled\s*=\s*true|castShadow|backdropFilter/, f);
  }
  const g = await page();
  assert.deepEqual(g.posted, [{ v: 1, type: 'ready', game: 'starlight-arena' }]);
  g.fromRoom({ type: 'init', muted: false });
  assert.deepEqual(g.posted.at(-1), { v: 1, type: 'pointer', game: 'starlight-arena', want: false });
  await g.range();
  let calls = 0, triangles = 0;
  const run = async frames => {
    for (let i = 0; i < frames; i += 10) {
      await g.tick(10);
      const s = g.c.ArenaDebug.stats();
      calls = Math.max(calls, s.calls); triangles = Math.max(triangles, s.triangles);
    }
  };
  const click = async (b, frames) => {
    g.emit('canvas', 'mousedown', { button: b });
    await run(frames);
    g.emit('win', 'mouseup', { button: b });
  };
  for (const key of ['Digit1', 'Digit1', 'Digit4', 'Digit2', 'Digit2', 'Digit2', 'Digit3']) {
    g.tap(key); await run(90);
    await click(0, 30);
    g.tap('KeyR'); await run(230);
    g.tap('KeyF'); await run(30);
    await click(2, 30);
  }
  for (const key of ['Digit6', 'Digit7', 'Digit8', 'Digit5']) {
    g.tap(key); await run(10); g.tap('Digit1'); await run(90);
    await click(0, 90);
  }
  assert.ok(calls > 15 && calls <= 80, `draw calls ${calls}`);
  assert.ok(triangles <= 180000, `triangles ${triangles}`);
  console.log(`    peak ${calls} draw calls, ${triangles} triangles (both passes), pixel ratio ${g.c.ArenaDebug.stats().pixelRatio}`);
  assert.ok(g.c.ArenaDebug.stats().pixelRatio <= 1.5);
});

await test('range HUD: spray group, counter-strafe readout in ms, and the drill posts its score', async () => {
  const g = await page();
  await g.range();
  await g.tick(5);
  g.tap('Digit7'); await g.tick(80);
  g.emit('canvas', 'mousedown', { button: 0 }); await g.tick(200); g.emit('win', 'mouseup', { button: 0 });
  await g.tick(2);
  assert.match(g.hud('panel range'), /散布 [\d.]+° \| 30 发/);
  g.tap('Digit6'); await g.tick(80);
  g.emit('win', 'keydown', { code: 'KeyD' }); await g.tick(60); g.emit('win', 'keyup', { code: 'KeyD' });
  g.emit('win', 'keydown', { code: 'KeyA' }); await g.tick(5);
  g.emit('canvas', 'mousedown', { button: 0 }); await g.tick(1); g.emit('win', 'mouseup', { button: 0 });
  g.emit('win', 'keyup', { code: 'KeyA' }); await g.tick(3);
  assert.match(g.hud('panel range'), /\d+ ms \| ✔ 弹道精准 · 反向急停/);
  g.tap('Digit8'); await g.tick(5600);
  assert.deepEqual(g.posted.filter(m => m.type === 'score'), [{ v: 1, type: 'score', game: 'starlight-arena', value: 0 }]);
});

await test('viewmodels: 14-22 bevelled parts per weapon plus two gloved hands', () => {
  const c = vm.createContext({ console });
  for (const f of ['tune.js', 'art.js', 'viewmodel.js']) vm.runInContext(read(DIR + f), c);
  const models = c.ArenaViewmodel.MODELS;
  assert.deepEqual(Object.keys(models), [...c.ArenaTune.ORDER]);
  for (const [id, m] of Object.entries(models)) assert.ok(m.parts.length >= 14 && m.parts.length <= 22, `${id} ${m.parts.length}`);
});

// ------------------------------------------------------------ native pointer lock
await test('an init that arrives before the world is built still selects the native bridge', async () => {
  const g = await page({ early: { type: 'init', muted: true } });
  assert.deepEqual(g.posted.map(m => m.type).sort(), ['pointer', 'ready']);
  assert.ok(g.posted.some(m => m.type === 'pointer' && m.want === false));
});
await test('game side: native mode locks through the room and takes move, buttons and wheel', async () => {
  const g = await page();
  g.fromRoom({ type: 'init' });
  g.fromRoom({ type: 'pointer_state', locked: false, mode: 'native' });
  await g.range();
  assert.deepEqual(g.posted.at(-1), { v: 1, type: 'pointer', game: 'starlight-arena', want: true });
  g.fromRoom({ type: 'pointer_state', locked: true, mode: 'native' });
  await g.tick(90);
  const ammo = () => g.hud('panel ammo');
  g.fromRoom({ type: 'pointer_move', dx: 40, dy: 5 });
  g.fromRoom({ type: 'pointer_button', b: 0, down: true });
  await g.tick(30);
  g.fromRoom({ type: 'pointer_button', b: 0, down: false });
  await g.tick(3);
  assert.doesNotMatch(ammo(), /\| 30 \|/, 'held fire spent ammunition');
  g.fromRoom({ type: 'pointer_wheel', d: 1 });
  await g.tick(3);
  assert.match(ammo(), /USP-S/);
  g.fromRoom({ type: 'pointer_state', locked: false, mode: 'native' });
  await g.tick(3);
  assert.match(g.hud('overlay card'), /暂停/);
});

await test('house side: home.js lends the native lock and room.js relays it to the open game only', () => {
  const home = read('arcade/home.js');
  const start = home.indexOf('  // A cabinet game borrows the native lock');
  const end = home.indexOf('  window.houseIsPointerLocked=');
  const sent = [], events = [];
  const c = vm.createContext({ sent, events });
  vm.runInContext(`let lockId = 0, mode = '', unlocked = 0, looked = 0;
    const window = { houseDesktop: { postMessage: m => sent.push(m) } };
    const nativeLock = () => true, unlock = () => { unlocked++; }, lockedStateOff = () => {}, look = () => { looked++; },
      centerClick = () => {};
    ${home.slice(start, end)}
    this.api = window;`, c);
  const api = c.api;
  assert.equal(api.houseGamePointer.acquire(e => events.push(e)), true);
  assert.deepEqual(plain(sent), [{ action: 'lockPointer', id: 1, game: true }]);
  api.housePointerMove(3, 4);
  api.housePointerButton(2, true);
  api.housePointerWheel(-1);
  api.housePointerUnlocked(99);                 // a stale lock's notice changes nothing
  api.housePointerUnlocked(1);
  api.housePointerMove(1, 1);
  assert.deepEqual(plain(events), [{ type: 'state', locked: true }, { type: 'move', dx: 3, dy: 4 },
    { type: 'button', b: 2, down: true }, { type: 'wheel', d: -1 }, { type: 'state', locked: false }]);
  api.houseGamePointer.acquire(() => {});
  api.houseGamePointer.release();
  assert.deepEqual(plain(sent.at(-1)), { action: 'unlockPointer' });

  const room = read('arcade/room.js');
  assert.match(room, /if \(!playing \|\| e\.source !== frameEl\.contentWindow\) return;/);
  assert.match(room, /data\.type === 'pointer'\) gamePointer\(!!data\.want\);/);
  assert.match(room, /function close\(\) \{\s*if \(typeof window !== 'undefined'\) window\.houseGamePointer\?\.release\?\.\(\);/);
  assert.match(room, /'starlight-arena' \? '正在进入砂城…'/);
  const relay = room.slice(room.indexOf('function gamePointer(want)'), room.indexOf("document.getElementById('back').addEventListener"));
  const out = [];
  let callback;
  const r = vm.createContext({ out, window: { houseGamePointer: { native: () => true, release() {}, acquire: fn => { callback = fn; } } } });
  vm.runInContext(`let playing = true, playingId = 'starlight-arena'; const toGame = m => out.push(m);
    ${relay} gamePointer(true); this.stop = () => { playing = false; };`, r);
  callback({ type: 'state', locked: true });
  callback({ type: 'button', b: 0, down: true });
  r.stop();
  callback({ type: 'move', dx: 1, dy: 1 });
  assert.deepEqual(plain(out), [{ v: 1, type: 'pointer_state', locked: true, mode: 'native' },
    { v: 1, b: 0, down: true, type: 'pointer_button' }]);
});

await test('HouseDesktop.swift: game lock takes every button and the wheel, flushes first, releases on unlock', () => {
  const swift = read('desktop/mac/HouseDesktop.swift');
  assert.match(swift, /func lockPointer\(id: Int, game: Bool\)/);
  assert.match(swift, /game: Self\.boolean\(data\["game"\]\) \?\? false/);
  for (const type of ['.rightMouseDown', '.rightMouseUp', '.otherMouseDown', '.otherMouseUp', '.scrollWheel']) assert.ok(swift.includes(type), type);
  const forward = swift.slice(swift.indexOf('func forwardGameInput'), swift.indexOf('func forwardGameScroll'));
  assert.ok(forward.indexOf('flushPointerDeltas()') >= 0 && forward.indexOf('flushPointerDeltas()') < forward.indexOf('housePointerButton'));
  assert.ok(swift.includes('window.housePointerWheel?.('));
  const unlock = swift.slice(swift.indexOf('func unlockPointer'), swift.indexOf('func windowDidResignKey'));
  assert.ok(unlock.indexOf('releaseGameButtons()') >= 0 && unlock.indexOf('releaseGameButtons()') < unlock.indexOf('housePointerUnlocked'));
});


// ------------------------------------------------------------ S2: utility, matches, bots
for (const f of ['tune.js', 'map.js', 'sim.js', 'match.js', 'bots.js']) vm.runInThisContext(read(DIR + f), { filename: f });
const { ArenaSim: Sim2, ArenaMatch, ArenaBots, ArenaTune: Tune2 } = globalThis;

function duel() {
  const m = ArenaMatch.create({ seed: 5, side: 'CT', human: false });
  ArenaBots.create(m, { seed: 9 });
  m.start();
  while (m.phase === 'freeze') m.tick();
  // Everyone but one operator a side is out of the way.
  for (const a of m.actors) if (a.id !== 0 && a.id !== 5) a.alive = false;
  const [a, b] = [m.actors[0], m.actors[5]];
  const put = (q, x, z, yaw) => Object.assign(q, { x, z, px: x, pz: z, y: globalThis.ArenaMap.floorY(x, z), py: globalThis.ArenaMap.floorY(x, z),
    yaw, pitch: 0, vx: 0, vz: 0, lastHurtFrom: null });
  put(a, 0, 11, 0); put(b, 0, -10, Math.PI);
  return { m, a, b, put };
}
const smokeWall = m => m.world.smokes.push(Sim2.makeSmoke(m.world, 0, 0, 1, m.t - 1));

await test('flash: line of sight, distance and facing decide the seconds; bots are blind exactly that long', () => {
  const { m, a } = duel();
  const at = yaw => { a.yaw = yaw; return Sim2.flashTime(a, 0, 1.6, 1); };
  const front = at(0), side = at(75 * T.RAD), back = at(Math.PI);
  const e = Sim2.eyeAt(a), d = Math.hypot(0 - e[0], 1.7 - e[1], 1 - e[2]);
  assert.ok(Math.abs(front - 4.8 * (1 - d / 28)) < 1e-9, `${front}`);
  assert.ok(Math.abs(side / front - .55) < 1e-6 && Math.abs(back / front - .18) < 1e-6);
  assert.equal(Sim2.flashTime(a, -20, 1.6, 11), 0, 'a wall stops it');
  a.yaw = 0;
  m.world.nades.push({ kind: 'flash', x: 0, y: .1, z: 4, vx: 0, vy: 0, vz: 0, born: m.t - 2, by: m.actors[5], bounced: 0 });
  m.tick();
  const blind = m.out.find(v => v.type === 'blind' && v.target === a);
  assert.ok(blind && blind.seconds > 2);
  assert.ok(Math.abs(a.blindUntil - m.t - blind.seconds) < 1e-9);
  while (m.t < a.blindUntil - .2) { m.tick(); assert.equal(a.bot.visible, false); assert.equal(a.held, false); }
});

await test('smoke: one cloud hides a target from bots and radar; HE opens a 1.6 m hole for 2.5 s', () => {
  const { m, a, b } = duel(), w = m.world;
  assert.ok(m.sees(a, b), 'clear lane before the smoke');
  smokeWall(m);
  const [from, to] = [Sim2.eyeAt(a), Sim2.eyeAt(b)];
  const full = Sim2.smokeDepth(w, from, to, m.t);
  assert.ok(full > Tune2.NADE.block, `${full}`);
  assert.equal(m.sees(a, b), false);
  b.spottedAt = [-9, -9];
  for (let i = 0; i < 32; i++) { m.tick(); assert.equal(a.bot.visible, false); }
  assert.equal(m.spotted(b, a.team), false);
  const s = w.smokes[0];
  assert.equal(s.spheres.length, 14);
  for (const q of s.spheres) {
    assert.ok(q.r >= 1.5 && q.r <= 2.2 && Math.hypot(q.x - s.x, q.z - s.z) <= 3.6 + 1e-9);
    assert.ok(globalThis.ArenaMap.floorY(q.x, q.z) !== null, 'flood fill keeps sphere centres out of walls');
  }
  w.nades.push({ kind: 'he', x: 0, y: .3, z: 1, vx: 0, vy: 0, vz: 0, born: m.t - 2, by: a, bounced: 0 });
  Sim2.stepNades(w, m.t);
  const hole = s.holes[0];
  assert.equal(hole.r, 1.6);
  assert.ok(Math.abs(hole.until - m.t - 2.5) < 1e-9);
  const through = Sim2.smokeDepth(w, [-1.5, hole.y, 1], [1.5, hole.y, 1], m.t);
  assert.ok(through < .05, `through the hole ${through}`);
  assert.ok(Sim2.smokeDepth(w, [-1.5, hole.y, 1], [1.5, hole.y, 1], m.t + 2.6) > 2.5, 'the hole closes');
  assert.equal(Sim2.smokeScale(s, s.born + 18.2), 0);
});

await test('HE damage curve and armour', () => {
  assert.deepEqual([0, 2, 3.5, 5].map(d => Math.round(Sim2.heRaw(d))), [98, 66, 29, 8]);
  assert.equal(Sim2.heRaw(6.8), 0);
  const q = { x: 0, y: 0, z: 0, armor: 0, crouch: 0 };
  assert.equal(Sim2.heDamage(q, 0, .2, 0), 98);
  assert.equal(Sim2.heDamage({ ...q, armor: 100 }, 0, .2, 0), Math.round(98 * .575));
});

await test('economy, buying, drops and the bomb clock', () => {
  const R = ArenaMatch.RULES;
  const m = ArenaMatch.create({ seed: 2, side: 'T' });
  ArenaBots.create(m, { seed: 3 });
  const you = m.actors[0];
  m.start();
  assert.deepEqual([you.money, you.pistol, m.phase, R.freeze, R.round, R.fuse], [800, 'glock', 'freeze', 8, 105, 40]);
  assert.equal(m.refusal(you, 'ak'), '金钱不足');
  you.money = 5000;
  assert.ok(m.buy(you, 'ak') && m.buy(you, 'helmet') && m.buy(you, 'flash') && m.buy(you, 'flash'));
  assert.equal(you.money, 5000 - 2700 - 1000 - 400);
  assert.equal(m.refusal(you, 'flash'), '携带已满');
  assert.equal(m.refusal(you, 'kit'), '仅防守方');
  m.drop(you);
  assert.equal(m.drops.length, 1);
  assert.equal(you.primary, null);
  m.drops[0].t -= 2;
  assert.ok(m.swapNearest(you) || you.primary === 'ak');
  assert.ok(Math.abs(m.beepEvery(40) - 1) < 1e-9 && m.beepEvery(1) === .12);
  // A full loss streak pays 1400, 1900, 2400, 2900, 3400 and never more.
  const paid = [];
  for (let i = 0; i < 6; i++) {
    const loser = m.actors.find(a => a.team === 1);
    loser.money = 0;
    m.phase = 'live'; m.endRound(m.sides[0], 'elimination');
    paid.push(loser.money);
    m.score = [0, 0];
  }
  assert.deepEqual(paid, [1400, 1900, 2400, 2900, 3400, 3400]);
  you.money = 15000; m.pay(you, 9999);
  assert.equal(you.money, R.cap);
  assert.deepEqual([R.swapAfter, R.winRounds, R.defuse, R.kitDefuse, R.plant], [6, 7, 10, 5, 3.2]);
});

function playMatch(seed, tiers) {
  const m = ArenaMatch.create({ seed, side: 'CT', human: false, tiers });
  const brain = ArenaBots.create(m, { seed: seed * 7 + 1 });
  const out = { T: 0, CT: 0, stuck: [], unseen: 0, shots: 0, smokes: 0, money: [800, 800], swapped: false };
  const hear = brain.hear;
  brain.hear = e => {
    if (e.type === 'shot') {
      out.shots++;
      // Checked here, at the instant of firing, independently of the bot's own bookkeeping.
      const by = e.by, q = by.bot.target, eye = Sim2.eyeAt(by);
      const clear = q && [Sim2.headCentre(q), q.y + 1.1 - q.crouch * .3, q.y + .25].some(y =>
        globalThis.ArenaMap.visible(eye, [q.x, y, q.z]) && Sim2.smokeDepth(m.world, eye, [q.x, y, q.z], m.t) <= 1.1);
      if (!clear) out.unseen++;
    }
    if (e.type === 'boom' && e.kind === 'smoke') out.smokes++;
    if (e.type === 'round_end') out[e.side]++;
    if (e.type === 'swap') out.swapped = true;
    hear(e);
  };
  m.start();
  const track = m.actors.map(a => ({ x: a.x, z: a.z, t: m.t }));
  for (let i = 0; i < 64 * 60 * 40 && m.phase !== 'over'; i++) {
    m.tick();
    m.out.length = 0;
    if (i % 16) continue;
    for (const a of m.actors) {
      out.money = [Math.min(out.money[0], a.money), Math.max(out.money[1], a.money)];
      const k = track[a.id];
      const exempt = !a.alive || (m.phase !== 'live' && m.phase !== 'planted') || a.plant > 0 || a.defuse > 0
        || ['hold', 'plant', 'defuse', 'save'].includes(a.bot.state);
      if (exempt || Math.hypot(a.x - k.x, a.z - k.z) > .5) Object.assign(k, { x: a.x, z: a.z, t: m.t });
      else if (m.t - k.t > 6) {
        out.stuck.push(`seed ${seed} round ${m.round} ${a.side} ${a.bot.state} ${a.x.toFixed(1)},${a.z.toFixed(1)}`);
        k.t = m.t;
      }
    }
  }
  return Object.assign(out, { over: m.phase === 'over', winner: m.winner, plants: m.plants });
}

await test('nav graph: one connected piece, every node standable', () => {
  const link = ArenaBots.graph(), seen = new Set([0]), queue = [0];
  while (queue.length) for (const [j] of link[queue.pop()]) if (!seen.has(j)) { seen.add(j); queue.push(j); }
  assert.ok(ArenaBots.NODES.length >= 70);
  assert.equal(seen.size, ArenaBots.NODES.length);
});

await test('50 seeded bot matches: nobody stuck, fair sides, 精英 beats 新兵, both sites, no blind fire, money in range', () => {
  const total = { T: 0, CT: 0, A: 0, B: 0, stuck: [], unseen: 0, shots: 0, smokes: 0, low: 800, high: 800, elite: 0 };
  const add = r => {
    assert.ok(r.over, 'match finished');
    assert.ok(r.swapped, 'sides swapped');
    total.stuck.push(...r.stuck); total.unseen += r.unseen; total.shots += r.shots; total.smokes += r.smokes;
    total.low = Math.min(total.low, r.money[0]); total.high = Math.max(total.high, r.money[1]);
  };
  // 40 matches between equal tiers: 26 老练, 7 新兵, 7 精英.
  for (let seed = 1; seed <= 40; seed++) {
    const tier = seed <= 26 ? 'veteran' : seed <= 33 ? 'rookie' : 'elite';
    const r = playMatch(seed, [tier, tier]);
    add(r);
    total.T += r.T; total.CT += r.CT; total.A += r.plants.A; total.B += r.plants.B;
  }
  // 10 mismatches, the elite team starting on each side five times.
  for (let seed = 101; seed <= 110; seed++) {
    const eliteTeam = seed % 2, r = playMatch(seed, eliteTeam ? ['rookie', 'elite'] : ['elite', 'rookie']);
    add(r);
    if (r.winner === eliteTeam) total.elite++;
  }
  const rate = total.T / (total.T + total.CT);
  console.log(`    40 equal matches: ${total.T + total.CT} rounds, T wins ${(rate * 100).toFixed(1)}%, plants A ${total.A} / B ${total.B}`);
  console.log(`    精英 beat 新兵 ${total.elite}/10 · ${total.shots} shots, ${total.unseen} at unseen targets · ${total.smokes} smokes · stuck ${total.stuck.length} · money ${total.low}..${total.high}`);
  assert.deepEqual(total.stuck, []);
  assert.ok(rate >= .4 && rate <= .6, `T rate ${rate}`);
  assert.ok(total.elite >= 9, `elite won ${total.elite}/10`);
  assert.ok(total.A > 0 && total.B > 0);
  assert.ok(total.smokes > 0);
  assert.equal(total.unseen, 0);
  assert.ok(total.low >= 0 && total.high <= 16000);
});

await test('团队死斗: 8 min or 60 kills, 1.5 s respawn, spawn shield until the first shot, free buy', () => {
  const R = ArenaMatch.RULES;
  const m = ArenaMatch.create({ mode: 'tdm', seed: 4, side: 'CT' });
  ArenaBots.create(m, { seed: 4 });
  const you = m.actors[0];
  m.start();
  assert.deepEqual([R.tdmTime, R.tdmKills, R.respawn, R.shield], [480, 60, 1.5, 2]);
  assert.ok(m.actors.every(a => a.alive && a.shieldUntil > m.t && a.armor === 100));
  assert.equal(m.world.targetsFor(you).length, 0, 'shielded operators cannot be shot');
  you.money = 0;
  assert.ok(m.buy(you, 'awp') || you.primary === 'awp');
  assert.equal(you.money, 0);
  you.drawUntil = 0; you.shieldUntil = m.t + 2;
  m.trigger(you, true);
  assert.equal(you.shieldUntil, 0, 'firing drops the shield');
  m.trigger(you, false);
  you.shieldUntil = 0;
  const foe = m.actors[5];
  foe.shieldUntil = 0;
  m.act(foe, () => foe);
  m.world.nades.push({ kind: 'he', x: you.x, y: you.y + .3, z: you.z, vx: 0, vy: 0, vz: 0, born: m.t - 2, by: foe, bounced: 0 });
  you.hp = 5; you.armor = 0;
  m.tick();
  assert.equal(you.alive, false);
  assert.equal(m.score[1] >= 1, true);
  const died = m.t;
  while (!you.alive) m.tick();
  assert.ok(Math.abs(m.t - died - 1.5) < .04, `${m.t - died}`);
  assert.ok(you.shieldUntil > m.t + 1.9);
  for (let i = 0; i < 64 * 500 && m.phase !== 'over'; i++) { m.tick(); m.out.length = 0; }
  assert.equal(m.phase, 'over');
  assert.ok(Math.max(...m.score) >= 60 || m.t >= m.tdmEnd);
  assert.ok(m.townScore(you) <= 3000);
});

await test('ten operators and two smokes stay within 80 draws and 180k triangles', async () => {
  const g = await page();
  const D = g.c.ArenaDebug;
  D.play('defuse');
  D.advance(9);
  D.nade('smoke', 0, 25); D.nade('smoke', 2, 29);
  D.teleport(0, 33, 0);
  let calls = 0, triangles = 0;
  for (let i = 0; i < 60; i++) {
    await g.tick(3);
    const s = D.stats();
    calls = Math.max(calls, s.calls); triangles = Math.max(triangles, s.triangles);
  }
  assert.equal(D.match().world.smokes.length, 2);
  assert.equal(D.match().actors.filter(a => a.alive).length >= 2, true);
  console.log(`    10 operators + 2 smokes: peak ${calls} draw calls, ${triangles} triangles (both passes)`);
  assert.ok(calls >= 40 && calls <= 80, `draw calls ${calls}`);
  assert.ok(triangles <= 180000, `triangles ${triangles}`);
  D.equip('awp', true);
  await g.tick(2);
  assert.equal(D.match().actors[0].drawUntil, 0);
});

await test('match page: menu starts a match, B 2 1 buys an AK, scoreboard and result post the town score', async () => {
  const g = await page();
  await g.enter('Digit1');
  await g.tick(5);
  const m = g.c.ArenaDebug.match();
  assert.equal(m.mode, 'defuse');
  assert.equal(m.actors.length, 10);
  const you = m.actors[0];
  you.money = 3000;
  g.tap('KeyB'); g.tap('Digit2'); g.tap('Digit1');
  await g.tick(3);
  assert.equal(you.primary, 'ak');
  assert.equal(you.money, 300);
  g.tap('KeyB');
  await g.tick(3);
  g.emit('win', 'keydown', { code: 'Tab' });
  await g.tick(20);
  g.emit('win', 'keyup', { code: 'Tab' });
  m.score = [6, 0];
  m.phase = 'live';
  m.endRound(m.sides[0], 'elimination');
  await g.tick(5);
  const posted = g.posted.filter(p => p.type === 'score');
  assert.equal(posted.length, 1);
  assert.equal(posted[0].value, m.townScore(you));
  assert.ok(posted[0].value >= 500);
});

// ------------------------------------------------------------ S3: registry, lobby, pre-cache, online
for (const f of ['maps.js', 'net-match.js']) vm.runInThisContext(read(DIR + f), { filename: f });
const protocolBox = vm.createContext({ URL });
vm.runInContext(read('arcade/net-protocol.js'), protocolBox);

await test('map registry: 砂城 playable, two locked slots, unknown ids ask for an update', () => {
  const Maps = globalThis.ArenaMaps;
  assert.deepEqual(Maps.LIST.map(m => [m.id, m.locked]), [['sandtown', false], ['harbor', true], ['frost', true]]);
  assert.ok(Maps.playable('sandtown') && !Maps.playable('harbor') && !Maps.playable('nowhere'));
  assert.equal(Maps.nameOf('nowhere'), '请更新小屋');
  assert.equal(Maps.get('harbor').name, '海港集装箱 · 即将开放');
  assert.equal(Maps.get('sandtown').geometry(), globalThis.ArenaMap);
});

await test('pre-cache slicer keeps every bite within 6 ms and reports when it is ready', async () => {
  const box = vm.createContext({ ArenaMaps: {}, ArenaTune: T });
  vm.runInContext(read(DIR + 'lobby.js'), box);
  let clock = 0;
  const cost = [3, 1, 1, 1, 3, 2, 2, 3, 3, 1];
  const run = (function* () { for (let i = 0; i < cost.length; i++) { clock += cost[i]; yield [(i + 1) / cost.length, 's' + i]; } })();
  const cache = box.ArenaLobby.slicer(run, () => clock);
  while (!cache.state.done) cache.pump(6);
  assert.ok(cache.state.worst <= 6, `worst ${cache.state.worst}`);
  assert.ok(cache.state.slices >= 4);
  assert.equal(cache.state.progress, 1);
});

await test('lobby: opens first, locked maps stay locked, briefing lasts 0.6 s once cached, shop frees the mouse', async () => {
  const g = await page({ lobby: true });
  const D = g.c.ArenaDebug;
  assert.equal(g.ids.hud.className, 'inlobby');
  await g.tick(3);
  assert.equal(D.precacheState().done, true);
  assert.equal(D.precacheState().map, 'sandtown');
  assert.match(g.hud('lobby'), /正午砂城.*海港集装箱 · 即将开放.*极地核电 · 即将开放.*进入战局.*急停靶场热身/s);
  g.tap('Digit2');
  assert.match(g.hud('lobby'), /进入战局/);
  g.tap('Enter');
  let frames = 0;
  while (g.ids.hud.className === 'inlobby' && frames < 200) { await g.tick(1); frames++; }
  assert.ok(frames >= 35 && frames <= 40, `briefing ${frames} frames`);
  assert.equal(D.match().mode, 'tdm');
  assert.ok(g.document.pointerLockElement, 'the click took the mouse');
  g.tap('KeyB');
  await g.tick(2);
  assert.equal(g.document.pointerLockElement, null, 'the shop frees the mouse');
  const before = D.match().t;
  await g.tick(30);
  assert.ok(D.match().t > before + .4, 'the match runs on under the shop');
  g.tap('KeyB');
  assert.ok(g.document.pointerLockElement, 'closing takes it back');
  D.showLobby();
  assert.equal(g.ids.hud.className, 'inlobby');
  assert.equal(D.match(), null);
  D.startMatch('defuse');
  assert.equal(D.throwSmoke(), true);
  assert.equal(D.openBuy(), true, 'the buy window is still open in spawn');
});

await test('chat: the T that opens the box types nothing', async () => {
  const g = await page();
  g.fromRoom({ type: 'init', net: { online: true, isHost: true, hostId: 'h0', self: { peerId: 'h0', name: '房主' }, peers: [{ peerId: 'g1', name: '甲' }] } });
  g.c.ArenaDebug.startMatch('defuse');
  g.tap('KeyT');
  const typed = () => { let blocked = false; g.emit('el', 'beforeinput', { data: 't', preventDefault() { blocked = true; } }); return blocked; };
  assert.equal(typed(), true);
  let repeat = false;
  g.emit('el', 'keydown', { code: 'KeyT', stopPropagation() {}, preventDefault() { repeat = true; } });
  assert.equal(repeat, true);
  g.emit('el', 'keyup', { code: 'KeyT', stopPropagation() {} });
  assert.equal(typed(), false, 'after release, t is an ordinary letter');
});

// A relay in miniature: per sender in order, 80 ± 40 ms, 2 % loss, 40 table messages per 2 s.
function world(seed = 5) {
  let clock = 100, state = seed;
  const rnd = () => (state = state * 48271 % 2147483647) / 2147483647;
  const peers = new Map(), wire = [], stats = { sent: 0, limited: 0, lost: 0, largest: 0, bad: 0 };
  function add(id, name, isHost = false) {
    const p = { id, name, isHost, alive: true, inbox: [], stamps: [], last: 0, events: [], started: 0, lostHost: false, keys: {} };
    p.net = ArenaNet.create({
      now: () => clock,
      post: (payload, to) => {
        const message = { v: 1, type: 'table_msg', game: 'starlight-arena', ...(to && { to }), payload };
        const text = JSON.stringify(message);
        stats.sent++;
        stats.largest = Math.max(stats.largest, Buffer.byteLength(text));
        if (!/^[A-Za-z0-9_-]*$/.test(payload.d) || /[/:]/.test(Object.values(payload).join(''))) stats.bad++;
        if (!protocolBox.houseNetProtocol.validateClientMessage(JSON.parse(text)).ok) stats.bad++;
        const at = p.last = Math.max(p.last, clock + .04 + rnd() * .08);
        wire.push({ at, from: p, to: to || null, payload: JSON.parse(JSON.stringify(payload)) });
      },
      on: {
        start: (match, me) => { p.match = match; p.me = me; p.started++; },
        end: () => { p.match = null; },
        hostLost: () => { p.lostHost = true; },
      },
    });
    peers.set(id, p);
    return p;
  }
  const context = () => {
    const live = [...peers.values()].filter(p => p.alive);
    for (const p of live) p.net.setContext({ online: true, isHost: p.isHost, hostId: 'peer-host', self: { peerId: p.id, name: p.name },
      peers: live.filter(q => q !== p).map(q => ({ peerId: q.id, name: q.name, isHost: q.isHost })) });
  };
  function deliver() {
    wire.sort((a, b) => a.at - b.at);
    while (wire.length && wire[0].at <= clock) {
      const m = wire.shift();
      while (m.from.stamps.length && m.at - m.from.stamps[0] >= 2) m.from.stamps.shift();
      if (m.from.stamps.length >= 40) { stats.limited++; continue; }
      m.from.stamps.push(m.at);
      for (const p of peers.values()) {
        if (p === m.from || !p.alive || (m.to && p.id !== m.to)) continue;
        if (rnd() < .02) { stats.lost++; continue; }
        p.net.receive({ game: 'starlight-arena', from: m.from.id, isHost: m.from.isHost, name: m.from.name, payload: m.payload });
      }
    }
  }
  function run(seconds, drive = () => ({})) {
    for (let i = 0, n = Math.round(seconds * 64); i < n; i++) {
      clock += 1 / 64;
      deliver();
      for (const p of peers.values()) {
        if (!p.alive) continue;
        p.net.update();
        if (p.isHost && p.net.match) {
          p.net.match.tick(1 / 64);
          p.net.hostTick();
          p.events.push(...p.net.match.out.splice(0));
        } else if (!p.isHost && p.match) {
          p.net.localTick({ f: false, b: false, l: false, r: false, walk: false, crouch: false, jump: false, use: false, ...drive(p) }, 1 / 64);
          p.events.push(...p.match.out.splice(0));
        }
      }
    }
  }
  return { add, context, run, peers, stats, get clock() { return clock; } };
}

await test('online: host + 6 guests, jitter and loss, join in progress, takeover, host loss, 0 rate-limit drops', () => {
  const w = world();
  const host = w.add('peer-host', '房主', true);
  const guests = Array.from({ length: 5 }, (_, i) => w.add('peer-' + (i + 1), '客人' + (i + 1)));
  w.context();
  w.run(2.5);
  assert.equal(host.net.state().roster.length, 6);
  assert.equal(guests[0].net.state().settings.map, 'sandtown');
  host.net.setSelf({ side: 'CT' });
  const match = host.net.hostStart(77);
  // Honest walkers: turn now and then, strafe, keep moving.
  const stroll = p => { const k = Math.floor(w.clock * .7 + p.id.charCodeAt(5)); p.me.yaw = (k % 8) * .8;
    return { f: k % 3 !== 0, l: k % 5 === 0, r: k % 5 === 1 }; };
  w.run(14, stroll);
  for (const g of guests) assert.equal(g.started, 1, g.id + ' joined the match');
  assert.equal(match.actors.filter(a => a.human).length, 6);
  const sixth = w.add('peer-6', '迟到');
  w.context();
  w.run(2, stroll);
  const seat = host.net.members.get('peer-6');
  assert.ok(seat && seat.pending && !match.actors[seat.seat].human, 'the bot keeps the body until the round turns');
  match.endRound(match.sides[0], 'elimination');
  w.run(8, stroll);
  assert.equal(match.actors.filter(a => a.human).length, 7, '7 humans');
  assert.equal(match.actors.filter(a => !a.human).length, 3, '3 bots');
  assert.equal(sixth.match.actors[sixth.me.id].alive, true);
  w.run(12, stroll);
  const rejected = [...host.net.members.values()].reduce((n, m) => n + (m.rejected || 0), 0);
  assert.ok(rejected <= 3, `honest movement rejected ${rejected} times`);
  for (const g of [...guests, sixth]) {
    const there = match.actors[g.me.id];
    if (there.alive) assert.ok(Math.hypot(g.me.x - there.x, g.me.z - there.z) < 2, `${g.id} agrees with the host`);
    assert.equal(g.match.round, match.round);
    assert.deepEqual(plain(g.match.score), plain(match.score));
    assert.equal(g.events.filter(e => e.type === 'round_end').length, 1, 'a reliable event arrives exactly once');
  }
  // Chat travels as base64url and arrives once, even with characters the relay would refuse as paths.
  guests[1].net.chat('走 A/B: 12:00 /tmp');
  w.run(1.5, stroll);
  for (const p of [host, guests[0]]) assert.equal(p.events.filter(e => e.type === 'chat' && e.text === '走 A/B: 12:00 /tmp').length, 1, p.id);

  // Silence: after 5 s a bot takes the body where it stands.
  const quiet = guests[0], body = match.actors[quiet.me.id];
  quiet.alive = false;
  w.run(5.8, stroll);
  assert.equal(body.human, false);
  assert.equal(body.remote, false);

  // The host disappears: 12 s later the guests are told, and can finish against bots.
  host.alive = false;
  w.run(13, stroll);
  const left = guests[1];
  assert.equal(left.lostHost, true);
  const solo = left.net.continueSolo();
  assert.ok(solo && !solo.shadow && solo.actors.filter(a => a.human).length === 1);
  const t = solo.t;
  for (let i = 0; i < 640; i++) solo.tick(1 / 64);
  assert.ok(solo.t > t + 9.9);
  assert.equal(w.stats.limited, 0, 'no rate-limit drops');
  assert.equal(w.stats.bad, 0, 'every payload is base64url and relay-valid');
  assert.ok(w.stats.largest < 1024, `largest message ${w.stats.largest} B`);
  console.log(`    7 humans + 3 bots: ${w.stats.sent} messages, largest ${w.stats.largest} B, ${w.stats.lost} lost on the wire, ${w.stats.limited} rate-limited, ${rejected} moves rejected`);
});

await test('online: host judges hits with rewind and refuses forged damage, speed, rate and money', () => {
  const w = world(11);
  const host = w.add('peer-host', '房主', true), guest = w.add('peer-1', '客人');
  w.context();
  w.run(1.5);
  host.net.setSelf({ side: 'CT' });
  guest.net.setSelf({ side: 'T' });
  w.run(.5);
  const match = host.net.hostStart(9);
  match.brain.think = () => {}; match.brain.act = () => {}; match.brain.mayFire = () => false;
  w.run(9);
  const member = host.net.members.get('peer-1'), shooter = match.actors[member.seat];
  const foe = match.actors.find(a => a.team !== shooter.team && a !== match.actors[0]);
  const put = (a, x, z) => Object.assign(a, { x, z, px: x, pz: z, y: globalThis.ArenaMap.floorY(x, z), py: globalThis.ArenaMap.floorY(x, z), vx: 0, vz: 0 });
  put(shooter, 0, 8); member.fix++;
  put(foe, 0, -8);
  w.run(1);
  assert.ok(Math.hypot(guest.me.x - 0, guest.me.z - 8) < .1, 'a correction moves the guest');
  const aim = (from, to) => {
    const eye = [from.x, from.y + 1.63, from.z], d = [to[0] - eye[0], to[1] - eye[1], to[2] - eye[2]], l = Math.hypot(...d);
    return { eye, dir: d.map(v => v / l) };
  };
  guest.me.yaw = 0; guest.me.pitch = Math.atan2(-.45, 16);
  guest.net.controls.trigger(true); guest.net.controls.trigger(false);
  w.run(1);
  assert.ok(foe.hp < 100, `an honest shot lands: ${foe.hp}`);
  const forge = (target, to, extra = {}) => {
    const { eye, dir } = aim(guest.me, to);
    guest.match.world.events.push({ type: 'shot', weapon: guest.me.weapon, origin: eye, dir, end: to,
      hit: { target: { id: target.id }, zone: 'head', hp: 999 }, damage: 999, ...extra });
  };
  // Behind a building: the claim names a target the line cannot reach.
  const other = match.actors.find(a => a.team !== shooter.team && a !== foe && a !== match.actors[0]);
  put(other, -31, 20);
  w.run(1);
  forge(other, [other.x, other.y + 1.6, other.z]);
  w.run(.6);
  assert.equal(other.hp, 100, 'no damage through walls');
  // Twelve claims in one instant: the fire rate lets one through.
  const before = shooter.inv[shooter.weapon].mag;
  for (let i = 0; i < 4; i++) forge(foe, [0, 30, -8]);
  w.run(.8);
  assert.equal(before - shooter.inv[shooter.weapon].mag, 1, 'rate limited');
  // Speed: a teleport is refused and the guest is put back.
  const home = { x: shooter.x, z: shooter.z };
  guest.me.z -= 9;
  w.run(1);
  assert.ok(Math.hypot(shooter.x - home.x, shooter.z - home.z) < .5, 'the host did not move');
  assert.ok(Math.hypot(guest.me.x - home.x, guest.me.z - home.z) < .5, 'the guest snapped back');
  assert.ok(member.rejected >= 1);
  // Three times walking speed, a tick at a time.
  const at = shooter.z, rejected = member.rejected;
  for (let i = 0; i < 128; i++) { guest.me.z -= .26; w.run(1 / 64); }
  assert.ok(member.rejected > rejected, 'speed hack noticed');
  assert.ok(Math.abs(shooter.z - at) < 12, `host moved ${Math.abs(shooter.z - at)} m in 2 s`);
  // Money is the host's: a guest that says it is rich still cannot buy.
  match.phase = 'live'; match.liveAt = match.t; put(shooter, 0, 32); member.fix++;
  w.run(1);
  shooter.money = 100;
  w.run(.5);
  guest.me.money = 16000;
  guest.net.controls.buy('awp');
  w.run(1);
  assert.equal(shooter.primary, null);
  assert.equal(shooter.money, 100);
  // A planted C4 beeps on the guest's side too, and only the guest's own wounds are sent.
  match.phase = 'planted';
  Object.assign(match.bomb, { state: 'planted', carrier: null, site: 'A', x: 28, y: 1.2, z: -9, plantedAt: match.t });
  guest.events.length = 0;
  w.run(3);
  assert.ok(guest.events.filter(e => e.type === 'beep').length >= 2);
  assert.ok(guest.events.filter(e => e.type === 'hurt').every(e => e.target === guest.me));
});

await test('arena page files ship net, lobby and registry without unsafe calls', () => {
  for (const f of ['maps.js', 'net-match.js', 'lobby.js']) {
    assert.ok(SCRIPTS.includes(f), f);
    assert.doesNotMatch(read(DIR + f), /innerHTML|backdrop-filter|eval\(/, f);
  }
  assert.doesNotMatch(html, /backdrop-filter/);
});

console.log(`starlight-arena: ${passed} passed, 0 failed`);
