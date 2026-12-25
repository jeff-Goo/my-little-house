// arcade/hogwarts-magic.js: 🪄 魔法氛围. On by default, nothing at all when off, a spell that comes and goes,
// clean geometry that fights with nothing in the hall or the study, and safe in a bare VM.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { openHall, zFights } from './hall-geometry.mjs';
import { read } from './hall-test-fixture.mjs';

const SRC = read('hogwarts-magic.js');
const plain = v => JSON.parse(JSON.stringify(v));

// ---------------------------------------------------------------- a small stage with a counting GPU
function audioKit() {
  const log = { contexts: 0, tones: [], peak: 0, masters: 0, faded: 0 };
  class AudioContext {
    constructor() { log.contexts++; this.currentTime = 5; this.destination = 'out'; }
    resume() { return Promise.reject(new Error('needs a gesture')); }
    createGain() {
      return { connect(to) { if (to === 'out') log.masters++; }, gain: {
        setValueAtTime(v, t) { assert.ok(Number.isFinite(v) && t >= 5); },
        exponentialRampToValueAtTime(v, t) { assert.ok(v > 0 && Number.isFinite(t), 'an exponential ramp never aims at 0'); log.peak = Math.max(log.peak, v); },
        cancelScheduledValues() {}, setTargetAtTime() { log.faded++; } } };
    }
    createOscillator() {
      const tone = { frequency: { value: 0 }, connect() {}, start(t) { tone.from = t; }, stop(t) { tone.to = t; } };
      log.tones.push(tone);
      return tone;
    }
  }
  return { AudioContext, log };
}
function stage({ scene = '大厅', store = new Map(), reduced = false, muted = false, audio = audioKit(), gl = true, album = false } = {}) {
  let clock = 1000;
  const log = { draws: [], lights: [], built: 0, uploads: 0, freed: 0, origins: [], audio: audio.log };
  const env = { console, scene, performance: { now: () => clock }, reducedMotion: () => reduced, AudioContext: audio.AudioContext,
    localStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) },
    houseGameSound: { isOff: () => muted }, wings: [{ name: '日记室', x: 40, y: 5.4, z: -20 }], drawOrigin: { x: 1, y: 2, z: 3 },
    galleryOrigin: () => ({ x: 100, z: -50 }), inRoom: () => album };
  env.window = env;
  if (gl) Object.assign(env, {
    gl: { ARRAY_BUFFER: 1, DYNAMIC_DRAW: 2, bindBuffer() {}, deleteBuffer: () => log.freed++,
      bufferData: (a, d) => { log.uploads++; assert.ok(d.every(Number.isFinite)); }, bufferSubData: (a, o, d) => { log.uploads++; assert.ok(d.every(Number.isFinite)); } },
    createStaticBatch: items => { log.built++; return { buf: {}, items, looks: new Set(items.map(i => i.color + i.glow)).size }; },
    drawBatch: (b, m) => { assert.ok(m.length === 16 && [...m].every(Number.isFinite)); log.draws.push(b); return b.looks; },
    createDynamicBatch: () => ({ buf: {}, count: 0 }), getSoftPool: () => ({ tex: 'soft' }),
    addLight: (mesh, model, rgb, level) => { assert.ok(mesh.count > 0 && level > 0 && level <= 1); log.lights.push(level); return true; },
    setDrawOrigin: (x, z, y) => { log.origins.push([x, z, y]); Object.assign(env.drawOrigin, { x, y, z }); } });
  vm.createContext(env);
  vm.runInContext(SRC, env);
  return { env, log, store, W: env.houseWizardry, wait: s => { clock += s * 1000; } };
}
const CAM = (x, y, z) => ({ eyeLocal: { x, y, z } });
const quads = items => items.flatMap(i => i.faces.map(([normal, points]) => ({ normal, points, look: i.color + i.glow, color: i.color })));
const minus = (a, b) => a.map((v, k) => v - b[k]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const move = (m, p) => [0, 1, 2].map(k => m[k] * p[0] + m[4 + k] * p[1] + m[8 + k] * p[2] + m[12 + k]);

// ---------------------------------------------------------------- the switch
test('bare VM: one frozen global, every entry point a safe no-op', () => {
  const env = {};
  vm.createContext(env);
  vm.runInContext(SRC, env);
  const W = vm.runInContext('houseWizardry', env);
  assert.ok(Object.isFrozen(W));
  assert.deepEqual(plain(vm.runInContext('Object.keys(globalThis)', env)), [], 'no stray global');
  assert.equal(W.isEnabled(), true);
  for (const call of [() => W.drawHall(1), () => W.drawStudy(1), () => W.drawGallery(1, 0, 40), () => W.drawGlow(CAM(0, 2, 0), 1), () => W.drawGlow(null, NaN)]) assert.equal(call(), 0);
  assert.equal(W.action(null, '大厅'), null);
  assert.equal(W.castLumos(), true);
  assert.equal(W.setEnabled(false), false);
  assert.equal(W.hallBlocks(W.STAND.x, W.STAND.z), false);
});

test('on by default, remembered under its own key, and a stranger to Christmas and to houseMagic', () => {
  const store = new Map(), a = stage({ store });
  assert.equal(a.W.KEY, 'house.wizardry.v1');
  assert.equal(a.W.isEnabled(), true);
  assert.equal(store.size, 0, 'looking writes nothing');
  a.W.setEnabled(false);
  assert.deepEqual([...store.keys()], ['house.wizardry.v1']);
  assert.equal(stage({ store }).W.isEnabled(), false, 'after a reload');
  a.W.setEnabled(true);
  assert.equal(stage({ store }).W.isEnabled(), true);
  const broken = stage();
  broken.env.localStorage.setItem = () => { throw new Error('full'); };
  assert.equal(broken.W.setEnabled(false), false, 'a full disk changes nothing');
  // The Esc menu's one switch, ✨ 奇幻圣诞, drives both; each still works alone, so they part in one line.
  const hub = read('immersion.js');
  assert.ok(hub.includes('window.houseChristmas?.setEnabled(next);\n      window.houseWizardry?.setEnabled(next);'));
  assert.doesNotMatch(hub, /魔法氛围/);
  const code = SRC.replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(code, /houseChristmas|houseMagic|house\.christmas|innerHTML|\beval\(|backdrop-filter|\bfetch\(|addEventListener/);
  assert.doesNotMatch(SRC, /^(async )?function /m, 'no top-level function name to clash with');
});

test('off: 0 draws, 0 lights, 0 prompts, 0 sounds, nothing solid, in every room', () => {
  for (const [scene, album] of [['大厅', false], ['日记室', false], ['照片厅', false], ['', true]]) {
    const s = stage({ scene, album }), { W, log } = s;
    W.setEnabled(false);
    for (let t = 0; t < 3; t += .5) {
      assert.equal(W.drawHall(t) + W.drawStudy(t) + W.drawGallery(t, 13.2, 60) + W.drawGlow(CAM(0, 2, 0), t), 0, scene);
      s.wait(.5);
    }
    assert.equal(W.castLumos(), false);
    assert.equal(W.lumosPulse(), 0);
    for (let x = -11; x <= 11; x += .25) for (let z = -11; z <= 11; z += .25) {
      assert.equal(W.action({ x, z, level: 0, seated: null }, '大厅'), null);
      assert.equal(W.hallBlocks(x, z), false);
    }
    assert.deepEqual([log.draws.length, log.lights.length, log.built, log.uploads, log.audio.contexts], [0, 0, 0, 0, 0], 'not one call');
  }
  // Switched off in the middle of the spell: gone at once, and the chime with it.
  const s = stage();
  s.W.castLumos(); s.wait(1);
  assert.ok(s.W.lumosPulse() > .9);
  s.W.setEnabled(false);
  assert.deepEqual([s.W.lumosPulse(), s.log.audio.faded], [0, 1]);
  s.W.setEnabled(true);
  assert.equal(s.W.lumosPulse(), 0, 'and it does not come back by itself');
});

test('on: few draws, built once, light only where the kid is', () => {
  for (const [scene, album, draw, most] of [['大厅', false, W => W.drawHall, 12], ['日记室', false, W => W.drawStudy, 34], ['照片厅', false, W => W.drawGallery, 6], ['', true, W => W.drawGallery, 6]]) {
    const s = stage({ scene, album }), eye = scene === '日记室' ? CAM(0, 1.7, 2) : CAM(20, 1.7, 2);
    let n = 0;
    for (let t = 0; t < 20; t += .5) { n = Math.max(n, draw(s.W)(t, 13.2, 60)); assert.ok(s.W.drawGlow(scene === '大厅' ? CAM(0, 1.7, 5) : eye, t) > 0); }
    assert.ok(n > 0 && n <= most, `${scene || 'album'}: ${n} draws`);
    const { built } = s.log;
    for (let t = 20; t < 24; t += .5) draw(s.W)(t, 13.2, 60);
    assert.equal(s.log.built, built, 'nothing is built again');
    assert.deepEqual(plain(s.env.drawOrigin), { x: 1, y: 2, z: 3 }, 'the origin is given back');
  }
  const g = stage({ scene: '照片厅' });
  g.W.drawGallery(0, 13.2, 60); g.W.drawGallery(0, 13.2, 80);
  assert.equal(g.log.freed, 3, 'a longer gallery frees the old candles');
  assert.equal(stage({ scene: '厨房' }).W.drawGlow(CAM(0, 2, 0), 1), 0, 'no light in any other room');
});

// ---------------------------------------------------------------- geometry
const ALL = stage().W;
test('every piece: finite, no flat faces, unit normals that agree with the corners, calm colours', () => {
  const batches = [...ALL.pieces().map(n => [n, ALL.items(n)]), ...[0, 1, 2].map(k => ['gallery' + k, ALL.candleItems(ALL.galleryCandles(13.2, 60), k)])];
  assert.ok(batches.length >= 14);
  let faces = 0;
  for (const [name, items] of batches) for (const i of items) {
    assert.match(i.color, /^#[\da-f]{6}$/);
    assert.ok(i.glow >= 0 && i.glow <= 1);
    // Candlelight, brass, walnut and paper: no loud colour, unless it is a flame's.
    const [r, g, b] = [1, 3, 5].map(k => parseInt(i.color.slice(k, k + 2), 16) / 255), high = Math.max(r, g, b), low = Math.min(r, g, b);
    assert.ok(high - low < .75, `${name} ${i.color} is garish`);
    if (i.glow > .7) assert.ok(r >= g && g >= b, `${name}: only warm things shine`);
    for (const [n, p] of i.faces) {
      faces++;
      assert.ok([...n, ...p.flat()].every(Number.isFinite) && p.length === 4, name);
      assert.ok(Math.abs(Math.hypot(...n) - 1) < 1e-6, name);
      const area = cross(minus(p[2], p[0]), minus(p[3], p[1])), size = Math.hypot(...area);
      assert.ok(size > 1e-10, `${name}: a face with no area`);
      assert.ok(area.reduce((s, v, k) => s + v * n[k], 0) / size > .999, `${name}: normal and winding agree`);
    }
  }
  assert.ok(faces > 3000 && faces < 40000, `${faces} faces`);
  for (const [x0, x1] of [[0, 0], [0, 1], [5, 3], [NaN, 4], [0, Infinity], [0, 5], [0, 4000]]) {
    const list = ALL.galleryCandles(x0, x1);
    assert.ok(list.length <= 72 && list.every(c => [c.x, c.y, c.z, c.h, c.r].every(Number.isFinite)), `${x0}..${x1}`);
  }
});

test('candles hang over the void and over the pictures: high, clear of heads, walls and each other', () => {
  const H = ALL.HALL_CANDLES;
  assert.ok(H.length >= 30);
  for (const c of H) assert.ok(Math.hypot(c.x / 5.7, c.z / 7.2) <= 1 && c.y > 6 && c.y + c.h < 9.8, JSON.stringify(c));
  for (const end of [29.2, 47.5, 118]) {
    const G = ALL.galleryCandles(13.2, end);
    for (const c of G) {
      assert.ok(c.x > 13.8 && c.x < end - .6 && c.z > -3.6 && c.z < 0 && c.y > 3.7 && c.y + c.h < 4.8, 'clear of heads and walls');
      if (Math.abs(c.x - 21.2) < 2.8) assert.ok(c.z > -1.3, 'none in front of the name of the room');
    }
    for (const list of [H, G]) list.forEach((a, i) => list.forEach((b, j) => { if (j > i) assert.ok(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) > .25, 'none inside another'); }));
  }
  // The hallway has doors on both walls: candles down both sides, none in front of its name at the way in.
  for (const end of [30.2, 36.2, 60.2, 90.2]) {
    const G = ALL.galleryCandles(13.2, end, true), south = G.filter(c => c.z > 0), north = G.filter(c => c.z < 0);
    for (const c of G) assert.ok(c.x > 13.8 && c.x < end - .6 && Math.abs(c.z) > 1.3 && Math.abs(c.z) < 3.3 && c.y > 3.7 && c.y + c.h < 4.8, JSON.stringify(c));
    assert.ok(north.every(c => c.x > 18.1), 'the name of the hallway is clear');
    const beyond = south.filter(c => c.x > 18.2).length;
    assert.ok(Math.abs(beyond - north.length) <= 1, 'as many on each side');
    G.forEach((a, i) => G.forEach((b, j) => { if (j > i) assert.ok(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) > .25, 'none inside another'); }));
  }
  for (let t = 0; t < 60; t += .5) for (const band of [0, 1, 2]) assert.ok(ALL.bob(band, t).every(v => Math.abs(v) < .09), 'a slow small breath');
});

// Real faces, with the auditor of the hall. Pieces that rest or move together are checked as one.
const world = (items, m = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]) => quads(items).map(f => {
  const points = f.points.map(p => move(m, p)).filter((p, i, all) => i === all.findIndex(q => Math.hypot(...minus(p, q)) < 1e-7));
  let n = [0, 0, 0];
  points.forEach((p, i) => { const q = points[(i + 1) % points.length]; n = n.map((v, k) => v + (p[(k + 1) % 3] - q[(k + 1) % 3]) * (p[(k + 2) % 3] + q[(k + 2) % 3])); });
  const size = Math.hypot(...n);
  return { points, normal: n.map(v => v / size), area: size / 2, look: f.look, glow: 0, group: '', indoor: true };
}).filter(f => f.area > 1e-9);
const show = pairs => pairs.slice(0, 5).map(p => `${p.a.look} | ${p.b.look} ${(p.gap * 1000).toFixed(1)} mm at ${p.at}`).join('\n');

test('no z-fighting inside any piece: wand and stand, candles, books with their leaves, quill, rings', () => {
  const lift = items => items.map(i => ({ ...i }));
  for (const name of ['rest', 'candles0', 'candles1', 'candles2']) {
    const { pairs } = zFights(world(lift(ALL.items(name))), { gap: .004 });
    assert.equal(pairs.length, 0, `${name}\n${show(pairs)}`);
  }
  // Book pages turn: look at many moments. The book hangs tilted, so test it lying flat, lifted off the unseen floor.
  const UP = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 3, 0, 1];
  for (const name of ['book0', 'book1', 'book2', 'quill', 'star']) {
    const { pairs } = zFights(world(ALL.items(name), UP), { gap: .004 });
    assert.equal(pairs.length, 0, `${name}\n${show(pairs)}`);
  }
});

