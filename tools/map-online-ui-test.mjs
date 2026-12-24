#!/usr/bin/env node
// Batch E1c: M the illustrated map, O the friends panel, T quick chat, R walkie-talkie, P push-to-talk.
// No browser: the real room.js key handler, home.js map and net.js run in a VM with a small fake DOM.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = path => fs.readFileSync(new URL('../arcade/' + path, import.meta.url), 'utf8');
const ROOM = read('room.js'), HOME = read('home.js'), NET = read('net.js'), CSS = read('net.css'),
  IMMERSION = read('immersion.js'), INDEX = read('index.html');
let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log('  ✓ ' + name);
}

// ------------------------------------------------------------ a small DOM
class Node {
  constructor(tag) {
    Object.assign(this, { tagName: tag.toUpperCase(), children: [], parentNode: null, style: {}, attrs: {}, listeners: {},
      id: '', className: '', type: '', value: '', checked: false, hidden: false, readOnly: false, maxLength: 0, placeholder: '',
      autocomplete: '', spellcheck: true, title: '', open: false, _text: '', document: null });
    const names = () => this.className.split(' ').filter(Boolean);
    this.classList = {
      contains: c => names().includes(c),
      add: c => { if (!names().includes(c)) this.className = [...names(), c].join(' '); },
      remove: c => { this.className = names().filter(n => n !== c).join(' '); },
      toggle: (c, on = !names().includes(c)) => (on ? this.classList.add(c) : this.classList.remove(c)),
    };
  }
  set textContent(v) { this.children.forEach(c => { c.parentNode = null; }); this.children = []; this._text = String(v); }
  get textContent() { return this._text + this.children.map(c => c.textContent).join(''); }
  appendChild(c) { c.remove(); c.parentNode = this; this.children.push(c); return c; }
  insertBefore(c, ref) {
    c.remove();
    c.parentNode = this;
    const at = this.children.indexOf(ref);
    this.children.splice(at < 0 ? this.children.length : at, 0, c);
    return c;
  }
  append(...list) { list.forEach(c => this.appendChild(c)); }
  replaceChildren(...list) { this.textContent = ''; this.append(...list); }
  remove() {
    if (!this.parentNode) return;
    this.parentNode.children = this.parentNode.children.filter(c => c !== this);
    this.parentNode = null;
  }
  get childElementCount() { return this.children.length; }
  get firstElementChild() { return this.children[0]; }
  get firstChild() { return this.children[0]; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k]; }
  addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }
  dispatch(type, event = {}) {
    const e = { type, target: this, preventDefault() {}, stopPropagation() {}, ...event };
    for (const fn of this.listeners[type] || []) fn(e);
    return e;
  }
  focus() { this.document.activeElement = this; }
  blur() { if (this.document.activeElement === this) { this.document.activeElement = null; this.dispatch('blur'); } }
  contains(n) { return n === this || this.children.some(c => c.contains(n)); }
  showModal() { this.open = true; }
  close() { this.open = false; }
  all() { return this.children.flatMap(c => [c, ...c.all()]); }
  find(test) { return this.all().find(test); }
  click() { this.dispatch('click', { detail: 0 }); this.onclick?.({ target: this }); }
}
function makeDocument() {
  const document = { activeElement: null };
  document.createElement = tag => Object.assign(new Node(tag), { document });
  document.body = document.createElement('body');
  document.getElementById = id => document.body.find(n => n.id === id) || null;
  document.querySelector = () => null;
  return document;
}
const byText = (root, text) => root.find(n => n.tagName === 'BUTTON' && n.textContent === text);
const press = (code, extra = {}) => ({ code, repeat: false, defaultPrevented: false, target: null,
  preventDefault() { this.defaultPrevented = true; }, stopImmediatePropagation() { this.stopped = true; }, ...extra });

