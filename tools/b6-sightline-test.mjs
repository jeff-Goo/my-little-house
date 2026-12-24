// B6: eye-level screens and a zero-occlusion stadium lounge.
// Rebuilds every static part of the Cinema and Network Room in a bare VM and
// casts sightlines from each seat / standing spot to the screen's bottom edge.
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { test } from 'node:test';
import { read } from './hall-test-fixture.mjs';

const deg = r => r * 180 / Math.PI;
const SCREEN_FACE = -4.945;           // front face of the screen box (z -4.99 ± .045)

// Bare VM with a stub mediaRooms that hands back every scenery part list.
function captureParts() {
  const env = vm.createContext({ URL, Blob, TextDecoder });
  env.window = env;
  const captured = {};
  env.box = () => {};
  env.mediaRooms = {
    sceneryCache: () => (key, build) => { captured[key] ||= build(); },
    drawShell() {}, group: (_n, fn) => fn(), hitTargets: () => null,
  };
  for (const f of ['cinema.js', 'webroom.js']) vm.runInContext(read(f), env, { filename: f });
  const out = {};
  for (const [name, engine] of [['cinema', env.houseCinema], ['webroom', env.houseWebRoom]]) {
    for (const k of Object.keys(captured)) delete captured[k];
    engine.drawRoom();
    out[name] = { ...captured };
  }
  return out;
}

// Real media-rooms walkable/hit, with a slab ray test standing in for GL picking.
function liveRooms() {
  const env = vm.createContext({ URL, Blob, TextDecoder });
  env.window = env;
  env.rayEnter = (o, d, min, max) => {
    let t0 = -Infinity, t1 = Infinity;
    for (const k of ['x', 'y', 'z']) {
      if (Math.abs(d[k]) < 1e-12) { if (o[k] < min[k] || o[k] > max[k]) return null; continue; }
      let a = (min[k] - o[k]) / d[k], b = (max[k] - o[k]) / d[k];
      if (a > b) [a, b] = [b, a];
      t0 = Math.max(t0, a); t1 = Math.min(t1, b);
    }
    return t0 <= t1 && t1 > 0 ? Math.max(t0, 0) : null;
  };
  env.kid = { x: 0, z: 2, face: 0, moving: false, seated: null };
  for (const f of ['media-rooms.js', 'cinema.js', 'webroom.js']) vm.runInContext(read(f), env, { filename: f });
  // Top-level consts are not context properties; lift them out explicitly.
  return Object.assign(env, vm.runInContext('({mediaRooms, houseCinema, houseWebRoom})', env));
}

// World AABB of a part, honouring chain(translate, rotZ, rotY, rotX, scale).
function aabb(p) {
  const rot = (v, a, i, j) => { const c = Math.cos(a), s = Math.sin(a), x = v[i], y = v[j]; v[i] = c * x - s * y; v[j] = s * x + c * y; };
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const sx of [-.5, .5]) for (const sy of [-.5, .5]) for (const sz of [-.5, .5]) {
    const v = [sx * p.w, sy * p.h, sz * p.d];
    if (p.rx) rot(v, p.rx, 1, 2);              // rotX: y,z
    if (p.ry) rot(v, p.ry, 2, 0);              // rotY: z,x
    if (p.rz) rot(v, p.rz, 0, 1);              // rotZ: x,y
    [p.x, p.y, p.z].forEach((c, i) => { lo[i] = Math.min(lo[i], c + v[i]); hi[i] = Math.max(hi[i], c + v[i]); });
  }
  return { x0: lo[0], x1: hi[0], y0: lo[1], top: hi[1], z0: lo[2], z1: hi[2], part: p };
}

// Smallest gap between the eye→point segment and the top of any box it flies
// over (horizontally), ignoring the first `skip` metres (the viewer's own chair).
function clearance(eye, pt, boxes, skip) {
  const dx = pt.x - eye.x, dz = pt.z - eye.z, horiz = Math.hypot(dx, dz);
  const tStart = skip / horiz;
  let best = { gap: Infinity, box: null };
  for (const b of boxes) {
    let t0 = tStart, t1 = 1;
    for (const [o, d, lo, hi] of [[eye.x, dx, b.x0, b.x1], [eye.z, dz, b.z0, b.z1]]) {
      if (Math.abs(d) < 1e-12) { if (o < lo || o > hi) { t0 = 2; break; } continue; }
      let a = (lo - o) / d, c = (hi - o) / d;
      if (a > c) [a, c] = [c, a];
      t0 = Math.max(t0, a); t1 = Math.min(t1, c);
    }
    if (t0 > t1) continue;
    const y = t => eye.y + (pt.y - eye.y) * t;
    const gap = Math.min(y(t0), y(t1)) - b.top;
    if (gap < best.gap) best = { gap, box: b };
  }
  return best;
}

const parts = captureParts();

