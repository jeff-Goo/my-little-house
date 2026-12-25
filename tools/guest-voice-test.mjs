// Node only: a host and two guests, and above all whether the two guests hear each other.
// Each player runs the real net.js, rtc.js, avatars.js and spatial-voice.js, and they talk through the real relay.
// Only the browser is a stand-in: a peer connection with real signaling states (offers, rollback, answers, one
// operation at a time, negotiationneeded), candidates, data channels, and a Web Audio graph that can be read.
// Run: node --test tools/guest-voice-test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import { createRelayServer } from '../server/relay.mjs';

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const wait = (ms = 0) => new Promise(r => setTimeout(r, ms));
async function until(check, label, ms = 3000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = check();
    if (value) return value;
    if (Date.now() > end) throw new Error('timed out: ' + label);
    await wait(5);
  }
}

// net.js keeps its connection private; the test needs the way in that its buttons have.
const NET_DOOR = 'root.houseNet = Object.freeze({';
const NET = read('arcade/net.js');
assert.equal(NET.split(NET_DOOR).length, 2, 'the place to look into net.js');
const NET_OPEN = NET.replace(NET_DOOR, () => 'root.testNet = { connect, teardown, peers };\n  ' + NET_DOOR);

// ---------------------------------------------------------------- the browser
const TURN = { turnSecret: 'a-real-looking-secret', turnUrls: ['turn:turn.example.com:3478?transport=udp'] };
const connections = new Map();                 // SDP session id -> peer connection
let nextSession = 1000;
const sessionOf = sdp => /^o=\S+ (\S+)/m.exec(sdp)[1];
const sends = direction => direction === 'sendrecv' || direction === 'sendonly';
const receives = direction => direction === 'sendrecv' || direction === 'recvonly';

class Channel {
  constructor(label, init = {}) { Object.assign(this, { label, init, readyState: 'connecting', bufferedAmount: 0, other: null }); }
  send(data) { const { other } = this; setTimeout(() => { if (other.readyState === 'open') other.onmessage?.({ data }); }, 0); }
  open() { if (this.readyState === 'connecting') { this.readyState = 'open'; this.onopen?.(); } }
  close() {
    if (this.readyState === 'closed') return;
    this.readyState = 'closed';
    this.onclose?.();
    this.other?.close();
  }
}

