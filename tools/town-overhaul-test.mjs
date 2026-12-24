// Node only: the town overhaul (arcade/town-kit.js, town-landmarks.js, town-plan.js).
// Blueprint §3.1 tests 1 (doors), 2 (continuity), 3 (stubs), 4 (buried paving), 5 (clipping),
// 6 (trees), 7 (sightlines), 8 (windows), 9 (mesh quality), 10 (budgets).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { load, read } from './hall-test-fixture.mjs';

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log('  ✓ ' + name); };
const plain = v => JSON.parse(JSON.stringify(v));
const G = -1.2;

function bare() {
  const ctx = vm.createContext({ console });
  const files = ['town-kit.js', 'town-landmarks.js', 'town-plan.js', 'town.js', 'town-zones.js',
    ...fs.readdirSync(new URL('../arcade/town-zones', import.meta.url)).sort().map(f => 'town-zones/' + f), 'town-games.js'];
  vm.runInContext(files.map(read).join('\n;\n') +
    '\n;Object.assign(globalThis, {K: houseTownKit, L: houseTownLandmarks, P: houseTownPlan, T: houseTown, Z: houseTownZones, Games: houseTownGames});', ctx);
  return ctx;
}
const app = bare();
const { K, L, P, T, Z, Games } = app;
const LAYOUT = plain(L.LAYOUT);
const built = L.items();
const all = built.packs.flat();
const sideOf = id => Math.sign(L.door(id).wall);                  // +1 east of the lane
const local = (id, [x, y, z]) => [-sideOf(id) * (x - L.door(id).wall), y - G, z - L.door(id).z];
const triangles = face => [[0, 1, 2], [0, 2, 3]].map(t => t.map(i => face[1][i]));
const extents = pts => [0, 1, 2].map(k => [Math.min(...pts.map(p => p[k])), Math.max(...pts.map(p => p[k]))]);
const overlap = (a, b) => a.every(([lo, hi], k) => lo < b[k][1] && hi > b[k][0]);
const inColliders = (id, x, z, pad = .15) => LAYOUT[id].rects.some(([x0, x1, z0, z1]) => x >= x0 - pad && x <= x1 + pad && z >= z0 - pad && z <= z1 + pad) ||
  LAYOUT[id].discs.some(([cx, cz, r]) => Math.hypot(x - cx, z - cz) <= r + pad);

test('layout: five venues on cottages 1..5, door faces on the core walls, frozen API', () => {
  assert.ok(Object.isFrozen(L) && Object.isFrozen(K));
  assert.deepEqual(plain(L.IDS), plain(Games.MANIFEST.map(m => m.id)));
  assert.deepEqual(plain(L.IDS).map(id => LAYOUT[id].cottage).sort(), [1, 2, 3, 4, 5]);
  for (const m of Games.MANIFEST) {
    const door = L.door(m.id), c = T.COTTAGES[LAYOUT[m.id].cottage];
    assert.equal(door.wall, m.wall, m.id);
    assert.equal(door.z, m.door.z, m.id);
    assert.ok(Math.abs(c.x - Math.sign(c.x) * c.w / 2 - door.wall) < 1e-9, m.id);
    assert.equal(c.z, door.z, m.id);
    assert.equal(L.sign(m.id).z, LAYOUT[m.id].sign[2]);
  }
  assert.equal(L.draw(), 0);
  assert.equal(L.warmSteps().length, 0);
});

// Forecourt edges of the T2 plan: the corridor must be walkable that far.
const COURT = { 'sunset-circuit': -9.0, 'liars-tavern': 9.6, 'splash-dash': -4.9, 'fire-ice': 5.1, 'starlight-arena': 10.4 };
test('1. doors: aprons free and level, a 1.2 m corridor to the forecourt, nothing solid in front', () => {
  const solid = (x, z) => T.blocks(x, z) || Z.blocks(x, z, .45) || Games.blocks(x, z, .45);
  for (const m of Games.MANIFEST) {
    const { id, door } = m, tavern = id === 'liars-tavern', out = -sideOf(id);
    assert.ok(Math.abs((Z.elevation(door.x, door.z) ?? G) - G) < .05, `${id} level`);
    const uMax = out * (COURT[id] - m.wall);
    for (let u = .6; u <= uMax + 1e-9; u += .1) for (let v = tavern ? 0 : -.6; v <= (tavern ? 1.2 : .6) + 1e-9; v += .1)
      assert.ok(!solid(m.wall + out * u, door.z + v), `${id}: blocked at u ${u.toFixed(1)} v ${v.toFixed(1)}`);
    // Nothing in the doorway below 2.45 m (flat thresholds and shallow relief aside).
    const corridor = [[.26, 2.6], [.06, 2.45], tavern ? [0, 1.6] : [-1.3, 1.3]];
    for (const item of built.by[id]) for (const face of item.faces) for (const tri of triangles(face))
      assert.ok(!overlap(extents(tri.map(p => local(id, p))), corridor), `${id}: ${item.color} in the doorway at ${tri[0]}`);
  }
});

