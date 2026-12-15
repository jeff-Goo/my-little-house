// B0a offline checks. Node built-ins only (assert / fs / vm / zlib / child_process).
//   - world-core.js: coordinates, clock injection and fallback, seeded rng
//   - room.js run in a vm against a GL state simulator: the cached draw() must leave
//     exactly the same GL state at every drawArrays as the pre-B0a draw()
//   - __perf, __renderConfig, opts.override / opts.group, resetGlCache()
//   - magic.js / windows.js clock wiring, house.js regex shapes, script order
//   - b0-baseline.mjs helpers (PNG decode, compare, shot matrix, injected script)
//   - every existing Node test still passes
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const read = p => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const CORE = read('arcade/world-core.js');
const ROOM = read('arcade/room.js');
const HOUSE = read('arcade/house.js');
const HOME = read('arcade/home.js');
const WINDOWS = read('arcade/windows.js');
const MAGIC = read('arcade/magic.js');
const INDEX = read('arcade/index.html');
const GAMES_SRC = read('arcade/games.js');
const BASELINE = read('tools/b0-baseline.mjs');

let passed = 0;
const test = async (name, fn) => {
  try { await fn(); } catch (err) {
    // GL state dumps are huge; keep the failure readable.
    console.error('  ✗ ' + name + '\n' + String(err?.stack || err).slice(0, 1200));
    process.exit(1);
  }
  passed++;
  console.log('  ✓ ' + name);
};
console.log('b0a-test');

const loadCore = (extra = {}) => {
  const env = { Math, Number, Object, Date, TypeError, isFinite, ...extra };
  vm.createContext(env);
  vm.runInContext(CORE + '\n;globalThis.__core = houseCore;', env, { filename: 'world-core.js' });
  return { env, core: env.__core };
};

