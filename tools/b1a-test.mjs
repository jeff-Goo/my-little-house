// B1a offline checks. Node built-ins only (assert / fs / vm).
//   - camera-rig.js: signs, ranges, legacy equivalence, B0b narrow-screen framing,
//     four yaws, auto-level / no auto-recentre, reduced motion, world-space history
//   - sky.js: 7 keyframes, midnight continuity, shared phase with windows.js / magic.js,
//     shader ray == true camera ray (no inverse), draw() GL contract
//   - room.js: sky pass leaves the main program state exactly as before, perf count
//   - wiring: input gating, gestures, touch button layout, save format, static safety
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = p => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const RIG = read('arcade/camera-rig.js');
const SKY = read('arcade/sky.js');
const CORE = read('arcade/world-core.js');
const ROOM = read('arcade/room.js');
const HOME = read('arcade/home.js');
const VIEW = read('arcade/view.js');
const TOUCH = read('arcade/touch.js');
const TOUCH_CSS = read('arcade/touch.css');
const WINDOWS = read('arcade/windows.js');
const MAGIC = read('arcade/magic.js');
const SAVES = read('arcade/saves.js');
const GALLERY = read('arcade/gallery.js');
const HOUSE = read('arcade/house.js');
const INDEX = read('arcade/index.html');
const GAMES_SRC = read('arcade/games.js');

let passed = 0;
const test = async (name, fn) => {
  try { await fn(); } catch (err) {
    console.error('  ✗ ' + name + '\n' + String(err?.stack || err).slice(0, 1600));
    process.exit(1);
  }
  passed++;
  console.log('  ✓ ' + name);
};
console.log('b1a-test');

