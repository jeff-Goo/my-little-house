// Node only: arcade/town-games.js in bare vms, its collisions against the real town, and the
// v1 launcher messages in arcade/room.js.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const url = f => new URL('../arcade/' + f, import.meta.url);
const read = f => fs.readFileSync(url(f), 'utf8');
const SRC = read('town-games.js'), ROOM = read('room.js');
let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log('  ✓ ' + name); };
const plain = v => JSON.parse(JSON.stringify(v));

function load(globals = {}, files = []) {
  const ctx = vm.createContext({ ...globals });
  vm.runInContext([...files.map(read), SRC].join('\n;\n'), ctx);
  return { ctx, G: ctx.houseTownGames };
}
const storage = (map = new Map()) => ({ map, getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, v) });

const zoneFiles = ['town-kit.js', 'town-landmarks.js', 'town-plan.js', 'town.js', 'town-zones.js', ...fs.readdirSync(url('town-zones')).map(f => 'town-zones/' + f)];
const town = load({ console }, zoneFiles);
vm.runInContext('globalThis.town = houseTown; globalThis.zones = houseTownZones;', town.ctx);
const { town: T, zones: Z } = town.ctx;
const solidTown = (x, z) => !!(T.blocks?.(x, z) || Z.blocks(x, z, .45));

