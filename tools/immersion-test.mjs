// Node only: global immersion (arcade/immersion.js) with the real mouse-look block of home.js and
// the real keydown handler of room.js, on a small fake DOM and a fake Mac pointer bridge.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const file = p => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const IMMERSION = file('arcade/immersion.js'), HOME = file('arcade/home.js'), ROOM = file('arcade/room.js');
const NET = file('arcade/net.js'), SWIFT = file('desktop/mac/HouseDesktop.swift');
let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log('  ✓ ' + name); };
const between = (src, from, to) => {
  const a = src.indexOf(from), b = src.indexOf(to, a);
  assert.ok(a >= 0 && b > a, `slice ${from} … ${to}`);
  return src.slice(a, b + to.length);
};
const MOUSE_LOOK = between(HOME.slice(HOME.indexOf('// ---------------------------------------------------------------- mouse-look')), '(()=>{', '\n})();');
const KEYDOWN = between(ROOM, "addEventListener('keydown'", 'const machineBlocks').replace(/const machineBlocks$/, '');

function house({ coarse = false, native = true } = {}) {
  const calls = [], sent = [], timers = [], listeners = { capture: {}, bubble: {} };
  let clock = 1000, env;
  const listen = (type, fn, capture) => (listeners[capture ? 'capture' : 'bubble'][type] ||= []).push(fn);

  class Node {
    constructor(tag = 'div') {
      this.tagName = tag.toUpperCase(); this.children = []; this.dataset = {}; this.attrs = {}; this.on = {};
      this.hidden = false; this.disabled = false; this.className = ''; this._text = '';
      const set = new Set();
      this.classList = { add: c => set.add(c), remove: c => set.delete(c), contains: c => set.has(c),
        toggle: (c, on = !set.has(c)) => (on ? set.add(c) : set.delete(c), on) };
    }
    set textContent(v) { this._text = String(v); this.children = []; }
    get textContent() { return this._text + this.children.map(c => c.textContent).join(''); }
    appendChild(c) { this.children.push(c); return c; }
    replaceChildren(...next) { this._text = ''; this.children = next; }
    setAttribute(k, v) { this.attrs[k] = v; }
    addEventListener(type, fn) { this.on[type] = fn; }
    click() { if (!this.disabled) this.on.click?.(); }
    focus() { env.document.activeElement = this; }
    blur() { env.document.activeElement = env.document.body; }
    all() { return this.children.flatMap(c => [c, ...c.all()]); }
    querySelectorAll() { return this.all().filter(c => c.tagName === 'BUTTON'); }
  }
  const nodes = {};
  for (const id of ['houseHub', 'houseHubCard', 'usePrompt', 'houseAlerts', 'lookDot']) nodes[id] = new Node();
  nodes.houseHub.hidden = true;
  const body = new Node('body');

  env = vm.createContext({
    console,
    performance: { now: () => clock },
    setTimeout: (fn, ms) => timers.push({ fn, at: clock + ms }),
    requestAnimationFrame: () => {},
    matchMedia: q => ({ matches: q.includes('coarse') ? coarse : !coarse }),
    document: { body, activeElement: body, hidden: false, fullscreenElement: null, pointerLockElement: null,
      getElementById: id => id === 'desk' ? env.desk : nodes[id] || null, createElement: t => new Node(t),
      querySelector: () => env.dialogOpen ? {} : null, addEventListener: () => {} },
    addEventListener: listen,
    canvas: { clientWidth: 800, clientHeight: 600 },
    houseDesktop: native ? { native: true, pointerLock: true, postMessage: m => sent.push(m) } : undefined,
    // the globals of the house that the three scripts read
    menuOpen: true, shown: -1, playing: false, switching: false, desk: { open: false }, scene: '大厅',
    kid: { x: 0, z: 0, face: 0, seated: null, level: 0 }, keys: new Set(), destination: null, near: null, focus: null,
    cameraInput: () => true, clearKeys: () => { env.keys.clear(); calls.push('clearKeys'); }, resetPointers: () => {},
    currentRoomName: () => env.scene, inRoom: () => false, byChair: () => false, nearbyDoor: () => undefined,
    indoorFocus: () => null, galleryKey: () => false, firstPerson: false, musicOn: true,
  });
  env.window = env;
  const log = name => (...a) => { calls.push([name, ...a.filter(x => typeof x === 'string')].join(':')); };
  Object.assign(env, { toggleDoor: log('door'), useScene: log('useScene'), indoorUse: log('indoorUse'), travel: log('travel'),
    houseMap: () => { calls.push('map'); env.desk.open = true; }, galleryEscape: log('galleryEscape'),
    galleryEnter: log('galleryEnter'), open: log('cabinet'), openLiftSelector: log('lift'), viewerKey: () => { env.shown = -1; },
    close: () => { calls.push('closeGame'); env.playing = false; },
    closeMenu: () => { env.menuOpen = false; env.houseImmersion.enter(); }, showMenu: () => { env.menuOpen = true; },
    toggleView: () => { env.firstPerson = !env.firstPerson; }, toggleMusic: () => { env.musicOn = !env.musicOn; } });

  vm.runInContext(MOUSE_LOOK, env);
  vm.runInContext(IMMERSION, env);
  vm.runInContext(KEYDOWN, env);
  const immersion = vm.runInContext('houseImmersion', env);
  const interact = vm.runInContext('houseInteract', env);
  const alerts = vm.runInContext('houseAlerts', env);

  const fire = (type, event = {}) => {
    let stopped = false;
    const e = { type, defaultPrevented: false, repeat: false, target: env.document.activeElement,
      preventDefault() { this.defaultPrevented = true; }, stopPropagation() {}, stopImmediatePropagation() { stopped = true; }, ...event };
    for (const phase of ['capture', 'bubble']) for (const fn of listeners[phase][type] || []) { if (stopped) return e; fn(e); }
    return e;
  };
  const tick = () => immersion.tick();
  const wait = ms => {
    clock += ms;
    for (const t of timers.splice(0)) if (t.at <= clock) t.fn(); else timers.push(t);
    tick();
  };
  const locks = () => sent.filter(m => m.action === 'lockPointer').length;
  const enter = () => { env.closeMenu(); tick(); };
  // The Mac app's Esc monitor: while locked it swallows the key and reports why.
  const macEscape = () => env.housePointerUnlocked(sent.filter(m => m.action === 'lockPointer').at(-1).id, 'escape');
  const press = (code, extra) => { const e = fire('keydown', { code, ...extra }); tick(); return e; };
  return { env, calls, sent, nodes, immersion, interact, alerts, fire, tick, wait, locks, enter, macEscape, press,
    locked: () => env.houseLook.locked(), buttons: () => nodes.houseHubCard.querySelectorAll() };
}

