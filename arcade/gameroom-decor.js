'use strict';
// 星光游戏厅：游戏室的装饰层（「团子与星光游戏厅」第 1 批）。
// 纯离线 classic script：只用 room.js / gallery.js / view.js 提供的全局绘图原语
// （box、draw、paint、chain、translate、scale、rotX、rotY、rgb、CUBE、QUAD）与 clock。
// 不读写存储、不联网、不注册任何按键或事件；所有纹理第一次用到时才 paint，之后复用。
//
// 游戏室局部坐标：x ∈ [-WALL, WALL]，z ∈ [BACK, FRONT_Z]，地面 y = 0，天花板 y = CEILING。
// 东墙 x = WALL 中央 z ∈ [-1.8, 1.8] 是通往大厅的门洞：这里绝不放任何东西。

const gameRoomDecor = (() => {
  // ---------------------------------------------------------------- 尺寸
  const fin = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  const G = Object.freeze({
    W: fin(typeof WALL !== 'undefined' ? WALL : undefined, 13.2),
    B: fin(typeof BACK !== 'undefined' ? BACK : undefined, -11),
    F: fin(typeof FRONT_Z !== 'undefined' ? FRONT_Z : undefined, 6),
    C: fin(typeof CEILING !== 'undefined' ? CEILING : undefined, 5),
  });
  const MID = (G.B + G.F) / 2, DEPTH = G.F - G.B;
  const BUDGET = 260;

  // 豆袋懒人沙发：西北角，第 2 排街机（x ≥ -5.35）以西、两排之间的通道（z > -7.4）以北。
  // face = 0 表示坐着面朝 +z（朝向房间与第三人称镜头）。
  const beanbag = Object.freeze({ x: -G.W + 2.0, z: G.B + 1.9, face: 0, seatY: 0.62, radius: 1.0 });
  // 会发微光的小仙人掌：豆袋沙发东侧靠北墙。
  const cactus = Object.freeze({ x: -G.W + 3.65, z: G.B + 0.85 });
  const PAINTINGS = [
    { art: 'house', x: -9, z: G.B, side: 'north' },
    { art: 'dango', x: -G.W, z: -5.5, side: 'west' },
    { art: 'star', x: 9, z: G.B, side: 'north' },
  ];

  // ---------------------------------------------------------------- 时间与动效
  const now = () => (typeof clock === 'number' && Number.isFinite(clock) ? clock : 0);
  let motion = null;
  try {
    motion = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  } catch { motion = null; }
  const reduced = () => !!(motion && motion.matches);

  let party = null;                    // { start, end }，只在内存里
  function partyOn() {
    if (!party) return false;
    const t = now();
    if (t < party.start || t >= party.end) { party = null; return false; }
    return true;
  }
  function celebrate(duration = 8) {
    const d = Number(duration);
    const len = Number.isFinite(d) ? Math.min(30, Math.max(0.5, d)) : 8;
    const t = now();
    party = { start: t, end: t + len };
    return true;
  }

  // ---------------------------------------------------------------- 颜色
  const hexPart = v => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0');
  const toHex = (r, g, b) => '#' + hexPart(r) + hexPart(g) + hexPart(b);
  const parse = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  function mixHex(a, b, t) {
    const k = Math.min(1, Math.max(0, t)), p = parse(a), q = parse(b);
    return toHex(p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k, p[2] + (q[2] - p[2]) * k);
  }
  function hue(deg, s = 0.85, l = 0.68) {
    const h = (((deg % 360) + 360) % 360) / 60;
    const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs((h % 2) - 1)), m = l - c / 2;
    const [r, g, b] = h < 1 ? [c, x, 0] : h < 2 ? [x, c, 0] : h < 3 ? [0, c, x]
      : h < 4 ? [0, x, c] : h < 5 ? [x, 0, c] : [c, 0, x];
    return toHex((r + m) * 255, (g + m) * 255, (b + m) * 255);
  }
  const GOLD = '#ffd86b';

  // 确定性的伪随机：每次打开小屋星星都在同样的位置。
  const seeded = seed => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

  // ---------------------------------------------------------------- 原创像素画（16×16）
  const ART = {
    house: {
      title: '小屋', bg: '#1b1747',
      pal: { '*': '#ffe9a8', c: '#8a5a44', r: '#e25b6a', w: '#fbe7c6', y: '#ffd23f', d: '#8b4a2b',
        k: '#ffd23f', g: '#5fbf6a', G: '#3f9150' },
      rows: [
        '..*.........*...',
        '..........cc....',
        '......rr..cc..*.',
        '.....rrrr.cc....',
        '....rrrrrrcc....',
        '...rrrrrrrrrr...',
        '..rrrrrrrrrrrr..',
        '.rrrrrrrrrrrrrr.',
        '..wwwwwwwwwwww..',
        '..wyywwwwwwyyw..',
        '..wyywwddwwyyw..',
        '..wwwwwddwwwww..',
        '..wwwwwdkwwwww..',
        '..wwwwwddwwwww..',
        'gggggggggggggggg',
        'GgGgGgGgGgGgGgGg',
      ],
    },
    dango: {
      title: '团子', bg: '#2a1f55',
      pal: { l: '#6fd08a', o: '#c98fa8', b: '#fff4f0', h: '#ffffff', e: '#2b1d2e', p: '#ff9db8',
        m: '#d85a7a', s: '#1d1640' },
      rows: [
        '.......l........',
        '......lll.......',
        '.....oooooo.....',
        '...oobbbbbboo...',
        '..obbhbbbbbbbo..',
        '.obbhhbbbbbbbbo.',
        '.obbbbbbbbbbbbo.',
        'obbbbebbbbebbbbo',
        'obbbbebbbbebbbbo',
        'obbppbbmmbbppbbo',
        'obbbbbbbbbbbbbbo',
        '.obbbbbbbbbbbbo.',
        '.obbbbbbbbbbbbo.',
        '..oobbbbbbbboo..',
        '....oooooooo....',
        '..ssssssssssss..',
      ],
    },
    star: {
      title: '星星', bg: '#16123d',
      pal: { y: '#ffd23f', e: '#3a2410', p: '#ff8fa8', m: '#c0503a' },
      rows: [
        '.......yy.......',
        '.......yy.......',
        '......yyyy......',
        '......yyyy......',
        'yyyyyyyyyyyyyyyy',
        '.yyyyyyyyyyyyyy.',
        '..yyyeyyyyeyyy..',
        '...yyeyyyyeyy...',
        '...ypyymmyypy...',
        '....yyyyyyyy....',
        '...yyyyyyyyyy...',
        '...yyyyyyyyyy...',
        '..yyyyy..yyyyy..',
        '..yyyy....yyyy..',
        '.yyy........yyy.',
        '.yy..........yy.',
      ],
    },
  };

  // ---------------------------------------------------------------- 纹理（惰性、只画一次）
  function sparkle(c, x, y, r, color) {
    c.fillStyle = color;
    c.beginPath();
    c.moveTo(x, y - r); c.lineTo(x + r * 0.22, y - r * 0.22); c.lineTo(x + r, y);
    c.lineTo(x + r * 0.22, y + r * 0.22); c.lineTo(x, y + r); c.lineTo(x - r * 0.22, y + r * 0.22);
    c.lineTo(x - r, y); c.lineTo(x - r * 0.22, y - r * 0.22);
    c.closePath(); c.fill();
  }
  function stars(c, w, h, n, rnd, top = 0, bottom = h) {
    for (let i = 0; i < n; i++) {
      const s = rnd(), x = rnd() * w, y = top + rnd() * (bottom - top), size = s > 0.93 ? 3 : s > 0.6 ? 2 : 1;
      c.globalAlpha = 0.35 + 0.65 * rnd();
      c.fillStyle = s > 0.85 ? '#ffe9a8' : s > 0.7 ? '#bfefff' : '#ffffff';
      c.fillRect(x, y, size, size);
    }
    c.globalAlpha = 1;
  }
  function nebula(c, w, h, rnd, n) {
    const tints = ['rgba(255,110,200,0.22)', 'rgba(90,220,255,0.17)', 'rgba(160,110,255,0.24)'];
    for (let k = 0; k < n; k++) {
      const x = rnd() * w, y = rnd() * h * 0.85, r = (0.25 + 0.35 * rnd()) * h;
      const g = c.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, tints[k % 3]); g.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = g; c.fillRect(x - r, y - r, 2 * r, 2 * r);
    }
  }
  function wallSky(c, w, h, seed, extra) {
    const rnd = seeded(seed);
    const g = c.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#0c0a26'); g.addColorStop(0.6, '#1c1650'); g.addColorStop(1, '#30226a');
    c.fillStyle = g; c.fillRect(0, 0, w, h);
    nebula(c, w, h, rnd, 7);
    stars(c, w, h, Math.round(w * h / 900), rnd, 0, h * 0.92);
    for (let i = 0; i < 12; i++) sparkle(c, rnd() * w, rnd() * h * 0.8, 4 + rnd() * 6, i % 3 ? '#fff6d0' : '#bfefff');
    extra(c, w, h, rnd);
    // 墙脚一圈柔和的粉紫光晕，与霓虹踢脚灯带呼应
    const foot = c.createLinearGradient(0, h * 0.82, 0, h);
    foot.addColorStop(0, 'rgba(255,120,220,0)'); foot.addColorStop(1, 'rgba(255,120,220,0.28)');
    c.fillStyle = foot; c.fillRect(0, h * 0.82, w, h * 0.18);
  }
  function pixelArt(c, w, h, a) {
    c.fillStyle = '#120e2e'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#f6e7c8'; c.fillRect(6, 6, w - 12, h - 12);
    c.fillStyle = a.bg; c.fillRect(16, 16, 224, 224);
    a.rows.forEach((row, j) => [...row].forEach((ch, i) => {
      if (!a.pal[ch]) return;
      c.fillStyle = a.pal[ch]; c.fillRect(16 + i * 14, 16 + j * 14, 14, 14);
    }));
    c.fillStyle = '#2a1f4a'; c.fillRect(16, 248, 224, 40);
    c.fillStyle = '#ffe9a8'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.font = 'bold 26px "Trebuchet MS", sans-serif';
    c.fillText('★ ' + a.title + ' ★', w / 2, 269, 210);
  }
  const SPECS = {
    floor: [1024, Math.round(1024 * DEPTH / (2 * G.W)), (c, w, h) => {
      const ppu = w / (2 * G.W), rnd = seeded(2024);
      const px = x => (x + G.W) * ppu, pz = z => (z - G.B) * ppu;
      for (let i = 0; i * 2 < 2 * G.W; i++) for (let j = 0; j * 2 < DEPTH; j++) {
        const x0 = i * 2 * ppu, y0 = j * 2 * ppu, s = 2 * ppu;
        c.fillStyle = (i + j) & 1 ? '#3b2f63' : '#33285a';
        c.fillRect(x0, y0, s + 1, s + 1);
        c.fillStyle = 'rgba(20,12,40,0.25)';                       // 柔和木纹
        for (let k = 1; k < 4; k++) c.fillRect(x0 + 4, y0 + k * s / 4 + (rnd() - 0.5) * 6, s - 8, 1.5);
        if (rnd() < 0.4) sparkle(c, x0 + s * (0.2 + 0.6 * rnd()), y0 + s * (0.2 + 0.6 * rnd()), 3 + rnd() * 3,
          'rgba(255,231,160,0.55)');
      }
      c.strokeStyle = 'rgba(255,214,150,0.16)'; c.lineWidth = 1.5;
      c.beginPath();
      for (let x = 0; x <= 2 * G.W; x += 2) { c.moveTo(x * ppu, 0); c.lineTo(x * ppu, h); }
      for (let z = 0; z <= DEPTH; z += 2) { c.moveTo(0, z * ppu); c.lineTo(w, z * ppu); }
      c.stroke();
      // 暖橙分层圆地毯（只画进地板纹理：零额外绘制、绝不挡路）
      const rug = (x, z, rings) => rings.forEach(([r, col]) => {
        c.fillStyle = col; c.beginPath(); c.arc(px(x), pz(z), r * ppu, 0, Math.PI * 2); c.fill();
      });
      rug(RUG.x, RUG.z, [[RUG.r, '#b8532a'], [RUG.r - 0.2, '#ef8a3c'], [RUG.r - 0.75, '#ffc46b'],
        [RUG.r - 1.3, '#f2a24a'], [RUG.r - 1.85, '#ffe1a0']]);
      for (let k = 0; k < 36; k++) {                                // 流苏小点
        const a = k / 36 * Math.PI * 2;
        c.fillStyle = k % 2 ? '#ffe1a0' : '#ff9a4a';
        c.fillRect(px(RUG.x + Math.cos(a) * (RUG.r - 0.1)) - 2, pz(RUG.z + Math.sin(a) * (RUG.r - 0.1)) - 2, 4, 4);
      }
      sparkle(c, px(RUG.x), pz(RUG.z), 0.6 * ppu, '#ff8a3d');
      rug(beanbag.x, beanbag.z + 0.4, [[1.5, '#c06a3a'], [1.3, '#f3a65a'], [0.8, '#ffd38a']]);
    }],
    north: [1024, Math.round(1024 * G.C / (2 * G.W - 0.2)), (c, w, h) => wallSky(c, w, h, 7, (c, w, h) => {
      // 一颗带环的小行星
      const x = w * 0.69, y = h * 0.3, r = h * 0.09;
      c.fillStyle = '#f2a2c8'; c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
      c.strokeStyle = '#ffe9a8'; c.lineWidth = 3;
      c.beginPath(); c.ellipse(x, y, r * 1.9, r * 0.5, -0.3, 0, Math.PI * 2); c.stroke();
    })],
    west: [1024, Math.round(1024 * G.C / DEPTH), (c, w, h) => wallSky(c, w, h, 11, (c, w, h) => {
      // 弯弯的月亮
      const x = w * 0.82, y = h * 0.24, r = h * 0.1;
      c.fillStyle = '#fff1c2'; c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
      c.fillStyle = '#121036'; c.beginPath(); c.arc(x + r * 0.45, y - r * 0.2, r * 0.9, 0, Math.PI * 2); c.fill();
    })],
    sky: [1024, Math.round(1024 * DEPTH / (2 * G.W)), (c, w, h) => {
      const rnd = seeded(99);
      const g = c.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w * 0.6);
      g.addColorStop(0, '#231a5c'); g.addColorStop(1, '#0b0922');
      c.fillStyle = g; c.fillRect(0, 0, w, h);
      nebula(c, w, h, rnd, 9);
      // 银河：沿对角线的一条星带
      for (let i = 0; i < 900; i++) {
        const t = rnd(), off = (rnd() - 0.5) * (rnd() * 0.3) * h;
        c.globalAlpha = 0.25 + 0.5 * rnd();
        c.fillStyle = rnd() > 0.8 ? '#ffd8f4' : '#ffffff';
        c.fillRect(t * w, h * 0.85 - t * h * 0.7 + off, 1.5, 1.5);
      }
      c.globalAlpha = 1;
      stars(c, w, h, 600, rnd);
      // 小屋星座
      const pts = [[0.2, 0.7], [0.2, 0.55], [0.26, 0.45], [0.32, 0.55], [0.32, 0.7], [0.2, 0.7]];
      c.strokeStyle = 'rgba(191,239,255,0.45)'; c.lineWidth = 2;
      c.beginPath();
      pts.forEach(([u, v], i) => (i ? c.lineTo(u * w, v * h) : c.moveTo(u * w, v * h)));
      c.stroke();
      pts.forEach(([u, v]) => sparkle(c, u * w, v * h, 7, '#fff6d0'));
      for (let i = 0; i < 18; i++) sparkle(c, rnd() * w, rnd() * h, 4 + rnd() * 7, i % 2 ? '#fff6d0' : '#ffc6ec');
    }],
    sign: [1024, 172, (c, w, h) => {
      c.fillStyle = '#160c30'; c.fillRect(0, 0, w, h);
      c.shadowColor = '#ff5fd2'; c.shadowBlur = 18;
      c.strokeStyle = '#ff7ae0'; c.lineWidth = 8; c.strokeRect(14, 14, w - 28, h - 28);
      c.textAlign = 'center'; c.textBaseline = 'middle';
      c.shadowColor = '#3fe6ff'; c.shadowBlur = 24; c.fillStyle = '#d9fbff';
      c.font = 'bold 86px "Trebuchet MS", sans-serif';
      c.fillText('★  GAME ROOM  ★', w / 2, h / 2 - 12, w - 90);
      c.shadowColor = '#ffd86b'; c.shadowBlur = 10; c.fillStyle = '#ffe9a8';
      c.font = 'bold 26px "Trebuchet MS", sans-serif';
      c.fillText('星 光 游 戏 厅', w / 2, h - 34, w - 90);
      c.shadowBlur = 0;
    }],
    house: [256, 300, (c, w, h) => pixelArt(c, w, h, ART.house)],
    dango: [256, 300, (c, w, h) => pixelArt(c, w, h, ART.dango)],
    star: [256, 300, (c, w, h) => pixelArt(c, w, h, ART.star)],
  };
  const RUG = Object.freeze({ x: 0, z: 2.6, r: 2.7 });
  const cache = {};
  const T = name => cache[name] || (cache[name] = paint(...SPECS[name]));

  // ---------------------------------------------------------------- 固定的星点位置
  const WALL_STARS = (() => {
    const rnd = seeded(31), out = [];
    for (let i = 0; i < 14; i++) out.push({ side: 'north', x: (i % 2 ? 1 : -1) * (5.4 + rnd() * 7),
      y: 4.2 + rnd() * 0.6, z: G.B + 0.03, ph: rnd() * 6.28, sp: 1 + rnd() * 2 });
    for (let i = 0; i < 10; i++) {
      const z = G.B + 1 + rnd() * (DEPTH - 1.5), low = Math.abs(z + 5.5) > 1.5;
      out.push({ side: 'west', x: -G.W + 0.22, y: low ? 1.6 + rnd() * 3.2 : 4.2 + rnd() * 0.6, z,
        ph: rnd() * 6.28, sp: 1 + rnd() * 2 });
    }
    return out;
  })();
  const SKY_STARS = (() => {
    const rnd = seeded(77), out = [];
    for (let i = 0; i < 22; i++) out.push({ x: -G.W + 1 + rnd() * (2 * G.W - 2), z: G.B + 1 + rnd() * (DEPTH - 2),
      ph: rnd() * 6.28, sp: 0.8 + rnd() * 2 });
    return out;
  })();
  const LAMPS = [-8, 0, 8].flatMap(x => [-6, 1.5].map(z => ({ x, z })));

  // ---------------------------------------------------------------- 计数的绘制
  let count = 0, lastRoom = 0, lastCeiling = 0;
  // 剖墙分组（room.js）：单独加载本文件时直接画。
  const inGroup = (group, fn) => typeof cutGroup === 'function' ? cutGroup(group, fn) : fn();
  const B_ = (...a) => { count++; box(...a); };
  const D_ = (...a) => { count++; draw(...a); };

  // 一帧里所有灯光的状态：普通 / 庆祝 / 减少动效（静止）
  function lights() {
    const t = now(), still = reduced(), on = partyOn();
    const breath = still ? 0.7 : 0.5 + 0.5 * Math.sin(t * 1.6);
    const neon = (lo, hi, b, shift) => on
      ? { c: still ? GOLD : hue(t * 120 + shift), g: 1 }
      : { c: mixHex(lo, hi, b), g: 0.55 + 0.45 * b };
    return {
      t, still, on, breath,
      pink: neon('#a13c95', '#ff7ae0', breath, 0),
      cyan: neon('#1f7f9a', '#3fe6ff', still ? 0.7 : 1 - breath, 180),
      twinkle(s) {
        if (on) return still ? { c: GOLD, g: 1 } : { c: hue(t * 200 + s.ph * 57), g: 0.6 + 0.4 * Math.abs(Math.sin(t * 9 + s.ph)) };
        const f = still ? 0.6 : 0.5 + 0.5 * Math.sin(t * s.sp + s.ph);
        return { c: mixHex('#5b4f9a', '#fff4c2', f), g: 0.4 + 0.6 * f };
      },
    };
  }

  // ---------------------------------------------------------------- 墙、地板、灯带、挂画、家具
  function drawRoom() {
    count = 0;
    const L = lights(), { W, B, C } = G;
    // 地板：深色底座 + 星光棋盘木纹纹理（含暖橙圆地毯）
    inGroup('game-floor', () => {
      B_(0, -0.1, MID, 2 * W, 0.2, DEPTH, '#1d1838');
      D_(QUAD, chain(translate(0, 0.003, MID), rotX(-Math.PI / 2), scale(2 * W, DEPTH, 1)), null, T('floor'), 0.12);
    });
    // 北墙：深靛蓝 + 手绘星云壁画，霓虹灯带、星星、招牌、挂画都跟着这面墙
    inGroup('game-north', () => {
      B_(-0.1, C / 2, B - 0.2, 2 * W + 0.2, C, 0.4, '#2a2160');
      D_(QUAD, chain(translate(0.1, C / 2, B + 0.01), scale(2 * W - 0.2, C, 1)), null, T('north'), 0.8);
      // 呼吸霓虹灯带：踢脚（粉紫在下、青蓝在上）+ 墙顶
      B_(0.1, 0.12, B + 0.04, 2 * W - 0.2, 0.07, 0.05, L.pink.c, L.pink.g);
      B_(0.1, 0.27, B + 0.04, 2 * W - 0.2, 0.04, 0.05, L.cyan.c, L.cyan.g);
      B_(0.1, C - 0.15, B + 0.04, 2 * W - 0.2, 0.06, 0.05, L.cyan.c, L.cyan.g);
      drawSign(L);
    });
    // 西墙
    inGroup('game-west', () => {
      B_(-W, C / 2, MID, 0.4, C, DEPTH, '#241c56');
      D_(QUAD, chain(translate(-W + 0.21, C / 2, MID), rotY(Math.PI / 2), scale(DEPTH, C, 1)), null, T('west'), 0.8);
      B_(-W + 0.23, 0.12, MID, 0.05, 0.07, DEPTH, L.pink.c, L.pink.g);
      B_(-W + 0.23, 0.27, MID, 0.05, 0.04, DEPTH, L.cyan.c, L.cyan.g);
      B_(-W + 0.23, C - 0.15, MID, 0.05, 0.06, DEPTH, L.pink.c, L.pink.g);
    });
    // 墙上会眨眼的星星
    for (const s of WALL_STARS) {
      const k = L.twinkle(s);
      if (s.side === 'north') inGroup('game-north', () => B_(s.x, s.y, s.z, 0.11, 0.11, 0.03, k.c, k.g));
      else inGroup('game-west', () => B_(s.x, s.y, s.z, 0.03, 0.11, 0.11, k.c, k.g));
    }
    for (const p of PAINTINGS) inGroup('game-' + p.side, () => drawPainting(p));
    drawBeanbag();
    drawCactus(L);
    lastRoom = count;
  }

  function drawSign(L) {
    const { B } = G;
    B_(0, 4.2, B + 0.04, 9.4, 1.7, 0.06, '#1a0f33');
    D_(QUAD, chain(translate(0, 4.2, B + 0.08), scale(9, 1.5, 1)), null, T('sign'),
      L.on || L.still ? 1 : 0.8 + 0.2 * L.breath);
    // 跑马灯小灯泡：上下各 7 颗，左右各 2 颗
    const bulbs = [];
    for (let i = 0; i < 7; i++) bulbs.push([-4.2 + i * 1.4, 5.0], [4.2 - i * 1.4, 3.4]);
    bulbs.push([-4.8, 3.95], [-4.8, 4.45], [4.8, 4.45], [4.8, 3.95]);
    const step = Math.floor(L.t * (L.on ? 10 : 4));
    bulbs.forEach(([x, y], i) => {
      const lit = L.still || (L.on ? (i + step) % 2 === 0 : (i + step) % 3 !== 0);
      const col = L.on ? (L.still ? GOLD : hue(i * 40 + L.t * 90)) : lit ? '#ffe9a8' : '#6b5a3a';
      B_(x, y, B + 0.1, 0.12, 0.12, 0.12, col, lit ? 1 : 0.3);
    });
  }

  function drawPainting(p) {
    const tex = T(p.art), y = 2.8;
    if (p.side === 'north') {
      B_(p.x, y, p.z + 0.05, 2.3, 2.64, 0.08, '#c99a5b');
      D_(QUAD, chain(translate(p.x, y, p.z + 0.095), scale(2, 2.34, 1)), null, tex, 0.85);
      B_(p.x, 4.08, p.z + 0.14, 0.7, 0.07, 0.14, '#ffe2a0', 1);
    } else {
      B_(p.x + 0.25, y, p.z, 0.08, 2.64, 2.3, '#c99a5b');
      D_(QUAD, chain(translate(p.x + 0.295, y, p.z), rotY(Math.PI / 2), scale(2, 2.34, 1)), null, tex, 0.85);
      B_(p.x + 0.3, 4.08, p.z, 0.14, 0.07, 0.7, '#ffe2a0', 1);
    }
  }

  function drawBeanbag() {
    const { x, z } = beanbag;
    B_(x, 0.2, z, 1.9, 0.4, 1.6, '#7b3f98');
    B_(x, 0.46, z + 0.1, 1.7, 0.22, 1.3, '#9550b5');
    B_(x, 0.78, z - 0.5, 1.6, 0.7, 0.5, '#8646a6');
    B_(x, 1.12, z - 0.52, 1.3, 0.12, 0.42, '#9d5cbf');
    B_(x - 0.82, 0.6, z - 0.05, 0.3, 0.42, 1.2, '#8646a6');
    B_(x + 0.82, 0.6, z - 0.05, 0.3, 0.42, 1.2, '#8646a6');
    B_(x, 0.41, z + 0.78, 1.5, 0.04, 0.04, '#e9b6ff', 0.5);
    B_(x + 0.35, 0.72, z - 0.15, 0.42, 0.36, 0.14, GOLD, 0.35);
    B_(x - 0.38, 0.68, z - 0.2, 0.38, 0.3, 0.14, '#7fe3ff', 0.25);
  }

  function drawCactus(L) {
    const { x, z } = cactus;
    const b = L.on ? 1 : L.breath, green = mixHex('#3f9b62', '#7dffb0', 0.3 + 0.5 * b), g = 0.35 + 0.35 * b;
    B_(x, 0.2, z, 0.5, 0.4, 0.5, '#c8693f');
    B_(x, 0.42, z, 0.58, 0.08, 0.58, '#e08a5a');
    B_(x, 0.465, z, 0.46, 0.02, 0.46, '#4a2c22');
    B_(x, 0.85, z, 0.26, 0.78, 0.26, green, g);
    B_(x - 0.2, 0.9, z, 0.16, 0.1, 0.14, green, g);
    B_(x - 0.24, 1.04, z, 0.12, 0.26, 0.12, green, g);
    B_(x + 0.2, 0.78, z, 0.16, 0.1, 0.14, green, g);
    B_(x + 0.24, 0.92, z, 0.12, 0.24, 0.12, green, g);
    B_(x, 1.29, z, 0.14, 0.1, 0.14, L.on && !L.still ? hue(L.t * 150) : '#ff8fc8', 1);
  }

  // ---------------------------------------------------------------- 第一人称的星空天花板
  function drawCeiling() {
    count = 0;
    const L = lights(), { W, B, F, C } = G;
    B_(0, C + 0.1, MID, 2 * W, 0.2, DEPTH, '#120d33', 0.6);
    D_(QUAD, chain(translate(0, C - 0.01, MID), rotX(Math.PI / 2), scale(2 * W, DEPTH, 1)), null, T('sky'), 1);
    // 墙顶一圈霓虹（东墙绕开门洞上方）
    const y = C - 0.12;
    B_(0.1, y, B + 0.05, 2 * W - 0.2, 0.06, 0.05, L.cyan.c, L.cyan.g);
    B_(-W + 0.24, y, MID, 0.05, 0.06, DEPTH, L.pink.c, L.pink.g);
    B_(0, y, F - 0.16, 2 * W - 0.4, 0.06, 0.05, L.cyan.c, L.cyan.g);
    B_(W - 0.25, y, (B - 2.6) / 2, 0.05, 0.06, -2.6 - B, L.pink.c, L.pink.g);
    B_(W - 0.25, y, (2.6 + F - 0.12) / 2, 0.05, 0.06, F - 0.12 - 2.6, L.pink.c, L.pink.g);
    for (const s of SKY_STARS) {
      const k = L.twinkle(s);
      B_(s.x, C - 0.03, s.z, 0.12, 0.02, 0.12, k.c, k.g);
    }
    // 星星小吊灯
    LAMPS.forEach((p, i) => {
      const sway = L.still ? 0 : Math.sin(L.t * 0.8 + i) * 0.25;
      const col = L.on ? (L.still ? GOLD : hue(L.t * 100 + i * 60)) : '#ffe9a8';
      B_(p.x, C - 0.25, p.z, 0.03, 0.5, 0.03, '#3a3060');
      B_(p.x, C - 0.52, p.z, 0.2, 0.06, 0.2, '#c99a5b');
      D_(CUBE, chain(translate(p.x, C - 0.72, p.z), rotY(Math.PI / 4 + sway), rotX(Math.PI / 4), scale(0.26, 0.26, 0.26)),
        rgb(col), null, 1);
    });
    // 庆祝时的流星（减少动效时不动、不画）
    if (L.on && !L.still) for (let k = 0; k < 3; k++) {
      const span = 2 * W - 2, x = -W + 1 + ((L.t * 6 + k * 9) % span), z = G.B + 2.5 + k * 4.5;
      B_(x, C - 0.15, z, 0.16, 0.08, 0.16, '#fff6d0', 1);
      B_(x - 0.3, C - 0.14, z, 0.4, 0.05, 0.08, hue(k * 120 + L.t * 80), 1);
      B_(x - 0.75, C - 0.13, z, 0.5, 0.03, 0.05, hue(k * 120 + 40), 0.8);
    }
    lastCeiling = count;
  }

  // ---------------------------------------------------------------- 碰撞
  function blocks(x, z) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return false;
    const u = (x - beanbag.x) / 1.25, v = (z - beanbag.z) / 1.1;
    if (u * u + v * v < 1) return true;
    return Math.abs(x - cactus.x) < 0.55 && Math.abs(z - cactus.z) < 0.55;
  }

  function debug() {
    return {
      textures: Object.keys(cache).length,
      textureNames: Object.keys(cache),
      celebrating: partyOn(),
      celebrateLeft: party ? Math.max(0, party.end - now()) : 0,
      reducedMotion: reduced(),
      drawBudget: { room: lastRoom, ceiling: lastCeiling, limit: BUDGET },
      beanbag, cactus, rug: RUG, geometry: G,
      art: Object.fromEntries(Object.entries(ART).map(([k, a]) => [k, { title: a.title, rows: a.rows.slice(), pal: { ...a.pal } }])),
    };
  }

  return Object.freeze({ drawRoom, drawCeiling, celebrate, blocks, beanbag, debug });
})();
