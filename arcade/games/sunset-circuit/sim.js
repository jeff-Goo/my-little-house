/* HAPPY RACE · rules: physics, items, AI, laps and score. No DOM, no clock, and all chance comes from the
   seed carried in the state, so the same seed and inputs give the same race. */
const CircuitCore = (() => {
  'use strict';
  const Tracks = globalThis.CircuitTracks, { N, WALL, CURB, wrap, clamp } = Tracks;
  // The kart's centre never passes WALL_CONTACT, and less when it is turned: see reach().
  const WALL_CONTACT = 8.45, HOP = .18, SLIDE_YAW = .34;
  const DT = 1 / 60, HALF = 8, LAPS = 3, CHECKS = 6, GRAVITY = 24, RAMP_HEIGHT = 1.3, TRICK_WINDOW = .18;
  const freeze = o => { if (o && typeof o === 'object') { Object.values(o).forEach(freeze); Object.freeze(o); } return o; };

  // Stats add up to 20 on every kart; one point away from 5 is 1.5 %.
  const KARTS = freeze([
    { id: 'sunset', name: '落日', speed: 5, accel: 5, handling: 5, weight: 5, color: '#ffb23d', blurb: '样样均衡' },
    { id: 'coral', name: '珊瑚', speed: 4, accel: 7, handling: 6, weight: 3, color: '#ff6b6b', blurb: '起步飞快' },
    { id: 'owl', name: '夜枭', speed: 7, accel: 3, handling: 4, weight: 6, color: '#7c6bff', blurb: '极速王者' },
    { id: 'leopard', name: '雪豹', speed: 5, accel: 5, handling: 7, weight: 3, color: '#dfe9f5', blurb: '过弯灵巧' },
  ]);
  const ITEMS = freeze({
    turbo: { name: '氮气涡轮' }, triple: { name: '三连加速' }, rocket: { name: '追踪导弹' },
    shield: { name: '能量护盾' }, emp: { name: '闪电干扰' }, banana: { name: '路障香蕉' },
  });
  // Weights by the gap to the leader. The leader row has no rocket, triple boost or EMP.
  const ODDS = freeze({
    lead: { banana: 50, shield: 30, turbo: 20 },
    near: { banana: 24, shield: 22, turbo: 30, rocket: 20, triple: 4 },
    mid: { banana: 10, shield: 14, turbo: 26, rocket: 28, triple: 14, emp: 8 },
    far: { banana: 3, shield: 8, turbo: 16, rocket: 20, triple: 34, emp: 19 },
  });
  const TIERS = freeze({
    rookie: { name: '新手', corner: .88, drift: 1, delay: 2.5, mistakes: 2, band: .07, cruise: 38 },
    veteran: { name: '老手', corner: .95, drift: 2, delay: 1.2, mistakes: .7, band: .04, cruise: 40.4 },
    master: { name: '大师', corner: 1, drift: 3, delay: .5, mistakes: .2, band: .02, cruise: 99 },
  });
  const RIVALS = freeze([
    { name: '珊瑚号', color: '#ff6b57', lane: -3.2, kart: 'coral' }, { name: '海雾号', color: '#4fd1c5', lane: 2.8, kart: 'leopard' },
    { name: '紫藤号', color: '#a98bff', lane: 0, kart: 'owl' }, { name: '青柠号', color: '#9be35a', lane: -1.6, kart: 'sunset' },
    { name: '蜜桃号', color: '#ff8fc7', lane: 1.6, kart: 'coral' },
  ]);
  const TIER_CHARGE = [.35, .35, .7, 1], CUP_POINTS = freeze([10, 7, 5, 3, 2, 1]);
  const GRID = freeze([[-6, -3], [-2, 3.5], [-10, 3.5], [-14, -3], [-18, 3.5], [-22, -3]]);
  const tierOf = k => k >= 1 ? 3 : k >= .7 ? 2 : k >= .35 ? 1 : 0;
  const statFactor = v => 1 + (v - 5) * .015;
  const kartOf = id => KARTS.find(k => k.id === id) || KARTS[0];

  // ---------------------------------------------------------------- tracks
  const cache = new Map();
  function trackOf(id = 'coast') {
    if (cache.has(id)) return cache.get(id);
    const data = Tracks.get(id);
    if (!data) return null;
    const nodes = data.nodes, length = data.length;
    const indexAt = d => {
      let lo = 0, hi = N - 1;
      while (lo < hi) { const m = (lo + hi + 1) >> 1; if (nodes[m].s <= d) lo = m; else hi = m - 1; }
      return lo;
    };
    // World spot at distance s along the track, `side` metres left of the centre line (as the driver sees it).
    function spot(s, side = 0) {
      const d = ((s % length) + length) % length, lo = indexAt(d);
      const a = nodes[lo], b = nodes[(lo + 1) % N], t = (d - a.s) / a.step;
      return { x: a.x + (b.x - a.x) * t + a.rx * side, y: a.y + (b.y - a.y) * t - a.bank * side,
        z: a.z + (b.z - a.z) * t + a.rz * side, h: a.h + wrap(b.h - a.h) * t, i: lo };
    }
    const ramps = data.ramps.map(r => ({ ...r, s: nodes[r.i].s, lip: nodes[(r.i + r.len) % N].s }));
    const boxes = [];
    for (const i of data.itemRows) for (const side of [-4.5, -1.5, 1.5, 4.5]) {
      const n = nodes[i];
      boxes.push({ i, side, x: n.x + n.rx * side, y: n.y - n.bank * side, z: n.z + n.rz * side });
    }
    const view = Object.freeze({ ...data, spot, indexAt, ramps: freeze(ramps), boxes: freeze(boxes) });
    cache.set(id, view);
    return view;
  }
  const COAST = trackOf('coast'), LENGTH = COAST.length, PADS = COAST.pads;

  // Height the ramp adds at distance s.
  function rampLift(T, s) {
    for (const r of T.ramps) if (s >= r.s && s < r.lip) return RAMP_HEIGHT * (s - r.s) / (r.lip - r.s);
    return 0;
  }
  // Road height under a point, interpolated along and banked across.
  function groundAt(T, s, side) {
    const i = T.indexAt(s), a = T.nodes[i], b = T.nodes[(i + 1) % N], t = (s - a.s) / a.step;
    return a.y + (b.y - a.y) * t - (a.bank + (b.bank - a.bank) * t) * clamp(side, -HALF, HALF);
  }
  function nearest(nodes, x, z, hint) {
    let best = hint, dist = Infinity;
    for (let k = -12; k <= 12; k++) {
      const i = (hint + k + N) % N, d = (nodes[i].x - x) ** 2 + (nodes[i].z - z) ** 2;
      if (d < dist) { dist = d; best = i; }
    }
    return best;
  }

  /* How far a kart sticks out sideways when its nose points `angle` away from the road. The points outline the
     largest of the four models: wheels, nose, spoiler and tail. */
  const OUTLINE = freeze([[1.23, 1.52], [1.13, -1.58], [1.06, 2.4], [1.13, -2.2], [.46, -2.3]]);
  function reach(angle, flipping = false) {
    const c = Math.abs(Math.cos(angle)), s = Math.abs(Math.sin(angle));
    let out = 0;
    for (const [x, z] of OUTLINE) out = Math.max(out, x * c + z * s, x * c - z * s);
    return out + (flipping ? .36 : 0);
  }
  // Extra yaw of the drawn kart: the drift lean, or two eased turns while spinning out.
  function spinAngle(k) {
    if (!(k.spin > 0)) return 0;
    const t = clamp(1 - k.spin / (k.spinFor || 1.1), 0, 1);
    return t * t * (3 - 2 * t) * Math.PI * 4;
  }
  const drawnYaw = k => k.spin > 0 ? spinAngle(k) : k.lean;
  // The furthest side the kart's centre may take in this pose, with 5 cm to spare before the rail.
  const sideLimit = (k, roadHeading) => Math.min(WALL_CONTACT, WALL - .05 - reach(k.h + drawnYaw(k) - roadHeading, k.air && k.trick));

  // ---------------------------------------------------------------- chance
  function random(s) {                                  // mulberry32 over state.rng
    s.rng = (s.rng + 0x6d2b79f5) | 0;
    let t = Math.imul(s.rng ^ (s.rng >>> 15), 1 | s.rng);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  // ---------------------------------------------------------------- setup
  function makeKart(T, id, grid, info) {
    const [back, side] = GRID[grid], at = T.spot(T.length + back, side), stats = kartOf(info.kart);
    return {
      id, name: info.name, color: info.color, kart: stats.id, ai: info.ai, tier: info.tier, lane: info.lane,
      x: at.x, y: at.y, z: at.z, h: at.h, dir: at.h, v: 0, vy: 0, i: at.i, side, steer: 0, kx: 0, kz: 0,
      drift: false, driftDir: 0, lean: 0, charge: 0, held: false, itemHeld: false, hop: 0, boost: 0, boostTier: 0,
      air: false, airTime: 0, trickReady: 0, trick: false, lipS: -1, progress: back, check: 0, lap: 0, lapStart: 0,
      lapTimes: [], finish: null, pad: -1, off: false, wall: false, wallCool: 0, slip: 0, spin: 0, spinFor: 1.1, immune: 0, emp: 0, shield: 0,
      item: null, itemCount: 0, roll: 0, rolled: null, itemAge: 0, incoming: 0, wrong: 0, stuck: 0, respawn: 0,
      safeI: at.i, safeProgress: back, bumpCool: 0, mistake: 0, mistakeSign: 0, goal: 1, brake: 0,
    };
  }

  /* opts: track, mode ('race'|'gp'|'tt'|'online'), laps, rivals, tier, items, seed, kart, color, countdown.
     Online adds field: [{name, kart, color, ai, lane}] in grid order, me: our index, shadow: we only predict ourselves. */
  function createRace(opts = {}) {
    const mode = opts.mode || 'race', T = trackOf(opts.track || 'coast') || COAST;
    const tier = TIERS[opts.tier] ? opts.tier : 'veteran';
    const field = Array.isArray(opts.field) ? opts.field.slice(0, GRID.length) : null;
    const rivals = field ? 0 : mode === 'tt' ? 0 : clamp(Math.trunc(opts.rivals ?? 5), 0, 5);
    const stats = kartOf(opts.kart);
    const s = {
      trackId: T.id, mode, tier, laps: clamp(Math.trunc(opts.laps ?? T.laps), 1, 9), items: mode !== 'tt' && opts.items !== false,
      rng: (opts.seed ?? 1) | 0, t: 0, count: opts.countdown ?? 3, events: [], fx: [], finished: false,
      player: null, rivals: [], karts: [], boxes: [], bananas: [], rockets: [], nextId: 1,
    };
    s.player = makeKart(T, 0, 0, { name: opts.name || '你', color: opts.color || stats.color, kart: stats.id, ai: false, tier, lane: 0 });
    for (let k = 0; k < rivals; k++) {
      const r = RIVALS[k];
      s.rivals.push(makeKart(T, k + 1, k + 1, { ...r, kart: opts.stockRivals ? 'sunset' : r.kart, ai: true, tier }));
    }
    s.karts = [s.player, ...s.rivals];
    if (field) {
      s.karts = field.map((f, k) => makeKart(T, k, k, { name: f.name, kart: kartOf(f.kart).id, color: f.color || kartOf(f.kart).color,
        ai: !!f.ai, tier, lane: f.lane || 0 }));
      s.player = s.karts[opts.me ?? 0] || s.karts[0];
      s.rivals = s.karts.filter(k => k !== s.player);
      s.online = true;
      s.shadow = !!opts.shadow;
    }
    if (s.items) s.boxes = T.boxes.map(() => 0);        // seconds until each box returns
    return s;
  }
  // The original quick race: coast, three laps, three rivals, no items, the stock kart for everyone.
  const create = () => createRace({ rivals: 3, items: false, stockRivals: true });

  const ahead = (a, b) => b.finish !== null ? (a.finish !== null && a.finish < b.finish)
    : a.finish !== null || a.progress > b.progress;
  const rank = (s, me = s.player) => 1 + s.karts.filter(k => k !== me && ahead(k, me)).length;
  const score = (seconds, place) => Math.max(100, Math.round(1200 - seconds * 6 + (4 - place) * 200));

  // ---------------------------------------------------------------- shared effects
  function emit(s, k, type, value) {
    s.fx.push({ type, kart: k.id, value });
    if (k === s.player) s.events.push(type);
  }
  function boost(s, k, seconds, tier) {                 // the longer boost wins; speed never stacks
    if (seconds > k.boost) k.boost = seconds;
    k.boostTier = tier;
    emit(s, k, 'boost', tier);
  }
  // Returns 'hit', 'block' or 'immune'.
  function hit(s, k, spin) {
    if (k.finish !== null || k.immune > 0 || k.respawn > 0) return 'immune';
    if (k.shield > 0) { k.shield = 0; emit(s, k, 'block'); return 'block'; }
    k.spin = k.spinFor = spin; k.immune = 2; k.boost = 0; k.drift = false; k.charge = 0; k.driftDir = 0;
    emit(s, k, 'hit');
    return 'hit';
  }
  function respawn(s, k, why = 'reset') {
    if (k.respawn > 0) return;
    k.respawn = 1.2; k.v = 0; k.drift = false; k.charge = 0; k.boost = 0; k.kx = k.kz = 0;
    emit(s, k, 'respawn', why);
  }
  function putBack(T, k) {
    const n = T.nodes[k.safeI];
    k.i = k.safeI; k.progress = k.safeProgress; k.x = n.x; k.z = n.z; k.y = n.y; k.h = k.dir = n.h; k.side = 0;
    k.v = 41 * statFactor(kartOf(k.kart).speed) * .4; k.vy = 0; k.air = false; k.trick = false; k.immune = Math.max(k.immune, 1.5);
    k.steer = 0; k.lean = 0; k.wrong = 0; k.stuck = 0;
  }

  // ---------------------------------------------------------------- items
  function addBanana(s, b) {
    s.bananas.push(b);
    if (s.bananas.length > 12) s.bananas.shift();
  }
  function rollItem(s, k) {
    const leader = Math.max(...s.karts.map(q => q.progress)), gap = leader - k.progress;
    const row = rank(s, k) === 1 ? ODDS.lead : gap < 25 ? ODDS.near : gap < 80 ? ODDS.mid : ODDS.far;
    let total = 0;
    for (const id in row) total += row[id];
    let pick = random(s) * total;
    for (const id in row) if ((pick -= row[id]) < 0) return id;
    return 'turbo';
  }
  function giveItem(k, id) { k.item = id; k.itemCount = id === 'triple' ? 3 : 1; k.itemAge = 0; k.roll = 0; k.rolled = null; }
  function useItem(s, T, k, back) {
    const id = k.item;
    if (!id || k.spin > 0 || k.respawn > 0) return false;
    if (id === 'turbo') boost(s, k, 1.4, 2);
    else if (id === 'triple') boost(s, k, .7, 1);
    else if (id === 'shield') { k.shield = 6; emit(s, k, 'shield'); }
    else if (id === 'emp') {
      emit(s, k, 'emp');
      for (const q of s.karts) {
        const gap = q.progress - k.progress;
        if (q === k || gap <= 0 || gap > 120 || q.finish !== null || q.immune > 0) continue;
        if (q.shield > 0) { q.shield = 0; emit(s, q, 'block'); continue; }
        q.emp = 2.2; q.immune = 2; q.boost = 0;
        emit(s, q, 'zapped');
      }
    } else if (id === 'rocket') {
      let target = null;
      for (const q of s.karts) if (q !== k && q.finish === null && q.progress > k.progress && (!target || q.progress < target.progress)) target = q;
      const p = k.progress + 3, at = T.spot(p, k.side);
      s.rockets.push({ id: s.nextId++, owner: k.id, target: target ? target.id : -1, p, side: k.side, x: at.x, y: at.y, z: at.z, h: at.h,
        speed: Math.max(62, k.v + 22), life: 7 });
      emit(s, k, 'rocket');
      if (target) emit(s, target, 'lock');
    } else if (id === 'banana') {
      const p = k.progress + (back ? -3.5 : 4), at = T.spot(p, k.side);
      addBanana(s, { id: s.nextId++, owner: k.id, p, side: k.side, x: at.x, y: at.y, z: at.z, fly: back ? 0 : .7, age: 0 });
      emit(s, k, 'drop');
    }
    if (--k.itemCount <= 0) { k.item = null; k.itemCount = 0; }
    k.itemAge = 0;
    return true;
  }
  function stepItems(s, T) {
    for (let b = 0; b < s.boxes.length; b++) {
      if (s.boxes[b] > 0) { s.boxes[b] -= DT; continue; }
      const box = T.boxes[b];
      for (const k of s.karts) {
        if (k.finish !== null || k.respawn > 0) continue;
        const dx = k.x - box.x, dz = k.z - box.z;
        if (dx * dx + dz * dz > 4.4 || Math.abs(k.y - box.y) > 3) continue;
        s.boxes[b] = 4;
        emit(s, k, 'pickup');
        if (!k.item && k.roll <= 0) { k.roll = 1.1; k.rolled = rollItem(s, k); }
        break;
      }
    }
    for (let n = s.bananas.length - 1; n >= 0; n--) {
      const b = s.bananas[n];
      b.age += DT;
      if (b.fly > 0) {                                   // thrown ahead along the road
        b.fly -= DT; b.p += 36 * DT;
        const at = T.spot(b.p, b.side);
        b.x = at.x; b.z = at.z; b.y = at.y + Math.max(0, Math.sin(Math.PI * clamp(b.fly / .7, 0, 1)) * 2.4);
      }
      for (const k of s.karts) {
        if (k.finish !== null || (k.id === b.owner && b.age < .8)) continue;
        const dx = k.x - b.x, dz = k.z - b.z;
        if (dx * dx + dz * dz > 2.9 || Math.abs(k.y - b.y) > 2) continue;
        hit(s, k, .9);
        s.bananas.splice(n, 1);
        break;
      }
    }
    for (const k of s.karts) k.incoming = 0;
    for (let n = s.rockets.length - 1; n >= 0; n--) {
      const r = s.rockets[n], target = r.target >= 0 ? s.karts[r.target] : null;
      r.life -= DT;
      r.p += r.speed * DT;
      if (target) r.side += clamp(target.side - r.side, -9 * DT, 9 * DT);
      const at = T.spot(r.p, clamp(r.side, -WALL_CONTACT, WALL_CONTACT));
      r.x = at.x; r.y = at.y; r.z = at.z; r.h = at.h;
      let gone = r.life <= 0 || (!target && r.life < 4);
      const blocker = s.bananas.findIndex(b => b.fly <= 0 && (b.x - r.x) ** 2 + (b.z - r.z) ** 2 < 7 && Math.abs(b.y - r.y) < 2);
      if (!gone && blocker >= 0) { s.bananas.splice(blocker, 1); gone = true; emit(s, s.karts[r.owner], 'boom'); }
      if (!gone && target) {
        const left = target.progress - r.p;
        if (left <= 1.5) { hit(s, target, 1.1); emit(s, s.karts[r.owner], 'boom'); gone = true; }
        else target.incoming = target.incoming ? Math.min(target.incoming, left) : left;
      }
      if (gone) s.rockets.splice(n, 1);
    }
  }

  // ---------------------------------------------------------------- driving
  /* The guardrail holds the whole kart, not its centre, and never grabs: the kart is set back on the road side,
     turned along the road and nudged inwards. The first touch costs 6 %, holding on only a light scrape. */
  function guardrail(s, k, n, side) {
    const over = Math.abs(side) - sideLimit(k, n.h), out = Math.sign(side);
    if (over <= 0) { if (over < -.5) k.wall = false; return side; }
    k.x -= n.rx * out * over; k.z -= n.rz * out * over;
    const ahead = Math.cos(k.dir - n.h) >= 0, tangent = ahead ? n.h : wrap(n.h + Math.PI), inward = ahead ? -out : out;
    const into = -wrap(k.dir - tangent) * inward;                  // > 0 while driving at the rail
    if (into > -.05) k.dir = wrap(tangent + inward * .05);
    const nose = wrap(k.h - tangent);
    if (nose * inward < 0 && k.spin <= 0) k.h = wrap(tangent + nose * (k.wall ? .8 : .45));
    if (!k.wall && k.wallCool <= 0) {
      const speed = clamp(Math.abs(k.v) / 41, 0, 1);
      k.v *= .94; k.wallCool = .3;
      k.kx = -n.rx * out * 2.6 * speed; k.kz = -n.rz * out * 2.6 * speed;
      if (k.drift) k.charge *= .6;
      emit(s, k, 'bump', out);
    } else k.v *= 1 - .2 * DT;
    k.wall = true;
    return side - out * over;
  }
  // After karts have pushed each other, nobody may be left inside a rail.
  function confine(T, k) {
    const n = T.nodes[k.i], side = (k.x - n.x) * n.rx + (k.z - n.z) * n.rz, over = Math.abs(side) - sideLimit(k, n.h);
    if (over <= 0 || over > 7) return;
    k.x -= n.rx * Math.sign(side) * over; k.z -= n.rz * Math.sign(side) * over;
    k.side = side - Math.sign(side) * over;
  }
  function drive(s, T, k, input, band) {
    const nodes = T.nodes, length = T.length, stats = kartOf(k.kart);
    if (k.immune > 0) k.immune -= DT;
    if (k.shield > 0) k.shield -= DT;
    if (k.emp > 0) k.emp -= DT;
    if (k.hop > 0) k.hop -= DT;
    if (k.bumpCool > 0) k.bumpCool -= DT;
    if (k.wallCool > 0) k.wallCool -= DT;
    if (k.respawn > 0) { if ((k.respawn -= DT) <= 0) { k.respawn = 0; putBack(T, k); } return; }
    if (!s.shadow && k.roll > 0 && (k.roll -= DT) <= 0) { giveItem(k, k.rolled); emit(s, k, 'ready'); }
    if (k.item) k.itemAge += DT;
    if (input.reset) return respawn(s, k);
    const itemPress = !!input.item && !k.itemHeld;
    k.itemHeld = !!input.item;
    if (itemPress && !s.shadow) useItem(s, T, k, !!input.down);       // a guest asks the host instead

    const spinning = k.spin > 0;
    if (spinning) k.spin -= DT;
    // Positive steer turns LEFT: the heading grows counter-clockwise, which is screen left behind the kart.
    const raw = spinning ? 0 : Number.isFinite(input.steer) ? clamp(input.steer, -1, 1) : (input.left ? 1 : 0) - (input.right ? 1 : 0);
    k.steer += clamp(raw - k.steer, -9 * DT, 9 * DT);
    const held = !!input.drift && !spinning, press = held && !k.held;
    k.held = held;

    // Ramp trick: the button within 180 ms either side of the lip.
    if (press) {
      if (k.air && k.airTime <= TRICK_WINDOW && k.lipS >= 0) { k.trick = true; emit(s, k, 'trick'); }
      else if (!k.air && k.v > 10) k.trickReady = TRICK_WINDOW + DT;      // this step already counts down once
    }
    if (k.trickReady > 0) k.trickReady -= DT;

    // Three-tier drift: hop on press, the direction is locked, release for the boost.
    if (press && !k.air) k.hop = HOP;
    if (k.drift) {
      if (!held || k.v <= 12 || spinning) {
        const tier = tierOf(k.charge);
        if (!held && !spinning && k.charge > .2) boost(s, k, [.35, .7, 1.2, 1.9][tier], Math.max(1, tier));
        k.drift = false; k.charge = 0; k.driftDir = 0;
      } else {
        const before = tierOf(k.charge);
        if (!k.air) k.charge = Math.min(1, k.charge + DT * (.25 + .30 * Math.abs(k.steer)));
        if (tierOf(k.charge) > before) emit(s, k, 'tier', before + 1);
      }
    } else if (held && !k.air && k.v > 12 && raw !== 0) {
      k.drift = true; k.driftDir = Math.sign(raw); k.charge = 0; emit(s, k, 'drift');
    }

    const old = nodes[k.i];
    k.side = (k.x - old.x) * old.rx + (k.z - old.z) * old.rz;
    k.off = !k.air && Math.abs(k.side) > CURB;
    const fast = k.boost > 0;
    const top = (fast ? 56 : 41) * statFactor(stats.speed) * (k.off && !fast ? .55 : 1) * (k.emp > 0 ? .7 : 1) * band;
    const pull = statFactor(stats.accel);
    if (fast) { k.boost = Math.max(0, k.boost - DT); k.v += 34 * DT; } else k.boostTier = 0;
    if (!k.air) {
      if (input.up && !spinning) k.v += 17 * pull * DT * Math.max(0, 1 - k.v / (top + 6));
      if (input.down && !spinning) k.v -= (k.v > 0 ? 34 : 9) * DT;
      k.v -= k.v * (spinning ? 1.1 : input.up ? .02 : .45) * DT;
      k.v -= 9.8 * old.slope * Math.cos(k.dir - old.h) * .55 * DT;
    }
    if (k.v > top) k.v -= (k.v - top) * 2.5 * DT;
    k.v = clamp(k.v, -12, 60);

    const grip = clamp(Math.abs(k.v) / 9, 0, 1) * Math.sign(k.v || 1);
    const yaw = k.drift ? k.driftDir * (1.15 + .6 * k.steer * k.driftDir) : k.steer * (1.75 - clamp(k.v, 0, 45) * .008);
    // During the little drift hop the tyres have barely touched down, so the nose only starts to come round.
    k.h = wrap(k.h + yaw * grip * statFactor(stats.handling) * (k.air ? .3 : k.drift && k.hop > 0 ? .3 : 1) * DT);
    k.dir = wrap(k.dir + wrap(k.h - k.dir) * Math.min(1, (k.drift ? 3.4 : k.air ? 2 : 13) * DT));
    k.lean += ((k.drift ? k.driftDir * SLIDE_YAW : 0) - k.lean) * 8 * DT;
    k.x += (Math.sin(k.dir) * k.v + k.kx) * DT;
    k.z += (Math.cos(k.dir) * k.v + k.kz) * DT;
    k.kx -= k.kx * Math.min(1, 6 * DT); k.kz -= k.kz * Math.min(1, 6 * DT);

    const before = nodes[k.i].s, beforeProgress = k.progress;
    k.i = nearest(nodes, k.x, k.z, k.i);
    const n = nodes[k.i];
    let side = (k.x - n.x) * n.rx + (k.z - n.z) * n.rz;
    const along = (k.x - n.x) * Math.sin(n.h) + (k.z - n.z) * Math.cos(n.h);
    let moved = n.s - before;
    if (moved > length / 2) moved -= length;
    if (moved < -length / 2) moved += length;
    k.progress += moved;
    if (Math.abs(side) > WALL + 7 || Math.abs(along) > 25) return respawn(s, k, 'world');

    const here = ((n.s + along) % length + length) % length;
    const lift = Math.abs(side) <= HALF ? rampLift(T, here) : 0;
    side = guardrail(s, k, n, side);
    k.side = side;

    const ground = groundAt(T, here, side) + lift;
    // Leaving a ramp lip: only when driving forward across it on the road.
    let lipped = false;
    for (const r of T.ramps) {
      const was = beforeProgress, past = ((here - r.lip) % length + length) % length;
      if (!k.air && past < 3 && k.lipS !== r.lip && k.v > 14 && Math.abs(side) <= HALF && k.progress >= was) {
        k.air = true; k.airTime = 0; k.lipS = r.lip; lipped = true;
        k.vy = clamp(k.v * .25, 8.4, 15.6);
        k.y = ground + RAMP_HEIGHT;
        k.trick = k.trickReady > 0;
        if (k.drift) { k.drift = false; k.charge = 0; k.driftDir = 0; }
        emit(s, k, 'ramp');
        if (k.trick) emit(s, k, 'trick');
      } else if (!k.air && k.lipS === r.lip && past > 40) k.lipS = -1;
    }
    if (k.air) {
      if (!lipped) k.airTime += DT;
      k.vy -= GRAVITY * DT; k.y += k.vy * DT;
      if (k.y <= ground && k.vy <= 0) {
        k.y = ground; k.air = false; k.vy = 0;
        emit(s, k, 'land');
        if (k.trick) { k.trick = false; boost(s, k, .8, 2); }
      }
    } else if (ground < k.y + k.vy * DT - .12) {         // the road fell away
      k.air = true; k.airTime = 0; k.lipS = -1;
    } else { k.vy = clamp((ground - k.y) / DT, -20, 20); k.y = ground; }

    const pad = T.pads.findIndex(i => Math.abs(i - k.i) < 4);
    if (pad >= 0 && k.pad !== pad && Math.abs(side) < 4 && !k.air) boost(s, k, .8, 1);
    k.pad = pad;

    if (!k.air && Math.abs(side) <= HALF) { k.safeI = k.i; k.safeProgress = k.progress; }
    k.wrong = Math.cos(k.dir - n.h) < -.3 && k.v > 5 ? k.wrong + DT : 0;

    if (!s.shadow) checkpoint(s, T, k, s.t);             // a guest hears its laps from the host
  }
  // Checkpoints must be taken in order; a lap only counts after all of them.
  function checkpoint(s, T, k, t) {
    if (k.finish !== null) return;
    const next = (k.check + 1) % CHECKS, gate = Math.floor(N * next / CHECKS);
    if ((k.i - gate + N) % N < 16 && Math.abs(k.side) <= WALL && k.progress > (k.lap * CHECKS + k.check) * T.length / CHECKS) {
      k.check = next;
      if (next === 0) {
        k.lap++; k.lapTimes.push(t - k.lapStart); k.lapStart = t;
        if (k.lap === s.laps) { k.finish = t; if (k === s.player) s.finished = true; emit(s, k, 'finish'); }
        else emit(s, k, k.lap === s.laps - 1 ? 'finallap' : 'lap');
      } else emit(s, k, 'check');
    }
  }
  // A friend's kart is driven on their machine; the host only runs its clocks.
  function tickRemote(s, k) {
    for (const key of ['immune', 'shield', 'emp', 'spin', 'bumpCool']) if (k[key] > 0) k[key] -= DT;
    if (k.roll > 0 && (k.roll -= DT) <= 0) { giveItem(k, k.rolled); emit(s, k, 'ready'); }
    if (k.item) k.itemAge += DT;
  }

  // ---------------------------------------------------------------- AI: same physics, only the buttons differ
  function think(s, T, k) {
    const tier = TIERS[k.tier] || TIERS.veteran, nodes = T.nodes;
    const here = nodes[k.i].s + (k.x - nodes[k.i].x) * Math.sin(nodes[k.i].h) + (k.z - nodes[k.i].z) * Math.cos(nodes[k.i].h);
    // Curvature ahead, in radians per metre.
    let sharp = 0, mean = 0;
    for (let d = 4; d <= 36; d += 8) {
      const n = nodes[T.indexAt(((here + d) % T.length + T.length) % T.length)], c = n.curve / n.step;
      if (d <= 28) mean += c / 4;
      if (Math.abs(c) > Math.abs(sharp)) sharp = c;
    }
    let line = clamp(mean * 150, -4.2, 4.2);
    line += k.lane * (1 - Math.abs(line) / 5);
    if (s.items && !k.item && k.roll <= 0) {             // lean towards a box that is still there
      for (let b = 0; b < T.boxes.length; b++) {
        const box = T.boxes[b], d = ((nodes[box.i].s - here) % T.length + T.length) % T.length;
        if (s.boxes[b] <= 0 && d < 30 && Math.abs(box.side - line) < 2.2) { line = box.side; break; }
      }
    }
    for (const b of s.bananas) {                         // steer round bananas
      const d = b.p - k.progress;
      if (d > 0 && d < 24 && Math.abs(b.side - line) < 2 && k.tier !== 'rookie') line = b.side + (b.side > 0 ? -2.8 : 2.8);
    }
    for (const r of T.ramps) {
      const d = ((r.lip - here) % T.length + T.length) % T.length;
      if (d < 40) line = clamp(line, -2, 2);
    }
    if (k.mistake > 0) k.mistake -= DT;
    else if (random(s) < tier.mistakes * DT / 22) { k.mistake = .55; k.mistakeSign = random(s) < .5 ? -1 : 1; }
    if (k.mistake > 0) line = clamp(line + k.mistakeSign * 4.5, -7, 7);

    const aim = T.spot(here + 7 + Math.max(0, k.v) * .28, clamp(line, -6.5, 6.5));
    const diff = wrap(Math.atan2(aim.x - k.x, aim.z - k.z) - k.dir);
    const want = diff * 3.2;                             // wanted yaw rate
    const turn = Math.abs(sharp);
    const limit = turn > .004 ? Math.max(17, 1.75 * statFactor(kartOf(k.kart).handling) / turn * tier.corner) : 99;
    // Cautious drivers lift on the straights; nobody is ever given more than the kart has.
    const input = { up: k.v < limit + 1 && (k.v < tier.cruise * statFactor(kartOf(k.kart).speed) || k.boost > 0), down: k.v > limit + 5, steer: clamp(want * .9, -1, 1), drift: false };

    if (k.drift) {
      const d = k.driftDir, goal = TIER_CHARGE[k.goal];
      const inner = k.side * d;                          // distance towards the inside wall
      const done = k.charge >= goal && (Math.abs(mean) < .014 || k.charge >= goal + .12);
      input.drift = !done && want * d > -.35 && inner < 5.6 && !(Math.abs(mean) < .006 && k.charge > .38);
      input.steer = clamp((want * d - 1.15) / .6, -1, 1) * d;
    } else if (turn > .018 && Math.abs(mean) > .014 && k.v > 22 && Math.sign(diff) === Math.sign(mean) && Math.abs(diff) > .05
      && !k.air && k.side * Math.sign(mean) < 4 && k.mistake <= 0) {
      k.goal = tier.drift === 3 && turn < .03 ? 2 : tier.drift;     // purple only where the corner is tight enough to hold it
      input.drift = true;
      input.steer = Math.sign(mean);
    }
    // Trick off the ramps.
    for (const r of T.ramps) {
      const d = ((r.lip - here) % T.length + T.length) % T.length;
      if (!k.drift && d < k.v * .1 && d > 0 && k.tier !== 'rookie' && !k.air) input.drift = true;
    }
    // Items, after a human-like pause.
    if (k.item && k.finish === null && (k.itemAge > tier.delay || (k.incoming > 0 && k.incoming < 45))) {
      let front = Infinity, behind = Infinity;
      for (const q of s.karts) {
        const d = q.progress - k.progress;
        if (q === k || q.finish !== null) continue;
        if (d > 0) front = Math.min(front, d); else behind = Math.min(behind, -d);
      }
      const straight = turn < .012, patient = k.itemAge > tier.delay + 6;
      const use = k.item === 'turbo' || k.item === 'triple' ? straight || patient
        : k.item === 'shield' ? true
        : k.item === 'rocket' ? front < 160 || patient
        : k.item === 'emp' ? front < 120 || patient
        : behind < 25 || front < 30 || patient || k.incoming > 0;
      if (use && !k.itemHeld) {
        input.item = true;
        if (k.item === 'banana' && (behind < 25 || k.incoming > 0 || !(front < 30))) input.down = true;
      }
    }
    k.stuck = k.v < 5 && k.spin <= 0 && k.respawn <= 0 ? k.stuck + DT : 0;
    if (k.stuck > 2.5 || k.wrong > 1.5) input.reset = true;
    return input;
  }

  const AXLE = 1.1;                                      // each kart is two circles, so noses never sink into tails
  function bumps(s) {
    for (let a = 0; a < s.karts.length; a++) for (let b = a + 1; b < s.karts.length; b++) {
      const p = s.karts[a], q = s.karts[b];
      if (p.respawn > 0 || q.respawn > 0 || Math.abs(p.y - q.y) > 2) continue;
      if (Math.abs(p.x - q.x) + Math.abs(p.z - q.z) > 7) continue;
      let dx = 0, dz = 0, d = Infinity;
      for (let e = -1; e <= 1; e += 2) for (let f = -1; f <= 1; f += 2) {
        const ex = p.x + Math.sin(p.h) * AXLE * e - q.x - Math.sin(q.h) * AXLE * f, ez = p.z + Math.cos(p.h) * AXLE * e - q.z - Math.cos(q.h) * AXLE * f;
        const far = Math.hypot(ex, ez);
        if (far < d) { d = far; dx = ex; dz = ez; }
      }
      if (d >= 2.4 || d < .01) continue;
      const mp = statFactor(kartOf(p.kart).weight) ** 4, mq = statFactor(kartOf(q.kart).weight) ** 4;
      const sp = mq / (mp + mq), sq = mp / (mp + mq), ux = dx / d, uz = dz / d, over = 2.4 - d;
      if (!p.remote) { p.x += ux * over * sp; p.z += uz * over * sp; }
      if (!q.remote) { q.x -= ux * over * sq; q.z -= uz * over * sq; }
      // An impulse of at most 3 m/s sideways; contact never spins anyone.
      for (const [k, sign, share] of [[p, 1, sp], [q, -1, sq]]) {
        k.kx = clamp(k.kx + sign * ux * over * share * 8, -3, 3);
        k.kz = clamp(k.kz + sign * uz * over * share * 8, -3, 3);
        k.v *= .996;
      }
      if (over > .25 && p.bumpCool <= 0 && q.bumpCool <= 0) {
        p.bumpCool = q.bumpCool = .4;
        emit(s, p, 'bump'); emit(s, q, 'bump');
      }
    }
  }
  function slipstream(s) {
    for (const k of s.karts) {
      if (k.remote) continue;
      let drafting = false;
      if (k.v > 20 && !k.air && k.boost <= 0) for (const q of s.karts) {
        if (q === k || Math.abs(q.y - k.y) > 2) continue;
        const dx = q.x - k.x, dz = q.z - k.z, fwd = dx * Math.sin(k.h) + dz * Math.cos(k.h), lat = dx * Math.cos(k.h) - dz * Math.sin(k.h);
        if (fwd > .5 && fwd <= 14 && Math.abs(lat) <= 1.6) { drafting = true; break; }
      }
      k.slip = drafting ? k.slip + DT : Math.max(0, k.slip - DT * 2);
      if (k.slip >= .9) { k.slip = 0; emit(s, k, 'slip'); boost(s, k, 1, 1); }
    }
  }
  // Honest rubber band: a small change of top speed, towards the human.
  function bandOf(s, k) {
    if (!k.ai || s.player.ai || s.online) return 1;       // online races have no rubber band
    return 1 + clamp((s.player.progress - k.progress) / 150, -1, 1) * (TIERS[k.tier] || TIERS.veteran).band;
  }

  /* input: up, down, left, right (or steer -1..1), drift, item, reset. */
  function step(s, input = {}) {
    s.events = [];
    s.fx = [];
    if (s.count > 0) {
      const before = Math.ceil(s.count);
      s.count -= DT;
      s.player.held = !!input.drift;
      if (s.count <= 0) s.events.push('go');
      else if (Math.ceil(s.count) !== before) s.events.push('beep');
      return s;
    }
    s.t += DT;
    const T = trackOf(s.trackId);
    for (const k of s.karts) {
      if (k.remote) { if (!s.shadow) tickRemote(s, k); continue; }
      const auto = k.ai || k.finish !== null;            // a finished kart cruises round on its own
      const cmd = auto ? think(s, T, k) : k === s.player ? input : {};      // others are driven from elsewhere
      if (k.finish !== null && k.v > 24) cmd.up = false;
      drive(s, T, k, cmd, bandOf(s, k));
    }
    bumps(s);
    for (const k of s.karts) if (!k.remote && k.respawn <= 0) confine(T, k);
    slipstream(s);
    if (s.items && !s.shadow) stepItems(s, T);
    return s;
  }

  // ---------------------------------------------------------------- results and the cup
  function results(s) {
    const T = trackOf(s.trackId);
    return s.karts.map(k => ({ id: k.id, me: k === s.player, name: k.name, color: k.color, kart: k.kart, done: k.finish !== null,
      time: k.finish ?? s.t + Math.max(0, s.laps * T.length - k.progress) / 36, best: k.lapTimes.length ? Math.min(...k.lapTimes) : null }))
      .sort((a, b) => a.time - b.time || a.id - b.id);
  }
  const cup = Object.freeze({
    create: (opts = {}) => ({ round: 0, tracks: [...Tracks.UNLOCKED], points: {}, scores: [], opts: { ...opts } }),
    race: c => createRace({ ...c.opts, mode: 'gp', track: c.tracks[c.round], seed: (c.opts.seed ?? 1) + c.round * 977 }),
    record(c, s) {
      const table = results(s);
      table.forEach((r, place) => { c.points[r.id] = (c.points[r.id] || 0) + (CUP_POINTS[place] || 0); });
      c.scores.push(score(s.player.finish ?? table.find(r => r.me).time, rank(s)));
      c.round++;
      return c;
    },
    done: c => c.round >= c.tracks.length,
    standings: c => Object.entries(c.points).map(([id, points]) => ({ id: +id, points })).sort((a, b) => b.points - a.points || a.id - b.id),
    score: c => Math.round(c.scores.reduce((n, v) => n + v, 0) / Math.max(1, c.scores.length)),
  });

  return Object.freeze({ DT, N, HALF, WALL, CURB, WALL_CONTACT, HOP, LAPS, CHECKS, LENGTH, PADS, track: COAST.nodes, spot: COAST.spot,
    create, step, rank, score, wrap,
    createRace, trackOf, results, cup, giveItem, useItem, hit, respawn, rollItem, rampLift, think, checkpoint, emit, reach, spinAngle, sideLimit, groundAt,
    KARTS, ITEMS, TIERS, RIVALS, CUP_POINTS, RAMP_HEIGHT, kartOf, tierOf });
})();
globalThis.CircuitCore = CircuitCore;
