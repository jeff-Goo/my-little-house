(() => {
  'use strict';

  const GROUND = -1.2;
  const DECK_HIGH = -0.8;
  const BOUNDS = { x0: -54, x1: -18, z0: 72, z1: 96 };
  const PAV = { x: -34, z: 89, r: 3.4 };
  const PLAT = { x: -25.5, z: 78.7, hw: 1.7, hd: 1.7 };
  const BENCH = { x: -34, z: 90.86, hw: 1.2, hd: 0.3 };
  const HALF_MAIN = 1.8;
  const HALF_SPUR = 1.6;
  const WATER_Y = -1.175;
  // Irregular shoreline around the wetland.
  const SHORE = [
    [-50.5, 73.6], [-46.8, 75.0], [-42.5, 73.2], [-37.0, 75.4], [-31.5, 73.8], [-26.0, 74.6],
    [-21.4, 76.8], [-20.6, 81.0], [-21.8, 85.6], [-19.8, 90.2], [-23.6, 93.8], [-29.0, 92.8],
    [-34.0, 95.2], [-39.8, 93.6], [-45.4, 95.0], [-50.8, 91.8], [-49.6, 87.0], [-52.8, 82.4], [-49.4, 78.0]
  ];
  const SHORE_C = [-36, 84.5];
  const REED_CLUMPS = [[-49.6, 76.4], [-48.6, 90.8], [-39.4, 92.8], [-26.4, 91.6], [-24.0, 76.6]];
  const LILIES = [
    [-47.4, 84.6, 0.42], [-46.6, 85.7, 0.3], [-39.6, 87.2, 0.36], [-38.8, 88.1, 0.26],
    [-28.6, 86.4, 0.4], [-27.5, 87.0, 0.28], [-30.4, 77.2, 0.34], [-38.4, 77.0, 0.3]
  ];

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function smooth(t) { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); }

  function segDist2(px, pz, ax, az, bx, bz) {
    const dx = bx - ax, dz = bz - az;
    const l2 = dx * dx + dz * dz;
    let t = l2 > 0 ? ((px - ax) * dx + (pz - az) * dz) / l2 : 0;
    t = clamp(t, 0, 1);
    const ex = px - (ax + dx * t), ez = pz - (az + dz * t);
    return ex * ex + ez * ez;
  }

  function inBounds(x, z) {
    return x >= BOUNDS.x0 && x <= BOUNDS.x1 && z >= BOUNDS.z0 && z <= BOUNDS.z1;
  }

  function inPavilion(x, z) {
    const dx = x - PAV.x, dz = z - PAV.z;
    return dx * dx + dz * dz <= PAV.r * PAV.r;
  }

  function onSpur(x, z) {
    return segDist2(x, z, -34, 82, -34, 89) <= HALF_SPUR * HALF_SPUR;
  }

  function onPlatform(x, z) {
    return Math.abs(x - PLAT.x) <= PLAT.hw && Math.abs(z - PLAT.z) <= PLAT.hd;
  }

  function onDeck(x, z, shrink) {
    const s = shrink || 0;
    const mw = HALF_MAIN - s;
    if (mw > 0) {
      if (segDist2(x, z, -43, 72, -43, 82) <= mw * mw) return true;
      if (segDist2(x, z, -43, 82, -18, 82) <= mw * mw) return true;
    }
    const sw = HALF_SPUR - s;
    if (sw > 0 && segDist2(x, z, -34, 82, -34, 89) <= sw * sw) return true;
    const pr = PAV.r - s;
    if (pr > 0) {
      const dx = x - PAV.x, dz = z - PAV.z;
      if (dx * dx + dz * dz <= pr * pr) return true;
    }
    if (Math.abs(x - PLAT.x) <= PLAT.hw - s && Math.abs(z - PLAT.z) <= PLAT.hd - s) return true;
    return false;
  }

  function deckElevation(x, z) {
    if (!inBounds(x, z) || !onDeck(x, z, 0)) return null;
    if (inPavilion(x, z) || onSpur(x, z) || onPlatform(x, z)) return DECK_HIGH;
    if (segDist2(x, z, -43, 72, -43, 82) <= HALF_MAIN * HALF_MAIN) {
      const s = z - 72;
      return s < 4 ? GROUND + 0.4 * smooth(s / 4) : DECK_HIGH;
    }
    if (x > -22) return DECK_HIGH - 0.4 * smooth((x + 22) / 4);
    return DECK_HIGH;
  }

  function deckAt(x, z) {
    const e = deckElevation(x, z);
    return e === null ? DECK_HIGH : e;
  }

  function fillItem(pool, idx, x, y, z, w, h, d, color, rx, ry, rz) {
    let it = pool[idx];
    if (!it) { it = {}; pool[idx] = it; }
    it.x = x; it.y = y; it.z = z;
    it.w = w; it.h = h; it.d = d;
    it.color = color;
    it.rx = rx || 0; it.ry = ry || 0; it.rz = rz || 0;
    return it;
  }

  houseTownZones.registerZone({
    id: 'firefly-marsh',

    title: {
      en: 'Firefly Marsh',
      zh: '萤灯芦洲'
    },

    bounds: {
      x0: -54, x1: -18,
      z0: 72, z1: 96
    },

    staticItems() {
      const timber = '#a6774f';
      const slope = -0.09967;
      return [
        { x: -43, y: -1.08, z: 74, w: 3.6, h: 0.16, d: 4.05, rx: slope, color: timber },
        { x: -43, y: -0.88, z: 79, w: 3.6, h: 0.16, d: 6.05, color: timber },
        { x: -32.5, y: -0.88, z: 82, w: 21.05, h: 0.16, d: 3.6, color: timber },
        { x: -20, y: -1.08, z: 82, w: 4.05, h: 0.16, d: 3.6, rz: slope, color: timber },
        { x: -34, y: -0.88, z: 85.5, w: 3.2, h: 0.16, d: 7.05, color: timber },
        { x: -34, y: -0.88, z: 89, w: 4.7, h: 0.16, d: 4.7, color: timber },
        { x: -25.5, y: -0.88, z: 78.7, w: 3.4, h: 0.16, d: 3.4, color: timber }
      ];
    },

    buildMeshes(ctx) {
      const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
      const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
      const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
      const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
      const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
      const norm = (a) => {
        const l = Math.sqrt(dot(a, a)) || 1;
        return [a[0] / l, a[1] / l, a[2] / l];
      };
      const triN = (a, b, c) => norm(cross(sub(b, a), sub(c, a)));

      function addTri(out, a, b, c, ref, thick) {
        let n = triN(a, b, c);
        if (ref && dot(n, ref) < 0) { n = mul(n, -1); const tmp = b; b = c; c = tmp; }
        const h = (thick || 0) * 0.5;
        if (h > 0) {
          const nn = mul(n, h), mi = mul(n, -h), ng = mul(n, -1);
          out.push([n, [add(a, nn), add(b, nn), add(c, nn), add(c, nn)]]);
          out.push([ng, [add(a, mi), add(c, mi), add(b, mi), add(b, mi)]]);
        } else {
          out.push([n, [a, b, c, c]]);
        }
      }

      function addQuad(out, a, b, c, d, ref, thick) {
        let n = norm(cross(sub(c, a), sub(d, b)));
        if (ref && dot(n, ref) < 0) { n = mul(n, -1); const tmp = b; b = d; d = tmp; }
        const h = (thick || 0) * 0.5;
        if (h > 0) {
          const nn = mul(n, h), mi = mul(n, -h), ng = mul(n, -1);
          out.push([n, [add(a, nn), add(b, nn), add(c, nn), add(d, nn)]]);
          out.push([ng, [add(d, mi), add(c, mi), add(b, mi), add(a, mi)]]);
        } else {
          out.push([n, [a, b, c, d]]);
        }
      }

      function addBeam(out, a, b, w, h) {
        const dir = norm(sub(b, a));
        const rf = Math.abs(dir[1]) > 0.92 ? [1, 0, 0] : [0, 1, 0];
        const ux = norm(cross(dir, rf));
        const uy = norm(cross(dir, ux));
        const hw = w * 0.5, hh = h * 0.5;
        const mk = (p, sx, sy) => [
          p[0] + ux[0] * sx * hw + uy[0] * sy * hh,
          p[1] + ux[1] * sx * hw + uy[1] * sy * hh,
          p[2] + ux[2] * sx * hw + uy[2] * sy * hh
        ];
        const p0 = mk(a, -1, -1), p1 = mk(a, 1, -1), p2 = mk(a, 1, 1), p3 = mk(a, -1, 1);
        const q0 = mk(b, -1, -1), q1 = mk(b, 1, -1), q2 = mk(b, 1, 1), q3 = mk(b, -1, 1);
        const cen = mul(add(a, b), 0.5);
        const fref = (pa, pb, pc, pd) => sub(mul(add(add(pa, pb), add(pc, pd)), 0.25), cen);
        addQuad(out, p0, p1, q1, q0, fref(p0, p1, q1, q0), 0);
        addQuad(out, p1, p2, q2, q1, fref(p1, p2, q2, q1), 0);
        addQuad(out, p2, p3, q3, q2, fref(p2, p3, q3, q2), 0);
        addQuad(out, p3, p0, q0, q3, fref(p3, p0, q0, q3), 0);
        addQuad(out, p0, p3, p2, p1, mul(dir, -1), 0);
        addQuad(out, q0, q1, q2, q3, dir, 0);
      }

      function addRoofTier(out, yBase, rBase, yTop, rTop, segs, alt, thick, off) {
        const base = [], top = [];
        for (let i = 0; i < segs; i++) {
          const a = (i / segs) * Math.PI * 2 + off;
          const rb = rBase * (i % 2 ? alt : 1);
          const rt = rTop * (i % 2 ? alt * 0.5 + 0.5 : 1);
          base.push([PAV.x + Math.cos(a) * rb, yBase, PAV.z + Math.sin(a) * rb]);
          top.push([PAV.x + Math.cos(a) * rt, yTop, PAV.z + Math.sin(a) * rt]);
        }
        for (let i = 0; i < segs; i++) {
          const j = (i + 1) % segs;
          const mx = (base[i][0] + base[j][0] + top[i][0] + top[j][0]) * 0.25;
          const mz = (base[i][2] + base[j][2] + top[i][2] + top[j][2]) * 0.25;
          addQuad(out, base[i], base[j], top[j], top[i], [mx - PAV.x, 1.15, mz - PAV.z], thick);
        }
      }

      // ---- clean high-headroom two-tier pavilion roof (zero overlapping z-fighting) ----
      const lowerRoof = [];
      addRoofTier(lowerRoof, 1.94, 4.78, 2.52, 3.02, 16, 0.985, 0.06, 0);

      const upperRoof = [];
      addRoofTier(upperRoof, 2.52, 3.04, 3.10, 1.48, 8, 1.0, 0.06, Math.PI / 8);
      addRoofTier(upperRoof, 3.08, 1.50, 3.56, 0.16, 8, 1.0, 0.05, Math.PI / 8);

      // ---- copper work: spire, heron finial, eave tips, lantern cage ----
      const copper = [];
      addBeam(copper, [PAV.x, 3.50, PAV.z], [PAV.x, 3.98, PAV.z], 0.085, 0.085);
      addBeam(copper, [PAV.x, 3.56, PAV.z], [PAV.x, 3.66, PAV.z], 0.32, 0.32);
      const fy = 3.98, fz = PAV.z;
      const cTri = (a, b, c) => addTri(copper,
        [PAV.x + a[0], fy + a[1], fz], [PAV.x + b[0], fy + b[1], fz], [PAV.x + c[0], fy + c[1], fz], [0, 0, 1], 0.03);
      const cQuad = (a, b, c, d) => addQuad(copper,
        [PAV.x + a[0], fy + a[1], fz], [PAV.x + b[0], fy + b[1], fz],
        [PAV.x + c[0], fy + c[1], fz], [PAV.x + d[0], fy + d[1], fz], [0, 0, 1], 0.03);
      cQuad([-0.26, 0.30], [-0.05, 0.40], [0.14, 0.30], [-0.05, 0.20]);
      cTri([-0.08, 0.34], [0.24, 0.80], [0.58, 0.70]);
      cTri([-0.08, 0.34], [0.58, 0.70], [0.06, 0.40]);
      cTri([-0.10, 0.40], [-0.70, 1.04], [-0.36, 0.26]);
      cTri([-0.22, 0.28], [-0.86, 0.42], [-0.46, 0.16]);
      addBeam(copper, [PAV.x - 0.03, fy + 0.24, fz], [PAV.x, fy, fz], 0.035, 0.035);
      addBeam(copper, [PAV.x - 0.15, fy + 0.24, fz], [PAV.x - 0.08, fy + 0.02, fz], 0.035, 0.035);
      for (let k = 0; k < 8; k++) {
        const a = Math.PI / 8 + k * Math.PI / 4;
        const ex = PAV.x + Math.cos(a) * 3.04, ez = PAV.z + Math.sin(a) * 3.04;
        addBeam(copper, [ex, 2.52, ez], [ex + Math.cos(a) * 0.18, 2.74, ez + Math.sin(a) * 0.18], 0.05, 0.05);
      }
      const LX = -36.0, LZ = 90.0;
      addBeam(copper, [-37.0, 1.35, 90.24], [-37.0, 1.69, 90.24], 0.06, 0.06);
      addBeam(copper, [-37.0, 1.67, 90.24], [LX, 1.71, LZ], 0.05, 0.05);
      addBeam(copper, [LX, 1.67, LZ], [LX, 1.53, LZ], 0.028, 0.028);
      addBeam(copper, [LX, 1.52, LZ], [LX, 1.58, LZ], 0.28, 0.28);
      addBeam(copper, [LX, 1.12, LZ], [LX, 1.17, LZ], 0.22, 0.22);
      for (const sx of [-0.135, 0.135]) {
        for (const sz of [-0.135, 0.135]) addBeam(copper, [LX + sx, 1.17, LZ + sz], [LX + sx, 1.52, LZ + sz], 0.025, 0.025);
      }

      // ---- chestnut timber work ----
      const wood = [];
      const octR = 3.45, octTop = -0.802, octBot = -1.04;
      const octPts = [];
      for (let k = 0; k < 8; k++) {
        const a = Math.PI / 8 + k * Math.PI / 4;
        octPts.push([PAV.x + Math.cos(a) * octR, PAV.z + Math.sin(a) * octR]);
      }
      for (let k = 0; k < 8; k++) {
        const p = octPts[k], q = octPts[(k + 1) % 8];
        addQuad(wood, [p[0], octTop, p[1]], [q[0], octTop, q[1]], [q[0], octBot, q[1]], [p[0], octBot, p[1]],
          [(p[0] + q[0]) * 0.5 - PAV.x, 0, (p[1] + q[1]) * 0.5 - PAV.z], 0);
        addTri(wood, [PAV.x, octTop, PAV.z], [p[0], octTop, p[1]], [q[0], octTop, q[1]], [0, 1, 0], 0);
      }
      const postPos = [];
      for (let k = 0; k < 8; k++) {
        const a = Math.PI / 8 + k * Math.PI / 4;
        const px = PAV.x + Math.cos(a) * 3.28, pz = PAV.z + Math.sin(a) * 3.28;
        postPos.push([px, pz]);
        // pavilion post continues down into the water as its own pile (2.82m airy headroom above deck)
        addBeam(wood, [px, -1.3, pz], [px, 2.02, pz], 0.14, 0.14);
        addBeam(wood, [px, 1.92, pz], [px, 2.04, pz], 0.22, 0.22);
      }
      for (let k = 0; k < 8; k++) {
        if (k === 5) continue;
        const p = postPos[k], q = postPos[(k + 1) % 8];
        addBeam(wood, [p[0], 0.06, p[1]], [q[0], 0.06, q[1]], 0.085, 0.075);
        addBeam(wood, [p[0], -0.36, p[1]], [q[0], -0.36, q[1]], 0.065, 0.06);
        for (let b = 1; b <= 3; b++) {
          const tt = b / 4;
          const bx = p[0] + (q[0] - p[0]) * tt, bz = p[1] + (q[1] - p[1]) * tt;
          addBeam(wood, [bx, -0.8, bz], [bx, 0.06, bz], 0.04, 0.04);
        }
      }
      addBeam(wood, [-35.15, -0.36, 90.78], [-32.85, -0.36, 90.78], 0.52, 0.08);
      addBeam(wood, [-35.15, -0.06, 91.02], [-32.85, -0.06, 91.02], 0.07, 0.52);
      addBeam(wood, [-35.02, -0.8, 90.78], [-35.02, -0.38, 90.78], 0.42, 0.08);
      addBeam(wood, [-32.98, -0.8, 90.78], [-32.98, -0.38, 90.78], 0.42, 0.08);

      const railPosts = [];
      function railRun(points) {
        for (let i = 0; i < points.length; i++) {
          const x = points[i][0], z = points[i][1];
          const top = deckAt(x, z);
          railPosts.push([x, top, z]);
          // every rail post stands directly on its own pile (rails run in pairs)
          addBeam(wood, [x, -1.3, z], [x, top - 0.13, z], 0.17, 0.17);
          addBeam(wood, [x, top - 0.14, z], [x, top + 0.86, z], 0.11, 0.11);
          addBeam(wood, [x, top + 0.84, z], [x, top + 0.9, z], 0.16, 0.16);
          if (i > 0) {
            const px = points[i - 1][0], pz = points[i - 1][1];
            const pt = deckAt(px, pz);
            addBeam(wood, [px, pt + 0.72, pz], [x, top + 0.72, z], 0.07, 0.07);
          }
        }
      }
      railRun([[-44.68, 73.0], [-44.68, 75.2], [-44.68, 78.4], [-44.68, 81.3]]);
      railRun([[-41.32, 73.0], [-41.32, 75.2], [-41.32, 78.4], [-41.32, 80.8]]);
      railRun([[-40.4, 80.32], [-37.4, 80.32], [-34.6, 80.32], [-30.6, 80.32], [-28.7, 80.32]]);
      railRun([[-22.4, 80.32], [-20.2, 80.32]]);
      railRun([[-39.4, 83.68], [-36.8, 83.68]]);
      railRun([[-31.4, 83.68], [-29.0, 83.68], [-26.4, 83.68], [-23.8, 83.68], [-21.4, 83.68], [-19.4, 83.68]]);
      railRun([[-35.52, 84.2], [-35.52, 85.25]]);
      railRun([[-32.48, 84.2], [-32.48, 85.25]]);

      // platform piles
      for (const x of [-26.85, -24.15]) {
        for (const z of [77.35, 80.05]) addBeam(wood, [x, -1.3, z], [x, -0.94, z], 0.17, 0.17);
      }

      // Low warm lanterns sitting on every third rail post.
      const lamps = railPosts.filter((p, i) => i % 3 === 1);

      // ---- wetland surface: flat water, low earthy bank, lily pads ----
      const water = [], bank = [], pads = [];
      const up = [0, 1, 0];
      const outer = SHORE.map(([x, z], i) => {
        const dx = x - SHORE_C[0], dz = z - SHORE_C[1], l = Math.hypot(dx, dz) || 1;
        const w = 0.7 + (i * 7 % 5) * 0.14;
        return [x + dx / l * w, z + dz / l * w];
      });
      for (let i = 0; i < SHORE.length; i++) {
        const j = (i + 1) % SHORE.length;
        const a = [SHORE[i][0], WATER_Y, SHORE[i][1]], b = [SHORE[j][0], WATER_Y, SHORE[j][1]];
        addTri(water, [SHORE_C[0], WATER_Y, SHORE_C[1]], a, b, up, 0);
        addQuad(bank, [a[0], WATER_Y + 0.02, a[2]], [b[0], WATER_Y + 0.02, b[2]],
          [outer[j][0], GROUND - 0.005, outer[j][1]], [outer[i][0], GROUND - 0.005, outer[i][1]], up, 0);
      }
      for (const [x, z, r] of LILIES) {
        const y = WATER_Y + 0.012;
        for (let k = 0; k < 9; k++) { // one wedge left out for the notch
          const a0 = 0.4 + k * 0.6, a1 = a0 + 0.6;
          addTri(pads, [x, y, z], [x + Math.cos(a0) * r, y, z + Math.sin(a0) * r],
            [x + Math.cos(a1) * r, y, z + Math.sin(a1) * r], up, 0);
        }
      }

      // ---- five sculpted reed clumps ----
      const rnd = ctx.random(20261221);
      const reeds = [];
      for (const cen of REED_CLUMPS) {
        for (let i = 0; i < 16; i++) {
          const ang = i * 2.4, rad = 0.16 * Math.sqrt(i) + rnd() * 0.12;
          const inner = 1 - i / 16;
          reeds.push({
            x: cen[0] + Math.cos(ang) * rad,
            z: cen[1] + Math.sin(ang) * rad,
            h: 0.8 + inner * 0.9 + rnd() * 0.25,
            phase: rnd() * Math.PI * 2,
            lean: Math.cos(ang) * -0.3,
            amp: 0.7 + rnd() * 0.6,
            cattail: i % 4 === 1,
            col: i % 3 === 0 ? '#425F48' : (i % 3 === 1 ? '#739266' : '#5d7c56'),
            baseY: -1.22
          });
        }
      }

      // ---- fireflies, swallow silhouette ----
      const ambient = [];
      const rndF = ctx.random(77123);
      let guard = 0;
      while (ambient.length < 14 && guard < 400) {
        guard++;
        const x = BOUNDS.x0 + 1.5 + rndF() * (BOUNDS.x1 - BOUNDS.x0 - 3);
        const z = BOUNDS.z0 + 1.5 + rndF() * (BOUNDS.z1 - BOUNDS.z0 - 3);
        if (onDeck(x, z, 0.35)) continue;
        ambient.push({
          x: x, z: z,
          y: -0.85 + rndF() * 1.15,
          phase: rndF() * Math.PI * 2,
          size: 0.11 + rndF() * 0.07,
          warm: rndF() < 0.28
        });
      }
      if (typeof houseOutdoorFX !== 'undefined' && houseOutdoorFX.addEmitter) {
        houseOutdoorFX.addEmitter('fireflies', { min: [-50, -0.8, 74], max: [-21, 2, 94] }, 60);
      }

      function insideSwallow(dx, dy) {
        const ax = Math.abs(dx);
        if (dy > -0.62 && dy < 0.74) {
          let w;
          if (dy > 0.10) w = 0.34 - (dy - 0.10) * 0.42;
          else if (dy > -0.30) w = 0.34;
          else w = 0.34 - (-0.30 - dy) * 0.30;
          if (w > 0.07 && ax <= w) return true;
        }
        if (ax >= 0.16 && ax <= 2.24) {
          const u = (ax - 0.16) / 2.08;
          const yc = 0.15 + 0.64 * Math.pow(u, 1.18);
          const half = 0.30 * Math.pow(1 - u, 0.72) + 0.045;
          if (Math.abs(dy - yc) <= half) return true;
        }
        if (dy <= -0.22 && dy >= -1.38) {
          const u = (-dy - 0.22) / 1.16;
          const px = 0.05 + 0.48 * u;
          const half = 0.10 * (1 - 0.68 * u) + 0.012;
          if (ax >= px - half && ax <= px + half) return true;
        }
        return false;
      }
      const cand = [];
      for (let dy = 0.78; dy >= -1.36; dy -= 0.10) {
        for (let dx = -2.24; dx <= 2.24; dx += 0.12) {
          if (insideSwallow(dx, dy)) cand.push([dx, dy]);
        }
      }
      const swallow = [];
      const need = 60;
      for (let i = 0; i < need; i++) {
        const c = cand[Math.min(cand.length - 1, Math.floor(i * cand.length / need))] || [0, 0.1];
        swallow.push({ dx: c[0], dy: c[1] });
      }

      const M = ctx.mat;
      const I = M.translate(0, 0, 0);
      const draw = (faces, hex) => ({ mesh: ctx.mesh(faces), model: I, color: M.rgb(hex), tex: null, glow: 0 });

      return {
        draws: [
          draw(lowerRoof, '#cb7253'),
          draw(copper, '#c98c56'),
          draw(wood, '#a6774f'),
          draw(water, '#72bdd6'),
          draw(bank, '#7da35d'),
          draw(pads, '#5c9452')
        ],
        upperRoof: ctx.mesh(upperRoof),
        dynamic: ctx.createDynamicBatch(),
        glow: ctx.createDynamicBatch(),
        identity: I,
        reeds: reeds,
        reedPool: [],
        reedItems: [],
        ambient: ambient,
        swallow: swallow,
        swallowCfg: { x: -27.0, y: 2.35, z: 86.0, s: 1.45 },
        lamps: lamps,
        glowPool: [],
        glowItems: [],
        lantern: { x: LX, y: 1.35, z: LZ }
      };
    },

    drawLive(ctx, res) {
      const t = ctx.time;
      const night = clamp(ctx.night || 0, 0, 1);
      const calm = ctx.reducedMotion ? 0.22 : 1;

      // Verdigris reads as foliage by colour, so force the plain material.
      const MAT = typeof houseOutdoorFX !== 'undefined' ? houseOutdoorFX.MAT : null;
      if (MAT && ctx.setMat) ctx.setMat(MAT.DEFAULT);
      ctx.draw(res.upperRoof, res.identity, ctx.mat.rgb('#5ea38f'), null, 0);
      if (ctx.setMat) ctx.setMat();

      const reeds = res.reedItems;
      reeds.length = 0;
      let ri = 0;
      for (let i = 0; i < res.reeds.length; i++) {
        const r = res.reeds[i];
        const sway = (Math.sin(t * 1.05 + r.phase) + 0.45 * Math.sin(t * 2.15 + r.phase * 1.7)) * 0.05 * r.amp * calm;
        const rz = sway + r.lean * 0.5;
        const rx = Math.sin(t * 0.83 + r.phase * 0.6) * 0.045 * r.amp * calm;
        const h = r.h;
        const cx = r.x - Math.sin(rz) * h * 0.5;
        const cy = r.baseY + Math.cos(rz) * h * 0.5;
        const cz = r.z + Math.sin(rx) * h * 0.5;
        reeds.push(fillItem(res.reedPool, ri++, cx, cy, cz, 0.062, h, 0.062, r.col, rx, 0, rz));
        if (r.cattail) {
          const th = h * 0.86;
          const tx = r.x - Math.sin(rz) * th;
          const ty = r.baseY + Math.cos(rz) * th;
          const tz = r.z + Math.sin(rx) * th;
          reeds.push(fillItem(res.reedPool, ri++, tx, ty, tz, 0.11, 0.3, 0.11, '#5a3b2e', rx, 0, rz));
        }
      }
      ctx.updateDynamicBatch(res.dynamic, reeds);
      ctx.drawBatch(res.dynamic, res.identity, 0);

      const glow = res.glowItems;
      glow.length = 0;
      let gi = 0;

      const lant = res.lantern;
      const flick = 0.88 + 0.12 * Math.sin(t * 5.1) * Math.sin(t * 2.3 + 0.7);
      const lsz = (0.23 + 0.07 * night) * flick;
      glow.push(fillItem(res.glowPool, gi++, lant.x, lant.y, lant.z, lsz, lsz * 1.2, lsz, '#FFE5B5', 0, 0, 0));
      for (const [x, top, z] of res.lamps) {
        glow.push(fillItem(res.glowPool, gi++, x, top + 0.99, z, 0.13, 0.17, 0.13, '#ffd27a', 0, 0, 0));
      }

      for (let i = 0; i < res.ambient.length; i++) {
        const a = res.ambient[i];
        const th = 0.04 + 0.72 * (i / res.ambient.length);
        if (night <= th) continue;
        const fade = clamp((night - th) * 5, 0, 1);
        const blink = 0.55 + 0.45 * Math.sin(t * (1.6 + (i % 3) * 0.4) + a.phase * 3.1);
        const size = a.size * fade * (0.65 + 0.55 * blink);
        if (size < 0.01) continue;
        const ax = a.x + Math.sin(t * 0.33 + a.phase) * 0.85 * calm;
        const ay = a.y + Math.sin(t * 0.8 + a.phase * 2.1) * 0.22 + Math.sin(t * 1.9 + a.phase) * 0.06 * calm;
        const az = a.z + Math.cos(t * 0.27 + a.phase * 1.4) * 0.7 * calm;
        glow.push(fillItem(res.glowPool, gi++, ax, ay, az, size, size, size, a.warm ? '#FFE5B5' : '#D8EFA0', 0, 0, 0));
      }

      const st = ctx.state || {};
      const start = typeof st.fireflyShowStart === 'number' ? st.fireflyShowStart : -999;
      const showT = t - start;
      const showOn = showT >= 0 && showT < 8.4;
      let showGlow = 0;
      const cfg = res.swallowCfg;
      if (showOn) {
        const gather = smooth(showT / 2.0);
        const disperse = smooth((showT - 4.4) / 3.4);
        const form = gather * (1 - disperse);
        showGlow = form;
        for (let i = 0; i < res.swallow.length; i++) {
          const sw = res.swallow[i];
          const a = res.ambient[i % res.ambient.length];
          const tx = cfg.x + sw.dx * cfg.s;
          const ty = cfg.y + sw.dy * cfg.s;
          const tz = cfg.z + sw.dx * sw.dx * 0.12;
          let px, py, pz;
          if (showT < 4.4) {
            const ax = a.x + Math.sin(t * 0.4 + a.phase + i * 0.7) * 0.9;
            const ay = a.y + Math.sin(t * 0.9 + a.phase * 1.3) * 0.25;
            const az = a.z + Math.cos(t * 0.35 + a.phase * 1.2) * 0.8;
            px = ax + (tx - ax) * form;
            py = ay + (ty - ay) * form;
            pz = az + (tz - az) * form;
          } else {
            const dr = disperse;
            px = tx + Math.sin(i * 1.7 + 0.5) * dr * 3.6 + Math.sin(t * 0.9 + i) * 0.2 * dr;
            py = ty + dr * (0.9 + (i % 5) * 0.34) + Math.sin(t * 1.3 + i * 0.6) * 0.18 * dr;
            pz = tz + Math.cos(i * 2.3 + 0.3) * dr * 3.2;
          }
          const shim = Math.sin(t * 4.2 + i * 1.3) * 0.05;
          const appear = clamp(showT * 3, 0, 1);
          const fadeOut = showT > 4.4 ? Math.max(0, 1 - disperse * 1.05) : 1;
          const size = (0.15 + (i % 4) * 0.022) * appear * fadeOut * (0.82 + 0.18 * Math.sin(t * 6 + i * 2.1));
          if (size > 0.006) {
            glow.push(fillItem(res.glowPool, gi++, px, py + shim, pz, size, size, size, (i % 5 === 0) ? '#FFE5B5' : '#D8EFA0', 0, 0, 0));
          }
        }
      }
      ctx.updateDynamicBatch(res.glow, glow);
      ctx.drawBatch(res.glow, res.identity, 1);

      const boost = showOn ? Math.max(0, 1 - Math.abs(showT - 3.2) / 3.2) : 0;
      ctx.addLight(lant.x, lant.y + 0.15, lant.z, 5.5, 5.5, '#FFD28A', 0.1 + 0.55 * night + 0.22 * boost);
      ctx.addLight(-34, -0.2, 86.2, 8.5, 9.5, '#D8EFA0', 0.03 + 0.14 * night + 0.2 * boost);
      ctx.addLight(cfg.x, cfg.y - 0.5, cfg.z, 6.0, 5.0, '#D8EFA0', 0.03 * night + 0.42 * showGlow);
      ctx.addLight(-38, -1.0, 88, 14, 9, '#91D8D6', 0.04 + 0.09 * night);
    },

    blocks(x, z, radius) {
      if (!inBounds(x, z)) return false;
      const r = radius || 0;
      if (Math.abs(x - BENCH.x) < BENCH.hw + r && Math.abs(z - BENCH.z) < BENCH.hd + r) return true;
      const shrink = Math.min(r * 0.5, 0.3);
      return !onDeck(x, z, shrink);
    },

    elevation(x, z) {
      return deckElevation(x, z);
    },

    action: {
      at: [-34, 88],
      range: 2.2,

      label: {
        en: 'Release the fireflies',
        zh: '放飞萤灯'
      },

      run(ctx) {
        ctx.state.fireflyShowStart = ctx.time;
        if (typeof ctx.stamp === 'function') ctx.stamp('firefly-marsh');
        if (ctx.audio && typeof ctx.audio.chime === 'function') {
          ctx.audio.chime([293.66, 369.99, 440, 587.33], { tone: 'wood', duration: 1.8, volume: 0.32 });
          ctx.audio.chime([146.83, 196], { tone: 'water', duration: 2.6, volume: 0.2 });
        }
      }
    }
  });
})();
