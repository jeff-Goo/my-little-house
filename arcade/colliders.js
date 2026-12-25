'use strict';
// Classic script. All coordinates and distances are world-space metres.
// Arcade cabinets face their local +z and are turned about y by m.rot (0 = south,
// PI/2 = east, PI = north), with the same sign as room.js rotY. Every consumer
// (drawing, walking, prompting, picking, colliding) goes through these.
const cabinetGeom = (() => {
  const rotOf = m => m.rot || 0;
  const toWorld = (m, lx, lz) => {
    const c = Math.cos(rotOf(m)), s = Math.sin(rotOf(m));
    return [m.x + lx * c + lz * s, m.z - lx * s + lz * c];
  };
  const toLocal = (m, x, z) => {
    const c = Math.cos(rotOf(m)), s = Math.sin(rotOf(m)), dx = x - m.x, dz = z - m.z;
    return [dx * c - dz * s, dx * s + dz * c];
  };
  // World footprint of a local w x d rectangle centred at (lx, lz); exact for quarter turns.
  const aabb = (m, lx = 0, lz = .1, w = 1.8, d = 1.4) => {
    const c = Math.abs(Math.cos(rotOf(m))), s = Math.abs(Math.sin(rotOf(m)));
    const [x, z] = toWorld(m, lx, lz);
    return { x, z, hx: (w * c + d * s) / 2, hz: (w * s + d * c) / 2 };
  };
  const stand = m => toWorld(m, 0, 1.4);
  return Object.freeze({ toWorld, toLocal, aabb, stand, rotOf });
})();
const houseColliders = (() => {
  const AXES = ['x', 'y', 'z'];
  const KID_OUTER_HALF_WIDTH = .49;
  const BASE_HEIGHT = .45, NEAR_PLANE = .1, NEAR_HIDDEN_ARM = .35;
  // The hall's upstairs walls stand on the gallery floor: their plinth (base
  // layer) is cut relative to it, like any wall on its own floor (room.js drawStructure).
  const groupFloor = group => (/^hall-(?:west|east|north|south)2$/.test(group) ? 5.4 : 0);
  const CUT_MARGIN = .3, CUT_DELAY = .16;
  const roomIds = {
    '大厅': 'hall', '音乐室': 'music', '日记室': 'diary', '游戏室': 'game',
    '编程室': 'code', '照片厅': 'gallery', '回忆馆': 'memory', '花园': 'garden', '影院': 'cinema', '网络房': 'webroom',
    '茶道花室': 'tea', '手作工坊': 'craft', '温泉庭院': 'spa', '私家书房': 'study', '星空阁楼': 'loft', '云端画室': 'atelier',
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
  // The multi-wing manor's built architecture as plain boxes, in hall space.
  // drawHall() (house.js) draws exactly these parts and buildLayout() collides
  // with exactly these parts, so what is on screen is what the camera avoids.
  //   part: { group, x, y, z, w, h, d, color, glow, rx, ry, rz, tint, proxy, ghost, rail }
  //   rx / ry / rz turn the box; the collider is its axis-aligned bound.
  //   proxy: collider only (glass, coarse stair mass, balustrade panel).
  //   ghost: drawn only (trim, balusters, LED strips).
  //   rail: a waist-high balustrade; the camera looks over and through it.
  // 1F (y 0): a 20 x 22 rotunda, south foyer, west and east wings, north passage
  // and garden vestibule. 2F (y 5.4): a mezzanine round the void, library and
  // glazed terrace, north bridge and landing, NW / NE wings. Twin oak flights
  // |x| 4.5..7 run from z -10 (y 0) to z -19 (y 5.4).
  const ARCH_ROWS = Object.freeze({ 'hall-arch1': -11, 'hall-arch2': 11 });
  const OPEN_ARCHES = Object.freeze(['hall-arch1', 'hall-arch2']);
  const ARCH_BANNER = Object.freeze({ x: 5.0, y: 3.96, w: .44, h: 1.36, d: .07 });
  const LIFT = 3.0, ROOF_LIFT = 5.5, Y2 = 5.4, HALL_TOP = 10.8;
  const LANTERN = Object.freeze({ z0: -4, z1: 4, cz: 0, top: 13, apothem: 4, base: HALL_TOP });
  const ENTRY = Object.freeze({ z: 21, half: 2, height: 3.1, fanY: 3.25, fanR: 1.6 });
  const OCULUS = Object.freeze({ cy: ENTRY.fanY, r: ENTRY.fanR, z: 21, fanlight: true });
  const STAIRS = Object.freeze({ x0: 4.5, x1: 7, zFoot: -10, zTop: -19, risers: 30 });
  const UPPER_GROUPS = Object.freeze(['hall-west2', 'hall-east2', 'hall-north2', 'hall-south2', 'hall-balc-w',
    'hall-balc-e', 'hall-bridge-n', 'hall-bridge-s', 'hall-rail-w', 'hall-rail-e', 'hall-rail-n', 'hall-rail-s',
    'hall-stair-w', 'hall-stair-e']);
  // Floor rectangles [x0, x1, z0, z1] of each storey (house-levels.js walks them).
  const FLOORS = Object.freeze({
    0: Object.freeze([[-10, 10, -11, 11], [-6.5, 6.5, 11, 21], [-18, -10, -8, 1], [10, 18, -8, 1],
      [-7, 7, -19, -11], [-7, 7, -23, -19]].map(Object.freeze)),
    1: Object.freeze([[-10, 10, -11, -8], [-10, 10, 8, 11], [-10, -6.6, -8, 8], [6.6, 10, -8, 8],
      [-6.5, 6.5, 11, 18], [-6.5, 6.5, 18, 21], [-3, 3, -19, -11], [-7, 7, -23, -19],
      [-15, -7, -23, -19], [7, 15, -23, -19]].map(Object.freeze)),
  });
  // The shipped doors: dir points from the hall into the room; (dx, dz) is the
  // door's anchor, (x, z) the room's origin. Live wings (house.js) win.
  const door = (name, dir, dx, dz, y, x, z, more) => Object.freeze({ name, dir, dx, dz, y, x, z,
    side: dir === 'W' ? -1 : dir === 'E' ? 1 : 0, row: dz, ...more });
  const reserved = { reserved: true };
  const DOORS = Object.freeze([
    door('音乐室', 'W', -15, -21, Y2, -27, -21), door('日记室', 'E', 15, -21, Y2, 27, -21),
    door('游戏室', 'W', -18, -3.5, 0, undefined, -3.5), door('网络房', 'E', 18, -3.5, 0, 30, -3.5, { annex: true }),
    door('影院', 'W', -10, 9, 0, -22, 9, { annex: true }), door('照片厅', 'E', 10, 9, 0, undefined, 9),
    door('回忆馆', 'W', -10, 9, Y2, -22, 9), door('编程室', 'E', 10, 9, Y2, 22, 9),
    door('花园', 'N', 0, -23, 0, 0, -29),
    door('茶道花室', 'N', -14, -8, 0, -14, -11, reserved), door('手作工坊', 'N', 14, -8, 0, 14, -11, reserved),
    door('温泉庭院', 'W', -7, -21, 0, -11, -19, reserved), door('私家书房', 'E', 7, -21, 0, 11, -19, reserved),
    door('星空阁楼', 'W', -10, -3.5, Y2, -13.85, -3.5, reserved), door('云端画室', 'S', 11, -19, Y2, 11, -15.5, reserved),
  ]);
  const shipped = name => DOORS.find(d => d.name === name);
  // A wing entry with its door anchor, filled from the shipped table if bare.
  const anchored = r => {
    const d = shipped(r.name);
    return { ...r, dir: r.dir ?? d?.dir ?? (r.side < 0 ? 'W' : r.side > 0 ? 'E' : 'N'),
      dx: r.dx ?? d?.dx, dz: r.dz ?? d?.dz, y: r.y ?? d?.y ?? 0 };
  };
  const liveDoors = () => typeof wings !== 'undefined' ? wings : DOORS;
  const SIDE_OF = { W: 'west', E: 'east', N: 'north', S: 'south' };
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
  function hallPlan() {
    if (plan) return plan;
    const parts = [];
    const put = (group, x, y, z, w, h, d, color, more) => parts.push({ group, x, y, z, w, h, d, color, glow: 0, ...more });
    const PLASTER = '#ffeace', TIMBER = '#8a5a34', OAK = '#a8754a', GOLD = '#f3c25a', LAMP = '#ffe2a1',
      BRASS = '#e8bf6a', FLOOR = '#c99a68', LED = '#ffd38a', SKIRT = '#895737', CORNICE = '#ae774c', ROOF = '#fbe7c6';
    const doors = liveDoors().map(anchored);

    // ---- perimeter walls. axis 'x': the plane x = at, running along z from a to b;
    // axis 'z' the other way. n points from the wall into the space it encloses.
    // Every door standing in the wall leaves a 3.68 x 5 gap for its own frame.
    const wall = (axis, at, a, b, y0, y1, n) => {
      const upper = y0 >= Y2 - .01;
      const group = 'hall-' + (axis === 'x' ? (n > 0 ? 'west' : 'east') : (n > 0 ? 'north' : 'south')) + (upper ? '2' : '');
      const piece = (from, to, lo, hi, trim) => {
        if (to - from <= 1e-6 || hi - lo <= 1e-6) return;
        const mid = (from + to) / 2, len = to - from;
        const lay = (off, y, thick, h, color, more, long = len) => axis === 'x'
          ? put(group, at + off, y, mid, thick, h, long, color, more)
          : put(group, mid, y, at + off, long, h, thick, color, more);
        const short = Math.max(.02, len - .03);          // trim stops 15 mm before the wall's own end
        lay(0, (lo + hi) / 2, .36, hi - lo, PLASTER);
        if (!trim) return;
        // The skirting goes 2 cm into the floor: its foot must not share the plaster's.
        lay(n * .21, lo + .18, .1, .4, SKIRT, { ghost: true }, short);
        lay(n * .21, upper ? hi - .16 : 4.84, .14, .3, upper ? CORNICE : OAK, { ghost: true }, short);
      };
      const gaps = doors.filter(d => {
        const across = d.dir === 'W' || d.dir === 'E';
        return across === (axis === 'x') && Math.abs((across ? d.dx : d.dz) - at) < .01 && d.y >= y0 - .01 && d.y < y1 - .01;
      }).map(d => ({ c: d.dir === 'W' || d.dir === 'E' ? d.dz : d.dx, y: d.y }))
        .filter(g => g.c > a && g.c < b).sort((p, q) => p.c - q.c);
      let start = a;
      for (const g of gaps) {
        piece(start, g.c - 1.84, y0, y1, true);
        piece(g.c - 1.84, g.c + 1.84, g.y + 5, y1, false);
        start = g.c + 1.84;
      }
      piece(start, b, y0, y1, true);
    };
    const low = (axis, at, a, b, n) => wall(axis, at, a, b, 0, Y2, n);
    const high = (axis, at, a, b, n) => wall(axis, at, a, b, Y2, HALL_TOP, n);
    const both = (axis, at, a, b, n) => { low(axis, at, a, b, n); high(axis, at, a, b, n); };

    for (const s of [-1, 1]) {
      const n = -s, xs = (a, b) => [Math.min(s * a, s * b), Math.max(s * a, s * b)];
      // Rotunda, foyer / library / terrace.
      low('x', s * 10, -11, -8, n);
      low('x', s * 10, 1, 11, n);
      high('x', s * 10, -11, 11, n);
      both('z', -11, ...xs(7, 10), 1);
      both('z', 11, ...xs(6.5, 10), -1);
      both('x', s * 6.5, 11, 21, n);
      // 1F wing.
      low('z', -8, ...xs(10, 18), 1);
      low('z', 1, ...xs(10, 18), -1);
      low('x', s * 18, -8, 1, n);
      // Stairwell and garden vestibule.
      both('x', s * 7, -19, -11, n);
      wall('x', s * 7, -23, -19, 0, Y2 - .16, n);        // ends inside the landing's slab, not level with it
      wall('z', -19, ...xs(4.5, 7), 0, 5.1, -1);
      // 2F corner wing, carried down to the ground outside.
      both('z', -23, ...xs(7, 15), 1);
      both('z', -19, ...xs(7, 15), -1);
      both('x', s * 15, -23, -19, n);
      // The hall face of each room that reaches past the hall wall behind its door.
      // They run 2 cm past the room behind, so the two never end in one plane.
      low('x', s * 10, 11, 15.02, n);
      high('x', s * 10, 11, 15.02, n);
      high('x', s * 15, -27.02, -23, n);
      high('x', s * 15, -19, -14.98, n);
    }
    low('x', -18, -14.52, -8, 1);
    low('x', -18, 1, 2.52, 1);
    low('x', 18, -9.52, -8, -1);
    low('x', 18, 1, 2.52, -1);
    both('z', -23, -7, 7, 1);

    // ---- timber archways between the rotunda and its neighbours.
    for (const s of [-1, 1]) {
      const g = s < 0 ? 'hall-arch-w' : 'hall-arch-e';
      put(g, s * 10, 4.79, -3.5, .5, 1.18, 9, PLASTER, { glow: .12 });
      put(g, s * 10, 4.2, -3.5, .56, .12, 8.97, OAK);
      // Posts stand 2 cm proud of the 36 cm wall ends they clad, or timber and plaster fight for one plane.
      for (const z of [-8, 1]) put(g, s * 10, 2.1, z, .5, 4.2, .4, TIMBER);
    }
    for (const [g, z, half] of [['hall-arch1', -11, 4.5], ['hall-arch2', 11, 6.5]]) {
      put(g, 0, 4.73, z, 2 * half, .74, .5, PLASTER, { glow: .12 });
      put(g, 0, 4.36, z, 2 * half - .03, .1, .56, OAK);
      put(g, 0, 4.66, z, .56, .56, .62, GOLD, { glow: .35 });
      // (Those of arch 1 stand just inside the stairs' treads, not in them.)
      for (const s of [-1, 1]) put(g, s * (half > 6 ? half : 4.32), 2.18, z, half > 6 ? .4 : .24, 4.36, .5, TIMBER);
    }

    // ---- ceilings. 1F wings at 5.1; the roof at 10.8 with a cupola over the rotunda.
    const ceil = 'hall-ceil';
    // The roof laps 2 cm over the wall tops.
    const lid = (x0, x1, z0, z1, top) => put(ceil, (x0 + x1) / 2, top - .09, (z0 + z1) / 2, x1 - x0, .22, z1 - z0, ROOF);
    for (const s of [-1, 1]) {
      lid(Math.min(s * 10, s * 18), Math.max(s * 10, s * 18), -8, 1, 5.1);
      for (const x of [12, 14, 16]) put(ceil, s * x, 4.82, -3.5, .2, .16, 8.64, OAK, { ghost: true });
      lid(Math.min(s * 7, s * 15), Math.max(s * 7, s * 15), -23, -19, HALL_TOP);
    }
    const C = LANTERN, a = C.apothem;
    lid(-10, 10, -11, -a, HALL_TOP);
    lid(-10, 10, a, 11, HALL_TOP);
    for (const s of [-1, 1]) lid(Math.min(s * a, s * 10), Math.max(s * a, s * 10), -a, a, HALL_TOP);
    lid(-6.5, 6.5, 11, 21, HALL_TOP);
    lid(-7, 7, -23, -11, HALL_TOP);
    for (const z of [13, 15.5, 18]) put(ceil, 0, HALL_TOP - .32, z, 12.64, .24, .3, '#e9c98f', { ghost: true });
    for (const z of [-20, -17, -14]) put(ceil, 0, HALL_TOP - .32, z, 13.64, .24, .3, '#e9c98f', { ghost: true });
    // Octagonal drum: oak bands and posts, glass between them and overhead.
    const edge = 2 * a * Math.tan(Math.PI / 8), leg = a - edge / 2, mid = a - leg / 4;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      put(ceil, sx * mid, HALL_TOP - .105, sz * mid, edge, .19, leg / Math.SQRT2, ROOF,
        { ry: Math.PI / 4 * (sx * sz > 0 ? 1 : -1) });
    }
    for (let k = 0; k < 8; k++) {
      const phi = k * Math.PI / 4, x = a * Math.sin(phi), z = a * Math.cos(phi);
      put(ceil, x, 11.05, z, edge + .1, .5, .3, OAK, { ry: phi });
      put(ceil, x, 12.75, z, edge + .1, .5, .3, OAK, { ry: phi });
      put(ceil, x, 11.9, z, edge, 1.3, .08, LAMP, { ry: phi, proxy: true });
      const corner = phi + Math.PI / 8, r = a / Math.cos(Math.PI / 8);
      put(ceil, r * Math.sin(corner), 11.9, r * Math.cos(corner), .16, 1.3, .16, TIMBER);
      put(ceil, x / 2, 13.05, z / 2, .1, .1, a, TIMBER, { ry: phi, ghost: true });
    }
    put(ceil, 0, 13.05, 0, .7, .16, .7, GOLD, { glow: .5 });
    put(ceil, 0, 13.15, 0, 2 * a, .1, 2 * a, LAMP, { proxy: true });

    // ---- south: the 1F wall round a 4 m x 3.1 m doorway (the automatic glass
    // door, entry-door.js) and the half-round fanlight above it, with an oak
    // archivolt, a sunburst of muntins and a gold keystone. 2F: three windows.
    const E = ENTRY, south = 'hall-south', south2 = 'hall-south2', top1 = Y2;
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
    put(south, 0, E.fanY + E.fanR / 2, E.z, 2 * E.fanR, E.fanR, .1, OAK, { proxy: true });     // fanlight glass
    // The glazed terrace front: a tall French window, a window each side.
    const y2a = 5.9, y2b = 8.4;
    put(south2, 0, (Y2 + y2a) / 2, E.z, 14, y2a - Y2, .36, '#ffeace');
    put(south2, 0, (y2b + HALL_TOP) / 2, E.z, 14, HALL_TOP - y2b, .36, '#ffeace');
    for (const s of [-1, 1]) {
      put(south2, s * 6, (y2a + y2b) / 2, E.z, 2, y2b - y2a, .36, '#ffeace');
      put(south2, s * 2, (y2a + y2b) / 2, E.z, 2, y2b - y2a, .36, '#ffeace');
      put(south2, s * 4, (y2a + 6.4) / 2, E.z, 2, 6.4 - y2a, .36, '#ffeace');
      put(south2, s * 4, 6.45, E.z - .2, 2.1, .08, .3, OAK, { ghost: true });                      // inner sill
      put(south2, s * 4, (6.4 + y2b) / 2, E.z, 2, y2b - 6.4, .1, OAK, { proxy: true });            // side glazing
    }
    put(south2, 0, (y2a + y2b) / 2, E.z, 2, y2b - y2a, .1, OAK, { proxy: true });                  // French window

    // Warm sconces along the mezzanine walls, clear of the doors.
    for (const s of [-1, 1]) {
      const g = s < 0 ? 'hall-west2' : 'hall-east2';
      for (const z of [-8, 1.5, 4.8]) {
        put(g, s * 9.78, 7.3, z, .08, .36, .18, BRASS, { glow: .35, ghost: true });
        put(g, s * 9.68, 7.42, z, .16, .26, .16, LAMP, { glow: 1, ghost: true });
      }
    }

    // ---- 2F floors and their oak and brass balustrades.
    const slab = (g, x0, x1, z0, z1) => {
      put(g, (x0 + x1) / 2, Y2 - .15, (z0 + z1) / 2, x1 - x0, .3, z1 - z0, FLOOR);
    };
    const rail = (g, x0, z0, x1, z1) => {
      // Collider: one see-through panel. Drawn: posts, top and bottom rails, balusters.
      const len = Math.hypot(x1 - x0, z1 - z0), alongX = Math.abs(x1 - x0) > Math.abs(z1 - z0);
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, W = alongX ? len : .1, D = alongX ? .1 : len;
      put(g, cx, Y2 + .55, cz, W, 1.1, D, OAK, { proxy: true, rail: true });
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
    slab('hall-balc-w', -10, -6.6, -8, 8);
    slab('hall-balc-e', 6.6, 10, -8, 8);
    slab('hall-bridge-n', -10, 10, -11, -8);
    slab('hall-bridge-s', -10, 10, 8, 11);
    slab('hall-bridge-s', -6.5, 6.5, 11, 18);
    slab('hall-bridge-s', -6.5, 6.5, 18, 21);
    slab('hall-bridge-n', -3, 3, -19, -11);
    slab('hall-bridge-n', -7, 7, -23, -19);
    slab('hall-balc-w', -15, -7, -23, -19);
    slab('hall-balc-e', 7, 15, -23, -19);
    // Round the void, with a warm strip under each edge.
    for (const s of [-1, 1]) {
      rail(s < 0 ? 'hall-rail-w' : 'hall-rail-e', s * 6.66, -8, s * 6.66, 8);
      rail(s < 0 ? 'hall-rail-n' : 'hall-rail-s', -6.6, s * 8.06, 6.6, s * 8.06);
      put(s < 0 ? 'hall-balc-w' : 'hall-balc-e', s * 6.58, Y2 - .42, 0, .04, .02, 16, LED, { glow: 1, ghost: true });
      put(s < 0 ? 'hall-bridge-n' : 'hall-bridge-s', 0, Y2 - .42, s * 7.98, 13.2, .02, .04, LED, { glow: 1, ghost: true });
    }
    // North bridge, the mezzanine's north edge and the landing beside each stair.
    for (const s of [-1, 1]) {
      rail(s < 0 ? 'hall-rail-w' : 'hall-rail-e', s * 2.95, -19, s * 2.95, -11);
      rail('hall-rail-n', s * 3.02, -11.1, s * 6.82, -11.1);
      rail('hall-rail-n', s * 3.02, -18.94, s * 4.45, -18.94);
    }

    // ---- twin grand oak staircases: 30 risers of .18 on .3 treads. Solid stepped
    // mass, an oak tread with a warm LED under each nosing, sloping stringers and
    // handrails, newel posts, and built-in bookcases in the face underneath.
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
      // Coarse collider, two risers a block, kept under the treads.
      for (let k = 0; k < N / 2; k++) {
        const z0 = STAIRS.zFoot - k * 2 * run, top = (k * 2 + 1) * rise;
        put(g, cx, top / 2, z0 - run, w, top, 2 * run, '#f3dfc0', { proxy: true });
      }
      for (const xs of [STAIRS.x0, STAIRS.x1 - .34]) {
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
      const fx = s * (STAIRS.x0 - .03);
      for (const y of [.5, 1.2, 1.9, 2.6, 3.3, 4]) {
        const z0 = STAIRS.zFoot - (y + .55) / rise * run, z1 = STAIRS.zTop + .4;
        if (z0 <= z1) continue;
        put(g, fx, y, (z0 + z1) / 2, .06, .04, z0 - z1, OAK, { ghost: true });
        const books = Math.floor((z0 - z1) / .16);
        for (let b = 0; b < books; b++) put(g, fx - s * .03, y + .16, z1 + .08 + b * .16, .06, .26 + .06 * (b % 3), .1,
          ['#c34339', '#4094ac', '#e0b45a', '#7d5aa6', '#56713d', '#f0e2c8'][(b + Math.round(y * 3)) % 6], { ghost: true });
      }
    }

    for (const p of parts) { p.box = Object.freeze(aabb(p)); Object.freeze(p); }
    const byGroup = {};
    for (const p of parts) (byGroup[p.group] ||= []).push(p);
    for (const g of Object.keys(byGroup)) Object.freeze(byGroup[g]);
    plan = Object.freeze({ parts: Object.freeze(parts), byGroup: Object.freeze(byGroup),
      arches: ARCH_ROWS, openArches: OPEN_ARCHES, banner: ARCH_BANNER, lantern: LANTERN, oculus: OCULUS, entry: ENTRY, stairs: STAIRS,
      upperGroups: UPPER_GROUPS, floors: FLOORS, Y2, HALL_TOP, LIFT, ROOF_LIFT });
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
    // 1F rooms at y 0, upstairs rooms at y 5.4; 影院 / 网络房 are real 1F annex
    // wings behind real doors (their interiors are mediaRooms'). Reserved rooms
    // are a shut door and nothing else.
    const source = (opts.wings ?? liveDoors()).map(anchored);
    const areas = [{ id: 'hall', name: '大厅', x: 0, y: 0, z: 0,
      bounds: { minX: -18.4, maxX: 18.4, minZ: -23, maxZ: 22 } }];
    const doorways = source.map(r => {
      const room = idOf(r), d = shipped(r.name);
      // The game/gallery origins depend on WALL. Their portal planes stay put.
      const x = room === 'game' || room === 'gallery' ? r.dx - w : r.x ?? d?.x;
      const z = r.z ?? d?.z, y = r.y || 0;
      const side = r.dir === 'W' ? -1 : r.dir === 'E' ? 1 : 0;
      if (!r.reserved) areas.push({ id: room, name: r.name, x, y, z, side, annex: !!r.annex });
      return { id: room, side, dir: r.dir, row: r.dz, x: r.dx, y, z: r.dz,
        halfOpening: 1.6, openingHeight: 3.9, annex: !!r.annex, reserved: !!r.reserved };
    });
    const portals = doorways.filter(p => !p.reserved);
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
    for (const rect of FLOORS[0]) floor(hallArea, ...rect);
    // Walls, ceilings, cupola, arches, 2F floors and stairs: the hall plan.
    // Ghost parts (trim, balusters, LEDs) collide through their proxies.
    for (const p of hallPlan().parts) {
      if (p.ghost) continue;
      const first = boxes.length;
      add(hallArea, p.group, 'structure', p.x, p.y, p.z, p.box.w, p.box.h, p.box.d);
      // Proxies collide for parts that are drawn finer (or turned): never drawn themselves.
      if (p.proxy) for (const b of boxes.slice(first)) b.proxy = true;
      // Balustrades do not stop the camera.
      if (p.rail) for (const b of boxes.slice(first)) b.open = true;
    }

    for (const p of doorways) {
      const doorSuffix = SIDE_OF[p.dir] + (p.y ? '2' : '');
      const across = p.dir === 'W' || p.dir === 'E', s = p.dir === 'E' || p.dir === 'S' ? 1 : -1;
      // `door` marks a doorway's own pieces, so picking never lets a door hide itself.
      // u runs across the doorway, v points into the room.
      const part = (u, y, v, width, height, depth) => {
        const first = boxes.length;
        add(hallArea, 'hall-' + doorSuffix, 'structure',
          p.x + (across ? s * v : u), y + p.y, p.z + (across ? u : s * v),
          across ? depth : width, height, across ? width : depth);
        for (const b of boxes.slice(first)) b.door = p.id;
      };
      for (const u of [-1.72, 1.72]) part(u, 2, 0, .24, 4, .54);
      part(0, 4.03, 0, 3.68, .22, .55);
      part(0, 4.56, 0, 3.68, .88, .36);
      part(0, .015, 0, 3.2, .03, .56);

      // Live door poses: two leaves slide apart along the wall line, clipped at the
      // jambs (|u| <= 1.60) as drawn by entrance(). A changing pose requires a rebuild.
      const angle = p.reserved ? 0
        : opts.doorAngles?.[p.id] ?? source.find(r => idOf(r) === p.id)?.angle ?? 0;
      const open = Math.max(0, Math.min(1, angle / (Math.PI / 2)));
      const gap = open * open * (3 - 2 * open), slide = gap * 1.52;
      const visW = Math.max(0, 1.60 - slide);
      if (visW > .04) for (const side of [-1, 1]) part(side * (slide + visW / 2), 1.93, 0, visW, 3.86, .13);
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
        for (const m of machinesLive) {
          // [y, local z, width, height, depth] of the four cabinet volumes.
          for (const [y, lz, width, h, depth] of [[.55, 0, 1.8, 1.1, 1.2], [1.75, -.15, 1.8, 1.3, .9],
            [1.12, .55, 1.8, .12, .5], [2.75, -.15, 2.1, .7, 1]]) {
            const b = cabinetGeom.aabb(m, 0, lz, width, depth);
            furniture(a, b.x, y, b.z, 2 * b.hx, h, 2 * b.hz);
          }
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
        // Album rooms go on to `front`; the hallway's south wall mirrors its north one, doors and all.
        const album = opts.galleryAlbum ?? (typeof inRoom === 'function' && inRoom()), south = album ? front : -gz;
        structure(a, 'south', x, 2.5, (south + front + .4) / 2, galleryWidth, 5, front + .4 - south);
        if (album) {
          structure(a, 'west', w - .2, 2.5, z, .4, 5, front - gz);
        }
        ceiling(a, w, end, gz, front);
        if (album) for (const plantX of [w + .9, end - .8]) furniture(a, plantX, .9, 4.6, .9, 1.8, .9);
        else for (const f of typeof hallFurniture === 'function' ? hallFurniture() : []) furniture(a, f.x, f.h / 2, f.z, f.w, f.h, f.d);
        const exhibits = opts.galleryItems ?? (typeof items !== 'undefined' ? items : []);
        for (const item of exhibits) {
          const { x, type } = item;
          if (type === 'door' && item.side === 'S') mounted(a, 'south', x, 1.7, -gz - .14, 2.6, 3.4, .26);
          else if (type === 'door') mounted(a, 'north', x, 1.7, gz + .14, 2.6, 3.4, .26);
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
      if (Number.isFinite(kid.y) && Math.abs(kid.y - p.y) > 3) continue;
      const beyond = p.side ? (kid.x - p.x) * p.side > 0 && Math.abs(kid.z - p.z) < 6
        : kid.z < p.z && Math.abs(kid.x - p.x) <= 12;
      if (beyond) return p.id;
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
  // clip footprint even on oblique approaches. A pivot inside a solid gives 0.
  // Walls, ceilings, slabs and door leaves stop the arm whether or not they are
  // drawn: only opts.ignoreHidden (an explicit cutaway) lets it through a hidden
  // group. Open doorways are real gaps in the boxes, so the arm passes them.
  function solveSpringArm(targetPos, camDir, desiredArm, hiddenGroups, opts = {}) {
    const layout = opts.layout ?? buildLayout();
    const activeArea = idOf(opts.activeArea ?? opts.area) ?? activeAreaAt(layout, targetPos);
    const length = Math.hypot(camDir.x, camDir.y, camDir.z);
    if (length === 0 || desiredArm <= 0) return 0;
    const dir = vec(camDir.x / length, camDir.y / length, camDir.z / length);
    const radius = nearPlaneRadius(opts.near, opts.fov, opts.aspect);
    const padding = Math.max(.25, radius);
    const margin = Math.max(.02, opts.margin ?? 0);
    let tHit = Infinity;
    for (const b of layout.boxes) {
      if (b.kind === 'furniture' || b.open || !areaVisible(b.area, activeArea)) continue;
      if (opts.ignoreHidden === true && !isVisible(b, hiddenGroups, activeArea)) continue;
      let hit = rayBox(targetPos, dir, b, padding);
      // A pivot hugging a surface (inside its padding only) may still back away
      // from it: retry with less padding instead of collapsing the arm.
      if (hit?.tMin === 0) hit = rayBox(targetPos, dir, b, radius);
      if (hit?.tMin === 0) hit = rayBox(targetPos, dir, b);
      if (hit) tHit = Math.min(tHit, hit.tMin);
    }
    return Math.min(desiredArm, Math.max(0, tHit - margin));
  }

  function stepSpringArm(prevArm, targetArm, dt, opts = {}) {
    if (!Number.isFinite(prevArm) || opts.reducedMotion) return targetArm;
    const recovery = Math.max(0, opts.recoverySpeed ?? 7) * Math.max(0, dt);
    return Math.min(targetArm, prevArm + recovery);
  }

  return Object.freeze({ cabinetGeom, KID_OUTER_HALF_WIDTH, BASE_HEIGHT, NEAR_PLANE, NEAR_HIDDEN_ARM, Y2, HALL_TOP,
    groupFloor, buildLayout, hallPlan, rayBox, segmentHitsBox, pointOnSegment, kidSamples, solveCutaway,
    solveSpringArm, stepSpringArm, checkFurnitureOcclusion, nearPlaneRadius, isVisible, areaVisible });
})();
