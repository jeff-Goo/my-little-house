'use strict';
// 童话花园 + 「露珠花圃」小游戏
// 纯离线 classic script：不读写存储、不联网、不动态执行代码、不加全局按键。
// 由 home.js 在运行时调用；这里只在调用时读取 box / sign / paint / world / clock 等全局。
const houseMagic = (() => {
  const PETALS = ['#f28cb1', '#ffb347', '#c39bff', '#7ec8f2', '#ff8a80', '#ffe066', '#9be39a'];
  const STAGES = ['种子', '嫩芽', '花苞', '开花'];
  const LEVELS = [
    { id: 0, n: 3, seeds: 2, name: '小苗圃 3×3' },
    { id: 1, n: 4, seeds: 4, name: '花坛 4×4' },
    { id: 2, n: 5, seeds: 6, name: '大花园 5×5' },
  ];

  // ---------------------------------------------------------------- 游戏规则（纯数据，无 DOM）
  // 每格有 4 个阶段：0 种子 → 1 嫩芽 → 2 花苞 → 3 开花 →（再浇）0 结籽。
  // 点一格 = 一颗露珠：这格和上下左右邻格都 +1（模 4）。全部为 3 即胜利。
  // 题目从「全部开花」倒推生成，所以一定有解；left[] 记录仍需在哪些格滴露珠。
  function neighbors(n, i) {
    const r = Math.floor(i / n), c = i % n, out = [i];
    if (r > 0) out.push(i - n);
    if (r < n - 1) out.push(i + n);
    if (c > 0) out.push(i - 1);
    if (c < n - 1) out.push(i + 1);
    return out;
  }
  const blooms = g => g.cells.filter(v => v === 3).length;
  function newGame(level, rnd) {
    const L = LEVELS[level] || LEVELS[1], n = L.n, N = n * n;
    const rand = typeof rnd === 'function' ? rnd : Math.random;
    for (let tries = 0; tries < 60; tries++) {
      const cells = new Array(N).fill(3), left = new Array(N).fill(0);
      const pool = [...Array(N).keys()];
      for (let k = 0; k < L.seeds; k++) {
        const j = Math.min(pool.length - 1, Math.floor(rand() * pool.length));
        const i = pool.splice(j, 1)[0];
        left[i] = 1;
        for (const m of neighbors(n, i)) cells[m] = (cells[m] + 3) % 4;
      }
      if (cells.some(v => v !== 3)) {
        return { level: L.id, n, cells, left, start: cells.slice(), startLeft: left.slice(),
          moves: 0, par: L.seeds, history: [], hints: 0, won: false };
      }
    }
    // 理论上到不了这里；保底给一个简单题。
    return newGame(0, () => 0.5);
  }
  function apply(g, i, step) {
    for (const m of neighbors(g.n, i)) g.cells[m] = (g.cells[m] + step + 4) % 4;
    g.left[i] = (g.left[i] - step + 8) % 4;
  }
  function press(g, i) {
    if (!g || g.won || !(i >= 0 && i < g.cells.length)) return null;
    apply(g, i, 1);
    g.history.push(i);
    g.moves++;
    g.won = blooms(g) === g.cells.length;
    return neighbors(g.n, i);
  }
  function undo(g) {
    if (!g || g.won || !g.history.length) return null;
    const i = g.history.pop();
    apply(g, i, -1);
    g.moves--;
    return neighbors(g.n, i);
  }
  function reset(g) {
    g.cells = g.start.slice(); g.left = g.startLeft.slice();
    g.history = []; g.moves = 0; g.won = false;
  }
  function hint(g) {
    if (!g || g.won) return -1;
    return g.left.findIndex(v => v > 0);
  }
  const logic = Object.freeze({ LEVELS, STAGES, neighbors, newGame, press, undo, reset, hint, blooms });

  // ---------------------------------------------------------------- 3D 花园
  const tex = {};               // 每个时段一张手绘背景，惰性创建，只建一次
  let wins = 0, cheerAt = -99, justWon = false, lastLevel = 1, ui = null;
  const now = () => (typeof clock === 'number' && isFinite(clock)) ? clock : 0;
  const inScene = name => typeof scene !== 'undefined' && scene === name;
  const fp = () => typeof firstPerson !== 'undefined' && !!firstPerson;
  // Wall groups of the cut-away (room.js). Standalone VM tests have neither.
  const inGroup = (group, fn) => typeof cutGroup === 'function' ? cutGroup(group, fn) : fn();
  const cutting = () => typeof getCutawayState === 'function' && !!getCutawayState();
  // One time-of-day table for the house (sky.js). Without it (standalone VM tests)
  // the same thresholds apply; integer hours give exactly the old periods.
  const period = h => typeof houseSky !== 'undefined' && houseSky && houseSky.phase ? houseSky.phase(h)
    : (h < 6 || h >= 19) ? 'night' : (h < 8 || h >= 16.5) ? 'dusk' : 'day';
  // Wall-clock hour: the sky's fractional hour when sky.js is loaded (the same hour
  // the sky and the windows use), else the shared houseCore clock, else the real Date.
  const hourNow = () => typeof houseSky !== 'undefined' && houseSky && houseSky.hourNow ? houseSky.hourNow()
    : typeof houseCore !== 'undefined' && houseCore.clock ? houseCore.clock.hours() : new Date().getHours();
  const hourOf = hour => hour === undefined ? hourNow() : (Number(hour) || 0);
  const flowerCount = () => {
    const w = typeof world !== 'undefined' ? world : null;
    return Number(w && w.flowers) || 0;
  };
  const PAL = {
    day: { sky: '#96dafa', grass: ['#79a553', '#73a04e', '#80ac59'], hedge: '#4f8a43', hedgeTop: '#62a050',
      leaf: '#5c9a48', water: '#7cc7d9', shine: '#e4f8ff', stone: '#d9ccb2', path: '#e8ddc6' },
    dusk: { sky: '#f2b38f', grass: ['#6f9750', '#69914b', '#769d55'], hedge: '#47763f', hedgeTop: '#57894a',
      leaf: '#548842', water: '#c79fb8', shine: '#ffe4cf', stone: '#cdbca4', path: '#dfcdb2' },
    night: { sky: '#263055', grass: ['#4d6d47', '#486843', '#53744c'], hedge: '#2f5236', hedgeTop: '#3a6140',
      leaf: '#355c3a', water: '#2e4f78', shine: '#b4ceff', stone: '#8f8aa0', path: '#a29db2' },
  };

  // ---- 手绘远景（Canvas 2D，只在 paint() 回调里执行一次）
  const SKY = { day: ['#6cbcec', '#b9e3fa', '#eefaff'], dusk: ['#5b5ca8', '#e597a0', '#ffd49c'],
    night: ['#0d1436', '#1d2958', '#37477c'] };
  const HILLS = { day: ['#b9d2ec', '#9cc6b0', '#7fb36d', '#6aa257'], dusk: ['#b597c4', '#8e80a8', '#627f60', '#557a4d'],
    night: ['#2b3a6c', '#243659', '#1f3c3a', '#1b392d'] };
  function seeded(s) { return () => (s = (s * 16807) % 2147483647) / 2147483647; }
  function disc(c, x, y, r) { c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill(); }
  function halo(c, x, y, r, col) {
    const g = c.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, col); g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g; c.fillRect(x - r, y - r, r * 2, r * 2);
  }
  function ridge(c, w, h, base, amp, col, seed) {
    c.fillStyle = col; c.beginPath(); c.moveTo(0, h);
    for (let x = 0; x <= w; x += 8) {
      c.lineTo(x, base - amp * (.55 * Math.sin(x * .006 + seed) + .3 * Math.sin(x * .017 + seed * 2) +
        .15 * Math.sin(x * .041 + seed * 3)));
    }
    c.lineTo(w, h); c.closePath(); c.fill();
  }
  function cloud(c, x, y, s, col) {
    c.fillStyle = col;
    disc(c, x, y, 14 * s); disc(c, x + 15 * s, y + 4 * s, 11 * s); disc(c, x - 15 * s, y + 5 * s, 10 * s);
    c.fillRect(x - 24 * s, y + 4 * s, 50 * s, 10 * s);
  }
  function castle(c, x, y, p) {
    const body = p === 'night' ? '#3e4e86' : p === 'dusk' ? '#cdb0cc' : '#f6ecdc';
    const roof = p === 'night' ? '#5e4e90' : '#e07a8f';
    const lit = p === 'night' ? '#ffd96b' : '#8aa6c8';
    c.fillStyle = body; c.fillRect(x - 30, y - 34, 60, 46);
    for (const [dx, tw, th] of [[-36, 14, 56], [36, 14, 56], [0, 18, 76]]) {
      c.fillStyle = body; c.fillRect(x + dx - tw / 2, y - th, tw, th + 12);
      c.fillStyle = roof; c.beginPath(); c.moveTo(x + dx - tw / 2 - 3, y - th);
      c.lineTo(x + dx, y - th - tw * 1.4); c.lineTo(x + dx + tw / 2 + 3, y - th); c.closePath(); c.fill();
      c.fillStyle = lit; c.fillRect(x + dx - 2, y - th + 10, 4, 7);
    }
    c.fillStyle = '#ffd36b'; c.beginPath(); c.moveTo(x, y - 101); c.lineTo(x + 11, y - 97); c.lineTo(x, y - 93);
    c.closePath(); c.fill();
    c.fillStyle = p === 'night' ? '#ffd96b' : '#9b7b6b'; c.fillRect(x - 6, y - 14, 12, 16);
  }
  function balloon(c, x, y) {
    c.fillStyle = '#ff9aa2'; disc(c, x, y, 13);
    c.fillStyle = '#ffe08a'; c.fillRect(x - 4, y - 12, 8, 22);
    c.strokeStyle = '#8a6a5a'; c.lineWidth = 1; c.beginPath();
    c.moveTo(x - 9, y + 9); c.lineTo(x - 4, y + 24); c.moveTo(x + 9, y + 9); c.lineTo(x + 4, y + 24); c.stroke();
    c.fillStyle = '#a07050'; c.fillRect(x - 5, y + 23, 10, 7);
  }
  // 远景坐标：画布 1024×256 铺满北墙 x[-12,12] y[0,5.4]。第三人称初始视野里，
  // 拱门(x≈±2.5)和两棵树(x≈±5)之间的空隙最显眼，所以太阳/月亮放在 x≈4.3，城堡+彩虹+热气球放在左侧空隙。
  const MX = x => (x + 12) / 24, MY = y => 1 - y / 5.4;
  function sunRays(c, x, y, r0, r1, col) {
    c.strokeStyle = col; c.lineWidth = 2.2; c.lineCap = 'round'; c.beginPath();
    for (let k = 0; k < 12; k++) {
      const a = k * Math.PI / 6 + .13, l = k % 2 ? r1 * .8 : r1;
      c.moveTo(x + Math.cos(a) * r0, y + Math.sin(a) * r0); c.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
    }
    c.stroke();
  }
  function paintMural(c, w, h, p) {
    const r = seeded(p === 'night' ? 11 : p === 'dusk' ? 23 : 37), H = HILLS[p];
    const sx = w * MX(4.3);
    const sky = c.createLinearGradient(0, 0, 0, h * .8);
    SKY[p].forEach((s, i) => sky.addColorStop(i / 2, s));
    c.fillStyle = sky; c.fillRect(0, 0, w, h);
    if (p === 'night') {
      for (let i = 0; i < 160; i++) {
        c.globalAlpha = .35 + r() * .65; c.fillStyle = r() < .25 ? '#fff4c4' : '#e6ecff';
        const s = r() < .08 ? 2.6 : 1.3; c.fillRect(r() * w, r() * h * .62, s, s);
      }
      c.globalAlpha = 1; c.strokeStyle = '#fff7d6'; c.lineWidth = 1.3;
      for (let i = 0; i < 9; i++) {
        const x = r() * w, y = 8 + r() * h * .4, s = 3 + r() * 4;
        c.beginPath(); c.moveTo(x - s, y); c.lineTo(x + s, y); c.moveTo(x, y - s); c.lineTo(x, y + s); c.stroke();
      }
      // 流星划过左侧空隙
      const x0 = w * MX(-4.7), y0 = h * .04, x1 = w * MX(-3.3), y1 = h * .12;
      const g = c.createLinearGradient(x0, y0, x1, y1);
      g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(1, 'rgba(255,250,220,.9)');
      c.strokeStyle = g; c.lineWidth = 2; c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke();
      // 月牙（带淡淡的月晕和两颗伴星）
      const my = h * MY(4.1);
      halo(c, sx, my, 62, 'rgba(255,240,190,.4)');
      c.fillStyle = '#fff3cc'; disc(c, sx, my, 19);
      c.fillStyle = '#f3e2a8'; disc(c, sx - 8, my + 6, 3); disc(c, sx - 12, my - 2, 2);
      c.fillStyle = sky; disc(c, sx + 9, my - 6, 16);              // 用天空渐变切出月牙
      c.fillStyle = '#fff7d6'; disc(c, sx + 26, my + 12, 1.8); disc(c, sx - 24, my - 16, 1.4);
    } else if (p === 'dusk') {
      const sy = h * MY(3.45);
      halo(c, sx, sy, 130, 'rgba(255,190,120,.55)');
      c.fillStyle = '#ffe2a0'; disc(c, sx, sy, 23);
      c.fillStyle = '#ffc56e'; disc(c, sx, sy + 4, 19);
      c.fillStyle = 'rgba(255,214,222,.55)';
      for (let i = 0; i < 5; i++) c.fillRect(r() * w * .8, h * (.14 + i * .07), 120 + r() * 160, 4 + r() * 4);
      for (let i = 0; i < 3; i++) cloud(c, 80 + r() * (w - 160), 20 + r() * h * .2, .6 + r() * .4, 'rgba(255,220,230,.75)');
    } else {
      const sy = h * MY(4.1);
      halo(c, sx, sy, 78, 'rgba(255,248,200,.7)');
      sunRays(c, sx, sy, 27, 38, 'rgba(255,226,120,.85)');
      c.fillStyle = '#fff4b8'; disc(c, sx, sy, 22);
      c.fillStyle = '#ffe58a'; disc(c, sx, sy, 16);
      c.lineWidth = 5;
      // 彩虹拱在左侧城堡上方
      ['#ff9aa2', '#ffd29a', '#fff3a0', '#b8f0a8', '#a8d8ff', '#c9b2ff'].forEach((col, i) => {
        c.globalAlpha = .34; c.strokeStyle = col; c.beginPath();
        c.arc(w * MX(-4), h * .86, 190 - i * 5, Math.PI * 1.02, Math.PI * 1.98); c.stroke();
      });
      c.globalAlpha = 1;
      for (let i = 0; i < 6; i++) {
        const cx = 40 + r() * (w - 80);
        if (Math.abs(cx - sx) > 60) cloud(c, cx, 18 + r() * h * .28, .7 + r() * .6, 'rgba(255,255,255,.92)');
      }
      balloon(c, w * MX(-3), h * .2);
    }
    ridge(c, w, h, h * .52, 30, H[0], 1.3);
    castle(c, w * MX(-4), h * .55, p);
    ridge(c, w, h, h * .62, 22, H[1], 4.1);
    ridge(c, w, h, h * .72, 14, H[2], 7.7);
    for (let i = 0; i < 28; i++) {
      const x = r() * w, y = h * .7 + r() * h * .06, s = 6 + r() * 8;
      c.fillStyle = H[3]; c.fillRect(x - 1.5, y - s * .2, 3, s * .8); disc(c, x, y - s * .7, s);
    }
    const m = c.createLinearGradient(0, h * .78, 0, h);
    m.addColorStop(0, H[3]); m.addColorStop(1, H[2]);
    c.fillStyle = m; c.fillRect(0, h * .79, w, h * .21);
    c.globalAlpha = p === 'night' ? .45 : .9;
    for (let i = 0; i < 120; i++) { c.fillStyle = PETALS[i % 7]; disc(c, r() * w, h * .81 + r() * h * .18, 1.4 + r() * 1.6); }
    c.globalAlpha = 1;
  }
  function mural(p) {
    if (!tex[p] && typeof paint === 'function') tex[p] = paint(1024, 256, (c, w, h) => paintMural(c, w, h, p));
    return tex[p];
  }

  // ---- 圆润造型：网格只建一次；裸 VM（没有 gl / mesh / houseIndoorFX）退回方块
  const shapes = new Map();
  function shape(key, faces) {
    if (typeof houseIndoorFX === 'undefined' || typeof mesh !== 'function' || typeof draw !== 'function' ||
        typeof gl === 'undefined' || !gl) return null;
    let s = shapes.get(key);
    if (!s) {
      const list = faces(houseIndoorFX);
      // 朝南的面心，用来贴花和果子
      const front = list.filter(f => f[0][2] > .55)
        .map(f => [0, 1, 2].map(k => (f[1][0][k] + f[1][1][k] + f[1][2][k] + f[1][3][k]) / 4));
      s = { mesh: mesh(list), front };
      shapes.set(key, s);
    }
    return s;
  }
  // 单位圆盘（底面在 y0）和单位球，按尺寸缩放后画出
  function disc3(x, y0, z, rx, h, rz, color, glow = 0) {
    const s = shape('disc', F => F.cylinderFaces(0, 0, 0, 1, 1, 14));
    if (!s) return box(x, y0 + h / 2, z, rx * 2, h, rz * 2, color, glow);
    draw(s.mesh, mul(translate(x, y0, z), scale(rx, h, rz)), rgb(color), null, glow);
  }
  function blob(x, y, z, rx, ry, rz, color) {
    const s = shape('ball', F => F.sphereFaces(0, 0, 0, 1, 1, 1, 10, 6));
    if (!s) return box(x, y, z, rx * 2, ry * 2, rz * 2, color);
    draw(s.mesh, mul(translate(x, y, z), scale(rx, ry, rz)), rgb(color), null, 0);
  }
  // 树冠：三团（主冠、顶冠、朝花台一侧的小冠），各自一个缓存网格
  function crown(x, z, sway, colors) {
    const inward = -Math.sign(x);
    const clumps = [[0, 3.55, .15, 1.08, 1], [-.15 * inward, 4.4, .12, .8, 2], [.95 * inward, 2.95, .3, .68, 3],
      [-.85 * inward, 3.15, .2, .66, 4]];
    const dots = [];
    for (let i = 0; i < clumps.length; i++) {
      const [dx, y, dz, r, seed] = clumps[i];
      const s = shape('crown' + seed + ':' + r, F => F.treeCanopyFaces(0, 0, 0, r, seed));
      if (!s) return null;
      const ox = x + dx + sway * (1 + i * .25);
      draw(s.mesh, translate(ox, y, z + dz), rgb(colors[i % 3]), null, 0);
      const p = s.front[(i * 7 + 3) % s.front.length], q = s.front[(i * 13 + 11) % s.front.length];
      for (const [px, py, pz] of [p, q]) dots.push([ox + px, y + py, z + dz + pz + .02]);
    }
    return dots;
  }
  function tree(x, z, t, live, night, kind) {
    const sway = live ? .06 * Math.sin(t * .8 + x) : 0;
    box(x, 1.45, z, .46, 2.9, .46, '#7a5134');
    box(x - .45 * Math.sign(x), 2.35, z, .8, .16, .18, '#7a5134');
    const A = kind === 'blossom'
      ? (night ? ['#b27a9c', '#9c6a8c', '#c48aaa'] : ['#f6bfd2', '#eea4be', '#fbd3e0'])
      : (night ? ['#2f5a3e', '#3a6a46', '#28503a'] : ['#5aa04c', '#4c8f44', '#6cb158']);
    let dots = crown(x, z, sway, A);
    if (!dots) {
      box(x + sway, 3.3, z, 3.1, 1.5, 1.7, A[0]);
      box(x + sway * 1.4 - .2, 4.2, z + .05, 2.3, 1, 1.4, A[1]);
      box(x + sway * 1.7 + .5, 4.85, z, 1.3, .6, 1.1, A[2]);
      box(x + sway - 1.2, 3.05, z + .25, 1.1, .8, 1.2, A[2]);
      const fx = [-1.1, -.4, .5, 1.2, -.7, .3], fy = [3, 3.6, 3.2, 3.7, 4.3, 4.5];
      dots = fx.map((dx, k) => [x + sway + dx, fy[k], fy[k] > 3.9 ? z + .77 : z + .87]);
    }
    if (!live) return;            // 不在花园时省掉果子/花点
    dots.forEach(([px, py, pz], k) => {
      if (kind === 'blossom') box(px, py, pz, .14, .14, .05, night ? '#e6b7d0' : '#fff0f5');
      else box(px, py - .05 * Math.sin(t + k), pz, .18, .22, .18, night ? '#ffd66b' : '#ffb347', night ? 1 : 0);
    });
  }
  // 东侧茶席：木柱凉亭（顶上几道淡色玻璃条）、圆茶桌、两只小凳
  function teaGarden(night) {
    const wood = '#8a5a34', glass = night ? '#6f86b5' : '#cfeaf2';
    for (const x of [7, 9.4]) for (const z of [1.4, 3.8]) {
      box(x, 1.4, z, .11, 2.8, .11, wood);
      box(x, .06, z, .24, .12, .24, '#b8ae9c');
    }
    for (const z of [1.4, 3.8]) box(8.2, 2.84, z, 2.75, .12, .14, wood);
    for (const x of [7, 8.2, 9.4]) box(x, 2.94, 2.6, .12, .08, 2.75, wood);
    for (const x of [7.6, 8.8]) box(x, 2.93, 2.6, .5, .025, 2.4, glass, night ? 0 : .35);
    disc3(8.2, 0, 2.6, .34, .06, .34, wood);
    disc3(8.2, .06, 2.6, .09, .6, .09, wood);
    disc3(8.2, .66, 2.6, .8, .07, .8, '#b9824f');
    blob(8.2, .87, 2.6, .16, .14, .16, '#4f6d8c');
    box(8.38, .9, 2.6, .18, .035, .035, '#4f6d8c');
    for (const [x, z] of [[7.82, 2.85], [8.55, 2.3]]) disc3(x, .73, z, .07, .11, .07, '#fff2d6');
    for (const [x, z] of [[7.1, 2.6], [9.3, 2.6]]) {
      disc3(x, 0, z, .12, .4, .12, wood);
      disc3(x, .4, z, .28, .1, .28, '#d79a4e');
    }
  }
  // 前景小景：都很矮（≤0.6），在主路两侧 x≈±4.4，左右呼应
  function nook(s, t, night, P) {
    const cx = s * 4.4, cz = 2.6, bx = cx + s * .2, bz = cz - .1;
    const moss = night ? '#4c7448' : '#86b960', pebble = night ? '#9d97ab' : '#e6dcc8';
    box(cx, .012, cz, 1.7, .02, 1.15, night ? '#3d5c3c' : '#5f8f45');
    box(bx, .17, bz, .62, .34, .5, P.stone);
    box(bx, .355, bz, .5, .05, .4, moss);
    box(bx - s * .18, .25, bz + .26, .2, .1, .02, moss);
    box(cx - s * .38, .07, cz + .32, .26, .14, .22, pebble);
    box(cx - s * .62, .04, cz + .02, .14, .08, .12, pebble);
    // 草丛：五片细叶随风摆
    for (let k = 0; k < 5; k++) {
      const h = .3 + .05 * ((k * 3) % 5);
      box(cx + s * (.62 + k * .07) + .03 * Math.sin(t * 1.5 + k + s), h / 2, cz + .08 * (k % 3) - .05, .035, h, .035,
        k % 2 ? '#5d9e46' : '#4a8a3c');
    }
    // 三支铃兰：白天白色小铃，夜里发出淡蓝微光
    for (let k = 0; k < 3; k++) {
      const fx = cx - s * (.05 + k * .2), fz = cz + .42 - .06 * k, hgt = .38 + .06 * (k % 2);
      const nod = .025 * Math.sin(t * 1.1 + k * 1.7 + s);
      box(fx, hgt / 2, fz, .025, hgt, .025, '#3f7d3a');
      box(fx + .06, .1, fz, .1, .02, .05, '#5d9e46');
      box(fx + nod, hgt - .04, fz + .02, .1, .09, .1, night ? '#bfe9ff' : '#fffaf0', night ? 1 : 0);
    }
    if (s < 0) {
      // 瓢虫在石头顶上绕圈；夜里睡觉不动
      const a = night ? 1 : t * .5, lx = bx + .17 * Math.cos(a), lz = bz + .12 * Math.sin(a);
      box(lx, .4, lz, .11, .05, .09, '#e0453a');
      box(lx, .43, lz, .035, .02, .035, '#2b2226');
      box(lx - .07 * Math.sin(a), .4, lz + .07 * Math.cos(a), .05, .04, .05, '#2b2226');
    } else {
      // 蜗牛沿着石头前慢慢来回散步（很慢，不打扰）
      const ph = night ? 0 : t * .12, dir = Math.cos(ph) >= 0 ? 1 : -1, sx = cx - .15 + .3 * Math.sin(ph), sz = cz + .64;
      box(sx, .025, sz, .3, .05, .08, '#e8d3b0');
      box(sx - dir * .03, .12, sz, .17, .17, .12, '#c98a4a');
      box(sx - dir * .03, .12, sz + .065, .08, .08, .01, '#f1c27d');
      for (const dz of [-.025, .025]) box(sx + dir * .14, .1, sz + dz, .015, .1, .015, '#e8d3b0');
    }
  }
  function garden(hour) {
    const p = period(hourOf(hour)), P = PAL[p], t = now(), live = inScene('花园'), night = p === 'night';
    inGroup('garden-floor', () => {
      // 地面：三色草地格 + 踏石小径 + 花台下的石板
      for (let i = -6; i < 6; i++) for (let j = 0; j < 3; j++) box(i * 2 + 1, -.1, -4 + j * 4, 2, .2, 4, P.grass[(i + j + 9) % 3]);
    });
    // 踏石沿一道缓缓的 S 弯，从南门走到花台
    for (let k = 0; k < 8; k++) {
      disc3(.62 * Math.sin(k / 7 * Math.PI * 2), 0, 5.4 - k * .95, .46 - .05 * (k % 2), .045, .34, k % 2 ? P.stone : P.path);
    }
    box(0, .015, -2.75, 4.6, .03, 2.3, P.stone);
    box(0, .03, -2.75, 4.2, .03, 1.9, P.path);

    // 北墙 + 手绘远景（天空、彩虹/月亮、三层山、城堡、远树、花野）
    inGroup('garden-north', () => {
      box(0, 2.7, -5.3, 24, 5.4, .4, P.sky);
      const m = mural(p);
      if (m && typeof sign === 'function') sign(m, 0, 2.7, -5.07, 24, 5.4);

      // 飘过的云（在远景前，营造景深）
      if (live && !night) {
        for (let k = 0; k < 3; k++) {
          const x = (((t * .18 + k * 8.7) % 26) + 26) % 26 - 13;
          const fade = Math.max(0, Math.min(1, (10.8 - Math.abs(x)) / 1.5));
          if (fade <= 0) continue;
          const y = 4.7 + .12 * k, cw = (1.6 + .4 * k) * fade, cc = p === 'dusk' ? '#ffdcd2' : '#ffffff';
          box(x, y, -4.92, cw, .3 * fade + .02, .1, cc);
          box(x - .3 * fade, y + .18, -4.92, cw * .55, .28 * fade + .02, .1, cc);
          box(x + .35 * fade, y + .1, -4.94, cw * .45, .24 * fade + .02, .1, cc);
        }
      }
    });

    // 后排绿篱：高低两层圆团，夹着小花
    for (let k = 0; k < 10; k++) {
      const x = -10.8 + k * 2.4, hh = .95 + .1 * ((k * 7) % 3);
      blob(x, hh * .55, -4.72, 1.15, hh * .6, .4, P.hedge);
      blob(Math.min(11.1, x + 1.1), hh * .3, -4.45, .7, hh * .42, .32, P.hedgeTop);
      if (live) {
        box(x - .5, hh * .7, -4.34, .14, .14, .06, PETALS[k % 7]);
        box(x + .45, hh * .45, -4.33, .14, .14, .06, PETALS[(k + 3) % 7]);
      }
    }

    // 两棵童话树：左粉樱，右星果（夜里果子会发光）
    tree(-6.6, -4.05, t, live, night, 'blossom');
    tree(6.6, -4.05, t, live, night, 'star');
    if (live && !night) {
      for (let k = 0; k < 6; k++) {
        const fall = (t * .4 + k * .77) % 4.4;
        box(-6.6 + 1.5 * Math.sin(k * 2.1) + .4 * Math.sin(t * 1.2 + k), 4.4 - fall, -3.1 + .5 * Math.cos(k * 1.3),
          .09, .05, .09, '#f8c6d6');
      }
    }

    // 白色花拱门 + 雕花木楣
    inGroup('garden-arch', () => {
      const W = '#f6f1e7';
      for (const s of [-1, 1]) {
        box(s * 2.35, 2.25, -4.4, .18, 4.5, .18, W);
        for (let k = 0; k < 5; k++) {
          box(s * 2.35 + s * .06 * (k % 2 ? 1 : -1), .7 + k * .8, -4.3, .32, .26, .12, P.leaf);
          if (k % 2 === 0) box(s * 2.45, 1 + k * .8, -4.22, .16, .16, .06, PETALS[(k + (s > 0 ? 2 : 0)) % 7]);
        }
      }
      box(0, 4.55, -4.4, 4.9, .18, .22, W);
      box(0, 4.78, -4.4, 3.4, .16, .2, W);
      box(0, 4.98, -4.4, 1.8, .14, .18, W);
      for (let k = 0; k < 7; k++) {
        const x = -1.8 + k * .6;
        box(x, 4.62, -4.25, .34, .22, .1, P.leaf);
        box(x + .1, 4.68, -4.2, .15, .15, .06, PETALS[(k * 2) % 7]);
      }
      box(0, 4.34, -4.4, 4.7, .14, .14, '#8a5a34');
      if (typeof sign === 'function' && typeof panels !== 'undefined' && typeof rooms !== 'undefined') {
        const gi = rooms.indexOf('花园');
        if (gi >= 0 && panels[gi]) sign(panels[gi], 0, 4.34, -4.31, 1.55, .48);
      }
      // 每赢一局，拱门下多挂一颗露珠灯（只在本次打开页面期间）
      const orbs = Math.min(wins, 7);
      for (let k = 0; k < orbs; k++) {
        box((k - (orbs - 1) / 2) * .5, 4.14 + .04 * Math.sin(t * 1.5 + k), -4.3, .13, .13, .13,
          ['#bfe9ff', '#ffd6f0', '#fff3a8'][k % 3], 1);
      }
    });

    // 花台（保留原桌子位置）与原有花朵
    for (const x of [-1.45, 1.45]) for (const z of [-3.35, -2.25]) box(x, .5, z, .16, 1, .16, '#774636');
    box(0, .25, -2.8, 2.9, .06, .08, '#6a3e30');
    box(0, 1, -2.8, 3.6, .18, 1.45, '#613c31');
    box(0, 1.2, -2.2, 3.3, .2, .06, '#9a6845');
    box(0, 1.2, -3.5, 3.3, .2, .06, '#9a6845');
    for (const s of [-1, 1]) box(s * 1.62, 1.2, -2.85, .06, .2, 1.3, '#9a6845');
    box(0, 1.22, -2.85, 3.2, .08, 1.24, '#4b3326');
    for (let k = 0; k < 5; k++) box(-1.2 + k * .6, 1.2, -2.165, .08, .08, .01, PETALS[(k * 3) % 7]);
    const pal = typeof colors !== 'undefined' && Array.isArray(colors) && colors.length ? colors : PETALS;
    const nf = Math.min(24, Math.max(0, Math.floor(flowerCount())));
    for (let k = 0; k < nf; k++) {
      const x = (k % 8 - 3.5) * .4, z = -3.3 + Math.floor(k / 8) * .45, c = pal[k % pal.length];
      const hy = 1.78 + .06 * Math.sin(t + k);
      box(x, 1.5, z, .045, .5, .045, '#2f6b3a');
      if (live) box(x + .07, 1.42, z, .12, .035, .06, '#4f9a45');
      box(x, hy, z, .3, .11, .11, c);
      box(x, hy, z, .11, .3, .11, c);
      box(x, hy, z + .045, .11, .11, .06, '#ffd54a');
    }
    // 露珠灯：提示这里有小游戏
    const pulse = .5 + .5 * Math.sin(t * 2);
    box(2.45, .65, -2.5, .1, 1.3, .1, '#8a6a4a');
    box(2.45, 1.33, -2.5, .3, .06, .3, '#8a6a4a');
    box(2.45, 1.52 + .03 * pulse, -2.5, .24 + .04 * pulse, .3, .24, '#bfe9ff', 1);

    // 左：小池塘（锦鲤、睡莲、粼光）
    const px = -8, pz = -2.4;
    disc3(px, 0, pz, 1.9, .08, 1.2, P.stone);
    disc3(px, .05, pz, 1.7, .06, 1, P.water);
    // 水边一圈圆石，大小错落
    for (let k = 0; k < 10; k++) {
      const a = k * Math.PI / 5, s = .17 + .04 * ((k * 5) % 3);
      blob(px + 1.8 * Math.cos(a), .08, pz + 1.1 * Math.sin(a), s, s * .65, s * .85, k % 3 ? P.stone : '#b8ae9c');
    }
    const mx = 9.2, mz = -3.3, cap = night ? '#b23a3e' : '#dd4a43';
    if (!live) {
      // 从大厅门口只能远远看到轮廓：池塘、蘑菇屋、风车杆、两侧花圃土，细节都省掉
      box(mx, .7, mz, 1, 1.4, 1, '#f4e8d2');
      box(mx, 1.62, mz, 2.1, .5, 1.9, cap);
      box(mx, 1.98, mz, 1.4, .3, 1.3, cap);
      box(-10.5, 1.3, -3.9, .08, 2.6, .08, '#efe6d6');
      for (const s of [-1, 1]) box(s * 10.7, .1, 1.2, 1.1, .2, 6.8, '#6a4632');
      return;
    }
    box(px - .8, .115, pz + .3, .5, .015, .4, '#5c9e4a');
    box(px + .9, .115, pz - .4, .42, .015, .36, '#6aa957');
    box(px + .9, .17, pz - .4, .16, .12, .16, '#f7a8c8');
    for (const [dx, dz, s] of [[-1.9, .9, .34], [1.85, -1, .3], [-1.7, -1.1, .26]]) blob(px + dx, .12, pz + dz, s / 2, s * .35, s / 2, '#b8ae9c');
    for (let k = 0; k < 3; k++) box(px - 1.3 + (t * .25 + k * .9) % 2.6, .115, pz - .6 + k * .55, .5, .01, .05, P.shine);
    for (let k = 0; k < 2; k++) {
      const a = t * .6 + k * Math.PI;
      box(px + 1.1 * Math.cos(a), .12, pz + .6 * Math.sin(a), .26, .03, .12, k ? '#ff8c42' : '#fff1e0');
    }

    // 右：蘑菇小屋（夜里窗子亮灯）
    box(mx, .7, mz, 1, 1.4, 1, '#f4e8d2');
    box(mx, 1.62, mz, 2.1, .5, 1.9, cap);
    box(mx, 1.98, mz, 1.4, .3, 1.3, cap);
    box(mx, 2.18, mz, .6, .14, .6, cap);
    for (const [dx, dy] of [[-.62, 1.62], [.08, 1.7], [.7, 1.58]]) box(mx + dx, dy, mz + .96, .18, .14, .03, '#fff8ee');
    for (const dx of [-.3, .35]) box(mx + dx, 2, mz + .66, .14, .12, .03, '#fff8ee');
    box(mx, .42, mz + .51, .38, .66, .03, '#7a4a2f');
    box(mx + .12, .42, mz + .53, .05, .05, .02, '#ffd36b');
    box(mx, 1.05, mz + .51, .22, .22, .03, night ? '#ffd36b' : '#a8dcef', night ? 1 : 0);
    box(mx - 1.4, .2, mz + .6, .12, .4, .12, '#f4e8d2');
    box(mx - 1.4, .45, mz + .6, .42, .16, .42, '#f39ab6');
    box(mx + 1.5, .15, mz + .6, .1, .3, .1, '#f4e8d2');
    box(mx + 1.5, .34, mz + .6, .32, .12, .32, '#ffc36b');

    // 小径旁会发光的小蘑菇（矮，不挡路）
    for (const [x, z] of [[-1.5, .6], [1.45, 1.8], [-1.4, 3]]) {
      box(x, .14, z, .07, .28, .07, '#f1e6d6');
      box(x, .3, z, .26, .1, .26, night ? '#7ff0e0' : '#f7a8c8', night ? 1 : 0);
    }

    // 风车花（会转）
    const wx = -10.5, wy = 2.6, wz = -3.9;
    box(wx, 1.3, wz, .08, 2.6, .08, '#efe6d6');
    box(wx, wy, wz + .08, .12, .12, .08, '#ffd54a');
    const a0 = t * 1.6;
    for (let b = 0; b < 4; b++) {
      const a = a0 + b * Math.PI / 2, ca = Math.cos(a), sa = Math.sin(a);
      for (let q = 1; q <= 3; q++) {
        const s = .2 - .04 * q;
        box(wx + ca * q * .16, wy + sa * q * .16, wz + .06, s, s, .03, PETALS[(b * 2) % 7]);
      }
    }

    // 两侧花圃
    for (const s of [-1, 1]) {
      const x = s * 10.7;
      box(x, .08, 1.2, 1.1, .16, 6.8, '#8a5a3c');
      box(x, .12, 1.2, .95, .12, 6.6, '#4b3326');
      for (let k = 0; k < 8; k++) {
        const z = -1.8 + k * .85, fx = x + (k % 2 ? .2 : -.2), sw = .05 * Math.sin(t * 1.3 + k + s);
        box(fx, .36, z, .04, .4, .04, '#3f7d3a');
        box(fx + sw, .6, z, .2, .2, .2, PETALS[(k * 3 + (s > 0 ? 1 : 0)) % 7]);
      }
    }

    if (typeof houseIndoorFX !== 'undefined') teaGarden(night);

    // 草地两侧前景：左右呼应的两簇小景（长苔的石头、草丛、铃兰；左边瓢虫绕石头爬，右边蜗牛慢慢散步）
    nook(-1, t, night, P);
    nook(1, t, night, P);

    // 白天蝴蝶，黄昏/夜里萤火虫
    if (!night) {
      for (let k = 0; k < 4; k++) {
        const ph = k * 1.9, bx = (k < 2 ? -4 : 4) + 2.6 * Math.sin(t * .35 + ph);
        const by = 1.9 + .5 * Math.sin(t * .8 + ph) + .15 * k, bz = -1.2 + 1.6 * Math.cos(t * .27 + ph);
        const f = .05 + .2 * Math.abs(Math.sin(t * 8 + ph)), c = PETALS[(k * 2 + 1) % 7];
        box(bx - .04 - f / 2, by, bz, f, .2, .03, c);
        box(bx + .04 + f / 2, by, bz, f, .2, .03, c);
        box(bx, by, bz, .05, .16, .05, '#3b2b2b');
      }
    }
    const flies = night ? 14 : p === 'dusk' ? 5 : 0;
    for (let k = 0; k < flies; k++) {
      const ph = k * 2.3, on = .5 + .5 * Math.sin(t * 2.2 + ph);
      if (on < .15) continue;
      const s = .07 * on + .03;
      box(-9 + 18 * ((k * .618) % 1) + .8 * Math.sin(t * .5 + ph), .6 + 1.8 * ((k * .37) % 1) + .3 * Math.sin(t * .9 + ph),
        -3.8 + 5 * ((k * .29) % 1) + .5 * Math.cos(t * .4 + ph), s, s, s, '#fff2a0', 1);
    }
    // 赢了小游戏后关上本子：花台上旋起一阵花瓣
    const age = t - cheerAt;
    if (age >= 0 && age < 9) {
      for (let k = 0; k < 20; k++) {
        const a = k * .9 + age * 1.8, r = .5 + age * .28, y = 1.9 + age * .45 + (k % 5) * .14;
        if (y > 5.2) continue;
        box(Math.cos(a) * r, y, -2.8 + Math.sin(a) * r * .6, .12, .12, .04, PETALS[k % 7], 1);
      }
    }
  }

  // ---------------------------------------------------------------- 中央大厅的呼应点缀
  function hallEye() {
    try {
      if (typeof kid === 'undefined' || !kid || typeof currentArea !== 'function') return null;
      const a = currentArea() || {};
      return { x: kid.x + (a.x || 0), z: kid.z + (a.z || 0) };
    } catch (e) { return null; }
  }
  // 一组小方块 [x, y, z, w, h, d, color, glow]：still 只建一次，moving 每帧填同一块缓冲；没有批处理时逐个画。
  const buffers = {};
  const canBatch = () => typeof createStaticBatch === 'function' && typeof createDynamicBatch === 'function' &&
    typeof structureLog !== 'undefined' && !structureLog;
  const asItem = ([x, y, z, w, h, d, color, glow = 0]) => ({ x, y, z, w, h, d, color, glow });
  function still(key, build) {
    if (canBatch() && (buffers[key] ||= createStaticBatch(build().map(asItem)))) return drawBatch(buffers[key]);
    for (const b of build()) box(...b);
  }
  function moving(key, list) {
    if (canBatch() && (buffers[key] ||= createDynamicBatch())) return drawBatch(updateDynamicBatch(buffers[key], list.map(asItem)));
    for (const b of list) box(...b);
  }
  function hall(hour) {
    const p = period(hourOf(hour)), t = now(), night = p === 'night';
    // 1) 原有盆栽顶上开出小花（仅无 villa 雕塑树时绘制，避免悬浮）
    if (typeof houseIndoorVilla === 'undefined') {
      for (const s of [-1, 1]) for (const z of [-21, -8, 6, 18]) for (let k = 0; k < 3; k++) {
        box(s * 4.98, 1.4 + k * .3 + .03 * Math.sin(t * 1.2 + z + k), z + (k - 1) * .28, .06, .16, .16, PETALS[(k * 2 + (s > 0 ? 3 : 0) + (z & 3)) % 7]);
      }
    }
    // 2) 通往花园的花瓣小径（贴在地毯上，平的，不挡路）：静态，一批画完
    still('petals', () => Array.from({ length: 8 }, (_, k) => {
      const z = -21.05 + k * 1.3, x = 1.1 * Math.sin(k * 1.4), c = PETALS[k % 7];
      return [[x, .039, z, .34, .014, .12, c], [x, .039, z, .12, .014, .34, c], [x, .0525, z, .1, .014, .1, '#ffe9a8']];
    }).flat());
    // 3) 侧墙顶部的花环（避开侧门洞）。花环跟着所在的墙一起剖开；
    //    没有剖墙时（独立运行），第三人称贴墙那侧仍然不画，免得挡视线。
    //    新庄园大厅宽度已扩至 20 m，仅在无 houseIndoorVilla 时绘制旧走廊侧墙花环。
    if (typeof houseIndoorVilla === 'undefined' && typeof wings !== 'undefined' && Array.isArray(wings)) {
      const eye = fp() || cutting() ? null : hallEye();
      for (const s of [-1, 1]) {
        if (eye && Math.abs(eye.x - s * 7) < 1.3) continue;
        const gaps = wings.filter(r => r && r.side === s).map(r => r.row);
        inGroup(s < 0 ? 'hall-west' : 'hall-east', () => {
          for (let z = -21.5; z <= 20; z += 3) {
            if (gaps.some(g => Math.abs(z - g) < 2.3)) continue;
            box(s * 6.74, 4.5, z, .06, .3, .5, '#5f9a4c');
            box(s * 6.7, 4.47 + .03 * Math.sin(t + z), z, .06, .17, .17, PETALS[((z + 30) | 0) % 7]);
          }
        });
      }
    }
    // 4) 花之厅门廊（B3，z = -21）：门楣南面垂下一串藤叶和七色花簇，跟门廊一起剖开。
    //    最低的花在 3.8 m 以上，远高于头顶。
    const manor = typeof houseIndoorVilla !== 'undefined';
    inGroup('hall-portico', () => {
      const vine = [[0, 4.32, -20.74, manor ? 8.4 : 11.6, .12, .08, '#62a050']];
      for (let k = 0; k < 7; k++) {
        const x = (manor ? -3.6 + k * 1.2 : -5.4 + k * 1.8), sway = .04 * Math.sin(t * .9 + k);
        vine.push([x + sway, 4.12 - (k % 2) * .16, -20.72, .17, .17, .17, PETALS[k]]);
      }
      moving('vine', vine);
    });
    // 5) 花园门口附近飞出的蝴蝶 / 萤火（只在人在大厅时）
    if (!inScene('大厅')) return;
    const wingsNow = [];
    for (let k = 0; k < (night ? 5 : 2); k++) {
      const ph = k * 2.4, x = 2.6 * Math.sin(t * .3 + ph), y = 3.3 + .4 * Math.sin(t * .7 + ph), z = -18 + 3.5 * Math.cos(t * .22 + ph);
      if (night) wingsNow.push([x, y, z, .08, .08, .08, '#fff2a0', 1]);
      else {
        const f = .05 + .18 * Math.abs(Math.sin(t * 8 + ph)), c = PETALS[(k * 3 + 2) % 7];
        wingsNow.push([x - .04 - f / 2, y, z, f, .18, .03, c], [x + .04 + f / 2, y, z, f, .18, .03, c]);
      }
    }
    moving('fliers', wingsNow);
  }

  // ---------------------------------------------------------------- 花台对话框（desk）
  function mk(tag, cls, parent, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    if (parent) parent.appendChild(e);
    return e;
  }
  function btn(cls, parent, text, fn) {
    const b = mk('button', cls, parent, text);
    b.type = 'button';
    b.addEventListener('click', fn);
    return b;
  }
  function onClose() {
    if (justWon) cheerAt = now();
    justWon = false;
    ui = null;
  }
  function open() {
    if (typeof desk === 'undefined' || !desk) return;
    const root = mk('div', 'hm-root', desk);
    // 面板内的按键不冒泡给小屋（Esc 仍交给对话框关闭）；不注册任何全局按键。
    root.addEventListener('keydown', e => { if (e.key !== 'Escape') e.stopPropagation(); });

    // 原来的种花：仍可一键「种一朵花」，只用 changeWorld，最多 24
    const bed = mk('section', 'hm-bed', root);
    const f = flowerCount();
    mk('p', 'hm-count', bed, '花台 · ' + f + ' / 24');
    if (!(f >= 24)) {
      btn('hm-plant', bed, '种一朵花', () => {
        if (changeWorld({ flowers: flowerCount() + 1 })) desk.close();
      });
    }
    mk('span', 'hm-note', bed, f >= 24 ? '花台种满啦，24 朵都在风里点头。' :
      f ? '新花会排在花台的土里。' : '第一朵花会出现在花台的土里。');

    // 小游戏：露珠花圃
    const g = mk('section', 'hm-game', root);
    g.setAttribute('aria-label', '露珠花圃小游戏');
    mk('h3', 'hm-title', g, '露珠花圃');
    mk('p', 'hm-rule', g, '点一格滴一颗露珠：这格和上下左右的邻格都长大一阶。让整片花圃同时开花！');
    const legend = mk('div', 'hm-legend', g);
    STAGES.forEach((s, i) => {
      const it = mk('span', 'hm-leg', legend);
      const sp = mk('span', 'hm-cell hm-mini', it);
      sp.setAttribute('data-s', String(i));
      sp.style.setProperty('--c', PETALS[0]);
      mk('span', 'hm-sprite', sp);
      mk('span', null, it, s + (i < 3 ? ' →' : ' → 再浇结籽'));
    });
    const lv = mk('div', 'hm-levels', g);
    lv.setAttribute('role', 'group');
    lv.setAttribute('aria-label', '花圃大小');
    const lvBtns = LEVELS.map(L => btn('hm-lv', lv, L.name, () => start(L.id, true)));
    const info = mk('div', 'hm-info', g);
    const meter = mk('div', 'hm-meter', info);
    const fill = mk('span', 'hm-fill', meter);
    const stat = mk('p', 'hm-stat', info);
    stat.setAttribute('aria-live', 'polite');
    const board = mk('div', 'hm-board', g);
    board.setAttribute('role', 'group');
    board.setAttribute('aria-label', '花圃格子，方向键移动，Enter 或空格滴露珠');
    board.addEventListener('keydown', onBoardKey);
    const tools = mk('div', 'hm-tools', g);
    const undoB = btn('hm-undo', tools, '↶ 撤销', onUndo);
    const hintB = btn('hm-hintb', tools, '✦ 提示', onHint);
    btn('hm-reset', tools, '重来本局', onReset);
    btn('hm-new', tools, '换一片', () => ui && start(ui.level, true));
    const win = mk('div', 'hm-win', g);
    win.hidden = true;
    // 手机上滚到棋盘下方时，顶部的「关闭 ×」已经看不见：在最底部放一个返回按钮（不固定、不遮挡）
    const foot = mk('div', 'hm-foot', g);
    btn('hm-back', foot, '← 返回花园', () => desk.close());
    ui = { root, board, fill, stat, undoB, hintB, win, lvBtns, cells: [], game: null, level: lastLevel, focus: 0 };
    desk.addEventListener('close', onClose);   // 同一函数引用，重复添加会被去重
    start(lastLevel, false);
    // 打开时不抢焦点、回到顶部，让 sheet() 加的「关闭 ×」和标题先露出来
    desk.scrollTop = 0;
  }
  function start(level, focusBoard) {
    if (!ui) return;
    lastLevel = ui.level = level;
    const g = ui.game = newGame(level);
    ui.focus = 0;
    ui.board.replaceChildren();
    ui.board.classList.remove('hm-won');
    ui.board.style.setProperty('--hm-n', String(g.n));
    ui.cells = g.cells.map((_, i) => {
      const b = btn('hm-cell', ui.board, '', () => onPress(i));
      b.style.setProperty('--hm-i', String(i));
      b.style.setProperty('--c', PETALS[(i * 3 + level) % 7]);
      mk('span', 'hm-sprite', b);
      return b;
    });
    ui.lvBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(i === level)));
    ui.win.hidden = true;
    ui.win.replaceChildren();
    render(null);
    const N = g.cells.length;
    say('新的一片花圃：还有 ' + (N - blooms(g)) + ' 格没开花。');
    if (focusBoard) ui.cells[0].focus();
  }
  function say(text) { if (ui) ui.stat.textContent = text; }
  function render(changed) {
    const g = ui.game, n = g.n;
    ui.cells.forEach((b, i) => {
      const s = g.cells[i];
      b.setAttribute('data-s', String(s));
      b.setAttribute('aria-label', '第' + (Math.floor(i / n) + 1) + '行第' + (i % n + 1) + '列：' + STAGES[s]);
      b.tabIndex = i === ui.focus ? 0 : -1;
      b.classList.remove('hm-hint');
    });
    for (const j of changed || []) {
      const b = ui.cells[j];
      b.classList.remove('hm-grow');
      void b.offsetWidth;                // 重新触发生长动画
      b.classList.add('hm-grow');
    }
    ui.fill.style.setProperty('--hm-p', Math.round(blooms(g) / g.cells.length * 100) + '%');
    ui.undoB.disabled = g.won || !g.history.length;
    ui.hintB.disabled = g.won;
  }
  function moveFocus(i) {
    ui.focus = i;
    ui.cells.forEach((b, j) => { b.tabIndex = j === i ? 0 : -1; });
    ui.cells[i].focus();
  }
  function onBoardKey(e) {
    if (!ui) return;
    const n = ui.game.n, i = ui.focus, r = Math.floor(i / n), c = i % n;
    const to = { ArrowRight: c < n - 1 ? i + 1 : i, ArrowLeft: c > 0 ? i - 1 : i,
      ArrowDown: r < n - 1 ? i + n : i, ArrowUp: r > 0 ? i - n : i, Home: r * n, End: r * n + n - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    moveFocus(to);
  }
  function onPress(i) {
    if (!ui || ui.game.won) return;
    const g = ui.game, n = g.n;
    ui.focus = i;
    const changed = press(g, i);
    if (!changed) return;
    render(changed);
    if (g.won) return onWin();
    const wilted = changed.filter(j => g.cells[j] === 0).length;
    say('第' + (Math.floor(i / n) + 1) + '行第' + (i % n + 1) + '列滴下露珠 · 开花 ' + blooms(g) + ' / ' + g.cells.length +
      (wilted ? ' · 有 ' + wilted + ' 朵结籽了，它会重新长大' : ''));
  }
  function onUndo() {
    if (!ui) return;
    const changed = undo(ui.game);
    if (!changed) return;
    render(changed);
    say('收回了一颗露珠 · 开花 ' + blooms(ui.game) + ' / ' + ui.game.cells.length);
  }
  function onHint() {
    if (!ui) return;
    const i = hint(ui.game);
    if (i < 0) return;
    ui.game.hints++;
    moveFocus(i);
    ui.cells[i].classList.add('hm-hint');
    say('试试在闪光的这一格滴露珠 ✦');
  }
  function onReset() {
    if (!ui) return;
    reset(ui.game);
    ui.board.classList.remove('hm-won');
    ui.win.hidden = true;
    render(null);
    say('花圃回到这一局的开头。');
  }
  function onWin() {
    const g = ui.game;
    wins++;
    justWon = true;
    ui.board.classList.add('hm-won');
    say('整片花圃都开花啦！');
    const w = ui.win;
    w.replaceChildren();
    mk('h4', null, w, '整片花圃都开花啦！');
    const great = g.moves <= g.par, good = g.moves <= g.par + 3;
    mk('p', 'hm-stars', w, great ? '✿✿✿' : good ? '✿✿' : '✿');
    mk('p', null, w, (great ? '一滴不多，刚刚好！' : good ? '很棒的园丁！' : '花都开啦，慢慢来最好。') +
      ' 用了 ' + g.moves + ' 颗露珠（参考 ' + g.par + ' 颗）' + (g.hints ? '，看了 ' + g.hints + ' 次提示' : '') + '。');
    mk('p', 'hm-note', w, '关上本子回花园看看：花台上会旋起花瓣，拱门下多挂一颗露珠灯。');
    const again = btn('hm-again', w, '再来一片', () => start(g.level, true));
    if (g.level < LEVELS.length - 1) btn('hm-bigger', w, '试试更大的', () => start(g.level + 1, true));
    w.hidden = false;
    again.focus();
  }

  return Object.freeze({
    garden, hall, open,
    prompt: '童话花园 · 走到花台按 E / Enter：种花或玩「露珠花圃」',
    logic,
    debug: () => ({ wins, cheerAt, open: !!ui, textures: Object.keys(tex).length, lastLevel }),
  });
})();
