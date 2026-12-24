/* The deterministic core: a fixed 60 Hz step over plain data on a 30×17 grid. y grows downward and a
   "floor" is the y a pair of feet rests on. Step order: inputs, plates and levers, lifts and gates,
   crates, characters, beams, hazards, exits. No DOM. Needs course.js for levels.
   Tiles: '#' stone · 'L' lava · 'W' water · 'M' goo · 'I' ice ledge / 'i' the same ledge melted ·
   'F' water frozen by Ice. Fire melts I and F 1.2 s after touching them; Ice keeps or restores them. */
(() => {
  'use strict';
  const W = 30, H = 17, DT = 1 / 60;
  const P = Object.freeze({
    run: 6, gravity: 40, jump: 13.9, coyote: 0.1, buffer: 0.1, cut: 2.2, fall: 14, w: 0.7, h: 0.9,
    iceAccel: 18, melt: 1.2, gateSpeed: 3, liftSpeed: 3, liftThick: 0.5, fan: 70, fanStrong: 120, fanRise: 7, fanRiseStrong: 12,
    portalLock: 0.25, doorHold: 0.5, bounces: 24,
  });
  const EPS = 1e-6;
  const ELEMENTS = Object.freeze(['fire', 'ice']);
  // Eight directions, clockwise from east (y down). Mirrors lie along direction 0..3.
  const DIRS = Object.freeze([[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]].map(Object.freeze));
  const SOLID = '#LWMIF';

  const hit = (a, b) => a.x < b.x + b.w - EPS && a.x + a.w > b.x + EPS && a.y < b.y + b.h - EPS && a.y + a.h > b.y + EPS;
  const tileAt = (s, x, y) => (x < 0 || x >= W || y < 0 ? '#' : y >= H ? '.' : s.tiles[y][x]);
  const gateRect = g => ({ x: g.x, y: g.y, w: 1, h: g.h * (1 - g.open) });
  const liftRect = l => ({ x: l.x, y: l.y, w: l.w, h: P.liftThick });

  function solidsNear(s, box, skip) {
    const out = [];
    for (let y = Math.floor(box.y); y <= Math.floor(box.y + box.h); y++)
      for (let x = Math.floor(box.x); x <= Math.floor(box.x + box.w); x++)
        if (SOLID.includes(tileAt(s, x, y))) out.push({ x, y, w: 1, h: 1, tile: true });
    for (const g of s.gates) if (g.open < 1) out.push(gateRect(g));
    for (const l of s.lifts) if (l !== skip) out.push({ ...liftRect(l), lift: l });
    for (const c of s.crates) if (c !== skip) out.push(c);
    return out.filter(r => hit(box, r));
  }

  // ------------------------------------------------------------ state
  function create(level, index = 0) {
    const L = level;
    const tiles = Array.from({ length: H }, (_, y) => Array.from({ length: W }, (_, x) =>
      (x === 0 || x === W - 1 || y === 0 || y >= 15 ? '#' : '.')));
    const fill = (x, y, w, h, c) => { for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) tiles[j][i] = c; };
    for (const [x, y, w, h] of L.blocks || []) fill(x, y, w, h, '#');
    for (const [x, n] of L.pits || []) fill(x, 15, n, 2, '.');
    for (const [c, x, n, row = 15] of L.pools || []) fill(x, row, n, 1, c);
    for (const [c, x, y, n = 1] of L.ledges || []) fill(x, y, n, 1, c);
    const player = (el, [x, floor]) => ({ el, x: x + 0.15, y: floor - P.h, w: P.w, h: P.h, vx: 0, vy: 0, face: 1,
      ground: true, coyote: 0, buffer: 0, held: false, used: false, jumping: false, lock: 0, pushing: -1 });
    const s = {
      index, level: L, tiles, tick: 0, time: 0, dead: null, won: false, doorTime: 0, uses: 0, events: [],
      players: { fire: player('fire', L.fire), ice: player('ice', L.ice) },
      crates: (L.crates || []).map(([x, floor]) => ({ x, y: floor - 1, w: 1, h: 1, vy: 0, homeX: x, homeY: floor - 1, lock: 0, crate: true })),
      plates: (L.plates || []).map(([x, floor, ch]) => ({ x, floor, ch, down: false })),
      levers: (L.levers || []).map(([x, floor, ch]) => ({ x, floor, ch, on: false })),
      gates: (L.gates || []).map(([x, y, h, on, hold = 0]) => ({ x, y, h, on, hold, timer: 0, open: 0 })),
      lifts: (L.lifts || []).map(([x, w, low, high, on]) => ({ x, w, y: low, low, high, on })),
      fans: (L.fans || []).map(([x, w, base, top, on = '', strong = false]) => ({ x, w, base, top, on, strong, active: false, cols: [] })),
      mirrors: (L.mirrors || []).map(([x, y, a, rot = true]) => ({ x, y, a, rot })),
      emitters: (L.emitters || []).map(([x, y, d, on = '']) => ({ x, y, d, on })),
      detectors: (L.detectors || []).map(([x, y, ch, color = '']) => ({ x, y, ch, color, lit: false })),
      portals: (L.portals || []).map(pair => pair.map(([x, y, n]) => ({ x, y, n }))),
      gems: (L.gems || []).map(([el, x, y]) => ({ el, x, y, taken: false })),
      melt: {},                 // tile key -> seconds left
      remote: {},               // channel -> true: a plate someone else says is pressed
      beams: [], beamKey: '',
    };
    beams(s);                   // detectors start in the state the room shows
    s.fans.forEach(f => airflow(s, f));
    return s;
  }
  // A full copy for look-ahead and hashing: everything but the level data.
  function clone(s) {
    const copy = list => list.map(o => ({ ...o }));
    return { ...s, tiles: s.tiles.map(row => row.slice()), events: [], melt: { ...s.melt }, remote: { ...s.remote },
      players: { fire: { ...s.players.fire }, ice: { ...s.players.ice } }, crates: copy(s.crates), plates: copy(s.plates),
      levers: copy(s.levers), gates: copy(s.gates), lifts: copy(s.lifts), fans: copy(s.fans), mirrors: copy(s.mirrors),
      detectors: copy(s.detectors), gems: copy(s.gems) };
  }

  // ------------------------------------------------------------ channels
  function channel(s, ch) {
    if (s.remote[ch] || s.plates.some(p => p.ch === ch && p.down) || s.detectors.some(d => d.ch === ch && d.lit)) return true;
    let odd = false;
    for (const l of s.levers) if (l.ch === ch && l.on) odd = !odd;       // two levers make a two-way switch
    return odd;
  }
  // "AB" needs both; "!A" is the opposite of A; "" is always on.
  const powered = (s, expr) => (expr[0] === '!' ? !channel(s, expr[1]) : [...expr].every(ch => channel(s, ch)));

  // ------------------------------------------------------------ plates, levers, mirrors
  const plateArea = p => ({ x: p.x + 0.2, y: p.floor - 0.12, w: 0.6, h: 0.14 });
  function switches(s, inputs) {
    const bodies = [s.players.fire, s.players.ice, ...s.crates];
    for (const plate of s.plates) {
      const down = bodies.some(b => hit(b, plateArea(plate)));
      if (down !== plate.down) s.events.push(down ? 'plate' : 'plate-up');
      plate.down = down;
    }
    for (const el of ELEMENTS) {
      const p = s.players[el], k = inputs[el];
      if (!k) continue;
      if (k.use && !p.used) use(s, p);
      p.used = !!k.use;
    }
  }
  // What `p` could work: the lever or turning mirror within reach.
  function reachable(s, p) {
    const near = (x, y) => hit(p, { x: x - 0.5, y, w: 2, h: 1 });
    const lever = s.levers.findIndex(l => near(l.x, l.floor - 1));
    if (lever >= 0) return { kind: 'lever', i: lever };
    const mirror = s.mirrors.findIndex(m => m.rot && near(m.x, m.y));
    return mirror >= 0 ? { kind: 'mirror', i: mirror } : null;
  }
  function use(s, p) {
    const at = reachable(s, p);
    if (!at) return;
    if (at.kind === 'lever') s.levers[at.i].on = !s.levers[at.i].on;
    else s.mirrors[at.i].a = (s.mirrors[at.i].a + 1) % 4;
    s.uses++;
    s.events.push(at.kind);
    s.used = { ...at, el: p.el, value: at.kind === 'lever' ? (s.levers[at.i].on ? 1 : 0) : s.mirrors[at.i].a };
  }

  // ------------------------------------------------------------ lifts, gates, fans
  const onTop = (body, r) => Math.abs(body.y + body.h - r.y) < 0.06 && body.x + body.w > r.x + EPS && body.x < r.x + r.w - EPS;
  function machines(s) {
    const bodies = [s.players.fire, s.players.ice, ...s.crates];
    for (const g of s.gates) {
      const on = powered(s, g.on);
      g.timer = on ? g.hold : Math.max(0, g.timer - DT);
      const want = on || g.timer > 0, before = g.open;
      g.open = want ? Math.min(1, g.open + DT * P.gateSpeed) : Math.max(0, g.open - DT * P.gateSpeed);
      if (!want && g.open < before && bodies.some(b => hit(b, gateRect(g)))) g.open = before;   // never crushes
      if (before === 0 && g.open > 0) s.events.push('gate');
    }
    for (const l of s.lifts) {
      const target = powered(s, l.on) ? l.high : l.low;
      if (l.y === target) continue;
      const dy = Math.sign(target - l.y) * Math.min(Math.abs(target - l.y), DT * P.liftSpeed);
      const riders = bodies.filter(b => onTop(b, liftRect(l)));
      const next = { ...liftRect(l), y: l.y + dy };
      if (bodies.some(b => !riders.includes(b) && hit(b, next) && !hit(b, liftRect(l)))) continue;
      // Riders must have room to go up with it.
      if (dy < 0 && riders.some(b => solidsNear(s, { x: b.x, y: b.y + dy, w: b.w, h: b.h }, b).some(r => r.tile))) continue;
      l.y = Math.abs(l.y + dy - target) < 1e-3 ? target : l.y + dy;
      for (const b of riders) { b.y = l.y - b.h; b.vy = 0; }
    }
    for (const f of s.fans) airflow(s, f);
  }
  // Each column blows from its base up to the first thing in the way: crates block the air.
  function airflow(s, f) {
    f.active = powered(s, f.on);
    f.cols = [];
    for (let x = f.x; x < f.x + f.w; x++) {
      let top = f.base;
      while (top > f.top) {
        const cell = { x: x + 0.3, y: top - 0.9, w: 0.4, h: 0.8 };
        if (SOLID.includes(tileAt(s, x, top - 1)) || s.crates.some(c => hit(c, cell))
          || s.gates.some(g => g.open < 1 && hit(gateRect(g), cell)) || s.lifts.some(l => hit(liftRect(l), cell))) break;
        top--;
      }
      f.cols.push(top);
    }
  }
  function inAir(s, p) {
    for (const f of s.fans) {
      if (!f.active) continue;
      for (let i = 0; i < f.w; i++) {
        const top = f.cols[i];
        if (top < f.base && p.x + p.w > f.x + i + 0.15 && p.x < f.x + i + 0.85 && p.y + p.h > top + EPS && p.y < f.base) return f;
      }
    }
    return null;
  }

  // ------------------------------------------------------------ portals
  // A body whose middle is in a portal and is moving into it comes out of its twin, speed kept.
  function warp(s, b, vx, vy) {
    if (b.lock > 0 || !s.portals.length) return false;
    const cx = Math.floor(b.x + b.w / 2), cy = Math.floor(b.y + b.h / 2);
    for (const pair of s.portals) for (let side = 0; side < 2; side++) {
      const from = pair[side], to = pair[1 - side], n = DIRS[from.n];
      if (from.x !== cx || from.y !== cy || vx * n[0] + vy * n[1] >= 0) continue;
      const turn = (to.n - from.n - 4 + 16) % 8 * Math.PI / 4;
      const nvx = vx * Math.cos(turn) - vy * Math.sin(turn), nvy = vx * Math.sin(turn) + vy * Math.cos(turn);
      const next = { x: to.x + 0.5 - b.w / 2, y: to.y + 1 - b.h, w: b.w, h: b.h };
      if (solidsNear(s, next, b).length) return false;           // the way out is blocked: stay
      b.x = next.x; b.y = next.y;
      b.vx = Math.abs(nvx) < 1e-9 ? 0 : nvx;
      b.vy = Math.abs(nvy) < 1e-9 ? 0 : nvy;
      b.lock = P.portalLock;
      s.events.push('portal');
      return true;
    }
    return false;
  }

  // ------------------------------------------------------------ movement
  function moveY(s, body, dy) {
    body.y += dy;
    let landed = false;
    for (const r of solidsNear(s, body, body)) {
      if (!hit(body, r)) continue;
      if (dy > 0) { body.y = r.y - body.h; landed = true; }
      else body.y = r.y + r.h;
      body.vy = 0;
    }
    return landed;
  }
  function moveX(s, p, dx) {
    p.x += dx;
    for (const r of solidsNear(s, p, p)) {
      if (!hit(p, r)) continue;
      if (r.crate && p.ground) {                    // push it, if the far side is free
        const old = r.x;
        r.x = dx > 0 ? p.x + p.w : p.x - r.w;
        if (!solidsNear(s, r, r).length && !hit(r, s.players[p.el === 'fire' ? 'ice' : 'fire'])) {
          p.pushing = s.crates.indexOf(r);
          s.events.push('push');
          warp(s, r, dx, 0);
          continue;
        }
        r.x = old;
      }
      p.x = dx > 0 ? r.x - p.w : r.x + r.w;
      p.vx = 0;
    }
  }

  function crates(s) {
    for (const c of s.crates) {
      c.lock = Math.max(0, c.lock - DT);
      c.vy = Math.min(P.fall, c.vy + P.gravity * DT);
      const speed = c.vy;
      const before = c.y;
      c.y += speed * DT;
      for (const r of [...solidsNear(s, c, c), ...ELEMENTS.map(el => s.players[el])]) {
        if (!hit(c, r) || (r.el && before + c.h > r.y + 0.2)) continue;           // rests on a head, never inside a body
        c.y = r.y - c.h;
        c.vy = 0;
      }
      if (c.vy) warp(s, c, 0, c.vy);
      const sunk = c.y > H || (Math.floor(c.y + c.h + 0.05) < H && tileAt(s, Math.floor(c.x + 0.5), Math.floor(c.y + c.h + 0.05)) === 'M');
      if (sunk) {                                   // goo and pits give the crate back
        const home = { x: c.homeX, y: c.homeY, w: 1, h: 1 };
        if (!solidsNear(s, home, c).length && !ELEMENTS.some(el => hit(s.players[el], home))) {
          c.x = c.homeX; c.y = c.homeY; c.vy = 0;
          s.events.push('respawn');
        }
      }
    }
  }

  const slippery = (s, p) => {
    const row = Math.floor(p.y + p.h + 0.05);
    const t = tileAt(s, Math.floor(p.x + p.w / 2), row);
    return t === 'I' || t === 'F';
  };
  function character(s, p, k) {
    const dir = (k.right ? 1 : 0) - (k.left ? 1 : 0);
    p.pushing = -1;
    p.lock = Math.max(0, p.lock - DT);
    if (dir) p.face = dir;
    if (p.ground && slippery(s, p)) {
      const want = dir * P.run, by = P.iceAccel * DT;
      p.vx = p.vx < want ? Math.min(want, p.vx + by) : Math.max(want, p.vx - by);
    } else p.vx = dir * P.run;
    p.buffer = k.jump && !p.held ? P.buffer : Math.max(0, p.buffer - DT);
    p.coyote = p.ground ? P.coyote : Math.max(0, p.coyote - DT);
    p.held = !!k.jump;
    if (p.buffer > 0 && p.coyote > 0) {
      p.vy = -P.jump;
      p.buffer = p.coyote = 0;
      p.ground = false;
      p.jumping = true;
      s.events.push('jump');
    }
    if (p.vx) moveX(s, p, p.vx * DT);
    if (p.vy >= 0) p.jumping = false;
    const air = inAir(s, p);
    p.vy = Math.min(P.fall, p.vy + P.gravity * (p.jumping && !k.jump ? P.cut : 1) * DT);
    if (air) {
      p.vy = Math.max(-(air.strong ? P.fanRiseStrong : P.fanRise), p.vy - (air.strong ? P.fanStrong : P.fan) * DT);
      p.jumping = false;
    }
    const vy = p.vy;
    p.ground = moveY(s, p, p.vy * DT);
    warp(s, p, p.vx || dir * P.run, vy);        // pressing on against the wall behind still counts
  }

  // ------------------------------------------------------------ beams
  // Cells a beam counts `p` as standing in.
  function tintCells(p) {
    const out = [];
    for (let y = Math.floor(p.y); y <= Math.floor(p.y + p.h); y++)
      for (let x = Math.floor(p.x); x <= Math.floor(p.x + p.w); x++)
        if (Math.min(p.x + p.w, x + 1) - Math.max(p.x, x) > 0.2 && Math.min(p.y + p.h, y + 1) - Math.max(p.y, y) > 0.2) out.push(y * W + x);
    return out;
  }
  const covered = (r, x, y) => x + 0.5 > r.x && x + 0.5 < r.x + r.w && y + 0.5 > r.y && y + 0.5 < r.y + r.h;
  // Recomputed only when something a beam can meet has changed.
  function beams(s) {
    if (!s.emitters.length) return;
    const tints = s.detectors.some(d => d.color) ? ELEMENTS.map(el => [el, tintCells(s.players[el])]) : [];
    const key = [
      s.mirrors.map(m => m.a).join(''),
      s.crates.map(c => Math.floor(c.x + 0.5) + ',' + Math.floor(c.y + 0.5)).join(';'),
      s.gates.map(g => Math.ceil(g.h * (1 - g.open) - 0.5)).join(),
      s.lifts.map(l => Math.round(l.y * 2)).join(),
      s.emitters.map(e => (powered(s, e.on) ? 1 : 0)).join(''),
      tints.map(([, cells]) => cells.join('.')).join('|'),
      s.iceKey || 0,
    ].join('/');
    if (key === s.beamKey) return;
    s.beamKey = key;
    const lines = [], lit = s.detectors.map(() => false);
    const blocked = (x, y) => SOLID.includes(tileAt(s, x, y)) || s.crates.some(c => covered(c, x, y))
      || s.gates.some(g => g.open < 1 && covered(gateRect(g), x, y)) || s.lifts.some(l => covered(liftRect(l), x, y));
    for (const e of s.emitters) {
      if (!powered(s, e.on)) continue;
      let x = e.x, y = e.y, d = e.d, color = '', fromX = x, fromY = y, turns = 0;
      const cut = (tx, ty) => { if (tx !== fromX || ty !== fromY) lines.push([fromX, fromY, tx, ty, color]); fromX = tx; fromY = ty; };
      for (let n = 0; n < 300 && turns <= P.bounces; n++) {
        const nx = x + DIRS[d][0], ny = y + DIRS[d][1];
        if (nx < 0 || ny < 0 || nx >= W || ny >= H || blocked(nx, ny)) { cut(x + DIRS[d][0] / 2, y + DIRS[d][1] / 2); break; }
        x = nx; y = ny;
        for (const [el, cells] of tints) if (el !== color && cells.includes(y * W + x)) { cut(x, y); color = el; }
        const det = s.detectors.findIndex(t => t.x === x && t.y === y);
        if (det >= 0) {
          if (!s.detectors[det].color || s.detectors[det].color === color) lit[det] = true;
          cut(x, y);
          break;
        }
        const mirror = s.mirrors.find(m => m.x === x && m.y === y);
        if (mirror) {
          const out = (mirror.a * 2 - d + 16) % 8;
          if (out !== d) { cut(x, y); d = out; turns++; }
          continue;
        }
        for (const pair of s.portals) for (let side = 0; side < 2; side++) {
          const from = pair[side], to = pair[1 - side];
          if (from.x !== x || from.y !== y || DIRS[d][0] * DIRS[from.n][0] + DIRS[d][1] * DIRS[from.n][1] >= 0) continue;
          cut(x, y);
          d = (d + to.n - from.n - 4 + 16) % 8;
          x = fromX = to.x; y = fromY = to.y;
          turns++;
          side = 2;
        }
      }
    }
    s.beams = lines;
    s.detectors.forEach((t, i) => {
      if (lit[i] && !t.lit) s.events.push('lock');
      t.lit = lit[i];
    });
  }

  // ------------------------------------------------------------ ice, hazards, gems
  function setTile(s, key, value) {
    s.tiles[Math.floor(key / W)][key % W] = value;
    s.iceKey = (s.iceKey || 0) + 1;
  }
  function ice(s) {
    const around = (p, side, down, up, visit) => {
      for (let y = Math.floor(p.y - up); y <= Math.floor(p.y + p.h + down); y++)
        for (let x = Math.floor(p.x - side); x <= Math.floor(p.x + p.w + side); x++) visit(x, y, y * W + x);
    };
    // Fire starts a melt by touching.
    around(s.players.fire, 0.05, 0.08, 0.08, (x, y, key) => {
      const t = tileAt(s, x, y);
      if ((t === 'I' || t === 'F') && s.melt[key] === undefined) s.melt[key] = P.melt;
    });
    // Ice freezes water, restores melted ledges and stops a melt nearby.
    around(s.players.ice, 0.35, 0.2, 0, (x, y, key) => {
      const t = tileAt(s, x, y);
      if (t === 'W') { setTile(s, key, 'F'); s.events.push('freeze'); }
      else if (t === 'i') {
        const cell = { x, y, w: 1, h: 1 };
        if (hit(s.players.fire, cell) || s.crates.some(c => hit(c, cell))) return;
        setTile(s, key, 'I');
        s.events.push('freeze');
      }
      delete s.melt[key];
    });
    for (const key of Object.keys(s.melt)) {
      s.melt[key] -= DT;
      if (s.melt[key] > 0) continue;
      delete s.melt[key];
      const t = s.tiles[Math.floor(key / W)][key % W];
      if (t === 'I') { setTile(s, +key, 'i'); s.events.push('melt'); }
      else if (t === 'F') { setTile(s, +key, 'W'); s.events.push('melt'); }
    }
  }
  // Why `p` is dead, or null.
  function deadly(s, p) {
    if (p.y > H) return 'pit';
    // Goo kills from any side, with a little grace at the corners.
    const reach = { x: p.x + 0.1, y: p.y - 0.03, w: p.w - 0.2, h: p.h + 0.06 };
    for (let y = Math.floor(reach.y); y <= Math.floor(reach.y + reach.h); y++)
      for (let x = Math.floor(reach.x); x <= Math.floor(reach.x + reach.w); x++)
        if (tileAt(s, x, y) === 'M' && hit(reach, { x, y, w: 1, h: 1 })) return 'goo';
    if (!p.ground) return null;
    const row = Math.floor(p.y + p.h + 0.05);
    for (let x = Math.floor(p.x + 0.1); x <= Math.floor(p.x + p.w - 0.1); x++) {
      const t = tileAt(s, x, row);
      if (t === 'L' && p.el === 'ice') return 'lava';
      if (t === 'W' && p.el === 'fire') return 'water';
    }
    return null;
  }
  const inDoor = (s, el) => {
    const [x, floor] = s.level.exits[el], p = s.players[el];
    return p.ground && Math.abs(p.x + p.w / 2 - x - 0.5) < 0.45 && Math.abs(p.y + p.h - floor) < 0.1;
  };

  /* inputs: { fire: { left, right, jump, use }, ice: {...} }; an element without an entry is a puppet
     whose position someone else sets (online). opts.own: whose death and gems are judged here (default:
     those with inputs); opts.judge === false: leave victory to the host. Mutates and returns `s`. */
  function step(s, inputs = {}, opts = {}) {
    s.events = [];
    s.used = null;
    if (s.dead || s.won) return s;
    s.tick++;
    s.time = s.tick * DT;
    const own = opts.own || ELEMENTS;
    switches(s, inputs);
    machines(s);
    crates(s);
    for (const el of ELEMENTS) if (inputs[el]) character(s, s.players[el], inputs[el]);
    ice(s);
    beams(s);
    for (const el of own) {
      const why = deadly(s, s.players[el]);
      if (why) { s.dead = { el, why }; s.events.push('die'); }
    }
    for (let i = 0; i < s.gems.length; i++) {
      const g = s.gems[i];
      if (!g.taken && own.includes(g.el) && hit(s.players[g.el], { x: g.x + 0.2, y: g.y + 0.1, w: 0.6, h: 0.8 })) {
        g.taken = true;
        s.events.push('gem');
      }
    }
    if (!s.dead && opts.judge !== false) {
      s.doorTime = ELEMENTS.every(el => inDoor(s, el)) ? s.doorTime + DT : 0;
      if (s.doorTime >= P.doorHold - 1e-9) { s.won = true; s.events.push('clear'); }
    }
    return s;
  }

  const collected = s => s.gems.filter(g => g.taken).length;
  // B: both out. A: every gem or inside par. S: both of those.
  function medal(s, par) {
    const all = collected(s) === s.gems.length, quick = s.time <= par;
    return all && quick ? 'S' : all || quick ? 'A' : 'B';
  }
  // Everything that can differ between two runs.
  function hash(s) {
    const r = v => Math.round(v * 1e6) / 1e6;
    const text = JSON.stringify([s.tick, ELEMENTS.map(el => { const p = s.players[el]; return [r(p.x), r(p.y), r(p.vx), r(p.vy), p.ground]; }),
      s.crates.map(c => [r(c.x), r(c.y)]), s.gates.map(g => r(g.open)), s.lifts.map(l => r(l.y)), s.levers.map(l => l.on),
      s.mirrors.map(m => m.a), s.detectors.map(d => d.lit), s.gems.map(g => g.taken), s.tiles.map(row => row.join('')), s.dead, s.won]);
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
    return h.toString(16).padStart(8, '0');
  }

  // ------------------------------------------------------------ scripted pilot
  /* Plays a level's `solution`, one command at a time, from what the state shows:
       ['go', el, x]        walk there, hopping steps and pools that would kill
       ['walk', el, x]      the same without any hop (for drops and ice)
       ['hop', el, x]       jump, steering to x
       ['rise', el, y, x]   hold x until the feet are at or above y (fans)
       ['enter', el, x]     head for x until a portal has taken them
       ['push', el, i, x]   push crate i until its left edge reaches x
       ['use', el]          work the lever or mirror at hand
       ['wait', kind, ...]  'gate' i · 'lift' i 'high'|'low' · 'crate' i x y · 'sec' s · 'lit' i
     `shift` (frames) moves every command start and every takeoff later (+) or earlier (-). */
  function pilot(commands, { shift = 0, settle = 8 } = {}) {
    let index = 0, age = 0, rest = settle + shift, airborne = false, startCrate = 0, startX = 0, waitUses = 0;
    const idle = () => ({ fire: { left: false, right: false, jump: false, use: false }, ice: { left: false, right: false, jump: false, use: false } });
    const next = () => { index++; age = 0; airborne = false; rest = settle + shift; };

    function steer(s, p, x, out, hop) {
      const cx = p.x + p.w / 2, d = x - cx;
      let dir = Math.abs(d) < 0.08 ? 0 : Math.sign(d);
      if (p.ground && slippery(s, p) && Math.sign(p.vx) === dir && Math.abs(d) <= p.vx * p.vx / (2 * P.iceAccel)) dir = 0;
      out.left = dir < 0;
      out.right = dir > 0;
      if (!p.ground) out.jump = p.vy < 0 && p.held;
      else if (hop && dir && !p.held) {
        // Takeoff distance, moved by `shift` frames of running.
        const reach = Math.max(0.05, 0.45 - shift * P.run * DT), feet = p.y + p.h, ahead = cx + dir * (p.w / 2 + reach);
        const tile = tileAt(s, Math.floor(ahead), Math.floor(feet + 0.05));
        const hazard = tile === 'M' || (tile === 'L' && p.el === 'ice') || (tile === 'W' && p.el === 'fire');
        const wall = Math.abs(d) > reach && solidsNear(s, { x: ahead - 0.02, y: feet - 0.6, w: 0.04, h: 0.3 }, p).some(r => !r.crate || r !== s.crates[p.pushing]);
        out.jump = hazard || wall;
      }
    }

    function run(s) {
      const input = idle(), cmd = commands[index];
      if (!cmd) return input;
      if (rest > 0) { rest--; return input; }
      const [op, el] = cmd, p = s.players[el], out = input[el];
      age++;
      if (op === 'go' || op === 'walk' || op === 'hop') {
        const x = cmd[2];
        steer(s, p, x, out, op === 'go');
        if (op === 'hop') {
          if (!airborne) {
            if (p.ground && !p.held) out.jump = true;
            else if (!p.ground) airborne = true;
            if (p.held && p.ground) out.jump = false;
          }
          if (!p.ground) out.jump = p.vy < 0;
          if (airborne && p.ground && Math.abs(p.x + p.w / 2 - x) < 0.15) next();
          else if (airborne && p.ground) steer(s, p, x, out, true);
        } else if (p.ground && Math.abs(p.x + p.w / 2 - x) < 0.15 && Math.abs(p.vx) <= P.run && (!slippery(s, p) || Math.abs(p.vx) < 1.5)) next();
      } else if (op === 'enter') {
        if (age === 1) startX = p.x;
        if (Math.abs(p.x - startX) > 2 && p.lock > 0) next();
        else { startX = p.x; steer(s, p, cmd[2], out, false); }     // a hop would miss the portal
      } else if (op === 'rise') {
        steer(s, p, cmd[3], out, false);
        if (p.y + p.h <= cmd[2]) next();
      } else if (op === 'push') {
        const c = s.crates[cmd[2]], target = cmd[3];
        if (age === 1) startCrate = c.x;
        const way = Math.sign(target - startCrate);
        if (way * (c.x - target) >= 0) next();
        else { out.left = way < 0; out.right = way > 0; }
      } else if (op === 'use') {
        if (age === 1) waitUses = s.uses;
        out.use = age === 2;
        if (age >= 4 && s.uses > waitUses) next();
        else if (age > 20) age = 0;
      } else if (op === 'wait') {
        const [, kind, i, a, b] = cmd;
        const done = kind === 'sec' ? age >= i * 60
          : kind === 'gate' ? s.gates[i].open >= 1
          : kind === 'lift' ? s.lifts[i].y === s.lifts[i][a]
          : kind === 'lit' ? s.detectors[i].lit
          : Math.abs(s.crates[i].x - a) < 0.6 && Math.abs(s.crates[i].y - b) < 0.05;
        if (done) next();
      }
      return input;
    }
    run.index = () => index;
    run.done = () => index >= commands.length;
    run.command = () => commands[index];
    run.skip = next;
    return run;
  }

  // Play a level's solution to the end. Returns { state, pilot, ticks }.
  function solve(level, { shift = 0, limit = 240 } = {}) {
    const s = create(level), drive = pilot(level.solution, { shift });
    while (!s.won && !s.dead && s.tick < limit * 60) step(s, drive(s));
    return { state: s, pilot: drive };
  }

  globalThis.FireIcePhysics = Object.freeze({
    W, H, DT, P, DIRS, ELEMENTS, create, clone, step, solidsNear, tileAt, setTile, reachable, powered, channel, deadly, inDoor,
    collected, medal, hash, pilot, solve,
  });
})();