// ------------------------------------------------------------------ world-core
await test('world-core: frozen global, pure, no DOM / storage / network / eval / Math.random', () => {
  assert.match(CORE, /^'use strict';/);
  assert.match(CORE, /\nconst houseCore = /);
  for (const bad of [/localStorage/, /sessionStorage/, /indexedDB/, /\bfetch\s*\(/, /XMLHttpRequest/, /WebSocket/,
    /\beval\s*\(/, /\bFunction\s*\(/, /\bimport\s*\(/, /https?:/, /\bwindow\b/, /\bdocument\b/, /\bgl\./,
    /Math\.random/, /setTimeout/, /setInterval/]) assert.doesNotMatch(CORE, bad, 'forbidden: ' + bad);
  const { core } = loadCore();
  assert.ok(Object.isFrozen(core) && Object.isFrozen(core.clock) && Object.isFrozen(core.rng));
  assert.deepEqual(Object.keys(core).sort(), ['areaOffset', 'clock', 'makeRng', 'rng', 'toLocal', 'toWorld']);
});

// The real area table, cut out of house.js the same way companion-test does.
const WINGS_SRC = HOUSE.match(/const hall = [\s\S]*?\n\}\);\n/)[0];
const areas = (() => {
  const env = { WALL: 13.2 };
  vm.createContext(env);
  vm.runInContext(WINGS_SRC + 'globalThis.__a = [hall, ...wings];', env);
  return env.__a;
})();

await test('areaOffset / toWorld / toLocal: hall is origin, all 10 areas round-trip (day6: + 影院, 网络房 annexes)', () => {
  const { core } = loadCore();
  assert.equal(areas.length, 10);
  assert.deepEqual({ ...core.areaOffset(null) }, { x: 0, z: 0 });
  assert.deepEqual({ ...core.areaOffset(undefined) }, { x: 0, z: 0 });
  assert.deepEqual({ ...core.areaOffset(areas[0]) }, { x: 0, z: 0 });
  for (const a of areas) {
    assert.deepEqual({ ...core.areaOffset(a) }, { x: a.x, z: a.z }, a.name);
    for (let x = -14; x <= 30; x += 1.37) for (let z = -12; z <= 22; z += 1.91) {
      const w = core.toWorld(a, x, z);
      assert.equal(w.x, x + a.x); assert.equal(w.z, z + a.z);   // same arithmetic as house.js
      const l = core.toLocal(a, w.x, w.z);
      assert.ok(Math.abs(l.x - x) < 1e-9 && Math.abs(l.z - z) < 1e-9, `${a.name} ${x},${z}`);
      assert.ok(Object.isFrozen(w) && Object.isFrozen(l));
    }
  }
  // Matches house.js walkHouse: world = local + area, local = world - area.
  const music = areas.find(a => a.name === '音乐室');
  assert.deepEqual({ ...core.toWorld(music, 1, 2) }, { x: 1 - 19, z: 2 - 17 });
  for (const bad of [{}, { x: 1 }, { x: NaN, z: 0 }, { x: '1', z: 0 }, { x: 0, z: Infinity }]) {
    assert.throws(() => core.areaOffset(bad), TypeError);
  }
  // Does not mutate or keep the area object.
  const probe = { x: 3, z: 4 };
  core.toWorld(probe, 1, 1);
  assert.deepEqual(probe, { x: 3, z: 4 });
});

await test('clock: real Date fallback, __houseClock (number / Date / function), setFixedTime priority', () => {
  const { env, core } = loadCore();
  const t0 = Date.now();
  const d = core.clock.now();
  assert.ok(d instanceof env.Date || d instanceof Date);
  assert.ok(Math.abs(d.getTime() - t0) < 5000);
  assert.equal(core.clock.isFixed(), false);
  const fixed = new Date(2026, 11, 13, 22, 5, 0).getTime();
  env.__houseClock = fixed;
  assert.equal(core.clock.now().getTime(), fixed);
  assert.equal(core.clock.hours(), 22);
  assert.equal(core.clock.isFixed(), true);
  env.__houseClock = new Date(fixed + 1000);
  assert.equal(core.clock.now().getTime(), fixed + 1000);
  let calls = 0;
  env.__houseClock = () => (calls++, fixed + 2000);
  assert.equal(core.clock.now().getTime(), fixed + 2000);
  assert.equal(calls, 1);
  env.__houseClock = () => { throw Error('boom'); };
  assert.ok(Math.abs(core.clock.now().getTime() - Date.now()) < 5000, 'throwing hook falls back');
  env.__houseClock = 'not a time';
  assert.ok(Math.abs(core.clock.now().getTime() - Date.now()) < 5000, 'junk hook falls back');
  env.__houseClock = fixed;
  core.clock.setFixedTime(new Date(2026, 11, 13, 7, 0, 0));
  assert.equal(core.clock.hours(), 7, 'setFixedTime wins over __houseClock');
  const a = core.clock.now(), b = core.clock.now();
  assert.notEqual(a, b, 'fresh Date each call');
  a.setFullYear(1999);
  assert.equal(core.clock.now().getFullYear(), 2026, 'callers cannot mutate the clock');
  core.clock.setFixedTime(null);
  assert.equal(core.clock.hours(), 22, 'null clears the fixed time');
  delete env.__houseClock;
  assert.equal(core.clock.isFixed(), false);
  for (const bad of ['x', NaN, Infinity, {}]) assert.throws(() => core.clock.setFixedTime(bad), TypeError);
});

await test('rng: seeded, deterministic, in [0,1), separate from Math.random', () => {
  const { core } = loadCore();
  const seq = r => Array.from({ length: 50 }, () => r.next());
  const a = seq(core.makeRng(42)), b = seq(core.makeRng(42)), c = seq(core.makeRng(43));
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
  for (const v of [...a, ...c]) assert.ok(v >= 0 && v < 1);
  assert.equal(new Set(a).size, 50);
  core.rng.seed(7);
  const s1 = [core.rng.next(), core.rng.range(2, 4), core.rng.int(10)];
  core.rng.seed(7);
  assert.deepEqual([core.rng.next(), core.rng.range(2, 4), core.rng.int(10)], s1);
  assert.ok(s1[1] >= 2 && s1[1] < 4 && Number.isInteger(s1[2]) && s1[2] >= 0 && s1[2] < 10);
  const r0 = core.makeRng(0).next();
  assert.ok(r0 >= 0 && r0 < 1, 'seed 0 still works');
  const before = Math.random;
  core.rng.next();
  assert.equal(Math.random, before);
});

// ------------------------------------------------------------------ room.js in a vm with a GL simulator
// The pre-B0a draw(), kept verbatim as the reference.
const OLD_DRAW = `function draw(m, model, color, tex, glow = 0) {
  gl.bindBuffer(gl.ARRAY_BUFFER, m.buf);
  [['pos', 3, 0], ['normal', 3, 12], ['uv', 2, 24]].forEach(([name, size, off]) => {
    const loc = gl.getAttribLocation(prog, name);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 32, off);
  });
  gl.uniformMatrix4fv(U.model, false, model);
  gl.uniform1f(U.useTex, tex ? 1 : 0);
  gl.uniform1f(U.glow, glow);
  if (tex) gl.bindTexture(gl.TEXTURE_2D, tex);
  else gl.uniform3fv(U.color, color);
  gl.drawArrays(gl.TRIANGLES, 0, m.count);
}`;

// A tiny model of the WebGL state that matters at drawArrays time.
function makeGl() {
  const ATTR = { pos: 0, normal: 1, uv: 2 };
  let buffers = 0, textures = 0;
  const st = { program: null, arrayBuffer: null, texture: null, enabled: new Set(), pointers: {}, uniforms: new Map() };
  const calls = {};
  const count = name => { calls[name] = (calls[name] || 0) + 1; };
  const draws = [];
  const f32 = v => Array.from(Float32Array.from(v));
  const prog = { id: 'prog' };
  const gl = {
    ARRAY_BUFFER: 'ARRAY_BUFFER', TEXTURE_2D: 'TEXTURE_2D', FLOAT: 'FLOAT', TRIANGLES: 'TRIANGLES', RGBA: 'RGBA',
    UNSIGNED_BYTE: 'UB', TEXTURE_MIN_FILTER: 1, LINEAR: 2, TEXTURE_WRAP_S: 3, TEXTURE_WRAP_T: 4, CLAMP_TO_EDGE: 5,
    VERTEX_SHADER: 'VS', FRAGMENT_SHADER: 'FS', COMPILE_STATUS: 'CS', COLOR_BUFFER_BIT: 1, DEPTH_BUFFER_BIT: 2, DEPTH_TEST: 3,
    createProgram: () => prog, createShader: t => ({ t }), shaderSource() {}, compileShader() {},
    getShaderParameter: () => true, getShaderInfoLog: () => '', attachShader() {}, linkProgram() {},
    useProgram: p => { count('useProgram'); st.program = p; },
    getUniformLocation: (p, n) => ({ uniform: n }),
    getAttribLocation: (p, n) => { count('getAttribLocation'); return n in ATTR ? ATTR[n] : -1; },
    enableVertexAttribArray: l => { count('enableVertexAttribArray'); st.enabled.add(l); },
    disableVertexAttribArray: l => { st.enabled.delete(l); },
    vertexAttribPointer: (l, size, type, norm, stride, off) => {
      count('vertexAttribPointer');
      st.pointers[l] = { buf: st.arrayBuffer, size, type, norm, stride, off };
    },
    createBuffer: () => ({ buffer: ++buffers }),
    bindBuffer: (t, b) => { count('bindBuffer'); st.arrayBuffer = b; },
    bufferData() {},
    createTexture: () => ({ texture: ++textures }),
    deleteTexture() {},
    bindTexture: (t, x) => { count('bindTexture'); st.texture = x; },
    texImage2D() {}, texParameteri() {},
    uniformMatrix4fv: (u, t, m) => { count('uniformMatrix4fv'); st.uniforms.set(u.uniform, f32(m)); },
    uniform1f: (u, v) => { count('uniform1f'); st.uniforms.set(u.uniform, f32([v])[0]); },
    uniform3fv: (u, v) => { count('uniform3fv'); st.uniforms.set(u.uniform, f32(v)); },
    drawArrays: (mode, first, n) => {
      count('drawArrays');
      const attrs = {};
      for (const l of [0, 1, 2]) attrs[l] = { on: st.enabled.has(l), ...st.pointers[l] };
      draws.push(JSON.stringify({ program: st.program?.id, attrs, texture: st.texture,
        uniforms: [...st.uniforms.entries()].sort(), mode, first, n }));
    },
    viewport() {}, clearColor() {}, clear() {}, enable() {},
  };
  return { gl, st, calls, draws, prog };
}

function loadRoom({ oldDraw = false, dpr = 1, preset } = {}) {
  const sim = makeGl();
  const ctx2d = new Proxy({}, { get: (t, k) => k in t ? t[k] : () => ({ addColorStop() {} }), set: (t, k, v) => (t[k] = v, true) });
  const el = () => ({ textContent: '', hidden: false, addEventListener() {}, getContext: () => ctx2d });
  const canvas = { width: 0, height: 0, clientWidth: 100, clientHeight: 50, getContext: () => sim.gl };
  const env = {
    Math, Number, Object, Array, Float32Array, JSON, Set, Map, parseInt, isFinite, console,
    performance: { now: () => 0 },
    devicePixelRatio: dpr,
    addEventListener() {},
    document: {
      getElementById: id => id === 'room' ? canvas : el(),
      createElement: () => ({ width: 0, height: 0, getContext: () => ctx2d }),
    },
  };
  env.window = env;
  if (preset) env.__renderConfig = preset;
  vm.createContext(env);
  vm.runInContext(GAMES_SRC, env, { filename: 'games.js' });
  let src = ROOM;
  if (oldDraw) {
    const start = src.indexOf('// opts (reserved');
    const end = src.indexOf('\nconst rgb = ');
    assert.ok(start > 0 && end > start);
    src = src.slice(0, start) + OLD_DRAW + '\n' + src.slice(end);
  }
  vm.runInContext(src + `
;globalThis.__room = { draw, mesh, paint, box, CUBE, QUAD, U, prog, resetGlCache, perfBegin, perfPhase, perfEnd, renderDpr, translate, scale, mul };`,
  env, { filename: 'room.js' });
  return { env, sim, R: env.__room, canvas };
}

await test('room.js: attribute locations looked up once at init, never inside draw()', () => {
  const body = ROOM.slice(ROOM.indexOf('function draw('), ROOM.indexOf('\nconst rgb = '));
  assert.doesNotMatch(body, /getAttribLocation|getUniformLocation|enableVertexAttribArray|useProgram/);
  assert.equal(ROOM.match(/getAttribLocation/g).length, 1);
  assert.match(ROOM, /function draw\(m, model, color, tex, glow = 0, opts\)/);
  assert.match(ROOM, /function resetGlCache\(\)/);
  const { sim, R } = loadRoom();
  const looked = sim.calls.getAttribLocation;
  assert.equal(looked, 3);
  for (let i = 0; i < 20; i++) R.draw(R.CUBE, R.translate(i, 0, 0), [1, 0, 0]);
  assert.equal(sim.calls.getAttribLocation, looked, 'no lookups while drawing');
});

// Random draw stream, including mesh()/paint() creation in between (they rebind
// ARRAY_BUFFER / TEXTURE_2D), textures, repeated colors and glow values.
function script(R, seed, opts = false) {
  let s = seed >>> 0;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const pick = a => a[Math.floor(rnd() * a.length)];
  const extra = R.mesh([[[0, 1, 0], [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]]]]);
  const meshes = [R.CUBE, R.QUAD, extra];
  const tex = [null, null, R.paint(4, 4, () => {}), R.paint(4, 4, () => {})];
  const colors = [[1, 0, 0], [0.2, 0.4, 0.6], [1, 0, 0], Float32Array.of(0.1, 0.2, 0.3), [0.2, 0.4, 0.6]];
  const glows = [0, 0, 1, 0.6, undefined, 0.55];
  for (let i = 0; i < 600; i++) {
    const r = rnd();
    if (r < 0.03) meshes.push(R.mesh([[[0, 0, 1], [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]]]]));
    else if (r < 0.06) tex.push(R.paint(8, 8, () => {}));
    else if (r < 0.08) R.box(rnd(), rnd(), rnd(), 1, 1, 1, '#a0b0c0', pick([0, 1]));
    const m = rnd() < 0.6 ? meshes[0] : pick(meshes);           // long runs of the same mesh
    const t = pick(tex);
    const g = pick(glows);
    const model = R.translate(i, rnd(), -i);
    // opts picked without touching rnd, so both streams stay in step.
    if (opts) R.draw(m, model, pick(colors), t, g, [undefined, {}, { group: 'wall' }, { override: null }][i % 4]);
    else if (g === undefined) R.draw(m, model, pick(colors), t);
    else R.draw(m, model, pick(colors), t, g);
  }
}

