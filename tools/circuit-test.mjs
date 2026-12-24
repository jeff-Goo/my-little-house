// Node only: HAPPY RACE (arcade/games/sunset-circuit) — tracks, physics, items, AI, sound, models and boot.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import os from 'node:os';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';

const dir = new URL('../arcade/games/sunset-circuit/', import.meta.url);
const read = f => fs.readFileSync(new URL(f, dir), 'utf8');
let passed = 0;
const ONLY = process.argv[2] ? new RegExp(process.argv[2]) : null;         // e.g. node tools/circuit-test.mjs 'steering|rails'
const test = async (name, fn) => { if (ONLY && !ONLY.test(name)) return; const at = performance.now(); await fn(); passed++; console.log(`  ✓ ${name} (${((performance.now() - at) / 1000).toFixed(1)}s)`); };
const plain = v => JSON.parse(JSON.stringify(v));

function load(files = ['tracks.js', 'sim.js'], globals = {}) {
  const ctx = vm.createContext({ ...globals });
  // Math as a block constant: looking up a sandbox global is slow, and the races use it all the time.
  for (const f of files) vm.runInContext(`{ const Math = globalThis.Math; ${read(f)}\n}`, ctx, { filename: f });
  return ctx;
}
const CTX = load(), C = CTX.CircuitCore, T = CTX.CircuitTracks;
const IDS = ['coast', 'neon', 'alps'];

