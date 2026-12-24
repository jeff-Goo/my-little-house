// Node only: Splash Dash's course, physics, AI, audio and race controller, then whole online races
// through the real server/relay.mjs (in real time and side by side, so its rate limit applies).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import { createRelayServer } from '../server/relay.mjs';

const url = f => new URL('../arcade/' + f, import.meta.url);
const read = f => readFileSync(url(f), 'utf8');
const FILES = ['tracks.js', 'course.js', 'physics.js', 'ai.js', 'audio.js', 'net-race.js'];
const source = f => read('games/splash-dash/' + f);
const load = (globals = {}, files = FILES) => {
  const ctx = vm.createContext({ ...globals });
  for (const f of files) vm.runInContext(source(f), ctx);
  return ctx;
};
// The game under test runs in Node's own realm, as fast as in a page: a vm sandbox is about 8x slower
// at global lookups, and several live races of bots would then starve the event loop.
for (const f of FILES) vm.runInThisContext(source(f), { filename: f });
const { DashCourse: C, DashPhysics: P, DashAI: A, DashNet: N } = globalThis;
const plain = v => JSON.parse(JSON.stringify(v));
const near = (a, b, by, label) => assert.ok(Math.abs(a - b) <= by, `${label}: ${a} is not within ${by} of ${b}`);
const RISK = { ...A.PRO, risk: [1, 2, 3, 4, 5] };
const OFFSETS = [0, 1.3, 2.6, 3.9, 5.2, 6.5, 7.8, 9.1];

const TRACKS = ['classic', 'neon', 'storm'];
const track = id => C.get(id);

// Drive one brain until `done(state)` or the limit; returns what happened. The world records punches.
function drive(who, { id = 'classic', checkpoint = 0, offset = 0, seed = 1, limit = 40, done }) {
  const Ph = P.forCourse(track(id)), brain = A.forCourse(track(id)).create(who, { seed });
  const s = Ph.create({ checkpoint }), world = Ph.newWorld();
  let t = offset;
  while (t - offset < limit && !done(s)) {
    t += P.DT;
    Ph.step(s, brain.input(s, t, seed, world), t, seed, world);
    if (s.hitKind) Ph.record(world, s.hitKind, s.hitId, t);
  }
  return { s, seconds: t - offset, ok: done(s) };
}