// ------------------------------------------------------------ room.js keys
function roomKeys() {
  const calls = [], listeners = [];
  const log = name => () => calls.push(name);
  const c = vm.createContext({
    addEventListener: (type, fn) => listeners.push(fn),
    document: { getElementById: () => ({ open: false }), querySelector: () => null, activeElement: null, fullscreenElement: null },
    window: { houseNet: { togglePanel: log('online'), quickChat: log('chat') } },
    switching: false, playing: false, menuOpen: false, shown: -1, keys: new Set(), destination: null, scene: '大厅',
    houseMap: log('map'), showMenu: log('saves'), galleryKey: () => false, firstPerson: false,
    cameraRig: { recenter: log('recentre') }, kid: {},
  });
  vm.runInContext(ROOM.slice(ROOM.indexOf("addEventListener('keydown'"), ROOM.indexOf('const machineBlocks')), c);
  return { calls, key: (code, extra) => { const e = press(code, extra); listeners[0](e); return e; } };
}
await test('M map, O friends, Y chat; B does nothing; R never recentres; no key opens the saves', () => {
  const h = roomKeys();
  for (const code of ['KeyM', 'KeyO', 'KeyY']) assert.equal(h.key(code).defaultPrevented, true, code);
  assert.deepEqual(h.calls, ['map', 'online', 'chat']);
  h.key('KeyB');
  h.key('KeyR');
  h.key('KeyH');
  assert.deepEqual(h.calls, ['map', 'online', 'chat']);
  for (const code of ['KeyM', 'KeyO', 'KeyY']) {
    h.key(code, { target: { tagName: 'INPUT' } });
    h.key(code, { metaKey: true });
    h.key(code, { repeat: true });
  }
  assert.equal(h.calls.length, 3);
  assert.doesNotMatch(ROOM, /showMenu\(\)/);
  assert.match(IMMERSION, /e\.code === 'KeyR' && !e\.defaultPrevented[\s\S]{0,260}toggleRadio/);
});

await test('the hub shows M and O, no key for the saves, and the new legend', () => {
  assert.match(IMMERSION, /'map', '小镇地图', 'M'/);
  assert.match(IMMERSION, /make\('kbd', online, '', 'O'\)/);
  assert.match(IMMERSION, /'saves', '存档与备份', '', hubActions\.saves/);
  assert.ok(IMMERSION.includes('WASD 走动 · 空格 跳 · C 蹲 · X 趴 · F 出拳 · E 交互 · M 地图 · O 联机 · Y 聊天 · T 说话 · R 对讲'));
  assert.doesNotMatch(IMMERSION, /KeyH|KeyU/);
});

// ------------------------------------------------------------ the map
function mapWorld() {
  const document = makeDocument(), windowKeys = [], written = [], dots = [];
  let relocks = 0;
  const ctx2d = new Proxy({ fillStyle: '' }, {
    get: (t, k) => k in t ? t[k] : k === 'fillText' ? value => written.push(String(value))
      : k === 'arc' ? () => dots.push(t.fillStyle) : () => {},
    set: (t, k, v) => { t[k] = v; return true; },
  });
  const desk = document.createElement('dialog');
  const make = document.createElement;
  document.createElement = tag => Object.assign(make(tag), { getContext: () => ctx2d, clientWidth: 880, clientHeight: 500 });
  const c = vm.createContext({
    console, performance: { now: () => 0 }, desk, menuOpen: false, switching: false, shown: -1, playing: false, scene: '大厅', WALL: 8,
    kid: { x: 0, z: 2, level: 0, face: 0 }, clearKeys() {}, decorate() {},
    element(tag, text, parent, fn) {
      const node = document.createElement(tag);
      node.textContent = text;
      if (fn) node.onclick = fn;
      parent.appendChild(node);
      return node;
    },
  });
  c.window = c;
  c.addEventListener = (type, fn) => windowKeys.push(fn);
  c.removeEventListener = (type, fn) => windowKeys.splice(windowKeys.indexOf(fn), 1);
  c.houseImmersion = { relock: () => relocks++ };
  c.houseNet = { mapFriends: () => [
    { id: 'a', name: '小明', shirt: '#112233', room: '影院', sub: -1, x: 1, y: 0, z: 1, speaking: true },
    { id: 'b', name: '小红', shirt: '#445566', room: '音乐室', sub: -1, x: 0, y: 0, z: 0 },
    { id: 'c', name: '秘密', shirt: '#778899', room: '编程室', sub: -1, x: 0, y: 0, z: 0 },
    { id: 'd', name: '躲起来', shirt: '#abcdef', room: '日记室', sub: -1, x: 0, y: 0, z: 0 },
  ] };
  c.houseWings = { wings: () => [], roomOrigin: name => ({ 影院: { x: -22, z: 9 }, 音乐室: { x: -27, z: -21 } })[name] || null };
  c.houseTownGames = { MANIFEST: [{ id: 'sunset-circuit', title: '3D 赛车', door: { x: -11.6, z: 33.5 } }] };
  c.houseTownPlan = { PLAN: { streets: [['promenade', 3.8, [[0, 23.9], [0, 46.2]]]], courts: [], rounds: [], trees: [] } };
  vm.runInContext(HOME.slice(HOME.indexOf('const houseMapView'),
    HOME.indexOf("document.getElementById('homeButton').onclick")) + '\nthis.view = houseMapView; this.map = houseMap;', c);
  const canvas = () => desk.find(n => n.tagName === 'CANVAS');
  const tip = () => desk.find(n => n.className === 'mm-tip');
  const hover = label => {
    const item = c.view.debug().items.find(i => i.label.startsWith(label));
    assert.ok(item, label);
    const [x, y] = item.rect ? [(item.rect[0] + item.rect[1]) / 2, (item.rect[2] + item.rect[3]) / 2] : [item.x, item.y];
    canvas().onpointermove({ offsetX: x, offsetY: y });
    return tip().hidden ? '' : tip().textContent;
  };
  return { c, desk, written, dots, canvas, tip, hover, relocks: () => relocks,
    key: code => { const e = press(code); [...windowKeys].forEach(fn => fn(e)); return e; }, listening: () => windowKeys.length };
}