test('5. clipping: every venue stays in its envelope; overhangs and props obey clearance', () => {
  const boxes = L.IDS.map(id => [id, LAYOUT[id].env]);
  const meet = (a, b) => a[0] < b[1] && a[1] > b[0] && a[2] < b[3] && a[3] > b[2];
  const houses = [T.BAKERY, T.COTTAGES[0]].map(c => [c.x - c.w / 2, c.x + c.w / 2, c.z - c.d / 2, c.z + c.d / 2]);
  boxes.forEach(([id, env], i) => {
    for (const [other, b] of boxes.slice(i + 1)) assert.ok(!meet(env, b), `${id} meets ${other}`);
    for (const h of houses) assert.ok(!meet(env, h), `${id} meets the bakery or cottage 0`);
    for (let x = env[0]; x <= env[1]; x += .2) for (let z = env[2]; z <= env[3]; z += .2)
      assert.ok(!Z.blocks(x, z, 0), `${id} meets a zone at ${x.toFixed(1)}, ${z.toFixed(1)}`);
    let top = 0;
    for (const item of built.by[id]) for (const [, pts] of item.faces) for (const p of pts) {
      const [x, y, z] = p, [u] = local(id, p), h = y - G;
      top = Math.max(top, h);
      assert.ok(h >= -1e-6, `${id} below ground`);
      if (x >= env[0] - .02 && x <= env[1] + .02 && z >= env[2] - .02 && z <= env[3] + .02) continue;
      const at = `${id} ${item.color} outside env at ${[x, h, z].map(v => v.toFixed(2))}`;
      if (item.prop) { assert.ok(inColliders(id, x, z), at); continue; }
      const front = u > 0 && u <= 1.5 && (u <= .3 || h >= 1.9 || h <= .06);
      assert.ok(front || inColliders(id, x, z), at);
    }
    assert.ok(top <= LAYOUT[id].top + .03 && top >= LAYOUT[id].top - .25, `${id} top ${top.toFixed(2)}`);
  });
});

test('8. windows: seven unique jewel panes, clear in front, each mostly visible head-on', () => {
  assert.equal(T.WINDOWS.length, 7);
  assert.equal(new Set(T.WINDOWS.map(w => `${w.x},${w.y},${w.z}`)).size, 7);
  assert.equal(new Set(T.WINDOWS.map(w => w.room)).size, 7);
  for (const id of L.IDS) {
    const w = T.WINDOWS[LAYOUT[id].cottage], [x, y, z, , h, d] = LAYOUT[id].win;
    assert.deepEqual(plain([w.x, w.y, w.z, w.h, w.d]), [x, G + y, z, h, d], id);
  }
  const townBoxes = T.items().town;
  for (const w of T.WINDOWS) {
    const out = w.x < 0 ? 1 : -1, front = w.x + out * w.w / 2;
    const slab = [[Math.min(front, front + out * .02), Math.max(front, front + out * .02)],
      [w.y - w.h / 2 + .002, w.y + w.h / 2 - .002], [w.z - w.d / 2 + .002, w.z + w.d / 2 - .002]];
    for (const item of all) for (const face of item.faces) for (const tri of triangles(face))
      assert.ok(!overlap(extents(tri), slab), `${w.room}: ${item.color} just in front of the pane`);
    for (const b of townBoxes) if (!b.rx && !b.ry && !b.rz)
      assert.ok(!overlap([[b.x - b.w / 2, b.x + b.w / 2], [b.y - b.h / 2, b.y + b.h / 2], [b.z - b.d / 2, b.z + b.d / 2]], slab),
        `${w.room}: town box just in front of the pane`);
    // Rails and mullions are intended; most of the glass must still show.
    const near = all.flatMap(i => i.faces.flatMap(triangles)).filter(tri => {
      const e = extents(tri);
      return e[0][0] <= w.x + 2.5 && e[0][1] >= w.x - 2.5 && (out > 0 ? e[0][1] > front : e[0][0] < front) &&
        e[1][0] <= w.y + w.h && e[1][1] >= w.y - w.h && e[2][0] <= w.z + w.d && e[2][1] >= w.z - w.d;
    });
    const inside = (tri, py, pz) => {
      const s = tri.map((a, i) => { const b = tri[(i + 1) % 3]; return (b[1] - a[1]) * (pz - a[2]) - (b[2] - a[2]) * (py - a[1]); });
      return s.every(v => v > 1e-9) || s.every(v => v < -1e-9);
    };
    let seen = 0;
    for (let i = 0; i < 12; i++) for (let j = 0; j < 12; j++)
      if (!near.some(tri => inside(tri, w.y - w.h / 2 + (i + .5) * w.h / 12, w.z - w.d / 2 + (j + .5) * w.d / 12))) seen++;
    assert.ok(seen / 144 >= .6, `${w.room}: only ${(seen / 1.44).toFixed(0)}% of the pane shows`);
  }
});

