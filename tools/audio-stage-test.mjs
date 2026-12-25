// The house's acoustic stage (arcade/audio-stage.js), its hall record deck, and how both are wired in.
// The Web Audio graph is a mock that keeps every node and connection, so the tests can follow the signal.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = rel => readFileSync(join(root, rel), 'utf8');
const plain = v => JSON.parse(JSON.stringify(v));
const near = (a, b, tolerance = 1e-5) => assert.ok(Math.abs(a - b) <= tolerance, `${a} is not ${b}`);
const tick = () => new Promise(done => setImmediate(done));

class Param {
  constructor(value = 0) { this.value = value; }
  setTargetAtTime(value, at, tau) { this.value = value; this.tau = tau; }
}
class AudioNodeMock {
  constructor(ctx, kind, fields = {}) { Object.assign(this, { kind, outs: [] }, fields); ctx.nodes.push(this); }
  connect(to, out = 0, input = 0) { this.outs.push({ to, out, input }); return to; }
  disconnect(to) { this.outs = this.outs.filter(o => o.to !== to); }
}
class AudioContextMock {
  constructor(log) {
    Object.assign(this, { nodes: [], state: log.state, currentTime: 0, sampleRate: 48000, wave: 0, byte: 0, on: {}, log });
    this.destination = new AudioNodeMock(this, 'destination');
    this.listener = Object.fromEntries(['positionX', 'positionY', 'positionZ', 'forwardX', 'forwardY', 'forwardZ', 'upX', 'upY', 'upZ'].map(k => [k, new Param()]));
  }
  addEventListener(type, fn) { this.on[type] = fn; }
  resume() { return new Promise(() => {}); }             // a locked browser: running only when the test says so
  run() { this.state = 'running'; this.on.statechange?.(); }
  createGain() { return new AudioNodeMock(this, 'gain', { gain: new Param(1) }); }
  createBiquadFilter() { return new AudioNodeMock(this, 'biquad', { type: 'lowpass', frequency: new Param(350), Q: new Param(1), gain: new Param() }); }
  createPanner() { return new AudioNodeMock(this, 'panner', { positionX: new Param(), positionY: new Param(), positionZ: new Param() }); }
  createDelay() { return new AudioNodeMock(this, 'delay', { delayTime: new Param() }); }
  createWaveShaper() { return new AudioNodeMock(this, 'shaper', { curve: null, oversample: 'none' }); }
  createBufferSource() {
    return new AudioNodeMock(this, 'burst', { buffer: null, onended: null, started: null, stopped: null,
      start(at) { this.started = at; }, stop(at) { this.stopped = at; } });
  }
  createConvolver() { return new AudioNodeMock(this, 'convolver', { buffer: null }); }
  createChannelMerger(count) { return new AudioNodeMock(this, 'merger', { count }); }
  createChannelSplitter(count) {
    const node = new AudioNodeMock(this, 'splitter', { count });
    // As in the specification: fixed to 'discrete', anything else throws.
    Object.defineProperty(node, 'channelInterpretation', { get: () => 'discrete', set: v => { if (v !== 'discrete') throw new Error('InvalidStateError'); } });
    return node;
  }
  createDynamicsCompressor() {
    return new AudioNodeMock(this, 'compressor', { threshold: new Param(-24), ratio: new Param(12), knee: new Param(30), attack: new Param(0.003), release: new Param(0.25) });
  }
  createAnalyser() {
    const ctx = this;
    return new AudioNodeMock(this, 'analyser', { fftSize: 256, frequencyBinCount: 128,
      getFloatTimeDomainData: out => out.fill(ctx.wave), getByteFrequencyData: out => out.fill(ctx.byte) });
  }
  createBuffer(channels, length, sampleRate) {
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    return { numberOfChannels: channels, length, sampleRate, getChannelData: c => data[c] };
  }
  createMediaElementSource(el) {
    this.log.captures++;
    if (this.log.taken.has(el)) throw new Error('InvalidStateError');       // once per element, for ever
    this.log.taken.add(el);
    return new AudioNodeMock(this, 'source', { el, channelCount: 2 });
  }
  all(kind) { return this.nodes.filter(n => n.kind === kind); }
}

const media = (extra = {}) => ({ paused: false, on: {}, addEventListener(t, fn) { (this.on[t] ||= []).push(fn); },
  fire(t) { for (const fn of this.on[t] || []) fn({ target: this }); }, ...extra });

function load({ files = ['arcade/audio-stage.js'], state = 'running', store = {}, globals = {} } = {}) {
  const log = { contexts: [], captures: 0, taken: new Set(), state };
  const window = {
    AudioContext: function () { const c = new AudioContextMock(log); log.contexts.push(c); return c; },
    localStorage: { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); } },
  };
  const ctx = vm.createContext({ window, console, ...globals });
  for (const rel of files) vm.runInContext(read(rel), ctx, { filename: rel });
  return { ctx, window, log, store, stage: window.houseAudioStage, get audio() { return log.contexts[0]; } };
}

// Everything the signal reaches from a node. With `open`, a gain of 0 stops it.
function reach(from, open = false) {
  const seen = new Set(), todo = [from];
  while (todo.length) {
    const node = todo.pop();
    if (seen.has(node) || open && node.kind === 'gain' && node.gain.value === 0) continue;
    seen.add(node);
    for (const { to } of node.outs) todo.push(to);
  }
  return seen;
}
// The nodes the sound really passes on its way from the source to the output.
function audible(audio) {
  const [source] = audio.all('source');
  return [...reach(source, true)].filter(n => reach(n, true).has(audio.destination));
}
const spot = p => [p.positionX.value, p.positionY.value, p.positionZ.value];