await test('the map opens and closes on M, Esc, the button and the backdrop, and re-locks', () => {
  const m = mapWorld();
  const closed = how => {
    m.c.map();
    assert.equal(m.desk.open, true);
    assert.ok(m.desk.classList.contains('manor-map'));
    const before = m.relocks();
    how();
    assert.equal(m.desk.open, false);
    assert.equal(m.desk.classList.contains('manor-map'), false);
    assert.equal(m.relocks(), before + 1);
    assert.equal(m.listening(), 0);
  };
  closed(() => assert.ok(m.key('KeyM').stopped));
  closed(() => assert.ok(m.key('Escape').defaultPrevented));
  closed(() => m.c.map());
  closed(() => byText(m.desk, '✕ (M / Esc)').onclick());
  closed(() => { m.desk.onpointerdown({ target: m.desk }); m.desk.onclick({ target: m.desk }); });
  m.c.map();
  m.desk.onpointerdown({ target: m.canvas() });
  m.desk.onclick({ target: m.desk });
  assert.equal(m.desk.open, true, 'a drag that ends on the backdrop keeps the map');
});

await test('pure map: both floors, friends as unnamed dots, hover names, no teleport buttons', () => {
  const m = mapWorld();
  m.c.map();
  assert.match(m.desk.textContent, /我的小屋 · 全景地图当前：中央大厅 1F/);
  assert.deepEqual(m.desk.all().filter(n => n.tagName === 'BUTTON').map(n => n.textContent),
    ['1F & 小镇', '2F 回廊', '✕ (M / Esc)', '换装与地毯']);
  for (const name of ['中央大厅', '影院', '网络房', '游戏室', '照片厅', '北侧花园', 'HAPPY RACE', '罗盘广场', '风车环岛', '燕归邮廊', '星辰邮局']) {
    assert.ok(m.written.includes(name), name);
  }
  assert.ok(m.dots.includes('#112233'), 'a friend dot in shirt colour');
  assert.equal(m.hover('影院'), '影院');
  assert.equal(m.hover('HAPPY RACE'), 'HAPPY RACE');
  assert.equal(m.hover('小明'), '小明 · 影院');
  assert.equal(m.hover('你的位置'), '你的位置 · 中央大厅 1F');
  m.written.length = 0;
  byText(m.desk, '2F 回廊').onclick();
  for (const name of ['音乐室', '书房', '回忆馆', '编程室', '回廊']) assert.ok(m.written.includes(name), name);
  assert.equal(m.hover('小红'), '小红 · 音乐室');
  assert.equal(m.hover('中庭'), '中庭（俯瞰 1F）');
  const labels = m.c.view.debug().items.map(i => i.label).join();
  assert.doesNotMatch(labels, /秘密|躲起来/, 'private rooms stay private');
  assert.doesNotMatch(m.written.join(), /小明|小红/, 'no names on the paper');
});

