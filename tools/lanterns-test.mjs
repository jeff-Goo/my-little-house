import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = rel => readFileSync(join(root, rel), 'utf8');
const get = (ctx, expr) => vm.runInContext(expr, ctx);

function runBare(files, extra = {}) {
  const ctx = vm.createContext({
    Math, Number, Object, Array, Set, Map, Float32Array, Float64Array, Int32Array, JSON,
    Date, RegExp, Error, TypeError, RangeError, isFinite, isNaN,
    performance: { now: () => 0 },
    console,
    ...extra,
  });
  ctx.globalThis = ctx;
  for (const rel of files) vm.runInContext(read(rel), ctx, { filename: rel });
  return ctx;
}

test('1. Bare VM safety, frozen API, zero raw GL / storage / network / innerHTML', () => {
  const src = read('arcade/lanterns.js');
  assert.doesNotMatch(src, /innerHTML|localStorage|sessionStorage|fetch\s*\(|WebSocket|eval\s*\(/, 'no XSS/storage/network/eval');
  assert.doesNotMatch(src, /\bgl\.(bindBuffer|vertexAttribPointer|drawArrays|bufferData|bufferSubData)\b/, 'no raw GL calls in lanterns.js');

  const ctx = runBare(['arcade/lanterns.js']);
  const L = get(ctx, 'houseLanterns');
  assert.equal(Object.isFrozen(L), true, 'frozen global API');
  assert.equal(L.draw(), 0);
  assert.equal(L.action(), null);
  assert.equal(L.pick({}, [], {}), null);
  assert.equal(L.openDesk(), false);
  assert.equal(L.release(), false);
});

test('2. sanitizeList & localDateString: Unicode 60 code points, real calendar dates, no silent truncation past 24', () => {
  const ctx = runBare(['arcade/lanterns.js']);
  const L = get(ctx, 'houseLanterns');

  // Local calendar date formatting (no UTC shift)
  assert.equal(L.localDateString(new Date(2026, 0, 5, 0, 15, 0)), '2026-01-05');
  assert.equal(L.localDateString(new Date(2026, 11, 31, 23, 55, 0)), '2026-12-31');

  const emoji70 = '🏮'.repeat(70);
  const raw = [
    { id: 'wish_1', text: '  hello   world \n ', color: 'rose', made: 1000, openOn: '2026-02-30' }, // invalid Feb 30 -> omitted
    { id: 'wish_1', text: 'duplicate id dropped', color: 'gold', made: 1001 },
    { id: 'BAD ID!', text: 'invalid id dropped', color: 'gold', made: 1002 },
    { id: 'wish_2', text: emoji70, color: 'toString', made: 2000, openOn: '2028-02-29' }, // leap year valid! color -> gold
    { id: 'wish_3', text: '   ', color: 'sky', made: 3000 }, // empty text dropped
    null,
    42,
  ];
  const clean = L.sanitizeList(raw);
  assert.equal(clean.length, 2);
  assert.equal(clean[0].id, 'wish_1');
  assert.equal(clean[0].text, 'hello world');
  assert.equal(clean[0].color, 'rose');
  assert.equal(clean[0].openOn, undefined, 'invalid Feb 30 rejected');

  assert.equal(clean[1].id, 'wish_2');
  assert.equal(Array.from(clean[1].text).length, 60, '60 Unicode code points without splitting surrogate pairs');
  assert.equal(clean[1].color, 'gold', 'unknown/proto color falls back to gold');
  assert.equal(clean[1].openOn, '2028-02-29', 'valid leap day preserved');
  assert.equal(L.isDueToday(clean[1], '2028-02-29'), true);
  assert.equal(L.isDueToday(clean[1], '2028-02-28'), false);

  // Never silently truncates > 24 valid entries
  const thirty = Array.from({ length: 30 }, (_, i) => ({ id: `w_${i}`, text: `心愿 ${i}`, color: 'sky', made: i + 1 }));
  assert.equal(L.sanitizeList(thirty).length, 30, 'sanitizer preserves all 30 valid entries without silent deletion');
});

test('3. Day/dusk/night slots, anniversary greeting, stand collider, and <= 10 draws/frame with 24 lanterns', () => {
  const roomSrc = read('arcade/room.js');
  const slice = (a, b) => {
    const i = roomSrc.indexOf(a), j = roomSrc.indexOf(b, i);
    assert.ok(i >= 0 && j > i, `slice ${a}`);
    return roomSrc.slice(i, j);
  };
  let draws = 0, lights = 0, subCalls = 0, fullCalls = 0;
  const gl = {
    ARRAY_BUFFER: 1, STATIC_DRAW: 2, DYNAMIC_DRAW: 3,
    createBuffer: () => ({}),
    bindBuffer() {},
    bufferData() { fullCalls++; },
    bufferSubData() { subCalls++; },
    drawArrays() {},
  };
  const harness = slice('const mul =', '// The pre-B1a') +
    slice('const A = 0.5', 'const CUBE =') +
    slice('const rgb =', 'const box =') +
    slice('// Static scenery shares', 'const anisotropy') + `
    const glCache = { mesh: 1 };
    let silhouetteColor = null, structureLog = null, cutawayState = null, activeGroup = null, lightsMuted = false;
    function emit(b, m, c, t, g, group) { globalThis.__draws++; globalThis.__groups.add(group); }
    function addLight(m, model, color, alpha, group) { globalThis.__lights++; globalThis.__groups.add(group); return true; }
    let scene = '大厅', kid = { x: -2.0, y: -1.2, z: 36.2, face: 0, level: 0 }, clock = 0, hourV = 12, red = false;
    let menuOpen = false, playing = false, switching = false, shown = -1, firstPerson = false;
    const inRoom = () => false, reducedMotion = () => red, houseSky = { hourNow: () => hourV };
    const houseCore = { now: () => new Date(2026, 11, 17, 12, 0, 0) };
    const kidLocalY = () => kid.y;
    let world = { id: 'w1', lanterns: [] };
    const changeWorld = fn => { const patch = typeof fn === 'function' ? fn(world) : fn; world = { ...world, ...patch }; return true; };
    const desk = { open: false, close() { this.open = false; } };
  `;
  const ctx = runBare([], { gl, __draws: 0, __lights: 0, __groups: new Set() });
  vm.runInContext(harness + read('arcade/town-kit.js') + read('arcade/town-landmarks.js') + read('arcade/town-plan.js') + read('arcade/town.js') + read('arcade/lanterns.js'), ctx);
  const run = s => vm.runInContext(s, ctx);

  // Stand collider registered in town.blocks()
  assert.equal(run('houseTown.blocks(-2.9, 36.5)'), true, 'wish stand blocks walking into its post');
  assert.equal(run('houseTown.blocks(-1.8, 36.5)'), false, 'clear path beside wish stand');

  // Action resolver near stand
  assert.equal(run('houseLanterns.action()?.kind'), 'stand');

  // Worst-case draw count across 0..24 lanterns in day, dusk, and night (with due-today lanterns)
  let worst = 0;
  for (const h of [12, 18.2, 23]) {
    for (const n of [0, 1, 24, 30]) {
      run(`
        hourV = ${h};
        world.lanterns = Array.from({ length: ${n} }, (_, i) => ({
          id: 'w_' + i, text: '愿望 ' + i, color: ['gold','rose','jade','sky'][i % 4],
          made: 1000 + i, openOn: i === 0 ? '2026-12-17' : undefined
        }));
        __draws = 0; __lights = 0; __groups.clear();
      `);
      const d = run('houseLanterns.draw()');
      assert.equal(d, get(ctx, '__draws') + get(ctx, '__lights'));
      worst = Math.max(worst, d);
      assert.ok(d <= 10, `draws <= 10 at hour=${h}, n=${n} (got ${d})`);
      assert.equal(get(ctx, '__groups').has('town'), false, 'never inflates groups.town');
    }
  }
  assert.ok(subCalls > 0, 'dynamic VBO reuses buffer via bufferSubData');

  // Anniversary lantern waits by the front steps and is interactive
  run(`kid.x = 0; kid.z = 22.8; kid.level = 0;`);
  assert.equal(run('houseLanterns.action()?.kind'), 'read', 'due-today lantern offers read action near steps');
});
