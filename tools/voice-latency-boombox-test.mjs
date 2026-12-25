// Node only: low-delay voice (receivers, SDP, microphone, vocal chain), telling the hall music from the host's
// voice, and the opt-in 手持低音炮 (protocol, relay, 3D sound, hall stage hand-over, prop, wiring).
// Run: node --test tools/voice-latency-boombox-test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import { createRelayServer } from '../server/relay.mjs';

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const plain = v => JSON.parse(JSON.stringify(v));
const near = (a, b, slack = 1e-6) => assert.ok(Math.abs(a - b) <= slack, `${a} is not ${b}`);
const settle = () => new Promise(r => setTimeout(r, 10));
const context = (extra = {}) => {
  const env = vm.createContext({ console, URL, ...extra });
  env.window = env;
  return env;
};

// ---------------------------------------------------------------- fakes
function fakeAudio() {
  const made = [];
  const param = (value = 0) => ({ value, setTargetAtTime(v) { this.value = v; }, setValueAtTime(v) { this.value = v; },
    linearRampToValueAtTime() {}, cancelScheduledValues() {} });
  const node = (kind, extra = {}) => {
    const n = { kind, out: new Set(), connect(to) { this.out.add(to); }, disconnect() { this.out.clear(); }, start() {}, stop() {}, ...extra };
    made.push(n);
    return n;
  };
  const listener = Object.fromEntries(['positionX', 'positionY', 'positionZ', 'forwardX', 'forwardY', 'forwardZ', 'upX', 'upY', 'upZ'].map(k => [k, param()]));
  const ac = { state: 'running', currentTime: 0, sampleRate: 8000, destination: { kind: 'speakers' }, listener, resume: async () => {}, close: async () => {},
    createMediaStreamSource: stream => node('source', { stream }),
    createGain: () => node('gain', { gain: param(1) }),
    createBiquadFilter: () => node('biquad', { type: '', frequency: param(350), Q: param(1), gain: param(0) }),
    createPanner: () => node('panner', { positionX: param(), positionY: param(), positionZ: param() }),
    createDynamicsCompressor: () => node('compressor'),
    createAnalyser: () => node('analyser', { fftSize: 0, getFloatTimeDomainData: b => b.fill(0) }) };
  return { ac, made, of: kind => made.filter(n => n.kind === kind) };
}

const section = (mid, kind, msid, fmtp = 'minptime=10;useinbandfec=1') => [`m=${kind} 9 UDP/TLS/RTP/SAVPF 111`, `a=mid:${mid}`,
  ...(msid ? [`a=msid:${msid}`] : []), ...(kind === 'audio' ? ['a=rtpmap:111 opus/48000/2', `a=fmtp:111 ${fmtp}`] : [])].join('\r\n') + '\r\n';
const sdpOf = (...sections) => 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n' + sections.join('');
const fmtpOf = (sdp, mid) => {
  const part = sdp.split(/^(?=m=)/m).find(s => s.includes(`a=mid:${mid}\r\n`));
  return Object.fromEntries(/^a=fmtp:111 ([^\r\n]*)/m.exec(part)[1].split(';').map(p => p.split('=')));
};

