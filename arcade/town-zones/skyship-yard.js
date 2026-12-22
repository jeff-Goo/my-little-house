(() => {
  'use strict';

  const GROUND = -1.2;
  const BOUNDS = { x0: 18, x1: 54, z0: 72, z1: 96 };
  // Hull origin: low enough that the keel sits in its cradles.
  const SHIP = { x: 36, y: 0.15, z: 89 };
  // Envelope ellipsoid, local to the hull origin.
  const ENV = { y: 4.8, a: 7.0, r: 2.3 };
  const TEST_DUR = 6.5;
  const C = {
    chestnut: '#79503C', walnut: '#49352F', stone: '#9a8f80', cream: '#f3e3c2', gold: '#d9a441',
    crimson: '#a63d32', ivory: '#F2DFC0', copper: '#B87946', terracotta: '#B85F43', petrol: '#26565B',
    celadon: '#A3D2BB', candle: '#FFD28A', lantern: '#FFB65C', timber: '#8b5a2b'
  };
  const STAIR = { x: 34.5, z0: 85.1, z1: 87.55, top: 0.83 };
  const GAP = { x0: -2.1, x1: -0.9 }; // rail opening, local x

  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a, b) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0]
  ];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const norm = (a) => {
    const l = Math.hypot(a[0], a[1], a[2]) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
  };
  const clamp01 = (v) => v < 0 ? 0 : v > 1 ? 1 : v;
  const smooth = (v) => { const t = clamp01(v); return t * t * (3 - 2 * t); };

  function face(a, b, c, d, hint) {
    let n = norm(cross(sub(c, a), sub(d, b)));
    if (hint && dot(n, hint) < 0) return [[-n[0], -n[1], -n[2]], [a, d, c, b]];
    return [n, [a, b, c, d]];
  }
  const tri = (a, b, c, hint) => face(a, b, c, c, hint);

  function basis(dir) {
    const up = Math.abs(dir[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const u = norm(cross(dir, up));
    return { u, v: cross(dir, u) };
  }

  function strut(a, b, w) {
    const d = sub(b, a);
    const len = Math.hypot(d[0], d[1], d[2]);
    const dir = norm(d);
    const { u, v } = basis(dir);
    const h = w / 2;
    const corner = (t, su, sv) => [
      a[0] + dir[0] * len * t + u[0] * h * su + v[0] * h * sv,
      a[1] + dir[1] * len * t + u[1] * h * su + v[1] * h * sv,
      a[2] + dir[2] * len * t + u[2] * h * su + v[2] * h * sv
    ];
    const signs = [[1, 1], [1, -1], [-1, -1], [-1, 1]];
    const out = [];
    for (let i = 0; i < 4; i++) {
      const s0 = signs[i], s1 = signs[(i + 1) % 4];
      const hint = [u[0] * (s0[0] + s1[0]) + v[0] * (s0[1] + s1[1]),
        u[1] * (s0[0] + s1[0]) + v[1] * (s0[1] + s1[1]),
        u[2] * (s0[0] + s1[0]) + v[2] * (s0[1] + s1[1])];
      out.push(face(corner(0, s0[0], s0[1]), corner(0, s1[0], s1[1]),
        corner(1, s1[0], s1[1]), corner(1, s0[0], s0[1]), hint));
    }
    out.push(face(corner(0, 1, 1), corner(0, 1, -1), corner(0, -1, -1), corner(0, -1, 1), [-dir[0], -dir[1], -dir[2]]));
    out.push(face(corner(1, 1, 1), corner(1, -1, 1), corner(1, -1, -1), corner(1, 1, -1), dir));
    return out;
  }

  const STATIONS = [
    { x: -5.5, hw: 0.95, keel: -0.50, gun: 0.55 },
    { x: -4.6, hw: 1.20, keel: -0.72, gun: 0.60 },
    { x: -2.8, hw: 1.38, keel: -0.85, gun: 0.66 },
    { x: -0.5, hw: 1.45, keel: -0.90, gun: 0.70 },
    { x: 1.8, hw: 1.38, keel: -0.84, gun: 0.72 },
    { x: 3.8, hw: 1.05, keel: -0.62, gun: 0.78 },
    { x: 5.0, hw: 0.55, keel: -0.38, gun: 0.86 },
    { x: 5.5, hw: 0.12, keel: -0.15, gun: 0.95 }
  ];

  function hullAt(x) {
    if (x <= STATIONS[0].x) return STATIONS[0];
    for (let i = 0; i < STATIONS.length - 1; i++) {
      const a = STATIONS[i], b = STATIONS[i + 1];
      if (x <= b.x) {
        const f = (x - a.x) / (b.x - a.x);
        return { x, hw: a.hw + (b.hw - a.hw) * f, keel: a.keel + (b.keel - a.keel) * f, gun: a.gun + (b.gun - a.gun) * f };
      }
    }
    return STATIONS[STATIONS.length - 1];
  }

  function sectionPts(s) {
    const d = s.gun - s.keel;
    return [
      [-s.hw, s.gun],
      [-s.hw * 0.99, s.gun - d * 0.30],
      [-s.hw * 0.86, s.gun - d * 0.62],
      [-s.hw * 0.55, s.keel + d * 0.16],
      [0, s.keel],
      [s.hw * 0.55, s.keel + d * 0.16],
      [s.hw * 0.86, s.gun - d * 0.62],
      [s.hw * 0.99, s.gun - d * 0.30],
      [s.hw, s.gun]
    ];
  }

  function buildHullFaces() {
    const out = [];
    const secs = STATIONS.map(sectionPts);
    for (let i = 0; i < STATIONS.length - 1; i++) {
      const s0 = STATIONS[i], s1 = STATIONS[i + 1];
      const midY = (s0.gun + s0.keel) / 2;
      for (let j = 0; j < 8; j++) {
        const p0 = secs[i][j], p1 = secs[i][j + 1];
        const q0 = secs[i + 1][j], q1 = secs[i + 1][j + 1];
        const hint = [0, (p0[1] + p1[1]) / 2 - midY, (p0[0] + p1[0]) / 2];
        out.push(face([s0.x, p0[1], p0[0]], [s1.x, q0[1], q0[0]],
          [s1.x, q1[1], q1[0]], [s0.x, p1[1], p1[0]], hint));
      }
      // Deck planking, just below the gunwale.
      out.push(face([s0.x, s0.gun - 0.08, -s0.hw], [s1.x, s1.gun - 0.08, -s1.hw],
        [s1.x, s1.gun - 0.08, s1.hw], [s0.x, s0.gun - 0.08, s0.hw], [0, 1, 0]));
    }
    const stern = secs[0];
    const cen = [-5.5, (STATIONS[0].gun + STATIONS[0].keel) / 2, 0];
    for (let j = 0; j < 8; j++) {
      out.push(tri(cen, [-5.5, stern[j + 1][1], stern[j + 1][0]],
        [-5.5, stern[j][1], stern[j][0]], [-1, 0, 0]));
    }
    return out;
  }

  // Gunwale cap, open rail with a gap at the boarding stair, keel and stem.
  function buildTrimFaces() {
    const out = [];
    for (let i = 0; i < STATIONS.length - 1; i++) {
      const a = STATIONS[i], b = STATIONS[i + 1];
      for (const side of [-1, 1]) {
        out.push(...strut([a.x, a.gun, side * a.hw], [b.x, b.gun, side * b.hw], 0.14));
      }
      out.push(...strut([a.x, a.keel - 0.03, 0], [b.x, b.keel - 0.03, 0], 0.15));
    }
    const railXs = [-5.4, -4.4, -3.2, GAP.x0, GAP.x1, 0.3, 1.6, 2.9, 4.1, 5.0];
    for (const side of [-1, 1]) {
      for (let i = 0; i < railXs.length; i++) {
        const a = hullAt(railXs[i]), x = railXs[i];
        out.push(...strut([x, a.gun, side * a.hw], [x, a.gun + 0.46, side * a.hw], 0.07));
        if (i === railXs.length - 1 || (side === -1 && x === GAP.x0)) continue;
        const b = hullAt(railXs[i + 1]);
        out.push(...strut([x, a.gun + 0.46, side * a.hw], [railXs[i + 1], b.gun + 0.46, side * b.hw], 0.07));
      }
    }
    const stem = [[5.5, -0.15], [5.62, 0.35], [5.6, 0.8], [5.48, 1.08], [5.28, 1.22]];
    for (let i = 0; i < stem.length - 1; i++) {
      out.push(...strut([stem[i][0], stem[i][1], 0], [stem[i + 1][0], stem[i + 1][1], 0], 0.16));
    }
    out.push(...strut([-5.45, 0.1, 0], [-6.3, 0.1, 0], 0.11));
    return out;
  }

  const envR = (x) => ENV.r * Math.sqrt(Math.max(0, 1 - (x / ENV.a) * (x / ENV.a)));
  // Point on (radius k times) the envelope surface; angle 0 = +z, PI/2 = up.
  const envPt = (x, ang, rad) => [x, ENV.y + Math.sin(ang) * rad, Math.cos(ang) * rad];

  // Alternating gores of one smooth ellipsoid; parity 0 and 1 give two meshes.
  function buildGoreFaces(parity) {
    const out = [];
    const rings = 22, gores = 16, sub2 = 2;
    for (let g = parity; g < gores; g += 2) {
      for (let k = 0; k < sub2; k++) {
        const a0 = (g + k / sub2) / gores * Math.PI * 2;
        const a1 = (g + (k + 1) / sub2) / gores * Math.PI * 2;
        const am = (a0 + a1) / 2;
        for (let i = 0; i < rings; i++) {
          const x0 = -ENV.a * Math.cos(Math.PI * i / rings), x1 = -ENV.a * Math.cos(Math.PI * (i + 1) / rings);
          out.push(face(envPt(x0, a0, envR(x0)), envPt(x1, a0, envR(x1)), envPt(x1, a1, envR(x1)), envPt(x0, a1, envR(x0)),
            [(x0 + x1) / ENV.a * 0.3, Math.sin(am), Math.cos(am)]));
        }
      }
    }
    return out;
  }

  // Three tail fins; their roots sit inside the envelope skin.
  function buildFinFaces() {
    const out = [];
    const shape = [[-4.2, 1.45], [-5.7, 2.75], [-7.15, 2.55], [-6.35, 0.55]];
    for (const ang of [Math.PI / 2, Math.PI * 7 / 6, Math.PI * 11 / 6]) {
      const side = [0, -Math.cos(ang) * 0.05, Math.sin(ang) * 0.05];
      const sheet = (s) => shape.map(([x, rad]) => {
        const p = envPt(x, ang, rad);
        return [p[0], p[1] + side[1] * s, p[2] + side[2] * s];
      });
      const A = sheet(1), B = sheet(-1);
      out.push(face(A[0], A[1], A[2], A[3], side));
      out.push(face(B[0], B[1], B[2], B[3], [0, -side[1], -side[2]]));
      for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4;
        const c = envPt(-5.8, ang, 1.8);
        out.push(face(A[i], A[j], B[j], B[i], sub([(A[i][0] + A[j][0]) / 2, (A[i][1] + A[j][1]) / 2, (A[i][2] + A[j][2]) / 2], c)));
      }
    }
    return out;
  }

  // Six taut suspension lines: envelope belly to gunwale.
  function buildLineFaces() {
    const out = [];
    for (const x of [-3.4, 0.3, 3.2]) {
      const h = hullAt(x), rad = envR(x);
      for (const side of [-1, 1]) {
        const top = envPt(x, -Math.PI / 2 + side * 0.6, rad - 0.03);
        out.push(...strut(top, [x, h.gun, side * h.hw], 0.05));
      }
    }
    return out;
  }

  function disc(x, y, z, r, dir) {
    const out = [];
    for (let i = 0; i < 10; i++) {
      const a0 = i / 10 * Math.PI * 2, a1 = (i + 1) / 10 * Math.PI * 2;
      out.push(tri([x, y, z], [x + Math.cos(a0) * r, y + Math.sin(a0) * r, z],
        [x + Math.cos(a1) * r, y + Math.sin(a1) * r, z], [0, 0, dir]));
    }
    return out;
  }

  // Three portholes per side plus the stern lantern.
  function buildPortFaces(radius, proud) {
    const out = [];
    for (const x of [0.2, 1.6, 3.0]) {
      const h = hullAt(x);
      const y = h.gun - (h.gun - h.keel) * 0.3;
      for (const side of [-1, 1]) out.push(...disc(x, y, side * (h.hw + proud), radius, side));
    }
    return out;
  }

  function buildLanternFrame() {
    return [
      ...strut([-5.45, 0.9, 0], [-5.95, 1.2, 0], 0.08),
      ...strut([-5.95, 1.22, 0], [-5.95, 1.08, 0], 0.05),
      ...strut([-5.95, 1.12, 0], [-5.95, 1.04, 0], 0.3),
      ...strut([-5.95, 0.76, 0], [-5.95, 0.7, 0], 0.26)
    ];
  }

  function buildPropFaces() {
    const out = strut([-0.16, 0, 0], [0.16, 0, 0], 0.22);
    const rs = [0.1, 0.34, 0.56, 0.74];
    for (let k = 0; k < 3; k++) {
      const phi = (k / 3) * Math.PI * 2;
      const dy = Math.cos(phi), dz = Math.sin(phi);
      const py = -Math.sin(phi), pz = Math.cos(phi);
      const vert = (r, side) => {
        const w = 0.07 + 0.2 * Math.sin(Math.PI * (r - 0.1) / 0.66);
        return [0.06 * side, r * dy + side * w * 0.5 * py, r * dz + side * w * 0.5 * pz];
      };
      for (let i = 0; i < rs.length - 1; i++) {
        const a = vert(rs[i], -1), b = vert(rs[i], 1), c = vert(rs[i + 1], 1), d = vert(rs[i + 1], -1);
        out.push(face(a, b, c, d, [1, 0, 0]));
        out.push(face(a, b, c, d, [-1, 0, 0]));
      }
    }
    return out;
  }

  // Three curved timber cradles on stone feet (world space).
  const CRADLE_X = [-3.2, 0, 2.8];
  function buildCradleFaces() {
    const out = [];
    for (const lx of CRADLE_X) {
      const h = hullAt(lx), midY = (h.gun + h.keel) / 2, x = SHIP.x + lx;
      const pts = sectionPts(h).slice(2, 7).map(([z, y]) => {
        const l = Math.hypot(z, y - midY) || 1;
        return [x, SHIP.y + y + (y - midY) / l * 0.14, SHIP.z + z + z / l * 0.14];
      });
      for (const dx of [-0.08, 0.08]) {
        for (let i = 0; i < pts.length - 1; i++) {
          out.push(...strut([pts[i][0] + dx, pts[i][1], pts[i][2]], [pts[i + 1][0] + dx, pts[i + 1][1], pts[i + 1][2]], 0.18));
        }
      }
      for (const p of [pts[0], pts[2], pts[4]]) out.push(...strut([x, GROUND + 0.18, p[2]], p, 0.24));
    }
    return out;
  }

  function hQuad(cx, cy, cz, w, d) {
    return [face([cx - w / 2, cy, cz - d / 2], [cx - w / 2, cy, cz + d / 2],
      [cx + w / 2, cy, cz + d / 2], [cx + w / 2, cy, cz - d / 2], [0, 1, 0])];
  }

  function paintBanner(c, w, h) {
    c.fillStyle = C.cream; c.fillRect(0, 0, w, h);
    c.strokeStyle = C.crimson; c.lineWidth = 10; c.strokeRect(8, 8, w - 16, h - 16);
    c.save(); c.translate(w / 2, h * 0.46); c.scale(1.6, 1.6);
    c.fillStyle = C.crimson;
    c.beginPath();
    c.moveTo(0, -30); c.quadraticCurveTo(9, -22, 7, -8);
    c.quadraticCurveTo(30, -22, 62, -4); c.quadraticCurveTo(30, -4, 7, 8);
    c.lineTo(18, 38); c.lineTo(0, 20); c.lineTo(-18, 38); c.lineTo(-7, 8);
    c.quadraticCurveTo(-30, -4, -62, -4); c.quadraticCurveTo(-30, -22, -7, -8);
    c.quadraticCurveTo(-9, -22, 0, -30); c.fill();
    c.restore();
    c.fillStyle = C.petrol; c.textAlign = 'center';
    c.font = '600 30px Georgia, serif';
    c.fillText('SUNSET AIR MAIL', w / 2, h * 0.9);
  }

  function paintBlueprint(c, w, h) {
    c.fillStyle = C.petrol; c.fillRect(0, 0, w, h);
    c.strokeStyle = C.celadon; c.globalAlpha = 0.14; c.lineWidth = 1;
    for (let g = 32; g < w; g += 32) {
      c.beginPath(); c.moveTo(g, 0); c.lineTo(g, h); c.stroke();
      c.beginPath(); c.moveTo(0, g); c.lineTo(w, g); c.stroke();
    }
    c.globalAlpha = 0.92; c.strokeStyle = C.ivory; c.lineWidth = 3;
    c.beginPath();
    c.moveTo(60, 300); c.quadraticCurveTo(90, 390, 200, 400);
    c.lineTo(360, 390); c.quadraticCurveTo(440, 370, 470, 270);
    c.quadraticCurveTo(430, 290, 360, 298); c.lineTo(120, 302);
    c.closePath(); c.stroke();
    c.beginPath(); c.ellipse(265, 150, 200, 75, 0, 0, Math.PI * 2); c.stroke();
    for (const x of [150, 265, 380]) {
      c.beginPath(); c.moveTo(x, 220); c.lineTo(x, 298); c.stroke();
    }
    c.globalAlpha = 1;
  }

  const SOLIDS = [
    [30.4, 41.6, 87.35, 90.65],              // hull and cradles
    [34.0, 35.0, STAIR.z0, STAIR.z1],        // boarding stair
    [22.9, 25.1, 88.15, 89.05],              // blueprint table
    [20.05, 20.35, 85.55, 85.85], [45.05, 45.35, 85.55, 85.85], // lantern posts
    [29.6, 30.6, 85.2, 86.2]                 // rope coil
  ];

  function blocks(x, z, radius) {
    if (x < BOUNDS.x0 - radius || x > BOUNDS.x1 + radius ||
        z < BOUNDS.z0 - radius || z > BOUNDS.z1 + radius) return false;
    const r = radius || 0;
    for (let i = 0; i < SOLIDS.length; i++) {
      const s = SOLIDS[i];
      if (x + r > s[0] && x - r < s[1] && z + r > s[2] && z - r < s[3]) return true;
    }
    return false;
  }

  function elevation(x, z) {
    if (x < BOUNDS.x0 || x > BOUNDS.x1 || z < BOUNDS.z0 || z > BOUNDS.z1) return null;
    return GROUND;
  }

  function staticItems() {
    const items = [];
    const add = (x, y, z, w, h, d, color, ry) => {
      const it = { x, y, z, w, h, d, color };
      if (ry) it.ry = ry;
      items.push(it);
    };
    // Stone feet under the three cradles.
    for (const lx of CRADLE_X) add(SHIP.x + lx, GROUND + 0.11, SHIP.z, 0.62, 0.24, hullAt(lx).hw * 2 + 0.5, C.stone);

    // Straight boarding stair up to the rail gap.
    const n = 10, rise = (STAIR.top - GROUND) / n, run = (STAIR.z1 - STAIR.z0) / n;
    for (let i = 0; i < n; i++) {
      add(STAIR.x, GROUND + rise * (i + 1) - 0.05, STAIR.z0 + run * (i + 0.5), 1.0, 0.1, run + 0.04, C.timber);
      for (const s of [-1, 1]) add(STAIR.x + s * 0.46, GROUND + rise * (i + 0.5), STAIR.z0 + run * (i + 0.5), 0.08, rise + 0.04, run + 0.02, C.walnut);
    }

    // Drafting table.
    add(24, -1.15, 88.6, 2.5, 0.1, 1.1, C.stone);
    for (const bx of [23.2, 24.8]) for (const bz of [88.25, 88.95]) add(bx, -0.8, bz, 0.12, 0.8, 0.12, C.chestnut);
    add(24, -0.34, 88.6, 2.2, 0.12, 0.85, C.chestnut);

    // Two yard lantern posts.
    for (const [lx, lz, dir] of [[20.2, 85.7, 1], [45.2, 85.7, -1]]) {
      add(lx, -1.08, lz, 0.34, 0.24, 0.34, C.stone);
      add(lx, 0.15, lz, 0.14, 2.7, 0.14, C.walnut);
      add(lx + dir * 0.18, 1.44, lz, 0.5, 0.09, 0.1, C.walnut);
    }

    // One coil of mooring rope.
    add(30.1, GROUND + 0.07, 85.7, 0.8, 0.14, 0.8, C.chestnut);
    add(30.1, GROUND + 0.07, 85.7, 0.8, 0.13, 0.8, C.chestnut, Math.PI / 4);
    add(30.1, GROUND + 0.19, 85.7, 0.55, 0.12, 0.55, C.timber, 0.4);
    return items;
  }

  function buildMeshes(ctx) {
    const M = ctx.mat;
    const rgb = (hx) => M.rgb(hx);
    const id = M.translate(0, 0, 0);
    const texBanner = ctx.paint(512, 320, paintBanner);
    const texBlue = ctx.paint(512, 512, paintBlueprint);

    if (typeof houseOutdoorFX !== 'undefined' && houseOutdoorFX.addShadow) {
      houseOutdoorFX.addShadow(SHIP.x, SHIP.z, 7.4, 2.8, 0.2, -1.16, 4.5);
    }

    const draws = [
      { mesh: ctx.mesh(buildCradleFaces()), model: id, color: rgb(C.timber), glow: 0 },
      { mesh: ctx.mesh(hQuad(24, -0.27, 88.6, 1.9, 0.72)), model: id, color: rgb(C.ivory), tex: texBlue, glow: 0 }
    ];

    const lanternItems = [
      { x: 20.55, y: 1.22, z: 85.7, w: 0.3, h: 0.36, d: 0.3, color: C.candle },
      { x: 44.85, y: 1.22, z: 85.7, w: 0.3, h: 0.36, d: 0.3, color: C.candle }
    ];

    ctx.state.testStart = -1;
    ctx.state.propAngle = 0;
    ctx.state.bell = false;
    ctx.state.click = false;

    return {
      draws,
      hull: ctx.mesh(buildHullFaces()),
      trim: ctx.mesh(buildTrimFaces()),
      goreCream: ctx.mesh(buildGoreFaces(0)),
      goreGold: ctx.mesh(buildGoreFaces(1)),
      fins: ctx.mesh(buildFinFaces()),
      lines: ctx.mesh(buildLineFaces()),
      portRings: ctx.mesh([...buildPortFaces(0.19, 0.04), ...buildLanternFrame()]),
      portGlass: ctx.mesh(buildPortFaces(0.12, 0.055)),
      sternLamp: ctx.mesh(strut([-5.95, 0.76, 0], [-5.95, 1.04, 0], 0.22)),
      prop: ctx.mesh(buildPropFaces()),
      banner: ctx.geom.quad(),
      texBanner,
      lanterns: ctx.createDynamicBatch(),
      lanternItems,
      id
    };
  }

  function drawLive(ctx, res) {
    const st = ctx.state, M = ctx.mat;
    const t = ctx.time, night = ctx.night, dt = ctx.dt;
    const rm = ctx.reducedMotion ? 0.3 : 1;
    let e = st.testStart >= 0 ? t - st.testStart : -1;
    if (e > TEST_DUR) { e = -1; st.testStart = -1; }

    let lift = 0, tg = 0;
    if (e >= 0) {
      const up = smooth((e - 1.0) / 1.6);
      const down = smooth((e - 4.1) / 1.6);
      lift = (ctx.reducedMotion ? 0.35 : 0.6) * (up - down);
      tg = clamp01((e - 0.7) / 1.2) * (1 - clamp01((e - 4.3) / 1.4));
      if (!st.bell && e >= 1.0) {
        st.bell = true;
        ctx.audio.chime([523.25, 659.25, 783.99], { kind: 'bell', gain: 0.35 });
      }
      if (!st.click && e >= 4.1) {
        st.click = true;
        ctx.audio.chime([196, 147], { kind: 'wood', gain: 0.22 });
      }
    }

    const idleSpin = 0.4 + 2.2 * Math.pow(Math.max(0, Math.sin(t * 0.21)), 3);
    st.propAngle += (idleSpin * (1 - tg) + (ctx.reducedMotion ? 7 : 15) * tg) * dt;

    // The hull rests in its cradles; it only moves during the test flight.
    const roll = 0.02 * tg * Math.sin(t * 2.1) * rm * clamp01(lift * 4);
    const ship = M.chain(M.translate(SHIP.x, SHIP.y + lift, SHIP.z), M.rotX(roll));

    ctx.draw(res.hull, ship, M.rgb(C.chestnut), null, 0);
    ctx.draw(res.trim, ship, M.rgb(C.walnut), null, 0);
    ctx.draw(res.lines, ship, M.rgb(C.walnut), null, 0);
    ctx.draw(res.portRings, ship, M.rgb(C.copper), null, 0);
    ctx.draw(res.portGlass, ship, M.rgb(C.candle), null, clamp01(0.3 + 0.65 * night + 0.3 * tg));
    ctx.draw(res.sternLamp, ship, M.rgb(C.lantern), null, clamp01(0.35 + 0.65 * night));
    ctx.draw(res.prop, M.chain(ship, M.translate(-6.3, 0.1, 0), M.rotX(st.propAngle)), M.rgb(C.copper), null, 0);

    const MAT = typeof houseOutdoorFX !== 'undefined' ? houseOutdoorFX.MAT : null;
    if (MAT && ctx.setMat) ctx.setMat(MAT.DEFAULT);
    const envGlow = 0.04 + 0.1 * night + 0.3 * tg;
    ctx.draw(res.goreCream, ship, M.rgb(C.cream), null, envGlow);
    ctx.draw(res.goreGold, ship, M.rgb(C.gold), null, envGlow);
    ctx.draw(res.fins, ship, M.rgb(C.crimson), null, 0);
    if (ctx.setMat) ctx.setMat();
    ctx.draw(res.banner, M.chain(ship, M.translate(0.2, ENV.y, -ENV.r - 0.04), M.rotY(Math.PI), M.scale(2.0, 1.25, 1)),
      null, res.texBanner, 0.05 + 0.15 * night);

    const flick = 0.82 + 0.08 * Math.sin(t * 6.3);
    ctx.updateDynamicBatch(res.lanterns, res.lanternItems);
    ctx.drawBatch(res.lanterns, res.id, night * flick);

    const shipPool = 0.1 * night + 0.2 * tg;
    if (shipPool > 0.01) ctx.addLight(36, GROUND + 0.06, 88, 5.5, 3.6, C.lantern, shipPool);
    if (night > 0.03) {
      ctx.addLight(20.55, GROUND + 0.06, 85.7, 3.0, 3.0, C.lantern, 0.3 * night * flick);
      ctx.addLight(44.85, GROUND + 0.06, 85.7, 3.0, 3.0, C.lantern, 0.3 * night * flick);
    }
  }

  houseTownZones.registerZone({
    id: 'skyship-yard',
    title: { en: 'Skyship Yard', zh: '云帆船坞' },
    bounds: { x0: 18, x1: 54, z0: 72, z1: 96 },
    staticItems,
    buildMeshes,
    drawLive,
    blocks,
    elevation,
    action: {
      at: [36, 83],
      range: 2.2,
      label: { en: 'Test the skyship', zh: '试航云帆' },
      run(ctx) {
        const st = ctx.state;
        if (st.testStart >= 0 && ctx.time - st.testStart < TEST_DUR) return;
        st.testStart = ctx.time;
        st.bell = false;
        st.click = false;
        ctx.audio.chime([392, 523.25], { kind: 'bell', gain: 0.3 });
        ctx.audio.chime([165, 220], { kind: 'wood', gain: 0.2 });
        if (!ctx.hasStamp('skyship-yard')) ctx.stamp('skyship-yard');
      }
    }
  });
})();