const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg || ''} ${a} vs ${b} (eps ${eps})`);
const deg = d => d * Math.PI / 180;

// ------------------------------------------------------------------ loaders
function loadCore() {
  const env = { Math, Number, Object, Date, TypeError, isFinite };
  vm.createContext(env);
  vm.runInContext(CORE + '\n;globalThis.__core = houseCore;', env);
  return env.__core;
}
function loadRig() {
  const env = { Math, Number, Object, Float32Array, isFinite };
  vm.createContext(env);
  vm.runInContext(RIG + '\n;globalThis.__rig = cameraRig;', env, { filename: 'camera-rig.js' });
  return env.__rig;
}
function loadSky(core = loadCore()) {
  const env = { Math, Number, Object, Float32Array, Date, WeakMap, parseInt, isFinite, houseCore: core,
    console: { warn() {} } };
  vm.createContext(env);
  vm.runInContext(SKY + '\n;globalThis.__sky = houseSky;', env, { filename: 'sky.js' });
  return env.__sky;
}

// Double-precision reference math, written independently of the app.
const M = {
  mul(a, b) { const o = new Array(16).fill(0); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; },
  T: (x, y, z) => [1,0,0,0, 0,1,0,0, 0,0,1,0, x,y,z,1],
  RX: a => [1,0,0,0, 0,Math.cos(a),Math.sin(a),0, 0,-Math.sin(a),Math.cos(a),0, 0,0,0,1],
  RY: a => [Math.cos(a),0,-Math.sin(a),0, 0,1,0,0, Math.sin(a),0,Math.cos(a),0, 0,0,0,1],
  P(fov, asp, n, f) { const t = 1 / Math.tan(fov / 2), d = n - f; return [t / asp,0,0,0, 0,t,0,0, 0,0,(f + n) / d,-1, 0,0,2 * f * n / d,0]; },
  apply(m, v) { const o = [0, 0, 0, 0]; for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[r] += m[k * 4 + r] * v[k]; return o; },
  inv(m) {   // Gauss-Jordan on a column-major 4x4
    const a = [...Array(4)].map((_, r) => [...Array(8)].map((_, c) => c < 4 ? m[c * 4 + r] : +(c - 4 === r)));
    for (let c = 0; c < 4; c++) {
      let p = c; for (let r = c + 1; r < 4; r++) if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r;
      [a[c], a[p]] = [a[p], a[c]];
      const d = a[c][c]; for (let k = 0; k < 8; k++) a[c][k] /= d;
      for (let r = 0; r < 4; r++) if (r !== c) { const f = a[r][c]; for (let k = 0; k < 8; k++) a[r][k] -= f * a[c][k]; }
    }
    const o = new Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r][c + 4]; return o;
  },
};
const rot3 = (R, v) => [R[0] * v[0] + R[3] * v[1] + R[6] * v[2], R[1] * v[0] + R[4] * v[1] + R[7] * v[2], R[2] * v[0] + R[5] * v[1] + R[8] * v[2]];
const unit = v => { const l = Math.hypot(...v); return v.map(x => x / l); };
const close16 = (a, b, eps, msg) => { for (let i = 0; i < 16; i++) near(a[i], b[i], eps * Math.max(1, Math.abs(b[i])), `${msg} [${i}]`); };

// ------------------------------------------------------------------ static safety
await test('camera-rig.js / sky.js: frozen globals, no DOM / storage / network / eval / timers', () => {
  for (const [name, src] of [['camera-rig.js', RIG], ['sky.js', SKY]]) {
    assert.match(src, /^'use strict';/, name);
    for (const bad of [/localStorage/, /sessionStorage/, /indexedDB/, /\bfetch\s*\(/, /XMLHttpRequest/, /WebSocket/,
      /\beval\s*\(/, /\bnew Function\b/, /\bimport\s*\(/, /https?:/, /\bwindow\b/, /\bdocument\b/,
      /Math\.random/, /setTimeout/, /setInterval/, /requestAnimationFrame/]) assert.doesNotMatch(src, bad, `${name}: ${bad}`);
  }
  assert.match(RIG, /\nconst cameraRig = /);
  assert.match(SKY, /\nconst houseSky = /);
  assert.doesNotMatch(RIG, /\bgl\b\s*\./, 'camera rig has zero GL');
  const rig = loadRig(), sky = loadSky();
  assert.ok(Object.isFrozen(rig) && Object.isFrozen(sky) && Object.isFrozen(sky.KEYFRAMES));
  assert.throws(() => { 'use strict'; rig.pitch = 1; }, TypeError);
  for (const bad of [/\beval\s*\(/, /\bnew Function\b/, /\bfetch\s*\(/, /XMLHttpRequest/, /WebSocket/]) {
    for (const [n, s] of [['room', ROOM], ['home', HOME], ['view', VIEW], ['touch', TOUCH], ['windows', WINDOWS], ['magic', MAGIC]]) {
      assert.doesNotMatch(s, bad, `${n}.js: ${bad}`);
    }
  }
});

await test('sky shader: strict GLSL ES 1.00, no inverse(), one full-screen triangle', () => {
  const sky = loadSky();
  const { vertex, fragment } = sky.shaderSource;
  for (const src of [vertex, fragment, SKY]) assert.doesNotMatch(src, /\binverse\s*\(/);
  for (const src of [vertex, fragment]) {
    assert.doesNotMatch(src, /#version/);
    assert.doesNotMatch(src, /^\s*(in|out)\s/m, 'ES 3.00 qualifiers');
    assert.doesNotMatch(src, /\btexture\s*\(/);
    assert.doesNotMatch(src, /\b(transpose|determinant)\s*\(/, 'not in GLSL ES 1.00');
  }
  assert.match(fragment, /gl_FragColor/);
  assert.match(fragment, /uniform mat3 uCamRot;/);
  assert.match(fragment, /precision mediump float;/, 'mediump fallback for phones without highp');
  assert.match(SKY, /new Float32Array\(\[-1, -1, 3, -1, -1, 3\]\)/, 'the triangle covers [-1,1]^2');
});

// ------------------------------------------------------------------ camera rig: first person
await test('first person: pitch + looks UP (matrix applied to (0,0,-1) has world y > 0)', () => {
  const rig = loadRig();
  assert.equal(rig.DEFAULT_PITCH, 0.07);
  near(rig.PITCH_MIN, -0.9599, 1e-4); near(rig.PITCH_MAX, 0.7854, 1e-4);
  for (const face of [0, 1, Math.PI, -2.5]) for (const pitch of [-0.9, -0.3, 0, 0.07, 0.4, 0.78]) {
    rig.setPitch(pitch);
    const f = rig.frame({ firstPerson: true, x: 1, z: 2, face, aspect: 1.5 });
    // Rig rotation: view -> world.
    const fwd = rot3(f.cameraRotation, [0, 0, -1]);
    near(fwd[1], Math.sin(pitch), 1e-6, 'forward y = sin(pitch)');
    if (pitch > 0) assert.ok(fwd[1] > 0, 'positive pitch looks up');
    if (pitch < 0) assert.ok(fwd[1] < 0, 'negative pitch looks down');
    near(fwd[0], Math.sin(face) * Math.cos(pitch), 1e-6); near(fwd[2], Math.cos(face) * Math.cos(pitch), 1e-6);
    // Same thing from the view matrix itself: transpose of its rotation part.
    const v = f.view, w = [-v[2], -v[6], -v[10]];
    near(w[1], Math.sin(pitch), 1e-6);
    // Contract formula: rotX(-pitch) * rotY(PI - face) * translate(-x, -EYE, -z).
    close16(f.view, M.mul(M.mul(M.RX(-pitch), M.RY(Math.PI - face)), M.T(-1, -1.7, -2)), 1e-5, 'view');
  }
});

await test('first person: default pitch reproduces the old eyeCamera() exactly', () => {
  const rig = loadRig();
  for (const aspect of [0.46, 1, 1.506, 2]) {
    const f = rig.frame({ firstPerson: true, x: -3.2, z: 7.5, face: 2.2, aspect });
    const old = M.mul(M.P(aspect < 1 ? 1.3 : 1.1, aspect, 0.1, 100),
      M.mul(M.mul(M.RX(-0.07), M.RY(Math.PI - 2.2)), M.T(3.2, -1.7, -7.5)));
    close16(f.viewProj, old, 1e-5, 'aspect ' + aspect);
    close16(rig.firstPersonViewProj(-3.2, 7.5, 2.2, aspect), old, 1e-5, 'firstPersonViewProj');
  }
});

// ------------------------------------------------------------------ camera rig: third person
await test('third person: real arm L = 8.6 default (and matches legacy at L = 11.2167)', () => {
  const rig = loadRig();
  near(rig.DEFAULT_ARM, 8.6, 1e-4);
  near(rig.composition(1280 / 850).arm, 8.6, 1e-4);
  // The app's own pre-B1a camera(), taken straight out of room.js, matches when zoomed to legacy arm.
  const env = { Math, Float32Array };
  vm.createContext(env);
  const grab = name => ROOM.slice(ROOM.indexOf(name), ROOM.indexOf('\n}', ROOM.indexOf(name)) + 2);
  const pick = re => ROOM.match(re)[0];
  vm.runInContext([pick(/const mul = [\s\S]*?\n\};/), pick(/const translate = .*;/), pick(/const rotX = .*;/),
    grab('function perspective('), grab('function camera(')].join('\n') +
    '\n;globalThis.__old = (x, z, aspect) => { const dist = 9 * Math.max(1, 1.6 / aspect); return mul(perspective(.94,aspect,.1,150), camera(x,1+dist*.62,z+dist,.55)); };', env);
  rig.setArm(9.5625 / Math.cos(0.55));
  for (const aspect of [1280 / 850, 1.6, 16 / 9, 2.4, 844 / 390]) for (const [x, z] of [[0, 15], [-4.2, -18.3], [3, 2]]) {
    rig.resetHistory();
    const f = rig.frame({ x, z, aspect });
    close16(f.viewProj, env.__old(x, z, aspect), 2e-6, `aspect ${aspect.toFixed(3)} at ${x},${z}`);
  }
  rig.reset();
  const f = rig.frame({ x: 0, z: 0, aspect: 1280 / 850 });
  near(f.armLength, 8.6, 1e-4);
  near(Math.hypot(f.eyeWorld.x - f.target.x, f.eyeWorld.y - f.target.y, f.eyeWorld.z - f.target.z), f.armLength, 1e-9, '|C - T| = L');
  near(f.eyeWorld.z, 8.6 * Math.cos(0.55), 1e-9, 'closer default flat distance on 1280x850');
});

await test('third person: four yaws - moveBasis and camera position (N/E, W/N, S/W, E/S)', () => {
  const rig = loadRig();
  const expect = [
    [0, { f: [0, -1], r: [1, 0] }, [0, 1]],     // camera south, looks north; right = east
    [90, { f: [-1, 0], r: [0, -1] }, [1, 0]],   // camera east, looks west; right = north
    [180, { f: [0, 1], r: [-1, 0] }, [0, -1]],  // camera north, looks south; right = west
    [270, { f: [1, 0], r: [0, 1] }, [-1, 0]],   // camera west, looks east; right = south
  ];
  for (const [d, b, side] of expect) {
    const basis = rig.moveBasis(deg(d));
    assert.deepEqual([basis.forward.x, basis.forward.z], b.f, `forward @${d}`);
    assert.deepEqual([basis.right.x, basis.right.z], b.r, `right @${d}`);
    rig.setYaw(deg(d)); rig.resetHistory();
    const T = { x: 2, z: -3 };
    const f = rig.frame({ x: T.x, z: T.z, aspect: 1.6 });
    const flat = f.armLength * Math.cos(rig.elevation);
    near(f.eyeWorld.x, T.x + side[0] * flat, 1e-9); near(f.eyeWorld.z, T.z + side[1] * flat, 1e-9);
    // Camera axes agree with the walking basis.
    const fw = rot3(f.cameraRotation, [0, 0, -1]), rt = rot3(f.cameraRotation, [1, 0, 0]);
    const h = Math.hypot(fw[0], fw[2]);
    near(fw[0] / h, b.f[0], 1e-6); near(fw[2] / h, b.f[1], 1e-6);
    near(rt[0], b.r[0], 1e-6); near(rt[2], b.r[1], 1e-6); near(rt[1], 0, 1e-6);
    // The pivot lands on screen centre.
    const c = M.apply([...f.viewProj], [T.x, f.target.y, T.z, 1]);
    near(c[0] / c[3], 0, 1e-5); near(c[1] / c[3], 0, 1e-5);
    // View contract: rotX(theta) * rotY(-psi) * translate(-C).
    close16(f.view, M.mul(M.mul(M.RX(rig.elevation), M.RY(-deg(d))), M.T(-f.eyeLocal.x, -f.eyeLocal.y, -f.eyeLocal.z)), 1e-5, 'view @' + d);
  }
  rig.setYaw(0);
  // view.js uses the basis; yaw 0 keeps the old [right - left, down - up].
  assert.match(VIEW, /cameraRig\.moveBasis\(cameraRig\.yaw\)/);
});

await test('third person: elevation + raises the camera; range clamps 8..70 deg, arm 2.2..13', () => {
  const rig = loadRig();
  near(rig.ELEVATION_MIN, deg(8), 1e-4); near(rig.ELEVATION_MAX, 1.2217, 1e-4);
  assert.equal(rig.DEFAULT_ELEVATION, 0.55);
  let lastY = -Infinity;
  for (const e of [0.27, 0.55, 0.9, 1.2]) {
    rig.setElevation(e); rig.resetHistory();
    const f = rig.frame({ aspect: 1.6 });
    assert.ok(f.eyeWorld.y > lastY); lastY = f.eyeWorld.y;
    assert.ok(rot3(f.cameraRotation, [0, 0, -1])[1] < 0, 'looks down');
  }
  rig.setElevation(5); near(rig.elevation, deg(70), 1e-12);
  rig.setElevation(-5); near(rig.elevation, deg(8), 1e-12);
  rig.setPitch(9); near(rig.pitch, deg(45), 1e-12);
  rig.setPitch(-9); near(rig.pitch, -deg(55), 1e-12);
  rig.setArm(99); assert.equal(rig.arm, 13);
  rig.zoomBy(0.0001); assert.equal(rig.arm, 2.2);
  for (const junk of [NaN, Infinity, undefined, '1']) { rig.setPitch(junk); rig.setArm(junk); rig.zoomBy(junk); }
  near(rig.pitch, -deg(55), 1e-12); assert.equal(rig.arm, 2.2);
  // Q / Z semantics: lookUp(+) raises the pitch and LOWERS the elevation.
  rig.reset();
  rig.lookUp(0.2, true); near(rig.pitch, 0.27, 1e-12);
  rig.lookUp(0.2, false); near(rig.elevation, 0.35, 1e-12);
  rig.lookUp(10, false); near(rig.elevation, deg(8), 1e-12);
  rig.lookUp(-10, true); near(rig.pitch, -deg(55), 1e-12);
});

await test('B0b: narrow screens keep arm <= 13 m and FOV <= 1.25 rad, continuous in aspect', () => {
  const rig = loadRig();
  for (const aspect of [390 / 844, 320 / 568, 0.5, 0.75, 1, 1.2]) for (const arm of [5, 8, rig.DEFAULT_ARM, 13]) {
    const c = rig.composition(aspect, arm);
    assert.ok(c.arm <= 13 + 1e-9, `arm ${c.arm} @${aspect}`);
    assert.ok(c.fov <= 1.25 + 1e-12 && c.fov >= 0.94, `fov ${c.fov} @${aspect}`);
    near(c.tanHalfFov, Math.tan(c.fov / 2), 1e-12);
  }
  const phone = rig.composition(390 / 844);
  near(phone.legacyArm, 36.56, 0.05, 'the old phone camera really stood ~31 m away flat');
  assert.ok(phone.arm <= rig.DEFAULT_ARM + 1e-9, 'phone arm ' + phone.arm);
  near(phone.fov, 1.25, 1e-12, 'phone FOV at the cap');
  // Wide screens keep default FOV and proportional arm.
  for (const aspect of [1.6, 16 / 9, 2.4]) {
    const c = rig.composition(aspect);
    assert.equal(c.fov, 0.94); near(c.arm, rig.DEFAULT_ARM * (9 / 9.5625), 1e-9);
  }
  // No jumps anywhere in aspect (resize / rotate).
  let prev = rig.composition(0.3);
  for (let a = 0.301; a < 3; a += 0.001) {
    const c = rig.composition(a);
    assert.ok(Math.abs(c.fov - prev.fov) < 0.01 && Math.abs(c.arm - prev.arm) < 0.05, 'continuous @' + a.toFixed(3));
    prev = c;
  }
  // The whole frame: the kid in portrait is closer than before.
  rig.reset();
  const f = rig.frame({ aspect: 390 / 844 });
  assert.ok(f.armLength <= 13 && f.fov <= 1.25);
});

// ------------------------------------------------------------------ camera rig: time behaviour
await test('third person never re-centres by walking; first person levels after 1.2 s, gently', () => {
  const rig = loadRig();
  rig.setElevation(1.0);
  for (let i = 0; i < 600; i++) rig.update(1 / 60, { firstPerson: false, moving: true });
  assert.equal(rig.elevation, 1.0, 'third person keeps the chosen elevation');
  rig.reset();
  rig.lookUp(0.6, true);                 // input -> idle timer 0
  const p0 = rig.pitch;
  for (let i = 0; i < 66; i++) rig.update(1 / 60, { firstPerson: true, moving: true });   // 1.1 s
  assert.equal(rig.pitch, p0, 'nothing within 1.2 s');
  for (let i = 0; i < 300; i++) rig.update(1 / 60, { firstPerson: true, moving: false });
  assert.equal(rig.pitch, p0, 'standing still never levels');
  let before = rig.pitch, maxRate = 0;
  for (let i = 0; i < 600; i++) {
    rig.update(1 / 60, { firstPerson: true, moving: true });
    maxRate = Math.max(maxRate, Math.abs(rig.pitch - before) * 60); before = rig.pitch;
  }
  assert.equal(rig.pitch, rig.DEFAULT_PITCH, 'levels back to the default pitch');
  assert.ok(maxRate <= 0.6 + 1e-9, 'gentle: <= 0.6 rad/s, got ' + maxRate);
  assert.ok(maxRate > 0.05);
});

await test('recenter: eases to defaults (X / Home / ◎); input cancels it; reduced motion is instant', () => {
  const rig = loadRig();
  rig.setElevation(1.1); rig.setArm(6);
  rig.recenter(false);
  assert.ok(rig.easing);
  rig.update(1 / 60, {});
  assert.ok(rig.elevation < 1.1 && rig.elevation > 0.55, 'eased, not jumped');
  for (let i = 0; i < 120; i++) rig.update(1 / 60, {});
  assert.equal(rig.elevation, rig.DEFAULT_ELEVATION); assert.equal(rig.arm, rig.DEFAULT_ARM); assert.ok(!rig.easing);
  rig.setPitch(-0.5); rig.recenter(true);
  rig.update(1 / 60, { firstPerson: true }); rig.lookUp(-0.1, true);
  assert.ok(!rig.easing, 'a look input takes over');
  const keep = rig.pitch;
  for (let i = 0; i < 30; i++) rig.update(1 / 60, { firstPerson: true });
  assert.equal(rig.pitch, keep);
  rig.setReducedMotion(true);
  rig.setPitch(-0.5); rig.recenter(true);
  assert.equal(rig.pitch, rig.DEFAULT_PITCH, 'reduced motion: instant');
});

await test('prefers-reduced-motion: no smoothing / auto-level, but the full viewing range stays', () => {
  const rig = loadRig();
  rig.setReducedMotion(true);
  assert.ok(rig.reducedMotion);
  rig.setPitch(9); near(rig.pitch, deg(45), 1e-12);
  rig.setPitch(-9); near(rig.pitch, -deg(55), 1e-12);
  rig.setElevation(9); near(rig.elevation, deg(70), 1e-12);
  rig.setElevation(-9); near(rig.elevation, deg(8), 1e-12);
  rig.setArm(2.2); assert.equal(rig.arm, 2.2); rig.setArm(13); assert.equal(rig.arm, 13);
  rig.setPitch(0.5); rig.lookUp(0, true);
  for (let i = 0; i < 600; i++) rig.update(1 / 60, { firstPerson: true, moving: true });
  assert.equal(rig.pitch, 0.5, 'no auto-level');
  rig.resetHistory();
  rig.frame({ x: 0, z: 0, aspect: 1.6 });
  const f = rig.frame({ x: 0.3, z: 0, aspect: 1.6, dt: 1 / 60 });
  assert.equal(f.eyeLocal.x, 0.3, 'third-person follow is rigid');
});

// ------------------------------------------------------------------ camera rig: world / local
await test('world history: continuous through a door, local matrices, reset / teleport snap', () => {
  const rig = loadRig();
  const hall = { x: 0, z: 0 }, wing = { x: 19, z: 0 };   // 编程室 (side 1, row 0)
  rig.reset();
  let last = null, maxStep = 0, lastLocal = null, localJump = 0;
  // Walk east along z = 0 from x = 5 (hall) to x = 9 (world), crossing at 7.
  for (let i = 0; i <= 120; i++) {
    const wx = 5 + i * (4 / 120);
    const area = wx < 7 ? hall : wing;
    const f = rig.frame({ x: wx - area.x, z: 0 - area.z, area, aspect: 1.6, dt: 1 / 60 });
    if (last) maxStep = Math.max(maxStep, Math.hypot(f.eyeWorld.x - last.x, f.eyeWorld.z - last.z));
    if (lastLocal) localJump = Math.max(localJump, Math.abs(f.eyeLocal.x - lastLocal.x));
    // Local view: the world eye minus the area offset (projection stays area-local).
    near(f.eyeLocal.x, f.eyeWorld.x - area.x, 1e-9); near(f.eyeLocal.z, f.eyeWorld.z - area.z, 1e-9);
    last = f.eyeWorld; lastLocal = f.eyeLocal;
  }
  assert.ok(maxStep < 0.05, 'world eye moves smoothly, max step ' + maxStep);
  assert.ok(localJump > 18, 'local coords do jump by the area offset (that is the point)');
  // resetHistory clears; the next frame snaps exactly to the pose.
  assert.ok(rig.hasHistory);
  rig.resetHistory();
  assert.ok(!rig.hasHistory);
  const s = rig.frame({ x: 0, z: 15, area: hall, aspect: 1.6 });
  assert.equal(s.eyeLocal.x, 0); near(s.eyeLocal.z, 15 + s.armLength * Math.cos(0.55), 1e-12);
  // A teleport (travel without reset, e.g. a test harness) snaps too.
  const t = rig.frame({ x: 0, z: -18, area: hall, aspect: 1.6, dt: 1 / 60 });
  assert.equal(t.eyeLocal.x, 0); near(t.eyeLocal.z, -18 + t.armLength * Math.cos(0.55), 1e-12);
  // A normal step lags a little (smooth follow), then converges exactly.
  const a = rig.frame({ x: 0.075, z: -18, area: hall, aspect: 1.6, dt: 1 / 60 });
  assert.ok(a.eyeLocal.x > 0 && a.eyeLocal.x < 0.075);
  let g; for (let i = 0; i < 120; i++) g = rig.frame({ x: 0.075, z: -18, area: hall, aspect: 1.6, dt: 1 / 60 });
  assert.equal(g.eyeLocal.x, 0.075, 'converges to the exact target (bit-stable when still)');
  // First person never lags.
  const fp = rig.frame({ firstPerson: true, x: 1, z: 1, area: wing, aspect: 1.6 });
  assert.equal(fp.eyeWorld.x, 20); assert.equal(fp.eyeLocal.x, 1);
});

await test('wiring: travel / enterWorld / album rooms reset the camera history', () => {
  const travel = HOME.slice(HOME.indexOf('async function travel('), HOME.indexOf('function sheet('));
  assert.ok(travel.indexOf('cameraRig.resetHistory()') > travel.indexOf('Object.assign(kid'));
  const enter = SAVES.slice(SAVES.indexOf('async function enterWorld('), SAVES.indexOf('function newStart('));
  assert.ok(enter.indexOf('cameraRig.resetHistory()') > enter.lastIndexOf('Object.assign(kid'));
  const go = GALLERY.slice(GALLERY.indexOf('async function go('), GALLERY.indexOf('// ----', GALLERY.indexOf('async function go(')));
  assert.ok(go.indexOf('cameraRig.resetHistory()') > go.indexOf('Object.assign(kid'));
  // The loop hands the rig the area offset; album rooms are their own origin.
  assert.match(ROOM, /cameraRig\.frame\(\{ firstPerson, x: kid\.x, y: inRoom\(\) \? 0 : kidLocalY\(\), z: kid\.z, face: kid\.face,\s*area: inRoom\(\) \? null : currentArea\(\), aspect: w \/ h, dt \}\)/);   // day6: + y (two-storey hall)
  assert.match(ROOM, /projection = cam\.viewProj;/);
});

// ------------------------------------------------------------------ sky state
await test('skyState: 7 keyframes hit exactly, fields complete, phase names', () => {
  const sky = loadSky();
  assert.deepEqual(Array.from(sky.KEYFRAMES, k => k.hour), [0, 5.5, 7, 12, 16.5, 18.5, 20]);
  for (const k of sky.KEYFRAMES) {
    const s = sky.skyState(k.hour);
    assert.deepEqual([...s.zenith], [...k.zenith]); assert.deepEqual([...s.horizon], [...k.horizon]);
    assert.equal(s.stars, k.stars); assert.equal(s.lamp, k.lamp);
    for (const f of ['phase', 'sunDir', 'zenith', 'horizon', 'ambient', 'cloud', 'stars', 'windowWarmth', 'lamp']) assert.ok(f in s, f);
    near(Math.hypot(...s.sunDir), 1, 1e-12);
    assert.ok(Object.isFrozen(s) && Object.isFrozen(s.zenith));
  }
  assert.equal(sky.skyState(0).phase, 'night');
  assert.equal(sky.skyState(12).phase, 'day');
  assert.equal(sky.skyState(18.5).phase, 'dusk');
  assert.ok(sky.skyState(12).sunDir[1] > 0.8, 'sun high at noon');
  assert.ok(sky.skyState(0).moonDir[1] > 0.8 && sky.skyState(0).sunDir[1] < 0, 'moon high at midnight');
  assert.ok(sky.skyState(0).stars === 1 && sky.skyState(12).stars === 0);
  for (const junk of [NaN, 'x', undefined, Infinity]) assert.deepEqual(sky.skyState(junk), sky.skyState(0));
  assert.deepEqual(sky.skyState(24), sky.skyState(0));
  assert.deepEqual(sky.skyState(-1), sky.skyState(23));
});

await test('skyState: continuous across midnight (23:30 -> 00:30) and all day long', () => {
  const sky = loadSky();
  const delta = (a, b) => Math.max(...['zenith', 'horizon', 'cloud', 'sunColor'].flatMap(k => a[k].map((v, i) => Math.abs(v - b[k][i]))),
    ...['stars', 'ambient', 'lamp', 'windowWarmth', 'cloudAmount'].map(k => Math.abs(a[k] - b[k])));
  let worst = 0;
  for (let m = 23 * 60 + 30; m < 24 * 60 + 30; m++) worst = Math.max(worst, delta(sky.skyState(m / 60), sky.skyState((m + 1) / 60)));
  assert.ok(worst < 0.01, 'midnight step ' + worst);
  near(delta(sky.skyState(23.9999), sky.skyState(0)), 0, 1e-3);
  worst = 0;
  for (let m = 0; m < 24 * 60; m++) worst = Math.max(worst, delta(sky.skyState(m / 60), sky.skyState((m + 1) / 60)));
  assert.ok(worst < 0.03, 'per-minute step ' + worst);
  // The sun path is continuous too.
  for (let m = 0; m < 24 * 60; m++) {
    const a = sky.skyState(m / 60).sunDir, b = sky.skyState((m + 1) / 60).sunDir;
    assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 0.01);
  }
});

await test('hourNow: fractional hour from the shared houseCore clock', () => {
  const core = loadCore();
  core.clock.setFixedTime(new Date(2026, 11, 13, 16, 45, 0));
  const sky = loadSky(core);
  assert.equal(sky.hourNow(), 16.75);
  assert.equal(sky.skyState(sky.hourNow()).phase, 'dusk');
});

// ------------------------------------------------------------------ one phase for windows.js and magic.js
const OLD_MAGIC_PERIOD = h => (h < 6 || h >= 19) ? 'night' : (h < 8 || h >= 17) ? 'dusk' : 'day';
function windowsMode(hour, houseSky) {
  const core = loadCore();
  const fills = [];
  const ctx = new Proxy({}, { get: (t, k) => k in t ? t[k] : (k.startsWith('create') ? () => ({ addColorStop: (o, c) => fills.push(c) }) : () => {}),
    set: (t, k, v) => { t[k] = v; return true; } });
  const env = { Math, Number, Object, houseCore: core, gl: { deleteTexture() {} },
    paint: (w, h, fn) => (fn(ctx, w, h), {}), box() {}, sign() {}, matchMedia: () => ({ matches: false }), world: null, clock: 0 };
  if (houseSky) env.houseSky = houseSky;
  vm.createContext(env);
  vm.runInContext(WINDOWS + '\n;globalThis.__w = windowView;', env);
  env.__w(7, hour);
  return ['#5bacc9', '#7873a0', '#151c43'].indexOf(fills[0]);       // skies[mode][0]
}
function magicFrame(hour, houseSky) {
  const boxes = [];
  const ctx2d = new Proxy({}, { get: (t, k) => k in t ? t[k] : (k.startsWith('create') ? () => ({ addColorStop() {} }) : () => {}),
    set: (t, k, v) => (t[k] = v, true) });
  const env = { console, Math, Number, Array, Object, String, isFinite, Date,
    document: { createElement: () => ({}) }, desk: {}, world: { id: 1, flowers: 3 }, clock: 10, firstPerson: false,
    kid: { x: 0, z: 0 }, scene: '花园', colors: ['#a44b32', '#327275', '#91633f', '#704e71', '#3a587c', '#b36a31', '#56713d'],
    rooms: ['游戏室', '照片厅', '回忆馆', '日记室', '编程室', '音乐室', '花园'], panels: ['p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6'],
    wings: [{ side: -1, row: -10 }, { side: 1, row: 12 }, { side: 0, row: -23 }], currentArea: () => ({ x: 0, z: 0 }),
    box: (...a) => boxes.push(a), sign() {}, paint: (w, h, fn) => (fn(ctx2d, w, h), { w, h }), changeWorld: () => true };
  if (houseSky) env.houseSky = houseSky;
  vm.createContext(env);
  vm.runInContext(MAGIC + '\n;globalThis.__hm = houseMagic;', env);
  env.__hm.garden(hour);
  const garden = JSON.stringify(boxes);
  boxes.length = 0;
  env.__hm.hall(hour);
  return garden + JSON.stringify(boxes);
}

await test('phase: windows.js and magic.js agree at every hour, 16:00-17:00 included', () => {
  const sky = loadSky();
  const idx = { day: 0, dusk: 1, night: 2 };
  for (let h = 0; h < 24; h++) {
    assert.equal(sky.phase(h), OLD_MAGIC_PERIOD(h), 'integer hours keep magic.js periods @' + h);
    assert.equal(windowsMode(h, sky), idx[sky.phase(h)], 'window palette @' + h);
    assert.equal(windowsMode(h, null), idx[sky.phase(h)], 'window fallback (no houseSky) @' + h);
  }
  for (const h of [16, 16.25, 16.5, 16.75, 17, 18.99, 19, 5.99, 6, 7.99, 8]) {
    assert.equal(windowsMode(h, sky), idx[sky.phase(h)], '@' + h);
    assert.equal(windowsMode(h, null), idx[sky.phase(h)], 'fallback @' + h);
  }
  assert.equal(sky.phase(16), 'day'); assert.equal(sky.phase(16.5), 'dusk'); assert.equal(sky.phase(17), 'dusk');
  // magic.js: identical scene with or without houseSky (its VM tests have none).
  for (const h of [0, 3, 6, 7, 12, 16, 17, 18, 19, 23, 16.75]) assert.equal(magicFrame(h, sky), magicFrame(h, null), 'magic @' + h);
  assert.notEqual(magicFrame(12, sky), magicFrame(22, sky));
  // Wiring.
  assert.match(WINDOWS, /houseSky\.phase\(h\)/);
  assert.match(MAGIC, /houseSky\.phase\(h\)/);
});

// ------------------------------------------------------------------ shader ray == the real camera ray
await test('shader ray rebuild (ndc, tanHalfFov, aspect, uCamRot) == inverse(viewProj) ray', () => {
  const rig = loadRig();
  const cases = [];
  for (const pitch of [-0.9, 0.07, 0.7]) cases.push(() => { rig.setPitch(pitch); return rig.frame({ firstPerson: true, x: 2, z: -5, face: 2.1, aspect: 1.5 }); });
  for (const yaw of [0, 1.1, Math.PI, -2]) for (const aspect of [390 / 844, 1.6]) cases.push(() => {
    rig.setYaw(yaw); rig.setElevation(0.8); rig.resetHistory();
    return rig.frame({ x: 1, z: 3, area: { x: 19, z: -17 }, aspect });
  });
  for (const make of cases) {
    const f = make();
    const inv = M.inv([...f.viewProj]);
    for (const x of [-1, -0.4, 0, 0.7, 1]) for (const y of [-1, 0, 0.5, 1]) {
      // GLSL: normalize(uCamRot * vec3(ndc.x * tan * aspect, ndc.y * tan, -1))
      const shader = unit(rot3(f.cameraRotation, [x * f.tanHalfFov * f.aspect, y * f.tanHalfFov, -1]));
      const a = M.apply(inv, [x, y, -1, 1]), b = M.apply(inv, [x, y, 1, 1]);
      const truth = unit([0, 1, 2].map(i => b[i] / b[3] - a[i] / a[3]));
      const err = Math.acos(Math.min(1, shader.reduce((s, v, i) => s + v * truth[i], 0)));
      assert.ok(err < 2e-3, `ray error ${err} at ndc ${x},${y}`);
    }
  }
  // Positive pitch: the screen centre sees the sky (world y > 0).
  rig.setPitch(0.5);
  const up = rig.frame({ firstPerson: true, aspect: 1.6 });
  assert.ok(rot3(up.cameraRotation, [0, 0, -1])[1] > 0.45);
});

// ------------------------------------------------------------------ sky draw(): GL contract
function makeGl({ failCompile = false } = {}) {
  let programs = 0, buffers = 0;
  const st = { program: null, arrayBuffer: null, texture: null, enabled: new Set(), pointers: {}, uniforms: new Map(),
    depthTest: false, depthMask: true };
  const log = [], draws = [];
  const gl = {
    ARRAY_BUFFER: 'ARRAY_BUFFER', TEXTURE_2D: 'TEXTURE_2D', FLOAT: 'FLOAT', TRIANGLES: 'TRIANGLES', RGBA: 'RGBA',
    UNSIGNED_BYTE: 'UB', TEXTURE_MIN_FILTER: 1, LINEAR: 2, TEXTURE_WRAP_S: 3, TEXTURE_WRAP_T: 4, CLAMP_TO_EDGE: 5,
    VERTEX_SHADER: 'VS', FRAGMENT_SHADER: 'FS', COMPILE_STATUS: 'CS', LINK_STATUS: 'LS', STATIC_DRAW: 'SD',
    COLOR_BUFFER_BIT: 1, DEPTH_BUFFER_BIT: 2, DEPTH_TEST: 'DEPTH_TEST', MAX_VERTEX_ATTRIBS: 'MVA',
    createProgram: () => ({ id: 'p' + ++programs }), createShader: t => ({ t }), shaderSource() {}, compileShader() {},
    getShaderParameter: () => !failCompile, getProgramParameter: () => true, getShaderInfoLog: () => 'nope',
    attachShader() {}, linkProgram() {}, getParameter: k => k === 'MVA' ? 8 : 0,
    useProgram: p => { log.push('useProgram:' + p.id); st.program = p; },
    getUniformLocation: (p, n) => ({ prog: p.id, n }),
    getAttribLocation: (p, n) => ({ pos: 0, normal: 1, uv: 2, aPos: 0 })[n] ?? -1,
    enableVertexAttribArray: l => st.enabled.add(l), disableVertexAttribArray: l => st.enabled.delete(l),
    vertexAttribPointer: (l, size, type, norm, stride, off) => { st.pointers[l] = { buf: st.arrayBuffer, size, stride, off }; },
    createBuffer: () => ({ buffer: ++buffers }), bindBuffer: (t, b) => { st.arrayBuffer = b; }, bufferData() {},
    createTexture: () => ({}), deleteTexture() {}, bindTexture: (t, x) => { st.texture = x; }, texImage2D() {}, texParameteri() {},
    enable: c => { log.push('enable:' + c); if (c === 'DEPTH_TEST') st.depthTest = true; },
    disable: c => { log.push('disable:' + c); if (c === 'DEPTH_TEST') st.depthTest = false; },
    depthMask: b => { log.push('depthMask:' + b); st.depthMask = b; },
    viewport() {}, clearColor() {}, clear() {},
    drawArrays: (mode, first, n) => {
      log.push('drawArrays:' + n);
      const attrs = {};
      for (const l of [...st.enabled].sort()) attrs[l] = st.pointers[l];
      draws.push(JSON.stringify({ program: st.program?.id, attrs, texture: st.texture, depthTest: st.depthTest,
        depthMask: st.depthMask, uniforms: [...st.uniforms.entries()].filter(([k]) => k.startsWith(st.program?.id + ':')).sort(), mode, first, n }));
    },
  };
  const set = (u, v) => {
    if (!u) return;
    assert.equal(u.prog, st.program?.id, `uniform ${u.n} set while another program is bound`);
    st.uniforms.set(u.prog + ':' + u.n, Array.from(Float32Array.from(v)));
  };
  gl.uniformMatrix4fv = (u, t, m) => set(u, m);
  gl.uniformMatrix3fv = (u, t, m) => set(u, m);
  gl.uniform1f = (u, v) => set(u, [v]);
  gl.uniform3fv = (u, v) => set(u, v);
  return { gl, st, log, draws };
}

await test('houseSky.draw: own program, depth off then restored, 3 vertices, compiled once', () => {
  const sky = loadSky();
  const rig = loadRig();
  const { gl, st, log, draws } = makeGl();
  st.depthTest = true;
  const main = gl.createProgram(); gl.useProgram(main);
  const cam = rig.frame({ firstPerson: true, aspect: 1.5 });
  assert.equal(sky.draw(gl, cam, { hour: 22, time: 5 }), true);
  const d = JSON.parse(draws[0]);
  assert.equal(d.program, 'p2'); assert.equal(d.n, 3); assert.equal(d.depthTest, false); assert.equal(d.depthMask, false);
  assert.deepEqual(Object.keys(d.attrs), ['0'], 'only the sky attribute is enabled during the draw');
  assert.equal(d.attrs[0].size, 2);
  const u = Object.fromEntries(d.uniforms.map(([k, v]) => [k.split(':')[1], v]));
  assert.deepEqual(u.uCamRot, Array.from(cam.cameraRotation));
  assert.equal(u.uTime[0], 5); assert.equal(u.uStars[0], Math.fround(sky.skyState(22).stars));
  assert.equal(st.depthTest, true); assert.equal(st.depthMask, true);
  const tail = log.slice(log.indexOf('disable:DEPTH_TEST'));
  assert.deepEqual(tail, ['disable:DEPTH_TEST', 'depthMask:false', 'drawArrays:3', 'depthMask:true', 'enable:DEPTH_TEST']);
  sky.draw(gl, cam, { hour: 12, time: 99, reduced: true });
  assert.equal(JSON.parse(draws[1]).uniforms.find(([k]) => k.endsWith(':uTime'))[1][0], 0, 'reduced motion: still sky');
  assert.equal(log.filter(x => x === 'useProgram:p2').length, 2);
  const again = makeGl();
  let made = 0; const create = again.gl.createProgram; again.gl.createProgram = () => (made++, create());
  sky.draw(again.gl, cam, {}); sky.draw(again.gl, cam, {});
  assert.equal(made, 1, 'one program per context');
  // A shader that fails to compile: no throw, no draw, no retry every frame.
  const bad = makeGl({ failCompile: true });
  assert.equal(sky.draw(bad.gl, cam, {}), false);
  assert.equal(sky.draw(bad.gl, cam, {}), false);
  assert.equal(bad.draws.length, 0);
  assert.equal(sky.draw(null, cam), false); assert.equal(sky.draw(gl, null), false);
});

// room.js in a vm (same environment as b0a-test), with sky.js and camera-rig.js.
function loadRoom() {
  const sim = makeGl();
  const ctx2d = new Proxy({}, { get: (t, k) => k in t ? t[k] : () => ({ addColorStop() {} }), set: (t, k, v) => (t[k] = v, true) });
  const el = () => ({ textContent: '', hidden: false, addEventListener() {}, getContext: () => ctx2d });
  const canvas = { width: 0, height: 0, clientWidth: 100, clientHeight: 50, getContext: () => sim.gl };
  const env = {
    Math, Number, Object, Array, Float32Array, JSON, Set, Map, WeakMap, Date, parseInt, isFinite, console,
    performance: { now: () => 0 }, devicePixelRatio: 1, __listeners: {},
    addEventListener(type, fn) { (env.__listeners[type] ||= []).push(fn); },
    document: { getElementById: id => id === 'room' ? canvas : el(), createElement: () => ({ width: 0, height: 0, getContext: () => ctx2d }) },
  };
  env.window = env;
  vm.createContext(env);
  vm.runInContext(GAMES_SRC, env);
  vm.runInContext(CORE, env);
  vm.runInContext(SKY, env);
  vm.runInContext(RIG, env);
  vm.runInContext(ROOM + `
