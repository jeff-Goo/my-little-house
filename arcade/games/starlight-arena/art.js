/* 「正午砂城」 paint: seeded canvas textures, geometry merging, materials, sun light. */
(() => {
  'use strict';
  const RAD = Math.PI / 180;
  // Sun azimuth 235° (south-west), elevation 38°. North is -z.
  const SUN = Object.freeze([Math.sin(235 * RAD) * Math.cos(38 * RAD), Math.sin(38 * RAD), -Math.cos(235 * RAD) * Math.cos(38 * RAD)]);
  const PALETTE = Object.freeze({ plaster: '#E7C99A', plaster2: '#D9B27C', plaster3: '#EBD6B4', shade: '#8C7A86', floorShade: '#5B5A86',
    terracotta: '#B8613C', teal: '#2F7F86', timber: '#7A5230', sky: '#5FA8D8', haze: '#F3D9A8', cream: '#F7EBD0',
    blue: '#3E6FA8', brick: '#A8503A' });

  const seeded = seed => () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  function canvas(w, h, draw, seed = 1) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    draw(c.getContext('2d'), w, h, seeded(seed));
    return c;
  }
  const speckle = (g, w, h, r, count, colors, size) => {
    for (let i = 0; i < count; i++) {
      g.fillStyle = colors[Math.floor(r() * colors.length)];
      const s = .5 + r() * size;
      g.fillRect(r() * w, r() * h, s, s);
    }
  };
  function crack(g, r, x, y, length) {
    g.strokeStyle = 'rgba(92,62,48,.42)'; g.lineWidth = 1 + r() * 1.4;
    g.beginPath(); g.moveTo(x, y);
    for (let i = 0; i < length; i++) { x += (r() - .5) * 26; y += 8 + r() * 16; g.lineTo(x, y); }
    g.stroke();
  }
  function bricks(g, x0, y0, w, h, bw, bh, r, mortar, tones) {
    g.fillStyle = mortar; g.fillRect(x0, y0, w, h);
    for (let y = 0, row = 0; y < h; y += bh, row++) for (let x = -(row % 2) * bw / 2; x < w; x += bw) {
      const left = Math.max(0, x + 2), right = Math.min(w, x + bw - 2);
      if (right <= left) continue;
      g.fillStyle = tones[Math.floor(r() * tones.length)];
      g.fillRect(x0 + left, y0 + y + 2, right - left, Math.min(bh - 4, h - y - 2));
      g.fillStyle = 'rgba(255,235,200,.22)'; g.fillRect(x0 + left, y0 + y + 2, right - left, 3);
    }
  }
  // Near-white so vertex colour can tint it: trowel strokes, grain, cracks, patches of bare brick.
  const plaster = () => canvas(1024, 1024, (g, w, h, r) => {
    g.fillStyle = '#f4ebdc'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 900; i++) {
      g.strokeStyle = r() < .5 ? 'rgba(255,252,240,.35)' : 'rgba(150,116,86,.10)';
      g.lineWidth = 6 + r() * 26;
      const x = r() * w, y = r() * h, a = (r() - .5) * 1.4, len = 30 + r() * 120;
      g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + len / 2, y + a * 30 - 14, x + len, y + a * 50); g.stroke();
    }
    speckle(g, w, h, r, 9000, ['rgba(120,90,66,.22)', 'rgba(255,250,235,.5)'], 2.4);
    for (const [px, py, pw, ph] of [[90, 620, 210, 150], [640, 180, 170, 120], [760, 800, 190, 130]]) {
      g.save(); g.beginPath();
      for (let i = 0; i < 18; i++) {
        const a = i / 18 * Math.PI * 2, k = .65 + r() * .5;
        g[i ? 'lineTo' : 'moveTo'](px + pw / 2 + Math.cos(a) * pw / 2 * k, py + ph / 2 + Math.sin(a) * ph / 2 * k);
      }
      g.closePath(); g.clip();
      bricks(g, px - 40, py - 40, pw + 80, ph + 80, 62, 30, r, '#cdb294', ['#b7745a', '#c4866a', '#a96a52']);
      g.restore();
      g.strokeStyle = 'rgba(110,76,54,.4)'; g.lineWidth = 3; g.stroke();
    }
    for (let i = 0; i < 9; i++) crack(g, r, r() * w, r() * h * .7, 4 + Math.floor(r() * 7));
    for (let i = 0; i < 60; i++) {
      const x = r() * w, y = r() * h, len = 40 + r() * 190, fade = g.createLinearGradient(0, y, 0, y + len);
      fade.addColorStop(0, 'rgba(120,88,64,.20)'); fade.addColorStop(1, 'rgba(120,88,64,0)');
      g.fillStyle = fade; g.fillRect(x, y, 3 + r() * 12, len);
    }
  }, 11);
  const sandstone = () => canvas(1024, 1024, (g, w, h, r) => {
    g.fillStyle = '#c9a981'; g.fillRect(0, 0, w, h);
    for (let y = 0, row = 0; y < h; y += 128, row++) for (let x = -(row % 2) * 96; x < w; x += 192) {
      const v = Math.floor(r() * 16);
      g.fillStyle = `rgb(${226 - v},${198 - v},${156 - v})`;
      g.fillRect(x + 4, y + 4, 184, 120);
      g.fillStyle = 'rgba(255,244,214,.45)'; g.fillRect(x + 4, y + 4, 184, 5);
      g.fillStyle = 'rgba(120,88,62,.30)'; g.fillRect(x + 4, y + 119, 184, 5);
      if (r() < .35) crack(g, r, x + 30 + r() * 120, y + 10, 3 + Math.floor(r() * 3));
    }
    speckle(g, w, h, r, 16000, ['rgba(128,96,66,.28)', 'rgba(255,240,212,.34)'], 2.6);
  }, 23);
  const planks = () => canvas(512, 512, (g, w, h, r) => {
    for (let x = 0; x < w; x += 64) {
      const v = Math.floor(r() * 26);
      g.fillStyle = `rgb(${158 - v},${112 - v},${70 - v})`; g.fillRect(x, 0, 64, h);
      for (let i = 0; i < 26; i++) {
        g.strokeStyle = 'rgba(66,40,20,.28)'; g.lineWidth = 1 + r() * 2;
        const gx = x + r() * 64;
        g.beginPath(); g.moveTo(gx, 0); g.bezierCurveTo(gx + r() * 14 - 7, h * .3, gx + r() * 14 - 7, h * .7, gx, h); g.stroke();
      }
      g.fillStyle = 'rgba(40,22,10,.6)'; g.fillRect(x, 0, 4, h);
    }
    // Crate frame and iron nails.
    g.strokeStyle = '#6a4426'; g.lineWidth = 44; g.strokeRect(22, 22, w - 44, h - 44);
    g.lineWidth = 36; g.beginPath(); g.moveTo(40, 40); g.lineTo(w - 40, h - 40); g.stroke();
    g.strokeStyle = 'rgba(255,222,170,.3)'; g.lineWidth = 4; g.strokeRect(46, 46, w - 92, h - 92);
    g.fillStyle = '#3c302a';
    for (const x of [22, w / 2, w - 22]) for (const y of [22, h - 22]) { g.beginPath(); g.arc(x, y, 7, 0, 7); g.fill(); }
  }, 37);
  const tile = () => canvas(512, 512, (g, w, h, r) => {
    g.fillStyle = '#1d565c'; g.fillRect(0, 0, w, h);
    for (let y = -32, row = 0; y < h; y += 48, row++) for (let x = -(row % 2) * 32; x < w; x += 64) {
      const v = Math.floor(r() * 34);
      g.fillStyle = `rgb(${50 + v},${140 + v},${146 + v})`;
      g.beginPath(); g.moveTo(x + 2, y); g.lineTo(x + 62, y); g.lineTo(x + 62, y + 34); g.arc(x + 32, y + 34, 30, 0, Math.PI); g.closePath(); g.fill();
      g.fillStyle = 'rgba(210,255,250,.32)'; g.fillRect(x + 8, y + 6, 14, 26);
    }
  }, 41);
  const brick = () => canvas(512, 512, (g, w, h, r) => {
    bricks(g, 0, 0, w, h, 96, 42, r, '#d6b99a', ['#a8503a', '#b85c42', '#984431', '#bd6a4c']);
    speckle(g, w, h, r, 5000, ['rgba(60,28,20,.3)', 'rgba(255,220,190,.25)'], 2.4);
  }, 53);
  const cloth = () => canvas(256, 256, (g, w, h, r) => {
    for (let x = 0; x < w; x += 64) { g.fillStyle = x % 128 ? '#f4ead2' : '#fffaf0'; g.fillRect(x, 0, 64, h); }
    speckle(g, w, h, r, 3000, ['rgba(120,100,70,.18)', 'rgba(255,255,255,.4)'], 2);
    for (let y = 0; y < h; y += 3) { g.fillStyle = 'rgba(110,90,60,.06)'; g.fillRect(0, y, w, 1); }
  }, 61);

  // Decal atlas, 4 x 4 cells of 256 px: rect(name) gives its uv rectangle.
  const CELLS = Object.freeze({ A: [0, 0], B: [1, 0], arrow: [2, 0], poster: [3, 0], hole: [0, 1], scorch: [1, 1],
    target: [2, 1], clock: [3, 1], star: [0, 2], window: [1, 2], glow: [2, 2], puff: [3, 2], flash: [0, 3], blob: [1, 3] });
  const rect = name => { const [x, y] = CELLS[name]; return [x / 4, 1 - (y + 1) / 4, (x + 1) / 4, 1 - y / 4]; };
  const atlas = () => canvas(1024, 1024, (g, w, h, r) => {
    const cell = (name, draw) => { const [x, y] = CELLS[name]; g.save(); g.translate(x * 256, y * 256); draw(); g.restore(); };
    const chips = () => {
      g.globalCompositeOperation = 'destination-out';
      for (let i = 0; i < 260; i++) { g.fillStyle = '#000'; const s = 1 + r() * r() * 11; g.fillRect(14 + r() * 228, 14 + r() * 228, s, s * (.4 + r())); }
      g.globalCompositeOperation = 'source-over';
    };
    for (const letter of ['A', 'B']) cell(letter, () => {
      g.fillStyle = '#9e3322'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.font = '900 232px "Arial Black", Impact, sans-serif'; g.fillText(letter, 128, 138);
      g.strokeStyle = '#9e3322'; g.lineWidth = 10; g.strokeRect(16, 16, 224, 224);
      g.clearRect(122, 0, 12, 40); g.clearRect(122, 216, 12, 40);
      chips();
    });
    cell('arrow', () => {
      g.fillStyle = '#9e3322';
      g.beginPath(); g.moveTo(30, 108); g.lineTo(150, 108); g.lineTo(150, 62); g.lineTo(232, 128); g.lineTo(150, 194);
      g.lineTo(150, 148); g.lineTo(30, 148); g.closePath(); g.fill();
      chips();
    });
    cell('poster', () => {
      g.fillStyle = '#efdcae'; g.fillRect(40, 16, 176, 224);
      g.fillStyle = '#2f7f86'; g.fillRect(54, 30, 148, 100);
      g.fillStyle = '#f7c65a'; g.beginPath(); g.arc(128, 96, 30, 0, 7); g.fill();
      g.fillStyle = '#b8613c'; g.beginPath(); g.moveTo(54, 130); g.lineTo(98, 92); g.lineTo(140, 118); g.lineTo(170, 100); g.lineTo(202, 130); g.fill();
      g.fillStyle = '#5a3a28'; g.textAlign = 'center'; g.font = 'bold 30px "PingFang SC", sans-serif';
      g.fillText('砂城集市', 128, 172); g.font = '18px "PingFang SC", sans-serif'; g.fillText('星期五 · 日落开张', 128, 204);
      chips();
    });
    const radial = (name, stops) => cell(name, () => {
      const grad = g.createRadialGradient(128, 128, 0, 128, 128, 126);
      for (const [at, color] of stops) grad.addColorStop(at, color);
      g.fillStyle = grad; g.fillRect(0, 0, 256, 256);
    });
    radial('hole', [[0, 'rgba(20,12,8,1)'], [.2, 'rgba(34,22,14,.95)'], [.34, 'rgba(120,90,66,.8)'], [.5, 'rgba(90,66,48,.25)'], [1, 'rgba(0,0,0,0)']]);
    radial('scorch', [[0, 'rgba(24,18,14,.9)'], [.5, 'rgba(40,30,22,.45)'], [1, 'rgba(0,0,0,0)']]);
    radial('glow', [[0, 'rgba(255,250,224,1)'], [.3, 'rgba(255,208,128,.7)'], [1, 'rgba(255,150,60,0)']]);
    radial('puff', [[0, 'rgba(240,220,186,.85)'], [.55, 'rgba(214,188,150,.45)'], [1, 'rgba(200,170,130,0)']]);
    radial('blob', [[0, 'rgba(50,34,60,.6)'], [.65, 'rgba(50,34,60,.35)'], [1, 'rgba(50,34,60,0)']]);
    cell('flash', () => {
      g.translate(128, 128);
      for (let i = 0; i < 9; i++) {
        g.rotate(Math.PI * 2 / 9);
        const len = 70 + r() * 56;
        g.fillStyle = 'rgba(255,190,80,.9)'; g.beginPath(); g.moveTo(-15, 0); g.lineTo(0, -len); g.lineTo(15, 0); g.fill();
      }
      const grad = g.createRadialGradient(0, 0, 0, 0, 0, 56);
      grad.addColorStop(0, '#fffdf0'); grad.addColorStop(.5, '#ffdc7a'); grad.addColorStop(1, 'rgba(255,170,50,0)');
      g.fillStyle = grad; g.beginPath(); g.arc(0, 0, 56, 0, 7); g.fill();
    });
    cell('target', () => {
      for (let i = 5; i > 0; i--) { g.fillStyle = i % 2 ? '#b8452f' : '#f7ebd0'; g.beginPath(); g.arc(128, 128, i * 24, 0, 7); g.fill(); }
    });
    cell('clock', () => {
      g.fillStyle = '#f7ebd0'; g.beginPath(); g.arc(128, 128, 118, 0, 7); g.fill();
      g.strokeStyle = '#5a3a28'; g.lineWidth = 10; g.stroke();
      for (let i = 0; i < 12; i++) { g.save(); g.translate(128, 128); g.rotate(i * Math.PI / 6); g.fillStyle = '#5a3a28'; g.fillRect(-4, -108, 8, 22); g.restore(); }
      g.lineWidth = 9; g.beginPath(); g.moveTo(128, 128); g.lineTo(128, 56); g.moveTo(128, 128); g.lineTo(178, 150); g.stroke();
      crack(g, r, 150, 20, 9);
    });
    cell('star', () => {
      g.fillStyle = '#f7ebd0'; g.beginPath();
      for (let i = 0; i < 10; i++) { const a = i * Math.PI / 5 - Math.PI / 2, k = i % 2 ? 46 : 110; g[i ? 'lineTo' : 'moveTo'](128 + Math.cos(a) * k, 128 + Math.sin(a) * k); }
      g.closePath(); g.fill();
    });
  }, 71);
  // Weapon skin: a soft top-to-bottom sheen, grain and scratches; vertex colour gives the hue.
  const wear = () => canvas(256, 256, (g, w, h, r) => {
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#ffffff'); grad.addColorStop(.45, '#d8d8d8'); grad.addColorStop(1, '#a8a8a8');
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
    speckle(g, w, h, r, 2600, ['rgba(0,0,0,.18)', 'rgba(255,255,255,.35)'], 1.6);
    for (let i = 0; i < 90; i++) {
      g.strokeStyle = r() < .7 ? 'rgba(255,255,255,.55)' : 'rgba(0,0,0,.3)'; g.lineWidth = .6 + r();
      const x = r() * w, y = r() * h;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + (r() - .5) * 46, y + (r() - .5) * 9); g.stroke();
    }
  }, 83);

  function texture(THREE, source, repeat = true) {
    const t = new THREE.CanvasTexture(source);
    if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.encoding = THREE.sRGBEncoding;
    t.anisotropy = 8;
    return t;
  }
  const linear = (THREE, hex) => new THREE.Color(hex).convertSRGBToLinear();

  // three.min.js is the core only: merge many parts into one non-indexed geometry.
  // parts: { geometry, matrix?, color? (THREE.Color, linear) }
  function mergeGeometries(THREE, parts) {
    const list = parts.map(p => {
      let g = p.geometry.index ? p.geometry.toNonIndexed() : p.geometry.clone();
      if (p.matrix) g.applyMatrix4(p.matrix);
      return { g, color: p.color };
    });
    const total = list.reduce((n, p) => n + p.g.attributes.position.count, 0);
    const position = new Float32Array(total * 3), normal = new Float32Array(total * 3), uv = new Float32Array(total * 2),
      color = new Float32Array(total * 3);
    let at = 0;
    for (const { g, color: tint } of list) {
      const n = g.attributes.position.count;
      position.set(g.attributes.position.array, at * 3);
      if (g.attributes.normal) normal.set(g.attributes.normal.array, at * 3);
      if (g.attributes.uv) uv.set(g.attributes.uv.array, at * 2);
      const own = g.attributes.color;
      for (let i = 0; i < n; i++) {
        const k = (at + i) * 3;
        color[k] = (tint ? tint.r : 1) * (own ? own.getX(i) : 1);
        color[k + 1] = (tint ? tint.g : 1) * (own ? own.getY(i) : 1);
        color[k + 2] = (tint ? tint.b : 1) * (own ? own.getZ(i) : 1);
      }
      at += n;
      g.dispose();
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(position, 3));
    out.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
    out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    out.setAttribute('color', new THREE.BufferAttribute(color, 3));
    out.computeBoundingSphere();
    return out;
  }

  globalThis.ArenaArt = Object.freeze({ SUN, PALETTE, CELLS, rect, seeded, canvas, plaster, sandstone, planks, tile, brick, cloth,
    atlas, wear, texture, linear, mergeGeometries });
})();