// ---------------------------------------------------------------- state machine
test('entering the house locks the mouse once, without a click', () => {
  const h = house();
  assert.equal(h.immersion.state(), 'MENU');
  h.tick();
  assert.equal(h.locks(), 0);
  h.enter(); h.tick(); h.tick();
  assert.equal(h.locks(), 1);
  assert.equal(h.immersion.state(), 'IMMERSED');
});

test('closing any surface re-locks exactly once', () => {
  for (const [name, open, close] of [
    ['desk (map, diary)', e => { e.desk.open = true; }, e => { e.desk.open = false; }],
    ['photo viewer', e => { e.shown = 0; }, e => { e.shown = -1; }],
    ['mini-game', e => { e.playing = true; }, e => { e.playing = false; }],
    ['piano', e => { e.housePiano = { isOpen: () => true }; }, e => { e.housePiano = undefined; }],
    ['study screen', e => { e.houseStudy = { isOpen: () => true }; }, e => { e.houseStudy = undefined; }],
    ['wall screen', e => { e.mediaRooms = { overlayOpen: () => true, engine: () => null }; }, e => { e.mediaRooms = undefined; }],
    ['modal dialog', e => { e.dialogOpen = true; }, e => { e.dialogOpen = false; }],
  ]) {
    const h = house();
    h.enter();
    open(h.env);
    h.env.houseLook.unlock();                  // home.js's watch() does this on the next frame
    h.tick(); h.tick();
    assert.equal(h.locked(), false, name);
    assert.equal(h.immersion.state(), 'SURFACE', name);
    close(h.env);
    h.tick(); h.tick(); h.tick();
    assert.equal(h.locks(), 2, name);
    assert.equal(h.locked(), true, name);
  }
});

test('the hub and the save menu never re-lock', () => {
  const h = house();
  h.enter();
  h.macEscape();
  assert.equal(h.immersion.state(), 'HUB');
  assert.equal(h.nodes.houseHub.hidden, false);
  for (let i = 0; i < 5; i++) h.wait(500);
  h.fire('focus');
  assert.equal(h.locks(), 1);
  h.buttons().find(b => b.dataset.act === 'saves').click();   // hub → save menu (no key on purpose)
  assert.equal(h.immersion.state(), 'MENU');
  assert.equal(h.immersion.hubOpen, false);
  h.wait(5000);
  assert.equal(h.locks(), 1);
  h.press('Escape');                            // back to the house
  assert.equal(h.locks(), 2);
});