function peerConnectionFor(world) {
  return class RTCPeerConnection {
    constructor(config) {
      Object.assign(this, { world, config, session: String(nextSession++), signalingState: 'stable', connectionState: 'new', closed: false,
        localDescription: null, remoteDescription: null, lines: [], channels: [], dataLine: false, candidates: [],
        before: [], pending: 0, chain: Promise.resolve(), asked: false });
      connections.set(this.session, this);
      world.pcs.push(this);
    }
    get peer() { return this.remoteDescription ? connections.get(sessionOf(this.remoteDescription.sdp)) : null; }
    getTransceivers() { return this.lines; }

    newLine() {
      const line = { mid: null, currentDirection: null, stopped: false, used: false, described: false, streamId: '', heard: '' };
      line.sender = { track: null, replaceTrack: async track => { line.sender.track = track; } };
      this.lines.push(line);
      return line;
    }
    addTrack(track, stream) {
      const line = this.lines.find(l => !l.used) || this.newLine();     // a line only received on so far is taken up
      Object.assign(line, { used: true, streamId: stream.id });
      line.sender.track = track;
      this.check();
      return line.sender;
    }
    removeTrack(sender) {
      sender.track = null;
      this.lines.find(l => l.sender === sender).used = false;
    }
    createDataChannel(label, init) {
      const channel = new Channel(label, init);
      this.channels.push(channel);
      this.check();
      return channel;
    }

    needsNegotiation() {
      return this.lines.some(l => l.used && !sends(l.currentDirection)) || (this.channels.length > 0 && !this.dataLine);
    }
    check() {
      setTimeout(() => {
        if (this.closed || this.pending || this.signalingState !== 'stable' || this.asked || !this.needsNegotiation()) return;
        this.asked = true;
        this.onnegotiationneeded?.();
      }, 0);
    }
    // One operation after the other, as in a browser.
    operate(work) {
      this.pending++;
      const run = this.chain.then(async () => {
        await wait();
        try {
          if (this.closed) throw new Error('InvalidStateError: closed');
          return work();
        } finally { this.pending--; this.check(); }
      });
      this.chain = run.catch(() => {});
      return run;
    }

    describe(type, withData) {
      const parts = [`v=0\r\no=- ${this.session} 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n`];
      // An answer has the lines of the offer and no others; a track without one waits for the next offer.
      const offered = type === 'answer' ? this.sections().map(s => s.mid) : null;
      for (const l of this.lines) {
        if (offered && !offered.includes(l.mid)) continue;
        l.described = l.used;
        parts.push(`m=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=mid:${l.mid}\r\n${l.used ? `a=msid:${l.streamId} track-${l.streamId}\r\n` : ''}`
          + `a=${l.used ? 'sendrecv' : 'recvonly'}\r\na=rtpmap:111 opus/48000/2\r\na=fmtp:111 minptime=10;useinbandfec=1\r\n`);
      }
      if (withData) parts.push('m=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\na=mid:data\r\n');
      this.localDescription = { type, sdp: parts.join('') };
    }
    setLocalDescription() {
      return this.operate(() => {
        if (this.signalingState === 'have-remote-offer') {
          const data = /^m=application/m.test(this.remoteDescription.sdp);
          this.describe('answer', data);
          this.settle(data);
        } else {
          this.before = this.lines.map(l => [l, l.mid]);
          for (const l of this.lines) {
            if (l.mid !== null) continue;
            let n = 0;
            while (this.lines.some(o => o.mid === String(n))) n++;
            l.mid = String(n);
          }
          this.describe('offer', this.dataLine || this.channels.length > 0);
          this.signalingState = 'have-local-offer';
        }
        setTimeout(() => this.onicecandidate?.({ candidate: {
          candidate: `candidate:1 1 udp 41885439 203.0.113.9 50000 typ relay generation 0 ufrag ${this.session}`, sdpMid: '0', sdpMLineIndex: 0 } }), 0);
      });
    }
    setRemoteDescription({ type, sdp }) {
      return this.operate(() => {
        if (type === 'offer') {
          if (this.signalingState === 'have-local-offer') {             // rollback
            for (const [line, mid] of this.before) line.mid = mid;
            this.localDescription = null;
          }
          this.remoteDescription = { type, sdp };
          for (const s of this.sections()) {
            const line = this.lines.find(l => l.mid === s.mid) || this.lines.find(l => l.mid === null && l.used) || this.newLine();
            line.mid = s.mid;
          }
          this.signalingState = 'have-remote-offer';
          this.deliver();
        } else {
          if (this.signalingState !== 'have-local-offer') throw new Error('InvalidStateError: ' + this.signalingState);
          this.remoteDescription = { type, sdp };
          this.settle(/^m=application/m.test(sdp));
          this.deliver();
        }
      });
    }
    sections() {
      return this.remoteDescription.sdp.split(/^(?=m=)/m).filter(p => p.startsWith('m=audio')).map(p => ({
        mid: /^a=mid:(\S+)/m.exec(p)[1], sending: /^a=sendrecv/m.test(p), streamId: (/^a=msid:(\S+)/m.exec(p) || [])[1] || '' }));
    }
    settle(data) {
      for (const s of this.sections()) {
        const line = this.lines.find(l => l.mid === s.mid);
        line.currentDirection = line.described ? (s.sending ? 'sendrecv' : 'sendonly') : (s.sending ? 'recvonly' : 'inactive');
      }
      this.signalingState = 'stable';
      this.asked = false;
      this.dataLine = data;
      const { peer } = this;
      if (!data || !peer?.dataLine) return;
      for (const [from, to] of [[this, peer], [peer, this]]) {
        for (const channel of from.channels) {
          if (channel.other || channel.readyState !== 'connecting') continue;
          const far = new Channel(channel.label, channel.init);
          Object.assign(channel, { other: far });
          far.other = channel;
          setTimeout(() => {
            if (to.closed || from.closed) return;
            to.world.offered.push({ label: far.label, channel: far, from: from.world });
            to.ondatachannel?.({ channel: far });
            far.open();
            channel.open();
          }, 0);
        }
      }
    }
    deliver() {
      for (const s of this.sections()) {
        const line = this.lines.find(l => l.mid === s.mid);
        if (!s.sending || line.heard === s.streamId) continue;
        line.heard = s.streamId;
        const track = { id: 'track-' + s.streamId, kind: 'audio', readyState: 'live', addEventListener() {} };
        const stream = { id: s.streamId, getTracks: () => [track], addEventListener() {} };
        setTimeout(() => { if (!this.closed) this.ontrack?.({ track, streams: [stream], receiver: {}, transceiver: line }); }, 0);
      }
    }
    async addIceCandidate(candidate) {
      if (!this.remoteDescription) throw new Error('InvalidStateError: no remote description');
      this.candidates.push(candidate);
    }
    setConfiguration() { throw new Error('InvalidModificationError'); }  // so rtc.js has to build a new connection
    close() {
      this.closed = true;
      this.signalingState = 'closed';
      for (const channel of this.channels) channel.close();
    }
  };
}

