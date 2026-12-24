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
  // 影院 has a mat but no petal or window.
  const CINEMA_JEWEL = '#d9667a';
  const matJewel = name => name === '影院' ? CINEMA_JEWEL : JEWEL[name];
  // Seven petals clockwise from north, each pointing at a door round the court. In the
  // two-storey hall 编程室 sits right above 照片厅 (E12), so the E0 petal goes to 网络房,
  // the real door on that bearing; 编程室 keeps its jewel mat up on the gallery.
  const COMPASS = Object.freeze(['花园', '日记室', '网络房', '照片厅', '回忆馆', '游戏室', '音乐室']);
  const ANGLE = name => COMPASS.indexOf(name) * 2 * Math.PI / 7;
  const COURT = Object.freeze({ cx: 0, cz: 0, r: 3, size: 6.4, petalIn: .7, petalOut: 2.75, petalWidth: 1.15, field: 3.05 });
  // The rotunda cupola, matching LANTERN and the drum's glazing in colliders.js hallPlan.
  const CUPOLA = Object.freeze({ cz: 0, apothem: 4, glassY: 11.9, glassH: 1.3, capY: 13.05,
    pane: 8 * Math.tan(Math.PI / 8) - .2 });
  // One stained pane in each face of the octagonal drum; turn = its rotY.
  const WINDOWS = Object.freeze(Array.from({ length: 8 }, (_, k) => {
    const turn = k * Math.PI / 4, nx = Math.sin(turn), nz = Math.cos(turn), r = CUPOLA.apothem - .06;
    return Object.freeze({ x: r * nx, z: CUPOLA.cz + r * nz, turn, normal: Object.freeze([nx, 0, nz]),
      color: JEWEL[COMPASS[k % 7]] });
  }));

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
    if (a && matJewel(a.name)) seen.add(a.name);
  }
  function markVisited(name) { sameWorld(); if (matJewel(name)) seen.add(name); return seen.has(name); }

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
    const X = x => (x + COURT.size / 2) * S;
    // The rotunda floor round the medallion, plank for plank as house.js lays it.
    for (let i = -4; i < 4; i++) { c.fillStyle = i & 1 ? '#dca978' : '#d5a171'; c.fillRect(X(i), 0, S + 1, H); }
    const ring = (r, color, width) => { c.beginPath(); c.arc(cx, cy, r * S, 0, 2 * Math.PI); c.lineWidth = width * S; c.strokeStyle = color; c.stroke(); };
    const disc = (r, color) => { c.beginPath(); c.arc(cx, cy, r * S, 0, 2 * Math.PI); c.fillStyle = color; c.fill(); };
    const tip = (a, r) => [cx + Math.sin(a) * r * S, cy - Math.cos(a) * r * S];
    // Brass rim, a cream band, and the rug the child chose as the heart.
    disc(COURT.field, '#c98f3c');
    disc(COURT.field - .06, '#f8ead0');
    disc(COURT.petalOut + .04, '#e3b25a');
    disc(COURT.petalOut, rug);
    ring(1.9, 'rgba(255,241,214,.35)', .03);
    // Leaves between the petals, a jewel dot at each tip.
    for (let k = 0; k < 7; k++) {
      const a = (k + .5) * 2 * Math.PI / 7;
      c.save();
      c.translate(...tip(a, 1.6)); c.rotate(a);
      c.beginPath(); c.ellipse(0, 0, .12 * S, .34 * S, 0, 0, 7); c.fillStyle = '#7cc46a'; c.fill();
      c.beginPath(); c.moveTo(0, .3 * S); c.lineTo(0, -.3 * S); c.strokeStyle = '#b9eaa0'; c.lineWidth = .02 * S; c.stroke();
      c.restore();
      const b = k * 2 * Math.PI / 7;
      c.fillStyle = JEWEL[COMPASS[k]];
      c.beginPath(); c.arc(...tip(b, 2.89), .08 * S, 0, 7); c.fill();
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
      c.beginPath(); c.moveTo(...tip(a, COURT.petalIn + .2)); c.lineTo(...tip(a, COURT.petalOut - .3));
      c.strokeStyle = 'rgba(255,255,255,.55)'; c.lineWidth = .05 * S; c.stroke();
    });
    // A smiling sun in the middle, drawn at .65 so it sits inside the petals.
    c.save();
    c.translate(cx, cy); c.scale(.65, .65); c.translate(-cx, -cy);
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
    c.restore();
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
      const col = matJewel(r.name);
      if (!col || r.reserved) continue;
      // 1.1 m out from the door, on the hall side (dir points into the room).
      const across = r.dir === 'W' || r.dir === 'E', out = r.dir === 'E' || r.dir === 'S' ? -1.1 : 1.1;
      const m = { x: r.dx + (across ? out : 0), z: r.dz + (across ? 0 : out) }, lit = seen.has(r.name);
      const [w, d] = across ? [1.06, 2.7] : [2.7, 1.06], my = r.y || 0;
      // Three steps of 14 mm: thinner layers shimmer from across the hall. Upstairs
      // doors get theirs on the gallery floor (my = Y2).
      box(m.x, my + .0395, m.z, w, .001, d, col, lit ? .6 : .15);
      box(m.x, my + .047, m.z, w - .16, .014, d - .16, lit ? '#ffd98a' : '#f4e4c4', lit ? 1 : 0);
      draw(CUBE, chain(translate(m.x, my + .061, m.z), rotY(Math.PI / 4), scale(.3, .014, .3)), hex3(col), null, lit ? 1 : .3);
      if (lit && meshes()) {
        // A warm halo round the mat and a thread of light toward its petal.
        addLight(OCT, chain(translate(m.x, my + .085, m.z), scale(w * .72, 1, d * .72)), mix3(hex3(col), [1, .9, .6], .45),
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
    addLight(OCT, chain(translate(cx, .088, cz), rotY(angle), scale(2.4 * stretch, 1, 2.4)), L.tint, .15 * k);
    COMPASS.forEach((name, i) => addLight(PETAL,
      chain(translate(cx, .09, cz), rotY(angle), scale(stretch, 1, 1), rotY(-angle),
        petalModel(0, 0, 0, i * 2 * Math.PI / 7, .35, 1.8, 1)),
      mix3(hex3(JEWEL[name]), L.tint, .45 - .3 * L.pastel), (.08 + .12 * L.pastel) * k));
    // Stained windows throw their colour onto the floor where the slant lands them.
    const half = CUPOLA.glassH / 2;
    for (const w of WINDOWS) {
      const facing = w.normal[0] * L.dir[0] + w.normal[2] * L.dir[2];
      if (facing < .12) continue;
      const lo = landing(L.dir, CUPOLA.glassY - half), hi = landing(L.dir, CUPOLA.glassY + half);
      const px = w.x + (lo[0] + hi[0]) / 2, pz = w.z + (lo[1] + hi[1]) / 2;
      // Only the open floor under the void: elsewhere the mezzanine is in the way.
      if (Math.abs(px) > 6.4 || Math.abs(pz) > 7.8) continue;
      const span = [w.normal[2] * CUPOLA.pane, 0, -w.normal[0] * CUPOLA.pane], slant = [hi[0] - lo[0], 0, hi[1] - lo[1]];
      addLight(QUAD, M(span, slant, [0, 1, 0], [px, .092, pz]), mix3(hex3(w.color), L.tint, .35),
        Math.min(.3, .26 * facing + .06) * k);
    }
    // Night: lamplight pools under the chandelier, by the hearth, the tea table and in the foyer.
    if (L.lamp > .05) {
      addLight(OCT, chain(translate(0, .088, 0), scale(2.5, 1, 2.5)), [1, .72, .38], .14 * L.lamp);
      for (const [x, z] of [[-8.4, 4.2], [7.6, 4.2], [0, 16]])
        addLight(OCT, chain(translate(x, .115, z), scale(1.3, 1, 1.5)), [1, .74, .4], .16 * L.lamp);
    }
  }
  function drawLantern(L, t) {
    // Stained glass round the drum, the skylight's rosette and clear glass (the
    // muntins and boss are the plan's). Everything here goes with the hall's ceiling.
    for (const w of WINDOWS) addLight(QUAD, chain(translate(w.x, CUPOLA.glassY, w.z), rotY(w.turn),
      scale(CUPOLA.pane, CUPOLA.glassH, 1)), hex3(w.color), .5, null, true);
    const cz = CUPOLA.cz, y = CUPOLA.capY;
    if (!meshes()) return;
    COMPASS.forEach((name, i) => addLight(PETAL, petalModel(0, y - .08, cz, i * 2 * Math.PI / 7, .5, 3.2, 1.8),
      hex3(JEWEL[name]), .62, null, true));
    addLight(OCT, chain(translate(0, y - .06, cz), scale(CUPOLA.apothem, 1, CUPOLA.apothem)), [.8, .9, 1], .04);
    // Sunbeams: one through the skylight, one slanting slab through each lit window.
    if (L.night > .85) return;
    const k = L.strength * (1 - L.night), [ox, oz] = poolOffset(L);
    addLight(CUBE, M([4.2, 0, 0], [-ox, y, -oz], [0, 0, 4.2], [ox / 2, y / 2, cz + oz / 2]), L.tint, .045 * k);
    for (const w of WINDOWS) {
      const facing = w.normal[0] * L.dir[0] + w.normal[2] * L.dir[2];
      if (facing < .12) continue;
      const len = Math.min(19, CUPOLA.glassY / L.dir[1]), travel = L.dir.map(v => -v * len);
      const span = [w.normal[2] * CUPOLA.pane, 0, -w.normal[0] * CUPOLA.pane];
      addLight(CUBE, M(span, [0, CUPOLA.glassH, 0], travel,
        [w.x + travel[0] / 2, CUPOLA.glassY + travel[1] / 2, w.z + travel[2] / 2]),
        mix3(hex3(w.color), L.tint, .6), Math.min(.06, .05 * facing + .01) * k);
    }
  }
  // Small moving pieces share one buffer a frame; without batches they are drawn one by one.
  let spinning = null;
  function drawPieces(items) {
    if (typeof createDynamicBatch === 'function' && typeof drawBatch === 'function' && typeof structureLog !== 'undefined' && !structureLog) {
      spinning ||= createDynamicBatch();
      if (spinning) { drawBatch(updateDynamicBatch(spinning, items)); return; }
    }
    for (const p of items) draw(CUBE, chain(translate(p.x, p.y, p.z), rotY(p.ry || 0), rotX(p.rx || 0), scale(p.w, p.h, p.d)), hex3(p.color), null, p.glow);
  }
  // Eight warm lamps round the drum's lower band: they wake at dusk.
  function lanternLamps(L) {
    const on = Math.max(L.lamp, L.night * .8);
    return Array.from({ length: 8 }, (_, k) => {
      const a = k * Math.PI / 4, r = CUPOLA.apothem - .26;
      return { x: r * Math.sin(a), y: 11.05, z: CUPOLA.cz + r * Math.cos(a), w: .2, h: .26, d: .2,
        color: on > .15 ? '#ffe2a1' : '#f3e2c0', glow: on > .15 ? 1 : .2 };
    });
  }
  function drawStarHall(L, t) {
    // Coffer panels of night sky with gold stars over the library and terrace,
    // under the 10.6 m roof.
    draw(QUAD, chain(translate(0, 10.57, 16), rotX(Math.PI / 2), scale(12.6, 9.6, 1)), null, cofferTexture(), .55 + .35 * L.night);
    // The star chandelier hangs from the cupola's cap to ~7.2 m, over the medallion.
    const GOLD = '#e9b84a', WARM = '#ffd36e', BULB = '#fff2b8', spin = t * .12;
    const y = CHANDELIER_Y, z = CUPOLA.cz, top = y + .63, ceilY = CUPOLA.capY - .08, items = lanternLamps(L);
    const add = (x, py, pz, w, h, d, color, glow, ry = 0, rx = 0) => items.push({ x, y: py, z: pz, w, h, d, color, glow, ry, rx });
    add(0, (ceilY + top) / 2, z, .05, ceilY - top, .05, GOLD, .3);
    for (let h = top + .25; h < ceilY - .2; h += .5) add(0, h, z, .12, .16, .04, GOLD, .4, h * 2);
    add(0, y + .59, z, .5, .08, .5, GOLD, .3);
    add(0, y + .32, z, .05, .5, .05, GOLD, .3);
    add(0, y, z, .42, .3, .42, WARM, .9, spin + Math.PI / 4);
    for (let k = 0; k < 5; k++) {
      const a = spin + k * 2 * Math.PI / 5, out = r => [r * Math.cos(a), z - r * Math.sin(a)];
      const [ax, az] = out(.55), [bx, bz] = out(1.06);
      add(ax, y, az, 1.0, .16, .2, WARM, .85, a);
      add(bx, y, bz, .14, .14, .14, BULB, 1, a + Math.PI / 4);
    }
    add(0, y - .15, z, .13, .13, .13, BULB, 1, -spin, Math.PI / 4);
    for (const x of [-3.5, 3.5]) for (const sz of [13.8, 18.8]) {
      add(x, 10.34, sz, .04, .44, .04, GOLD, .3);
      add(x, 10.0, sz, .22, .22, .22, WARM, 1, spin * 2 + x + sz, Math.PI / 4);
    }
    // 南门厅: a round warm lamp under the library floor.
    add(0, 5.07, 16, .9, .06, .9, '#e9c98f', 0);
    add(0, 5.0, 16, .6, .1, .6, '#fff0c0', 1);
    drawPieces(items);
  }
  // [arch, z, name read from the south, name read from the north, accent]
  const SIGNS = [['hall-arch1', -11, '花之厅', '光之庭', '#8fdc6a'], ['hall-arch2', 11, '光之庭', '南门厅', '#ffd34d']];
  function drawSigns() {
    for (const [group, z, south, north, accent] of SIGNS) inGroup(group, () => {
      // Mounted on the keystone: the name of the hall beyond, on each face.
      draw(QUAD, chain(translate(0, 4.66, z + .325), scale(1.9, .54, 1)), null, signTexture(south, accent), .35);
      draw(QUAD, chain(translate(0, 4.66, z - .325), rotY(Math.PI), scale(1.9, .54, 1)), null, signTexture(north, accent), .35);
    });
  }
  function drawSecrets() {
    // 1) Chalk Tuanzi on the north end of the foyer's post console: only an orbit sees it.
    draw(QUAD, chain(translate(6.1, .45, 14.53), rotY(Math.PI), scale(.4, .4, 1)), null, doodleTexture(), 0);
    // 2) A smiling star on the back (north face) of the passage arch's west post.
    inGroup('hall-arch1', () => draw(QUAD, chain(translate(-4.32, 1.35, -11 - .265), rotY(Math.PI), scale(.22, .22, 1)),
      null, emblemTexture(), .2));
    // 3) Paw prints along the hearth's mantel: Tuanzi's secret path.
    draw(QUAD, chain(translate(-9.27, 1.694, 4.2), rotY(Math.PI / 2), rotX(-Math.PI / 2), scale(.7, .28, 1)),
      null, pawTexture(), .1);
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
    if (ceilShown()) inGroup('hall-ceil', () => { drawLantern(L, t); drawStarHall(L, t); });
  }
  // The museum plaque on the south face of the wooden base (house.js drawBase), west of
  // the entry ramp (|x| <= 2.17) so nothing hangs across the glass door's path.
  const PLAQUE = Object.freeze({ x: -4.75, y: -.71, z: 21.88, w: 3.4, h: .4 });
  function plaque() {
    if (!live()) return;
    const name = typeof world !== 'undefined' && world && world.name || '';
    const P = PLAQUE;
    box(P.x, P.y, P.z, P.w, P.h, .02, '#b98a3e', .2);
    draw(QUAD, chain(translate(P.x, P.y, P.z + .024), scale(P.w - .14, (P.w - .14) * 112 / 1024, 1)), null, plaqueTexture(name), .3);
  }

  return Object.freeze({
    draw: drawCourtAll, plaque, tint, markVisited, lightState, poolOffset,
    JEWEL, COMPASS, COURT, WINDOWS, PLAQUE, CHANDELIER_Y, LIFT, ROOF_LIFT,
    visited: () => [...seen],
    debug: () => ({ visited: [...seen], light: lastLight && { ...lastLight }, textures: Object.keys(tex).filter(k => !/Key|Rug$/.test(k)).length }),
  });
})();
