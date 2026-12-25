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
const [WALL, RIB, FLOOR, PHOTO, HALO, TITLE, DUST, GATE, VEIL, SHADE, RIBBON, SPARKS, BURST] = Array.from({ length: 13 }, (_, i) => i);
const ADDED = [HALO, DUST, GATE, RIBBON, SPARKS, BURST];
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
  assert.deepEqual(Object.keys(T).sort(), ['ARCH', 'LOOK', 'SLOTS', 'TIMING', 'approachAt', 'cameraAt', 'debug', 'drawLift', 'drawPortal',
    'drawTunnel', 'enterAt', 'leadAt', 'photoPose', 'ready', 'rideAt', 'ringFaces', 'stageAt', 'startFrom', 'titleAt', 'wakeAt', 'wokenAt']);
  for (const bad of [/\bdocument\b/, /\bwindow\./, /localStorage/, /fetch\s*\(/, /WebSocket/, /\beval\b/, /\bFunction\(/,
    /setTimeout|setInterval|requestAnimationFrame/, /AudioContext|\bAudio\b/, /addEventListener/, /deleteTexture/, /innerHTML/]) {
    assert.doesNotMatch(SRC, bad);
  }
  assert.equal(T.drawPortal(null, [], { x: 0, z: 0 }), 0);
  assert.equal(T.drawTunnel(null, { t: 0 }, 1), 0);
  assert.equal(T.ready(null), false);
  const G = GALLERY.match(/const GLIDES = [^;]+;/)[0];
  assert.ok(G.includes(`commitAt: ${T.TIMING.commit * 1000}, duration: ${T.TIMING.end * 1000}`), 'gallery.js keeps the same time');
  assert.deepEqual([T.TIMING.commit, T.TIMING.end, T.SLOTS], [32, 33.5, 12], 'half a minute for twelve memories');
  const each = T.TIMING.commit / T.SLOTS;
  assert.ok(each >= 2.6 && each <= 2.8, `${each} s for each memory`);
  assert.deepEqual(plain(T.LOOK), { yaw: 1, pitch: .38, homeS: 2.5 });
  assert.ok(Object.isFrozen(T.LOOK));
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
    assert.ok(speed < 1.3, 'a stroll, never a rush: ' + speed);
    assert.ok(Math.hypot(c.forward.x - last.forward.x, c.forward.z - last.forward.z) < .001, 'turns smoothly');
    assert.ok(Math.abs(c.roll - last.roll) < .0005);
    assert.ok(c.eye.y > 1.5 && c.eye.y < 2);
    roll = Math.max(roll, Math.abs(c.roll));
    last = c;
  }
  assert.ok(roll > .02 && roll < 6 * Math.PI / 180, 'subtle banking');
  assert.ok([...T.cameraAt(NaN, 0).viewProj].every(Number.isFinite));
});

await test('free look: +-1.0 to the sides, +-0.38 up and down, kept as it is left, home in the last 2.5 s', () => {
  const T = load(), end = T.TIMING.commit, heading = c => Math.atan2(c.forward.x, -c.forward.z), rise = c => Math.asin(c.forward.y);
  for (const from of [undefined, T.startFrom(1.05)]) for (const t of [5, 12, 20, 29]) {
    const ahead = T.cameraAt(t, 1.6, from);
    for (const [yaw, pitch, y, p] of [[.6, .2, .6, .2], [-.6, -.2, -.6, -.2], [9, 9, 1, .38], [-9, -9, -1, -.38], [NaN, undefined, 0, 0]]) {
      const c = T.cameraAt(t, 1.6, from, yaw, pitch);
      assert.ok(Math.abs(heading(c) - heading(ahead) - y) < 1e-6 && Math.abs(rise(c) - rise(ahead) - p) < 1e-6, `${t}: ${yaw}, ${pitch}`);
      assert.deepEqual([c.lookYaw, c.lookPitch], [y, p]);
      assert.deepEqual([plain(c.eye), c.s], [plain(ahead.eye), ahead.s], 'the head turns, the way stays');
      assert.ok([...c.viewProj].every(Number.isFinite));
    }
  }
  let last = 1;
  for (let t = end - 2.5; t <= end; t += .02) {
    const c = T.cameraAt(t, 1.6, undefined, 1, .38);
    assert.ok(c.lookYaw <= last + 1e-9 && last - c.lookYaw < .025, 'eased, never snapped');
    assert.ok(Math.abs(c.lookPitch / .38 - c.lookYaw) < 1e-9);
    last = c.lookYaw;
  }
  assert.equal(T.cameraAt(end, 1.6, undefined, 1, .38).lookYaw, 0, 'the album is met looking straight ahead');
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
  // Whoever looks about during the dive keeps that gaze through the cut.
  const p = T.approachAt(at, cam, door, 1.6, undefined, .7, -.2), q = T.cameraAt(at, 1.6, undefined, .7, -.2);
  for (const k of ['x', 'y', 'z']) assert.ok(Math.abs(p.forward[k] - q.forward[k]) < 1e-9);
  T.approachAt(0, cam, door, 1.6, undefined, .7, -.2).view.forEach((v, i) => assert.ok(Math.abs(v - view[i]) < 1e-5));
  assert.deepEqual([T.startFrom(9), T.startFrom(.1), T.startFrom(NaN)], [-3.6, -.8, -3.6]);
});

await test('photoPose: each memory waits on the centre line, flies out in a rising arc and settles at its side, readable all the way', () => {
  const T = load(), dt = .02;
  for (let i = 0; i < T.SLOTS; i++) {
    const side = i % 2 ? 1 : -1;
    let read = 0, woke = null, settled = null, top = 0, big = 0, small = 9, last = null, wake = 0;
    for (let t = 0; t < T.TIMING.commit; t += dt) {
      const c = T.cameraAt(t, 1.6), eye = [c.eye.x, c.eye.y, c.eye.z], p = T.photoPose(i, eye, t, 1, c.s);
      assert.ok([...p.p, ...p.n, ...p.r, ...p.u, p.wake, p.scale].every(Number.isFinite));
      for (const [a, b] of [[p.n, p.r], [p.r, p.u], [p.u, p.n]]) assert.ok(Math.abs(a.reduce((n, v, k) => n + v * b[k], 0)) < 1e-9, 'a true frame');
      assert.ok(p.wake >= wake - 1e-9, 'never flies back'); wake = p.wake;
      if (last) assert.ok(Math.hypot(...p.p.map((v, k) => v - last[k])) / dt < 3.2, `memory ${i} never darts`);
      last = p.p;
      if (woke === null && p.wake > .02) woke = p.own - c.s;
      if (settled === null && p.wake > .98) settled = p.own - c.s;
      top = Math.max(top, p.p[1]); big = Math.max(big, p.scale); small = Math.min(small, p.scale);
      if (p.s - c.s < 1.5) continue;                                  // passing by
      const to = eye.map((v, k) => v - p.p[k]), d = Math.hypot(...to), facing = to.reduce((a, v, k) => a + v * p.n[k], 0) / d;
      if (d < 9) assert.ok(facing > .9, `memory ${i} at ${t}: ${facing}`);
      assert.ok(Math.hypot(to[0], to[2]) > 2.3, 'never in the face');
      if (d < 9 && T.stageAt(i, c.s) > .5) read += dt;
    }
    assert.ok(read > 5, `memory ${i} readable for ${read} s`);
    if (i > 0) assert.ok(woke < 7.5 && woke > 6.6 && settled > 2.4 && settled < 3.3, `wakes ${woke} m ahead, rests at ${settled} m`);
    assert.ok(small < .65 && big > 1.0 && big < 1.1, 'blooms from small to full size');
    const rest = T.photoPose(i, [0, 1.7, 0], 0, 1, 99), wait = T.photoPose(i, [0, 1.7, 0], 0, 1, -99);
    assert.ok(top > rest.p[1] + .1 && rest.p[1] > wait.p[1] + .15, 'rises, crests, and settles higher than it waited');
    // Measured against the tunnel itself: the centre line before, its own wall after.
    const centre = [T.photoPose(i, [0, 1.7, 0], 0, 1, -99).path[0], rest.path[3]];
    assert.ok(Math.hypot(wait.p[0] - centre[0][0], wait.p[2] - centre[0][2]) < 1e-6 && Math.hypot(rest.p[0] - centre[1][0], rest.p[2] - centre[1][2]) < 1e-6);
    let near = null;
    for (let t = 0; t <= T.TIMING.commit; t += .01) { const c = T.cameraAt(t, 1.6); if (!near || Math.abs(c.s - wait.s) < Math.abs(near.s - wait.s)) near = c; }
    if (Math.abs(near.s - wait.s) < .02) assert.ok(Math.hypot(near.eye.x - wait.p[0], near.eye.z - wait.p[2]) < .03, 'waits exactly on the traveller\'s line');
    near = null;
    for (let t = 0; t <= T.TIMING.commit; t += .01) { const c = T.cameraAt(t, 1.6); if (!near || Math.abs(c.s - rest.s) < Math.abs(near.s - rest.s)) near = c; }
    if (Math.abs(near.s - rest.s) < .02) {
      const f = near.forward, k = Math.hypot(f.x, f.z), off = ((rest.p[0] - near.eye.x) * -f.z + (rest.p[2] - near.eye.z) * f.x) / k;
      assert.ok(off * side > 1.8 && off * side < 2.3, `memory ${i} hangs on its own side: ${off}`);
    }
  }
  assert.ok(Math.abs(T.photoPose(0, [0, 1.7, 3], 0, 0).p[0]) < .1, 'the cover waits in the middle of the arch');
});