function fakeAudio() {
  const param = (value = 0) => ({ value, setTargetAtTime(v) { this.value = v; }, setValueAtTime(v) { this.value = v; },
    linearRampToValueAtTime() {}, cancelScheduledValues() {} });
  const node = (extra = {}) => ({ connect() {}, disconnect() {}, start() {}, stop() {}, ...extra });
  const listener = Object.fromEntries(['positionX', 'positionY', 'positionZ', 'forwardX', 'forwardY', 'forwardZ', 'upX', 'upY', 'upZ'].map(k => [k, param()]));
  return { state: 'running', currentTime: 0, sampleRate: 8000, destination: node(), listener, resume: async () => {}, close: async () => {},
    createMediaStreamSource: stream => node({ stream }), createGain: () => node({ gain: param(1) }),
    createBiquadFilter: () => node({ type: '', frequency: param(350), Q: param(1), gain: param(0) }),
    createPanner: () => node({ positionX: param(), positionY: param(), positionZ: param() }),
    createAnalyser: () => node({ fftSize: 0, getFloatTimeDomainData: b => b.fill(0) }) };
}

// ---------------------------------------------------------------- one player
function player(name) {
  const w = { name, pcs: [], offered: [], log: [], hold: null, lose: null, quickRelease: false, socket: null, room: '大厅' };
  const audio = fakeAudio();
  let mics = 0;
  class Socket extends WebSocket {
    constructor(url) { super(url); w.socket = this; }
    send(text) {
      const msg = JSON.parse(text);
      w.log.push(msg);
      if (w.lose?.(msg)) { w.lose = null; return; }          // one message lost on the way
      if (w.hold) w.hold.push(text); else super.send(text);
    }
  }
  w.release = () => { const held = w.hold; w.hold = null; for (const text of held) WebSocket.prototype.send.call(w.socket, text); };
  const env = vm.createContext({ console, URL, TextEncoder, WebSocket: Socket, RTCPeerConnection: peerConnectionFor(w),
    AudioContext: function () { return audio; },
    Audio: class { constructor() { this.srcObject = null; this.muted = false; this.volume = 1; } play() { return Promise.resolve(); } pause() {} },
    // 8 s until a released push-to-talk lets the microphone go: shortened where a test waits for it.
    setTimeout: (fn, ms) => setTimeout(fn, w.quickRelease && ms === 8000 ? 20 : ms), clearTimeout,
    setInterval: () => 0, clearInterval() {},
    kid: { x: 0, z: 0, seated: null, level: 0, jumpY: 0 }, currentRoomName: () => w.room,
    navigator: { mediaDevices: { getUserMedia: async () => {
      const id = `mic-${name}-${++mics}`;
      const track = { id, kind: 'audio', enabled: true, stop() {}, addEventListener() {} };
      return { id, getAudioTracks: () => [track], getTracks: () => [track] };
    } } } });
  env.window = env;
  for (const f of ['net-protocol.js', 'rtc.js', 'spatial-voice.js', 'avatars.js']) vm.runInContext(read('arcade/' + f), env, { filename: f });
  vm.runInContext(NET_OPEN, env, { filename: 'net.js' });
  Object.assign(w, { env, rtc: env.houseRtc, net: env.houseNet, inside: env.testNet, avatars: env.houseAvatars, voice: env.houseSpatialVoice });
  Object.defineProperty(w, 'id', { get: () => env.houseNet.selfId() });
  w.walk = (room, x, z) => {
    w.room = room;
    Object.assign(env.kid, { x, z });
    env.houseNet.tick(0.016, { room, x, z, yaw: 0, moving: false, seatId: null, lv: 0, y: 0 });
  };
  return w;
}

