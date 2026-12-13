import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const tiers = ['fast', 'boundary', 'full', 'trajectory'];
const args = process.argv.slice(2);
const tier = args.length ? args[0].match(/^--tier=(.+)$/)?.[1] : 'fast';
if (args.length > 1 || !tiers.includes(tier)) {
  console.error('Usage: node tools/l1-camera-verify.mjs [--tier=fast|boundary|full|trajectory]');
  process.exit(2);
}

const read = name => readFileSync(new URL('../arcade/' + name + '.js', import.meta.url), 'utf8');
const sandbox = vm.createContext({});
const run = (source, filename = 'l1-fixture') => vm.runInContext(source, sandbox, { filename });
for (const name of ['world-core', 'camera-rig', 'colliders', 'games']) run(read(name), name + '.js');

// Evaluate the real dimension expressions and house functions without a DOM or GL.
const roomSource = read('room');
const gallerySource = read('gallery');
const homeSource = read('home');
run(roomSource.slice(roomSource.indexOf('const SPACING'), roomSource.indexOf('const machines')));
run(gallerySource.match(/^const WALL = .*$/m)[0] + '\n' +
    gallerySource.match(/^const GZ = .*$/m)[0]);
run(homeSource.match(/^const scenes = .*$/m)[0]);
run(`
  const kid = {x: 0, z: 0};
  let scene = '大厅', near, focus, destination, place = -1;
  let firstPerson = true, world = {};
  const inRoom = () => place >= 0;
  const galleryEnd = () => WALL + 16;
  const machineBlocks = () => false;
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const boxLog = [];
  const box = (...args) => boxLog.push(args);
  const ceiling = (x0,x1,z0,z1) => box((x0+x1)/2,5.1,(z0+z1)/2,x1-x0,.2,z1-z0,'ceiling');
  const houseMagic = {hall() {}}, houseSky = {hourNow() {}};
  const panels = [], rooms = [];
  const sign = () => {}, draw = () => {}, rgb = () => {};
  const translate = () => {}, scale = () => {}, chain = () => {}, rotY = () => {};
  const CUBE = 0, QUAD = 0;
`);
run(read('house'), 'house.js');
const { C, R, W, hall, wings, wall, back, front, gz, gameMachines } = run(`({
  C: houseColliders, R: cameraRig, W: houseCore, hall, wings,
  wall: WALL, back: BACK, front: FRONT_Z, gz: GZ,
  gameMachines: slots.map((_, i) => {
    const row = Math.floor(i / PER_ROW);
    const count = Math.min(PER_ROW, slots.length - row * PER_ROW);
    return {x:(i % PER_ROW - (count - 1) / 2) * SPACING, z:-3.5 - row * 5};
  }),
})`);
const openDoors = Object.fromEntries(wings.map(r => [r.name, Math.PI / 2]));
const layout = C.buildLayout({ machines: gameMachines,
  wings: wings.map(r => ({ ...r, angle: openDoors[r.name] })) });
const closedLayout = C.buildLayout({ machines: gameMachines });
const counts = { layout: 0, math: 0, A1: 0, A2: 0, A3: 0, A4: 0, A5: 0, A6: 0 };
const coverage = { nearHidden: 0, furnitureOccluded: 0, shortened: 0 };
const errors = [];
let failures = 0;

function check(id, label, fn) {
  counts[id]++;
  try { fn(); }
  catch (error) {
    failures++;
    if (errors.length < 24) errors.push({ assertion: id, case: label, message: error.message });
  }
}
const close = (a, b, eps = 1e-8) => assert.ok(Math.abs(a - b) <= eps, `${a} vs ${b}`);
const degrees = d => d * Math.PI / 180;
const axes = ['x', 'y', 'z'];
const xyz = (x, y, z) => ({ x, y, z });
const add = (a, b, scale = 1) => xyz(a.x + b.x * scale, a.y + b.y * scale, a.z + b.z * scale);
const sub = (a, b) => add(a, b, -1);
const len = a => Math.hypot(a.x, a.y, a.z);
const nearVec = (a, b, tolerance) => axes.forEach(k => close(a[k], b[k], tolerance));
const interior = (p, b, epsilon = 1e-8) => axes.every(k =>
  p[k] > b.min[k] + epsilon && p[k] < b.max[k] - epsilon);

