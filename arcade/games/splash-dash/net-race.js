/* The race controller: solo, host and guest, over the house's postMessage bridge. Each client owns its
   own racer; the host owns the AI, the lobby, the start and the results. Timers drive everything that
   others depend on, so a hidden tab cannot stall a race. Needs course.js, physics.js, ai.js. No DOM.
   The host picks the track; `lobby`, `start` and `res` carry its id. */
(() => {
  'use strict';
  const Courses = globalThis.DashCourse, Physics = globalThis.DashPhysics, AI = globalThis.DashAI;
  const GAME = 'splash-dash', GHOST_KEY = 'arcade.splash-dash.ghost.v1', PB_KEY = 'arcade.splash-dash.pb.v1';
  // The classic ghost keeps its old key.
  const ghostKey = id => (id === 'classic' ? GHOST_KEY : `arcade.splash-dash.ghost.${id}.v1`);
  const HATS = Object.freeze(['cap', 'duck', 'snorkel', 'shark', 'melon', 'shower']);
  const TEAMS = Object.freeze(['boys', 'girls', 'none']);
  const EMOTES = Object.freeze(['wave', 'laugh', 'cheer', 'cry', 'heart', 'go']);
  const FIELD = 6, CHAT_MAX = 48;
  const TIMING = Object.freeze({
    countdown: 4500, tick: 25, snapshot: 55, lobby: 3000, hello: 2000, hostSilent: 12000,
    closing: 45000, cap: 240000, lag: 120, extrapolate: 160, talk: 1200, refin: 3000,
  });
  // Fast action game: relay allows 40 msgs / 2 s; keep headroom for hits, finishes and chat.
  const SEND_MAX = 36, SEND_WINDOW = 2050;

  const cleanText = v => (typeof v === 'string' ? Array.from(v.slice(0, 400)
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b\u200c\u200e\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, ' ')
    .replace(/\s+/g, ' ').trim()).slice(0, CHAT_MAX).join('').trim() : '');
  const nameOf = (v, fallback) => (typeof v === 'string' && v.slice(0, 24)) || fallback;
  const shirtOf = v => (/^#[0-9a-f]{6}$/i.test(v) ? v : '#e52521');
  const hatOf = v => (HATS.includes(v) ? v : 'cap');
  const teamOf = v => (TEAMS.includes(v) ? v : 'none');
  const round = v => Math.round(v * 100) / 100;
  const within = (v, lo, hi) => Number.isFinite(v) && v >= lo && v <= hi;

  // [slot, x, y, z, vx, vy, vz, yaw, st, cp, ev, flags]; flags = posture (0..2) + 4 while punching.
  const pack = (slot, s) => [slot, round(s.x), round(s.y), round(s.z), round(s.vx), round(s.vy), round(s.vz), round(s.yaw),
    Physics.STATES.indexOf(s.st), s.cp, s.ev, s.posture + (s.punchT > 0 ? 4 : 0)];
  function unpack(row) {
    if (!Array.isArray(row) || row.length !== 12) return null;
    const [slot, x, y, z, vx, vy, vz, yaw, st, cp, ev, flags] = row;
    const ok = Number.isInteger(slot) && within(slot, 0, FIELD - 1) && within(x, -40, 40) && within(y, -10, 60)
      && within(z, -20, 260) && [vx, vy, vz].every(v => within(v, -60, 60)) && within(yaw, -10, 10)
      && Number.isInteger(st) && within(st, 0, Physics.STATES.length - 1) && Number.isInteger(cp) && within(cp, 0, 5)
      && Number.isInteger(ev) && within(ev, 0, 1e6) && Number.isInteger(flags) && within(flags, 0, 6) && (flags & 3) < 3;
    return ok ? { slot, x, y, z, vx, vy, vz, yaw, st: Physics.STATES[st], cp, ev, posture: flags & 3, punching: flags >= 4 } : null;
  }

  // Position between snapshots at time t: Hermite, short extrapolation, and a snap across respawns.
  function interpolate(buffer, t, extrapolate = TIMING.extrapolate / 1000) {
    if (!buffer.length) return null;
    const last = buffer[buffer.length - 1];
    if (t >= last.t) {
      const still = last.st === 'bubble' || last.st === 'rope' || last.st === 'done';
      const dt = still ? 0 : Math.min(t - last.t, extrapolate);
      return { ...last, x: last.x + last.vx * dt, y: last.y + (last.st === 'run' ? 0 : last.vy * dt), z: last.z + last.vz * dt };
    }
    let i = buffer.length - 2;
    while (i >= 0 && buffer[i].t > t) i--;
    if (i < 0) return { ...buffer[0] };
    const a = buffer[i], b = buffer[i + 1], span = b.t - a.t;
    const jump = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) > 4 || (a.st === 'bubble' && b.st !== 'bubble');
    if (jump || span <= 0 || span > 1) return { ...a };
    const u = (t - a.t) / span, u2 = u * u, u3 = u2 * u;
    const curve = (p0, v0, p1, v1) => (2 * u3 - 3 * u2 + 1) * p0 + (u3 - 2 * u2 + u) * v0 * span
      + (-2 * u3 + 3 * u2) * p1 + (u3 - u2) * v1 * span;
    // Velocity only helps in free motion; on the floor a straight line never overshoots.
    const flat = a.st === 'run' && b.st === 'run';
    const dyaw = Math.atan2(Math.sin(b.yaw - a.yaw), Math.cos(b.yaw - a.yaw));
    return {
      ...a,
      x: curve(a.x, a.vx, b.x, b.vx), z: curve(a.z, a.vz, b.z, b.vz),
      y: flat ? a.y + (b.y - a.y) * u : curve(a.y, a.vy, b.y, b.vy),
      yaw: a.yaw + dyaw * u,
    };
  }

  function create(options = {}) {
    const post = options.post || (() => {});
    const later = options.setTimeout || ((fn, ms) => setTimeout(fn, ms));
    const cancel = options.clearTimeout || (id => clearTimeout(id));
    const now = options.now || (() => Date.now());
    const rng = options.rng || Math.random;
    const storage = options.storage || null;
    const timing = { ...TIMING, ...options.timing };

    let selfName = '房主', selfShirt = '#e52521';
    let look = { hat: hatOf(options.hat), team: teamOf(options.team) };
    let ctx = null, offset = 0, mode = 'solo', hostId = null, hostGone = false, choseSolo = false, disposed = false;
    let phase = 'lobby', race = null, racers = [], mySlot = null, results = null, wantAi = true, remoteAi = true;
    let closeAt = null, counted = null, ticker = null, snapshotAt = 0, lobbyAt = 0, helloAt = -Infinity, hostAt = 0;
    let finAt = 0, snapshots = 0, seq = 0, lastSeq = 0, scored = '';
    const roster = new Map();         // host: peerId -> { name, shirt, hat, team }
    const sims = new Map();           // slot -> { s, t, brain } that this client steps
    const remotes = new Map();        // slot -> { buffer, ev, t }
    const talked = new Map();
    // The course and the physics and AI bound to it. `outdated`: the host runs a track we do not have.
    let trackId = 'classic', C = Courses, P = Physics, A = AI, outdated = false;
    let world = P.newWorld();
    let ghostBest = readGhost(), trace = [], pbs = readPbs();

    function useTrack(id) {
      if (id === trackId) return;
      trackId = id;
      C = Courses.get(id);
      P = Physics.forCourse(C);
      A = AI.forCourse(C);
      world = P.newWorld();
      trace = [];
      ghostBest = readGhost();
      emit('track', id);
    }

    const online = () => !!ctx?.online;
    const selfId = () => (online() ? ctx.self.peerId : null);
    const authority = () => mode !== 'guest';
    const serverTime = () => now() + offset;
    const courseTime = () => (race ? (serverTime() - race.startAt) / 1000 : 0);
    const racer = slot => racers.find(r => r.slot === slot);
    const emit = (name, data) => options.onEvent?.(name, data);
    const toParent = (type, extra) => post({ v: 1, type, game: GAME, ...extra });

    // ------------------------------------------------------------ one outbox, by priority
    // start/fin/res/hello/bye > lobby > chat/emote > snapshot. A waiting lobby or snapshot is replaced.
    const urgent = [], talk = [], sentAt = [];
    let waitingLobby = null, waitingSnapshot = null, drain = null;
    function flush() {
      if (drain !== null) return;
      const t = now();
      while (sentAt.length && t - sentAt[0] >= SEND_WINDOW) sentAt.shift();
      while (sentAt.length < SEND_MAX) {
        let item = urgent.shift();
        if (!item && waitingLobby) { item = waitingLobby; waitingLobby = null; }
        if (!item) item = talk.shift();
        if (!item && waitingSnapshot) { item = waitingSnapshot; waitingSnapshot = null; }
        if (!item) return;
        const [body, to] = item;
        // Sequence numbers are given on the way out, so they rise in delivery order.
        const payload = body.k === 'lobby' || body.k === 'start' || body.k === 'res'
          ? { ...body, seq: (seq = Math.max(seq + 1, now())) } : body;
        sentAt.push(t);
        toParent('table_send', to ? { to, payload } : { payload });
      }
      if (urgent.length || talk.length || waitingLobby || waitingSnapshot)
        drain = later(() => { drain = null; flush(); }, SEND_WINDOW - (t - sentAt[0]));
    }
    function send(payload, to) {
      if (!online() || mode === 'solo' || !ctx.peers.length) return;
      if (payload.k === 's') waitingSnapshot = [payload, to];
      else if (payload.k === 'lobby') waitingLobby = [payload, to];
      else if (payload.k === 'chat' || payload.k === 'emote') { if (talk.length < 4) talk.push([payload, to]); }
      else urgent.push([payload, to]);
      flush();
    }
    function clearOutbox() {
      urgent.length = talk.length = 0;
      waitingLobby = waitingSnapshot = null;
    }

    // ------------------------------------------------------------ lobby

    const me = slot => ({ slot, peerId: selfId() || '', name: selfName, shirt: selfShirt, hat: look.hat, team: look.team, ai: false });
    function field() {
      const out = [me(0)];
      if (mode === 'host') for (const [peerId, g] of roster) {
        if (out.length >= FIELD) break;
        out.push({ slot: out.length, peerId, ...g, ai: false });
      }
      if (wantAi) for (let i = 0; out.length < FIELD; i++) {
        const p = A.PERSONALITIES[i];
        out.push({ slot: out.length, peerId: '', name: p.name, shirt: p.shirt, hat: p.hat, team: p.team, ai: true, who: p.id });
      }
      return out;
    }
    const lobbyRows = list => list.map(r => [r.slot, r.peerId, r.name, r.shirt, r.hat, r.team, r.ai ? 1 : 0]);
    function readRows(rows) {
      if (!Array.isArray(rows) || rows.length > FIELD) return null;
      const seen = new Set(), out = [];
      for (const row of rows) {
        if (!Array.isArray(row) || !Number.isInteger(row[0]) || !within(row[0], 0, FIELD - 1) || seen.has(row[0])) return null;
        seen.add(row[0]);
        out.push({ slot: row[0], peerId: typeof row[1] === 'string' ? row[1].slice(0, 64) : '', name: nameOf(row[2], '玩家'),
          shirt: shirtOf(row[3]), hat: hatOf(row[4]), team: teamOf(row[5]), ai: !!row[6] });
      }
      return out;
    }
    function publishLobby() {
      if (!authority()) return;
      if (phase === 'lobby') { racers = field(); mySlot = 0; }
      lobbyAt = now();
      send({ k: 'lobby', track: trackId, fillAi: wantAi, phase, racers: lobbyRows(racers),
        ...(race && { r: race.id, seed: race.seed, startAt: race.startAt }),
        ...(results && { order: results.order, teams: results.teams }) });
      emit('lobby', racers);
    }

    // ------------------------------------------------------------ race

    function begin(next, list, slot) {
      phase = 'race';
      race = next;
      racers = list.map(r => ({ ...r, finished: false, ms: 0, falls: 0, left: false, maxCp: 0 }));
      mySlot = slot;
      results = null;
      closeAt = counted = null;
      finAt = 0;
      sims.clear();
      remotes.clear();
      world = P.newWorld();
      trace = [];
      waitingSnapshot = null;
      for (const r of racers) {
        if (r.slot === mySlot) sims.set(r.slot, { s: P.create({ slot: r.slot }), t: 0, brain: null });
        else if (r.ai && authority()) sims.set(r.slot, { s: P.create({ slot: r.slot }), t: 0,
          brain: A.create(r.who, { seed: race.seed, slot: r.slot }) });
        else remotes.set(r.slot, { buffer: [], ev: 0, t: -Infinity });
      }
      emit('start', { seed: race.seed, racers, mySlot });
    }

    function start() {
      if (disposed || !authority() || phase === 'race') return false;
      phase = 'lobby';
      const list = field();
      const next = { id: 'r' + now().toString(36) + Math.floor(rng() * 1e6).toString(36),
        seed: Math.floor(rng() * 1e9), startAt: Math.round(serverTime() + timing.countdown) };
      begin(next, list, 0);
      if (mode === 'host') send({ k: 'start', track: trackId, r: next.id, seed: next.seed, startAt: next.startAt, racers: lobbyRows(list) });
      return true;
    }

    function finish(slot, ms, falls) {
      const r = racer(slot);
      if (!r || r.finished) return false;
      r.finished = true;
      r.ms = ms;
      r.falls = falls;
      emit('finish', { slot, ms, falls });
      if (authority()) {
        if (closeAt === null) closeAt = courseTime() * 1000 + timing.closing;
        if (racers.every(x => x.finished || x.left)) conclude();
      }
      return true;
    }

    function rank() {
      const where = r => sims.get(r.slot)?.s.z ?? remotes.get(r.slot)?.buffer.at(-1)?.z ?? 0;
      const order = [...racers].sort((a, b) => (a.finished !== b.finished ? (a.finished ? -1 : 1)
        : a.finished ? a.ms - b.ms : where(b) - where(a))).map(r => [r.slot, r.finished ? r.ms : 0, r.falls]);
      const teams = { boys: 0, girls: 0 };
      order.forEach(([slot, ms], place) => {
        const team = racer(slot).team;
        if (ms && team in teams) teams[team] += racers.length - place;
      });
      return { order, teams };
    }
    function show(next) {
      results = next;
      phase = 'results';
      waitingSnapshot = null;
      emit('results', { ...next, racers });
    }
    function conclude() {
      if (phase !== 'race') return;
      show(rank());
      if (mode === 'host') send({ k: 'res', track: trackId, r: race.id, ...results });
    }

    // ---- this client's own finish
    function ownFinish(sim) {
      const ms = Math.round(sim.s.finishTime * 1000), falls = sim.s.falls;
      if (scored !== race.id) {
        scored = race.id;
        toParent('score', { value: P.score(ms / 1000, falls) });
        savePb(ms);
        saveGhost(ms);
      }
      finish(mySlot, ms, falls);
      if (mode !== 'solo') { send({ k: 'fin', r: race.id, slot: mySlot, ms, falls }); finAt = now(); }
      else if (hostGone && phase === 'race') conclude();
    }

    const scratch = [];
    const others = slot => positions(scratch).filter(p => p.slot !== slot).map(p => ({ x: p.x, y: p.y, z: p.z }));
    const leaderZ = () => Math.max(0, ...positions(scratch).map(p => p.z));

    // ---- punches: what they hit is recorded here and told to everyone
    function apply(kind, id, t, slot) {
      P.record(world, kind, id, t);
      emit('world', { kind, id, t, slot });
    }
    // Knock the nearest racer in front of a fist. Its owner decides whether it takes.
    function swing(slot, s) {
      let best = null, bestAt = P.P.punchReach + 0.1;
      for (const o of positions(scratch)) {
        if (o.slot === slot || Math.abs(o.y - s.y) > 1.2 || !P.reaches(s, o.x, o.z, 0.1)) continue;
        const d = Math.hypot(o.x - s.x, o.z - s.z);
        if (d <= bestAt) { best = o.slot; bestAt = d; }
      }
      if (best === null) return;
      const dx = round(Math.sin(s.yaw)), dz = round(Math.cos(s.yaw));
      if (sims.has(best)) jolt(best, dx, dz);
      else if (mode !== 'solo') send({ k: 'hit', r: race.id, what: 'shove', slot, id: best, dx, dz, t: round(courseTime()) });
    }
    function jolt(slot, dx, dz) {
      const sim = sims.get(slot);
      if (sim && P.knock(sim.s, dx, dz)) emit('racer', { slot, name: 'bonk', self: slot === mySlot });
    }
    // A punch from another client: what it hit, or whom.
    function struck(from, fromHost, p) {
      if (phase !== 'race' || !race || p.r !== race.id || !within(p.t, -5, 600) || Math.abs(p.t - courseTime()) > 5) return;
      const r = racer(p.slot);
      if (!r || (r.ai || r.slot === 0 && mode === 'guest' ? !fromHost : r.peerId !== from)) return;
      if (p.what === 'button' && C.BUTTONS[p.id]) apply('button', p.id, p.t, p.slot);
      else if (p.what === 'melon' && Number.isInteger(p.id) && within(p.id, 0, 1e5)) apply('melon', p.id, p.t, p.slot);
      else if (p.what === 'bell') emit('world', { kind: 'bell', id: 0, t: p.t, slot: p.slot });
      else if (p.what === 'shove' && sims.has(p.id) && within(p.dx, -1.01, 1.01) && within(p.dz, -1.01, 1.01)) {
        const target = sims.get(p.id).s, seen = remotes.get(p.slot)?.buffer.at(-1);
        if (seen && Math.hypot(seen.x - target.x, seen.z - target.z) < 6) jolt(p.id, p.dx, p.dz);
      }
    }

    // Step one of this client's racers up to the course clock.
    function advance(slot, sim, input, target, most) {
      let stepped = 0;
      const near = sim.brain ? null : others(slot), lead = sim.brain ? leaderZ() : 0;
      while (!sim.s.done && sim.t + P.DT <= target && stepped++ < most) {
        sim.t += P.DT;
        if (sim.brain) sim.s.boost = A.boost(sim.s.z, lead);
        const pad = sim.brain ? sim.brain.input(sim.s, sim.t, race.seed, world)
          : typeof input === 'function' ? input(sim.s, sim.t, race.seed, world) : input;
        P.step(sim.s, pad, sim.t, race.seed, world);
        if (near) P.shove(sim.s, near);
        if (sim.s.event) emit('racer', { slot, name: sim.s.event, self: slot === mySlot });
        if (sim.s.event === 'punch') swing(slot, sim.s);
        if (sim.s.hitKind) {
          const kind = sim.s.hitKind, id = sim.s.hitId;
          apply(kind, id, sim.t, slot);
          send({ k: 'hit', r: race.id, what: kind, slot, id, t: round(sim.t) });
        }
        if (slot === mySlot && ghostRun() && trace.length * 0.1 <= sim.t) trace.push(pack(0, sim.s).slice(1, 4).concat(round(sim.s.yaw)));
        if (sim.s.done) {
          if (slot === mySlot) ownFinish(sim);
          else {
            const ms = Math.round(sim.s.finishTime * 1000);
            finish(slot, ms, sim.s.falls);
            if (mode === 'host') send({ k: 'fin', r: race.id, slot, ms, falls: sim.s.falls });
          }
        }
      }
    }

    // Call once a frame with this player's input { mx, mz, jump, dive }, or a function
    // (state, t, seed) -> input that is asked once per physics step.
    function update(input = {}) {
      if (disposed || !race || mySlot === null || phase === 'lobby') return;
      const sim = sims.get(mySlot);
      if (!sim || sim.s.done) return;
      const target = courseTime();
      // After a stall, rejoin the clock instead of replaying missed seconds.
      if (target - sim.t > 0.5) sim.t = target - 0.5;
      advance(mySlot, sim, input, target, 40);
    }

    function snapshot() {
      const rows = [];
      let t = 0;
      for (const [slot, sim] of sims) { rows.push(pack(slot, sim.s)); t = Math.max(t, sim.t); }
      if (rows.length) send({ k: 's', r: race.id, n: ++snapshots, t: round(t), p: rows });
    }

    // ------------------------------------------------------------ the clockwork

    function tick() {
      if (disposed) return;
      ticker = later(tick, timing.tick);
      const t = now();
      if (phase === 'race') {
        const c = courseTime();
        const beat = Math.ceil(-c);
        if (beat >= 0 && beat <= 3 && beat !== counted && c < 0.5) { counted = beat; emit('countdown', beat); }
        if (authority()) {
          for (const [slot, sim] of sims) if (sim.brain) advance(slot, sim, null, c, 300);
          if (phase === 'race' && ((closeAt !== null && c * 1000 >= closeAt) || c * 1000 >= timing.cap)) conclude();
        }
        if (phase === 'race' && mode !== 'solo' && t - snapshotAt >= timing.snapshot) { snapshotAt = t; snapshot(); }
        // A lost finish would cost the race: repeat it until the results arrive.
        const mine = racer(mySlot);
        if (phase === 'race' && mode === 'guest' && mine?.finished && t - finAt >= timing.refin) {
          finAt = t;
          send({ k: 'fin', r: race.id, slot: mySlot, ms: mine.ms, falls: mine.falls });
        }
        playRemoteEvents(c);
      }
      if (mode === 'host' && t - lobbyAt >= timing.lobby) publishLobby();
      if (mode === 'guest') {
        if (!hostAt && t - helloAt >= timing.hello) hello();
        else if (hostAt && t - hostAt > timing.hostSilent) loseHost();
      }
    }

    function playRemoteEvents(c) {
      const t = c - timing.lag / 1000;
      for (const [slot, remote] of remotes) for (const sample of remote.buffer) {
        if (sample.t > t || sample.ev <= remote.ev) continue;
        remote.ev = sample.ev;
        const name = sample.st === 'bubble' ? 'splash' : sample.st === 'tumble' ? 'bonk' : 'bounce';
        emit('racer', { slot, name, self: false });
      }
    }

    // ------------------------------------------------------------ incoming

    function hello() {
      helloAt = now();
      if (hostId) send({ k: 'hello', hat: look.hat, team: look.team }, hostId);
    }

    function loseHost() {
      if (mode !== 'guest') return;
      mode = 'solo';
      outdated = false;
      hostGone = true;
      hostId = null;
      clearOutbox();
      // Finish the race here: the others are gone, the clock carries on.
      for (const r of racers) if (r.slot !== mySlot && !r.finished) r.left = true;
      remotes.clear();
      if (phase === 'race' && (mySlot === null || racer(mySlot)?.finished)) conclude();
      else if (phase === 'race') closeAt = courseTime() * 1000 + timing.cap;
      emit('hostgone', null);
    }

    function samples(msg, payload, allowed) {
      if (!race || payload.r !== race.id || !Array.isArray(payload.p) || payload.p.length > FIELD || !within(payload.t, -10, 600)) return;
      for (const row of payload.p) {
        const sample = unpack(row), r = sample && racer(sample.slot), remote = sample && remotes.get(sample.slot);
        if (!r || !remote || !allowed(r) || payload.t <= remote.t) continue;
        remote.t = payload.t;
        remote.buffer.push({ ...sample, t: payload.t });
        if (remote.buffer.length > 20) remote.buffer.shift();
        r.maxCp = Math.max(r.maxCp, sample.cp);
      }
    }
    const validFin = p => race && p.r === race.id && Number.isInteger(p.slot) && within(p.ms, 15000, timing.cap + 60000)
      && Number.isInteger(p.falls) && within(p.falls, 0, 999) && p.ms <= courseTime() * 1000 + 2000;

    function chatter(from, p) {
      const r = racers.find(x => x.peerId === from) || (mode === 'host' ? null : { name: '观众', slot: null });
      const name = r?.name || roster.get(from)?.name;
      if (!name) return;
      if (p.k === 'emote' && EMOTES.includes(p.id)) emit('emote', { slot: r?.slot ?? null, name, id: p.id });
      else if (p.k === 'chat' && cleanText(p.text)) emit('chat', { slot: r?.slot ?? null, name, text: cleanText(p.text) });
    }

    function fromGuest(msg, p) {
      const from = msg.from;
      if (msg.isHost || !ctx.peers.some(x => x.peerId === from)) return;
      if (p.k === 'hello') {
        const next = { name: nameOf(msg.name, '客人'), shirt: shirtOf(msg.shirt), hat: hatOf(p.hat), team: teamOf(p.team) };
        const old = roster.get(from);
        if (!old && roster.size >= 32) return;
        roster.set(from, next);
        if (!old || JSON.stringify(old) !== JSON.stringify(next) || now() - lobbyAt > 500) publishLobby();
      } else if (p.k === 'bye') {
        leave(from);
      } else if (p.k === 'hit') {
        struck(from, false, p);
      } else if (p.k === 's') {
        samples(msg, p, r => r.peerId === from && !r.ai);
      } else if (p.k === 'fin') {
        const r = validFin(p) && racer(p.slot);
        // No bell without having been seen past the last deck.
        if (r && !r.ai && r.peerId === from && r.maxCp >= 4 && phase === 'race') finish(p.slot, p.ms, p.falls);
      } else chatter(from, p);
    }

    function fromPeer(msg, p) {
      const fromHost = msg.isHost === true && msg.from === hostId;
      if (p.k === 's') return samples(msg, p, r => (r.ai || r.slot === 0 ? fromHost : r.peerId === msg.from));
      if (p.k === 'emote' || p.k === 'chat') return chatter(msg.from, p);
      if (p.k === 'hit') return struck(msg.from, fromHost, p);
      if (p.k === 'fin') {
        const r = validFin(p) && racer(p.slot);
        if (r && phase === 'race' && (r.ai || r.slot === 0 ? fromHost : r.peerId === msg.from)) finish(p.slot, p.ms, p.falls);
        return;
      }
      if (!fromHost) return;
      if (p.k === 'bye') return loseHost();
      if (!Number.isFinite(p.seq) || p.seq <= lastSeq) return;
      lastSeq = p.seq;
      hostAt = now();
      // An older host sends no id: that is the classic track. An unknown one means this house is behind.
      const id = p.track === undefined ? 'classic' : p.track;
      if (!Courses.has(id)) {
        if (p.k === 'bye') return;
        outdated = true;
        phase = 'lobby';
        race = results = null;
        racers = [];
        mySlot = null;
        sims.clear();
        remotes.clear();
        emit('outdated', null);
        emit('lobby', racers);
        return;
      }
      outdated = false;
      if (p.k !== 'res') useTrack(id);
      const list = p.k === 'res' ? null : readRows(p.racers);
      const running = () => typeof p.r === 'string' && Number.isFinite(p.seed) && Number.isFinite(p.startAt);
      const slotIn = () => list.find(r => r.peerId === selfId())?.slot ?? null;
      if (p.k === 'start') {
        if (list && running()) begin({ id: p.r, seed: p.seed, startAt: p.startAt }, list, slotIn());
      } else if (p.k === 'res') {
        if (race && p.r === race.id && phase === 'race') result(p);
      } else if (p.k === 'lobby' && list) {
        remoteAi = !!p.fillAi;
        if (p.phase === 'lobby') {
          phase = 'lobby';
          race = results = null;
          racers = list;
          mySlot = slotIn();
          sims.clear();
          remotes.clear();
        } else if (running()) {
          // A late joiner, or a missed start: take the running race from the heartbeat.
          if (race?.id !== p.r) begin({ id: p.r, seed: p.seed, startAt: p.startAt }, list, p.phase === 'race' ? slotIn() : null);
          if (p.phase === 'results' && phase === 'race') result(p);
        }
        emit('lobby', racers);
      }
    }

    function result(p) {
      if (!Array.isArray(p.order) || p.order.length > FIELD) return;
      const order = p.order.filter(row => Array.isArray(row) && racer(row[0]) && within(row[1], 0, 1e7) && within(row[2], 0, 999))
        .map(row => [row[0], row[1], row[2]]);
      for (const [slot, ms, falls] of order) if (ms) Object.assign(racer(slot), { finished: true, ms, falls });
      show({ order, teams: { boys: Number(p.teams?.boys) || 0, girls: Number(p.teams?.girls) || 0 } });
    }

    function leave(peerId) {
      roster.delete(peerId);
      if (phase === 'lobby') return publishLobby();
      const r = racers.find(x => x.peerId === peerId && !x.ai);
      if (!r || r.left) return;
      r.left = true;
      emit('left', { slot: r.slot, name: r.name });
      if (phase === 'race' && racers.every(x => x.finished || x.left)) conclude();
    }

    function reset(nextMode) {
      mode = nextMode;
      phase = 'lobby';
      race = results = null;
      racers = [];
      mySlot = null;
      sims.clear();
      remotes.clear();
      roster.clear();
      clearOutbox();
      lastSeq = hostAt = 0;
      outdated = false;
      helloAt = -Infinity;
    }

    function applyContext(net) {
      if (net && Number.isFinite(net.clockOffset)) offset = net.clockOffset;
      ctx = net || null;
      if (!online()) {
        if (mode === 'guest') loseHost();
        else mode = 'solo';
        roster.clear();
        return;
      }
      if (choseSolo) return;
      const next = ctx.isHost ? 'host' : 'guest';
      if (next !== mode || (next === 'guest' && ctx.hostId !== hostId)) {
        reset(next);
        hostGone = false;
        hostId = next === 'guest' ? ctx.hostId : null;
        if (next === 'host') publishLobby();
        else hello();
      } else if (mode === 'host') {
        const here = new Set(ctx.peers.map(p => p.peerId));
        for (const id of new Set([...roster.keys(), ...racers.filter(r => !r.ai && r.slot !== 0).map(r => r.peerId)]))
          if (!here.has(id)) leave(id);
        publishLobby();
      }
    }

    // Feed every message from the parent window here (after checking event.source).
    function receive(data) {
      if (disposed || !data || data.v !== 1) return;
      if (data.type === 'init' && data.game === GAME) {
        selfName = nameOf(data.selfName, selfName);
        selfShirt = shirtOf(data.selfShirt);
        applyContext(data.net);
        if (mode === 'solo' && phase === 'lobby') { racers = field(); mySlot = 0; }
        emit('init', { muted: !!data.muted, reducedMotion: !!data.reducedMotion });
      } else if (data.type === 'net_ctx') {
        applyContext(data.net);
      } else if (data.type === 'table_recv') {
        const msg = data.msg, p = msg?.payload;
        if (!p || msg.game !== GAME || !online() || msg.from === selfId()) return;
        if (mode === 'host') fromGuest(msg, p);
        else if (mode === 'guest') fromPeer(msg, p);
      }
    }

    // ------------------------------------------------------------ what to draw

    // Everyone on the course: own and AI racers as simulated, the rest 260 ms in the past.
    // Pass the same array every frame: its records are reused.
    function positions(out = []) {
      const t = courseTime() - timing.lag / 1000;
      let n = 0;
      for (const r of racers) {
        if (r.left) continue;
        const sim = sims.get(r.slot), remote = remotes.get(r.slot);
        const at = sim ? sim.s : remote && interpolate(remote.buffer, t, timing.extrapolate / 1000);
        if (!at) continue;
        const p = out[n] || (out[n] = {});
        n++;
        p.slot = r.slot; p.x = at.x; p.y = at.y; p.z = at.z; p.yaw = at.yaw; p.st = at.st; p.cp = at.cp;
        p.posture = at.posture; p.punching = sim ? at.punchT > 0 : at.punching;
      }
      out.length = n;
      return out;
    }

    // ---- personal best ghost, for solo runs without AI
    const ghostRun = () => mode === 'solo' && !hostGone && racers.length === 1;
    function readGhost() {
      try {
        const g = JSON.parse(storage?.getItem(ghostKey(trackId)));
        return g && Number.isFinite(g.ms) && Array.isArray(g.path) ? g : null;
      } catch { return null; }
    }
    function saveGhost(ms) {
      if (!ghostRun() || (ghostBest && ghostBest.ms <= ms)) return;
      ghostBest = { ms, path: trace };
      try { storage?.setItem(ghostKey(trackId), JSON.stringify(ghostBest)); } catch { /* the best still lasts this visit */ }
    }
    // ---- personal bests, per track, from any race
    function readPbs() {
      const out = {};
      let saved = null, old = null;
      try { saved = JSON.parse(storage?.getItem(PB_KEY)); } catch { /* start afresh */ }
      for (const id of Courses.ids) if (Number.isFinite(saved?.[id]) && saved[id] > 0) out[id] = saved[id];
      // A classic best from before records were kept still counts.
      try { old = JSON.parse(storage?.getItem(GHOST_KEY))?.ms; } catch { /* no ghost */ }
      if (Number.isFinite(old) && old > 0 && !(out.classic <= old)) out.classic = old;
      return out;
    }
    function savePb(ms) {
      if (pbs[trackId] <= ms) return;
      pbs = { ...pbs, [trackId]: ms };
      try { storage?.setItem(PB_KEY, JSON.stringify(pbs)); } catch { /* lasts this visit */ }
    }
    function ghost(t = courseTime()) {
      if (!ghostRun() || !ghostBest?.path.length || t < 0) return null;
      const i = Math.min(Math.floor(t * 10), ghostBest.path.length - 1), a = ghostBest.path[i];
      const b = ghostBest.path[i + 1] || a, u = Math.min(1, t * 10 - i);
      return { x: a[0] + (b[0] - a[0]) * u, y: a[1] + (b[1] - a[1]) * u, z: a[2] + (b[2] - a[2]) * u, yaw: a[3] };
    }

    function say(kind, body) {
      const t = now();
      if (disposed || t - (talked.get(kind) ?? -Infinity) < timing.talk) return false;
      talked.set(kind, t);
      emit(kind, { slot: mySlot, name: selfName, ...body });
      send({ k: kind, ...body });
      return true;
    }

    function dispose() {
      disposed = true;
      if (ticker !== null) cancel(ticker);
      if (drain !== null) cancel(drain);
      ticker = drain = null;
      clearOutbox();
    }

    ticker = later(tick, timing.tick);
    return Object.freeze({
      receive, update, start, positions, ghost, dispose, courseTime,
      // Panic-button stops and burst melons, for drawing and for bots.
      world: () => world,
      // This player's own racer (read it, never write it), for the camera and HUD.
      self: () => sims.get(mySlot)?.s ?? null,
      ready: () => toParent('ready'),
      view: () => ({
        mode, phase, online: online(), hostGone, mySlot, spectating: phase === 'race' && mySlot === null,
        racers: racers.map(r => ({ ...r, me: r.slot === mySlot })), results, seed: race?.seed ?? null,
        courseTime: courseTime(), fillAi: mode === 'guest' ? remoteAi : wantAi, hat: look.hat, team: look.team,
        canStart: authority() && phase !== 'race', ghostBest: ghostBest?.ms ?? null,
        track: trackId, outdated, pbs: { ...pbs },
      }),
      setFillAi(on) {
        if (!authority() || phase === 'race') return false;
        wantAi = !!on;
        phase = 'lobby';
        race = results = null;
        if (mode === 'host') publishLobby();
        else { racers = field(); mySlot = 0; emit('lobby', racers); }
        return true;
      },
      // The course being raced or previewed.
      course: () => C,
      setTrack(id) {
        if (!authority() || phase === 'race' || !Courses.has(id)) return false;
        phase = 'lobby';
        race = results = null;
        sims.clear();
        remotes.clear();
        useTrack(id);
        if (mode === 'host') publishLobby();
        else { racers = field(); mySlot = 0; emit('lobby', racers); }
        return true;
      },
      // Back to the lobby after a race (solo or host).
      toLobby() {
        if (!authority() || phase !== 'results') return false;
        phase = 'lobby';
        race = results = null;
        mySlot = 0;
        sims.clear();
        remotes.clear();
        if (mode === 'host') publishLobby();
        else { racers = field(); emit('lobby', racers); }
        return true;
      },
      setLook({ hat = look.hat, team = look.team } = {}) {
        if (phase === 'race') return false;
        look = { hat: hatOf(hat), team: teamOf(team) };
        if (mode === 'guest') hello();
        else if (phase === 'lobby') publishLobby();
        return true;
      },
      startSolo() {
        if (mode === 'guest' && hostId) send({ k: 'bye' }, hostId);
        else if (mode === 'host') send({ k: 'bye' });
        reset('solo');
        choseSolo = true;
        hostId = null;
        return start();
      },
      emote: id => EMOTES.includes(id) && say('emote', { id }),
      chat: text => !!cleanText(text) && say('chat', { text: cleanText(text) }),
      exit() {
        if (disposed) return;
        if (mode === 'guest' && hostId) send({ k: 'bye' }, hostId);
        else if (mode === 'host') send({ k: 'bye' });
        toParent('exit');
        dispose();
      },
    });
  }

  globalThis.DashNet = Object.freeze({ GAME, HATS, TEAMS, EMOTES, TIMING, SEND_MAX, SEND_WINDOW, create, interpolate, pack, unpack });
})();