test('modules load without a DOM, stay self-contained and use no eval or innerHTML', () => {
  const bare = load();
  for (const name of ['DashTracks', 'DashCourse', 'DashPhysics', 'DashAI', 'DashAudio', 'DashNet']) assert.ok(Object.isFrozen(bare[name]), name);
  for (const f of FILES) {
    const code = source(f).replace("globalThis.fetch('./sfx/' + fileOf(name))", '');
    assert.doesNotMatch(code, /https?:\/\/|innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\s*\(|new Function/, f);
    assert.doesNotMatch(code, /@import|\bfetch\(|XMLHttpRequest|WebSocket/, f);
  }
  assert.ok(source('audio.js').includes("globalThis.fetch('./sfx/' + fileOf(name))"));
});

// Recorded from the single-course build, before course.js became a factory. Do not re-record to make
// a change pass: track 1 is promised unchanged in geometry and timing.
const GOLDEN = { poses: 'd09d597fff0d85a3', floors: '204f2d3e98975c52', trail: '40d0d2ec2d426709',
  times: [[38467, 0, 0], [33983, 0, 0], [38433, 0, 0], [34150, 0, 0], [38483, 0, 0], [33067, 0, 0], [38483, 0, 0], [33217, 0, 0],
    [38450, 0, 0], [33150, 0, 0], [35433, 0, 0], [33050, 0, 0], [35433, 0, 0], [32733, 0, 0], [38483, 0, 0], [34783, 0, 0],
    [38450, 0, 0], [50417, 2, 0], [43867, 1, 0], [33667, 0, 0], [38533, 0, 1], [35467, 0, 0]] };
test('track 1 matches its golden fixture: poses, floors, trajectories and finish times', () => {
  const digest = () => {
    const d = createHash('sha256');
    return { add: v => d.update(JSON.stringify(v, (k, x) => (typeof x === 'number' ? Math.round(x * 1e7) / 1e7 : x))), end: () => d.digest('hex').slice(0, 16) };
  };
  const poses = digest(), world = { stops: [{ from: 2, until: 4.5 }, null], burst: {} };
  for (const seed of [0, 1, 99991]) for (let t = 0; t < 40; t += 0.73) for (const o of C.OBSTACLES) poses.add(C.pose(o, t, seed, world));
  const floors = digest();
  for (let z = -3; z < 238; z += 0.9) for (let x = -7; x <= 7; x += 0.7) {
    floors.add(C.floor(x, z, 3.3, Infinity, true));
    floors.add(C.clearance(x, z) === Infinity ? -1 : C.clearance(x, z));
  }
  const trail = digest(), times = [];
  const run = (who, seed) => {
    const brain = A.create(who, { seed }), s = P.create();
    for (let t = 0, n = 0; t < 180 && !s.done; n++) {
      t += P.DT;
      P.step(s, brain.input(s, t, seed), t, seed);
      if (n % 10 === 0) trail.add([s.x, s.y, s.z, s.st]);
    }
    times.push([Math.round(s.finishTime * 1000), s.falls, s.bonks]);
  };
  for (const seed of [1, 2, 3, 4, 5, 77, 1234, 99991]) { run('pro', seed); run(RISK, seed); }
  for (const who of A.PERSONALITIES) run(who.id, 5);
  assert.deepEqual({ poses: poses.end(), floors: floors.end(), trail: trail.end(), times }, GOLDEN);
  assert.equal(C.get('classic'), C.get('classic'), 'built once');
  assert.equal(C.get('moon'), null);
});

test('every track: five stages, checkpoints 0..5, packet bounds, deterministic obstacles', () => {
  assert.deepEqual(plain(C.ids), TRACKS);
  assert.deepEqual(TRACKS.map(id => track(id).tier), ['标准', '进阶', '大师']);
  for (const id of TRACKS) {
    const c = track(id);
    assert.ok(Object.isFrozen(c) && c.STAGES.length === 5 && c.HINTS.length === 5);
    assert.deepEqual(plain(c.CHECKPOINTS.map(p => p.i)), [0, 1, 2, 3, 4, 5]);
    assert.ok(c.LENGTH <= 260 && c.FINISH.z + 0.8 <= 260 && c.BELL_Y + 6 <= 60, id);
    assert.ok(c.SOLIDS.every(d => d.z0 >= -20 && d.z1 <= 260 && d.x0 >= -40 && d.x1 <= 40), id);
    for (const o of c.OBSTACLES) assert.deepEqual(plain(c.pose(o, 12.34, 7)), plain(c.pose(o, 12.34, 7)), id + ' ' + o.id);
  }
});

test('pad: full, shrinking, gone, growing in 4.2 s, warning before it shrinks', () => {
  const c = track('storm'), o = c.KIND.pad[0], at = u => u - o.offset + 4.2 * 3;
  assert.equal(c.KIND.pad.length, 7);
  for (const [u, r] of [[0, 1], [2.19, 1], [2.6, 0.5], [3.01, 0], [3.79, 0], [4, 0.5], [4.2, 1]]) near(c.padRadius(o, at(u)), r * o.r, 0.02, 'u ' + u);
  assert.deepEqual([1.5, 1.7, 2.1, 2.3].map(u => c.padWarns(o, at(u))), [false, true, true, false]);
  assert.equal(c.floor(o.x, o.z, at(1), o.y + 0.1), o.y);
  assert.equal(c.floor(o.x, o.z, at(3.4), o.y + 0.1), -Infinity, 'nothing to stand on while it is gone');
});

test('shutter: shut for any posture, open for 2.5 s after its button is punched', () => {
  const c = track('storm'), Ph = P.forCourse(c), g = c.SHUTTERS[0], b = c.BUTTONS[g.button];
  assert.equal(c.SHUTTERS.length, 2);
  const go = (world, posture, from = 0) => {
    const s = Object.assign(Ph.create({ checkpoint: 2 }), { x: 0, z: g.z0 - 1, posture });
    for (let t = from; t < from + 1.5; t += P.DT) Ph.step(s, { mz: 1 }, t + P.DT, 1, world);
    return s.z;
  };
  for (const posture of [P.STAND, P.PRONE]) assert.ok(go(Ph.newWorld(), posture) < g.z0, 'shut');
  const s = Object.assign(Ph.create({ checkpoint: 2 }), { x: 0, z: b.z, yaw: -Math.PI / 2 });
  const world = Ph.newWorld();
  let t = 0;
  while (!s.hitKind && t < 0.5) Ph.step(s, { punch: true }, t += P.DT, 1, world);
  assert.deepEqual([s.hitKind, s.hitId], ['button', g.button]);
  Ph.record(world, 'button', s.hitId, t);
  assert.ok(c.gateOpen(g, t + 2.4, world) && !c.gateOpen(g, t + 2.6, world));
  assert.ok(go(world, P.STAND, t) > g.z1, 'through');
});

test('neon hall: punching both panic buttons on the run clears all eight gloves, whatever their phase', () => {
  const c = track('neon'), Ph = P.forCourse(c);
  for (const seed of [1, 2, 3, 4, 5, 77, 1234, 99991]) for (const start of [0, 0.8, 1.6, 2.4]) {
    const s = Object.assign(Ph.create({ checkpoint: 1 }), { x: -0.5, z: 57 }), world = Ph.newWorld(), punched = new Set();
    for (let t = start; s.z < 94.5 && t < start + 8;) {
      t += P.DT;
      const near = c.BUTTONS.some(b => b.z - s.z > 0 && b.z - s.z < 1.6);
      Ph.step(s, { mz: 1, punch: near && !s.pk }, t, seed, world);
      if (s.hitKind) { punched.add(s.hitId); Ph.record(world, s.hitKind, s.hitId, t); }
    }
    assert.deepEqual([punched.size, s.bonks, s.falls, s.z >= 94.5], [2, 0, 0, true], `seed ${seed} start ${start}: z ${s.z.toFixed(1)}`);
  }
});

test('dual melons: two lanes a wave, a shared free lane in each pair that moves at most one', () => {
  for (const id of ['neon', 'storm']) {
    const c = track(id);
    assert.equal(c.KIND.melons.speed, 9.5);
    for (const seed of [1, 99, 4321]) {
      let last = null;
      for (let pair = -16; pair < 200; pair++) {
        const a = plain(c.melonLanes(seed, pair * 2)), b = plain(c.melonLanes(seed, pair * 2 + 1));
        assert.equal(new Set(a).size, 2);
        assert.equal(new Set(b).size, 2);
        const free = [0, 1, 2, 3, 4].filter(l => !a.includes(l) && !b.includes(l));
        assert.ok(free.length, 'a free lane');
        if (last !== null) assert.ok(free.some(f => last.some(l => Math.abs(f - l) <= 1)), `${id} seed ${seed} pair ${pair}`);
        last = free;
      }
    }
  }
});

test('course: five stages, checkpoints 0..5, deterministic obstacles, honest gaps', () => {
  assert.equal(C.LENGTH, 230);
  assert.deepEqual(plain(C.STAGES.map(s => s.name)), ['煎饼早操', '拳击长廊', '大红球', '西瓜滚坡', '冲天摇铃塔']);
  assert.deepEqual(plain(C.CHECKPOINTS.map(c => c.i)), [0, 1, 2, 3, 4, 5]);
  near(C.TOP, 42 * Math.tan(14 * Math.PI / 180), 1e-9, '14 degree hill');
  for (const o of C.OBSTACLES) assert.deepEqual(plain(C.pose(o, 12.34, 7)), plain(C.pose(o, 12.34, 7)), o.id);
  const seen = new Set();
  for (let k = -50; k < 400; k++) {
    const lanes = plain(C.melonLanes(99, k));
    assert.equal(new Set(lanes).size, 3);
    assert.ok(lanes.every(l => Number.isInteger(l) && l >= 0 && l < 5));
    seen.add(lanes.join());
  }
  assert.equal(seen.size, 10, 'every choice of 3 lanes from 5 turns up');
  const gaps = (kind, from, to) => {
    const decks = C.SOLIDS.filter(s => s.kind === kind);
    const edges = [from, ...decks.flatMap(d => [d.z0, d.z1]), to];
    return Array.from({ length: edges.length / 2 }, (_, i) => edges[2 * i + 1] - edges[2 * i]);
  };
  for (const g of gaps('lily', 100, 129.4)) assert.ok(g > 0 && g <= 3.4 + 1e-9, 'main line gap ' + g);
  for (const g of gaps('buoy', 56, 94).slice(0, 3)) assert.ok(g >= 5.8 - 1e-9 && g <= 6.8, 'shortcut gap ' + g);
});

for (const id of TRACKS) for (const [line, who] of [['main', 'pro'], ['risk', RISK]]) {
  C.get(id).STAGES.forEach((stage, cp) => test(`${id} ${line} line: stage ${stage.n} ${stage.name} is clean from its checkpoint at 8 start times`, () => {
    for (const offset of OFFSETS) {
      const run = drive(who, { id, checkpoint: cp, offset, done: s => s.cp > cp || s.falls > 0 || s.bonks > 0 });
      assert.ok(run.ok && run.s.cp > cp && !run.s.falls && !run.s.bonks,
        `offset ${offset}: cp ${run.s.cp}, falls ${run.s.falls}, bonks ${run.s.bonks}, z ${run.s.z.toFixed(1)}`);
    }
  }));
}

test('full course: a clean main-line run takes about 35-40 s, the risk lines are quicker', t => {
  const seeds = [1, 2, 3, 4, 5, 77, 1234, 99991];
  const run = who => seeds.map(seed => drive(who, { seed, limit: 120, done: s => s.done }));
  const main = run('pro'), risk = run(RISK);
  for (const r of [...main, ...risk]) assert.ok(r.ok && r.s.cp === 5 && !r.s.falls, 'finishes without a splash');
  const sorted = list => list.map(r => r.s.finishTime).sort((a, b) => a - b);
  const m = sorted(main), r = sorted(risk), median = list => (list[3] + list[4]) / 2;
  t.diagnostic(`main ${m[0].toFixed(1)}-${m.at(-1).toFixed(1)} s (median ${median(m).toFixed(1)}), `
    + `risk ${r[0].toFixed(1)}-${r.at(-1).toFixed(1)} s (median ${median(r).toFixed(1)})`);
  assert.ok(median(m) >= 32 && median(m) <= 45, 'median ' + median(m));
  assert.ok(m[0] >= 30 && m.at(-1) <= 55, 'no run is far outside the window');
  assert.ok(median(r) < median(m) - 1);
});

const SEEDS = [1, 2, 3, 4, 5, 77, 1234, 99991];
for (const [id, lo, hi] of [['neon', 40, 52], ['storm', 48, 62]]) test(`${id} full course: clean on 8 seeds, median main-line run in ${lo}-${hi} s`, t => {
  for (const [line, who] of [['main', 'pro'], ['risk', RISK]]) {
    const times = SEEDS.map(seed => {
      const run = drive(who, { id, seed, limit: 120, done: s => s.done });
      assert.ok(run.ok && run.s.cp === 5 && !run.s.falls && !run.s.bonks, `${line} seed ${seed}: falls ${run.s.falls}, bonks ${run.s.bonks}, z ${run.s.z.toFixed(1)}`);
      return run.s.finishTime;
    }).sort((a, b) => a - b);
    const median = (times[3] + times[4]) / 2;
    t.diagnostic(`${line} ${times[0].toFixed(1)}-${times.at(-1).toFixed(1)} s (median ${median.toFixed(1)})`);
    if (line === 'main') assert.ok(median >= lo && median <= hi, 'median ' + median);
  }
});

for (const id of TRACKS) test(`fairness: every AI personality finishes ${id} within 180 s on 8 seeds`, t => {
  for (const who of A.PERSONALITIES) {
    const times = SEEDS.map(seed => {
      const run = drive(who.id, { id, seed, limit: 180, done: s => s.done });
      assert.ok(run.ok, `${who.name} seed ${seed} stopped at z ${run.s.z.toFixed(1)} after ${run.s.falls} falls`);
      return run.seconds;
    });
    t.diagnostic(`${who.name}: slowest ${Math.max(...times).toFixed(0)} s`);
  }
});

test('every AI personality gets to the bell', () => {
  assert.deepEqual(plain(A.PERSONALITIES.slice(0, 3).map(p => p.name)), ['稳稳', '冲冲', '晕晕']);
  for (const who of A.PERSONALITIES) {
    const run = drive(who.id, { limit: 180, seed: 5, done: s => s.done });
    assert.ok(run.ok, `${who.name} stopped at z ${run.s.z.toFixed(1)} after ${run.s.falls} falls`);
  }
  assert.equal(A.boost(100, 100), 1);
  assert.equal(A.boost(120, 100), 1);
  near(A.boost(0, 500), 1.06, 1e-9, 'catch-up cap');
});

// ---------------------------------------------------------------- feel
// A lone racer on an endless flat deck: the same physics, no course in the way.
function flat() {
  const ctx = load({}, ['tracks.js', 'course.js']);
  const real = ctx.DashCourse;
  ctx.DashCourse = { ...real, solidsAt: () => [], OVERHEADS: [], BUTTONS: [], clearance: () => Infinity,
    KIND: { turntable: [], carousel: [], sweeper: [], glove: [], ball: [], geyser: [], melons: real.KIND.melons, rope: { y0: 99, y1: 99, r: 0 } },
    surface: () => ({ y: 0, ref: { kind: 'deck' } }) };
  vm.runInContext(source('physics.js'), ctx);
  return ctx.DashPhysics;
}
const running = F => {
  const s = F.create();
  for (let i = 0; i < 60; i++) F.step(s, { mz: 1 });
  return s;
};

test('feel: run 7.2, jump 1.63 high and 5.1 long, early release, dive about 7.7, coyote and buffer', () => {
  const F = flat();
  let s = running(F);
  near(s.vz, 7.2, 1e-6, 'run speed');
  const leap = (hold, diveAtApex) => {
    s = running(F);
    const from = s.z;
    let peak = 0, dived = false, landed = null;
    for (let f = 0; f < 120 && landed === null; f++) {
      const dive = diveAtApex && !dived && f > 3 && s.vy <= 0.3;
      if (dive) dived = true;
      F.step(s, { mz: 1, jump: f < hold, dive });
      peak = Math.max(peak, s.y);
      if (f > 3 && s.ground) landed = s.z - from;
    }
    return { peak, length: landed };
  };
  const full = leap(99);
  near(full.peak, 1.63, 0.1, 'jump height');
  near(full.length, 5.1, 0.25, 'jump length');
  assert.ok(leap(4).peak < full.peak * 0.6, 'letting go early cuts the jump');
  near(leap(99, true).length, 7.7, 0.4, 'jump-dive length');

  const ledge = F.create();
  Object.assign(ledge, { y: 5, ground: false, coyote: 0.1, st: 'air' });
  F.step(ledge, { jump: true });
  assert.equal(ledge.event, 'jump', 'coyote time');
  const late = F.create();
  Object.assign(late, { y: 5, ground: false, st: 'air' });
  F.step(late, { jump: true });
  assert.notEqual(late.event, 'jump');
  Object.assign(late, { y: 0.05, vy: -3 });
  const events = [];
  for (let i = 0; i < 6; i++) events.push(F.step(late, { jump: true }).event);
  assert.ok(events.includes('jump'), 'a press just before landing is remembered');
});

test('water: splash, a 0.9 s bubble to the latest checkpoint, then 1 s of immunity', () => {
  const s = P.create({ checkpoint: 2 });
  Object.assign(s, { x: 20, z: 110, y: 0, ground: false });
  let t = 0;
  while (!s.falls) P.step(s, {}, t += P.DT, 1);
  assert.equal(s.event, 'splash');
  assert.equal(s.st, 'bubble');
  const at = t;
  while (s.st === 'bubble') P.step(s, { mz: 1, jump: true }, t += P.DT, 1);
  near(t - at, 0.9, 0.04, 'bubble ride');
  assert.deepEqual([s.x, s.y, s.z, s.cp], [0, 0, 97, 2]);
  near(s.immune, 1, 1e-9, 'immunity');
});

test('bonk: 9 m/s knock, 0.45 s tumble, then 0.8 s immunity', () => {
  const glove = C.KIND.glove[0];
  let t = 0;
  while (C.pose(glove, t, 1).ext < 1) t += P.DT;
  const s = P.create({ checkpoint: 1 });
  Object.assign(s, { x: 0, z: glove.z });
  P.step(s, {}, t += P.DT, 1);
  assert.equal(s.event, 'bonk');
  assert.equal(s.st, 'tumble');
  assert.equal(s.ev, 1);
  near(Math.hypot(s.vx, s.vz), 9, 1e-9, 'knockback');
  const at = t;
  while (s.st === 'tumble') P.step(s, { mz: 1, jump: true }, t += P.DT, 1);
  near(t - at, 0.45, 0.04, 'tumble');
  near(s.immune, 0.8, 1e-9, 'immunity');
  assert.equal(s.bonks, 1);
});

test('turntables carry their riders, and racers only jostle gently', () => {
  const table = C.KIND.turntable[0];
  const s = P.create();
  Object.assign(s, { x: table.x + 3, z: table.z, immune: 99 });
  for (let i = 1; i <= 60; i++) P.step(s, {}, i * P.DT, 1);
  near(Math.atan2(s.z - table.z, s.x - table.x), table.omega, 0.03, 'one second of turning');
  const a = P.create(), before = a.x;
  P.shove(a, [{ x: before + 0.01, y: a.y, z: a.z }]);
  assert.ok(before - a.x > 0 && (before - a.x) / P.DT <= 1.5);
});

test('score and medals', () => {
  assert.equal(P.score(50, 0), 1400);
  assert.equal(P.score(60, 3), 1160);
  assert.equal(P.score(999, 50), 100);
  assert.deepEqual(plain([40, 50, 65, 100].map(P.medal)), ['gold', 'silver', 'bronze', 'finisher']);
});

// ---------------------------------------------------------------- C, X and punch
// Step a real-course racer, on the course clock, until `done` or the limit.
function steps(s, input, done = () => false, limit = 8, seed = 1, world = null, from = s.time) {
  let t = from;
  const events = [];
  while (t - from < limit && !done(s)) {
    t += P.DT;
    P.step(s, typeof input === 'function' ? input(s, t) : input, t, seed, world);
    if (s.event) events.push(s.event);
  }
  return events;
}
const put = (at, extra) => Object.assign(P.create(), at, extra);

test('footing: soft surfaces and the wet hill keep at least 0.8 of run speed', () => {
  for (const at of [{ x: 0, z: 57 }, { x: 4.6, z: 103.4 }, { x: -2, z: 144, y: C.rampY(144) }]) {
    const s = put(at, { immune: 99 });
    steps(s, { mz: 1 }, undefined, 0.25);
    assert.ok(s.vz >= 0.8 * P.P.run - 1e-6, `speed ${s.vz.toFixed(2)} at z ${at.z}`);
  }
});

test('C: crouch at 4.4, a 0.42 s slide at 9.4 from a sprint, C or Space stands', () => {
  const F = flat();
  let s = F.create();
  F.step(s, { crouch: true });
  assert.deepEqual([s.posture, F.height(s)], [F.CROUCH, 1.12]);
  for (let i = 0; i < 60; i++) F.step(s, { mz: 1 });
  near(s.vz, 4.4, 1e-6, 'crouch run');
  F.step(s, { crouch: true });
  assert.equal(s.posture, F.STAND);
  s = running(F);
  F.step(s, { mz: 1, crouch: true });
  assert.equal(s.st, 'skid');
  F.step(s, { mz: 1 });
  near(s.vz, 9.4, 1e-6, 'slide speed');
  let n = 0;
  while (s.st === 'skid') { F.step(s, { mz: 1 }); n++; }
  near(n * F.DT, 0.42, 0.05, 'slide time');
  F.step(s, { jump: true });
  assert.deepEqual([s.posture, s.event, s.ground], [F.STAND, '', true], 'Space only stands up');
});

test('X: prone crawls at 3.4 and is 0.58 tall', () => {
  const F = flat(), s = F.create();
  F.step(s, { prone: true });
  assert.deepEqual([s.posture, F.height(s)], [F.PRONE, 0.58]);
  for (let i = 0; i < 60; i++) F.step(s, { mz: 1 });
  near(s.vz, 3.4, 1e-6, 'crawl');
  F.step(s, { prone: true });
  assert.equal(s.posture, F.STAND);
});

test('limbo arch and crawl tunnel stop a standing racer and let a low one through', () => {
  const stand = put({ x: 0, z: 133 }, { immune: 99 });
  steps(stand, { mz: 1 }, undefined, 1.5);
  assert.ok(stand.z < 134.8, 'the arch blocks, z ' + stand.z);
  const low = put({ x: 0, z: 133 }, { immune: 99 });
  steps(low, (s, t) => ({ mz: 1, crouch: t < 0.02 }), s => s.z > 136, 3, 1, null, 0);
  assert.ok(low.z > 136);
  const crawl = put({ x: -4, z: 157.3, y: C.rampY(157.3) });
  steps(crawl, (s, t) => ({ mz: 1, prone: t < 0.02 }), s => s.z > 167.5, 8, 1, null, 0);
  assert.ok(crawl.z > 167.5 && !crawl.bonks, `z ${crawl.z}, bonks ${crawl.bonks}: melons roll over the tunnel`);
  const inside = put({ x: -4, z: 162, y: C.rampY(162) }, { posture: P.PRONE });
  P.step(inside, { prone: true }, P.DT, 1);
  assert.equal(inside.posture, P.PRONE, 'no standing up inside');
});

test('high bars miss a crouching racer and catch a standing one', () => {
  const stand = put({ x: 2.5, z: 30 });
  steps(stand, {}, s => s.bonks > 0, 5);
  assert.equal(stand.bonks, 1);
  const duck = put({ x: 2.5, z: 30 }, { posture: P.CROUCH });
  steps(duck, {}, undefined, 5);
  assert.equal(duck.bonks, 0);
});

test('punch: a panic button holds its gloves for 2.5 s', () => {
  const b = C.BUTTONS[0], s = put({ x: 0, z: b.z }, { yaw: -Math.PI / 2, immune: 99, cp: 1 });
  const events = steps(s, { punch: true }, q => q.hitKind, 0.5);
  assert.ok(events.includes('punch'));
  assert.deepEqual([s.hitKind, s.hitId], ['button', 0]);
  const world = P.newWorld();
  P.record(world, 'button', 0, s.time);
  const held = C.KIND.glove.filter(o => Math.abs(o.z - b.z) <= b.reach);
  assert.ok(held.length >= 2);
  for (const o of held) for (let t = s.time + 0.05; t < s.time + 2.4; t += 0.1)
    assert.ok(C.glove(o, t, 1, world).ext === 0 || !C.glove(o, t, 1, world).stopped);
  assert.ok(held.some(o => C.glove(o, s.time + 1.5, 1, world).stopped));
  assert.ok(held.every(o => !C.glove(o, s.time + C.STOP_SECONDS + C.GLOVE.period + 0.1, 1, world).stopped), 'it starts again');
});

test('punch: a cracked melon bursts and gives a 1.1 s boost', () => {
  const seed = 3, t = 6;
  const melon = C.melons(t + 0.1, seed).find(m => m.cracked && m.z > 146 && m.z < 180);
  assert.ok(melon);
  const z = melon.z - 1.3, s = put({ x: melon.x, z, y: C.rampY(z) }, { immune: 99, cp: 3, time: t });
  const world = P.newWorld();
  steps(s, { punch: true }, q => q.hitKind, 0.4, seed, world);
  assert.deepEqual([s.hitKind, s.hitId], ['melon', melon.id]);
  near(s.rush, 1.1, 1e-9, 'boost');
  P.record(world, 'melon', s.hitId, s.time);
  assert.ok(!C.melons(s.time, seed, world).some(m => m.id === melon.id));
});

test('punch: the golden bell rings from the platform, and walking into it still counts', () => {
  const bell = C.FINISH.bell;
  const s = put({ x: 0, z: bell.z - 1.3, y: C.BELL_Y }, { cp: 4 });
  steps(s, { punch: true }, q => q.done, 0.5);
  assert.deepEqual([s.done, s.hitKind], [true, 'bell']);
  const walker = put({ x: 0, z: 227, y: C.BELL_Y }, { cp: 4 });
  steps(walker, { mz: 1 }, q => q.done, 2);
  assert.ok(walker.done);
});

test('friend shove: a 4.5 m/s tumble, then 1.8 s of peace', () => {
  const s = P.create();
  assert.equal(P.knock(s, 1, 0), true);
  near(Math.hypot(s.vx, s.vz), 4.5, 1e-9, 'shove');
  assert.equal(s.st, 'tumble');
  near(s.friendImmune, 1.8, 1e-9, 'immunity');
  s.st = 'run'; s.immune = 0;
  assert.equal(P.knock(s, 1, 0), false);
});

test('punches travel: a guest\'s shove and button reach the host, a forged one does not', () => {
  const posts = [];
  let clock = 1e6;
  const host = N.create({ post: m => posts.push(m), now: () => clock, setTimeout: () => 0, clearTimeout() {} });
  host.receive({ v: 1, type: 'init', game: 'splash-dash', net: { online: true, isHost: true, hostId: 'h', clockOffset: 0,
    self: { peerId: 'h' }, peers: [{ peerId: 'g' }] } });
  const from = (payload, extra) => host.receive({ v: 1, type: 'table_recv',
    msg: { game: 'splash-dash', from: 'g', name: '客', isHost: false, payload, ...extra } });
  from({ k: 'hello', hat: 'duck', team: 'boys' });
  host.setFillAi(false);
  host.start();
  const r = posts.find(m => m.payload?.k === 'start').payload.r;
  clock += 4500 + 1000;
  host.update({});
  const me = host.self(), t = host.courseTime();
  from({ k: 's', r, n: 1, t, p: [N.pack(1, Object.assign(P.create({ slot: 1 }), { x: me.x, z: me.z + 1.1 }))] });
  // The host's own fist finds the guest in front and tells them.
  clock += 100;
  for (let i = 0; i < 12; i++) { host.update({ punch: true }); clock += 17; }
  assert.ok(posts.some(m => m.payload?.k === 'hit' && m.payload.what === 'shove' && m.payload.id === 1));
  const shove = { k: 'hit', r, what: 'shove', slot: 1, id: 0, dx: 1, dz: 0, t: host.courseTime() };
  from(shove, { from: 'someone-else' });
  assert.notEqual(me.st, 'tumble');
  from(shove);
  assert.equal(me.st, 'tumble');
  from({ k: 'hit', r, what: 'button', slot: 1, id: 0, t: host.courseTime() });
  assert.ok(host.world().stops[0]);
  host.dispose();
});

// ---------------------------------------------------------------- the 3D layer, headless
test('3D park: builds and animates without WebGL calls, within 4 lights and 80 draws', () => {
  const ctx = load({ console }, ['tracks.js', 'course.js']);
  vm.runInContext(read('vendor/three.min.js'), ctx);
  for (const f of ['scene.js', 'racers.js', 'fx.js']) vm.runInContext(source(f), ctx);
  const renderer = { setPixelRatio() {}, setSize() {}, render() {}, info: { render: { calls: 0, triangles: 0 } } };
  const stage = ctx.DashScene.create(null, { renderer });
  const racers = ctx.DashRacers.create(stage.THREE, stage.scene), fx = ctx.DashFx.create(stage.THREE, stage.scene);
  const field = ctx.DashRacers.HATS.map((hat, slot) => ({ slot, name: 'p' + slot, shirt: '#336699', hat, team: N.TEAMS[slot % 3] }));
  assert.deepEqual(plain(ctx.DashRacers.HATS), plain(N.HATS));
  racers.setField(field);
  const states = P.STATES;
  for (let i = 0; i < 120; i++) {
    const people = field.map(r => ({ slot: r.slot, x: r.slot - 3, y: 0, z: i / 10, yaw: 0, st: states[(i + r.slot) % states.length], posture: i % 3, punching: i % 2 === 0 }));
    for (const kind of ctx.DashFx.KINDS) if (i % 30 === 0) fx.burst(kind, 0, 1, 1);
    stage.update(1 / 60, i / 8, 3, P.newWorld(), { x: 0, y: 0, z: i, st: 'run', rush: 0 }, people);
    racers.update(1 / 60, i / 60, people, 0, { x: 0, y: 0, z: 2, yaw: 0 });
    fx.update(1 / 60);
  }
  let draws = 0, lights = 0;
  stage.scene.traverse(o => {
    if (o.isLight) lights++;
    if (o.isMesh || o.isSprite) draws++;
    if (o.isInstancedMesh) assert.ok(o.count <= o.instanceMatrix.count);
    if (o.isMesh) assert.ok(!o.castShadow && !o.receiveShadow);
  });
  assert.ok(lights <= 4 && draws <= 80, `${lights} lights, ${draws} draws`);
  assert.ok(racers.counts().parts > 100 && fx.alive() > 0);
  for (const f of ['scene.js', 'racers.js', 'fx.js', 'main.js', 'tracks.js']) assert.doesNotMatch(source(f), /PMREM|shadowMap|backdrop-filter|innerHTML|https?:\/\//, f);
});

test('3D tracks: swapping frees every old buffer, stays under 80 draws, lightning respects reduced motion', () => {
  const ctx = load({ console }, ['tracks.js', 'course.js']);
  vm.runInContext(read('vendor/three.min.js'), ctx);
  vm.runInContext(source('scene.js'), ctx);
  const renderer = { setPixelRatio() {}, setSize() {}, render() {}, info: { render: { calls: 0, triangles: 0 } } };
  const stage = ctx.DashScene.create(null, { renderer });
  const survey = () => {
    const out = { objects: 0, draws: 0, lights: [], geometries: new Set(), materials: new Set() };
    stage.scene.traverse(o => {
      out.objects++;
      if (o.isMesh || o.isPoints) out.draws++;
      if (o.isLight) out.lights.push(o);
      if (o.geometry) out.geometries.add(o.geometry);
      if (o.material) out.materials.add(o.material);
    });
    return out;
  };
  const first = survey();
  for (const id of ['neon', 'storm', 'classic', 'storm', 'classic']) {
    const before = survey(), gone = new Set();
    for (const thing of [...before.geometries, ...before.materials]) thing.addEventListener('dispose', () => gone.add(thing));
    stage.setTrack(ctx.DashCourse.get(id));
    for (let i = 0; i < 90; i++) stage.update(1 / 60, i / 8, 3, null, { x: 0, y: 0, z: i * 2, st: 'run', rush: 0 }, [{ x: 0, y: 0, z: i }]);
    const after = survey();
    assert.ok(after.draws <= 80 && after.lights.length === 3, `${id}: ${after.draws} draws, ${after.lights.length} lights`);
    const leaked = [...before.geometries, ...before.materials].filter(x => !gone.has(x) && !after.geometries.has(x) && !after.materials.has(x));
    // What no mesh uses any more and was not freed would be a leak (the shared box, drum, ball, cone are reused).
    assert.ok(leaked.every(x => ['BoxGeometry', 'CylinderGeometry', 'SphereGeometry', 'ConeGeometry', 'BufferGeometry'].includes(x.type) && x.isBufferGeometry)
      && leaked.length <= 4, `${id}: ${leaked.length} leaked (${leaked.map(x => x.type)})`);
    if (id === 'classic') assert.deepEqual([after.objects, after.draws, after.geometries.size, after.materials.size],
      [first.objects, first.draws, first.geometries.size, first.materials.size], 'no growth after a round trip');
  }
  // The brightest ambient light over two lightning periods.
  stage.setTrack(ctx.DashCourse.get('storm'));
  const ambient = survey().lights.find(l => l.isAmbientLight);
  const brightest = () => {
    let most = 0;
    for (let i = 0; i < 900; i++) { stage.update(1 / 60, 0, 1, null, null, null); most = Math.max(most, ambient.intensity); }
    return most;
  };
  assert.ok(brightest() > 0.5, 'lightning flickers');
  stage.setReducedMotion(true);
  near(brightest(), 0.14, 1e-9, 'no flashes under reduced motion');
});

// ---------------------------------------------------------------- audio
const ONE_SHOTS = ['water-splash', 'bounce', 'bonk', 'jump', 'checkpoint', 'victory-cheer', 'bell-ding', 'count-3', 'count-2', 'count-1',
  'count-go', 'ready-go', 'splash-aiya', 'oops', 'crowd-ooh', 'melon-smash', 'punch-whoosh'];
test('audio: over HTTP all 18 recordings are decoded once, with no media element', async () => {
  const asked = [], started = [];
  const param = () => ({ value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} });
  const node = extra => ({ connect() {}, disconnect() {}, ...extra });
  class AudioContext {
    state = 'running'; currentTime = 0; destination = {};
    createGain() { return node({ gain: param() }); }
    createBufferSource() { return node({ playbackRate: param(), start() { started.push(this); }, stop() {} }); }
    createOscillator() { return node({ frequency: param(), start() { started.push(this); }, stop() {} }); }
    decodeAudioData(data, ok) { ok({ duration: 9, file: data }); }
  }
  const box = load({ AudioContext, setTimeout, location: { protocol: 'http:' },
    Audio: class { constructor() { throw new Error('no media element expected'); } },
    fetch: async u => { asked.push(u); return { ok: true, arrayBuffer: async () => u }; } }, ['audio.js']);
  const a = box.DashAudio;
  assert.deepEqual(plain(a.SOUNDS), [...ONE_SHOTS, 'pool-ambience']);
  for (const name of a.SOUNDS) assert.ok(existsSync(url(`games/splash-dash/sfx/${name}.m4a`)), name);
  a.unlock();
  a.ambience(true);
  for (let i = 0; i < 200 && a.stats().decoded < 18; i++) await new Promise(r => setTimeout(r, 10));
  assert.deepEqual(plain(a.stats()), { web: true, decoded: 18, failed: 0, elements: 0 });
  assert.equal(asked.length, 18);
  const loop = started.find(s => s.loop);
  assert.ok(loop.loopStart > 0 && loop.loopEnd < 9, 'the pool loops inside the encoder padding');
  for (const name of ONE_SHOTS) assert.equal(a.play(name), true, name);
  const before = started.length;
  assert.ok(a.countdown(3) && a.countdown(0));
  assert.deepEqual(started.slice(before).map(n => n.buffer.file), ['./sfx/count-3.m4a', './sfx/count-go.m4a']);
  assert.deepEqual([a.cry(10000), a.cry(11000), a.cry(12600)], [true, false, true], 'one cry per 2.5 s');
  assert.deepEqual(started.slice(-2).map(n => n.buffer.file), ['./sfx/splash-aiya.m4a', './sfx/oops.m4a']);
  a.setMuted(true);
  assert.equal(a.play('bonk'), false);
  assert.equal(asked.length, 18);
});

test('audio: media elements only as the fallback under file:', () => {
  const made = [];
  class Audio { constructor(src) { this.src = src; this.paused = true; made.push(this); } play() { this.paused = false; } pause() { this.paused = true; } }
  const a = load({ Audio, location: { protocol: 'file:' } }, ['audio.js']).DashAudio;
  assert.equal(made.length, 0);
  a.unlock();
  a.ambience(true);
  a.play('bonk');
  assert.deepEqual(made.map(m => m.src), ['./sfx/pool-ambience.m4a', './sfx/bonk.m4a']);
  a.stopAll();
  assert.ok(made.every(m => m.paused));
});

// ---------------------------------------------------------------- the race controller
test('snapshots: rows round-trip, bad rows are refused, respawns snap', () => {
  const s = P.create({ checkpoint: 1 });
  const row = N.pack(2, s);
  assert.equal(N.unpack(row).z, s.z);
  for (const bad of [null, [], row.slice(1), row.map((v, i) => (i === 3 ? 1e9 : v)), row.map((v, i) => (i === 8 ? 99 : v)),
    row.map((v, i) => (i === 1 ? NaN : v)), row.map((v, i) => (i === 11 ? 3 : v))]) assert.equal(N.unpack(bad), null);
  assert.equal(row.length, 12);
  const low = N.unpack(N.pack(2, Object.assign(P.create(), { posture: P.PRONE, punchT: 0.2 })));
  assert.deepEqual([low.posture, low.punching], [P.PRONE, true]);
  const at = (t, z, st = 'run') => ({ t, x: 0, y: 0, z, vx: 0, vy: 0, vz: 7, st, cp: 0, ev: 0, yaw: 0 });
  near(N.interpolate([at(0, 0), at(0.2, 1.4)], 0.1).z, 0.7, 0.05, 'between');
  near(N.interpolate([at(0, 0)], 5).z, 1.4, 1e-9, 'extrapolates at most 200 ms');
  assert.equal(N.interpolate([at(0, 40), at(0.2, 3)], 0.1).z, 40, 'a jump over 4 m snaps');
});

test('solo: AI toggle, start, personal-best ghost', () => {
  const saved = new Map(), posts = [];
  let clock = 1e6;
  const net = N.create({ post: m => posts.push(m), now: () => clock, setTimeout: () => 0, clearTimeout() {},
    storage: { getItem: k => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, v) } });
  net.receive({ v: 1, type: 'init', game: 'splash-dash', selfName: '小明', selfShirt: '#123456', net: null });
  assert.equal(net.view().racers.length, 6);
  const lobby = net.view().racers;
  assert.deepEqual(plain(lobby.filter(r => r.me).map(r => r.name)), ['小明'], 'one human, marked as this player');
  assert.deepEqual(plain(lobby.filter(r => r.ai).map(r => r.name)), ['稳稳', '冲冲', '晕晕', '浪浪', '瓜瓜']);
  net.setFillAi(false);
  assert.equal(net.view().racers.length, 1);
  const race = () => {
    assert.ok(net.start());
    const brain = A.create('pro', { seed: net.view().seed });
    for (let i = 0; i < 60 * 150 && net.view().phase === 'race'; i++) {
      clock += 1000 / 60;
      net.update((s, t, seed, world) => brain.input(s, t, seed, world));
    }
    assert.equal(net.view().phase, 'results');
  };
  race();
  const score = posts.find(m => m.type === 'score');
  assert.ok(score.value > 100 && score.game === 'splash-dash');
  assert.equal(posts.filter(m => m.type === 'table_send').length, 0, 'solo sends nothing');
  assert.ok(net.view().ghostBest > 15000);
  assert.deepEqual([...saved.keys()].sort(), ['arcade.splash-dash.ghost.v1', 'arcade.splash-dash.pb.v1']);
  net.start();
  clock += 4500 + 5000;
  assert.ok(net.ghost().z > 5);
  net.dispose();
});

test('each track keeps its own best and ghost; a pre-records classic ghost counts as its best', () => {
  const saved = new Map([['arcade.splash-dash.ghost.v1', JSON.stringify({ ms: 39000, path: [[0, 0, 0, 0]] })]]);
  let clock = 1e6;
  const make = () => N.create({ post() {}, now: () => clock, setTimeout: () => 0, clearTimeout() {},
    storage: { getItem: k => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, v) } });
  const net = make();
  net.receive({ v: 1, type: 'init', game: 'splash-dash', net: null });
  assert.deepEqual(plain(net.view().pbs), { classic: 39000 });
  net.setFillAi(false);
  assert.equal(net.setTrack('moon'), false);
  for (const id of ['neon', 'storm']) {
    assert.ok(net.setTrack(id));
    assert.deepEqual([net.view().track, net.view().ghostBest, net.course().id], [id, null, id]);
    assert.ok(net.start());
    assert.equal(net.setTrack('classic'), false, 'not during a race');
    const brain = A.forCourse(track(id)).create('pro', { seed: net.view().seed });
    for (let i = 0; i < 60 * 150 && net.view().phase === 'race'; i++) {
      clock += 1000 / 60;
      net.update((s, t, seed, world) => brain.input(s, t, seed, world));
    }
    assert.equal(net.view().phase, 'results');
    assert.equal(JSON.parse(saved.get(`arcade.splash-dash.ghost.${id}.v1`)).ms, net.view().pbs[id]);
  }
  net.setTrack('classic');
  assert.equal(net.view().ghostBest, 39000);
  assert.deepEqual(Object.keys(make().view().pbs).sort(), ['classic', 'neon', 'storm'], 'they survive a reload');
  net.dispose();
});

