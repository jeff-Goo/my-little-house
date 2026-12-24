/* Pool sound, in the tavern's zero-stutter pattern. Over http(s) every recording is decoded once into
   an AudioBuffer and played through Web Audio; media elements are only a fallback (file://, a failed
   download, tests), one per sound, made when first needed. */
(() => {
  'use strict';
  const LATE = 1500, AMBIENCE = 'pool-ambience';
  // name: [most copies at once, volume, vary pitch]
  const SOUNDS = Object.freeze({
    'water-splash': [3, 0.8, true], bounce: [3, 0.6, true], bonk: [3, 0.8, true], jump: [3, 0.35, true],
    checkpoint: [1, 0.7, false], 'victory-cheer': [1, 0.8, false], 'bell-ding': [2, 0.9, false],
    'count-3': [1, 1, false], 'count-2': [1, 1, false], 'count-1': [1, 1, false], 'count-go': [1, 1, false],
    'ready-go': [1, 0.9, false], 'splash-aiya': [1, 0.9, false], oops: [1, 0.8, false], 'crowd-ooh': [1, 0.7, false],
    'melon-smash': [3, 0.9, true], 'punch-whoosh': [3, 0.55, true],
  });
  const LOOP_VOLUME = 0.3;
  const NAMES = Object.freeze([...Object.keys(SOUNDS), AMBIENCE]);

  const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
  const web = typeof globalThis.fetch === 'function' && typeof Context === 'function' && globalThis.location?.protocol !== 'file:';
  const buffers = new Map(), failed = new Set(), waiting = [], late = new Map(), elements = new Map(), live = new Map();
  let context = null, master = null, loop = null, loading = 0, loaded = false;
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

  // ---- decoding, two files at a time in the background
  function arrived(name, buffer) {
    buffers.set(name, buffer);
    if (name === AMBIENCE) keepLoop();
    const wish = late.get(name);
    late.delete(name);
    if (wish && Date.now() - wish < LATE) play(name);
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
          () => { failed.add(name); late.delete(name); if (name === AMBIENCE) keepLoop(); done(); });
    }
  }
  function load() {
    if (loaded || !web || !audioContext()) return;
    loaded = true;
    waiting.push(...NAMES);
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
      el.loop = name === AMBIENCE;
      elements.set(name, el);
    }
    el.volume = name === AMBIENCE ? LOOP_VOLUME : SOUNDS[name][1];
    el.muted = muted;
    return el;
  }
  const start = el => safe(() => el.play()?.catch?.(() => {}));

  function play(name) {
    if (muted || !unlocked || !SOUNDS[name]) return false;
    const [most, volume, vary] = SOUNDS[name];
    const speed = vary ? 0.94 + Math.random() * 0.12 : 1;
    if (usesElement(name)) {
      const el = element(name);
      if (!el) return false;
      safe(() => { el.currentTime = 0; el.playbackRate = speed; });
      start(el);
      return true;
    }
    const buffer = buffers.get(name);
    if (!buffer) { late.set(name, Date.now()); return false; }
    resume();
    return !!safe(() => {
      let playing = live.get(name);
      if (!playing) live.set(name, playing = new Set());
      if (playing.size >= most) { const oldest = playing.values().next().value; playing.delete(oldest); oldest.stop(); }
      const source = context.createBufferSource(), gain = context.createGain();
      source.buffer = buffer;
      source.playbackRate.value = speed;
      gain.gain.value = volume;
      source.connect(gain);
      gain.connect(master);
      source.onended = () => { playing.delete(source); source.disconnect(); gain.disconnect(); };
      playing.add(source);
      source.start(0);
      return true;
    });
  }
  function stop(name) {
    late.delete(name);
    safe(() => elements.get(name)?.pause());
    for (const source of live.get(name) || []) safe(() => source.stop());
    live.delete(name);
  }

  // ---- the pool itself: one seamless loop
  function keepLoop() {
    const on = wantLoop && unlocked && !muted;
    if (usesElement(AMBIENCE)) {
      const el = on ? element(AMBIENCE) : elements.get(AMBIENCE);
      if (!el) return;
      if (!on) safe(() => el.pause());
      else if (el.paused !== false) start(el);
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
  function ambience(on) { wantLoop = !!on; if (wantLoop) load(); keepLoop(); }

  // The show's voice says 3, 2, 1, GO; a synthesised beep stands in until (or unless) it is decoded.
  function beep(n) {
    if (!audioContext()) return false;
    resume();
    return !!safe(() => {
      const at = context.currentTime, length = n > 0 ? 0.16 : 0.5;
      for (const [type, ratio, peak] of [['square', 1, 0.12], ['sine', 2, 0.16]]) {
        const osc = context.createOscillator(), gain = context.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime((n > 0 ? 523.25 : 1046.5) * ratio, at);
        gain.gain.setValueAtTime(0.0001, at);
        gain.gain.exponentialRampToValueAtTime(peak, at + 0.008);
        gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
        osc.connect(gain);
        gain.connect(master);
        osc.start(at);
        osc.stop(at + length + 0.02);
      }
      return true;
    });
  }
  function countdown(n) {
    if (muted || !unlocked) return false;
    const name = n > 0 ? 'count-' + n : 'count-go';
    return !SOUNDS[name] || (!usesElement(name) && !buffers.has(name)) ? beep(n) : play(name);
  }

  // One of three cries for a dunking, never more often than every 2.5 s.
  const CRIES = ['splash-aiya', 'oops', 'crowd-ooh'];
  let criedAt = -Infinity, cries = 0;
  function cry(now = Date.now()) {
    if (now - criedAt < 2500) return false;
    criedAt = now;
    return play(CRIES[cries++ % CRIES.length]);
  }

  function unlock() {
    unlocked = true;
    audioContext();
    load();
    resume();
    keepLoop();
  }
  function setMuted(value) {
    muted = !!value;
    if (master) master.gain.value = muted ? 0 : 1;
    for (const el of elements.values()) el.muted = muted;
    keepLoop();
    return muted;
  }
  function stopAll() {
    wantLoop = false;
    late.clear();
    keepLoop();
    for (const name of Object.keys(SOUNDS)) stop(name);
  }

  if (typeof globalThis.addEventListener === 'function') {
    const gesture = () => unlock();
    for (const type of ['pointerdown', 'keydown']) globalThis.addEventListener(type, gesture, { capture: true });
  }

  globalThis.DashAudio = Object.freeze({
    SOUNDS: NAMES, load, unlock, play, stop, ambience, countdown, cry, setMuted, stopAll,
    toggleMute: () => setMuted(!muted),
    isMuted: () => muted,
    stats: () => ({ web, decoded: buffers.size, failed: failed.size, elements: elements.size }),
  });
})();
