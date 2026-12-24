// Node only: arcade/photo-tunnel.js in a bare vm, and the transition block of arcade/gallery.js.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = f => fs.readFileSync(new URL('../arcade/' + f, import.meta.url), 'utf8');
const SRC = read('photo-tunnel.js'), GALLERY = read('gallery.js');
let passed = 0;
const test = async (name, fn) => { await fn(); passed++; console.log('  ✓ ' + name); };
const plain = v => JSON.parse(JSON.stringify(v));

// ---------------------------------------------------------------- fake GL
function fakeContext({ stencilBits = 8, failAt = 0, minGlow = .85 } = {}) {
  const names = ['STENCIL_TEST', 'DEPTH_TEST', 'BLEND', 'DEPTH_FUNC', 'DEPTH_RANGE', 'COLOR_WRITEMASK', 'DEPTH_WRITEMASK',
    'STENCIL_WRITEMASK', 'STENCIL_CLEAR_VALUE', 'STENCIL_FUNC', 'STENCIL_REF', 'STENCIL_VALUE_MASK', 'STENCIL_FAIL',
    'STENCIL_PASS_DEPTH_FAIL', 'STENCIL_PASS_DEPTH_PASS', 'STENCIL_BITS', 'BLEND_SRC_RGB', 'BLEND_DST_RGB',
    'BLEND_SRC_ALPHA', 'BLEND_DST_ALPHA', 'LEQUAL', 'ALWAYS', 'EQUAL', 'KEEP', 'REPLACE', 'ZERO', 'ONE',
    'CONSTANT_ALPHA', 'ONE_MINUS_CONSTANT_ALPHA', 'STENCIL_BUFFER_BIT', 'COLOR_BUFFER_BIT', 'DEPTH_BUFFER_BIT'];
  const gl = Object.fromEntries(names.map((n, i) => [n, i + 1]));
  const state = {
    STENCIL_TEST: false, DEPTH_TEST: true, BLEND: false, DEPTH_FUNC: gl.LEQUAL, DEPTH_RANGE: [0, 1],
    COLOR_WRITEMASK: [true, true, true, true], DEPTH_WRITEMASK: true, STENCIL_WRITEMASK: 0x7f, STENCIL_CLEAR_VALUE: 3,
    STENCIL_FUNC: gl.ALWAYS, STENCIL_REF: 0, STENCIL_VALUE_MASK: 0xff, STENCIL_FAIL: gl.KEEP,
    STENCIL_PASS_DEPTH_FAIL: gl.KEEP, STENCIL_PASS_DEPTH_PASS: gl.KEEP, STENCIL_BITS: stencilBits,
    BLEND_SRC_RGB: gl.ONE, BLEND_DST_RGB: gl.ZERO, BLEND_SRC_ALPHA: gl.ONE, BLEND_DST_ALPHA: gl.ZERO,
  };
  const key = v => names[v - 1];
  Object.assign(gl, {
    getParameter: p => state[key(p)], isEnabled: c => state[key(c)],
    enable: c => { state[key(c)] = true; }, disable: c => { state[key(c)] = false; },
    depthFunc: f => { state.DEPTH_FUNC = f; }, depthRange: (a, b) => { state.DEPTH_RANGE = [a, b]; },
    colorMask: (...m) => { state.COLOR_WRITEMASK = m; }, depthMask: m => { state.DEPTH_WRITEMASK = m; },
    stencilMask: m => { state.STENCIL_WRITEMASK = m; }, clearStencil: v => { state.STENCIL_CLEAR_VALUE = v; },
    stencilFunc: (f, r, m) => Object.assign(state, { STENCIL_FUNC: f, STENCIL_REF: r, STENCIL_VALUE_MASK: m }),
    stencilOp: (a, b, c) => Object.assign(state, { STENCIL_FAIL: a, STENCIL_PASS_DEPTH_FAIL: b, STENCIL_PASS_DEPTH_PASS: c }),
    blendFuncSeparate: (a, b, c, d) => Object.assign(state,
      { BLEND_SRC_RGB: a, BLEND_DST_RGB: b, BLEND_SRC_ALPHA: c, BLEND_DST_ALPHA: d }),
    blendColor() {}, clear() {}, clearColor() {},
  });
  const draws = [];
  const matrix = () => new Float32Array(16);
  const ctx = {
    gl, QUAD: { name: 'quad' }, CUBE: { name: 'cube' }, translate: matrix, scale: matrix, rotX: matrix, rotY: matrix, chain: matrix,
    stencil: true, setViewProj() {}, viewProj: matrix(),
    mesh: faces => {
      for (const [n, corners] of faces) assert.ok(n.length === 3 && corners.length === 4 && corners.flat().every(Number.isFinite));
      return { faces };
    },
    draw: (mesh, model, color, tex, glow) => {
      if (draws.length + 1 === failAt) throw new Error('boom');
      assert.ok(tex ? true : color.length === 3 && [...color].every(v => v >= 0 && v <= 1), 'colour');
      assert.ok(glow >= minGlow && glow <= 1, 'glow');
      draws.push({ mesh, tex, ref: state.STENCIL_REF, stencil: state.STENCIL_TEST, blend: state.BLEND, depthWrite: state.DEPTH_WRITEMASK });
    },
  };
  return { ctx, gl, state, draws };
}
const load = () => { const env = {}; vm.createContext(env); vm.runInContext(SRC, env); return env.housePhotoTunnel; };

