// E1a: seated IMAX framing, realistic interaction distances, the study blank-box fix, arrow keys as
// a wall-screen remote, and Tuanzi's personal space. Node only: bare VMs, a small fake DOM, and the
// real camera rig for every framing number.
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';

const file = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const ARROWS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'];
const ASPECTS = [1.5, 1.6, 1.78, 2.2];

// ---------------------------------------------------------------- fake DOM and house
function element(tag = 'div') {
  const listeners = {}, classes = new Set();
  const node = {
    tagName: tag.toUpperCase(), children: [], style: {}, dataset: {}, attributes: {}, _text: '',
    hidden: false, value: '', className: '', clientWidth: 900, clientHeight: 600, scrollTop: 0, open: false, files: [],
    duration: NaN, currentTime: 0, volume: 1, muted: false, paused: true,
    classList: { add: c => classes.add(c), remove: c => classes.delete(c), contains: c => classes.has(c),
      toggle: (c, on = !classes.has(c)) => (on ? classes.add(c) : classes.delete(c), on) },
    appendChild(c) { node.children.push(c); return c; }, append(...c) { node.children.push(...c); },
    replaceChildren(...c) { node.children = c; node._text = ''; },
    get textContent() { return node._text + node.children.map(c => c.textContent).join(''); },
    set textContent(v) { node._text = String(v); node.children = []; },
    set innerHTML(_) { throw new Error('innerHTML is forbidden'); },
    setAttribute(k, v) { node.attributes[k] = String(v); }, removeAttribute(k) { delete node.attributes[k]; },
    addEventListener(t, fn) { (listeners[t] ||= []).push(fn); }, removeEventListener() {},
    emit(t, e = {}) { for (const fn of listeners[t] || []) fn(e); },
    querySelector: () => null, contains: () => false,
    querySelectorAll: () => walk(node).filter(c => c.tagName === 'BUTTON'),
    focus() {}, blur() {}, select() {}, click() { node.emit('click', {}); }, pause() { node.paused = true; }, load() {},
    play() { node.paused = false; return Promise.resolve(); }, showModal() { node.open = true; }, close() { node.open = false; },
    getBoundingClientRect: () => ({ x: 0, y: 0, left: 0, top: 0, width: 900, height: 600 }),
  };
  return node;
}
function walk(n, out = []) { out.push(n); for (const c of n.children) walk(c, out); return out; }

// A projection that keeps the study's north-wall screen inside a 1000 x 700 viewport.
const VP = new Float32Array([0.3, 0, 0, 0, 0, 0.36, 0, 0, 0, 0, 0, 0, 0.21, -0.702, 0, 1]);

function house(files, extra = {}, { storage = {}, native = true } = {}) {
  const messages = [], byId = new Map(), keys = [], timers = [], store = new Map(Object.entries(storage)), writes = [];
  const body = element('body');
  const document = {
    body, documentElement: element('html'), activeElement: body, createElement: element,
    getElementById: id => (byId.has(id) ? byId : byId.set(id, element())).get(id),
    querySelector: () => null, addEventListener() {}, removeEventListener() {},
  };
  const window = {
    innerHeight: 700, removeEventListener() {},
    addEventListener(t, fn, capture) { if (t === 'keydown') keys.push({ fn, capture: !!capture }); },
    houseDesktop: native ? { native: true, cutout: true, postMessage: m => messages.push({ ...m }) } : undefined,
  };
  const ctx = vm.createContext({
    console, window, document, URL, Blob, TextDecoder, TextEncoder, Float32Array, Uint8Array,
    localStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => { store.set(k, String(v)); writes.push(k); } },
    setTimeout: fn => timers.push(fn), clearTimeout: id => { if (id) timers[id - 1] = null; },
    performance: { now: () => 1000 }, clearKeys() {}, ...extra,
  });
  ctx.globalThis = ctx;
  for (const rel of files) vm.runInContext(file(rel), ctx, { filename: rel });
  const get = expr => vm.runInContext(expr, ctx);
  const flush = () => { for (let i = 0; i < timers.length; i++) { const fn = timers[i]; timers[i] = null; fn?.(); } };
  return { ctx, get, messages, byId, keys, body, document, window, store, writes, flush };
}
const press = (h, code, extra = {}) => {
  const e = { code, defaultPrevented: false, target: h.body, preventDefault() { this.defaultPrevented = true; },
    stopImmediatePropagation() { this.stopped = true; }, ...extra };
  for (const k of [...h.keys].sort((a, b) => b.capture - a.capture)) { k.fn(e); if (e.stopped) break; }
  return e;
};

