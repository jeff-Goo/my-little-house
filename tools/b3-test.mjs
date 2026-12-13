// B3 「七色光庭」: the central hall's bays, arches, lantern, skylight, oculus,
// seven-petal light flower, time-shifting light, threshold mats, orbit secrets
// and the museum plaque, against the cut-away and camera rules (L1 / L2).
//   node tools/b3-test.mjs
// The real scripts (sky, rig, colliders, room, view, home, magic, house,
// hall-court) run in a Node vm against a fake GL that records every draw.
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
const xyz = (x, y, z) => ({ x, y, z });

// ------------------------------------------------------------------ fake GL
function makeGl() {
  const st = { model: null, useTex: 0, glow: 0, color: null, tex: null, blend: false, func: null, alpha: 1 };
  const draws = [];
  let ids = 0;
  const known = {
    getShaderParameter: () => true, getProgramParameter: () => true,
    getUniformLocation: (p, name) => name, getAttribLocation: () => 0,
    createBuffer: () => ({ id: ++ids }), createShader: () => ({}), createProgram: () => ({}),
    createTexture: () => ({ tex: ++ids }), createFramebuffer: () => ({}), createRenderbuffer: () => ({}),
    checkFramebufferStatus: () => 'FRAMEBUFFER_COMPLETE',
    bindBuffer: (t, b) => { st.mesh = b; }, bindTexture: (t, tex) => { st.tex = tex; },
    enable: f => { if (f === 'BLEND') st.blend = true; }, disable: f => { if (f === 'BLEND') st.blend = false; },
    blendFuncSeparate: (...f) => { st.func = f.join(','); }, blendColor: (r, g, b, a) => { st.alpha = a; },
    uniform1f: (name, v) => { st[name] = v; }, uniform3fv: (name, v) => { st.color = [...v]; },
    uniformMatrix4fv: (name, t, m) => { if (name === 'model') st.model = [...m]; },
    drawArrays: (mode, first, count) => draws.push({ model: st.model, count, glow: st.glow,
      color: st.useTex ? null : st.color, tex: st.useTex ? st.tex : null, mesh: st.mesh,
      blend: st.blend ? st.func : null, alpha: st.alpha }),
  };
  const gl = new Proxy(known, { get: (t, k) => k in t ? t[k] : /^[A-Z0-9_]+$/.test(k) ? k : () => {} });
  return { gl, st, draws };
}

