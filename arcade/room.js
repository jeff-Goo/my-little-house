// A small 3D arcade in plain WebGL: no libraries, works straight from disk.
'use strict';

const canvas = document.getElementById('room');
// WebGL 2 with a stencil buffer when the browser has it (3D portal frames, photo-portal.js);
// every shader here is GLSL ES 1.00, so a WebGL 1 context draws the same house.
const gl = canvas.getContext('webgl2', { stencil: true }) || canvas.getContext('webgl', { stencil: true });
const prompt_ = document.getElementById('prompt');
const player = document.getElementById('player');
const frameEl = document.getElementById('game');
if (!gl) prompt_.textContent = 'Sorry, this browser cannot show 3D (WebGL is off).';

// ---------------------------------------------------------------- matrices

const mul = (a, b) => {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++)
      for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
};
const translate = (x, y, z) => new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, x,y,z,1]);
const scale = (x, y, z) => new Float32Array([x,0,0,0, 0,y,0,0, 0,0,z,0, 0,0,0,1]);
const rotX = a => new Float32Array([1,0,0,0, 0,Math.cos(a),Math.sin(a),0, 0,-Math.sin(a),Math.cos(a),0, 0,0,0,1]);
const rotY = a => new Float32Array([Math.cos(a),0,-Math.sin(a),0, 0,1,0,0, Math.sin(a),0,Math.cos(a),0, 0,0,0,1]);
const chain = (...m) => m.reduce(mul);

function perspective(fov, aspect, near, far) {
  const f = 1 / Math.tan(fov / 2), d = near - far;
  return new Float32Array([f / aspect,0,0,0, 0,f,0,0, 0,0,(far + near) / d,-1, 0,0,2 * far * near / d,0]);
}

// The pre-B1a third-person camera, kept as the reference the camera rig is
// tested against (camera-rig.js now builds every frame's view).
function camera(x, y, z, tilt) {
  return mul(rotX(tilt), translate(-x, -y, -z));
}

// ---------------------------------------------------------------- GL setup

const VS = `
attribute vec3 pos, normal; attribute vec2 uv;
uniform mat4 viewProj, model;
varying vec3 n; varying vec2 t;
void main() {
  n = mat3(model) * normal; t = uv;
  gl_Position = viewProj * model * vec4(pos, 1.0);
}`;
const FS = `
precision mediump float;
uniform vec3 color; uniform sampler2D tex; uniform float useTex, glow;
varying vec3 n; varying vec2 t;
void main() {
  vec4 base = useTex > 0.5 ? texture2D(tex, t) : vec4(color, 1.0);
  float light = 0.55 + 0.45 * max(dot(normalize(n), normalize(vec3(0.3, 0.9, 0.6))), 0.0);
  gl_FragColor = vec4(base.rgb * mix(light, 1.0, glow), 1.0);
}`;

const prog = gl.createProgram();
for (const [type, src] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]]) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
  gl.attachShader(prog, s);
}
gl.linkProgram(prog);
gl.useProgram(prog);
const U = Object.fromEntries(['viewProj', 'model', 'color', 'tex', 'useTex', 'glow']
  .map(n => [n, gl.getUniformLocation(prog, n)]));
// Attribute locations are looked up once. Every mesh is interleaved the same way.
const ATTRIBS = [['pos', 3, 0], ['normal', 3, 12], ['uv', 2, 24]]
  .map(([name, size, off]) => ({ name, size, off, loc: gl.getAttribLocation(prog, name) }));
for (const a of ATTRIBS) if (a.loc >= 0) gl.enableVertexAttribArray(a.loc);

// Remembered GL state, so repeated draws of one mesh skip redundant calls.
// Attribute pointers keep the buffer they were set with, so later bindBuffer
// calls (mesh() creation) do not invalidate them.
//
// resetGlCache() contract — it restores ONLY:
//   * the main program (gl.useProgram(prog)),
//   * the enabled state of the pos/normal/uv attribute arrays,
//   * the draw() caches (mesh/pointers, useTex, glow, color), so the next draw
//     re-uploads them.
// Call it after anything that switches program or touches attribute state
// (e.g. a future silhouette / outline pass), before draw() is used again.
// It does NOT restore: active texture unit / texture bindings, depth test/mask,
// blending, cull state, viewport, clear color, or the viewProj / model uniforms
// (viewProj is set once per frame by the main loop; a pass that changes it must
// put it back itself). After webglcontextlost / restored every GL object (program,
// buffers, textures, locations) is invalid and must be rebuilt; resetGlCache()
// alone is not enough for that.
const glCache = { mesh: null, useTex: undefined, glow: undefined, color: [NaN, NaN, NaN] };
function resetGlCache() {
  if (typeof gl.bindVertexArray === 'function') gl.bindVertexArray(null);
  gl.useProgram(prog);
  for (const a of ATTRIBS) if (a.loc >= 0) gl.enableVertexAttribArray(a.loc);
  glCache.mesh = null;
  glCache.useTex = glCache.glow = undefined;
  glCache.color[0] = glCache.color[1] = glCache.color[2] = NaN;
}

// ---------------------------------------------------------------- per-frame stats
// window.__perf always holds the last finished frame and is read-only: the object
// is frozen (getters only), and phases / groups are frozen per-frame copies.
// groups has a null prototype, so any tag (even "__proto__") is a plain key.
const PHASES = ['scene', 'house', 'kid', 'ui'];
const perfStat = () => ({ draws: 0, tris: 0, ms: 0 });
const perfNow = { draws: 0, tris: 0, phase: 'scene', phases: {}, groups: Object.create(null) };
for (const p of PHASES) perfNow.phases[p] = perfStat();
const frozenPhases = () => {
  const o = {};
  for (const p of PHASES) o[p] = Object.freeze({ ...perfNow.phases[p] });
  return Object.freeze(o);
};
let perfLast = { frame: 0, draws: 0, tris: 0, frameMs: 0, phases: frozenPhases(), groups: Object.freeze(Object.create(null)) };
const perfShown = Object.freeze({
  get frame() { return perfLast.frame; },
  get draws() { return perfLast.draws; },
  get tris() { return perfLast.tris; },
  get frameMs() { return perfLast.frameMs; },
  get phases() { return perfLast.phases; },
  get groups() { return perfLast.groups; },
  snapshot: () => JSON.parse(JSON.stringify(perfLast)),
});
Object.defineProperty(window, '__perf', { value: perfShown, writable: false, configurable: false, enumerable: true });
function perfBegin() {
  perfNow.draws = perfNow.tris = 0;
  perfNow.phase = 'scene';
  for (const p of PHASES) { const s = perfNow.phases[p]; s.draws = s.tris = s.ms = 0; }
  perfNow.groups = Object.create(null);
}
function perfPhase(name, fn) {
  const before = perfNow.phase, t0 = performance.now();
  perfNow.phase = name;
  try { fn(); } finally {
    perfNow.phases[name].ms += performance.now() - t0;
    perfNow.phase = before;
  }
}
function perfEnd(frameMs) {
  const groups = Object.create(null);
  for (const k of Object.keys(perfNow.groups)) groups[k] = Object.freeze({ ...perfNow.groups[k] });
  perfLast = { frame: perfLast.frame + 1, draws: perfNow.draws, tris: perfNow.tris, frameMs,
    phases: frozenPhases(), groups: Object.freeze(groups) };
}

// Extra work drawn outside draw() (the sky pass) is counted here, in the current phase.
function perfCount(tris, group) {
  const ph = perfNow.phases[perfNow.phase];
  perfNow.draws++; perfNow.tris += tris;
  if (ph) { ph.draws++; ph.tris += tris; }
  if (group) {
    const g = perfNow.groups[group] ||= { draws: 0, tris: 0 };
    g.draws++; g.tris += tris;
  }
}

// DPR cap (B0b): 2 by default, so 3x phones render 2.25x fewer pixels. A preset
// window.__renderConfig is kept; setting maxDpr to null (or junk) removes the cap.
const renderConfig = window.__renderConfig && typeof window.__renderConfig === 'object'
  ? window.__renderConfig : (window.__renderConfig = { maxDpr: 2 });
if (!('maxDpr' in renderConfig)) renderConfig.maxDpr = 2;
function renderDpr() {
  const cap = renderConfig.maxDpr;
  return typeof cap === 'number' && cap > 0 && isFinite(cap) ? Math.min(devicePixelRatio, cap) : devicePixelRatio;
}