;globalThis.__room = { draw, drawSky, CUBE, QUAD, translate, resetGlCache, perfBegin, perfEnd, paint };
globalThis.__rig = cameraRig;`, env, { filename: 'room.js' });
  return { env, sim, R: env.__room, rig: env.__rig };
}

await test('room.js: the sky pass leaves the main program state exactly as before (first frame too)', () => {
  const run = (withSky, warm) => {
    const x = loadRoom();
    const { R, rig, sim } = x;
    sim.st.depthTest = true;
    const tex = R.paint(4, 4, () => {});
    if (warm) { R.draw(R.CUBE, R.translate(0, 0, 0), [1, 0, 0]); R.draw(R.QUAD, R.translate(1, 0, 0), null, tex, 1); }
    if (withSky) R.drawSky(rig.frame({ x: 0, z: 15, aspect: 2 }));
    R.draw(R.CUBE, R.translate(2, 0, 0), [0.2, 0.4, 0.6], null, 0.5);
    R.draw(R.QUAD, R.translate(3, 0, 0), null, tex, 1);
    R.draw(R.CUBE, R.translate(4, 0, 0), [0.2, 0.4, 0.6], null, 0.5);
    return sim.draws.filter(d => JSON.parse(d).program === 'p1');
  };
  for (const warm of [false, true]) {
    const plain = run(false, warm), sky = run(true, warm);
    assert.equal(sky.length, plain.length);
    for (let i = 0; i < plain.length; i++) assert.equal(sky[i], plain[i], `warm=${warm} main draw #${i}`);
  }
  // __perf: one extra draw, one triangle, tagged 'sky'.
  const { R, rig, env } = loadRoom();
  R.perfBegin();
  R.drawSky(rig.frame({ aspect: 2 }));
  R.perfEnd(1);
  assert.equal(env.__perf.draws, 1); assert.equal(env.__perf.tris, 1);
  assert.deepEqual({ ...env.__perf.groups.sky }, { draws: 1, tris: 1 });
  // Loop order: camera -> sky -> depth test on -> main viewProj upload.
  const loop = ROOM.slice(ROOM.indexOf('function loop('));
  const at = s => { const i = loop.indexOf(s); assert.ok(i > 0, s); return i; };
  assert.ok(at('gl.clear(') < at('cameraRig.frame(') && at('cameraRig.frame(') < at('drawSky(cam)') &&
    at('drawSky(cam)') < at('gl.enable(gl.DEPTH_TEST)') && at('gl.enable(gl.DEPTH_TEST)') < at('gl.uniformMatrix4fv(U.viewProj'));
  assert.match(ROOM, /finally \{\s*gl\.depthMask\(true\);\s*resetGlCache\(\);/);
});

