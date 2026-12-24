// Node only: the Christmas season (arcade/holiday-christmas.js, arcade/christmas.css, its hub row in immersion.js)
// and the open front of the town it decorates.
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { load, read } from './hall-test-fixture.mjs';

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log('  ✓ ' + name); };
const plain = v => JSON.parse(JSON.stringify(v));
const SRC = read('holiday-christmas.js'), CSS = read('christmas.css'), IMMERSION = read('immersion.js');

class Node {
  constructor(tag = 'div') { this.tagName = tag.toUpperCase(); this.children = []; this.dataset = {}; this.attrs = {}; this.on = {}; this.className = ''; this._text = '';
    this.classList = { add() {}, remove() {}, toggle() {} }; }
  set textContent(v) { this._text = String(v); }
  get textContent() { return this._text + this.children.map(c => c.textContent).join(''); }
  appendChild(c) { this.children.push(c); c.parent = this; return c; }
  replaceChildren() { this.children = []; }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(c => c !== this); }
  setAttribute(k, v) { this.attrs[k] = v; }
  addEventListener(type, fn) { this.on[type] = fn; }
  focus() {}
  all() { return this.children.flatMap(c => [c, ...c.all()]); }
}
// The module in a small page: storage, a body for the card, an AudioContext that counts itself.
function page({ store = {}, extra = {}, active = false, muted = false } = {}) {
  const body = new Node('body'), nodes = { houseHub: new Node(), houseHubCard: new Node() }, sound = { contexts: 0, notes: 0 };
  const param = () => ({ value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} });
  const env = vm.createContext({ console, performance: { now: () => 0 },
    localStorage: { getItem: k => k in store ? store[k] : null, setItem: (k, v) => { store[k] = String(v); } },
    document: { body, activeElement: null, createElement: t => new Node(t), getElementById: id => nodes[id] || null },
    navigator: { userActivation: { hasBeenActive: active } }, houseGameSound: { isOff: () => muted },
    AudioContext: class { constructor() { sound.contexts++; this.currentTime = 0; this.destination = {}; }
      createOscillator() { sound.notes++; return { frequency: param(), connect() {}, start() {}, stop() {} }; }
      createGain() { return { gain: param(), connect() {} }; } },
    setTimeout: () => 1, clearTimeout() {}, scene: '大厅', kid: { x: 0, y: 0, z: 26, level: 0 }, ...extra });
  env.window = env;
  vm.runInContext(SRC, env);
  return { env, store, body, nodes, sound, X: env.houseChristmas };
}
const fly = (X, seconds, state = { outdoors: true }) => { for (let t = 0; t < seconds; t += 1 / 30) X.tick(1 / 30, state); };

