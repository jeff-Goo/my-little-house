// Indoor villa materials, light presets and procedural mesh builders.
// Classic script, pure: no DOM, storage, network, eval or timers, and no gl.
'use strict';

const houseIndoorFX = (() => {
  const MAT = Object.freeze({ PASSTHROUGH: 0, WOOD: 1, PLASTER: 2, TEXTILE: 3, STONE: 4, FOLIAGE: 5 });

  // ---------------------------------------------------------------- materials
  // Villa colours whose material the hue rules below cannot tell apart.
  const NAMED = new Map();
  for (const [mat, list] of [
    [MAT.WOOD, ['#d5a171', '#dca978', '#d7a674', '#c9925c', '#b9824f', '#8a5a34', '#5a3418']],
    [MAT.PLASTER, ['#f3e6cf', '#fff3dc', '#ffeace', '#f8ead0', '#f4e4c4']],
    [MAT.TEXTILE, ['#8e4a6b', '#a8475a', '#d79a4e', '#8fa58a', '#b7848c', '#4f6d8c']],
    [MAT.STONE, ['#cfc3ae', '#bfb29c', '#a8553f', '#9c4a3a', '#6f7478']],
    [MAT.FOLIAGE, ['#b5654a', '#c2704f', '#ad6245']],
  ]) for (const hex of list) NAMED.set(parseInt(hex.slice(1), 16), mat);

  function classify(r, g, b) {
    const max = Math.max(r, g, b), min = Math.min(r, g, b), span = max - min;
    const sat = max ? span / max : 0;
    let hue = 0;
    if (span) {
      hue = max === r ? (g - b) / span : max === g ? 2 + (b - r) / span : 4 + (r - g) / span;
      hue = (hue * 60 + 360) % 360;
    }
    if (max < 0.16) return MAT.PASSTHROUGH;                    // bezels, screens off
    if (max > 0.95 && sat > 0.4) return MAT.PASSTHROUGH;       // lamps, flames, emissives
    if (sat < 0.08) return max > 0.8 ? MAT.PLASTER : MAT.STONE;
    if (hue >= 65 && hue < 165) return sat > 0.18 ? MAT.FOLIAGE : MAT.STONE;
    if (hue >= 165 || hue < 13) {
      if (sat < 0.22) return MAT.STONE;                        // slate
      if (hue < 13 && hue >= 6 && sat >= 0.4 && sat < 0.75 && max < 0.75) return MAT.STONE; // brick
      return MAT.TEXTILE;
    }
    if (sat < 0.38 && max > 0.78) return MAT.PLASTER;
    if (sat < 0.24) return MAT.STONE;                          // limestone
    if (hue < 22 && sat >= 0.52 && max >= 0.6) return MAT.FOLIAGE; // terracotta
    if (hue <= 36 && sat >= 0.38) return max <= 0.9 ? MAT.WOOD : MAT.PLASTER;
    if (hue <= 60 && sat > 0.45) return MAT.PASSTHROUGH;       // brass and gilt
    return max > 0.72 ? MAT.PLASTER : MAT.TEXTILE;
  }

  const matCache = new Map();
  // '#rrggbb' or [r, g, b] in 0..1. Anything else passes through.
  function matFromHex(color) {
    let key = -1;
    if (typeof color === 'string') {
      if (/^#[\da-f]{6}$/i.test(color)) key = parseInt(color.slice(1), 16);
    } else if (color && color.length === 3) {
      key = 0;
      for (let i = 0; i < 3; i++) key = key * 256 + Math.round(Math.max(0, Math.min(1, +color[i] || 0)) * 255);
    }
    if (key < 0) return MAT.PASSTHROUGH;
    let mat = matCache.get(key);
    if (mat === undefined) {
      mat = NAMED.has(key) ? NAMED.get(key)
        : classify((key >> 16 & 255) / 255, (key >> 8 & 255) / 255, (key & 255) / 255);
      if (matCache.size >= 4096) matCache.clear();
      matCache.set(key, mat);
    }
    return mat;
  }

  // ---------------------------------------------------------------- light
  // Every preset keeps r > g > b, so shadows stay warm brown.
  const DAY = { night: 0, sunDir: [0.34, 0.74, 0.58], sunCol: [0.36, 0.31, 0.22],
    skyCol: [0.75, 0.71, 0.64], groundCol: [0.62, 0.49, 0.35], warmLamp: [0.05, 0.035, 0.018] };
  const DUSK = { night: 0.35, sunDir: [0.62, 0.38, 0.69], sunCol: [0.50, 0.30, 0.12],
    skyCol: [0.66, 0.54, 0.45], groundCol: [0.57, 0.40, 0.25], warmLamp: [0.16, 0.10, 0.045] };
  const NIGHT = { night: 1, sunDir: [-0.45, 0.66, 0.60], sunCol: [0.17, 0.11, 0.06],
    skyCol: [0.53, 0.43, 0.34], groundCol: [0.47, 0.32, 0.21], warmLamp: [0.30, 0.19, 0.09] };
  const DAWN_TO_DAWN = [[0, NIGHT], [5, NIGHT], [6.5, DUSK], [8.5, DAY],
    [16, DAY], [18.2, DUSK], [20.5, NIGHT], [24, NIGHT]];

  const HALL = { min: [-7, 0, -23], max: [7, 10.8, 21] };
  const WING = { min: [-12, 0, -6], max: [12, 5, 6] };
  const OPEN = { min: [-12, 0, -6], max: [12, 40, 6] };   // no ceiling to shade
  const roomBox = kind => kind === '大厅' || kind === 'hall' ? HALL
    : kind === '花园' || kind === 'garden' ? OPEN : WING;

  function computeIndoorLighting(hour, roomKind) {
    const h = Number.isFinite(hour) ? ((hour % 24) + 24) % 24 : 12;
    let i = 1;
    while (i < DAWN_TO_DAWN.length - 1 && h > DAWN_TO_DAWN[i][0]) i++;
    const [h0, a] = DAWN_TO_DAWN[i - 1], [h1, b] = DAWN_TO_DAWN[i];
    let t = Math.max(0, Math.min(1, (h - h0) / (h1 - h0)));
    t = t * t * (3 - 2 * t);
    const lerp = (p, q) => p + (q - p) * t;
    const vec = name => a[name].map((v, k) => lerp(v, b[name][k]));
    const sunDir = vec('sunDir'), len = Math.hypot(...sunDir) || 1;
    const box = roomBox(roomKind);
    return {
      sunDir: sunDir.map(v => v / len),
      sunCol: vec('sunCol'), skyCol: vec('skyCol'), groundCol: vec('groundCol'), warmLamp: vec('warmLamp'),
      roomMin: box.min.slice(), roomMax: box.max.slice(),
      nightFactor: lerp(a.night, b.night),
    };
  }

  // ---------------------------------------------------------------- meshes
  // Every builder returns quads as [normal, [c0, c1, c2, c3]], counter-clockwise
  // from outside: the format mesh() takes. Concatenate the faces of one colour
  // and call mesh() once. Coordinates are area-local, so draw with an identity
  // model. Cut-away bounds assume a unit cube: give grouped custom meshes an
  // explicit opts.layer.
  const TAU = Math.PI * 2;
  const segs = (n, least, fallback) => Number.isFinite(n) ? Math.max(least, Math.round(n)) : fallback;

  // Newell's normal also works when two corners coincide (triangles).
  function quadFace(a, b, c, d) {
    const pts = [a, b, c, d];
    let x = 0, y = 0, z = 0;
    for (let i = 0; i < 4; i++) {
      const p = pts[i], q = pts[(i + 1) % 4];
      x += (p[1] - q[1]) * (p[2] + q[2]);
      y += (p[2] - q[2]) * (p[0] + q[0]);
      z += (p[0] - q[0]) * (p[1] + q[1]);
    }
    const len = Math.hypot(x, y, z) || 1;
    return [[x / len, y / len, z / len], pts];
  }

  // Turn about the vertical through (cx, cz), matching rotY().
  const placer = (cx, cy, cz, ry = 0) => {
    const c = Math.cos(ry), s = Math.sin(ry);
    return (x, y, z) => [cx + c * x + s * z, cy + y, cz - s * x + c * z];
  };

  // Spin a [radius, height] profile, listed bottom -> outside -> top -> axis.
  // shape(angle) gives the unit cross-section.
  function lathe(profile, seg, at, sx = 1, sz = 1, shape = a => [Math.cos(a), Math.sin(a)]) {
    const faces = [];
    const ring = Array.from({ length: seg + 1 }, (_, i) => shape((i % seg) / seg * TAU));
    const point = ([r, y], [u, v]) => at(r * u * sx, y, -r * v * sz);
    for (let j = 0; j + 1 < profile.length; j++) {
      const lo = profile[j], hi = profile[j + 1];
      if (lo[0] < 1e-9 && hi[0] < 1e-9) continue;
      for (let i = 0; i < seg; i++) {
        const u = ring[i], v = ring[i + 1];
        // Corners on the axis go where they keep the first triangle whole.
        faces.push(lo[0] < 1e-9
          ? quadFace(point(hi, v), point(hi, u), point(lo, u), point(lo, v))
          : quadFace(point(lo, u), point(lo, v), point(hi, v), point(hi, u)));
      }
    }
    return faces;
  }

  function boxFaces(cx, cy, cz, w, h, d, ry = 0) {
    const at = placer(cx, cy, cz, ry), x = w / 2, y = h / 2, z = d / 2;
    const p = [at(-x, -y, z), at(x, -y, z), at(x, y, z), at(-x, y, z),
      at(-x, -y, -z), at(x, -y, -z), at(x, y, -z), at(-x, y, -z)];
    return [[0, 1, 2, 3], [5, 4, 7, 6], [1, 5, 6, 2], [4, 0, 3, 7], [3, 2, 6, 7], [4, 5, 1, 0]]
      .map(f => quadFace(...f.map(i => p[i])));
  }

  // Upright, closed; (cx, y0, cz) is the centre of its foot.
  function coneFaces(cx, y0, cz, r, h, seg, rTop = 0) {
    return lathe([[0, 0], [r, 0], [rTop, h], [0, h]], segs(seg, 3, 12), placer(cx, y0, cz));
  }
  function cylinderFaces(cx, y0, cz, r, h, seg) {
    return coneFaces(cx, y0, cz, r, h, seg, r);
  }

  function domeFaces(cx, y0, cz, r, h = r, seg, rings) {
    const n = segs(rings, 2, 4);
    const profile = [[0, 0]];
    for (let i = 0; i <= n; i++) {
      const a = i / n * Math.PI / 2;
      profile.push([i === n ? 0 : r * Math.cos(a), h * Math.sin(a)]);
    }
    return lathe(profile, segs(seg, 3, 12), placer(cx, y0, cz));
  }

  function sphereFaces(cx, cy, cz, rx, ry = rx, rz = rx, seg, rings) {
    const n = segs(rings, 3, 6);
    const profile = [];
    for (let i = 0; i <= n; i++) {
      const a = (i / n - 0.5) * Math.PI;
      profile.push([i === 0 || i === n ? 0 : Math.cos(a), ry * Math.sin(a)]);
    }
    return lathe(profile, segs(seg, 3, 10), placer(cx, cy, cz), rx, rz);
  }

  // Flat solid annulus: chandelier hoops, rug borders, rims.
  function ringFaces(cx, y0, cz, rOuter, rInner, h, seg) {
    return lathe([[rInner, 0], [rOuter, 0], [rOuter, h], [rInner, h], [rInner, 0]],
      segs(seg, 3, 20), placer(cx, y0, cz));
  }

  // Semicircular band standing in the XY plane (turned by ry), springing at y0.
  // radius is the inner one; thickness grows outwards.
  function archFaces(cx, y0, cz, radius, thickness, depth, seg, ry = 0) {
    const at = placer(cx, y0, cz, ry), n = segs(seg, 3, 12), z = depth / 2, outer = radius + thickness;
    const p = (r, i, side) => at(r * Math.cos(i / n * Math.PI), r * Math.sin(i / n * Math.PI), side);
    const faces = [];
    for (let i = 0; i < n; i++) {
      const j = i + 1;
      faces.push(
        quadFace(p(radius, i, z), p(outer, i, z), p(outer, j, z), p(radius, j, z)),
        quadFace(p(radius, j, -z), p(outer, j, -z), p(outer, i, -z), p(radius, i, -z)),
        quadFace(p(outer, i, z), p(outer, i, -z), p(outer, j, -z), p(outer, j, z)),
        quadFace(p(radius, j, z), p(radius, j, -z), p(radius, i, -z), p(radius, i, z)));
    }
    faces.push(
      quadFace(p(radius, 0, z), p(radius, 0, -z), p(outer, 0, -z), p(outer, 0, z)),
      quadFace(p(outer, n, z), p(outer, n, -z), p(radius, n, -z), p(radius, n, z)));
    return faces;
  }

  // Top, stem and foot; h is the height of the table top surface.
  function roundTableFaces(cx, y0, cz, r, h, seg) {
    const n = segs(seg, 6, 16), top = Math.min(0.07, h / 4);
    return [
      ...cylinderFaces(cx, y0 + h - top, cz, r, top, n),
      ...cylinderFaces(cx, y0, cz, r * 0.14, h - top, 8),
      ...coneFaces(cx, y0, cz, r * 0.55, Math.min(0.09, h / 4), n, r * 0.2),
    ];
  }

  // A clumped crown of radius r centred at (cx, cy, cz); the same seed gives the same tree.
  function treeCanopyFaces(cx, cy, cz, r, seed = 0) {
    const faces = sphereFaces(cx, cy, cz, r * 0.72, r * 0.64, r * 0.72, 9, 5);
    for (let i = 0; i < 5; i++) {
      const a = i / 5 * TAU + seed * 2.399;
      const lift = Math.sin(seed * 12.9898 + i * 4.1) * 0.28;
      const size = r * (0.46 + 0.08 * Math.cos(seed * 7.233 + i * 2.7));
      faces.push(...sphereFaces(cx + Math.cos(a) * r * 0.5, cy + lift * r, cz + Math.sin(a) * r * 0.5,
        size, size * 0.85, size, 7, 4));
    }
    return faces;
  }

  // Pot or vase: r is the belly radius, h the height; the mouth is slightly sunk.
  function urnFaces(cx, y0, cz, r, h, seg) {
    const profile = [[0, 0], [0.55, 0], [0.5, 0.08], [0.86, 0.3], [1, 0.56], [0.86, 0.8],
      [0.7, 0.88], [0.86, 1], [0.66, 1], [0, 0.93]].map(([u, v]) => [u * r, v * h]);
    return lathe(profile, segs(seg, 6, 12), placer(cx, y0, cz));
  }

  // Puffy rounded box resting on y0.
  function cushionFaces(cx, y0, cz, w, h, d, ry = 0, seg) {
    const soft = (v, e) => Math.sign(v) * Math.pow(Math.abs(v), e);
    const profile = [];
    for (let i = 0; i <= 6; i++) {
      const a = (i / 6 - 0.5) * Math.PI;
      profile.push([i === 0 || i === 6 ? 0 : soft(Math.cos(a), 0.55), h / 2 * soft(Math.sin(a), 0.75)]);
    }
    return lathe(profile, segs(seg, 8, 16), placer(cx, y0 + h / 2, cz, ry), w / 2, d / 2,
      a => [soft(Math.cos(a), 0.45), soft(Math.sin(a), 0.45)]);
  }

  return Object.freeze({
    MAT, matFromHex, computeIndoorLighting,
    cylinderFaces, coneFaces, domeFaces, sphereFaces, archFaces, ringFaces, quadFace, boxFaces,
    roundTableFaces, treeCanopyFaces, urnFaces, cushionFaces,
  });
})();
