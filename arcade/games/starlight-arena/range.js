/* 「急停爆头靶场」: three stations inside the map. Rules only, no DOM. */
(() => {
  'use strict';
  const Map3 = globalThis.ArenaMap, Sim = globalThis.ArenaSim, { MOVE: M } = globalThis.ArenaTune;
  const spot = (id, zh, key, x, z, yaw, tip) => Object.freeze({ id, zh, key, x, z, yaw, tip });
  const STATIONS = Object.freeze({
    free: spot('free', '自由试枪', '5', 6, 32, 0, '1–4 切枪 · B 选枪 · R 换弹 · F 检视 · 右键开镜'),
    stop: spot('stop', '急停靶', '6', 0, 8, 0, '横向移动，按反方向键刹停后再开枪'),
    spray: spot('spray', '压枪墙', '7', 0, 34.2, 0, '对准靶心按住左键，鼠标反向下拉'),
    aim: spot('aim', '预瞄爆头', '8', 0, 11, 0, '准星停在头线高度，30 个转角人头'),
  });
  const SPRAY_WALL = Object.freeze({ x0: -3.6, x1: 3.6, y1: 2.7, z: 27, aimY: 1.05 });
  const DUMMIES = Object.freeze([[-2.6, -7], [0, -9], [2.6, -7.5]]);
  // Six viewpoints, five real corners each: [viewer x, z, [head x, z] x 5].
  const DRILL = Object.freeze([
    [0, 11, [[-3.4, -11], [3.4, -11], [0, -20], [-3, -6], [3, 1]]],
    [32, 24, [[34.6, 14.5], [29, 6.5], [34.8, 4], [30, 2.8], [33, 9]]],
    [28.6, -21.5, [[22, -12], [27.7, -5], [34.7, 1], [21.7, -13.1], [36.5, -8]]],
    [11, 7, [[11, -8.5], [11.6, -7.6], [12.4, -5], [9.7, -2], [12, 1]]],
    [-24.5, 3, [[-32, -11], [-35, -12.5], [-19, -4], [-33, -5], [-19, -12]]],
    [0, -19, [[-3.3, -9], [3.3, -9], [0, -2], [-3, 4], [2.5, 8]]],
  ].map(([x, z, heads]) => Object.freeze({ x, z, heads })));
  const HEADS = Object.freeze(DRILL.flatMap(g => g.heads.map(([x, z]) => Object.freeze({ from: [g.x, g.z], x, z }))));
  const yawTo = (ax, az, bx, bz) => Math.atan2(-(bx - ax), -(bz - az));
  const medal = (hits, ms) => hits < 20 ? '继续练习' : ms <= 600 && hits >= 27 ? '🥇 金牌' : ms <= 850 ? '🥈 银牌' : '🥉 铜牌';

  const create = () => ({ station: 'free', stop: { last: null, best: null, moving: 0, stopAt: null, method: '', shots: 0, good: 0 },
    spray: { group: [], at: -9, spreadDeg: null }, aim: { index: 0, hits: 0, times: [], shownAt: 0, nextAt: 0, done: null } });

  const dummy = (x, z, extra) => ({ x, y: Map3.floorY(x, z) ?? 0, z, yaw: Math.PI, hp: 100, armor: 100, helmet: true,
    alive: true, deadAt: 0, ...extra });
  function place(p, x, z, yaw) {
    const y = Map3.floorY(x, z) ?? 0;
    Object.assign(p, { x, y, z, px: x, py: y, pz: z, vx: 0, vy: 0, vz: 0, yaw, pitch: 0, onGround: true });
  }
  function showHead(state, world, p, t) {
    const a = state.aim, head = HEADS[a.index];
    if (!head) return;
    const [fx, fz] = head.from;
    if (Math.hypot(p.x - fx, p.z - fz) > 1.5 || a.index % 5 === 0) {
      // A new viewpoint: face the corner group, never straight at the head.
      const group = DRILL[Math.floor(a.index / 5)];
      const cx = group.heads.reduce((s, h) => s + h[0], 0) / 5, cz = group.heads.reduce((s, h) => s + h[1], 0) / 5;
      place(p, fx, fz, yawTo(fx, fz, cx, cz));
    }
    world.targets = [dummy(head.x, head.z, { yaw: yawTo(head.x, head.z, fx, fz), hp: 1, helmet: false })];
    a.shownAt = t; a.nextAt = 0;
  }
  function enter(state, world, p, name, t) {
    const s = STATIONS[name];
    if (!s) return false;
    state.station = name;
    place(p, s.x, s.z, s.yaw);
    Sim.refill(p);
    world.targets = [];
    if (name === 'free') world.targets = [[-3, 2], [31, -12], [-24, -12], [33, 12]].map(([x, z]) => dummy(x, z));
    if (name === 'stop') world.targets = DUMMIES.map(([x, z]) => dummy(x, z));
    if (name === 'spray') state.spray = { group: [], at: -9, spreadDeg: null };
    if (name === 'aim') { state.aim = { index: 0, hits: 0, times: [], shownAt: 0, nextAt: 0, done: null }; showHead(state, world, p, t + .6); }
    return true;
  }
  // Every tick: notices how and when the player stopped, revives dummies, runs the drill clock.
  function tick(state, world, p, input, t) {
    const s = state.stop, speed = Math.hypot(p.vx, p.vz), limit = M.accurate * Sim.maxSpeed(p);
    const side = (input.r ? 1 : 0) - (input.l ? 1 : 0), fwd = (input.f ? 1 : 0) - (input.b ? 1 : 0);
    if (speed > limit) {
      // Signed wish along the current velocity: negative = the opposite key is down.
      const sin = Math.sin(p.yaw), cos = Math.cos(p.yaw);
      const along = (p.vx * (-sin * fwd + cos * side) + p.vz * (-cos * fwd - sin * side));
      if (along > 0) { s.moving = t; s.stopAt = null; }
      else if (s.moving && s.stopAt === null) { s.stopAt = t - M.TICK; s.method = along < 0 ? '反向急停' : '松键滑停'; }
    } else if (s.moving && s.stopAt === null && !side && !fwd) { s.stopAt = t; s.method = '松键滑停'; }
    if (state.station !== 'aim') {
      for (const q of world.targets) {
        if (!q.alive && !q.deadAt) q.deadAt = t;
        if (!q.alive && t - q.deadAt > .8) Object.assign(q, { alive: true, hp: 100, armor: 100, deadAt: 0 });
      }
      return;
    }
    const a = state.aim;
    if (a.done || a.index >= HEADS.length) return;
    const q = world.targets[0];
    if (!a.nextAt && q && (!q.alive || t - a.shownAt > 2.5)) {
      if (!q.alive) { a.hits++; a.times.push((t - a.shownAt) * 1000); }
      q.alive = false;
      a.nextAt = t + .3;
    }
    if (a.nextAt && t >= a.nextAt) {
      a.index++;
      if (a.index >= HEADS.length) {
        const ms = a.times.length ? Math.round(a.times.reduce((n, v) => n + v, 0) / a.times.length) : 0;
        a.done = { hits: a.hits, ms, medal: medal(a.hits, ms), score: Math.min(3000, a.hits * 100) };
        world.targets = [];
        world.events.push({ type: 'drill', result: a.done });
      } else showHead(state, world, p, t);
    }
  }
  function onShot(state, shot) {
    if (state.station === 'stop') {
      const s = state.stop, valid = shot.speed <= M.accurate * shot.maxSpeed + 1e-6;
      s.shots++;
      if (valid) s.good++;
      const ms = s.moving && s.stopAt !== null && shot.t - s.stopAt < 1.5 ? Math.max(0, Math.round((shot.t - s.stopAt) * 1000)) : null;
      s.last = { valid, ms, method: ms === null ? '' : s.method, speed: shot.speed };
      if (valid && ms !== null && s.method === '反向急停' && (s.best === null || ms < s.best)) s.best = ms;
      s.moving = 0;
    }
    if (state.station === 'spray' && shot.weapon !== 'knife') {
      const g = state.spray;
      if (shot.t - g.at > .45) g.group = [];
      g.at = shot.t;
      // Where the bullet went, in degrees from the crosshair's starting line.
      const d = shot.dir, yaw = Math.atan2(-d[0], -d[2]), pitch = Math.asin(d[1]);
      if (!g.group.length) g.base = [yaw, pitch];
      g.group.push([(g.base[0] - yaw) * 180 / Math.PI, (pitch - g.base[1]) * 180 / Math.PI]);
      g.spreadDeg = g.group.reduce((n, [x, y]) => n + Math.hypot(x, y), 0) / g.group.length;
    }
  }

  globalThis.ArenaRange = Object.freeze({ STATIONS, SPRAY_WALL, DRILL, HEADS, create, enter, tick, onShot, medal });
})();
