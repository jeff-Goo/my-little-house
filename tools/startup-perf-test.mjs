// Node only: cold-start work (S0). The script loader in index.html, progressive warm-up
// (arcade/warmup.js) on a stub GL, the two-pass packBatchItems against the old one, and
// static checks of the Mac app's keep-alive server.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { load, read } from './hall-test-fixture.mjs';

const INDEX = read('index.html');
const SWIFT = fs.readFileSync(new URL('../desktop/mac/HouseDesktop.swift', import.meta.url), 'utf8');
let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log('  ✓ ' + name); };
const plain = v => JSON.parse(JSON.stringify(v));

// The 77 scripts of the page, in order; warmup.js joins before home.js, immersion.js after it,
// spatial-voice.js after rtc.js, audio-stage.js before stereo.js, holiday-christmas.js after town-games.js.
const SCRIPTS = `games world-core sky outdoor-fx camera-rig house-levels colliders cabinet-art indoor-fx room
  indoor-villa indoor-interactions photo-depth photo-portal photo-tunnel heic view gallery recovery saves backup house
  memories windows reading studio piano-stage study-reader study-screen workbench album-library touch hogwarts-magic viewer-actions
  plotter-files plotter magic town-kit town-landmarks town-plan hall-court town town-zones town-zones/postal-arcade town-zones/citrus-market
  town-zones/swallow-lock town-zones/glass-orchard town-zones/firefly-marsh town-zones/skyship-yard town-zones/star-post
  town-zones/town-atmosphere town-zones/post-isle town-games holiday-christmas lanterns audio-stage stereo entry-door gameroom-decor companion
  starcatch media-rooms cinema-foyer cinema webroom net-protocol avatars cinema-sync rtc spatial-voice coop tvbridge photo-sync net
  warmup home immersion`.split(/\s+/).map(n => n + '.js');
const ZONES = SCRIPTS.filter(s => s.startsWith('town-zones/'));

// ---------------------------------------------------------------- (a) loader
const template = INDEX.match(/<template id="houseScripts">\n([\s\S]*?)<\/template>/);
const loader = INDEX.slice(INDEX.indexOf('</template>')).match(/<script>\n([\s\S]*?)<\/script>/)[1];

function runLoader({ webdriver = false, splash = true } = {}) {
  const inserted = [], rafs = [], timers = [], events = [];
  const nodes = SCRIPTS.map(src => ({ getAttribute: () => src }));
  const env = vm.createContext({
    console, navigator: { webdriver }, Event: class { constructor(type) { this.type = type; } },
    dispatchEvent: e => events.push(e.type),
    requestAnimationFrame: fn => rafs.push(fn), setTimeout: (fn, ms) => timers.push({ fn, ms }),
    document: {
      getElementById: id => id === 'houseScripts' ? { content: { querySelectorAll: () => nodes } }
        : id === 'bootSplash' && splash ? {} : null,
      createElement: () => ({ async: true }), body: { appendChild: s => inserted.push(s) },
    },
  });
  env.window = env;
  vm.runInContext(loader, env);
  return { env, inserted, rafs, timers, events };
}

test('template holds every script in order; nothing loads outside it', () => {
  assert.ok(template);
  assert.deepEqual([...template[1].matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1]), SCRIPTS);
  assert.equal(SCRIPTS.length, 77);
  assert.doesNotMatch(INDEX.replace(template[0], ''), /<script[^>]+src=/);
});