// Independent segment oracle. Intersect all six planes, then check whether the
// candidate point lies on that face. Endpoint containment also handles zero rays.
function segmentIntersects(a, b, box) {
  const inside = p => axes.every(k => p[k] >= box.min[k] - 1e-9 && p[k] <= box.max[k] + 1e-9);
  if (inside(a) || inside(b)) return true;
  const d = sub(b, a);
  return axes.some(k => d[k] !== 0 && [box.min[k], box.max[k]].some(plane => {
    const t = (plane - a[k]) / d[k];
    return t >= 0 && t <= 1 && inside(add(a, d, t));
  }));
}
function areaParticipates(owner, active) {
  return !(active === 'game' && owner === 'music' || active === 'music' && owner === 'game');
}
function solidBoxes(layout, hidden, area) {
  return layout.boxes.filter(b => b.kind !== 'furniture' && areaParticipates(b.area, area) &&
    !(b.kind === 'structure' && b.layer !== 'base' && hidden.has(b.group)));
}
function clipCorners(frame, eye) {
  const r = frame.cameraRotation;
  const right = xyz(r[0], r[1], r[2]), up = xyz(r[3], r[4], r[5]), back = xyz(r[6], r[7], r[8]);
  const centre = add(eye, back, -frame.near);
  // Read focal lengths directly from the real projection matrix.
  return [-1, 1].flatMap(x => [-1, 1].map(y =>
    add(add(centre, right, x * frame.near / frame.proj[0]), up, y * frame.near / frame.proj[5])));
}
function verifyClip(frame, eye, solids, margin = 0) {
  const corners = clipCorners(frame, eye);
  for (const b of solids) {
    const gap = Math.hypot(...axes.map(k => Math.max(b.min[k] - eye[k], eye[k] - b.max[k], 0)));
    assert.ok(gap + 1e-8 >= margin, `eye clearance ${gap} at ${b.group}/${b.layer}`);
    assert.ok(!interior(eye, b), `eye in ${b.group}/${b.layer}`);
    for (const p of corners) assert.ok(!interior(p, b), `near corner in ${b.group}/${b.layer}`);
  }
}
const asArea = name => name === hall.name ? hall : wings.find(r => r.name === name);

check('layout', 'real wing offsets and doorway frames', () => {
  assert.equal(layout.areas.length, 8);
  assert.equal(layout.portals.length, 7);
  for (const [i, r] of wings.entries()) {
    const a = layout.areas[i + 1], p = layout.portals[i];
    assert.equal(a.name, r.name);
    close(r.x, a.x);
    close(r.z, a.z);
    const [u, v] = run(`doorway(wings[${i}],${p.x},${p.z})`);
    close(u, 0);
    close(v, 0);
    assert.ok(!solidBoxes(layout, new Set(), a.id).some(b =>
      interior(xyz(p.x, 1.7, p.z), b)));
    assert.ok(solidBoxes(closedLayout, new Set(), a.id).some(b =>
      interior(xyz(p.x, 1.7, p.z), b)));
  }
});
check('layout', 'rendered hall shell dimensions and solid layer split', () => {
  const rendered = run('drawHall(0,0); boxLog');
  const shellColors = new Set(['#ffeace','#fce0b9','ceiling','#895737','#ae774c']);
  for (const [x, y, z, w, h, d, color] of rendered.filter(b => shellColors.has(b[6]))) {
    const low = y - h / 2, high = y + h / 2;
    for (const [from, to] of [[low, .45], [.45, 5], [5, Infinity]]) {
      const minY = Math.max(from, low), maxY = Math.min(to, high);
      if (maxY - minY < 1e-8) continue;
      const eq = (a, b) => Math.abs(a - b) < 1e-8;
      assert.ok(layout.boxes.some(b => b.area === 'hall' &&
        eq(b.min.x, x - w / 2) && eq(b.max.x, x + w / 2) &&
        eq(b.min.z, z - d / 2) && eq(b.max.z, z + d / 2) &&
        eq(b.min.y, minY) && eq(b.max.y, maxY)), `missing rendered ${color} at ${x},${y},${z}`);
    }
  }
  assert.ok(layout.boxes.every(b => b.layer !== 'base' || !b.cuttable));
});
check('layout', 'width overrides and album wall', () => {
  const custom = C.buildLayout({ gameHalfWidth: wall + 2, gameBack: back - 5, galleryWidth: 29, galleryAlbum: true });
  const a = custom.areas.find(a => a.id === 'game');
  close(a.x, -7 - wall - 2);
  assert.ok(custom.boxes.some(b => b.group === 'game-north' && Math.abs(b.max.z - (back - 5)) < 1e-8));
  close(custom.boxes.find(b => b.group === 'gallery-east').min.x, 36);
  assert.ok(custom.boxes.some(b => b.group === 'gallery-west'));
});

