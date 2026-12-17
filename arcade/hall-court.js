'use strict';
// 「七色光庭」B3: the hall's light, inlays and little secrets.
// The built architecture (arches, pergola, lantern, coffers, oculus wall) is the
// shared plan in colliders.js, drawn by house.js. This file adds what has no
// collider: the floor medallion, stained glass, sunbeams and pools of coloured
// light that follow houseSky's hour, the seven threshold mats that light up once
// their room has been visited, the star chandelier inside its collider proxy,
// bay signs, three orbit secrets and the museum plaque on the wooden base.
// Browser only (paint / mesh / addLight from room.js); house.js checks it exists.
// No storage, no network: visits are remembered for this world and this visit.
const hallCourt = (() => {
  // One jewel per room: the colour of its mat, glass and pool (and its town window).
  const JEWEL = Object.freeze({
    游戏室: '#ff7a6b', 音乐室: '#ffa04d', 回忆馆: '#ffc94f', 花园: '#8fdc6a',
    照片厅: '#56d0c4', 编程室: '#7fb2ff', 日记室: '#c49bff', 网络房: '#ff8fd0',
  });
  // Seven petals clockwise from north, each pointing at a door round the court. In the
  // two-storey hall 编程室 sits right above 照片厅 (E12), so the E0 petal goes to 网络房,
  // the real door on that bearing; 编程室 keeps its jewel mat up on the gallery.
  const COMPASS = Object.freeze(['花园', '日记室', '网络房', '照片厅', '回忆馆', '游戏室', '音乐室']);
  const ANGLE = name => COMPASS.indexOf(name) * 2 * Math.PI / 7;
  const COURT = Object.freeze({ cx: 0, cz: -1, size: 14, petalIn: 1.05, petalOut: 4.55, petalWidth: 1.9, field: 4.95 });
  const WINDOWS = (() => {
    const out = [];
    for (const s of [-1, 1]) for (const z of [-5.968, -2.656, .656, 3.968]) out.push({ x: s * 7, z, normal: [s, 0, 0] });
    for (const z of [-8, 6]) for (const x of [-3.96, 0, 3.96]) out.push({ x, z, normal: [0, 0, z < -1 ? -1 : 1] });
    return Object.freeze(out.map((w, i) => Object.freeze({ ...w, color: JEWEL[COMPASS[i % 7]] })));
  })();

  // Two-storey hall: the lantern rises LIFT, the star-hall roof ROOF_LIFT (colliders.js hallPlan).
  const LIFT = 3, ROOF_LIFT = 5.5, CHANDELIER_Y = 7.2;
  const mix = (a, b, t) => a + (b - a) * t;
  const clamp01 = v => Math.max(0, Math.min(1, v));
  const smooth = t => t * t * (3 - 2 * t);
  const hex3 = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
  const toHex = c => '#' + c.map(v => Math.round(clamp01(v) * 255).toString(16).padStart(2, '0')).join('');
  const mix3 = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
  const M = (c0, c1, c2, t) => new Float32Array([...c0, 0, ...c1, 0, ...c2, 0, ...t, 1]);
  const live = () => typeof gl !== 'undefined' && !!gl && typeof paint === 'function';
  const motion = () => typeof reducedMotion === 'function' && reducedMotion() ? 0 : (typeof clock === 'number' ? clock : 0);
  const ceilShown = () => typeof roofShown === 'function' && roofShown('hall-ceil') &&
    (typeof firstPerson !== 'undefined' && firstPerson || !!cutaway());

  // ------------------------------------------------------------ visits
  let seen = new Set(), seenWorld;
  // A new world starts with dark mats.
  function sameWorld() {
    const id = typeof world !== 'undefined' && world ? world.id : null;
    if (id !== seenWorld) { seen = new Set(); seenWorld = id; }
  }
  function track() {
    sameWorld();
    if (typeof menuOpen !== 'undefined' && menuOpen) return;
    const a = typeof currentArea === 'function' ? currentArea() : null;
    if (a && JEWEL[a.name]) seen.add(a.name);
  }
  function markVisited(name) { sameWorld(); if (JEWEL[name]) seen.add(name); return seen.has(name); }

  // ------------------------------------------------------------ light of the hour
  // A storybook table: soft morning pastels, noon gold, amber dusk, silver-indigo
  // moonlight. pastel = how much of the glass colour the pools keep.
  const KEYS = [
    [0, '#8f9cff', .5, .3], [5.2, '#a99cff', .32, .5], [6.6, '#ffc3d6', .62, 1], [8.5, '#ffe0b8', .86, .8],
    [11, '#ffd768', 1, .3], [14.5, '#ffd36a', .98, .35], [16.8, '#ffae55', .88, .55], [18.4, '#ff8d66', .62, .7],
    [19.6, '#9aa6ff', .45, .35], [24, '#8f9cff', .5, .3],
  ].map(([h, c, s, p]) => ({ h, c: hex3(c), s, p }));
  function lightState(hour) {
    const h = ((Number(hour) || 0) % 24 + 24) % 24;
    let i = 0;
    while (i < KEYS.length - 2 && KEYS[i + 1].h <= h) i++;
    const a = KEYS[i], b = KEYS[i + 1], t = smooth((h - a.h) / (b.h - a.h));
    const sky = typeof houseSky !== 'undefined' && houseSky.skyState ? houseSky.skyState(h) : null;
    const sun = sky ? sky.sunDir : [0, 1, 0], moon = sky ? sky.moonDir : [0, 1, 0];
    // The light comes from the sun by day and the moon by night, blended at dusk.
    const w = smooth(clamp01((sun[1] + .05) / .17));
    let dir = mix3(moon[1] > 0 ? moon : [0, 1, 0], sun, w);
    dir[1] = Math.max(dir[1], .25);
    const n = Math.hypot(...dir);
    dir = dir.map(v => v / n);
    return { hour: h, phase: sky ? sky.phase : 'day', tint: mix3(a.c, b.c, t), strength: mix(a.s, b.s, t),
      pastel: mix(a.p, b.p, t), dir, night: 1 - w, ambient: sky ? sky.ambient : 1, lamp: sky ? sky.lamp : 0 };
  }
  // Where light falling along -dir from height y lands, relative to its start.
  const landing = (dir, y) => [-dir[0] / dir[1] * y, -dir[2] / dir[1] * y];
  function poolOffset(L) {
    const [x, z] = landing(L.dir, 4.5), len = Math.hypot(x, z), cap = 4.2;
    return len > cap ? [x * cap / len, z * cap / len] : [x, z];
  }

  // The lantern's plaster takes the hour's light (house.js drawParts, tint 'sky').
  let washKey = null, wash = null;
  function tint(color) {
    const h = typeof houseSky !== 'undefined' && houseSky.hourNow ? houseSky.hourNow() : 12;
    const key = Math.round(h * 30);
    if (key !== washKey) {
      const L = lightState(h);
      // By night the moon's silver meets the lamps' warmth.
      wash = { c: mix3(L.tint, [1, .8, .55], .4 * L.lamp), amount: .16 + .3 * L.night + .12 * (1 - L.strength),
        dim: .7 + .3 * L.ambient };
      washKey = key;
      cache.clear();
    }
    if (!cache.has(color)) cache.set(color, toHex(mix3(hex3(color), wash.c, wash.amount).map(v => v * wash.dim)));
    return cache.get(color);
  }
  const cache = new Map();

  // ------------------------------------------------------------ meshes
  let PETAL = null, OCT = null;
  // Petal from its base (origin) to its tip (0,0,-1), widest past the middle;
  // the canvas medallion traces the same outline.
  const petalHalf = t => .5 * Math.sin(Math.PI * Math.pow(t, 1.35));
  function meshes() {
    if (PETAL || typeof mesh !== 'function') return !!PETAL;
    const up = [0, 1, 0], faces = [], N = 12;
    for (let i = 0; i < N; i++) {
      const t0 = i / N, t1 = (i + 1) / N, w0 = petalHalf(t0), w1 = petalHalf(t1);
      faces.push([up, [[-w0, 0, -t0], [w0, 0, -t0], [w1, 0, -t1], [-w1, 0, -t1]]]);
    }
    PETAL = mesh(faces);
    const oct = [], R = 1 / Math.cos(Math.PI / 8);
    for (let k = 0; k < 8; k++) {
      const a0 = (k - .5) * Math.PI / 4, a1 = (k + .5) * Math.PI / 4;
      oct.push([up, [[0, 0, 0], [R * Math.sin(a0), 0, R * Math.cos(a0)], [R * Math.sin(a1), 0, R * Math.cos(a1)], [0, 0, 0]]]);
    }
    OCT = mesh(oct);
    return true;
  }
  // A petal of the court flower (or the skylight rosette) in hall space.
  const petalModel = (cx, y, cz, angle, r0, len, width) => chain(
    translate(cx + Math.sin(angle) * r0, y, cz - Math.cos(angle) * r0), rotY(-angle), scale(width, 1, len));

  // ------------------------------------------------------------ textures
  const tex = {};
  function mipmapped(t) {
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    return t;
  }
  function petalPath(c, cx, cy, angle, r0, len, width, S) {
    // Same outline as the PETAL mesh, in canvas pixels (north up).
    c.beginPath();
    const pt = (t, side) => {
      const along = r0 + t * len, across = side * petalHalf(t) * width;
      return [cx + (Math.sin(angle) * along + Math.cos(angle) * across) * S,
        cy + (-Math.cos(angle) * along + Math.sin(angle) * across) * S];
    };
    for (let i = 0; i <= 24; i++) c.lineTo(...pt(i / 24, 1));
    for (let i = 24; i >= 0; i--) c.lineTo(...pt(i / 24, -1));
    c.closePath();
  }
  function star(c, x, y, r, inner = .45, points = 5, turn = -Math.PI / 2) {
    c.beginPath();
    for (let i = 0; i < points * 2; i++) {
      const a = turn + i * Math.PI / points, rr = i % 2 ? r * inner : r;
      c.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    }
    c.closePath();
  }
  function paintCourt(c, W, H, rug) {
    const S = W / COURT.size, cx = W / 2, cy = H / 2;
    const X = x => (x + 7) * S;
    // The hall floor (house.js): 1 m planks, the cream band, the rug and its lines.
    for (let i = 0; i < 14; i++) { c.fillStyle = i % 2 ? '#dca978' : '#d5a171'; c.fillRect(i * S, 0, S + 1, H); }
    c.fillStyle = '#ffdea3'; c.fillRect(X(-2.5), 0, 5 * S, H);
    c.fillStyle = rug; c.fillRect(X(-2.36), 0, 4.72 * S, H);
    c.fillStyle = '#f1cb92';
    for (const x of [-2.14, 2.14]) c.fillRect(X(x - .02), 0, .04 * S, H);
    const ring = (r, color, width) => { c.beginPath(); c.arc(cx, cy, r * S, 0, 2 * Math.PI); c.lineWidth = width * S; c.strokeStyle = color; c.stroke(); };
    const disc = (r, color) => { c.beginPath(); c.arc(cx, cy, r * S, 0, 2 * Math.PI); c.fillStyle = color; c.fill(); };
    // Brass rim and a cream mosaic band.
    disc(6.62, '#c98f3c');
    disc(6.5, '#f8ead0');
    ring(6.38, '#e3b25a', .05);
    ring(5.02, '#e3b25a', .05);
    const tiles = 70;
    for (let k = 0; k < tiles; k++) {
      const a = k * 2 * Math.PI / tiles, r = 5.72;
      c.save();
      c.translate(cx + Math.sin(a) * r * S, cy - Math.cos(a) * r * S);
      c.rotate(a);
      c.fillStyle = JEWEL[COMPASS[k % 7]];
      c.globalAlpha = .82;
      c.fillRect(-.17 * S, -.17 * S, .34 * S, .34 * S);
      c.globalAlpha = 1;
      c.fillStyle = '#fff8e8';
      c.fillRect(-.06 * S, -.06 * S, .12 * S, .12 * S);
      c.restore();
      c.fillStyle = '#d9a64a';
      c.beginPath(); c.arc(cx + Math.sin(a + Math.PI / tiles) * r * S, cy - Math.cos(a + Math.PI / tiles) * r * S, .05 * S, 0, 7); c.fill();
    }
    // Compass points: long ones to the four sides, short ones between.
    for (let k = 0; k < 8; k++) {
      const a = k * Math.PI / 4, long = k % 2 === 0, r1 = long ? 6.95 : 6.3, half = long ? .42 : .26;
      for (const side of [-1, 1]) {
        c.beginPath();
        c.moveTo(cx + Math.sin(a) * 4.9 * S, cy - Math.cos(a) * 4.9 * S);
        c.lineTo(cx + Math.sin(a) * r1 * S, cy - Math.cos(a) * r1 * S);
        c.lineTo(cx + (Math.sin(a) * 5.4 + Math.cos(a) * half * side) * S, cy + (-Math.cos(a) * 5.4 + Math.sin(a) * half * side) * S);
        c.closePath();
        c.fillStyle = long ? (side > 0 ? '#f2c55f' : '#c98f3c') : (side > 0 ? '#fff1d4' : '#d8b78a');
        c.fill();
      }
    }
    // Little signs at the tips: a flower to the garden (north), a star to the star
    // hall (south), the rising sun east and the moon west.
    const tip = (a, r) => [cx + Math.sin(a) * r * S, cy - Math.cos(a) * r * S];
    {
      const [nx, ny] = tip(0, 6.72);
      for (let k = 0; k < 5; k++) {
        const a = k * 2 * Math.PI / 5;
        c.fillStyle = '#ff9fc0'; c.beginPath(); c.arc(nx + Math.cos(a) * .1 * S, ny + Math.sin(a) * .1 * S, .085 * S, 0, 7); c.fill();
      }
      c.fillStyle = '#ffe066'; c.beginPath(); c.arc(nx, ny, .06 * S, 0, 7); c.fill();
      const [sx, sy] = tip(Math.PI, 6.72);
      star(c, sx, sy, .2 * S); c.fillStyle = '#ffd34d'; c.fill();
      const [ex, ey] = tip(Math.PI / 2, 6.72);
      c.fillStyle = '#ff9a3c'; c.beginPath(); c.arc(ex, ey, .14 * S, 0, 7); c.fill();
      const [wx, wy] = tip(-Math.PI / 2, 6.72);
      c.fillStyle = '#8f9cff'; c.beginPath(); c.arc(wx, wy, .15 * S, 0, 7); c.fill();
      c.fillStyle = '#f8ead0'; c.beginPath(); c.arc(wx + .07 * S, wy - .04 * S, .13 * S, 0, 7); c.fill();
    }
    // The rug pools into a round field: whatever rug the child chose stays the heart.
    disc(COURT.field, '#fff1d6');
    disc(COURT.field - .1, '#e3b25a');
    disc(COURT.field - .15, rug);
    ring(3.05, 'rgba(255,241,214,.35)', .03);
    // Leaves between the petals, a jewel dot at each tip.
    for (let k = 0; k < 7; k++) {
      const a = (k + .5) * 2 * Math.PI / 7;
      c.save();
      c.translate(...tip(a, 2.55)); c.rotate(a);
      c.beginPath(); c.ellipse(0, 0, .2 * S, .55 * S, 0, 0, 7); c.fillStyle = '#7cc46a'; c.fill();
      c.beginPath(); c.moveTo(0, .5 * S); c.lineTo(0, -.5 * S); c.strokeStyle = '#b9eaa0'; c.lineWidth = .03 * S; c.stroke();
      c.restore();
      const b = k * 2 * Math.PI / 7;
      c.fillStyle = JEWEL[COMPASS[k]];
      c.beginPath(); c.arc(...tip(b, 4.72), .1 * S, 0, 7); c.fill();
    }
    // Seven petals, each pointing at its room's door.
    COMPASS.forEach((name, k) => {
      const a = k * 2 * Math.PI / 7, col = JEWEL[name];
      const [bx, by] = tip(a, COURT.petalIn), [tx, ty] = tip(a, COURT.petalIn + COURT.petalOut - COURT.petalIn);
      petalPath(c, cx, cy, a, COURT.petalIn, COURT.petalOut - COURT.petalIn, COURT.petalWidth, S);
      const g = c.createLinearGradient(bx, by, tx, ty);
      g.addColorStop(0, '#fff6e2'); g.addColorStop(.45, col); g.addColorStop(1, col);
      c.fillStyle = g; c.fill();
      c.lineWidth = .07 * S; c.strokeStyle = '#fff1d6'; c.stroke();
      c.lineWidth = .025 * S; c.strokeStyle = '#c98f3c'; c.stroke();
      c.beginPath(); c.moveTo(...tip(a, COURT.petalIn + .3)); c.lineTo(...tip(a, COURT.petalOut - .5));
      c.strokeStyle = 'rgba(255,255,255,.55)'; c.lineWidth = .05 * S; c.stroke();
    });
    // A smiling sun in the middle.
    for (let k = 0; k < 14; k++) {
      const a = k * Math.PI / 7;
      c.beginPath();
      c.moveTo(...tip(a - .12, .9)); c.lineTo(...tip(a, 1.22)); c.lineTo(...tip(a + .12, .9)); c.closePath();
      c.fillStyle = k % 2 ? '#ffd34d' : '#ffb347'; c.fill();
    }
    const sun = c.createRadialGradient(cx - .2 * S, cy - .2 * S, .1 * S, cx, cy, .95 * S);
    sun.addColorStop(0, '#fff3b0'); sun.addColorStop(1, '#f5b942');
    disc(.95, '#c98a2e'); c.beginPath(); c.arc(cx, cy, .88 * S, 0, 7); c.fillStyle = sun; c.fill();
    c.fillStyle = '#7a4a1e';
    for (const s of [-1, 1]) { c.beginPath(); c.arc(cx + s * .28 * S, cy - .12 * S, .075 * S, 0, 7); c.fill(); }
    c.beginPath(); c.arc(cx, cy + .02 * S, .38 * S, .2 * Math.PI, .8 * Math.PI); c.lineWidth = .06 * S; c.strokeStyle = '#7a4a1e'; c.stroke();
    c.fillStyle = 'rgba(255,140,120,.55)';
    for (const s of [-1, 1]) { c.beginPath(); c.arc(cx + s * .52 * S, cy + .14 * S, .11 * S, 0, 7); c.fill(); }
  }
  function courtTexture() {
    const rug = typeof world !== 'undefined' && world && world.rug || '#42736c';
    if (tex.court && tex.courtRug === rug) return tex.court;
    if (tex.court) gl.deleteTexture(tex.court);
    tex.court = mipmapped(paint(1024, 1024, (c, w, h) => paintCourt(c, w, h, rug)));
    tex.courtRug = rug;
    return tex.court;
  }
  function cofferTexture() {
    // 星之厅 ceiling seen from below: canvas top is the south end (z 18), left is west.
    return tex.coffer ||= paint(1024, 864, (c, W, H) => {
      const S = W / 14, Z = z => (18 - z) * (H / 11.82), X = x => (x + 7) * S;
      c.fillStyle = '#e9c98f'; c.fillRect(0, 0, W, H);
      const xs = [-6.52, -3.5, 0, 3.5, 6.52], zs = [6.18, 9, 12, 15, 18];
      let n = 0;
      for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
        const x0 = X(xs[i] + .15), x1 = X(xs[i + 1] - .15), y0 = Z(zs[j + 1] - .15), y1 = Z(zs[j] + .15);
        const g = c.createRadialGradient((x0 + x1) / 2, (y0 + y1) / 2, 4, (x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) * .7);
        g.addColorStop(0, '#3a4c9a'); g.addColorStop(1, '#1b2456');
        c.fillStyle = '#c99a4a'; c.fillRect(x0, y0, x1 - x0, y1 - y0);
        c.fillStyle = g; c.fillRect(x0 + 6, y0 + 6, x1 - x0 - 12, y1 - y0 - 12);
        c.strokeStyle = 'rgba(255,214,120,.55)'; c.lineWidth = 2; c.strokeRect(x0 + 14, y0 + 14, x1 - x0 - 28, y1 - y0 - 28);
        const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
        star(c, mx, my, Math.min(x1 - x0, y1 - y0) * .22, .45, 5, -Math.PI / 2 + n * .3);
        c.fillStyle = '#ffd977'; c.fill();
        c.lineWidth = 3; c.strokeStyle = '#fff3c0'; c.stroke();
        for (let k = 0; k < 9; k++) {
          const sx = x0 + 18 + ((k * 73 + n * 41) % 100) / 100 * (x1 - x0 - 36), sy = y0 + 18 + ((k * 37 + n * 59) % 100) / 100 * (y1 - y0 - 36);
          if (Math.hypot(sx - mx, sy - my) < (x1 - x0) * .26) continue;
          star(c, sx, sy, k % 3 ? 3.5 : 6, .5, 4, 0); c.fillStyle = k % 2 ? '#fff6d0' : '#ffe08a'; c.fill();
        }
        n++;
      }
    });
  }
  function signTexture(text, accent) {
    const key = 'sign' + text;
    return tex[key] ||= paint(512, 144, (c, w, h) => {
      c.fillStyle = '#c98f3c'; c.fillRect(0, 0, w, h);
      c.fillStyle = '#fff3dc'; c.fillRect(8, 8, w - 16, h - 16);
      c.strokeStyle = '#e3b25a'; c.lineWidth = 4; c.strokeRect(18, 18, w - 36, h - 36);
      c.fillStyle = '#5a3418'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.font = 'bold 78px "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';
      c.fillText(text, w / 2, h / 2 + 4, w - 150);
      for (const s of [-1, 1]) { star(c, w / 2 + s * 196, h / 2, 22); c.fillStyle = accent; c.fill(); }
    });
  }
  // The slender side banners of the open atrium arches: the same name, one character above the other.
  function bannerTexture(text, accent) {
    return tex['banner' + text] ||= paint(176, 544, (c, w, h) => {
      c.fillStyle = '#c98f3c'; c.fillRect(0, 0, w, h);
      c.fillStyle = '#fff3dc'; c.fillRect(7, 7, w - 14, h - 14);
      c.strokeStyle = '#e3b25a'; c.lineWidth = 4; c.strokeRect(17, 17, w - 34, h - 34);
      c.fillStyle = '#5a3418'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.font = 'bold 104px "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';
      [...text].forEach((ch, i, all) => c.fillText(ch, w / 2, h / 2 + (i - (all.length - 1) / 2) * 122 + 4));
      for (const s of [-1, 1]) { star(c, w / 2, h / 2 + s * 216, 21); c.fillStyle = accent; c.fill(); }
    });
  }
  function plaqueTexture(name) {
    const key = 'plaque' + name;
    if (tex.plaqueKey === key) return tex.plaque;
    if (tex.plaque) gl.deleteTexture(tex.plaque);
    tex.plaqueKey = key;
    return tex.plaque = paint(1024, 112, (c, w, h) => {
      const g = c.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, '#f3cf7a'); g.addColorStop(.5, '#c9953f'); g.addColorStop(1, '#a8762c');
      c.fillStyle = g; c.fillRect(0, 0, w, h);
      c.fillStyle = '#fbf0d8'; c.fillRect(10, 9, w - 20, h - 18);
      c.strokeStyle = '#d8ab55'; c.lineWidth = 3; c.strokeRect(20, 17, w - 40, h - 34);
      c.fillStyle = '#5a3418'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.font = 'bold 40px "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", serif';
      c.fillText('我的小屋 · 七扇门', w / 2, 44, w - 260);
      c.fillStyle = '#8a5a2c'; c.font = '24px "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", serif';
      c.fillText((name ? '「' + name + '」' : '') + ' · 七色光庭 · 小小博物馆', w / 2, 82, w - 260);
      for (const s of [-1, 1]) {
        const x = w / 2 + s * 430;
        for (let k = 0; k < 7; k++) {
          const a = k * 2 * Math.PI / 7;
          c.fillStyle = JEWEL[COMPASS[k]];
          c.beginPath(); c.ellipse(x + Math.sin(a) * 17, h / 2 - Math.cos(a) * 17, 7, 13, a, 0, 7); c.fill();
        }
        c.fillStyle = '#f5b942'; c.beginPath(); c.arc(x, h / 2, 8, 0, 7); c.fill();
      }
    });
  }
  // Orbit secrets: a chalk Tuanzi on a planter's back, a hidden star, paw prints.
  function doodleTexture() {
    return tex.doodle ||= paint(256, 256, (c, w, h) => {
      c.fillStyle = '#ad6245'; c.fillRect(0, 0, w, h);
      c.strokeStyle = 'rgba(255,248,236,.92)'; c.fillStyle = 'rgba(255,248,236,.92)'; c.lineWidth = 7; c.lineCap = 'round';
      c.beginPath(); c.ellipse(128, 138, 70, 58, 0, 0, 7); c.stroke();
      for (const s of [-1, 1]) {
        c.beginPath(); c.moveTo(128 + s * 62, 108); c.lineTo(128 + s * 66, 56); c.lineTo(128 + s * 28, 86); c.stroke();
        c.beginPath(); c.arc(128 + s * 26, 132, 7, 0, 7); c.fill();
        for (const dy of [-6, 6]) { c.beginPath(); c.moveTo(128 + s * 44, 152 + dy); c.lineTo(128 + s * 92, 148 + dy * 2); c.stroke(); }
      }
      c.beginPath(); c.moveTo(118, 150); c.quadraticCurveTo(128, 162, 138, 150); c.stroke();
      c.font = 'bold 30px "PingFang SC", sans-serif'; c.textAlign = 'center'; c.fillText('团子到此一游', 128, 226);
      c.fillStyle = 'rgba(255,190,200,.9)';
      for (const s of [-1, 1]) { c.beginPath(); c.arc(128 + s * 44, 150, 9, 0, 7); c.fill(); }
    });
  }
  function emblemTexture() {
    return tex.emblem ||= paint(128, 128, (c, w, h) => {
      c.fillStyle = '#fff3dc'; c.fillRect(0, 0, w, h);
      star(c, 64, 66, 50); c.fillStyle = '#f3c25a'; c.fill();
      c.lineWidth = 4; c.strokeStyle = '#c98f3c'; c.stroke();
      c.fillStyle = '#7a4a1e';
      for (const s of [-1, 1]) { c.beginPath(); c.arc(64 + s * 11, 62, 4, 0, 7); c.fill(); }
      c.beginPath(); c.arc(64, 70, 9, .15 * Math.PI, .85 * Math.PI); c.lineWidth = 3; c.strokeStyle = '#7a4a1e'; c.stroke();
    });
  }
  function pawTexture() {
    return tex.paws ||= paint(256, 128, (c, w, h) => {
      c.fillStyle = '#9a6a3f'; c.fillRect(0, 0, w, h);          // the capital's own timber
      c.fillStyle = 'rgba(255,236,205,.9)';
      for (let k = 0; k < 4; k++) {
        const x = 34 + k * 58, y = k % 2 ? 42 : 86;
        c.beginPath(); c.ellipse(x, y, 14, 12, 0, 0, 7); c.fill();
        for (let j = 0; j < 3; j++) { c.beginPath(); c.arc(x + 19, y - 12 + j * 12, 5.2, 0, 7); c.fill(); }
      }
    });
  }

  // ------------------------------------------------------------ pieces
  function drawMats(L, t) {
    for (const r of typeof wings !== 'undefined' ? wings : []) {
      const col = JEWEL[r.name];
      if (!col) continue;
      const m = matSpot(r, hall), along = r.side ? [1.06, 2.7] : [2.7, 1.06], lit = seen.has(r.name);
      const [w, d] = along, my = m.y || 0;
      // Inlaid between the court floor (.038) and the cut-away name mat (.045);
      // upstairs doors get theirs on the gallery floor (my = Y2).
      box(m.x, my + .0395, m.z, w, .001, d, col, lit ? .6 : .15);
      box(m.x, my + .0415, m.z, w - .16, .001, d - .16, lit ? '#ffd98a' : '#f4e4c4', lit ? 1 : 0);
      draw(CUBE, chain(translate(m.x, my + .043, m.z), rotY(Math.PI / 4), scale(.3, .001, .3)), hex3(col), null, lit ? 1 : .3);
      if (lit && meshes()) {
        // A warm halo round the mat and a thread of light toward its petal.
        addLight(OCT, chain(translate(m.x, my + .05, m.z), scale(w * .72, 1, d * .72)), mix3(hex3(col), [1, .9, .6], .45),
          .3 + .08 * Math.sin(t * 1.6 + COMPASS.indexOf(r.name)));
      }
    }
  }
  function drawCourt(L, t) {
    draw(QUAD, chain(translate(COURT.cx, .038, COURT.cz), rotX(-Math.PI / 2), scale(COURT.size, COURT.size, 1)),
      null, courtTexture(), 0);
    if (!meshes()) return;
    // Visited rooms light their petal.
    for (const name of COMPASS) {
      if (!seen.has(name)) continue;
      const petal = petalModel(COURT.cx, .052, COURT.cz, ANGLE(name), COURT.petalIn, COURT.petalOut - COURT.petalIn, COURT.petalWidth);
      addLight(PETAL, petal, mix3(hex3(JEWEL[name]), [1, .95, .8], .15), .36 + .08 * Math.sin(t * 1.3 + ANGLE(name) * 2));
      // A glowing jewel at the petal's tip, like a lamp lit in the room it points to.
      const a = ANGLE(name), r = COURT.petalOut + .18;
      box(COURT.cx + Math.sin(a) * r, .05, COURT.cz - Math.cos(a) * r, .22, .02, .22, JEWEL[name], 1);
    }
  }
  function drawPools(L, t) {
    if (!meshes()) return;
    const [ox, oz] = poolOffset(L), cx = COURT.cx + ox, cz = COURT.cz + oz;
    const angle = Math.atan2(-oz, ox), stretch = Math.min(1.7, 1 / Math.sqrt(L.dir[1]));
    const k = L.strength;
    // The skylight's octagon of light and the coloured rosette inside it.
    addLight(OCT, chain(translate(cx, .062, cz), rotY(angle), scale(3.1 * stretch, 1, 3.1)), L.tint, .15 * k);
    COMPASS.forEach((name, i) => addLight(PETAL,
      chain(translate(cx, .064, cz), rotY(angle), scale(stretch, 1, 1), rotY(-angle),
        petalModel(0, 0, 0, i * 2 * Math.PI / 7, .45, 2.35, 1.25)),
      mix3(hex3(JEWEL[name]), L.tint, .45 - .3 * L.pastel), (.08 + .12 * L.pastel) * k));
    // Stained windows throw their colour onto the floor where the slant lands them.
    for (const w of WINDOWS) {
      const facing = w.normal[0] * L.dir[0] + w.normal[2] * L.dir[2];
      if (facing < .12) continue;
      const lo = landing(L.dir, 6.3 + LIFT), hi = landing(L.dir, 8.7 + LIFT);
      const px = w.x + (lo[0] + hi[0]) / 2, pz = w.z + (lo[1] + hi[1]) / 2;
      if (Math.abs(px) > 6.4 || pz < -7.8 || pz > 5.8) continue;
      const span = w.normal[0] ? [0, 0, 2.2] : [2.2, 0, 0], slant = [hi[0] - lo[0], 0, hi[1] - lo[1]];
      addLight(QUAD, M(span, slant, [0, 1, 0], [px, .066, pz]), mix3(hex3(w.color), L.tint, .35),
        Math.min(.3, .26 * facing + .06) * k);
    }
    // Night: lamplight pools under the star chandelier and every arch lamp.
    if (L.lamp > .05) {
      addLight(OCT, chain(translate(0, .062, 12), scale(2.5, 1, 2.5)), [1, .72, .38], .14 * L.lamp);
      for (const z of [-8, 6, 18]) for (const s of [-1, 1])
        addLight(OCT, chain(translate(s * 5.3, .062, z), scale(1.1, 1, 1.5)), [1, .74, .4], .16 * L.lamp);
    }
  }
  function drawLantern(L, t) {
    // Stained glass in the clerestory, the skylight's muntins, boss, rosette and
    // clear glass. Everything here goes with the hall's ceiling.
    for (const w of WINDOWS) addLight(QUAD, chain(translate(w.x, 7.5 + LIFT, w.z), rotY(w.normal[0] ? Math.PI / 2 : 0),
      scale(2.2, 2.4, 1)), hex3(w.color), .5, null, true);
    const y = 9.6 + LIFT, cz = -1;
    for (let k = 0; k < 8; k++) {
      const phi = k * Math.PI / 4, r = 2.05;
      draw(CUBE, chain(translate(r * Math.sin(phi), y, cz + r * Math.cos(phi)), rotY(phi - Math.PI / 2), scale(3.1, .1, .08)),
        hex3('#8a5a34'), null, 0);
    }
    draw(CUBE, chain(translate(0, y - .02, cz), rotY(Math.PI / 8), scale(.7, .16, .7)), hex3('#f3c25a'), null, .5);
    if (!meshes()) return;
    COMPASS.forEach((name, i) => addLight(PETAL, petalModel(0, 9.64 + LIFT, cz, i * 2 * Math.PI / 7, .5, 2.85, 1.6),
      hex3(JEWEL[name]), .62, null, true));
    addLight(OCT, chain(translate(0, 9.66 + LIFT, cz), scale(3.6, 1, 3.6)), [.8, .9, 1], .04);
    // Sunbeams: one through the skylight, one slanting slab through each lit window.
    if (L.night > .85) return;
    const k = L.strength * (1 - L.night), [ox, oz] = poolOffset(L);
    addLight(CUBE, M([4.2, 0, 0], [-ox, 9.4 + LIFT, -oz], [0, 0, 4.2], [ox / 2, 4.76 + LIFT / 2, cz + oz / 2]), L.tint, .045 * k);
    for (const w of WINDOWS) {
      const facing = w.normal[0] * L.dir[0] + w.normal[2] * L.dir[2];
      if (facing < .12) continue;
      const len = Math.min(19, (8.7 + LIFT) / L.dir[1]), travel = L.dir.map(v => -v * len);
      const span = w.normal[0] ? [0, 0, 2.2] : [2.2, 0, 0];
      addLight(CUBE, M(span, [0, 2.4, 0], travel, [w.x + travel[0] / 2, 7.5 + LIFT + travel[1] / 2, w.z + travel[2] / 2]),
        mix3(hex3(w.color), L.tint, .6), Math.min(.06, .05 * facing + .01) * k);
    }
  }
  // Eight warm lamps on the lantern's base cornice: they wake at dusk.
  function drawLanternLamps(L) {
    const on = Math.max(L.lamp, L.night * .8);
    for (let k = 0; k < 8; k++) {
      const s = k < 4 ? -1 : 1, z = [-6.6, -3.2, 1.2, 4.6][k % 4];
      box(s * 6.6, 5.28 + LIFT, z, .24, .3, .24, on > .15 ? '#ffe2a1' : '#f3e2c0', on > .15 ? 1 : .2);
    }
  }
  function drawStarHall(L, t) {
    // Coffer panels of night sky with gold stars, under the slab and its beams.
    // The coffers sit at the two-storey roof line (ROOF_LIFT above the old 1F slab).
    const R = ROOF_LIFT, H = CHANDELIER_Y - 4.13;
    draw(QUAD, chain(translate(0, 4.99 + R, 12.09), rotX(Math.PI / 2), scale(14, 11.82, 1)), null, cofferTexture(), .55 + .35 * L.night);
    // The star chandelier hangs on a long chain to ~7.2 m, between the two floors,
    // and four little star lamps under the coffers, all inside their proxies.
    const gold = hex3('#e9b84a'), warm = hex3('#ffd36e'), bulb = hex3('#fff2b8'), spin = t * .12;
    const top = 4.76 + H, ceilY = 4.76 + R;
    draw(CUBE, chain(translate(0, ceilY - .04, 12), scale(.5, .08, .5)), gold, null, .3);
    draw(CUBE, chain(translate(0, (ceilY + top) / 2, 12), scale(.05, ceilY - top, .05)), gold, null, .3);
    for (let y = top + .25; y < ceilY - .2; y += .5)
      draw(CUBE, chain(translate(0, y, 12), rotY(y * 2), scale(.12, .16, .04)), gold, null, .4);
    draw(CUBE, chain(translate(0, 4.72 + H, 12), scale(.5, .08, .5)), gold, null, .3);
    draw(CUBE, chain(translate(0, 4.45 + H, 12), scale(.05, .5, .05)), gold, null, .3);
    draw(CUBE, chain(translate(0, 4.13 + H, 12), rotY(spin + Math.PI / 4), scale(.42, .3, .42)), warm, null, .9);
    for (let k = 0; k < 5; k++) {
      const a = spin + k * 2 * Math.PI / 5;
      draw(CUBE, chain(translate(0, 4.13 + H, 12), rotY(a), translate(.55, 0, 0), scale(1.0, .16, .2)), warm, null, .85);
      draw(CUBE, chain(translate(0, 4.13 + H, 12), rotY(a), translate(1.06, 0, 0), rotY(Math.PI / 4), scale(.14, .14, .14)), bulb, null, 1);
    }
    draw(CUBE, chain(translate(0, 3.98 + H, 12), rotY(-spin), rotX(Math.PI / 4), scale(.13, .13, .13)), bulb, null, 1);
    for (const x of [-3.5, 3.5]) for (const z of [9, 15]) {
      draw(CUBE, chain(translate(x, 4.69 + R, z), scale(.04, .14, .04)), gold, null, .3);
      draw(CUBE, chain(translate(x, 4.5 + R, z), rotY(spin * 2 + x + z), rotX(Math.PI / 4), scale(.22, .22, .22)), warm, null, 1);
    }
    // 南门厅: a round warm lamp.
    box(0, 4.97 + R, 19.5, .9, .06, .9, '#e9c98f');
    box(0, 4.9 + R, 19.5, .6, .1, .6, '#fff0c0', 1);
  }
  const SIGNS = [['hall-arch1', -8, '花之厅', '光之庭', '#8fdc6a'], ['hall-arch2', 6, '光之庭', '星之厅', '#ffd34d'],
    ['hall-arch3', 18, '星之厅', '南门厅', '#7fb2ff']];
  function drawSigns() {
    const plan = typeof houseColliders !== 'undefined' && houseColliders.hallPlan ? houseColliders.hallPlan() : null;
    for (const [group, z, south, north, accent] of SIGNS) inGroup(group, () => {
      if (plan?.openArches?.includes(group)) {
        // Open atrium arch: a banner each side, readable both ways, nothing across the middle.
        const B = plan.banner, w = B.w - .05, h = B.h - .05, off = B.d / 2 + .006;
        for (const s of [-1, 1]) {
          draw(QUAD, chain(translate(s * B.x, B.y, z + off), scale(w, h, 1)), null, bannerTexture(south, accent), .35);
          draw(QUAD, chain(translate(s * B.x, B.y, z - off), rotY(Math.PI), scale(w, h, 1)), null, bannerTexture(north, accent), .35);
        }
        return;
      }
      // Mounted on the keystone: the name of the bay beyond, on each face.
      draw(QUAD, chain(translate(0, 4.62, z + .315), scale(1.9, .54, 1)), null, signTexture(south, accent), .35);
      draw(QUAD, chain(translate(0, 4.62, z - .315), rotY(Math.PI), scale(1.9, .54, 1)), null, signTexture(north, accent), .35);
    });
  }
  function drawSecrets() {
    // 1) Chalk Tuanzi on the north side of the east foyer planter: only an orbit sees it.
    draw(QUAD, chain(translate(5.6, .45, 18 - .43), rotY(Math.PI), scale(.62, .62, 1)), null, doodleTexture(), 0);
    // 2) A smiling star on the back (north face) of arch 1's west pilaster.
    inGroup('hall-arch1', () => draw(QUAD, chain(translate(-6.525, 1.35, -8 - .315), rotY(Math.PI), scale(.34, .34, 1)),
      null, emblemTexture(), .2));
    // 3) Paw prints on the ledge of arch 2's west pilaster capital (y 3.42): Tuanzi's secret
    // path, seen from above, e.g. looking down across the atrium from the 2F east gallery.
    inGroup('hall-arch2', () => draw(QUAD, chain(translate(-6.28, 3.424, 6), rotY(Math.PI / 2), rotX(-Math.PI / 2), scale(.7, .32, 1)),
      null, pawTexture(), .1));
  }

  // ------------------------------------------------------------ entry points
  let lastLight = null;
  function drawCourtAll() {
    if (!live()) return;
    track();
    const t = motion();
    const hour = typeof houseSky !== 'undefined' && houseSky.hourNow ? houseSky.hourNow() : 12;
    const L = lastLight = lightState(hour);
    drawCourt(L, t);
    drawMats(L, t);
    drawPools(L, t);
    drawSigns();
    drawSecrets();
    if (ceilShown()) inGroup('hall-ceil', () => { drawLantern(L, t); drawLanternLamps(L); drawStarHall(L, t); });
  }
  // The museum plaque on the south face of the wooden base (house.js drawBase), west of
  // the entry ramp (|x| <= 2.17) so nothing hangs across the glass door's path.
  const PLAQUE = Object.freeze({ x: -4.75, y: -.71, z: 21.88, w: 3.4, h: .4 });
  function plaque() {
    if (!live()) return;
    const name = typeof world !== 'undefined' && world && world.name || '';
    const P = PLAQUE;
    box(P.x, P.y, P.z, P.w, P.h, .02, '#b98a3e', .2);
    draw(QUAD, chain(translate(P.x, P.y, P.z + .012), scale(P.w - .14, (P.w - .14) * 112 / 1024, 1)), null, plaqueTexture(name), .3);
  }

  return Object.freeze({
    draw: drawCourtAll, plaque, tint, markVisited, lightState, poolOffset,
    JEWEL, COMPASS, COURT, WINDOWS, PLAQUE, CHANDELIER_Y, LIFT, ROOF_LIFT,
    visited: () => [...seen],
    debug: () => ({ visited: [...seen], light: lastLight && { ...lastLight }, textures: Object.keys(tex).filter(k => !/Key|Rug$/.test(k)).length }),
  });
})();