test('loader: after two frames or 150 ms, async=false, in order, once; ready event after the last', () => {
  const run = runLoader();
  assert.equal(run.inserted.length, 0);
  assert.equal(run.env.__houseBooting, true);
  assert.deepEqual(run.timers.map(t => t.ms), [150]);
  run.rafs.shift()();
  assert.equal(run.inserted.length, 0);
  run.rafs.shift()();
  run.timers[0].fn();                                        // the fallback finds it started
  assert.deepEqual(run.inserted.map(s => s.src), SCRIPTS);
  assert.ok(run.inserted.every(s => s.async === false));
  run.inserted.slice(0, -1).forEach(s => s.onload());
  assert.deepEqual(run.events, []);
  run.inserted.at(-1).onload();
  assert.deepEqual(run.events, ['house:scripts-ready']);
  assert.equal(run.env.__houseBooting, false);
  const hidden = runLoader();                                // rAF never fires
  hidden.timers[0].fn();
  assert.equal(hidden.inserted.length, SCRIPTS.length);
  assert.equal(runLoader({ webdriver: true }).inserted.length, SCRIPTS.length);
  assert.equal(runLoader({ splash: false }).inserted.length, SCRIPTS.length);
});

test('net.js waits for the scripts; the splash moves only by transform and opacity', () => {
  assert.match(read('net.js'), /if \(root\.__houseBooting\) root\.addEventListener\('house:scripts-ready', init, \{ once: true \}\);\s*else if/);
  const css = INDEX.slice(INDEX.indexOf('#bootSplash {'), INDEX.indexOf('#bar { display: flex'));
  const names = new Set([...css.matchAll(/animation:([^;}]+)/g)].flatMap(m => m[1].match(/\b[a-z]+[A-Z]\w*\b|\bdolly\b/g) || []));
  assert.ok(names.has('dolly') && names.has('emberFall'));
  for (const name of names) {
    const at = INDEX.indexOf(`@keyframes ${name} `);
    if (at < 0) continue;
    let depth = 0, end = INDEX.indexOf('{', at);
    do { depth += INDEX[end] === '{' ? 1 : INDEX[end] === '}' ? -1 : 0; end++; } while (depth);
    const props = [...INDEX.slice(at, end).matchAll(/([a-z-]+)\s*:/g)].map(m => m[1]);
    // bootFail (last-resort cover removal) and hintShow (a late text) only flip visibility.
    const allowed = ['bootFail', 'hintShow'].includes(name) ? ['opacity', 'visibility'] : ['opacity', 'transform'];
    for (const p of props) assert.ok(allowed.includes(p), `${name}: ${p}`);
  }
});

// ---------------------------------------------------------------- the world on a stub GL
function world() {
  const w = load({ town: false, motion: { matches: true } });
  w.env.performance = performance;
  w.run(`var drawCalls = { town: 0, zones: 0, games: 0 };`);
  w.run(read('outdoor-fx.js'), 'outdoor-fx.js');
  const asVar = f => w.run(read(f).replace(/^const (houseTown\w*) =/m, 'var $1 ='), f);
  for (const f of ['town-kit.js', 'town-landmarks.js', 'town-plan.js', 'town.js', 'town-zones.js']) asVar(f);
  // Zone animations integrate frame time, so two worlds only agree with them switched off.
  w.run(`var noLive = false;
    { const real = houseTownZones;
      houseTownZones = Object.freeze({ ...real, registerZone: def => {
        const live = def.drawLive;
        if (live) def.drawLive = (...a) => noLive ? undefined : live.apply(def, a);
        return real.registerZone(def);
      } }); }`);
  for (const f of [...ZONES, 'town-games.js']) asVar(f);
  w.run(read('entry-door.js'), 'entry-door.js');
  w.run(`for (const [key, name] of [['town', 'houseTown'], ['zones', 'houseTownZones'], ['games', 'houseTownGames']]) {
    const real = globalThis[name];
    globalThis[name] = Object.freeze({ ...real, draw: (...a) => { drawCalls[key]++; return real.draw(...a); } });
  }`);
  w.run(read('warmup.js'), 'warmup.js');
  w.get = code => plain(w.run(code));
  w.warmFrame = (spent = 100) => {
    w.run(`houseWarm.step(performance.now() - ${spent})`);
    w.frame();
    const draws = w.fullFrame();
    w.run('houseWarm.frameDone(1)');
    return draws;
  };
  w.picture = () => {
    w.at(0, 5); w.frame(); w.frame();
    return w.fullFrame().map(d => ({ count: d.count, model: d.model, glow: d.glow, color: d.color,
      textured: !!d.tex, blend: d.blend, alpha: /CONSTANT/.test(d.blend) ? d.alpha : null }));
  };
  return w;
}
const zonesBuilt = w => w.get('houseTownZones.stats().zones.filter(z => z.built).map(z => z.id)');