// Interleaved vertices: position, normal, uv.
function mesh(faces) {
  const data = [];
  for (const [n, c] of faces) {
    const uv = [[0, 1], [1, 1], [1, 0], [0, 0]];
    for (const i of [0, 1, 2, 0, 2, 3]) data.push(...c[i], ...n, ...uv[i]);
  }
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
  return { buf, count: data.length / 8 };
}

const A = 0.5;
const FRONT = [[0, 0, 1], [[-A,-A,A], [A,-A,A], [A,A,A], [-A,A,A]]];
const BOX_FACES = [
  FRONT,
  [[0, 0, -1], [[A,-A,-A], [-A,-A,-A], [-A,A,-A], [A,A,-A]]],
  [[1, 0, 0], [[A,-A,A], [A,-A,-A], [A,A,-A], [A,A,A]]],
  [[-1, 0, 0], [[-A,-A,-A], [-A,-A,A], [-A,A,A], [-A,A,-A]]],
  [[0, 1, 0], [[-A,A,A], [A,A,A], [A,A,-A], [-A,A,-A]]],
  [[0, -1, 0], [[-A,-A,-A], [A,-A,-A], [A,-A,A], [-A,-A,A]]],
];
const CUBE = mesh(BOX_FACES);
const QUAD = mesh([[[0, 0, 1], [[-A,-A,0], [A,-A,0], [A,A,0], [-A,A,0]]]]);

// ---------------------------------------------------------------- cut-away (B1b)
// Walls are never removed whole. A draw that belongs to a cut group keeps its
// plinth (up to CUT_Y) with a warm wood cap, and everything above is skipped.
// The group comes from opts.group or the surrounding cutGroup() call, so trim,
// lamps, doors and pictures follow their wall. Without a cut state (no
// houseColliders, or a bare VM) every draw goes through unchanged.
const CUT_Y = 0.45, HIGH_Y = 5, CAP_HEIGHT = 0.03, CAP_MIN_THICKNESS = 0.12;
const CAP_COLOR = [0.91, 0.75, 0.54];
let cutawayState = null, activeGroup = null, silhouetteColor = null, structureLog = null;
const drawOrigin = { x: 0, y: 0, z: 0 }; // world position of the area being drawn
function setCutawayState(state) { cutawayState = state || null; }
function getCutawayState() { return cutawayState; }
function setDrawOrigin(x = 0, z = 0, y = 0) { drawOrigin.x = x; drawOrigin.z = z; drawOrigin.y = y; }
function cutGroup(group, fn) {
  const before = activeGroup;
  activeGroup = group;
  try { return fn(); } finally { activeGroup = before; }
}
// Runs fn and returns what its wall-tagged draws put on screen, in world space.
function recordStructure(fn) {
  const log = structureLog = [];
  try { fn(); } finally { structureLog = null; }
  return log;
}
// Everything fn draws comes out in one flat, unlit colour.
function drawFlat(color, fn) {
  silhouetteColor = color;
  try { fn(); } finally { silhouetteColor = null; }
}
// Flat colour drawn only where something already in the depth buffer is nearer:
// the soft shape of a character standing behind furniture.
function drawSilhouette(color, fn) {
  gl.depthFunc(gl.GREATER);
  gl.depthMask(false);
  try { drawFlat(color, fn); } finally {
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
  }
}
// Area-local bounds of a unit CUBE or QUAD under a model matrix.
function modelBounds(m, model) {
  const depth = m === QUAD ? 0 : 1;
  const min = [], max = [];
  for (let i = 0; i < 3; i++) {
    const half = (Math.abs(model[i]) + Math.abs(model[4 + i]) + depth * Math.abs(model[8 + i])) / 2;
    min.push(model[12 + i] - half);
    max.push(model[12 + i] + half);
  }
  return { min, max };
}
// One entry per layer the mesh reaches, in world space, like buildLayout().
// Floor a wall group stands on, in its area (the hall's upstairs walls: the gallery).
const groupFloor = group => (typeof houseColliders !== 'undefined' && houseColliders.groupFloor
  ? houseColliders.groupFloor(group) : 0);
function logStructure(m, bounds, group, from, to) {
  const f = groupFloor(group);
  for (const [layer, low, high] of [['base', -Infinity, f + CUT_Y], ['upper', f + CUT_Y, f + HIGH_Y], ['high', f + HIGH_Y, Infinity]]) {
    const y0 = Math.max(from, low), y1 = Math.min(to, high);
    // A flat quad has no height: it counts in the one layer that holds it.
    if (from === to ? !(from > low && from <= high) : y1 - y0 <= 1e-6) continue;
    structureLog.push({
      group, layer, shape: m === QUAD ? 'quad' : 'box',
      cuttable: layer !== 'base' && !group.endsWith('-floor'),
      min: { x: bounds.min[0] + drawOrigin.x, y: y0 + drawOrigin.y, z: bounds.min[2] + drawOrigin.z },
      max: { x: bounds.max[0] + drawOrigin.x, y: y1 + drawOrigin.y, z: bounds.max[2] + drawOrigin.z },
    });
  }
}
// opts (reserved, all optional):
//   override - [r,g,b] drawn flat instead of color/texture;
//              glow still only controls lighting.
//   group    - wall group tag, counted in __perf.groups and cut by the state above.
//   layer    - 'base' is never cut; 'upper' / 'high' go as a whole. Default: by height.
function drawStructure(m, model, color, tex, glow, group, layer) {
  const hidden = layer !== 'base' && !!cutawayState && cutawayState.hiddenGroups.has(group);
  if (!hidden && !structureLog) return emit(m, model, color, tex, glow, group);
  const bounds = modelBounds(m, model), low = bounds.min[1], high = bounds.max[1];
  const cutY = groupFloor(group) + CUT_Y;
  if (!hidden || (!layer && high <= cutY + 1e-6)) {
    if (structureLog) logStructure(m, bounds, group, low, high);
    return emit(m, model, color, tex, glow, group);
  }
  // Cut: only an upright box that reaches below the cut leaves a stump.
  const upright = !model[1] && !model[4] && !model[6] && !model[9];
  if (layer || low >= cutY - 1e-6 || m !== CUBE || !upright) return;
  const width = Math.hypot(model[0], model[2]), deep = Math.hypot(model[8], model[10]);
  const capped = Math.min(width, deep) >= CAP_MIN_THICKNESS;
  const top = cutY - (capped ? CAP_HEIGHT : 0.02);
  const slice = (y0, y1) => {
    const o = new Float32Array(model);
    o[5] = y1 - y0;
    o[13] = (y0 + y1) / 2;
    return o;
  };
  if (top > low) emit(m, slice(low, top), color, tex, glow, group);
  if (capped) {
    const cap = slice(Math.max(low, top), cutY);
    for (const [col, size] of [[0, width], [8, deep]]) for (let i = col; i < col + 3; i++) cap[i] *= 1 + 0.03 / size;
    emit(m, cap, silhouetteColor || CAP_COLOR, null, silhouetteColor ? 1 : 0, group);
  }
  // An uncapped thin piece stops short of the cut: record what was emitted.
  const drawn = capped ? cutY : top;
  if (structureLog && drawn > low) logStructure(m, bounds, group, low, drawn);
}

function draw(m, model, color, tex, glow = 0, opts) {
  const override = silhouetteColor || (opts && opts.override);
  if (override) tex = null, color = override;
  if (silhouetteColor) glow = 1;
  const group = (opts && opts.group) || activeGroup;
  if (group) drawStructure(m, model, color, tex, glow, group, opts && opts.layer);
  else emit(m, model, color, tex, glow);
}
function emit(m, model, color, tex, glow, group, first = 0, count = m.count) {
  if (glCache.mesh !== m) {
    gl.bindBuffer(gl.ARRAY_BUFFER, m.buf);
    for (const a of ATTRIBS) if (a.loc >= 0) gl.vertexAttribPointer(a.loc, a.size, gl.FLOAT, false, 32, a.off);
    glCache.mesh = m;
  }
  gl.uniformMatrix4fv(U.model, false, model);
  const useTex = tex ? 1 : 0;
  if (glCache.useTex !== useTex) { gl.uniform1f(U.useTex, useTex); glCache.useTex = useTex; }
  if (glCache.glow !== glow) { gl.uniform1f(U.glow, glow); glCache.glow = glow; }
  if (tex) gl.bindTexture(gl.TEXTURE_2D, tex);
  else {
    const c = glCache.color;
    if (c[0] !== color[0] || c[1] !== color[1] || c[2] !== color[2]) {
      gl.uniform3fv(U.color, color);
      c[0] = color[0]; c[1] = color[1]; c[2] = color[2];
    }
  }
  gl.drawArrays(gl.TRIANGLES, first, count);
  perfCount(count / 3, group);
}