await test('staging: one memory waits at a time, they wake one after another, and each rings once', () => {
  const T = load(), woken = [];
  for (let t = 0; t <= T.TIMING.commit; t += .02) {
    const { s } = T.cameraAt(t, 1.6), waiting = [];
    for (let i = 0; i < T.SLOTS; i++) {
      const stage = T.stageAt(i, s), wake = T.wakeAt(i, s);
      assert.ok(stage >= 0 && stage <= 1 && wake >= 0 && wake <= 1);
      if (stage > .25 && wake < .05) waiting.push(i);
      if (i && wake > .02) assert.ok(stage > .95, 'fully there before it moves');
      if (i) assert.ok(wake <= T.wakeAt(i - 1, s) + 1e-9, 'in order');
    }
    assert.ok(waiting.length <= 1, `at ${t} s: ${waiting} wait together`);
    const n = T.wokenAt(t);
    if (n !== (woken.length || 0)) { assert.equal(n, woken.length + 1, 'one at a time'); woken.push(t); }
  }
  assert.equal(woken.length, 12);
  for (let i = 1; i < 12; i++) assert.ok(woken[i] - woken[i - 1] > 1.8 && woken[i] - woken[i - 1] < 3, `${woken[i] - woken[i - 1]} s between memories`);
  assert.equal(T.stageAt(0, -99), 1, 'the cover is on show from the hallway');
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
  const hung = F.raw.find(d => d.mode === PHOTO && d.model[5] > 0);
  assert.ok(Math.abs(hung.model[12]) < .1 && hung.model[13] > 1.3 && hung.model[13] < 1.8, 'the cover hovers in the middle of its arch');
  assert.ok(!F.raw.some(d => [RIBBON, SPARKS].includes(d.mode)), 'asleep: no trail yet');
  assert.ok(F.raw.filter(d => d.ref === 1).length <= 16, 'draws for each door');
  assert.equal(F.draws.filter(d => !d.stencil).length, 5, 'the far door is painted');
  assert.equal(T.debug().previews, 5);
  assert.ok(Math.abs(F.raw[0].eye[1] - 1.7) < 1e-4 && Math.abs(F.raw[0].eye[2] - 7.92) < 1e-4, 'eye found from the projection');
  const made = F.live.made, compiled = F.live.compiled;
  for (let i = 0; i < 20; i++) T.drawPortal(F.ctx, DOORS, EYE, { z: -4.92 });
  assert.deepEqual([F.live.made, F.live.compiled], [made, compiled], 'nothing is made again');
});