test('1. Bare-VM safe: loading and reading touch no AudioContext, storage, timer or DOM; the API is frozen', () => {
  let touched = 0;
  const window = {};
  for (const key of ['AudioContext', 'webkitAudioContext', 'localStorage', 'document']) Object.defineProperty(window, key, { get() { touched++; } });
  const ctx = vm.createContext({ window });
  vm.runInContext(read('arcade/audio-stage.js'), ctx);
  const S = window.houseAudioStage;
  assert.equal(Object.isFrozen(S), true);
  for (const name of ['attachMedia', 'getInput', 'tap', 'setRoom', 'setMode', 'setPreset', 'getState', 'onChange', 'updateListener', 'getSpectrum', 'getChannelLevels', 'getContext',
    'setWebSource', 'setWebTap', 'webStatus', 'watchLevels', 'onNativeTap', 'setDevice', 'setDepth','runChannelSweep', 'stopChannelSweep'])
    assert.equal(typeof S[name], 'function', name);
  assert.deepEqual(plain(S.MODES), ['headphones', 'speakers', 'bypass']);
  assert.deepEqual(plain(S.PRESETS).sort(), ['cinema', 'hifi', 'night', 'studio', 'vocal']);
  S.updateListener(new Float32Array(16), '影院');
  assert.equal(S.getContext(), null);
  assert.equal(S.getSpectrum(new Float32Array(16)), false);
  assert.deepEqual(plain(S.getChannelLevels()), { L: 0, C: 0, R: 0, LFE: 0, Ls: 0, Rs: 0, Lb: 0, Rb: 0, Top: 0 });
  assert.equal(touched, 0);

  const none = vm.createContext({});                     // not even a window
  vm.runInContext(read('arcade/audio-stage.js'), none);
  assert.equal(vm.runInContext("houseAudioStage.attachMedia({}, 'cinema')", none), false, 'no Web Audio: the element plays as before');
  assert.equal(vm.runInContext("houseAudioStage.getInput('hall')", none), null);
  assert.doesNotMatch(read('arcade/audio-stage.js'), /innerHTML|\beval\s*\(|setInterval|setTimeout|fetch\s*\(/);
});

const DIRECTED = ['L', 'R', 'C', 'Ls', 'Rs', 'Lb', 'Rb', 'Tfl', 'Tfr', 'Trl', 'Trr'];      // 7.1.4 without its sub

test('2. Cinema: 7.1.4 with eleven HRTF speakers, a sub without a panner, two rooms and a limiter; an element is captured once', () => {
  const H = load(), video = media();
  assert.equal(H.stage.attachMedia(video, 'cinema'), true);
  const { audio } = H, L = H.stage.LAYOUT.cinema, panners = audio.all('panner');
  assert.equal(panners.length, 11);
  assert.ok(panners.every(p => p.panningModel === 'HRTF'));
  assert.deepEqual(panners.map(spot).map(String).sort(), DIRECTED.map(k => String([...L[k]])).sort());
  assert.deepEqual([plain(L.Lb), plain(L.Rb)], [[-3.4, 2.55, 5.55], [3.4, 2.55, 5.55]]);
  assert.deepEqual(['Tfl', 'Tfr', 'Trl', 'Trr'].map(k => plain(L[k])), [[-4.1, 4.75, -1.6], [4.1, 4.75, -1.6], [-4.1, 4.75, 2], [4.1, 4.75, 2]]);
  const late = Object.fromEntries(audio.all('delay').flatMap(d => {      // which speaker each delay line feeds
    const [p] = [...reach(d)].filter(n => n.kind === 'panner');
    return p ? [[DIRECTED.find(k => String([...L[k]]) === String(spot(p))), d.delayTime.value]] : [];     // the walls' two feed none
  }));
  assert.deepEqual(late, { Ls: 0.011, Rs: 0.014, Lb: 0.019, Rb: 0.023, Tfl: 0.015, Tfr: 0.018, Trl: 0.021, Trr: 0.024 });
  assert.equal(audio.all('convolver').length, 2, 'the theatre and the control room');
  for (const room of audio.all('convolver')) {
    assert.equal(room.buffer.numberOfChannels, 2);
    for (const c of [0, 1]) assert.ok(room.buffer.getChannelData(c).every(Number.isFinite) && room.buffer.getChannelData(c).some(v => v !== 0), 'a finite, sounding room');
  }
  const ceiling = audio.all('shaper').find(s => s.outs.some(o => o.to === audio.destination));
  const limiter = audio.all('compressor').find(c => ![...reach(c)].some(n => n !== c && n.kind === 'compressor'));
  assert.ok(ceiling && limiter && limiter.ratio.value >= 6 && limiter.threshold.value < 0, 'the limiter comes last, and the ceiling after it');
  assert.equal(limiter.outs[0].to.outs[0].to, ceiling);
  const low = audio.all('biquad').find(b => b.type === 'lowpass' && b.frequency.value === 80);
  assert.ok(low && ![...reach(low)].some(n => n.kind === 'panner'), 'bass has no direction');

  assert.equal(H.stage.attachMedia(video, 'cinema'), true);
  assert.equal(H.log.captures, 1, 'idempotent');
  assert.equal(H.stage.attachMedia(video, 'hall'), true);
  assert.equal(H.log.captures, 1, 'moving rooms re-plugs the same source');
  assert.equal(audio.all('source')[0].outs.length, 1);
  assert.equal(audio.all('panner').length, 19, 'the hall adds its stage, its console and four gallery speakers');
  assert.equal(H.log.contexts.length, 1, 'one context for the whole house');
});

test('3. Modes: bypass is a bare wire, loudspeakers have no HRTF or reverb, headphones have both', () => {
  const H = load();
  H.stage.attachMedia(media(), 'cinema');
  const kinds = () => new Set(audible(H.audio).map(n => n.kind));
  assert.equal(H.stage.getState().mode, 'headphones');
  assert.ok(kinds().has('panner') && kinds().has('convolver'));
  assert.equal(audible(H.audio).filter(n => n.kind === 'panner').length, 11);

  assert.equal(H.stage.setMode('speakers'), true);
  assert.ok(kinds().has('merger') && !kinds().has('panner') && !kinds().has('convolver'));

  H.stage.setMode('bypass');
  const wire = audible(H.audio);
  assert.deepEqual([...kinds()].sort(), ['destination', 'gain', 'source']);
  assert.ok(wire.filter(n => n.kind === 'gain').every(n => n.gain.value === 1), 'gain exactly 1');

  H.stage.setMode('headphones'); H.stage.setPreset('night');
  const comp = H.audio.all('compressor').find(c => c.threshold.value === -18);
  assert.ok(comp && comp.ratio.value === 4.5, 'night compression');
  near(comp.outs[0].to.gain.value, 10 ** (-3.5 / 20));   // the compressor's own make-up gain is held back
  assert.equal(H.stage.setMode('loud'), false);
  assert.equal(H.stage.setPreset('loud'), false);
  assert.deepEqual([H.stage.getState().mode, H.stage.getState().preset], ['headphones', 'night']);
});

test('4. Settings are remembered, junk is ignored, and choosing them starts no audio; listeners hear changes', () => {
  const store = {}, A = load({ store }), heard = [];
  const off = A.stage.onChange(s => heard.push(s.mode));
  A.stage.setMode('speakers'); off(); A.stage.setPreset('vocal');
  assert.deepEqual(heard, ['speakers']);
  assert.equal(A.log.contexts.length, 0);
  const B = load({ store });
  assert.deepEqual([B.stage.getState().mode, B.stage.getState().preset], ['speakers', 'vocal']);
  const C = load({ store: { 'house-audio-stage.v1': '{"mode":"x","preset":7' } });
  assert.deepEqual([C.stage.getState().mode, C.stage.getState().preset], ['headphones', 'cinema']);
  C.stage.setRoom('hall');
  assert.equal(C.stage.getState().preset, 'hifi', 'each room has its own voice until one is chosen');
});

test('5. The listener follows the camera view, never with a NaN, and hears an even picture from another room', () => {
  const H = load(), a = 0.7, eye = [3, 1.9, 2];
  const right = [Math.cos(a), 0, Math.sin(a)], up = [0, 1, 0], back = [-Math.sin(a), 0, Math.cos(a)];
  const dot = v => v[0] * eye[0] + v[1] * eye[1] + v[2] * eye[2];
  const view = new Float32Array(16);
  [right, up, back].forEach((row, r) => { row.forEach((v, c) => { view[c * 4 + r] = v; }); view[12 + r] = -dot(row); });
  view[15] = 1;
  H.stage.attachMedia(media(), 'cinema');
  const l = H.audio.listener, now = () => ['positionX', 'positionY', 'positionZ', 'forwardX', 'forwardY', 'forwardZ', 'upX', 'upY', 'upZ'].map(k => l[k].value);
  const at = (t, v, room = '影院') => { H.audio.currentTime = t; H.stage.updateListener(v, room); };
  at(1, view);
  [...eye, ...back.map(v => -v), ...up].forEach((v, i) => near(now()[i], v));
  const before = now();
  at(2, new Float32Array(16).fill(NaN));
  at(3, new Float32Array(16));
  at(4, null);
  assert.deepEqual(now(), before, 'a broken matrix moves nothing');
  at(5, view, '大厅');
  assert.deepEqual(now().slice(0, 3), [0, 1.9, 1.5]);
  assert.deepEqual(now().slice(3).map(v => v + 0), [0, 0, -1, 0, 1, 0]);
  at(5.01, view);
  assert.deepEqual(now().slice(0, 3), [0, 1.9, 1.5], 'at most one move per 30 ms');
  H.audio.state = 'suspended';
  at(6, view);
  assert.deepEqual(now().slice(0, 3), [0, 1.9, 1.5], 'asleep: untouched');
});

test('6. A real 5.1 track: found by its sound, channel n goes to speaker n, and the next film starts as stereo', () => {
  const H = load(), video = media(), view = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -1.9, -2, 1]);
  H.stage.attachMedia(video, 'cinema');
  const { audio } = H, L = H.stage.LAYOUT.cinema, six = audio.all('splitter').find(s => s.count === 6);
  assert.equal(six.channelInterpretation, 'discrete');
  const gates = six.outs.filter(o => six.outs.filter(p => p.to === o.to).length === 1);     // the probe takes three channels
  assert.deepEqual(gates.map(g => g.out), [0, 1, 2, 3, 4, 5]);
  assert.ok(gates.every(g => g.to.gain.value === 0), 'closed for stereo');
  audio.currentTime = 1; H.stage.updateListener(view, '影院');
  assert.equal(H.stage.getState().channels, 2);
  audio.wave = 0.1; audio.currentTime = 2; H.stage.updateListener(view, '影院');
  assert.equal(H.stage.getState().channels, 6);
  assert.ok(gates.every(g => g.to.gain.value === 1));
  ['L', 'R', 'C', 'LFE', 'Ls', 'Rs'].forEach((id, i) => {
    const heard = [...reach(gates[i].to)].filter(n => n.kind === 'panner').map(spot);
    assert.deepEqual(heard, id === 'LFE' ? [] : [[...L[id]]], id);
  });
  assert.ok(H.stage.getChannelLevels().Ls > 0);
  audio.wave = 0; video.fire('emptied');
  assert.equal(H.stage.getState().channels, 2);
  assert.ok(gates.every(g => g.to.gain.value === 0));
});