const cube = { min: xyz(1, -1, -1), max: xyz(2, 1, 1) };
check('math', 'parallel, tangent, inside, stationary and backward rays', () => {
  const o = xyz(0, 0, 0), east = xyz(1, 0, 0);
  const hit = C.rayBox(o, east, cube);
  close(hit.tMin, 1);
  close(hit.tMax, 2);
  assert.equal(C.rayBox(o, xyz(-1, 0, 0), cube), null);
  assert.equal(C.rayBox(xyz(0, 2, 0), east, cube), null);
  close(C.rayBox(xyz(0, 1, 1), east, cube).tMin, 1);
  close(C.rayBox(xyz(1.5, 0, 0), east, cube).tMin, 0);
  assert.equal(C.rayBox(xyz(1.5, 0, 0), o, cube).tMax, Infinity);
  assert.equal(C.rayBox(o, o, cube), null);
  assert.equal(C.segmentHitsBox(o, xyz(.9, 0, 0), cube), null);
  close(C.segmentHitsBox(o, xyz(1, 0, 0), cube), 1);
  nearVec(C.pointOnSegment(o, xyz(4, 0, 0), C.segmentHitsBox(o, xyz(4, 0, 0), cube)), east);
});
check('math', 'five drawKid samples and shoulder rotation', () => {
  const samples = C.kidSamples(4, 7, Math.PI / 2, .06);
  assert.equal(samples.length, 5);
  [xyz(4, 1.97, 7), xyz(4.26, 1.54, 7), xyz(4, 1, 7), xyz(4, 1.18, 7.39),
    xyz(4, 1.18, 6.61)].forEach((p, i) => nearVec(samples[i], p));
  close(C.KID_OUTER_HALF_WIDTH, .49);
});
check('math', 'spring arm stays on the pivot side of a close wall', () => {
  const wall = { ...cube, area: 'hall', group: 'wall', kind: 'structure', layer: 'upper', cuttable: true };
  const opts = { layout: { boxes: [wall] }, activeArea: 'hall', margin: .15 };
  const dir = xyz(9, 0, 0), start = xyz(.55, 0, 0);
  const result = C.solveSpringArm(start, dir, 10, new Set(), opts);
  assert.ok(result > 0 && result < .45);
  close(result, .45 - .15 - C.nearPlaneRadius());
  close(C.solveSpringArm(xyz(.9, 0, 0), dir, 10, [], opts), 0);
  close(C.solveSpringArm(start, dir, 10, ['wall'], opts), 10);
  close(C.stepSpringArm(8, 0, .01), 0);
  close(C.stepSpringArm(0, 8, .01), .07);
  close(C.stepSpringArm(0, 8, .01, { reducedMotion: true }), 8);
});
check('math', 'a retained base can shorten the arm and trigger nearHidden', () => {
  const b = { ...cube, area: 'hall', group: 'wall', kind: 'structure', layer: 'base',
    cuttable: false, min: xyz(1, 0, -1), max: xyz(2, .45, 1) };
  const target = xyz(.55, .4, 0), dir = xyz(1, 0, 0);
  const state = { layout: { boxes: [b] }, area: 'hall' };
  const arm = C.solveSpringArm(target, dir, 10, ['wall'], state);
  assert.ok(arm > 0 && arm < C.NEAR_HIDDEN_ARM);
  const eye = add(target, dir, arm);
  assert.ok(!segmentIntersects(target, eye, b));
  const cut = C.solveCutaway(eye, target, target, state);
  assert.ok(cut.nearHidden);
  assert.equal(cut.hiddenGroups.size, 0);
});