test('a guest follows the host\'s track, and is told to update for one it does not have', () => {
  const posts = [], events = [];
  let clock = 1e6, seq = 0;
  const guest = N.create({ post: m => posts.push(m), now: () => clock, setTimeout: () => 0, clearTimeout() {}, onEvent: e => events.push(e) });
  guest.receive({ v: 1, type: 'init', game: 'splash-dash', net: { online: true, isHost: false, hostId: 'h', clockOffset: 0,
    self: { peerId: 'g' }, peers: [{ peerId: 'h' }] } });
  const host = payload => guest.receive({ v: 1, type: 'table_recv', msg: { game: 'splash-dash', from: 'h', isHost: true, payload: { ...payload, seq: ++seq } } });
  const rows = [[0, 'h', '主', '#2266ff', 'cap', 'none', 0], [1, 'g', '客', '#2266ff', 'cap', 'none', 0]];
  const lobby = extra => host({ k: 'lobby', phase: 'lobby', fillAi: false, racers: rows, ...extra });
  lobby({ track: 'neon' });
  assert.deepEqual([guest.view().track, guest.view().mySlot, guest.view().outdated], ['neon', 1, false]);
  assert.equal(guest.setTrack('storm'), false, 'only the host picks');
  for (const send of [() => lobby({ track: 'moon' }), () => host({ k: 'start', track: 'moon', r: 'r1', seed: 1, startAt: clock, racers: rows }),
    () => lobby({ track: 'moon', phase: 'race', r: 'r1', seed: 1, startAt: clock })]) {
    send();
    assert.deepEqual([guest.view().outdated, guest.view().phase, guest.view().mySlot, guest.self()], [true, 'lobby', null, null]);
  }
  assert.ok(events.includes('outdated'));
  lobby({});                                             // an older host names no track: the classic one
  assert.deepEqual([guest.view().track, guest.view().outdated], ['classic', false]);
  host({ k: 'start', track: 'storm', r: 'r2', seed: 1, startAt: clock + 4500, racers: rows });
  assert.deepEqual([guest.view().phase, guest.view().track, guest.view().mySlot], ['race', 'storm', 1]);
  guest.dispose();
});

