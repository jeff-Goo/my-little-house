'use strict';
// 🎄 The Christmas season, whole and removable: the winter town, the weeping spruce, the salon in the
// hall, Santa and his four gifts, and the hats friends throw to each other. All of it lives here and in
// christmas.css; the snow shading (room.js uSnow, outdoor-fx.js) and the northern lights (sky.js uAurora)
// only ask isEnabled() and are exactly 0 without it.
//
//   Turn it off for everyone after the holidays: DEFAULT_ENABLED = false.
//   Remove it: delete this file, christmas.css and their two tags in index.html. Every caller asks first,
//   so nothing else has to change.
//
// Drawing (room.js / house.js call these; each returns its number of draws):
//   drawOutdoor(clock)   the static town dressing, the gifts and the hats lying outside
//   drawHall(clock)      the salon: tree, hearth, garlands, hats lying inside
//   drawSanta(clock)     sleigh and reindeer while they fly
//   drawSnow(cam, clock) every glow that faces the eye: fairy lights, sparks, stardust, snowflakes
//   drawOutfit(id, base, isFirstPerson)
// Hats: tossHat(), nearest(x, z, room), onHatEvent(cb), applyRemoteHatEvent(ev). See "gifts and hats".
// Outdoor heights are written above the lawn (GROUND_Y). Flat faces that could meet stay 12 mm apart.
// Bare VM: no DOM, GL, audio or storage is touched at load; every entry point is a safe no-op.
const houseChristmas = (() => {
  const DEFAULT_ENABLED = true;
  const KEY_ON = 'house-season-christmas', KEY_OUTFIT = 'house-xmas-outfit', KEY_BAG = 'house-xmas-bag';
  const GROUND_Y = -1.2, UPPER_Y = 5.4, TAU = Math.PI * 2, HOUSE = '大厅';
  const TREE = Object.freeze({ x: 0, z: 42.2, r: 2.3, top: 11.3 });
  const PLAZA = Object.freeze({ x: 0, z: 33 });
  const BELL = Object.freeze({ x: 3.5, z: 29.9, r: .16, reach: 1.7 });
  const HALL_TREE = Object.freeze({ x: -3.9, z: 6.3, r: .95 });
  const ARCH = Object.freeze({ half: 2.62, z: 28.6 });
  const STALL = Object.freeze({ x: -9.7, z: 27.3, yaw: 1.05, r: 1.45 });
  const SNOWMEN = Object.freeze([[-5.4, 23.6], [5.4, 23.6]]);
  // x, z, facing, size, antlers, solid radius.
  const DEER = Object.freeze([[6.3, 30.1, -1.15, 1.12, true, .55], [7.5, 28.7, -.75, .96, true, .5], [5.5, 28.5, -1.9, .6, false, .35],
    [-6.4, 36.0, 2.0, 1.12, true, .55]]);
  const LAMPS = Object.freeze([[-6.5, 28.5], [6.5, 28.5], [-2.75, 38.8], [2.75, 38.8], [-2.75, 45.2], [2.75, 45.2]]);
  // The five venue boards (town-landmarks.js LAYOUT.sign): x, height, z, width, board height, facing.
  const SIGNS = Object.freeze([[-11.62, 3.05, 33.5, 1.9, .8, 1], [11.8, 2.95, 29, 1.5, .72, -1], [-7.3, 3.1, 40.5, 1.9, .8, 1],
    [7.5, 2.75, 37, 1.5, .6, -1], [12.75, 3.05, 43, 1.8, .76, -1]]);
  // Where the gifts land: the first four in an arc on the open plaza facing whoever comes out of the door, the ones
  // for a fifth friend and more in rows behind it.
  const GIFT_SPOTS = Object.freeze([[-2.8, 32.3], [-1.0, 31.2], [1.0, 31.2], [2.8, 32.3],
    [0, 32.8], [-1.6, 33.5], [1.6, 33.5], [-3.3, 33.8], [3.3, 33.8], [0, 34.6], [-1.7, 35.1], [1.7, 35.1]]);
  const DEEP = '#143f2c', PINE = '#1f5c3d', FROND = '#3f8258', SNOW = '#f4f7fc', SHADE = '#d5e0ef', CRIMSON = '#a51d2b', WINE = '#7c1522',
    GOLD = '#e9bd55', FAIRY = '#ffe3a0', RUBY = '#ff5a5f', ICE = '#cfe6fa', CHAMPAGNE = '#efc985', WOOD = '#6b4328', OAK = '#9a6438',
    COAL = '#2b2d35', CARROT = '#f08a3c', SKIN = '#ffc796', GINGER = '#b56a34', CREAM = '#fff3dc', HIDE = '#8a5a36', NIGHT = '#24406e';
  const LEAFY = new Set([DEEP, PINE, FROND]);
  const OUTFITS = Object.freeze([
    { id: 1, icon: '🎅', name: '圣诞老人暖绒礼服', short: '🎅 圣诞老人礼服', wish: '愿你的每一天，都像拆礼物一样有惊喜。' },
    { id: 2, icon: '🦌', name: '北欧驯鹿发光毛衣', short: '🦌 驯鹿毛衣', wish: '愿你走到哪里，都有一盏小灯为你亮着。' },
    { id: 3, icon: '⛄', name: '冰雪暖冬雪人大衣', short: '⛄ 雪人大衣', wish: '愿这个冬天，有热可可，也有好朋友。' },
    { id: 4, icon: '👼', name: '星光天使鎏金礼服', short: '👼 星光天使', wish: '愿你心里的愿望，正在悄悄变成真的。' },
  ].map(o => Object.freeze(o)));

  // ------------------------------------------------------------ the switch, the set being worn, and the bag
  let enabled = null, outfit = null, unlocked = null;                      // read once, on first use
  const read = key => { try { return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null; } catch { return null; } };
  const write = (key, value) => { try { localStorage.setItem(key, value); } catch { /* only for now */ } };
  function isEnabled() {
    if (enabled === null) { const v = read(KEY_ON); enabled = v === 'on' ? true : v === 'off' ? false : DEFAULT_ENABLED; }
    return enabled;
  }
  function setEnabled(on) {
    enabled = !!on;
    write(KEY_ON, enabled ? 'on' : 'off');
    if (!enabled) { santa = null; boxes = []; plan = []; drops.clear(); sparks.length = 0; closeCard(); closeBag(); }
    return enabled;
  }
  const chosen = () => {
    if (outfit === null) { const v = Number(read(KEY_OUTFIT)); outfit = Number.isInteger(v) && v >= 0 && v <= 4 ? v : 0; }
    return outfit;
  };
  // What everyone sees: nothing at all while the season is off, nothing until a gift is opened.
  const currentOutfit = () => isEnabled() ? chosen() : 0;
  // The sets this player has found, for good: out of Santa's gifts and from friends. Thrown or not, they stay found.
  function owned() {
    if (unlocked) return unlocked;
    let list = [];
    try { list = JSON.parse(read(KEY_BAG) || '[]'); } catch { list = []; }
    unlocked = new Set((Array.isArray(list) ? list : []).filter(id => Number.isInteger(id) && id >= 1 && id <= 4));
    if (chosen()) unlocked.add(chosen());                 // worn since before there was a bag
    return unlocked;
  }
  const unlockedSets = () => [...owned()].sort();
  function unlock(id) {
    if (owned().has(id)) return;
    unlocked.add(id);
    write(KEY_BAG, JSON.stringify(unlockedSets()));
  }
  function putOn(id) {
    outfit = id;
    write(KEY_OUTFIT, String(id));
    renderBag();
  }
  // From the bag: 0 is the plain red shirt; a set that was never found cannot be worn.
  function setOutfit(id) {
    if (!Number.isInteger(id) || id < 0 || id > 4 || id && !owned().has(id)) return false;
    putOn(id);
    return true;
  }
  // Online, Santa is the host's to call and to reset: one ceremony, the same boxes on every screen.
  const net = () => (typeof window !== 'undefined' ? window.houseNet : null) || null;
  const maySummon = () => !net()?.isOnline?.() || !!net().isHost?.();
  function hostOnlyNote() {
    const text = '🔔 请等房主把大家聚齐后呼唤圣诞老人送礼物';
    if (typeof houseAlerts !== 'undefined' && houseAlerts?.push && window.houseLook?.locked?.()) houseAlerts.push({ id: 'xmas', text, ttl: 4200 });
    else if (typeof indoorToast === 'function') indoorToast(text);
    else if (typeof houseAlerts !== 'undefined') houseAlerts?.push?.({ id: 'xmas', text, ttl: 4200 });
  }
  // The plaza as before Santa came: what every screen in the room shares.
  function clearPlaza() {
    santa = null; boxes = []; plan = []; taken.clear(); drops.clear(); sparks.length = 0; arrived = false; summons = 0;
  }
  // Everything as on the first evening: nothing worn, nothing found, nothing lying about, Santa still to come.
  function resetSeasonExperience() {
    if (!maySummon()) { hostOnlyNote(); return false; }
    clearPlaza();
    tell({ type: 'reset' });
    lastGift = 0;
    closeCard();
    unlocked = new Set();
    write(KEY_BAG, '[]');
    putOn(0);
    return true;
  }
  const isFresh = () => !chosen() && !owned().size && !santa && !boxes.length && !drops.size && !arrived;
  // Friends sort by peer id, the same on every machine: each has one of the four gifts with their name on it.
  function assignOutfitForPlayer(selfId, peersList) {
    const ids = new Set((Array.isArray(peersList) ? peersList : [])
      .map(p => typeof p === 'string' ? p : p?.peerId).filter(id => typeof id === 'string' && id));
    if (typeof selfId === 'string' && selfId) ids.add(selfId);
    if (ids.size < 2 || !ids.has(selfId)) return chosen() % 4 + 1;        // alone: the next one along
    return [...ids].sort().indexOf(selfId) % 4 + 1;
  }
  function company() {
    let list = [];
    try { list = (typeof window !== 'undefined' && window.houseNet?.getPeersSnapshot?.()) || []; } catch { list = []; }
    const self = Array.isArray(list) ? list.find(p => p?.isSelf)?.peerId ?? null : null;
    return { list, self, together: !!self && list.length > 1 };
  }

  // One gift each, and never fewer than the four sets.
  function giftCount() {
    let n = 0;
    try { n = Number(typeof window !== 'undefined' && window.houseNet?.onlineCount?.()) || 0; } catch { n = 0; }
    return Math.min(GIFT_SPOTS.length, Math.max(4, Math.floor(n)));
  }

  // ------------------------------------------------------------ small helpers
  const finite = v => typeof v === 'number' && Number.isFinite(v);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const clamp01 = v => clamp(v, 0, 1);
  const smooth = v => { const t = clamp01(v); return t * t * (3 - 2 * t); };
  const lerp = (a, b, t) => a + (b - a) * t;
  const calm = () => typeof reducedMotion === 'function' && !!reducedMotion();
  const time = t => finite(t) ? t : typeof clock === 'number' && finite(clock) ? clock : 0;
  const noise = n => { const v = Math.sin(n * 127.1 + 11.7) * 43758.5453; return v - Math.floor(v); };
  const live = () => isEnabled() && typeof gl !== 'undefined' && !!gl && typeof createStaticBatch === 'function' &&
    typeof drawBatch === 'function' && !(typeof silhouetteColor !== 'undefined' && silhouetteColor) &&
    !(typeof structureLog !== 'undefined' && structureLog);
  const hasKid = () => typeof kid !== 'undefined' && !!kid;
  const inHouse = () => (typeof scene === 'undefined' || scene === HOUSE) && !(typeof inRoom === 'function' && inRoom());
  const outdoors = () => hasKid() && kid.z > 21.5 && inHouse();
  const kidLevel = () => hasKid() && kid.z <= 21.5 && kid.level === 1 ? 1 : 0;

  // ------------------------------------------------------------ geometry
  // A pose is a rotation-and-scale (three rows) and a place. Angles match the batch packer.
  const ROOT = Object.freeze({ m: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] });
  const mm = (a, b) => [0, 3, 6].flatMap(r => [0, 1, 2].map(c => a[r] * b[c] + a[r + 1] * b[3 + c] + a[r + 2] * b[6 + c]));
  const turn = (m, v) => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
  const at = (P, v) => { const w = turn(P.m, v); return [w[0] + P.t[0], w[1] + P.t[1], w[2] + P.t[2]]; };
  function pose(P, x, y, z, rx = 0, ry = 0, rz = 0, s = 1) {
    const [cx, sx, cy, sy, cz, sz] = [Math.cos(rx), Math.sin(rx), Math.cos(ry), Math.sin(ry), Math.cos(rz), Math.sin(rz)];
    const m = mm(mm([cy, 0, sy, 0, 1, 0, -sy, 0, cy], [1, 0, 0, 0, cx, -sx, 0, sx, cx]), [cz, -sz, 0, sz, cz, 0, 0, 0, 1]);
    return { m: mm(P.m, m.map(v => v * s)), t: at(P, [x, y, z]) };
  }
  const matrix = ({ m, t }) => new Float32Array([m[0], m[3], m[6], 0, m[1], m[4], m[7], 0, m[2], m[5], m[8], 0, t[0], t[1], t[2], 1]);
  const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = v => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
  // One quad in a pose, turned so that it faces `out`; a triangle repeats its third corner.
  function quad(P, a, b, c, d, out) {
    let n = cross(sub(c, a), sub(d, b)), pts = [a, b, c, d];
    if (Math.hypot(n[0], n[1], n[2]) < 1e-9) return null;
    if (dot(n, out) < 0) { n = [-n[0], -n[1], -n[2]]; pts = [d, c, b, a]; }
    return [unit(turn(P.m, n)), pts.map(p => at(P, p))];
  }
  const tri = (P, a, b, c, out) => quad(P, a, b, c, c, out);
  // Paint is never quite unlit: room.js guesses bricks, tiles or boards from an unlit colour, and only
  // the needles want that (leaf texture).
  // Four steps of shine are enough, and keep a piece to about one draw per colour.
  const lit = (color, glow) => LEAFY.has(color) ? 0 : glow < .25 ? .06 : glow < .62 ? .42 : glow < .95 ? .8 : 1;
  // Ready-placed faces as one batch item with its box.
  function put(out, color, glow, faces) {
    const list = faces.filter(Boolean);
    if (!list.length) return;
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const [, pts] of list) for (const p of pts) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[k]); hi[k] = Math.max(hi[k], p[k]); }
    const [w, h, d] = lo.map((v, k) => Math.max(.002, hi[k] - v));
    out.push({ type: 'faces', faces: list, x: (lo[0] + hi[0]) / 2, y: (lo[1] + hi[1]) / 2, z: (lo[2] + hi[2]) / 2, w, h, d, color, glow: lit(color, glow) });
  }
  // Faces of many colours collected for one object, poured out as one item per colour.
  function sack() {
    const by = new Map();
    return {
      add(color, face) { let l = by.get(color); if (!l) by.set(color, l = []); l.push(face); },
      pour(out, glow = 0) { for (const [color, faces] of by) put(out, color, glow, faces); },
    };
  }
  const BOX = [[0, 1, 2], [1, 2, 0], [2, 0, 1]];
  function slab(out, color, glow, P, x, y, z, w, h, d, rx = 0, ry = 0, rz = 0) {
    if (!(Math.min(w, h, d) > 0)) return;
    if (P === ROOT) { out.push({ x, y, z, w, h, d, rx, ry, rz, color, glow: lit(color, glow) }); return; }
    const Q = pose(P, x, y, z, rx, ry, rz), half = [w / 2, h / 2, d / 2], faces = [];
    for (const [n, a, b] of BOX) for (const s of [-1, 1]) {
      const corner = (i, j) => { const p = [0, 0, 0]; p[n] = s * half[n]; p[a] = i * half[a]; p[b] = j * half[b]; return p; };
      const dir = [0, 0, 0];
      dir[n] = s;
      faces.push(quad(Q, corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1), dir));
    }
    put(out, color, glow, faces);
  }
  // A round body from [radius, height] rings, facing away from its axis; sx, sz squash it to an oval.
  function lathe(out, color, glow, P, rings, n = 10, sx = 1, sz = 1) {
    const faces = [], p = ([r, y], i) => [r * Math.cos(i / n * TAU) * sx, y, r * Math.sin(i / n * TAU) * sz];
    for (let k = 0; k + 1 < rings.length; k++) {
      const [r0, y0] = rings[k], [r1, y1] = rings[k + 1];
      // Which way is out: the profile runs up its outside, so a ring that comes back faces down or in.
      const lean = y1 - y0, flat = Math.abs(lean) < 1e-6;
      for (let i = 0; i < n; i++) {
        const a = (i + .5) / n * TAU, dir = flat ? [0, r1 < r0 ? 1 : -1, 0] : [Math.cos(a) * lean, r0 - r1, Math.sin(a) * lean];
        faces.push(r0 < 1e-6 ? tri(P, p(rings[k + 1], i), p(rings[k + 1], i + 1), p(rings[k], i), dir)
          : r1 < 1e-6 ? tri(P, p(rings[k], i), p(rings[k], i + 1), p(rings[k + 1], i), dir)
            : quad(P, p(rings[k], i), p(rings[k], i + 1), p(rings[k + 1], i + 1), p(rings[k + 1], i), dir));
      }
    }
    put(out, color, glow, faces);
  }
  const ROUND = m => Array.from({ length: m + 1 }, (_, k) => { const a = -Math.PI / 2 + k / m * Math.PI; return [k === 0 || k === m ? 0 : Math.cos(a), Math.sin(a)]; });
  const BALL4 = ROUND(4), BALL6 = ROUND(6);
  const ball = (out, color, glow, P, x, y, z, r, n = 8, squash = 1) =>
    lathe(out, color, glow, pose(P, x, y, z), (n > 9 ? BALL6 : BALL4).map(([a, b]) => [a * r, b * r * squash]), n);
  const jewel = (out, color, glow, P, x, y, z, r) => lathe(out, color, glow, pose(P, x, y, z), [[0, -r], [r, 0], [0, r]], 6);
  // The travelling frame of a path: at each point its direction, and two sides that never flip.
  function frames(path, closed = false) {
    const last = path.length - 1;
    let n = null;
    return path.map((p, i) => {
      const t = unit(sub(path[i < last ? i + 1 : closed ? 1 : last], path[i > 0 ? i - 1 : closed ? last - 1 : 0]));
      const ref = n || (Math.abs(t[1]) < .95 ? [0, 1, 0] : [0, 0, 1]);
      n = unit(add(ref, t, -dot(ref, t)));
      return { p, t, n, b: cross(t, n) };
    });
  }
  // A smooth limb along a path. radii(i, u) is one radius, or [sideways, upward]. color may be a list: stripes.
  function tube(out, color, glow, P, path, radii, n = 7, closed = false) {
    const F = frames(path, closed), rad = path.map((_, i) => {
      const r = typeof radii === 'number' ? radii : typeof radii === 'function' ? radii(i, i / (path.length - 1)) : radii[i];
      return Array.isArray(r) ? r : [r, r];
    });
    const s = sack(), hue = i => Array.isArray(color) ? color[i % color.length] : color;
    const ring = (i, k) => { const a = k / n * TAU, f = F[i]; return add(add(f.p, f.b, rad[i][0] * Math.cos(a)), f.n, rad[i][1] * Math.sin(a)); };
    for (let i = 0; i + 1 < path.length; i++) for (let k = 0; k < n; k++) {
      const a = (k + .5) / n * TAU, f = F[i], w = Math.max(...rad[i]) > Math.max(...rad[i + 1]) ? rad[i] : rad[i + 1];
      const dir = add([f.b[0] * Math.cos(a) / w[0], f.b[1] * Math.cos(a) / w[0], f.b[2] * Math.cos(a) / w[0]], f.n, Math.sin(a) / w[1]);
      s.add(hue(i), quad(P, ring(i, k), ring(i, k + 1), ring(i + 1, k + 1), ring(i + 1, k), dir));
    }
    if (!closed) for (const [i, dir] of [[0, -1], [path.length - 1, 1]]) if (Math.min(...rad[i]) > .012)
      for (let k = 1; k + 1 < n; k++) s.add(hue(i), tri(P, ring(i, 0), ring(i, k), ring(i, k + 1), F[i].t.map(v => v * dir)));
    s.pour(out, glow);
  }
  const line = (f, n) => Array.from({ length: n + 1 }, (_, i) => f(i / n));
  // A smooth curve through a few points (Catmull-Rom).
  function curve(pts, per = 4) {
    const out = [];
    for (let i = 0; i + 1 < pts.length; i++) {
      const [a, b, c, d] = [pts[Math.max(0, i - 1)], pts[i], pts[i + 1], pts[Math.min(pts.length - 1, i + 2)]];
      for (let k = 0; k < per; k++) {
        const t = k / per;
        out.push(b.map((_, j) => .5 * (2 * b[j] + (c[j] - a[j]) * t + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * t * t + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * t * t * t)));
      }
    }
    out.push(pts[pts.length - 1]);
    return out;
  }
  // Every fairy light leaves its place here while geometry is built; drawSnow gives each its glow.
  let glints = null;
  const GLOWS = Object.freeze({ [FAIRY]: 0, [RUBY]: 1, [ICE]: 2 });
  function bulb(out, P, x, y, z, size = .05, color = FAIRY, halo = size * 6.5) {
    const [wx, wy, wz] = at(P, [x, y, z]);
    lathe(out, color, 1, pose(ROOT, wx, wy, wz, 0, wx * 9 + wz * 7), [[0, -size * .8], [size * .55, 0], [0, size * .8]], 4);
    glints?.push([wx, wy, wz, halo, GLOWS[color] ?? 0]);
  }
  // Fir garland along a path: rings of overlapping needle scales, two greens and a frosted third.
  function fir(out, P, path, r = .12, { step = r * .72, sides = 5, lights = 0, size = .05, berries = 0, ruby = 5, closed = false } = {}) {
    const slim = sides > 6 ? .34 : .46, len = [0];
    for (let i = 1; i < path.length; i++) len.push(len[i - 1] + Math.hypot(...sub(path[i], path[i - 1])));
    const n = Math.max(2, Math.round(len[len.length - 1] / step)), pts = [];
    for (let i = 0, j = 0; i <= n; i++) {
      const s = i / n * len[len.length - 1];
      while (j + 2 < len.length && len[j + 1] < s) j++;
      const u = (s - len[j]) / (len[j + 1] - len[j] || 1);
      pts.push(path[j].map((v, k) => lerp(v, path[j + 1][k], u)));
    }
    const s = sack();
    frames(pts, closed).forEach(({ p, t, n: up, b }, i) => {
      for (let k = 0; k < sides; k++) {
        const a = (k + (i % 2) / 2) / sides * TAU + i * .31, radial = add(b.map(v => v * Math.cos(a)), up, Math.sin(a)), side = cross(t, radial);
        const long = r * (.86 + .3 * noise(i * 7 + k)), base = add(add(p, radial, r * .22), t, -r * .55);
        s.add([DEEP, PINE, FROND][(i * 2 + k) % 3], tri(P, add(base, side, r * slim), add(base, side, -r * slim), add(add(p, radial, long), t, r * .75), radial));
      }
      const face = (k, d) => { const a = noise(i * 3 + k) * TAU; return add(add(p, b, d * Math.cos(a)), up, d * Math.sin(a)); };
      if (lights && i % lights === 1) { const q = face(1, r * .95); bulb(out, P, ...q, size, ruby && Math.floor(i / lights) % ruby === ruby - 1 ? RUBY : FAIRY); }
      if (berries && i % berries === 2) { const q = face(2, r * .82); ball(out, CRIMSON, .1, P, ...q, r * .24, 5); }
    });
    s.pour(out);
  }
  // Velvet bow facing the pose's +z: two full loops, two tails and a knot.
  function bow(out, P, x, y, z, s, color = CRIMSON) {
    const Q = pose(P, x, y, z, 0, 0, 0, s), shine = color === FAIRY ? .8 : 0;       // satin ribbon catches light
    for (const d of [-1, 1]) {
      tube(out, color, shine, Q, [[0, 0, 0], [d * .16, .07, .03], [d * .4, .19, .05], [d * .62, .14, .03], [d * .68, .0, 0]], [[.05, .05], [.1, .1], [.13, .2], [.11, .17], [.03, .06]], 6);
      tube(out, color, shine, Q, [[d * .03, -.02, .01], [d * .15, -.28, .04], [d * .22, -.56, .01], [d * .34, -.86, .03]], [[.03, .05], [.035, .09], [.03, .11], [.02, .14]], 5);
    }
    ball(out, color, shine, Q, 0, 0, .06, .12, 7);
  }
  function wreath(out, P, r, { lights = true, frost = true, ribbon = CRIMSON } = {}) {
    const loop = line(t => [r * Math.cos(t * TAU), r * Math.sin(t * TAU), 0], 28);
    fir(out, P, loop, r * .3, { closed: true, step: r * .17, lights: lights ? 5 : 0, size: .035 + r * .03, berries: 4 });
    if (frost) {
      const s = sack();
      for (let i = 0; i < 16; i++) {                              // snow caught along the upper half
        const a = .12 + i / 16 * (Math.PI - .24), w = r * .13 * (.7 + .5 * noise(i)), rr = r * 1.2;
        const mid = [rr * Math.cos(a), rr * Math.sin(a), 0], u = [-Math.sin(a), Math.cos(a), 0];
        s.add(SNOW, quad(P, add(mid, [u[0] * w, u[1] * w, -.08 * r * 2]), add(mid, [u[0] * w, u[1] * w, .1 * r * 2]), add(mid, [-u[0] * w, -u[1] * w, .1 * r * 2]), add(mid, [-u[0] * w, -u[1] * w, -.08 * r * 2]), [Math.cos(a), Math.sin(a), 0]));
      }
      s.pour(out);
    }
    bow(out, P, 0, -r * .92, r * .34, r * .78, ribbon);
  }
  // Frozen drips under a horizontal edge from a to b (pose metres).
  function icicles(out, P, a, b, per = 6, long = .34, seed = 1) {
    const n = Math.max(2, Math.round(Math.hypot(...sub(b, a)) * per)), faces = [];
    for (let i = 0; i < n; i++) {
      const c = a.map((v, k) => lerp(v, b[k], (i + .25 + .5 * noise(i + seed * 31)) / n)), h = long * (.25 + .85 * noise(i * 3 + seed) ** 1.6), r = .018 + h * .07;
      for (let k = 0; k < 4; k++) {
        const u = k / 4 * TAU, w = (k + 1) / 4 * TAU, m = (u + w) / 2;
        faces.push(tri(P, [c[0] + r * Math.cos(u), c[1], c[2] + r * Math.sin(u)], [c[0] + r * Math.cos(w), c[1], c[2] + r * Math.sin(w)], [c[0], c[1] - h, c[2]], [Math.cos(m), -.05, Math.sin(m)]));
      }
    }
    put(out, ICE, .22, faces);
  }
  // A five-pointed star cut like a gem: each point has a bright and a deep facet. Two cross, so it reads all round.
  function star(out, P, x, y, z, R, thick = .24, glint = true) {
    const Q = pose(P, x, y, z, 0, 0, 0, R), s = sack();
    for (const ry of [0, Math.PI / 2]) {
      const S = pose(Q, 0, 0, 0, 0, ry), rim = i => { const a = Math.PI / 2 + i * TAU / 10, r = i % 2 ? .44 : 1; return [r * Math.cos(a), r * Math.sin(a), 0]; };
      for (let i = 0; i < 10; i++) for (const d of [-1, 1]) s.add((i + (d > 0 ? 0 : 1)) % 2 ? '#fff1bf' : '#f2bf4e', tri(S, rim(i), rim(i + 1), [0, 0, d * thick], [0, 0, d]));
    }
    s.pour(out, .88);
    if (glint) glints?.push([...at(P, [x, y, z]), R * 4.2, 0]);
  }
  // A wrapped box with a lid, satin ribbons 14 mm proud of the paper, and a real bow.
  function gift(out, P, x, y, z, w, h, d, ry, paper, ribbon, glow = 0) {
    const Q = pose(P, x, y, z, 0, ry), top = h * .24;
    slab(out, paper, glow * .25, Q, 0, -top / 2, 0, w, h - top, d);
    slab(out, paper, glow * .4, Q, 0, h / 2 - top / 2, 0, w * 1.08, top, d * 1.08);
    slab(out, ribbon, glow, Q, 0, .014, 0, w * .17, h, d * 1.08 + .028);
    slab(out, ribbon, glow, Q, 0, .014, 0, w * 1.08 + .028, h, d * .17);
    bow(out, pose(Q, 0, h / 2 + .05, 0, -.5), 0, 0, 0, Math.min(w, d) * .62, ribbon);
  }

  // ------------------------------------------------------------ the weeping spruce
  // Each bough is one drooping frond: a spine that falls and lifts again at its tip, needle fans to both
  // sides, a second row hanging below them, and snow along the ridge. Whorls turn by the golden angle.
  function bough(s, P, y, yaw, L, droop, seed, snow) {
    const c = Math.cos(yaw), n = Math.sin(yaw), N = 5;
    const place = (r, up, side) => [c * r - n * side, y + up, n * r + c * side];
    const reach = t => L * t * (1 - .07 * t * t), fall = t => L * (-droop * t ** 1.45 + .2 * droop * t ** 6 + .1 * t * (1 - t));
    const width = t => L * .3 * Math.sin(Math.PI * Math.min(1, .16 + .84 * t)) ** .7 + .02, up = [c * .35, 1, n * .35];
    for (let j = 0; j < N; j++) {
      const t0 = j / N, t1 = (j + 1) / N, tm = Math.min(1, t0 + .32), w = width(tm - .06) * (.88 + .26 * noise(seed + j)), tone = j < 1 ? DEEP : j < 4 ? PINE : FROND;
      const a = place(reach(t0), fall(t0), 0), b = place(reach(t1), fall(t1), 0);
      for (const d of [-1, 1]) {
        const tip = place(reach(tm) + w * .42, fall(tm) - w * .5, d * w), inner = place(reach(tm), fall(tm) - w * .2, d * w * .45);
        const out = [-n * d * .5 + c * .2, .8, c * d * .5 + n * .2];
        s.add(tone, tri(P, a, b, tip, out));
        s.add(j < 3 ? DEEP : PINE, tri(P, inner, tip, place(reach(tm) + w * .5, fall(tm) - w * 1.12, d * w * .72), [-n * d + c * .5, -.1, c * d + n * .5]));
        if (snow && j > 0 && noise(seed * 3 + j) > .16) {
          const k = snow * (.5 + .16 * noise(seed + j * 5)), lift = .022 + L * .008;
          const edge = (t, ww) => place(reach(t) + ww * .15, fall(t) - ww * .2 + lift * .6, d * ww * k);
          s.add(SNOW, quad(P, place(reach(t0), fall(t0) + lift * 1.7, 0), place(reach(t1), fall(t1) + lift * 1.7, 0), edge(Math.min(1, t1), j === N - 1 ? .03 : w), edge(t0 + .06, w * .82), up));
        }
      }
    }
    return { tip: place(reach(.97), fall(.97), 0), mid: place(reach(.6), fall(.6) + .05, width(.5) * .4), end: reach(1) };
  }
  // y0 .. y1: lowest and highest whorl; R: the lowest boughs' reach.
  function spruce(out, P, { y0, y1, R, whorls, per, snow, bulbs, balls, hues = [CRIMSON, GOLD, RUBY, SNOW] }) {
    const s = sack(), span = y1 - y0;
    tube(out, WOOD, 0, P, line(t => [0, lerp(-.05, y0 + span * .3, t), 0], 3), [R * .1, R * .085, R * .07, R * .05], 8);
    // A dark heart, so that no sky shows between the fronds.
    lathe(out, DEEP, 0, P, [[0, y0 - R * .1], [R * .42, y0 - R * .16], [R * .3, y0 + span * .36], [R * .13, y0 + span * .72], [0, y1 + R * .1]], 9);
    let seed = 0;
    for (let k = 0; k < whorls; k++) {
      const u = k / (whorls - 1), y = lerp(y0, y1, u ** .94), L = R * ((1 - u) ** .82 * .94 + .1), n = Math.max(5, Math.round(per * (.3 + .7 * L / R)));
      for (let i = 0; i < n; i++) {
        seed++;
        const yaw = (i + .24 * (noise(seed) - .5)) / n * TAU + k * 2.4, long = L * (.9 + .16 * noise(seed + 400));
        const b = bough(s, P, y + (noise(seed + 90) - .5) * .1 * R / 3, yaw, long, lerp(.56, .02, u ** 1.5), seed, snow);
        if (seed % 2 || u > .6) bulb(out, P, b.tip[0], b.tip[1] + bulbs * 1.3, b.tip[2], bulbs, FAIRY);
        if (seed % 3 === 0) bulb(out, P, ...b.mid, bulbs * .9, FAIRY);
        if (i % 3 === k % 3 && u < .93) {
          const r = balls * (.8 + .45 * noise(seed + 7)) * (1 - .35 * u), hue = hues[(k + i) % hues.length];
          const [x, yy, z] = [b.tip[0] * .97, b.tip[1] - r * 1.45, b.tip[2] * .97];
          ball(out, hue, hue === RUBY ? .75 : hue === GOLD ? .16 : .06, P, x, yy, z, r, 8);
          lathe(out, GOLD, .2, pose(P, x, yy + r * .92, z), [[r * .3, 0], [r * .3, r * .3], [0, r * .34]], 6);
          if (hue === RUBY) glints?.push([...at(P, [x, yy, z]), r * 5, 1]);
        }
      }
    }
    s.pour(out);
  }

  // ------------------------------------------------------------ figures (front = +z, feet at 0)
  // One sculpted deer, shoulder height 1.1: lofted trunk and neck, jointed legs, branching antlers.
  function reindeer(out, P, { body, glow = 0, antler = null, antlerGlow = 0, hoof = body, gait = null, step = 0, lights = false, collar = true }) {
    const legs = (x, z, hip, knee, hock, hoofZ, phase, r) => {
      // Joints from the hip down; a stride swings the leg and folds it as it comes forward.
      const swing = gait === null ? phase === step ? .55 : 0 : Math.sin(gait + phase * 1.7) * .8, fold = gait === null ? phase === step ? 1.1 : 0 : Math.max(0, Math.cos(gait + phase * 1.7)) * 1.1;
      const top = [x, 1.0, z], spin = (p, o, a) => { const y = p[1] - o[1], zz = p[2] - o[2]; return [p[0], o[1] + y * Math.cos(a) - zz * Math.sin(a), o[2] + y * Math.sin(a) + zz * Math.cos(a)]; };
      let k = [x, .62, knee], h = [x, .34, hock], f = [x, .07, hoofZ], g = [x, 0, hoofZ + .03];
      [k, h, f, g] = [k, h, f, g].map(p => spin(p, top, -swing));
      [h, f, g] = [h, f, g].map(p => spin(p, k, fold));
      tube(out, body, glow, P, curve([top, k, h, f], 2), (i, u) => lerp(r, .03, Math.min(1, u * 1.45)), 7);
      tube(out, hoof, glow, P, [f, g], [.034, .046], 6);
    };
    tube(out, body, glow, P, curve([[0, 1.0, -.62], [0, 1.06, -.46], [0, 1.03, -.12], [0, 1.0, .2], [0, 1.06, .46], [0, 1.1, .6]], 2),
      [[.05, .06], [.13, .16], [.175, .215], [.185, .22], [.175, .205], [.18, .21], [.185, .235], [.185, .25], [.165, .23], [.13, .18], [.06, .08]], 10);
    tube(out, body, glow, P, curve([[0, 1.08, .42], [0, 1.3, .6], [0, 1.52, .68], [0, 1.68, .74]], 2), [[.15, .2], [.13, .17], [.105, .14], [.092, .12], [.085, .105], [.08, .1], [.082, .1]], 8);
    tube(out, body, glow, P, [[0, 1.7, .64], [0, 1.72, .74], [0, 1.69, .87], [0, 1.64, 1.0], [0, 1.615, 1.08], [0, 1.61, 1.115]], [[.05, .05], [.098, .105], [.085, .09], [.058, .06], [.05, .05], [.02, .02]], 8);
    tube(out, body, glow, P, [[0, 1.09, -.58], [0, 1.18, -.68], [0, 1.15, -.77]], [.05, .06, .012], 6);
    for (const s of [-1, 1]) {
      tube(out, body, glow, P, [[s * .07, 1.77, .7], [s * .17, 1.8, .66], [s * .26, 1.78, .62]], [[.03, .03], [.026, .052], [.008, .01]], 5);
      ball(out, COAL, .1, P, s * .082, 1.735, .82, .018, 5);
      legs(s * .1, .4, .1, .41, .38, .4, s > 0 ? 1 : 0, .1);
      legs(s * .11, -.44, .12, -.38, -.54, -.5, s > 0 ? 2.2 : 3.1, .135);
      if (!antler) continue;
      const beam = curve([[s * .05, 1.78, .7], [s * .17, 1.95, .58], [s * .33, 2.18, .56], [s * .36, 2.42, .68], [s * .27, 2.58, .82]], 3);
      tube(out, antler, antlerGlow, P, beam, (i, u) => lerp(.032, .011, u), 6);
      for (const [i, tip] of [[3, [s * .13, 2.06, .86]], [6, [s * .5, 2.42, .42]], [8, [s * .54, 2.56, .66]], [10, [s * .3, 2.7, .62]]])
        tube(out, antler, antlerGlow, P, [beam[i], beam[i].map((v, k) => lerp(v, tip[k], .55) + (k === 1 ? -.02 : 0)), tip], [.02, .017, .006], 5);
      if (lights) for (const q of [beam[12], [s * .13, 2.06, .86], [s * .5, 2.42, .42], [s * .54, 2.56, .66]]) bulb(out, P, ...q, .035);
    }
    if (collar) {
      tube(out, CRIMSON, .05, P, line(t => { const a = t * TAU; return [.135 * Math.cos(a), 1.34 + .075 * Math.sin(a), .605 + .11 * Math.sin(a)]; }, 14), .032, 5, true);
      ball(out, GOLD, .3, P, 0, 1.22, .77, .05, 7);
    }
    if (lights) {                                                   // a thread of light spun round the body
      for (let i = 0; i < 26; i++) {
        const u = i / 25, a = u * TAU * 4.4, z = lerp(-.52, .52, u), r = .2 + .03 * Math.sin(u * Math.PI);
        bulb(out, P, r * .88 * Math.cos(a), 1.04 + r * 1.08 * Math.sin(a), z, .026, FAIRY, .15);
      }
      for (let i = 0; i < 7; i++) { const a = i * 2.2, y = 1.28 + i * .06; bulb(out, P, .11 * Math.cos(a), y, .58 + (y - 1.28) * .3 + .12 * Math.sin(a), .024, FAIRY, .14); }
    }
  }
  function snowman(out, x, z, look) {
    const P = pose(ROOT, x, GROUND_Y, z, 0, Math.atan2(-x, 28 - z));
    lathe(out, SHADE, 0, P, [[.78, 0], [.6, .1], [.3, .15]], 14);
    ball(out, SNOW, 0, P, 0, .47, 0, .5, 14, .9);
    ball(out, SNOW, 0, P, 0, 1.12, 0, .36, 14, .94);
    ball(out, SNOW, 0, P, 0, 1.6, 0, .26, 14);
    for (const s of [-1, 1]) {
      ball(out, COAL, .1, P, s * .09, 1.66, .235, .032, 6);
      ball(out, '#f7b5b5', .1, P, s * .15, 1.575, .2, .035, 6, .7);
      const arm = curve([[s * .3, 1.2, .02], [s * .52, 1.3, .1], [s * .76, look ? 1.62 : 1.18, .16]], 3);
      tube(out, WOOD, 0, P, arm, (i, u) => lerp(.03, .014, u), 5);
      for (const [dx, dy] of [[.1, .1], [.13, -.02], [.0, .14]]) tube(out, WOOD, 0, P, [arm[5], add(arm[5], [s * dx, dy, .04])], [.014, .006], 4);
      ball(out, look ? CRIMSON : PINE, .06, P, ...arm[6], .075, 7);              // mittens
    }
    for (let i = 0; i < 7; i++) { const a = (i - 3) * .23; ball(out, COAL, .1, P, .13 * Math.sin(a) * 1.1, 1.535 - .03 * Math.cos(a * 1.4) , .245 * Math.cos(a * .6), .015, 5); }
    lathe(out, CARROT, .1, pose(P, 0, 1.6, .24, Math.PI / 2 - .08), [[0, -.02], [.045, 0], [.03, .14], [0, .3]], 8);
    for (const y of [1.0, 1.14, 1.27]) ball(out, COAL, .1, P, 0, y, .345 - Math.abs(y - 1.12) * .22, .032, 6);
    scarf(out, P, look ? CRIMSON : PINE, GOLD, 1.4, .27, .27, .33);
    const hat = pose(P, .02, 1.79, -.01, -.06, 0, look ? -.14 : .12);
    lathe(out, look ? COAL : WINE, 0, hat, [[0, 0], [.33, -.012], [.345, .01], [.33, .03], [.2, .032], [.19, .2], [.215, .38], [0, .39]], 14);
    lathe(out, look ? CRIMSON : GOLD, .06, hat, [[.204, .04], [.21, .045], [.206, .12], [.198, .125]], 14);
    ball(out, RUBY, .6, hat, .09, .09, .19, .028, 6);
    for (const s of [-1, 1]) tube(out, PINE, 0, hat, [[.09, .09, .2], [.09 + s * .06, .12, .2], [.09 + s * .13, .1, .18]], [[.01, .01], [.012, .035], [.004, .006]], 5);
    ball(out, SNOW, 0, hat, 0, .385, 0, .2, 10, .22);
  }
  // A knitted scarf round a neck: a soft ring with ribs, one loose end in front.
  function scarf(out, P, color, stripe, y, rx, rz, hang) {
    tube(out, [color, color, stripe], .05, P, line(t => { const a = t * TAU + 1.2; return [rx * 1.12 * Math.cos(a), y + .012 * Math.sin(a * 2), rz * 1.12 * Math.sin(a)]; }, 24), [[.055, .068]].concat(Array(24).fill([.055, .068])), 7, true);
    const z = rz * 1.12 + .05, x = rx * .42;
    tube(out, [color, stripe, color], .05, P, line(t => [x + .05 * t + .015 * Math.sin(t * 7), y - .02 - hang * t, z + .035 * Math.sin(t * 3)], 6), [[.05, .05], [.075, .034], [.082, .03], [.085, .028], [.085, .028], [.088, .028], [.088, .024]], 6);
    for (let i = 0; i < 4; i++) slab(out, stripe, .05, P, x + .0 + i * .034, y - .05 - hang, z + .006, .016, .07, .016);
  }
  const drift = (out, x, z, r, h) => {                    // a low heap of snow on the lawn
    const P = pose(ROOT, x, GROUND_Y, z, 0, x);
    lathe(out, SNOW, 0, P, [[r, 0], [r * .88, h * .34], [r * .62, h * .74], [r * .3, h * .96], [0, h]], 14, 1, .74);
  };
  // Snow on a pitched roof: a thick blanket each side of the ridge, a rolled lip and icicles at the eaves.
  function roofSnow(out, { x, z, top, half, rise, long, alongX, drip = true }) {
    const R = pose(ROOT, x, top, z, 0, alongX ? 0 : Math.PI / 2), pitch = Math.atan2(rise, half), L = long / 2, n = Math.max(4, Math.round(long / .55)), s = sack();
    const sn = Math.sin(pitch), cs = Math.cos(pitch), spot = (d, f, u, lift) => [u, rise * (1 - f) + lift * cs, d * (f * half + lift * sn)];
    for (const d of [-1, 1]) {
      for (let i = 0; i < n; i++) {
        const [u0, u1] = [lerp(-L, L, i / n), lerp(-L, L, (i + 1) / n)], wave = k => .97 + .06 * noise(k + (d + 2) * 40 + long);
        const rows = [[0, .13], [.45, .15], [.85, .13], [1, .05]];
        for (let k = 0; k + 1 < rows.length; k++) {
          const [f0, l0] = rows[k], [f1, l1] = rows[k + 1], e = k === 2;
          s.add(SNOW, quad(R, spot(d, f0, u0, l0), spot(d, f0, u1, l0), spot(d, e ? wave(i + 1) : f1, u1, l1), spot(d, e ? wave(i) : f1, u0, l1), [0, cs, d * sn]));
        }
        s.add(SHADE, quad(R, spot(d, wave(i), u0, .05), spot(d, wave(i + 1), u1, .05), spot(d, wave(i + 1), u1, .014), spot(d, wave(i), u0, .014), [0, -.2, d]));
      }
      for (const e of [-1, 1]) s.add(SNOW, quad(R, spot(d, 0, e * L, .13), spot(d, .45, e * L, .15), spot(d, 1, e * L, .014), spot(d, 0, e * L, .014), [e, 0, 0]));
      if (drip) icicles(out, R, spot(d, .985, -L + .08, -.02), spot(d, .985, L - .08, -.02), 5, .4, d + 5);
    }
    s.pour(out);
  }

  // ------------------------------------------------------------ the town
  function treeItems() {
    const out = [], base = pose(ROOT, TREE.x, GROUND_Y, TREE.z);
    spruce(out, base, { y0: 2.55, y1: 10.35, R: 3.0, whorls: 25, per: 19, snow: 1, bulbs: .06, balls: .15 });
    star(out, base, 0, 11.35, 0, .72);
    tube(out, GOLD, .3, base, [[0, 10.3, 0], [0, 10.85, 0]], [.05, .02], 6);
    // Its feet: a snow bank in a gilded ring, a velvet skirt, and the presents.
    lathe(out, SNOW, 0, base, [[2.24, .0], [2.2, .16], [2.0, .27], [1.5, .34], [.9, .42], [.3, .46]], 28);
    tube(out, GOLD, .16, base, line(t => [2.24 * Math.cos(t * TAU), .1, 2.24 * Math.sin(t * TAU)], 40), .05, 6, true);
    lathe(out, CRIMSON, 0, base, [[1.32, .402], [1.0, .5], [.5, .66], [.24, .86]], 24);
    for (let i = 0; i < 24; i++) ball(out, GOLD, .2, base, 1.33 * Math.cos(i / 24 * TAU), .42, 1.33 * Math.sin(i / 24 * TAU), .035, 5);
    [[.2, 1.6, .56, .46, .56, CRIMSON, GOLD], [.62, 1.72, .36, .62, .36, NIGHT, FAIRY], [1.12, 1.62, .5, .34, .44, CREAM, CRIMSON],
      [1.75, 1.66, .42, .5, .42, PINE, GOLD], [2.35, 1.7, .52, .36, .5, GOLD, CRIMSON], [2.95, 1.62, .36, .56, .36, WINE, CREAM],
      [3.45, 1.7, .56, .4, .46, NIGHT, GOLD], [4.0, 1.62, .4, .46, .4, CREAM, PINE], [4.55, 1.7, .5, .5, .5, CRIMSON, CREAM],
      [5.1, 1.62, .38, .34, .38, PINE, CRIMSON], [5.6, 1.7, .46, .58, .4, GOLD, WINE]]
      .forEach(([a, r, w, h, d, paper, ribbon]) => gift(out, base, r * Math.sin(a), .33 + h / 2, r * Math.cos(a), w, h, d, a * 1.7, paper, ribbon));
    // Strands of light from the crown to the six lamps of the promenade: a tent over the whole axis.
    LAMPS.forEach(([x, z], k) => {
      const far = k < 2, a = [x * .16, GROUND_Y + (far ? 9.4 : 8.3), TREE.z + (z - TREE.z) * (far ? .05 : .16)], b = [x, GROUND_Y + 3.3, z], sag = far ? 2.1 : .55;
      const wire = line(t => [lerp(a[0], b[0], t), lerp(a[1], b[1], t) - sag * 4 * t * (1 - t) * .5, lerp(a[2], b[2], t)], far ? 26 : 12);
      tube(out, DEEP, 0, ROOT, wire, .011, 3);
      const n = far ? 46 : 18;
      for (let i = 1; i < n; i++) {
        const u = i / n * (wire.length - 1), j = Math.min(wire.length - 2, Math.floor(u)), p = wire[j].map((v, q) => lerp(v, wire[j + 1][q], u - j));
        bulb(out, ROOT, p[0], p[1] - .06, p[2], .055, FAIRY, .34);
      }
    });
    return out;
  }
  function courtItems() {
    const out = [], G = GROUND_Y;
    // The welcome arch: fir over a wooden bow, berries, lights and a star; the tree stands framed in it.
    {
      const h = ARCH.half, P = pose(ROOT, 0, G, ARCH.z);
      const path = [...line(t => [-h, 2.5 * t, 0], 8).slice(0, -1), ...line(t => [-h * Math.cos(t * Math.PI), 2.5 + 1.42 * Math.sin(t * Math.PI), 0], 24), ...line(t => [h, 2.5 * (1 - t), 0], 8).slice(1)];
      tube(out, WOOD, 0, P, path, .07, 6);
      fir(out, P, path.slice(2, -2), .22, { step: .075, sides: 11, lights: 4, size: .046, berries: 6 });
      for (const s of [-1, 1]) {
        lathe(out, SNOW, 0, pose(P, s * h, 0, 0), [[.42, 0], [.34, .14], [.16, .24], [0, .26]], 12);
        // Two candy canes lean against each foot.
        for (const [dx, lean, tall] of [[.36, .1, 1.5], [.56, .22, 1.15]]) {
          const cane = pose(P, s * (h + dx), .04, .12, 0, s > 0 ? 0 : Math.PI, lean);
          tube(out, [SNOW, CRIMSON], .06, cane, [...line(t => [0, tall * t, 0], 9).slice(0, -1), ...line(t => [.16 - .16 * Math.cos(t * 3.5), tall + .16 * Math.sin(t * 3.5), 0], 7)], .05, 7);
        }
        bow(out, P, s * h, 1.75, .26, .6);
        bow(out, pose(P, 0, 0, 0, 0, Math.PI), s * h, 1.75, .26, .6);
        // Lanterns hang inside the shoulders.
        const L = pose(P, s * 1.75, 2.72, 0);
        tube(out, GOLD, .1, L, [[0, .62, 0], [0, .3, 0]], .012, 4);
        lathe(out, GOLD, .12, L, [[0, .32], [.03, .3], [.15, .18], [.15, .16], [0, .16]].reverse(), 6);
        lathe(out, FAIRY, .95, L, [[.1, -.12], [.115, .02], [.1, .16]], 6);
        lathe(out, GOLD, .12, L, [[0, -.17], [.13, -.16], [.13, -.12], [0, -.12]], 6);
        glints?.push([s * 1.75, G + 2.74, ARCH.z, 1.5, 0]);
      }
      star(out, P, 0, 4.36, 0, .34);
      const s = sack();                                             // snow along the crown
      for (let i = 0; i < 20; i++) {
        const a = lerp(.5, Math.PI - .5, i / 20), b = lerp(.5, Math.PI - .5, (i + 1) / 20), q = (t, z, r) => [-(h + r) * Math.cos(t), 2.5 + (1.42 + r) * Math.sin(t), z], m = (a + b) / 2;
        for (const d of [-1, 1]) s.add(SNOW, quad(P, q(a, 0, .27), q(b, 0, .27), q(b, d * .13, .2), q(a, d * .13, .2), [-Math.cos(m), Math.sin(m), d * .4]));
      }
      s.pour(out);
    }
    // The wishing snowflake, inlaid in the plaza: six crystal arms of light under everyone's feet.
    {
      const s = sack(), gold = sack(), y = G + .072, flat = (bag, color, a, b, w) => {
        const d = unit(sub(b, a)), n = [d[2] * w / 2, 0, -d[0] * w / 2];
        bag.add(color, quad(ROOT, add(a, n), add(a, n, -1), add(b, n, -1), add(b, n), [0, 1, 0]));
      };
      for (let i = 0; i < 6; i++) {
        const a = i / 6 * TAU, dir = [Math.sin(a), Math.cos(a)], p = (r, side = 0) => [PLAZA.x + dir[0] * r + dir[1] * side, y, PLAZA.z + dir[1] * r - dir[0] * side];
        flat(s, ICE, p(.62), p(3.35), .085);
        for (const [r, l] of [[1.25, .5], [1.95, .72], [2.65, .46]]) for (const d of [-1, 1]) flat(s, ICE, p(r + .06, d * .06), p(r + l * .72, d * l * .72), .06);
        for (const d of [-1, 1]) flat(s, ICE, p(.56, d * .3), p(.98, 0), .05);
        gold.add(GOLD, quad(ROOT, p(3.42), p(3.6, .11), p(3.78), p(3.6, -.11), [0, 1, 0]));
        glints?.push([...p(3.35), .5, 2], [...p(1.95), .36, 2]);
      }
      for (let i = 0; i < 36; i++) {                                 // a hexagon heart and a thin outer ring
        const a = i / 36 * TAU, b = (i + .82) / 36 * TAU, q = (t, r) => [PLAZA.x + r * Math.sin(t), y, PLAZA.z + r * Math.cos(t)];
        gold.add(GOLD, quad(ROOT, q(a, 3.9), q(a, 3.96), q(b, 3.96), q(b, 3.9), [0, 1, 0]));
        if (i % 6 === 0) flat(s, ICE, q(a, .5), q(a + TAU / 6, .5), .07);
      }
      s.pour(out, .8);
      gold.pour(out, .5);
    }
    // The wishing bell on its carved post.
    {
      const P = pose(ROOT, BELL.x, G, BELL.z, 0, -.7);
      lathe(out, SNOW, 0, P, [[.42, 0], [.32, .12], [.12, .2], [0, .21]], 12);
      tube(out, [SNOW, CRIMSON], .05, P, [...line(t => [0, .1 + 1.9 * t, 0], 12).slice(0, -1), ...line(t => [.3 - .3 * Math.cos(t * Math.PI), 2.0 + .3 * Math.sin(t * Math.PI), 0], 9)], .065, 8);
      const B = pose(P, .6, 1.42, 0);
      tube(out, GOLD, .2, B, [[0, .58, 0], [0, .34, 0]], .014, 4);
      lathe(out, GOLD, .3, B, [[0, -.02], [.19, -.02], [.24, .02], [.2, .06], [.155, .14], [.14, .26], [.09, .35], [0, .38]], 14);
      ball(out, FAIRY, .9, B, 0, -.05, 0, .05, 7);
      glints?.push([...at(B, [0, 0, 0]), 1.1, 0]);
      bow(out, B, 0, .4, .1, .4);
      fir(out, P, line(t => [.11 * Math.cos(t * TAU * 2.5), .5 + 1.3 * t, .11 * Math.sin(t * TAU * 2.5)], 30), .065, { lights: 4, size: .032 });
    }
    DEER.forEach(([x, z, yaw, size, antlers], i) => {
      const P = pose(ROOT, x, G + .06, z, 0, yaw, 0, size);
      lathe(out, SNOW, 0, pose(ROOT, x, G, z), [[.95 * size, 0], [.8 * size, .06], [.3 * size, .075], [0, .076]], 16);
      reindeer(out, P, { body: CHAMPAGNE, glow: .4, hoof: GOLD, antler: antlers ? CREAM : null, antlerGlow: .8, step: i % 2, lights: true });
    });
    SNOWMEN.forEach(([x, z], i) => snowman(out, x, z, i === 0));
    // Ice lanterns in the plaza's quiet corners.
    for (const [x, z] of [[3.95, 35.3], [-3.95, 35.1], [-4.35, 31.1]]) {
      const P = pose(ROOT, x, G, z);
      lathe(out, SNOW, 0, P, [[.28, 0], [.2, .07], [0, .09]], 10);
      lathe(out, ICE, .55, P, [[.15, .07], [.17, .2], [.15, .42], [.1, .42], [.09, .3]], 8);
      ball(out, FAIRY, 1, P, 0, .3, 0, .06, 6, 1.5);
      glints?.push([x, G + .32, z, 1.0, 0]);
    }
    return out;
  }
  // The cocoa and gingerbread stall (front = +z): striped awning under snow, a full counter, warm inside.
  function stallItems() {
    const out = [], P = pose(ROOT, STALL.x, GROUND_Y, STALL.z, 0, STALL.yaw);
    lathe(out, SNOW, 0, P, [[2.1, 0], [1.9, .05], [0, .07]], 22, 1, .78);
    slab(out, OAK, 0, P, 0, .1, 0, 2.7, .1, 1.7);
    for (const s of [-1, 1]) for (const z of [-.74, .74]) {
      tube(out, OAK, 0, P, [[s * 1.24, .12, z], [s * 1.24, 2.34, z]], .055, 7);
      for (const y of [.95, 2.1]) lathe(out, GOLD, .14, pose(P, s * 1.24, y, z), [[.056, 0], [.08, .02], [.08, .05], [.056, .07]], 8);
    }
    // Back wall of boards with a lit shelf, side rails, and the counter with an icing edge.
    for (let i = 0; i < 9; i++) slab(out, i % 2 ? OAK : WOOD, 0, P, -1.1 + i * .275, 1.2, -.77, .262, 2.1, .05);
    slab(out, OAK, 0, P, 0, 1.52, -.62, 2.3, .05, .26);
    for (let i = 0; i < 7; i++) lathe(out, [CRIMSON, CREAM, PINE, GOLD][i % 4], .06, pose(P, -.96 + i * .32, 1.545, -.62), [[0, 0], [.075, 0], [.085, .1], [.07, .18], [.05, .2], [.05, .23], [0, .23]], 8);
    slab(out, WOOD, 0, P, 0, .56, .66, 2.5, .84, .12);
    for (let i = 0; i < 6; i++) slab(out, GINGER, 0, P, -1.03 + i * .412, .54, .735, .36, .7, .03);
    slab(out, OAK, 0, P, 0, 1.02, .56, 2.66, .07, .52);
    const icing = sack();
    for (let i = 0; i < 20; i++) {
      const x = -1.31 + i * .131, drop = .07 + .06 * noise(i * 5);
      icing.add(SNOW, quad(P, [x, 1.052, .834], [x + .131, 1.052, .834], [x + .105, 1.0 - drop, .834], [x + .026, 1.0 - drop, .834], [0, 0, 1]));
    }
    icing.pour(out, .1);
    // Goods: a gingerbread house, cocoa mugs with marshmallows, a copper urn, gingerbread friends, a cane jar.
    {
      const H = pose(P, -.78, 1.056, .5, 0, .3), roof = sack();
      slab(out, GINGER, 0, H, 0, .15, 0, .4, .3, .32);
      for (const e of [-1, 1]) roof.add(GINGER, tri(H, [e * .2, .3, -.16], [e * .2, .3, .16], [e * .2, .5, 0], [e, 0, 0]));
      for (const d of [-1, 1]) roof.add(SNOW, quad(H, [-.25, .27, d * .215], [.25, .27, d * .215], [.25, .525, 0], [-.25, .525, 0], [0, .6, d]));
      roof.pour(out, .06);
      slab(out, FAIRY, 1, H, -.1, .17, .165, .09, .1, .012);
      slab(out, WINE, .1, H, .07, .11, .166, .1, .2, .014);
      for (let i = 0; i < 5; i++) ball(out, [CRIMSON, PINE, GOLD][i % 3], .2, H, -.2 + i * .1, .545, 0, .026, 5);
      slab(out, GINGER, 0, H, .13, .5, -.05, .06, .16, .06);
      glints?.push([...at(H, [-.1, .17, .2]), .4, 0]);
    }
    for (const [x, z, c] of [[-.3, .66, CRIMSON], [-.12, .52, CREAM], [.06, .68, PINE]]) {
      const M = pose(P, x, 1.056, z);
      lathe(out, c, .06, M, [[0, 0], [.055, 0], [.065, .02], [.062, .13], [.052, .13], [.05, .105], [0, .105]], 9);
      tube(out, c, .06, M, line(t => { const a = -1.3 + t * 2.6; return [.06 + .035 * Math.cos(a), .068 + .04 * Math.sin(a), 0]; }, 5), .011, 4);
      for (const [dx, dz] of [[.018, .01], [-.02, -.012]]) slab(out, SNOW, .2, M, dx, .118, dz, .026, .026, .026, .3, dx * 60);
    }
    {
      const U = pose(P, .5, 1.056, .5);
      lathe(out, '#b8693d', .16, U, [[0, 0], [.12, 0], [.13, .03], [.09, .05], [.17, .14], [.185, .28], [.16, .4], [.17, .42], [.1, .5], [0, .53]], 12);
      ball(out, GOLD, .3, U, 0, .56, 0, .035, 6);
      tube(out, GOLD, .2, U, [[0, .16, .17], [0, .17, .25], [0, .12, .27]], .016, 5);
    }
    for (let i = 0; i < 3; i++) {                                    // gingerbread friends leaning in a row
      const M = pose(P, .84 + i * .15, 1.07, .62 - i * .06, -.25, -.1 + i * .1);
      ball(out, GINGER, .04, M, 0, .2, 0, .052, 7);
      tube(out, GINGER, .04, M, [[0, .16, 0], [0, .06, 0]], [[.05, .022], [.045, .022]], 6);
      for (const s of [-1, 1]) { tube(out, GINGER, .04, M, [[0, .13, 0], [s * .09, .12, 0]], .02, 5); tube(out, GINGER, .04, M, [[s * .02, .08, 0], [s * .045, -.01, 0]], .023, 5); ball(out, SNOW, .2, M, s * .018, .21, .05, .009, 4); }
      ball(out, CRIMSON, .2, M, 0, .11, .024, .012, 4);
    }
    // The awning: seven stripes each side of the ridge with scalloped hems, then the snow.
    const cloth = sack(), W = 1.52, D = 1.12, R = 2.98, E = 2.38;
    for (let i = 0; i < 14; i++) {
      const x0 = lerp(-W, W, i / 14), x1 = lerp(-W, W, (i + 1) / 14), c = i % 2 ? CREAM : CRIMSON;
      for (const d of [-1, 1]) {
        cloth.add(c, quad(P, [x0, R, 0], [x1, R, 0], [x1, E, d * D], [x0, E, d * D], [0, 1, d * .5]));
        for (let k = 0; k < 4; k++) { const a = k / 4 * Math.PI, b = (k + 1) / 4 * Math.PI, m = (x0 + x1) / 2, r = (x1 - x0) / 2, q = t => [m - r * Math.cos(t), E - .02 - .15 * Math.sin(t), d * D]; cloth.add(c, tri(P, q(a), q(b), [m, E, d * D], [0, 0, d])); }
      }
    }
    for (const e of [-1, 1]) cloth.add(CRIMSON, tri(P, [e * W, E, -D], [e * W, E, D], [e * W, R, 0], [e, 0, 0]));
    cloth.pour(out, .1);
    const snow = sack();
    for (const d of [-1, 1]) for (let i = 0; i < 12; i++) {
      const u = k => lerp(-W - .04, W + .04, k / 12), hem = k => .62 + .22 * noise(k + d * 9 + 20), q = (k, f, l) => [u(k), lerp(R, E, f) + l, d * D * f];
      snow.add(SNOW, quad(P, q(i, 0, .13), q(i + 1, 0, .13), q(i + 1, hem(i + 1) * .7, .12), q(i, hem(i) * .7, .12), [0, 1, d * .4]));
      snow.add(SNOW, quad(P, q(i, hem(i) * .7, .12), q(i + 1, hem(i + 1) * .7, .12), q(i + 1, hem(i + 1), .02), q(i, hem(i), .02), [0, .7, d]));
    }
    snow.pour(out);
    icicles(out, P, [-W + .1, E - .03, D - .03], [W - .1, E - .03, D - .03], 4, .2, 9);
    fir(out, P, line(t => [lerp(-1.3, 1.3, t), 2.26 - .1 * Math.abs(Math.sin(t * Math.PI * 3)), D + .02], 30), .085, { lights: 3, size: .04, berries: 5 });
    wreath(out, pose(P, 0, 2.62, D * .62 + .14, -.35), .22);
    for (const s of [-1, 1]) {
      const L = pose(P, s * .85, 1.98, .72);
      tube(out, GOLD, .1, L, [[0, .3, 0], [0, .12, 0]], .01, 4);
      ball(out, FAIRY, .95, L, 0, 0, 0, .1, 9);
      glints?.push([...at(L, [0, 0, 0]), 1.5, 0]);
    }
    return out;
  }
  function streetItems() {
    const out = [], G = GROUND_Y;
    // Lamp posts in fir and velvet, each with a cap of snow.
    LAMPS.forEach(([x, z], k) => {
      const P = pose(ROOT, x, G, z);
      fir(out, P, line(t => [.13 * Math.cos(t * TAU * 3 + k), .5 + 1.75 * t, .13 * Math.sin(t * TAU * 3 + k)], 40), .09, { step: .085, lights: 4, size: .036, berries: 6 });
      for (const ry of [0, Math.PI]) bow(out, pose(P, 0, 2.28, 0, 0, ry), 0, 0, .15, .44);
      lathe(out, SNOW, 0, P, [[.24, 3.14], [.2, 3.21], [.09, 3.26], [0, 3.27]], 10);
      lathe(out, SNOW, 0, P, [[.34, 0], [.25, .09], [.12, .13]], 12);
    });
    // Every venue board: a swag, a wreath, a line of snow above and ice below.
    for (const [x, y, z, w, h, dir] of SIGNS) {
      const P = pose(ROOT, x, G + y, z, 0, dir * Math.PI / 2), hw = w / 2 + .08, top = h / 2 + .11;
      fir(out, pose(P, 0, 0, .1), [...line(t => [-hw - .05, top - .7 * (1 - t), 0], 6).slice(0, -1), ...line(t => [lerp(-hw, hw, t), top + .02 - .06 * Math.sin(t * Math.PI), 0], 14), ...line(t => [hw + .05, top - .7 * t, 0], 6).slice(1)],
        .1, { step: .095, lights: 3, size: .042, berries: 5 });
      wreath(out, pose(P, 0, top + .16, .24), .24);
      lathe(out, SNOW, 0, pose(P, 0, top + .1, .06), [[1, 0], [.8, .06], [0, .085]], 12, hw * .98, .13);
      icicles(out, P, [-hw + .1, -h / 2 - .07, .03], [hw - .1, -h / 2 - .07, .03], 7, .26, x);
    }
    // The bakery and the music cottage by the windmill, snowed in.
    const town = typeof houseTown !== 'undefined' ? houseTown : null;
    const shop = town?.BAKERY || { x: 11.2, z: 52, w: 5, d: 3.8 }, home = town?.COTTAGES?.[0] || { x: -11.2, z: 52, w: 4.2, d: 3.6 };
    roofSnow(out, { x: shop.x, z: shop.z, top: G + 2.85, half: (shop.w + .6) / 2, rise: 1.5, long: shop.d + .5, alongX: false });
    roofSnow(out, { x: home.x, z: home.z, top: G + 2.65, half: (home.d + .5) / 2, rise: 1.4, long: home.w + .6, alongX: true });
    wreath(out, pose(ROOT, home.x + home.w / 2 + .15, G + 1.55, home.z - .7, 0, Math.PI / 2), .19);
    wreath(out, pose(ROOT, shop.x - shop.w / 2 - .15, G + 1.5, shop.z + 1.1, 0, -Math.PI / 2), .2);
    // The manor's own front: garland and lights on the balcony, the storey line and the eaves.
    const F = 21.42;
    fir(out, ROOT, line(t => { const a = lerp(.08, Math.PI - .08, t); return [1.82 * Math.cos(a), 3.25 + 1.82 * Math.sin(a), F]; }, 24), .15, { step: .12, sides: 6, lights: 2, size: .05, berries: 4 });
    fir(out, ROOT, line(t => [lerp(-2.28, 2.28, t), 6.32 - .26 * Math.abs(Math.sin(t * Math.PI * 4)), 22.4], 40), .12, { lights: 3, size: .048, berries: 5 });
    for (let i = 0; i <= 4; i++) bow(out, ROOT, lerp(-2.28, 2.28, i / 4), 6.34, 22.5, .34);
    for (const s of [-1, 1]) {
      fir(out, ROOT, line(t => [s * lerp(2.5, 6.9, t), 5.62 - .18 * Math.abs(Math.sin(t * Math.PI * 4)), 21.42], 30), .1, { lights: 3, size: .045 });
      for (let i = 0; i <= 20; i++) bulb(out, ROOT, s * lerp(.2, 7.05, i / 20), 10.62, 21.74, .06, i % 5 === 2 ? RUBY : FAIRY);
      icicles(out, ROOT, [s * .15, 10.86, 21.68], [s * 7.2, 10.86, 21.68], 4, .5, s + 3);
      lathe(out, SNOW, 0, pose(ROOT, s * 4.6, -.6 + .612, 21.62), [[1, 0], [.9, .07], [.5, .11], [0, .12]], 14, 2.2, .24);
    }
    for (const [x, z, r, h] of [[-13.4, 25.8, .9, .3], [10.2, 25.3, .9, .28], [-7.8, 30.4, .85, .24], [8.6, 30.7, .8, .22], [-3.6, 43.1, .6, .18],
      [6.4, 46.2, .8, .24], [-6.9, 47.4, 1, .3], [-8.6, 56.4, 1.1, .32], [8.9, 56.6, 1.1, .32], [-15.4, 51.3, .8, .24]]) drift(out, x, z, r, h);
    return out;
  }
  // The manor's twin gables under snow; they come and go with the hall's ceiling.
  function gableItems() {
    const out = [];
    for (const s of [-1, 1]) roofSnow(out, { x: s * 3.6, z: 13.75, top: 10.9 + .012 * s, half: 3.8, rise: 2.1, long: 15.5 - .06 * s, alongX: false, drip: false });
    return out;
  }

  // ------------------------------------------------------------ the salon in the hall
  function hallTreeItems() {
    const out = [], P = pose(ROOT, HALL_TREE.x, .014, HALL_TREE.z, 0, .3);
    spruce(out, P, { y0: 1.02, y1: 4.2, R: 1.42, whorls: 19, per: 16, snow: 0, bulbs: .034, balls: .078, hues: [CRIMSON, GOLD, CREAM, WINE] });
    star(out, P, 0, 4.62, 0, .27);
    tube(out, GOLD, .3, P, [[0, 4.15, 0], [0, 4.42, 0]], [.025, .012], 5);
    lathe(out, CRIMSON, 0, P, [[1.12, 0], [1.1, .03], [.75, .1], [.4, .24], [.16, .42]], 24);
    tube(out, GOLD, .2, P, line(t => [1.12 * Math.cos(t * TAU), .03, 1.12 * Math.sin(t * TAU)], 32), .028, 5, true);
    [[.3, .86, .34, .3, .34, CRIMSON, GOLD], [.95, .92, .24, .42, .24, NIGHT, FAIRY], [1.6, .86, .36, .24, .28, CREAM, CRIMSON],
      [2.3, .9, .26, .34, .26, PINE, GOLD], [3.0, .86, .32, .26, .36, GOLD, CRIMSON], [3.8, .9, .28, .38, .24, WINE, CREAM],
      [4.5, .86, .36, .28, .3, NIGHT, GOLD], [5.3, .9, .26, .32, .3, CREAM, PINE]]
      .forEach(([a, r, w, h, d, paper, ribbon]) => gift(out, P, r * Math.sin(a), .07 + h / 2, r * Math.cos(a), w, h, d, a * 1.7, paper, ribbon));
    return out;
  }
  // The hearth: mantel z 3.08 .. 5.32, its front edge at x -9.1 and underside at 1.55 (indoor-villa.js).
  function hearthItems() {
    const out = [], P = pose(ROOT, -9.1, 0, 4.2, 0, Math.PI / 2);            // front = into the room
    fir(out, P, line(t => [lerp(-1.1, 1.1, t), 1.7 - .13 * Math.abs(Math.sin(t * Math.PI * 3)), .05], 36), .1, { step: .066, sides: 6, lights: 2, size: .032, berries: 4 });
    for (const x of [-1.1, -.37, .37, 1.1]) bow(out, P, x, 1.7, .15, .26);
    // Four velvet stockings, one for each friend.
    [[-.94, CRIMSON, GOLD], [-.66, PINE, RUBY], [.66, NIGHT, FAIRY], [.94, WINE, GOLD]].forEach(([x, color, gem], i) => {
      const S = pose(P, x, 1.5, .062, 0, 0, (i % 2 ? .05 : -.05));
      tube(out, color, .05, S, curve([[0, -.04, 0], [0, -.2, 0], [.005, -.32, 0], [.05, -.42, 0], [.14, -.45, 0], [.2, -.44, 0]], 2),
        [[.028, .075], [.03, .076], [.031, .075], [.031, .072], [.032, .072], [.034, .076], [.036, .078], [.036, .07], [.034, .06], [.028, .05], [.012, .02]], 8);
      tube(out, SNOW, 0, S, [[0, .015, 0], [0, -.0, 0], [0, -.075, 0], [0, -.09, 0]], [[.034, .08], [.044, .095], [.046, .096], [.034, .082]], 8);
      ball(out, gem, .5, S, 0, -.2, .034, .02, 6);
      tube(out, GOLD, .2, S, [[0, .01, 0], [-.02, .05, 0], [0, .07, 0]], .006, 4);
      bulb(out, S, 0, -.33, .045, .016, gem === RUBY ? RUBY : FAIRY, .12);
    });
    wreath(out, pose(P, 0, 2.75, -.24), .44, { frost: false });
    for (const [x, h] of [[-.42, .2], [-.28, .28], [-.14, .16], [.16, .22], [.3, .3], [.44, .18]]) {
      tube(out, CREAM, .1, P, [[x, 1.682, -.17], [x, 1.68 + h, -.17]], .03, 8);
      ball(out, FAIRY, 1, P, x, 1.72 + h, -.17, .018, 6, 2);
      glints?.push([...at(P, [x, 1.73 + h, -.15]), .42, 0]);
    }
    return out;
  }
  // Swags under the 2F edge; `runs` are [from, to] along the pose's x, clear of the light strip behind.
  function swagItems(P, runs) {
    const out = [];
    for (const [a, b] of runs) {
      const n = Math.max(1, Math.round(Math.abs(b - a) / 1.55));
      fir(out, P, line(t => [lerp(a, b, t), -.3 * Math.abs(Math.sin(t * n * Math.PI)), 0], n * 9), .088, { step: .085, lights: 3, size: .036, berries: 7 });
      for (let i = 0; i <= n; i++) bow(out, P, lerp(a, b, i / n), .01, .09, .27);
    }
    return out;
  }
  const balconyItems = side => swagItems(pose(ROOT, side * 6.44, 5.25, 0, 0, -side * Math.PI / 2), [[-7.7, 7.7]]);
  const bridgeItems = side => swagItems(pose(ROOT, 0, 5.25, side * 7.84, 0, side > 0 ? Math.PI : 0), side > 0 ? [[-6.3, 6.3]] : [[-6.3, -3.4], [3.4, 6.3]]);
  // Along the inner handrail of a flight (x 4.5, z -10 .. -19), with a bow on each newel post.
  function stairItems(s) {
    const out = [];
    fir(out, ROOT, line(t => [s * 4.4, 1.0 + 5.4 * t - .2 * Math.abs(Math.sin(t * Math.PI * 7)), -10.05 - 8.9 * t], 70), .085, { step: .085, lights: 3, size: .036, berries: 6 });
    for (const x of [4.5, 6.66]) bow(out, ROOT, s * x, 1.0, -9.84, .34);
    return out;
  }
  // The timber posts of an open archway, each with a spiral of fir on the face toward the rotunda (dir ±1 = z).
  function postItems(half, z, dir) {
    const out = [], P = pose(ROOT, 0, 0, z, 0, dir > 0 ? 0 : Math.PI);
    for (const s of [-1, 1]) {
      fir(out, P, line(t => [s * (half - .05) + .13 * Math.sin(t * TAU * 2.5), lerp(.55, 4.1, t), .075], 40), .085, { step: .085, lights: 3, size: .036, berries: 6 });
      wreath(out, pose(P, s * (half - .05), 3.3, .19), .25, { frost: true });
    }
    return out;
  }
  // Round the inside of the south door's fanlight.
  function archItems() {
    const out = [], P = pose(ROOT, 0, 3.25, 20.58, 0, Math.PI);
    fir(out, P, line(t => { const a = lerp(.08, Math.PI - .08, t); return [1.72 * Math.cos(a), 1.62 * Math.sin(a), 0]; }, 24), .12, { lights: 2, size: .04, berries: 5 });
    for (const s of [-1, 1]) bow(out, P, s * 1.72, .1, .14, .4);
    return out;
  }

  // ------------------------------------------------------------ Santa, his sleigh, and the flight
  function sleighItems() {
    const out = [], P = ROOT;
    for (const s of [-1, 1]) {
      tube(out, GOLD, .45, P, curve([[s * .5, .34, -1.2], [s * .5, .1, -1.0], [s * .5, .06, -.2], [s * .5, .08, .7], [s * .5, .28, 1.2], [s * .5, .62, 1.36], [s * .5, .74, 1.18], [s * .5, .62, 1.1]], 3), .038, 6);
      for (const z of [-.7, 0, .7]) tube(out, GOLD, .3, P, curve([[s * .5, .1, z], [s * .56, .24, z], [s * .46, .4, z]], 2), .025, 5);
      // Side panel: a swan's curve from the high back to the scrolled front.
      const side = sack(), top = z => .92 + .5 * smooth((-z - .3) / .8) + .16 * smooth((z - .45) / .5) - .16 * Math.exp(-((z - .12) ** 2) / .12), low = z => .4 + .22 * smooth((Math.abs(z + .1) - .7) / .55);
      const rim = [];
      for (let i = 0; i < 14; i++) {
        const [a, b] = [lerp(-1.12, 1.08, i / 14), lerp(-1.12, 1.08, (i + 1) / 14)], bulge = z => .47 + .09 * Math.cos((z + .05) * 1.3);
        const q = (z, y, off) => [s * (bulge(z) + off - (y === low(z) ? .06 : 0)), y, z];
        side.add(CRIMSON, quad(P, q(a, low(a), .03), q(b, low(b), .03), q(b, top(b), .03), q(a, top(a), .03), [s, 0, 0]));
        side.add(WINE, quad(P, q(a, low(a), -.03), q(b, low(b), -.03), q(b, top(b), -.03), q(a, top(a), -.03), [-s, 0, 0]));
        rim.push(q(a, top(a), 0));
        if (i === 13) rim.push(q(b, top(b), 0));
      }
      side.pour(out, .42);                                          // read against a night sky
      tube(out, GOLD, .4, P, rim, .042, 6);
      for (let i = 0; i < 3; i++) star(out, pose(P, s * .605, .72, -.62 + i * .6, 0, s * Math.PI / 2), 0, 0, 0, .09, .2, false);
    }
    slab(out, WINE, .05, P, 0, .44, -.05, .94, .08, 2.0);
    slab(out, CRIMSON, .42, P, 0, .98, -1.06, 1.0, 1.0, .08, -.12);
    tube(out, GOLD, .4, P, line(t => [lerp(-.52, .52, t), 1.44 + .16 * Math.sin(t * Math.PI), -1.12], 10), .045, 6);
    slab(out, CRIMSON, .42, P, 0, .76, 1.02, .96, .62, .07, .22);
    slab(out, SNOW, .42, P, 0, .66, -.28, .9, .16, .5);
    // The sack, tied with gold, presents spilling out of it.
    lathe(out, HIDE, .06, pose(P, .04, .46, -.72, 0, 0, .06), [[0, 0], [.3, .02], [.42, .2], [.44, .5], [.36, .82], [.2, 1.0], [.3, 1.14], [.24, 1.18], [0, 1.1]], 12);
    lathe(out, GOLD, .4, pose(P, -.01, .46, -.72, 0, 0, .06), [[.2, .96], [.235, .98], [.235, 1.03], [.2, 1.05]], 10);
    gift(out, P, -.12, 1.74, -.7, .26, .26, .26, .4, PINE, FAIRY, .4);
    gift(out, P, .17, 1.7, -.74, .2, .28, .2, -.5, CREAM, CRIMSON, .2);
    // Santa himself.
    lathe(out, CRIMSON, .42, P, [[0, .68], [.34, .7], [.4, .86], [.36, 1.1], [.25, 1.34], [.12, 1.42]].map(([r, y]) => [r, y]), 12);
    tube(out, SNOW, .42, P, line(t => [.37 * Math.cos(t * TAU), .74, .37 * Math.sin(t * TAU)], 14), .07, 6, true);
    tube(out, COAL, .1, P, line(t => [.385 * Math.cos(t * TAU), .97, .385 * Math.sin(t * TAU)], 14), .036, 6, true);
    slab(out, GOLD, .6, P, 0, .97, .42, .13, .11, .03);
    ball(out, SKIN, .42, P, 0, 1.58, .02, .2, 11);
    ball(out, '#f3a08c', .42, P, 0, 1.57, .22, .045, 6);
    for (const s of [-1, 1]) { ball(out, COAL, .1, P, s * .075, 1.63, .185, .022, 5); ball(out, '#f7b5a5', .1, P, s * .12, 1.56, .15, .04, 6); }
    lathe(out, SNOW, .1, pose(P, 0, 1.52, .1, .25), [[0, -.34], [.11, -.24], [.19, -.08], [.18, .02], [.06, .05]], 10, 1, .8);
    for (const s of [-1, 1]) tube(out, SNOW, .42, P, [[0, 1.525, .225], [s * .08, 1.52, .225], [s * .16, 1.49, .19]], [[.03, .03], [.03, .034], [.008, .01]], 5);
    tube(out, SNOW, .42, P, line(t => [.2 * Math.cos(t * TAU), 1.71, .02 + .2 * Math.sin(t * TAU)], 14), .058, 6, true);
    tube(out, CRIMSON, .42, P, curve([[0, 1.7, .02], [0, 1.86, 0], [.06, 1.98, -.06], [.2, 1.98, -.12], [.28, 1.86, -.15]], 3), (i, u) => lerp(.19, .035, u), 9);
    ball(out, SNOW, .42, P, .29, 1.82, -.15, .062, 7);
    // One mitten on the reins, the other raised.
    tube(out, CRIMSON, .42, P, curve([[-.24, 1.26, .04], [-.4, 1.08, .24], [-.2, .98, .5]], 3), .09, 7);
    ball(out, COAL, .1, P, -.18, .97, .54, .075, 7);
    tube(out, CRIMSON, .42, P, curve([[.24, 1.26, .04], [.46, 1.38, .08], [.54, 1.66, .12]], 3), .09, 7);
    ball(out, SNOW, .42, P, .55, 1.7, .12, .095, 7);
    ball(out, COAL, .1, P, .57, 1.82, .13, .085, 7);
    return out;
  }
  // One 14 s arc, west to east, over the crown of the tree; four gifts fall onto the plaza on the way.
  const FLIGHT_S = 14, DROP_AT = 5.7, DROP_GAP = .5, FALL_S = 6, GAITS = 8;
  // plan: this visit's gifts [{ id, hatId, spot }]; taken: the ids already unwrapped, here or by a friend.
  let santa = null, gifts = 4, boxes = [], plan = [], arrived = false, manual = false, summons = 0;
  const taken = new Set();
  function flightAt(t) {
    const k = 2 * t / FLIGHT_S - 1, dy = 21.6 * k, dz = 56 * k;
    return { x: 44 * k, y: 13.3 + 5.4 * k * k, z: TREE.z - 2 + 14 * k * k, yaw: Math.atan2(88, dz),
      pitch: -Math.asin(dy / Math.hypot(88, dy, dz)), roll: .3 * Math.sin(clamp01(t / FLIGHT_S) * Math.PI) };
  }
  // What flies at time t: [static batch, pose].
  function flightParts(t) {
    const f = flightAt(t), P = pose(ROOT, f.x, f.y, f.z, f.pitch, f.yaw, f.roll, 1.75);
    return [['sleigh', P], ...[[0, 6.1], [-.6, 3.9], [.6, 3.9]].map(([x, z], i) =>
      ['deer' + Math.floor(((t * 1.55 + i * .31) % 1) * GAITS), pose(P, x, .1 + .13 * Math.sin(t * 9.7 + i * 2.1), z)])];
  }
  const deerItems = k => {
    const out = [];
    reindeer(out, ROOT, { body: '#a8703f', glow: .42, hoof: COAL, antler: CREAM, antlerGlow: .8, gait: k / GAITS * TAU });
    return out;
  };
  // Where gift box b is, `age` seconds after it was let go: p = 0..1 of its fall.
  function boxAt(b, age = b.age) {
    const p = b.still ? 1 : clamp01(age / FALL_S), from = flightAt(b.let), sway = .4 * Math.sin(age * 1.8 + b.id * 1.7) * (1 - p) * Math.min(1, p * 5);
    return { x: lerp(from.x, b.x, smooth(p)) + sway, y: lerp(from.y - .4, b.y, p), z: lerp(from.z, b.z, smooth(p)), p, since: b.still ? 9 : age - FALL_S };
  }
  // Paper by box; the hat inside is the one with the same number on every machine.
  const PAPERS = Object.freeze([[CRIMSON, FAIRY], [PINE, FAIRY], [NIGHT, CREAM], [CREAM, GOLD]]);
  function boxItems(i, lid) {
    const out = [], [paper, ribbon] = PAPERS[i], w = .72, h = .56, t = .17;
    if (lid) {
      slab(out, paper, .22, pose(ROOT, 0, 0, 0), 0, t / 2, 0, w * 1.1, t, w * 1.1);
      for (const [a, b] of [[w * .17, w * 1.1 + .03], [w * 1.1 + .03, w * .17]]) slab(out, ribbon, .7, pose(ROOT, 0, 0, 0), 0, t / 2, 0, a, t + .03, b);
      for (const ry of [0, Math.PI / 2]) bow(out, pose(ROOT, 0, t + .06, 0, -.35, ry), 0, 0, 0, .5, ribbon);
    } else {
      slab(out, paper, .22, pose(ROOT, 0, 0, 0), 0, h / 2, 0, w, h, w);
      for (const [a, b] of [[w * .17, w + .03], [w + .03, w * .17]]) slab(out, ribbon, .7, pose(ROOT, 0, 0, 0), 0, h / 2, 0, a, h - .03, b);
      for (const s of [-1, 1]) for (const [x, y] of [[.23, .14], [.24, .42]]) {
        star(out, pose(ROOT, s * x, y, w / 2), 0, 0, 0, .06, .2, false);
        star(out, pose(ROOT, s * x, y, -w / 2), 0, 0, 0, .06, .2, false);
      }
    }
    return out;
  }
  function chuteItems() {
    const out = [], s = sack(), N = 12, row = [[1.05, 1.5], [.98, 1.72], [.72, 1.98], [.36, 2.13], [0, 2.17]];
    for (let k = 0; k + 1 < row.length; k++) for (let i = 0; i < N; i++) {
      const p = ([r, y], j) => [r * Math.cos(j / N * TAU), y, r * Math.sin(j / N * TAU)], a = (i + .5) / N * TAU;
      s.add(i % 2 ? CREAM : CRIMSON, quad(ROOT, p(row[k], i), p(row[k], i + 1), p(row[k + 1], i + 1), p(row[k + 1], i), [Math.cos(a), .6 + k * .5, Math.sin(a)]));
    }
    s.pour(out, .2);
    for (let i = 0; i < 6; i++) { const a = i / 6 * TAU; tube(out, GOLD, .4, ROOT, [[.1 * Math.cos(a), .8, .1 * Math.sin(a)], [1.04 * Math.cos(a), 1.5, 1.04 * Math.sin(a)]], .01, 3); }
    return out;
  }

  // ------------------------------------------------------------ the four hats
  // Built on the kid (feet at 0; skin 1.24 .. 1.76, cap top 1.91, visor to z .45: room.js drawKid). hat: what
  // is worn, thrown and picked up; the clothes that belong to it are below.
  const HAT_Y = 1.8;
  function hatItems(id) {
    const out = [], P = ROOT, oval = (r, y, n = 18) => line(t => [r * 1.0 * Math.cos(t * TAU), y, .035 + r * 1.1 * Math.sin(t * TAU)], n);
    if (id === 1) {
      const tufts = oval(.365, 1.835, 16).slice(0, -1);
      tube(out, SNOW, .1, P, oval(.37, 1.835, 20), [[.095, .115]].concat(Array(20).fill([.095, .115])), 8, true);
      tufts.forEach(([x, y, z], i) => ball(out, SNOW, .1, P, x * 1.06, y + (i % 2 ? .035 : -.03), (z - .035) * 1.06 + .035, .078, 6));
      tube(out, CRIMSON, .08, P, curve([[0, 1.8, .03], [0, 2.0, .02], [.03, 2.18, -.02], [.14, 2.34, -.08], [.31, 2.36, -.14], [.42, 2.22, -.18]], 3), (i, u) => [lerp(.385, .045, u ** .85), lerp(.41, .045, u ** .85)], 12);
      ball(out, SNOW, .16, P, .44, 2.13, -.185, .1, 10);
      star(out, P, .0, 2.03, .39, .07, .3, false);
    } else if (id === 2) {
      lathe(out, HIDE, .06, pose(P, 0, 0, .03), [[.4, 1.76], [.425, 1.8], [.415, 1.9], [.35, 2.0], [.2, 2.07], [0, 2.09]], 14, 1, 1.1);
      tube(out, CRIMSON, .08, P, oval(.425, 1.81, 20), [[.035, .068]].concat(Array(20).fill([.035, .068])), 6, true);
      for (const s of [-1, 1]) {
        const beam = curve([[s * .16, 2.0, 0], [s * .26, 2.16, -.04], [s * .42, 2.32, -.02], [s * .46, 2.5, .05], [s * .38, 2.64, .1]], 3);
        tube(out, CHAMPAGNE, .35, P, beam, (i, u) => lerp(.042, .016, u), 7);
        const tips = [[3, [s * .2, 2.38, .12]], [6, [s * .58, 2.46, -.08]], [9, [s * .59, 2.62, .05]]];
        for (const [i, tip] of tips) tube(out, CHAMPAGNE, .35, P, [beam[i], add(beam[i].map((v, k) => lerp(v, tip[k], .5)), [0, -.015, 0]), tip], [.028, .024, .012], 6);
        for (const q of [beam[12], ...tips.map(t => t[1])]) ball(out, FAIRY, 1, P, ...q, .034, 7);
        tube(out, HIDE, .06, P, [[s * .38, 1.9, 0], [s * .52, 1.95, .01], [s * .63, 1.9, .02]], [[.03, .03], [.03, .075], [.01, .014]], 6);
        tube(out, '#f0b8a8', .1, P, [[s * .42, 1.91, .03], [s * .52, 1.94, .042], [s * .59, 1.905, .042]], [[.008, .012], [.012, .045], [.006, .008]], 5);
        ball(out, GOLD, .4, P, s * .12, 1.84, .5, .05, 8);
        tube(out, PINE, 0, P, [[0, 1.86, .47], [s * .1, 1.92, .47], [s * .2, 1.9, .44]], [[.01, .01], [.016, .042], [.004, .006]], 5);
      }
      ball(out, RUBY, .8, P, 0, 1.88, .5, .045, 7);
    } else if (id === 3) {
      lathe(out, COAL, .1, pose(P, 0, 0, .03), [[0, 1.755], [.44, 1.752], [.57, 1.785], [.59, 1.825], [.56, 1.835], [.41, 1.815], [.36, 1.85], [.34, 2.1], [.375, 2.38], [.37, 2.4], [0, 2.405]], 20, 1, 1.08);
      lathe(out, CRIMSON, .1, pose(P, 0, 0, .03), [[.366, 1.86], [.382, 1.87], [.366, 2.0], [.35, 2.01]], 20, 1, 1.08);
      slab(out, GOLD, .5, P, 0, 1.935, .435, .13, .115, .02);
      slab(out, CRIMSON, .1, P, 0, 1.935, .442, .075, .06, .02);
      for (const s of [-1, 1]) tube(out, PINE, 0, P, [[.22, 1.93, .36], [.22 + s * .06, 1.98 + s * .02, .38 - s * .05], [.22 + s * .12, 1.99 + s * .05, .38 - s * .11]], [[.01, .01], [.016, .045], [.004, .006]], 5);
      for (const [x, y] of [[.2, 1.92], [.25, 1.94], [.22, 1.965]]) ball(out, RUBY, .7, P, x, y, .4, .026, 6);
      ball(out, SNOW, .1, P, 0, 2.39, .03, .35, 12, .2);
      for (const [a, r] of [[.4, .5], [1.5, .48], [2.7, .5], [4.1, .5], [5.2, .49]]) ball(out, SNOW, .1, P, r * Math.cos(a), 1.825, .03 + r * 1.08 * Math.sin(a), .085, 7, .4);
    } else {
      const ring = (r, y, n = 28) => line(t => [r * Math.cos(t * TAU), y, r * Math.sin(t * TAU)], n);
      tube(out, FAIRY, 1, P, ring(.36, 2.28), .034, 7, true);
      tube(out, GOLD, .7, P, ring(.44, 2.27), .012, 5, true);
      for (let i = 0; i < 8; i++) { const a = (i + .5) / 8 * TAU; star(out, pose(P, .44 * Math.sin(a), 2.28 + (i % 2 ? .03 : 0), .44 * Math.cos(a), 0, a), 0, 0, 0, i % 2 ? .05 : .085, .24, false); }
      // A tiara keeps it on: a fine circlet, a star at the brow.
      tube(out, GOLD, .5, P, oval(.41, 1.83, 22), .022, 6, true);
      star(out, P, 0, 1.92, .49, .105, .24, false);
      for (const s of [-1, 1]) { tube(out, GOLD, .5, P, curve([[s * .1, 1.84, .47], [s * .2, 1.95, .42], [s * .28, 1.85, .37]], 3), .012, 5); ball(out, ICE, .7, P, s * .19, 1.94, .43, .028, 6); }
    }
    return out;
  }
  // Rudolph's nose goes with the antlers, on the face.
  const noseItems = () => { const out = []; ball(out, RUBY, .95, ROOT, 0, 1.47, .3, .068, 10); return out; };

  // ------------------------------------------------------------ the four suits
  // Clothes that REPLACE the kid's plain boxes (room.js drawKid / drawKidRig, avatars.js), one piece a joint so they
  // follow every pose: coat (torso space, feet at 0), arm (shoulder joint at 0, hand at -.48), leg (hip joint at 0,
  // knee at -.28), boot (knee at 0, sole at -.34). Nothing of the plain body is drawn under them, so nothing can z-fight.
  const EMERALD = '#1f7a4f', BERRY = '#b3233a', FROST = '#86b9e2', PALE = '#c3e0f5', MIDNIGHT = '#232f6b', PEARL = '#f7f4ee', TAN = '#8a4f2b', SOLE = '#241c1c';
  // A rounded rectangle as [x, z, normal x, normal z] corners. ring = [y, half width, half depth, corner radius].
  const CORNER = 3;
  const rim = ([, w, d, r]) => [[1, 1], [-1, 1], [-1, -1], [1, -1]].flatMap(([sx, sz], q) => Array.from({ length: CORNER + 1 }, (_, i) => {
    const a = (q + i / CORNER) * Math.PI / 2, c = Math.cos(a), s = Math.sin(a);
    return [sx * (w - r) + r * c, sz * (d - r) + r * s, c, s];
  }));
  // Cloth: rings from bottom to top, like lathe() but rounded-square.
  function cloth(out, color, glow, P, rings) {
    const loops = rings.map(rim), faces = [], n = loops[0].length;
    for (let k = 0; k + 1 < rings.length; k++) {
      const [y0, w0] = rings[k], [y1, w1] = rings[k + 1], lean = y1 - y0, flat = Math.abs(lean) < 1e-6;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n, [a, b, c, d] = [loops[k][i], loops[k][j], loops[k + 1][j], loops[k + 1][i]];
        const nx = a[2] + b[2], nz = a[3] + b[3];
        faces.push(quad(P, [a[0], y0, a[1]], [b[0], y0, b[1]], [c[0], y1, c[1]], [d[0], y1, d[1]], flat ? [0, w1 < w0 ? 1 : -1, 0] : [nx * lean, 2 * (w0 - w1), nz * lean]));
      }
    }
    put(out, color, glow, faces);
  }
  const NIB = .03;
  const cap = (y, k = NIB) => [y, k, k, k * .9];
  const grow = (ring, by) => [ring[0], ring[1] + by, ring[2] + by, ring[3] + by];
  // The ring at height y of a garment, and a point part of the way round it (u = 0..1, by length).
  function ringAt(rings, y) {
    for (let k = 0; k + 1 < rings.length; k++) {
      const [a, b] = [rings[k], rings[k + 1]];
      if (y >= a[0] && y <= b[0] && b[0] > a[0]) { const t = (y - a[0]) / (b[0] - a[0]); return a.map((v, i) => lerp(v, b[i], t)); }
    }
    return rings[rings.length - 1];
  }
  function around(ring, u) {
    const loop = rim(ring), n = loop.length, len = loop.map((p, i) => Math.hypot(loop[(i + 1) % n][0] - p[0], loop[(i + 1) % n][1] - p[1]));
    let left = wrap(u, 1) * len.reduce((a, b) => a + b, 0), i = 0;
    while (i < n - 1 && left > len[i]) left -= len[i++];
    const t = len[i] > 0 ? left / len[i] : 0, a = loop[i], b = loop[(i + 1) % n];
    return [lerp(a[0], b[0], t), ring[0], lerp(a[1], b[1], t)];
  }
  // Fur: a fat soft roll round a garment with tufts standing out of it.
  function fur(out, P, ring, fat, tufts, color = SNOW) {
    const loop = rim(ring).map(([x, z]) => [x, ring[0], z]);
    tube(out, color, .12, P, [...loop, loop[0]], fat, 7, true);
    for (let i = 0; i < tufts; i++) { const [x, y, z] = around(ring, (i + .5) / tufts); ball(out, color, .12, P, x * 1.045, y + (i % 2 ? .3 : -.3) * fat, z * 1.045, fat * (.82 + .2 * noise(i)), 6); }
  }
  const cord = (out, color, glow, P, ring, r) => { const loop = rim(ring).map(([x, z]) => [x, ring[0], z]); tube(out, color, glow, P, [...loop, loop[0]], r, 5, true); };
  // Fair-isle: every stitch of a repeating pattern is its own little face, 14 mm off the wool.
  function knit(out, color, glow, P, rings, top, rows, repeats, h = .022) {
    const faces = [], wide = rows[0].length, n = wide * repeats;
    rows.forEach((row, k) => {
      const y1 = top - k * h, y0 = y1 - h * .9, [lo, hi] = [y0, y1].map(y => grow(ringAt(rings, y), .014));
      for (let i = 0; i < n; i++) if (row[i % wide] === '1') {
        const [a, b] = [(i + .06) / n, (i + .94) / n], p = [around(lo, a), around(lo, b), around(hi, b), around(hi, a)];
        const m = p[0].map((v, j) => (v + p[1][j]) / 2), e = sub(p[1], p[0]);
        faces.push(quad(P, ...p, [e[2] * Math.sign(e[2] * m[0] - e[0] * m[2] || 1), 0, -e[0] * Math.sign(e[2] * m[0] - e[0] * m[2] || 1)]));
      }
    });
    put(out, color, glow, faces);
  }
  // A cape from the shoulders, falling in folds, with a lining and a trimmed edge.
  function cape(out, color, lining, trim, { long = .78, wide = .37, fat = .02, furry = false } = {}) {
    const at2 = (u, v, lift) => { const w = lerp(.22, wide, v ** .8);
      return [u * w, 1.2 - long * v, -(lerp(.2, .335, v) + .022 * Math.cos(u * 10) * v) + .1 * u * u * (1 - v * .45) + lift]; };
    for (const [hue, lift, dir] of [[color, 0, -1], [lining, .02, 1]]) {
      const faces = [];
      for (let i = 0; i < 12; i++) for (let k = 0; k < 6; k++) {
        const [u0, u1, v0, v1] = [i / 6 - 1, (i + 1) / 6 - 1, k / 6, (k + 1) / 6];
        faces.push(quad(ROOT, at2(u0, v0, lift), at2(u1, v0, lift), at2(u1, v1, lift), at2(u0, v1, lift), [0, 0, dir]));
      }
      put(out, hue, .1, faces);
    }
    const edge = [...line(t => at2(-1, t, .01), 6), ...line(t => at2(-1 + 2 * t, 1, .01), 12).slice(1), ...line(t => at2(1, 1 - t, .01), 6).slice(1)];
    tube(out, trim, furry ? .12 : .5, ROOT, edge, fat, 6);
    if (furry) edge.forEach(([x, y, z], i) => { if (i % 2) ball(out, trim, .12, ROOT, x, y, z, fat * 1.25, 6); });
  }
  const button = (out, color, x, y, z, r = .026) => { ball(out, color, .5, ROOT, x, y, z, r, 8, 1); };
  // Torso, sleeve, trouser and shoe shapes. A long coat has a flared skirt over straight legs, and laps on
  // the thighs instead when they fold (crouching, sitting).
  const TORSO = [cap(.545), [.545, .285, .19, .1], [.6, .302, .2, .1], [.8, .276, .186, .1], [.97, .298, .2, .11], [1.1, .3, .2, .11], [1.18, .27, .183, .11], [1.235, .2, .15, .1], cap(1.25, .06)];
  const SWEATER = [cap(.55), [.55, .292, .19, .1], [.64, .3, .2, .1], [1.08, .3, .2, .1], [1.17, .272, .184, .1], [1.235, .2, .15, .1], cap(1.25, .06)];
  const SLEEVE = [cap(-.41), [-.41, .1, .11, .07], [-.3, .1, .11, .07], [-.1, .112, .12, .08], [.015, .11, .116, .08], [.055, .075, .08, .06], cap(.07)];
  const THIGH = [cap(-.315), [-.305, .07, .08, .06], [-.27, .1, .11, .07], [-.05, .108, .118, .08], [.04, .1, .11, .08], cap(.06)];
  const LAP = [cap(-.215, .06), [-.215, .143, .182, .09], [-.1, .14, .17, .09], [.01, .132, .15, .09], [.05, .1, .11, .08], cap(.06)];
  const SKIRT = [cap(.45, .08), [.45, .345, .262, .15], [.56, .32, .235, .13], [.68, .3, .21, .11], [.74, .285, .195, .1], cap(.745, .1)];
  const SHIN = [cap(-.2), [-.2, .095, .105, .06], [-.03, .1, .11, .07], [.02, .08, .09, .07], cap(.035)];
  const SHAFT = [cap(-.24), [-.24, .108, .125, .07], [-.08, .114, .124, .08], [-.075, .1, .11, .07], cap(-.07)];
  const FOOT = [cap(-.325), [-.325, .108, .165, .08], [-.28, .116, .175, .085], [-.225, .108, .155, .085], [-.18, .08, .1, .07], cap(-.17)];
  const SHOE = [cap(-.336), [-.336, .116, .176, .085], [-.305, .122, .184, .09], cap(-.3)];
  const MITT = [cap(-.575), [-.572, .06, .09, .05], [-.545, .094, .135, .07], [-.46, .102, .145, .075], [-.39, .085, .11, .07], cap(-.385)];
  const LOOKS = Object.freeze([
    { coat: CRIMSON, legs: WINE, boot: COAL, mitt: PEARL, trim: SNOW }, { coat: EMERALD, legs: '#5b3b2a', boot: TAN, mitt: BERRY, trim: CREAM },
    { coat: FROST, legs: '#49698f', boot: '#e3ecf6', mitt: CRIMSON, trim: SNOW }, { coat: MIDNIGHT, legs: PEARL, boot: PEARL, mitt: PEARL, trim: GOLD }].map(Object.freeze));
  const STARS = ['0001000000', '0101010000', '0011100010', '1111111000', '0011100010', '0101010000', '0001000000'], ZIG = ['10001', '01010', '00100'];

  function coatItems(id) {
    const out = [], P = ROOT, { coat, trim } = LOOKS[id - 1];
    cloth(out, coat, .08, P, id === 2 ? SWEATER : TORSO);
    const placket = (color, glow, x, fat) => tube(out, color, glow, P, [1.17, 1.08, .97, .85, .76, .64, .56].map(y => [x, y, ringAt(TORSO, y)[2] + .008]), [[fat, fat * .6]].concat(Array(6).fill([fat, fat * .6])), 6);
    const belt = (color, y, glow = .1) => cloth(out, color, glow, P, [[y - .036, ...ringAt(TORSO, y - .036).slice(1)], grow(ringAt(TORSO, y - .036), .018), grow(ringAt(TORSO, y + .036), .018), [y + .036, ...ringAt(TORSO, y + .036).slice(1)]]);
    if (id === 1) {
      placket(SNOW, .12, 0, .052);
      belt(COAL, .8);
      const z = .222;                                       // a satin-gold buckle, its tongue through the middle
      for (const s of [-1, 1]) { slab(out, GOLD, .5, P, s * .066, .8, z, .026, .112, .026); slab(out, GOLD, .5, P, 0, .8 + s * .043, z, .12, .026, .026); }
      slab(out, GOLD, .5, P, .02, .8, z + .004, .075, .018, .018);
      for (const x of [-.18, .18]) slab(out, GOLD, .5, P, x, .8, .207, .02, .085, .02);
      for (const y of [.94, 1.06]) for (const s of [-1, 1]) button(out, GOLD, s * .095, y, ringAt(TORSO, y)[2] + .008, .02);
      fur(out, P, [1.195, .3, .25, .14], .066, 22);
    } else if (id === 2) {
      // The yoke, two bands of zigzag and a row of snowflakes, all of it stitches.
      const yoke = [[1.03, .3, .2, .1], [1.035, .313, .213, .11], [1.08, .313, .213, .11], [1.17, .29, .202, .11], [1.235, .222, .172, .1]];
      cloth(out, BERRY, .1, P, yoke);
      knit(out, CREAM, .42, P, yoke, 1.145, ZIG, 16, .024);
      knit(out, CREAM, .42, P, SWEATER, 1.015, STARS, 8);
      knit(out, BERRY, .42, P, SWEATER, .835, ZIG, 16);
      knit(out, FAIRY, .8, P, SWEATER, .757, ['1000'], 20);
      cloth(out, CREAM, .1, P, [[.552, .28, .18, .09], [.552, .312, .212, .11], [.618, .314, .214, .11], [.625, .3, .2, .1]]);
      for (let i = 0; i < 46; i++) { const [x, , z] = around([.585, .317, .217, .11], i / 46); slab(out, '#e2cfa9', .1, P, x, .585, z, .011, .056, .011); }
      // A rolled collar hung with little gold bells.
      fur(out, P, [1.205, .272, .235, .13], .05, 0, BERRY);
      for (let i = -3; i <= 3; i++) {
        const x = i * .075, z = .29 - .0075 * i * i, y = 1.14 - .018 * Math.cos(i * .5), r = i ? .033 : .046;
        ball(out, GOLD, .5, P, x, y, z, r, 8);
        slab(out, COAL, .1, P, x, y - r * .35, z + r * .86, r * .9, .008, .012);
      }
    } else if (id === 3) {
      placket(SNOW, .12, 0, .046);
      for (const y of [1.0, .87, .74]) { button(out, '#ffcf6b', 0, y, ringAt(TORSO, y)[2] + .034, .032); }
      for (const s of [-1, 1]) {                            // slanting pockets edged with fur
        tube(out, SNOW, .12, P, [[s * .13, .72, .198], [s * .17, .735, .2], [s * .215, .755, .19]], .02, 6);
        star(out, P, s * .17, .98, .214, .045, .3, false);
      }
      cape(out, PALE, FROST, SNOW, { long: .7, fat: .034, furry: true });
      fur(out, P, [1.17, .3, .235, .14], .05, 20);
      scarf(out, P, CRIMSON, SNOW, 1.235, .315, .262, .4);
    } else {
      // A white plastron between two gold cords, frogging, a sash, epaulettes, the star on the breast.
      const ys = [1.18, 1.1, .97, .86], half = y => lerp(.075, .15, (y - .86) / .32), front = [];
      for (let k = 0; k + 1 < ys.length; k++) { const [a, b] = [ys[k], ys[k + 1]], z = y => ringAt(TORSO, y)[2] + .016;
        front.push(quad(P, [-half(b), b, z(b)], [half(b), b, z(b)], [half(a), a, z(a)], [-half(a), a, z(a)], [0, 0, 1])); }
      put(out, PEARL, .12, front);
      for (const s of [-1, 1]) {
        tube(out, GOLD, .5, P, ys.map(y => [s * half(y), y, ringAt(TORSO, y)[2] + .018]), .013, 6);
        for (const y of [.92, 1.13]) button(out, GOLD, s * (half(y) - .035), y, ringAt(TORSO, y)[2] + .022, .016);
        lathe(out, GOLD, .5, pose(P, s * .33, 1.2, 0, 0, 0, -s * .22), [[0, -.012], [.105, -.012], [.115, .004], [.08, .03], [0, .042]], 12, 1, 1.15);
        for (let i = 0; i < 9; i++) { const a = (i - 4) * .33; tube(out, FAIRY, .42, P, [[s * (.33 + .108 * Math.cos(a)), 1.186 - .024 * Math.cos(a), .124 * Math.sin(a)], [s * (.336 + .118 * Math.cos(a)), 1.125, .134 * Math.sin(a)]], .0085, 4); }
      }
      star(out, P, 0, 1.035, .232, .088, .3, false);
      belt(GOLD, .8, .5);
      star(out, P, 0, .8, .222, .05, .3, false);
      cord(out, GOLD, .5, P, [.55, .29, .195, .1], .015);
      fur(out, P, [1.205, .285, .24, .13], .042, 0, PEARL);
      cord(out, GOLD, .5, P, [1.16, .29, .245, .13], .013);
      cape(out, MIDNIGHT, PEARL, GOLD, { long: .8, wide: .39, fat: .016 });
      star(out, pose(P, 0, .72, -.325, 0, Math.PI), 0, 0, 0, .12, .24, false);
      for (const [x, y] of [[-.17, .56], [.18, .6], [-.13, .87], [.14, .9]]) star(out, pose(P, x, y, -.315, 0, Math.PI), 0, 0, 0, .036, .3, false);
      for (const s of [-1, 1]) for (const [row, n, size, back] of [[0, 7, 1, 0], [1, 6, .66, -.035]]) for (let k = 0; k < n; k++) {      // two rows of feathers over the cape
        const u = k / (n - 1), a = 1.12 - 1.75 * u, L = size * (.52 - .2 * u - .05 * (1 - u) ** 3), foot = [s * (.06 + .05 * (1 - u)), 1.06 - .16 * u, -.27 + back];
        const tip = (t, lift) => add(foot, [s * L * t * Math.cos(a), L * t * Math.sin(a) + lift, -.05 * Math.sin(t * 3)]);
        tube(out, row ? CREAM : SNOW, .22, P, [foot, tip(.35, .02), tip(.75, .022), tip(1, 0)], [[.012, .03], [.016, .062 * size], [.016, .066 * size], [.006, .02]], 6);
      }
    }
    return out;
  }
  function armItems(id) {
    const out = [], P = ROOT, { coat, mitt } = LOOKS[id - 1], cuff = [-.385, .1, .11, .07];
    cloth(out, coat, .08, P, SLEEVE);
    cloth(out, mitt, .1, pose(P, 0, 0, .02), MITT);
    tube(out, mitt, .1, P, [[0, -.43, .12], [0, -.47, .185], [0, -.515, .205]], [[.036, .036], [.04, .038], [.024, .024]], 7);
    if (id === 1) fur(out, P, cuff, .048, 11);
    else if (id === 2) {
      knit(out, CREAM, .42, P, SLEEVE, -.1, ZIG, 6, .022);
      knit(out, BERRY, .42, P, SLEEVE, -.185, ['11111', ...ZIG], 6, .022);
      cloth(out, CREAM, .1, P, [[-.415, .09, .1, .06], [-.415, .114, .124, .08], [-.335, .114, .124, .08], [-.33, .1, .11, .07]]);
    } else if (id === 3) fur(out, P, cuff, .044, 11);
    else {
      cloth(out, PEARL, .12, P, [[-.415, .09, .1, .06], [-.415, .115, .125, .08], [-.31, .123, .134, .09], [-.305, .1, .11, .07]]);
      cord(out, GOLD, .5, P, [-.312, .124, .135, .09], .012);
      for (const y of [-.35, -.385]) button(out, GOLD, 0, y, .134, .013);
    }
    return out;
  }
  function legItems(id, folded) {
    const out = [], P = ROOT, { coat, legs } = LOOKS[id - 1];
    cloth(out, legs, .08, P, THIGH);
    if (id === 2 || !folded) return out;
    cloth(out, coat, .08, P, LAP);
    if (id === 4) cord(out, GOLD, .5, P, [-.205, .146, .186, .09], .016);
    else fur(out, P, [-.2, .128, .172, .09], id === 1 ? .042 : .038, 13);
    return out;
  }
  function skirtItems(id) {
    const out = [], P = ROOT, { coat } = LOOKS[id - 1], hem = grow(SKIRT[1], -.012);
    if (id === 2) return out;
    cloth(out, coat, .08, P, SKIRT);
    const down = (x, color, glow, a, b) => tube(out, color, glow, P, [.735, .68, .56, .455].map(y => [x * (1 + (.735 - y) * 1.4), y, ringAt(SKIRT, y)[2] + .008]), [[a, b]].concat(Array(3).fill([a, b])), 6);
    if (id === 4) {
      cord(out, GOLD, .5, P, [.462, .348, .265, .15], .018);
      for (const s of [-1, 1]) { down(s * .055, GOLD, .5, .011, .011); star(out, P, s * .19, .53, .252, .036, .3, false); }
    } else { down(0, SNOW, .12, .05, .03); fur(out, P, [.462, hem[1], hem[2], hem[3]], .056, 26); }
    return out;
  }
  function bootItems(id) {
    const out = [], P = ROOT, F = pose(P, 0, 0, .045), { legs, boot } = LOOKS[id - 1];
    cloth(out, legs, .08, P, SHIN);
    cloth(out, boot, .1, P, SHAFT);
    cloth(out, boot, .1, F, FOOT);
    cloth(out, id === 3 ? '#5f7690' : id === 4 ? GOLD : SOLE, id === 4 ? .5 : .06, F, SHOE);
    if (id === 1) { fur(out, P, [-.085, .104, .115, .075], .034, 10); cord(out, '#4b4d57', .1, P, [-.205, .113, .13, .08], .012); slab(out, GOLD, .5, P, 0, -.205, .146, .05, .036, .016); }
    else if (id === 2) {
      cloth(out, CREAM, .1, P, [[-.115, .1, .11, .07], [-.115, .127, .138, .09], [-.06, .127, .138, .09], [-.055, .1, .11, .07]]);
      for (let k = 0; k < 3; k++) tube(out, CREAM, .1, P, [[-.045, -.15 - k * .028, .137 + k * .012], [.045, -.138 - k * .028, .137 + k * .012]], .0085, 5);
    } else if (id === 3) { fur(out, P, [-.085, .104, .115, .075], .034, 10); cord(out, FROST, .1, P, [-.17, .114, .128, .08], .014); }
    else { cord(out, GOLD, .5, P, [-.08, .116, .127, .08], .014); star(out, P, 0, -.145, .142, .032, .3, false); }
    return out;
  }
  // A set lying on the floor: the coat folded square, tied and trimmed, the hat on top (drawDrops).
  function foldItems(id) {
    const out = [], P = ROOT, { coat, legs, trim } = LOOKS[id - 1], L = [[.0, .26, .2, .06], [.012, .275, .215, .07], [.07, .275, .215, .07], [.085, .25, .19, .06]];
    cloth(out, legs, .1, P, [cap(0), ...L, cap(.085)]);
    cloth(out, coat, .1, P, [cap(.085), ...L.map(([y, w, d, r]) => [y * 1.15 + .085, w * .95, d * .95, r]), cap(.183)]);
    cord(out, trim, id === 4 ? .5 : .12, P, [.172, .245, .186, .06], id === 4 ? .014 : .024);
    for (const [w, d] of [[.03, .43], [.55, .03]]) slab(out, GOLD, .5, P, 0, .1, 0, w, .205, d);
    return out;
  }

  // ------------------------------------------------------------ gifts and hats: the game
  // Santa lets four boxes go; each waits on the plaza until somebody opens it (E). Its hat goes on, and the
  // hat worn before pops off to the side. G throws the hat being worn; E near a lying hat takes it, or swaps.
  // A hat is always in exactly one place: on a head, in the air or on the floor.
  //
  // For the network: onHatEvent(cb) reports what THIS player did, as plain data,
  //   { type: 'drop',  dropId, hatId, room, x, y, z, vx, vy, vz }    a hat left a head
  //   { type: 'take',  dropId, hatId, room }                         a lying hat was picked up
  //   { type: 'unbox', boxId, hatId, room }                          a gift was opened
  //   { type: 'santa', count, gifts: [{ id, hatId, spot }] }         the host called Santa
  //   { type: 'reset' }                                              the host cleared the plaza
  // and applyRemoteHatEvent({ ...event, fromName }) plays a friend's. Flight is deterministic, so a thrown
  // hat comes down on the same stone everywhere.
  const GRAVITY = 11, MAX_DROPS = 24, HAT_REACH = 1.6, GIFT_REACH = 1.6, HAT_FLOAT = .16;
  const drops = new Map(), listeners = new Set(), sparks = [];
  let dropSerial = 0, sparkSerial = 0, lastGift = 0;
  const outfitOf = id => OUTFITS[id - 1];
  function onHatEvent(cb) {
    if (typeof cb !== 'function') return () => {};
    listeners.add(cb);
    return () => listeners.delete(cb);
  }
  function tell(ev) { for (const cb of listeners) { try { cb({ ...ev }); } catch (e) { if (typeof console !== 'undefined') console.warn('christmas listener:', e); } } }
  function floorAt(x, z, level) {
    const y = typeof houseLevels !== 'undefined' && houseLevels.floorY ? houseLevels.floorY(x, z, level) : NaN;
    return finite(y) ? y : z > 21.5 ? GROUND_Y : level === 1 ? UPPER_Y : 0;
  }
  // May a hat lie here? Exactly where a kid can stand, so it can always be picked up again.
  function openAt(x, z, level) {
    if (typeof houseLevels !== 'undefined' && houseLevels.walkable && !houseLevels.walkable(x, z, level)) return false;
    if (z > 21.5) return typeof houseLevels !== 'undefined' || !solidAt(x, z, .45);
    if (typeof houseIndoorVilla !== 'undefined' && houseIndoorVilla.blocksHall?.(x, z, level)) return false;
    return !(level === 0 && near2(x, z, HALL_TREE.x, HALL_TREE.z, HALL_TREE.r + .45));
  }
  function launch(ev, own) {
    if (drops.size >= MAX_DROPS) {                          // the oldest friend's hat makes room, then the oldest of all
      const old = [...drops.values()].find(d => !d.own) || drops.values().next().value;
      drops.delete(old.dropId);
    }
    const d = { dropId: ev.dropId, hatId: ev.hatId, room: ev.room, x: ev.x, y: ev.y, z: ev.z, vx: ev.vx, vy: ev.vy, vz: ev.vz,
      level: ev.z <= 21.5 && ev.y > UPPER_Y - .4 ? 1 : 0, own, from: ev.fromName || '', age: 0, spin: 0, yaw: Math.atan2(ev.vx, ev.vz), rest: false, dust: 0 };
    drops.set(d.dropId, d);
    return d;
  }
  const nextId = () => {
    const self = company().self;
    return `${typeof self === 'string' ? self.slice(0, 24) : 'me'}-${Date.now().toString(36)}-${++dropSerial}`;
  };
  function release(hatId, x, y, z, vx, vy, vz) {
    // One of each set per player on the floor: throwing it again calls the first one back.
    for (const d of drops.values()) if (d.own && d.hatId === hatId) { drops.delete(d.dropId); tell({ type: 'take', dropId: d.dropId, hatId, room: d.room }); }
    const ev = { dropId: nextId(), hatId, room: HOUSE, x, y, z, vx, vy, vz };
    launch(ev, true);
    tell({ type: 'drop', ...ev });
    return ev;
  }
  const headY = () => (finite(kid.y) ? kid.z > 21.5 && kid.y === 0 ? GROUND_Y : kid.y : floorAt(kid.x, kid.z, kidLevel())) + (kid.jumpY || 0) + HAT_Y;
  // G: off the head and away, in a spinning arc, about four metres ahead.
  const tossHat = () => tossSet(currentOutfit());
  const canToss = () => hasKid() && inHouse() && !kid.seated;
  // Any set out of the bag; the one being worn leaves the kid in the plain red shirt.
  function tossSet(hatId) {
    if (!isEnabled() || !outfitOf(hatId) || !owned().has(hatId) || !canToss()) return null;
    const face = finite(kid.face) ? kid.face : 0, sx = Math.sin(face), cz = Math.cos(face), run = finite(kid.vx) && finite(kid.vz) ? .5 : 0;
    manual = true;
    if (currentOutfit() === hatId) putOn(0);
    const ev = release(hatId, kid.x + sx * .35, headY(), kid.z + cz * .35, sx * 4.6 + run * (kid.vx || 0), 4.7, cz * 4.6 + run * (kid.vz || 0));
    jingle([1, 2], .09);
    return ev;
  }
  // The hat worn until now hops off to whichever side is free.
  function popOff(hatId) {
    const face = finite(kid.face) ? kid.face : 0, y = headY(), level = kidLevel();
    const side = [-1, 1].map(s => [Math.cos(face) * s, -Math.sin(face) * s]).find(([a, b]) => openAt(kid.x + a * 1.15, kid.z + b * 1.15, level)) || [0, 0];
    return release(hatId, kid.x, y, kid.z, side[0] * 1.15, 2.6, side[1] * 1.15);
  }
  function wear(hatId) {
    const before = currentOutfit();
    unlock(hatId);
    putOn(hatId);
    if (before && before !== hatId) popOff(before);
  }
  function takeHat(dropId) {
    const d = drops.get(dropId);
    if (!isEnabled() || !d || !d.rest || !hasKid()) return false;
    manual = true;
    drops.delete(dropId);
    tell({ type: 'take', dropId, hatId: d.hatId, room: d.room });
    wear(d.hatId);
    burst(d.x, d.y + .4, d.z, 14, 1.5);
    jingle([2, 3], .09);
    return true;
  }
  function unbox(id) {
    const b = boxes.find(v => v.id === id);
    if (!isEnabled() || !b || b.opened || boxAt(b).p < 1 || !hasKid()) return false;
    manual = true;
    b.opened = true;
    b.openAge = 0;
    taken.add(id);
    lastGift = b.hatId;
    tell({ type: 'unbox', boxId: id, hatId: b.hatId, room: HOUSE });
    wear(b.hatId);
    burst(b.x, b.y + .5, b.z, 46, 3.2);
    jingle([0, 1, 2, 3, 2]);
    showCard(outfitOf(b.hatId));
    return true;
  }
  // A friend's hat or gift. Anything malformed is ignored.
  function applyRemoteHatEvent(ev) {
    if (!isEnabled() || !ev || typeof ev !== 'object') return false;
    if (ev.type === 'reset') { clearPlaza(); closeCard(); return true; }
    if (ev.type === 'santa') return arrive(ev.gifts, { opened: ev.opened, still: !!ev.late });
    if (ev.type === 'unbox') {
      const b = boxes.find(v => v.id === ev.boxId);
      if (plan.some(g => g.id === ev.boxId)) taken.add(ev.boxId);    // perhaps still up in the sleigh here
      if (!b || b.opened) return false;
      const q = boxAt(b);
      b.opened = true;
      b.openAge = 0;
      burst(q.x, q.y + .5, q.z, 30, 2.8);
      return true;
    }
    if (typeof ev.dropId !== 'string' || !ev.dropId || ev.dropId.length > 64) return false;
    if (ev.type === 'take') {
      const d = drops.get(ev.dropId);
      if (!d) return false;
      drops.delete(ev.dropId);
      burst(d.x, d.y + .4, d.z, 12, 1.3);
      return true;
    }
    if (ev.type !== 'drop' || drops.has(ev.dropId) || !outfitOf(ev.hatId) || ![ev.x, ev.y, ev.z].every(finite)) return false;
    if (ev.room !== undefined && ev.room !== HOUSE) return false;
    const v = (n, most) => finite(n) ? clamp(n, -most, most) : 0;
    launch({ dropId: ev.dropId, hatId: ev.hatId, room: HOUSE, x: clamp(ev.x, -160, 160), y: clamp(ev.y, GROUND_Y, 14), z: clamp(ev.z, -60, 100),
      vx: v(ev.vx, 9), vy: v(ev.vy, 9), vz: v(ev.vz, 9), fromName: typeof ev.fromName === 'string' ? ev.fromName.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim().slice(0, 24) : '' }, false);
    return true;
  }
  function stepDrop(d, dt) {
    d.age += dt;
    if (d.rest) return;
    for (let left = dt; left > 1e-6 && !d.rest; left -= 1 / 60) {          // small steps: walls stay walls at any frame rate
      const h = Math.min(left, 1 / 60);
      d.vy -= GRAVITY * h;
      const nx = d.x + d.vx * h, nz = d.z + d.vz * h;
      if (openAt(nx, nz, d.level)) { d.x = nx; d.z = nz; }
      // Over the balustrade, high enough: down into the rotunda, to a friend on the ground floor.
      else if (d.level === 1 && d.y > UPPER_Y + 1.15 && Math.abs(nx) < 7.2 && Math.abs(nz) < 8.6) { d.x = nx; d.z = nz; if (openAt(nx, nz, 0) && Math.abs(nx) < 6 && Math.abs(nz) < 7.4) d.level = 0; }
      else if (!openAt(d.x, d.z, d.level)) {                              // starting tight against a wall: drift toward the thrower's free side
        d.x = nx; d.z = nz;
        if (d.age > .5) settle(d);
      } else if (openAt(d.x, nz, d.level)) { d.vx *= -.35; d.z = nz; }
      else if (openAt(nx, d.z, d.level)) { d.vz *= -.35; d.x = nx; }
      else { d.vx *= -.35; d.vz *= -.35; }
      d.y += d.vy * h;
      const floor = floorAt(d.x, d.z, d.level);
      if (d.y <= floor && d.vy < 0) {
        d.y = floor;
        if (d.vy < -1.6) { d.vy *= -.26; d.vx *= .4; d.vz *= .4; } else land(d);
      }
    }
    d.spin += dt * 11;
    if ((d.dust += dt) > .022 && !calm()) { d.dust = 0; for (let i = 0; i < 2; i++) spark(d.x, d.y + .15, d.z, (noise(++sparkSerial) - .5) * .7, .3, (noise(sparkSerial + 50) - .5) * .7, .9, .13); }
  }
  // Nudge a hat out of a wall or a table to the nearest spot where it can be reached.
  function settle(d) {
    for (let r = .25; r < 4; r += .25) for (let k = 0; k < 16; k++) {
      const x = d.x + r * Math.cos(k / 16 * TAU), z = d.z + r * Math.sin(k / 16 * TAU);
      if (openAt(x, z, d.level)) { d.x = x; d.z = z; d.vx = d.vz = 0; return; }
    }
  }
  function land(d) {
    if (!openAt(d.x, d.z, d.level)) { settle(d); d.y = floorAt(d.x, d.z, d.level); }
    d.rest = true;
    d.vx = d.vy = d.vz = 0;
    d.age = 0;
    burst(d.x, d.y + .15, d.z, 12, 1.4);
    if (!d.own && d.from && hasKid() && inHouse() && kidLevel() === d.level && near2(kid.x, kid.z, d.x, d.z, 2.2)) {
      const push = typeof houseAlerts !== 'undefined' ? houseAlerts?.push : null;
      if (push) push({ id: 'xmas-hat', text: `🎁 ${d.from} 向你扔来「${outfitOf(d.hatId).short}」！按 E 捡起${currentOutfit() ? '互换' : ''}`, ttl: 5000 });
    }
  }
  const near2 = (x, z, a, b, r) => (x - a) ** 2 + (z - b) ** 2 < r * r;
  // What E does here: { id, kind, verb, prompt, run }, or null. An unopened gift comes first, then the nearest
  // lying hat, then the wishing bell.
  function nearest(x, z, room = typeof scene === 'undefined' ? HOUSE : scene) {
    if (!isEnabled() || !finite(x) || !finite(z) || room !== HOUSE) return null;
    const level = z > 21.5 ? 0 : kidLevel(), closest = (list, reach) => list.map(o => [Math.hypot(x - o.x, z - o.z), o]).filter(([d]) => d <= reach).sort((a, b) => a[0] - b[0])[0]?.[1];
    const box = z > 21.5 && closest(boxes.filter(b => !b.opened && boxAt(b).p >= 1), GIFT_REACH);
    if (box) {
      const mine = box.id === namedBox();
      return { id: 'xmas-gift-' + box.id, kind: 'gift', verb: '拆开礼物', prompt: `🎁 ${mine ? '写着你名字的礼物 · ' : ''}按 E 拆开圣诞礼物`, run: () => unbox(box.id) };
    }
    const hat = closest([...drops.values()].filter(d => d.rest && d.room === room && d.level === level), HAT_REACH);
    if (hat) {
      const swap = currentOutfit() > 0;
      return { id: 'xmas-hat-' + hat.dropId, kind: 'hat', verb: swap ? '互换套装' : '捡起套装', prompt: `${outfitOf(hat.hatId).short} · 按 E ${swap ? '互换' : '捡起'}`, run: () => takeHat(hat.dropId) };
    }
    if (z <= 21.5 || flying() || Math.hypot(x - BELL.x, z - BELL.z) > BELL.reach) return null;
    return { id: 'xmas-bell', kind: 'bell', verb: '唤圣诞老人', prompt: '🔔 圣诞许愿铃 · 按 E 呼唤圣诞老人送礼物', run: () => summonSanta() };
  }
  // With friends in the house each has one box with their name on it (it only shines brighter); alone, none.
  function namedBox() {
    const c = company();
    if (!c.together) return 0;
    const at = [...new Set(c.list.map(p => p?.peerId).filter(id => typeof id === 'string' && id))].sort().indexOf(c.self);
    return at >= 0 && at < gifts ? at + 1 : 0;
  }
  const flying = () => !!santa;
  // Santa sets off with these gifts. still: somebody who walked in later finds them already on the plaza.
  function arrive(list, { opened = [], still = false } = {}) {
    const ids = new Set();
    plan = (Array.isArray(list) ? list : []).filter(g => g && Number.isInteger(g.id) && !ids.has(g.id) && ids.add(g.id)
      && !!outfitOf(g.hatId) && !!GIFT_SPOTS[g.spot]).map(({ id, hatId, spot }) => ({ id, hatId, spot }));
    taken.clear();
    for (const id of Array.isArray(opened) ? opened : []) taken.add(id);
    closeCard();
    santa = null;
    boxes = [];
    gifts = plan.length;
    arrived = gifts > 0;
    if (!gifts) return true;
    summons++;
    // Reduced motion: no flight across the sky, the gifts are simply there.
    if (still || calm()) plan.forEach((g, k) => letGo(g, k, true)); else santa = { t: 0, rang: 0, let: 0 };
    jingle([0, 1, 2, 3, 0, 1, 2, 3]);
    return true;
  }
  function summonSanta() {
    if (!isEnabled() || flying()) return false;
    if (!maySummon()) { hostOnlyNote(); return false; }
    manual = true;
    const list = Array.from({ length: giftCount() }, (_, k) => ({ id: k + 1, hatId: k % 4 + 1, spot: k }));
    arrive(list);
    tell({ type: 'santa', count: list.length, gifts: list });
    return true;
  }
  // What a friend arriving now should find: the gifts not yet unwrapped.
  const santaGifts = () => plan.filter(g => !taken.has(g.id)).map(g => ({ ...g }));
  // Half a second apart; a bigger crowd's gifts tumble out faster, all of them over the plaza.
  const dropTime = n => DROP_AT + n * Math.min(DROP_GAP, 3 / Math.max(1, gifts - 1));
  function letGo(g, n, still = false) {
    if (taken.has(g.id)) return;
    const [x, z] = GIFT_SPOTS[g.spot];
    boxes.push({ id: g.id, hatId: g.hatId, let: dropTime(n), x, y: GROUND_Y + .05, z, age: 0, still, opened: false, openAge: 0, down: still });
  }
  // Once per frame. Santa never comes by himself: only when somebody calls him.
  function tick(dt, state) {
    if (!isEnabled() || !(dt > 0) || !finite(dt)) return;
    if (santa) {
      santa.t += dt;
      if (santa.rang < 1 && santa.t >= 4.6) { santa.rang = 1; jingle([0, 1, 2, 3, 2, 1]); }
      while (santa.let < gifts && santa.t >= dropTime(santa.let)) { letGo(plan[santa.let], santa.let); santa.let++; }
      if (santa.t >= FLIGHT_S) santa = null;
    }
    for (const b of boxes) {
      b.age += dt;
      if (b.opened) b.openAge += dt;
      else if (!b.down && b.age >= FALL_S) { b.down = true; burst(b.x, b.y + .2, b.z, 18, 2); if (b.id === 1) jingle([2, 1]); }
    }
    if (boxes.some(b => b.openAge > 1.4)) boxes = boxes.filter(b => b.openAge <= 1.4);
    for (const d of drops.values()) stepDrop(d, dt);
    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i];
      if ((s.age += dt) >= s.life) { sparks.splice(i, 1); continue; }
      s.vy -= 2.6 * dt;
      s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt;
      s.vx *= 1 - 1.6 * dt; s.vz *= 1 - 1.6 * dt;
    }
  }
  function spark(x, y, z, vx, vy, vz, life, size) {
    if (sparks.length < 260) sparks.push({ x, y, z, vx, vy, vz, life, size, age: 0 });
  }
  function burst(x, y, z, n, power) {
    if (calm()) return;
    for (let i = 0; i < n; i++) {
      const a = i / n * TAU + noise(++sparkSerial), v = power * (.35 + .65 * noise(sparkSerial + 9));
      spark(x, y, z, v * .7 * Math.cos(a), v * (.5 + .7 * noise(sparkSerial + 17)), v * .7 * Math.sin(a), .7 + .8 * noise(sparkSerial + 31), .1 + .12 * noise(sparkSerial + 43));
    }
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
  function jingle(notes, gap = .19) {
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
          const osc = audio.createOscillator(), gain = audio.createGain(), when = start + i * gap;
          osc.type = 'sine';
          osc.frequency.value = BELLS[n] * ratio;
          gain.gain.setValueAtTime(.0001, when);
          gain.gain.exponentialRampToValueAtTime(peak, when + .008);
          gain.gain.exponentialRampToValueAtTime(.0001, when + length);
          osc.connect(gain);
          gain.connect(audio.destination);
          osc.start(when);
          osc.stop(when + length + .03);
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
    make('div', body, 'xmas-card-gift', `礼盒里是「${o.icon} ${o.name}」，已经穿上了`);
    const note = make('div', body, 'xmas-card-note');
    for (const [key, text] of [['Tab', '打开背包换装'], ['G', '扔给朋友'], ['E', '捡起互换']]) { make('kbd', note, '', key); make('span', note, '', text); }
    if (typeof setTimeout === 'function') cardTimer = setTimeout(closeCard, 10000);
    return true;
  }

  // ------------------------------------------------------------ the bag (Tab): what this player has found
  // An open <dialog>, so the house already knows the cursor is needed and nothing walks or shoots under it. immersion.js
  // decides when Tab may open it. A new kind of clothes is one more shelf here.
  const SHELVES = Object.freeze([{ title: '圣诞套装', sets: OUTFITS }]);
  let bag = null, bagBar = null;
  function openBag() {
    if (bag || !isEnabled() || typeof document === 'undefined' || !document.body?.appendChild) return false;
    closeCard();
    bag = document.createElement('dialog');
    bag.id = 'xmasBag';
    bag.setAttribute('open', '');
    bag.setAttribute('aria-label', '背包');
    bag.addEventListener('pointerdown', e => { if (e.target === bag) closeBag(); });
    bagBar = document.createElement('div');
    bagBar.className = 'bag-bar';
    bag.appendChild(bagBar);
    document.body.appendChild(bag);
    renderBag();
    return true;
  }
  function closeBag() {
    if (!bag) return false;
    const old = bag;
    bag = bagBar = null;
    old.remove();
    return true;
  }
  const wearFromBag = id => { if (id !== currentOutfit() && setOutfit(id)) jingle([id ? 2 : 1], .09); };
  // Out of the bag and onto the floor in front of you: the bag closes so you see it fly.
  function tossFromBag(id) {
    if (!canToss() || !owned().has(id)) return null;
    closeBag();
    return tossSet(id);
  }
  function renderBag() {
    if (!bag || !bagBar) return;
    const focused = document.activeElement?.dataset?.slot, worn = currentOutfit(), throwable = canToss();
    const make = (tag, parent, cls, text) => {
      const el = document.createElement(tag);
      if (cls) el.className = cls;
      if (text) el.textContent = text;
      parent.appendChild(el);
      return el;
    };
    bagBar.replaceChildren();
    let first = null, back = null;
    const press = (parent, cls, slot, run) => {
      const b = make('button', parent, cls);
      b.type = 'button';
      b.dataset.slot = slot;
      if (run) b.addEventListener('click', run); else b.disabled = true;
      if (slot === focused) back = b;
      return b;
    };
    for (const shelf of SHELVES) {
      const head = make('div', bagBar, 'bag-head');
      make('strong', head, '', '🎒 背包');
      make('span', head, 'bag-tab', `${shelf.title} · 已收集 ${shelf.sets.filter(o => owned().has(o.id)).length}/${shelf.sets.length}`);
      const row = make('div', bagBar, 'bag-row');
      [{ id: 0, name: '经典红衫' }, ...shelf.sets].forEach((o, i) => {
        const found = !o.id || owned().has(o.id), on = found && worn === o.id;
        const slot = make('div', row, 'bag-slot' + (on ? ' on' : '') + (found ? '' : ' locked'));
        const b = press(slot, 'bag-wear', 'wear' + o.id, found ? () => wearFromBag(o.id) : null);
        b.setAttribute('aria-pressed', String(on));
        make('kbd', b, '', String(i + 1));
        const art = make('canvas', b, 'bag-art');
        art.width = 176; art.height = 168;
        paintSet(art, found ? o.id : -1);
        make('b', b, '', found ? o.name : '？ 未解锁');
        make('small', b, '', !found ? '等圣诞老人空投拆盲盒' : on ? '✓ 正穿着' : o.id ? '点击换上' : '换回平时的衣服');
        if (on) first = b;
        if (o.id && found) {
          const t = press(slot, 'bag-toss', 'toss' + o.id, throwable ? () => tossFromBag(o.id) : null);
          t.textContent = on ? '扔出 (G)' : '扔出';
          if (!throwable) t.title = '走到大厅或小镇里才能扔';
        }
      });
      make('div', row, 'bag-slot soon', '更多衣橱\n敬请期待');
    }
    make('p', bagBar, 'bag-note', (throwable ? '按 G 可把当前套装扔给朋友互换' : '走到大厅或小镇里，按 G 可把当前套装扔给朋友互换') + ' · Tab / Esc 关闭');
    (back || first)?.focus?.();
  }
  // Every key while the bag is open: 1..5 wear, G throws, arrows move, Enter and Space press, Tab and Esc close.
  function bagKey(e) {
    if (!bag) return false;
    e.stopImmediatePropagation?.();
    if (e.metaKey || e.ctrlKey || e.altKey) return true;
    if (['Enter', 'NumpadEnter', 'Space'].includes(e.code)) return true;
    e.preventDefault?.();
    if (e.repeat && !/^Arrow/.test(e.code)) return true;
    if (e.code === 'Tab' || e.code === 'Escape') closeBag();
    else if (e.code === 'KeyG') tossFromBag(currentOutfit());
    else if (/^(Digit|Numpad)[1-5]$/.test(e.code)) wearFromBag(Number(e.code.slice(-1)) - 1);
    else if (/^Arrow/.test(e.code)) {
      const list = [...(bag.querySelectorAll?.('button') || [])].filter(b => !b.disabled), at = list.indexOf(document.activeElement);
      list[at < 0 ? 0 : (at + (/Right|Down/.test(e.code) ? 1 : list.length - 1)) % list.length]?.focus();
    }
    return true;
  }
  // The kid in each set, painted for its slot. id 0: the plain clothes; -1: a wrapped mystery.
  function paintSet(canvas, id) {
    const g = canvas.getContext?.('2d');
    if (!g) return;
    const L = LOOKS[id - 1], disc = (x, y, r, c) => { g.fillStyle = c; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill(); };
    const shape = (c, ...pts) => { g.fillStyle = c; g.beginPath(); pts.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.closePath(); g.fill(); };
    const block = (c, x, y, w, h, r = 6) => { g.fillStyle = c; g.beginPath(); if (g.roundRect) g.roundRect(x, y, w, h, r); else g.rect(x, y, w, h); g.fill(); };
    const sparkle = (x, y, r, c = GOLD) => shape(c, ...Array.from({ length: 10 }, (_, i) => { const a = i / 10 * TAU - Math.PI / 2, q = i % 2 ? r * .45 : r; return [x + q * Math.cos(a), y + q * Math.sin(a)]; }));
    const fluff = (x0, x1, y, r, c = SNOW) => { for (let x = x0; x <= x1 + .1; x += (x1 - x0) / Math.max(1, Math.round((x1 - x0) / (r * 1.1)))) disc(x, y, r, c); };
    g.clearRect(0, 0, 176, 168);
    g.lineJoin = g.lineCap = 'round';
    if (id < 0) {
      block('#4a3226', 48, 58, 80, 82, 8); block('#5a3d2e', 42, 46, 92, 22, 6);
      block('#7d6040', 82, 46, 12, 94, 2);
      g.strokeStyle = '#7d6040'; g.lineWidth = 7;
      for (const s of [-1, 1]) { g.beginPath(); g.ellipse(88 + s * 15, 34, 14, 9, s * -.5, 0, TAU); g.stroke(); }
      g.fillStyle = '#f0c45a'; g.font = '700 56px Georgia, serif'; g.textAlign = 'center'; g.fillText('？', 88, 122);
      return;
    }
    const coat = L?.coat || (typeof world !== 'undefined' && world?.shirt) || '#e52521', skin = SKIN;
    if (id === 3 || id === 4) shape(id === 3 ? PALE : '#1a2352', [62, 86], [114, 86], [132, 146], [44, 146]);
    if (id === 4) for (const s of [-1, 1]) for (let k = 0; k < 4; k++) { g.save(); g.translate(88 + s * 26, 94 + k * 5); g.rotate(s * (-.75 + k * .36)); g.fillStyle = k % 2 ? CREAM : SNOW; g.beginPath(); g.ellipse(s * 24, 0, 28 - k * 3, 6, 0, 0, TAU); g.fill(); g.restore(); }
    for (const s of [-1, 1]) { block(L?.legs || '#2447c9', 88 + (s < 0 ? -22 : 2), 130, 20, 22, 4); block(L?.boot || '#6b3a12', 88 + (s < 0 ? -25 : 1), 146, 24, 16, 6); }
    for (const s of [-1, 1]) { g.save(); g.translate(88 + s * 31, 90); g.rotate(s * -.2); block(coat, -9, 0, 18, 42, 8); disc(0, 45, 9, L?.mitt || skin); if (L) block(L.trim, -11, 32, 22, 9, 4); g.restore(); }
    shape(coat, [62, 90], [70, 84], [106, 84], [114, 90], [id === 1 || id > 2 ? 118 : 113, 138], [id === 1 || id > 2 ? 58 : 63, 138]);
    block(skin, 62, 38, 52, 46, 6);
    if (!id) { block('#6b3a12', 58, 30, 60, 16, 4); block('#ffd23f', 59, 22, 58, 14, 5); block('#ffd23f', 70, 34, 48, 6, 3); }
    for (const x of [76, 95]) block('#16121c', x, 56, 6, 10, 2);
    block('#b0402a', 81, 73, 14, 4, 2);
    if (id === 1) {
      block(SNOW, 83, 88, 10, 50, 4); block(COAL, 60, 108, 56, 10, 2); g.strokeStyle = GOLD; g.lineWidth = 4; g.strokeRect(80, 106, 16, 14);
      fluff(60, 116, 138, 6); fluff(66, 110, 87, 7);
      shape(CRIMSON, [60, 36], [70, 12], [92, 2], [118, 14], [132, 34], [122, 38], [108, 24], [114, 36]); fluff(60, 116, 38, 7); disc(128, 40, 8, SNOW);
    } else if (id === 2) {
      shape(BERRY, [62, 92], [70, 84], [106, 84], [114, 92], [113, 98], [62, 98]);
      for (let i = 0; i < 7; i++) { sparkle(66 + i * 7.4, 109, 4.4, CREAM); block(CREAM, 64 + i * 7.4, 92, 3.5, 3.5, 0); block(BERRY, 64 + i * 7.4, 120, 4, 4, 0); }
      block(CREAM, 62, 130, 52, 9, 3); block(BERRY, 68, 80, 40, 9, 4); for (let i = -2; i <= 2; i++) disc(88 + i * 8, 91 - Math.abs(i), i ? 3.6 : 5, GOLD);
      block(HIDE, 60, 26, 56, 16, 7); block(CRIMSON, 59, 37, 58, 7, 3); disc(88, 67, 6, RUBY);
      g.strokeStyle = CHAMPAGNE; g.lineWidth = 5; for (const s of [-1, 1]) { g.beginPath(); g.moveTo(88 + s * 14, 27); g.lineTo(88 + s * 26, 14); g.lineTo(88 + s * 30, 3); g.moveTo(88 + s * 25, 15); g.lineTo(88 + s * 40, 11); g.stroke(); disc(88 + s * 30, 3, 3.4, FAIRY); disc(88 + s * 41, 11, 3.4, FAIRY); }
    } else if (id === 3) {
      block(SNOW, 83, 90, 10, 48, 4); for (const y of [101, 114, 127]) disc(88, y, 4.6, '#ffcf6b'); fluff(60, 116, 138, 6);
      for (let i = 0; i < 6; i++) block(i % 2 ? SNOW : CRIMSON, 64 + i * 8, 81, 8, 11, 2); for (let i = 0; i < 4; i++) block(i % 2 ? SNOW : CRIMSON, 98, 90 + i * 8, 11, 8, 1);
      block(COAL, 52, 34, 72, 9, 4); block(COAL, 66, 3, 44, 34, 4); block(CRIMSON, 66, 25, 44, 9, 0); block(GOLD, 82, 24, 11, 11, 2); fluff(70, 106, 4, 5);
      shape(PINE, [98, 25], [112, 16], [110, 28]); disc(101, 25, 3.4, RUBY);
    } else if (id === 4) {
      shape(PEARL, [76, 85], [100, 85], [95, 112], [81, 112]); g.strokeStyle = GOLD; g.lineWidth = 2.5; g.beginPath(); g.moveTo(76, 85); g.lineTo(81, 112); g.lineTo(95, 112); g.lineTo(100, 85); g.stroke();
      sparkle(88, 98, 9); block(GOLD, 60, 112, 56, 7, 2); block(GOLD, 58, 134, 60, 4, 2); for (const s of [-1, 1]) block(GOLD, 88 + s * 30 - 9, 86, 18, 7, 4); block(PEARL, 70, 80, 36, 8, 4);
      block('#6b3a12', 60, 32, 56, 12, 4); g.strokeStyle = GOLD; g.lineWidth = 3; g.beginPath(); g.moveTo(61, 42); g.lineTo(115, 42); g.stroke(); sparkle(88, 40, 8);
      g.strokeStyle = FAIRY; g.lineWidth = 6; g.beginPath(); g.ellipse(88, 14, 32, 8, 0, 0, TAU); g.stroke();
    }
  }

  // ------------------------------------------------------------ what is solid
  const SOLID = Object.freeze([[TREE.x, TREE.z, TREE.r], [BELL.x, BELL.z, BELL.r], [STALL.x, STALL.z, STALL.r],
    [-ARCH.half, ARCH.z, .22], [ARCH.half, ARCH.z, .22], ...SNOWMEN.map(([x, z]) => [x, z, .46]), ...DEER.map(([x, z, , , , r]) => [x, z, r])].map(d => Object.freeze(d)));
  const solidAt = (x, z, r) => SOLID.some(([cx, cz, cr]) => near2(x, z, cx, cz, cr + r));
  // Someone already standing inside (the season was just switched on) may always walk out.
  const stops = ([cx, cz, cr], x, z, r) => Math.hypot(x - cx, z - cz) < cr + r && !(hasKid() && Math.hypot(kid.x - cx, kid.z - cz) < cr + r - .02);
  function blocks(x, z, r = .45) {
    if (!isEnabled() || !finite(x) || !finite(z) || z <= 21.5) return false;
    return SOLID.some(d => stops(d, x, z, r));
  }
  // The hall tree, for the hall's own floor (house-levels.js hall1F); ground floor only.
  const hallBlocks = (x, z, r = .45) => isEnabled() && finite(x) && finite(z) && stops([HALL_TREE.x, HALL_TREE.z, HALL_TREE.r], x, z, r);

  // ------------------------------------------------------------ drawing
  const OPTS = Object.freeze({ group: 'xmas', layer: 'base' });
  // name: [items, cut-away group]. A piece on a wall leaves with that wall in the cut-away view.
  const OUTSIDE = Object.freeze({ tree: [treeItems], court: [courtItems], stall: [stallItems], street: [streetItems], gable: [gableItems, 'hall-ceil'] });
  const INSIDE = Object.freeze({ salon: [hallTreeItems], hearth: [hearthItems, 'hall-west'], balcW: [() => balconyItems(-1), 'hall-balc-w'], balcE: [() => balconyItems(1), 'hall-balc-e'],
    bridgeN: [() => bridgeItems(-1), 'hall-bridge-n'], bridgeS: [() => bridgeItems(1), 'hall-bridge-s'], stairW: [() => stairItems(-1), 'hall-stair-w'], stairE: [() => stairItems(1), 'hall-stair-e'],
    post1: [() => postItems(4.32, -10.75, 1), 'hall-arch1'], post2: [() => postItems(6.45, 10.75, -1), 'hall-arch2'], door: [archItems, 'hall-south'] });
  const PROPS = Object.freeze({ sleigh: [sleighItems], ...Object.fromEntries(Array.from({ length: GAITS }, (_, k) => ['deer' + k, [() => deerItems(k)]])),
    ...Object.fromEntries([0, 1, 2, 3].flatMap(i => [['box' + i, [() => boxItems(i, false)]], ['lid' + i, [() => boxItems(i, true)]]])), chute: [chuteItems],
    ...Object.fromEntries([1, 2, 3, 4].flatMap(i => [['hat' + i, [() => hatItems(i)]], ['coat' + i, [() => coatItems(i)]],
      ['arm' + i, [() => armItems(i)]], ['leg' + i, [() => legItems(i)]], ['lap' + i, [() => legItems(i, true)]], ...(i === 2 ? [] : [['skirt' + i, [() => skirtItems(i)]]]), ['boot' + i, [() => bootItems(i)]], ['fold' + i, [() => foldItems(i)]]])), nose: [noseItems] });
  const ALL = { ...OUTSIDE, ...INSIDE, ...PROPS };
  const built = new Map();                                  // name -> { batch, glints }
  // Builds a piece and notes where its fairy lights are. Props move, so their lights are not kept.
  function make(name) {
    const list = glints = [];
    try { return { items: ALL[name][0](), glints: PROPS[name] ? [] : list }; } finally { glints = null; }
  }
  function piece(name) {
    let p = built.get(name);
    if (!p) { const m = make(name); built.set(name, p = { batch: createStaticBatch(m.items), glints: m.glints, group: ALL[name][1] }); }
    return p;
  }
  // For house-warm.js: one piece a slice during the loading screen instead of on first sight.
  const warmSteps = () => live() ? Object.keys(ALL).map(name => () => { piece(name); }) : [];
  const show = (name, model, shine = 0) => { const p = piece(name); return drawBatch(p.batch, model, shine, p.group ? { group: p.group } : OPTS); };
  const roof = () => typeof roofShown !== 'function' || roofShown('hall-ceil');
  const lamps = () => { const v = typeof houseTown !== 'undefined' ? houseTown.lampLevel?.() : 1; return finite(v) ? clamp01(v) : 1; };
  const cutAway = group => !!group && typeof cutawayState !== 'undefined' && !!cutawayState?.hiddenGroups?.has(group);
  // A soft round pool of light on the floor (room.js turns 'town' lights into soft pools).
  function pool(x, y, z, size, color, alpha, deep = size) {
    if (typeof addLight === 'function' && alpha > .01) addLight(QUAD, chain(translate(x, y, z), scale(size, 1, deep)), color, alpha, 'town');
  }
  const WARM = Object.freeze([1, .74, .38]), GILT = Object.freeze([1, .82, .5]), COLD = Object.freeze([.5, .74, 1]);
  let boards = null;
  // Hand-painted boards: the greeting on the manor's balcony, and the stall's counter.
  function drawBoards() {
    if (typeof paint !== 'function' || typeof QUAD === 'undefined') return 0;
    const board = (w, h, big, small, ink, back) => paint(w, h, (g, W, H) => {
      g.fillStyle = back; g.fillRect(0, 0, W, H);
      g.strokeStyle = '#e9bd55'; g.lineWidth = H * .035; g.strokeRect(H * .07, H * .07, W - H * .14, H - H * .14);
      g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = ink;
      g.font = `700 ${Math.round(H * .4)}px "Songti SC", "Noto Serif SC", serif`; g.fillText(big, W / 2, H * .4);
      g.font = `600 ${Math.round(H * .17)}px Georgia, serif`; g.fillStyle = '#ffe3a0'; g.fillText(small, W / 2, H * .75);
    });
    boards ??= [board(640, 190, '圣 诞 快 乐', 'MERRY  CHRISTMAS', '#fff3dc', '#7c1522'), board(560, 170, '热可可 · 姜饼屋', 'HOT COCOA & GINGERBREAD', '#fff3dc', '#4a2c1c')];
    draw(QUAD, chain(translate(0, 5.84, 22.42), scale(2.3, .68, 1)), null, boards[0], .5, OPTS);
    draw(QUAD, chain(translate(STALL.x, GROUND_Y, STALL.z), rotY(STALL.yaw), translate(0, .56, .775), scale(1.62, .49, 1)), null, boards[1], .5, OPTS);
    return 2;
  }
  function drawOutdoor(t) {
    if (!live()) return 0;
    const now = calm() ? 0 : time(t), level = lamps(), G = GROUND_Y + .105, snow = typeof setSnow === 'function' ? setSnow : null;
    let n = 0;
    snow?.(0);                                                // this snow is modelled; the town keeps the shader's
    try {
      for (const name of ['tree', 'court', 'stall', 'street']) n += show(name);
      if (roof()) n += show('gable');
      n += drawBoards() + drawBoxes(now) + drawDrops(now, true);
    } finally { snow?.(typeof winterSnow === 'function' ? winterSnow() : 1); }
    const breath = 1 + .05 * Math.sin(now * .9), on = lerp(.07, 1, level);
    pool(TREE.x, G, TREE.z, 5.6 * breath, WARM, .44 * on);
    pool(TREE.x, G + .012, TREE.z, 3.0, GILT, .3 * on);
    pool(0, G, ARCH.z, 3.3, WARM, .32 * on, 2.2);
    pool(PLAZA.x, G + .02, PLAZA.z, 3.5, COLD, (.16 + .05 * Math.sin(now * 1.1)) * lerp(.3, 1, level));
    pool(STALL.x + 1.3, G, STALL.z + .8, 3.0, WARM, .42 * on);
    pool(BELL.x, G, BELL.z, 1.2, GILT, .3 * on);
    DEER.forEach(([x, z, , size]) => pool(x, G + .02, z, 1.7 * size, GILT, .3 * on));
    for (const s of [-1, 1]) pool(s * 4.4, G, 22.9, 2.6, WARM, .2 * on, 1.4);
    return n;
  }
  function drawBoxes(t) {
    let n = 0;
    for (const b of boxes) {
      const q = boxAt(b), i = b.hatId - 1, up = b.opened ? smooth(b.openAge / .5) : 0, gone = b.opened ? 1 - smooth((b.openAge - .8) / .55) : 1;
      if (gone < .02) continue;
      const tilt = q.p < 1 ? .14 * Math.sin(b.age * 1.8 + b.id * 1.7) : 0, squash = q.since > 0 && q.since < .4 ? .12 * Math.sin(q.since / .4 * Math.PI) : 0;
      const P = pose(ROOT, q.x, q.y + (q.p >= 1 && !b.opened ? .02 + .02 * Math.sin(t * 2 + b.id) : 0), q.z, 0, b.id * .8 + q.p * 2.2, tilt, gone);
      n += show('box' + i, matrix(P), .12) + show('lid' + i, matrix(pose(P, up * .3, .57 - squash + up * 1.1, up * .2, up * 1.9, 0, up * .8)), .12);
      const open = b.still ? 0 : q.p < 1 ? Math.min(1, b.age / .5) : 1 - smooth(q.since / .8);
      if (open > .03) n += show('chute', matrix(pose(P, 0, 0, 0, 0, 0, 0, open)));
      if (q.p >= 1) pool(q.x, GROUND_Y + .125, q.z, 1.15, GILT, .5 * gone);
    }
    return n;
  }
  function drawDrops(t, outside) {
    let n = 0;
    for (const d of drops.values()) {
      if (d.z > 21.5 !== outside) continue;
      const bob = d.rest ? HAT_FLOAT + .045 * Math.sin(t * 2.1 + d.x) : 0;
      const P = d.rest ? pose(ROOT, d.x, d.y + bob, d.z, 0, d.yaw + t * .55, .08, 1.12) : pose(ROOT, d.x, d.y + .2, d.z, d.spin, d.yaw, .3, 1.12);
      n += show('fold' + d.hatId, matrix(pose(P, 0, d.rest ? -.1 : -.3, 0)), .16);
      n += show('hat' + d.hatId, matrix(pose(P, 0, (d.rest ? .13 : -.07) - HAT_Y + (d.hatId === 4 ? -.02 : .02), 0)), .2);
      if (d.rest) pool(d.x, d.y + (outside ? .125 : .055), d.z, .85 + .06 * Math.sin(t * 2.1), GILT, .62);
    }
    return n;
  }
  function drawHall(t) {
    if (!live()) return 0;
    const now = calm() ? 0 : time(t);
    let n = 0;
    for (const name of Object.keys(INSIDE)) n += show(name);
    n += drawDrops(now, false);
    const fire = .8 + .12 * Math.sin(now * 7.3) + .08 * Math.sin(now * 12.7 + 1);
    pool(HALL_TREE.x, .06, HALL_TREE.z, 2.5, GILT, .34);
    if (!cutAway('hall-west')) { pool(-7.7, .072, 4.2, 2.5, [1, .5, .2], .42 * fire, 2.0); pool(-8.5, .085, 4.2, 1.1, [1, .62, .26], .4 * fire, 1.2); }
    return n;
  }
  function drawSanta() {
    if (!santa || !live()) return 0;
    let n = 0;
    const snow = typeof setSnow === 'function' ? setSnow : null;
    snow?.(0);
    try { for (const [name, P] of flightParts(santa.t)) n += show(name, matrix(P)); }
    finally { snow?.(typeof winterSnow === 'function' ? winterSnow() : 1); }
    return n;
  }

  // Everything that glows faces the eye and only ever adds light: one buffer of cards per tint, queued with
  // addLight() so it draws after the characters. Tints: warm gold, ruby, ice, white (snow),
  // the faint wide air-glow round the trees, the stall and the hearth, the beams over gifts, and steam.
  const TINTS = Object.freeze([[1, .74, .36], [1, .22, .2], [.55, .8, 1], [.94, .97, 1], [1, .7, .34], [1, .78, .42], [.9, .94, 1]].map(Object.freeze));
  const cards = TINTS.map(() => ({ data: new Float32Array(48 * 256), n: 0, mesh: null, cap: 0 }));
  const FLAKES = 460, SPAN = 28, TALL = 14, CARD = [[-1, -1, 0, 1], [1, -1, 1, 1], [1, 1, 1, 0], [-1, -1, 0, 1], [1, 1, 1, 0], [-1, 1, 0, 0]];
  function cardAt(c, x, y, z, R, U, w, h) {
    if ((c.n + 1) * 48 > c.data.length) { const more = new Float32Array(c.data.length * 2); more.set(c.data); c.data = more; }
    let o = c.n++ * 48;
    for (const [u, v, s, t] of CARD) {
      const a = u * w / 2, b = v * h / 2, d = c.data;
      d[o++] = x + R[0] * a + U[0] * b; d[o++] = y + R[1] * a + U[1] * b; d[o++] = z + R[2] * a + U[2] * b;
      d[o++] = 0; d[o++] = 1; d[o++] = 0; d[o++] = s; d[o++] = t;
    }
  }
  const wrap = (v, size) => v - Math.floor(v / size) * size;
  // Flakes live in a box that follows the eye; each keeps its own place in the world as it wraps.
  function flakeAt(i, eye, t) {
    const a = noise(i), b = noise(i + 300), c = noise(i + 600), sway = .5 * Math.sin(t * (.5 + a * .6) + i);
    return { x: eye.x - SPAN / 2 + wrap(a * SPAN + sway - eye.x + SPAN / 2, SPAN), y: eye.y - 5 + wrap(b * TALL - t * (.5 + c * .45) - eye.y + 5, TALL),
      z: eye.z - SPAN / 2 + wrap(c * SPAN + t * .22 - eye.z + SPAN / 2 + .4 * Math.cos(t * .5 + i), SPAN), s: .055 + .075 * noise(i + 900) ** 2 };
  }
  const falls = f => f.z >= 22 && f.y > GROUND_Y + .05;                       // never inside the house
  function eyeOf(cam) {
    const v = [cam?.eyeWorld, cam?.eye, cam].map(p => Array.isArray(p) || ArrayBuffer.isView(p) ? { x: p[0], y: p[1], z: p[2] } : p);
    return [...v, hasKid() ? { x: kid.x, y: 1, z: kid.z } : null].find(p => p && finite(p.x) && finite(p.y) && finite(p.z)) || null;
  }
  // Fills the cards for one frame and returns how many each tint has. No GL.
  function fillCards(cam, t) {
    const eye = eyeOf(cam);
    for (const c of cards) c.n = 0;
    if (!eye) return cards.map(c => c.n);
    const now = calm() ? 0 : time(t), M = cam?.cameraRotation, flat = [0, 1, 0];
    const R = M ? [M[0], M[1], M[2]] : [1, 0, 0], U = M ? [M[3], M[4], M[5]] : flat, F = M ? [-M[6], -M[7], -M[8]] : null;
    const glow = (tint, x, y, z, size, h = size, up = U, side = R) => {
      const dx = x - eye.x, dy = y - eye.y, dz = z - eye.z, far = Math.hypot(dx, dy, dz);
      if (far > 75 || far < .25 || F && dx * F[0] + dy * F[1] + dz * F[2] < -size) return;
      const k = Math.min(.14, far * .1) / far;                                 // a little toward the eye, out of the needles
      cardAt(cards[tint], x - dx * k, y - dy * k, z - dz * k, side, up, size, h);
    };
    // Fairy lights: each breathes at its own pace.
    const indoorsOnly = eye.z < 8;
    for (const [name, p] of built) {
      if (!p.glints.length || cutAway(p.group) || indoorsOnly && name in OUTSIDE || name === 'gable' || eye.z > 40 && name in INSIDE) continue;
      p.glints.forEach(([x, y, z, size, tint], i) => glow(tint, x, y, z, size * (.8 + .28 * Math.sin(now * (1.1 + noise(i) * 1.9) + i * 2.4))));
    }
    if (!indoorsOnly) {
      for (const [y, s] of [[2.6, 13], [6.2, 9.5], [10.1, 5]]) glow(4, TREE.x, GROUND_Y + y, TREE.z, s);
      glow(4, STALL.x, GROUND_Y + 1.7, STALL.z, 7);
      glow(4, PLAZA.x, GROUND_Y + 3, ARCH.z, 8);
    }
    if (eye.z < 40) for (const [x, y, z, s] of [[HALL_TREE.x, 2.2, HALL_TREE.z, 6], [-8.8, 1.2, 4.2, 5.5]]) glow(4, x, y, z, s);
    // Gifts: a tall soft beam over each; the one with your name stands higher.
    const mine = boxes.length ? namedBox() : 0, yaw = Math.atan2(eye.x, eye.z);
    for (const b of boxes) {
      const q = boxAt(b), a = Math.atan2(eye.x - q.x, eye.z - q.z), side = [Math.cos(a), 0, -Math.sin(a)], fade = b.opened ? 1 - smooth(b.openAge / .9) : 1;
      if (fade < .02) continue;
      if (q.p < 1) { glow(0, q.x, q.y + .3, q.z, 1.9); continue; }
      const tall = (b.id === mine ? 5.4 : 3.6) * (1 + .06 * Math.sin(now * 1.7 + b.id));
      glow(5, q.x, q.y + tall * .42, q.z, 1.15 * fade, tall, flat, side);
      glow(5, q.x, q.y + tall * .34, q.z, .5 * fade, tall * .8, flat, side);
      for (let k = 0; k < 6; k++) { const u = wrap(now * .28 + k / 6 + b.id * .13, 1), w = k * 2.4 + now * .7; glow(0, q.x + .42 * Math.cos(w), q.y + .3 + u * tall * .55, q.z + .42 * Math.sin(w), .17 * Math.sin(u * Math.PI) * fade + .01); }
    }
    for (const d of drops.values()) {
      if (!d.rest) { glow(0, d.x, d.y + .2, d.z, 1.5); continue; }
      const a = Math.atan2(eye.x - d.x, eye.z - d.z), side = [Math.cos(a), 0, -Math.sin(a)];
      glow(5, d.x, d.y + .75, d.z, 1.0, 2.1, flat, side);
      for (let k = 0; k < 5; k++) { const w = k / 5 * TAU + now * 1.3; glow(0, d.x + .5 * Math.cos(w), d.y + .2 + .14 * Math.sin(now * 2.2 + k * 1.9), d.z + .5 * Math.sin(w), .16); }
    }
    for (const s of sparks) glow(0, s.x, s.y, s.z, s.size * (1 - s.age / s.life) + .01);
    if (santa) {
      // Stardust on the wind behind the runners, and Rudolph's nose.
      for (let i = 0; i < 90; i++) {
        const back = santa.t - .1 - i * .035;
        if (back < 0) break;
        const f = flightAt(back), w = .4 + i * .022;
        glow(i % 7 === 3 ? 2 : 0, f.x + (noise(i) - .5) * w, f.y + .1 - i * .014 + (noise(i + 60) - .5) * w, f.z + (noise(i + 120) - .5) * w, (.5 - i * .0045) * (.6 + .4 * Math.sin(now * 13 + i * 2.7)));
      }
      const [, P] = flightParts(santa.t)[1];
      glow(1, ...at(P, [0, 1.62, 1.14]), 1.5);
      glow(1, ...at(P, [0, 1.62, 1.14]), .5);
    }
    if (eye.z < 24) {                                                          // candle motes drifting through the salon
      for (let i = 0; i < 46; i++) {
        const u = wrap(noise(i + 40) + now * (.008 + .008 * noise(i)), 1);
        glow(0, -8.6 + 15.4 * noise(i + 7) + .5 * Math.sin(now * .3 + i), .3 + 6.5 * u, -7 + 25 * noise(i + 90) + .5 * Math.cos(now * .24 + i * 2), .15 * Math.sin(u * Math.PI) * (.6 + .4 * Math.sin(now * 1.4 + i * 3)) + .01);
      }
      if (!cutAway('hall-west')) { const f = .85 + .15 * Math.sin(now * 8.1); glow(0, -9.35, .5, 4.2, 2.1 * f); glow(1, -9.4, .34, 4.2, 1.3 * f); }
    }
    for (let k = 0; k < 16; k++) {                                             // steam over the cocoa
      const u = wrap(now * .16 + k / 16, 1), s = Math.sin(STALL.yaw), c = Math.cos(STALL.yaw), [x, z] = [k % 2 ? .5 : -.1, .56];
      glow(6, STALL.x + c * x + s * z + .07 * Math.sin(now + k + u * 4), GROUND_Y + 1.25 + u * .85, STALL.z - s * x + c * z, (.2 + .5 * u) * Math.sin(u * Math.PI) + .01);
    }
    if (eye.z + SPAN / 2 >= 22) for (let i = 0; i < FLAKES; i++) { const f = flakeAt(i, eye, now); if (falls(f)) glow(3, f.x, f.y, f.z, f.s); }
    return cards.map(c => c.n);
  }
  function drawSnow(cam, t) {
    if (!live() || typeof addLight !== 'function' || typeof getSoftPool !== 'function' || typeof createDynamicBatch !== 'function') return 0;
    const soft = getSoftPool();
    if (!soft) return 0;
    fillCards(cam, t);
    const inside = hasKid() && kid.z < 21.5, level = inside ? .62 : lerp(.2, .88, lamps());
    const before = typeof drawOrigin !== 'undefined' ? { ...drawOrigin } : null;
    let n = 0;
    if (typeof setDrawOrigin === 'function') setDrawOrigin(0, 0, 0);
    cards.forEach((c, i) => {
      if (!c.n) return;
      c.mesh ||= createDynamicBatch();
      const view = c.data.subarray(0, c.n * 48);
      gl.bindBuffer(gl.ARRAY_BUFFER, c.mesh.buf);
      if (typeof glCache !== 'undefined') glCache.mesh = null;
      if (c.n <= c.cap) gl.bufferSubData(gl.ARRAY_BUFFER, 0, view);
      else { gl.bufferData(gl.ARRAY_BUFFER, c.data, gl.DYNAMIC_DRAW); c.cap = c.data.length / 48; }
      c.mesh.count = c.n * 6;
      if (addLight(c.mesh, IDENTITY, TINTS[i], [level, level, level, .8, .17 * (inside ? .8 : lerp(.12, 1, lamps())), .34, .13][i], 'xmas-glow', false, soft.tex)) n++;
    });
    if (before && typeof setDrawOrigin === 'function') setDrawOrigin(before.x, before.z, before.y);
    return n;
  }
  const IDENTITY = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

  // On a head (room.js drawKid and drawKidRig, avatars.js): the same hat that is thrown.
  function drawOutfit(id, baseMatrix, isFirstPerson = false) {
    if (isFirstPerson || !outfitOf(id) || !baseMatrix || !live()) return 0;
    const float = id === 4 && !calm() && typeof chain === 'function' && typeof translate === 'function' ? chain(baseMatrix, translate(0, .02 * Math.sin(time() * 2.2), 0)) : baseMatrix;
    return show('hat' + id, float) + (id === 2 ? show('nose', baseMatrix) : 0);
  }
  // The clothes, one joint matrix each: { torso, arms: [2], thighs: [2], shins: [2], folded: legs bent }. Returns 0 when nothing was
  // drawn (season off, first person, silhouettes): the caller then draws the plain body, otherwise it does not.
  function drawSuit(id, rig, isFirstPerson = false) {
    if (isFirstPerson || !outfitOf(id) || !rig?.torso || !live()) return 0;
    let n = show('coat' + id, rig.torso) + (id === 2 || rig.folded ? 0 : show('skirt' + id, rig.torso));
    for (const [name, joints] of [['arm', rig.arms], [rig.folded ? 'lap' : 'leg', rig.thighs], ['boot', rig.shins]]) for (const m of joints || []) n += show(name + id, m);
    return n;
  }

  return Object.freeze({
    DEFAULT_ENABLED, TREE, PLAZA, BELL, HALL_TREE, ARCH, STALL, SNOWMEN, DEER, SIGNS, GIFT_SPOTS, OUTFITS, isEnabled, setEnabled,
    warmSteps, drawOutdoor, drawSnow, drawHall, drawSanta, drawOutfit, drawSuit, tick, summonSanta, blocks, hallBlocks, nearest,
    currentOutfit, setOutfit, unlockedSets, resetSeasonExperience, isFresh, giftCount, assignOutfitForPlayer, tossHat, tossSet,
    openBag, closeBag, bagKey, isBagOpen: () => !!bag, takeHat, unbox, onHatEvent, applyRemoteHatEvent, maySummon, santaGifts,
    // For the tests: every piece as batch items, what the cards hold, where things fly.
    pieces: () => Object.keys(ALL), items: name => make(name).items, glints: name => make(name).glints, fillCards, flightAt,
    flakes: (eye, t) => Array.from({ length: FLAKES }, (_, i) => flakeAt(i, eye, t)).filter(falls),
    state: () => ({ enabled: isEnabled(), phase: santa ? 'flight' : boxes.length ? 'gifts' : 'idle', t: santa ? santa.t : 0,
      landed: boxes.filter(b => boxAt(b).p >= 1).length, boxes: boxes.map(b => ({ id: b.id, hatId: b.hatId, opened: b.opened, ...boxAt(b) })),
      drops: [...drops.values()].map(({ dropId, hatId, room, x, y, z, level, rest, own }) => ({ dropId, hatId, room, x, y, z, level, rest, own })),
      sparks: sparks.length, summons, lastGift, card: !!card, bag: !!bag, unlocked: unlockedSets() }),
  });
})();
if (typeof window !== 'undefined') window.houseChristmas = houseChristmas;
