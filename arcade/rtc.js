/* WebRTC voice + host screen share over the relay's signaling channel.
   Classic script, bare-VM safe: nothing touches RTCPeerConnection, getUserMedia,
   AudioContext or the DOM until configure() / a user click asks for it.
   The mic always starts OFF. SDP / ICE / TURN secrets are never logged. */
(() => {
  'use strict';
  const root = typeof window !== 'undefined' ? window : globalThis;

  const LIMITS = { maxSdpBytes: 16384, maxIceBatch: 8, maxCandidateBytes: 1024, maxVoicePeers: 4 };
  const SPEAK_LEVEL = 0.045;       // RMS above this counts as talking
  const SPEAK_HANG_MS = 350;       // keep "speaking" for a moment after the last loud frame
  const PTT_RELEASE_MS = 8000;     // stop the mic device this long after a push-to-talk release
  const DUCK_RATIO = 0.35;         // movie volume while someone talks
  const DUCK_DOWN_MS = 150, DUCK_UP_MS = 500;

  const limits = () => {
    const p = root.houseNetProtocol;
    return (p && p.RTC_LIMITS) || LIMITS;
  };
  const hasPc = () => typeof root.RTCPeerConnection === 'function';
  const media = () => (root.navigator && root.navigator.mediaDevices) || null;
  const now = () => Date.now();
  const bytes = s => (typeof TextEncoder === 'function' ? new TextEncoder().encode(s).length : String(s).length * 3);

  let opts = null;                 // { peerId, role, send, onStateChange, onRemoteStream, onRemoteStreamEnd }
  let sessionGen = 0;
  let iceServers = [], relayOnlyDefault = false, relayOnly = false, hasTurn = false;
  const conns = new Map();         // peerId -> connection entry
  const prePeerIce = new Map();    // peerId -> buffered ICE candidates arriving before ensureConn
  const remote = new Map();        // peerId -> { mic, speaking, sharing, muted, volume, localSpeaking, speakUntil }
  let micStream = null, micTrack = null, micOpen = false, ptt = false, micPending = null, pttTimer = 0;
  let screenStream = null, sharing = false, sharePending = null;
  let speaking = false, speakUntil = 0;
  let audioCtx = null, localMeter = null, meterTimer = 0;
  let lastSentState = '';
  let duck = { factor: 1, userVolume: null, lastSet: null, video: null, timer: 0, at: 0 };

  // ------------------------------------------------------------ helpers

  function cleanIceServers(list) {
    if (!Array.isArray(list)) return [];
    const okUrl = u => typeof u === 'string' && /^(stun|turns?):/i.test(u) && u.length <= 256;
    const out = [];
    for (const s of list.slice(0, 8)) {
      if (!s || typeof s !== 'object') continue;
      const urls = (Array.isArray(s.urls) ? s.urls : [s.urls]).filter(okUrl).slice(0, 8);
      if (!urls.length) continue;
      const entry = { urls };
      if (typeof s.username === 'string') entry.username = s.username.slice(0, 256);
      if (typeof s.credential === 'string') entry.credential = s.credential.slice(0, 256);
      out.push(entry);
    }
    return out;
  }

  const rtcConfiguration = () => ({
    iceServers,
    iceTransportPolicy: relayOnly && hasTurn ? 'relay' : 'all',
  });

  function signal(message) {
    if (!opts || typeof opts.send !== 'function') return false;
    try { return opts.send(message) !== false; } catch { return false; }
  }

  function remoteOf(peerId) {
    let r = remote.get(peerId);
    if (!r) {
      r = { mic: false, speaking: false, sharing: false, muted: false, volume: 1, localSpeaking: false, speakUntil: 0 };
      remote.set(peerId, r);
    }
    return r;
  }

  function snapshot() {
    return {
      supported: hasPc(),
      micSupported: !!(media() && typeof media().getUserMedia === 'function'),
      shareSupported: !!(media() && typeof media().getDisplayMedia === 'function'),
      mic: !!(micTrack && micTrack.enabled),
      micOpen, ptt, speaking, sharing, relayOnly: relayOnly && hasTurn, hasTurn,
      remotePeers: [...remote].map(([peerId, r]) => ({
        peerId, mic: !!r.mic, speaking: !!(r.speaking || r.localSpeaking), sharing: !!r.sharing,
        muted: !!r.muted, volume: r.volume, connected: conns.has(peerId),
      })),
    };
  }

  function changed() {
    if (opts && typeof opts.onStateChange === 'function') {
      try { opts.onStateChange(snapshot()); } catch { /* UI errors stay in the UI */ }
    }
  }

  function publishState() {
    const s = { mic: !!(micTrack && micTrack.enabled), speaking, sharing };
    const key = `${s.mic}|${s.speaking}|${s.sharing}`;
    if (key === lastSentState) return;
    lastSentState = key;
    signal({ type: 'rtc_state', ...s });
  }

  // ------------------------------------------------------------ audio meters

  function ctx() {
    if (audioCtx) return audioCtx;
    const AC = root.AudioContext || root.webkitAudioContext;
    if (typeof AC !== 'function') return null;
    try { audioCtx = new AC(); } catch { audioCtx = null; }
    return audioCtx;
  }

  function makeMeter(stream) {
    const ac = ctx();
    if (!ac || !stream) return null;
    try {
      if (ac.state === 'suspended' && ac.resume) ac.resume().catch(() => {});
      const source = ac.createMediaStreamSource(stream);
      const analyser = ac.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser);         // analysis only: never routed to the speakers
      const buf = new Float32Array(analyser.fftSize);
      return {
        level() {
          analyser.getFloatTimeDomainData(buf);
          let sum = 0;
          for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
          return Math.sqrt(sum / buf.length);
        },
        stop() { try { source.disconnect(); } catch {} },
      };
    } catch { return null; }
  }

  function meterTick() {
    const t = now();
    let dirty = false;
    // Local voice.
    const live = !!(micTrack && micTrack.enabled && localMeter);
    if (live && localMeter.level() > SPEAK_LEVEL) speakUntil = t + SPEAK_HANG_MS;
    const nextSpeaking = live && t < speakUntil;
    if (nextSpeaking !== speaking) { speaking = nextSpeaking; dirty = true; publishState(); }
    // Remote voices (drives ducking and halos without waiting for the relay).
    for (const [peerId, entry] of conns) {
      const r = remoteOf(peerId);
      let next = false;
      if (entry.meter && !r.muted) {
        if (entry.meter.level() > SPEAK_LEVEL) r.speakUntil = t + SPEAK_HANG_MS;
        next = t < r.speakUntil;
      }
      if (next !== r.localSpeaking) { r.localSpeaking = next; dirty = true; }
    }
    if (dirty) changed();
    updateDuck();
  }

  function ensureMeterLoop() {
    if (meterTimer || typeof setInterval !== 'function') return;
    meterTimer = setInterval(meterTick, 100);
  }

  // ------------------------------------------------------------ movie ducking

  function cinemaVideo() {
    return typeof document !== 'undefined' && document.getElementById ? document.getElementById('cinemaVideo') : null;
  }

  function anyRemoteSpeaking() {
    for (const r of remote.values()) if (!r.muted && (r.speaking || r.localSpeaking)) return true;
    return false;
  }

  function applyDuck(video) {
    if (!video || duck.userVolume === null) return;
    const v = Math.max(0, Math.min(1, duck.userVolume * duck.factor));
    try { video.volume = v; } catch {}
    duck.lastSet = video.volume;
  }

  function duckStep() {
    const video = cinemaVideo();
    if (!video) { restoreVolume(); return; }
    if (duck.video && duck.video !== video) {
      if (duck.userVolume !== null) {
        try { duck.video.volume = Math.max(0, Math.min(1, duck.userVolume)); } catch {}
      }
      duck.userVolume = null;
      duck.lastSet = null;
      duck.factor = 1;
    }
    duck.video = video;
    const t = now();
    const dt = Math.max(0, t - (duck.at || t));
    duck.at = t;
    // The user turned the volume knob while ducked: respect their chosen volume as the new baseline.
    if (duck.userVolume !== null && duck.lastSet !== null && Math.abs(video.volume - duck.lastSet) > 0.01) {
      duck.userVolume = Math.max(0, Math.min(1, video.volume));
      duck.lastSet = video.volume;
    }
    const target = anyRemoteSpeaking() ? DUCK_RATIO : 1;
    if (duck.userVolume === null) {
      if (target === 1) return stopDuckTimer();
      duck.userVolume = video.volume;
    }
    const span = target < duck.factor ? DUCK_DOWN_MS : DUCK_UP_MS;
    const step = (1 - DUCK_RATIO) * (dt / span);
    duck.factor = target < duck.factor ? Math.max(target, duck.factor - step) : Math.min(target, duck.factor + step);
    applyDuck(video);
    if (target === 1 && duck.factor >= 1) restoreVolume();
  }

  function stopDuckTimer() {
    if (duck.timer) clearInterval(duck.timer);
    duck.timer = 0;
    duck.at = 0;
  }

  function updateDuck() {
    const want = anyRemoteSpeaking();
    if (!want && duck.userVolume === null) return;
    if (!duck.timer && typeof setInterval === 'function') {
      duck.at = now();
      duck.timer = setInterval(duckStep, 40);
    }
  }

  function restoreVolume() {
    stopDuckTimer();
    const video = duck.video || cinemaVideo();
    if (video && duck.userVolume !== null) {
      try { video.volume = Math.max(0, Math.min(1, duck.userVolume)); } catch {}
    }
    duck = { factor: 1, userVolume: null, lastSet: null, video: null, timer: 0, at: 0 };
  }

  // ------------------------------------------------------------ peer connections

  const polite = other => String(opts && opts.peerId) > String(other);

  function closeEntry(peerId) {
    const entry = conns.get(peerId);
    if (!entry) return;
    conns.delete(peerId);
    clearTimeout(entry.iceTimer);
    if (entry.meter) entry.meter.stop();
    if (entry.audio) {
      try { entry.audio.pause(); entry.audio.srcObject = null; } catch {}
      if (entry.audio.remove) entry.audio.remove();
    }
    if (entry.screen) endRemoteScreen(peerId, entry);
    try { entry.pc.close(); } catch {}
  }

  function endRemoteScreen(peerId, entry) {
    if (!entry || !entry.screen) return;
    entry.screen = null;
    if (opts && typeof opts.onRemoteStreamEnd === 'function') {
      try { opts.onRemoteStreamEnd(peerId); } catch {}
    }
  }

  function flushIce(peerId) {
    const entry = conns.get(peerId);
    if (!entry) return;
    entry.iceTimer = 0;
    const max = limits().maxIceBatch;
    while (entry.iceOut.length) {
      const cands = entry.iceOut.splice(0, max);
      signal({ type: 'rtc_ice', to: peerId, cands });
    }
  }

  async function sendDescription(peerId, entry) {
    const desc = entry.pc.localDescription;
    if (!desc || !desc.sdp) return;
    if (bytes(desc.sdp) > limits().maxSdpBytes) return;     // too big for the relay; drop silently
    signal({ type: desc.type === 'answer' ? 'rtc_answer' : 'rtc_offer', to: peerId, sdp: desc.sdp });
  }

  async function setLocal(pc, kind) {
    try { await pc.setLocalDescription(); return; } catch (error) {
      // Older engines need an explicit description.
      if (!pc.createOffer) throw error;
    }
    const desc = kind === 'answer' ? await pc.createAnswer() : await pc.createOffer();
    await pc.setLocalDescription(desc);
  }

  function ensureConn(peerId) {
    if (!opts || !hasPc() || typeof peerId !== 'string' || !peerId || peerId === opts.peerId) return null;
    if (conns.has(peerId)) return conns.get(peerId);
    if (conns.size >= limits().maxVoicePeers) return null;
    let pc;
    try { pc = new root.RTCPeerConnection(rtcConfiguration()); } catch { return null; }
    const buffered = prePeerIce.get(peerId) || [];
    prePeerIce.delete(peerId);
    const entry = {
      pc, makingOffer: false, ignoreOffer: false, isSettingRemoteAnswerPending: false,
      pendingIce: buffered.slice(0, 64), iceOut: [], iceTimer: 0,
      audioSender: null, screenSenders: [], audio: null, meter: null, screen: null, streams: new Map(),
    };
    conns.set(peerId, entry);
    remoteOf(peerId);

    pc.onnegotiationneeded = async () => {
      try {
        entry.makingOffer = true;
        await setLocal(pc, 'offer');
        if (conns.get(peerId) === entry) await sendDescription(peerId, entry);
      } catch { /* renegotiation will retry on the next change */ } finally {
        entry.makingOffer = false;
      }
    };
    pc.onicecandidate = event => {
      const c = event && event.candidate;
      if (!c || !c.candidate) return;
      if (bytes(c.candidate) > limits().maxCandidateBytes) return;
      entry.iceOut.push({
        candidate: c.candidate,
        sdpMid: typeof c.sdpMid === 'string' ? c.sdpMid.slice(0, 64) : null,
        sdpMLineIndex: Number.isInteger(c.sdpMLineIndex) && c.sdpMLineIndex >= 0 && c.sdpMLineIndex <= 64 ? c.sdpMLineIndex : null,
      });
      if (!entry.iceTimer) entry.iceTimer = setTimeout(() => flushIce(peerId), 60);
    };
    pc.ontrack = event => onTrack(peerId, entry, event);
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' && pc.restartIce) {
        try { pc.restartIce(); } catch {}
      }
      changed();
    };

    if (micTrack) addMicTrack(entry);
    if (sharing && screenStream) addScreenTracks(entry);
    changed();
    return entry;
  }

  function addMicTrack(entry) {
    try {
      if (entry.audioSender) entry.audioSender.replaceTrack(micTrack).catch(() => {});
      else entry.audioSender = entry.pc.addTrack(micTrack, micStream);
    } catch {}
  }

  function tuneScreenSender(sender) {
    if (!sender || !sender.track || sender.track.kind !== 'video') return;
    if (typeof sender.getParameters !== 'function' || typeof sender.setParameters !== 'function') return;
    try {
      const params = sender.getParameters() || {};
      if (!Array.isArray(params.encodings) || !params.encodings.length) params.encodings = [{}];
      params.encodings[0].maxBitrate = 5_000_000;
      params.encodings[0].maxFramerate = 30;
      params.degradationPreference = 'maintain-resolution';
      const p = sender.setParameters(params);
      if (p && p.catch) p.catch(() => {});
    } catch {}
  }

  function retuneEntry(entry) {
    if (!entry) return;
    for (const sender of entry.screenSenders) tuneScreenSender(sender);
  }

  function addScreenTracks(entry) {
    if (!screenStream || entry.screenSenders.length) return;
    for (const track of screenStream.getTracks()) {
      try {
        const sender = entry.pc.addTrack(track, screenStream);
        entry.screenSenders.push(sender);
        tuneScreenSender(sender);
      } catch {}
    }
  }

  function removeScreenTracks(entry) {
    for (const sender of entry.screenSenders) {
      try { entry.pc.removeTrack(sender); } catch {}
    }
    entry.screenSenders = [];
  }

  function onTrack(peerId, entry, event) {
    const stream = (event.streams && event.streams[0]) || null;
    const track = event.track;
    if (!track) return;
    const key = stream ? stream.id : `track:${track.id}`;
    const s = stream || (typeof MediaStream === 'function' ? new MediaStream([track]) : null);
    if (!s) return;
    entry.streams.set(key, s);
    // Classify once every track of this negotiation has arrived.
    setTimeout(() => classify(peerId, entry), 0);
    const onGone = () => setTimeout(() => classify(peerId, entry), 0);
    track.addEventListener && track.addEventListener('ended', onGone);
    if (s.addEventListener) s.addEventListener('removetrack', onGone);
  }

  function classify(peerId, entry) {
    if (conns.get(peerId) !== entry) return;
    let voice = null, screen = null;
    for (const [key, s] of entry.streams) {
      const tracks = s.getTracks().filter(t => t.readyState !== 'ended');
      if (!tracks.length) { entry.streams.delete(key); continue; }
      if (tracks.some(t => t.kind === 'video')) screen = s;
      else voice = voice || s;
    }
    // Voice: one hidden <audio> per peer, plus a meter for halos and ducking.
    if (voice && (!entry.audio || entry.audio.srcObject !== voice)) {
      if (!entry.audio && typeof Audio === 'function') {
        entry.audio = new Audio();
        entry.audio.autoplay = true;
      }
      if (entry.audio) {
        const r = remoteOf(peerId);
        entry.audio.srcObject = voice;
        entry.audio.muted = !!r.muted;
        entry.audio.volume = r.volume;
        const p = entry.audio.play && entry.audio.play();
        if (p && p.catch) p.catch(() => {});
      }
      if (entry.meter) entry.meter.stop();
      entry.meter = makeMeter(voice);
      ensureMeterLoop();
    }
    // Screen: hand the stream to net.js, which projects it on the cinema wall.
    if (screen && entry.screen !== screen) {
      entry.screen = screen;
      if (opts && typeof opts.onRemoteStream === 'function') {
        try { opts.onRemoteStream(peerId, screen); } catch {}
      }
    } else if (!screen && entry.screen) {
      endRemoteScreen(peerId, entry);
    }
    changed();
  }

  // ------------------------------------------------------------ signaling in

  async function onOffer(from, sdp) {
    if (!opts || typeof sdp !== 'string' || !sdp || bytes(sdp) > limits().maxSdpBytes) return;
    const entry = ensureConn(from);
    if (!entry) return;
    const pc = entry.pc;
    const readyForOffer = !entry.makingOffer && (pc.signalingState === 'stable' || entry.isSettingRemoteAnswerPending);
    entry.ignoreOffer = !polite(from) && !readyForOffer;
    if (entry.ignoreOffer) return;
    try {
      await pc.setRemoteDescription({ type: 'offer', sdp });
      await drainIce(entry);
      await setLocal(pc, 'answer');
      if (conns.get(from) === entry) await sendDescription(from, entry);
    } catch { /* a broken offer just leaves this pair silent */ }
  }

  async function onAnswer(from, sdp) {
    const entry = conns.get(from);
    if (!entry || typeof sdp !== 'string' || !sdp || bytes(sdp) > limits().maxSdpBytes) return;
    if (entry.pc.signalingState !== 'have-local-offer') return;
    try {
      entry.isSettingRemoteAnswerPending = true;
      await entry.pc.setRemoteDescription({ type: 'answer', sdp });
      entry.ignoreOffer = false;
      await drainIce(entry);
      retuneEntry(entry);
    } catch {} finally {
      entry.isSettingRemoteAnswerPending = false;
    }
  }

  async function drainIce(entry) {
    const list = entry.pendingIce.splice(0);
    for (const c of list) {
      try { await entry.pc.addIceCandidate(c); } catch {}
    }
  }

  async function onIce(from, cands) {
    if (!opts || typeof from !== 'string' || from === opts.peerId || !Array.isArray(cands)) return;
    const entry = conns.get(from);
    if (entry && entry.ignoreOffer) return;
    for (const raw of cands.slice(0, limits().maxIceBatch)) {
      if (!raw || typeof raw.candidate !== 'string' || bytes(raw.candidate) > limits().maxCandidateBytes) continue;
      const c = {
        candidate: raw.candidate,
        sdpMid: typeof raw.sdpMid === 'string' ? raw.sdpMid : null,
        sdpMLineIndex: Number.isInteger(raw.sdpMLineIndex) ? raw.sdpMLineIndex : null,
      };
      if (!entry) {
        let q = prePeerIce.get(from);
        if (!q) { q = []; prePeerIce.set(from, q); }
        if (q.length < 64) q.push(c);
        continue;
      }
      if (!entry.pc.remoteDescription) {
        if (entry.pendingIce.length < 64) entry.pendingIce.push(c);
        continue;
      }
      try { await entry.pc.addIceCandidate(c); } catch { /* ignored offers make stray candidates */ }
    }
  }

  function onPeerRtcState(peerId, state) {
    if (!opts || typeof peerId !== 'string' || peerId === opts.peerId || !state) return;
    const r = remoteOf(peerId);
    r.mic = !!state.mic;
    r.speaking = !!state.speaking && r.mic;
    const wasSharing = r.sharing;
    r.sharing = !!state.sharing;
    if (wasSharing && !r.sharing) endRemoteScreen(peerId, conns.get(peerId));
    updateDuck();
    changed();
  }

  // ------------------------------------------------------------ peers

  function syncPeers(peerIds) {
    const keep = new Set(Array.isArray(peerIds) ? peerIds.filter(id => typeof id === 'string') : []);
    for (const id of [...conns.keys()]) if (!keep.has(id)) closeEntry(id);
    for (const id of [...remote.keys()]) if (!keep.has(id)) remote.delete(id);
    for (const id of keep) {
      if (opts && id === opts.peerId) continue;
      remoteOf(id);
      if (micTrack || sharing) ensureConn(id);
    }
    changed();
  }

  function onPeerJoined(peerId) {
    if (!opts || typeof peerId !== 'string' || peerId === opts.peerId) return;
    remoteOf(peerId);
    if (micTrack || sharing) ensureConn(peerId);
    changed();
  }

  function onPeerLeft(peerId) {
    closeEntry(peerId);
    prePeerIce.delete(peerId);
    remote.delete(peerId);
    // Reclaim freed voice/share slot for any previously skipped peer.
    if (micTrack || sharing) {
      for (const id of remote.keys()) {
        if (conns.size >= limits().maxVoicePeers) break;
        if (!conns.has(id)) {
          const entry = ensureConn(id);
          if (entry && sharing && screenStream) addScreenTracks(entry);
        }
      }
    }
    updateDuck();
    changed();
  }

  // ------------------------------------------------------------ microphone

  function applyMicEnabled() {
    const enabled = micOpen || ptt;
    if (micTrack) micTrack.enabled = enabled;
    if (!enabled) { speaking = false; speakUntil = 0; }
    publishState();
    changed();
  }

  async function acquireMic() {
    if (micTrack) return true;
    if (micPending) return micPending;
    const md = media();
    if (!md || typeof md.getUserMedia !== 'function') return false;
    micPending = (async () => {
      try {
        const stream = await md.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
          video: false,
        });
        const track = stream.getAudioTracks()[0];
        if (!track || !opts) { stream.getTracks().forEach(t => t.stop()); return false; }
        if (!micOpen && !ptt) {                 // user let go before permission arrived
          stream.getTracks().forEach(t => t.stop());
          return false;
        }
        micStream = stream;
        micTrack = track;
        track.addEventListener && track.addEventListener('ended', () => { if (micTrack === track) releaseMic(); });
        localMeter = makeMeter(stream);
        ensureMeterLoop();
        for (const id of remote.keys()) {
          const entry = ensureConn(id);
          if (entry) addMicTrack(entry);
        }
        return true;
      } catch {
        return false;
      } finally {
        micPending = null;
      }
    })();
    return micPending;
  }

  function releaseMic() {
    clearTimeout(pttTimer);
    pttTimer = 0;
    if (localMeter) localMeter.stop();
    localMeter = null;
    if (micStream) micStream.getTracks().forEach(t => { try { t.stop(); } catch {} });
    micStream = micTrack = null;
    for (const entry of conns.values()) {
      if (entry.audioSender) {
        try { entry.audioSender.replaceTrack(null).catch(() => {}); } catch {}
      }
    }
    micOpen = false;
    ptt = false;
    speaking = false;
    speakUntil = 0;
    publishState();
    changed();
  }

  async function setMic(enabled) {
    if (!opts || !hasPc()) return false;
    if (!enabled) {
      micOpen = false;
      if (!ptt) releaseMic();
      else applyMicEnabled();
      return false;
    }
    micOpen = true;
    clearTimeout(pttTimer);
    const ok = await acquireMic();
    if (!ok) { micOpen = false; changed(); return false; }
    applyMicEnabled();
    return true;
  }

  function toggleMic() {
    return setMic(!micOpen);
  }

  async function setPushToTalk(active) {
    if (!opts || !hasPc()) return false;
    active = !!active;
    if (active === ptt) return ptt;
    ptt = active;
    clearTimeout(pttTimer);
    if (ptt) {
      const gen = sessionGen;
      const ok = await acquireMic();
      if (gen !== sessionGen) { releaseMic(); return false; }
      if (!ok) { ptt = false; changed(); return false; }
      // User may have released PTT while permission prompt was pending.
      if (!ptt && !micOpen) {
        applyMicEnabled();
        releaseMic();
        return false;
      }
      applyMicEnabled();
      return true;
    }
    applyMicEnabled();
    // Keep the device warm briefly so rapid presses do not re-prompt; then let it go.
    if (!micOpen && micTrack) pttTimer = setTimeout(() => { if (!micOpen && !ptt) releaseMic(); }, PTT_RELEASE_MS);
    return false;
  }

  function setPeerMuted(peerId, muted) {
    if (!remote.has(peerId)) return;
    const r = remoteOf(peerId);
    r.muted = !!muted;
    const entry = conns.get(peerId);
    if (entry && entry.audio) entry.audio.muted = r.muted;
    updateDuck();
    changed();
  }

  function setPeerVolume(peerId, vol) {
    if (!remote.has(peerId)) return;
    const r = remoteOf(peerId);
    r.volume = Math.max(0, Math.min(1, Number.isFinite(Number(vol)) ? Number(vol) : 1));
    const entry = conns.get(peerId);
    if (entry && entry.audio) entry.audio.volume = r.volume;
    changed();
  }

  function setRelayOnly(enabled) {
    relayOnly = !!enabled && hasTurn;
    const cfg = rtcConfiguration();
    for (const [peerId, entry] of [...conns.entries()]) {
      try {
        entry.pc.setConfiguration(cfg);
        if (entry.pc.restartIce) entry.pc.restartIce();
      } catch {
        // Never fail open: recreate the peer connection under the enforced policy.
        closeEntry(peerId);
        const next = ensureConn(peerId);
        if (next && sharing && screenStream) addScreenTracks(next);
      }
    }
    changed();
    return relayOnly;
  }

  // ------------------------------------------------------------ screen share (host only)

  function activateHostStream(stream, ownsTracks) {
    const video = stream.getVideoTracks()[0];
    if (!video) {
      if (ownsTracks) stream.getTracks().forEach(t => { try { t.stop(); } catch {} });
      return false;
    }
    if ('contentHint' in video) video.contentHint = 'motion';
    video.addEventListener && video.addEventListener('ended', () => { if (screenStream === stream) stopScreenShare(); });
    screenStream = stream;
    screenOwnsTracks = ownsTracks;
    sharing = true;
    for (const id of remote.keys()) {
      const entry = ensureConn(id);
      if (entry) addScreenTracks(entry);
    }
    publishState();
    changed();
    return true;
  }

  let screenOwnsTracks = true;

  async function startVideoElementShare(videoEl) {
    if (!opts || opts.role !== 'host' || !hasPc() || sharing || !videoEl) return false;
    const capture = videoEl.captureStream || videoEl.mozCaptureStream;
    if (typeof capture !== 'function') return false;
    try {
      const stream = capture.call(videoEl, 30);
      if (!stream || !stream.getVideoTracks || !stream.getVideoTracks().length) {
        if (stream && stream.getTracks) stream.getTracks().forEach(t => { try { t.stop(); } catch {} });
        return false;
      }
      // captureStream() creates independent cloned MediaStreamTracks; stop them cleanly on teardown.
      return activateHostStream(stream, true);
    } catch {
      return false;
    }
  }

  async function startScreenShare() {
    if (!opts || opts.role !== 'host' || !hasPc() || sharing) return sharing;
    if (sharePending) return sharePending;
    const md = media();
    if (!md || typeof md.getDisplayMedia !== 'function') return false;
    const gen = sessionGen;
    sharePending = (async () => {
      try {
        const stream = await md.getDisplayMedia({
          video: { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30, max: 30 } },
          audio: true,
          selfBrowserSurface: 'exclude',
          preferCurrentTab: false,
          surfaceSwitching: 'include',
        });
        if (gen !== sessionGen || !opts || opts.role !== 'host') {
          stream.getTracks().forEach(t => t.stop());
          return false;
        }
        return activateHostStream(stream, true);
      } catch {
        return false;
      } finally {
        sharePending = null;
      }
    })();
    return sharePending;
  }

  function stopScreenShare() {
    if (!screenStream && !sharing) return false;
    for (const entry of conns.values()) removeScreenTracks(entry);
    if (screenStream && screenOwnsTracks) screenStream.getTracks().forEach(t => { try { t.stop(); } catch {} });
    screenStream = null;
    screenOwnsTracks = true;
    sharing = false;
    publishState();
    changed();
    return true;
  }

  // ------------------------------------------------------------ lifecycle

  function configure(rtcConfig, options) {
    reset();
    const cfg = rtcConfig && typeof rtcConfig === 'object' ? rtcConfig : {};
    iceServers = cleanIceServers(cfg.iceServers);
    hasTurn = iceServers.some(s => s.urls.some(u => /^turns?:/i.test(u)));
    relayOnlyDefault = !!cfg.relayOnlyDefault && hasTurn;
    relayOnly = relayOnlyDefault;
    const o = options && typeof options === 'object' ? options : {};
    opts = {
      peerId: typeof o.peerId === 'string' ? o.peerId : '',
      role: o.role === 'host' ? 'host' : 'guest',
      send: o.send, onStateChange: o.onStateChange,
      onRemoteStream: o.onRemoteStream, onRemoteStreamEnd: o.onRemoteStreamEnd,
    };
    changed();
    return hasPc();
  }

  function reset() {
    sessionGen++;
    const hadOpts = !!opts;
    stopScreenShare();
    if (micStream || micTrack) releaseMic();
    micOpen = ptt = false;
    for (const id of [...conns.keys()]) closeEntry(id);
    prePeerIce.clear();
    remote.clear();
    if (meterTimer) clearInterval(meterTimer);
    meterTimer = 0;
    restoreVolume();
    if (audioCtx && audioCtx.close) audioCtx.close().catch(() => {});
    audioCtx = null;
    speaking = false;
    speakUntil = 0;
    lastSentState = '';
    if (hadOpts) changed();
    opts = null;
    iceServers = [];
    relayOnly = relayOnlyDefault = hasTurn = false;
  }

  root.houseRtc = Object.freeze({
    configure, syncPeers, onPeerJoined, onPeerLeft,
    onOffer, onAnswer, onIce, onPeerRtcState,
    toggleMic, setMic, setPushToTalk, setPeerMuted, setPeerVolume,
    setRelayOnly, startScreenShare, startVideoElementShare, stopScreenShare,
    state: snapshot, reset,
  });
})();