// ---------------------------------------------------------------- the cinema with the real rig
function cinemaHouse({ storage, firstPerson = false } = {}) {
  const h = house(['arcade/camera-rig.js', 'arcade/cinema.js'], {
    scene: '影院', firstPerson, destination: null, kid: { x: 0, z: 2, face: 0, seated: null },
  }, { storage });
  h.cinema = h.get('houseCinema');
  h.rig = h.get('cameraRig');
  h.rig.setReducedMotion(true);
  return h;
}
const CY = 2.67, HW = 3.68, HH = 2.07, SZ = -4.936;
// The frame room.js would draw for a seated viewer, and the screen's corners in it.
function framed(h, aspect) {
  const sv = h.cinema.seatView(aspect, 1 / 60), kid = h.ctx.kid;
  const cam = h.rig.frame({ firstPerson: true, x: sv.x, z: sv.z, face: kid.face + sv.turn, eyeY: sv.eyeY, tanHalf: sv.tanHalf, aspect });
  const m = cam.viewProj;
  const ndc = ([x, y]) => {
    const w = m[3] * x + m[7] * y + m[11] * SZ + m[15];
    return [(m[0] * x + m[4] * y + m[8] * SZ + m[12]) / w, (m[1] * x + m[5] * y + m[9] * SZ + m[13]) / w];
  };
  const [bl, br, tr, tl] = [[-HW, CY - HH], [HW, CY - HH], [HW, CY + HH], [-HW, CY + HH]].map(ndc);
  return { sv, share: (tr[0] - tl[0] + br[0] - bl[0]) / 4,
    edge: Math.max(...[bl, br, tr, tl].flatMap(p => [Math.abs(p[0]), Math.abs(p[1])])) };
}
const DEG = Math.PI / 180;

test('seated framing: six seats x four aspects at the 72% default, never cropped', () => {
  const rows = [];
  for (const aspect of ASPECTS) {
    const h = cinemaHouse();
    for (const s of h.cinema.seats) {
      assert.equal(h.cinema.sitIn(s.id), true);
      const f = framed(h, aspect);
      assert.ok(f.edge <= .98 + 2e-3, `${s.id} @${aspect} corner ${f.edge}`);
      const limited = f.edge > .975;
      if (limited) assert.ok(f.share < .72 + .01, `${s.id} @${aspect} share ${f.share}`);
      else assert.ok(Math.abs(f.share - .72) <= .01, `${s.id} @${aspect} share ${f.share}`);
      if (aspect === 1.78) assert.ok(Math.abs(f.share - .72) <= .01, `${s.id} 16:9 share ${f.share}`);
      rows.push({ aspect, seat: s.id, share: +f.share.toFixed(3), edge: +f.edge.toFixed(3),
        lensDeg: +(2 * Math.atan(f.sv.tanHalf) / DEG).toFixed(1) });
      h.cinema.standUp();
    }
  }
  console.table(rows.filter(r => r.aspect === 1.78));
});

