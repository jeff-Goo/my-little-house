'use strict';
// The five game venues of the town, one signature building each. They replace the plain
// cottages 1..5 of town.js (whose footprints stay as the core volumes) and carry what used to
// be loose doorway props (frames, mats, brackets, lanterns).
//
// Each landmark is written in its own frame: u = out of the door face toward the promenade
// (the face is u = 0), y = height above the lawn, v = z - door.z (+ south).
// Geometry from town-kit.js goes into one shared Bin, then into static batches split by
// colour (never by building). Deterministic: no clock, no random numbers at build time.
// Bare VM (no gl): data and items() work, draw() returns 0.
const houseTownLandmarks = (() => {
  const K = houseTownKit;
  const G = -1.2, KID = .45;

  // ------------------------------------------------------------ layout (world metres)
  // env = [x0, x1, z0, z1] building envelope; rects / discs = colliders beside the core;
  // win = the live jewel pane [x, y, z, w, h, d]; sign = [x, y, z, width, height]; y above G.
  const LAYOUT = Object.freeze({
    'sunset-circuit': { cottage: 1, env: [-19.4, -12.2, 29.9, 35.6], top: 6.6,
      rects: [[-14.8, -12.8, 29.9, 31.6], [-19.2, -16.8, 31.0, 35.4], [-12.0, -10.1, 30.1, 31.1]], discs: [[-12.0, 35.7, 0.3]],
      win: [-12.15, 1.25, 32.25, 0.06, 1.6, 1.3], sign: [-11.62, 3.05, 33.5, 1.9, 0.8] },
    'liars-tavern': { cottage: 3, env: [12.3, 18.6, 25.4, 31.2], top: 7.0,
      rects: [[12.7, 16.3, 25.6, 27.2], [16.7, 18.5, 27.6, 30.6]], discs: [[12.0, 31.1, 0.28]],
      win: [12.25, 1.5, 30.15, 0.06, 1.15, 0.8], sign: [11.8, 2.95, 29.0, 1.5, 0.72] },
    'splash-dash': { cottage: 2, env: [-15.0, -7.5, 38.6, 46.2], top: 6.8,
      rects: [[-14.6, -8.2, 42.6, 46.0], [-14.2, -11.5, 39.0, 42.0]], discs: [],
      win: [-7.45, 1.6, 41.6, 0.06, 0.9, 0.9], sign: [-7.3, 3.1, 40.5, 1.9, 0.8] },
    'fire-ice': { cottage: 4, env: [7.7, 13.0, 34.0, 40.0], top: 6.2,
      rects: [[8.1, 12.6, 34.1, 35.2], [8.1, 12.6, 38.8, 39.9], [11.9, 12.9, 35.6, 38.4]], discs: [[7.3, 35.0, 0.22], [7.3, 39.0, 0.22]],
      win: [7.65, 3.75, 37.0, 0.06, 0.8, 0.8], sign: [7.5, 2.75, 37.0, 1.5, 0.6] },
    'starlight-arena': { cottage: 5, env: [13.0, 20.0, 40.6, 46.8], top: 7.6,
      rects: [[16.4, 18.6, 44.7, 46.7], [13.2, 16.4, 44.7, 46.4], [17.0, 19.8, 41.0, 44.7]], discs: [[12.6, 44.75, 0.32]],
      win: [12.95, 1.7, 44.15, 0.06, 1.15, 0.65], sign: [12.75, 3.05, 43.0, 1.8, 0.76] },
  });
  const IDS = Object.freeze(Object.keys(LAYOUT));
  // Door face of each venue (the core cottage's lane-side wall) and the door's z.
  const DOORS = Object.freeze({
    'sunset-circuit': Object.freeze({ wall: -12.2, z: 33.5, w: 4.6, d: 3.8 }),
    'liars-tavern': Object.freeze({ wall: 12.3, z: 29, w: 4.4, d: 3.6 }),
    'splash-dash': Object.freeze({ wall: -7.5, z: 40.5, w: 4, d: 3.4 }),
    'fire-ice': Object.freeze({ wall: 7.7, z: 37, w: 4.2, d: 3.6 }),
    'starlight-arena': Object.freeze({ wall: 13.0, z: 43, w: 4, d: 3.4 }),
  });

  // ------------------------------------------------------------ palette
  const C = Object.freeze({
    // shared (12)
    plinth: '#d8c2a0', trim: '#fff6e6', lime: '#f3e6cc', beam: '#5b3a26', timber: '#9a6438', dark: '#3a3230',
    slate: '#6e4a52', brick: '#9e4f3c', coral: '#e8643b', gold: '#e8b64c', sand: '#e6c794', sandDark: '#c9a36c',
    // signature (9)
    racing: '#c4553a', aqua: '#7fd0c8', soft: '#ee8a70', pool: '#58b9cf', basalt: '#5c4a48', marble: '#dfe9ee',
    frost: '#9fd0ea', teal: '#2f7f86', ivy: '#5f8f4e',
    // glow batch (4)
    amber: '#ffd28a', lava: '#ff9a4a', ice: '#c8ecf7', sea: '#7bf2e8',
  });
  const GLOW = Object.freeze([C.amber, C.lava, C.ice, C.sea]);
  // Which static batch a colour lives in: a colour in two batches would cost two draws.
  // Seven packs keep every warm slice under 14k vertices without adding a draw.
  const PACKS = Object.freeze([
    Object.freeze([C.plinth, C.dark]),
    Object.freeze([C.trim, C.sand, C.marble]),
    Object.freeze([C.gold]),
    Object.freeze([C.coral, C.beam, C.slate]),
    Object.freeze([C.timber, C.sandDark, C.brick, C.lime]),
    Object.freeze([C.racing, C.aqua, C.soft, C.pool, C.basalt, C.frost, C.teal, C.ivy]),
    GLOW,
  ]);
  // These hexes are WATER to the outdoor shader: any face of theirs that looks up would
  // ripple, so it is painted cream instead. Only the Aquapark's `pool` is real water.
  const WATERY = new Set([C.aqua, C.frost, C.teal]);

  // ------------------------------------------------------------ one landmark's pen
  // Faces written in (u, y, v) are moved into the world. East of the lane u points west,
  // a mirror, so those faces are turned over to keep them counter-clockwise from outside.
  function pen(bin, id) {
    const { wall, z } = DOORS[id], east = wall > 0;
    const at = ([u, y, v]) => [east ? wall - u : wall + u, G + y, z + v];
    const move = ([n, pts, tag]) => {
      const p = pts.map(at);
      if (!east) return [n, p, tag];
      const tri = pts[2].every((c, i) => Math.abs(c - pts[3][i]) < 1e-6);
      return [[-n[0], n[1], n[2]], tri ? [p[2], p[1], p[0], p[0]] : [p[3], p[2], p[1], p[0]], tag];
    };
    const add = (color, faces, meta) => {
      const all = faces.flat(0).filter(Boolean).map(move);
      const info = { lm: id, ...meta };
      if (!WATERY.has(color)) return bin.add(color, all, info);
      bin.add(color, all.filter(f => f[0][1] <= .85), info);
      return bin.add(C.trim, all.filter(f => f[0][1] > .85), info);
    };
    const many = (color, lists, meta) => add(color, lists.flat(), meta);
    const B = (color, u0, u1, y0, y1, v0, v1, meta) => add(color, K.span(u0, u1, y0, y1, v0, v1), meta);
    return { add, many, B };
  }

  // ------------------------------------------------------------ village DNA
  // A wall skin u0..0 over v0..v1, y0..y1 with rectangular openings [va, vb, ya, yb].
  function facade(P, color, u0, v0, v1, y0, y1, holes = []) {
    const cuts = [...new Set([v0, v1, ...holes.flatMap(h => [h[0], h[1]])])].filter(v => v >= v0 && v <= v1).sort((a, b) => a - b);
    for (let i = 0; i + 1 < cuts.length; i++) {
      const a = cuts[i], b = cuts[i + 1];
      let y = y0;
      for (const [, , ya, yb] of holes.filter(h => h[0] < b - 1e-6 && h[1] > a + 1e-6).sort((p, q) => p[2] - q[2])) {
        if (ya > y + 1e-6) P.B(color, u0, 0, y, ya, a, b);
        y = Math.max(y, yb);
      }
      if (y1 > y + 1e-6) P.B(color, u0, 0, y, y1, a, b);
    }
  }
  // The inlaid threshold: stone border, venue-colour centre, just proud of the forecourt
  // paving (3.4 cm, town-plan.js) and never more than 5.4 cm high.
  function threshold(P, color) {
    for (const [u0, u1, v0, v1] of [[0, .14, -.8, .8], [1.06, 1.2, -.8, .8], [.14, 1.06, -.8, -.66], [.14, 1.06, .66, .8]])
      P.B(C.plinth, u0, u1, .002, .046, v0, v1);
    P.B(color, .14, 1.06, .002, .05, -.66, .66);
    for (const v of [-.32, 0, .32]) P.B(C.gold, .5, .7, .05, .054, v - .05, v + .05);
  }
  // The amber lantern every building of the village hangs: bracket, roof, glass, foot.
  function lantern(P, u, y, v, from = 0) {
    P.B(C.beam, from, u, y + .15, y + .18, v - .015, v + .015);
    P.add(C.slate, K.cyl(u, y + .1, v, .12, .03, .08, 4, Math.PI / 4));
    P.add(C.amber, K.box(u, y, v, .12, .18, .12));
    P.B(C.beam, u - .075, u + .075, y - .13, y - .09, v - .075, v + .075);
    for (const [a, b] of [[-1, -1], [-1, 1], [1, -1], [1, 1]])
      P.add(C.beam, K.box(u + a * .065, y, v + b * .065, .016, .2, .016));
  }
  // The board behind a venue's painted sign face (town-games.js draws the face at sign x).
  function signBoard(P, id, rim = C.gold) {
    const [sx, sy, , w, h] = LAYOUT[id].sign, u = Math.abs(sx - DOORS[id].wall), hw = w / 2, hh = h / 2;
    P.B(C.beam, u - .075, u - .015, sy - hh - .02, sy + hh + .02, -hw - .02, hw + .02);
    for (const s of [-1, 1]) {
      P.B(rim, u - .06, u + .02, sy + s * hh, sy + s * (hh + .055), -hw - .055, hw + .055);
      P.B(rim, u - .06, u + .02, sy - hh, sy + hh, s * hw, s * (hw + .055));
      for (const t of [-1, 1]) P.add(rim, K.disc(u + .02, sy + t * (hh + .028), s * (hw + .028), .035, .02, 8));
    }
    return u;
  }
  // A frame round a jewel pane [v0, v1] x [y0, y1], with sill and lintel; nothing enters it.
  function paneFrame(P, color, v0, v1, y0, y1, t = .065) {
    P.B(color, 0, .12, y0 - .005, y1 + .005, v0 - t, v0 - .005);
    P.B(color, 0, .12, y0 - .005, y1 + .005, v1 + .005, v1 + t);
    P.B(color, 0, .13, y1 + .005, y1 + .09, v0 - t - .02, v1 + t + .02);
    P.B(color, 0, .17, y0 - .08, y0 - .005, v0 - t - .03, v1 + t + .03);
  }
  // A small framed window on any face: `along` is the axis the window runs along.
  function smallWindow(P, along, at, out, c, y, w, h, glass = C.dark, frame = C.trim) {
    const put = (color, a0, a1, b0, b1, d0, d1) => along === 'v'
      ? P.B(color, at + out * d0, at + out * d1, b0, b1, a0, a1)
      : P.B(color, a0, a1, b0, b1, at + out * d0, at + out * d1);
    put(glass, c - w / 2, c + w / 2, y - h / 2, y + h / 2, 0, .016);
    for (const s of [-1, 1]) put(frame, c + s * w / 2, c + s * (w / 2 + .05), y - h / 2, y + h / 2, 0, .05);
    put(frame, c - w / 2 - .06, c + w / 2 + .06, y + h / 2, y + h / 2 + .06, 0, .07);
    put(frame, c - w / 2 - .07, c + w / 2 + .07, y - h / 2 - .06, y - h / 2, 0, .1);
    put(frame, c - .015, c + .015, y - h / 2, y + h / 2, .016, .034);
    put(frame, c - w / 2, c + w / 2, y - .012, y + .012, .016, .03);
  }
  const barrel = (P, u, v, r, h, body = C.timber, band = C.dark) => {
    P.add(body, K.lathe([[0, 0], [r * .82, 0], [r, h * .3], [r, h * .7], [r * .82, h], [0, h]], 10, u, 0, v));
    for (const y of [h * .18, h * .8]) P.add(band, K.ring(u, y, v, r * .99, r * .86, .045, 10));
  };
  const pennant = (P, color, u, y, v, len, drop, dir = 1) => {
    P.add(color, K.extrude([[v, y], [v, y - drop], [v + dir * len, y - drop / 2]], u - .012, u + .012));
    P.add(C.trim, K.extrude([[v, y - drop * .34], [v, y - drop * .66], [v + dir * len * .52, y - drop / 2]], u - .022, u + .022));
  };
  // Octahedron-like gem / crystal.
  const gem = (u, y, v, r, h) => K.lathe([[0, -h / 2], [r, 0], [0, h / 2]], 6, u, y, v);

  // ============================================================ 晚霞赛道: seaside pit garage
  function sunset(bin) {
    const P = pen(bin, 'sunset-circuit'), { B, add } = P;
    // Pit hall: limewash walls, front skin with the door cut through.
    B(C.lime, -4.6, -.18, 0, 2.9, -1.9, 1.9);
    facade(P, C.lime, -.18, -1.9, 1.9, 0, 2.9, [[-.53, .53, 0, 2.05]]);
    B(C.dark, -.18, -.165, 0, 2.05, -.53, .53);
    // Door leaf: panelled, a round porthole and a brass handle.
    B(C.racing, -.14, -.09, .02, 2.03, -.49, .49);
    for (const y of [.14, .82, 1.06]) B(C.trim, -.09, -.075, y, y + .045, -.4, .4);
    add(C.gold, K.ring(-.08, 1.55, 0, .23, .17, .03, 10, 'x'));
    add(C.dark, K.disc(-.086, 1.55, 0, .17, .012, 10));
    add(C.gold, K.sphere(-.06, 1.0, .36, .035, .035, .035, 6, 4));
    // Timber-framed centre bay. The left jamb is slim: the roller door starts at v -0.6.
    B(C.timber, -.02, .1, 0, 2.08, -.597, -.53);
    B(C.timber, -.02, .1, 0, 2.08, .53, .63);
    B(C.timber, 0, .09, 0, 2.82, .68, .78);
    B(C.timber, 0, .14, 2.08, 2.2, -.62, .8);
    for (const s of [-1, 1]) add(C.timber, K.beam([.06, 2.2, s * .5], [.06, 2.46, s * .14], .07));
    // Glazed roller door: the jewel pane behind three rails, guides and a drum.
    for (const v of [[-1.985, -1.905], [-.597, -.555]]) B(C.slate, 0, .14, .3, 2.14, v[0], v[1]);
    for (const y of [.85, 1.25, 1.65]) B(C.timber, .105, .135, y - .022, y + .022, -1.905, -.597);
    B(C.slate, 0, .16, .36, .445, -1.95, -.58);
    add(C.slate, K.disc(.1, 2.2, -1.25, .1, 1.36, 10, 'z'));
    for (const v of [-1.93, -.58]) add(C.gold, K.disc(.1, 2.2, v, .12, .05, 10, 'z'));
    // Tool board with three hung wheels and spanners.
    B(C.sandDark, 0, .03, .82, 2.02, .86, 1.82);
    for (const [y0, y1] of [[.76, .82], [2.02, 2.08]]) B(C.timber, 0, .07, y0, y1, .82, 1.86);
    for (const [v, y] of [[1.09, 1.72], [1.58, 1.72], [1.33, 1.28]]) {
      add(C.dark, K.ring(.085, y, v, .215, .12, .09, 8, 'x', Math.PI / 8));
      add(C.gold, K.disc(.09, y, v, .075, .1, 8));
      add(C.trim, K.disc(.15, y, v, .03, .02, 6));
    }
    for (const v of [.95, 1.7]) add(C.slate, K.beam([.05, .9, v], [.05, 1.2, v + .06], .035, .02));
    B(C.timber, 0, .2, .56, .62, .86, 1.82);                                   // bench shelf
    for (const v of [.98, 1.62]) B(C.timber, 0, .18, 0, .56, v - .03, v + .03);
    for (const [v, r] of [[1.14, .08], [1.44, .065]]) add(C.racing, K.cyl(.1, .62, v, r, r, .17, 8));
    // Stone plinth, pilasters and cornice.
    for (const [v0, v1] of [[-2.0, -.6], [.62, 2.0]]) B(C.plinth, -4.7, .1, 0, .3, v0, v1);
    B(C.plinth, -4.7, -.2, 0, .3, -.6, .62);
    for (const v of [-1.975, 1.86]) {
      B(C.plinth, -.02, .08, .3, 2.82, v - .06, v + .06);
      B(C.trim, -.04, .12, 2.66, 2.82, v - .08, v + .08);
    }
    B(C.trim, -4.68, .1, 2.82, 2.95, -2.0, 2.0);
    // South wall: two shop windows with a pilaster between; north wall one high window.
    for (const u of [-1.25, -3.3]) smallWindow(P, 'u', 1.9, 1, u, 1.55, .85, .75);
    B(C.plinth, -2.36, -2.18, .3, 2.82, 1.86, 1.99);
    smallWindow(P, 'u', -1.9, -1, -3.6, 1.7, .7, .6);
    B(C.coral, -4.62, .02, 2.56, 2.66, 1.9, 1.93);
    // Barrel vault: coral with two cream racing stripes, thick and capped.
    const vault = K.barrelVault(-4.72, .18, 0, 2.93, 2.05, 1.3, .12, 10);
    vault.forEach((seg, i) => add(i === 3 || i === 6 ? C.trim : C.coral, seg));
    B(C.racing, -4.74, .16, 4.2, 4.29, -.1, .1);
    for (const u of [-3.4, -1.7]) P.many(C.racing, K.arch(0, 2.93, 2.02, 1.27, .065, u - .05, u + .05, 10));
    // Tympana and the deep fascia ring.
    for (const [u0, u1] of [[-.12, 0], [-4.62, -4.5]]) add(C.lime, K.archPanel(0, 2.93, 1.94, 1.2, u0, u1, 10));
    P.many(C.trim, K.arch(0, 2.93, 1.9, 1.18, .2, .18, .34, 14));
    P.many(C.racing, K.arch(0, 2.93, 1.76, 1.06, .14, .12, .24, 14));
    for (let i = 1; i < 12; i++) {
      const a = i / 12 * Math.PI;
      add(C.gold, K.disc(.36, 2.93 + 1.28 * Math.sin(a), 2.0 * Math.cos(a), .035, .03, 6));
    }
    // Sunset roundel over the sign: disc, rays and a chequered flag either side.
    add(C.gold, K.ring(.04, 3.74, 0, .3, .23, .07, 12, 'x'));
    add(C.coral, K.disc(.02, 3.74, 0, .23, .04, 12));
    for (const y of [3.67, 3.76, 3.85]) B(C.trim, .04, .055, y - .016, y + .016, -.17, .17);
    for (const s of [-1, 1]) for (let i = 0; i < 4; i++) for (let j = 0; j < 2; j++)
      B((i + j) % 2 ? C.dark : C.trim, .005, .045, 3.5 + j * .12, 3.62 + j * .12, s * (.5 + i * .13), s * (.63 + i * .13));
    // Cantilever canopy up to the sign, on two raked struts; scalloped coral/cream valance.
    B(C.racing, 0, .66, 2.52, 2.578, -1.98, 2.0);
    B(C.trim, .66, .69, 2.505, 2.59, -1.98, 2.0);
    for (let i = 0; i < 26; i++) {
      const v = -1.905 + i * .153;
      add(i % 2 ? C.trim : C.coral, K.extrude([[v - .072, 2.52], [v - .05, 2.475], [v, 2.458], [v + .05, 2.475], [v + .072, 2.52]], .665, .685));
    }
    for (const v of [-1.945, 1.55]) {                                        // clear of the roller door
      add(C.timber, K.beam([.02, 2.02, v], [.6, 2.52, v], .075));
      B(C.dark, 0, .05, 1.94, 2.12, v - .07, v + .07);
    }
    // Sign on two short feet, then the five-bulb start gantry under the canopy.
    const su = signBoard(P, 'sunset-circuit', C.gold);
    for (const v of [-.7, .7]) B(C.dark, su - .08, su - .01, 2.578, 2.61, v - .05, v + .05);
    B(C.dark, .3, .42, 2.475, 2.52, -.82, .82);
    for (let i = 0; i < 5; i++) {
      add(C.lava, K.disc(.445, 2.497, -.6 + i * .3, .041, .05, 8));
      add(C.dark, K.ring(.43, 2.497, -.6 + i * .3, .042, .03, .03, 8, 'x'));
    }
    lantern(P, .15, 1.82, .73, .08);
    threshold(P, C.coral);

    // ---- timing tower (v -3.4..-2.05)
    const tu = -1.575, tv = -2.725;
    B(C.plinth, -2.34, -.82, 0, .34, -3.48, -1.98);
    B(C.lime, -2.25, -.9, .34, 4.6, -3.4, -2.05);
    for (const u of [-2.27, -.98]) for (const v of [-3.42, -2.13])
      B(C.timber, u, u + .1, .34, 3.46, v, v + .1);
    for (const y of [1.25, 2.45]) {
      smallWindow(P, 'v', -.9, 1, tv, y, .32, .58);
      smallWindow(P, 'u', -3.4, -1, tu, y, .32, .58);
    }
    for (let row = 0; row < 2; row++) for (let i = 0; i < 5; i++) {
      const color = (i + row) % 2 ? C.dark : C.trim, y = 3.5 + row * .4;
      B(color, -.9, -.865, y, y + .4, -3.4 + i * .27, -3.13 + i * .27);
      B(color, -2.25 + i * .27, -1.98 + i * .27, y, y + .4, -3.435, -3.4);
    }
    for (const y of [3.44, 4.3]) B(C.coral, -2.29, -.855, y, y + .06, -3.45, -2.01);
    B(C.trim, -2.34, -.81, 4.6, 4.72, -3.49, -1.96);
    add(C.coral, K.cyl(tu, 4.72, tv, .74, .74, .14, 8, Math.PI / 8));
    add(C.frost, K.lathe([[.68, 0], [.73, .5]], 8, tu, 4.86, tv, { phase: Math.PI / 8 }));
    for (let i = 0; i < 8; i++) {
      const a = Math.PI / 8 + i * Math.PI / 4, c = Math.cos(a), s = -Math.sin(a);
      add(C.trim, K.beam([tu + c * .695, 4.86, tv + s * .695], [tu + c * .75, 5.36, tv + s * .75], .055));
    }
    add(C.amber, K.lathe([[.71, 0], [.718, .07]], 8, tu, 4.89, tv, { phase: Math.PI / 8 }));
    add(C.trim, K.cyl(tu, 5.36, tv, .84, .84, .1, 8, Math.PI / 8));
    add(C.coral, K.cyl(tu, 5.46, tv, .9, .14, .52, 8, Math.PI / 8));
    add(C.gold, K.sphere(tu, 6.02, tv, .1, .1, .1, 8, 4));
    add(C.dark, K.cyl(tu, 6.04, tv, .028, .02, .55, 6));
    add(C.gold, K.sphere(tu, 6.57, tv, .03, .03, .03, 6, 4));
    pennant(P, C.coral, tu, 6.54, tv, .72, .34);

    // ---- rear workshop under a mono-pitch roof (2.4 -> 2.0)
    add(C.lime, K.hull([[-6.86, 0, -2.4], [-4.6, 0, -2.4], [-4.6, 0, 1.82], [-6.86, 0, 1.82]],
      [[-6.86, 2.0, -2.4], [-4.6, 2.4, -2.4], [-4.6, 2.4, 1.82], [-6.86, 2.0, 1.82]]));
    add(C.slate, K.slab([[-6.98, 2.1, -2.48], [-4.52, 2.54, -2.48], [-4.52, 2.54, 1.92], [-6.98, 2.1, 1.92]], .12));
    for (let v = -2.0; v <= 1.5; v += .7) add(C.racing, K.beam([-6.96, 2.115, v], [-4.54, 2.55, v], .07, .03));
    B(C.plinth, -6.93, -4.6, 0, .26, -2.46, 1.88);
    B(C.timber, -6.35, -5.15, 0, 1.75, 1.82, 1.86);                             // barn door
    for (const [a, b] of [[[-6.3, .1], [-5.2, 1.65]], [[-6.3, 1.65], [-5.2, .1]]])
      add(C.trim, K.beam([a[0], a[1], 1.875], [b[0], b[1], 1.875], .07, .03));
    smallWindow(P, 'u', -2.4, -1, -5.7, 1.25, .8, .6);
    smallWindow(P, 'v', -6.86, -1, -.6, 1.2, .9, .55);
    barrel(P, -4.9, -2.18, .2, .62, C.racing, C.trim);
    barrel(P, -5.38, -2.22, .19, .55, C.coral, C.dark);

    // ---- parked 1930s racer, nose to the promenade
    const prop = { prop: true }, rv = -2.9;
    add(C.racing, K.lathe([[0, 0], [.07, .08], [.2, .34], [.25, .66], [.25, .9], [.2, 1.3], [.15, 1.55], [0, 1.57]],
      10, .36, .44, rv, { axis: 'x' }), prop);
    add(C.trim, K.lathe([[0, 0], [.156, 0], [.15, .05], [0, .07]], 10, 1.9, .44, rv, { axis: 'x' }), prop);
    B(C.dark, 1.97, 1.98, .36, .52, rv - .09, rv + .09, prop);
    B(C.dark, .78, 1.08, .66, .69, rv - .15, rv + .15, prop);                    // cockpit
    add(C.timber, K.ring(1.04, .77, rv, .1, .075, .03, 10, 'x'), prop);
    add(C.frost, K.extrude([[rv - .14, .68], [rv + .14, .68], [rv + .09, .8], [rv - .09, .8]], 1.16, 1.185), prop);
    add(C.gold, K.beam([.6, .34, rv + .29], [1.55, .34, rv + .29], .06), prop);
    for (const u of [.66, 1.64]) for (const s of [-1, 1]) {
      add(C.dark, K.ring(u, .25, rv + s * .36, .25, .14, .12, 10, 'z'), prop);
      add(C.trim, K.disc(u, .25, rv + s * .36, .14, .06, 10, 'z'), prop);
      add(C.gold, K.disc(u, .25, rv + s * .41, .05, .06, 6, 'z'), prop);
      add(C.dark, K.beam([u, .34, rv], [u, .25, rv + s * .33], .045), prop);
    }
    for (const s of [-1, 1]) {
      add(C.trim, K.disc(1.2, .46, rv + s * .242, .13, .03, 10, 'z'), prop);
      add(C.dark, K.disc(1.2, .46, rv + s * .262, .055, .012, 6, 'z'), prop);
    }
    // Tyre stack at the south corner, a jerry can on top.
    for (let i = 0; i < 3; i++) {
      add(i === 1 ? C.coral : C.dark, K.ring(.2, .12 + i * .23, 2.2, .28, .15, .22, 10, 'y', i * .3), prop);
      add(C.trim, K.ring(.2, .12 + i * .23, 2.2, .283, .262, .05, 10, 'y', i * .3), prop);
    }
    add(C.racing, K.box(.2, .8, 2.2, .24, .26, .14, .4), prop);
  }

  // ============================================================ 骗子酒馆: timber-and-brick speakeasy
  function tavern(bin) {
    const P = pen(bin, 'liars-tavern'), { B, add } = P;
    // Brick ground floor with an arched doorway.
    B(C.brick, -4.4, -.18, 0, 2.45, -1.8, 1.8);
    facade(P, C.brick, -.18, -1.8, 1.8, 0, 2.45, [[-.525, .525, 0, 2.05]]);
    for (const s of [-1, 1]) for (const piece of [[[s * .525, 1.52], [s * .525, 2.05], [s * .37, 1.89]], [[s * .525, 2.05], [s * .08, 2.05], [s * .37, 1.89]]])
      add(C.brick, K.extrude(piece, -.18, 0));
    B(C.dark, -.18, -.165, 0, 2.05, -.525, .525);
    // Arched oak door: planks, iron straps, a speakeasy hatch with a lit slit.
    add(C.timber, K.extrude([[-.49, .02], [.49, .02], [.49, 1.52], [-.49, 1.52]], -.14, -.09));
    add(C.timber, K.archPanel(0, 1.52, .49, .49, -.14, -.09, 10));
    for (const v of [-.245, 0, .245]) B(C.beam, -.09, -.083, .05, 1.8, v - .006, v + .006);
    for (const y of [.34, 1.26]) {
      B(C.dark, -.09, -.068, y, y + .075, -.49, .24);
      for (const v of [-.4, -.14, .12]) add(C.gold, K.disc(-.064, y + .037, v, .02, .012, 6));
    }
    B(C.dark, -.09, -.06, 1.46, 1.72, -.17, .17);
    B(C.amber, -.06, -.048, 1.565, 1.615, -.12, .12);
    for (const v of [-.06, .02, .1]) B(C.dark, -.048, -.04, 1.555, 1.625, v - .006, v + .006);
    add(C.gold, K.ring(-.065, 1.02, .33, .075, .055, .025, 8, 'x'));
    P.many(C.plinth, K.arch(0, 1.52, .525, .525, .14, -.02, .08, 7));
    for (const s of [-1, 1]) for (let i = 0; i < 4; i++)
      B(i % 2 ? C.sand : C.plinth, -.02, i % 2 ? .065 : .085, i * .38, i * .38 + .375, s * .527, s * (i % 2 ? .635 : .667));
    B(C.plinth, .09, .34, .002, .048, -.72, .72);                               // two flat steps
    B(C.sand, 0, .09, .002, .044, -.78, .78);
    // Limestone quoins and brick relief.
    for (const s of [-1, 1]) for (let i = 0; i < 7; i++) {
      const long = i % 2 === 0;
      B(C.plinth, -(long ? .22 : .38), .035, i * .34 + .03, i * .34 + .34, s * (1.835 - (long ? .34 : .18)), s * 1.835);
    }
    for (const [v, y] of [[-1.3, .62], [-.92, .7], [-1.12, 1.36], [-.86, 2.18], [-1.38, 1.98], [1.28, .42], [1.0, .5], [.9, 2.3], [-.2, 2.28]])
      B(C.racing, -.01, .014, y, y + .085, v - .13, v + .13);
    smallWindow(P, 'v', 0, 1, -1.12, 1.62, .46, .52, C.amber, C.plinth);
    for (const u of [-1.3, -3.1]) smallWindow(P, 'u', 1.8, 1, u, 1.35, .7, .8, C.dark, C.plinth);
    B(C.plinth, -4.48, .06, 0, .22, -1.9, -.67);
    B(C.plinth, -4.48, .06, 0, .22, 1.66, 1.9);
    B(C.plinth, -4.48, -.2, 0, .22, -.67, 1.66);

    // Jettied upper floor on carved brackets.
    B(C.lime, -4.4, .35, 2.45, 4.3, -1.8, 1.8);
    B(C.beam, .29, .42, 2.45, 2.57, -1.86, 1.86);
    for (const s of [-1, 1]) B(C.beam, -4.44, .42, 2.45, 2.57, s * 1.79, s * 1.86);
    for (let i = 0; i < 12; i++) B(C.beam, .36, .46, 2.47, 2.55, -1.76 + i * .32 - .045, -1.76 + i * .32 + .045);
    for (const v of [-1.72, -.74, 1.72]) {
      for (const piece of [[[0, 2.45], [.33, 2.45], [.3, 2.36], [.14, 2.28], [0, 2.28]], [[0, 2.28], [.14, 2.28], [.07, 2.12], [0, 2.06]]])
        add(C.beam, K.extrude(piece, v - .055, v + .055, 'z'));
      add(C.gold, K.disc(.09, 2.3, v, .03, .13, 6, 'z'));
    }
    // Front framing: posts and rails, one X-brace, one curved brace.
    const F = .375;
    for (const v of [-1.75, -.87, .87, 1.75]) B(C.beam, .34, F + .02, 2.57, 4.3, v - .055, v + .055);
    for (const y of [4.2, 3.4]) B(C.beam, .34, F + .01, y, y + .09, -1.8, -.87);
    B(C.beam, .34, F + .01, 4.2, 4.3, -1.8, 1.8);
    B(C.beam, .34, F + .01, 3.36, 3.44, .87, 1.75);
    add(C.timber, K.beam([F, 2.6, -1.7], [F, 3.38, -.92], .085, .045));
    add(C.timber, K.beam([F + .012, 3.38, -1.7], [F + .012, 2.6, -.92], .085, .045));
    add(C.timber, K.tube([[F, 2.6, .94], [F, 2.98, 1.02], [F, 3.22, 1.22], [F, 3.34, 1.5], [F, 3.37, 1.7]], .048, 5));
    smallWindow(P, 'v', .35, 1, -1.31, 3.82, .42, .5, C.amber, C.timber);
    smallWindow(P, 'v', .35, 1, 1.31, 3.82, .42, .5, C.dark, C.timber);
    for (const v of [-.3, .3]) smallWindow(P, 'v', .35, 1, v, 3.82, .38, .52, C.amber, C.timber);
    B(C.beam, .34, F + .01, 3.42, 3.5, -.87, .87);
    B(C.beam, .34, F + .01, 3.5, 4.2, -.04, .04);
    for (const s of [-1, 1]) {                                                 // side walls
      for (const u of [-4.35, -2.95, -1.55, -.1]) B(C.beam, u - .055, u + .055, 2.57, 4.3, s * 1.8, s * 1.83);
      for (const y of [3.3, 4.2]) B(C.beam, -4.4, .35, y, y + .09, s * 1.8, s * 1.825);
      add(C.beam, K.beam([-4.3, 2.6, s * 1.815], [-3.0, 3.3, s * 1.815], .09, .03));
      add(C.beam, K.beam([-1.5, 3.3, s * 1.815], [-.15, 2.6, s * 1.815], .09, .03));
      smallWindow(P, 'u', s * 1.8, s, -2.25, 3.8, .55, .48, s > 0 ? C.amber : C.dark, C.timber);
    }

    // Steep main gable (ridge along v, 6.2) with swept eaves: two pitches per slope.
    const course = (a, b, v0, v1, color = C.slate) =>
      add(color, K.slab([[a[0], a[1], v0], [b[0], b[1], v0], [b[0], b[1], v1], [a[0], a[1], v1]], .12));
    for (const s of [1, -1]) {
      const ridge = [-2.02, 6.18], knee = [-2.02 + s * 1.95, 4.68], eave = [-2.02 + s * 2.66, 4.35];
      course(ridge, knee, -1.98, 1.98);
      course(knee, eave, -1.98, 1.98);
      for (let i = 1; i < 4; i++) {                                              // tile courses
        const t = i / 4, u = ridge[0] + (knee[0] - ridge[0]) * t, y = ridge[1] + (knee[1] - ridge[1]) * t;
        add(C.brick, K.beam([u, y + .012, -1.98], [u, y + .012, 1.98], .055, .03));
      }
      for (const v of [-2.0, 2.0]) {                                             // bargeboards
        add(C.timber, K.beam([ridge[0], ridge[1] - .07, v], [knee[0], knee[1] - .07, v], .06, .17));
        add(C.timber, K.beam([knee[0], knee[1] - .07, v], [eave[0], eave[1] - .07, v], .06, .17));
      }
    }
    B(C.beam, -2.1, -1.94, 6.14, 6.24, -2.02, 2.02);
    for (const v of [-2.0, 2.0]) add(C.gold, K.sphere(-2.02, 6.33, v, .09, .11, .09, 6, 4));
    for (const s of [-1, 1]) {                                                 // gable end walls
      for (const piece of [[[-4.4, 4.3], [.35, 4.3], [-.2, 4.66], [-3.86, 4.66]], [[-3.86, 4.66], [-.2, 4.66], [-2.02, 6.05]]])
        add(C.lime, K.extrude(piece, s * 1.68, s * 1.8, 'z'));
      B(C.beam, -2.08, -1.96, 4.3, 5.95, s * 1.79, s * 1.835);
      B(C.beam, -3.55, -.5, 4.82, 4.91, s * 1.79, s * 1.83);
      for (const d of [-1, 1]) add(C.beam, K.beam([-2.02 + d * 1.4, 4.34, s * 1.815], [-2.02 + d * .1, 5.5, s * 1.815], .08, .03));
      smallWindow(P, 'u', s * 1.8, s, -2.62, 5.12, .3, .3, C.amber, C.timber);
    }
    // Front cross gable, centred just south of the door.
    const gv = .35, apex = [5.72, 4.38];
    add(C.lime, K.gable(gv - 1.15, gv + 1.15, 4.3, 5.56, .22, .38, 'x'));
    for (const s of [-1, 1]) {
      add(C.slate, K.slab([[-1.9, apex[0], gv], [.64, apex[0], gv], [.64, apex[1], gv + s * 1.34], [-1.0, apex[1], gv + s * 1.34]], .12));
      add(C.timber, K.beam([.66, apex[0] - .08, gv], [.66, apex[1] - .08, gv + s * 1.36], .06, .18));
      add(C.beam, K.beam([.4, 4.36, gv + s * .95], [.4, 5.02, gv + s * .3], .08, .035));
    }
    B(C.beam, -1.9, .68, apex[0] - .06, apex[0] + .05, gv - .08, gv + .08);
    B(C.beam, .34, .42, 4.3, 4.4, gv - 1.15, gv + 1.15);
    add(C.timber, K.ring(.42, 4.86, gv, .27, .19, .08, 10, 'x'));
    add(C.amber, K.disc(.4, 4.86, gv, .19, .03, 10));
    B(C.beam, .42, .44, 4.67, 5.05, gv - .014, gv + .014);
    B(C.beam, .42, .44, 4.846, 4.874, gv - .19, gv + .19);
    add(C.gold, K.sphere(.66, 5.83, gv, .07, .1, .07, 6, 4));
    // One dormer on the north half of the front slope.
    B(C.lime, -1.1, -.42, 4.7, 5.2, -1.42, -.86);
    smallWindow(P, 'v', -.42, 1, -1.14, 4.98, .28, .28, C.amber, C.timber);
    add(C.lime, K.gable(-1.42, -.86, 5.2, 5.44, -.5, -.42, 'x'));
    for (const s of [-1, 1]) add(C.brick, K.slab([[-1.5, 5.52, -1.14], [-.3, 5.52, -1.14], [-.3, 5.19, -1.14 + s * .4], [-1.5, 5.19, -1.14 + s * .4]], .07));

    // North wing under a half-hip roof, and the great stepped chimney.
    B(C.brick, -4.0, -.45, 0, 2.3, -3.35, -1.8);
    B(C.lime, -4.0, -.45, 2.3, 2.9, -3.35, -1.8);
    B(C.beam, -4.04, -.41, 2.26, 2.36, -3.39, -1.8);
    for (const u of [-4.0, -3.1, -2.2, -1.5]) B(C.beam, u - .05, u + .05, 2.36, 2.9, -3.38, -3.35);
    add(C.slate, K.hip(-4.12, -.2, -3.55, -1.6, 2.88, 4.02, .42, .12));
    add(C.beam, K.beam([-4.14, 4.04, -2.575], [-1.0, 4.04, -2.575], .1, .09));
    add(C.lime, K.extrude([[-3.35, 2.9], [-1.8, 2.9], [-2.3, 3.6], [-2.85, 3.6]], -.58, -.45));
    smallWindow(P, 'v', -.45, 1, -2.58, 3.16, .36, .36, C.amber, C.timber);
    add(C.lime, K.extrude([[-3.4, 2.9], [-1.75, 2.9], [-2.17, 3.48], [-2.575, 3.9], [-2.98, 3.48]], -4.0, -3.87));
    B(C.beam, -4.03, -4.0, 2.9, 3.86, -2.63, -2.52);
    for (const u of [-2.3, -3.35]) smallWindow(P, 'u', -3.35, -1, u, 1.3, .58, .7, C.dark, C.plinth);
    B(C.plinth, -4.08, -.38, 0, .2, -3.42, -1.8);
    const cu = -.82, cv = -2.95;
    add(C.brick, K.box(cu, 1.35, cv - .02, .94, 2.7, .98));
    add(C.plinth, K.box(cu, 2.74, cv - .02, 1.04, .09, 1.06));
    add(C.brick, K.taperBox(cu, 2.78, cv, .9, .92, .7, .72, .45));
    add(C.brick, K.box(cu, 3.9, cv, .7, 1.34, .72));
    add(C.plinth, K.box(cu, 4.6, cv, .84, .09, .86));
    add(C.brick, K.box(cu, 5.48, cv, .58, 1.68, .58));
    for (const [y, w] of [[6.32, .7], [6.42, .82]]) add(y < 6.4 ? C.brick : C.plinth, K.box(cu, y + .05, cv, w, .1, w));
    for (const [y, v] of [[.8, -.2], [1.55, .18], [2.25, -.12], [3.5, .1], [5.1, -.08], [5.7, .12]])
      B(C.racing, cu + (y < 2.7 ? .47 : y < 4.7 ? .35 : .29), cu + (y < 2.7 ? .485 : y < 4.7 ? .365 : .305), y, y + .09, cv + v - .12, cv + v + .12);
    for (const v of [-.17, .17]) {
      add(C.coral, K.cyl(cu, 6.52, cv + v, .12, .09, .36, 8));
      add(C.coral, K.ring(cu, 6.92, cv + v, .125, .06, .08, 8));
    }
    // Ivy: three clusters climbing the chimney and the wing.
    for (const [u, y, v, r] of [[-.34, .72, -3.22, .25], [-.34, 1.1, -3.3, .18], [-.33, .4, -2.96, .17],
      [-.34, 2.05, -2.7, .2], [-.36, 2.42, -2.62, .15], [-.46, 2.62, -3.08, .14],
      [-1.55, .55, -3.4, .26], [-1.75, .95, -3.4, .18]])
      add(C.ivy, K.sphere(u, y, v, v > -3.35 ? r * .55 : r, r, v > -3.35 ? r : r * .55, 7, 4));   // flat to its wall
    add(C.ivy, K.tube([[-.34, .1, -3.1], [-.34, .7, -3.22], [-.34, 1.4, -3.06], [-.34, 2.05, -2.72], [-.36, 2.6, -2.62]], .022, 4));

    // Rear brewhouse lean-to.
    add(C.brick, K.hull([[-6.1, 0, -1.3], [-4.4, 0, -1.3], [-4.4, 0, 1.5], [-6.1, 0, 1.5]],
      [[-6.1, 1.8, -1.3], [-4.4, 2.3, -1.3], [-4.4, 2.3, 1.5], [-6.1, 1.8, 1.5]]));
    add(C.slate, K.slab([[-6.18, 1.89, -1.38], [-4.4, 2.42, -1.38], [-4.4, 2.42, 1.58], [-6.18, 1.89, 1.58]], .11));
    smallWindow(P, 'u', 1.5, 1, -5.25, 1.2, .55, .5, C.amber, C.timber);
    smallWindow(P, 'v', -6.1, -1, .1, 1.1, .7, .55);
    barrel(P, -5.6, -1.12, .16, .5);

    // Wide board under the front gable on an iron yoke.
    const su = signBoard(P, 'liars-tavern', C.gold);
    B(C.dark, .35, su + .03, 3.42, 3.47, -.86, .86);
    for (const v of [-.62, .62]) {
      B(C.dark, su - .05, su - .02, 3.32, 3.44, v - .016, v + .016);
      add(C.dark, K.tube([[.37, 3.78, v], [su - .02, 3.7, v], [su + .02, 3.56, v], [su - .02, 3.46, v]], .017, 4));
    }
    for (const v of [-.86, .86]) add(C.gold, K.sphere(su + .02, 3.45, v, .04, .04, .04, 6, 4));
    for (const v of [-.85, .85]) lantern(P, .14, 2.27, v);
    // Faceted bow window round the jewel pane (v .75..1.55).
    paneFrame(P, C.timber, .75, 1.55, .925, 2.075, .055);
    for (const [v0, v1] of [[.68, .75], [1.55, 1.62]]) {
      const inner = v0 < 1 ? v1 : v0, outer = v0 < 1 ? v0 : v1;
      add(C.beam, K.beam([.02, .84, outer], [.02, 2.16, outer], .03, .03));
      add(C.beam, K.beam([.135, .9, inner + (v0 < 1 ? -.012 : .012)], [.135, 2.1, inner + (v0 < 1 ? -.012 : .012)], .025));
    }
    for (const v of [1.015, 1.285]) B(C.beam, .112, .128, .925, 2.075, v - .009, v + .009);
    for (const y of [1.3, 1.69]) B(C.beam, .114, .13, y - .009, y + .009, .75, 1.55);
    add(C.slate, K.hull([[0, 2.16, .66], [.21, 2.16, .72], [.21, 2.16, 1.58], [0, 2.16, 1.64]],
      [[0, 2.34, .72], [.05, 2.34, .78], [.05, 2.34, 1.52], [0, 2.34, 1.58]]));
    add(C.beam, K.extrude([[.72, .845], [1.58, .845], [1.42, .66], [.88, .66]], 0, .11));
    threshold(P, C.brick);
    // Props at the south corner: a barrel, a candle and three fanned cards.
    const prop = { prop: true }, bu = .3, bv = 2.1;
    add(C.timber, K.lathe([[0, 0], [.22, 0], [.27, .22], [.27, .48], [.22, .7], [0, .7]], 12, bu, 0, bv), prop);
    for (const y of [.13, .57]) add(C.dark, K.ring(bu, y, bv, .272, .23, .045, 12), prop);
    add(C.trim, K.cyl(bu - .07, .7, bv - .07, .035, .032, .2, 8), prop);
    add(C.amber, gem(bu - .07, .945, bv - .07, .028, .09), prop);
    add(C.gold, K.cyl(bu - .07, .7, bv - .07, .07, .07, .018, 8), prop);
    for (const [i, a] of [[0, -.45], [1, 0], [2, .45]]) {
      const c = Math.cos(a), s = Math.sin(a), u = bu + .08 + i * .012;
      const pt = (x, y) => [bv + .04 + x * c + y * s, .705 + y * c - x * s];
      add(C.trim, K.extrude([pt(-.07, 0), pt(.07, 0), pt(.07, .22), pt(-.07, .22)], u, u + .008), prop);
      add(i === 1 ? C.brick : C.dark, K.extrude([pt(0, .075), pt(.032, .115), pt(0, .155), pt(-.032, .115)], u + .009, u + .012), prop);
    }
  }

  // ============================================================ 男生女生向前冲: aquapark gatehouse
  const waveY = v => 3.62 + .2 * v / 1.9 + .14 * (1 - Math.cos(2 * Math.PI * 3 * (v + 1.9) / 3.8));
  function splash(bin) {
    const P = pen(bin, 'splash-dash'), { B, add } = P;
    B(C.lime, -4, -.18, 0, 2.8, -1.7, 1.7);
    facade(P, C.lime, -.18, -1.7, 1.7, 0, 2.8, [[-.53, .53, 0, 2.05]]);
    B(C.dark, -.18, -.165, 0, 2.05, -.53, .53);
    // Double swing door with round windows and a wave rail.
    for (const s of [-1, 1]) {
      B(C.aqua, -.14, -.09, .02, 2.03, s * .012, s * .49);
      add(C.trim, K.ring(-.08, 1.5, s * .25, .15, .105, .03, 10, 'x'));
      add(C.dark, K.disc(-.085, 1.5, s * .25, .105, .012, 10));
      add(C.gold, K.beam([-.06, .85, s * .08], [-.06, 1.15, s * .08], .03));
      for (let i = 0; i < 4; i++) add(C.trim, K.beam([-.082, i % 2 ? .46 : .55, s * (.05 + i * .11)], [-.082, i % 2 ? .55 : .46, s * (.16 + i * .11)], .035, .012));
    }
    for (const s of [-1, 1]) B(C.coral, -.02, .09, 0, 2.07, s * .53, s * .63);
    // Thirteen voussoirs, coral and cream; a sunburst tympanum inside.
    K.arch(0, 2.07, .6, .6, .27, -.02, .1, 13).forEach((stone, i) => add(i % 2 ? C.trim : C.coral, stone));
    add(C.frost, K.archPanel(0, 2.07, .6, .6, 0, .03, 10));
    for (let i = 1; i < 6; i++) {
      const a = i * Math.PI / 6;
      add(C.gold, K.beam([.045, 2.09, 0], [.045, 2.09 + .55 * Math.sin(a), .55 * Math.cos(a)], .035, .02));
    }
    B(C.trim, 0, .12, 2.056, 2.1, -.9, .9);
    for (let i = 0; i <= 10; i++) {
      const a = i / 10 * Math.PI;
      add(C.amber, K.sphere(.125, 2.095 + .93 * Math.sin(a), .93 * Math.cos(a), .038, .038, .038, 6, 4));
    }
    // Porthole: a coral life ring in front of the live pane, with cream grab bands.
    const lifeRing = (u, y, v, r0, r1, t, seg = 12) => {
      for (let i = 0; i < seg; i++) {
        const a0 = i / seg * Math.PI * 2, a1 = (i + 1) / seg * Math.PI * 2;
        const pt = (a, r) => [v + r * Math.cos(a), y + r * Math.sin(a)];
        add(i % 3 ? C.coral : C.trim, K.extrude([pt(a0, r0), pt(a0, r1), pt(a1, r1), pt(a1, r0)], u, u + t));
      }
    };
    lifeRing(.105, 1.6, 1.1, .43, .56, .08);
    add(C.plinth, K.ring(.185, 1.6, 1.1, .455, .43, .02, 12, 'x'));
    for (const a of [.785, 2.356, 3.927, 5.498])
      add(C.gold, K.disc(.19, 1.6 + .495 * Math.sin(a), 1.1 + .495 * Math.cos(a), .03, .025, 6));
    // North of the door: a course map board.
    B(C.timber, 0, .06, .95, 1.92, -1.45, -.8);
    B(C.trim, .06, .075, 1.01, 1.86, -1.39, -.86);
    for (const [y, v0, v1, color] of [[1.66, -1.32, -.95, C.coral], [1.42, -1.28, -1.0, C.gold], [1.18, -1.34, -.92, C.aqua]])
      B(color, .075, .09, y, y + .09, v0, v1);
    add(C.coral, K.tube([[.095, 1.2, -1.34], [.095, 1.45, -1.05], [.095, 1.55, -1.26], [.095, 1.78, -.96]], .018, 4));
    add(C.gold, K.sphere(.1, 1.8, -.94, .045, .045, .045, 6, 4));
    // Plinth, side windows and a coral waist band.
    B(C.plinth, -4.08, .08, 0, .28, -1.78, -.63);
    B(C.plinth, -4.08, .08, 0, .28, .63, 1.78);
    B(C.plinth, -4.08, -.2, 0, .28, -.63, .63);
    for (const s of [-1, 1]) {
      for (const u of [-1.05, -2.95]) {
        add(C.coral, K.ring(u, 1.65, s * 1.73, .38, .28, .06, 12, 'z'));
        add(C.frost, K.disc(u, 1.65, s * 1.715, .28, .03, 12, 'z'));
        B(C.trim, u - .015, u + .015, 1.37, 1.93, s * 1.715, s * 1.745);
        B(C.trim, u - .28, u + .28, 1.635, 1.665, s * 1.715, s * 1.74);
      }
      B(C.coral, -4.02, .02, 2.42, 2.52, s * 1.7, s * 1.73);
      B(C.aqua, -4.02, .02, 2.56, 2.64, s * 1.7, s * 1.73);
    }
    // Two fat ringed columns like swim lanes, each with a feather flag.
    for (const v of [-1.73, 1.82]) {
      add(C.plinth, K.cyl(.01, 0, v, .165, .165, .22, 10));
      for (let i = 0; i < 6; i++) add(i % 2 ? C.trim : C.coral, K.cyl(.01, .22 + i * .43, v, .14, .14, .43, 10));
      add(C.gold, K.cyl(.01, 2.8, v, .18, .18, .09, 10));
      add(C.gold, K.sphere(.01, 3.0, v, .12, .12, .12, 8, 5));
      add(C.dark, K.cyl(.01, 3.05, v, .022, .015, 1.55, 6));
      const s = v < 0 ? -1 : 1, color = v < 0 ? C.coral : C.aqua;
      // The sail: a tall curved feather, built in strips from the pole outward.
      const edge = [[4.6, .02], [4.52, .2], [4.3, .31], [3.95, .33], [3.55, .25], [3.2, .04]];
      for (let i = 0; i + 1 < edge.length; i++) {
        const [y0, w0] = edge[i], [y1, w1] = edge[i + 1];
        add(color, K.extrude([[v, y0], [v + s * w0 * (s < 0 ? .45 : 1), y0], [v + s * w1 * (s < 0 ? .45 : 1), y1], [v, y1]], 0, .022));
      }
      add(C.trim, K.beam([.028, 3.3, v + s * .02], [.028, 4.45, v + s * .07], .04, .012));
    }
    // Wave roof: three crests rising north to south. Flat crest tops turn to cream foam.
    const N = 24;
    for (let i = 0; i < N; i++) {
      const a = -1.9 + i * 3.8 / N, b = -1.9 + (i + 1) * 3.8 / N, ya = waveY(a), yb = waveY(b);
      add(C.aqua, K.extrude([[a, ya], [b, yb], [b, yb + .14], [a, ya + .14]], -4.22, .34));
      for (const [u0, u1] of [[.34, .41], [-4.29, -4.22]])
        add(C.coral, K.extrude([[a, ya - .05], [b, yb - .05], [b, yb + .17], [a, ya + .17]], u0, u1));
      add(C.trim, K.extrude([[a, ya - .1], [b, yb - .1], [b, yb - .05], [a, ya - .05]], .33, .39));
      const ca = Math.max(-1.7, a), cb = Math.min(1.7, b);
      if (cb > ca) for (const [u0, u1] of [[-.16, 0], [-4, -3.84]])
        add(C.lime, K.extrude([[ca, 2.8], [cb, 2.8], [cb, waveY(cb)], [ca, waveY(ca)]], u0, u1));
    }
    for (const s of [-1, 1]) {
      B(C.lime, -3.84, -.16, 2.8, waveY(s * 1.7), s * 1.54, s * 1.7);
      for (const u of [-1.05, -2.95]) add(C.frost, K.disc(u, 3.03, s * 1.71, .15, .03, 10, 'z'));
      for (const u of [-1.05, -2.95]) add(C.coral, K.ring(u, 3.03, s * 1.715, .2, .15, .05, 10, 'z'));
    }
    B(C.trim, -4.02, .04, 2.77, 2.84, -1.74, 1.74);
    signBoard(P, 'splash-dash', C.gold);
    threshold(P, C.coral);

    // ---- the pool: raised cream kerb, real water, lane ropes, blocks and a crossbar gate
    const u0 = -7.05, u1 = -.75, v0 = 2.15, v1 = 5.45;
    B(C.lime, u0, u1, 0, .45, v0, v0 + .25);
    B(C.lime, u0, u1, 0, .45, v1 - .25, v1);
    B(C.lime, u0, u0 + .25, 0, .45, v0 + .25, v1 - .25);
    B(C.lime, u1 - .25, u1, 0, .45, v0 + .25, v1 - .25);
    for (const [a, b, c, d] of [[u0, u1, v0, v0 + .25], [u0, u1, v1 - .25, v1], [u0, u0 + .25, v0 + .25, v1 - .25], [u1 - .25, u1, v0 + .25, v1 - .25]])
      B(C.trim, a - .02, b + .02, .45, .5, c - .02, d + .02);
    add(C.pool, [K.face([u0 + .25, .32, v0 + .25], [u0 + .25, .32, v1 - .25], [u1 - .25, .32, v1 - .25], [u1 - .25, .32, v0 + .25])], { water: true });
    B(C.sea, u0 + .25, u1 - .25, .355, .39, v0 + .25, v0 + .275);
    B(C.sea, u0 + .25, u1 - .25, .355, .39, v1 - .275, v1 - .25);
    B(C.sea, u0 + .25, u0 + .275, .355, .39, v0 + .275, v1 - .275);
    B(C.sea, u1 - .275, u1 - .25, .355, .39, v0 + .275, v1 - .275);
    for (let lane = 0; lane < 4; lane++) {
      const v = 3.0 + lane * .58;
      add(C.dark, K.beam([-3.5, .345, v], [-1.0, .345, v], .018));
      for (let i = 0; i < 9; i++) add((i + lane) % 2 ? C.trim : C.coral, K.disc(-3.35 + i * .27, .35, v, .065, .16, 6));
    }
    for (const [u, v, color, ry] of [[-2.7, 3.3, C.coral, .35], [-1.65, 4.45, C.gold, -.4]]) {
      add(color, K.box(u, .45, v, .52, .26, .52, ry));
      add(C.trim, K.box(u, .59, v, .4, .025, .4, ry));
    }
    for (const v of [3.55, 4.75]) add(C.trim, K.cyl(-2.15, .32, v, .05, .05, .78, 8));
    for (let i = 0; i < 6; i++) add(i % 2 ? C.trim : C.coral, K.disc(-2.15, 1.04, 3.65 + i * .2, .075, .2, 8, 'z'));
    for (const v of [3.55, 4.75]) add(C.gold, K.sphere(-2.15, 1.14, v, .08, .08, .08, 6, 4));
    add(C.coral, K.ring(-.74, .25, 4.2, .2, .11, .06, 10, 'x'));               // a ring hung on the kerb

    // ---- slide tower, striped tent and the golden bell 金钟
    const tu = -5.4, tv = 3.2;
    for (const a of [-.72, .72]) for (const b of [-.72, .72]) add(C.trim, K.beam([tu + a, .1, tv + b], [tu + a * .86, 4.6, tv + b * .86], .13));
    for (const [y, k] of [[1.7, .69], [3.2, .65]]) for (const s of [-1, 1]) {
      add(C.trim, K.beam([tu - k, y, tv + s * k], [tu + k, y, tv + s * k], .07));
      add(C.trim, K.beam([tu + s * k, y, tv - k], [tu + s * k, y, tv + k], .07));
      add(C.coral, K.beam([tu - k, y - 1.3, tv + s * (k + .02)], [tu + k, y, tv + s * (k + .02)], .045));
      add(C.coral, K.beam([tu + s * (k + .02), y - 1.3, tv + k], [tu + s * (k + .02), y, tv - k], .045));
    }
    add(C.timber, K.cyl(tu, 4.55, tv, 1.05, 1.05, .14, 8, Math.PI / 8));
    add(C.coral, K.ring(tu, 4.6, tv, 1.09, 1.0, .09, 8, 'y', Math.PI / 8));
    const rail = [];
    for (let i = 0; i < 8; i++) {
      const a = Math.PI / 8 + i * Math.PI / 4;
      rail.push([tu + Math.cos(a) * .98, 5.12, tv + Math.sin(a) * .98]);
      add(C.trim, K.beam([tu + Math.cos(a) * .98, 4.69, tv + Math.sin(a) * .98], rail[i], .05));
    }
    for (let i = 0; i < 8; i++) if (i !== 5) add(C.coral, K.beam(rail[i], rail[(i + 1) % 8], .055));   // gap at the slide mouth
    for (const a of [-.55, .55]) for (const b of [-.55, .55]) add(C.trim, K.cyl(tu + a, 4.69, tv + b, .04, .04, .78, 8));
    for (let i = 0; i < 12; i++) {
      const a0 = i / 12 * Math.PI * 2, a1 = (i + 1) / 12 * Math.PI * 2;
      const p = (a, r, y) => [tu + Math.cos(a) * r, y, tv + Math.sin(a) * r], color = i % 2 ? C.trim : C.coral;
      add(color, K.convex([[p(a0, 1.05, 5.4), p(a1, 1.05, 5.4), p(a1, .2, 6.0), p(a0, .2, 6.0)],
        [p(a0, 1.05, 5.4), p(a1, 1.05, 5.4), [tu, 5.45, tv]], [p(a0, .2, 6.0), p(a1, .2, 6.0), [tu, 5.45, tv]],
        [p(a0, 1.05, 5.4), p(a0, .2, 6.0), [tu, 5.45, tv]], [p(a1, 1.05, 5.4), p(a1, .2, 6.0), [tu, 5.45, tv]]]));
      const am = (a0 + a1) / 2;
      add(color, K.extrude([[tu + Math.cos(am) * 1.02 - .12, 5.42], [tu + Math.cos(am) * 1.02 + .12, 5.42], [tu + Math.cos(am) * 1.02, 5.24]],
        tv + Math.sin(am) * 1.02 - .012, tv + Math.sin(am) * 1.02 + .012, 'z'));
    }
    add(C.gold, K.cyl(tu, 5.95, tv, .22, .22, .08, 10));
    for (const s of [-1, 1]) add(C.dark, K.beam([tu, 6.0, tv + s * .2], [tu, 6.66, tv + s * .2], .045));
    add(C.dark, K.beam([tu, 6.66, tv - .23], [tu, 6.66, tv + .23], .055));
    add(C.gold, K.lathe([[0, .02], [.2, 0], [.185, .06], [.14, .12], [.115, .3], [.07, .38], [0, .4]], 12, tu, 6.17, tv));
    add(C.gold, K.sphere(tu, 6.14, tv, .045, .045, .045, 6, 4));
    add(C.gold, K.sphere(tu, 6.745, tv, .055, .055, .055, 6, 4));
    for (let i = 0; i < 11; i++) B(C.trim, tu - 1.02, tu - .98, .5 + i * .36, .54 + i * .36, tv - .24, tv + .24);   // ladder
    for (const v of [-.26, .26]) add(C.coral, K.beam([tu - 1.0, .3, tv + v], [tu - 1.0, 4.62, tv + v], .05));
    // The coral half-pipe: 1¼ turns down from the deck, then a run-out into the pool.
    const R = 1.3, path = [];
    for (let i = 0; i <= 30; i++) {
      const t = i / 30, a = -2.5 * Math.PI * (1 - t);
      path.push([tu + R * Math.cos(a), 4.42 - 3.75 * t, tv + R * Math.sin(a)]);
    }
    path.push([tu + R, .52, tv + .45], [tu + R + .08, .42, tv + .95], [tu + R + .25, .4, tv + 1.35]);
    const pipe = K.trough(path, .34, .05, 6, 1.7);
    add(C.coral, pipe.outer);
    add(C.soft, pipe.inner);
    add(C.trim, pipe.rim);
    for (const i of [7, 13, 19, 25]) {
      const p = path[i];
      add(C.trim, K.beam([tu + (p[0] - tu) * .5, p[1] - .02, tv + (p[2] - tv) * .5], [p[0], p[1] - .02, p[2]], .06));
    }

    // ---- pump house: low, louvred, aqua roof
    B(C.lime, -6.55, -4.15, 0, 1.6, -1.35, 1.35);
    B(C.plinth, -6.63, -4.07, 0, .2, -1.43, 1.43);
    for (const s of [-1, 1]) for (let i = 0; i < 5; i++) {
      add(C.timber, K.beam([-6.1, .5 + i * .18, s * 1.37], [-4.6, .5 + i * .18, s * 1.37], .04, .07));
    }
    for (let i = 0; i < 5; i++) add(C.timber, K.beam([-6.57, .5 + i * .18, -.8], [-6.57, .5 + i * .18, .8], .04, .07));
    add(C.aqua, K.hull([[-6.7, 1.6, -1.5], [-4.02, 1.6, -1.5], [-4.02, 1.6, 1.5], [-6.7, 1.6, 1.5]],
      [[-5.6, 2.5, -.4], [-5.1, 2.5, -.4], [-5.1, 2.5, .4], [-5.6, 2.5, .4]]));
    B(C.coral, -6.72, -4.0, 1.57, 1.65, -1.52, 1.52);
    add(C.gold, K.sphere(-5.35, 2.58, 0, .12, .12, .12, 6, 4));
    add(C.slate, K.tube([[-5.0, .3, 1.4], [-5.0, .3, 1.8], [-5.0, .4, 2.2]], .09, 8));
  }

  // ============================================================ 冰火 · 元素神庙: one temple, two halves
  function fireIce(bin) {
    const P = pen(bin, 'fire-ice'), { B, add } = P;
    // s = -1 north (basalt and ember), s = +1 south (marble and frost): mirror images.
    for (const s of [-1, 1]) {
      const stone = s < 0 ? C.basalt : C.marble, accent = s < 0 ? C.brick : C.frost, glow = s < 0 ? C.lava : C.ice;
      // A block of this half from v .08 (the seam) out to a battered outer face.
      const tier = (color, u0, u1, y0, y1, w0, w1, inner = .08) => add(color, K.hull(
        [[u0, y0, s * inner], [u1, y0, s * inner], [u1, y0, s * w0], [u0, y0, s * w0]],
        [[u0, y1, s * inner], [u1, y1, s * inner], [u1, y1, s * w1], [u0, y1, s * w1]]));
      // Tier 1: the core behind the portal, its front skin, and a set-back wing.
      tier(stone, -5.0, -.5, 0, 2.6, 1.8, 1.8);
      tier(stone, -.5, 0, 0, 2.6, 1.8, 1.72, .62);
      tier(stone, -4.9, -.46, 0, 2.5, 2.82, 2.62, 1.7);
      tier(accent, -4.96, -.4, 2.5, 2.6, 2.7, 2.7, 1.7);
      tier(stone, -4.6, -.72, 2.6, 3.8, 2.2, 2.02);
      tier(accent, -4.66, -.66, 3.8, 3.9, 2.1, 2.1);
      tier(stone, -4.0, -1.25, 3.9, 4.9, 1.52, 1.34);
      tier(accent, -4.06, -1.19, 4.9, 5.0, 1.44, 1.44);
      // The portal bay stays flush with the front up to 4.4.
      tier(stone, -.75, -.01, 2.42, 4.4, 1.14, .98);
      tier(accent, -.79, .06, 4.4, 4.52, 1.06, 1.06);
      for (let i = 0; i < 3; i++) add(accent, K.box(-.06, 4.6, s * (.28 + i * .3), .18, .16, .18));
      add(accent, K.box(-.8, 2.66, s * 1.92, .3, .12, .3));
      // Plinth and pilaster relief so no side wall runs bare.
      tier(C.plinth, -5.08, -.44, 0, .16, 2.9, 2.9, 1.75);
      for (const u of [-1.2, -2.7, -4.2]) {
        add(accent, K.beam([u, .16, s * 2.84], [u, 2.5, s * 2.66], .22, .07));
        add(C.dark, K.box(u - .7, 1.35, s * 2.74, .32, .42, .06));
        add(C.gold, gem(u - .7, 1.35, s * 2.79, .08, .2));
      }
      for (const u of [-1.6, -3.4]) add(accent, K.beam([u, 2.6, s * 2.21], [u, 3.8, s * 2.04], .18, .06));
      // Rear face: a niche for each element.
      B(C.dark, -5.02, -5.0, .5, 1.9, s * .5, s * 1.3);
      for (const v of [.44, 1.36]) B(accent, -5.07, -5.0, .4, 2.0, s * v - .06, s * v + .06);
      add(glow, gem(-5.05, 1.2, s * .9, .12, .4));
      // Inclined jamb and one lintel stone of the trilithon.
      add(accent, K.hull([[-.5, 0, s * .53], [.11, 0, s * .53], [.11, 0, s * .76], [-.5, 0, s * .76]],
        [[-.5, 2.07, s * .53], [.1, 2.07, s * .53], [.1, 2.07, s * .68], [-.5, 2.07, s * .68]]));
      B(accent, -.3, .13, 2.07, 2.42, s * .012, s * .86);
      B(C.gold, .13, .145, 2.19, 2.3, s * .1, s * .72);
      B(C.plinth, -.2, .14, 0, .1, s * .53, s * .8);
      // Three engaged columns.
      for (const v of [.9, 1.28, 1.66]) {
        const z = s * v;
        add(C.plinth, K.box(.02, .09, z, .3, .18, .3));
        if (s < 0) {                                              // fire: square, fluted, ember capital
          add(C.basalt, K.box(.02, 1.27, z, .21, 2.18, .21));
          for (const d of [-.05, .05]) B(C.dark, .125, .138, .3, 2.24, z + d - .016, z + d + .016);
          for (const y of [.3, 2.26]) add(C.brick, K.box(.02, y, z, .25, .07, .25));
          add(C.brick, K.taperBox(.02, 2.34, z, .21, .21, .32, .32, .16));
          add(C.lava, K.box(.02, 2.535, z, .24, .07, .24));
          add(C.dark, K.box(.02, 2.59, z, .3, .04, .3));
        } else {                                                  // ice: hexagonal, tapering, crystal capital
          add(C.marble, K.cyl(.02, .18, z, .14, .095, 2.14, 6));
          for (const [y, r] of [[.3, .15], [1.25, .128], [2.2, .11]]) add(C.frost, K.ring(.02, y, z, r, r - .05, .07, 6));
          add(C.frost, K.cyl(.02, 2.32, z, .1, .17, .14, 6));
          add(C.ice, gem(.02, 2.6, z, .11, .28));
          for (const d of [-.11, .11]) add(C.ice, gem(.05, 2.52, z + d, .045, .14));
        }
      }
      // Surface story: lava seams down the north tiers, frost seams mirroring them exactly.
      const seam = pts => {
        for (let i = 0; i + 1 < pts.length; i++) add(glow, K.beam([pts[i][0], pts[i][1], s * pts[i][2]],
          [pts[i + 1][0], pts[i + 1][1], s * pts[i + 1][2]], .045, .02));
      };
      seam([[-1.235, 4.9, .9], [-1.235, 4.55, 1.02], [-1.235, 4.28, .86], [-1.235, 3.92, 1.06]]);
      seam([[-.705, 3.78, 1.45], [-.705, 3.42, 1.72], [-.705, 3.1, 1.56], [-.705, 2.62, 1.82]]);
      seam([[-.445, 2.46, 1.98], [-.445, 1.9, 2.34], [-.445, 1.36, 2.12], [-.445, .82, 2.46], [-.445, .2, 2.34]]);
      seam([[.008, 4.34, .62], [.008, 3.98, .84], [.008, 3.6, .76], [.008, 3.2, .94], [.008, 2.64, .84]]);
      // Sun and moon joined: a two-colour disc framing the live pane.
      const half = (u0, u1, r0, r1, color, n = 8) => {
        for (let i = 0; i < n; i++) {
          const a0 = -Math.PI / 2 + i * Math.PI / n, a1 = a0 + Math.PI / n;
          const pt = (a, r) => [s * r * Math.cos(a), 3.75 + r * Math.sin(a)];
          add(color, K.extrude([pt(a0, r0), pt(a0, r1), pt(a1, r1), pt(a1, r0)], u0, u1));
        }
      };
      half(0, .1, .58, .66, C.dark);
      half(.1, .17, .42, .66, s < 0 ? C.coral : C.frost);
      half(.17, .19, .43, .47, s < 0 ? C.gold : C.marble);
      half(.17, .185, .61, .65, C.gold);
      for (let i = 0; i < 4; i++) {
        const a = -1.1 + i * .73, c = Math.cos(a), t = Math.sin(a);
        add(s < 0 ? C.gold : C.marble, K.extrude([[s * (.65 * c - .07 * t), 3.75 + .65 * t + .07 * c],
          [s * (.65 * c + .07 * t), 3.75 + .65 * t - .07 * c], [s * .84 * c, 3.75 + .84 * t]], .1, .14));
      }
      // Low twin obelisk off the apron.
      const prop = { prop: true }, ov = s * 2.0;
      add(C.plinth, K.box(.4, .1, ov, .34, .2, .34), prop);
      add(stone, K.taperBox(.4, .2, ov, .24, .24, .15, .15, 1.15), prop);
      add(C.gold, K.box(.4, 1.37, ov, .19, .05, .19), prop);
      add(stone, K.taperBox(.4, 1.39, ov, .16, .16, .004, .004, .24), prop);
      add(glow, gem(.53, .9, ov, .045, .24), prop);
      // Recessed gold seam, half of it on each side of the centre line.
      for (const [u, y0, y1] of [[-.07, 2.42, 4.52], [-.76, 3.9, 4.45], [-.78, 2.6, 3.9], [-1.31, 3.9, 5.0]])
        B(C.gold, u - .12, u, y0, y1, 0, s * .03);
      B(C.gold, -.492, -.482, .02, 2.05, 0, s * .024);
      B(C.gold, -4.05, -1.19, 4.97, 5.012, 0, s * .03);
    }
    // Dark recess half a metre deep behind the portal, and a step of light on its floor.
    B(C.dark, -.5, -.492, 0, 2.07, -.62, -.026);
    B(C.dark, -.5, -.492, 0, 2.07, .026, .62);
    B(C.dark, -.5, -.492, 0, 2.07, -.026, .026);
    for (const s of [-1, 1]) {
      add(C.slate, K.ring(-.47, 1.2, s * .2, .11, .075, .02, 8, 'x'));
      add(s < 0 ? C.lava : C.ice, gem(-.46, 1.2, s * .2, .04, .12));
    }
    // North crown: a stepped brazier (its flame is live).
    const nu = -2.6, nv = -.78;
    add(C.basalt, K.box(nu, 5.1, nv, 1.1, .2, 1.1));
    add(C.brick, K.box(nu, 5.28, nv, .8, .16, .8));
    add(C.basalt, K.box(nu, 5.43, nv, .5, .14, .5));
    add(C.dark, K.lathe([[0, 0], [.18, 0], [.42, .22], [.46, .26], [.38, .27], [0, .18]], 10, nu, 5.5, nv));
    add(C.gold, K.ring(nu, 5.74, nv, .47, .4, .05, 10));
    add(C.lava, K.cyl(nu, 5.66, nv, .34, .34, .03, 10));
    for (const [a, b] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) {
      add(C.basalt, K.taperBox(nu + a * .62, 5.0, nv + b * .5, .16, .16, .06, .06, .45));
      add(C.lava, gem(nu + a * .62, 5.53, nv + b * .5, .05, .13));
    }
    // South crown: five leaning ice prisms to 6.2.
    for (const [u, v, r, h, lu, lv, color] of [[-2.6, .78, .24, 1.2, 0, .02, C.frost], [-2.15, .55, .15, .82, .28, -.14, C.marble],
      [-3.05, .6, .16, .9, -.3, -.08, C.frost], [-2.35, 1.12, .14, .66, .16, .14, C.frost], [-3.0, 1.1, .12, .55, -.18, .16, C.marble]]) {
      const top = [u + lu, 5.0 + h * .78, v + lv];
      add(color, K.tube([[u, 4.98, v], top], r, 6));
      add(color, K.tube([top, [u + lu * 1.3, 5.0 + h, v + lv * 1.3]], t => Math.max(.004, r * (1 - t)), 6));
      add(C.ice, K.tube([[u + .0, 5.02, v - r * .9], [top[0], top[1] - .1, top[2] - r * .9]], .018, 4));
    }
    signBoard(P, 'fire-ice', C.gold);
    threshold(P, C.gold);
  }

  // ============================================================ 砂城行动: sandstone outpost
  function arena(bin) {
    const P = pen(bin, 'starlight-arena'), { B, add } = P;
    // Battered block: front plane true, sides and back leaning in.
    add(C.sand, K.hull([[-4.0, 0, -1.78], [-.18, 0, -1.76], [-.18, 0, 1.76], [-4.0, 0, 1.78]],
      [[-3.86, 3.2, -1.66], [-.18, 3.2, -1.68], [-.18, 3.2, 1.68], [-3.86, 3.2, 1.66]]));
    facade(P, C.sand, -.18, -1.7, 1.7, 0, 3.2, [[-.53, .53, 0, 2.05]]);
    B(C.dark, -.18, -.165, 0, 2.05, -.53, .53);
    // Door: steel-teal leaves with brass studs.
    for (const s of [-1, 1]) {
      B(C.teal, -.14, -.09, .02, 2.03, s * .012, s * .5);
      for (const y of [.28, .98, 1.68]) {
        B(C.dark, -.09, -.075, y, y + .09, s * .03, s * .47);
        for (const v of [.1, .25, .4]) add(C.gold, K.disc(-.072, y + .045, s * v, .022, .012, 6));
      }
      add(C.gold, K.ring(-.068, 1.2, s * .1, .06, .04, .02, 8, 'x'));
    }
    // Pointed-arch portal in a raised frame with two-tone voussoirs.
    for (const s of [-1, 1]) for (let i = 0; i < 5; i++)
      B(i % 2 ? C.sandDark : C.plinth, -.02, .1, i * .4, i * .4 + .398, s * .53, s * (i % 2 ? .7 : .74));
    K.pointed(0, 2.0, .53, .33, .16, -.02, .1, 5).forEach((stone, i) => add(i % 2 ? C.sandDark : C.plinth, stone));
    for (const s of [-1, 1]) {
      add(C.sand, K.extrude([[s * .53, 2.05], [s * .53, 2.3], [s * .2, 2.3]], -.18, -.01));
      B(C.amber, -.02, .0, .35, 1.75, s * .5, s * .525);                        // amber reveal
    }
    // Cloth awning over the portal, sandy red, falling outward but never under 2.46.
    for (let i = 0; i < 8; i++) {
      const v0 = -.88 + i * .22, v1 = v0 + .22;
      add(i % 2 ? C.soft : C.racing, K.slab([[0, 2.645, v0], [.82, 2.495, v0], [.82, 2.495, v1], [0, 2.645, v1]], .03));
    }
    add(C.timber, K.beam([.8, 2.482, -.9], [.8, 2.482, .9], .04));
    for (const v of [-.9, .9]) add(C.timber, K.beam([.02, 2.55, v], [.8, 2.48, v], .035));
    signBoard(P, 'starlight-arena', C.gold);
    for (const v of [-.6, .6]) B(C.dark, .02, .17, 3.0, 3.05, v - .03, v + .03);
    // Slim pointed window for the live pane.
    paneFrame(P, C.plinth, .825, 1.475, 1.125, 2.275, .06);
    K.pointed(1.15, 2.37, .34, .26, .09, 0, .1, 4).forEach((s, i) => add(i % 2 ? C.sandDark : C.plinth, s));
    add(C.teal, K.extrude([[.85, 2.37], [1.45, 2.37], [1.15, 2.6]], 0, .025));
    add(C.gold, gem(.05, 2.47, 1.15, .045, .13));
    // North of the door: a deep arrow slit, a lamp and stone courses.
    smallWindow(P, 'v', 0, 1, -1.18, 1.55, .16, .8, C.dark, C.plinth);
    lantern(P, .16, 2.18, -1.18);
    for (const [y, v] of [[.55, -1.35], [.9, -.95], [2.5, -1.3], [2.85, -1.05], [2.7, 1.3], [.55, 1.25], [2.95, .2]])
      B(C.sandDark, -.005, .022, y, y + .11, v - .17, v + .17);
    B(C.plinth, -4.08, .08, 0, .26, -1.84, -.75);
    B(C.plinth, -4.08, .08, 0, .26, .75, 1.82);
    B(C.plinth, -4.08, -.2, 0, .26, -.75, .75);
    // Corner buttresses.
    for (const s of [-1, 1]) add(C.sandDark, K.taperBox(-.13, .26, s * 1.68, .34, .3, .24, .18, 2.9, 0, -.02, -s * .05));
    // Cornice and crenellated parapet.
    B(C.plinth, -3.94, .07, 3.14, 3.26, -1.76, 1.76);
    add(C.sand, [K.crenels(-.12, -1.74, -.12, 1.74, 3.26, .36, .2),
      K.crenels(-3.82, -1.62, -3.82, 1.62, 3.26, .36, .2),
      K.crenels(-3.6, -1.62, -.34, -1.62, 3.26, .36, .2), K.crenels(-3.6, 1.62, -.34, 1.62, 3.26, .36, .2)].flat());
    // A faded painted target on the north wall, and a window beside it.
    const flat = (color, r0, r1, u, y, v) => add(color, K.ring(u, y, v, r1, r0, .03, 12, 'z'));
    flat(C.soft, .34, .46, -1.2, 1.55, -1.752);
    flat(C.trim, .21, .34, -1.2, 1.55, -1.752);
    flat(C.soft, .09, .21, -1.2, 1.55, -1.752);
    add(C.trim, K.disc(-1.2, 1.55, -1.752, .09, .03, 10, 'z'));
    for (const [u, y] of [[-1.05, 1.75], [-1.38, 1.4], [-.92, 1.28]]) add(C.dark, K.disc(u, y, -1.775, .028, .02, 6, 'z'));
    smallWindow(P, 'u', -1.73, -1, -2.9, 1.7, .5, .7, C.dark, C.plinth);
    B(C.sandDark, -3.9, -.2, 2.3, 2.4, -1.78, -1.69);

    // Octagonal drum, teal dome, brass collar, ball and crescent.
    const du = -2.0, oct = Math.PI / 8;
    add(C.plinth, K.cyl(du, 3.2, 0, 1.82, 1.82, .14, 8, oct));
    add(C.sand, K.cyl(du, 3.34, 0, 1.74, 1.7, .86, 8, oct));
    add(C.plinth, K.cyl(du, 4.18, 0, 1.82, 1.82, .14, 8, oct));
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4, c = Math.cos(a), s = Math.sin(a), r = 1.595;
      const at = (t, y, o = 0) => [du + c * (r + o) - s * t, y, s * (r + o) + c * t];
      add(C.dark, K.beam(at(0, 3.5), at(0, 3.95), .24, .05));
      add(C.amber, K.beam(at(0, 3.54, .035), at(0, 3.9, .035), .13, .02));
      for (const d of [-.15, .15]) add(C.plinth, K.beam(at(d, 3.46, .03), at(d, 3.98, .03), .07));
      add(C.sandDark, K.tube([at(-.17, 3.98, .03), at(-.09, 4.08, .03), at(0, 4.13, .03), at(.09, 4.08, .03), at(.17, 3.98, .03)], .035, 4));
    }
    const lat = .93;                                                           // where the brass cap takes over
    add(C.teal, K.dome(du, 4.3, 0, 1.65, 1.68, 16, 5, 0, lat));
    add(C.sea, K.dome(du, 4.3, 0, 1.665, 1.695, 16, 1, .8, .86));
    add(C.gold, K.dome(du, 4.3, 0, 1.68, 1.71, 16, 3, lat, Math.PI / 2));
    add(C.gold, K.ring(du, 4.3 + 1.68 * Math.sin(lat), 0, 1.65 * Math.cos(lat) + .09, 1.65 * Math.cos(lat) - .08, .1, 16));
    add(C.gold, K.ring(du, 4.34, 0, 1.72, 1.55, .08, 16));
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4 + oct;
      add(C.gold, K.tube(Array.from({ length: 6 }, (_, k) => {
        const t = k / 5 * lat;
        return [du + Math.cos(a) * 1.665 * Math.cos(t), 4.3 + 1.69 * Math.sin(t), Math.sin(a) * 1.665 * Math.cos(t)];
      }), .028, 4));
    }
    add(C.gold, K.cyl(du, 5.98, 0, .2, .09, .16, 10));
    add(C.gold, K.sphere(du, 6.27, 0, .15, .15, .15, 10, 6));
    add(C.gold, K.cyl(du, 6.38, 0, .03, .03, .14, 6));
    add(C.gold, K.tube(Array.from({ length: 11 }, (_, i) => {
      const a = -.35 - i / 10 * (Math.PI * 2 - 1.9);
      return [du, 6.72 + Math.sin(a) * .2, Math.cos(a) * .2];
    }), t => .012 + .042 * Math.sin(Math.PI * t), 6));

    // Watchtower at the south-east corner.
    const tu = -4.5, tv = 2.68;
    add(C.plinth, K.box(tu, .18, tv, 1.92, .36, 1.92));
    add(C.sand, K.taperBox(tu, .36, tv, 1.76, 1.76, 1.42, 1.42, 5.24));
    for (const [y, w] of [[2.1, 1.7], [3.9, 1.6]]) add(C.sandDark, K.box(tu, y, tv, w, .1, w));
    for (const [y, o] of [[1.4, .84], [3.0, .79], [4.75, .73]]) {
      smallWindow(P, 'v', tu + o, 1, tv, y, .18, .5, C.amber, C.plinth);
      smallWindow(P, 'u', tv + o, 1, tu, y, .18, .5, C.dark, C.plinth);
    }
    for (const s of [-1, 1]) for (const t of [-.45, 0, .45]) {
      add(C.sandDark, K.taperBox(tu + s * .74, 5.3, tv + t, .1, .16, .34, .16, .3, 0, s * .1));
      add(C.sandDark, K.taperBox(tu + t, 5.3, tv + s * .74, .16, .1, .16, .34, .3, 0, 0, s * .1));
    }
    add(C.plinth, K.box(tu, 5.72, tv, 1.9, .24, 1.9));
    for (const a of [-.68, .68]) for (const b of [-.68, .68]) add(C.sand, K.box(tu + a, 6.22, tv + b, .3, .78, .3));
    for (const s of [-1, 1]) {
      K.pointed(tv, 6.26, .53, .24, .1, tu + s * .62, tu + s * .78, 4).forEach(x => add(C.sandDark, x));
      for (const side of [-1, 1]) add(C.sandDark, K.beam([tu + side * .53, 6.26, tv + s * .7], [tu, 6.54, tv + s * .7], .1));
      add(C.timber, K.beam([tu + s * .72, 6.0, tv - .55], [tu + s * .72, 6.0, tv + .55], .05));
      add(C.timber, K.beam([tu - .55, 6.0, tv + s * .72], [tu + .55, 6.0, tv + s * .72], .05));
    }
    add(C.plinth, K.box(tu, 6.66, tv, 1.82, .14, 1.82));
    add(C.sand, [K.crenels(tu - .9, tv - .8, tu + .9, tv - .8, 6.73, .27, .18, .36, .24),
      K.crenels(tu - .9, tv + .8, tu + .9, tv + .8, 6.73, .27, .18, .36, .24),
      K.crenels(tu - .8, tv - .66, tu - .8, tv + .66, 6.73, .27, .18, .36, .24),
      K.crenels(tu + .8, tv - .66, tu + .8, tv + .66, 6.73, .27, .18, .36, .24)].flat());
    add(C.amber, K.box(tu, 6.2, tv, .24, .3, .24));                             // the lantern
    add(C.dark, K.cyl(tu, 6.35, tv, .012, .012, .3, 6));
    add(C.slate, K.cyl(tu, 6.73, tv, .04, .025, .84, 8));
    for (const [y, w] of [[7.12, .46], [7.3, .3]]) B(C.slate, tu - .012, tu + .012, y, y + .024, tv - w / 2, tv + w / 2);
    add(C.gold, K.sphere(tu, 7.575, tv, .025, .025, .025, 6, 4));
    pennant(P, C.coral, tu, 7.52, tv, .66, .32);

    // South wing: a blind arcade of two arches with lattice.
    B(C.sand, -3.4, -.3, 0, 2.3, 1.7, 3.34);
    B(C.plinth, -3.46, -.14, 0, .24, 1.72, 3.4);
    B(C.plinth, -3.42, -.16, 2.3, 2.4, 1.72, 3.4);
    add(C.sand, [K.crenels(-.27, 1.8, -.27, 3.36, 2.4, .3, .18, .36, .24), K.crenels(-3.3, 3.28, -.42, 3.28, 2.4, .3, .18)].flat());
    for (const v of [1.8, 2.545, 3.29]) {
      B(C.sand, -.3, -.2, .24, 1.55, v - .09, v + .09);
      B(C.sandDark, -.3, -.17, 1.5, 1.6, v - .11, v + .11);
    }
    for (const v of [2.17, 2.92]) {
      add(C.dark, K.extrude([[v - .29, .24], [v + .29, .24], [v + .29, 1.58], [v, 1.96], [v - .29, 1.58]], -.3, -.285));
      K.pointed(v, 1.57, .28, .4, .1, -.3, -.19, 4).forEach((x, i) => add(i % 2 ? C.sandDark : C.plinth, x));
      for (let i = -1; i <= 1; i++) B(C.timber, -.28, -.255, .24, 1.75, v + i * .15 - .012, v + i * .15 + .012);
      for (const y of [.55, .9, 1.25]) B(C.timber, -.285, -.26, y - .012, y + .012, v - .27, v + .27);
    }
    for (const u of [-1.2, -2.5]) smallWindow(P, 'u', 3.34, 1, u, 1.35, .4, .62, C.dark, C.plinth);
    for (const [u, y, v, w] of [[.0, .2, 2.62, .4], [-.02, .56, 2.58, .32]]) {  // crate pair
      add(C.timber, K.box(u, y, v, w, w, w, .18));
      for (const d of [-.5, .5]) add(C.sandDark, K.box(u, y + d * w * .82, v, w + .025, .045, w + .025, .18));
    }
    // Rear compound: a wall with a broken corner and one timber shade sail.
    B(C.sand, -6.75, -6.5, 0, 1.75, -1.0, 1.62);
    for (const [v0, h] of [[-1.34, 1.35], [-1.66, .98], [-1.98, .55]]) B(C.sand, -6.75, -6.5, 0, h, v0, v0 + .34);
    for (const [u, v, ry] of [[-6.32, -1.82, .5], [-6.1, -1.55, 1.1], [-6.4, -1.45, .2]]) add(C.sandDark, K.box(u, .09, v, .26, .18, .2, ry));
    B(C.plinth, -6.78, -6.47, 1.75, 1.85, -1.0, 1.65);
    for (const v of [-.6, .3, 1.2]) B(C.sandDark, -6.775, -6.75, .7, 1.2, v - .08, v + .08);
    B(C.sand, -6.5, -4.6, 0, 1.3, 1.38, 1.6);
    for (const [u, v, h] of [[-6.3, -1.05, 2.55], [-6.3, 1.15, 2.3], [-4.35, -1.05, 2.15], [-4.35, 1.15, 2.35]])
      add(C.timber, K.cyl(u, 0, v, .055, .045, h, 8));
    add(C.lime, K.slab([[-6.34, 2.55, -1.08], [-4.3, 2.15, -1.08], [-4.3, 2.35, 1.18], [-6.34, 2.3, 1.18]], .035));
    add(C.racing, K.beam([-6.34, 2.565, -.3], [-4.3, 2.245, -.3], .22, .02));
    barrel(P, -5.9, .7, .22, .66, C.teal, C.dark);
    barrel(P, -5.95, .18, .2, .6);
    add(C.timber, K.box(-5.6, .24, -1.2, .48, .48, .48, -.3));
    // Sandbags in three courses at the south corner.
    const prop = { prop: true };
    for (const [u, y, v, ry] of [[.4, .096, 1.6, .15], [.34, .096, 1.9, -.2], [.55, .096, 1.76, 1.4],
      [.36, .25, 1.72, -.1], [.47, .25, 1.9, .9], [.46, .25, 1.6, -.8], [.38, .4, 1.66, .2], [.44, .4, 1.84, -.3]]) {
      add(y === .25 ? C.sandDark : C.plinth, K.sphere(u, y, v, .12, .095, .17, 8, 4), prop);
    }
    threshold(P, C.sandDark);
  }

  const GENERATE = Object.freeze({ 'sunset-circuit': sunset, 'liars-tavern': tavern, 'splash-dash': splash,
    'fire-ice': fireIce, 'starlight-arena': arena });

  // The one live flame on the north crown: unit-sized round the brazier's rim.
  const FLAME = Object.freeze({ x: DOORS['fire-ice'].wall + 2.6, y: G + 5.68, z: DOORS['fire-ice'].z - .78 });
  const flameItems = () => {
    const bin = K.Bin();
    bin.add(C.lava, K.lathe([[0, 0], [.2, .05], [.24, .16], [.14, .3], [0, .52]], 8, 0, 0, 0));
    bin.add(C.lava, K.lathe([[0, 0], [.09, .08], [0, .34]], 6, .15, .02, .06));
    bin.add(C.lava, K.lathe([[0, 0], [.08, .08], [0, .3]], 6, -.13, .02, -.08));
    return bin.items();
  };

  // ------------------------------------------------------------ build
  const live = () => typeof gl !== 'undefined' && !!gl && typeof createStaticBatch === 'function' &&
    typeof drawBatch === 'function';
  let bin = null, flame = null;
  const batches = PACKS.map(() => null);
  const jobs = new Map();                       // venue -> { steps still to run }
  const built = () => batches.every(Boolean) && !!flame;
  // One venue in three slices: emit its faces, then drop (in two halves) the ones nobody
  // could ever see, and hand what is left to `target`.
  function venueSteps(target, id) {
    let items = null, culls = null;
    return [
      () => {
        const one = K.Bin();
        GENERATE[id](one);
        items = one.items();
        culls = K.culler(items, G + 1.1, 2);
      },
      () => culls[0](),
      () => {
        culls[1]();
        for (const item of items) if (item.faces.length) target.put(item);
        items = culls = null;
      },
    ];
  }
  function generate(id, upto = 3) {
    if (built()) return;
    let job = jobs.get(id);
    if (!job) {
      bin ??= K.Bin();
      jobs.set(id, job = { at: 0, steps: venueSteps(bin, id) });
    }
    while (job.at < Math.min(upto, job.steps.length)) job.steps[job.at++]();
  }
  function pack(i) {
    if (batches[i]) return;
    for (const id of IDS) generate(id);
    batches[i] = createStaticBatch(bin.items(PACKS[i]));
    if (i === PACKS.length - 1) flame ??= createStaticBatch(flameItems());
    if (built()) { bin = null; jobs.clear(); }
  }
  // Each venue's three slices, then the packs by colour: warm-up runs one a frame.
  const STEPS = Object.freeze([
    ...IDS.flatMap(id => [1, 2, 3].map(upto => () => generate(id, upto))),
    ...PACKS.map((_, i) => () => pack(i)),
  ]);
  const warmSteps = () => live() ? STEPS.slice() : [];

  // ------------------------------------------------------------ draw (no per-frame allocations)
  const OPTS = Object.freeze({ group: 'town', layer: 'base' });
  const flameModel = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, FLAME.x, FLAME.y, FLAME.z, 1]);
  const FIRE_LIGHT = [1, .5, .2], ICE_LIGHT = [.45, .72, 1];
  let poolMesh = null, fireAt = null, iceAt = null;
  function lights(level) {
    if (typeof addLight !== 'function' || typeof mesh !== 'function' || level <= .02) return 0;
    if (!poolMesh) {
      const faces = [], R = 1 / Math.cos(Math.PI / 8);
      for (let k = 0; k < 8; k++) {
        const a = (k - .5) * Math.PI / 4, b = (k + .5) * Math.PI / 4;
        faces.push([[0, 1, 0], [[0, 0, 0], [R * Math.sin(a), 0, R * Math.cos(a)], [R * Math.sin(b), 0, R * Math.cos(b)], [0, 0, 0]]]);
      }
      poolMesh = mesh(faces);
      const { wall, z } = DOORS['fire-ice'];
      fireAt = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, wall - .9, G + .06, z - .9, 1]);
      iceAt = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, wall - .9, G + .06, z + .9, 1]);
    }
    addLight(poolMesh, fireAt, FIRE_LIGHT, .3 * level, 'town');
    addLight(poolMesh, iceAt, ICE_LIGHT, .28 * level, 'town');
    return 2;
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
    // The flame breathes by its matrix alone; it holds still under reduced motion.
    const calm = typeof reducedMotion === 'function' && reducedMotion();
    const t = !calm && typeof clock === 'number' && Number.isFinite(clock) ? clock : 0;
    flameModel[0] = flameModel[10] = 1 + .08 * Math.sin(t * 7.3);
    flameModel[5] = 1 + .16 * Math.sin(t * 9.1) + .07 * Math.sin(t * 15.7);
    n += drawBatch(flame, flameModel, .7 + .3 * level, OPTS);
    return n + lights(level);
  }

  // ------------------------------------------------------------ world queries
  const core = id => {
    const { wall, z, w, d } = DOORS[id];
    return { x: wall + Math.sign(wall) * w / 2, z, w, d };
  };
  // Colliders beside the core rect (town.js already holds the cottage footprints).
  function blocks(x, z, r = KID) {
    for (const id of IDS) {
      const { rects, discs } = LAYOUT[id];
      for (const [x0, x1, z0, z1] of rects) if (x > x0 - r && x < x1 + r && z > z0 - r && z < z1 + r) return true;
      for (const [cx, cz, cr] of discs) if (Math.hypot(x - cx, z - cz) < cr + r) return true;
    }
    return false;
  }
  const windows = Object.freeze(Object.fromEntries(IDS.map(id => {
    const [x, y, z, w, h, d] = LAYOUT[id].win;
    return [id, Object.freeze({ x, y: G + y, z, w, h, d })];
  })));
  const signs = Object.freeze(Object.fromEntries(IDS.map(id => {
    const [x, y, z, w, h] = LAYOUT[id].sign;
    return [id, Object.freeze({ x, y: G + y, z, w, h, ry: DOORS[id].wall < 0 ? Math.PI / 2 : -Math.PI / 2 })];
  })));
  const window_ = id => windows[id] || null;
  const sign = id => signs[id] || null;
  const door = id => DOORS[id] ? { ...DOORS[id], core: core(id), out: -Math.sign(DOORS[id].wall) } : null;
  const idOfCottage = i => IDS.find(id => LAYOUT[id].cottage === i) || null;

  // Freshly generated lists, for tests and tools; never used by draw().
  function items() {
    const all = K.Bin(), by = {};
    for (const id of IDS) {
      const one = K.Bin();
      for (const step of venueSteps(one, id)) step();
      by[id] = one.items();
      for (const item of by[id]) all.put(item);
    }
    return { by, packs: PACKS.map(colors => all.items(colors)), flame: flameItems() };
  }
  const debug = () => ({ built: built(), batches: [...batches, flame].map(b => b ? b.ranges.length : 0),
    vertices: [...batches, flame].map(b => b ? b.count : 0), pending: jobs.size });

  return Object.freeze({ LAYOUT, IDS, PALETTE: C, PACKS, GLOW, STEPS, warmSteps, draw, blocks, sign, door,
    window: window_, idOfCottage, items, debug });
})();
