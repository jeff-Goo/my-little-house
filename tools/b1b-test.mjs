// B1b wiring: cut-away layers, spring arm, silhouette and the houseDebug hooks.
//   node tools/b1b-test.mjs
// The real room / view / house / magic / decor scripts run in a Node vm against a
// fake GL that records every draw. No browser, no dependencies.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = name => readFileSync(new URL('../arcade/' + name, import.meta.url), 'utf8');
const results = [];
function test(name, fn) {
  try { fn(); results.push(true); console.log('  ✓ ' + name); }
  catch (error) { results.push(false); console.log('  ✗ ' + name + '\n' + (error.stack || error)); }
}
const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} vs ${b}`);

// ------------------------------------------------------------------ fake GL
function makeGl() {
  const st = { depthFunc: 'LESS', depthMask: true, color: null, model: null, useTex: 0, glow: 0, mesh: null, frame: null };
  const draws = [], live = new Set();
  const make = () => { const o = {}; live.add(o); return o; };
  const known = {
    getShaderParameter: () => true,
    getUniformLocation: (p, name) => name,
    getAttribLocation: () => 0,
    createBuffer: () => ({}),
    checkFramebufferStatus: () => 'FRAMEBUFFER_COMPLETE',
    createShader: () => ({}), createProgram: () => ({}),
    createTexture: make, createFramebuffer: make, createRenderbuffer: make,
    deleteTexture: o => live.delete(o), deleteFramebuffer: o => live.delete(o), deleteRenderbuffer: o => live.delete(o),
    bindBuffer: (t, b) => { st.mesh = b; },
    bindFramebuffer: (t, f) => { st.frame = f; },
    depthFunc: f => { st.depthFunc = f; },
    depthMask: m => { st.depthMask = m; },
    uniform1f: (name, v) => { st[name] = v; },
    uniform3fv: (name, v) => { st.color = [...v]; },
    uniformMatrix4fv: (name, t, m) => { if (name === 'model') st.model = [...m]; },
    drawArrays: (mode, first, count) => draws.push({ model: st.model, color: st.useTex ? null : st.color,
      glow: st.glow, count, depthFunc: st.depthFunc, depthMask: st.depthMask, frame: st.frame }),
  };
  const gl = new Proxy(known, { get: (t, k) => k in t ? t[k] : /^[A-Z0-9_]+$/.test(k) ? k : () => {} });
  return { gl, st, draws, live };
}

// ------------------------------------------------------------------ the app, without a browser
function load({ colliders = true } = {}) {
  const sim = makeGl();
  const ctx2d = new Proxy({}, { get: (t, k) => k in t ? t[k] : () => ({ addColorStop() {} }), set: (t, k, v) => (t[k] = v, true) });
  const el = () => ({ textContent: '', hidden: false, addEventListener() {}, getContext: () => ctx2d });
  const canvas = { width: 1280, height: 850, clientWidth: 1280, clientHeight: 850, getContext: () => sim.gl };
  const env = vm.createContext({
    console, performance: { now: () => 0 }, devicePixelRatio: 1, addEventListener() {},
    localStorage: { getItem: () => null, setItem() {} },
    document: { getElementById: id => id === 'room' ? canvas : el(),
      createElement: () => ({ width: 0, height: 0, getContext: () => ctx2d }) },
  });
  env.window = env;
  const run = (code, filename = 'b1b-fixture') => vm.runInContext(code, env, { filename });
  run(read('games.js'));
  run(read('world-core.js'));
  run(read('camera-rig.js'));
  // `let` instead of `const` lets a test swap one solver function.
  if (colliders) run(read('colliders.js').replace('const houseColliders =', 'let houseColliders ='), 'colliders.js');
  run(read('room.js'), 'room.js');
  run(read('view.js'), 'view.js');
  // gallery.js needs a real page; these are the parts the house drawing calls.
  run(`
    const WALL = 13.2, GZ = -5, EASEL = {x: WALL + 2.4, z: -3.2};
    let place = -1, page = 0, items = [], world = {shirt: '#e52521'};
    const inRoom = () => place >= 0, galleryEnd = () => WALL + 16;
    const sign = (tex, x, y, z, w, h) => draw(QUAD, mul(translate(x, y, z), scale(w, h, 1)), null, tex, 1);
    const roomSign = null, COLORS = [];
    const houseSky = {hourNow: () => 12};
    const windowView = x => box(x, 2.7, -4.97, 4.24, 3.2, .1, '#98613f');
    const visitor = () => {}, codingBench = {draw() {}}, fit = () => [2, 1], isFirst = () => firstPerson;
    const upright = () => {}, readingCorner = () => {};
    let companionDraws = 0;
    const companion = {draw() { companionDraws++; box(1, .3, 1, .3, .3, .3, '#fff1d6'); }};
  `);
  const home = read('home.js');
  run(home.slice(0, home.indexOf('const chairX')), 'home.js');
  run(read('memories.js'), 'memories.js');
  // The real gallery floor, walls and plants (no exhibits are hung here).
  const gallery = read('gallery.js');
  run(gallery.slice(gallery.indexOf('function floorStrip('), gallery.indexOf('function sign(')) +
    gallery.slice(gallery.indexOf('function drawGallery()'), gallery.indexOf('// ---------------------------------------------------------------- walking')), 'gallery.js');
  run(read('magic.js'), 'magic.js');
  run(read('gameroom-decor.js'), 'gameroom-decor.js');
  run(read('house.js'), 'house.js');
  // Draws of one call, with their vertical extent worked out from the model matrix.
  const drawsOf = code => {
    sim.draws.length = 0;
    run(code);
    return sim.draws.map(d => {
      const half = (Math.abs(d.model[1]) + Math.abs(d.model[5]) + Math.abs(d.model[9])) / 2;
      return { ...d, low: d.model[13] - half, high: d.model[13] + half };
    });
  };
  const frame = (dt = 1 / 60, firstPerson = false) => run(`(() => {
    const cam = cameraRig.frame({firstPerson: ${firstPerson}, x: kid.x, z: kid.z, face: kid.face,
      area: inRoom() ? null : currentArea(), aspect: 1280 / 850, dt: ${dt}});
    const out = houseCutaway.apply(cam, ${dt});
    projection = out.viewProj;
    return out;
  })()`);
  const at = (scene, x, z) => run(`scene = ${JSON.stringify(scene)}; Object.assign(kid, {x: ${x}, z: ${z}, face: Math.PI, moving: false});
    cameraRig.resetHistory();`);
  const state = () => run('houseDebug.cutawayState()');
  return { sim, env, run, drawsOf, frame, at, state };
}

const cutState = groups => `setCutawayState({hiddenGroups: new Set(${JSON.stringify(groups)})});`;

console.log('b1b-test');

test('index.html: colliders.js is a classic script after the rig and before room / house / home', () => {
  const order = [...read('index.html').matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1]);
  const at = n => order.indexOf(n);
  assert.equal(order.filter(n => n === 'colliders.js').length, 1);
  assert.ok(at('colliders.js') > at('world-core.js') && at('colliders.js') > at('camera-rig.js'));
  for (const user of ['room.js', 'house.js', 'home.js']) assert.ok(at('colliders.js') < at(user), user);
});

test('cut wall: plinth plus warm cap below .45, nothing above; other groups untouched', () => {
  const app = load();
  const wall = `box(7, 2.5, 0, .36, 5, 4, '#ffeace', 0, {group: 'hall-east'})`;
  assert.equal(app.drawsOf(wall).length, 1);
  const cut = app.drawsOf(cutState(['hall-east']) + wall);
  assert.equal(cut.length, 2);
  close(cut[0].low, 0); close(cut[0].high, .42);
  close(cut[1].low, .42); close(cut[1].high, .45);
  assert.ok(cut[1].model[0] > .36, 'the cap is a slight lip');
  assert.ok(cut[1].color[0] > cut[1].color[1] && cut[1].color[1] > cut[1].color[2], 'warm wood');
  assert.equal(app.drawsOf(cutState(['hall-west']) + wall).length, 1);
});

test('cut wall: trim above goes, base trim stays, quads and lamps do not float', () => {
  const app = load();
  app.run(cutState(['hall-east']));
  const count = code => app.drawsOf(`cutGroup('hall-east', () => { ${code} })`).length;
  assert.equal(count(`box(6.65, 3, 0, .22, 1, .44, '#ffd895', 1)`), 0, 'wall lamp');
  assert.equal(count(`box(6.79, .19, 0, .1, .38, 4, '#895737')`), 1, 'baseboard');
  assert.equal(count(`draw(QUAD, mul(translate(7, 4.3, 0), scale(2, .8, 1)), null, {}, 1)`), 0, 'sign');
  assert.equal(count(`draw(QUAD, mul(translate(7, 2, 0), scale(2, 4, 1)), null, {}, 1)`), 0, 'tall mural');
  assert.equal(count(`box(0, 4.9, 0, 1, .2, 1, '#fff', 1, {group: 'hall-east', layer: 'upper'})`), 0);
  assert.equal(count(`box(0, 2.5, 0, 1, 5, 1, '#fff', 0, {group: 'hall-east', layer: 'base'})`), 1);
});

test('cut door: an opened leaf drawn through chain() is split like the walls', () => {
  const app = load();
  app.run(cutState(['hall-west']) + `wings[2].angle = .7;`);
  const draws = app.drawsOf(`firstPerson = false; drawEntrance(wings[2])`);
  assert.ok(draws.length > 3);
  for (const d of draws) assert.ok(d.high <= .45 + 1e-6, `drawn up to ${d.high}`);
  app.run('setCutawayState(null)');
  assert.ok(app.drawsOf('drawEntrance(wings[2])').some(d => d.high > 3.8), 'whole door without a cut');
});

test('click: a cut door only answers on its stump', () => {
  const app = load();
  app.run('firstPerson = false');
  app.at('大厅', 0, -20);
  // Stand-in for DOMMatrix: the ray runs straight north at height `h`, through the garden door.
  app.run(`globalThis.h = 2; projection = null; globalThis.DOMMatrix = class { inverse() { return this; }
    transformPoint(p) { return {x: 0, y: globalThis.h, z: p.z < 0 ? -22 : -24, w: 1}; } };`);
  const click = () => app.run('clickDoor({clientX: 640, clientY: 425})');
  assert.equal(click(), true, 'whole door');
  app.run(cutState(['hall-north']));
  assert.equal(click(), false, 'above the stump');
  app.run('h = .3');
  assert.equal(click(), true, 'on the stump');
});

test('silhouette: GREATER + no depth writes, flat colour, state restored even on error', () => {
  const app = load();
  app.run(`gl.depthFunc(gl.LEQUAL)`);
  const draws = app.drawsOf(`drawSilhouette([.9, .6, .4], drawKid); box(0, 1, 0, 1, 1, 1, '#000000')`);
  const shade = draws.slice(0, -1);
  assert.ok(shade.length > 10);
  for (const d of shade) {
    assert.equal(d.depthFunc, 'GREATER');
    assert.equal(d.depthMask, false);
    assert.equal(d.glow, 1);
    d.color.forEach((v, i) => close(v, [.9, .6, .4][i]));
  }
  const after = draws.at(-1);
  assert.equal(after.depthFunc, 'LEQUAL');
  assert.equal(after.depthMask, true);
  assert.deepEqual(after.color, [0, 0, 0]);
  assert.throws(() => app.run(`drawSilhouette([1, 1, 1], () => { throw Error('x'); })`));
  assert.equal(app.sim.st.depthFunc, 'LEQUAL');
  assert.equal(app.sim.st.depthMask, true);
});

test('characters: silhouettes before the normal draw; a near-hidden kid is left out', () => {
  const app = load();
  app.run('firstPerson = false');
  const kidOnly = app.drawsOf('drawKid()').length;
  const flags = f => `setCutawayState({hiddenGroups: new Set(), ${f}}); drawCharacters();`;
  const plain = app.drawsOf(flags('nearHidden: false, furnitureOccluded: false'));
  assert.equal(plain.length, kidOnly + 1);
  const shaded = app.drawsOf(flags('nearHidden: false, furnitureOccluded: true'));
  assert.equal(shaded.length, 2 * (kidOnly + 1));
  assert.deepEqual(shaded.map(d => d.depthFunc === 'GREATER'),
    shaded.map((d, i) => i < kidOnly + 1));
  assert.equal(app.drawsOf(flags('nearHidden: true, furnitureOccluded: true')).length, 1, 'Tuanzi only');
});

test('frame: spawn keeps the B1a framing, no side walls cut; a wall-hugging kid cuts that side', () => {
  const app = load();
  app.run('firstPerson = false');
  app.at('大厅', 0, 15);
  const cam = app.frame();
  const s = app.state();
  close(cam.armLength, app.run('cameraRig.DEFAULT_ARM'));
  close(s.effectiveArm, s.desiredArm);
  assert.equal(s.activeArea, 'hall');
  assert.ok(!s.hiddenGroups.some(g => /hall-(west|east|north)/.test(g)), s.hiddenGroups.join());
  assert.ok(s.hiddenGroups.includes('hall-ceil'), 'no roof seen from above');
  app.at('大厅', -6.4, -4);
  app.frame();
  assert.ok(app.state().hiddenGroups.includes('hall-west'));
  assert.ok(!app.state().hiddenGroups.includes('hall-east'));
});

test('frame: walking away restores a wall only after the delay', () => {
  const app = load();
  app.run('firstPerson = false');
  app.at('大厅', -6.4, -4);
  app.frame();
  for (let x = -6.4; x < -4; x += .2) { app.run(`kid.x = ${x}`); app.frame(.01); }
  app.run('kid.x = -4'); app.frame(.01);
  assert.ok(app.state().hiddenGroups.includes('hall-west'), 'held briefly');
  for (let i = 0; i < 30; i++) app.frame(.02);
  assert.ok(!app.state().hiddenGroups.includes('hall-west'), 'back');
});

test('spring arm: pulls in at once, recovers gradually, never changes the chosen zoom', () => {
  const app = load();
  app.run('firstPerson = false');
  app.at('大厅', 0, 0);
  app.frame();
  const full = app.state().desiredArm;
  app.run('const real = houseColliders; houseColliders = {...real, solveSpringArm: () => 2}');
  const pulled = app.frame();
  close(app.state().effectiveArm, 2);
  close(pulled.armLength, 2);
  close(Math.hypot(pulled.eyeWorld.x - pulled.target.x, pulled.eyeWorld.y - pulled.target.y,
    pulled.eyeWorld.z - pulled.target.z), 2);
  close(app.run('cameraRig.arm'), app.run('cameraRig.DEFAULT_ARM'));
  app.run('houseColliders = real');
  app.frame(.05);
  close(app.state().effectiveArm, 2 + 7 * .05);
  close(app.state().desiredArm, full);
  app.run('cameraRig.resetHistory()');
  app.frame(.05);
  close(app.state().effectiveArm, full);
});

test('spring arm: history resets on view change, album switch and teleport', () => {
  const app = load();
  app.run('firstPerson = false');
  app.at('大厅', 0, 0);
  app.run('const real = houseColliders, short = {...real, solveSpringArm: () => 1}');
  const clamp = () => { app.run('houseColliders = short'); app.frame(); app.run('houseColliders = real'); };
  const recovered = () => { app.frame(.01); return app.state().effectiveArm > 5; };
  clamp(); assert.ok(!recovered(), 'continuous walk keeps history');
  clamp(); app.frame(.01, true); assert.ok(recovered(), 'first person and back');
  clamp(); app.run('kid.z = -10'); assert.ok(recovered(), 'teleport');
  app.run(`place = 0; scene = ''; kid.x = WALL + 5; kid.z = 2;`);
  clamp(); app.run('page = 1'); assert.ok(recovered(), 'album page');
});

test('nearHidden at .35 m; first person has no cut, arm or silhouette', () => {
  const app = load();
  app.run('firstPerson = false');
  app.at('大厅', 0, 0);
  app.run('houseColliders = {...houseColliders, solveSpringArm: () => .3}');
  app.frame();
  assert.equal(app.state().nearHidden, true);
  app.run('firstPerson = true');
  app.frame(.01, true);
  const s = app.state();
  assert.deepEqual([s.hiddenGroups.length, s.nearHidden, s.furnitureOccluded, s.effectiveArm], [0, false, false, 0]);
  assert.equal(s.target, null);
});

test('furniture in the way raises furnitureOccluded', () => {
  const app = load();
  app.run('firstPerson = false');
  app.at('大厅', 5.6, -9.2);                 // just north of a hall plant
  app.frame();
  assert.equal(app.state().furnitureOccluded, true);
  app.at('大厅', 0, 0);
  app.frame();
  assert.equal(app.state().furnitureOccluded, false);
});

test('areas: music and game shells never draw together; solver sees only drawn areas', () => {
  const app = load();
  const shown = (room, area) => app.run(`roomShown(wings.find(r => r.name === '${room}'), wings.find(r => r.name === '${area}'))`);
  app.run('firstPerson = true; for (const r of wings) r.angle = 1.5;');
  assert.equal(shown('音乐室', '游戏室'), false);
  assert.equal(shown('游戏室', '音乐室'), false);
  // day6: 回忆馆 moved upstairs; a 1F wing still sees the other 1F wing across the hall.
  assert.equal(shown('回忆馆', '游戏室'), false);
  assert.equal(shown('照片厅', '游戏室'), true);
  app.run(`firstPerson = false; place = 0; scene = ''; kid.x = WALL + 5; kid.z = 2;`);
  app.frame();
  assert.equal(app.state().activeArea, 'gallery');
  assert.ok(app.state().hiddenGroups.every(g => g.startsWith('gallery-')), 'album room is on its own');
});

test('captureDrawnStructure: drawn boxes match buildLayout in world space, cut ones are plinths only', () => {
  const app = load();
  app.run('firstPerson = false');
  for (const [scene, x, z] of [['大厅', -6.4, -4], ['大厅', 0, 0], ['花园', 0, 3], ['日记室', 0, 2], ['', 0, 2]]) {
    app.at(scene, x, z);
    app.frame();
    const hidden = new Set(app.state().hiddenGroups);
    const log = app.run('houseDebug.captureDrawnStructure()');
    const layout = app.run('houseColliders.buildLayout()');
    assert.ok(log.length > 40);
    const groups = new Set(log.map(r => r.group));
    for (const r of log) assert.ok(!(r.cuttable && hidden.has(r.group)), `${r.group}/${r.layer} drawn above the cut`);
    const same = (a, b) => ['x', 'y', 'z'].every(k => Math.abs(a.min[k] - b.min[k]) < 2e-3 && Math.abs(a.max[k] - b.max[k]) < 2e-3);
    // day6: proxy boxes (stair flights, gallery rails, lamps) collide for finer drawn parts.
    const missing = layout.boxes.filter(b => b.kind === 'structure' && !b.proxy && groups.has(b.group) &&
      (b.layer === 'base' || !hidden.has(b.group)) &&
      !log.some(r => r.group === b.group && r.layer === b.layer && same(r, b)));
    assert.equal(missing.map(b => `${b.group}/${b.layer}`).join(' '), '', `${scene} ${x},${z}`);
  }
});

test('hooks: read-only, and offscreen sampling puts the frame back', () => {
  const app = load();
  app.run('firstPerson = false');
  assert.equal(app.state(), null);
  app.at('大厅', 0, 0);
  app.frame();
  assert.throws(() => app.run(`'use strict'; window.houseDebug = 1`));
  assert.ok(app.run('Object.isFrozen(houseDebug)'));
  app.run('houseDebug.cutawayState().hiddenGroups.push("x")');
  assert.ok(!app.state().hiddenGroups.includes('x'));
  const before = app.run('[projection.join(), getCutawayState(), JSON.stringify(houseDebug.cutawayState())]');
  const live = app.sim.live.size;
  for (const [w, h] of [[160, 106], [96, 208], [208, 96]]) {
    const r = app.run(`houseDebug.renderKidVisibility(${w}, ${h})`);
    assert.deepEqual(Object.keys(r).sort(), ['furnitureOccluded', 'headVisibleRatio', 'nearHidden', 'visibleRatio']);
  }
  app.run('houseDebug.captureDrawnStructure()');
  assert.equal(app.sim.st.frame, null);
  assert.equal(app.run('projection.join()'), before[0]);
  assert.equal(app.run('getCutawayState()'), before[1]);
  assert.equal(app.run('JSON.stringify(houseDebug.cutawayState())'), before[2]);
  assert.ok(app.sim.live.size - live <= 4, 'framebuffers and targets are freed');
});

test('game room: hanging lamps never wrap the camera; low shots keep the ceiling', () => {
  const app = load();
  app.run('firstPerson = false');
  const shoot = elevation => {
    app.at('', 8, -2.3);
    app.run(`cameraRig.setArm(5); cameraRig.setElevation(${elevation})`);
    app.frame();
    return app.state();
  };
  const lamps = app.run(`houseColliders.buildLayout().boxes.filter(b => b.group === 'game-ceil' && b.min.y < 4.5)`);
  assert.equal(lamps.length, 6);
  const high = shoot(Math.acos(.76));
  const area = app.run('currentArea()');
  close(high.eye.x - area.x, 8, 1e-3);
  assert.ok(high.hiddenGroups.includes('game-ceil'), high.hiddenGroups.join());
  const low = shoot(app.run('cameraRig.ELEVATION_MIN'));
  assert.ok(!low.hiddenGroups.includes('game-ceil'), 'lamps are clear: keep the roof');
  // The proxies really cover what drawCeiling() hangs below the roof.
  const hung = app.drawsOf('gameRoomDecor.drawCeiling()').filter(d => d.low < 4.6 && d.count === 36);  // cubes, not the sky quad
  assert.equal(hung.length, 18);
  for (const d of hung) {
    const m = d.model, half = i => (Math.abs(m[i]) + Math.abs(m[4 + i]) + Math.abs(m[8 + i])) / 2;
    assert.ok(lamps.some(b => d.low >= b.min.y && d.high <= b.max.y + 1e-6 &&
      m[12] - half(0) >= b.min.x - area.x - 1e-6 && m[12] + half(0) <= b.max.x - area.x + 1e-6 &&
      m[14] - half(2) >= b.min.z - area.z - 1e-6 && m[14] + half(2) <= b.max.z - area.z + 1e-6),
    `lamp part outside its box at ${m[12]},${d.low},${m[14]}`);
  }
});

test('hooks: bad sizes and incomplete framebuffers throw, nothing leaks', () => {
  const app = load();
  app.run('firstPerson = false');
  app.at('大厅', 0, 0);
  app.frame();
  const live = app.sim.live.size;
  for (const size of ['0, 10', '10, -1', '1.5, 10', 'NaN, 10', 'Infinity, 10']) {
    assert.throws(() => app.run(`houseDebug.renderKidVisibility(${size})`), /positive integers/);
  }
  app.run('gl.checkFramebufferStatus = () => 0');
  assert.throws(() => app.run('houseDebug.renderKidVisibility()'), /incomplete/);
  assert.equal(app.sim.live.size, live);
  assert.equal(app.sim.st.frame, null);
});

test('bare VM (no houseColliders): old culling, nothing cut, camera untouched', () => {
  const app = load({ colliders: false });
  app.run('firstPerson = false');
  app.at('大厅', -6.4, -4);
  const same = app.run(`(() => { const cam = cameraRig.frame({x: kid.x, z: kid.z, aspect: 1.5});
    return houseCutaway.apply(cam, .016) === cam; })()`);
  assert.equal(same, true);
  assert.equal(app.run('getCutawayState()'), null);
  assert.equal(app.run('houseDebug.cutawayState()'), null);
  app.run('projection = cameraRig.frame({x: kid.x, z: kid.z, aspect: 1.5}).viewProj');
  const draws = app.drawsOf('drawHouse()');
  assert.ok(draws.some(d => d.high >= 4.9), 'walls still stand');
  assert.ok(!draws.some(d => Math.abs(d.high - .45) < 1e-6 && Math.abs(d.low - .42) < 1e-6), 'no caps');
});

const passed = results.filter(Boolean).length;
console.log(`b1b-test: ${passed} passed${passed < results.length ? `, ${results.length - passed} FAILED` : ''}`);
process.exitCode = passed < results.length ? 1 : 0;
