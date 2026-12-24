/* HAPPY RACE · track registry. Pure data and geometry: no DOM, no THREE, no clock. */
(() => {
  'use strict';
  // Sides are measured along (rx, rz) = (cos h, -sin h). Seen from behind the kart that is screen LEFT, as is a
  // growing heading. Road to 8, curbs to 8.8, the guardrail's inner face at 9.6; scenery starts at 11.8.
  const N = 420, WALL = 9.6, CURB = 8.8, PROPS = 11.8;
  const cat = (a, b, c, d, t) => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
  const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const freeze = o => { if (o && typeof o === 'object') { Object.values(o).forEach(freeze); Object.freeze(o); } return o; };

  /* points are [x, z, height] in metres. Positions along the lap (ramps, pads, itemRows, zones) are node
     indices 0..419. A few coast and alps points sit a few metres off the first sketch so that no corner is
     tighter than the 20 m radius the validator demands. */
  const DEFS = freeze([
    {
      id: 'coast', name: '落日海岸高速', tagline: '金色黄昏 · 悬索桥 · 海湾飞跃', locked: false, laps: 3,
      points: [[0, 0, 0], [0, 90, 0], [25, 155, 8], [92, 179, 15], [138, 138, 12], [137, 78, 5],
        [180, 30, 7], [190, -45, 14], [130, -89, 8], [62, -74, 3], [13, -74, 0], [-8, -52, 0]],
      width: [],
      pads: [40, 190, 330],
      ramps: [{ i: 284, len: 5 }],
      itemRows: [70, 215, 372],
      zones: [{ kind: 'palms', from: 405, to: 60 }, { kind: 'bridge', from: 150, to: 205 }, { kind: 'tunnel', from: 215, to: 244 },
        { kind: 'cove', from: 268, to: 312 }, { kind: 'lighthouse', from: 316, to: 376 }, { kind: 'stands', from: 404, to: 14 }],
      theme: { sky: ['#2b78d8', '#7fcbf2', '#ffdba4'], fog: '#ffdcae', fogNear: 190, fogFar: 680, ground: '#e9c78f',
        road: '#716a72', roadAlt: '#6a636c', curbA: '#fff7e8', curbB: '#e63b35', rail: '#fff3dc', sun: '#fff0c4',
        sunDir: [0.6, 0.42, 0.45], ambient: '#dcb9a6', sea: '#17b9c6', night: false, accent: '#ff9f43' },
      medals: { gold: 53, silver: 58, bronze: 68 },
    },
    {
      id: 'neon', name: '霓虹都市立交', tagline: '夜色八字 · 高架飞环 · 双重加速', locked: false, laps: 3,
      points: [[0, 0, 0], [75, 74, .7], [130, 74, 2.8], [150, 0, 5.5], [130, -74, 8.3], [75, -74, 10.3],
        [0, 0, 11], [-75, 74, 10.3], [-130, 74, 8.3], [-150, 0, 5.5], [-130, -74, 2.8], [-75, -74, .7]],
      width: [],
      pads: [22, 236, 390],
      ramps: [{ i: 189, len: 5 }],
      itemRows: [44, 172, 300],
      zones: [{ kind: 'arches', from: 20, to: 70 }, { kind: 'skyline', from: 0, to: 419 }, { kind: 'viaduct', from: 140, to: 285 },
        { kind: 'tunnel', from: 305, to: 345 }, { kind: 'arches', from: 368, to: 400 }, { kind: 'stands', from: 404, to: 14 }],
      theme: { sky: ['#05051a', '#1b1146', '#47206b'], fog: '#1c1240', fogNear: 110, fogFar: 460, ground: '#14122a',
        road: '#1d1c30', roadAlt: '#1a192b', curbA: '#35e6ff', curbB: '#ff3fb4', rail: '#7a6cff', sun: '#9fb4ff',
        sunDir: [-0.4, 0.7, 0.3], ambient: '#4b4a86', sea: '#0c0b22', night: true, accent: '#35e6ff' },
      medals: { gold: 63, silver: 69, bronze: 80 },
    },
    {
      id: 'alps', name: '阿尔卑斯云海盘山', tagline: '云海之巅 · 木栈高桥 · 瀑布飞跃', locked: false, laps: 3,
      points: [[0, 0, 0], [-10, 90, 7], [40, 150, 15], [115, 155, 23], [165, 105, 30], [215, 60, 35],
        [270, 10, 36], [255, -63, 31], [204, -71, 26], [158, -25, 21], [121, -26, 16], [83, -89, 10], [36, -94, 4]],
      width: [],
      pads: [30, 118, 330],
      ramps: [{ i: 262, len: 5 }],
      itemRows: [62, 168, 372],
      zones: [{ kind: 'pines', from: 0, to: 419 }, { kind: 'viaduct', from: 150, to: 212 }, { kind: 'waterfall', from: 250, to: 298 },
        { kind: 'canyon', from: 264, to: 280 },
        { kind: 'clouds', from: 120, to: 290 }, { kind: 'stands', from: 404, to: 14 }],
      theme: { sky: ['#1f6fd6', '#6db9f4', '#e6f5ff'], fog: '#d3eafb', fogNear: 190, fogFar: 720, ground: '#7cc152',
        road: '#5b5c68', roadAlt: '#555662', curbA: '#ffffff', curbB: '#e8492f', rail: '#a86a3c', sun: '#fff4dc',
        sunDir: [0.3, 0.8, -0.35], ambient: '#aab4b0', sea: '#dbeaf6', night: false, accent: '#ffb347' },
      medals: { gold: 66, silver: 72, bronze: 83 },
    },
    { id: 'volcano', name: '火山熔岩峡谷', tagline: '即将开放', locked: true,
      silhouette: [[0, 0], [.2, .55], [.34, .4], [.5, .9], [.66, .42], [.8, .6], [1, 0]], palette: ['#2a0f14', '#d9432b', '#ffb347'] },
    { id: 'rainbow', name: '星光彩虹云道', tagline: '即将开放', locked: true,
      silhouette: [[0, .1], [.2, .5], [.4, .78], [.6, .78], [.8, .5], [1, .1]], palette: ['#1b1650', '#7a6cff', '#ffd6f5'] },
  ]);

  function sample(def) {
    const P = def.points, raw = [];
    for (let i = 0; i < N; i++) {
      const u = i / N * P.length, k = Math.floor(u), t = u - k;
      const at = j => P[(k + j + P.length) % P.length];
      raw.push([0, 1, 2].map(c => cat(at(-1)[c], at(0)[c], at(1)[c], at(2)[c], t)));
    }
    let length = 0;
    const nodes = raw.map(([x, z, y], i) => {
      const [nx, nz, ny] = raw[(i + 1) % N], h = Math.atan2(nx - x, nz - z), step = Math.hypot(nx - x, nz - z);
      const node = { x, y, z, h, rx: Math.cos(h), rz: -Math.sin(h), s: length, step, curve: 0, bank: 0, slope: (ny - y) / step, half: 8 };
      length += step;
      return node;
    });
    nodes.forEach((n, i) => {
      n.curve = wrap(nodes[(i + 4) % N].h - nodes[(i + N - 4) % N].h) / 8;
      n.bank = clamp(n.curve * 6, -0.16, 0.16);
    });
    nodes.length_m = length;
    return nodes;
  }

  const built = new Map();
  function build(def) {
    const nodes = sample(def);
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, minY = Infinity, maxY = -Infinity, climb = 0;
    nodes.forEach((n, i) => {
      minX = Math.min(minX, n.x); maxX = Math.max(maxX, n.x); minZ = Math.min(minZ, n.z); maxZ = Math.max(maxZ, n.z);
      minY = Math.min(minY, n.y); maxY = Math.max(maxY, n.y); climb += Math.max(0, nodes[(i + 1) % N].y - n.y);
      Object.freeze(n);
    });
    // Minimap points are normalised into a unit square; `t` is the height shade (0 low .. 1 high).
    const span = Math.max(maxX - minX, maxZ - minZ), tall = Math.max(1, maxY - minY);
    // World +x is on the driver's left, so the map flips it: a left turn on the road is a left turn on the map.
    const minimap = nodes.filter((_, i) => i % 3 === 0).map(n => Object.freeze({
      u: .5 - (n.x - (minX + maxX) / 2) / span, v: .5 - (n.z - (minZ + maxZ) / 2) / span, t: (n.y - minY) / tall }));
    const project = (x, z) => ({ u: .5 - (x - (minX + maxX) / 2) / span, v: .5 - (z - (minZ + maxZ) / 2) / span });
    return Object.freeze({ ...def, nodes: Object.freeze(nodes), length: nodes.length_m, climb, minY, maxY,
      bounds: Object.freeze({ minX, maxX, minZ, maxZ }), minimap: Object.freeze(minimap), project });
  }

  const LIST = DEFS;
  const UNLOCKED = Object.freeze(DEFS.filter(d => !d.locked).map(d => d.id));
  const def = id => DEFS.find(d => d.id === id) || null;
  // A built track, or null for unknown and locked ids.
  function get(id) {
    const d = def(id);
    if (!d || d.locked) return null;
    if (!built.has(id)) built.set(id, build(d));
    return built.get(id);
  }

  globalThis.CircuitTracks = Object.freeze({ N, WALL, CURB, PROPS, LIST, UNLOCKED, def, get, wrap, clamp });
})();