test('7. A sleeping context captures nothing (a captured element would be silent); a refused element plays by itself', () => {
  const H = load({ state: 'suspended' }), video = media(), stopped = media();
  assert.equal(H.stage.attachMedia(video, 'cinema'), true);
  H.stage.attachMedia(stopped, 'cinema');
  assert.equal(H.log.captures, 0);
  assert.equal(H.stage.tap(video), null);
  stopped.paused = true;
  H.audio.run();
  assert.equal(H.log.captures, 1, 'bound once it runs, and only what still plays');
  assert.equal(H.stage.tap(video).source, H.audio.all('source')[0], 'rtc.js can branch off for a film share');
  assert.equal(H.stage.tap(video).ctx, H.audio);

  const taken = media();
  H.log.taken.add(taken);                                // someone else has it
  assert.equal(H.stage.attachMedia(taken, 'cinema'), false);
  const tries = H.log.captures;
  assert.equal(H.stage.attachMedia(taken, 'cinema'), false);
  assert.equal(H.log.captures, tries, 'not asked twice');
});

test('8. Meters: sixteen bands inside 0..1, and false in silence', () => {
  const H = load(), out = new Float32Array(16);
  assert.ok(H.stage.getInput('hall'));
  assert.equal(H.audio.all('panner').length, 8, 'the hall is two fixed pairs and four gallery speakers');
  assert.equal(H.stage.getSpectrum(out), false);
  H.audio.byte = 200;
  assert.equal(H.stage.getSpectrum(out), true);
  assert.ok(out.every(v => v > 0.5 && v <= 1));
  H.audio.byte = 255;
  H.stage.getSpectrum(out);
  assert.ok(out.every(v => v <= 1));
});

// ------------------------------------------------------------ the hall's own records
class El {
  constructor(tag) {
    Object.assign(this, { tagName: tag.toUpperCase(), children: [], parent: null, style: {}, attrs: {}, on: {}, className: '', hidden: false, disabled: false, value: '', text: '' });
    const names = () => this.className.split(' ').filter(Boolean);
    this.classList = { contains: c => names().includes(c), add: c => { if (!names().includes(c)) this.className = [...names(), c].join(' '); },
      remove: c => { this.className = names().filter(n => n !== c).join(' '); }, toggle: (c, on) => (on ? this.classList.add(c) : this.classList.remove(c)) };
  }
  get textContent() { return this.text + this.children.map(c => c.textContent).join(''); }
  set textContent(v) { this.children = []; this.text = String(v); }
  get isConnected() { return this.top || !!this.parent?.isConnected; }
  appendChild(c) { c.parent = this; this.children.push(c); return c; }
  replaceChildren() { for (const c of this.children) c.parent = null; this.children = []; this.text = ''; }
  setAttribute(k, v) { this.attrs[k] = v; }
  addEventListener(t, fn) { (this.on[t] ||= new Set()).add(fn); }
  removeEventListener(t, fn) { this.on[t]?.delete(fn); }
  fire(t, extra) { for (const fn of [...(this.on[t] || [])]) fn({ target: this, preventDefault() {}, ...extra }); }
  all() { return this.children.flatMap(c => [c, ...c.all()]); }
  button(text) { return this.all().find(e => e.tagName === 'BUTTON' && e.textContent.includes(text)); }
}
function hall() {
  const players = [], revoked = [], plays = [], desk = new El('dialog');
  Object.assign(desk, { top: true, open: false, showModal() { desk.open = true; }, close() { desk.open = false; desk.fire('close'); } });
  class Audio {
    constructor() { Object.assign(this, media(), { paused: true, src: '', loop: false, volume: 1, duration: NaN, currentTime: 0 }); players.push(this); }
    play() { this.paused = false; return new Promise((resolve, reject) => plays.push({ src: this.src, resolve, reject })); }
    pause() { this.paused = true; }
  }
  const H = load({ files: ['arcade/audio-stage.js', 'arcade/stereo.js'], globals: {
    Audio, desk, setInterval: () => 1, clearInterval() {}, setTimeout: () => 0,
    URL: { createObjectURL: f => 'blob:' + f.name, revokeObjectURL: u => revoked.push(u) },
    document: { createElement: t => new El(t), addEventListener() {}, getElementById: () => null },
  } });
  return Object.assign(H, { S: H.window.houseStereo, players, revoked, plays, desk });
}
const file = (name, type = '', bytes = new Uint8Array(0)) => ({ name, type, size: bytes.length,
  slice: (from, to) => ({ arrayBuffer: async () => bytes.slice(from, to).buffer }) });

test('9. Local library: honest format badges and song names from file names', () => {
  const { S } = hall(), format = (...a) => plain(S.trackFormat(...a));
  assert.deepEqual(format('a.FLAC'), { format: 'FLAC 无损', lossless: true });
  assert.deepEqual(format('a.wav'), { format: 'WAV 无损', lossless: true });
  assert.deepEqual(format('a.aiff'), { format: 'AIFF 无损', lossless: true });
  assert.deepEqual(format('a.m4a', 'audio/mp4'), { format: 'ALAC/M4A', lossless: false }, 'unknown until its header is read');
  assert.deepEqual(format('a.mp3'), { format: 'MP3', lossless: false });
  assert.deepEqual(format('a.ogg'), { format: 'OGG', lossless: false });
  assert.deepEqual(format('noname', 'audio/x-flac'), { format: 'FLAC 无损', lossless: true });
  assert.equal(format('notes.txt', 'text/plain'), null);
  assert.equal(format('film.mp4', 'video/mp4'), null);
  assert.deepEqual(plain(S.trackNames('03. 周杰伦 - 晴天.flac')), { artist: '周杰伦', name: '晴天' });
  assert.deepEqual(plain(S.trackNames('Aria.wav')), { artist: '', name: 'Aria' });
});

test('10. Local library: plays through the hall stage, goes on by itself, and a replaced song cannot stop the new one', async () => {
  const { S, stage, log, players, plays } = hall();
  assert.equal(S.importFiles([file('A - One.flac'), file('readme.txt'), file('Two.mp3')]), 2);
  assert.deepEqual(plain(S.playlist()).map(t => [t.name, t.artist, t.format]), [['One', 'A', 'FLAC 无损'], ['Two', '', 'MP3']]);
  const [el] = players;
  assert.deepEqual([el.src, el.loop, S.isPlaying(), stage.getState().room], ['blob:A - One.flac', false, true, 'hall']);
  el.fire('ended');
  assert.equal(el.src, 'blob:Two.mp3');
  plays[0].reject(Object.assign(new Error(), { name: 'AbortError' }));
  await tick();
  assert.equal(S.isPlaying(), true);
  el.fire('ended');
  assert.equal(el.src, 'blob:A - One.flac', 'round again');
  assert.deepEqual([players.length, log.captures], [1, 1], 'one element, captured once');
  S.pauseLocal();
  assert.deepEqual([S.isPlaying(), el.paused], [false, true]);
});

test('11. An .m4a earns the lossless badge only from its own header', async () => {
  const header = codec => { const b = new Uint8Array(64), put = (s, at) => [...s].forEach((c, i) => { b[at + i] = c.charCodeAt(0); }); put('stsd', 20); put(codec, 36); return b; };
  const { S } = hall();
  S.importFiles([file('x.m4a', '', header('alac')), file('y.m4a', '', header('mp4a')), file('z.m4a')]);
  await tick(); await tick();
  assert.deepEqual(plain(S.playlist()).map(t => [t.format, t.lossless]), [['ALAC 无损', true], ['AAC', false], ['ALAC/M4A', false]]);
});

test('12. The deck: acoustic strip, dropped files, transport, seeking, clearing, and a clean #desk afterwards', () => {
  const { S, stage, desk, players, revoked } = hall();
  S.openDesk('local');
  const chip = desk.button('外放澄澈');
  chip.fire('click');
  assert.equal(stage.getState().mode, 'speakers');
  assert.equal(chip.attrs['aria-pressed'], 'true');
  assert.equal(desk.button('耳机 Hi-Fi 声场').attrs['aria-pressed'], 'false');
  stage.setMode('bypass');                               // changed elsewhere (the cinema panel)
  assert.equal(desk.button('原声直通').attrs['aria-pressed'], 'true');

  desk.fire('drop', { dataTransfer: { files: [file('One.flac'), file('Two.mp3')] } });
  const [el] = players, row = name => desk.all().find(e => e.classList.contains('deck-track') && e.textContent.includes(name));
  assert.match(row('One').textContent, /FLAC 无损/);
  assert.equal(row('One').attrs['aria-pressed'], 'true');
  desk.button('⏭').fire('click');
  assert.deepEqual([el.src, row('Two').attrs['aria-pressed'], row('One').attrs['aria-pressed']], ['blob:Two.mp3', 'true', 'false']);
  desk.button('⏮').fire('click');
  assert.equal(el.src, 'blob:One.flac');

  el.duration = 200; el.fire('durationchange');
  const seek = desk.all().find(e => e.attrs['aria-label'] === '播放进度');
  assert.equal(seek.disabled, false);
  seek.value = '500'; seek.fire('input');
  assert.equal(el.currentTime, 100);
  desk.button('⏸ 暂停').fire('click');
  assert.equal(S.isPlaying(), false);
  desk.button('▶ 播放').fire('click');
  assert.deepEqual([S.isPlaying(), el.currentTime], [true, 100], 'goes on where it was');

  desk.button('清空曲库').fire('click');
  assert.deepEqual([S.playlist().length, S.isPlaying(), revoked.length], [0, false, 2]);
  desk.close();
  assert.equal(desk.className, '');
  assert.ok(['dragover', 'dragleave', 'drop', 'close'].every(t => !desk.on[t]?.size), 'no listener left behind');
});