// ---------------------------------------------------------------- online, through the real relay
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(pred, label, ms = 8000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) if (pred()) return;
  throw new Error('Timed out waiting for ' + label);
}

async function table() {
  const relay = createRelayServer({ port: 0, heartbeatMs: 0, joinTimeoutMs: 0 });
  const { port } = await relay.start();
  const all = [];
  let room = null;

  async function open(name, skew) {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await new Promise((ok, fail) => { ws.addEventListener('open', ok, { once: true }); ws.addEventListener('error', fail, { once: true }); });
    const send = o => ws.send(JSON.stringify({ v: 1, ...o }));
    const c = { name, ws, skew, id: null, alive: true, sent: [], got: [], events: [], posts: [], control: [] };
    ws.addEventListener('message', e => {
      const m = JSON.parse(String(e.data));
      if (m.type !== 'table_msg') return c.control.push(m);
      c.got.push(m);
      c.net?.receive({ v: 1, type: 'table_recv', msg: m });
    });
    c.send = send;
    c.wait = async type => { await until(() => c.control.some(m => m.type === type), type); return c.control.find(m => m.type === type); };
    return c;
  }
  const context = (c, host) => ({ online: true, isHost: c === host, hostId: host.id, clockOffset: -c.skew,
    self: { peerId: c.id, name: c.name, shirt: '#2266ff' },
    peers: all.filter(o => o !== c && o.alive).map(o => ({ peerId: o.id, name: o.name, shirt: '#2266ff', isHost: o === host })) });
  const refresh = () => { for (const c of all) if (c.alive) c.net.receive({ v: 1, type: 'net_ctx', net: context(c, all[0]) }); };

  // Each client has its own wrong clock; clockOffset is what puts it right.
  async function join(name, { brain = 'pro', hat = 'cap', team = 'boys' } = {}) {
    const skew = all.length * 7000;
    const c = await open(name, skew);
    if (!all.length) {
      c.send({ type: 'create_room', name, shirt: '#2266ff' });
      room = await c.wait('room_created');
      c.id = room.peerId;
    } else {
      c.send({ type: 'knock', roomId: room.roomId, inviteCode: room.inviteCode, name, shirt: '#2266ff' });
      const host = all[0];
      await until(() => host.control.some(m => m.type === 'knock_request' && m.name === name), 'knock');
      host.send({ type: 'admit', knockId: host.control.find(m => m.type === 'knock_request' && m.name === name).knockId });
      c.id = (await c.wait('welcome')).peerId;
    }
    all.push(c);
    c.joinedAt = Date.now();
    c.net = N.create({ hat, team, now: () => Date.now() + skew, onEvent: (event, data) => c.events.push({ event, data }),
      post: m => {
        c.posts.push(m);
        if (m.type !== 'table_send' || !c.alive) return;
        c.sent.push({ at: Date.now(), payload: m.payload, to: m.to });
        c.send({ type: 'table_msg', game: m.game, payload: m.payload, ...(m.to && { to: m.to }) });
      } });
    c.net.receive({ v: 1, type: 'init', game: 'splash-dash', selfName: name, selfShirt: '#2266ff', net: context(c, all[0]) });
    refresh();
    let bot = null, seed = null;
    c.frames = setInterval(() => c.net.update((s, t, raceSeed, world) => {
      if (seed !== raceSeed) { seed = raceSeed; bot = A.forCourse(c.net.course()).create(brain, { seed: raceSeed }); }
      return bot.input(s, t, raceSeed, world);
    }), 16);
    return c;
  }
  function drop(c) {
    c.alive = false;
    clearInterval(c.frames);
    c.net.dispose();
    c.ws.close();
  }
  async function close() {
    for (const c of all) if (c.alive) drop(c);
    await relay.close();
  }
  return { all, join, drop, refresh, close };
}

