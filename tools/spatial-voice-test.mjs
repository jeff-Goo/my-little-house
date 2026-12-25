// Node only: jump sync, seeing friends through open doors, spatial voice and the walkie-talkie.
// Real protocol, relay, avatars, house visibility, rtc, spatial-voice and immersion code on
// small fakes of the DOM, WebGL, WebRTC and Web Audio.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRelayServer } from '../server/relay.mjs';

const file = p => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const PROTOCOL = file('arcade/net-protocol.js'), AVATARS = file('arcade/avatars.js'), HOUSE = file('arcade/house.js');
const RTC = file('arcade/rtc.js'), VOICE = file('arcade/spatial-voice.js'), IMMERSION = file('arcade/immersion.js');
const NET = file('arcade/net.js'), INDEX = file('arcade/index.html');
let passed = 0;
const test = async (name, fn) => { await fn(); passed++; console.log('  ✓ ' + name); };
const near = (a, b, slack = 1e-6) => assert.ok(Math.abs(a - b) <= slack, `${a} ≈ ${b}`);
const plain = v => JSON.parse(JSON.stringify(v));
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

// ---------------------------------------------------------------- protocol
const protocol = (() => { const env = context(); vm.runInContext(PROTOCOL, env); return env.houseNetProtocol; })();
const check = m => protocol.validateClientMessage({ v: 1, ...m });
const PRESENCE = { type: 'presence', seq: 1, room: '大厅', x: 1, z: 2, yaw: 0, moving: false, seatId: null };

await test('protocol: presence.y is optional, clamped to 0..8 and must be a finite number', () => {
  assert.equal(check(PRESENCE).msg.y, 0);
  assert.equal(check({ ...PRESENCE, y: 1.25 }).msg.y, 1.25);
  assert.equal(check({ ...PRESENCE, y: -3 }).msg.y, 0);
  assert.equal(check({ ...PRESENCE, y: 99 }).msg.y, 8);
  for (const y of [NaN, Infinity, '1', null, {}]) assert.equal(check({ ...PRESENCE, y }).ok, false, String(y));
});

await test('protocol: rtc_state.radio is optional and boolean', () => {
  const state = { type: 'rtc_state', mic: true, speaking: false, sharing: false };
  assert.equal(check(state).msg.radio, false);
  assert.equal(check({ ...state, radio: true }).msg.radio, true);
  for (const radio of [1, 'yes', null]) assert.equal(check({ ...state, radio }).ok, false, String(radio));
});