// ------------------------------------------------------------------ input wiring
await test('keyboard: Q / Z / X / Home only in the plain world, never with modifiers', () => {
  const kd = ROOM.slice(ROOM.indexOf("addEventListener('keydown'"), ROOM.indexOf('const machineBlocks'));
  const at = s => { const i = kd.indexOf(s); assert.ok(i >= 0, s); return i; };
  const cam = at("['KeyQ', 'KeyZ', 'KeyX', 'Home']");
  for (const gate of ["getElementById('desk').open || switching", 'if (playing)', 'if (menuOpen)', 'if (shown >= 0)']) assert.ok(at(gate) < cam, gate);
  const block = kd.slice(cam, kd.indexOf('destination = null;', cam));
  assert.match(block, /if \(e\.ctrlKey \|\| e\.metaKey \|\| e\.altKey \|\| e\.shiftKey\) return;/);
  assert.match(block, /cameraRig\.recenter\(firstPerson\)/);
  assert.match(block, /keys\.add\(e\.code\)/);
  // Held Q / Z are applied inside update(), which already stops for menus, dialogs and the viewer.
  const upd = ROOM.slice(ROOM.indexOf('function update(dt)'));
  assert.ok(upd.indexOf('if (switching || menuOpen || desk.open || shown >= 0) return;') < upd.indexOf("held('KeyQ') - held('KeyZ')"));
  assert.match(upd, /cameraRig\.LOOK_SPEED \* dt/);
  assert.equal(loadRig().LOOK_SPEED, 1.4);
});