test('bare VM load, frozen API, no innerHTML or eval', () => {
  const { G } = load();
  assert.ok(Object.isFrozen(G) && Object.isFrozen(G.MANIFEST) && G.MANIFEST.every(m => Object.isFrozen(m) && Object.isFrozen(m.door)));
  for (const k of ['MANIFEST', 'DIRECTORY', 'STAR_POST', 'POST_ISLE', 'draw', 'blocks', 'nearest', 'activate', 'pickBoxes',
    'openDirectory', 'recordScore', 'getScores', 'completedCount', 'debug']) assert.ok(k in G, k);
  assert.equal(G.draw(), 0);
  assert.equal(G.openDirectory(), false);
  assert.doesNotMatch(SRC, /innerHTML|outerHTML|insertAdjacentHTML|\beval\s*\(|new Function|https?:\/\//);
});

test('manifest: five unique games, in the town, clear of the door and ramp', () => {
  const { G } = load();
  assert.deepEqual(plain(G.MANIFEST.map(m => m.id)), ['sunset-circuit', 'liars-tavern', 'splash-dash', 'fire-ice', 'starlight-arena']);
  for (const m of G.MANIFEST) {
    const { x, z } = m.door;
    assert.ok(x >= -54 && x <= 54 && z >= 22.32 && z <= 96, m.id);
    assert.ok(Math.abs(x) > 2.8 || z > 23.9, m.id);
    assert.equal(m.url, `./games/${m.id}/index.html`);
    assert.equal(m.ready, fs.existsSync(url(m.url.slice(2))), `${m.id}: set ready once its page exists`);
  }
  assert.deepEqual(plain(G.DIRECTORY), { x: 4.4, z: 25 });
});

test('every cottage doorway apron is clear of all cottages, on level ground, with no collider', () => {
  const { G } = load();
  assert.equal(T.COTTAGES.length, 6);
  for (const m of G.MANIFEST) {
    const { x, z } = m.door;
    for (const c of T.COTTAGES) {
      const dx = Math.max(Math.abs(x - c.x) - c.w / 2, 0), dz = Math.max(Math.abs(z - c.z) - c.d / 2, 0);
      assert.ok(Math.hypot(dx, dz) >= .45, `${m.id} apron inside a cottage at ${c.x},${c.z}`);
    }
    // The door face is a real cottage's lane-side wall, 0.6 behind the apron.
    assert.ok(T.COTTAGES.some(c => Math.abs(c.x - Math.sign(c.x) * c.w / 2 - m.wall) < 1e-9
      && Math.abs(c.z - z) <= c.d / 2), `${m.id} door face`);
    assert.ok(Math.abs(Math.abs(m.wall - x) - .6) < 1e-9, `${m.id} apron depth`);
    assert.ok(!solidTown(x, z) && !G.blocks(x, z, .45), `${m.id} apron blocked`);
    assert.ok(Math.abs((Z.elevation(x, z) ?? -1.2) + 1.2) < .05, `${m.id} uneven`);
  }
  for (const s of G.debug().spots) {
    const [x, z] = s.stand;
    assert.ok(!solidTown(x, z) && !G.blocks(x, z, .45), `${s.id} stand blocked`);
    assert.equal(G.nearest(x, z)?.id, s.id);
  }
});

test('nearest() and blocks()', () => {
  const { G } = load();
  assert.equal(G.nearest(0, 15), null);
  assert.equal(G.nearest(NaN, 30), null);
  assert.equal(G.nearest(0, 40), null);
  assert.equal(G.nearest(4.4, 26.3).type, 'directory');
  assert.ok(G.MANIFEST.every(m => m.ready === true && /开始游玩/.test(G.nearest(m.door.x, m.door.z).prompt)));
  assert.equal(G.nearest(11.7, 30.25)?.id, 'liars-tavern');               // hero radius 1.3
  assert.equal(G.nearest(-11.6, 34.75), null);                            // others 1.1
  assert.equal(G.nearest(0, 82), null, 'the Star Post letter prompt keeps its spot');
  assert.ok(G.blocks(4.4, 25) && !G.blocks(3.2, 25.5) && !G.blocks(0, 24.5));
  for (const old of [[-42, 30], [39, 26], [-32, 56], [38.5, 52.5], [40.5, 84]]) assert.ok(!G.blocks(...old, .45));
  assert.deepEqual(plain(G.MANIFEST.filter(m => m.seamless).map(m => m.id)), ['sunset-circuit', 'liars-tavern', 'splash-dash', 'fire-ice', 'starlight-arena']);
  assert.equal(G.pickBoxes().length, 7);
  for (const [, min, max] of G.pickBoxes()) assert.ok(min.every((v, i) => v < max[i]));
});

test('scores: validation, best value, 0..5 completion, persistence', () => {
  const store = storage();
  const { G } = load({ localStorage: store });
  assert.equal(G.completedCount(), 0);
  for (const bad of [NaN, Infinity, '5', null, undefined]) assert.equal(G.recordScore('fire-ice', bad), false);
  assert.equal(G.recordScore('nope', 1), false);
  G.MANIFEST.forEach((m, i) => { assert.ok(G.recordScore(m.id, 100)); assert.equal(G.completedCount(), i + 1); });
  for (const m of G.MANIFEST) assert.equal(m.better, 'high', m.id);          // every game reports points
  G.recordScore('sunset-circuit', 80); G.recordScore('sunset-circuit', 120);
  assert.equal(G.getScores()['sunset-circuit'].best, 120);
  assert.ok(store.map.has('arcade.liars-tavern.v1'));
  assert.equal(load({ localStorage: store }).G.completedCount(), 5);
  const broken = () => { throw new Error('blocked'); };
  const blocked = load({ localStorage: { getItem: broken, setItem: broken } }).G;
  assert.ok(blocked.recordScore('fire-ice', 3));
  assert.equal(blocked.completedCount(), 1);
});

test('every doorway opens the player with its own game', () => {
  const opened = [];
  const { G } = load({ open: m => opened.push(m.game.id), frameEl: {} });
  for (const m of G.MANIFEST) assert.equal(G.activate(m.id), true);
  assert.deepEqual(opened, plain(G.MANIFEST.map(m => m.id)));
  assert.equal(G.activate('nope'), false);
});

test('v1 postMessage contract in room.js', () => {
  const block = ROOM.slice(ROOM.indexOf('function open(machine)'), ROOM.indexOf('// ---------------------------------------------------------------- movement'));
  const on = {}, sent = [], scores = [];
  const win = { focus() {}, postMessage: (m, origin) => sent.push([m, origin]) };
  const ctx = vm.createContext({
    playing: false, clock: 0, musicOn: false, player: { hidden: true },
    frameEl: { contentWindow: win, src: '', addEventListener: (t, f) => { on[t] = f; } },
    document: { getElementById: () => ({ addEventListener: (t, f) => { on.back = f; } }) },
    addEventListener: (t, f) => { on[t] = f; },
    canvas: null, window: { focus() {} }, clearKeys() {}, reducedMotion: () => true,
    houseTownGames: { recordScore: (g, v) => scores.push([g, v]) },
  });
  vm.runInContext(block, ctx);
  const start = () => ctx.open({ game: { id: 'fire-ice', title: 't', url: 'u' } });
  const say = (data, source = win) => on.message({ data, source });
  start(); on.load();                                     // musicOn is false: the album switch
  assert.deepEqual(plain(sent), [[{ v: 1, type: 'init', game: 'fire-ice', muted: false, reducedMotion: true,
    selfName: '房主', selfShirt: '#e52521', net: null, parentMicOn: false }, '*']]);
  say({ v: 1, type: 'ready', game: 'fire-ice' });
  say({ v: 1, type: 'score', game: 'fire-ice', value: 7 }, {});
  say({ v: 2, type: 'score', game: 'fire-ice', value: 7 });
  say({ v: 1, type: 'score', game: 'splash-dash', value: 7 });
  say({ v: 1, type: 'score', game: 'fire-ice', value: NaN });
  say(null);
  assert.equal(scores.length, 0);
  say({ v: 1, type: 'score', game: 'fire-ice', value: 7 });
  assert.deepEqual(scores, [['fire-ice', 7]]);
  say({ v: 1, type: 'exit', game: 'fire-ice' });
  assert.ok(ctx.player.hidden && ctx.frameEl.src === 'about:blank' && !ctx.playing);
  say({ v: 1, type: 'score', game: 'fire-ice', value: 9 });
  assert.equal(scores.length, 1);
  start(); say('arcade:exit'); assert.equal(ctx.playing, false);
  start(); on.back(); assert.equal(ctx.frameEl.src, 'about:blank');
  // Game sound has its own switch.
  ctx.localStorage = storage(new Map([['gameroom-music', 'off']]));
  const muted = () => { sent.length = 0; start(); on.load(); return sent[0][0].muted; };
  assert.equal(muted(), false, 'album music off never silences a game');
  ctx.localStorage.setItem('house-game-sound', 'off');
  assert.equal(muted(), true);
  assert.equal(ctx.window.houseGameSound.isOff(), true);
  ctx.window.houseGameSound.setOff(false);
  assert.equal(muted(), false);
});

test('wiring: script order, draw, pick, collision, prompt', () => {
  assert.match(read('index.html'), /post-isle\.js"><\/script>\s*<script src="town-games\.js">/);
  assert.match(read('house.js'), /houseTownGames\.draw\(\)/);
  assert.match(read('house.js'), /houseTownGames\.pickBoxes\(\)/);
  assert.match(read('house-levels.js'), /houseTownGames\.blocks\(x, z, R\)/);
  assert.match(ROOM, /houseTownGames\.nearest\(kid\.x, kid\.z\)/);
  assert.match(read('home.js'), /type==='townGame'/);
});

// ---------------------------------------------------------------- the games themselves
const READY = ['sunset-circuit', 'liars-tavern', 'splash-dash', 'fire-ice', 'starlight-arena'];
const page = id => read(`games/${id}/index.html`);
const script = id => page(id).match(/<script>([\s\S]*?)<\/script>/)[1];
// 晚霞赛道 is modular now: its rules are tracks.js + sim.js, loaded the same way in a bare vm.
const core = (id, name) => {
  const c = vm.createContext({});
  if (id === 'sunset-circuit') for (const f of ['tracks.js', 'sim.js']) vm.runInContext(read(`games/${id}/${f}`), c);
  else vm.runInContext(script(id), c);
  return c[name];
};
// A stand-in DOM: every property is another stand-in, every call returns one.
function stub(store = {}) {
  return new Proxy(function () {}, {
    get: (_, k) => k === Symbol.toPrimitive ? () => 0 : k in store ? store[k] : (store[k] = stub()),
    set: (_, k, v) => { store[k] = v; return true; },
    apply: () => stub(), construct: () => stub(),
  });
}

// The tavern, Splash Dash and 砂城 are several local classic scripts plus the vendored three.js (their rules
// live in their own tools/*-test.mjs files); the other games are one page each.
const MODULAR = { 'sunset-circuit': 10, 'liars-tavern': 11, 'splash-dash': 11, 'fire-ice': 9, 'starlight-arena': 20 };   // script tags per page
const NO_THREE = new Set(['fire-ice']);                              // plain canvas; rules in tools/fire-ice-test.mjs
const scripts = id => [...page(id).matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1]);

test('enabled games: files exist, self-contained, no eval or innerHTML', () => {
  const { G } = load();
  assert.deepEqual(plain(G.MANIFEST.filter(m => m.ready).map(m => m.id)), READY);
  const banned = /https?:\/\/|innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\s*\(|new Function/;
  const network = /<link[^>]+href=|@import|\bfetch\(|XMLHttpRequest|WebSocket/;
  for (const id of READY) {
    const html = page(id).replaceAll("'http://www.w3.org/2000/svg'", '');     // a namespace name, never fetched
    assert.doesNotMatch(html, banned, id);
    assert.doesNotMatch(html, network, id);
    if (!MODULAR[id]) { assert.doesNotMatch(html, /<script[^>]+src=/, id); continue; }
    const srcs = scripts(id);
    assert.ok((NO_THREE.has(id) || srcs.includes('../../vendor/three.min.js')) && srcs.length === MODULAR[id], id);
    assert.equal(html.match(/<script/g).length, srcs.length, 'classic external scripts only');
    for (const src of srcs) {
      assert.match(src, /^(\.\.\/\.\.\/vendor\/)?[\w.-]+\.js$/, src);
      // Their audio.js may fetch its own recordings, and nothing else.
      // The SVG namespace is a name, not an address.
      const code = read(`games/${id}/${src}`).replace("globalThis.fetch('./sfx/' + fileOf(name))", '')
        .replaceAll("'http://www.w3.org/2000/svg'", '');
      if (!src.includes('vendor')) { assert.doesNotMatch(code, banned, src); assert.doesNotMatch(code, network, src); }
    }
  }
});

test('enabled games boot and announce ready', () => {
  for (const id of READY) {
    const sent = [], parent = { postMessage: m => sent.push(m) };
    const window = stub({ parent, matchMedia: () => ({ matches: false }) });
    const context = vm.createContext({ window, document: stub(), localStorage: storage(), performance,
      location: {}, setTimeout: () => 0, clearTimeout() {} });
    // Without WebGL (no THREE here) the 3D games still have to lift the doorway light.
    if (MODULAR[id]) for (const src of scripts(id)) {
      if (!src.includes('vendor')) vm.runInContext(read(`games/${id}/${src}`), context);
    } else vm.runInContext(script(id), context);
    assert.deepEqual(plain(sent), [{ v: 1, type: 'ready', game: id }], id);
  }
});

test('sunset-circuit: three laps finish, checkpoints block shortcuts, rivals are beatable but quick', () => {
  const C = core('sunset-circuit', 'CircuitCore');
  const s = C.create(), p = s.player;
  for (let n = 0; !s.finished; n++) {
    assert.ok(n < 60 * 150, 'race never finished');
    const t = C.spot(C.track[p.i].s + 16), d = C.wrap(Math.atan2(t.x - p.x, t.z - p.z) - p.h);
    C.step(s, { up: true, left: d > .05, right: d < -.05 });
  }
  assert.equal(p.lapTimes.length, 3);
  assert.ok(C.rank(s) >= 2, 'holding the throttle alone should not win');
  assert.ok(s.rivals.every(r => r.progress > C.LENGTH * 2.5), 'rivals stay close');
  assert.equal(C.score(60, 1), 1440);
  assert.equal(C.score(500, 4), 100);
  const cheat = C.create();                                  // jumping ahead on the track earns no lap
  cheat.count = 0;
  for (const i of [300, 410, 2]) { Object.assign(cheat.player, { x: C.track[i].x, z: C.track[i].z, i }); C.step(cheat, {}); }
  assert.equal(cheat.player.lap, 0);
  const drift = C.create(); drift.count = 0; drift.player.v = 30;
  for (let i = 0; i < 60; i++) C.step(drift, { up: true, right: true, drift: true });
  assert.ok(drift.player.charge > .3);
  C.step(drift, { up: true });
  assert.ok(drift.player.boost > 0 && drift.player.charge === 0);
});

console.log(`town-games: ${passed} passed, 0 failed`);
