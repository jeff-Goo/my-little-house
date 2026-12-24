/* HAPPY RACE online, up to four people over the house's table channel. Each player drives their own kart; the
   host owns the settings, the AI karts, items, hits, laps and results. Every payload is { k, d } with d in
   base64url. No DOM: the page gives it post(payload, to), a clock in seconds and a few callbacks.

     l host  lobby: settings, phase, roster          h guest kart, paint, ready
     t guest clock ping                              T host  clock pong
     g host  race start: seed, grid, GO time         p guest own pose          q guest item use
     s host  all poses, items, acks                  e host  numbered events            b bye */
(() => {
  'use strict';
  const NET = Object.freeze({
    sendMax: 39, window: 2.08,             // the relay allows 40 per 2 s; jitter must still fit
    pose: .055, lobby: 1, hello: 1, countdown: 4, drop: 5, hostLost: 12, payload: 920,
    interp: .1, extrapolate: .15, ease: .12, snap: 6, humans: 4, field: 6, roster: 8, lock: 30,
  });
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
  const ITEM_IDS = Object.freeze(['', 'turbo', 'triple', 'rocket', 'shield', 'emp', 'banana']);
  // What a guest must not miss.
  const RELIABLE = new Set(['pickup', 'ready', 'rocket', 'drop', 'shield', 'emp', 'hit', 'block', 'zapped', 'boom', 'lock',
    'boost', 'lap', 'finallap', 'finish', 'end']);
  const AI_NAMES = Object.freeze([['珊瑚号', '#ff6b57', 'coral', -3.2], ['海雾号', '#4fd1c5', 'leopard', 2.8], ['紫藤号', '#a98bff', 'owl', 0],
    ['青柠号', '#9be35a', 'sunset', -1.6], ['蜜桃号', '#ff8fc7', 'coral', 1.6]]);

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
  const packJson = value => toB64(utf8(JSON.stringify(value)));
  const unpackJson = d => {
    try {
      const b = fromB64(d);
      return b ? JSON.parse(decodeURIComponent(b.map(x => '%' + x.toString(16).padStart(2, '0')).join(''))) : null;
    } catch { return null; }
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
      angle: v => w.u16((((v / (Math.PI * 2)) % 1) + 1) % 1 * 65535),
      bytes: list => { for (const v of list) b.push(v); return w; },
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
      angle: () => wrap(r.u16() / 65535 * Math.PI * 2),
    };
    return r;
  }

  /* One kart in 20 bytes: id, flags, x, z, y, yaw, heading, speed, steer, drift tier, boost, lap, progress. */
  const FLAG = { drift: 1, left: 2, air: 4, trick: 8, respawn: 16, finished: 32, boosted: 64 };
  function writePose(w, k) {
    w.u8(k.id).u8((k.drift ? FLAG.drift : 0) | (k.driftDir < 0 ? FLAG.left : 0) | (k.air ? FLAG.air : 0) | (k.trick ? FLAG.trick : 0)
      | (k.respawn > 0 ? FLAG.respawn : 0) | (k.finish !== null ? FLAG.finished : 0) | (k.boost > 0 ? FLAG.boosted : 0))
      .i16(k.x * 50).i16(k.z * 50).i16(k.y * 100).angle(k.h).angle(k.dir).i16(k.v * 100).i8(k.steer * 127)
      .u8((k.charge || 0) * 100).u8(Math.max(0, k.boost) * 50).u8(k.lap).u16((k.progress + 200) * 10);
  }
  function readPose(r) {
    const id = r.u8(), f = r.u8();
    return { id, drift: !!(f & FLAG.drift), driftDir: f & FLAG.drift ? (f & FLAG.left ? -1 : 1) : 0, air: !!(f & FLAG.air), trick: !!(f & FLAG.trick),
      respawning: !!(f & FLAG.respawn), finished: !!(f & FLAG.finished), x: r.i16() / 50, z: r.i16() / 50, y: r.i16() / 100, h: r.angle(),
      dir: r.angle(), v: r.i16() / 100, steer: r.i8() / 127, charge: r.u8() / 100, boost: r.u8() / 50, lap: r.u8(), progress: r.u16() / 10 - 200 };
  }

  const cleanName = v => Array.from(typeof v === 'string' ? v.slice(0, 100)
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b\u200c\u200e\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, ' ')
    .replace(/\s+/g, ' ').trim() : '').slice(0, 12).join('') || '朋友';
  const cleanColor = v => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : '#ffb23d');

  function create(options = {}) {
    const post = options.post || (() => {}), now = options.now || (() => performance.now() / 1000), on = options.on || {};
    const Core = () => globalThis.CircuitCore;
    const kartId = v => Core().kartOf(v).id;
    let ctx = null, role = 'solo', disposed = false;
    const settings = { track: 'coast', tier: 'veteran', items: true, backfill: true };
    const self = { name: '我', kart: 'sunset', color: '#ffb23d', ready: false, away: true };
    let phase = 'lobby', race = null, raceId = 0, spectator = false, ended = false, goAt = 0, closed = false;
    const members = new Map();                 // host: peerId -> member
    let roster = [], hostId = null, hostAt = 0, helloAt = -9, lobbyAt = -9, poseAt = 0, readySeq = 0;
    const sent = [], urgent = [], carry = { events: [], fx: [] };
    // host
    let events = [], eventSeq = 0, eventsAt = -9, eventsDirty = false, grid = [], startAt = -9, firstFinish = null;
    // guest
    let offset = null, bestRtt = Infinity, pings = 0, pingAt = -9, pingNo = 0, lastEvent = null, lastSnap = -1, pendingStart = null,
      got = 0, leftRace = 0, fixSeen = 0, useNo = 0, uses = [], useAt = -9, itemHeld = false, remotes = new Map(), skipped = 0;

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
    function flush() { while (urgent.length && room()) transmit(...urgent.shift()); }
    function queue(payload, to) {
      // A newer copy of a state message replaces the one still waiting.
      const at = urgent.findIndex(([p, t]) => p.k === payload.k && t === to && 'lhgeqT'.includes(p.k));
      if (at >= 0) urgent[at] = [payload, to];
      else if (urgent.length < 16) urgent.push([payload, to]);
      flush();
    }

    // ------------------------------------------------------------ lobby
    // The host races, then the first three friends to press ready.
    function seats() {
      const ready = [...members.values()].filter(m => m.ready && !m.away).sort((a, b) => a.readySeq - b.readySeq);
      return ready.slice(0, NET.humans - 1);
    }
    function rosterList() {
      if (role === 'guest') return roster;
      const racing = seats();
      return [{ peerId: selfId() || '', name: self.name, kart: self.kart, color: self.color, ready: true, host: true, slot: 0 },
        ...[...members.values()].filter(m => !m.away).map(m => ({ peerId: m.peerId, name: m.name, kart: m.kart, color: m.color, ready: m.ready,
          host: false, slot: racing.includes(m) ? racing.indexOf(m) + 1 : -1 }))].slice(0, NET.roster);
    }
    function view() {
      const list = rosterList(), taken = list.filter(r => r.slot >= 0).length, mine = list.find(r => r.peerId === (selfId() || ''));
      return { role, self: selfId() || '', settings: { ...settings }, roster: list, phase, ready: self.ready, closed,
        humans: online() ? 1 + ctx.peers.length : 1, full: taken >= NET.humans && !(mine && mine.slot >= 0),
        spectator: role === 'guest' && (spectator || (taken >= NET.humans && !(mine && mine.slot >= 0))), racing: phase === 'race' };
    }
    const changed = () => on.lobby?.(view());
    function publish(to) {
      if (role !== 'host') return;
      if (to === undefined) lobbyAt = now();
      queue({ k: 'l', d: packJson({ s: [settings.track, settings.tier, settings.items ? 1 : 0, settings.backfill ? 1 : 0], ph: phase, id: raceId,
        r: rosterList().map(r => [r.peerId, r.name, r.kart, r.color, r.ready ? 1 : 0, r.host ? 1 : 0, r.slot]) }) }, to);
    }
    function applySettings(next) {
      if (globalThis.CircuitTracks.get(next.track)) settings.track = next.track;
      if (Object.hasOwn(Core().TIERS, next.tier)) settings.tier = next.tier;
      if (next.items !== undefined) settings.items = !!next.items;
      if (next.backfill !== undefined) settings.backfill = !!next.backfill;
    }
    function setSettings(next) {
      if (role === 'guest') return;
      const before = JSON.stringify(settings);
      applySettings(next);
      if (JSON.stringify(settings) !== before) { publish(); changed(); }
    }
    function setSelf(next) {
      const before = JSON.stringify(self);
      if (next.name !== undefined) self.name = cleanName(next.name);
      if (next.kart !== undefined) self.kart = kartId(next.kart);
      if (next.color !== undefined) self.color = cleanColor(next.color);
      if (next.ready !== undefined) self.ready = !!next.ready;
      if (next.away !== undefined) self.away = !!next.away;
      if (JSON.stringify(self) === before) return;
      if (role === 'guest') hello(); else publish();
      changed();
    }
    function hello() {
      if (role !== 'guest' || !hostId) return;
      helloAt = now();
      queue({ k: 'h', d: packJson([self.kart, self.color, self.ready ? 1 : 0, self.away ? 1 : 0, got, lastEvent || 0, leftRace]) }, hostId);
    }
    function resetLink() {
      members.clear(); roster = []; urgent.length = 0; closed = false; offset = null; bestRtt = Infinity; pings = 0; pendingStart = null;
      got = 0; leftRace = 0; lastEvent = null; events = []; uses = [];
    }
    function setContext(next) {
      const was = role, oldHost = hostId;
      ctx = next && next.online && next.self?.peerId ? next : null;
      role = !ctx ? 'solo' : ctx.isHost ? 'host' : 'guest';
      if (ctx) self.name = cleanName(ctx.self.name);
      if (role === 'guest') hostId = ctx.hostId;
      if (role !== was || (role === 'guest' && oldHost && hostId !== oldHost)) {
        if (was === 'guest' && race && !ended) return loseHost();
        if (was === 'host' && race) { race = null; phase = 'lobby'; }
        resetLink();
        if (role === 'guest') { hostAt = now(); hello(); }
      }
      if (role === 'host') {
        for (const [id] of members) if (!ctx.peers.some(p => p.peerId === id)) remove(id);
        publish();
      }
      changed();
    }

    // ------------------------------------------------------------ host: events
    function record(fx) {
      for (const e of fx) {
        if (!RELIABLE.has(e.type)) continue;
        const k = race.karts[e.kart];
        if (!k) continue;
        // Only an item's boost on a friend's kart needs telling; pads and drifts they work out themselves.
        if (e.type === 'boost' && !k.remote) continue;
        const value = e.type === 'hit' ? [k.spin] : e.type === 'boost' ? [k.boost, k.boostTier]
          : e.type === 'finish' ? [k.finish, ...k.lapTimes] : e.type === 'lap' || e.type === 'finallap' ? [k.lap, k.lapTimes[k.lapTimes.length - 1]] : null;
        push([e.type, e.kart, value && value.map(v => Math.round(v * 1000) / 1000)]);
      }
    }
    function push(body) {
      eventSeq++;
      events.push([eventSeq, raceId, ...body]);
      if (events.length > 300) events.shift();
      eventsDirty = true;
    }
    // Run a rule outside a step and keep what it said for the next one.
    function outside(run) {
      const events0 = race.events, fx0 = race.fx;
      race.events = []; race.fx = [];
      run();
      record(race.fx);
      carry.events.push(...race.events); carry.fx.push(...race.fx);
      race.events = events0; race.fx = fx0;
    }

    // ------------------------------------------------------------ host: start, results
    function hostStart(seed = (Date.now() & 0x7fffff) + 1) {
      if (role === 'guest') return null;
      const humans = [{ peerId: selfId() || '', name: self.name, kart: self.kart, color: self.color }, ...seats()];
      const field = humans.map(h => [h.peerId, h.name, h.kart, h.color, 0, 0]);
      if (settings.backfill) for (let i = 0; field.length < NET.field; i++) {
        const [name, color, kart, lane] = AI_NAMES[i];
        field.push(['', name, kart, color, 1, lane]);
      }
      raceId = (raceId % 65000) + 1;
      goAt = now() + NET.countdown;
      grid = field;
      race = build(field, 0, seed, false);
      phase = 'race'; ended = false; spectator = false; firstFinish = null; events = []; carry.events.length = carry.fx.length = 0;
      race.karts.forEach((k, i) => { if (i && !field[i][4]) k.remote = true; });
      for (const m of members.values()) {
        const i = field.findIndex(f => f[0] === m.peerId);
        Object.assign(m, { kartNo: i, got: 0, lastT: -9, fix: 0, bad: 0, use: 0, dropped: false, ack: eventSeq, buffer: [], shown: null, raw: null });
        if (i > 0) { const k = race.karts[i]; m.raw = { x: k.x, z: k.z, y: k.y, i: k.i, progress: k.progress }; }
      }
      startPayload = { k: 'g', d: packJson({ id: raceId, seed, t: settings.track, tier: settings.tier, items: settings.items ? 1 : 0, at: goAt, ev: eventSeq, field }) };
      startAt = now();
      queue(startPayload);
      publish();
      changed();
      return race;
    }
    let startPayload = null;
    function build(field, me, seed, shadow) {
      return Core().createRace({ mode: 'online', track: settings.track, tier: settings.tier, items: settings.items, seed, countdown: NET.countdown,
        me, shadow, field: field.map(f => ({ name: f[1], kart: f[2], color: f[3], ai: !!f[4], lane: f[5] })) });
    }
    // Everyone still driving has finished, or half a minute has passed since the first of them did.
    function lockResults() {
      const humans = race.karts.filter((k, i) => !grid[i][4] && !(i && droppedKart(i)));
      const done = race.karts.filter((k, i) => !grid[i][4] && k.finish !== null);
      if (!done.length) return;
      firstFinish ??= race.t;
      if (!humans.every(k => k.finish !== null) && race.t - firstFinish < NET.lock) return;
      ended = true;
      const table = Core().results(race).map(r => [r.id, r.done ? 1 : 0, Math.round(r.time * 1000) / 1000, r.best === null ? 0 : Math.round(r.best * 1000) / 1000]);
      push(['end', 0, table]);
      on.results?.(tableOf(table), race);
    }
    const tableOf = table => table.map(([id, done, time, best]) => {
      const k = race.karts[id];
      return { id, me: !spectator && k === race.player, name: k.name, color: k.color, kart: k.kart, done: !!done, time, best: best || null };
    });
    const droppedKart = i => [...members.values()].some(m => m.kartNo === i && m.dropped);

    // ------------------------------------------------------------ host: friends
    function release(member) {
      const k = member.kartNo > 0 ? race?.karts[member.kartNo] : null;
      if (!k || member.dropped) return;
      member.dropped = true;
      Object.assign(k, { remote: false, ai: true, drift: false, charge: 0, held: false, itemHeld: false, lane: 0 });
    }
    function reclaim(member) {
      const k = race.karts[member.kartNo];
      member.dropped = false;
      Object.assign(k, { remote: true, ai: false });
      // The kart kept driving: their page takes over from where it is now.
      member.fix = (member.fix + 1) & 255; member.bad = 0; member.buffer = [];
      member.raw = { x: k.x, z: k.z, y: k.y, i: k.i, progress: k.progress };
    }
    function remove(peerId) {
      const member = members.get(peerId);
      if (!member) return;
      if (race && !ended) release(member);
      members.delete(peerId);
      publish();
      changed();
    }
    // A friend's pose, believed only if a kart could have done it.
    function judge(member, k, p, t) {
      const T = Core().trackOf(race.trackId), stats = Core().kartOf(k.kart), limit = 56 * (1 + (stats.speed - 5) * .015) * 1.25;
      const raw = member.raw, dt = clamp(t - Math.max(member.lastT, 0), 0, 3);
      const reject = why => {
        member.refused = why;
        if (++member.bad >= 3) { member.fix = (member.fix + 1) & 255; member.bad = 0; }
        return false;
      };
      if (t > race.t + .6) return reject('clock');
      if (Math.abs(p.v) > limit) return reject('speed');
      const step = Math.hypot(p.x - raw.x, p.z - raw.z);
      // Going back to the road is a jump, but never a gain.
      const back = p.respawning && p.progress <= raw.progress + 6;
      if (step > (back ? 80 : limit * dt + 3)) return reject('speed');
      let i = raw.i, best = Infinity;
      for (let n = -40; n <= 40; n++) {
        const j = (raw.i + n + T.nodes.length) % T.nodes.length, d = (T.nodes[j].x - p.x) ** 2 + (T.nodes[j].z - p.z) ** 2;
        if (d < best) { best = d; i = j; }
      }
      const node = T.nodes[i];
      if (best > 30 * 30 || p.y > node.y + 14 || p.y < node.y - 6) return reject('height');
      let moved = node.s - T.nodes[raw.i].s;
      if (moved > T.length / 2) moved -= T.length;
      if (moved < -T.length / 2) moved += T.length;
      const progress = raw.progress + moved;
      if (p.lap > k.lap + 1 || p.progress - progress > 60 || (p.finished && progress < race.laps * T.length - 60)) return reject('checkpoint');
      member.bad = 0;
      Object.assign(raw, { x: p.x, z: p.z, y: p.y, i, progress });
      Object.assign(k, { i, progress, side: (p.x - node.x) * node.rx + (p.z - node.z) * node.rz });
      return true;
    }
    function fromGuest(msg, k, d) {
      const id = msg.from;
      if (msg.isHost || !ctx.peers.some(p => p.peerId === id)) return;
      let member = members.get(id);
      if (k === 'b') return remove(id);
      if (k === 'h') {
        const p = unpackJson(d);
        if (!Array.isArray(p)) return;
        const fresh = !member;
        if (fresh) {
          if (members.size >= 12) return;
          member = { peerId: id, kartNo: -1, readySeq: 0, ready: false, away: true, got: 0, ack: eventSeq, fix: 0, bad: 0, use: 0, lastT: -9, buffer: [] };
          members.set(id, member);
        }
        const next = { name: cleanName(msg.name), kart: kartId(p[0]), color: cleanColor(p[1]), ready: !!p[2], away: !!p[3] };
        const differs = fresh || Object.keys(next).some(key => member[key] !== next[key]);
        if (next.ready && !member.ready) member.readySeq = ++readySeq;
        Object.assign(member, next);
        member.heard = now();
        if (p[4] === raceId) member.got = raceId;
        if (Number.isInteger(p[5]) && p[5] > member.ack && p[5] <= eventSeq) member.ack = p[5];
        // Gone back to the lobby mid-race: the AI takes the wheel.
        if (race && !ended && p[6] === raceId) release(member);
        if (differs) { publish(); changed(); } else if (fresh) publish(id);
        return;
      }
      if (!member) return;
      member.heard = now();
      if (k === 't') {
        const p = unpackJson(d);
        if (Array.isArray(p)) queue({ k: 'T', d: packJson([p[0], p[1], now()]) }, id);
        return;
      }
      const bytes = fromB64(d);
      if (!bytes || !race) return;
      try {
        const r = reader(bytes);
        if (r.u16() !== raceId) return;
        member.got = raceId;
        const kart = member.kartNo > 0 ? race.karts[member.kartNo] : null;
        if (k === 'q') {
          const no = r.u16(), back = r.u8();
          if (!kart || no === member.use) return;
          member.use = no;
          if (!kart.item || member.dropped || ended) { member.refused = 'unowned'; return; }
          outside(() => Core().useItem(race, Core().trackOf(race.trackId), kart, !!back));
          return;
        }
        if (k !== 'p' || !kart) return;
        const t = r.u32() / 1000 - 10, ack = r.u32(), fix = r.u8(), pose = readPose(r);
        if (ack > member.ack && ack <= eventSeq) member.ack = ack;
        if (member.dropped) { if (!ended) reclaim(member); return; }
        if (fix !== member.fix || t <= member.lastT || race.count > 0) return;
        if (!judge(member, kart, pose, t)) return;
        member.lastT = t;
        member.buffer.push({ t, ...pose });
        if (member.buffer.length > 12) member.buffer.shift();
        if (!ended) outside(() => Core().checkpoint(race, Core().trackOf(race.trackId), kart, Math.max(0, t)));
      } catch { /* a damaged packet is dropped; the next one carries the state again */ }
    }

    // Draw a kart 100 ms in the past: interpolate, carry on briefly, ease out any jump.
    function follow(k, buffer, seen, dt) {
      if (!buffer.length) return seen;
      const at = race.t - NET.interp;
      let i = buffer.length - 1;
      while (i > 0 && buffer[i].t > at) i--;
      const p = buffer[i], q = buffer[i + 1];
      let x, y, z, h, dir;
      if (q && at >= p.t) {
        const u = clamp((at - p.t) / (q.t - p.t || 1), 0, 1);
        x = p.x + (q.x - p.x) * u; y = p.y + (q.y - p.y) * u; z = p.z + (q.z - p.z) * u;
        h = p.h + wrap(q.h - p.h) * u; dir = p.dir + wrap(q.dir - p.dir) * u;
      } else {
        const ahead = clamp(at - p.t, 0, NET.extrapolate);
        x = p.x + Math.sin(p.dir) * p.v * ahead; y = p.y; z = p.z + Math.cos(p.dir) * p.v * ahead; h = p.h; dir = p.dir;
      }
      if (!seen) seen = { x, y, z };
      else {
        const still = !q && at - p.t > NET.extrapolate, v = still ? 0 : p.v;
        seen.x += Math.sin(p.dir) * v * dt; seen.z += Math.cos(p.dir) * v * dt;
        if (Math.hypot(x - seen.x, z - seen.z) > NET.snap) { seen.x = x; seen.z = z; }
        else { const e = Math.min(1, dt / NET.ease); seen.x += (x - seen.x) * e; seen.z += (z - seen.z) * e; }
        seen.y = y;
      }
      Object.assign(k, { x: seen.x, y: seen.y, z: seen.z, h, dir, v: p.v, steer: p.steer, drift: p.drift, driftDir: p.driftDir, charge: p.charge,
        air: p.air, trick: p.trick, boost: p.boost, boostTier: p.boost > 0 ? Math.max(1, k.boostTier) : 0, respawn: p.respawning ? .1 : 0, vy: 0 });
      return seen;
    }

    // ------------------------------------------------------------ host: snapshot
    function snapshot() {
      const w = writer();
      w.u16(raceId).u32((race.t + 10) * 1000).u8(race.karts.length);
      for (const k of race.karts) {
        writePose(w, k);
        w.u8(ITEM_IDS.indexOf(k.item || '')).u8(k.itemCount).u8(k.roll * 100).u8(k.spin * 100).u8(k.shield * 20).u8(k.emp * 100)
          .u8(k.immune * 100).u8(Math.min(255, k.incoming));
      }
      let boxes = 0;
      race.boxes.forEach((left, i) => { if (left > 0) boxes |= 1 << i; });
      w.u16(boxes).u8(race.bananas.length);
      for (const b of race.bananas) w.u16(b.id % 65536).i16(b.x * 20).i16(b.z * 20).i16(b.y * 50).u8(b.fly > 0 ? 1 : 0);
      w.u8(Math.min(6, race.rockets.length));
      for (const r of race.rockets.slice(0, 6)) w.i16(r.x * 20).i16(r.z * 20).i16(r.y * 50).angle(r.h);
      const driving = [...members.values()].filter(m => m.kartNo > 0);
      w.u8(driving.length);
      for (const m of driving) w.u8(m.kartNo).u16(m.use).u8(m.fix);
      return { k: 's', d: toB64(w.b) };
    }
    function eventPayload() {
      // Whatever nobody is still waiting for can go.
      const t = now(), waiting = [...members.values()].filter(m => !m.away && t - m.heard < NET.drop);
      if (!waiting.length) return null;
      const oldest = Math.min(...waiting.map(m => m.ack));
      events = events.filter(e => e[0] > oldest);
      let chosen = [], payload = null;
      for (const e of events) {
        const d = packJson([...chosen, e]);
        if (d.length > NET.payload - 20) break;
        chosen.push(e);
        payload = { k: 'e', d };
      }
      return payload;
    }

    // ------------------------------------------------------------ guest
    const hostNow = () => now() + offset;
    function start(info) {
      pendingStart = null;
      if (!Array.isArray(info.field) || info.field.length > NET.field || !globalThis.CircuitTracks.get(info.t)) return;
      applySettings({ track: info.t, tier: info.tier, items: !!info.items });
      raceId = info.id; got = info.id;
      lastEvent = info.ev;
      const mine = info.field.findIndex(f => f[0] === selfId());
      // Too late for the start, not in the grid, or full: watch this one.
      spectator = mine < 0 || hostNow() - info.at > .5;
      goAt = info.at - offset;
      race = build(info.field, spectator ? 0 : mine, info.seed, true);
      race.count = Math.max(.001, goAt - now());
      if (spectator && goAt < now()) { race.count = 0; race.t = now() - goAt; }
      race.karts.forEach(k => { if (spectator || k !== race.player) k.remote = true; });
      remotes = new Map(); lastSnap = -1; fixSeen = 0; uses = []; ended = false; phase = 'race';
      carry.events.length = carry.fx.length = 0;
      hello();
      on.start?.(race, { spectator });
      changed();
    }
    function readSnapshot(d) {
      const bytes = fromB64(d);
      if (!bytes || !race) return;
      try {
        const r = reader(bytes);
        if (r.u16() !== raceId) return;
        const t = r.u32() / 1000 - 10;
        if (t <= lastSnap) return;
        lastSnap = t;
        const rows = [];
        for (let i = 0, n = r.u8(); i < n; i++) rows.push([readPose(r), { item: ITEM_IDS[r.u8()] || null, itemCount: r.u8(), roll: r.u8() / 100,
          spin: r.u8() / 100, shield: r.u8() / 20, emp: r.u8() / 100, immune: r.u8() / 100, incoming: r.u8() }]);
        const boxes = r.u16(), bananas = [], rockets = [];
        for (let i = 0, n = r.u8(); i < n; i++) {
          const id = r.u16(), x = r.i16() / 20, z = r.i16() / 20, y = r.i16() / 50;
          bananas.push({ id, x, y, z, fly: r.u8(), side: 0, p: 0, age: 0, owner: -1 });
        }
        for (let i = 0, n = r.u8(); i < n; i++) rockets.push({ id: i, x: r.i16() / 20, z: r.i16() / 20, y: r.i16() / 50, h: r.angle() });
        let fix = fixSeen, done = 0;
        for (let i = 0, n = r.u8(); i < n; i++) {
          const no = r.u8(), use = r.u16(), f = r.u8();
          if (!spectator && no === race.player.id) { done = use; fix = f; }
        }
        uses = uses.filter(u => u.no > done);
        for (const [pose, state] of rows) {
          const k = race.karts[pose.id];
          if (!k) continue;
          const own = !spectator && k === race.player;
          const { incoming, ...rest } = state;
          k.incoming = incoming;
          Object.assign(k, { item: rest.item, itemCount: rest.itemCount, roll: rest.roll, shield: rest.shield, lap: pose.lap });
          if (own) {
            if (fix !== fixSeen) {
              // The host disagrees, or drove for us while we were away: take its kart.
              const T = Core().trackOf(race.trackId);
              let i = 0, best = Infinity;
              T.nodes.forEach((n, j) => { const gap = (n.x - pose.x) ** 2 + (n.z - pose.z) ** 2 + (n.y - pose.y) ** 2 * 4; if (gap < best) { best = gap; i = j; } });
              Object.assign(k, { x: pose.x, y: pose.y, z: pose.z, h: pose.h, dir: pose.dir, v: pose.v, i, progress: pose.progress,
                safeI: i, safeProgress: pose.progress, air: false, vy: 0, drift: false, charge: 0, respawn: 0 });
              fixSeen = fix;
            }
          } else {
            Object.assign(k, { spin: rest.spin, emp: rest.emp, immune: rest.immune, progress: pose.progress });
            const list = remotes.get(k.id)?.buffer || [];
            list.push({ t, ...pose });
            if (list.length > 12) list.shift();
            if (!remotes.has(k.id)) remotes.set(k.id, { buffer: list, seen: null });
            const T = Core().trackOf(race.trackId);
            let best = Infinity;
            for (let n = -30; n <= 30; n++) {
              const j = (k.i + n + T.nodes.length) % T.nodes.length, gap = (T.nodes[j].x - pose.x) ** 2 + (T.nodes[j].z - pose.z) ** 2;
              if (gap < best) { best = gap; k.i = j; }
            }
          }
        }
        race.boxes = race.boxes.map((_, i) => (boxes >> i & 1 ? 1 : 0));
        race.bananas = bananas;
        race.rockets = rockets;
      } catch { /* a damaged snapshot is skipped */ }
    }
    // Events come in order and only once; a gap waits for the resend.
    function apply([seq, id, type, kart, value]) {
      // A late spectator joins the numbering where it is.
      if (spectator && lastEvent !== null && seq > lastEvent + 1) lastEvent = seq - 1;
      if (lastEvent === null || seq !== lastEvent + 1) return;
      lastEvent = seq;
      if (!race || id !== raceId) return;
      const k = race.karts[kart];
      if (!k) return;
      if (type === 'end') { if (!ended) { ended = true; on.results?.(tableOf(value), race); } return; }
      const own = !spectator && k === race.player;
      if (type === 'hit') Object.assign(k, { spin: value[0], immune: 2, boost: 0, drift: false, charge: 0, driftDir: 0 });
      else if (type === 'block') k.shield = 0;
      else if (type === 'zapped') Object.assign(k, { emp: 2.2, immune: 2, boost: 0 });
      else if (type === 'boost' && own) { k.boost = Math.max(k.boost, value[0]); k.boostTier = value[1]; }
      else if (type === 'lap' || type === 'finallap') { k.lap = value[0]; k.lapTimes[value[0] - 1] = value[1]; }
      else if (type === 'finish') {
        k.finish = value[0]; k.lapTimes = value.slice(1); k.lap = race.laps;
        if (own) race.finished = true;
      }
      const fx = { type, kart, value };
      carry.fx.push(fx);
      if (own) carry.events.push(type);
    }
    function fromHost(k, d) {
      if (k === 'l') {
        const info = unpackJson(d);
        if (!info || !Array.isArray(info.r) || info.r.length > NET.roster || !Array.isArray(info.s)) return;
        const before = JSON.stringify([settings, roster, phase]);
        applySettings({ track: info.s[0], tier: info.s[1], items: !!info.s[2], backfill: !!info.s[3] });
        roster = info.r.filter(Array.isArray).map(r => ({ peerId: String(r[0]).slice(0, 64), name: cleanName(r[1]), kart: kartId(r[2]),
          color: cleanColor(r[3]), ready: !!r[4], host: !!r[5], slot: Number.isInteger(r[6]) ? r[6] : -1 }));
        // The host has gone back to the lobby.
        if (info.ph === 'lobby' && race && info.id === raceId) { race = null; phase = 'lobby'; spectator = false; self.ready = false; on.back?.(); hello(); }
        else if (!race) phase = info.ph === 'race' ? 'busy' : 'lobby';
        if (JSON.stringify([settings, roster, phase]) !== before) changed();
        return;
      }
      if (k === 'T') {
        const p = unpackJson(d);
        if (!Array.isArray(p)) return;
        const rtt = now() - p[1];
        if (rtt >= 0 && rtt < bestRtt) { bestRtt = rtt; offset = p[2] + rtt / 2 - now(); if (race) goAtSync(); }
        pings++;
        return;
      }
      if (k === 'g') {
        const info = unpackJson(d);
        if (!info || info.id === got || self.away) return;
        pendingStart = info;
        return;
      }
      if (k === 's') return readSnapshot(d);
      if (k === 'e') { const list = unpackJson(d); if (Array.isArray(list)) for (const e of list) apply(e); }
    }
    let goHost = 0;
    function goAtSync() { if (race && race.count > 0 && goHost) goAt = goHost - offset; }

    function receive(msg) {
      if (disposed || !online() || !msg || !msg.payload || msg.from === selfId()) return;
      const { k, d } = msg.payload;
      if (role === 'host') return fromGuest(msg, k, d);
      if (!msg.isHost || msg.from !== hostId) return;
      hostAt = now();
      closed = false;
      if (k === 'g') goHost = unpackJson(d)?.at || goHost;
      fromHost(k, d);
    }

    // ------------------------------------------------------------ one fixed step
    function tick(input = {}) {
      if (!race) return null;
      const s = race, waiting = s.count > 0, dt = Core().DT;
      // The race clock is the wall clock from GO, so every page shows the same time.
      const left = goAt - now();
      if (waiting) s.count = Math.max(left, 0) + dt;
      else s.t = Math.max(s.t, -left) - dt;
      if (role === 'guest') {
        const press = !!input.item && !itemHeld;
        itemHeld = !!input.item;
        if (press && !spectator && s.player.item && !waiting && uses.length < 3) {
          uses.push({ no: ++useNo % 65536, back: input.down ? 1 : 0 });
          useAt = -9;
        }
      }
      Core().step(s, spectator ? {} : input);
      if (role === 'host' && !waiting) {
        record(s.fx);
        for (const m of members.values()) if (m.kartNo > 0 && !m.dropped) m.shown = follow(s.karts[m.kartNo], m.buffer, m.shown, dt);
        if (!ended) lockResults();
      } else if (role !== 'host' && !waiting) {
        for (const [id, remote] of remotes) remote.seen = follow(s.karts[id], remote.buffer, remote.seen, dt);
      }
      if (spectator) s.events.length = 0;
      s.events.push(...carry.events.splice(0));
      s.fx.push(...carry.fx.splice(0));
      return s;
    }

    // ------------------------------------------------------------ once a frame
    function loseHost() {
      if (closed) return;
      closed = true;
      urgent.length = 0;
      on.hostLost?.(race);
      changed();
    }
    // The host is gone: our race becomes the real one and the AI takes every other kart.
    function continueSolo() {
      if (!race || spectator) return null;
      const solo = race;
      solo.shadow = false;
      for (const k of solo.karts) if (k !== solo.player) Object.assign(k, { remote: false, ai: true, safeI: k.i, safeProgress: k.progress });
      for (const k of solo.karts) { k.safeI = k.i; k.safeProgress = k.progress; }
      solo.rivals = solo.karts.filter(k => k !== solo.player);
      solo.bananas = []; solo.rockets = [];
      race = null; phase = 'lobby';
      skipped = raceId;
      return solo;
    }
    // rematch: the host starts again straight away, so friends stay ready.
    function endRace({ rematch = false } = {}) {
      pendingStart = null;
      if (role === 'guest') { if (race && !ended) leftRace = raceId; race = null; phase = 'lobby'; spectator = false; self.ready = false; hello(); changed(); return; }
      race = null; phase = 'lobby';
      for (const m of members.values()) { m.kartNo = -1; m.ready = rematch && m.ready; m.buffer = []; m.shown = null; }
      publish();
      changed();
    }
    function update() {
      if (disposed || !online()) return;
      const t = now();
      flush();
      if (role === 'host') {
        for (const m of members.values()) if (race && !ended && t - m.heard > NET.drop) release(m);
        for (const [id, m] of members) if (t - m.heard > NET.hostLost) remove(id);
        if (t - lobbyAt >= NET.lobby) publish();
        // Also for anyone who walks in late: they watch until the next one.
        if (race && !ended && t - startAt >= .5 && [...members.values()].some(m => !m.away && m.got !== raceId && !m.dropped)) { startAt = t; queue(startPayload); }
        if (events.length && (eventsDirty || t - eventsAt >= .25)) {
          const payload = eventPayload();
          if (payload) { eventsAt = t; eventsDirty = false; queue(payload); }
        }
        if (race && members.size && t - poseAt >= NET.pose - .004 && !urgent.length && room()) { poseAt = t; transmit(snapshot()); }
        return;
      }
      if (!closed && t - hostAt > NET.hostLost) return loseHost();
      if (closed) return;
      if (t - pingAt >= (pings < 5 ? .2 : 5)) { pingAt = t; queue({ k: 't', d: packJson([++pingNo, t]) }, hostId); }
      if (t - helloAt >= NET.hello) hello();
      if (pendingStart && offset !== null && pings >= 3 && pendingStart.id !== skipped) start(pendingStart);
      if (!race || spectator || ended) return;
      if (uses.length && t - useAt >= .4) {
        useAt = t;
        const w = writer();
        w.u16(raceId).u16(uses[0].no).u8(uses[0].back);
        queue({ k: 'q', d: toB64(w.b) }, hostId);
      }
      if (race.count <= 0 && t - poseAt >= NET.pose - .004 && !urgent.length && room()) {
        poseAt = t;
        const w = writer();
        w.u16(raceId).u32((race.t + 10) * 1000).u32(lastEvent || 0).u8(fixSeen);
        writePose(w, race.player);
        transmit({ k: 'p', d: toB64(w.b) }, hostId);
      }
    }
    function leave() {
      if (role === 'guest' && online() && hostId) transmit({ k: 'b', d: '' }, hostId);
      disposed = true;
    }

    return {
      setContext, setSettings, setSelf, view, hostStart, receive, update, tick, continueSolo, endRace, leave,
      get role() { return role; }, get race() { return race; }, get spectator() { return spectator; }, get members() { return members; },
      get closed() { return closed; },
    };
  }

  globalThis.CircuitNet = Object.freeze({ NET, create, toB64, fromB64, packJson, unpackJson, writePose, readPose, writer, reader });
})();