// The relay drops the 13th table message within 2 s; the outbox must never get near that.
function assertWithinRate(c) {
  for (let i = 0; i + N.SEND_MAX < c.sent.length; i++)
    assert.ok(c.sent[i + N.SEND_MAX].at - c.sent[i].at >= 2000, `${c.name} sent too fast`);
}
// Nothing was lost: each broadcast this client made reached every other client that stayed.
function assertDelivered(from, to) {
  // Only what was sent once both were in the room.
  const since = Math.max(from.joinedAt, to.joinedAt), after = from.sent.filter(m => m.at > since);
  const sent = after.filter(m => !m.to && m.payload.k !== 's');
  const got = to.got.filter(m => m.from === from.id);
  for (const { payload } of sent) assert.ok(got.some(m => m.payload.k === payload.k && m.payload.seq === payload.seq
    && m.payload.slot === payload.slot), `${from.name} -> ${to.name}: lost ${payload.k}`);
  const snapshots = after.filter(m => m.payload.k === 's').length;
  assert.ok(got.filter(m => m.payload.k === 's').length >= snapshots - 2, `${from.name} -> ${to.name}: snapshots dropped`);
}
const finished = c => c.net.view().phase === 'results';
const standings = c => plain(c.net.view().results);

async function race({ humans, fillAi, leaver = false, late = false, id = 'classic' }) {
  const t = await table();
  try {
    const host = await t.join('房主', { brain: 'pro', team: 'girls' });
    const guests = [];
    for (let i = 1; i < humans; i++) guests.push(await t.join('客人' + i, { brain: 'pro', hat: 'duck', team: i % 2 ? 'boys' : 'girls' }));
    host.net.setTrack(id);
    host.net.setFillAi(fillAi);
    const size = fillAi ? 6 : humans;
    await until(() => guests.every(g => g.net.view().racers.length === size && g.net.view().fillAi === fillAi
      && g.net.view().mySlot !== null && g.net.view().track === id), 'the lobby');
    assert.deepEqual(plain(host.net.view().racers.map(r => r.ai)), Array.from({ length: size }, (_, i) => i >= humans));
    assert.equal(guests[0].net.start(), false, 'only the host starts');
    assert.ok(host.net.start());
    await until(() => guests.every(g => g.net.view().phase === 'race'), 'the start');
    for (const g of guests) assert.deepEqual([g.net.view().seed, g.net.view().track], [host.net.view().seed, id]);
    for (const c of [host, ...guests]) assert.ok(c.sent.concat(host.sent).filter(m => ['lobby', 'start'].includes(m.payload.k)).every(m => m.payload.track));
    near(guests[0].net.courseTime(), host.net.courseTime(), 0.05, 'shared clock despite a skewed one');

    await sleep(8000);
    // Everyone sees the others where they are, a quarter of a second ago.
    for (const g of guests) {
      const seen = host.net.positions().find(p => p.slot === g.net.view().mySlot);
      assert.ok(Math.abs(seen.z - g.net.self().z) < 4, `remote z ${seen.z} vs ${g.net.self().z}`);
      assert.equal(g.net.positions().length, size);
    }
    assert.ok(guests[0].net.chat('冲呀！'));
    assert.ok(host.net.emote('cheer'));
    assert.equal(host.net.emote('cheer'), false, 'emotes are throttled');
    for (let i = 0; i < 20; i++) guests[0].net.chat('刷屏' + i);
    await until(() => host.events.some(e => e.event === 'chat' && e.data.text === '冲呀！'), 'chat');
    await until(() => guests.every(g => g.events.some(e => e.event === 'emote' && e.data.id === 'cheer')), 'emote');

    let spectator = null, gone = null;
    if (late) {
      spectator = await t.join('迟到', {});
      await until(() => spectator.net.view().spectating, 'spectating', 6000);
      assert.equal(spectator.net.self(), null);
    }
    if (leaver) {
      gone = guests.pop();
      const slot = gone.net.view().mySlot;
      t.drop(gone);
      t.refresh();
      await until(() => host.events.some(e => e.event === 'left' && e.data.slot === slot), 'the leaver');
    }

    const stayed = [host, ...guests, ...(spectator ? [spectator] : [])];
    await until(() => stayed.every(finished), 'results', 120000);
    const results = standings(host);
    for (const c of stayed) assert.deepEqual(standings(c), results, c.name + ' has the same results');
    assert.equal(results.order.length, size);
    for (const g of [host, ...guests]) {
      const row = results.order.find(([slot]) => slot === g.net.view().mySlot);
      assert.ok(row[1] > 25000, `${g.name} finished in ${row[1]} ms`);
      const scores = g.posts.filter(m => m.type === 'score');
      assert.equal(scores.length, 1, 'one score per race');
      assert.equal(scores[0].value, P.score(row[1] / 1000, row[2]));
    }
    assert.ok(results.teams.boys + results.teams.girls > 0);
    for (const from of [host, ...guests]) {
      assertWithinRate(from);
      for (const to of [host, ...guests]) if (to !== from) assertDelivered(from, to);
    }
    // Splashes and bonks ride in the snapshots and play on the other screens.
    if (fillAi) assert.ok(guests[0].events.some(e => e.event === 'racer' && !e.data.self), 'remote events');
    return { results, host, guests };
  } finally {
    await t.close();
  }
}