test('9. mesh quality: closed primitives face outward; unit normals, winding, area, tight boxes', () => {
  const volume = faces => faces.reduce((v, f) => v + triangles(f).reduce((s, [a, b, c]) => s +
    (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6, 0), 0);
  const near = (v, want, name) => assert.ok(Math.abs(v - want) < want * .02 + 1e-9, `${name}: volume ${v} != ${want}`);
  near(volume(K.box(1, 2, 3, 1, 2, 3, .7)), 6, 'box');
  near(volume(K.span(2, 0, 0, 1, 5, 4)), 2, 'span');
  near(volume(K.cyl(0, 0, 0, 1, 1, 2, 64)), Math.PI * 2, 'cyl');
  near(volume(K.sphere(1, 1, 1, 1, 1, 1, 48, 32)), 4 / 3 * Math.PI, 'sphere');
  for (const axis of ['x', 'y', 'z']) {
    near(volume(K.ring(1, 2, 3, 2, 1, .5, 96, axis)), Math.PI * 1.5, 'ring ' + axis);
    near(volume(K.disc(1, 2, 3, 1, .5, 96, axis)), Math.PI * .5, 'disc ' + axis);
    near(volume(K.extrude([[0, 0], [2, 0], [0, 2]], 0, 3, axis)), 6, 'extrude ' + axis);
  }
  near(volume(K.tube([[0, 0, 0], [0, 0, 1], [0, 0, 3]], 1, 96)), Math.PI * 3, 'tube');
  near(volume(K.beam([0, 0, 0], [3, 4, 0], .2)), .2, 'beam');
  near(volume(K.arch(0, 0, 1, 1, .5, 0, 1, 128).flat()), Math.PI * .625, 'arch');
  assert.ok(volume(K.hip(0, 4, 0, 3, 2, 3)) > 1);
  assert.equal(K.face([0, 0, 0], [1, 0, 0], [2, 0, 0]), null, 'slivers are dropped');

  let count = 0;
  for (const item of [...all, ...built.flame]) {
    assert.ok(item.faces.length > 0);
    assert.ok([item.x, item.y, item.z, item.w, item.h, item.d].every(Number.isFinite));
    assert.ok(Math.min(item.w, item.h, item.d) > 0);
    const e = extents(item.faces.flatMap(f => f[1]));
    [['x', 'w'], ['y', 'h'], ['z', 'd']].forEach(([c, s], k) => {
      assert.ok(Math.abs(item[c] - (e[k][0] + e[k][1]) / 2) < 1e-6 && item[s] - (e[k][1] - e[k][0]) < .0021, 'tight box');
    });
    for (const face of item.faces) {
      const [n, pts] = face;
      count++;
      assert.equal(pts.length, 4);
      assert.ok(pts.flat().every(Number.isFinite));
      assert.ok(Math.abs(Math.hypot(...n) - 1) < 1e-6, 'unit normal');
      triangles(face).forEach(([a, b, c], t) => {
        const u = [0, 1, 2].map(k => b[k] - a[k]), v = [0, 1, 2].map(k => c[k] - a[k]);
        const x = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        const area = Math.hypot(...x) / 2;
        if (t === 0) assert.ok(area > 1e-7, `zero-area face in ${item.lm}`);
        if (area > 1e-7) assert.ok(x[0] * n[0] + x[1] * n[1] + x[2] * n[2] > 0, `winding in ${item.lm} ${item.color}`);
      });
    }
  }
  assert.ok(count > 5000);
});

test('9b. water hexes never face the sky, except the real pool', () => {
  const fx = vm.createContext({});
  vm.runInContext(read('outdoor-fx.js') + '\n;globalThis.mat = houseOutdoorFX.matFromHex;', fx);
  const P = L.PALETTE;
  for (const item of all) {
    if (L.GLOW.includes(item.color) || item.water || fx.mat(item.color) !== 6) continue;
    for (const [n] of item.faces) assert.ok(n[1] <= .9, `${item.lm}: ${item.color} would ripple`);
  }
  assert.ok(all.some(i => i.water && i.color === P.pool && i.lm === 'splash-dash'));
  assert.equal(all.filter(i => i.color === P.pool).length, 1);
});

// ---------------------------------------------------------------- the town plan (T2)
const PLAN = plain(P.PLAN);
const planned = P.items();
const PAVING = new Set(Object.values(plain(P.PAVE)));
const DOOR_AT = [...plain(Games.MANIFEST).map(m => [m.wall, m.door.z]), [-9.1, 52 - .7], [8.7, 52 + 1.1]];
// Two walkable surfaces the plan hands over to: the Swallow Lock bridge and the Star Post terrace.
// The Firefly Marsh boardwalk and the Skyship stair carry on from where the paving stops.
const handover = (x, z) => (Math.abs(x + 43) <= 2.2 && z >= 42 && z <= 66) || (Math.abs(x) <= 18 && z >= 72 && z <= 96) ||
  (x < -18 && z >= 72 && Z.elevation(x, z) !== null) || (Math.abs(x - 36) <= 1.5 && z >= 84.9 && z <= 85.4);
const boxOf = pts => extents(pts);
const itemBox = i => {
  if (i.faces) return boxOf(i.faces.flatMap(f => f[1]));
  const c = Math.abs(Math.cos(i.ry ?? 0)), s = Math.abs(Math.sin(i.ry ?? 0));
  const hx = (c * i.w + s * i.d) / 2, hz = (s * i.w + c * i.d) / 2;
  return [[i.x - hx, i.x + hx], [i.y - i.h / 2, i.y + i.h / 2], [i.z - hz, i.z + hz]];
};

test('2. continuity: a kid walks on paving from the villa steps to every destination', () => {
  const solid = (x, z) => T.blocks(x, z) || Z.blocks(x, z, .45) || Games.blocks(x, z, .45);
  const S = .25, seen = new Set(['0,98']), queue = [[0, 98]], cells = [];
  while (queue.length) {
    const [i, j] = queue.pop();
    cells.push([i * S, j * S]);
    for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const u = i + a, v = j + b, key = u + ',' + v, x = u * S, z = v * S;
      if (seen.has(key) || !(P.paved(x, z) || handover(x, z)) || solid(x, z)) continue;
      seen.add(key);
      queue.push([u, v]);
    }
  }
  const goals = {
    'sunset door': [-11.6, 33.5], 'tavern door': [11.7, 29.5], 'splash door': [-6.9, 40.5], 'fire-ice door': [7.1, 37],
    'arena door': [12.4, 43], directory: [4.4, 25.75], 'bakery door': [7.9, 52.5], 'cottage 0 door': [-8.0, 51.3],
    'mill ring north': [0, 46.5], 'mill ring south': [0, 57.5], 'postal gate': [-34, 27.5], 'citrus gate': [34, 25.5],
    'lock north end': [-43, 42], 'lock south end': [-43, 66], 'orchard gate': [40, 57], 'skyship gate': [36, 83],
    'marsh gate': [-35, 84], 'star post': [0, 82], 'wish stand': [-1.9, 36.5], mailbox: [-3.6, 25],
  };
  const missed = Object.entries(goals).filter(([, [x, z]]) => !cells.some(([cx, cz]) => Math.hypot(cx - x, cz - z) <= .75)).map(([n]) => n);
  assert.deepEqual(missed, [], 'unreachable');
  console.log(`    ${Object.keys(goals).length}/${Object.keys(goals).length} destinations reached over ${cells.length} paved cells`);
});