test('every scenery part is a valid static-batch box (createStaticBatch rules)', () => {
  for (const [room, groups] of Object.entries(parts)) for (const [key, list] of Object.entries(groups)) for (const p of list) {
    const v = [p.x, p.y, p.z, p.w, p.h, p.d, p.rx ?? 0, p.ry ?? 0, p.rz ?? 0, p.glow ?? 0];
    assert.ok(v.every(Number.isFinite) && Math.min(p.w, p.h, p.d) > 0 && p.glow >= 0 && p.glow <= 1 &&
      /^#[\da-f]{6}$/i.test(p.color), `${room}/${key}: ${JSON.stringify(p)}`);
  }
});
const live = liveRooms();
const cinema = live.houseCinema, webroom = live.houseWebRoom;

function screenEdge(dims) {
  const [cx, cy, , w, h] = dims;
  return { cx, cy, bottom: cy - h / 2, top: cy + h / 2, half: w / 2 };
}
const edgePoints = (s, n) => Array.from({ length: n }, (_, i) => ({ x: -s.half + 2 * s.half * i / (n - 1), y: s.bottom, z: SCREEN_FACE }));

test('cinema: six tiered seats see the whole screen over every chair, table and lamp', () => {
  const dims = [0, 2.67, -4.99, 7.44, 4.22, .09];
  const scr = screenEdge(dims);
  // Furniture only: skip carpet/floor lights (top < .3) and the stage apron.
  const boxes = parts.cinema.floor.map(aabb).filter(b => b.top >= .3 && b.z0 > -4.6);
  assert.ok(boxes.length > 150, 'captured the lounge furniture');
  const rows = [];
  for (const s of cinema.seats) {
    const eye = { x: s.x, y: s.eyeY, z: s.z };
    const dist = Math.hypot(s.x - scr.cx, s.z - SCREEN_FACE);
    const centre = deg(Math.atan2(scr.cy - eye.y, dist));
    const top = deg(Math.atan2(scr.top - eye.y, dist));
    const l = [-scr.half - s.x, SCREEN_FACE - s.z], r = [scr.half - s.x, SCREEN_FACE - s.z];
    const horiz = deg(Math.acos((l[0] * r[0] + l[1] * r[1]) / Math.hypot(...l) / Math.hypot(...r)));
    let worst = { gap: Infinity, box: null };
    for (const pt of edgePoints(scr, 101)) {
      const c = clearance(eye, pt, boxes, .6);
      if (c.gap < worst.gap) worst = c;
    }
    rows.push({ seat: s.id, label: s.label, x: s.x, z: s.z, eyeY: s.eyeY, dist: +dist.toFixed(2),
      centreDeg: +centre.toFixed(1), topDeg: +top.toFixed(1), hFovDeg: +horiz.toFixed(0),
      minClear: worst.box ? +worst.gap.toFixed(3) : 'none',
      nearest: worst.box ? `(${worst.box.part.x.toFixed(2)},${worst.box.part.z.toFixed(2)}) top ${worst.box.top.toFixed(2)}` : '—' });
    assert.ok(centre <= 14 && centre >= -4, `${s.id} centre elevation ${centre.toFixed(2)}°`);
    assert.ok(top <= 33, `${s.id} top elevation ${top.toFixed(2)}°`);
    assert.ok(worst.gap >= .15, `${s.id} clearance ${worst.gap.toFixed(3)} m over ${JSON.stringify(worst.box?.part)}`);
    assert.equal(live.mediaRooms.walkable('影院', s.standX, s.standZ), true, `${s.id} stand spot walkable`);
    // sitIn faces the screen centre.
    live.kid.seated = null;
    assert.equal(cinema.sitIn(s.id), true);
    const fwd = [Math.sin(live.kid.face), Math.cos(live.kid.face)];
    const to = [scr.cx - s.x, -4.94 - s.z], len = Math.hypot(...to);
    assert.ok(fwd[0] * to[0] / len + fwd[1] * to[1] / len > .99, `${s.id} faces the screen`);
    assert.equal(live.kid.seated.eyeY, s.eyeY);
    assert.equal(cinema.standUp(), true);
    assert.deepEqual([live.kid.x, live.kid.z], [s.standX, s.standZ]);
  }
  console.table(rows);
  // Arrival spots and the centre aisle.
  assert.equal(live.mediaRooms.walkable('影院', 0, 2), true);
  assert.equal(live.mediaRooms.walkable('影院', 0, 1.2), true);
  for (let z = -4.6; z <= 1.5; z += .1) for (const x of [-.9, 0, .9])
    assert.equal(live.mediaRooms.walkable('影院', x, z), true, `aisle (${x}, ${z.toFixed(1)})`);
  for (const [x, , z, w, , d] of cinema.obstacles)
    assert.ok(!(z - d / 2 < 1.5 && Math.abs(x) - w / 2 < 1.3), `obstacle at (${x}, ${z}) intrudes on the aisle`);
});

test('network room: nine standing spots see the screen low and unobstructed', () => {
  const dims = [0, 1.95, -4.99, 5.6, 2.8, .09];
  const scr = screenEdge(dims);
  const pedestals = webroom.obstacles.map(([x, y, z, w, h, d]) => aabb({ x, y, z, w, h, d }));
  // Every emblem part stays inside its pedestal's footprint and under 1.56 m.
  const studio = parts.webroom.studio.map(aabb).filter(b => b.top > .1);
  for (const b of studio) assert.ok(b.top <= 1.56 + 1e-9 && pedestals.some(p =>
    b.x0 >= p.x0 - .01 && b.x1 <= p.x1 + .01), `emblem part at (${b.part.x}, ${b.part.z}) top ${b.top}`);
  const rows = [];
  for (const z of [-1, .45, 2]) for (const x of [-1.5, 0, 1.5]) {
    const eye = { x, y: 1.7, z };
    const dist = Math.hypot(x, z - SCREEN_FACE);
    const centre = deg(Math.atan2(scr.cy - eye.y, dist)), top = deg(Math.atan2(scr.top - eye.y, dist));
    let hits = 0, worst = Infinity;
    for (const pt of edgePoints(scr, 101)) {
      const c = clearance(eye, pt, [...pedestals, ...studio], 0);
      if (c.gap < 0) hits++;
      worst = Math.min(worst, c.gap);
    }
    rows.push({ spot: `(${x}, ${z})`, centreDeg: +centre.toFixed(1), topDeg: +top.toFixed(1), pedestalHits: hits,
      minClear: Number.isFinite(worst) ? +worst.toFixed(3) : 'none' });
    assert.ok(Math.abs(centre) <= 6, `(${x}, ${z}) centre elevation ${centre.toFixed(2)}°`);
    assert.equal(hits, 0, `(${x}, ${z}) sightline crosses a pedestal`);
    assert.equal(live.mediaRooms.walkable('网络房', x, z), true);
  }
  console.table(rows);
});

test('existing invariants and docked framing at 1360×880', () => {
  const ray = { origin: { x: 0, y: 2.7, z: 1 }, direction: { x: 0, y: 0, z: -10 } };
  assert.equal(cinema.hit(ray).id, 'screen');
  assert.equal(webroom.hit(ray).id, 'screen');
  assert.equal(cinema.hit({ origin: { x: 3.6, y: 1.3, z: 4 }, direction: { x: 0, y: 0, z: -3 } }).id, 'seat-3');
  assert.equal(live.mediaRooms.walkable('影院', -4.1, 1.15), false);
  assert.equal(live.mediaRooms.walkable('网络房', -5.475, -2.62), false);
  // The cinema wall stage keeps the inner screen's aspect (no matrix3d stretch).
  const src = read('cinema.js');
  assert.match(src, /WALL_BASE_W = 1280, WALL_BASE_H = 720/);
  assert.match(src, /const FRAME_TOP = 4\.91;/);
  assert.match(src, /projectPoint\(vp, 0, FRAME_TOP, -4\.83, vw, vh\)/);
  assert.ok(Math.abs(1280 / 720 - (7.44 - .08) / (4.22 - .08)) < .005);
  // Level dock camera (fov .85 rad): screen inside the viewport, bar above the frame.
  const vw = 1360, vh = 880, t = Math.tan(.85 / 2);
  const frames = [];
  for (const [name, eye, dims, frameTop, barGap] of [
    ['影院', { y: 2.67, z: 1.05 }, [0, 2.67, -4.99, 7.44, 4.22], { y: 4.91, z: -4.83 }, 'frame'],
    ['网络房', { y: 1.95, z: .10 }, [0, 1.95, -4.99, 5.6, 2.8], { y: 3.415, z: -4.955 }, 58]]) {
    const px = (x, y, z) => { const d = eye.z - z; return [vw / 2 + x / (d * t) * vh / 2, vh / 2 - (y - eye.y) / (d * t) * vh / 2]; };
    const hw = (dims[3] - .08) / 2, hh = (dims[4] - .08) / 2;
    const [x0, y0] = px(-hw, dims[1] + hh, -4.936), [x1, y1] = px(hw, dims[1] - hh, -4.936);
    const rect = { x: Math.round(x0), y: Math.round(y0), width: Math.round(x1 - x0), height: Math.round(y1 - y0) };
    // Cinema: bar sits 40 px + 6 px gap above the projected walnut header (see syncWallViewport).
    const wood = Math.round(px(0, frameTop.y, frameTop.z)[1]);
    const bar = Math.max(12, barGap === 'frame' ? wood - 40 - 6 : rect.y - barGap);
    frames.push({ room: name, ...rect, barTop: bar, frameTopPx: wood });
    assert.ok(rect.x > 0 && rect.x + rect.width < vw && rect.y > 0 && rect.y + rect.height < vh, `${name} docked rect fits`);
    // Cinema: the bar clears the walnut frame. Network room keeps its B5 offset and clears the screen.
    const limit = barGap === 'frame' ? wood : rect.y;
    assert.ok(bar + 40 <= limit, `${name} wall bar (${bar}+40 px) clears ${limit}px`);
  }
  console.table(frames);
});
