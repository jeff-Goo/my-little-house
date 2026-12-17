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
    Math, Number, Object, Array, Set, Map, Float32Array, Int32Array, JSON,
    Date, RegExp, Error, TypeError, RangeError, isFinite, isNaN,
    performance: { now: () => 0 },
    console,
    ...extra,
  });
  ctx.globalThis = ctx;
  for (const rel of files) vm.runInContext(read(rel), ctx, { filename: rel });
  return ctx;
}

function makeHouseCtx(extra = {}) {
  const promptEl = { textContent: '' };
  const ctx = runBare(
    ['arcade/world-core.js', 'arcade/house-levels.js', 'arcade/entry-door.js', 'arcade/cinema-foyer.js', 'arcade/media-rooms.js', 'arcade/colliders.js', 'arcade/house.js'],
    {
      WALL: 12, BACK: -10, GZ: -5, EASEL: { x: 0, z: -2 },
      scenes: ['大厅', '音乐室', '日记室', '游戏室', '网络房', '影院', '照片厅', '回忆馆', '编程室', '花园'],
      scene: '大厅',
      kid: { x: 0, y: 0, z: 0, face: 0, level: 0 },
      destination: null,
      near: null,
      focus: null,
      firstPerson: true,
      prompt_: promptEl,
      clamp: (v, lo, hi) => Math.max(lo, Math.min(hi, v)),
      mix: (a, b, t) => a + (b - a) * t,
      inRoom: () => false,
      inReadingCorner: () => false,
      machineBlocks: () => false,
      galleryEnd: () => 24,
      houseNet: { canEnterRoom: () => true, notifyRoomLocked: () => { ctx.__lockedCount++; } },
      __lockedCount: 0,
      ...extra,
    }
  );
  return ctx;
}

test('1. Cinema foyer curtains: solid when shut, bi-parting auto-open, hall welcome, anti-pinch, escape, snapOpenAt', () => {
  const ctx = runBare(['arcade/cinema-foyer.js']);
  const F = get(ctx, 'cinemaFoyer');

  // Stateless walkable preserved
  assert.equal(F.walkable(6.5, 4.8), true);
  assert.equal(F.walkable(11.0, 0), true);
  assert.equal(F.walkable(6.5, 0), false);

  F.reset(0);
  assert.equal(F.passHalf('vestibule'), 0, 'shut vestibule curtain has 0 passHalf');
  assert.equal(F.passHalf('aisle'), 0, 'shut aisle curtain has 0 passHalf');
  assert.equal(F.blocked(10.5, 0, 9.7, 0), true, 'shut vestibule curtain blocks entry');
  assert.equal(F.blocked(10.2, 0, 9.0, 0), true, 'shut vestibule curtain blocks crossing');
  assert.equal(F.blocked(7.3, 4.9, 6.4, 4.9), true, 'shut aisle curtain blocks crossing');

  // Hall-side visitor just outside open cinema door (x_local = 12.6) wakes vestibule curtain
  for (let i = 0; i < 12; i++) F.update(0.05, [{ x: 12.6, z: 0 }]);
  assert.ok(F.state().vestibule.open >= 0.99, 'vestibule curtain opens for hall-side approach');
  assert.ok(F.passHalf('vestibule') >= 1.25, `wide open vestibule passHalf (${F.passHalf('vestibule')})`);
  assert.equal(F.blocked(10.2, 0, 9.0, 0), false, 'open vestibule curtain allows walking through');
  assert.equal(F.state().aisle.open, 0, 'aisle curtain stays closed when nobody is near it');

  // Escape step: standing near side jamb (z = 1.35) stepping outward away from x=9.6 is never trapped
  assert.equal(F.blocked(9.8, 1.35, 9.95, 1.35), false, 'stepping away from curtain plane is never blocked');

  // Leave -> holds 1.0s then starts closing -> step into safety zone triggers anti-pinch reversal
  for (let i = 0; i < 22; i++) F.update(0.05, []);
  assert.equal(F.state().vestibule.want, false, 'begins closing after hold');
  F.update(0.15, []);
  assert.ok(F.state().vestibule.open > 0 && F.state().vestibule.open < 1, 'mid-close');
  F.update(0.05, [{ x: 9.8, z: 0 }]);
  assert.equal(F.state().vestibule.want, true, 'anti-pinch reverses closing curtain');
  assert.equal(F.state().vestibule.reversals, 1, 'reversals increments');

  // Aisle curtain opens on approach and allows rear aisle passage
  for (let i = 0; i < 12; i++) F.update(0.05, [{ x: 7.5, z: 4.9 }]);
  assert.ok(F.state().aisle.open >= 0.99);
  assert.ok(F.passHalf('aisle') >= 0.40);
  assert.equal(F.blocked(7.3, 4.9, 6.4, 4.9), false, 'open aisle curtain allows entry into theatre');

  // snapOpenAt wakes closed curtain immediately
  F.reset(0);
  F.snapOpenAt(9.6, 0);
  assert.equal(F.state().vestibule.open, 1);
  assert.equal(F.state().aisle.open, 0);

  // Defensive non-positive dt and bad people entries
  F.update(-1, [null, { x: NaN, z: 0 }]);
  assert.ok(Number.isFinite(F.state().vestibule.open));
});

