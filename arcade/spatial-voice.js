/* Friends' voices: placed in the house (distance, direction, walls and doors), or on the
   walkie-talkie (everywhere at once, optionally with a radio sound).
   Classic script, bare-VM safe. rtc.js owns the streams and the AudioContext; this only builds
   the graph between them. attach() returning false means "play the <audio> element instead". */
(() => {
  'use strict';
  const root = typeof window !== 'undefined' ? window : globalThis;

  const FILTER_KEY = 'house-radio-filter';
  const SMOOTH = 0.025, STATIC_GAIN = 0.0045, EAR = 1.5, STEP_S = 0.033, DOOR_HEARD = 0.15;
  const HIGH = 350, LOW = 3100;
  const BOOM_LEVEL = 0.6, BOOM_HEIGHT = 0.6, BOOM_FADE_MS = 160;   // the carried speaker: never louder than this, at hip height

  const peers = new Map();         // peerId -> graph and state
  let boom = null;                 // the host's 手持低音炮: its own graph, never a voice
  let context = null, noise = null, curve = null, armed = false, waited = 0, localTx = false;
  let listener = null, facing = null;
  let radioFilter = true, inGame = false;   // inGame: playing a cabinet or town game together
  try { radioFilter = root.localStorage?.getItem(FILTER_KEY) !== '0'; } catch { /* storage blocked */ }

  const clamp01 = v => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));
  const neverShared = () => root.houseNetProtocol?.NEVER_SHARED || ['日记室', '编程室'];

  // ------------------------------------------------------------ pure maths

  // What the listener hears of the speaker. listener / speaker: { room, sub, radio };
  // worldInfo: { doorOpen(room) -> 0..1, neverShared, radioFilter }.
  function computeAcoustics(listener, speaker, worldInfo = {}) {
    // In a game together nobody is anywhere: clear, direct voices, not frozen at where they stood outside.
    if (inGame) return { mode: 'game', gain: 1, highpass: 0, frequency: 20000, Q: 0.7, spatial: false };
    if (speaker?.radio) {
      const filtered = worldInfo.radioFilter !== false;
      return { mode: 'radio', gain: 1, highpass: filtered ? HIGH : 0, frequency: filtered ? LOW : 20000, Q: 0.85, spatial: false };
    }
    const make = (mode, frequency, gain, Q = 0.7) => ({ mode, frequency, gain, Q, highpass: 0, spatial: true });
    const room = speaker?.room, here = listener?.room;
    const never = worldInfo.neverShared || neverShared();
    // A redacted or private room is silent: there is no muffled version of a diary.
    if (!room || (never.includes(room) && room !== here)) return make('private', 550, 0);
    const sub = v => (Number.isInteger(v) ? v : -1);
    const album = room === '照片厅' && sub(speaker.sub) >= 0, hereAlbum = here === '照片厅' && sub(listener?.sub) >= 0;
    if (room === here) {
      return room === '照片厅' && sub(speaker.sub) !== sub(listener.sub) ? make('isolated', 550, 0.25) : make('same', 20000, 1);
    }
    if (album || hereAlbum) return make('isolated', 550, 0.25);
    const door = name => (name === '大厅' ? 1 : clamp01(worldInfo.doorOpen?.(name)));
    const open = Math.min(door(room), door(here));           // two wings: both doors
    if (open <= DOOR_HEARD) return make('occluded', 700, 0.36);
    const k = (open - DOOR_HEARD) / (1 - DOOR_HEARD);
    return make('doorway', 3200 + k * (14000 - 3200), 0.78 + k * (0.96 - 0.78));
  }

  // How far a talking voice carries, and how much brightness the air takes on the way. Full to 2 m, a steep
  // conversational rolloff after that, and from 30 m on nothing at all.
  function distanceAcoustics(dist) {
    const d = Number.isFinite(dist) ? Math.max(0, dist) : 0;
    if (d <= 2) return { gain: 1, airHz: 20000 };
    if (d >= 30) return { gain: 0, airHz: 1800 };
    const inv = 1 / (1 + Math.pow((d - 2) / 5.0, 1.55));
    const tail = d <= 16 ? 1 : Math.cos(((d - 16) / 14) * Math.PI * 0.5);
    return { gain: inv * tail, airHz: 20000 * Math.pow(2000 / 20000, (d - 2) / 28) };
  }

  // Room-local feet position -> world. wingOrigins: { name: {x,y,z} } or name => origin.
  function worldPosition(roomName, localPos, wingOrigins) {
    const o = (typeof wingOrigins === 'function' ? wingOrigins(roomName) : wingOrigins?.[roomName])
      || (roomName === '大厅' ? { x: 0, y: 0, z: 0 } : null);
    if (!o || !localPos) return null;
    return { x: o.x + (localPos.x || 0), y: o.y + (localPos.y || 0), z: o.z + (localPos.z || 0) };
  }

  // ------------------------------------------------------------ the house, as it is now

  const origins = name => root.houseWings?.roomOrigin?.(name) || null;
  const worldInfo = () => ({ doorOpen: name => root.houseWings?.doorOpenFactor?.(name) || 0, neverShared: neverShared(), radioFilter });

  function readListener() {
    const k = typeof kid !== 'undefined' ? kid : null;
    if (!k || typeof currentRoomName !== 'function') return null;
    const room = String(currentRoomName() || '');
    const y = k.seated ? k.seated.y - 0.56 : typeof kidLocalY === 'function' ? kidLocalY() : 0;
    return { room, sub: root.houseNet?.currentSub?.() ?? -1, x: k.x, y, z: k.z };
  }

  // ------------------------------------------------------------ audio graph

  const running = ac => !!ac && (!ac.state || ac.state === 'running');
  const glide = (param, value, ac) => { if (param) param.setTargetAtTime(value, ac.currentTime, SMOOTH); };
  const drop = node => { try { node?.disconnect(); } catch { /* already apart */ } };

  function noiseBuffer(ac) {
    if (noise && noise.ac === ac) return noise.buffer;
    const buffer = ac.createBuffer(1, Math.ceil(ac.sampleRate), ac.sampleRate);
    const data = buffer.getChannelData(0);
    let seed = 1;
    for (let i = 0; i < data.length; i++) {
      seed = (seed * 16807) % 2147483647;
      data[i] = seed / 1073741824 - 1;
    }
    noise = { ac, buffer };
    return buffer;
  }

  function saturation() {
    if (curve) return curve;
    curve = new Float32Array(257);
    for (let i = 0; i < curve.length; i++) curve[i] = Math.tanh(1.6 * (i / 128 - 1)) / Math.tanh(1.6);
    return curve;
  }

  function filter(ac, type, frequency, Q) {
    const node = ac.createBiquadFilter();
    node.type = type;
    node.frequency.value = frequency;
    node.Q.value = Q;
    return node;
  }

  function stopStatic(p) {
    if (!p.hiss) return;
    try { p.hiss.source.stop(); } catch {}
    for (const node of Object.values(p.hiss)) drop(node);
    p.hiss = null;
  }

  // A little warmth ahead of distance and direction: the browser's noise suppression thins voices. No compressor:
  // its look-ahead delays every word, and the browser's own gain control has already evened the level.
  function vocalChain(ac) {
    const chain = [], shelf = filter(ac, 'lowshelf', 180, 0.7), level = ac.createGain();
    if (shelf.gain) { shelf.gain.value = 1.5; chain.push(shelf); }
    level.gain.value = 1.05;
    chain.push(level);
    return chain;
  }

  // Rewire one peer. The output drops to silence first and glides back up, so nothing clicks.
  function route(p, path) {
    const ac = p.ac;
    p.out.gain.cancelScheduledValues?.(ac.currentTime);
    p.out.gain.setValueAtTime(0, ac.currentTime);
    p.gain = null;
    for (const node of [p.source, p.lowpass, p.panner, ...(p.vocal || []), ...(p.radioNodes || [])]) drop(node);
    stopStatic(p);
    p.radioNodes = null;
    p.vocal = null;
    if (path === 'spatial') {
      p.vocal = vocalChain(ac);
      let tail = p.source;
      for (const node of p.vocal) { tail.connect(node); tail = node; }
      tail.connect(p.lowpass);
      p.lowpass.connect(p.panner);
      p.panner.connect(p.out);
    } else if (path === 'clean') {
      p.source.connect(p.out);
    } else {
      const high = filter(ac, 'highpass', HIGH, 0.7), low = filter(ac, 'lowpass', LOW, 0.85), shaper = ac.createWaveShaper();
      shaper.curve = saturation();
      p.radioNodes = [high, low, shaper];
      p.source.connect(high);
      high.connect(low);
      low.connect(shaper);
      shaper.connect(p.out);
      const source = ac.createBufferSource(), band = filter(ac, 'bandpass', 1800, 0.8), level = ac.createGain();
      source.buffer = noiseBuffer(ac);
      source.loop = true;
      level.gain.value = 0;
      source.connect(band);
      band.connect(level);
      level.connect(p.out);
      source.start();
      p.hiss = { source, band, level };
    }
    p.path = path;
  }

  function place(p, at) {
    const n = p.panner;
    if (n.positionX) { glide(n.positionX, at.x, p.ac); glide(n.positionY, at.y + EAR, p.ac); glide(n.positionZ, at.z, p.ac); }
    else n.setPosition?.(at.x, at.y + EAR, at.z);
  }

  function apply(peerId, p) {
    const state = p.state;
    const path = inGame ? 'clean' : !state.radio ? 'spatial' : radioFilter ? 'radio' : 'clean';
    if (path !== p.path) route(p, path);
    listener = readListener() || listener;
    const avatars = root.houseAvatars;
    const pose = avatars?.voicePose ? avatars.voicePose(peerId) : null;
    let acoustic;
    if (state.radio) acoustic = computeAcoustics(listener, { radio: true }, worldInfo());
    // Without a house to place anyone in (no avatars, no listener) a voice plays as it is.
    else if (!avatars?.voicePose || !listener) acoustic = { mode: 'same', frequency: 20000, gain: 1, Q: 0.7 };
    else acoustic = computeAcoustics(listener, pose || { room: '' }, worldInfo());
    let reach = 1;
    if (path === 'spatial') {
      const at = pose && worldPosition(pose.room, pose, origins);
      const ear = listener && worldPosition(listener.room, listener, origins);
      // The panner only gives the direction (HRTF); how loud and how dull with distance is worked out here.
      const far = at && ear ? distanceAcoustics(Math.hypot(at.x - ear.x, at.y - ear.y, at.z - ear.z)) : null;
      reach = far ? far.gain : 1;
      const frequency = far ? Math.min(acoustic.frequency, far.airHz) : acoustic.frequency;
      if (p.frequency !== frequency) { glide(p.lowpass.frequency, frequency, p.ac); p.frequency = frequency; }
      p.lowpass.Q.value = acoustic.Q;
      // No position (same spot, or unknown): put the voice at the listener, so only `gain` counts.
      if (at || ear) place(p, at || ear);
    }
    const gain = acoustic.gain * reach * clamp01(state.volume) * (state.muted ? 0 : 1);
    if (p.gain !== gain) { glide(p.out.gain, gain, p.ac); p.gain = gain; }
    if (p.hiss) glide(p.hiss.level.gain, state.speaking && !state.muted ? STATIC_GAIN : 0, p.ac);
    p.acoustic = acoustic;
  }

  function cleanState(state) {
    return { muted: !!state?.muted, volume: state?.volume === undefined ? 1 : clamp01(state.volume),
      radio: !!state?.radio, speaking: !!state?.speaking };
  }

  // Browsers start an AudioContext suspended until a click or key press.
  function arm() {
    if (armed || typeof document === 'undefined' || !document.addEventListener) return;
    armed = true;
    const wake = () => { if ((peers.size || boom) && context?.state === 'suspended') context.resume?.()?.catch?.(() => {}); };
    for (const type of ['pointerdown', 'keydown', 'touchend']) document.addEventListener(type, wake, true);
  }

  function attach(peerId, stream, state) {
    detach(peerId);
    try {
      const ac = root.houseRtc?.getAudioContext?.();
      if (!ac || ac.state === 'closed' || !stream || !ac.createPanner) return false;
      context = ac;
      if (ac.state === 'suspended') ac.resume?.()?.catch?.(() => {});
      const p = { ac, source: ac.createMediaStreamSource(stream), out: ac.createGain(), lowpass: filter(ac, 'lowpass', 20000, 0.7),
        panner: ac.createPanner(), state: cleanState(state), path: '', radioNodes: null, hiss: null, gain: null, frequency: 0 };
      try { p.panner.panningModel = 'HRTF'; } catch { p.panner.panningModel = 'equalpower'; }
      Object.assign(p.panner, { distanceModel: 'linear', refDistance: 1, maxDistance: 10000, rolloffFactor: 0 });
      p.out.gain.value = 0;
      p.out.connect(ac.destination);
      p.tx = p.state.radio && p.state.speaking;
      apply(peerId, p);
      peers.set(peerId, p);
      arm();
      return true;
    } catch {
      return false;
    }
  }

  function detach(peerId) {
    const p = peers.get(peerId);
    if (!p) return;
    peers.delete(peerId);
    stopStatic(p);
    for (const node of [p.source, p.lowpass, p.panner, p.out, ...(p.vocal || []), ...(p.radioNodes || [])]) drop(node);
  }

  function setPeer(peerId, state) {
    const p = peers.get(peerId);
    if (!p) return false;
    p.state = cleanState(state);
    const tx = p.state.radio && p.state.speaking;
    if (tx !== p.tx && !p.state.muted) {
      if (tx) playSquelchStart(p.state.volume);
      else if (p.state.radio) playRogerBeep(p.state.volume);    // released the key, not switched mode
    }
    p.tx = tx;
    try { apply(peerId, p); } catch { detach(peerId); return false; }
    return true;
  }

  // This player's own walkie-talkie: the same click and beep as a friend's.
  function setLocal({ radio, speaking } = {}) {
    const tx = !!radio && !!speaking;
    if (tx === localTx) return;
    localTx = tx;
    if (tx) playSquelchStart(1);
    else if (radio) playRogerBeep(1);
  }

  // ------------------------------------------------------------ 手持低音炮: the hall music, carried by the host

  // Placed at the host's side, softer through walls and with distance like a voice, but its own chain and a low ceiling.
  function applyBoom() {
    const b = boom;
    if (!b) return;
    listener = readListener() || listener;
    const pose = root.houseAvatars?.voicePose?.(b.peerId) || null, room = pose?.room || '';
    const hidden = !room || !listener || (neverShared().includes(room) && room !== listener.room);
    const at = hidden ? null : worldPosition(room, pose, origins), ear = listener && worldPosition(listener.room, listener, origins);
    const acoustic = hidden ? { mode: 'private', gain: 0, frequency: 550 }
      : computeAcoustics(listener, { room, sub: pose.sub }, worldInfo());
    const far = at && ear ? distanceAcoustics(Math.hypot(at.x - ear.x, at.y - ear.y, at.z - ear.z))
      : { gain: room === listener?.room ? 1 : 0, airHz: 20000 };
    if (at) place(b, { x: at.x, y: at.y - BOOM_HEIGHT, z: at.z });
    const frequency = Math.min(acoustic.frequency, far.airHz), gain = BOOM_LEVEL * acoustic.gain * far.gain * b.volume;
    if (b.frequency !== frequency) { glide(b.lowpass.frequency, frequency, b.ac); b.frequency = frequency; }
    if (b.gain !== gain) { glide(b.out.gain, gain, b.ac); b.gain = gain; }
    b.mode = acoustic.mode;
  }

  // `fade`: let the last note die away before the graph goes.
  function detachBoombox(fade = true) {
    const b = boom;
    if (!b) return false;
    boom = null;
    const cut = () => { for (const node of [b.source, b.bass, b.lowpass, b.panner, b.out]) drop(node); };
    if (!fade || typeof setTimeout !== 'function') { cut(); return true; }
    try { glide(b.out.gain, 0, b.ac); } catch { /* the engine is gone */ }
    setTimeout(cut, BOOM_FADE_MS);
    return true;
  }

  // false: this page cannot place it, so the caller plays the stream some other way.
  function attachBoombox(peerId, stream, volume = 1) {
    if (boom && boom.peerId === peerId && boom.stream === stream) { setBoomboxVolume(volume); return true; }
    detachBoombox();
    try {
      const ac = root.houseRtc?.getAudioContext?.();
      if (!ac || ac.state === 'closed' || !peerId || !stream || !ac.createPanner) return false;
      context = ac;
      if (ac.state === 'suspended') ac.resume?.()?.catch?.(() => {});
      const b = { ac, peerId, stream, volume: clamp01(volume), source: ac.createMediaStreamSource(stream), bass: filter(ac, 'peaking', 120, 0.8),
        lowpass: filter(ac, 'lowpass', 20000, 0.7), panner: ac.createPanner(), out: ac.createGain(), gain: null, frequency: 0, mode: '' };
      if (b.bass.gain) b.bass.gain.value = 2;
      try { b.panner.panningModel = 'HRTF'; } catch { b.panner.panningModel = 'equalpower'; }
      Object.assign(b.panner, { distanceModel: 'linear', refDistance: 1, maxDistance: 10000, rolloffFactor: 0 });
      b.out.gain.value = 0;
      b.source.connect(b.bass);
      b.bass.connect(b.lowpass);
      b.lowpass.connect(b.panner);
      b.panner.connect(b.out);
      b.out.connect(ac.destination);
      boom = b;
      applyBoom();
      arm();
      return true;
    } catch {
      detachBoombox(false);
      return false;
    }
  }

  function setBoomboxVolume(volume) {
    if (!boom) return false;
    boom.volume = clamp01(volume);
    try { applyBoom(); } catch { detachBoombox(false); return false; }
    return true;
  }
  const boomboxLive = () => !!boom && running(boom.ac);
  const inspectBoombox = () => (boom ? { peerId: boom.peerId, output: boom.gain, volume: boom.volume, mode: boom.mode, frequency: boom.frequency } : null);

  // ------------------------------------------------------------ walkie-talkie sounds

  function sfx() {
    const ac = root.houseRtc?.getAudioContext?.();
    return running(ac) ? ac : null;
  }

  function envelope(ac, at, length, peak) {
    const gain = ac.createGain();
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(peak, at + 0.004);
    gain.gain.setValueAtTime(peak, at + length - 0.006);
    gain.gain.linearRampToValueAtTime(0, at + length);
    gain.connect(ac.destination);
    return gain;
  }

  function burst(ac, at, length, peak) {
    const source = ac.createBufferSource(), band = filter(ac, 'bandpass', 1800, 0.9);
    source.buffer = noiseBuffer(ac);
    source.connect(band);
    band.connect(envelope(ac, at, length, peak));
    source.start(at);
    source.stop(at + length);
  }

  function tone(ac, at, length, frequency, peak) {
    const osc = ac.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = frequency;
    osc.connect(envelope(ac, at, length, peak));
    osc.start(at);
    osc.stop(at + length);
  }

  function playSquelchStart(volume = 1) {
    try {
      const ac = sfx(), v = clamp01(volume);
      if (!ac || !v) return false;
      burst(ac, ac.currentTime, 0.012, 0.030 * v);       // a soft click
      burst(ac, ac.currentTime + 0.012, 0.035, 0.015 * v);
      return true;
    } catch { return false; }
  }

  function playRogerBeep(volume = 1) {
    try {
      const ac = sfx(), v = clamp01(volume);
      if (!ac || !v) return false;
      const t = ac.currentTime;
      tone(ac, t, 0.055, 880, 0.018 * v);
      tone(ac, t + 0.055, 0.07, 1180, 0.018 * v);
      burst(ac, t + 0.125, 0.025, 0.018 * v);
      return true;
    } catch { return false; }
  }

  // ------------------------------------------------------------ every frame

  function aim(ac, at, view) {
    const l = ac.listener;
    if (!l) return;
    // The camera's view matrix holds its forward (negated) and up vectors in world axes.
    if (view) facing = [-view[2], -view[6], -view[10], view[1], view[5], view[9]];
    const [fx, fy, fz, ux, uy, uz] = facing || [0, 0, -1, 0, 1, 0];
    if (l.positionX) {
      const values = [[l.positionX, at.x], [l.positionY, at.y + EAR], [l.positionZ, at.z],
        [l.forwardX, fx], [l.forwardY, fy], [l.forwardZ, fz], [l.upX, ux], [l.upY, uy], [l.upZ, uz]];
      for (const [param, value] of values) glide(param, value, ac);
    } else {
      l.setPosition?.(at.x, at.y + EAR, at.z);
      l.setOrientation?.(fx, fy, fz, ux, uy, uz);
    }
  }

  function update(dt, view) {
    if (!peers.size && !boom) return;
    waited += Number.isFinite(dt) ? dt : STEP_S;
    if (waited < STEP_S) return;
    waited = 0;
    listener = readListener() || listener;
    const ear = listener && worldPosition(listener.room, listener, origins);
    try {
      if (ear && context) aim(context, ear, view);
    } catch { /* an old engine without a movable listener keeps the default */ }
    for (const [peerId, p] of peers) {
      try { apply(peerId, p); } catch { detach(peerId); }
    }
    try { applyBoom(); } catch { detachBoombox(false); }
  }

  function setRadioFilter(on) {
    radioFilter = !!on;
    try { root.localStorage?.setItem(FILTER_KEY, radioFilter ? '1' : '0'); } catch {}
    for (const [peerId, p] of peers) {
      try { apply(peerId, p); } catch { detach(peerId); }
    }
    return radioFilter;
  }

  function setInGame(on) {
    if (inGame === !!on) return inGame;
    inGame = !!on;
    for (const [peerId, p] of peers) {
      try { apply(peerId, p); } catch { detach(peerId); }
    }
    return inGame;
  }

  function reset() {
    for (const peerId of [...peers.keys()]) detach(peerId);
    detachBoombox(false);
    context = noise = listener = facing = null;
    localTx = false;
    waited = 0;
  }

  const live = peerId => peers.has(peerId) && running(peers.get(peerId).ac);
  const inspect = peerId => {
    const p = peers.get(peerId);
    return p ? { path: p.path, output: p.gain, ...p.acoustic } : null;
  };

  root.houseSpatialVoice = Object.freeze({
    attach, detach, setPeer, setLocal, live, update, reset, inspect,
    attachBoombox, detachBoombox, setBoomboxVolume, boomboxLive, inspectBoombox,
    radioFilter: () => radioFilter, setRadioFilter, setInGame, playSquelchStart, playRogerBeep,
    computeAcoustics, distanceAcoustics, worldPosition,
  });
})();