test('the wand and its stand against everything in the hall: at least 12 mm', () => {
  const hall = openHall();
  hall.run(SRC, 'hogwarts-magic.js');
  const { faces, calls } = hall.frame({ doors: 0, x: -7, z: 2 });
  const near = faces.filter(f => f.points.some(p => p[0] < -8.4 && p[2] > .4 && p[2] < 3 && p[1] < 2.2));
  const own = ALL.HALL_CANDLES.length, ours = new Set(quads(ALL.items('rest')).map(f => f.color.slice(1)));
  assert.ok(own && near.some(f => ours.has(f.look)), 'the stand is in the picture');
  const mine = f => f.points.every(p => Math.hypot(p[0] - ALL.STAND.x, p[2] - ALL.STAND.z) < .45) && ours.has(f.look);
  const { pairs } = zFights(near, { gap: .012 }), bad = pairs.filter(p => mine(p.a) !== mine(p.b));
  assert.equal(bad.length, 0, show(bad));
  assert.ok(calls <= 240, `${calls} draw calls with it`);
  hall.run('houseWizardry.setEnabled(false)');
  assert.ok(hall.frame({ doors: 0, record: false }).calls < calls, 'and fewer without');
});

test('the study: nothing before the reading screen, nothing in the way, books that turn their pages', () => {
  const s = stage(), seen = new Set(), leaves = new Set();
  // The screen, as study-screen.js has it, and everybody who looks at it from the floor or the desk.
  assert.match(read('study-screen.js') + read('indoor-villa.js'), /2\.69|1\.9|3\.6/);
  for (let t = 0; t < 40; t += .25) {
    let books = 0, pages = 0;
    for (const [name, m, group] of s.W.studyParts(t)) {
      seen.add(name);
      assert.ok([...m].every(Number.isFinite) && (group === null || typeof group === 'string'));
      if (name.startsWith('book')) books++;
      if (name === 'leaf') { pages++; leaves.add(Math.round(Math.atan2(m[1], m[0]) * 5)); }
      for (const f of quads(s.W.items(name))) for (const q of f.points) {
        const [x, y, z] = move(m, q);
        assert.ok(!(x > -2.6 && x < 1.2 && y > .7 && y < 2.8 && z < 3), `${name} hangs before the screen: ${[x, y, z]}`);
        const desk = z > 4 && x > -.2 && x < 3;
        assert.ok(desk ? y > .9 : y > 2.2, `${name} at ${[x, y, z].map(v => v.toFixed(2))} is in the way of someone walking`);
        assert.ok(z > -5.7 && Math.abs(x) < 8.7 && y < 5.4, `${name} inside the room: ${[x, y, z].map(v => v.toFixed(2))}`);
      }
    }
    assert.ok(books === 3 && pages >= 3 && pages <= 6);
  }
  for (const name of ['book0', 'book1', 'book2', 'leaf', 'quill', 'ring', 'star']) assert.ok(seen.has(name), name);
  assert.ok(leaves.size > 6, 'pages sweep right across');
});