test('bare VM: loads with nothing at all, touches nothing, frozen API, no unsafe code', () => {
  const ctx = vm.createContext({});
  vm.runInContext(SRC + '\n;globalThis.X = houseChristmas;', ctx);
  const { X } = ctx;
  assert.ok(Object.isFrozen(X) && Object.isFrozen(X.OUTFITS));
  assert.equal(X.DEFAULT_ENABLED, true);
  assert.deepEqual([X.drawOutdoor(0), X.drawHall(0), X.drawSnow(null, 0), X.drawSanta(0), X.drawOutfit(1, [], false)], [0, 0, 0, 0, 0]);
  assert.equal(X.warmSteps().length, 0);
  // Every global that would be a side effect throws if it is read while loading.
  const trap = {};
  for (const name of ['document', 'localStorage', 'gl', 'AudioContext', 'navigator', 'fetch'])
    Object.defineProperty(trap, name, { get() { throw new Error(name + ' touched at load'); } });
  vm.runInContext(SRC, vm.createContext(trap));
  assert.doesNotMatch(SRC, /innerHTML|outerHTML|insertAdjacentHTML|\beval\s*\(|new Function|Math\.random|fetch\(/);
  assert.doesNotMatch(CSS, /backdrop-filter|@import|url\(/);
});

test('the switch: stored, on by default, and off leaves nothing behind', () => {
  assert.equal(page({ store: { 'house-season-christmas': 'off' } }).X.isEnabled(), false);
  const { X, store, body } = page();
  assert.equal(X.isEnabled(), true);
  X.setOutfit(2);
  assert.equal(X.currentOutfit(), 2);
  assert.ok(X.blocks(0, 33) && X.blocks(5.4, 23.6) && X.blocks(-4.8, 31) && X.hallBlocks(-4.3, 18.3) && X.nearest(3.4, 33));
  assert.ok(!X.blocks(0, 18) && !X.blocks(0, 28), 'only the town, only where something stands');
  X.summonSanta();
  fly(X, 13.6);
  assert.equal(body.children.length, 1);
  X.setEnabled(false);
  assert.equal(store['house-season-christmas'], 'off');
  assert.equal(body.children.length, 0, 'the card goes too');
  assert.equal(X.currentOutfit(), 0);
  assert.ok(!X.blocks(0, 33) && !X.hallBlocks(-4.3, 18.3) && X.nearest(3.4, 33) === null);
  assert.equal(X.summonSanta(), false);
  fly(X, 30);
  assert.equal(X.state().phase, 'idle');
  X.setEnabled(true);
  assert.equal(X.currentOutfit(), 3, 'the outfit Santa brought (the next one along) is remembered');
});

test('nobody is trapped when the tree appears around them', () => {
  const { X } = page({ extra: { kid: { x: 0, y: 0, z: 33.5, level: 0 } } });
  assert.equal(X.blocks(0, 33.6), false);
  assert.equal(X.blocks(5.4, 23.6), true);
});

test('Santa: summon, flight, four gifts, the card and an outfit', () => {
  const { X, body, store } = page();
  assert.equal(X.summonSanta(), true);
  assert.equal(X.summonSanta(), false, 'one Santa at a time');
  assert.equal(X.state().phase, 'flight');
  fly(X, 7);
  const mid = plain(X.santaItems(7));
  assert.ok(mid.some(i => i.color === '#ff2e3b' && i.glow === 1), 'Rudolph leads');
  assert.ok(mid.some(i => Math.abs(i.x) < 6 && Math.abs(i.z - 33) < 4 && i.y > 11), 'over the tree');
  assert.equal(X.state().landed, 0);
  fly(X, 6.6);
  assert.equal(X.state().landed, 4);
  assert.equal(X.state().opened, true);
  assert.ok(X.currentOutfit() >= 1 && X.currentOutfit() <= 4);
  assert.equal(store['house-xmas-outfit'], String(X.currentOutfit()));
  const card = body.children[0];
  assert.equal(card.className, 'xmas-card');
  assert.equal(card.attrs.role, 'status');
  assert.ok(card.textContent.includes('圣诞快乐') && card.textContent.includes(X.OUTFITS[X.currentOutfit() - 1].name));
  assert.equal(X.summonSanta(), true, 'and again, any time');
  fly(X, 30);
  assert.equal(X.state().phase, 'idle');
});

test('Santa comes by himself once, 18 s after stepping outside, and keeps a chosen outfit', () => {
  const { X } = page();
  X.setOutfit(3);
  fly(X, 60, { outdoors: false });
  assert.equal(X.state().summons, 0);
  fly(X, 17);
  assert.equal(X.state().summons, 0);
  fly(X, 2);
  assert.equal(X.state().summons, 1);
  fly(X, 90);
  assert.equal(X.state().summons, 1);
  assert.equal(X.currentOutfit(), 3);
});

test('reduced motion: no flight, the gifts are simply there', () => {
  const { X } = page({ extra: { reducedMotion: () => true } });
  X.summonSanta();
  assert.equal(X.state().phase, 'gifts');
  fly(X, 1);
  assert.equal(X.state().opened, true);
});

test('bells: silent before any interaction and while muted', () => {
  const quiet = page();
  fly(quiet.X, 25);
  assert.equal(quiet.X.state().summons, 1);
  assert.equal(quiet.sound.contexts, 0);
  const muted = page({ active: true, muted: true });
  muted.X.summonSanta();
  assert.equal(muted.sound.contexts, 0);
  const heard = page();
  heard.X.summonSanta();
  assert.equal(heard.sound.contexts, 1);
  assert.ok(heard.sound.notes >= 8);
});

test('outfits: four friends, four different ones, the same answer on every machine', () => {
  const { X } = page(), ids = ['p-delta', 'p-alpha', 'p-charlie', 'p-bravo'];
  const peers = ids.map(peerId => ({ peerId, isSelf: false }));
  assert.deepEqual([...ids].sort().map(id => X.assignOutfitForPlayer(id, peers)), [1, 2, 3, 4]);
  assert.deepEqual([...ids].sort().map(id => X.assignOutfitForPlayer(id, [...peers].reverse())), [1, 2, 3, 4]);
  for (const list of [[], null, undefined, [{ peerId: 'me' }]]) {
    const got = X.assignOutfitForPlayer('me', list);
    assert.ok(Number.isInteger(got) && got >= 1 && got <= 4);
  }
  const four = ids.map(self => {
    const p = page({ extra: { houseNet: { getPeersSnapshot: () => ids.map(peerId => ({ peerId, isSelf: peerId === self })) } } });
    p.X.summonSanta();
    fly(p.X, 14);
    return p.X.currentOutfit();
  });
  assert.deepEqual([...four].sort(), [1, 2, 3, 4]);
  assert.equal(X.setOutfit(9), false);
  assert.deepEqual([0, 0, 0, 0, 0].map(() => X.cycleOutfit()), [1, 2, 3, 4, 0]);
});

const world = () => {
  const w = load();
  w.run(SRC, 'holiday-christmas.js');
  return w;
};
test('all four outfits draw finite matrices and colours; none in first person', () => {
  const w = world();
  for (const id of [1, 2, 3, 4]) {
    const draws = w.drawsOf(`houseChristmas.drawOutfit(${id}, translate(0, 0, 0), false)`);
    assert.ok(draws.length > 5 && draws.length <= 32, `outfit ${id}: ${draws.length} parts`);
    for (const d of draws) {
      assert.ok(d.model.length === 16 && d.model.every(Number.isFinite), `outfit ${id} matrix`);
      assert.ok(d.color.length === 3 && d.color.every(c => c >= 0 && c <= 1), `outfit ${id} colour`);
      assert.ok(d.low > .55 && d.high < 2.75 && Math.max(-d.minX, d.maxX) < .65, `outfit ${id} stays on the kid`);
    }
    assert.equal(w.drawsOf(`houseChristmas.drawOutfit(${id}, translate(0, 0, 0), true)`).length, 0);
  }
  assert.equal(w.drawsOf('houseChristmas.drawOutfit(0, translate(0, 0, 0), false)').length, 0);
});

test('geometry: valid pieces, faces that agree with their normals, nothing under the lawn', () => {
  const { X } = page(), sets = { ...X.items() };
  for (const t of [.5, 4, 7, 9, 12, 13.3, 20, 26.5]) sets['santa ' + t] = X.santaItems(t);
  sets.snow = X.snowItems({ x: 0, y: 1, z: 33 }, 12.5);
  for (const [name, items] of Object.entries(sets)) {
    assert.ok(items.length > 0, name);
    for (const i of items) {
      assert.ok([i.x, i.y, i.z, i.w, i.h, i.d].every(Number.isFinite) && Math.min(i.w, i.h, i.d) > 0, name);
      assert.ok(/^#[\da-f]{6}$/.test(i.color) && i.glow >= 0 && i.glow <= 1, name);
      for (const [n, p] of i.faces || []) {
        assert.ok(p.length === 4 && p.flat().every(Number.isFinite) && Math.abs(Math.hypot(...n) - 1) < 1e-6, name);
        const u = p[2].map((v, k) => v - p[0][k]), v = p[3].map((c, k) => c - p[1][k]);
        assert.ok((u[1] * v[2] - u[2] * v[1]) * n[0] + (u[2] * v[0] - u[0] * v[2]) * n[1] + (u[0] * v[1] - u[1] * v[0]) * n[2] > 0, name + ' winding');
      }
    }
  }
  assert.ok(X.items().outdoor.every(i => i.y + i.h / 2 > -1.2), 'nothing buried');
  assert.ok(sets.snow.every(i => i.z >= 22), 'no snow in the house');
  assert.equal(X.snowItems({ x: 0, y: 2, z: 0 }, 3).length, 0);
  const vertices = Object.fromEntries(Object.entries(X.items()).map(([k, list]) => [k, list.reduce((n, i) => n + (i.faces?.length || 6) * 6, 0)]));
  assert.ok(vertices.outdoor < 80000, `outdoor ${vertices.outdoor}`);
  console.log('    vertices', JSON.stringify(vertices));
});

test('draw budget: outdoors at most 18, hall at most 12, zero when off, nothing rebuilt per frame', () => {
  const w = world(), eye = '{eyeWorld: {x: 0, y: 1, z: 33}}';
  w.run('houseChristmas.summonSanta(); for (let i = 0; i < 240; i++) houseChristmas.tick(1 / 30, {outdoors: true});');
  const outdoor = `houseChristmas.drawOutdoor(1); houseChristmas.drawSnow(${eye}, 1); houseChristmas.drawSanta(1);`;
  const out = w.drawsOf(outdoor).length, hall = w.drawsOf('houseChristmas.drawHall(1)').length;
  assert.ok(out > 8 && out <= 18, `outdoor ${out}`);
  assert.ok(hall > 5 && hall <= 12, `hall ${hall}`);
  assert.equal(w.drawsOf(`houseChristmas.drawSnow(${eye}, 1)`).length, 1);
  const before = w.sim.uploads.length;
  w.run('for (let i = 0; i < 3; i++) { houseChristmas.drawOutdoor(i); houseChristmas.drawHall(i); }');
  assert.equal(w.sim.uploads.length, before);
  w.run('houseChristmas.setEnabled(false)');
  assert.equal(w.drawsOf(outdoor + 'houseChristmas.drawHall(1); houseChristmas.drawOutfit(1, translate(0, 0, 0), false)').length, 0);
  console.log(`    draws: outdoor ${out}, hall ${hall}`);
});

test('Esc hub: a festive row only with the module; it toggles, summons and dresses', () => {
  const hub = p => { vm.runInContext(IMMERSION, p.env); return p; };
  const base = { menuOpen: false, playing: false, houseMap() {}, currentRoomName: () => '小镇' };
  const p = hub(page({ extra: base }));
  const names = () => p.nodes.houseHubCard.all().filter(n => n.tagName === 'BUTTON').map(b => b.dataset.act);
  const press = name => p.nodes.houseHubCard.all().find(n => n.dataset.act === name).on.click();
  p.env.houseImmersion.openHub();
  assert.deepEqual(names(), ['resume', 'map', 'online', 'view', 'saves', 'hall', 'sound', 'xmas', 'santa', 'outfit']);
  press('outfit');
  assert.equal(p.X.currentOutfit(), 1);
  assert.ok(p.nodes.houseHubCard.textContent.includes('圣诞帽'));
  press('xmas');
  assert.equal(p.X.isEnabled(), false);
  assert.deepEqual(names().slice(7), ['xmas'], 'off: only the switch is left');
  press('xmas');
  press('santa');
  assert.equal(p.X.state().phase, 'flight');
  assert.equal(p.env.houseImmersion.hubOpen, false);
  const without = page({ extra: base });
  delete without.env.houseChristmas;
  const ctx = vm.createContext({ ...without.env, console });
  ctx.window = ctx;
  vm.runInContext(IMMERSION, ctx);
  ctx.houseImmersion.openHub();
  assert.ok(!without.nodes.houseHubCard.all().some(n => ['xmas', 'santa', 'outfit'].includes(n.dataset.act)));
});

// ---------------------------------------------------------------- the town around it
const TOWN = ['town-kit.js', 'town-landmarks.js', 'town-plan.js', 'town.js'];
test('the front is open, and with the tree up every venue door is still a walk away', () => {
  const ctx = vm.createContext({ console });
  vm.runInContext([...TOWN, 'holiday-christmas.js'].map(read).join('\n;\n') +
    '\n;Object.assign(globalThis, {T: houseTown, P: houseTownPlan, L: houseTownLandmarks, X: houseChristmas});', ctx);
  const { T, P, L, X } = ctx, boxes = [T.BAKERY, ...T.COTTAGES];
  for (const z of [23.9, 24.5, 25, 26]) for (const [tx, tz] of [[11.8, 29], [-11.6, 33.5]]) for (let i = 0; i <= 400; i++) {
    const x = tx * i / 400, at = z + (tz - z) * i / 400;
    const hit = boxes.find(c => Math.abs(x - c.x) < c.w / 2 && Math.abs(at - c.z) < c.d / 2);
    assert.ok(!hit, `building at ${hit?.x}, ${hit?.z} between the arrival (z ${z}) and ${tx}, ${tz}`);
  }
  assert.ok(T.blocks(0, 33), 'the tree is solid through houseTown.blocks');
  const S = .25, seen = new Set(['0,100']), queue = [[0, 100]];
  while (queue.length) {
    const [i, j] = queue.pop();
    for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const u = i + a, v = j + b, key = u + ',' + v;
      if (seen.has(key) || Math.abs(u * S) > 20 || v * S < 22 || v * S > 60 || T.blocks(u * S, v * S)) continue;
      seen.add(key);
      queue.push([u, v]);
    }
  }
  const near = (x, z) => [...seen].some(k => { const [u, v] = k.split(','); return Math.hypot(u * S - x, v * S - z) < .8; });
  for (const id of plain(L.IDS)) {
    const d = L.door(id);
    assert.ok(near(d.wall - Math.sign(d.wall) * .9, d.z), `${id} cannot be reached`);
  }
  assert.ok(near(3.2, 33), 'the bell cannot be reached');
  // The snow heaps lie on lawn, not on the paths.
  const heaps = X.items().outdoor.filter(i => i.color === '#dce6f2' && i.faces?.length === 11);
  assert.equal(heaps.length, 10);
  for (const i of heaps)
    for (let k = 0; k < 12; k++) {
      const x = i.x + i.w / 2 * Math.cos(k * Math.PI / 6), z = i.z + i.d / 2 * Math.sin(k * Math.PI / 6);
      assert.ok(!P.paved(x, z), `snow on the paving at ${x.toFixed(1)}, ${z.toFixed(1)}`);
    }
  X.setEnabled(false);
  assert.equal(T.blocks(0, 33), false, 'off: the plaza is empty again');
});

console.log(`christmas: ${passed} passed, 0 failed`);