test('2. Room doors: bidirectional auto-open, anti-pinch, auto-close, manual override, locked annex, and escape step', () => {
  const ctx = makeHouseCtx();
  vm.runInContext('resetDoors();', ctx);

  // Move kid near 游戏室 (west, row 0, door at x=-7, z=0) -> auto-opens
  vm.runInContext('scene = "大厅"; kid.x = -5.2; kid.z = 0; kid.level = 0;', ctx);
  for (let i = 0; i < 12; i++) vm.runInContext('updateDoors(0.05);', ctx);
  const gameDoor = get(ctx, 'wings.find(r => r.name === "游戏室")');
  assert.equal(gameDoor.open, true);
  assert.ok(gameDoor.angle > 1.55, '游戏室 door auto-opened fully');

  // Walk smoothly into 游戏室 through the auto-opened sliding door
  for (let i = 0; i < 15; i++) vm.runInContext('walkHouse(-0.2, 0); updateDoors(0.05);', ctx);
  assert.equal(get(ctx, 'scene'), '游戏室', 'crossed smoothly into 游戏室');

  // Walk deep inside 游戏室 away from doorway -> auto-closes after hold
  vm.runInContext('kid.x = 0; kid.z = 0;', ctx);
  for (let i = 0; i < 32; i++) vm.runInContext('updateDoors(0.05);', ctx);
  assert.equal(gameDoor.open, false);
  assert.equal(gameDoor.angle, 0, 'auto-closed after walking away');

  // Manual toggleDoor closes an open door while standing near it, and stepping away is never blocked
  vm.runInContext('scene = "大厅"; kid.x = -6.52; kid.z = 0; kid.level = 0;', ctx);
  for (let i = 0; i < 12; i++) vm.runInContext('updateDoors(0.05);', ctx);
  assert.equal(gameDoor.open, true);
  vm.runInContext('toggleDoor(wings.find(r => r.name === "游戏室"));', ctx);
  assert.equal(gameDoor.open, false);
  assert.equal(gameDoor.manual, 'closed');
  for (let i = 0; i < 12; i++) vm.runInContext('updateDoors(0.05);', ctx);
  assert.equal(gameDoor.angle, 0, 'manual close completes cleanly');
  const beforeX = get(ctx, 'kid.x');
  vm.runInContext('walkHouse(0.2, 0);', ctx);
  assert.ok(get(ctx, 'kid.x') > beforeX, 'stepping away from manually closed door is never trapped');

  // Anti-pinch: when closing automatically, stepping into safety zone reverses immediately
  vm.runInContext('resetDoors(); scene = "大厅"; kid.x = -5.0; kid.z = 0;', ctx);
  for (let i = 0; i < 12; i++) vm.runInContext('updateDoors(0.05);', ctx);
  vm.runInContext('kid.x = 0; kid.z = 0;', ctx);
  for (let i = 0; i < 21; i++) vm.runInContext('updateDoors(0.05);', ctx); // hold elapsed + mid-close
  assert.equal(gameDoor.open, false);
  assert.ok(gameDoor.angle > 0 && gameDoor.angle < Math.PI / 2, 'mid-close');
  vm.runInContext('kid.x = -6.3; kid.z = 0; updateDoors(0.05);', ctx);
  assert.equal(gameDoor.open, true, 'anti-pinch reverses closing room door');
  assert.equal(gameDoor.reversals, 1);

  // Locked annex (网络房): never auto-opens, never spams notifyRoomLocked, clears destination on blocked walk
  const lockedCtx = makeHouseCtx({
    houseNet: { canEnterRoom: name => name !== '网络房', notifyRoomLocked: () => { lockedCtx.__lockedCount++; } },
  });
  vm.runInContext('resetDoors(); scene = "大厅"; kid.x = 6.3; kid.z = 0; destination = { x: 8, z: 0 };', lockedCtx);
  for (let i = 0; i < 10; i++) vm.runInContext('updateDoors(0.05);', lockedCtx);
  const webDoor = get(lockedCtx, 'wings.find(r => r.name === "网络房")');
  assert.equal(webDoor.open, false, 'locked annex never auto-opens');
  assert.equal(webDoor.angle, 0);
  assert.equal(get(lockedCtx, '__lockedCount'), 0, 'no per-frame lock spam');
  vm.runInContext('walkHouse(0.3, 0);', lockedCtx);
  assert.equal(get(lockedCtx, 'destination'), null, 'walking into locked annex clears destination');
});