test('wheel: 58-88%, at 88% either the share or the corner limit is active, saved after 300 ms', () => {
  const h = cinemaHouse();
  assert.equal(h.cinema.seatWheel(-100), false, 'standing: the wheel still zooms the camera');
  for (const s of h.cinema.seats) {
    h.cinema.sitIn(s.id);
    assert.equal(h.cinema.seatWheel(-1e5), true);
    for (const aspect of ASPECTS) {
      const f = framed(h, aspect);
      assert.ok(Math.abs(f.share - .88) <= .01 || f.edge > .975 && f.share < .88, `${s.id} @${aspect} ${f.share} ${f.edge}`);
      assert.ok(f.edge <= .98 + 2e-3);
    }
    h.cinema.standUp();
  }
  h.cinema.sitIn('seat-4');
  const hint = () => walk(h.body).find(n => n.id === 'cinemaSeatHint');
  assert.match(hint().textContent, /滚轮 调巨幕大小 · 空格\/移动 起身 · Esc 遥控放映/);
  h.cinema.seatWheel(1e5);
  assert.match(hint().textContent, /58% · 影院氛围/);
  assert.ok(Math.abs(framed(h, 1.78).share - .58) <= .01);
  h.cinema.seatWheel(-1e5);
  assert.match(hint().textContent, /88% · 巨幕沉浸/);
  assert.equal(h.store.get('house-cinema-fill'), undefined, 'debounced');
  h.flush();
  assert.equal(h.store.get('house-cinema-fill'), '0.880');
  h.cinema.standUp();
  assert.equal(hint().hidden, true, 'the hint goes at once on standing');
  for (const [saved, expected] of [['0.8', .8], ['7', .72], ['junk', .72]]) {
    const again = cinemaHouse({ storage: { 'house-cinema-fill': saved } });
    again.cinema.sitIn('seat-4');
    assert.ok(Math.abs(framed(again, 1.78).share - expected) <= .01, `saved ${saved}`);
  }
});

test('turning the head never zooms; standing restores the view mode; V while seated wins', () => {
  for (const before of [false, true]) {
    const h = cinemaHouse({ firstPerson: before });
    h.cinema.sitIn('seat-2');
    assert.equal(h.ctx.firstPerson, true, 'the seated view is first person');
    const pose = { ...h.ctx.kid, seated: undefined };
    const lens = h.cinema.seatView(1.78, .1).tanHalf;
    h.ctx.kid.face += .6;
    h.rig.lookUp(-.3, true);
    assert.equal(h.cinema.seatView(1.78, .1).tanHalf, lens);
    assert.deepEqual([h.ctx.kid.x, h.ctx.kid.z], [pose.x, pose.z], 'only the camera leans');
    h.cinema.standUp();
    assert.equal(h.ctx.firstPerson, before);
    assert.ok(!h.writes.includes('gameroom-view'), 'the saved view setting is never written');
    h.cinema.sitIn('seat-2');
    h.cinema.close();
    assert.equal(h.ctx.firstPerson, before, 'leaving the room restores it too');
    h.cinema.sitIn('seat-2');
    h.ctx.kid.seated = null;                            // stood up by some other path
    assert.equal(h.cinema.seatView(1.78, .1), null);
    assert.equal(h.ctx.firstPerson, before);
  }
  const h = cinemaHouse();
  h.cinema.sitIn('seat-0');
  h.cinema.forgetView();                                // what toggleView() does
  h.ctx.firstPerson = false;
  assert.equal(h.cinema.seatView(1.78, .1), null, 'third person keeps its own camera');
  h.cinema.standUp();
  assert.equal(h.ctx.firstPerson, false);
  assert.match(file('arcade/view.js'), /houseCinema\.forgetView/);
});

