/* Tavern sound. Over http(s) every recording is decoded once into an AudioBuffer and played through
   Web Audio: starting a sound costs next to nothing, where seeking a media element stalls WKWebView.
   Media elements are only a fallback (file://, a failed download, tests), one per sound, made when
   first needed. Silent and error-free without either. */
(() => {
  'use strict';
  const FIRE = 0.26, DUCKED = 0.07, LATE = 1500;
  // name: [file, most copies at once, volume, vary pitch]
  const SOUNDS = Object.freeze({
    'card-shuffle': ['card-shuffle.m4a', 3, 0.7, true], 'card-fan': ['card-fan.m4a', 3, 0.6, true],
    'card-slide': ['card-slide.m4a', 4, 0.45, true], 'card-place': ['card-place.m4a', 4, 0.7, true],
    'card-shove': ['card-shove.m4a', 3, 0.7, true], 'chip-clink': ['chip-clink.m4a', 2, 0.6, false],
    'chip-spin': ['chip-spin.m4a', 2, 0.6, false], 'revolver-bang': ['revolver-bang.m4a', 2, 1.0, false],
    'door-creak': ['door-creak.m4a', 1, 0.35, false], 'table-knock': ['table-knock.m4a', 3, 0.85, true],
    'metal-cock': ['metal-cock.m4a', 2, 0.8, false], 'voice-chuckle': ['voice-chuckle.m4a', 3, 0.6, false],
    'voice-laugh': ['voice-laugh.m4a', 2, 0.65, false], 'voice-sigh': ['voice-sigh.m4a', 2, 0.7, false],
    'voice-liar': ['voice-liar.m4a', 2, 0.9, false], 'voice-liar-alt': ['voice-liar-alt.m4a', 2, 0.85, false],
    'revolver-spin': ['revolver-spin.m4a', 1, 0.75, false], 'revolver-dryfire': ['revolver-dryfire.m4a', 2, 0.95, false],
  });
  const LOOPS = Object.freeze({ 'tavern-fire': ['tavern-fire.m4a', FIRE], heartbeat: ['heartbeat.m4a', 0.8] });
  // Decoded first, so the opening seconds are never silent.
  const FIRST = ['card-slide', 'card-fan', 'card-place', 'chip-clink', 'door-creak', 'tavern-fire'];
  // Each mask speaks at its own pitch.
  const VOICE_RATES = Object.freeze({ fox: 1.12, owl: 1, wolf: 0.86, crow: 0.92 });
  const VOICE_GAP = 2600;
  let spokeAt = -Infinity;

  const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
  const web = typeof globalThis.fetch === 'function' && typeof Context === 'function' && globalThis.location?.protocol !== 'file:';
  const buffers = new Map(), failed = new Set(), waiting = [];
  const gains = new Map(), playing = new Map(), late = new Map(), elements = new Map();
  const loops = { 'tavern-fire': { want: false, source: null, gain: null }, heartbeat: { want: false, source: null, gain: null } };
  let context = null, master = null, drone = null, loading = 0, loaded = false;
  let muted = false, unlocked = false, ducked = false;

  const safe = fn => { try { return fn(); } catch { return undefined; } };
  const now = () => context.currentTime;
  const fileOf = name => (SOUNDS[name] || LOOPS[name])[0];
  const volumeOf = name => (name === 'tavern-fire' ? (ducked ? DUCKED : FIRE) : SOUNDS[name]?.[2] ?? LOOPS[name][1]);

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

  // ---- decoding, two files at a time in the background
  function arrived(name, buffer) {
    buffers.set(name, buffer);
    if (loops[name]) keep(name);
    const wish = late.get(name);
    late.delete(name);
    if (wish && Date.now() - wish.at < LATE) play(name, wish);
  }
  function pump() {
    while (loading < 2 && waiting.length) {
      const name = waiting.shift();
      loading++;
      const done = () => { loading--; setTimeout(pump, 20); };
      globalThis.fetch('./sfx/' + fileOf(name))
        .then(response => { if (!response.ok) throw new Error('missing'); return response.arrayBuffer(); })
        .then(data => new Promise((ok, no) => context.decodeAudioData(data, ok, no)?.catch?.(no)))
        .then(buffer => { arrived(name, buffer); done(); },
          () => { failed.add(name); late.delete(name); if (loops[name]) keep(name); done(); });
    }
  }
  function load() {
    if (loaded || !web || !audioContext()) return;
    loaded = true;
    waiting.push(...new Set([...FIRST, ...Object.keys(SOUNDS), ...Object.keys(LOOPS)]));
    pump();
  }

  // ---- the media-element fallback
  const usesElement = name => !web || !context || failed.has(name);
  function element(name) {
    if (typeof Audio !== 'function') return null;
    let el = elements.get(name);
    if (!el) {
      el = safe(() => new Audio('./sfx/' + fileOf(name))) || null;
      if (!el) return null;
      el.preload = 'auto';
      el.loop = !!LOOPS[name];
      elements.set(name, el);
    }
    el.volume = volumeOf(name);
    el.muted = muted;
    return el;
  }
  const start = el => safe(() => el.play()?.catch?.(() => {}));

  // ---- one-shots
  function channel(name) {
    let gain = gains.get(name);
    if (!gain) {
      gain = context.createGain();
      gain.gain.value = SOUNDS[name][2];
      gain.connect(master);
      gains.set(name, gain);
      playing.set(name, new Set());
    }
    return gain;
  }
  function play(name, { rate } = {}) {
    if (muted || !unlocked || !SOUNDS[name]) return false;
    const [, most, , vary] = SOUNDS[name];
    let speed = Number.isFinite(rate) ? Math.max(0.5, Math.min(1.8, rate)) : 1;
    if (vary) speed *= 0.95 + Math.random() * 0.1;
    if (usesElement(name)) {
      const el = element(name);
      if (!el) return false;
      safe(() => {
        el.currentTime = 0;
        el.preservesPitch = el.webkitPreservesPitch = el.mozPreservesPitch = false;
        el.playbackRate = speed;
      });
      start(el);
      return true;
    }
    const buffer = buffers.get(name);
    if (!buffer) { late.set(name, { rate, at: Date.now() }); return false; }
    resume();
    return !!safe(() => {
      const gain = channel(name), live = playing.get(name), source = context.createBufferSource();
      if (live.size >= most) { const oldest = live.values().next().value; live.delete(oldest); oldest.stop(); }
      source.buffer = buffer;
      source.playbackRate.value = speed;
      source.connect(gain);
      source.onended = () => { live.delete(source); source.disconnect(); };
      live.add(source);
      source.start(0);
      return true;
    });
  }
  // End a long recording without a click: its channel ramps to silence and is then discarded.
  function stop(name, ms = 150) {
    late.delete(name);
    const el = elements.get(name);
    if (el) safe(() => el.pause());
    const gain = gains.get(name);
    if (!gain) return !!el;
    const live = playing.get(name), end = now() + ms / 1000;
    gains.delete(name);
    playing.delete(name);
    safe(() => {
      gain.gain.setValueAtTime(gain.gain.value, now());
      gain.gain.linearRampToValueAtTime(0, end);
    });
    for (const source of live) safe(() => source.stop(end + 0.01));
    return true;
  }

  // 'chuckle' | 'laugh' | 'sigh' | 'liar' | 'liar-alt' in a mask's voice. Spaced out so it never
  // chatters; `force` is for the moments that must be heard.
  function playVoice(kind, mask, { force = false } = {}) {
    const t = Date.now();
    if (!force && t - spokeAt < VOICE_GAP) return false;
    const played = play('voice-' + kind, { rate: VOICE_RATES[mask] || 1 });
    if (played) spokeAt = t;
    return played;
  }

  // ---- the hearth and the heartbeat: start or stop one loop to match what is wanted
  function keep(name) {
    const loop = loops[name], on = loop.want && unlocked && !muted;
    if (usesElement(name)) {
      const el = on ? element(name) : elements.get(name);
      if (!el) return;
      if (!on) safe(() => el.pause());
      else if (el.paused !== false) start(el);
      return;
    }
    if (on && !loop.source && buffers.has(name)) safe(() => {
      resume();
      loop.gain = context.createGain();
      loop.gain.gain.value = volumeOf(name);
      loop.gain.connect(master);
      loop.source = context.createBufferSource();
      loop.source.buffer = buffers.get(name);
      loop.source.loop = true;
      loop.source.connect(loop.gain);
      loop.source.start(0);
    });
    else if (!on && loop.source) {
      safe(() => loop.source.stop());
      safe(() => loop.gain.disconnect());
      loop.source = loop.gain = null;
    }
  }
  function startFire() { loops['tavern-fire'].want = true; load(); keep('tavern-fire'); }
  function heartbeat(on) { loops.heartbeat.want = !!on; keep('heartbeat'); }
  // Glide the hearth down for a reveal or the revolver, and back afterwards.
  function duck(on) {
    ducked = !!on;
    const { gain } = loops['tavern-fire'], el = elements.get('tavern-fire');
    if (gain) safe(() => gain.gain.setTargetAtTime(volumeOf('tavern-fire'), now(), 0.25));
    if (el) safe(() => { el.volume = volumeOf('tavern-fire'); });
  }

  // A short oscillator voice with its own envelope.
  function voice(type, freq, at, length, peak, attack) {
    const osc = context.createOscillator(), gain = context.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, at);
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(peak, at + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
    osc.connect(gain);
    gain.connect(context.destination);
    osc.start(at);
    osc.stop(at + length + 0.02);
    return osc;
  }
  // A blank chamber: the recording, or two synthesised metallic steps where nothing can play it.
  function dryClick() {
    if (web || typeof Audio === 'function') return play('revolver-dryfire');
    if (muted || !unlocked || !context) return false;
    return !!safe(() => {
      const t = now();
      voice('square', 2100, t, 0.028, 0.22, 0.001);
      voice('triangle', 3400, t, 0.02, 0.12, 0.001);
      voice('square', 900, t + 0.055, 0.045, 0.3, 0.001);
      voice('triangle', 1650, t + 0.055, 0.09, 0.14, 0.001);
      return true;
    });
  }
  function stopDrone() {
    if (drone) safe(() => drone.stop());
    drone = null;
  }
  // The held breath before the hammer drops.
  function suspense(ms = 700) {
    stopDrone();
    if (muted || !unlocked || !context) return false;
    return !!safe(() => {
      drone = voice('sine', 55, now(), ms / 1000, 0.09, ms / 1600);
      return true;
    });
  }

  // Cheap and safe to call on every gesture: nothing restarts if it is already running.
  function unlock() {
    unlocked = true;
    audioContext();
    load();
    resume();
    keep('tavern-fire');
    keep('heartbeat');
  }
  function setMuted(value) {
    muted = !!value;
    if (master) master.gain.value = muted ? 0 : 1;
    for (const el of elements.values()) el.muted = muted;
    if (muted) stopDrone();
    keep('tavern-fire');
    keep('heartbeat');
    return muted;
  }
  function stopAll() {
    late.clear();
    stopDrone();
    for (const name of Object.keys(loops)) { loops[name].want = false; keep(name); }
    for (const name of [...gains.keys()]) stop(name, 0);
    for (const el of elements.values()) safe(() => el.pause());
  }

  if (typeof globalThis.addEventListener === 'function') {
    const gesture = () => unlock();
    for (const type of ['pointerdown', 'keydown'])
      globalThis.addEventListener(type, gesture, { capture: true });
  }

  globalThis.TavernAudio = Object.freeze({
    SOUNDS: Object.freeze([...Object.keys(SOUNDS), ...Object.keys(LOOPS)]),
    VOICE_RATES, load, unlock, play, stop, playVoice, startFire, duck, heartbeat, dryClick, suspense, setMuted, stopAll,
    toggleMute: () => setMuted(!muted),
    isMuted: () => muted,
    // How many recordings are decoded or failed, and how many media elements were needed.
    stats: () => ({ web, decoded: buffers.size, failed: failed.size, elements: elements.size }),
  });
})();