await test('room.js: cached draw() leaves identical GL state at every drawArrays (vs pre-B0a draw)', () => {
  for (const seed of [1, 2, 3, 99, 2026]) {
    const a = loadRoom({ oldDraw: true }), b = loadRoom();
    script(a.R, seed);
    script(b.R, seed);
    assert.equal(a.sim.draws.length, b.sim.draws.length);
    for (let i = 0; i < a.sim.draws.length; i++) assert.equal(b.sim.draws[i], a.sim.draws[i], `seed ${seed} draw #${i}`);
    assert.ok(b.sim.calls.bindBuffer < a.sim.calls.bindBuffer, 'fewer buffer binds');
    assert.ok(b.sim.calls.vertexAttribPointer < a.sim.calls.vertexAttribPointer);
    assert.ok(b.sim.calls.uniform1f < a.sim.calls.uniform1f, 'fewer redundant uniforms');
  }
  // opts without override / with group only must not change any state either.
  const a = loadRoom({ oldDraw: true }), b = loadRoom();
  script(a.R, 5);
  script(b.R, 5, true);
  assert.deepEqual(b.sim.draws, a.sim.draws);
});

await test('room.js: resetGlCache() restores program and attributes after outside GL changes', () => {
  const { sim, R, prog } = (() => { const x = loadRoom(); return { ...x, prog: x.R.prog }; })();
  const ref = loadRoom({ oldDraw: true });
  const run = (R, outside, reset) => {
    R.draw(R.CUBE, R.translate(0, 0, 0), [1, 0, 0]);
    outside(R);
    if (reset) R.resetGlCache();
    R.draw(R.CUBE, R.translate(1, 0, 0), [1, 0, 0], null, 0);
  };
  // A future second program: switches program, repoints attribute 0, disables 2, sets uniforms.
  const outside = gl => R2 => {
    gl.useProgram({ id: 'other' });
    gl.bindBuffer(gl.ARRAY_BUFFER, { buffer: 'foreign' });
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
    gl.disableVertexAttribArray(2);
    gl.useProgram(R2.prog);
  };
  run(ref.R, outside(ref.sim.gl), false);
  run(R, outside(sim.gl), true);
  assert.equal(sim.draws[1], ref.sim.draws[1], 'after reset the state equals the uncached draw');
  assert.equal(sim.st.program, prog);
  // And the contract is real: without the reset the cache would keep the foreign pointer.
  const bad = loadRoom();
  run(bad.R, outside(bad.sim.gl), false);
  assert.notEqual(bad.sim.draws[1], ref.sim.draws[1]);
});