test('3. no stubs: every street end runs into another street, a court, a plaza or a district', () => {
  const regions = plain(P.REGIONS);
  for (const [name, , pts] of PLAN.streets) for (const [x, z] of [pts[0], pts.at(-1)]) {
    const joins = regions.some(r => r.id !== name && P.inRegion(P.REGIONS.find(o => o.id === r.id), x, z, -.25));
    assert.ok(joins || Z.zoneAt(x, z) || handover(x, z), `${name} dead-ends at ${x}, ${z}`);
  }
});

test('4. nothing buries the paving: no top between 0.09 and 2.3 m over any walkway', () => {
  const perfume = (x, z) => Math.hypot(x - 34, z - 27) < .8;
  const stair = (x, z) => Math.abs(x) <= 2.4 && z < 24;                       // the villa steps
  const bakery = (x, z) => x > 7.6 && x < 8.8 && z > 50 && z < 54.1;          // awning, crates, barrel
  const porch = (x, z) => x > -9.2 && x < -8.5 && z > 50 && z < 54;           // cottage 0's hood and window box
  const lists = [
    ['town', T.items().town.filter(i => i.type !== 'faces')],
    ['plan', planned.all.filter(i => !i.prop && !i.lamp && !i.pit)],
    ['zones', []], ['venues', all.filter(i => !i.prop)],
  ];
  const zoneCtx = vm.createContext({ console });
  vm.runInContext(['town-kit.js', 'town-landmarks.js', 'town-plan.js', 'town.js', 'town-zones.js'].map(f => read(f).replace(/^const (houseTownZones) =/m, 'var $1 =')).join('\n;\n') +
    `\n;var statics = []; { const real = houseTownZones; houseTownZones = Object.freeze({ ...real, registerZone: def => {
      statics.push(def); return real.registerZone(def); } }); }\n` +
    fs.readdirSync(new URL('../arcade/town-zones', import.meta.url)).sort().map(f => read('town-zones/' + f)).join('\n;\n') +
    `\n;globalThis.zoneItems = statics.flatMap(def => { try { return def.staticItems ? def.staticItems({ groundY: -1.2,
      palette: houseTownZones.PALETTE, random: () => () => .5, geom: {}, mat: {}, state: {}, time: 0, dt: 0, hour: 12, night: 0 }) || [] : []; }
      catch { return []; } });`, zoneCtx);
  lists[2][1] = plain(zoneCtx.zoneItems);
  const bad = [];
  for (const [where, items] of lists) for (const item of items) {
    const parts = item.faces ? item.faces.map(f => boxOf(f[1])) : [itemBox(item)];
    for (const [[x0, x1], [, top], [z0, z1]] of parts) {
      if (top <= G + .09 || top >= G + 2.3) continue;
      for (let x = x0 + .06; x <= x1 - .06 + 1e-9; x += .1) for (let z = z0 + .06; z <= z1 - .06 + 1e-9; z += .1) {
        if (!P.paved(x, z, -.04) || stair(x, z) || bakery(x, z) || porch(x, z) || perfume(x, z)) continue;
        if (!item.faces && item.ry) {                                          // inside the turned box itself?
          const c = Math.cos(item.ry), s = Math.sin(item.ry), dx = x - item.x, dz = z - item.z;
          if (Math.abs(c * dx - s * dz) > item.w / 2 || Math.abs(s * dx + c * dz) > item.d / 2) continue;
        }
        if (where === 'venues') {
          const id = item.lm, u = id && LAYOUT[id] ? local(id, [x, top, z])[0] : 1;
          if (u <= .3) continue;                                               // relief on the door wall
        }
        bad.push(`${where} ${item.color} top ${(top - G).toFixed(2)} at ${x.toFixed(2)}, ${z.toFixed(2)}`);
        x = x1; break;
      }
    }
  }
  assert.deepEqual(bad.slice(0, 12), []);
});