// One full AI race to the flag. The 45 races of the AI test run in worker threads, this same file.
function aiRace({ track, tier, seed }) {
  const s = C.createRace({ track, tier, seed, rivals: 5 });
  s.player.ai = true;
  let resets = 0, reached = 0, scrapes = 0;
  for (let i = 0; i < 60 * 180 && s.karts.some(k => k.finish === null); i++) {
    C.step(s, {});
    for (const e of s.fx) {
      if (e.type === 'respawn') resets++;
      if (e.type === 'tier') reached = Math.max(reached, e.value);
      if (e.type === 'bump' && e.value !== undefined) scrapes++;
    }
  }
  return { track, tier, seed, resets, reached, scrapes, laps: s.karts.map(k => k.lapTimes.length), finish: s.karts.map(k => k.finish) };
}
if (!isMainThread) {
  parentPort.on('message', job => parentPort.postMessage(aiRace(job)));
} else await (async () => {

// A quiet two-kart stage: countdown over, rivals told to sit still unless a test moves them.
function stage(n = 2, opts = {}) {
  const s = C.createRace({ track: 'coast', rivals: n - 1, items: true, seed: 5, ...opts });
  s.count = 0;
  for (const k of s.rivals) k.ai = false;
  return s;
}
function put(s, k, progress, side = 0, v = 0) {
  const t = C.trackOf(s.trackId), at = t.spot(t.length + progress, side);
  Object.assign(k, { x: at.x, y: at.y, z: at.z, h: at.h, dir: at.h, i: at.i, progress, safeI: at.i, safeProgress: progress, v, side, air: false, vy: 0 });
  return k;
}
const run = (s, seconds, input = {}, seen = []) => {
  for (let i = 0; i < Math.round(seconds * 60); i++) { C.step(s, input); seen.push(...s.fx.map(e => ({ ...e }))); }
  return seen;
};
const clearBoxes = s => s.boxes.fill(1e9);

// ---------------------------------------------------------------- tracks
const metrics = [];
await test('registry: three unlocked tracks, two locked cards with metadata only', () => {
  assert.deepEqual(plain(T.LIST.map(d => d.id)), [...IDS, 'volcano', 'rainbow']);
  assert.deepEqual(plain(T.UNLOCKED), IDS);
  assert.deepEqual(plain(T.LIST.slice(3).map(d => d.name)), ['火山熔岩峡谷', '星光彩虹云道']);
  for (const d of T.LIST.slice(3)) {
    assert.ok(d.locked && d.tagline === '即将开放' && d.silhouette.length > 3 && d.palette.length === 3);
    for (const k of ['points', 'pads', 'ramps', 'itemRows', 'laps']) assert.ok(!(k in d), `${d.id}.${k}`);
    assert.equal(T.get(d.id), null);
    assert.equal(C.trackOf(d.id), null);
  }
  assert.deepEqual(plain(T.get('coast').points.map(p => p[2])), [0, 0, 8, 15, 12, 5, 7, 14, 8, 3, 0, 0]);
});

await test('every unlocked track: closed, grade ≤ 16 %, radius ≥ 20 m, crossings ≥ 7 m apart, furniture on the road', () => {
  for (const id of IDS) {
    const t = C.trackOf(id), n = t.nodes, N = n.length;
    assert.equal(N, 420);
    for (const k of ['x', 'y', 'z', 'h', 'rx', 'rz', 's', 'step', 'curve', 'bank', 'slope', 'half']) assert.ok(n.every(q => Number.isFinite(q[k])), `${id}.${k}`);
    let grade = 0, radius = Infinity, gap = Infinity, longest = 0;
    for (let i = 0; i < N; i++) {
      const a = n[i], b = n[(i + 1) % N];
      longest = Math.max(longest, a.step);
      grade = Math.max(grade, Math.abs(b.y - a.y) / Math.hypot(b.x - a.x, b.z - a.z));
      for (const k of [1, 2, 4]) {
        const p = n[(i + N - k) % N], q = n[(i + k) % N];
        const area = Math.abs((a.x - p.x) * (q.z - p.z) - (a.z - p.z) * (q.x - p.x));
        if (area > 1e-9) radius = Math.min(radius, Math.hypot(p.x - a.x, p.z - a.z) * Math.hypot(a.x - q.x, a.z - q.z) * Math.hypot(p.x - q.x, p.z - q.z) / (2 * area));
      }
      for (let j = i + 1; j < N; j++) {
        const along = Math.abs(n[j].s - a.s);
        if (Math.min(along, t.length - along) < 70) continue;
        if (Math.hypot(n[j].x - a.x, n[j].z - a.z) < 2 * C.WALL) gap = Math.min(gap, Math.abs(n[j].y - a.y));
      }
    }
    assert.ok(longest < 4 && Math.hypot(n[0].x - n[N - 1].x, n[0].z - n[N - 1].z) < 4, `${id} is not closed`);
    assert.ok(grade <= .16, `${id} grade ${grade}`);
    assert.ok(radius >= 20, `${id} radius ${radius}`);
    assert.ok(gap >= 7, `${id} crossing clearance ${gap}`);
    for (const i of [...t.pads, ...t.itemRows]) assert.ok(Number.isInteger(i) && i >= 8 && i < N - 8, `${id} node ${i}`);
    assert.ok(t.boxes.length === t.itemRows.length * 4 && t.boxes.every(b => Math.abs(b.side) + 1.2 < C.HALF));
    for (const r of t.ramps) {
      assert.ok(r.i > 8 && r.i + r.len < N - 8 && r.lip > r.s);
      for (const i of [...t.pads, ...t.itemRows]) assert.ok(i < r.i - 6 || i > r.i + r.len + 8, `${id}: ${i} sits on the ramp`);
    }
    assert.ok(t.zones.every(z => z.from >= 0 && z.to < N));
    assert.ok(t.minimap.length > 100 && t.minimap.every(p => p.u >= 0 && p.u <= 1 && p.v >= 0 && p.v <= 1 && p.t >= 0 && p.t <= 1));
    assert.ok(t.medals.gold < t.medals.silver && t.medals.silver < t.medals.bronze);
    metrics.push({ id, length: +t.length.toFixed(0), climb: +t.climb.toFixed(0), top: +t.maxY.toFixed(1), grade: +(grade * 100).toFixed(1),
      radius: +radius.toFixed(1), crossing: gap === Infinity ? '-' : +gap.toFixed(1) });
  }
  assert.ok(C.trackOf('neon').nodes[210].y - C.trackOf('neon').nodes[0].y > 10.5, 'viaduct 11 m over the start line');
  assert.ok(C.trackOf('alps').maxY >= 35.5);
});

// ---------------------------------------------------------------- physics
await test('legacy create(): coast, three stock rivals, no items', () => {
  const s = C.create();
  assert.equal(s.trackId, 'coast');
  assert.ok(s.laps === 3 && s.rivals.length === 3 && !s.items && s.boxes.length === 0 && s.player.kart === 'sunset');
  assert.equal(C.N, 420);
  assert.deepEqual(plain(C.PADS), [40, 190, 330]);
  assert.doesNotMatch(read('sim.js') + read('tracks.js'), /Math\.random|Date\.now|performance\.|setTimeout/);
});

await test('same seed and inputs give a bit-identical state after 60 s', () => {
  const play = seed => {
    const s = C.createRace({ track: 'neon', seed, tier: 'master' });
    for (let i = 0; i < 3600; i++) C.step(s, { up: true, left: i % 200 < 40, right: i % 310 > 270, drift: i % 200 < 30, item: i % 90 === 0 });
    return JSON.stringify(s);
  };
  const a = play(42);
  assert.equal(a, play(42));
  assert.notEqual(a, play(43));
});

await test('drift: hop, locked direction, counter-steer, three mini-turbo tiers', () => {
  const drive = seconds => {
    const s = stage(1, { items: false });
    put(s, s.player, 30, 0, 30);
    const p = s.player, input = { up: true, left: true, drift: true };
    C.step(s, input);
    assert.ok(p.drift && p.driftDir === 1 && p.hop > 0, 'left is the positive direction');
    for (let i = 1; i < Math.round(seconds * 60); i++) {                // hold the charge without reaching a wall
      put(s, p, 30, 0, 30);
      C.step(s, input);
    }
    const charge = p.charge;
    C.step(s, { up: true });
    return { p, charge };
  };
  for (const [seconds, tier, boost] of [[.48, 0, .35], [.8, 1, .7], [1.4, 2, 1.2], [2.1, 3, 1.9]]) {
    const { p, charge } = drive(seconds);
    assert.equal(C.tierOf(charge), tier, `charge ${charge}`);
    assert.ok(Math.abs(p.boost - boost) < .02 && p.charge === 0 && !p.drift, `tier ${tier}: ${p.boost}`);
  }
  assert.equal(drive(.25).p.boost, 0, 'a tap earns nothing');
  const yaw = steer => {                                                // counter-steer widens, never flips
    const s = stage(1, { items: false });
    put(s, s.player, 30, 0, 30);
    run(s, .4, { up: true, left: true, drift: true });
    run(s, .25, { up: true, drift: true, steer });
    const from = s.player.h;
    C.step(s, { up: true, drift: true, steer });
    assert.equal(s.player.driftDir, 1);
    return C.wrap(s.player.h - from);
  };
  assert.ok(yaw(1) > yaw(0) && yaw(0) > yaw(-1) && yaw(-1) > 0);
});

await test('ramp: launch, 0.7–1.3 s of air, trick inside ±180 ms gives the landing boost', () => {
  const jump = pressAt => {
    const s = stage(1, { items: false }), t = C.trackOf('coast'), ramp = t.ramps[0], p = s.player;
    put(s, p, ramp.s - 2, 0, 36);
    let air = 0, launched = null, pressed = false;
    const seen = [];
    for (let i = 0; i < 240; i++) {
      const toLip = (ramp.lip - (p.progress + t.length) % t.length) / 36;
      const press = pressAt !== null && !pressed && (pressAt >= 0 ? !p.air && launched === null && toLip < pressAt : launched !== null && (i - launched) / 60 >= -pressAt);
      if (press) pressed = true;
      C.step(s, { up: true, drift: press });
      if (p.air) { air++; launched ??= i; }
      seen.push(...s.fx.map(e => e.type));
      if (launched !== null && !p.air) break;
    }
    return { p, seen, air: air / 60 };
  };
  const none = jump(null);
  assert.ok(none.seen.includes('ramp') && none.seen.includes('land') && !none.seen.includes('trick'));
  assert.ok(none.air >= .65 && none.air <= 1.35, `air ${none.air}`);
  assert.ok(none.p.boost === 0 && none.p.spin <= 0, 'missing the trick costs nothing');
  for (const when of [.1, -.1]) {
    const r = jump(when);
    assert.ok(r.seen.includes('trick') && Math.abs(r.p.boost - .8) < .02, `press at ${when}: ${r.seen} ${r.p.boost}`);
  }
  assert.ok(!jump(-.4).seen.includes('trick'), 'too late');
});

await test('elevation: the road height is followed and gravity acts on the slope', () => {
  const t = C.trackOf('alps'), coasting = i => {
    const s = stage(1, { track: 'alps', items: false });
    put(s, s.player, t.nodes[i].s, 0, 20);
    run(s, .5, {});
    assert.ok(Math.abs(s.player.y - t.nodes[s.player.i].y) < 1.6);
    return s.player.v;
  };
  const up = t.nodes.reduce((a, n, i) => n.slope > t.nodes[a].slope ? i : a, 0), down = t.nodes.reduce((a, n, i) => n.slope < t.nodes[a].slope ? i : a, 0);
  assert.ok(coasting(down) - coasting(up) > .4);
});

await test('boost pads, slipstream, wall slide, kart bumps and off-world respawn', () => {
  let s = stage(1, { items: false });
  put(s, s.player, C.track[40].s, 0, 30);
  run(s, .05, { up: true });
  assert.ok(s.player.boost > .7 && s.player.boost <= .8);

  s = stage(2, { items: false });
  const seen = [];
  for (let i = 0; i < 70 && !seen.includes('slip'); i++) {
    put(s, s.rivals[0], 40, 0, 30); put(s, s.player, 31, 0, 30);
    C.step(s, { up: true });
    seen.push(...s.events);
  }
  assert.ok(seen.includes('slip') && Math.abs(s.player.boost - 1) < .02, 'drafting for .9 s');

  s = stage(1, { items: false });
  put(s, s.player, 25, C.WALL_CONTACT - .1, 30);
  s.player.h = s.player.dir = s.player.h + .5; s.player.charge = .5; s.player.drift = true; s.player.driftDir = 1;
  run(s, .05, { up: true, drift: true });
  assert.ok(s.player.side <= C.WALL_CONTACT && s.player.v > 30 * .93 && s.player.charge > .25 && s.player.charge < .35 && s.player.respawn === 0, 'slides, barely slows');
  run(s, .3, { up: true });
  assert.ok(s.player.side < C.WALL_CONTACT - .3, 'and is nudged back onto the road');

  s = stage(2, { items: false });
  put(s, s.player, 40, 0, 20); put(s, s.rivals[0], 40, 1.2, 20);
  const bumped = run(s, .1, { up: true });
  assert.ok(Math.abs(s.player.side - s.rivals[0].side) >= 2.3 && bumped.some(e => e.type === 'bump'));
  s = stage(2, { items: false });
  put(s, s.player, 40, 0, 20); put(s, s.rivals[0], 43, 0, 20);
  run(s, .2, {});
  assert.ok(Math.hypot(s.rivals[0].x - s.player.x, s.rivals[0].z - s.player.z) > 4.3, 'a nose does not sink into a tail');
  assert.ok(s.karts.every(k => k.spin <= 0 && Math.abs(k.kx) <= 3 && Math.abs(k.kz) <= 3), 'never a spin-out');

  s = stage(1, { items: false });
  put(s, s.player, 100, 0, 30);
  run(s, .2, { up: true });
  const safe = s.player.progress;
  s.player.x += C.trackOf('coast').nodes[s.player.i].rx * 40; s.player.z += C.trackOf('coast').nodes[s.player.i].rz * 40;
  run(s, 1 / 60);
  assert.ok(s.player.respawn > 1.1);
  run(s, 1.22);
  assert.ok(s.player.respawn === 0 && Math.abs(s.player.side) < .5 && Math.abs(s.player.progress - safe) < 6);
  assert.ok(Math.abs(s.player.v - 41 * .4) < 1.5, 'back at 40 % speed');
});

await test('four karts, 20 points each, 1.5 % a point', () => {
  assert.deepEqual(plain(C.KARTS.map(k => [k.name, k.speed, k.accel, k.handling, k.weight])),
    [['落日', 5, 5, 5, 5], ['珊瑚', 4, 7, 6, 3], ['夜枭', 7, 3, 4, 6], ['雪豹', 5, 5, 7, 3]]);
  const after = (kart, seconds) => { const s = stage(1, { items: false, kart }); put(s, s.player, -6, 0, 0); run(s, seconds, { up: true }); return s.player.v; };
  assert.ok(after('coral', 1) > after('sunset', 1) && after('sunset', 1) > after('owl', 1));
});

await test('right-handed steering proof: right goes to the camera’s right, left to its left, in every mode of driving', () => {
  const src = Object.fromEntries(['main.js', 'hud.js', 'index.html'].map(f => [f, read(f)]));
  for (const id of IDS) for (const i of [12, 120, 260, 400]) for (const mode of ['steer', 'drift', 'air']) {
    const moved = {};
    for (const way of ['left', 'right']) {
      const s = stage(1, { track: id, items: false }), p = s.player;
      put(s, p, C.trackOf(id).nodes[i].s, 0, mode === 'drift' ? 26 : 20);
      const h = p.h, x = p.x, z = p.z, right = [-Math.cos(h), 0, Math.sin(h)];                // F x Up
      const F = [Math.sin(h), 0, Math.cos(h)], up = [0, 1, 0];
      assert.ok(Math.hypot(...[F[1] * up[2] - F[2] * up[1], F[2] * up[0] - F[0] * up[2], F[0] * up[1] - F[1] * up[0]].map((v, k) => v - right[k])) < 1e-12);
      const plain = stage(1, { track: id, items: false });                                     // the same drive, hands off
      put(plain, plain.player, C.trackOf(id).nodes[i].s, 0, p.v);
      if (mode === 'air') for (const q of [p, plain.player]) { q.air = true; q.y += 5; q.vy = 6; }
      for (let n = 0; n < 24; n++) { C.step(s, { up: true, [way]: true, drift: mode === 'drift' }); C.step(plain, { up: true }); }
      moved[way] = (p.x - plain.player.x) * right[0] + (p.z - plain.player.z) * right[2];
      const turn = C.wrap(p.h - h);
      assert.ok(way === 'left' ? turn > 0 && p.steer > 0 : turn < 0 && p.steer < 0, `${id} ${mode} ${way}: heading ${turn}`);
      if (mode === 'drift') assert.equal(p.driftDir, way === 'left' ? 1 : -1);
    }
    assert.ok(moved.right > .01 && moved.left < -.01, `${id}@${i} ${mode}: ${JSON.stringify(moved)}`);
  }
  // The buttons, the wheel nudge, the map and the stereo image use the same left and right.
  assert.match(src['index.html'], /data-key="ArrowLeft">◀<\/button><button data-key="ArrowRight">▶/);
  assert.match(src['main.js'], /cmd\.left = down\('KeyA', 'ArrowLeft'\); cmd\.right = down\('KeyD', 'ArrowRight'\)/);
  assert.match(src['main.js'], /user = \(cmd\.left \? 1 : 0\) - \(cmd\.right \? 1 : 0\)/);
  const t = C.trackOf('coast'), n = t.nodes[5], me = t.project(n.x, n.z), left = t.project(n.x + n.rx * 5, n.z + n.rz * 5), on = t.project(t.nodes[9].x, t.nodes[9].z);
  assert.ok((on.u - me.u) * (left.v - me.v) - (on.v - me.v) * (left.u - me.u) < 0, 'the map is not mirrored');
});

const rails = [];
await test('guardrails: hard into either side round every whole lap, no kart ever reaches the rail, never slow or stuck', () => {
  for (const id of IDS) for (const way of ['left', 'right']) for (const mode of ['hold', 'drift', 'trick', 'spin']) {
    const s = stage(1, { track: id, items: false }), p = s.player, t = C.trackOf(id), out = way === 'left' ? 1 : -1;
    put(s, p, 5, out * 6, 24);
    const visited = new Set();
    let clearance = Infinity, slowest = Infinity, bumps = 0, contact = 0, longest = 0, blocked = 0;
    for (let n = 0; n < 60 * 90 && visited.size < C.N; n++) {
      // Always turned at the rail; drifting, jumping and spinning included.
      const jump = mode === 'trick' && t.ramps.some(r => Math.abs(r.lip - (p.progress % t.length)) < 3);
      if (mode === 'spin' && n % 240 === 200) C.hit(s, p, 1.1);
      const straight = jump || (mode === 'trick' && Math.abs(p.side) > 6.5 && t.ramps.some(r => { const d = r.s - (p.progress % t.length); return d > -8 && d < 45; }));
      const x = p.x, z = p.z;
      C.step(s, { up: true, [straight ? (way === 'left' ? 'right' : 'left') : way]: true, drift: mode === 'drift' ? n % 90 < 70 : jump });
      visited.add(p.i);
      const m = t.nodes[p.i], yaw = p.h + (p.spin > 0 ? C.spinAngle(p) : p.lean) - m.h;
      clearance = Math.min(clearance, C.WALL - Math.abs((p.x - m.x) * m.rx + (p.z - m.z) * m.rz) - C.reach(yaw, p.air && p.trick));
      if (p.wall) contact++;
      bumps += s.events.filter(e => e === 'bump').length;
      if (n > 30 && p.spin <= 0 && (mode !== 'spin' || n % 240 > 120 && n % 240 < 200)) slowest = Math.min(slowest, p.v);
      blocked = Math.hypot(p.x - x, p.z - z) < 8 / 60 && p.spin <= 0 && mode !== 'spin' && n > 30 ? blocked + 1 : 0;
      longest = Math.max(longest, blocked);
      assert.equal(p.respawn, 0, `${id} ${way} ${mode}: thrown off the road`);
    }
    const name = `${id} ${way} ${mode}`;
    assert.equal(visited.size, C.N, `${name}: ${visited.size} nodes`);
    assert.ok(clearance > .02, `${name}: ${clearance.toFixed(3)} m from the rail`);
    assert.ok(slowest > 8 && longest === 0, `${name}: ${slowest.toFixed(1)} m/s`);
    assert.ok(contact > 30 && bumps > 0, `${name}: rubbed the rail for ${contact} frames`);
    rails.push({ id, way, mode, clearance: +clearance.toFixed(3), slowest: +slowest.toFixed(1), bumps });
  }
});

// ---------------------------------------------------------------- items
await test('turbo and triple boost; one slot; roulette 1.1 s; box back after 4 s', () => {
  const s = stage(1), p = s.player, t = C.trackOf('coast');
  put(s, p, t.nodes[t.boxes[1].i].s, t.boxes[1].side, 0);
  run(s, 1 / 60);
  assert.ok(p.roll > 1.05 && !p.item && s.boxes[1] > 3.9);
  run(s, 1.15);
  assert.ok(C.ITEMS[p.item] && p.roll <= 0);
  run(s, 3);
  assert.ok(s.boxes[1] <= 0 || p.item);
  clearBoxes(s);
  C.giveItem(p, 'turbo'); run(s, 1 / 60, { item: true });
  assert.ok(p.boost > 1.35 && p.item === null);
  p.boost = 0; run(s, 1 / 60);
  C.giveItem(p, 'triple');
  for (let n = 2; n >= 0; n--) {
    p.boost = 0; run(s, 1 / 60, { item: true }); run(s, 1 / 60);
    assert.ok(p.boost > .65 && p.boost <= .7 && p.itemCount === n);
  }
  assert.equal(p.item, null);
});

await test('rocket: follows the road, warns, spins; shield and a dropped banana both counter it', () => {
  const fire = prepare => {
    const s = stage(2), [me, foe] = s.karts;
    clearBoxes(s);
    put(s, me, 30); put(s, foe, 150);
    prepare?.(s, foe);
    C.giveItem(me, 'rocket');
    const seen = run(s, 1 / 60, { item: true });
    let warned = 0, onRoad = true;
    for (let i = 0; i < 360 && s.rockets.length; i++) {
      C.step(s, {});
      seen.push(...s.fx.map(e => ({ ...e })));
      warned = Math.max(warned, foe.incoming);
      const r = s.rockets[0];
      if (r) onRoad &&= C.trackOf('coast').nodes.some(n => Math.hypot(n.x - r.x, n.z - r.z) < C.WALL);
    }
    assert.ok(onRoad && s.rockets.length === 0);
    return { s, foe, warned, types: seen.filter(e => e.kart === foe.id).map(e => e.type) };
  };
  const bare = fire();
  assert.ok(bare.types.includes('lock') && bare.types.includes('hit') && bare.warned > 0);
  assert.ok(bare.foe.immune > 0);
  const shielded = fire((s, foe) => { foe.shield = 6; });
  assert.ok(shielded.types.includes('block') && !shielded.types.includes('hit') && shielded.foe.shield === 0);
  const banana = fire((s, foe) => {
    const at = C.trackOf('coast').spot(146.5, 0);
    s.bananas.push({ id: 99, owner: foe.id, p: 146.5, side: 0, x: at.x, y: at.y, z: at.z, fly: 0, age: 5 });
  });
  assert.ok(!banana.types.includes('hit') && banana.s.bananas.length === 0);
});

await test('EMP slows only the karts ahead within 120 m; a shield absorbs it', () => {
  const s = stage(5), [me, near, far, behind, guarded] = s.karts;
  clearBoxes(s);
  put(s, me, 100); put(s, near, 150); put(s, far, 260); put(s, behind, 60); put(s, guarded, 190);
  guarded.shield = 6;
  C.giveItem(me, 'emp');
  run(s, 1 / 60, { item: true });
  assert.ok(near.emp > 2.1 && !far.emp && !behind.emp && !me.emp);
  assert.ok(!guarded.emp && guarded.shield === 0);
  const top = k => { put(s, k, k.progress, 0, 41); k.ai = true; run(s, 1); return k.v; };
  assert.ok(top(near) < 33);
});

await test('banana: drop behind or throw ahead, spins 0.9 s, at most 12 on the road', () => {
  const s = stage(2), [me, foe] = s.karts;
  clearBoxes(s);
  put(s, me, 130); put(s, foe, 400);
  C.giveItem(me, 'banana');
  run(s, 1 / 60, { item: true, down: true });
  assert.ok(s.bananas[0].p < me.progress);
  run(s, 1 / 60);
  C.giveItem(me, 'banana');
  run(s, 1 / 60, { item: true });
  run(s, .9);
  assert.ok(s.bananas[1].p > me.progress + 20);
  put(s, foe, s.bananas[0].p, s.bananas[0].side, 10);
  run(s, 1 / 60);
  assert.ok(Math.abs(foe.spin - .9) < .03 && s.bananas.length === 1);
  put(s, foe, 400);                       // out of the way of the pile
  for (let i = 0; i < 20; i++) { put(s, me, 200 + i * 4); C.giveItem(me, 'banana'); run(s, 1 / 60, { item: true, down: true }); run(s, 1 / 60); }
  assert.equal(s.bananas.length, 12);
});

await test('2 s immunity after a hit', () => {
  const s = stage(1), p = s.player;
  put(s, p, 40);
  assert.equal(C.hit(s, p, 1.1), 'hit');
  run(s, 1.9);
  assert.equal(C.hit(s, p, .9), 'immune');
  run(s, .2);
  assert.equal(C.hit(s, p, .9), 'hit');
});

await test('odds follow the gap to the leader; first place never draws EMP or triple boost', () => {
  const draw = gap => {
    const s = stage(2), [me, foe] = s.karts, got = {};
    put(s, me, 200); put(s, foe, 200 + gap);
    for (let i = 0; i < 3000; i++) { const id = C.rollItem(s, me); got[id] = (got[id] || 0) + 1; }
    return got;
  };
  const lead = draw(-50);
  assert.ok(!lead.emp && !lead.triple && !lead.rocket);
  const near = draw(10), far = draw(150);
  assert.ok(!near.emp && far.triple > 5 * near.triple && far.emp > 300);
});

// ---------------------------------------------------------------- AI and modes
const aiTimes = {};
await test('all three AI tiers finish three laps on all three tracks, the higher tier faster', async () => {
  const reached = {}, jobs = [], races = [];
  for (const track of IDS) for (const tier of ['rookie', 'veteran', 'master']) for (const seed of [1, 2, 3, 4, 5]) jobs.push({ track, tier, seed });
  const threads = Math.max(1, Math.min(6, os.availableParallelism() - 2));
  await Promise.all(Array.from({ length: threads }, () => new Promise((done, fail) => {
    const worker = new Worker(new URL(import.meta.url));
    const next = () => { const job = jobs.shift(); if (job) worker.postMessage(job); else worker.terminate().then(done); };
    worker.on('message', race => { races.push(race); next(); });
    worker.on('error', fail);
    next();
  })));
  assert.equal(races.length, 45);
  for (const r of races) {
    const name = `${r.track} ${r.tier} seed ${r.seed}`;
    assert.ok(r.finish.every(t => t !== null) && r.laps.every(n => n === 3), `${name}: ${r.laps}`);
    assert.ok(r.resets <= 12, `${name}: ${r.resets} respawns`);
    reached[r.tier] = Math.max(reached[r.tier] || 0, r.reached);
  }
  for (const id of IDS) for (const tier of ['rookie', 'veteran', 'master']) {
    const group = races.filter(r => r.track === id && r.tier === tier);
    (aiTimes[id] ||= {})[tier] = +(group.reduce((n, r) => n + r.finish.reduce((a, b) => a + b) / 6, 0) / 5).toFixed(1);
  }
  assert.equal(reached.master, 3, 'the master holds a purple drift');
  assert.ok(reached.veteran >= 2);
  for (const id of IDS) assert.ok(aiTimes[id].master < aiTimes[id].veteran && aiTimes[id].veteran < aiTimes[id].rookie, `${id} ${JSON.stringify(aiTimes[id])}`);
});

await test('rubber band stays inside its tier and is never a hidden top speed', () => {
  assert.deepEqual(plain(Object.values(C.TIERS).map(t => [t.name, t.corner, t.drift, t.delay, t.mistakes, t.band])),
    [['新手', .88, 1, 2.5, 2, .07], ['老手', .95, 2, 1.2, .7, .04], ['大师', 1, 3, .5, .2, .02]]);
  const s = C.createRace({ tier: 'master', items: false });
  let fastest = 0;
  const clean = [0, 0, 0, 0, 0, 0];                    // frames since each rival's last boost
  for (let i = 0; i < 3600; i++) {
    C.step(s, {});
    for (const k of s.rivals) {
      clean[k.id] = k.boost > 0 || k.air ? 0 : clean[k.id] + 1;
      if (clean[k.id] > 240) fastest = Math.max(fastest, k.v);
    }
  }
  // Cruise: 41 m/s, plus at most one stat point pair (3 %), the band (2 %) and a downhill.
  assert.ok(fastest > 35 && fastest < 41 * 1.03 * 1.02 + 2, `${fastest}`);
});

await test('modes: single race, time trial, and a three-track Grand Prix at 10-7-5-3-2-1', () => {
  const tt = C.createRace({ mode: 'tt', items: true });
  assert.ok(tt.karts.length === 1 && !tt.items);
  const cup = C.cup.create({ seed: 3, tier: 'veteran' }), seen = [];
  while (!C.cup.done(cup)) {
    const s = C.cup.race(cup);
    seen.push(s.trackId);
    s.player.ai = true;
    for (let i = 0; i < 60 * 180 && s.karts.some(k => k.finish === null); i++) C.step(s, {});
    C.cup.record(cup, s);
  }
  assert.deepEqual(seen, IDS);
  assert.equal(C.cup.standings(cup).reduce((n, r) => n + r.points, 0), 3 * (10 + 7 + 5 + 3 + 2 + 1));
  assert.equal(C.cup.score(cup), Math.round(cup.scores.reduce((a, b) => a + b) / 3));
});

// ---------------------------------------------------------------- sound
const CLIPS = ['engine-loop', 'drift-screech', 'turbo-boost', 'countdown-tick', 'countdown-go', 'item-pickup', 'item-tick', 'item-ready',
  'rocket-launch', 'rocket-hit', 'kart-bump', 'shield-on', 'emp-zap', 'ramp-jump', 'lap-chime', 'victory-fanfare'];

await test('audio.js: recordings only, all sixteen present and referenced', () => {
  const src = read('audio.js');
  assert.doesNotMatch(src, /createOscillator|createBuffer\(|createPeriodicWave|createConstantSource|createScriptProcessor|AudioWorklet|getChannelData|Math\.random/);
  for (const f of ['main.js', 'scene.js', 'hud.js', 'lobby.js']) assert.doesNotMatch(read(f), /createOscillator|AudioContext|createBuffer\(/, f);
  assert.equal(src.split("globalThis.fetch('./sfx/' + fileOf(name))").length, 2);
  const A = load(['audio.js']).CircuitAudio;
  assert.deepEqual(plain(Object.keys(A.FILES)), CLIPS);
  assert.deepEqual(fs.readdirSync(new URL('sfx/', dir)).filter(f => f.endsWith('.m4a')).sort(), CLIPS.map(n => n + '.m4a').sort());
  for (const name of CLIPS) {
    assert.ok(fs.statSync(new URL('sfx/' + A.fileOf(name), dir)).size > 4000, name);
    assert.ok((src + read('main.js')).split(`'${name}'`).length > 2, `${name} is listed but never played`);
  }
});

await test('audio loops stop on pause, mute and exit, and main.js pauses on blur', async () => {
  const live = new Set(), started = [];
  const param = () => ({ value: 0, setTargetAtTime() {} });
  const node = extra => ({ connect() {}, disconnect() {}, ...extra });
  class Context {
    state = 'running'; currentTime = 0; destination = node({});
    createGain() { return node({ gain: param() }); }
    createBiquadFilter() { return node({ frequency: param(), Q: param() }); }
    createStereoPanner() { return node({ pan: param() }); }
    createBufferSource() {
      const s = node({ playbackRate: param(), loop: false, start() { live.add(s); started.push(s); }, stop() { live.delete(s); } });
      return s;
    }
    decodeAudioData(data, ok) { ok({ name: data.name }); }
    close() {}
  }
  const ctx = load(['tracks.js', 'sim.js', 'audio.js'], {
    AudioContext: Context, setTimeout, location: { protocol: 'https:' },
    fetch: async url => ({ ok: true, arrayBuffer: async () => ({ name: url }) }),
  });
  const audio = ctx.CircuitAudio.create(ctx);
  assert.equal(audio.play('kart-bump'), false, 'silent before the first gesture');
  audio.unlock();
  for (let i = 0; i < 20 && audio.loaded() < 16; i++) await new Promise(r => setImmediate(r));
  assert.equal(audio.loaded(), 16);
  const s = ctx.CircuitCore.createRace({ rivals: 5 });
  s.count = 0; s.player.v = 30;
  const loops = () => [...live].filter(v => v.loop).length;
  for (const stop of [() => audio.setPaused(true), () => audio.setMuted(true), () => audio.stopLoops()]) {
    audio.update(s, { up: true });
    assert.equal(loops(), 5, 'engine, screech and the three nearest rivals');
    stop();
    assert.equal(loops(), 0);
    audio.setPaused(false); audio.setMuted(false);
  }
  audio.update(s, { up: true });
  audio.events({ events: ['finish', 'boost', 'ready'], player: s.player });
  audio.exit();
  assert.equal(live.size, 0);
  // The mix: every level the engine, tyres and effects are steered to.
  const M = ctx.CircuitAudio.MIX, L = ctx.CircuitAudio.LEVEL;
  assert.deepEqual(plain([M.idle, M.full, M.rival, M.skid, M.warm, M.bright, M.skidCut, M.low, M.high]), [.14, .26, .06, .18, 900, 3200, 2600, .72, 1.42]);
  assert.deepEqual(plain(['countdown-tick', 'countdown-go', 'item-pickup', 'item-ready', 'turbo-boost', 'lap-chime', 'victory-fanfare'].map(k => L[k])), [.6, .6, .55, .55, .55, .62, .65]);
  assert.match(read('audio.js'), /threshold\.value = -4; limiter\.ratio\.value = 6/);
  const voices = [], P = (kind, owner) => ({ value: 0, setTargetAtTime(v) { this.value = v; owner[kind] = Math.max(owner[kind] ?? -Infinity, v); owner['last ' + kind] = v; } });
  class Meter extends Context {
    createBufferSource() { const v = { gain: undefined }; voices.push(v); this.v = v; return node({ playbackRate: P('rate', v), start() {}, stop() {} }); }
    createBiquadFilter() { return node({ frequency: P('cut', this.v), Q: param() }); }
    createGain() { return node({ gain: this.v ? P('gain', this.v) : param() }); }
    createStereoPanner() { return node({ pan: P('pan', this.v) }); }
  }
  ctx.AudioContext = Meter;
  const meter = ctx.CircuitAudio.create(ctx);
  meter.unlock();
  for (let i = 0; i < 20 && meter.loaded() < 16; i++) await new Promise(r => setImmediate(r));
  const race = ctx.CircuitCore.createRace({ rivals: 1 }), me = race.player, foe = race.rivals[0];
  race.count = 0;
  Object.assign(foe, { x: me.x - Math.cos(me.h) * 6, z: me.z + Math.sin(me.h) * 6, v: 30 });       // six metres to the driver's right
  for (let v = 0; v <= 58; v += .5) { Object.assign(me, { v, drift: v > 30, driftDir: 1, dir: me.h - .6 }); meter.update(race, { up: true }, 1 / 60); }
  const [purr, skid, rival] = voices;
  assert.ok(purr.gain <= .2601 && purr.gain > .24 && purr.cut <= 3200 && purr.rate <= 1.4201, JSON.stringify(purr));
  assert.ok(skid.gain <= .1801 && skid.cut <= 2600 && rival.gain <= .0601 && rival.cut <= 2400, JSON.stringify([skid, rival]));
  assert.ok(rival['last pan'] > .8, 'a rival on the right is heard on the right');
  assert.match(read('main.js'), /addEventListener\('blur'[^\n]*pause\(\)[^\n]*Sound\.setPaused\(true\)/);
  assert.match(read('main.js'), /function leave\(\) \{ Sound\.exit\(\)/);
});

// ---------------------------------------------------------------- models and scene
const THREE_SRC = fs.readFileSync(new URL('../arcade/vendor/three.min.js', import.meta.url), 'utf8');
// The drawing tests run in this realm, not a sandbox: they touch millions of numbers.
const gfx = globalThis;
vm.runInThisContext(THREE_SRC);
for (const f of ['tracks.js', 'sim.js', 'karts.js', 'scene.js']) vm.runInThisContext(read(f), { filename: f });
const sizes = {};

await test('karts: four distinct models, eight meshes, ≤ 9k triangles, paint and wheels work', () => {
  const { THREE, CircuitKarts: K } = gfx, shapes = new Set();
  for (const k of C.KARTS) {
    const m = K.create(THREE, { kart: k.id, color: k.color });
    let meshes = 0, triangles = 0;
    const materials = new Set();
    m.group.traverse(o => { if (o.isMesh) { meshes++; materials.add(o.material); triangles += o.geometry.attributes.position.count / 3; } });
    assert.ok(meshes === 8 && materials.size === 2 && triangles <= 9000, `${k.id}: ${meshes} ${materials.size} ${triangles}`);
    assert.equal(triangles, m.triangles);
    sizes[k.id] = triangles;
    shapes.add(triangles + ':' + new THREE.Box3().setFromObject(m.group).getSize(new THREE.Vector3()).toArray().map(v => v.toFixed(2)));
    const body = m.chassis.children[0].geometry, at = body.userData.tagged.paint[0][0];
    m.setColor('#00ff00');
    assert.equal(body.attributes.color.getY(at), 1);
    const racer = { v: 30, steer: 1, drift: false, driftDir: 0, air: false, trick: false, spin: 0 };
    m.update(racer, 1 / 60, false);
    assert.ok(m.wheels[0].rotation.x > 0 && m.pivots[0].rotation.y > 0 && m.pivots[2].rotation.y === 0 && m.head.rotation.y > 0);
    m.update({ ...racer, air: true }, 1 / 60, false);
    for (let i = 0; i < 6; i++) m.update(racer, 1 / 60, false);
    assert.ok(Math.abs(m.chassis.position.y) > .005, 'suspension squashes on landing');
    m.dispose();
  }
  assert.equal(shapes.size, 4);
});

/* Cut every triangle of the built world against the space a kart drives through, node by node.
   A zone is [inner, outer, low, high]: metres from the centre line and above the road. Returns what sticks in. */
function intruders(view, id, zones) {
  const { THREE } = gfx, t = C.trackOf(id), cells = new Map(), key = (x, z) => Math.floor(x / 8) * 4096 + Math.floor(z / 8), bad = zones.map(() => []);
  const high = Math.max(...zones.map(z => z[3])), wide = Math.max(...zones.map(z => z[1]));
  t.nodes.forEach((n, i) => { for (let x = -16; x <= 16; x += 8) for (let z = -16; z <= 16; z += 8) { const k = key(n.x + x, n.z + z); if (!cells.has(k)) cells.set(k, new Set()); cells.get(k).add(i); } });
  const cut = (poly, axis, limit, keep) => {              // Sutherland–Hodgman, one plane
    const out = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length], da = (a[axis] - limit) * keep, db = (b[axis] - limit) * keep;
      if (da >= 0) out.push(a);
      if (da >= 0 !== db >= 0) { const f = da / (da - db); out.push(a.map((v, k) => v + (b[k] - v) * f)); }
    }
    return out;
  };
  const p = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()], m = new THREE.Matrix4(), at = new THREE.Matrix4();
  let tested = 0;
  view.world.updateMatrixWorld(true);
  view.world.traverse(o => {
    if (!o.isMesh || o.userData.passable) return;
    const P = o.geometry.attributes.position, ix = o.geometry.index, col = o.geometry.attributes.color;
    for (let copy = 0; copy < (o.isInstancedMesh ? o.count : 1); copy++) {
      m.copy(o.matrixWorld);
      if (o.isInstancedMesh) { o.getMatrixAt(copy, at); m.multiply(at); }
      for (let f = 0; f < (ix ? ix.count : P.count); f += 3) {
        const first = ix ? ix.getX(f) : f;
        for (let k = 0; k < 3; k++) p[k].fromBufferAttribute(P, ix ? ix.getX(f + k) : f + k).applyMatrix4(m);
        const x0 = Math.min(p[0].x, p[1].x, p[2].x), x1 = Math.max(p[0].x, p[1].x, p[2].x), z0 = Math.min(p[0].z, p[1].z, p[2].z), z1 = Math.max(p[0].z, p[1].z, p[2].z);
        if (x1 < t.bounds.minX - 16 || x0 > t.bounds.maxX + 16 || z1 < t.bounds.minZ - 16 || z0 > t.bounds.maxZ + 16) continue;
        const near = new Set();
        if (x1 - x0 > 200 || z1 - z0 > 200) for (let i = 0; i < C.N; i++) near.add(i);
        else for (let x = Math.floor(x0 / 8); x <= Math.floor(x1 / 8); x++) for (let z = Math.floor(z0 / 8); z <= Math.floor(z1 / 8); z++) for (const i of cells.get(x * 4096 + z) || []) near.add(i);
        for (const i of near) {
          const n = t.nodes[i], ramp = t.ramps.some(r => i >= r.i - 1 && i <= r.i + r.len + 1) ? C.RAMP_HEIGHT + .2 : 0;
          if (Math.max(p[0].y, p[1].y, p[2].y) < n.y - 2 || Math.min(p[0].y, p[1].y, p[2].y) > n.y + high + 3) continue;
          let sMin = Infinity, sMax = -Infinity, aMin = Infinity, aMax = -Infinity;
          for (const v of p) {
            const side = (v.x - n.x) * n.rx + (v.z - n.z) * n.rz, along = (v.x - n.x) * Math.sin(n.h) + (v.z - n.z) * Math.cos(n.h);
            sMin = Math.min(sMin, side); sMax = Math.max(sMax, side); aMin = Math.min(aMin, along); aMax = Math.max(aMax, along);
          }
          if (aMax < 0 || aMin > n.step || sMin > wide || sMax < -wide) continue;
          tested++;
          const next = t.nodes[(i + 1) % C.N], strip = cut(cut(p.map(v => [(v.x - n.x) * n.rx + (v.z - n.z) * n.rz, (v.x - n.x) * Math.sin(n.h) + (v.z - n.z) * Math.cos(n.h), v.y - n.y]), 1, 0, 1), 1, n.step, -1);
          zones.forEach(([inner, outer, low, top], zone) => {
            for (const way of [1, -1]) {
              let poly = strip.length > 2 ? cut(cut(strip, 0, way * inner, way), 0, way * outer, -way) : strip;
              if (poly.length < 3) continue;
              // Height above the banked, sloping road under each corner of what is left.
              poly = poly.map(([side, along, y]) => [side, along, y - n.slope * along + (n.bank + (next.bank - n.bank) * along / n.step) * Math.max(-C.HALF, Math.min(C.HALF, side))]);
              poly = cut(cut(poly, 2, low + ramp, 1), 2, top, -1);
              if (poly.length > 2) bad[zone].push({ i, side: +(poly[0][0]).toFixed(1), up: +poly[0][2].toFixed(2), paint: col ? '#' + new THREE.Color(col.getX(first), col.getY(first), col.getZ(first)).getHexString() : o.material.type });
            }
          });
        }
      }
    }
  });
  return { bad, tested };
}

const corridors = [];
await test('nothing in the built world reaches the road: rails to 5.5 m overhead, props outside 11.8 m, on all three tracks', () => {
  const view = gfx.CircuitScene.create(gfx.THREE);
  for (const id of IDS) {
    view.load(id).pump(Infinity);
    const { bad: [road, shelf], tested } = intruders(view, id, [[0, C.WALL - .04, .3, 5.5], [C.WALL + .02, 11.75, 1.25, 5.5]]);
    const list = found => [...new Set(found.map(b => `${b.i}:${b.side}/${b.up} ${b.paint}`))].slice(0, 12).join(', ');
    assert.ok(tested > 20000, 'the audit looked at the road');
    assert.equal(road.length, 0, `${id}: ${road.length} pieces over the road — ${list(road)}`);
    assert.equal(shelf.length, 0, `${id}: ${shelf.length} props too close — ${list(shelf)}`);
    corridors.push({ id, triangles: tested });
  }
  view.dispose();
});

await test('the karts as drawn stay inside the outline the rails use, at every yaw, steering and roll', () => {
  const { THREE, CircuitKarts: K } = gfx, v = new THREE.Vector3();
  for (const { id } of C.KARTS) {
    const m = K.create(THREE, { kart: id });
    const widest = () => { let x = 0; m.group.updateMatrixWorld(true); m.group.traverse(o => { if (o.isMesh) for (let i = 0, P = o.geometry.attributes.position; i < P.count; i++) x = Math.max(x, Math.abs(v.fromBufferAttribute(P, i).applyMatrix4(o.matrixWorld).x)); }); return x; };
    const racer = { v: 30, steer: 0, drift: false, driftDir: 0, lean: 0, air: false, trick: false, spin: 0, finish: null };
    for (const steer of [-1, 0, 1]) for (let a = 0; a < 360; a += 15) {
      m.update({ ...racer, steer }, 1, false);
      m.group.rotation.y = a * Math.PI / 180;
      assert.ok(widest() <= C.reach(a * Math.PI / 180) + .001, `${id} at ${a}° sticks out ${widest()}`);
    }
    for (let i = 0; i < 40; i++) {                        // the whole barrel roll, nose along the road
      m.update({ ...racer, air: true, trick: true }, 1 / 60, false);
      m.group.rotation.y = 0;
      assert.ok(widest() <= C.reach(0, true) + .001, `${id} mid-roll sticks out ${widest()}`);
    }
    m.dispose();
  }
});

const budgets = [], slices = {};
await test('scene: every track builds in slices; ≤ 120 draw calls and ≤ 250k triangles with six karts', () => {
  const view = gfx.CircuitScene.create(gfx.THREE), G = gfx.CircuitCore;
  for (const id of IDS) {
    const loader = view.load(id);
    let slices = 0;
    while (!loader.pump(0).done) slices++;
    assert.ok(slices > 8, `${id}: ${slices} slices`);
    const s = G.createRace({ track: id, rivals: 5 });
    s.player.ai = true;
    view.setField(s);
    let worst = { drawCalls: 0, triangles: 0 };
    for (let i = 0; i < 900; i++) {
      view.snapshot(s); G.step(s, {}); view.events(s);
      view.sync(s, .5, 1 / 60, { ghost: i > 800 ? [0, 0, 0, 0] : null, lookBack: i % 100 > 90 });
      if (i % 90 === 0 || i === 899) {
        const now = view.stats();
        worst = { drawCalls: Math.max(worst.drawCalls, now.drawCalls), triangles: Math.max(worst.triangles, now.triangles) };
      }
    }
    assert.ok(worst.drawCalls <= 120 && worst.triangles <= 250000, `${id} ${JSON.stringify(worst)}`);
    assert.ok(view.camera.fov >= 62 && view.camera.fov <= 83 && Number.isFinite(view.camera.position.x));
    view.sync(s, 1, 1, { calm: true });
    view.sync(s, 1, 1, { calm: true });
    assert.ok(Math.abs(view.camera.fov - 62) < .1, 'reduced motion: no speed or boost FOV');
    budgets.push({ id, ...worst });
  }
  view.dispose();
});

await test('no hitch: every build slice fits in 6 ms of CPU, and the race starts on karts and meshes already drawn once', () => {
  const least = {}, cpu = () => process.threadCpuUsage().user / 1000;
  // Best of four runs per slice: garbage collection and the first, uncompiled run are not the slice's own cost.
  for (let round = 0; round < 4; round++) for (const id of IDS) {
    const view = gfx.CircuitScene.create(gfx.THREE), loader = view.load(id), costs = [];
    while (!loader.state.done) { const t = cpu(); loader.pump(0); costs.push(cpu() - t); }
    least[id] = least[id] ? least[id].map((v, i) => Math.min(v, costs[i])) : costs;
    view.dispose();
  }
  for (const id of IDS) { slices[id] = { slices: least[id].length, worstMs: +Math.max(...least[id]).toFixed(1), totalMs: Math.round(least[id].reduce((a, b) => a + b)) }; assert.ok(slices[id].worstMs <= 6, `${id}: ${JSON.stringify(slices[id])}`); }

  const view = gfx.CircuitScene.create(gfx.THREE), drawn = new Set(), built = gfx.CircuitKarts.create;
  const renderer = { setViewport() {}, render: scene => scene.traverseVisible(o => { if (o.isMesh || o.isPoints) drawn.add(o); }) };
  view.load('neon', renderer, ['owl', ...C.RIVALS.map(r => r.kart)]).pump(Infinity);
  const s = gfx.CircuitCore.createRace({ track: 'neon', kart: 'owl', color: '#38c6d9' });
  view.setField(s); s.count = 0; s.player.boost = 1; s.player.boostTier = 3;
  view.snapshot(s); view.sync(s, 1, 1 / 60, {});
  const cold = [];
  view.scene.traverseVisible(o => { if ((o.isMesh || o.isPoints) && !drawn.has(o)) cold.push(o); });
  assert.equal(cold.length, 0, 'nothing is drawn for the first time when the race starts');
  assert.equal(view.models.length, 6);
  // Flags and crowds flutter through this hook; without the marker they would silently stand still.
  for (const lib of ['lambert', 'basic']) assert.ok(gfx.THREE.ShaderLib[lib].vertexShader.includes('#include <begin_vertex>'), lib);
  assert.equal(view.models[0].paint(), '#38c6d9');
  view.dispose();
});

await test('the per-frame paths create no THREE objects, arrays or closures', () => {
  const body = (file, from, to) => { const src = read(file), a = src.indexOf(from), b = src.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return src.slice(a, b); };
  const hot = body('scene.js', 'function sync(state', 'function stats()') + body('scene.js', 'function chase(', 'let clock = 0')
    + body('karts.js', 'function brake(on)', 'const triangles =');
  assert.doesNotMatch(hot.replace(/new THREE\.Color|kart: state[^}]*ghost: true \}|if \(g && !ghost\)[^\n]*/g, ''),
    /\bnew \w|=>|\.clone\(\)|\.map\(|\.filter\(|\.forEach\(|for \((?:const|let) [^;)]* of |=\s*\[|\{\s*\.\.\./);
});

// ---------------------------------------------------------------- the page
const PAGE = read('index.html');
const SCRIPTS = [...PAGE.matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1]);

await test('page: ten classic scripts in order, self-contained, no blur, titled HAPPY RACE', () => {
  assert.deepEqual(SCRIPTS, ['../../vendor/three.min.js', 'tracks.js', 'sim.js', 'karts.js', 'scene.js', 'audio.js', 'net-race.js', 'lobby.js', 'hud.js', 'main.js']);
  assert.match(PAGE, /<title>HAPPY RACE/);
  for (const f of ['index.html', ...SCRIPTS.slice(1)]) {
    assert.doesNotMatch(read(f), /https?:\/\/|innerHTML|outerHTML|insertAdjacentHTML|\beval\s*\(|new Function|backdrop-filter|XMLHttpRequest|WebSocket/, f);
  }
});

function dom() {
  const node = store => new Proxy(function () {}, {
    get: (_, k) => k === Symbol.toPrimitive ? () => 0 : k in store ? store[k] : (store[k] = node({})),
    set: (_, k, v) => { store[k] = v; return true; },
    apply: () => node({}), construct: () => node({}),
  });
  return node;
}
function boot(extra = {}) {
  const sent = [], node = dom(), on = {}, frames = [];
  const parent = { postMessage: m => sent.push(plain(m)) };
  const window = node({ parent, matchMedia: () => ({ matches: false }), devicePixelRatio: 2, innerWidth: 1440, innerHeight: 900,
    addEventListener: (type, fn) => (on[type] ||= []).push(fn), requestAnimationFrame: fn => frames.push(fn) });
  const ctx = vm.createContext({ window, document: node({}), localStorage: { getItem: () => null, setItem() {} }, location: {}, performance, console, ...extra.globals });
  if (extra.three) vm.runInContext(THREE_SRC, ctx);
  extra.before?.(ctx);
  for (const src of SCRIPTS) if (!src.includes('vendor')) {
    if (src === 'main.js') extra.beforeMain?.(ctx);
    vm.runInContext(read(src), ctx, { filename: src });
  }
  const send = (type, data) => { for (const fn of on[type] || []) fn(data); };
  return { sent, ctx, on, frames, send, parent };
}

await test('without THREE the page still boots and posts ready exactly once; Esc leaves', () => {
  const page = boot();
  assert.deepEqual(page.sent, [{ v: 1, type: 'ready', game: 'sunset-circuit' }]);
  page.send('keydown', { code: 'Escape', preventDefault() {} });
  assert.equal(page.sent[1].type, 'exit');
});

await test('with THREE: lobby, pause, a race through to one posted score, and a saved record', () => {
  let renders = 0, state = null;
  const store = new Map([['arcade.sunset-circuit.ghost', JSON.stringify({ time: 19.5, trace: [[0, 0, 0, 0]] })]]);
  const page = boot({ three: true,
    globals: { localStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) } },
    before: ctx => { ctx.THREE = { ...ctx.THREE, WebGLRenderer: class { setPixelRatio(v) { assert.ok(v <= 1.5); } setSize() {} render() { renders++; } } }; },
    // Keep a handle on the race main.js starts, so the test can hand the wheel to the AI.
    beforeMain: ctx => {
      const core = ctx.CircuitCore;
      ctx.CircuitCore = { ...core, createRace: opts => { const s = core.createRace(opts); if (opts.mode) state = s; return s; } };
    } });
  assert.deepEqual(page.sent, [{ v: 1, type: 'ready', game: 'sunset-circuit' }]);
  let now = 0;
  const frame = n => { for (let i = 0; i < n; i++) { now += 1000 / 60; page.frames.shift()(now); } };
  const key = code => page.send('keydown', { code, preventDefault() {} });
  frame(120);
  assert.ok(renders > 0, 'the lobby is on screen');
  key('Enter');
  frame(300);
  assert.ok(state && state.karts.length === 6 && state.items);
  key('Escape');
  const at = renders, clock = state.t;
  frame(30);
  assert.ok(renders === at && state.t === clock, 'paused');
  key('Escape');
  state.player.ai = true;
  frame(60 * 120);
  assert.equal(state.player.lap, 3);
  const scores = page.sent.filter(m => m.type === 'score');
  assert.equal(scores.length, 1);
  assert.ok(scores[0].value >= 100 && scores[0].value <= 1600);
  const saved = JSON.parse(store.get('arcade.sunset-circuit.v2')).records.coast;
  assert.ok(saved.race > 40 && saved.lap <= 19.5, 'the old lap time carries over, its trace does not');
  assert.ok(!saved.ghost);
  assert.equal(page.sent.filter(m => m.type === 'ready').length, 1);
  assert.equal(page.sent.filter(m => m.type === 'exit').length, 0);
});

console.log('\n  track metrics:');
for (const m of metrics) console.log('   ', JSON.stringify(m));
const least = Math.min(...rails.map(r => r.clearance)), slow = Math.min(...rails.map(r => r.slowest));
console.log(`  rails: ${rails.length} full laps against a wall, least clearance ${least} m, slowest ${slow} m/s`);
console.log('  corridor audit:', JSON.stringify(corridors));
console.log('  AI mean race time (s):', JSON.stringify(aiTimes));
console.log('  kart triangles:', JSON.stringify(sizes), '\n  scene peak:', JSON.stringify(budgets), '\n  build slices:', JSON.stringify(slices));
console.log(`circuit: ${passed} passed, 0 failed`);
})();