function rtcHouse({ role = 'guest', refuse = '' } = {}) {
  const audio = fakeAudio(), sent = [], pcs = [], elements = [], music = [], ended = [], asked = [], contexts = [];
  class RTCPeerConnection {
    constructor() { this.signalingState = 'stable'; this.lines = []; this.remoteDescription = this.localDescription = null; pcs.push(this); }
    addTrack(track) {
      const sender = { track, bitrate: 0, getParameters: () => ({ encodings: [{}] }),
        setParameters: async p => { sender.bitrate = p.encodings[0].maxBitrate; }, replaceTrack: async t => { sender.track = t; } };
      this.lines.push({ mid: String(this.lines.length), sender });
      return sender;
    }
    removeTrack() {}
    getTransceivers() { return this.lines; }
    async setLocalDescription() {}
    async setRemoteDescription(d) { this.remoteDescription = d; }
    close() {}
  }
  class Audio { constructor() { this.srcObject = null; elements.push(this); } play() { return Promise.resolve(); } pause() {} }
  const micTrack = { id: 'mic-track', kind: 'audio', enabled: true, contentHint: '', stop() {}, addEventListener() {} };
  const env = context({ RTCPeerConnection, Audio, setTimeout, clearTimeout, setInterval: () => 1, clearInterval() {},
    AudioContext: function (options) { contexts.push(options); return audio.ac; },
    navigator: { mediaDevices: { getUserMedia: async wish => {
      asked.push(plain(wish.audio));
      if (refuse && asked.length === 1) throw Object.assign(new Error(refuse), { name: refuse });
      return { getAudioTracks: () => [micTrack], getTracks: () => [micTrack] };
    } } } });
  for (const f of ['net-protocol.js', 'rtc.js', 'spatial-voice.js']) vm.runInContext(read('arcade/' + f), env, { filename: f });
  const rtc = env.houseRtc;
  rtc.configure(null, { peerId: 'me', role, hostPeerId: role === 'guest' ? 'host' : '', send: m => { sent.push(plain(m)); },
    onRemoteMusic: (_id, s) => music.push(s), onRemoteMusicEnd: id => ended.push(id) });
  if (role === 'guest') rtc.setDataPeer('host', true);
  // A track arrives: `id` is what this browser calls the stream, which need not be the sender's name for it.
  const arrive = (id, mid, trackId = 'local-' + mid) => {
    const track = { id: trackId, kind: 'audio' }, stream = { id, getTracks: () => [track] };
    const receiver = { playoutDelayHint: undefined, jitterBufferTarget: undefined };
    pcs[0].ontrack({ track, receiver, transceiver: { mid }, streams: [stream] });
    return { stream, receiver };
  };
  const says = more => rtc.onPeerRtcState('host', { mic: false, speaking: false, sharing: false, radio: false, ...more });
  return { env, rtc, voice: env.houseSpatialVoice, audio, sent, pcs, elements, music, ended, asked, contexts, micTrack, arrive, says };
}
const MUSIC = { musicSharing: true, musicStreamId: 'house-music', musicTrackId: 'music-track' };

// ---------------------------------------------------------------- music is not a voice
test('music that arrives before rtc_state, under a rewritten id, is taken back from the host\'s voice', async () => {
  const h = rtcHouse();
  h.pcs[0].remoteDescription = { type: 'offer', sdp: sdpOf(section('0', 'audio', 'house-music music-track'), section('1', 'audio', 'host-mic mic-1')) };
  const tune = h.arrive('webkit-a', '0');
  await settle();
  assert.equal(h.voice.inspect('host') !== null, true, 'nobody has said yet what it is');
  h.says({ mic: true, ...MUSIC });                       // the mic is on as well: no guessing possible
  assert.deepEqual([h.music.length, h.music[0] === tune.stream], [1, true]);
  assert.equal(h.voice.inspect('host'), null, 'gone from the host\'s body');
  assert.equal(h.elements[0].srcObject, null);
  assert.deepEqual([tune.receiver.playoutDelayHint, tune.receiver.jitterBufferTarget], [null, null], 'the smooth buffer is back');

  const mic = h.arrive('webkit-b', '1');
  await settle();
  assert.equal(h.elements[0].srcObject, mic.stream);
  assert.equal(h.audio.of('source').filter(s => s.out.size && s.stream === tune.stream).every(s => [...s.out].every(n => n.kind === 'analyser')), true);
  assert.equal(h.music.length, 1);
  h.says({ mic: true });
  assert.deepEqual(h.ended, ['host']);
  assert.equal(h.elements[0].srcObject, mic.stream, 'the ended music never becomes a voice');
});

