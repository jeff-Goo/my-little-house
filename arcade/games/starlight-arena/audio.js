/* 「砂城」 sound: Web Audio only. Recordings are fetched and decoded two at a time in the background;
   every name also has a synthesised recipe, so the game sounds complete with an empty sfx/. */
(() => {
  'use strict';
  // Listed in decode order: guns, then steps, then the rest.
  const FILES = Object.freeze({ 'ak-shot': 'ak47', 'm4-shot': 'm4s', 'awp-shot': 'awp', 'deagle-shot': 'deagle',
    'usp-shot': 'usp', 'pistol-shot': 'glock', 'mag-in': 'reload', 'bolt-rack': 'bolt', 'knife-swing': 'knife',
    'step-stone-1': 'step-stone-1', 'step-stone-2': 'step-stone-2', 'step-sand-1': 'step-sand-1', 'step-wood-1': 'step-wood-1',
    'headshot-dink': 'headshot-dink', 'body-hit': 'body-hit', 'he-boom': 'he-boom', 'smoke-hiss': 'smoke-hiss' });
  const fileOf = name => FILES[name] + '.m4a';
  // Layers: n = filtered noise [type, freq, q, seconds, gain, delay]; t = tone [wave, from, to, seconds, gain, delay].
  const n = (type, freq, q, dur, gain, at = 0) => ({ type, freq, q, dur, gain, at });
  const o = (wave, from, to, dur, gain, at = 0) => ({ wave, from, to, dur, gain, at });
  const shot = (body, weight, tail) => [n('highpass', 2500, .7, .002, .5 * weight), n('bandpass', body, .8, .09, .9 * weight),
    o('sine', 60, 40, .14, .8 * weight), n('lowpass', tail, .5, .45, .25 * weight, .02)];
  const RECIPES = Object.freeze({
    'ak-shot': shot(900, 1, 1400), 'm4-shot': shot(1500, .45, 900), 'awp-shot': shot(600, 1.2, 1100),
    'deagle-shot': shot(800, 1.1, 1500), 'usp-shot': shot(1700, .38, 800), 'pistol-shot': shot(1400, .7, 1600),
    'mag-out': [n('bandpass', 1800, 3, .05, .35), n('lowpass', 500, 1, .08, .25, .03)],
    'mag-in': [n('bandpass', 1300, 3, .04, .4), o('square', 180, 90, .05, .15, .03), n('highpass', 3000, 1, .02, .3, .05)],
    'bolt-rack': [n('bandpass', 2600, 4, .04, .4), n('bandpass', 1700, 4, .05, .45, .11)],
    'awp-bolt': [n('bandpass', 2200, 5, .05, .4, .25), n('bandpass', 900, 3, .1, .3, .42), n('bandpass', 2400, 5, .05, .45, .78)],
    'slide-rack': [n('bandpass', 2900, 5, .035, .35), n('bandpass', 2100, 5, .04, .4, .07)],
    'dry-fire': [n('highpass', 3500, 2, .012, .35)], draw: [n('bandpass', 1100, 1, .09, .2), n('highpass', 4000, 1, .02, .15, .09)],
    'knife-swing': [n('bandpass', 1600, 2, .14, .35)], 'knife-hit': [o('sine', 190, 60, .12, .5), n('lowpass', 1200, 1, .06, .4)],
    'step-stone-1': [n('lowpass', 900, 1, .06, .35)], 'step-stone-2': [n('lowpass', 1050, 1, .055, .33)],
    'step-wood-1': [o('sine', 210, 120, .06, .25), n('lowpass', 700, 1, .05, .25)],
    'step-sand-1': [n('bandpass', 2400, .6, .09, .18)],
    land: [o('sine', 120, 50, .12, .5), n('lowpass', 800, 1, .1, .35)],
    'headshot-dink': [o('sine', 2100, 2090, .14, .3), o('sine', 3400, 3380, .12, .22), o('sine', 5200, 5170, .09, .14)],
    'body-hit': [n('lowpass', 1600, 1, .05, .45), o('sine', 160, 80, .07, .3)],
    'hit-tick': [o('triangle', 1500, 1200, .035, .22)], 'kill-thump': [o('sine', 130, 45, .22, .7), o('triangle', 660, 990, .12, .16, .04)],
    ricochet: [o('sine', 3200, 900, .18, .12), n('highpass', 3000, 1, .03, .2)],
    'shell-drop': [o('sine', 5200, 5100, .05, .06), o('sine', 6400, 6300, .04, .05, .07)],
    'nade-pin': [n('highpass', 4200, 3, .03, .3)], 'nade-bounce': [o('sine', 700, 300, .07, .3)],
    'flash-bang': [n('highpass', 800, .5, .2, .8), o('sine', 3200, 3200, 1.2, .08)],
    'he-boom': [o('sine', 70, 28, .6, .9), n('lowpass', 900, .5, .7, .8)], 'smoke-hiss': [n('highpass', 2600, .5, 1.4, .25)],
    'c4-plant': [o('square', 900, 900, .08, .12), o('square', 1200, 1200, .08, .12, .14)],
    'c4-beep': [o('square', 1850, 1850, .07, .14)], 'c4-disarm': [n('bandpass', 2200, 6, .05, .3), o('sine', 900, 1400, .2, .18, .1)],
    'c4-boom': [o('sine', 55, 22, 1.2, 1), n('lowpass', 700, .5, 1.4, 1)],
    'buy-click': [o('triangle', 900, 1300, .05, .18)], 'round-start': [o('triangle', 523, 523, .18, .2), o('triangle', 784, 784, .3, .2, .16)],
    'round-win': [o('triangle', 523, 523, .14, .2), o('triangle', 659, 659, .14, .2, .12), o('triangle', 1047, 1047, .4, .2, .24)],
    'round-lose': [o('triangle', 392, 392, .2, .2), o('triangle', 294, 262, .45, .2, .18)],
    'c4-warn': [o('square', 1318, 1318, .12, .18), o('square', 988, 988, .16, .18, .16), o('square', 1318, 1318, .12, .18, .36)],
    'nade-throw': [n('bandpass', 900, 1.4, .16, .3)],
    'station-on': [o('sine', 880, 1320, .14, .16)],
  });
  const NAMES = Object.freeze(Object.keys(RECIPES));
  // Which mixer strip a name belongs to; anything not listed is part of the world.
  const BUSES = Object.freeze(['guns', 'steps', 'world', 'ui']);
  const busOf = name => /-shot$|^(mag-|bolt-|awp-bolt|slide-|dry-|draw|knife-|shell-)/.test(name) ? 'guns'
    : /^step-|^land$/.test(name) ? 'steps'
    : /^(hit-tick|kill-thump|buy-click|station-on|round-|c4-warn)/.test(name) ? 'ui' : 'world';
  const stepName = (surface, foot) => surface === 'sand' ? 'step-sand-1' : surface === 'wood' ? 'step-wood-1' : 'step-stone-' + (1 + (foot & 1));
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const VOICES = 28;
  // Sounds asked for while the context is waking: a few, and only for a moment.
  const HELD = 8, FRESH = 150;

  let context = null, master = null, limiter = null, deaf = null, noise = null, loading = 0, queued = false, muted = false, volume = .9;
  const strips = {}, mix = { guns: 1, steps: 1, world: 1, ui: 1 };
  const buffers = new Map(), waiting = [], voices = [], held = [], ear = { x: 0, y: 0, z: 0 };
  const wall = () => globalThis.performance?.now?.() ?? Date.now();     // currentTime stands still while suspended
  const safe = fn => { try { return fn(); } catch { return undefined; } };

  function pump() {
    while (loading < 2 && waiting.length) {
      const name = waiting.shift();
      loading++;
      const done = () => { loading--; setTimeout(pump, 20); };
      globalThis.fetch('./sfx/' + fileOf(name))
        .then(response => { if (!response.ok) throw new Error('missing'); return response.arrayBuffer(); })
        .then(data => new Promise((ok, no) => context.decodeAudioData(data, ok, no)?.catch?.(no)))
        .then(buffer => { buffers.set(name, buffer); done(); }, done);
    }
  }
  const wake = () => safe(() => context.resume()?.catch?.(() => {}));
  function flush() {
    if (context.state !== 'running') return;
    const now = wall();
    for (const s of held.splice(0)) if (now - s.at < FRESH) play(s.name, s.options);
  }
  // Build the graph and start decoding. Safe to call on every gesture.
  function unlock() {
    const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!context && typeof Context === 'function') safe(() => {
      context = new Context({ latencyHint: 'interactive' });
      if (context.addEventListener) context.addEventListener('statechange', flush);
      else context.onstatechange = flush;
      master = context.createGain();
      master.gain.value = muted ? 0 : volume;
      for (const name of BUSES) {
        strips[name] = context.createGain();
        strips[name].gain.value = mix[name];
        strips[name].connect(master);
      }
      // A limiter, not a compressor: it should only catch peaks, never pump on a single shot.
      limiter = context.createDynamicsCompressor();
      limiter.threshold.value = -6; limiter.ratio.value = 12; limiter.attack.value = .003; limiter.release.value = .12;
      // A flash closes this filter for a while.
      deaf = context.createBiquadFilter();
      deaf.type = 'lowpass'; deaf.frequency.value = 20000;
      master.connect(deaf);
      deaf.connect(limiter);
      limiter.connect(context.destination);
      noise = context.createBuffer(1, context.sampleRate, context.sampleRate);
      const data = noise.getChannelData(0);
      for (let i = 0, seed = 7; i < data.length; i++) { seed = (seed * 16807) % 2147483647; data[i] = seed / 1073741823.5 - 1; }
    });
    if (!context) return;
    if (context.state !== 'running') wake();
    if (!queued && typeof globalThis.fetch === 'function' && globalThis.location?.protocol !== 'file:') {
      queued = true;
      waiting.push(...Object.keys(FILES));
      pump();
    }
  }
  function layer(l, out, when, rate) {
    const gain = context.createGain(), at = when + l.at;
    gain.gain.setValueAtTime(.0001, at);
    gain.gain.exponentialRampToValueAtTime(l.gain, at + .002);
    gain.gain.exponentialRampToValueAtTime(.0001, at + l.dur);
    let source;
    if (l.wave) {
      source = context.createOscillator();
      source.type = l.wave;
      source.frequency.setValueAtTime(l.from * rate, at);
      source.frequency.exponentialRampToValueAtTime(l.to * rate, at + l.dur);
      source.connect(gain);
      source.start(at);
    } else {
      source = context.createBufferSource();
      source.buffer = noise;
      source.loop = true;
      const filter = context.createBiquadFilter();
      filter.type = l.type; filter.frequency.value = l.freq * rate; filter.Q.value = l.q;
      source.connect(filter);
      filter.connect(gain);
      source.start(at, (l.freq % 97) / 100);
    }
    source.stop(at + l.dur + .02);
    gain.connect(out);
    return source;
  }
  // options: { at: [x, y, z], volume, occluded, rate }. Without `at` the sound is our own: dry and unpanned.
  function play(name, options = {}) {
    const recipe = RECIPES[name];
    if (!recipe || !context || muted) return false;
    if (context.state !== 'running') {
      wake();
      held.push({ name, options, at: wall() });
      if (held.length > HELD) held.shift();
      return false;
    }
    safe(() => {
      const now = context.currentTime, own = !options.at, ownShot = own && name.endsWith('-shot');
      const out = context.createGain();
      out.gain.value = (options.volume ?? (ownShot ? .85 : 1)) * (options.occluded ? .65 : 1);
      let distance = 0, input = out, tail = out;
      if (options.at) {
        const [x, y, z] = options.at;
        distance = Math.hypot(x - ear.x, y - ear.y, z - ear.z);
      }
      // Air takes the top off far sounds; a wall takes much more.
      if (options.at || options.occluded) {
        let cutoff = clamp(20000 * Math.exp(-distance / 26), 1600, 20000);
        if (options.occluded) cutoff = Math.max(700, cutoff * .35);
        input = context.createBiquadFilter();
        input.type = 'lowpass'; input.frequency.value = cutoff;
        input.connect(out);
      }
      if (options.at) {
        const panner = context.createPanner(), [x, y, z] = options.at;
        panner.panningModel = 'equalpower'; panner.distanceModel = 'inverse'; panner.refDistance = 5; panner.rolloffFactor = 1.1;
        if (panner.positionX) { panner.positionX.value = x; panner.positionY.value = y; panner.positionZ.value = z; }
        else panner.setPosition(x, y, z);
        tail.connect(panner); tail = panner;
      }
      tail.connect(strips[busOf(name)]);
      const rate = options.rate ?? (ownShot ? .985 + Math.random() * .03 : .97 + Math.random() * .06);
      const buffer = buffers.get(name), sources = [];
      if (buffer) {
        const source = context.createBufferSource();
        source.buffer = buffer;
        source.playbackRate.value = rate;
        source.connect(input);
        source.start(now);
        sources.push(source);
      } else {
        // A recording still on its way gets only the noise of its stand-in: a lone sine beep sounds like a toy.
        for (const l of recipe) if (!(name in FILES && l.wave)) sources.push(layer(l, input, now, rate));
      }
      const voice = { distance, started: now, sources };
      voices.push(voice);
      for (let i = voices.length - 1; i >= 0; i--) if (now - voices[i].started > 4) voices.splice(i, 1);
      if (voices.length > VOICES) {
        // Steal the oldest of the farthest.
        let worst = 0;
        for (let i = 1; i < voices.length; i++) if (voices[i].distance > voices[worst].distance) worst = i;
        for (const s of voices[worst].sources) safe(() => s.stop());
        voices.splice(worst, 1);
      }
    });
    return true;
  }
  function listen(x, y, z, yaw) {
    ear.x = x; ear.y = y; ear.z = z;
    const l = context?.listener;
    if (!l) return;
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    if (l.positionX) {
      l.positionX.value = x; l.positionY.value = y; l.positionZ.value = z;
      l.forwardX.value = fx; l.forwardY.value = 0; l.forwardZ.value = fz; l.upX.value = 0; l.upY.value = 1; l.upZ.value = 0;
    } else safe(() => { l.setPosition(x, y, z); l.setOrientation(fx, 0, fz, 0, 1, 0); });
  }
  // Flashbang: the world goes dull and a 3.2 kHz ring rides over it, both easing back over `seconds`.
  function deafen(seconds) {
    if (!context || muted || context.state !== 'running' || seconds <= 0) return;
    safe(() => {
      const now = context.currentTime, f = deaf.frequency;
      f.cancelScheduledValues(now);
      f.setValueAtTime(500, now);
      f.setValueAtTime(500, now + seconds * .45);
      f.exponentialRampToValueAtTime(20000, now + seconds);
      const ring = context.createOscillator(), gain = context.createGain();
      ring.frequency.value = 3200;
      gain.gain.setValueAtTime(Math.min(.16, .04 * seconds) * volume, now);
      gain.gain.exponentialRampToValueAtTime(.0001, now + seconds);
      ring.connect(gain);
      gain.connect(limiter);
      ring.start(now);
      ring.stop(now + seconds + .05);
    });
  }
  const level = () => { if (master) master.gain.value = muted ? 0 : volume; };
  const setMuted = value => { muted = !!value; if (muted) held.length = 0; level(); };
  const setVolume = value => { volume = Math.max(0, Math.min(1, value)); level(); };

  function setMix(name, value) {
    if (!BUSES.includes(name) || !Number.isFinite(value)) return;
    mix[name] = clamp(value, 0, 1);
    if (strips[name]) strips[name].gain.value = mix[name];
  }

  globalThis.ArenaAudio = Object.freeze({ FILES, NAMES, RECIPES, BUSES, busOf, stepName, unlock, play, listen, deafen, setMuted, setVolume,
    setMix, isMuted: () => muted });
})();
