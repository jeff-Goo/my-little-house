/* Online 砂城 over the house's table channel. The host runs the real match (bots fill the empty seats); a guest
   predicts its own movement and draws everyone else 90 ms in the past from 20 Hz snapshots. Every payload is
   { k, d } with d in base64url. No DOM: the page gives it `post(payload, to)`, a clock and a few callbacks. */
(() => {
  'use strict';
  const Map3 = globalThis.ArenaMap, Sim = globalThis.ArenaSim, Maps = globalThis.ArenaMaps;
  const { MOVE: M, WEAPONS, NADES, RAD } = globalThis.ArenaTune;
  const WIDS = Object.freeze(Object.keys(WEAPONS)), ZONES = Object.freeze(['', 'head', 'chest', 'stomach', 'leg', 'arm', 'back']);
  const PHASES = Object.freeze(['freeze', 'live', 'planted', 'end', 'over']);
  const BOMB = Object.freeze(['none', 'carried', 'dropped', 'planted', 'defused', 'exploded']);
  const BOT_NAMES = Object.freeze(['你', '阿蓝', '小舟', '北斗', '青柠', '赤羽', '砂狐', '铜铃', '夜莺', '老骆']);
  // Events a guest must not miss: numbered, and repeated until acknowledged.
  const RELIABLE = new Set(['round', 'live', 'swap', 'planting', 'planted', 'defusing', 'defused', 'explode', 'boom', 'bomb_warning',
    'bomb_dropped', 'bomb_taken', 'death', 'round_end', 'match_end', 'blind', 'hurt', 'buy', 'throw', 'reload', 'stab', 'chat']);
  const NET = Object.freeze({
    snapshot: .05, sendMax: 39, window: 2.08,   // the relay allows 40 per 2 s; 80 ms of jitter must still fit
    interp: .09, extrapolate: .12, ease: .12, snap: 1.5, rewind: .7, tolerance: .35, speed: 1.3,
    lobby: 1, hello: 1, drop: 5, hostLost: 12, payload: 920, chat: 48, humans: 7,
  });
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const RUN = Math.max(...Object.values(WEAPONS).map(w => w.speed));

  // ------------------------------------------------------------ bytes <-> base64url
  const ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  function toB64(bytes) {
    let out = '';
    for (let i = 0; i < bytes.length; i += 3) {
      const left = bytes.length - i, v = bytes[i] << 16 | (bytes[i + 1] || 0) << 8 | (bytes[i + 2] || 0);
      out += ABC[v >> 18] + ABC[v >> 12 & 63] + (left > 1 ? ABC[v >> 6 & 63] : '') + (left > 2 ? ABC[v & 63] : '');
    }
    return out;
  }
  function fromB64(text) {
    if (typeof text !== 'string' || text.length > 2048 || !/^[A-Za-z0-9_-]*$/.test(text)) return null;
    const out = [];
    let v = 0, bits = 0;
    for (const c of text) {
      v = (v << 6 | ABC.indexOf(c)) & 0xffffff;
      bits += 6;
      if (bits >= 8) { bits -= 8; out.push(v >> bits & 255); }
    }
    return out;
  }
  const utf8 = text => {
    const s = encodeURIComponent(String(text).toWellFormed?.() ?? String(text)), out = [];
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '%') { out.push(parseInt(s.slice(i + 1, i + 3), 16)); i += 2; } else out.push(s.charCodeAt(i));
    }
    return out;
  };
  const text8 = bytes => decodeURIComponent(bytes.map(b => '%' + b.toString(16).padStart(2, '0')).join(''));
  const packJson = value => toB64(utf8(JSON.stringify(value)));
  const unpackJson = d => {
    try { const b = fromB64(d); return b ? JSON.parse(text8(b)) : null; } catch { return null; }
  };
  function writer() {
    const b = [];
    const w = {
      b,
      u8: v => { b.push(clamp(Math.round(v) || 0, 0, 255)); return w; },
      i8: v => { b.push(clamp(Math.round(v) || 0, -127, 127) & 255); return w; },
      u16: v => { const n = clamp(Math.round(v) || 0, 0, 65535); b.push(n >> 8, n & 255); return w; },
      i16: v => w.u16((clamp(Math.round(v) || 0, -32767, 32767) + 65536) % 65536),
      u32: v => { const n = Math.round(v) >>> 0; b.push(n >>> 24, n >> 16 & 255, n >> 8 & 255, n & 255); return w; },
      bytes: list => { for (const v of list) b.push(v); return w; },
      // Positions: 2 mm steps across the map.
      pos: (x, y, z) => w.u16((x - Map3.X0) * 500).u16((z - Map3.Z0) * 500).u16((y + 2) * 1000),
      yaw: v => w.u16((((v / (Math.PI * 2)) % 1) + 1) % 1 * 65535),
    };
    return w;
  }
  // Reading past the end throws, so a truncated or forged packet is dropped whole.
  function reader(b) {
    let at = 0;
    const next = () => { if (at >= b.length) throw new RangeError('short packet'); return b[at++]; };
    const r = {
      u8: next,
      i8: () => next() << 24 >> 24,
      u16: () => next() << 8 | next(),
      i16: () => r.u16() << 16 >> 16,
      u32: () => (r.u16() * 65536 + r.u16()),
      bytes: n => Array.from({ length: n }, next),
      pos: () => { const x = r.u16() / 500 + Map3.X0, z = r.u16() / 500 + Map3.Z0, y = r.u16() / 1000 - 2; return { x, y, z }; },
      yaw: () => r.u16() / 65535 * Math.PI * 2,
    };
    return r;
  }
  // Sequence numbers wrap at 65536.
  const newer = (a, b) => a !== b && ((a - b) & 0xffff) < 0x8000;

  const cleanText = v => (typeof v === 'string' ? Array.from(v.slice(0, 200)
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b\u200c\u200e\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, ' ')
    .replace(/\s+/g, ' ').trim()).slice(0, NET.chat).join('') : '');
  const cleanName = v => Array.from(cleanText(v)).slice(0, 12).join('') || '朋友';
  const sideOf = v => (v === 'CT' || v === 'T' ? v : 'auto');
  const skinOf = v => (v === 1 || v === 2 ? v : 0);

  function create(options = {}) {
    const post = options.post || (() => {}), now = options.now || (() => performance.now() / 1000), on = options.on || {};
    let ctx = null, role = 'solo', disposed = false;
    const settings = { map: Maps.DEFAULT, mode: 'defuse', tier: 'veteran', backfill: true };
    const self = { name: '我', side: 'auto', skin: 0, ready: false };
    let phase = 'lobby', match = null, me = null, matchId = 0, skipped = null, running = false;
    const members = new Map();                  // host: peerId -> member
    let roster = [], hostId = null, hostAt = 0, helloAt = -9, lobbyAt = -9, closed = false;
    const sent = [], urgent = [];
    let snapshotAt = 0, snapN = 0, inputSeq = 0;
    // host
    let events = [], eventSeq = 0, transient = [], transientSeq = 0, statusSeen = [], history = null;
    // guest
    let offset = null, lastSnap = -1, lastEvent = 0, lastTransient = -1, claims = [], claimSeq = 0, commands = [], commandSeq = 0,
      buffers = [], ghosts = [], correction = null, fixSeen = 0, held = false, altHeld = false, cook = null, shown = 0;

    const online = () => !!ctx?.online;
    const selfId = () => (online() ? ctx.self.peerId : null);

    // ------------------------------------------------------------ one outbox under the relay's limit
    function room() {
      const t = now();
      while (sent.length && t - sent[0] >= NET.window) sent.shift();
      return sent.length < NET.sendMax;
    }
    function transmit(payload, to) {
      if (!online() || !ctx.peers.length) return false;
      sent.push(now());
      post(payload, to);
      return true;
    }
    function flush() {
      while (urgent.length && room()) transmit(...urgent.shift());
    }
    function queue(payload, to) {
      // A newer lobby for the same reader replaces the waiting one.
      const at = urgent.findIndex(([p, t]) => p.k === payload.k && t === to && (p.k === 'l' || p.k === 'h'));
      if (at >= 0) urgent[at] = [payload, to];
      else if (urgent.length < 12) urgent.push([payload, to]);
      flush();
    }

    // ------------------------------------------------------------ lobby
    function state() {
      const list = role === 'host' || role === 'solo'
        ? [{ peerId: selfId() || '', name: self.name, side: self.side, skin: self.skin, ready: true, host: true, seat: me?.id ?? -1 },
          ...[...members.values()].map(m => ({ peerId: m.peerId, name: m.name, side: m.side, skin: m.skin, ready: m.ready, host: false, seat: m.seat }))]
        : roster;
      return { role, self: selfId() || '', settings: { ...settings }, roster: list, phase, running, unknownMap: !Maps.playable(settings.map), closed };
    }
    const changed = () => on.lobby?.(state());

    function lobbyPayload() {
      return { k: 'l', d: packJson({ map: settings.map, mode: settings.mode, tier: settings.tier, backfill: settings.backfill, phase,
        id: matchId, side: match ? match.sides[0] : null,
        list: state().roster.map(r => [r.peerId, r.name, r.side, r.skin, r.ready ? 1 : 0, r.host ? 1 : 0, r.seat]) }) };
    }
    function publish(to) {
      if (role !== 'host') return;
      if (to === undefined) lobbyAt = now();
      queue(lobbyPayload(), to);
    }
    function setSettings(next) {
      if (role === 'guest') return;
      if (next.map !== undefined && Maps.playable(next.map)) settings.map = next.map;
      if (['defuse', 'tdm', 'range'].includes(next.mode)) settings.mode = next.mode;
      if (['rookie', 'veteran', 'elite'].includes(next.tier)) settings.tier = next.tier;
      if (next.backfill !== undefined) settings.backfill = !!next.backfill;
      publish();
      changed();
    }
    function setSelf(next) {
      if (next.name !== undefined) self.name = cleanName(next.name);
      if (next.side !== undefined) self.side = sideOf(next.side);
      if (next.skin !== undefined) self.skin = skinOf(next.skin);
      if (next.ready !== undefined) self.ready = !!next.ready;
      if (role === 'guest') hello(); else publish();
      changed();
    }
    function hello() {
      if (role !== 'guest' || !hostId) return;
      helloAt = now();
      queue({ k: 'h', d: packJson({ side: self.side, skin: self.skin, ready: self.ready ? 1 : 0, away: skipped === null ? 0 : 1 }) }, hostId);
    }

    function setContext(next) {
      const was = role;
      ctx = next && next.online && next.self?.peerId ? next : null;
      role = !ctx ? 'solo' : ctx.isHost ? 'host' : 'guest';
      if (ctx) self.name = cleanName(ctx.self.name);
      if (role === 'guest') hostId = ctx.hostId;
      if (role !== was) {
        members.clear(); roster = []; urgent.length = 0; closed = false;
        if (role === 'guest') { hostAt = now(); hello(); }
        else if (was === 'guest' && match) loseHost();
      }
      // A friend who is gone from the room is gone from the table.
      if (role === 'host') for (const [id] of members) if (!ctx.peers.some(p => p.peerId === id)) remove(id);
      if (role === 'host') publish();
      changed();
    }

    // ------------------------------------------------------------ host: seats
    const humansOn = team => match.actors.filter(a => a.team === team && (a.human || [...members.values()].some(m => m.seat === a.id))).length;
    function seatFor(member) {
      const want = member.side === 'auto' ? (humansOn(0) <= humansOn(1) ? 0 : 1) : member.side === match.sides[0] ? 0 : 1;
      const taken = new Set([...members.values()].map(m => m.seat));
      for (const team of [want, 1 - want]) {
        const free = match.actors.filter(a => a.team === team && !a.human && !taken.has(a.id));
        const pick = free.find(a => !a.absent) || free[0];
        if (pick) return pick.id;
      }
      return -1;
    }
    function claimSeat(member) {
      const a = match.actors[member.seat];
      Object.assign(a, { human: true, remote: true, absent: false, name: member.name, skin: member.skin, held: false, altHeld: false });
      a.input = { f: false, b: false, l: false, r: false, walk: false, crouch: false, jump: false, use: false };
      Object.assign(member, { pending: false, fix: (member.fix + 1) & 0xffff, input: -1, mt: null, ran: 0, since: now(), walked: 0 });
    }
    // A friend leaves or falls silent: the bot picks the body up where it stands.
    function release(member) {
      const a = match?.actors[member.seat];
      if (a && a.remote) {
        Object.assign(a, { human: false, remote: false, name: BOT_NAMES[a.id], plant: 0, defuse: 0 });
        a.input.use = false;
      }
      member.pending = false;
      member.seat = -1;
    }
    function remove(peerId) {
      const member = members.get(peerId);
      if (!member) return;
      release(member);
      members.delete(peerId);
      publish();
      changed();
    }

    function hostStart(seed = (Date.now() & 0x7fffff) + 1) {
      if (role === 'guest' || !Maps.playable(settings.map) || settings.mode === 'range') return null;
      const side = self.side === 'auto' ? undefined : self.side;
      match = globalThis.ArenaMatch.create({ mode: settings.mode, seed, side, tier: settings.tier });
      me = match.actors[0];
      me.skin = self.skin;
      if (role === 'host') me.name = self.name;
      matchId = (matchId + 1) & 0xffff;
      for (const member of members.values()) member.seat = -1;
      for (const member of members.values()) member.seat = seatFor(member);
      // Without backfill the empty chairs stay empty, unless that would leave a whole team with nobody.
      const manned = team => team === 0 || [...members.values()].some(m => m.seat >= 5);
      if (!settings.backfill && manned(0) && manned(1)) {
        const taken = new Set([...members.values()].map(m => m.seat));
        for (const a of match.actors) if (a !== me && !taken.has(a.id)) { a.absent = true; a.alive = false; }
      }
      for (const member of members.values()) if (member.seat >= 0) claimSeat(member);
      events = []; transient = []; statusSeen = []; history = match.actors.map(() => []);
      const brain = globalThis.ArenaBots.create(match, { seed: seed + 17 }), hear = brain.hear;
      brain.hear = e => { hear(e); record(e); };
      phase = 'match';
      match.start();
      publish();
      changed();
      return match;
    }
    function endMatch() {
      if (role === 'guest') {
        // Back to the lobby while the others play on: the bot takes over until we ask to rejoin.
        if (match) skipped = matchId;
        match = me = null;
        phase = 'lobby';
        hello();
        return;
      }
      for (const member of members.values()) { member.pending = false; member.seat = -1; }
      match = me = null;
      phase = 'lobby';
      publish();
      changed();
    }

    // ------------------------------------------------------------ host: what happened
    const actorRef = value => (value && typeof value === 'object' && match.actors[value.id] === value ? ['@', value.id] : value);
    const round2 = v => (typeof v === 'number' ? Math.round(v * 100) / 100 : v);
    function record(e) {
      if (role !== 'host' || !members.size) return;
      if (e.type === 'round') for (const member of members.values()) {
        // Fresh bodies: anything a guest sends from before this is stale. Late joiners take their seat now.
        if (member.pending && member.seat >= 0) claimSeat(member); else member.fix = (member.fix + 1) & 0xffff;
      }
      if (e.type === 'spawn') for (const member of members.values()) if (member.seat === e.by.id) {
        if (member.pending) claimSeat(member); else member.fix = (member.fix + 1) & 0xffff;
      }
      if (e.type === 'shot' || e.type === 'step') {
        const w = writer();
        w.u8(e.type === 'shot' ? 0 : 1).u8(e.by.id);
        if (e.type === 'shot') w.u8(WIDS.indexOf(e.weapon)).pos(e.end[0], e.end[1], e.end[2]).u8(e.hit ? e.hit.target.id : 255)
          .u8(e.hit ? Math.max(0, ZONES.indexOf(e.hit.zone)) : 0).u8((e.wall ? 1 : 0) | (e.smoked ? 2 : 0) | (e.blind ? 4 : 0));
        transient.push({ seq: (transientSeq = (transientSeq + 1) & 0xffff), bytes: w.b, sends: 0 });
        if (transient.length > 40) transient.shift();
        return;
      }
      if (!RELIABLE.has(e.type)) return;
      // Only a friend cares about their own wounds and purchases.
      if ((e.type === 'hurt' && !e.target.remote) || (e.type === 'buy' && !e.by.remote)) return;
      const out = {};
      for (const [key, value] of Object.entries(e)) {
        if (key === 'wall' || key === 'origin' || key === 'dir' || key === 'end') continue;
        out[key] = key === 'hit' ? (value ? { target: actorRef(value.target), zone: value.zone } : null)
          : Array.isArray(value) ? value : round2(actorRef(value));
      }
      if (e.type === 'boom' && e.kind === 'smoke') {
        const cloud = match.world.smokes[match.world.smokes.length - 1];
        if (cloud) {
          const w = writer();
          for (const s of cloud.spheres) w.u16((s.x - Map3.X0) * 500).u16((s.z - Map3.Z0) * 500).u8((s.y + 2) * 20).u8(s.r * 100);
          out.cloud = toB64(w.b);
        }
      }
      if (e.type === 'death' && e.target.remote) {
        out.report = [e.target.dealt, e.target.taken].map(book => Object.entries(book).map(([id, hp]) => [+id, Math.round(hp)]));
      }
      push(out);
    }
    function push(out) {
      if (JSON.stringify(out).length > 300) delete out.report;
      eventSeq = (eventSeq + 1) & 0xffff;
      events.push({ seq: eventSeq, json: JSON.stringify([eventSeq, out]) });
      if (events.length > 200) events.shift();
    }

    // Call after every match tick: positions to rewind to, and guests' footsteps for the bots' ears.
    function hostTick() {
      if (!match || !history) return;
      for (const a of match.actors) {
        const list = history[a.id];
        list.push({ t: match.t, x: a.x, y: a.y, z: a.z, crouch: a.crouch, yaw: a.yaw, alive: a.alive });
        if (list.length > 64) list.shift();
      }
    }
    function past(a, t) {
      const list = history[a.id];
      for (let i = list.length - 1; i >= 0; i--) {
        if (list[i].t > t) continue;
        const p = list[i], q = list[i + 1];
        if (!q) return p;
        const u = (t - p.t) / (q.t - p.t || 1);
        return { ...p, x: p.x + (q.x - p.x) * u, y: p.y + (q.y - p.y) * u, z: p.z + (q.z - p.z) * u };
      }
      return list[0] || a;
    }

    // ------------------------------------------------------------ host: what a guest sent
    function move(member, a, packet) {
      if (packet.fixSeen !== member.fix || !a.alive) return;
      const t = now();
      if (member.mt === null) { member.mt = packet.mt; member.since = t; member.ran = 0; }
      let dt = clamp(packet.mt - member.mt, 0, 1);
      // A guest's clock cannot run ahead of ours to buy extra distance.
      member.ran += dt;
      if (member.ran > t - member.since + .5) { member.ran -= dt; dt = 0; }
      member.mt = packet.mt;
      const { x, z, y } = packet, step = Math.hypot(x - a.x, z - a.z);
      const frozen = match.phase === 'freeze';
      const allowed = frozen ? .3 : NET.speed * RUN * dt + .2;
      if (step > allowed || Map3.floorY(x, z) === null || Map3.blocked(x, z, y + .05, M.radius * .8, 1, M.stepUp)
        || y > (Map3.floorY(x, z) ?? 0) + 3.2) {
        member.fix = (member.fix + 1) & 0xffff;
        member.rejected = (member.rejected || 0) + 1;
        a.vx = a.vz = 0;
        return;
      }
      a.px = a.x; a.py = a.y; a.pz = a.z;
      Object.assign(a, { x, y, z, vx: packet.vx, vz: packet.vz, yaw: packet.yaw, pitch: packet.pitch, crouch: packet.crouch, onGround: packet.onGround });
      Object.assign(a.input, { use: packet.use, walk: packet.walk });
      if (packet.onGround && !packet.walk && !packet.crouch) {
        member.walked += step;
        if (member.walked > 2.1) { member.walked = 0; match.emit({ type: 'step', by: a }); }
      }
    }

    // One claimed shot, judged against where the target was when the shooter saw it.
    function judge(member, a, c) {
      const t = match.t, w = WEAPONS[c.weapon], reject = why => { member.refused = why; return false; };
      if (!w || w.kind === 'nade') return reject('weapon');
      if (match.phase === 'freeze' || match.phase === 'over') return reject('phase');
      if (c.t > t + .1 || c.viewT > c.t + .05 || t - c.viewT > NET.rewind) return reject('time');
      // Trades count: the shot had to be fired while the shooter still stood.
      if (!a.alive && !(a.deadAt && c.t <= a.deadAt)) return reject('dead');
      if (a.alive && a.primary !== c.weapon && a.pistol !== c.weapon && c.weapon !== 'knife') return reject('unowned');
      const interval = c.weapon === 'knife' && c.heavy ? w.heavyInterval : w.interval;
      if (c.t - (member.shotAt ?? -9) < interval * .85) return reject('rate');
      const ammo = a.inv[c.weapon];
      if (w.kind === 'gun') {
        if (a.reload && c.t >= a.reload.lands) Sim.update(match.world, a, t, false, 1);
        if (!(ammo.mag > 0)) return reject('ammo');
      }
      const eye = [a.x, a.y + Sim.eyeHeight(a), a.z], was = past(a, c.t);
      const near = p => Math.hypot(c.origin[0] - p.x, c.origin[2] - p.z) < 1 && Math.abs(c.origin[1] - (p.y + Sim.eyeHeight(a))) < 1;
      if (!near(a) && !near(was) && Math.hypot(c.origin[0] - eye[0], c.origin[2] - eye[2]) > 1) return reject('origin');
      const length = Math.hypot(...c.dir);
      if (!(length > .5 && length < 1.5)) return reject('aim');
      const d = c.dir.map(v => v / length), o = c.origin;
      member.shotAt = c.t;
      if (w.kind === 'gun') { if (a.reload) a.reload = null; ammo.mag--; }
      a.shieldUntil = 0;

      const target = c.target < 10 ? match.actors[c.target] : null;
      let hit = null, through = 1, thin = false;
      if (target && target.team !== a.team && target.shieldUntil <= t) {
        const then = past(target, c.viewT);
        if (then.alive && target.alive) {
          const body = { x: then.x, y: then.y, z: then.z, crouch: then.crouch, yaw: then.yaw };
          const found = Sim.hitBody(o, d, body);
          const head = c.zone === 'head';
          const aim = [body.x, head ? Sim.headCentre(body) : body.y + 1.15 - body.crouch * .3, body.z];
          const along = (aim[0] - o[0]) * d[0] + (aim[1] - o[1]) * d[1] + (aim[2] - o[2]) * d[2];
          const miss = Math.hypot(o[0] + d[0] * along - aim[0], o[1] + d[1] * along - aim[1], o[2] + d[2] * along - aim[2]);
          const close = along > 0 && miss <= (head ? .16 : .23) + NET.tolerance;
          const reach = found ? found.t : close ? along : null;
          if (reach !== null && c.weapon === 'knife') {
            if (reach <= w.reach + .6) hit = { target, zone: c.zone === 'back' ? 'back' : 'chest', t: reach,
              hp: (c.heavy ? w.heavy : w.slash) * (c.zone === 'back' ? w.back : 1) };
          } else if (reach !== null) {
            let wall = Map3.raycast(o[0], o[1], o[2], d[0], d[1], d[2], reach);
            if (wall && wall.box.kind === 'crate' && wall.exit - wall.t <= .6) {
              thin = true; through = .55;
              wall = Map3.raycast(o[0], o[1], o[2], d[0], d[1], d[2], reach, wall.box);
            }
            if (!wall) {
              // Grant the claimed zone only as far as the ray agrees with it.
              const zone = found ? found.zone : head ? 'head' : 'chest';
              const dmg = Sim.damage(c.weapon, zone, reach, target);
              hit = { target, zone, t: reach, hp: Math.round(dmg.hp * through), helmet: zone === 'head' && target.helmet };
              target.armor = Math.max(0, target.armor - dmg.armor);
            }
          }
        }
      }
      const end = hit ? hit.t : Map3.raycast(o[0], o[1], o[2], d[0], d[1], d[2], 140)?.t ?? 140;
      match.act(a, () => {
        if (c.weapon === 'knife') match.world.events.push({ type: 'stab', heavy: c.heavy, hit });
        else {
          match.world.events.push({ type: 'shot', t, weapon: c.weapon, index: 0, origin: o, dir: d, hit,
            end: [o[0] + d[0] * end, o[1] + d[1] * end, o[2] + d[2] * end], wall: null, thin,
            blind: a.blindUntil > c.t, smoked: Sim.smokeDepth(match.world, o, [o[0] + d[0] * end, o[1] + d[1] * end, o[2] + d[2] * end], t) > 1.1 });
        }
        if (hit) Sim.wound(match.world, target, hit.hp, hit.zone === 'back' ? 'chest' : hit.zone, c.weapon);
      });
      return true;
    }

    function command(member, a, type, args) {
      if (type === 'chat') return chat(args[0], member.name);
      if (!a.alive) return;
      if (type === 'buy') match.buy(a, String(args[0]));
      else if (type === 'reload') match.reload(a);
      else if (type === 'drop') match.drop(a);
      else if (type === 'swap') match.swapNearest(a);
      else if (type === 'throw') {
        if (Number.isFinite(args[2]) && Number.isFinite(args[3])) { a.yaw = args[2]; a.pitch = clamp(args[3], -1.55, 1.55); }
        match.throwNow(a, args[0], args[1]);
      }
    }

    function readInput(d) {
      const bytes = fromB64(d);
      if (!bytes) return null;
      try {
        const r = reader(bytes);
        const p = { seq: r.u16(), ack: r.u16(), mt: r.u32() / 1000, ...r.pos(), yaw: r.yaw(), pitch: r.i16() / 10000,
          crouch: r.u8() / 255, vx: r.i8() / 10, vz: r.i8() / 10 };
        const bits = r.u8();
        Object.assign(p, { use: !!(bits & 1), onGround: !!(bits & 2), walk: !!(bits & 4), weapon: WIDS[r.u8()], fixSeen: r.u16(), claims: [] });
        const n = r.u8();
        if (n > 4) return null;
        for (let i = 0; i < n; i++) {
          const c = { seq: r.u16(), t: r.u32() / 1000, viewT: r.u32() / 1000 };
          const o = r.pos();
          c.origin = [o.x, o.y, o.z];
          c.dir = [r.i16() / 32767, r.i16() / 32767, r.i16() / 32767];
          c.weapon = WIDS[r.u8()]; c.target = r.u8(); c.zone = ZONES[r.u8()]; c.heavy = !!r.u8();
          p.claims.push(c);
        }
        const size = r.u16();
        p.commands = size ? JSON.parse(text8(r.bytes(size))) : [];
        return Array.isArray(p.commands) && p.commands.length <= 8 ? p : null;
      } catch { return null; }
    }

    function fromGuest(msg, k, d) {
      const id = msg.from;
      if (msg.isHost || !ctx.peers.some(p => p.peerId === id)) return;
      let member = members.get(id);
      if (k === 'bye') return remove(id);
      if (k === 'h') {
        const p = unpackJson(d);
        if (!p) return;
        const fresh = !member;
        if (fresh) {
          if (members.size >= NET.humans - 1) return;
          member = { peerId: id, seat: -1, pending: false, fix: 0, input: -1, mt: null, cmd: 0, claim: 0, ack: eventSeq, walked: 0 };
          members.set(id, member);
        }
        const next = { name: cleanName(msg.name), side: sideOf(p.side), skin: skinOf(p.skin), ready: !!p.ready };
        const differs = fresh || Object.keys(next).some(key => member[key] !== next[key]);
        Object.assign(member, next);
        member.heard = now();
        if (p.away && member.seat >= 0) { release(member); publish(); changed(); }
        // Mid-match: reserve a bot's seat; it changes hands at the next round or respawn.
        if (match && member.seat < 0 && !p.away) {
          Object.assign(member, { seat: seatFor(member), pending: true, cmd: 0, claim: 0, ack: eventSeq });
          if (member.seat >= 0) {
            const a = match.actors[member.seat];
            if (a.absent) { a.absent = false; a.alive = false; a.respawnAt = match.t; }
          }
          publish(id);
        }
        if (differs) { publish(); changed(); }
        return;
      }
      if (k !== 'i' || !member || !match || member.seat < 0) return;
      const packet = readInput(d);
      if (!packet) return;
      member.heard = now();
      if (member.input >= 0 && !newer(packet.seq, member.input)) return;
      member.input = packet.seq;
      member.ack = packet.ack;
      if (member.pending) return;
      const a = match.actors[member.seat];
      move(member, a, packet);
      if (a.alive && packet.weapon && packet.weapon !== a.weapon) match.equip(a, packet.weapon);
      for (const [seq, type, ...args] of packet.commands) {
        if (!Number.isInteger(seq) || !newer(seq, member.cmd)) continue;
        member.cmd = seq;
        command(member, a, type, args);
      }
      for (const c of packet.claims) {
        if (!newer(c.seq, member.claim)) continue;
        member.claim = c.seq;
        judge(member, a, c);
      }
    }

    function chat(text, name = self.name) {
      const clean = cleanText(text);
      if (!clean) return false;
      if (role === 'guest') { order('chat', clean); return true; }
      if (match) match.out.push({ type: 'chat', name, text: clean });
      if (members.size) push({ type: 'chat', name, text: clean });
      return true;
    }

    // ------------------------------------------------------------ host: snapshots
    const statusOf = a => [a.hp, a.armor, a.money, a.kills, a.deaths, a.assists, a.hsKills, Math.round(a.damage), a.rounds,
      WIDS.indexOf(a.primary) + 1, WIDS.indexOf(a.pistol) + 1, a.nades.flash | a.nades.smoke << 2 | a.nades.he << 4, a.skin];
    function snapshot() {
      const t = match.t, key = snapN % 10 === 0, w = writer(), bomb = match.bomb;
      w.u8(1).u16(snapN & 0xffff).u32(t * 1000).u8(PHASES.indexOf(match.phase)).u8(match.round).u8(match.score[0]).u8(match.score[1])
        .u8(match.sides[0] === 'CT' ? 1 : 0).u16((match.phaseEnd - t) * 10).u16((t - match.liveAt) * 10).u16((match.tdmEnd - t) * 10);
      w.u8(BOMB.indexOf(bomb.state)).pos(bomb.x, bomb.y, bomb.z).u8(bomb.carrier ? bomb.carrier.id : 255).u8(bomb.site === 'A' ? 1 : bomb.site === 'B' ? 2 : 0)
        .u16((t - bomb.plantedAt) * 10).u8(match.winner === null ? 255 : match.winner);
      const seated = [...members.values()].filter(m => m.seat >= 0);
      w.u8(seated.length);
      for (const m of seated) w.u8(m.seat | (m.pending ? 128 : 0)).u16(m.cmd).u16(m.claim).u16(m.fix);
      for (const a of match.actors) {
        const status = statusOf(a), text = status.join();
        let seen = statusSeen[a.id];
        if (!seen || seen.text !== text) seen = statusSeen[a.id] = { text, repeat: 3 };
        const full = key || seen.repeat > 0;
        if (seen.repeat > 0) seen.repeat--;
        w.u8(a.id | (full ? 16 : 0) | (a.alive ? 32 : 0) | (a.absent ? 64 : 0) | (match.spotted(a, 1 - a.team) ? 128 : 0))
          .u8((a.c4 ? 1 : 0) | (a.kit ? 2 : 0) | (a.helmet ? 4 : 0) | (a.onGround ? 8 : 0) | (a.reload ? 16 : 0) | (a.plant > 0 ? 32 : 0) | (a.defuse > 0 ? 64 : 0))
          .pos(a.x, a.y, a.z).yaw(a.yaw).i8(a.pitch * 80).i8(a.vx * 10).i8(a.vz * 10).u8(WIDS.indexOf(a.weapon)).u8(a.crouch * 255);
        if (full) {
          const [hp, armor, money, kills, deaths, assists, hs, damage, rounds, primary, pistol, nades, skin] = status;
          w.u8(hp).u8(armor).u16(money).u8(kills).u8(deaths).u8(assists).u8(hs).u16(damage).u8(rounds).u8(primary).u8(pistol).u8(nades).u8(skin);
        }
      }
      const drops = match.drops.slice(-8), nades = match.world.nades.slice(0, 6);
      w.u8(drops.length);
      for (const d of drops) w.u16(d.no).u8(WIDS.indexOf(d.id)).pos(d.x, d.y, d.z);
      w.u8(nades.length);
      for (const n of nades) w.u8(NADES.indexOf(n.kind)).pos(n.x, n.y, n.z);

      // Whatever room is left: events first (they repeat until acknowledged), then shots and steps (sent twice).
      const limit = Math.floor(NET.payload * 3 / 4);
      let budget = limit - w.b.length - 3;
      const active = [...members.values()].filter(m => m.seat >= 0);
      let oldest = eventSeq;
      for (const m of active) if (newer(oldest, m.ack)) oldest = m.ack;
      events = events.filter(e => newer(e.seq, oldest));
      const chosen = [];
      let size = 1;
      for (const e of events) {
        const bytes = utf8(e.json);
        if (size + bytes.length + 1 > budget) break;
        chosen.push(e.json);
        size += bytes.length + 1;
      }
      const list = chosen.length ? utf8('[' + chosen.join(',') + ']') : [];
      budget -= list.length;
      const shots = [];
      for (const s of [...transient].sort((a, b) => a.sends - b.sends)) {
        if (s.bytes.length + 2 > budget) continue;
        shots.push(s);
        budget -= s.bytes.length + 2;
      }
      w.u8(shots.length);
      shots.sort((a, b) => (newer(a.seq, b.seq) ? 1 : -1));
      for (const s of shots) { w.u16(s.seq).bytes(s.bytes); s.sends++; }
      transient = transient.filter(s => s.sends < 2);
      w.u16(list.length).bytes(list);
      snapN++;
      return { k: 's', d: toB64(w.b) };
    }

    // ------------------------------------------------------------ guest: the shadow match
    function begin(info) {
      const seat = info.list.find(r => r[0] === selfId())?.[6];
      if (!Number.isInteger(seat) || seat < 0 || seat > 9) return;
      match = globalThis.ArenaMatch.create({ mode: info.mode, seed: 1, side: info.side === 'T' ? 'T' : 'CT', tier: info.tier });
      matchId = info.id;
      match.shadow = true;
      for (const a of match.actors) { a.human = false; a.alive = false; }
      me = match.actors[seat];
      me.human = true;
      for (const r of info.list) if (match.actors[r[6]]) match.actors[r[6]].name = cleanName(r[1]);
      ghosts = match.actors.map(a => ({ id: a.id, x: 0, y: 0, z: 0, crouch: 0, yaw: 0, alive: false, hp: 999, hpSeen: 999, armor: 0, helmet: false }));
      match.world.targetsFor = () => ghosts.filter((g, i) => g.alive && match.actors[i].team !== me.team);
      buffers = match.actors.map(() => []);
      offset = null; lastSnap = -1; lastEvent = null; lastTransient = -1; claims = []; commands = []; claimSeq = commandSeq = 0;
      correction = null; fixSeen = -1; held = altHeld = false; cook = null; shown = 0;
      phase = 'match';
      on.start?.(match, me);
    }

    const nameEvent = e => {
      const ref = v => (Array.isArray(v) && v[0] === '@' ? match.actors[v[1]] : v);
      const out = {};
      for (const [key, value] of Object.entries(e)) {
        out[key] = key === 'hit' && value ? { target: ref(value.target), zone: value.zone } : ref(value);
      }
      return out;
    };
    function apply(e) {
      const event = nameEvent(e);
      // We already heard our own reload and blade locally.
      if ((event.type === 'reload' || event.type === 'stab') && event.by === me) return;
      if (event.type === 'blind' && event.target === me) { me.blindUntil = match.t + event.seconds; me.blindFor = event.seconds; }
      if (event.type === 'round') {
        for (const id of WIDS) Object.assign(me.inv[id], { mag: WEAPONS[id].mag, reserve: WEAPONS[id].reserve, nextShot: 0 });
        Object.assign(me, { reload: null, scope: 0, blindUntil: 0, spray: 0, plant: 0, defuse: 0 });
        match.world.smokes.length = 0;
        cook = null;
      }
      if (event.type === 'boom') {
        if (event.kind === 'he') for (const s of match.world.smokes) s.holes.push({ x: event.x, y: event.y + .6, z: event.z, r: 1.6, until: match.t + 2.5 });
        const bytes = event.cloud && fromB64(event.cloud);
        if (bytes && bytes.length === 6 * 14) {
          const r = reader(bytes), spheres = [];
          for (let i = 0; i < 14; i++) spheres.push({ x: r.u16() / 500 + Map3.X0, z: r.u16() / 500 + Map3.Z0, y: r.u8() / 20 - 2, r: r.u8() / 100 });
          const { bloom, hold, fade } = globalThis.ArenaTune.NADE;
          match.world.smokes.push({ x: event.x, y: event.y, z: event.z, born: match.t, end: match.t + bloom + hold + fade, spheres, holes: [] });
        }
      }
      if (event.type === 'death') {
        if (event.target === me) {
          me.deadAt = match.t;
          if (event.report) [me.dealt, me.taken] = event.report.map(list => Object.fromEntries(list));
        }
        event.target.alive = false;
      }
      if (event.type === 'match_end') { match.phase = 'over'; match.winner = event.winner; }
      match.out.push(event);
    }

    function readSnapshot(d) {
      const bytes = fromB64(d);
      if (!bytes || !match) return;
      try {
        const r = reader(bytes);
        if (r.u8() !== 1) return;
        const n = r.u16(), t = r.u32() / 1000;
        if (lastSnap >= 0 && !newer(n, lastSnap)) return;
        lastSnap = n;
        const sample = t - now();
        if (offset === null || Math.abs(sample - offset) > 1) { offset = sample; match.t = t; }
        else offset += sample > offset ? sample - offset : (sample - offset) * .02;
        match.phase = PHASES[r.u8()] || 'live'; match.round = r.u8(); match.score = [r.u8(), r.u8()];
        const host0 = r.u8() ? 'CT' : 'T';
        match.sides = [host0, host0 === 'CT' ? 'T' : 'CT'];
        const phaseLeft = r.u16() / 10, liveAgo = r.u16() / 10, tdmLeft = r.u16() / 10;
        match.phaseEnd = t + phaseLeft; match.liveAt = t - liveAgo; match.tdmEnd = t + tdmLeft;
        const state = BOMB[r.u8()] || 'none', at = r.pos(), carrier = r.u8(), site = r.u8(), plantedAgo = r.u16() / 10, winner = r.u8();
        Object.assign(match.bomb, { state, ...at, carrier: match.actors[carrier] || null, site: site === 1 ? 'A' : site === 2 ? 'B' : null, plantedAt: t - plantedAgo });
        if (winner < 2) match.winner = winner;
        let mine = null;
        for (let i = 0, count = r.u8(); i < count; i++) {
          const seat = r.u8(), row = { pending: !!(seat & 128), cmd: r.u16(), claim: r.u16(), fix: r.u16() };
          if ((seat & 127) === me.id) mine = row;
        }
        if (mine) {
          commands = commands.filter(c => newer(c[0], mine.cmd));
          claims = claims.filter(c => newer(c.seq, mine.claim));
        }
        const pending = !mine || mine.pending;
        for (let i = 0; i < 10; i++) {
          const head = r.u8(), flags = r.u8(), a = match.actors[head & 15];
          const pos = r.pos(), yaw = r.yaw(), pitch = r.i8() / 80, vx = r.i8() / 10, vz = r.i8() / 10, weapon = WIDS[r.u8()] || 'knife', crouch = r.u8() / 255;
          const own = a === me, alive = !!(head & 32) && !(own && pending);
          a.side = match.sides[a.team];
          a.absent = !!(head & 64);
          if (head & 128) a.spottedAt[1 - a.team] = t;
          a.c4 = !!(flags & 1); a.kit = !!(flags & 2); a.helmet = !!(flags & 4);
          if (head & 16) {
            const hp = r.u8(), armor = r.u8(), money = r.u16(), kills = r.u8(), deaths = r.u8(), assists = r.u8(), hsKills = r.u8(),
              damage = r.u16(), rounds = r.u8(), primary = WIDS[r.u8() - 1] || null, pistol = WIDS[r.u8() - 1] || null, nades = r.u8(), skin = r.u8();
            Object.assign(a, { hp, armor, money, kills, deaths, assists, hsKills, damage, rounds, skin,
              nades: { flash: nades & 3, smoke: nades >> 2 & 3, he: nades >> 4 & 3 } });
            if (own) arm(primary, pistol); else { a.primary = primary; a.pistol = pistol; }
          }
          if (own) {
            const revived = alive && !a.alive;
            a.alive = alive;
            a.planting = !!(flags & 32); a.defusing = !!(flags & 64);
            if (revived) {
              for (const id of WIDS) Object.assign(a.inv[id], { mag: WEAPONS[id].mag, reserve: WEAPONS[id].reserve, nextShot: 0 });
              Object.assign(a, { reload: null, scope: 0, yaw, pitch: 0 });
            }
            if (mine && mine.fix !== fixSeen) {
              // The host disagrees (or respawned us): glide over, or jump when it is far.
              const far = Math.hypot(pos.x - a.x, pos.z - a.z);
              if (fixSeen < 0 || revived || far > NET.snap) { Object.assign(a, { ...pos, px: pos.x, py: pos.y, pz: pos.z, vx: 0, vz: 0 }); correction = null; if (match.phase === 'freeze') a.yaw = yaw; }
              else correction = { x: pos.x - a.x, z: pos.z - a.z, left: NET.ease };
              fixSeen = mine.fix;
            }
            continue;
          }
          a.alive = alive;
          a.weapon = weapon;
          a.plant = flags & 32 ? Math.max(a.plant, .01) : 0;
          a.defuse = flags & 64 ? Math.max(a.defuse, .01) : 0;
          if (flags & 16) a.reload ??= { start: t, lands: t + WEAPONS[weapon].reload * .7, end: t + (WEAPONS[weapon].reload || 1) };
          else a.reload = null;
          const list = buffers[a.id], last = list[list.length - 1];
          if (last && Math.hypot(last.x - pos.x, last.z - pos.z) > 4) list.length = 0;
          list.push({ t, ...pos, yaw, pitch, vx, vz, crouch, onGround: !!(flags & 8) });
          if (list.length > 16) list.shift();
        }
        const drops = [];
        for (let i = 0, count = r.u8(); i < count; i++) {
          const no = r.u16(), id = WIDS[r.u8()], p = r.pos();
          if (id) drops.push({ no, id, ...p });
        }
        match.drops.length = 0;
        match.drops.push(...drops);
        const flying = [];
        for (let i = 0, count = r.u8(); i < count; i++) {
          const kind = NADES[r.u8()], p = r.pos();
          if (kind) flying.push({ kind, ...p, born: t });
        }
        match.world.nades.length = 0;
        match.world.nades.push(...flying);
        for (let i = 0, count = r.u8(); i < count; i++) {
          const seq = r.u16(), kind = r.u8(), by = match.actors[r.u8()];
          const fresh = lastTransient < 0 || newer(seq, lastTransient);
          if (kind === 0) {
            const weapon = WIDS[r.u8()], end = r.pos(), target = match.actors[r.u8()], zone = ZONES[r.u8()], f = r.u8();
            if (fresh && by && by !== me && weapon) {
              const origin = [by.x, by.y + 1.5, by.z];
              match.out.push({ type: 'shot', by, weapon, origin, end: [end.x, end.y, end.z], dir: null,
                hit: target ? { target, zone } : null, wall: f & 1 ? { normal: [0, 1, 0] } : null, smoked: !!(f & 2), blind: !!(f & 4) });
            }
          } else if (fresh && by && by !== me) match.out.push({ type: 'step', by });
          if (fresh) lastTransient = seq;
        }
        const size = r.u16();
        if (size) for (const [seq, e] of JSON.parse(text8(r.bytes(size)))) {
          if (lastEvent !== null && !newer(seq, lastEvent)) continue;
          lastEvent = seq;
          apply(e);
        }
      } catch { /* a damaged snapshot is skipped; the next one carries the state again */ }
    }

    // The host says what we carry; a new main weapon comes up loaded and in the hands.
    function arm(primary, pistol) {
      const fresh = primary && primary !== me.primary ? primary : pistol && pistol !== me.pistol ? pistol : null;
      me.primary = primary; me.pistol = pistol;
      if (fresh) {
        Object.assign(me.inv[fresh], { mag: WEAPONS[fresh].mag, reserve: WEAPONS[fresh].reserve, nextShot: 0 });
        equip(fresh);
      }
      if (me.weapon !== 'knife' && me.weapon !== primary && me.weapon !== pistol && !(me.nades[me.weapon] > 0)) equip(primary || pistol || 'knife');
    }

    function order(type, ...args) {
      commandSeq = (commandSeq + 1) & 0xffff;
      commands.push([commandSeq, type, ...args]);
      if (commands.length > 8) commands.shift();
    }
    // Own shots are judged by the host; the local ones give the flash, the sound and the marker at once.
    function claim(origin, dir, weapon, hit, heavy = false) {
      claimSeq = (claimSeq + 1) & 0xffff;
      claims.push({ seq: claimSeq, t: match.t, viewT: shown, origin, dir, weapon, target: hit ? hit.target.id : 255, zone: hit?.zone || '', heavy });
      if (claims.length > 12) claims.shift();
    }
    function collect() {
      for (const e of match.world.events.splice(0)) {
        if (e.type === 'kill') continue;
        if (e.hit) e.hit.target = match.actors[e.hit.target.id];
        e.by = me;
        if (e.type === 'shot') claim(e.origin, e.dir, e.weapon, e.hit);
        else if (e.type === 'stab') claim(Sim.eyeAt(me), Sim.direction(me.yaw, 0), 'knife', e.hit, e.heavy);
        if (e.type !== 'reload') match.out.push(e);
        else match.out.push({ ...e, by: me });
      }
    }
    const equip = id => {
      if (!(id === 'knife' || me.primary === id || me.pistol === id || me.nades[id] > 0)) return false;
      cook = null;
      const done = Sim.switchTo(match.world, me, id, match.t);
      if (done) collect();
      return done;
    };

    function interpolate(a, t) {
      const list = buffers[a.id];
      if (!list.length) return;
      let i = list.length - 1;
      while (i > 0 && list[i].t > t) i--;
      const p = list[i], q = list[i + 1];
      let x, y, z, yaw, pitch;
      if (q && t >= p.t) {
        const u = (t - p.t) / (q.t - p.t || 1);
        x = p.x + (q.x - p.x) * u; y = p.y + (q.y - p.y) * u; z = p.z + (q.z - p.z) * u;
        yaw = p.yaw + Math.atan2(Math.sin(q.yaw - p.yaw), Math.cos(q.yaw - p.yaw)) * u;
        pitch = p.pitch + (q.pitch - p.pitch) * u;
      } else {
        // Past the newest sample: carry on briefly, then hold still.
        const ahead = clamp(t - p.t, 0, NET.extrapolate);
        x = p.x + p.vx * ahead; y = p.y; z = p.z + p.vz * ahead; yaw = p.yaw; pitch = p.pitch;
      }
      const frozen = !q && t - p.t > NET.extrapolate;
      Object.assign(a, { x, y, z, px: x, py: y, pz: z, yaw, pitch, vx: frozen ? 0 : p.vx, vz: frozen ? 0 : p.vz, vy: 0, crouch: p.crouch, onGround: p.onGround });
    }

    // One fixed tick on a guest: the clock, our own body and gun, and everyone else 90 ms ago.
    function localTick(input, dt = M.TICK) {
      if (role !== 'guest' || !match || offset === null) return;
      const target = now() + offset, drift = target - match.t - dt;
      match.t += Math.abs(drift) > .5 ? drift + dt : dt + clamp(drift * .1, -dt * .5, dt * .5);
      const t = match.t, world = match.world;
      shown = t - NET.interp;
      for (const a of match.actors) if (a !== me) interpolate(a, shown);
      for (const g of ghosts) {
        const a = match.actors[g.id];
        Object.assign(g, { x: a.x, y: a.y, z: a.z, crouch: a.crouch, yaw: a.yaw, alive: a.alive, armor: a.armor, helmet: a.helmet, hp: 999 });
      }
      for (const s of [...world.smokes]) if (t > s.end) world.smokes.splice(world.smokes.indexOf(s), 1);
      // The C4's beep needs no packets: it follows from when it was planted.
      const bomb = match.bomb;
      if (match.phase === 'planted' && bomb.state === 'planted' && t >= bomb.beepAt) {
        const left = 40 - (t - bomb.plantedAt);
        bomb.beepAt = t + match.beepEvery(left);
        match.out.push({ type: 'beep', x: bomb.x, y: bomb.y, z: bomb.z, left });
      }
      if (!me.alive) return;
      me.plant = me.planting ? me.plant + dt : 0;
      me.defuse = me.defusing ? me.defuse + dt : 0;
      const still = match.phase === 'freeze' || me.plant > 0 || me.defuse > 0;
      me.input = still ? { ...input, f: false, b: false, l: false, r: false, jump: false } : input;
      Sim.step(world, me, me.input, t, dt);
      if (correction) {
        const part = Math.min(1, dt / Math.max(dt, correction.left));
        me.x += correction.x * part; me.z += correction.z * part;
        correction.x *= 1 - part; correction.z *= 1 - part;
        correction.left -= dt;
        if (correction.left <= 0) correction = null;
      }
      Sim.update(world, me, t, held && match.phase !== 'freeze', 1);
      if (cook && !held && !altHeld && t - cook.at >= globalThis.ArenaTune.NADE.prime && t >= me.drawUntil) {
        const kind = me.weapon, power = cook.full && cook.lob ? 'mid' : cook.full ? 'full' : 'lob';
        cook = null;
        if (me.nades[kind] > 0) {
          order('throw', kind, power, Math.round(me.yaw * 1000) / 1000, Math.round(me.pitch * 1000) / 1000);
          me.nades[kind]--;
          if (!me.nades[kind]) equip(me.primary || me.pistol || 'knife');
        }
      }
      me.cook = cook;
      collect();
    }

    // The same controls a match has, for the guest's own operator.
    const controls = {
      trigger(down, alpha = 1) {
        if (!me || (down && (!me.alive || match.phase === 'freeze' || match.phase === 'over'))) return;
        if (WEAPONS[me.weapon].kind === 'nade') { held = down; if (down) { cook ??= { at: match.t, full: false, lob: false }; cook.full = true; } return; }
        const pressed = down && !held;
        held = down;
        if (pressed) { Sim.press(match.world, me, match.t, alpha); collect(); }
      },
      alt(down, alpha = 1) {
        if (!me) return;
        const pressed = down && !altHeld;
        altHeld = down;
        if (!pressed || !me.alive || match.phase === 'freeze') return;
        if (WEAPONS[me.weapon].kind === 'nade') { cook ??= { at: match.t, full: false, lob: false }; cook.lob = true; return; }
        Sim.secondary(match.world, me, match.t, alpha);
        collect();
      },
      equip,
      reload() { if (me?.alive && Sim.startReload(match.world, me, match.t)) { order('reload'); collect(); } },
      drop() { order('drop'); },
      swap() { order('swap'); },
      buy(id) { if (match.refusal(me, id)) return false; order('buy', id); return true; },
      release() { held = altHeld = false; cook = null; if (me) me.cook = null; },
    };

    function inputPayload() {
      const w = writer();
      inputSeq = (inputSeq + 1) & 0xffff;
      w.u16(inputSeq).u16(lastEvent || 0).u32(match.t * 1000).pos(me.x, me.y, me.z).yaw(me.yaw).i16(me.pitch * 10000)
        .u8(me.crouch * 255).i8(me.vx * 10).i8(me.vz * 10)
        .u8((me.input?.use ? 1 : 0) | (me.onGround ? 2 : 0) | (me.input?.walk ? 4 : 0))
        .u8(WIDS.indexOf(me.weapon)).u16(Math.max(0, fixSeen));
      const batch = claims.slice(0, 4);
      w.u8(batch.length);
      for (const c of batch) {
        w.u16(c.seq).u32(c.t * 1000).u32(c.viewT * 1000).pos(c.origin[0], c.origin[1], c.origin[2]);
        for (const v of c.dir) w.i16(v * 32767);
        w.u8(WIDS.indexOf(c.weapon)).u8(c.target).u8(Math.max(0, ZONES.indexOf(c.zone))).u8(c.heavy ? 1 : 0);
      }
      let list = commands.slice(0, 8), bytes = list.length ? utf8(JSON.stringify(list)) : [];
      while (bytes.length > 400 && list.length) { list = list.slice(0, -1); bytes = list.length ? utf8(JSON.stringify(list)) : []; }
      w.u16(bytes.length).bytes(bytes);
      return { k: 'i', d: toB64(w.b) };
    }

    function loseHost() {
      if (closed) return;
      closed = true;
      urgent.length = 0;
      on.hostLost?.(match, me);
      changed();
    }
    // The host is gone: our shadow becomes the real match and the bots take every other chair.
    function continueSolo() {
      if (!match || !match.shadow || !me) return null;
      const solo = match;
      match.shadow = false;
      const actors = match.actors;
      match.world.targetsFor = p => actors.filter(q => q.team !== p.team && q.alive && q.shieldUntil <= solo.t);
      for (const a of match.actors) { a.human = a === me; a.remote = false; a.cook = null; a.input = { ...a.input, use: false }; }
      globalThis.ArenaBots.create(match, { seed: 31 }).roundStart();
      me.cook = null;
      // The match is the page's now: a host that reappears must not write over it.
      skipped = matchId;
      match = me = null;
      phase = 'lobby';
      return solo;
    }

    function receive(msg) {
      if (disposed || !online() || !msg || !msg.payload || msg.from === selfId()) return;
      const { k, d } = msg.payload;
      if (role === 'host') return fromGuest(msg, k, d);
      if (!msg.isHost) return;
      hostId = msg.from;
      hostAt = now();
      closed = false;
      if (k === 's') return readSnapshot(d);
      if (k !== 'l') return;
      const info = unpackJson(d);
      if (!info || !Array.isArray(info.list) || info.list.length > NET.humans) return;
      Object.assign(settings, { map: String(info.map).slice(0, 24), mode: ['tdm', 'range'].includes(info.mode) ? info.mode : 'defuse',
        tier: ['rookie', 'elite'].includes(info.tier) ? info.tier : 'veteran', backfill: !!info.backfill });
      roster = info.list.filter(Array.isArray).map(r => ({ peerId: String(r[0]).slice(0, 64), name: cleanName(r[1]), side: sideOf(r[2]),
        skin: skinOf(r[3]), ready: !!r[4], host: !!r[5], seat: Number.isInteger(r[6]) ? r[6] : -1 }));
      running = info.phase === 'match';
      const playing = info.phase === 'match' && Maps.playable(settings.map);
      if (!playing || (skipped !== null && skipped !== info.id)) skipped = null;
      if (playing && skipped === null && (!match || matchId !== info.id)) begin(info);
      else if (!playing && match) { match = me = null; phase = 'lobby'; on.end?.(); }
      else if (match) for (const r of info.list) if (match.actors[r[6]]) match.actors[r[6]].name = cleanName(r[1]);
      changed();
    }

    // Once a frame (and from a timer while the page is hidden).
    function update() {
      if (disposed || !online()) return;
      const t = now();
      flush();
      if (role === 'host') {
        for (const m of members.values()) if (m.seat >= 0 && t - m.heard > NET.drop && match) { release(m); publish(); changed(); }
        for (const [id, m] of members) if (t - m.heard > NET.hostLost) remove(id);
        if (t - lobbyAt >= NET.lobby && members.size + ctx.peers.length) publish();
        if (match && [...members.values()].some(m => m.seat >= 0) && t - snapshotAt >= NET.snapshot - .004 && room()) {
          snapshotAt = t;
          transmit(snapshot());
        }
        return;
      }
      if (!closed && t - hostAt > NET.hostLost) return loseHost();
      if (closed) return;
      if (t - helloAt >= NET.hello) hello();
      if (match && offset !== null && t - snapshotAt >= NET.snapshot - .004 && room()) {
        snapshotAt = t;
        transmit(inputPayload(), hostId);
      }
    }
    function rejoin() { skipped = null; hello(); }
    function leave() {
      if (role === 'guest' && online() && hostId) transmit({ k: 'bye', d: '' }, hostId);
      disposed = true;
    }

    return {
      setContext, setSettings, setSelf, rejoin, state, hostStart, hostTick, endMatch, receive, update, localTick, controls, chat, continueSolo, leave,
      get role() { return role; }, get match() { return match; }, get me() { return me; }, get members() { return members; },
    };
  }

  globalThis.ArenaNet = Object.freeze({ NET, create, toB64, fromB64, packJson, unpackJson });
})();