// ---------------------------------------------------------------- light (B3)
// Light that adds instead of covering: sunbeams, stained glass, pools of colour
// on the floor. addLight() queues a draw (area-local model, like draw()); the
// loop draws the queue after the characters, depth-tested, without depth
// writes, colour added at `alpha` strength and the framebuffer's alpha kept at 1
// (the canvas never turns see-through). A queued piece follows its cut-away
// group and is left out of silhouettes, structure logs and offscreen passes.
const lightQueue = [];
let lightView = null;                    // world-space viewProj of this frame
let lightsMuted = false;                 // offscreen passes never draw the queue
function withoutLights(fn) {
  const before = lightsMuted;
  lightsMuted = true;
  try { return fn(); } finally { lightsMuted = before; }
}
function setLightView(m) { lightView = m || null; }
// filter = true: stained glass. What is behind is multiplied by the colour
// (white at alpha 0, the full colour at alpha 1) instead of having light added.
function addLight(m, model, color, alpha, group, filter = false) {
  if (lightsMuted || silhouetteColor || structureLog || !(alpha > 0)) return false;
  const g = group || activeGroup;
  if (g && cutawayState && cutawayState.hiddenGroups.has(g)) return false;
  const a = Math.min(1, alpha);
  lightQueue.push({ m, model, x: drawOrigin.x, y: drawOrigin.y, z: drawOrigin.z, filter: !!filter,
    color: filter ? color.map(v => 1 - a + a * v) : color, alpha: a });
  return true;
}
function drawLight() {
  if (!lightQueue.length || !lightView || !gl) { lightQueue.length = 0; return; }
  let at = null;
  gl.enable(gl.BLEND);
  gl.depthMask(false);
  try {
    // Glass first (it filters what is behind it), then the light it lets through.
    for (const filter of [true, false]) {
      if (filter) gl.blendFuncSeparate(gl.DST_COLOR, gl.ZERO, gl.ZERO, gl.ONE);
      else gl.blendFuncSeparate(gl.CONSTANT_ALPHA, gl.ONE, gl.ZERO, gl.ONE);
      for (const l of lightQueue) {
        if (l.filter !== filter) continue;
        const key = l.x + ',' + l.y + ',' + l.z;
        if (key !== at) { gl.uniformMatrix4fv(U.viewProj, false, mul(lightView, translate(l.x, l.y || 0, l.z))); at = key; }
        if (!filter) gl.blendColor(0, 0, 0, l.alpha);
        emit(l.m, l.model, l.color, null, 1, 'light');
      }
    }
  } finally {
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ZERO);
    gl.blendColor(0, 0, 0, 0);
    if (projection) gl.uniformMatrix4fv(U.viewProj, false, projection);
    lightQueue.length = 0;
  }
}

// ---------------------------------------------------------------- 3D depth photos (day 7)
// Photos with a depth half (photo-depth.js) are queued while a room draws and flushed in
// one program switch at its end. The eye is kept per frame in the current area's
// coordinates; drawOrigin turns it into the coordinates of whatever is being drawn now.
let depthEye = null, depthAreaOrigin = null, depthFocus = null;
function setDepthCamera(cam, area) {
  depthEye = cam && cam.eyeLocal ? cam.eyeLocal : null;
  depthAreaOrigin = area ? { x: area.x || 0, y: area.y || 0, z: area.z || 0 } : null;
  // In third-person the camera sits 8.6 m behind the kid; measure LOD from the closer
  // of the camera eye and the kid's eyes so walking up to a frame always shows 3D depth.
  depthFocus = typeof kid !== 'undefined' && kid
    ? { x: kid.x, y: (typeof inRoom === 'function' && inRoom() ? 0 : (typeof scene !== 'undefined' ? kidLocalY() : 0)) + 1.7, z: kid.z }
    : depthEye;
  if (typeof housePhotoDepth !== 'undefined' && housePhotoDepth.beginBatch) housePhotoDepth.beginBatch();
  // Day 8 portals also need the camera's own view and projection (point sizes, splat Jacobians).
  portalView = cam && cam.view ? cam.view : null;
  portalProj = cam && cam.proj ? cam.proj : null;
  if (typeof housePhotoPortal !== 'undefined' && housePhotoPortal.beginBatch) {
    housePhotoPortal.beginBatch();
    // Free portal GPU cache (~30 MB VRAM) as soon as the player leaves both 照片厅 and 回忆馆.
    const mayShowPortal = (typeof inRoom === 'function' && inRoom()) || (typeof scene === 'string' && scene === '回忆馆');
    if (!mayShowPortal && typeof housePhotoPortal.disposeCache === 'function' && housePhotoPortal.cacheInfo().size > 0) {
      housePhotoPortal.disposeCache(gl);
    }
  }
}
// The camera eye in the coordinates being drawn right now (read-only copy), or null.
function currentEyeLocal() {
  if (!depthEye) return null;
  const o = depthAreaOrigin;
  const dx = o ? drawOrigin.x - o.x : 0, dy = o ? drawOrigin.y - o.y : 0, dz = o ? drawOrigin.z - o.z : 0;
  return { x: depthEye.x - dx, y: depthEye.y - dy, z: depthEye.z - dz };
}
function currentFocusLocal() {
  if (!depthFocus) return null;
  const o = depthAreaOrigin;
  const dx = o ? drawOrigin.x - o.x : 0, dy = o ? drawOrigin.y - o.y : 0, dz = o ? drawOrigin.z - o.z : 0;
  return { x: depthFocus.x - dx, y: depthFocus.y - dy, z: depthFocus.z - dz };
}
function currentViewProj() {
  if (!projection) return null;
  const o = depthAreaOrigin;
  const dx = o ? drawOrigin.x - o.x : 0, dy = o ? drawOrigin.y - o.y : 0, dz = o ? drawOrigin.z - o.z : 0;
  return dx || dy || dz ? mul(projection, translate(dx, dy, dz)) : projection;
}
// The colour half of a packed photo for the plain program: a quad whose uvs stop short of the seam.
const depthQuads = {};
function depthQuad(depth) {
  if (depthQuads[depth]) return depthQuads[depth];
  const [u0, v0, u1, v1] = depth === 'lr' ? [0.002, 0, 0.498, 1] : [0, 0.002, 1, 0.498];
  const c = [[-A,-A,0], [A,-A,0], [A,A,0], [-A,A,0]], uv = [[u0, v1], [u1, v1], [u1, v0], [u0, v0]];
  const data = [];
  for (const i of [0, 1, 2, 0, 2, 3]) data.push(...c[i], 0, 0, 1, ...uv[i]);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
  glCache.mesh = null;
  return (depthQuads[depth] = { buf, count: 6 });
}
function drawDepthPlain(f) {
  draw(depthQuad(f.depth), mul(translate(f.x, f.y, f.z), scale(f.w, f.h, 1)), null, f.tex, f.glow, f.group ? { group: f.group } : undefined);
}
// Returns false only when the caller should draw the picture the old way (structure logs).
function queueDepthFrame(tex, texW, texH, depth, x, y, z, w, h, glow = 1) {
  if (typeof housePhotoDepth === 'undefined' || !housePhotoDepth.validDepth(depth) || structureLog) return false;
  const group = activeGroup;
  if (group && cutawayState && cutawayState.hiddenGroups.has(group)) return true;   // cut away with its wall
  const f = { tex, texW, texH, depth, x, y, z, w, h, glow, group };
  // Silhouettes and offscreen passes: the plain program, colour half only.
  const eye = silhouetteColor || lightsMuted ? null : currentEyeLocal(), viewProj = eye && currentViewProj();
  if (!eye || !viewProj) { drawDepthPlain(f); return true; }
  const foc = currentFocusLocal();
  const focusDist = foc ? Math.hypot(foc.x - x, foc.y - y, foc.z - z) : undefined;
  if (!housePhotoDepth.queueFrame({ ...f, eye, focusDist, viewProj })) drawDepthPlain(f);
  return true;
}
// One program switch for every queued frame, then the main program back.
function flushDepthFrames() {
  if (typeof housePhotoDepth === 'undefined' || !housePhotoDepth.pending()) return 0;
  let result = null;
  try {
    result = housePhotoDepth.flushBatch(gl, QUAD, { reduced: reducedMotion(), onDraw: g => perfCount(2, g) });
  } finally {
    resetGlCache();
  }
  for (const f of result.skipped) drawDepthPlain(f);
  return result.drawn;
}