await test('pointer gestures: per-pointer max travel, tap slop, drag look, pinch zoom, wheel', () => {
  const g = HOME.slice(HOME.indexOf('const pointers=new Map()'), HOME.indexOf('requestAnimationFrame(loop);'));
  assert.match(g, /TAP_SLOP=\{mouse:6,pen:6,touch:12\}/);
  assert.match(g, /p\.max=Math\.max\(p\.max,Math\.hypot\(p\.x-p\.sx,p\.y-p\.sy\)\)/, 'max over the whole gesture');
  assert.match(g, /!start\.tap \|\| start\.max>start\.slop/, 'click only if it never travelled');
  assert.match(g, /for\(const q of pointers\.values\(\)\) q\.tap=false;/, 'a second finger cancels taps');
  assert.match(g, /cameraRig\.lookUp\(look-p\.looked,firstPerson\)/);
  assert.match(g, /const look=-dy\*cameraRig\.DRAG_LOOK;/);
  assert.match(g, /if\(p\.touch\) \{ dx=band\(dx\); dy=band\(dy\); \}/);
  assert.match(g, /if\(e\.ctrlKey \|\| e\.metaKey \|\| !cameraInput\(\)\) return;/, 'Ctrl+wheel stays browser zoom');
  assert.match(g, /\{passive:false\}/);
  assert.match(g, /cameraInput=\(\)=>!menuOpen && !switching && shown<0 && !playing && !desk\.open/);
  assert.equal(loadRig().DRAG_LOOK, 0.005);
  // Dead band maths (same expression as home.js).
  const band = v => Math.sign(v) * Math.max(0, Math.abs(v) - 12);
  assert.equal(band(8), 0); assert.equal(band(-11) + 0, 0); assert.equal(band(74), 62); assert.equal(band(-30), -18);
  // touch-check "two fingers steer and walk": a 74 px canvas swipe still turns > .15 rad.
  assert.ok(band(74) * 0.006 > 0.15);
  // The joystick swallows its own pointer, so it never joins a pinch.
  assert.match(TOUCH, /for\(const b of \[actBtn,viewBtn,centerBtn\]\)b\.addEventListener\('pointerdown',e=>e\.stopPropagation\(\)\)/);
  assert.match(TOUCH, /e\.preventDefault\(\);e\.stopPropagation\(\);\s*pid=e\.pointerId;/);
});

