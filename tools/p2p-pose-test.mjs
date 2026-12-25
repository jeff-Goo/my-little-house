#!/usr/bin/env node
// 'house-pose': the unreliable position channel, its relay fallback, and the room rules on the direct path.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const plain = v => JSON.parse(JSON.stringify(v));
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log('✓ ' + name); }
  catch (e) { failed++; console.log('✗ ' + name + '\n  ' + (e.stack || e)); }
}

// ---------------------------------------------------------------- rtc.js
let clock = 0;
class Channel {
  constructor(label, init) { Object.assign(this, { label, init, readyState: 'connecting', bufferedAmount: 0, sent: [] }); }
  send(data) { this.sent.push(data); }
  open() { this.readyState = 'open'; this.onopen?.(); }
  close() { this.readyState = 'closed'; this.onclose?.(); }
}
function rtcWorld(peerId, role) {
  const pcs = [], timers = new Set();
  class PC {
    constructor() { this.signalingState = 'stable'; this.channels = []; pcs.push(this); }
    createDataChannel(label, init) { const c = new Channel(label, init); this.channels.push(c); return c; }
    close() {}
  }
  const c = vm.createContext({ URL, TextEncoder, Date, setTimeout, clearTimeout, RTCPeerConnection: PC,
    setInterval: (fn, ms) => { const t = { fn, ms }; timers.add(t); return t; }, clearInterval: t => timers.delete(t),
    performance: { now: () => clock } });
  c.window = c;
  vm.runInContext(read('arcade/net-protocol.js'), c);
  vm.runInContext(read('arcade/rtc.js'), c);
  c.houseRtc.configure({ iceServers: [] }, { peerId, role, hostPeerId: 'host', send: () => true });
  return { rtc: c.houseRtc, pcs, timers };
}

await test('the host opens an unordered, never-retransmitted house-pose channel and sends only when open', () => {
  const h = rtcWorld('host', 'host');
  h.rtc.setDataPeer('g1', true);
  const pose = h.pcs[0].channels.find(c => c.label === 'house-pose');
  assert.deepEqual(plain(pose.init), { ordered: false, maxRetransmits: 0 });
  assert.equal(h.rtc.sendPose('a').length, 0);
  pose.open();
  assert.deepEqual(plain(h.rtc.sendPose('a')), ['g1']);
  assert.equal(h.rtc.sendPose('b', () => false).length, 0);
  pose.bufferedAmount = 1e6;
  assert.equal(h.rtc.sendPose('c').length, 0, 'a backed-up channel hands over to the relay');
});

await test('the guest accepts house-pose, answers pings, and measures the round trip', () => {
  const g = rtcWorld('g1', 'guest'), got = [];
  g.rtc.onPose((id, msg) => got.push([id, plain(msg)]));
  g.rtc.setDataPeer('host', true);
  assert.equal(g.pcs[0].channels.length, 0, 'the host opens; the guest does not');
  const pose = new Channel('house-pose');
  g.pcs[0].ondatachannel({ channel: pose });
  assert.equal(g.rtc.p2pRtt(), null);
  clock = 1000; pose.open();
  assert.deepEqual(JSON.parse(pose.sent[0]), { t: 'ping', ts: 1000 });
  assert.equal([...g.timers].filter(t => t.ms === 5000).length, 1);
  clock = 1024; pose.onmessage({ data: JSON.stringify({ t: 'pong', ts: 1000 }) });
  assert.equal(g.rtc.p2pRtt(), 24);
  pose.onmessage({ data: JSON.stringify({ t: 'ping', ts: 7 }) });
  assert.deepEqual(JSON.parse(pose.sent.at(-1)), { t: 'pong', ts: 7 });
  pose.onmessage({ data: '{bad' });
  pose.onmessage({ data: JSON.stringify({ type: 'presence', seq: 1 }) });
  assert.deepEqual(got, [['host', { type: 'presence', seq: 1 }]]);
  pose.close();
  assert.equal(g.rtc.p2pRtt(), null);
  g.rtc.reset();
  assert.equal(g.timers.size, 0);
});

await test('between guests only the lower id opens the channel', () => {
  const low = rtcWorld('a', 'guest'), high = rtcWorld('b', 'guest');
  low.rtc.setDataPeer('b', true); high.rtc.setDataPeer('a', true);
  assert.equal(low.pcs[0].channels.length, 1);
  assert.equal(high.pcs[0].channels.length, 0);
  const wrong = new Channel('house-pose');
  low.pcs[0].ondatachannel({ channel: wrong });
  assert.equal(wrong.readyState, 'closed');
});