await test('room.js: opts.override draws flat color (even over a texture), opts.group is counted', () => {
  const { sim, R, env } = loadRoom();
  const tex = R.paint(4, 4, () => {});
  R.perfBegin();
  R.draw(R.QUAD, R.translate(0, 0, 0), null, tex, 1, { override: [0.5, 0.25, 1], group: 'hint' });
  const st = JSON.parse(sim.draws[0]);
  const u = Object.fromEntries(st.uniforms);
  assert.equal(u.useTex, 0);
  assert.deepEqual(u.color, [0.5, 0.25, 1]);
  assert.equal(u.glow, 1, 'glow still only controls lighting');
  R.draw(R.QUAD, R.translate(0, 0, 0), null, tex, 1);
  const u2 = Object.fromEntries(JSON.parse(sim.draws[1]).uniforms);
  assert.equal(u2.useTex, 1, 'without override the texture is used again');
  R.perfEnd(1);
  assert.equal(JSON.stringify(env.__perf.groups), JSON.stringify({ hint: { draws: 1, tris: 2 } }));
});

await test('__perf: per-frame draws / tris / phases / frameMs, reset each frame, not replaceable', () => {
  const { R, env } = loadRoom();
  const perf = env.__perf;
  assert.deepEqual(Object.keys(perf.phases), ['scene', 'house', 'kid', 'ui']);
  R.perfBegin();
  R.perfPhase('house', () => { R.draw(R.CUBE, R.translate(0, 0, 0), [1, 1, 1]); R.draw(R.QUAD, R.translate(0, 0, 0), [1, 1, 1]); });
  R.perfPhase('kid', () => R.draw(R.CUBE, R.translate(0, 0, 0), [1, 1, 1]));
  R.perfPhase('ui', () => {});
  R.perfEnd(4.5);
  assert.equal(perf.frame, 1);
  assert.equal(perf.draws, 3);
  assert.equal(perf.tris, 12 + 2 + 12);
  assert.equal(perf.frameMs, 4.5);
  assert.deepEqual({ ...perf.phases.house, ms: 0 }, { draws: 2, tris: 14, ms: 0 });
  assert.equal(perf.phases.kid.draws, 1);
  assert.equal(perf.phases.scene.draws, 0);
  const snap = perf.snapshot();
  assert.equal(snap.draws, 3);
  R.perfBegin();
  R.draw(R.QUAD, R.translate(0, 0, 0), [1, 1, 1]);       // default phase is scene
  R.perfEnd(1);
  assert.equal(perf.frame, 2);
  assert.equal(perf.draws, 1);
  assert.equal(perf.phases.scene.draws, 1);
  assert.equal(perf.phases.house.draws, 0, 'counters reset each frame');
  assert.equal(snap.draws, 3, 'snapshots are detached');
  assert.equal(perf.phases.house.draws, 0);
  const desc = Object.getOwnPropertyDescriptor(env, '__perf');
  assert.equal(desc.writable, false);
  assert.equal(desc.configurable, false);
  // A throwing phase still restores the phase and propagates (old loop behaviour).
  R.perfBegin();
  assert.throws(() => R.perfPhase('house', () => { throw Error('x'); }));
  R.draw(R.QUAD, R.translate(0, 0, 0), [1, 1, 1]);
  R.perfEnd(1);
  assert.equal(perf.phases.scene.draws, 1);
});

await test('__perf: groups is prototype-free (__proto__ safe) and everything published is frozen', () => {
  const { R, env } = loadRoom();
  const perf = env.__perf;
  R.perfBegin();
  for (const g of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', '__proto__']) {
    R.draw(R.QUAD, R.translate(0, 0, 0), [1, 1, 1], null, 0, { group: g });
  }
  R.perfEnd(1);
  const groups = perf.groups;
  assert.equal(Object.getPrototypeOf(groups), null);
  assert.deepEqual(Object.keys(groups), ['__proto__', 'constructor', 'toString', 'hasOwnProperty']);
  assert.equal(groups['__proto__'].draws, 2);
  assert.equal(groups['__proto__'].tris, 4);
  assert.equal(groups.constructor.draws, 1);
  assert.equal(groups.toString.draws, 1);
  assert.equal(vm.runInContext('Object.prototype.draws', env), undefined, 'no prototype pollution');
  assert.equal(({}).draws, undefined);
  assert.equal(perf.snapshot().groups.__proto__.draws, 2, 'snapshot keeps __proto__ as data');
  // Read-only contract: the facade, phases, groups and their entries are frozen.
  for (const o of [perf, perf.phases, perf.phases.house, groups, groups.constructor]) assert.ok(Object.isFrozen(o));
  assert.throws(() => { perf.draws = 99; }, TypeError);
  assert.throws(() => { perf.groups = {}; }, TypeError);
  assert.throws(() => { perf.phases.house.draws = 99; }, TypeError);
  assert.throws(() => { groups.constructor.draws = 99; }, TypeError);
  assert.throws(() => { groups.injected = 1; }, TypeError);
  assert.throws(() => { perf.snapshot = null; }, TypeError);
  assert.equal(perf.draws, 5);
  // Frame data is still published every frame, old frames stay intact.
  R.perfBegin();
  R.perfEnd(2);
  assert.equal(perf.frame, 2);
  assert.equal(Object.keys(perf.groups).length, 0);
  assert.equal(groups['__proto__'].draws, 2, 'previous frame object untouched');
  assert.equal(JSON.parse(JSON.stringify(perf)).frame, 2, 'JSON view (used by b0-baseline on old/new) works');
});