await test('touch ◎ button: recenters, and clears V / action / stick / prompt in portrait, 320 px and landscape', () => {
  assert.match(TOUCH, /centerBtn=element\('button','◎',root,/);
  assert.match(TOUCH, /cameraRig\.recenter\(firstPerson\)/);
  assert.match(TOUCH, /centerBtn\.setAttribute\('aria-label','视角回中'\)/);
  const num = (block, prop) => Number(block.match(new RegExp('(?<![\\w-])' + prop + ':calc\\((\\d+)px'))?.[1] ??
    block.match(new RegExp('(?<![\\w-])' + prop + ':(\\d+)px'))[1]);      // not max-height
  const rule = TOUCH_CSS.slice(TOUCH_CSS.indexOf('#touchPad #touchRecenter{'));
  const portrait = rule.slice(0, rule.indexOf('}'));
  const land = rule.slice(rule.indexOf('@media (orientation:landscape)'));
  const box = (W, H, right, bottom, w, h) => ({ l: W - right - w, r: W - right, t: H - bottom - h, b: H - bottom });
  const left = (W, H, l, bottom, w, h) => ({ l, r: l + w, t: H - bottom - h, b: H - bottom });
  const apart = (a, b) => a.r <= b.l || b.r <= a.l || a.b <= b.t || b.b <= a.t;
  for (const [W, H] of [[390, 844], [320, 568], [360, 640]]) {
    const me = box(W, H, num(portrait, 'right'), num(portrait, 'bottom'), num(portrait, 'width'), num(portrait, 'height'));
    assert.ok(me.l >= 0 && me.t >= 0, 'inside the screen');
    assert.ok(apart(me, box(W, H, 88, 136, 44, 44)), 'V');
    assert.ok(apart(me, box(W, H, 14, 124, 64, 64)), 'action');
    assert.ok(apart(me, left(W, H, 16, 76, 108, 108)), 'stick');
    assert.ok(apart(me, box(W, H, 14, 72, 150, 40)), 'lobby button');
    assert.ok(me.b <= H - 136 + 2 && me.t >= H - 200, 'below the raised prompt (bottom 200 px)');
  }
  for (const [W, H] of [[844, 390], [568, 320], [667, 375]]) {
    const me = box(W, H, num(land, 'right'), num(land, 'bottom'), num(land, 'width'), num(land, 'height'));
    assert.ok(me.l >= 0 && me.t >= 0);
    assert.ok(apart(me, box(W, H, 84, 129, 44, 44)), 'V');
    assert.ok(apart(me, box(W, H, 16, 120, 58, 58)), 'action');
    assert.ok(apart(me, left(W, H, 20, 70, 96, 96)), 'stick');
    assert.ok(apart(me, box(W, H, 14, 72, 150, 40)), 'lobby button');
    const promptW = Math.min(0.52 * W, W - 280);
    assert.ok(apart(me, { l: (W - promptW) / 2, r: (W + promptW) / 2, t: H - 18 - 60, b: H - 18 }), 'prompt');
  }
});

// ------------------------------------------------------------------ compatibility
await test('compatibility: script order, DPR cap 2, save format, companion-test shapes, house.js untouched', () => {
  const order = [...INDEX.matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1]);
  const at = n => order.indexOf(n);
  assert.ok(at('world-core.js') < at('sky.js') && at('sky.js') < at('camera-rig.js') && at('camera-rig.js') < at('room.js'));
  for (const user of ['view.js', 'home.js', 'touch.js', 'windows.js', 'magic.js', 'saves.js', 'gallery.js']) assert.ok(at('camera-rig.js') < at(user), user);
  assert.match(ROOM, /window\.__renderConfig = \{ maxDpr: 2 \}/);
  // Saves still hold only where the kid stands; no camera state is stored.
  const save = SAVES.slice(SAVES.indexOf('function savePosition()'), SAVES.indexOf('setInterval(savePosition'));
  assert.match(save, /x: round\(kid\.x\), z: round\(kid\.z\), face: round\(kid\.face\),\s*scene, album: inRoom\(\) \? albums\[place\]\.name : null, page,/);
  for (const s of [RIG, SKY, ROOM, HOME, TOUCH, VIEW]) assert.doesNotMatch(s, /pitch[^\n]*localStorage|localStorage[^\n]*(pitch|elevation|arm)/);
  assert.ok(HOUSE.match(/function interior\(area,x,z\) \{[\s\S]*?\n\}\n/));
  assert.ok(HOUSE.match(/const hall = [\s\S]*?\n\}\);\n/));
  // The hall's draw hour is checked by behaviour in "B1 regression" below.
  assert.doesNotMatch(HOUSE, /houseMagic\.hall\(houseCore\.clock\.hours\(\)\)/);
  // The old camera() is still in room.js as the reference for the rig.
  assert.match(ROOM, /function camera\(x, y, z, tilt\)/);
});