// ---------------------------------------------------------------- (d) packing
const OLD_PACK = `function oldPackBatchItems(items) {
  const materials = new Map();
  for (const { type = 'box', x, y, z, w, h, d, color, rx = 0, ry = 0, rz = 0, glow = 0, faces: quads } of items) {
    const faces = type === 'faces' ? quads : BATCH_SHAPES.get(type);
    const tint = typeof color === 'string' && /^#[\\da-f]{6}$/i.test(color) ? rgb(color) :
      (Array.isArray(color) || ArrayBuffer.isView(color)) && color.length === 3 ? Array.from(color) : [];
    if (!faces || ![x, y, z, w, h, d, rx, ry, rz, glow].every(Number.isFinite) ||
        Math.min(w, h, d) <= 0 || glow < 0 || glow > 1 ||
        tint.length !== 3 || !tint.every(v => Number.isFinite(v) && v >= 0 && v <= 1)) {
      throw new TypeError('Invalid static batch item');
    }
    const key = [...tint, glow].join(',');
    if (!materials.has(key)) materials.set(key, { color: tint, glow, data: [] });
    const { data } = materials.get(key);
    if (type === 'faces') {
      for (const [normal, corners] of faces) {
        for (const i of PACK_QUAD) data.push(...corners[i], ...normal, ...PACK_UV[i]);
      }
      continue;
    }
    const c = Math.cos(rz), s = Math.sin(rz);
    const rotation = rx || ry || rz ? chain(new Float32Array([c,s,0,0, -s,c,0,0, 0,0,1,0, 0,0,0,1]), rotY(ry), rotX(rx)) : BATCH_IDENTITY;
    for (const face of faces) {
      const n = face.length;
      for (let i = 0; i < n; i++) {
        const a = face[i][0] * w, b = face[i][1] * h, c = face[i][2] * d;
        for (let k = 0; k < 3; k++) PACK[i * 3 + k] = rotation[k]*a + rotation[4 + k]*b + rotation[8 + k]*c;
      }
      const ux = PACK[3] - PACK[0], uy = PACK[4] - PACK[1], uz = PACK[5] - PACK[2];
      const vx = PACK[6] - PACK[0], vy = PACK[7] - PACK[1], vz = PACK[8] - PACK[2];
      const nx = uy*vz - uz*vy, ny = uz*vx - ux*vz, nz = ux*vy - uy*vx, len = Math.hypot(nx, ny, nz);
      for (const i of n === 3 ? PACK_TRI : PACK_QUAD) {
        data.push(PACK[i * 3] + x, PACK[i * 3 + 1] + y, PACK[i * 3 + 2] + z, nx / len, ny / len, nz / len,
          PACK_UV[i][0], PACK_UV[i][1]);
      }
    }
  }
  const ranges = [];
  const vertices = new Float32Array(Array.from(materials.values()).reduce((size, m) => size + m.data.length, 0));
  let offset = 0;
  for (const { color, glow, data } of materials.values()) {
    vertices.set(data, offset);
    ranges.push({ color, glow, first: offset / 8, count: data.length / 8 });
    offset += data.length;
  }
  return { vertices, ranges };
}`;
const bytes = a => Buffer.from(a.buffer, a.byteOffset, a.byteLength);