const standing = (x, y, z) => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -x, -y, -z, 1]);      // looking north

const GALLERY = { galNW: 0.014, galNE: 0.017, galSW: 0.020, galSE: 0.023 };

test('14. The hall is 6.1 in three layers: the stage leads everywhere, the gallery fills, the console is heard only beside it', () => {
  const H = load();
  H.stage.setRoom('hall'); H.stage.getInput('hall');
  const L = H.stage.LAYOUT.hall, panners = H.audio.all('panner'), before = panners.map(spot);
  assert.deepEqual(plain([L.galNW, L.galNE, L.galSW, L.galSE]), [[-5.7, 4.1, -5.5], [5.7, 4.1, -5.5], [-5.7, 4.1, 13.5], [5.7, 4.1, 13.5]]);
  assert.deepEqual(before.map(String).sort(), ['stageL', 'stageR', 'consoleL', 'consoleR', ...Object.keys(GALLERY)].map(k => String([...L[k]])).sort());
  const at = id => panners.find(p => String(spot(p)) === String([...L[id]])), gainOf = id => at(id).outs[0].to;
  const stage = gainOf('stageL'), console = gainOf('consoleL'), fill = gainOf('galNW');
  assert.ok(stage === gainOf('stageR') && console === gainOf('consoleR') && Object.keys(GALLERY).every(id => gainOf(id) === fill), 'one gain a layer');
  assert.equal(new Set([stage, console, fill]).size, 3);

  let t = 0;
  const stand = (x, z) => {
    H.audio.currentTime = t += 0.1;
    H.stage.updateListener(standing(x, 1.7, z), '大厅');
    near(stage.gain.value ** 2 + console.gain.value ** 2, 1, 1e-9);
    return console.gain.value;
  };
  for (const x of [-5.5, -3, 0]) for (let z = -20; z <= 20; z += 0.5) assert.equal(stand(x, z), 0, `the console is silent at ${x}, ${z}`);
  let last = 0;
  for (let x = 0; x <= 5.5; x += 0.25) {                  // towards the console, then back to the west
    const now = stand(x, 18.9);
    assert.ok(now >= last && now - last < 0.08 && now <= 0.55, `a smooth step at x ${x}`);
    last = now;
  }
  assert.ok(last > 0.4, 'it does join in');
  assert.equal(stand(-5, 18.9), 0);
  assert.equal(stage.gain.value, 1);
  assert.deepEqual(panners.map(spot), before, 'no speaker moves');

  for (const [id, seconds] of Object.entries(GALLERY)) {
    const [line, ...more] = H.audio.all('delay').filter(d => reach(d).has(at(id)));
    assert.equal(more.length, 0);
    near(line.delayTime.value, seconds);
    const before = H.audio.all('biquad').filter(b => reach(b).has(line));
    assert.deepEqual(before.map(b => [b.type, b.frequency.value]).sort(), [['highpass', 180], ['lowpass', 7500]]);
  }
  near(fill.gain.value, 0.44);
  H.audio.wave = 0.1;
  const levels = H.stage.getChannelLevels();
  assert.ok(['L', 'R', 'LFE', ...Object.keys(GALLERY)].every(k => levels[k] > 0 && levels[k] <= 1));
  assert.ok(['C', 'Ls', 'Rs', 'Lb', 'Rb', 'Top'].every(k => levels[k] === 0), 'the hall has none of these');
  for (const mode of ['speakers', 'bypass']) { H.stage.setMode(mode); assert.equal(fill.gain.value, 0, mode); }
});

test('15. The studio preset: its own tone and compressor, and the short control room in place of the theatre', () => {
  const H = load();
  H.stage.attachMedia(media(), 'cinema');
  const rooms = H.audio.all('convolver').sort((a, b) => a.buffer.length - b.buffer.length), wet = () => rooms.map(r => r.outs[0].to.gain.value);
  near(rooms[0].buffer.length / 48000, 0.30 * 1.15, 1e-3);
  near(rooms[1].buffer.length / 48000, 0.64 * 1.15, 1e-3);
  assert.ok(wet()[0] === 0 && wet()[1] > 0, 'the theatre first');
  assert.equal(H.stage.setPreset('studio'), true);
  assert.ok(wet()[0] > 0 && wet()[1] === 0, 'then the control room alone');
  const comp = H.audio.all('compressor').find(c => c.threshold.value === -14), eq = (type, hz) => H.audio.all('biquad').find(b => b.type === type && b.frequency.value === hz);
  assert.deepEqual([comp.ratio.value, comp.knee.value, comp.attack.value, comp.release.value], [2, 12, 0.015, 0.18]);
  assert.equal(eq('highshelf', 9500).gain.value, 1.9);
  assert.equal(eq('peaking', 260).gain.value, -1.4);
  H.stage.setMode('speakers');
  assert.deepEqual(wet(), [0, 0], 'no added room through loudspeakers');
  H.stage.setMode('headphones');
  H.audio.wave = 0.1;
  const levels = H.stage.getChannelLevels();
  assert.ok(['Lb', 'Rb', 'Top'].every(k => levels[k] > 0 && levels[k] <= 1));
});

test('16. Web pages: the Mac app is told what to do and where the listener stands, only when something changed', () => {
  const H = load(), posted = [], S = H.stage;
  S.setWebSource('cinema', true);
  assert.match(S.webStatus().label, /原声直通/, 'a browser cannot do it, and says so');
  S.setWebSource('cinema', false);

  H.window.houseDesktop = { native: true, audioStage: true, postMessage: m => posted.push(plain(m)) };
  S.setMode('headphones');
  assert.equal(posted.length, 0, 'nothing to say before a page is on the wall');
  S.setWebSource('cinema', true); S.setWebSource('cinema', true);
  assert.equal(posted.length, 1);
  assert.deepEqual(posted[0], { action: 'audioStage', mode: 'headphones', preset: 'cinema', device: 'flat', depth: 'wide', room: 'cinema', webTapEnabled: true,
    webTapActive: true, listenerYaw: 0, listenerX: 0, listenerZ: 1.5, meters: false });
  const a = 0.7, eye = [3, 1.9, 2], view = new Float32Array(16);
  [[Math.cos(a), 0, Math.sin(a)], [0, 1, 0], [-Math.sin(a), 0, Math.cos(a)]].forEach((row, r) => {
    row.forEach((v, c) => { view[c * 4 + r] = v; });
    view[12 + r] = -(row[0] * eye[0] + row[1] * eye[1] + row[2] * eye[2]);
  });
  view[15] = 1;
  S.updateListener(view, '影院');
  const pose = posted.at(-1);
  assert.deepEqual([pose.listenerYaw, pose.listenerX, pose.listenerZ], [0.7, 3, 2]);
  assert.equal(H.log.contexts.length, 0, 'a web page needs no AudioContext');

  S.onNativeTap({ type: 'audioStageTap', state: 'permission' });
  assert.equal(S.webStatus().label, '需在系统设置允许系统音频捕获');
  S.onNativeTap({ type: 'audioStageTap', state: 'live' });
  assert.equal(S.webStatus().label, '✨ 7.1.4 录音棚/全景声已接管在线音轨');
  S.onNativeTap({ type: 'audioStageLevels', levels: [0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1] });
  assert.ok(Object.values(plain(S.getChannelLevels())).every(v => v > 0 && v <= 1));
  S.onNativeTap({ type: 'audioStageTap', state: 'nonsense' });
  assert.equal(S.webStatus().live, true);

  S.setPreset('studio');
  assert.equal(posted.at(-1).preset, 'studio');
  S.setWebTap(false);
  assert.equal(posted.at(-1).webTapEnabled, false);
  assert.deepEqual([S.webStatus().live, S.webStatus().label], [false, '原声直通']);
  assert.equal(JSON.parse(H.store['house-audio-stage.v1']).webTap, false, 'remembered');
  S.setWebTap(true);
  S.setWebSource('hall', false);
  assert.equal(S.webStatus().active, true, 'one room cannot end the page of another');
  S.setWebSource('cinema', false);
  assert.equal(posted.at(-1).webTapActive, false, 'the tap must go');

  const old = load();
  old.window.houseDesktop = { native: true, audioStage: false, postMessage: () => assert.fail('macOS before 14.2 is left alone') };
  old.stage.setWebSource('hall', true);
  assert.equal(old.stage.webStatus().supported, false);
});

