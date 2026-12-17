'use strict';
// Classic script. All coordinates and distances are world-space metres.
const houseColliders = (() => {
  const AXES = ['x', 'y', 'z'];
  const KID_OUTER_HALF_WIDTH = .49;
  const BASE_HEIGHT = .45, NEAR_PLANE = .1, NEAR_HIDDEN_ARM = .35;
  // The hall's upstairs side walls stand on the gallery floor: their plinth (base
  // layer) is cut relative to it, like any wall on its own floor (room.js drawStructure).
  const groupFloor = group => (group === 'hall-west2' || group === 'hall-east2' ? 5.4 : 0);
  const CUT_MARGIN = .3, CUT_DELAY = .16;
  const roomIds = {
    '大厅': 'hall', '音乐室': 'music', '日记室': 'diary', '游戏室': 'game',
    '编程室': 'code', '照片厅': 'gallery', '回忆馆': 'memory', '花园': 'garden', '影院': 'cinema', '网络房': 'webroom',
  };
  const idOf = area => {
    const name = typeof area === 'string' ? area : area?.id ?? area?.name;
    return roomIds[name] ?? name;
  };
  const vec = (x, y, z) => ({ x, y, z });
  const pointOnSegment = (a, b, t) => vec(
    a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t,
  );
  const delta = (a, b) => vec(b.x - a.x, b.y - a.y, b.z - a.z);

  // ---------------------------------------------------------------- B3 hall plan
  // 「七色光庭 · 回廊」: the hall's built architecture as plain boxes, in hall space.
  // drawHall() (house.js) draws exactly these parts and buildLayout() collides
  // with exactly these parts, so what is on screen is what the camera avoids.
  //   part: { group, x, y, z, w, h, d, color, glow, rx, ry, rz, tint, proxy, ghost }
  //   rx / ry / rz turn the box; the collider is its axis-aligned bound.
  //   tint 'sky': the plaster takes the hour's light (hall-court.js).
  //   proxy: collider only; the fitting inside it is drawn by hall-court.js.
  //   ghost: drawn only (balusters, rails, LED strips); a proxy panel collides for it.
  // Bays: 花之厅 z -23..-8 (twin stairs, pergola at 10.6), 光之庭 z -8..6 (lantern
  // cupola 8..12.6), 星之厅 z 6..18 (coffers at 10.4), 南门厅 z 18..21 (the glass
  // door and its fanlight). 小屋 2.0 adds a second storey: 2F walls (5..10.8), the
  // 回廊 balcony ring |x| 4.6..7 with bridges at both ends (y 5.4), and two oak
  // flights |x| 2.7..4.5 from z -9.2 (y 0) up to z -18.8 (y 5.4). The 1F walls,
  // arches, plants and the rug lane (|x| < 2.5) are exactly as before.
  const ARCH_ROWS = Object.freeze({ 'hall-portico': -21, 'hall-arch1': -8, 'hall-arch2': 6, 'hall-arch3': 18 });
  // The atrium arches are open in the middle; each side carries a slender name banner.
  const OPEN_ARCHES = Object.freeze(['hall-arch1', 'hall-arch2']);
  const ARCH_BANNER = Object.freeze({ x: 5.0, y: 3.96, w: .44, h: 1.36, d: .07 });
  const LIFT = 3.0, ROOF_LIFT = 5.5, Y2 = 5.4, HALL_TOP = 10.8;
  const LANTERN = Object.freeze({ z0: -8, z1: 6, cz: -1, top: 9.5 + LIFT, apothem: 3.6, base: 5 + LIFT });
  const ENTRY = Object.freeze({ z: 21, half: 2, height: 3.1, fanY: 3.25, fanR: 1.6 });
  const OCULUS = Object.freeze({ cy: ENTRY.fanY, r: ENTRY.fanR, z: 21, fanlight: true });
  const STAIRS = Object.freeze({ x0: 2.7, x1: 4.5, zFoot: -9.2, zTop: -18.8, risers: 30 });
  const UPPER_GROUPS = Object.freeze(['hall-west2', 'hall-east2', 'hall-balc-w', 'hall-balc-e', 'hall-bridge-n',
    'hall-bridge-s', 'hall-rail-w', 'hall-rail-e', 'hall-rail-n', 'hall-rail-s', 'hall-stair-w', 'hall-stair-e']);
  let plan = null;
  function aabb(p) {
    if (p.rx) {
      const c = Math.abs(Math.cos(p.rx)), s = Math.abs(Math.sin(p.rx));
      return { w: p.w, h: c * p.h + s * p.d, d: s * p.h + c * p.d };
    }
    const c = Math.abs(Math.cos(p.ry || p.rz || 0)), s = Math.abs(Math.sin(p.ry || p.rz || 0));
    if (p.ry) return { w: c * p.w + s * p.d, h: p.h, d: s * p.w + c * p.d };
    if (p.rz) return { w: c * p.w + s * p.h, h: s * p.w + c * p.h, d: p.d };
    return { w: p.w, h: p.h, d: p.d };
  }
  // 2F door rows on each side wall: the upstairs wings (live wings when present).
  function upperRows(side) {
    const live = typeof wings !== 'undefined' ? wings : null;
    const rows = live ? live.filter(r => r.side === side && (r.y || 0) > 0).map(r => r.row) : [-17, 12];
    return rows.sort((a, b) => a - b);
  }
  function hallPlan() {
    if (plan) return plan;
    const parts = [];
    const put = (group, x, y, z, w, h, d, color, more) => parts.push({ group, x, y, z, w, h, d, color, glow: 0, ...more });
    const PLASTER = '#fff0d4', TIMBER = '#8a5a34', OAK = '#a8754a', GOLD = '#f3c25a', LAMP = '#ffe2a1',
      BRASS = '#e8bf6a', FLOOR = '#c99a68', LED = '#ffd38a';

    // Three formal bays on the same pilasters: timber plinth and capital, cream
    // plaster shaft and a lamp. Only arch 3 (the entry, under the south bridge) is
    // spanned: soffit 3.42 at the walls, 4.35 over the walkway, gold keystone.
    // Arches 1 and 2 stand in the two-storey atrium and stay open: nothing within
    // |x| < 4.6, so the overhead screen and the skylight are clear from the floor.
    // Each side is a slim upper shaft, a carved oak corbel stepping out under the
    // 2F balcony (brass beads and nose), and a name banner on a brass rod.
    for (const group of ['hall-arch1', 'hall-arch2', 'hall-arch3']) {
      const z = ARCH_ROWS[group];
      for (const s of [-1, 1]) {
        put(group, s * 6.485, .21, z, .67, .42, .68, TIMBER);
        put(group, s * 6.525, 1.6, z, .59, 3.2, .62, PLASTER, { glow: .12 });
        put(group, s * 6.46, 3.31, z, .72, .22, .74, '#9a6a3f');
        put(group, s * 6.13, 2.75, z, .2, .5, .22, TIMBER);
        put(group, s * 5.95, 2.95, z, .26, .4, .26, LAMP, { glow: 1 });
        if (OPEN_ARCHES.includes(group)) {
          put(group, s * 6.64, 4.1, z, .36, 1.36, .44, PLASTER, { glow: .12 });        // upper shaft
          put(group, s * 5.72, 4.89, z, 2.2, .22, .42, OAK);                           // bracket beam, |x| 4.62..6.82
          put(group, s * 5.72, 5.05, z, 2.2, .1, .5, TIMBER, { ghost: true });         // packing up to the balcony
          put(group, s * 4.64, 4.89, z, .04, .26, .46, BRASS, { glow: .35 });          // brass nose
          for (const [x0, y0, h, d] of [[5.5, 4.6, .18, .36], [5.82, 4.38, .22, .34], [6.14, 4.1, .28, .32]]) {
            put(group, s * (x0 + 6.46) / 2, y0 + h / 2, z, 6.46 - x0, h, d, OAK);      // corbel steps
            put(group, s * (x0 + .04), y0 - .02, z, .1, .04, d + .04, BRASS, { glow: .35, ghost: true });
          }
          const B = ARCH_BANNER;
          put(group, s * B.x, B.y + B.h / 2 + .06, z, B.w + .2, .05, .05, BRASS, { glow: .35 });   // rod
          for (const k of [-1, 1]) put(group, s * B.x + k * .18, B.y + B.h / 2 + .115, z, .025, .07, .025, BRASS, { glow: .35, ghost: true });
          put(group, s * B.x, B.y, z, B.w, B.h, B.d, TIMBER);                           // banner board (face: hall-court.js)
          put(group, s * B.x, B.y - B.h / 2 - .03, z, B.w * .5, .06, B.d, BRASS, { glow: .35 });   // foot
          continue;
        }
        put(group, s * 5.86, 4.21, z, 1.92, 1.58, .5, PLASTER, { glow: .12 });
        put(group, s * 3.95, 4.475, z, 1.9, 1.05, .5, PLASTER, { glow: .12 });
        put(group, s * 5.5, 3.38, z, 1.2, .08, .56, OAK);
        put(group, s * 3.95, 3.91, z, 1.9, .08, .56, OAK);
      }
      if (OPEN_ARCHES.includes(group)) continue;
      put(group, 0, 4.675, z, 6, .65, .5, PLASTER, { glow: .12 });
      put(group, 0, 4.31, z, 6, .08, .56, OAK);
      put(group, 0, 4.62, z, .56, .62, .62, GOLD, { glow: .35 });
    }
    // 花之厅 portico: two oak posts behind the plants, a double lintel and knee
    // braces. Vines and blossoms are houseMagic.hall()'s, in the same group.
    for (const s of [-1, 1]) {
      put('hall-portico', s * 6.5, .2, -21, .62, .4, .62, TIMBER);
      put('hall-portico', s * 6.52, 1.95, -21, .5, 3.9, .5, OAK);
      put('hall-portico', s * 5.86, 4.02, -21, 1.05, .16, .22, OAK, { rz: s * Math.PI / 4 });
    }
    put('hall-portico', 0, 4.6, -21, 13.64, .36, .44, OAK);
    put('hall-portico', 0, 4.86, -21, 13.64, .22, .3, '#c08a58');

    const C = LANTERN, ceil = 'hall-ceil', R = ROOF_LIFT;
    // 花之厅 pergola, now at the 10.6 roof line: a plaster frame round an open timber lattice.
    for (const s of [-1, 1]) put(ceil, s * 6.2, 5.1 + R, -15.59, 1.6, .2, 14.82, '#fbe7c6');
    put(ceil, 0, 5.1 + R, -22.3, 10.8, .2, 1.4, '#fbe7c6');
    put(ceil, 0, 5.1 + R, -8.89, 10.8, .2, 1.42, '#fbe7c6');
    for (let k = 1; k < 8; k++) put(ceil, 0, 5.05 + R, -21.6 + 1.5 * k, 11.2, .3, .16, OAK);
    for (const x of [-4.05, -1.35, 1.35, 4.05]) put(ceil, x, 5.12 + R, -15.6, .14, .16, 12.4, '#9a6a3f');
    // 星之厅 + 南门厅: one slab, a coffer grid of beams under the star panels.
    put(ceil, 0, 5.1 + R, 13.59, 14, .2, 14.82, '#fbe7c6');
    for (const z of [9, 12, 15, 18]) put(ceil, 0, 4.88 + R, z, 13.64, .24, .3, '#e9c98f');
    for (const x of [-3.5, 0, 3.5]) put(ceil, x, 4.88 + R, 12.09, .3, .24, 11.82, '#e9c98f');
    for (const s of [-1, 1]) put(ceil, s * 6.67, 4.88 + R, 12.09, .3, .24, 11.82, '#e9c98f');
    // The star chandelier hangs low (y ~7.2) over the 1F floor, seen from both
    // floors; four little star lamps under the coffers. Proxies only.
    put(ceil, 0, 7.2 + .17, 12, 2.4, .92, 2.4, LAMP, { proxy: true });
    put(ceil, 0, (7.83 + 10.26) / 2, 12, .6, 10.26 - 7.83, .6, LAMP, { proxy: true });   // its long chain
    for (const x of [-3.5, 3.5]) for (const z of [9, 15]) put(ceil, x, 4.55 + R, z, .7, .42, .7, LAMP, { proxy: true });

    // 光之庭 lantern, lifted 3 m into a cupola above the roof: clerestory walls
    // 8 .. 12.5 m on the hall walls and over arches 1 and 2, four windows a side and
    // three in each end, a roof with an octagonal skylight (apothem 3.6).
    const lit = { tint: 'sky', glow: .3 }, L = LIFT;
    const winLong = [-5.968, -2.656, .656, 3.968], pierLong = [-7.624, -4.312, -1, 2.312, 5.624];
    const winEnd = [-3.96, 0, 3.96], pierEnd = [-5.94, -1.98, 1.98, 5.94];
    for (const s of [-1, 1]) {
      const x = s * 7;
      put(ceil, x, 5.65 + L, C.cz, .36, 1.3, 14.36, '#fff0d6', lit);
      put(ceil, x, 9.1 + L, C.cz, .36, .8, 14.36, '#fff0d6', lit);
      for (const z of pierLong) put(ceil, x, 7.5 + L, z, .36, 2.4, 1.112, '#fff0d6', lit);
      for (const z of winLong) {
        put(ceil, s * 6.72, 6.35 + L, z, .3, .1, 2.3, OAK);
        put(ceil, x, 7.5 + L, z, .36, 2.4, .1, TIMBER);
      }
      put(ceil, s * 6.74, 5.06 + L, C.cz, .2, .12, 13.64, OAK);
    }
    for (const z of [C.z0, C.z1]) {
      put(ceil, 0, 5.65 + L, z, 13.64, 1.3, .36, '#fff0d6', lit);
      put(ceil, 0, 9.1 + L, z, 13.64, .8, .36, '#fff0d6', lit);
      for (const x of pierEnd) put(ceil, x, 7.5 + L, z, 1.76, 2.4, .36, '#fff0d6', lit);
      for (const x of winEnd) {
        put(ceil, x, 6.35 + L, z + (z < C.cz ? .2 : -.2), 2.3, .1, .3, OAK);
        put(ceil, x, 7.5 + L, z, .1, 2.4, .36, TIMBER);
      }
    }
    const a = C.apothem, edge = 2 * a * Math.tan(Math.PI / 8);
    put(ceil, 0, 9.6 + L, (C.z0 - .18 + C.cz - a) / 2, 14.36, .2, C.cz - a - C.z0 + .18, '#fff6e4', lit);
    put(ceil, 0, 9.6 + L, (C.z1 + .18 + C.cz + a) / 2, 14.36, .2, C.z1 + .18 - C.cz - a, '#fff6e4', lit);
    for (const s of [-1, 1]) put(ceil, s * (7.18 + a) / 2, 9.6 + L, C.cz, 7.18 - a, .2, 2 * a, '#fff6e4', lit);
    // Corners of the octagon: turned slabs sharing the roof's underside (same
    // colour, so the overlap never shows) and a hair below its top.
    const leg = a - edge / 2, mid = a - leg / 4;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      put(ceil, sx * mid, 9.595 + L, C.cz + sz * mid, edge, .19, leg / Math.SQRT2,
        '#fff6e4', { ...lit, ry: Math.PI / 4 * (sx * sz > 0 ? 1 : -1) });
    }
    for (let k = 0; k < 8; k++) {
      const phi = k * Math.PI / 4, r = a + .15;
      put(ceil, r * Math.sin(phi), 9.55 + L, C.cz + r * Math.cos(phi), edge + .1, .5, .3, OAK, { ry: phi });
    }

    // 南门厅: the 1F south wall round a 4 m x 3.1 m doorway (the automatic glass
    // door, entry-door.js) and the half-round fanlight above it, with an oak
    // archivolt, a sunburst of muntins and a gold keystone. 2F: three windows.
    const E = ENTRY, south = 'hall-south', top1 = 5.4;
    for (const s of [-1, 1]) {
      put(south, s * (7 + E.half) / 2, top1 / 2, E.z, 7 - E.half, top1, .36, '#ffeace');
      put(south, s * (E.half + .03), E.height / 2, E.z, .18, E.height, .5, OAK);               // jamb casing
      put(south, s * (E.half + .03), .2, E.z, .24, .4, .56, TIMBER);                            // plinth block
    }
    put(south, 0, E.height + .075, E.z, 2 * E.half + .24, .15, .46, OAK);                      // transom
    const fanTop = E.fanY + E.fanR, strips = 8, step = E.fanR / strips;
    for (let i = 0; i < strips; i++) {
      const y0 = E.fanY + i * step, y1 = y0 + step;
      const e = Math.sqrt(Math.max(0, E.fanR * E.fanR - (y0 - E.fanY) ** 2));
      // A hair taller than the step: neighbouring strips overlap, no sky shows between.
      for (const s of [-1, 1]) put(south, s * (E.half + e) / 2, (y0 + y1) / 2, E.z, E.half - e, step + .01, .35, '#ffeace');
    }
    put(south, 0, (fanTop + top1) / 2, E.z, 2 * E.half, top1 - fanTop, .36, '#ffeace');
    const ring = 12, rIn = E.fanR - .04, rOut = E.fanR + .26;
    for (let j = 0; j < ring; j++) {
      const t = (j + .5) * Math.PI / ring, r = (rIn + rOut) / 2;
      put(south, r * Math.cos(t), E.fanY + r * Math.sin(t), E.z, Math.PI * rOut / ring + .01, rOut - rIn, .48,
        '#9a6438', { rz: t + Math.PI / 2 });
    }
    for (let j = 0; j < 8; j++) {
      const t = (j + .5) * Math.PI / 8, r = .8;
      put(south, r * Math.cos(t), E.fanY + r * Math.sin(t), E.z, Math.PI * r / 8 + .02, .06, .08, OAK, { rz: t + Math.PI / 2, ghost: true });
    }
    for (const t of [Math.PI / 6, Math.PI / 3, 2 * Math.PI / 3, 5 * Math.PI / 6]) {
      const r = (.8 + E.fanR) / 2;
      put(south, r * Math.cos(t), E.fanY + r * Math.sin(t), E.z, E.fanR - .8, .05, .08, OAK, { rz: t, ghost: true });
    }
    put(south, 0, fanTop + .12, E.z, .32, .4, .52, GOLD, { glow: .35 });                       // keystone
    // 2F south wall: a tall French window over the door's little balcony, a window each side.
    const y2a = 5.9, y2b = 8.4;
    put(south, 0, (Y2 + y2a) / 2, E.z, 14, y2a - Y2, .36, '#ffeace');
    put(south, 0, (y2b + HALL_TOP) / 2, E.z, 14, HALL_TOP - y2b, .36, '#ffeace');
    for (const s of [-1, 1]) {
      put(south, s * 6, (y2a + y2b) / 2, E.z, 2, y2b - y2a, .36, '#ffeace');
      put(south, s * 2, (y2a + y2b) / 2, E.z, 2, y2b - y2a, .36, '#ffeace');
      put(south, s * 4, (y2a + 6.4) / 2, E.z, 2, 6.4 - y2a, .36, '#ffeace');
      put(south, s * 4, 6.45, E.z - .2, 2.1, .08, .3, OAK, { ghost: true });                      // inner sill
    }

    // ---- 2F walls on the side and north walls (5 .. 10.8), split round the upstairs doors.
    for (const s of [-1, 1]) {
      const g = s < 0 ? 'hall-west2' : 'hall-east2', x = s * 7;
      put(g, x, (5 + Y2) / 2, -1, .36, Y2 - 5, 44, '#ffeace');                                     // floor band
      let start = -23;
      for (const end of [...upperRows(s).map(row => row - 1.84), 21]) {
        // In the lantern bay the clerestory takes over at 8 m.
        const cuts = [[start, Math.min(end, C.z0 - .18)], [Math.max(start, C.z0 - .18), Math.min(end, C.z1 + .18)],
          [Math.max(start, C.z1 + .18), end]];
        for (const [z0, z1] of cuts) {
          if (z1 - z0 <= 1e-6) continue;
          const lantern = z0 >= C.z0 - .19 && z1 <= C.z1 + .19, top = lantern ? C.base : HALL_TOP;
          put(g, x, (Y2 + top) / 2, (z0 + z1) / 2, .36, top - Y2, z1 - z0, '#ffeace');
          put(g, s * 6.79, Y2 + .17, (z0 + z1) / 2, .1, .34, z1 - z0, '#895737');               // skirting
          if (!lantern) put(g, s * 6.77, HALL_TOP - .16, (z0 + z1) / 2, .14, .3, z1 - z0, '#ae774c');  // cornice
        }
        start = end + 3.68;
      }
      // Warm wall sconces along the gallery, clear of the upstairs doors.
      for (const z of [-21.2, -12.4, -4.8, 2.8, 8.6, 16.4]) {
        put(g, s * 6.78, 7.3, z, .08, .36, .18, BRASS, { glow: .35, ghost: true });
        put(g, s * 6.68, 7.42, z, .16, .26, .16, LAMP, { glow: 1, ghost: true });
      }
    }
    put('hall-north', 0, (5 + HALL_TOP) / 2, -23, 14, HALL_TOP - 5, .36, '#fce0b9');
    put('hall-north', 0, Y2 + .17, -22.78, 13.64, .34, .1, '#895737', { ghost: true });
    for (const s of [-1, 1]) put('hall-north', s * 3.6, 7.6, -22.8, .9, 1.4, .06, '#ffe7b8', { glow: .55, ghost: true });

    // ---- 回廊: the balcony ring, its bridges, oak and brass balustrades.
    const slab = (g, x0, x1, z0, z1) => {
      put(g, (x0 + x1) / 2, Y2 - .15, (z0 + z1) / 2, x1 - x0, .3, z1 - z0, FLOOR);
    };
    const rail = (g, x0, z0, x1, z1) => {
      // Collider: one see-through panel. Drawn: posts, top and bottom rails, balusters.
      const len = Math.hypot(x1 - x0, z1 - z0), alongX = Math.abs(x1 - x0) > Math.abs(z1 - z0);
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, W = alongX ? len : .1, D = alongX ? .1 : len;
      put(g, cx, Y2 + .55, cz, W, 1.1, D, OAK, { proxy: true });
      put(g, cx, Y2 + 1.06, cz, alongX ? len : .12, .08, alongX ? .12 : len, OAK, { ghost: true });
      put(g, cx, Y2 + 1.11, cz, alongX ? len : .05, .02, alongX ? .05 : len, BRASS, { glow: .3, ghost: true });
      put(g, cx, Y2 + .1, cz, alongX ? len : .1, .08, alongX ? .1 : len, OAK, { ghost: true });
      const n = Math.max(1, Math.round(len / .3));
      for (let i = 0; i <= n; i++) {
        const x = x0 + (x1 - x0) * i / n, z = z0 + (z1 - z0) * i / n, post = i % 4 === 0;
        put(g, x, Y2 + .55, z, post ? .12 : .04, post ? 1.1 : .92, post ? .12 : .04, post ? OAK : TIMBER, { ghost: true });
        if (post) put(g, x, Y2 + 1.14, z, .14, .05, .14, BRASS, { glow: .35, ghost: true });
      }
    };
    for (const s of [-1, 1]) {
      const g = s < 0 ? 'hall-balc-w' : 'hall-balc-e', rg = s < 0 ? 'hall-rail-w' : 'hall-rail-e', x0 = s * 4.6, x1 = s * 6.82;
      slab(g, Math.min(x0, x1), Math.max(x0, x1), STAIRS.zTop, 18);
      put(g, s * 4.55, Y2 - .2, (STAIRS.zTop + 18) / 2, .1, .5, 18 - STAIRS.zTop, OAK);                // fascia
      put(g, s * 4.53, Y2 - .45, (STAIRS.zTop + 18) / 2, .04, .02, 18 - STAIRS.zTop, LED, { glow: 1, ghost: true });
      rail(rg, s * 4.66, STAIRS.zTop + .06, s * 4.66, 17.94);
      // Timber corbels under the balcony, clear of arches and door boards.
      for (const z of [-15, -11.5, -4.5, 3, 8.5, 15.5]) put(g, s * 6.55, 4.75, z, .5, .5, .24, TIMBER, { ghost: true });
    }
    slab('hall-bridge-n', -6.82, 6.82, -22.82, STAIRS.zTop);
    put('hall-bridge-n', 0, Y2 - .2, STAIRS.zTop + .05, 9.2, .5, .1, OAK);
    for (const [xa, xb] of [[-STAIRS.x0, STAIRS.x0]]) rail('hall-rail-n', xa, STAIRS.zTop + .06, xb, STAIRS.zTop + .06);
    for (const s of [-1, 1]) rail('hall-rail-n', s * 4.6, STAIRS.zTop + .06, s * 4.66, STAIRS.zTop + .06);
    slab('hall-bridge-s', -6.82, 6.82, 18, 20.82);
    put('hall-bridge-s', 0, Y2 - .2, 17.95, 9.2, .5, .1, OAK);
    put('hall-bridge-s', 0, Y2 - .45, 17.93, 9.1, .02, .04, LED, { glow: 1, ghost: true });
    rail('hall-rail-s', -4.6, 17.94, 4.6, 17.94);

    // ---- twin grand oak staircases (花之厅): 30 risers of .18 on .32 treads.
    // Solid stepped mass, an oak tread with a warm LED under each nosing, sloping
    // stringers and handrails, newel posts with brass caps, bookshelves set into
    // the inner face under the high end. Coarse proxies collide; the steps draw.
    const N = STAIRS.risers, run = (STAIRS.zFoot - STAIRS.zTop) / N, rise = Y2 / N;
    const slope = Math.atan2(Y2, STAIRS.zFoot - STAIRS.zTop), len = Math.hypot(Y2, STAIRS.zFoot - STAIRS.zTop);
    for (const s of [-1, 1]) {
      const g = s < 0 ? 'hall-stair-w' : 'hall-stair-e', cx = s * (STAIRS.x0 + STAIRS.x1) / 2;
      const w = STAIRS.x1 - STAIRS.x0;
      for (let i = 0; i < N; i++) {
        const top = (i + .5) * rise, z = STAIRS.zFoot - (i + .5) * run;
        put(g, cx, (top - .05) / 2, z, w - .12, top - .05, run + .001, '#f3dfc0', { ghost: true });
        put(g, cx, top - .025, z - .015, w - .08, .05, run + .03, OAK, { ghost: true });
        put(g, cx, top - .07, z + run / 2 + .004, w - .3, .015, .012, LED, { glow: 1, ghost: true });
      }
      for (let k = 0; k < 5; k++) {
        const z0 = STAIRS.zFoot - k * 6 * run, z1 = z0 - 6 * run, top = (k * 6 + 6) * rise;
        put(g, cx, top / 2, (z0 + z1) / 2, w, top, z1 < z0 ? z0 - z1 : z1 - z0, '#f3dfc0', { proxy: true });
      }
      for (const xs of [STAIRS.x0, STAIRS.x1]) {
        const x = s * xs, mz = (STAIRS.zFoot + STAIRS.zTop) / 2, my = Y2 / 2;
        put(g, x, my - .1, mz, .07, .3, len, TIMBER, { rx: slope, ghost: true });                        // stringer
        put(g, x, my + 1.0, mz, .08, .07, len, OAK, { rx: slope, ghost: true });                          // handrail
        put(g, x, my + 1.05, mz, .03, .02, len, BRASS, { rx: slope, glow: .3, ghost: true });
        for (let i = 1; i < N; i += 2) {
          const z = STAIRS.zFoot - (i + .5) * run, y = (i + .5) * rise;
          put(g, x, y + .5, z, .035, 1.0, .035, TIMBER, { ghost: true });
        }
        put(g, x, .6, STAIRS.zFoot + .05, .16, 1.2, .16, OAK, { ghost: true });                           // newel posts
        put(g, x, 1.23, STAIRS.zFoot + .05, .2, .08, .2, BRASS, { glow: .35, ghost: true });
        put(g, x, Y2 + .6, STAIRS.zTop - .05, .14, 1.2, .14, OAK, { ghost: true });
      }
      // Under-stair bookshelves on the inner face (high end) and the reading nook.
      const fx = s * (STAIRS.x0 - .03);
      for (const y of [.5, 1.2, 1.9, 2.6]) {
        const z0 = STAIRS.zFoot - (y + .55) / rise * run, z1 = STAIRS.zTop + .4;
        if (z0 <= z1) continue;
        put(g, fx, y, (z0 + z1) / 2, .06, .04, z0 - z1, OAK, { ghost: true });
        const books = Math.floor((z0 - z1) / .16);
        for (let b = 0; b < books; b++) put(g, fx + s * .03, y + .16, z1 + .08 + b * .16, .06, .26 + .06 * (b % 3), .1,
          ['#c34339', '#4094ac', '#e0b45a', '#7d5aa6', '#56713d', '#f0e2c8'][(b + Math.round(y * 3)) % 6], { ghost: true });
      }
    }
    // The nook between each flight and the wall, under the balcony: a cushioned
    // window seat for 团子 with a warm lamp. Inside the walk-blocked stair block.
    for (const s of [-1, 1]) {
      const g = s < 0 ? 'hall-stair-w' : 'hall-stair-e';
      put(g, s * 5.75, .25, -14, 1.3, .5, 4.6, OAK);
      put(g, s * 5.75, .56, -14, 1.2, .14, 4.4, '#d96b5a', { ghost: true });
      for (const z of [-15.6, -14, -12.4]) put(g, s * 6.35, .95, z, .3, .6, 1.1, '#f3bf8e', { ghost: true });
      put(g, s * 5.2, 1.4, -11.4, .3, .3, .3, LAMP, { glow: 1, ghost: true });
      put(g, s * 5.2, .7, -11.4, .06, 1.1, .06, BRASS, { glow: .3, ghost: true });
    }

    for (const p of parts) { p.box = Object.freeze(aabb(p)); Object.freeze(p); }
    const byGroup = {};
    for (const p of parts) (byGroup[p.group] ||= []).push(p);
    for (const g of Object.keys(byGroup)) Object.freeze(byGroup[g]);
    plan = Object.freeze({ parts: Object.freeze(parts), byGroup: Object.freeze(byGroup),
      arches: ARCH_ROWS, openArches: OPEN_ARCHES, banner: ARCH_BANNER, lantern: LANTERN, oculus: OCULUS, entry: ENTRY, stairs: STAIRS,
      upperGroups: UPPER_GROUPS, Y2, HALL_TOP, LIFT, ROOF_LIFT });
    return plan;
  }

  // The vm fallback is the shipped layout. Browser callers can use live dimensions.
  function buildLayout(opts = {}) {
    const w = opts.gameHalfWidth ?? (typeof WALL !== 'undefined' ? WALL : 13.2);
    const back = opts.gameBack ?? (typeof BACK !== 'undefined' ? BACK : -11);
    const front = opts.frontZ ?? (typeof FRONT_Z !== 'undefined' ? FRONT_Z : 6);
    const gz = opts.galleryBack ?? (typeof GZ !== 'undefined' ? GZ : -5);
    const galleryWidth = opts.galleryWidth ??
      (typeof galleryEnd === 'function' ? galleryEnd() - WALL : 16);
    const decor = opts.gameDecor ?? true;
    // 小屋 2.0: 1F wings at y 0, upstairs wings at y 5.4; 影院 / 网络房 are real
    // 1F annex wings behind real doors (their interiors are mediaRooms').
    const source = opts.wings ?? (typeof wings !== 'undefined' ? wings : [
      { name: '音乐室', side: -1, row: -17, y: Y2 }, { name: '日记室', side: 1, row: -17, y: Y2 },
      { name: '游戏室', side: -1, row: 0, y: 0 }, { name: '网络房', side: 1, row: 0, y: 0, annex: true },
      { name: '影院', side: -1, row: 12, y: 0, annex: true }, { name: '照片厅', side: 1, row: 12, y: 0 },
      { name: '回忆馆', side: -1, row: 12, y: Y2 }, { name: '编程室', side: 1, row: 12, y: Y2 },
      { name: '花园', side: 0, row: -23, y: 0 },
    ]);
    const areas = [{ id: 'hall', name: '大厅', x: 0, y: 0, z: 0,
      bounds: { minX: -7.4, maxX: 7.4, minZ: -22, maxZ: 22 } }];
    const portals = source.map(r => {
      const room = idOf(r);
      // The game/gallery origins depend on WALL. Their portal planes stay put.
      const x = room === 'game' ? -7 - w : room === 'gallery' ? 7 - w : r.x ?? r.side * 19;
      const z = r.z ?? (r.side ? r.row : -29), y = r.y || 0;
      areas.push({ id: room, name: r.name, x, y, z, side: r.side, annex: !!r.annex });
      return { id: room, side: r.side, row: r.row, x: r.side * 7, y,
        z: r.side ? r.row : -23, halfOpening: 1.6, openingHeight: 3.9, annex: !!r.annex };
    });
    const boxes = [];
    // Area-local box; the area's floor height (area.y) lifts it into the world.
    // Layers are cut relative to that floor, so an upstairs room cuts like any other.
    function add(area, group, kind, x, y, z, width, height, depth) {
      const ox = area.x + x, oz = area.z + z, oy = area.y || 0;
      const low = y - height / 2, high = y + height / 2, f = area === areas[0] ? groupFloor(group) : 0;
      for (const [layer, from, to] of [['base', low, f + BASE_HEIGHT],
        ['upper', f + BASE_HEIGHT, f + 5], ['high', f + 5, Infinity]]) {
        const lo = Math.max(low, from), hi = Math.min(high, to);
        if (hi - lo <= 1e-10) continue;
        boxes.push({ area: area.id, group, kind, layer,
          cuttable: kind === 'structure' && layer !== 'base',
          min: vec(ox - width / 2, lo + oy, oz - depth / 2),
          max: vec(ox + width / 2, hi + oy, oz + depth / 2) });
      }
    }
    const structure = (a, suffix, ...dims) => add(a, a.id + '-' + suffix, 'structure', ...dims);
    const furniture = (a, ...dims) => add(a, 'furniture', 'furniture', ...dims);
    // Furniture that hangs on a wall goes away with that wall's cut-away group.
    const mounted = (a, suffix, ...dims) => {
      const first = boxes.length;
      furniture(a, ...dims);
      for (const b of boxes.slice(first)) b.mount = a.id + '-' + suffix;
    };
    const floor = (a, x0, x1, z0, z1) => add(a, a.id + '-floor', 'floor',
      (x0 + x1) / 2, -.1, (z0 + z1) / 2, x1 - x0, .2, z1 - z0);
    const ceiling = (a, x0, x1, z0, z1) => structure(a, 'ceil',
      (x0 + x1) / 2, 5.1, (z0 + z1) / 2, x1 - x0, .2, z1 - z0);

    const hallArea = areas[0];
    floor(hallArea, -7, 7, -23, 21);
    // Ceilings, lantern, arches, the south wall, 2F walls, balconies and stairs:
    // the hall plan. Ghost parts (balusters, rails, LEDs) collide through their proxies.
    for (const p of hallPlan().parts) {
      if (p.ghost) continue;
      const first = boxes.length;
      add(hallArea, p.group, 'structure', p.x, p.y, p.z, p.box.w, p.box.h, p.box.d);
      // Proxies collide for parts that are drawn finer (or turned): never drawn themselves.
      if (p.proxy) for (const b of boxes.slice(first)) b.proxy = true;
    }
    for (const side of [-1, 1]) {
      const suffix = side < 0 ? 'west' : 'east';
      let start = -23;
      const rows = portals.filter(p => p.side === side && !p.y).map(p => p.row).sort((a, b) => a - b);
      for (const end of [...rows.map(row => row - 1.84), 21]) {
        const z = (start + end) / 2, depth = end - start;
        structure(hallArea, suffix, side * 7, 2.5, z, .36, 5, depth);
        structure(hallArea, suffix, side * 6.79, .19, z, .1, .38, depth);
        structure(hallArea, suffix, side * 6.79, 4.84, z, .14, .32, depth);
        start = end + 3.68;
      }
      structure(hallArea, 'north', side * 4.42, 2.5, -23, 5.16, 5, .36);
      for (const z of [-21, -8, 6, 18]) {
        const x = side * 5.6;
        furniture(hallArea, x, .43, z, .85, .86, .85);
        furniture(hallArea, x, .84, z, .98, .14, .98);
        for (let j = 0; j < 4; j++) furniture(hallArea,
          x + .25 * Math.sin(j * 2), 1.25 + j * .24, z + .24 * Math.cos(j * 2), .73, .72, .72);
      }
    }

    for (const p of portals) {
      const suffix = p.side < 0 ? 'west' : p.side > 0 ? 'east' : 'north';
      // `door` marks a doorway's own pieces, so picking never lets a door hide itself.
      const doorSuffix = p.y ? suffix + '2' : suffix;
      const part = (u, y, v, width, height, depth) => {
        const first = boxes.length;
        add(hallArea, 'hall-' + doorSuffix, 'structure',
          p.x + (p.side ? p.side * v : u), y + p.y, p.z + (p.side ? u : -v),
          p.side ? depth : width, height, p.side ? width : depth);
        for (const b of boxes.slice(first)) b.door = p.id;
      };
      for (const u of [-1.72, 1.72]) part(u, 2, 0, .24, 4, .54);
      part(0, 4.03, 0, 3.68, .22, .55);
      part(0, 4.56, 0, 3.68, .88, .36);
      part(0, .015, 0, 3.2, .03, .56);

      // Live door poses: two leaves slide apart along the wall line, clipped at the
      // jambs (|u| <= 1.60) as drawn by entrance(). A changing pose requires a rebuild.
      const angle = opts.doorAngles?.[p.id] ?? source.find(r => idOf(r) === p.id)?.angle ?? 0;
      const open = Math.max(0, Math.min(1, angle / (Math.PI / 2)));
      const gap = open * open * (3 - 2 * open), slide = gap * 1.52;
      const visW = Math.max(0, 1.60 - slide);
      if (visW > .04) for (const s of [-1, 1]) part(s * (slide + visW / 2), 1.93, 0, visW, 3.86, .13);
    }

    const media = typeof mediaRooms !== 'undefined' ? mediaRooms : null;
    for (const a of areas.slice(1)) {
      if (a.annex) {
        // A real-door annex: the media room's own shell (its hall-side wall split
        // round the door) and its furniture, plus the cinema's dim entrance corridor.
        const shell = media?.shellFor ? media.shellFor(a.name) : media?.shell ?? [];
        for (const [side, ...dims] of shell) {
          if (side === 'floor') floor(a, -12, 12, -6, 6);
          else structure(a, side, ...dims);
        }
        for (const dims of media?.engine(a.name)?.obstacles ?? []) furniture(a, ...dims);
        for (const [suffix, ...dims] of media?.extraWalls?.(a.name) ?? []) structure(a, suffix, ...dims);
        continue;
      }
      if (a.id === 'game') {
        floor(a, -w, w, back, front);
        structure(a, 'north', decor ? -.1 : 0, 2.5, back - .2, decor ? 2 * w + .2 : 2 * w - .4, 5, .4);
        structure(a, 'west', -w, 2.5, (back + front) / 2, .4, 5, front - back);
        structure(a, 'south', 0, 2.5, front, 2 * w, 5, .24);
        ceiling(a, -w, w, back, front);
        // Hanging star lamps (gameroom-decor.js LAMPS): y 4.09 up to the roof, wide
        // enough for the swaying cube (.13 * sqrt 3). They go with the ceiling.
        if (decor) for (const x of [-8, 0, 8]) for (const z of [-6, 1.5]) {
          structure(a, 'ceil', x, 4.545, z, .46, .91, .46);
        }
        const machinesLive = opts.machines ?? (typeof machines !== 'undefined' ? machines : [
          ...[-8, -4, 0, 4, 8].map(x => ({ x, z: -3.5 })),
          ...[-4, 0, 4].map(x => ({ x, z: -8.5 })),
        ]);
        for (const { x, z } of machinesLive) {
          furniture(a, x, .55, z, 1.8, 1.1, 1.2);
          furniture(a, x, 1.75, z - .15, 1.8, 1.3, .9);
          furniture(a, x, 1.12, z + .55, 1.8, .12, .5);
          furniture(a, x, 2.75, z - .15, 2.1, .7, 1);
        }
        if (decor) {
          furniture(a, -w + 2, .59, back + 1.9, 1.94, 1.18, 1.6);
          furniture(a, -w + 3.65, .67, back + .85, .58, 1.34, .58);
        }
        continue;
      }
      if (a.id === 'gallery') {
        const end = w + galleryWidth, x = (w + end) / 2, z = (gz + front) / 2;
        floor(a, w, end, gz, front);
        structure(a, 'north', x, 2.5, gz - .2, galleryWidth, 5, .4);
        structure(a, 'north', x, .45, gz + .03, galleryWidth, .9, .06);
        structure(a, 'east', end + .2, 2.5, z, .4, 5, front - gz);
        structure(a, 'south', x, 2.5, front + .2, galleryWidth, 5, .4);
        if (opts.galleryAlbum ?? (typeof inRoom === 'function' && inRoom())) {
          structure(a, 'west', w - .2, 2.5, z, .4, 5, front - gz);
        }
        ceiling(a, w, end, gz, front);
        for (const plantX of [w + .9, end - .8]) furniture(a, plantX, .9, 4.6, .9, 1.8, .9);
        const exhibits = opts.galleryItems ?? (typeof items !== 'undefined' ? items : []);
        for (const item of exhibits) {
          const { x, type } = item;
          if (type === 'door') mounted(a, 'north', x, 1.7, gz + .14, 2.6, 3.4, .26);
          else if (type === 'photo' && item.w > 0 && item.h > 0) {
            const width = Math.min(3, 2.3 * item.w / item.h);
            mounted(a, 'north', x, 2.05, gz + .08, width + .36, width * item.h / item.w + .36, .12);
          } else if (type === 'story') mounted(a, 'north', a, x, 2.1, gz + .1, 3.1, 3.1, .1);
          else if (type === 'easel') {
            furniture(a, x, 1.55, gz + 1.1, 1.35, 1.35, .1);
            for (const dx of [-.45, .45]) furniture(a, x + dx, .6, gz + 1.1, .1, 1.2, .1);
          }
        }
        continue;
      }
      floor(a, -12, 12, -6, 6);
      structure(a, 'north', 0, 2.7, -5.3, 24, 5.4, .4);
      for (const side of [-1, 1]) {
        if (side !== -a.side) structure(a, side < 0 ? 'west' : 'east', side * 12, 2.5, 0, .25, 5, 12);
      }
      if (a.id === 'garden') {
        for (const x of [-2.35, 2.35]) structure(a, 'arch', x, 2.25, -4.4, .18, 4.5, .18);
        for (const [y, width, h, depth] of [[4.55, 4.9, .18, .22], [4.78, 3.4, .16, .2], [4.98, 1.8, .14, .18]]) {
          structure(a, 'arch', 0, y, -4.4, width, h, depth);
        }
        furniture(a, 0, 1.11, -2.85, 3.6, .38, 1.45);
        for (const x of [-1.45, 1.45]) for (const z of [-3.35, -2.25]) {
          furniture(a, x, .5, z, .16, 1, .16);
        }
        for (const x of [-6.6, 6.6]) {
          furniture(a, x, 1.45, -4.05, .46, 2.9, .46);
          furniture(a, x, 3.3, -4.05, 3.22, 1.5, 1.7);
          furniture(a, x - .2, 4.2, -4, 2.47, 1, 1.4);
          furniture(a, x + .5, 4.85, -4.05, 1.51, .6, 1.1);
        }
        for (let k = 0; k < 10; k++) {
          const h = .95 + .1 * ((k * 7) % 3), x = -10.8 + k * 2.4;
          furniture(a, x, h / 2, -4.72, 2.25, h, .75);
          furniture(a, x, h + .08, -4.72, 1.9, .18, .6);
        }
        furniture(a, 9.2, .7, -3.3, 1, 1.4, 1);
        furniture(a, 9.2, 1.62, -3.3, 2.1, .5, 1.9);
        furniture(a, 9.2, 1.98, -3.3, 1.4, .3, 1.3);
        for (const x of [-10.7, 10.7]) furniture(a, x, .1, 1.2, 1.1, .2, 6.8);
        continue;
      }
      structure(a, 'south', 0, 2.5, 6, 24, 5, .24);
      ceiling(a, -12, 12, -6, 6);
      if (a.id !== 'memory') for (const x of [-7, 7]) furniture(a, x, .65, -4.68, 4.4, 1.3, .7);
      if (a.id === 'memory') {
        structure(a, 'north', 0, 2.52, -5.06, 23.96, 5.04, .12);
        structure(a, 'north', 0, .52, -4.95, 23.96, 1.04, .15);
        for (const x of [-8.6, -4.3, 0, 4.3, 8.6]) {
          mounted(a, 'north', x, 2.92, -4.88, 3.88, 3.06, .22);
        }
        for (const x of [-1.42, 1.42]) furniture(a, x, .48, -2.8, .24, .96, 1.08);
        furniture(a, 0, .95, -2.8, 3.52, .17, 1.4);
      }
      if (a.id === 'diary') {
        furniture(a, -6.5, .49, -2.65, 1.54, .4, 1.55);
        furniture(a, -6.5, 1.19, -3.23, 1.72, 1.48, .45);
        for (const x of [-7.39, -5.61]) furniture(a, x, .74, -2.65, .37, .85, 1.56);
        furniture(a, -8.1, 2.5, -2.65, .9, .87, .9);
        furniture(a, 0, 1, -2.8, 3.5, .18, 1.4);
        furniture(a, 0, 1.75, -3, 2, 1.3, .15);
        for (const x of [-1.4, 1.4]) furniture(a, x, .5, -2.8, .22, 1, 1);
      }
      if (a.id === 'music') {
        furniture(a, 0, 1.31, -4, 3.8, 2.62, 1);
        furniture(a, 0, 1.25, -3.13, 3.8, .38, .88);
        furniture(a, 0, .565, -2.19, 1.8, .24, .6);
      }
      if (a.id === 'code') {
        furniture(a, 0, 1, -2.84, 3.64, .06, 1.46);
        furniture(a, 0, .76, -3.5, 3.4, .4, .03);
        for (const x of [-1.72, 1.72]) for (const z of [-2.2, -3.48]) {
          furniture(a, x, .485, z, .08, .97, .08);
        }
        for (const x of [-.78, .78]) furniture(a, x, 1.58, -3.25, 1.46, .95, .06);
      }
    }
    // Media rooms that are not wings of this layout (a custom opts.wings) keep
    // their own stand-alone shells at their area origin.
    if (media) for (const area of Object.values(media.areas)) {
      if (areas.some(a => a.id === area.id)) continue;
      areas.push({ ...area });
      for (const [side, ...dims] of media.shellFor ? media.shellFor(area.name) : media.shell) {
        if (side === 'floor') floor(area, -12, 12, -6, 6);
        else structure(area, side, ...dims);
      }
      for (const dims of media.engine(area.name)?.obstacles ?? []) furniture(area, ...dims);
    }
    // Additional area-local silhouette proxies for dynamic props.
    for (const [area, ...dims] of opts.furniture ?? []) furniture(areas.find(a => a.id === area), ...dims);

    for (const b of boxes) {
      Object.freeze(b.min);
      Object.freeze(b.max);
      Object.freeze(b);
    }
    for (const area of areas) {
      if (area.bounds) Object.freeze(area.bounds);
      Object.freeze(area);
    }
    return Object.freeze({ boxes: Object.freeze(boxes), areas: Object.freeze(areas),
      portals: Object.freeze(portals.map(Object.freeze)) });
  }

  // Slab interval on a forward ray. Direction need not have unit length.
  function rayBox(origin, dir, box, padding = 0) {
    let tMin = 0, tMax = Infinity;
    for (const axis of AXES) {
      const start = origin[axis], d = dir[axis];
      const lo = box.min[axis] - padding, hi = box.max[axis] + padding;
      if (d === 0) {
        if (start < lo || start > hi) return null;
        continue;
      }
      const a = (lo - start) / d, b = (hi - start) / d;
      tMin = Math.max(tMin, Math.min(a, b));
      tMax = Math.min(tMax, Math.max(a, b));
      if (tMax < tMin) return null;
    }
    return { tMin, tMax };
  }

  function segmentHitsBox(a, b, box) {
    const hit = rayBox(a, delta(a, b), box);
    return hit && hit.tMin <= 1 ? hit.tMin : null;
  }

  // y: the ground under the kid (world). 0 on the old single floor.
  function kidSamples(x, z, face, bob = 0, y = 0) {
    const c = Math.cos(face), s = Math.sin(face), g = Number.isFinite(y) ? y : 0;
    // Face sample is on the centre line between the eyes, on the face plane.
    return [vec(x, 1.91 + bob + g, z), vec(x + .26 * s, 1.54 + g, z + .26 * c), vec(x, 1 + g, z),
      vec(x - .39 * c, 1.18 + g, z + .39 * s), vec(x + .39 * c, 1.18 + g, z - .39 * s)];
  }

  function activeAreaAt(layout, kid, area) {
    const explicit = idOf(area);
    if (explicit) return explicit;
    for (const p of layout.portals) {
      if (p.side ? (kid.x - p.x) * p.side > 0 && Math.abs(kid.z - p.z) < 6
        : kid.z < p.z && Math.abs(kid.x) <= 12) return p.id;
    }
    return 'hall';
  }

  // Keep the hall and plausible adjacent rooms. The annexes (影院, 网络房) share
  // only the hall, through their real doors. Rooms stacked on different floors
  // (影院 under 回忆馆, 照片厅 under 编程室) never share a frame.
  const FLOOR_OF = { music: 1, diary: 1, memory: 1, code: 1 };
  function areaVisible(area, activeArea) {
    const annex = id => id === 'cinema' || id === 'webroom';
    if (area === activeArea) return true;
    if (annex(area) || annex(activeArea)) return area === 'hall' || activeArea === 'hall';
    if (area !== 'hall' && activeArea !== 'hall' && (FLOOR_OF[area] || 0) !== (FLOOR_OF[activeArea] || 0)) return false;
    return !(activeArea === 'game' && area === 'music' || activeArea === 'music' && area === 'game');
  }

  function isVisible(box, hiddenGroups, activeArea) {
    // A mounted piece keeps only its base layer, like the wall it hangs on.
    const group = box.cuttable ? box.group : box.layer !== 'base' ? box.mount : undefined;
    return areaVisible(box.area, activeArea) && !(group && (hiddenGroups?.has
      ? hiddenGroups.has(group) : hiddenGroups?.includes(group)));
  }

  // Conservative radius from the eye to the furthest near-plane corner.
  function nearPlaneRadius(near = NEAR_PLANE, fov = .94, aspect = 1280 / 850) {
    const half = Math.tan(fov / 2);
    return near * Math.hypot(1, half, half * aspect);
  }

  function checkFurnitureOcclusion(camPos, samples, state = {}) {
    const layout = state.layout ?? buildLayout();
    const area = idOf(state.activeArea ?? state.area);
    return layout.boxes.some(b => b.kind === 'furniture' && isVisible(b, state.hiddenGroups, area) &&
      samples.some(sample => segmentHitsBox(camPos, sample, b) !== null));
  }

  function solveCutaway(camPos, targetPos, kidPos, state = {}) {
    const layout = state.layout ?? buildLayout();
    const activeArea = activeAreaAt(layout, kidPos, state.activeArea ?? state.area);
    const samples = state.samples ?? kidSamples(kidPos.x, kidPos.z, kidPos.face ?? 0, kidPos.bob, kidPos.y);
    const hiddenGroups = new Set(), clearTime = new Map(), expanded = new Set();
    const previous = state.previous;
    const radius = nearPlaneRadius(state.near, state.fov, state.aspect);
    const arm = Math.hypot(camPos.x - targetPos.x, camPos.y - targetPos.y, camPos.z - targetPos.z);
    const nearHidden = !state.firstPerson && arm <= NEAR_HIDDEN_ARM;
    if (!state.firstPerson) {
      const rays = [targetPos, ...samples].map(p => delta(camPos, p));
      const intersects = (b, padding) => rays.some(dir => {
        const hit = rayBox(camPos, dir, b, padding);
        return hit && hit.tMin <= 1;
      });
      for (const b of layout.boxes) {
        if (!b.cuttable || !areaVisible(b.area, activeArea) || hiddenGroups.has(b.group)) continue;
        if (intersects(b, radius)) hiddenGroups.add(b.group);
        else if (previous?.hiddenGroups.has(b.group) && !expanded.has(b.group) &&
          intersects(b, radius + CUT_MARGIN)) expanded.add(b.group);
      }
      for (const group of previous?.hiddenGroups ?? []) {
        const elapsed = hiddenGroups.has(group) || expanded.has(group) ? 0
          : (previous.clearTime.get(group) ?? 0) + Math.max(0, state.dt ?? 0);
        if (elapsed < CUT_DELAY) {
          hiddenGroups.add(group);
          clearTime.set(group, elapsed);
        }
      }
    }
    return { hiddenGroups, clearTime, nearHidden, activeArea, samples,
      furnitureOccluded: !state.firstPerson && checkFurnitureOcclusion(camPos, samples, { layout, activeArea, hiddenGroups }) };
  }

  // camDir points from pivot toward camera. A padded AABB reserves the full
  // clip footprint even on oblique approaches. A pivot already inside gives 0.
  function solveSpringArm(targetPos, camDir, desiredArm, hiddenGroups, opts = {}) {
    const layout = opts.layout ?? buildLayout();
    const activeArea = idOf(opts.activeArea ?? opts.area) ?? activeAreaAt(layout, targetPos);
    const length = Math.hypot(camDir.x, camDir.y, camDir.z);
    if (length === 0 || desiredArm <= 0) return 0;
    const dir = vec(camDir.x / length, camDir.y / length, camDir.z / length);
    const padding = nearPlaneRadius(opts.near, opts.fov, opts.aspect);
    const margin = Math.max(opts.near ?? NEAR_PLANE, opts.margin ?? 0);
    let tHit = Infinity;
    for (const b of layout.boxes) {
      if (b.kind === 'furniture' || !isVisible(b, hiddenGroups, activeArea)) continue;
      const hit = rayBox(targetPos, dir, b, padding);
      if (hit) tHit = Math.min(tHit, hit.tMin);
    }
    return Math.min(desiredArm, Math.max(0, tHit - margin));
  }

  function stepSpringArm(prevArm, targetArm, dt, opts = {}) {
    if (!Number.isFinite(prevArm) || opts.reducedMotion) return targetArm;
    const recovery = Math.max(0, opts.recoverySpeed ?? 7) * Math.max(0, dt);
    return Math.min(targetArm, prevArm + recovery);
  }

  return Object.freeze({ KID_OUTER_HALF_WIDTH, BASE_HEIGHT, NEAR_PLANE, NEAR_HIDDEN_ARM, Y2, HALL_TOP,
    groupFloor, buildLayout, hallPlan, rayBox, segmentHitsBox, pointOnSegment, kidSamples, solveCutaway,
    solveSpringArm, stepSpringArm, checkFurnitureOcclusion, nearPlaneRadius, isVisible, areaVisible });
})();
