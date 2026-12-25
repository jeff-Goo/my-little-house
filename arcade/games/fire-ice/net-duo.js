/* Online duo over the house's postMessage bridge. Each client owns its own character and steps the whole
   room; the partner is replayed 260 ms behind from real samples. The host owns the puzzle: crates,
   lifts, gates, levers, mirrors, gems and ice travel with its motion message. Each client judges its own
   death, the host declares victory. Solo and same-screen play do not use this file. Needs course.js and
   physics.js. No DOM. */
(() => {
  'use strict';
  const Course = globalThis.FireIceCourse, Ph = globalThis.FireIcePhysics;
  const GAME = 'fire-ice';
  const TIMING = Object.freeze({ tick: 25, motion: 55, lobby: 3000, hello: 1500, lag: 0.12, extrapolate: 0.16,
    countdown: 1500, retry: 1500, silent: 3000, pause: 12000, talk: 1200, pending: 1500 });
  // Fast action game: relay allows 40 msgs / 2 s; keep headroom for urgent events and chat.
  const SEND_MAX = 36, SEND_WINDOW = 2050, CHAT_MAX = 48, SAMPLES = 7;
  const PINGS = Object.freeze({ 1: '踩这里！', 2: '拉杆！', 3: '过来！' });
  const other = el => (el === 'fire' ? 'ice' : 'fire');
  const cleanText = v => (typeof v === 'string' ? Array.from(v.slice(0, 400)
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b\u200c\u200e\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, ' ')
    .replace(/\s+/g, ' ').trim()).slice(0, CHAT_MAX).join('').trim() : '');
  const round = v => Math.round(v * 100) / 100;
  const within = (v, lo, hi) => Number.isFinite(v) && v >= lo && v <= hi;
  const index = (v, n) => Number.isInteger(v) && v >= 0 && v < n;
  const levelIndex = v => index(v, Course.LEVELS.length);
  const role = v => v === 'fire' || v === 'ice';

  // The partner at time t from [t, x, y, vx, vy, face, flags] samples; a portal jump snaps.
  function interpolate(samples, t) {
    if (!samples.length) return null;
    const read = ([, x, y, vx, vy, face, flags]) => ({ x, y, vx, vy, face, ground: !!(flags & 1), jumping: !!(flags & 2) });
    const last = samples[samples.length - 1];
    if (t >= last[0]) {
      const dt = Math.min(t - last[0], TIMING.extrapolate), at = read(last);
      at.x += at.vx * dt;
      if (!at.ground) at.y += at.vy * dt;
      return at;
    }
    let i = samples.length - 2;
    while (i >= 0 && samples[i][0] > t) i--;
    if (i < 0) return read(samples[0]);
    const a = samples[i], b = samples[i + 1], u = (t - a[0]) / (b[0] - a[0] || 1), at = read(a);
    if (Math.hypot(b[1] - a[1], b[2] - a[2]) > 2) return at;
    at.x = a[1] + (b[1] - a[1]) * u;
    at.y = a[2] + (b[2] - a[2]) * u;
    return at;
  }

  function create(options = {}) {
    const post = options.post || (() => {});
    const later = options.setTimeout || ((fn, ms) => setTimeout(fn, ms));
    const cancel = options.clearTimeout || (id => clearTimeout(id));
    const now = options.now || (() => Date.now());
    const rng = options.rng || Math.random;

    let ctx = null, offset = 0, mode = 'solo', phase = 'lobby', disposed = false, choseSolo = false;
    let level = 0, hostRole = 'fire', hostId = null, partnerId = null, partnerName = '', round_ = null;
    let sim = null, startAt = 0, result = null, resumePhase = 'play', pausedAt = 0, heardAt = 0;
    let deadAt = null, ticker = null, motionAt = 0, lobbyAt = 0, helloAt = -Infinity, seq = 0, lastSeq = 0, motions = 0, lastMotion = 0, eventSeq = 0, lastEvent = 0;
    let samples = [], theirs = [], events = [], world = null, initial = null, pushed = {}, mine = {}, touched = {};
    const pending = new Map(), talked = new Map();

    const online = () => !!ctx?.online;
    const selfId = () => (online() ? ctx.self.peerId : null);
    const myRole = () => (mode === 'guest' ? other(hostRole) : hostRole);
    const serverTime = () => now() + offset;
    const emit = (name, data) => options.onEvent?.(name, data);
    const toParent = (type, extra) => post({ v: 1, type, game: GAME, ...extra });

    // ------------------------------------------------------------ one outbox, by priority
    // start/res/ev/hello/bye > lobby > chat/ping > motion. A waiting lobby or motion is replaced.
    const urgent = [], talk = [], sentAt = [];
    let waitingLobby = null, waitingMotion = null, drain = null;
    function flush() {
      if (drain !== null) return;
      const t = now();
      while (sentAt.length && t - sentAt[0] >= SEND_WINDOW) sentAt.shift();
      while (sentAt.length < SEND_MAX) {
        let item = urgent.shift();
        if (!item && waitingLobby) { item = waitingLobby; waitingLobby = null; }
        if (!item) item = talk.shift();
        if (!item && waitingMotion) { item = waitingMotion; waitingMotion = null; }
        if (!item) return;
        const [body, to] = item;
        const payload = body.k === 'lobby' || body.k === 'start' || body.k === 'res'
          ? { ...body, seq: (seq = Math.max(seq + 1, now())) } : body;
        sentAt.push(t);
        toParent('table_send', to ? { to, payload } : { payload });
      }
      if (urgent.length || talk.length || waitingLobby || waitingMotion)
        drain = later(() => { drain = null; flush(); }, SEND_WINDOW - (t - sentAt[0]));
    }
    function send(payload, to) {
      if (!online() || mode === 'solo' || !ctx.peers.length) return;
      if (payload.k === 'm') waitingMotion = [payload, to];
      else if (payload.k === 'lobby') waitingLobby = [payload, to];
      else if (payload.k === 'chat' || payload.k === 'ping') { if (talk.length < 4) talk.push([payload, to]); }
      else urgent.push([payload, to]);
      flush();
    }
    function clearOutbox() {
      urgent.length = talk.length = 0;
      waitingLobby = waitingMotion = null;
    }

    // ------------------------------------------------------------ lobby
    function publishLobby() {
      if (mode !== 'host') return;
      lobbyAt = now();
      send({ k: 'lobby', phase, level, role: hostRole, guest: partnerId,
        ...(round_ && { r: round_, startAt }), ...(phase === 'done' && result) });
      emit('lobby', null);
    }
    function hello() {
      helloAt = now();
      if (hostId) send({ k: 'hello' }, hostId);
    }

    // ------------------------------------------------------------ a round
    function begin(id, chapter, when) {
      round_ = id;
      level = chapter;
      startAt = when;
      phase = 'play';
      result = null;
      sim = Ph.create(Course.LEVELS[level], level);
      initial = sim.tiles.map(row => row.slice());
      samples = []; theirs = []; events = [];
      world = null;
      deadAt = null;
      pushed = {}; mine = {}; touched = {};
      pending.clear();
      motions = lastMotion = eventSeq = lastEvent = 0;
      heardAt = now() + TIMING.countdown;
      waitingMotion = null;
      emit('start', { level, role: myRole() });
    }
    function start() {
      if (disposed || mode !== 'host' || !partnerId || phase === 'paused' || phase === 'offer') return false;
      const id = 'r' + now().toString(36) + Math.floor(rng() * 1e6).toString(36);
      begin(id, level, Math.round(serverTime() + TIMING.countdown));
      send({ k: 'start', r: id, level, role: hostRole, guest: partnerId, startAt });
      return true;
    }
    function finish(data) {
      if (phase === 'done') return;
      phase = 'done';
      result = data;
      sim.won = true;
      emit('result', { level, ...data });
    }

    // ------------------------------------------------------------ what the host says about the puzzle
    const bits = list => list.map(on => (on ? '1' : '0')).join('');
    function snapshot() {
      const cells = { F: [], I: [], i: [] };
      for (let y = 0; y < Ph.H; y++) for (let x = 0; x < Ph.W; x++)
        if (sim.tiles[y][x] !== initial[y][x] && cells[sim.tiles[y][x]]) cells[sim.tiles[y][x]].push(y * Ph.W + x);
      return {
        c: sim.crates.map(c => [round(c.x), round(c.y)]), l: sim.lifts.map(l => round(l.y)), g: sim.gates.map(g => round(g.open)),
        v: bits(sim.levers.map(l => l.on)), a: sim.mirrors.map(m => m.a).join(''), m: bits(sim.gems.map(g => g.taken)),
        p: [...new Set(sim.plates.filter(p => p.down).map(p => p.ch))].join(''), F: cells.F, I: cells.I, i: cells.i,
      };
    }
    // Ease the guest's room towards the host's, without undoing what the guest has just done itself.
    function adopt(w) {
      const t = now(), me = sim.players[myRole()], held = key => (pending.get(key) ?? 0) > t;
      const list = (v, n) => Array.isArray(v) && v.length === n;
      if (typeof w.p !== 'string' || w.p.length > 16) return;
      sim.remote = Object.fromEntries([...w.p].map(ch => [ch, true]));
      if (list(w.c, sim.crates.length)) w.c.forEach((row, i) => {
        const c = sim.crates[i], last = world?.c?.[i];
        if (!Array.isArray(row) || !within(row[0], 0, 30) || !within(row[1], -2, 20) || t - (mine[i] ?? -Infinity) < 600) return;
        // Only a crate at rest on the host is trusted to the hundredth.
        if (last && last[0] === row[0] && last[1] === row[1] && Math.hypot(c.x - row[0], c.y - row[1]) > 0.05) { c.x = row[0]; c.y = row[1]; c.vy = 0; }
      });
      if (list(w.l, sim.lifts.length)) w.l.forEach((y, i) => {
        const l = sim.lifts[i];
        if (!within(y, 0, 17) || Math.abs(y - l.y) < 0.6) return;
        const riding = Math.abs(me.y + me.h - l.y) < 0.1 && me.x + me.w > l.x && me.x < l.x + l.w;
        l.y += (y - l.y) * (riding ? 0.2 : 1);
        if (riding) me.y = l.y - me.h;
      });
      if (list(w.g, sim.gates.length)) w.g.forEach((v, i) => {
        if (within(v, 0, 1) && Math.abs(v - sim.gates[i].open) > 0.5) sim.gates[i].open += (v - sim.gates[i].open) * 0.5;
      });
      if (typeof w.v === 'string') sim.levers.forEach((l, i) => { if (!held('lever' + i)) l.on = w.v[i] === '1'; });
      if (typeof w.a === 'string') sim.mirrors.forEach((m, i) => { const a = Number(w.a[i]); if (!held('mirror' + i) && index(a, 4)) m.a = a; });
      if (typeof w.m === 'string') sim.gems.forEach((g, i) => { if (w.m[i] === '1') g.taken = true; });
      if ([w.F, w.I, w.i].every(v => Array.isArray(v) && v.length <= 200)) {
        const theirTile = new Map([...w.F.map(k => [k, 'F']), ...w.I.map(k => [k, 'I']), ...w.i.map(k => [k, 'i'])]);
        for (let y = 0; y < Ph.H; y++) for (let x = 0; x < Ph.W; x++) {
          if (!'WIi'.includes(initial[y][x])) continue;
          const key = y * Ph.W + x, want = theirTile.get(key) ?? initial[y][x];
          if (want === sim.tiles[y][x] || t - (touched[key] ?? -Infinity) < TIMING.pending) continue;
          if (Math.abs(x + 0.5 - (me.x + me.w / 2)) < 2 && Math.abs(y - (me.y + me.h)) < 2) continue;   // my own footing is mine
          Ph.setTile(sim, key, want);
        }
      }
      world = w;
    }

    // ------------------------------------------------------------ events
    function say(event) {
      events.push(event);
    }
    function apply(event) {
      if (!Array.isArray(event) || !sim) return;
      const [kind, a, b, c] = event;
      if (kind === 'use' && (a === 'lever' || a === 'mirror')) {
        const item = a === 'lever' ? sim.levers[b] : sim.mirrors[b];
        if (!item || !index(c, 4)) return;
        if (a === 'lever') item.on = !!c; else item.a = c;
        sim.uses++;
        emit('world', { kind: a, i: b });
      } else if (kind === 'gem' && sim.gems[a]?.el === other(myRole())) {
        sim.gems[a].taken = true;
        emit('world', { kind: 'gem', i: a });
      } else if (kind === 'plate' && mode === 'host' && typeof a === 'string' && a.length === 1) {
        if (b) sim.remote[a] = true; else delete sim.remote[a];
      } else if (kind === 'die' && a === other(myRole()) && !sim.won && !sim.dead) {
        sim.dead = { el: a, why: String(b).slice(0, 8) };
        emit('dead', sim.dead);
      } else if (kind === 'restart' && mode === 'host') start();
    }

    // ------------------------------------------------------------ the frame
    // Call once a frame with this player's { left, right, jump, use }, or a function (state) -> that.
    function update(input = {}) {
      if (disposed || !sim || phase !== 'play') return;
      const target = Math.floor((serverTime() - startAt) / 1000 / Ph.DT);
      if (target - sim.tick > 45) sim.tick = target - 45;          // rejoin the clock after a stall
      const me = myRole(), them = other(me);
      for (let n = 0; sim.tick < target && n < 8 && !sim.dead && !sim.won; n++) {
        const at = interpolate(theirs, (sim.tick + 1) * Ph.DT - TIMING.lag);
        if (at) Object.assign(sim.players[them], at);
        const keys = typeof input === 'function' ? input(sim) : input;
        const ice = sim.iceKey, before = sim.tiles.map(row => row.join(''));
        Ph.step(sim, { [me]: keys }, { own: [me], judge: mode === 'host' });
        if (sim.iceKey !== ice) for (let y = 0; y < Ph.H; y++) for (let x = 0; x < Ph.W; x++)
          if (sim.tiles[y][x] !== before[y][x]) touched[y * Ph.W + x] = now();
        after(me);
      }
    }
    function after(me) {
      const p = sim.players[me];
      if (p.pushing >= 0) mine[p.pushing] = now();
      // Plates under my own feet, told to the host at once.
      const under = new Set(sim.plates.filter(q => p.x < q.x + 0.8 && p.x + p.w > q.x + 0.2 && Math.abs(p.y + p.h - q.floor) < 0.12).map(q => q.ch));
      for (const ch of new Set([...under, ...Object.keys(pushed)])) {
        if (under.has(ch) === !!pushed[ch]) continue;
        if (under.has(ch)) pushed[ch] = true; else delete pushed[ch];
        if (mode === 'guest') say(['plate', ch, under.has(ch) ? 1 : 0]);
      }
      if (sim.used) {
        const { kind, i, value } = sim.used;
        pending.set(kind + i, now() + TIMING.pending);
        say(['use', kind, i, value]);
      }
      if (sim.events.includes('gem')) sim.gems.forEach((g, i) => { if (g.taken && g.el === me) say(['gem', i]); });
      for (const name of sim.events) emit('sound', name);
      if (sim.tick % 2 === 0) {
        samples.push([round(sim.time), round(p.x), round(p.y), round(p.vx), round(p.vy), p.face, (p.ground ? 1 : 0) + (p.jumping ? 2 : 0)]);
        if (samples.length > SAMPLES) samples.shift();
      }
      if (sim.dead) {
        say(['die', sim.dead.el, sim.dead.why]);
        emit('dead', sim.dead);
      }
      if (mode === 'host' && sim.won) {
        const data = { t: round(sim.time), gems: Ph.collected(sim), medal: Ph.medal(sim, Course.LEVELS[level].par) };
        finish(data);
        send({ k: 'res', r: round_, level, ...data });
      }
    }

    // ------------------------------------------------------------ the clockwork
    function pause() {
      if (phase !== 'play') return;
      resumePhase = phase;
      phase = 'paused';
      pausedAt = now();
      emit('paused', null);
    }
    function resume() {
      if (phase !== 'paused') return;
      phase = resumePhase;
      startAt += now() - pausedAt;
      emit('resumed', null);
    }
    function tick() {
      if (disposed) return;
      ticker = later(tick, TIMING.tick);
      const t = now();
      if (phase === 'play' && sim && !sim.won && t - heardAt > TIMING.silent) pause();
      if (phase === 'paused' && t - pausedAt >= TIMING.pause) {
        phase = 'offer';
        emit('offer', null);
      }
      // A death stays on screen for a moment, then the host starts the chapter again for both.
      if (mode === 'host' && phase === 'play' && sim?.dead) {
        deadAt ??= t;
        if (t - deadAt >= TIMING.retry) start();
      }
      if (events.length && mode !== 'solo') send({ k: 'ev', r: round_, n: ++eventSeq, list: events.splice(0, 12) });
      if ((phase === 'play' || phase === 'paused') && mode !== 'solo' && sim && t - motionAt >= TIMING.motion) {
        motionAt = t;
        const me = myRole();
        const crates = sim.crates.map((c, i) => [i, round(c.x), round(c.y)]).filter(([i]) => t - (mine[i] ?? -Infinity) < 500);
        send({ k: 'm', r: round_, n: ++motions, e: me, s: samples.slice(), ...(crates.length && { c: crates }), ...(mode === 'host' && { w: snapshot() }) });
      }
      if (mode === 'host' && t - lobbyAt >= TIMING.lobby) publishLobby();
      if (mode === 'guest' && partnerId !== selfId() && t - helloAt >= TIMING.hello) hello();
    }

    // ------------------------------------------------------------ incoming
    function motion(p) {
      if (!sim || p.r !== round_ || p.e !== other(myRole()) || !Number.isInteger(p.n) || p.n <= lastMotion) return;
      lastMotion = p.n;
      if (Array.isArray(p.s) && p.s.length <= SAMPLES) for (const row of p.s) {
        if (!Array.isArray(row) || row.length !== 7 || !row.every(Number.isFinite) || !within(row[1], -2, 32) || !within(row[2], -5, 20)
          || !within(row[3], -30, 30) || !within(row[4], -30, 30)) continue;
        if (!theirs.length || row[0] > theirs[theirs.length - 1][0]) theirs.push(row);
      }
      if (theirs.length > 40) theirs.splice(0, theirs.length - 40);
      if (mode === 'host' && Array.isArray(p.c)) for (const row of p.c.slice(0, 4)) {
        const [i, x, y] = Array.isArray(row) ? row : [], c = sim.crates[i];
        // The host wins a tie: a crate it is pushing stays its own.
        if (c && within(x, 0, 30) && within(y, -2, 20) && now() - (mine[i] ?? -Infinity) > 500) { c.x = x; c.y = y; c.vy = 0; }
      }
      if (mode === 'guest' && p.w) adopt(p.w);
    }
    function chatter(p) {
      if (p.k === 'chat' && cleanText(p.text)) emit('chat', { name: partnerName, text: cleanText(p.text) });
      else if (p.k === 'ping' && PINGS[p.id] && within(p.x, 0, 30) && within(p.y, 0, 17)) emit('ping', { id: p.id, text: PINGS[p.id], x: p.x, y: p.y });
    }
    function heard() {
      heardAt = now();
      if (phase === 'paused') resume();
    }
    function partnerGone() {
      if (phase === 'play') { pause(); return; }
      if (phase === 'lobby' || phase === 'done') {
        if (mode === 'host') { partnerId = null; partnerName = ''; publishLobby(); }
        emit('left', null);
      }
    }

    function fromGuest(msg, p) {
      const from = msg.from;
      if (msg.isHost || !ctx.peers.some(x => x.peerId === from)) return;
      if (p.k === 'hello') {
        if (partnerId && partnerId !== from) return publishLobby();
        const fresh = !partnerId;
        partnerId = from;
        partnerName = String(msg.name || '客人').slice(0, 24);
        if (fresh || now() - lobbyAt > 500) publishLobby();
        return;
      }
      if (from !== partnerId) return;
      if (p.k === 'bye') { partnerGone(); return; }
      if (p.r !== undefined && p.r !== round_) return;
      heard();
      if (p.k === 'm') motion(p);
      else if (p.k === 'ev' && Number.isInteger(p.n) && p.n > lastEvent && Array.isArray(p.list)) {
        lastEvent = p.n;
        p.list.slice(0, 12).forEach(apply);
      } else chatter(p);
    }
    function fromHost(msg, p) {
      if (msg.isHost !== true || msg.from !== hostId || !ctx.peers.some(x => x.peerId === hostId)) return;
      partnerName = String(msg.name || '房主').slice(0, 24);
      if (p.k === 'bye') return partnerGone();
      const seated = partnerId === selfId();
      if (p.k === 'lobby' || p.k === 'start' || p.k === 'res') {
        if (!Number.isFinite(p.seq) || p.seq <= lastSeq) return;
        lastSeq = p.seq;
        if (p.k !== 'res' && (!role(p.role) || !levelIndex(p.level))) return;
      }
      heard();
      if (p.k === 'lobby') {
        hostRole = p.role;
        partnerId = typeof p.guest === 'string' ? p.guest : null;
        if (p.phase === 'lobby') { phase = 'lobby'; level = p.level; sim = null; round_ = null; }
        // A start or result that was lost arrives with the heartbeat.
        else if (partnerId === selfId() && typeof p.r === 'string' && Number.isFinite(p.startAt)) {
          if (p.r !== round_) begin(p.r, p.level, p.startAt);
          else if (p.phase === 'play' && phase === 'play') startAt = p.startAt;
          if (p.phase === 'done') result_(p);
        }
        emit('lobby', null);
      } else if (p.k === 'start') {
        hostRole = p.role;
        partnerId = typeof p.guest === 'string' ? p.guest : null;
        if (partnerId === selfId() && typeof p.r === 'string' && Number.isFinite(p.startAt)) begin(p.r, p.level, p.startAt);
      } else if (!seated || p.r !== undefined && p.r !== round_) return;
      else if (p.k === 'res') result_(p);
      else if (p.k === 'm') motion(p);
      else if (p.k === 'ev' && Number.isInteger(p.n) && p.n > lastEvent && Array.isArray(p.list)) {
        lastEvent = p.n;
        p.list.slice(0, 12).forEach(apply);
      } else chatter(p);
    }
    function result_(p) {
      if (sim && p.r === round_ && within(p.t, 0, 36000) && within(p.gems, 0, sim.gems.length) && ['B', 'A', 'S'].includes(p.medal))
        finish({ t: p.t, gems: p.gems, medal: p.medal });
    }

    function reset(nextMode) {
      mode = nextMode;
      phase = 'lobby';
      sim = result = round_ = null;
      partnerId = null;
      partnerName = '';
      clearOutbox();
      lastSeq = 0;
      helloAt = -Infinity;
    }
    function applyContext(net) {
      if (net && Number.isFinite(net.clockOffset)) offset = net.clockOffset;
      const had = ctx;
      ctx = net || null;
      if (choseSolo) return;
      if (!online()) {
        if (had?.online && sim && (phase === 'play' || phase === 'paused')) pause();
        else if (!sim) reset('solo');
        return;
      }
      const next = ctx.isHost ? 'host' : 'guest';
      if (next !== mode || (next === 'guest' && ctx.hostId !== hostId)) {
        reset(next);
        hostId = next === 'guest' ? ctx.hostId : null;
        if (next === 'host') publishLobby();
        else hello();
        return;
      }
      const partner = mode === 'host' ? partnerId : hostId;
      if (partner && !ctx.peers.some(p => p.peerId === partner)) partnerGone();
    }

    // Feed every message from the parent window here (after checking event.source).
    function receive(data) {
      if (disposed || !data || data.v !== 1) return;
      if (data.type === 'init' && data.game === GAME) {
        applyContext(data.net);
        emit('init', { muted: !!data.muted, reducedMotion: !!data.reducedMotion });
      } else if (data.type === 'net_ctx') applyContext(data.net);
      else if (data.type === 'table_recv') {
        const msg = data.msg, p = msg?.payload;
        if (!p || msg.game !== GAME || !online() || msg.from === selfId()) return;
        if (mode === 'host') fromGuest(msg, p);
        else if (mode === 'guest') fromHost(msg, p);
      }
    }

    function talkOnce(kind, event, payload) {
      const t = now();
      if (disposed || t - (talked.get(kind) ?? -Infinity) < TIMING.talk) return false;
      talked.set(kind, t);
      emit(kind, event);
      send({ k: kind, ...payload });
      return true;
    }
    function dispose() {
      disposed = true;
      if (ticker !== null) cancel(ticker);
      if (drain !== null) cancel(drain);
      ticker = drain = null;
      clearOutbox();
    }

    ticker = later(tick, TIMING.tick);
    return Object.freeze({
      receive, update, start, dispose,
      state: () => sim,
      ready: () => toParent('ready'),
      view: () => ({
        mode, phase, online: online(), level, role: myRole(), partnerName, result,
        hasPartner: mode === 'host' ? !!partnerId : mode === 'guest' && partnerId === selfId(),
        full: mode === 'guest' && !!partnerId && partnerId !== selfId(),
        dead: sim?.dead ?? null, countdown: phase === 'play' ? Math.max(0, (startAt - serverTime()) / 1000) : 0,
        pauseLeft: phase === 'paused' ? Math.max(0, (TIMING.pause - (now() - pausedAt)) / 1000) : 0,
      }),
      // The host picks the role and chapter in the lobby or between rounds.
      choose(next) {
        if (mode !== 'host' || phase === 'play' || !role(next)) return false;
        hostRole = next;
        phase = 'lobby'; sim = result = round_ = null;
        publishLobby();
        return true;
      },
      select(next) {
        if (mode !== 'host' || phase === 'play' || !levelIndex(next)) return false;
        level = next;
        phase = 'lobby'; sim = result = round_ = null;
        publishLobby();
        return true;
      },
      // R: both start again.
      restart() {
        if (mode === 'host') return start();
        if (mode !== 'guest' || !sim) return false;
        say(['restart']);
        return true;
      },
      chat: text => !!cleanText(text) && talkOnce('chat', { name: '我', text: cleanText(text) }, { text: cleanText(text) }),
      ping(id) {
        if (!PINGS[id] || !sim) return false;
        const p = sim.players[myRole()], x = round(p.x + p.w / 2), y = round(p.y);
        return talkOnce('ping', { id, text: PINGS[id], x, y }, { id, x, y });
      },
      // Keep the room exactly as it is and play both characters alone.
      continueSolo() {
        if (phase !== 'offer' && phase !== 'paused') return null;
        const state = sim, me = myRole();
        if (online() && partnerId) send({ k: 'bye' }, mode === 'guest' ? hostId : partnerId);
        mode = 'solo';
        choseSolo = true;
        phase = 'lobby';
        clearOutbox();
        if (state) state.remote = {};
        sim = null;
        return state && { state, role: me };
      },
      exit() {
        if (disposed) return;
        if (mode === 'guest' && hostId) send({ k: 'bye' }, hostId);
        else if (mode === 'host') send({ k: 'bye' });
        toParent('exit');
        dispose();
      },
    });
  }

  globalThis.FireIceNet = Object.freeze({ GAME, TIMING, SEND_MAX, SEND_WINDOW, PINGS, create, interpolate });
})();