// ------------------------------------------------------------------ review regressions (B1 / B2 / B3 + suggestions)
await test('B1 regression: at 16:30-16:59 every draw entry gets the same fractional dusk hour', () => {
  for (const [h, m] of [[16, 30], [16, 40], [16, 59], [16, 10], [18, 59], [7, 45]]) {
    const core = loadCore();
    core.clock.setFixedTime(new Date(2026, 11, 13, h, m, 0));
    const sky = loadSky(core);
    const want = h + m / 60, phase = sky.phase(want);
    assert.equal(sky.hourNow(), want);
    if (h === 16 && m >= 30) assert.equal(phase, 'dusk', `${h}:${m} is dusk`);
    // home.js drawScene('花园'): the hour handed to the garden.
    const seen = [];
    const homeEnv = { houseCore: core, houseSky: sky, houseMagic: { garden: x => seen.push(['garden', x]) } };
    vm.createContext(homeEnv);
    const ds = HOME.slice(HOME.indexOf('function drawScene(scene) {'), HOME.indexOf('\n}\n', HOME.indexOf('function drawScene(scene) {')) + 3);
    vm.runInContext(ds + ';drawScene("花园");', homeEnv);
    // house.js drawHall: the hall magic call, as written.
    const hallCall = HOUSE.match(/\n\s*(houseMagic\.hall\([^\n]*\);)\n\}\nfunction drawHouse/)[1];
    const houseEnv = { houseCore: core, houseSky: sky, houseMagic: { hall: x => seen.push(['hall', x]) } };
    vm.createContext(houseEnv);
    vm.runInContext(hallCall, houseEnv);
    assert.deepEqual(seen, [['garden', want], ['hall', want]], `${h}:${m}`);
    // windows.js / magic.js default hour (no explicit hour) == the sky's hour.
    const idx = { day: 0, dusk: 1, night: 2 };
    const fills = [];
    const ctx = new Proxy({}, { get: (t, k) => k in t ? t[k] : (k.startsWith('create') ? () => ({ addColorStop: (o, c) => fills.push(c) }) : () => {}),
      set: (t, k, v) => { t[k] = v; return true; } });
    const wEnv = { Math, Number, Object, houseCore: core, houseSky: sky, gl: { deleteTexture() {} },
      paint: (w, hh, fn) => (fn(ctx, w, hh), {}), box() {}, sign() {}, matchMedia: () => ({ matches: false }), world: null, clock: 0 };
    vm.createContext(wEnv);
    vm.runInContext(WINDOWS + '\n;globalThis.__w = windowView;', wEnv);
    wEnv.__w(7);
    assert.equal(['#5bacc9', '#7873a0', '#151c43'].indexOf(fills[0]), idx[phase], `window @${h}:${m}`);
    const boxes = [];
    const ctx2d = new Proxy({}, { get: (t, k) => k in t ? t[k] : (k.startsWith('create') ? () => ({ addColorStop() {} }) : () => {}),
      set: (t, k, v) => (t[k] = v, true) });
    const mEnv = { console, Math, Number, Array, Object, String, isFinite, Date, houseCore: core, houseSky: sky,
      document: { createElement: () => ({}) }, desk: {}, world: { id: 1, flowers: 3 }, clock: 10, firstPerson: false,
      kid: { x: 0, z: 0 }, scene: '花园', colors: ['#a44b32', '#327275', '#91633f', '#704e71', '#3a587c', '#b36a31', '#56713d'],
      rooms: ['游戏室', '照片厅', '回忆馆', '日记室', '编程室', '音乐室', '花园'], panels: ['p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6'],
      wings: [{ side: -1, row: -10 }, { side: 1, row: 12 }, { side: 0, row: -23 }], currentArea: () => ({ x: 0, z: 0 }),
      box: (...a) => boxes.push(a), sign() {}, paint: (w, hh, fn) => (fn(ctx2d, w, hh), { w, h: hh }), changeWorld: () => true };
    vm.createContext(mEnv);
    vm.runInContext(MAGIC + '\n;globalThis.__hm = houseMagic;', mEnv);
    const frame = fn => { boxes.length = 0; fn(); return JSON.stringify(boxes); };
    assert.equal(frame(() => mEnv.__hm.garden()), frame(() => mEnv.__hm.garden(want)), `garden @${h}:${m}`);
    assert.equal(frame(() => mEnv.__hm.hall()), frame(() => mEnv.__hm.hall(want)), `hall @${h}:${m}`);
    if (h === 16 && m >= 30) assert.notEqual(frame(() => mEnv.__hm.garden()), frame(() => mEnv.__hm.garden(16)), 'dusk, not day');
  }
  // houseCore.clock.hours() keeps its integer meaning.
  const core = loadCore(); core.clock.setFixedTime(new Date(2026, 11, 13, 16, 40, 0));
  assert.equal(core.clock.hours(), 16);
});