function load({ hour = 12, court = true, colliders = true } = {}) {
  const sim = makeGl();
  const texts = [], fills = [];
  const ctx2d = new Proxy({ fillText: s => texts.push(String(s)) }, {
    get: (t, k) => k in t ? t[k] : () => ({ addColorStop() {} }),
    set: (t, k, v) => { if (k === 'fillStyle') fills.push(v); t[k] = v; return true; } });
  const el = () => ({ textContent: '', hidden: false, addEventListener() {}, getContext: () => ctx2d });
  const canvas = { width: 1280, height: 850, clientWidth: 1280, clientHeight: 850, getContext: () => sim.gl };
  const env = vm.createContext({
    console, performance: { now: () => 0 }, devicePixelRatio: 1, addEventListener() {},
    localStorage: { getItem: () => null, setItem() {} },
    document: { getElementById: id => id === 'room' ? canvas : el(),
      createElement: () => ({ width: 0, height: 0, getContext: () => ctx2d }) },
  });
  env.window = env;
  const run = (code, filename = 'b3-fixture') => vm.runInContext(code, env, { filename });
  for (const f of ['games.js', 'world-core.js', 'sky.js', 'camera-rig.js', 'colliders.js', 'room.js', 'view.js']) if (colliders || f !== 'colliders.js') run(read(f), f);
  run(`houseCore.clock.setFixedTime(new Date(2026, 11, 13, ${Math.floor(hour)}, ${Math.round(hour % 1 * 60)}, 0))`);
  run(`
    const WALL = 13.2, GZ = -5, EASEL = {x: WALL + 2.4, z: -3.2};
    let place = -1, page = 0, items = [], world = {id: 'w1', name: '光庭小屋', shirt: '#e52521', rug: '#704e71'};
    const inRoom = () => place >= 0, galleryEnd = () => WALL + 16;
    const sign = (tex, x, y, z, w, h) => draw(QUAD, mul(translate(x, y, z), scale(w, h, 1)), null, tex, 1);
    const roomSign = null, COLORS = [];
    const windowView = x => box(x, 2.7, -4.97, 4.24, 3.2, .1, '#98613f');
    const visitor = () => {}, codingBench = {draw() {}}, fit = () => [2, 1], isFirst = () => firstPerson;
    const upright = () => {}, readingCorner = () => {};
    const companion = {draw() {}, enterRoom() {}};
  `);
  const home = read('home.js');
  run(home.slice(0, home.indexOf('const chairX')), 'home.js');
  run(read('memories.js'), 'memories.js');
  const gallery = read('gallery.js');
  run(gallery.slice(gallery.indexOf('function floorStrip('), gallery.indexOf('function sign(')) +
    gallery.slice(gallery.indexOf('function drawGallery()'), gallery.indexOf('// ---------------------------------------------------------------- walking')), 'gallery.js');
  run(read('magic.js'), 'magic.js');
  run(read('gameroom-decor.js'), 'gameroom-decor.js');
  run(read('house.js'), 'house.js');
  if (court) run(read('hall-court.js'), 'hall-court.js');
  run('menuOpen = false');
  const drawsOf = code => {
    sim.draws.length = 0;
    run(code);
    return sim.draws.map(d => {
      const m = d.model, half = i => (Math.abs(m[i]) + Math.abs(m[4 + i]) + Math.abs(m[8 + i])) / 2;
      return { ...d, x: m[12], y: m[13], z: m[14], low: m[13] - half(1), high: m[13] + half(1),
        minX: m[12] - half(0), maxX: m[12] + half(0), minZ: m[14] - half(2), maxZ: m[14] + half(2) };
    });
  };
  const frame = (firstPerson = false, dt = 1 / 60) => run(`(() => {
    firstPerson = ${firstPerson};
    const cam = cameraRig.frame({firstPerson, x: kid.x, z: kid.z, face: kid.face,
      area: inRoom() ? null : currentArea(), aspect: 1280 / 850, dt: ${dt}});
    const out = houseCutaway.apply(cam, ${dt});
    projection = out.viewProj;
    return out;
  })()`);
  const at = (x, z, { yaw = 0, elevation, arm, pitch } = {}) => run(`scene = '大厅';
    Object.assign(kid, {x: ${x}, z: ${z}, face: Math.PI, moving: false});
    cameraRig.reset(); cameraRig.setYaw(${yaw});
    ${elevation !== undefined ? `cameraRig.setElevation(${elevation});` : ''}
    ${arm !== undefined ? `cameraRig.setArm(${arm});` : ''}
    ${pitch !== undefined ? `cameraRig.setPitch(${pitch});` : ''}`);
  // One whole frame as the loop draws it: scenery, characters, then the light pass.
  const fullFrame = () => drawsOf(`lightQueue.length = 0; lightView = null; drawScenery(); drawCharacters(); drawLight();`);
  return { sim, env, run, drawsOf, frame, at, fullFrame, texts, fills };
}

const deg = d => d * Math.PI / 180;
console.log('b3-test');
const app = load();
const plan = app.run('houseColliders.hallPlan()');
const layout = app.run('houseColliders.buildLayout()');
const hallBoxes = layout.boxes.filter(b => b.area === 'hall');
const partsOf = group => plan.parts.filter(p => p.group === group);
const bound = p => ({ min: xyz(p.x - p.box.w / 2, p.y - p.box.h / 2, p.z - p.box.d / 2),
  max: xyz(p.x + p.box.w / 2, p.y + p.box.h / 2, p.z + p.box.d / 2) });
const overlaps = (a, b) => ['x', 'y', 'z'].every(k => a.min[k] < b.max[k] && b.min[k] < a.max[k]);
const ARCHES = { 'hall-portico': -21, 'hall-arch1': -8, 'hall-arch2': 6, 'hall-arch3': 18 };