test('rtc_state first: the music goes straight to the hall, the voice stays a voice, in either order', async () => {
  for (const order of [['0', '1'], ['1', '0']]) {
    const h = rtcHouse();
    h.says({ mic: false, ...MUSIC });
    h.pcs[0].remoteDescription = { type: 'offer', sdp: sdpOf(section('0', 'audio', 'house-music music-track'), section('1', 'audio', 'host-mic mic-1')) };
    const got = Object.fromEntries(order.map(mid => [mid, h.arrive('webkit-' + mid, mid)]));
    await settle();
    assert.equal(h.music.at(-1), got['0'].stream);
    assert.equal(h.elements[0].srcObject, got['1'].stream);
    assert.deepEqual([got['0'].receiver.playoutDelayHint, got['0'].receiver.jitterBufferTarget], [undefined, undefined], 'music is left alone');
    assert.deepEqual([got['1'].receiver.playoutDelayHint, got['1'].receiver.jitterBufferTarget], [0, 0], 'voice is hurried');
  }
});

test('the published stream id alone is still enough, and a receiver that refuses 0 gets 20 ms', async () => {
  const h = rtcHouse();
  const tune = h.arrive('house-music', null);
  await settle();
  h.says(MUSIC);
  assert.equal(h.music[0], tune.stream);
  assert.equal(h.voice.inspect('host'), null);

  const g = rtcHouse(), track = { id: 't', kind: 'audio' };
  let hint;
  const receiver = { get playoutDelayHint() { return hint; }, set playoutDelayHint(v) { if (v === 0) throw new Error('RangeError'); hint = v; } };
  g.pcs[0].ontrack({ track, receiver, transceiver: { mid: '0' }, streams: [{ id: 's', getTracks: () => [track] }] });
  await settle();
  assert.equal(hint, 0.02);
  assert.equal('jitterBufferTarget' in receiver, false, 'nothing is invented');
});

// ---------------------------------------------------------------- SDP and microphone
test('offer: the microphone line is mono speech, only the music line is 256k stereo', async () => {
  const h = rtcHouse({ role: 'host' });
  h.rtc.syncPeers(['g1']);
  assert.equal(await h.rtc.setMic(true), true);
  const [pc] = h.pcs, offer = async () => { await pc.onnegotiationneeded(); return h.sent.filter(m => m.type === 'rtc_offer').at(-1).sdp; };
  pc.localDescription = { type: 'offer', sdp: sdpOf(section('0', 'audio', 'mic mic-track')) };
  assert.deepEqual(fmtpOf(await offer(), '0'), { minptime: '10', useinbandfec: '1', stereo: '0' });

  const track = { id: 'music-track', kind: 'audio', stop() {} };
  assert.equal(h.rtc.startMusicStream({ id: 'house-music', getAudioTracks: () => [track] }), true);
  pc.localDescription = { type: 'offer', sdp: sdpOf(section('0', 'audio', 'mic mic-track'), section('1', 'audio', 'house-music music-track')) };
  const sdp = await offer(), voice = fmtpOf(sdp, '0'), music = fmtpOf(sdp, '1');
  assert.deepEqual(voice, { minptime: '10', useinbandfec: '1', stereo: '0' });
  assert.deepEqual([music.stereo, music['sprop-stereo'], music.maxaveragebitrate, music.cbr], ['1', '1', '256000', '0']);
  assert.deepEqual(pc.lines.map(l => l.sender.bitrate), [48000, 256000]);
  const state = h.sent.filter(m => m.type === 'rtc_state').at(-1);
  assert.deepEqual([state.musicStreamId, state.musicTrackId, state.boombox], ['house-music', 'music-track', false]);
});

test('answer: a guest asks for stereo on the music and on the film\'s sound, not on the host\'s voice', async () => {
  const h = rtcHouse();
  h.says({ mic: true, sharing: true, ...MUSIC });
  const lines = msid => [section('0', 'audio', msid && 'host-mic a'), section('1', 'audio', msid && 'house-music music-track'),
    section('2', 'video', msid && 'film v'), section('3', 'audio', msid && 'film w')];
  h.pcs[0].localDescription = { type: 'answer', sdp: sdpOf(...lines(false)) };
  await h.rtc.onOffer('host', sdpOf(...lines(true)));
  const { sdp } = h.sent.find(m => m.type === 'rtc_answer');
  assert.deepEqual(['0', '1', '3'].map(mid => fmtpOf(sdp, mid).stereo), ['0', '1', '1']);
  assert.equal(fmtpOf(sdp, '0').maxaveragebitrate, undefined);
});

