/* 「砂城」: one data source for collision, hitscan, render, bake and paths. Metres; x east+,
   z south+ (T spawns south, CT north). Everything outside the floor rects is solid building. No DOM. */
(() => {
  'use strict';
  const X0 = -42, X1 = 42, Z0 = -36, Z1 = 36, W = X1 - X0, D = Z1 - Z0;
  // id, x0, x1, z0, z1, floor y; slope: [axis, at0, y0, at1, y1]
  const R = (id, x0, x1, z0, z1, y = 0, extra) => Object.freeze({ id, x0, x1, z0, z1, y, ...extra });
  const FLOORS = Object.freeze([
    R('T_SPAWN', -12, 12, 27, 36), R('A_LOBBY', 12, 36, 28, 35),
    R('A_LONG', 28, 36, 2, 28, 0, { slope: ['z', 8, 0, 2, 1.2] }),
    R('A_SITE', 18, 38, -20, 2, 1.2), R('TOP_MID', -5, 5, 14, 27), R('MID', -4, 4, -12, 14), R('CT_MID', -6, 6, -26, -12),
    R('CAT_STAIR', 4, 9, 5, 9, 0, { slope: ['x', 4, 0, 9, 1.6] }), R('CAT', 9, 13, -10, 9, 1.6),
    R('CAT_A', 13, 18, -10, -6, 1.2, { slope: ['x', 13, 1.6, 18, 1.2] }),
    R('CT_SPAWN', -12, 12, -36, -26), R('CT_A', 12, 30, -34, -28),
    R('A_RAMP', 24, 30, -28, -20, 0, { slope: ['z', -28, 0, -20, 1.2] }),
    R('CT_B', -30, -12, -34, -28), R('B_BACK', -30, -24, -28, -20), R('B_SITE', -38, -16, -20, 4),
    R('B_CONN', -16, -4, -7, -3, 0, { roof: 3.4 }), R('B_TUN3', -27, -22, 4, 9, 0, { roof: 3.2 }),
    R('B_TUN2', -34, -22, 9, 14, 0, { roof: 3.2 }), R('B_TUN1', -34, -29, 14, 28, 0, { roof: 3.2 }),
    R('B_LOBBY', -34, -12, 28, 34), R('B_LINK', -12, -12, 28, 34),
  ].filter(r => r.x1 > r.x0));

  // Solids [x0, x1, z0, z1, height above the local floor, kind]
  const SOLIDS = Object.freeze([
    [-4, -1.3, 13.5, 14.5, 4, 'door'], [1.3, 4, 13.5, 14.5, 4, 'door'], [-3.6, 3.6, 25.5, 27, 2.7, 'screen'],
    [-4.7, 4.7, -24.5, -22.5, 2.7, 'screen'], [1.2, 3.6, -3, -.6, 1.25, 'crate'], [24, 27.2, -20.5, -19.8, 2.8, 'screen'],
    [26.5, 29, -10, -7.5, 1.25, 'crate'], [29, 31.5, -10, -7.5, 2.5, 'crate'], [21, 23, -17, -15, 1.25, 'crate'],
    [33.5, 36, -3, -.5, 1.25, 'crate'], [33.5, 36, 16, 18.5, 1.25, 'crate'], [28, 30, 8.5, 10.5, 1.25, 'crate'],
    [-30, -27.5, -9, -6.5, 1.25, 'crate'], [-27.5, -25, -9, -6.5, 2.5, 'crate'], [-36.5, -34, -17, -14.5, 1.25, 'crate'],
    [-20, -18, -2, 0, 1.25, 'crate'], [-33.5, -32, 1, 2.5, 1.25, 'crate'],
  ].map(s => Object.freeze(s)));
  const PLANT = Object.freeze({ A: [24, 33, -15, -5], B: [-32, -22, -13, -2] });
  const SPAWNS = Object.freeze({
    T: Object.freeze([0, 33.5]), CT: Object.freeze([-1.5, -33]),
    ABOUT: Object.freeze({ T: [-11, 11, 29, 34], CT: [-11, 11, -34, -29] }),
  });
  const CALLOUTS = Object.freeze([
    ['T家', 0, 32], ['中门', 0, 14], ['中路', 0, 2], ['警中', 0, -19], ['A大', 32, 18], ['A大拐角', 33, 30],
    ['A包点', 28, -9], ['小道', 11, 0], ['忍者位', 35, -18], ['B洞', -31.5, 20], ['B洞口', -24.5, 6], ['B包点', -28, -8],
    ['连接', -10, -5], ['警家', 0, -31], ['A坡', 27, -24], ['B后', -27, -24],
  ]);

  const slopeY = (r, x, z) => {
    if (!r.slope) return r.y;
    const [axis, a0, y0, a1, y1] = r.slope, t = Math.max(0, Math.min(1, ((axis === 'x' ? x : z) - a0) / (a1 - a0)));
    return y0 + (y1 - y0) * t;
  };

  // ------------------------------------------------------------ the 1 m cell grid
  const cell = new Array(W * D).fill(null);
  for (const r of FLOORS) for (let z = r.z0; z < r.z1; z++) for (let x = r.x0; x < r.x1; x++) cell[(z - Z0) * W + x - X0] = r;
  const PARAPET = [4, 9, -10, 5];                    // the catwalk looks down into mid over this low block
  // Building height of a solid cell: stable 4 m blocks of 5.4 .. 8.6 m.
  const heightAt = (ix, iz) => {
    const x = ix + X0, z = iz + Z0;
    if (x >= PARAPET[0] && x < PARAPET[1] && z >= PARAPET[2] && z < PARAPET[3]) return 2.5;
    const h = Math.imul((Math.floor(x / 7) + 31) * 73856093 ^ (Math.floor(z / 7) + 17) * 19349663, 2654435761) >>> 0;
    return 5.4 + (h % 5) * 0.8;
  };
  // Walkers cannot climb the parapet (a crouch-jump reaches 3.15 m). Bullets and sight still use 2.5 m.
  const clipAt = (ix, iz) => Math.max(3.4, heightAt(ix, iz));
  const floorCell = (x, z) => {
    const ix = Math.floor(x - X0), iz = Math.floor(z - Z0);
    return ix < 0 || iz < 0 || ix >= W || iz >= D ? null : cell[iz * W + ix];
  };
  // The floor rect under a point (edges count for either side), or null inside a building.
  function rectAt(x, z) {
    return floorCell(x, z) || floorCell(x - 1e-6, z) || floorCell(x, z - 1e-6) || floorCell(x - 1e-6, z - 1e-6);
  }
  const floorY = (x, z) => { const r = rectAt(x, z); return r ? slopeY(r, x, z) : null; };

  // Solid cells merged into boxes (greedy rectangles of equal height).
  const buildings = [];
  {
    const used = new Uint8Array(W * D);
    for (let iz = 0; iz < D; iz++) for (let ix = 0; ix < W; ix++) {
      const k = iz * W + ix;
      if (cell[k] || used[k]) continue;
      const h = heightAt(ix, iz), free = (x, z) => !cell[z * W + x] && !used[z * W + x] && heightAt(x, z) === h;
      let w = 1, d = 1;
      while (ix + w < W && free(ix + w, iz)) w++;
      grow: for (; iz + d < D; d++) for (let x = ix; x < ix + w; x++) if (!free(x, iz + d)) break grow;
      for (let z = iz; z < iz + d; z++) used.fill(1, z * W + ix, z * W + ix + w);
      buildings.push(Object.freeze({ x0: ix + X0, x1: ix + w + X0, y0: -1, y1: h, z0: iz + Z0, z1: iz + d + Z0, kind: 'building' }));
    }
  }
  // Crates, doors and screens stand on the floor below their middle.
  const solids = SOLIDS.map(([x0, x1, z0, z1, h, kind]) => {
    const base = floorY((x0 + x1) / 2, (z0 + z1) / 2) ?? 0;
    return Object.freeze({ x0, x1, z0, z1, y0: base, y1: base + h, kind });
  });
  // Raised floors, roofs and slopes, as boxes for bullets and sight.
  const ground = [{ x0: X0, x1: X1, y0: -2, y1: 0, z0: Z0, z1: Z1, kind: 'floor' }];
  for (const r of FLOORS) {
    if (r.slope) {
      const [axis] = r.slope, n = 12;
      for (let i = 0; i < n; i++) {
        const a = axis === 'x' ? { x0: r.x0 + (r.x1 - r.x0) * i / n, x1: r.x0 + (r.x1 - r.x0) * (i + 1) / n, z0: r.z0, z1: r.z1 }
          : { x0: r.x0, x1: r.x1, z0: r.z0 + (r.z1 - r.z0) * i / n, z1: r.z0 + (r.z1 - r.z0) * (i + 1) / n };
        const y = slopeY(r, (a.x0 + a.x1) / 2, (a.z0 + a.z1) / 2);
        if (y > .01) ground.push({ ...a, y0: -1, y1: y, kind: 'floor' });
      }
    } else if (r.y > 0) ground.push({ x0: r.x0, x1: r.x1, y0: -1, y1: r.y, z0: r.z0, z1: r.z1, kind: 'floor' });
    if (r.roof) ground.push({ x0: r.x0, x1: r.x1, y0: r.roof, y1: r.roof + 1, z0: r.z0, z1: r.z1, kind: 'roof' });
  }
  const boxes = Object.freeze([...buildings, ...solids, ...ground]);

  // Nearest hit of a ray with a unit direction: { t, box, nx, ny, nz, exit } or null.
  function raycast(ox, oy, oz, dx, dy, dz, max = 140, skip = null) {
    let best = max, hit = null, axis = 0, far = 0;
    const ix = 1 / (dx || 1e-12), iy = 1 / (dy || 1e-12), iz = 1 / (dz || 1e-12);
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      if (b === skip) continue;
      const ax = (b.x0 - ox) * ix, bx = (b.x1 - ox) * ix, ay = (b.y0 - oy) * iy, by = (b.y1 - oy) * iy,
        az = (b.z0 - oz) * iz, bz = (b.z1 - oz) * iz;
      const nx = ax < bx ? ax : bx, ny = ay < by ? ay : by, nz = az < bz ? az : bz;
      const near = Math.max(nx, ny, nz), exit = Math.min(ax > bx ? ax : bx, ay > by ? ay : by, az > bz ? az : bz);
      if (near > exit || exit < 0 || near >= best || near < 0) continue;
      best = near; hit = b; far = exit;
      axis = near === nx ? 0 : near === ny ? 1 : 2;
    }
    if (!hit) return null;
    return { t: best, exit: far, box: hit, nx: axis === 0 ? (dx > 0 ? -1 : 1) : 0, ny: axis === 1 ? (dy > 0 ? -1 : 1) : 0,
      nz: axis === 2 ? (dz > 0 ? -1 : 1) : 0 };
  }
  function visible(a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], l = Math.hypot(dx, dy, dz);
    return l < 1e-6 || !raycast(a[0], a[1], a[2], dx / l, dy / l, dz / l, l - 1e-4);
  }

  // May a hull (half width r) with its feet at `feet` stand at (x, z)? `step`: how high it can walk up.
  function blocked(x, z, feet, r, height, step) {
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const px = x + i * r, pz = z + j * r, rect = rectAt(px, pz);
      if (!rect) {
        const jx = Math.floor(px - X0), jz = Math.floor(pz - Z0);
        if (jx < 0 || jz < 0 || jx >= W || jz >= D || clipAt(jx, jz) > feet + step) return true;
      } else if (slopeY(rect, px, pz) > feet + Math.max(step, .02) + .12) return true;
    }
    for (let i = 0; i < solids.length; i++) {
      const s = solids[i];
      if (x + r > s.x0 && x - r < s.x1 && z + r > s.z0 && z - r < s.z1 && s.y1 > feet + step && s.y0 < feet + height) return true;
    }
    return false;
  }
  // What the feet rest on: the floor, or the top of a solid under the hull that is not above `limit`.
  function standY(x, z, r, limit) {
    let y = floorY(x, z) ?? -Infinity;
    // Safety net: a hull that is somehow over a building rests on its top, never inside it.
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const px = x + i * r, pz = z + j * r;
      if (rectAt(px, pz)) continue;
      const jx = Math.floor(px - X0), jz = Math.floor(pz - Z0);
      if (jx < 0 || jz < 0 || jx >= W || jz >= D) continue;
      const top = heightAt(jx, jz);
      if (top <= limit && top > y) y = top;
    }
    for (let i = 0; i < solids.length; i++) {
      const s = solids[i];
      if (x + r > s.x0 && x - r < s.x1 && z + r > s.z0 && z - r < s.z1 && s.y1 <= limit && s.y1 > y) y = s.y1;
    }
    return y === -Infinity ? 0 : y;
  }
  const roofAt = (x, z) => rectAt(x, z)?.roof ?? null;

  // ------------------------------------------------------------ paths (0.25 m grid; crates are walls)
  const G = 4, GW = W * G, GD = D * G;
  let open = null;
  function walkGrid() {
    if (open) return open;
    open = new Uint8Array(GW * GD);
    for (let j = 0; j < GD; j++) for (let i = 0; i < GW; i++) {
      const x = X0 + (i + .5) / G, z = Z0 + (j + .5) / G;
      open[j * GW + i] = rectAt(x, z) && !solids.some(s => x > s.x0 - .2 && x < s.x1 + .2 && z > s.z0 - .2 && z < s.z1 + .2) ? 1 : 0;
    }
    return open;
  }
  // 16-neighbour Dijkstra: length in metres of the shortest walk, Infinity if none.
  function pathLength(from, to) {
    const grid = walkGrid(), at = ([x, z]) => Math.floor((z - Z0) * G) * GW + Math.floor((x - X0) * G);
    const start = at(from), goal = at(to), dist = new Float64Array(GW * GD).fill(Infinity), heap = [[0, start]];
    dist[start] = 0;
    const moves = [];
    for (const [a, b] of [[1, 0], [0, 1], [1, 1], [2, 1], [1, 2]]) for (const sa of [1, -1]) for (const sb of [1, -1]) {
      const m = [a * sa, b * sb];
      if (!moves.some(n => n[0] === m[0] && n[1] === m[1])) moves.push(m);
    }
    while (heap.length) {
      const [d, k] = heap[0], last = heap.pop();
      if (heap.length) {
        let i = 0;
        for (;;) {
          let c = 2 * i + 1;
          if (c >= heap.length) break;
          if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++;
          if (heap[c][0] >= last[0]) break;
          heap[i] = heap[c]; i = c;
        }
        heap[i] = last;
      }
      if (k === goal) return d / G;
      if (d > dist[k]) continue;
      const x = k % GW, z = (k - x) / GW;
      for (const [mx, mz] of moves) {
        const nx = x + mx, nz = z + mz;
        if (nx < 0 || nz < 0 || nx >= GW || nz >= GD || !grid[nz * GW + nx]) continue;
        // No squeezing past a corner: the cells between must be open too.
        if (mx && mz && (!grid[z * GW + x + Math.sign(mx)] || !grid[(z + Math.sign(mz)) * GW + x] ||
            !grid[(z + Math.sign(mz)) * GW + x + Math.sign(mx)])) continue;
        const nk = nz * GW + nx, nd = d + Math.hypot(mx, mz);
        if (nd >= dist[nk]) continue;
        dist[nk] = nd;
        let i = heap.length;
        heap.push(null);
        for (; i > 0 && heap[(i - 1) >> 1][0] > nd; i = (i - 1) >> 1) heap[i] = heap[(i - 1) >> 1];
        heap[i] = [nd, nk];
      }
    }
    return Infinity;
  }

  globalThis.ArenaMap = Object.freeze({
    X0, X1, Z0, Z1, W, D, FLOORS, SOLIDS, PLANT, SPAWNS, CALLOUTS, PARAPET, buildings: Object.freeze(buildings),
    solids: Object.freeze(solids), boxes, cellAt: (ix, iz) => cell[iz * W + ix] || null, heightAt, rectAt, floorY, slopeY,
    raycast, visible, blocked, standY, roofAt, pathLength,
  });
})();
