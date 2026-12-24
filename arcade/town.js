'use strict';
// B4 「山脚下的绘本小镇」: the storybook town at the foot of the house's hill.
// Everything south of the hall (z > 21.2), below or beside the door's sightline:
// a walkable stone-step ramp off the automatic glass door (y 0 .. -1.2, z 21.2 ..
// 23.9), six pastel
// cottages and the striped-awning 「团子面包店」, streetlamps that wake at dusk,
// a hilltop bell tower on its round knoll and, framed by the 南门厅 oculus on x = 0,
// a red-capped windmill whose sails turn slowly (still under reduced motion), seen
// from the hall through the glass door and the half-round fanlight above it.
// Seven cottage windows carry the seven room jewels and light up once their
// room has been visited (hallCourt.visited()). A lantern finial with a golden
// weather vane crowns the 光之庭 skylight, and Tuanzi's paw prints run down the
// steps and over the bakery roof for the orbit camera.
// Static geometry goes through createStaticBatch / drawBatch (room.js): a shared
// palette keeps the whole town to a few dozen draws (window.__perf.groups.town).
// Streets, plazas, kerbs, street furniture, lamp posts and trees are town-plan.js.
// blocks(x, z) gives the walkable town its footprints (cottages, bakery, lamps,
// windmill, the wish stand of lanterns.js, and the plan's). No storage, network or timers.
// Bare VM (no gl / createStaticBatch): every entry point is a harmless no-op.
const houseTown = (() => {
  // ------------------------------------------------------------ palette (shared)
  const P = Object.freeze({
    grass: '#8fb86a', verge: '#a7c97a', stone: '#d8c2a0', cobble: '#bfae98', cobble2: '#a99a88',
    cream: '#f6e6c8', apricot: '#f3bf8e', sage: '#b5cba0', sky: '#a9c3dc', rose: '#efb7b0',
    roof: '#c0614b', roof2: '#a8524a', wood: '#9a6438', trim: '#fff6e6', leaf: '#5f8f4e', blossom: '#f7b8c8',
  });
  const BEAM = '#5b3a26', AMBER = '#ffd28a';       // shared with the venues
  const PAW = BEAM;                 // paw prints share the venues' dark timber tone (one range)
  const GOLD = '#e9b84a';
  const JEWEL_FALLBACK = Object.freeze({
    游戏室: '#ff7a6b', 音乐室: '#ffa04d', 回忆馆: '#ffc94f', 花园: '#8fdc6a',
    照片厅: '#56d0c4', 编程室: '#7fb2ff', 日记室: '#c49bff',
  });
  // The five game venues (town-landmarks.js) stand on cottages 1..5; without it they stay cottages.
  const landmarks = typeof houseTownLandmarks !== 'undefined' ? houseTownLandmarks : null;
  const venueOf = i => landmarks ? landmarks.idOfCottage(i) : null;
  const plan = typeof houseTownPlan !== 'undefined' ? houseTownPlan : null;
  const jewels = () => typeof hallCourt !== 'undefined' && hallCourt.JEWEL ? hallCourt.JEWEL : JEWEL_FALLBACK;

  // ------------------------------------------------------------ layout (world metres)
  const GROUND_Y = -1.2;                      // the plinth's foot
  // The south entrance (entry-door.js): a 4 m x 3.1 m glass door and its fanlight.
  const ENTRY = Object.freeze({ x: 0, z: 21, half: 2, height: 3.1, fanY: 3.25, fanR: 1.6 });
  const OCULUS = Object.freeze({ x: 0, y: ENTRY.fanY, z: 21, r: ENTRY.fanR });   // kept name: the fanlight
  const RAMP = Object.freeze({ z0: 21.2, z1: 23.9, half: 2, steps: 9 });
  const WINDMILL = Object.freeze({ x: 0, z: 52, hubY: 8.6, hubZ: 49.35, sail: 4.6 });
  const BELL = Object.freeze({ x: -24, z: 62 });
  // The promenade runs straight down x = 0 (town-plan.js); paw prints follow it.
  const laneX = () => 0;
  // Cottages: x, z, width, depth, wall colour, roof colour; jewel = room for its window.
  const COTTAGES = Object.freeze([
    { x: -11.2, z: 52, w: 4.2, d: 3.6, wall: 'apricot', roof: 'roof', room: '音乐室' },   // west of the windmill
    { x: -14.5, z: 33.5, w: 4.6, d: 3.8, wall: 'sky', roof: 'roof2', room: '游戏室' },
    { x: -9.5, z: 40.5, w: 4, d: 3.4, wall: 'sage', roof: 'roof', room: '回忆馆' },
    { x: 14.5, z: 29, w: 4.4, d: 3.6, wall: 'rose', roof: 'roof2', room: '日记室' },
    { x: 9.8, z: 37, w: 4.2, d: 3.6, wall: 'cream', roof: 'roof', room: '编程室' },
    { x: 15, z: 43, w: 4, d: 3.4, wall: 'apricot', roof: 'roof2', room: '照片厅' },
  ].map(c => Object.freeze(c)));
  // East of the windmill, facing it: with the music cottage it frames the mill ring, and the
  // front lawn (z 22 .. 36) stays open toward the tavern and the race.
  const BAKERY = Object.freeze({ x: 11.2, z: 52, w: 5, d: 3.8, room: '花园' });
  // The six live lamps of the spine, in facing pairs from north to south.
  const LAMPS = Object.freeze((plan ? plan.PLAN.lamps : [[-6.5, 28.5], [6.5, 28.5], [-2.75, 38.8], [2.75, 38.8], [-2.75, 45.2], [2.75, 45.2]])
    .map(([x, z]) => Object.freeze({ x, z })));
  const TREE = Object.freeze({ x: -3.6, z: 36.5 });

  // ------------------------------------------------------------ helpers
  const clamp01 = v => Math.max(0, Math.min(1, v));
  const hex3 = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
  const mixHex = (a, b, t) => '#' + hex3(a).map((v, i) => Math.round((v + (hex3(b)[i] - v) * t) * 255)
    .toString(16).padStart(2, '0')).join('');
  const live = () => typeof gl !== 'undefined' && !!gl && typeof createStaticBatch === 'function' &&
    typeof drawBatch === 'function';
  let mq;
  function reduced() {
    if (typeof reducedMotion === 'function') return !!reducedMotion();
    if (mq === undefined) mq = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
    return !!(mq && mq.matches);
  }
  const hour = () => typeof houseSky !== 'undefined' && houseSky.hourNow ? houseSky.hourNow() : 12;
  // 0 by day, rising through dusk to 1 at night (same rule as the hall's lantern lamps).
  function lampLevel(h = hour()) {
    if (typeof hallCourt !== 'undefined' && hallCourt.lightState) {
      const L = hallCourt.lightState(h);
      return clamp01(Math.max(L.lamp, L.night * .8) / .8);
    }
    const x = ((Number(h) || 0) % 24 + 24) % 24;
    return x >= 19.5 || x < 5.5 ? 1 : x > 17.2 ? clamp01((x - 17.2) / 2.3) : x < 6.6 ? clamp01((6.6 - x) / 1.1) : 0;
  }
  // Lamp i wakes in turn as the level rises: down the lane, one after another.
  const lampOn = (level, i) => clamp01((level - .08 - i * .1) / .2);
  const visited = () => typeof hallCourt !== 'undefined' && hallCourt.visited ? hallCourt.visited() : [];

  // ------------------------------------------------------------ static town
  // The lantern every building of the village hangs, on a wall at x facing `out`.
  function villageLantern(add, x, out, y, z) {
    add(BEAM, x + out * .08, y + .19, z, .16, .03, .03);
    add('roof2', x + out * .15, y + .13, z, .2, .07, .2);
    add(AMBER, x + out * .15, y, z, .12, .18, .12, { glow: .6 });
    add(BEAM, x + out * .15, y - .11, z, .15, .04, .15);
  }
  function townItems() {
    const it = [];
    const add = (color, x, y, z, w, h, d, extra) => it.push({ x, y, z, w, h, d, color: P[color] || color, ...extra });
    const G = GROUND_Y;
    // Ground: a broad lawn south of the plinth.
    add('grass', 0, G - .15, 46, 76, .3, 50);
    if (plan) it.push(...plan.knoll(P.grass));          // the round knoll under the bell tower
    // Front steps: nine shallow warm stone treads from the door sill (0) down to the
    // lawn (-1.2). Each tread top sits on the walkable ramp line at its middle.
    const run = (RAMP.z1 - RAMP.z0) / RAMP.steps;
    for (let i = 0; i < RAMP.steps; i++) {
      const top = G * (i + .5) / RAMP.steps, z = RAMP.z0 + (i + .5) * run;
      add('stone', 0, (top + G - .02) / 2, z, RAMP.half * 2, top - G + .02, run + .002);
      add('trim', 0, top + .005, z - run / 2 + .03, RAMP.half * 2 - .1, .012, .05);   // a pale nosing
    }
    // Low stone cheeks beside the steps, stepping down with them.
    for (const s of [-1, 1]) for (let i = 0; i < 3; i++) {
      const z = RAMP.z0 + (i + .5) * (RAMP.z1 - RAMP.z0) / 3, top = G * (i * 3 + 1.5) / RAMP.steps + .42;
      add('stone', s * 2.17, (top + G) / 2, z, .34, top - G, (RAMP.z1 - RAMP.z0) / 3 + .002);
      add('trim', s * 2.17, top + .03, z, .4, .06, (RAMP.z1 - RAMP.z0) / 3 - .04);
    }
    // Cottages: walls, a darker plinth, door, white trim and window frames, pitched roof, chimney.
    const cottage = (c, wall, roof) => {
      const H = 2.6, base = G;
      add(wall, c.x, base + H / 2, c.z, c.w, H, c.d);
      add('stone', c.x, base + .15, c.z, c.w + .12, .3, c.d + .12);
      add('trim', c.x, base + H + .04, c.z, c.w + .1, .08, c.d + .1);
      add(roof, c.x, base + H + .75, c.z, c.d + .5, 1.4, c.w + .6, { type: 'roof', ry: Math.PI / 2 });
      add('roof2', c.x + c.w * .25, base + H + 1.35, c.z + c.d * .2, .45, 1.1, .45);   // chimney
      add('trim', c.x + c.w * .25, base + H + 1.92, c.z + c.d * .2, .55, .1, .55);
      // Door and window frame on the face toward the lane.
      const dir = c.x < 0 ? 1 : -1, fx = c.x + dir * (c.w / 2 + .02);
      add('trim', c.x + dir * (c.w + .6) / 2, base + H + .75, c.z, .04, .12, .12);  // ridge boss
      add('wood', fx, base + .9, c.z - .7, .06, 1.6, .8);
      add('trim', fx, base + 1.72, c.z - .7, .07, .1, .96);
      add('trim', fx, base + 1.55, c.z + .8, .07, 1.05, 1.15);   // window frame (jewel pane drawn live)
      add('wood', fx + dir * .08, base + .98, c.z + .8, .2, .06, 1.2);  // sill / window box
      add('apricot', fx + dir * .12, base + 1.06, c.z + .8, .16, .1, 1.05);
      // A north window toward the house, frame only.
      add('trim', c.x, base + 1.6, c.z - c.d / 2 - .02, 1, 1, .06);
    };
    COTTAGES.forEach((c, i) => { if (!venueOf(i)) cottage(c, c.wall, c.roof); });
    // Village DNA on the first cottage: eaves with a fascia and ridge cap, a chimney pot, a
    // framed door under a porch hood, shutters and the amber lantern of the venues.
    {
      const c = COTTAGES[0], H = 2.6, fx = c.x + c.w / 2, top = G + H + .08, half = (c.d + .5) / 2, long = c.w + .6;
      const pitch = Math.atan2(1.4, half), run = Math.hypot(1.4, half);
      for (const s of [-1, 1]) {
        add(BEAM, c.x, top, c.z + s * half, long + .06, .11, .08);
        for (const e of [-1, 1])                                       // bargeboards up both gables
          add(BEAM, c.x + e * long / 2, top + .67, c.z + s * half / 2, .08, .1, run, { rx: s * pitch });
      }
      add('roof2', c.x, top + 1.39, c.z, long + .1, .12, .2);
      add('roof2', c.x + c.w * .25, G + H + 2.08, c.z + c.d * .2, .22, .24, .22);
      for (const s of [-1, 1]) add(BEAM, fx + .06, G + .92, c.z - .7 + s * .47, .11, 1.84, .1);
      add(BEAM, fx + .06, G + 1.86, c.z - .7, .11, .1, 1.04);
      for (const y of [.5, 1.2]) add(BEAM, fx + .055, G + y, c.z - .7, .03, .06, .62);
      add(GOLD, fx + .08, G + .95, c.z - .46, .06, .06, .06);
      add('roof2', fx + .26, G + 2.08, c.z - .7, .56, .07, 1.3, { rz: -.3 });
      for (const s of [-1, 1]) add(BEAM, fx + .15, G + 1.92, c.z - .7 + s * .52, .36, .05, .05, { rz: .55 });
      for (const s of [-1, 1]) {                                       // shutters
        add('leaf', fx + .07, G + 1.55, c.z + .8 + s * .72, .05, 1.0, .24);
        for (const y of [1.25, 1.55, 1.85]) add('trim', fx + .1, G + y, c.z + .8 + s * .72, .02, .045, .2);
      }
      for (let i = 0; i < 5; i++) add('leaf', fx + .16, G + 1.08, c.z + .42 + i * .19, .12, .11, .12, { ry: i });
      villageLantern(add, fx, 1, G + 1.72, c.z - 1.42);
    }

    // 「团子面包店」: cream walls, terracotta roof, chimney, a big shop window toward the lane
    // and a striped awning in apricot and cream.
    {
      const b = BAKERY, H = 2.8, fx = b.x - b.w / 2 - .02;
      add('cream', b.x, G + H / 2, b.z, b.w, H, b.d);
      add('stone', b.x, G + .15, b.z, b.w + .12, .3, b.d + .12);
      add('trim', b.x, G + H + .04, b.z, b.w + .1, .08, b.d + .1);
      add('roof', b.x, G + H + .8, b.z, b.w + .6, 1.5, b.d + .5, { type: 'roof' });
      add('roof2', b.x + 1.2, G + H + 1.5, b.z + .9, .55, 1.4, .55);
      add('trim', b.x + 1.2, G + H + 2.25, b.z + .9, .65, .12, .65);
      add('wood', fx, G + 1, b.z + 1.1, .06, 1.8, .9);                 // door
      add('trim', fx, G + 1.35, b.z - .5, .07, 1.45, 2.1);              // shop window frame
      add('wood', fx - .5, G + 2.05, b.z - .5, .12, .5, 2.4);           // sign board backing
      for (let i = 0; i < 7; i++)                                        // awning stripes, tilted out
        add(i % 2 ? 'cream' : 'apricot', fx - .45, G + 2.42, b.z - 1.65 + i * .4 + .2, .95, .05, .4, { rz: -.42 });
      add('apricot', fx - .9, G + 2.2, b.z - .25, .05, .18, 2.8);       // scalloped valance
      // A barrel and bread crates by the door.
      add('wood', fx - .5, G + .35, b.z + 1.85, .55, .7, .55);
      add('apricot', fx - .5, G + .74, b.z + 1.85, .45, .08, .45);

      // Stone quoins at the four corners.
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) for (let i = 0; i < 7; i++) {
        const long = i % 2 ? .24 : .38;
        add('stone', b.x + sx * (b.w / 2 + .012 - long / 2), G + .48 + i * .34, b.z + sz * (b.d / 2 + .012 - .07), long, .3, .17);
      }
      // Eave fascia and ridge cap on the same roof pitch.
      for (const s of [-1, 1]) add(BEAM, b.x + s * (b.w + .6) / 2, G + H + .07, b.z, .09, .11, b.d + .56);
      add('roof2', b.x, G + H + 1.57, b.z, .22, .13, b.d + .56);
      // A round head over the shop window.
      for (let i = 0; i < 9; i++) {
        const a = (i + .5) / 9 * Math.PI;
        add('wood', fx - .05, G + 2.0 + .34 * Math.sin(a), b.z - .5 + 1.02 * Math.cos(a), .09, .09, .42,
          { rx: Math.atan2(.34 * Math.cos(a), 1.02 * Math.sin(a)) });
      }
      // A dormer low on the west slope, south of the paw prints.
      {
        const dx = b.x - 1.65, dz = b.z + 1.38;
        add('cream', dx, G + H + .68, dz, .72, .6, .6);
        add('roof2', dx - .04, G + H + 1.15, dz, .76, .34, .92, { type: 'roof', ry: Math.PI / 2 });
        add('sky', dx - .37, G + H + .7, dz, .04, .32, .3);
        for (const s of [-1, 1]) add('trim', dx - .39, G + H + .7, dz + s * .17, .05, .4, .05);
        for (const y of [.5, .9]) add('trim', dx - .39, G + H + y, dz, .07, .05, .42);
      }
      // The bread oven and its chimney against the south wall.
      {
        const ox = b.x - 1.1, oz = b.z + b.d / 2;
        add('stone', ox, G + .32, oz + .11, .86, .64, .22);
        add('roof2', ox, G + .72, oz + .11, .72, .18, .2);
        add(BEAM, ox, G + .3, oz + .226, .34, .34, .014);
        add('roof', ox, G + 2.1, oz + .09, .38, 2.7, .18);
        add('stone', ox, G + 3.5, oz + .1, .5, .1, .28);
        add('roof2', ox, G + 3.68, oz + .1, .16, .26, .16);
      }
      // A pretzel on its bracket beside the door.
      {
        const pz = b.z + 1.78, px = fx - .5;
        add(BEAM, fx - .28, G + 2.3, pz, .56, .045, .045);
        add(BEAM, px, G + 2.22, pz, .02, .14, .02);
        for (const [x, y, rz] of [[-.17, 1.98, 1.2], [-.12, 2.12, .5], [0, 2.14, -.2], [.12, 2.12, -.5], [.17, 1.98, -1.2],
          [.1, 1.86, .4], [-.1, 1.86, -.4], [0, 1.96, .8], [0, 1.96, -.8]]) add(GOLD, px + x, G + y, pz, .15, .055, .06, { rz });
      }
      // Crates of bread under the window.
      for (const [dz, y] of [[-1.02, .2], [-.52, .2], [-.77, .52]]) {
        add('wood', fx - .26, G + y, b.z + dz, .38, .3, .42);
        add('trim', fx - .26, G + y + .05, b.z + dz, .4, .04, .44);
        for (const s of [-.11, .07]) add('apricot', fx - .27, G + y + .19, b.z + dz + s, .24, .09, .13, { ry: s * 4 });
      }
      villageLantern(add, fx, -1, G + 1.78, b.z + .66);
    }

    // Windmill tower: an octagonal cream plaster tower, tapering, with a stone foot,
    // a door and little windows, crowned with a red cap.
    {
      const { x, z } = WINDMILL;
      add('stone', x, G + .35, z, 4.2, .7, 4.2);
      add('stone', x, G + .35, z, 4.2, .7, 4.2, { ry: Math.PI / 4 });
      const levels = [[3.6, 2.6], [3.3, 2.6], [3.0, 2.6]];
      let y = G + .7;
      for (const [s, h] of levels) {
        add('cream', x, y + h / 2, z, s, h, s);
        add('cream', x, y + h / 2, z, s, h, s, { ry: Math.PI / 4 });
        add('trim', x, y + h - .05, z, s + .12, .1, s + .12);
        add('trim', x, y + h - .05, z, s + .12, .1, s + .12, { ry: Math.PI / 4 });
        y += h;
      }
      add('wood', x, G + 1.65, z - 1.82, .95, 1.8, .1);                       // door (north, to the town)
      add('trim', x, G + 2.62, z - 1.83, 1.1, .12, .1);
      for (const [wy, wz] of [[4.6, -1.67], [7.2, -1.52]]) add('sky', x, G + wy, z + wz, .55, .7, .08);
      for (const s of [-1, 1]) add('sky', x + s * 1.68, G + 4.2, z, .08, .6, .5);
      // Red cap: two crossed pitched roofs and a little finial.
      add('roof', x, y + .8, z - .1, 3.5, 1.6, 4.1, { type: 'roof' });
      add('roof', x, y + .8, z - .1, 3.5, 1.6, 3.5, { type: 'roof', ry: Math.PI / 2 });
      add('trim', x, y + 1.72, z - .1, .16, .3, .16);
      add('wood', x, WINDMILL.hubY, WINDMILL.hubZ + .95, .32, .32, 1.9);       // axle out of the cap (clears roof & tower)
      // A balcony ring round the middle.
      add('wood', x, G + 3.35, z, 4.1, .12, 4.1);
    }
    // Hilltop bell tower on the west mound: a tall cream tower, open belfry, red spire.
    {
      const { x, z } = BELL, base = GROUND_Y + 2.1;
      add('cream', x, base + 3.5, z, 2.2, 7, 2.2);
      add('trim', x, base + 7.05, z, 2.5, .15, 2.5);
      for (const [dx, dz] of [[-.95, -.95], [.95, -.95], [-.95, .95], [.95, .95]]) add('cream', x + dx, base + 7.9, z + dz, .3, 1.6, .3);
      add(GOLD, x, base + 7.75, z, .7, .8, .7);
      add('trim', x, base + 8.75, z, 2.5, .15, 2.5);
      add('roof', x, base + 10.1, z, 2.5, 2.6, 2.5, { type: 'roof' });
      add('roof', x, base + 10.1, z, 2.5, 2.6, 2.5, { type: 'roof', ry: Math.PI / 2 });
      add('sky', x, base + 5.2, z - 1.12, .7, 1.1, .06);
      add(GOLD, x, base + 4, z - 1.12, .9, .9, .05);                           // clock face
    }

    // Orbit secret: Tuanzi's paw prints down the steps, along the lane edge and over the bakery roof.
    for (let i = 1; i < RAMP.steps; i += 2) {
      const top = G * (i + .5) / RAMP.steps;
      add(PAW, (i % 4 === 1 ? .35 : .05) + .4, top + .02, RAMP.z0 + (i + .5) * (RAMP.z1 - RAMP.z0) / RAMP.steps, .14, .012, .12);
    }
    for (let i = 0; i < 8; i++) add(PAW, laneX(24.4 + i * .6) + 1.1 + (i % 2) * .22, G + .046, 24.4 + i * .6, .13, .012, .11);
    {
      // Roof ridge runs along z: prints climb the west slope at its pitch.
      const b = BAKERY, H = 2.8, pitch = Math.atan2(1.5, (b.w + .6) / 2);
      for (let i = 0; i < 6; i++) {
        const t = (i + .5) / 6, u = (b.w + .6) / 2 * (1 - t);
        add(PAW, b.x - u + .02 * (i % 2), G + H + .05 + 1.5 * t + .03, b.z - 1.2 + i * .45 + (i % 2) * .2, .14, .02, .12, { rz: pitch });
      }
    }
    return it;
  }

  // Sails: four arms round the hub in hub space (z = 0 the sail plane), turned about z.
  function sailItems() {
    const it = [], L = WINDMILL.sail;
    for (let k = 0; k < 4; k++) {
      const a = k * Math.PI / 2, c = Math.cos(a), s = Math.sin(a);
      // Spar along the arm.
      it.push({ x: c * L / 2, y: s * L / 2, z: 0, w: L, h: .16, d: .12, color: P.wood, rz: a });
      // Lattice: cream sail cloth beside the spar, with wooden cross-bars.
      const off = .48;
      it.push({ x: c * (L * .58) - s * off, y: s * (L * .58) + c * off, z: .02, w: L * .74, h: .78, d: .04, color: P.trim, rz: a });
      for (let j = 0; j < 4; j++) {
        const r = L * (.3 + j * .19);
        it.push({ x: c * r - s * off, y: s * r + c * off, z: -.02, w: .06, h: .86, d: .05, color: P.wood, rz: a });
      }
    }
    it.push({ x: 0, y: 0, z: -.05, w: .5, h: .5, d: .3, color: P.roof2, rz: Math.PI / 4 });
    return it;
  }

  // The lantern finial: a timber cornice round the 光之庭 skylight, a gold ball and a vane.
  // 小屋 2.0 lifts the lantern 3 m into a cupola above the 10.9 roof (LIFT).
  const LIFT = typeof houseLevels !== 'undefined' ? houseLevels.LIFT : 3.0;
  const VANE = Object.freeze({ x: 0, z: -1, y: 9.8 + LIFT });
  function vaneItems() {
    const it = [], { x, z, y } = VANE, OAK = '#8a5a34';
    for (let k = 0; k < 8; k++) {
      const phi = k * Math.PI / 4, r = 3.75;
      it.push({ x: x + r * Math.sin(phi), y: y - .05, z: z + r * Math.cos(phi), w: 3.2, h: .16, d: .22, color: OAK, ry: phi - Math.PI / 2 });
    }
    it.push({ x, y: y + .05, z, w: .5, h: .18, d: .5, color: OAK, ry: Math.PI / 8 });
    it.push({ x, y: y + .5, z, w: .06, h: .9, d: .06, color: GOLD });
    it.push({ x, y: y + .4, z, w: .2, h: .2, d: .2, color: GOLD, ry: Math.PI / 4, rx: Math.PI / 4 });
    // Compass letters: small crossed bars.
    it.push({ x, y: y + .7, z, w: .5, h: .025, d: .025, color: GOLD });
    it.push({ x, y: y + .7, z, w: .025, h: .025, d: .5, color: GOLD });
    return it;
  }

  // Arrow pointing south at rest, in pivot-local space.
  function arrowItems() {
    return [
      { x: 0, y: .85, z: 0, w: .04, h: .04, d: .9, color: GOLD },
      { x: 0, y: .85, z: .5, w: .16, h: .04, d: .16, color: GOLD, ry: Math.PI / 4 },
      { x: 0, y: .92, z: -.38, w: .03, h: .2, d: .22, color: GOLD },
    ];
  }

  // ------------------------------------------------------------ live pieces
  // Cottage windows (one per room jewel) and the bakery's shop window.
  function windowSpots() {
    const out = COTTAGES.map((c, i) => {
      if (venueOf(i)) return { room: c.room, ...landmarks.window(venueOf(i)) };
      const dir = c.x < 0 ? 1 : -1;
      return { room: c.room, x: c.x + dir * (c.w / 2 + .05), y: GROUND_Y + 1.55, z: c.z + .8, w: .06, h: .85, d: .95 };
    });
    out.push({ room: BAKERY.room, x: BAKERY.x - BAKERY.w / 2 - .06, y: GROUND_Y + 1.35, z: BAKERY.z - .5, w: .05, h: 1.3, d: 1.95 });
    return out;
  }
  const WINDOWS = Object.freeze(windowSpots().map(w => Object.freeze(w)));
  function windowLook(room, lit, level) {
    const j = jewels()[room] || '#ffd98a';
    if (lit) return { color: mixHex(j, '#fff0c4', .35 + .1 * level), glow: .85 + .15 * level };
    return { color: mixHex(j, '#55607a', .62 - .2 * level), glow: .08 + .25 * level };
  }

  let townList, townBatch, sailBatch, vaneBatch, arrowBatch;
  // One step per static batch (the big one lists its items first): warm-up (warmup.js) runs them a frame apart.
  const BUILD_STEPS = Object.freeze([
    () => { if (!townBatch) townList = townItems(); },
    () => { townBatch ??= createStaticBatch(townList || townItems()); townList = null; },
    () => { sailBatch ??= createStaticBatch(sailItems()); },
    () => { vaneBatch ??= createStaticBatch(vaneItems()); },
    () => { arrowBatch ??= createStaticBatch(arrowItems()); },
    ...(landmarks ? landmarks.STEPS : []),
    ...(plan ? plan.STEPS : []),
  ]);
  function build() { for (const step of BUILD_STEPS) step(); }
  const warmSteps = () => live() ? BUILD_STEPS.slice() : [];
  const time = () => typeof clock === 'number' && Number.isFinite(clock) ? clock : 0;
  const sailAngle = (t = time()) => reduced() ? .3 : .3 + t * .42;
  const vaneAngle = (t = time()) => reduced() ? 0 : .46 * Math.sin(t * .55);
  function sailModel(angle) {
    const c = Math.cos(angle), s = Math.sin(angle);
    return new Float32Array([c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, WINDMILL.x, WINDMILL.hubY, WINDMILL.hubZ, 1]);
  }
  let lastState = null;
  function draw() {
    if (!live()) return 0;
    // Silhouette passes (kid visibility) and the structure log ignore scenery.
    if ((typeof silhouetteColor !== 'undefined' && silhouetteColor) ||
        (typeof structureLog !== 'undefined' && structureLog)) return 0;
    build();
    const opts = { group: 'town', layer: 'base' };
    let n = 0;
    n += drawBatch(townBatch, undefined, 0, opts);
    const angle = sailAngle();
    n += drawBatch(sailBatch, sailModel(angle), 0, opts);
    const level = lampLevel(), seen = new Set(visited());
    if (landmarks) n += landmarks.draw(level);
    if (plan) n += plan.draw(level);
    // Lanterns: each wakes in turn, warm glass and a pool of light on the cobbles.
    const lamps = LAMPS.map((l, i) => lampOn(level, i));
    LAMPS.forEach((l, i) => {
      const on = lamps[i];
      box(l.x, GROUND_Y + 2.7, l.z, .27, .36, .27, on > .02 ? mixHex('#f3e2c0', '#ffd27a', on) : '#e9dcc0', .15 + .85 * on,
        opts);
    });
    // Windows: jewels of visited rooms glow warm; the bakery glows at dusk anyway.
    for (const w of WINDOWS) {
      const lit = seen.has(w.room);
      const look = w.room === BAKERY.room && !lit
        ? { color: mixHex('#f6d9a4', '#ffbe5c', level), glow: .25 + .75 * level }
        : windowLook(w.room, lit, level);
      box(w.x, w.y, w.z, w.w, w.h, w.d, look.color, look.glow, opts);
    }
    const b = BAKERY;
    // Shop sign: 「团子面包店」 painted plank (a cream bar with a glow at night).
    box(b.x - b.w / 2 - .63, GROUND_Y + 2.05, b.z - .5, .04, .36, 2.2, '#fff3dc', .2 + .5 * level, opts);
    n += LAMPS.length + WINDOWS.length + 1;
    // Lantern finial and vane: only while the hall's ceiling is shown, and with it.
    if (typeof roofShown === 'function' && roofShown('hall-ceil')) {
      n += drawBatch(vaneBatch, undefined, 0, opts);
      n += drawBatch(arrowBatch, chain(translate(VANE.x, VANE.y, VANE.z), rotY(vaneAngle())), 0, opts);
    }
    // Light pools (additive; skipped automatically in offscreen passes).
    if (typeof addLight === 'function' && typeof mesh === 'function' && level > .02) {
      const oct = pool();
      LAMPS.forEach((l, i) => {
        if (lamps[i] > .02) addLight(oct, chain(translate(l.x, GROUND_Y + .1, l.z), scale(1.9, 1, 1.9)), [1, .78, .45], .3 * lamps[i], 'town');
      });
      addLight(oct, chain(translate(b.x - b.w / 2 - 1.3, GROUND_Y + .1, b.z - .5), scale(1.6, 1, 2.2)), [1, .74, .4], .26 * level, 'town');
      for (const w of WINDOWS) if (seen.has(w.room) && w.room !== BAKERY.room) {
        const dir = w.x < 0 ? 1 : -1;
        addLight(oct, chain(translate(w.x + dir * 1, GROUND_Y + .1, w.z), scale(1.1, 1, 1)), hex3(jewels()[w.room]), .22 * (.4 + .6 * level), 'town');
      }
    }
    lastState = { draws: n, level, lamps, sail: angle, visited: [...seen] };
    return n;
  }
  let POOL = null;
  function pool() {
    if (POOL) return POOL;
    const up = [0, 1, 0], faces = [], R = 1 / Math.cos(Math.PI / 8);
    for (let k = 0; k < 8; k++) {
      const a0 = (k - .5) * Math.PI / 4, a1 = (k + .5) * Math.PI / 4;
      faces.push([up, [[0, 0, 0], [R * Math.sin(a0), 0, R * Math.cos(a0)], [R * Math.sin(a1), 0, R * Math.cos(a1)], [0, 0, 0]]]);
    }
    return POOL = mesh(faces);
  }

  // Does the south entrance frame (x, y, z) for an eye at (ex, ey, ez)? The ray to
  // the target crosses the wall plane inside the glass door or the half-round fanlight.
  function throughOculus(target, eye = { x: 0, y: 1.7, z: 12 }) {
    const z = target.hubZ ?? target.z, yTarget = target.hubY ?? target.y;
    const dz = z - eye.z;
    if (!(dz > 0) || eye.z >= ENTRY.z) return false;
    const t = (ENTRY.z - eye.z) / dz;
    const x = eye.x + (target.x - eye.x) * t, y = eye.y + (yTarget - eye.y) * t;
    const door = Math.abs(x - ENTRY.x) < ENTRY.half - .06 && y > 0 && y < ENTRY.height;
    const fan = y >= ENTRY.fanY && Math.hypot(x - ENTRY.x, y - ENTRY.fanY) < ENTRY.fanR - .04;
    return door || fan;
  }

  // ------------------------------------------------------------ walkable town
  // Footprints where the kid (half width .45) cannot stand, on the lawn (y -1.2).
  const KID = .45;
  const FOOT = (() => {
    const rects = [], discs = [];
    for (const c of COTTAGES) rects.push([c.x, c.z, c.w / 2 + .1, c.d / 2 + .1]);
    rects.push([BAKERY.x, BAKERY.z, BAKERY.w / 2 + .1, BAKERY.d / 2 + .1]);
    rects.push([BAKERY.x - BAKERY.w / 2 - .52, BAKERY.z + 1.85, .3, .3]);          // barrel and crates
    rects.push([BAKERY.x - 1.1, BAKERY.z + BAKERY.d / 2 + .11, .43, .11]);          // bread oven
    rects.push([BAKERY.x - BAKERY.w / 2 - .27, BAKERY.z - .77, .22, .47]);          // bread crates
    for (const l of LAMPS) discs.push([l.x, l.z, .2]);
    discs.push([TREE.x, TREE.z, .25], [TREE.x + 0.7, TREE.z, 0.28], [WINDMILL.x, WINDMILL.z, 2.98]);
    return Object.freeze({ rects, discs });
  })();
  function blocks(x, z) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return true;
    for (const [cx, cz, hx, hz] of FOOT.rects) if (Math.abs(x - cx) < hx + KID && Math.abs(z - cz) < hz + KID) return true;
    for (const [cx, cz, r] of FOOT.discs) if (Math.hypot(x - cx, z - cz) < r + KID) return true;
    // The holiday tree and snowmen (holiday-christmas.js): false when they are off or not loaded.
    if (typeof houseChristmas !== 'undefined' && houseChristmas.blocks(x, z, KID)) return true;
    return (!!plan && plan.blocks(x, z, KID)) || (!!landmarks && landmarks.blocks(x, z, KID));
  }
  // Exterior envelope. The separate finial sits above the hall lantern.
  function bounds() {
    const items = townItems();
    const sailRadius = Math.max(...sailItems().map(i => Math.hypot(i.x, i.y) + Math.hypot(i.w, i.h) / 2));
    let minZ = WINDMILL.hubZ - .2, maxZ = WINDMILL.hubZ + .2;
    let minX = WINDMILL.x - sailRadius, maxX = WINDMILL.x + sailRadius, maxY = WINDMILL.hubY + sailRadius;
    for (const i of items) {
      // Town pieces rotate around Y and Z. Transform their enclosing box extents.
      const cy = Math.abs(Math.cos(i.ry ?? 0)), sy = Math.abs(Math.sin(i.ry ?? 0));
      const cz = Math.abs(Math.cos(i.rz ?? 0)), sz = Math.abs(Math.sin(i.rz ?? 0));
      const halfX = (cy * i.w + sy * i.d) / 2, halfZ = (sy * i.w + cy * i.d) / 2;
      const extentX = cz * halfX + sz * i.h / 2;
      minZ = Math.min(minZ, i.z - halfZ); maxZ = Math.max(maxZ, i.z + halfZ);
      minX = Math.min(minX, i.x - extentX); maxX = Math.max(maxX, i.x + extentX);
      maxY = Math.max(maxY, i.y + sz * halfX + cz * i.h / 2);
    }
    return { minZ, maxZ, minX, maxX, maxY, items: items.length };
  }

  return Object.freeze({
    draw, warmSteps, lampLevel, lampOn, sailAngle, throughOculus, throughEntry: throughOculus, blocks, bounds, windowLook, vaneAngle,
    PALETTE: P, OCULUS, ENTRY, RAMP, WINDMILL, BELL, BAKERY, COTTAGES, LAMPS, WINDOWS, TREE, VANE, GROUND_Y,
    laneX, items: () => ({ town: townItems(), sails: sailItems(), vane: vaneItems(), arrow: arrowItems() }),
    debug: () => ({ built: !!townBatch, batches: [townBatch, sailBatch, vaneBatch, arrowBatch].map(b => b ? b.ranges.length : 0), last: lastState && { ...lastState } }),
  });
})();
