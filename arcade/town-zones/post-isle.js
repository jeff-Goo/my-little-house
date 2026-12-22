// Floating Post Isle — 「浮空邮岛 · Sky Post Isle」
// Centerpiece spectacle floating above Sunset Post Town (visible from the front door
// and every district): sculpted terraced sky-rock, giant glowing blossom tree,
// warmly lit sorting cottage, cascading waterfall dissolving into mist, and orbiting rock shards.
(() => {
  'use strict';

  const ISLE = { x: 11.5, y: 21.8, z: 78 };
  const TAU = Math.PI * 2;
  const P = {
    rockDark:  '#84888e',
    rockMid:   '#a6a4a0',
    limestone: '#efe0c2',
    plaster:   '#f8ecd6',
    timber:    '#a6774f',
    walnut:    '#755746',
    terracotta:'#cc7254',
    copper:    '#c98d58',
    crimson:   '#c05756',
    marigold:  '#ebb556',
    grass:     '#8cbe6a',
    sage:      '#82a874',
    blossom1:  '#f9c4d2',
    blossom2:  '#ffe0e9',
    water:     '#8ad3e8',
    candle:    '#FFD28A',
    lantern:   '#FFB65C',
    paper:     '#FFE5B5',
  };

  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a, b) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0]
  ];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const norm = v => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
  function qFace(a, b, c, d, hint) {
    let n = norm(cross(sub(b, a), sub(c, a)));
    if (hint && dot(n, hint) < 0) return [[-n[0], -n[1], -n[2]], [a, d, c, b]];
    return [n, [a, b, c, d]];
  }
  const tFace = (a, b, c, hint) => qFace(a, b, c, c, hint);

  function boxF(cx, cy, cz, w, h, d) {
    const x0 = cx - w / 2, x1 = cx + w / 2, y0 = cy - h / 2, y1 = cy + h / 2, z0 = cz - d / 2, z1 = cz + d / 2;
    return [
      qFace([x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [0, 1, 0]),
      qFace([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0]),
      qFace([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1]),
      qFace([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1]),
      qFace([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0]),
      qFace([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0])
    ];
  }

  // Sculpted organic rock lathe with deterministic craggy facets
  function rockLathe(cx, cy, cz, rings, segs, seed) {
    const out = [];
    const jitter = (ri, i) => 1 + 0.14 * Math.sin(i * 2.7 + ri * 1.9 + seed) + 0.08 * Math.cos(i * 4.3 - ri * 2.3);
    const pt = (ri, i) => {
      const a = (i % segs) / segs * TAU;
      const [rx, rz, y] = rings[ri];
      const j = (ri === 0 || ri === rings.length - 1) ? 1 : jitter(ri, i);
      return [cx + Math.cos(a) * rx * j, cy + y, cz + Math.sin(a) * rz * j];
    };
    for (let ri = 0; ri < rings.length - 1; ri++) {
      for (let i = 0; i < segs; i++) {
        const p0 = pt(ri, i), p1 = pt(ri, i + 1), p2 = pt(ri + 1, i + 1), p3 = pt(ri + 1, i);
        const midA = (i + 0.5) / segs * TAU;
        out.push(qFace(p0, p1, p2, p3, [Math.cos(midA), -0.35, Math.sin(midA)]));
      }
    }
    const topY = rings[0][2], botY = rings[rings.length - 1][2];
    for (let i = 0; i < segs; i++) {
      out.push(tFace([cx, cy + topY, cz], pt(0, i + 1), pt(0, i), [0, 1, 0]));
      out.push(tFace([cx, cy + botY, cz], pt(rings.length - 1, i), pt(rings.length - 1, i + 1), [0, -1, 0]));
    }
    return out;
  }

  // Soft faceted ellipsoid for rounded cloud-like blossom tree crown puffs
  function puffFaces(cx, cy, cz, rx, ry, rz, segs, stacks) {
    const out = [];
    const pt = (s, i) => {
      const phi = (s / stacks - 0.5) * Math.PI;
      const a = (i % segs) / segs * TAU;
      const c = Math.cos(phi);
      return [cx + Math.cos(a) * c * rx, cy + Math.sin(phi) * ry, cz + Math.sin(a) * c * rz];
    };
    for (let s = 0; s < stacks; s++) {
      for (let i = 0; i < segs; i++) {
        const p0 = pt(s, i), p1 = pt(s, i + 1), p2 = pt(s + 1, i + 1), p3 = pt(s + 1, i);
        const h = [(p0[0] + p2[0]) / 2 - cx, (p0[1] + p2[1]) / 2 - cy, (p0[2] + p2[2]) / 2 - cz];
        out.push(qFace(p0, p1, p2, p3, h));
      }
    }
    return out;
  }

  function pitchRoof(cx, cy, cz, w, h, d) {
    const hw = w / 2, hd = d / 2;
    const nw = [cx - hw, cy, cz - hd], ne = [cx + hw, cy, cz - hd];
    const sw = [cx - hw, cy, cz + hd], se = [cx + hw, cy, cz + hd];
    const rn = [cx, cy + h, cz - hd * 0.88], rs = [cx, cy + h, cz + hd * 0.88];
    return [
      qFace(nw, sw, rs, rn, [-1, 1, 0]),
      qFace(ne, rn, rs, se, [1, 1, 0]),
      tFace(nw, rn, ne, [0, 0, -1]),
      tFace(sw, se, rs, [0, 0, 1])
    ];
  }

  let fxSeeded = false;
  function seedFX() {
    if (fxSeeded || typeof houseOutdoorFX === 'undefined') return;
    fxSeeded = true;
    // Soft large shadow cast on the meadow far beneath the floating island
    if (houseOutdoorFX.addShadow) {
      houseOutdoorFX.addShadow(ISLE.x, ISLE.z, 9.5, 8.2, 0.16, -1.16, 6.5);
    }
    // Waterfall mist & floating blossom petals / warm sky embers right on the isle
    if (houseOutdoorFX.addEmitter) {
      houseOutdoorFX.addEmitter('mist', { min: [ISLE.x - 3.2, 6.5, ISLE.z - 7.8], max: [ISLE.x + 0.2, 15.5, ISLE.z - 4.2] }, 46);
      houseOutdoorFX.addEmitter('petals', { min: [ISLE.x - 7.5, ISLE.y - 3, ISLE.z - 7.5], max: [ISLE.x + 7.5, ISLE.y + 8.5, ISLE.z + 7.5] }, 70);
      houseOutdoorFX.addEmitter('embers', { min: [ISLE.x - 6.0, ISLE.y - 1.5, ISLE.z - 6.0], max: [ISLE.x + 6.0, ISLE.y + 6.0, ISLE.z + 6.0] }, 36);
    }
  }

  function buildMeshes(ctx) {
    seedFX();
    const M = ctx.mat;
    const I = M.translate(0, 0, 0);

    // 1. Main tapered floating-rock underside + hanging root spire (local around ISLE origin)
    const rockF = [
      ...rockLathe(0, 0, 0, [
        [7.4, 6.4, 0.0],
        [7.9, 6.8, -0.9],
        [6.6, 5.7, -2.6],
        [4.5, 3.9, -4.8],
        [2.4, 2.1, -6.9],
        [0.8, 0.7, -8.8],
        [0.12, 0.12, -9.8]
      ], 14, 1.3),
      // Secondary jagged underside outcrop (west)
      ...rockLathe(-4.6, -1.2, 1.4, [
        [2.6, 2.3, 0.4], [2.4, 2.1, -1.0], [1.4, 1.2, -3.2], [0.25, 0.25, -5.2]
      ], 9, 4.1),
      // Secondary east crag
      ...rockLathe(4.8, -1.0, -1.1, [
        [2.3, 2.0, 0.3], [2.1, 1.8, -1.1], [1.1, 1.0, -3.0], [0.2, 0.2, -4.6]
      ], 9, 2.7),
    ];

    // 2. Lush verdant island crown meadow & terraced stone lip
    const meadowF = [
      ...rockLathe(0, 0.42, 0, [
        [7.1, 6.1, 0.28], [7.6, 6.5, 0.0], [7.5, 6.4, -0.45]
      ], 14, 1.3),
      ...rockLathe(-4.6, 0.1, 1.4, [[2.3, 2.0, 0.22], [2.5, 2.2, -0.25]], 9, 4.1),
    ];

    // 3. Giant ancient blossom tree trunk & sweeping boughs (west-center of isle)
    const woodF = [
      ...rockLathe(-2.4, 0.6, 0.6, [
        [0.65, 0.65, 4.8], [0.85, 0.85, 2.8], [1.15, 1.15, 0.8], [1.65, 1.55, -0.2]
      ], 10, 0.5),
      // Sweeping limbs reaching out over the sorting house & cliff
      ...boxF(-1.1, 4.4, 0.2, 3.2, 0.55, 0.6),
      ...boxF(-3.8, 4.8, -0.4, 2.6, 0.5, 0.55),
      ...boxF(-2.2, 5.2, 1.9, 0.6, 0.5, 2.6),
      // Sorting house timber posts, balcony, and bridge parapet
      ...boxF(2.7, 1.6, -0.4, 3.8, 0.16, 3.0),
      ...boxF(0.6, 1.15, -1.8, 2.4, 0.14, 0.14),
      ...boxF(4.6, 1.15, -1.8, 0.16, 1.2, 0.16),
      ...boxF(0.8, 1.15, -1.8, 0.16, 1.2, 0.16),
    ];

    // 4. Giant rounded multi-puff cherry blossom canopy (signature silhouette from every camera!)
    const blossomMainF = [
      ...puffFaces(-2.2, 6.6, 0.4, 4.8, 2.8, 4.4, 12, 7),
      ...puffFaces(-5.1, 5.5, -0.3, 2.9, 2.1, 2.8, 10, 6),
      ...puffFaces(0.9, 5.8, 1.2, 3.1, 2.2, 2.8, 10, 6),
      ...puffFaces(-2.5, 5.3, -2.6, 2.6, 1.8, 2.5, 10, 6),
    ];
    const blossomHiF = [
      ...puffFaces(-1.8, 8.2, 0.1, 3.1, 1.9, 2.9, 10, 6),
      ...puffFaces(-4.2, 6.9, 0.9, 2.1, 1.4, 2.0, 9, 5),
      ...puffFaces(0.2, 7.1, -0.9, 2.2, 1.4, 2.1, 9, 5),
    ];

    // 5. Warmly lit Sky Sorting House (plaster walls + terracotta gable roof + copper spire & lantern ring)
    const plasterF = [
      ...boxF(2.7, 1.85, -0.4, 3.3, 2.4, 2.5),
      ...boxF(3.8, 2.6, 0.6, 1.4, 3.4, 1.4), // little bell/dove turret
      // Stone fountain spring basin feeding the cliff waterfall
      ...boxF(-1.4, 0.55, -4.6, 2.8, 0.6, 2.2),
    ];
    const roofF = [
      ...pitchRoof(2.7, 3.05, -0.4, 4.0, 1.75, 3.1),
      ...pitchRoof(3.8, 4.3, 0.6, 1.9, 1.6, 1.9),
    ];
    const copperF = [
      ...boxF(2.7, 4.88, -0.4, 0.14, 0.75, 3.2), // ridge & weathervane mast
      ...boxF(3.8, 6.15, 0.6, 0.12, 0.95, 0.12), // turret spire
      ...boxF(3.8, 6.55, 0.6, 0.9, 0.14, 0.12),  // swallow vane crossbar
      // Hanging brass lantern brackets beneath the floating cliff rim
      ...boxF(-5.8, -0.8, -2.4, 0.22, 1.4, 0.22),
      ...boxF(5.4, -0.8, -2.4, 0.22, 1.4, 0.22),
      ...boxF(0.2, -0.8, -5.8, 0.22, 1.4, 0.22),
    ];

    // 6. Glowing windows & hanging sky-lanterns (separate emissive mesh so they blaze warmly at dusk & night!)
    const glowF = [
      // Sorting house glowing honey-amber windows (north face visible from the house front door!)
      ...boxF(1.95, 1.95, -1.68, 0.72, 0.88, 0.1),
      ...boxF(3.45, 1.95, -1.68, 0.72, 0.88, 0.1),
      ...boxF(2.7, 1.95, 0.88, 0.9, 0.9, 0.1),
      ...boxF(1.02, 1.95, -0.4, 0.1, 0.88, 0.8),
      // Turret belfry warm beacon lantern
      ...boxF(3.8, 3.7, 0.6, 0.75, 0.85, 0.75),
      // Three oversized hanging amber lanterns suspended beneath the floating cliff rim
      ...boxF(-5.8, -1.75, -2.4, 0.65, 0.85, 0.65),
      ...boxF(5.4, -1.75, -2.4, 0.65, 0.85, 0.65),
      ...boxF(0.2, -1.75, -5.8, 0.65, 0.85, 0.65),
    ];

    // 7. Waterfall ribbon: spills from the basin, hugs the rock lip, then thins into the mist.
    const fallF = [];
    const path = [ // [y, z, halfWidth]
      [0.87, -5.0, 0.8], [0.88, -5.75, 0.8], [0.74, -6.15, 0.78], [0.4, -6.45, 0.74],
      [-0.2, -6.6, 0.68], [-1.3, -6.56, 0.62], [-2.6, -6.66, 0.56], [-4.4, -6.62, 0.5],
      [-6.4, -6.48, 0.42], [-8.6, -6.3, 0.32], [-10.6, -6.15, 0.2], [-12.2, -6.05, 0.05]
    ];
    const strand = (k, u) => [-1.4 + u * path[k][2], path[k][0], path[k][1] - 0.12 * (1 - u * u)];
    for (let k = 0; k + 1 < path.length; k++) {
      for (let c = 0; c < 4; c++) {
        const u0 = -1 + c * 0.5, u1 = u0 + 0.5;
        const a = strand(k, u0), b = strand(k, u1), d = strand(k + 1, u1), e = strand(k + 1, u0);
        const out = k < 2 ? [0, 1, 0] : [0, 0, -1];
        fallF.push(qFace(a, b, d, e, out), qFace(a, b, d, e, [-out[0], -out[1], -out[2]]));
      }
    }

    // 8. Small orbiting floating satellite sky-rock mesh (drawn live at 3 orbital positions)
    const shardMesh = ctx.mesh(rockLathe(0, 0, 0, [
      [1.15, 0.95, 0.45], [1.35, 1.1, 0.0], [0.85, 0.72, -1.1], [0.15, 0.12, -2.0]
    ], 8, 2.1));

    return {
      I,
      rockMesh: ctx.mesh(rockF),
      meadowMesh: ctx.mesh(meadowF),
      woodMesh: ctx.mesh(woodF),
      blossomMainMesh: ctx.mesh(blossomMainF),
      blossomHiMesh: ctx.mesh(blossomHiF),
      plasterMesh: ctx.mesh(plasterF),
      roofMesh: ctx.mesh(roofF),
      copperMesh: ctx.mesh(copperF),
      glowMesh: ctx.mesh(glowF),
      fallMesh: ctx.mesh(fallF),
      shardMesh,
      rgb: {
        rock: M.rgb(P.rockMid),
        meadow: M.rgb(P.grass),
        wood: M.rgb(P.timber),
        blossom1: M.rgb(P.blossom1),
        blossom2: M.rgb(P.blossom2),
        plaster: M.rgb(P.plaster),
        roof: M.rgb(P.terracotta),
        copper: M.rgb(P.copper),
        glow: M.rgb(P.candle),
        water: M.rgb(P.water),
      }
    };
  }

  function drawLive(ctx, r) {
    if (!r || !r.rockMesh) return;
    const M = ctx.mat;
    const t = ctx.time || 0;
    const night = ctx.night || 0;
    const rm = ctx.reducedMotion;
    const MAT = typeof houseOutdoorFX !== 'undefined' ? houseOutdoorFX.MAT : null;

    const bob = rm ? 0 : Math.sin(t * 0.42) * 0.42;
    const sway = rm ? 0 : Math.sin(t * 0.26) * 0.018;
    const base = M.chain(M.translate(ISLE.x, ISLE.y + bob, ISLE.z), M.rotZ(sway));

    // Island core body
    if (MAT && ctx.setMat) ctx.setMat(MAT.COBBLE);
    ctx.draw(r.rockMesh, base, r.rgb.rock, null, 0);
    if (MAT && ctx.setMat) ctx.setMat(MAT.GRASS);
    ctx.draw(r.meadowMesh, base, r.rgb.meadow, null, 0);
    if (MAT && ctx.setMat) ctx.setMat(MAT.WOOD);
    ctx.draw(r.woodMesh, base, r.rgb.wood, null, 0);
    if (MAT && ctx.setMat) ctx.setMat(MAT.FOLIAGE);
    // Blossom crown subtly glows with moonlight/lantern uplift at dusk & night so the spectacle never vanishes!
    const crownGlow = 0.06 + 0.16 * night;
    ctx.draw(r.blossomMainMesh, base, r.rgb.blossom1, null, crownGlow);
    ctx.draw(r.blossomHiMesh, base, r.rgb.blossom2, null, crownGlow + 0.06);
    if (MAT && ctx.setMat) ctx.setMat(MAT.PLASTER);
    ctx.draw(r.plasterMesh, base, r.rgb.plaster, null, 0.04 * night);
    if (MAT && ctx.setMat) ctx.setMat(MAT.ROOF);
    ctx.draw(r.roofMesh, base, r.rgb.roof, null, 0);
    if (ctx.setMat) ctx.setMat();
    ctx.draw(r.copperMesh, base, r.rgb.copper, null, 0.08 + 0.18 * night);

    // Warm blazing windows & suspended cliff lanterns
    const winGlow = Math.min(1, 0.35 + 0.65 * night + (rm ? 0 : 0.05 * Math.sin(t * 2.4)));
    ctx.draw(r.glowMesh, base, r.rgb.glow, null, winGlow);

    // Shimmering waterfall ribbon (the `mist` emitter takes over at its tail)
    const fallGlow = 0.24 + 0.30 * night + (rm ? 0 : 0.05 * Math.sin(t * 3.1));
    ctx.draw(r.fallMesh, base, r.rgb.water, null, fallGlow);

    // Two small slowly orbiting satellite sky-rocks
    const shards = [
      { rad: 12.6, yOff: -1.6, sp: 0.09, ph: 0.3, sc: 0.9 },
      { rad: 14.2, yOff: 2.2,  sp: -0.07, ph: 2.4, sc: 0.7 },
    ];
    for (let i = 0; i < shards.length; i++) {
      const s = shards[i];
      const ang = s.ph + (rm ? 0 : t * s.sp);
      const sx = ISLE.x + Math.cos(ang) * s.rad;
      const sz = ISLE.z + Math.sin(ang) * s.rad * 0.78;
      const sy = ISLE.y + s.yOff + (rm ? 0 : Math.sin(t * 0.7 + s.ph) * 0.55);
      ctx.draw(r.shardMesh, M.chain(M.translate(sx, sy, sz), M.rotY(ang), M.scale(s.sc, s.sc, s.sc)), r.rgb.rock, null, 0);
    }
  }

  houseTownZones.registerZone({
    id: 'post-isle',
    ambient: true,
    title: { en: 'Floating Post Isle', zh: '浮空邮岛' },
    bounds: { x0: -25, x1: 25, z0: 55, z1: 95 },
    staticItems: () => [],
    buildMeshes,
    drawLive,
    blocks: () => false,
    elevation: () => null
  });
})();
