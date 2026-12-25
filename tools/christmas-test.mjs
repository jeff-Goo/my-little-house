// Node only: the Christmas season (arcade/holiday-christmas.js, arcade/christmas.css, its hub row in immersion.js),
// the gifts, the hats friends throw to each other, and the open front of the town it decorates.
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { load, read } from './hall-test-fixture.mjs';

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log('  ✓ ' + name); };
const plain = v => JSON.parse(JSON.stringify(v));
const SRC = read('holiday-christmas.js'), CSS = read('christmas.css'), IMMERSION = read('immersion.js'), ROOM = read('room.js');

class Node {
  constructor(tag = 'div') { this.tagName = tag.toUpperCase(); this.children = []; this.dataset = {}; this.attrs = {}; this.on = {}; this.className = ''; this._text = '';
    this.classList = { add() {}, remove() {}, toggle() {} }; }
  set textContent(v) { this._text = String(v); }
  get textContent() { return this._text + this.children.map(c => c.textContent).join(''); }
  appendChild(c) { this.children.push(c); c.parent = this; return c; }
  replaceChildren() { this.children = []; }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(c => c !== this); }
  setAttribute(k, v) { this.attrs[k] = v; }
  querySelectorAll(tag) { return this.all().filter(n => n.tagName === tag.toUpperCase()); }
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
const ALL_SETS = { 'house-xmas-bag': '[1,2,3,4]' };       // somebody who has opened every gift
const fly = (X, seconds, state = { outdoors: true }) => { for (let t = 0; t < seconds; t += 1 / 30) X.tick(1 / 30, state); };

const GIFTS_DOWN = 15;                                     // seconds from the bell until all four boxes lie there
const stand = (p, x, z, more = {}) => Object.assign(p.env.kid, { x, z, level: 0, y: z > 21.5 ? -1.2 : 0, face: 0, ...more });
const gift = (p, id) => { const [x, z] = p.X.GIFT_SPOTS[id - 1]; stand(p, x, z - .8); return p.X.nearest(p.env.kid.x, p.env.kid.z); };
const events = p => { const list = []; p.X.onHatEvent(e => { if (e.type !== 'santa') list.push(plain(e)); }); return list; };   // hats only