// B0b (landed with B1a): the default cap is 2. null / junk still means "no cap".
await test('__renderConfig.maxDpr: 2 by default (B0b), null or junk removes the cap', () => {
  const a = loadRoom({ dpr: 3 });
  assert.deepEqual({ ...a.env.__renderConfig }, { maxDpr: 2 });
  assert.equal(a.R.renderDpr(), 2);
  assert.equal(loadRoom({ dpr: 1 }).R.renderDpr(), 1, 'DPR 1 (b0-baseline) is untouched');
  assert.equal(loadRoom({ dpr: 2, preset: {} }).env.__renderConfig.maxDpr, 2, 'preset without maxDpr gets the default');
  a.env.__renderConfig.maxDpr = 1.5;
  assert.equal(a.R.renderDpr(), 1.5);
  a.env.__renderConfig.maxDpr = 4;
  assert.equal(a.R.renderDpr(), 3);
  for (const junk of [0, -1, NaN, Infinity, '2', undefined, null]) {
    a.env.__renderConfig.maxDpr = junk;
    assert.equal(a.R.renderDpr(), 3);
  }
  const b = loadRoom({ dpr: 2, preset: { maxDpr: 1 } });
  assert.equal(b.R.renderDpr(), 1, 'a preset config object is kept');
  assert.match(ROOM, /const w = Math\.round\(canvas\.clientWidth \* dpr\);/);
  assert.doesNotMatch(ROOM.slice(ROOM.indexOf('function loop(')), /\* devicePixelRatio/);
});

await test('room.js: B0a additions are static-safe', () => {
  for (const bad of [/localStorage/, /sessionStorage/, /indexedDB/, /\bfetch\s*\(/, /XMLHttpRequest/, /WebSocket/,
    /\beval\s*\(/, /\bnew Function\b/, /\bimport\s*\(/, /https?:/]) assert.doesNotMatch(ROOM, bad, 'forbidden: ' + bad);
});

// ------------------------------------------------------------------ clock wiring
function magicEnv(extra = {}) {
  const boxes = [];
  const ctx2d = new Proxy({}, { get: (t, k) => k in t ? t[k] : (k.startsWith('create') ? () => ({ addColorStop() {} }) : () => {}),
    set: (t, k, v) => (t[k] = v, true) });
  const env = {
    console, Math, Number, Array, Object, String, isFinite, Date,
    document: { createElement: () => ({}) }, desk: {},
    world: { id: 1, flowers: 3 }, clock: 10, firstPerson: false, kid: { x: 0, z: 0 }, scene: '花园',
    colors: ['#a44b32', '#327275', '#91633f', '#704e71', '#3a587c', '#b36a31', '#56713d'],
    rooms: ['游戏室', '照片厅', '回忆馆', '日记室', '编程室', '音乐室', '花园'],
    panels: ['p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6'],
    wings: [{ side: -1, row: -10 }, { side: 1, row: 12 }, { side: 0, row: -23 }],
    currentArea: () => ({ x: 0, z: 0 }),
    box: (...a) => boxes.push(a), sign() {}, paint: (w, h, fn) => (fn(ctx2d, w, h), { w, h }),
    changeWorld: () => true, ...extra,
  };
  vm.createContext(env);
  vm.runInContext(MAGIC + '\n;globalThis.__hm = houseMagic;', env, { filename: 'magic.js' });
  const frame = fn => { boxes.length = 0; fn(); return JSON.stringify(boxes); };
  return { env, hm: env.__hm, frame };
}

await test('magic.js: hour from houseCore when loaded, plain Date fallback without it', () => {
  assert.doesNotMatch(MAGIC, /\bwindow\./);
  // No houseCore (exactly the magic-test VM): falls back to new Date().
  const bare = magicEnv();
  const hourNow = new Date().getHours();
  assert.equal(bare.frame(() => bare.hm.garden()), bare.frame(() => bare.hm.garden(hourNow)));
  assert.equal(bare.frame(() => bare.hm.hall()), bare.frame(() => bare.hm.hall(hourNow)));
  // With a fixed houseCore clock.
  const { core } = loadCore();
  core.clock.setFixedTime(new Date(2026, 11, 13, 22, 0, 0));
  const E = magicEnv({ houseCore: core });
  const night = E.frame(() => E.hm.garden(22));
  assert.equal(E.frame(() => E.hm.garden()), night);
  assert.notEqual(E.frame(() => E.hm.garden(12)), night, 'day and night really differ');
  assert.equal(E.frame(() => E.hm.hall()), E.frame(() => E.hm.hall(22)));
  // Explicit hours keep the old meaning, including junk -> 0.
  assert.equal(E.frame(() => E.hm.garden('x')), E.frame(() => E.hm.garden(0)));
});

await test('windows.js: drawWindow(x) without an hour reads houseCore; explicit hours unchanged', () => {
  const { core } = loadCore();
  const run = (hourArg, fixed) => {
    core.clock.setFixedTime(fixed);
    const fills = [], boxes = [];
    const ctx = new Proxy({}, { get: (t, k) => k in t ? t[k] : (k.startsWith('create') ? () => ({ addColorStop: (o, c) => fills.push(c) }) : () => {}),
      set: (t, k, v) => { if (k === 'fillStyle') fills.push(v); t[k] = v; return true; } });
    const env = { Math, Number, Object, houseCore: core, gl: { deleteTexture() {} },
      paint: (w, h, fn) => (fn(ctx, w, h), {}), box: (...a) => boxes.push(a), sign() {},
      matchMedia: () => ({ matches: false }), world: null, clock: 0 };
    vm.createContext(env);
    vm.runInContext(WINDOWS + '\n;globalThis.__w = windowView;', env, { filename: 'windows.js' });
    hourArg === undefined ? env.__w(7) : env.__w(7, hourArg);
    return JSON.stringify([fills, boxes]);
  };
  const at = h => new Date(2026, 11, 13, h, 0, 0);
  assert.equal(run(undefined, at(22)), run(22, at(10)));
  assert.equal(run(undefined, at(10)), run(10, at(22)));
  assert.equal(run(undefined, at(6)), run(6, at(22)));
  assert.notEqual(run(10, null), run(22, null));
});

await test('house.js / home.js read the shared clock; companion-test regex shapes intact', () => {
  // B1a: the draw entries take the sky's fractional hour (houseSky.hourNow reads houseCore.clock).
  assert.match(HOUSE, /houseMagic\.hall\(houseSky\.hourNow\(\)\);/);
  assert.match(HOME, /const hour=houseSky\.hourNow\(\);/);
  assert.doesNotMatch(HOUSE + HOME.slice(0, HOME.indexOf('function readingCorner')), /new Date\(\)\.getHours/);
  assert.ok(HOUSE.match(/function interior\(area,x,z\) \{[\s\S]*?\n\}\n/));
  assert.ok(HOUSE.match(/const hall = [\s\S]*?\n\}\);\n/));
});

await test('index.html: world-core.js loads after games.js and before every user of houseCore', () => {
  const order = [...INDEX.matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1]);
  const at = n => order.indexOf(n);
  assert.equal(order.filter(n => n === 'world-core.js').length, 1);
  assert.ok(at('games.js') < at('world-core.js'));
  for (const user of ['room.js', 'house.js', 'windows.js', 'magic.js', 'home.js']) assert.ok(at('world-core.js') < at(user), user);
});

