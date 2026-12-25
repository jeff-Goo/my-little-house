// The Central Hall: no two visible surfaces in (nearly) one plane, and few enough draw calls to stay smooth.
// Works on what really reaches the GPU (tools/hall-geometry.mjs), so a new prop in any module is covered too.
import test from 'node:test';
import assert from 'node:assert/strict';
import { openHall, zFights, facesOfDraws } from './hall-geometry.mjs';
import { read } from './hall-test-fixture.mjs';

const GAP = .008;
const list = pairs => pairs.slice(0, 8).map(p => `${p.a.group || '-'} #${p.a.look} | ${p.b.group || '-'} #${p.b.look}: ${(p.gap * 1000).toFixed(1)} mm apart at ${p.at}`).join('\n  ');
const ROOMS = ['花园', '影院', '编程室', '网络房', '音乐室'];

test('the auditor itself: finds a coplanar pair, a 5 mm pair and back-to-back faces; ignores buried, distant and same-paint ones', () => {
  const box = (x, y, z, w, h, d, look) => [[0, 1], [0, -1], [1, 1], [1, -1], [2, 1], [2, -1]].map(([k, s]) => {
    const c = [x, y, z], half = [w / 2, h / 2, d / 2], u = (k + 1) % 3, v = (k + 2) % 3, normal = [0, 0, 0];
    normal[k] = s;
    const points = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => { const p = [...c]; p[k] += s * half[k]; p[u] += a * half[u]; p[v] += b * half[v]; return p; });
    return { points, normal, area: 4 * half[u] * half[v], look, glow: 0, group: '', indoor: true };
  });
  const wall = () => box(0, 2, 0, 4, 4, .36, 'wall'), found = (...more) => zFights([...wall(), ...more.flat()]).pairs.length;
  assert.equal(found(), 0);
  assert.ok(found(box(1, 2, 0, .5, 3, .36, 'post')) >= 2, 'a post flush with both wall faces');
  assert.ok(found(box(1, 2, 0, .5, 3, .37, 'post')) >= 2, '5 mm proud is still too close');
  assert.equal(found(box(1, 2, 0, .5, 3, .40, 'post')), 0, '20 mm proud');
  assert.equal(found(box(1, 2, 0, .5, 3, .36, 'wall')), 0, 'the same paint cannot flicker');
  assert.equal(found(box(1, 2, 0, .5, 3, .20, 'core')), 0, 'buried in the wall');
  assert.equal(found(box(1, 2, .28, .5, 3, .20, 'cabinet')), 0, 'standing against it: the contact is out of sight');
});

const worst = [];
const hall = openHall();
// The floating candles and the wand's stand (hogwarts-magic.js): on by default, so they count in every check here.
hall.run(read('hogwarts-magic.js'), 'hogwarts-magic.js');
assert.ok(hall.count('houseWizardry.drawHall(1)') > 0, 'the wizardry is on');
const clean = (name, view, only = () => true) => {
  const { faces, calls } = hall.frame(view);
  assert.ok(faces.length > 15000, `${name}: the whole hall was drawn (${faces.length} faces)`);
  const { pairs, coplanar, hidden } = zFights(faces.filter(f => f.points.some(p => p[2] < 22.6)), { gap: GAP });
  const bad = pairs.filter(only);
  worst.push({ name, calls, faces: faces.length, checked: coplanar, buried: hidden, visible: bad.length });
  assert.equal(bad.length, 0, `${name}: ${bad.length} pairs under ${GAP * 1000} mm\n  ${list(bad)}`);
};

test('doors shut: nothing in the hall fights, on either floor, in first or third person, by day and by night', () => {
  clean('1F, all mats lit', { doors: 0, visited: ROOMS });
  clean('1F, third person', { doors: 0, first: false, z: -14 });
  clean('2F', { doors: 0, level: 1, x: 8.3, z: 0 });
  // Pools of sun, moon and lamp light move and change with the hour.
  for (const hour of [22, 18.4, 6.6]) {
    const { pairs } = zFights(openHall({ hour }).frame({ doors: 0 }).faces.filter(f => f.points.some(p => p[2] < 22.6)), { gap: GAP });
    assert.equal(pairs.length, 0, `at ${hour} o'clock\n  ${list(pairs)}`);
  }
});

