(() => {
  'use strict';

  const ZONE_ID = 'glass-orchard';
  const PAL = {
    stone: '#9a8f80',
    cream: '#f3e3c2',
    chestnut: '#79503C',
    walnut: '#49352F',
    roseClay: '#D58B70',
    verdigris: '#4f8a78',
    hedge: '#3f6b3a',
    sage: '#739266',
    canal: '#397E88',
    celadon: '#A3D2BB',
    marigold: '#E3A744',
    lavender: '#A591BA',
    moonGlass: '#91D8D6'
  };
  const G = -1.2;
  const FY = G + 0.72;
  const EY = FY + 3.1;
  const RY = EY + 2.0;

  const HX0 = 42.4, HX1 = 52.8, HZ0 = 50.4, HZ1 = 65.0;
  const CX = (HX0 + HX1) / 2, CZ = (HZ0 + HZ1) / 2;
  const SPAN = (HX1 - HX0) / 2, RISE = 2.0, ARC_N = 14;

  const PX0 = 41.2, PZ0 = 55.9, PZ1 = 59.1;
  const DOOR_Z0 = 56.6, DOOR_Z1 = 58.4;
  const DOOR_C = (DOOR_Z0 + DOOR_Z1) / 2, DOOR_R = (DOOR_Z1 - DOOR_Z0) / 2;
  const SPRING = FY + 1.7, PTOP = FY + 3.0;

  // Two west wall wings, one painted bay each, stopping at the portal.
  const WINGS = [[HZ0 + 0.5, PZ0], [PZ1, HZ1 - 0.5]];

  const PLX = HX0 - 0.5;
  const PLF = PLX - 0.38;
  const PLINTH_RUNS = [[HZ0 - 0.5, PZ0], [PZ1, HZ1 + 0.5]];

  const BENCH = { x0: 50.5, x1: 52.1, z0: 59.4, z1: 63.1 };
  const BASIN = { x: 44.6, z: 62.0 };
  // The one hero citrus tree, on the door axis.
  const TREE = { x: 47.2, z: DOOR_C, h: 1.5, bed: 1.1 };

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a, b) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0]
  ];
  const norm = (a) => {
    const l = Math.hypot(a[0], a[1], a[2]) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
  };

  // Auto-orient winding away from a convex hull centre so merged parts never flip inside-out.
  function face(a, b, c, d, ctr) {
    let n = norm(cross(sub(c, a), sub(d, b)));
    const v = [a, b, c, d];
    if (ctr) {
      const m = [
        (a[0] + b[0] + c[0] + d[0]) / 4,
        (a[1] + b[1] + c[1] + d[1]) / 4,
        (a[2] + b[2] + c[2] + d[2]) / 4
      ];
      const o = sub(m, ctr);
      if (n[0] * o[0] + n[1] * o[1] + n[2] * o[2] < 0) {
        n = [-n[0], -n[1], -n[2]];
        return [n, [a, d, c, b]];
      }
    }
    return [n, v];
  }

  function box(x0, y0, z0, x1, y1, z1) {
    const c = [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2];
    return [
      face([x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], c),
      face([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], c),
      face([x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1], c),
      face([x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [x0, y0, z0], c),
      face([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], c),
      face([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], c)
    ];
  }

  function beam(p, q, t) {
    const d = norm(sub(q, p));
    const ref = Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    const u = norm(cross(d, ref));
    const v = norm(cross(u, d));
    const h = t / 2;
    const ring = (o) => [
      [o[0] + u[0] * h + v[0] * h, o[1] + u[1] * h + v[1] * h, o[2] + u[2] * h + v[2] * h],
      [o[0] - u[0] * h + v[0] * h, o[1] - u[1] * h + v[1] * h, o[2] - u[2] * h + v[2] * h],
      [o[0] - u[0] * h - v[0] * h, o[1] - u[1] * h - v[1] * h, o[2] - u[2] * h - v[2] * h],
      [o[0] + u[0] * h - v[0] * h, o[1] + u[1] * h - v[1] * h, o[2] + u[2] * h - v[2] * h]
    ];
    const A = ring(p), B = ring(q);
    const ctr = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2];
    const out = [];
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      out.push(face(A[i], B[i], B[j], A[j], ctr));
    }
    out.push(face(A[0], A[1], A[2], A[3], ctr));
    out.push(face(B[0], B[3], B[2], B[1], ctr));
    return out;
  }

  // profile: [height, radius] pairs
  function lathe(cx, cy, cz, profile, segs) {
    const out = [];
    const pt = (ring, a) => [cx + ring[1] * Math.cos(a), cy + ring[0], cz + ring[1] * Math.sin(a)];
    for (let i = 0; i < profile.length - 1; i++) {
      const r0 = profile[i], r1 = profile[i + 1];
      const ctr = [cx, cy + (r0[0] + r1[0]) / 2, cz];
      for (let j = 0; j < segs; j++) {
        const a0 = (j / segs) * Math.PI * 2;
        const a1 = ((j + 1) / segs) * Math.PI * 2;
        out.push(face(pt(r0, a0), pt(r1, a0), pt(r1, a1), pt(r0, a1), ctr));
      }
    }
    const top = profile[profile.length - 1];
    const ct = [cx, cy + top[0], cz];
    for (let j = 0; j < segs; j++) {
      const a0 = (j / segs) * Math.PI * 2;
      const a1 = ((j + 1) / segs) * Math.PI * 2;
      if (top[1] > 0.001) out.push(face(ct, pt(top, a1), pt(top, a0), pt(top, a0), [cx, cy + top[0] - 1, cz]));
    }
    return out;
  }

  function ellipsoid(cx, cy, cz, rx, ry, rz, segs, stacks) {
    const out = [];
    const pt = (s, i) => {
      const phi = (s / stacks - 0.5) * Math.PI, a = (i / segs) * Math.PI * 2, c = Math.cos(phi);
      return [cx + Math.cos(a) * c * rx, cy + Math.sin(phi) * ry, cz + Math.sin(a) * c * rz];
    };
    for (let s = 0; s < stacks; s++) {
      for (let i = 0; i < segs; i++) {
        out.push(face(pt(s, i), pt(s, i + 1), pt(s + 1, i + 1), pt(s + 1, i), [cx, cy, cz]));
      }
    }
    return out;
  }

  function arcPoints() {
    const pts = [];
    for (let i = 0; i <= ARC_N; i++) {
      const t = Math.PI * (1 - i / ARC_N);
      pts.push([CX + SPAN * Math.cos(t), EY + RISE * Math.sin(t)]);
    }
    return pts;
  }

  // Cream portal front: jambs, an arch springing straight off them, filled spandrels.
  function portalFaces() {
    const x0 = PX0, x1 = PX0 + 0.4, out = [];
    out.push(...box(x0, FY, PZ0, x1, PTOP, DOOR_Z0));
    out.push(...box(x0, FY, DOOR_Z1, x1, PTOP, PZ1));
    const N = 14;
    for (let i = 0; i < N; i++) {
      const a0 = Math.PI * i / N, a1 = Math.PI * (i + 1) / N;
      const z0 = DOOR_C - DOOR_R * Math.cos(a0), z1 = DOOR_C - DOOR_R * Math.cos(a1);
      const y0 = SPRING + DOOR_R * Math.sin(a0), y1 = SPRING + DOOR_R * Math.sin(a1);
      for (const [x, away] of [[x0, x0 + 1], [x1, x1 - 1]]) {
        out.push(face([x, y0, z0], [x, y1, z1], [x, PTOP, z1], [x, PTOP, z0], [away, (y0 + PTOP) / 2, (z0 + z1) / 2]));
      }
      // soffit: its visible side faces down into the opening
      const am = (a0 + a1) / 2;
      out.push(face([x0, y0, z0], [x1, y0, z0], [x1, y1, z1], [x0, y1, z1],
        [(x0 + x1) / 2, SPRING + DOOR_R * 2 * Math.sin(am), DOOR_C - DOOR_R * 2 * Math.cos(am)]));
      // raised archivolt ring
      const R = DOOR_R + 0.18;
      const o = (a) => [x0 - 0.04, SPRING + R * Math.sin(a), DOOR_C - R * Math.cos(a)];
      out.push(face([x0 - 0.04, y0, z0], [x0 - 0.04, y1, z1], o(a1), o(a0), [x0 + 1, (y0 + y1) / 2, (z0 + z1) / 2]));
    }
    // keystone
    out.push(...box(x0 - 0.1, SPRING + DOOR_R - 0.02, DOOR_C - 0.15, x0 + 0.02, SPRING + DOOR_R + 0.34, DOOR_C + 0.15));
    // porch side walls back to the hall, and a capping cornice
    out.push(...box(x1, FY, PZ0, HX0, PTOP, PZ0 + 0.4));
    out.push(...box(x1, FY, PZ1 - 0.4, HX0, PTOP, PZ1));
    out.push(...box(PX0 - 0.2, PTOP - 0.02, PZ0 - 0.2, HX0 + 0.1, PTOP + 0.2, PZ1 + 0.2));
    return out;
  }

  function discHits(x, z, r, x0, z0, x1, z1) {
    const dx = x - clamp(x, x0, x1);
    const dz = z - clamp(z, z0, z1);
    return dx * dx + dz * dz < r * r;
  }

  const SOLIDS = [
    [HX0, HZ0, HX0 + 0.5, DOOR_Z0 - 0.2],
    [HX0, DOOR_Z1 + 0.2, HX0 + 0.5, HZ1],
    [HX1 - 0.5, HZ0, HX1, HZ1],
    [HX0, HZ0, HX1, HZ0 + 0.5],
    [HX0, HZ1 - 0.5, HX1, HZ1],
    [PX0, PZ0, PX0 + 0.4, DOOR_Z0],
    [PX0, DOOR_Z1, PX0 + 0.4, PZ1],
    [PX0, PZ0, HX0, PZ0 + 0.4],
    [PX0, PZ1 - 0.4, HX0, PZ1],
    [HX0 - 0.5, HZ0 - 0.5, HX1 + 0.5, HZ0],
    [HX0 - 0.5, HZ1, HX1 + 0.5, HZ1 + 0.5],
    [HX1, HZ0, HX1 + 0.5, HZ1],
    [HX0 - 0.5, HZ0, HX0, PZ0],
    [HX0 - 0.5, PZ1, HX0, HZ1],
    [BENCH.x0, BENCH.z0, BENCH.x1, BENCH.z1],
    [BASIN.x - 1.1, BASIN.z - 1.1, BASIN.x + 1.1, BASIN.z + 1.1],
    [TREE.x - TREE.bed, TREE.z - TREE.bed, TREE.x + TREE.bed, TREE.z + TREE.bed],
    [PLF - 0.08, HZ0 - 0.5, PLX + 0.06, PZ0],
    [PLF - 0.08, PZ1, PLX + 0.06, HZ1 + 0.5]
  ];

  // One botanical stained-glass bay.
  function paintBay(g, w, h) {
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#CDE7D8');
    grad.addColorStop(1, '#8CC3AC');
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);

    g.strokeStyle = '#4f8a78';
    g.lineWidth = 14;
    g.strokeRect(7, 7, w - 14, h - 14);
    g.lineWidth = 4;
    for (const u of [0.22, 0.78]) {
      g.beginPath(); g.moveTo(w * u, 0); g.lineTo(w * u, h); g.stroke();
    }
    g.beginPath(); g.moveTo(w * 0.22, h * 0.95);
    g.lineTo(w * 0.22, h * 0.42);
    g.quadraticCurveTo(w * 0.5, -h * 0.08, w * 0.78, h * 0.42);
    g.lineTo(w * 0.78, h * 0.95);
    g.stroke();

    // citrus sapling
    g.strokeStyle = '#79503C';
    g.lineWidth = 7;
    g.beginPath(); g.moveTo(w * 0.5, h * 0.93); g.lineTo(w * 0.5, h * 0.5); g.stroke();
    g.fillStyle = '#3f6b3a';
    g.beginPath(); g.ellipse(w * 0.5, h * 0.42, w * 0.19, h * 0.22, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#E3A744';
    for (const [u, v] of [[0.42, 0.36], [0.57, 0.33], [0.5, 0.47], [0.62, 0.47], [0.38, 0.49]]) {
      g.beginPath(); g.arc(w * u, h * v, h * 0.035, 0, Math.PI * 2); g.fill();
    }
    g.fillStyle = '#D58B70';
    g.fillRect(w * 0.42, h * 0.87, w * 0.16, h * 0.08);

    g.fillStyle = '#739266';
    for (const u of [0.11, 0.89]) {
      for (let k = 0; k < 5; k++) {
        g.beginPath();
        g.ellipse(w * u + (k % 2 ? 9 : -9), h * (0.82 - k * 0.14), 13, 6, k % 2 ? -0.7 : 0.7, 0, Math.PI * 2);
        g.fill();
      }
    }
  }

  houseTownZones.registerZone({
    id: ZONE_ID,

    title: { en: 'Glass Orchard', zh: '月光暖房' },

    bounds: { x0: 30, x1: 54, z0: 38, z1: 72 },

    staticItems(ctx) {
      const P = PAL;
      const items = [
        { x: CX, y: G + 0.26, z: CZ, w: HX1 - HX0 + 1.0, h: 0.52, d: HZ1 - HZ0 + 1.0, color: P.stone },
        { x: CX, y: G + 0.61, z: CZ, w: HX1 - HX0 + 1.3, h: 0.18, d: HZ1 - HZ0 + 1.3, color: P.cream },
        { x: CX, y: FY + 0.02, z: CZ, w: HX1 - HX0 - 1.0, h: 0.08, d: HZ1 - HZ0 - 1.0, color: P.cream },
        { x: (PX0 + HX0) / 2, y: G + 0.36, z: DOOR_C, w: HX0 - PX0, h: 0.72, d: PZ1 - PZ0, color: P.stone },
        { x: PX0 - 0.4, y: G + 0.18, z: DOOR_C, w: 1.2, h: 0.36, d: DOOR_Z1 - DOOR_Z0 + 0.6, color: P.stone },
        { x: HX1 - 0.25, y: FY + 0.14, z: CZ, w: 0.5, h: 0.28, d: HZ1 - HZ0 - 0.6, color: P.stone },
        { x: (BENCH.x0 + BENCH.x1) / 2, y: FY + 0.45, z: (BENCH.z0 + BENCH.z1) / 2, w: BENCH.x1 - BENCH.x0, h: 0.9, d: BENCH.z1 - BENCH.z0, color: P.chestnut },
        { x: (BENCH.x0 + BENCH.x1) / 2, y: FY + 0.96, z: (BENCH.z0 + BENCH.z1) / 2, w: BENCH.x1 - BENCH.x0 + 0.16, h: 0.12, d: BENCH.z1 - BENCH.z0 + 0.16, color: P.roseClay },
        { x: BASIN.x, y: FY + 0.28, z: BASIN.z, w: 2.2, h: 0.56, d: 2.2, color: P.stone }
      ];
      // Inner sill under each west wing (never across the doorway).
      for (const [z0, z1] of WINGS) {
        items.push({ x: HX0 + 0.25, y: FY + 0.14, z: (z0 + z1) / 2, w: 0.5, h: 0.28, d: z1 - z0, color: P.stone });
      }
      // Jamb plinths, and a low stone bed carrying one continuous clipped hedge.
      for (const [z0, z1] of [[PZ0 - 0.06, DOOR_Z0], [DOOR_Z1, PZ1 + 0.06]]) {
        items.push({ x: PX0 + 0.18, y: FY + 0.17, z: (z0 + z1) / 2, w: 0.52, h: 0.36, d: z1 - z0, color: P.stone });
      }
      for (const [z0, z1] of PLINTH_RUNS) {
        items.push({ x: (PLF + PLX) / 2, y: G + 0.15, z: (z0 + z1) / 2, w: PLX - PLF + 0.12, h: 0.34, d: z1 - z0, color: P.stone });
        items.push({ x: (PLF + PLX) / 2, y: G + 0.56, z: (z0 + z1) / 2, w: PLX - PLF - 0.02, h: 0.5, d: z1 - z0 - 0.16, color: P.hedge });
      }
      return items;
    },

    buildMeshes(ctx) {
      let made;
      for (const step of this.warmSteps(ctx)) made = step();
      return made;
    },

    // Warm-up parts (warmup.js runs one per frame); the last returns the resources.
    warmSteps(ctx) {
      let glassMesh, wallQuad, verdMesh, o0, westModels, eastModels, tex;
      const P = PAL;
      const E = ctx.palette.emissive;
      const M = ctx.mat;
      const rnd = ctx.random(20261221);
      const ID = M.translate(0, 0, 0);
      return [() => {
      const arc = arcPoints();
      const vaultCtr = [CX, EY - 0.6, CZ];

      const glass = [];
      for (let i = 0; i < ARC_N; i++) {
        const a = arc[i], b = arc[i + 1];
        glass.push(face([a[0], a[1], HZ1], [b[0], b[1], HZ1], [b[0], b[1], HZ0], [a[0], a[1], HZ0], vaultCtr));
      }
      for (const ze of [HZ0, HZ1]) {
        for (let i = 0; i < ARC_N; i++) {
          const a = arc[i], b = arc[i + 1];
          glass.push(face([a[0], FY, ze], [b[0], FY, ze], [b[0], b[1], ze], [a[0], a[1], ze], [CX, FY + 1, CZ]));
        }
      }
      const DR = 1.45, DZ0 = RY, DZ1 = RY + 0.85, DZ2 = RY + 1.5, DZ3 = RY + 1.85;
      const oct = (r, y) => {
        const p = [];
        for (let k = 0; k < 8; k++) {
          const a = (k / 8) * Math.PI * 2 + Math.PI / 8;
          p.push([CX + r * Math.cos(a), y, CZ + r * Math.sin(a)]);
        }
        return p;
      };
      o0 = oct(DR, DZ0); const o1 = oct(DR, DZ1), o2 = oct(DR * 0.55, DZ2), o3 = oct(DR * 0.18, DZ3);
      const domeCtr = [CX, RY + 0.6, CZ];
      for (let k = 0; k < 8; k++) {
        const j = (k + 1) % 8;
        glass.push(face(o0[k], o0[j], o1[j], o1[k], domeCtr));
        glass.push(face(o1[k], o1[j], o2[j], o2[k], domeCtr));
        glass.push(face(o2[k], o2[j], o3[j], o3[k], domeCtr));
        glass.push(face([CX, DZ3, CZ], o3[k], o3[j], o3[j], domeCtr));
      }
      glassMesh = ctx.mesh(glass);

      tex = ctx.paint(320, 200, paintBay);
      wallQuad = ctx.geom.quad();
      const wallH = EY - FY;
      westModels = WINGS.map(([z0, z1]) => M.chain(
        M.translate(HX0 + 0.06, FY + wallH / 2, (z0 + z1) / 2), M.rotY(-Math.PI / 2), M.scale(z1 - z0, wallH, 1)));
      eastModels = [[HZ0 + 0.5, PZ0], [PZ0, PZ1], [PZ1, HZ1 - 0.5]].map(([z0, z1]) => M.chain(
        M.translate(HX1 - 0.06, FY + wallH / 2, (z0 + z1) / 2), M.rotY(Math.PI / 2), M.scale(z1 - z0, wallH, 1)));

      // Verdigris ribs, one over each bay edge.
      const verd = [];
      for (const zr of [HZ0 + 0.12, PZ0, PZ1, HZ1 - 0.12]) {
        for (let i = 0; i < ARC_N; i++) {
          verd.push(...beam([arc[i][0], arc[i][1] + 0.05, zr], [arc[i + 1][0], arc[i + 1][1] + 0.05, zr], 0.14));
        }
      }
      verd.push(...beam([CX, RY + 0.1, HZ0 + 0.1], [CX, RY + 0.1, CZ - 1.35], 0.16));
      verd.push(...beam([CX, RY + 0.1, CZ + 1.35], [CX, RY + 0.1, HZ1 - 0.1], 0.16));
      for (let k = 0; k < 8; k++) {
        const j = (k + 1) % 8;
        verd.push(...beam(o0[k], o1[k], 0.1));
        verd.push(...beam(o0[k], o0[j], 0.14));
        verd.push(...beam(o1[k], o1[j], 0.12));
        verd.push(...beam(o1[k], o2[k], 0.09));
        verd.push(...beam(o2[k], o3[k], 0.08));
      }
      verd.push(...lathe(CX, DZ3, CZ, [[0, 0.16], [0.16, 0.1], [0.3, 0.001]], 10));
      for (const z of [HZ0 + 0.5, PZ0 - 0.08, PZ1 + 0.08, HZ1 - 0.5]) {
        verd.push(...box(HX1 - 0.04, FY, z - 0.09, HX1 + 0.2, EY + 0.06, z + 0.09));
        verd.push(...box(HX0 - 0.2, FY, z - 0.09, HX0 + 0.08, EY + 0.06, z + 0.09));
      }
      verdMesh = ctx.mesh(verd);
      }, () => {

      const cream = portalFaces();
      for (const sx of [HX0 + 0.28, HX1 - 0.28]) {
        for (const sz of [HZ0 + 0.28, HZ1 - 0.28]) {
          cream.push(...box(sx - 0.28, FY - 0.1, sz - 0.28, sx + 0.28, EY + 0.3, sz + 0.28));
        }
      }
      for (const ze of [HZ0 + 0.22, HZ1 - 0.22]) {
        for (const px of [CX - 3.3, CX, CX + 3.3]) {
          cream.push(...box(px - 0.22, FY, ze - 0.22, px + 0.22, EY + 0.2, ze + 0.22));
        }
      }
      cream.push(...box(HX0 - 0.32, EY + 0.04, HZ0 - 0.15, HX0 + 0.14, EY + 0.3, HZ1 + 0.15));
      cream.push(...box(HX1 - 0.14, EY + 0.04, HZ0 - 0.15, HX1 + 0.32, EY + 0.3, HZ1 + 0.15));
      const creamMesh = ctx.mesh(cream);

      const walnut = [];
      for (let z = BENCH.z0 + 0.3; z < BENCH.z1; z += 0.46) {
        walnut.push(...box(BENCH.x0 - 0.06, FY + 1.02, z, BENCH.x1 + 0.06, FY + 1.028, z + 0.03));
      }
      walnut.push(...box(BASIN.x - 0.9, FY + 0.5, BASIN.z - 0.9, BASIN.x + 0.9, FY + 0.58, BASIN.z + 0.9));
      walnut.push(...beam([BASIN.x, FY + 0.56, BASIN.z], [BASIN.x, FY + 1.5, BASIN.z], 0.12));
      walnut.push(...beam([BASIN.x, FY + 1.44, BASIN.z], [BASIN.x + 0.34, FY + 1.36, BASIN.z], 0.08));
      walnut.push(...lathe(51.9, FY + 1.02, 59.9, [[0, 0.07], [0.09, 0.075], [0.11, 0.06]], 10));
      const walnutMesh = ctx.mesh(walnut);

      // Round stone bed, soil, trunk and crown of the hero tree.
      const bedMesh = ctx.mesh(lathe(TREE.x, FY, TREE.z, [[0, 1.1], [0.36, 1.1], [0.46, 1.02]], 20));
      const timber = lathe(TREE.x, FY + 0.44, TREE.z, [[0, 0.24], [0.25, 0.15], [TREE.h, 0.1]], 10);
      for (const [dx, dz] of [[-0.5, 0.4], [0.45, -0.45], [0.2, 0.5]]) {
        timber.push(...beam([TREE.x, FY + 1.35, TREE.z], [TREE.x + dx, FY + 2.0, TREE.z + dz], 0.09));
      }
      const timberMesh = ctx.mesh(timber);
      const crownY = FY + 2.3;
      const foliage = [
        ...ellipsoid(TREE.x, crownY, TREE.z, 1.15, 0.85, 1.15, 14, 8),
        ...ellipsoid(TREE.x - 0.2, crownY + 0.55, TREE.z + 0.15, 0.75, 0.55, 0.75, 12, 6),
        ...ellipsoid(TREE.x + 0.1, crownY - 0.05, TREE.z - 0.75, 0.65, 0.55, 0.65, 10, 6),
        ...ellipsoid(TREE.x + 0.1, crownY - 0.05, TREE.z + 0.75, 0.65, 0.55, 0.65, 10, 6)
      ];
      const foliageMesh = ctx.mesh(foliage);

      // Fruit studding the crown, mostly on the door side.
      const fruit = (ang, up) => ellipsoid(
        TREE.x + Math.cos(ang) * Math.cos(up) * 1.18, crownY + Math.sin(up) * 0.88,
        TREE.z + Math.sin(ang) * Math.cos(up) * 1.18, 0.13, 0.14, 0.13, 8, 5);
      const PI = Math.PI;
      const lowMesh = ctx.mesh([[PI, -0.35], [PI - 0.7, -0.15], [PI + 0.65, -0.25], [PI + 1.4, 0], [PI - 1.5, -0.2], [0.3, -0.1]]
        .flatMap(([a, u]) => fruit(a, u)));
      const highMesh = ctx.mesh([[PI + 0.15, 0.3], [PI - 0.45, 0.5], [PI + 0.75, 0.55], [PI - 1.1, 0.35], [PI + 1.2, 0.45], [1.0, 0.4]]
        .flatMap(([a, u]) => fruit(a, u)));

      const props = ctx.createDynamicBatch();
      const propItems = [];
      propItems.push({ x: BASIN.x, y: FY + 0.6, z: BASIN.z, w: 1.72, h: 0.04, d: 1.72, color: P.canal, rx: 0, ry: 0, rz: 0 });
      propItems.push({ x: BASIN.x, y: FY + 0.62, z: BASIN.z, w: 0.9, h: 0.03, d: 0.9, color: P.celadon, rx: 0, ry: 0, rz: 0 });
      const drops = [];
      for (let k = 0; k < 5; k++) {
        drops.push({ phase: k * 0.37, dx: (k - 2) * 0.06 });
        propItems.push({ x: BASIN.x + 0.3, y: FY + 1.3, z: BASIN.z, w: 0.05, h: 0.09, d: 0.05, color: P.celadon, rx: 0, ry: 0, rz: 0 });
      }

      const leaves = ctx.createDynamicBatch();
      const leafItems = [];
      const leafSeed = [];
      for (let k = 0; k < 9; k++) {
        leafSeed.push({
          x: TREE.x + (rnd() - 0.5) * 1.8,
          z: TREE.z + (rnd() - 0.5) * 1.8,
          phase: rnd() * 4.2,
          speed: 0.22 + rnd() * 0.16,
          spin: rnd() * 6.28,
          color: k % 3 === 0 ? P.marigold : k % 3 === 1 ? P.sage : P.lavender
        });
        leafItems.push({ x: TREE.x, y: FY + 2.0, z: TREE.z, w: 0.12, h: 0.02, d: 0.09, color: leafSeed[k].color, rx: 0, ry: 0, rz: 0 });
      }

      const st = ctx.state;
      st.wakeT = -1;
      st.awake = false;
      st.chimedHigh = false;

      return {
        draws: [
          { mesh: creamMesh, model: ID, color: M.rgb(P.cream), glow: 0 },
          { mesh: walnutMesh, model: ID, color: M.rgb(P.walnut), glow: 0 },
          { mesh: bedMesh, model: ID, color: M.rgb(P.stone), glow: 0 },
          { mesh: timberMesh, model: ID, color: M.rgb(P.chestnut), glow: 0 },
          { mesh: foliageMesh, model: ID, color: M.rgb(P.hedge), glow: 0 }
        ],
        dynamic: props,
        ID,
        verdMesh,
        glassMesh,
        wallQuad,
        tex,
        westModels,
        eastModels,
        lowMesh,
        highMesh,
        leaves,
        propItems,
        leafItems,
        drops,
        leafSeed,
        colVerd: M.rgb(P.verdigris),
        colGlass: M.rgb(P.celadon),
        colMoonGlass: M.rgb(P.moonGlass),
        colFruitDark: M.rgb(P.marigold),
        colFruitLit: M.rgb(E.paper),
        emissive: E
      };
      }];
    },

    drawLive(ctx, r) {
      const night = ctx.night;
      const t = ctx.time;
      const still = ctx.reducedMotion;
      const breathe = still ? 0.5 : 0.5 + 0.5 * Math.sin(t * 0.55);
      const st = ctx.state;

      if (st.wakeT >= 0) {
        st.wakeT += ctx.dt;
        if (st.wakeT > 1.05 && !st.chimedHigh) {
          st.chimedHigh = true;
          if (ctx.audio && ctx.audio.chime) ctx.audio.chime([783.99, 1046.5, 1318.51, 1567.98], { spread: 0.24, gain: 0.3 });
        }
        if (st.wakeT > 2.7) {
          st.wakeT = -1;
          st.awake = true;
          if (ctx.stamp && !ctx.hasStamp(ZONE_ID)) ctx.stamp(ZONE_ID);
        }
      }

      const w = st.wakeT;
      const lowWave = w >= 0 ? clamp((w - 0.1) / 0.85, 0, 1) : st.awake ? 1 : 0;
      const highWave = w >= 0 ? clamp((w - 1.0) / 1.15, 0, 1) : st.awake ? 1 : 0;
      const fruitBase = 0.3 + night * 0.2;
      const lowGlow = clamp(fruitBase + lowWave * (0.4 + 0.16 * breathe), 0, 1);
      const highGlow = clamp(fruitBase + highWave * (0.45 + 0.18 * breathe), 0, 1);
      const glassGlow = clamp(0.10 + 0.08 * breathe * (1 - night) + night * (0.5 + 0.14 * breathe), 0, 0.8);
      const wallGlow = clamp(0.06 + night * (0.6 + 0.12 * breathe) + highWave * 0.16, 0, 0.85);

      const MAT = typeof houseOutdoorFX !== 'undefined' ? houseOutdoorFX.MAT : null;
      if (MAT && ctx.setMat) ctx.setMat(MAT.GLASS);
      ctx.draw(r.glassMesh, r.ID, r.colMoonGlass, null, glassGlow);
      if (MAT && ctx.setMat) ctx.setMat(MAT.DEFAULT);
      ctx.draw(r.verdMesh, r.ID, r.colVerd, null, 0);
      if (ctx.setMat) ctx.setMat();
      for (const m of r.westModels) ctx.draw(r.wallQuad, m, r.colGlass, r.tex, wallGlow);
      for (const m of r.eastModels) ctx.draw(r.wallQuad, m, r.colGlass, r.tex, wallGlow);
      ctx.draw(r.lowMesh, r.ID, lowWave > 0.35 ? r.colFruitLit : r.colFruitDark, null, lowGlow);
      ctx.draw(r.highMesh, r.ID, highWave > 0.35 ? r.colFruitLit : r.colFruitDark, null, highGlow);

      const ripple = still ? 0 : Math.sin(t * 1.4) * 0.012;
      r.propItems[0].y = FY + 0.6 + ripple;
      r.propItems[1].y = FY + 0.63 - ripple;
      r.propItems[1].w = 0.86 + (still ? 0 : Math.sin(t * 0.9) * 0.12);
      r.propItems[1].d = r.propItems[1].w;
      for (let k = 0; k < r.drops.length; k++) {
        const d = r.drops[k];
        const f = still ? 0.4 : ((t * 0.7 + d.phase) % 1);
        const it = r.propItems[2 + k];
        it.y = FY + 1.34 - f * 0.74;
        it.x = BASIN.x + 0.3 + d.dx * f;
        it.h = 0.06 + f * 0.06;
      }
      ctx.updateDynamicBatch(r.dynamic, r.propItems);
      ctx.drawBatch(r.dynamic, r.ID, clamp(night * 0.3 + highWave * 0.12, 0, 0.5));

      for (let k = 0; k < r.leafSeed.length; k++) {
        const s = r.leafSeed[k];
        const it = r.leafItems[k];
        const f = still ? 0.5 : ((t * s.speed + s.phase) % 4.2) / 4.2;
        it.y = FY + 2.2 - f * 2.1;
        it.x = s.x + (still ? 0 : Math.sin(t * 0.6 + s.spin) * 0.3);
        it.z = s.z + (still ? 0 : Math.cos(t * 0.45 + s.spin) * 0.25);
        it.ry = s.spin + (still ? 0 : t * 0.8);
        it.rz = still ? 0.3 : Math.sin(t * 1.1 + s.spin) * 0.6;
      }
      ctx.updateDynamicBatch(r.leaves, r.leafItems);
      ctx.drawBatch(r.leaves, r.ID, 0);

      // One hero glow on the tree, plus the spill through the door.
      const E = r.emissive;
      ctx.addLight(TREE.x, FY + 0.06, TREE.z, 3.6, 3.6, E.lantern, clamp(0.2 + night * 0.4 + (lowWave + highWave) * 0.12, 0, 0.75));
      if (night > 0.05) {
        ctx.addLight(PX0 - 1.4, G + 0.06, DOOR_C, 4.4, 4.0, E.candle, clamp(night * 0.6, 0, 0.62));
      }
      const a4 = 0.08 + night * 0.28;
      ctx.addLight(BASIN.x, FY + 0.64, BASIN.z, 1.5, 1.5, E.moonGlass, clamp(a4, 0, 0.48));
    },

    blocks(x, z, radius) {
      if (x < 30 || x > 54 || z < 38 || z > 72) return false;
      for (const s of SOLIDS) {
        if (discHits(x, z, radius, s[0], s[1], s[2], s[3])) return true;
      }
      return false;
    },

    elevation(x, z) {
      if (x < 30 || x > 54 || z < 38 || z > 72) return null;
      if (x > HX0 + 0.5 && x < HX1 - 0.5 && z > HZ0 + 0.5 && z < HZ1 - 0.5) return FY;
      if (x > PX0 && x < HX0 + 0.5 && z > PZ0 + 0.4 && z < PZ1 - 0.4) return FY;
      if (x > PX0 - 1.0 && x < PX0 && z > DOOR_Z0 - 0.3 && z < DOOR_Z1 + 0.3) return G + 0.36;
      return G;
    },

    action: {
      at: [40, 57],
      range: 2.2,
      label: { en: 'Wake the moonfruit', zh: '唤醒月光果' },
      run(ctx) {
        const st = ctx.state;
        st.wakeT = 0;
        st.chimedHigh = false;
        st.awake = false;
        if (ctx.audio && ctx.audio.chime) {
          ctx.audio.chime([392.0, 523.25, 659.25], { spread: 0.3, gain: 0.34 });
        }
      }
    }
  });
})();
