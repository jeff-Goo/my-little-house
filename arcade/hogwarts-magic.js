'use strict';
// 🪄 魔法氛围: a year-round breath of the old castle inside the house. Whole and removable, and nothing to do with
// arcade/magic.js (houseMagic) or with the Christmas switch.
//   大厅     a sky of floating candles under the atrium roof, and a holly wand on its stand by the hearth: E 荧光闪烁
//   日记室   open books adrift over the high shelves, a golden quill over the ink pot, brass star-rings by the window
//   照片厅   candles and gold dust high over the arches and over the pictures of every album
//
// Callers (each asks first whether this file is here; each returns its number of draws):
//   drawHall(clock)  house.js        drawStudy(clock)  indoor-villa.js     drawGallery(clock, x0, x1, corridor)  gallery.js
//   drawGlow(cam, clock)  room.js, after the scenery: every light that faces the eye, queued with addLight()
//   action(kid, scene)  immersion.js        hallBlocks(x, z)  house.js
// Switched off, every one of them answers 0, null or false: no draw, no light, no prompt, no sound, nothing solid.
// Bodies are static batches moved by a matrix (nothing is uploaded while they float); the lights are one small buffer
// of cards a tint. Bare VM: loading touches no DOM, GL, audio or storage, and every entry point is a safe no-op.
const houseWizardry = (() => {
  const KEY = 'house.wizardry.v1', TAU = Math.PI * 2;
  const WAX = '#f3e4c4', FLAME = '#ffe7a8', WALNUT = '#5a3418', BRASS = '#d8ab55', VELVET = '#3a2c66', HOLLY = '#8c5426',
    PAPER = '#f4e7c8', INK = '#8f6f45', GILT = '#e6bd62';
  // The wand's stand: the quiet corner between the hearth (z 3.1) and the west archway (z 1), out of the way of the
  // lounge, the archway and the 影院 door. Whoever reaches it is out of reach of the fire's own prompt.
  const STAND = Object.freeze({ x: -9.42, z: 1.62, y: .98, reach: 1.35, solid: .5, south: 1.88 });
  const HEARTH = Object.freeze({ x: -9.0, y: .7, z: 4.2 });
  const LUMOS_S = 6.6, AGAIN_S = 2.4;

  // ------------------------------------------------------------ the switch
  let enabled = null, lumosAt = -Infinity;
  function isEnabled() {
    if (enabled === null) {
      try { enabled = typeof localStorage === 'undefined' || localStorage.getItem(KEY) !== 'off'; } catch { enabled = true; }
    }
    return enabled;
  }
  function setEnabled(on) {
    enabled = !!on;
    try { if (typeof localStorage !== 'undefined') localStorage.setItem(KEY, enabled ? 'on' : 'off'); } catch { /* only for now */ }
    if (!enabled) { lumosAt = -Infinity; hush(); }
    return enabled;
  }

  // ------------------------------------------------------------ small helpers
  const finite = v => typeof v === 'number' && Number.isFinite(v);
  const clamp01 = v => (v > 0 ? Math.min(1, v) : 0);
  const smooth = (a, b, v) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };
  const lerp = (a, b, t) => a + (b - a) * t;
  const wrap = v => v - Math.floor(v);
  const noise = n => wrap(Math.sin(n * 127.1 + 11.7) * 43758.5453);
  const calm = () => typeof reducedMotion === 'function' && !!reducedMotion();
  const time = t => (calm() || !finite(t) ? 0 : t);
  const now = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now()) / 1000;
  const live = () => isEnabled() && typeof gl !== 'undefined' && !!gl && typeof createStaticBatch === 'function' && typeof drawBatch === 'function' &&
    !(typeof silhouetteColor !== 'undefined' && silhouetteColor) && !(typeof structureLog !== 'undefined' && structureLog);
  const cutAway = group => typeof cutawayState !== 'undefined' && !!cutawayState?.hiddenGroups?.has(group);

  // ------------------------------------------------------------ geometry
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = v => { const l = Math.hypot(...v) || 1; return v.map(c => c / l); };
  // A place: turned by rz, then rx, then ry, scaled and moved. Column-major, ready for the GPU.
  function pose(x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, s = 1) {
    const [a, b, c, d, e, f] = [Math.cos(rx), Math.sin(rx), Math.cos(ry), Math.sin(ry), Math.cos(rz), Math.sin(rz)];
    return new Float32Array([(c * e + d * b * f) * s, a * f * s, (c * b * f - d * e) * s, 0,
      (d * b * e - c * f) * s, a * e * s, (d * f + c * b * e) * s, 0, d * a * s, -b * s, c * a * s, 0, x, y, z, 1]);
  }
  const at = (m, p) => [0, 1, 2].map(k => m[k] * p[0] + m[4 + k] * p[1] + m[8 + k] * p[2] + m[12 + k]);
  const HERE = pose();
  // One quad facing `out`; a triangle repeats its last corner. Flat ones (no area) are left out.
  function quad(faces, a, b, c, d, out) {
    let n = cross(sub(c, a), sub(d, b)), pts = [a, b, c, d];
    if (Math.hypot(...n) < 1e-10) return;
    if (dot(n, out) < 0) { n = n.map(v => -v); pts = [d, c, b, a]; }
    faces.push([unit(n), pts]);
  }
  const item = (color, glow, faces) => ({ type: 'faces', faces, x: 0, y: 0, z: 0, w: 1, h: 1, d: 1, color, glow });
  // A turned body from [radius, height] rings, bottom to top.
  function lathe(faces, m, rings, n = 10) {
    const p = ([r, y], i) => at(m, [r * Math.cos(i / n * TAU), y, r * Math.sin(i / n * TAU)]), o = at(m, [0, 0, 0]);
    for (let k = 0; k + 1 < rings.length; k++) for (let i = 0; i < n; i++) {
      const [r0, y0] = rings[k], [r1, y1] = rings[k + 1], a = (i + .5) / n * TAU, up = y1 - y0;
      const flat = Math.abs(up) < 1e-6, out = flat ? [0, r1 < r0 ? 1 : -1, 0] : [Math.cos(a) * up, r0 - r1, Math.sin(a) * up];
      quad(faces, p(rings[k], i), p(rings[k], i + 1), p(rings[k + 1], i + 1), p(rings[k + 1], i), sub(at(m, out), o));
    }
  }
  // A thin limb along a path; r is a radius or r(u).
  function tube(faces, m, path, r, n = 6, closed = false) {
    const last = path.length - 1;
    let side = null;
    const rings = path.map((p, i) => {
      const t = unit(sub(path[i < last ? i + 1 : closed ? 1 : last], path[i ? i - 1 : closed ? last - 1 : 0]));
      const ref = side || (Math.abs(t[1]) < .9 ? [0, 1, 0] : [1, 0, 0]);
      side = unit(ref.map((v, k) => v - t[k] * dot(ref, t)));
      const b = cross(t, side), rad = typeof r === 'function' ? r(i / last) : r;
      return Array.from({ length: n + 1 }, (_, k) => { const a = k / n * TAU; return p.map((v, j) => v + rad * (side[j] * Math.cos(a) + b[j] * Math.sin(a))); });
    });
    for (let i = 0; i < last; i++) for (let k = 0; k < n; k++) {
      const c = [rings[i][k], rings[i][k + 1], rings[i + 1][k + 1], rings[i + 1][k]].map(p => at(m, p));
      const mid = at(m, path[i].map((v, j) => (v + path[i + 1][j]) / 2));
      quad(faces, ...c, sub([0, 1, 2].map(j => (c[0][j] + c[1][j] + c[2][j] + c[3][j]) / 4), mid));
    }
  }
  function slab(faces, m, x, y, z, w, h, d) {
    const o = at(m, [0, 0, 0]);
    for (const [n, a, b] of [[0, 1, 2], [1, 2, 0], [2, 0, 1]]) for (const s of [-1, 1]) {
      const half = [w / 2, h / 2, d / 2], out = [0, 0, 0];
      out[n] = s;
      const c = (i, j) => { const p = [x, y, z]; p[n] += s * half[n]; p[a] += i * half[a]; p[b] += j * half[b]; return at(m, p); };
      quad(faces, c(-1, -1), c(1, -1), c(1, 1), c(-1, 1), sub(at(m, out), o));
    }
  }

  // ------------------------------------------------------------ candles
  // { x, y (its foot), z, h, r }. Slender, a little narrower at the top, with a soft melted lip.
  const BANDS = 3;                                          // candles float in three slow, separate breaths
  const HALL_CANDLES = Object.freeze(Array.from({ length: 42 }, (_, i) => {
    // A sunflower over the void: evenly loose, never in rows; the star chandelier keeps its middle.
    const a = i * 2.39996, r = Math.sqrt(lerp(.17, 1, (i + .5) / 42));
    return Object.freeze({ x: 5.5 * r * Math.cos(a), z: 7.0 * r * Math.sin(a), y: 6.35 + 2.7 * noise(i + 3) + .35 * (1 - r), h: .34 + .2 * noise(i + 50), r: .034 + .008 * noise(i + 90) });
  }));
  // corridor: the hallway, with doors on both walls. Its candles hang in two even lines down both sides, and none
  // on the north side of the way in, where the hallway's name is.
  function galleryCandles(x0, x1, corridor = false) {
    const long = x1 - x0 - 2.4;
    if (!(long > 0) || !finite(long)) return [];
    const n = Math.min(72, Math.max(2, Math.round(long / 1.05)));
    const list = Array.from({ length: n }, (_, i) => ({ x: x0 + 1.2 + long * (i + .5) / n + .3 * (noise(i + 7) - .5), z: [-3.0, -1.5, -2.3, -.7][i % 4] + .3 * (noise(i + 21) - .5),
      y: 3.94 + .34 * noise(i + 33), h: .23 + .09 * noise(i + 60), r: .029 + .006 * noise(i + 80) }));
    // Nothing hangs in front of the room's name (gallery.js: x0 + 8, 5.6 m wide): there they float nearer, above the line of sight.
    if (corridor) list.forEach((c, i) => {
      const out = [2.9, 2.9, 1.7, 1.7][i % 4] + .3 * (noise(i + 21) - .5);
      c.z = i % 2 && c.x - x0 > 5 ? -out : out;
    });
    else for (const c of list) if (Math.abs(c.x - x0 - 8) < 3.4) c.z = -.75 + .22 * c.z / 3;
    return list;
  }
  const bandOf = i => i % BANDS;
  const bob = (band, t) => [.028 * Math.sin(t * .31 + band * 2.2), .075 * Math.sin(t * (.52 + .09 * band) + band * 2.1), .028 * Math.cos(t * .27 + band * 1.4)];
  function candleItems(list, band) {
    const wax = [], fire = [];
    list.forEach((c, i) => {
      if (bandOf(i) !== band) return;
      const { h, r } = c, m = pose(c.x, c.y, c.z, .05 * (noise(i + 11) - .5), 0, .05 * (noise(i + 12) - .5));
      lathe(wax, m, [[0, 0], [r * .8, .004], [r, .03], [r * .9, h * .6], [r * .84, h - .04], [r * 1.06, h - .018], [r * .94, h], [r * .5, h - .012], [0, h - .014]], 9);
      // Two runs of wax down its side.
      for (const k of [0, 1]) {
        const a = noise(i * 3 + k) * TAU, long = h * (.16 + .26 * noise(i * 5 + k)), side = mul4(m, pose(r * .93 * Math.cos(a), h, r * .93 * Math.sin(a)));
        lathe(wax, side, [[0, -.02 - long], [.0085, -.012 - long], [.0055, -long * .5], [.006, -.014], [0, -.006]], 5);
      }
      lathe(fire, m, [[0, h + .004], [.011, h + .018], [.0155, h + .038], [.0115, h + .068], [.0045, h + .1], [0, h + .122]], 7);
    });
    return [item(WAX, .4, wax), item(FLAME, 1, fire)];
  }
  const flameOf = c => [c.x, c.y + c.h + .052, c.z];

  // ------------------------------------------------------------ the holly wand and its stand
  const LONG = .5;                                          // the wand, handle to tip
  // Lying along z on two cradles, its tip toward the hearth and a little raised.
  const wandPose = (lift = 0, spin = 0) => pose(STAND.x, STAND.y + .068 + lift, STAND.z - LONG / 2, Math.PI / 2 - .09 - spin * .5, 0, 0);
  const tipAt = (lift = 0, spin = 0) => at(wandPose(lift, spin), [0, LONG, 0]);
  function standItems() {
    const m = pose(STAND.x, 0, STAND.z), wood = [], brass = [], velvet = [], top = STAND.y - .055;
    lathe(wood, m, [[.185, .002], [.19, .02], [.17, .045], [.09, .062], [.05, .09]], 14);
    lathe(brass, m, [[.048, .08], [.034, .13], [.026, .2], [.024, .42], [.046, .455], [.046, .48], [.024, .515], [.022, .78], [.034, .82], [.075, .868], [.02, .869]], 12);
    slab(wood, m, 0, top - .022, 0, .25, .04, .62);
    for (const [x, z] of [[-.108, -.293], [.108, -.293], [-.108, .293], [.108, .293]]) lathe(brass, pose(STAND.x + x, top - .002, STAND.z + z), [[0, -.05], [.014, -.046], [.014, .008], [.007, .014], [.0105, .022], [.0095, .029], [0, .035]], 8);
    // A tufted cushion: full in the middle, falling away to its seams.
    const N = 8, M = 5, w = .19, d = .54, high = (u, v) => top + .002 + .042 * ((1 - u ** 4) * (1 - v ** 4)) ** .6;
    const P = (i, j) => { const u = 2 * i / M - 1, v = 2 * j / N - 1; return at(m, [u * w / 2, high(u, v), v * d / 2]); };
    for (let i = 0; i < M; i++) for (let j = 0; j < N; j++) quad(velvet, P(i, j), P(i + 1, j), P(i + 1, j + 1), P(i, j + 1), [0, 1, 0]);
    // Two forks of brass carry the wand clear of the velvet.
    for (const u of [.2, .74]) {
      const q = at(wandPose(), [0, LONG * u, 0]), z = q[2] - STAND.z, y = q[1] - .013;
      tube(brass, m, [[0, top + .03, z], [0, y - .022, z]], .0055, 6);
      tube(brass, m, Array.from({ length: 9 }, (_, i) => { const a = Math.PI + Math.PI * i / 8; return [.024 * Math.cos(a), y + .004 + .026 * Math.sin(a), z]; }), .0048, 6);
    }
    return [item(WALNUT, .06, wood), item(BRASS, .22, brass), item(VELVET, .1, velvet)];
  }
  function wandItems(m) {
    const wood = [], brass = [];
    lathe(wood, m, [[0, 0], [.014, .003], [.0195, .013], [.0125, .025], [.0155, .042], [.0188, .075], [.0155, .108], [.0198, .118], [.0198, .127], [.0128, .137],
      [.0134, .2], [.0104, .32], [.0078, .43], [.0054, .492], [0, LONG]], 9);
    for (const y of [.029, .1225]) lathe(brass, m, [[.013, y - .006], [.0235, y - .004], [.0235, y + .004], [.013, y + .006]], 10);
    // A tendril of gold wound round the grip and up the shaft.
    tube(brass, m, Array.from({ length: 46 }, (_, i) => { const u = i / 45, r = lerp(.0195, .0118, smooth(.3, .6, u)); return [r * Math.cos(u * 21), .036 + .25 * u, r * Math.sin(u * 21)]; }), u => .0021 * (1 - .6 * u), 4);
    return [item(HOLLY, .12, wood), item(BRASS, .22, brass)];
  }

  // ------------------------------------------------------------ the study
  // Room metres. The reading screen (x -2.5..1.1, y .79..2.69 on the north wall) and the floor stay clear of all of it.
  const BOOKS = Object.freeze([
    { x: -5.95, y: 4.36, z: -4.9, ry: .22, size: 1.36, hide: '#6e2f24', group: 'diary-north' },
    { x: 8.05, y: 4.35, z: -4.85, ry: -.28, size: 1.36, hide: '#2c3566', group: 'diary-north' },
    { x: -3.75, y: 2.92, z: -3.15, ry: .5, size: 1.05, hide: '#2f6b4c', group: null },
  ].map(Object.freeze));
  const QUILL = Object.freeze({ x: 2.3, y: .965, z: 4.6 });      // its nib, over the ink pot at the desk's corner
  const RINGS = Object.freeze({ x: .55, y: 1.95, z: 5.0, r: .2 }); // over the little tree on the desk
  const HALF_W = .3, TALL = .4, LEAN = .16;
  const pageY = u => .016 + .05 * Math.sin(Math.PI * Math.min(1, .12 + u * .88)) ** .7 + u * HALF_W * LEAN;   // u: 0 spine .. 1 fore-edge
  // An open book, pages up (+y), its spine along z.
  function bookItems(hide) {
    const cover = [], gold = [], paper = [], ink = [], top = [0, 1, 0];
    slab(cover, HERE, 0, -.012, 0, .05, .016, TALL + .03);
    for (const s of [-1, 1]) {
      const m = pose(s * .02, -.012, 0, 0, 0, s * Math.atan(LEAN));
      slab(cover, m, s * (HALF_W + .02) / 2, 0, 0, HALF_W + .02, .013, TALL + .03);
      // Gilt corners wrap the boards, well proud of them.
      for (const e of [-1, 1]) slab(gold, m, s * (HALF_W + .008), 0, e * (TALL / 2 + .004), .05, .04, .05);
      const X = u => s * (.004 + u * HALF_W), N = 9;
      for (let i = 0; i < N; i++) {
        const [a, b] = [i / N, (i + 1) / N], z = TALL / 2, low = u => u * HALF_W * LEAN + .002;
        quad(paper, [X(a), pageY(a), -z], [X(b), pageY(b), -z], [X(b), pageY(b), z], [X(a), pageY(a), z], top);
        for (const e of [-1, 1]) quad(paper, [X(a), low(a), e * z], [X(b), low(b), e * z], [X(b), pageY(b), e * z], [X(a), pageY(a), e * z], [0, 0, e]);
      }
      quad(paper, [X(1), HALF_W * LEAN + .002, -TALL / 2], [X(1), HALF_W * LEAN + .002, TALL / 2], [X(1), pageY(1), TALL / 2], [X(1), pageY(1), -TALL / 2], [s, 0, 0]);
      // Lines of script that have come loose and hover just over the page.
      for (let k = 0; k < 7; k++) {
        const z = -TALL * .36 + k * TALL * .115, end = k === 6 ? .55 : .8 + .1 * noise(k + s * 3 + 40), from = k === 0 && s < 0 ? .4 : .2;
        for (let i = 0; i < 4; i++) {
          const [a, b] = [lerp(from, end, i / 4), lerp(from, end, (i + .86) / 4)], y = u => pageY(u) + .014;
          quad(ink, [X(a), y(a), z], [X(b), y(b), z], [X(b), y(b), z + .009], [X(a), y(a), z + .009], top);
        }
      }
    }
    for (const z of [-.12, 0, .12]) slab(gold, HERE, 0, -.012, z, .078, .042, .018);
    return [item(hide, .12, cover), item(GILT, .3, gold), item(PAPER, .42, paper), item(INK, .3, ink)];
  }
  // One loose leaf, lying along +x from the spine with a soft curl; it is turned about z.
  function leafItems() {
    const faces = [], N = 7, p = (u, z) => [u * HALF_W * .96, .03 * Math.sin(u * Math.PI) - .035 * u * u, z];
    for (let i = 0; i < N; i++) quad(faces, p(i / N, -TALL * .48), p((i + 1) / N, -TALL * .48), p((i + 1) / N, TALL * .48), p(i / N, TALL * .48), [0, 1, 0]);
    return [item(PAPER, .46, faces)];
  }
  // A feather standing on its nib, bent softly to one side.
  function quillItems() {
    const gold = [], vane = [], L = .44, spine = u => [.085 * u * u, u * L, .02 * Math.sin(u * 2.4)];
    tube(gold, HERE, Array.from({ length: 13 }, (_, i) => spine(i / 12)), u => .0048 * (1 - u) + .0008, 5);
    lathe(gold, HERE, [[0, -.03], [.004, -.012], [.0062, .012], [.0048, .03]], 6);
    const N = 26, wide = u => .058 * Math.sin(Math.PI * clamp01((u - .2) / .8) ** .75) ** .75;
    for (const s of [-1, 1]) for (let i = 0; i < N; i++) {
      const u = lerp(.2, .985, i / N), v = lerp(.2, .985, (i + .93) / N);
      const split = (i + (s > 0 ? 4 : 0)) % 9 === 5 ? .55 : 1;                  // where a real feather parts
      const w = [wide(u), wide(v)].map(q => q * split * (s > 0 ? 1 : .72)), a = spine(u), b = spine(v), rise = .04;
      quad(vane, a, b, [b[0] + s * w[1], b[1] + rise * w[1] / .058, b[2] + .2 * w[1]], [a[0] + s * w[0], a[1] + rise * w[0] / .058, a[2] + .2 * w[0]], [0, 0, 1]);
    }
    return [item(GILT, .5, gold), item('#f0d79a', .62, vane)];
  }
  // One graduated brass ring of radius 1 (drawn three times), and the star the rings turn about.
  function ringItems() {
    const faces = [];
    tube(faces, HERE, Array.from({ length: 41 }, (_, i) => [Math.cos(i / 40 * TAU), Math.sin(i / 40 * TAU), 0]), .034, 6, true);
    for (let i = 0; i < 12; i++) {
      const a = i / 12 * TAU, long = i % 3 ? .075 : .13;
      tube(faces, HERE, [[Math.cos(a) * (1 - long), Math.sin(a) * (1 - long), 0], [Math.cos(a), Math.sin(a), 0]], .016, 4);
    }
    return [item(BRASS, .3, faces)];
  }
  function starItems() {
    const faces = [], tips = [[1, 0, 0], [-1, 0, 0], [0, 1.35, 0], [0, -1.35, 0], [0, 0, 1], [0, 0, -1]], k = .3;
    for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) {
      const c = [x * k, y * k, z * k], [a, b, d] = [tips[x > 0 ? 0 : 1], tips[y > 0 ? 2 : 3], tips[z > 0 ? 4 : 5]];
      for (const [p, q] of [[a, b], [b, d], [d, a]]) quad(faces, p, q, c, c, c);
    }
    return [item('#ffe9b0', 1, faces)];
  }
  // Where everything in the study is at time t: [piece, matrix, cut-away group].
  function studyParts(t) {
    const parts = [];
    BOOKS.forEach((b, i) => {
      const m = bookPose(b, i, t);
      parts.push(['book' + i, m, b.group]);
      // One leaf always stirs; now and then another turns all the way over.
      const page = angle => mul4(m, pose(0, .022, 0, 0, 0, angle));
      parts.push(['leaf', page(.42 + .13 * Math.sin(t * 1.3 + i * 2)), b.group]);
      const turn = wrap(t / (6.4 + i * 1.3) + i * .37);
      if (turn < .26) parts.push(['leaf', page(lerp(.5, Math.PI - .42, smooth(0, .26, turn))), b.group]);
    });
    parts.push(['quill', quillPose(t), null]);
    const { x, y, z, r } = RINGS, lift = y + .02 * Math.sin(t * .7);
    parts.push(['ring', pose(x, lift, z, .35, t * .32, 0, r), null], ['ring', pose(x, lift, z, 1.2 + t * .41, .5, 0, r * .8), null],
      ['ring', pose(x, lift, z, .3, -t * .53, t * .6, r * .61), null], ['star', pose(x, lift, z, 0, t * .5, 0, .038), null]);
    return parts;
  }
  const bookPose = (b, i, t) => pose(b.x + .05 * Math.sin(t * .23 + i * 2), b.y + .07 * Math.sin(t * .47 + i * 1.9), b.z, 1.02 + .07 * Math.sin(t * .39 + i),
    b.ry + .1 * Math.sin(t * .29 + i * 1.3), .05 * Math.sin(t * .53 + i * 2.4), b.size);
  // Small loops, as if it were thinking of the next word.
  const quillPose = t => pose(QUILL.x + .035 * Math.sin(t * 1.1), QUILL.y + .03 * Math.sin(t * .8), QUILL.z + .02 * Math.sin(t * 2.2), .12, .5 + .1 * Math.sin(t * .6), -.34 + .07 * Math.sin(t * 1.1 + .8));
  function mul4(a, b) {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
    return o;
  }

  // ------------------------------------------------------------ drawing
  const PIECES = {
    ...Object.fromEntries(Array.from({ length: BANDS }, (_, k) => ['candles' + k, () => candleItems(HALL_CANDLES, k)])),
    rest: () => [...standItems(), ...wandItems(wandPose())].reduce((out, i) => {      // the wand at rest shares its stand's brass
      const same = out.find(o => o.color === i.color && o.glow === i.glow);
      if (same) same.faces.push(...i.faces); else out.push(i);
      return out;
    }, []),
    stand: standItems, wand: () => wandItems(HERE),
    ...Object.fromEntries(BOOKS.map((b, i) => ['book' + i, () => bookItems(b.hide)])), leaf: leafItems, quill: quillItems, ring: ringItems, star: starItems,
  };
  const built = new Map();
  function show(name, model, group) {
    if (!built.has(name)) built.set(name, createStaticBatch(PIECES[name]()));
    return drawBatch(built.get(name), model, 0, group ? { group } : undefined) || 0;
  }
  function drawHall(t) {
    if (!live()) return 0;
    const s = time(t);
    let n = 0;
    for (let k = 0; k < BANDS; k++) n += show('candles' + k, pose(...bob(k, s)));
    const lift = wandLift();
    return n + (lift > 0 ? show('stand', HERE) + show('wand', wandPose(lift * .16, lift)) : show('rest', HERE));
  }
  function drawStudy(t) {
    if (!live()) return 0;
    return studyParts(time(t)).reduce((n, [name, model, group]) => n + show(name, model, group), 0);
  }
  // The gallery's length follows its photos: its candles are made again only when it changes.
  let hung = null;
  function drawGallery(t, x0, x1, corridor = false) {
    if (!live() || !finite(x0) || !finite(x1)) return 0;
    if (!hung || hung.x0 !== x0 || hung.x1 !== x1 || hung.corridor !== corridor) {
      for (const b of hung?.batches || []) if (b) gl.deleteBuffer?.(b.buf);
      const list = galleryCandles(x0, x1, corridor);
      hung = { x0, x1, corridor, list, batches: list.length < BANDS ? [] : Array.from({ length: BANDS }, (_, k) => createStaticBatch(candleItems(list, k))) };
    }
    const s = time(t);
    return hung.batches.reduce((n, b, k) => n + (b ? drawBatch(b, pose(...bob(k, s).map(v => v * .7))) || 0 : 0), 0);
  }

  // ------------------------------------------------------------ Lumos
  const age = () => now() - lumosAt;
  // 0..1: how much of the spell is in the air. Rises in half a second, stays a while, and goes softly.
  function lumosPulse(a = age()) { return a >= 0 && a < LUMOS_S ? smooth(0, .5, a) * (1 - smooth(3.8, LUMOS_S, a)) : 0; }
  const wandLift = () => (calm() ? 0 : lumosPulse());
  // What it adds to one candle: the light runs outward from the wand, flares as it arrives, then rests brighter.
  function waveAt(x, y, z, a = age()) {
    const s = a - .35 - Math.hypot(x - STAND.x, y - STAND.y, z - STAND.z) * .13;
    return s > 0 && a < LUMOS_S ? smooth(0, .3, s) * (1 - .55 * smooth(.3, 1.2, s)) * (1 - smooth(3.9, LUMOS_S, a)) : 0;
  }
  function castLumos() {
    if (!isEnabled() || age() < AGAIN_S) return false;
    lumosAt = now() - (lumosPulse() > .05 ? .3 : 0);
    chime();
    return true;
  }
  // Two strands, gold and emerald, rise from the hearth, pass under the gallery's edge and wind up round the chandelier.
  function sparkPath(u, strand) {
    const turn = 2.75 + strand * Math.PI + smooth(.2, 1, u) * TAU * 1.6, r = lerp(4.6, 2.7, smooth(.3, 1, u));
    const k = smooth(.04, .4, u), x = r * Math.cos(turn), z = r * Math.sin(turn);
    return [lerp(HEARTH.x + u * 6, x, k), lerp(HEARTH.y + u * 6, 2.6 + 7.0 * smooth(.2, 1.05, u), k), lerp(HEARTH.z + .25 * Math.sin(u * 20 + strand * 3), z, k)];
  }

  // A glass chime: a rising chord struck softly, each note with a faint inharmonic partial above it.
  let audio = null, master = null;
  const NOTES = Object.freeze([1174.66, 1479.98, 1760, 2217.46, 2637.02, 2959.96]);
  function chime() {
    try {
      if (typeof window !== 'undefined' && window.houseGameSound?.isOff?.()) return false;
      const Context = typeof AudioContext === 'function' ? AudioContext : typeof webkitAudioContext === 'function' ? webkitAudioContext : null;
      if (!Context) return false;
      audio ||= new Context();
      audio.resume?.()?.catch?.(() => {});
      hush();
      const start = audio.currentTime + .02;
      master = audio.createGain();
      master.gain.setValueAtTime(.55, start);
      master.connect(audio.destination);
      NOTES.forEach((hz, i) => {
        for (const [ratio, peak, long] of [[1, .032, 2.4], [2.756, .007, .8], [.5, .012, 2.8]]) {
          const tone = audio.createOscillator(), level = audio.createGain(), when = start + i * .13 + (i > 3 ? .1 : 0);
          tone.type = 'sine';
          tone.frequency.value = hz * ratio;
          level.gain.setValueAtTime(.0001, when);
          level.gain.exponentialRampToValueAtTime(peak * (1 - i * .09), when + .012);
          level.gain.exponentialRampToValueAtTime(.0001, when + long);
          tone.connect(level);
          level.connect(master);
          tone.start(when);
          tone.stop(when + long + .05);
        }
      });
      return true;
    } catch { return false; }
  }
  function hush() {
    try {
      if (!master || !audio) return;
      master.gain.cancelScheduledValues?.(audio.currentTime);
      master.gain.setTargetAtTime?.(0, audio.currentTime, .04);
    } catch { /* already silent */ }
    master = null;
  }

  // ------------------------------------------------------------ light that faces the eye
  // Tints: candle halo, white-gold heart, gold dust, emerald, the wide warm air under the candles.
  const TINTS = Object.freeze([[1, .62, .25], [1, .88, .62], [1, .78, .4], [.3, 1, .58], [1, .64, .3]].map(Object.freeze));
  const LEVEL = Object.freeze([.5, .85, .7, .7, .085]);
  const HALO = 0, HEART = 1, DUST = 2, GREEN = 3, AIR = 4;
  const cards = TINTS.map(() => ({ data: new Float32Array(48 * 64), n: 0, mesh: null, cap: 0 }));
  const CARD = [[-1, -1, 0, 1], [1, -1, 1, 1], [1, 1, 1, 0], [-1, -1, 0, 1], [1, 1, 1, 0], [-1, 1, 0, 0]];
  const REACH = 42;
  // Which of the three places the kid is in, and where that place stands in the world.
  function place() {
    if (typeof inRoom === 'function' && inRoom()) return { room: 'album', ...galleryAt() };
    const name = typeof currentRoomName === 'function' ? currentRoomName() : typeof scene === 'undefined' ? '' : scene;
    if (name === '大厅') return { room: 'hall', x: 0, y: 0, z: 0 };
    if (name === '照片厅') return { room: 'gallery', ...galleryAt() };
    const r = name === '日记室' && typeof wings !== 'undefined' ? wings.find(w => w.name === name) : null;
    return r ? { room: 'study', x: r.x, y: finite(r.y) ? r.y : 0, z: r.z } : null;
  }
  const galleryAt = () => { const o = typeof galleryOrigin === 'function' ? galleryOrigin() : { x: 0, z: 0 }; return { x: o.x, y: 0, z: o.z }; };
  // Fills the cards for one frame, in the place's own metres. No GL. Returns how many each tint has.
  function fillCards(where, cam, t) {
    for (const c of cards) c.n = 0;
    const eye = cam?.eyeLocal || cam?.eyeWorld;
    if (!where || !eye || ![eye.x, eye.y, eye.z].every(finite)) return cards.map(c => c.n);
    const M = cam.cameraRotation, R = M ? [M[0], M[1], M[2]] : [1, 0, 0], U = M ? [M[3], M[4], M[5]] : [0, 1, 0], F = M ? [-M[6], -M[7], -M[8]] : null;
    const glow = (tint, x, y, z, w, h = w) => {
      const dx = x - eye.x, dy = y - eye.y, dz = z - eye.z, far = Math.hypot(dx, dy, dz), big = Math.max(w, h);
      // Never a flash in the face of whoever walks through one.
      const k = smooth(.25, 1.3 + big * .3, far) * (1 - smooth(REACH - 8, REACH, far));
      if (!(k > .02) || !(big > .004) || F && dx * F[0] + dy * F[1] + dz * F[2] < -big) return;
      const c = cards[tint];
      if ((c.n + 1) * 48 > c.data.length) { const more = new Float32Array(c.data.length * 2); more.set(c.data); c.data = more; }
      let o = c.n++ * 48;
      for (const [u, v, s, q] of CARD) {
        const a = u * w * k / 2, b = v * h * k / 2;
        c.data.set([x + R[0] * a + U[0] * b, y + R[1] * a + U[1] * b, z + R[2] * a + U[2] * b, 0, 1, 0, s, q], o);
        o += 8;
      }
    };
    const flames = (list, soft, size, wave) => list.forEach((c, i) => {
      const [bx, by, bz] = bob(bandOf(i), t), [x, y, z] = flameOf(c), p = [x + bx * soft, y + by * soft, z + bz * soft];
      const lick = 1 + .07 * Math.sin(t * (7.1 + noise(i)) + i * 1.7) + .05 * Math.sin(t * 12.3 + i * 4.1), up = wave ? waveAt(...p) : 0;
      glow(HALO, ...p, size * lick * (1 + 1.5 * up));
      glow(HEART, p[0], p[1] + .012, p[2], (.1 + .16 * up) * lick, (.2 + .2 * up) * lick);
      if (up > .02) glow(HEART, ...p, .62 * up * lick);
    });
    const ringOf = (n, x, y, z, r, high, seed) => {
      for (let i = 0; i < n; i++) {
        const a = i / n * TAU + t * (.18 + .14 * noise(seed + i)), q = r * (.7 + .5 * noise(seed + i + 30));
        glow(DUST, x + q * Math.cos(a), y + high * Math.sin(t * .5 + i * 2.3 + seed), z + q * Math.sin(a), .035 + .05 * noise(seed + i + 9) * (.6 + .4 * Math.sin(t * 1.9 + i * 3)));
      }
    };
    if (where.room === 'hall') {
      if (eye.z > 32) return cards.map(c => c.n);                              // out in the town
      flames(HALL_CANDLES, 1, .62, true);
      for (const [x, y, z, s] of [[-3, 7.4, -3.4, 6.5], [3, 7.6, -3, 6.5], [0, 8, 0, 7.5], [-3, 7.6, 3.4, 6.5], [3, 7.4, 3.4, 6.5]]) glow(AIR, x, y, z, s * (1 + .3 * lumosPulse()));
      // Gold dust sinks from the candles and is gone before it reaches the floor.
      for (let i = 0; i < 64; i++) {
        const u = wrap(noise(i + 40) + t * (.011 + .009 * noise(i))), a = noise(i + 70) * TAU + t * .03;
        glow(DUST, 5.6 * Math.sqrt(noise(i + 7)) * Math.cos(a) + .3 * Math.sin(t * .3 + i), lerp(8.9, 1.5, u), 7 * Math.sqrt(noise(i + 7)) * Math.sin(a) + .3 * Math.cos(t * .26 + i * 2),
          .085 * Math.sin(u * Math.PI) * (.65 + .35 * Math.sin(t * 1.5 + i * 3)));
      }
      const a = age(), pulse = lumosPulse(a), lift = wandLift(), tip = tipAt(lift * .16, lift);
      // At rest the wand's tip keeps one small ember of light.
      glow(HALO, ...tip, .2 + .03 * Math.sin(t * 1.4) + 1.5 * pulse);
      glow(HEART, ...tip, .055 + .01 * Math.sin(t * 2.1) + .5 * pulse);
      ringOf(7, tip[0] + .05, tip[1] + .06, tip[2] - .12, .17 + .2 * pulse, .07, 200);
      if (pulse > 0 && !calm()) {
        glow(HEART, ...tip, .1 * pulse, 2.4 * pulse);
        glow(HEART, ...tip, 2.4 * pulse, .1 * pulse);
        if (!cutAway('hall-west')) glow(HALO, HEARTH.x, HEARTH.y, HEARTH.z, 2.6 * pulse);
        for (let i = 0; i < 168; i++) {
          const strand = i % 2, u = (a - .25 - i * .012 - .05 * noise(i)) / 3.3;
          if (!(u > 0 && u < 1)) continue;
          const [x, y, z] = sparkPath(u, strand), loose = .1 + .5 * noise(i + 5) * u, w = noise(i + 17) * TAU + t * 2;
          const bright = Math.sin(Math.PI * Math.min(1, u * 1.05)) ** .6 * (.7 + .3 * Math.sin(t * 14 + i * 2.7));
          glow(strand ? GREEN : DUST, x + loose * Math.cos(w), y + loose * .6 * Math.sin(w * 1.3), z + loose * Math.sin(w), (.12 + .2 * noise(i + 23) ** 2) * bright);
          if (i % 5 === 0) glow(HEART, x, y, z, .09 * bright);
        }
      }
    } else if (where.room === 'study') {
      BOOKS.forEach((b, i) => {
        if (b.group && cutAway(b.group)) return;
        const m = bookPose(b, i, t), [x, y, z] = at(m, [0, .12, 0]);
        glow(HALO, x, y, z, 1.25 * b.size);
        ringOf(9, x, y, z, .42 * b.size, .2, 300 + i * 20);
        // Letters that lift out of the pages and wink out.
        for (let k = 0; k < 6; k++) {
          const u = wrap(t * .13 + k / 6 + i * .21), p = at(m, [.42 * (noise(k + i * 9 + 400) - .5), .06 + .5 * u, .26 * (noise(k + i * 9 + 420) - .5)]);
          glow(DUST, ...p, .06 * Math.sin(u * Math.PI));
        }
      });
      const q = quillPose(t), nib = at(q, [0, -.02, 0]), mid = at(q, [.03, .27, 0]);
      glow(HALO, ...mid, .55);
      glow(HEART, ...nib, .06 + .012 * Math.sin(t * 3.1));
      for (let k = 0; k < 9; k++) {                                            // gold dust off the feather's tip
        const u = wrap(t * .21 + k / 9), back = at(quillPose(t - u * 1.6), [.08, .43, 0]);
        glow(DUST, back[0] + .1 * u * Math.sin(k * 2.4), back[1] - .16 * u, back[2] + .1 * u * Math.cos(k * 2.4), .055 * (1 - u) * Math.min(1, u * 8));
      }
      glow(HALO, RINGS.x, RINGS.y, RINGS.z, .62 + .05 * Math.sin(t * .9));
      glow(HEART, RINGS.x, RINGS.y, RINGS.z, .13);
      ringOf(6, RINGS.x, RINGS.y, RINGS.z, .25, .1, 380);
    } else if (hung) {
      const near = hung.list.length;
      flames(hung.list, .7, .5, false);
      for (let i = 0; i < Math.min(110, near * 3); i++) {
        const u = wrap(noise(i + 500) + t * (.012 + .01 * noise(i + 3)));
        glow(DUST, lerp(hung.x0 + .6, hung.x1 - .6, noise(i + 520)) + .25 * Math.sin(t * .3 + i), lerp(4.5, 2.5, u), -3.7 + 3.4 * noise(i + 540) + .2 * Math.cos(t * .25 + i * 2),
          .07 * Math.sin(u * Math.PI) * (.65 + .35 * Math.sin(t * 1.6 + i * 3)));
      }
    }
    return cards.map(c => c.n);
  }
  function drawGlow(cam, t) {
    if (!live() || typeof addLight !== 'function' || typeof getSoftPool !== 'function' || typeof createDynamicBatch !== 'function') return 0;
    const where = place(), soft = where && getSoftPool();
    if (!soft) return 0;
    fillCards(where, cam, time(t));
    const before = typeof drawOrigin !== 'undefined' ? { ...drawOrigin } : null;
    let n = 0;
    if (typeof setDrawOrigin === 'function') setDrawOrigin(where.x, where.z, where.y);
    try {
      cards.forEach((c, i) => {
        if (!c.n) return;
        c.mesh ||= createDynamicBatch();
        if (!c.mesh) return;
        gl.bindBuffer(gl.ARRAY_BUFFER, c.mesh.buf);
        if (typeof glCache !== 'undefined') glCache.mesh = null;
        if (c.n <= c.cap) gl.bufferSubData(gl.ARRAY_BUFFER, 0, c.data.subarray(0, c.n * 48));
        else { gl.bufferData(gl.ARRAY_BUFFER, c.data, gl.DYNAMIC_DRAW); c.cap = c.data.length / 48; }
        c.mesh.count = c.n * 6;
        if (addLight(c.mesh, HERE, TINTS[i], LEVEL[i], 'wizardry', false, soft.tex)) n++;
      });
    } finally { if (before && typeof setDrawOrigin === 'function') setDrawOrigin(before.x, before.z, before.y); }
    return n;
  }

  // ------------------------------------------------------------ what E does, and what is solid
  function action(who, room) {
    if (!isEnabled() || room !== '大厅' || !who || who.level === 1 || who.seated || !(who.z <= STAND.south)) return null;
    if (!(Math.hypot(who.x - STAND.x, who.z - STAND.z) <= STAND.reach)) return null;
    return { id: 'wizard:lumos', verb: '荧光闪烁', run: castLumos };
  }
  const hallBlocks = (x, z) => isEnabled() && Math.hypot(x - STAND.x, z - STAND.z) < STAND.solid;

  return Object.freeze({
    KEY, STAND, BOOKS, QUILL, RINGS, HALL_CANDLES, isEnabled, setEnabled, drawHall, drawStudy, drawGallery, drawGlow, action, hallBlocks, castLumos, lumosPulse, waveAt,
    // For the tests: every piece as batch items, where things float, what the cards hold.
    pieces: () => Object.keys(PIECES), items: name => PIECES[name](), galleryCandles, candleItems, studyParts, sparkPath, fillCards, bob,
  });
})();
if (typeof window !== 'undefined') window.houseWizardry = houseWizardry;