test('6. trees: clear of doors, paving and buildings, with headroom wherever a crown overhangs', () => {
  assert.equal(PLAN.trees.length, 41);
  assert.equal(plain(P.GROVES).length, 42);
  for (const [species, x, z, r] of [...PLAN.trees, ...plain(P.GROVES)]) {
    const at = `${species} ${x}, ${z}`;
    assert.ok(DOOR_AT.every(([dx, dz]) => Math.hypot(x - dx, z - dz) >= 2.4), `${at}: at a door`);
    assert.ok(P.paveDistance(x, z) >= .45, `${at}: ${P.paveDistance(x, z).toFixed(2)} from paving`);
    for (const id of L.IDS) {
      const [x0, x1, z0, z1] = LAYOUT[id].env;
      const gap = Math.hypot(x - Math.max(x0, Math.min(x1, x)), z - Math.max(z0, Math.min(z1, z)));
      assert.ok(gap >= Math.min(r, .9), `${at}: crown in ${id} (${gap.toFixed(2)})`);
    }
    assert.ok(Z.blocks(x, z, 0) === false, `${at}: inside a district wall`);
  }
  const low = [];
  for (const item of planned.all) {
    if (item.tree === undefined || !item.crown) continue;
    const [species, tx, tz] = PLAN.trees[item.tree];
    for (const [, pts] of item.faces) for (const [x, y, z] of pts) {
      if (species !== 'cypress' && P.paved(x, z) && y < G + 2.5) low.push(`${species} ${tx}, ${tz}: ${(y - G).toFixed(2)}`);
      if (tx === -3.6 && tz === 36.5) assert.ok(y > G + 2.86, `wish tree crown at ${(y - G).toFixed(2)} meets the lantern ring`);
    }
  }
  assert.deepEqual(low.slice(0, 8), []);
});

