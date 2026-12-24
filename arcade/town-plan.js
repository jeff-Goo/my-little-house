'use strict';
// The one plan of the outdoor town: streets, courts, plazas, kerbs, verge, lamps and trees.
// town.js draws it (and asks it what blocks the kid); town-zones.js keeps only the lawns.
//
// Hierarchy: 1 the spine on x = 0 (pale setts, wide kerb, flower verge, lamp pairs),
// 2 the loop streets (cobble), 3 one branch per venue ending in a forecourt, 4 zone spurs.
// Same-colour paving lies in one plane, so junctions have no seams; a kerb piece that would
// lie on another region is left out, so junctions open by themselves.
// Static batches are split by colour. Deterministic: seeded, no clock at build time.
// Bare VM (no gl): the data, paved(), blocks() and items() work; draw() returns 0.
const houseTownPlan = (() => {
  const K = houseTownKit;
  const G = -1.2, TAU = Math.PI * 2;

  // ------------------------------------------------------------ the plan (world metres)
  // street: [name, width, polyline]; court: [name, x0, x1, z0, z1];
  // round: [name, x, z, outer, inner]; tree: [species, x, z, crown radius].
  const PLAN = Object.freeze({
    streets: [
      ['promenade', 3.8, [[0, 23.9], [0, 46.2]]],
      ['north-west', 2.4, [[-5.8, 23.1], [-41, 23.1], [-43, 25.1], [-43, 42]]],
      ['north-east', 2.4, [[5.8, 23.1], [40, 23.1], [42, 25.1], [42, 44.6], [38, 48.6], [38, 67], [42, 71], [42, 80], [40, 82], [18, 82]]],
      ['south-west', 2.4, [[-43, 66], [-43, 80], [-41, 82], [-18, 82]]],
      ['orchard-street', 2.4, [[4.8, 48.6], [38, 48.6]]],
      ['boulevard', 3.4, [[0, 57.8], [0, 73.2]]],
      ['sunset-branch', 2.0, [[-3.8, 33.5], [-9.4, 33.5]]],
      ['canal-walk', 2.0, [[-9.9, 35.2], [-9.9, 37.1], [-43, 37.1]]],
      ['tavern-loop', 2.0, [[3.8, 32.6], [19.2, 32.6], [20.2, 31.6], [20.2, 23.1]]],
      ['splash-branch', 2.0, [[-1.7, 40.5], [-5.4, 40.5]]],
      ['temple-branch', 2.0, [[1.7, 37], [5.6, 37]]],
      ['sandtown-branch', 2.0, [[1.7, 43], [10.8, 43]]],
      ['postal-spur', 3.4, [[-34, 23.1], [-34, 27.6]]],
      ['orchard-spur', 3.2, [[38, 57], [40.0, 57]]],
      ['skyship-spur', 3.0, [[36, 82], [36, 85.4]]],
      ['marsh-spur', 2.0, [[-35, 82], [-35, 84.2]]],
      // Windmill village: the mill ring opens west to the music cottage, east to the bakery.
      ['mill-west', 2.4, [[-5.9, 52], [-6.9, 52]]],
      ['mill-east', 2.4, [[5.9, 52], [7.0, 52]]],
    ],
    courts: [['arrival', -6.2, 6.2, 22.4, 27.0], ['sunset', -12.2, -9.0, 31.6, 35.4], ['tavern', 9.6, 12.3, 28.7, 31.8],
      ['splash', -7.5, -4.9, 38.7, 42.3], ['temple', 5.1, 7.7, 35.1, 38.9], ['sandtown', 10.4, 13.0, 41.1, 44.9],
      ['citrus', 30, 38, 24.1, 28.6], ['music', -9.1, -6.5, 50.4, 53.6], ['bakery', 6.7, 8.7, 50.4, 53.6]],
    rounds: [['compass-plaza', 0, 33, 4.2, 0], ['mill-ring', 0, 52, 6.2, 3.1]],
    // The first pair stands wide: clear of every line from the arrival court to the tavern and the
    // race, and of every line from the plaza to the directory board.
    lamps: [[-6.5, 28.5], [6.5, 28.5], [-2.75, 38.8], [2.75, 38.8], [-2.75, 45.2], [2.75, 45.2]],
    mailbox: [-4.4, 25.0],
    trees: [
      ['blossom', -3.6, 36.5, 1.3], ['blossom', 8.6, 26.0, 1.2], ['blossom', -4.8, 38.2, 1.0], ['blossom', 4.8, 40.0, 1.1],
      ['blossom', -4.8, 44.4, 1.1], ['blossom', 4.8, 46.0, 0.9],
      ['oak', -15, 26.2, 1.4], ['oak', -20.5, 26.2, 1.4], ['oak', -26, 26.2, 1.4], ['oak', 22.8, 28.6, 1.4], ['oak', 22.8, 33.8, 1.4],
      ['cypress', 11.8, 40.5, 0.45], ['cypress', 11.8, 45.6, 0.45], ['cypress', 21, 41.2, 0.45], ['cypress', 21, 43.4, 0.45],
      ['cypress', 21, 45.6, 0.45],
      ['palm', -6.2, 43.4, 0.9], ['palm', -16.3, 40.2, 1.0], ['palm', -16.3, 43.4, 1.0], ['willow', -18, 49, 1.7], ['willow', -16.5, 55.5, 1.7],
      ['fruit', 25, 45.8, 1.1], ['fruit', 29.5, 45.8, 1.1], ['fruit', 34, 45.8, 1.1], ['fruit', 20.5, 51.4, 1.1], ['fruit', 25, 51.4, 1.1],
      ['fruit', 29.5, 51.4, 1.1], ['fruit', 34, 51.4, 1.1], ['fruit', 20.5, 55, 1.1], ['fruit', 25, 55, 1.1], ['fruit', 29.5, 55, 1.1],
      ['fruit', 34, 55, 1.1],
      ['oak', -4.2, 60.5, 1.4], ['oak', 4.2, 60.5, 1.4], ['oak', -4.2, 65, 1.4], ['oak', 4.2, 65, 1.4], ['oak', -4.2, 69.5, 1.4],
      ['oak', 4.2, 69.5, 1.4],
      ['cypress', 45, 29, 0.45], ['cypress', 45, 34.5, 0.45], ['cypress', 45, 40, 0.45],
    ],
  });
  // Perimeter groves keep the old positions: three low-detail trees each, oak and cypress.
  const GROVE_AT = [[-60, -12], [-58, 14], [-61, 36], [-60, 68], [-59, 92], [58, -12], [60, 14], [59, 36], [60, 60], [58, 90],
    [-46, 102], [-20, 103], [20, 103], [46, 102]];
  const GROVES = Object.freeze(GROVE_AT.flatMap(([x, z], i) => [[0, 0, 1.7], [1.9, 1.0, 1.3], [-.8, 2.1, 1.1]]
    .map(([ox, oz, r], k) => Object.freeze([(i + k) % 2 ? 'cypress' : 'oak', x + ox, z + oz, (i + k) % 2 ? r * .45 : r]))));
  const KNOLL = Object.freeze({ x: -24, z: 62, r: 7.5, solid: 7.2, top: 2.1 });
  const BENCH = Object.freeze({ x: -3.6, z: 29.5, r: .45 });
  const WISH = Object.freeze([-2.9, 36.5]);                       // lanterns.js: the wish stand
  // Venue doors and zone action points: lamps keep away from them.
  const DOORS = Object.freeze([[-11.6, 33.5], [11.7, 29], [-6.9, 40.5], [7.1, 37], [12.4, 43], [-9.1, 51.3], [8.7, 53.1]]);
  const ACTIONS = Object.freeze([[34, 25.5], [-34, 88], [40, 57], [-34, 27.5], [36, 83], [0, 82], [-43, 48], [4.4, 25.0]]);

  // ------------------------------------------------------------ palettes
  const PAVE = Object.freeze({
    cobble: '#b5ab9c', setts: '#dccbab', joint: '#c9b99c', dark: '#8f8375', kerb: '#e2d6bf',
    brick: '#b8674c', brass: '#e8b64c', soft: '#ee8a70', coral: '#e8643b',
  });
  const LEAF = Object.freeze({
    trunk: '#8a5f3e', bark: '#6b4730',
    blossomTop: '#fbd3dc', blossomMid: '#f4b0c2', blossomUnder: '#d98aa6',
    oakTop: '#8fb75a', oakMid: '#6a9a4c', oakUnder: '#4b7a42',
    cypress: '#5f8a54', cypressShade: '#3f6845', willow: '#a5c46c', fruit: '#f0a040',
  });
  const GLASS = '#ffe2a8';
  const PACKS = Object.freeze([
    [PAVE.cobble, PAVE.setts, PAVE.joint, PAVE.dark],
    [PAVE.kerb, PAVE.brick, PAVE.brass, PAVE.soft, PAVE.coral],
    [LEAF.trunk],
    [LEAF.bark],
    [LEAF.blossomTop, LEAF.blossomMid, LEAF.blossomUnder],
    [LEAF.oakTop],
    [LEAF.oakMid],
    [LEAF.oakUnder, LEAF.willow],
    [LEAF.cypress, LEAF.cypressShade, LEAF.fruit],
    [GLASS],
  ].map(p => Object.freeze(p)));
  // Paving planes above the lawn. Nothing walkable rises above .08.
  const Y = Object.freeze({ cobble: .022, joint: .030, setts: .034, inlay: .046, kerb: .075 });

  // ------------------------------------------------------------ regions
  // A convex polygon's edges as inward unit normals [ax, az, nx, nz], worked out once.
  const edgeCache = new WeakMap();
  function edgesOf(q) {
    let e = edgeCache.get(q);
    if (e) return e;
    const turn = q.reduce((s, p, i) => s + p[0] * q[(i + 1) % q.length][1] - q[(i + 1) % q.length][0] * p[1], 0) > 0 ? 1 : -1;
    e = [];
    for (let i = 0; i < q.length; i++) {
      const [ax, az] = q[i], [bx, bz] = q[(i + 1) % q.length], len = Math.hypot(bx - ax, bz - az);
      if (len >= 1e-9) e.push([ax, az, -turn * (bz - az) / len, turn * (bx - ax) / len]);
    }
    edgeCache.set(q, e);
    return e;
  }
  const convexHit = (q, x, z, shrink) => {
    for (const [ax, az, nx, nz] of edgesOf(q)) if ((x - ax) * nx + (z - az) * nz < shrink) return false;
    return true;
  };
  // Mitred offset of a polyline: the point beside vertex i at lateral distance d.
  function offset(pts, d) {
    const normals = [];
    for (let i = 0; i + 1 < pts.length; i++) {
      const dx = pts[i + 1][0] - pts[i][0], dz = pts[i + 1][1] - pts[i][1], l = Math.hypot(dx, dz);
      normals.push([-dz / l, dx / l]);
    }
    return pts.map((p, i) => {
      const a = normals[Math.max(0, i - 1)], b = normals[Math.min(normals.length - 1, i)];
      const k = d / (1 + a[0] * b[0] + a[1] * b[1]);
      return [p[0] + (a[0] + b[0]) * k, p[1] + (a[1] + b[1]) * k];
    });
  }
  const LOOPS = new Set(['north-west', 'north-east', 'south-west', 'orchard-street']);
  const SPINE = new Set(['promenade', 'boulevard']);
  const SPURS = new Set(['postal-spur', 'orchard-spur', 'skyship-spur', 'marsh-spur']);
  // Re-entrant corners where a branch meets a street: [x, z, sx, sz], quarter-round r .6.
  const FILLETS = [[1.9, 36, 1, -1], [1.9, 38, 1, 1], [-1.9, 39.5, -1, -1], [-1.9, 41.5, -1, 1], [1.9, 42, 1, -1], [1.9, 44, 1, 1],
    [19.2, 24.3, -1, 1], [21.2, 24.3, 1, 1], [-41.8, 36.1, 1, -1], [-41.8, 38.1, 1, 1], [-35.7, 24.3, -1, 1], [-32.3, 24.3, 1, 1]];
  const FR = .6;
  const filletArc = ([x, z, sx, sz]) => Array.from({ length: 7 }, (_, i) => {
    const a = i / 6 * Math.PI / 2;
    return [x + sx * FR * (1 - Math.sin(a)), z + sz * FR * (1 - Math.cos(a))];
  });
  const circle = (x, z, r, n = 48) => Array.from({ length: n }, (_, i) => [x + r * Math.cos(i / n * TAU), z + r * Math.sin(i / n * TAU)]);

  // Where a district's own deck or stair takes over, no paving is laid under it: the
  // part of each street that is still paved (null: the marsh boardwalk covers it all).
  const PAVED_TO = { 'south-west': [[-43, 66], [-43, 72]], 'skyship-spur': [[36, 82], [36, 84.9]], 'marsh-spur': null };
  const REGIONS = Object.freeze([
    ...PLAN.streets.filter(([id]) => PAVED_TO[id] !== null).map(([id, w, plan]) => {
      const pts = PAVED_TO[id] || plan;
      const l = offset(pts, w / 2), r = offset(pts, -w / 2);
      return { id, kind: 'street', level: SPINE.has(id) ? 1 : LOOPS.has(id) ? 2 : SPURS.has(id) ? 4 : 3, w, pts,
        quads: pts.slice(1).map((_, i) => [l[i], l[i + 1], r[i + 1], r[i]]),
        edges: SPURS.has(id) ? [] : [{ line: l, out: 1 }, { line: r, out: -1 }] };
    }),
    ...PLAN.courts.map(([id, x0, x1, z0, z1]) => ({ id, kind: 'court', quads: [[[x0, z0], [x1, z0], [x1, z1], [x0, z1]]],
      rect: [x0, x1, z0, z1], edges: [{ line: [[x0, z0], [x1, z0], [x1, z1], [x0, z1], [x0, z0]], out: -1 }] })),
    ...PLAN.rounds.map(([id, x, z, outer, inner]) => {
      const a = circle(x, z, outer), b = inner ? circle(x, z, inner) : null;
      return { id, kind: 'round', x, z, outer, inner, quads: b ? a.map((p, i) => [b[i], p, a[(i + 1) % 48], b[(i + 1) % 48]]) : [a],
        edges: [{ line: [...a, a[0]], out: -1 }, ...(b ? [{ line: [...b, b[0]], out: 1 }] : [])] };
    }),
    ...FILLETS.map((f, k) => {
      const arc = filletArc(f), corner = [f[0], f[1]];
      return { id: 'fillet-' + k, kind: 'fillet', quads: arc.slice(1).map((p, i) => [corner, arc[i], p]),
        edges: [{ line: arc, out: f[2] * f[3] > 0 ? -1 : 1 }] };
    }),
  ].map(r => {
    const all = r.quads.flat();
    r.box = [Math.min(...all.map(p => p[0])), Math.max(...all.map(p => p[0])), Math.min(...all.map(p => p[1])), Math.max(...all.map(p => p[1]))];
    return Object.freeze(r);
  }));

  // Is (x, z) on this region, at least `shrink` inside it (negative: within that far)?
  function inRegion(r, x, z, shrink = 0) {
    const [x0, x1, z0, z1] = r.box;
    if (x < x0 + Math.min(0, shrink) || x > x1 - Math.min(0, shrink) || z < z0 + Math.min(0, shrink) || z > z1 - Math.min(0, shrink)) return false;
    if (r.kind === 'round') {
      const d = Math.hypot(x - r.x, z - r.z);
      return d <= r.outer - shrink && (!r.inner || d >= r.inner + shrink);
    }
    // A street's joints between segments must not count as edges.
    return r.quads.some((q, i) => convexHit(q, x, z, shrink)) ||
      (r.quads.length > 1 && shrink > 0 && r.quads.some(q => convexHit(q, x, z, 0)) &&
        [[shrink, 0], [-shrink, 0], [0, shrink], [0, -shrink]].every(([dx, dz]) => r.quads.some(q => convexHit(q, x + dx, z + dz, 0))));
  }
  const paved = (x, z, pad = 0) => REGIONS.some(r => inRegion(r, x, z, -pad));
  // Distance from (x, z) to the nearest paving (0 on it).
  function paveDistance(x, z, most = 3) {
    if (paved(x, z)) return 0;
    let best = most;
    for (const r of REGIONS) {
      const [x0, x1, z0, z1] = r.box;
      if (x < x0 - best || x > x1 + best || z < z0 - best || z > z1 + best) continue;
      for (const q of r.quads) for (let i = 0; i < q.length; i++) {
        const [ax, az] = q[i], [bx, bz] = q[(i + 1) % q.length], dx = bx - ax, dz = bz - az;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
        best = Math.min(best, Math.hypot(x - ax - t * dx, z - az - t * dz));
      }
    }
    return best;
  }

  // ------------------------------------------------------------ geometry helpers
  // A flat polygon (or quad) facing up, at height h above the lawn.
  const flat = (q, h) => {
    const out = [];
    for (let i = 1; i + 1 < q.length; i += 2) {
      const pts = (i + 2 < q.length ? [q[0], q[i], q[i + 1], q[i + 2]] : [q[0], q[i], q[i + 1]]).map(([x, z]) => [x, G + h, z]);
      let f = K.face(...pts);
      if (f && f[0][1] < 0) f = K.flip(f);
      if (f) out.push(f);
    }
    return out;
  };
  const up = (bin, color, q, h, meta) => bin.add(color, flat(q, h), meta);
  const seeded = seed => {
    let s = seed >>> 0;
    return () => {
      s = (s + 0x6D2B79F5) >>> 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };
  const ngon = (x, z, rx, rz, n, phase = 0) => Array.from({ length: n }, (_, i) =>
    [x + rx * Math.cos(phase + i / n * TAU), z + rz * Math.sin(phase + i / n * TAU)]);

  // ------------------------------------------------------------ paving: streets and courts
  function streets(bin) {
    for (const r of REGIONS) {
      if (r.kind === 'fillet') for (const q of r.quads) up(bin, PAVE.cobble, q, Y.cobble);
      if (r.kind === 'street' && r.level > 1) for (const q of r.quads) up(bin, PAVE.cobble, q, Y.cobble);
      if (r.level === 1 || r.id === 'arrival' || r.kind === 'round') for (const q of r.quads) up(bin, PAVE.joint, q, Y.joint);
      else if (r.kind === 'court') up(bin, PAVE.joint, r.quads[0], Y.joint);
    }
    // Spine and arrival court: setts in courses on one world grid, so overlaps never double.
    const rounds = REGIONS.filter(r => r.kind === 'round');
    const under = REGIONS.filter(r => r.level === 1 || r.id === 'arrival');
    const covered = (x, z) => under.some(r => inRegion(r, x, z, -1e-6)) && !rounds.some(r => Math.hypot(x - r.x, z - r.z) < r.outer + .01);
    const W = .62, D = .44, GAP = .025, tiles = [];
    for (let row = 0, z = 22.42; z < 73.2; row++, z += D) {
      for (let x = -6.2 - (row % 2) * W / 2; x < 6.2; x += W) {
        const q = [[x + GAP, z + GAP], [x + W - GAP, z + GAP], [x + W - GAP, z + D - GAP], [x + GAP, z + D - GAP]];
        if (q.every(([px, pz]) => covered(px, pz))) tiles.push(...flat(q, Y.setts));
      }
    }
    bin.add(PAVE.setts, tiles);
  }
  function courts(bin) {
    // Plazas: concentric rings of setts.
    for (const r of REGIONS.filter(x => x.kind === 'round')) {
      const ringed = [];
      for (let a = r.inner || .45; a < r.outer - .2; a += .52) {
        const b = Math.min(r.outer - .06, a + .49), n = Math.max(8, Math.round((a + b) * Math.PI / .7));
        for (let i = 0; i < n; i++) {
          const t0 = (i + (Math.round(a * 2) % 2) / 2) / n * TAU, t1 = t0 + TAU / n - .03 / b;
          const at = (rad, t) => [r.x + rad * Math.cos(t), r.z + rad * Math.sin(t)];
          ringed.push(...flat([at(a + .02, t0), at(b, t0), at(b, t1), at(a + .02, t1)], Y.setts));
        }
      }
      bin.add(PAVE.setts, ringed);
    }
    // Forecourts: a two-tone border and venue-colour corner stones.
    const hues = { sunset: PAVE.coral, tavern: PAVE.brick, splash: PAVE.soft, temple: PAVE.brass, sandtown: PAVE.dark, citrus: PAVE.brass,
      music: PAVE.coral, bakery: PAVE.brass };
    for (const r of REGIONS.filter(x => x.kind === 'court' && x.id !== 'arrival')) {
      const [x0, x1, z0, z1] = r.rect;
      for (const [a, b, c, d] of [[x0 + .1, x1 - .1, z0 + .1, z0 + .24], [x0 + .1, x1 - .1, z1 - .24, z1 - .1],
        [x0 + .1, x0 + .24, z0 + .24, z1 - .24], [x1 - .24, x1 - .1, z0 + .24, z1 - .24]])
        up(bin, PAVE.dark, [[a, c], [b, c], [b, d], [a, d]], Y.setts);
      for (const x of [x0 + .48, x1 - .48]) for (const z of [z0 + .48, z1 - .48]) {
        up(bin, PAVE.setts, ngon(x, z, .24, .24, 4, 0), Y.inlay);
        up(bin, hues[r.id], ngon(x, z, .14, .14, 4, 0), Y.inlay + .003);
      }
      for (let z = z0 + .55; z < z1 - .5; z += .62) for (let x = x0 + .55; x < x1 - .5; x += .62) {
        const corner = (x < x0 + .8 || x > x1 - 1.1) && (z < z0 + .8 || z > z1 - 1.1);
        if (!corner) up(bin, PAVE.setts, [[x, z], [x + .5, z], [x + .5, z + .5], [x, z + .5]], Y.setts);
      }
    }
  }

  // ------------------------------------------------------------ kerbs
  // Venue walls a court touches: no kerb runs along them.
  const WALLS = [[-12.2, 31.6, 35.4], [12.3, 28.7, 31.8], [-7.5, 38.7, 42.3], [7.7, 35.1, 38.9], [13.0, 41.1, 44.9],
    [-9.1, 50.4, 53.6], [8.7, 50.4, 53.6]];
  const nearWall = (x, z) => WALLS.some(([wx, z0, z1]) => Math.abs(x - wx) < .25 && z > z0 - .1 && z < z1 + .1);
  function kerbRuns(from = 0, to = REGIONS.length) {
    const runs = [];
    for (const r of REGIONS.slice(from, to)) {
      const width = r.level === 1 || r.id === 'arrival' || r.id === 'compass-plaza' ? .22 : .16;
      for (const { line, out } of r.edges) for (let i = 0; i + 1 < line.length; i++) {
        const [ax, az] = line[i], [bx, bz] = line[i + 1], len = Math.hypot(bx - ax, bz - az);
        if (len < 1e-6) continue;
        const dx = (bx - ax) / len, dz = (bz - az) / len, nx = -dz * out, nz = dx * out;
        const steps = Math.max(1, Math.ceil(len / .25 - 1e-9)), step = len / steps;
        let from = null;
        const close = to => {
          if (from === null) return;
          runs.push({ r: r.id, width, a: [ax + dx * from, az + dz * from], b: [ax + dx * to, az + dz * to], n: [nx, nz] });
          from = null;
        };
        for (let s = 0; s < steps; s++) {
          const t = (s + .5) * step, x = ax + dx * t + nx * width / 2, z = az + dz * t + nz * width / 2;
          const open = nearWall(x, z) || REGIONS.some(o => o !== r && inRegion(o, x, z, .02));
          if (open) close(s * step);
          else from ??= s * step;
        }
        close(len);
      }
    }
    return runs;
  }
  const kerbs = (from, to) => bin => {
    for (const { a, b, n, width } of kerbRuns(from, to)) {
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]), dx = (b[0] - a[0]) / len, dz = (b[1] - a[1]) / len;
      const ext = .035;                                          // closes the joints of a curve
      const at = (end, d, h) => {
        const p = end ? b : a, e = end ? ext : -ext;
        return [p[0] + dx * e + n[0] * d, G + h, p[1] + dz * e + n[1] * d];
      };
      const section = [[0, .012], [width / 2, Y.kerb], [width, .012]];
      const mid = at(0, width / 2, 0).map((v, k) => (v + at(1, width / 2, 0)[k]) / 2);
      const faces = [];
      for (let i = 0; i + 1 < section.length; i++) {
        const [d0, h0] = section[i], [d1, h1] = section[i + 1];
        faces.push(K.facing(K.face(at(0, d0, h0), at(1, d0, h0), at(1, d1, h1), at(0, d1, h1)), mid));
      }
      for (const end of [0, 1]) faces.push(K.facing(K.face(...[0, 1, 2, 2].map(i => at(end, ...section[i]))), mid));
      bin.add(PAVE.kerb, faces);
    }
  };

  // ------------------------------------------------------------ inlays, verge and furniture
  function compass(bin) {
    const [, cx, cz] = PLAN.rounds[0];
    const at = (a, r) => [cx + r * Math.sin(a), cz + r * Math.cos(a)];
    // Eight points: long on the axes, short between; each half brick, half dark stone.
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4, tip = i % 2 ? 1.65 : 2.6, shoulder = i % 2 ? .5 : .62;
      up(bin, PAVE.brick, [at(0, 0), at(a - Math.PI / 8, shoulder), at(a, tip)], Y.inlay + (i % 2 ? 0 : .002));
      up(bin, PAVE.dark, [at(0, 0), at(a, tip), at(a + Math.PI / 8, shoulder)], Y.inlay + (i % 2 ? 0 : .002));
    }
    // Five longer rays point at the five venue doors.
    const rays = [[-11.6, 33.5, PAVE.coral], [11.7, 29, PAVE.brick], [-6.9, 40.5, PAVE.soft], [7.1, 37, PAVE.brass], [12.4, 43, PAVE.dark]];
    for (const [x, z, color] of rays) {
      const a = Math.atan2(x - cx, z - cz);
      up(bin, color, [at(a - .085, 2.72), at(a, 3.92), at(a + .085, 2.72), at(a, 2.45)], Y.inlay + .004);
      up(bin, PAVE.kerb, ngon(...at(a, 4.0), .09, .09, 8), Y.inlay + .006);
    }
    const band = (color, r0, r1, h, n = 40) => {
      const faces = [];
      for (let i = 0; i < n; i++) {
        const a = i / n * TAU, b = (i + 1) / n * TAU;
        faces.push(...flat([at(a, r0), at(a, r1), at(b, r1), at(b, r0)], h));
      }
      bin.add(color, faces);
    };
    band(PAVE.brass, 2.66, 2.76, Y.inlay + .002);
    band(PAVE.dark, 3.98, 4.14, Y.inlay);
    up(bin, PAVE.brass, ngon(cx, cz, .3, .3, 16), Y.inlay + .007);
    up(bin, PAVE.dark, ngon(cx, cz, .16, .16, 8), Y.inlay + .008);
    // Mill ring: a brick band inside and a dark one outside.
    const [, mx, mz] = PLAN.rounds[1];
    for (const [color, r0, r1] of [[PAVE.brick, 3.22, 3.4], [PAVE.dark, 5.9, 6.06]]) {
      const faces = [];
      for (let i = 0; i < 48; i++) {
        const a = i / 48 * TAU, b = (i + 1) / 48 * TAU, p = (t, r) => [mx + r * Math.cos(t), mz + r * Math.sin(t)];
        faces.push(...flat([p(a, r0), p(a, r1), p(b, r1), p(b, r0)], Y.inlay));
      }
      bin.add(color, faces);
    }
  }
  // Flat irregular hexagons from a kerb to a side detail.
  const STEPPING = [[[-2.5, 29.5], [-2.98, 29.52]], [[-24, 81.0], [-24.2, 70.1]]];
  function stepping(bin) {
    const rng = seeded(71);
    for (const [a, b] of STEPPING) {
      const n = Math.max(2, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / .7) + 1);
      for (let i = 0; i < n; i++) {
        const t = i / (n - 1), x = a[0] + (b[0] - a[0]) * t + (rng() - .5) * .12, z = a[1] + (b[1] - a[1]) * t + (rng() - .5) * .12;
        up(bin, PAVE.joint, ngon(x, z, .2 + rng() * .05, .17 + rng() * .05, 6, rng()), Y.setts);
      }
    }
  }
  // Planting strip outside the spine kerb, between junctions: box hedge and flower clumps.
  function verge(bin) {
    const rng = seeded(1903);
    const tones = [LEAF.blossomMid, LEAF.fruit, LEAF.blossomTop];
    let clump = 0;
    for (const s of [-1, 1]) for (const [z0, z1] of [[27.55, 46.2], [58.4, 72.4]]) {
      const inner = z0 > 50 ? 1.7 + .22 : 1.9 + .22;
      for (let z = z0; z < z1; z += .74) {
        const x = s * (inner + .26);
        const free = [[0, -.34], [0, 0], [0, .34], [s * .22, 0]].every(([dx, dz]) => paveDistance(x + dx, z + dz, 1) > .1);
        if (!free || Math.hypot(x - WISH[0], z - WISH[1]) < 1.3 || PLAN.lamps.some(([lx, lz]) => Math.hypot(x - lx, z - lz) < .6) ||
            PLAN.trees.some(([, tx, tz]) => Math.hypot(x - tx, z - tz) < .55) || Math.hypot(x - BENCH.x, z - BENCH.z) < 1) continue;
        clump++;
        if (clump % 4 === 0) continue;                           // never a continuous line
        const h = .15 + rng() * .1;
        bin.add(clump % 2 ? LEAF.oakUnder : LEAF.oakMid, K.taperBox(x, G, z, .3, .5, .2, .4, h, rng() * .2 - .1));
        const color = tones[clump % 3];
        for (let k = 0; k < 3; k++)
          bin.add(color, gem(x + (rng() - .5) * .3 + s * .07, G + h + .035, z + (rng() - .5) * .42, .055, .09));
      }
    }
  }
  const gem = (x, y, z, r, h) => K.lathe([[0, -h / 2], [r, 0], [0, h / 2]], 4, x, y, z);
  // Low bushes anchoring the kerb corners at branch mouths.
  const BUSHES = [[-2.85, 31.9], [-2.95, 35.1], [2.85, 31.1], [2.75, 35.4], [2.8, 38.45], [2.85, 35.5], [-2.85, 42.05], [-2.9, 39.0],
    [2.85, 41.45], [2.85, 44.45]];
  function bushes(bin) {
    const rng = seeded(317);
    for (const [x, z] of BUSHES) {
      if (paveDistance(x, z, 1) < .2 || PLAN.lamps.some(([lx, lz]) => Math.hypot(x - lx, z - lz) < .5)) continue;
      for (const [dx, dz, r, color] of [[0, 0, .24, LEAF.oakMid], [.17, .12, .17, LEAF.oakTop], [-.14, -.1, .18, LEAF.oakUnder]]) {
        const rr = r * (.9 + rng() * .2);
        if (paveDistance(x + dx, z + dz, 1) > rr) bin.add(color, K.sphere(x + dx, G + rr * .72, z + dz, rr, rr * .8, rr, 7, 4));
      }
    }
    // Box hedges only behind buildings: tavern north and the outpost's rear.
    for (let x = 13.2; x < 18.2; x += .82) bin.add(LEAF.oakUnder, K.taperBox(x, G, 24.93, .78, .34, .7, .26, .5));
  }
  function furniture(bin) {
    // The low curved bench, facing the plaza.
    const toward = Math.atan2(0 - BENCH.x, 33 - BENCH.z);
    for (let i = -2; i <= 2; i++) {
      const a = toward + Math.PI + i * .34, x = BENCH.x + .55 * (Math.sin(toward)) + Math.sin(a) * .6;
      const z = BENCH.z + .55 * (Math.cos(toward)) + Math.cos(a) * .6;
      bin.add(LEAF.trunk, K.box(x, G + .4, z, .24, .06, .34, a), { prop: true });
      bin.add(LEAF.trunk, K.box(x + Math.sin(a) * .16, G + .68, z + Math.cos(a) * .16, .235, .16, .045, a), { prop: true });
      if (i % 2 === 0) {
        bin.add(LEAF.bark, K.box(x, G + .19, z, .07, .38, .26, a), { prop: true });
        bin.add(LEAF.bark, K.box(x + Math.sin(a) * .16, G + .52, z + Math.cos(a) * .16, .05, .24, .04, a), { prop: true });
      }
    }
    // The red mailbox that answers the directory across the arrival court.
    const [x, z] = PLAN.mailbox;
    bin.add(PAVE.kerb, K.cyl(x, G, z, .2, .18, .1, 8), { prop: true });
    bin.add(LEAF.bark, K.box(x, G + .5, z, .12, .8, .12), { prop: true });
    bin.add(PAVE.brick, K.box(x, G + 1.06, z, .42, .36, .34), { prop: true });
    bin.add(PAVE.brick, K.extrude([[z - .17, G + 1.24], [z + .17, G + 1.24], [z + .11, G + 1.34], [z - .11, G + 1.34]], x - .21, x + .21), { prop: true });
    bin.add(PAVE.kerb, K.box(x + .215, G + 1.12, z, .015, .04, .2), { prop: true });
    bin.add(PAVE.brass, K.box(x + .215, G + .99, z, .02, .09, .09), { prop: true });
    bin.add(PAVE.brass, K.box(x, G + 1.42, z + .1, .04, .2, .04), { prop: true });
    bin.add(PAVE.coral, K.box(x, G + 1.47, z + .17, .025, .09, .14), { prop: true });
  }

  // ------------------------------------------------------------ lamps
  // Loop lamps: outer side only, every 11 m from 3 m after a street's start.
  // Spots inside a district's own walls or planting get none [x0, x1, z0, z1].
  const NO_LAMP = [[-54, -18, 72, 96], [27, 41, 28, 37], [38.5, 41.5, 54.5, 59.5]];
  let loops = null;
  function loopLamps() {
    if (loops) return loops;
    const out = [];
    for (const r of REGIONS.filter(x => x.kind === 'street' && x.level === 2)) {
      let next = 3;
      for (let i = 0; i + 1 < r.pts.length; i++) {
        const [ax, az] = r.pts[i], [bx, bz] = r.pts[i + 1], len = Math.hypot(bx - ax, bz - az);
        const dx = (bx - ax) / len, dz = (bz - az) / len;
        for (; next <= len; next += 11) {
          const px = ax + dx * next, pz = az + dz * next;
          const side = (-dz * px + dx * (pz - 50)) > 0 ? 1 : -1;
          const x = px - dz * side * (r.w / 2 + .66), z = pz + dx * side * (r.w / 2 + .66);
          if (z < 22.3 || paveDistance(x, z, 1) < .5 || DOORS.concat(ACTIONS).some(([ox, oz]) => Math.hypot(x - ox, z - oz) < 2.5) ||
              PLAN.trees.some(([, tx, tz]) => Math.hypot(x - tx, z - tz) < 1.3) ||
              NO_LAMP.some(([x0, x1, z0, z1]) => x > x0 && x < x1 && z > z0 && z < z1)) continue;
          out.push(Object.freeze([+x.toFixed(2), +z.toFixed(2)]));
        }
        next -= len;
      }
    }
    return loops = Object.freeze(out);
  }
  // One lantern model: stone foot, post, glass in four corner bars, terracotta cap.
  function lampPost(bin, x, z, liveGlass) {
    const meta = { lamp: true };
    bin.add(PAVE.kerb, K.cyl(x, G, z, .19, .15, .16, 8), meta);
    bin.add(PAVE.kerb, K.cyl(x, G + .16, z, .1, .08, .12, 8), meta);
    bin.add(LEAF.bark, K.cyl(x, G + .28, z, .058, .045, 2.14, 6), meta);
    bin.add(LEAF.bark, K.box(x, G + 2.47, z, .38, .06, .38), meta);
    for (const a of [-1, 1]) for (const b of [-1, 1]) bin.add(LEAF.bark, K.box(x + a * .162, G + 2.7, z + b * .162, .028, .42, .028), meta);
    bin.add(PAVE.brick, K.lathe([[0, 0], [.32, 0], [.1, .2], [0, .2]], 4, x, G + 2.9, z, { phase: Math.PI / 4 }), meta);
    bin.add(LEAF.bark, gem(x, G + 3.15, z, .05, .12), meta);
    if (!liveGlass) bin.add(GLASS, K.box(x, G + 2.7, z, .27, .36, .27), meta);
  }
  function lamps(bin) {
    for (const [x, z] of PLAN.lamps) lampPost(bin, x, z, true);   // town.js draws their live glass
    for (const [x, z] of loopLamps()) lampPost(bin, x, z, false);
  }

  // ------------------------------------------------------------ trees
  const lean = rng => {
    const a = rng() * TAU, m = Math.tan((2 + rng() * 3) * Math.PI / 180);
    return [Math.cos(a) * m, Math.sin(a) * m];
  };
  // Trunk: seven sides, four rings (root flare, waist, lean, fork). Its shaded side is darker.
  function trunk(bin, x, z, height, r, tilt, sides = 7) {
    const rings = [[0, r * 1.9], [height * .14, r * 1.08], [height * .55, r * .9], [height, r * .74]];
    const at = ([h, rad], i) => [x + tilt[0] * h + Math.cos(i / sides * TAU) * rad, G + h, z + tilt[1] * h - Math.sin(i / sides * TAU) * rad];
    const light = [], shade = [];
    for (let k = 0; k + 1 < rings.length; k++) for (let i = 0; i < sides; i++) {
      const f = K.face(at(rings[k], i), at(rings[k], i + 1), at(rings[k + 1], i + 1), at(rings[k + 1], i));
      if (f) (f[0][0] < -.3 || k === 0 ? shade : light).push(f);
    }
    bin.add(LEAF.trunk, light, { trunk: true });
    bin.add(LEAF.bark, shade, { trunk: true });
    return [x + tilt[0] * height, G + height, z + tilt[1] * height];
  }
  function roots(bin, x, z, r, rng) {
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 2 + rng() * .7, c = Math.cos(a), s = Math.sin(a);
      bin.add(LEAF.trunk, K.hull([[x + c * r * 1.2 + s * r * .5, G, z + s * r * 1.2 - c * r * .5], [x + c * r * 2.9, G, z + s * r * 2.9],
        [x + c * r * 2.9, G, z + s * r * 2.9], [x + c * r * 1.2 - s * r * .5, G, z + s * r * 1.2 + c * r * .5]],
        [[x + c * r, G + r * 2.2, z + s * r], [x + c * r * 1.15, G + r * 1.6, z + s * r * 1.15],
        [x + c * r * 1.15, G + r * 1.6, z + s * r * 1.15], [x + c * r, G + r * 2.2, z + s * r]]), { trunk: true });
    }
  }
  // One squashed, slightly irregular crown cluster, its quads sorted into sun / mid / shade.
  function cluster(out, cx, cy, cz, rx, ry, rng, centreY, halfY, seg = 8, rings = 4, dark = -.28) {
    const noise = Array.from({ length: rings + 1 }, () => Array.from({ length: seg }, () => 1 + (rng() - .5) * .14));
    const at = (j, i) => {
      const lat = (j / rings - .5) * Math.PI, lon = (i % seg) / seg * TAU + (j % 2) * .18;
      const k = j === 0 || j === rings ? 1 : noise[j][i % seg], c = j === 0 || j === rings ? 0 : Math.cos(lat);
      return [cx + rx * k * c * Math.cos(lon), cy + ry * (j === 0 || j === rings ? 1 : k) * Math.sin(lat), cz - rx * k * c * Math.sin(lon)];
    };
    for (let j = 0; j < rings; j++) for (let i = 0; i < seg; i++) {
      const f = K.facing(K.face(at(j, i), at(j, i + 1), at(j + 1, i + 1), at(j + 1, i)), [cx, cy, cz]);
      if (!f) continue;
      const [a, b, c, d] = f[1];
      const mx = (a[0] + b[0] + c[0] + d[0]) / 4 - cx, my = (a[1] + b[1] + c[1] + d[1]) / 4 - cy, mz = (a[2] + b[2] + c[2] + d[2]) / 4 - cz;
      const n = [mx / (rx * rx), my / (ry * ry), mz / (rx * rx)], l = Math.hypot(...n) || 1;
      const normal = [n[0] / l, n[1] / l, n[2] / l];
      if (normal[0] * f[0][0] + normal[1] * f[0][1] + normal[2] * f[0][2] > .5) f[0] = normal;
      const s = f[0][1] * .72 + (cy + my - centreY) / halfY * .36;
      out[s > .3 ? 0 : s < dark ? 2 : 1].push(f);
    }
  }
  const crown = (bin, out, colors) => colors.forEach((color, i) => { if (out[i].length) bin.add(color, out[i], { crown: true }); });
  // Cluster layouts: [dx, dy, dz] and radius as fractions of the crown radius. Every
  // cluster stays inside the crown disc; heights step up to one side.
  const SPREAD = {
    blossom: [[0, .12, 0, .7], [.5, -.06, .1, .5], [-.47, 0, -.2, .52], [-.1, .1, .5, .48], [.14, .34, -.42, .46]],
    oak: [[0, .05, 0, .72], [.46, -.14, .2, .52], [-.44, -.08, -.18, .54], [-.14, .36, .24, .54], [.14, .56, -.2, .46]],
    fruit: [[0, .2, 0, .72], [.42, -.06, .18, .54], [-.38, -.02, -.24, .56]],
  };
  const TONES = { blossom: [LEAF.blossomTop, LEAF.blossomMid, LEAF.blossomUnder], oak: [LEAF.oakTop, LEAF.oakMid, LEAF.oakUnder] };
  TONES.fruit = TONES.oak;
  // Where a broadleaf crown sits: [lowest point, squash] above the lawn.
  // `under` applies over open lawn; a crown that reaches over paving keeps kids' headroom.
  const HEADROOM = 2.56;
  // `lift` stretches the cluster heights; `shade` is where the darkest tone starts.
  const HABIT = { blossom: { under: 1.8, squash: .96, girth: .16, lift: 1.35, shade: -.46 },
    oak: { under: 1.95, squash: .98, girth: .19, lift: 1.3, shade: -.28 },
    fruit: { under: 1.3, squash: .88, girth: .11, lift: 1.1, shade: -.28 } };
  const isWish = (x, z) => x === -3.6 && z === 36.5;
  function broadleaf(bin, species, x, z, r, rng) {
    const h = HABIT[species], wish = isWish(x, z);
    const under = wish ? 3.0 : paveDistance(x, z) < r ? HEADROOM : h.under;           // lanterns hang below RING_Y
    const layout = SPREAD[species];
    const low = Math.min(...layout.map(([, dy, , s]) => dy * h.lift * r - s * r * h.squash * 1.07));
    const centre = under - low, tilt = lean(rng), fork = Math.min(centre - .35, under - .42);
    const top = trunk(bin, x, z, fork, h.girth, wish ? [0, 0] : tilt);
    roots(bin, x, z, h.girth, rng);
    const out = [[], [], []], turn = rng() * TAU, c = Math.cos(turn), s = Math.sin(turn);
    const places = layout.map(([dx, dy, dz, size]) => [x + (dx * c - dz * s) * r, G + centre + dy * h.lift * r, z + (dx * s + dz * c) * r, size * r]);
    for (const i of [1, 2, 3]) {
      const p = places[i % places.length];
      bin.add(LEAF.trunk, K.beam([top[0], top[1] - .18, top[2]], [p[0], p[1], p[2]], h.girth * .72), { trunk: true });
    }
    const highest = Math.max(...places.map(p => p[1] + p[3] * h.squash));
    const lowest = G + under, mid = (highest + lowest) / 2;
    const balls = places.map(([px, py, pz, pr]) =>
      [px, py, pz, Math.min(pr, (r - Math.hypot(px - x, pz - z)) / 1.07), pr * h.squash]);
    balls.forEach(([px, py, pz, rx, ry], i) => {
      const own = [[], [], []];
      cluster(own, px, py, pz, rx, ry, rng, mid, (highest - lowest) / 2, 7, 4, h.shade);
      own.forEach((list, t) => out[t].push(...list.filter(([, pts]) => !balls.some(([ox, oy, oz, orx, ory], j) => j !== i &&
        pts.every(([a, b, c]) => ((a - ox) / orx) ** 2 + ((b - oy) / ory) ** 2 + ((c - oz) / orx) ** 2 < .9)))));
    });
    crown(bin, out, TONES[species]);
    if (species === 'fruit') for (let i = 0; i < 7; i++) {
      const a = i * 2.4 + turn, y = G + centre + r * (-.06 + .14 * Math.sin(i * 1.7));
      bin.add(LEAF.fruit, K.lathe([[0, -.1], [.1, 0], [0, .1]], 4, x + Math.cos(a) * r * .85, y, z + Math.sin(a) * r * .85), { crown: true });
    }
    if (species === 'blossom') {
      const fallen = [];
      for (let i = 0; i < 14; i++) {
        const a = rng() * TAU, d = .45 + rng() * r * 1.1, px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d;
        if (paveDistance(px, pz, 1) > .15) fallen.push(...flat(ngon(px, pz, .075, .05, 4, a), .012 + (i % 3) * .002));
      }
      if (fallen.length) bin.add(LEAF.blossomMid, fallen);
    }
  }
  // A tapered, slightly twisted spindle: nine sides, five rings, two tones.
  function cypress(bin, x, z, r, rng, height = 4.6, sides = 9) {
    const tilt = lean(rng).map(v => v * .4), k = height / 4.6;
    trunk(bin, x, z, .55 * k, Math.min(.13, r * .24), tilt, sides > 7 ? 7 : 5);
    const rings = [[.42, .55], [1.05, 1], [2.2, .88], [3.5, .5], [4.6, 0]];
    const at = (j, i) => {
      const [h, w] = rings[j], a = i / sides * TAU + j * .24, wob = w ? .94 + .06 * Math.sin(i * 2.7 + j) : 0;
      return [x + tilt[0] * h * k + Math.cos(a) * r * w * wob, G + h * k, z + tilt[1] * h * k - Math.sin(a) * r * w * wob];
    };
    const light = [], shade = [];
    for (let j = 0; j + 1 < rings.length; j++) for (let i = 0; i < sides; i++) {
      const f = K.face(at(j, i), at(j, i + 1), at(j + 1, i + 1), at(j + 1, i));
      if (f) (f[0][0] * -.5 + f[0][2] * -.6 + f[0][1] * .4 > .05 ? light : shade).push(f);
    }
    for (let i = 1; i + 1 < sides; i++) {
      const f = K.face(at(0, 0), at(0, i), at(0, i + 1));
      if (f) shade.push(f[0][1] > 0 ? K.flip(f) : f);
    }
    bin.add(LEAF.cypress, light, { crown: true });
    bin.add(LEAF.cypressShade, shade, { crown: true });
  }
  function palm(bin, x, z, r, rng) {
    const bend = rng() * TAU, c = Math.cos(bend), s = Math.sin(bend), top = 3.7;
    const spine = Array.from({ length: 6 }, (_, i) => {
      const t = i / 5;
      return [x + c * .42 * t * t, G + top * t, z + s * .42 * t * t];
    });
    bin.add(LEAF.bark, K.cyl(x, G, z, .24, .15, .22, 7), { trunk: true });
    for (let i = 0; i < 5; i++) {
      const rad = .14 - i * .012;
      bin.add(i % 2 ? LEAF.bark : LEAF.trunk, K.tube([spine[i], spine[i + 1]], t => rad + .022 * (1 - t), 7), { trunk: true });
    }
    const head = spine[5];
    const light = [], shade = [];
    for (let k = 0; k < 9; k++) {
      const a = k / 9 * TAU + bend, ca = Math.cos(a), sa = Math.sin(a), rise = k % 3 === 0 ? .7 : k % 3 === 1 ? .42 : .2;
      // Three lengths per frond, folded along the midrib.
      const mid = [0, .34, .7, 1].map((t, i) => [head[0] + ca * r * t, head[1] + [.05, rise, rise * .7, -.35][i], head[2] + sa * r * t]);
      const half = [.05, .2, .16, .012].map(w => w * (.75 + r * .3));
      for (const side of [-1, 1]) for (let i = 0; i < 3; i++) {
        const edge = j => [mid[j][0] - sa * half[j] * side, mid[j][1] - half[j] * .45, mid[j][2] + ca * half[j] * side];
        let f = K.face(mid[i], mid[i + 1], edge(i + 1), edge(i));
        if (!f) continue;
        if (f[0][1] < 0) f = K.flip(f);
        (side > 0 ? light : shade).push(f);
      }
    }
    bin.add(LEAF.oakTop, light, { crown: true });
    bin.add(LEAF.oakMid, shade, { crown: true });
    for (let i = 0; i < 3; i++) {
      const a = i * TAU / 3 + bend;
      bin.add(LEAF.bark, K.sphere(head[0] + Math.cos(a) * .13, head[1] - .1, head[2] + Math.sin(a) * .13, .11, .13, .11, 6, 4), { crown: true });
    }
    bin.add(LEAF.oakMid, K.sphere(head[0], head[1] + .06, head[2], .13, .2, .13, 6, 3), { crown: true });
  }
  function willow(bin, x, z, r, rng) {
    const top = trunk(bin, x, z, 2.3, .17, lean(rng));
    roots(bin, x, z, .17, rng);
    const cy = G + 3.0, out = [[], [], []];
    cluster(out, x, cy, z, r * .82, r * .56, rng, cy, r * .56, 10, 5);
    cluster(out, x + r * .2, cy + r * .42, z - r * .12, r * .52, r * .34, rng, cy, r * .56);
    crown(bin, out, [LEAF.willow, LEAF.oakTop, LEAF.oakMid]);
    for (const i of [-1, 1]) bin.add(LEAF.trunk, K.beam([top[0], top[1] - .1, top[2]], [x + i * r * .4, cy, z], .11), { trunk: true });
    for (let i = 0; i < 14; i++) {
      const a = i / 14 * TAU + rng() * .2, rad = r * (.74 + (i % 3) * .08), foot = .95 + rng() * .65;
      const px = x + Math.cos(a) * rad, pz = z + Math.sin(a) * rad;
      const square = (y, w, d) => [[px - w + d * Math.cos(a), y, pz - w + d * Math.sin(a)], [px + w + d * Math.cos(a), y, pz - w + d * Math.sin(a)],
        [px + w + d * Math.cos(a), y, pz + w + d * Math.sin(a)], [px - w + d * Math.cos(a), y, pz + w + d * Math.sin(a)]];
      bin.add(i % 2 ? LEAF.willow : LEAF.oakTop, K.hull(square(G + foot, .012, .08), square(cy + .12, .1, -.06)), { crown: true });
    }
  }
  // Street trees stand in a ring of stones, lawn trees in grass tufts.
  function foot(bin, species, x, z, rng) {
    const stones = species === 'blossom' || (species === 'oak' && z > 50);
    for (let i = 0; i < 6; i++) {
      const a = i / 6 * TAU + .2, d = .43, px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d;
      if (paveDistance(px, pz, 1) < .12) continue;
      if (stones) bin.add(PAVE.kerb, K.taperBox(px, G, pz, .26, .14, .2, .09, .065, -a + Math.PI / 2), { pit: true });
      else if (i % 2 === 0) bin.add(i % 4 ? LEAF.oakMid : LEAF.oakTop,
        K.lathe([[0, 0], [.075, 0], [0, .13 + rng() * .08]], 4, px, G, pz), { pit: true });
    }
  }
  function plant(bin, index) {
    const [species, x, z, r] = PLAN.trees[index], rng = seeded(1000 + index * 37);
    const meta = { tree: index };
    const mine = K.Bin();
    if (species === 'cypress') cypress(mine, x, z, r, rng);
    else if (species === 'palm') palm(mine, x, z, r, rng);
    else if (species === 'willow') willow(mine, x, z, r, rng);
    else broadleaf(mine, species, x, z, r, rng);
    if (species !== 'cypress' || index < 16) foot(mine, species, x, z, rng);
    for (const item of mine.items()) bin.put(Object.assign(item, meta));
  }
  function grove(bin) {
    const rng = seeded(20261222);
    for (const [species, x, z, r] of GROVES) {
      if (species === 'cypress') { cypress(bin, x, z, r, rng, 3.6 + rng() * 1.4, 6); continue; }
      trunk(bin, x, z, 1.7, .14 * r, lean(rng), 5);
      const out = [[], [], []], cy = G + 1.6 + r * .8;
      for (const [dx, dy, dz, s] of [[0, .1, 0, .76], [.42, -.15, .2, .55], [-.3, .42, -.18, .55]])
        cluster(out, x + dx * r, cy + dy * r, z + dz * r, s * r, s * r * .8, rng, cy, r * .8, 7, 3);
      crown(bin, out, TONES.oak);
    }
  }
  // One soft contact shade per crown, registered once.
  let shaded = false;
  function shade() {
    if (shaded || typeof houseOutdoorFX === 'undefined' || !houseOutdoorFX.addShadow) return;
    shaded = true;
    for (const [, x, z, r] of PLAN.trees) houseOutdoorFX.addShadow(x, z, Math.max(.7, r * 1.15), Math.max(.6, r), .26, -1.135);
    for (const [, x, z, r] of GROVES) houseOutdoorFX.addShadow(x, z, Math.max(.8, r * 1.2), Math.max(.7, r), .22, -1.16);
  }

  // ------------------------------------------------------------ the knoll under the bell tower
  // Handed to town.js as one more item of its lawn colour (no extra draw).
  function knoll(color) {
    const bin = K.Bin();
    bin.add(color, K.lathe([[0, 0], [7.5, 0], [6.7, .64], [5.7, .76], [4.9, 1.36], [3.9, 1.5], [3.0, 2.12], [0, 2.12]],
      22, KNOLL.x, G - .02, KNOLL.z));
    return bin.items();
  }

  // ------------------------------------------------------------ build
  // Generators in warm-up order, each small enough for one frame.
  const near = (from, to) => bin => { for (let i = from; i < Math.min(to, PLAN.trees.length); i++) plant(bin, i); };
  const GENERATE = Object.freeze([
    streets,
    courts,
    kerbs(0, 2), kerbs(2, 4), kerbs(4, 8), kerbs(8, 16), kerbs(16, 24), kerbs(24, REGIONS.length),
    bin => { compass(bin); stepping(bin); },
    verge,
    bin => { bushes(bin); furniture(bin); },
    bin => { lamps(bin); shade(); },
    near(0, 6), near(6, 16), near(16, 26), near(26, 34), near(34, 41),
    grove,
  ]);
  const live = () => typeof gl !== 'undefined' && !!gl && typeof createStaticBatch === 'function' &&
    typeof drawBatch === 'function';
  let bin = null, made = 0;
  const batches = PACKS.map(() => null);
  const built = () => batches.every(Boolean);
  function generate(upto) {
    if (built()) return;
    bin ??= K.Bin();
    while (made < upto) GENERATE[made++](bin);
  }
  function pack(i) {
    if (batches[i]) return;
    generate(GENERATE.length);
    batches[i] = createStaticBatch(bin.items(PACKS[i]));
    if (built()) bin = null;
  }
  const STEPS = Object.freeze([...GENERATE.map((_, i) => () => generate(i + 1)), ...PACKS.map((_, i) => () => pack(i))]);
  const warmSteps = () => live() ? STEPS.slice() : [];

  // ------------------------------------------------------------ draw (no per-frame allocations)
  const OPTS = Object.freeze({ group: 'town', layer: 'base' });
  const POOL_LIGHT = [1, .78, .45];
  let pools = null, identity = null;
  // Every loop lamp's pool of light in one mesh: one additive draw for all of them.
  function poolMesh() {
    const faces = [], R = 1.7;
    for (const [x, z] of loopLamps()) {
      const at = k => [x + R * Math.sin((k + .5) * TAU / 8), G + .09, z + R * Math.cos((k + .5) * TAU / 8)];
      for (let k = 0; k < 8; k += 2) faces.push([[0, 1, 0], [[x, G + .09, z], at(k - 1), at(k), at(k + 1)]]);
    }
    return mesh(faces);
  }
  function draw(level = 0) {
    if (!live()) return 0;
    if ((typeof silhouetteColor !== 'undefined' && silhouetteColor) ||
        (typeof structureLog !== 'undefined' && structureLog)) return 0;
    if (!built()) for (let i = 0; i < STEPS.length; i++) STEPS[i]();
    let n = 0;
    const glow = batches.length - 1;
    for (let i = 0; i < glow; i++) n += drawBatch(batches[i], undefined, 0, OPTS);
    n += drawBatch(batches[glow], undefined, .12 + .88 * level, OPTS);
    if (level > .02 && typeof addLight === 'function' && typeof mesh === 'function' && typeof translate === 'function') {
      pools ??= poolMesh();
      identity ??= translate(0, 0, 0);
      addLight(pools, identity, POOL_LIGHT, .26 * level, 'town');
      n++;
    }
    return n;
  }

  // ------------------------------------------------------------ world queries
  const KID = .45;
  let discs = null;
  function solids() {
    return discs ??= [
      ...PLAN.trees.map(([, x, z]) => [x, z, .25]), ...GROVES.map(([, x, z]) => [x, z, .25]),
      ...PLAN.lamps.map(([x, z]) => [x, z, .2]), ...loopLamps().map(([x, z]) => [x, z, .2]),
      [PLAN.mailbox[0], PLAN.mailbox[1], .22], [BENCH.x, BENCH.z, BENCH.r], [KNOLL.x, KNOLL.z, KNOLL.solid],
    ];
  }
  function blocks(x, z, r = KID) {
    for (const [cx, cz, cr] of solids()) {
      const dx = x - cx, dz = z - cz, reach = cr + r;
      if (dx * dx + dz * dz < reach * reach) return true;
    }
    return false;
  }
  // Freshly generated, for tests and tools; never used by draw().
  function items() {
    const all = K.Bin();
    for (const step of GENERATE) step(all);
    return { all: all.items(), packs: PACKS.map(c => all.items(c)) };
  }
  const debug = () => ({ built: built(), batches: batches.map(b => b ? b.ranges.length : 0), vertices: batches.map(b => b ? b.count : 0) });

  return Object.freeze({ PLAN, GROVES, KNOLL, BENCH, REGIONS, PAVE, LEAF, GLASS, PACKS, HEIGHTS: Y, STEPS, warmSteps, draw, blocks,
    paved, paveDistance, inRegion, kerbRuns, loopLamps, knoll, items, debug });
})();
