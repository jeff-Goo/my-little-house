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

test('1. Mouse-look stays locked across room transitions & switching; #lookDot is 5px emerald with 20s idle fade', () => {
  const home = read('arcade/home.js');
  const html = read('arcade/index.html');
  assert.doesNotMatch(home, /scene\s*!==\s*lockScene/, 'must not unlock when crossing into another scene');
  assert.match(home, /cursorNeeded\s*=\s*\(\)\s*=>/, 'separates cursorNeeded() from transient switching');
  assert.match(home, /20000/, '20-second idle fade timeout present');
  assert.match(home, /classList\.add\(\s*'idle'/, 'adds .idle class on #lookDot after idle');
  assert.match(home, /classList\.remove\(\s*'idle'/, 'removes .idle class on #lookDot when waking');
  assert.match(home, /classList\.toggle\(\s*'mouse-locked'\s*,\s*locked\s*\)/, 'toggles body.mouse-locked with pointer lock');
  assert.match(html, /#lookDot\s*\{[^}]*width:\s*5px[^}]*height:\s*5px[^}]*#10b981/, '5px emerald green #lookDot');
  assert.match(html, /#lookDot\.idle\s*\{[^}]*opacity:\s*0/, '#lookDot.idle fades out smoothly');
  for (const sel of ['#viewHint', '#prompt', '#savesButton', '#lobbyButton', '#homeButton', '#photoButtons', '#mpTrigger', '#mpChatBar', '#mpCinemaBanner', '.media-dock']) {
    assert.ok(html.includes(`body.mouse-locked ${sel}`), `hides ${sel} in pure immersive mouse-locked mode`);
  }
});

test('2. houseLevels: 1F, twin staircases, 2F balcony ring, outdoor step ramp, and B1/M7/m14 routing fixes', () => {
  const ctx = runBare(['arcade/house-levels.js', 'arcade/entry-door.js']);
  const L = get(ctx, 'houseLevels');
  const E = get(ctx, 'houseEntry');

  // Elevations (Manor multi-wing: twin stairs at |x| 4.5..7, z -10..-19; 2F mezzanine at |x| 6.6..10)
  assert.equal(L.floorY(0, 0, 0), 0);
  assert.equal(L.floorY(8.3, 0, 1), 5.4);
  assert.ok(L.floorY(5.75, -14.5, 0) > 2.5 && L.floorY(5.75, -14.5, 0) < 2.9, 'mid-stair elevation');
  assert.equal(L.floorY(0, 21.2, 0), 0);
  assert.ok(L.floorY(0, 22.55, 0) < -0.5 && L.floorY(0, 22.55, 0) > -0.7, 'mid-ramp elevation');
  assert.equal(L.floorY(0, 30, 0), -1.2);
  assert.equal(L.TOWN.lawn, 22.32, 'm14: porch apron clearance');

  // B1: simulated click-to-walk climbs 1F -> 2F and descends 2F -> 1F without oscillating
  let kid = { x: 0, y: 0, z: -14, level: 0 };
  const destUp = { x: 8.3, z: 0, level: 1 };
  for (let i = 0; i < 400; i++) {
    const wp = L.waypoint(kid, destUp);
    const dx = wp.x - kid.x, dz = wp.z - kid.z, d = Math.hypot(dx, dz);
    if (d < 0.08 && kid.level === 1 && Math.hypot(kid.x - destUp.x, kid.z - destUp.z) < 0.2) break;
    const stepLen = Math.min(d, 0.15);
    const next = L.step(kid, kid.x + dx / d * stepLen, kid.z + dz / d * stepLen);
    assert.ok(next, `stuck climbing at step ${i}: (${kid.x.toFixed(2)}, ${kid.z.toFixed(2)}, lv ${kid.level}) -> wp (${wp.x.toFixed(2)}, ${wp.z.toFixed(2)})`);
    kid = next;
  }
  assert.equal(kid.level, 1, 'reached 2F via twin staircase');
  assert.ok(Math.hypot(kid.x - destUp.x, kid.z - destUp.z) < 0.25, 'arrived at 2F destination');

  // Descend 2F -> 1F
  const destDown = { x: 0, z: 5, level: 0 };
  for (let i = 0; i < 450; i++) {
    const wp = L.waypoint(kid, destDown);
    const dx = wp.x - kid.x, dz = wp.z - kid.z, d = Math.hypot(dx, dz);
    if (d < 0.08 && kid.level === 0 && Math.hypot(kid.x - destDown.x, kid.z - destDown.z) < 0.2) break;
    const stepLen = Math.min(d, 0.15);
    const next = L.step(kid, kid.x + dx / d * stepLen, kid.z + dz / d * stepLen);
    assert.ok(next, `stuck descending at step ${i}: (${kid.x.toFixed(2)}, ${kid.z.toFixed(2)}, lv ${kid.level})`);
    kid = next;
  }
  assert.equal(kid.level, 0, 'descended back to 1F');
  assert.ok(Math.hypot(kid.x - destDown.x, kid.z - destDown.z) < 0.25, 'arrived at 1F destination');

  // M7: click-to-walk across automatic sliding glass door routes to sensor even when closed, opens door, and crosses
  E.reset(0);
  kid = { x: -4.5, y: 0, z: 19, level: 0 };
  const destOut = { x: 0, z: 28, level: 0 };
  for (let i = 0; i < 220; i++) {
    E.update(0.05, [{ x: kid.x, z: kid.z }]);
    const wp = L.waypoint(kid, destOut);
    const dx = wp.x - kid.x, dz = wp.z - kid.z, d = Math.hypot(dx, dz);
    if (Math.hypot(kid.x - destOut.x, kid.z - destOut.z) < 0.25) break;
    const stepLen = Math.min(d, 0.15);
    const next = L.step(kid, kid.x + dx / d * stepLen, kid.z + dz / d * stepLen);
    if (next) kid = next;
  }
  assert.ok(kid.z > 27.5, `walked outdoors through automatic glass door (z=${kid.z.toFixed(2)})`);
  assert.equal(kid.y, -1.2, 'settled on outdoor town ground elevation');
});

test('3. Automatic sliding glass door: bidirectional sensing, hold, close, and m10 anti-pinch reversals', () => {
  const ctx = runBare(['arcade/entry-door.js']);
  const E = get(ctx, 'houseEntry');
  E.reset(0);
  assert.equal(E.passable(0), false, 'shut door blocks passage');

  // Approach from outside (z = 23.5)
  for (let i = 0; i < 12; i++) E.update(0.05, [{ x: 0, z: 23.5 }]);
  assert.equal(E.state().sensor, 'open');
  assert.equal(E.passable(0), true, 'opened door allows passage');
  assert.ok(E.passHalf() > 1.3, 'wide passage gap');

  // Leave -> holds for 0.8s, then starts closing
  for (let i = 0; i < 17; i++) E.update(0.05, []);
  assert.equal(E.state().want, false, 'starts closing after hold delay');
  E.update(0.1, []);
  const midOpen = E.state().open;
  assert.ok(midOpen > 0 && midOpen < 1, 'door is mid-close');

  // Step into safety zone while closing -> immediate reversal + m10 counter increments
  E.update(0.05, [{ x: 0.4, z: 21.1 }]);
  assert.equal(E.state().want, true, 'anti-pinch immediately reverses closing door');
  assert.equal(E.state().reversals, 1, 'm10: reversal counter increments');
});

test('4. Cinema foyer walkability + M6 ceiling separation + zero intrusion into screening hall', () => {
  const ctx = runBare(['arcade/cinema-foyer.js', 'arcade/media-rooms.js']);
  const F = get(ctx, 'cinemaFoyer');
  const M = get(ctx, 'mediaRooms');
  // Vestibule -> corridor -> rear aisle opening -> screening hall
  assert.equal(F.walkable(11.0, 0), true, 'vestibule walkable');
  assert.equal(F.walkable(8.1, 0), true, 'corridor north end walkable');
  assert.equal(F.walkable(8.1, 4.8), true, 'corridor south turn walkable');
  assert.equal(F.walkable(6.5, 4.8), true, 'rear aisle curtain threshold walkable');
  assert.equal(F.walkable(6.5, 0), false, 'corridor west wall blocks side entry into seats');
  assert.equal(F.walkable(6.0, 0), null, 'screening hall stays delegated to cinema.js');

  // M6: WALLS[4] void slab is in 'ceil', NOT 'east'
  const extra = M.extraWalls('影院');
  const eastWalls = extra.filter(([g]) => g === 'east');
  const ceilWalls = extra.filter(([g]) => g === 'ceil');
  assert.equal(eastWalls.length, 4, 'only the 4 vertical corridor walls belong to cinema-east');
  assert.equal(ceilWalls.length, 2, 'both WALLS[4] and CEILING belong to cinema-ceil');
});

test('5. Colliders B5 (separate rail groups), M9 (fanlight clearance), m11 (plaque), m12 (roundel rz), m13 (Tuanzi)', () => {
  const ctx = runBare(['arcade/colliders.js']);
  const plan = vm.runInContext('houseColliders', ctx).hallPlan();
  // B5: rails have their own cuttable groups separate from balcony/bridge floor slabs
  for (const g of ['hall-rail-w', 'hall-rail-e', 'hall-rail-n', 'hall-rail-s']) {
    assert.ok(plan.upperGroups.includes(g), `${g} in upperGroups`);
    assert.ok(plan.byGroup[g]?.length > 0, `${g} has parts`);
  }
  for (const g of ['hall-balc-w', 'hall-balc-e', 'hall-bridge-n', 'hall-bridge-s']) {
    assert.ok(!plan.byGroup[g].some(p => p.proxy), `${g} floor slab has no balustrade proxy`);
  }
  // M9: fanlight plaster strips never intrude inside rIn (1.56) at y = 4.75
  const south = plan.byGroup['hall-south'];
  const topStrips = south.filter(p => Math.abs(p.y - 4.75) < 0.05 && p.color === '#ffeace');
  assert.equal(topStrips.length, 2);
  for (const s of topStrips) {
    const innerEdge = Math.abs(s.x) - s.w / 2;
    assert.ok(innerEdge > 0.7, `fanlight top plaster strip stays outside arch opening (innerEdge=${innerEdge.toFixed(2)})`);
  }
  // m11, m12, m13, B4, B2, B3, m15 static & contract checks
  assert.match(read('arcade/hall-court.js'), /z:\s*21\.88/, 'm11: museum plaque mounted on stone porch apron south face');
  assert.match(read('arcade/entry-door.js'), /rz:\s*Math\.PI\s*\/\s*4/, 'm12: gable roundel rotated on Z');
  assert.match(read('arcade/companion.js'), /S\.room === '大厅' && \(k\.level === 1/, 'm13: no petting Tuanzi through 2F floor');
  assert.match(read('arcade/saves.js'), /lv:\s*kid\.level === 1 \? 1 : 0/, 'B4: saves.js persists lv');
  assert.match(read('arcade/house.js'), /solveSpringArm\(target,dir,cam\.armLength,new Set\(\)/, 'solid-wall 3P spring arm never strips perimeter walls');
  assert.match(read('arcade/house.js'), /drawEntrance\(a,false\)/, 'B3: closed annex door stays rendered from inside');
  assert.match(read('server/relay.mjs'), /roomName === '大厅' && msg\.lv === 1 \? 1 : 0/, 'm15: relay canonicalizes lv outside hall');
});

test('6. Multiplayer protocol: lv validation, z range [-60, 80], and cameraRig vertical elevation backward compatibility', () => {
  const ctx = runBare(['arcade/net-protocol.js', 'arcade/camera-rig.js']);
  const P = ctx.houseNetProtocol;
  const R = vm.runInContext('cameraRig', ctx);

  // lv accepted as 0, 1, or omitted; rejected if invalid
  assert.equal(P.validateClientMessage({ v: 1, type: 'presence', seq: 1, room: '大厅', x: 0, z: 50, yaw: 0, moving: false, seatId: null, lv: 1 }).msg.lv, 1);
  assert.equal(P.validateClientMessage({ v: 1, type: 'presence', seq: 1, room: '大厅', x: 0, z: 99, yaw: 0, moving: false, seatId: null }).msg.z, 80);
  assert.equal(P.validateClientMessage({ v: 1, type: 'presence', seq: 1, room: '大厅', x: 0, z: -99, yaw: 0, moving: false, seatId: null }).msg.z, -60);
  assert.equal(P.validateClientMessage({ v: 1, type: 'presence', seq: 1, room: '大厅', x: 0, z: 0, yaw: 0, moving: false, seatId: null, lv: 2 }).ok, false);

  // cameraRig: y=0 matches omitted y bit-for-bit; y=5.4 lifts eye & target by exactly 5.4
  R.reset();
  const c0 = R.frame({ firstPerson: false, x: 2, z: 3, aspect: 1.6, dt: 1 / 60 });
  R.reset();
  const c0y = R.frame({ firstPerson: false, x: 2, y: 0, z: 3, aspect: 1.6, dt: 1 / 60 });
  assert.deepEqual([...c0.viewProj], [...c0y.viewProj], 'y=0 is bit-identical to omitted y');
  R.reset();
  const c2 = R.frame({ firstPerson: false, x: 2, y: 5.4, z: 3, aspect: 1.6, dt: 1 / 60 });
  assert.ok(Math.abs(c2.target.y - (c0.target.y + 5.4)) < 1e-6, '3P target lifted by 5.4');
  assert.ok(Math.abs(c2.eyeWorld.y - (c0.eyeWorld.y + 5.4)) < 1e-6, '3P eye lifted by 5.4');
  const reframed = R.reframe(c2, 0.8);
  assert.ok(reframed.target.y > 5.4, 'reframe preserves 2F ground elevation');
});
