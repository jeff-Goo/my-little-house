// Node only: what a live Mac + Windows evening turned up. A guest's films and live pictures reach the host, one
// picture at a time; dropped connections keep their place; leaving a game is asked first; X faces the cinema
// screen; the aim dot can be switched off; hands meet sleeves; Alt / Command lends the cursor.
// Run: node --test tools/win-mac-polish-test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import { createRelayServer } from '../server/relay.mjs';

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const wait = ms => new Promise(r => setTimeout(r, ms));
const near = (a, b, slack = 1e-6) => assert.ok(Math.abs(a - b) <= slack, `${a} is not ${b}`);
const between = (src, from, to) => {
  const a = src.indexOf(from), b = src.indexOf(to, a);
  assert.ok(a >= 0 && b > a, `slice ${from} … ${to}`);
  return src.slice(a, b);
};
const context = (extra = {}) => {
  const env = vm.createContext({ console, URL, ...extra });
  env.window = env;
  return env;
};

// ---------------------------------------------------------------- the relay, over real sockets
async function relayHouse(options) {
  const relay = createRelayServer({ port: 0, heartbeatMs: 0, joinTimeoutMs: 0, ...options });
  const { port } = await relay.start(), open = [];
  const client = async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`), log = [];
    ws.addEventListener('message', e => log.push(JSON.parse(String(e.data))));
    await new Promise((ok, no) => { ws.addEventListener('open', ok, { once: true }); ws.addEventListener('error', no, { once: true }); });
    open.push(ws);
    return {
      log,
      send: m => ws.send(JSON.stringify({ v: 1, ...m })),
      until: async (type, ok = () => true) => {
        for (let i = 0; i < 300; i++) {
          const at = log.findIndex(m => m.type === type && ok(m));
          if (at >= 0) return log.splice(at, 1)[0];
          await wait(10);
        }
        throw new Error('timed out: ' + type);
      },
      drop: () => ws.close(4000),            // anything but a normal close: a connection that was lost
    };
  };
  const host = await client();
  host.send({ type: 'create_room', name: '房主', shirt: '#e52521', allowedRooms: ['花园'] });
  const room = await host.until('room_created');
  const join = async name => {
    const guest = await client();
    guest.send({ type: 'knock', roomId: room.roomId, inviteCode: room.inviteCode, name, shirt: '#3b82f6' });
    host.send({ type: 'admit', knockId: (await host.until('knock_request')).knockId });
    return Object.assign(guest, { welcome: await guest.until('welcome') });
  };
  const comeBack = async (roomId, peerId, reconnectToken) => {
    const c = await client();
    c.send({ type: 'reconnect', roomId, peerId, reconnectToken });
    return c;
  };
  return { relay, client, host, room, join, comeBack, close: async () => { for (const ws of open) ws.close(); await relay.close(); } };
}
const STATE = { type: 'rtc_state', mic: false, speaking: false, sharing: true };
const LIVE = { type: 'cinema_state', mode: 'live', src: '', title: '电视', playing: true, pos: 0, rate: 1 };
const SITE = { type: 'cinema_state', mode: 'site', src: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', title: '片', playing: true, pos: 3, rate: 1 };
const at = (room, seq) => ({ type: 'presence', seq, room, x: 0, z: 2, yaw: 0, moving: false, seatId: null });

test('relay: a guest shows a live picture from inside the cinema, and the next one takes the screen over', async () => {
  const h = await relayHouse();
  try {
    const a = await h.join('甲');
    a.send(STATE);
    assert.equal((await h.host.until('peer_rtc_state')).sharing, false, 'not from the hall');
    a.send(LIVE);                                            // refused as well: the next state the host sees is a later one
    a.send(at('影院', 1));
    a.send(STATE);
    assert.equal((await h.host.until('peer_rtc_state')).sharing, true);
    a.send(LIVE);
    const first = (await h.host.until('cinema_sync')).cinema;
    assert.deepEqual([first.mode, first.controllerId, first.controllerName, first.revision], ['live', a.welcome.peerId, '甲', 1]);

    const b = await h.join('乙');
    b.send(at('影院', 1));
    b.send(SITE);                                            // talking over a live picture: refused
    b.send({ ...LIVE, title: '乙的电视' });
    const second = (await h.host.until('cinema_sync')).cinema;
    assert.deepEqual([second.mode, second.controllerId, second.revision], ['live', b.welcome.peerId, 2]);
    a.send({ ...LIVE, mode: 'none', playing: false });       // 甲 may not end 乙's picture
    a.send({ ...SITE, takeover: true });                     // but may open a film in its place
    const third = (await h.host.until('cinema_sync')).cinema;
    assert.deepEqual([third.mode, third.controllerId, third.revision], ['site', a.welcome.peerId, 3]);

    b.send(LIVE);
    await h.host.until('cinema_sync', m => m.cinema.revision === 4);
    b.send(at('大厅', 2));                                   // walking out ends one's own picture
    const gone = (await h.host.until('cinema_sync')).cinema;
    assert.deepEqual([gone.mode, gone.controllerId], ['none', '']);

    h.host.send({ type: 'cinema_control_policy', allowGuests: false });
    await a.until('cinema_control');
    a.send(LIVE);
    a.send(STATE);
    assert.equal((await h.host.until('peer_rtc_state')).sharing, false, 'no remote, no picture');
    assert.equal(h.host.log.some(m => m.type === 'cinema_sync'), false);
  } finally { await h.close(); }
});

// ---------------------------------------------------------------- cinema-sync.js on both sides
function side(role, id) {
  const sent = [], opened = [];
  const env = context({ TextEncoder, Date, scene: '影院', document: { getElementById: () => null, querySelector: () => null },
    houseCinema: { isSiteOnWall: () => opened.length > 0, openRemoteSite: src => { opened.push(src); return true; } },
    houseNet: { isHost: () => role === 'host', isGuest: () => role === 'guest', canControlCinema: () => true, selfId: () => id, hostPeerId: () => 'host-1',
      sendCinemaState: s => { sent.push(JSON.parse(JSON.stringify(s))); return true; } } });
  vm.runInContext(read('arcade/net-protocol.js'), env);
  vm.runInContext(read('arcade/cinema-sync.js'), env);
  const sync = env.houseCinemaSync;
  let revision = 0;
  const hear = (state, from, name = '小林') => sync.onSync({ ...state, controllerId: from, controllerName: name, revision: ++revision, serverTime: Date.now() }, { isHost: role === 'host' });
  return { sync, sent, opened, hear };
}

test('cinema sync: the first film of the evening may be a guest\'s, and the host\'s cinema opens it', () => {
  const guest = side('guest', 'guest-1'), host = side('host', 'host-1');
  guest.sync.broadcastSite(SITE.src, '片', { t: 3, paused: false, rate: 1 });
  assert.equal(guest.sent.length, 0, 'a page that opened by itself claims nothing');
  guest.sync.onLocalAction();
  guest.sync.broadcastSite(SITE.src, '片', { t: 3, paused: false, rate: 1 });
  assert.deepEqual([guest.sent[0].mode, guest.sent[0].src], ['site', SITE.src]);
  assert.equal(host.hear(guest.sent[0], 'guest-1'), true, 'the screen changed hands');
  assert.deepEqual(host.opened, [SITE.src]);
  assert.equal(host.hear(guest.sent[0], 'guest-1'), false, 'a heartbeat takes nothing');
  host.sync.tick();
  assert.equal(host.sent.length, 0, 'the host does not push anything back');
});

test('cinema sync: one live picture at a time, whoever pressed last, and a crossing message stops nobody', () => {
  const guest = side('guest', 'guest-1'), host = side('host', 'host-1');
  host.sync.broadcastLive('房主的电视');
  assert.equal(host.hear(LIVE, 'host-1'), false, 'our own echo');
  assert.equal(guest.hear(LIVE, 'host-1'), true);
  assert.equal(guest.sync.liveBy(), 'host-1');

  assert.equal(guest.sync.broadcastLive('朋友的电视'), true);
  assert.equal(guest.hear(LIVE, 'host-1'), false, 'sent before our claim reached the relay');
  assert.equal(guest.hear(LIVE, 'guest-1'), false);
  assert.equal(guest.sync.isLive(), false, 'nobody else\'s picture is on now');
  assert.equal(host.hear(LIVE, 'guest-1'), true, 'the host gives way');
  assert.deepEqual([host.sync.liveBy(), host.sync.isHostLive()], ['guest-1', false]);
  host.sync.broadcastLiveStop();
  assert.equal(host.sent.filter(s => s.mode === 'none').length, 0, 'giving way is not announced as the end of the show');
  guest.sync.broadcastLiveStop();
  assert.equal(guest.sent.at(-1).mode, 'none');
});

test('rtc: a guest may stream only while net.js says so', () => {
  const sent = [], track = { kind: 'video', contentHint: '', stop() {}, addEventListener() {} };
  const env = context({ TextEncoder, setTimeout, clearTimeout, setInterval: () => 1, clearInterval() {},
    RTCPeerConnection: class { addTrack(t) { return { track: t }; } removeTrack() {} close() {} } });
  vm.runInContext(read('arcade/net-protocol.js'), env);
  vm.runInContext(read('arcade/rtc.js'), env);
  let allowed = false;
  env.houseRtc.configure(null, { peerId: 'guest-1', hostPeerId: 'host-1', role: 'guest', send: m => { sent.push(m); }, canShare: () => allowed });
  env.houseRtc.onPeerJoined('host-1');
  const stream = { getVideoTracks: () => [track], getTracks: () => [track] };
  assert.equal(env.houseRtc.startExternalStream(stream, 'tv'), false);
  assert.equal(env.houseRtc.shareStats(), null);
  allowed = true;
  assert.equal(env.houseRtc.startExternalStream(stream, 'tv'), true);
  assert.equal(sent.at(-1).sharing, true);
  assert.equal(env.houseRtc.shareStats().viewers, 1);
  env.houseRtc.stopScreenShare();
  assert.equal(sent.at(-1).sharing, false);
});

test('net.js: no host-only gate is left on the way of a guest\'s picture, and the panel says what is live', () => {
  const net = read('arcade/net.js');
  for (const name of ['startTvShare', 'startFilmShare', 'toggleShare']) {
    const body = net.slice(net.indexOf(`async function ${name}`), net.indexOf('await', net.indexOf(`async function ${name}`)));
    assert.match(body, /canStreamCinema\(\)/, name);
    assert.doesNotMatch(body, /!isHost\(\)/, name);
  }
  assert.match(net, /📡 正在推送 \$\{s\.height\}p · \$\{Math\.round\(s\.fps\)\}fps/);
  assert.match(net, /正在接收来自 \$\{name\} 的画面/);
});

// ---------------------------------------------------------------- five minutes to come back
test('reconnect: a dropped guest keeps name, rooms and seat, and does not knock again', async () => {
  const h = await relayHouse({ reconnectGraceMs: 2000 });
  try {
    const a = await h.join('甲'), { peerId, reconnectToken, allowedRooms } = a.welcome;
    assert.match(reconnectToken, /^[a-f\d]{48}$/);
    assert.equal(h.host.log.some(m => JSON.stringify(m).includes(reconnectToken)), false, 'nobody else learns the token');
    a.send({ type: 'claim_seat', seatId: 'seat-3' });
    await h.host.until('seat_update', m => m.seats['seat-3'] === peerId);
    a.drop();
    assert.equal((await h.host.until('peer_disconnected')).peerId, peerId);
    assert.equal((await h.host.until('peer_left')).offline, true);
    h.host.send({ type: 'claim_seat', seatId: 'seat-3' });
    assert.equal((await h.host.until('seat_denied')).ownerPeerId, peerId, 'the seat is kept');

    const thief = await h.comeBack(h.room.roomId, peerId, 'ab'.repeat(24));
    await thief.until('reconnect_failed');
    const back = await h.comeBack(h.room.roomId, peerId, reconnectToken), welcome = await back.until('welcome');
    assert.deepEqual([welcome.peerId, welcome.resumed, welcome.allowedRooms, welcome.seats['seat-3']], [peerId, true, allowedRooms, peerId]);
    const joined = await h.host.until('peer_joined', m => m.resumed);
    assert.deepEqual([joined.peer.name, joined.allowedRooms], ['甲', allowedRooms]);
    assert.equal(h.host.log.some(m => m.type === 'knock_request'), false);
    back.send({ type: 'chat', text: '我回来了' });
    assert.equal((await h.host.until('chat')).peerId, peerId);
  } finally { await h.close(); }
});

test('reconnect: the room outlives its host\'s connection, and the host comes back as the host', async () => {
  const h = await relayHouse({ reconnectGraceMs: 2000 });
  try {
    const a = await h.join('甲');
    h.host.drop();
    assert.equal((await a.until('host_offline')).peerId, h.room.peerId);
    assert.equal(h.relay.stats().rooms, 1);
    const late = await h.client();                           // someone knocks while the host is away
    late.send({ type: 'knock', roomId: h.room.roomId, inviteCode: h.room.inviteCode, name: '乙', shirt: '#3b82f6' });
    await late.until('knocking');
    const back = await h.comeBack(h.room.roomId, h.room.peerId, h.room.reconnectToken), again = await back.until('room_created');
    assert.deepEqual([again.resumed, again.inviteCode, again.allowedRooms], [true, h.room.inviteCode, h.room.allowedRooms]);
    assert.deepEqual(again.peers.map(p => p.name), ['甲']);
    assert.equal((await a.until('host_reconnected')).peer.role, 'host');
    back.send({ type: 'admit', knockId: (await back.until('knock_request')).knockId });
    assert.equal((await late.until('welcome')).hostName, '房主', 'full host rights');
  } finally { await h.close(); }
});

test('reconnect: the grace period ends, and an explicit leave has none', async () => {
  const short = await relayHouse({ reconnectGraceMs: 120 });
  try {
    const a = await short.join('甲'), b = await short.join('乙');
    b.drop();
    await a.until('peer_left', m => m.offline);
    await a.until('peer_left', m => !m.offline);
    short.host.drop();
    await a.until('host_offline');
    await a.until('room_closed');
    assert.equal(short.relay.stats().rooms, 0);
    const tooLate = await short.comeBack(short.room.roomId, short.room.peerId, short.room.reconnectToken);
    await tooLate.until('reconnect_failed');
  } finally { await short.close(); }

  const long = await relayHouse();                           // the real five minutes
  try {
    const a = await long.join('甲'), b = await long.join('乙');
    b.send({ type: 'leave' });
    assert.equal((await a.until('peer_left')).offline, undefined);
    assert.equal(a.log.some(m => m.type === 'peer_disconnected'), false);
    long.host.send({ type: 'leave' });
    await a.until('room_closed');
    assert.equal(long.relay.stats().rooms, 0);
  } finally { await long.close(); }
});

// ---------------------------------------------------------------- leaving a game
function gameHouse({ dialog = true } = {}) {
  const listeners = {}, nodes = {}, told = [], timers = [];
  const node = id => (nodes[id] = { id, hidden: true, parentNode: null, on: {}, focus() {}, addEventListener(t, f) { this.on[t] = f; }, appendChild(c) { c.parentNode = this; } });
  if (dialog) for (const id of ['exitConfirm', 'exitResume', 'exitLeave']) node(id);
  const env = context({ document: { body: node('body'), getElementById: id => nodes[id] || null }, focus() {}, told,
    addEventListener: (type, fn, capture) => { if (capture) listeners[type] = fn; }, setTimeout: fn => timers.push(fn), player: node('player') });
  vm.runInContext(`var playing = true, playingId = 'fire-ice', closed = 0, resumed = 0;
    var frameEl = { contentWindow: { focus() { resumed++; } } }, toGame = m => told.push(m), gamePointer = () => {};
    function close() { exitGuard.dismiss(); exitSure = false; playing = false; closed++; }
    ${between(read('arcade/room.js'), 'const exitGuard = (() => {', '// 团子接星星 lives in')}`, env);
  const key = (code, repeat = false) => {
    const e = { code, repeat, prevented: false, stopped: false, preventDefault() { this.prevented = true; }, stopImmediatePropagation() { this.stopped = true; } };
    listeners.keydown(e);
    return e;
  };
  return { env, key, nodes, told, timers };
}

test('leaving a game: Esc asks, Esc again plays on, Enter leaves; the house itself never asks', () => {
  const h = gameHouse(), box = h.nodes.exitConfirm;
  assert.equal(h.key('KeyW').stopped, false, 'silent until asked');
  h.env.closeGame();
  assert.deepEqual([box.hidden, box.parentNode.id, h.env.closed], [false, 'player', 0]);
  assert.equal(h.key('KeyW').stopped, true);
  h.key('Escape', true);
  assert.equal(box.hidden, false, 'the held Esc that asked is not an answer');
  assert.equal(h.key('Escape').prevented, true);
  assert.deepEqual([box.hidden, h.env.playing, h.env.resumed], [true, true, 1]);

  h.env.closeGame();
  h.key('Enter');
  assert.equal(h.told.at(-1).type, 'exit_ok', 'the game may say goodbye first');
  h.env.closeGame();                                         // its answer: the `exit` message
  assert.deepEqual([h.env.closed, h.env.playing, box.hidden], [1, false, true]);
  h.timers.forEach(fn => fn());
  assert.equal(h.env.closed, 1, 'closed once');

  const old = gameHouse();                                   // a cabinet that knows nothing of exit_ok
  old.env.closeGame();
  old.nodes.exitLeave.on.click();
  old.timers.forEach(fn => fn());
  assert.equal(old.env.closed, 1);

  const forced = gameHouse();
  forced.env.closeGame({ force: true });
  assert.deepEqual([forced.env.closed, forced.nodes.exitConfirm.hidden], [1, true]);
  const bare = gameHouse({ dialog: false });
  bare.env.closeGame();
  assert.equal(bare.env.closed, 1, 'never stuck in a game');
});

test('leaving a game: the dialog\'s words, and the town games wait for the answer before closing down', () => {
  const html = read('arcade/index.html');
  for (const text of ['正在游戏中，确定退出吗？', '继续游戏 (Esc)', '确认退出 (Enter)']) assert.ok(html.includes(text), text);
  for (const game of ['liars-tavern', 'splash-dash', 'fire-ice', 'sunset-circuit', 'starlight-arena']) {
    const src = read(`arcade/games/${game}/main.js`);
    assert.match(src, /'exit_ok'\) \{ sure = true; (?:leave|exit)\(\);/, game);
    assert.match(src, /if \(!sure\)/, game);
  }
});

// ---------------------------------------------------------------- X in the cinema
function cinemaHouse(kid) {
  const env = context({ scene: '影院', kid, performance: { now: () => 0 } });
  vm.runInContext(read('arcade/camera-rig.js'), env);
  vm.runInContext(read('arcade/cinema.js'), env);
  return { env, rig: vm.runInContext('cameraRig', env), cinema: env.houseCinema };
}
const project = (m, x, y, z) => {
  const w = m[3] * x + m[7] * y + m[11] * z + m[15];
  return [(m[0] * x + m[4] * y + m[8] * z + m[12]) / w, (m[1] * x + m[5] * y + m[9] * z + m[13]) / w];
};

test('X in the cinema: level, and straight at the middle of the screen from anywhere on the floor', () => {
  for (const [x, z] of [[0, 2], [3, 1], [-5.5, -2], [4, 4.6]]) {
    const kid = { x, z, face: 1, posture: 2, seated: null }, { rig, cinema } = cinemaHouse(kid);
    rig.setPitch(0.6);
    rig.setYaw(2);
    assert.equal(cinema.faceScreen(), true);
    assert.deepEqual([rig.pitch, kid.posture], [0, 0]);
    const first = rig.frame({ firstPerson: true, x, z, face: kid.face, aspect: 1.6 });
    project(first.viewProj, 0, rig.EYE, -4.936).forEach(v => near(v, 0, 1e-4));
    const { forward } = rig.moveBasis(rig.yaw);              // third person looks the same way
    near(forward.x, Math.sin(kid.face)); near(forward.z, Math.cos(kid.face));
  }
});

test('X in a cinema seat: the seat\'s own framing, centred again; elsewhere X stays the crawl', () => {
  const kid = { x: -3.6, z: 1.5, face: 0.4, seated: { id: 'seat-2' } }, { env, rig, cinema } = cinemaHouse(kid);
  rig.setPitch(-0.5);
  assert.equal(cinema.faceScreen(), true);
  const seat = cinema.seatView(1.6, 100);
  const cam = rig.frame({ firstPerson: true, x: seat.x, z: seat.z, face: kid.face + seat.turn, aspect: 1.6, eyeY: seat.eyeY, tanHalf: seat.tanHalf });
  project(cam.viewProj, 0, 2.67, -4.936).forEach(v => near(v, 0, 1e-4));
  env.scene = '大厅';
  assert.equal(cinema.faceScreen(), false);
  assert.match(read('arcade/room.js'), /e\.code === 'KeyX' && scene === '影院'[^\n]*faceScreen\?\.\(\)\) return;[\s\S]{0,120}togglePosture/);
});

// ---------------------------------------------------------------- the aim dot
test('centre dot: on by default, remembered, and hidden even in mouse-look when off', () => {
  const stored = new Map();
  const load = () => {
    const dot = { hidden: true, classList: { add() {}, remove() {}, toggle() {} } };
    const env = context({ dot, performance: { now: () => 0 }, document: { body: { classList: { toggle() {} } } },
      localStorage: { getItem: k => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, v) } });
    vm.runInContext(`var locked = false, mode = '', lastMove = 0;
      ${between(read('arcade/home.js'), "const DOT_KEY='house-center-dot'", '// Only what really needs the cursor')}`, env);
    env.locked = true;
    env.show();
    return { env, dot };
  };
  const first = load();
  assert.deepEqual([first.env.houseCenterDot.isOn(), first.dot.hidden, stored.size], [true, false, 0]);
  first.env.houseCenterDot.set(false);
  assert.deepEqual([first.dot.hidden, stored.get('house-center-dot')], [true, '0']);
  const second = load();
  assert.deepEqual([second.env.houseCenterDot.isOn(), second.dot.hidden], [false, true]);
  second.env.houseCenterDot.set(true);
  assert.deepEqual([second.dot.hidden, stored.get('house-center-dot')], [false, '1']);
  assert.match(read('arcade/immersion.js'), /中心绿点：\$\{m\.dot \? '开' : '关'\}/);
});

// ---------------------------------------------------------------- hands and sleeves
const GEOMETRY = { CUBE: 'cube', chain: (...m) => m.flat(), translate: (x, y, z) => [{ t: [x, y, z] }], rotX: a => [{ rx: a }], rotY: a => [{ ry: a }],
  scale: (x, y, z) => [{ s: [x, y, z] }], rgb: c => c };
// On one joint a limb is cloth, then its hand or shoe: the cloth's lower end and the other's top, down the limb.
function checkLimbs(draws, cloth, end, count) {
  const span = d => { const y = d.model.filter(m => m.t).at(-1).t[1], h = d.model.at(-1).s[1]; return [y - h / 2, y + h / 2]; };
  let found = 0;
  draws.forEach((d, i) => {
    if (d.color !== end || d.model.at(-1).s[1] !== 0.16) return;
    const sleeve = draws[i - 1];
    assert.equal(sleeve.color, cloth);
    const [bottom] = span(sleeve), [, top] = span(d);
    assert.ok(bottom >= top - 1e-9, `overlap: ${bottom} < ${top}`);
    near(bottom, top, 0.011);                                // and no visible gap either
    found++;
  });
  assert.equal(found, count);
}

test('hands and shoes meet the cloth without overlapping: friends, idle to boombox', () => {
  const draws = [], env = context({ ...GEOMETRY, draw: (_m, model, color) => draws.push({ model, color }) });
  vm.runInContext(read('arcade/net-protocol.js'), env);
  vm.runInContext(read('arcade/avatars.js'), env);
  for (const pose of [{}, { moving: true }, { y: 1 }, { boombox: true }]) {
    env.houseAvatars.clear();
    env.houseAvatars.upsertPeer({ peerId: 'p', shirt: '#e52521', room: '大厅', x: 0, z: 0, ...pose });
    draws.length = 0;
    env.houseAvatars.draw(0.1, '大厅');
    checkLimbs(draws, '#e52521', '#ffc796', 2);
    checkLimbs(draws, '#2447c9', '#6b3a12', 2);
  }
});

test('hands and shoes meet the cloth without overlapping: the shared rig, crouching, crawling, punching, waving about', () => {
  const room = read('arcade/room.js'), draws = [];
  const env = context({ ...GEOMETRY, draw: (_m, model, color) => draws.push({ model, color }) });
  vm.runInContext(`var PUNCH_S = 0.36, silhouetteColor = null;
    ${between(room, 'const blendWeights =', 'function eyeDrop()')}
    ${between(room, 'function punchReach(left)', '// C, X, F and locked clicks')}
    ${between(room, 'function drawKidSuit(', 'function drawKid(only)')}`, env);
  for (const pose of [{ blend: 1 }, { blend: 2 }, { blend: 0, punch: 0.2 }, { blend: 1, moving: true, walk: 1 }, { blend: 0.5, air: true }]) {
    draws.length = 0;
    env.drawKidRig({ x: 0, y: 0, z: 0, face: 0, shirt: '#e52521', walk: 0, punch: 0, ...pose });
    checkLimbs(draws, '#e52521', '#ffc796', 2);
    checkLimbs(draws, '#2447c9', '#6b3a12', 2);
  }
  assert.equal(room.match(/cloth = len - 0\.08/g).length, 1, 'the player\'s own standing pose too');
});

// ---------------------------------------------------------------- holding Alt / Command
function lookHouse() {
  const listeners = {};
  let locked = false, blocked = false;
  const env = context({ performance: { now: () => 0 }, menuOpen: false, playing: false, scene: '大厅', cleared: 0,
    switching: false, shown: -1, desk: { open: false },
    document: { body: null, activeElement: null, getElementById: () => null },
    addEventListener: (type, fn) => (listeners[type] ||= []).push(fn),
    houseLook: { locked: () => locked, blocked: () => blocked, surface: () => blocked, lockable: () => true, native: () => true,
      lock: () => { if (blocked || env.houseImmersion.holding) return false; locked = true; return true; }, unlock: () => { locked = false; } } });
  env.clearKeys = () => { env.cleared++; };
  vm.runInContext(read('arcade/immersion.js'), env);
  env.houseImmersion.enter();
  const fire = (type, code) => {
    const e = { code, target: null, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopImmediatePropagation() {} };
    for (const fn of listeners[type] || []) fn(e);
    return e;
  };
  return { env, down: c => fire('keydown', c), up: c => fire('keyup', c), blur: () => fire('blur'),
    locked: () => locked, block: on => { blocked = on; }, immersion: env.houseImmersion };
}

test('hold Alt or Command: the cursor is free while the key is down, and mouse-look is back when it is not', () => {
  for (const code of ['AltLeft', 'AltRight', 'MetaLeft', 'MetaRight']) {
    const h = lookHouse();
    assert.equal(h.locked(), true);
    assert.equal(h.down(code).defaultPrevented, true, 'a browser must not jump to its menu');
    assert.deepEqual([h.locked(), h.immersion.holding, h.immersion.hubOpen], [false, true, false]);
    h.down(code);                                            // key repeat
    h.immersion.tick();
    assert.equal(h.locked(), false, 'nothing takes the mouse back meanwhile');
    h.up(code);
    assert.deepEqual([h.locked(), h.immersion.holding], [true, false], code);
  }
});

test('hold: shortcuts, dialogs and a lost window do not bring the lock back by surprise', () => {
  const chord = lookHouse();
  chord.down('MetaLeft'); chord.down('KeyC'); chord.up('MetaLeft');
  assert.equal(chord.locked(), false, '⌘C');
  assert.equal(chord.env.cleared > 0, true, 'nobody keeps walking on a key whose release macOS swallowed');
  const menu = lookHouse();
  menu.immersion.holdDown('MetaLeft'); menu.immersion.holdChord(); menu.immersion.holdUp('MetaLeft');
  assert.equal(menu.locked(), false, 'a shortcut only the desktop app saw');
  const walk = lookHouse();
  walk.down('AltLeft'); walk.down('KeyW'); walk.up('AltLeft');
  assert.equal(walk.locked(), true, 'walking on while pointing is no shortcut');
  const tab = lookHouse();
  tab.down('AltLeft'); tab.down('Tab'); tab.up('AltLeft');
  assert.equal(tab.locked(), false, 'Alt+Tab');

  const dialog = lookHouse();
  dialog.down('AltLeft'); dialog.block(true); dialog.up('AltLeft');
  assert.equal(dialog.locked(), false, 'something opened that needs the cursor');
  const away = lookHouse();
  away.down('MetaLeft'); away.blur();
  assert.equal(away.immersion.holding, false, 'never stuck after ⌘Tab');
  away.up('MetaLeft');
  assert.equal(away.locked(), false);
  const free = lookHouse();
  free.env.houseLook.unlock();
  free.down('AltLeft'); free.up('AltLeft');
  assert.equal(free.locked(), false, 'only ever gives back what it took');
});

test('desktop shells: Alt never opens the Windows menu, the Mac reports holds and shortcuts, quads keep one pace', () => {
  const win = read('desktop/win/src/dcomp_shell.cpp'), mac = read('desktop/mac/HouseDesktop.swift');
  assert.match(win, /case WM_SYSKEYUP:\s+if \(wp == VK_MENU\) return 0;/);
  assert.match(win, /case WM_SYSKEYDOWN:\s+if \(wp == VK_MENU\) return 0;/);
  assert.match(win, /pending\.front\(\)\.arrived <= refreshed/);
  assert.doesNotMatch(win, /pending\.reset\(\)/);
  assert.match(mac, /matching: \[\.flagsChanged, \.keyDown\]/);
  assert.match(mac, /houseImmersion\?\.holdChord/);
});