await test('B2 regression: a pinch during the recenter ease keeps its arm; the other axes still ease', () => {
  const rig = loadRig();
  rig.reset(); rig.setElevation(rig.ELEVATION_MIN); rig.setArm(13);
  const elev0 = rig.elevation;
  rig.recenter(false);
  assert.equal(rig.easing, true);
  rig.update(0.016);
  rig.setArm(6);                               // the pinch, mid-ease
  assert.equal(rig.arm, 6);
  for (let i = 0; i < 4; i++) rig.update(0.0125);   // 50 ms
  assert.equal(rig.arm, 6, 'the arm is not pulled back');
  assert.notEqual(rig.elevation, elev0, 'the elevation still eases');
  for (let i = 0; i < 400; i++) rig.update(0.016);
  assert.equal(rig.arm, 6);
  near(rig.elevation, rig.DEFAULT_ELEVATION, 1e-9, 'elevation reached its default');
  assert.equal(rig.easing, false);
  // Only a valid arm cancels; junk leaves the ease alone.
  rig.recenter(false); rig.setArm(NaN); assert.equal(rig.easing, true);
  // Drag (elevation) + pinch (arm) both during the ease: nothing is left to ease.
  rig.reset(); rig.setArm(13); rig.recenter(false);
  rig.lookUp(0.1, false); assert.equal(rig.easing, true);
  rig.setArm(6); assert.equal(rig.easing, false);
  rig.update(0.5); assert.equal(rig.arm, 6);
  // Wheel zoom: unchanged behaviour (also cancels the arm ease).
  rig.reset(); rig.setArm(11); rig.recenter(false); rig.zoomBy(0.5);
  const a = rig.arm; rig.update(0.5); assert.equal(rig.arm, a);
});

await test('B3 regression: no reversed smoothstep edges anywhere in the sky shaders', () => {
  const { vertex, fragment } = loadSky().shaderSource;
  let n = 0;
  for (const src of [vertex, fragment]) {
    for (const m of src.matchAll(/smoothstep\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*,/g)) {
      n++;
      assert.ok(Number(m[1]) < Number(m[2]), 'edge0 < edge1: ' + m[0]);
    }
  }
  assert.ok(n >= 6, 'literal smoothsteps found: ' + n);
  assert.match(fragment, /\(1\.0 - smoothstep\(0\.0, 0\.17, d\)\)/, 'star falloff, written safely');
});

await test('keyboard: Shift+Q / Shift+Z / Shift+X / Shift+Home do nothing; plain keys work', () => {
  const run = (code, mods = {}) => {
    const { env, rig } = loadRoom();
    vm.runInContext('let shown = -1, switching = false, firstPerson = false; menuOpen = false;', env);
    rig.reset(); rig.setElevation(1.2);
    let prevented = false;
    const e = { code, repeat: false, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false,
      preventDefault() { prevented = true; }, ...mods };
    for (const fn of env.__listeners.keydown) fn(e);
    return { easing: rig.easing, held: vm.runInContext('[...keys]', env), prevented };
  };
  for (const code of ['KeyQ', 'KeyZ', 'KeyX', 'Home']) {
    for (const mod of ['shiftKey', 'ctrlKey', 'metaKey', 'altKey']) {
      const r = run(code, { [mod]: true });
      assert.equal(r.easing, false, `${mod}+${code}: no recenter`);
      assert.equal(r.held.includes(code), false, `${mod}+${code}: not held`);
      assert.equal(r.prevented, false, `${mod}+${code}: browser keeps it`);
    }
  }
  assert.equal(run('KeyX').easing, true);
  assert.equal(run('Home').prevented, true);
  assert.deepEqual([...run('KeyQ').held], ['KeyQ']);
});

// home.js canvas gestures, cut out of home.js and run against the real rig.
function loadGestures(state = {}) {
  const listeners = {}, captured = [], clicks = [];
  const rig = loadRig();
  const env = {
    Math, Map, Number, Object, cameraRig: rig, clamp: (v, a, b) => Math.min(b, Math.max(a, v)),
    menuOpen: false, switching: false, shown: -1, playing: false, desk: { open: false }, firstPerson: false,
    kid: { x: 0, z: 0, face: 0 }, projection: {}, scene: '大厅', destination: null,
    inRoom: () => false, clickWorld: e => clicks.push(e.pointerId), hitPlane: () => null, requestAnimationFrame() {},
    canvas: { setPointerCapture: id => captured.push(id), addEventListener(t, fn) { (listeners[t] ||= []).push(fn); } },
    ...state,
  };
  vm.createContext(env);
  const src = HOME.slice(HOME.indexOf('const pointers=new Map()'), HOME.indexOf('requestAnimationFrame(loop);'));
  vm.runInContext(src + '\n;globalThis.__g = { pointers, get drag() { return drag; }, get pinch() { return pinch; } };', env);
  const ev = (id, x, y, more = {}) => ({ pointerId: id, clientX: x, clientY: y, button: 0, pointerType: 'touch', ...more });
  return { env, rig, g: env.__g, listeners, captured, clicks, ev };
}

await test('gestures: down and up share the cameraInput() gate; lostpointercapture cleans up', () => {
  // Gate on pointerdown: nothing is tracked or captured while a game / desk / menu / viewer is up.
  for (const block of [{ playing: true }, { desk: { open: true } }, { menuOpen: true }, { shown: 0 }, { switching: true }]) {
    const G = loadGestures(block);
    G.env.canvas.onpointerdown(G.ev(1, 10, 10));
    assert.equal(G.g.pointers.size, 0, JSON.stringify(block));
    assert.deepEqual(G.captured, []);
  }
  // Gate on pointerup: a tap that starts in the world but ends after a dialog opened does not click.
  {
    const G = loadGestures();
    G.env.canvas.onpointerdown(G.ev(1, 10, 10));
    G.env.playing = true;
    G.env.canvas.onpointerup(G.ev(1, 10, 10));
    assert.deepEqual(G.clicks, []); assert.equal(G.g.pointers.size, 0);
    G.env.playing = false;
    G.env.canvas.onpointerdown(G.ev(2, 10, 10));
    G.env.canvas.onpointerup(G.ev(2, 11, 11));
    assert.deepEqual(G.clicks, [2], 'a plain tap still clicks');
  }
  // lostpointercapture without pointerup: the pointer is forgotten, the pinch ends, the other finger drags on.
  {
    const G = loadGestures();
    assert.equal(G.listeners.lostpointercapture.length, 1);
    const lost = G.listeners.lostpointercapture[0];
    G.env.canvas.onpointerdown(G.ev(1, 0, 0));
    G.env.canvas.onpointerdown(G.ev(2, 100, 0));
    assert.ok(G.g.pinch);
    lost(G.ev(2, 100, 0));
    assert.equal(G.g.pointers.size, 1); assert.equal(G.g.pinch, null);
    assert.equal(G.g.drag, G.g.pointers.get(1));
    lost(G.ev(1, 0, 0));
    assert.equal(G.g.pointers.size, 0); assert.equal(G.g.drag, null);
    // The normal order (pointerup, then lostpointercapture) is harmless.
    G.env.canvas.onpointerdown(G.ev(3, 5, 5));
    G.env.canvas.onpointerup(G.ev(3, 5, 5));
    lost(G.ev(3, 5, 5));
    assert.equal(G.g.pointers.size, 0); assert.equal(G.g.drag, null); assert.deepEqual(G.clicks, [3]);
  }
});

await test('gestures: a pinch during the recenter ease wins over the ease (home.js -> rig)', () => {
  const G = loadGestures();
  G.rig.reset(); G.rig.setArm(11); G.rig.setElevation(1.2);
  G.rig.recenter(false);
  G.rig.update(0.016);
  G.env.canvas.onpointerdown(G.ev(1, 0, 0));
  G.env.canvas.onpointerdown(G.ev(2, 100, 0));
  const start = G.rig.arm;
  G.env.canvas.onpointermove(G.ev(2, 200, 0));        // fingers twice as far apart: arm halves
  const pinched = G.rig.arm;
  near(pinched, Math.max(start / 2, G.rig.ARM_MIN), 1e-9, 'pinch arm');
  for (let i = 0; i < 4; i++) G.rig.update(0.0125);  // 50 ms of recenter ease
  assert.equal(G.rig.arm, pinched, 'not pulled back to the default arm');
  assert.ok(G.rig.elevation < 1.2, 'elevation keeps easing back');
});

console.log(`b1a-test: ${passed} passed`);
