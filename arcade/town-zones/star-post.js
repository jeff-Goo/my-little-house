(() => {
  'use strict';

  const TAU = Math.PI * 2;
  const clamp01 = v => Math.max(0, Math.min(1, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = t => t * t * (3 - 2 * t);

  // Locked albedo + emissive palette (contract hexes, used directly to avoid key-name coupling).
  const PAL = {
    limestone: '#E6CDA5', ivory: '#F2DFC0', chestnut: '#79503C', walnut: '#49352F',
    terracotta: '#B85F43', roseClay: '#D58B70', copper: '#B87946', verdigris: '#438C82',
    petrol: '#26565B', crimson: '#A63F43', marigold: '#E3A744', sage: '#739266',
    moss: '#425F48', canal: '#397E88', celadon: '#A3D2BB', lavender: '#A591BA',
    candle: '#FFD28A', lantern: '#FFB65C', paper: '#FFE5B5', moonGlass: '#91D8D6',
    firefly: '#D8EFA0', celestial: '#B9B7FF'
  };

  const SEAL_IDS = ['postal-arcade', 'citrus-market', 'swallow-lock', 'glass-orchard',
    'firefly-marsh', 'skyship-yard', 'star-post'];

  const OBS = { x: 6, z: 86.5, r: 3.3 };
  const ARM = { x: -6, z: 86, cy: 3.5 };
  // Mosaic sits wholly on the flat plaza (z>=80) so the painted plane never overhangs the north ramp.
  const MOSAIC = { x: 0, z: 83, size: 5, sealR: 1.75 };
  const SLIT_C = Math.PI, SLIT_H = 0.16; // shutter slit faces west, toward the mosaic
  const sealAngle = k => -Math.PI / 2 + k / 7 * TAU;
  const sealPos = k => [MOSAIC.x + Math.cos(sealAngle(k)) * MOSAIC.sealR, MOSAIC.z + Math.sin(sealAngle(k)) * MOSAIC.sealR];

  // Exact walkable terrace profile from the contract.
  function terraceY(x, z) {
    const rise = Math.min(
      clamp01((18 - Math.abs(x)) / 8),
      clamp01((z - 72) / 8),
      clamp01((96 - z) / 6)
    );
    return -1.2 + 1.2 * rise;
  }

  // ---- face helpers (world or local coords) ----
  function quadFace(a, b, c, d, hint) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;
    if (hint && (nx * hint[0] + ny * hint[1] + nz * hint[2]) < 0) {
      return [[-nx, -ny, -nz], [a, d, c, b]];
    }
    return [[nx, ny, nz], [a, b, c, d]];
  }
  const triFace = (a, b, c, hint) => quadFace(a, b, c, c, hint);

  function boxFaces(cx, cy, cz, w, h, d) {
    const x0 = cx - w / 2, x1 = cx + w / 2, y0 = cy - h / 2, y1 = cy + h / 2, z0 = cz - d / 2, z1 = cz + d / 2;
    return [
      quadFace([x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], [0, 1, 0]),
      quadFace([x0, y0, z1], [x1, y0, z1], [x1, y0, z0], [x0, y0, z0], [0, -1, 0]),
      quadFace([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1]),
      quadFace([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1]),
      quadFace([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0]),
      quadFace([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0])
    ];
  }

  function rotYFaces(faces, a, tx, ty, tz) {
    const ca = Math.cos(a), sa = Math.sin(a);
    const rot = p => [p[0] * ca + p[2] * sa, p[1], -p[0] * sa + p[2] * ca];
    return faces.map(f => {
      const n = rot(f[0]);
      const v = f[1].map(p => { const q = rot(p); return [q[0] + tx, q[1] + ty, q[2] + tz]; });
      return [n, v];
    });
  }
  function rotXFaces(faces, a, tx, ty, tz) {
    const ca = Math.cos(a), sa = Math.sin(a);
    const rot = p => [p[0], p[1] * ca - p[2] * sa, p[1] * sa + p[2] * ca];
    return faces.map(f => {
      const n = rot(f[0]);
      const v = f[1].map(p => { const q = rot(p); return [q[0] + tx, q[1] + ty, q[2] + tz]; });
      return [n, v];
    });
  }

  function cylFaces(cx, cy, cz, r, h, segs, capTop, capBottom) {
    const y0 = cy - h / 2, y1 = cy + h / 2, f = [];
    for (let i = 0; i < segs; i++) {
      const a0 = i / segs * TAU, a1 = (i + 1) / segs * TAU, am = (a0 + a1) / 2;
      const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
      f.push(quadFace(
        [cx + r * c0, y0, cz + r * s0], [cx + r * c1, y0, cz + r * s1],
        [cx + r * c1, y1, cz + r * s1], [cx + r * c0, y1, cz + r * s0],
        [Math.cos(am), 0, Math.sin(am)]));
      if (capTop) f.push(triFace([cx, y1, cz], [cx + r * c0, y1, cz + r * s0], [cx + r * c1, y1, cz + r * s1], [0, 1, 0]));
      if (capBottom) f.push(triFace([cx, y0, cz], [cx + r * c1, y0, cz + r * s1], [cx + r * c0, y0, cz + r * s0], [0, -1, 0]));
    }
    return f;
  }

  function sphereFaces(r, segs, rings) {
    const f = [];
    for (let j = 0; j < rings; j++) {
      const p0 = j / rings * Math.PI, p1 = (j + 1) / rings * Math.PI;
      const y0 = r * Math.cos(p0), y1 = r * Math.cos(p1);
      const rr0 = r * Math.sin(p0), rr1 = r * Math.sin(p1);
      for (let i = 0; i < segs; i++) {
        const a0 = i / segs * TAU, a1 = (i + 1) / segs * TAU, am = (a0 + a1) / 2, pm = (p0 + p1) / 2;
        const hint = [Math.sin(pm) * Math.cos(am), Math.cos(pm), Math.sin(pm) * Math.sin(am)];
        const v0 = [rr0 * Math.cos(a0), y0, rr0 * Math.sin(a0)];
        const v1 = [rr0 * Math.cos(a1), y0, rr0 * Math.sin(a1)];
        const v2 = [rr1 * Math.cos(a1), y1, rr1 * Math.sin(a1)];
        const v3 = [rr1 * Math.cos(a0), y1, rr1 * Math.sin(a0)];
        f.push(quadFace(v0, v1, v2, v3, hint));
      }
    }
    return f;
  }

  // Smooth verdigris dome.
  function domeFaces(cx, cy, cz, r, segs, rings) {
    const f = [];
    for (let j = 0; j < rings; j++) {
      const p0 = j / rings * (Math.PI / 2), p1 = (j + 1) / rings * (Math.PI / 2);
      const y0 = cy + r * Math.sin(p0), y1 = cy + r * Math.sin(p1);
      const rr0 = r * Math.cos(p0), rr1 = r * Math.cos(p1);
      for (let i = 0; i < segs; i++) {
        const a0 = i / segs * TAU, a1 = (i + 1) / segs * TAU, am = (a0 + a1) / 2;
        const pm = (p0 + p1) / 2;
        const hint = [Math.cos(pm) * Math.cos(am), Math.sin(pm), Math.cos(pm) * Math.sin(am)];
        f.push(quadFace(
          [cx + rr0 * Math.cos(a0), y0, cz + rr0 * Math.sin(a0)],
          [cx + rr0 * Math.cos(a1), y0, cz + rr0 * Math.sin(a1)],
          [cx + rr1 * Math.cos(a1), y1, cz + rr1 * Math.sin(a1)],
          [cx + rr1 * Math.cos(a0), y1, cz + rr1 * Math.sin(a0)], hint));
      }
    }
    return f;
  }

  // A meridian strip over the dome (from the eave to near the crown): shutter slit and its rails.
  function domeStrip(cx, cy, cz, rr, theta, half, rings) {
    const f = [];
      for (let j = 0; j < rings - 1; j++) {
        const p0 = j / rings * (Math.PI / 2), p1 = (j + 1) / rings * (Math.PI / 2);
        const y0 = cy + rr * Math.sin(p0), y1 = cy + rr * Math.sin(p1);
        const r0 = rr * Math.cos(p0), r1 = rr * Math.cos(p1);
        const a0 = theta - half, a1 = theta + half, pm = (p0 + p1) / 2;
        const hint = [Math.cos(pm) * Math.cos(theta), Math.sin(pm), Math.cos(pm) * Math.sin(theta)];
        f.push(quadFace(
          [cx + r0 * Math.cos(a0), y0, cz + r0 * Math.sin(a0)],
          [cx + r0 * Math.cos(a1), y0, cz + r0 * Math.sin(a1)],
          [cx + r1 * Math.cos(a1), y1, cz + r1 * Math.sin(a1)],
          [cx + r1 * Math.cos(a0), y1, cz + r1 * Math.sin(a0)], hint));
      }
    return f;
  }

  // Flat seal medallion layers, centred on the origin: stone disc, thin ring, five-point star.
  function discFaces(r, y, segs) {
    const f = [];
    for (let i = 0; i < segs; i++) {
      const a0 = i / segs * TAU, a1 = (i + 1) / segs * TAU, am = (a0 + a1) / 2;
      const p = (a, h) => [r * Math.cos(a), h, r * Math.sin(a)];
      f.push(triFace([0, y, 0], p(a0, y), p(a1, y), [0, 1, 0]));
      f.push(quadFace(p(a0, 0), p(a1, 0), p(a1, y), p(a0, y), [Math.cos(am), 0, Math.sin(am)]));
    }
    return f;
  }
  function starFaces(rOut, rIn, y) {
    const f = [];
    const V = i => {
      const a = i / 10 * TAU - Math.PI / 2, r = i % 2 ? rIn : rOut;
      return [Math.cos(a) * r, y, Math.sin(a) * r];
    };
    for (let i = 0; i < 10; i++) f.push(triFace([0, y, 0], V(i), V((i + 1) % 10), [0, 1, 0]));
    return f;
  }

  function torusFaces(cx, cy, cz, R, tube, segs, tseg, axis) {
    const rot = axis === 'x'
      ? p => [p[0], -p[2], p[1]]
      : axis === 'z' ? p => [p[1], p[0], p[2]] : p => p;
    const f = [];
    for (let i = 0; i < segs; i++) {
      const a0 = i / segs * TAU, a1 = (i + 1) / segs * TAU;
      for (let j = 0; j < tseg; j++) {
        const b0 = j / tseg * TAU, b1 = (j + 1) / tseg * TAU;
        const P = (a, b) => {
          const rr = R + tube * Math.cos(b);
          const v = rot([rr * Math.cos(a), tube * Math.sin(b), rr * Math.sin(a)]);
          return [cx + v[0], cy + v[1], cz + v[2]];
        };
        const am = (a0 + a1) / 2, bm = (b0 + b1) / 2;
        const h = rot([Math.cos(am) * Math.cos(bm), Math.sin(bm), Math.sin(am) * Math.cos(bm)]);
        f.push(quadFace(P(a0, b0), P(a1, b0), P(a1, b1), P(a0, b1), h));
      }
    }
    return f;
  }

  // Flat annulus inlay: one upward face per segment, flush with the y=0 terrace.
  function annulusFaces(cx, cz, r0, r1, y, segs) {
    const f = [];
    for (let i = 0; i < segs; i++) {
      const a0 = i / segs * TAU, a1 = (i + 1) / segs * TAU;
      const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
      f.push(quadFace(
        [cx + r0 * c0, y, cz + r0 * s0], [cx + r1 * c0, y, cz + r1 * s0],
        [cx + r1 * c1, y, cz + r1 * s1], [cx + r0 * c1, y, cz + r0 * s1], [0, 1, 0]));
    }
    return f;
  }

  // Curved stone bench: annular arc of tangent-oriented blocks.
  function benchFaces(cx, cz, r, a0deg, a1deg, n, y, h, w, d) {
    const f = [];
    for (let i = 0; i < n; i++) {
      const a = lerp(a0deg, a1deg, (i + 0.5) / n) * Math.PI / 180;
      const px = cx + r * Math.cos(a), pz = cz + r * Math.sin(a);
      const ry = -(a + Math.PI / 2);
      f.push(...rotYFaces(boxFaces(0, 0, 0, w, h, d), ry, px, y + h / 2, pz));
    }
    return f;
  }

  function balustrade(facesStone, facesCopper, x0, z0, x1, z1) {
    const dx = x1 - x0, dz = z1 - z0, len = Math.hypot(dx, dz);
    const n = Math.max(2, Math.round(len / 1.05));
    const ux = dx / len, uz = dz / len, ry = Math.atan2(ux, uz);
    for (let i = 0; i <= n; i++) {
      const t = i / n, px = x0 + dx * t, pz = z0 + dz * t;
      facesStone.push(...boxFaces(px, 0.45, pz, 0.13, 0.9, 0.13));
    }
    facesStone.push(...rotYFaces(boxFaces(0, 0, 0, 0.2, 0.12, len + 0.2), ry, (x0 + x1) / 2, 0.06, (z0 + z1) / 2));
    facesCopper.push(...rotYFaces(boxFaces(0, 0, 0, 0.26, 0.1, len + 0.3), ry, (x0 + x1) / 2, 0.95, (z0 + z1) / 2));
  }

  // ---- terrain: exact planar facets of terraceY, split along every slope crease ----
  function terrainFaces() {
    const V = (x, z) => [x, terraceY(x, z), z];
    const f = [];
    const quad = (pts, hint) => f.push(quadFace(V(...pts[0]), V(...pts[1]), V(...pts[2]), V(...pts[3]), hint));
    const tri = (pts, hint) => f.push(triFace(V(...pts[0]), V(...pts[1]), V(...pts[2]), hint));
    const up = [0, 1, 0];
    quad([[-10, 80], [10, 80], [10, 90], [-10, 90]], up);            // flat plaza y=0
    quad([[-10, 72], [10, 72], [10, 80], [-10, 80]], up);            // north ramp
    quad([[-10, 90], [10, 90], [10, 96], [-10, 96]], up);            // south ramp
    quad([[-18, 80], [-10, 80], [-10, 90], [-18, 90]], up);          // west ramp
    quad([[10, 80], [18, 80], [18, 90], [10, 90]], up);              // east ramp
    tri([[-18, 72], [-10, 72], [-10, 80]], up); tri([[-18, 72], [-10, 80], [-18, 80]], up); // NW
    tri([[18, 72], [10, 72], [10, 80]], up); tri([[18, 72], [10, 80], [18, 80]], up);       // NE
    tri([[-18, 96], [-10, 96], [-10, 90]], up); tri([[-18, 96], [-10, 90], [-18, 90]], up); // SW
    tri([[18, 96], [10, 96], [10, 90]], up); tri([[18, 96], [10, 90], [18, 90]], up);       // SE
    return f;
  }

  function swallowFaces() {
    const f = [];
    f.push(...boxFaces(0, 0, 0, 0.11, 0.09, 0.44));
    f.push(...boxFaces(0, 0.02, 0.26, 0.09, 0.08, 0.12));
    f.push(triFace([0, 0.01, 0.06], [-0.4, 0.03, -0.1], [-0.12, 0.01, -0.22], [0, 1, 0]));
    f.push(triFace([0, 0.01, 0.06], [0.4, 0.03, -0.1], [0.12, 0.01, -0.22], [0, 1, 0]));
    f.push(triFace([0, 0, -0.2], [-0.14, 0.01, -0.42], [-0.02, 0, -0.26], [0, 1, 0]));
    f.push(triFace([0, 0, -0.2], [0.14, 0.01, -0.42], [0.02, 0, -0.26], [0, 1, 0]));
    return f;
  }

  // Central celestial mosaic; the seven seal medallions are real geometry around its middle.
  function paintMosaic(c, w, h) {
    const rnd = (() => { let s = 9173; return () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff; })();
    c.fillStyle = '#b4a997'; c.fillRect(0, 0, w, h);
    const cx = w / 2, cy = h / 2;
    // concentric celestial chart rings
    const rings = [0.49, 0.46, 0.22, 0.2];
    rings.forEach((rf, i) => {
      c.beginPath(); c.arc(cx, cy, w * rf, 0, TAU);
      c.strokeStyle = i % 2 ? PAL.petrol : PAL.copper; c.lineWidth = i === 0 ? 7 : 3; c.stroke();
    });
    // scattered constellation dots
    c.fillStyle = PAL.ivory;
    for (let i = 0; i < 40; i++) {
      const a = rnd() * TAU, r = w * (0.47 + rnd() * 0.01);
      c.beginPath(); c.arc(cx + Math.cos(a) * r, cy + Math.sin(a) * r, 1.5 + rnd() * 2, 0, TAU); c.fill();
    }
    // eight-point compass rose
    const rose = (rad, inner, fill) => {
      c.beginPath();
      for (let i = 0; i < 16; i++) {
        const a = i / 16 * TAU - Math.PI / 2, r = i % 2 ? inner : rad;
        const px = cx + Math.cos(a) * r, py = cy + Math.sin(a) * r;
        i ? c.lineTo(px, py) : c.moveTo(px, py);
      }
      c.closePath(); c.fillStyle = fill; c.fill();
    };
    rose(w * 0.19, w * 0.07, PAL.petrol);
    rose(w * 0.13, w * 0.05, PAL.marigold);
    c.beginPath(); c.arc(cx, cy, w * 0.035, 0, TAU); c.fillStyle = PAL.crimson; c.fill();
  }

  // ---- collision primitives ----
  const CIRCLES = [
    [OBS.x, OBS.z, OBS.r], [ARM.x, ARM.z, 0.85],
    [-9, 81, 0.62], [9, 81, 0.62], [-9, 89, 0.62], [9, 89, 0.62],
    [2.0, 84.6, 0.5], [-3.6, 84.2, 0.85],
    [-4.6, 80.5, 0.18], [4.6, 80.5, 0.18]
  ];
  const SEGS = [
    [-10, 84.6, -10, 89.7, 0.16], [10, 84.6, 10, 89.7, 0.16],
    [-10, 90, -3, 90, 0.16], [3, 90, 10, 90, 0.16]
  ];
  const BENCHES = [
    [0, 86, 9.0, 158, 202, 0.34],
    [0, 83, 6.2, 110, 136, 0.34]
  ];
  // Warm lantern cores perched on the balustrade caps (south edge + west/east corners).
  const EDGE_LANTERNS = [[-10, 84.6], [-10, 89.7], [10, 84.6], [10, 89.7], [-6.5, 90], [6.5, 90]];

  function segDist(px, pz, x0, z0, x1, z1) {
    const dx = x1 - x0, dz = z1 - z0, l2 = dx * dx + dz * dz || 1;
    let t = ((px - x0) * dx + (pz - z0) * dz) / l2;
    t = clamp01(t);
    return Math.hypot(px - (x0 + dx * t), pz - (z0 + dz * t));
  }

  houseTownZones.registerZone({
    id: 'star-post',
    title: { en: 'Star Post Observatory', zh: '星辰邮局' },
    bounds: { x0: -18, x1: 18, z0: 72, z1: 96 },

    staticItems(ctx) {
      return [
        { x: 2.0, y: 0.55, z: 84.6, w: 0.7, h: 1.1, d: 0.6, color: PAL.crimson },
        { x: 2.0, y: 1.18, z: 84.6, w: 0.82, h: 0.16, d: 0.72, color: PAL.walnut },
        { x: -3.6, y: 0.42, z: 84.2, w: 1.4, h: 0.84, d: 0.8, color: PAL.chestnut },
        { x: -3.6, y: 0.87, z: 84.2, w: 0.52, h: 0.05, d: 0.38, color: PAL.ivory, ry: 0.2 },
        { x: -3.1, y: 0.93, z: 84.0, w: 0.16, h: 0.14, d: 0.16, color: PAL.ivory },
        { x: -9, y: 0.35, z: 81, w: 0.9, h: 0.7, d: 0.9, color: PAL.terracotta },
        { x: 9, y: 0.35, z: 81, w: 0.9, h: 0.7, d: 0.9, color: PAL.terracotta },
        { x: -9, y: 0.35, z: 89, w: 0.9, h: 0.7, d: 0.9, color: PAL.terracotta },
        { x: 9, y: 0.35, z: 89, w: 0.9, h: 0.7, d: 0.9, color: PAL.terracotta }
      ];
    },

    buildMeshes(ctx) {
      let made;
      for (const step of this.warmSteps(ctx)) made = step();
      return made;
    },

    // Warm-up parts (warmup.js runs one per frame); the last returns the resources.
    warmSteps(ctx) {
      let draws, dome;
      const G = ctx.geom, M = ctx.mat;
      const id = M.translate(0, 0, 0);
      const rnd = ctx.random(20261221);

      return [() => {
      const limestone = terrainFaces();
      // step nosings along slope breaks
      limestone.push(...boxFaces(0, 0.03, 80, 20.2, 0.07, 0.22));
      limestone.push(...boxFaces(0, 0.03, 90, 20.2, 0.07, 0.22));
      limestone.push(...boxFaces(-10, 0.03, 85, 0.22, 0.07, 10.2));
      limestone.push(...boxFaces(10, 0.03, 85, 0.22, 0.07, 10.2));
      // curved seating flanking the foreground terrace edge (clear of the z=82 promenade)
      limestone.push(...benchFaces(0, 86, 9.0, 158, 202, 7, 0, 0.46, 1.35, 0.6));
      limestone.push(...benchFaces(0, 83, 6.2, 110, 136, 5, 0, 0.46, 1.3, 0.6));
      // armillary pedestal
      limestone.push(...cylFaces(ARM.x, 1.15, ARM.z, 0.55, 2.3, 14, true, true));
      limestone.push(...boxFaces(ARM.x, 2.36, ARM.z, 1.0, 0.16, 1.0));
      limestone.push(...boxFaces(ARM.x, 0.08, ARM.z, 1.3, 0.16, 1.3));

      const ivory = [];
      ivory.push(...cylFaces(OBS.x, 1.75, OBS.z, OBS.r, 3.0, 28, true, true));
      // observatory stone base plinth and the terrace balustrades (north edge left open for the vista)
      const stone = cylFaces(OBS.x, 0.18, OBS.z, OBS.r + 0.25, 0.36, 28, true, true);
      balustrade(stone, [], -10, 84.6, -10, 89.7);
      balustrade(stone, [], 10, 84.6, 10, 89.7);
      balustrade(stone, [], -10, 90, -3, 90);
      balustrade(stone, [], 3, 90, 10, 90);
      // door jambs and lintel (west face toward the mosaic)
      for (const s of [-1, 1]) stone.push(...boxFaces(OBS.x - OBS.r - 0.05, 1.25, OBS.z + s * 0.68, 0.26, 2.5, 0.2));
      stone.push(...boxFaces(OBS.x - OBS.r - 0.05, 2.42, OBS.z, 0.26, 0.2, 1.56));
      // one paving ring framing the mosaic, wholly on the flat plaza
      stone.push(...annulusFaces(MOSAIC.x, MOSAIC.z, 2.65, 2.85, 0.02, 40));

      const copper = [];
      // the shutter slit's two rails
      copper.push(...domeStrip(OBS.x, 3.25, OBS.z, 3.54, SLIT_C - SLIT_H, 0.035, 10));
      copper.push(...domeStrip(OBS.x, 3.25, OBS.z, 3.54, SLIT_C + SLIT_H, 0.035, 10));
      copper.push(...torusFaces(OBS.x, 3.27, OBS.z, 3.45, 0.09, 28, 6, 'y')); // eave ring
      copper.push(...torusFaces(ARM.x, ARM.cy, ARM.z, 1.95, 0.07, 26, 6, 'x')); // fixed meridian ring
      copper.push(...boxFaces(ARM.x, ARM.cy + 1.95, ARM.z, 0.16, 0.3, 0.16));
      copper.push(...sphereFaces(0.16, 10, 6).map(f => [f[0], f[1].map(p => [p[0] + OBS.x, p[1] + 6.78, p[2] + OBS.z])])); // dome finial
      // balustrade copper caps
      balustrade([], copper, -10, 84.6, -10, 89.7);
      balustrade([], copper, 10, 84.6, 10, 89.7);
      balustrade([], copper, -10, 90, -3, 90);
      balustrade([], copper, 3, 90, 10, 90);
      // planter rims + lantern heads
      [[-9, 81], [9, 81], [-9, 89], [9, 89]].forEach(p => {
        copper.push(...boxFaces(p[0], 0.72, p[1], 0.98, 0.08, 0.98));
      });
      copper.push(...boxFaces(-4.6, 1.92, 80.5, 0.26, 0.3, 0.26));
      copper.push(...boxFaces(4.6, 1.92, 80.5, 0.26, 0.3, 0.26));
      // copper caps for the terrace edge lanterns
      EDGE_LANTERNS.forEach(p => copper.push(...boxFaces(p[0], 1.02, p[1], 0.22, 0.05, 0.22)));

      dome = domeFaces(OBS.x, 3.25, OBS.z, 3.4, 32, 10);

      const petrol = [];
      petrol.push(...domeStrip(OBS.x, 3.25, OBS.z, 3.48, SLIT_C, SLIT_H, 10)); // shutter slit
      petrol.push(...boxFaces(OBS.x - OBS.r - 0.02, 1.2, OBS.z, 0.12, 2.3, 1.2)); // door
      petrol.push(...boxFaces(OBS.x + 1.4, 1.9, OBS.z - 2.9, 0.9, 1.0, 0.28)); // recessed window
      petrol.push(...boxFaces(OBS.x + 2.9, 1.9, OBS.z + 1.2, 0.28, 1.0, 0.9)); // recessed window
      petrol.push(...boxFaces(-4.6, 0.9, 80.5, 0.12, 1.8, 0.12));
      petrol.push(...boxFaces(4.6, 0.9, 80.5, 0.12, 1.8, 0.12));

      // timber bench slats
      const walnut = [];
      [8.78, 9.0, 9.22].forEach(r => walnut.push(...benchFaces(0, 86, r, 158, 202, 7, 0.46, 0.07, 1.35, 0.16)));
      [5.98, 6.2, 6.42].forEach(r => walnut.push(...benchFaces(0, 83, r, 110, 136, 5, 0.46, 0.07, 1.3, 0.16)));

      const sage = [];
      [[-9, 81], [9, 81], [-9, 89], [9, 89]].forEach((p, i) => {
        const r = 0.5 + (i % 2) * 0.08;
        sage.push(...sphereFaces(r, 10, 6).map(f => [f[0], f[1].map(q => [q[0] + p[0], q[1] + 1.05, q[2] + p[1]])]));
        sage.push(...sphereFaces(r * 0.6, 8, 5).map(f => [f[0], f[1].map(q => [q[0] + p[0] + 0.2, q[1] + 1.4, q[2] + p[1] - 0.15])]));
      });

      const mosaicTex = ctx.paint(512, 512, paintMosaic);
      const mosaicMesh = G.plane();
      const mosaicModel = M.chain(M.translate(MOSAIC.x, 0.015, MOSAIC.z), M.scale(MOSAIC.size, 1, MOSAIC.size));
      draws = [
        { mesh: G.merge(limestone), model: id, color: '#b4a997', glow: 0 },
        { mesh: G.merge(ivory), model: id, color: '#f3e3c2', glow: 0 },
        { mesh: G.merge(stone), model: id, color: '#9a8f80', glow: 0 },
        { mesh: G.merge(copper), model: id, color: PAL.copper, glow: 0.04 },
        { mesh: G.merge(petrol), model: id, color: PAL.petrol, glow: 0 },
        { mesh: G.merge(walnut), model: id, color: PAL.walnut, glow: 0 },
        { mesh: mosaicMesh, model: mosaicModel, tex: mosaicTex, glow: 0.03 },
        { mesh: G.merge(sage), model: id, color: PAL.sage, glow: 0 }
      ];
      }, () => {
      // seven identical medallions: layers 0.02 apart, no tilt
      const medalDisc = G.merge(discFaces(0.5, 0.035, 28));
      const medalRing = G.merge(annulusFaces(0, 0, 0.38, 0.44, 0.055, 28));
      const medalStar = G.merge(starFaces(0.32, 0.13, 0.075));

      // animated meshes (local space, submitted in drawLive)
      const ringMeshes = [
        G.merge([torusFaces(0, 0, 0, 1.55, 0.06, 30, 8, 'y'), sphereFaces(0.12, 8, 5).map(f => [f[0], f[1].map(p => [p[0] + 1.55, p[1], p[2]])]),
          sphereFaces(0.09, 8, 5).map(f => [f[0], f[1].map(p => [p[0] - 1.55, p[1], p[2]])])]),
        G.merge([torusFaces(0, 0, 0, 1.25, 0.055, 28, 8, 'y'), sphereFaces(0.1, 8, 5).map(f => [f[0], f[1].map(p => [p[0], p[1], p[2] + 1.25])])]),
        G.ring(0.95, 0.05, 26)
      ];
      const sunMesh = G.merge(sphereFaces(0.3, 14, 9));
      const swallowMesh = G.merge(swallowFaces());

      const batches = {
        glints: ctx.createDynamicBatch(),
        mail: ctx.createDynamicBatch(),
        swallows: ctx.createDynamicBatch(),
        constel: ctx.createDynamicBatch(),
        warmth: ctx.createDynamicBatch()
      };
      const pool = n => Array.from({ length: n }, () => ({ x: 0, y: 0, z: 0, w: 0.1, h: 0.1, d: 0.1, color: PAL.paper, rx: 0, ry: 0, rz: 0 }));
      const items = {
        glints: pool(18), mail: pool(16), swallows: pool(28), constel: pool(46), warmth: pool(10)
      };

      // deterministic night glint anchors
      const glintAnchors = [];
      for (let i = 0; i < 12; i++) {
        glintAnchors.push({
          x: -15 + rnd() * 30, y: 4 + rnd() * 6, z: 74 + rnd() * 20,
          ph: rnd() * TAU, sp: 1.2 + rnd() * 2
        });
      }
      // windmill constellation layout (tower + four sails), north sky toward the village
      const constStars = [];
      const tower = [[0, -2.6], [-0.5, -0.6], [0.5, -0.6], [-0.35, 1.2], [0.35, 1.2], [0, 2.0]];
      const sails = [[-2.4, 2.6], [2.4, 2.6], [-2.4, 3.9], [2.4, 3.9], [0, 3.2], [-1.5, 3.2], [1.5, 3.2], [0, 4.4]];
      tower.concat(sails).forEach(p => constStars.push([p[0] * 1.5, 9.5 + p[1] * 1.5, 78.5]));
      const constLines = [];
      const link = (a, b) => {
        const A = constStars[a], B = constStars[b];
        constLines.push({ mx: (A[0] + B[0]) / 2, my: (A[1] + B[1]) / 2, mz: (A[2] + B[2]) / 2, len: Math.hypot(B[0] - A[0], B[1] - A[1]), ry: Math.atan2(B[0] - A[0], B[1] - A[1]) });
      };
      [[0, 1], [0, 2], [1, 3], [2, 4], [3, 5], [4, 5], [5, 10], [10, 6], [10, 7], [10, 8], [10, 9], [6, 8], [7, 9], [10, 13]].forEach(l => link(l[0], l[1]));

      if (ctx.state.mail === undefined) ctx.state.mail = null;
      if (ctx.state.finale === undefined) ctx.state.finale = null;


      return {
        draws, dynamic: batches.glints, batches, items, ringMeshes, sunMesh, swallowMesh,
        domeMesh: G.merge(dome), medalDisc, medalRing, medalStar,
        glintAnchors, constStars, constLines, id,
        rgb: { brass: M.rgb(PAL.marigold), copper: M.rgb(PAL.copper), sun: M.rgb(PAL.lantern), bird: M.rgb(PAL.paper), cel: M.rgb(PAL.celestial) }
      };
      }];
    },

    drawLive(ctx, res) {
      const M = ctx.mat, t = ctx.time, dt = ctx.dt, night = ctx.night, rm = ctx.reducedMotion;
      const st = ctx.state;
      if (st.mail) { st.mail.t += dt; if (st.mail.t >= st.mail.dur) st.mail = null; }
      if (st.finale) { st.finale.t += dt; if (st.finale.t >= st.finale.dur) st.finale = null; }
      const mail = st.mail, fin = st.finale;

      let align = 0;
      if (mail) align = smooth(clamp01(mail.t / 1.0)) * smooth(clamp01((mail.dur - mail.t) / 1.2));
      else if (fin) align = smooth(clamp01(fin.t / 1.4));

      const rgbBrass = res.rgb.brass, rgbCopper = res.rgb.copper;
      const rgbSun = res.rgb.sun, rgbBird = res.rgb.bird;
      const id = res.id;
      // Pools keep a fixed length; inactive slots are zeroed so objects are reused without truncation.
      const zero = (arr, from) => { for (let i = from; i < arr.length; i++) { const it = arr[i]; it.w = 0; it.h = 0; it.d = 0; it.y = -50; } };

      // armillary rings
      const spins = rm ? [0.4, 1.5, 2.6] : [t * 0.13, t * 0.1 + 1.1, t * 0.17 + 2.2];
      const tilts = [lerp(0.42, 0, align), lerp(0.5, 0.05, align), lerp(1.35, 0.1, align)];
      for (let i = 0; i < 3; i++) {
        const model = M.chain(M.translate(ARM.x, ARM.cy, ARM.z), M.rotY(spins[i]), M.rotX(tilts[i]));
        ctx.draw(res.ringMeshes[i], model, i === 2 ? rgbCopper : rgbBrass, null, 0.05 + 0.12 * night + 0.2 * align);
      }
      const sunGlow = 0.22 + 0.5 * night + 0.35 * align + (fin ? 0.25 : 0);
      const sp = rm ? 1 : 1 + 0.05 * Math.sin(t * 1.3);
      ctx.draw(res.sunMesh, M.chain(M.translate(ARM.x, ARM.cy, ARM.z), M.scale(sp, sp, sp)), rgbSun, null, Math.min(1, sunGlow));

      // ---- seven seal medallions: amber once earned, clockwise during the finale ----
      // Verdigris and copper misclassify by colour, so they are drawn with the plain material.
      const MAT = typeof houseOutdoorFX !== 'undefined' ? houseOutdoorFX.MAT : null;
      if (MAT && ctx.setMat) ctx.setMat(MAT.DEFAULT);
      ctx.draw(res.domeMesh, id, M.rgb('#4f8a78'), null, 0);
      for (let k = 0; k < 7; k++) {
        const [x, z] = sealPos(k);
        ctx.draw(res.medalRing, M.translate(x, 0, z), M.rgb(PAL.copper), null, 0.04);
      }
      const finLit = fin ? Math.min(7, Math.floor(fin.t / 0.45) + 1) : 0;
      for (let k = 0; k < 7; k++) {
        const lit = fin ? k < finLit : ctx.hasStamp(SEAL_IDS[k]);
        const [x, z] = sealPos(k);
        ctx.draw(res.medalStar, M.translate(x, 0, z), M.rgb(lit ? '#ffd27a' : '#c9bfae'), null,
          lit ? Math.min(1, 0.55 + 0.4 * night + (fin ? 0.3 : 0)) : 0);
      }
      if (ctx.setMat) ctx.setMat();
      for (let k = 0; k < 7; k++) {
        const [x, z] = sealPos(k);
        ctx.draw(res.medalDisc, M.translate(x, 0, z), M.rgb('#9a8f80'), null, 0);
      }

      // ---- night glints + lantern heads + drifting celestial dust ----
      if (night > 0.08) {
        const g = res.items.glints; let n = 0;
        for (let i = 0; i < res.glintAnchors.length; i++) {
          const an = res.glintAnchors[i], tw = rm ? 0.8 : 0.5 + 0.5 * Math.sin(t * an.sp + an.ph);
          const it = g[n++];
          it.x = an.x; it.y = an.y; it.z = an.z;
          const s = 0.05 + 0.09 * tw;
          it.w = s; it.h = s; it.d = s; it.color = i % 3 ? PAL.celestial : PAL.paper;
          it.rx = 0; it.ry = t * 0.3 + an.ph; it.rz = 0;
        }
        [[-4.6, 80.5], [4.6, 80.5]].forEach(p => {
          const it = g[n++];
          it.x = p[0]; it.y = 1.95; it.z = p[1]; it.w = 0.2; it.h = 0.24; it.d = 0.2;
          it.color = PAL.candle; it.rx = 0; it.ry = 0; it.rz = 0;
        });
        for (let i = 0; i < 4; i++) {
          const it = g[n++];
          const dx = rm ? i * 2.1 : t * 0.2 + i * 1.7, dz = rm ? i * 1.3 : t * 0.18 + i * 2.1;
          it.x = Math.sin(dx) * 9; it.y = 1.4 + (rm ? 0 : Math.sin(t * 0.3 + i) * 0.6); it.z = 84 + Math.cos(dz) * 5;
          it.w = 0.05; it.h = 0.05; it.d = 0.05; it.color = PAL.firefly; it.rx = 0; it.ry = 0; it.rz = 0;
        }
        zero(g, n);
        ctx.updateDynamicBatch(res.batches.glints, g);
        ctx.drawBatch(res.batches.glints, id, 0.35 + 0.6 * night);
      }

      // ---- amber observatory panes + terrace edge lanterns: rich warmth once night falls ----
      if (night > 0.1) {
        const w = res.items.warmth; let n = 0;
        const k = clamp01((night - 0.1) / 0.55);
        const pane = (x, z, pw, pd) => {
          const it = w[n++];
          it.x = x; it.y = 1.9; it.z = z; it.w = pw; it.h = 0.88; it.d = pd;
          it.color = PAL.candle; it.rx = 0; it.ry = 0; it.rz = 0;
        };
        pane(OBS.x + 1.4, OBS.z - 3.07, 0.78, 0.06);
        pane(OBS.x + 3.07, OBS.z + 1.2, 0.06, 0.78);
        for (const p of EDGE_LANTERNS) {
          const it = w[n++];
          it.x = p[0]; it.y = 1.1; it.z = p[1];
          it.w = 0.13; it.h = 0.15; it.d = 0.13;
          it.color = PAL.lantern; it.rx = 0; it.ry = 0; it.rz = 0;
        }
        zero(w, n);
        ctx.updateDynamicBatch(res.batches.warmth, w);
        ctx.drawBatch(res.batches.warmth, id, 0.3 + 0.65 * k);
      }

      // ---- mail choreography: envelope rises, unfolds into a luminous swallow ----
      let choreoLight = null;
      if (mail) {
        const p = mail.t, m = res.items.mail; let n = 0;
        if (p < 1.5) {
          const k = clamp01(p / 1.4), it = m[n++];
          const y = rm ? 1.6 : 0.15 + k * 2.1;
          it.x = MOSAIC.x; it.y = y; it.z = MOSAIC.z;
          it.w = 0.55; it.h = 0.03; it.d = 0.4; it.color = PAL.marigold;
          it.rx = rm ? 0 : -k * 0.5; it.ry = rm ? 0 : k * 0.6; it.rz = 0;
          choreoLight = [MOSAIC.x, y, MOSAIC.z];
        }
        for (let i = 0; i < 12; i++) {
          const k = clamp01((p - 0.2 - i * 0.06) / 1.2);
          if (k <= 0 || k >= 1) continue;
          const it = m[n++];
          it.x = MOSAIC.x + Math.sin(i * 2.3) * 0.5 * k; it.y = (rm ? 1.6 : 0.1 + k * 2.2) - i * 0.05;
          it.z = MOSAIC.z + Math.cos(i * 1.9) * 0.5 * k;
          const s = 0.06 * (1 - k);
          it.w = s; it.h = s; it.d = s; it.color = PAL.lantern; it.rx = 0; it.ry = 0; it.rz = 0;
        }
        zero(m, n);
        if (n > 0) { ctx.updateDynamicBatch(res.batches.mail, m); ctx.drawBatch(res.batches.mail, id, 0.85); }

        if (p >= 1.3) {
          if (!mail.stamped) { ctx.stamp('star-post'); mail.stamped = true; }
          const k = clamp01((p - 1.3) / (mail.dur - 1.3));
          let bx, by, bz, heading;
          if (rm) { bx = MOSAIC.x; by = 3.3; bz = MOSAIC.z; heading = 0; }
          else {
            const ang = k * TAU * 1.6, rad = 0.5 + k * 2.6;
            bx = MOSAIC.x + Math.cos(ang) * rad; by = 2.3 + k * 9.5; bz = MOSAIC.z + Math.sin(ang) * rad;
            heading = ang + Math.PI / 2;
          }
          const s = 0.9 + 0.35 * k, flap = rm ? 0 : Math.sin(t * 9) * 0.35;
          ctx.draw(res.swallowMesh, M.chain(M.translate(bx, by, bz), M.rotY(heading), M.rotX(-0.35), M.rotZ(flap), M.scale(s, s, s)), rgbBird, null, 0.95);
          choreoLight = [bx, by, bz];
        }
      }

      // ---- Seven-Seal Constellation Finale ----
      if (fin) {
        const p = fin.t;
        const sw = res.items.swallows; let n = 0;
        const count = 10;
        for (let i = 0; i < count; i++) {
          const k = clamp01((p - 1.6 - i * 0.12) / 3.2);
          if (k <= 0) continue;
          let bx, by, bz, hd;
          if (rm) {
            const a = i / count * TAU;
            bx = Math.cos(a) * 5.5; by = 4.2; bz = MOSAIC.z + Math.sin(a) * 5.5; hd = a + Math.PI / 2;
          } else {
            const a = i / count * TAU + p * 0.5, rad = 3.5 + k * 4;
            bx = Math.cos(a) * rad; by = 2.5 + k * 7 + Math.sin(p * 1.5 + i) * 0.4; bz = MOSAIC.z + Math.sin(a) * rad;
            hd = a + Math.PI / 2;
          }
          const s = 0.7 + 0.3 * k;
          const body = sw[n++];
          body.x = bx; body.y = by; body.z = bz; body.w = 0.12 * s; body.h = 0.1 * s; body.d = 0.5 * s;
          body.color = PAL.celestial; body.rx = 0; body.ry = hd; body.rz = 0;
          const wing = sw[n++];
          wing.x = bx; wing.y = by + 0.02; wing.z = bz; wing.w = 0.85 * s; wing.h = 0.03 * s; wing.d = 0.22 * s;
          wing.color = PAL.paper; wing.rx = 0; wing.ry = hd; wing.rz = rm ? 0 : Math.sin(t * 7 + i) * 0.3;
        }
        zero(sw, n);
        if (n > 0) { ctx.updateDynamicBatch(res.batches.swallows, sw); ctx.drawBatch(res.batches.swallows, id, 0.8 + 0.2 * night); }

        if (p > 2.6) {
          const cg = clamp01((p - 2.6) / 1.6), c = res.items.constel; let cn = 0;
          const pulse = rm ? 1 : 0.75 + 0.25 * Math.sin(t * 1.6);
          for (let i = 0; i < res.constStars.length; i++) {
            const s = res.constStars[i], it = c[cn++];
            it.x = s[0]; it.y = s[1]; it.z = s[2];
            const sz = 0.16 + 0.06 * pulse;
            it.w = sz; it.h = sz; it.d = sz; it.color = i % 4 ? PAL.celestial : PAL.paper;
            it.rx = 0; it.ry = t * 0.2; it.rz = 0;
          }
          for (let i = 0; i < res.constLines.length; i++) {
            const L = res.constLines[i], it = c[cn++];
            it.x = L.mx; it.y = L.my; it.z = L.mz;
            it.w = 0.04; it.h = L.len; it.d = 0.04; it.color = PAL.moonGlass;
            it.rx = 0; it.ry = 0; it.rz = -L.ry;
          }
          zero(c, cn);
          ctx.updateDynamicBatch(res.batches.constel, c);
          ctx.drawBatch(res.batches.constel, id, 0.55 * cg + 0.3 * night);
          choreoLight = [0, 6, MOSAIC.z];
        }
        if (p > 6.2 && !fin.chord) {
          fin.chord = true;
          ctx.audio.chime([523.25, 659.25, 783.99, 1046.5, 1318.5], { type: 'bell', gap: 0.5, gain: 0.4 });
        }
      }

      // ---- composed dusk lighting (max 6 pools, tuned so mosaic turquoise & brass remain crisp!) ----
      const boost = fin ? 0.22 : mail ? 0.12 : 0;
      ctx.addLight(MOSAIC.x, 0.06, MOSAIC.z, 2.4, 2.4, PAL.marigold, 0.03 + 0.13 * night + boost);
      ctx.addLight(OBS.x - OBS.r - 0.4, 0.06, OBS.z, 1.9, 1.9, PAL.candle, 0.14 + 0.58 * night);
      ctx.addLight(ARM.x, ARM.cy, ARM.z, 1.6, 1.6, PAL.lantern, 0.1 + 0.4 * night + 0.25 * align);
      ctx.addLight(OBS.x, 3.4, OBS.z, 3.7, 3.7, PAL.moonGlass, 0.04 + 0.18 * night);
      ctx.addLight(0, 0.06, 86, 5.2, 4.4, PAL.celestial, 0.02 + 0.07 * night);
      if (choreoLight) ctx.addLight(choreoLight[0], choreoLight[1], choreoLight[2], 2.2, 2.2, PAL.lantern, 0.45);
    },

    blocks(x, z, radius) {
      if (x < -18 || x > 18 || z < 72 || z > 96) return false;
      const r = radius || 0.4;
      for (const c of CIRCLES) {
        if (Math.hypot(x - c[0], z - c[1]) < c[2] + r) return true;
      }
      for (const s of SEGS) {
        if (segDist(x, z, s[0], s[1], s[2], s[3]) < s[4] / 2 + r) return true;
      }
      for (const b of BENCHES) {
        const dx = x - b[0], dz = z - b[1], dist = Math.hypot(dx, dz);
        if (Math.abs(dist - b[2]) < b[5] + r) {
          let a = Math.atan2(dz, dx) * 180 / Math.PI;
          if (a < 0) a += 360;
          const a0 = b[3], a1 = b[4];
          const inArc = a0 <= a1 ? (a >= a0 && a <= a1) : (a >= a0 || a <= a1);
          if (inArc) return true;
        }
      }
      return false;
    },

    elevation(x, z) {
      if (x < -18 || x > 18 || z < 72 || z > 96) return null;
      return terraceY(x, z);
    },

    action: {
      at: [0, 82],
      range: 2.4,
      label: { en: 'Mail a letter to the stars', zh: '寄往星空' },
      run(ctx) {
        const st = ctx.state;
        if (st.mail || st.finale) return;
        const all = SEAL_IDS.every(id => ctx.hasStamp(id));
        if (all) {
          st.finale = { t: 0, dur: 9.5, chord: false };
          ctx.audio.chime([392, 523.25, 659.25, 783.99, 987.77, 1174.66, 1567.98], { type: 'bell', gap: 0.42, gain: 0.45 });
        } else {
          st.mail = { t: 0, dur: 6.4, stamped: false };
          ctx.audio.chime([523.25, 659.25, 783.99, 880, 1046.5, 1318.5, 1567.98], { type: 'bell', gap: 0.3, gain: 0.45 });
        }
      }
    }
  });
})();