test('microphone: one channel and short blocks, the old wishes if those are refused, no second question after a no', async () => {
  const h = rtcHouse({ role: 'host' });
  assert.equal(await h.rtc.setMic(true), true);
  assert.deepEqual(h.asked, [{ echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1, latency: 0.01 }]);
  assert.equal(h.micTrack.contentHint, 'speech');
  assert.equal(h.contexts[0].latencyHint, 'interactive');
  const picky = rtcHouse({ role: 'host', refuse: 'OverconstrainedError' });
  assert.equal(await picky.rtc.setMic(true), true);
  assert.deepEqual(picky.asked[1], { echoCancellation: true, noiseSuppression: true, autoGainControl: true });
  const denied = rtcHouse({ role: 'host', refuse: 'NotAllowedError' });
  assert.equal(await denied.rtc.setMic(true), false);
  assert.equal(denied.asked.length, 1);
});

// ---------------------------------------------------------------- 3D sound
function soundHouse() {
  const audio = fakeAudio(), poses = new Map();
  const env = context({ kid: { x: 0, z: 0, seated: null }, currentRoomName: () => '大厅', houseRtc: { getAudioContext: () => audio.ac },
    houseAvatars: { voicePose: id => poses.get(id) || null },
    houseWings: { roomOrigin: n => ({ 大厅: { x: 0, y: 0, z: 0 }, 游戏室: { x: -27, y: 0, z: -3.5 } })[n] || null, doorOpenFactor: () => 0 } });
  vm.runInContext(read('arcade/net-protocol.js'), env);
  vm.runInContext(read('arcade/spatial-voice.js'), env);
  return { V: env.houseSpatialVoice, poses, ...audio };
}

test('voice chain: a little warmth and a clean gain, no compressor', () => {
  const h = soundHouse();
  h.poses.set('p', { room: '大厅', sub: -1, x: 1, y: 0, z: 0 });
  assert.equal(h.V.attach('p', {}, {}), true);
  assert.equal(h.of('compressor').length, 0);
  const shelf = h.of('biquad').find(b => b.type === 'lowshelf');
  assert.deepEqual([shelf.frequency.value, shelf.gain.value], [180, 1.5]);
  assert.equal([...shelf.out][0].gain.value, 1.05);
});

test('手持低音炮: a warm source at the host\'s side, never above 0.6, softer with distance and walls, silent in private', () => {
  const h = soundHouse(), stream = {}, at = (x, room = '大厅') => { h.poses.set('host', { room, sub: -1, x, y: 0, z: 0 }); h.V.update(0.04); return h.V.inspectBoombox().output; };
  h.poses.set('host', { room: '大厅', sub: -1, x: 1, y: 0, z: 0 });
  assert.equal(h.V.attachBoombox('host', stream, 1), true);
  assert.equal(h.V.inspect('host'), null, 'not a voice');
  const bass = h.of('biquad').find(b => b.type === 'peaking');
  assert.deepEqual([bass.frequency.value, bass.gain.value], [120, 2]);
  const [panner] = h.of('panner');
  assert.equal(panner.panningModel, 'HRTF');
  near(at(1), 0.6);
  assert.equal(panner.positionX.value, 1);
  let last = 0.6;
  for (let x = 3; x <= 29; x += 2) { const now = at(x); assert.ok(now < last, `falls at ${x} m`); last = now; }
  assert.equal(panner.positionX.value, 29, 'it follows the host');
  assert.equal(at(31), 0);
  assert.equal(at(0, ''), 0);
  assert.equal(at(0, '日记室'), 0);
  assert.ok(at(26, '游戏室') < 0.6 * 0.37, 'behind a shut door');
  h.V.setBoomboxVolume(0.5);
  near(at(1), 0.3);
  const [out] = [...panner.out];
  assert.equal(h.V.detachBoombox(), true);
  assert.equal(h.V.inspectBoombox(), null);
  assert.equal(out.out.size, 0);
});