test('the leaned eye clears every piece of furniture by 15 cm', () => {
  const captured = {};
  const h = house(['arcade/cinema.js'], { box() {}, mediaRooms: {
    sceneryCache: () => (key, build) => { captured[key] ||= build(); }, drawShell() {}, group: (_n, fn) => fn(), hitTargets: () => null } });
  const cinema = h.get('houseCinema');
  cinema.drawRoom();
  for (const s of cinema.seats) {
    const eye = { x: s.x * .25, y: s.eyeY + .45 * (CY - s.eyeY), z: s.z };
    for (const p of captured.floor) {
      const d = Math.hypot(Math.max(Math.abs(eye.x - p.x) - p.w / 2, 0), Math.max(Math.abs(eye.y - p.y) - p.h / 2, 0),
        Math.max(Math.abs(eye.z - p.z) - p.d / 2, 0));
      assert.ok(d >= .15, `${s.id} is ${d.toFixed(3)} m from part at (${p.x}, ${p.y}, ${p.z})`);
    }
  }
});

test('cinema distances: E offers only what is in reach, and nothing while seated', () => {
  const h = cinemaHouse(), c = h.cinema;
  const at = (x, z, seated = null) => ({ x, z, seated });
  for (const s of c.seats) {
    assert.equal(c.verb(at(s.standX, s.standZ)), '坐下', s.id);
    assert.equal(c.verb(at(s.x, s.z, { id: s.id })), null, 'seated');
    assert.equal(c.prompt(at(s.x, s.z, { id: s.id })), '');
  }
  assert.equal(c.verb(at(0, 4.6)), null, 'back of the room');
  assert.equal(c.verb(at(0, 1)), null, 'room centre');
  assert.equal(c.verb(at(0, -2.5)), '放映');
  assert.equal(c.verb(at(4.3, -2.5)), null);
  c.use(at(0, 1));
  assert.equal(c.isOpen(), false, 'Enter from the centre does not open the screen');
  let targets = [];
  h.ctx.mediaRooms = { hitTargets: (_ray, list) => (targets = list.map(t => t.id)) };
  c.hit({});
  assert.ok(targets.includes('screen'));
  c.sitIn('seat-0');
  c.hit({});
  assert.ok(!targets.includes('screen'), 'a stray click cannot open the panel mid-film');
});

test('web room distances', () => {
  const web = house(['arcade/webroom.js']).get('houseWebRoom');
  assert.equal(web.verb({ x: 0, z: -2.5 }), '上网');
  assert.equal(web.verb({ x: 0, z: 1 }), null);
  assert.equal(web.verb({ x: 3.6, z: -2.5 }), null);
  const centres = web.obstacles.map(([x, , z]) => ({ x, z }));
  for (let x = -5; x <= 5; x += .05) for (let z = -2; z <= 4; z += .05) {
    const d = Math.min(...centres.map(c => Math.hypot(x - c.x, z - c.z)));
    if (Math.abs(d - 1.75) > .01) assert.equal(web.verb({ x, z }) === '打开', d < 1.75, `(${x}, ${z}) ${d}`);
  }
});

// ---------------------------------------------------------------- immersion.js
function immersed(extra = {}) {
  const ran = [];
  const h = house(['arcade/immersion.js'], {
    menuOpen: false, playing: false, switching: false, shown: -1, desk: { open: false }, scene: '日记室',
    kid: { x: 0, z: 0, seated: null }, inRoom: () => false, byChair: () => false, nearbyDoor: () => undefined,
    indoorFocus: () => null, useScene: () => ran.push('useScene'), companion: { canPet: () => true, tryPet: () => ran.push('pet') },
    houseIndoorVilla: { LAYOUT: { footprints: {
      音乐室: { piano: [-7.6, -3.83, -1.31, 1.31], bench: [-9.13, -8.37, -.62, .62] },
      日记室: { desk: [.2, 3.4, 4.3, 5.4], deskChair: [1.5, 2.1, 3.3, 3.9] } } } },
    currentRoomName: () => h.ctx.scene, ...extra,
  });
  h.ran = ran;
  h.current = (scene, x, z, seated = null) => {
    h.ctx.scene = scene;
    Object.assign(h.ctx.kid, { x, z, seated });
    return h.get('houseInteract').current();
  };
  return h;
}

