// B2 part 2: 360° third-person orbit, camera-relative walking, closest-hit picking,
// two-sided signs, threshold mats and the wooden base.
//   node tools/b2-test.mjs
// The real scripts run in a Node vm against a fake GL. Taps are made by projecting
// a known spot to screen pixels and clicking there. No browser, no dependencies.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = name => readFileSync(new URL('../arcade/' + name, import.meta.url), 'utf8');
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (error) { failed++; console.log('  ✗ ' + name + '\n' + (error.stack || error)); }
}
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} vs ${b}`);

// ------------------------------------------------------------------ DOMMatrix, the two methods picking uses
class Matrix {
  constructor(m) { this.m = [...m]; }
  transformPoint({ x, y, z, w = 1 }) {
    const m = this.m, at = r => m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r] * w;
    return { x: at(0), y: at(1), z: at(2), w: at(3) };
  }
  inverse() {                                        // Gauss-Jordan, column-major
    const a = [0, 1, 2, 3].map(r => [...[0, 1, 2, 3].map(c => this.m[c * 4 + r]), ...[0, 1, 2, 3].map(c => +(c === r))]);
    for (let c = 0; c < 4; c++) {
      let p = c;
      for (let r = c + 1; r < 4; r++) if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r;
      [a[c], a[p]] = [a[p], a[c]];
      a[c] = a[c].map((v, _, row) => v / row[c]);
      for (let r = 0; r < 4; r++) if (r !== c) { const k = a[r][c]; a[r] = a[r].map((v, i) => v - k * a[c][i]); }
    }
    const out = [];
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) out[c * 4 + r] = a[r][4 + c];
    return new Matrix(out);
  }
}

// ------------------------------------------------------------------ the house without a browser
function load({ colliders = true } = {}) {
  const draws = [], state = { model: null, useTex: 0, color: null, tex: null };
  let textures = 0;
  const known = {
    getShaderParameter: () => true, checkFramebufferStatus: () => 'FRAMEBUFFER_COMPLETE', getUniformLocation: (p, n) => n, getAttribLocation: () => 0,
    createBuffer: () => ({}), createShader: () => ({}), createProgram: () => ({}), createTexture: () => ({ id: ++textures }),
    uniform1f: (n, v) => { state[n] = v; }, uniform3fv: (n, v) => { state.color = [...v]; },
    uniformMatrix4fv: (n, t, m) => { if (n === 'model') state.model = [...m]; },
    bindTexture: (t, tex) => { state.tex = tex; },
    drawArrays: (mode, first, count) => draws.push({ model: state.model, count,
      tex: state.useTex ? state.tex : null, color: state.useTex ? null : state.color }),
  };
  const gl = new Proxy(known, { get: (t, k) => k in t ? t[k] : /^[A-Z0-9_]+$/.test(k) ? k : () => {} });
  const texts = [];
  const ctx2d = new Proxy({ fillText: s => texts.push(s) }, {
    get: (t, k) => k in t ? t[k] : () => ({ addColorStop() {} }), set: (t, k, v) => (t[k] = v, true) });
  const el = () => ({ textContent: '', hidden: false, addEventListener() {}, getContext: () => ctx2d });
  const canvas = { width: 1280, height: 850, clientWidth: 1280, clientHeight: 850, getContext: () => gl };
  const env = vm.createContext({
    console, performance: { now: () => 0 }, devicePixelRatio: 1, addEventListener() {}, DOMMatrix: Matrix,
    localStorage: { getItem: () => null, setItem() {} },
    document: { getElementById: id => id === 'room' ? canvas : el(),
      createElement: () => ({ width: 0, height: 0, getContext: () => ctx2d }) },
  });
  env.window = env;
  const run = (code, filename = 'b2-fixture') => vm.runInContext(code, env, { filename });
  for (const f of ['games.js', 'world-core.js', 'camera-rig.js']) run(read(f), f);
  if (colliders) run(read('colliders.js'), 'colliders.js');
  run(read('room.js'), 'room.js');
  run(read('view.js'), 'view.js');
  run(`
    const WALL = 13.2, GZ = -5, EASEL = {x: WALL + 2.2, z: GZ + 1.1};
    let place = -1, page = 0, items = [], world = {shirt: '#e52521'};
    const inRoom = () => place >= 0, galleryEnd = () => WALL + 16;
    const sign = (tex, x, y, z, w, h) => draw(QUAD, mul(translate(x, y, z), scale(w, h, 1)), null, tex, 1);
    const roomSign = null, COLORS = [];
    const houseSky = {hourNow: () => 12};
    const windowView = () => {}, visitor = () => {}, codingBench = {draw() {}};
    const upright = () => {}, readingCorner = () => {};
  `);
  const home = read('home.js');
  run(home.slice(0, home.indexOf('const chairX')), 'home.js');
  run('const chairX = -6.5, chairZ = -2.65;');
  run(read('memories.js'), 'memories.js');
  const gallery = read('gallery.js');
  run(gallery.slice(gallery.indexOf('function floorStrip('), gallery.indexOf('function sign(')) +
    gallery.slice(gallery.indexOf('function fit('), gallery.indexOf('function drawDoor(')) +
    gallery.slice(gallery.indexOf('function drawGallery()'), gallery.indexOf('// ---------------------------------------------------------------- walking')));
  run(read('magic.js'), 'magic.js');
  run(read('gameroom-decor.js'), 'gameroom-decor.js');
  run(read('house.js'), 'house.js');

  const frame = () => run(`(() => {
    let cam = cameraRig.frame({firstPerson, x: kid.x, z: kid.z, face: kid.face,
      area: inRoom() ? null : currentArea(), aspect: 1280 / 850, dt: 1 / 60});
    cam = houseCutaway.apply(cam, 1 / 60);
    projection = cam.viewProj;
  })()`);
  const stand = (scene, x, z, yaw = 0) => {
    run(`scene = ${JSON.stringify(scene)}; Object.assign(kid, {x: ${x}, z: ${z}, face: Math.PI, moving: false});
      cameraRig.reset(); cameraRig.setYaw(${yaw});`);
    frame();
  };
  // Screen pixel of a spot given in the current area's coordinates.
  const pixel = (x, y, z) => {
    const p = new Matrix(run('projection')).transformPoint({ x, y, z });
    assert.ok(p.w > 0, 'the spot is in front of the camera');
    return { clientX: (p.x / p.w + 1) * 640, clientY: (1 - p.y / p.w) * 425 };
  };
  const pick = (x, y, z) => { env.tap = pixel(x, y, z); return run('pickScene(tap)'); };
  const hidden = () => [...run('getCutawayState()?.hiddenGroups || []')];
  const scenery = () => { draws.length = 0; run('drawScenery()'); return draws.slice(); };
  return { env, run, frame, stand, pixel, pick, hidden, scenery, texts };
}

// home.js canvas gestures against the real rig.
function gestures(state = {}) {
  const rigEnv = vm.createContext({ Math });
  vm.runInContext(read('camera-rig.js') + ';globalThis.rig = cameraRig;', rigEnv);
  const clicks = [];
  const env = vm.createContext({
    Math, Map, cameraRig: rigEnv.rig, menuOpen: false, switching: false, shown: -1, playing: false,
    desk: { open: false }, firstPerson: false, kid: { x: 0, z: 0, face: 0 }, projection: {},
    inRoom: () => false, clickWorld: e => clicks.push(e.pointerId), requestAnimationFrame() {},
    canvas: { setPointerCapture() {}, releasePointerCapture() {}, addEventListener() {} },
    addEventListener() {}, document: { addEventListener() {} }, ...state,
  });
  const home = read('home.js');
  vm.runInContext(home.slice(home.indexOf('const pointers=new Map()'), home.indexOf('requestAnimationFrame(loop);')), env);
  const ev = (id, x, y, type = 'mouse') => ({ pointerId: id, clientX: x, clientY: y, button: 0, pointerType: type });
  return { env, rig: rigEnv.rig, clicks, ev, c: env.canvas };
}

console.log('b2-test');

test('orbit: a drag turns the full circle, the wrap is seamless, and it is never a tap', () => {
  const G = gestures();
  G.c.onpointerdown(G.ev(1, 600, 300));
  G.c.onpointermove(G.ev(1, 700, 300));
  near(G.rig.yaw, -0.6);                              // drag right = turn right
  for (let x = 700; x <= 600 + 1200; x += 100) G.c.onpointermove(G.ev(1, x, 300));
  near(Math.sin(G.rig.yaw), Math.sin(-7.2)); near(Math.cos(G.rig.yaw), Math.cos(-7.2));
  G.c.onpointermove(G.ev(1, 600, 300));               // back to the start: same view, no click
  near(G.rig.yaw, 0);
  G.c.onpointerup(G.ev(1, 600, 300));
  assert.deepEqual(G.clicks, []);
  G.c.onpointerdown(G.ev(2, 10, 10)); G.c.onpointerup(G.ev(2, 12, 11));
  assert.deepEqual(G.clicks, [2], 'a plain tap still clicks');
});

test('orbit: anchors on the live yaw at drag start and after a pinch; first person leaves it alone', () => {
  const G = gestures();
  G.rig.setYaw(2);
  G.c.onpointerdown(G.ev(1, 100, 100, 'touch'));
  G.c.onpointermove(G.ev(1, 105, 100, 'touch'));       // inside the touch dead band
  near(G.rig.yaw, 2);
  G.c.onpointermove(G.ev(1, 162, 100, 'touch'));
  near(G.rig.yaw, 2 - 50 * 0.006);
  G.c.onpointerdown(G.ev(2, 300, 100, 'touch'));       // pinch: no orbit
  const held = G.rig.yaw;
  G.c.onpointermove(G.ev(2, 400, 100, 'touch'));
  near(G.rig.yaw, held);
  G.c.onpointerup(G.ev(2, 400, 100, 'touch'));         // back to one finger: no jump
  G.c.onpointermove(G.ev(1, 163, 100, 'touch'));
  near(G.rig.yaw, held);
  G.c.onpointermove(G.ev(1, 200, 100, 'touch'));
  near(G.rig.yaw, held - 26 * 0.006);
  const F = gestures({ firstPerson: true });
  F.c.onpointerdown(F.ev(1, 0, 0)); F.c.onpointermove(F.ev(1, 100, 0));
  assert.equal(F.rig.yaw, 0); near(F.env.kid.face, -0.6);
});

test('recenter: yaw, elevation and arm ease home the short way; instant with reduced motion; drag wins', () => {
  const G = gestures(), rig = G.rig;
  rig.setYaw(3); rig.setElevation(1.1); rig.setArm(6);
  rig.recenter(false);
  let last = rig.yaw;
  for (let i = 0; i < 200; i++) { rig.update(0.016); assert.ok(rig.yaw <= last && rig.yaw >= 0); last = rig.yaw; }
  assert.equal(rig.yaw, 0); assert.equal(rig.elevation, rig.DEFAULT_ELEVATION); assert.equal(rig.arm, rig.DEFAULT_ARM);
  rig.setYaw(-2); rig.recenter(false); rig.update(0.016); rig.turn(0.5);
  const mine = rig.yaw; rig.update(1); assert.equal(rig.yaw, mine, 'not pulled back');
  rig.setReducedMotion(true); rig.recenter(false); assert.equal(rig.yaw, 0); assert.equal(rig.easing, false);
  // Walking never turns the camera.
  rig.setReducedMotion(false); rig.setYaw(1.3);
  for (let i = 0; i < 300; i++) rig.update(0.016, { moving: true });
  near(rig.yaw, 1.3);
});

test('walking: keys and stick follow the camera in all four quadrants', () => {
  const app = load();
  for (const yaw of [0.6, 2.2, -2.2, -0.6]) {
    app.run(`cameraRig.setYaw(${yaw})`);
    const go = code => [...app.run(`walkDirection((...c) => c.includes('${code}') ? 1 : 0, .016)`)];
    const away = { x: -Math.sin(yaw), z: -Math.cos(yaw) }, right = { x: Math.cos(yaw), z: -Math.sin(yaw) };
    for (const [keys, v, s] of [[['KeyW', 'ArrowUp'], away, 1], [['KeyS', 'ArrowDown'], away, -1],
      [['KeyD', 'ArrowRight'], right, 1], [['KeyA', 'ArrowLeft'], right, -1]]) {
      for (const key of keys) { const [dx, dz] = go(key); near(dx, s * v.x); near(dz, s * v.z); }
    }
  }
  // The stick goes through the same held() as the keys.
  assert.match(read('room.js'), /keys\.has\(k\) \|\| touchPad\.held\(k\)[\s\S]*walkDirection\(held, dt\)/);
});

test('picking: the nearest visible thing wins; an empty floor is just floor', () => {
  const app = load();
  app.stand('大厅', 0, 3);
  const floor = app.pick(1, 0, 0);
  assert.equal(floor.type, 'floor'); near(floor.point.x, 1); near(floor.point.z, 0);
  app.run('companion = {spot: () => ({x: 1, y: 0, z: 0}), poke() {}, draw() {}}');
  const cat = app.pick(1, 0.4, 0);
  assert.equal(cat.type, 'tuanzi', 'in front of the floor behind it');
  assert.ok(cat.distance < app.pick(3, 0, -4).distance);
});

test('picking: an open wall drops to its stump; a standing wall hides what is behind it', () => {
  const app = load();
  app.stand('大厅', 0, 0);
  // West door leaf, closed, seen from the middle of the hall.
  assert.equal(app.pick(-7, 1.5, 0).id, '游戏室');
  // A thing behind the standing west wall (between two doors) cannot be tapped.
  app.run('companion = {spot: () => ({x: -9, y: 0, z: 6}), poke() {}, draw() {}}');
  assert.ok(!app.hidden().includes('hall-west'));
  assert.equal(app.pick(-9, 0.4, 6), null, 'the wall is in the way: no Tuanzi, no walk');
  // From outside the west wall it comes down, and the same thing is reachable.
  app.stand('大厅', 0, 0, -Math.PI / 2);
  assert.ok(app.hidden().includes('hall-west'), 'the wall the camera is behind is cut');
  assert.equal(app.pick(-9, 0.4, 6).type, 'tuanzi');
  // The cut door is only a stump: a tap well above it (clear of the floor mat) reaches the floor behind.
  assert.equal(app.pick(-7, 3.6, 1.3).type, 'floor');
});

test('picking: machines, album pictures, room fittings and memory frames', () => {
  const app = load();
  app.stand('', 0, 2);                                 // scene '' and x < WALL is the game room
  const m = app.pick(4, 1.75, -3.2);
  assert.equal(m.type, 'machine'); assert.equal(m.target.x, 4);
  const room = load();
  room.stand('编程室', 0, 2);
  assert.equal(room.pick(0.78, 1.58, -3.2).type, 'screen');
  assert.equal(room.pick(-0.7, 1.0, -2.2).type, 'desk');
  room.stand('日记室', 0, 2);
  assert.equal(room.pick(-6.5, 1.2, -2.9).type, 'seat');
  room.stand('回忆馆', 0, 2);
  assert.equal(room.pick(4.3, 2.9, -4.7).type, 'frame');
  const album = load();
  album.run("place = 0; items = [{type: 'photo', x: 20, i: 0, w: 4, h: 3}]; albums = [{photos: []}]");
  album.stand('', 20, 1);
  assert.equal(album.pick(20, 2, -4.85).type, 'exhibit');
  album.stand('', 20, -2, Math.PI);                    // behind the picture wall
  assert.ok(album.hidden().includes('gallery-north'));
  assert.notEqual(album.pick(20, 2, -4.85)?.type, 'exhibit', 'a picture that is not drawn cannot be tapped');
});

test('picking: frames on a cut wall no longer block what stands in front', () => {
  const app = load();
  app.stand('回忆馆', 0, 1, Math.PI);
  assert.ok(app.hidden().includes('memory-north'));
  assert.equal(app.pick(0, 1.04, -2.8)?.type, 'desk', 'the guest book');
  assert.equal(app.run("houseCutaway.solids().filter(b => b.mount === 'memory-north' && b.layer !== 'base').length"), 0);
  app.stand('回忆馆', 0, 2);
  assert.ok(app.run("houseCutaway.solids().some(b => b.mount === 'memory-north')"), 'standing wall keeps them');
});

test('picking: a narrow photo answers on its frame, not on the blank wall beside it', () => {
  const app = load();
  app.run("place = 0; items = [{type: 'photo', x: 20, i: 0, w: 1, h: 3}]; albums = [{photos: []}]");
  app.stand('', 20, 1);
  for (const x of [18.7, 21.3]) assert.notEqual(app.pick(x, 2.05, -4.85)?.type, 'exhibit', 'x ' + x);
  assert.equal(app.pick(20, 2.05, -4.85).type, 'exhibit');
  assert.equal(app.pick(20.5, 3.0, -4.85).type, 'exhibit', 'the frame corner');
});

test('rotated view: apply() cuts the walls behind the eye and the captured structure agrees', () => {
  const app = load();
  app.run('let albums = []; const wallPhotos = () => [], wallPhotoSize = () => 0');
  // day6: 回忆馆 is upstairs; the hall wall beside it is the gallery wall 'hall-west2' (plinth on the gallery floor).
  for (const [x, yaw, wall] of [[10, Math.PI / 2, 'hall-west2'], [-10, -Math.PI / 2, 'memory-west'], [0, Math.PI, 'memory-north']]) {
    app.stand('回忆馆', x, 1, yaw);                      // stand() runs houseCutaway.apply()
    assert.ok(app.hidden().includes(wall), wall + ' is behind the eye: ' + app.hidden() + ' ' + JSON.stringify(app.run('houseCutaway.cutawayState().eye')));
    const drawn = [...app.run('houseCutaway.captureDrawnStructure()')];
    assert.ok(drawn.some(b => b.group === wall && b.layer === 'base'), wall + ' keeps its plinth');
    assert.deepEqual(drawn.filter(b => b.group === wall && b.layer !== 'base'), [], wall + ' has nothing above it');
    assert.ok(drawn.some(b => b.layer === 'upper'), 'other walls still stand');
  }
});

test('signs: a hanging board with two faces in front, lintel lettering from the sides', () => {
  const app = load();
  app.stand('大厅', 0, 3);
  const tex = app.run('panels[rooms.indexOf("游戏室")]');
  const faces = () => app.scenery().filter(d => d.tex === tex).map(d => ({ x: d.model[12], y: d.model[13], nx: d.model[8], nz: d.model[10] }));
  const blade = faces().filter(f => Math.abs(f.y - 4.32) < 1e-6);
  assert.equal(blade.length, 2);
  assert.deepEqual(blade.map(f => Math.sign(Math.round(f.nz * 100))).sort(), [-1, 1], 'front and back');
  app.stand('大厅', 0, 3, Math.PI / 2);
  const side = faces();
  assert.equal(side.filter(f => Math.abs(f.y - 4.32) < 1e-6).length, 0, 'no board edge-on');
  assert.deepEqual(side.map(f => Math.sign(Math.round(f.nx * 100))).sort(), [-1, 1], 'both faces of the lintel');
});

test('mats: named at the threshold only when the wall is down, turned to the camera, and they open the door', () => {
  const app = load();
  app.stand('大厅', 0, 0);
  const flat = () => app.scenery().filter(d => d.tex && Math.abs(d.model[13] - 0.045) < 1e-6 && d.count === 6);
  assert.equal(flat().length, 0, 'walls up: no mats');
  app.stand('大厅', 0, 0, -Math.PI / 2);
  const mats = flat();
  // day6: the ground floor's west doorways are 游戏室 and 影院 (音乐室 / 回忆馆 open off the gallery).
  assert.equal(mats.length, 2, 'one for each ground-floor west doorway');
  assert.ok(app.texts.includes('游戏室'));
  // Texture top points the way the camera looks (+x from the west side).
  assert.ok(mats[0].model[4] > 1.7);
  const hit = app.pick(-5.9, 0.045, 0);
  assert.equal(hit.type, 'door'); assert.equal(hit.id, '游戏室');
  app.env.tap = app.pixel(-5.9, 0.045, 0);
  assert.equal(app.run('clickDoor(tap)'), true);
  assert.equal(app.run('wings.find(w => w.name === "游戏室").open'), true);
});

test('wooden base: under every floor, outside wall groups and colliders, walking unchanged', () => {
  const app = load();
  app.stand('大厅', 0, 3);
  const under = app.scenery().filter(d => d.model[13] + Math.abs(d.model[5]) / 2 <= -0.24 + 1e-6);
  assert.ok(under.length >= 3);
  assert.equal(app.run("houseColliders.buildLayout().boxes.filter(b => b.max.y < -.21).length"), 0);
  assert.equal(app.run('interior(hall, 6.4, 3)'), true);
  assert.equal(app.run('interior(hall, 6.5, 3)'), false);
});

test('bare VM: no houseColliders still draws, picks and toggles', () => {
  const app = load({ colliders: false });
  app.stand('大厅', 0, 0);
  app.scenery();
  assert.equal(app.pick(1, 0, -2).type, 'floor');
  assert.equal(app.pick(-7, 1.5, 0).type, 'door');
});

console.log(`b2-test: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