// ---------------------------------------------------------------- 3D portal frames (day 8)
// Point clouds / Gaussian splats behind a stencil "magic window" (photo-portal.js). Queued
// like depth photos; near frames open the real 3D window, every other frame (far away, no
// stencil buffer, no WebGL 2, still loading) shows its 2D cover through the main program.
let portalView = null, portalProj = null;
const portalStencil = !!(gl && typeof gl.getContextAttributes === 'function' && (gl.getContextAttributes() || {}).stencil);
// The camera's view matrix in the coordinates being drawn right now (like currentViewProj()).
function currentView() {
  if (!portalView) return null;
  const o = depthAreaOrigin;
  const dx = o ? drawOrigin.x - o.x : 0, dy = o ? drawOrigin.y - o.y : 0, dz = o ? drawOrigin.z - o.z : 0;
  return dx || dy || dz ? mul(portalView, translate(dx, dy, dz)) : portalView;
}
function drawPortalPlain(f) {
  draw(QUAD, mul(translate(f.x, f.y, f.z), scale(f.w, f.h, 1)), null, f.tex, f.glow, f.group ? { group: f.group } : undefined);
}
// tex: the 2D cover texture; source: the H3D1 blob (or decoded scene); key: its cache key.
// Returns false only when the caller should draw the picture the old way (structure logs).
function queuePortalFrame(tex, source, key, x, y, z, w, h, glow = 1) {
  if (typeof housePhotoPortal === 'undefined' || structureLog) return false;
  const group = activeGroup;
  if (group && cutawayState && cutawayState.hiddenGroups.has(group)) return true;   // cut away with its wall
  const f = { tex, source, key: key || source, x, y, z, w, h, glow, group };
  const eye = silhouetteColor || lightsMuted || !source ? null : currentEyeLocal();
  const viewProj = eye && currentViewProj(), view = eye && currentView();
  if (!eye || !viewProj || !view || !portalProj || !tex) { if (tex) drawPortalPlain(f); return true; }
  const foc = currentFocusLocal();
  const focusDist = foc ? Math.hypot(foc.x - x, foc.y - y, foc.z - z) : undefined;
  if (!housePhotoPortal.queueFrame({ ...f, eye, focusDist, viewProj, view, proj: portalProj })) drawPortalPlain(f);
  return true;
}
// Every queued portal of the room: the near ones through the stencil, the rest as covers.
function flushPortalFrames() {
  if (typeof housePhotoPortal === 'undefined' || !housePhotoPortal.pending()) return 0;
  let result = null;
  try {
    result = housePhotoPortal.flushBatch(gl, QUAD, { stencil: portalStencil, viewportW: canvas.width, viewportH: canvas.height,
      onDraw: g => perfCount(2, g) });
  } finally {
    resetGlCache();
  }
  for (const f of result.skipped) drawPortalPlain(f);
  return result.drawn;
}

const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
const box = (x, y, z, w, h, d, c, glow, opts) =>
  draw(CUBE, mul(translate(x, y, z), scale(w, h, d)), rgb(c), null, glow, opts);

// Static scenery shares the main shader. Each material occupies a contiguous
// vertex range in one buffer. Faces use the same CCW winding as CUBE.
const BATCH_BOX = BOX_FACES.map(([, points]) => points);
const BATCH_ROOF = [
  [[-A,-A,A], [A,-A,A], [0,A,A]],
  [[A,-A,-A], [-A,-A,-A], [0,A,-A]],
  [[-A,-A,-A], [-A,-A,A], [0,A,A], [0,A,-A]],
  [[A,-A,A], [A,-A,-A], [0,A,-A], [0,A,A]],
  BOX_FACES[5][1],
];
// A flat 12-sided disc facing +z (d only has to be positive): the soft halos of lanterns.js.
const BATCH_DISC = Array.from({ length: 12 }, (_, k) => [[0, 0, 0],
  ...[k, k + 1].map(i => [A * Math.cos(i * Math.PI / 6), A * Math.sin(i * Math.PI / 6), 0])]);
const BATCH_SHAPES = new Map([['box', BATCH_BOX], ['roof', BATCH_ROOF], ['gable', BATCH_ROOF], ['disc', BATCH_DISC]]);
const BATCH_IDENTITY = translate(0, 0, 0);

// Scratch corners and vertex orders: moving batches are packed every frame.
const PACK = new Float64Array(12), PACK_TRI = [0, 1, 2], PACK_QUAD = [0, 1, 2, 0, 2, 3];
const PACK_UV = [[0, 1], [1, 1], [1, 0], [0, 0]];
// Items to interleaved vertices, one contiguous range per material (colour + glow).
function packBatchItems(items) {
  const materials = new Map();
  for (const { type = 'box', x, y, z, w, h, d, color, rx = 0, ry = 0, rz = 0, glow = 0 } of items) {
    const faces = BATCH_SHAPES.get(type);
    const tint = typeof color === 'string' && /^#[\da-f]{6}$/i.test(color) ? rgb(color) :
      (Array.isArray(color) || ArrayBuffer.isView(color)) && color.length === 3 ? Array.from(color) : [];
    if (!faces || ![x, y, z, w, h, d, rx, ry, rz, glow].every(Number.isFinite) ||
        Math.min(w, h, d) <= 0 || glow < 0 || glow > 1 ||
        tint.length !== 3 || !tint.every(v => Number.isFinite(v) && v >= 0 && v <= 1)) {
      throw new TypeError('Invalid static batch item');
    }

    const key = [...tint, glow].join(',');
    if (!materials.has(key)) materials.set(key, { color: tint, glow, data: [] });
    const { data } = materials.get(key);
    const c = Math.cos(rz), s = Math.sin(rz);
    const rotation = rx || ry || rz ? chain(new Float32Array([c,s,0,0, -s,c,0,0, 0,0,1,0, 0,0,0,1]), rotY(ry), rotX(rx)) : BATCH_IDENTITY;
    for (const face of faces) {
      const n = face.length;
      for (let i = 0; i < n; i++) {
        const a = face[i][0] * w, b = face[i][1] * h, c = face[i][2] * d;
        for (let k = 0; k < 3; k++) PACK[i * 3 + k] = rotation[k]*a + rotation[4 + k]*b + rotation[8 + k]*c;
      }
      const ux = PACK[3] - PACK[0], uy = PACK[4] - PACK[1], uz = PACK[5] - PACK[2];
      const vx = PACK[6] - PACK[0], vy = PACK[7] - PACK[1], vz = PACK[8] - PACK[2];
      const nx = uy*vz - uz*vy, ny = uz*vx - ux*vz, nz = ux*vy - uy*vx, len = Math.hypot(nx, ny, nz);
      for (const i of n === 3 ? PACK_TRI : PACK_QUAD) {
        data.push(PACK[i * 3] + x, PACK[i * 3 + 1] + y, PACK[i * 3 + 2] + z, nx / len, ny / len, nz / len,
          PACK_UV[i][0], PACK_UV[i][1]);
      }
    }
  }
  const ranges = [];
  const vertices = new Float32Array(Array.from(materials.values()).reduce((size, m) => size + m.data.length, 0));
  let offset = 0;
  for (const { color, glow, data } of materials.values()) {
    vertices.set(data, offset);
    ranges.push({ color, glow, first: offset / 8, count: data.length / 8 });
    offset += data.length;
  }
  return { vertices, ranges };
}

function createStaticBatch(items) {
  if (!Array.isArray(items)) throw new TypeError('createStaticBatch expects an array');
  if (!items.length || !gl?.createBuffer || !gl.bindBuffer || !gl.bufferData) return null;
  const { vertices, ranges } = packBatchItems(items);
  const buf = gl.createBuffer();
  if (!buf) return null;
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  glCache.mesh = null;
  gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
  return { buf, count: vertices.length / 8, ranges };
}