await test('wheel zoom stays within 0.85-2.2, drag pans, double-click resets', () => {
  const m = mapWorld();
  m.c.map();
  const wheel = deltaY => m.canvas().onwheel({ deltaY, deltaMode: 0, offsetX: 440, offsetY: 250, preventDefault() {} });
  wheel(-100000);
  assert.equal(m.c.view.debug().zoom, 2.2);
  wheel(100000);
  assert.equal(m.c.view.debug().zoom, .85);
  m.canvas().ondblclick();
  assert.equal(m.c.view.debug().zoom, 1);
  const before = m.c.view.debug().items[0].rect[0];
  m.canvas().onpointerdown({ offsetX: 100, offsetY: 100 });
  m.canvas().onpointermove({ offsetX: 140, offsetY: 100 });
  m.canvas().onpointerup();
  assert.ok(Math.abs(m.c.view.debug().items[0].rect[0] - before - 40) < 1e-6);
});

// ------------------------------------------------------------ net.js
function netWorld() {
  const document = makeDocument(), listeners = {}, sent = [], ptt = [];
  let socket = null, unlocks = 0, relocks = 0, rtcChange = null;
  class Socket {
    constructor() { socket = this; this.readyState = 1; }
    send(data) { sent.push(JSON.parse(data)); }
    close() {}
  }
  Socket.OPEN = 1;
  const c = vm.createContext({ console, URL, URLSearchParams, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0,
    clearInterval() {}, document, WebSocket: Socket, location: { protocol: 'http:', host: 'x.test', origin: 'http://x.test',
      pathname: '/arcade/', search: '' }, localStorage: { getItem: () => null, setItem() {} } });
  c.window = c;
  c.addEventListener = (type, fn) => (listeners[type] ??= []).push(fn);
  c.houseUnlockPointer = () => unlocks++;
  c.houseImmersion = { immersed: () => false, relock: () => relocks++ };
  const state = () => ({ supported: true, micSupported: true, micOpen: false, speaking: false, ptt: false, radio: false, hasTurn: false,
    remotePeers: [{ peerId: 'g1', mic: true, muted: false, volume: .5, speaking: false, radio: false }] });
  c.houseRtc = { configure: (config, hooks) => { rtcChange = hooks.onStateChange; }, syncPeers: () => rtcChange(state()), onPeerJoined: () => rtcChange(state()),
    setPushToTalk: on => ptt.push(on), toggleRadio: () => true, reset() {}, setPeerMuted() {}, setPeerVolume() {} };
  for (const f of ['net-protocol.js', 'net.js']) vm.runInContext(read(f), c, { filename: f });
  const panel = () => document.getElementById('mpPanel');
  const receive = msg => socket.onmessage({ data: JSON.stringify({ v: 1, ...msg }) });
  const goOnline = () => {
    byText(panel(), '创建联机房间').click();
    socket.onopen();
    receive({ type: 'room_created', peerId: 'h', roomId: 'aaaaaaaa', inviteCode: 'bbbbbbbb', allowedRooms: ['大厅', '影院'] });
    receive({ type: 'peer_joined', peer: { peerId: 'g1', name: '甲', role: 'guest', shirt: '#2f8fd8', allowedRooms: ['大厅', '影院'] } });
  };
  const key = (type, code, extra) => { const e = press(code, extra); (listeners[type] || []).forEach(fn => fn(e)); };
  return { c, document, panel, sent, ptt, receive, goOnline, key, unlocks: () => unlocks, relocks: () => relocks };
}