// ---------------------------------------------------------------- net.js
const NET = read('arcade/net.js');
const slice = (from, to) => {
  const a = NET.indexOf(from), b = NET.indexOf(to, a);
  assert.ok(a >= 0 && b > a, from);
  return NET.slice(a, b);
};
const protocol = (() => {
  const c = vm.createContext({ URL });
  c.window = c;
  vm.runInContext(read('arcade/net-protocol.js'), c);
  return c.houseNetProtocol;
})();
function netWorld({ host = true, direct = [] } = {}) {
  const env = vm.createContext({ host, direct, relayed: [], applied: [], posed: [], wall: { t: 10000 } });
  vm.runInContext(`
    const Date = { now: () => wall.t };
    const peers = new Map(host ? [['g1', { role: 'guest' }], ['g2', { role: 'guest' }]]
                               : [['h', { role: 'host' }], ['g2', { role: 'guest' }]]);
    const poseSeq = new Map(), extra = {};
    const BASE_ROOMS = ['大厅', '影院'], SEATS = ['s1'];
    let lastRelayAt = 0, seq = 0, lastPresence = null, lastSentAt = 0, warnedRoom = '';
    const isGuest = () => !host, isHost = () => host, isOnline = () => true, toast = () => {};
    const allowedRooms = ['大厅', '影院', '花园'];
    const peerAllowedRooms = id => extra[id] || BASE_ROOMS;
    const subFor = () => '', jumpHeight = s => s.y || 0;
    const send = m => { relayed.push(m); return true; };
    const avatars = () => ({ applyPresence: m => applied.push(m) });
    const rtc = () => ({ sendPose: (text, allow) => { const to = direct.filter(allow); posed.push({ text, to }); return to; } });
  `, env);
  env.protocol = () => protocol;
  vm.runInContext(slice('function sendPresence(state)', 'function startRtc'), env);
  env.walk = (ms, x, room = '大厅') => { env.wall.t += ms; vm.runInContext(`sendPresence({ room: '${room}', x: ${x}, z: 0, moving: true })`, env); };
  return env;
}

await test('with nobody direct every step goes through the relay', () => {
  const n = netWorld();
  for (let i = 0; i < 10; i++) n.walk(60, i);
  assert.equal(n.relayed.length, 10);
});

await test('with everyone direct the relay gets changes and a 1 Hz heartbeat', () => {
  const n = netWorld({ direct: ['g1', 'g2'] });
  for (let i = 0; i < 40; i++) n.walk(60, i);
  assert.equal(n.posed.length, 40);
  assert.equal(n.relayed.length, 3);
  n.walk(60, 41, '影院');
  assert.equal(n.relayed.length, 4, 'a change of room leaves at once');
});

await test('one friend without a direct channel keeps the relay at full rate', () => {
  const n = netWorld({ direct: ['g1'] });
  for (let i = 0; i < 10; i++) n.walk(60, i);
  assert.equal(n.relayed.length, 10);
});

await test('the direct path keeps the relay room rules', () => {
  const n = netWorld({ direct: ['g1', 'g2'] });
  vm.runInContext("extra.g1 = ['大厅', '影院', '花园']", n);
  n.walk(60, 1, '花园');
  assert.deepEqual(plain(n.posed.at(-1).to), ['g1']);
  n.walk(60, 2, '日记室');
  assert.deepEqual(plain(n.posed.at(-1).to), []);
  const g = netWorld({ host: false, direct: ['h', 'g2'] });
  g.walk(60, 1, '花园');
  assert.deepEqual(plain(g.posed.at(-1).to), ['h'], 'guests only share the always-open rooms with each other');
});

await test('late copies are dropped, reissued and blanked relay positions still apply', () => {
  const n = netWorld();
  const pose = (seq, room = '大厅') => ({ type: 'presence', seq, room, x: 1, z: 2, yaw: 0, moving: true, seatId: null });
  n.onDirectPose('g1', pose(5));
  n.applyPose({ peerId: 'g1', ...pose(5) }, true);      // tie from the relay: reissue
  n.onDirectPose('g1', pose(5));                        // direct duplicate
  n.onDirectPose('g1', pose(4));                        // late
  n.applyPose({ peerId: 'g1', ...pose(3) }, true);      // late relay copy
  n.applyPose({ peerId: 'g1', ...pose(3, '') }, true);  // blanked
  assert.deepEqual(plain(n.applied.map(m => [m.seq, m.room])), [[5, '大厅'], [5, '大厅'], [3, '']]);
});

await test('direct poses from strangers, private rooms or bad shapes are ignored', () => {
  const n = netWorld();
  const pose = { type: 'presence', seq: 1, room: '大厅', x: 1, z: 2, yaw: 0, moving: true, seatId: null };
  n.onDirectPose('nobody', pose);
  n.onDirectPose('g1', { ...pose, room: '日记室' });
  n.onDirectPose('g1', { ...pose, x: 'far' });
  n.onDirectPose('g1', { type: 'chat', text: 'hi' });
  assert.equal(n.applied.length, 0);
  n.onDirectPose('g1', { ...pose, peerId: 'g2' });
  assert.equal(n.applied[0].peerId, 'g1', 'the channel says who it is, not the payload');
});

console.log(`p2p-pose: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