// ------------------------------------------------------------------ b0-baseline helpers
const B = await import(new URL('./b0-baseline.mjs', import.meta.url).href);

function crc32(buf) {
  let c, crc = ~0;
  for (const b of buf) { c = (crc ^ b) & 255; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; }
  return ~crc >>> 0;
}
function encodePng(width, height, rgba, channels, filterOf) {
  const bpp = channels, stride = width * bpp, rows = [];
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const cur = Buffer.alloc(stride);
    for (let x = 0; x < width; x++) for (let k = 0; k < bpp; k++) cur[x * bpp + k] = rgba[(y * width + x) * 4 + k];
    const f = filterOf(y), out = Buffer.alloc(stride + 1);
    out[0] = f;
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? cur[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
      let p = 0;
      if (f === 1) p = a; else if (f === 2) p = b; else if (f === 3) p = (a + b) >> 1;
      else if (f === 4) { const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c); p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      out[i + 1] = (cur[i] - p) & 255;
    }
    rows.push(out);
    prev = cur;
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = channels === 4 ? 6 : 2;
  const data = zlib.deflateSync(Buffer.concat(rows));
  // Split IDAT in two to exercise multi-chunk input.
  const half = data.length >> 1;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr),
    chunk('IDAT', data.subarray(0, half)), chunk('IDAT', data.subarray(half)), chunk('IEND', Buffer.alloc(0))]);
}

await test('b0-baseline: PNG decoder round-trips RGBA and RGB with all 5 filters', () => {
  const w = 23, h = 17, rgba = new Uint8Array(w * h * 4);
  let s = 9;
  for (let i = 0; i < rgba.length; i++) rgba[i] = (s = (s * 1103515245 + 12345) >>> 0) >>> 24;
  const decoded = B.decodePng(encodePng(w, h, rgba, 4, y => y % 5));
  assert.equal(decoded.width, w); assert.equal(decoded.height, h);
  assert.deepEqual(Buffer.from(decoded.rgba), Buffer.from(rgba));
  const rgb = B.decodePng(encodePng(w, h, rgba, 3, y => (y * 3) % 5));
  for (let i = 0; i < w * h; i++) {
    for (let k = 0; k < 3; k++) assert.equal(rgb.rgba[i * 4 + k], rgba[i * 4 + k]);
    assert.equal(rgb.rgba[i * 4 + 3], 255);
  }
  assert.throws(() => B.decodePng(Buffer.from('nope')));
});

await test('b0-baseline: compare counts differing pixels and max channel delta', () => {
  const img = (w, h, fill) => ({ width: w, height: h, rgba: new Uint8Array(w * h * 4).fill(fill) });
  const a = img(4, 3, 10), b = img(4, 3, 10);
  assert.deepEqual(B.comparePixels(a, b), { sameSize: true, diffPixels: 0, maxChannelDiff: 0 });
  b.rgba[0] = 11; b.rgba[5] = 30; b.rgba[6] = 0; b.rgba[47] = 9;
  assert.deepEqual(B.comparePixels(a, b), { sameSize: true, diffPixels: 3, maxChannelDiff: 20 });
  assert.equal(B.comparePixels(a, img(3, 4, 10)).sameSize, false);
  assert.ok(B.comparePixels(a, img(3, 4, 10)).diffPixels > 0);
});

