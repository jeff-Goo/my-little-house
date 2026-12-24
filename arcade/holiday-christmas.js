'use strict';
// 🎄 The Christmas season, whole and removable: the plaza spruce, garlands, snow, Santa and the
// four party outfits live here and in christmas.css, and nowhere else.
//
//   Turn it off for everyone after the holidays: DEFAULT_ENABLED = false.
//   Remove it: delete this file, christmas.css and their two tags in index.html. Every caller
//   asks `window.houseChristmas?.` first, so nothing else has to change.
//
// Drawing (room.js / house.js call these; each returns its number of draws):
//   drawOutdoor(clock)      11: one static batch, one draw per colour
//   drawSnow(cam, clock)     1: 220 flakes round the camera
//   drawSanta(clock)       <=6: sleigh, reindeer, stardust and falling gifts
//   drawHall(clock)         12: hall tree 5, balcony garlands 2 + 2, south door arch 3
//   drawOutfit(id, base, isFirstPerson)
// Outdoor heights are written above the lawn (GROUND_Y). Faces that could meet stay 12 mm apart.
// Bare VM: no DOM, GL, audio or storage is touched at load; every entry point is a safe no-op.
const houseChristmas = (() => {
  const DEFAULT_ENABLED = true;
  const KEY_ON = 'house-season-christmas', KEY_OUTFIT = 'house-xmas-outfit';
  const GROUND_Y = -1.2, TAU = Math.PI * 2;
  const TREE = Object.freeze({ x: 0, z: 33, r: 1.9 });
  const BELL = Object.freeze({ x: 2.4, z: 33, r: .16, reach: 1.7 });
  const HALL_TREE = Object.freeze({ x: -4.3, z: 18.3, r: .95 });
  const SNOWMEN = Object.freeze([[-5.4, 23.6], [5.4, 23.6]]);
  const DEER = Object.freeze([[-4.8, 31], [4.8, 31]]);
  // The spine's lamp pairs (town-plan.js): half the span between them, and z.
  const LAMP_PAIRS = Object.freeze([[6.5, 28.5], [2.75, 38.8], [2.75, 45.2]]);
  // The five venue boards (town-landmarks.js LAYOUT.sign): x, height, z, width, board height, facing.
  const SIGNS = Object.freeze([[-11.62, 3.05, 33.5, 1.9, .8, 1], [11.8, 2.95, 29, 1.5, .72, -1], [-7.3, 3.1, 40.5, 1.9, .8, 1],
    [7.5, 2.75, 37, 1.5, .6, -1], [12.75, 3.05, 43, 1.8, .76, -1]]);
  const SPRUCE = '#1e4d35', PINE = '#2e6b48', SNOW = '#f6f8fc', SHADE = '#dce6f2', CRIMSON = '#a8202c', GOLD = '#f0c45a',
    FAIRY = '#ffe28a', RUBY = '#ff5a66', WOOD = '#6b4328', COAL = '#2f3238', CARROT = '#f08a3c', SKIN = '#ffc796', NOSE = '#ff2e3b';
  const OUTFITS = Object.freeze([
    { id: 1, icon: '🎅', name: '圣诞老人小红帽', short: '🎅 圣诞帽', wish: '愿你的每一天，都像拆礼物一样有惊喜。' },
    { id: 2, icon: '🦌', name: '驯鹿发光鹿角', short: '🦌 发光鹿角', wish: '愿你走到哪里，都有一盏小灯为你亮着。' },
    { id: 3, icon: '⛄', name: '暖冬雪人高礼帽', short: '⛄ 雪人礼帽', wish: '愿这个冬天，有热可可，也有好朋友。' },
    { id: 4, icon: '👼', name: '星光天使光环', short: '👼 星光光环', wish: '愿你心里的愿望，正在悄悄变成真的。' },
  ].map(o => Object.freeze(o)));

  // ------------------------------------------------------------ the switch and the wardrobe
  let enabled = null, outfit = null;                      // read once, on first use
  const read = key => { try { return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null; } catch { return null; } };
  const write = (key, value) => { try { localStorage.setItem(key, value); } catch { /* only for now */ } };
  function isEnabled() {
    if (enabled === null) { const v = read(KEY_ON); enabled = v === 'on' ? true : v === 'off' ? false : DEFAULT_ENABLED; }
    return enabled;
  }
  function setEnabled(on) {
    enabled = !!on;
    write(KEY_ON, enabled ? 'on' : 'off');
    if (!enabled) { santa = null; closeCard(); }
    return enabled;
  }
  const chosen = () => {
    if (outfit === null) { const v = Number(read(KEY_OUTFIT)); outfit = Number.isInteger(v) && v >= 0 && v <= 4 ? v : 0; }
    return outfit;
  };
  // What everyone sees: nothing at all while the season is off.
  const currentOutfit = () => isEnabled() ? chosen() : 0;
  function setOutfit(id) {
    if (!Number.isInteger(id) || id < 0 || id > 4) return false;
    outfit = id;
    write(KEY_OUTFIT, String(id));
    return true;
  }
  const cycleOutfit = () => { setOutfit((chosen() + 1) % 5); return chosen(); };
  // Friends sort by peer id, the same on every machine, and take the outfits in turn.
  function assignOutfitForPlayer(selfId, peersList) {
    const ids = new Set((Array.isArray(peersList) ? peersList : [])
      .map(p => typeof p === 'string' ? p : p?.peerId).filter(id => typeof id === 'string' && id));
    if (typeof selfId === 'string' && selfId) ids.add(selfId);
    if (ids.size < 2 || !ids.has(selfId)) return chosen() % 4 + 1;        // alone: the next one along
    return [...ids].sort().indexOf(selfId) % 4 + 1;
  }

  // ------------------------------------------------------------ small helpers
  const finite = v => typeof v === 'number' && Number.isFinite(v);
  const clamp01 = v => Math.max(0, Math.min(1, v));
  const smooth = v => { const t = clamp01(v); return t * t * (3 - 2 * t); };
  const lerp = (a, b, t) => a + (b - a) * t;
  const mixPoint = (a, b, t) => a.map((v, i) => lerp(v, b[i], t));
  const calm = () => typeof reducedMotion === 'function' && !!reducedMotion();
  const time = t => finite(t) ? t : typeof clock === 'number' && finite(clock) ? clock : 0;
  const noise = n => { const v = Math.sin(n * 127.1 + 11.7) * 43758.5453; return v - Math.floor(v); };
  const live = () => isEnabled() && typeof gl !== 'undefined' && !!gl && typeof createStaticBatch === 'function' &&
    typeof drawBatch === 'function' && !(typeof silhouetteColor !== 'undefined' && silhouetteColor) &&
    !(typeof structureLog !== 'undefined' && structureLog);
  const outdoors = () => typeof kid !== 'undefined' && !!kid && kid.z > 21.5 && (typeof scene === 'undefined' || scene === '大厅') &&
    !(typeof inRoom === 'function' && inRoom());

  // ------------------------------------------------------------ geometry
  // A pose is a rotation-and-scale (three rows) and a place. Angles match the batch packer.
  const ROOT = Object.freeze({ m: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] });
  const mm = (a, b) => [0, 3, 6].flatMap(r => [0, 1, 2].map(c => a[r] * b[c] + a[r + 1] * b[3 + c] + a[r + 2] * b[6 + c]));
  const turn = (m, v) => [0, 3, 6].map(r => m[r] * v[0] + m[r + 1] * v[1] + m[r + 2] * v[2]);
  const at = (P, v) => { const w = turn(P.m, v); return [w[0] + P.t[0], w[1] + P.t[1], w[2] + P.t[2]]; };
  function pose(P, x, y, z, rx = 0, ry = 0, rz = 0, s = 1) {
    const [cx, sx, cy, sy, cz, sz] = [Math.cos(rx), Math.sin(rx), Math.cos(ry), Math.sin(ry), Math.cos(rz), Math.sin(rz)];
    const m = mm(mm([cy, 0, sy, 0, 1, 0, -sy, 0, cy], [1, 0, 0, 0, cx, -sx, 0, sx, cx]), [cz, -sz, 0, sz, cz, 0, 0, 0, 1]);
    return { m: mm(P.m, m.map(v => v * s)), t: at(P, [x, y, z]) };
  }
  // One quad in a pose, turned so that it faces `out`; a triangle repeats its third corner.
  function quad(P, a, b, c, d, out) {
    const u = c.map((v, i) => v - a[i]), w = d.map((v, i) => v - b[i]);
    let n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    if (Math.hypot(...n) < 1e-9) return null;
    let pts = [a, b, c, d];
    if (n[0] * out[0] + n[1] * out[1] + n[2] * out[2] < 0) { n = n.map(v => -v); pts = pts.reverse(); }
    n = turn(P.m, n);
    const len = Math.hypot(...n);
    return [n.map(v => v / len), pts.map(p => at(P, p))];
  }
  // Ready-placed faces as one batch item with its box.
  function put(out, color, glow, faces) {
    const list = faces.filter(Boolean);
    if (!list.length) return;
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const [, pts] of list) for (const p of pts) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[k]); hi[k] = Math.max(hi[k], p[k]); }
    const [w, h, d] = lo.map((v, k) => Math.max(.002, hi[k] - v));
    out.push({ type: 'faces', faces: list, x: (lo[0] + hi[0]) / 2, y: (lo[1] + hi[1]) / 2, z: (lo[2] + hi[2]) / 2, w, h, d, color, glow });
  }
  const BOX = [[0, 1, 2], [1, 2, 0], [2, 0, 1]];
  function slab(out, color, glow, P, x, y, z, w, h, d, rx = 0, ry = 0, rz = 0) {
    if (!(Math.min(w, h, d) > 0)) return;
    if (P === ROOT) { out.push({ x, y, z, w, h, d, rx, ry, rz, color, glow }); return; }
    const Q = pose(P, x, y, z, rx, ry, rz), half = [w / 2, h / 2, d / 2], faces = [];
    for (const [n, a, b] of BOX) for (const s of [-1, 1]) {
      const corner = (i, j) => { const p = [0, 0, 0]; p[n] = s * half[n]; p[a] = i * half[a]; p[b] = j * half[b]; return p; };
      const dir = [0, 0, 0];
      dir[n] = s;
      faces.push(quad(Q, corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1), dir));
    }
    put(out, color, glow, faces);
  }
  // A round body from [radius, height] rings, facing away from its axis.
  function lathe(out, color, glow, P, rings, n = 10) {
    const faces = [], p = ([r, y], i) => [r * Math.cos(i / n * TAU), y, r * Math.sin(i / n * TAU)];
    for (let k = 0; k + 1 < rings.length; k++) for (let i = 0; i < n; i++) {
      const a = (i + .5) / n * TAU, dir = [Math.cos(a), 1e-3, Math.sin(a)];
      faces.push(rings[k][0] < 1e-6 ? quad(P, p(rings[k + 1], i), p(rings[k + 1], i + 1), p(rings[k], i), p(rings[k], i), dir)
        : quad(P, p(rings[k], i), p(rings[k], i + 1), p(rings[k + 1], i + 1), p(rings[k + 1], i), dir));
    }
    put(out, color, glow, faces);
  }
  const ball = (out, color, glow, P, x, y, z, r, n = 8, squash = 1) => lathe(out, color, glow, pose(P, x, y, z),
    [[0, -r * squash], [r * .7, -r * .7 * squash], [r, 0], [r * .7, r * .7 * squash], [0, r * squash]], n);
  const jewel = (out, color, glow, P, x, y, z, r) => lathe(out, color, glow, pose(P, x, y, z), [[0, -r], [r, 0], [0, r]], 6);
  // A thin straight piece between two points of a pose.
  function rod(out, color, glow, P, a, b, thick) {
    const d = b.map((v, i) => v - a[i]), len = Math.hypot(...d);
    if (len < 1e-6) return;
    slab(out, color, glow, P, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2, thick, thick, len,
      -Math.asin(Math.max(-1, Math.min(1, d[1] / len))), Math.atan2(d[0], d[2]));
  }
  // Two crossed four-point stars, with small diagonal rays between: round from every side.
  function star(out, P, x, y, z, size) {
    const Q = pose(P, x, y, z, 0, 0, 0, size), faces = [];
    for (const [ax, ay, az, len] of [[0, 1, 0, 1], [0, -1, 0, .8], [1, 0, 0, .72], [-1, 0, 0, .72], [0, 0, 1, .72], [0, 0, -1, .72],
      ...[-1, 1].flatMap(s => [-1, 1].flatMap(t => [[s * .707, t * .707, 0, .42], [0, t * .707, s * .707, .42]]))]) {
      const dir = [ax, ay, az], u = Math.abs(ay) > .9 ? [1, 0, 0] : [-az, 0, ax].map(v => v / (Math.hypot(ax, az) || 1));
      const v = [dir[1] * u[2] - dir[2] * u[1], dir[2] * u[0] - dir[0] * u[2], dir[0] * u[1] - dir[1] * u[0]];
      const tip = dir.map(c => c * len), foot = [0, 1, 2, 3].map(i => u.map((c, k) => .15 * (c * Math.cos(i * TAU / 4) + v[k] * Math.sin(i * TAU / 4))));
      for (let i = 0; i < 4; i++) {
        const a = foot[i], b = foot[(i + 1) % 4];
        faces.push(quad(Q, a, b, tip, tip, a.map((c, k) => c + b[k])));
      }
    }
    put(out, FAIRY, 1, faces);
  }
  // A wrapped box: crossed ribbons and a bow, 15 mm proud of the paper.
  function gift(out, P, x, y, z, w, h, d, ry, paper, ribbon, glow = 0) {
    const Q = pose(P, x, y, z, 0, ry);
    slab(out, paper, 0, Q, 0, 0, 0, w, h, d);
    slab(out, ribbon, glow, Q, 0, 0, 0, w * .2, h + .03, d + .03);
    slab(out, ribbon, glow, Q, 0, 0, 0, w + .03, h + .03, d * .2);
    for (const s of [-1, 1]) slab(out, ribbon, glow, Q, s * w * .13, h / 2 + .055, 0, w * .26, .06, d * .16, 0, 0, s * .5);
  }

  // ------------------------------------------------------------ evergreens
  // Alternate pieces differ by 26 mm in both thicknesses, so overlapping joints never share a face.
  // f(0..1) gives [along, up] on a wall whose outward side is the pose's +z.
  function garland(out, P, f, n, thick, bulb, dark = SPRUCE) {
    for (let i = 0; i < n; i++) {
      const a = f(i / n), b = f((i + 1) / n), dx = b[0] - a[0], dy = b[1] - a[1], t = thick + (i % 2 ? .026 : 0);
      const x = (a[0] + b[0]) / 2, y = (a[1] + b[1]) / 2;
      slab(out, i % 2 ? PINE : dark, 0, P, x, y, 0, Math.hypot(dx, dy) + .05, t, t, 0, 0, Math.atan2(dy, dx));
      if (bulb && i % 2) slab(out, FAIRY, 1, P, x, y - thick * .3, thick / 2 + .035, bulb, bulb, bulb, .6, .6);
    }
  }
  function wreath(out, P, r, dark = SPRUCE, berry = RUBY) {
    for (let i = 0; i < 12; i++) {
      const a = i / 12 * TAU, t = r * .4 + (i % 2 ? .026 : 0);
      slab(out, i % 2 ? PINE : dark, 0, P, r * Math.cos(a), r * Math.sin(a), 0, TAU * r / 12 + .05, t, t, 0, 0, a + Math.PI / 2);
    }
    const front = r * .2 + .013;
    for (const a of [.5, 1.6, 2.7, 3.6, 5.9]) jewel(out, berry, berry === RUBY || berry === FAIRY ? 1 : 0, P, r * Math.cos(a), r * Math.sin(a), front + .02, r * .12);
    for (const s of [-1, 1]) {
      slab(out, CRIMSON, 0, P, s * r * .3, -r * .92, front + .05, r * .5, r * .3, .06, 0, 0, s * .45);
      slab(out, CRIMSON, 0, P, s * r * .16, -r * 1.35, front + .045, r * .16, r * .6, .035, 0, 0, s * .22);
    }
    slab(out, CRIMSON, 0, P, 0, -r * .92, front + .065, r * .2, r * .24, .07);
  }

  // The Nordic spruce, 8.4 m to the top bough and 8.7 m to its star, in its own metres.
  const TIERS = Object.freeze(Array.from({ length: 7 }, (_, k) => {
    const y0 = .62 + 1.07 * k, r0 = 1.85 - .235 * k;
    return Object.freeze({ y0, y1: k === 6 ? 8.4 : y0 + 1.78, r0, r1: k === 6 ? .03 : r0 * .34, turn: k * .21 });
  }));
  const radiusAt = y => Math.max(.03, ...TIERS.filter(t => y >= t.y0 && y <= t.y1).map(t => lerp(t.r0 * .95, t.r1, (y - t.y0) / (t.y1 - t.y0))));
  function spruce(out, P, bulb) {
    const N = 16;
    lathe(out, WOOD, 0, P, [[.3, -.06], [.24, 1.3]], 8);
    // Tree skirt: crimson velvet in a brass hoop with brass studs.
    lathe(out, CRIMSON, 0, P, [[1.72, .05], [1.2, .2], [.3, .36]], N);
    lathe(out, GOLD, 0, P, [[1.8, -.06], [1.8, .1], [1.66, .13]], N);
    for (let i = 0; i < 10; i++) jewel(out, GOLD, 0, P, 1.42 * Math.cos(i * TAU / 10), .17, 1.42 * Math.sin(i * TAU / 10), .07);
    TIERS.forEach((t, k) => {
      const low = i => { const a = t.turn + i / N * TAU, r = t.r0 * (i % 2 ? .84 : 1); return [r * Math.cos(a), t.y0 + (i % 2 ? .1 : 0), r * Math.sin(a)]; };
      const top = i => { const a = t.turn + i / N * TAU; return [t.r1 * Math.cos(a), t.y1, t.r1 * Math.sin(a)]; };
      const green = [[], []], under = [], tips = [];
      for (let i = 0; i < N; i++) {
        const a = t.turn + (i + .5) / N * TAU, dir = [Math.cos(a), .3, Math.sin(a)];
        green[i % 2].push(quad(P, low(i), low(i + 1), top(i + 1), top(i), dir));
        under.push(quad(P, low(i), low(i + 1), [0, t.y0 + .24, 0], [0, t.y0 + .24, 0], [0, -1, 0]));
        if (i % 2) continue;
        // Soft snow on every bough tip, lifted clear of the needles.
        const b = t.turn + i / N * TAU, lift = p => [p[0] + .04 * Math.cos(b), p[1] + .025, p[2] + .04 * Math.sin(b)];
        const tip = lift(low(i)), up = lift(mixPoint(low(i), top(i), .34));
        for (const s of [-1, 1]) { const side = lift(mixPoint(low(i), low(i + s), .6)); tips.push(quad(P, tip, side, up, up, [Math.cos(b), .4, Math.sin(b)])); }
        const [bx, by, bz] = low(i), kind = (k * 3 + i / 2) % 3;
        jewel(out, [CRIMSON, GOLD, RUBY][kind], kind === 2 ? 1 : 0, P, bx * .97, by - .1, bz * .97, .115 - k * .006);
      }
      put(out, SPRUCE, 0, [...green[0], ...under]);
      put(out, PINE, 0, green[1]);
      put(out, SNOW, 0, tips);
    });
    // Warm lights in one long spiral, closer together where the boughs are wide.
    for (let i = 0, n = 130; i < n; i++) {
      const y = .85 + 7.3 * (1 - Math.sqrt(1 - i / n)), a = y * TAU * 1.12, r = radiusAt(y) + .05;
      slab(out, FAIRY, 1, P, r * Math.cos(a), y, r * Math.sin(a), bulb, bulb, bulb, .6, a);
    }
    star(out, P, 0, 8.7, 0, .72);
  }

  // ------------------------------------------------------------ figures (front = +z, feet at 0)
  function reindeer(out, P, look, gait = 0) {
    const part = (color, glow, ...at) => slab(out, color, glow, P, ...at);
    part(look.body, 0, 0, 1, 0, .36, .4, 1);
    part(look.body, 0, 0, 1.33, .52, .2, .54, .24, .45);
    part(look.body, 0, 0, 1.63, .8, .22, .23, .44);
    part(look.body, 0, 0, 1.13, -.54, .12, .16, .12, -.5);
    part(CRIMSON, 0, 0, 1.2, .46, .26, .1, .31, .45);
    jewel(out, look.nose[0], look.nose[1], P, 0, 1.62, 1.06, .085);
    for (const s of [-1, 1]) {
      part(look.body, 0, s * .17, 1.72, .66, .16, .07, .06, 0, 0, s * .3);
      const rack = pose(P, s * .08, 1.72, .7, -.12, 0, -s * .42);
      slab(out, look.antler[0], look.antler[1], rack, 0, .26, 0, .05, .54, .05);
      slab(out, look.antler[0], look.antler[1], rack, s * .1, .3, .02, .04, .28, .04, 0, 0, -s * .85);
      slab(out, look.antler[0], look.antler[1], rack, 0, .42, .1, .04, .26, .04, .85);
      for (const z of [-1, 1]) {
        const leg = pose(P, s * .12, .86, z * .36, gait === 0 ? 0 : Math.sin(gait + (z > 0 ? 0 : 2.4) + s * .35) * .75);
        slab(out, look.body, 0, leg, 0, -.4, 0, .095, .84, .1);
      }
    }
  }
  function snowman(out, x, z) {
    const P = pose(ROOT, x, GROUND_Y, z, 0, Math.atan2(-x, 27.5 - z));
    ball(out, SNOW, 0, P, 0, .4, 0, .48, 12, .92);
    ball(out, SNOW, 0, P, 0, 1.02, 0, .35, 12, .95);
    ball(out, SNOW, 0, P, 0, 1.5, 0, .25, 12);
    for (const s of [-1, 1]) {
      slab(out, COAL, 0, P, s * .09, 1.56, .225, .05, .06, .05);
      rod(out, WOOD, 0, P, [s * .3, 1.1, .02], [s * .72, 1.34, .1], .045);
      rod(out, WOOD, 0, P, [s * .6, 1.27, .08], [s * .68, 1.45, .16], .03);
    }
    for (let i = 0; i < 5; i++) slab(out, COAL, 0, P, (i - 2) * .05, 1.4 + Math.abs(i - 2) * .018, .235, .028, .028, .03);
    lathe(out, CARROT, 0, pose(P, 0, 1.49, .22, Math.PI / 2), [[.05, 0], [0, .3]], 7);
    for (const y of [.9, 1.05, 1.2]) slab(out, COAL, 0, P, 0, y, y > 1.1 ? .315 : .345, .055, .055, .05);
    // Crimson scarf with a loose end, and a mini top hat with a band and holly.
    lathe(out, CRIMSON, 0, P, [[.2, 1.25], [.29, 1.27], [.29, 1.36], [.2, 1.38]], 12);
    slab(out, CRIMSON, 0, P, .15, 1.1, .36, .13, .36, .05, -.12, 0, .1);
    const hat = pose(P, .03, 1.7, 0, 0, 0, -.14);
    lathe(out, COAL, 0, hat, [[0, 0], [.27, 0], [.27, .035], [.17, .036], [.17, .3], [0, .301]], 12);
    lathe(out, CRIMSON, 0, hat, [[.172, .05], [.188, .055], [.188, .115], [.172, .12]], 12);
    jewel(out, RUBY, 1, hat, .08, .1, .19, .03);
  }
  const drift = (out, x, z, r, h) => {                    // a low heap of snow on the lawn
    const P = pose(ROOT, x, GROUND_Y, z, 0, x);
    lathe(out, SHADE, 0, P, [[r, 0], [r * .82, h * .5]], 11);
    lathe(out, SNOW, 0, P, [[r * .82, h * .5], [r * .45, h * .92], [0, h]], 11);
  };
  // Snow on a pitched roof: a blanket each side of the ridge and a lip along the eaves.
  function roofSnow(out, { x, z, top, half, rise, long, alongX }) {
    const pitch = Math.atan2(rise, half), sin = Math.sin(pitch), cos = Math.cos(pitch), slope = Math.hypot(rise, half);
    for (const s of [-1, 1]) for (const [f, share, color] of [[.2, .4, SNOW], [.93, .1, SHADE]]) {
      const off = f * half + sin * .07, y = top + rise * (1 - f) + cos * .07;
      if (alongX) slab(out, color, 0, ROOT, x, y, z + s * off, long, .09, slope * share, s * pitch);
      else slab(out, color, 0, ROOT, x + s * off, y, z, slope * share, .09, long, 0, 0, -s * pitch);
    }
  }

  // ------------------------------------------------------------ the town
  function outdoorItems() {
    const out = [], G = GROUND_Y;
    // The spruce, its gifts and the wishing bell.
    const base = pose(ROOT, TREE.x, G + .05, TREE.z);
    spruce(out, base, .085);
    [[.35, 1.32, .5, .42, .5, CRIMSON, GOLD], [.86, 1.5, .34, .56, .34, PINE, SNOW], [1.9, 1.34, .56, .36, .42, SNOW, CRIMSON],
      [2.5, 1.5, .38, .38, .38, GOLD, CRIMSON], [3.4, 1.3, .48, .5, .48, PINE, GOLD], [3.95, 1.52, .4, .3, .4, CRIMSON, SNOW],
      [4.75, 1.36, .54, .44, .4, GOLD, SPRUCE], [5.35, 1.5, .34, .5, .34, SNOW, GOLD], [5.95, 1.42, .36, .3, .36, CRIMSON, GOLD]]
      .forEach(([a, r, w, h, d, paper, ribbon]) => gift(out, base, r * Math.sin(a), .13 + h / 2, r * Math.cos(a), w, h, d, a * 1.7, paper, ribbon));
    {
      const P = pose(ROOT, BELL.x, G, BELL.z, 0, Math.PI / 2);         // the arm points north and south
      lathe(out, GOLD, 0, P, [[.2, 0], [.2, .1], [.12, .16]], 8);
      for (let i = 0; i < 9; i++) slab(out, i % 2 ? SNOW : CRIMSON, 0, P, 0, .23 + i * .22, 0, .1, .22, .1, 0, i * .3);
      slab(out, WOOD, 0, P, .2, 2.13, 0, .66, .08, .08);
      slab(out, SNOW, 0, P, .2, 2.195, 0, .6, .05, .13);
      slab(out, GOLD, 0, P, .42, 2.05, 0, .03, .1, .03);
      lathe(out, GOLD, 0, pose(P, .42, 1.68, 0), [[.18, 0], [.15, .07], [.11, .24], [0, .33]], 10);
      jewel(out, RUBY, 1, P, .42, 1.66, 0, .05);
      star(out, P, 0, 2.42, 0, .2);
    }
    // Candy-cane lamp posts, their crooks holding a canopy of lights over the street.
    for (const [half, z] of LAMP_PAIRS) {
      for (const s of [-1, 1]) {
        const x = s * half;
        for (let i = 0; i < 7; i++) slab(out, i % 2 ? SNOW : CRIMSON, 0, ROOT, x, G + .54 + i * .27, z, .16, .27, .16, 0, i * .26);
        slab(out, SNOW, 0, ROOT, x, G + 3.16, z, .24, .07, .24, 0, Math.PI / 4);
        for (let i = 0; i < 6; i++) slab(out, i % 2 ? SNOW : CRIMSON, 0, ROOT, x, G + 3.26 + i * .27, z, .11, .27, .11, 0, i * .26);
        for (let i = 0; i < 5; i++) {                                    // the crook, leaning over the street
          const a = (i + .5) / 5 * Math.PI, cx = x - s * .26 * (1 - Math.cos(a)), cy = G + 4.86 + .26 * Math.sin(a);
          slab(out, i % 2 ? CRIMSON : SNOW, 0, ROOT, cx, cy, z, .1, .2, .1, 0, 0, s * a);
        }
      }
      const edge = half - .52, n = Math.max(12, Math.round(edge * 5)), y = t => G + 4.4 + .5 * (2 * t - 1) ** 2;
      for (let i = 0; i < n; i++) {
        const t0 = i / n, t1 = (i + 1) / n, x0 = lerp(-edge, edge, t0), x1 = lerp(-edge, edge, t1);
        rod(out, SPRUCE, 0, ROOT, [x0, y(t0), z], [x1, y(t1), z], .03);
        const ruby = i % 5 === 2;
        slab(out, ruby ? RUBY : FAIRY, 1, ROOT, x0, y(t0) - .085, z, .085, .11, .085, 0, .5 + i);
      }
      star(out, ROOT, 0, G + 4.16, z, .24);
    }
    // Every venue board wears a garland, a wreath with a crimson bow and a line of snow.
    for (const [x, y, z, w, h, dir] of SIGNS) {
      const P = pose(ROOT, x, G + y, z, 0, dir * Math.PI / 2), hw = w / 2 + .06, top = h / 2 + .1;
      garland(out, pose(P, 0, 0, .1), t => [lerp(-hw, hw, t), top - .05 * Math.sin(t * Math.PI)], 11, .1, .065);
      for (const s of [-1, 1]) garland(out, pose(P, s * (hw + .07), top - .08, .1), t => [.03 * Math.sin(t * 9), -.62 * t], 4, .09, .06);
      wreath(out, pose(P, 0, top + .1, .25), .23);
      for (const s of [-1, 1]) slab(out, SNOW, 0, P, s * hw * .62, top + .085, .1, hw * .5, .06, .17, 0, 0, s * .02);
    }
    // The two shops by the windmill keep their plain roofs: snow them in.
    const town = typeof houseTown !== 'undefined' ? houseTown : null;
    const shop = town?.BAKERY || { x: 11.2, z: 52, w: 5, d: 3.8 }, home = town?.COTTAGES?.[0] || { x: -11.2, z: 52, w: 4.2, d: 3.6 };
    roofSnow(out, { x: shop.x, z: shop.z, top: G + 2.85, half: (shop.w + .6) / 2, rise: 1.5, long: shop.d + .5, alongX: false });
    roofSnow(out, { x: home.x, z: home.z, top: G + 2.65, half: (home.d + .5) / 2, rise: 1.4, long: home.w + .6, alongX: true });
    wreath(out, pose(ROOT, home.x + home.w / 2 + .15, G + 1.55, home.z - .7, 0, Math.PI / 2), .17);      // on their doors
    wreath(out, pose(ROOT, shop.x - shop.w / 2 - .13, G + 1.5, shop.z + 1.1, 0, -Math.PI / 2), .19);
    for (const [x, z] of SNOWMEN) snowman(out, x, z);
    // Golden reindeer on snowy plinths, looking toward the tree.
    for (const [x, z] of DEER) {
      const P = pose(ROOT, x, G, z, 0, Math.atan2(-x, 1.2));
      slab(out, SHADE, 0, P, 0, .06, .1, .8, .12, 1.5);
      slab(out, SNOW, 0, P, 0, .15, .1, .72, .06, 1.42);
      const Q = pose(P, 0, .12, 0);
      reindeer(out, Q, { body: GOLD, antler: [FAIRY, 1], nose: [RUBY, 1] });
      for (let i = 0; i < 6; i++) for (const s of [-1, 1]) slab(out, FAIRY, 1, Q, s * .19, 1 + .12 * Math.sin(i * 2.1), -.4 + i * .16, .045, .045, .045, .6, .6);
    }
    for (const [x, z, r, h] of [[-7.4, 25.6, .9, .2], [7.4, 25.5, .8, .18], [-7.8, 30.2, 1, .22], [8.2, 29.9, .9, .2], [-3.5, 42.8, .5, .13],
      [6.3, 45.9, .7, .16], [-6.7, 47.6, .9, .2], [-8.6, 56.4, 1, .22], [8.9, 56.6, 1, .22], [-15.4, 51.3, .8, .18]]) drift(out, x, z, r, h);
    return out;
  }

  // ------------------------------------------------------------ the hall
  // The hall tree wears no snow; its colours fold into five, so the whole hall stays at 12 draws.
  function hallTreeItems() {
    const raw = [], P = pose(ROOT, HALL_TREE.x, .02, HALL_TREE.z, 0, .3, 0, .5);
    spruce(raw, P, .1);
    const items = raw.filter(i => i.color !== SNOW).map(i => i.color === RUBY ? { ...i, color: CRIMSON, glow: 0 } : i.color === WOOD ? { ...i, color: GOLD } : i);
    [[.5, 1.5, .62, .5, .62, CRIMSON, GOLD], [1.35, 1.62, .44, .7, .44, PINE, GOLD], [2.2, 1.5, .7, .44, .5, GOLD, CRIMSON],
      [5.7, 1.6, .5, .5, .5, PINE, CRIMSON]]
      .forEach(([a, r, w, h, d, paper, ribbon]) => gift(items, P, r * Math.sin(a), .13 + h / 2, r * Math.cos(a), w, h, d, a * 1.7, paper, ribbon));
    // Holly on the hearth's mantel shelf (top at 1.68, z 3.08 .. 5.32).
    for (const z of [3.82, 4.56]) {
      for (const s of [-1, 1]) slab(items, PINE, 0, ROOT, -9.24, 1.735, z + s * .1, .11, .035, .2, s * .25, s * .4);
      for (const s of [-1, 0, 1]) slab(items, CRIMSON, 0, ROOT, -9.2 + Math.abs(s) * .03, 1.755, z + s * .05, .05, .05, .05, 0, .6);
    }
    return items;
  }
  // Swags along the 2F balustrade's inner edge, 26 mm clear of the light strip at |x| 6.56.
  function balconyItems(side) {
    const out = [], P = pose(ROOT, side * 6.47, 5.24, 0, 0, -side * Math.PI / 2);
    garland(out, P, t => [lerp(-7.7, 7.7, t), -.22 * Math.abs(Math.sin(t * 10 * Math.PI))], 90, .1, .06, PINE);
    return out;
  }
  // Round the south door's fanlight, inside and out, and along the little balcony above it.
  function archItems() {
    const out = [], arc = r => t => { const a = lerp(.11, Math.PI - .11, t); return [r * Math.cos(a), r * Math.sin(a)]; };
    garland(out, pose(ROOT, 0, 3.25, 21.42), arc(1.8), 26, .15, .085, PINE);
    garland(out, pose(ROOT, 0, 5.36, 22.43), t => [lerp(-2.2, 2.2, t), -.16 * Math.abs(Math.sin(t * 4 * Math.PI))], 26, .13, .08, PINE);
    wreath(out, pose(ROOT, 0, 5.9, 22.47), .33, PINE, FAIRY);
    const inside = pose(ROOT, 0, 3.25, 20.58, 0, Math.PI);
    garland(out, inside, arc(1.7), 26, .13, .07, PINE);
    wreath(out, pose(inside, 0, 1.44, .22), .22, PINE, FAIRY);
    return out;
  }

  // ------------------------------------------------------------ Santa's flight
  // One 14 s arc, west to east, right over the spruce; four gifts fall while the sleigh is above it.
  const FLIGHT_S = 14, DROP_AT = 5.7, DROP_GAP = .5, FALL_S = 6, REVEAL_S = 13.4, FADE_S = 26, END_S = 27, AUTO_S = 18;
  let santa = null, outTime = 0, autoDone = false, manual = false, summons = 0;
  function flightAt(t) {
    const k = 2 * t / FLIGHT_S - 1, dy = 21.6 * k, dz = 56 * k;
    return { x: 44 * k, y: 12.6 + 5.4 * k * k, z: TREE.z + 14 * k * k, yaw: Math.atan2(88, dz),
      pitch: -Math.asin(dy / Math.hypot(88, dy, dz)), roll: .3 * Math.sin(clamp01(t / FLIGHT_S) * Math.PI) };
  }
  // Gift i at time t: { x, y, z, p } with p = 0..1 of its fall, or null before it is let go.
  function giftAt(i, t) {
    const t0 = DROP_AT + i * DROP_GAP, p = clamp01((t - t0) / FALL_S);
    if (t < t0) return null;
    const from = flightAt(t0), a = Math.PI / 4 + i * Math.PI / 2, sway = .35 * Math.sin(t * 1.8 + i * 1.7) * (1 - p) * Math.min(1, p * 5);
    return { x: lerp(from.x, TREE.x + 2.95 * Math.sin(a), smooth(p)) + sway, y: lerp(from.y - .4, GROUND_Y + .4, p),
      z: lerp(from.z, TREE.z + 2.95 * Math.cos(a), smooth(p)), p, since: t - t0 - FALL_S };
  }
  function sleigh(out, P, t) {
    const part = (color, glow, ...at) => slab(out, color, glow, P, ...at);
    for (const s of [-1, 1]) {
      part(FAIRY, 1, s * .5, .1, 0, .06, .06, 2.2);
      part(FAIRY, 1, s * .5, .29, 1.27, .055, .055, .52, -.85);
      for (const z of [-.6, .6]) part(WOOD, 0, s * .5, .26, z, .05, .3, .05);
      part(CRIMSON, 0, s * .52, .72, 0, .08, .5, 1.8);
      part(SNOW, 0, s * .52, 1, 0, .13, .08, 1.86);
    }
    part(CRIMSON, 0, 0, .45, 0, .98, .12, 1.8);
    part(CRIMSON, 0, 0, .98, -.9, 1.12, 1.08, .1);
    part(SNOW, 0, 0, 1.54, -.9, 1.18, .09, .16);
    part(CRIMSON, 0, 0, .76, .92, 1.08, .6, .1, .3);
    part(FAIRY, 1, 0, .8, .99, .5, .06, .06, .3);
    // The sacks, with parcels peeping out.
    for (const [x, r] of [[-.24, .36], [.27, .3]]) lathe(out, WOOD, 0, pose(P, x, .5, -.5), [[r * .5, 0], [r, .3], [r * .95, .66], [r * .4, .92], [r * .55, 1.02]], 8);
    gift(out, P, -.26, 1.42, -.5, .3, .3, .3, .4, CRIMSON, FAIRY, 1);
    gift(out, P, .28, 1.4, -.48, .24, .3, .24, -.5, SNOW, CRIMSON);
    // Santa: coat, belt, beard, cap; one mitten on the reins, the other waving.
    part(CRIMSON, 0, 0, .98, .25, .62, .68, .46);
    part(SNOW, 0, 0, .69, .25, .67, .09, .51);
    part(WOOD, 0, 0, .9, .25, .65, .09, .49);
    part(FAIRY, 1, 0, .9, .5, .12, .11, .04);
    part(SKIN, 0, 0, 1.5, .27, .36, .36, .34);
    part(SNOW, 0, 0, 1.36, .41, .4, .32, .17);
    part(SNOW, 0, 0, 1.5, .49, .24, .06, .08);
    part(SKIN, 0, 0, 1.56, .47, .08, .08, .09);
    for (const s of [-1, 1]) part(WOOD, 0, s * .08, 1.61, .445, .045, .055, .03);
    part(SNOW, 0, 0, 1.71, .27, .45, .11, .43);
    const cap = pose(P, 0, 1.76, .25, -.3, 0, .22);
    slab(out, CRIMSON, 0, cap, 0, .1, 0, .36, .22, .34);
    slab(out, CRIMSON, 0, cap, .05, .27, -.05, .22, .2, .2, 0, 0, -.35);
    jewel(out, SNOW, 0, cap, .13, .4, -.06, .09);
    const hold = pose(P, .37, 1.2, .28, -1.15), wave = pose(P, -.36, 1.22, .25, 0, 0, -(2.45 + .4 * Math.sin(t * 7)));
    for (const arm of [hold, wave]) {
      slab(out, CRIMSON, 0, arm, 0, -.2, 0, .17, .44, .18);
      slab(out, SNOW, 0, arm, 0, -.4, 0, .205, .08, .215);
      slab(out, SNOW, 0, arm, 0, -.5, 0, .15, .16, .16);
    }
  }
  function santaItems(t = santa ? santa.t : 0, still = santa ? santa.still : false) {
    const out = [];
    if (t < FLIGHT_S && !still) {
      const f = flightAt(t), P = pose(ROOT, f.x, f.y, f.z, f.pitch, f.yaw, f.roll, 1.25);
      sleigh(out, P, t);
      const team = [[0, 5.3, true], [-.62, 3.3, false], [.62, 3.3, false]];
      team.forEach(([x, z, lead], i) => {
        const D = pose(P, x, .14 * Math.sin(t * 8 + i * 2.1), z);
        reindeer(out, D, { body: WOOD, antler: [SNOW, 0], nose: lead ? [NOSE, 1] : [WOOD, 0] }, t * 11 + i * 1.9 + .01);
        for (const s of [-1, 1]) rod(out, FAIRY, 1, P, lead ? [s * .2, 1.25, 3.7] : [s * .28, 1.02, .98], [x + s * .15, 1.22, z + .42], .03);
      });
      // Golden stardust behind the runners.
      for (let i = 0; i < 44; i++) {
        const back = t - .12 - i * .045;
        if (back < 0) break;
        const b = flightAt(back), size = .15 * (1 - i / 46) * (.65 + .35 * Math.sin(t * 13 + i * 2.7));
        slab(out, FAIRY, 1, ROOT, b.x + (noise(i) - .5) * (.7 + i * .03), b.y - .1 - i * .02 + (noise(i + 60) - .5) * .8, b.z + (noise(i + 120) - .5) * (.7 + i * .03),
          size, size, size, .7, i + t * 3, .5);
      }
    }
    for (let i = 0; i < 4; i++) {
      const g = giftAt(i, still ? Math.max(t, REVEAL_S) : t), size = 1 - smooth((t - FADE_S) / (END_S - FADE_S - .05));
      if (!g || size < .02) continue;
      const tilt = g.p < 1 && !still ? .12 * Math.sin(t * 1.8 + i * 1.7) : 0;
      const P = pose(ROOT, g.x, g.y, g.z, 0, i * .8 + g.p * 1.5, tilt, size);
      gift(out, P, 0, 0, 0, .66, .62, .66, 0, i % 2 ? SNOW : CRIMSON, FAIRY, 1);
      // The parachute folds up as the gift touches down.
      const open = still ? 0 : 1 - smooth(g.since / .7);
      if (open > .03) {
        lathe(out, SNOW, 0, pose(P, 0, 1.15, 0, 0, 0, 0, open), [[.8, 0], [.72, .22], [.42, .42], [0, .5]], 10);
        for (const s of [-1, 1]) for (const d of [-1, 1]) rod(out, FAIRY, 1, P, [s * .2, .33, d * .2], [s * .52 * open, 1.16, d * .52 * open], .018);
      }
      // A ring of golden sparks where it lands.
      if (!still && g.since > 0 && g.since < 1.3) for (let k = 0; k < 14; k++) {
        const u = g.since / 1.3, a = k * TAU / 14 + i, r = .5 + u * 1.3, s = .11 * (1 - u) + .004;
        slab(out, FAIRY, 1, ROOT, g.x + r * Math.cos(a), g.y + .1 + (k % 2 ? 1.1 : .7) * Math.sin(u * Math.PI), g.z + r * Math.sin(a), s, s, s, .7, a, .5);
      }
    }
    return out;
  }

  const flying = () => !!santa && santa.t < REVEAL_S;
  function summonSanta({ auto = false } = {}) {
    if (!isEnabled() || flying()) return false;
    if (!auto) manual = true;
    autoDone = true;
    summons++;
    closeCard();
    // Reduced motion: no flight across the sky, the gifts are simply there.
    const still = calm();
    santa = { t: still ? REVEAL_S - .4 : 0, still, auto, landed: 0, opened: false, rang: 0 };
    jingle([0, 1, 2, 3, 0, 1, 2, 3]);
    return true;
  }
  // Once per frame. state (all optional): { outdoors } — else the kid's own place decides.
  function tick(dt, state) {
    if (!isEnabled() || !(dt > 0) || !finite(dt)) return;
    const outside = typeof state?.outdoors === 'boolean' ? state.outdoors : outdoors();
    if (!autoDone && outside && (outTime += dt) >= AUTO_S) summonSanta({ auto: true });
    if (!santa) return;
    santa.t += dt;
    if (!santa.still) {
      if (santa.rang < 1 && santa.t >= 4.6) { santa.rang = 1; jingle([0, 1, 2, 3, 2, 1]); }
      while (santa.landed < 4 && santa.t >= DROP_AT + santa.landed * DROP_GAP + FALL_S) { santa.landed++; if (santa.landed === 1) jingle([2, 1]); }
    }
    if (!santa.opened && santa.t >= REVEAL_S) { santa.landed = 4; santa.opened = true; reveal(santa.auto); }
    if (santa.t >= END_S) santa = null;
  }
  let lastGift = 0;
  function reveal(auto) {
    let list = [];
    try { list = (typeof window !== 'undefined' && window.houseNet?.getPeersSnapshot?.()) || []; } catch { list = []; }
    const self = list.find(p => p?.isSelf)?.peerId ?? null, together = list.length > 1 && !!self;
    const assigned = assignOutfitForPlayer(self, list);
    // The flyover nobody asked for never takes off a hat somebody chose; friends together always match up.
    if (together || !auto || chosen() === 0) setOutfit(assigned);
    lastGift = assigned;
    showCard(OUTFITS[assigned - 1]);
  }

  // ------------------------------------------------------------ sound: soft sleigh bells
  let audio = null;
  function mayPlay() {
    try {
      if (typeof window !== 'undefined' && window.houseGameSound?.isOff?.()) return false;
      if (read('house-game-sound') === 'off') return false;
      // Never before the player has clicked or pressed a key in this page.
      return manual || typeof navigator !== 'undefined' && navigator.userActivation?.hasBeenActive === true;
    } catch { return false; }
  }
  const BELLS = Object.freeze([987.77, 1174.66, 1567.98, 1479.98]);     // B5 D6 G6 F#6
  function jingle(notes) {
    if (!mayPlay()) return false;
    const Context = typeof AudioContext === 'function' ? AudioContext : typeof webkitAudioContext === 'function' ? webkitAudioContext : null;
    if (!Context) return false;
    try {
      audio ||= new Context();
      audio.resume?.()?.catch?.(() => {});
      const start = audio.currentTime + .03;
      notes.forEach((n, i) => {
        // A struck bell: the note, and a quiet inharmonic partial above it.
        for (const [ratio, peak, length] of [[1, .045, .9], [2.76, .012, .35]]) {
          const osc = audio.createOscillator(), gain = audio.createGain(), at = start + i * .19;
          osc.type = 'sine';
          osc.frequency.value = BELLS[n] * ratio;
          gain.gain.setValueAtTime(.0001, at);
          gain.gain.exponentialRampToValueAtTime(peak, at + .008);
          gain.gain.exponentialRampToValueAtTime(.0001, at + length);
          osc.connect(gain);
          gain.connect(audio.destination);
          osc.start(at);
          osc.stop(at + length + .03);
        }
      });
      return true;
    } catch { return false; }
  }

  // ------------------------------------------------------------ the blessing card (christmas.css)
  let card = null, cardTimer = 0;
  function closeCard() {
    if (cardTimer && typeof clearTimeout === 'function') clearTimeout(cardTimer);
    cardTimer = 0;
    card?.remove?.();
    card = null;
  }
  function showCard(o) {
    closeCard();
    if (typeof document === 'undefined' || !document.body?.appendChild) return false;
    const make = (tag, parent, cls, text) => {
      const el = document.createElement(tag);
      el.className = cls;
      if (text) el.textContent = text;
      parent.appendChild(el);
      return el;
    };
    card = make('div', document.body, 'xmas-card');
    card.setAttribute('role', 'status');
    make('div', card, 'xmas-card-icon', o.icon);
    const body = make('div', card, 'xmas-card-body');
    make('div', body, 'xmas-card-title', 'Merry Christmas · 圣诞快乐');
    make('div', body, 'xmas-card-wish', o.wish);
    make('div', body, 'xmas-card-gift', `🎁 圣诞老人送你「${o.icon} ${o.name}」`);
    make('div', body, 'xmas-card-note', 'Esc 菜单里的「圣诞装扮」可以随时换');
    if (typeof setTimeout === 'function') cardTimer = setTimeout(closeCard, 10000);
    return true;
  }

  // ------------------------------------------------------------ world queries
  const discs = () => [[TREE.x, TREE.z, TREE.r], [BELL.x, BELL.z, BELL.r], ...SNOWMEN.map(([x, z]) => [x, z, .44]), ...DEER.map(([x, z]) => [x, z, .5])];
  const SOLID = Object.freeze(discs().map(d => Object.freeze(d)));
  // Someone already standing inside (the season was just switched on) may always walk out.
  const stops = ([cx, cz, cr], x, z, r) => Math.hypot(x - cx, z - cz) < cr + r &&
    !(typeof kid !== 'undefined' && kid && Math.hypot(kid.x - cx, kid.z - cz) < cr + r - .02);
  function blocks(x, z, r = .45) {
    if (!isEnabled() || !finite(x) || !finite(z) || z <= 21.5) return false;
    return SOLID.some(d => stops(d, x, z, r));
  }
  // The hall tree, for the hall's own floor (house-levels.js hall1F); ground floor only.
  const hallBlocks = (x, z, r = .45) => isEnabled() && finite(x) && finite(z) && stops([HALL_TREE.x, HALL_TREE.z, HALL_TREE.r], x, z, r);
  // Beside the wishing bell: what E does (immersion.js) and the prompt line (room.js).
  function nearest(x, z) {
    if (!isEnabled() || !finite(x) || !finite(z) || Math.hypot(x - BELL.x, z - BELL.z) > BELL.reach || flying()) return null;
    return { id: 'xmas-bell', verb: '唤圣诞老人', prompt: '🔔 圣诞许愿铃 · 按 E 呼唤圣诞老人送礼物', run: () => summonSanta() };
  }

  // ------------------------------------------------------------ drawing
  const OPTS = Object.freeze({ group: 'xmas', layer: 'base' });
  let outdoorBatch = null, hallBatch = null, westBatch = null, eastBatch = null, archBatch = null, snowBatch = null, santaBatch = null;
  const buildOutdoor = () => { outdoorBatch ??= createStaticBatch(outdoorItems()); };
  function buildHall() {
    hallBatch ??= createStaticBatch(hallTreeItems());
    westBatch ??= createStaticBatch(balconyItems(-1));
    eastBatch ??= createStaticBatch(balconyItems(1));
    archBatch ??= createStaticBatch(archItems());
  }
  // For house-warm.js: build during the loading screen instead of on first sight.
  const warmSteps = () => live() ? [buildOutdoor, buildHall] : [];
  function drawOutdoor() {
    if (!live()) return 0;
    buildOutdoor();
    return drawBatch(outdoorBatch, undefined, 0, OPTS);
  }
  // The garlands belong to the walls they hang on, so they leave with them in the cut-away view.
  function drawHall() {
    if (!live()) return 0;
    buildHall();
    return drawBatch(hallBatch, undefined, 0, OPTS) + drawBatch(westBatch, undefined, 0, { group: 'hall-balc-w' }) +
      drawBatch(eastBatch, undefined, 0, { group: 'hall-balc-e' }) + drawBatch(archBatch, undefined, 0, { group: 'hall-south' });
  }
  // Flakes live in a box that follows the eye; each keeps its own place in the world as it wraps.
  const FLAKES = 220, SPAN = 26, TALL = 13;
  const wrap = (v, size) => v - Math.floor(v / size) * size;
  function snowItems(eye, t) {
    const out = [];
    for (let i = 0; i < FLAKES; i++) {
      const a = noise(i), b = noise(i + 300), c = noise(i + 600), sway = .5 * Math.sin(t * (.5 + a * .6) + i);
      const z = eye.z - SPAN / 2 + wrap(c * SPAN + t * .22 - eye.z + SPAN / 2 + .4 * Math.cos(t * .5 + i), SPAN);
      if (z < 22) continue;                                             // never inside the house
      const x = eye.x - SPAN / 2 + wrap(a * SPAN + sway - eye.x + SPAN / 2, SPAN);
      const y = eye.y - 5 + wrap(b * TALL - t * (.55 + c * .5) - eye.y + 5, TALL), s = .03 + .035 * noise(i + 900);
      if (y > GROUND_Y + .05) out.push({ x, y, z, w: s, h: s, d: s, color: SNOW, glow: .55 });
    }
    return out;
  }
  function drawSnow(cam, t) {
    if (!live() || typeof createDynamicBatch !== 'function' || typeof updateDynamicBatch !== 'function') return 0;
    const eye = [cam?.eyeWorld, cam?.eye, cam, typeof kid !== 'undefined' && kid ? { x: kid.x, y: 1, z: kid.z } : null]
      .find(p => p && finite(p.x) && finite(p.y) && finite(p.z));
    if (!eye || eye.z + SPAN / 2 < 22) return 0;
    const items = snowItems(eye, calm() ? 0 : time(t));                 // reduced motion: the snow hangs still
    if (!items.length) return 0;
    snowBatch ??= createDynamicBatch();
    return drawBatch(updateDynamicBatch(snowBatch, items), undefined, 0, OPTS);
  }
  function drawSanta() {
    if (!santa || !live() || typeof createDynamicBatch !== 'function' || typeof updateDynamicBatch !== 'function') return 0;
    const items = santaItems();
    if (!items.length) return 0;
    santaBatch ??= createDynamicBatch();
    return drawBatch(updateDynamicBatch(santaBatch, items), undefined, 0, OPTS);
  }

  // The kid's head: skin y 1.24 .. 1.76, hair to |x| .31, cap top 1.91, visor to z .45 (room.js drawKid).
  const spin = a => new Float32Array([Math.cos(a), Math.sin(a), 0, 0, -Math.sin(a), Math.cos(a), 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  function drawOutfit(id, baseMatrix, isFirstPerson = false) {
    if (isFirstPerson || !isEnabled() || !OUTFITS[id - 1] || !baseMatrix || typeof draw !== 'function' || typeof CUBE === 'undefined' ||
        typeof chain !== 'function' || typeof translate !== 'function' || typeof scale !== 'function' || typeof rgb !== 'function') return 0;
    let n = 0;
    const part = (P, color, x, y, z, w, h, d, glow = 0, rz = 0) => {
      draw(CUBE, rz ? chain(P, translate(x, y, z), spin(rz), scale(w, h, d)) : chain(P, translate(x, y, z), scale(w, h, d)), rgb(color), null, glow);
      n++;
    };
    const B = baseMatrix, t = calm() ? 0 : time();
    // Hides the everyday cap and its visor under the holiday one.
    const cover = color => { part(B, color, 0, 1.86, 0, .7, .16, .7); part(B, color, 0, 1.8, .38, .46, .11, .2); };
    const scarf = (color, stripe) => {
      part(B, color, 0, 1.262, 0, .64, .13, .58);
      part(B, stripe, 0, 1.262, 0, .672, .04, .612);
      part(B, color, .15, 1.03, .215, .14, .34, .06);
      part(B, stripe, .15, .96, .215, .172, .05, .092);
      part(B, stripe, .15, 1.08, .215, .172, .05, .092);
    };
    if (id === 1) {
      cover(SNOW);
      part(B, CRIMSON, 0, 2.01, 0, .57, .2, .57);
      const mid = chain(B, translate(.02, 2.08, 0), spin(-.35));
      part(mid, CRIMSON, 0, .11, 0, .42, .24, .42);
      const tip = chain(mid, translate(.05, .2, 0), spin(-.55 + .08 * Math.sin(t * 5)));
      part(tip, CRIMSON, 0, .1, 0, .26, .24, .26);
      part(tip, SNOW, .02, .27, 0, .18, .18, .18, 0, .6);
      scarf(CRIMSON, GOLD);
    } else if (id === 2) {
      for (const s of [-1, 1]) {
        const rack = chain(B, translate(s * .17, 1.88, -.02), spin(-s * .38));
        part(rack, WOOD, 0, .2, 0, .07, .42, .07);
        part(rack, WOOD, s * .1, .26, 0, .055, .26, .055, 0, -s * .9);
        part(rack, WOOD, -s * .07, .36, 0, .05, .2, .05, 0, s * .8);
        part(rack, FAIRY, 0, .43, 0, .075, .075, .09, 1);
        part(rack, FAIRY, s * .2, .34, 0, .07, .07, .075, 1);
        part(B, WOOD, s * .39, 1.68, 0, .18, .1, .06, 0, s * .25);
      }
      part(B, RUBY, 0, 1.47, .3, .12, .11, .12, 1);
      part(B, PINE, 0, 1.262, 0, .64, .11, .58);
      part(B, GOLD, 0, 1.17, .32, .13, .13, .11, .25);
      part(B, WOOD, 0, 1.13, .375, .04, .04, .03);
    } else if (id === 3) {
      cover(COAL);
      part(B, COAL, 0, 1.955, .02, .94, .05, .98);
      part(B, COAL, 0, 2.2, 0, .52, .46, .52);
      part(B, CRIMSON, 0, 2.05, 0, .552, .12, .552);
      part(B, PINE, .13, 2.1, .305, .16, .07, .035, 0, .5);
      part(B, PINE, .25, 2.1, .305, .16, .07, .035, 0, -.5);
      part(B, RUBY, .19, 2.08, .325, .06, .06, .05, 1);
      scarf(PINE, GOLD);
    } else {
      const y = 2.2 + .025 * Math.sin(t * 2.2);
      for (let i = 0; i < 12; i++) {
        const a = i / 12 * TAU, seg = typeof rotY === 'function' ? chain(B, translate(.3 * Math.sin(a), y, .3 * Math.cos(a)), rotY(a)) : chain(B, translate(.3 * Math.sin(a), y, .3 * Math.cos(a)));
        part(seg, FAIRY, 0, 0, 0, .17, i % 2 ? .045 : .071, i % 2 ? .055 : .081, 1);
      }
      for (const a of [0, Math.PI / 4]) part(B, FAIRY, 0, 1.92, .315, .15, .15, .045, 1, a);
      part(B, SNOW, 0, 1.262, 0, .74, .11, .6);
      part(B, GOLD, 0, 1.225, 0, .772, .03, .632, .2);
      part(B, SNOW, 0, .92, -.225, .64, .58, .06);
      part(B, GOLD, 0, .655, -.225, .672, .05, .092, .2);
      for (const a of [0, Math.PI / 3, Math.PI * 2 / 3]) part(B, GOLD, 0, .96, -.275, .26, .03, .02, .2, a);
    }
    return n;
  }

  return Object.freeze({
    DEFAULT_ENABLED, TREE, BELL, HALL_TREE, SIGNS, OUTFITS, isEnabled, setEnabled,
    warmSteps, drawOutdoor, drawSnow, drawHall, drawSanta, drawOutfit, tick, summonSanta, blocks, hallBlocks, nearest,
    currentOutfit, setOutfit, cycleOutfit, assignOutfitForPlayer,
    items: () => ({ outdoor: outdoorItems(), hall: hallTreeItems(), west: balconyItems(-1), east: balconyItems(1), arch: archItems() }),
    santaItems: t => santaItems(t, false), snowItems,
    state: () => ({ enabled: isEnabled(), phase: !santa ? 'idle' : santa.t < FLIGHT_S && !santa.still ? 'flight' : 'gifts', t: santa ? santa.t : 0,
      landed: santa ? santa.landed : 0, opened: !!santa?.opened, summons, lastGift, card: !!card, outTime }),
  });
})();
if (typeof window !== 'undefined') window.houseChristmas = houseChristmas;