const desktop = 1280 / 850;
check('A5', 'legacy 1280×850 framing', () => {
  R.reset();
  const def = R.frame({ x: 2, z: 3, aspect: desktop });
  close(def.armLength, R.DEFAULT_ARM, .0001);
  R.setArm(9.5625 / Math.cos(.55));
  R.resetHistory();
  const frame = R.frame({ x: 2, z: 3, aspect: desktop });
  const flat = 9 * Math.max(1, 1.6 / desktop);
  close(frame.elevation, .55);
  close(frame.armLength, 11.2167, .0001);
  close(frame.eyeWorld.z - 3, 9.5625);
  close(frame.eyeWorld.z - 3, flat);
  close(frame.eyeWorld.y, 1 + .62 * flat);
  R.reset();
});

function frameAt(world, area, options) {
  const p = W.toLocal(area, world.x, world.z);
  return R.frame({ ...p, area, ...options });
}

function simulateThird(world, area, scenario, history = {}) {
  const { yaw, elevation, aspect = desktop, face = Math.PI, dt = 1 / 60 } = scenario;
  const geometry = scenario.layout ?? layout;
  R.setYaw(yaw);
  R.setElevation(elevation);
  const frame = frameAt(world, area, { aspect, face, dt });
  const settings = { layout: geometry, area, dt, aspect, fov: frame.fov, near: frame.near };
  const kid = { ...world, face, bob: scenario.bob };
  const dir = sub(frame.eyeWorld, frame.target);
  const unit = add(xyz(0, 0, 0), dir, 1 / len(dir));
  const requested = C.solveCutaway(frame.eyeWorld, frame.target, kid, { ...settings, previous: history.cut });
  const safe = C.solveSpringArm(frame.target, dir, frame.armLength, requested.hiddenGroups, settings);
  const arm = C.stepSpringArm(history.arm, safe, dt);
  const eye = add(frame.target, unit, arm);
  // Shortening changes the sample rays. Retest the rendered eye, keeping the
  // groups from the desired pose for this frame.
  const cut = C.solveCutaway(eye, frame.target, kid, { ...settings, previous: requested, dt: 0 });
  for (const group of requested.hiddenGroups) cut.hiddenGroups.add(group);
  const solids = solidBoxes(geometry, cut.hiddenGroups, cut.activeArea);
  const label = `${area.name} ${world.x.toFixed(2)},${world.z.toFixed(2)} yaw=${yaw.toFixed(2)} el=${elevation.toFixed(2)}`;
  if (safe < frame.armLength - 1e-8) coverage.shortened++;
  if (cut.nearHidden) coverage.nearHidden++;
  if (cut.furnitureOccluded) coverage.furnitureOccluded++;
  check('A1', label, () => verifyClip(frame, eye, solids, frame.near));
  check('A2', label, () => {
    for (const sample of cut.samples) {
      const blocker = solids.find(b => segmentIntersects(eye, sample, b));
      assert.ok(!blocker || cut.nearHidden, `sample blocked by ${blocker?.group}/${blocker?.layer}`);
    }
    assert.equal(cut.nearHidden, arm <= C.NEAR_HIDDEN_ARM + 1e-9);
    const hasFurniture = geometry.boxes.some(b => b.kind === 'furniture' &&
      !(b.mount && b.layer !== 'base' && cut.hiddenGroups.has(b.mount)) &&   // hung on a cut wall
      areaParticipates(b.area, cut.activeArea) && cut.samples.some(p => segmentIntersects(eye, p, b)));
    assert.equal(cut.furnitureOccluded, hasFurniture);
  });
  return { arm, safe, cut, eye };
}