// ---------------------------------------------------------------- the spell
test('E at the stand: only near it, on the ground floor, on foot; the fire keeps its own place', () => {
  const { W } = stage(), { x, z } = W.STAND;
  const at = (dx, dz, more) => W.action({ x: x + dx, z: z + dz, level: 0, seated: null, ...more }, '大厅');
  assert.deepEqual([at(1, 0).id, at(1, 0).verb], ['wizard:lumos', '荧光闪烁']);
  for (const nope of [at(1.4, 0), at(1, 0, { level: 1 }), at(1, 0, { seated: {} }), W.action({ x: x + 1, z }, '花园'), W.action({ x: NaN, z: NaN }, '大厅')]) assert.equal(nope, null);
  for (let a = -2; a < 2; a += .1) for (let b = -2; b < 2; b += .1) if (at(a, b)) assert.ok(Math.hypot(x + a + 9, z + b - 3.1) > 1.2, 'never over the hearth itself');
  assert.equal(W.hallBlocks(x, z), true);
  assert.equal(W.hallBlocks(x + .6, z), false, 'solid, and no wider than it looks');
  let free = 0;
  for (let a = 0; a < 6.283; a += .1) if (!W.hallBlocks(x + Math.cos(a), z + Math.sin(a)) && at(Math.cos(a), Math.sin(a))) free++;
  assert.ok(free > 20, 'there is room to stand by it');
});

