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
// A plain camera at (0, 1.7, 3) looking down -z.
const VIEW = new Float32Array([1, 0, 0, 0, 0, 1.5, 0, 0, 0, 0, -1, -1, 0, -2.55, 2.9, 3]);
const [WALL, RIB, FLOOR, PHOTO, HALO, TITLE, DUST, GATE, VEIL, SHADE] = Array.from({ length: 10 }, (_, i) => i);
function fakeContext({ stencilBits = 8, failAt = 0, minGlow = .85, compiles = true } = {}) {
  const names = ['STENCIL_TEST', 'DEPTH_TEST', 'BLEND', 'DEPTH_FUNC', 'DEPTH_RANGE', 'COLOR_WRITEMASK', 'DEPTH_WRITEMASK',
    'STENCIL_WRITEMASK', 'STENCIL_CLEAR_VALUE', 'STENCIL_FUNC', 'STENCIL_REF', 'STENCIL_VALUE_MASK', 'STENCIL_FAIL',
    'STENCIL_PASS_DEPTH_FAIL', 'STENCIL_PASS_DEPTH_PASS', 'STENCIL_BITS', 'BLEND_SRC_RGB', 'BLEND_DST_RGB',
    'BLEND_SRC_ALPHA', 'BLEND_DST_ALPHA', 'LEQUAL', 'ALWAYS', 'EQUAL', 'KEEP', 'REPLACE', 'ZERO', 'ONE',
    'CONSTANT_ALPHA', 'ONE_MINUS_CONSTANT_ALPHA', 'STENCIL_BUFFER_BIT', 'COLOR_BUFFER_BIT', 'DEPTH_BUFFER_BIT',
    'SRC_ALPHA', 'ONE_MINUS_SRC_ALPHA', 'VERTEX_SHADER', 'FRAGMENT_SHADER', 'TRIANGLES', 'TEXTURE_2D', 'ARRAY_BUFFER'];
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
  // The tunnel's own program: every raw draw is recorded with its uniforms and the state it ran in.
  const draws = [], raw = [], uniforms = {}, live = { program: 'house', arrays: new Set(), made: 0, compiled: 0, resets: 0, bound: null };
  const step = () => { if (draws.length + raw.length + 1 === failAt) throw new Error('boom'); };
  const uniform = (at, ...v) => { assert.ok(v.flatMap(x => (x.length ? [...x] : [x])).every(Number.isFinite), at); uniforms[at] = v; };
  Object.assign(gl, {
    createProgram: () => 'tunnel', createShader: () => { live.compiled++; return {}; }, shaderSource() {}, compileShader() {},
    getShaderParameter: () => compiles, getShaderInfoLog: () => 'no', attachShader() {}, linkProgram() {},
    getProgramParameter: () => true, getProgramInfoLog: () => '', getAttribLocation: (p, n) => ['aPos', 'aDir', 'aUv', 'aKind'].indexOf(n) + 3,
    getUniformLocation: (p, n) => n, useProgram: p => { live.program = p; },
    createBuffer: () => ({ id: ++live.made }), bindBuffer() {},
    bufferData: (a, data) => assert.ok(data.length % 9 === 0 && data.every(Number.isFinite), 'finite geometry'),
    createTexture: () => ({ own: ++live.made }), bindTexture: (a, t) => { live.bound = t; }, texImage2D() {}, texParameteri() {}, generateMipmap() {},
    enableVertexAttribArray: i => live.arrays.add(i), disableVertexAttribArray: i => live.arrays.delete(i), vertexAttribPointer() {},
    uniform1f: uniform, uniform1i: uniform, uniform2f: uniform, uniform3f: uniform, uniformMatrix4fv: (at, t, v) => uniform(at, v),
    drawArrays: (a, b, count) => {
      step();
      assert.equal(live.program, 'tunnel');
      assert.ok(count > 0 && count % 3 === 0);
      raw.push({ mode: uniforms.uMode[0], glow: uniforms.uGlow[0], has: uniforms.uHas[0], tex: live.bound, count, model: [...uniforms.uM[0]],
        eye: uniforms.uEye, ref: state.STENCIL_REF, stencil: state.STENCIL_TEST, blend: state.BLEND, depthWrite: state.DEPTH_WRITEMASK });
    },
  });
  const matrix = () => new Float32Array(16);
  const ctx = {
    gl, QUAD: { name: 'quad' }, CUBE: { name: 'cube' }, translate: matrix, scale: matrix, rotX: matrix, rotY: matrix, chain: matrix,
    stencil: true, setViewProj() {}, viewProj: VIEW, resetCache: () => { live.program = 'house'; live.resets++; },
    mesh: faces => {
      for (const [n, corners] of faces) assert.ok(n.length === 3 && corners.length === 4 && corners.flat().every(Number.isFinite));
      return { faces };
    },
    draw: (mesh, model, color, tex, glow) => {
      step();
      assert.equal(live.program, 'house', 'never drawn with the tunnel program');
      assert.ok(tex ? true : color.length === 3 && [...color].every(v => v >= 0 && v <= 1), 'colour');
      assert.ok(glow >= minGlow && glow <= 1, 'glow');
      draws.push({ mesh, tex, ref: state.STENCIL_REF, stencil: state.STENCIL_TEST, blend: state.BLEND, depthWrite: state.DEPTH_WRITEMASK });
    },
  };
  return { ctx, gl, state, draws, raw, live };
}
const load = () => { const env = {}; vm.createContext(env); vm.runInContext(SRC, env); return env.housePhotoTunnel; };