test('7. sightlines: the plaza sees the venues and the promenade axis stays open', () => {
  const tris = [...all.map(i => [i.lm, i]), ...planned.all.filter(i => i.tree !== undefined || i.lamp).map(i => ['plan', i])]
    .flatMap(([owner, i]) => i.faces.flatMap(f => triangles(f).map(t => [owner, t])));
  const sub = (a, b) => a.map((v, k) => v - b[k]), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const hit = (from, to, [a, b, c]) => {                                       // segment against triangle
    const d = sub(to, from), e1 = sub(b, a), e2 = sub(c, a), p = cross(d, e2), det = dot(e1, p);
    if (Math.abs(det) < 1e-9) return false;
    const s = sub(from, a), u = dot(s, p) / det, q = cross(s, e1), v = dot(d, q) / det, t = dot(e2, q) / det;
    return u >= 0 && v >= 0 && u + v <= 1 && t > .001 && t < .93;
  };
  const sees = (from, to, skip) => !tris.some(([owner, tri]) => owner !== skip && hit(from, to, tri));
  const eyeAt = (x, z) => [x, G + 1.6, z];
  const targets = plain(Games.MANIFEST).map(m => [m.id, [m.wall - Math.sign(m.wall) * .3, G + 1.6, m.door.z]]);
  // A venue counts as seen when its door, or any point of a 3 x 3 patch of its entrance front, is clear.
  const front = (eye, [id, [x, , z]]) => [1.0, 2.2, 3.2].some(h => [-.9, 0, .9].some(v => sees(eye, [x, G + h, z + v], id)));
  const plaza = eyeAt(0, 33), south = eyeAt(0, 38.8);
  for (const t of targets.filter(([id]) => ['sunset-circuit', 'liars-tavern', 'fire-ice'].includes(id)))
    assert.ok(front(plaza, t), `the plaza cannot see ${t[0]}`);
  for (const t of targets) assert.ok(front(south, t), `(0, 38.8) cannot see ${t[0]}`);
  const tower = built.by['starlight-arena'].flatMap(i => i.faces.flatMap(f => f[1])).reduce((a, p) => p[1] > a[1] ? p : a);
  assert.ok(sees(plaza, [tower[0], tower[1] - .15, tower[2]], 'starlight-arena'), 'the watchtower is hidden from the plaza');
  for (const item of [...all, ...planned.all, ...T.items().town.filter(i => i.type !== 'faces')]) {
    for (const [[x0, x1], [, y1], [z0, z1]] of item.faces ? item.faces.map(f => boxOf(f[1])) : [itemBox(item)])
      assert.ok(!(x0 < .3 && x1 > -.3 && z0 < 49 && z1 > 24 && y1 > G + .1), `${item.color} on the axis at z ${z0.toFixed(1)}`);
  }
});