function portalPoint(r, u, v) {
  return r.side ? xyz(r.side * (7 + v), 0, r.row + u) : xyz(u, 0, -23 - v);
}
const centres = [
  [hall, 0, 0], ...wings.map(r => [r, r.name === '照片厅' ? wall + 5 : 0, 2]),
];
const boundaries = [
  ...[-1, 1].flatMap(s => [[hall, s * 6.45, -14], [hall, s * 6.45, 20.45]]),
  [hall, 0, -22.45], [hall, 0, 20.45],
  ...wings.flatMap(r => {
    const a = r.name === '游戏室' ? [-wall + .6, wall - .55, back + .8, 5.4]
      : r.name === '照片厅' ? [wall + .55, wall + 15.5, gz + .8, 5.4] : [-11.45, 11.45, -4, 5.45];
    return [[r, a[0], a[2]], [r, a[1], a[3]]];
  }),
];
const dense = tier === 'boundary' || tier === 'full';
const portalPositions = wings.flatMap(r => (dense ? [-1.06, 0, 1.06] : [0]).flatMap(u =>
  (dense ? [-.56, -.12, 0, .12, .56] : [-.4, .4]).map(v => {
    const area = v <= 0 ? hall : r, p = portalPoint(r, u, v);
    const local = W.toLocal(area, p.x, p.z);
    return [area, local.x, local.z];
  })));

if (tier !== 'trajectory') {
  const positions = [...centres, ...portalPositions, ...(dense ? boundaries : [])];
  for (const [area, x, z] of positions) {
    const p = W.toWorld(area, x, z);
    const yaws = dense ? [0, 45, 90, 135, 180, 225, 270, 315] : [0, 90, 180, 270];
    const elevations = dense ? [15, 31.5, 50, 70] : [31.5];
    for (const yaw of yaws) for (const el of elevations) {
      R.reset();
      simulateThird(p, area, { yaw: degrees(yaw), elevation: degrees(el),
        face: degrees(yaw + 45), aspect: tier === 'full' && yaw % 90 ? 2.4 : desktop, bob: .06 });
    }
  }
  for (const [area, x, z] of [...boundaries, ...portalPositions]) {
    const active = layout.areas.find(a => a.name === area.name).id;
    const solids = solidBoxes(layout, new Set(), active);
    const local = { x, z, area, firstPerson: true };
    for (const pitch of dense ? Array.from({ length: 101 }, (_, i) => i - 55) : [-55, -25, 0, 25, 45]) {
      R.setPitch(degrees(pitch));
      for (let heading = 0; heading < 360; heading += dense ? 45 : 90) {
        const f = R.frame({ ...local, face: degrees(heading), aspect: tier === 'full' ? 2.4 : desktop });
        check('A4', `${area.name} ${x},${z} pitch=${pitch} face=${heading}`,
          () => verifyClip(f, f.eyeWorld, solids, f.near));
      }
    }
  }
  const doors = dense ? [closedLayout, C.buildLayout({ machines: gameMachines,
    doorAngles: Object.fromEntries(layout.portals.map(p => [p.id, degrees(45)])) }), layout] : [closedLayout];
  for (const r of wings) for (const [index, geometry] of doors.entries()) {
    const solids = solidBoxes(geometry, new Set(), 'hall');
    const p = portalPoint(r, 0, -.55);
    for (const pitch of [-55, -25, 0, 25, 45]) {
      R.setPitch(degrees(pitch));
      for (const face of [0, Math.PI / 2, Math.PI, 3 * Math.PI / 2]) {
        const f = frameAt(p, hall, { firstPerson: true, face, aspect: desktop });
        check('A4', `${r.name} door variant ${index} pitch=${pitch} face=${face}`,
          () => verifyClip(f, f.eyeWorld, solids, f.near));
      }
    }
  }
}