test('online races through the real relay: 2, 3 and 4 clients, AI on and off, chat, a leaver, a latecomer', { timeout: 180000 }, async () => {
  await Promise.all([
    race({ humans: 2, fillAi: true, late: true }),
    race({ humans: 2, fillAi: false }),
    race({ humans: 3, fillAi: false, leaver: true }),
    race({ humans: 4, fillAi: true, leaver: true }),
  ]);
});

test('online race on track 3 through the real relay ends with identical results on both clients', { timeout: 180000 }, async () => {
  const { results, host, guests } = await race({ humans: 2, fillAi: true, id: 'storm' });
  assert.deepEqual(standings(guests[0]), results);
  assert.equal(guests[0].net.view().track, 'storm');
  assert.equal(host.sent.find(m => m.payload.k === 'res').payload.track, 'storm');
});

test('online: the host leaving mid-race lets guests finish on their own', { timeout: 120000 }, async () => {
  const t = await table();
  try {
    const host = await t.join('房主'), guest = await t.join('客人');
    host.net.setFillAi(false);
    await until(() => guest.net.view().mySlot !== null && guest.net.view().racers.length === 2, 'lobby');
    host.net.start();
    await until(() => guest.net.view().phase === 'race', 'start');
    await sleep(6000);
    host.net.exit();
    await until(() => guest.net.view().hostGone, 'host gone');
    assert.equal(guest.net.view().mode, 'solo');
    const before = guest.net.self().z;
    await until(() => finished(guest), 'local results', 90000);
    assert.ok(guest.net.self().z > before && guest.net.self().done);
    assert.ok(guest.posts.some(m => m.type === 'score'));
  } finally {
    await t.close();
  }
});