await test('b0-baseline: 24-shot matrix covers 3 viewports, hall x3 and 7 rooms in both views', () => {
  const shots = B.shotMatrix();
  assert.ok(shots.length >= 20 && shots.length <= 24, String(shots.length));
  assert.equal(new Set(shots.map(s => s.name)).size, shots.length);
  const sizes = new Set(shots.map(s => `${s.viewport.width}x${s.viewport.height}`));
  assert.deepEqual([...sizes].sort(), ['1280x850', '390x844', '844x390']);
  const desk = shots.filter(s => s.viewport.id === 'desktop');
  for (const fp of [false, true]) {
    assert.equal(desk.filter(s => s.room === '大厅' && s.firstPerson === fp).length, 3);
    for (const r of ['游戏室', '照片厅', '回忆馆', '日记室', '编程室', '音乐室', '花园']) {
      assert.equal(desk.filter(s => s.room === r && s.firstPerson === fp).length, 1, r + fp);
    }
  }
  for (const vp of ['portrait', 'landscape']) {
    const v = shots.filter(s => s.viewport.id === vp);
    assert.deepEqual(v.map(s => s.firstPerson).sort(), [false, true]);
  }
});

await test('b0-baseline: injected script fixes Date, seeds Math.random, steps frames manually', () => {
  const src = B.injectedSource(B.FIXED);
  const make = () => {
    const env = { Math: Object.create(Math), performance: { now: () => 123 }, document: { documentElement: null },
      addEventListener() {}, Map };
    env.Date = class extends Date {};
    vm.createContext(env);
    vm.runInContext('globalThis.Date = Date;' + src, env);
    return env;
  };
  // Note: Date/Math come from the vm realm; compare by value.
  const env = make();
  const d = vm.runInContext('new Date()', env);
  const expect = new Date(...B.FIXED.local);
  assert.equal(d.getTime(), expect.getTime(), 'fixed local 2026-12-13 10:30:00');
  assert.equal(vm.runInContext('Date.now()', env), expect.getTime());
  assert.equal(vm.runInContext('new Date(5).getTime()', env), 5);
  const r1 = vm.runInContext('[Math.random(), Math.random(), Math.random()]', env);
  const r2 = vm.runInContext('[Math.random(), Math.random(), Math.random()]', make());
  assert.equal(JSON.stringify(r1), JSON.stringify(r2));
  assert.equal(new Set(r1).size, 3);
  assert.equal(vm.runInContext('performance.now()', env), 0);
  const seen = vm.runInContext(`const seen = []; requestAnimationFrame(t => { seen.push(t); requestAnimationFrame(t2 => seen.push(t2)); });
    __b0.step(2, 10); seen`, env);
  assert.equal(JSON.stringify(seen), '[10,20]');
  assert.equal(vm.runInContext('Date.now() - ' + expect.getTime(), env), 20, 'Date follows virtual time');
  assert.equal(vm.runInContext('performance.now()', env), 20);
});