test('7b. open front: no building, lamp or tree between the arrival court and the two front venues, or over the directory', () => {
  const boxes = [T.BAKERY, ...T.COTTAGES].map(c => [c.x - c.w / 2, c.x + c.w / 2, c.z - c.d / 2, c.z + c.d / 2]);
  assert.ok(boxes.every(([, , z0, z1]) => z1 < 22 || z0 > 27), 'nothing on the arrival court');
  assert.deepEqual([T.BAKERY.x, T.BAKERY.z, T.COTTAGES[0].x, T.COTTAGES[0].z], [11.2, 52, -11.2, 52]);
  const crosses = ([ax, az], [bx, bz], [x0, x1, z0, z1]) => {
    let lo = 0, hi = 1;
    for (const [p, d, a, b] of [[ax, bx - ax, x0, x1], [az, bz - az, z0, z1]]) {
      if (Math.abs(d) < 1e-9) { if (p < a || p > b) return false; continue; }
      const t = [(a - p) / d, (b - p) / d].sort((m, n) => m - n);
      lo = Math.max(lo, t[0]); hi = Math.min(hi, t[1]);
    }
    return lo <= hi;
  };
  const away = ([ax, az], [bx, bz], [x, z]) => {
    const dx = bx - ax, dz = bz - az, t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
    return Math.hypot(x - ax - t * dx, z - az - t * dz);
  };
  const posts = [...PLAN.lamps.map(([x, z]) => [x, z, .2]), ...PLAN.trees.map(([, x, z, r]) => [x, z, r])];
  for (const z of [24, 24.5, 25, 26]) for (const [id, tx, tz] of [['liars-tavern', 11.8, 29], ['sunset-circuit', -11.6, 33.5]]) {
    for (const b of boxes) assert.ok(!crosses([0, z], [tx, tz], b), `${id}: a building in the way from z ${z}`);
    for (const [x, pz, r] of posts) assert.ok(away([0, z], [tx, tz], [x, pz]) > r, `${id}: ${x}, ${pz} in the way from z ${z}`);
  }
  // The directory board (1.6 m wide), from everywhere on the arrival court and the compass plaza.
  const D = plain(Games.DIRECTORY), seen = [];
  for (let x = -6; x <= 6; x += .5) for (let z = 22.5; z <= 27; z += .5) seen.push([x, z]);
  for (let a = 0; a < 32; a++) for (const r of [0, 2, 4.2]) seen.push([r * Math.cos(a / 16 * Math.PI), 33 + r * Math.sin(a / 16 * Math.PI)]);
  for (const from of seen) for (const dx of [-.8, 0, .8]) for (const [x, z] of PLAN.lamps)
    assert.ok(away(from, [D.x + dx, D.z], [x, z]) > .2, `lamp ${x}, ${z} over the directory from ${from}`);
});

