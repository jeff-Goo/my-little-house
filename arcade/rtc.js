/* WebRTC voice + host screen share over the relay's signaling channel.
   Classic script, bare-VM safe: nothing touches RTCPeerConnection, getUserMedia,
   AudioContext or the DOM until configure() / a user click asks for it.
   The mic always starts OFF. SDP / ICE / TURN secrets are never logged. */
(() => {
  'use strict';
  const root = typeof window !== 'undefined' ? window : globalThis;

  const LIMITS = { maxSdpBytes: 16384, maxIceBatch: 8, maxCandidateBytes: 1024, maxVoicePeers: 6 };
  const SPEAK_LEVEL = 0.022;       // RMS above this counts as talking
  const SPEAK_HANG_MS = 350;       // keep "speaking" for a moment after the last loud frame
  const PTT_RELEASE_MS = 8000;     // stop the mic device this long after a push-to-talk release
  const DUCK_RATIO = 0.35;         // movie volume while someone talks
  const DUCK_DOWN_MS = 150, DUCK_UP_MS = 500;

  const limits = () => {
    const p = root.houseNetProtocol;
    return (p && p.RTC_LIMITS) || LIMITS;
  };
  // Every room guest (6) may need a photo channel, even when nobody talks.
  const maxPeers = () => Math.max(6, limits().maxVoicePeers);
  const DATA_LABEL = 'house-photos';
  const DATA_LOW_WATER = 64 * 1024;
  const hasPc = () => typeof root.RTCPeerConnection === 'function';
  const media = () => (root.navigator && root.navigator.mediaDevices) || null;
  const now = () => Date.now();
  const bytes = s => (typeof TextEncoder === 'function' ? new TextEncoder().encode(s).length : String(s).length * 3);

  let opts = null;                 // { peerId, role, send, onStateChange, onRemoteStream, onRemoteStreamEnd, onData* }
  const dataWanted = new Set();    // host side: peers that should get a 'house-photos' DataChannel
  let sessionGen = 0;
  let iceServers = [], relayOnlyDefault = false, relayOnly = false, hasTurn = false;
  const conns = new Map();         // peerId -> connection entry
  const prePeerIce = new Map();    // peerId -> buffered ICE candidates arriving before ensureConn
  const remote = new Map();        // peerId -> { mic, speaking, sharing, muted, volume, localSpeaking, speakUntil }
  let micStream = null, micTrack = null, micOpen = false, ptt = false, micPending = null, pttTimer = 0;
  let screenStream = null, sharing = false, sharePending = null;
  let external = null;             // { kind, onStop } while a ready-made stream (Shared TV) is shared
  // Hall music broadcast: its own stream and senders, independent of the screen share and the mic.
  // musicStream names the broadcast (its id is what guests match); musicTrack is what is being sent now.
  let musicStream = null, musicTrack = null, musicOwnsTracks = false, musicOnStop = null;
  const MUSIC_BITRATE = 256_000, VOICE_BITRATE = 48_000;
  let boombox = false;             // host's wish to carry the music around (手持低音炮); off = the hall's stage only
  const STREAM_ID = /^[a-zA-Z0-9_-]{1,80}$/;
  let speaking = false, speakUntil = 0;
  let radio = false;               // walkie-talkie mode: heard everywhere, never on by itself
  let audioCtx = null, localMeter = null, meterTimer = 0;
  let lastSentState = '';
  let duck = { factor: 1, userVolume: null, lastSet: null, video: null, timer: 0, at: 0 };

  // Screen / film / TV video presets. 'hd' (default) is a crisp 720p H.264 stream; 'smooth' is the
  // one-click 540p fallback for slower uplinks. The encoder always keeps the frame rate and drops resolution.
  const VIDEO_BITRATE = { smooth: 2_400_000, hd: 3_600_000 };
  const QUALITY_KEY = 'house-video-quality';
  let videoQuality = 'hd';
  try {
    if (root.localStorage && root.localStorage.getItem(QUALITY_KEY) === 'smooth') videoQuality = 'smooth';
  } catch { /* storage blocked: keep the default */ }
  // 'motion' while a video plays; 'detail' for a still homepage / paused video (sharp text & thumbnails).
  let contentHint = 'motion';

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
    // One transport per friend from the first offer on. The default gathers one per kind of media, and every one of
    // those costs a TURN allocation: with three players the relay's quota is what the last pair would run into.
    bundlePolicy: 'max-bundle',
  });

  function signal(message) {
    if (!opts || typeof opts.send !== 'function') return false;
    try { return opts.send(message) !== false; } catch { return false; }
  }

  function remoteOf(peerId) {
    let r = remote.get(peerId);
    if (!r) {
      r = { mic: false, speaking: false, sharing: false, radio: false, muted: false, volume: 1, localSpeaking: false, speakUntil: 0,
        musicSharing: false, musicStreamId: '', musicTrackId: '', boombox: false };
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
      micOpen, ptt, speaking, sharing, radio, relayOnly: relayOnly && hasTurn, hasTurn,
      shareKind: sharing ? (film ? 'film' : (external ? external.kind : 'screen')) : '',
      videoQuality, musicSharing: !!musicTrack, boombox,
      remotePeers: [...remote].map(([peerId, r]) => ({
        peerId, mic: !!r.mic, speaking: !!(r.speaking || r.localSpeaking), sharing: !!r.sharing, musicSharing: !!r.musicSharing,
        boombox: !!r.boombox,
        muted: !!r.muted, volume: r.volume, connected: conns.has(peerId), radio: !!r.radio,
      })),
    };
  }

  function changed() {
    if (opts && typeof opts.onStateChange === 'function') {
      try { opts.onStateChange(snapshot()); } catch { /* UI errors stay in the UI */ }
    }
  }

  function publishState() {
    const s = { mic: !!(micTrack && micTrack.enabled), speaking, sharing, radio,
      musicSharing: !!musicTrack, musicStreamId: musicTrack && STREAM_ID.test(musicStream.id) ? musicStream.id : '',
      musicTrackId: musicTrack && STREAM_ID.test(musicTrack.id || '') ? musicTrack.id : '', boombox: !!musicTrack && boombox };
    spatialCall('setLocal', { radio, speaking });
    const key = `${s.mic}|${s.speaking}|${s.sharing}|${s.radio}|${s.musicSharing}|${s.musicStreamId}|${s.musicTrackId}|${s.boombox}`;
    if (key === lastSentState) return;
    lastSentState = key;
    signal({ type: 'rtc_state', ...s });
  }

  function setRadio(on) {
    if (!opts) return false;
    radio = !!on;
    refreshVoiceGate();
    publishState();
    changed();
    return radio;
  }
  const toggleRadio = () => setRadio(!radio);

  // ------------------------------------------------------------ spatial voice (spatial-voice.js)

  function spatialCall(name, ...args) {
    try { return root.houseSpatialVoice?.[name]?.(...args); } catch { return false; }
  }

  const voiceState = r => ({ muted: !!r.muted, volume: r.volume, radio: !!r.radio, speaking: !!(r.speaking || r.localSpeaking) });

  // The <audio> element stays on the stream either way (WebKit and Chromium only decode WebRTC
  // audio that something plays); it is silent while the Web Audio graph is what you hear.
  function applyAudio(peerId, entry) {
    if (!entry || !entry.audio) return;
    const r = remoteOf(peerId);
    const muted = !!(entry.spatial && spatialCall('live', peerId) === true) || !!r.muted;
    if (entry.audio.muted !== muted) entry.audio.muted = muted;
    if (entry.audio.volume !== r.volume) entry.audio.volume = r.volume;
  }

  function voiceSync(peerId) {
    const entry = conns.get(peerId);
    if (entry && entry.spatial) entry.spatial = spatialCall('setPeer', peerId, voiceState(remoteOf(peerId))) === true;
    applyAudio(peerId, entry);
  }

  // ------------------------------------------------------------ audio meters

  function ctx() {
    if (audioCtx) return audioCtx;
    const AC = root.AudioContext || root.webkitAudioContext;
    if (typeof AC !== 'function') return null;
    try { audioCtx = new AC({ latencyHint: 'interactive' }); } catch {
      try { audioCtx = new AC(); } catch { audioCtx = null; }      // an engine that takes no options
    }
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
      if (next !== r.localSpeaking) { r.localSpeaking = next; dirty = true; voiceSync(peerId); }
      else applyAudio(peerId, entry);       // the AudioContext may have woken or gone to sleep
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
    if (entry.watch) clearTimeout(entry.watch);
    entry.watch = 0;
    if (entry.meter) entry.meter.stop();
    if (entry.spatial) spatialCall('detach', peerId);
    if (entry.audio) {
      try { entry.audio.pause(); entry.audio.srcObject = null; } catch {}
      if (entry.audio.remove) entry.audio.remove();
    }
    if (entry.screen) endRemoteScreen(peerId, entry);
    if (entry.music) endRemoteMusic(peerId, entry);
    if (entry.dcRetryTimer) clearTimeout(entry.dcRetryTimer);
    entry.dcRetryTimer = 0;
    dropData(peerId, entry);
    dropPose(entry);
    try { entry.pc.close(); } catch {}
  }

  // The m-sections of a description. `streamId` / `trackId` come from a=msid: the sender's own names for what the
  // section carries, which stay true where the browser renames event.streams[0] on arrival (WebKit).
  function sdpSections(sdp) {
    return String(sdp || '').split(/^(?=m=)/m).filter(text => text.startsWith('m=')).map(text => {
      const msid = /^a=msid:(\S+)(?: (\S+))?/m.exec(text);
      return { kind: /^m=(\w*)/.exec(text)[1], mid: (/^a=mid:(\S+)/m.exec(text) || [])[1] || '',
        streamId: msid && msid[1] !== '-' ? msid[1] : '', trackId: (msid && msid[2]) || '',
        stereo: /^a=fmtp:\d+ (?:[^\r\n]*;)?\s*stereo=1/m.test(text),
        speech: /^a=fmtp:\d+ (?:[^\r\n]*;)?\s*stereo=0/m.test(text) };
    });
  }
  const remoteSections = entry => { try { return sdpSections(entry.pc.remoteDescription?.sdp); } catch { return []; } };
  const isMusicSection = (section, state) => !!((state.musicStreamId && section.streamId === state.musicStreamId)
    || (state.musicTrackId && section.trackId === state.musicTrackId));

  // Opus as music: stereo, 256 kbps, variable rate. Opus as speech: mono, short packets, error correction. The line
  // says what this end wants to receive, so both the sharer's offer and the watcher's answer carry it.
  const MUSIC_FMTP = { stereo: '1', 'sprop-stereo': '1', maxaveragebitrate: '256000', cbr: '0' };
  const VOICE_FMTP = { minptime: '10', useinbandfec: '1', stereo: '0' };
  function tuneOpusSection(section, music) {
    const want = music ? MUSIC_FMTP : VOICE_FMTP;
    const replaced = music ? MUSIC_FMTP : { ...MUSIC_FMTP, ...VOICE_FMTP };
    let out = section;
    for (const [, pt] of section.matchAll(/^a=rtpmap:(\d+) opus\/48000/gim)) {
      const fmtp = new RegExp(`^a=fmtp:${pt} ([^\r\n]*)`, 'm');
      const found = fmtp.exec(out);
      const params = (found ? found[1].split(';') : []).map(p => p.trim()).filter(p => p && !(p.split('=')[0] in replaced));
      const line = `a=fmtp:${pt} ${params.concat(Object.entries(want).map(([k, v]) => `${k}=${v}`)).join(';')}`;
      out = found ? out.replace(fmtp, line)
        : out.replace(new RegExp(`^(a=rtpmap:${pt} opus/[^\r\n]*)(\r?\n)`, 'im'), `$1$2${line}$2`);
    }
    return out;
  }
  // Each m=audio by its own use (the payload number repeats in every one of them). musicMids null: all of them are music.
  function enhanceOpusStereoSdp(sdp, musicMids) {
    return String(sdp).split(/^(?=m=)/m).map(part => {
      if (!part.startsWith('m=audio')) return part;
      const mid = (/^a=mid:(\S+)/m.exec(part) || [])[1];
      return tuneOpusSection(part, !musicMids || musicMids.has(mid));
    }).join('');
  }
  // The sections that carry the hall music or a shared screen's sound: what this end sends that way, and what the
  // host sends here. A guest also follows a line the host itself marked stereo (its rtc_state may still be on the way).
  function stereoMids(entry) {
    const mids = new Set(), sending = [...entry.musicSenders, ...entry.screenSenders];
    for (const t of entry.pc.getTransceivers()) if (t.mid && sending.includes(t.sender)) mids.add(String(t.mid));
    // Any friend may be the one showing a film; only the host has hall music.
    const theirs = remoteSections(entry), state = remoteOf(entry.peerId);
    const fromHost = !!(opts && opts.hostPeerId && entry.peerId === opts.hostPeerId);
    const filmed = new Set(theirs.filter(s => s.kind === 'video' && s.streamId).map(s => s.streamId));
    for (const s of theirs) {
      if (s.kind === 'audio' && s.streamId && (filmed.has(s.streamId) || (fromHost && (s.stereo || isMusicSection(s, state))))) mids.add(s.mid);
    }
    return mids;
  }

  // ------------------------------------------------------------ positions: 'house-pose'
  // Unordered and never retransmitted: a late position is worth nothing. Only on connections that exist
  // anyway (voice, a shared screen, photos); everyone else is reached through the relay.

  const POSE_LABEL = 'house-pose', POSE_PING_MS = 5000, POSE_BACKLOG = 16384;
  let poseListener = null, poseTimer = 0;
  const poseClock = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
  const poseOpen = entry => !!entry && !!entry.pose && entry.pose.readyState === 'open';

  // One side of each pair opens it: the host, and between two guests the lower id. Asked on both ends, so it may
  // only look at the pair itself, never at which of the two we are.
  const opensPose = (from, to) => from === 'host'
    || (!!opts.hostPeerId && from !== opts.hostPeerId && to !== opts.hostPeerId && from < to);

  function pingPose(entry) {
    if (!poseOpen(entry)) return;
    try { entry.pose.send(JSON.stringify({ t: 'ping', ts: poseClock() })); } catch { /* next time */ }
  }
  function attachPose(peerId, entry, dc) {
    entry.pose = dc;
    const mine = () => conns.get(peerId) === entry && entry.pose === dc;
    dc.onopen = () => {
      if (!mine()) return;
      if (!poseTimer && typeof setInterval === 'function') poseTimer = setInterval(() => { for (const e of conns.values()) pingPose(e); }, POSE_PING_MS);
      pingPose(entry);
    };
    dc.onmessage = event => {
      const data = event && event.data;
      if (!mine() || typeof data !== 'string' || data.length > 1024) return;
      let msg;
      try { msg = JSON.parse(data); } catch { return; }
      if (msg?.t === 'ping') {
        try { dc.send(JSON.stringify({ t: 'pong', ts: msg.ts })); } catch {}
      } else if (msg?.t === 'pong') {
        const sample = poseClock() - msg.ts;
        if (Number.isFinite(sample) && sample >= 0) {
          entry.poseRtt = entry.poseRtt === null ? sample : entry.poseRtt * 0.6 + sample * 0.4;
          changed();
        }
      } else if (poseListener) {
        try { poseListener(peerId, msg); } catch { /* the listener's own fault */ }
      }
    };
    dc.onclose = () => { if (mine()) { entry.pose = null; entry.poseRtt = null; changed(); } };
    dc.onerror = () => {};
    if (dc.readyState === 'open') dc.onopen();
  }
  function openPose(peerId, entry) {
    if (entry.pose || typeof entry.pc.createDataChannel !== 'function'
        || !opensPose(opts.role === 'host' ? 'host' : opts.peerId, peerId)) return;
    try { attachPose(peerId, entry, entry.pc.createDataChannel(POSE_LABEL, { ordered: false, maxRetransmits: 0 })); } catch {}
  }
  function dropPose(entry) {
    const dc = entry && entry.pose;
    if (!dc) return;
    entry.pose = null;
    entry.poseRtt = null;
    dc.onopen = dc.onmessage = dc.onclose = null;
    try { dc.close(); } catch {}
  }
  // To every open channel `allow` accepts; returns the peer ids it went to.
  function sendPose(text, allow) {
    const sent = [];
    for (const [peerId, entry] of conns) {
      if (!poseOpen(entry) || (allow && !allow(peerId)) || entry.pose.bufferedAmount > POSE_BACKLOG) continue;
      try { entry.pose.send(text); sent.push(peerId); } catch { /* the relay carries this one */ }
    }
    return sent;
  }
  function onPose(cb) { poseListener = typeof cb === 'function' ? cb : null; }
  // Round trip in ms: to the host when that is direct, else the mean of what is; null when nothing is.
  function p2pRtt() {
    const known = [...conns.values()].filter(e => poseOpen(e) && e.poseRtt !== null);
    if (!known.length) return null;
    const host = known.find(e => e.peerId === opts?.hostPeerId);
    return host ? host.poseRtt : known.reduce((sum, e) => sum + e.poseRtt, 0) / known.length;
  }

  // ------------------------------------------------------------ photo DataChannel

  function callData(name, ...args) {
    if (opts && typeof opts[name] === 'function') {
      try { opts[name](...args); } catch { /* photo sync errors stay there */ }
    }
  }

  function attachData(peerId, entry, dc) {
    entry.dc = dc;
    try { dc.binaryType = 'arraybuffer'; } catch {}
    try { dc.bufferedAmountLowThreshold = DATA_LOW_WATER; } catch {}
    const mine = () => conns.get(peerId) === entry && entry.dc === dc;
    dc.onopen = () => {
      if (!mine()) return;
      entry.dcRetries = 0;
      if (entry.dcRetryTimer) { clearTimeout(entry.dcRetryTimer); entry.dcRetryTimer = 0; }
      callData('onDataOpen', peerId, dc);
    };
    dc.onmessage = event => { if (mine()) callData('onDataMessage', peerId, event && event.data); };
    dc.onclose = () => {
      if (!mine()) return;
      entry.dc = null;
      callData('onDataClose', peerId);
      // Bounded automatic recovery if the DataChannel drops unexpectedly while still authorized.
      if (opts && opts.role === 'host' && dataWanted.has(peerId) && (entry.dcRetries || 0) < 3 && typeof setTimeout === 'function') {
        const delay = 1000 * Math.pow(2, entry.dcRetries || 0);
        entry.dcRetries = (entry.dcRetries || 0) + 1;
        entry.dcRetryTimer = setTimeout(() => {
          entry.dcRetryTimer = 0;
          if (conns.get(peerId) === entry && !entry.dc && dataWanted.has(peerId)) openData(peerId, entry);
        }, delay);
      }
    };
    dc.onerror = () => {};
    if (dc.readyState === 'open') dc.onopen();
  }

  function openData(peerId, entry) {
    if (!entry || entry.dc || !opts || opts.role !== 'host' || typeof entry.pc.createDataChannel !== 'function') return;
    try { attachData(peerId, entry, entry.pc.createDataChannel(DATA_LABEL, { ordered: true })); } catch {}
  }

  // Closes the photo channel only: voice, screen share and the peer connection stay as they are.
  function dropData(peerId, entry) {
    if (entry && entry.dcRetryTimer) { clearTimeout(entry.dcRetryTimer); entry.dcRetryTimer = 0; }
    const dc = entry && entry.dc;
    if (!dc) return;
    entry.dc = null;
    dc.onopen = dc.onmessage = dc.onclose = null;
    try { dc.close(); } catch {}
    callData('onDataClose', peerId);
  }

  function setDataPeer(peerId, enabled) {
    if (typeof peerId !== 'string' || !peerId) return false;
    if (!enabled) {
      dataWanted.delete(peerId);
      dropData(peerId, conns.get(peerId));
      return true;
    }
    if (!opts || peerId === opts.peerId) return false;
    dataWanted.add(peerId);
    const entry = ensureConn(peerId);
    if (entry && opts.role === 'host') openData(peerId, entry);
    return !!entry;
  }

  function dataChannel(peerId) {
    const entry = conns.get(peerId);
    return entry && entry.dc && entry.dc.readyState === 'open' ? entry.dc : null;
  }

  // Largest single message the SCTP transport accepts (0 when unknown).
  function dataMaxMessageSize(peerId) {
    const entry = conns.get(peerId);
    const size = entry && entry.pc && entry.pc.sctp ? Number(entry.pc.sctp.maxMessageSize) : 0;
    return Number.isFinite(size) && size > 0 ? size : 0;
  }

  function sendData(peerId, payload) {
    const dc = dataChannel(peerId);
    if (!dc) return false;
    try { dc.send(payload); return true; } catch { return false; }
  }

  function endRemoteScreen(peerId, entry) {
    if (!entry || !entry.screen) return;
    entry.screen = null;
    if (opts && typeof opts.onRemoteStreamEnd === 'function') {
      try { opts.onRemoteStreamEnd(peerId); } catch {}
    }
  }

  function endRemoteMusic(peerId, entry) {
    if (!entry || !entry.music) return;
    entry.music = null;
    if (opts && typeof opts.onRemoteMusicEnd === 'function') {
      try { opts.onRemoteMusicEnd(peerId); } catch {}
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
    // Without a way to tell the sections apart, all are music while anything is shared and speech otherwise.
    const shared = sharing || musicTrack || [...remote.values()].some(r => r.sharing || r.musicSharing);
    const mapped = typeof entry.pc.getTransceivers === 'function' && /^a=mid:/m.test(desc.sdp);
    const sdp = enhanceOpusStereoSdp(desc.sdp, mapped ? stereoMids(entry) : shared ? null : new Set());
    if (bytes(sdp) > limits().maxSdpBytes) return;     // too big for the relay; drop silently
    signal({ type: desc.type === 'answer' ? 'rtc_answer' : 'rtc_offer', to: peerId, sdp });
    supervise(peerId, entry);
  }

  // A lost offer or answer (a relay limit, a socket that blinked) would leave a pair silent for good: nothing else
  // ever asks again. A few seconds after the last step, look whether it is finished, and repeat it if not.
  const SUPERVISE_MS = 4000, SUPERVISE_TRIES = 5;
  // The microphone was added, but no finished negotiation carries it (it lost a collision, say).
  function micUnsent(entry) {
    const { pc } = entry;
    if (!entry.audioSender || !entry.sent || pc.signalingState !== 'stable' || typeof pc.getTransceivers !== 'function') return false;
    const line = pc.getTransceivers().find(t => t.sender === entry.audioSender);
    return !!line && !line.stopped && (line.mid === null || line.currentDirection === 'recvonly' || line.currentDirection === 'inactive');
  }
  function supervise(peerId, entry) {
    if (typeof setTimeout !== 'function' || conns.get(peerId) !== entry) return;
    if (entry.watch) clearTimeout(entry.watch);
    entry.watch = setTimeout(async () => {
      entry.watch = 0;
      if (conns.get(peerId) !== entry) return;
      const waiting = entry.pc.signalingState === 'have-local-offer';
      if (!waiting && !micUnsent(entry)) { entry.watchTries = 0; return; }
      if (entry.watchTries >= SUPERVISE_TRIES) return;
      entry.watchTries++;
      try {
        if (waiting) await sendDescription(peerId, entry);
        else if (!entry.makingOffer) await entry.pc.onnegotiationneeded();
      } catch { /* the next look tries again */ }
      if (!entry.watch) supervise(peerId, entry);
    }, SUPERVISE_MS);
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
    if (conns.size >= maxPeers()) return null;
    let pc;
    try { pc = new root.RTCPeerConnection(rtcConfiguration()); } catch { return null; }
    const buffered = prePeerIce.get(peerId) || [];
    prePeerIce.delete(peerId);
    const entry = {
      pc, peerId, spatial: false, sent: null, makingOffer: false, ignoreOffer: false, isSettingRemoteAnswerPending: false,
      pendingIce: buffered.slice(0, 64), iceOut: [], iceTimer: 0,
      audioSender: null, screenSenders: [], audio: null, meter: null, screen: null, streams: new Map(),
      scaleDown: 1, statPrev: null, badTicks: 0, healthySince: 0, dc: null, dcRetries: 0, dcRetryTimer: 0,
      pose: null, poseRtt: null, watch: 0, watchTries: 0, remoteSession: '',
      musicSenders: [], musicSpare: null, music: null, musicKeys: new Set(), voiceKey: '',
      arrivals: new Map(), hurried: new Set(),   // stream key -> [{ track, receiver, transceiver }]; receivers set to low delay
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
    pc.ondatachannel = event => {
      const dc = event && event.channel;
      if (!dc) return;
      if (dc.label === POSE_LABEL) {
        const from = opts && peerId === opts.hostPeerId ? 'host' : peerId;
        if (!opts || conns.get(peerId) !== entry || !opensPose(from, opts.peerId)) { try { dc.close(); } catch {} return; }
        dropPose(entry);
        attachPose(peerId, entry, dc);
        return;
      }
      // Only the known host opens channels, and only the photo channel is accepted.
      if (!opts || opts.role === 'host' || (opts.hostPeerId && peerId !== opts.hostPeerId)
          || dc.label !== DATA_LABEL || conns.get(peerId) !== entry) {
        try { dc.close(); } catch {}
        return;
      }
      if (entry.dc) dropData(peerId, entry);
      attachData(peerId, entry, dc);
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' && pc.restartIce) {
        try { pc.restartIce(); } catch {}
      }
      changed();
    };

    if (micTrack) addMicTrack(entry);
    if (sharing && screenStream) addScreenTracks(entry);
    if (musicTrack) addMusicTracks(entry);
    if (opts.role === 'host' && dataWanted.has(peerId)) openData(peerId, entry);
    openPose(peerId, entry);
    changed();
    return entry;
  }

  function countMediaPeers(kind) {
    let n = 0;
    for (const e of conns.values()) {
      if (kind === 'mic' ? e.audioSender : e.screenSenders.length) n++;
    }
    return n;
  }

  // Who may receive this microphone. The voice goes peer to peer, so a private room can only be
  // kept private here, by not sending. The walkie-talkie is the player's own choice to be heard.
  function mayHear(peerId) {
    if (radio || !opts || typeof opts.mayHear !== 'function') return true;
    try { return opts.mayHear(peerId) === true; } catch { return false; }
  }

  function addMicTrack(entry) {
    const allowed = mayHear(entry.peerId);
    if (!entry.audioSender && (!allowed || countMediaPeers('mic') >= limits().maxVoicePeers)) return;
    const track = allowed ? micTrack : null;
    if (entry.audioSender && entry.sent === track) return;
    try {
      if (entry.audioSender) entry.audioSender.replaceTrack(track).catch(() => {});
      else {
        entry.audioSender = entry.pc.addTrack(track, micStream);
        tuneAudioSender(entry.audioSender, VOICE_BITRATE);
        supervise(entry.peerId, entry);
      }
      entry.sent = track;
    } catch {}
  }

  function refreshVoiceGate() {
    if (!micTrack) return;
    for (const entry of conns.values()) addMicTrack(entry);
  }

  // Motion first: under pressure the encoder lowers resolution, never the frame rate
  // (a 'maintain-resolution' film on a busy uplink turns into a 3-5 fps slideshow).
  // Serialized per sender so negotiation, user toggles and adaptive ticks never collide.
  const senderParamQueue = typeof WeakMap === 'function' ? new WeakMap() : null;
  function tuneScreenSender(sender, scaleDown) {
    if (!sender || !sender.track || sender.track.kind !== 'video') return Promise.resolve(false);
    if (typeof sender.getParameters !== 'function' || typeof sender.setParameters !== 'function') return Promise.resolve(false);
    const prev = (senderParamQueue ? senderParamQueue.get(sender) : sender._paramQ) || Promise.resolve();
    const task = prev.then(async () => {
      if (!sender.track || sender.track.kind !== 'video') return false;
      try {
        const params = sender.getParameters();
        // Never synthesize encodings=[{}]: browsers reject encoding-count changes with InvalidModificationError.
        if (!params || !Array.isArray(params.encodings) || !params.encodings.length) return false;
        const enc = params.encodings[0];
        enc.maxBitrate = VIDEO_BITRATE[videoQuality] || VIDEO_BITRATE.hd;
        enc.maxFramerate = 30;
        enc.scaleResolutionDownBy = scaleDown >= 1 ? scaleDown : 1;
        params.degradationPreference = 'maintain-framerate';
        await sender.setParameters(params);
        return true;
      } catch {
        return false;
      }
    });
    const settled = task.catch(() => false);
    if (senderParamQueue) senderParamQueue.set(sender, settled);
    else sender._paramQ = settled;
    return settled;
  }

  async function retuneEntry(entry, scaleOverride) {
    if (!entry) return false;
    const scale = scaleOverride >= 1 ? scaleOverride : (entry.scaleDown || 1);
    const jobs = [];
    for (const sender of entry.screenSenders) {
      if (sender && sender.track && sender.track.kind === 'video') jobs.push(tuneScreenSender(sender, scale));
    }
    if (!jobs.length) return false;
    const results = await Promise.all(jobs);
    return results.some(Boolean);
  }

  // Hardware H.264 first (Apple silicon / most GPUs encode it for free), then every other
  // codec in the browser's own order, so VP8 / VP9 stay a seamless fallback for any peer.
  function preferH264(pc, sender) {
    const Sender = root.RTCRtpSender, Receiver = root.RTCRtpReceiver;
    if (!Sender || typeof Sender.getCapabilities !== 'function' || typeof pc.getTransceivers !== 'function') return;
    try {
      const transceiver = pc.getTransceivers().find(t => t.sender === sender);
      if (!transceiver || typeof transceiver.setCodecPreferences !== 'function') return;
      // setCodecPreferences validates against the receive capabilities in most engines.
      const caps = (Receiver && typeof Receiver.getCapabilities === 'function' && Receiver.getCapabilities('video'))
        || Sender.getCapabilities('video');
      const codecs = caps && Array.isArray(caps.codecs) ? caps.codecs : [];
      const isH264 = c => /^video\/h264$/i.test(c.mimeType || '');
      const h264 = codecs.filter(isH264);
      if (!h264.length) return;
      // Within H.264, packetization-mode=1 first: the mode every hardware encoder speaks.
      h264.sort((a, b) => (/packetization-mode=1/.test(b.sdpFmtpLine || '') ? 1 : 0) - (/packetization-mode=1/.test(a.sdpFmtpLine || '') ? 1 : 0));
      transceiver.setCodecPreferences([...h264, ...codecs.filter(c => !isH264(c))]);
    } catch { /* keep the browser's default order */ }
  }

  function addScreenTracks(entry) {
    if (!screenStream || entry.screenSenders.length) return;
    if (countMediaPeers('screen') >= maxPeers()) return;
    entry.scaleDown = 1;
    entry.statPrev = entry.lastStats = null;
    entry.badTicks = 0;
    entry.healthySince = 0;
    entry.screenStartedAt = now();
    for (const track of screenStream.getTracks()) {
      try {
        const sender = entry.pc.addTrack(track, screenStream);
        entry.screenSenders.push(sender);
        if (track.kind === 'video') preferH264(entry.pc, sender);
        tuneScreenSender(sender, entry.scaleDown);
      } catch {}
    }
  }

  function removeScreenTracks(entry) {
    for (const sender of entry.screenSenders) {
      try { entry.pc.removeTrack(sender); } catch {}
    }
    entry.screenSenders = [];
    entry.scaleDown = 1;
    entry.statPrev = null;
    entry.badTicks = 0;
    entry.healthySince = 0;
  }

  // ------------------------------------------------------------ hall music broadcast (host only)

  // 256 kbps stereo Opus for music; a voice stays small even on a line the other way of which carries music.
  // Encodings may not exist before the first negotiation: called again after it.
  function tuneAudioSender(sender, bitrate) {
    if (!sender || typeof sender.getParameters !== 'function' || typeof sender.setParameters !== 'function') return;
    try {
      const params = sender.getParameters();
      if (!params || !Array.isArray(params.encodings) || !params.encodings.length) return;
      params.encodings[0].maxBitrate = bitrate;
      const p = sender.setParameters(params);
      if (p && p.catch) p.catch(() => {});
    } catch { /* the SDP line still asks for the right rate */ }
  }
  function retuneAudio(entry) {
    if (!entry) return;
    for (const sender of entry.musicSenders) tuneAudioSender(sender, MUSIC_BITRATE);
    tuneAudioSender(entry.audioSender, VOICE_BITRATE);
  }

  function addMusicTracks(entry) {
    if (!musicTrack || entry.musicSenders.length) return;
    try {
      // A retired music sender is taken up again, so stopping and starting never grows the SDP past the relay's limit.
      const spare = entry.musicSpare;
      const line = spare && typeof spare.replaceTrack === 'function' && typeof spare.setStreams === 'function'
        && typeof entry.pc.getTransceivers === 'function'
        ? entry.pc.getTransceivers().find(t => t.sender === spare && !t.stopped) : null;
      let sender = spare;
      if (line) {
        spare.replaceTrack(musicTrack).catch(() => {});
        spare.setStreams(musicStream);
        line.direction = 'sendrecv';
      } else sender = entry.pc.addTrack(musicTrack, musicStream);
      entry.musicSpare = null;
      entry.musicSenders.push(sender);
      tuneAudioSender(sender, MUSIC_BITRATE);
    } catch {}
  }

  function removeMusicTracks(entry) {
    for (const sender of entry.musicSenders) {
      try { entry.pc.removeTrack(sender); entry.musicSpare = sender; } catch {}
    }
    entry.musicSenders = [];
  }

  // A stream built by the caller (the Mac tap or the local player). Calling again while live swaps the sound in
  // place: same senders, same published stream id, no renegotiation.
  function startMusicStream(stream, { ownsTracks = false, onStop = null } = {}) {
    if (!opts || opts.role !== 'host' || !hasPc()) return false;
    const track = stream && typeof stream.getAudioTracks === 'function' ? stream.getAudioTracks()[0] : null;
    if (!track) return false;
    if ('contentHint' in track) { try { track.contentHint = 'music'; } catch {} }
    const oldTrack = musicTrack, oldOwns = musicOwnsTracks, oldStop = musicOnStop;
    if (!musicTrack) musicStream = stream;
    musicTrack = track;
    musicOwnsTracks = !!ownsTracks;
    musicOnStop = typeof onStop === 'function' ? onStop : null;
    track.addEventListener && track.addEventListener('ended', () => { if (musicTrack === track) stopMusicStream(); });
    if (oldTrack && oldTrack !== track) {
      for (const entry of conns.values()) {
        for (const sender of entry.musicSenders) {
          try { sender.replaceTrack(track).catch(() => {}); } catch {}
        }
      }
      if (oldOwns) { try { oldTrack.stop(); } catch {} }
      if (oldStop && oldStop !== musicOnStop) { try { oldStop(); } catch {} }
    }
    for (const id of remote.keys()) {
      const entry = ensureConn(id);
      if (entry) addMusicTracks(entry);
    }
    publishState();
    changed();
    return true;
  }

  function stopMusicStream() {
    if (!musicTrack) return false;
    const track = musicTrack, owns = musicOwnsTracks, onStop = musicOnStop;
    musicStream = musicTrack = musicOnStop = null;
    musicOwnsTracks = false;
    for (const entry of conns.values()) removeMusicTracks(entry);
    if (owns) { try { track.stop(); } catch {} }
    if (onStop) { try { onStop(); } catch {} }
    publishState();
    changed();
    return true;
  }

  // The host carries the music (手持低音炮) instead of leaving it to the hall's stage. Only ever a choice, never kept.
  function setBoombox(on) {
    if (!opts || opts.role !== 'host') return false;
    boombox = !!on;
    publishState();
    changed();
    return boombox;
  }

  // ------------------------------------------------------------ adaptive share quality

  // Never below 1.5x (720p -> 480p): a 2x step turned the TV into a 480x270 potato that never came back.
  // Extreme spikes are left to the encoder's own maintain-framerate scaling instead of double-fighting it.
  const SCALE_STEPS = [1, 1.5];
  const QUALITY_TICK_MS = 2000, WARMUP_MS = 8_000, BAD_TICKS_TO_STEP = 3, HEALTHY_RECOVER_MS = 6_000;
  const BAD_FPS = 12, GOOD_FPS = 15, STATS_TIMEOUT_MS = 1500;
  let qualityTimer = 0, qualityBusy = false, shareGen = 0;

  function timedStats(sender) {
    let timer = 0;
    const p = Promise.resolve().then(() => sender.getStats());
    if (typeof setTimeout !== 'function') return p;
    return Promise.race([
      p,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('stats-timeout')), STATS_TIMEOUT_MS); }),
    ]).finally(() => { if (timer) clearTimeout(timer); });
  }

  // One peer's outbound screen video, with fps / bitrate measured since the previous read.
  // When commit=false (debugStats), reads against the baseline without mutating controller state.
  async function readVideoStats(entry, commit = true, expectedGen = shareGen) {
    const sender = entry.screenSenders.find(s => s && s.track && s.track.kind === 'video');
    if (!sender || typeof sender.getStats !== 'function') return null;
    let report;
    try { report = await timedStats(sender); } catch { return null; }
    // Drop stale reads if a share restarted or this sender was removed while awaiting getStats().
    if (expectedGen !== shareGen || !entry.screenSenders.includes(sender)) return null;
    let out = null;
    if (report && typeof report.forEach === 'function') {
      report.forEach(r => {
        if (r && r.type === 'outbound-rtp' && (r.kind || r.mediaType) === 'video'
            && (!out || (Number(r.bytesSent) || 0) > (Number(out.bytesSent) || 0))) out = r;
      });
    }
    if (!out) return null;
    const t = typeof out.timestamp === 'number' && out.timestamp > 0 ? out.timestamp : now();
    const bytesSent = Number(out.bytesSent) || 0;
    const frames = Number(out.framesEncoded != null ? out.framesEncoded : out.framesSent) || 0;
    const prev = entry.statPrev;
    let fps = typeof out.framesPerSecond === 'number' ? out.framesPerSecond : null;
    let kbps = 0;
    if (prev && t > prev.t) {
      const dt = (t - prev.t) / 1000;
      if (fps === null) fps = Math.max(0, (frames - prev.frames) / dt);
      kbps = Math.max(0, ((bytesSent - prev.bytes) * 8) / 1000 / dt);
    }
    const read = {
      fps: fps === null ? 0 : Math.round(fps * 10) / 10,
      width: Number(out.frameWidth) || 0,
      height: Number(out.frameHeight) || 0,
      bitrateKbps: Math.round(kbps),
      limitReason: typeof out.qualityLimitationReason === 'string' ? out.qualityLimitationReason : 'none',
      measured: !!prev,
    };
    if (commit) { entry.statPrev = { t, bytes: bytesSent, frames }; entry.lastStats = read; }
    return read;
  }

  // What is going out right now, from the monitor's last read (every 2 s): the best picture any friend gets.
  // null while nothing is shared; height 0 before the first read.
  function shareStats() {
    if (!sharing) return null;
    let best = { height: 0, fps: 0, viewers: 0 };
    for (const entry of conns.values()) {
      if (!entry.screenSenders.length) continue;
      const s = entry.lastStats, viewers = best.viewers + 1;
      best = s && s.height > best.height ? { height: s.height, fps: s.fps, viewers } : { ...best, viewers };
    }
    return best;
  }

  let qualityGen = 0;

  async function applyScale(entry, scale, expectedGen, expectedQGen) {
    if (entry.scaleDown === scale) return false;
    const ok = await retuneEntry(entry, scale);
    if (ok && expectedGen === shareGen && expectedQGen === qualityGen && entry.screenSenders.length) {
      entry.scaleDown = scale;
      return true;
    }
    return false;
  }

  // A paused film, a still desktop or a Shared TV parked on a homepage legitimately sends few frames:
  // only judge fps on sources that are really moving.
  const sourceMoving = () => (film ? !film.video.paused : (external ? contentHint === 'motion' : false));

  // Pure decision step (no I/O), exposed as houseRtc.adaptPolicy for tests.
  // state: { scaleDown, badTicks, healthySince, screenStartedAt }
  // s:     { measured, fps, limitReason }
  // ctx:   { t, kind: 'film' | 'tv' | 'screen', moving }
  // Returns the next { scaleDown, badTicks, healthySince } (scaleDown may be unchanged).
  function adaptPolicy(state, s, ctx) {
    const scaleDown = SCALE_STEPS.includes(state && state.scaleDown) ? state.scaleDown : 1;
    const next = {
      scaleDown,
      badTicks: (state && state.badTicks) || 0,
      healthySince: (state && state.healthySince) || 0,
    };
    if (!s || !s.measured) return next;   // the first read only seeds the deltas
    const t = ctx && typeof ctx.t === 'number' ? ctx.t : now();
    const kind = (ctx && ctx.kind) || 'screen';
    const moving = !!(ctx && ctx.moving);
    const startedAt = state && typeof state.screenStartedAt === 'number' && Number.isFinite(state.screenStartedAt)
      ? state.screenStartedAt : null;
    // Warmup: the bandwidth estimator ramps up during the first seconds; never judge it.
    if (startedAt !== null && t - startedAt < WARMUP_MS) {
      next.badTicks = 0;
      next.healthySince = 0;
      return next;
    }
    const limited = s.limitReason === 'bandwidth' || s.limitReason === 'cpu';
    // Shared TV reacts ONLY to real encoder limits: a static homepage sends few frames on purpose.
    const slow = kind === 'film' && moving && s.fps < BAD_FPS;
    const step = SCALE_STEPS.indexOf(scaleDown);
    if (limited || slow) {
      next.healthySince = 0;
      next.badTicks += 1;
      if (next.badTicks >= BAD_TICKS_TO_STEP) {
        next.badTicks = 0;
        if (step < SCALE_STEPS.length - 1) next.scaleDown = SCALE_STEPS[step + 1];
      }
      return next;
    }
    next.badTicks = 0;
    const healthy = s.limitReason === 'none' && (s.fps >= GOOD_FPS || !moving);
    if (!healthy) { next.healthySince = 0; return next; }
    if (!next.healthySince) next.healthySince = t;
    if (step > 0 && t - next.healthySince >= HEALTHY_RECOVER_MS) {
      next.healthySince = t;
      next.scaleDown = SCALE_STEPS[step - 1];
    }
    return next;
  }

  async function adapt(entry, s, expectedGen, expectedQGen) {
    const kind = film ? 'film' : (external ? 'tv' : 'screen');
    const next = adaptPolicy(entry, s, { t: now(), kind, moving: sourceMoving() });
    entry.badTicks = next.badTicks;
    entry.healthySince = next.healthySince;
    if (next.scaleDown !== entry.scaleDown) await applyScale(entry, next.scaleDown, expectedGen, expectedQGen);
  }

  async function qualityTick() {
    if (!sharing) { stopQualityMonitor(); return; }
    if (qualityBusy) return;
    qualityBusy = true;
    const gen = sessionGen, sGen = shareGen, qGen = qualityGen;
    try {
      for (const [peerId, entry] of [...conns]) {
        if (!entry.screenSenders.length) continue;
        const s = await readVideoStats(entry, true, sGen);
        if (gen !== sessionGen || sGen !== shareGen || qGen !== qualityGen || !sharing) return;
        if (s && conns.get(peerId) === entry) await adapt(entry, s, sGen, qGen);
      }
    } finally {
      qualityBusy = false;
    }
  }

  function startQualityMonitor() {
    if (qualityTimer || typeof setInterval !== 'function') return;
    qualityTimer = setInterval(() => { qualityTick().catch(() => {}); }, QUALITY_TICK_MS);
  }

  function stopQualityMonitor() {
    if (qualityTimer) clearInterval(qualityTimer);
    qualityTimer = 0;
  }

  // Diagnostics: live per-peer outbound share video, e.g. `await houseRtc.debugStats()`.
  // Never mutates the adaptive controller's sampling baseline.
  async function debugStats() {
    const out = [], sGen = shareGen;
    for (const [peerId, entry] of [...conns]) {
      if (!entry.screenSenders.length) continue;
      const s = await readVideoStats(entry, false, sGen);
      if (!s) continue;
      out.push({ peerId, fps: s.fps, width: s.width, height: s.height, bitrateKbps: s.bitrateKbps,
        limitReason: s.limitReason, scaleDown: entry.scaleDown || 1 });
    }
    return out;
  }

  // Single authoritative quality setter: updates bitrate cap, active local film canvas,
  // and active Mac Shared TV capture together so direct API calls and UI toggles never drift.
  function setVideoQuality(mode) {
    const next = mode === 'hd' ? 'hd' : 'smooth';
    const switched = next !== videoQuality;
    videoQuality = next;
    if (switched) {
      try { if (root.localStorage) root.localStorage.setItem(QUALITY_KEY, next); } catch {}
    }
    if (film && film.canvas) sizeFilmCanvas(film);
    const b = root.houseTvBridge;
    if (b && typeof b.setQuality === 'function') { try { b.setQuality(next === 'hd'); } catch {} }
    // A fresh preset is a fresh start: invalidate any in-flight adaptive scale commit and reset warmup.
    qualityGen++;
    const t = now();
    for (const entry of conns.values()) {
      entry.scaleDown = 1;
      entry.statPrev = null;
      entry.badTicks = 0;
      entry.healthySince = 0;
      entry.screenStartedAt = t;
      retuneEntry(entry);
    }
    if (switched) changed();
    return videoQuality;
  }

  // 'detail' (static homepage / paused video) or 'motion' (a video is playing) for the active share.
  function setContentHint(hint) {
    const next = hint === 'detail' ? 'detail' : 'motion';
    if (next === contentHint) return contentHint;
    contentHint = next;
    const video = external && screenStream && typeof screenStream.getVideoTracks === 'function' ? screenStream.getVideoTracks()[0] : null;
    if (video && 'contentHint' in video) { try { video.contentHint = contentHint; } catch {} }
    return contentHint;
  }

  function onTrack(peerId, entry, event) {
    const stream = (event.streams && event.streams[0]) || null;
    const track = event.track;
    if (!track) return;
    const key = stream ? stream.id : `track:${track.id}`;
    const s = stream || (typeof MediaStream === 'function' ? new MediaStream([track]) : null);
    if (!s) return;
    entry.streams.set(key, s);
    entry.arrivals.set(key, (entry.arrivals.get(key) || []).filter(a => a.track !== track)
      .concat({ track, receiver: event.receiver || null, transceiver: event.transceiver || null }));
    // Classify once every track of this negotiation has arrived.
    setTimeout(() => classify(peerId, entry), 0);
    const onGone = () => setTimeout(() => classify(peerId, entry), 0);
    track.addEventListener && track.addEventListener('ended', onGone);
    if (s.addEventListener) s.addEventListener('removetrack', onGone);
  }

  // A voice is played as soon as it arrives; music and film sound keep the browser's own, smoother buffer.
  function hurry(entry, receiver, on) {
    if (!receiver || entry.hurried.has(receiver) === on) return;
    if (on) entry.hurried.add(receiver); else entry.hurried.delete(receiver);
    for (const [name, values] of [['playoutDelayHint', on ? [0, 0.02] : [null]], ['jitterBufferTarget', on ? [0] : [null]]]) {
      if (!(name in receiver)) continue;
      for (const value of values) { try { receiver[name] = value; break; } catch { /* the next best */ } }
    }
  }

  // What was playing as this friend's voice is not one: silence it here and in the 3D voice graph.
  function releaseVoice(peerId, entry) {
    entry.voiceKey = '';
    if (entry.audio) { try { entry.audio.pause(); entry.audio.srcObject = null; } catch {} }
    if (entry.meter) entry.meter.stop();
    entry.meter = null;
    if (entry.spatial) spatialCall('detach', peerId);
    entry.spatial = false;
  }

  function classify(peerId, entry) {
    if (conns.get(peerId) !== entry) return;
    let voice = null, screen = null, music = null;
    const audio = [];
    for (const [key, s] of entry.streams) {
      const tracks = s.getTracks().filter(t => t.readyState !== 'ended');
      if (!tracks.length) { entry.streams.delete(key); entry.arrivals.delete(key); continue; }
      if (tracks.some(t => t.kind === 'video')) screen = s;
      else audio.push([key, s]);
    }
    // The hall broadcast comes from the host only: by its published stream or track id, on the stream itself or in the
    // a=msid of the line it came in on (the id may be rewritten on the way), whatever it was taken for before.
    const state = remoteOf(peerId);
    if (opts && peerId === opts.hostPeerId && state.musicSharing) {
      const sections = remoteSections(entry);
      const lines = key => (entry.arrivals.get(key) || []).map(a => sections.find(s => (a.transceiver && a.transceiver.mid != null
        ? s.mid === String(a.transceiver.mid) : !!s.trackId && s.trackId === a.track.id))).filter(Boolean);
      const isMusic = ([key]) => key === state.musicStreamId || lines(key).some(s => isMusicSection(s, state))
        || (!!state.musicTrackId && (entry.arrivals.get(key) || []).some(a => a.track.id === state.musicTrackId));
      // The host named its music, and this line names something else — or is explicitly mono speech (stereo=0).
      const isOther = ([key]) => lines(key).some(s => s.speech && !s.stereo)
        || (!!(state.musicStreamId || state.musicTrackId) && lines(key).some(s => (s.streamId || s.trackId) && !isMusicSection(s, state)));
      const named = audio.find(isMusic), maybe = audio.filter(a => !isOther(a));
      const stereo = maybe.filter(([key]) => lines(key).some(s => s.stereo));
      const hit = named
        || (!state.mic && maybe.filter(([key]) => key !== entry.voiceKey).pop())
        || maybe.find(([, s]) => s === entry.music)
        || (stereo.length === 1 && stereo[0])
        || audio.find(([key]) => entry.musicKeys.has(key));
      if (hit) {
        music = hit[1];
        // Only what the host named is remembered: a guess may turn out to be the muted mic, arriving first.
        if (named) entry.musicKeys.add(hit[0]);
      }
    }
    // Music taken for a voice before the host said what it was: let go of it before anything else plays.
    if (entry.voiceKey && (entry.musicKeys.has(entry.voiceKey) || (music && entry.streams.get(entry.voiceKey) === music))) releaseVoice(peerId, entry);
    // A stream that once carried music is never a voice, even in the moment after the broadcast ends.
    const ended = music || state.mic ? null : entry.music;
    const spoken = audio.find(([key, s]) => s !== music && s !== ended && !entry.musicKeys.has(key));
    if (spoken) { voice = spoken[1]; entry.voiceKey = spoken[0]; }
    for (const [key, list] of entry.arrivals) {
      for (const a of list) if (a.track.kind !== 'video') hurry(entry, a.receiver, !!voice && entry.streams.get(key) === voice);
    }
    if (music && entry.music !== music) {
      entry.music = music;
      if (opts && typeof opts.onRemoteMusic === 'function') {
        try { opts.onRemoteMusic(peerId, music); } catch {}
      }
    } else if (!music && entry.music) {
      endRemoteMusic(peerId, entry);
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
        entry.spatial = spatialCall('attach', peerId, voice, voiceState(r)) === true;
        applyAudio(peerId, entry);
        const p = entry.audio.play && entry.audio.play();
        if (p && p.catch) p.catch(() => {
          if (typeof document === 'undefined' || !document.addEventListener) return;
          const unlock = () => {
            for (const ev of ['pointerdown', 'keydown', 'touchend']) document.removeEventListener(ev, unlock, true);
            if (conns.get(peerId) !== entry || !entry.audio) return;
            const r2 = entry.audio.play && entry.audio.play();
            if (r2 && r2.catch) r2.catch(() => {});
          };
          for (const ev of ['pointerdown', 'keydown', 'touchend']) document.addEventListener(ev, unlock, true);
        });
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

  // The o= line names the other end's connection and stays the same for as long as that lives. A new name means they
  // started over (a rejoin, a changed relay setting): our half of the old connection can never carry sound again.
  const sessionOf = sdp => (/^o=\S+ (\S+)/m.exec(sdp) || [])[1] || '';
  const startedOver = (entry, sdp) => {
    const session = sessionOf(sdp);
    return !!(entry && entry.remoteSession && session && session !== entry.remoteSession);
  };

  async function onOffer(from, sdp) {
    if (!opts || typeof sdp !== 'string' || !sdp || bytes(sdp) > limits().maxSdpBytes) return;
    if (startedOver(conns.get(from), sdp)) closeEntry(from);
    const entry = ensureConn(from);
    if (!entry) return;
    const pc = entry.pc;
    const readyForOffer = !entry.makingOffer && (pc.signalingState === 'stable' || entry.isSettingRemoteAnswerPending);
    entry.ignoreOffer = !polite(from) && !readyForOffer;
    if (entry.ignoreOffer) return;
    try {
      await pc.setRemoteDescription({ type: 'offer', sdp });
      entry.remoteSession = sessionOf(sdp);
      await drainIce(entry);
      await setLocal(pc, 'answer');
      if (conns.get(from) === entry) {
        await sendDescription(from, entry);
        retuneEntry(entry);
        retuneAudio(entry);
      }
    } catch { /* a broken offer just leaves this pair silent */ }
  }

  async function onAnswer(from, sdp) {
    const entry = conns.get(from);
    if (!entry || typeof sdp !== 'string' || !sdp || bytes(sdp) > limits().maxSdpBytes) return;
    if (entry.pc.signalingState !== 'have-local-offer') return;
    if (startedOver(entry, sdp)) {               // their new connection answered our old one: start over too
      closeEntry(from);
      ensureConn(from);
      return;
    }
    try {
      entry.isSettingRemoteAnswerPending = true;
      entry.ignoreOffer = false;
      await entry.pc.setRemoteDescription({ type: 'answer', sdp });
      entry.remoteSession = sessionOf(sdp);
      await drainIce(entry);
      retuneEntry(entry);
      retuneAudio(entry);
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
    // Taken even while an offer of theirs is being ignored: candidates for their answer can come in while that answer
    // is still being applied, and through TURN there may be no others. Strays from the ignored offer just fail below.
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
    const r = remoteOf(peerId), wasMic = r.mic;
    r.mic = !!state.mic;
    r.speaking = !!state.speaking && r.mic;
    r.radio = !!state.radio;
    const wasSharing = r.sharing;
    r.sharing = !!state.sharing;
    if (wasSharing && !r.sharing) endRemoteScreen(peerId, conns.get(peerId));
    const wasMusic = r.musicSharing, wasId = r.musicStreamId, wasTrack = r.musicTrackId;
    r.musicSharing = !!state.musicSharing;
    r.musicStreamId = r.musicSharing && STREAM_ID.test(state.musicStreamId || '') ? state.musicStreamId : '';
    r.musicTrackId = r.musicSharing && STREAM_ID.test(state.musicTrackId || '') ? state.musicTrackId : '';
    r.boombox = r.musicSharing && state.boombox === true;
    if (wasMusic !== r.musicSharing || wasId !== r.musicStreamId || wasTrack !== r.musicTrackId || (r.mic && !wasMic)) {
      const entry = conns.get(peerId);
      if (entry) classify(peerId, entry);       // the tracks may have arrived before this word did
    }
    voiceSync(peerId);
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
      if (micTrack || sharing || musicTrack) ensureConn(id);
    }
    changed();
  }

  function onPeerJoined(peerId) {
    if (!opts || typeof peerId !== 'string' || peerId === opts.peerId) return;
    remoteOf(peerId);
    if (micTrack || sharing || musicTrack) ensureConn(peerId);
    changed();
  }

  function onPeerLeft(peerId) {
    dataWanted.delete(peerId);
    closeEntry(peerId);
    prePeerIce.delete(peerId);
    remote.delete(peerId);
    // Reclaim freed voice/share slot for any previously skipped peer.
    if (micTrack || sharing || musicTrack) {
      for (const id of remote.keys()) {
        if (conns.size >= maxPeers()) break;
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

  // One channel in short blocks. A browser that refuses those two wishes is asked again without them; a player who
  // refuses the microphone is not asked twice.
  const MIC_AUDIO = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
  const MIC_RETRY = ['OverconstrainedError', 'ConstraintNotSatisfiedError', 'NotSupportedError', 'NotReadableError', 'TypeError'];
  async function openMic(md) {
    try {
      return await md.getUserMedia({ audio: { ...MIC_AUDIO, channelCount: 1, latency: 0.01 }, video: false });
    } catch (error) {
      if (!MIC_RETRY.includes(error && error.name)) throw error;
      return md.getUserMedia({ audio: { ...MIC_AUDIO }, video: false });
    }
  }

  async function acquireMic() {
    if (micTrack) return true;
    if (micPending) return micPending;
    const md = media();
    if (!md || typeof md.getUserMedia !== 'function') return false;
    micPending = (async () => {
      try {
        const stream = await openMic(md);
        const track = stream.getAudioTracks()[0];
        if (!track || !opts) { stream.getTracks().forEach(t => t.stop()); return false; }
        if ('contentHint' in track) { try { track.contentHint = 'speech'; } catch {} }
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
        entry.sent = null;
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
    voiceSync(peerId);
    updateDuck();
    changed();
  }

  function setPeerVolume(peerId, vol) {
    if (!remote.has(peerId)) return;
    const r = remoteOf(peerId);
    r.volume = Math.max(0, Math.min(1, Number.isFinite(Number(vol)) ? Number(vol) : 1));
    voiceSync(peerId);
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

  // ------------------------------------------------------------ screen share (host, or a guest with the remote)

  // net.js says when a guest may: the cinema's remote is shared and they stand in the cinema.
  function mayShare() {
    if (!opts) return false;
    if (opts.role === 'host') return true;
    try { return typeof opts.canShare === 'function' && opts.canShare() === true; } catch { return false; }
  }

  function activateHostStream(stream, ownsTracks) {
    const video = stream.getVideoTracks()[0];
    if (!video) {
      if (ownsTracks) stream.getTracks().forEach(t => { try { t.stop(); } catch {} });
      return false;
    }
    // Films / desktop shares are always 'motion'; the Shared TV follows setContentHint().
    if ('contentHint' in video) video.contentHint = external ? contentHint : 'motion';
    video.addEventListener && video.addEventListener('ended', () => { if (screenStream === stream) stopScreenShare(); });
    shareGen++;
    screenStream = stream;
    screenOwnsTracks = ownsTracks;
    sharing = true;
    for (const id of remote.keys()) {
      const entry = ensureConn(id);
      if (entry) addScreenTracks(entry);
    }
    startQualityMonitor();
    publishState();
    changed();
    return true;
  }

  let screenOwnsTracks = true;

  // ------------------------------------------------------------ local film share (host only)
  // Only the <video> itself is captured, never the desktop or the game window (no hall of mirrors).
  // WKWebView has no HTMLMediaElement.captureStream, and 4K films must be downscaled, so the
  // universal path draws decoded frames onto ONE reusable canvas capped at 1280x720 / 24 fps:
  // smooth motion on a home uplink beats a sharper 1080p slideshow.

  const FILM_BOX = { smooth: { w: 960, h: 540 }, hd: { w: 1280, h: 720 } };
  const filmBox = () => FILM_BOX[videoQuality] || FILM_BOX.hd;
  const FILM_FPS = 24, FILM_BACKUP_MS = 42, FILM_RVFC_WATCHDOG_MS = 85;
  // Detached canvases may be throttled by WebKit: keep the capture canvas in the DOM, invisible.
  const OFFSCREEN_CSS = 'position:fixed;left:-9999px;top:-9999px;width:2px;height:2px;opacity:0.01;pointer-events:none;';
  // videoEl -> { ctx, source }. Its own AudioContext: reset() closes the voice-chat context, never this.
  // A media element can only ever get ONE MediaElementSource, so this cache makes start/stop repeatable.
  const filmAudio = typeof WeakMap === 'function' ? new WeakMap() : null;
  const filmContexts = [];
  let filmCanvas = null, filmGesture = false;
  let film = null;   // the active film share: { video, canvas, g, audio, dest, owned, rvfc, timer, drawnAt, listeners }

  const stopTracks = stream => {
    if (stream && typeof stream.getTracks === 'function') stream.getTracks().forEach(t => { try { t.stop(); } catch {} });
  };

  // Fit inside the active preset box (960x540 smooth / 1280x720 HD) keeping aspect ratio; even sizes >= 2.
  function fitFilm(width, height) {
    const box = filmBox();
    let w = Number(width) || 0, h = Number(height) || 0;
    if (!(w > 0 && h > 0)) { w = box.w; h = box.h; }
    const scale = Math.min(1, box.w / w, box.h / h);
    const even = n => Math.max(2, Math.floor((n * scale) / 2) * 2);
    return { w: even(w), h: even(h) };
  }

  function wakeFilmAudio() {
    for (const ac of filmContexts) {
      if (ac.state !== 'running' && ac.resume) ac.resume().catch(() => {});
    }
  }

  // The film audio now flows through Web Audio; if a context ever starts suspended (no user
  // gesture yet), the next click or key press wakes it so the host never loses the sound.
  function armFilmGesture() {
    if (filmGesture || typeof document === 'undefined' || !document.addEventListener) return;
    filmGesture = true;
    for (const type of ['pointerdown', 'keydown', 'touchend']) document.addEventListener(type, wakeFilmAudio, true);
  }

  async function filmAudioFor(video) {
    if (!filmAudio) return null;
    const cached = filmAudio.get(video);
    if (cached) {
      if (cached.ctx.state && cached.ctx.state !== 'running' && cached.ctx.resume) {
        try { await cached.ctx.resume(); } catch {}
      }
      return !cached.ctx.state || cached.ctx.state === 'running' ? cached : null;
    }
    // audio-stage.js may hold this element's one and only source already: branch off that.
    const staged = root.houseAudioStage?.tap?.(video);
    if (staged) return staged.ctx.state === 'running' ? staged : null;
    const AC = root.AudioContext || root.webkitAudioContext;
    if (typeof AC !== 'function') return null;
    let ac = null;
    try {
      ac = new AC();
      if (ac.state && ac.state !== 'running' && ac.resume) {
        try { await ac.resume(); } catch {}
      }
      // Never bind createMediaElementSource to a suspended AudioContext: doing so would
      // permanently hijack the <video> speakers and silence the host's own movie!
      if (ac.state && ac.state !== 'running') {
        if (ac.close) ac.close().catch(() => {});
        return null;
      }
      const source = ac.createMediaElementSource(video);
      source.connect(ac.destination);   // permanent: the host always hears their movie
      const entry = { ctx: ac, source };
      filmAudio.set(video, entry);
      filmContexts.push(ac);
      armFilmGesture();
      return entry;
    } catch {
      if (ac && ac.close) ac.close().catch(() => {});
      return null;
    }
  }

  // Branch the film audio into a fresh MediaStream destination for this share only.
  async function attachFilmAudio(f) {
    const audio = await filmAudioFor(f.video);
    if (!audio) return [];
    try {
      const dest = audio.ctx.createMediaStreamDestination();
      audio.source.connect(dest);
      f.audio = audio;
      f.dest = dest;
      const tracks = dest.stream.getAudioTracks();
      f.owned.push(...tracks);
      return tracks;
    } catch {
      return [];
    }
  }

  function sizeFilmCanvas(f) {
    if (!f.canvas) return;
    const size = fitFilm(f.video.videoWidth, f.video.videoHeight);
    if (f.canvas.width !== size.w) f.canvas.width = size.w;
    if (f.canvas.height !== size.h) f.canvas.height = size.h;
  }

  function drawFilm(f) {
    const v = f.video;
    if (!(v.readyState >= 2) || !(v.videoWidth > 0)) return true;
    sizeFilmCanvas(f);
    try {
      f.g.drawImage(v, 0, 0, f.canvas.width, f.canvas.height);
      // Push this exact frame into WebRTC now; WebKit otherwise may hold canvas captures back.
      if (f.videoTrack && typeof f.videoTrack.requestFrame === 'function') {
        try { f.videoTrack.requestFrame(); } catch {}
      }
      return true;
    } catch (error) {
      return !(error && error.name === 'SecurityError');
    }
  }

  // One loop only: when requestVideoFrameCallback exists, arm an 85ms watchdog (> 2x a 24fps
  // interval) so healthy playback never races the timer, while a WebKit that skips rVFC still
  // streams smoothly. While paused and already drawn, suspend the watchdog completely until play/seek.
  function scheduleFilm(f) {
    if (film !== f || !f.canvas) return;
    const v = f.video;
    if (f.timer) { clearTimeout(f.timer); f.timer = 0; }
    if (v.paused && f.drawnPaused) return;
    const hasRvfc = typeof v.requestVideoFrameCallback === 'function';
    if (f.rvfc === null && hasRvfc) {
      try {
        f.rvfc = v.requestVideoFrameCallback((_now, meta) => {
          f.rvfc = null;
          if (film !== f) return;
          const presented = meta && typeof meta.presentedFrames === 'number' ? meta.presentedFrames : null;
          if (presented !== null && presented === f.lastPresented && v.paused && f.drawnPaused) return;
          if (presented !== null) f.lastPresented = presented;
          f.drawnAt = now();
          if (!drawFilm(f)) { stopScreenShare(); return; }
          f.drawnPaused = !!v.paused;
          scheduleFilm(f);
        });
      } catch { f.rvfc = null; }
    }
    if (typeof setTimeout === 'function') {
      f.timer = setTimeout(() => { f.timer = 0; filmTick(f); }, hasRvfc ? FILM_RVFC_WATCHDOG_MS : FILM_BACKUP_MS);
    }
  }

  function filmTick(f) {
    if (film !== f) return;
    const v = f.video;
    if (v.paused && f.drawnPaused) return;
    const t = now();
    if (t - f.drawnAt >= 12) {          // fallback tick when rVFC is absent or stalled
      f.drawnAt = t;
      if (!drawFilm(f)) { stopScreenShare(); return; }
      f.drawnPaused = !!v.paused;
    }
    scheduleFilm(f);
  }

  function teardownFilmObj(f) {
    if (!f) return;
    if (film === f) film = null;
    if (f.rvfc !== null && typeof f.video.cancelVideoFrameCallback === 'function') {
      try { f.video.cancelVideoFrameCallback(f.rvfc); } catch {}
    }
    f.rvfc = null;
    if (f.timer) clearTimeout(f.timer);
    f.timer = 0;
    for (const [type, fn] of f.listeners) {
      try { f.video.removeEventListener(type, fn); } catch {}
    }
    f.listeners = [];
    // Only this share's branch. source -> ctx.destination stays, so the host keeps hearing the film.
    if (f.audio && f.dest) {
      try { f.audio.source.disconnect(f.dest); } catch {}
    }
    f.owned.forEach(t => { try { t.stop(); } catch {} });
    f.owned = [];
    if (f.canvas) {
      f.canvas.width = 2; f.canvas.height = 2;   // release the frame buffer, keep the element
      detachOffscreen(f.canvas);
    }
    f.canvas = f.g = f.dest = f.audio = f.videoTrack = null;
  }

  function teardownFilm() {
    teardownFilmObj(film);
  }

  function attachOffscreen(canvas) {
    if (typeof document === 'undefined' || !document.body || !canvas || canvas.parentNode) return;
    try {
      canvas.style.cssText = OFFSCREEN_CSS;
      canvas.setAttribute('aria-hidden', 'true');
      document.body.appendChild(canvas);
    } catch { /* still works detached, just maybe throttled */ }
  }

  function detachOffscreen(canvas) {
    try { if (canvas && canvas.parentNode) canvas.parentNode.removeChild(canvas); } catch {}
  }

  function newFilm(videoEl) {
    return { video: videoEl, canvas: null, g: null, videoTrack: null, audio: null, dest: null, owned: [], rvfc: null, timer: 0, drawnAt: 0, drawnPaused: false, lastPresented: -1, listeners: [] };
  }

  function activateFilm(f, stream) {
    film = f;
    try {
      if (activateHostStream(stream, true)) return true;
    } catch {}
    teardownFilmObj(f);
    return false;
  }

  // Fast path (Chrome / Firefox, up to 1080p): the element's own capture, no re-encoding canvas.
  async function startNativeFilm(videoEl) {
    const capture = videoEl.captureStream || videoEl.mozCaptureStream;
    let stream = null;
    try { stream = capture.call(videoEl, FILM_FPS); } catch { return false; }
    const videoTracks = stream && typeof stream.getVideoTracks === 'function' ? stream.getVideoTracks() : [];
    if (!videoTracks.length) { stopTracks(stream); return false; }
    const f = newFilm(videoEl);
    f.owned.push(...stream.getTracks());
    // Once the film is routed through Web Audio (an earlier canvas share), take the sound from there.
    if (filmAudio && (filmAudio.get(videoEl) || root.houseAudioStage?.tap?.(videoEl)) && typeof MediaStream === 'function') {
      const audioTracks = await attachFilmAudio(f);
      if (audioTracks.length) {
        stream.getAudioTracks().forEach(t => { try { t.stop(); } catch {} });
        stream = new MediaStream([...videoTracks, ...audioTracks]);
      }
    }
    if (!mayShare() || sharing) { stopTracks(stream); return false; }
    return activateFilm(f, stream);
  }

  // Universal path (macOS WKWebView, Safari, 4K films): canvas frames + Web Audio branch.
  async function startCanvasFilm(videoEl, shareOpts) {
    if (typeof document === 'undefined' || !document.createElement) return false;
    const gen = sessionGen;
    const f = newFilm(videoEl);
    try {
      if (!filmCanvas) filmCanvas = document.createElement('canvas');
      f.canvas = filmCanvas;
      f.g = f.canvas.getContext('2d', { alpha: false }) || f.canvas.getContext('2d');
    } catch { return false; }
    if (!f.g || typeof f.canvas.captureStream !== 'function') return false;
    sizeFilmCanvas(f);
    let canvasStream = null;
    try {
      f.g.drawImage(videoEl, 0, 0, f.canvas.width, f.canvas.height);
      canvasStream = f.canvas.captureStream(FILM_FPS);
    } catch {
      // SecurityError (tainted media) or a broken canvas: abort cleanly, and never reuse a tainted canvas.
      filmCanvas = null;
      return false;
    }
    const videoTracks = canvasStream && typeof canvasStream.getVideoTracks === 'function' ? canvasStream.getVideoTracks() : [];
    if (!videoTracks.length) { stopTracks(canvasStream); return false; }
    f.videoTrack = videoTracks[0];
    f.owned.push(...canvasStream.getTracks());
    const hasAudioApi = typeof (root.AudioContext || root.webkitAudioContext) === 'function';
    const audioTracks = await attachFilmAudio(f);
    if (gen !== sessionGen || !mayShare() || sharing) {
      f.owned.forEach(t => { try { t.stop(); } catch {} });
      if (f.audio && f.dest) { try { f.audio.source.disconnect(f.dest); } catch {} }
      return false;
    }
    // Auto-stream without a user gesture cannot unlock a suspended AudioContext: abort cleanly
    // so the host keeps full speakers and gets a one-click button that unlocks audio immediately.
    if (shareOpts && shareOpts.auto && hasAudioApi && !audioTracks.length) {
      f.owned.forEach(t => { try { t.stop(); } catch {} });
      return false;
    }
    let stream;
    try {
      stream = typeof MediaStream === 'function' ? new MediaStream([...videoTracks, ...audioTracks]) : canvasStream;
    } catch {
      teardownFilmObj(f);
      return false;
    }
    // The host switched films, resized, seeked while paused, or resumed playback.
    const redraw = () => {
      if (film !== f) return;
      f.drawnPaused = false;
      f.drawnAt = now();
      sizeFilmCanvas(f);
      if (!drawFilm(f)) { stopScreenShare(); return; }
      f.drawnPaused = !!videoEl.paused;
      scheduleFilm(f);
    };
    const wake = () => { if (film === f) { f.drawnPaused = false; scheduleFilm(f); } };
    for (const [type, fn] of [['loadedmetadata', redraw], ['resize', redraw], ['seeked', redraw], ['play', wake]]) {
      if (videoEl.addEventListener) {
        videoEl.addEventListener(type, fn);
        f.listeners.push([type, fn]);
      }
    }
    f.drawnAt = now();
    f.drawnPaused = !!videoEl.paused;
    attachOffscreen(f.canvas);            // teardownFilmObj() removes it again on every exit path
    if (!activateFilm(f, stream)) return false;
    scheduleFilm(f);
    return true;
  }

  async function startVideoElementShare(videoEl, shareOpts) {
    if (!mayShare() || !hasPc() || sharing || sharePending || !videoEl) return false;
    const box = filmBox();
    const nativeCapture = typeof videoEl.captureStream === 'function' || typeof videoEl.mozCaptureStream === 'function';
    if (nativeCapture && videoEl.videoWidth <= box.w && videoEl.videoHeight <= box.h) {
      if (await startNativeFilm(videoEl)) return true;
    }
    return startCanvasFilm(videoEl, shareOpts);
  }

  async function startScreenShare() {
    if (!mayShare() || !hasPc() || sharing) return sharing;
    if (sharePending) return sharePending;
    // The Mac app's WKWebView has no tab picker: getDisplayMedia would capture the game window itself.
    if (root.houseDesktop && root.houseDesktop.native) return false;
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
        if (gen !== sessionGen || !mayShare()) {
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

  // A stream someone else built (the desktop app's Shared TV). The stream's tracks become ours to stop,
  // and onStop runs exactly once when the share ends for any reason.
  function startExternalStream(stream, kind = 'tv', onStop) {
    if (!mayShare() || !hasPc() || sharing || sharePending || film) return false;
    if (!stream || typeof stream.getVideoTracks !== 'function') return false;
    const label = typeof kind === 'string' && /^[a-z]{1,16}$/.test(kind) ? kind : 'tv';
    external = { kind: label, onStop: typeof onStop === 'function' ? onStop : null };
    if (activateHostStream(stream, true)) return true;
    external = null;
    changed();
    return false;
  }

  function stopScreenShare() {
    shareGen++;
    stopQualityMonitor();
    if (!screenStream && !sharing) return false;
    for (const entry of conns.values()) removeScreenTracks(entry);
    if (screenStream && screenOwnsTracks) screenStream.getTracks().forEach(t => { try { t.stop(); } catch {} });
    teardownFilm();
    const ext = external;
    external = null;
    contentHint = 'motion';
    screenStream = null;
    screenOwnsTracks = true;
    sharing = false;
    if (ext && ext.onStop) { try { ext.onStop(); } catch {} }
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
      hostPeerId: typeof o.hostPeerId === 'string' ? o.hostPeerId : '',
      role: o.role === 'host' ? 'host' : 'guest',
      send: o.send, onStateChange: o.onStateChange, mayHear: o.mayHear, canShare: o.canShare,
      onRemoteStream: o.onRemoteStream, onRemoteStreamEnd: o.onRemoteStreamEnd,
      onRemoteMusic: o.onRemoteMusic, onRemoteMusicEnd: o.onRemoteMusicEnd,
      onDataOpen: o.onDataOpen, onDataMessage: o.onDataMessage, onDataClose: o.onDataClose,
    };
    changed();
    return hasPc();
  }

  function reset() {
    sessionGen++;
    shareGen++;
    const hadOpts = !!opts;
    boombox = false;
    stopScreenShare();
    stopMusicStream();
    stopQualityMonitor();
    qualityBusy = false;
    if (micStream || micTrack) releaseMic();
    micOpen = ptt = false;
    dataWanted.clear();
    for (const id of [...conns.keys()]) closeEntry(id);
    if (poseTimer) clearInterval(poseTimer);
    poseTimer = 0;
    prePeerIce.clear();
    remote.clear();
    if (meterTimer) clearInterval(meterTimer);
    meterTimer = 0;
    restoreVolume();
    spatialCall('reset');
    radio = false;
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
    setRelayOnly, startScreenShare, startVideoElementShare, startExternalStream, stopScreenShare,
    setVideoQuality, setContentHint, adaptPolicy, debugStats, shareStats,
    startMusicStream, stopMusicStream, setBoombox,
    setDataPeer, sendData, dataChannel, dataMaxMessageSize, sendPose, onPose, p2pRtt,
    setRadio, toggleRadio, refreshVoiceGate, getAudioContext: ctx,
    state: snapshot, reset,
  });
})();
