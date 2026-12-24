/* The 砂城 world: built from ArenaMap, lit once on the CPU, merged into a handful of draws. */
(() => {
  'use strict';
  const Map3 = globalThis.ArenaMap, Art = globalThis.ArenaArt, Range = globalThis.ArenaRange;
  const { X0, X1, Z0, Z1, W, D } = Map3;
  const SUN = Art.SUN;
  const hash = (a, b, c = 0) => (Math.imul((a + 101) * 73856093 ^ (b + 211) * 19349663 ^ (c + 7) * 83492791, 2654435761) >>> 0);
  const lerp = (a, b, t) => a + (b - a) * t, clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  // ------------------------------------------------------------ floor shadow bake (1024², about 12 px/m)
  function hull(points) {
    const p = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const half = list => {
      const out = [];
      for (const q of list) {
        while (out.length > 1 && cross(out[out.length - 2], out[out.length - 1], q) <= 0) out.pop();
        out.push(q);
      }
      out.pop();
      return out;
    };
    return [...half(p), ...half(p.reverse())];
  }
  // Where the shadow of a height h falls (metres on the ground).
  const throwOf = h => { const k = h / SUN[1]; return [-SUN[0] * k, -SUN[2] * k]; };
  const AWNINGS = Object.freeze([
    // x0, x1, z0, z1 of the cloth's footprint, height above the floor, wall side it hangs from
    { x0: 19, x1: 24, z0: -20, z1: -17.8, y: 4.2, side: 'n' }, { x0: 30, x1: 37, z0: -20, z1: -17.8, y: 4.4, side: 'n' },
    { x0: 35.8, x1: 38, z0: -16, z1: -9, y: 4.0, side: 'e' }, { x0: -38, x1: -35.8, z0: -6, z1: 0, y: 3.4, side: 'w' },
    { x0: -5, x1: -2.8, z0: 17, z1: 23, y: 3.6, side: 'w' },
  ]);
  const floorShade = () => Art.canvas(1024, 1024, (g, w, h) => {
    const px = x => (x - X0) / W * w, pz = z => (z - Z0) / D * h;
    g.fillStyle = '#fff0d6'; g.fillRect(0, 0, w, h);
    // Extruded shadows: one path, so overlapping shadows never darken twice.
    const poly = (b, height) => {
      const [dx, dz] = throwOf(height);
      const corners = [[b.x0, b.z0], [b.x1, b.z0], [b.x1, b.z1], [b.x0, b.z1]];
      const outline = hull([...corners, ...corners.map(([x, z]) => [x + dx, z + dz])]);
      outline.forEach(([x, z], i) => g[i ? 'lineTo' : 'moveTo'](px(x), pz(z)));
      g.closePath();
    };
    const soft = fn => { g.save(); try { g.filter = 'blur(2px)'; } catch {} fn(); g.restore(); };
    soft(() => {
      g.globalCompositeOperation = 'multiply'; g.globalAlpha = .62; g.fillStyle = Art.PALETTE.floorShade;
      g.beginPath();
      for (const b of Map3.buildings) poly(b, b.y1 * .82);
      for (const s of Map3.solids) poly(s, s.y1 - s.y0);
      g.fill('nonzero');
    });
    // Ambient occlusion strips at every wall foot.
    g.globalCompositeOperation = 'multiply';
    const strip = (x, z, nx, nz) => {
      const grad = g.createLinearGradient(px(x), pz(z), px(x + nx * .8), pz(z + nz * .8));
      grad.addColorStop(0, 'rgba(96,74,120,.55)'); grad.addColorStop(1, 'rgba(96,74,120,0)');
      g.fillStyle = grad;
      const x0 = Math.min(x, x + nx * .8), z0 = Math.min(z, z + nz * .8), ww = nx ? .8 : 1, dd = nz ? .8 : 1;
      g.fillRect(px(nx ? x0 : x - .5), pz(nz ? z0 : z - .5), ww / W * w, dd / D * h);
    };
    for (const e of edges()) if (e.building) strip(e.mx, e.mz, e.nx, e.nz);
    for (const s of Map3.solids) {
      const cx = (s.x0 + s.x1) / 2, cz = (s.z0 + s.z1) / 2;
      g.fillStyle = 'rgba(96,74,120,.28)';
      g.fillRect(px(s.x0 - .3), pz(s.z0 - .3), (s.x1 - s.x0 + .6) / W * w, (s.z1 - s.z0 + .6) / D * h);
      g.fillRect(px(cx - .1), pz(cz - .1), 2, 2);
    }
    // Tunnels and arches are dim, with light spilling from their mouths.
    g.fillStyle = 'rgba(92,80,140,.55)';
    for (const r of Map3.FLOORS) if (r.roof) g.fillRect(px(r.x0), pz(r.z0), (r.x1 - r.x0) / W * w, (r.z1 - r.z0) / D * h);
    g.globalCompositeOperation = 'source-over';
    const glow = (x, z, r, alpha) => {
      const grad = g.createRadialGradient(px(x), pz(z), 0, px(x), pz(z), r / W * w);
      grad.addColorStop(0, `rgba(255,226,166,${alpha})`); grad.addColorStop(1, 'rgba(255,226,166,0)');
      g.fillStyle = grad; g.fillRect(px(x - r), pz(z - r), 2 * r / W * w, 2 * r / D * h);
    };
    glow(-31.5, 27, 3.6, .8); glow(-24.5, 4.6, 3, .75); glow(-28, 11.5, 1.6, .65); glow(-31, 19, 1.4, .55); glow(-5, -5, 2, .6);
    // Painted light through cloth: shade under each awning with bright slots.
    for (const a of AWNINGS) {
      const [dx, dz] = throwOf(a.y * .35);
      g.fillStyle = 'rgba(112,92,148,.46)';
      g.fillRect(px(a.x0 + dx), pz(a.z0 + dz), (a.x1 - a.x0) / W * w, (a.z1 - a.z0) / D * h);
      g.fillStyle = 'rgba(255,230,170,.72)';
      for (let x = a.x0 + .35; x < a.x1 - .2; x += .72) for (let z = a.z0 + .3; z < a.z1 - .2; z += .72) {
        g.beginPath(); g.ellipse(px(x + dx + .1), pz(z + dz), 3.1, 2.1, -.6, 0, 7); g.fill();
      }
    }
    // Lattice light across mid below the blue arch.
    g.save(); g.translate(px(0), pz(10.5)); g.rotate(-.6); g.fillStyle = 'rgba(255,224,160,.6)';
    for (let i = -3; i <= 3; i++) for (let j = -2; j <= 2; j++) g.fillRect(i * 12 + j * 3, j * 13, 6, 8);
    g.restore();
  }, 5);

  // ------------------------------------------------------------ wall edges from the grid
  let edgeList = null;
  function edges() {
    if (edgeList) return edgeList;
    edgeList = [];
    const cellTop = (ix, iz, x, z) => {
      if (ix < 0 || iz < 0 || ix >= W || iz >= D) return 8;
      const r = Map3.cellAt(ix, iz);
      return r ? Map3.slopeY(r, x, z) : Map3.heightAt(ix, iz);
    };
    for (let iz = 0; iz < D; iz++) for (let ix = 0; ix < W; ix++) {
      if (!Map3.cellAt(ix, iz)) continue;
      for (const [sx, sz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const x = X0 + ix + .5 + sx * .5, z = Z0 + iz + .5 + sz * .5;
        // The edge runs from a to b, chosen so the face looks into this floor cell.
        const ax = x + sz * .5, az = z - sx * .5, bx = x - sz * .5, bz = z + sx * .5;
        const jx = ix + sx, jz = iz + sz;
        const low = [cellTop(ix, iz, ax, az), cellTop(ix, iz, bx, bz)], high = [cellTop(jx, jz, ax, az), cellTop(jx, jz, bx, bz)];
        if (high[0] - low[0] < .05 && high[1] - low[1] < .05) continue;
        const building = !(jx >= 0 && jz >= 0 && jx < W && jz < D && Map3.cellAt(jx, jz));
        edgeList.push({ ax, az, bx, bz, mx: x, mz: z, nx: -sx, nz: -sz, low, high, building, jx, jz, ix, iz });
      }
    }
    return edgeList;
  }

  // Runs in slices so the loading card keeps painting; yields [fraction done, what comes next].
  function* stages(THREE) {
    const scene = new THREE.Scene();
    const lin = hex => Art.linear(THREE, hex);
    const haze = lin('#f0d3a6');
    // Long loops hand the frame back once they have run for this long (the lobby builds behind its own 60 fps).
    const clock = () => globalThis.performance?.now?.() ?? 0;
    let mark = clock();
    const spent = () => clock() - mark > 3;
    scene.background = haze;
    scene.fog = new THREE.Fog(haze, 48, 150);
    yield [.02, '调制灰泥与砂岩'];
    const tex = { plaster: Art.texture(THREE, Art.plaster()) };
    yield [.10, '打磨砂岩'];
    tex.stone = Art.texture(THREE, Art.sandstone());
    yield [.18, '铺木板、烧瓷砖'];
    Object.assign(tex, { planks: Art.texture(THREE, Art.planks()), tile: Art.texture(THREE, Art.tile()) });
    yield [.24, '砌红砖、织布棚'];
    Object.assign(tex, { brick: Art.texture(THREE, Art.brick()), cloth: Art.texture(THREE, Art.cloth()), atlas: Art.texture(THREE, Art.atlas(), false) });
    yield [.32, '烘焙正午地面光影'];
    tex.shade = Art.texture(THREE, floorShade(), false);
    yield [.40, '浇铸地面'];

    // ---------------- vertex light: violet sky, warm sun where it reaches, warm bounce near the floor
    const lightCache = new Map();
    function light(x, y, z, nx, ny, nz, base) {
      const key = `${Math.round(x * 4)},${Math.round(y * 4)},${Math.round(z * 4)},${nx | 0}${ny | 0}${nz | 0}`;
      let c = lightCache.get(key);
      if (!c) {
        const facing = Math.max(0, nx * SUN[0] + ny * SUN[1] + nz * SUN[2]);
        const lit = facing > 0 && !Map3.raycast(x + nx * .07, y + ny * .07 + .02, z + nz * .07, SUN[0], SUN[1], SUN[2], 40) ? facing : 0;
        const up = ny * .5 + .5, near = clamp(1 - (y - base) / 3.2, 0, 1), ao = ny ? 1 : .68 + .32 * clamp((y - base) / .9, 0, 1);
        c = [(.34 + .12 * up + 1.08 * lit + .20 * near * (1 - up * .5)) * ao,
          (.29 + .12 * up + .90 * lit + .12 * near * (1 - up * .5)) * ao,
          (.40 + .14 * up + .68 * lit + .07 * near) * ao];
        lightCache.set(key, c);
      }
      return c;
    }

    // ---------------- vertex streams, one per material
    const streams = new Map();
    const stream = name => {
      let s = streams.get(name);
      if (!s) streams.set(name, s = { p: [], u: [], u2: [], c: [] });
      return s;
    };
    const vert = (s, p, uv, c, uv2) => {
      s.p.push(p[0], p[1], p[2]); s.u.push(uv[0], uv[1]); s.c.push(c[0], c[1], c[2]);
      if (uv2) s.u2.push(uv2[0], uv2[1]);
    };
    // A lit quad a b c d (counter-clockwise from the front).
    function quad(name, pts, normal, uvs, tint, base, extra) {
      const s = stream(name);
      for (const i of [0, 1, 2, 0, 2, 3]) {
        const p = pts[i], l = extra?.flat ? [1, 1, 1] : light(p[0], p[1], p[2], normal[0], normal[1], normal[2], base);
        vert(s, p, uvs[i], [l[0] * tint.r, l[1] * tint.g, l[2] * tint.b], extra?.uv2?.[i]);
      }
    }
    // A lit box (optionally turned about y) with world-scaled or fitted uvs.
    function box(name, cx, cy, cz, sx, sy, sz, color, { yaw = 0, uv = 0, base = 0, skip = '' } = {}) {
      const tint = color.isColor ? color : lin(color), c = Math.cos(yaw), sn = Math.sin(yaw);
      const at = (x, y, z) => [cx + x * c + z * sn, cy + y, cz - x * sn + z * c];
      const hx = sx / 2, hy = sy / 2, hz = sz / 2;
      for (const [id, n, a, b, cc, d, w, h] of [
        ['s', [0, 0, 1], [-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz], sx, sy],
        ['n', [0, 0, -1], [hx, -hy, -hz], [-hx, -hy, -hz], [-hx, hy, -hz], [hx, hy, -hz], sx, sy],
        ['e', [1, 0, 0], [hx, -hy, hz], [hx, -hy, -hz], [hx, hy, -hz], [hx, hy, hz], sz, sy],
        ['w', [-1, 0, 0], [-hx, -hy, -hz], [-hx, -hy, hz], [-hx, hy, hz], [-hx, hy, -hz], sz, sy],
        ['t', [0, 1, 0], [-hx, hy, hz], [hx, hy, hz], [hx, hy, -hz], [-hx, hy, -hz], sx, sz],
        ['b', [0, -1, 0], [-hx, -hy, -hz], [hx, -hy, -hz], [hx, -hy, hz], [-hx, -hy, hz], sx, sz],
      ]) {
        if (skip.includes(id)) continue;
        const uw = uv ? w / uv : 1, uh = uv ? h / uv : 1;
        quad(name, [at(...a), at(...b), at(...cc), at(...d)], [n[0] * c + n[2] * sn, n[1], -n[0] * sn + n[2] * c],
          [[0, 0], [uw, 0], [uw, uh], [0, uh]], tint, base);
      }
    }
    // Any three.js geometry, lit per vertex into a stream.
    function solid(name, geometry, matrix, color, base = 0, repeat = [1, 1]) {
      const g = geometry.index ? geometry.toNonIndexed() : geometry;
      g.applyMatrix4(matrix);
      const p = g.attributes.position, n = g.attributes.normal, u = g.attributes.uv, tint = color.isColor ? color : lin(color), s = stream(name);
      for (let i = 0; i < p.count; i++) {
        const l = light(p.getX(i), p.getY(i), p.getZ(i), Math.round(n.getX(i) * 2) / 2, Math.round(n.getY(i) * 2) / 2, Math.round(n.getZ(i) * 2) / 2, base);
        vert(s, [p.getX(i), p.getY(i), p.getZ(i)], [u.getX(i) * repeat[0], u.getY(i) * repeat[1]], [l[0] * tint.r, l[1] * tint.g, l[2] * tint.b]);
      }
      g.dispose(); geometry.dispose();
    }
    const at = (x, y, z, rx = 0, ry = 0, rz = 0) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(1, 1, 1));

    // ---------------- floors
    const floorUv2 = (x, z) => [(x - X0) / W, 1 - (z - Z0) / D];
    for (let iz = 0; iz < D; iz++) for (let ix = 0; ix < W; ix++) {
      const r = Map3.cellAt(ix, iz);
      if (!r) continue;
      const x0 = X0 + ix, z0 = Z0 + iz;
      const pts = [[x0, z0 + 1], [x0 + 1, z0 + 1], [x0 + 1, z0], [x0, z0]].map(([x, z]) => [x, Map3.slopeY(r, x, z), z]);
      const tone = r.id === 'A_SITE' ? '#fff0d0' : r.id === 'B_SITE' ? '#f6ddc4' : r.id.startsWith('CT') ? '#e9e2da' : r.id.startsWith('T_') ? '#f3d9b8' : '#f4e4c6';
      const s = stream('floor'), c = lin(tone), jitter = .93 + (hash(ix >> 1, iz >> 1) % 9) / 100;
      for (const i of [0, 1, 2, 0, 2, 3]) vert(s, pts[i], [pts[i][0] / 5, -pts[i][2] / 5], [c.r * jitter, c.g * jitter, c.b * jitter], floorUv2(pts[i][0], pts[i][2]));
    }

    // ---------------- walls, cornices, roofs and the dressing on them
    const TINTS = [Art.PALETTE.plaster, Art.PALETTE.plaster2, Art.PALETTE.plaster3, Art.PALETTE.plaster, '#dfa876', '#f1dfc0'].map(lin);
    const stoneTint = lin('#e2c9a2'), teal = lin(Art.PALETTE.teal), cream = lin(Art.PALETTE.cream), timber = lin(Art.PALETTE.timber),
      terracotta = lin(Art.PALETTE.terracotta), glass = lin('#33445c'), iron = lin('#4a3a34'), leaf = lin('#5f8a4a');
    yield [.45, '烘焙墙面光影'];
    let built = 0;
    for (const e of edges()) {
      built++;
      if (spent()) { yield [.45 + .35 * built / edges().length, '烘焙墙面光影']; mark = clock(); }
      const { ax, az, bx, bz, nx, nz, low, high } = e;
      const half = e.mx < 0 ? 'W' : 'E', base = (low[0] + low[1]) / 2;
      const tint = e.building ? TINTS[hash(Math.floor((e.mx - nx * .5) / 7), Math.floor((e.mz - nz * .5) / 7)) % TINTS.length] : stoneTint;
      const along = Math.abs(nz) ? (p, q) => p * nz : (p, q) => -q * nx;
      for (const [u0, u1] of [[0, .5], [.5, 1]]) {
        const x0 = lerp(ax, bx, u0), z0 = lerp(az, bz, u0), x1 = lerp(ax, bx, u1), z1 = lerp(az, bz, u1);
        const l0 = lerp(low[0], low[1], u0), l1 = lerp(low[0], low[1], u1), h0 = lerp(high[0], high[1], u0), h1 = lerp(high[0], high[1], u1);
        const cuts = [0];
        for (const step of [.35, .9, 1.6, 2.6, 3.8, 5.2, 6.8]) if (step < Math.max(h0 - l0, h1 - l1) - .15) cuts.push(step);
        cuts.push(99);
        for (let k = 0; k + 1 < cuts.length; k++) {
          const y00 = Math.min(l0 + cuts[k], h0), y10 = Math.min(l1 + cuts[k], h1), y01 = Math.min(l0 + cuts[k + 1], h0), y11 = Math.min(l1 + cuts[k + 1], h1);
          const plinth = cuts[k] < .9 || !e.building, name = (plinth ? 'stone' : 'plaster') + half, scale = plinth ? 3 : 5;
          const u = (x, z) => along(x, z) / scale;
          quad(name, [[x0, y00, z0], [x1, y10, z1], [x1, y11, z1], [x0, y01, z0]], [nx, 0, nz],
            [[u(x0, z0), y00 / scale], [u(x1, z1), y10 / scale], [u(x1, z1), y11 / scale], [u(x0, z0), y01 / scale]],
            plinth && e.building ? stoneTint : tint, base);
        }
      }
      if (!e.building) continue;
      const height = high[0] - base, yaw = Math.atan2(nx, nz), h = hash(Math.round(e.mx * 2), Math.round(e.mz * 2), nx * 2 + nz);
      const out = d => [e.mx + nx * d, e.mz + nz * d];
      const piece = (name, d, y, w, hh, dd, color, side = 0, extra) => {
        const [x, z] = out(d);
        box(name, x + nz * side, y, z - nx * side, w, hh, dd, color, { yaw, base, ...extra });
      };
      // Cornice and a slim band where the plinth meets the plaster.
      if (height > 3) piece('flat' + half, .08, high[0] - .12, 1.02, .24, .2, cream, 0, { skip: 'nb' });
      piece('flat' + half, .02, base + .93, 1.02, .09, .08, stoneTint, 0, { skip: 'nbew' });
      if (height < 4.4) continue;
      const kind = h % 19;
      if (kind === 0 || kind === 1) {                              // shuttered window
        const y = base + (height > 6 && kind ? 4.3 : 2.75);
        piece('flat' + half, .04, y, .86, 1.16, .08, cream, 0, { skip: 'n' });
        piece('flat' + half, .085, y, .66, .96, .02, glass, 0, { skip: 'n' });
        for (const side of [-1, 1]) {
          piece('flat' + half, .07, y, .3, 1.04, .05, teal, side * .6, { skip: 'n' });
          for (let j = -2; j <= 2; j++) piece('flat' + half, .1, y + j * .18, .24, .03, .02, cream, side * .6, { skip: 'nb' });
        }
        piece('flat' + half, .1, y - .66, 1.0, .1, .22, stoneTint, 0, { skip: 'n' });
        piece('flat' + half, .09, y, .035, .96, .02, cream, 0, { skip: 'n' });
        if (h % 3 === 0) { piece('flat' + half, .13, y - .52, .7, .16, .14, terracotta); piece('flat' + half, .13, y - .4, .62, .12, .12, leaf); }
      } else if (kind === 2 && h % 2) {                            // plank door
        piece('planks', .04, base + 1.08, .96, 2.16, .08, cream, 0, { skip: 'nb' });
        piece('flat' + half, .09, base + 2.26, 1.24, .2, .18, stoneTint);
        for (const side of [-.56, .56]) piece('flat' + half, .05, base + 1.08, .14, 2.18, .12, stoneTint, side, { skip: 'n' });
        piece('flat' + half, .11, base + 1.0, .07, .07, .05, iron, .28);
      } else if (kind === 3 && h % 2) {                            // water jar at the wall foot
        const [x, z] = out(.2);
        solid('flat' + half, new THREE.LatheGeometry([[0, 0], [.13, .02], [.19, .22], [.17, .38], [.08, .48], [.11, .55]].map(([r, y]) => new THREE.Vector2(r, y)), 10), at(x, base, z), terracotta, base);
      } else if (kind === 4 && height > 5) {                       // vigas: timber beam ends under the roof
        for (const side of [-.3, .3]) piece('flat' + half, .18, high[0] - .55, .13, .13, .4, timber, side, { skip: 'n' });
      }
    }
    for (let iz = 0; iz < D; iz++) for (let ix = 0; ix < W;) {
      if (spent()) { yield [.80, '铺设屋顶']; mark = clock(); }
      if (Map3.cellAt(ix, iz)) { ix++; continue; }
      const h = Map3.heightAt(ix, iz);
      let n = 1;
      while (ix + n < W && !Map3.cellAt(ix + n, iz) && Map3.heightAt(ix + n, iz) === h) n++;

      const x0 = X0 + ix, x1 = x0 + n, z0 = Z0 + iz, z1 = z0 + 1;
      // The catwalk parapet is low enough to look down on, so its cap is sandstone like its sides.
      if (h === 2.5) quad('stoneW', [[x0, h, z1], [x1, h, z1], [x1, h, z0], [x0, h, z0]], [0, 1, 0],
        [[x0 / 3, -z1 / 3], [x1 / 3, -z1 / 3], [x1 / 3, -z0 / 3], [x0 / 3, -z0 / 3]], stoneTint, h);
      else quad('flatW', [[x0, h, z1], [x1, h, z1], [x1, h, z0], [x0, h, z0]], [0, 1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]], lin('#c9a07a'), h);
      // Skins where neighbouring roofs step down, so no gaps show from the catwalk.
      if (iz + 1 < D && !Map3.cellAt(ix, iz + 1) && Map3.heightAt(ix, iz + 1) < h) {
        const low = Map3.heightAt(ix, iz + 1);
        quad('flatW', [[x0, low, z1], [x1, low, z1], [x1, h, z1], [x0, h, z1]], [0, 0, 1], [[0, 0], [1, 0], [1, 1], [0, 1]], TINTS[1], low);
      }
      ix += n;
    }
    // Tunnel ceilings and their beams.
    for (const r of Map3.FLOORS) if (r.roof) {
      quad('stoneW', [[r.x0, r.roof, r.z0], [r.x1, r.roof, r.z0], [r.x1, r.roof, r.z1], [r.x0, r.roof, r.z1]], [0, -1, 0],
        [[0, 0], [(r.x1 - r.x0) / 3, 0], [(r.x1 - r.x0) / 3, (r.z1 - r.z0) / 3], [0, (r.z1 - r.z0) / 3]], lin('#b89a7c'), 0);
      const long = r.x1 - r.x0 > r.z1 - r.z0;
      for (let v = (long ? r.x0 : r.z0) + 1; v < (long ? r.x1 : r.z1); v += 2.4) {
        if (long) box('flatW', v, r.roof - .1, (r.z0 + r.z1) / 2, .22, .2, r.z1 - r.z0, timber);
        else box('flatW', (r.x0 + r.x1) / 2, r.roof - .1, v, r.x1 - r.x0, .2, .22, timber);
      }
    }

    yield [.82, '搭建掩体与地标'];
    // ---------------- cover: crates, the mid doors and the screens
    for (const s of Map3.solids) {
      if (spent()) { yield [.83, '搭建掩体']; mark = clock(); }
      const sx = s.x1 - s.x0, sz = s.z1 - s.z0, cx = (s.x0 + s.x1) / 2, cz = (s.z0 + s.z1) / 2, hh = s.y1 - s.y0;
      if (s.kind === 'crate') {
        for (let y = s.y0, i = 0; y < s.y1 - .1; y += 1.25, i++) {
          const size = Math.min(1.25, s.y1 - y);
          box('planks', cx, y + size / 2, cz, sx - .02, size - .02, sz - .02, i % 2 ? '#e8cfa4' : '#fbe7c2', { base: s.y0 });
          for (const dx of [-1, 1]) for (const dz of [-1, 1]) box('flatW', cx + dx * (sx / 2 - .06), y + size / 2, cz + dz * (sz / 2 - .06), .14, size, .14, '#6d4a2c', { base: s.y0 });
        }
      } else if (s.kind === 'door') {
        // Drawn as deep as it collides; the 2 cm reveal keeps the planks off the stone jambs' faces.
        box('planks', cx, s.y0 + hh / 2, cz, sx, hh, sz - .04, '#e2c293', { base: s.y0, uv: 1.4 });
        for (const y of [.5, 2, 3.5]) for (const d of [-1, 1]) box('flatW', cx, s.y0 + y, cz + d * (sz / 2 - .005), sx - .08, .14, .05, '#4a3a34');
        for (const x of [s.x0 + .12, s.x1 - .12]) box('stoneW', x, s.y0 + hh / 2, cz, .26, hh, sz, '#e2c9a2', { uv: 3 });
      } else {
        box('stoneW', cx, s.y0 + hh / 2, cz, sx, hh, sz, '#eed6ac', { base: s.y0, uv: 3, skip: 'b' });
        box('stoneW', cx, s.y1 + .08, cz, sx + .18, .16, sz + .18, '#d98a63', { base: s.y0, uv: 1.5 });
      }
    }

    // A straight timber from point to point.
    function beam(a, b, thick, color, base) {
      const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]), length = d.length();
      const m = new THREE.Matrix4().compose(new THREE.Vector3((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2),
        new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), d.normalize()), new THREE.Vector3(1, 1, 1));
      solid('flatE', new THREE.BoxGeometry(thick, thick, length), m, color, base);
    }
    // The lowest roof along a wall line.
    function wallTop(from, to) {
      let low = 99;
      for (let i = 0; i <= 8; i++) {
        const x = lerp(from[0], to[0], i / 8), z = lerp(from[1], to[1], i / 8);
        const ix = Math.floor(x - X0), iz = Math.floor(z - Z0);
        if (ix >= 0 && iz >= 0 && ix < W && iz < D && !Map3.cellAt(ix, iz)) low = Math.min(low, Map3.heightAt(ix, iz));
      }
      return low;
    }

    // ---------------- landmark A: the teal dome
    const dome = { x: 19, z: -27, y: 7.4, r: 4.6 };
    solid('plasterE', new THREE.CylinderGeometry(dome.r, dome.r + .25, 3.4, 24, 2, true), at(dome.x, dome.y - .4, dome.z), '#f4e4c4', 4, [6, .8]);
    solid('flatE', new THREE.TorusGeometry(dome.r + .06, .2, 6, 32), at(dome.x, dome.y + 1.3, dome.z, Math.PI / 2), cream, 4);
    solid('tile', new THREE.SphereGeometry(dome.r, 28, 12, 0, Math.PI * 2, 0, Math.PI / 2), at(dome.x, dome.y + 1.3, dome.z), '#ffffff', 4, [9, 4]);
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4;
      box('flatE', dome.x + Math.cos(a) * (dome.r + .06), dome.y - .3, dome.z + Math.sin(a) * (dome.r + .06), .7, 1.5, .14, '#2f7f86', { yaw: -a + Math.PI / 2 });
    }
    solid('flatE', new THREE.CylinderGeometry(.06, .5, 1.8, 10), at(dome.x, dome.y + 1.3 + dome.r + .8, dome.z), '#e8b64c', 4);
    solid('flatE', new THREE.SphereGeometry(.34, 12, 8), at(dome.x, dome.y + 1.3 + dome.r + .45, dome.z), '#e8b64c', 4);
    // White awnings with scalloped edges and wall braces.
    for (const a of AWNINGS) {
      if (spent()) { yield [.85, '挂起布棚']; mark = clock(); }
      const floor = Map3.floorY((a.x0 + a.x1) / 2, (a.z0 + a.z1) / 2) ?? 0, drop = .55;
      // The cloth never hangs above the wall that holds it.
      const [from, to] = a.side === 'n' ? [[a.x0, a.z0 - .5], [a.x1, a.z0 - .5]]
        : a.side === 'e' ? [[a.x1 + .5, a.z0], [a.x1 + .5, a.z1]] : [[a.x0 - .5, a.z0], [a.x0 - .5, a.z1]];
      const top = Math.min(floor + a.y, wallTop(from, to) - .15);
      const n = a.side === 'n' ? [[a.x0, top, a.z0], [a.x1, top, a.z0], [a.x1, top - drop, a.z1], [a.x0, top - drop, a.z1]]
        : a.side === 'e' ? [[a.x1, top, a.z0], [a.x1, top, a.z1], [a.x0, top - drop, a.z1], [a.x0, top - drop, a.z0]]
          : [[a.x0, top, a.z1], [a.x0, top, a.z0], [a.x1, top - drop, a.z0], [a.x1, top - drop, a.z1]];
      const len = a.side === 'n' ? a.x1 - a.x0 : a.z1 - a.z0;
      quad('cloth', n, [0, 1, 0], [[0, 0], [len / 1.3, 0], [len / 1.3, 1], [0, 1]], lin('#fff8ea'), top);
      const [p, q] = [n[3], n[2]];
      for (let i = 0; i < len * 2; i++) {
        const u = (i + .5) / Math.ceil(len * 2);
        box('cloth', lerp(p[0], q[0], u), top - drop - .14, lerp(p[2], q[2], u), a.side === 'n' ? .4 : .04, .28, a.side === 'n' ? .04 : .4, i % 2 ? '#fff6e2' : '#f3e2c0');
      }
      // Poles: each starts on the wall below a cloth corner and ends exactly under the matching outer corner.
      beam([n[0][0], n[0][1] - .02, n[0][2]], [n[1][0], n[1][1] - .02, n[1][2]], .07, timber, floor);   // wall rail
      beam([p[0], p[1] - .02, p[2]], [q[0], q[1] - .02, q[2]], .06, timber, floor);                      // front rod
      for (const [wall, outer] of [[n[0], n[3]], [n[1], n[2]]]) {
        const foot = [wall[0], wall[1] - 1.25, wall[2]];
        beam(foot, [outer[0], outer[1] - .03, outer[2]], .065, timber, floor);
        beam(foot, [wall[0], wall[1], wall[2]], .065, timber, floor);
      }
    }
    if (spent()) { yield [.86, '搭建地标']; mark = clock(); }
    // ---------------- landmark B: the red-brick kiln and its stack
    solid('brick', new THREE.LatheGeometry([[5, 0], [5.1, 3], [4.7, 5.4], [3.7, 7.2], [2.2, 8.5], [.9, 9], [.9, 9.5]].map(([r, y]) => new THREE.Vector2(r, y)), 24), at(-43, 3.4, -5), '#ffffff', 3, [8, 4]);
    for (const [y, r] of [[8.8, 4.75], [11.9, 2.3]]) solid('flatW', new THREE.TorusGeometry(r, .17, 6, 30), at(-43, y, -5, Math.PI / 2), '#e8c9a0', 3);
    solid('brick', new THREE.CylinderGeometry(.85, 1.3, 17, 16, 6), at(-41.5, 10.5, -14), '#ffffff', 3, [4, 8]);
    for (const [y, r] of [[13, 1.15], [18.4, 1.02], [19.2, 1.0]]) solid('flatW', new THREE.TorusGeometry(r, .14, 6, 22), at(-41.5, y, -14, Math.PI / 2), '#e8c9a0', 3);
    if (spent()) { yield [.87, '搭建地标']; mark = clock(); }
    // ---------------- mid: the blue arch
    {
      const shape = new THREE.Shape();
      shape.moveTo(-5.2, 2.6); shape.lineTo(-4, 2.6); shape.absarc(0, 2.6, 4, Math.PI, 0, true); shape.lineTo(5.2, 2.6);
      shape.lineTo(5.2, 7.6); shape.lineTo(-5.2, 7.6);
      const g = new THREE.ExtrudeGeometry(shape, { depth: 1.1, bevelEnabled: true, bevelSize: .08, bevelThickness: .08, bevelSegments: 1, curveSegments: 20 });
      solid('plasterW', g, at(0, 0, 13.45), Art.PALETTE.blue, 0, [.2, .2]);
      for (let i = 0; i <= 16; i++) {
        const a = Math.PI * i / 16;
        for (const z of [13.32, 14.68]) box('flatW', Math.cos(a) * 4.2, 2.6 + Math.sin(a) * 4.2, z, .42, .3, .12, i % 2 ? Art.PALETTE.cream : '#2f7f86', { yaw: 0 });
      }
      box('flatW', 0, 7.72, 14, 10.8, .28, 1.5, Art.PALETTE.cream);
    }
    // Arch mouths of the connector and the tunnel exit.
    // `inward` points from the mouth into the passage: the posts sit inside the wall corners, 3 cm proud.
    for (const [x, z, w, alongZ, y, inward] of [[-4, -5, 4, true, 3.4, -1], [-16, -5, 4, true, 3.4, 1], [-24.5, 4, 5, false, 3.2, 1], [-31.5, 28, 5, false, 3.2, -1]]) {
      box('flatW', x, y + .25, z, alongZ ? .7 : w + .5, .5, alongZ ? w + .5 : .7, Art.PALETTE.cream);
      const deep = inward * .18, side = w / 2 + .18;
      for (const s of [-1, 1]) box('stoneW', x + (alongZ ? deep : s * side), y / 2, z + (alongZ ? s * side : deep), .42, y, .42, '#e2c9a2', { uv: 3 });
    }
    if (spent()) { yield [.88, '搭建钟楼']; mark = clock(); }
    // ---------------- the broken clock tower above CT
    {
      const x = 0, z = -40;
      box('plasterW', x, 8, z, 4.6, 16, 4.6, '#efdcb8', { uv: 5, base: 0 });
      for (const y of [8.6, 12.2, 15.9]) box('flatW', x, y, z, 5.1, .34, 5.1, Art.PALETTE.cream);
      for (const s of [-1.2, 1.2]) box('flatW', x + s, 10.4, z + 2.32, .8, 1.7, .08, '#33445c');
      for (const [dx, dz, hh, tilt] of [[-1.8, 1.8, 2.6, .05], [1.8, 1.8, 1.2, -.12], [-1.8, -1.8, 1.8, .1], [1.8, -1.8, 3.4, 0], [0, -1.9, 2.1, -.05]]) {
        box('stoneW', x + dx, 16 + hh / 2, z + dz, .9, hh, .9, '#e2c9a2', { yaw: tilt * 3, uv: 3 });
      }
      box('flatW', x + .9, 18.4, z - 1, .3, .3, 3.6, Art.PALETTE.timber, { yaw: .5 });
    }
    // Laundry lines, each tied wall to wall: [axis, from, to, at, height].
    for (const [axis, a0, a1, at0, want] of [['x', 28, 36, 22, 5], ['z', 28, 34, -20, 4.6], ['x', -6, 6, -16, 5.4], ['x', 18, 38, -3, 7.4]]) {
      const x = axis === 'x', end = (v, out) => x ? [v + out, at0] : [at0, v + out];
      const y = Math.min(want, wallTop(end(a0, -.5), end(a0, -.5)) - .2, wallTop(end(a1, .5), end(a1, .5)) - .2);
      const mid = (a0 + a1) / 2, len = a1 - a0;
      box('flatE', x ? mid : at0, y, x ? at0 : mid, x ? len : .03, .03, x ? .03 : len, iron);
      for (let v = a0 + .9, i = 0; v < a1 - .6; v += 1.5, i++) {
        box('cloth', x ? v : at0, y - .42 - (i % 2) * .08, x ? at0 : v, x ? .8 : .03, .78, x ? .03 : .8, ['#f7ebd0', '#e08a5c', '#63a8ae', '#e8c15a'][i % 4]);
      }
    }

    if (spent()) { yield [.89, '张贴路标']; mark = clock(); }
    // ---------------- decals
    const decal = (name, x, y, z, nx, nz, size, turn = 0, stretch = 1) => {
      const [u0, v0, u1, v1] = Art.rect(name), rx = nz, rz = -nx, c = Math.cos(turn), s = Math.sin(turn), h = size / 2;
      const p = (a, b) => { const u = a * c - b * s, v = a * s + b * c; return [x + nx * .14 + rx * u * stretch, y + v, z + nz * .14 + rz * u * stretch]; };
      quad('decals', [p(-h, -h), p(h, -h), p(h, h), p(-h, h)], [nx, 0, nz], [[u0, v0], [u1, v0], [u1, v1], [u0, v1]], lin('#ffffff'), y - 1.5);
    };
    decal('A', 33.8, 3.0, -20, 0, 1, 3); decal('B', -38, 2.0, -10.5, 1, 0, 3); decal('A', 36, 2.6, 12, -1, 0, 3); decal('B', -34, 1.9, 20, 1, 0, 2.4);
    decal('arrow', 8.4, 1.8, 27, 0, 1, 2); decal('A', 6.4, 1.9, 27, 0, 1, 1.4);
    decal('arrow', -8.4, 1.8, 27, 0, 1, 2, Math.PI); decal('B', -6.4, 1.9, 27, 0, 1, 1.4);
    decal('arrow', -4, 1.8, -1.5, 1, 0, 1.6); decal('B', -4, 1.9, .2, 1, 0, 1.2);
    decal('arrow', 36, 1.6, 30, -1, 0, 1.6, Math.PI / 2); decal('arrow', -30, 1.7, -28, 0, -1, 1.6);
    for (const [x, y, z, nx, nz] of [[12, 1.7, -28, 0, -1], [4, 1.8, 2, -1, 0], [28, 1.7, 14, 1, 0], [-22, 1.7, 7, -1, 0], [-6, 1.8, -18, 1, 0]]) decal('poster', x, y, z, nx, nz, 1.3);
    decal('star', 0, 2.0, -36, 0, 1, 2.2);
    decal('clock', 0, 13.9, -37.7, 0, 1, 3.2);
    decal('target', 0, Range.SPRAY_WALL.aimY, Range.SPRAY_WALL.z, 0, 1, 1.3);
    for (const x of [-2.7, 2.7]) decal('target', x, 1.6, 27, 0, 1, .6);

    yield [.90, '合并网格'];
    // ---------------- streams to meshes
    const mats = {
      floor: new THREE.MeshBasicMaterial({ map: tex.stone, vertexColors: true, lightMap: tex.shade, lightMapIntensity: Math.PI * 1.12 }),
      plaster: new THREE.MeshBasicMaterial({ map: tex.plaster, vertexColors: true, side: THREE.DoubleSide }),
      stone: new THREE.MeshBasicMaterial({ map: tex.stone, vertexColors: true, side: THREE.DoubleSide }),
      flat: new THREE.MeshBasicMaterial({ vertexColors: true }),
      planks: new THREE.MeshBasicMaterial({ map: tex.planks, vertexColors: true }),
      tile: new THREE.MeshBasicMaterial({ map: tex.tile, vertexColors: true }),
      brick: new THREE.MeshBasicMaterial({ map: tex.brick, vertexColors: true }),
      cloth: new THREE.MeshBasicMaterial({ map: tex.cloth, vertexColors: true, side: THREE.DoubleSide }),
      decals: new THREE.MeshBasicMaterial({ map: tex.atlas, vertexColors: true, transparent: true, depthWrite: false,
        polygonOffset: true, polygonOffsetFactor: -2 }),
    };
    const statics = new THREE.Group();
    for (const [name, s] of streams) {
      if (spent()) { yield [.91, '合并网格']; mark = clock(); }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(s.p, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(s.u, 2));
      g.setAttribute('color', new THREE.Float32BufferAttribute(s.c, 3));
      if (s.u2.length) g.setAttribute('uv2', new THREE.Float32BufferAttribute(s.u2, 2));
      g.computeBoundingSphere();
      const mesh = new THREE.Mesh(g, mats[name.replace(/[EW]$/, '')]);
      mesh.name = name; mesh.matrixAutoUpdate = false;
      statics.add(mesh);
    }
    scene.add(statics);

    if (spent()) { yield [.92, '布置天空']; mark = clock(); }
    // ---------------- sky, skyline, shafts, motes, kiln smoke
    {
      const g = new THREE.SphereGeometry(180, 24, 14), p = g.attributes.position, c = new Float32Array(p.count * 3);
      const top = lin('#4f95cc'), mid = lin('#9fcbe0'), low = lin('#f3d9a8');
      for (let i = 0; i < p.count; i++) {
        const y = clamp(p.getY(i) / 180, 0, 1), k = y < .18 ? low.clone().lerp(mid, y / .18) : mid.clone().lerp(top, clamp((y - .18) / .6, 0, 1));
        const d = (p.getX(i) * SUN[0] + p.getY(i) * SUN[1] + p.getZ(i) * SUN[2]) / 180;
        if (d > .9) k.lerp(lin('#fff2c4'), Math.pow((d - .9) / .1, 3));
        c.set([k.r, k.g, k.b], i * 3);
      }
      g.setAttribute('color', new THREE.BufferAttribute(c, 3));
      const sky = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false, toneMapped: false }));
      sky.name = 'sky'; sky.renderOrder = -1;
      scene.add(sky);
      const rnd = Art.seeded(97), parts = [], unit = new THREE.BoxGeometry(1, 1, 1), cap = new THREE.SphereGeometry(.5, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2);
      for (let i = 0; i < 56; i++) {
        const a = i / 56 * Math.PI * 2 + rnd() * .08, r = 66 + rnd() * 30, h = 7 + rnd() * 15, w = 6 + rnd() * 9;
        const tone = ['#caa580', '#b98f72', '#d8b98e', '#a9847c'][i % 4];
        parts.push({ geometry: unit, matrix: new THREE.Matrix4().compose(new THREE.Vector3(Math.cos(a) * r, h / 2 - 1, Math.sin(a) * r), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -a), new THREE.Vector3(w, h, w)), color: lin(tone) });
        if (i % 5 === 0) parts.push({ geometry: cap, matrix: new THREE.Matrix4().makeScale(w * .9, w * .9, w * .9).setPosition(Math.cos(a) * r, h - 1, Math.sin(a) * r), color: lin('#5f9a9c') });
        if (i % 7 === 3) parts.push({ geometry: unit, matrix: new THREE.Matrix4().makeScale(1.4, h + 9, 1.4).setPosition(Math.cos(a) * (r - 3), (h + 9) / 2 - 1, Math.sin(a) * (r - 3)), color: lin('#c09a7a') });
      }
      const far = new THREE.Mesh(Art.mergeGeometries(THREE, parts), new THREE.MeshBasicMaterial({ vertexColors: true }));
      far.name = 'skyline';
      scene.add(far);
      unit.dispose(); cap.dispose();
    }
    if (spent()) { yield [.93, '布置天空']; mark = clock(); }
    const additive = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending };
    const SHAFTS = [[-31.5, 27.4, 3.1], [-24.5, 4.8, 3.1], [-28.5, 11.5, 3.2], [-6, -5, 3.3], [21.5, -18.6, 4.6], [33.5, -18.6, 4.8], [-1.6, 12.4, 5]];
    const motes = [];
    {
      const parts = [], plane = new THREE.PlaneGeometry(1, 1), rnd = Art.seeded(131);
      const warm = lin('#ffd9a0'), dim = lin('#000000');
      for (const [x, z, h] of SHAFTS) {
        const floor = Map3.floorY(x, z) ?? 0;
        for (const turn of [0, 1.1]) {
          const g = plane.clone(), p = g.attributes.position, c = [];
          for (let i = 0; i < p.count; i++) { const k = p.getY(i) > 0 ? warm : dim; c.push(k.r, k.g, k.b); }
          g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
          parts.push({ geometry: g, matrix: new THREE.Matrix4().compose(new THREE.Vector3(x, floor + h / 2, z),
            new THREE.Quaternion().setFromEuler(new THREE.Euler(.24, turn, -.3)), new THREE.Vector3(.9, h * 1.08, 1)) });
        }
        for (let i = 0; i < 36; i++) motes.push(x + (rnd() - .5) * 1.5, floor + rnd() * h, z + (rnd() - .5) * 1.5);
      }
      const shafts = new THREE.Mesh(Art.mergeGeometries(THREE, parts), new THREE.MeshBasicMaterial({ vertexColors: true, opacity: .13, side: THREE.DoubleSide, ...additive }));
      shafts.name = 'shafts';
      scene.add(shafts);
      plane.dispose();
    }
    const points = (positions, size, color, opacity, extra) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      return new THREE.Points(g, new THREE.PointsMaterial({ size, color: lin(color), transparent: true, opacity, depthWrite: false, ...extra }));
    };
    const dust = points(motes, .035, '#ffe6b0', .7, { blending: THREE.AdditiveBlending });
    dust.name = 'motes';
    scene.add(dust);
    const puffs = [];
    for (let i = 0; i < 9; i++) puffs.push(Math.sin(i * 1.7) * .6 + i * .45, i * 1.05, Math.cos(i * 2.3) * .6 - i * .2);
    const smoke = points(puffs, 3.4, '#f1e3cc', .55);
    // Points sample the whole texture, so the puff is its own small canvas.
    smoke.material.map = Art.texture(THREE, Art.canvas(64, 64, g => {
      const grad = g.createRadialGradient(32, 32, 0, 32, 32, 31);
      grad.addColorStop(0, 'rgba(255,255,255,.9)'); grad.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
    }), false);
    smoke.position.set(-41.5, 19.8, -14); smoke.name = 'smoke';
    scene.add(smoke);

    // ---------------- station rings and signs on the ground
    {
      const ring = new THREE.RingGeometry(.86, 1.02, 40), parts = [];
      for (const s of Object.values(Range.STATIONS)) if (s.id !== 'free' && s.id !== 'aim') {
        parts.push({ geometry: ring, matrix: at(s.x, (Map3.floorY(s.x, s.z) ?? 0) + .02, s.z, -Math.PI / 2), color: lin(s.id === 'stop' ? '#2fb8c4' : '#e8603c') });
      }
      const rings = new THREE.Mesh(Art.mergeGeometries(THREE, parts), new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: .8, depthWrite: false }));
      rings.name = 'rings';
      scene.add(rings);
      ring.dispose();
    }

    // ---------------- range dummies: two instanced draws, lit by their own lamps
    const sun = new THREE.DirectionalLight(0xffdcae, 1.0);
    sun.position.set(SUN[0] * 20, SUN[1] * 20, SUN[2] * 20);
    scene.add(new THREE.HemisphereLight(0xcfd8ff, 0x9a6a4a, .85), sun);
    const ball = new THREE.SphereGeometry(1, 16, 12), cube = new THREE.BoxGeometry(1, 1, 1), tube = new THREE.CylinderGeometry(1, 1, 1, 10);
    const part = (geometry, x, y, z, sx, sy, sz, color, rz = 0) => ({ geometry, color: lin(color),
      matrix: new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, rz)), new THREE.Vector3(sx, sy, sz)) });
    const body = Art.mergeGeometries(THREE, [
      part(tube, -.11, .46, 0, .085, .9, .085, '#7b5a44'), part(tube, .11, .46, 0, .085, .9, .085, '#7b5a44'),
      part(cube, -.11, .05, -.04, .16, .1, .28, '#3d2c24'), part(cube, .11, .05, -.04, .16, .1, .28, '#3d2c24'),
      part(cube, 0, .98, 0, .38, .14, .25, '#5a3a2a'), part(cube, 0, 1.2, 0, .40, .34, .26, '#c9a06c'),
      part(cube, 0, 1.4, 0, .46, .24, .28, '#c9a06c'), part(cube, 0, 1.33, -.15, .3, .22, .06, '#8a3f30'),
      part(tube, -.3, 1.22, 0, .065, .52, .065, '#c9a06c', -.14), part(tube, .3, 1.22, 0, .065, .52, .065, '#c9a06c', .14),
      part(ball, -.34, .94, 0, .065, .075, .065, '#3d2c24'), part(ball, .34, .94, 0, .065, .075, .065, '#3d2c24'),
      part(tube, 0, 1.53, 0, .06, .08, .06, '#d8a982'),
    ]);
    const head = Art.mergeGeometries(THREE, [
      part(ball, 0, 0, 0, .135, .155, .14, '#e2b48c'), part(ball, 0, .06, .01, .165, .12, .17, '#8a4a34'),
      part(cube, 0, .045, -.14, .26, .035, .06, '#5a2f22'), part(cube, -.048, -.005, -.135, .035, .025, .012, '#2b1d18'),
      part(cube, .048, -.005, -.135, .035, .025, .012, '#2b1d18'), part(cube, 0, -.085, -.11, .17, .07, .06, '#a5442f'),
    ]);
    ball.dispose(); cube.dispose(); tube.dispose();
    const skin = new THREE.MeshLambertMaterial({ vertexColors: true });
    const bodies = new THREE.InstancedMesh(body, skin, 10), heads = new THREE.InstancedMesh(head, skin, 10);
    bodies.name = 'bodies'; heads.name = 'heads';
    bodies.frustumCulled = heads.frustumCulled = false;
    bodies.count = heads.count = 0;
    scene.add(bodies, heads);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1),
      axis = new THREE.Vector3(0, 1, 0);
    function update(t, targets) {
      dust.position.set(Math.sin(t * .21) * .12, Math.sin(t * .33) * .18, Math.cos(t * .17) * .12);
      smoke.position.y = 19.8 + (t * .35) % 1.05;
      smoke.position.x = -41.5 + Math.sin(t * .4) * .2;
      let b = 0, h = 0;
      for (let i = 0; i < targets.length && i < 10; i++) {
        const d = targets[i];
        if (!d.alive) continue;
        q.setFromAxisAngle(axis, d.yaw || 0);
        if (!d.headOnly) bodies.setMatrixAt(b++, m.compose(v.set(d.x, d.y, d.z), q, one));
        heads.setMatrixAt(h++, m.compose(v.set(d.x, d.y + 1.66, d.z), q, one));
      }
      bodies.count = b; heads.count = h;
      bodies.instanceMatrix.needsUpdate = heads.instanceMatrix.needsUpdate = true;
    }
    yield [.95, '测量阳光与阴影'];
    // 1 m grid: does the sun reach chest height here? Characters darken in shade.
    const sunGrid = new Uint8Array(W * D);
    for (let iz = 0; iz < D; iz++) for (let ix = 0; ix < W; ix++) {
      if (spent()) { yield [.96, '测量阳光与阴影']; mark = clock(); }
      const r = Map3.cellAt(ix, iz);
      if (!r) continue;
      const x = X0 + ix + .5, z = Z0 + iz + .5;
      sunGrid[iz * W + ix] = Map3.raycast(x, Map3.slopeY(r, x, z) + 1.1, z, SUN[0], SUN[1], SUN[2], 40) ? 0 : 1;
    }
    const cellSun = (ix, iz) => ix < 0 || iz < 0 || ix >= W || iz >= D ? 0 : sunGrid[iz * W + ix];
    // 0 (shade) .. 1 (sun), blended between cell centres.
    function sunAt(x, z) {
      const fx = x - X0 - .5, fz = z - Z0 - .5, ix = Math.floor(fx), iz = Math.floor(fz), u = fx - ix, v = fz - iz;
      return lerp(lerp(cellSun(ix, iz), cellSun(ix + 1, iz), u), lerp(cellSun(ix, iz + 1), cellSun(ix + 1, iz + 1), u), v);
    }
    lightCache.clear();
    return { scene, update, textures: tex, sunAt };
  }
  function build(THREE) {
    const run = stages(THREE);
    for (;;) {
      const next = run.next();
      if (next.done) return next.value;
    }
  }

  globalThis.ArenaScene = Object.freeze({ build, stages, edges, AWNINGS, throwOf });
})();
