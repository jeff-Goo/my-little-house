'use strict';
// 小屋 2.0 「左右横开的自动门」: the hall's south entrance and its storybook facade.
// A 4.0 m x 3.1 m doorway in the south wall (z = 21, x -2..2) with two timber-
// and-brass framed glass leaves that slide sideways into wall pockets (|x| 2..4).
// A brass motion sensor over the lintel glows warm amber at rest and emerald while
// the door opens or stands open. Above the door the old oculus became a half-round
// fanlight (cy 3.25, r 1.6), so the windmill still shows from the hall.
//
//   opens   the kid or any visible peer within |x| < 3.0 and |z - 21| < 3.2, from
//           inside or outside; it slides open in ~0.45 s
//   holds   while anyone stands in the anti-pinch zone |x| < 2.3, |z - 21| < 0.9
//   closes  0.8 s after everyone has gone; a closing leaf that feels someone step
//           into the safety zone reverses at once
//   passes  |x| < 2 * open - 0.49: the gap must be wider than the kid's shoulders
//
// Static frame, facade and gables are cached static batches; only the two leaves,
// their glass and the sensor light are drawn per frame. Bare VM: logic only.
const houseEntry = (() => {
  const Z = 21, HALF = 2, H = 3.1, OPEN_S = .45, HOLD_S = .8, JAMB = 1.94;
  const SENSE = Object.freeze({ x: 3.0, z: 3.2 }), SAFE = Object.freeze({ x: 2.3, z: .9 });
  const FANLIGHT = Object.freeze({ cy: 3.25, r: 1.6 });
  const st = { open: 0, hold: 0, want: false, reversals: 0, near: 0 };
  const clamp01 = v => Math.max(0, Math.min(1, v));
  const ease = t => t * t * (3 - 2 * t);
  const gap = () => ease(st.open);                         // 0 shut .. 1 wide open
  const passHalf = () => Math.min(JAMB - .45, 2 * gap() - .49);
  const inZone = (p, zone) => Math.abs(p.x) < zone.x && Math.abs(p.z - Z) < zone.z;

  // Hall-local people on the ground floor: [{x, z}]. house.js passes the kid and
  // every visible peer standing on level 0 of the hall.
  function update(dt, people = []) {
    if (!(dt > 0)) dt = 0;
    const list = people.filter(p => p && Number.isFinite(p.x) && Number.isFinite(p.z));
    const sensed = list.some(p => inZone(p, SENSE)), safety = list.some(p => inZone(p, SAFE));
    st.near = list.filter(p => inZone(p, SENSE)).length;
    // Anti-pinch: a closing leaf that feels someone in the safety zone reverses.
    if (!st.want && st.open > 0 && safety) st.reversals++;
    if (sensed || safety) { st.hold = 0; st.want = true; }
    else if (st.want) { st.hold += dt; if (st.hold >= HOLD_S) st.want = false; }
    const before = st.open;
    st.open = clamp01(st.open + (st.want ? 1 : -1) * dt / OPEN_S);
    return st.open !== before;
  }
  // Can someone at hall-local x cross the threshold right now?
  const passable = x => Math.abs(x) < passHalf();
  const state = () => ({ open: st.open, gap: gap(), passHalf: passHalf(), want: st.want, hold: st.hold,
    near: st.near, reversals: st.reversals, sensor: st.want || st.open > .02 ? 'open' : 'idle' });
  function reset(open = 0) { st.open = clamp01(open); st.want = st.open > 0; st.hold = 0; }

  // ---------------------------------------------------------------- drawing
  const OAK = '#a8754a', TIMBER = '#8a5a34', BRASS = '#e8bf6a', PLASTER = '#fff0d4', CREAM = '#f6e6c8',
    ROOF = '#c0614b', ROOF2 = '#a8524a', STONE = '#d8c2a0', TRIM = '#fff6e6', DARK = '#5a3a24';
  const live = () => typeof createStaticBatch === 'function' && typeof drawBatch === 'function' &&
    typeof gl !== 'undefined' && !!gl;
  const group = (name, fn) => typeof inGroup === 'function' ? inGroup(name, fn) : fn();

  // The fixed door frame: brass track and threshold, the sensor housing. Hall space.
  function frameItems() {
    const it = [], add = (x, y, z, w, h, d, color, glow = 0) => it.push({ x, y, z, w, h, d, color, glow });
    add(0, .012, Z, 4.0, .024, .5, BRASS, .3);                     // threshold plate
    add(0, .03, Z - .32, 3.8, .012, .1, '#f6d58e', .6);           // warm inside nosing
    add(0, 3.06, Z, 4.0, .07, .16, BRASS, .25);                   // overhead track
    for (const s of [-1, 1]) add(s * 2.0, 3.06, Z, .05, .1, .2, DARK);
    // Sensor housing on the lintel, inside and outside faces.
    for (const f of [-1, 1]) {
      add(0, 3.36, Z + f * .26, .62, .16, .14, BRASS, .3);
      add(0, 3.36, Z + f * .335, .5, .1, .02, '#3b2a1c');
    }
    return it;
  }
  // One leaf in leaf space (x 0 = its middle, y 0 = the floor), at z = 0.
  function leafItems() {
    const it = [], add = (x, y, z, w, h, d, color, glow = 0) => it.push({ x, y, z, w, h, d, color, glow });
    add(-.96, 1.55, 0, .08, 3.08, .07, TIMBER);                    // stiles
    add(.96, 1.55, 0, .08, 3.08, .07, TIMBER);
    add(0, 3.04, 0, 2.0, .1, .07, TIMBER);                          // top rail
    add(0, .09, 0, 2.0, .16, .07, TIMBER);                          // kick rail
    add(0, 1.02, 0, 1.84, .03, .075, BRASS, .3);                    // brass mid bead
    add(0, .18, 0, 1.84, .02, .075, BRASS, .3);
    for (const f of [-1, 1]) {
      add(0, 1.3, f * .06, .035, .95, .035, BRASS, .45);           // vertical brass pull
      add(0, .86, f * .045, .07, .03, .04, BRASS, .3);
      add(0, 1.745, f * .045, .07, .03, .04, BRASS, .3);
    }
    return it;
  }
  let frameBatch, leafBatch, facadeBatch, roofBatch, halfDisc;
  function build() {
    frameBatch ??= createStaticBatch(frameItems());
    leafBatch ??= createStaticBatch(leafItems());
    facadeBatch ??= createStaticBatch(facadeItems());
    roofBatch ??= createStaticBatch(roofItems());
  }
  const leafX = s => s * (1 + 2 * gap());                        // leaf middle, hall x
  function halfDiscMesh() {
    if (halfDisc || typeof mesh !== 'function') return halfDisc;
    const faces = [], n = 16, up = [0, 0, 1];
    for (let k = 0; k < n; k++) {
      const a0 = k * Math.PI / n, a1 = (k + 1) * Math.PI / n;
      faces.push([up, [[0, 0, 0], [Math.cos(a0), Math.sin(a0), 0], [Math.cos(a1), Math.sin(a1), 0], [0, 0, 0]]]);
    }
    return halfDisc = mesh(faces);
  }
  // The door: frame, two sliding leaves and their glass, the sensor light, the fanlight glass.
  function draw() {
    if (!live()) return 0;
    build();
    const silhouette = typeof silhouetteColor !== 'undefined' && silhouetteColor;
    let n = 0;
    group('hall-south', () => {
      n += drawBatch(frameBatch);
      for (const s of [-1, 1]) {
        const x = leafX(s);
        n += drawBatch(leafBatch, translate(x, 0, Z));
        if (!silhouette && typeof addLight === 'function' && typeof QUAD !== 'undefined') {
          // Tinted glass filters what is behind it; a soft warm streak catches the light.
          addLight(QUAD, chain(translate(x, 1.58, Z), scale(1.84, 2.84, 1)), [.86, .95, .97], .32, null, true);
          addLight(QUAD, chain(translate(x - .45, 1.9, Z + .01), rotZ(.35), scale(.12, 2.2, 1)), [1, .93, .8], .05);
        }
      }
      const on = st.want || st.open > .02;
      box(0, 3.36, Z - .352, .16, .06, .02, on ? '#34d399' : '#ffb547', 1);
      box(0, 3.36, Z + .352, .16, .06, .02, on ? '#34d399' : '#ffb547', 1);
      const disc = halfDiscMesh();
      if (disc && !silhouette && typeof addLight === 'function') {
        addLight(disc, chain(translate(0, FANLIGHT.cy, Z), scale(FANLIGHT.r - .02, FANLIGHT.r - .02, 1)), [.97, .9, .74], .3, null, true);
      }
    });
    n += 4;
    return n;
  }
  const rotZ = a => new Float32Array([Math.cos(a), Math.sin(a), 0, 0, -Math.sin(a), Math.cos(a), 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

  // ---------------------------------------------------------------- 2-story south facade
  // Outside the south wall (z > 21.18): warm plaster pilasters and timber trim, a
  // stone porch with lanterns, a little timber balcony at 2F over the door, flower
  // boxes, and the eaves of the twin gables. Purely decorative: no colliders.
  function facadeItems() {
    const it = [], add = (x, y, z, w, h, d, color, glow = 0, more) => it.push({ x, y, z, w, h, d, color, glow, ...more });
    const F = Z + .2;
    // Corner pilasters and a string course at the 2F floor line.
    for (const s of [-1, 1]) {
      add(s * 6.95, 5.4, F + .06, .5, 10.8, .14, TIMBER);
      add(s * 4.4, 5.4, F + .03, .2, 10.8, .08, OAK);
    }
    add(0, 5.45, F + .07, 14.3, .22, .16, TIMBER);                // 2F floor line
    add(0, 10.75, F + .07, 14.3, .16, .18, TIMBER);               // eaves board
    // Half-timbering on the 2F plaster, between the windows.
    for (const s of [-1, 1]) {
      add(s * 5.7, 7.6, F + .02, .1, 2.6, .05, OAK, 0, { rz: s * .5 });
      add(s * 2.25, 9.5, F + .02, 1.8, .1, .05, OAK);
    }
    // Door surround: oak architrave and a gentle porch canopy on brackets.
    for (const s of [-1, 1]) {
      add(s * 2.2, 1.7, F + .04, .22, 3.4, .1, OAK);
      add(s * 2.15, 4.92, F + .42, .14, .65, .78, TIMBER, 0, { rx: -.55 });
      add(s * 2.6, 1.9, F + .12, .14, .22, .14, BRASS, .3);       // lantern brackets
      add(s * 2.6, 1.6, F + .2, .26, .4, .26, '#ffe2a1', 1);      // porch lanterns
      add(s * 2.6, 1.84, F + .2, .32, .06, .32, DARK);
    }
    // Little timber balcony over the door: deck, rail, balusters and flower boxes.
    add(0, 5.32, F + .55, 4.6, .14, 1.1, TIMBER);
    add(0, 6.38, F + 1.08, 4.6, .08, .1, OAK);
    for (let i = 0; i <= 10; i++) add(-2.25 + i * .45, 5.86, F + 1.08, .06, .96, .06, OAK);
    for (const s of [-1, 1]) {
      add(s * 2.28, 5.86, F + .58, .08, 1.0, 1.0, OAK);
      add(s * 1.2, 6.5, F + 1.12, 1.4, .18, .24, '#9a6438');
      for (let k = 0; k < 5; k++) add(s * (.7 + k * .25), 6.64, F + 1.12, .16, .12, .16, k % 2 ? '#f7b8c8' : '#ffd36e');
    }
    // 2F French window frame over the balcony, and the side windows' sills.
    add(0, 8.42, F + .05, 2.3, .14, .12, OAK);
    for (const s of [-1, 1]) {
      add(s * 1.06, 7.15, F + .05, .1, 2.5, .1, OAK);
      add(s * 4, 6.36, F + .1, 2.3, .1, .2, OAK);
      add(s * 4, 8.42, F + .05, 2.3, .12, .1, OAK);
      add(s * 4, 6.48, F + .18, 1.9, .14, .18, '#9a6438');         // window box
      for (let k = 0; k < 4; k++) add(s * (3.3 + k * .45), 6.6, F + .18, .18, .12, .15, k % 2 ? '#f7b8c8' : '#c49bff');
    }
    // Stone porch apron beside the steps.
    for (const s of [-1, 1]) add(s * 4.6, -.6, Z + .62, 4.6, 1.2, .5, STONE);
    return it;
  }
  // Twin pitched gables over 星之厅 (z 6..21): two terracotta roofs side by side
  // with plaster gable faces and timber bargeboards, eaves at the 10.9 roof line.
  function roofItems() {
    const it = [], add = (x, y, z, w, h, d, color, more) => it.push({ x, y, z, w, h, d, color, ...more });
    const z0 = 6, z1 = Z + .5, rise = 2.1;
    for (const s of [-1, 1]) {
      add(s * 3.6, 10.9 + rise / 2, (z0 + z1) / 2, 7.6, rise, z1 - z0 - (s > 0 ? .04 : 0), s < 0 ? ROOF : ROOF2, { type: 'roof' });
      add(s * 3.6, 10.88 + (rise - .2) / 2, Z + .52, 6.9, rise - .2, .06, CREAM, { type: 'roof' });
      add(s * 3.6, 12.2, Z + .56, .5, .5, .05, '#ffe2a1', { glow: .6, rz: Math.PI / 4 });   // gable roundel
      add(s * 3.6, 10.92, Z + .6, 7.6, .1, .14, TIMBER);
    }
    add(0, 11.98, Z + .45, .2, 2.24, .2, TIMBER);                    // valley post
    // 花之厅's pergola keeps its open sky; a timber truss gable frames it at the north end.
    for (const s of [-1, 1]) add(s * 3.6, 11.9, -23.1, 7.6, .16, .2, TIMBER, { rz: s * -.5 });
    add(0, 10.9, -23.1, 14.4, .18, .22, TIMBER);
    return it;
  }
  // The facade and the gables: static, drawn with the hall (the gables go with its roof).
  function drawFacade() {
    if (!live()) return 0;
    if (typeof structureLog !== 'undefined' && structureLog) return 0;
    build();
    let n = 0;
    group('hall-south', () => { n += drawBatch(facadeBatch); });
    if (typeof roofShown !== 'function' || roofShown('hall-ceil')) group('hall-ceil', () => { n += drawBatch(roofBatch); });
    return n;
  }

  return Object.freeze({
    Z, HALF, H, OPEN_S, HOLD_S, SENSE, SAFE, FANLIGHT,
    update, passable, passHalf, gap, state, reset, draw, drawFacade,
    items: () => ({ frame: frameItems(), leaf: leafItems(), facade: facadeItems(), roof: roofItems() }),
  });
})();
