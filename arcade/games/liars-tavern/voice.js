/* Open-mic voice between the friends at the table: a full WebRTC mesh, signalled through the
   table's private messages. Nothing is touched until somebody turns a microphone on, and without
   the browser APIs (offline, file://, Node) every method is a quiet no-op. */
(() => {
  'use strict';
  const PART = 900, MAX_PARTS = 16, STALE = 30000, RETRY = 4000, GIVE_UP = 10000, MAX_TRIES = 5;
  const ICE = Object.freeze(['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302']);
  const LOUD = 0.035, HANG = 350;
  const MIC = Object.freeze({ echoCancellation: true, noiseSuppression: true, autoGainControl: true });

  // Split a signal into messages whose data is at most PART bytes.
  function chunk(kind, id, text) {
    const parts = [];
    let part = '', bytes = 0;
    for (const char of text) {
      const code = char.codePointAt(0), size = code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
      if (bytes + size > PART) { parts.push(part); part = ''; bytes = 0; }
      part += char;
      bytes += size;
    }
    parts.push(part);
    return parts.map((data, idx) => ({ k: 'rtc', kind, id, idx, total: parts.length, data }));
  }
  // Puts chunks back together, per sender. Oversized, malformed and abandoned signals are dropped.
  function assembler(now = () => Date.now()) {
    const pending = new Map();
    return {
      add(from, m) {
        if (!m || typeof m.id !== 'string' || m.id.length > 40 || typeof m.data !== 'string' || m.data.length > PART
          || !Number.isInteger(m.total) || m.total < 1 || m.total > MAX_PARTS
          || !Number.isInteger(m.idx) || m.idx < 0 || m.idx >= m.total) return null;
        const t = now();
        for (const [key, entry] of pending) if (t - entry.at > STALE) pending.delete(key);
        const key = from + '|' + m.id;
        let entry = pending.get(key);
        if (!entry) {
          if (pending.size >= 24) return null;
          pending.set(key, entry = { at: t, parts: new Array(m.total), left: m.total });
        }
        if (entry.parts.length !== m.total || entry.parts[m.idx] !== undefined) return null;
        entry.parts[m.idx] = m.data;
        if (--entry.left) return null;
        pending.delete(key);
        return entry.parts.join('');
      },
      clear: () => pending.clear(),
    };
  }

  function create({ send, onSpeaking = () => {}, onStatus = () => {}, onChange = () => {}, env = globalThis } = {}) {
    const media = env.navigator?.mediaDevices;
    const Peer = env.RTCPeerConnection;
    const supported = () => !!(Peer && media?.getUserMedia);
    const now = () => (env.Date || Date).now();
    const sid = Math.floor(Math.random() * 1e9).toString(36);
    const peers = new Map(), inbox = assembler(now), tries = new Map();
    let wanted = [], selfId = null, stream = null, on = false, muted = false, deafened = false, asking = false;
    let generation = 0, serial = 0, ticker = null, meter = null, context = null, mine = null;

    const state = () => ({ supported: supported(), on, muted, asking, connected: [...peers.values()].filter(p => p.pc.connectionState === 'connected').length });
    const changed = () => onChange(state());
    const offers = id => selfId < id;                       // one side offers, so the two never collide
    const track = () => stream?.getAudioTracks?.()[0] || null;
    const post = (id, payload) => send(id, payload);
    const signal = (id, kind, body) => {
      for (const part of chunk(kind, sid + '-' + (++serial), JSON.stringify({ sid, ...body }))) post(id, part);
    };

    // ---- speaking detection
    function listen(source) {
      const Ctor = env.AudioContext || env.webkitAudioContext;
      if (!Ctor) return null;
      try {
        context ||= new Ctor();
        context.resume?.()?.catch?.(() => {});
        const node = context.createMediaStreamSource(source), analyser = context.createAnalyser();
        analyser.fftSize = 512;
        node.connect(analyser);
        if (meter === null) meter = env.setInterval(measure, 100);
        return { node, analyser, data: new Uint8Array(analyser.fftSize), until: 0, speaking: false };
      } catch { return null; }
    }
    function judge(id, ear, quiet) {
      if (!ear) return;
      let level = 0;
      if (!quiet) {
        ear.analyser.getByteTimeDomainData(ear.data);
        for (let i = 0; i < ear.data.length; i++) { const v = (ear.data[i] - 128) / 128; level += v * v; }
        level = Math.sqrt(level / ear.data.length);
      }
      const t = now();
      if (level > LOUD) ear.until = t + HANG;
      const speaking = !quiet && t < ear.until;
      if (speaking || speaking !== ear.speaking) onSpeaking(id, speaking);
      ear.speaking = speaking;
    }
    function measure() {
      judge('self', mine, !on || muted);
      for (const [id, p] of peers) judge(id, p.ear, deafened);
    }
    function deafen(ear, id) {
      if (!ear) return;
      try { ear.node.disconnect(); } catch { /* already gone */ }
      if (ear.speaking) onSpeaking(id, false);
    }

    // ---- connections
    function drop(id) {
      const p = peers.get(id);
      if (!p) return;
      peers.delete(id);
      deafen(p.ear, id);
      if (p.el) { try { p.el.pause(); p.el.srcObject = null; } catch { /* detached */ } }
      p.pc.onconnectionstatechange = p.pc.ontrack = p.pc.onicecandidate = null;
      try { p.pc.close(); } catch { /* closed */ }
      changed();
    }
    function connect(id) {
      drop(id);
      const pc = new Peer({ iceServers: [{ urls: [...ICE] }] });
      const p = { pc, their: null, sender: null, el: null, ear: null, sent: false, born: now() };
      peers.set(id, p);
      pc.onicecandidate = e => { if (p.sent && e.candidate) signal(id, 'ice', { candidate: e.candidate.toJSON?.() || e.candidate }); };
      pc.ontrack = e => {
        const remote = e.streams?.[0] || (env.MediaStream ? new env.MediaStream([e.track]) : null);
        if (!remote || !env.Audio) return;
        p.el = new env.Audio();
        p.el.srcObject = remote;
        p.el.autoplay = true;
        p.el.muted = deafened;
        p.el.play()?.catch?.(() => onStatus('点一下画面即可听到好友语音'));
        p.ear = listen(remote);
      };
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed') { onStatus('语音连接中断，正在重试'); drop(id); }
        else if (pc.connectionState === 'connected') tries.delete(id);
        changed();
      };
      return p;
    }
    // Wait briefly for candidates so the description carries them all: far fewer messages.
    const gathered = pc => new Promise(done => {
      if (pc.iceGatheringState === 'complete') { done(); return; }
      const timer = env.setTimeout(done, 1500);
      pc.onicegatheringstatechange = () => {
        if (pc.iceGatheringState === 'complete') { env.clearTimeout(timer); done(); }
      };
    });
    async function describe(id, p, make) {
      await p.pc.setLocalDescription(await make());
      await gathered(p.pc);
      if (peers.get(id) !== p) return;
      const { type, sdp } = p.pc.localDescription;
      p.sent = true;
      signal(id, 'sdp', { type, sdp });
    }
    async function offer(id) {
      const p = connect(id);
      try {
        p.sender = p.pc.addTransceiver('audio', { direction: 'sendrecv' }).sender;
        if (track()) await p.sender.replaceTrack(track());
        await describe(id, p, () => p.pc.createOffer());
      } catch { if (peers.get(id) === p) drop(id); }
    }
    async function answer(id, body) {
      const p = connect(id);
      p.their = body.sid;
      try {
        await p.pc.setRemoteDescription({ type: 'offer', sdp: body.sdp });
        const line = p.pc.getTransceivers()[0];
        line.direction = 'sendrecv';
        p.sender = line.sender;
        if (track()) await p.sender.replaceTrack(track());
        await describe(id, p, () => p.pc.createAnswer());
      } catch { if (peers.get(id) === p) drop(id); }
    }
    // Ask for, or start, a connection with one friend.
    function reach(id) {
      if (!supported() || selfId === null) return;
      tries.set(id, (tries.get(id) || 0) + 1);
      if (offers(id)) offer(id);
      else post(id, { k: 'rtc', kind: 'hello', sid });
    }
    function tick() {
      ticker = env.setTimeout(tick, RETRY);
      for (const id of wanted) {
        const p = peers.get(id);
        const stuck = p && p.pc.connectionState !== 'connected' && now() - p.born > GIVE_UP;
        if ((!p || stuck) && (tries.get(id) || 0) < MAX_TRIES) reach(id);
      }
    }

    async function receive(from, m) {
      if (!supported() || selfId === null || !wanted.includes(from) || !m) return;
      if (m.kind === 'bye') { drop(from); return; }
      if (m.kind === 'hello') {
        const p = peers.get(from);
        if (p && p.their === m.sid && p.pc.connectionState !== 'failed') return;
        if (offers(from)) { if (!p || p.their !== null || now() - p.born > RETRY) await offer(from); }
        else if (!m.re) post(from, { k: 'rtc', kind: 'hello', sid, re: 1 });
        return;
      }
      if (m.kind !== 'sdp' && m.kind !== 'ice') return;
      const text = inbox.add(from, m);
      if (text === null) return;
      let body;
      try { body = JSON.parse(text); } catch { return; }
      if (m.kind === 'sdp' && body.type === 'offer') { if (!offers(from)) await answer(from, body); return; }
      const p = peers.get(from);
      if (!p) return;
      try {
        if (m.kind === 'sdp' && body.type === 'answer' && offers(from)) {
          p.their = body.sid;
          await p.pc.setRemoteDescription({ type: 'answer', sdp: body.sdp });
        } else if (m.kind === 'ice' && p.their === body.sid) await p.pc.addIceCandidate(body.candidate);
      } catch { /* a stale or partial signal: the retry timer recovers */ }
    }

    function release() {
      for (const t of stream?.getTracks?.() || []) t.stop();
      stream = null;
      deafen(mine, 'self');
      mine = null;
      if (ticker !== null) env.clearTimeout(ticker);
      ticker = null;
    }
    async function enable() {
      if (on || asking) return on;
      if (!supported()) { onStatus('此环境无法使用麦克风'); return false; }
      const gen = ++generation;
      asking = true;
      changed();
      let got = null;
      try { got = await media.getUserMedia({ audio: { ...MIC } }); }
      catch (error) { onStatus(error?.name === 'NotAllowedError' ? '麦克风权限被拒绝，可在系统设置里开启' : '打不开麦克风'); }
      if (gen !== generation) { for (const t of got?.getTracks?.() || []) t.stop(); return false; }
      asking = false;
      if (!got) { changed(); return false; }
      stream = got;
      on = true;
      muted = false;
      mine = listen(stream);
      tries.clear();
      for (const [, p] of peers) p.sender?.replaceTrack(track())?.catch?.(() => {});
      for (const id of wanted) if (!peers.has(id)) reach(id);
      if (ticker === null) ticker = env.setTimeout(tick, RETRY);
      changed();
      return true;
    }
    function disable() {
      generation++;
      asking = false;
      on = muted = false;
      for (const [, p] of peers) p.sender?.replaceTrack(null)?.catch?.(() => {});
      release();
      changed();
    }
    function setMuted(value) {
      muted = on && !!value;
      const t = track();
      if (t) t.enabled = !muted;
      changed();
      return muted;
    }
    function close() {
      const open = [...peers.keys()];
      for (const id of open) post(id, { k: 'rtc', kind: 'bye', sid });
      disable();
      for (const id of open) drop(id);
      if (meter !== null) env.clearInterval(meter);
      meter = null;
      inbox.clear();
      tries.clear();
      context?.close?.()?.catch?.(() => {});
      context = null;
    }

    return Object.freeze({
      state, enable, disable, setMuted, receive, close,
      toggle: () => (on || asking ? (disable(), Promise.resolve(false)) : enable()),
      // The friends at the table. Those who left are disconnected; new ones are reached while the mic is on.
      setPeers(ids, me) {
        const next = me ? ids.filter(id => id && id !== me) : [];
        if (me !== selfId) for (const id of [...peers.keys()]) drop(id);
        selfId = me || null;
        const fresh = next.filter(id => !wanted.includes(id));
        wanted = next;
        for (const id of [...peers.keys()]) if (!wanted.includes(id)) drop(id);
        if (on) for (const id of fresh) if (!peers.has(id)) reach(id);
      },
      // Follows the game's mute switch.
      setDeafened(value) {
        deafened = !!value;
        for (const [, p] of peers) if (p.el) p.el.muted = deafened;
      },
      resume() {
        context?.resume?.()?.catch?.(() => {});
        for (const [, p] of peers) if (p.el?.paused) p.el.play()?.catch?.(() => {});
      },
    });
  }

  globalThis.TavernVoice = Object.freeze({ PART, ICE, chunk, assembler, create });
})();
