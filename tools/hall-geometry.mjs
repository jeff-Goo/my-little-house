// What the Central Hall really sends to the GPU, as world-space faces, and which of them would z-fight.
// The house's own scripts run on the fake GL of hall-test-fixture.mjs; every emit() (single boxes, quads and
// each range of a batch) is recorded with the vertices uploaded for it, so no module can draw unseen.
import { load, read } from './hall-test-fixture.mjs';

const EXTRA = ['house-levels.js', 'indoor-fx.js', 'indoor-villa.js', 'indoor-interactions.js', 'stereo.js', 'entry-door.js',
  'media-rooms.js', 'cinema-foyer.js', 'cinema.js', 'webroom.js', 'lanterns.js'];

export function openHall({ hour = 12 } = {}) {
  const app = load({ hour });
  const { sim, run } = app, data = new Map();
  let bound = null;
  const { bindBuffer, bufferData } = sim.gl;
  sim.gl.bindBuffer = (target, buffer) => { bound = buffer; bindBuffer(target, buffer); };
  sim.gl.bufferData = (target, values, usage) => { if (ArrayBuffer.isView(values)) data.set(bound, values.slice()); bufferData(target, values, usage); };
  sim.gl.bufferSubData = (target, offset, values) => { data.set(bound, values.slice()); };
  // CUBE and QUAD were uploaded while room.js loaded.
  for (const { mesh, data: values } of sim.uploads) if (ArrayBuffer.isView(values)) data.set(mesh, values.slice());
  // What the furnished wings ask of scripts that are not drawing code.
  run(`var heldNotes = new Map(), pianoStudio = { lit: new Set() }; codingBench.textures = () => [null, null];`);
  for (const f of EXTRA) run(read(f), f);
  const log = [];
  let on = false, calls = 0;
  app.env.__record = (buffer, model, color, tex, glow, group, first, count, x, y, z, indoor) => {
    calls++;
    // The vertices as they are now: moving batches refill one buffer several times a frame.
    if (on) log.push({ vertices: data.get(buffer), model: [...model], look: tex ? 'texture ' + tex.tex : [...color].map(v => Math.round(v * 255).toString(16).padStart(2, '0')).join(''),
      glow: glow || 0, group: group || '', first, count, at: [x, y, z], indoor });
  };
  run(`{ const inner = emit;
    emit = function (m, model, color, tex, glow, group, first = 0, count = m.count, tintTex = false) {
      __record(m.buf, model, color || [1, 1, 1], tex, glow, group || activeGroup, first, count, drawOrigin.x, drawOrigin.y, drawOrigin.z, indoorOn);
      return inner(m, model, color, tex, glow, group, first, count, tintTex);
    }; }`);

  /* Stand somewhere in the hall and draw one frame of it. doors: how far every door stands open, 0..1.
     visited: rooms whose mats are lit. The town outside is not part of the hall. */
  function frame({ x = 0, z = 5, level = 0, face = Math.PI, first = true, doors = 0, visited = [], record = true } = {}) {
    run(`scene = '大厅'; Object.assign(kid, { x: ${x}, z: ${z}, face: ${face}, moving: false, level: ${level}, y: ${level ? 5.4 : 0} });
      cameraRig.reset(); firstPerson = ${first};
      for (const r of wings) { r.angle = r.reserved ? 0 : ${doors} * Math.PI / 2; r.open = ${doors > 0}; }
      ${visited.map(name => `hallCourt.markVisited('${name}');`).join('')}
      syncLevel();`);
    app.frame(first);
    log.length = 0; calls = 0; on = record;
    try { run('lightQueue.length = 0; lightView = null; drawScenery();'); } finally { on = false; }
    const scenery = calls;
    // Pools of light and stained glass are depth-tested against the same floors and walls.
    on = record;
    try { run(`for (const l of lightQueue) __record(l.m.buf, l.model, l.color, l.tex, 1, 'light', 0, l.m.count, l.x, l.y, l.z, false);`); } finally { on = false; }
    return { calls: scenery, faces: record ? facesOf(log) : [] };
  }
  // How many draws some code makes, and the faces it draws.
  const count = code => { calls = 0; run(code); return calls; };
  const draws = code => { log.length = 0; on = true; try { run(code); } finally { on = false; } return facesOf(log); };
  return { ...app, app, frame, count, draws, log };
}
export const facesOfDraws = (hall, code) => hall.draws(code);