async function house(options = TURN) {
  const relay = createRelayServer({ port: 0, heartbeatMs: 0, joinTimeoutMs: 0, ...options }), { port } = await relay.start();
  const url = `ws://127.0.0.1:${port}/ws`, players = [];
  const host = player('host');
  players.push(host);
  let created = null;
  host.inside.connect(url, { type: 'create_room', name: '房主', shirt: '#e52521' });
  host.socket.addEventListener('message', e => { const m = JSON.parse(String(e.data)); if (m.type === 'room_created') created = m; });
  await until(() => created && host.net.isHost(), 'the room');
  const join = async name => {
    const guest = player(name);
    players.push(guest);
    guest.inside.connect(url, { type: 'knock', roomId: created.roomId, inviteCode: created.inviteCode, name, shirt: '#3b82f6' });
    const [knock] = await until(() => { const k = host.net.pendingKnocks(); return k.length && k; }, name + ' knocks');
    host.net.answerKnock(knock.id, 'admit');
    await until(() => guest.net.isGuest(), name + ' is in');
    await until(() => players.every(p => p.inside.peers.size === players.length - 1), 'everyone knows ' + name);
    return guest;
  };
  const close = async () => {
    for (const p of players.slice().reverse()) p.inside.teardown('');
    await relay.close();
  };
  return { host, join, close };
}
async function inHouse(options, run) {
  const h = await house(options);
  try { await run(h); } finally { await h.close(); }
}

// ---------------------------------------------------------------- who hears whom
// The connection both ends agree on, or null.
function link(a, b) {
  const mine = a.pcs.find(pc => !pc.closed && pc.peer?.world === b);
  return mine && !mine.peer.closed && mine.peer.peer === mine ? mine : null;
}
// All the way: a microphone that is on, a line carrying it, a way there, and a loudspeaker that is not at zero.
function hears(listener, speaker) {
  const near = link(listener, speaker), far = near?.peer;
  if (!near || !near.candidates.length || !far.candidates.length) return false;
  const carried = far.lines.some(l => l.sender.track?.enabled && String(l.sender.track.id).startsWith('mic-') && sends(l.currentDirection)
    && near.lines.some(m => m.mid === l.mid && receives(m.currentDirection)));
  return carried && listener.voice.live(speaker.id) === true && listener.voice.inspect(speaker.id).output > 0;
}
const hear = (listener, speaker, ms) => until(() => hears(listener, speaker), `${listener.name} hears ${speaker.name}`, ms);
async function everyoneHears(...players) {
  for (const a of players) for (const b of players) if (a !== b) await hear(a, b);
}
const poseOpen = (a, b) => a.rtc.sendPose('{}', id => id === b.id).length === 1;
const offersTo = (a, b) => a.log.filter(m => m.type === 'rtc_offer' && m.to === b.id).length;

// ---------------------------------------------------------------- tests
test('each guest knows the other, in a room, before anyone has moved: from welcome and from peer_joined', () => inHouse(TURN, async h => {
  const a = await h.join('甲'), b = await h.join('乙');
  for (const [me, friend] of [[a, b], [b, a]]) {
    assert.ok(me.inside.peers.has(friend.id));
    assert.ok(me.rtc.state().remotePeers.some(p => p.peerId === friend.id));
    assert.equal(me.avatars.voicePose(friend.id).room, '大厅');
    assert.equal(me.inside.peers.get(friend.id).allowedRooms.length, 0, 'a guest is told nothing of the other\'s rooms, nor given an index for them');
  }
}));

for (const [how, options] of [['through TURN only', TURN], ['without TURN', {}]]) {
  test(`both guests join, then everyone opens the microphone, ${how}`, () => inHouse(options, async h => {
    const a = await h.join('甲'), b = await h.join('乙');
    for (const p of [h.host, a, b]) assert.equal(await p.rtc.setMic(true), true);
    await everyoneHears(h.host, a, b);
    const { config } = link(a, b);
    assert.equal(config.iceTransportPolicy, options === TURN ? 'relay' : 'all');
    assert.equal(config.bundlePolicy, 'max-bundle');
    assert.equal(a.voice.inspect(b.id).mode, 'same');
  }));
}

test('the first guest is already talking when the second walks in', () => inHouse(TURN, async h => {
  const a = await h.join('甲');
  await a.rtc.setMic(true);
  await hear(h.host, a);
  const b = await h.join('乙');
  await hear(b, a);
  assert.equal(hears(a, b), false, 'the newcomer has not opened theirs');
  await b.rtc.setMic(true);
  await hear(a, b);
  await hear(b, a);
}));

test('positions between two guests: the channel is accepted, stays open, and works both ways', () => inHouse(TURN, async h => {
  const a = await h.join('甲'), b = await h.join('乙');
  await Promise.all([a.rtc.setMic(true), b.rtc.setMic(true)]);
  await until(() => poseOpen(a, b) && poseOpen(b, a), 'house-pose between the guests');
  await wait(50);
  const between = [...a.offered.filter(o => o.from === b), ...b.offered.filter(o => o.from === a)].filter(o => o.label === 'house-pose');
  assert.equal(between.length, 1, 'one of the two opens it');
  assert.equal(between[0].channel.readyState, 'open');
  assert.ok(poseOpen(a, b) && poseOpen(b, a));
}));