// Scenery that moves: the same packing into one buffer that is refilled each frame and
// only reallocated when it has to grow (cap, in vertices). Draw it like a static batch;
// with a single material it is also a plain mesh for addLight().
function createDynamicBatch() {
  if (!gl?.createBuffer || !gl.bindBuffer || !gl.bufferData) return null;
  const buf = gl.createBuffer();
  return buf ? { buf, count: 0, cap: 0, ranges: [] } : null;
}
function updateDynamicBatch(batch, items) {
  if (!Array.isArray(items)) throw new TypeError('updateDynamicBatch expects an array');
  if (!batch?.buf) return null;
  const { vertices, ranges } = packBatchItems(items), count = vertices.length / 8;
  if (count) {
    gl.bindBuffer(gl.ARRAY_BUFFER, batch.buf);
    glCache.mesh = null;
    if (count <= batch.cap) gl.bufferSubData(gl.ARRAY_BUFFER, 0, vertices);
    else { gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.DYNAMIC_DRAW); batch.cap = count; }
  }
  batch.count = count;
  batch.ranges = ranges;
  return batch;
}

function drawBatch(batch, model = BATCH_IDENTITY, glow = 0, opts) {
  if (!batch?.buf || !gl?.drawArrays || structureLog) return 0;
  const group = opts?.group || activeGroup;
  if (group && opts?.layer !== 'base' && cutawayState?.hiddenGroups.has(group)) return 0;
  for (const range of batch.ranges) {
    emit(batch, model, silhouetteColor || opts?.override || range.color, null,
      silhouetteColor ? 1 : range.glow + (1 - range.glow) * glow, group, range.first, range.count);
  }
  return batch.ranges.length;
}

const anisotropy = gl?.getExtension?.('EXT_texture_filter_anisotropic') ||
  gl?.getExtension?.('WEBKIT_EXT_texture_filter_anisotropic') ||
  gl?.getExtension?.('MOZ_EXT_texture_filter_anisotropic');
const maxAnisotropy = anisotropy
  ? Math.min(8, gl.getParameter?.(anisotropy.MAX_TEXTURE_MAX_ANISOTROPY_EXT)) : 0;

// Text and pictures are painted on a 2D canvas, then used as a texture.
function paint(w, h, fn) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  fn(c.getContext('2d'), w, h);
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  if (maxAnisotropy > 1) {
    gl.texParameterf?.(gl.TEXTURE_2D, anisotropy.TEXTURE_MAX_ANISOTROPY_EXT, maxAnisotropy);
  }
  return t;
}

function label(x, w, h, lines, bg) {
  x.fillStyle = bg; x.fillRect(0, 0, w, h);
  x.strokeStyle = '#fff'; x.lineWidth = 10; x.strokeRect(5, 5, w - 10, h - 10);
  x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillStyle = '#fff';
  for (const [str, size, y] of lines) {
    x.font = `bold ${size}px "Trebuchet MS", sans-serif`;
    x.fillText(str, w / 2, y, w - 30);
  }
}

// ---------------------------------------------------------------- the room

const SPACING = 4, PER_ROW = 5;
const slots = [...GAMES, null];                  // null = the "coming soon" spot
const cols = Math.min(slots.length, PER_ROW);
const rows = Math.ceil(slots.length / PER_ROW);
const HALF_W = Math.max(9, cols * SPACING / 2 + 2);
const BACK = -6 - (rows - 1) * 5, FRONT_Z = 6;

const machines = slots.map((game, i) => {
  const row = Math.floor(i / PER_ROW);
  const inRow = Math.min(PER_ROW, slots.length - row * PER_ROW);
  const x = (i % PER_ROW - (inRow - 1) / 2) * SPACING;
  const z = -3.5 - row * 5;
  const color = game ? game.color : '#777788';
  const title = game ? game.title : 'Coming soon';
  return {
    game, x, z, color,
    sign: paint(512, 128, (c, w, h) => label(c, w, h, [[title, 60, h / 2 + 3]], color)),
    screen: paint(256, 256, (c, w, h) => label(c, w, h,
      [[game ? game.icon : '?', 100, 82], [game ? game.subtitle : 'new game here', 28, 168]],
      game ? '#12122a' : '#2a2a36')),
  };
});

const banner = paint(1024, 128, (c, w, h) =>
  label(c, w, h, [['★  GAME ROOM  ★', 80, h / 2 + 4]], '#7a2ea8'));

// y / level: height and floor in the two-storey hall (house-levels.js); 0 everywhere else.
const kid = { x: 0, y: 0, z: 2, level: 0, face: Math.PI, walk: 0, moving: false,
  jumpY: 0, vy: 0, coyote: 0, jumpBuffer: 0, landImpact: 0, vx: 0, vz: 0 };
const JUMP_G = -20, JUMP_V0 = 6.5, COYOTE_S = 0.085;
function clearJump() { kid.jumpY = kid.vy = kid.coyote = kid.jumpBuffer = kid.landImpact = 0; kid.vx = kid.vz = 0; }
let near = null, playing = false, clock = 0;
let menuOpen = true;                     // the saved-worlds menu (saves.js)

function drawRoom() {
  if (typeof gameRoomDecor !== 'undefined') return gameRoomDecor.drawRoom();
  const depth = FRONT_Z - BACK;
  for (let x = -WALL, i = 0; x < WALL; x += 2, i++) {
    const w = Math.min(2, WALL - x);
    for (let z = BACK, j = 0; z < FRONT_Z; z += 2, j++) {
      const d = Math.min(2, FRONT_Z - z);
      box(x + w / 2, -0.1, z + d / 2, w, 0.2, d, (i + j) & 1 ? '#e8d9b5' : '#c9a66b');
    }
  }
  cutGroup('game-north', () => {
    box(0, 2.5, BACK - 0.2, HALF_W * 2 + 2, 5, 0.4, '#5b6fc4');
    draw(QUAD, mul(translate(0, 4.2, BACK + 0.02), scale(9, 1.1, 1)), null, banner, 1);
  });
  box(-WALL, 2.5, BACK + depth / 2, 0.4, 5, depth, '#4a5aa8', 0, { group: 'game-west' });
}

function drawMachine(m) {
  const active = m === near;
  box(m.x, 0.06, m.z + 1.4, 2.2, 0.1, 1.2, active ? '#fff27a' : m.color, active ? 1 : 0);
  box(m.x, 0.55, m.z, 1.8, 1.1, 1.2, m.color);
  box(m.x, 1.75, m.z - 0.15, 1.8, 1.3, 0.9, '#22222c');
  draw(QUAD, mul(translate(m.x, 1.75, m.z + 0.32), scale(1.4, 1.1, 1)), null, m.screen, 1);
  box(m.x, 1.12, m.z + 0.55, 1.8, 0.12, 0.5, '#333340');
  box(m.x - 0.35, 1.3, m.z + 0.6, 0.08, 0.28, 0.08, '#cccccc');
  box(m.x - 0.35, 1.46, m.z + 0.6, 0.18, 0.18, 0.18, '#e52521');
  box(m.x + 0.25, 1.21, m.z + 0.6, 0.18, 0.08, 0.18, '#ffd23f', 1);
  box(m.x + 0.55, 1.21, m.z + 0.6, 0.18, 0.08, 0.18, '#2fd0ff', 1);
  box(m.x, 2.75, m.z - 0.15, 2.1, 0.7, 1, m.color);
  const lift = active ? Math.sin(clock * 6) * 0.06 : 0;
  draw(QUAD, mul(translate(m.x, 2.75 + lift, m.z + 0.37), scale(2, 0.55, 1)), null, m.sign, 1);
}