// With the doors open the rooms behind show. Everything the hall owns, and three metres past every door, must be clean.
test('doors open and half open: hall walls, frames, thresholds and the first metres of each wing', () => {
  const doors = JSON.parse(hall.run('JSON.stringify(wings.filter(r => !r.reserved).map(r => ({ x: r.dx, z: r.dz })))'));
  const nearHall = p => /^hall/.test(p.a.group) || /^hall/.test(p.b.group) || doors.some(d => Math.hypot(p.at[0] - d.x, p.at[2] - d.z) < 3);
  clean('1F, open', { doors: 1 }, nearHall);
  clean('1F, half open', { doors: .5 }, nearHall);
  clean('2F, open', { doors: 1, level: 1, x: 8.3, z: 0, first: false }, nearHall);
});

test('batches draw exactly the boxes they replace', () => {
  for (const doors of [0, .5, 1]) for (const locked of [false, true]) {
    hall.frame({ doors, record: false });
    hall.run(`houseNet = ${locked ? '{ canEnterRoom: () => false }' : 'undefined'}`);
    // structureLog switches every module to its one-by-one path.
    const shot = plain => facesOfDraws(hall, `structureLog = ${plain ? '[]' : 'null'}; try { drawDoors();
      drawPlan(houseColliders.hallPlan(), true); hallCourt.draw(0, 5); houseMagic.hall(12); } finally { structureLog = null; }`);
    const key = f => `${f.look} ${f.glow.toFixed(3)} ` + f.points.map(p => p.map(v => (Math.round((v + .00023) * 1000) / 1000 + 0).toFixed(3)).join()).sort().join(' ');
    const batched = new Set(shot(false).map(key)), single = shot(true).map(key);
    const rim = single.filter(k => !batched.has(k));
    // The one difference allowed: name boards on the room side of doors nobody can see through.
    assert.ok(rim.every(k => k.startsWith('texture')), `doors ${doors}: ${rim.filter(k => !k.startsWith('texture')).length} faces missing, first ${rim.find(k => !k.startsWith('texture'))}`);
    assert.ok(rim.length <= 15 && batched.size > 9000, `${rim.length} ${batched.size}`);
    const extra = new Set(single);
    assert.equal([...batched].filter(k => !extra.has(k)).length, 0, 'and nothing new');
  }
  hall.run('houseNet = undefined');
});

test('standing still, the picture is the same frame after frame; nothing is uploaded again but what moves', () => {
  hall.frame({ doors: 0, record: false });
  const looks = [];
  let uploads = 0;
  const { bufferData } = hall.sim.gl;
  hall.sim.gl.bufferData = (...a) => { uploads++; bufferData(...a); };
  try {
    for (let i = 0; i < 60; i++) {
      hall.run('clock += 1 / 60;');
      hall.app.frame(true, 1 / 60);
      looks.push(hall.count('drawScenery()'));
      if (i === 5) uploads = 0;
    }
  } finally { hall.sim.gl.bufferData = bufferData; }
  assert.equal(new Set(looks.slice(5)).size, 1, `draw calls changed while idle: ${[...new Set(looks)]}`);
  assert.equal(uploads, 0, `${uploads} buffers were built while idle`);
});

test('budget: the hall takes at most 240 draw calls with the doors shut, and a moving door never rebuilds the hall', () => {
  const shut = hall.frame({ doors: 0, record: false }).calls;
  assert.ok(shut <= 240, `${shut} draw calls`);
  hall.count('drawDoors()');
  let sent = 0;
  const { bufferData, bufferSubData } = hall.sim.gl, count = v => { if (ArrayBuffer.isView(v)) sent += v.length; };
  hall.sim.gl.bufferData = (t, v, u) => { count(v); bufferData(t, v, u); };
  hall.sim.gl.bufferSubData = (t, o, v) => { count(v); bufferSubData(t, o, v); };
  let most = 0;
  try {
    for (let i = 0; i <= 27; i++) {
      sent = 0;
      hall.run(`{ const r = wings.find(r => r.name === '花园'); r.open = true; r.angle = Math.min(Math.PI / 2, ${i} * Math.PI / 2 / 27); }`);
      hall.count('drawDoors()');
      most = Math.max(most, sent);
    }
  } finally { Object.assign(hall.sim.gl, { bufferData, bufferSubData }); }
  assert.ok(most < 60000, `one door frame sends ${most} floats`);
  worst.push({ name: 'draw calls, doors shut', calls: shut, doorFrameKB: Math.round(most * 4 / 1024) });
});

test('report', () => { console.table(worst); });