test('17. The deck offers the studio preset, and in a browser says honestly that web sound stays as it is', () => {
  const { S, stage, desk } = hall();
  S.openDesk('local');
  desk.button('顶级录音棚').fire('click');
  assert.equal(stage.getState().preset, 'studio');
  assert.equal(desk.button('在线流声场增强').disabled, true);
  assert.match(desk.all().find(e => e.classList.contains('deck-pill')).textContent, /原声直通/);
});

test('18. The Mac app: a muting tap only after real sound was heard, own helpers only, and always taken down', () => {
  const swift = read('desktop/mac/HouseDesktop.swift');
  const from = swift.indexOf('private final class NativeWallAudioStage'), tap = swift.slice(from, swift.indexOf('private final class Desktop:'));
  assert.ok(from > 0);
  for (const word of ['AudioHardwareCreateProcessTap(', 'AudioHardwareCreateAggregateDevice(', 'AudioDeviceCreateIOProcIDWithBlock(', 'kAudioHardwarePropertyProcessObjectList',
    'kAudioProcessPropertyIsRunningOutput', 'responsibility_get_pid_responsible_for_pid', 'kAudioHardwarePropertyDefaultOutputDevice']) assert.ok(tap.includes(word), word);
  assert.match(tap, /muteBehavior = live \? \.mutedWhenTapped : \.unmuted/);
  assert.match(tap, /let live = proven/);
  assert.match(tap, /isPrivate = true/);
  const close = tap.slice(tap.indexOf('private func close()'));
  const order = ['AudioDeviceStop(', 'AudioDeviceDestroyIOProcID(', 'AudioHardwareDestroyAggregateDevice(', 'AudioHardwareDestroyProcessTap('].map(s => close.indexOf(s));
  assert.ok(order.every((at, i) => at > 0 && (i === 0 || at > order[i - 1])), 'stop first, free last');
  assert.match(tap, /private func fail\(_ detail: String\) \{\s*close\(\)/, 'every failure gives the page its own sound back');

  const body = name => swift.slice(swift.indexOf(`func ${name}(`), swift.indexOf('\n    }\n', swift.indexOf(`func ${name}(`)));
  for (const name of ['closeScreen', 'startTvShare', 'stopTvShare', 'parkScreen']) assert.match(body(name), /syncWallAudio\(\)/, name);
  assert.match(body('syncWallAudio'), /onWall\.web != nil && !tvSharing && !onWall\.isPrivate && !onWall\.suspended/);
  assert.match(body('applicationWillTerminate'), /shutdown\(\)/);
  assert.match(swift, /if action == "audioStage" \{ receiveAudioStage\(data\); return \}/);

  // The audio thread: no allocation, no waiting lock, no Objective-C, no dispatch.
  const audio = swift.slice(swift.indexOf('// MARK: audio thread'), from);
  assert.ok(audio.length > 2000);
  assert.match(audio, /os_unfair_lock_trylock/);
  assert.doesNotMatch(audio, /os_unfair_lock_lock|\.allocate\(|DispatchQueue|NSLock|\.append\(|usleep|print\(/);
});

const biquads = (audio, type, hz) => audio.all('biquad').filter(b => b.type === type && b.frequency.value === hz);

test('19. Output devices: remembered, chosen without starting audio, flat by default, and told to the Mac app', () => {
  const store = {}, A = load({ store });
  assert.deepEqual(plain(A.stage.DEVICES), ['flat', 'airpods', 'overear', 'macbook']);
  assert.equal(A.stage.getState().device, 'flat');
  assert.equal(A.stage.setDevice('macbook'), true);
  assert.equal(A.stage.setDevice('gramophone'), false);
  assert.equal(A.log.contexts.length, 0, 'no audio is started');
  assert.equal(JSON.parse(store['house-audio-stage.v1']).device, 'macbook');
  assert.equal(load({ store: { 'house-audio-stage.v1': '{"device":"x"}' } }).stage.getState().device, 'flat');

  const B = load({ store }), posted = [];
  assert.equal(B.stage.getState().device, 'macbook');
  B.stage.attachMedia(media(), 'cinema');
  const gains = list => list.map(([type, hz]) => { const found = biquads(B.audio, type, hz); assert.equal(found.length, 1, `${type} ${hz}`); return found[0].gain.value; });
  assert.equal(biquads(B.audio, 'highpass', 65).length, 1);
  assert.deepEqual(gains([['peaking', 110], ['peaking', 340], ['peaking', 3400], ['highshelf', 9000]]), [2.4, -2.2, 1.8, 1.4]);
  B.stage.setDevice('airpods');
  assert.equal(biquads(B.audio, 'highpass', 65).length, 0);
  assert.deepEqual(gains([['lowshelf', 45], ['peaking', 280], ['peaking', 3000], ['peaking', 5800], ['highshelf', 11500]]), [1.6, -2, 1.5, -1.4, 2.2]);
  B.stage.setDevice('overear');
  assert.deepEqual(gains([['lowshelf', 50], ['highshelf', 10500]]), [1.2, 1.6]);
  // The loudspeaker path has bells at these two places as well.
  assert.ok(biquads(B.audio, 'peaking', 240).some(b => b.gain.value === -1.5) && biquads(B.audio, 'peaking', 3200).some(b => b.gain.value === 1.4));
  B.stage.setDevice('flat');
  assert.deepEqual(gains([['lowshelf', 45], ['peaking', 280], ['peaking', 3000], ['peaking', 5800], ['highshelf', 11500]]), [0, 0, 0, 0, 0]);

  B.window.houseDesktop = { native: true, audioStage: true, postMessage: m => posted.push(plain(m)) };
  B.stage.setWebSource('cinema', true); B.stage.setDevice('overear');
  assert.deepEqual(posted.map(m => m.device), ['flat', 'overear']);
});

test('20. Mastering: Linkwitz-Riley crossovers, a 4x oversampled -1 dB ceiling, and tube warmth for the hi-fi preset only', () => {
  const H = load();
  H.stage.attachMedia(media(), 'cinema');
  H.stage.getInput('hall');
  const { audio } = H, butterworth = 20 * Math.log10(Math.SQRT1_2);       // Web Audio reads this Q in decibels
  for (const [hz, mains] of [[80, 3], [70, 2]]) {
    const high = biquads(audio, 'highpass', hz), low = biquads(audio, 'lowpass', hz);
    assert.deepEqual([high.length, low.length], [mains * 2, 2], `two in a row at ${hz} Hz`);
    for (const b of [...high, ...low]) near(b.Q.value, butterworth);
    assert.equal(high.filter(b => high.includes(b.outs[0].to)).length, mains);
    assert.equal(low.filter(b => low.includes(b.outs[0].to)).length, 1);
  }
  const last = audio.all('shaper').filter(s => s.outs.some(o => o.to === audio.destination)), tubes = audio.all('shaper').filter(s => !last.includes(s));
  assert.deepEqual([last.length, tubes.length], [2, 2], 'one of each a room');
  // Both sit behind a gain of 0.5, so their curves cover inputs of -2..2.
  const read = (node, x) => node.curve[Math.round((x / 2 + 1) * 2048)];
  for (const s of last) {
    assert.equal(s.oversample, '4x');
    assert.ok(s.curve.every((v, i) => Math.abs(v) <= 0.8911 && (i === 0 || v >= s.curve[i - 1])), 'never above -1 dB, never folding back');
    near(read(s, 0.5), 0.5); near(read(s, -0.5), -0.5);
  }
  for (const s of tubes) {
    near(read(s, 0.5), 0.5 + 0.018 * (0.25 - 0.12));
    const block = s.outs[0].to, warm = block.outs[0].to;
    assert.deepEqual([block.type, block.frequency.value], ['highpass', 20]);
    for (const preset of H.stage.PRESETS) { H.stage.setPreset(preset); assert.equal(warm.gain.value, preset === 'hifi' ? 1 : 0, preset); }
  }
});

test('21. The side walls answer from where the listener stands: nearer is sooner, gliding, and only in headphones', () => {
  for (const [room, name, half, cutoff, z] of [['cinema', '影院', 12, 3800, 2], ['hall', '大厅', 6.1, 5200, 0]]) {
    const H = load();
    H.stage.setRoom(room); H.stage.getInput(room);
    const [west, east, ...more] = H.audio.all('delay').filter(d => ![...reach(d)].some(n => n.kind === 'panner'));
    assert.equal(more.length, 0);
    const late = metres => Math.max(0.014, Math.min(0.048, 2 * metres / 343));
    let t = 0;
    for (const x of [0, half - 1, 1 - half, half - 0.2]) {
      H.audio.currentTime = t += 0.1;
      H.stage.updateListener(standing(x, 1.7, z), name);
      near(west.delayTime.value, late(x + half)); near(east.delayTime.value, late(half - x));
      assert.equal(west.delayTime.tau, 0.08);
    }
    assert.ok(east.delayTime.value < west.delayTime.value);
    for (const [line, ears] of [[west, [1, 0.18]], [east, [0.18, 1]]]) {  // looking north, the west wall is on the left; the other ear hears some
      const soft = line.outs[0].to;
      assert.deepEqual([soft.type, soft.frequency.value], ['lowpass', cutoff]);
      soft.outs.forEach((o, i) => near(o.to.gain.value, ears[i]));
    }
    const level = west.outs[0].to.outs[0].to.outs[0].to.outs[0].to;       // delay, low-pass, ear, merger, level
    near(level.gain.value, 0.075);
    for (const mode of ['speakers', 'bypass']) { H.stage.setMode(mode); assert.equal(level.gain.value, 0, mode); }
  }
});

test('22. The channel sweep: every speaker once and in order, whatever the mode, and a clean stop at any moment', () => {
  const plan = {
    cinema: { L: ['L'], C: ['C'], R: ['R'], Ls: ['Ls'], Rs: ['Rs'], Lb: ['Lb'], Rb: ['Rb'], Top: ['Tfl', 'Tfr', 'Trl', 'Trr'], LFE: [] },
    hall: { L: ['stageL'], R: ['stageR'], galNW: ['galNW'], galNE: ['galNE'], galSE: ['galSE'], galSW: ['galSW'], LFE: [] },
  };
  for (const [room, speakers] of Object.entries(plan)) {
    const H = load(), S = H.stage, steps = [], ids = Object.keys(speakers), L = S.LAYOUT[room];
    S.setMode('bypass');
    const input = S.getInput(room), dry = input.outs[0].to;
    assert.equal(dry.gain.value, 1);
    assert.equal(S.runChannelSweep(room, s => steps.push(plain(s))), true);
    assert.deepEqual([dry.gain.value, S.getState().mode], [0, 'bypass'], 'the programme waits; the setting stays');
    ids.forEach((id, i) => {
      const bursts = H.audio.all('burst'), now = bursts.at(-1), data = now.buffer.getChannelData(0);
      assert.equal(bursts.length, i + 1, 'one at a time');
      assert.equal(steps.length, i + 1);
      assert.deepEqual([steps[i].id, steps[i].index, steps[i].total, steps[i].active], [id, i + 1, ids.length, true]);
      near(now.buffer.length / now.buffer.sampleRate, 0.55, 1e-3);
      assert.ok(data[0] === 0 && Math.abs(data.at(-1)) < 1e-6 && data.every(v => Math.abs(v) <= 1) && data.some(v => Math.abs(v) > 0.9));
      const heard = [...reach(now, true)].filter(n => n.kind === 'panner' && n.outs[0].to.gain.value > 0).map(spot).map(String).sort();
      assert.deepEqual(heard, speakers[id].map(k => String([...L[k]])).sort(), id);
      assert.ok(reach(now, true).has(H.audio.destination), id);
      now.onended();
    });
    assert.deepEqual([steps.length, steps.at(-1).active, steps.at(-1).id], [ids.length + 1, false, null]);
    assert.equal(dry.gain.value, 1, 'the programme is back');
    if (room === 'cinema') assert.deepEqual(steps[7], { total: 9, id: 'Top', label: '天空声道', index: 8, active: true });

    assert.equal(S.runChannelSweep(room, s => steps.push(plain(s))), true);
    const cut = H.audio.all('burst').at(-1), count = H.audio.all('burst').length;
    assert.equal(S.runChannelSweep(room), false, 'asked again, it stops');
    assert.ok(cut.stopped > 0 && cut.outs[0].to.gain.value === 0);
    cut.onended();
    assert.equal(H.audio.all('burst').length, count, 'and nothing follows');
    assert.equal(steps.at(-1).active, false);
    assert.equal(S.stopChannelSweep(), false, 'nothing left to stop');
  }
  const asleep = load({ state: 'suspended' });
  assert.equal(asleep.stage.runChannelSweep('hall'), true);
  assert.equal(asleep.audio.all('burst').length, 0);
  asleep.audio.run();
  assert.equal(asleep.audio.all('burst').length, 1, 'it begins when the context wakes');
});

test('23. The deck: device pills, the sweep with its lit dot and its line of text, and silence when the desk closes', () => {
  const { S, stage, desk, log } = hall();
  S.openDesk('local');
  desk.button('AirPods').fire('click');
  assert.equal(stage.getState().device, 'airpods');
  assert.deepEqual(['AirPods', '头戴'].map(n => desk.button(n).attrs['aria-pressed']), ['true', 'false']);
  const lit = () => desk.all().filter(e => e.classList.contains('is-lit')).map(e => e.textContent), says = text => desk.all().some(e => !e.hidden && e.text === text);
  desk.button('声道巡检').fire('click');
  assert.deepEqual(lit(), ['L']);
  assert.ok(says('正在巡检：北幕左主箱 (1/7)'));
  log.contexts[0].all('burst').at(-1).onended();
  assert.deepEqual(lit(), ['R']);
  desk.button('声道巡检').fire('click');
  assert.deepEqual(lit(), []);
  desk.button('声道巡检').fire('click');
  desk.close();
  assert.equal(stage.stopChannelSweep(), false, 'closing the desk has stopped it');
});

test('24. The Mac app masters the same way: same devices, crossover, walls and gallery, and a 4x true-peak limiter', () => {
  const swift = read('desktop/mac/HouseDesktop.swift'), js = read('arcade/audio-stage.js');
  const dsp = swift.slice(swift.indexOf('private final class WallStageDSP'), swift.indexOf('private final class NativeWallAudioStage'));
  // Both tables, read as numbers: [65 Hz high-pass, shelf, three bells, shelf].
  const { DEVICE } = vm.runInNewContext(`(() => { ${js.match(/const DEVICE = Object\.freeze\(\{[\s\S]*?\n  \}\);/)[0]} return { DEVICE }; })()`);
  const table = Object.fromEntries([...dsp.matchAll(/case "(airpods|overear|macbook)": return \[([^\]]+)\]/g)].map(m => [m[1], m[2].split(',').map(Number)]));
  for (const id of ['airpods', 'overear', 'macbook']) {
    const d = DEVICE[id];
    assert.deepEqual(table[id], [d.hp === 65 ? 1 : 0, ...d.low, ...d.a, ...d.b, ...d.c, ...d.high], id);
  }
  assert.match(dsp, /0\.55 \* t \* t \* \(3 - 2 \* t\)/);
  assert.match(dsp, /0\.018 \* \(l \* l - 0\.12\)/);
  assert.match(dsp, /P\.warm\] = request\.preset == "hifi" \? 1 : 0/);
  assert.match(dsp, /let top: Float = 0\.891/);
  assert.match(dsp, /hall \? 5200 : 3800/);
  assert.match(dsp, /\(-5\.7, 4\.1, -5\.5, 9, 0\.44, 14\), \(5\.7, 4\.1, -5\.5, 10, 0\.44, 17\), \(-5\.7, 4\.1, 13\.5, 9, 0\.44, 20\), \(5\.7, 4\.1, 13\.5, 10, 0\.44, 23\)/);
  // The parameter block has no overlap and no hole.
  const places = Object.fromEntries([...dsp.slice(dsp.indexOf('private enum P'), dsp.indexOf('private static let speakerCount')).matchAll(/(\w+) = (\d+)/g)].map(m => [m[1], +m[2]]));
  const wide = { device: 14, feedback: 4, bounce: 6 };
  let next = 19 * 6;
  for (const [name, at] of Object.entries(places).sort((a, b) => a[1] - b[1])) { assert.equal(at, next, name); next += wide[name] || 1; }
  assert.match(swift, /WallStageRequest\.devices\.contains\(device\)/);
});

test('25. Depth: three strengths, wide by default, remembered; the room and the speakers around grow, the front does not', () => {
  const store = {}, A = load({ store });
  assert.deepEqual(plain(A.stage.DEPTHS), ['natural', 'wide', 'imax']);
  assert.equal(A.stage.getState().depth, 'wide');
  assert.equal(A.stage.setDepth('imax'), true);
  assert.equal(A.stage.setDepth('endless'), false);
  assert.equal(A.log.contexts.length, 0, 'no audio is started');
  assert.equal(load({ store }).stage.getState().depth, 'imax');
  assert.equal(load({ store: { 'house-audio-stage.v1': '{"depth":"x"}' } }).stage.getState().depth, 'wide');

  for (const [room, wet, around] of [['cinema', 0.25, 1], ['hall', 0.27, 0.44]]) {
    const H = load(), S = H.stage, L = S.LAYOUT[room];
    S.setRoom(room); S.getInput(room);
    const outOf = id => H.audio.all('panner').find(p => String(spot(p)) === String([...L[id]])).outs[0].to;
    const rooms = H.audio.all('convolver').sort((a, b) => a.buffer.length - b.buffer.length).map(c => c.outs[0].to);
    const sides = outOf(room === 'cinema' ? 'Ls' : 'galNW'), front = outOf('L'), before = front.gain.value;
    for (const c of H.audio.all('convolver')) {           // the direct sound stays alone for a moment
      const first = c.buffer.getChannelData(0).findIndex(v => Math.abs(v) > 1e-3) / 48000;
      assert.ok(first >= 0.0119, `a gap before the room (${first})`);
    }
    for (const [depth, more, wider] of [['natural', 0.62, 0.80], ['wide', 1, 1], ['imax', 1.45, 1.32]]) {
      S.setPreset('cinema'); S.setDepth(depth);
      near(rooms[1].gain.value, wet * more); near(sides.gain.value, around * wider);
      assert.equal(front.gain.value, before);
      S.setPreset('studio');
      near(rooms[0].gain.value, 0.16 * more);
      assert.equal(rooms[1].gain.value, 0);
    }
    for (const mode of ['speakers', 'bypass']) { S.setMode(mode); assert.deepEqual(rooms.map(r => r.gain.value), [0, 0], mode); }
  }
  const { S, stage, desk } = hall();
  S.openDesk('local');
  const pill = name => desk.all().find(e => e.tagName === 'BUTTON' && e.textContent === name);
  assert.equal(pill('宽广').attrs['aria-pressed'], 'true');
  pill('巨幕').fire('click');
  assert.deepEqual([stage.getState().depth, pill('巨幕').attrs['aria-pressed'], pill('宽广').attrs['aria-pressed']], ['imax', 'true', 'false']);
  for (const depth of ['natural', 'wide', 'imax']) assert.ok(read('arcade/index.html').includes(`data-depth="${depth}"`), depth);
  assert.match(read('arcade/cinema.js'), /setDepth\?\.\(pick\.depth\)/);
});

test('26. The Mac app has the same room: a diffuse tail that dies away, 9 dB between the ears, nothing of it for loudspeakers', () => {
  const swift = read('desktop/mac/HouseDesktop.swift');
  const dsp = swift.slice(swift.indexOf('private final class WallStageDSP'), swift.indexOf('private final class NativeWallAudioStage'));
  assert.match(swift, /depths: Set<String> = \["natural", "wide", "imax"\]/);
  assert.match(swift, /WallStageRequest\.depths\.contains\(depth\)/);
  assert.match(dsp, /1 \+ 0\.18 \* lit - 0\.58 \* shade/);
  assert.match(dsp, /let behind = 1 - 0\.50 \* max\(0, -front\)/);
  assert.match(dsp, /P\.theatre\] = headphones && !studio \?[^\n]*: 0\n/);
  assert.match(dsp, /P\.control\] = headphones && studio \?[^\n]*: 0\n/);
  assert.match(dsp, /studio \? 0\.30 : hall \? 0\.82 : 0\.64/);
  assert.match(dsp, /Int\(0\.022 \* rate\)/);

  // The matrix, read from the source: orthogonal, so the lines cannot feed each other louder and louder.
  const tail = dsp.slice(dsp.indexOf('private func diffuse('), dsp.indexOf('private func render(_ source'));
  const rows = [...tail.matchAll(/\+ 0\.5 \* \(a ([+-]) b ([+-]) c ([+-]) d\)/g)].map(m => [1, ...m.slice(1).map(s => (s === '+' ? 1 : -1))]);
  assert.equal(rows.length, 4);
  rows.forEach((p, i) => rows.forEach((q, j) => assert.equal(p.reduce((sum, v, k) => sum + v * q[k] / 4, 0), i === j ? 1 : 0)));
  // The same network in numbers: it has lost 60 dB after about its decay time.
  const lengths = dsp.match(/tailPrimes: \[Double\] = \[([^\]]+)\]/)[1].split(',').map(Number);
  assert.deepEqual(lengths, [1409, 1783, 2111, 2557]);
  for (const decay of [0.30, 0.64, 0.82]) {
    const lines = lengths.map(n => new Float64Array(n)), feedback = lengths.map(n => 10 ** (-3 * n / (decay * 48000)));
    let early = 0, late = 0;
    for (let n = 0; n < 48000 * decay * 1.3; n++) {
      const out = lines.map((line, i) => line[n % line.length] * feedback[i]);
      rows.forEach((row, i) => { lines[i][n % lines[i].length] = (n === 0 ? 0.5 : 0) + 0.5 * row.reduce((sum, v, k) => sum + v * out[k], 0); });
      const heard = (out[0] - out[2]) ** 2 + (out[1] - out[3]) ** 2;
      if (n < 4800) early += heard; else if (n >= 48000 * decay * 1.2) late += heard;
    }
    assert.ok(early > 0 && late < early * 1e-5, `it dies away in ${decay} s`);
  }
});