test('Lumos: rises, runs outward through the candles as a wave, sends up two strands of light, and goes', () => {
  const s = stage(), { W } = s, far = c => Math.hypot(c.x - W.STAND.x, c.y - W.STAND.y, c.z - W.STAND.z);
  assert.deepEqual([-1, 0, 6.6, 99, NaN].map(a => W.lumosPulse(a)), [0, 0, 0, 0, 0]);
  let last = 0;
  for (let a = 0; a <= 7; a += .01) {
    const v = W.lumosPulse(a);
    assert.ok(v >= 0 && v <= 1 && Math.abs(v - last) < .04, 'smooth');
    last = v;
  }
  assert.equal(W.lumosPulse(2), 1);
  const order = [...W.HALL_CANDLES].sort((a, b) => far(a) - far(b)), arrive = c => { for (let a = 0; a < 7; a += .01) if (W.waveAt(c.x, c.y, c.z, a) > .5) return a; return Infinity; };
  const times = order.map(arrive);
  assert.ok(times.every((t, i) => t < 3.6 && (!i || t >= times[i - 1] - 1e-9)) && times.at(-1) - times[0] > .8, 'the near ones first');
  for (const strand of [0, 1]) {
    let p = null, top = 0;
    for (let u = 0; u <= 1; u += .01) {
      const q = plain(W.sparkPath(u, strand));
      assert.ok(q.every(Number.isFinite) && Math.abs(q[0]) < 10.5 && Math.abs(q[2]) < 10.5 && q[1] > .3 && q[1] < 10.4);
      if (p) assert.ok(Math.hypot(...minus(q, p)) < .9, 'one unbroken line');
      p = q; top = Math.max(top, q[1]);
    }
    const q = W.sparkPath(0, strand);
    assert.ok(Math.hypot(q[0] + 9, q[2] - 4.2) < .5 && top > 9, 'from the hearth to the roof');
  }
  const cards = () => plain(W.fillCards({ room: 'hall' }, CAM(0, 1.7, 5), 3));
  const rest = cards();
  assert.equal(rest[3], 0, 'no emerald while it sleeps');
  assert.equal(W.castLumos(), true);
  assert.equal(W.castLumos(), false, 'one spell at a time');
  s.wait(1.6);
  const lit = cards();
  assert.ok(lit[3] > 20 && lit[2] > rest[2] + 20 && lit[1] > rest[1], 'gold and emerald in the air: ' + lit);
  s.wait(1); assert.equal(W.castLumos(), true, 'again, once the first has sung');
  s.wait(9);
  assert.deepEqual(cards(), rest, 'and the hall is as it was');
  // Whoever asks for less motion gets the light without the fireworks.
  const calm = stage({ reduced: true });
  calm.W.castLumos(); calm.wait(1.5);
  assert.equal(calm.W.fillCards({ room: 'hall' }, CAM(0, 1.7, 5), 3)[3], 0);
});