// ------------------------------------------------------------------ static shape
test('static: interior() / const hall untouched, hall-court.js loads after house.js, no storage or network', () => {
  const house = read('house.js'), orig = { interior: `function interior(area,x,z) {
  if(area===hall) return ![-21,-8,6,18].some(row=>Math.abs(z-row)<.85 && Math.abs(Math.abs(x)-5.6)<.85) &&
    Math.abs(x)<=6.45 && z>=-22.45 && z<=20.45;` };
  assert.ok(house.includes(orig.interior), 'interior() text shape');
  assert.ok(house.match(/function interior\(area,x,z\) \{[\s\S]*?\n\}\n/));
  assert.ok(house.match(/const hall = [\s\S]*?\n\}\);\n/));
  assert.match(house, /\n  houseMagic\.hall\(houseSky\.hourNow\(\)\);\n\}\nfunction drawHouse/);
  const order = [...read('index.html').matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1]);
  assert.equal(order.filter(n => n === 'hall-court.js').length, 1);
  for (const before of ['room.js', 'house.js', 'sky.js', 'colliders.js']) assert.ok(order.indexOf(before) < order.indexOf('hall-court.js'), before);
  assert.ok(order.indexOf('hall-court.js') < order.indexOf('home.js'));
  const src = read('hall-court.js');
  for (const bad of [/localStorage/, /sessionStorage/, /indexedDB/, /\bfetch\s*\(/, /XMLHttpRequest/, /WebSocket/, /\beval\s*\(/,
    /\bFunction\s*\(/, /https?:\/\//, /addEventListener/, /innerHTML/]) assert.doesNotMatch(src, bad, String(bad));
});

// ------------------------------------------------------------------ four bays + three arches
test('bays: 花之厅 pergola (z -23..-8), 光之庭 lantern (-8..6), 星之厅 coffers (6..18), 南门厅 oculus (18..21)', () => {
  const ceil = partsOf('hall-ceil');
  const pergola = ceil.filter(p => p.z < -8.18 && p.color === '#a8754a' && p.w > 10);
  assert.equal(pergola.length, 7, 'seven pergola joists over 花之厅');
  assert.ok(pergola.every(p => p.y - p.h / 2 >= 4.89), 'joists stay at the ceiling');
  const opening = { min: xyz(-5.4, 4.9, -21.4), max: xyz(5.4, 5.3, -9.8) };
  assert.ok(!ceil.some(p => !(p.w > 10 && p.d < .3) && Math.abs(p.x) < 5.4 && !(p.w < .2) && overlaps(bound(p), opening)), 'pergola lattice is open between joists');
  const lantern = ceil.filter(p => bound(p).min.y >= 5 - 1e-9 && bound(p).max.z <= 6.2 && bound(p).min.z >= -8.2);
  assert.ok(lantern.length > 40, 'lantern parts ' + lantern.length);
  close(Math.max(...lantern.map(p => bound(p).max.y)), 9.8, 1e-6);
  assert.ok(lantern.some(p => Math.abs(bound(p).max.y - 9.7) < 1e-9 && p.w > 14), 'roof at 9.5..9.7 m');
  const coffers = ceil.filter(p => p.color === '#e9c98f' && p.z >= 6 && p.z <= 18.01);
  assert.equal(coffers.length, 9, 'coffer beams under 星之厅');
  assert.ok(ceil.some(p => p.proxy && p.z === 12 && p.w >= 2.4), 'chandelier proxy');
  const south = partsOf('hall-south');
  assert.ok(south.length >= 40 && south.every(p => Math.abs(p.z - 21) < .5), 'south oculus wall pieces');
});

test('arches: three formal arches (z -8, 6, 18) + 花之厅 portico (z -21); pilasters behind the plants, clear of the kid', () => {
  for (const [group, row] of Object.entries(ARCHES)) {
    assert.equal(plan.arches[group], row);
    const parts = partsOf(group);
    assert.ok(parts.length >= 8, group);
    for (const p of parts) {
      const b = bound(p);
      assert.ok(Math.abs(p.z - row) < 1e-9, `${group} part off its row`);
      assert.ok(b.max.x <= 6.82 + 1e-9 && b.min.x >= -6.82 - 1e-9, `${group} inside the hall walls`);
      // Below 2.4 m (kid + margin) only the pilaster: |x| >= 6.15, |z-row| <= .37 (inside the plant zone).
      if (b.min.y < 2.4) {
        assert.ok(Math.min(Math.abs(b.min.x), Math.abs(b.max.x)) >= 6.15 - 1e-9 && Math.sign(b.min.x) === Math.sign(b.max.x), `${group} pilaster x ${b.min.x}..${b.max.x}`);
        assert.ok(b.max.z - row <= .37 + 1e-9 && row - b.min.z <= .37 + 1e-9, `${group} pilaster depth`);
      }
      // Over the walkway (|x| < 4.4) the arch flies at 3.8 m or higher.
      if (b.min.x < 4.4 && b.max.x > -4.4) assert.ok(b.min.y >= 3.8, `${group} soffit ${b.min.y} over the walkway`);
    }
  }
  // Every spot interior() lets the kid stand: its .49 m shoulder disc, 0..2.0 m tall, touches no arch.
  const arches = hallBoxes.filter(b => b.group in ARCHES);
  let spots = 0;
  for (let x = -6.5; x <= 6.5; x += .05) for (const row of Object.values(ARCHES)) for (let z = row - 1.3; z <= row + 1.3; z += .05) {
    // Spots where the .49 m disc already crosses the side wall (|x| > 6.82 - .49) are the old
    // wall-hugging strip the kid squeezes along; the arches only have to respect the rest.
    if (!app.run(`interior(hall, ${x}, ${z})`) || Math.abs(x) > 6.33) continue;
    spots++;
    for (const b of arches) {
      if (b.min.y >= 2.0) continue;
      const dx = Math.max(b.min.x - x, x - b.max.x, 0), dz = Math.max(b.min.z - z, z - b.max.z, 0);
      assert.ok(Math.hypot(dx, dz) >= .49 - 1e-9, `kid at ${x.toFixed(2)},${z.toFixed(2)} touches ${b.group} (${Math.hypot(dx, dz).toFixed(3)} m)`);
    }
  }
  assert.ok(spots > 5000, 'spots ' + spots);
  // The walkable corridor itself is untouched: the old interior() limits.
  assert.equal(app.run('interior(hall, 6.45, 3)'), true);
  assert.equal(app.run('interior(hall, 0, -22.45)'), true);
  assert.equal(app.run('interior(hall, 0, 20.45)'), true);
});

test('portico: garlands and blossoms high, 2.3 m from side doors; south stair bay z 16..21 keeps its floor clear', () => {
  const draws = app.drawsOf('houseMagic.hall(12)');
  const portico = draws.filter(d => d.z > -20.8 && d.z < -20.6 && d.high > 4 && d.maxX - d.minX < 12);
  assert.ok(portico.length === 8, 'portico blossoms ' + portico.length);
  assert.ok(portico.every(d => d.low >= 3.8), portico.map(d => d.low.toFixed(2)).join());
  for (const r of app.run('wings').filter(r => r.side)) assert.ok(Math.abs(-21 - r.row) >= 2.3);
  // Nothing new stands on the stair bay floor between the plants.
  const stair = hallBoxes.filter(b => b.max.z > 16 && b.min.z < 20.3 && b.min.y < 2.4 && Math.abs((b.min.x + b.max.x) / 2) < 6);
  assert.equal(stair.filter(b => b.kind === 'structure').map(b => b.group).join(), '');
});

// ------------------------------------------------------------------ lantern + skylight + oculus
test('lantern: 9.5 m clerestory in hall-ceil, cuttable high layer; skylight open to the sky', () => {
  const ceil = hallBoxes.filter(b => b.group === 'hall-ceil');
  assert.ok(ceil.every(b => b.cuttable && b.layer !== 'base'));
  assert.ok(ceil.some(b => b.layer === 'high' && b.max.y >= 9.5 && b.min.z <= -8 && b.max.z >= 6));
  const solid = hallBoxes.filter(b => b.kind !== 'floor');
  const blocked = (o, d) => solid.find(b => app.run(`houseColliders.rayBox(${JSON.stringify(o)}, ${JSON.stringify(d)}, ${JSON.stringify(b)})`) !== null);
  // Straight up from the court floor inside the octagon: nothing at all.
  for (let k = 0; k < 16; k++) for (const r of [0, .7, 1.4]) {
    // (Collider boxes round the rotated octagon corners are axis-aligned, so they are a little
    // conservative; the drawn octagon itself is open out to the 3.6 m apothem.)
    const a = k * Math.PI / 8, o = xyz(r * Math.sin(a), .1, -1 + r * Math.cos(a));
    assert.equal(blocked(o, xyz(0, 1, 0))?.group, undefined, `up at ${o.x.toFixed(2)},${o.z.toFixed(2)}`);
  }
  // Looking up from a first-person eye in the court sees sky through the octagon.
  for (const [x, z] of [[0, -1], [0, 4], [1, -4], [0, -6]]) {
    const o = xyz(x, 1.7, z), to = xyz(0, 9.6, -1);
    assert.equal(blocked(o, xyz(to.x - o.x, to.y - o.y, to.z - o.z))?.group, undefined, `1P look-up from ${x},${z}`);
  }
  // The roof closes outside the octagon.
  assert.ok(blocked(xyz(5.5, 6, -6.5), xyz(0, 1, 0)), 'roof corner');
});

test('oculus: the south wall has a real round opening, framed, with solid wall round it', () => {
  const south = hallBoxes.filter(b => b.group === 'hall-south');
  const hits = (o, d) => south.some(b => app.run(`houseColliders.rayBox(${JSON.stringify(o)}, ${JSON.stringify(d)}, ${JSON.stringify(b)})`) !== null);
  const O = plan.oculus;
  for (let k = 0; k < 12; k++) for (const r of [0, .6, 1.2]) {
    // (ring segments are rotated; their collider AABBs reach in to ~1.25 m, the drawn ring to 1.51 m)
    const a = k * Math.PI / 6;
    assert.ok(!hits(xyz(r * Math.cos(a), O.cy + r * Math.sin(a), 15), xyz(0, 0, 1)), `open at r=${r}`);
  }
  for (let k = 0; k < 24; k++) for (const r of [1.6, 2.1, 3]) {
    const a = k * Math.PI / 12, y = O.cy + r * Math.sin(a);
    if (y <= 0 || y >= 5) continue;
    assert.ok(hits(xyz(r * Math.cos(a), y, 15), xyz(0, 0, 1)), `wall/frame at r=${r} a=${k}`);
  }
  // Cut away, the south wall leaves its plinth: only the bottom band reaches the base layer.
  const base = south.filter(b => b.layer === 'base');
  assert.equal(base.length, 1);
  close(base[0].max.y, .45);
  // From the hall, first person, the kid looks out through it (B4's town).
  const eye = xyz(0, 1.7, 10), d = xyz(0, O.cy - 1.7, 11);
  assert.ok(!hallBoxes.filter(b => b.kind !== 'floor').some(b =>
    app.run(`houseColliders.rayBox(${JSON.stringify(eye)}, ${JSON.stringify(d)}, ${JSON.stringify(b)})`)?.tMin <= 1.6));
});

// ------------------------------------------------------------------ L1 / L2 alignment
test('L2: every plan part is a layout box, and a first-person frame draws exactly those boxes', () => {
  const same = (a, b) => ['x', 'y', 'z'].every(k => Math.abs(a.min[k] - b.min[k]) < 2e-3 && Math.abs(a.max[k] - b.max[k]) < 2e-3);
  for (const p of plan.parts) {
    const b = bound(p);
    for (const [layer, lo, hi] of [['base', -Infinity, .45], ['upper', .45, 5], ['high', 5, Infinity]]) {
      const y0 = Math.max(b.min.y, lo), y1 = Math.min(b.max.y, hi);
      if (y1 - y0 <= 1e-10) continue;
      const want = { min: { ...b.min, y: y0 }, max: { ...b.max, y: y1 } };
      assert.ok(hallBoxes.some(x => x.group === p.group && x.layer === layer && x.kind === 'structure' && same(x, want)),
        `${p.group}/${layer} at ${p.x},${p.y},${p.z} missing from buildLayout()`);
    }
  }
  for (const [x, z, fp] of [[0, 4, true], [0, 12, true], [0, -15, true], [0, 15, false], [-6.4, -4, false]]) {
    app.at(x, z, { pitch: deg(30) });
    app.frame(fp);
    const hidden = new Set(app.run('houseDebug.cutawayState().hiddenGroups'));
    const log = app.run('houseDebug.captureDrawnStructure()');
    const drawnGroups = new Set(log.map(r => r.group));
    const missing = hallBoxes.filter(b => b.kind === 'structure' && drawnGroups.has(b.group) &&
      (b.layer === 'base' || !hidden.has(b.group)) &&
      !plan.parts.some(p => p.proxy && same(b, { min: { ...bound(p).min, y: b.min.y }, max: { ...bound(p).max, y: b.max.y } })) &&
      !log.some(r => r.group === b.group && r.layer === b.layer && same(r, b)));
    assert.equal(missing.map(b => `${b.group}/${b.layer}@${b.min.x.toFixed(2)},${b.min.y.toFixed(2)},${b.min.z.toFixed(2)}`).join(' '), '', `${x},${z} ${fp ? '1P' : '3P'}`);
    for (const r of log) assert.ok(!(r.cuttable && hidden.has(r.group)), `${r.group}/${r.layer} drawn above the cut`);
    if (fp) for (const g of ['hall-ceil', 'hall-south', 'hall-arch1', 'hall-arch2', 'hall-arch3', 'hall-portico']) assert.ok(drawnGroups.has(g), g);
  }
});

test('L1: chandelier and star lamps hang inside their hall-ceil proxies, high above the kid', () => {
  app.at(0, 12, { pitch: deg(40) });
  app.frame(true);
  const proxies = plan.parts.filter(p => p.proxy).map(bound);
  const hung = app.drawsOf(`cutGroup('hall-ceil', () => hallCourt.draw(0, 12))`).filter(d => !d.blend && d.count === 36 && d.z > 6.5 && d.z < 18 && d.high < 4.77 && d.low > 3.5);
  assert.ok(hung.length >= 20, 'chandelier parts ' + hung.length);
  for (const d of hung) assert.ok(proxies.some(b => d.low >= b.min.y - 1e-6 && d.high <= b.max.y + 1e-6 &&
    d.minX >= b.min.x - 1e-6 && d.maxX <= b.max.x + 1e-6 && d.minZ >= b.min.z - 1e-6 && d.maxZ <= b.max.z + 1e-6),
  `chandelier part outside its proxy at ${d.x.toFixed(2)},${d.low.toFixed(2)},${d.z.toFixed(2)}`);
  assert.ok(proxies.every(b => b.min.y >= 3.8), 'nothing hangs below 3.8 m');
});

test('L1: third-person sweep along the hall: eye never inside a visible solid; arches between eye and kid come down', () => {
  let checked = 0;
  for (let z = -22; z <= 20; z += 2) for (const x of [0, -5, 5]) for (const yaw of [0, 90, 180, 270]) for (const el of [15, 31.5, 50, 70]) {
    if (!app.run(`interior(hall, ${x}, ${z})`)) continue;
    app.at(x, z, { yaw: deg(yaw), elevation: deg(el) });
    app.frame(false);
    const s = app.run('houseDebug.cutawayState()'), hidden = new Set(s.hiddenGroups);
    for (const [g, row] of Object.entries(ARCHES)) if ((s.eye.z - row) * (s.target.z - row) < 0) assert.ok(hidden.has(g), `${g} between eye and kid at ${x},${z} yaw ${yaw}`);
    if (s.eye.y >= 5) assert.ok(hidden.has('hall-ceil'), 'roofs off from above');
    const solids = hallBoxes.filter(b => b.kind !== 'furniture' && b.kind !== 'floor' && !(b.cuttable && hidden.has(b.group)));
    for (const b of solids) assert.ok(!['x', 'y', 'z'].every(k => s.eye[k] > b.min[k] && s.eye[k] < b.max[k]),
      `eye inside ${b.group}/${b.layer} at ${x},${z} yaw ${yaw} el ${el}`);
    checked++;
  }
  assert.ok(checked > 500, 'cases ' + checked);
});

// ------------------------------------------------------------------ light flower + time of day
test('seven-petal light flower: centred on the rug at the court, each petal points at its own door', () => {
  const C = app.run('hallCourt.COURT'), compass = app.run('hallCourt.COMPASS');
  assert.equal(compass.length, 7);
  assert.equal(new Set(compass).size, 7);
  close(C.cx, 0); close(C.cz, -1);
  assert.ok(C.cz > -8 && C.cz < 6, 'in 光之庭');
  for (const [i, name] of compass.entries()) {
    const r = app.run(`wings.find(r => r.name === ${JSON.stringify(name)})`);
    const door = r.side ? xyz(r.side * 7, 0, r.row) : xyz(0, 0, -23);
    const a = i * 2 * Math.PI / 7, petal = [Math.sin(a), -Math.cos(a)];
    const toDoor = [door.x - C.cx, door.z - C.cz], n = Math.hypot(...toDoor);
    const angle = Math.acos((petal[0] * toDoor[0] + petal[1] * toDoor[1]) / n) * 180 / Math.PI;
    assert.ok(angle < 35, `${name} petal is ${angle.toFixed(1)}° off its door`);
  }
  // The court quad: one textured draw at the court, painted with the world's rug.
  app.at(0, 2);
  app.frame(false);
  app.fills.length = 0;
  app.run(`world = {...world, rug: '#3a587c'}`);
  const court = app.drawsOf('hallCourt.draw(0, 2)').filter(d => d.tex && Math.abs(d.y - .038) < 1e-6);
  assert.equal(court.length, 1);
  close(court[0].z, -1);
  assert.ok(app.fills.includes('#3a587c'), 'rug colour painted into the medallion');
  const before = court[0].tex.tex;
  app.run(`world = {...world, rug: '#56713d'}`);
  const again = app.drawsOf('hallCourt.draw(0, 2)').find(d => d.tex && Math.abs(d.y - .038) < 1e-6);
  assert.notEqual(again.tex.tex, before, 'a new rug repaints the court');
  // Under the court the rug and its lines stay drawn (the rug's colour shows round the flower).
  const floor = app.drawsOf('drawHall(0, 2)').filter(d => d.color && Math.abs(d.y - .025) < 1e-6 && d.high < .04);
  assert.ok(floor.length >= 1, 'the rug box is still there');
});

test('time-shifting light: morning pastels, noon gold, amber dusk, silver-indigo night; pools follow the sun', () => {
  const L = h => app.run(`hallCourt.lightState(${h})`), off = h => app.run(`hallCourt.poolOffset(hallCourt.lightState(${h}))`);
  const [m, n, d, nt] = [7, 12, 18.4, 22].map(L);
  assert.ok(m.pastel > .8 && n.pastel < .45, 'pastel morning, plain gold noon');
  assert.ok(n.tint[0] > n.tint[1] && n.tint[1] > n.tint[2] + .3 && n.strength > .95, 'gold at noon');
  assert.ok(d.tint[0] > .95 && d.tint[2] < .5 && d.tint[1] < .7, 'amber at dusk');
  assert.ok(nt.tint[2] > nt.tint[0] && nt.night > .9 && nt.strength < .6, 'silver-indigo at night');
  assert.ok(off(8)[0] < -1 && off(17)[0] > 1, 'the pool walks from west (morning) to east (evening)');
  for (const h of [7, 12, 18.4, 22]) assert.ok(Math.hypot(...off(h)) <= 4.2 + 1e-9, 'pools stay in the court');
  // A real frame queues additive pools and stained glass, drawn after the scenery.
  for (const [hour, fp] of [[12, false], [12, true], [22, true]]) {
    const a = load({ hour });
    a.at(0, 4, { pitch: deg(45) });
    a.frame(fp);
    const draws = a.fullFrame();
    const add = draws.filter(x => x.blend === 'CONSTANT_ALPHA,ONE,ZERO,ONE'), glass = draws.filter(x => x.blend === 'DST_COLOR,ZERO,ZERO,ONE');
    assert.ok(add.length >= 8, `additive light at ${hour} ${fp}: ${add.length}`);
    const firstLight = draws.findIndex(x => x.blend);
    assert.ok(draws.slice(firstLight).every(x => x.blend), 'light pass is last');
    if (fp) assert.ok(glass.length >= 21, 'stained glass: 14 windows + 7 rosette panes');
    else assert.equal(glass.length, 0, 'no glass when the roof is cut away');
    assert.equal(a.run('lightQueue.length'), 0);
  }
  // Different hours light the court differently.
  const tintAt = hour => { const a = load({ hour }); a.at(0, 4); a.frame(false);
    return a.fullFrame().filter(x => x.blend === 'CONSTANT_ALPHA,ONE,ZERO,ONE').map(x => x.color.map(v => v.toFixed(2)).join()).join('|'); };
  assert.notEqual(tintAt(7.2), tintAt(12));
  assert.notEqual(tintAt(12), tintAt(18.4));
});

test('lantern plaster takes the hour: warm day, rosy dusk, moonlit night', () => {
  const tint = h => { const a = load({ hour: h }); return a.run(`hallCourt.tint('#fff0d6')`); };
  const [day, dusk, night] = [12, 18.4, 22].map(tint);
  assert.notEqual(day, dusk); assert.notEqual(dusk, night);
  const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  assert.ok(rgb(day)[0] > rgb(night)[0] && rgb(day).reduce((a, b) => a + b) > rgb(night).reduce((a, b) => a + b));
});

// ------------------------------------------------------------------ mats, secrets, plaque
test('threshold mats: seven jewel trims; a visited room lights its mat and its petal; a new world starts dark', () => {
  const a = load();
  a.at(0, 2);
  a.frame(false);
  const jewel = a.run('hallCourt.JEWEL');
  const hex = c => '#' + c.map(v => Math.round(v * 255).toString(16).padStart(2, '0')).join('');
  const trims = () => a.drawsOf('hallCourt.draw(0, 2)').filter(d => d.color && Math.abs(d.y - .0395) < 1e-6);
  const t = trims();
  assert.equal(t.length, 7);
  assert.deepEqual(new Set(t.map(d => hex(d.color))), new Set(Object.values(jewel)));
  for (const d of t) assert.ok(d.high < .045, 'below the cut-away name mat');
  const queued = () => { a.run('lightQueue.length = 0'); a.run('hallCourt.draw(0, 2)'); return a.run('lightQueue.length'); };
  const dark = queued();
  // Walking into the music room lights it.
  a.run(`scene = '音乐室'; Object.assign(kid, {x: 0, z: 2})`);
  a.run('hallCourt.draw(0, 2)');
  a.run(`scene = '大厅'; Object.assign(kid, {x: 0, z: 2})`);
  assert.deepEqual([...a.run('hallCourt.visited()')], ['音乐室']);
  const inner = a.drawsOf('hallCourt.draw(0, 2)').filter(d => d.color && Math.abs(d.y - .0415) < 1e-6);
  assert.equal(inner.filter(d => d.glow === 1).length, 1, 'one mat glows');
  assert.ok(queued() >= dark + 2, 'mat halo + petal glow');
  a.run(`world = {...world, id: 'w2'}`);
  a.run('hallCourt.draw(0, 2)');
  assert.deepEqual([...a.run('hallCourt.visited()')], []);
});

test('orbit secrets: a chalk Tuanzi facing north, a star on a pilaster back, paw prints on top of arch 2', () => {
  const a = load();
  a.at(0, 2);
  a.frame(true);
  const quads = a.drawsOf('hallCourt.draw(0, 2)').filter(d => d.tex && d.count === 6 && !d.blend);
  // QUAD normal is the model's third column.
  const normal = d => [d.model[8], d.model[9], d.model[10]];
  const doodle = quads.find(d => Math.abs(d.x - 5.6) < 1e-6 && Math.abs(d.z - 17.57) < 1e-6);
  assert.ok(doodle && normal(doodle)[2] < -.9, 'doodle on the planter, facing north');
  const star = quads.find(d => Math.abs(d.x + 6.525) < 1e-6 && d.z < -8.3);
  assert.ok(star && normal(star)[2] < -.9, 'star on the north face of arch 1');
  const paws = quads.find(d => Math.abs(d.z - 6) < 1e-6 && d.y > 5);
  assert.ok(paws && normal(paws)[1] > .9, 'paw prints facing up on arch 2');
  assert.ok(a.texts.includes('团子到此一游'));
  // They hide in the default view: in the foyer the camera sits south of the kid, behind the doodle.
  a.at(3.5, 19.5);
  a.frame(false);
  const eye = a.run('houseDebug.cutawayState().eye');
  assert.ok(eye.z > doodle.z, 'default foyer camera is south of the doodle (it faces away)');
});

test('museum plaque: brass-and-cream, on the south face of the wooden base, with the house and world names', () => {
  const a = load();
  a.at(0, 2);
  a.frame(false);
  const draws = a.drawsOf('hallCourt.plaque()');
  const q = draws.find(d => d.tex);
  assert.ok(q && q.z > 21.28 && q.z < 21.31 && q.high < -.4 && q.low > -1.02, 'on the middle layer of the base, south face');
  assert.ok(draws.some(d => d.color && d.z > 21.27 && d.z < 21.3), 'brass frame');
  assert.ok(a.texts.includes('我的小屋 · 七扇门'));
  assert.ok(a.texts.some(s => s.includes('光庭小屋')), 'world name');
  // Below the floors and outside every collider, like the base itself.
  assert.ok(!a.run('houseColliders.buildLayout()').boxes.some(b => b.min.z > 21.2 && b.max.y < 0));
  // drawHouse puts it after the base.
  const house = read('house.js');
  assert.ok(house.indexOf('hallCourt.plaque()') > house.indexOf('drawBase(-7,7,-23,21);'));
});

// ------------------------------------------------------------------ budget + fallbacks
test('draw budget: hall frames stay well under 950 draws (3P and 1P, day and night)', () => {
  for (const [hour, x, z, fp, pitch, el] of [[12, 0, 0, false], [12, 0, 4, true, 45], [22, 0, 4, true, 45], [12, 0, 12, true, 10],
    [12, 0, 0, false, undefined, 15], [12, 0, -1, false, undefined, 70], [12, -4, -5, false, undefined, 15], [12, 4, -5, false, undefined, 15]]) {
    const a = load({ hour });
    a.at(x, z, { pitch: pitch === undefined ? undefined : deg(pitch), elevation: el === undefined ? undefined : deg(el) });
    a.frame(fp);
    const n = a.fullFrame().length;
    assert.ok(n < 950, `${hour}h ${fp ? '1P' : '3P'} ${x},${z}: ${n} draws`);
  }
});

test('bare VM: without hall-court.js or colliders the hall still draws (old ceiling, plain south wall)', () => {
  const a = load({ court: false, colliders: false });
  assert.equal(a.run('typeof houseColliders'), 'undefined');
  assert.equal(a.run('typeof hallCourt'), 'undefined');
  a.at(0, 2);
  a.frame(true);
  assert.ok(a.drawsOf('drawHall(0, 2)').length > 100);
  const src = read('house.js');
  assert.match(src, /plan \? drawParts\(plan\.byGroup\['hall-ceil'\]\) : ceiling\(-7,7,-23,21,'#ffeace'\)/);
  assert.match(src, /plan \? drawParts\(plan\.byGroup\['hall-south'\]\) : box\(0,2\.5,21,14,5,\.36,'#ffeace'\)/);
});

const passed = results.filter(Boolean).length;
console.log(`b3-test: ${passed} passed${passed < results.length ? `, ${results.length - passed} FAILED` : ''}`);
process.exitCode = passed < results.length ? 1 : 0;
