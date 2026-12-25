'use strict';
/* The house's acoustic stage: one lazy AudioContext with two rooms on it.
     cinema   a virtual 7.1.4 array where the sculpted speakers of cinema.js stand
     hall     6.1 in three layers that never move: the overhead screen's towers, four quiet speakers round the
              balcony, and the east console's own pair, heard only by who stands near it
   Web pages on the wall (YouTube, NetEase ...) cannot be reached from here: for them this module sends the
   same settings to the Mac app, whose NativeWallAudioStage does the work on the page's own sound.
   Three outputs per room: 'headphones' (HRTF + the room), 'speakers' (plain stereo with a
   little width and clarity, no HRTF, no reverb) and 'bypass' (gain 1, nothing in the path).
   Bare-VM safe: nothing touches AudioContext, timers, the DOM or storage until the first play or an
   explicit settings call. Every entry point fails soft: false means "the element plays as it always did".

   A media element can be captured only once, for ever, and a captured element is silent while its context
   sleeps. So an element is bound only when the context is really running; until then it plays by itself. */
(() => {
  const root = typeof window !== 'undefined' ? window : globalThis;

  const KEY = 'house-audio-stage.v1';
  const MODES = Object.freeze(['headphones', 'speakers', 'bypass']);
  const PRESETS = Object.freeze(['cinema', 'studio', 'hifi', 'vocal', 'night']);
  const DEVICES = Object.freeze(['flat', 'airpods', 'overear', 'macbook']);
  const DEPTHS = Object.freeze(['natural', 'wide', 'imax']);
  /* How far out of the head the room reaches. wet: the room itself; around: every speaker that is not in front. */
  const DEPTH = Object.freeze({ natural: { wet: 0.62, around: 0.80 }, wide: { wet: 1, around: 1 }, imax: { wet: 1.45, around: 1.32 } });
  const GLIDE = 0.03,STEP_S = 0.03, BANDS = 16;
  const FEEDS = Object.freeze(['L', 'R', 'C', 'LFE', 'Ls', 'Rs']);      // Web Audio's 5.1 channel order
  const dB = v => Math.pow(10, v / 20);

  // Where the sound stands. The front pairs are set wider than the sculpted towers: the ear needs more than the eye.
  const LAYOUT = Object.freeze({
    cinema: Object.freeze({
      L: [-6.8, 1.55, -4.55], R: [6.8, 1.55, -4.55], C: [0, 0.48, -4.64], LFE: [0, 0.38, -4.55],
      Ls: [-11.4, 2.45, 1.6], Rs: [11.4, 2.45, 1.6],
      Lb: [-3.4, 2.55, 5.55], Rb: [3.4, 2.55, 5.55],
      Tfl: [-4.1, 4.75, -1.6], Tfr: [4.1, 4.75, -1.6], Trl: [-4.1, 4.75, 2.0], Trr: [4.1, 4.75, 2.0],
    }),
    // The console stands on the east wall: facing it (+x), left is the smaller z.
    hall: Object.freeze({
      L: [-4.8, 5.2, -7.2], R: [4.8, 5.2, -7.2],
      stageL: [-4.8, 5.2, -7.2], stageR: [4.8, 5.2, -7.2], consoleL: [6.05, 1.0, 18.22], consoleR: [6.05, 1.0, 19.58],
      galNW: [-5.7, 4.1, -5.5], galNE: [5.7, 4.1, -5.5], galSW: [-5.7, 4.1, 13.5], galSE: [5.7, 4.1, 13.5],
    }),
  });
  const CONSOLE_AT = Object.freeze([6.05, 1.0, 18.9]), CONSOLE_REACH = 5.5, CONSOLE_MOST = 0.55;
  const GALLERY = Object.freeze([['galNW', 0, 0.014], ['galNE', 1, 0.017], ['galSW', 0, 0.020], ['galSE', 1, 0.023]]);
  const GALLERY_GAIN = 0.44;                                          // -7 dB: air round the hall, not a second singer
  const UPMIX = Object.freeze({ C: 0.88, side: 1.35, rear: 1.15, top: 0.50 });      // cinema feeds made from stereo
  const REAR = Object.freeze(['Lb', 'Rb']), TOPS = Object.freeze(['Tfl', 'Tfr', 'Trl', 'Trr']);
  // The mastering control room of the 'studio' preset: short, tight and dry.
  const CONTROL_ROOM = Object.freeze({ decay: 0.30, cutoff: 7800, taps: 10, seed: 0x57d10a11, from: 0.012, spread: 0.015, tail: 0.018 });
  const CONTROL_WET = 0.16, WALL_GAIN = 0.075, WALL_BLEED = 0.18;
  const ROOM = Object.freeze({
    cinema: Object.freeze({
      name: '影院', preset: 'cinema', width: 1.14, wet: 0.25, trim: 0.82,
      panner: { refDistance: 4.2, rolloffFactor: 0.55, maxDistance: 40 },
      sub: { bell: 55, boost: 1.5, scale: 0.72 }, cross: 80, wall: { half: 12, cutoff: 3800 },          // velvet
      ir: { decay: 0.64, cutoff: 5800, taps: 15, seed: 0x5ca1ab1e, from: 0.018, tail: 0.024 },
      ear: [0, 1.9, 1.5],
    }),
    hall: Object.freeze({
      name: '大厅', preset: 'hifi', width: 1.10, wet: 0.27, trim: 0.92,
      panner: { refDistance: 7, rolloffFactor: 0.42, maxDistance: 50 },
      sub: { bell: 58, boost: 1.6, scale: 0.82 }, cross: 70, wall: { half: 6.1, cutoff: 5200 },         // walnut
      ir: { decay: 0.82, cutoff: 5400, taps: 12, seed: 0x7a11c0de, from: 0.020, tail: 0.026 },
      ear: [0, 1.7, 2],
    }),
  });
  /* low / mud / presence / air in dB; sub in dB. comp: a DynamicsCompressor adds make-up gain by itself
     (about +7.5 dB for these night settings), so `post` brings the total back to +4 dB.
     clean: a subsonic high-pass in Hz (default 18); it acts on mains and sub together, so it cannot turn one
     against the other. airHz: where the air shelf starts. */
  const FLAT = Object.freeze({ threshold: 0, ratio: 1, knee: 0, attack: 0.003, release: 0.25, post: 0 });
  const TONE = Object.freeze({
    cinema: { low: 1.5, mud: -0.5, presence: 0.5, air: 0, sub: 1.4, comp: FLAT },
    studio: { low: 0, mud: -1.4, presence: 1.5, air: 1.9, airHz: 9500, sub: 0.6, clean: 28,
      comp: { threshold: -14, ratio: 2.0, knee: 12, attack: 0.015, release: 0.18, post: 0.8 } },
    hifi: { low: 1.0, mud: -0.6, presence: 0, air: 1.2, sub: 1.5, comp: FLAT },
    vocal: { low: -2.0, mud: -2.0, presence: 3.5, air: 0.5, sub: -1.0, comp: FLAT },
    night: { low: -3.0, mud: -1.0, presence: 2.0, air: 0, sub: -2.5,
      comp: { threshold: -18, ratio: 4.5, knee: 12, attack: 0.006, release: 0.28, post: -3.5 } },
  });

  /* What the sound comes out of. hp: high-pass Hz; low, high: shelves [Hz, dB]; a, b, c: bells [Hz, Q, dB].
     The same table is in HouseDesktop.swift. */
  const DEVICE = Object.freeze({
    flat: { hp: 2, low: [45, 0], a: [280, 1.1, 0], b: [3000, 1.2, 0], c: [5800, 2.2, 0], high: [11500, 0] },
    airpods: { hp: 2, low: [45, 1.6], a: [280, 1.1, -2.0], b: [3000, 1.2, 1.5], c: [5800, 2.2, -1.4], high: [11500, 2.2] },
    overear: { hp: 2, low: [50, 1.2], a: [240, 1.0, -1.5], b: [3200, 1.1, 1.4], c: [5800, 2.2, 0], high: [10500, 1.6] },
    macbook: { hp: 65, low: [45, 0], a: [110, 1.2, 2.4], b: [340, 1.2, -2.2], c: [3400, 1.1, 1.8], high: [9000, 1.4] },
  });
  /* The channel sweep: which speaker, in which order. */
  const SWEEPS = Object.freeze({
    cinema: [['L', '左主箱'], ['C', '中置人声'], ['R', '右主箱'], ['Ls', '左侧环绕'], ['Rs', '右侧环绕'],
      ['Lb', '左后环绕'], ['Rb', '右后环绕'], ['Top', '天空声道'], ['LFE', '双低音炮']],
    hall: [['L', '北幕左主箱'], ['R', '北幕右主箱'], ['galNW', '西北回廊'], ['galNE', '东北回廊'], ['galSE', '东南回廊'],
      ['galSW', '西南回廊'], ['LFE', '大厅低音炮']],
  });
  const BURST_S = 0.55;
  /* The hall heard from outside its front doors (z > 21.5): gain falls to nothing 28 m out, the top is taken off
     on the way (20 kHz -> 650 Hz) and the room sound is gone after 8 m. The same in HouseDesktop.swift. */
  const DOOR_Z = 21.5;
  function outdoorAcoustics(x, z) {
    if (!(z > DOOR_Z)) return { gain: 1, cutoff: 20000, room: 1 };
    const dist = Math.hypot((x || 0) * 0.65, z - DOOR_Z), ratio = Math.max(0, Math.min(1, dist / 28));
    return { gain: ratio >= 1 ? 0 : Math.pow(1 - ratio, 1.85) * Math.cos(ratio * Math.PI * 0.5),
      cutoff: 20000 * Math.pow(650 / 20000, Math.pow(ratio, 0.72)), room: Math.max(0, 1 - dist / 8) };
  }

  const prefs = { loaded: false, mode: 'headphones', preset: null, device: 'flat', depth: 'wide', webTap: true };    // preset null: each room's own
  let sweep = null;                   // { room, list, at, onStep, node, gate } while the speakers are being checked
  const bursts = {};
  // The wall's web page: who shows one ('cinema' | 'hall' | null), and what the Mac app says about its sound.
  const APPS = Object.freeze({ music: 'Apple Music', netease: '网易云 App' });
  const web = { owner: null, source: 'web', told: false, key: '', pose: [0, 0, 0], at: 0, state: '', levels: null, levelsAt: 0, meters: false };
  let ctx = null, analyser = null, bytes = null, room = 'cinema', armed = false;
  let lastStep = -1, lastPose = null;
  const buses = {};
  const sources = new WeakMap();      // element -> { node, room }
  const refused = new WeakSet();      // captured by someone else (a film share): never ask again
  const pending = new Map();          // element -> room, waiting for the context to run
  const listeners = new Set();

  const finite = Number.isFinite;
  const known = name => (name === 'hall' || name === '大厅' ? 'hall' : 'cinema');
  const running = () => !!ctx && ctx.state === 'running';

  // ------------------------------------------------------------ preferences
  function loadPrefs() {
    if (prefs.loaded) return;
    prefs.loaded = true;
    try {
      const saved = JSON.parse(root.localStorage?.getItem(KEY) || 'null');
      if (MODES.includes(saved?.mode)) prefs.mode = saved.mode;
      if (PRESETS.includes(saved?.preset)) prefs.preset = saved.preset;
      if (DEVICES.includes(saved?.device)) prefs.device = saved.device;
      if (DEPTHS.includes(saved?.depth)) prefs.depth = saved.depth;
      if (saved?.webTap === false) prefs.webTap = false;
    } catch { /* storage blocked or junk: the defaults */ }
  }
  function savePrefs() {
    try {
      const out = { mode: prefs.mode, device: prefs.device, depth: prefs.depth };
      if (prefs.preset) out.preset = prefs.preset;
      if (!prefs.webTap) out.webTap = false;
      root.localStorage?.setItem(KEY, JSON.stringify(out));
    } catch { /* storage blocked: this visit only */ }
  }
  const presetFor = name => prefs.preset || ROOM[name].preset;

  // ------------------------------------------------------------ graph helpers
  function glide(param, value, now) {
    if (!param) return;
    if (now || !param.setTargetAtTime) param.value = value;
    else param.setTargetAtTime(value, ctx.currentTime, GLIDE);
  }
  const gain = value => { const n = ctx.createGain(); n.gain.value = value; return n; };
  function biquad(type, frequency, Q, boost) {
    const n = ctx.createBiquadFilter();
    n.type = type;
    n.frequency.value = frequency;
    if (Q !== undefined) n.Q.value = Q;
    if (boost !== undefined) n.gain.value = boost;
    return n;
  }
  /* A Linkwitz-Riley crossover is two equal Butterworth filters (Q 0.7071) in a row: low and high side are then
     in phase everywhere and add up flat. Web Audio reads the Q of low- and high-passes in decibels. */
  const BUTTERWORTH = 20 * Math.log10(Math.SQRT1_2);
  const lr4 = (type, hz) => [biquad(type, hz, BUTTERWORTH), biquad(type, hz, BUTTERWORTH)];
  /* A curve for inputs of -2..2 (a WaveShaper itself stops at 1), as two nodes for chain(). */
  function shaper(curveOf, oversample) {
    const node = ctx.createWaveShaper(), curve = new Float32Array(4097);
    for (let i = 0; i < curve.length; i++) curve[i] = curveOf((i / 2048 - 1) * 2);
    node.curve = curve;
    node.oversample = oversample;
    return [gain(0.5), node];
  }
  // Straight up to 0.72, then a tanh knee that never passes -1 dB.
  const CEILING = 0.891, KNEE = 0.72;
  const ceiling = x => (Math.abs(x) <= KNEE ? x : Math.sign(x) * (KNEE + (CEILING - KNEE) * Math.tanh((Math.abs(x) - KNEE) / (CEILING - KNEE))));
  const tube = x => x + 0.018 * (x * x - 0.12);          // the square adds the second harmonic and nothing else
  const chain = (...nodes) => { for (let i = 1; i < nodes.length; i++) nodes[i - 1].connect(nodes[i]); return nodes[nodes.length - 1]; };
  // Any source as two channels: mono goes to both, 5.1 is folded down by the standard rules.
  function stereoGain(value) {
    const n = gain(value);
    n.channelCount = 2;
    n.channelCountMode = 'explicit';
    n.channelInterpretation = 'speakers';
    return n;
  }
  function setPosition(panner, [x, y, z], now) {
    if (panner.positionX) { glide(panner.positionX, x, now); glide(panner.positionY, y, now); glide(panner.positionZ, z, now); }
    else panner.setPosition?.(x, y, z);
  }
  function speaker(at, spec) {
    const p = ctx.createPanner();
    Object.assign(p, { panningModel: 'HRTF', distanceModel: 'inverse', ...spec });
    setPosition(p, at, true);
    return p;
  }
  function meter(from) {
    const a = ctx.createAnalyser();
    a.fftSize = 256;
    from.connect(a);
    return a;
  }

  /* A room, made once from a fixed seed: silence first (the direct sound stays sharp, and the gap is what tells the
     ear how far the walls are), a few low-passed taps, then a sparse (velvet) tail. Sparse noise has no pitch, so
     there is no metallic comb. */
  function impulse({ decay, cutoff, taps, seed, from = 0.008, spread = 0.034, tail = 0.03 }) {
    const rate = ctx.sampleRate || 48000, length = Math.max(1, Math.ceil(rate * decay * 1.15));
    const buffer = ctx.createBuffer(2, length, rate);
    let s = seed >>> 0;
    const random = () => {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const smooth = 1 - Math.exp(-2 * Math.PI * cutoff / rate), grid = Math.max(1, Math.floor(rate / 1800));
    for (let c = 0; c < 2; c++) {
      const data = buffer.getChannelData(c);
      for (let k = 0; k < taps; k++) {
        const t = from + spread * (k + random() * 0.9) / taps;
        const i = Math.min(length - 1, Math.floor(t * rate));
        data[i] += (random() < 0.5 ? -1 : 1) * 0.9 * Math.exp(-t / 0.03);
      }
      for (let i = Math.floor(tail * rate); i + grid < length; i += grid) {
        const at = i + Math.floor(random() * grid);
        data[at] += (random() < 0.5 ? -1 : 1) * 0.32 * Math.exp(-6.9 * (at / rate) / decay);
      }
      let a = 0, b = 0;                                  // two one-pole low-passes: velvet takes the top off
      for (let i = 0; i < length; i++) { a += (data[i] - a) * smooth; b += (a - b) * smooth; data[i] = b; }
    }
    return buffer;
  }

  /* input ─┬─ dry ───────────────────────────────────────────────┬─ out
            ├─ matrix or six discrete channels → panners → head ─┐  │
            ├─ convolvers → wet, side-wall taps → walls ─────────┼─ tone → tube → compressor → post
            └─ mid/side → clarity → spk ─────────────────────────┘   → device → limiter → ceiling     */
  function buildBus(name) {
    const spec = ROOM[name], at = LAYOUT[name], cinema = name === 'cinema';
    const bus = { name, multi: false, discrete: [], feeds: {}, meters: {}, panners: {} };
    const input = bus.input = gain(1), sum = gain(1);

    // Bypass: one gain of exactly 1, straight out.
    bus.dry = gain(0);
    chain(input, bus.dry).connect(ctx.destination);
    bus.dry.connect(analyser);

    const stereo = bus.stereo = stereoGain(1), split = ctx.createChannelSplitter(2);
    chain(input, stereo, split);

    // ---- outside speakers: mid / side width, less mud, clearer voices
    const mid = gain(0.5), side = gain(1), left = gain(0.5), right = gain(-0.5), flip = gain(-1);
    const width = bus.width = gain(spec.width), merge = ctx.createChannelMerger(2);
    split.connect(mid, 0); split.connect(mid, 1);
    split.connect(left, 0); split.connect(right, 1);
    left.connect(side); right.connect(side);
    side.connect(width); width.connect(flip);
    mid.connect(merge, 0, 0); width.connect(merge, 0, 0);
    mid.connect(merge, 0, 1); flip.connect(merge, 0, 1);
    bus.spk = gain(0);
    chain(merge, biquad('highpass', 34, 0.7), biquad('peaking', 240, 1.0, -1.8), biquad('peaking', 3200, 0.9, 1.8),
      biquad('peaking', 58, 0.9, 2.0), bus.spk, sum);

    // ---- headphones: the virtual speakers
    for (const id of cinema ? [...FEEDS, ...REAR] : ['L', 'R', 'LFE', ...GALLERY.map(g => g[0])]) { bus.feeds[id] = gain(1); bus.meters[id] = meter(bus.feeds[id]); }
    const feed = bus.feeds;
    bus.head = gain(0);
    bus.matrix = stereoGain(1);
    const fold = ctx.createChannelSplitter(2), centre = gain(0.5), fl = gain(cinema ? 0.82 : 0.9), fr = gain(cinema ? 0.82 : 0.9);
    chain(input, bus.matrix, fold);
    fold.connect(fl, 0); fl.connect(feed.L);
    fold.connect(fr, 1); fr.connect(feed.R);
    fold.connect(centre, 0); fold.connect(centre, 1);
    centre.connect(feed.LFE);
    // The sub carries the bass, so the main speakers stop at the crossover instead of doubling it.
    // The hall's stage and console pairs stand still; only their gains follow the listener (placeHall).
    if (!cinema) {
      bus.stageGain = gain(1); bus.consoleGain = gain(0); bus.gallery = gain(0);
      for (const node of [bus.stageGain, bus.consoleGain]) node.connect(bus.head);
      bus.galleryOut = gain(1);
      chain(bus.gallery, bus.galleryOut, bus.head);
      const airy = [0, 1].map(channel => {
        const high = biquad('highpass', 180, 0.7);
        fold.connect(high, channel);
        return chain(high, biquad('lowpass', 7500, 0.7));
      });
      for (const [id, channel, seconds] of GALLERY) {
        const late = ctx.createDelay(0.05);
        late.delayTime.value = seconds;
        chain(airy[channel], late, feed[id], bus.panners[id] = speaker(at[id], spec.panner), bus.gallery);
      }
    }
    for (const id of ['L', 'R']) {
      const main = bus.panners[id] = speaker(at[id], spec.panner), high = chain(feed[id], ...lr4('highpass', spec.cross));
      chain(high, main, cinema ? bus.head : bus.stageGain);
      if (cinema) continue;
      bus.panners['stage' + id] = main;
      chain(high, bus.panners['console' + id] = speaker(at['console' + id], spec.panner), bus.consoleGain);
    }
    bus.sub = gain(1);
    chain(feed.LFE, ...lr4('lowpass', spec.cross), biquad('peaking', spec.sub.bell, 0.9, spec.sub.boost), bus.sub, bus.head);
    if (cinema) {
      chain(centre, biquad('peaking', 3100, 1.1, 2.2), gain(UPMIX.C), feed.C);
      const sl = gain(0.5), sr = gain(-0.5), surround = gain(1);
      const high = biquad('highpass', 145, 0.7), low = biquad('lowpass', 7500, 0.7);
      const dl = ctx.createDelay(0.05), dr = ctx.createDelay(0.05);
      dl.delayTime.value = 0.011; dr.delayTime.value = 0.014;
      fold.connect(sl, 0); fold.connect(sr, 1);
      sl.connect(surround); sr.connect(surround);
      chain(surround, high, low);
      chain(low, gain(UPMIX.side), dl, feed.Ls);
      chain(low, gain(-UPMIX.side), dr, feed.Rs);
      // Rear pair: the same ambience, later and darker, so the circle closes behind the seats.
      const delay = seconds => { const d = ctx.createDelay(0.05); d.delayTime.value = seconds; return d; };
      const dark = biquad('lowpass', 6500, 0.7);
      low.connect(dark);
      chain(dark, gain(UPMIX.rear), delay(0.019), feed.Lb);
      chain(dark, gain(-UPMIX.rear), delay(0.023), feed.Rb);
      bus.around = gain(1);                                // sides, rears and ceiling, by the depth setting
      bus.around.connect(bus.head);
      for (const id of ['C', 'Ls', 'Rs', ...REAR]) {
        bus.panners[id] = speaker(at[id], spec.panner);
        if (id === 'C') chain(feed.C, ...lr4('highpass', spec.cross), bus.panners.C, bus.head);
        else chain(feed[id], bus.panners[id], bus.around);
      }
      // Ceiling: only the air of the left and the right, never the dialogue's body, each corner a little later.
      const top = gain(1), all = feed.Top = gain(0.5);          // feed.Top: the whole ceiling at once, for the sweep
      all.connect(top);
      bus.meters.Top = meter(top);
      const airy = channel => {
        const lift = gain(UPMIX.top);
        fold.connect(lift, channel);
        return chain(lift, biquad('highpass', 1100, 0.7), biquad('lowpass', 11500, 0.7));
      };
      const above = [airy(0), airy(1)];
      TOPS.forEach((id, i) => {
        const late = chain(above[i % 2], delay([0.015, 0.018, 0.021, 0.024][i]));
        late.connect(top);
        bus.panners[id] = speaker(at[id], spec.panner);
        all.connect(bus.panners[id]);
        chain(late, bus.panners[id], bus.around);
      });
      /* A real 5.1 track: channel n to speaker n. The splitter is discrete by specification; asking for
         anything else throws. The gates are closed until the source proves to have more than two channels. */
      const six = ctx.createChannelSplitter(6), bass = gain(0.5);
      try { six.channelInterpretation = 'discrete'; } catch { /* fixed already */ }
      input.connect(six);
      FEEDS.forEach((id, i) => {
        const gate = gain(0);
        six.connect(gate, i);
        gate.connect(feed[id]);
        if (i < 3) gate.connect(bass);
        bus.discrete.push(gate);
      });
      bass.connect(feed.LFE);
      const extra = gain(1);
      for (const i of [2, 4, 5]) six.connect(extra, i);
      bus.probe = meter(extra);
    }
    bus.head.connect(sum);

    // ---- the room itself, and the control room it turns into with the studio preset
    const send = chain(stereo, biquad('highpass', 180, 0.7));
    // The hall's own room sound (reverb, walls, gallery) has one more hand on it, for whoever steps outside.
    let roomOut = sum;
    if (!cinema) { roomOut = bus.roomOut = gain(1); roomOut.connect(sum); }
    for (const [key, ir] of [['wet', spec.ir], ['control', CONTROL_ROOM]]) {
      const convolver = ctx.createConvolver();
      convolver.buffer = impulse(ir);
      bus[key] = gain(0);
      chain(send, convolver, bus[key], roomOut);
    }

    // ---- the first bounce off the west and the east wall; placeWalls says how late, and at which ear
    const walls = ctx.createChannelSplitter(2), ears = ctx.createChannelMerger(2);
    send.connect(walls);
    bus.walls = gain(0);
    bus.bounce = ['west', 'east'].map((wall, i) => {
      const delay = ctx.createDelay(0.06), soft = biquad('lowpass', spec.wall.cutoff, BUTTERWORTH), l = gain(1 - i), r = gain(i);
      walls.connect(delay, i);
      delay.connect(soft); soft.connect(l); soft.connect(r);
      l.connect(ears, 0, 0); r.connect(ears, 0, 1);
      return { wall, delay, left: l, right: r };
    });
    chain(ears, bus.walls, roomOut);
    placeWalls(bus, [...spec.ear, 0, 0, -1]);

    // ---- tone, tube warmth, compression, the output device, limiter and true-peak ceiling
    bus.clean = biquad('highpass', 18, 0.7);
    bus.low = biquad('lowshelf', 90, undefined, 0);
    bus.mud = biquad('peaking', 260, 1.0, 0);
    bus.presence = biquad('peaking', 3100, 1.0, 0);
    bus.air = biquad('highshelf', 10000, undefined, 0);
    bus.comp = ctx.createDynamicsCompressor();
    bus.post = gain(1);
    bus.limiter = ctx.createDynamicsCompressor();
    for (const [key, value] of Object.entries({ threshold: -2, ratio: 6, knee: 8, attack: 0.002, release: 0.12 })) bus.limiter[key].value = value;
    bus.plain = gain(1); bus.warm = gain(0);                 // exactly one of them is open
    chain(sum, bus.clean, bus.low, bus.mud, bus.presence, bus.air, bus.plain, bus.comp);
    chain(bus.air, ...shaper(tube, '2x'), biquad('highpass', 20, BUTTERWORTH), bus.warm, bus.comp);
    const eq = bus.device = { hp: biquad('highpass', 2, BUTTERWORTH), low: biquad('lowshelf', 45, undefined, 0), a: biquad('peaking', 280, 1.1, 0),
      b: biquad('peaking', 3000, 1.2, 0), c: biquad('peaking', 5800, 2.2, 0), high: biquad('highshelf', 11500, undefined, 0) };
    const through = [];
    if (!cinema) {                                          // wide open indoors: a low-pass at Nyquist passes all
      bus.doorway = biquad('lowpass', (ctx.sampleRate || 48000) / 2, BUTTERWORTH);
      through.push(bus.doorway, bus.outGain = gain(1));
    }
    bus.ceiling = chain(bus.comp, bus.post, eq.hp, eq.low, eq.a, eq.b, eq.c, eq.high, bus.limiter, ...through, ...shaper(ceiling, '4x'));
    bus.ceiling.connect(ctx.destination);
    bus.ceiling.connect(analyser);
    apply(bus, true);
    return bus;
  }

  // Puts one room on the current mode and preset; gliding, so nothing clicks.
  function apply(bus, now = false) {
    const spec = ROOM[bus.name], tone = TONE[presetFor(bus.name)], mode = prefs.mode, set = (p, v) => glide(p, v, now);
    // While its speakers are being checked a room plays only the test bursts, through the virtual speakers in any mode.
    const testing = sweep?.room === bus.name, preset = presetFor(bus.name), studio = preset === 'studio';
    set(bus.dry.gain, mode === 'bypass' && !testing ? 1 : 0);
    set(bus.stereo.gain, testing ? 0 : 1);
    set(bus.head.gain, mode === 'headphones' || testing ? spec.trim : 0);
    const depth = DEPTH[prefs.depth];
    set(bus.around?.gain, testing ? 1 : depth.around);
    set(bus.gallery?.gain, testing ? 1 : mode === 'headphones' ? GALLERY_GAIN * depth.around : 0);
    set(bus.wet.gain, mode === 'headphones' && !studio ? spec.wet * depth.wet : 0);
    set(bus.control.gain, mode === 'headphones' && studio ? CONTROL_WET * depth.wet : 0);
    set(bus.walls.gain, mode === 'headphones' ? WALL_GAIN : 0);
    set(bus.plain.gain, preset === 'hifi' ? 0 : 1);
    set(bus.warm.gain, preset === 'hifi' ? 1 : 0);
    const device = DEVICE[prefs.device], eq = bus.device;
    set(eq.hp.frequency, device.hp);
    for (const id of ['low', 'high']) { set(eq[id].frequency, device[id][0]); set(eq[id].gain, device[id][1]); }
    for (const id of ['a', 'b', 'c']) { set(eq[id].frequency, device[id][0]); set(eq[id].Q, device[id][1]); set(eq[id].gain, device[id][2]); }
    set(bus.spk.gain, mode === 'speakers' ? 0.88 : 0);
    set(bus.matrix.gain, bus.multi || testing ? 0 : 1);
    for (const gate of bus.discrete) set(gate.gain, bus.multi && !testing ? 1 : 0);
    set(bus.low.gain, tone.low); set(bus.mud.gain, tone.mud); set(bus.presence.gain, tone.presence); set(bus.air.gain, tone.air);
    set(bus.clean.frequency, tone.clean || 18); set(bus.air.frequency, tone.airHz || 10000);
    set(bus.sub.gain, (spec.sub.scale || 1) * dB(tone.sub));
    for (const key of ['threshold', 'ratio', 'knee', 'attack', 'release']) set(bus.comp[key], tone.comp[key]);
    set(bus.post.gain, dB(tone.comp.post));
  }
  const applyAll = () => { for (const bus of Object.values(buses)) apply(bus); };

  // ------------------------------------------------------------ the context
  function wake() {
    if (!ctx || ctx.state === 'running' || ctx.state === 'closed') return;
    try { ctx.resume?.()?.then?.(settle, () => {}); } catch { /* not allowed yet: the next gesture */ }
  }
  // The context runs now: bind whatever was waiting for it.
  function settle() {
    if (!running()) return;
    for (const [el, name] of [...pending]) { pending.delete(el); if (!el.paused) bind(el, name); }
    if (sweep && !sweep.node) nextBurst();
    changed();
  }
  function ensure() {
    if (ctx && ctx.state !== 'closed') return true;
    if (ctx) return false;
    const AC = root.AudioContext || root.webkitAudioContext;
    if (typeof AC !== 'function') return false;
    loadPrefs();
    const made = new AC();
    try {
      const a = made.createAnalyser();
      a.fftSize = 256;
      a.smoothingTimeConstant = 0.78;
      a.minDecibels = -85;
      a.maxDecibels = -18;
      analyser = a;
    } catch { try { made.close?.(); } catch {} return false; }
    ctx = made;
    ctx.addEventListener?.('statechange', settle);
    if (!armed && typeof document !== 'undefined' && document.addEventListener) {
      armed = true;                                      // a context may start asleep, or be put to sleep later
      for (const type of ['pointerdown', 'keydown', 'touchend']) document.addEventListener(type, wake, true);
    }
    return true;
  }
  function busOf(name) {
    if (!buses[name]) { buses[name] = buildBus(name); lastPose = null; }     // place its speakers at the next frame
    return buses[name];
  }

  function setMulti(bus, on) {
    if (bus.multi === on) return;
    bus.multi = on;
    apply(bus);
    changed();
  }
  function bind(el, name) {
    if (sources.has(el)) return true;
    try {
      const bus = busOf(name), node = ctx.createMediaElementSource(el), entry = { node, room: name };
      sources.set(el, entry);
      node.connect(bus.input);
      setMulti(bus, name === 'cinema' && node.channelCount >= 6);
      el.addEventListener?.('play', wake);
      el.addEventListener?.('emptied', () => { if (buses.cinema && entry.room === 'cinema') setMulti(buses.cinema, node.channelCount >= 6); });
      return true;
    } catch {
      refused.add(el);
      return false;
    }
  }

  // ------------------------------------------------------------ public: sources
  // true: the stage plays this element, or takes it over as soon as the browser lets audio run.
  function attachMedia(el, name = 'cinema') {
    if (!el || typeof el !== 'object') return false;
    const where = known(name);
    try {
      const have = sources.get(el);
      if (have) {
        if (have.room !== where) {
          const next = busOf(where);
          have.node.disconnect(buses[have.room].input);
          have.node.connect(next.input);
          have.room = where;
        }
        wake();
        return true;
      }
      if (refused.has(el) || !ensure()) return false;
      busOf(where);
      wake();
      if (!running()) { pending.set(el, where); return true; }
      const ok = bind(el, where);
      if (ok) changed();
      return ok;
    } catch { return false; }
  }
  // A live MediaStream (the host's shared TV) as this room's source. null: play it the ordinary way.
  function attachStream(stream, name = 'cinema') {
    try {
      if (!ensure() || !ctx.createMediaStreamSource) return null;
      const bus = busOf(known(name));
      wake();
      if (!running()) return null;
      const node = ctx.createMediaStreamSource(stream), gain = ctx.createGain();
      node.connect(gain);
      gain.connect(bus.input);
      setMulti(bus, false);
      changed();
      return {
        setVolume(v) { gain.gain.value = Math.max(0, Math.min(1, v)); },
        detach() { try { node.disconnect(); gain.disconnect(); } catch { /* already apart */ } },
      };
    } catch { return null; }
  }
  function getInput(name = 'hall') {
    try {
      if (!ensure()) return null;
      const bus = busOf(known(name));
      wake();
      return bus.input;
    } catch { return null; }
  }
  // For rtc.js: a film share branches off the one source this element can have.
  function tap(el) {
    const have = el && sources.get(el);
    return have ? { ctx, source: have.node } : null;
  }

  // ------------------------------------------------------------ public: settings
  function changed() {
    if (!listeners.size) return;
    const state = getState();
    for (const fn of [...listeners]) { try { fn(state); } catch { /* a listener's own fault */ } }
  }
  function setRoom(name) {
    const next = known(name);
    if (next === room) return room;
    if (sweep && sweep.room !== next) stopChannelSweep();
    room = next;
    lastPose = null; lastStep = -1;
    changed();
    return room;
  }
  function setMode(mode) {
    if (!MODES.includes(mode)) return false;
    loadPrefs();
    prefs.mode = mode;
    savePrefs(); applyAll(); wake(); postNative(); changed();
    return true;
  }
  function setPreset(preset) {
    if (!PRESETS.includes(preset)) return false;
    loadPrefs();
    prefs.preset = preset;
    savePrefs(); applyAll(); wake(); postNative(); changed();
    return true;
  }

  function setDevice(device) {
    if (!DEVICES.includes(device)) return false;
    loadPrefs();
    prefs.device = device;
    savePrefs(); applyAll(); wake(); postNative(); changed();
    return true;
  }
  function setDepth(depth) {
    if (!DEPTHS.includes(depth)) return false;
    loadPrefs();
    prefs.depth = depth;
    savePrefs(); applyAll(); wake(); postNative(); changed();
    return true;
  }

  // ------------------------------------------------------------ public: the channel sweep
  /* One burst: warm pink noise with a soft note in it (for the sub, mostly the note), 0.55 s with cosine ends. */
  function burst(low) {
    const key = low ? 'low' : 'full';
    if (bursts[key]) return bursts[key];
    const rate = ctx.sampleRate || 48000, length = Math.round(rate * BURST_S), buffer = ctx.createBuffer(1, length, rate);
    const data = buffer.getChannelData(0), edge = Math.round(rate * 0.07), turn = 2 * Math.PI / rate;
    const under = 1 - Math.exp(-turn * 140), over = 1 - Math.exp(-turn * 6500);
    let s = 0x1234567, b0 = 0, b1 = 0, b2 = 0, bass = 0, soft = 0, peak = 0;
    for (let i = 0; i < length; i++) {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      const white = s / 2147483648 - 1;
      b0 = 0.99765 * b0 + white * 0.0990460; b1 = 0.963 * b1 + white * 0.2965164; b2 = 0.57 * b2 + white * 1.0526913;
      const pink = (b0 + b1 + b2 + white * 0.1848) * 0.2;
      bass += (pink - bass) * under;
      soft += (pink - bass - soft) * over;
      const note = Math.sin(turn * (low ? 52 : 440) * i) * (low ? 1 : Math.exp(-i / rate / 0.18));
      const near = Math.min(i, length - 1 - i), fade = near < edge ? 0.5 - 0.5 * Math.cos(Math.PI * near / edge) : 1;
      data[i] = fade * (low ? note + 0.3 * pink : soft + 0.18 * note);
      peak = Math.max(peak, Math.abs(data[i]));
    }
    for (let i = 0; i < length; i++) data[i] /= peak || 1;
    return (bursts[key] = buffer);
  }
  function tellStep(run, step) { try { run.onStep?.({ total: run.list.length, ...step }); } catch { /* the panel's own fault */ } }
  // The end of one burst starts the next, so the sweep needs no timer and keeps the audio clock's time.
  function nextBurst() {
    const run = sweep;
    if (!run || !running()) return;
    if (run.at >= run.list.length) { stopChannelSweep(); return; }
    const [id, label] = run.list[run.at];
    try {
      const node = ctx.createBufferSource(), gate = gain(0.5);
      node.buffer = burst(id === 'LFE');
      chain(node, gate, busOf(run.room).feeds[id]);
      node.onended = () => { gate.disconnect(); if (sweep === run) nextBurst(); };
      node.start(ctx.currentTime + (run.at ? 0.06 : 0.16));          // first let the programme fade away
      run.node = node; run.gate = gate; run.at++;
    } catch { stopChannelSweep(); return; }
    tellStep(run, { id, label, index: run.at, active: true });       // index counts from 1
  }
  // true: started. Asked again while it runs, it stops (false).
  function runChannelSweep(targetRoom = room, onStep = null) {
    if (stopChannelSweep()) return false;
    const name = known(targetRoom);
    try {
      if (!ensure()) return false;
      setRoom(name);
      busOf(name);
    } catch { return false; }
    sweep = { room: name, list: SWEEPS[name], at: 0, onStep: typeof onStep === 'function' ? onStep : null, node: null, gate: null };
    lastPose = null;
    applyAll(); postNative(); wake(); nextBurst();
    return !!sweep;
  }
  function stopChannelSweep() {
    const run = sweep;
    if (!run) return false;
    sweep = null;
    if (run.node) {
      try { run.gate.gain.setTargetAtTime(0, ctx.currentTime, 0.012); run.node.stop(ctx.currentTime + 0.09); } catch { /* over already */ }
    }
    lastPose = null;
    applyAll(); postNative();
    tellStep(run, { id: null, label: '', index: 0, active: false });
    return true;
  }

  // ------------------------------------------------------------ public: web pages on the wall (Mac app only)
  function desktop() {
    const d = root.houseDesktop;
    return d?.native && typeof d.postMessage === 'function' ? d : null;
  }
  function postNative() {
    const d = desktop();
    if (!d || d.audioStage === false || !web.owner && !web.told) return;
    loadPrefs();
    const name = web.owner || 'cinema', [listenerYaw, listenerX, listenerZ] = web.pose;
    // The house's own sounds share the tap: during a sweep it steps aside, or the bursts would be placed twice.
    const message = { action: 'audioStage', mode: prefs.mode, preset: presetFor(name), device: prefs.device, depth: prefs.depth, room: name, webTapEnabled: prefs.webTap,
      webTapActive: !!web.owner && !sweep, listenerYaw, listenerX, listenerZ, meters: web.meters };
    if (web.source !== 'web') message.tapSource = web.source;       // the Mac app reads none as the wall page
    const key = JSON.stringify(message);
    if (key === web.key) return;
    web.key = key; web.told = true;
    try { d.postMessage(message); } catch { web.key = ''; }
  }
  /* cinema.js and stereo.js say whether their web page is on the wall and nothing of their own is playing.
     stereo.js also hands over a Mac music app: source 'music' or 'netease'. That leaves the room of the
     house's own sound alone; the caller chooses it. */
  function setWebSource(name, on, source = 'web') {
    const owner = known(name), from = APPS[source] ? source : 'web';
    if (on ? web.owner === owner && web.source === from : web.owner !== owner) return;
    web.owner = on ? owner : null;
    web.source = on ? from : 'web';
    web.state = on ? 'waiting' : '';
    web.levels = null;
    if (on) { web.pose = [0, ROOM[owner].ear[0], ROOM[owner].ear[2]]; if (from === 'web') setRoom(owner); }
    postNative(); changed();
  }
  function setWebTap(on) {
    loadPrefs();
    if (prefs.webTap === !!on) return prefs.webTap;
    prefs.webTap = !!on;
    if (web.owner) web.state = 'waiting';
    savePrefs(); postNative(); changed();
    return prefs.webTap;
  }
  // The panels' level lights ask for the page's levels only while they are on show.
  function watchLevels(on) { web.meters = !!on; postNative(); }
  // From HouseDesktop.swift: { type: 'audioStageTap', state, detail } or { type: 'audioStageLevels', levels }.
  function onNativeTap(p) {
    if (!p || typeof p !== 'object' || !web.owner) return;
    if (p.type === 'audioStageLevels') {
      const [L, R, C, LFE, side, rear, Top] = Array.isArray(p.levels) ? p.levels.map(v => (finite(v) ? loudness(v) : 0)) : [];
      if (Top !== undefined && web.owner === 'hall') { web.levels = { L, R, LFE, galNW: side, galNE: rear, galSW: side, galSE: rear }; web.levelsAt = Date.now(); }
      else if (Top !== undefined) { web.levels = { L, C, R, LFE, Ls: side, Rs: side, Lb: rear, Rb: rear, Top }; web.levelsAt = Date.now(); }
      return;
    }
    if (p.type !== 'audioStageTap' || !['waiting', 'live', 'permission', 'unavailable', 'off'].includes(p.state)) return;
    web.state = p.state;
    changed();
  }
  function webStatus() {
    loadPrefs();
    const d = desktop(), supported = !!d && d.audioStage !== false;
    const enabled = prefs.webTap, on = supported && enabled && prefs.mode !== 'bypass', live = on && !!web.owner && web.state === 'live';
    const app = APPS[web.source];
    const took = !app ? (prefs.mode === 'speakers' ? '✨ 外放澄澈已接管在线音轨' : web.owner === 'hall' ? '✨ 录音棚声场已接管在线音轨' : '✨ 7.1.4 录音棚/全景声已接管在线音轨')
      : (prefs.mode === 'speakers' ? '✨ 外放澄澈已接管 ' : '✨ 6.1 声场已接管 ') + app;
    const isWin = d?.platform === 'windows';
    const label = !d ? '原声直通 · 在 Mac 桌面端可接管在线音轨' : !supported ? (isWin ? '原声直通 · 需要 Windows 11' : '原声直通 · 需要 macOS 14.2 或更新') : !on ? '原声直通'
      : live ? took
      : web.state === 'permission' ? (isWin ? '原声直通 · 声场暂不可用' : app ? '原声直通 · 请在 系统设置 › 隐私与安全性 › 屏幕与系统录音 中允许我的小屋捕获系统音频' : '需在系统设置允许系统音频捕获')
      : web.state === 'unavailable' ? '原声直通 · 声场暂不可用'
      : web.state === 'off' ? '原声直通' : app ? '等待 ' + app + ' 出声…' : '等待网页出声…';
    return { active: !!web.owner, owner: web.owner, source: web.source, supported, enabled, live, state: web.state, label };
  }
  // Where the listener stands and looks, for the page's sound: at most 20 times a second, and only when it changed.
  function tellNative(view, roomName, eye) {
    const now = Date.now(), home = ROOM[web.owner];
    if (now - web.at < 50) return;
    web.at = now;
    const p = roomName === undefined || roomName === home.name ? pose(view, eye) : [...home.ear, 0, 0, -1];
    if (!p) return;
    const round = (v, grid) => Math.round(v * grid) / grid + 0;
    web.pose = [round(Math.atan2(p[3], -p[5]), 100), round(p[0], 20), round(p[2], 20)];     // 0 looks north, + turns right
    postNative();
  }
  function getState() {
    loadPrefs();
    return { mode: prefs.mode, preset: presetFor(room), device: prefs.device, depth: prefs.depth, room, active: running(), channels: room === 'cinema' && buses.cinema?.multi ? 6 : 2 };
  }
  function onChange(fn) {
    if (typeof fn !== 'function') return () => {};
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  // ------------------------------------------------------------ public: the listener
  // The column-major view matrix: rows are right, up and back; the eye is -Rᵀt. Same handedness as spatial-voice.js.
  function pose(view, eye) {
    if (!view || view.length < 16) return null;
    const [x, y, z] = [view[12], view[13], view[14]];
    const at = eye && finite(eye.x) && finite(eye.y) && finite(eye.z) ? [eye.x, eye.y, eye.z]
      : [0, 4, 8].map(k => -(view[k] * x + view[k + 1] * y + view[k + 2] * z));
    const out = [...at, -view[2], -view[6], -view[10], view[1], view[5], view[9]];
    return out.every(finite) && Math.hypot(out[3], out[4], out[5]) > 0.5 && Math.hypot(out[6], out[7], out[8]) > 0.5 ? out : null;
  }
  /* The speakers never move. Everywhere in the hall the stage pair plays alone, evenly left and right; within
     5.5 m of the console its pair joins in, at equal power and never above 0.55. */
  function placeHall(at) {
    const bus = buses.hall;
    if (!bus) return;
    const near = Math.hypot(...CONSOLE_AT.map((v, i) => at[i] - v)), t = Math.max(0, Math.min(1, 1 - near / CONSOLE_REACH));
    const console = sweep ? 0 : CONSOLE_MOST * t * t * (3 - 2 * t);
    for (const [{ gain: param }, value] of [[bus.stageGain, Math.sqrt(1 - console * console)], [bus.consoleGain, console]]) {
      if (bus.placed && param.setTargetAtTime) param.setTargetAtTime(value, ctx.currentTime, 0.16);
      else param.value = value;
    }
    const out = outdoorAcoustics(at[0], at[2]), open = (ctx.sampleRate || 48000) / 2;
    for (const [param, value] of [[bus.doorway.frequency, at[2] > DOOR_Z ? Math.min(out.cutoff, open) : open],
      [bus.outGain.gain, out.gain], [bus.roomOut.gain, out.room], [bus.galleryOut.gain, out.room]]) {
      if (bus.placed && param.setTargetAtTime) param.setTargetAtTime(value, ctx.currentTime, 0.16);
      else param.value = value;
    }
    bus.placed = true;
  }
  /* Image sources: a wall `d` metres away answers 2d / 343 s later (never sooner than 14 ms: earlier it would only
     colour the direct sound). Turning the head turns the walls too, so each bounce is panned by where its wall lies
     now; the other ear always hears a little of it, or the bounce would sit on the ear instead of on the wall. */
  function placeWalls(bus, at) {
    const { half } = ROOM[bus.name].wall, x = Math.max(-half, Math.min(half, at[0])), across = -at[5] / (Math.hypot(at[3], at[5]) || 1);
    bus.bounce.forEach(({ delay, left, right }, i) => {
      const angle = ((i ? across : -across) + 1) * Math.PI / 4;
      const late = Math.max(0.014, Math.min(0.048, 2 * (i ? half - x : x + half) / 343)), l = Math.cos(angle), r = Math.sin(angle);
      for (const [param, value] of [[delay.delayTime, late], [left.gain, l + WALL_BLEED * r], [right.gain, r + WALL_BLEED * l]]) {
        if (bus.walled && param.setTargetAtTime) param.setTargetAtTime(value, ctx.currentTime, 0.08);
        else param.value = value;
      }
    });
    bus.walled = true;
  }
  function updateListener(view, roomName, eye) {
    if (web.owner) tellNative(view, roomName, eye);
    if (!ctx || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    if (lastStep >= 0 && now - lastStep < STEP_S) return;
    try {
      const home = ROOM[room];
      const next = roomName === undefined || roomName === home.name || roomName === room ? pose(view, eye)
        :[...home.ear, 0, 0, -1, 0, 1, 0];              // heard from another room: an even picture, not a wrong one
      if (!next) return;
      lastStep = now;
      if (buses.cinema?.probe && !buses.cinema.multi && level(buses.cinema.probe) > 0.002) setMulti(buses.cinema, true);
      if (lastPose && next.every((v, i) => Math.abs(v - lastPose[i]) < 1e-3)) return;
      const first = !lastPose, l = ctx.listener;
      lastPose = next;
      if (l.positionX) {
        [l.positionX, l.positionY, l.positionZ, l.forwardX, l.forwardY, l.forwardZ, l.upX, l.upY, l.upZ]
          .forEach((param, i) => glide(param, next[i], first));
      } else {
        l.setPosition?.(next[0], next[1], next[2]);
        l.setOrientation?.(...next.slice(3));
      }
      if (buses[room]) placeWalls(buses[room], next);
      if (room === 'hall') placeHall(next);
    } catch { /* an engine without a movable listener keeps its default */ }
  }

  // ------------------------------------------------------------ public: meters
  const wave = new Float32Array(256);
  function level(node) {
    if (!node.getFloatTimeDomainData) return 0;
    node.getFloatTimeDomainData(wave);
    let sum = 0;
    for (let i = 0; i < wave.length; i++) sum += wave[i] * wave[i];
    const rms = Math.sqrt(sum / wave.length);
    return finite(rms) ? rms : 0;
  }
  // 16 bands, 60 Hz to 16 kHz, logarithmic, 0..1. false: nothing is sounding (the array is zeroed).
  function getSpectrum(out) {
    if (!out || !(out.length > 0)) return false;
    const n = Math.min(BANDS, out.length);
    for (let i = 0; i < out.length; i++) out[i] = 0;
    if (!running() || !analyser) return nativeSpectrum(out, n);
    try {
      const size = analyser.frequencyBinCount || 128;
      if (!bytes || bytes.length !== size) bytes = new Uint8Array(size);
      analyser.getByteFrequencyData(bytes);
      const bin = (ctx.sampleRate || 48000) / 2 / size, edge = i => 60 * Math.pow(16000 / 60, i / BANDS) / bin;
      let peak = 0;
      for (let i = 0; i < n; i++) {
        const a = edge(i), b = edge(i + 1);
        let v = 0;
        if (b - a < 1.5) {                               // narrower than a bin: read between two
          const m = (a + b) / 2, k = Math.min(size - 2, Math.floor(m));
          v = bytes[k] + (bytes[k + 1] - bytes[k]) * Math.min(1, m - k);
        } else for (let k = Math.floor(a); k < Math.min(size, Math.ceil(b)); k++) v = Math.max(v, bytes[k]);
        out[i] = Math.max(0, Math.min(1, v / 255 * (0.92 + i * 0.012)));
        peak = Math.max(peak, out[i]);
      }
      return peak > 0.02 || nativeSpectrum(out, n);
    } catch { return false; }
  }
  /* A tapped app or page is heard by the Mac, not by this page, which gets only each speaker's loudness. The
     bands are drawn from those: a picture that moves with the music, not a measured spectrum. */
  function nativeSpectrum(out, n) {
    if (!web.owner || web.state !== 'live' || sweep || !web.levels || Date.now() - web.levelsAt >= 500) return false;
    const v = web.levels, low = v.LFE || 0, mid = Math.max(v.L || 0, v.R || 0, v.C || 0);
    const high = Math.max(v.Top || 0, v.Ls || 0, v.Lb || 0, v.galNW || 0, v.galNE || 0);
    const t = Date.now() / 1000;
    let peak = 0;
    for (let i = 0; i < n; i++) {
      const at = i / (BANDS - 1), base = at < 0.5 ? low + (mid - low) * at * 2 : mid + (high - mid) * (at - 0.5) * 2;
      out[i] = Math.max(0, Math.min(1, base * (0.82 + 0.18 * Math.sin(t * (5 + i % 5) + i * 1.7))));
      peak = Math.max(peak, out[i]);
    }
    return peak > 0.02;
  }
  const loudness = v => (v > 1e-4 ? Math.max(0, Math.min(1, (20 * Math.log10(v) + 54) / 48)) : 0);
  // What each speaker is being fed. Only headphones mode has more than a left and a right.
  function getChannelLevels() {
    const out = { L: 0, C: 0, R: 0, LFE: 0, Ls: 0, Rs: 0, Lb: 0, Rb: 0, Top: 0 };
    if (room === 'hall') for (const [id] of GALLERY) out[id] = 0;
    if (web.owner && web.state === 'live' && !sweep) return web.levels && Date.now() - web.levelsAt < 500 ? { ...out, ...web.levels } : out;
    const bus = buses[room];
    if (!running() || !bus) return out;
    try {
      for (const id of prefs.mode === 'headphones' || sweep ? Object.keys(bus.meters) : ['L', 'R']) {
        out[id] = loudness(level(bus.meters[id]));
      }
    } catch { /* silence */ }
    return out;
  }

  root.houseAudioStage = Object.freeze({
    MODES, PRESETS, DEVICES, DEPTHS, LAYOUT, outdoorAcoustics, attachMedia, attachStream, getInput, tap, setRoom, setMode, setPreset, setDevice, setDepth, getState, onChange,
    runChannelSweep, stopChannelSweep,
    updateListener, getSpectrum, getChannelLevels, getContext: () => ctx,
    setWebSource, setWebTap, webStatus, watchLevels, onNativeTap,
  });
})();