// ---------------------------------------------------------------- relay
function client(port) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`), queue = [], waiting = [];
  ws.addEventListener('message', ev => {
    const msg = JSON.parse(String(ev.data)), i = waiting.findIndex(w => w.type === msg.type);
    if (i >= 0) waiting.splice(i, 1)[0].done(msg); else queue.push(msg);
  });
  return new Promise((resolve, reject) => {
    ws.addEventListener('error', reject, { once: true });
    ws.addEventListener('open', () => resolve({
      send: m => ws.send(JSON.stringify({ v: 1, ...m })),
      next(type) {
        const i = queue.findIndex(m => m.type === type);
        if (i >= 0) return Promise.resolve(queue.splice(i, 1)[0]);
        return new Promise((done, fail) => {
          const timer = setTimeout(() => fail(new Error('timed out: ' + type)), 3000);
          waiting.push({ type, done: m => { clearTimeout(timer); done(m); } });
        });
      },
      close: () => ws.close(),
    }), { once: true });
  });
}

await test('relay: y and radio round-trip; a private room hides height, room and position', async () => {
  const relay = createRelayServer({ port: 0, heartbeatMs: 0, joinTimeoutMs: 0 });
  const { port } = await relay.start();
  const open = [];
  const join = async (host, created, name) => {
    const guest = await client(port);
    open.push(guest);
    guest.send({ type: 'knock', roomId: created.roomId, inviteCode: created.inviteCode, name, shirt: '#3b82f6' });
    const request = await host.next('knock_request');
    host.send({ type: 'admit', knockId: request.knockId });
    return { guest, welcome: await guest.next('welcome') };
  };
  try {
    const host = await client(port);
    open.push(host);
    host.send({ type: 'create_room', name: '房主', shirt: '#e52521', allowedRooms: [] });
    const created = await host.next('room_created');
    const { guest } = await join(host, created, '甲');

    host.send({ ...PRESENCE, y: 1.5 });
    assert.equal((await guest.next('peer_presence')).y, 1.5);
    host.send({ type: 'rtc_state', mic: true, speaking: true, sharing: false, radio: true });
    assert.equal((await guest.next('peer_rtc_state')).radio, true);
    const late = await join(host, created, '乙');
    const seen = late.welcome.peers.find(p => p.role === 'host');
    assert.equal(seen.radio, true);
    assert.equal(seen.y, 1.5);

    for (const [seq, room] of [[2, '日记室'], [3, '编程室'], [4, '花园']]) {
      host.send({ ...PRESENCE, seq, room, x: 5, z: -4, y: 2 });
      const hidden = await guest.next('peer_presence');
      assert.deepEqual([hidden.room, hidden.x, hidden.z, hidden.y], ['', 0, 0, 0], room);
    }
    const third = await join(host, created, '丙');
    const redacted = third.welcome.peers.find(p => p.role === 'host');
    assert.deepEqual([redacted.room, redacted.x, redacted.z, redacted.y], ['', 0, 0, 0]);
  } finally {
    for (const c of open) c.close();
    await relay.close();
  }
});

// ---------------------------------------------------------------- which rooms show
function houseRooms() {
  const env = context({ WALL: 9, Y2: 5.4, scene: '大厅', firstPerson: false, kid: { x: 0, z: 0, level: 0 },
    clamp: (v, a, b) => Math.max(a, Math.min(b, v)), inRoom: () => false });
  vm.runInContext(`var hall={name:'大厅',x:0,z:0};
    ${between(HOUSE, 'const wings = [', 'const levels =')}
    var wingY=r=>r&&r.y||0, wingLevel=r=>wingY(r)>0?1:0;
    var kidLevel=a=>a===hall?0:wingLevel(a), canEnter=()=>true;
    var currentArea=()=>scene===hall.name?hall:wings.find(r=>r.name===scene);
    ${between(HOUSE, 'const areaIds =', '// The wings drawHouse() would draw now')}
    ${between(HOUSE, '// A room\'s place in the world', '// Cut-away and spring arm')}
    var wing=name=>wings.find(r=>r.name===name);`, env);
  return env;
}

await test('house: only an open door connects rooms', () => {
  const h = houseRooms();
  const visible = () => plain(h.visibleRooms());
  assert.deepEqual(visible(), ['大厅']);
  h.wing('游戏室').angle = Math.PI / 2;
  h.kid.x = -15; h.kid.z = -3.5;
  assert.deepEqual(visible(), ['大厅', '游戏室']);
  near(h.doorOpenFactor('游戏室'), 1);
  near(h.doorOpenFactor('照片厅'), 0);
  assert.equal(h.doorOpenFactor('大厅'), 1);
  assert.equal(h.doorOpenFactor('不存在'), 0);
  h.scene = '游戏室';
  assert.deepEqual(visible(), ['游戏室', '大厅']);
  h.wing('游戏室').angle = 0;
  assert.deepEqual(visible(), ['游戏室'], 'a shut door hides the hall too');
  assert.equal(plain(h.roomOrigin('游戏室')).x, -27);
  assert.equal(h.roomOrigin('不存在'), null);
  h.inRoom = () => true;
  assert.deepEqual(visible(), ['照片厅']);
});

// ---------------------------------------------------------------- avatars
function avatarHouse({ visible = ['大厅'], rig = false } = {}) {
  const draws = [], blends = [], rigs = [], tags = [];
  const node = () => {
    const el = { className: '', textContent: '', hidden: false, style: {}, children: [], classList: { contains: () => false, toggle: () => {} },
      append(...c) { this.children.push(...c); }, appendChild(c) { this.children.push(c); tags.push(c); }, remove() {} };
    return el;
  };
  const overlay = node();
  const origins = { 大厅: { x: 0, y: 0, z: 0 }, 游戏室: { x: -27, y: 0, z: -3.5 }, 影院: { x: -22, y: 0, z: 9 },
    照片厅: { x: 1, y: 0, z: 9 }, 日记室: { x: 27, y: 5.4, z: -21 } };
  const env = context({
    CUBE: 'cube', draw: (m, model, color) => draws.push({ model, color }), chain: (...m) => m.flat(),
    translate: (x, y, z) => [{ t: [x, y, z] }], rotY: a => [{ ry: a }], rotX: a => [{ rx: a }], scale: (x, y, z) => [{ s: [x, y, z] }],
    rgb: c => c,
    gl: { BLEND: 1, DST_COLOR: 2, ZERO: 0, ONE: 1, enable: () => blends.push('on'), disable: () => blends.push('off'),
      depthMask: () => {}, blendFuncSeparate: () => {}, blendFunc: () => {} },
    document: { body: overlay, getElementById: id => id === 'mpOverlay' ? overlay : null, createElement: node },
    houseWings: { visibleRooms: () => visible, roomOrigin: n => origins[n] || null },
  });
  if (rig) env.drawKidRig = o => rigs.push(o);
  vm.runInContext(PROTOCOL, env);
  vm.runInContext(AVATARS, env);
  const api = env.houseAvatars;
  const add = (peerId, room, extra = {}) => api.upsertPeer({ peerId, name: peerId, room, x: 1, z: 2, yaw: 0, moving: false, ...extra });
  // The torso is one box per peer in the standard draw path.
  const torsos = shirt => draws.filter(d => d.color === shirt && d.model.some(m => m.s?.[0] === 0.58))
    .map(d => d.model[0].t);
  const vp = new Float32Array(16);
  vp[0] = vp[5] = 0.01; vp[15] = 1;
  const names = (room = '大厅', sub = -1) => {
    api.syncOverlay(vp, 1000, 1000, room, sub);
    return overlay.children.filter(box => !box.hidden).map(box => ({ text: box.children[2].textContent, style: box.style.transform }));
  };
  return { env, api, add, draws, blends, rigs, torsos, names, origins };
}

await test('avatars: a jumping friend rises, tucks, casts a shadow and takes the nameplate along', () => {
  const h = avatarHouse();
  h.add('a', '大厅', { shirt: '#112233' });
  h.api.draw(0.016, '大厅');
  near(h.torsos('#112233')[0][1], 0);
  const standing = Number(/translate\([^,]+, ([\d.]+)px/.exec(h.names()[0].style)[1]);
  assert.equal(h.blends.length, 0);
  h.draws.length = 0;
  h.add('b', '大厅', { shirt: '#445566', y: 1.2 });
  h.api.draw(0.016, '大厅');
  near(h.torsos('#445566')[0][1], 1.2);
  assert.ok(h.draws.some(d => d.model.some(m => m.rx === -1.1)), 'arms up');
  assert.ok(h.draws.some(d => d.model.some(m => m.rx === -0.5)), 'legs tucked');
  assert.deepEqual(h.blends, ['on', 'off'], 'one shadow, state restored');
  const shadow = h.draws.find(d => Array.isArray(d.color));
  near(shadow.model[0].t[1], 0.012);
  const jumper = h.names().find(n => n.text.includes('b'));
  near(standing - Number(/translate\([^,]+, ([\d.]+)px/.exec(jumper.style)[1]), 1.2 * 0.01 / 2 * 1000, 0.2);
});

await test('avatars: y is interpolated, crouch and punch reach the shared rig while airborne', async () => {
  const h = avatarHouse({ rig: true });
  h.add('a', '大厅');
  h.api.applyPresence({ peerId: 'a', room: '大厅', x: 1, z: 2, yaw: 0, y: 1, ps: 1, pn: 1 });
  const early = h.api.voicePose('a').y;
  assert.ok(early < 0.5, 'not snapped');
  await new Promise(r => setTimeout(r, 90));
  near(h.api.voicePose('a').y, 1);
  h.api.draw(0.05, '大厅');
  const rig = h.rigs.at(-1);
  assert.ok(rig.air && rig.blend > 0 && rig.punch > 0);
  near(rig.y, 1);
  h.api.applyPresence({ peerId: 'a', room: '影院', x: 0, z: 0, yaw: 0, y: 0 });
  near(h.api.voicePose('a').y, 0);
});

await test('avatars: open wings show, shut ones do not, albums stay apart, the diary never shows', () => {
  const visible = ['大厅', '游戏室', '照片厅', '日记室'];
  const h = avatarHouse({ visible });
  const shirts = { hall: '#000001', games: '#000002', cinema: '#000003', corridor: '#000004', album: '#000005', diary: '#000006' };
  h.add('hall', '大厅', { shirt: shirts.hall });
  h.add('games', '游戏室', { shirt: shirts.games });
  h.add('cinema', '影院', { shirt: shirts.cinema });
  h.add('corridor', '照片厅', { shirt: shirts.corridor, sub: -1 });
  h.add('album', '照片厅', { shirt: shirts.album, sub: 2 });
  h.add('diary', '日记室', { shirt: shirts.diary });
  h.api.draw(0.016, '大厅');
  const drawn = () => Object.keys(shirts).filter(k => h.torsos(shirts[k]).length);
  assert.deepEqual(drawn(), ['hall', 'games', 'corridor']);
  assert.deepEqual(plain(h.torsos(shirts.games)[0]), [-26, 0, -1.5], 'moved into the games room');
  assert.deepEqual(h.names().map(n => n.text).sort(), ['corridor', 'games', 'hall']);
  h.draws.length = 0;
  h.api.draw(0.016, '照片厅', 2);
  assert.deepEqual(drawn(), ['album']);
  h.draws.length = 0;
  h.api.draw(0.016, '日记室');
  assert.ok(drawn().includes('diary'), 'someone who is in the room sees who else is');
});

await test('avatars: seen from a wing, the hall is moved by the difference of the origins', () => {
  const h = avatarHouse({ visible: ['游戏室', '大厅'] });
  h.add('a', '大厅', { shirt: '#0000aa', radio: true });
  h.api.draw(0.016, '游戏室');
  assert.deepEqual(plain(h.torsos('#0000aa')[0]), [28, 0, 5.5]);
  assert.equal(h.names('游戏室')[0].text, 'a 📻');
});

// ---------------------------------------------------------------- Web Audio fakes
function fakeAudio({ fail = false, state = 'running' } = {}) {
  const made = [];
  const param = (value = 0) => ({ value, targets: [], setTargetAtTime(v) { this.targets.push(v); this.value = v; },
    setValueAtTime(v) { this.value = v; }, linearRampToValueAtTime() {}, cancelScheduledValues() {} });
  const node = (kind, extra = {}) => {
    const n = { kind, out: new Set(), connect(to) { this.out.add(to); }, disconnect() { this.out.clear(); },
      started: 0, stopped: 0, start() { this.started++; }, stop() { this.stopped++; }, ...extra };
    made.push(n);
    return n;
  };
  const listener = Object.fromEntries(['positionX', 'positionY', 'positionZ', 'forwardX', 'forwardY', 'forwardZ', 'upX', 'upY', 'upZ']
    .map(k => [k, param()]));
  const ac = { state, currentTime: 0, sampleRate: 8000, destination: { kind: 'speakers' }, listener, resume: async () => {},
    close: async () => {},
    createMediaStreamSource: () => { if (fail) throw new Error('unsupported'); return node('source'); },
    createGain: () => node('gain', { gain: param(1) }),
    createBiquadFilter: () => node('biquad', { type: '', frequency: param(350), Q: param(1) }),
    createPanner: () => node('panner', { positionX: param(), positionY: param(), positionZ: param() }),
    createWaveShaper: () => node('shaper', { curve: null }),
    createBuffer: (_c, length) => ({ getChannelData: () => new Float32Array(length) }),
    createBufferSource: () => node('buffer', { buffer: null, loop: false }),
    createOscillator: () => node('osc', { type: '', frequency: param() }),
    createAnalyser: () => node('analyser', { fftSize: 0, getFloatTimeDomainData: b => b.fill(0) }),
  };
  const of = kind => made.filter(n => n.kind === kind);
  return { ac, made, of };
}

function voiceHouse(options) {
  const audio = fakeAudio(options), stored = new Map(), poses = new Map(), doors = {};
  const env = context({
    localStorage: { getItem: k => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, v) },
    kid: { x: 0, z: 0, seated: null }, currentRoomName: () => '大厅',
    houseRtc: { getAudioContext: () => audio.ac },
    houseAvatars: { voicePose: id => poses.get(id) || null },
    houseWings: { roomOrigin: n => ({ 大厅: { x: 0, y: 0, z: 0 }, 游戏室: { x: -27, y: 0, z: -3.5 } })[n] || null,
      doorOpenFactor: n => doors[n] || 0 },
  });
  vm.runInContext(PROTOCOL, env);
  vm.runInContext(VOICE, env);
  return { env, api: env.houseSpatialVoice, poses, doors, stored, ...audio };
}

// ---------------------------------------------------------------- acoustics
const acoustics = voiceHouse().api;
const AT = (room, extra = {}) => ({ room, sub: -1, x: 0, y: 0, z: 0, ...extra });
const world = (doors = {}) => ({ doorOpen: n => doors[n] || 0 });
const hear = (from, to, doors) => acoustics.computeAcoustics(from, to, world(doors));

await test('acoustics: same room, open doorway, shut door, another album', () => {
  assert.deepEqual([hear(AT('大厅'), AT('大厅')).frequency, hear(AT('大厅'), AT('大厅')).gain], [20000, 1]);
  const ajar = hear(AT('大厅'), AT('游戏室'), { 游戏室: 0.16 }), open = hear(AT('游戏室'), AT('大厅'), { 游戏室: 1 });
  assert.equal(ajar.mode, 'doorway');
  near(ajar.frequency, 3200, 200); near(ajar.gain, 0.78, 0.01);
  near(open.frequency, 14000); near(open.gain, 0.96);
  const shut = hear(AT('大厅'), AT('游戏室'), { 游戏室: 0.1 });
  assert.deepEqual([shut.mode, shut.frequency, shut.gain, shut.Q], ['occluded', 700, 0.36, 0.7]);
  assert.equal(hear(AT('游戏室'), AT('影院'), { 游戏室: 1 }).mode, 'occluded', 'both doors must be open');
  const album = hear(AT('照片厅', { sub: 1 }), AT('照片厅', { sub: 2 }));
  assert.deepEqual([album.mode, album.frequency, album.gain], ['isolated', 550, 0.25]);
});

await test('acoustics: a private or redacted room is silent without the walkie-talkie', () => {
  for (const room of ['', '日记室', '编程室']) assert.equal(hear(AT('大厅'), AT(room), { [room]: 1 }).gain, 0, room);
  assert.equal(hear(AT('日记室'), AT('日记室')).gain, 1, 'in the same room');
});

await test('walkie-talkie: no distance, no walls; the filter is a preference', () => {
  const far = { room: '', x: 50, z: 50, radio: true };
  const on = acoustics.computeAcoustics(AT('大厅'), far, world());
  assert.deepEqual([on.mode, on.gain, on.spatial, on.highpass, on.frequency], ['radio', 1, false, 350, 3100]);
  const off = acoustics.computeAcoustics(AT('大厅'), far, { ...world(), radioFilter: false });
  assert.deepEqual([off.gain, off.highpass, off.frequency], [1, 0, 20000]);
  assert.deepEqual(plain(acoustics.worldPosition('游戏室', { x: 1, y: 0, z: 2 }, { 游戏室: { x: -27, y: 0, z: -3.5 } })), { x: -26, y: 0, z: -1.5 });
  assert.equal(acoustics.worldPosition('不存在', { x: 0, y: 0, z: 0 }, {}), null);
});

await test('distance: full to 2 m, falls smoothly, silent from 30 m on, duller on the way', () => {
  const at = d => plain(acoustics.distanceAcoustics(d));
  for (const d of [0, 1, 2]) assert.deepEqual(at(d), { gain: 1, airHz: 20000 });
  for (const d of [30, 31, 500]) assert.deepEqual(at(d), { gain: 0, airHz: 1800 });
  near(at(7).gain, 0.5, 1e-9);
  for (let d = 2.5; d < 30; d += 0.5) assert.ok(at(d).gain < at(d - 0.5).gain && at(d).airHz < at(d - 0.5).airHz, `falls at ${d} m`);
  assert.ok(at(29.99).gain < 1e-3 && at(2.01).gain > 0.99);
});

// ---------------------------------------------------------------- the graph
await test('graph: a voice is placed, muffled by a door, and follows it open', () => {
  const h = voiceHouse();
  h.poses.set('p', AT('游戏室', { x: 1, z: 2 }));
  assert.equal(h.api.attach('p', {}, { volume: 0.5 }), true);
  const [panner] = h.of('panner');
  assert.deepEqual([panner.panningModel, panner.distanceModel, panner.refDistance, panner.rolloffFactor, panner.maxDistance], ['HRTF', 'linear', 1, 0, 10000]);
  assert.deepEqual([panner.positionX.value, panner.positionY.value, panner.positionZ.value], [-26, 1.5, -1.5]);
  const far = h.api.distanceAcoustics(Math.hypot(26, 1.5));          // the listener stands at the origin
  near(h.api.inspect('p').output, 0.18 * far.gain, 1e-6);
  h.doors.游戏室 = 1;
  h.api.update(0.1, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  near(h.api.inspect('p').output, 0.48 * far.gain, 1e-6);
  assert.equal(h.api.inspect('p').output > 0, true);
  assert.equal(h.api.inspect('p').frequency, 14000, 'the doorway verdict');
  near([...h.of('biquad')].find(b => b.type === 'lowpass').frequency.value, far.airHz, 1e-6);
  assert.equal(h.ac.listener.positionY.value, 1.5);
  assert.equal(h.ac.listener.forwardZ.value, -1);
  h.api.setPeer('p', { volume: 1, muted: true });
  assert.equal(h.api.inspect('p').output, 0);
});

await test('graph: radio goes through band-pass and saturation with static only while talking; raw skips them', () => {
  const h = voiceHouse();
  h.poses.set('p', AT('游戏室'));
  h.api.attach('p', {}, { radio: true });
  assert.equal(h.api.inspect('p').path, 'radio');
  const types = h.of('biquad').map(b => [b.type, b.frequency.value]);
  assert.ok(types.some(([t, f]) => t === 'highpass' && f === 350) && types.some(([t, f]) => t === 'lowpass' && f === 3100));
  assert.equal(h.of('shaper').length, 1);
  const hiss = () => [...[...h.of('buffer').find(b => b.loop).out][0].out][0].gain.value;
  assert.equal(hiss(), 0);
  h.api.setPeer('p', { radio: true, speaking: true });
  near(hiss(), 0.0045);
  h.api.setPeer('p', { radio: true, speaking: false });
  assert.equal(hiss(), 0);
  h.api.setRadioFilter(false);
  assert.equal(h.stored.get('house-radio-filter'), '0');
  assert.equal(h.api.inspect('p').path, 'clean');
  assert.equal(h.of('buffer').find(b => b.loop).stopped, 1, 'the static stops');
  const [source] = h.of('source');
  assert.equal([...source.out][0].kind, 'gain', 'straight to the output');
  assert.equal(h.api.inspect('p').output, 1);
});

await test('squelch on key-down, the two-tone Roger beep on key-up, for friends and for you', () => {
  const h = voiceHouse();
  h.api.attach('p', {}, { radio: true });
  const beeps = () => h.of('osc').map(o => o.frequency.value);
  const clicks = () => h.of('buffer').filter(b => !b.loop).length;
  h.api.setPeer('p', { radio: true, speaking: true });
  assert.equal(clicks(), 2);
  assert.deepEqual(beeps(), []);
  h.api.setPeer('p', { radio: true, speaking: true });
  assert.equal(clicks(), 2, 'once per transmission');
  h.api.setPeer('p', { radio: true, speaking: false });
  assert.deepEqual(beeps(), [880, 1180]);
  h.api.setLocal({ radio: true, speaking: true });
  h.api.setLocal({ radio: true, speaking: false });
  assert.equal(beeps().length, 4);
  h.api.setPeer('p', { radio: true, speaking: true, muted: true });
  h.api.setPeer('p', { radio: true, speaking: false, muted: true });
  h.api.setLocal({ radio: false, speaking: true });
  assert.equal(beeps().length, 4, 'muted friends and spatial mode are silent');
});

// ---------------------------------------------------------------- rtc.js
async function rtcHouse({ audio = fakeAudio(), withVoice = true, mayHear } = {}) {
  const elements = [], pcs = [], ticks = [], sent = [];
  class Audio { constructor() { this.muted = false; this.volume = 1; this.srcObject = null; elements.push(this); } play() { return Promise.resolve(); } pause() {} }
  class RTCPeerConnection {
    constructor() { this.signalingState = 'stable'; this.added = []; this.replaced = []; pcs.push(this); }
    addTrack(track) { this.added.push(track); return { replaceTrack: t => { this.replaced.push(t); return Promise.resolve(); } }; }
    close() {}
  }
  const track = { kind: 'audio', enabled: true, stop() {}, addEventListener() {} };
  const env = context({
    Audio, RTCPeerConnection, AudioContext: function () { return audio.ac; }, setTimeout, clearTimeout,
    setInterval: fn => ticks.push(fn), clearInterval: () => {},
    navigator: { mediaDevices: { getUserMedia: async () => ({ getAudioTracks: () => [track], getTracks: () => [track] }) } },
  });
  vm.runInContext(PROTOCOL, env);
  vm.runInContext(RTC, env);
  if (withVoice) vm.runInContext(VOICE, env);
  const rtc = env.houseRtc;
  rtc.configure(null, { peerId: 'me', role: 'host', send: m => sent.push(m), mayHear });
  const hearFriend = async () => {
    rtc.setDataPeer('friend', true);
    const stream = { id: 's', getTracks: () => [{ kind: 'audio' }] };
    pcs[0].ontrack({ track: { id: 't' }, streams: [stream] });
    await new Promise(r => setTimeout(r, 5));
    return stream;
  };
  return { env, rtc, elements, pcs, ticks, sent, track, audio, hearFriend };
}

await test('rtc: the <audio> element stays on the stream, muted, while Web Audio plays it', async () => {
  const h = await rtcHouse();
  const stream = await h.hearFriend();
  assert.equal(h.elements[0].srcObject, stream);
  assert.equal(h.elements[0].muted, true);
  assert.equal(h.env.houseSpatialVoice.live('friend'), true);
  h.rtc.setPeerMuted('friend', true);
  h.rtc.setPeerVolume('friend', 0.4);
  assert.equal(h.env.houseSpatialVoice.inspect('friend').output, 0);
  h.rtc.onPeerRtcState('friend', { mic: true, speaking: true, radio: true });
  assert.equal(h.env.houseSpatialVoice.inspect('friend').path, 'radio');
  assert.equal(h.rtc.state().remotePeers[0].radio, true);
  h.rtc.onPeerLeft('friend');
  assert.equal(h.env.houseSpatialVoice.inspect('friend'), null);
});

await test('rtc: if Web Audio throws, is missing or is asleep, the element is what you hear', async () => {
  for (const options of [{ audio: fakeAudio({ fail: true }) }, { withVoice: false }]) {
    const h = await rtcHouse(options);
    await h.hearFriend();
    assert.equal(h.elements[0].muted, false);
    h.rtc.setPeerVolume('friend', 0.3);
    assert.equal(h.elements[0].volume, 0.3);
    h.rtc.setPeerMuted('friend', true);
    assert.equal(h.elements[0].muted, true);
  }
  const asleep = await rtcHouse({ audio: fakeAudio({ state: 'suspended' }) });
  await asleep.hearFriend();
  assert.equal(asleep.elements[0].muted, false);
  asleep.audio.ac.state = 'running';
  asleep.ticks[0]();
  assert.equal(asleep.elements[0].muted, true, 'switches over once it wakes');
});

await test('rtc: radio is published and the microphone is not sent to someone who may not hear it', async () => {
  let allowed = false;
  const h = await rtcHouse({ mayHear: () => allowed });
  h.rtc.syncPeers(['friend']);
  await h.rtc.setMic(true);
  assert.equal(h.pcs[0].added.length, 0, 'nothing sent from a private room');
  allowed = true;
  h.rtc.refreshVoiceGate();
  assert.equal(h.pcs[0].added.length, 1);
  allowed = false;
  h.rtc.refreshVoiceGate(); h.rtc.refreshVoiceGate();
  assert.deepEqual(h.pcs[0].replaced, [null]);
  h.rtc.toggleRadio();
  assert.equal(h.pcs[0].replaced.at(-1), h.track, 'the walkie-talkie is an explicit choice to be heard');
  assert.equal(h.sent.filter(m => m.type === 'rtc_state').at(-1).radio, true);
  h.rtc.toggleRadio();
  assert.equal(h.pcs[0].replaced.at(-1), null);
  h.rtc.reset();
  assert.equal(h.rtc.state().radio, false, 'never on by itself');
});

// ---------------------------------------------------------------- net.js pieces
await test('net: a host is heard only where the listener is let in', () => {
  const env = context({ protocol: () => protocol, BASE_ROOMS: ['大厅', '影院'], lastState: null, host: true,
    isHost: () => env.host, peerAllowedRooms: () => ['大厅', '影院', '花园'] });
  vm.runInContext(between(NET, 'function mayHear(id)', '// Someone keys their walkie-talkie'), env);
  const at = room => { env.lastState = { room }; return env.mayHear('g'); };
  assert.deepEqual(['大厅', '影院', '花园', '音乐室', '日记室', '编程室', ''].map(at), [true, true, true, false, false, false, false]);
  env.host = false;
  assert.equal(at('日记室'), true, 'guests are never in a private room');
});

await test('net: a jump on the spot is sent at once, then at 20 Hz', () => {
  const sent = [];
  let clock = 10000;
  const env = context({ Date: { now: () => clock }, send: m => sent.push(m) > 0, subFor: () => -1,
    isGuest: () => false, SEATS: [], toast: () => {}, kid: { jumpY: 0, level: 0 }, rtc: () => null });
  vm.runInContext('var allowedRooms=[], warnedRoom="", lastPresence=null, lastSentAt=0, seq=0;\n'
    + between(NET, '// Height of this player\'s jump', 'function tick(dt, state)'), env);
  const still = { room: '大厅', x: 0, z: 0, yaw: 0, moving: false, lv: 0 };
  const step = (ms, y) => { clock += ms; env.sendPresence({ ...still, y }); };
  step(0, 0); step(100, 0);
  assert.equal(sent.length, 1, 'idle');
  step(1, 0.123456);
  assert.equal(sent.at(-1).y, 0.12);
  step(20, 0.4); step(40, 0.7);
  assert.equal(sent.at(-1).y, 0.7);
  assert.equal(sent.length, 3);
  step(5, 0);
  assert.equal(sent.at(-1).y, 0, 'landing leaves at once');
});

await test('net: a walkie-talkie call is announced once per six seconds per friend', () => {
  const pushed = [];
  let clock = 0;
  const env = context({ Date: { now: () => clock }, nameOf: () => '小明', houseAlerts: { push: a => pushed.push(a) } });
  env.root = env;
  vm.runInContext(between(NET, '// Someone keys their walkie-talkie', 'const radioOn ='), env);
  const talk = (speaking, extra = {}) => env.radioCalls({ remotePeers: [{ peerId: 'p', radio: true, speaking, ...extra }] });
  talk(true); talk(true); talk(false);
  clock = 3000; talk(true); talk(false);
  assert.equal(pushed.length, 1);
  clock = 6000; talk(true); talk(false);
  assert.equal(pushed.length, 2);
  assert.deepEqual([pushed[0].kind, pushed[0].text, pushed[0].ttl], ['radio', '📻 小明 正在呼叫', 3500]);
  clock = 20000; talk(true, { radio: false }); talk(false); talk(true, { muted: true });
  assert.equal(pushed.length, 2);
});

// ---------------------------------------------------------------- U, the hub and the pills
function hubHouse() {
  const listeners = {}, calls = [];
  let locked = true, env;
  class Node {
    constructor(tag = 'div') { this.tagName = tag.toUpperCase(); this.children = []; this.dataset = {}; this.attrs = {}; this.on = {};
      this.className = ''; this._text = ''; this.hidden = false; this.classList = { add() {}, remove() {}, toggle() {} }; }
    set textContent(v) { this._text = String(v); this.children = []; }
    get textContent() { return this._text + this.children.map(c => c.textContent).join(''); }
    appendChild(c) { this.children.push(c); return c; }
    replaceChildren(...c) { this._text = ''; this.children = c; }
    setAttribute(k, v) { this.attrs[k] = v; }
    addEventListener(t, fn) { this.on[t] = fn; }
    click() { this.on.click?.(); }
    focus() { env.document.activeElement = this; }
    blur() {}
    querySelectorAll() { return this.children.flatMap(c => [...(c.tagName === 'BUTTON' ? [c] : []), ...c.querySelectorAll()]); }
  }
  const nodes = { houseHub: new Node(), houseHubCard: new Node(), houseAlerts: new Node() };
  let radio = false, filtered = true;
  env = context({
    performance: { now: () => 0 }, menuOpen: false, playing: false, scene: '大厅',
    document: { body: new Node(), activeElement: null, getElementById: id => nodes[id] || null, createElement: t => new Node(t) },
    addEventListener: (type, fn) => (listeners[type] ||= []).push(fn),
    houseLook: { locked: () => locked, surface: () => false, blocked: () => false, lockable: () => true, native: () => true,
      lock: () => { locked = true; }, unlock: () => { locked = false; } },
    houseNet: { isOnline: () => true, radioOn: () => radio, pendingKnocks: () => [], onNotice: () => {},
      toggleRadio: () => { radio = !radio; calls.push('radio'); env.houseAlerts.push({ kind: 'radio', id: 'radio-mode', text: radio ? '📻' : '🎧', ttl: 2000 }); return true; },
      toggleRadioFilter: () => { filtered = !filtered; calls.push('filter'); } },
    houseSpatialVoice: { radioFilter: () => filtered },
  });
  vm.runInContext(IMMERSION, env);
  const key = (code, extra = {}) => {
    const e = { code, target: null, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopImmediatePropagation() {}, ...extra };
    for (const fn of listeners.keydown) fn(e);
    return e;
  };
  const buttons = () => nodes.houseHubCard.querySelectorAll();
  const press = name => buttons().find(b => b.dataset.act === name).click();
  return { env, key, calls, nodes, buttons, press, unlock: () => { locked = false; } };
}

await test('R toggles the walkie-talkie only while immersed, not typing, not in a game', () => {
  const h = hubHouse();
  assert.equal(h.key('KeyR').defaultPrevented, true);
  assert.deepEqual(h.calls, ['radio']);
  assert.equal(h.nodes.houseAlerts.children[0].className, 'house-pill radio');
  for (const extra of [{ repeat: true }, { metaKey: true }, { ctrlKey: true }, { target: { tagName: 'INPUT' } }]) h.key('KeyR', extra);
  h.env.playing = true; h.key('KeyR'); h.env.playing = false;
  h.unlock(); h.key('KeyR');
  assert.deepEqual(h.calls, ['radio']);
});

await test('the Esc hub has voice mode and radio filter under 声音', () => {
  const h = hubHouse();
  h.env.houseImmersion.openHub();
  h.press('sound');
  const label = name => h.buttons().find(b => b.dataset.act === name).textContent;
  assert.equal(label('radio'), '语音模式3D空间');
  assert.equal(label('radioFilter'), '对讲电台滤镜开');
  h.press('radio');
  h.press('radioFilter');
  assert.equal(label('radio'), '语音模式📻对讲机');
  assert.equal(label('radioFilter'), '对讲电台滤镜原声');
});

await test('wiring: script order, the panel buttons, no innerHTML / eval / blur filter', () => {
  assert.ok(INDEX.includes('<script src="rtc.js"></script>\n<script src="spatial-voice.js"></script>'));
  assert.ok(NET.includes("button('🎧 空间语音 (R)', toggleRadio)") && NET.includes("button('电台滤镜：开', toggleRadioFilter)"));
  assert.ok(NET.includes('radioOn, toggleRadio, toggleRadioFilter'));
  for (const source of [VOICE, IMMERSION, AVATARS, RTC]) assert.ok(!/innerHTML|\beval\(|backdrop-filter/.test(source));
  const env = context();
  vm.runInContext(VOICE, env);                       // loads in a bare VM
  assert.ok(Object.isFrozen(env.houseSpatialVoice));
  assert.equal(env.houseSpatialVoice.attach('p', {}), false);
});

await test('playing together: a game hears friends clean and close, and leaving restores 3D voice', () => {
  const h = voiceHouse();
  h.poses.set('p', AT('游戏室', { x: 1, z: 2 }));
  h.api.attach('p', {}, { volume: 1, radio: true });
  assert.equal(h.api.setInGame(true), true);
  assert.equal(h.api.inspect('p').path, 'clean');
  h.api.update(0.1, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  assert.deepEqual(plain(h.api.computeAcoustics(AT('大厅'), { room: '' }, {})),
    { mode: 'game', gain: 1, highpass: 0, frequency: 20000, Q: 0.7, spatial: false });
  assert.deepEqual([h.api.inspect('p').output, h.api.inspect('p').frequency], [1, 20000], 'no door or distance left over');
  assert.equal(h.api.setInGame(false), false);
  assert.equal(h.api.inspect('p').path, 'radio');
  assert.equal(h.api.computeAcoustics(AT('大厅'), AT('游戏室'), {}).mode === 'game', false);
  const room = file('arcade/room.js');
  assert.match(room, /houseSpatialVoice\?\.setInGame\?\.\(true\)/);
  assert.match(room, /houseSpatialVoice\?\.setInGame\?\.\(false\)/);
});

await test('keys: T talks, Y types, and neither beeps on the Mac', () => {
  assert.match(NET, /'KeyT'/);
  assert.doesNotMatch(NET, /'KeyP'/);
  const room = file('arcade/room.js');
  assert.match(room, /\['KeyM', 'KeyO', 'KeyY'\]/);
  assert.match(room, /\^Key\[WASDVPECMOTRFXG\]\$/);
  assert.match(room, /e\.code === 'KeyY' \|\| [^\n]*\) e\.preventDefault\(\);/, 'held Y is swallowed too');
  assert.ok(NET.includes('🎙️ 点击开麦') && NET.includes('🎙️ 已开麦') && NET.includes('🎙️ 说话中'));
});

console.log(`spatial-voice: ${passed} passed`);