test('E priority: the study desk, screen and wingback always beat Tuanzi; the piano needs reach', () => {
  const h = immersed();
  for (const [x, z] of [[1.8, 3.2], [1.8, 2.9], [3.9, 4.8], [-.7, -4], [1, -5]]) {
    const act = h.current('日记室', x, z);
    assert.equal(act?.verb, '阅读', `(${x}, ${z})`);
    act.run();
  }
  assert.deepEqual([...new Set(h.ran)], ['useScene']);
  assert.equal(h.current('日记室', -6, 0).id, 'pet', 'away from the furniture Tuanzi may be petted');
  h.ctx.byChair = () => true;
  assert.equal(h.current('日记室', 8, 2).verb, '读日记');
  h.ctx.byChair = () => false;
  assert.equal(h.current('音乐室', -2.5, 0).verb, '弹钢琴');
  assert.equal(h.current('音乐室', 2, 3).id, 'pet');
  assert.equal(h.get('houseInteract').byPiano(), false);
  assert.equal(h.current('影院', 2.2, -.2, { id: 'seat-1' }), null);
});

test('pure seated view and the hub row that picks a film when nothing is showing', () => {
  let opened = 0;
  const h = immersed({ scene: '影院', houseCinema: { isWallProjecting: () => false, open: () => opened++ } });
  h.ctx.kid.seated = { id: 'seat-0' };
  h.get('houseImmersion').tick();
  assert.equal(h.body.classList.contains('cinema-seated'), true);
  h.get('houseImmersion').openHub();
  h.get('houseImmersion').tick();
  assert.equal(h.body.classList.contains('cinema-seated'), false, 'the hub is not hidden');
  const card = h.document.getElementById('houseHubCard');
  assert.match(card.textContent, /影院 · 未放映/);
  walk(card).find(n => n.tagName === 'BUTTON' && n.textContent === '选片').click();
  assert.equal(opened, 1);
  h.ctx.kid.seated = null;
  h.get('houseImmersion').tick();
  assert.equal(h.body.classList.contains('cinema-seated'), false);
  const css = file('arcade/cinema.css');
  assert.match(css, /body\.cinema-seated :is\(#lookDot, #usePrompt, #viewHint\) \{ visibility: hidden !important; \}/);
});

// ---------------------------------------------------------------- the study blank box
test('a hidden or parked study screen never paints: !important and no leftover layout class', () => {
  const html = file('arcade/index.html');
  assert.match(html, /#studyScreen\[hidden\], #studyBar\[hidden\] \{ display:none !important \}/);
  assert.doesNotMatch(html, /#studyScreen\[hidden\], #studyBar\[hidden\] \{ display:none \}/);
  const h = house(['arcade/study-screen.js'], {
    scene: '日记室', projection: VP, desk: element('dialog'), perspective: () => new Float32Array(16), mul: () => VP });
  const study = h.get('houseStudy');
  const dock = () => { study.open(); study.dockCamera({ view: null }, 1000 / 700, 1); study.syncWallViewport(VP, 1000, 700); };
  dock();
  const screen = walk(h.body).find(n => n.id === 'studyScreen');
  assert.equal(screen.className, 'study-shelf');
  study.openWeRead();
  study.syncWallViewport(VP, 1000, 700);
  assert.deepEqual([screen.hidden, screen.className], [true, ''], 'WeRead is the native page, not a cream box');
  study.standUp();
  assert.deepEqual([study.state, screen.hidden, screen.className], ['parked', true, '']);
  dock();
  study.enter('shelf');
  study.standUp();
  assert.deepEqual([screen.hidden, screen.className], [true, '']);
});

// ---------------------------------------------------------------- arrows
test('arrows no longer walk or turn: the house key handler never takes them', () => {
  const room = file('arcade/room.js');
  const handler = room.slice(room.indexOf("addEventListener('keydown'"), room.indexOf('const machineBlocks'));
  const keys = new Set(), listeners = [];
  vm.runInNewContext(handler, {
    addEventListener: (_t, fn) => listeners.push(fn), keys, window: {}, document: { getElementById: () => ({ open: false }) },
    switching: false, playing: false, menuOpen: false, shown: -1, destination: null, scene: '大厅', galleryKey: () => false,
  });
  for (const code of [...ARROWS, 'KeyW']) listeners[0]({ code, preventDefault() {} });
  assert.deepEqual([...keys], ['KeyW']);
  // Nothing else puts a key into that set, so walkDirection never sees a keyboard arrow.
  for (const p of ['arcade/room.js', 'arcade/home.js', 'arcade/immersion.js']) {
    assert.equal((file(p).match(/\bkeys\.add\(/g) || []).length, p === 'arcade/room.js' ? 2 : 0, p);
  }
  for (const p of ['arcade/house.js', 'arcade/room.js', 'arcade/view.js']) assert.doesNotMatch(file(p), /方向键行走|←→ +turn|Arrows or WASD/);
});

test('the router sends arrows to the screen of this room only, and leaves typing, hub and games alone', () => {
  const got = [];
  const owner = name => ({ wallKey: code => (got.push(name + ':' + code), true) });
  const h = immersed({ houseCinema: owner('cinema'), houseWebRoom: owner('web'), houseStereo: owner('stereo'), houseStudy: {
    ...owner('study'), isOpen: () => false } });
  for (const id of ['mpPanel', 'mpKnock']) h.document.getElementById(id).hidden = true;
  for (const [scene, name] of [['影院', 'cinema'], ['网络房', 'web'], ['大厅', 'stereo'], ['日记室', 'study']]) {
    h.ctx.scene = scene;
    for (const code of ARROWS) {
      const e = press(h, code);
      assert.equal(e.defaultPrevented, true);
      assert.equal(got.at(-1), name + ':' + code);
    }
  }
  got.length = 0;
  press(h, 'ArrowLeft', { target: element('input') });
  press(h, 'ArrowLeft', { target: element('textarea') });
  press(h, 'ArrowLeft', { metaKey: true });
  press(h, 'KeyW');
  for (const [key, value] of [['playing', true], ['menuOpen', true], ['desk', { open: true }]]) {
    const old = h.ctx[key];
    h.ctx[key] = value;
    press(h, 'ArrowLeft');
    h.ctx[key] = old;
  }
  h.get('houseImmersion').openHub();
  press(h, 'ArrowLeft');
  assert.deepEqual(got, []);
});

test('study remote: parked WeRead gets the key, and the hint shows exactly once', () => {
  const pills = [], storage = {};
  const run = () => {
    const h = house(['arcade/study-screen.js'], { scene: '日记室', projection: VP, desk: element('dialog'),
      perspective: () => new Float32Array(16), mul: () => VP }, { storage });
    h.window.houseLook = { locked: () => true };
    h.window.houseAlerts = { push: p => pills.push(p) };
    const study = h.get('houseStudy');
    const park = () => {
      study.open(); study.dockCamera({ view: null }, 1000 / 700, 1); study.syncWallViewport(VP, 1000, 700);
      if (study.state === 'shelf') study.openWeRead();
      study.syncWallViewport(VP, 1000, 700);
      study.standUp();
      h.flush();
    };
    return { h, study, park };
  };
  const a = run();
  assert.equal(a.study.wallKey('ArrowLeft'), false, 'nothing is on the wall yet');
  a.park();
  a.park();
  assert.equal(pills.length, 1);
  assert.deepEqual([pills[0].text, pills[0].ttl], ['📖 方向键 ←/→ 翻页 · ↑/↓ 滚动', 4200]);
  assert.equal(a.h.store.get('house-study-arrow-hint-seen'), '1');
  for (const key of ARROWS) {
    assert.equal(a.study.wallKey(key), true);
    assert.deepEqual([a.h.messages.at(-1).action, a.h.messages.at(-1).key], ['key', key]);
  }
  assert.equal(a.study.wallKey('KeyA'), false);
  a.h.ctx.scene = '大厅';
  assert.equal(a.study.wallKey('ArrowLeft'), false);
  storage['house-study-arrow-hint-seen'] = '1';          // a later visit
  run().park();
  assert.equal(pills.length, 1);
});

test('cinema remote: a parked film seeks 5 s and changes volume 10%; a parked site gets the key', () => {
  const h = house(['arcade/cinema.js'], { scene: '影院', projection: VP, kid: { x: 0, z: -3, seated: null } });
  const c = h.get('houseCinema');
  c.open('screen');
  c.openLiveStream({ getTracks: () => [] }, 'film');
  if (c.isWallDocked()) c.parkWall();
  assert.equal(c.isWallProjecting(), true);
  const video = h.document.getElementById('cinemaVideo');
  Object.assign(video, { duration: 100, currentTime: 50, volume: .95 });
  for (const [key, field, expected] of [['ArrowRight', 'currentTime', 55], ['ArrowLeft', 'currentTime', 50],
    ['ArrowUp', 'volume', 1], ['ArrowDown', 'volume', .9]]) {
    assert.equal(c.wallKey(key), true, key);
    assert.ok(Math.abs(video[field] - expected) < 1e-9, `${key} ${video[field]}`);
  }
  assert.match(walk(h.body).find(n => n.id === 'cinemaOsd').textContent, /音量 90%/);

  const s = house(['arcade/cinema.js'], { scene: '影院', projection: VP });
  const site = s.get('houseCinema');
  site.openStream('https://www.douyin.com/');
  site.syncWallViewport(VP, 1000, 700);
  site.parkWall();
  if (site.isWallDocked() || site.isWallProjecting()) {
    s.messages.length = 0;
    site.wallKey('ArrowDown');
  }
  assert.deepEqual(s.messages.map(m => [m.action, m.key]), [['key', 'ArrowDown']]);
});

test('web room and hall stereo remotes forward to their own parked page only', () => {
  const w = house(['arcade/webroom.js'], { scene: '网络房', projection: VP });
  const web = w.get('houseWebRoom');
  assert.equal(web.wallKey('ArrowUp'), false);
  web.open('github');
  web.syncWallViewport(VP, 1000, 700);
  web.parkWall();
  w.messages.length = 0;
  assert.equal(web.wallKey('ArrowUp'), true);
  assert.deepEqual([w.messages[0].action, w.messages[0].key], ['key', 'ArrowUp']);
  w.ctx.scene = '影院';
  assert.equal(web.wallKey('ArrowUp'), false);
  const stereo = file('arcade/stereo.js');
  assert.match(stereo, /function wallKey\(code\)[\s\S]{0,400}scene !== '大厅'[\s\S]{0,160}postWall\('key', \{ key: code \}\)/);
});

// ---------------------------------------------------------------- the Mac bridge
const swift = file('desktop/mac/HouseDesktop.swift');
const SCRIPT = swift.slice(swift.indexOf('wallKeyScript = """') + 'wallKeyScript = """'.length,
  swift.indexOf('"""', swift.indexOf('wallKeyScript = """') + 'wallKeyScript = """'.length));

test('Swift: a four-name allow-list, arguments never spliced, and arrows pass the key monitor', () => {
  assert.match(swift, /wallKeyCodes: \[String: Int\] = \[\s*"ArrowLeft": 37, "ArrowUp": 38, "ArrowRight": 39, "ArrowDown": 40,\s*\]/);
  assert.match(swift, /case "key":[\s\S]{0,260}let keyCode = Self\.wallKeyCodes\[key\][\s\S]{0,200}callAsyncJavaScript\(Self\.wallKeyScript, arguments: \["key": key, "keyCode": keyCode\]/);
  assert.doesNotMatch(SCRIPT, /\\\(/, 'no Swift interpolation inside the script');
  assert.match(swift, /guard let self, event\.keyCode == 53, event\.window === self\.window else \{ return event \}/);
});

test('the page script: keydown/keyup, scroll and seek fallbacks, never twice, never into a field', () => {
  const play = (key, { handled = false, moves = 0, field = null } = {}) => {
    const events = [], scrolls = [];
    const video = { paused: false, ended: false, currentTime: 30, clientWidth: 640, clientHeight: 360 };
    const node = tag => ({ tagName: tag, dispatchEvent(e) {
      events.push([e.type, e.keyCode, tag]);
      if (e.type === 'keydown') { if (handled) e.defaultPrevented = true; video.currentTime += moves; }
    } });
    const body = node('BODY');
    const document = { body, documentElement: body, activeElement: field ? node(field) : body,
      querySelectorAll: () => [video], elementFromPoint: () => body };
    const window = { innerWidth: 800, innerHeight: 600, scrollBy: o => scrolls.push(o.top) };
    const keyCode = 37 + ['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown'].indexOf(key);
    class KeyboardEvent { constructor(type, init) { this.type = type; this.defaultPrevented = false; Object.assign(this, { key: init.key }); } }
    vm.runInNewContext(`(function (key, keyCode) {${SCRIPT}})(key, keyCode)`, { document, window, KeyboardEvent, key, keyCode });
    return { events, scrolls, time: video.currentTime };
  };
  assert.deepEqual(play('ArrowDown').events, [['keydown', 40, 'BODY'], ['keyup', 40, 'BODY']]);
  assert.deepEqual(play('ArrowDown').scrolls, [260]);
  assert.deepEqual(play('ArrowUp').scrolls, [-260]);
  assert.deepEqual(play('ArrowDown', { handled: true }).scrolls, []);
  assert.equal(play('ArrowRight').time, 35);
  assert.equal(play('ArrowLeft').time, 25);
  assert.equal(play('ArrowRight', { handled: true }).time, 30);
  assert.equal(play('ArrowRight', { moves: 10 }).time, 40, 'a player that moved itself is left alone');
  assert.equal(play('ArrowLeft', { field: 'INPUT' }).events[0][2], 'BODY');
});

// ---------------------------------------------------------------- Tuanzi
test('Tuanzi keeps its distance, stays off the study desk, and is petted only from the front', () => {
  const [, min, max, at] = file('arcade/companion.js').match(/FOLLOW_MIN = ([\d.]+), FOLLOW_MAX = ([\d.]+), FOLLOW_AT = ([\d.]+)/);
  assert.ok(+min >= 2.1 && +at > +min && +max > +at);
  const h = house(['arcade/companion.js'], { scene: '日记室', kid: { x: 1.8, z: 3, face: 0, moving: false },
    draw() {}, rgb: () => [1, 1, 1], firstPerson: true });
  const cat = h.get('companion');
  cat.enterRoom('日记室', '大厅');
  let pets = 0;
  for (const [x, z, face] of [[1.8, 3, 0], [4.6, 4, -Math.PI / 2], [-.7, -3, Math.PI], [1.8, 2.2, 0]]) {
    Object.assign(h.ctx.kid, { x, z, face });
    for (let i = 0; i < 1200; i++) {
      cat.tick(1 / 60);
      const d = cat.debug();
      if (!d.visible || d.perch > 0) continue;
      assert.ok(!(d.x > -.6 && d.x < 4.2 && d.z > 2.6), `on the desk side (${d.x}, ${d.z})`);
    }
    assert.ok(cat.debug().distance >= 1.8, `crowding: ${cat.debug().distance}`);
    if (cat.canPet()) pets++;
  }
  assert.equal(pets, 0);
});