console.log('photo-tunnel-test');

await test('bare VM: frozen four-function API, no DOM / storage / network / timers / audio', () => {
  const T = load();
  assert.ok(Object.isFrozen(T));
  assert.deepEqual(Object.keys(T).sort(), ['cameraAt', 'debug', 'drawLift', 'drawPortal', 'drawTunnel', 'rideAt']);
  for (const bad of [/\bdocument\b/, /\bwindow\./, /localStorage/, /fetch\s*\(/, /WebSocket/, /\beval\b/, /\bFunction\(/,
    /setTimeout|setInterval|requestAnimationFrame/, /AudioContext|\bAudio\b/, /addEventListener/, /deleteTexture/]) {
    assert.doesNotMatch(SRC, bad);
  }
  assert.equal(T.drawPortal(null, [], { x: 0, z: 0 }), 0);
  assert.equal(T.drawTunnel(null, { t: 0 }, 1), 0);
});

await test('cameraAt: on the spline, finite, continuous, rolls at most 3 degrees', () => {
  const T = load();
  const start = T.cameraAt(0, 1.5), end = T.cameraAt(1.3, 1.5);
  assert.deepEqual(plain(start.eye), { x: 0, y: 1.6, z: 0 });
  assert.ok(Math.abs(end.eye.x - 6) < 1e-9 && Math.abs(end.eye.z + 10) < 1e-9);
  assert.deepEqual(plain(T.cameraAt(9, 1.5).eye), plain(end.eye));
  let last = start;
  for (let t = 0; t <= 1.5; t += 1 / 240) {
    const c = T.cameraAt(t, 1.5);
    assert.ok([...c.viewProj, ...Object.values(c.eye), ...Object.values(c.forward)].every(Number.isFinite));
    assert.ok(Math.abs(Math.hypot(...Object.values(c.forward)) - 1) < 1e-9);
    assert.ok(Math.abs(c.roll) <= 3 * Math.PI / 180 + 1e-9);
    assert.ok(Math.hypot(c.eye.x - last.eye.x, c.eye.y - last.eye.y, c.eye.z - last.eye.z) < .12);
    assert.ok(Math.hypot(c.forward.x - last.forward.x, c.forward.z - last.forward.z) < .03);
    last = c;
  }
  assert.ok([...T.cameraAt(NaN, 0).viewProj].every(Number.isFinite));
});

const DOORS = [{ x: 0 }, { x: 3 }, { x: 6 }, { x: 9 }, { x: 40 }];
const EYE = { x: 0, z: -2 };
await test('drawPortal: 3 nearest windows, <= 10 draws per door, GL state restored', () => {
  const T = load(), F = fakeContext(), before = plain(F.state);
  T.drawPortal(F.ctx, DOORS, EYE, { z: -4.92 });
  assert.deepEqual(plain(F.state), before);
  const live = F.draws.filter(d => d.stencil);
  assert.deepEqual([1, 2, 3].map(ref => live.filter(d => d.ref === ref).length), [10, 10, 10]);
  assert.equal(F.draws.length - live.length, 2 * 3, 'the other two doors are painted');
  assert.equal(T.debug().previews, 3);
});

await test('drawPortal: state restored even when a draw throws', () => {
  const T = load(), F = fakeContext({ failAt: 12 }), before = plain(F.state);
  assert.throws(() => T.drawPortal(F.ctx, DOORS.slice(0, 3), EYE, { z: -4.92 }), /boom/);
  assert.deepEqual(plain(F.state), before);
});

await test('drawPortal: reduced motion or no stencil gives a painted arch', () => {
  for (const [context, opts] of [[fakeContext(), { reducedMotion: true }], [fakeContext({ stencilBits: 0 }), {}]]) {
    const T = load(), before = plain(context.state);
    T.drawPortal(context.ctx, DOORS, EYE, opts);
    assert.equal(context.draws.length, DOORS.length * 3);
    assert.ok(context.draws.every(d => !d.stencil));
    assert.deepEqual(plain(context.state), before);
    assert.equal(T.debug().stencil, false);
  }
});

await test('drawTunnel: <= 60 draws, state restored, missing echoes are placeholders', () => {
  const T = load();
  for (const echoTextures of [undefined, [], [null, {}, { tex: 'a', w: 0, h: 0 }], [{ tex: 'a', w: 4, h: 3 }]]) {
    for (const t of [0, .6, 1.15, 1.3]) {
      const F = fakeContext(), before = plain(F.state);
      const n = T.drawTunnel(F.ctx, { t, echoTextures }, 1.6);
      assert.ok(n > 30 && n <= 60, 'draws ' + n);
      assert.equal(n, F.draws.length);
      assert.deepEqual(plain(F.state), before);
      assert.equal(F.draws.filter(d => d.tex).length, echoTextures?.[0]?.tex ? 1 : 0);
    }
  }
  const F = fakeContext();
  assert.equal(T.drawTunnel(F.ctx, { t: 1.4, veilOnly: true }, 1), 1);
  assert.equal(T.drawTunnel(F.ctx, { t: 1.5, veilOnly: true }, 1), 0, 'veil gone at 1.5 s');
});

// ---------------------------------------------------------------- the state machine
function machine({ reduced = false, musicOn = true, arrangeGate = null } = {}) {
  let now = 0, timers = [], frames = [], id = 0;
  const listeners = [], log = { arrange: [], gains: [], tones: 0, say: [], resets: 0 };
  const target = name => ({
    addEventListener: (type, fn) => listeners.push({ name, type, fn }),
    removeEventListener: (type, fn) => {
      const i = listeners.findIndex(l => l.name === name && l.type === type && l.fn === fn);
      if (i >= 0) listeners.splice(i, 1);
    },
  });
  const param = { value: 1, setValueAtTime() {}, cancelScheduledValues() {},
    linearRampToValueAtTime: (v, at) => log.gains.push([v, at]) };
  class AudioContext {
    constructor() { this.currentTime = 0; this.destination = {}; }
    createGain() { return { gain: param, connect() {} }; }
    createOscillator() { log.tones++; return { frequency: {}, connect() {}, start() {}, stop() {} }; }
  }
  const env = {
    console: { warn() {}, error() {} }, AudioContext, musicOn,
    performance: { now: () => now },
    setTimeout: (fn, ms) => { timers.push({ id: ++id, at: now + ms, fn }); return id; },
    clearTimeout: x => { timers = timers.filter(t => t.id !== x); },
    requestAnimationFrame: fn => frames.push(fn),
    window: target('window'), document: { hidden: false, ...target('document') }, canvas: target('canvas'),
    fade: { style: {} }, clearKeys() {}, say: text => log.say.push(text), reducedMotion: () => reduced,
    housePhotoTunnel: {}, galleryFx: () => null, mul: () => 'm', translate: () => 't',
    cameraRig: { yaw: .5, setYaw() {}, resetHistory: () => log.resets++, setFovScale() {} },
    kid: {}, GZ: -5, PER_PAGE: 12, firstPerson: false,
  };
  vm.createContext(env);
  const block = GALLERY.slice(GALLERY.indexOf('const FADE_MS'),
    GALLERY.indexOf('// ---------------------------------------------------------------- drawing'));
  vm.runInContext(`let switching = false, place = -1, page = 0, hallYaw = 0, items = [];
    let albums = [{ photos: Array(30).fill({}) }, { photos: [{}] }];
    async function arrange(p, n) { await gate(); place = p; page = n; items = [{ type: 'door', x: 1, to: -1 }]; log(p, n); }
    ${block}`, Object.assign(env, { gate: () => arrangeGate?.promise, log: (p, n) => log.arrange.push([p, n]) }));
  const run = code => vm.runInContext(code, env);
  const settle = async () => { for (let i = 0; i < 20; i++) await null; };
  const advance = async ms => {
    const end = now + ms;
    for (;;) {
      for (const f of frames.splice(0)) f();
      const next = timers.filter(t => t.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      timers = timers.filter(t => t !== next);
      now = next.at;
      next.fn();
      await settle();
    }
    now = end;
    await settle();
  };
  const fire = (type, extra = {}) => {
    const event = { repeat: false, prevented: 0, stopped: 0, preventDefault() { this.prevented++; },
      stopPropagation() { this.stopped++; }, ...extra };
    for (const l of listeners.filter(l => l.type === type)) l.fn(event);
    return event;
  };
  return { env, run, advance, fire, listeners, log, settle };
}

await test('tunnel: commits once at 1.3 s, ends at 1.5 s, cleans up', async () => {
  const M = machine();
  M.run('go(0, 0)');
  assert.equal(M.run('transition.kind'), 'tunnel');
  assert.equal(M.log.tones, 3);
  await M.advance(1299);
  assert.equal(M.log.arrange.length, 0);
  assert.equal(M.run('galleryTransitionScene()'), true);
  await M.advance(2);
  assert.deepEqual(M.log.arrange, [[0, 0]]);
  assert.equal(M.run('galleryTransitionScene()'), false);
  assert.equal(M.run('switching'), true);
  await M.advance(200);
  assert.equal(M.run('switching'), false);
  assert.equal(M.run('transition'), null);
  assert.equal(M.listeners.length, 0);
  assert.equal(M.log.resets, 1);
  M.run('finishTransition()');
  assert.equal(M.log.arrange.length, 1);
});

for (const at of [0, 600, 1290, 1400]) {
  await test(`tunnel: skip at ${at / 1000} s commits exactly once and consumes the event`, async () => {
    const M = machine();
    M.run('go(0, 0)');
    await M.advance(at);
    if (!at) await M.advance(0);
    assert.equal(M.fire('keydown', { repeat: true }).prevented, 0, 'key repeat is ignored');
    const event = M.fire(at === 600 ? 'pointerdown' : 'keydown');
    assert.deepEqual([event.prevented, event.stopped], [1, 1]);
    M.run('finishTransition(); finishTransition()');
    await M.settle();
    await M.advance(3000);
    assert.deepEqual(M.log.arrange, [[0, 0]]);
    assert.equal(M.run('switching'), false);
    assert.equal(M.listeners.length, 0);
    assert.ok(M.log.gains.some(([v, t]) => v === 0 && t === .08), '80 ms hush');
  });
}

await test('tunnel: hidden page and lost context also finish; vanished album goes to the hallway', async () => {
  for (const type of ['visibilitychange', 'webglcontextlost']) {
    const M = machine();
    M.run('go(0, 9)');
    M.env.document.hidden = true;
    M.fire(type);
    await M.settle();
    assert.deepEqual(M.log.arrange, [[0, 2]], 'page clamped');
    assert.equal(M.run('switching'), false);
  }
  const M = machine();
  M.run('go(1, 0); albums.length = 1');
  await M.advance(2000);
  assert.deepEqual(M.log.arrange, [[-1, 0]]);
});

await test('tunnel: a slow arrange keeps input locked until it lands', async () => {
  let open;
  const gate = { promise: new Promise(ok => { open = ok; }) };
  const M = machine({ arrangeGate: gate });
  M.run('go(0, 0)');
  await M.advance(100);
  M.fire('keydown');
  await M.advance(3000);
  assert.equal(M.run('switching'), true);
  open();
  await M.settle();
  assert.equal(M.run('switching'), false);
  assert.equal(M.log.arrange.length, 1);
});

await test('routes: reduced motion 200 ms fade, muted silence, no-op, refresh, leaving', async () => {
  const R = machine({ reduced: true });
  R.run('go(0, 0)');
  assert.equal(R.run('transition.kind'), 'fade');
  assert.equal(R.env.fade.style.opacity, 1);
  await R.advance(199);
  assert.equal(R.log.arrange.length, 0);
  await R.advance(1);
  assert.equal(R.run('switching'), false);
  assert.equal(R.env.fade.style.opacity, 0);
  assert.equal(R.log.tones, 0);

  const Q = machine({ musicOn: false });
  Q.run('go(0, 0)');
  assert.equal(Q.log.tones, 0);
  await Q.advance(2000);
  await Q.run('go(0, 0)');
  assert.equal(Q.log.arrange.length, 1, 'same part is a no-op');
  for (const [call, kind] of [['go(0, 0, { refresh: true })', 'fade'], ['go(1, 0)', 'fade'], ['go(-1, 0)', 'fade']]) {
    Q.run(call);
    assert.equal(Q.run('transition.kind'), kind, call);
    assert.equal(Q.run('galleryTransitionActive()'), false);
    await Q.advance(220);
    assert.equal(Q.run('switching'), false, call);
  }
});

// ---------------------------------------------------------------- the Starlight Lift
await test('lift ride: kind lift, commit at 0.35 s, over at 0.7 s, never the tunnel', async () => {
  for (const [from, to, dir] of [[0, 2, 1], [2, 0, -1]]) {
    const M = machine();
    M.run(`place = 0; page = ${from}; go(0, ${to})`);
    assert.deepEqual(plain([M.run('transition.kind'), M.run('transition.dir'), M.run('transition.duration')]), ['lift', dir, 700]);
    assert.equal(M.run('galleryTransitionActive()'), true);
    assert.equal(M.run('galleryTransitionScene()'), false, 'the room stays: no tunnel');
    assert.equal(M.log.tones, 1, 'one bell, no chord');
    await M.advance(349);
    assert.equal(M.log.arrange.length, 0);
    await M.advance(1);
    assert.deepEqual(M.log.arrange, [[0, to]]);
    await M.advance(349);
    assert.equal(M.run('switching'), true);
    await M.advance(1);
    assert.equal(M.run('switching'), false);
    assert.equal(M.listeners.length, 0);
    assert.ok(!M.log.gains.some(([v, t]) => v === 0 && t === .08), 'the bell rings out');
  }
  const S = machine();
  S.run('place = 0; page = 1; go(0, 1)');
  assert.equal(S.run('switching'), false, 'same part: nothing happens');
  assert.equal(S.log.arrange.length + S.log.tones, 0);
  S.run('go(0, 0)');
  await S.advance(0);
  S.fire('keydown');
  await S.settle();
  assert.deepEqual(S.log.arrange, [[0, 0]], 'a skipped ride commits once');
  const R = machine({ reduced: true });
  R.run('place = 0; page = 0; go(0, 1)');
  assert.equal(R.run('transition.kind'), 'fade');
  assert.equal(R.run('galleryTransitionActive()'), false);
  await R.advance(200);
  assert.equal(R.run('switching'), false);
});

await test('rideAt: 0.45 m out and back, veil peaks at the commit', () => {
  const T = load();
  for (const dir of [1, -1]) {
    assert.ok(Math.abs(T.rideAt(0, dir).y) < 1e-9 && Math.abs(T.rideAt(.7, dir).y) < 1e-9);
    assert.ok(Math.abs(T.rideAt(.35 - 1e-9, dir).y - dir * .45) < 1e-6);
    assert.ok(Math.abs(T.rideAt(.35, dir).y + dir * .45) < 1e-6, 'arrives from the other side, under the veil');
    assert.equal(T.rideAt(.35, dir).veil, 1);
  }
  const F = fakeContext(), before = plain(F.state);
  assert.equal(T.drawTunnel(F.ctx, { t: .35, ride: 1 }, 1.5), 17);
  assert.deepEqual(plain(F.state), before);
  assert.equal(T.drawTunnel(F.ctx, { t: .7, ride: 1 }, 1.5), 0);
});

await test('drawLift: <= 35 draws, glass last with blend on and depth writes off, state restored', () => {
  const T = load();
  for (const active of [false, true]) {
    const F = fakeContext({ minGlow: 0 }), before = plain(F.state);
    const n = T.drawLift(F.ctx, { x: 20, dial: 'numeral' }, { active });
    assert.ok(n > 20 && n <= 35, 'draws ' + n);
    assert.equal(n, F.draws.length);
    assert.deepEqual(F.draws.map(d => d.blend), F.draws.map((_, i) => i >= n - 3));
    assert.ok(F.draws.slice(-3).every(d => !d.depthWrite));
    assert.equal(F.draws.filter(d => d.tex).length, 1);
    assert.deepEqual(plain(F.state), before);
  }
  const F = fakeContext({ minGlow: 0, failAt: 27 }), before = plain(F.state);
  assert.throws(() => T.drawLift(F.ctx, { x: 0 }), /boom/);
  assert.deepEqual(plain(F.state), before);
});

await test('arrange: lift on every part above 12 photos, and no Earlier / Later doors', async () => {
  const code = GALLERY.slice(GALLERY.indexOf('async function arrange('), GALLERY.indexOf('// Re-arrange the gallery once'));
  const roman = GALLERY.slice(GALLERY.indexOf('function roman('), GALLERY.indexOf('// "2024年3–5月"'));
  const wall = GALLERY.slice(GALLERY.indexOf('function wallPlacer('), GALLERY.indexOf('const MAX_ALBUMS'));
  const nothing = () => {};
  for (const [count, pages] of [[12, 1], [13, 2], [25, 3]]) {
    for (let at = 0; at < pages; at++) {
      const env = { gl: { deleteTexture: nothing }, paint: () => ({}), label: nothing, plural: String, storyBoard: nothing,
        wallPhotoSize: () => 1, depthWallSize: x => x, portalOf: () => null, depthOf: () => null,
        wallPhotoTexture: async () => ({ tex: {}, w: 4, h: 3 }), updateMusic: nothing, nudgeHostView: nothing };
      vm.createContext(env);
      vm.runInContext(`const WALL = 13.2, PER_PAGE = 12, GAP = 4, PORTAL_GAP = 7.6, COLORS = [['#000000', '#ffffff']];
        let place = -1, page = 0, items = [], textures = [], roomSign, focus, hallYaw, remoteGen = 0, remoteMode = false;
        let albums = [{ name: 'A', photos: Array.from({ length: ${count} }, (_, i) => ({ name: 'p' + i })) }];
        ${wall} ${roman} ${code}`, env);
      await vm.runInContext(`arrange(0, ${at})`, env);
      const items = plain(vm.runInContext('items', env));
      assert.deepEqual(items.filter(d => d.type === 'door').map(d => d.to), [-1], 'only the Hallway door');
      const lifts = items.filter(d => d.type === 'lift');
      assert.equal(lifts.length, count > 12 ? 1 : 0, `${count} photos, page ${at}`);
      if (!lifts.length) continue;
      assert.deepEqual([lifts[0].pages, lifts[0].current], [pages, at]);
      assert.equal(items.at(-1).type, 'lift', 'end of the wall');
      assert.ok(items.slice(0, -1).every(d => lifts[0].x - d.x >= 4 - 1e-9), '2.4 m clear of photos');
    }
  }
});

await test('selector: built without innerHTML, dates, aria-current, digits and arrows ride', async () => {
  const code = GALLERY.slice(GALLERY.indexOf('function roman('),
    GALLERY.indexOf('// ---------------------------------------------------------------- drawing'));
  assert.doesNotMatch(code, /innerHTML|insertAdjacentHTML/);
  const rides = [], handlers = {};
  const node = () => ({ style: {}, dataset: {}, children: [], attributes: {}, textContent: '',
    setAttribute(k, v) { this.attributes[k] = v; }, focus() { env.document.activeElement = this; },
    append(...n) { this.children.push(...n); }, replaceChildren() { this.children = []; },
    addEventListener(t, f) { handlers[t] = f; }, removeEventListener(t) { delete handlers[t]; },
    showModal() { this.open = true; }, close() { this.open = false; handlers.close?.(); } });
  const desk = node();
  const env = { document: { createElement: node, getElementById: () => desk }, clearKeys() {}, go: (...a) => rides.push(a) };
  vm.createContext(env);
  const taken = (y, m) => new Date(y, m - 1, 15).getTime();
  env.photos = Array.from({ length: 30 }, (_, i) => ({ taken: i < 12 ? taken(2024, i < 6 ? 3 : 5)
    : i < 24 ? (i < 18 ? taken(2024, 11) : taken(2025, 2)) : null }));
  vm.runInContext(`const PER_PAGE = 12; let place = 0, page = 1, switching = false, albums = [{ photos }];
    const inRoom = () => place >= 0; ${code}`, env);
  const press = key => handlers.keydown({ key, code: /\d/.test(key) ? 'Digit' + key : key, preventDefault() {}, stopPropagation() {} });
  const open = () => { vm.runInContext('openLiftSelector()', env); return desk.children.slice(2); };
  const chapters = open();
  assert.deepEqual(chapters.map(b => b.textContent),
    ['I · 第 1–12 张 · 2024年3–5月', 'II · 第 13–24 张 · 2024年11月–2025年2月', 'III · 第 25–30 张']);
  assert.deepEqual(chapters.map(b => b.attributes['aria-current']), [undefined, 'true', undefined]);
  chapters[1].onclick();
  assert.deepEqual([desk.open, rides.length], [false, 0], 'current chapter only closes');
  open(); press('3');
  assert.deepEqual(plain(rides.at(-1)), [0, 2]);
  open(); press('ArrowUp'); env.document.activeElement.onclick();
  assert.deepEqual(plain(rides.at(-1)), [0, 0]);
  open(); press('9');
  assert.equal(desk.open, true, 'no ninth chapter');
  desk.close();
  assert.equal(handlers.keydown, undefined);
});

console.log(`photo-tunnel-test: ${passed} passed`);