// ---------------------------------------------------------------- draws to faces
function facesOf(log) {
  const faces = [];
  for (const d of log) {
    const v = d.vertices, m = d.model;
    if (!v) throw new Error('a draw from a buffer nobody filled');
    const at = i => {
      const o = i * 8, x = v[o], y = v[o + 1], z = v[o + 2];
      return [m[0] * x + m[4] * y + m[8] * z + m[12] + d.at[0], m[1] * x + m[5] * y + m[9] * z + m[13] + d.at[1], m[2] * x + m[6] * y + m[10] * z + m[14] + d.at[2]];
    };
    const add = (points, part) => {
      let nx = 0, ny = 0, nz = 0;                        // Newell: also right for quads with two equal corners
      for (let i = 0; i < points.length; i++) {
        const p = points[i], q = points[(i + 1) % points.length];
        nx += (p[1] - q[1]) * (p[2] + q[2]); ny += (p[2] - q[2]) * (p[0] + q[0]); nz += (p[0] - q[0]) * (p[1] + q[1]);
      }
      const size = Math.hypot(nx, ny, nz);
      if (size < 1e-6) return;
      faces.push({ points, normal: [nx / size, ny / size, nz / size], area: size / 2, look: d.look, glow: d.glow, group: d.group, indoor: d.indoor, solid: part });
    };
    for (let i = d.first; i < d.first + d.count; i += 6) {
      const p = [0, 1, 2, 3, 4, 5].map(k => at(i + k));
      // Every builder splits a quad as 0 1 2, 0 2 3.
      const quad = near(p[0], p[3]) && near(p[2], p[4]);
      if (quad) add([p[0], p[1], p[2], p[5]]); else { add(p.slice(0, 3)); add(p.slice(3)); }
    }
  }
  return faces;
}
const near = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) < 1e-6;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// ---------------------------------------------------------------- z-fighting
/* Pairs of parallel faces less than `gap` apart that overlap by more than `area` m² (and 2 mm across), look
   different, and can be seen: from at least one side of the overlap there is open air. Backface culling is off in
   the house, so faces turned away from each other fight as well. */