test('touch devices are never immersed and a blur opens no hub', () => {
  const h = house({ coarse: true });
  h.enter();
  h.wait(1000); h.fire('focus'); h.fire('blur');
  assert.equal(h.locks(), 0);
  assert.equal(h.immersion.hubOpen, false);
  assert.equal(h.env.document.body.classList.contains('has-mouse'), false, 'touch keeps the corner HUD');
});

test('window blur opens the hub; a lock dropped without a reason is retried, not looped', () => {
  const h = house();
  h.enter();
  h.env.housePointerUnlocked(h.sent.at(-1).id);             // full screen, a sheet, a refusal
  assert.equal(h.immersion.hubOpen, false);
  h.wait(300);
  assert.equal(h.locks(), 2);
  h.env.housePointerUnlocked(h.sent.at(-1).id);             // refused again
  h.wait(300); h.wait(300);
  assert.equal(h.locks(), 2);
  h.immersion.relock();                                     // window focus / full screen settled
  assert.equal(h.locks(), 3);
  h.env.housePointerUnlocked(h.sent.at(-1).id, 'blur');
  assert.equal(h.immersion.hubOpen, true);
});

test('the native bridge ignores a stale lock id', () => {
  const h = house();
  h.enter();
  h.env.housePointerUnlocked(999, 'escape');
  assert.equal(h.locked(), true);
  assert.equal(h.immersion.hubOpen, false);
});

test('a lock the browser refuses shows 点击画面继续 and a movement key asks again', () => {
  const h = house({ native: false });
  let asked = 0;
  h.env.canvas.requestPointerLock = () => { asked++; };
  h.env.document.exitPointerLock = () => {};
  h.enter();
  assert.equal(asked, 1);
  assert.equal(h.nodes.usePrompt.textContent, '点击画面继续');
  h.press('KeyW');
  assert.equal(asked, 2);
});