test('the chime: soft, high, over in three seconds; silent when muted, harmless without audio', () => {
  const s = stage();
  s.W.castLumos();
  const { audio } = s.log;
  assert.equal(audio.tones.length, 18);
  assert.ok(audio.peak <= .04, 'never loud');
  assert.ok(audio.tones.every(t => t.frequency.value > 500 && t.frequency.value < 9000 && t.to > t.from && t.to - 5 < 4.2));
  s.wait(3); s.W.castLumos();
  assert.deepEqual([audio.contexts, audio.faded], [1, 1], 'one context for good; the old chime makes way');
  const m = stage({ muted: true });
  assert.equal(m.W.castLumos(), true);
  assert.deepEqual([m.log.audio.contexts, m.log.audio.tones.length], [0, 0]);
  class Broken { constructor() { throw new Error('no audio device'); } }
  const b = stage({ audio: { AudioContext: Broken, log: {} } });
  assert.equal(b.W.castLumos(), true, 'the light still comes');
  b.wait(1);
  assert.ok(b.W.lumosPulse() > .9);
});

test('lights: finite and bounded in every room at any hour, from any eye', () => {
  const s = stage();
  s.W.drawGallery(0, 13.2, 118);
  for (const room of ['hall', 'study', 'album']) for (const t of [0, 7.7, 3599, 1e6]) for (const eye of [CAM(0, 1.7, 5), CAM(-9.4, 1, 1.6), CAM(40, 3, 0), { eyeWorld: { x: 0, y: 2, z: 0 }, cameraRotation: [1, 0, 0, 0, 1, 0, 0, 0, 1] }]) {
    const n = s.W.fillCards({ room }, eye, t);
    assert.ok(n.every(Number.isInteger) && n.reduce((a, b) => a + b, 0) <= 700, `${room}: ${n}`);
  }
  for (const bad of [null, {}, CAM(NaN, 0, 0)]) assert.ok(s.W.fillCards({ room: 'hall' }, bad, 1).every(v => v === 0));
});