test('packBatchItems and mesh() are byte-identical to the old push() versions', () => {
  const w = world();
  w.run(OLD_PACK);
  const checked = { batches: 0, floats: 0, lists: [] };
  const same = (items) => {
    const a = w.env.oldPackBatchItems(items), b = w.env.newPack(items);
    assert.ok(bytes(a.vertices).equals(bytes(b.vertices)), 'vertex bytes');
    assert.deepEqual(plain(b.ranges), plain(a.ranges), 'ranges');
    checked.batches++;
    checked.floats += a.vertices.length;
    return b;
  };
  w.env.newPack = w.env.packBatchItems;
  w.env.packBatchItems = items => { checked.lists.push(items.slice()); return same(items); };
  w.run('houseTownZones.init()');                            // every zone's static items and the apron
  w.picture();                                               // town, live batches, hall
  const town = w.run('houseTown.items().town');
  assert.ok(town.length > 200);                           // lanes, fences, posts and trees moved to town-plan
  same(town);
  // Ready-made faces, triangles, rotations, typed colours and repeated materials.
  same(w.run(`[
    { x: 1, y: 2, z: 3, w: 1, h: 2, d: 3, color: '#a0b0c0', rx: .3, ry: -1.1, rz: 2 },
    { type: 'roof', x: 0, y: 0, z: 0, w: 2, h: 1, d: 2, color: new Float32Array([.1, .2, .3]), glow: .4 },
    { type: 'disc', x: -4, y: 1, z: 0, w: 2, h: 2, d: 1, color: [1, 1, 1] },
    { type: 'faces', x: 0, y: 0, z: 0, w: 1, h: 1, d: 1, color: '#a0b0c0', faces: BOX_FACES },
    { x: 9, y: 9, z: 9, w: 1, h: 1, d: 1, color: '#a0b0c0' }]`));
  assert.throws(() => w.env.newPack(w.run(`[{ x: 0, y: 0, z: 0, w: 0, h: 1, d: 1, color: '#000000' }]`)), /Invalid static batch item/);
  assert.ok(checked.batches > 20, String(checked.batches));

  const faces = w.run('BOX_FACES');
  const before = w.sim.uploads.length;
  w.run('mesh(BOX_FACES)');
  const old = [];
  for (const [n, c] of faces) {
    const uv = [[0, 1], [1, 1], [1, 0], [0, 0]];
    for (const i of [0, 1, 2, 0, 2, 3]) old.push(...c[i], ...n, ...uv[i]);
  }
  assert.ok(bytes(w.sim.uploads[before].data).equals(bytes(new Float32Array(old))));

  const lists = checked.lists.sort((a, b) => b.length - a.length).slice(0, 12);
  const clock = fn => { const t = performance.now(); for (let k = 0; k < 15; k++) lists.forEach(fn); return (performance.now() - t) / 15; };
  clock(w.env.oldPackBatchItems); clock(w.env.newPack);      // warm the JIT
  console.log(`    packing the 12 largest lists: old ${clock(w.env.oldPackBatchItems).toFixed(1)} ms, new ${clock(w.env.newPack).toFixed(1)} ms` +
    ` (${checked.batches} batches, ${checked.floats} floats compared)`);
});