// ---------------------------------------------------------------- hall stage or the host's hands
test('guest routing: the hall by default, the host while carried, the hall again afterwards; never both', () => {
  const handles = [], carried = [], stream = { id: 'm' };
  let holding = false;
  const env = context({ scene: '大厅', setTimeout: fn => { fn(); return 1; }, clearTimeout() {},
    houseAudioStage: { setRoom() {}, onChange: () => () => {}, getState: () => ({}), webStatus: () => ({}), setWebSource() {},
      attachStream: (s, room) => { const h = { s, room, volume: 1, on: true, setVolume(v) { h.volume = v; }, detach() { h.on = false; } }; handles.push(h); return h; } },
    houseSpatialVoice: { attachBoombox: (id, s, v) => { holding = true; carried.push([id, s === stream, v]); return true; },
      detachBoombox: () => { holding = false; }, boomboxLive: () => holding } });
  vm.runInContext(read('arcade/stereo.js'), env);
  const S = env.houseStereo;
  S.attachRemoteStream(stream);
  assert.deepEqual([handles.length, handles[0].room, handles[0].volume, carried.length], [1, 'hall', 0.85, 0]);
  assert.equal(S.jukeboxState().boombox, false);

  assert.equal(S.setHostBoombox('host'), true);
  assert.deepEqual([handles[0].on, handles[0].volume, holding], [false, 0, true]);
  assert.deepEqual(carried.at(-1), ['host', true, 0.85]);
  assert.deepEqual([S.jukeboxState().boombox, S.jukeboxState().staged], [true, false]);
  S.setJukeboxVolume(0.4);
  assert.deepEqual(carried.at(-1), ['host', true, 0.4]);
  assert.equal(handles.length, 1);

  assert.equal(S.setHostBoombox(''), true);
  assert.deepEqual([holding, handles.length, handles[1].on, handles[1].volume], [false, 2, true, 0.4]);
  assert.equal(S.setHostBoombox(''), false, 'nothing changed');
  S.setHostBoombox('host');
  S.attachRemoteStream(null);
  assert.deepEqual([holding, S.jukeboxState().listening], [false, false], 'the broadcast ended in the host\'s hands');
});

test('rtc: boombox is the host\'s choice, off by default, published only with music, and forgotten with the room', () => {
  const h = rtcHouse({ role: 'host' }), last = () => h.sent.filter(m => m.type === 'rtc_state').at(-1);
  assert.equal(h.rtc.state().boombox, false);
  h.rtc.setBoombox(true);
  assert.ok(!last()?.boombox, 'no music, nothing to carry');
  h.rtc.startMusicStream({ id: 'house-music', getAudioTracks: () => [{ id: 'music-track', kind: 'audio' }] });
  assert.equal(last().boombox, true);
  h.rtc.setBoombox(false);
  assert.deepEqual([last().boombox, last().musicSharing], [false, true]);
  h.rtc.setBoombox(true);
  h.rtc.reset();
  assert.equal(h.rtc.state().boombox, false);

  const g = rtcHouse();
  assert.equal(g.rtc.setBoombox(true), false, 'not a guest\'s to switch');
  g.says({ ...MUSIC, boombox: true });
  assert.equal(g.rtc.state().remotePeers[0].boombox, true);
  g.says(MUSIC);
  assert.equal(g.rtc.state().remotePeers[0].boombox, false);
});

// ---------------------------------------------------------------- protocol and relay
test('protocol: boombox and musicTrackId are optional, sanitized, and need music', () => {
  const env = context();
  vm.runInContext(read('arcade/net-protocol.js'), env);
  const check = more => env.houseNetProtocol.validateClientMessage({ v: 1, type: 'rtc_state', mic: false, speaking: false, sharing: false, ...more }).msg;
  assert.deepEqual([check().boombox, check().musicTrackId], [false, '']);
  assert.deepEqual([check({ ...MUSIC, boombox: true }).boombox, check(MUSIC).musicTrackId], [true, 'music-track']);
  for (const boombox of [1, 'yes', null, {}]) assert.equal(check({ ...MUSIC, boombox }).boombox, false);
  assert.equal(check({ boombox: true }).boombox, false);
  assert.equal(check({ ...MUSIC, musicTrackId: 'bad id!' }).musicTrackId, '');
});