// The kid is a stack of boxes; arms and legs swing from their top ends.
// only = 'head' draws the head alone (visibility sampling).
// The kid's height in the drawn area: stairs, gallery and ramp in the hall; wings are flat.
function kidLocalY() {
  return (scene === '大厅' && Number.isFinite(kid.y) ? kid.y : 0) + (kid.jumpY || 0);
}
// Headroom above the current floor (m): the most a jump may rise.
function jumpCeiling() {
  if (scene === '大厅' && kid.z > 21.5) return 3.0;
  if (scene === '影院' && kid.x > 6.4) return 1.95;
  if (typeof nearbyDoor === 'function') {
    const d = nearbyDoor();
    if (d && typeof doorway === 'function' && typeof currentArea === 'function') {
      const a = currentArea();
      if (a && Number.isFinite(a.x) && Number.isFinite(a.z)) {
        const v = doorway(d, kid.x + a.x, kid.z + a.z)[1];
        if (Math.abs(v) < 0.7) return 1.85;
      }
    }
  }
  if (scene === '大厅' && kid.level === 0 && (Math.abs(kid.x) > 4.2 || kid.z < -18 || kid.z > 17.5)) return 2.8;
  return 2.6;
}
// Soft muffled footstep tick: audio is created only after the first user gesture.
let stepCtx = null, stepGesture = false, stepSide = 0;
if (typeof addEventListener === 'function') {
  for (const t of ['pointerdown', 'keydown', 'touchstart']) addEventListener(t, () => { stepGesture = true; }, { capture: true, passive: true });
}
function footstep() {
  if (!stepGesture) return;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    stepCtx ||= new AC();
    if (stepCtx.state === 'suspended') { stepCtx.resume(); return; }
    const t = stepCtx.currentTime, o = stepCtx.createOscillator(), g = stepCtx.createGain(), f = stepCtx.createBiquadFilter();
    stepSide ^= 1;
    o.type = 'triangle'; o.frequency.setValueAtTime(stepSide ? 92 : 80, t); o.frequency.exponentialRampToValueAtTime(46, t + 0.08);
    f.type = 'lowpass'; f.frequency.value = 260;
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.035, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.1);
    o.connect(f); f.connect(g); g.connect(stepCtx.destination); o.start(t); o.stop(t + 0.12);
  } catch {}
}
let lastStride = 0, lastWalkSeen = 0;
// Outside the glass door the hall prompt names the storybook town instead.
function outdoorPrompt() {
  if (scene !== '大厅' || typeof prompt_ === 'undefined' || !prompt_) return;
  // Beside a door E still means the door, so its prompt stays.
  const wish = typeof houseLanterns !== 'undefined' ? houseLanterns?.action?.() : null;
  if (wish && !(typeof nearbyDoor === 'function' && nearbyDoor())) { prompt_.textContent = wish.prompt; return; }
  const hifi = typeof houseStereo !== 'undefined' ? houseStereo.action?.() : null;
  if (hifi && !(typeof nearbyDoor === 'function' && nearbyDoor())) { prompt_.textContent = hifi.prompt; return; }
  if (kid.z > 21.5) prompt_.textContent = '绘本小镇 · 室外 · 走回玻璃门进大厅 · H 地图';
  else if (kid.level === 1 && prompt_.textContent.startsWith('中央大厅')) prompt_.textContent = '二楼回廊 · 走近门按 E 或点击门 · 楼梯下楼';
}
function drawKid(only) {
  const shirt = world?.shirt || '#e52521';
  const seated = kid.seated;
  const yOff = seated ? (seated.y - 0.56) : kidLocalY() + (kid.moving ? Math.abs(Math.sin(kid.walk))*.06 : 0);
  const base = chain(translate(kid.x, yOff, kid.z), rotY(kid.face));
  const part = (x, y, z, w, h, d, c) =>
    draw(CUBE, chain(base, translate(x, y, z), scale(w, h, d)), rgb(c));
  const limb = (x, y, len, angle, c, end) => {
    const joint = chain(base, translate(x, y, 0), rotX(angle));
    draw(CUBE, chain(joint, translate(0, -len / 2, 0), scale(0.2, len, 0.22)), rgb(c));
    draw(CUBE, chain(joint, translate(0, -len, 0.04), scale(0.22, 0.16, 0.3)), rgb(end));
  };
  const air = !seated && kid.jumpY > 0.06;
  const swing = !seated && kid.moving && !air ? Math.sin(kid.walk) * 0.7 : 0;
  const legL = seated ? -1.42 : air ? -0.5 : swing;
  const legR = seated ? -1.42 : air ? -0.3 : -swing;
  const armL = seated ? -0.32 : air ? -1.1 : -swing;
  const armR = seated ? -0.32 : air ? -1.1 : swing;
  if (only !== 'head') {
    limb(-0.15, 0.62, 0.55, legL, '#2447c9', '#6b3a12');
    limb(0.15, 0.62, 0.55, legR, '#2447c9', '#6b3a12');
    part(0, 0.92, 0, 0.58, 0.62, 0.34, shirt);
    limb(-0.39, 1.18, 0.48, armL, shirt, '#ffc796');
    limb(0.39, 1.18, 0.48, armR, shirt, '#ffc796');
  }
  part(0, 1.5, 0, 0.56, 0.52, 0.5, '#ffc796');
  part(-0.12, 1.54, 0.26, 0.07, 0.1, 0.02, '#16121c');
  part(0.12, 1.54, 0.26, 0.07, 0.1, 0.02, '#16121c');
  part(0, 1.39, 0.26, 0.16, 0.04, 0.02, '#b0402a');
  part(0, 1.72, -0.04, 0.62, 0.2, 0.56, '#6b3a12');
  part(0, 1.84, 0, 0.6, 0.14, 0.54, '#ffd23f');
  part(0, 1.8, 0.34, 0.4, 0.05, 0.22, '#ffd23f');
}

// ---------------------------------------------------------------- playing

function open(machine) {
  if (machine.game.builtin === 'starcatch' && typeof starCatch !== 'undefined') {
    clearKeys();
    starCatch.open();
    return;
  }
  playing = true;
  clearKeys();
  document.getElementById('name').textContent = machine.game.title;
  player.hidden = false;
  frameEl.src = machine.game.url;
}

function close() {
  playing = false;
  clearKeys();
  player.hidden = true;
  frameEl.src = 'about:blank';       // stops the game's sound and loop
  window.focus();
}

frameEl.addEventListener('load', () => { if (playing) frameEl.contentWindow.focus(); });
document.getElementById('back').addEventListener('click', close);
addEventListener('message', e => {
  if (playing && e.source === frameEl.contentWindow && e.data === 'arcade:exit') close();
});

// ---------------------------------------------------------------- movement

const keys = new Set();
let destination = null, projection;
const clearKeys = () => {
  keys.clear();
  clearJump();
  destination = null;
  if (typeof resetPointers === 'function') resetPointers();
  if (typeof touchPad !== 'undefined') touchPad.reset();
};
addEventListener('blur', clearKeys);
addEventListener('keyup', e => keys.delete(e.code));
addEventListener('keydown', e => {
  // Overlay handlers (cinema, webroom, multiplayer) that already consumed Esc must never
  // fall through to room navigation.
  if (e.defaultPrevented) return;
  if (e.code === 'Escape') {
    // Holding Esc must never chain from cursor unlock / dialog close into leaving the room.
    if (e.repeat) { e.preventDefault(); return; }
    // Mouse-look (home.js): the first Esc only frees the cursor, never also leaves the room.
    if (typeof window !== 'undefined' && window.houseIsPointerLocked?.()) {
      e.preventDefault();
      window.houseUnlockPointer?.();
      return;
    }
    // Multiplayer dialogs dismiss even when focus rests on document.body.
    if (typeof houseNet !== 'undefined' && houseNet.handleEscape?.()) {
      e.preventDefault();
      return;
    }
    // Docked overhead Hall music screen parks on Escape even before overlayOpen() early-return.
    if (typeof houseStereo !== 'undefined' && houseStereo.isOpen?.()) {
      e.preventDefault();
      houseStereo.handleEscape?.();
      return;
    }
  }
  if (document.getElementById('desk').open || switching || (typeof mediaRooms!=='undefined' && mediaRooms.overlayOpen())) return;
  if (playing) { if (e.code === 'Escape') close(); return; }
  if (menuOpen) { if (e.code === 'Escape') closeMenu(); return; }
  if (e.code === 'KeyM' && !e.repeat && !e.metaKey && !e.ctrlKey && shown < 0) { showMenu(); return; }
  if (shown >= 0) { viewerKey(e); return; }
  // Camera keys (B1a). Never with a modifier, so browser and editor shortcuts
  // (Ctrl+Z, Cmd+Q ...) are left alone. They do not cancel a click-to-walk.
  if (['KeyQ', 'KeyZ', 'KeyX', 'Home'].includes(e.code)) {
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    if (e.code === 'Home') e.preventDefault();
    if (e.code === 'KeyQ' || e.code === 'KeyZ') keys.add(e.code);
    else if (!e.repeat) cameraRig.recenter(firstPerson);
    return;
  }
  destination = null;
  if (e.code === 'KeyH' && !e.metaKey && !e.ctrlKey) return houseMap();
  if (kid.seated && e.code === 'Escape' && typeof houseCinema !== 'undefined' && houseCinema.standUp) {
    houseCinema.standUp(); return;
  }
  if (scene && e.code === 'Escape') return travel('大厅');
  if (e.code === 'Escape') galleryEscape();
  if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
  if (e.code === 'Enter') e.preventDefault();
  if (e.repeat) return;
  if (e.code === 'KeyV' && !e.metaKey && !e.ctrlKey) { toggleView(); return; }
  if (e.code === 'Space') {
    const tag = e.target && e.target.tagName;
    if (!(tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'BUTTON') &&
        !menuOpen && !desk.open && shown < 0 && !playing && !switching) {
      e.preventDefault();
      if (kid.seated) {
        if (typeof houseCinema !== 'undefined' && houseCinema.standUp) houseCinema.standUp(false); else kid.seated = null;
      } else kid.jumpBuffer = 0.11;
    }
    return;
  }
  if (['KeyE','Enter'].includes(e.code) && nearbyDoor()) return toggleDoor(nearbyDoor());
  // A lantern in the hands goes before anything else E could do; the wish tree and a due
  // lantern come after the rooms' own uses. preventDefault keeps this "e" out of the wish field.
  const wish = e.code === 'KeyE' && typeof houseLanterns !== 'undefined' ? houseLanterns?.action?.() : null;
  if (wish?.kind === 'release') { e.preventDefault(); houseLanterns.performAction(); return; }
  if (e.code === 'KeyE' && typeof houseStereo !== 'undefined' && houseStereo.action?.()) { e.preventDefault(); houseStereo.openDesk(); return; }
  if (['KeyE','Enter'].includes(e.code) && typeof mediaRooms!=='undefined' &&
    (mediaRooms.engine(scene) || scene==='大厅' && mediaRooms.nearbyPortal(kid.x,kid.z))) return useScene();
  if (e.code==='KeyE' && (scene==='音乐室' || scene==='编程室' || scene==='花园' || byChair())) return useScene();
  if (galleryKey(e)) return;
  if (wish) { e.preventDefault(); houseLanterns.performAction(); return; }
  if ((e.code === 'KeyP' || e.code === 'KeyE') && typeof companion !== 'undefined' && companion.tryPet()) return;
  keys.add(e.code);
  if (e.code !== 'Enter') return;
  if (scene) return useScene();
  if (near && near.game) open(near);
  else galleryEnter();
});