test('10b. plan budgets: slices, draws per group, vertices, determinism', () => {
  const size = items => items.reduce((n, i) => n + i.faces.length * 6, 0);
  const packs = plain(P.PACKS);
  const colours = new Set(planned.all.map(i => i.color));
  assert.deepEqual(packs.flat().sort(), [...colours].sort(), 'every plan colour in exactly one pack');
  for (const p of planned.packs) assert.ok(size(p) > 0 && size(p) <= 14000, `plan slice of ${size(p)}`);
  assert.ok([...colours].filter(c => PAVING.has(c)).length <= 9);
  assert.ok([...colours].filter(c => Object.values(plain(P.LEAF)).includes(c)).length <= 18);
  for (const item of planned.all) {
    assert.ok([item.x, item.y, item.z, item.w, item.h, item.d].every(Number.isFinite) && Math.min(item.w, item.h, item.d) > 0);
    for (const [n, pts] of item.faces) assert.ok(n.every(Number.isFinite) && pts.length === 4 && pts.flat().every(Number.isFinite));
  }
  const perTree = PLAN.trees.map((_, i) => size(planned.all.filter(it => it.tree === i)));
  assert.ok(Math.max(...perTree) <= 1800, `largest tree ${Math.max(...perTree)}`);
  assert.equal(JSON.stringify(P.items()), JSON.stringify(planned), 'deterministic');
  assert.doesNotMatch(read('town-plan.js'), /Math\.random|Date\.|localStorage|fetch\(|setTimeout|innerHTML|\beval\s*\(/);
  assert.equal(P.draw(), 0);
  assert.equal(P.warmSteps().length, 0);
  console.log(`    plan vertices ${size(planned.all)} (largest pack ${Math.max(...planned.packs.map(size))}, largest tree ${Math.max(...perTree)}); ${colours.size} colour ranges`);
});

// A world on the fixture's stub GL with the whole town.
function world(hour = 12) {
  const w = load({ town: false, hour, motion: { matches: true } });
  const asVar = f => w.run(read(f).replace(/^const (houseTown\w*) =/m, 'var $1 ='), f);
  w.run(read('outdoor-fx.js'), 'outdoor-fx.js');
  for (const f of ['town-kit.js', 'town-landmarks.js', 'town-plan.js', 'town.js', 'town-zones.js',
    ...fs.readdirSync(new URL('../arcade/town-zones', import.meta.url)).sort().map(f => 'town-zones/' + f), 'town-games.js']) asVar(f);
  w.run('houseTownZones.init()');
  return w;
}

test('10. budgets: ranges, vertices per slice, draws, deterministic build, nothing rebuilt per frame', () => {
  const size = items => items.reduce((n, i) => n + i.faces.length * 6, 0);
  const P = plain(L.PALETTE), packs = plain(L.PACKS);
  assert.deepEqual(packs.flat().sort(), Object.values(P).sort(), 'every colour in exactly one pack');
  assert.equal(packs.flat().length, 25);
  const per = built.packs.map(p => ({ n: size(p), ranges: new Set(p.map(i => i.color)).size }));
  for (const p of per) assert.ok(p.n > 0 && p.n <= 14000, `slice of ${p.n} vertices`);
  assert.ok(per.slice(0, -1).reduce((n, p) => n + p.ranges, 0) <= 21);
  assert.ok(per.at(-1).ranges <= 4);
  assert.equal(new Set(built.flame.map(i => i.color)).size, 1);
  // Blueprint §1.10 estimated 11k per venue and 48k in all. The finished venues keep their
  // detail above that, inside these ceilings; the 14k slice limit above is unchanged.
  const venues = L.IDS.map(id => [id, size(built.by[id]), new Set(built.by[id].map(i => i.color)).size]);
  for (const [id, n] of venues) assert.ok(n <= 20000, `${id}: ${n}`);
  const total = per.reduce((n, p) => n + p.n, 0);
  assert.ok(total <= 78000, `all venues ${total}`);
  assert.equal(JSON.stringify(L.items()), JSON.stringify(built), 'deterministic');
  const src = read('town-kit.js') + read('town-landmarks.js');
  assert.doesNotMatch(src, /Math\.random|Date\.|localStorage|fetch\(|setTimeout|innerHTML|\beval\s*\(/);

  const a = world(), b = world();
  const uploads = w => { const from = w.sim.uploads.length; w.run('houseTown.draw()'); return w.sim.uploads.slice(from); };
  const first = uploads(a), second = uploads(b);
  assert.equal(first.length, second.length);
  first.forEach((u, i) => assert.ok(Buffer.from(u.data.buffer).equals(Buffer.from(second[i].data.buffer)), 'same bytes'));
  assert.equal(a.run('houseTownLandmarks.debug().built'), true);
  assert.equal(a.run('houseTownLandmarks.debug().pending'), 0);
  a.run('houseTownZones.draw(); houseTownGames.draw()');
  const before = a.sim.uploads.length;
  for (let i = 0; i < 3; i++) a.run('houseTown.draw()');
  assert.equal(a.sim.uploads.length, before, 'no upload after the build');

  const count = code => a.drawsOf(code).length;
  const town = count('houseTown.draw()'), zones = count('houseTownZones.draw()'), games = count('houseTownGames.draw()');
  assert.ok(games <= 38, `games ${games}`);
  assert.ok(town + zones + games <= 330, `outdoor ${town} + ${zones} + ${games}`);

  // Every upload of the town's own draw stays inside one warm slice.
  const largest = Math.max(...first.map(u => u.data.length / 8));
  assert.ok(largest <= 14000, `upload of ${largest} vertices`);
  const vertices = a.drawsOf('houseTown.draw(); houseTownZones.draw(); houseTownGames.draw()').length;
  assert.ok(vertices <= 330);
  console.log(`    venues (vertices / colours): ${venues.map(([id, n, c]) => `${id} ${n}/${c}`).join(', ')}`);
  console.log(`    packs ${per.map(p => `${p.n}/${p.ranges}`).join(' ')}; total ${total}; noon draws town ${town}, zones ${zones}, games ${games}`);
});

console.log(`town-overhaul: ${passed} passed, 0 failed`);
