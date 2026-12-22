// Swallow Lock - Yanwei Shuizha. Western canal lock: arched bridge, waterwheel, mail barge.
(() => {
  'use strict';

  const B = { x0: -54, x1: -34, z0: 38, z1: 72 };
  const G = -1.2;
  const WATER_Y = -1.36;
  const WATER_Z0 = 46.0;
  const WATER_Z1 = 62.0;
  const DECK_HALF = 2.2;
  const RAIL_HALF = 2.5;
  const PARAPET_H = 0.42;
  const BR_Z0 = 42;
  const BR_Z1 = 66;
  const ARCH_HALF = 5.0;   // arch span z 49..59
  const ARCH_RISE = 1.1;
  const WHEEL = { x: -39.28, z: 49.8, r: 2.2 };
  const GATE = { x: -46.2, z0: 51.5, z1: 56.5, top: -0.6 };
  const STONE = '#9a8f80';
  const COPING = '#b4a997';

  function bridgeY(z) {
    const t = Math.max(0, Math.min(1, (z - 42) / 24));
    return -1.2 + 1.2 * Math.sin(Math.PI * t) ** 2;
  }
  // Visible deck surface: the walk profile, lifted a hair above the lawn at its two ends.
  const deckY = (z) => Math.max(G + 0.03, bridgeY(z));
  function archY(z) {
    const u = (z - 54) / ARCH_HALF;
    return Math.abs(u) >= 1 ? -1.5 : WATER_Y + ARCH_RISE * Math.sqrt(1 - u * u);
  }

  // Lock house footprint, north-east bank overlooking the canal and waterwheel.
  const HOUSE = { x0: -39.0, x1: -34.6, z0: 41.8, z1: 46.8 };

  function owns(x, z) {
    return x >= B.x0 && x <= B.x1 && z >= B.z0 && z <= B.z1;
  }

  function houseSolid(x, z, r) {
    return x + r > HOUSE.x0 && x - r < HOUSE.x1 && z + r > HOUSE.z0 && z - r < HOUSE.z1;
  }

  function waterAt(x, z) {
    return z > WATER_Z0 && z < WATER_Z1 &&
      !(x > -43 - DECK_HALF && x < -43 + DECK_HALF && z > BR_Z0 && z < BR_Z1);
  }

  function railAt(x, z) {
    return z > BR_Z0 + 0.35 && z < BR_Z1 - 0.35 &&
      Math.abs(x + 43) > DECK_HALF && Math.abs(x + 43) < RAIL_HALF;
  }

  function slopeEdgeAt(x, z) {
    if (z <= BR_Z0 || z >= BR_Z1) return false;
    const rise = bridgeY(z) - G;
    if (rise < 0.14) return false;
    return Math.abs(x + 43) > DECK_HALF && Math.abs(x + 43) < DECK_HALF + 1.3;
  }

  const HOUSE_WALLS = [
    [-38.85, 44.3, 0.3, 3.0, 4.9],
    [-34.75, 44.3, 0.3, 3.0, 4.9],
    [-36.8, 41.95, 4.4, 3.0, 0.3],
    [-36.8, 46.65, 4.4, 3.0, 0.3]
  ];
  const HOUSE_ROOF = [
    [-36.8, G + 3.62, 43.05, 5.1, 0.22, 3.1, -0.52],
    [-36.8, G + 3.62, 45.55, 5.1, 0.22, 3.1, 0.52]
  ];

  function staticItems(ctx) {
    const P = ctx.palette;
    const items = [];
    const box = (x, y, z, w, h, d, color, extra) => {
      const it = { x, y, z, w, h, d, color };
      if (extra) Object.assign(it, extra);
      items.push(it);
      return it;
    };
    // Box spanning y0..y1.
    const block = (x, y0, y1, z, w, d, color) => box(x, (y0 + y1) / 2, z, w, y1 - y0, d, color);

    // --- Road approaches (north z38..42, south z66..72) ---
    block(-43, G - 0.05, G + 0.03, 40, 4.4, 4.0, STONE);
    block(-43, G - 0.05, G + 0.03, 69, 4.4, 6.0, STONE);

    // --- Low stone wing walls flanking the deck ends ---
    for (const zc of [43.2, 64.8]) {
      for (const s of [-1, 1]) {
        block(-43 + s * 3.8, G - 0.1, G + 0.42, zc, 2.72, 1.8, STONE);
        block(-43 + s * 3.82, G + 0.4, G + 0.52, zc, 2.76, 1.92, COPING);
      }
    }
    // Parapet end posts.
    for (const z of [BR_Z0, BR_Z1]) {
      for (const s of [-1, 1]) {
        block(-43 + s * 2.37, G - 0.1, G + 0.7, z, 0.38, 0.42, STONE);
        block(-43 + s * 2.37, G + 0.68, G + 0.8, z, 0.48, 0.52, COPING);
      }
    }

    // --- Canal basin kerbs, flush with the lawn ---
    for (const z of [46.75, 61.25]) {
      block(-49.25, -1.5, G + 0.08, z, 7.7, 0.3, STONE);
      block(-39.2, -1.5, G + 0.08, z, 2.7, 0.3, STONE);
    }
    block(-53.05, -1.5, G + 0.08, 54, 0.3, 14.8, STONE);
    block(-37.9, -1.5, G + 0.08, 54, 0.3, 14.8, STONE);

    // --- Stone gate jambs across the canal, west of the bridge ---
    for (const [z0, z1] of [[46.8, GATE.z0], [GATE.z1, 61.2]]) {
      block(GATE.x, -1.5, GATE.top, (z0 + z1) / 2, 0.6, z1 - z0, STONE);
      block(GATE.x, GATE.top - 0.02, GATE.top + 0.1, (z0 + z1) / 2, 0.72, z1 - z0 + 0.04, COPING);
    }

    // --- Two piers carrying the waterwheel axle ---
    for (const [px, w] of [[-40.05, 0.4], [-38.5, 0.45]]) {
      block(px, -1.5, 0.66, WHEEL.z, w, 1.0, STONE);
      block(px, 0.64, 0.78, WHEEL.z, w + 0.1, 1.12, COPING);
    }

    // --- Timber lock house (hero building), north-east bank overlooking the canal ---
    block(-36.8, -1.5, G + 0.24, 44.3, 4.8, 5.4, STONE);
    for (const w of HOUSE_WALLS) box(w[0], G + 1.5, w[1], w[2], w[3], w[4], P.ivory);
    for (const s of [-1, 1]) {
      box(-36.8 + s * 2.02, G + 1.5, 42.05, 0.16, 3.0, 0.16, P.timber);
      box(-36.8 + s * 2.02, G + 1.5, 46.55, 0.16, 3.0, 0.16, P.timber);
    }
    const win = (x, y, z, w, h, d) => {
      box(x, y, z, w + 0.06, h + 0.16, d + 0.16, P.walnut);
      box(x, y, z, w + 0.1, h, d, P.petrol);
    };
    win(-39.0, G + 1.65, 43.2, 0.06, 0.95, 0.72);
    win(-39.0, G + 1.65, 45.4, 0.06, 0.95, 0.72);
    box(-36.8, G + 1.75, 46.82, 1.01, 1.06, 0.06, P.walnut);
    box(-36.8, G + 1.75, 46.84, 0.85, 0.9, 0.06, P.petrol);
    win(-34.6, G + 1.7, 44.3, 0.06, 0.8, 0.7);
    // Door recess + step on the west facade facing the bridge.
    box(-39.02, G + 1.05, 44.3, 0.1, 2.1, 1.0, P.walnut);
    box(-39.06, G + 1.0, 44.3, 0.06, 1.9, 0.82, P.timber);
    box(-39.35, G + 0.06, 44.3, 0.6, 0.12, 1.1, STONE);
    // Projecting eaves + terracotta gable roof + copper ridge.
    box(-36.8, G + 3.02, 44.3, 5.0, 0.16, 5.5, P.walnut);
    for (const r of HOUSE_ROOF) box(r[0], r[1], r[2], r[3], r[4], r[5], P.terracotta, { rx: r[6], type: 'roof' });
    box(-36.8, G + 4.4, 44.3, 5.2, 0.22, 0.34, P.copper);
    // Chimney and weather vane.
    box(-35.7, G + 4.4, 45.2, 0.5, 1.2, 0.5, P.terracotta);
    box(-35.7, G + 5.06, 45.2, 0.66, 0.14, 0.66, P.walnut);
    box(-36.8, G + 4.75, 44.3, 0.06, 0.6, 0.06, P.walnut);
    box(-36.8, G + 5.05, 44.3, 0.7, 0.05, 0.16, P.copper, { ry: 0.5 });
    // One small parcel cluster and the lantern bracket.
    box(-39.4, G + 0.17, 46.0, 0.44, 0.36, 0.4, P.timber, { ry: 0.2 });
    box(-39.38, G + 0.47, 46.02, 0.3, 0.26, 0.3, P.crimson, { ry: -0.35 });
    box(-39.15, G + 2.3, 42.6, 0.34, 0.06, 0.06, P.walnut);
    box(-39.28, G + 2.16, 42.6, 0.16, 0.24, 0.16, '#ffd27a');

    // --- Mooring bollards + lantern posts along both banks ---
    const bollards = [[-46.6, 46.4], [-46.6, 61.6], [-39.4, 46.4], [-39.4, 61.6]];
    for (const b of bollards) {
      block(b[0], G - 0.05, G + 0.56, b[1], 0.28, 0.28, P.walnut);
      block(b[0], G + 0.54, G + 0.66, b[1], 0.36, 0.36, P.timber);
    }
    const lanterns = [[-46.4, 40.5], [-39.6, 40.5], [-46.4, 67.5], [-39.6, 67.5], [-40.6, 63.4]];
    for (const l of lanterns) {
      block(l[0], G - 0.1, G + 0.22, l[1], 0.32, 0.32, STONE);
      block(l[0], G + 0.2, G + 2.14, l[1], 0.1, 0.1, P.walnut);
      block(l[0], G + 2.12, G + 2.46, l[1], 0.28, 0.28, '#ffd27a');
      block(l[0], G + 2.44, G + 2.56, l[1], 0.42, 0.42, P.terracotta);
    }

    // --- Bell post at the action point (-43, 48), standing on the east parapet ---
    const py = bridgeY(48);
    block(-40.55, py + 0.3, py + 1.86, 48, 0.14, 0.14, P.walnut);
    box(-40.55, py + 1.86, 48, 0.5, 0.1, 0.16, P.copper);
    box(-40.55, py + 1.62, 48, 0.2, 0.3, 0.2, P.copper);
    box(-40.55, py + 0.48, 48, 0.36, 0.14, 0.36, COPING);

    return items;
  }

  function blocks(x, z, radius) {
    if (!owns(x, z)) return false;
    const r = radius || 0;
    if (houseSolid(x, z, r)) return true;
    if (waterAt(x, z)) return true;
    if (railAt(x, z)) return true;
    if (slopeEdgeAt(x, z)) return true;
    // Abutment wing walls outside the deck corridor.
    for (const zc of [43.2, 64.8]) {
      if (Math.abs(z - zc) < 1.0 + r && Math.abs(x + 43) > DECK_HALF && Math.abs(x + 43) < 5.2 + r) return true;
    }
    // Bollards and lantern posts.
    const posts = [[-46.6, 46.4], [-46.6, 61.6], [-39.4, 46.4], [-39.4, 61.6],
      [-46.4, 40.5], [-39.6, 40.5], [-46.4, 67.5], [-39.6, 67.5], [-40.6, 63.4], [-40.55, 48]];
    for (const p of posts) {
      const dx = x - p[0], dz = z - p[1];
      if (dx * dx + dz * dz < (0.24 + r) * (0.24 + r)) return true;
    }
    return false;
  }

  function elevation(x, z) {
    if (!owns(x, z)) return null;
    if (Math.abs(x + 43) <= DECK_HALF && z >= BR_Z0 && z <= BR_Z1) return bridgeY(z);
    return G;
  }

  // ---- geometry helpers (build-time only) ----
  // Quad wound so its normal agrees with `hint`.
  function quad(a, b, c, d, hint) {
    const u = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const v = [d[0] - b[0], d[1] - b[1], d[2] - b[2]];
    let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    n = [n[0] / l, n[1] / l, n[2] / l];
    if (n[0] * hint[0] + n[1] * hint[1] + n[2] * hint[2] < 0) return [[-n[0], -n[1], -n[2]], [a, d, c, b]];
    return [n, [a, b, c, d]];
  }

  // Box centred at (cx,cy,cz), optionally rotated by `a` about the X axis through the origin.
  function boxFaces(cx, cy, cz, w, h, d, a = 0) {
    const ca = Math.cos(a), sa = Math.sin(a);
    const rot = (p) => [p[0], p[1] * ca - p[2] * sa, p[1] * sa + p[2] * ca];
    const p = (sx, sy, sz) => rot([cx + sx * w / 2, cy + sy * h / 2, cz + sz * d / 2]);
    const f = (v, n) => quad(p(...v[0]), p(...v[1]), p(...v[2]), p(...v[3]), rot(n));
    return [
      f([[-1, 1, -1], [1, 1, -1], [1, 1, 1], [-1, 1, 1]], [0, 1, 0]),
      f([[-1, -1, 1], [1, -1, 1], [1, -1, -1], [-1, -1, -1]], [0, -1, 0]),
      f([[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]], [0, 0, 1]),
      f([[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]], [0, 0, -1]),
      f([[1, -1, 1], [1, -1, -1], [1, 1, -1], [1, 1, 1]], [1, 0, 0]),
      f([[-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1]], [-1, 0, 0])
    ];
  }

  // Deck, stone arch soffit, solid spandrel/parapet walls, coping and arch rings.
  function bridgeFaces() {
    const deck = [], walls = [], trim = [];
    const N = 48;
    for (let i = 0; i < N; i++) {
      const za = BR_Z0 + i * 24 / N, zb = BR_Z0 + (i + 1) * 24 / N;
      const ya = deckY(za), yb = deckY(zb);
      deck.push(quad([-45.22, ya, za], [-40.78, ya, za], [-40.78, yb, zb], [-45.22, yb, zb], [0, 1, 0]));
      for (const s of [-1, 1]) {
        const xi = -43 + s * DECK_HALF, xo = -43 + s * RAIL_HALF;
        const ta = bridgeY(za) + PARAPET_H, tb = bridgeY(zb) + PARAPET_H;
        walls.push(quad([xo, -1.5, za], [xo, -1.5, zb], [xo, tb, zb], [xo, ta, za], [s, 0, 0]));
        walls.push(quad([xi, ya - 0.05, za], [xi, yb - 0.05, zb], [xi, tb, zb], [xi, ta, za], [-s, 0, 0]));
        const ci = xi - s * 0.02, co = xo + s * 0.06;
        trim.push(quad([ci, ta + 0.08, za], [co, ta + 0.08, za], [co, tb + 0.08, zb], [ci, tb + 0.08, zb], [0, 1, 0]));
        trim.push(quad([co, ta, za], [co, tb, zb], [co, tb + 0.08, zb], [co, ta + 0.08, za], [s, 0, 0]));
        trim.push(quad([ci, ta, za], [ci, tb, zb], [ci, tb + 0.08, zb], [ci, ta + 0.08, za], [-s, 0, 0]));
      }
    }
    // Arch opening: dark soffit, then cut spandrels around it with a raised stone ring.
    const soffit = [];
    const M = 20;
    for (let i = 0; i < M; i++) {
      const a0 = Math.PI * i / M, a1 = Math.PI * (i + 1) / M;
      const z0 = 54 - ARCH_HALF * Math.cos(a0), z1 = 54 - ARCH_HALF * Math.cos(a1);
      const y0 = archY(z0), y1 = archY(z1);
      soffit.push(quad([-45.5, y0, z0], [-40.5, y0, z0], [-40.5, y1, z1], [-45.5, y1, z1], [0, -1, 0]));
      for (const s of [-1, 1]) {
        const x = -43 + s * (RAIL_HALF + 0.03);
        const o0 = Math.min(y0 + 0.2, bridgeY(z0) - 0.02), o1 = Math.min(y1 + 0.2, bridgeY(z1) - 0.02);
        trim.push(quad([x, y0, z0], [x, y1, z1], [x, o1, z1], [x, o0, z0], [s, 0, 0]));
      }
    }
    return { deck, walls, trim, soffit };
  }

  // Cut the outer walls along the arch so the canal opening stays clear.
  function openArch(walls) {
    return walls.map(([n, v]) => {
      if (v[0][1] !== -1.5) return [n, v];
      return [n, v.map((p) => p[1] === -1.5 ? [p[0], Math.max(-1.5, archY(p[2])), p[2]] : p)];
    });
  }

  function buildMeshes(ctx) {
    const P = ctx.palette;
    const M = ctx.mat;
    const geom = ctx.geom;

    // Painted lock-house sign: one swallow with a forked tail.
    const signTex = ctx.paint(128, 128, (g, w, h) => {
      g.fillStyle = '#F2DFC0';
      g.fillRect(0, 0, w, h);
      g.strokeStyle = '#49352F';
      g.lineWidth = 6;
      g.strokeRect(6, 6, w - 12, h - 12);
      g.fillStyle = '#26565B';
      g.beginPath();
      g.moveTo(64, 28);
      g.quadraticCurveTo(74, 34, 72, 50);
      g.quadraticCurveTo(94, 42, 114, 62);
      g.quadraticCurveTo(90, 60, 72, 70);
      g.lineTo(88, 104);
      g.lineTo(64, 82);
      g.lineTo(40, 104);
      g.lineTo(56, 70);
      g.quadraticCurveTo(38, 60, 14, 62);
      g.quadraticCurveTo(34, 42, 56, 50);
      g.quadraticCurveTo(54, 34, 64, 28);
      g.fill();
      g.fillStyle = '#A63F43';
      g.beginPath();
      g.arc(64, 44, 6, 0, Math.PI * 2);
      g.fill();
    });

    const draws = [];
    const I = M.translate(0, 0, 0);
    const add = (mesh, model, color, tex, glow) => {
      draws.push({ mesh, model, color, tex: tex || null, glow: glow || 0 });
    };

    // Spray at the foot of the lock fall.
    if (typeof houseOutdoorFX !== 'undefined' && houseOutdoorFX.addEmitter) {
      houseOutdoorFX.addEmitter('mist', {
        min: [GATE.x - 0.8, WATER_Y, GATE.z0 + 0.1], max: [GATE.x - 0.15, WATER_Y + 0.8, GATE.z1 - 0.1]
      }, 30);
    }

    // 1) Canal surface.
    add(geom.plane(),
      M.chain(M.translate(-44, WATER_Y, 54), M.scale(20, 1, 16.0)),
      '#398899');

    // 2) Arched bridge.
    const br = bridgeFaces();
    add(ctx.mesh(br.deck), I, STONE);
    add(ctx.mesh(openArch(br.walls)), I, STONE);
    add(ctx.mesh(br.trim), I, COPING);
    add(ctx.mesh(br.soffit), I, '#6f675d');

    // 3) Spillway sheet on the downstream face of the gates.
    add(ctx.mesh([quad(
      [GATE.x - 0.14, GATE.top - 0.08, GATE.z0], [GATE.x - 0.14, GATE.top - 0.08, GATE.z1],
      [GATE.x - 0.42, WATER_Y, GATE.z1], [GATE.x - 0.42, WATER_Y, GATE.z0], [-1, 0.4, 0])]),
      I, '#a8d8e6', null, 0.12);

    // 4) Lock-house gables.
    const gables = [];
    for (const x of [-39.0, -34.6]) {
      const hint = [x < -36 ? -1 : 1, 0, 0];
      gables.push(quad([x, G + 3.05, 41.95], [x, G + 3.05, 46.65], [x, G + 4.32, 44.3], [x, G + 4.32, 44.3], hint));
    }
    add(ctx.mesh(gables), I, P.ivory);

    // 5) Upright waterwheel: rims in the YZ plane, spokes, paddles and axle share one spin.
    const rimMesh = geom.ring(WHEEL.r, 0.1, 32, 6);
    const spokes = [];
    for (let i = 0; i < 8; i++) {
      const a = Math.PI * 2 * i / 8;
      for (const x of [-0.36, 0.36]) spokes.push(...boxFaces(x, WHEEL.r / 2, 0, 0.09, WHEEL.r, 0.12, a));
    }
    for (let i = 0; i < 12; i++) {
      spokes.push(...boxFaces(0, WHEEL.r, 0, 0.88, 0.42, 0.09, Math.PI * 2 * i / 12));
    }
    spokes.push(...boxFaces(0, 0, 0, 0.82, 0.46, 0.46), ...boxFaces(0, 0, 0, 0.82, 0.46, 0.46, Math.PI / 4));
    const wheelMesh = ctx.mesh(spokes);
    // Axle spans pier to pier.
    const axleMesh = ctx.mesh(boxFaces(0.02, 0, 0, 1.75, 0.2, 0.2));

    // 6) Paired timber lock gates, hinged at the stone jambs.
    const leafLen = (GATE.z1 - GATE.z0) / 2 + 0.03;
    const leaf = (dir) => {
      const f = boxFaces(0, (GATE.top - 1.5) / 2, dir * leafLen / 2, 0.22, GATE.top + 1.5, leafLen);
      f.push(...boxFaces(0, GATE.top, dir * leafLen / 2, 0.34, 0.1, leafLen));
      f.push(...boxFaces(-0.13, GATE.top - 0.3, dir * leafLen / 2, 0.06, 0.1, leafLen - 0.2));
      return ctx.mesh(f);
    };
    const gateMeshA = leaf(1);
    const gateMeshB = leaf(-1);

    // 7) Moored mail barge hull (merged box + cabin), rocking live.
    const bargeFaces = [];
    bargeFaces.push(...boxFaces(0, 0, 0, 1.7, 0.6, 5.2));
    bargeFaces.push(...boxFaces(0, 0.5, -1.2, 1.3, 0.7, 1.8));
    bargeFaces.push(...boxFaces(0, 0.9, -1.2, 1.4, 0.12, 1.9));
    const bargeMesh = ctx.mesh(bargeFaces);
    const bargeTrimMesh = ctx.mesh(boxFaces(0, 0.5, 1.4, 1.5, 0.5, 1.6));

    // 8) Single-quad swallow sign above the door on the west facade.
    add(geom.quad(),
      M.chain(M.translate(-39.06, G + 2.52, 44.3), M.rotY(-Math.PI / 2), M.scale(0.8, 0.8, 1)),
      null, signTex);

    // Bell (dome) at the action post, swings live.
    const bellMesh = geom.dome(14, 6);

    // Tiny illuminated mailboat that emerges under the arch on bell ring.
    const boatFaces = [];
    boatFaces.push(...boxFaces(0, 0, 0, 0.7, 0.3, 1.5));
    boatFaces.push(...boxFaces(0, 0.28, -0.2, 0.5, 0.34, 0.7));
    const boatMesh = ctx.mesh(boatFaces);

    // Dynamic batch for water glints + droplets + amber reflections.
    const dynamic = ctx.createDynamicBatch();

    return {
      draws,
      dynamic,
      signTex,
      rimMesh,
      wheelMesh,
      axleMesh,
      gateMeshA,
      gateMeshB,
      bargeMesh,
      bargeTrimMesh,
      boatMesh,
      bellMesh,
      wheelCenter: { x: WHEEL.x, y: WATER_Y + WHEEL.r - 0.35, z: WHEEL.z },
      wheelR: WHEEL.r
    };
  }

  function drawLive(ctx, res) {
    const st = ctx.state;
    const M = ctx.mat;
    const P = ctx.palette;
    const E = P.emissive;
    const night = ctx.night;
    const t = ctx.time;
    const dt = ctx.dt;
    const reduced = ctx.reducedMotion;

    if (st.bellT === undefined) {
      st.bellT = 99;
      st.wheelBoost = 0;
      st.gateLift = 0;
      st.boatRun = 0;
      st.sparkle = 0;
      st.wheelAngle = 0;
      st.glints = [];
      const r = ctx.random('swallow-lock-glints');
      for (let i = 0; i < 26; i++) {
        st.glints.push({
          x: -52.5 + r() * 14,
          z: 47.3 + r() * 13.4,
          ph: r() * Math.PI * 2,
          sp: 0.5 + r() * 1.2,
          sz: 0.12 + r() * 0.2
        });
      }
    }

    st.bellT += dt;
    st.wheelBoost = Math.max(0, st.wheelBoost - dt * 0.35);
    st.gateLift = Math.max(0, st.gateLift - dt * 0.25);
    st.sparkle = Math.max(0, st.sparkle - dt * 0.5);
    if (st.boatRun > 0) {
      st.boatRun += dt * 0.12;
      if (st.boatRun >= 1) st.boatRun = 0;
    }

    // Waterwheel: one spin transform for every part; accelerates after the bell.
    const baseSpeed = reduced ? 0.12 : 0.35;
    st.wheelAngle += (baseSpeed + st.wheelBoost * 1.6) * dt;
    const wc = res.wheelCenter;
    const spin = M.chain(M.translate(wc.x, wc.y, wc.z), M.rotX(st.wheelAngle));
    const wood = M.rgb(P.timber);
    for (const x of [-0.36, 0.36]) {
      ctx.draw(res.rimMesh, M.chain(spin, M.translate(x, 0, 0), M.rotZ(Math.PI / 2)), wood, null, 0);
    }
    ctx.draw(res.wheelMesh, spin, wood, null, 0);
    ctx.draw(res.axleMesh, spin, M.rgb(P.walnut), null, 0);

    // Lock gates swing open on the bell.
    const open = st.gateLift * 0.8;
    ctx.draw(res.gateMeshA, M.chain(M.translate(GATE.x, 0, GATE.z0), M.rotY(-open)), wood, null, 0);
    ctx.draw(res.gateMeshB, M.chain(M.translate(GATE.x, 0, GATE.z1), M.rotY(open)), wood, null, 0);

    // Moored barge rocks gently on the west canal bank.
    const rock = reduced ? 0 : Math.sin(t * 0.7) * 0.03;
    const bob = reduced ? 0 : Math.sin(t * 0.9) * 0.04;
    const bargeModel = M.chain(
      M.translate(-50.4, WATER_Y + 0.2 + bob, 51.8),
      M.rotY(0.06),
      M.rotZ(rock)
    );
    ctx.draw(res.bargeMesh, bargeModel, wood, null, 0);
    ctx.draw(res.bargeTrimMesh, bargeModel, M.rgb(P.crimson), null, 0.12 + night * 0.15);

    // Illuminated mailboat emerges east-west under the arch after bell.
    if (st.boatRun > 0) {
      const p = st.boatRun;
      const bx = -45.2 + p * 6.4;
      const scale = Math.min(1, p * 4) * Math.min(1, (1 - p) * 4);
      const boatModel = M.chain(
        M.translate(bx, WATER_Y + 0.14 + Math.sin(t * 2) * 0.02, 54),
        M.rotY(Math.PI / 2),
        M.scale(scale, scale, scale)
      );
      ctx.draw(res.boatMesh, boatModel, M.rgb(P.ivory), null, 0.35 + night * 0.3);
    }

    // Bell swing decay.
    const swing = st.bellT < 3 ? Math.sin(st.bellT * 14) * Math.exp(-st.bellT * 1.2) * 0.4 : 0;
    const bellModel = M.chain(
      M.translate(-40.55, bridgeY(48) + 1.34, 48),
      M.rotZ(swing),
      M.scale(0.34, 0.3, 0.34)
    );
    ctx.draw(res.bellMesh, bellModel, M.rgb(P.copper), null, 0.2 + night * 0.2);

    // Dynamic batch: water glints + droplets + dusk amber reflections.
    if (!st.batchItems) st.batchItems = [];
    const items = st.batchItems;
    items.length = 0;
    const glintCount = reduced ? 10 : 22;
    for (let i = 0; i < glintCount; i++) {
      const g = st.glints[i];
      const tw = 0.5 + 0.5 * Math.sin(t * g.sp + g.ph);
      const alpha = (0.12 + tw * 0.3) * (0.5 + st.sparkle * 0.8);
      if (alpha < 0.05) continue;
      items.push({
        x: g.x, y: WATER_Y + 0.01, z: g.z,
        w: g.sz * (0.7 + tw * 0.5), h: 0.02, d: g.sz * 0.45,
        color: P.celadon
      });
    }
    if (!reduced) {
      for (let i = 0; i < 4; i++) {
        const a = st.wheelAngle + i * Math.PI / 2;
        const fall = (t * 1.5 + i * 0.7) % 1;
        const y = wc.y + Math.sin(a) * res.wheelR - fall * 1.2;
        if (y < WATER_Y) continue;
        items.push({
          x: wc.x + 0.2, y, z: wc.z + Math.cos(a) * res.wheelR,
          w: 0.07, h: 0.1, d: 0.07,
          color: P.celadon
        });
      }
    }
    if (night > 0.05) {
      for (let i = 0; i < 7; i++) {
        const z = 48 + i * 2;
        const flick = 0.5 + 0.5 * Math.sin(t * 1.3 + i * 1.7);
        items.push({
          x: -48.6 + Math.sin(t * 0.4 + i) * 0.8, y: WATER_Y + 0.02, z,
          w: 1.2 + flick, h: 0.02, d: 0.18,
          color: E.lantern
        });
      }
    }
    ctx.updateDynamicBatch(res.dynamic, items);
    ctx.drawBatch(res.dynamic, undefined, 0.55 + night * 0.25);

    // Dusk light pools (5 max).
    if (night > 0.03) {
      const a = night;
      ctx.addLight(-40.55, bridgeY(48) + 1.6, 48, 1.6, 1.6, E.lantern, a * 0.5);
      ctx.addLight(-39.28, G + 2.1, 42.6, 1.4, 1.4, E.candle, a * 0.45);
      ctx.addLight(-46.4, G + 2.3, 40.5, 2.0, 2.0, E.lantern, a * 0.4);
      ctx.addLight(-39.6, G + 2.3, 67.5, 2.0, 2.0, E.lantern, a * 0.4);
      ctx.addLight(-50.4, WATER_Y + 0.8, 51.8, 1.8, 2.6, E.paper, a * 0.35);
    }
  }

  houseTownZones.registerZone({
    id: 'swallow-lock',
    title: { en: 'Swallow Lock', zh: '燕尾水闸' },
    bounds: { x0: B.x0, x1: B.x1, z0: B.z0, z1: B.z1 },
    staticItems,
    buildMeshes,
    drawLive,
    blocks,
    elevation,
    action: {
      at: [-43, 48],
      range: 2.2,
      label: { en: 'Ring the lock bell', zh: '敲响水闸铃' },
      run(ctx) {
        const st = ctx.state;
        st.bellT = 0;
        st.wheelBoost = 1;
        st.gateLift = 1;
        st.boatRun = 0.0001;
        st.sparkle = 1;
        ctx.audio.chime([880, 1174.66, 1567.98, 2093], { type: 'triangle', gain: 0.22, dur: 1.1 });
        ctx.stamp('swallow-lock');
      }
    }
  });
})();
