'use strict';
// Town geometry kit: pure, placed face builders for arcade/town-landmarks.js, and `Bin`,
// which collects them into createStaticBatch items. A face is [normal, [c0, c1, c2, c3]],
// counter-clockwise seen from outside (the format packBatchItems takes); a triangle repeats
// its last corner. Nothing here touches gl, the DOM, time or random numbers.
const houseTownKit = (() => {
  const TAU = Math.PI * 2;
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const unit = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const near = (a, b) => {
    const x = a[0] - b[0], y = a[1] - b[1], z = a[2] - b[2];
    return x < 1e-6 && x > -1e-6 && y < 1e-6 && y > -1e-6 && z < 1e-6 && z > -1e-6;
  };
  const mid = pts => pts.reduce((s, p) => [s[0] + p[0] / pts.length, s[1] + p[1] / pts.length, s[2] + p[2] / pts.length], [0, 0, 0]);

  // Three or four corners, in order. Repeated corners collapse; slivers return null.
  function face(...corners) {
    const pts = [];
    for (let i = 0; i < corners.length; i++) if (!near(corners[i], corners[(i + 1) % corners.length])) pts.push(corners[i]);
    if (pts.length < 3) return null;
    let x = 0, y = 0, z = 0;                                      // Newell's normal
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i], q = pts[(i + 1) % pts.length];
      x += (p[1] - q[1]) * (p[2] + q[2]);
      y += (p[2] - q[2]) * (p[0] + q[0]);
      z += (p[0] - q[0]) * (p[1] + q[1]);
    }
    const len = Math.hypot(x, y, z);
    if (len < 2e-6) return null;
    if (pts.length === 3) pts.push(pts[2]);
    return [[x / len, y / len, z / len], pts];
  }
  const flip = ([n, [a, b, c, d]]) => [[-n[0], -n[1], -n[2]], near(c, d) ? [c, b, a, a] : [d, c, b, a]];
  // Turn a face so it looks away from `ref` (or toward it, when `inward`).
  function facing(f, ref, inward = false) {
    if (!f) return f;
    const out = dot(f[0], sub(mid(f[1]), ref)) >= 0;
    return out !== inward ? f : flip(f);
  }
  // A convex solid from its faces' corner lists: every face is turned away from the middle.
  // Its faces share a tag (third entry, ignored by the packer) so that cull() can find
  // what is buried inside it.
  const solid = faces => {
    const tag = {};
    for (const f of faces) f[2] = tag;
    return faces;
  };
  function convex(lists) {
    const all = lists.flat(), ref = mid(all), out = [];
    for (const l of lists) { const f = facing(face(...l), ref); if (f) out.push(f); }
    return solid(out);
  }

  // Bottom and top quads with matching corner order: boxes, tapers, tilted slabs, beams.
  const hull = (b, t) => convex([b, t, ...[0, 1, 2, 3].map(i => [b[i], b[(i + 1) % 4], t[(i + 1) % 4], t[i]])]);
  const rect = (cx, y, cz, w, d, ry) => {
    const c = Math.cos(ry), s = Math.sin(ry);
    return [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]]
      .map(([x, z]) => [cx + c * x + s * z, y, cz - s * x + c * z]);
  };
  const box = (cx, cy, cz, w, h, d, ry = 0) => hull(rect(cx, cy - h / 2, cz, w, d, ry), rect(cx, cy + h / 2, cz, w, d, ry));
  // The same box from its extents.
  const span = (x0, x1, y0, y1, z0, z1) => box((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2,
    Math.abs(x1 - x0), Math.abs(y1 - y0), Math.abs(z1 - z0));
  // A battered block: foot (w0 x d0), head (w1 x d1) shifted by (sx, sz).
  const taperBox = (cx, y0, cz, w0, d0, w1, d1, h, ry = 0, sx = 0, sz = 0) =>
    hull(rect(cx, y0, cz, w0, d0, ry), rect(cx + sx, y0 + h, cz + sz, w1, d1, ry));
  // A thick sheet: its top surface (4 corners) and how far it goes down.
  const slab = (top, thick = .12) => hull(top.map(p => [p[0], p[1] - thick, p[2]]), top);

  // A convex polygon pushed along an axis. axis 'x': points are [z, y]; 'z': [x, y]; 'y': [x, z].
  function extrude(poly, t0, t1, axis = 'x') {
    const at = t => poly.map(([a, b]) => axis === 'x' ? [t, b, a] : axis === 'z' ? [a, b, t] : [a, t, b]);
    const lo = at(t0), hi = at(t1), n = poly.length, lists = [];
    const sides = lo.map((p, i) => [p, lo[(i + 1) % n], hi[(i + 1) % n], hi[i]]);
    for (const end of [lo, hi]) for (let i = 1; i + 1 < n; i += 2)     // fan the caps in quads
      lists.push(i + 2 < n ? [end[0], end[i], end[i + 1], end[i + 2]] : [end[0], end[i], end[i + 1]]);
    return convex([...lists, ...sides]);
  }
  const prism = (poly, y0, h) => extrude(poly, y0, y0 + h, 'y');

  // Spin a [radius, height] profile listed bottom -> outside -> top -> axis. A radius step
  // of zero on the axis closes the solid. axis: which way the profile's height runs.
  function lathe(profile, seg, cx, cy, cz, { sx = 1, sz = 1, phase = 0, axis = 'y' } = {}) {
    const put = (x, y, z) => axis === 'x' ? [cx + y, cy - x, cz + z] : axis === 'z' ? [cx + x, cy - z, cz + y] :
      [cx + x, cy + y, cz + z];
    const ring = Array.from({ length: seg + 1 }, (_, i) => {
      const a = phase + (i % seg) / seg * TAU;
      return [Math.cos(a), Math.sin(a)];
    });
    const at = ([r, y], [c, s]) => put(r * c * sx, y, -r * s * sz);
    const out = [];
    for (let j = 0; j + 1 < profile.length; j++) {
      const lo = profile[j], hi = profile[j + 1];
      if (lo[0] < 1e-9 && hi[0] < 1e-9) continue;
      // A flat cap: one convex polygon cut into quads, half the vertices of a fan.
      if ((lo[0] < 1e-9 || hi[0] < 1e-9) && Math.abs(lo[1] - hi[1]) < 1e-9) {
        const bottom = lo[0] < 1e-9, rim = bottom ? hi : lo, p = i => at(rim, ring[i % seg]);
        for (let i = 1; i + 1 < seg; i += 2) {
          const q = i + 2 < seg ? [p(0), p(i), p(i + 1), p(i + 2)] : [p(0), p(i), p(i + 1)];
          const f = face(...(bottom ? q.reverse() : q));
          if (f) out.push(f);
        }
        continue;
      }
      for (let i = 0; i < seg; i++) {
        const u = ring[i], v = ring[i + 1];
        const f = lo[0] < 1e-9 ? face(at(hi, v), at(hi, u), at(lo, u), at(lo, v))
          : face(at(lo, u), at(lo, v), at(hi, v), at(hi, u));
        if (f) out.push(f);
      }
    }
    return out;
  }
  // Upright, closed; (cx, y0, cz) is the foot. yaw turns the flats.
  const cyl = (cx, y0, cz, r0, r1, h, seg = 12, ry = 0) =>
    solid(lathe([[0, 0], [r0, 0], [r1, h], [0, h]], seg, cx, y0, cz, { phase: ry }));
  function sphere(cx, cy, cz, rx, ry = rx, rz = rx, seg = 8, rings = 5) {
    if (Math.max(rx, ry, rz) <= .065) { seg = 4; rings = 2; }          // a stud: eight facets read as round
    const profile = Array.from({ length: rings + 1 }, (_, i) => {
      const a = (i / rings - .5) * Math.PI;
      return [i === 0 || i === rings ? 0 : Math.cos(a), ry * Math.sin(a)];
    });
    return solid(lathe(profile, seg, cx, cy, cz, { sx: rx, sz: rz }));
  }
  // The open shell of a dome from latitude a0 to a1 (radians): cap it with something else.
  function dome(cx, y0, cz, r, h = r, seg = 16, rings = 6, a0 = 0, a1 = Math.PI / 2, phase = 0) {
    const profile = Array.from({ length: rings + 1 }, (_, i) => {
      const a = a0 + (a1 - a0) * i / rings, c = Math.cos(a);
      return [c < 1e-6 ? 0 : r * c, h * Math.sin(a)];
    });
    return lathe(profile, seg, cx, y0, cz, { phase });
  }
  // A flat solid annulus, `thick` along the axis, centred on (cx, cy, cz).
  const ring = (cx, cy, cz, rOut, rIn, thick, seg = 10, axis = 'y', phase = 0) =>
    lathe([[rIn, -thick / 2], [rOut, -thick / 2], [rOut, thick / 2], [rIn, thick / 2], [rIn, -thick / 2]],
      seg, cx, cy, cz, { axis, phase });
  const disc = (cx, cy, cz, r, thick, seg = 10, axis = 'x') =>
    solid(lathe([[0, -thick / 2], [r, -thick / 2], [r, thick / 2], [0, thick / 2]], seg, cx, cy, cz, { axis }));

  // Voussoirs of an elliptical arch standing across the x axis (z = cz + rx cos a,
  // y = cy + ry sin a), from x0 to x1. rx/ry are the inner radii. One face list per stone.
  function arch(cz, cy, rx, ry, band, x0, x1, n = 9, a0 = 0, a1 = Math.PI) {
    const p = (i, out) => {
      const a = a0 + (a1 - a0) * i / n;
      return [cz + (rx + out) * Math.cos(a), cy + (ry + out) * Math.sin(a)];
    };
    return Array.from({ length: n }, (_, i) => extrude([p(i, 0), p(i, band), p(i + 1, band), p(i + 1, 0)], x0, x1));
  }
  // A two-centred pointed arch: springing at y0, half width w, apex y0 + rise.
  function pointed(cz, y0, w, rise, band, x0, x1, n = 4) {
    const side = s => {
      const curve = (i, out) => {
        const t = i / n;
        return [cz + s * (w + out) * Math.cos(t * Math.PI / 2), y0 + (rise + out) * Math.pow(Math.sin(t * Math.PI / 2), .85)];
      };
      return Array.from({ length: n }, (_, i) => extrude([curve(i, 0), curve(i, band), curve(i + 1, band), curve(i + 1, 0)], x0, x1));
    };
    return [...side(-1), ...side(1).reverse()];
  }
  // The filled half ellipse under an arch.
  function archPanel(cz, cy, rx, ry, x0, x1, n = 10) {
    const pts = Array.from({ length: n + 1 }, (_, i) =>
      [cz + rx * Math.cos(i / n * Math.PI), cy + ry * Math.sin(i / n * Math.PI)]);
    return extrude(pts, x0, x1);
  }
  // A triangular prism: a gable wall across `axis`, base a0..a1 at y0, apex at y1.
  const gable = (a0, a1, y0, y1, t0, t1, axis = 'x', apex = (a0 + a1) / 2) =>
    extrude([[a0, y0], [a1, y0], [apex, y1]], t0, t1, axis);
  // A half-hipped roof with its ridge along x: two main slopes and a small hip at end x1.
  function hip(x0, x1, z0, z1, eave, ridge, clip = .45, thick = .12) {
    const zm = (z0 + z1) / 2, knee = eave + (ridge - eave) * (1 - clip);
    const zk0 = zm - (zm - z0) * clip, zk1 = zm + (z1 - zm) * clip, xr = x1 - (x1 - x0) * .2;
    return [
      ...slab([[x0, ridge, zm], [xr, ridge, zm], [x1, knee, zk0], [x0, knee, zk0]], thick),
      ...slab([[x0, knee, zk0], [x1, knee, zk0], [x1, eave, z0], [x0, eave, z0]], thick),
      ...slab([[x0, ridge, zm], [x0, knee, zk1], [x1, knee, zk1], [xr, ridge, zm]], thick),
      ...slab([[x0, knee, zk1], [x0, eave, z1], [x1, eave, z1], [x1, knee, zk1]], thick),
      ...slab([[xr, ridge, zm], [xr, ridge, zm], [x1, knee, zk1], [x1, knee, zk0]], thick),
    ];
  }
  // Curved roof with its axis along x: one face list per segment, south to north.
  function barrelVault(x0, x1, cz, y0, half, rise, thick = .12, n = 10) {
    return arch(cz, y0, half - thick, rise - thick, thick, x0, x1, n);
  }
  // Merlons along a straight parapet from (x0, z0) to (x1, z1).
  function crenels(x0, z0, x1, z1, y, h, t, merlon = .42, gap = .3) {
    const len = Math.hypot(x1 - x0, z1 - z0), n = Math.max(1, Math.round((len + gap) / (merlon + gap)));
    const w = (len - (n - 1) * gap) / n, dx = (x1 - x0) / len, dz = (z1 - z0) / len, ry = Math.atan2(-dz, dx);
    return Array.from({ length: n }, (_, i) => {
      const s = i * (w + gap) + w / 2;
      return box(x0 + dx * s, y + h / 2, z0 + dz * s, w, h, t, ry);
    }).flat();
  }
  // A square bar from p to q.
  function beam(p, q, t = .1, t2 = t) {
    const d = unit(sub(q, p)), side = unit(cross(d, Math.abs(d[1]) > .95 ? [1, 0, 0] : [0, 1, 0])), up = cross(side, d);
    const end = c => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) =>
      [0, 1, 2].map(k => c[k] + side[k] * a * t / 2 + up[k] * b * t2 / 2));
    return hull(end(p), end(q));
  }
  // A round tube through `points`, closed at both ends.
  function tube(points, r, seg = 6) {
    let last = null;                        // carry the frame along, so no segment twists
    const rings = points.map((p, i) => {
      const d = unit(sub(points[Math.min(i + 1, points.length - 1)], points[Math.max(i - 1, 0)]));
      let side = last && sub(last, d.map(c => c * dot(last, d)));
      if (!side || Math.hypot(...side) < .2) side = cross(d, Math.abs(d[1]) > .95 ? [1, 0, 0] : [0, 1, 0]);
      last = side = unit(side);
      const up = cross(side, d);
      const k = typeof r === 'function' ? r(i / (points.length - 1)) : r;
      return Array.from({ length: seg }, (_, j) => {
        const a = j / seg * TAU;
        return [0, 1, 2].map(n => p[n] + (side[n] * Math.cos(a) + up[n] * Math.sin(a)) * k);
      });
    });
    const out = [];
    const push = f => { if (f) out.push(f); };
    for (let i = 0; i + 1 < points.length; i++) for (let j = 0; j < seg; j++) {
      const k = (j + 1) % seg;
      push(facing(face(rings[i][j], rings[i][k], rings[i + 1][k], rings[i + 1][j]), mid([points[i], points[i + 1]])));
    }
    for (const [i, ref] of [[0, 1], [points.length - 1, points.length - 2]])
      for (let j = 0; j < seg; j++) push(facing(face(points[i], rings[i][j], rings[i][(j + 1) % seg]), points[ref]));
    return out;
  }
  // An open gutter (a water slide): cross-section arc under each point, open to the sky.
  function trough(points, r, thick = .05, seg = 6, spread = 1.75) {
    const rows = points.map((p, i) => {
      const a = points[Math.min(i + 1, points.length - 1)], b = points[Math.max(i - 1, 0)];
      const side = unit([-(a[2] - b[2]), 0, a[0] - b[0]]);
      const row = radius => Array.from({ length: seg + 1 }, (_, j) => {
        const t = -spread + 2 * spread * j / seg;
        return [p[0] + side[0] * radius * Math.sin(t), p[1] + r - radius * Math.cos(t), p[2] + side[2] * radius * Math.sin(t)];
      });
      return { in: row(r - thick), out: row(r), axis: [p[0], p[1] + r, p[2]] };
    });
    const inner = [], outer = [], rim = [];
    const push = (list, f) => { if (f) list.push(f); };
    for (let i = 0; i + 1 < rows.length; i++) {
      const a = rows[i], b = rows[i + 1], axis = mid([a.axis, b.axis]);
      for (let j = 0; j < seg; j++) {
        push(inner, facing(face(a.in[j], a.in[j + 1], b.in[j + 1], b.in[j]), axis, true));
        push(outer, facing(face(a.out[j], a.out[j + 1], b.out[j + 1], b.out[j]), axis));
      }
      for (const j of [0, seg]) push(rim, facing(face(a.in[j], a.out[j], b.out[j], b.in[j]), [axis[0], axis[1] - r, axis[2]]));
    }
    for (const [i, k] of [[0, 1], [rows.length - 1, rows.length - 2]]) for (let j = 0; j < seg; j++)
      push(rim, facing(face(rows[i].in[j], rows[i].out[j], rows[i].out[j + 1], rows[i].in[j + 1]), rows[k].axis));
    return { inner, outer, rim };
  }
  // Solid steps climbing toward -x from x0: n treads of (run, rise), z0..z1 wide.
  const stair = (x0, y0, z0, z1, n, run, rise) =>
    Array.from({ length: n }, (_, i) => span(x0 - (i + 1) * run, x0 - i * run, y0, y0 + (i + 1) * rise, z0, z1)).flat();

  // ------------------------------------------------------------ hidden faces
  // Drops every face that lies wholly inside another tagged solid (backs of relief, joints
  // between stones), and the undersides below eye height that no camera can see.
  // culler() does it in `parts` slices (for warm-up); cull() all at once.
  function cull(items, floor = -Infinity) {
    for (const step of culler(items, floor, 1)) step();
    return items;
  }
  function culler(items, floor = -Infinity, parts = 2) {
    let work = null;
    return Array.from({ length: parts }, (_, part) => () => {
      work ??= prepare(items, floor);
      for (let i = Math.floor(items.length * part / parts), n = Math.floor(items.length * (part + 1) / parts); i < n; i++) work(items[i]);
      if (part === parts - 1) work = null;
    });
  }
  function prepare(items, floor) {
    const solids = new Map();
    for (const item of items) for (const f of item.faces) if (f[2]) {
      if (!solids.has(f[2])) solids.set(f[2], []);
      solids.get(f[2]).push(f);
    }
    const hulls = [...solids].map(([tag, faces]) => ({
      tag, ...bounds(faces), planes: faces.flatMap(([n, pts]) => [n[0], n[1], n[2], dot(n, pts[0])]),
    }));
    // Half-metre cells: a probe point is only tested against the solids of its own cell.
    const CELL = .5, grid = new Map(), cell = v => Math.floor(v / CELL);
    const key = (i, j, k) => ((i + 512) * 1024 + (j + 512)) * 1024 + (k + 512);
    for (const h of hulls) for (let i = cell(h.lo[0]); i <= cell(h.hi[0]); i++)
      for (let j = cell(h.lo[1]); j <= cell(h.hi[1]); j++) for (let k = cell(h.lo[2]); k <= cell(h.hi[2]); k++) {
        const at = key(i, j, k), list = grid.get(at);
        if (list) list.push(h); else grid.set(at, [h]);
      }
    const inside = (h, x, y, z) => {
      if (x < h.lo[0] - 1e-6 || x > h.hi[0] + 1e-6 || y < h.lo[1] - 1e-6 || y > h.hi[1] + 1e-6 ||
          z < h.lo[2] - 1e-6 || z > h.hi[2] + 1e-6) return false;
      const q = h.planes;
      for (let i = 0; i < q.length; i += 4) if (q[i] * x + q[i + 1] * y + q[i + 2] * z - q[i + 3] > 1e-6) return false;
      return true;
    };
    const buried = (x, y, z, own) => {
      const list = grid.get(key(cell(x), cell(y), cell(z)));
      if (list) for (let i = 0; i < list.length; i++) if (list[i].tag !== own && inside(list[i], x, y, z)) return true;
      return false;
    };
    const size = pts => {                                   // [area, narrowest width]
      let area = 0, long = 0;
      for (let t = 1; t < 3; t++) {
        const a = pts[0], b = pts[t], c = pts[t + 1];
        const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
        const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
        area += Math.sqrt(x * x + y * y + z * z) / 2;
      }
      for (let i = 0; i < 4; i++) {
        const a = pts[i], b = pts[(i + 1) % 4];
        const x = b[0] - a[0], y = b[1] - a[1], z = b[2] - a[2], l = x * x + y * y + z * z;
        if (l > long) long = l;
      }
      return [area, long ? area / Math.sqrt(long) : 0];
    };
    const largest = new Map(), sizes = new Map();
    for (const [tag, faces] of solids) {
      let most = 0;
      for (const f of faces) {
        const s = size(f[1]);
        sizes.set(f, s);
        if (s[0] > most) most = s[0];
      }
      largest.set(tag, most);
    }
    return item => {
      const kept = item.faces.filter(f => {
        const [n, pts, tag] = f;
        if (n[1] < -.95 && pts[0][1] < floor && pts[1][1] < floor && pts[2][1] < floor) return false;
        if (tag) {                                          // the edge of a thin plate: too narrow to see
          const [area, width] = sizes.get(f);
          if (width < .031 && area < largest.get(tag) * .3) return false;
        }
        // Buried: a 4 x 4 grid of points just in front of the face is inside other solids.
        const [p0, p1, p2, p3] = pts;
        for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
          const a = .02 + .32 * i, b = .02 + .32 * j;
          const w0 = (1 - a) * (1 - b), w1 = a * (1 - b), w2 = a * b, w3 = (1 - a) * b;
          if (!buried(p0[0] * w0 + p1[0] * w1 + p2[0] * w2 + p3[0] * w3 + n[0] * .0015,
            p0[1] * w0 + p1[1] * w1 + p2[1] * w2 + p3[1] * w3 + n[1] * .0015,
            p0[2] * w0 + p1[2] * w1 + p2[2] * w2 + p3[2] * w3 + n[2] * .0015, tag)) return true;
        }
        return false;
      });
      if (kept.length && kept.length < item.faces.length) Object.assign(item, extent(kept), { faces: kept });
      else if (!kept.length) item.faces = kept;
    };
  }

  // ------------------------------------------------------------ batch packer
  const bounds = faces => {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const [, pts] of faces) for (const p of pts) for (let k = 0; k < 3; k++) {
      if (p[k] < lo[k]) lo[k] = p[k];
      if (p[k] > hi[k]) hi[k] = p[k];
    }
    return { lo, hi };
  };
  const extent = faces => {
    const { lo, hi } = bounds(faces);
    return {
      x: (lo[0] + hi[0]) / 2, y: (lo[1] + hi[1]) / 2, z: (lo[2] + hi[2]) / 2,
      w: Math.max(.002, hi[0] - lo[0]), h: Math.max(.002, hi[1] - lo[1]), d: Math.max(.002, hi[2] - lo[2]),
    };
  };
  // Items by colour, each with the tight box of its own faces (contact shadows read it).
  function Bin() {
    const buckets = new Map();
    return {
      add(color, faces, meta) {
        const list = faces.flat(0).filter(Boolean);
        if (!list.length) return null;
        const item = { type: 'faces', faces: list, color, glow: 0, ...extent(list), ...meta };
        if (!buckets.has(color)) buckets.set(color, []);
        buckets.get(color).push(item);
        return item;
      },
      put(item) {
        if (!buckets.has(item.color)) buckets.set(item.color, []);
        buckets.get(item.color).push(item);
      },
      colors: () => [...buckets.keys()],
      items: colors => (colors || [...buckets.keys()]).flatMap(c => buckets.get(c) || []).filter(i => i.faces.length),
    };
  }

  return Object.freeze({ face, flip, facing, convex, solid, cull, culler, hull, box, span, taperBox, slab, extrude, prism, lathe, cyl, sphere, dome,
    ring, disc, arch, pointed, archPanel, gable, hip, barrelVault, crenels, beam, tube, trough, stair, bounds, Bin });
})();