// ---------------------------------------------------------------- (b) warm-up
test('first frame draws no town; after the slices the picture equals the un-warmed one', () => {
  const cold = world(), warm = world();
  warm.run('houseWarm.begin()');
  warm.at(0, 5);
  assert.equal(warm.get('houseWarm.core()'), false);
  const first = warm.warmFrame();
  assert.deepEqual(warm.get('drawCalls'), { town: 0, zones: 0, games: 0 });
  assert.deepEqual(zonesBuilt(warm), []);
  assert.equal(warm.get('houseTown.debug().built'), false);
  assert.ok(first.length > 50, 'the hall is there');

  let frames = 1, coreAt = 0;
  while (!warm.get('houseWarm.stats().done')) {
    const before = warm.get('houseWarm.stats().slices.length');
    warm.warmFrame();                                        // a late frame: one slice only
    assert.equal(warm.get('houseWarm.stats().slices.length') - before, 1, 'one slice per late frame');
    if (!coreAt && warm.get('houseWarm.core()')) {
      coreAt = frames + 1;
      assert.equal(warm.get('houseTown.debug().built'), true);
      assert.deepEqual(zonesBuilt(warm), [], 'zones come after the doors open');
    }
    assert.ok(++frames < 120);
  }
  assert.ok(coreAt > 1 && coreAt < frames);
  assert.equal(zonesBuilt(warm).length, ZONES.length);
  assert.ok(warm.get('drawCalls.town') > 0 && warm.get('drawCalls.zones') > 0 && warm.get('drawCalls.games') > 0);
  // Every draw, live pieces included, in the same order with the same mesh and material...
  const shapes = list => list.map(({ model, ...d }) => d);
  assert.deepEqual(shapes(warm.picture()), shapes(cold.picture()));
  // ...and without the time-integrating zone animations, at exactly the same places.
  for (const w of [warm, cold]) w.run('noLive = true');
  assert.deepEqual(warm.picture(), cold.picture());
  const slices = warm.get('houseWarm.stats().slices').filter(s => !s.name.startsWith('wing'));
  const top = slices.slice().sort((a, b) => b.ms - a.ms).slice(0, 5);
  console.log(`    ${frames} frames (core at ${coreAt}); ${slices.length} build slices, ` +
    `${slices.reduce((n, s) => n + s.ms, 0).toFixed(0)} ms in all, longest: ` +
    top.map(s => `${s.name} ${s.ms.toFixed(1)}`).join(', '));
});

test('pace: a second slice only in a young frame, three near the door, none while playing', () => {
  const w = world();
  w.run('houseWarm.begin()');
  w.at(0, 5);
  w.warmFrame();
  while (!w.get('houseWarm.core()')) w.warmFrame();
  const count = () => w.get('houseWarm.stats().slices.length');
  let n = count();
  w.run('playing = true');
  w.run('houseWarm.step(performance.now())');
  assert.equal(count(), n);
  w.run('playing = false; performance = { now: () => 1000 }');
  w.run('houseWarm.step(999)');
  assert.equal(count() - n, 2);
  n = count();
  w.run('houseWarm.step(990)');
  assert.equal(count() - n, 1);
  n = count();
  w.run('kid.z = 13; houseWarm.step(990)');
  assert.equal(count() - n, 3);
  n = count();
  w.run('houseWarm.step(980)');                              // 20 ms spent: no extra slice
  assert.equal(count() - n, 1);
});

test('the game room arrives as room, six cabinets, then all twelve', () => {
  const env = vm.createContext({ console, performance, kid: { x: 0, z: 0 },
    visibleWings: () => ['游戏室', '花园'] });
  env.window = env;
  vm.runInContext(read('warmup.js'), env);
  const W = env.window.houseWarm, state = () => [W.wing('游戏室'), W.cabinets(12), W.wing('花园')];
  W.begin();
  W.step(0);
  assert.deepEqual(state(), [false, 0, false]);
  const seen = [];
  for (let i = 0; i < 4; i++) { W.step(0); seen.push(state()); }
  assert.deepEqual(seen, [[true, 0, false], [true, 6, false], [true, 12, false], [true, 12, true]]);
});

// ---------------------------------------------------------------- (c) flush and legacy
test('flush: z = 18, the door sensor, travel or a saved spawn outdoors build all in one frame', () => {
  for (const trigger of [
    w => w.run('kid.z = 18'),                                // walking out, or a saved spawn outdoors
    w => w.run('houseEntry.update(.1, [{ x: 0, z: 20 }])'),
    w => w.run(`houseTownGames.activate && houseWarm.flush('travel')`),
  ]) {
    const w = world();
    w.run('houseWarm.begin()');
    w.at(0, 5);
    trigger(w);
    w.run('houseWarm.step(performance.now())');
    assert.equal(w.get('houseWarm.stats().done'), true);
    assert.equal(zonesBuilt(w).length, ZONES.length);
    assert.equal(w.get('houseTown.debug().built'), true);
    assert.ok(w.get('houseWarm.core() && houseWarm.wing("花园") && houseWarm.games()'));
  }
  assert.match(read('town-games.js'), /function travelTo[^\n]*\n[^\n]*\n\s*if \(typeof houseWarm !== 'undefined'\) houseWarm\.flush\('travel'\)/);
  for (const f of ['home.js', 'net.js']) assert.match(read(f), /houseWarm\.flush\('relocate'\)/);
});