test('bare VM: loads with nothing at all, touches nothing, frozen API, no unsafe code', () => {
  const ctx = vm.createContext({});
  vm.runInContext(SRC + '\n;globalThis.X = houseChristmas;', ctx);
  const { X } = ctx;
  assert.ok(Object.isFrozen(X) && Object.isFrozen(X.OUTFITS));
  assert.equal(X.DEFAULT_ENABLED, true);
  assert.deepEqual([X.drawOutdoor(0), X.drawHall(0), X.drawSnow(null, 0), X.drawSanta(0), X.drawOutfit(1, [], false)], [0, 0, 0, 0, 0]);
  assert.equal(X.warmSteps().length, 0);
  assert.equal(X.tossHat(), null);
  assert.equal(X.applyRemoteHatEvent(null), false);
  assert.equal(X.setOutfit(1), false, 'nothing is free');
  assert.equal(X.tossHat(), null, 'no kid, no throw');
  assert.equal(X.openBag(), false, 'no page, no bag');
  assert.equal(X.currentOutfit(), 0);
  X.summonSanta();
  fly(X, 20);
  // Every global that would be a side effect throws if it is read while loading.
  const trap = {};
  for (const name of ['document', 'localStorage', 'gl', 'AudioContext', 'navigator', 'fetch'])
    Object.defineProperty(trap, name, { get() { throw new Error(name + ' touched at load'); } });
  vm.runInContext(SRC, vm.createContext(trap));
  assert.doesNotMatch(SRC, /innerHTML|outerHTML|insertAdjacentHTML|\beval\s*\(|new Function|Math\.random|fetch\(/);
  assert.doesNotMatch(CSS, /backdrop-filter|blur\(|@import|url\(/);
});

test('the switch: stored, on by default, and off leaves nothing behind', () => {
  assert.equal(page({ store: { 'house-season-christmas': 'off' } }).X.isEnabled(), false);
  const p = page(), { X, store, body } = p;
  assert.equal(X.isEnabled(), true);
  const { TREE, BELL, HALL_TREE } = X;
  assert.ok(X.blocks(TREE.x, TREE.z) && X.blocks(5.4, 23.6) && X.hallBlocks(HALL_TREE.x, HALL_TREE.z) && X.nearest(BELL.x + 1, BELL.z));
  assert.ok(!X.blocks(0, 18) && !X.blocks(0, 28) && !X.blocks(0, 33), 'only the town, only where something stands');
  X.summonSanta();
  fly(X, GIFTS_DOWN);
  gift(p, 2).run();
  gift(p, 3).run();
  fly(X, 2);
  assert.equal(body.children.length, 1);
  assert.equal(X.state().drops.length, 1);
  X.setEnabled(false);
  assert.equal(store['house-season-christmas'], 'off');
  assert.equal(body.children.length, 0, 'the card goes too');
  const s = X.state();
  assert.deepEqual([X.currentOutfit(), s.drops.length, s.boxes.length, s.sparks, s.phase], [0, 0, 0, 0, 'idle']);
  assert.ok(!X.blocks(TREE.x, TREE.z) && !X.hallBlocks(HALL_TREE.x, HALL_TREE.z) && X.nearest(BELL.x + 1, BELL.z) === null);
  assert.equal(X.summonSanta(), false);
  assert.equal(X.tossHat(), null);
  assert.equal(X.applyRemoteHatEvent({ type: 'drop', dropId: 'a', hatId: 1, x: 0, y: 0, z: 30 }), false);
  fly(X, 30);
  assert.equal(X.state().phase, 'idle');
  X.setEnabled(true);
  assert.equal(X.currentOutfit(), 3, 'next winter the hat is still in the wardrobe');
});

test('nobody is trapped when the tree appears around them', () => {
  const p = page();
  stand(p, 0, p.X.TREE.z + .5);
  assert.equal(p.X.blocks(0, p.X.TREE.z + .6), false);
  assert.equal(p.X.blocks(5.4, 23.6), true);
});

test('Santa brings four gifts that wait on the plaza; nobody gets a hat until they open one', () => {
  const p = page(), { X, body } = p;
  assert.equal(X.currentOutfit(), 0, 'a new player wears nothing');
  assert.equal(X.summonSanta(), true);
  assert.equal(X.summonSanta(), false, 'one Santa at a time');
  assert.equal(X.state().phase, 'flight');
  fly(X, 7);
  const f = X.flightAt(7);
  assert.ok(Math.abs(f.x - X.TREE.x) < 1 && Math.abs(f.z - X.TREE.z) < 4 && f.y > X.TREE.top - 1.2 + 1, 'over the crown of the tree');
  assert.equal(X.state().landed, 0);
  assert.equal(gift(p, 1), null, 'not while it is falling');
  fly(X, GIFTS_DOWN - 7);
  const boxes = X.state().boxes;
  assert.equal(X.state().landed, 4);
  assert.deepEqual(plain(boxes.map(b => b.id)), [1, 2, 3, 4]);
  assert.deepEqual(plain(boxes.map(b => b.hatId)).sort(), [1, 2, 3, 4], 'one of each');
  assert.equal(X.currentOutfit(), 0);
  assert.equal(body.children.length, 0, 'and no card yet');
  fly(X, 600);
  assert.equal(X.state().landed, 4, 'they wait');
  const act = gift(p, 1);
  assert.equal(act.kind, 'gift');
  assert.equal(act.verb, '拆开礼物');
  assert.ok(act.prompt.includes('按 E 拆开圣诞礼物'));
  assert.equal(X.nearest(0, 24), null);
});

test('unboxing: the hat goes on, sparks fly, the card says so; the hat worn before pops out beside you', () => {
  const p = page(), { X, body, store, sound } = p, log = events(p);
  X.summonSanta();
  fly(X, GIFTS_DOWN + 5);
  const rung = sound.notes;
  assert.equal(gift(p, 2).run(), true);
  assert.equal(X.currentOutfit(), 2);
  assert.equal(store['house-xmas-outfit'], '2');
  assert.ok(X.state().sparks > 20 && sound.notes > rung);
  const card = body.children[0];
  assert.equal(card.className, 'xmas-card');
  assert.equal(card.attrs.role, 'status');
  assert.ok(card.textContent.includes('圣诞快乐') && card.textContent.includes(X.OUTFITS[1].name));
  assert.equal(X.unbox(2), false, 'only once');
  assert.deepEqual(log.map(e => e.type), ['unbox']);
  fly(X, 2);
  assert.equal(gift(p, 4).run(), true);
  assert.equal(X.currentOutfit(), 4);
  fly(X, 3);
  const [old] = X.state().drops;
  assert.equal(old.hatId, 2);
  assert.ok(old.rest && Math.hypot(old.x - p.env.kid.x, old.z - p.env.kid.z) < 1.6, 'within reach');
  assert.deepEqual(log.map(e => e.type), ['unbox', 'unbox', 'drop']);
  // Alone, all four can be opened: every hat is then on the head or on the floor, none lost.
  for (const id of [1, 3]) { assert.equal(X.unbox(id), true); fly(X, 3); }
  const all = [X.currentOutfit(), ...X.state().drops.map(d => d.hatId)];
  assert.deepEqual(plain(all).sort(), [1, 2, 3, 4]);
  assert.equal(X.state().boxes.length, 0);
});

test('Santa never comes by himself, however long you stand outside', () => {
  const { X } = page({ store: { ...ALL_SETS } });
  X.setOutfit(3);
  fly(X, 600, { outdoors: true });
  assert.deepEqual([X.state().summons, X.state().boxes.length, X.state().phase, X.currentOutfit()], [0, 0, 'idle', 3]);
});

test('online: only the host calls and resets; every screen has the same boxes, and each opens once', () => {
  const host = page(), guest = page(), late = page(), sent = [];
  host.env.houseNet = { isOnline: () => true, isHost: () => true };
  guest.env.houseNet = { isOnline: () => true, isHost: () => false };
  host.X.onHatEvent(e => sent.push(e));
  assert.equal(guest.X.summonSanta(), false);
  assert.equal(guest.X.resetSeasonExperience(), false);
  assert.equal(host.X.summonSanta(), true);
  assert.equal(sent[0].type, 'santa');
  assert.deepEqual(plain(sent[0].gifts), [1, 2, 3, 4].map(id => ({ id, hatId: id, spot: id - 1 })));
  assert.equal(guest.X.applyRemoteHatEvent(plain(sent[0])), true);
  fly(host.X, GIFTS_DOWN); fly(guest.X, GIFTS_DOWN);
  const places = p => plain(p.X.state().boxes.map(b => [b.id, b.hatId, b.x.toFixed(2), b.z.toFixed(2)]));
  assert.deepEqual(places(guest), places(host));
  gift(host, 2).run();
  const unbox = sent.find(e => e.type === 'unbox');
  assert.equal(guest.X.applyRemoteHatEvent(plain(unbox)), true);
  assert.equal(guest.X.applyRemoteHatEvent(plain(unbox)), false, 'already open');
  assert.equal(guest.X.unbox(2), false);
  late.X.applyRemoteHatEvent({ type: 'santa', gifts: plain(sent[0].gifts), opened: [2], late: true });
  assert.deepEqual(plain(late.X.state().boxes.map(b => b.id)), [1, 3, 4]);
  assert.equal(late.X.state().landed, 3, 'already on the plaza');
  assert.deepEqual(plain(host.X.santaGifts().map(g => g.id)), [1, 3, 4]);
  guest.X.setOutfit(0);
  host.X.resetSeasonExperience();
  assert.equal(sent.at(-1).type, 'reset');
  guest.X.applyRemoteHatEvent(plain(sent.at(-1)));
  assert.deepEqual([guest.X.state().boxes.length, guest.X.state().phase], [0, 'idle']);
});

test('an unwrap that arrives before that box has dropped here keeps it from appearing', () => {
  const { X } = page();
  X.applyRemoteHatEvent({ type: 'santa', gifts: [{ id: 1, hatId: 1, spot: 0 }, { id: 2, hatId: 2, spot: 1 }] });
  X.applyRemoteHatEvent({ type: 'unbox', boxId: 2 });
  fly(X, 30);
  assert.deepEqual(plain(X.state().boxes.map(b => b.id)), [1]);
});

test('reduced motion: no flight, the gifts are simply there', () => {
  const p = page({ extra: { reducedMotion: () => true } });
  p.X.summonSanta();
  assert.equal(p.X.state().phase, 'gifts');
  fly(p.X, .1);
  assert.equal(p.X.state().landed, 4);
  assert.equal(gift(p, 1).run(), true);
  assert.equal(p.X.state().sparks, 0);
});

test('bells: silent before any interaction and while muted', () => {
  const quiet = page();
  quiet.X.applyRemoteHatEvent({ type: 'santa', gifts: [{ id: 1, hatId: 1, spot: 0 }] }); fly(quiet.X, 35);      // a friend's host called him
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

test('four friends, four gifts, four different hats, the same boxes on every machine', () => {
  const ids = ['p-delta', 'p-alpha', 'p-charlie', 'p-bravo'];
  const friends = ids.map(self => {
    const p = page({ extra: { houseNet: { getPeersSnapshot: () => ids.map(peerId => ({ peerId, isSelf: peerId === self })) } } });
    p.X.summonSanta();
    fly(p.X, GIFTS_DOWN);
    return p;
  });
  const named = friends.map(p => [1, 2, 3, 4].filter(id => gift(p, id).prompt.includes('写着你名字')));
  assert.ok(named.every(n => n.length === 1));
  assert.deepEqual(plain(named.flat()).sort(), [1, 2, 3, 4], 'a different one for each');
  friends.forEach((p, i) => p.X.onHatEvent(e => friends.forEach((q, j) => j !== i && q.X.applyRemoteHatEvent({ ...plain(e), fromName: ids[i] }))));
  friends.forEach((p, i) => { gift(p, i + 1).run(); fly(p.X, .5); });
  assert.deepEqual(plain(friends.map(p => p.X.currentOutfit())), [1, 2, 3, 4]);
  friends.forEach(p => { fly(p.X, 2); assert.equal(p.X.state().boxes.length, 0, 'opened for everyone'); });
  assert.equal(friends[0].X.setOutfit(9), false);
  assert.equal(friends[0].X.cycleOutfit, undefined, 'no free wardrobe');
});

test('G: the hat leaves the head, flies a parabola, lands on the ground and can be picked up again', () => {
  const p = page({ store: { ...ALL_SETS } }), { X, store } = p, log = events(p);
  stand(p, 0, 26);
  assert.equal(X.tossHat(), null, 'nothing to throw');
  X.setOutfit(1);
  const ev = X.tossHat();
  assert.deepEqual(Object.keys(ev).sort(), ['dropId', 'hatId', 'room', 'vx', 'vy', 'vz', 'x', 'y', 'z']);
  assert.equal(ev.hatId, 1);
  assert.equal(ev.room, '大厅');
  assert.ok(ev.vy > 0 && ev.vz > 3 && Math.abs(ev.vx) < 1e-9, 'forward (face 0 = +z) and up');
  assert.equal(X.currentOutfit(), 0);
  assert.equal(store['house-xmas-outfit'], '0');
  assert.equal(X.tossHat(), null, 'one hat, one throw');
  assert.equal(X.nearest(ev.x, ev.z), null, 'not out of the air');
  const ys = [];
  while (!X.state().drops[0].rest) { ys.push(X.state().drops[0].y); X.tick(1 / 60, { outdoors: true }); assert.ok(ys.length < 400, 'it lands'); }
  const top = Math.max(...ys);
  assert.ok(top > ev.y + .8 && ys.indexOf(top) > 10, 'an arc');
  const d = X.state().drops[0];
  assert.equal(d.y, -1.2, 'on the lawn');
  assert.ok(d.z > 26 + 3 && d.z < 26 + 8, `${(d.z - 26).toFixed(1)} m ahead`);
  stand(p, d.x, d.z + 1);
  const act = X.nearest(d.x, d.z + 1);
  assert.equal(act.verb, '捡起套装');
  assert.equal(act.prompt, '🎅 圣诞老人礼服 · 按 E 捡起');
  assert.equal(act.run(), true);
  assert.equal(X.currentOutfit(), 1);
  assert.equal(X.state().drops.length, 0);
  assert.deepEqual(log.map(e => e.type), ['drop', 'take']);
  assert.equal(log[0].dropId, log[1].dropId);
});

test('E with a hat on swaps: the old one lies beside you, and back again, for ever', () => {
  const p = page({ store: { ...ALL_SETS } }), { X } = p;
  stand(p, 0, 26);
  X.setOutfit(2);
  X.applyRemoteHatEvent({ type: 'drop', dropId: 'friend-1', hatId: 3, room: '大厅', x: 0, y: 1, z: 27, vx: 0, vy: 0, vz: 0, fromName: '小明' });
  fly(X, 2);
  let worn = 2, other = 3;
  for (let i = 0; i < 6; i++) {
    const act = X.nearest(p.env.kid.x, p.env.kid.z);
    assert.equal(act.verb, '互换套装');
    assert.ok(act.prompt.endsWith('按 E 互换'));
    act.run();
    fly(X, 2);
    [worn, other] = [other, worn];
    assert.equal(X.currentOutfit(), worn);
    assert.deepEqual(plain(X.state().drops.map(d => d.hatId)), [other]);
  }
});

test('hats in the hall: 1F lies at 0, 2F at 5.4, each floor picks up its own, other rooms have none', () => {
  const p = page({ store: { ...ALL_SETS } }), { X } = p;
  stand(p, 0, 4);
  X.setOutfit(1);
  X.tossHat();
  fly(X, 3, { outdoors: false });
  const low = X.state().drops[0];
  assert.equal(low.y, 0);
  assert.equal(X.nearest(low.x, low.z).kind, 'hat');
  assert.equal(X.nearest(low.x, low.z, '花园'), null);
  p.env.scene = '花园';
  X.setOutfit(2);
  assert.equal(X.tossHat(), null, 'not in a side room');
  assert.equal(X.currentOutfit(), 2);
  p.env.scene = '大厅';
  stand(p, low.x, low.z, { level: 1, y: 5.4 });
  assert.equal(X.nearest(low.x, low.z), null, 'not through the floor');
  X.tossHat();
  fly(X, 3, { outdoors: false });
  assert.equal(X.state().drops[1].y, 5.4);
  assert.equal(X.state().drops[1].level, 1);
});

test('sync hooks: friends\' hats fly the same way, warn you once, vanish when taken; bad data is refused', () => {
  const told = [], a = page({ store: { ...ALL_SETS } }), b = page({ store: { ...ALL_SETS }, extra: { houseAlerts: { push: v => told.push(v) } } }), log = events(a);
  a.X.onHatEvent(() => { throw new Error('a broken listener'); });
  a.env.console = b.env.console = { warn() {} };
  stand(a, 0, 26); stand(b, 0, 30.5);
  a.X.setOutfit(4);
  a.X.tossHat();
  assert.equal(b.X.applyRemoteHatEvent({ ...log[0], fromName: '小明' }), true);
  assert.equal(b.X.applyRemoteHatEvent({ ...log[0], fromName: '小明' }), false, 'the same throw twice');
  for (let i = 0; i < 180; i++) { a.X.tick(1 / 60, { outdoors: true }); if (i % 2) b.X.tick(1 / 30, { outdoors: true }); }
  const [da, db] = [a, b].map(p => p.X.state().drops[0]);
  assert.ok(Math.hypot(da.x - db.x, da.z - db.z) < .02 && da.y === db.y, 'the same stone at 60 and at 30 frames');
  assert.equal(told.length, 1);
  assert.ok(told[0].text.includes('小明') && told[0].text.includes('向你扔来') && told[0].text.includes(a.X.OUTFITS[3].short));
  stand(b, db.x, db.z);
  const back = [];
  b.X.onHatEvent(e => back.push(plain(e)));
  b.X.nearest(db.x, db.z).run();
  assert.equal(back[0].type, 'take');
  assert.equal(a.X.applyRemoteHatEvent(back[0]), true);
  assert.equal(a.X.state().drops.length, 0);
  assert.equal(a.X.applyRemoteHatEvent(back[0]), false);
  const ok = { type: 'drop', dropId: 'ok', hatId: 1, room: '大厅', x: 0, y: 0, z: 26, vx: 0, vy: 0, vz: 0 };
  for (const bad of [{ type: 'x' }, { dropId: '' }, { dropId: 7 }, { dropId: 'y'.repeat(65) }, { hatId: 5 }, { hatId: 0 }, { x: NaN }, { y: Infinity }, { z: '3' }, { room: '花园' }])
    assert.equal(a.X.applyRemoteHatEvent({ ...ok, ...bad }), false, JSON.stringify(bad));
  for (let i = 0; i < 60; i++) a.X.applyRemoteHatEvent({ ...ok, dropId: 'many' + i, vx: 1e9 });
  assert.ok(a.X.state().drops.length <= 24, 'a flood is bounded');
});

const LEVELS = ['house-levels.js', 'town-kit.js', 'town-landmarks.js', 'town-plan.js', 'town.js', 'town-zones.js', 'town-games.js', 'holiday-christmas.js'];
const townWorld = () => {
  const ctx = vm.createContext({ localStorage: { getItem: k => ALL_SETS[k] ?? null, setItem() {} }, console: { log() {}, warn() {} }, scene: '大厅', kid: { x: 0, y: -1.2, z: 24, level: 0, face: 0 } });
  vm.runInContext(LEVELS.map(read).join('\n;\n') + '\n;Object.assign(globalThis, {T: houseTown, P: houseTownPlan, L: houseTownLandmarks, Z: houseTownZones, Games: houseTownGames, H: houseLevels, X: houseChristmas});', ctx);
  return ctx;
};
test('a thrown hat always comes to rest where somebody can stand, wherever it is thrown', () => {
  const w = townWorld(), { X, H, kid } = w;
  let thrown = 0, down = 0;
  const spots = [[0, 24.5, 0], [0, 30, 0], [2.6, 39.2, 0], [-2.6, 42, 0], [-6.5, 27, 0], [5.6, 26, 0], [0, -21, 0], [5, 8, 0], [-8, -5, 0], [5.75, -9.4, 0], [0, 19.5, 0],
    [8, 0, 1], [-8, 4, 1], [0, 9.4, 1], [0, -9.4, 1]];
  for (const [x, z, level] of spots) for (let k = 0; k < 16; k++) {
    if (!H.walkable(x, z, level)) continue;
    Object.assign(kid, { x, z, level, y: H.floorY(x, z, level), face: k / 16 * Math.PI * 2 });
    X.setOutfit(1);
    const { dropId } = X.tossHat();
    thrown++;
    fly(X, 5);
    const d = X.state().drops.find(v => v.dropId === dropId), at = `from ${x}, ${z}, L${level} facing ${k}: ${d.x.toFixed(2)}, ${d.y.toFixed(2)}, ${d.z.toFixed(2)}`;
    assert.ok(d.rest, 'still moving ' + at);
    assert.ok(H.walkable(d.x, d.z, d.level), 'out of reach ' + at);
    assert.ok(Math.abs(d.y - H.floorY(d.x, d.z, d.level)) < 1e-6, 'off the floor ' + at);
    if (level === 1 && d.level === 0) down++;
    Object.assign(kid, { x: d.x, z: d.z, level: d.level });
    assert.equal(X.takeHat(dropId), true);
  }
  assert.ok(thrown > 200 && down > 0, 'and over the balustrade it falls to the friend below');
  console.log(`    ${thrown} throws, ${down} from the gallery down into the rotunda`);
});

const world = () => {
  const w = load({ town: true });
  w.run("{ const kept = { 'house-xmas-bag': '[1,2,3,4]' }; Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: k => kept[k] ?? null, setItem: (k, v) => { kept[k] = String(v); }, removeItem: k => { delete kept[k]; } } }); }");
  w.run(SRC, 'holiday-christmas.js');
  return w;
};
test('all four hats: whole, on the head, the visor covered; none in first person', () => {
  const w = world(), { X } = page();
  for (const id of [1, 2, 3, 4]) {
    const draws = w.drawsOf(`houseChristmas.drawOutfit(${id}, translate(3, 0, 5), false)`);
    assert.ok(draws.length >= 3 && draws.length <= 12, `hat ${id}: ${draws.length} draws`);
    for (const d of draws) assert.ok(d.model.every(Number.isFinite) && d.model[12] === 3 && d.color.every(c => c >= 0 && c <= 1));
    assert.equal(w.drawsOf(`houseChristmas.drawOutfit(${id}, translate(0, 0, 0), true)`).length, 0);
    for (const i of X.items('hat' + id)) assert.ok(i.y - i.h / 2 > 1.6 && i.y + i.h / 2 < 2.8 && Math.abs(i.x) + i.w / 2 < .72, `hat ${id} stays on the head`);
  }
  assert.equal(w.drawsOf('houseChristmas.drawOutfit(0, translate(0, 0, 0), false)').length, 0);
});

const RIG = `{ torso: translate(3, 0, 5), arms: [translate(2.61, 1.18, 5), translate(3.39, 1.18, 5)], thighs: [translate(2.85, .62, 5), translate(3.15, .62, 5)], shins: [translate(2.85, .34, 5), translate(3.15, .34, 5)] }`;
test('all four suits: coat, sleeves, trousers and boots in three dimensions, finite, on the joints, bounded', () => {
  const w = world(), { X } = page(), counts = [];
  for (const id of [1, 2, 3, 4]) {
    const draws = w.drawsOf(`houseChristmas.drawSuit(${id}, ${RIG})`), folded = w.drawsOf(`houseChristmas.drawSuit(${id}, { ...${RIG}, folded: true })`);
    counts.push(draws.length);
    for (const list of [draws, folded]) {
      assert.ok(list.length >= 18 && list.length <= 44, `suit ${id}: ${list.length} draws`);
      for (const d of list) assert.ok([...d.model].every(Number.isFinite) && d.color.every(c => Number.isFinite(c) && c >= 0 && c <= 1));
    }
    assert.deepEqual([w.run(`houseChristmas.drawSuit(${id}, ${RIG}, true)`), w.run(`houseChristmas.drawSuit(${id}, null)`)], [0, 0], 'not in first person');
    // Joint spaces: the coat hangs on the torso, a boot stands on the floor (knee .34 above it) and never under it.
    const box = name => X.items(name + id).reduce((b, i) => [Math.min(b[0], i.y - i.h / 2), Math.max(b[1], i.y + i.h / 2), Math.max(b[2], Math.abs(i.x) + i.w / 2)], [9, -9, 0]);
    const [coat, arm, leg, lap, boot] = ['coat', 'arm', 'leg', 'lap', 'boot'].map(box);
    assert.ok(coat[0] > .3 && coat[1] < 1.7 && coat[2] < .72, `coat ${id} ${coat}`);
    assert.ok(arm[0] > -.62 && arm[0] < -.5 && arm[1] < .1 && arm[2] < .19, `sleeve ${id} ${arm}`);
    assert.ok(leg[0] < -.28 && leg[1] < .1 && lap[2] < .2, `trousers ${id}`);
    assert.ok(boot[0] >= -.341 && boot[0] < -.3 && boot[2] < .15, `boot ${id} ${boot}`);
  }
  assert.equal(new Set([1, 2, 3, 4].map(id => X.items('coat' + id).map(i => i.color).sort().join())).size, 4);
  assert.deepEqual([w.run(`houseChristmas.drawSuit(0, ${RIG})`), w.run(`houseChristmas.drawSuit(5, ${RIG})`)], [0, 0]);
  w.run('houseChristmas.setEnabled(false)');
  assert.equal(w.run(`houseChristmas.drawSuit(1, ${RIG})`), 0);
  console.log(`    draws a suit: ${counts}`);
});

test('the suit stands in for the plain body in every pose, for the player and for friends; the shirt is back without it', () => {
  const w = world(), poses = [['standing', ''], ['walking', 'kid.moving = true; kid.walk = 1.3;'], ['jumping', 'kid.jumpY = .6;'],
    ['crouching', 'kid.postureBlend = 1;'], ['crawling', 'kid.postureBlend = 2;'], ['punching', 'kid.punch = .2;'], ['seated', 'kid.seated = { x: 0, y: .56, z: 0 };']];
  w.run("Object.assign(kid, { x: 0, y: 0, z: 0, face: .4, moving: false, walk: 0, jumpY: 0, punch: 0, postureBlend: 0, seated: null });");
  const red = list => list.filter(d => Math.abs(d.color[0] - w.run("rgb('#e52521')")[0]) < 1e-6 && Math.abs(d.color[1] - w.run("rgb('#e52521')")[1]) < 1e-6).length;
  for (const [name, set] of poses) {
    w.run(`Object.assign(kid, { moving: false, walk: 0, jumpY: 0, punch: 0, postureBlend: 0, seated: null }); if (typeof world !== 'undefined' && world) world.shirt = '#e52521'; ${set}`);
    const plainDraws = w.drawsOf('houseChristmas.setOutfit(0); drawKid()');
    assert.equal(red(plainDraws), 3, name + ': shirt and two sleeves');
    for (const id of [1, 2, 3, 4]) {
      const draws = w.drawsOf(`houseChristmas.setOutfit(${id}); drawKid()`);
      assert.equal(red(draws), 0, `${name}: no shirt under set ${id}`);
      assert.ok(draws.length > 30 && draws.every(d => [...d.model].every(Number.isFinite)), `${name}, set ${id}`);
    }
    assert.ok(w.drawsOf('drawKid("head")').length <= 7, 'only the head means only the head');
  }
  w.run('houseChristmas.setEnabled(false)');
  assert.equal(red(w.drawsOf('drawKid()')), 3, 'off: the plain clothes at once');
  const AV = read('avatars.js');
  assert.match(AV, /X\.drawSuit\(peer\.hat, \{ torso: base/);
  assert.match(AV, /if \(!dressed\(\)\) \{/);
  assert.match(AV, /drawKidRig\(\{[^}]*hat: peer\.hat/s);
});

test('geometry: valid pieces, faces that agree with their normals, nothing under the lawn', () => {
  const { X } = page(), vertices = {};
  for (const name of X.pieces()) {
    const items = X.items(name);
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
    vertices[name] = items.reduce((n, i) => n + (i.faces?.length || 6) * 6, 0);
  }
  for (const name of ['tree', 'court', 'stall', 'street']) assert.ok(X.items(name).every(i => i.y + i.h / 2 > -1.2 && i.y - i.h / 2 > -1.3), name + ': nothing buried');
  const outdoor = ['tree', 'court', 'stall', 'street', 'gable'].reduce((n, k) => n + vertices[k], 0);
  assert.ok(outdoor < 360000, `outdoor ${outdoor}`);
  const flakes = X.flakes({ x: 0, y: 1, z: 33 }, 12.5);
  assert.ok(flakes.length > 150 && flakes.every(f => f.z >= 22), 'no snow in the house');
  assert.equal(X.flakes({ x: 0, y: 2, z: 0 }, 3).length, 0);
  console.log(`    vertices: outdoor ${outdoor}, tree ${vertices.tree}, hall tree ${vertices.salon}`);
});

test('flat faces: no two broad coplanar faces of different colours closer than 12 mm', () => {
  // The z-fighting test: near-parallel faces of 1 dm2 and more that overlap and lie 0 .. 12 mm apart.
  const { X } = page(), clashes = [];
  const sub = (a, b) => a.map((v, i) => v - b[i]), dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
  const boxFaces = i => {
    if (i.faces) return i.faces;
    const c = [i.x, i.y, i.z], h = [i.w / 2, i.h / 2, i.d / 2];
    if (i.rx || i.ry || i.rz) return [];
    return [0, 1, 2].flatMap(n => [-1, 1].map(s => {
      const [a, b] = [(n + 1) % 3, (n + 2) % 3], normal = [0, 0, 0];
      normal[n] = s;
      return [normal, [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => { const p = [...c]; p[n] += s * h[n]; p[a] += u * h[a]; p[b] += v * h[b]; return p; })];
    }));
  };
  for (const name of ['court', 'stall', 'street', 'salon', 'hearth', 'gable', 'box0', 'lid0', 'sleigh', ...[1, 2, 3, 4].flatMap(i => ['coat', 'arm', 'leg', 'lap', 'boot', 'fold'].map(k => k + i))]) {
    const faces = X.items(name).flatMap(i => boxFaces(i).map(([n, p]) => {
      const u = sub(p[2], p[0]), v = sub(p[3], p[1]);
      const area = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
      return { n, p, area, color: i.color, c: p.reduce((s, q) => s.map((w, k) => w + q[k] / 4), [0, 0, 0]) };
    })).filter(f => f.area > .01);
    const inside = (f, q) => f.p.every((a, k) => { const e = sub(f.p[(k + 1) % 4], a), r = sub(q, a); if (Math.hypot(...e) < 1e-6) return true;
      return dot([e[1] * r[2] - e[2] * r[1], e[2] * r[0] - e[0] * r[2], e[0] * r[1] - e[1] * r[0]], f.n) > 1e-4; });
    for (const f of faces) for (const g of faces) {
      if (f === g || f.color === g.color || dot(f.n, g.n) < .9999) continue;
      const gap = Math.abs(dot(sub(g.c, f.c), f.n));
      if (gap < .0115 && inside(f, g.c)) clashes.push(`${name}: ${f.color} and ${g.color} ${(gap * 1000).toFixed(1)} mm apart at ${g.c.map(v => v.toFixed(2))}, facing ${g.n.map(v => v.toFixed(1))}`);
    }
  }
  assert.deepEqual(clashes, []);
});

test('draw budget: bounded outdoors and in the hall, zero when off, static pieces built once', () => {
  const w = world(), cam = '{eyeWorld: [0, 1, 33], cameraRotation: [1,0,0, 0,1,0, 0,0,1]}';
  w.run('houseChristmas.summonSanta(); for (let i = 0; i < 240; i++) houseChristmas.tick(1 / 30, {outdoors: true});');
  const outdoor = 'houseChristmas.drawOutdoor(1);', santa = 'houseChristmas.drawSanta(1);';
  const out = w.drawsOf(outdoor).length, fly = w.drawsOf(santa).length, hall = w.drawsOf('houseChristmas.drawHall(1)').length;
  assert.ok(out > 40 && out <= 130, `outdoor ${out}`);
  assert.ok(fly > 10 && fly <= 60, `Santa ${fly}`);
  assert.ok(hall > 30 && hall <= 120, `hall ${hall}`);
  const glows = w.run(`lightQueue.length = 0; houseChristmas.drawSnow(${cam}, 1)`);
  assert.ok(glows >= 4 && glows <= 7, `one additive draw a tint: ${glows}`);
  const before = w.sim.uploads.length;
  w.run('for (let i = 0; i < 3; i++) { houseChristmas.drawOutdoor(i); houseChristmas.drawHall(i); }');
  assert.equal(w.sim.uploads.length, before);
  w.run('houseChristmas.setEnabled(false); lightQueue.length = 0;');
  assert.equal(w.drawsOf(outdoor + santa + `houseChristmas.drawHall(1); houseChristmas.drawSnow(${cam}, 1); houseChristmas.drawOutfit(1, translate(0, 0, 0), false)`).length, 0);
  assert.equal(w.run('lightQueue.length'), 0, 'and no light either');
  console.log(`    draws: outdoor ${out}, Santa ${fly}, hall ${hall}, glow ${glows}`);
});

test('winter in the shaders: snow, frost and northern lights are 0 the moment the season is off', () => {
  const w = world();
  assert.equal(w.run('winterSnow()'), 1);
  const sky = h => w.run(`houseSky.auroraLevel(${h})`);
  assert.deepEqual([sky(22), sky(0), sky(3), sky(12)], [1, 1, 1, 0]);
  assert.ok(sky(18.4) > 0 && sky(18.4) < 1);
  for (let h = 0; h < 24; h += .1) assert.ok(Math.abs(sky(h) - sky(h + .1)) < .15, 'no jump at ' + h.toFixed(1));
  w.run('houseChristmas.setEnabled(false)');
  assert.equal(w.run('winterSnow()'), 0);
  for (let h = 0; h < 24; h++) assert.equal(sky(h), 0);
  assert.match(ROOM, /if \(uSnow > 0\.0\)/);
  assert.match(w.run('houseSky.shaderSource.fragment'), /if \(uAurora > 0\.0 && /);
});

test('gifts for everyone: four for 1..4 players, one each from the fifth, cycling through the four sets', () => {
  const w = townWorld();
  for (let n = 0; n <= 14; n++) {
    const ids = Array.from({ length: n }, (_, i) => 'p' + String(i).padStart(2, '0'));
    const houseNet = { onlineCount: () => n > 1 ? n : 0, getPeersSnapshot: () => n > 1 ? ids.map(peerId => ({ peerId, isSelf: peerId === ids[n - 1] })) : [] };
    const p = page({ extra: { houseNet } }), want = Math.min(12, Math.max(4, n));
    p.X.summonSanta();
    fly(p.X, GIFTS_DOWN);
    const boxes = plain(p.X.state().boxes);
    assert.equal(boxes.length, want, `${n} players`);
    assert.equal(p.X.state().landed, want);
    assert.deepEqual(boxes.map(b => b.hatId), boxes.map((_, i) => i % 4 + 1));
    for (const b of boxes) {
      assert.ok(w.H.walkable(b.x, b.z, 0), `gift ${b.id} lies out of reach`);
      for (const c of boxes) assert.ok(b === c || Math.hypot(b.x - c.x, b.z - c.z) > 1.1, `gifts ${b.id} and ${c.id} overlap`);
    }
    const mine = boxes.filter(b => gift(p, b.id).prompt.includes('写着你名字')).map(b => b.id);
    assert.deepEqual(mine, n > 1 && n <= 12 ? [n] : [], `${n} players: a gift with your own name`);
    for (const b of boxes) { assert.equal(gift(p, b.id).run(), true); fly(p.X, 2); }
    assert.deepEqual(plain(p.X.unlockedSets()), [1, 2, 3, 4]);
  }
  const broken = page({ extra: { houseNet: { onlineCount() { throw new Error('net'); }, getPeersSnapshot: () => null } } });
  assert.equal(broken.X.giftCount(), 4);
});

test('the bag remembers: found in a gift or from a friend, kept after a throw; what was never found cannot be worn', () => {
  const p = page(), { X, store } = p;
  for (const id of [1, 2, 3, 4]) assert.equal(X.setOutfit(id), false, 'locked');
  assert.equal(X.tossSet(2), null);
  assert.equal(X.currentOutfit(), 0);
  X.summonSanta(); fly(X, GIFTS_DOWN); gift(p, 3).run();
  assert.equal(store['house-xmas-bag'], '[3]');
  stand(p, 0, 26);
  X.applyRemoteHatEvent({ type: 'drop', dropId: 'f', hatId: 1, x: 0, y: 1, z: 27, fromName: '小明' });
  fly(X, 2);
  X.nearest(0, 26).run();
  assert.equal(store['house-xmas-bag'], '[1,3]');
  assert.equal(X.currentOutfit(), 1);
  stand(p, 0, 45, { face: Math.PI / 2 });
  X.tossHat();
  assert.deepEqual([X.currentOutfit(), store['house-xmas-bag']], [0, '[1,3]'], 'thrown, still found');
  assert.equal(X.setOutfit(1), true);
  // The same set thrown again and again: one of it on the floor, never a pile.
  for (let i = 0; i < 5; i++) { X.setOutfit(1); X.tossHat(); fly(X, 2); }
  assert.equal(X.state().drops.filter(d => d.hatId === 1).length, 1);
  assert.equal(X.setOutfit(2), false);
  assert.deepEqual(plain(page({ store: { ...store } }).X.unlockedSets()), [1, 3], 'and tomorrow');
  assert.deepEqual(plain(page({ store: { 'house-xmas-outfit': '2' } }).X.unlockedSets()), [2], 'worn since before there was a bag');
  for (const bad of ['{', 'null', '7', '[9,"1",0,2.5,null]']) assert.deepEqual(plain(page({ store: { 'house-xmas-bag': bad } }).X.unlockedSets()), []);
});

test('reset: from nothing again, Santa included; the evening before leaves no trace', () => {
  const p = page(), { X, store, body } = p;
  assert.equal(X.isFresh(), true);
  X.summonSanta(); fly(X, GIFTS_DOWN);
  gift(p, 1).run(); fly(X, 2); gift(p, 2).run(); fly(X, 2);
  X.openBag();
  assert.equal(X.isFresh(), false);
  assert.equal(X.resetSeasonExperience(), true);
  const s = plain(X.state());
  assert.deepEqual([X.currentOutfit(), s.unlocked, s.drops, s.boxes, s.sparks, s.phase, s.summons, s.card], [0, [], [], [], 0, 'idle', 0, false]);
  assert.deepEqual([store['house-xmas-outfit'], store['house-xmas-bag'], X.isEnabled(), X.isFresh()], ['0', '[]', true, true]);
  assert.ok(body.textContent.includes('已收集 0/4'), 'an open bag shows it at once');
  X.closeBag();
  X.summonSanta(); fly(X, 3); X.resetSeasonExperience();
  assert.equal(X.state().phase, 'idle', 'even with Santa in the air');
  fly(X, 60); assert.equal(X.state().summons, 0, 'he waits to be called');
  X.summonSanta(); fly(X, GIFTS_DOWN); assert.equal(X.state().landed, 4);
});

test('Tab: opens the bag while strolling and closes it; in a game, a menu or a text field it is never touched', () => {
  const start = (extra = {}, opts = {}) => {
    const keys = [], look = { unlocks: 0, locks: 0 }, vars = { menuOpen: false, playing: false, switching: false, desk: { open: false }, shown: -1, clearKeys() {},
      addEventListener: (t, fn) => { if (t === 'keydown') keys.push(fn); }, ...extra };
    const p = page({ ...opts, extra: vars });
    p.env.houseLook = { surface: () => p.X.isBagOpen(), blocked: () => p.X.isBagOpen() || !!p.env.houseImmersion?.hubOpen, locked: () => !!look.on, lock() { look.on = true; look.locks++; return true; },
      unlock() { look.on = false; look.unlocks++; }, lockable: () => true, native: () => true };
    vm.runInContext(IMMERSION, p.env);
    const press = (code, more = {}) => { const e = { code, defaultPrevented: false, stopped: false, target: null, preventDefault() { this.defaultPrevented = true; }, stopImmediatePropagation() { this.stopped = true; }, ...more };
      for (const fn of keys) fn(e); return e; };
    return { ...p, look, press };
  };
  const p = start({}, { store: { 'house-xmas-bag': '[1,3]' } }), { X, look, press } = p;
  p.env.houseImmersion.enter();
  assert.equal(look.on, true);
  let e = press('Tab');
  assert.ok(e.defaultPrevented && e.stopped && X.isBagOpen());
  assert.equal(look.on, false, 'the cursor is free');
  const bagNode = () => p.body.children.find(n => n.id === 'xmasBag'), buttons = () => bagNode().querySelectorAll('button'), slot = id => buttons().find(b => b.dataset.slot === id);
  assert.equal(bagNode().tagName, 'DIALOG');
  assert.ok('open' in bagNode().attrs, 'dialog[open]: the house knows the cursor is needed');
  const text = bagNode().textContent;
  for (const part of ['圣诞套装 · 已收集 2/4', '经典红衫', X.OUTFITS[0].name, X.OUTFITS[2].name, '？ 未解锁', '等圣诞老人空投拆盲盒', '按 G 可把当前套装扔给朋友互换 · Tab / Esc 关闭']) assert.ok(text.includes(part), part);
  assert.ok(!text.includes(X.OUTFITS[1].name), 'a surprise stays one');
  assert.ok(slot('wear2').disabled && slot('wear4').disabled && !slot('wear2').on.click && !slot('toss2'));
  slot('wear1').on.click();
  assert.equal(X.currentOutfit(), 1);
  assert.equal(slot('wear1').attrs['aria-pressed'], 'true');
  assert.ok(slot('toss1').textContent === '扔出 (G)' && slot('toss3'));
  press('Digit4'); assert.equal(X.currentOutfit(), 3, '4 is the third set');
  press('Digit3'); assert.equal(X.currentOutfit(), 3, 'locked: the key does nothing');
  press('Digit1'); assert.equal(X.currentOutfit(), 0, 'the plain red shirt');
  for (const code of ['KeyW', 'KeyE', 'KeyM']) assert.ok(press(code).stopped, code + ' does not reach the house');
  press('Tab', { repeat: true }); assert.ok(X.isBagOpen(), 'held Tab does not flicker');
  press('Tab');
  assert.ok(!X.isBagOpen() && !bagNode());
  p.env.houseImmersion.tick();
  assert.equal(look.on, true, 'straight back into mouse-look');
  press('Tab'); e = press('Escape');
  assert.ok(!X.isBagOpen() && e.stopped && !p.env.houseImmersion.hubOpen, 'Esc closes the bag, not opens the hub');
  p.env.houseImmersion.tick();
  // G in the bag throws what is worn, a slot's button throws that set.
  stand(p, 0, 26);
  X.setOutfit(1); press('Tab'); press('KeyG');
  assert.deepEqual([X.isBagOpen(), X.currentOutfit(), X.state().drops.length], [false, 0, 1]);
  X.setOutfit(1); press('Tab'); slot('toss3').on.click();
  assert.deepEqual([X.isBagOpen(), X.currentOutfit(), plain(X.state().drops.map(d => d.hatId))], [false, 1, [1, 3]]);
  p.env.scene = '花园'; p.env.houseImmersion.tick(); press('Tab');
  assert.ok(slot('toss1').disabled, 'nothing can be thrown in a side room');
  press('Tab'); p.env.scene = '大厅';

  // CS keeps its scoreboard: nothing is prevented, stopped or opened.
  const untouched = (q, name, more) => { const ev = q.press('Tab', more); assert.ok(!ev.defaultPrevented && !ev.stopped && !q.X.isBagOpen(), name); };
  untouched(start({ playing: true }), 'in a game');
  const mid = start(); mid.press('Tab'); assert.ok(mid.X.isBagOpen());
  mid.env.playing = true;
  { const ev = mid.press('Tab'); assert.ok(!ev.defaultPrevented && !ev.stopped, 'even with the bag still open'); }
  mid.env.houseImmersion.tick(); assert.ok(!mid.X.isBagOpen(), 'a game closes it');
  untouched(start({ menuOpen: true }), 'saves menu');
  untouched(start({ desk: { open: true } }), 'desk');
  untouched(start({ shown: 2 }), 'photo viewer');
  untouched(start({ switching: true }), 'between rooms');
  untouched(start({ mediaRooms: { overlayOpen: () => true } }), 'cinema');
  untouched(start({ housePiano: { isOpen: () => true } }), 'piano');
  untouched(start({ houseStudy: { isOpen: () => true } }), 'study');
  untouched(start(), 'typing', { target: { tagName: 'INPUT' } });
  for (const mod of ['shiftKey', 'metaKey', 'ctrlKey', 'altKey']) untouched(start(), mod, { [mod]: true });
  untouched(start({}, { store: { 'house-season-christmas': 'off' } }), 'season off');
  const hub = start(); hub.env.houseImmersion.openHub(); hub.press('Tab'); assert.ok(!hub.X.isBagOpen(), 'in the hub Tab moves the focus');
  X.openBag(); X.setEnabled(false); assert.ok(!bagNode(), 'off: the bag goes too');
});

test('Esc hub: ✨ 奇幻圣诞 and Santa, and only a label for the hat', () => {
  const hub = p => { vm.runInContext(IMMERSION, p.env); return p; };
  const base = { menuOpen: false, playing: false, houseMap() {}, currentRoomName: () => '小镇' };
  const p = hub(page({ store: { ...ALL_SETS }, extra: base }));
  const names = () => p.nodes.houseHubCard.all().filter(n => n.tagName === 'BUTTON').map(b => b.dataset.act);
  const press = name => p.nodes.houseHubCard.all().find(n => n.dataset.act === name).on.click();
  p.env.houseImmersion.openHub();
  assert.deepEqual(names(), ['resume', 'map', 'online', 'view', 'saves', 'hall', 'sound', 'xmas', 'santa', 'bag', 'xmasReset'], 'no free sets');
  assert.ok(p.nodes.houseHubCard.textContent.includes('已收集 4/4'));
  assert.ok(p.nodes.houseHubCard.all().find(n => n.dataset.act === 'xmas').textContent.includes('✨ 奇幻圣诞'), 'the one master switch');
  assert.ok(!p.nodes.houseHubCard.textContent.includes('圣诞装饰'));
  let magic = true;
  p.env.houseWizardry = { isEnabled: () => magic, setEnabled: on => { magic = on; } };
  p.X.setOutfit(1);
  press('sound');
  assert.ok(p.nodes.houseHubCard.textContent.includes('穿着 🎅 圣诞老人礼服') && p.nodes.houseHubCard.textContent.includes('G 扔出圣诞套装'));
  assert.doesNotMatch(IMMERSION, /cycleOutfit|圣诞装扮/);
  press('xmas');
  assert.deepEqual([p.X.isEnabled(), magic], [false, false], 'the holiday and the wizardry together');
  assert.deepEqual(names().filter(n => ['xmas', 'santa', 'bag', 'xmasReset', 'outfit'].includes(n)), ['xmas'], 'off: only the switch is left');
  assert.ok(!p.nodes.houseHubCard.textContent.includes('圣诞套装') && !p.nodes.houseHubCard.textContent.includes('Tab 背包'));
  press('xmas');
  assert.deepEqual([p.X.isEnabled(), magic], [true, true]);
  p.X.resetSeasonExperience();
  press('sound');
  assert.ok(p.nodes.houseHubCard.textContent.includes('未获得（唤圣诞老人拆礼盒）') && p.nodes.houseHubCard.textContent.includes('✓ 全新'));
  press('santa');
  assert.equal(p.X.state().phase, 'flight');
  assert.equal(p.env.houseImmersion.hubOpen, false);
  const without = page({ store: { ...ALL_SETS }, extra: base });
  delete without.env.houseChristmas;
  const ctx = vm.createContext({ ...without.env, console });
  ctx.window = ctx;
  vm.runInContext(IMMERSION, ctx);
  ctx.houseImmersion.openHub();
  assert.ok(!without.nodes.houseHubCard.all().some(n => ['xmas', 'santa', 'outfit'].includes(n.dataset.act)));
});

test('E and G are wired: gifts and hats before the furniture, in the town and in the hall; G is claimed', () => {
  const p = page({ extra: { menuOpen: false, playing: false, switching: false, desk: { open: false }, shown: -1 } });
  vm.runInContext(IMMERSION + '\n;globalThis.I = houseInteract;', p.env);
  p.X.summonSanta();
  fly(p.X, GIFTS_DOWN);
  gift(p, 1);
  const act = p.env.I.current();
  assert.equal(act.verb, '拆开礼物');
  act.run();
  assert.equal(p.X.currentOutfit(), 1);
  stand(p, 0, 2);
  p.X.tossHat();
  fly(p.X, 3, { outdoors: false });
  const d = p.X.state().drops[0];
  stand(p, d.x, d.z);
  assert.equal(p.env.I.current().verb, '捡起套装', 'in the hall too');
  stand(p, p.X.BELL.x + 1, p.X.BELL.z);
  assert.equal(p.env.I.current().verb, '唤圣诞老人');
  assert.match(ROOM, /\^Key\[WASDVPECMOTRFXG\]\$/, 'macOS never beeps at G');
  const g = ROOM.slice(ROOM.indexOf("if (e.code === 'KeyG')"));
  assert.match(g.slice(0, 320), /kidActionAllowed\(e\.target\)[\s\S]*preventDefault\(\)[\s\S]*houseChristmas\.tossHat\(\)/);
  assert.ok(ROOM.includes('G 扔出圣诞套装'));
});

// ---------------------------------------------------------------- the town around it
test('the front is wide open, and with everything up every door and destination is a walk away', () => {
  const { T, P, L, Z, Games, X } = townWorld(), boxes = [T.BAKERY, ...T.COTTAGES];
  assert.ok(X.TREE.z >= 40, 'the tree stands far from the door');
  for (const z of [23.9, 24.5, 25, 26]) for (const [tx, tz] of [[11.8, 29], [-11.6, 33.5]]) for (let i = 0; i <= 400; i++) {
    const x = tx * i / 400, at = z + (tz - z) * i / 400;
    const hit = boxes.find(c => Math.abs(x - c.x) < c.w / 2 && Math.abs(at - c.z) < c.d / 2);
    assert.ok(!hit, `building at ${hit?.x}, ${hit?.z} between the arrival (z ${z}) and ${tx}, ${tz}`);
  }
  // Nothing of the season stands on the promenade or the plaza between the steps and the tree.
  for (let z = 24; z <= 36; z += .25) for (let x = -1.9; x <= 1.9; x += .19) assert.ok(!X.blocks(x, z), `${x.toFixed(1)}, ${z} is not open`);
  for (let a = 0; a < 48; a++) for (const r of [1, 2.5, 3.6]) assert.ok(!X.blocks(r * Math.cos(a), 33 + r * Math.sin(a)), 'the plaza is open');
  assert.ok(T.blocks(X.TREE.x, X.TREE.z), 'the tree is solid through houseTown.blocks');
  // At least 1.4 m between the tree and whatever stands next to it, all the way round.
  const other = (x, z) => { X.setEnabled(false); const v = T.blocks(x, z) || Z.blocks(x, z, .45) || Games.blocks(x, z, .45); X.setEnabled(true); return v; };
  for (let a = 0; a < 72; a++) { const t = a / 72 * Math.PI * 2, r = X.TREE.r + 1.4 - .45; assert.ok(!other(X.TREE.x + r * Math.cos(t), X.TREE.z + r * Math.sin(t)), `tight passage at ${Math.round(t * 57.3)} degrees`); }
  const solid = (x, z) => T.blocks(x, z) || Z.blocks(x, z, .45) || Games.blocks(x, z, .45);
  const flood = () => {
    const S = .25, seen = new Set(['0,96']), queue = [[0, 96]];
    while (queue.length) {
      const [i, j] = queue.pop();
      for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const u = i + a, v = j + b, key = u + ',' + v;
        if (seen.has(key) || Math.abs(u * S) > 54 || v * S < 22.4 || v * S > 96 || solid(u * S, v * S)) continue;
        seen.add(key);
        queue.push([u, v]);
      }
    }
    return (x, z, r) => { for (let i = Math.floor((x - r) / S); i <= (x + r) / S + 1; i++) for (let j = Math.floor((z - r) / S); j <= (z + r) / S + 1; j++) if (Math.hypot(i * S - x, j * S - z) < r && seen.has(i + ',' + j)) return true; return false; };
  };
  const winter = flood();
  for (const id of plain(L.IDS)) { const d = L.door(id); assert.ok(winter(d.wall - Math.sign(d.wall) * .9, d.z, .8), `${id} cannot be reached`); }
  assert.ok(winter(X.BELL.x, X.BELL.z, 1.2), 'the bell cannot be reached');
  for (const [x, z] of X.GIFT_SPOTS) assert.ok(winter(x, z, .5) && !solid(x, z), 'a gift out of reach');
  // The twenty destinations of town-overhaul-test.mjs, which walks them without the season.
  const goals = { 'sunset door': [-11.6, 33.5], 'tavern door': [11.7, 29.5], 'splash door': [-6.9, 40.5], 'fire-ice door': [7.1, 37],
    'arena door': [12.4, 43], directory: [4.4, 25.75], 'bakery door': [7.9, 52.5], 'cottage 0 door': [-8.0, 51.3],
    'mill ring north': [0, 46.5], 'mill ring south': [0, 57.5], 'postal gate': [-34, 27.5], 'citrus gate': [34, 25.5],
    'lock north end': [-43, 42], 'lock south end': [-43, 66], 'orchard gate': [40, 57], 'skyship gate': [36, 83],
    'marsh gate': [-35, 84], 'star post': [0, 82], 'wish stand': [-1.9, 36.5], mailbox: [-3.6, 25] };
  assert.deepEqual(Object.entries(goals).filter(([, [x, z]]) => !winter(x, z, .75)).map(([n]) => n), [], 'unreachable');
  // The snow heaps lie on lawn, not on the paths.
  const heaps = X.items('street').filter(i => i.color === '#f4f7fc' && i.faces?.length === 14 * 4 && i.w > 1 && i.h < .4 && i.y < -.9);
  assert.equal(heaps.length, 10);
  for (const i of heaps) for (let k = 0; k < 12; k++) {
    const x = i.x + i.w / 2 * Math.cos(k * Math.PI / 6) * .95, z = i.z + i.d / 2 * Math.sin(k * Math.PI / 6) * .95;
    assert.ok(!P.paved(x, z), `snow heap on the paving at ${x.toFixed(1)}, ${z.toFixed(1)}`);
  }
  X.setEnabled(false);
  assert.equal(T.blocks(0, X.TREE.z), false, 'off: the promenade is empty again');
});

console.log(`christmas: ${passed} passed, 0 failed`);