test('wiring: loaded once after touch.js, drawn by its callers, and no top-level name twice', () => {
  const index = read('index.html'), house = index.slice(index.indexOf('<template id="houseScripts">'));
  const scripts = [...house.matchAll(/<script src="([^"]+)"/g)].map(m => m[1]);
  assert.equal(scripts.filter(f => f === 'hogwarts-magic.js').length, 1);
  assert.equal(scripts.indexOf('hogwarts-magic.js'), scripts.indexOf('touch.js') + 1);
  for (const [file, call] of [['house.js', 'drawHall('], ['house.js', 'hallBlocks('], ['indoor-villa.js', 'drawStudy('], ['gallery.js', 'drawGallery('], ['room.js', 'drawGlow('], ['immersion.js', 'action?.(']]) {
    const src = read(file);
    assert.ok(src.includes('houseWizardry.' + call), `${file}: ${call}`);
    assert.ok(src.includes("typeof houseWizardry"), `${file} asks whether it is there`);
  }
  const local = scripts.filter(f => !/^https?:/.test(f)), names = new Map(), twice = [];
  for (const f of local) for (const [, name] of read(f).matchAll(/^(?:async )?function\*? ([A-Za-z_$][\w$]*)/gm)) {
    if (names.has(name)) twice.push(`${name}: ${names.get(name)} and ${f}`);
    names.set(name, f);
  }
  assert.deepEqual(twice, []);
});