await test('b0-baseline: works on pre-B0a HEAD (only old globals), local-only network', () => {
  // The page-side expressions must not need anything B0a added.
  for (const name of ['houseCore', 'resetGlCache', '__renderConfig', 'perfBegin']) {
    assert.doesNotMatch(BASELINE, new RegExp('\\b' + name + '\\b'), name);
  }
  assert.match(BASELINE, /typeof __perf!=='undefined'/, '__perf is optional');
  for (const url of BASELINE.match(/https?:\/\/[^\s'"`]+/g) || []) assert.match(url, /^http:\/\/127\.0\.0\.1:/, url);
  for (const bad of [/\beval\s*\(/, /\bnew Function\b/]) assert.doesNotMatch(BASELINE, bad);
  assert.match(BASELINE, /addScriptToEvaluateOnNewDocument/);
  assert.match(BASELINE, /deviceScaleFactor: 1/);
  assert.match(BASELINE, /user-data-dir=/);
});

// A complete fake baseline: valid manifest + the 24 shotMatrix() PNGs (4x3 each).
function fakeBaseline(edit = () => {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'b0a-test-baseline-'));
  const shots = B.shotMatrix();
  const m = {
    tool: 'b0-baseline', version: B.MANIFEST_VERSION, createdReal: 'x', fixed: B.FIXED,
    chrome: 'HeadlessChrome/140.0.0.0', gl: 'swiftshader', errors: [],
    shots: shots.map(s => ({ name: s.name, file: s.name + '.png', viewport: s.viewport, room: s.room,
      firstPerson: s.firstPerson, dpr: 1, perf: null })),
  };
  const pix = new Uint8Array(4 * 3 * 4).fill(200);
  const files = Object.fromEntries(shots.map(s => [s.name + '.png', encodePng(4, 3, pix, 4, () => 0)]));
  const write = { manifest: JSON.stringify(m) };
  if (edit) edit({ m, files, pix, write, dir });
  for (const [f, buf] of Object.entries(files)) if (buf) fs.writeFileSync(path.join(dir, f), buf);
  if (write.manifest !== null) fs.writeFileSync(path.join(dir, 'manifest.json'), write.manifest === undefined ? JSON.stringify(m) : write.manifest);
  return dir;
}
async function runCompare(editBefore, editAfter) {
  const a = fakeBaseline(editBefore), b = fakeBaseline(editAfter);
  const out = [];
  const log = { log: s => out.push(s), error: s => out.push(s) };
  try { return { code: await B.compare(a, b, log), out: out.join('\n') }; }
  finally { fs.rmSync(a, { recursive: true, force: true }); fs.rmSync(b, { recursive: true, force: true }); }
}
// Every edit must lead to "not comparable" (exit 1) and must not print PASS.
const rejects = async (why, editBefore, editAfter, expect) => {
  const r = await runCompare(editBefore, editAfter);
  assert.equal(r.code, 1, why + '\n' + r.out);
  assert.doesNotMatch(r.out, /PASS/, why);
  if (expect) assert.match(r.out, expect, why + '\n' + r.out);
};
const reManifest = fn => x => { fn(x.m); x.write.manifest = JSON.stringify(x.m); };

await test('b0-baseline compare: complete identical pair passes, a 1-pixel diff fails', async () => {
  const ok = await runCompare();
  assert.equal(ok.code, 0, ok.out);
  assert.match(ok.out, /PASS: 24\/24/);
  const diff = await runCompare(null, x => { const p = Uint8Array.from(x.pix); p[0] = 1; x.files['desktop-room3-1p.png'] = encodePng(4, 3, p, 4, () => 0); });
  assert.equal(diff.code, 1);
  assert.match(diff.out, /FAIL: 1\/24 images differ/);
});

await test('b0-baseline compare: rejects missing / leftover PNGs and truncated captures', async () => {
  await rejects('missing PNG in after', null, x => { x.files['portrait-room0-1p.png'] = null; }, /INVALID after: missing PNG: portrait-room0-1p\.png/);
  await rejects('missing PNG in before', x => { x.files['desktop-hall-mid-3p.png'] = null; }, null, /INVALID before: missing PNG/);
  await rejects('leftover PNG', null, x => { x.files['old-run.png'] = x.files['desktop-hall-mid-3p.png']; }, /unexpected PNG.*old-run\.png/);
  await rejects('leftover PNG (upper-case ext)', x => { x.files['stale.PNG'] = x.files['desktop-hall-mid-3p.png']; }, null, /stale\.PNG/);
  // The reported false pass: both captures died after the first shot.
  const firstOnly = x => {
    for (const f of Object.keys(x.files)) if (f !== x.m.shots[0].file) x.files[f] = null;
    x.m.shots.length = 1; x.write.manifest = JSON.stringify(x.m);
  };
  await rejects('both sides truncated to 1 shot', firstOnly, firstOnly, /manifest lists 1\/24 shots/);
  await rejects('manifest shot list truncated, PNGs complete', reManifest(m => m.shots.pop()), null, /23\/24/);
  await rejects('manifest shots reordered', reManifest(m => m.shots.reverse()), null, /expected/);
});

await test('b0-baseline compare: rejects missing, broken or error-carrying manifests', async () => {
  await rejects('manifest missing', null, x => { x.write.manifest = null; }, /manifest\.json missing/);
  await rejects('manifest unparseable', x => { x.write.manifest = '{"tool":'; }, null, /unparseable/);
  await rejects('manifest not an object', x => { x.write.manifest = '[]'; }, null, /not an object/);
  await rejects('errors non-empty', null, reManifest(m => m.errors.push('dialog alert: 无法打开房间')), /capture error.*无法打开房间/);
  await rejects('errors absent', reManifest(m => { delete m.errors; }), null, /errors list missing/);
  await rejects('old manifest version', reManifest(m => { m.version = 1; }), reManifest(m => { m.version = 1; }), /recapture/);
  await rejects('foreign tool', reManifest(m => { m.tool = 'other'; }), null, /tool/);
});

await test('b0-baseline compare: rejects differing fixed inputs, backend, Chrome or viewports', async () => {
  const fixed = { ...B.FIXED, seed: 1 };
  await rejects('fixed differs on one side', null, reManifest(m => { m.fixed = fixed; }), /fixed inputs differ/);
  await rejects('fixed differs on both sides', reManifest(m => { m.fixed = fixed; }), reManifest(m => { m.fixed = fixed; }), /fixed inputs differ/);
  await rejects('backend differs', null, reManifest(m => { m.gl = 'gpu'; }), /MISMATCH: gl differs/);
  await rejects('unknown backend', reManifest(m => { m.gl = 'metal'; }), reManifest(m => { m.gl = 'metal'; }), /unknown GL backend/);
  await rejects('chrome differs', null, reManifest(m => { m.chrome = 'HeadlessChrome/141.0.0.0'; }), /MISMATCH: chrome differs/);
  await rejects('chrome unknown', reManifest(m => { m.chrome = null; }), null, /Chrome version not recorded/);
  await rejects('viewport differs', null, reManifest(m => { m.shots[22].viewport = { id: 'landscape', width: 845, height: 390 }; }), /viewport/);
  await rejects('dpr differs', null, reManifest(m => { m.shots[0].dpr = 2; }), /devicePixelRatio 2/);
  await rejects('view differs', reManifest(m => { m.shots[3].firstPerson = false; }), null, /room\/view/);
  const cli = spawnSync(process.execPath, ['tools/b0-baseline.mjs', 'compare', os.tmpdir() + '/b0a-none-a', os.tmpdir() + '/b0a-none-b'],
    { cwd: fileURLToPath(new URL('..', import.meta.url)), encoding: 'utf8' });
  assert.equal(cli.status, 1, 'CLI exits non-zero on unreadable baselines');
});

await test('b0-baseline capture: refuses a non-empty dir, fails on dialogs, asserts the room per shot', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'b0a-test-capture-'));
  fs.writeFileSync(path.join(dir, 'desktop-hall-mid-3p.png'), 'stale');
  try {
    // Returns before Chrome is ever started.
    const r = spawnSync(process.execPath, ['tools/b0-baseline.mjs', 'capture', dir],
      { cwd: fileURLToPath(new URL('..', import.meta.url)), encoding: 'utf8', env: { ...process.env, CHROME: '/nonexistent' } });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /empty output directory/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  const dialog = BASELINE.slice(BASELINE.indexOf("'Page.javascriptDialogOpening'"));
  assert.match(dialog.slice(0, 300), /errors\.push\(`dialog/, 'dialogs are recorded as errors');
  assert.match(BASELINE, /where\.scene !== where\.expectScene/);
  assert.match(BASELINE, /currentArea\(\)/);
  assert.match(BASELINE, /where\.firstPerson !== shot\.firstPerson/);
  assert.match(BASELINE, /if \(errors\.length\) throw Error\(`aborting at/);
  // Room check happens before the screenshot.
  assert.ok(BASELINE.indexOf('where.expectScene') < BASELINE.indexOf("send('Page.captureScreenshot'"));
});

// ------------------------------------------------------------------ the existing suites still pass
await test('existing Node tests all pass', () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  for (const t of ['starcatch-test.mjs', 'gameroom-test.mjs', 'companion-test.mjs', 'magic-test.mjs', 'plotter-check.mjs']) {
    const r = spawnSync(process.execPath, ['tools/' + t], { cwd: root, encoding: 'utf8', timeout: 120000 });
    assert.equal(r.status, 0, `${t} failed:\n${(r.stdout || '').slice(-1500)}\n${(r.stderr || '').slice(-1500)}`);
  }
});

console.log(`b0a-test: ${passed} passed`);
