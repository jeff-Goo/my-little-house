/* Temple sound, Web Audio only. Over http(s) each recording is decoded once, two at a time in the
   background, into an AudioBuffer. Everything without a recording, and any recording that is not (yet)
   there, is synthesised. Media elements are used only from file:, made when first needed. */
(() => {
  'use strict';
  const AMBIENCE = 'temple-ambience';
  // name: [volume, seconds between repeats]
  const RECORDED = Object.freeze({
    jump: [0.35, 0.05], 'fire-sizzle': [0.6, 0.3], 'water-splash': [0.55, 0.3], 'gem-chime': [0.6, 0.05],
    'lever-clunk': [0.7, 0.1], 'stone-door': [0.45, 0.5], 'portal-whoosh': [0.55, 0.2], 'door-chime': [0.6, 0.4],
    'victory-fanfare': [0.7, 1],
  });
  const NAMES = Object.freeze([...Object.keys(RECORDED), AMBIENCE]);
  const LOOP_VOLUME = 0.28;
  /* Synthesised voices: a list of [wave, from Hz, to Hz, start s, length s, peak]; wave 'noise' is
     filtered noise whose Hz values are the filter's. */
  const SYNTH = Object.freeze({
    land: [['noise', 420, 120, 0, 0.11, 0.22]],
    'step-fire': [['noise', 1400, 700, 0, 0.05, 0.07]],
    'step-ice': [['sine', 1250, 900, 0, 0.05, 0.035], ['noise', 3200, 2400, 0, 0.03, 0.03]],
    'step-stone': [['noise', 600, 300, 0, 0.045, 0.08]],
    plate: [['square', 180, 130, 0, 0.09, 0.09], ['sine', 660, 660, 0.04, 0.12, 0.07]],
    'plate-up': [['square', 140, 170, 0, 0.07, 0.05]],
    scrape: [['noise', 330, 260, 0, 0.16, 0.12]],
    mirror: [['triangle', 1900, 1500, 0, 0.05, 0.1], ['triangle', 2600, 2600, 0.05, 0.08, 0.06]],
    lock: [['sine', 660, 660, 0, 0.5, 0.09], ['sine', 990, 990, 0.07, 0.5, 0.08], ['sine', 1320, 1320, 0.14, 0.6, 0.07]],
    melt: [['noise', 2600, 500, 0, 0.35, 0.1], ['sine', 700, 240, 0.05, 0.18, 0.05]],
    freeze: [['triangle', 1400, 2800, 0, 0.18, 0.06], ['noise', 5200, 7000, 0, 0.12, 0.05]],
    goo: [['sawtooth', 190, 60, 0, 0.45, 0.1], ['noise', 500, 140, 0.05, 0.4, 0.16]],
    'sting-S': [['triangle', 784, 784, 0, 0.18, 0.13], ['triangle', 988, 988, 0.13, 0.18, 0.13], ['triangle', 1175, 1175, 0.26, 0.18, 0.13], ['triangle', 1568, 1568, 0.39, 0.7, 0.15]],
    'sting-A': [['triangle', 659, 659, 0, 0.2, 0.12], ['triangle', 880, 880, 0.15, 0.2, 0.12], ['triangle', 1319, 1319, 0.3, 0.55, 0.12]],
    'sting-B': [['triangle', 523, 523, 0, 0.2, 0.12], ['triangle', 784, 784, 0.17, 0.45, 0.12]],
    // stand-ins for the recordings
    jump: [['square', 260, 520, 0, 0.12, 0.06]],
    'fire-sizzle': [['noise', 4200, 900, 0, 0.6, 0.2]],
    'water-splash': [['noise', 1600, 300, 0, 0.45, 0.24]],
    'gem-chime': [['sine', 1320, 1320, 0, 0.22, 0.12], ['sine', 1980, 1980, 0.07, 0.3, 0.09]],
    'lever-clunk': [['square', 210, 90, 0, 0.09, 0.12], ['noise', 900, 400, 0.05, 0.08, 0.14]],
    'stone-door': [['noise', 220, 140, 0, 0.7, 0.3]],
    'portal-whoosh': [['noise', 300, 3200, 0, 0.35, 0.16], ['sine', 220, 880, 0, 0.3, 0.07]],
    'door-chime': [['sine', 880, 880, 0, 0.4, 0.1], ['sine', 1109, 1109, 0.12, 0.5, 0.09]],
    'victory-fanfare': [['triangle', 523, 523, 0, 0.16, 0.12], ['triangle', 659, 659, 0.14, 0.16, 0.12], ['triangle', 784, 784, 0.28, 0.16, 0.12], ['triangle', 1047, 1047, 0.42, 0.8, 0.14]],
  });
  // Continuous beds: [filter type, Hz, volume].
  const BEDS = Object.freeze({ lift: ['bandpass', 170, 0.16], fan: ['bandpass', 750, 0.07], torch: ['lowpass', 260, 0.05] });

  const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
  const local = globalThis.location?.protocol === 'file:';
  const web = !local && typeof globalThis.fetch === 'function' && typeof Context === 'function';
  const buffers = new Map(), failed = new Set(), waiting = [], elements = new Map(), playedAt = new Map(), beds = new Map();
  let context = null, master = null, hiss = null, loop = null, loading = 0, loaded = false;
  let muted = false, unlocked = false, wantLoop = false;

  const safe = fn => { try { return fn(); } catch { return undefined; } };
  const fileOf = name => name + '.m4a';

  function audioContext() {
    if (context || typeof Context !== 'function') return context;
    context = safe(() => new Context()) || null;
    if (context) safe(() => {
      master = context.createGain();
      master.gain.value = muted ? 0 : 1;
      master.connect(context.destination);
    });
    return context;
  }
  const resume = () => { if (context && context.state !== 'running') safe(() => context.resume?.()?.catch?.(() => {})); };

  function pump() {
    while (loading < 2 && waiting.length) {
      const name = waiting.shift();
      loading++;
      const done = () => { loading--; setTimeout(pump, 20); };
      globalThis.fetch('./sfx/' + fileOf(name))
        .then(response => { if (!response.ok) throw new Error('missing'); return response.arrayBuffer(); })
        .then(data => new Promise((ok, no) => context.decodeAudioData(data, ok, no)?.catch?.(no)))
        .then(buffer => { buffers.set(name, buffer); if (name === AMBIENCE) keepLoop(); done(); },
          () => { failed.add(name); done(); });
    }
  }
  function load() {
    if (loaded || !web || !audioContext()) return;
    loaded = true;
    waiting.push(...NAMES);
    pump();
  }

  // ---- file: only
  function element(name) {
    if (!local || typeof globalThis.Audio !== 'function') return null;
    let el = elements.get(name);
    if (!el) {
      el = safe(() => new globalThis.Audio('./sfx/' + fileOf(name))) || null;
      if (!el) return null;
      el.loop = name === AMBIENCE;
      elements.set(name, el);
    }
    el.volume = name === AMBIENCE ? LOOP_VOLUME : RECORDED[name][0];
    el.muted = muted;
    return el;
  }

  // ---- synthesis
  function noiseBuffer() {
    if (hiss) return hiss;
    const rate = context.sampleRate || 44100;
    hiss = context.createBuffer(1, rate, rate);
    const data = hiss.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    return hiss;
  }
  function synth(name, pitch = 1) {
    const voices = SYNTH[name];
    if (!voices || !audioContext()) return false;
    resume();
    return !!safe(() => {
      for (const [wave, from, to, start, length, peak] of voices) {
        const at = context.currentTime + start, gain = context.createGain();
        gain.gain.setValueAtTime(0.0001, at);
        gain.gain.exponentialRampToValueAtTime(peak, at + 0.008);
        gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
        let source, pitched;
        if (wave === 'noise') {
          source = context.createBufferSource();
          source.buffer = noiseBuffer();
          const filter = context.createBiquadFilter();
          filter.type = 'bandpass';
          pitched = filter.frequency;
          source.connect(filter);
          filter.connect(gain);
        } else {
          source = context.createOscillator();
          source.type = wave;
          pitched = source.frequency;
          source.connect(gain);
        }
        pitched.setValueAtTime(from * pitch, at);
        pitched.exponentialRampToValueAtTime(to * pitch, at + length);
        gain.connect(master);
        source.start(at);
        source.stop(at + length + 0.03);
      }
      return true;
    });
  }

  // A recording if it is ready, else its synthesised stand-in.
  function play(name, pitch = 1, at = Date.now()) {
    if (muted || !unlocked || (!RECORDED[name] && !SYNTH[name])) return false;
    const gap = RECORDED[name]?.[1] ?? (name.startsWith('step') ? 0.09 : name === 'scrape' ? 0.14 : 0.06);
    if (at - (playedAt.get(name) ?? -Infinity) < gap * 1000) return false;
    playedAt.set(name, at);
    if (!RECORDED[name]) return synth(name, pitch);
    const el = element(name);
    if (el) {
      safe(() => { el.currentTime = 0; el.playbackRate = pitch; });
      safe(() => el.play()?.catch?.(() => {}));
      return true;
    }
    const buffer = buffers.get(name);
    if (!buffer) return synth(name, pitch);
    resume();
    return !!safe(() => {
      const source = context.createBufferSource(), gain = context.createGain();
      source.buffer = buffer;
      source.playbackRate.value = pitch;
      gain.gain.value = RECORDED[name][0];
      source.connect(gain);
      gain.connect(master);
      source.onended = () => { source.disconnect(); gain.disconnect(); };
      source.start(0);
      return true;
    });
  }

  // ---- continuous sounds
  function bed(name, on) {
    const running = beds.get(name), want = !!on && unlocked && !muted && !!BEDS[name];
    if (want && !running && audioContext()) safe(() => {
      const [type, hz, volume] = BEDS[name];
      const source = context.createBufferSource(), filter = context.createBiquadFilter(), gain = context.createGain();
      source.buffer = noiseBuffer();
      source.loop = true;
      filter.type = type;
      filter.frequency.value = hz;
      gain.gain.value = volume;
      source.connect(filter); filter.connect(gain); gain.connect(master);
      source.start(0);
      beds.set(name, { source, gain });
    });
    else if (!want && running) {
      safe(() => running.source.stop());
      safe(() => running.gain.disconnect());
      beds.delete(name);
    }
  }
  function keepLoop() {
    const on = wantLoop && unlocked && !muted;
    bed('torch', on);
    if (local) {
      const el = on ? element(AMBIENCE) : elements.get(AMBIENCE);
      if (!el) return;
      if (!on) safe(() => el.pause());
      else if (el.paused !== false) safe(() => el.play()?.catch?.(() => {}));
      return;
    }
    if (on && !loop && buffers.has(AMBIENCE)) safe(() => {
      resume();
      const source = context.createBufferSource(), gain = context.createGain(), buffer = buffers.get(AMBIENCE);
      source.buffer = buffer;
      source.loop = true;
      // AAC pads both ends with near-silence: loop inside it.
      if (buffer.duration > 1) { source.loopStart = 0.1; source.loopEnd = buffer.duration - 0.1; }
      gain.gain.value = LOOP_VOLUME;
      source.connect(gain);
      gain.connect(master);
      source.start(0);
      loop = { source, gain };
    });
    else if (!on && loop) {
      safe(() => loop.source.stop());
      safe(() => loop.gain.disconnect());
      loop = null;
    }
  }

  // One cue from the watcher: { name, el, why }.
  function cue({ name, el, why }) {
    const pitch = el === 'ice' ? 1.18 : 1;
    if (name === 'jump') play('jump', pitch);
    else if (name === 'land') play('land', pitch);
    else if (name === 'step') play(el === 'fire' ? 'step-fire' : el === 'ice' ? 'step-ice' : 'step-stone');
    else if (name === 'gem') play('gem-chime', pitch);
    else if (name === 'lever') play('lever-clunk');
    else if (name === 'gate') play('stone-door');
    else if (name === 'portal') play('portal-whoosh', pitch);
    else if (name === 'door') play('door-chime', pitch);
    else if (name === 'clear') play('victory-fanfare');
    else if (name === 'die') {
      if (why === 'goo') play('goo');
      else if (why === 'water') { play('water-splash'); play('fire-sizzle'); }
      else play('fire-sizzle', pitch);
    } else play(name);
  }
  const medal = m => play('sting-' + m);

  function unlock() {
    unlocked = true;
    audioContext();
    load();
    resume();
    keepLoop();
  }
  function ambience(on) { wantLoop = !!on; if (wantLoop && unlocked) load(); keepLoop(); }
  function quiet() { for (const name of [...beds.keys()]) if (name !== 'torch') bed(name, false); }
  function setMuted(value) {
    muted = !!value;
    if (master) master.gain.value = muted ? 0 : 1;
    for (const el of elements.values()) el.muted = muted;
    if (muted) quiet();
    keepLoop();
    return muted;
  }
  function stopAll() {
    wantLoop = false;
    quiet();
    keepLoop();
    for (const el of elements.values()) safe(() => el.pause());
  }

  if (typeof globalThis.addEventListener === 'function') {
    for (const type of ['pointerdown', 'keydown']) globalThis.addEventListener(type, () => unlock(), { capture: true });
  }

  globalThis.FireIceAudio = Object.freeze({
    NAMES, SYNTH: Object.freeze(Object.keys(SYNTH)), load, unlock, play, cue, medal, bed, ambience, quiet, setMuted, stopAll,
    toggleMute: () => setMuted(!muted),
    isMuted: () => muted,
    stats: () => ({ web, decoded: buffers.size, failed: failed.size, elements: elements.size }),
  });
})();