const machineBlocks = (x,z) => machines.some(m => Math.abs(x - m.x) < 1.35 && z > m.z - 1 && z < m.z + 1.1);

function stepJump(dt) {
  const grounded = !(kid.jumpY > 0) && !(kid.vy > 0);
  kid.coyote = grounded ? COYOTE_S : Math.max(0, kid.coyote - dt);
  kid.jumpBuffer = Math.max(0, kid.jumpBuffer - dt);
  if (kid.jumpBuffer > 0 && kid.coyote > 0 && !kid.seated) {
    kid.vy = JUMP_V0; kid.jumpY = 1e-4; kid.jumpBuffer = 0; kid.coyote = 0;
  }
  if (!(kid.jumpY > 0) && !(kid.vy > 0)) { kid.jumpY = 0; kid.vy = 0; return; }
  kid.vy += JUMP_G * dt;
  kid.jumpY += kid.vy * dt;
  const maxJump = jumpCeiling();
  if (kid.jumpY >= maxJump && kid.vy > 0) { kid.jumpY = maxJump; kid.vy = 0; return; }
  if (kid.jumpY <= 0) {
    if (kid.vy < -1.5) kid.landImpact = Math.abs(kid.vy);
    kid.jumpY = 0; kid.vy = 0;
  }
}
function update(dt) {
  if (menuOpen || desk.open) clearJump();
  if (switching || menuOpen || desk.open || shown >= 0 || (typeof mediaRooms!=='undefined' && mediaRooms.overlayOpen())) return;     // between two rooms, or in the menu
  const held = (...c) => c.some(k => keys.has(k) || touchPad.held(k)) ? 1 : 0;
  // Q looks up, Z looks down (first person: pitch, third person: elevation).
  cameraRig.lookUp((held('KeyQ') - held('KeyZ')) * cameraRig.LOOK_SPEED * dt, firstPerson);
  let [dx, dz] = walkDirection(held, dt);
  if (kid.seated) {
    if (dx || dz || destination) {
      if (typeof houseCinema !== 'undefined' && houseCinema.standUp) houseCinema.standUp(!!destination);
      else kid.seated = null;
    } else {
      kid.moving = false;
      if (scene) { scenePrompt(); outdoorPrompt(); }
      return;
    }
  }
  if (destination) {
    // Clicks on another floor of the hall walk over the stairs (house-levels.js); a
    // waypoint is only a stop on the way, the destination stays until it is reached.
    const L = typeof houseLevels !== 'undefined' && scene === '大厅' && !inRoom() ? houseLevels : null;
    const goal = L ? L.waypoint(kid, destination) || destination : destination;
    dx = goal.x - kid.x;
    dz = goal.z - kid.z;
    if (Math.hypot(dx,dz) < .12 && goal === destination) { destination = null; dx = dz = 0; }
  }
  stepJump(dt);
  kid.moving = !!(dx || dz);
  // First person without a click target: velocity eases in and out (tauAccel 0.090 / tauDecel 0.080 s).
  const inertia = firstPerson && !destination && !kid.seated;
  let glide = false, mdx = dx, mdz = dz, step = 0;
  const speed = held('ShiftLeft', 'ShiftRight') ? 9 : 4.5;
  if (inertia) {
    const len = Math.hypot(dx, dz) || 1;
    const tx = kid.moving ? dx / len * speed : 0, tz = kid.moving ? dz / len * speed : 0;
    const k = 1 - Math.exp(-dt / (kid.moving ? 0.090 : 0.080));
    kid.vx += (tx - kid.vx) * k; kid.vz += (tz - kid.vz) * k;
    if (!kid.moving && Math.hypot(kid.vx, kid.vz) < 0.04) kid.vx = kid.vz = 0;
    glide = !kid.moving && (kid.vx !== 0 || kid.vz !== 0);
    if (kid.moving || glide) { mdx = kid.vx; mdz = kid.vz; step = dt; }
  } else {
    kid.vx = kid.vz = 0;
    if (kid.moving) step = speed * dt / Math.hypot(dx, dz);
  }
  if (kid.moving || glide) {
    const oldX = kid.x, oldZ = kid.z;
    if (glide) { dx = mdx; dz = mdz; }
    else if (inertia) { dx = mdx; dz = mdz; }
    if (inRoom()) {
      kid.x = clamp(kid.x+dx*step,WALL+.6,galleryEnd()-.5);
      kid.z = clamp(kid.z+dz*step,GZ+.8,FRONT_Z-.5);
      // The museum balustrade in front of 3D portal photos (gallery.js), only across its own span.
      if (typeof galleryRailClamp === 'function') galleryRailClamp(oldX, oldZ);
    } else {
      walkHouse(dx*step,0);
      walkHouse(0,dz*step);
    }
    // Seen from behind, turn smoothly toward the walking direction, the short way
    // round. In first person the arrow keys do the turning instead.
    if (!firstPerson) {
      const turn = Math.atan2(dx, dz) - kid.face;
      kid.face += Math.atan2(Math.sin(turn), Math.cos(turn)) * Math.min(1, dt * 14);
    }
    if (kid.moving) {
      kid.walk += dt * 11;
      if (!(kid.jumpY > 0.02)) {
        const stride = Math.floor(kid.walk / Math.PI);
        if (stride !== lastStride) { lastStride = stride; footstep(); }
      }
    }
    if (oldX === kid.x && oldZ === kid.z) { destination = null; kid.vx = kid.vz = 0; }
    if (kid.moving && !scene && kid.x>WALL) galleryStep(dz / Math.hypot(dx, dz));
  }
  if (scene) { scenePrompt(); outdoorPrompt(); return; }
  // The closest machine in front of the kid lights up.
  const dist = m => Math.hypot(kid.x - m.x, kid.z - m.z - 1.4);
  const closest = machines.reduce((a, b) => dist(b) < dist(a) ? b : a);
  near = kid.z > closest.z && dist(closest) < 2.3 && inSight(closest.x, closest.z) ? closest : null;
  const msg = galleryPrompt() ??
    (!near ? 'Arrows or WASD to walk. Play a game, or press H for the map'
    : near.game ? `Press ENTER to play ${near.game.title}` : 'A new game will go here soon!');
  if (prompt_.textContent !== msg) prompt_.textContent = msg;
}

let motionQuery;
function reducedMotion() {
  if (motionQuery === undefined) motionQuery = typeof matchMedia === 'function'
    ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  return !!(motionQuery && motionQuery.matches);
}

// The sky goes first, behind everything: own program, no depth test or writes.
// resetGlCache() puts the main program and its attribute arrays back.
function drawSky(cam) {
  if (typeof houseSky === 'undefined') return;
  try {
    if (houseSky.draw(gl, cam, { time: clock, reduced: cam.reduced })) perfCount(1, 'sky');
  } finally {
    gl.depthMask(true);
    resetGlCache();
  }
}