await test('offline: O toggles the panel, the two tabs switch, T explains itself', () => {
  const n = netWorld(), net = n.c.houseNet;
  assert.equal(n.panel().hidden, true);
  net.togglePanel();
  assert.equal(n.panel().hidden, false);
  assert.match(n.panel().textContent, /联机与好友未联机✕ \(O \/ Esc\)/);
  const panes = n.panel().all().filter(x => x.className === 'mp-pane');
  assert.deepEqual(panes.map(p => p.hidden), [false, true]);
  const inputs = () => n.panel().all().filter(x => x.tagName === 'INPUT');
  assert.deepEqual(inputs().slice(0, 2).map(i => i.type), ['text', 'color']);
  byText(n.panel(), '去朋友小屋做客').click();
  assert.deepEqual(panes.map(p => p.hidden), [true, false]);
  assert.ok(panes[1].contains(inputs().find(i => i.type === 'color')), 'nickname and colour follow the tab');
  assert.ok(byText(panes[1], '敲门进入'));
  assert.match(panes[0].textContent, /日记室 🔒 始终私密编程室 🔒 始终私密/);
  net.togglePanel();
  assert.equal(n.panel().hidden, true);
  assert.equal(n.relocks(), 1);
  net.quickChat();
  assert.equal(n.document.getElementById('quickChatBar'), null);
  assert.match(n.document.getElementById('mpToast').textContent, /联机后可按 Y 聊天/);
});

await test('online: dashboard with the docked voice deck; Esc closes and undocks', () => {
  const n = netWorld(), net = n.c.houseNet;
  net.togglePanel();
  byText(n.panel(), '邀请好友来做客')?.click();
  n.goOnline();
  const text = n.panel().textContent;
  for (const word of [/● 房主 · 2 人在线/, /复制邀请链接/, /🔓 锁门/, /离开房间/, /按住说话 \(T\)/, /空间语音 \(R\)/, /甲/]) assert.match(text, word);
  assert.ok(n.panel().find(x => x.className === 'mp-volume'));
  const chat = n.document.getElementById('mpChatBar');
  assert.ok(chat.classList.contains('mp-docked') && n.panel().contains(chat));
  n.receive({ type: 'knock_request', knockId: 'k1', name: '乙' });
  assert.match(n.panel().textContent, /🔔 乙 正在敲门开门拒绝/);
  assert.equal(net.mapFriends().length, 0, 'no avatars module, no positions');
  assert.equal(net.handleEscape(), true);
  assert.equal(n.panel().hidden, true);
  assert.equal(chat.parentNode, n.document.body);
  assert.ok(chat.find(x => x.className === 'mp-voice'), 'voice buttons back in the floating bar');
});

await test('Y opens quick chat, Enter sends and returns, Esc cancels; T is push-to-talk and P is not', () => {
  const n = netWorld(), net = n.c.houseNet;
  n.goOnline();
  net.quickChat();
  const bar = n.document.getElementById('quickChatBar'), input = bar.children[0];
  assert.equal(bar.hidden, false);
  assert.equal(input.placeholder, '说点什么… Enter 发送 · Esc 取消');
  assert.equal(n.document.activeElement, input);
  assert.equal(n.unlocks(), 1);
  input.value = '来看电影';
  input.dispatch('keydown', { code: 'Enter' });
  assert.deepEqual(n.sent.at(-1), { ...n.sent.at(-1), type: 'chat', text: '来看电影' });
  assert.equal(bar.hidden, true);
  assert.equal(n.relocks(), 1);
  net.quickChat();
  input.value = '算了';
  const count = n.sent.length;
  input.dispatch('keydown', { code: 'Escape' });
  assert.equal(n.sent.length, count);
  assert.equal(bar.hidden, true);
  assert.equal(n.relocks(), 2);
  n.key('keydown', 'KeyP');
  n.key('keydown', 'KeyY');
  assert.deepEqual(n.ptt, []);
  n.key('keydown', 'KeyT');
  n.key('keyup', 'KeyT');
  assert.deepEqual(n.ptt, [true, false]);
});

await test('walnut and brass, no blur filter, no innerHTML or eval', () => {
  for (const token of ['#2b1d17', '#241813', '#c9a24a', '#f6e9d2', '#b9a489', '#f3e3c3', '#33221a', '#e0634e', '#5fd39a',
    'rgba(201, 162, 74, .34)', '#quickChatBar']) assert.ok(CSS.includes(token), token);
  for (const source of [CSS, NET, HOME, IMMERSION, INDEX]) assert.doesNotMatch(source, /backdrop-filter:\s*blur|innerHTML|\beval\(/);
});

console.log(`map-online-ui: ${passed} passed`);
