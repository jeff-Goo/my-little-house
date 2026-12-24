/* Layered Canvas 2D: a baked masonry picture per chapter, then mechanisms, reflective pools, the heroes,
   a low-resolution light map multiplied over the room and an additive glow pass. Draws in a 960×544
   logical space scaled to the device. Glows are sprites rendered once and blitted. Needs physics.js and
   characters.js. Never touches the simulation. */
(() => {
  'use strict';
  const Ph = globalThis.FireIcePhysics;
  const T = 32, WIDE = Ph.W * T, HIGH = Ph.H * T, TAU = Math.PI * 2, BUDGET = 6;

  const THEMES = Object.freeze({
    forest: { sky: ['#14261c', '#1f3a28', '#0e1a13'], stone: ['#56654a', '#4a5940', '#606e51'], hi: '#9cb27a', lo: '#222c1c', trim: '#e9b949', glow: '#ffc766', ambient: '#7d8a78' },
    light: { sky: ['#4a3a2a', '#6e573c', '#2e2318'], stone: ['#b08d60', '#a07e54', '#bd9a6c'], hi: '#f3ddb2', lo: '#5d4527', trim: '#fff6df', glow: '#fff1c4', ambient: '#9a9080' },
    wind: { sky: ['#101f30', '#1d3a50', '#0b1420'], stone: ['#4d6172', '#435565', '#586e80'], hi: '#b5e3f0', lo: '#1c2a36', trim: '#7fe9ff', glow: '#7fe9ff', ambient: '#74879c' },
    crystal: { sky: ['#160c2a', '#2a1648', '#0a0616'], stone: ['#32234d', '#291c40', '#3d2b5c'], hi: '#a678e0', lo: '#100a1e', trim: '#ff5fd2', glow: '#e76bff', ambient: '#71609a' },
  });
  const ELEMENT = Object.freeze({ fire: '#ff7a35', ice: '#56d4ff' });
  // Each channel of a chapter gets its own mark, so a switch and what it drives can be matched without colour.
  const MARKS = Object.freeze([['◆', '#ffd34d'], ['●', '#ff6fb5'], ['▲', '#7dff9a'], ['■', '#9db8ff'], ['★', '#ffa04d'], ['✚', '#d9a0ff']]);
  const PORTAL = Object.freeze([['#46e0ff', '#ff9a3d'], ['#8dff7a', '#e56bff']]);
  const noise = (x, y, k = 0) => { const v = Math.sin(x * 127.1 + y * 311.7 + k * 74.7) * 43758.5453; return v - Math.floor(v); };

  function create(canvas, options = {}) {
    const make = options.createCanvas || (() => document.createElement('canvas'));
    const clockNow = options.now || (() => performance.now());
    const calm = () => !!options.reducedMotion?.();
    const chars = globalThis.FireIceCharacters.create({ reducedMotion: calm, rng: options.rng });
    const ctx = canvas.getContext('2d');
    const sprites = new Map();
    const bake = make(), light = make();
    let baked = '', scale = 1, lightDiv = 2, cost = 0, t = 0, marks = new Map(), torches = [];

    function resize(cssWidth, dpr) {
      const width = Math.max(320, Math.round((Number(cssWidth) || WIDE) * Math.min(2, Number(dpr) || 1)));
      const height = Math.round(width * HIGH / WIDE);
      if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; baked = ''; }
      scale = width / WIDE;
      sizeLight();
    }
    function sizeLight() {
      light.width = WIDE / lightDiv;
      light.height = HIGH / lightDiv;
    }

    // ------------------------------------------------------------ sprites and small shapes
    function glow(color) {
      let s = sprites.get(color);
      if (s) return s;
      s = make();
      s.width = s.height = 64;
      const g = s.getContext('2d'), grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      grad.addColorStop(0, color);
      grad.addColorStop(0.45, color + '77');
      grad.addColorStop(1, color + '00');
      g.fillStyle = grad;
      g.fillRect(0, 0, 64, 64);
      sprites.set(color, s);
      return s;
    }
    const rect = (g, x, y, w, h, fill) => { g.fillStyle = fill; g.fillRect(x, y, w, h); };
    const disc = (g, x, y, r, fill) => { g.fillStyle = fill; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill(); };
    const ring = (g, x, y, r, stroke, width, from = 0, to = TAU) => { g.strokeStyle = stroke; g.lineWidth = width; g.beginPath(); g.arc(x, y, r, from, to); g.stroke(); };
    const line = (g, points, stroke, width) => {
      g.strokeStyle = stroke; g.lineWidth = width; g.beginPath();
      points.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      g.stroke();
    };
    const poly = (g, points, fill) => { g.fillStyle = fill; g.beginPath(); points.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); g.fill(); };
    const write = (g, text, x, y, size, fill, weight = 700) => {
      g.font = `${weight} ${size}px -apple-system, "PingFang SC", sans-serif`;
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillStyle = fill; g.fillText(text, x, y);
    };
    function mark(g, expr, x, y, size = 11) {
      const list = [...String(expr).replace('!', '')];
      list.forEach((ch, i) => {
        const [shape, color] = marks.get(ch) || MARKS[0], at = x + (i - (list.length - 1) / 2) * size;
        disc(g, at, y, size * 0.62, '#120d18cc');
        write(g, shape, at, y + 0.5, size, color);
        if (expr[0] === '!') line(g, [[at - size * 0.5, y + size * 0.5], [at + size * 0.5, y - size * 0.5]], '#fff', 1.6);
      });
    }

    // ------------------------------------------------------------ the baked layer
    function backdrop(g, theme, look) {
      const grad = g.createLinearGradient(0, 0, 0, HIGH);
      grad.addColorStop(0, look.sky[0]); grad.addColorStop(0.55, look.sky[1]); grad.addColorStop(1, look.sky[2]);
      rect(g, 0, 0, WIDE, HIGH, grad);
      // Far wall: large faint ashlar.
      for (let row = 0; row < 12; row++) for (let col = -1; col < 16; col++) {
        const x = col * 64 + (row % 2) * 32, y = row * 48;
        rect(g, x + 2, y + 2, 60, 44, noise(col, row, 3) > 0.5 ? '#ffffff08' : '#00000014');
      }
      if (theme === 'forest') {
        for (let i = 0; i < 14; i++) {
          const x = 40 + i * 66 + noise(i, 1) * 30, len = 50 + noise(i, 2) * 150;
          const points = Array.from({ length: 9 }, (_, k) => [x + Math.sin(k * 1.1 + i) * 7, 24 + len * k / 8]);
          line(g, points, '#2f5a32', 3);
          points.forEach(([px, py], k) => { g.fillStyle = k % 2 ? '#3f7a3c' : '#5a9448'; g.beginPath(); g.ellipse(px + (k % 2 ? 6 : -6), py, 7, 3.4, k % 2 ? 0.6 : -0.6, 0, TAU); g.fill(); });
        }
      } else if (theme === 'light') {
        for (let i = 0; i < 5; i++) {
          const x = 100 + i * 190;
          ring(g, x, 210, 70, '#f6e8cc22', 12, Math.PI, TAU);
          ring(g, x, 210, 54, '#f6e8cc18', 4, Math.PI, TAU);
          for (const side of [-70, 62]) rect(g, x + side, 210, 8, 270, '#f6e8cc1c');
          poly(g, [[x - 8, 0], [x + 8, 0], [x + 120, HIGH], [x + 50, HIGH]], '#ffffff0b');
        }
      } else if (theme === 'wind') {
        for (let i = 0; i < 26; i++) {
          const x = noise(i, 5) * WIDE, y = noise(i, 6) * HIGH * 0.85, r = 6 + noise(i, 7) * 16;
          for (let a = 0; a < 6; a++) {
            const dx = Math.cos(a * Math.PI / 3), dy = Math.sin(a * Math.PI / 3);
            line(g, [[x, y], [x + dx * r, y + dy * r]], '#bdefff26', 1.4);
            line(g, [[x + dx * r * 0.6, y + dy * r * 0.6], [x + dx * r * 0.6 - dy * 4, y + dy * r * 0.6 + dx * 4]], '#bdefff1c', 1);
          }
        }
      } else {
        for (let i = 0; i < 11; i++) {
          let x = noise(i, 8) * WIDE, y = noise(i, 9) * HIGH;
          const points = [[x, y]];
          for (let k = 0; k < 6; k++) points.push([x += (noise(i, k, 1) - 0.4) * 60, y += (noise(i, k, 2) - 0.5) * 60]);
          line(g, points, '#ff5fd230', 4); line(g, points, '#ffb3ec40', 1);
          poly(g, [[x, y - 14], [x + 6, y], [x, y + 8], [x - 6, y]], '#c65cff55');
        }
        for (let i = 0; i < 5; i++) { ring(g, 110 + i * 190, 180, 42, '#b98cff1e', 2); ring(g, 110 + i * 190, 180, 32, '#ff7fe01a', 6, i, i + 4); }
      }
    }
    function masonry(g, s, theme, look) {
      const solid = (x, y) => x < 0 || y < 0 || x >= Ph.W || y >= Ph.H || s.tiles[y][x] === '#';
      // Contact shadows first, so blocks sit on the wall.
      for (let y = 0; y < Ph.H; y++) for (let x = 0; x < Ph.W; x++) if (solid(x, y)) rect(g, x * T + 5, y * T + 7, T, T, '#00000040');
      for (let y = 0; y < Ph.H; y++) for (let x = 0; x < Ph.W; x++) {
        if (!solid(x, y)) continue;
        const X = x * T, Y = y * T, n = noise(x, y);
        rect(g, X, Y, T, T, look.stone[Math.floor(n * 3)]);
        // Running bond: joints shift every other course.
        rect(g, X, Y + 15, T, 1.5, look.lo);
        rect(g, X + (y % 2 ? 8 : 24), Y, 1.5, 15, look.lo);
        rect(g, X + (y % 2 ? 24 : 8), Y + 16, 1.5, 16, look.lo);
        for (let i = 0; i < 6; i++) rect(g, X + noise(x, y, i + 10) * 29, Y + noise(x, y, i + 20) * 29, 2, 2, i % 2 ? '#ffffff18' : '#00000028');
        if (!solid(x, y - 1)) { rect(g, X, Y, T, 3, look.hi); rect(g, X, Y + 3, T, 2, '#ffffff22'); }
        if (!solid(x, y + 1)) rect(g, X, Y + T - 4, T, 4, look.lo);
        if (!solid(x - 1, y)) rect(g, X, Y, 2.5, T, '#ffffff2c');
        if (!solid(x + 1, y)) rect(g, X + T - 3, Y, 3, T, '#00000055');
        if (n > 0.86) {                              // a carved glyph
          const cx = X + 16, cy = Y + 16, kind = Math.floor(noise(x, y, 40) * 3);
          for (const [off, color] of [[1, look.hi + '55'], [0, look.lo]]) {
            if (kind === 0) { ring(g, cx + off, cy + off, 7, color, 1.6); ring(g, cx + off, cy + off, 3, color, 1.4); }
            else if (kind === 1) line(g, [[cx - 7 + off, cy + 6 + off], [cx + off, cy - 7 + off], [cx + 7 + off, cy + 6 + off], [cx - 7 + off, cy + 6 + off]], color, 1.6);
            else line(g, [[cx - 6 + off, cy - 6 + off], [cx + 6 + off, cy - 6 + off], [cx - 6 + off, cy + 6 + off], [cx + 6 + off, cy + 6 + off]], color, 1.6);
          }
        }
        if (!solid(x, y - 1)) {
          if (theme === 'forest') {
            for (let i = 0; i < 7; i++) disc(g, X + noise(x, y, i + 50) * T, Y + 2 + noise(x, y, i + 60) * 3, 2 + noise(x, y, i) * 2.4, i % 2 ? '#6f9a3c' : '#58822f');
            if (n > 0.55) line(g, [[X + 8, Y + 3], [X + 11, Y + 12], [X + 8, Y + 20]], '#4f7a2e', 2);
          } else if (theme === 'light') rect(g, X + 3, Y + 6, T - 6, 1.5, look.trim + '99');
          else if (theme === 'wind') for (let i = 0; i < 4; i++) poly(g, [[X + i * 8 + 1, Y], [X + i * 8 + 7, Y], [X + i * 8 + 4, Y + 3 + noise(x, y, i) * 7]], '#d8f6ffaa');
          else rect(g, X + 2, Y + 6, T - 4, 1.5, look.trim + 'aa');
        }
        if (theme === 'crystal' && n > 0.7 && n < 0.86) line(g, [[X + 4, Y + 26], [X + 13, Y + 17], [X + 12, Y + 10], [X + 25, Y + 4]], '#ff5fd288', 1.4);
      }
    }
    // Torches go on open wall, spread across the room, the same every time.
    function placeTorches(s) {
      const open = (x, y) => x > 0 && y > 0 && x < Ph.W - 1 && y < Ph.H - 1 && s.tiles[y][x] === '.';
      const busy = (x, y) => Object.values(s.level.exits).some(([ex, floor]) => Math.abs(ex - x) < 2 && Math.abs(floor - 1 - y) < 3);
      const out = [];
      for (const x of [2, 8, 14, 21, 27]) for (const y of [7, 4, 10, 3, 8]) {
        if (open(x, y) && open(x, y + 1) && open(x, y - 1) && !busy(x, y)) { out.push([(x + 0.5) * T, (y + 0.5) * T]); break; }
      }
      return out;
    }
    function rebake(s) {
      const key = `${s.index}:${canvas.width}`;
      if (key === baked) return;
      baked = key;
      const theme = s.level.theme || 'forest', look = THEMES[theme];
      bake.width = canvas.width; bake.height = canvas.height;
      const g = bake.getContext('2d');
      g.setTransform(scale, 0, 0, scale, 0, 0);
      const channels = [...new Set([...s.plates, ...s.levers, ...s.detectors].map(o => o.ch))].sort();
      marks = new Map(channels.map((ch, i) => [ch, MARKS[i % MARKS.length]]));
      torches = placeTorches(s);
      backdrop(g, theme, look);
      masonry(g, s, theme, look);
      for (const [x, y] of torches) { rect(g, x - 2.5, y, 5, 16, '#4a3320'); poly(g, [[x - 7, y - 2], [x + 7, y - 2], [x + 4, y + 5], [x - 4, y + 5]], '#b8893a'); }
    }

    // ------------------------------------------------------------ mechanisms
    function doors(s, look) {
      for (const el of Ph.ELEMENTS) {
        const [tx, floor] = s.level.exits[el], x = tx * T + 16, y = floor * T, here = Ph.inDoor(s, el), color = ELEMENT[el];
        ctx.fillStyle = look.lo;
        ctx.beginPath(); ctx.moveTo(x - 19, y); ctx.lineTo(x - 19, y - 30); ctx.arc(x, y - 30, 19, Math.PI, TAU); ctx.lineTo(x + 19, y); ctx.fill();
        ctx.fillStyle = here ? (el === 'fire' ? '#7a2c10' : '#0f4a6a') : '#140e16';
        ctx.beginPath(); ctx.moveTo(x - 14, y); ctx.lineTo(x - 14, y - 30); ctx.arc(x, y - 30, 14, Math.PI, TAU); ctx.lineTo(x + 14, y); ctx.fill();
        ring(ctx, x, y - 30, 16.5, look.trim, 2, Math.PI, TAU);
        for (const side of [-17, 15]) { rect(ctx, x + side, y - 30, 2, 30, look.trim); rect(ctx, x + side - 2, y - 32, 6, 3, look.hi); }
        if (el === 'fire') poly(ctx, [[x, y - 39], [x + 7, y - 27], [x + 4, y - 20], [x - 4, y - 20], [x - 7, y - 27]], color);
        else line(ctx, [[x, y - 39], [x, y - 21], [x, y - 30], [x - 8, y - 35], [x + 8, y - 25], [x, y - 30], [x + 8, y - 35], [x - 8, y - 25]], color, 2);
        // Threshold runes.
        for (let i = 0; i < 4; i++) rect(ctx, x - 13 + i * 7.5, y - 4, 4, 3, here || Math.sin(t * 2 + i) > 0.6 ? color : color + '66');
      }
    }
    function chain(x, from, to) {
      for (let y = from; y < to; y += 7) ring(ctx, x, y + 3.5, 2.6, (Math.floor((y - from) / 7) % 2) ? '#8d8272' : '#b9ac94', 1.6);
    }
    function pulley(x, y, turn) {
      disc(ctx, x, y, 6, '#6b5a3a'); ring(ctx, x, y, 6, '#d8b264', 1.6);
      line(ctx, [[x - Math.cos(turn) * 5, y - Math.sin(turn) * 5], [x + Math.cos(turn) * 5, y + Math.sin(turn) * 5]], '#d8b264', 1.4);
    }
    function gates(s, look) {
      for (const g of s.gates) {
        const x = g.x * T, y = g.y * T, h = g.h * T * (1 - g.open);
        // The counterweight sinks as the slab rises.
        chain(x + T - 3, y + 4, y + 8 + g.open * g.h * T * 0.6);
        rect(ctx, x + T - 7, y + 8 + g.open * g.h * T * 0.6, 8, 14, '#7d6a45');
        if (h > 1) {
          rect(ctx, x + 3, y, T - 9, h, look.stone[2]);
          rect(ctx, x + 3, y, 2.5, h, look.hi); rect(ctx, x + T - 9, y, 3, h, look.lo);
          for (let k = h - 12; k > 4; k -= 22) { rect(ctx, x + 6, y + k, T - 15, 2, look.lo); ring(ctx, x + 13, y + k - 8, 4, look.trim + '99', 1.4); }
          rect(ctx, x + 2, y + h - 5, T - 7, 5, '#b8893a');
        }
        rect(ctx, x, y - 3, T, 5, look.lo);
        pulley(x + T - 4, y + 1, g.open * 6);
        mark(ctx, g.on, x + 14, y + 10);
      }
    }
    function lifts(s, look) {
      for (const l of s.lifts) {
        const x = l.x * T, y = l.y * T, w = l.w * T, top = (Math.min(l.low, l.high) - 2) * T;
        for (const cx of [x + 6, x + w - 6]) { chain(cx, top, y); pulley(cx, top, l.y * 4); }
        const weight = top + 14 + (l.low - l.y) * T * 0.7;
        chain(x + w + 3, top, weight); rect(ctx, x + w - 1, weight, 9, 16, '#7d6a45');
        rect(ctx, x, y, w, T * Ph.P.liftThick, '#9a7b46');
        rect(ctx, x, y, w, 3, '#f0d690'); rect(ctx, x, y + 13, w, 3, look.lo);
        for (let i = 8; i < w; i += 16) disc(ctx, x + i, y + 8, 2, '#f0d690');
        mark(ctx, l.on, x + w / 2, y + 8);
      }
    }
    function fans(s) {
      for (const f of s.fans) {
        f.cols.forEach((top, i) => {
          const x = (f.x + i) * T, base = f.base * T, height = (f.base - top) * T;
          if (f.active && height > 0) {
            rect(ctx, x + 3, top * T, T - 6, height, f.strong ? '#9ffff01c' : '#9ffff012');
            for (let r = 0; r < (f.strong ? 4 : 3); r++) {
              const phase = (t * (f.strong ? 150 : 95) + r * height / 3 + i * 37) % height, y = base - phase;
              const points = Array.from({ length: 6 }, (_, k) => [x + 8 + r * 6 + Math.sin(t * 5 + k + r) * 4, Math.min(base, y + k * 6)]);
              ctx.globalAlpha = Math.min(1, (height - phase) / 40) * 0.6;
              line(ctx, points, '#d5fff6', 2);
              ctx.globalAlpha = 1;
            }
          }
        });
        const x = f.x * T, y = f.base * T, w = f.w * T;
        rect(ctx, x, y - 7, w, 7, '#2a3436');
        for (let i = 4; i < w; i += 7) rect(ctx, x + i, y - 6, 3, 5, f.active ? '#8ff5df' : '#647476');
        rect(ctx, x, y - 8, w, 2, '#c9a45a');
        if (f.on) mark(ctx, f.on, x + w / 2, y + 9);
      }
    }
    function switches(s) {
      for (const p of s.plates) {
        const x = p.x * T + 16, y = p.floor * T, [, color] = marks.get(p.ch) || MARKS[0];
        rect(ctx, x - 14, y - 3, 28, 5, '#14100f');
        rect(ctx, x - 11, y - (p.down ? 3 : 7), 22, p.down ? 3 : 6, p.down ? color : '#b8a888');
        ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.beginPath(); ctx.ellipse(x, y - 2, 15 + (p.down ? 2 : Math.sin(t * 3) * 0.8), 4, 0, 0, TAU); ctx.stroke();
        mark(ctx, p.ch, x, y + 10);
      }
      for (const l of s.levers) {
        const x = l.x * T + 16, y = l.floor * T, a = -Math.PI / 2 + (l.on ? 0.75 : -0.75);
        rect(ctx, x - 11, y - 7, 22, 7, '#7a5a2a'); rect(ctx, x - 11, y - 7, 22, 2, '#e8c26a');
        const tip = [x + Math.cos(a) * 21, y - 6 + Math.sin(a) * 21];
        line(ctx, [[x, y - 6], tip], '#d9b260', 4); line(ctx, [[x - 1, y - 6], [tip[0] - 1, tip[1]]], '#fff0bc', 1.2);
        disc(ctx, tip[0], tip[1], 4.6, l.on ? '#ffdf6b' : '#c0503c');
        disc(ctx, x, y - 6, 3, '#3d2c16');
        mark(ctx, l.ch, x, y + 10);
      }
    }
    function portals(s) {
      s.portals.forEach((pair, i) => pair.forEach((p, side) => {
        const x = p.x * T + 16, y = p.y * T + 16, color = PORTAL[i % 2][side], [dx, dy] = Ph.DIRS[p.n];
        ctx.fillStyle = '#0b0714';
        ctx.beginPath(); ctx.ellipse(x, y, dx ? 10 : 17, dx ? 18 : 10, 0, 0, TAU); ctx.fill();
        ctx.save();
        ctx.translate(x, y); ctx.scale(dx ? 0.62 : 1, dx ? 1 : 0.62);
        for (let k = 0; k < 3; k++) ring(ctx, 0, 0, 16 - k * 4.5, color, 2.6 - k * 0.5, t * (side ? -3 : 3) * (1 + k * 0.4) + k * 2, t * (side ? -3 : 3) * (1 + k * 0.4) + k * 2 + 4);
        ctx.restore();
        line(ctx, [[x + dx * 12, y - 5], [x + dx * 17, y], [x + dx * 12, y + 5]], color, 2);
        write(ctx, String(i + 1), x, y, 10, '#fff');
      }));
    }
    function beams(s) {
      ctx.save();
      ctx.lineCap = 'round';
      const shimmer = calm() ? 0 : Math.sin(t * 17) * 0.8;
      for (const [x0, y0, x1, y1, tint] of s.beams) {
        const a = [x0 * T + 16, y0 * T + 16], b = [x1 * T + 16, y1 * T + 16];
        const color = tint === 'fire' ? '#ff5038' : tint === 'ice' ? '#3f9bff' : '#ffe98a';
        ctx.globalCompositeOperation = 'lighter';
        line(ctx, [a, b], color + '38', 11 + shimmer * 2);
        line(ctx, [a, b], color + 'aa', 4.5 + shimmer);
        ctx.globalCompositeOperation = 'source-over';
        line(ctx, [a, b], '#fffdf0', 1.6);
        // A travelling glint, and sparks where the beam turns or lands.
        const u = (t * 1.6 + x0 * 0.13) % 1;
        disc(ctx, a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, 2.2, '#fff');
        for (let k = 0; k < 4; k++) {
          const ang = t * 4 + k * Math.PI / 2, len = 5 + Math.sin(t * 11 + k) * 2.5;
          line(ctx, [b, [b[0] + Math.cos(ang) * len, b[1] + Math.sin(ang) * len]], color, 1.2);
        }
      }
      ctx.restore();
    }
    function optics(s) {
      for (const e of s.emitters) {
        const x = e.x * T + 16, y = e.y * T + 16, [dx, dy] = Ph.DIRS[e.d], on = !e.on || s.beams.length > 0 && Ph.powered(s, e.on);
        disc(ctx, x, y, 11, '#5d4a2a'); ring(ctx, x, y, 11, '#e8c26a', 2);
        line(ctx, [[x, y], [x + dx * 13, y + dy * 13]], '#3a2c18', 7);
        disc(ctx, x, y, 5.5, on ? '#fff6c0' : '#6a6458');
        if (e.on) mark(ctx, e.on, x, y + 18);
      }
      for (const m of s.mirrors) {
        const x = m.x * T + 16, y = m.y * T + 16, [dx, dy] = Ph.DIRS[m.a], k = 13 / Math.hypot(dx, dy);
        ring(ctx, x, y, 14.5, m.rot ? '#e8c26a' : '#7c786e', 2);
        for (let i = 0; i < 8; i++) disc(ctx, x + Math.cos(i * TAU / 8) * 14.5, y + Math.sin(i * TAU / 8) * 14.5, 1.4, '#fff0bc');
        line(ctx, [[x - dx * k, y - dy * k], [x + dx * k, y + dy * k]], '#8a6b34', 7);
        line(ctx, [[x - dx * k, y - dy * k], [x + dx * k, y + dy * k]], '#cfefff', 3.6);
        line(ctx, [[x - dx * k * 0.6, y - dy * k * 0.6], [x + dx * k * 0.1, y + dy * k * 0.1]], '#ffffff', 1.4);
      }
      for (const d of s.detectors) {
        const x = d.x * T + 16, y = d.y * T + 16, color = d.color ? ELEMENT[d.color] : '#ffe98a';
        poly(ctx, [[x, y - 13], [x + 12, y], [x, y + 13], [x - 12, y]], '#3b3040');
        poly(ctx, [[x, y - 8], [x + 7, y], [x, y + 8], [x - 7, y]], d.lit ? '#fffbe0' : color + '77');
        ring(ctx, x, y, 14 + (d.lit ? Math.sin(t * 6) : 0), d.lit ? color : color + '88', 1.8);
        if (d.color) write(ctx, d.color === 'fire' ? '日' : '月', x, y, 9, d.lit ? '#3b2410' : '#fff');
        mark(ctx, d.ch, x, y + 20);
      }
    }
    function ledges(s) {
      for (let y = 0; y < Ph.H; y++) for (let x = 0; x < Ph.W; x++) {
        const tile = s.tiles[y][x];
        if (tile !== 'I' && tile !== 'F' && tile !== 'i') continue;
        const X = x * T, Y = y * T;
        if (tile === 'i') {
          ctx.globalAlpha = 0.5;
          for (let k = 2; k < T; k += 10) rect(ctx, X + k, Y + 1, 5, 2, '#bfefff');
          disc(ctx, X + 16, Y + 8 + (t * 40 + x * 13) % 40, 2, '#9fdcff');
          ctx.globalAlpha = 1;
          continue;
        }
        const left = s.melt[y * Ph.W + x], worn = left === undefined ? 0 : 1 - Math.max(0, left) / Ph.P.melt;
        const thick = tile === 'F' ? T : 18 - worn * 6;
        rect(ctx, X, Y, T, thick, tile === 'F' ? '#8fd4f4' : '#a9e4fbdd');
        rect(ctx, X, Y, T, 3, '#f3fdff');
        poly(ctx, [[X + 3, Y + 3], [X + 14, Y + 3], [X + 6, Y + thick - 3]], '#ffffff55');
        poly(ctx, [[X + 30, Y + thick], [X + 17, Y + thick], [X + 26, Y + 6]], '#4fa9d455');
        if (tile === 'I') for (let i = 0; i < 3; i++) poly(ctx, [[X + 4 + i * 10, Y + thick], [X + 9 + i * 10, Y + thick], [X + 6.5 + i * 10, Y + thick + 4 + noise(x, y, i) * 5]], '#c6efffcc');
        if (worn > 0) {
          line(ctx, [[X + 16, Y], [X + 12, Y + thick * 0.5], [X + 19, Y + thick]], '#2c6f99', 1 + worn * 2);
          if (worn > 0.4) line(ctx, [[X + 1, Y + 6], [X + 12, Y + thick * 0.5], [X + 27, Y + 5]], '#2c6f99', 1.4);
        }
      }
    }
    function crates(s) {
      for (const c of s.crates) {
        const x = c.x * T, y = c.y * T;
        rect(ctx, x + 1, y + 1, 30, 30, '#8a5a2e');
        for (let i = 1; i < 4; i++) rect(ctx, x + 1, y + i * 7.5, 30, 1.2, '#5e3a1c');
        line(ctx, [[x + 5, y + 27], [x + 27, y + 5]], '#a9743f', 5);
        for (const by of [y + 1, y + 25]) { rect(ctx, x + 1, by, 30, 6, '#6d6a66'); rect(ctx, x + 1, by, 30, 1.5, '#c9c4ba'); for (const bx of [4, 28]) disc(ctx, x + bx, by + 3, 1.3, '#e9e2d0'); }
        rect(ctx, x + 1, y + 1, 2, 30, '#ffffff33');
      }
    }
    function gems(s) {
      for (const g of s.gems) {
        if (g.taken) continue;
        const x = g.x * T + 16, y = g.y * T + 16 + Math.sin(t * 2.6 + g.x) * 2.5, w = 6 + Math.abs(Math.cos(t * 1.8 + g.y)) * 3;
        const [body, hi] = g.el === 'fire' ? ['#ff6a2a', '#ffd07a'] : ['#2fbdf2', '#c8f4ff'];
        const shape = g.el === 'fire' ? [[x, y - 11], [x + w, y + 7], [x - w, y + 7]] : [[x, y - 10], [x + w, y - 4], [x + w, y + 4], [x, y + 10], [x - w, y + 4], [x - w, y - 4]];
        poly(ctx, shape, body);
        poly(ctx, [[x, y - 9], [x + w * 0.45, y + 2], [x, y + 3], [x - w * 0.6, y]], hi);
        line(ctx, [...shape, shape[0]], '#fff', 1);
      }
    }

    // ------------------------------------------------------------ pools
    function runs(s) {
      const out = [];
      for (let y = 0; y < Ph.H; y++) for (let x = 0; x < Ph.W; x++) {
        const tile = s.tiles[y][x];
        if (tile !== 'L' && tile !== 'W' && tile !== 'M') continue;
        const last = out[out.length - 1];
        if (last && last.tile === tile && last.y === y && last.x + last.n === x) last.n++;
        else out.push({ tile, x, y, n: 1 });
      }
      return out;
    }
    const POOL = { L: ['#b92e0c', '#ff6a1f', '#ffc83d'], W: ['#0e4f86', '#1f86cf', '#9fe4ff'], M: ['#2c4a12', '#5d9420', '#c8ff5a'] };
    function pools(s, list) {
      for (const { tile, x, y, n } of list) {
        const [deep, mid, bright] = POOL[tile], X = x * T, Y = y * T, w = n * T;
        const wave = (k, speed, amp) => px => Y + 5 + k + Math.sin((px + t * speed) / 9) * amp;
        rect(ctx, X, Y + 5, w, T - 5, deep);
        for (const [f, color] of [[wave(0, 38, 2.6), mid], [wave(5, -27, 2), deep + 'bb']]) {
          const points = [[X, Y + T]];
          for (let px = 0; px <= w; px += 8) points.push([X + px, f(X + px)]);
          points.push([X + w, Y + T]);
          poly(ctx, points, color);
        }
        ctx.save();
        ctx.beginPath(); ctx.rect(X, Y + 4, w, T - 4); ctx.clip();
        // Reflections of anyone standing near.
        ctx.globalAlpha = 0.3;
        ctx.translate(0, (Y + 5) * 2);
        ctx.scale(1, -1);
        for (const el of Ph.ELEMENTS) {
          const p = s.players[el];
          if (p.x + p.w > x - 1 && p.x < x + n + 1 && p.y + p.h <= y + 0.2 && p.y + p.h > y - 3) chars.drawFigure(ctx, s, el, true);
        }
        ctx.restore();
        for (let i = 0; i < n * 2; i++) {             // caustics
          const px = X + ((i * 29 + t * (tile === 'L' ? 9 : 16) * (i % 2 ? 1 : -1)) % w + w) % w;
          rect(ctx, px, Y + 11 + (i % 3) * 6, Math.min(11, X + w - px), 1.8, bright + '88');
        }
        // Each hazard has its own pattern as well as its own colour.
        for (let i = 0; i < n; i++) {
          const cx = X + i * T + 16, phase = (t * 0.8 + noise(x + i, y, 3)) % 1;
          if (tile === 'L') {
            const ex = cx + Math.sin(t * 2 + i) * 6, ey = Y + 6 - phase * 18;
            ctx.globalAlpha = 1 - phase;
            poly(ctx, [[ex, ey - 6], [ex + 4, ey + 3], [ex - 4, ey + 3]], '#ffd24a');
            ctx.globalAlpha = 1;
            poly(ctx, [[cx - 5, Y + 24], [cx, Y + 15], [cx + 5, Y + 24]], '#ffd24a99');
          } else if (tile === 'W') {
            ctx.globalAlpha = 1 - phase;
            ctx.strokeStyle = '#d9f6ff'; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.ellipse(cx, Y + 6, 3 + phase * 12, 1 + phase * 3, 0, 0, TAU); ctx.stroke();
            ctx.globalAlpha = 1;
            poly(ctx, [[cx, Y + 14], [cx + 4, Y + 21], [cx, Y + 25], [cx - 4, Y + 21]], '#d9f6ff99');
          } else {
            const r = 2 + phase * 5;
            ring(ctx, cx + Math.sin(i * 7) * 6, Y + 9 - phase * 7, r, '#e4ff8a', 1.6);
            disc(ctx, cx, Y + 21, 5.5, '#c8ff5a'); disc(ctx, cx - 2, Y + 20, 1.3, '#1e3208'); disc(ctx, cx + 2, Y + 20, 1.3, '#1e3208');
            line(ctx, [[cx - 2.5, Y + 23.5], [cx + 2.5, Y + 23.5]], '#1e3208', 1.2);
          }
        }
        const top = [];
        for (let px = 0; px <= w; px += 8) top.push([X + px, wave(0, 38, 2.6)(X + px)]);
        line(ctx, top, bright, 2);
      }
    }

    // ------------------------------------------------------------ light
    function lamps(s, list, look) {
      const out = [];
      const flicker = i => (calm() ? 1 : 0.92 + Math.sin(t * 9 + i * 3) * 0.05 + Math.sin(t * 23 + i) * 0.03);
      torches.forEach(([x, y], i) => out.push([x, y - 8, 150 * flicker(i), look.glow, 0.22]));
      for (const el of Ph.ELEMENTS) {
        const p = s.players[el];
        out.push([(p.x + p.w / 2) * T, (p.y + p.h / 2) * T, (el === 'fire' ? 105 * flicker(9) : 95), ELEMENT[el], 0.26]);
      }
      for (const g of s.gems) if (!g.taken) out.push([g.x * T + 16, g.y * T + 16, 34, ELEMENT[g.el], 0.3]);
      for (const { tile, x, y, n } of list) for (let i = 0; i < n; i += 2)
        out.push([(x + i + (n - i > 1 ? 1 : 0.5)) * T, y * T + 8, 66, tile === 'L' ? '#ff6a1f' : tile === 'W' ? '#2f9fff' : '#8ad62a', 0.22]);
      for (const [x0, y0, x1, y1, tint] of s.beams) {
        const n = Math.max(1, Math.round(Math.hypot(x1 - x0, y1 - y0) / 3));
        for (let i = 0; i <= n; i++) out.push([(x0 + (x1 - x0) * i / n) * T + 16, (y0 + (y1 - y0) * i / n) * T + 16, 44, tint ? ELEMENT[tint] : '#ffe98a', 0.14]);
      }
      s.portals.forEach((pair, i) => pair.forEach((p, side) => out.push([p.x * T + 16, p.y * T + 16, 70, PORTAL[i % 2][side], 0.3])));
      for (const d of s.detectors) if (d.lit) out.push([d.x * T + 16, d.y * T + 16, 80, '#ffe98a', 0.35]);
      for (const el of Ph.ELEMENTS) { const [x, floor] = s.level.exits[el]; out.push([x * T + 16, floor * T - 22, Ph.inDoor(s, el) ? 90 : 55, ELEMENT[el], 0.22]); }
      return out;
    }
    function lighting(list, look) {
      const g = light.getContext('2d');
      g.setTransform(1 / lightDiv, 0, 0, 1 / lightDiv, 0, 0);
      g.globalCompositeOperation = 'source-over';
      g.globalAlpha = 1;
      rect(g, 0, 0, WIDE, HIGH, look.ambient);
      g.globalCompositeOperation = 'lighter';
      g.globalAlpha = 0.6;
      for (const [x, y, r] of list) g.drawImage(glow('#fff2dc'), x - r, y - r, r * 2, r * 2);
      g.globalAlpha = 1;
      ctx.save();
      ctx.globalCompositeOperation = 'multiply';
      ctx.drawImage(light, 0, 0, WIDE, HIGH);
      ctx.globalCompositeOperation = 'lighter';
      for (const [x, y, r, color, strength] of list) {
        ctx.globalAlpha = strength;
        ctx.drawImage(glow(color), x - r * 0.6, y - r * 0.6, r * 1.2, r * 1.2);
      }
      ctx.restore();
    }

    // ------------------------------------------------------------ words in the world
    function badge(x, y, text, fill, ink) {
      ctx.font = '700 14px -apple-system, "PingFang SC", sans-serif';
      const w = (Number(ctx.measureText(text).width) || text.length * 14) + 18;
      const cx = Math.max(w / 2 + 6, Math.min(WIDE - w / 2 - 6, x)), cy = Math.max(18, y);
      rect(ctx, cx - w / 2, cy - 13, w, 24, fill);
      ring(ctx, cx - w / 2, cy - 1, 12, fill, 1, Math.PI / 2, Math.PI * 1.5);
      disc(ctx, cx - w / 2, cy - 1, 12, fill); disc(ctx, cx + w / 2, cy - 1, 12, fill);
      poly(ctx, [[cx - 5, cy + 10], [cx + 5, cy + 10], [cx, cy + 17]], fill);
      write(ctx, text, cx, cy, 14, ink);
    }

    /* view: { pings: [{id, text, x, y}], bubbles: [{el, text}], marker: element, countdown }.
       Returns the sound cues and loops of this frame. */
    function draw(s, dt, view = {}) {
      const from = clockNow();
      t += dt;
      rebake(s);
      const look = THEMES[s.level.theme] || THEMES.forest;
      const out = chars.update(s, dt);
      const [dx, dy] = chars.offset();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.drawImage(bake, dx * scale, dy * scale);
      ctx.setTransform(scale, 0, 0, scale, dx * scale, dy * scale);
      const list = runs(s);
      // Flames on the torches.
      for (const [x, y] of torches) {
        const f = calm() ? 0 : Math.sin(t * 11 + x) * 2;
        poly(ctx, [[x - 6, y - 3], [x + f, y - 20 - f], [x + 6, y - 3]], '#ff8a2a');
        poly(ctx, [[x - 3, y - 3], [x + f * 0.5, y - 12], [x + 3, y - 3]], '#ffe08a');
      }
      doors(s, look);
      fans(s);
      portals(s);
      gates(s, look);
      lifts(s, look);
      ledges(s);
      switches(s);
      pools(s, list);
      optics(s);
      crates(s);
      gems(s);
      chars.drawDecals(ctx);
      for (const el of Ph.ELEMENTS) chars.drawFigure(ctx, s, el);
      lighting(lamps(s, list, look), look);
      // Beams, particles and words stay bright above the darkness.
      beams(s);
      chars.drawParticles(ctx);
      if (view.marker) {
        const p = s.players[view.marker], x = (p.x + p.w / 2) * T, y = p.y * T - 24 + Math.sin(t * 5) * 2;
        poly(ctx, [[x - 6, y], [x + 6, y], [x, y + 8]], '#fff');
      }
      for (const q of view.pings || []) {
        const x = q.x * T, y = q.y * T;
        ring(ctx, x, y + 14, 10 + (t * 30) % 18, '#ffe27a', 2);
        badge(x, y - 14, `${q.id} · ${q.text}`, '#ffe27a', '#3a2500');
      }
      for (const b of view.bubbles || []) {
        const p = s.players[b.el];
        badge((p.x + p.w / 2) * T, p.y * T - 26, b.text.length > 24 ? b.text.slice(0, 23) + '…' : b.text, '#fffaf0ee', '#2a2030');
      }
      if (view.countdown > 0) write(ctx, String(Math.ceil(view.countdown)), WIDE / 2, HIGH / 2, 90, '#fff', 900);
      // Too slow: a coarser light map costs a quarter as much.
      cost = cost * 0.95 + (clockNow() - from) * 0.05;
      if (cost > BUDGET && lightDiv === 2) { lightDiv = 4; sizeLight(); }
      return out;
    }

    resize(WIDE, 1);
    return Object.freeze({
      draw, resize, chars,
      stats: () => ({ cost, lightDiv, particles: chars.count(), sprites: sprites.size, scale }),
    });
  }

  globalThis.FireIceRender = Object.freeze({ create, THEMES, BUDGET, WIDE, HIGH });
})();