test('browser closing a mini-game never auto-locks on tick/focus, and Safari waits for a click', () => {
  const h = house({ native: false });
  let asked = 0;
  h.env.navigator = { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15' };
  h.env.canvas.requestPointerLock = () => { asked++; };
  h.env.document.exitPointerLock = () => {};
  h.enter();
  assert.equal(asked, 1);
  h.env.playing = true;
  h.tick();
  h.env.playing = false;
  h.tick();
  h.fire('focus');
  h.press('KeyW');
  assert.equal(asked, 1, 'Safari never triggers ghost pointer lock after exiting a game');
  assert.equal(h.nodes.usePrompt.textContent, '点击画面继续');
});

// ---------------------------------------------------------------- Esc: one press, one step
const owner = (h, name, state) => {
  h.env[name] = {
    isOpen: () => state.open, isWallDocked: () => state.open, isWallProjecting: () => false,
    handleEscape: () => { if (!state.open) return false; state.open = false; h.calls.push('esc:' + name); return true; },
  };
};

test('the eight rows of the Esc table', () => {
  let h = house(); h.enter(); h.env.houseUnlockPointer();
  const input = { tagName: 'INPUT', blur() { h.env.document.activeElement = h.env.document.body; h.calls.push('blur'); } };
  h.env.document.activeElement = input;                     // 1 text field
  owner(h, 'houseNet', { open: true });
  h.press('Escape');
  assert.ok(h.calls.includes('blur') && !h.calls.includes('esc:houseNet'));
  h.press('Escape');                                        // 2 online panel
  assert.ok(h.calls.includes('esc:houseNet'));
  assert.equal(h.immersion.hubOpen, false);

  for (const name of ['housePiano', 'houseStudy', 'houseStereo', 'houseCinema', 'houseWebRoom']) {   // 3 room screens
    h = house(); h.enter(); h.env.houseUnlockPointer();
    owner(h, name, { open: true });
    const e = h.press('Escape');
    assert.ok(h.calls.includes('esc:' + name), name);
    assert.ok(e.defaultPrevented, name);
    assert.equal(h.immersion.hubOpen, false, name + ' closing never opens the hub');
  }

  for (const [set, done] of [                               // 4 dialog, viewer, save menu
    [e => { e.desk.open = true; }, () => {}],
    [e => { e.shown = 0; }, h => assert.equal(h.env.shown, -1)],
    [e => { e.menuOpen = true; }, h => assert.equal(h.env.menuOpen, false)],
  ]) {
    h = house(); h.enter(); h.env.houseUnlockPointer();
    set(h.env);
    h.press('Escape');
    done(h);
    assert.equal(h.immersion.hubOpen, false);
  }

  h = house(); h.enter(); h.env.houseUnlockPointer();       // 5 game
  h.env.playing = true; h.tick();
  h.press('Escape');
  assert.ok(h.calls.includes('closeGame'));
  assert.equal(h.immersion.hubOpen, false, 'closing a game never opens the hub');
  assert.equal(h.locked(), true, 'and immersion comes back');

  h = house(); h.enter(); h.macEscape(); h.tick();          // 6 hub open
  h.press('Escape');
  assert.equal(h.immersion.hubOpen, false);
  assert.equal(h.locked(), true);

  h = house(); h.enter();                                   // 7 immersed
  h.press('Escape');
  assert.equal(h.immersion.hubOpen, true);
  assert.equal(h.locked(), false);

  for (const scene of ['大厅', '音乐室', '']) {              // 8 nothing open
    h = house(); h.enter(); h.env.houseUnlockPointer();
    h.env.scene = scene;
    h.env.kid.seated = { id: 'sofa' };
    h.press('Escape');
    assert.equal(h.immersion.hubOpen, true);
    assert.ok(!h.calls.some(c => /travel|galleryEscape|indoorUse/.test(c)), 'Esc neither leaves the room nor stands up');
  }
});

test('a held Esc is one step', () => {
  const h = house();
  h.enter();
  h.press('Escape');
  for (let i = 0; i < 10; i++) assert.ok(h.press('Escape', { repeat: true }).defaultPrevented);
  assert.equal(h.immersion.hubOpen, true);
});

test('the hub: focus, keys, legend and buttons', () => {
  const h = house();
  h.enter();
  h.env.keys.add('KeyW');
  h.macEscape();
  assert.equal(h.env.keys.size, 0, 'movement keys are cleared');
  assert.equal(h.env.document.activeElement.dataset.act, 'resume');
  assert.ok(h.nodes.houseHubCard.textContent.includes('我的小屋'));
  assert.ok(h.nodes.houseHubCard.textContent.includes('WASD 走动 · 空格 跳'));
  const names = () => h.buttons().map(b => b.dataset.act);
  assert.deepEqual(names(), ['resume', 'map', 'online', 'view', 'saves', 'hall', 'sound']);
  assert.equal(h.buttons()[5].disabled, true, '回到中央大厅 is off in the hall');
  h.press('ArrowDown');
  assert.equal(h.env.document.activeElement.dataset.act, 'map');
  h.press('KeyV');
  assert.equal(h.env.firstPerson, true);
  assert.equal(h.immersion.hubOpen, true, 'V stays in the hub');
  assert.equal(h.press('KeyW').defaultPrevented, true);
  assert.equal(h.env.keys.size, 0, 'the house does not walk behind the hub');
  h.buttons().find(b => b.dataset.act === 'sound').click();
  assert.ok(names().includes('music') && names().includes('gameSound'));
  h.buttons().find(b => b.dataset.act === 'music').click();
  assert.equal(h.env.musicOn, false);
  h.press('KeyM');
  assert.ok(h.calls.includes('map'));
  assert.equal(h.immersion.hubOpen, false);
  assert.equal(h.locked(), false);
  h.env.desk.open = false; h.tick();
  assert.equal(h.locked(), true, 'closing the map returns to immersion');
});

test('the hub shows a parked wall screen and waiting knocks', () => {
  const h = house();
  const answered = [];
  h.env.houseCinema = { isWallProjecting: () => true, stopWallProjection: () => h.calls.push('stopWall'), isOpen: () => false };
  h.env.houseNet = { pendingKnocks: () => [{ id: 'k1', name: '小明' }], answerKnock: (...a) => answered.push(a), onlineCount: () => 2 };
  h.enter(); h.macEscape();
  assert.ok(h.nodes.houseHubCard.textContent.includes('正在放映 · 影院'));
  h.buttons().find(b => b.dataset.act === 'stop').click();
  h.buttons().find(b => b.dataset.act === 'admit:k1').click();
  assert.ok(h.calls.includes('stopWall'));
  assert.deepEqual(answered, [['k1', 'admit']]);
});

// ---------------------------------------------------------------- the E prompt
const SITUATIONS = {
  door: e => { e.nearbyDoor = () => ({ name: '影院', open: false }); },
  lantern: e => { e.houseLanterns = { action: () => ({ kind: 'release' }), performAction: () => e.calls_('lantern') }; },
  stereo: e => { e.houseStereo = { action: () => ({ kind: 'stereo' }), openDesk: () => e.calls_('stereo'), isOpen: () => false }; },
  townGame: e => { e.kid.z = 25; e.houseTownGames = { nearest: () => ({ id: 'starlight-arena' }), activate: id => e.calls_(id) }; },
  townZone: e => { e.kid.z = 25; e.houseTownZones = { nearestAction: () => ({ id: 'postal-arcade', label: { zh: '寄出一封晚霞信' } }), activate: id => e.calls_(id) }; },
  cinema: e => { e.scene = '影院'; e.mediaRooms = { overlayOpen: () => false, nearbyPortal: () => null, engine: () => ({ verb: () => '坐下' }) }; },
  vinyl: e => { e.scene = '音乐室'; e.indoorFocus = () => ({ target: { id: 'vinyl', kind: 'vinyl', verb: '播放 / 停止' } }); },
  piano: e => { e.scene = '音乐室'; },
  diary: e => { e.byChair = () => true; },
  seat: e => { e.indoorFocus = () => ({ target: { id: 'sofa', kind: 'seat', verb: '坐下' } }); },
  lift: e => { e.scene = ''; e.inRoom = () => true; e.focus = { type: 'lift' }; },
  wish: e => { e.houseLanterns = { action: () => ({ kind: 'stand' }), performAction: () => e.calls_('lantern') }; },
  cat: e => { e.companion = { canPet: () => true, tryPet: () => e.calls_('pet') }; },
  cabinet: e => { e.scene = ''; e.near = { game: { id: 'snake' } }; },
};

test('#usePrompt and the E key always agree, in 2–6 characters', () => {
  const verbs = {};
  for (const [name, set] of Object.entries(SITUATIONS)) {
    const h = house();
    h.env.calls_ = c => h.calls.push(c);
    h.enter();
    set(h.env);
    h.tick();
    const act = h.interact.current();
    assert.ok(act && act.key === 'E', name);
    assert.ok(act.verb.length >= 2 && act.verb.length <= 6, `${name}: ${act.verb}`);
    assert.equal(h.nodes.usePrompt.textContent, 'E' + act.verb, name);
    assert.ok(h.nodes.usePrompt.classList.contains('show') && h.nodes.lookDot.classList.contains('aim'), name);
    const before = h.calls.length;
    act.run();
    const direct = h.calls.slice(before);
    h.env.desk.open = false;
    assert.equal(h.fire('keydown', { code: 'KeyE' }).defaultPrevented, true, name);
    assert.deepEqual(h.calls.slice(before + direct.length), direct, name);
    assert.ok(direct.length, name);
    verbs[name] = act.verb;
  }
  assert.equal(verbs.townGame, '进入砂城');
  assert.equal(verbs.piano, '弹钢琴');
  assert.equal(verbs.vinyl, '放唱片');
});

test('the E chain keeps its old priority; every town label is short; nothing answers under a screen', () => {
  const h = house();
  h.env.calls_ = () => {};
  h.enter();
  const order = ['door', 'lantern', 'stereo', 'townGame', 'townZone'];
  for (const name of [...order].reverse()) SITUATIONS[name](h.env);
  for (const [i, prefix] of ['door', 'lantern', 'stereo', 'town:', 'zone:'].entries()) {
    assert.ok(h.interact.current().id.startsWith(prefix), order[i]);
    if (i === 0) h.env.nearbyDoor = () => undefined;
    if (i === 1) h.env.houseLanterns = undefined;
    if (i === 2) h.env.houseStereo = undefined;
    if (i === 3) h.env.houseTownGames = undefined;
  }
  const dir = new URL('../arcade/town-zones/', import.meta.url);
  for (const name of fs.readdirSync(dir).filter(n => n.endsWith('.js'))) {
    const id = name.replace('.js', '');
    h.env.houseTownZones = { nearestAction: () => ({ id, label: { zh: '很长很长很长的名字' } }), activate: () => {} };
    assert.ok(h.interact.current().verb.length <= 6, id);
  }
  for (const key of ['menuOpen', 'playing', 'switching']) {
    h.env[key] = true;
    assert.equal(h.interact.current(), null, key);
    h.env[key] = false;
  }
});

test('the prompt is redrawn only when the target changes, and hides when not immersed', () => {
  const h = house();
  h.enter();
  SITUATIONS.seat(h.env);
  h.tick();
  const first = h.nodes.usePrompt.children[0];
  h.tick(); h.tick();
  assert.equal(h.nodes.usePrompt.children[0], first);
  h.macEscape(); h.tick();
  assert.equal(h.nodes.usePrompt.classList.contains('show'), false);
});

// ---------------------------------------------------------------- the wand, the wizardry switch, the tunnel, the photo buttons
const withMagic = () => {
  const h = house();
  vm.runInContext(file('arcade/hogwarts-magic.js'), h.env);
  h.enter();
  return h;
};

test('the holly wand: E 荧光闪烁 at its stand, after doors, gifts and stereo, before everything else', () => {
  const h = withMagic(), { STAND } = h.env.houseWizardry;
  assert.equal(h.interact.current(), null, 'nothing in the middle of the hall');
  Object.assign(h.env.kid, { x: STAND.x + 1, z: STAND.z });
  h.tick();
  assert.deepEqual([h.interact.current().id, h.interact.current().verb], ['wizard:lumos', '荧光闪烁']);
  assert.equal(h.nodes.usePrompt.textContent, 'E荧光闪烁');
  assert.equal(h.env.houseWizardry.lumosPulse(), 0);
  assert.equal(h.fire('keydown', { code: 'KeyE' }).defaultPrevented, true);
  h.wait(900);
  assert.ok(h.env.houseWizardry.lumosPulse() > .9, 'E casts it');
  h.env.calls_ = () => {};
  for (const name of ['door', 'lantern', 'stereo']) {
    SITUATIONS[name](h.env);
    assert.ok(h.interact.current().id.startsWith(name), name + ' keeps its place');
    Object.assign(h.env, { nearbyDoor: () => undefined, houseLanterns: undefined, houseStereo: undefined });
    assert.equal(h.interact.current().id, 'wizard:lumos', 'and gives it back');
  }
  SITUATIONS.seat(h.env);
  h.env.kid.seated = { id: 'sofa' };
  assert.notEqual(h.interact.current()?.id, 'wizard:lumos', 'someone seated only gets up');
  h.env.kid.seated = null;
  h.env.indoorFocus = () => null;
  h.env.houseWizardry.setEnabled(false);
  assert.equal(h.interact.current(), null, 'switched off: no prompt');
});

// A stand-in for holiday-christmas.js that remembers its switch.
const fakeChristmas = on => ({ isEnabled: () => on, setEnabled(next) { on = next; return on; },
  OUTFITS: [], currentOutfit: () => 0, closeBag() {} });

test('one master switch ✨ 奇幻圣诞 in the hub: it turns the holiday and the wizardry on and off together', () => {
  const h = withMagic(), W = h.env.houseWizardry, X = h.env.houseChristmas = fakeChristmas(true);
  const acts = () => h.buttons().map(b => b.dataset.act), find = () => h.buttons().find(b => b.dataset.act === 'xmas');
  const both = () => [X.isEnabled(), W.isEnabled()];
  h.macEscape(); h.tick();
  assert.ok(!acts().includes('wizardry'), 'no second switch');
  assert.equal(h.buttons().filter(b => /奇幻圣诞|魔法氛围|圣诞装饰/.test(b.textContent)).length, 1);
  assert.deepEqual([find().attrs.role, find().attrs['aria-checked']], ['switch', 'true']);
  assert.ok(find().textContent.includes('✨ 奇幻圣诞') && find().textContent.includes('开'));
  find().click();
  assert.deepEqual(both(), [false, false]);
  assert.equal(find().attrs['aria-checked'], 'false');
  assert.ok(find().textContent.includes('关'));
  assert.equal(h.immersion.hubOpen, true, 'the menu stays');
  find().click();
  assert.deepEqual(both(), [true, true]);
  // Out of step (set apart by hand): one press brings them together.
  W.setEnabled(false);
  find().click();
  assert.deepEqual(both(), [false, false]);
  W.setEnabled(true);
  find().click();
  assert.deepEqual(both(), [true, true]);
  // After the holiday, without its file, the same row is the wizardry's switch.
  h.env.houseChristmas = undefined;
  h.immersion.closeHub(); h.tick(); h.immersion.openHub(); h.tick();
  find().click();
  assert.equal(W.isEnabled(), false);
  assert.doesNotMatch(file('arcade/immersion.js') + file('arcade/index.html'), /魔法氛围|圣诞装饰|hub-wizardry/);
});

test('at startup the wizardry follows a Christmas that is off, unless the player chose it', () => {
  const src = file('arcade/immersion.js'), from = src.indexOf('  function syncFestive()');
  const sync = src.slice(from, src.indexOf('\n  }\n', from) + 4);
  assert.equal(src.split('syncFestive();').length, 2, 'called once');
  for (const [christmas, stored, expected] of [[false, null, false], [false, 'on', true], [true, null, true], [true, 'off', false], [null, null, true]]) {
    const store = new Map(stored ? [['house.wizardry.v1', stored]] : []);
    const env = vm.createContext({ performance: { now: () => 0 },
      localStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) } });
    env.window = env;
    vm.runInContext(file('arcade/hogwarts-magic.js'), env);
    env.houseWizardry ??= vm.runInContext('houseWizardry', env);
    if (christmas !== null) env.houseChristmas = fakeChristmas(christmas);
    vm.runInContext(sync + '\nsyncFestive();', env);
    assert.equal(env.houseWizardry.isEnabled(), expected, `${christmas} ${stored}`);
  }
});