test('the host ignores a bell that was not earned and messages from the wrong owner', () => {
  const posts = [];
  let clock = 1e6;
  const host = N.create({ post: m => posts.push(m), now: () => clock, setTimeout: () => 0, clearTimeout() {} });
  host.receive({ v: 1, type: 'init', game: 'splash-dash', net: { online: true, isHost: true, hostId: 'h', clockOffset: 0,
    self: { peerId: 'h' }, peers: [{ peerId: 'g' }] } });
  const from = (payload, extra) => host.receive({ v: 1, type: 'table_recv',
    msg: { game: 'splash-dash', from: 'g', name: '客', isHost: false, payload, ...extra } });
  from({ k: 'hello', hat: 'shark', team: 'girls' });
  host.setFillAi(false);
  host.start();
  const r = posts.find(m => m.payload?.k === 'start').payload.r;
  clock += 4500 + 60000;
  from({ k: 'fin', r, slot: 1, ms: 50000, falls: 0 });
  assert.equal(host.view().racers[1].finished, false, 'never seen past a checkpoint');
  const row = N.pack(1, P.create({ checkpoint: 4 }));
  from({ k: 's', r, n: 1, t: 59, p: [row] }, { from: 'someone-else' });
  from({ k: 'fin', r, slot: 1, ms: 50000, falls: 0 });
  assert.equal(host.view().racers[1].finished, false);
  from({ k: 's', r, n: 2, t: 59, p: [row] });
  from({ k: 'fin', r, slot: 0, ms: 50000, falls: 0 });
  from({ k: 'fin', r, slot: 1, ms: 999999, falls: 0 });
  assert.equal(host.view().racers.filter(x => x.finished).length, 0);
  from({ k: 'fin', r, slot: 1, ms: 50000, falls: 2 });
  assert.equal(host.view().racers[1].finished, true);
  host.dispose();
});