export function zFights(faces, { gap = .008, area = 1e-4 } = {}) {
  const planes = new Map(), pairs = [];
  for (const f of faces) {
    let n = f.normal;
    const lead = Math.abs(n[0]) > 1e-4 ? n[0] : Math.abs(n[1]) > 1e-4 ? n[1] : n[2];
    if (lead < 0) n = n.map(v => -v);
    f.axis = n; f.d = dot(n, f.points[0]);
    const key = n.map(v => Math.round(v * 500)).join();
    if (!planes.has(key)) planes.set(key, []);
    planes.get(key).push(f);
  }
  let coplanar = 0;
  for (const list of planes.values()) {
    list.sort((a, b) => a.d - b.d);
    const n = list[0].axis, u = unit(cross(n, Math.abs(n[1]) < .9 ? [0, 1, 0] : [1, 0, 0])), w = cross(n, u);
    for (const f of list) {
      f.flat = f.points.map(p => [dot(p, u), dot(p, w)]);
      if (turning(f.flat) < 0) f.flat.reverse();
      f.box = [Math.min(...f.flat.map(p => p[0])), Math.max(...f.flat.map(p => p[0])), Math.min(...f.flat.map(p => p[1])), Math.max(...f.flat.map(p => p[1]))];
    }
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length && list[j].d - list[i].d < gap; j++) {
      const a = list[i], b = list[j];
      if (a.group === 'light' && b.group === 'light') continue;                             // light only adds up
      if (Math.min(a.box[1], b.box[1]) - Math.max(a.box[0], b.box[0]) < .002 || Math.min(a.box[3], b.box[3]) - Math.max(a.box[2], b.box[2]) < .002) continue;
      const over = clip(a.flat, b.flat), size = turning(over) / 2;
      if (size < area) continue;
      coplanar++;
      if (a.look === b.look && a.glow === b.glow && a.indoor === b.indoor) continue;      // the same paint: nothing to see
      const mid = over.reduce((s, p) => [s[0] + p[0] / over.length, s[1] + p[1] / over.length], [0, 0]);
      pairs.push({ a, b, gap: b.d - a.d, area: size, n, u, w, over, mid });
    }
  }
  const solids = boxesOf(faces);
  // Only what is within half a metre can bury or block a spot.
  for (const f of faces) f.min = [0, 1, 2].map(k => Math.min(...f.points.map(p => p[k])) - .5), f.max = [0, 1, 2].map(k => Math.max(...f.points.map(p => p[k])) + .5);
  const close = (f, p) => p[0] > f.min[0] && p[0] < f.max[0] && p[1] > f.min[1] && p[1] < f.max[1] && p[2] > f.min[2] && p[2] < f.max[2];
  const world = (p, q, d) => [0, 1, 2].map(k => p.u[k] * q[0] + p.w[k] * q[1] + p.n[k] * d);
  const seen = pairs.filter(p => {
    const spots = [p.mid, ...p.over.map(q => [q[0] * .85 + p.mid[0] * .15, q[1] * .85 + p.mid[1] * .15])];
    return spots.some(s => [[1, p.b.d + .004], [-1, p.a.d - .004]].some(([way, d]) => {
      const eye = world(p, s, d);
      return !unseen(eye) && !solids.some(b => inside(b, eye)) && open(faces.filter(f => f.group !== 'light' && close(f, eye)), eye, p.n.map(v => v * way), p.u, p.w);
    }));
  });
  for (const p of seen) p.at = world(p, p.mid, p.a.d).map(v => +v.toFixed(3));
  return { pairs: seen, hidden: pairs.length - seen.length, coplanar };
}
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = v => { const l = Math.hypot(...v); return v.map(x => x / l); };
const turning = p => p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a[0] * b[1] - a[1] * b[0]; }, 0);
function clip(subject, by) {
  let out = subject;
  for (let i = 0; i < by.length && out.length; i++) {
    const a = by[i], b = by[(i + 1) % by.length], side = p => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-7) continue;
    const next = [];
    for (let k = 0; k < out.length; k++) {
      const p = out[k], q = out[(k + 1) % out.length], sp = side(p), sq = side(q);
      if (sp >= 0) next.push(p);
      if (sp >= 0 !== sq >= 0) { const t = sp / (sp - sq); next.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
    }
    out = next;
  }
  return out;
}
// Six consecutive quads whose first two are opposite sides make a box.
function boxesOf(faces) {
  const out = [];
  for (let i = 0; i + 5 < faces.length; i++) {
    const six = faces.slice(i, i + 6), look = six[0].look;
    if (six.some(f => f.points.length !== 4 || f.look !== look)) continue;
    const corners = six.flatMap(f => f.points), c = [0, 1, 2].map(k => corners.reduce((s, p) => s + p[k], 0) / 24);
    const axes = [];
    for (const f of six) if (!axes.some(a => Math.abs(dot(a.n, f.normal)) > .99)) axes.push({ n: f.normal, half: Math.abs(dot(f.normal, f.points[0]) - dot(f.normal, c)) });
    if (axes.length !== 3 || six.some(f => { const a = axes.find(x => Math.abs(dot(x.n, f.normal)) > .99); return Math.abs(Math.abs(dot(f.normal, f.points[0]) - dot(f.normal, c)) - a.half) > 1e-4; })) continue;
    out.push({ c, axes, r: Math.hypot(...axes.map(a => a.half)) });
    i += 5;
  }
  return out;
}
const inside = (b, p) => Math.abs(p[1] - b.c[1]) < b.r && Math.abs(p[0] - b.c[0]) < b.r && Math.abs(p[2] - b.c[2]) < b.r && b.axes.every(a => Math.abs(dot(a.n, p) - dot(a.n, b.c)) < a.half - 1e-5);
// Nobody looks from here: the crawl space between the floors and the wooden base, and below the lawn.
const unseen = ([, y, z]) => y < -1.19 || y < 0 && z < 21.5;
// Can light get out from here? Any of 17 directions with 40 cm of free air.
function open(faces, eye, n, u, w) {
  for (let k = 0; k < 17; k++) {
    const t = k ? (k > 8 ? 1.2 : .6) : 0, a = k * Math.PI / 4 + (k > 8 ? .39 : 0);
    const dir = [0, 1, 2].map(i => n[i] * Math.cos(t) + (u[i] * Math.cos(a) + w[i] * Math.sin(a)) * Math.sin(t));
    if (!faces.some(f => hits(f, eye, dir, .4))) return true;
  }
  return false;
}
function hits(f, eye, dir, reach) {
  const den = dot(f.normal, dir);
  if (Math.abs(den) < 1e-6) return false;
  const t = (dot(f.normal, f.points[0]) - dot(f.normal, eye)) / den;
  if (t < 1e-5 || t > reach) return false;
  const p = [eye[0] + dir[0] * t, eye[1] + dir[1] * t, eye[2] + dir[2] * t];
  let sign = 0;
  for (let i = 0; i < f.points.length; i++) {
    const a = f.points[i], b = f.points[(i + 1) % f.points.length];
    const s = dot(cross([b[0] - a[0], b[1] - a[1], b[2] - a[2]], [p[0] - a[0], p[1] - a[1], p[2] - a[2]]), f.normal);
    if (Math.abs(s) < 1e-9) continue;
    if (sign && s > 0 !== sign > 0) return false;
    sign = s;
  }
  return true;
}