test('without begin() everything is ready and builds lazily, as before', () => {
  const w = world();
  assert.deepEqual(w.get(`[houseWarm.core(), houseWarm.outdoor(0, 5), houseWarm.wing('花园'), houseWarm.cabinets(12),
    houseWarm.games(), houseWarm.deferring()]`), [true, true, true, 12, true, false]);
  w.run('houseWarm.step(0); houseWarm.flush()');
  assert.deepEqual(zonesBuilt(w), []);
  w.picture();
  assert.equal(zonesBuilt(w).length, ZONES.length);
});

test('wiring: begin before the loop, step before the clear, doors open on core()', () => {
  const home = read('home.js'), room = read('room.js');
  assert.match(home, /houseWarm\.begin\(\);\nrequestAnimationFrame\(loop\);/);
  assert.match(home, /!houseWarm\.core\(\)\) requestAnimationFrame\(whenBuilt\)/);
  assert.ok(room.indexOf('houseWarm.step(frameStart)') < room.indexOf('gl.clearColor(0.09'));
  assert.ok(room.indexOf('houseWarm.step(frameStart)') > room.indexOf('if (!playing) {', room.indexOf('function loop(')));
});

// ---------------------------------------------------------------- (e) Mac app
test('HouseDesktop.swift: keep-alive, bounded cache, delayed splash fallback', () => {
  assert.match(SWIFT, /Connection: keep-alive\\r\\nKeep-Alive: timeout=15/);
  const keep = SWIFT.slice(SWIFT.indexOf('if let next = keepAlive {'), SWIFT.indexOf('connection.send(content: payload, contentContext: .finalMessage'));
  assert.match(keep, /contentContext: \.defaultMessage, isComplete: true/);
  assert.doesNotMatch(keep, /contentContext: \.finalMessage/);
  assert.match(keep, /removeValue\(forKey: next\.id\)\?\.cancel\(\)[\s\S]*self\.arm\(next\.id[\s\S]*self\.receive\(connection, next\.id, next\.rest\)/);
  assert.match(SWIFT, /request\[2\] == "HTTP\/1\.1" && !connectionTokens\.contains\("close"\)/);
  assert.match(SWIFT, /cacheTypes: Set<String> = \["html", "js", "css", "json", "svg"\]/);
  assert.match(SWIFT, /cacheFileLimit = 2 \* 1024 \* 1024/);
  assert.match(SWIFT, /cacheTotalLimit = 24 \* 1024 \* 1024/);
  assert.match(SWIFT, /self\?\.prewarm\(\)\s*\n\s*if let port/);
  assert.match(SWIFT, /case \.failed:\s*\n\s*self\?\.idleTimeouts\.removeValue/);
  assert.match(SWIFT, /asyncAfter\(deadline: \.now\(\) \+ 0\.5\) \{ \[weak self\] in self\?\.liftSplash\(\) \}/);
  // The old guards are all still there.
  for (const guard of ['values("host") == ["\\(loopback):\\(port.rawValue)"]', 'file.path.hasPrefix(root.path + "/")',
    '!$0.hasPrefix(".")', 'resolvingSymlinksInPath()', 'if target == "/tv-stream"', 'buffer.count) > 16_384']) {
    assert.ok(SWIFT.includes(guard), guard);
  }
});

console.log(`startup-perf: ${passed} passed`);