test('sound follows the guests: near is loud, far is softer, another room is muffled, never silent', () => inHouse(TURN, async h => {
  const a = await h.join('甲'), b = await h.join('乙');
  await Promise.all([a.rtc.setMic(true), b.rtc.setMic(true)]);
  await everyoneHears(a, b);
  a.walk('大厅', 0, 0);
  b.walk('大厅', 7, 0);
  await until(() => a.avatars.voicePose(b.id).x === 7, 'the step arrives');
  a.voice.update(1);
  const far = a.voice.inspect(b.id).output;
  assert.ok(far > 0 && far < 1, String(far));
  b.walk('影院', 0, 0);
  await until(() => a.avatars.voicePose(b.id).room === '影院', 'the change of room arrives');
  a.voice.update(1);
  assert.equal(a.voice.inspect(b.id).mode, 'occluded');
  assert.ok(a.voice.inspect(b.id).output > 0);
}));

test('both guests press at the same moment: the offers cross, and both are heard', () => inHouse(TURN, async h => {
  const a = await h.join('甲'), b = await h.join('乙');
  a.hold = []; b.hold = [];
  await Promise.all([a.rtc.setMic(true), b.rtc.setMic(true)]);
  await until(() => offersTo(a, b) && offersTo(b, a), 'both offers are under way');
  a.release(); b.release();
  await hear(a, b);
  await hear(b, a);
}));

test('crossed offers: candidates that overtake the answer being applied are kept', async () => {
  const sent = { a: [], b: [] }, low = player('low'), high = player('high');
  low.rtc.configure(null, { peerId: 'a', hostPeerId: 'host', role: 'guest', send: m => { sent.a.push(m); } });
  high.rtc.configure(null, { peerId: 'b', hostPeerId: 'host', role: 'guest', send: m => { sent.b.push(m); } });
  try {
    low.rtc.onPeerJoined('b');
    high.rtc.onPeerJoined('a');
    await Promise.all([low.rtc.setMic(true), high.rtc.setMic(true)]);
    const first = (list, type) => until(() => list.find(m => m.type === type), type);
    const [mine, theirs] = await Promise.all([first(sent.a, 'rtc_offer'), first(sent.b, 'rtc_offer')]);
    await low.rtc.onOffer('b', theirs.sdp);                  // the lower id insists on its own offer
    assert.equal(sent.a.some(m => m.type === 'rtc_answer'), false);
    await high.rtc.onOffer('a', mine.sdp);
    const answer = await first(sent.b, 'rtc_answer');
    const applying = low.rtc.onAnswer('b', answer.sdp);
    await low.rtc.onIce('b', [{ candidate: 'candidate:7 1 udp 1 203.0.113.9 50001 typ relay', sdpMid: '0', sdpMLineIndex: 0 }]);
    await applying;
    assert.ok(low.pcs[0].candidates.some(c => c.candidate.startsWith('candidate:7 ')), 'through TURN there may be no other');
  } finally { low.rtc.reset(); high.rtc.reset(); }
});

test('push to talk: released until the microphone is let go, then pressed again', () => inHouse(TURN, async h => {
  const a = await h.join('甲'), b = await h.join('乙');
  a.quickRelease = true;
  await a.rtc.setPushToTalk(true);
  await hear(b, a);
  const before = offersTo(a, b), line = link(a, b).lines.find(l => l.used);
  await a.rtc.setPushToTalk(false);
  assert.equal(hears(b, a), false);
  await until(() => line.sender.track === null, 'the microphone is let go');
  await a.rtc.setPushToTalk(true);
  await hear(b, a);
  assert.equal(line.sender.track.id, 'mic-甲-2', 'a new microphone on the same line');
  assert.equal(offersTo(a, b), before, 'and nothing to negotiate');
}));