test('relay: the host\'s boombox reaches friends and latecomers; a guest cannot claim one', async () => {
  const relay = createRelayServer({ port: 0, heartbeatMs: 0, joinTimeoutMs: 0 }), { port } = await relay.start(), open = [];
  const client = async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`), log = [];
    ws.addEventListener('message', e => log.push(JSON.parse(String(e.data))));
    await new Promise((ok, no) => { ws.addEventListener('open', ok, { once: true }); ws.addEventListener('error', no, { once: true }); });
    open.push(ws);
    return { send: m => ws.send(JSON.stringify({ v: 1, ...m })), until: async (type, ok = () => true) => {
      for (let i = 0; i < 300; i++) { const at = log.findIndex(m => m.type === type && ok(m)); if (at >= 0) return log.splice(at, 1)[0]; await new Promise(r => setTimeout(r, 10)); }
      throw new Error('timed out: ' + type);
    } };
  };
  try {
    const host = await client();
    host.send({ type: 'create_room', name: '房主', shirt: '#e52521' });
    const room = await host.until('room_created');
    const join = async name => {
      const guest = await client();
      guest.send({ type: 'knock', roomId: room.roomId, inviteCode: room.inviteCode, name, shirt: '#3b82f6' });
      host.send({ type: 'admit', knockId: (await host.until('knock_request')).knockId });
      return { guest, welcome: await guest.until('welcome') };
    };
    const state = { type: 'rtc_state', mic: false, speaking: false, sharing: false, radio: false, ...MUSIC };
    const { guest } = await join('甲');
    host.send(state);
    assert.equal((await guest.until('peer_rtc_state')).boombox, false);
    host.send({ ...state, boombox: true });
    const on = await guest.until('peer_rtc_state');
    assert.deepEqual([on.boombox, on.musicTrackId], [true, 'music-track']);
    const late = (await join('乙')).welcome.peers.find(p => p.role === 'host');
    assert.deepEqual([late.boombox, late.musicStreamId], [true, 'house-music']);
    guest.send({ ...state, boombox: true });
    const claimed = await host.until('peer_rtc_state');
    assert.deepEqual([claimed.boombox, claimed.musicSharing, claimed.musicTrackId], [false, false, '']);
  } finally {
    for (const ws of open) ws.close();
    await relay.close();
  }
});

// ---------------------------------------------------------------- prop and wiring
test('avatars: the boombox is in the host\'s hand only while it is on, standing or crouching', () => {
  const colors = [], env = context({ CUBE: 'cube', draw: (_m, _model, color) => colors.push(color), chain: (...m) => m, translate: () => 0, rotX: () => 0,
    rotY: () => 0, scale: () => 0, rgb: c => c, drawKidRig: () => colors.push('rig') });
  vm.runInContext(read('arcade/net-protocol.js'), env);
  vm.runInContext(read('arcade/avatars.js'), env);
  const A = env.houseAvatars, brass = () => { colors.length = 0; A.draw(0.016, '大厅'); return colors.filter(c => c === '#c9983f').length; };
  A.upsertPeer({ peerId: 'h', role: 'host', room: '大厅', x: 0, z: 0 });
  assert.equal(brass(), 0);
  A.setPeerRtc('h', { mic: false, boombox: true });
  assert.equal(brass(), 4);
  A.applyPresence({ peerId: 'h', room: '大厅', x: 0, z: 0, ps: 1 });
  assert.equal(brass(), 4);
  assert.ok(colors.includes('rig'));
  A.setPeerRtc('h', { mic: false, boombox: false });
  assert.equal(brass(), 0);
});

test('wiring: the toggle is in the deck and in the online panel, and net.js passes the state both ways', () => {
  const net = read('arcade/net.js'), stereo = read('arcade/stereo.js');
  assert.match(stereo, /'🔊 手持低音炮'/);
  assert.match(net, /🔊 手持低音炮/);
  assert.match(net, /setBoombox, isBoombox,/);
  assert.equal(net.match(/boombox: (?:p|msg)\.boombox === true/g).length, 2, 'on entering and on every change');
});