let last = performance.now();
const mix = (a, b, t) => a + (b - a) * t;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// Everything solid in the current frame, without the characters.
function drawScenery() {
  if (inRoom()) {
    const o = typeof galleryOrigin === 'function' ? galleryOrigin() : { x: 0, z: 0 };
    setDrawOrigin(o.x, o.z);
    drawGallery();
    // The front wall and ceiling: always through the kid's eyes; from behind,
    // only when the cut-away can take them down.
    if (firstPerson || cutawayState) drawIndoors();
    setDrawOrigin();
  } else drawHouse();
}
// The kid's and Tuanzi's colours when seen through furniture.
const TUANZI_SHADE = [0.98, 0.76, 0.54];
const kidShade = () => rgb(world?.shirt || '#e52521').map((v, i) => mix(v, [1, 0.87, 0.64][i], 0.55));
function currentRoomName() {
  if (scene) return scene;
  return typeof currentArea === 'function' ? (currentArea()?.name || '') : '';
}
let lastFrameDt = 0;
function drawCharacters() {
  const tuanzi = !inRoom() && !mediaArea(currentArea().name) && typeof companion !== 'undefined';
  // With the camera pulled in to the kid's head, the kid is left out.
  const showKid = !firstPerson && !cutawayState?.nearHidden &&
    !(typeof houseWebRoom !== 'undefined' && houseWebRoom.isWallDocked?.()) &&
    !(typeof houseCinema !== 'undefined' && houseCinema.isWallDocked?.()) &&
    !(typeof houseStereo !== 'undefined' && houseStereo.isWallDocked?.());
  if (showKid && !kid.seated && cutawayState?.furnitureOccluded) {
    drawSilhouette(kidShade(), drawKid);
    if (tuanzi) drawSilhouette(TUANZI_SHADE, () => companion.draw());
  }
  if (tuanzi) companion.draw();
  if (showKid) drawKid();
  if (typeof houseAvatars !== 'undefined' && houseAvatars.draw) {
    houseAvatars.draw(lastFrameDt, currentRoomName(), typeof houseNet !== 'undefined' && houseNet.currentSub ? houseNet.currentSub() : -1);
  }
}

let wallCutoutOn = false;
function setWallCutoutClass(active) {
  const on = !!active;
  if (on === wallCutoutOn) return;
  wallCutoutOn = on;
  if (typeof document !== 'undefined' && document.documentElement?.classList) {
    document.documentElement.classList.toggle('wall-cutout', on);
  }
}
// Punches a depth-tested transparent (0,0,0,0) portal through the WebGL canvas
// so parked 3D wall media behind the canvas is cleanly occluded by closer 3D objects.
function punchWallCutout(cutout) {
  if (!cutout || !gl || !projection || !(cutout.w > 0 && cutout.h > 0)) return;
  gl.uniformMatrix4fv(U.viewProj, false, projection);
  gl.enable(gl.DEPTH_TEST);
  gl.depthFunc(gl.LEQUAL);
  gl.depthMask(false);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ZERO, gl.ZERO);
  try {
    emit(QUAD, chain(translate(cutout.x, cutout.y, cutout.z), rotY(cutout.ry || 0), rotX(cutout.rx || 0), scale(cutout.w, cutout.h, 1)), [0, 0, 0], null, 1, 'cutout');
  } finally {
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ZERO);
  }
}

function loop(now) {
  const dt = Math.min((now - last) / 1000, 0.05);
  lastFrameDt = dt;
  last = now;
  const frameStart = performance.now();
  perfBegin();
  touchPad.refresh();
  if (!playing) {
    clock += dt;
    perfPhase('ui', () => {
      update(dt);
      if (typeof companion !== 'undefined' && !mediaArea(currentArea().name)) companion.tick(dt);
      if (!switching && !menuOpen && !inRoom()) updateDoors(dt);
      lobbyButton.hidden = menuOpen || scene === '大厅' || shown >= 0;
      cameraRig.setReducedMotion(reducedMotion());
      const walkDelta = kid.walk - lastWalkSeen; lastWalkSeen = kid.walk;
      cameraRig.update(dt, { firstPerson, moving: kid.moving, walk: walkDelta, speed: Math.hypot(kid.vx, kid.vz),
        jumpY: kid.jumpY, landed: kid.landImpact });
      kid.landImpact = 0;
    });
    const dpr = renderDpr();
    const w = Math.round(canvas.clientWidth * dpr);
    const h = Math.round(canvas.clientHeight * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    gl.viewport(0, 0, w, h);
    gl.clearColor(0.09, 0.08, 0.18, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | (gl.STENCIL_BUFFER_BIT || 0));
    // One camera rig for both views (camera-rig.js). It works in world space and
    // hands back area-local matrices, so projection keeps its old meaning.
    cameraRig.setEyeHeight?.(kid.seated?.eyeY ?? (inRoom() && kid.jumpY ? 1.7 + kid.jumpY : undefined));
    // Optical telephoto in front of a 3D portal photo (gallery.js); 1 everywhere else.
    if (typeof galleryFovScale === 'function' && cameraRig.setFovScale) cameraRig.setFovScale(galleryFovScale(w / h));
    let cam = cameraRig.frame({ firstPerson, x: kid.x, y: inRoom() ? 0 : kidLocalY(), z: kid.z, face: kid.face,
      area: inRoom() ? null : currentArea(), aspect: w / h, dt });
    // Cut-away and spring arm (house.js): may pull the eye in and hide walls.
    if (typeof houseCutaway !== 'undefined') cam = houseCutaway.apply(cam, dt);
    if (typeof houseWebRoom !== 'undefined' && houseWebRoom.dockCamera) {
      cam = houseWebRoom.dockCamera(cam, w / h, dt) || cam;
    }
    if (typeof houseCinema !== 'undefined' && houseCinema.dockCamera) {
      cam = houseCinema.dockCamera(cam, w / h, dt) || cam;
    }
    if (typeof houseStereo !== 'undefined' && houseStereo.dockCamera) {
      cam = houseStereo.dockCamera(cam, w / h, dt) || cam;
    }
    projection = cam.viewProj;
    // Dispatch parked 3D wall quad BEFORE WebGL draw calls so AppKit's presentation-sync
    // callback pairs this frame's TV transform with this exact WebGL RemoteLayerTree commit.
    let wallCutout = null;
    if (typeof houseWebRoom !== 'undefined' && houseWebRoom.syncWallViewport) {
      wallCutout = houseWebRoom.syncWallViewport(projection, canvas.clientWidth, canvas.clientHeight) || wallCutout;
    }
    if (typeof houseCinema !== 'undefined' && houseCinema.syncWallViewport) {
      wallCutout = houseCinema.syncWallViewport(projection, canvas.clientWidth, canvas.clientHeight) || wallCutout;
    }
    if (typeof houseStereo !== 'undefined' && houseStereo.syncWallViewport) {
      wallCutout = houseStereo.syncWallViewport(projection, canvas.clientWidth, canvas.clientHeight) || wallCutout;
    }
    setDepthCamera(cam, inRoom() || typeof currentArea !== 'function' ? null : currentArea());
    perfPhase('scene', () => drawSky(cam));
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.uniformMatrix4fv(U.viewProj,false,projection);
    lightQueue.length = 0;
    lightView = null;
    perfPhase(inRoom() ? 'scene' : 'house', drawScenery);
    perfPhase('kid', drawCharacters);
    perfPhase(inRoom() ? 'scene' : 'house', drawLight);
    if (wallCutout) {
      punchWallCutout(wallCutout);
      gl.flush?.();
    }
    setWallCutoutClass(!!wallCutout);
    if (typeof window !== 'undefined' && typeof window.__housePostFrame === 'function') {
      const cb = window.__housePostFrame; window.__housePostFrame = null; try { cb(canvas); } catch {}
    }
    if (typeof houseNet !== 'undefined' && houseNet.tick) {
      houseNet.tick(dt, {
        room: currentRoomName(), x: kid.x, z: kid.z, lv: kid.level === 1 ? 1 : 0, yaw: kid.face, moving: kid.moving,
        seatId: kid.seated?.id || null, vp: projection, vw: canvas.clientWidth, vh: canvas.clientHeight,
      });
    }
  } else {
    setWallCutoutClass(false);
  }
  perfEnd(performance.now() - frameStart);
  requestAnimationFrame(loop);
}
// gallery.js starts the loop, once both rooms are ready.