test('27. No beep: the house claims its keys, held ones too, and the Mac window answers an unused key with silence', () => {
  const room = read('arcade/room.js'), handler = room.slice(room.indexOf("addEventListener('keydown'"), room.indexOf('const machineBlocks'));
  const listeners = [], context = { addEventListener: (_t, fn) => listeners.push(fn), keys: new Set(), window: {},
    document: { getElementById: () => ({ open: false }) }, switching: false, playing: false, menuOpen: false, shown: -1,
    destination: null, scene: '大厅', galleryKey: () => false, toggleView() {} };
  vm.runInNewContext(handler, context);
  const claimed = (code, extra = {}) => { let yes = false; listeners[0]({ code, target: { tagName: 'BODY' }, preventDefault() { yes = true; }, ...extra }); return yes; };
  for (const key of 'WASDQZVPE') {
    const code = 'Key' + key;
    assert.equal(claimed(code), true, code);
    assert.equal(claimed(code, { repeat: true }), true, `${code} held`);
    for (const mod of ['ctrlKey', 'metaKey', 'altKey']) assert.equal(claimed(code, { [mod]: true }), false, `${mod}+${code}`);
    for (const target of [{ tagName: 'INPUT' }, { tagName: 'TEXTAREA' }, { tagName: 'DIV', isContentEditable: true }]) assert.equal(claimed(code, { target }), false, `${code} is typed`);
  }
  for (const code of ['KeyQ', 'KeyZ']) assert.equal(claimed(code, { shiftKey: true }), false);

  const swift = read('desktop/mac/HouseDesktop.swift');
  const view = swift.slice(swift.indexOf('private final class HouseWebView: WKWebView'), swift.indexOf('private final class HouseWindow: NSWindow'));
  assert.match(view, /override func doCommand\(by selector: Selector\) \{\s*if NSStringFromSelector\(selector\) == "noop:" \{ return \}/);
  assert.match(swift, /override func noResponder\(for eventSelector: Selector\) \{\s*if eventSelector == #selector\(NSResponder\.keyDown\(with:\)\) \{ return \}/);
  assert.match(swift, /let base = HouseWebView\(frame: \.zero, configuration: config\)/);
  assert.match(swift, /let window = HouseWindow\(contentRect/);
  assert.match(swift, /window\.makeKeyAndOrderFront\(nil\)\s*window\.makeFirstResponder\(base\)/);
  for (const name of ['liftSplash', 'lockPointer']) {
    const at = swift.indexOf(`private func ${name}(`);
    assert.match(swift.slice(at, swift.indexOf('\n    }\n', at)), /\bfocusHouse\(\)/, name);
  }
});

test('28. Mac music apps: the tap is told whose sound, a switch is sent at once, and the labels name the app', () => {
  const H = load(), posted = [], S = H.stage;
  H.window.houseDesktop = { native: true, audioStage: true, postMessage: m => posted.push(plain(m)) };
  let changes = 0;
  S.onChange(() => changes++);
  S.setWebSource('hall', true, 'music');
  assert.deepEqual([posted.length, posted[0].tapSource, posted[0].room, posted[0].webTapActive], [1, 'music', 'hall', true]);
  S.setWebSource('hall', true, 'music');
  assert.equal(posted.length, 1, 'nothing new');
  S.onNativeTap({ type: 'audioStageTap', state: 'live' });
  assert.equal(S.webStatus().label, '✨ 6.1 声场已接管 Apple Music');
  const before = changes;
  S.setWebSource('hall', true, 'netease');
  assert.deepEqual([posted.length, posted.at(-1).tapSource, S.webStatus().state, S.webStatus().source], [2, 'netease', 'waiting', 'netease']);
  assert.ok(changes > before);
  S.onNativeTap({ type: 'audioStageTap', state: 'permission' });
  assert.match(S.webStatus().label, /系统设置.*系统音频/);
  S.onNativeTap({ type: 'audioStageTap', state: 'live' });
  assert.equal(S.webStatus().label, '✨ 6.1 声场已接管 网易云 App');
  S.setWebSource('hall', true);
  assert.equal(posted.at(-1).tapSource, undefined, 'no source means the wall page');
  assert.equal(S.webStatus().source, 'web');
  S.setWebSource('hall', true, 'spotify');
  assert.equal(S.webStatus().source, 'web', 'an unknown source is the page');
  S.setWebSource('hall', false);
  assert.equal(posted.at(-1).webTapActive, false);
  assert.equal(H.log.contexts.length, 0);
});

test('29. Native levels draw the sixteen bands without any WebAudio, and only while fresh and live', () => {
  let now = 1000;
  const H = load({ globals: { Date: { now: () => now } } }), S = H.stage, out = new Float32Array(16);
  H.window.houseDesktop = { native: true, audioStage: true, postMessage() {} };
  S.setWebSource('hall', true, 'music');
  const levels = { type: 'audioStageLevels', levels: [0.2, 0.2, 0, 0.15, 0.03, 0.03, 0] };
  S.onNativeTap(levels);
  assert.equal(S.getSpectrum(out), false, 'not live yet');
  S.onNativeTap({ type: 'audioStageTap', state: 'live' });
  assert.equal(S.getSpectrum(out), true);
  assert.ok([...out].every(v => v > 0 && v <= 1), [...out].join());
  now += 600;
  assert.equal(S.getSpectrum(out), false, 'stale levels draw nothing');
  assert.ok(out.every(v => v === 0));
  S.onNativeTap({ type: 'audioStageLevels', levels: [0, 0, 0, 0, 0, 0, 0] });
  assert.equal(S.getSpectrum(out), false, 'silence');
  S.setWebSource('hall', false);
  assert.equal(H.log.contexts.length, 0);
});

test('30. The console hands a playing app to the stage, gives way to local music and leaves the cinema alone', () => {
  const posted = [], H = load({ files: ['arcade/audio-stage.js', 'arcade/stereo.js'] });
  H.window.houseDesktop = { native: true, stereo: true, audioStage: true, postMessage: m => posted.push(plain(m)) };
  const S = H.ctx.houseStereo || H.window.houseStereo, A = H.stage;
  const says = (app, state, extra) => S.onNativeStatus({ app, running: true, state, title: '歌', artist: '人', ...extra });
  says('music', 'playing');
  assert.deepEqual([A.webStatus().owner, A.webStatus().source], ['hall', 'music']);
  says('music', 'paused');
  assert.equal(A.webStatus().active, false);
  says('netease', 'playing', { title: '', inferred: true });
  assert.equal(A.webStatus().source, 'netease', 'no song name is needed to take the sound');
  assert.equal(S.isPlaying(), true);
  says('netease', 'paused');
  assert.equal(A.webStatus().active, false);
  A.setWebSource('cinema', true);
  says('music', 'playing');
  assert.deepEqual([A.webStatus().owner, A.webStatus().source], ['cinema', 'web']);
  A.setWebSource('cinema', false);
  says('music', 'playing');
  assert.equal(A.webStatus().source, 'music');
  assert.equal(S.connectionStatus().music.title, '歌');
});

test('13. Wiring: script order, camera, cinema, film share, the Mac bridge, and no blur over the 3D view', () => {
  const html = read('arcade/index.html'), swift = read('desktop/mac/HouseDesktop.swift');
  const at = html.indexOf('src="audio-stage.js"');
  assert.ok(at > 0 && at < html.indexOf('src="stereo.js"') && at < html.indexOf('src="cinema.js"'));
  for (const id of ['cinemaWallAcoustic', 'cinemaDockAcoustic', 'cinemaAcoustic', 'cinemaAcousticNote', 'cinemaAcousticClose', 'cinemaAcousticWeb', 'cinemaWebTap', 'cinemaWebTapState', 'cinemaSweep']) assert.ok(html.includes(`id="${id}"`), id);
  for (const mode of ['headphones', 'speakers', 'bypass']) assert.ok(html.includes(`data-mode="${mode}"`), mode);
  for (const device of ['flat', 'airpods', 'overear', 'macbook']) assert.ok(html.includes(`data-device="${device}"`), device);
  assert.match(read('arcade/cinema.js'), /runChannelSweep\?\.\('cinema'/);
  assert.match(html, /data-preset="studio"[^>]*>🎛 顶级录音棚</);
  assert.match(read('arcade/cinema.js'), /setWebSource\?\.\('cinema'/);
  assert.match(read('arcade/stereo.js'), /setWebSource\?\.\('hall'/);
  for (const id of ['L', 'C', 'R', 'Ls', 'LFE', 'Rs', 'Lb', 'Rb', 'Top']) assert.ok(html.includes(`data-channel="${id}"`), id);
  assert.match(read('arcade/room.js'), /houseAudioStage\.updateListener\(cam\.view, currentRoomName\(\)\)/);
  assert.match(read('arcade/cinema.js'), /attachMedia\?\.\(ui\.video,'cinema'\)/);
  assert.match(read('arcade/rtc.js'), /houseAudioStage\?\.tap\?\.\(/, 'a film share must reuse the captured source');
  assert.match(read('arcade/stereo.js'), /getInput\?\.\('hall'\)/, 'the ambient music plays through the stage too');
  for (const rel of ['arcade/cinema.css', 'arcade/webroom.css']) {
    const rules = read(rel).match(/[^{}]*(?:cinema-acoustic|acoustic-|deck-stage|deck-pill|deck-badge|deck-seek)[^{}]*\{[^{}]*\}/g) || [];
    assert.ok(rules.length > 0, rel);
    assert.ok(rules.every(r => !/backdrop-filter\s*:\s*blur/.test(r)), rel);
  }
  assert.match(swift, /player position/);
  assert.match(swift, /raw data of artwork 1/);
  assert.match(swift, /"coverOnly": true/);
  const windows = swift.slice(swift.indexOf('private func neteaseWindowTrack'), swift.indexOf('CGWindowListCopyWindowInfo('));
  assert.match(windows, /CGPreflightScreenCaptureAccess\(\)/, 'window titles are read only where that is already allowed');
});

test('31. Outside the front doors the hall fades to nothing by 28 m, duller all the way; indoors nothing changes', () => {
  const H = load();
  H.stage.getInput('hall');
  const at = (x, z) => H.stage.outdoorAcoustics(x, z);
  assert.deepEqual(plain(at(0, 21.5)), { gain: 1, cutoff: 20000, room: 1 });
  assert.deepEqual(plain(at(6, 0)), { gain: 1, cutoff: 20000, room: 1 });
  let last = at(0, 21.6);
  for (let z = 22; z < 49.5; z += 0.5) {
    const now = at(0, z);
    assert.ok(now.gain < last.gain && now.cutoff < last.cutoff && now.room <= last.room, 'falls at ' + z);
    last = now;
  }
  near(at(0, 49.5).gain, 0); near(at(0, 49.5).cutoff, 650); assert.equal(at(0, 29.5).room, 0);
  const door = () => H.audio.all('biquad').find(b => b.type === 'lowpass' && b.frequency.value >= 20000);
  assert.ok(door(), 'indoors the doorway filter sits at Nyquist');
  const swift = read('desktop/mac/HouseDesktop.swift'), win = read('desktop/win/src/wall_stage_dsp.hpp');
  for (const source of [swift, win]) {
    assert.match(source, /hall && [\w.]+ > 21\.5/);
    assert.match(source, /pow\(1 - \w+, 1\.85\) \* [\w:]*cos\(/);
    assert.match(source, /20000 \* [\w:]*pow\(650(\.0)? \/ 20000, [\w:]*pow\(\w+, 0\.72\)\)/);
  }
});