function project(matrix, p) {
  const v = [p.x, p.y, p.z, 1];
  const clip = [0, 1, 2, 3].map(r => v.reduce((sum, value, i) => sum + matrix[4 * i + r] * value, 0));
  return clip.slice(0, 3).map(n => n / clip[3]);
}
for (const [i, r] of wings.entries()) for (const sign of [-1, 1]) {
  check('A6', `${r.name} ${sign > 0 ? 'enter' : 'exit'}`, () => {
    const start = portalPoint(r, .2, -.03 * sign);
    const end = portalPoint(r, .2, .03 * sign);
    const from = sign > 0 ? hall : r, to = sign > 0 ? r : hall;
    const local = W.toLocal(from, start.x, start.z);
    run(`wings[${i}].angle = Math.PI/2;
      scene = ${JSON.stringify(scenesName(from.name))};
      Object.assign(kid, ${JSON.stringify(local)});
      walkHouse(${end.x - start.x}, ${end.z - start.z});`);
    const moved = run('({ area: currentArea(), x:kid.x, z:kid.z })');
    assert.equal(moved.area.name, to.name);
    const p = W.toWorld(moved.area, moved.x, moved.z);
    close(p.x, end.x);
    close(p.z, end.z);
    for (const firstPerson of [false, true]) {
      const options = { aspect: desktop, firstPerson, face: .8 };
      R.reset();
      frameAt(start, from, options);
      const changed = R.frame({ x: moved.x, z: moved.z, area: moved.area, ...options });
      R.reset();
      frameAt(start, from, options);
      const unchanged = frameAt(end, from, options);
      nearVec(changed.eyeWorld, unchanged.eyeWorld);
      const { x, z } = W.areaOffset(to);
      nearVec(changed.eyeLocal, xyz(changed.eyeWorld.x - x, changed.eyeWorld.y, changed.eyeWorld.z - z));
      const testPoint = xyz(end.x + .21, 1.04, end.z - .8);
      const coords = a => ({ ...W.toLocal(a, testPoint.x, testPoint.z), y: testPoint.y });
      project(changed.viewProj, coords(to)).forEach((n, k) =>
        close(n, project(unchanged.viewProj, coords(from))[k], 3e-5));
    }
  });
}
function scenesName(name) {
  return ['游戏室', '照片厅'].includes(name) ? '' : name;
}

if (tier === 'trajectory' || tier === 'full') {
  const dt = 1 / 60;
  for (const r of wings) {
    R.reset();
    let history;
    for (let i = 0; i <= 160; i++) {
      const v = (i - 80) * .0375, p = portalPoint(r, .12 * Math.sin(i / 30), v);
      const prev = history;
      history = simulateThird(p, v <= 0 ? hall : asArea(r.name), {
        yaw: i * .035, elevation: degrees(32 + 14 * Math.sin(i / 30)), dt,
      }, history);
      if (prev) check('A3', `${r.name} frame ${i}`, () => {
        assert.ok(history.arm <= history.safe + 1e-9);
        if (history.safe < prev.arm) close(history.arm, history.safe);
        else assert.ok(history.arm <= prev.arm + 7 * dt + 1e-9);
      });
    }
  }

  check('A3', 'hysteresis margin, brief clear pulses and stable restoration', () => {
    const b = { ...cube, area: 'hall', group: 'wall', kind: 'structure', layer: 'upper', cuttable: true };
    const state = { layout: { boxes: [b] }, area: 'hall', dt };
    let previous;
    const step = z => {
      const kid = { x: 3, z };
      previous = C.solveCutaway(xyz(0, 1, z), xyz(3, 1, z), kid,
        { ...state, previous, samples: [xyz(3, 1, z)] });
      return previous.hiddenGroups.has('wall');
    };
    assert.equal(step(0), true);
    for (let i = 0; i < 30; i++) assert.equal(step(i % 2 ? 1.3 : 1.7), true);
    for (let i = 0; i < 9; i++) assert.equal(step(1.7), true);
    assert.equal(step(1.7), false);
    assert.equal(step(1.3), false);
    assert.equal(step(0), true);
  });
}
console.log(JSON.stringify({ tier, pass: failures === 0, assertions: counts, coverage, failures, errors }, null, 2));
process.exitCode = failures ? 1 : 0;
