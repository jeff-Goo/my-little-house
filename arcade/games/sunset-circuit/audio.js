/* HAPPY RACE · sound: recorded CC0 clips only (see sfx/CREDITS.txt). Nothing is synthesised; a clip that
   has not decoded yet is simply silent. */
(() => {
  'use strict';
  const FILES = Object.freeze({
    'engine-loop': 'engine-loop', 'drift-screech': 'drift-screech', 'turbo-boost': 'turbo-boost', 'countdown-tick': 'countdown-tick',
    'countdown-go': 'countdown-go', 'item-pickup': 'item-pickup', 'item-tick': 'item-tick', 'item-ready': 'item-ready',
    'rocket-launch': 'rocket-launch', 'rocket-hit': 'rocket-hit', 'kart-bump': 'kart-bump', 'shield-on': 'shield-on',
    'emp-zap': 'emp-zap', 'ramp-jump': 'ramp-jump', 'lap-chime': 'lap-chime', 'victory-fanfare': 'victory-fanfare',
  });
  const fileOf = name => FILES[name] + '.m4a';
  // One-shot levels, matched to how loud each recording is.
  const LEVEL = Object.freeze({ 'countdown-tick': .6, 'countdown-go': .6, 'item-pickup': .55, 'item-ready': .55, 'turbo-boost': .55, 'lap-chime': .62,
    'victory-fanfare': .65, 'item-tick': .3, 'rocket-launch': .42, 'rocket-hit': .5, 'kart-bump': .5, 'shield-on': .42, 'emp-zap': .55, 'ramp-jump': .5 });
  // The mix: a warm purr under everything, rivals in the distance, tyres you feel more than hear.
  const MIX = Object.freeze({ idle: .14, full: .26, rival: .06, skid: .18, warm: 900, bright: 3200, skidCut: 2600, low: .72, high: 1.42 });
  const BUSES = Object.freeze(['engine', 'sfx', 'ui']);
  const UI = new Set(['countdown-tick', 'countdown-go', 'item-tick', 'item-ready', 'lap-chime', 'victory-fanfare']);
  // Five virtual gears, by speed in m/s.
  const GEARS = Object.freeze([0, 11, 20, 29, 38, 58]);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  const pitch = rpm => MIX.low + (MIX.high - MIX.low) * rpm;

  function create(env = globalThis) {
    let context = null, master = null, queued = false, muted = false, paused = false, volume = .9;
    const strips = {}, mix = { engine: 1, sfx: 1, ui: 1 }, buffers = new Map(), shots = new Set();
    let engine = null, screech = null, gear = 0, shift = 0, duck = 0, tick = 0;
    const rivals = [null, null, null], near = [-1, -1, -1], dist = [0, 0, 0];
    const safe = fn => { try { return fn(); } catch { return undefined; } };
    const quiet = () => muted || paused || !context;

    function decode(names) {
      const next = () => {
        const name = names.shift();
        if (!name) return;
        globalThis.fetch('./sfx/' + fileOf(name))
          .then(response => { if (!response.ok) throw new Error('missing'); return response.arrayBuffer(); })
          .then(data => new Promise((ok, no) => context.decodeAudioData(data, ok, no)?.catch?.(no)))
          .then(buffer => { buffers.set(name, buffer); next(); }, next);
      };
      next(); next();                                     // two at a time
    }
    // Safe to call on every gesture.
    function unlock() {
      const Context = env.AudioContext || env.webkitAudioContext;
      if (!context && typeof Context === 'function') safe(() => {
        context = new Context({ latencyHint: 'interactive' });
        master = context.createGain();
        master.gain.value = muted ? 0 : volume;
        // A gentle limiter: it only catches pile-ups of effects, so nothing ever clips.
        const limiter = context.createDynamicsCompressor?.();
        if (limiter) {
          limiter.threshold.value = -4; limiter.ratio.value = 6; limiter.knee.value = 6; limiter.attack.value = .004; limiter.release.value = .16;
          master.connect(limiter); limiter.connect(context.destination);
        } else master.connect(context.destination);
        for (const bus of BUSES) {
          strips[bus] = context.createGain();
          strips[bus].gain.value = mix[bus];
          strips[bus].connect(master);
        }
      });
      if (!context) return false;
      if (context.state === 'suspended') safe(() => context.resume()?.catch?.(() => {}));
      if (!queued && typeof globalThis.fetch === 'function' && env.location?.protocol !== 'file:') {
        queued = true;
        decode(Object.keys(FILES));
      }
      return true;
    }
    function play(name, opts = {}) {
      const buffer = buffers.get(name);
      // A settings slider may sound its sample while the race is paused (opts.preview), never while muted.
      if (!buffer || !context || muted || (paused && !opts.preview)) return false;
      return !!safe(() => {
        const source = context.createBufferSource(), gain = context.createGain();
        source.buffer = buffer;
        source.playbackRate.value = opts.rate ?? 1;
        gain.gain.value = opts.volume ?? LEVEL[name] ?? .5;
        source.connect(gain);
        gain.connect(strips[opts.bus || (UI.has(name) ? 'ui' : 'sfx')]);
        source.onended = () => shots.delete(source);
        shots.add(source);
        source.start(context.currentTime + (opts.delay || 0));
        if (opts.seconds) source.stop(context.currentTime + opts.seconds);
        return true;
      });
    }

    // One looping voice: source -> lowpass -> gain -> pan.
    function loop(name, bus, pan) {
      const buffer = buffers.get(name);
      if (!buffer) return null;
      return safe(() => {
        const source = context.createBufferSource(), filter = context.createBiquadFilter(), gain = context.createGain();
        const panner = pan && context.createStereoPanner ? context.createStereoPanner() : null;
        source.buffer = buffer; source.loop = true;
        filter.type = 'lowpass'; filter.frequency.value = MIX.warm;
        gain.gain.value = 0;
        source.connect(filter); filter.connect(gain);
        if (panner) { gain.connect(panner); panner.connect(strips[bus]); } else gain.connect(strips[bus]);
        source.start();
        return { source, filter, gain, panner };
      }) || null;
    }
    const drop = voice => { if (voice) safe(() => { voice.source.stop(); voice.source.disconnect(); voice.gain.disconnect(); }); };
    function stopLoops() {
      drop(engine); drop(screech);
      engine = screech = null;
      for (let i = 0; i < 3; i++) { drop(rivals[i]); rivals[i] = null; }
    }
    function stopAll() {
      stopLoops();
      for (const source of shots) safe(() => source.stop());
      shots.clear();
    }
    const glide = (param, value, tau) => param.setTargetAtTime(value, context.currentTime, tau);
    function revs(v) {
      const speed = Math.abs(v);
      let g = 0;
      while (g < 4 && speed >= GEARS[g + 1]) g++;
      return [g, clamp(.22 + .78 * (speed - GEARS[g]) / (GEARS[g + 1] - GEARS[g]), 0, 1)];
    }

    /* Once per frame while racing. me: the player's racer; input: {up}. */
    function update(state, input = {}, dt = 1 / 60) {
      if (quiet() || context.state !== 'running') return;
      const me = state.player;
      engine ||= loop('engine-loop', 'engine', false);
      screech ||= loop('drift-screech', 'sfx', false);
      let [g, rpm] = revs(me.v);
      if (g > gear) shift = .12;                          // upshift: revs sag softly and the gain dips 3 dB
      gear = g;
      if (shift > 0) { shift -= dt; rpm *= .8; }
      duck = Math.max(0, duck - dt);
      const ducked = duck > 0 ? .355 : 1;                 // -9 dB under the fanfare
      const throttle = input.up && !state.finished;
      if (engine) {
        glide(engine.source.playbackRate, pitch(rpm) + (me.boost > 0 ? .04 : 0), .09);
        glide(engine.filter.frequency, MIX.warm + (MIX.bright - MIX.warm) * rpm * (throttle ? 1 : .35), .12);
        glide(engine.gain.gain, (throttle ? MIX.idle + (MIX.full - MIX.idle) * rpm : MIX.idle) * (shift > 0 ? .708 : 1) * ducked, .06);
      }
      if (screech) {
        const slip = Math.abs(Math.atan2(Math.sin(me.h - me.dir), Math.cos(me.h - me.dir)));
        const sliding = me.drift && !me.air;
        glide(screech.filter.frequency, MIX.skidCut, .05);
        glide(screech.gain.gain, sliding ? clamp(.07 + slip * .3, 0, MIX.skid) : 0, sliding ? .04 : .07);
        glide(screech.source.playbackRate, .94 + clamp(Math.abs(me.v) / 56, 0, 1) * .1, .1);
      }

      // The three nearest rivals.
      near[0] = near[1] = near[2] = -1;
      dist[0] = dist[1] = dist[2] = 70;
      for (let i = 0; i < state.karts.length; i++) {
        if (state.karts[i] === me) continue;
        const q = state.karts[i], d = Math.hypot(q.x - me.x, q.z - me.z);
        for (let s = 0; s < 3; s++) if (d < dist[s]) {
          for (let t = 2; t > s; t--) { dist[t] = dist[t - 1]; near[t] = near[t - 1]; }
          dist[s] = d; near[s] = i;
          break;
        }
      }
      for (let s = 0; s < 3; s++) {
        if (near[s] < 0) { if (rivals[s]) glide(rivals[s].gain.gain, 0, .08); continue; }
        rivals[s] ||= loop('engine-loop', 'engine', true);
        const voice = rivals[s];
        if (!voice) continue;
        const q = state.karts[near[s]], d = Math.max(1, dist[s]), dx = q.x - me.x, dz = q.z - me.z;
        const closing = ((Math.sin(me.dir) * me.v - Math.sin(q.dir) * q.v) * dx + (Math.cos(me.dir) * me.v - Math.cos(q.dir) * q.v) * dz) / d;
        const doppler = clamp(1 + closing / 343, .94, 1.06), detune = [.96, 1.04, 1.015][s];
        glide(voice.source.playbackRate, pitch(revs(q.v)[1]) * doppler * detune, .1);
        glide(voice.filter.frequency, clamp(2400 - d * 28, 600, 2400), .1);
        glide(voice.gain.gain, MIX.rival / (1 + d / 14) * ducked, .1);
        if (voice.panner) glide(voice.panner.pan, clamp((dz * Math.sin(me.h) - dx * Math.cos(me.h)) / d, -.9, .9), .06)    /* + is the driver's right */;
      }
      // Roulette clicks while an item is being drawn, and a beep while a missile is closing.
      tick -= dt;
      if (tick <= 0 && me.roll > 0) { play('item-tick', { volume: .24, rate: 1 + (1.1 - me.roll) * .2 }); tick = .09 + (1.1 - me.roll) * .07; }
      else if (tick <= 0 && me.incoming > 0) { play('item-tick', { volume: .45, rate: 1.7 }); tick = clamp(me.incoming / 220, .09, .5); }
    }

    /* The player's events from one fixed step. */
    function events(state) {
      for (let n = 0; n < state.events.length; n++) {
        const type = state.events[n];
        if (type === 'beep') play('countdown-tick');
        else if (type === 'go') play('countdown-go');
        else if (type === 'pickup') play('item-pickup');
        else if (type === 'ready') play('item-ready');
        else if (type === 'tier') play('item-tick', { volume: .32, rate: 1.1 + .2 * Core().tierOf(state.player.charge) });
        else if (type === 'boost') play('turbo-boost', { rate: [.95, .95, 1, 1.08][state.player.boostTier] || 1 });
        else if (type === 'rocket') play('rocket-launch');
        else if (type === 'hit' || type === 'boom') play('rocket-hit', { volume: type === 'hit' ? .55 : .28 });
        else if (type === 'bump' || type === 'land' || type === 'drop') play('kart-bump', { volume: type === 'bump' ? .5 : .26, rate: type === 'drop' ? 1.5 : 1 });
        else if (type === 'shield' || type === 'block') play('shield-on', { rate: type === 'block' ? 1.25 : 1 });
        else if (type === 'emp' || type === 'zapped') play('emp-zap');
        else if (type === 'ramp' || type === 'trick') play('ramp-jump', { rate: type === 'trick' ? 1.2 : 1 });
        else if (type === 'lap' || type === 'finallap') { play('lap-chime'); if (type === 'finallap') play('lap-chime', { delay: .22, rate: 1.19 }); }
        else if (type === 'finish') { if (play('victory-fanfare')) duck = 3.5; }
      }
    }
    const Core = () => globalThis.CircuitCore;

    const level = () => { if (master) master.gain.value = muted ? 0 : volume; };
    function setMuted(value) { muted = !!value; if (muted) stopAll(); level(); }
    function setPaused(value) { paused = !!value; if (paused) stopAll(); }
    function setVolume(value) { if (Number.isFinite(value)) { volume = clamp(value, 0, 1); level(); } }
    function setMix(bus, value) {
      if (!BUSES.includes(bus) || !Number.isFinite(value)) return;
      mix[bus] = clamp(value, 0, 1);
      if (strips[bus]) strips[bus].gain.value = mix[bus];
    }
    function exit() {
      stopAll();
      safe(() => context?.close?.()?.catch?.(() => {}));
      context = master = null; queued = false; buffers.clear();
    }
    return { unlock, play, update, events, stopLoops, setMuted, setPaused, setVolume, setMix, exit,
      isMuted: () => muted, loops: () => [engine, screech, ...rivals].filter(Boolean).length, loaded: () => buffers.size };
  }

  globalThis.CircuitAudio = Object.freeze({ FILES, fileOf, BUSES, LEVEL, MIX, create });
})();