test('3. Colliders: sliding door AABBs stay strictly within |u| <= 1.60 and match entrance() at every angle', () => {
  const ctx = runBare(['arcade/colliders.js']);
  const C = get(ctx, 'houseColliders');

  // colliders.js splits vertical walls at y = 0.45 into base (0..0.45) and upper (0.45..3.86)
  const closed = C.buildLayout({ doorAngles: { game: 0 } }).boxes.filter(b => b.door === 'game' && b.layer === 'upper');
  const closedLeaves = closed.filter(b => Math.abs((b.max.z - b.min.z) - 1.60) < 0.02 && Math.abs(b.max.y - 3.86) < 0.02);
  assert.equal(closedLeaves.length, 2, 'angle=0 emits two flush 1.60 x 3.86 closed sliding leaves matching entrance()');
  assert.ok(Math.abs(closedLeaves[0].min.z - (-1.6)) < 1e-3 && Math.abs(closedLeaves[0].max.z) < 1e-3, 'left leaf spans [-1.6, 0]');
  assert.ok(Math.abs(closedLeaves[1].min.z) < 1e-3 && Math.abs(closedLeaves[1].max.z - 1.6) < 1e-3, 'right leaf spans [0, +1.6]');

  const mid = C.buildLayout({ doorAngles: { game: Math.PI / 4 } }).boxes.filter(b => b.door === 'game' && b.layer === 'upper');
  // Mid-open leaves sit strictly inside z in [-1.60, +1.60] (row 0)
  const midLeaves = mid.filter(b => Math.abs(b.max.y - 3.86) < 0.02);
  assert.equal(midLeaves.length, 2, 'mid-open emits two separate sliding leaf AABBs');
  for (const b of midLeaves) {
    assert.ok(b.min.z >= -1.601 && b.max.z <= 1.601, `mid leaf stays inside jambs: [${b.min.z}, ${b.max.z}]`);
  }
  assert.ok(midLeaves[0].max.z < 0 && midLeaves[1].min.z > 0, 'clear center gap between left and right sliding leaves');

  const open = C.buildLayout({ doorAngles: { game: Math.PI / 2 } }).boxes.filter(b => b.door === 'game' && b.layer === 'upper');
  const openLeaves = open.filter(b => Math.abs(b.max.y - 3.86) < 0.02);
  for (const b of openLeaves) {
    assert.ok(b.min.z >= -1.601 && b.max.z <= 1.601, `open leaf reveal stays inside jambs: [${b.min.z}, ${b.max.z}]`);
    assert.ok(Math.abs(b.min.z) > 1.4 || Math.abs(b.max.z) > 1.4, 'center doorway completely unobstructed');
  }
});