test('the host\'s music plays: the guests still hear each other and the host, and the music is nobody\'s voice', () => inHouse(TURN, async h => {
  const a = await h.join('甲');
  const track = { id: 'music-track', kind: 'audio', enabled: true, stop() {}, addEventListener() {} };
  assert.equal(h.host.rtc.startMusicStream({ id: 'house-music', getAudioTracks: () => [track] }), true);
  const b = await h.join('乙');
  await Promise.all([a, b, h.host].map(p => p.rtc.setMic(true)));
  await everyoneHears(h.host, a, b);
  for (const guest of [a, b]) {
    await until(() => link(guest, h.host).lines.some(l => l.heard === 'house-music'), 'the music arrives');
    assert.equal(guest.rtc.state().remotePeers.find(p => p.peerId === h.host.id).musicSharing, true);
  }
  h.host.rtc.stopMusicStream();
  await wait(50);
  assert.ok(hears(a, b) && hears(b, a));
}));

test('an offer lost on the way is sent again', () => inHouse(TURN, async h => {
  const a = await h.join('甲'), b = await h.join('乙');
  a.lose = m => m.type === 'rtc_offer' && m.to === b.id;
  await a.rtc.setMic(true);
  await until(() => a.lose === null, 'the offer is lost');
  await wait(200);
  assert.equal(hears(b, a), false);
  await hear(b, a, 9000);
}));

test('one guest builds a new connection: the other lets the old one go, and both are heard again', () => inHouse(TURN, async h => {
  const a = await h.join('甲'), b = await h.join('乙');
  await Promise.all([a, b].map(p => p.rtc.setMic(true)));
  await everyoneHears(a, b);
  const old = link(a, b);
  b.rtc.setRelayOnly(false);
  assert.equal(old.peer.closed, true);
  await hear(a, b);
  await hear(b, a);
  assert.equal(old.closed, true);
  assert.notEqual(link(a, b), old);
}));

test('relay: offers, answers, candidates and state between two guests reach the right one, however many at once', async () => {
  const relay = createRelayServer({ port: 0, heartbeatMs: 0, joinTimeoutMs: 0 }), { port } = await relay.start(), open = [];
  const client = async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`), log = [];
    ws.addEventListener('message', e => log.push(JSON.parse(String(e.data))));
    await new Promise((ok, no) => { ws.addEventListener('open', ok, { once: true }); ws.addEventListener('error', no, { once: true }); });
    open.push(ws);
    return { log, send: m => ws.send(JSON.stringify({ v: 1, ...m })), next: (type, ok = () => true) => until(() => log.find(m => m.type === type && ok(m)), type) };
  };
  try {
    const host = await client();
    host.send({ type: 'create_room', name: '房主', shirt: '#e52521' });
    const room = await host.next('room_created');
    const join = async name => {
      const guest = await client();
      guest.send({ type: 'knock', roomId: room.roomId, inviteCode: room.inviteCode, name, shirt: '#3b82f6' });
      host.send({ type: 'admit', knockId: (await host.next('knock_request', m => m.name === name)).knockId });
      return Object.assign(guest, { welcome: await guest.next('welcome') });
    };
    const a = await join('甲'), b = await join('乙'), A = a.welcome.peerId, B = b.welcome.peerId;
    assert.equal(b.welcome.peers.find(p => p.peerId === A).room, '大厅');
    assert.equal((await a.next('peer_joined')).peer.room, '大厅');

    for (const [from, to, me, you] of [[a, b, A, B], [b, a, B, A]]) {
      from.send({ type: 'rtc_offer', to: you, sdp: 'v=0\r\noffer' });
      assert.equal((await to.next('rtc_offer', m => m.from === me)).sdp, 'v=0\r\noffer');
      to.send({ type: 'rtc_answer', to: me, sdp: 'v=0\r\nanswer' });
      assert.equal((await from.next('rtc_answer', m => m.from === you)).sdp, 'v=0\r\nanswer');
      from.send({ type: 'rtc_ice', to: you, cands: [{ candidate: 'candidate:1', sdpMid: '0', sdpMLineIndex: 0 }] });
      assert.equal((await to.next('rtc_ice', m => m.from === me)).cands[0].candidate, 'candidate:1');
      from.send({ type: 'rtc_state', mic: true, speaking: true, sharing: false });
      assert.equal((await to.next('peer_rtc_state', m => m.peerId === me)).mic, true);
    }
    assert.equal(host.log.some(m => /^rtc_/.test(m.type)), false, 'what the guests arrange is between them');

    for (let i = 0; i < 30; i++) a.send({ type: 'rtc_offer', to: B, sdp: 'v=0\r\nburst-' + i });
    await until(() => b.log.filter(m => m.type === 'rtc_offer' && m.sdp.includes('burst-')).length === 30, 'the whole burst');
  } finally {
    for (const ws of open) ws.close();
    await relay.close();
  }
});