await test('drawPortal / drawTunnel: state and program restored at whichever draw throws', () => {
  for (const failAt of [1, 2, 3, 5, 9, 12, 15, 17, 20, 24]) {
    const T = load(), F = fakeContext({ failAt }), before = plain(F.state);
    T.ready(F.ctx);
    assert.throws(() => T.drawPortal(F.ctx, DOORS.slice(0, 3), EYE, { z: -4.92 }), /boom/);
    assert.deepEqual(plain(F.state), before);
    assert.deepEqual([F.live.program, F.live.arrays.size], ['house', 0]);
    const G = fakeContext({ failAt }), was = plain(G.state);
    assert.throws(() => T.drawTunnel(G.ctx, { t: 12, echoTextures: Array(12).fill({ tex: 'a', w: 4, h: 3 }) }, 1.6), /boom/);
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
  const seen = new Set(), flown = new Set();
  let most = 0, together = 0;
  const F = fakeContext(), before = plain(F.state);
  T.ready(F.ctx);
  const { made, compiled } = F.live;
  for (let t = T.enterAt(); t < T.TIMING.commit; t += .1) {
    F.raw.length = 0;
    const n = T.drawTunnel(F.ctx, { t, lookYaw: Math.sin(t), lookPitch: .2, echoTextures: many, title: { tex: 'name', w: 1024, h: 320 } }, 1.6);
    assert.equal(n, F.raw.length);
    assert.deepEqual(plain(F.state), before);
    most = Math.max(most, n);
    const photos = F.raw.filter(d => d.mode === PHOTO), above = photos.filter(d => d.model[5] > 0), below = photos.filter(d => d.model[5] < 0);
    assert.deepEqual(above.map(d => d.tex), below.map(d => d.tex), 'every one has its reflection');
    assert.equal(T.debug().photos, above.length);
    together = Math.max(together, above.length);
    above.forEach((d, i) => {
      seen.add(d.tex);
      const w = Math.hypot(d.model[0], d.model[1], d.model[2]), h = Math.hypot(d.model[4], d.model[5], d.model[6]);
      assert.ok(w > 1 && h > 1.2 || w > 1.7 && h > 1.2, `${d.tex}: ${w} x ${h}`);
      assert.ok(d.depthWrite, 'photos stand in the depth buffer');
      for (let k = 0; k < 16; k++) if (k % 4 !== 1) assert.ok(Math.abs(d.model[k] - below[i].model[k]) < 1e-5); else assert.ok(Math.abs(d.model[k] + below[i].model[k]) < 1e-5);
    });
    for (const mode of [RIBBON, SPARKS]) {
      const drawn = F.raw.filter(d => d.mode === mode);
      assert.equal(drawn.filter(d => d.model[5] > 0).length, drawn.filter(d => d.model[5] < 0).length, 'stardust is mirrored too');
      if (drawn.length) flown.add(mode);
    }
    // The glass lies over the mirrored world, and no light is ever laid over a picture.
    const glass = F.raw.findIndex(d => d.mode === FLOOR), first = F.raw.findIndex(d => d.mode === PHOTO && d.model[5] > 0);
    assert.ok(F.raw.every((d, i) => d.mode !== PHOTO || (d.model[5] < 0) === (i < glass)));
    if (first >= 0) assert.ok(F.raw.every((d, i) => ![HALO, BURST, RIBBON, SPARKS].includes(d.mode) || i < first));
    assert.ok(F.raw.filter(d => [...ADDED, TITLE].includes(d.mode)).every(d => d.blend && !d.depthWrite), 'light never writes depth');
  }
  assert.deepEqual([F.live.made, F.live.compiled], [made, compiled], 'nothing is built on the way');
  assert.equal(seen.size, 12, 'the whole story, one after another');
  assert.deepEqual([...flown].sort(), [RIBBON, SPARKS]);
  assert.ok(together >= 3 && together <= 6, `${together} photos at once, with those just passed`);
  assert.ok(most <= 60, 'draws ' + most);
  const N = fakeContext();
  T.drawTunnel(N.ctx, { t: 6, title: { tex: 'name', w: 1024, h: 320 } }, 1.6);
  assert.equal(N.raw.filter(d => d.mode === TITLE && d.tex === 'name').length, 1);
  for (const echoTextures of [undefined, [], [null, false, {}, { tex: 'a', w: 0, h: 0 }, { tex: 'b', w: 4, h: 3, a: 0 }]]) {
    const G = fakeContext();
    T.drawTunnel(G.ctx, { t: 9, echoTextures }, 1.6);
    assert.equal(G.raw.filter(d => d.mode === PHOTO || d.mode === HALO).length, 0);
    assert.equal(G.raw.filter(d => d.mode === WALL).length, 2, 'the tunnel itself is always there');
  }
  const H = fakeContext();
  T.drawTunnel(H.ctx, { t: 9, echoTextures: [null, null, { tex: 'new', w: 4, h: 3, a: .4 }] }, 1.6);
  const faint = H.raw.filter(d => d.mode === PHOTO);
  assert.ok(faint.length === 2 && faint.every(d => Math.abs(d.has - .4) < .01 && d.blend), 'a photo fades in as it loads');
});

await test('veil: gathers late, covers the change of rooms, dissolves; dark and warm, never white', () => {
  const T = load(), veil = (t, extra) => {
    const F = fakeContext();
    T.drawTunnel(F.ctx, { t, ...extra }, 1.5);
    return F.raw.find(d => d.mode === VEIL)?.glow ?? 0;
  };
  assert.equal(veil(30.5), 0, 'clear for most of the way');
  assert.equal(veil(32), 1);
  assert.equal(veil(32, { veilOnly: true }), 1);
  assert.ok(veil(32.75, { veilOnly: true }) > .3 && veil(32.75, { veilOnly: true }) < .7);
  const F = fakeContext();
  assert.equal(T.drawTunnel(F.ctx, { t: 33.5, veilOnly: true }, 1), 0);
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

await test('tunnel: arch entry, commits once at 32 s, ends at 33.5 s, cleans up; W speeds up and S lingers', async () => {
  const M = machine();
  M.run('go(0, 0)');
  assert.equal(M.run('transition.kind'), 'tunnel');
  assert.ok(M.log.tones >= 12, 'a lush chord and arpeggio: ' + M.log.tones);
  assert.equal(M.env.prompt_.textContent, '移动鼠标 / A D 环顾 · W 加速 · S 驻足细看 · Enter 跳过');
  assert.ok(M.env.buttons.hidden);
  await M.advance(4300);
  assert.equal(M.run('galleryTransitionScene()'), false, 'still flying through the hallway');
  await M.advance(200);
  assert.equal(M.run('galleryTransitionScene()'), true);
  await M.advance(27499);
  assert.equal(M.log.arrange.length, 0);
  await M.advance(2);
  assert.deepEqual(M.log.arrange, [[0, 0]]);
  assert.equal(M.run('galleryTransitionScene()'), false);
  assert.equal(M.run('switching'), true);
  await M.advance(1498);
  assert.equal(M.run('switching'), true, 'the veil is still lifting');
  await M.advance(2);
  assert.equal(M.run('switching'), false);
  assert.equal(M.run('transition'), null);
  assert.equal(M.listeners.length, 0);
  assert.equal(M.log.resets, 1);
  assert.ok(!M.log.gains.some(([v, t]) => v === 0 && t === .08), 'the last bells ring out');
  M.run('finishTransition()');
  assert.equal(M.log.arrange.length, 1);

  // Interactive pace: holding S all but stands still; holding W arrives at 2.8 times the speed.
  for (const [slow, fast] of [['KeyS', 'KeyW'], ['ArrowDown', 'ArrowUp']]) {
    const S = machine();
    S.run('go(0, 0)');
    await S.advance(10000);
    S.fire('keydown', { code: slow });
    const before = S.run('stepGlide(transition)');
    await S.advance(20000);
    assert.ok(Math.abs(S.run('stepGlide(transition)') - before - 800) < 2, '0.04 of the pace');
    await S.advance(40000);
    assert.equal(S.log.arrange.length, 0, 'lingers on the photo for as long as one likes');
    S.fire('keyup', { code: slow });
    assert.equal(S.run('transition.speed'), 1);
    S.fire('keydown', { code: fast });
    const left = (32000 - S.run('stepGlide(transition)')) / 2.8;
    await S.advance(left - 5);
    assert.equal(S.log.arrange.length, 0);
    await S.advance(10);
    assert.deepEqual(S.log.arrange, [[0, 0]], 'holding W accelerates cleanly to arrival');
    await S.advance(1600);
    assert.equal(S.run('switching'), false);
  }
  // Both held: the last one pressed wins, and letting go of it gives the other back.
  const B = machine();
  B.run('go(0, 0)');
  await B.advance(1000);
  B.fire('keydown', { code: 'KeyS' }); B.fire('keydown', { code: 'KeyW' });
  assert.equal(B.run('transition.speed'), 2.8);
  B.fire('keyup', { code: 'KeyW' });
  assert.equal(B.run('transition.speed'), .04);
  B.fire('blur');
  assert.equal(B.run('transition.speed'), 1, 'keys are let go when the window loses them');
});

await test('free look: locked mouse, bare pointer, drag and A / D all turn the head, and none of them skips', async () => {
  const look = M => { M.run('galleryTransitionDraw(1.5)'); return [M.run('transition.lookYaw'), M.run('transition.lookPitch')]; };
  const ride = async (setup = () => {}) => { const M = machine(); setup(M); M.run('go(0, 0)'); await M.advance(6000); return M; };
  // home.js hands the locked mouse's movement over; right and up are positive, 0.0025 rad a pixel.
  let M = await ride();
  look(M);
  assert.equal(M.run('galleryTransitionLook(100, -40)'), true);
  assert.deepEqual([M.run('transition.aimYaw'), M.run('transition.aimPitch')].map(v => +v.toFixed(6)), [.25, .1]);
  look(M); await M.advance(16);
  const [soon] = look(M);
  assert.ok(soon > 0 && soon < .1, 'the eye follows softly');
  for (let i = 0; i < 60; i++) { await M.advance(16); look(M); }
  assert.ok(Math.abs(look(M)[0] - .25) < .001 && Math.abs(look(M)[1] - .1) < .001);
  await M.advance(5000);
  assert.ok(Math.abs(look(M)[0] - .25) < .001, 'and stays where it was turned');
  assert.ok(Math.abs(M.log.drawn.lookYaw - .25) < .001 && Math.abs(M.log.drawn.lookPitch - .1) < .001, 'the tunnel is drawn with it');
  M.run('galleryTransitionLook(1e6, 1e6)');
  assert.deepEqual([M.run('transition.aimYaw'), M.run('transition.aimPitch')], [1, -.38], 'within the limits');
  M.run('galleryTransitionLook(NaN, 3)');
  assert.equal(M.run('transition.aimYaw'), 1);
  // A bare pointer, never pressed.
  M = await ride();
  M.fire('pointermove', { pointerId: 1, pointerType: 'mouse', clientX: 300, clientY: 300 });
  assert.equal(M.run('transition.aimYaw'), 0, 'where the pointer happens to be means nothing');
  M.fire('pointermove', { pointerId: 1, pointerType: 'mouse', clientX: 400, clientY: 260 });
  assert.deepEqual([M.run('transition.aimYaw'), M.run('transition.aimPitch')].map(v => +v.toFixed(6)), [.25, .1]);
  // While locked those events are home.js's alone.
  M = await ride(m => { m.env.window.houseLook = { locked: () => true }; });
  M.fire('pointermove', { pointerId: 1, pointerType: 'mouse', clientX: 0, clientY: 0 });
  M.fire('pointermove', { pointerId: 1, pointerType: 'mouse', clientX: 400, clientY: 0 });
  assert.equal(M.run('transition.aimYaw'), 0, 'never counted twice');
  // A drag, by mouse or finger.
  for (const pointerType of ['mouse', 'touch']) {
    M = await ride();
    const down = M.fire('pointerdown', { pointerId: 4, pointerType, clientX: 200, clientY: 200 });
    assert.deepEqual([down.prevented, down.stopped], [1, 1]);
    M.fire('pointermove', { pointerId: 9, pointerType, clientX: 900, clientY: 200 });
    assert.equal(M.run('transition.aimYaw'), 0, 'another finger is not this one');
    M.fire('pointermove', { pointerId: 4, pointerType, clientX: 300, clientY: 200 });
    assert.ok(M.run('transition.aimYaw') > .2);
    M.fire('pointermove', { pointerId: 4, pointerType, clientX: 200, clientY: 200 });
    M.fire('pointerup', { pointerId: 4, pointerType, clientX: 200, clientY: 200 });
    await M.advance(100);
    assert.equal(M.log.arrange.length, 0, 'a drag that comes back to where it began is still a drag');
    assert.equal(M.run('transition.finishing'), false);
  }
  // A / D and the arrows.
  for (const [code, sign] of [['KeyA', -1], ['ArrowLeft', -1], ['KeyD', 1], ['ArrowRight', 1]]) {
    M = await ride();
    const e = M.fire('keydown', { code });
    assert.deepEqual([e.prevented, e.stopped], [1, 1], 'the kid does not walk behind the tunnel');
    for (let i = 0; i < 40; i++) { await M.advance(16); look(M); }
    const [yaw] = look(M);
    assert.ok(yaw * sign > .3 && Math.abs(yaw) < .7, `${code}: ${yaw}`);
    assert.equal(M.run('transition.speed'), 1, 'turning does not change the pace');
    M.fire('keyup', { code });
    for (let i = 0; i < 60; i++) { await M.advance(16); look(M); }
    const [kept] = look(M);
    await M.advance(3000);
    assert.ok(kept * sign > yaw * sign && Math.abs(look(M)[0] - kept) < .001, 'kept as it is left');
    assert.equal(M.log.arrange.length, 0, code + ' never skips');
  }
  // Nothing to look around in: home.js turns the camera as ever.
  M = machine();
  assert.equal(M.run('galleryTransitionLook(5, 5)'), false);
  M.run('place = 0; go(0, 1)');
  assert.equal(M.run('galleryTransitionLook(5, 5)'), false, 'nor in the lift');
  assert.match(read('home.js'), /galleryTransitionLook\(dx, ?dy\)\) return;/);
});

await test('skip: only Enter and a double tap on a touch screen; Space, Esc, T, clicks and drags never', async () => {
  const ride = async () => { const M = machine(); M.run('go(0, 0)'); await M.advance(3000); return M; };
  const tap = async (M, type = 'touch', wobble = 0, ms = 80) => {
    M.fire('pointerdown', { pointerId: 1, pointerType: type, clientX: 50, clientY: 50 });
    await M.advance(ms);
    M.fire('pointerup', { pointerId: 1, pointerType: type, clientX: 50 + wobble, clientY: 50 });
    await M.advance(50);
  };
  for (const [type, wobble, ms] of [['mouse', 0, 80], ['mouse', 40, 80], ['mouse', 0, 900], ['pen', 0, 80]]) {
    const M = await ride();
    await tap(M, type, wobble, ms);
    await tap(M, type, wobble, ms);
    assert.equal(M.log.arrange.length, 0, `${type} ${wobble} px, ${ms} ms`);
  }
  let M = await ride();
  await tap(M);
  assert.equal(M.log.arrange.length, 0, 'one tap only looks');
  await M.advance(600);
  await tap(M);
  assert.equal(M.log.arrange.length, 0, 'two slow taps are not a double tap');
  await tap(M);
  assert.equal(M.log.arrange.length, 1, 'a double tap leaves');
  for (const code of ['Enter', 'NumpadEnter']) {
    M = await ride();
    M.fire('keydown', { code });
    await M.advance(10);
    assert.deepEqual(M.log.arrange, [[0, 0]], code);
  }
  M = await ride();
  for (const code of ['Space', 'Escape', 'KeyM', 'KeyE', 'KeyV', 'Digit1']) assert.deepEqual([M.fire('keydown', { code }).prevented, M.log.arrange.length], [1, 0], code + ' opens nothing over the ride');
  const talk = M.fire('keydown', { code: 'KeyT' });
  assert.deepEqual([talk.prevented, talk.stopped], [0, 0], 'push-to-talk goes through');
  assert.equal(M.fire('keyup', { code: 'KeyT' }).stopped, 0);
  assert.equal(M.fire('keydown', { code: 'KeyS', metaKey: true }).prevented, 0, 'the system keeps its shortcuts');
  // Over an open Esc menu every click is the menu's.
  M.env.window.houseImmersion = { hubOpen: true };
  assert.equal(M.fire('pointerdown', { pointerId: 1, clientX: 5, clientY: 5 }).prevented, 0);
  // Esc while the mouse is locked arrives through immersion.js: the ride goes on.
  assert.equal(M.run('typeof galleryTransitionRiding().then'), 'function');
  await M.advance(10);
  assert.equal(M.log.arrange.length, 0);
});

await test('hint: the first three rides only, gone after five seconds; later rides leave the prompt empty', async () => {
  const M = machine(), kept = new Map();
  M.env.localStorage = { getItem: k => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) };
  const hint = '移动鼠标 / A D 环顾 · W 加速 · S 驻足细看 · Enter 跳过';
  for (let visit = 1; visit <= 5; visit++) {
    M.env.prompt_.textContent = 'stale';
    M.log.made.length = M.log.freed.length = 0;              // texture names repeat from visit to visit
    M.run('place = -1; items = []; go(0, 0)');
    assert.equal(M.env.prompt_.textContent, visit <= 3 ? hint : '', 'visit ' + visit);
    await M.advance(4999);
    assert.equal(M.env.prompt_.textContent, visit <= 3 ? hint : '');
    await M.advance(700);
    assert.equal(M.env.prompt_.textContent, '');
    await M.advance(30000);
  }
  assert.equal(kept.get('house-tunnel-hint-count'), '5');
});

for (const at of [0, 600, 14000, 31990, 32700]) {
  await test(`tunnel: skip at ${at / 1000} s commits exactly once, frees everything and consumes the event`, async () => {
    const M = machine();
    M.run('go(0, 0)');
    await M.advance(at);
    if (!at) await M.advance(0);
    assert.equal(M.fire('keydown', { repeat: true }).prevented, 0, 'key repeat is ignored');
    const spot = { pointerId: 1, pointerType: 'touch', clientX: 10, clientY: 10 };
    if (at === 600) { M.fire('pointerdown', spot); M.fire('pointerup', spot); M.fire('pointerdown', spot); }
    const event = at === 600 ? M.fire('pointerup', spot) : M.fire('keydown', { code: 'Enter' });
    assert.deepEqual([event.prevented, event.stopped], [1, 1]);
    M.run('finishTransition(); finishTransition()');
    await M.settle();
    await M.advance(40000);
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
  await M.advance(3500);                                               // past the arch; each one has lit up
  M.run('galleryTransitionDraw(1.5)');
  assert.equal(new Set(M.log.drawn.echoTextures.map(m => m.tex)).size, 12, 'twelve real photos on show');
  assert.ok(M.log.drawn.echoTextures.every(m => m.a === 1) && M.log.drawn.title.tex === 'title');
  await M.advance(34000);
  assert.deepEqual(M.log.freed.toSorted(), [...M.log.made, 'wall'].toSorted());
  for (let i = 0; i < 5; i++) {
    M.log.made.length = M.log.freed.length = 0;
    M.run('place = -1; items = []; go(0, 0)');
    await M.advance(i * 6000);
    if (i < 4) { await M.advance(0); M.fire('keydown', { code: 'Enter' }); }
    await M.advance(34000);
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
  await M.advance(33500);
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
  await E.advance(33500);
  assert.equal(E.run('switching'), false, 'an album with nothing yet still opens');
});

await test('tunnel: the hallway cover is let go before the hallway is taken down', async () => {
  let open;
  const M = machine({ load: () => new Promise(() => {}), arrangeGate: { promise: new Promise(ok => { open = ok; }) } });
  M.run("items = [{ type: 'door', x: 1, to: 0, cover: { tex: 'wall', w: 4, h: 3 } }]; go(0, 0)");
  await M.advance(32100);
  M.run('galleryTransitionDraw(1.5)');
  assert.equal(M.run('galleryTransitionScene()'), true, 'the tunnel waits for the room');
  assert.ok(M.log.drawn.t === 32 && !M.log.drawn.echoTextures.some(m => m && m.tex === 'wall'));
  open();
  await M.settle();
  await M.advance(1500);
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
  await M.advance(34000);
  assert.deepEqual(M.log.arrange, [[-1, 0]]);
});

await test('tunnel: a slow arrange keeps input locked until it lands', async () => {
  let open;
  const gate = { promise: new Promise(ok => { open = ok; }) };
  const M = machine({ arrangeGate: gate });
  M.run('go(0, 0)');
  await M.advance(100);
  M.fire('keydown', { code: 'Enter' });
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
  await Q.advance(34000);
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

// ---------------------------------------------------------------- the corridor: doors on both walls
// The real gallery.js (all but its last part, the file pickers and the start) with a recording renderer.
const MATRICES = (() => {
  const c = vm.createContext({}), room = read('room.js');
  vm.runInContext(room.slice(room.indexOf('const rotY ='), room.indexOf('\n', room.indexOf('const rotY ='))) + '\nthis.rotY = rotY;', c);
  const mul = (a, b) => { const o = new Float32Array(16); for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) for (let k = 0; k < 4; k++) o[j * 4 + i] += a[k * 4 + i] * b[j * 4 + k]; return o; };
  const C = Math.cos, S = Math.sin;
  return { mul, chain: (...m) => m.reduce(mul), rotY: c.rotY, rotX: a => new Float32Array([1, 0, 0, 0, 0, C(a), S(a), 0, 0, -S(a), C(a), 0, 0, 0, 0, 1]),
    translate: (x, y, z) => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]), scale: (x, y, z) => new Float32Array([x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1]) };
})();
const album = name => ({ name, photos: [{ name: name + '.jpg', thumb: 'thumb' }], typed: {}, wall: {} });
function corridor(count, { remote = false, first = false, hidden = [] } = {}) {
  const log = { boxes: [], signs: [], quads: [], batches: [], lights: [], portals: [], said: [], freed: 0 };
  let group = '', now = 5000;
  const node = () => ({ style: {}, children: [], dataset: {}, classList: { add() {}, remove() {}, toggle() {} }, addEventListener() {}, removeEventListener() {}, setAttribute() {}, append() {}, blur() {} });
  const nodes = {};
  const env = { console: { warn() {}, error: e => { throw e; }, log() {} }, ...MATRICES, HALF_W: 12, FRONT_Z: 6, log, performance: { now: () => now }, clock: 5,
    paint: (w, h) => ({ paint: [w, h] }), label() {}, reducedMotion: () => true, firstPerson: first, scene: '', confirm: () => true, clearKeys() {}, world: {},
    gl: { deleteTexture() {}, deleteBuffer() { log.freed++; }, getParameter: () => 4096 }, QUAD: 'quad', CUBE: 'cube',
    document: { getElementById: id => (nodes[id] ??= node()), createElement: node, body: node() }, localStorage: { getItem: () => null, setItem() {} },
    Audio: class { addEventListener() {} pause() {} play() { return Promise.resolve(); } }, setTimeout: (fn, ms = 0) => setImmediate(() => { now += ms; fn(); }), clearTimeout: clearImmediate, requestAnimationFrame() {}, navigator: { maxTouchPoints: 0 },
    kid: { x: 18, z: 0, face: 0 }, cameraRig: { yaw: 0, setYaw(v) { this.yaw = v; }, resetHistory() {} }, inSight: () => true, canvas: node(), rgb: () => [1, 1, 1],
    cutawayState: { hiddenGroups: new Set(hidden) }, cutGroup: (g, fn) => { const was = group; group = g; try { fn(); } finally { group = was; } },
    mesh: () => 'ring', createStaticBatch: items => ({ buf: {}, items }), getSoftPool: () => ({ m: 'pool', tex: 'soft' }),
    box: (x, y, z, w, h, d, color) => log.boxes.push({ x, y, z, w, h, d, color, group }),
    draw: (m, model, color, tex) => (m === 'quad' ? log.signs : log.quads).push({ model, tex, group }),
    drawBatch: b => { log.batches.push({ group, items: b.items }); return 1; }, addLight: (m, model, color, a, g) => log.lights.push({ model, a, group: g }),
    photoHook: { drawPortal: (fx, doors) => log.portals.push(...doors) }, galleryFx: () => ({ hidden: g => hidden.includes(g) }),
    createImageBitmap: async () => ({ width: 4, height: 3, close() {} }), given: Array.from({ length: count }, (_, i) => album('相册 ' + String(i + 1).padStart(2, '0'))), remote,
    housePhotoDepth: { validDepth: () => null, makeDemoPhoto: async () => ({ blob: 'demo', thumb: 'demo', depth: null }) } };
  Object.assign(env, { addEventListener() {}, removeEventListener() {} });
  env.window = env;
  vm.createContext(env);
  vm.runInContext(SRC + '\nglobalThis.tunnelStub = { ...housePhotoTunnel, ...photoHook };', env);
  const src = GALLERY.slice(0, GALLERY.indexOf('const folderInput = picker(true)')).replaceAll('housePhotoTunnel', 'tunnelStub');
  // Pictures and the database are not what is tested here.
  vm.runInContext(src + `
    textureFrom = async () => ({ tex: { cover: 1 }, w: 4, h: 3 }); coverFrom = textureFrom; updateMusic = () => {}; say = text => log.said.push(text);
    commitAlbums = async next => { albums = next; }; globalThis.galleryReadyToEdit = async () => true;
    wallPhotoTexture = async () => ({ tex: {}, w: 4, h: 3 });
    galleryLoaded = true; remoteMode = remote; albums = given;`, env);
  const run = code => vm.runInContext(code, env);
  return { env, log, run, arrange: () => run('arrange(-1, 0, { force: true })'), draw: () => { for (const k of ['boxes', 'signs', 'quads', 'batches', 'lights', 'portals']) log[k].length = 0; run('drawGallery(); cutGroup("gallery-south", () => { if (firstPerson || cutawayState) if (!hallSideHidden("S")) drawHallWall("S"); })'); } };
}
const COUNTS = [0, 1, 2, 5, 12, 20];
const near = (a, b, e = 1e-5) => Math.abs(a - b) < e;
const doorsOf = c => c.run('items.filter(d => d.type === "door")');

await test('corridor: doors in facing pairs 6 m apart, even ones north and odd ones south, a room as long as they need', async () => {
  for (const n of COUNTS) {
    const c = corridor(n);
    await c.arrange();
    const doors = doorsOf(c), end = c.run('galleryEnd()'), first = c.run('FIRST');
    assert.equal(doors.length, n || 3, 'three empty doors ask for the first album');
    doors.forEach((d, i) => {
      assert.deepEqual([d.x, d.side, d.rotY, d.to], [first + 6 * Math.floor(i / 2), i % 2 ? 'S' : 'N', i % 2 ? Math.PI : 0, n ? i : null]);
      assert.ok(d.x + 1.85 < end - 2, 'inside the room');
    });
    assert.equal(end, Math.max(first + 11, doors.at(-1).x + 5));
    assert.equal(c.run('items[0].type'), 'easel');
  }
  const guest = corridor(0, { remote: true });
  await guest.arrange();
  assert.equal(guest.run('items.length'), 0, 'a guest before the host\'s albums come');
  guest.draw();
  guest.run('galleryPrompt()');
});

// Everything drawn, as axis-aligned boxes (turned ones by the box round them).
const spans = b => { const t = b.rx || b.ry || b.rz ? Math.hypot(b.w, b.h, b.d) / 2 : 0; return [b.w, b.h, b.d].map((s, i) => { const at = [b.x, b.y, b.z][i], half = t || s / 2; return [at - half, at + half]; }); };
await test('corridor: nothing overlaps: the name, every plaque, sconces, charts, benches, lamps, the easel and the ways through', async () => {
  for (const n of COUNTS) for (const first of [true, false]) {
    const c = corridor(n, { first });
    await c.arrange();
    c.draw();
    const doors = doorsOf(c), end = c.run('galleryEnd()'), W = c.run('WALL'), plan = c.run('hallPlan()');
    // Signs on the walls: [x0, x1, y0, y1] by wall. The name of the hallway is one of them, exactly once.
    const signs = c.log.signs.filter(s => !s.tex?.cover).map(s => ({ x: s.model[12], y: s.model[13], z: s.model[14], w: Math.hypot(...s.model.slice(0, 3)), h: Math.hypot(...s.model.slice(4, 7)), nz: Math.sign(s.model[10]), tex: s.tex }));
    const head = signs.filter(s => s.tex.paint?.[1] === 256 && s.tex.paint[0] === 1024);
    assert.equal(head.length, 1);
    assert.ok(head[0].x - head[0].w / 2 > W && head[0].y - head[0].h / 2 > 2.9 && head[0].z < -4.8, 'over the easel');
    const plaques = signs.filter(s => s.y > 3.5 && s !== head[0]);
    assert.equal(plaques.length, doors.length, 'one plaque a door');
    const boxes = [...c.log.boxes.map(b => ({ ...b })), ...c.log.batches.flatMap(b => b.items)];
    for (const [i, a] of [head[0], ...plaques].entries()) {
      for (const b of [head[0], ...plaques].slice(i + 1)) if (a.z * b.z > 0) assert.ok(Math.abs(a.x - b.x) > (a.w + b.w) / 2 + .3 || Math.abs(a.y - b.y) > (a.h + b.h) / 2, 'plaques and the name stand apart');
      assert.equal(a.nz, a.z < 0 ? 1 : -1, 'faces the corridor');
      // Nothing stands in front of one within half a metre.
      for (const b of boxes) {
        const [x, y, z] = spans(b), s = Math.sign(a.z), out = s < 0 ? z[1] : -z[0], own = s < 0 ? a.z : -a.z;
        if (Math.sign(b.z) === s && out > own + .002 && out < own + .6 && (s < 0 ? z[0] : -z[1]) < own + .6) assert.ok(x[0] >= a.x + a.w / 2 - .01 || x[1] <= a.x - a.w / 2 + .01 || y[0] >= a.y + a.h / 2 - .02 || y[1] <= a.y - a.h / 2 + .02, `${n}: a ${b.color} box over a plaque`);
      }
    }
    for (const b of plan.bays) for (const d of doors) assert.ok(Math.abs(b - d.x) > 2.7, 'sconces in the middle of a bay');
    for (const s of plan.charts) assert.ok(!doors.some(d => d.side === s.side && Math.abs(d.x - s.x) < 5), 'a chart only where there is no door');
    // The furniture: apart from each other, the arches, the easel, the way in, the runner and Tuanzi's place.
    const F = plan.standing, rect = f => [f.x - f.w / 2, f.x + f.w / 2, f.z - f.d / 2, f.z + f.d / 2];
    const apart = (a, b, gap = 0) => a[0] - b[1] >= gap || b[0] - a[1] >= gap || a[2] - b[3] >= gap || b[2] - a[3] >= gap;
    F.forEach((f, i) => {
      const r = rect(f);
      assert.ok(r[0] > W + 1.9 && r[1] < end && r[2] > -5 && r[3] < 5, 'in the room, clear of the way in');
      F.slice(i + 1).forEach(g => assert.ok(apart(r, rect(g), .2), `${n}: ${f.kind} ${f.x} / ${g.kind} ${g.x}`));
      for (const d of doors) assert.ok(apart(r, d.side === 'S' ? [d.x - 1.85, d.x + 1.85, 3.2, 5] : [d.x - 1.85, d.x + 1.85, -5, -3.2], .05), 'clear of every arch');
      assert.ok(apart(r, [W + 1.5, W + 2.95, -4.1, -3.7], .2), 'the easel');
      assert.ok(apart(r, [W + .9, W + 1.7, 3.9, 4.7], .2), 'where the cat sleeps');
      assert.ok(!(f.side === 'E') || r[0] > c.run('galleryEnd()') - 1.4);
    });
    assert.ok(!c.log.boxes.some(b => ['#3f8f4f', '#52a862', '#b5533c'].includes(b.color)), 'the blocky corner tree is gone');
    assert.ok(F.some(f => f.kind === 'bench') && F.some(f => f.kind === 'lamp'));
    const lit = c.log.lights;
    assert.ok(lit.every(l => [...l.model].every(Number.isFinite) && l.a <= .62) && lit.length < 90, `${lit.length} soft lights`);
  }
});

await test('corridor: no two surfaces in one plane, on either wall, the floor or the far end', async () => {
  for (const n of [0, 1, 5]) {
    const c = corridor(n, { first: true });
    await c.arrange();
    c.draw();
    const flat = [...c.log.batches.flatMap(b => b.items), ...c.log.boxes].filter(b => !b.rx && !b.ry && !b.rz).map(b => ({ b, s: spans(b) }));
    flat.sort((p, q) => p.s[0][0] - q.s[0][0]);
    const lap = (p, q) => Math.min(p[1], q[1]) - Math.max(p[0], q[0]);
    let pairs = 0;
    for (let i = 0; i < flat.length; i++) for (let j = i + 1; j < flat.length && flat[j].s[0][0] < flat[i].s[0][1]; j++) {
      const p = flat[i], q = flat[j];
      if (p.b.color === q.b.color) continue;
      pairs++;
      // Tops and the faces turned to the corridor.
      const out = p.b.z < 0 ? 1 : 0;
      if (Math.abs(p.s[1][1] - q.s[1][1]) < .001 && lap(p.s[0], q.s[0]) > .01 && lap(p.s[2], q.s[2]) > .01 && p.s[1][1] < 1.7) assert.fail(`${n}: tops ${JSON.stringify([p.b, q.b])}`);
      if (p.b.z * q.b.z > 0 && Math.abs(p.s[2][out] - q.s[2][out]) < .001 && lap(p.s[0], q.s[0]) > .01 && Math.min(p.s[1][1], q.s[1][1]) - Math.max(p.s[1][0], q.s[1][0], .05) > .01 && Math.abs(p.b.z) > 3) assert.fail(`${n}: faces ${JSON.stringify([p.b, q.b])}`);
    }
    assert.ok(pairs > 100);
  }
});

await test('corridor: a south arch is the north one turned half round, and both open 3D previews; a cut-away wall leaves its name on the floor', async () => {
  const c = corridor(2, { first: true });
  await c.arrange();
  c.run('items = items.filter(d => d.type === "door"); for (const d of items) d.color = "#123456"');
  c.draw();
  const door = side => c.log.boxes.filter(b => b.group === (side < 0 ? 'gallery-north' : 'gallery-south') && Math.abs(b.x - 19.2) < 1.9 && b.w < 5 && b.d < 1.6)
    .map(b => [b.x - 19.2, b.y, Math.abs(b.z), b.w, b.h, b.d, b.color].map(v => (typeof v === 'number' ? Math.abs(v).toFixed(4) : v)).join()).sort();
  assert.ok(door(-1).length > 30);
  assert.deepEqual(door(1), door(-1));
  assert.deepEqual(plain(c.log.portals.map(p => [p.side, p.rotY])), [['N', 0], ['S', Math.PI]]);
  const cut = corridor(2, { hidden: ['gallery-south'] });
  await cut.arrange();
  cut.draw();
  assert.deepEqual(plain(cut.log.portals.map(p => p.side)), ['N']);
  const flat = cut.log.signs.filter(s => Math.abs(s.model[5]) < 1e-6);
  assert.equal(flat.length, 1, 'its nameplate lies on the runner');
  assert.ok(flat[0].model[9] > .99 && flat[0].model[6] < 0 && flat[0].model[14] > 3.3 && flat[0].model[14] < 4.8, 'face up, read from the south');
  const north = corridor(2, { hidden: ['gallery-north'] });
  await north.arrange();
  north.draw();
  assert.deepEqual(plain(north.log.portals.map(p => p.side)), ['S']);
});

await test('drawPortal: south doors turn half round, see their own distance, and those in sight open first', () => {
  const T = load(), F = fakeContext(), real = { ...F.ctx, ...MATRICES }, before = plain(F.state);
  // From (0, 1.7, 3) looking north, a north door at x and its south twin seen by the opposite camera are the same picture.
  const VP = VIEW, half = MATRICES.rotY(Math.PI);
  T.drawPortal({ ...real, viewProj: VP }, [{ x: 0, side: 'N', rotY: 0 }], EYE, { z: -4.92 });
  const northEye = [...F.raw[0].eye], models = F.raw.map(d => d.model);
  F.raw.length = 0;
  T.drawPortal({ ...real, viewProj: MATRICES.mul(VP, half) }, [{ x: 0, side: 'S', rotY: Math.PI }], { x: 0, z: 2 }, { z: -4.92 });
  northEye.forEach((v, i) => assert.ok(Math.abs(v - F.raw[0].eye[i]) < 1e-3, 'the same eye in the tunnel'));
  assert.deepEqual(F.raw.map(d => d.model), models);
  assert.deepEqual(plain(F.state), before);
  // The arch itself lies on the south wall.
  const put = [];
  T.drawPortal({ ...real, stencil: false, draw: (m, model) => put.push(model) }, [{ x: 7, side: 'S', rotY: Math.PI, cover: { tex: 'c', w: 4, h: 3 } }], { x: 0, z: 0 }, { z: -4.92 });
  assert.ok(put.every(m => m[14] <= 4.92 + 1e-5 && m[14] > 4.88 && m[10] < 0), 'proud of the wall, facing the corridor');
  // Twelve doors all round: five open, and none of those is behind the camera.
  const twelve = Array.from({ length: 12 }, (_, i) => ({ x: 3 * Math.floor(i / 2) - 7.5, side: i % 2 ? 'S' : 'N', rotY: i % 2 ? Math.PI : 0 }));
  F.raw.length = 0;
  const painted = [];
  T.drawPortal({ ...real, viewProj: VP, draw: (m, model) => { if (!F.state.STENCIL_TEST) painted.push(model[14]); } }, twelve, { x: 0, z: 3 }, { z: -4.92 });
  assert.equal(T.debug().previews, 5);
  assert.ok(painted.filter(z => z > 0).length === 6 * 5, 'nearer, but behind the camera: painted');
});

await test('approachAt: into a south door exactly as into a north one, and the tunnel is the same', () => {
  const T = load(), S = Math.PI, at = T.enterAt();
  const look = yaw => { const c = Math.cos(yaw), s = Math.sin(yaw); return new Float32Array([c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0, 0, 0, 0, 1]); };   // yaw 0 looks north
  const door = { x: 25.2, z: -4.92 }, twin = { x: 25.2, z: 4.92, rotY: S };
  const cam = (x, z, yaw) => ({ eyeLocal: { x, y: 1.7, z }, view: look(yaw), tanHalfFov: .5 });
  for (let t = 0; t <= at; t += .05) {
    const n = T.approachAt(t, cam(26, 1, .3), door, 1.6, undefined, .2, .1), s = T.approachAt(t, cam(24.4, -1, .3 + S), twin, 1.6, undefined, .2, .1);
    assert.ok(near(s.eye.x - 25.2, 25.2 - n.eye.x, 1e-4) && near(s.eye.y, n.eye.y, 1e-6) && near(s.eye.z, -n.eye.z, 1e-4), `${t}`);
    assert.ok(near(s.forward.x, -n.forward.x, 1e-4) && near(s.forward.y, n.forward.y, 1e-4) && near(s.forward.z, -n.forward.z, 1e-4));
  }
  const s = T.approachAt(at, cam(24.4, -1, S), twin, 1.6), b = T.cameraAt(at, 1.6);
  assert.ok(near(s.eye.x - 25.2, -b.eye.x) && near(s.eye.z - 4.92, -b.eye.z) && near(s.forward.z, -b.forward.z), 'no jump at the arch');
  assert.ok(s.eye.z < 4.92 && s.eye.z > 4.5);
});

await test('tunnel from a south door: from behind the camera swings round and never leaves the corridor; the old angle comes back', async () => {
  for (const [side, first] of [['S', false], ['N', false], ['S', true]]) {
    const m = machine(), { env, run } = m, yaws = [];
    const T = load(), sees = [];
    Object.assign(env, { firstPerson: first, kid: { x: 25.2, z: side === 'S' ? 3.8 : -3.8 } });
    env.housePhotoTunnel = { ...T, ready: () => true, drawTunnel() {}, approachAt: (...a) => { const g = T.approachAt(...a); sees.push([g.eye.z, a[2].rotY, a[4]]); return g; } };
    env.cameraRig = { yaw: .5, setYaw(v) { this.yaw = v; yaws.push(v); }, resetHistory() {}, setFovScale() {} };
    run(`items = [{ type: 'door', x: 25.2, to: 0, page: 0, side: '${side}', rotY: ${side === 'S' ? Math.PI : 0} }]`);
    const ride = run('go(0, 0)');
    // The rig orbits the kid at 7 m; through their eyes it is where they stand.
    const frame = () => {
      const yaw = first ? Math.PI : env.cameraRig.yaw, c = Math.cos(yaw), s = Math.sin(yaw), r = first ? 0 : 7;
      env.cam = { eyeLocal: { x: env.kid.x + r * s, y: 1.7, z: env.kid.z + r * c }, view: new Float32Array([c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0, 0, 0, 0, 1]), tanHalfFov: .5 };
      run('galleryTransitionCamera(cam, 1.6)');
    };
    for (let t = 0; t < 4200; t += 50) { frame(); await m.advance(50); }
    assert.ok(sees.length > (first ? 20 : 60), `${sees.length} frames`);
    assert.ok(sees.every(([, rot]) => rot === (side === 'S' ? Math.PI : 0)));
    const late = sees.slice(first ? 0 : 36).map(v => v[0] * (side === 'S' ? 1 : -1));
    assert.ok(late.every(z => z < 4.92), 'on the corridor side of its arch');
    for (let i = 1; i < late.length; i++) assert.ok(late[i] >= late[i - 1] - .02, 'and only ever nearer');
    if (first) { assert.equal(yaws.length, 0); assert.ok(near(sees[0][2], -(4.92 - 3.8), 1e-6), 'sets off from where they stand'); }
    else {
      assert.ok(near(Math.cos(env.cameraRig.yaw), side === 'S' ? -1 : 1, 1e-3), 'behind the kid, facing the door');
      for (let i = 1; i < yaws.length; i++) assert.ok(Math.abs(yaws[i] - yaws[i - 1]) < .2, 'smoothly');
    }
    await m.advance(40000);
    await ride;
    assert.equal(run('place'), 0);
    if (!first) assert.equal(run('hallYaw'), .5, 'the angle from before the swing is what they get back');
  }
});

await test('leaving an album: in front of the very door they came through, on its own side, looking into the corridor', async () => {
  for (const n of [1, 2, 5, 12]) for (const first of [false, true]) {
    const c = corridor(n, { first }), { env, run } = c;
    await c.arrange();
    for (let i = 0; i < n; i++) {
      await run(`go(${i}, 0)`);
      assert.equal(run('place'), i);
      await run('go(-1, 0)');
      const d = doorsOf(c)[i], south = i % 2 === 1;
      assert.deepEqual([env.kid.x, env.kid.z, env.kid.face], [d.x, south ? 2.8 : -2.8, south ? Math.PI : 0], `${n} doors, door ${i}`);
      assert.equal(run('hallBlocked(kid.x, kid.z)'), false);
    }
  }
});

await test('walking and pointing: every door on both walls can be reached, prompts, and takes you in; nothing else does', async () => {
  const HOUSE = read('house.js'), from = HOUSE.indexOf("if(area.name==='照片厅') return x>="), rule = HOUSE.slice(from, HOUSE.indexOf(';', from) + 1);
  for (const n of COUNTS) {
    const c = corridor(n), { env, run } = c;
    await c.arrange();
    run(`globalThis.went = []; go = (to, page) => { went.push(to); }; globalThis.floor = (x, z) => { const area = { name: '照片厅' }; ${rule} return false; };`);
    // Everywhere that can be stood on joins up: from the way in, in steps of 20 cm.
    const end = run('galleryEnd()'), W = run('WALL'), key = (i, k) => i + ',' + k, seen = new Set(), queue = [[4, 0]];
    while (queue.length) {
      const [i, k] = queue.pop();
      if (seen.has(key(i, k)) || !env.floor(W + i * .2, k * .2)) continue;
      seen.add(key(i, k));
      queue.push([i + 1, k], [i - 1, k], [i, k + 1], [i, k - 1]);
    }
    for (const [i, d] of doorsOf(c).entries()) {
      const s = d.side === 'S' ? 1 : -1;
      for (const dx of [-.7, 0, .7]) for (let z = 0; z <= 4.2; z += .1) assert.ok(env.floor(d.x + dx, s * z), `${n}: open floor up to door ${i}`);
      assert.ok(seen.has(key(Math.round((d.x - W) / .2), s * 20)), 'reached from the way in');
      Object.assign(env.kid, { x: d.x + .3, z: s * 4 });
      run('went.length = 0');
      run(`galleryStep(${-s})`); assert.equal(run('went.length'), 0, 'walking away');
      run(`galleryStep(${s})`); assert.deepEqual(plain(run('went')), d.to === null ? [] : [i]);
      env.kid.z = 0; run('went.length = 0'); run(`galleryStep(${s})`); assert.equal(run('went.length'), 0, 'from the middle');
      env.kid.z = s * 2;
      const said = run('galleryPrompt()');
      assert.equal(run('focus && focus.x + focus.side'), d.x + d.side, 'the prompt is that door\'s');
      assert.ok(d.to === null ? said.includes('ENTER') : said.includes(d.title));
      assert.equal(run('standingAt(focus)'), true);
    }
    assert.equal(env.floor(end - .2, 0), false);
    assert.equal(env.floor(W + 3, 4.5), false, 'not into the wall or a bench');
    assert.equal(env.floor(W + 1.3, 4.3), true, 'Tuanzi keeps his place');
  }
  // Pointing: the slot on the wall, or the nameplate on the floor when the wall is cut away.
  assert.match(HOUSE, /it\.side==='S'[\s\S]{0,260}hallSideHidden\('S'\)[\s\S]{0,200}-GZ-\.3[\s\S]{0,160}FLOOR_PLAQUE_Z/);
  // An album room: its Hallway door is on the north wall only, whatever happens at the other side.
  const c = corridor(3), { env, run } = c;
  await c.arrange();
  await run('go(1, 0)');
  run('globalThis.went = []; go = to => { went.push(to); };');
  Object.assign(env.kid, { x: run('items[0].x'), z: 4.5 }); run('galleryStep(1)');
  assert.equal(run('went.length'), 0);
  env.kid.z = -4; run('galleryStep(-1)');
  assert.deepEqual(plain(run('went')), [-1]);
});

await test('doors come and go: add, remove one, remove all, the 3D sample; nobody is left in a wall, a bench or past the end', async () => {
  const c = corridor(12), { env, run } = c;
  const safe = why => {
    const { x, z } = env.kid;
    assert.ok(x > run('WALL') && x < run('galleryEnd()') - .5 && Math.abs(z) <= 4.4 && !run('hallBlocked(kid.x, kid.z)'), `${why}: ${x}, ${z}`);
    c.draw();
    const doors = doorsOf(c);
    doors.forEach((d, i) => assert.deepEqual([d.x, d.side], [19.2 + 6 * Math.floor(i / 2), i % 2 ? 'S' : 'N'], why));
    return plain(doors.map(d => d.title));
  };
  await c.arrange();
  assert.equal(safe('twelve').length, 12);
  await run('go(5, 0)');
  await run('removeDoor()');
  assert.equal(run('place'), -1);
  const titles = safe('one removed');
  assert.ok(titles.length === 11 && !titles.includes('相册 06') && titles[5] === '相册 07', 'the rest close up');
  // At the far end when everything is taken down.
  Object.assign(env.kid, { x: run('galleryEnd()') - 1.2, z: 3.9 });
  await run('takeDown()');
  assert.deepEqual(safe('all removed'), ['Your story', 'Your story', 'Your story']);
  // Right in front of a door whose place becomes a bench.
  await run('albums = given.slice(0, 4); arrange(-1, 0)');
  Object.assign(env.kid, { x: 25.2, z: 4.1 });
  await run('albums = given.slice(0, 1); arrange(-1, 0)');
  assert.equal(safe('a bench where the door was').length, 1);
  await run('addDemo3d()');
  assert.ok(run('place') >= 0 && run('albums[place].name') === '3D 空间相框');
  await run('go(-1, 0)');
  assert.ok(safe('the sample').includes('3D 空间相框'));
  await run('albums = [...albums, given[7]]; arrange(-1, 0)');
  assert.equal(safe('one added').length, 3);
  // The old batches are freed, and an unchanged hallway builds nothing.
  const freed = c.log.freed; c.draw(); c.draw();
  assert.equal(c.log.freed, freed);
  assert.ok(freed > 10);
});

await test('colliders: the hallway wall and its doors mirror the north ones; album rooms are as before', () => {
  const env = { inRoom: () => false, hallFurniture: () => [{ x: 16.2, z: 4.52, w: 1.7, h: .56, d: .56 }] };
  vm.createContext(env);
  vm.runInContext(read('colliders.js') + '\n;globalThis.C = houseColliders;', env);
  const layout = albumRoom => env.C.buildLayout({ gameHalfWidth: 13.2, galleryWidth: 17, galleryAlbum: albumRoom, galleryItems: [{ type: 'door', x: 19.2, side: 'N' }, { type: 'door', x: 19.2, side: 'S' }] });
  const boxes = l => JSON.parse(JSON.stringify(l)).boxes.filter(b => /gallery/.test(b.group || '') || /gallery/.test(b.mount || ''));
  const all = boxes(layout(false));
  assert.ok(all.some(b => b.mount === 'gallery-south') && all.some(b => b.mount === 'gallery-north'));
  assert.ok(!boxes(layout(true)).some(b => b.group === 'gallery-south' && JSON.stringify(b).includes('"z":5,')));
  assert.ok(read('view.js').includes("drawHallWall('S')"));
});

await test('all the page\'s scripts share one scope: no name is declared twice', () => {
  const files = [...read('index.html').matchAll(/<script src="([^"]+\.js)"/g)].map(m => m[1]).filter(f => !f.includes('vendor'));
  assert.ok(files.length > 60 && files.includes('gallery.js') && files.includes('house.js'));
  new vm.Script(files.map(f => read(f).replace(/^\s*'use strict';/m, '')).join('\n;\n'));     // a clash is a SyntaxError
});

console.log(`photo-tunnel-test: ${passed} passed`);
