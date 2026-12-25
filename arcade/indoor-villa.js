// Villa interiors: one layout table, then the geometry that fills it.
// Classic script. Nothing runs at load but data; drawing needs room.js globals.
'use strict';

const houseIndoorVilla = (() => {
  const Y2 = 5.4, PI = Math.PI;

  // ---------------------------------------------------------------- layout
  // Footprints are [x0, x1, z0, z1] in area-local metres (the hall's are world).
  const around = (x, z, hx, hz = hx) => [x - hx, x + hx, z - hz, z + hz];
  const CHAIR = { x: 8.0, z: 2.0, range: 2.7 };
  const SCREEN = { x: 10.81, y: 1.5, w: 1.2, h: .75, ry: -PI / 2 };
  const screen = (id, z) => ({ id, ...SCREEN, z,
    min: [10.76, SCREEN.y - .4, z - .62], max: [10.9, SCREEN.y + .4, z + .62] });

  const AT = {
    hall1: {
      // Hearth lounge (west rotunda) and tea conservatory (east).
      fireplace: [-9.82, -9.12, 3.1, 5.3], sofa: [-6.65, -5.75, 3.0, 5.4],
      armchairN: around(-7.9, 2.2, .45), armchairS: around(-7.9, 6.2, .45),
      banquette: [9.0, 9.82, 2.6, 5.8], teaTable: around(7.6, 4.2, .5),
      // Listening alcove (NW) and reading corner (NE).
      loveseat: around(-8.5, -8.7, .7), readingChair: around(8.6, -9.4, .48),
      readingFicus: around(9.35, -10.35, .35), readingLamp: around(7.7, -10.35, .22),
      oliveW: around(-4.6, -5, .35), oliveE: around(4.6, -5, .35),
      ficusW: around(-5.7, 12.2, .35), ficusE: around(5.7, 12.2, .35),
      // Wing nooks: a settee with a lamp at each end.
      nookW: [-15.55, -12.45, 0, .82], nookE: [12.45, 15.55, 0, .82],
      // South foyer.
      bootBench: [-6.32, -5.7, 14.5, 17.2], postConsole: [5.7, 6.32, 14.5, 17.2],
    },
    hall2: {
      settee: [9.0, 9.82, -4.5, -2.5],
      island: [-1.5, 1.5, 13.5, 15.5],
      shelvesW: [-6.32, -5.87, 12, 17], shelvesE: [5.87, 6.32, 12, 17],
      loungerW: [-4.95, -4.05, 19.1, 20.85], loungerE: [4.05, 4.95, 19.1, 20.85],
      landingBench: [-2.2, 2.2, -22.82, -22.2],
    },
    音乐室: {
      piano: [-7.6, -3.83, -1.31, 1.31], bench: around(-8.75, 0, .38, .62),
      setteeN: [.5, 3.1, -4.9, -3.9], setteeS: [.5, 3.1, 3.9, 4.9],
      coffee: around(1.8, 0, .65), vinyl: [5, 9, 4.95, 5.45],
    },
    编程室: {
      desk: [9.9, 11.1, -.4, 3.0], chair: around(9.2, 1.3, .35),
      makerBench: [1, 4, 4.2, 5.4], divider: [-4.2, -3.8, 1.6, 5.45],
      beanbagA: around(-6.0, 4.3, .6), beanbagB: around(-7.7, 4.8, .5),
    },
    日记室: {
      fireplace: [10.9, 11.45, -1.4, 1.4], chair: around(CHAIR.x, CHAIR.z, .48),
      footstool: around(8.85, 1.45, .25), lamp: around(7.2, 2.85, .2),
      desk: [.2, 3.4, 4.3, 5.4], deskChair: around(1.8, 3.6, .3),
      daybed: [2, 5.4, -5.4, -4.0], divider: [-3.8, -3.4, -5.45, -1.9],
      // The game table and its two seats (study-chess.js draws them).
      chessTable: [-7.25, -5.75, 1.75, 3.25], chessSeatA: [-6.86, -6.14, 3.34, 4.06], chessSeatB: [-6.86, -6.14, .94, 1.66],
    },
    回忆馆: {
      guestBook: [-1.76, 1.76, -3.5, -2.1], // drawn by memoryWall
      bench: [-1.6, 1.6, .2, 1.1], windowSeat: [-11.45, -10.7, .2, 3.6],
      cabinet: [-6, 6, 4.95, 5.45],
    },
  };

  const hit = (type, r, y0, y1) => [type, [r[0], y0, r[2]], [r[1], y1, r[3]]];
  const CODING = [screen('code', .55), screen('plot', 1.95)];
  const PROPS = {
    音乐室: [hit('desk', AT.音乐室.piano, 0, 1.96), hit('desk', AT.音乐室.bench, 0, .8)],
    编程室: [['screen', CODING[1].min, CODING[1].max], ['desk', CODING[0].min, CODING[0].max],
      hit('desk', AT.编程室.desk, 0, .85)],
    日记室: [hit('seat', around(CHAIR.x, CHAIR.z, .7), 0, 1.7), hit('desk', AT.日记室.desk, 0, 1.15),
      ['desk', [-2.6, .68, -5.75], [1.2, 2.95, -5.55]], // the north-wall reading screen
      hit('chess', AT.日记室.chessTable, 0, .97), hit('chess', AT.日记室.chessSeatA, 0, 1.04), hit('chess', AT.日记室.chessSeatB, 0, 1.04)],
    回忆馆: [['desk', [-1.9, 0, -3.6], [1.9, 1.15, -2.05]]],
  };

  const freeze = o => {
    for (const v of Object.values(o)) if (v && typeof v === 'object' && !Object.isFrozen(v)) freeze(v);
    return Object.freeze(o);
  };
  const LAYOUT = freeze({ footprints: AT, roomProps: PROPS, chair: CHAIR, codingScreens: CODING });

  const inside = (rects, x, z, pad) => Object.values(rects)
    .some(([x0, x1, z0, z1]) => x > x0 - pad && x < x1 + pad && z > z0 - pad && z < z1 + pad);
  const blocksHall = (x, z, level) => level === 1 ? inside(AT.hall2, x, z, .2) : inside(AT.hall1, x, z, .3);
  // Accepts (name, x, z) for the wing rooms; other areas are never blocked here.
  const blocksRoom = (name, x, z) => PROPS[name] ? inside(AT[name], x, z, .3) : false;
  const roomPropsFor = name => PROPS[name]
    ? PROPS[name].map(([type, min, max]) => [type, min.slice(), max.slice()]) : null;
  const chairSpot = () => ({ ...CHAIR });

  // ---------------------------------------------------------------- palette
  // Kept small on purpose: a static batch costs one draw per colour.
  const C = {
    oak: '#b9824f', walnut: '#5a3418', timber: '#8a5a34', floor: '#c9925c',
    plaster: '#f3e6cf', lime: '#cfc3ae', brick: '#9c4a3a', terra: '#b5654a',
    plum: '#8e4a6b', amber: '#d79a4e', sage: '#8fa58a', mauve: '#b7848c', blue: '#4f6d8c', teal: '#42736c',
    leaf: '#62874c', deepLeaf: '#416845', brass: '#d8ab55', black: '#1c1614', lamp: '#ffe2a1',
    // The study: deep walnut, warm matte, oxblood leather, banker's-lamp green.
    deepWalnut: '#3b2011', matte: '#d9c39a', leather: '#6e2f24', banker: '#2f6b4c',
  };
  const GLASS = { day: '#bfe4f7', dusk: '#ffc58f', night: '#34406e' };
  const phaseOf = hour => {
    const h = Number.isFinite(hour) ? ((hour % 24) + 24) % 24 : 12;
    return h >= 19 || h < 6 ? 'night' : h >= 16.5 || h < 8 ? 'dusk' : 'day';
  };

  // ---------------------------------------------------------------- part lists
  // A list collects boxes and curved quad meshes, each with its cut-away group.
  // `trim` marks small details that are not worth drawing on a cut wall's stump.
  function list() {
    const parts = [];
    let group = null;
    const add = {
      parts,
      group(g) { group = g; return add; },
      box(x, y, z, w, h, d, color, o) {
        parts.push({ type: 'box', x, y, z, w, h, d, color, glow: 0, g: group, ...o });
      },
      // Box given by its edges.
      span(x0, x1, y0, y1, z0, z1, color, o) {
        add.box((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, x1 - x0, y1 - y0, z1 - z0, color, o);
      },
      mesh(faces, color, glow = 0) {
        parts.push({ type: 'faces', faces, x: 0, y: 0, z: 0, w: 1, h: 1, d: 1, color, glow, g: group });
      },
    };
    return add;
  }

  const fx = () => houseIndoorFX;
  const hiddenGroup = g => !!g && typeof getCutawayState === 'function' &&
    !!getCutawayState()?.hiddenGroups.has(g);
  const ceilingShown = g => typeof roofShown !== 'function' || roofShown(g);
  const spin = a => new Float32Array([Math.cos(a), Math.sin(a), 0, 0, -Math.sin(a), Math.cos(a), 0, 0,
    0, 0, 1, 0, 0, 0, 0, 1]);

  function loose(p) {
    const paint = () => {
      if (!p.rx && !p.ry && !p.rz) return box(p.x, p.y, p.z, p.w, p.h, p.d, p.color, p.glow);
      draw(CUBE, chain(translate(p.x, p.y, p.z), spin(p.rz || 0), rotY(p.ry || 0), rotX(p.rx || 0),
        scale(p.w, p.h, p.d)), rgb(p.color), null, p.glow);
    };
    if (p.g && typeof cutGroup === 'function') cutGroup(p.g, paint); else paint();
  }

  // Everything that is not on a cut wall shares one batch, so draws follow the
  // number of colours, not of objects. One batch is kept per set of visible groups.
  const cache = new Map();
  function render(key, build) {
    let entry = cache.get(key);
    if (!entry) {
      const parts = build();
      entry = { parts, groups: [...new Set(parts.map(p => p.g).filter(Boolean))], batches: new Map() };
      cache.set(key, entry);
    }
    const logging = typeof structureLog !== 'undefined' && !!structureLog;
    const off = new Set(entry.groups.filter(g => g.endsWith('-ceil') && !ceilingShown(g)));
    const cut = new Set(entry.groups.filter(g => !off.has(g) && hiddenGroup(g)));
    const merged = p => !off.has(p.g) && !cut.has(p.g);
    let batch = null;
    if (!logging && typeof createStaticBatch === 'function') {
      const sig = [...off, '|', ...cut].join();
      batch = entry.batches.get(sig);
      if (!batch) {
        batch = createStaticBatch(entry.parts.filter(merged));
        if (batch) entry.batches.set(sig, batch);
      }
      if (batch) drawBatch(batch);
    }
    for (const p of entry.parts) {
      if (off.has(p.g) || p.type !== 'box' || batch && merged(p)) continue;
      if (cut.has(p.g) && p.trim) continue;
      loose(p);
    }
  }

  // ---------------------------------------------------------------- furniture
  // Local frame for a piece: front is +z, turned by ry like rotY().
  function piece(L, cx, cz, ry, y0 = 0) {
    const c = Math.cos(ry), s = Math.sin(ry);
    const at = (dx, dz) => [cx + c * dx + s * dz, cz - s * dx + c * dz];
    return {
      box(dx, y, dz, w, h, d, color, o) {
        const [x, z] = at(dx, dz);
        L.box(x, y0 + y, z, w, h, d, color, { ry, ...o });
      },
      cushion(dx, y, dz, w, h, d, color) {
        const [x, z] = at(dx, dz);
        L.mesh(fx().cushionFaces(x, y0 + y, z, w, h, d, ry), color);
      },
    };
  }

  // Width along local x, depth .8 to 1; arms and back included in the footprint.
  function seat(L, cx, cz, ry, y0, w, d, color, wing) {
    const p = piece(L, cx, cz, ry, y0);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      p.box(sx * (w / 2 - .09), .09, sz * (d / 2 - .09), .08, .18, .08, C.walnut);
    }
    p.box(0, .27, 0, w, .2, d, color);
    const n = Math.max(1, Math.round((w - .3) / .75)), each = (w - .3) / n;
    for (let i = 0; i < n; i++) p.cushion((i - (n - 1) / 2) * each, .36, .07, each * .98, .18, d - .2, color);
    p.box(0, .72, -d / 2 + .1, w, .72, .2, color);
    p.cushion(0, .52, -d / 2 + .26, w - .34, .44, .18, color);
    for (const s of [-1, 1]) {
      p.box(s * (w / 2 - .08), .5, .04, .16, .34, d - .08, color);
      p.box(s * (w / 2 - .08), .69, .04, .18, .05, d - .06, C.walnut);
      if (wing) p.box(s * (w / 2 - .08), 1.1, -d / 2 + .24, .12, .48, .32, color);
    }
  }

  // A row of books; (x0, z0) is its start, running along +z or +x.
  function books(L, x, y, z0, z1, alongX, depth) {
    const tones = [C.plum, C.blue, C.amber, C.sage, C.plaster];
    for (let i = 0, t = z0 + .08; t < z1 - .05; i++, t += .15) {
      if (i % 11 === 9) continue;
      const h = .26 + .05 * ((i * 7) % 3), o = { trim: true };
      if (alongX) L.box(t, y + h / 2, x, .11, h, depth, tones[(i * 3) % 5], o);
      else L.box(x, y + h / 2, t, depth, h, .11, tones[(i * 3) % 5], o);
    }
  }

  function tablelamp(L, x, y, z) {
    L.mesh(fx().coneFaces(x, y - .012, z, .11, .052, 10), C.brass);    // the foot sits in the table, not level with it
    L.mesh(fx().cylinderFaces(x, y + .03, z, .018, .3, 6), C.brass);
    L.mesh(fx().coneFaces(x, y + .28, z, .17, .18, 10, .08), C.lamp, 1);
  }

  // Brass stem, long green shade, warm light underneath.
  function bankerLamp(L, x, y, z) {
    L.mesh(fx().coneFaces(x, y, z, .12, .035, 14), C.brass);
    L.mesh(fx().cylinderFaces(x, y + .03, z, .016, .27, 8), C.brass);
    L.box(x, y + .345, z - .02, .42, .085, .16, C.banker);
    L.box(x, y + .393, z - .02, .36, .02, .11, C.banker);
    L.box(x, y + .297, z - .02, .38, .012, .13, C.lamp, { glow: 1 });
    for (const s of [-1, 1]) L.box(x + s * .215, y + .345, z - .02, .014, .095, .17, C.brass, { trim: true });
  }

  function floorlamp(L, x, z, y0 = 0) {
    L.mesh(fx().coneFaces(x, y0 - .012, z, .2, .082, 12), C.brass);
    L.mesh(fx().cylinderFaces(x, y0 + .05, z, .025, 1.5, 6), C.brass);
    L.mesh(fx().coneFaces(x, y0 + 1.5, z, .28, .3, 12, .15), C.lamp, 1);
  }

  // A shallow arched spandrel between t0 and t1, filled up to yTop. along is 'x'
  // or 'z'; at is the other horizontal coordinate.
  function spandrel(along, t0, t1, at, depth, yEnd, yCrown, yTop) {
    const faces = [], n = 10, mid = (t0 + t1) / 2, half = (t1 - t0) / 2;
    const low = t => yEnd + (yCrown - yEnd) * Math.sqrt(Math.max(0, 1 - ((t - mid) / half) ** 2));
    const p = (t, y, side) => along === 'x' ? [t, y, at + side * depth / 2] : [at + side * depth / 2, y, t];
    const quad = (...c) => faces.push(fx().quadFace(...(along === 'x' ? c : c.reverse())));
    for (let i = 0; i < n; i++) {
      const a = t0 + (t1 - t0) * i / n, b = t0 + (t1 - t0) * (i + 1) / n;
      quad(p(a, low(a), 1), p(b, low(b), 1), p(b, yTop, 1), p(a, yTop, 1));
      quad(p(b, low(b), -1), p(a, low(a), -1), p(a, yTop, -1), p(b, yTop, -1));
      quad(p(a, low(a), -1), p(b, low(b), -1), p(b, low(b), 1), p(a, low(a), 1));
    }
    return faces;
  }

  // ---------------------------------------------------------------- moving parts
  // Flames and keys change every frame: one refilled buffer, one draw per colour.
  let moving = null;
  function live(L, group) {
    moving ||= typeof createDynamicBatch === 'function' ? createDynamicBatch() : null;
    if (moving && !(typeof structureLog !== 'undefined' && structureLog)) {
      updateDynamicBatch(moving, L.parts);
      drawBatch(moving, undefined, 0, group ? { group } : undefined);
    } else for (const p of L.parts) loose({ ...p, g: group });
  }

  function flames(x, y, z, alongZ, group, room = '大厅') {
    // 1 at rest, up to 2.4 just after stoking (indoor-interactions.js).
    const boost = typeof houseIndoorInteractions !== 'undefined' ? houseIndoorInteractions.glowBoost(room) : 1;
    const rise = 1 + (boost - 1) * .7;
    const still = typeof reducedMotion === 'function' && reducedMotion();
    const t = still || typeof clock === 'undefined' ? 0 : clock;
    const L = list();
    for (let i = 0; i < 5; i++) {
      const u = (i - 2) * .14, h = (.2 + .1 * (2 - Math.abs(i - 2)) + .05 * Math.sin(t * (5 + i) + i * 2.1)) * rise;
      L.box(x + (alongZ ? 0 : u), y + h / 2, z + (alongZ ? u : 0), .1, h, .1, i % 2 ? '#ffd36a' : '#ff9a3c', { glow: 1 });
    }
    L.box(x, y + .02, z, alongZ ? .2 : .8, .05, alongZ ? .8 : .2, '#ff7a3c', { glow: Math.min(1, .8 * boost) });
    // Bright cores while the new log catches.
    if (boost > 1.02) for (const u of [-.14, 0, .14]) {
      const h = .2 * (boost - 1);
      L.box(x + (alongZ ? -.05 : u), y + h / 2, z + (alongZ ? u : -.05), .06, h, .06, '#fff3c4', { glow: 1 });
    }
    live(L, group);
  }

  // ---------------------------------------------------------------- hall, 1F
  function hall1() {
    const L = list();
    const F = fx();

    // Woven runner up the north passage; the medallion stays bare.
    L.span(-1.3, 1.3, 0, .018, -20.5, -8.5, C.mauve);
    for (const s of [-1, 1]) L.span(s * 1.1 - .06, s * 1.1 + .06, .018, .032, -20.4, -8.6, C.amber);

    // South foyer: a limestone inlay in a brass border.
    // It ends short of the glass door's threshold plate.
    L.span(-5.4, 5.4, 0, .02, 11.4, 20.6, C.brass);
    L.span(-5.25, 5.25, .02, .036, 11.55, 20.6, C.lime);

    // West: oak boot bench under a rail of coat hooks.
    L.span(-6.32, -5.7, .38, .48, 14.5, 17.2, C.oak);
    for (const z of [14.56, 15.85, 17.14]) L.span(-6.28, -5.74, 0, .38, z - .05, z + .05, C.oak);
    L.span(-6.26, -5.76, .08, .12, 14.6, 17.1, C.walnut);
    L.mesh(F.cushionFaces(-6.0, .47, 15.85, .52, .1, 2.5), C.teal);
    L.span(-6.32, -6.26, 1.66, 1.82, 14.5, 17.2, C.walnut);
    for (let i = 0; i < 7; i++) L.span(-6.26, -6.16, 1.7, 1.75, 14.7 + i * .38, 14.75 + i * .38, C.brass, { trim: true });
    L.span(-6.26, -6.1, .72, 1.72, 14.95, 15.42, C.blue);
    L.span(-6.22, -6.13, .95, 1.73, 16.4, 16.56, C.amber);
    L.span(-6.24, -6.15, 1.66, 1.74, 16.33, 16.63, C.amber);

    // East: carved post console with letter slots.
    L.span(5.9, 6.32, 0, .9, 14.55, 17.15, C.walnut);
    L.span(5.72, 6.32, .9, .96, 14.5, 17.2, C.oak);
    for (let i = 0; i < 4; i++) {
      const z = 14.95 + i * .6;
      L.span(5.885, 5.9, .12, .78, z - .24, z + .24, C.timber);
      L.span(5.86, 5.885, .5, .55, z - .03, z + .03, C.brass, { trim: true });
    }
    L.span(6.16, 6.32, 1.2, 1.9, 15.2, 16.5, C.timber);
    for (let i = 0; i < 4; i++) for (const y of [1.36, 1.68]) {
      L.span(6.14, 6.16, y - .08, y + .08, 15.3 + i * .3, 15.5 + i * .3, C.plaster);
    }
    tablelamp(L, 6.05, .96, 14.85);
    L.mesh(F.urnFaces(6.05, .96, 16.85, .12, .28), C.terra);

    // Hearth lounge: brick fireplace, timber mantel, limestone chimney breast.
    L.span(-9.82, -9.12, 0, .08, 3.1, 5.3, C.lime);
    for (const [z0, z1] of [[3.2, 3.65], [4.75, 5.2]]) L.span(-9.82, -9.2, .08, 1.3, z0, z1, C.brick);
    L.span(-9.82, -9.2, 1.3, 1.55, 3.2, 5.2, C.brick);
    L.span(-9.82, -9.72, .08, 1.3, 3.65, 4.75, C.black);
    L.mesh(spandrel('z', 3.65, 4.75, -9.225, .08, .9, 1.27, 1.31), C.lime);
    L.span(-9.82, -9.1, 1.55, 1.68, 3.08, 5.32, C.walnut);
    L.span(-9.82, -9.45, 1.68, 5.1, 3.5, 4.9, C.lime);
    for (const [z, ry] of [[4.1, .5], [4.3, -.5]]) L.box(-9.45, .15, z, .13, .13, .7, C.walnut, { ry });
    L.mesh(F.urnFaces(-9.3, 1.68, 3.4, .11, .32), C.terra);
    L.mesh(F.cylinderFaces(-9.32, 1.68, 4.95, .09, .24, 12), C.brass);
    // Woven hearth rug, the sofa facing the fire and two angled armchairs.
    L.span(-9.1, -5.9, 0, .012, 2.3, 6.1, C.mauve);
    L.span(-8.85, -6.15, .012, .026, 2.55, 5.85, C.amber);
    L.span(-8.7, -6.3, .026, .04, 2.7, 5.7, C.plum);
    seat(L, -6.2, 4.2, -PI / 2, 0, 2.4, .9, C.plum);
    for (const z of [3.35, 5.05]) L.mesh(F.cushionFaces(-6.15, .53, z, .18, .36, .4), C.amber);
    for (const z of [2.2, 6.2]) seat(L, -7.9, z, Math.atan2(-1.7, 4.2 - z), 0, .8, .76, C.teal, true);

    // Tea conservatory: banquette under the east wall, round table, pot and cups.
    L.span(9.1, 9.82, 0, .36, 2.6, 5.8, C.walnut);
    for (let i = 0; i < 3; i++) {
      const z = 3.13 + i * 1.07;
      L.mesh(F.cushionFaces(9.4, .34, z, .7, .17, 1.05), C.sage);
      L.mesh(F.cushionFaces(9.68, .52, z, .2, .55, 1.0), C.sage);
    }
    L.span(9.76, 9.82, .36, 1.4, 2.6, 5.8, C.timber);
    L.mesh(F.cylinderFaces(7.6, 0, 4.2, 1.15, .012, 24), C.sage);
    L.mesh(F.roundTableFaces(7.6, 0, 4.2, .5, .72), C.oak);
    L.mesh(F.sphereFaces(7.6, .82, 4.2, .13, .11, .13), C.blue);
    L.mesh(F.coneFaces(7.6, .91, 4.2, .06, .05, 10, .02), C.brass);
    L.box(7.44, .84, 4.2, .16, .03, .03, C.blue, { rz: -.5 });
    for (const [x, z] of [[7.75, 4.45], [7.4, 3.98], [7.86, 4.05]]) {
      L.mesh(F.cylinderFaces(x, .72, z, .09, .012, 12), C.plaster);
      L.mesh(F.coneFaces(x, .73, z, .04, .08, 10, .055), C.plaster);
    }

    // NW listening alcove: a loveseat turned to the north-west corner.
    L.mesh(F.cylinderFaces(-8.6, 0, -9.1, 1.1, .012, 24), C.teal);
    seat(L, -8.5, -8.7, -3 * PI / 4, 0, 1.4, .82, C.mauve);

    // NE reading corner: chair, ficus and brass floor lamp.
    L.mesh(F.cylinderFaces(8.6, 0, -9.6, 1.1, .012, 24), C.amber);
    seat(L, 8.6, -9.4, Math.atan2(-8.6, 9.4), 0, .8, .76, C.plum, true);
    floorlamp(L, 7.7, -10.35);

    // Sculpted trees in terracotta: the reading ficus, two olives, two ficus.
    for (const [x, z, r, leaf, seed] of [[9.35, -10.35, .5, C.deepLeaf, 5],
      [-4.6, -5, .5, C.sage, 1], [4.6, -5, .5, C.sage, 2],
      [-5.7, 12.2, .5, C.deepLeaf, 3], [5.7, 12.2, .5, C.deepLeaf, 4]]) {
      L.mesh(F.urnFaces(x, -.012, z, .34, .612), C.terra);
      L.mesh(F.cylinderFaces(x, .5, z, .055, 1.6, 7), C.timber);
      L.mesh(F.treeCanopyFaces(x, 2.25, z, r, seed), leaf);
    }

    // Wing nooks: velvet settees facing north, a side lamp at each end.
    for (const s of [-1, 1]) {
      seat(L, s * 14, .4, PI, 0, 2.0, .82, s < 0 ? C.plum : C.blue);
      for (const x of [s * 14 - 1.3, s * 14 + 1.3]) {
        L.mesh(F.roundTableFaces(x, 0, .5, .22, .55), C.walnut);
        tablelamp(L, x, .55, .5);
      }
    }
    return L.parts;
  }

  function drawHall1F(hour) {
    render('hall1', hall1);
    flames(-9.45, .16, 4.2, true);
  }

  // ---------------------------------------------------------------- hall, 2F
  function hall2() {
    const L = list();
    const F = fx();

    // East gallery nook.
    L.group('hall-balc-e');
    seat(L, 9.4, -3.5, -PI / 2, Y2, 2.0, .8, C.blue);
    for (const z of [-4.1, -2.9]) L.mesh(F.cushionFaces(9.45, Y2 + .53, z, .18, .34, .38), C.amber);

    // Library: a walnut island of books, and slim shelves along the side walls.
    L.group('hall-bridge-s');
    L.span(-1.42, 1.42, Y2, Y2 + .08, 13.58, 15.42, C.black);
    L.span(-.05, .05, Y2 + .08, Y2 + 1.04, 13.55, 15.45, C.timber);
    for (const x of [-1.47, 1.47]) L.span(x - .03, x + .03, Y2, Y2 + 1.04, 13.5, 15.5, C.walnut);
    for (const y of [.08, .54]) L.span(-1.44, 1.44, Y2 + y, Y2 + y + .05, 13.52, 15.48, C.walnut);
    L.span(-1.5, 1.5, Y2 + 1.04, Y2 + 1.11, 13.5, 15.5, C.oak);
    for (const z of [13.66, 15.34]) for (const y of [.13, .59]) books(L, z, Y2 + y, -1.45, 1.45, true, .22);
    tablelamp(L, -.8, Y2 + 1.11, 14.5);
    L.mesh(F.urnFaces(.8, Y2 + 1.11, 14.5, .14, .3), C.terra);
    for (const s of [-1, 1]) {
      const x0 = s < 0 ? -6.32 : 5.87, x1 = x0 + .45;
      L.span(s * 6.3 - .02, s * 6.3 + .02, Y2, Y2 + 2.08, 12.015, 16.985, C.timber);
      for (const y of [.02, .68, 1.36, 2.04]) L.span(x0, x1, Y2 + y, Y2 + y + .06, 12, 17, C.walnut);
      for (let i = 0; i <= 3; i++) {
        const z = 12.03 + i * 4.94 / 3;
        L.span(x0, x1, Y2, Y2 + 2.1, z - .03, z + .03, C.walnut);
      }
      for (const y of [.08, .74, 1.42]) books(L, s * 6.08, Y2 + y, 12, 17, false, .28);
    }

    // Sunset terrace: two loungers facing south; the middle lane stays open.
    for (const s of [-1, 1]) {
      const p = piece(L, s * 4.5, 19.95, 0, Y2);
      for (const dx of [-.34, .34]) for (const dz of [-.7, .7]) p.box(dx, .12, dz, .08, .24, .08, C.walnut);
      p.box(0, .28, 0, .84, .1, 1.7, C.oak);
      p.cushion(0, .33, .24, .74, .13, 1.18, C.sage);
      p.cushion(0, .42, -.52, .74, .2, .5, C.sage);
      p.cushion(0, .6, -.74, .74, .36, .2, C.sage);
      p.cushion(0, .62, -.56, .46, .22, .18, C.amber);
      L.mesh(F.roundTableFaces(s * 3.65, Y2, 20.3, .2, .48), C.walnut);
      L.mesh(F.urnFaces(s * 3.65, Y2 + .48, 20.3, .07, .14), C.terra);
    }

    // North landing: reading bench with books and lamps.
    L.group('hall-bridge-n');
    L.span(-2.2, 2.2, Y2 + .34, Y2 + .45, -22.8, -22.2, C.oak);
    for (const x of [-2.12, -.72, .72, 2.12]) L.span(x - .06, x + .06, Y2, Y2 + .34, -22.76, -22.26, C.walnut);
    L.span(-2.2, 2.2, Y2 + .62, Y2 + 1.05, -22.82, -22.74, C.timber);
    L.mesh(F.cushionFaces(0, Y2 + .44, -22.48, 2, .11, .52), C.plum);
    for (const [x, n] of [[-1.45, 4], [1.35, 3]]) for (let i = 0; i < n; i++) {
      L.box(x, Y2 + .48 + i * .075, -22.48, .36 - i * .02, .07, .28,
        [C.blue, C.amber, C.sage, C.plaster][i], { ry: (i % 2 ? .18 : -.12), trim: true });
    }
    for (const x of [-1.95, 1.95]) tablelamp(L, x, Y2 + .45, -22.55);
    return L.parts;
  }

  function drawHall2F(hour) { render('hall2', hall2); }

  // ---------------------------------------------------------------- room shell
  const ROOMS = {
    音乐室: { id: 'music', door: 'e', windows: [['w', 0, 4]], wainscot: C.walnut },
    编程室: { id: 'code', door: 'w', windows: [['e', 1.3, 3.6], ['s', 2.5, 3]], wainscot: C.walnut },
    日记室: { id: 'diary', door: 'w', windows: [['e', -3.6, 2.2], ['e', 3.6, 2.2], ['s', 1.8, 3]], wainscot: C.walnut },
    回忆馆: { id: 'memory', door: 'e', windows: [['w', 1.9, 3.8]], wainscot: C.teal },
  };
  const SIDE = { n: 'north', s: 'south', e: 'east', w: 'west' };
  // Inner faces of the four walls.
  const WEST = -11.875, EAST = 11.875, NORTH = -5.75, SOUTH = 5.88;

  // A box on a wall: u runs along it, out is measured into the room.
  function onWall(L, side, u0, u1, y0, y1, out0, out1, color, o) {
    if (side === 'w') L.span(WEST + out0, WEST + out1, y0, y1, u0, u1, color, o);
    else if (side === 'e') L.span(EAST - out1, EAST - out0, y0, y1, u0, u1, color, o);
    else if (side === 'n') L.span(u0, u1, y0, y1, NORTH + out0, NORTH + out1, color, o);
    else L.span(u0, u1, y0, y1, SOUTH - out1, SOUTH - out0, color, o);
  }

  function bayWindow(L, side, u, width, glass) {
    const a = u - width / 2, b = u + width / 2;
    onWall(L, side, a, b, 1.25, 3.6, 0, .03, glass, { glow: .9 });
    for (const y of [1.2, 2.85, 3.58]) onWall(L, side, a - .1, b + .1, y, y + .09, 0, .09, C.timber);
    const panes = Math.max(2, Math.round(width / 1.1));
    for (let i = 0; i <= panes; i++) {
      const x = a + width * i / panes, t = i === 0 || i === panes ? .1 : .035;
      onWall(L, side, x - t, x + t, 1.22, 3.64, 0, .08, C.timber);
    }
    onWall(L, side, a - .2, b + .2, 1.12, 1.22, 0, .24, C.oak);
    onWall(L, side, a - .2, b + .2, 3.66, 3.8, 0, .16, C.walnut);
    // Gathered curtains give the bay its depth.
    for (const x of [a - .22, b + .22]) {
      onWall(L, side, x - .16, x + .16, 1.22, 3.66, .02, .14, C.amber);
      onWall(L, side, x - .18, x + .18, 2.05, 2.15, .02, .17, C.brass, { trim: true });
    }
  }

  function chandelier(L, x, z) {
    const F = fx();
    L.mesh(F.cylinderFaces(x, 3.95, z, .02, 1.05, 6), C.brass);
    L.mesh(F.ringFaces(x, 3.9, z, .62, .54, .07, 20), C.brass);
    L.mesh(F.sphereFaces(x, 3.95, z, .09), C.brass);
    for (let i = 0; i < 6; i++) {
      const a = i * PI / 3, px = x + Math.cos(a) * .58, pz = z + Math.sin(a) * .58;
      L.box(x + Math.cos(a) * .29, 3.93, z + Math.sin(a) * .29, .58, .025, .025, C.brass, { ry: -a });
      L.mesh(F.cylinderFaces(px, 3.97, pz, .045, .17, 7), C.lamp, 1);
    }
  }

  function shell(name, id, phase) {
    const R = ROOMS[name], L = list();
    L.group(id + '-floor').span(-12, 12, -.2, 0, -6, 6, C.floor);
    for (const side of ['n', 's', 'e', 'w']) {
      // 回忆馆's north wall, frames and dado belong to memoryWall.
      if (side === 'n' && name === '回忆馆') continue;
      L.group(id + '-' + SIDE[side]);
      const [a, b] = side === 'n' || side === 's' ? [-11.875, 11.875] : [NORTH, SOUTH];
      const door = side === R.door;
      // The hall's wall (with its doorway) closes the door side.
      if (!door) onWall(L, side, a, b, 0, 5, side === 'n' || side === 's' ? -.24 : -.25, 0, C.plaster);
      for (const [u0, u1] of door ? [[a, -1.9], [1.9, b]] : [[a, b]]) {
        const skin = door ? .1 : 0;
        onWall(L, side, u0, u1, 0, 1.1, 0, skin + .04, R.wainscot);
        // Trim ends 3 cm short of the panel, and the stiles sit between panel and skirting.
        onWall(L, side, u0 + .03, u1 - .03, 0, .14, 0, skin + .07, C.timber);
        onWall(L, side, u0 + .03, u1 - .03, 1.08, 1.16, 0, skin + .09, C.timber);
        const n = Math.max(1, Math.round((u1 - u0) / 1.5));
        for (let i = 0; i <= n; i++) {
          const u = u0 + .06 + (u1 - u0 - .12) * i / n;
          onWall(L, side, u - .045, u + .045, .14, 1.08, 0, skin + .055, C.timber, { trim: true });
        }
      }
      for (const [s, u, w] of R.windows) if (s === side) bayWindow(L, side, u, w, GLASS[phase]);
    }
    L.group(id + '-ceil');
    L.span(-12, 12, 5, 5.1, -6, 6, C.plaster);
    // Chamfered beams: a broad upper course over a narrower soffit.
    for (const x of [-9, -4.5, 0, 4.5, 9]) {
      L.span(x - .16, x + .16, 4.86, 5, -5.8, 5.9, C.timber);
      L.span(x - .11, x + .11, 4.76, 4.86, -5.8, 5.9, C.walnut);
    }
    chandelier(L, 0, 0);
    return L.parts;
  }

  function drawRoomShell(name, id, hour) {
    if (!ROOMS[name]) return;
    const room = id || ROOMS[name].id, phase = phaseOf(hour);
    render(['shell', name, room, phase].join(), () => shell(name, room, phase));
  }

  // ---------------------------------------------------------------- music salon
  // Extruded plan outline [x, z]; lift(x, y, z) may tilt it (the open lid).
  function prism(outline, y0, y1, lift = (x, y, z) => [x, y, z]) {
    const F = fx();
    let area = 0;
    outline.forEach(([x, z], i) => {
      const [u, v] = outline[(i + 1) % outline.length];
      area += u * z - x * v;
    });
    const pts = area > 0 ? outline : outline.slice().reverse();
    const mx = pts.reduce((s, p) => s + p[0], 0) / pts.length, mz = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    const faces = [];
    pts.forEach(([x, z], i) => {
      const [u, v] = pts[(i + 1) % pts.length];
      faces.push(F.quadFace(lift(x, y0, z), lift(u, y0, v), lift(u, y1, v), lift(x, y1, z)),
        F.quadFace(lift(mx, y1, mz), lift(x, y1, z), lift(u, y1, v), lift(u, y1, v)),
        F.quadFace(lift(mx, y0, mz), lift(u, y0, v), lift(x, y0, z), lift(x, y0, z)));
    });
    return faces;
  }

  // Straight bass side to the north, curved treble side to the south. The player sits to the west.
  const GRAND = [[-7.13, -1.28], [-6, -1.28], [-5, -1.28], [-4.45, -1.28], [-4.19, -1.27], [-4.02, -1.16],
    [-3.9, -1], [-3.84, -.79], [-3.83, -.58], [-3.87, -.39], [-3.98, -.2], [-4.16, -.06], [-4.41, .07],
    [-4.7, .17], [-4.99, .26], [-5.22, .4], [-5.43, .58], [-5.61, .76], [-5.79, .96], [-5.99, 1.09],
    [-6.22, 1.22], [-6.5, 1.27], [-6.8, 1.28], [-7.13, 1.28]];
  // The tilted wooden music desk: the sheet is `w` × `h`, leaning back from its bottom edge.
  const RACK = { x: -6.95, y: 1.2, w: 1.9, h: .72, tilt: 15 * PI / 180 };
  const CASE_LOW = .83, CASE_TOP = 1.17;
  // How far east the rim reaches at this z: where the strings end.
  function rimX(z) {
    let far = GRAND[0][0];
    GRAND.forEach(([x, a], i) => {
      const [u, b] = GRAND[(i + 1) % GRAND.length];
      if (a !== b && z >= Math.min(a, b) && z <= Math.max(a, b)) far = Math.max(far, x + (u - x) * (z - a) / (b - a));
    });
    return far;
  }
  // A thin bar between two points in plan, lying at height y.
  function bar(L, [x0, z0], [x1, z1], y, h, w, color) {
    L.box((x0 + x1) / 2, y, (z0 + z1) / 2, Math.hypot(x1 - x0, z1 - z0), h, w, color, { ry: Math.atan2(z0 - z1, x1 - x0) });
  }

  function grandPiano(L, F) {
    L.mesh(prism(GRAND, CASE_LOW, CASE_TOP), C.black);
    // Spruce soundboard inside the rim, then the gilded iron frame and its strings.
    const inner = GRAND.map(([x, z]) => [-5.9 + (x + 5.9) * .9, z * .9]);
    L.mesh(prism(inner, CASE_TOP, CASE_TOP + .006), '#c99a5b');
    inner.forEach((p, i) => bar(L, p, inner[(i + 1) % inner.length], CASE_TOP + .02, .03, .06, C.brass));
    for (const z of [-.75, -.1, .55]) bar(L, [-6.75, z], [rimX(z) - .17, z * .93], CASE_TOP + .03, .025, .07, C.brass);
    for (let i = 0; i < 32; i++) {
      const z = -1.08 + i * 2.14 / 31;
      bar(L, [-6.8, z], [rimX(z) - .16, z], CASE_TOP + .048, .006, .007, i < 9 ? '#b97f4a' : '#d9dde2');
    }
    bar(L, [-6.8, -1.1], [-6.8, 1.1], CASE_TOP + .02, .03, .09, C.brass);
    // Lid hinged on the straight side, propped open toward the room's south. Its front flap is
    // folded back to leave room for the music desk.
    const tilt = .5, hinge = -1.28;
    L.mesh(prism(GRAND.map(([x, z]) => [Math.max(x, -6.45), z]), 1.21, 1.245, (x, y, z) => [x,
      y + (z - hinge) * Math.sin(tilt), hinge + (z - hinge) * Math.cos(tilt)]), C.black);
    const propZ = .6, under = 1.21 + (propZ - hinge) / Math.cos(tilt) * Math.sin(tilt);
    L.span(-6.02, -5.98, CASE_TOP, under, propZ - .02, propZ + .02, C.brass);
    // Turned legs on brass casters.
    for (const [x, z] of [[-6.9, -1.04], [-6.9, 1.04], [-4.3, -.8]]) {
      L.mesh(F.coneFaces(x, .08, z, .065, .76, 8, .115), C.black);
      L.mesh(F.sphereFaces(x, .065, z, .065), C.brass);
    }
    // Keybed, cheek blocks and the fallboard behind the keys.
    L.span(-7.625, -7.13, .76, .845, -1.31, 1.31, C.black);
    for (const z of [-1.262, 1.262]) L.span(-7.6, -7.13, .845, .985, z - .048, z + .048, C.black);
    L.span(-7.13, -7.1, CASE_TOP, CASE_TOP + .025, -1.28, 1.28, C.brass);
    // Lyre with three brass pedals.
    for (const z of [-.11, .11]) L.span(-7.16, -7.08, .14, CASE_LOW, z - .022, z + .022, C.black);
    L.span(-7.19, -7.05, .1, .16, -.22, .22, C.black);
    for (const z of [-.13, 0, .13]) L.span(-7.38, -7.17, .11, .135, z - .028, z + .028, C.brass);
    // The music desk: a walnut board and ledge behind the sheet, on two struts.
    const sin = Math.sin(RACK.tilt), cos = Math.cos(RACK.tilt), mid = RACK.h / 2;
    L.box(RACK.x + mid * sin + .03 * cos, RACK.y + mid * cos - .03 * sin, 0, .04, RACK.h + .07, RACK.w + .1,
      C.walnut, { rz: -RACK.tilt });
    L.span(RACK.x - .08, RACK.x + .06, RACK.y - .06, RACK.y - .012, -RACK.w / 2 - .06, RACK.w / 2 + .06, C.walnut);
    for (const z of [-.6, .6]) L.span(RACK.x + .02, RACK.x + .08, CASE_TOP - .04, RACK.y + .06, z - .03, z + .03, C.walnut);
    // Player's bench, facing east.
    L.mesh(F.cushionFaces(-8.75, .51, 0, .72, .14, 1.22), C.plum);
    L.span(-9.1, -8.4, .42, .48, -.6, .6, C.walnut);
    for (const x of [-9.05, -8.45]) for (const z of [-.54, .54]) L.span(x - .045, x + .045, 0, .42, z - .045, z + .045, C.walnut);
  }

  function music() {
    const L = list();
    const F = fx();
    grandPiano(L, F);

    // Parlour: round rug, two settees face to face, coffee table.
    L.mesh(F.cylinderFaces(1.8, 0, 0, 2.9, .012, 32), C.plum);
    L.mesh(F.ringFaces(1.8, .012, 0, 2.65, 2.35, .014, 32), C.amber);
    L.mesh(F.cylinderFaces(1.8, .012, 0, 1.0, .014, 24), C.mauve);
    seat(L, 1.8, -4.4, 0, 0, 2.6, .96, C.plum);
    seat(L, 1.8, 4.4, PI, 0, 2.6, .96, C.plum);
    L.mesh(F.roundTableFaces(1.8, 0, 0, .65, .45, 20), C.walnut);
    L.mesh(F.urnFaces(1.8, .45, 0, .13, .28), C.sage);
    L.box(2.15, .47, .2, .3, .04, .24, C.blue, { ry: .4 });

    // Vinyl cabinet with a turntable.
    L.span(5, 9, .12, .86, 4.97, 5.45, C.walnut);
    L.span(4.96, 9.04, .86, .92, 4.93, 5.47, C.oak);
    for (const x of [5.1, 8.9]) L.span(x - .05, x + .05, 0, .12, 5.0, 5.4, C.walnut);
    for (let i = 0, x = 5.16; x < 8.86; i++, x += .09) {
      if (i % 14 < 12) L.box(x, .47, 4.96, .065, .56, .02, [C.amber, C.blue, C.plum, C.sage][i % 4]);
    }
    L.span(6.6, 7.4, .92, 1.02, 4.98, 5.4, C.timber);
    L.mesh(F.cylinderFaces(6.92, 1.02, 5.19, .18, .015, 20), C.black);
    L.mesh(F.cylinderFaces(6.92, 1.035, 5.19, .05, .006, 12), C.amber);
    L.box(7.22, 1.05, 5.14, .03, .025, .24, C.brass, { ry: .4 });
    tablelamp(L, 8.6, .92, 5.2);

    // North wall: timber slats and three guitars.
    L.group('music-north');
    for (let x = -5.2; x <= 5.2; x += .4) onWall(L, 'n', x - .07, x + .07, 1.3, 4.2, 0, .06, C.oak);
    [[-2.6, C.amber], [0, C.terra], [2.6, C.blue]].forEach(([x, color]) => {
      L.mesh(F.sphereFaces(x, 2.15, -5.6, .36, .34, .07, 14), color);
      L.mesh(F.sphereFaces(x, 2.6, -5.6, .27, .26, .07, 14), color);
      L.mesh(F.sphereFaces(x, 2.35, -5.52, .09, .09, .02, 12), C.black);
      L.box(x, 3.15, -5.57, .08, .9, .04, C.walnut);
      L.box(x, 3.69, -5.57, .14, .22, .05, C.walnut);
      L.box(x, 2.78, -5.52, .02, 1.5, .01, C.brass, { trim: true });
    });
    return L.parts;
  }

  // Grand piano keybed: C3..C6, 22 white and 15 black keys, bass north (-z).
  const PITCH = .11, BED = -11 * PITCH;
  const PITCH_WHITE = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6], BLACK = [1, 3, 6, 8, 10];
  const KEY_BACK = -7.13, KEY_HIGH = .05, DIP = .014;
  // Pure: one entry per note n = -12..24. `w` is the white key, or for a black key the white key
  // below it; (x, y, z) is the centre of the resting key, `length` along x and `width` along z.
  function keyLayout() {
    return Array.from({ length: 37 }, (_, i) => {
      const n = i - 12, pc = i % 12, black = BLACK.includes(pc);
      const w = 7 * Math.floor(i / 12) + PITCH_WHITE[pc], length = black ? .29 : .47;
      // Both kinds end at the fallboard; black tops stand .04 above the whites (top .90).
      return { n, w, black, z: BED + (w + (black ? 1 : .5)) * PITCH,
        width: black ? .064 : .102, length, x: KEY_BACK - length / 2, y: black ? .915 : .875, h: KEY_HIGH };
    });
  }
  const KEYS = keyLayout();
  const releasedAt = new Map(); // note -> last time it was seen held
  let lettering = null;
  const brand = () => (lettering ||= typeof paint === 'function' && paint(512, 48, (c, w, h) => {
    c.fillStyle = '#17110f'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#d8ab55'; c.font = 'italic 700 30px Georgia, serif';
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText('Tuanzi  ·  团子钢琴', w / 2, h / 2);
  }));
  // `state(n)` (piano-stage.js) says whether a key is the next one to play or held by a friend.
  function drawMusicSalon(hour, heldNotes, litNotes, state) {
    render('music', music);
    const L = list();
    // Crimson felt behind the keys, with a brass tick where each octave starts.
    L.span(-7.13, -7.105, .9, .93, BED, -BED, '#a3182c');
    for (const w of [0, 7, 14, 21]) L.box(-7.122, .937, BED + w * PITCH + .012, .034, .016, .024, C.brass, { glow: .25 });
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const still = typeof reducedMotion === 'function' && reducedMotion();
    const pulse = still ? .5 : .5 + .5 * Math.sin(now / 190);
    for (const k of KEYS) {
      const down = heldNotes?.has(k.n) || litNotes?.has(k.n), info = state?.(k.n);
      if (down) releasedAt.set(k.n, now);
      // A released key eases back up over 120ms.
      const travel = down ? 1 : Math.max(0, 1 - (now - (releasedAt.get(k.n) ?? -Infinity)) / 120);
      const color = info?.friend || (down ? '#e2a944' : info?.hint ? '#ffc861' : k.black ? '#15110f' : '#fff6e3');
      const glow = info?.friend ? .65 : down ? .5 : info?.hint ? .2 + .3 * pulse : 0;
      L.box(k.x, k.y - DIP * travel, k.z, k.length, k.h, k.width, color, { glow });
    }
    live(L);
    // The sheet on the desk and the maker's name on the fallboard.
    if (typeof draw === 'function' && typeof QUAD !== 'undefined') {
      const sin = Math.sin(RACK.tilt), cos = Math.cos(RACK.tilt), mid = RACK.h / 2;
      const sheet = typeof housePiano !== 'undefined' ? housePiano.rackTexture() : null;
      draw(QUAD, chain(translate(RACK.x + mid * sin - .002, RACK.y + mid * cos, 0), rotY(-PI / 2), rotX(-RACK.tilt),
        scale(RACK.w, RACK.h, 1)), rgb('#f6ecd2'), sheet, 1);
      const name = brand();
      if (name) draw(QUAD, chain(translate(-7.131, 1.03, 0), rotY(-PI / 2), scale(1.0, .094, 1)), rgb('#d8ab55'), name, .35);
    }
  }

  // ---------------------------------------------------------------- maker loft
  function loft() {
    const L = list();
    const F = fx();
    L.span(6.9, 11.3, 0, .012, -1.1, 3.7, C.blue);
    L.span(7.15, 11.05, .012, .026, -.85, 3.45, C.sage);
    // L-shaped desk: the long run under the window, a short return to the west.
    L.span(10.35, 11.1, .74, .8, -.4, 3.0, C.walnut);
    L.span(9.9, 10.35, .74, .8, 2.4, 3.0, C.walnut);
    for (const [x, z] of [[10.42, -.33], [11.03, -.33], [11.03, 2.93], [9.97, 2.93], [9.97, 2.47]]) {
      L.span(x - .04, x + .04, 0, .74, z - .04, z + .04, C.black);
    }
    L.span(10.45, 11.05, .1, .7, -.3, .3, C.oak);
    for (const s of CODING) {
      L.span(10.83, 10.9, s.y - .41, s.y + .41, s.z - .63, s.z + .63, C.black);
      L.span(10.89, 10.95, .82, 1.45, s.z - .05, s.z + .05, C.black);
      L.span(10.76, 11.02, .8, .825, s.z - .2, s.z + .2, C.black);
    }
    L.span(10.42, 10.68, .8, .83, .8, 1.75, C.black);
    for (let r = 0; r < 4; r++) for (let k = 0; k < 11; k++) {
      L.box(10.46 + r * .06, .84, .86 + k * .083, .045, .018, .062, k === 0 && r === 3 ? C.terra : C.plaster);
    }
    L.mesh(F.sphereFaces(10.55, .815, 2.05, .09, .035, .055), C.plaster);
    tablelamp(L, 10.7, .8, -.18);
    L.mesh(F.urnFaces(10.62, .8, 2.75, .11, .16), C.terra);
    L.mesh(F.cylinderFaces(10.62, .94, 2.75, .055, .24, 9), C.leaf);
    L.mesh(F.sphereFaces(10.62, 1.18, 2.75, .055), C.leaf);
    L.mesh(F.coneFaces(10.15, .8, 2.7, .055, .11, 10, .065), C.amber);
    // Task chair turned to the screens (back to the west).
    L.mesh(F.cushionFaces(9.2, .46, 1.3, .6, .13, .6), C.teal);
    L.mesh(F.cushionFaces(8.93, .66, 1.3, .12, .66, .54), C.teal);
    L.span(8.93, 8.99, .5, .72, 1.26, 1.34, C.black);
    L.mesh(F.cylinderFaces(9.2, .1, 1.3, .04, .38, 8), C.black);
    for (let i = 0; i < 5; i++) {
      const a = i * PI * .4;
      L.box(9.2 + Math.cos(a) * .15, .09, 1.3 - Math.sin(a) * .15, .3, .05, .06, C.black, { ry: a });
    }

    // Maker bench.
    L.span(1, 4, .84, .94, 4.2, 5.4, C.oak);
    for (const x of [1.1, 3.9]) for (const z of [4.3, 5.3]) L.span(x - .07, x + .07, 0, .84, z - .07, z + .07, C.walnut);
    L.span(1.1, 3.9, .22, .28, 4.3, 5.3, C.walnut);
    L.span(1.15, 1.45, .94, 1.12, 4.3, 4.5, C.black);
    L.mesh(F.cylinderFaces(1.3, 1.12, 4.4, .025, .14, 6), C.brass);
    for (const [x, color] of [[1.8, C.terra], [2.25, C.blue], [2.7, C.amber]]) L.span(x, x + .34, .94, 1.1, 5.0, 5.32, color);
    L.box(2.3, .97, 4.55, .5, .05, .09, C.timber, { ry: .3 });
    L.box(2.55, .99, 4.48, .12, .09, .24, C.black, { ry: .3 });
    tablelamp(L, 3.65, .94, 5.1);

    // Open shelving divides off the beanbag nook.
    for (const z of [1.63, 2.9, 4.17, 5.42]) for (const x of [-4.17, -3.83]) {
      L.span(x - .03, x + .03, 0, 2.2, z - .03, z + .03, C.walnut);
    }
    for (const y of [.08, .76, 1.46, 2.16]) L.span(-4.2, -3.8, y, y + .05, 1.6, 5.45, C.oak);
    books(L, -4.0, .13, 1.66, 2.85, false, .24);
    books(L, -4.0, .81, 4.2, 5.38, false, .24);
    books(L, -4.0, 1.51, 2.95, 4.12, false, .24);
    L.mesh(F.urnFaces(-4.0, .81, 2.2, .15, .34), C.terra);
    L.mesh(F.treeCanopyFaces(-4.0, 1.24, 2.2, .17, 5), C.leaf);
    L.mesh(F.sphereFaces(-4.0, .33, 3.55, .2), C.blue);
    L.mesh(F.cylinderFaces(-6.6, 0, 4.1, 1.55, .012, 24), C.mauve);
    for (const [x, z, r, color] of [[-6.0, 4.3, .6, C.amber], [-7.7, 4.8, .5, C.teal]]) {
      L.mesh(F.sphereFaces(x, r * .42, z, r, r * .42, r, 14), color);
      L.mesh(F.sphereFaces(x - .08, r * .72, z + .1, r * .62, r * .3, r * .62, 12), color);
    }

    // North pegboard with tools and blueprints.
    L.group('code-north');
    onWall(L, 'n', 3, 7.4, 1.4, 3.3, 0, .06, C.oak);
    for (const y of [1.36, 3.3]) onWall(L, 'n', 2.95, 7.45, y, y + .06, 0, .09, C.walnut);
    for (const [u, y, w, h] of [[3.35, 2.1, .09, .8], [3.75, 2.3, .09, .55], [4.15, 2.55, .34, .12], [4.15, 2.0, .07, .55]]) {
      onWall(L, 'n', u - w / 2, u + w / 2, y - h / 2, y + h / 2, .06, .11, C.black, { trim: true });
    }
    for (const [u, y] of [[5.3, 2.45], [6.55, 2.2]]) {
      onWall(L, 'n', u - .48, u + .48, y - .65, y + .65, .06, .075, C.blue);
      for (let i = 0; i < 4; i++) {
        onWall(L, 'n', u - .34, u + .34 - .1 * i, y - .42 + i * .26, y - .4 + i * .26, .075, .08, C.plaster, { trim: true });
      }
    }
    return L.parts;
  }

  // Takes the two textures, or codingBench.textures()'s { codeTex, plotTex }.
  function drawMakerLoft(hour, codeTex, plotTex) {
    if (codeTex?.codeTex !== undefined) ({ codeTex, plotTex } = codeTex);
    render('loft', loft);
    for (const s of CODING) {
      const tex = s.id === 'code' ? codeTex : plotTex;
      draw(QUAD, chain(translate(s.x, s.y, s.z), rotY(s.ry), scale(s.w, s.h, 1)),
        rgb(s.id === 'code' ? '#1b1f2e' : '#0b3a3c'), tex || null, 1);
    }
  }

  // ---------------------------------------------------------------- fireside study
  function study() {
    const L = list();
    const F = fx();
    // East hearth, built back to the wall.
    L.group('diary-east');
    L.span(10.9, EAST, 0, .1, -1.5, 1.5, C.lime);
    for (const [z0, z1] of [[-1.4, -.75], [.75, 1.4]]) L.span(11.05, EAST, .1, 1.35, z0, z1, C.brick);
    L.span(11.05, EAST, 1.35, 1.65, -1.4, 1.4, C.brick);
    L.span(11.6, EAST, .1, 1.35, -.75, .75, C.black);
    L.mesh(spandrel('z', -.75, .75, 11.1, .1, .95, 1.32, 1.36), C.lime);
    L.span(10.92, EAST, 1.65, 1.78, -1.55, 1.55, C.walnut);
    L.span(11.45, EAST, 1.78, 5, -1.1, 1.1, C.lime);
    for (const [z, ry] of [[-.14, .5], [.14, -.5]]) L.box(11.3, .19, z, .14, .14, .9, C.walnut, { ry });
    L.mesh(F.urnFaces(11.2, 1.78, -1.15, .13, .38), C.sage);
    L.mesh(F.cylinderFaces(11.22, 1.78, 1.12, .11, .3, 12), C.brass);
    for (const z of [-.35, .05, .42]) {
      L.mesh(F.cylinderFaces(11.2, 1.78, z, .03, .16, 7), C.plaster);
      L.mesh(F.sphereFaces(11.2, 1.97, z, .025, .045, .025, 7), C.lamp, 1);
    }

    // Reading corner: wingback turned to the fire, footstool with the diary.
    L.group(null);
    L.mesh(F.cylinderFaces(8.7, 0, 1.0, 2.1, .012, 28), C.mauve);
    L.mesh(F.ringFaces(8.7, .012, 1.0, 1.85, 1.6, .014, 28), C.sage);
    seat(L, CHAIR.x, CHAIR.z, Math.atan2(11.2 - CHAIR.x, -CHAIR.z), .012, .9, .86, C.leather, true);
    L.mesh(F.cushionFaces(8.85, .2, 1.45, .48, .2, .48), C.sage);
    L.mesh(F.cylinderFaces(8.85, 0, 1.45, .14, .22, 10), C.walnut);
    for (const s of [-1, 1]) L.box(8.85 + s * .1, .42, 1.45, .2, .035, .28, C.plaster, { rz: s * .12 });
    L.box(8.85, .385, 1.45, .44, .025, .31, C.brick);
    L.box(8.86, .44, 1.54, .025, .008, .34, C.terra);
    floorlamp(L, 7.2, 2.85);

    // Writing desk under the south window.
    L.span(.2, 3.4, .74, .81, 4.3, 5.4, C.walnut);
    for (const x of [.28, 3.32]) for (const z of [4.38, 5.32]) L.span(x - .05, x + .05, 0, .74, z - .05, z + .05, C.walnut);
    // Leather writing inlay with a brass rule round it.
    L.span(.98, 2.62, .81, .813, 4.36, 4.98, C.brass, { trim: true });
    L.span(1.0, 2.6, .81, .815, 4.38, 4.96, C.leather, { trim: true });
    L.span(2.4, 3.24, .5, .74, 4.34, 5.36, C.timber);
    L.span(2.77, 2.87, .6, .64, 4.31, 4.34, C.brass);
    L.box(1.75, .815, 4.62, .6, .008, .42, C.plaster, { ry: .08 });
    L.box(1.45, .822, 4.62, .02, .012, .36, C.brick, { ry: .5 });
    L.mesh(F.cylinderFaces(2.3, .81, 4.6, .06, .09, 10), C.blue);
    L.mesh(F.urnFaces(.55, .81, 5.05, .12, .3), C.terra);
    L.mesh(F.treeCanopyFaces(.55, 1.22, 5.05, .15, 8), C.leaf);
    bankerLamp(L, 2.9, .81, 4.92);
    seat(L, 1.8, 3.6, 0, 0, .6, .58, C.leather, false);
    for (let i = 0; i < 5; i++) L.box(1.6 + i * .1, 1.02, 3.198, .022, .022, .012, C.brass, { trim: true });

    // Daybed along the north.
    L.span(2, 5.4, .1, .42, -5.4, -4.0, C.walnut);
    for (const x of [2.1, 5.3]) L.span(x - .1, x + .1, 0, .9, -5.4, -4.0, C.walnut);
    L.mesh(F.cushionFaces(3.7, .4, -4.7, 3.0, .22, 1.36), C.mauve);
    for (const [x, color] of [[2.55, C.sage], [3.1, C.plaster], [4.95, C.amber]]) {
      L.mesh(F.cushionFaces(x, .6, -5.12, .5, .4, .24), color);
    }
    L.span(4.0, 4.9, .6, .65, -5.36, -4.02, C.sage);
    L.span(1.4, 6.0, 0, .01, -4.6, -2.7, C.sage);

    // North-wall reading screen, sunk into a stepped walnut and brass frame. The page
    // itself (u -2.5…1.1, y .79…2.69) lies 9.5 cm out; each moulding stands a little prouder.
    L.group('diary-north');
    onWall(L, 'n', -2.5, 1.1, .79, 2.69, 0, .09, C.black);
    const ring = (inset, width, out, color, o) => {
      const u0 = -2.5 - inset - width, u1 = 1.1 + inset + width, y0 = .79 - inset - width, y1 = 2.69 + inset + width;
      onWall(L, 'n', u0, u1, y1 - width, y1, 0, out, color, o);
      onWall(L, 'n', u0, u1, y0, y0 + width, 0, out, color, o);
      onWall(L, 'n', u0, u0 + width, y0 + width, y1 - width, 0, out, color, o);
      onWall(L, 'n', u1 - width, u1, y0 + width, y1 - width, 0, out, color, o);
    };
    ring(0, .09, .1, C.matte);                              // recessed warm matte
    ring(.09, .022, .125, C.brass);                         // brass fillet
    ring(.112, .075, .15, C.walnut);                        // inner bevel
    ring(.187, .085, .185, C.deepWalnut);                   // outer moulding
    onWall(L, 'n', -2.86, 1.46, .455, .518, 0, .23, C.walnut);           // ledge
    onWall(L, 'n', -2.8, 1.4, .43, .455, 0, .2, C.brass, { trim: true });
    // Gallery light: a slim brass bar on two arms.
    onWall(L, 'n', -1.6, .2, 3.085, 3.14, .24, .31, C.brass);
    onWall(L, 'n', -1.56, .16, 3.07, 3.085, .25, .30, C.lamp, { glow: 1 });
    for (const u of [-1.3, -.1]) {
      onWall(L, 'n', u - .018, u + .018, 2.962, 3.085, 0, .06, C.brass, { trim: true });
      onWall(L, 'n', u - .018, u + .018, 3.055, 3.09, 0, .25, C.brass, { trim: true });
    }

    // Walnut panelling either side, up to a picture rail.
    for (const [u0, u1] of [[-11.8, -3.9], [1.65, 11.8]]) {
      onWall(L, 'n', u0, u1, 1.16, 2.3, 0, .035, C.walnut);
      onWall(L, 'n', u0, u1, 2.3, 2.37, 0, .085, C.deepWalnut);
      onWall(L, 'n', u0, u1, 2.37, 2.385, 0, .09, C.brass, { trim: true });
      const n = Math.round((u1 - u0) / 1.3);
      for (let i = 0; i <= n; i++) {
        const u = u0 + .05 + (u1 - u0 - .1) * i / n;
        onWall(L, 'n', u - .04, u + .04, 1.16, 2.3, 0, .06, C.deepWalnut, { trim: true });
      }
    }
    // Two shallow built-in bookcases, flush with the wall and behind the walking line.
    for (const [u0, u1, top] of [[-7.6, -4.3, 3.9], [6.4, 9.7, 3.9]]) {
      onWall(L, 'n', u0, u1, 0, top, 0, .06, C.deepWalnut);
      for (const u of [u0, (u0 + u1) / 2, u1]) onWall(L, 'n', u - .04, u + .04, 0, top, 0, .24, C.walnut);
      for (const y of [.62, 1.28, 1.94, 2.6, 3.26]) {
        onWall(L, 'n', u0, u1, y, y + .05, 0, .23, C.walnut);
        books(L, NORTH + .14, y + .05, u0 + .02, u1 - .02, true, .14);
      }
      onWall(L, 'n', u0 - .08, u1 + .08, top, top + .09, 0, .28, C.deepWalnut);
      onWall(L, 'n', u0 - .05, u1 + .05, top - .02, top, 0, .26, C.brass, { trim: true });
    }

    // Bookcase divider.
    L.span(-3.62, -3.58, 0, 2.1, -5.45, -1.9, C.timber);
    for (const z of [-5.42, -4.27, -3.09, -1.93]) L.span(-3.8, -3.4, 0, 2.1, z - .03, z + .03, C.walnut);
    for (const y of [.04, .72, 1.4, 2.08]) L.span(-3.8, -3.4, y, y + .06, -5.45, -1.9, C.walnut);
    for (const x of [-3.72, -3.48]) for (const y of [.1, .78, 1.46]) books(L, x, y, -5.4, -1.95, false, .17);
    return L.parts;
  }

  function drawFiresideStudy(hour) {
    render('study', study);
    if (typeof draw === 'function' && typeof QUAD !== 'undefined' && !hiddenGroup('diary-north')) {
      // While the wall holds the parked WeRead page, its cutout owns this spot: no quad to fight it.
      const study_ = typeof houseStudy !== 'undefined' ? houseStudy : null;
      if (!(study_?.holdsWall?.() && ['parked', 'weread', 'docking'].includes(study_.state))) {
        const page = study_ ? study_.wallTexture() : null;
        // Walking right up to it in third person puts the camera inside the sheet: draw nothing rather than a white flash.
        const eyeZ = typeof cameraEyeZ === 'function' ? cameraEyeZ() : null;
        if (!(eyeZ !== null && Math.abs(eyeZ - -5.655) < .55)) draw(QUAD, chain(translate(-.7, 1.74, -5.648), scale(3.6, 1.9, 1)), page ? [1, 1, 1] : rgb('#f6ecd2'), page, .85);
      }
    }
    // The banker's lamp pools amber on the desk.
    if (typeof addLight === 'function' && typeof QUAD !== 'undefined' && !hiddenGroup('diary-south')) {
      for (const [w, d, strength] of [[1.5, .95, .1], [.8, .55, .12]]) {
        addLight(QUAD, chain(translate(2.72, .822, 4.84), rotX(-PI / 2), scale(w, d, 1)), rgb('#ffbe6a'), strength);
      }
    }
    if (typeof houseChess !== 'undefined') houseChess.draw();
    flames(11.32, .2, 0, true, 'diary-east', '日记室');
    // Floating books, the quill and the star-rings (hogwarts-magic.js).
    if (typeof houseWizardry !== 'undefined') houseWizardry.drawStudy(typeof clock === 'number' ? clock : 0);
  }

  // ---------------------------------------------------------------- gallery
  // Walls and dado come from drawRoomShell; these are the pieces in front of them.
  function gallery(phase) {
    const L = list();
    const F = fx();
    L.span(-3.4, 3.4, 0, .012, -.5, 2.2, C.teal);
    L.span(-3.15, 3.15, .012, .026, -.3, 2.0, C.mauve);
    // Viewing bench.
    L.span(-1.55, 1.55, .32, .4, .24, 1.06, C.walnut);
    for (const x of [-1.42, 1.42]) for (const z of [.34, .96]) L.span(x - .06, x + .06, 0, .32, z - .06, z + .06, C.walnut);
    for (const x of [-.77, .77]) L.mesh(F.cushionFaces(x, .39, .65, 1.56, .17, .86), C.plum);
    // West window seat.
    L.group('memory-west');
    L.span(-11.83, -10.7, 0, .4, .2, 3.6, C.walnut);
    L.mesh(F.cushionFaces(-11.2, .39, 1.9, .94, .14, 3.34), C.sage);
    for (const [z, color] of [[.55, C.amber], [3.25, C.mauve]]) L.mesh(F.cushionFaces(-11.55, .52, z, .2, .42, .5), color);
    // South keepsake console.
    L.group(null);
    L.span(-6, 6, .14, .84, 4.98, 5.45, C.walnut);
    L.span(-6, 6, .84, .9, 4.95, 5.45, C.oak);
    for (let i = 0; i <= 6; i++) {
      const x = -5.9 + i * 11.8 / 6;
      L.span(x - .05, x + .05, 0, .14, 5.02, 5.4, C.walnut);
      if (i < 6) {
        L.span(x + .12, x + 1.85, .22, .76, 4.965, 4.98, C.timber);
        L.span(x + .95, x + 1.01, .46, .52, 4.94, 4.965, C.brass);
      }
    }
    for (const [x, color] of [[-5.1, C.terra], [.2, C.blue], [4.9, C.sage]]) L.mesh(F.urnFaces(x, .9, 5.2, .2, .48), color);
    for (const x of [-3.4, -2.2, 2.1, 3.3]) {
      L.box(x, 1.13, 5.3, .46, .46, .04, C.brass, { rx: .14 });
      L.box(x, 1.13, 5.265, .36, .36, .02, C.plaster, { rx: .14 });
    }
    tablelamp(L, -1.0, .9, 5.2);
    // Ceiling beam and picture track.
    L.group('memory-ceil');
    L.span(-11.8, 11.8, 4.74, 4.9, -2.3, -1.98, C.walnut);
    L.span(-10.2, 10.2, 4.94, 5, -3.66, -3.58, C.black);
    for (const x of [-8.6, -4.3, 0, 4.3, 8.6]) {
      L.span(x - .02, x + .02, 4.72, 4.94, -3.64, -3.6, C.black);
      L.box(x, 4.66, -3.68, .16, .16, .28, C.black, { rx: -.6 });
      L.box(x, 4.58, -3.8, .11, .11, .03, C.lamp, { rx: -.6, glow: 1 });
    }
    return L.parts;
  }

  function drawGalleryExtras(hour) {
    const phase = phaseOf(hour);
    render('gallery', () => gallery(phase));
  }

  return Object.freeze({
    LAYOUT, blocksHall, blocksRoom, roomPropsFor, chairSpot,
    drawHall1F, drawHall2F, drawRoomShell, keyLayout, rack: Object.freeze({ ...RACK }),
    grandOutline: Object.freeze(GRAND.map(p => Object.freeze(p.slice()))), drawMusicSalon, drawMakerLoft, drawFiresideStudy, drawGalleryExtras,
  });
})();
