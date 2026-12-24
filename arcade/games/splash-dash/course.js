/* Turns a track from tracks.js into a course. +z runs down it, x is sideways and the water lies below.
   Players never change the world: everything that moves is pose(obstacle, t, seed) with t = seconds
   since GO, so every client and every AI sees the same course. DashCourse itself is the classic track;
   DashCourse.get(id) gives any of them. Needs tracks.js. No DOM, no THREE. */
(() => {
  'use strict';
  const WATER_Y = -1.2;
  const LANES = Object.freeze([-4, -2, 0, 2, 4]);
  const STOP_SECONDS = 2.5;
  const GLOVE = Object.freeze({ period: 3.1, telegraph: 0.45, out: 0.18, hold: 0.8, back: 0.4, rest: -2.2, reach: 1.3 });
  // Fading pads: full, shrinking, gone, growing back. The rim flashes for `warn` seconds before it shrinks.
  const PAD = Object.freeze({ period: 4.2, full: 2.2, shrink: 0.8, gone: 0.8, grow: 0.4, warn: 0.6 });

  // A 32-bit integer mix: the same (seed, k) gives the same number on every machine.
  function hash(seed, k) {
    let h = (Math.imul(seed | 0, 0x9e3779b1) ^ Math.imul((k | 0) + 0x7f4a7c15, 0x85ebca6b)) >>> 0;
    h = Math.imul(h ^ (h >>> 16), 0x7feb352d) >>> 0;
    h = Math.imul(h ^ (h >>> 15), 0x846ca68b) >>> 0;
    return (h ^ (h >>> 16)) >>> 0;
  }
  const unit = (seed, k) => hash(seed, k) / 4294967296;
  const smooth = u => u * u * (3 - 2 * u);
  const wrap = (v, m) => ((v % m) + m) % m;
  const spot = (x, y, z) => Object.freeze({ x, y, z });
  const freeze = o => Object.freeze({ ...o });

  const geyserTop = (o, t) => {
    const u = wrap(t + o.offset, o.period);
    const k = u < 0.9 ? 0 : u < 1.5 ? smooth((u - 0.9) / 0.6) : u < 2.4 ? 1 : 1 - smooth((u - 2.4) / 0.6);
    return o.low + k * (o.high - o.low);
  };
  const ballAt = (o, t) => ({ x: o.x + Math.sin(t * 1.7 + o.i * 1.3) * 0.2, y: o.y, z: o.z + Math.sin(t * 2.3 + o.i) * 0.15, r: o.r });
  const padRadius = (o, t) => {
    const u = wrap(t + o.offset, PAD.period);
    if (u < PAD.full) return o.r;
    if (u < PAD.full + PAD.shrink) return o.r * (1 - (u - PAD.full) / PAD.shrink);
    if (u < PAD.full + PAD.shrink + PAD.gone) return 0;
    return o.r * (u - PAD.full - PAD.shrink - PAD.gone) / PAD.grow;
  };
  const padWarns = (o, t) => {
    const u = wrap(t + o.offset, PAD.period);
    return u >= PAD.full - PAD.warn && u < PAD.full;
  };
  // A shutter is up while its button's stop lasts.
  const gateOpen = (g, t, world) => {
    const stop = world?.stops[g.button];
    return !!stop && t >= stop.from && t < stop.until;
  };

  function build(def) {
    const HILL = Object.freeze({ ...def.hill }), BOOSTER = Object.freeze({ ...def.booster, z0: HILL.z0, z1: HILL.z1 });
    const TOP = HILL.top, BELL_Y = def.bellY, LENGTH = def.length, STAGES = Object.freeze(def.stages.map(freeze));
    const rampY = z => HILL.base + (Math.max(HILL.z0, Math.min(HILL.z1, z)) - HILL.z0) * HILL.slope;

    // ---- static decks: { x0, x1, z0, z1, y, y1, kind }; y1 is a ramp's height at z1.
    const SOLIDS = Object.freeze(def.solids.map(s => Object.freeze({ x0: s.x0, x1: s.x1, z0: s.z0, z1: s.z1,
      y: s.ramp ? rampY(s.z0) : s.y, y1: s.ramp ? rampY(s.z1) : s.y, kind: s.kind })));

    // ---- moving things
    const list = (type, items = []) => items.map((o, i) => Object.freeze({ id: `${type}-${i}`, type, i, ...o, ...(o.to && { to: freeze(o.to) }) }));
    const OBSTACLES = Object.freeze(['turntable', 'sweeper', 'glove', 'ball', 'melons', 'carousel', 'geyser', 'rope', 'pad']
      .flatMap(type => list(type, def.obstacles[type])));
    const OVERHEADS = Object.freeze(def.overheads.map(freeze));
    const overheadBase = (o, z) => (o.ramp ? rampY(Math.max(o.z0, Math.min(o.z1, z))) : o.y || 0);
    // The lowest clearance above the floor at (x, z).
    function clearance(x, z) {
      let low = Infinity;
      for (const o of OVERHEADS) if (x >= o.x0 && x <= o.x1 && z >= o.z0 && z <= o.z1) low = Math.min(low, o.clear);
      return low;
    }
    // Punch (click / F) targets.
    const BUTTONS = Object.freeze(def.buttons.map((b, i) => Object.freeze({ i, y: 0, ...b })));
    const SHUTTERS = Object.freeze(def.shutters.map(freeze));

    const byType = type => Object.freeze(OBSTACLES.filter(o => o.type === type));
    const KIND = Object.freeze({ turntable: byType('turntable'), carousel: byType('carousel'), sweeper: byType('sweeper'),
      glove: byType('glove'), ball: byType('ball'), geyser: byType('geyser'), pad: byType('pad'),
      melons: byType('melons')[0], rope: byType('rope')[0] || null });

    // Decks by 8 m of course, so a step only looks at the ones around it (the AI takes thousands).
    const CELL = 8, ORIGIN = -16;
    const cells = Array.from({ length: 36 }, (_, i) => {
      const from = ORIGIN + i * CELL;
      return Object.freeze(SOLIDS.filter(s => s.z1 >= from - 1 && s.z0 <= from + CELL + 1));
    });
    const solidsAt = z => cells[Math.max(0, Math.min(cells.length - 1, Math.floor((z - ORIGIN) / CELL)))];

    // Which lanes a wave of melons rolls down. Classic: three of five. Dual: the waves come in pairs that
    // share one free lane, which moves at most one lane from pair to pair; each wave blocks two others.
    const dual = !!KIND.melons.dual;
    const walks = new Map();
    function freeLane(seed, pair) {
      let walk = walks.get(seed);
      if (!walk) {
        if (walks.size > 8) walks.clear();
        walks.set(seed, walk = [2]);
      }
      const n = Math.max(0, Math.min(2000, pair + 32));
      for (let k = walk.length; k <= n; k++) walk.push(Math.max(0, Math.min(4, walk[k - 1] + hash(seed ^ 0x1a5e, k) % 3 - 1)));
      return walk[n];
    }
    const laneCache = new Map();
    function melonLanes(seed, wave) {
      const key = seed + ':' + wave;
      let lanes = laneCache.get(key);
      if (lanes) return lanes;
      const h = hash(seed, wave);
      if (dual) {
        const free = freeLane(seed, Math.floor(wave / 2)), others = [0, 1, 2, 3, 4].filter(lane => lane !== free);
        const first = h % 4;
        let second = (h >>> 8) % 3;
        if (second >= first) second++;
        lanes = Object.freeze([others[Math.min(first, second)], others[Math.max(first, second)]]);
      } else {
        const first = h % 5;
        let second = (h >>> 8) % 4;
        if (second >= first) second++;
        lanes = Object.freeze([0, 1, 2, 3, 4].filter(lane => lane !== first && lane !== second));
      }
      if (laneCache.size > 2000) laneCache.clear();
      laneCache.set(key, lanes);
      return lanes;
    }
    // `world.stops[i]` is { from, until } after panic button i is punched: its gloves stay home until
    // their first fresh cycle after `until`, so the warning glow always comes first.
    function glove(o, t, seed, world) {
      const u = wrap(t + o.i * 0.55 + unit(seed, 100) * GLOVE.period, GLOVE.period);
      const { telegraph, out, hold, back, rest, reach } = GLOVE;
      let glow = 0, ext = 0, stopped = false;
      if (world) for (const b of BUTTONS) {
        const stop = world.stops[b.i];
        if (stop && t >= stop.from && t - u < stop.until && Math.abs(o.z - b.z) <= b.reach) stopped = true;
      }
      if (stopped) { /* retracted */ }
      else if (u < telegraph) glow = u / telegraph;
      else if (u < telegraph + out) ext = (u - telegraph) / out;
      else if (u < telegraph + out + hold) ext = 1;
      else if (u < telegraph + out + hold + back) ext = 1 - (u - telegraph - out - hold) / back;
      return { z: o.z, y: o.y, base: o.x, tip: rest + ext * (reach - rest), ext, glow, stopped };
    }
    // One melon in three is cracked: punch it and it bursts.
    const melonId = (wave, lane) => (wave + 64) * 5 + lane;
    const cracked = (seed, wave, lane) => hash(seed ^ 0x5eed, melonId(wave, lane)) % 3 === 0;

    // Every melon on the hill at time t. Waves exist before GO, so the slope starts populated.
    function melons(t, seed, world) {
      const o = KIND.melons, life = (o.z1 - o.z0) / o.speed, out = [];
      for (let wave = Math.floor((t - life) / o.period); wave * o.period <= t; wave++) {
        const z = o.z1 - o.speed * (t - wave * o.period);
        if (z < o.z0 || z > o.z1) continue;
        for (const lane of melonLanes(seed, wave)) {
          const id = melonId(wave, lane);
          if (!world?.burst[id]) out.push({ x: LANES[lane], y: rampY(z) + o.r, z, r: o.r, lane, wave, id, cracked: cracked(seed, wave, lane) });
        }
      }
      return out;
    }

    function pose(o, t, seed = 0, world = null) {
      switch (o.type) {
        case 'turntable': case 'carousel': return { x: o.x, y: o.y, z: o.z, r: o.r, angle: o.omega * t, omega: o.omega };
        case 'sweeper': return { x: o.x, y: o.y, z: o.z, len: o.len, omega: o.omega, lo: o.lo, hi: o.hi,
          angle: o.omega * t + unit(seed, o.share ?? o.i) * Math.PI * 2 + o.phase };
        case 'glove': return glove(o, t, seed, world);
        case 'ball': return ballAt(o, t);
        case 'geyser': return { x: o.x, y: geyserTop(o, t), z: o.z, r: o.r };
        case 'melons': return melons(t, seed, world);
        case 'pad': return { x: o.x, y: o.y, z: o.z, r: padRadius(o, t), warn: padWarns(o, t) };
        default: return { x: o.x, y: o.y0, z: o.z, r: o.r };
      }
    }

    const solidTop = (s, z) => (s.y === s.y1 ? s.y : rampY(z));
    // The highest thing to stand on at (x, z) that is no higher than maxY. floor() returns its height
    // (-Infinity for open water) without allocating; surface() also says what it is.
    // Balls are not floors (see physics.js), but count when `balls` is set, for the AI's edge sense.
    let found = null;
    function floor(x, z, t, maxY = Infinity, balls = false) {
      let y = -Infinity;
      found = null;
      for (const s of solidsAt(z)) {
        if (z < s.z0 - 0.15 || z > s.z1 + 0.15 || x < s.x0 - 0.15 || x > s.x1 + 0.15) continue;
        const top = solidTop(s, z);
        if (top <= maxY && top > y) { y = top; found = s; }
      }
      // Discs come after decks and win ties, so riders are carried.
      for (const o of KIND.turntable) if (o.y <= maxY && o.y >= y - 0.01 && Math.hypot(x - o.x, z - o.z) <= o.r) { y = o.y; found = o; }
      for (const o of KIND.carousel) if (o.y <= maxY && o.y >= y - 0.01 && Math.hypot(x - o.x, z - o.z) <= o.r) { y = o.y; found = o; }
      for (const o of KIND.geyser) {
        if (Math.abs(z - o.z) > o.r || Math.hypot(x - o.x, z - o.z) > o.r) continue;
        const top = geyserTop(o, t);
        if (top <= maxY && top > y) { y = top; found = o; }
      }
      for (const o of KIND.pad) {
        const r = padRadius(o, t);
        if (r > 0 && o.y <= maxY && o.y >= y - 0.01 && Math.hypot(x - o.x, z - o.z) <= r) { y = o.y; found = o; }
      }
      if (balls) for (const o of KIND.ball) {
        const b = ballAt(o, t), d = Math.hypot(x - b.x, z - b.z);
        if (d >= b.r * 0.85) continue;
        const top = b.y + Math.sqrt(b.r * b.r - d * d);
        if (top <= maxY && top > y) { y = top; found = o; }
      }
      return y;
    }
    function surface(x, z, t, maxY, balls) {
      const y = floor(x, z, t, maxY, balls);
      return found && { y, ref: found };
    }

    const CHECKPOINTS = Object.freeze(def.checkpoints.map(([z, at], i) => Object.freeze({ i, z, spawn: freeze(at) })));
    const FINISH = Object.freeze({ x: 0, y: BELL_Y, z: def.finish.z, bell: spot(0, BELL_Y + 2.4, def.finish.bellZ) });
    const line = stages => Object.freeze(stages.map(points => Object.freeze(points.map(freeze))));
    const WAYPOINTS = Object.freeze({ main: line(def.waypoints.main), risk: line(def.waypoints.risk) });

    return Object.freeze({
      id: def.id, name: def.name, tier: def.tier, badge: def.badge, theme: def.theme, medals: Object.freeze([...def.medals]),
      HINTS: Object.freeze([...def.hints]), GATES: Object.freeze(def.gates), WALLS: Object.freeze(def.walls),
      LENGTH, WATER_Y, TOP, BELL_Y, LANES, STAGES, SOLIDS, HILL, BOOSTER, OBSTACLES, KIND, GLOVE, PAD, CHECKPOINTS, FINISH, WAYPOINTS,
      OVERHEADS, BUTTONS, SHUTTERS, STOP_SECONDS, overheadBase, clearance, melonId, cracked, gateOpen, padRadius, padWarns,
      hash, unit, melonLanes, pose, melons, surface, floor, solidsAt, rampY, solidTop, ballAt, geyserTop, glove,
    });
  }

  const DEFS = globalThis.DashTracks, ids = Object.freeze(Object.keys(DEFS)), built = new Map();
  const has = id => typeof id === 'string' && ids.includes(id);
  function get(id = 'classic') {
    if (!has(id)) return null;
    if (!built.has(id)) built.set(id, Object.freeze({ ...build(DEFS[id]), build, get, has, ids }));
    return built.get(id);
  }

  globalThis.DashCourse = get('classic');
})();