console.log('photo-tunnel-test');

await test('bare VM: frozen API, no DOM / storage / network / timers / audio', () => {
  const T = load();
  assert.ok(Object.isFrozen(T));
  assert.deepEqual(Object.keys(T).sort(), ['ARCH', 'SLOTS', 'TIMING', 'approachAt', 'cameraAt', 'debug', 'drawLift', 'drawPortal',
    'drawTunnel', 'enterAt', 'leadAt', 'photoPose', 'ready', 'rideAt', 'ringFaces', 'startFrom', 'titleAt']);
  for (const bad of [/\bdocument\b/, /\bwindow\./, /localStorage/, /fetch\s*\(/, /WebSocket/, /\beval\b/, /\bFunction\(/,
    /setTimeout|setInterval|requestAnimationFrame/, /AudioContext|\bAudio\b/, /addEventListener/, /deleteTexture/, /innerHTML/]) {
    assert.doesNotMatch(SRC, bad);
  }
  assert.equal(T.drawPortal(null, [], { x: 0, z: 0 }), 0);
  assert.equal(T.drawTunnel(null, { t: 0 }, 1), 0);
  assert.equal(T.ready(null), false);
  const G = GALLERY.match(/const GLIDES = [^;]+;/)[0];
  assert.ok(G.includes(`commitAt: ${T.TIMING.commit * 1000}, duration: ${T.TIMING.end * 1000}`), 'gallery.js keeps the same time');
  assert.ok(T.TIMING.end >= 7 && T.TIMING.end <= 10.5 && T.SLOTS >= 10 && T.SLOTS <= 16, 'ceremonial slow glide, with many photos');
});

await test('cameraAt: smooth, unhurried, banks gently, ends at rest', () => {
  const T = load(), end = T.TIMING.commit;
  const start = T.cameraAt(0, 1.5), stop = T.cameraAt(end, 1.5);
  assert.ok(start.eye.z > 3 && Math.abs(start.eye.x) < 1e-9, 'sets off from the hallway');
  assert.ok(stop.eye.z < -14 && stop.eye.x > 5, 'round the bend');
  assert.deepEqual(plain(T.cameraAt(99, 1.5).eye), plain(stop.eye));
  let last = start, roll = 0;
  for (let t = 0; t <= end + .2; t += 1 / 240) {
    const c = T.cameraAt(t, 1.5);
    assert.ok([...c.viewProj, ...c.cameraRotation, ...Object.values(c.eye), ...Object.values(c.forward)].every(Number.isFinite));
    assert.ok(Math.abs(Math.hypot(...Object.values(c.forward)) - 1) < 1e-9);
    const speed = Math.hypot(c.eye.x - last.eye.x, c.eye.y - last.eye.y, c.eye.z - last.eye.z) * 240;
    assert.ok(speed < 8.2, 'never rushes: ' + speed);
    assert.ok(Math.hypot(c.forward.x - last.forward.x, c.forward.z - last.forward.z) < .006, 'turns smoothly');
    assert.ok(Math.abs(c.roll - last.roll) < .002);
    assert.ok(c.eye.y > 1.5 && c.eye.y < 2);
    roll = Math.max(roll, Math.abs(c.roll));
    last = c;
  }
  assert.ok(roll > .02 && roll < 6 * Math.PI / 180, 'subtle banking');
  assert.ok([...T.cameraAt(NaN, 0).viewProj].every(Number.isFinite));
});

await test('approachAt: starts exactly at the house camera, hands over to the tunnel without a jump', () => {
  const T = load(), yaw = .4, el = .3, eye = [21, 4, 4], c = Math.cos, s = Math.sin;
  // A third-person view matrix: rotX(el) * rotY(-yaw) * translate(-eye).
  const r = [[c(yaw), 0, -s(yaw)], [s(el) * s(yaw), c(el), s(el) * c(yaw)], [c(el) * s(yaw), -s(el), c(el) * c(yaw)]].map(v => v);
  r[1] = [-s(el) * s(yaw), c(el), -s(el) * c(yaw)]; r[2] = [c(el) * s(yaw), s(el), c(el) * c(yaw)];
  const view = new Float32Array(16);
  for (let i = 0; i < 3; i++) { for (let k = 0; k < 3; k++) view[k * 4 + i] = r[i][k]; view[12 + i] = -r[i].reduce((a, v, k) => a + v * eye[k], 0); }
  view[15] = 1;
  const cam = { eyeLocal: { x: eye[0], y: eye[1], z: eye[2] }, view, tanHalfFov: .5 }, door = { x: 19.2, z: -4.92 };
  const first = T.approachAt(0, cam, door, 1.6);
  first.view.forEach((v, i) => assert.ok(Math.abs(v - view[i]) < 1e-5, 'view ' + i));
  const at = T.enterAt(), a = T.approachAt(at, cam, door, 1.6), b = T.cameraAt(at, 1.6);
  assert.ok(Math.abs(a.eye.x - door.x - b.eye.x) < 1e-9 && Math.abs(a.eye.z - door.z - b.eye.z) < 1e-9);
  a.proj.forEach((v, i) => assert.ok(Math.abs(v - b.proj[i]) < 1e-5));
  for (const k of ['x', 'y', 'z']) assert.ok(Math.abs(a.forward[k] - b.forward[k]) < 1e-9);
  assert.ok(b.eye.z > .2 && b.eye.z < .4, 'the cut happens just before the arch, where it fills the screen');
  // Through their own eyes the kid stands a step from the arch: the camera must never back away from it.
  const near = { ...cam, eyeLocal: { x: 19.7, y: 1.7, z: door.z + 1.05 } }, from = T.startFrom(1.05);
  let z = near.eyeLocal.z;
  for (let t = 0; t <= T.enterAt(from); t += .01) {
    const c = T.approachAt(t, near, door, 1.6, from);
    assert.ok(c.eye.z <= z + 1e-6, 'only ever forward');
    z = c.eye.z;
  }
  assert.ok(Math.abs(T.cameraAt(T.enterAt(from), 1.6, from).eye.z - .3) < 1e-6);
  assert.deepEqual([T.startFrom(9), T.startFrom(.1), T.startFrom(NaN)], [-3.6, -.8, -3.6]);
});

await test('photoPose: every memory is hero-sized, faces the traveller and stays clear of the path', () => {
  const T = load();
  for (let i = 0; i < T.SLOTS; i++) {
    let seen = 0;
    for (let t = 0; t < T.TIMING.commit; t += .02) {
      const c = T.cameraAt(t, 1.6), eye = [c.eye.x, c.eye.y, c.eye.z], p = T.photoPose(i, eye, t);
      if (p.s - c.s < 2.5) break;                                     // about to pass
      const to = eye.map((v, k) => v - p.p[k]), d = Math.hypot(...to), facing = to.reduce((a, v, k) => a + v * p.n[k], 0) / d;
      if (d < 9) { assert.ok(facing > .6, `memory ${i} at ${t}: ${facing}`); seen += .02; }
      assert.ok(Math.hypot(to[0], to[2]) > 2, 'never in the face');
    }
    if (i > 1 && i < 10) assert.ok(seen > .6, `memory ${i} readable for ${seen} s`);
  }
  assert.ok(Math.abs(T.photoPose(0, [0, 1.7, 3], 0, 0).p[0]) < .1, 'the cover waits in the middle of the arch');
});

const DOORS = [{ x: 0, cover: { tex: 'cover', w: 4, h: 3 } }, { x: 3 }, { x: 6 }, { x: 9 }, { x: 12 }, { x: 40 }];
const EYE = { x: 0, z: -2 };
await test('drawPortal: the real tunnel behind the 5 nearest arches, GL state and program restored', () => {
  const T = load(), F = fakeContext(), before = plain(F.state);
  T.drawPortal(F.ctx, DOORS, EYE, { z: -4.92 });
  assert.deepEqual(plain(F.state), before);
  assert.equal(F.live.program, 'house');
  assert.equal(F.live.arrays.size, 0);
  assert.ok(F.raw.every(d => d.stencil), 'the tunnel never leaves its arch');
  assert.deepEqual([1, 2, 3, 4, 5].map(ref => F.raw.filter(d => d.ref === ref && d.mode === WALL).length), [2, 2, 2, 2, 2], 'and its mirror');
  assert.deepEqual([...new Set(F.raw.filter(d => d.mode === PHOTO).map(d => d.tex))], ['cover']);
  assert.ok(F.raw.filter(d => d.ref === 1).length <= 16, 'draws for each door');
  assert.equal(F.draws.filter(d => !d.stencil).length, 5, 'the far door is painted');
  assert.equal(T.debug().previews, 5);
  assert.ok(Math.abs(F.raw[0].eye[1] - 1.7) < 1e-4 && Math.abs(F.raw[0].eye[2] - 7.92) < 1e-4, 'eye found from the projection');
  const made = F.live.made, compiled = F.live.compiled;
  for (let i = 0; i < 20; i++) T.drawPortal(F.ctx, DOORS, EYE, { z: -4.92 });
  assert.deepEqual([F.live.made, F.live.compiled], [made, compiled], 'nothing is made again');
});

await test('drawPortal / drawTunnel: state and program restored at whichever draw throws', () => {
  for (const failAt of [1, 2, 3, 5, 9, 12, 15, 17]) {
    const T = load(), F = fakeContext({ failAt }), before = plain(F.state);
    T.ready(F.ctx);
    assert.throws(() => T.drawPortal(F.ctx, DOORS.slice(0, 3), EYE, { z: -4.92 }), /boom/);
    assert.deepEqual(plain(F.state), before);
    assert.deepEqual([F.live.program, F.live.arrays.size], ['house', 0]);
    const G = fakeContext({ failAt }), was = plain(G.state);
    assert.throws(() => T.drawTunnel(G.ctx, { t: 3.7, echoTextures: Array(12).fill({ tex: 'a', w: 4, h: 3 }) }, 1.6), /boom/);
    assert.deepEqual(plain(G.state), was);
    assert.deepEqual([G.live.program, G.live.arrays.size], ['house', 0]);
  }
});

await test('drawPortal: reduced motion, no stencil or no shader gives a painted arch with its cover', () => {
  for (const [context, opts] of [[fakeContext(), { reducedMotion: true }], [fakeContext({ stencilBits: 0 }), {}], [fakeContext({ compiles: false }), {}]]) {
    const T = load(), before = plain(context.state);
    T.drawPortal(context.ctx, DOORS, EYE, opts);
    assert.equal(context.draws.length, DOORS.length * 5 + 2);
    assert.equal(context.raw.length, 0);
    assert.ok(context.draws.every(d => !d.stencil));
    assert.equal(context.draws.filter(d => d.tex === 'cover').length, 1);
    assert.deepEqual(plain(context.state), before);
    assert.equal(T.debug().stencil, false);
  }
  const T = load(), F = fakeContext({ compiles: false });
  assert.equal(T.ready(F.ctx), false);
  assert.throws(() => T.drawTunnel(F.ctx, { t: 1 }, 1), /no shader/);
});

await test('drawTunnel: 12 different photos, all mirrored in the floor; missing ones leave no hole', () => {
  const T = load(), many = Array.from({ length: 12 }, (_, i) => ({ tex: 'p' + i, w: i % 3 ? 4 : 3, h: i % 3 ? 3 : 4, a: 1 }));
  const F = fakeContext(), before = plain(F.state), t = T.enterAt();
  const n = T.drawTunnel(F.ctx, { t, echoTextures: many, title: { tex: 'name', w: 1024, h: 320 } }, 1.6);
  assert.equal(n, F.raw.length);
  assert.ok(n <= 60, 'draws ' + n);
  assert.deepEqual(plain(F.state), before);
  const photos = F.raw.filter(d => d.mode === PHOTO);
  assert.equal(new Set(photos.map(d => d.tex)).size, 12);
  assert.equal(photos.length, 24);
  assert.equal(photos.filter(d => d.model[5] < 0).length, 12, 'reflections');
  for (const d of photos) {
    const w = Math.hypot(d.model[0], d.model[2]), h = Math.abs(d.model[5]);
    assert.ok(w > 1.6 && h > 1.9 || w > 2.8, `hero-sized ${w} x ${h}`);
  }
  assert.equal(F.raw.filter(d => d.mode === TITLE && d.tex === 'name').length, 1);
  const order = [...new Set(F.raw.map(d => d.mode))];
  assert.ok(order.indexOf(FLOOR) > order.indexOf(PHOTO), 'the glass lies over the reflections');
  assert.ok(F.raw.filter(d => [HALO, DUST, GATE, TITLE].includes(d.mode)).every(d => d.blend && !d.depthWrite));
  for (const echoTextures of [undefined, [], [null, false, {}, { tex: 'a', w: 0, h: 0 }, { tex: 'b', w: 4, h: 3, a: 0 }]]) {
    const G = fakeContext();
    T.drawTunnel(G.ctx, { t: 1.5, echoTextures }, 1.6);
    assert.equal(G.raw.filter(d => d.mode === PHOTO || d.mode === HALO).length, 0);
    assert.equal(G.raw.filter(d => d.mode === WALL).length, 2, 'the tunnel itself is always there');
  }
  const H = fakeContext();
  T.drawTunnel(H.ctx, { t: 1.5, echoTextures: [null, null, { tex: 'new', w: 4, h: 3, a: .4 }] }, 1.6);
  assert.ok(H.raw.filter(d => d.mode === PHOTO).every(d => d.has === .4 && d.blend), 'a photo fades in as it loads');
});

await test('veil: gathers late, covers the change of rooms, dissolves; dark and warm, never white', () => {
  const T = load(), veil = (t, extra) => {
    const F = fakeContext();
    T.drawTunnel(F.ctx, { t, ...extra }, 1.5);
    return F.raw.find(d => d.mode === VEIL)?.glow ?? 0;
  };
  assert.equal(veil(7.5), 0, 'clear for most of the way');
  assert.equal(veil(8.4), 1);
  assert.equal(veil(8.4, { veilOnly: true }), 1);
  assert.ok(veil(8.7, { veilOnly: true }) > .3 && veil(8.7, { veilOnly: true }) < .7);
  const F = fakeContext();
  assert.equal(T.drawTunnel(F.ctx, { t: 9.0, veilOnly: true }, 1), 0);
  const colours = SRC.slice(SRC.indexOf('} else if (uMode < 8.5)')).match(/mix\(vec3\(([\d., ]+)\), vec3\(([\d., ]+)\)/);
  assert.ok([colours[1], colours[2]].every(c => c.split(',').every(v => +v < .5)));
});

// ---------------------------------------------------------------- the state machine
function machine({ reduced = false, musicOn = true, arrangeGate = null, ready = true, photos = null, load: loader = null, remote = false } = {}) {
  let now = 0, timers = [], frames = [], id = 0;
  const listeners = [], log = { arrange: [], gains: [], tones: 0, say: [], resets: 0, made: [], freed: [], loads: [], requests: 0 };
  const T = load();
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
    housePhotoTunnel: { ...T, ready: () => ready, drawTunnel: (fx, state) => { log.drawn = state; } }, galleryFx: () => ({}), mul: () => 'm', translate: () => 't',
    cameraRig: { yaw: .5, setYaw() {}, resetHistory: () => log.resets++, setFovScale() {} },
    kid: {}, GZ: -5, PER_PAGE: 12, firstPerson: false, WALL_PHOTO_SIZE: 1024, PLAQUE_SERIF: 'serif', navigator: { maxTouchPoints: 0 },
    gl: { deleteTexture: x => { assert.ok(!log.freed.includes(x), 'freed once'); log.freed.push(x); } },
    paint: () => { log.made.push('title'); return 'title'; }, plural: String, depthOf: d => d || null, isPortalBlob: () => false,
    requestRemote: () => log.requests++, prompt_: {}, buttons: {},
    textureFrom: async blob => {
      log.loads.push(blob);
      if (loader) await loader(blob);
      log.made.push('tex ' + blob);
      return { tex: 'tex ' + blob, w: 4, h: 3 };
    },
    coverFrom: async blob => { log.made.push('cropped ' + blob); return { tex: 'cropped ' + blob, w: 4, h: 3 }; },
  };
  vm.createContext(env);
  const block = GALLERY.slice(GALLERY.indexOf('const FADE_MS'),
    GALLERY.indexOf('// ---------------------------------------------------------------- drawing'));
  vm.runInContext(`let switching = false, place = -1, page = 0, hallYaw = 0, items = [];
    let albums = [{ name: 'A', photos: given || Array.from({ length: 30 }, (_, i) => ({ thumb: 'p' + i })) }, { name: 'B', photos: [{ thumb: 'only' }] }];
    async function arrange(p, n) { await gate(); place = p; page = n; for (const d of items) if (d.cover) gl.deleteTexture(d.cover.tex); items = [{ type: 'door', x: 1, to: -1 }]; log(p, n); }
    ${block}`, Object.assign(env, { gate: () => arrangeGate?.promise, given: photos, log: (p, n) => log.arrange.push([p, n]) }));
  const run = code => vm.runInContext(code, env);
  const settle = async () => { for (let i = 0; i < 200; i++) await null; };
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

await test('tunnel: arch entry, commits once at 8.4 s, ends at 9.0 s, cleans up; W speeds up and S lingers', async () => {
  const M = machine();
  M.run('go(0, 0)');
  assert.equal(M.run('transition.kind'), 'tunnel');
  assert.ok(M.log.tones >= 12, 'a lush chord and arpeggio: ' + M.log.tones);
  assert.ok(M.env.prompt_.textContent.includes('跳过') && M.env.buttons.hidden);
  await M.advance(1800);
  assert.equal(M.run('galleryTransitionScene()'), false, 'still flying through the hallway');
  await M.advance(300);
  assert.equal(M.run('galleryTransitionScene()'), true);
  await M.advance(6299);
  assert.equal(M.log.arrange.length, 0);
  await M.advance(2);
  assert.deepEqual(M.log.arrange, [[0, 0]]);
  assert.equal(M.run('galleryTransitionScene()'), false);
  assert.equal(M.run('switching'), true);
  await M.advance(600);
  assert.equal(M.run('switching'), false);
  assert.equal(M.run('transition'), null);
  assert.equal(M.listeners.length, 0);
  assert.equal(M.log.resets, 1);
  assert.ok(!M.log.gains.some(([v, t]) => v === 0 && t === .08), 'the last bells ring out');
  M.run('finishTransition()');
  assert.equal(M.log.arrange.length, 1);

  // Interactive pace: holding S lingers without early commit; holding W finishes sooner.
  const S = machine();
  S.run('go(0, 0)');
  await S.advance(2000);
  S.fire('keydown', { code: 'KeyS' });
  await S.advance(8000);
  assert.equal(S.log.arrange.length, 0, 'holding S lingers on the photo without committing early');
  S.fire('keyup', { code: 'KeyS' });
  S.fire('keydown', { code: 'KeyW' });
  await S.advance(3000);
  assert.deepEqual(S.log.arrange, [[0, 0]], 'holding W accelerates cleanly to arrival');
  await S.advance(700);
  assert.equal(S.run('switching'), false);
});

for (const at of [0, 600, 3500, 8390, 8700]) {
  await test(`tunnel: skip at ${at / 1000} s commits exactly once, frees everything and consumes the event`, async () => {
    const M = machine();
    M.run('go(0, 0)');
    await M.advance(at);
    if (!at) await M.advance(0);
    assert.equal(M.fire('keydown', { repeat: true }).prevented, 0, 'key repeat is ignored');
    const event = M.fire(at === 600 ? 'pointerdown' : 'keydown', { code: 'Space' });
    assert.deepEqual([event.prevented, event.stopped], [1, 1]);
    M.run('finishTransition(); finishTransition()');
    await M.settle();
    await M.advance(10000);
    assert.deepEqual(M.log.arrange, [[0, 0]]);
    assert.equal(M.run('switching'), false);
    assert.equal(M.env.fade.style.opacity, 0, 'the page is clear again');
    assert.equal(M.listeners.length, 0);
    assert.ok(M.log.gains.some(([v, t]) => v === 0 && t === .08), '80 ms hush');
    assert.deepEqual(M.log.freed.toSorted(), M.log.made.toSorted(), 'no texture outlives the tunnel');
  });
}

await test('memories: 12 photos sampled first to last, small albums cycle, no leak over repeated visits', async () => {
  const M = machine();
  M.run("items = [{ type: 'door', x: 1, to: 0, cover: { tex: 'wall', w: 4, h: 3 } }]; go(0, 0)");
  assert.equal(M.run('transition.echo[0].tex'), 'wall', 'the hallway cover is there from the first frame');
  await M.advance(1500);
  assert.equal(M.log.loads.length, 12);
  assert.deepEqual([M.log.loads[0], M.log.loads.at(-1)], ['p0', 'p29'], 'the whole story');
  await M.advance(600);                                                // each one lights up over half a second
  M.run('galleryTransitionDraw(1.5)');
  assert.equal(new Set(M.log.drawn.echoTextures.map(m => m.tex)).size, 12, 'twelve real photos on show');
  assert.ok(M.log.drawn.echoTextures.every(m => m.a === 1) && M.log.drawn.title.tex === 'title');
  await M.advance(9000);
  assert.deepEqual(M.log.freed.toSorted(), [...M.log.made, 'wall'].toSorted());
  for (let i = 0; i < 5; i++) {
    M.log.made.length = M.log.freed.length = 0;
    M.run('place = -1; items = []; go(0, 0)');
    await M.advance(i * 1500);
    if (i < 4) { await M.advance(0); M.fire('keydown', { code: 'Space' }); }
    await M.advance(10000);
    assert.ok(M.log.made.length > 0);
    assert.deepEqual(M.log.freed.toSorted(), M.log.made.toSorted(), 'visit ' + i);
  }
  const plan = n => plain(M.run(`memoryPlan(Array.from({ length: ${n} }, (_, i) => i + 1), 12)`));
  assert.deepEqual(plan(5), [1, 2, 3, 4, 5, 1, 2, 3, 4, 5, 1, 2]);
  assert.deepEqual(plan(12), Array.from({ length: 12 }, (_, i) => i + 1));
  assert.deepEqual(plan(1), [1, false, false, 1, false, false, 1, false, false, 1, false, false]);
  assert.deepEqual(plan(2).filter(v => v !== false).length, 8);
  assert.deepEqual(plan(0).filter(Boolean), []);
});

await test('memories: slow, broken and late pictures never hold the glide, and are freed on arrival', async () => {
  let open;
  const gate = new Promise(ok => { open = ok; });
  const M = machine({ load: async blob => { if (blob === 'p0') throw new Error('broken'); if (blob !== 'p3') await gate; } });
  M.run('go(0, 0)');
  await M.advance(9000);
  assert.equal(M.run('switching'), false, 'on time without them');
  assert.deepEqual(M.log.arrange, [[0, 0]]);
  open();
  await M.settle();
  assert.deepEqual(M.log.freed.toSorted(), M.log.made.toSorted());
  assert.equal(M.log.loads.length, 4, 'and the rest is not even begun');
});

await test('memories: guests see only what has arrived, 3D photos their colour half, videos their poster', async () => {
  const M = machine({ photos: [{ _remote: true }, { _remote: true, thumb: 'here' }, { _remote: true, video: true, blob: 'film' },
    { thumb: 'deep', depth: 'tb' }, { video: true, blob: 'mov', thumb: 'poster' }, { blob: 'full' }] });
  M.run('go(0, 0)');
  await M.advance(500);
  assert.equal(M.log.requests, 0, 'nothing asked of the network');
  assert.deepEqual(M.log.made.toSorted(), ['cropped deep', 'tex full', 'tex here', 'tex poster', 'title']);
  const E = machine({ photos: [{ _remote: true }] });
  E.run('go(0, 0)');
  await E.advance(9000);
  assert.equal(E.run('switching'), false, 'an album with nothing yet still opens');
});

await test('tunnel: the hallway cover is let go before the hallway is taken down', async () => {
  let open;
  const M = machine({ load: () => new Promise(() => {}), arrangeGate: { promise: new Promise(ok => { open = ok; }) } });
  M.run("items = [{ type: 'door', x: 1, to: 0, cover: { tex: 'wall', w: 4, h: 3 } }]; go(0, 0)");
  await M.advance(8500);
  M.run('galleryTransitionDraw(1.5)');
  assert.equal(M.run('galleryTransitionScene()'), true, 'the tunnel waits for the room');
  assert.ok(M.log.drawn.t === 8.4 && !M.log.drawn.echoTextures.some(m => m && m.tex === 'wall'));
  open();
  await M.settle();
  await M.advance(700);
  assert.equal(M.run('switching'), false);
});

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
  await M.advance(9500);
  assert.deepEqual(M.log.arrange, [[-1, 0]]);
});

await test('tunnel: a slow arrange keeps input locked until it lands', async () => {
  let open;
  const gate = { promise: new Promise(ok => { open = ok; }) };
  const M = machine({ arrangeGate: gate });
  M.run('go(0, 0)');
  await M.advance(100);
  M.fire('keydown', { code: 'Space' });
  await M.advance(3000);
  assert.equal(M.run('switching'), true);
  open();
  await M.settle();
  assert.equal(M.run('switching'), false);
  assert.equal(M.log.arrange.length, 1);
});

await test('routes: a GPU without the shader fades', async () => {
  const M = machine({ ready: false });
  M.run('go(0, 0)');
  assert.equal(M.run('transition.kind'), 'fade');
  await M.advance(500);
  assert.deepEqual([M.run('switching'), M.log.made.length], [false, 0]);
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
  await Q.advance(9500);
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

await test('album rooms: benches, runner and uplights on the south side; the picture lane and the doors stay clear', () => {
  const G = GALLERY, cut = (a, b) => G.slice(G.indexOf(a), G.indexOf(b, G.indexOf(a)));
  const draws = [], lights = [], ctx = vm.createContext({ console, FRONT_Z: 6, GZ: -5, WALL: 13.2, kid: { x: 0, z: 0 }, inside: true, end: 60,
    gl: { deleted: 0, deleteBuffer() { this.deleted++; } }, createStaticBatch: items => ({ buf: {}, items }), drawBatch: b => draws.push(b), QUAD: {},
    chain: (...m) => m, translate: (...a) => a, scale: (...a) => a, rotX: a => a, getSoftPool: () => ({ m: {}, tex: {} }), addLight: (...a) => { lights.push(a); return true; } });
  vm.runInContext("'use strict'; const inRoom = () => inside, galleryEnd = () => end;\n" + cut('const BENCH_Z', 'function drawPicture(p)') + cut('function galleryBenchClamp(', '// Is the kid standing at this item?')
    + '\n;Object.assign(globalThis, { galleryBenches, gallerySconces, galleryBenchHit, galleryBenchClamp, southFloorItems, southWallItems, drawGalleryBenches, drawGallerySouth });', ctx);
  for (const end of [29.2, 36, 47.5, 60, 118]) {
    ctx.end = end;
    const benches = ctx.galleryBenches();
    assert.ok(benches.length >= 1 && benches.every(x => x - 1.3 > 13.2 + 2.4 && x + 1.3 < end - 1.2), 'clear of the way in and of the plants');
    for (let i = 1; i < benches.length; i++) assert.ok(benches[i] - benches[i - 1] > 4, 'room to walk between two');
    for (const i of [...ctx.southFloorItems(), ...ctx.southWallItems()]) {
      assert.ok([i.x, i.y, i.z, i.w, i.h, i.d].every(Number.isFinite) && Math.min(i.w, i.h, i.d) > 0 && /^#[\da-f]{6}$/.test(i.color));
      assert.ok(i.z - i.d / 2 >= 1.89 && i.x - i.w / 2 >= 13.19 && i.x + i.w / 2 <= end + .01, 'on the south side, inside the room');
    }
    // Every place on the picture side is free, and the whole room can be walked round every bench.
    for (let x = 13.8; x <= end - .5; x += .1) for (const z of [-4.2, -1.3, 0, 1.5, 3.4, 4.9]) assert.ok(!ctx.galleryBenchHit(x, z), `${x.toFixed(1)}, ${z}`);
    for (const b of benches) {
      assert.ok(ctx.galleryBenchHit(b, 4.1));
      for (const [ox, oz, x, z, wx, wz] of [[b, 3.4, b, 3.7, b, 3.4], [b, 3.4, b + .1, 3.7, b + .1, 3.4], [b - 1.4, 4.1, b - 1.2, 4.1, b - 1.4, 4.1]]) {
        Object.assign(ctx.kid, { x, z });
        assert.equal(ctx.galleryBenchClamp(ox, oz), true);
        assert.ok(Math.hypot(ctx.kid.x - wx, ctx.kid.z - wz) < 1e-9, 'stops, or slides along');
      }
      Object.assign(ctx.kid, { x: b, z: 4.6 });
      assert.equal(ctx.galleryBenchClamp(b, 4.1), false, 'whoever is inside may walk out');
    }
  }
  ctx.drawGalleryBenches(); ctx.drawGallerySouth(); ctx.drawGalleryBenches(); ctx.drawGallerySouth();
  assert.equal(new Set(draws).size, 2, 'built once a room');
  assert.equal(lights.length, 2 * 3 * ctx.gallerySconces().length);
  ctx.end = 40; ctx.drawGalleryBenches();
  assert.equal(ctx.gl.deleted, 1, 'the old one is freed');
  ctx.inside = false;
  assert.deepEqual(plain(ctx.galleryBenches()), [], 'nothing in the hallway');
  assert.match(read('view.js'), /tagged\('gallery-south'[\s\S]{0,160}inRoom\(\)[^\n]*drawGallerySouth\(\)/);
  assert.match(read('room.js'), /galleryRailClamp\(oldX, oldZ\);\s*if \(typeof galleryBenchClamp === 'function'\) galleryBenchClamp\(oldX, oldZ\);/);
});

console.log(`photo-tunnel-test: ${passed} passed`);