test('Esc while the mouse is locked in the memory tunnel never skips the ride and opens no menu', () => {
  const h = house();
  h.enter();
  let riding = true;
  const done = { then: ok => { done.end = ok; } };
  h.env.galleryTransitionRiding = () => (riding ? done : null);
  h.macEscape(); h.tick();
  assert.deepEqual([riding, h.immersion.hubOpen, h.locked()], [true, false, false]);
  riding = false; done.end();                              // the ride ran to its end
  h.wait(350);
  assert.equal(h.locked(), true, 'and the mouse is back in the room');
  h.macEscape(); h.tick();
  assert.equal(h.immersion.hubOpen, true, 'the next Esc is the menu, as ever');
});

test('#photoButtons lie above the open menu, close it on the first click, and stay hidden while the mouse is locked', () => {
  const index = file('arcade/index.html'), gallery = file('arcade/gallery.js');
  const z = id => +index.match(new RegExp(`#${id} \\{[^}]*z-index: (\\d+)`))[1];
  assert.equal(z('photoButtons'), 48);
  assert.ok(z('photoButtons') > z('houseHub'));
  assert.match(index, /body\.mouse-locked[^{]*#photoButtons[^{]*\{[^}]*(display: none|visibility: hidden|opacity: 0)/);
  // The listener itself, run: it closes the menu before the button's own click handler, and never eats the click.
  const line = gallery.split('\n').find(l => /buttons\.addEventListener\('click'/.test(l));
  assert.ok(line, 'one listener on the row');
  const h = house(), on = {};
  h.env.houseWizardry = undefined;
  h.enter(); h.macEscape(); h.tick();
  h.env.buttons = { addEventListener: (type, fn, capture) => { on[type] = fn; assert.equal(capture, true, 'before the button itself'); } };
  vm.runInContext(line, h.env);
  assert.equal(h.immersion.hubOpen, true);
  on.click({ preventDefault() { throw new Error('the click goes on'); }, stopPropagation() { throw new Error('the click goes on'); } });
  assert.equal(h.immersion.hubOpen, false);
  h.env.houseImmersion = undefined;
  on.click({});
});

// ---------------------------------------------------------------- alerts
function withKnock() {
  const h = house();
  const knocks = [{ id: 'k1', name: '小明' }, { id: 'k2', name: '小红' }], answered = [];
  h.env.houseNet = { pendingKnocks: () => [...knocks], handleEscape: () => false,
    answerKnock: (id, type) => { answered.push([id, type]); knocks.splice(knocks.findIndex(k => k.id === id), 1); } };
  h.enter();
  return { ...h, answered, knocks, pills: () => h.nodes.houseAlerts.children };
}

test('a knock pill comes first, counts the others and answers Y / N after 400 ms', () => {
  const h = withKnock();
  h.alerts.push({ text: '小刚 👋' });
  h.alerts.push({ text: '小刚：在吗', ms: 5000 });
  assert.equal(h.pills().length, 2, 'two pills at most');
  assert.equal(h.pills()[0].textContent, '🔔 小明 正在敲门+1Y开门N拒绝');
  assert.equal(h.pills()[0].attrs.role, 'alert');
  h.wait(399); h.press('KeyY');
  assert.deepEqual(h.answered, []);
  h.wait(1); h.press('KeyY');
  assert.deepEqual(h.answered, [['k1', 'admit']]);
  h.press('KeyN');
  assert.equal(h.answered.length, 1, 'the next knock waits its own 400 ms');
  h.wait(400); h.press('KeyN');
  assert.deepEqual(h.answered[1], ['k2', 'deny']);
});

test('Y / N are ignored while typing, repeating, with a modifier, unlocked or in a game', () => {
  const h = withKnock();
  h.wait(500);
  h.press('KeyY', { repeat: true });
  for (const mod of ['metaKey', 'ctrlKey', 'altKey', 'shiftKey']) h.press('KeyY', { [mod]: true });
  h.press('KeyY', { target: { tagName: 'INPUT' } });
  h.env.houseUnlockPointer(); h.press('KeyY');
  h.env.playing = true; h.wait(1000); h.press('KeyY');
  assert.deepEqual(h.answered, []);
  assert.equal(h.pills()[0].textContent, '🔔 小明 正在敲门+1退出游戏后处理');
});

test('chat is one line of 40 characters for 5 s, emotes and joins last 3 s', () => {
  const h = house();
  h.enter();
  h.alerts.onNotice({ type: 'chat', name: '小明', text: '啊'.repeat(100) });
  h.alerts.onNotice({ type: 'join', name: '小红' });
  const pills = () => h.nodes.houseAlerts.children.map(p => p.textContent);
  assert.equal(pills()[1].length, 40);
  assert.ok(pills()[0].startsWith('小红 👋'));
  h.wait(3000);
  assert.equal(pills().length, 1);
  h.wait(2000);
  assert.equal(pills().length, 0);
});

// ---------------------------------------------------------------- wiring
test('net.js answers knocks in one place and keeps its toast for when not immersed', () => {
  assert.equal(NET.match(/knockId: id, allowedRooms: hostAllowed \}/g).length, 1);
  assert.equal(NET.match(/function answerKnock\(/g).length, 1);
  assert.ok(NET.includes("answerKnock(id, 'admit')") && NET.includes("answerKnock(id, 'deny')"));
  assert.ok(NET.includes('onNotice, pendingKnocks, answerKnock'));
  assert.ok(NET.includes('if (!immersed()) toast(`🚪 ${name} 在敲门`)'));
});

test('Swift: only the Esc monitor says "escape"; focus loss says "blur"', () => {
  assert.equal(SWIFT.match(/reason: "escape"/g).length, 1);
  const monitor = between(SWIFT, 'if self.pointerLocked {', 'return nil');
  assert.ok(monitor.includes('!event.isARepeat') && monitor.includes('reason: "escape"'));
  for (const fn of ['func windowDidResignKey', 'func applicationWillResignActive'])
    assert.ok(between(SWIFT, fn, '\n    }').includes('reason: "blur"'), fn);
  assert.ok(between(SWIFT, 'private func unlockPointer', 'func windowDidResignKey').includes('window.housePointerUnlocked?.(\\(releasedId)\\(why));'));
  assert.ok(SWIFT.includes('func windowDidEnterFullScreen') && SWIFT.includes('func windowDidExitFullScreen'));
});

test('the five-step guide: town ticks by walking out of the south door', () => {
  const h = house();
  const store = new Map();
  h.env.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k),
    key: i => [...store.keys()][i] ?? null, get length() { return store.size; } };
  const guide = h.env.houseImmersion?.onboard ?? vm.runInContext('houseImmersion.onboard', h.env);
  const make = h.env.document.createElement;
  h.env.document.createElement = tag => Object.assign(make(tag), { remove() {} });
  h.env.menuOpen = false;
  guide.tick();
  assert.deepEqual([guide.state().status, guide.state().total], ['active', 5]);
  h.env.kid.z = 21; guide.tick();
  assert.deepEqual([...guide.state().completed], []);
  h.env.kid.z = 23; guide.tick();
  assert.deepEqual([...guide.state().completed], ['town']);
  for (const code of ['KeyW', 'KeyE', 'KeyO', 'Escape']) guide.onKey({ code, target: null });
  assert.deepEqual([...guide.state().completed], ['town', 'move', 'use', 'map', 'hub']);
  h.wait(700);
  assert.equal(guide.state().status, 'done');
  for (const copy of ['转视角走动（V 切视角）', '（空格跳 · C 蹲）', '圣诞老人空投', '按住 T 说话 · R 对讲 · Y 打字', '总控菜单与声音设置']) assert.ok(IMMERSION.includes(copy), copy);
  assert.match(IMMERSION, /🔥 环境声景/);
});

test('no innerHTML, eval or blur filter; no leftover "Esc 回…" copy', () => {
  assert.ok(!/innerHTML|\beval\(|backdrop-filter/.test(IMMERSION));
  const index = file('arcade/index.html');
  assert.ok(!between(index, '/* immersion.js:', '#room {').includes('backdrop-filter:'));
  assert.ok(index.includes('<script src="home.js"></script>\n<script src="immersion.js"></script>'));
  assert.ok(index.includes('<script src="touch.js"></script>\n<script src="hogwarts-magic.js"></script>'), 'the wizardry loads after touch.js');
  for (const name of ['home', 'cinema', 'webroom', 'magic', 'gallery'])
    assert.ok(!/Esc 回大厅|Esc 回相册走廊/.test(file(`arcade/${name}.js`)), name);
});

console.log(`immersion: ${passed} passed`);
