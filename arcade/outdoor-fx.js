'use strict';
// Outdoor atmosphere for the town: light by the hour, material classes,
// contact shadows, a horizon skirt and one batched particle draw.
//   houseOutdoorFX.computeLighting(hour)   pure; feeds the outdoor uniforms of room.js
//   houseOutdoorFX.matFromHex(color)       pure; '#rrggbb' or [r, g, b] in 0..1
//   houseOutdoorFX.drawSkirt / drawShadows / drawParticles   one draw call each
// All coordinates are house-world metres (the space of `base` in drawHouse).
// GLSL ES 1.00, own programs. Every draw ends in resetGL(), which hands the main
// program and attribute arrays back through room.js resetGlCache().
// Without a gl (bare Node vm) the state part works and every draw returns 0.
const houseOutdoorFX = (() => {
  const GROUND_Y = -1.2;
  const MAT = Object.freeze({ DEFAULT: 0, GRASS: 1, COBBLE: 2, PLASTER: 3, WOOD: 4, ROOF: 5, WATER: 6, FOLIAGE: 7, GLASS: 8 });

  const finite = v => typeof v === 'number' && isFinite(v);
  const num = (v, d) => finite(v) ? v : d;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const lerp3 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
  const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const norm3 = v => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
  const wrapHour = h => ((num(Number(h), 12) % 24) + 24) % 24;

  // ---------------------------------------------------------------- materials
  // A guess from colour alone. setMat() in room.js overrides it where it is wrong.
  function toRgb(c) {
    if (typeof c === 'string') {
      const m = /^#?([\da-f]{6})$/i.exec(c);
      if (!m) return null;
      const v = parseInt(m[1], 16);
      return [(v >> 16 & 255) / 255, (v >> 8 & 255) / 255, (v & 255) / 255];
    }
    if (c && c.length >= 3 && finite(c[0]) && finite(c[1]) && finite(c[2])) return [c[0], c[1], c[2]];
    return null;
  }
  function classify(r, g, b) {
    const hi = Math.max(r, g, b), lo = Math.min(r, g, b), chroma = hi - lo, l = (hi + lo) / 2;
    if (chroma < 0.08) return l > 0.82 ? MAT.PLASTER : l >= 0.3 ? MAT.COBBLE : MAT.DEFAULT;
    const s = chroma / Math.max(1e-6, 1 - Math.abs(2 * l - 1));
    let h = hi === r ? (g - b) / chroma : hi === g ? 2 + (b - r) / chroma : 4 + (r - g) / chroma;
    h = (h * 60 + 360) % 360;
    if (h >= 66 && h < 168) return l < 0.42 ? MAT.FOLIAGE : MAT.GRASS;
    if (h >= 168 && h < 230) return l < 0.25 ? MAT.ROOF : l > 0.88 ? MAT.PLASTER : MAT.WATER;
    if (h >= 230 && h < 300) return l < 0.45 ? MAT.ROOF : MAT.DEFAULT;
    if (h >= 300 && h < 345) return l > 0.5 ? MAT.FOLIAGE : MAT.DEFAULT;       // blossom
    if (h >= 36 && h < 54 && s > 0.95 && l > 0.62 && l < 0.82) return MAT.GLASS; // lit window amber
    if (l >= 0.72) return MAT.PLASTER;
    if (h < 20 || h >= 345) return l < 0.22 ? MAT.WOOD : s > 0.35 ? MAT.ROOF : l < 0.5 ? MAT.WOOD : MAT.PLASTER;
    if (s < 0.3 && l >= 0.45) return MAT.COBBLE;                                // sand and warm stone
    return l < 0.62 ? MAT.WOOD : MAT.PLASTER;
  }
  const matCache = new Map();
  function matFromHex(color) {
    const c = toRgb(color);
    if (!c) return MAT.DEFAULT;
    const key = Math.round(clamp(c[0], 0, 1) * 255) * 65536 + Math.round(clamp(c[1], 0, 1) * 255) * 256 +
      Math.round(clamp(c[2], 0, 1) * 255);
    let m = matCache.get(key);
    if (m === undefined) {
      if (matCache.size > 4096) matCache.clear();
      m = classify(clamp(c[0], 0, 1), clamp(c[1], 0, 1), clamp(c[2], 0, 1));
      matCache.set(key, m);
    }
    return m;
  }

  // ---------------------------------------------------------------- lighting
  const fog = { start: 30, full: 130 };   // metres from the eye; the fog is complete at `full`
  function setFog(o) {
    if (o && finite(o.start)) fog.start = Math.max(0, o.start);
    if (o && finite(o.full)) fog.full = o.full;
    fog.full = Math.max(fog.full, fog.start + 1);
    lastLight = null;
  }
  function phaseFactors(h) {               // same curves as the setSkyTint call in house.js
    const dusk = Math.max(smooth(16.8, 18.4, h) * (1 - smooth(18.6, 20.2, h)),
      smooth(5.0, 6.2, h) * (1 - smooth(6.4, 7.8, h)));
    const night = h >= 18.8 ? smooth(18.8, 20.6, h) : h < 6.4 ? 1 - smooth(4.8, 6.4, h) : 0;
    return { dusk, night };
  }
  function fallbackSky(h) {
    const { dusk, night } = phaseFactors(h);
    const mix = (day, dsk, ngt) => lerp3(lerp3(day, dsk, dusk), ngt, night);
    const a = h >= 6 && h <= 19 ? (h - 6) / 13 * Math.PI : Math.PI * (1 + ((h - 19 + 24) % 24) / 11);
    return {
      sunDir: norm3([Math.cos(a), Math.sin(a) * 0.95, -0.42]),
      moonDir: norm3([-Math.cos(a), -Math.sin(a) * 0.95, -0.42]),
      zenith: mix([0.247, 0.561, 0.886], [0.29, 0.31, 0.62], [0.039, 0.067, 0.2]),
      horizon: mix([0.765, 0.91, 0.984], [0.965, 0.635, 0.69], [0.145, 0.2, 0.416]),
      sunColor: mix([1, 0.973, 0.894], [1, 0.604, 0.447], [1, 0.851, 0.627]),
      ambient: lerp(lerp(1, 0.6, dusk), 0.34, night),
    };
  }
  let lastLight = null;
  function computeLighting(hour) {
    const h = wrapHour(hour);
    if (lastLight && lastLight.hour === h) return lastLight;
    let s = null;
    try { if (typeof houseSky !== 'undefined' && houseSky && houseSky.skyState) s = houseSky.skyState(h); } catch { s = null; }
    if (!s || !s.horizon || !s.zenith || !s.sunDir) s = fallbackSky(h);
    const { dusk, night } = phaseFactors(h);
    const moonDir = s.moonDir || [-s.sunDir[0], -s.sunDir[1], s.sunDir[2]];
    const amb = num(s.ambient, 1), level = 0.3 + 0.7 * amb;

    // One key light: the sun, or the moon. Each fades to nothing at the horizon,
    // so the swap between them is never visible. A low key is lifted a little.
    const sunUp = smooth(0, 0.25, s.sunDir[1]), moonUp = smooth(0, 0.25, moonDir[1]);
    const isSun = s.sunDir[1] >= 0, d = isSun ? s.sunDir : moonDir;
    const key = norm3([d[0], Math.max(d[1], 0.25), d[2]]);
    const sc = s.sunColor || [1, 0.97, 0.9], sunPower = 0.64 * sunUp * (0.65 + 0.35 * amb), moonPower = 0.28 * moonUp;
    const sunCol = isSun ? sc.map(v => v * sunPower) : [0.48 * moonPower, 0.58 * moonPower, 0.88 * moonPower];

    // Sky fill: airy, balanced Ghibli daylight hemisphere fill + warm sunlit meadow bounce (zero noon blowout).
    const tint = lerp3(s.zenith, s.horizon, 0.46);
    const lum = Math.max(0.02, tint[0] * 0.3 + tint[1] * 0.59 + tint[2] * 0.11);
    const hueMix = 0.30 + 0.16 * night;
    const skyCol = tint.map(v => lerp(1, v / lum, hueMix) * 0.58 * level);
    const cool = lerp3([1, 1, 1], [0.78, 0.92, 1.35], night);
    const groundCol = [0.90, 0.95, 0.78].map((v, i) => v * 0.43 * level * cool[i]);

    lastLight = Object.freeze({
      hour: h, sunDir: key, sunCol, skyCol, groundCol,
      fogCol: [s.horizon[0], s.horizon[1], s.horizon[2]],
      fogDensity: 0.0085 + 0.002 * dusk + 0.0025 * night,
      fogStart: fog.start, fogFull: fog.full,
      nightFactor: night, duskFactor: dusk, glowWarmth: Math.max(dusk, night),
    });
    return lastLight;
  }

  // The eye is the one point with clip x = y = w = 0, so any perspective
  // viewProj gives it back, in the space that matrix takes as input.
  function cameraFromViewProj(m) {
    if (!m || m.length < 16) return [0, 0, 0];
    const a = m[0], b = m[4], c = m[8], d = m[1], e = m[5], f = m[9], g = m[3], h = m[7], i = m[11];
    const p = -m[12], q = -m[13], r = -m[15];
    const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
    if (!finite(det) || Math.abs(det) < 1e-9) return [0, 0, 0];
    return [
      (p * (e * i - f * h) - b * (q * i - f * r) + c * (q * h - e * r)) / det,
      (a * (q * i - f * r) - p * (d * i - f * g) + c * (d * r - q * g)) / det,
      (a * (e * r - q * h) - b * (d * r - q * g) + p * (d * h - e * g)) / det,
    ];
  }
  function prefersReduced() {
    try { return typeof matchMedia === 'function' && !!matchMedia('(prefers-reduced-motion: reduce)').matches; }
    catch { return false; }
  }
  // 1 while the holiday snow lies (holiday-christmas.js), else 0.
  const winter = () => typeof houseChristmas !== 'undefined' && houseChristmas.isEnabled?.() ? 1 : 0;
  function now() {
    const ms = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
    return ms / 1000 % 3600;
  }

  // ---------------------------------------------------------------- GL plumbing
  let store = null;                        // { gl, programs, buffers }
  const usable = gl => !!gl && typeof gl.createProgram === 'function' && typeof gl.drawArrays === 'function';
  function storeFor(gl) {
    if (!store || store.gl !== gl) { store = { gl, programs: {}, buffers: {} }; shadowsDirty = particlesDirty = true; }
    return store;
  }
  // Call after webglcontextrestored: every GL object is rebuilt on the next draw.
  function invalidate() { store = null; shadowsDirty = particlesDirty = true; }

  function program(gl, name, vs, fs, attribs, uniforms) {
    const cache = storeFor(gl).programs;
    if (name in cache) return cache[name];
    cache[name] = null;                    // a failed build is not retried every frame
    try {
      const p = gl.createProgram();
      for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
        const s = gl.createShader(type);
        gl.shaderSource(s, src);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
        gl.attachShader(p, s);
      }
      attribs.forEach(([attr], i) => gl.bindAttribLocation(p, i, attr));
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
      const u = {};
      for (const k of uniforms) u[k] = gl.getUniformLocation(p, k);
      cache[name] = { p, u, attribs, stride: attribs.reduce((n, a) => n + a[1], 0) * 4 };
    } catch (err) {
      if (typeof console !== 'undefined' && console.warn) console.warn('outdoor-fx ' + name + ': ' + (err && err.message));
    }
    return cache[name];
  }
  function bind(gl, prog, bufferName, data, usage) {
    const buffers = storeFor(gl).buffers;
    if (typeof gl.bindVertexArray === 'function') gl.bindVertexArray(null);
    gl.useProgram(prog.p);
    const fresh = !buffers[bufferName];
    if (fresh) buffers[bufferName] = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffers[bufferName]);
    if (fresh || data) gl.bufferData(gl.ARRAY_BUFFER, data, usage);
    let off = 0;
    prog.attribs.forEach(([, size], i) => {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, size, gl.FLOAT, false, prog.stride, off);
      off += size * 4;
    });
  }
  function resetGL(gl, prog, previous) {
    if (prog) prog.attribs.forEach((_, i) => gl.disableVertexAttribArray(i));
    if (typeof resetGlCache === 'function') resetGlCache();
    else if (previous !== undefined) gl.useProgram(previous);
  }
  // resetGlCache() knows the main program. Only ask GL (a slow query) without it.
  const previousProgram = gl =>
    typeof resetGlCache === 'function' || typeof gl.getParameter !== 'function' ? undefined : gl.getParameter(gl.CURRENT_PROGRAM);

  // ---------------------------------------------------------------- horizon skirt
  // sky.js paints a void colour below the horizon, which shows as a band where
  // the town ground stops. This flat ring sits at backdrop depth (behind every
  // real surface, no depth write) and fades to the horizon colour.
  const skirt = { x: 0, z: 24, inner: 40, y: -2.2 };
  function setSkirt(o) {
    for (const k of ['x', 'z', 'inner', 'y']) if (o && finite(o[k])) skirt[k] = o[k];
    if (store) delete store.buffers.skirt;
  }
  const SKIRT_VS = `
attribute vec3 aPos;
uniform mat4 uViewProj;
varying vec3 vPos;
void main() {
  vPos = aPos;
  vec4 c = uViewProj * vec4(aPos, 1.0);
  gl_Position = vec4(c.xy, c.w * 0.99999, c.w);
}`;
  const SKIRT_FS = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform vec3 uCam, uFogCol, uMeadow;
uniform vec2 uFogRange;
varying vec3 vPos;
void main() {
  float d = distance(vPos.xz, uCam.xz);
  float f = smoothstep(uFogRange.x, uFogRange.y, d);
  gl_FragColor = vec4(mix(uMeadow, uFogCol, f), 1.0);
}`;
  function skirtVertices() {
    const out = [], N = 32, rings = [Math.max(1, skirt.inner), Math.max(1, skirt.inner) + 80, 600, 4000];
    const at = (r, k) => {
      const a = k / N * Math.PI * 2;
      out.push(skirt.x + Math.cos(a) * r, skirt.y, skirt.z + Math.sin(a) * r);
    };
    for (let i = 0; i + 1 < rings.length; i++) for (let k = 0; k < N; k++) {
      const a = rings[i], b = rings[i + 1];
      at(a, k); at(b, k + 1); at(b, k);
      at(a, k); at(a, k + 1); at(b, k + 1);
    }
    return new Float32Array(out);
  }
  let skirtCount = 0;
  function drawSkirt(gl, viewProj, hour) {
    if (!usable(gl) || !viewProj) return 0;
    const prev = previousProgram(gl);
    const prog = program(gl, 'skirt', SKIRT_VS, SKIRT_FS, [['aPos', 3]], ['uViewProj', 'uCam', 'uFogCol', 'uMeadow', 'uFogRange']);
    if (!prog) return 0;
    let data = null;
    if (!storeFor(gl).buffers.skirt) { data = skirtVertices(); skirtCount = data.length / 3; }
    const L = computeLighting(hour);
    bind(gl, prog, 'skirt', data, gl.STATIC_DRAW);
    const up = L.sunDir[1];
    gl.uniformMatrix4fv(prog.u.uViewProj, false, viewProj);
    gl.uniform3fv(prog.u.uCam, cameraFromViewProj(viewProj));
    gl.uniform3fv(prog.u.uFogCol, L.fogCol);
    gl.uniform3fv(prog.u.uMeadow, (winter() ? [0.80, 0.86, 0.95] : [0.48, 0.62, 0.36]).map((v, i) => Math.min(1, v * (L.skyCol[i] + L.sunCol[i] * up))));
    gl.uniform2fv(prog.u.uFogRange, [L.fogStart, L.fogFull]);
    gl.depthMask(false);
    try { gl.drawArrays(gl.TRIANGLES, 0, skirtCount); }
    finally { gl.depthMask(true); resetGL(gl, prog, prev); }
    return 1;
  }

  // ---------------------------------------------------------------- contact shadows
  // Two sources share one buffer: addShadow() entries that stay, and footprints
  // collected again each frame from the batches that were really drawn (so
  // hidden zones and moving things are right without any registration).
  const REC = 7, MAX_FRAME = 2048, MAX_FIXED = 1024;
  const fixed = [];
  const frameRec = new Float32Array(MAX_FRAME * REC);
  let frameCount = 0, frameDrawn = 0, shadowsDirty = true, shadowVerts = 0;

  // feather (metres) is optional: how wide the soft edge is, inside rx / rz.
  function addShadow(x, z, rx, rz, alpha = 0.36, y = -1.16, feather = Math.min(1.4, 0.6 * Math.min(rx, rz))) {
    if (![x, z, rx, rz, alpha, y, feather].every(finite) || rx <= 0 || rz <= 0 || alpha <= 0) return false;
    if (fixed.length >= MAX_FIXED) return false;
    fixed.push([x, z, rx, rz, Math.min(1, alpha), y, clamp(feather, 0.01, Math.min(rx, rz))]);
    shadowsDirty = true;
    return true;
  }
  function clearShadows() { fixed.length = 0; frameCount = 0; shadowsDirty = true; }

  // Remember which items of a batch could stand on the ground. Keyed by the GL
  // buffer, so the batch object itself does not change.
  let footprints = new WeakMap();
  function noteBatch(buf, items) {
    if (!buf || typeof buf !== 'object' || !Array.isArray(items)) return 0;
    let low = Infinity;
    for (const i of items) if (i && i.h >= 0.45) low = Math.min(low, i.y - i.h / 2);
    let list = [];
    for (const i of items) {
      if (!i || !(i.h >= 0.45) || i.type === 'disc') continue;
      const bottom = i.y - i.h / 2;
      if (Math.abs(bottom - GROUND_Y) > 0.6 && Math.abs(bottom - low) > 0.6) continue;
      const c = Math.abs(Math.cos(i.ry || 0)), s = Math.abs(Math.sin(i.ry || 0));
      list.push({ x: i.x, z: i.z, bottom, top: i.y + i.h / 2, rx: (i.w * c + i.d * s) / 2, rz: (i.w * s + i.d * c) / 2 });
    }
    // Big ones first, then drop whatever stands inside one already kept.
    list.sort((a, b) => b.rx * b.rz - a.rx * a.rz);
    const kept = [];
    for (const f of list) {
      if (kept.length >= 512) break;
      if (f.rx * f.rz <= 100 && kept.some(k => k.rx * k.rz <= 100 && Math.abs(k.bottom - f.bottom) < 0.5 &&
        Math.abs(f.x - k.x) + f.rx <= k.rx + 0.3 && Math.abs(f.z - k.z) + f.rz <= k.rz + 0.3)) continue;
      kept.push(f);
    }
    list = kept;
    footprints.set(buf, list);
    return list.length;
  }
  function beginFrame() { frameCount = 0; }
  // m: column-major model matrix. Assumes yaw + scale + move, like the town uses.
  function frameFootprints(buf, m) {
    const list = buf && typeof buf === 'object' ? footprints.get(buf) : null;
    if (!list || !m) return;
    for (const f of list) {
      if (frameCount >= MAX_FRAME) return;
      const bottom = m[5] * f.bottom + m[13], top = m[5] * f.top + m[13];
      if (Math.abs(bottom - GROUND_Y) > 0.5 || top < GROUND_Y + 0.45) continue;
      const hx = Math.abs(m[0]) * f.rx + Math.abs(m[8]) * f.rz, hz = Math.abs(m[2]) * f.rx + Math.abs(m[10]) * f.rz;
      if (hx * hz > 100 || Math.max(hx, hz) < 0.1) continue;   // terrain slabs, or wires
      const small = Math.min(hx, hz) < 0.45;                   // posts and trunks: a tighter, lighter pool
      const grow = small ? 0.45 : 0.8, rx = hx + grow, rz = hz + grow;
      const rec = [m[0] * f.x + m[8] * f.z + m[12], m[2] * f.x + m[10] * f.z + m[14], rx, rz,
        small ? 0.24 : 0.36, -1.16, Math.min(1.4, 0.8 * Math.min(rx, rz))];
      const at = frameCount * REC;
      for (let k = 0; k < REC; k++) {
        const before = frameRec[at + k];
        frameRec[at + k] = rec[k];
        if (frameRec[at + k] !== before) shadowsDirty = true;
      }
      frameCount++;
    }
  }

  const SHADOW_VS = `
attribute vec3 aPos;
attribute vec2 aCorner;
attribute vec4 aExt;
uniform mat4 uViewProj;
uniform vec2 uFade;
varying vec2 vCorner;
varying vec4 vExt;
void main() {
  vCorner = aCorner;
  vec4 c = uViewProj * vec4(aPos, 1.0);
  float a = aExt.z * (1.0 - smoothstep(uFade.x, uFade.y, c.w));
  vExt = vec4(aExt.x, aExt.y, a, aExt.w);
  gl_Position = c;
}`;
  const SHADOW_FS = `
precision mediump float;
uniform vec4 uTint;
varying vec2 vCorner;
varying vec4 vExt;
void main() {
  vec2 q = max(abs(vCorner) - (vExt.xy - vec2(vExt.w)), vec2(0.0));
  float d = length(q) / max(vExt.w, 0.01);
  float a = (1.0 - smoothstep(0.0, 1.0, d)) * vExt.z * uTint.a;
  if (a < 0.004) discard;
  gl_FragColor = vec4(uTint.rgb, a);
}`;
  // Two triangles, counter-clockwise seen from above.
  const CORNERS = [[-1, -1], [-1, 1], [1, 1], [-1, -1], [1, 1], [1, -1]];
  function shadowVertices() {
    const total = fixed.length + frameCount, out = new Float32Array(total * 6 * 9);
    let o = 0;
    const put = (r, at) => {
      for (const [cx, cz] of CORNERS) {
        const u = cx * r[at + 2], v = cz * r[at + 3];
        out[o++] = r[at] + u; out[o++] = r[at + 5]; out[o++] = r[at + 1] + v;
        out[o++] = u; out[o++] = v;
        out[o++] = r[at + 2]; out[o++] = r[at + 3]; out[o++] = r[at + 4]; out[o++] = r[at + 6];
      }
    };
    for (const r of fixed) put(r, 0);
    for (let i = 0; i < frameCount; i++) put(frameRec, i * REC);
    return out;
  }
  function drawShadows(gl, viewProj, hour) {
    if (!usable(gl) || !viewProj || !(fixed.length + frameCount)) return 0;
    const prev = previousProgram(gl);
    const prog = program(gl, 'shadow', SHADOW_VS, SHADOW_FS, [['aPos', 3], ['aCorner', 2], ['aExt', 4]], ['uViewProj', 'uFade', 'uTint']);
    if (!prog) return 0;
    if (frameCount !== frameDrawn) shadowsDirty = true;
    const data = shadowsDirty || !storeFor(gl).buffers.shadow ? shadowVertices() : null;
    if (data) shadowVerts = data.length / 9;
    const L = computeLighting(hour === undefined ? 12 : hour);
    bind(gl, prog, 'shadow', data, gl.DYNAMIC_DRAW);
    shadowsDirty = false; frameDrawn = frameCount;
    gl.uniformMatrix4fv(prog.u.uViewProj, false, viewProj);
    gl.uniform2fv(prog.u.uFade, [L.fogStart, lerp(L.fogStart, L.fogFull, 0.7)]);
    const t = lerp3([0.10, 0.11, 0.08], [0.03, 0.04, 0.12], Math.max(L.nightFactor, 0.5 * L.duskFactor));
    gl.uniform4fv(prog.u.uTint, [t[0], t[1], t[2], 1 - 0.25 * L.nightFactor]);
    const offset = typeof gl.polygonOffset === 'function';
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
    gl.depthMask(false);
    if (offset) { gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-1, -2); }
    try { gl.drawArrays(gl.TRIANGLES, 0, shadowVerts); }
    finally {
      if (offset) { gl.polygonOffset(0, 0); gl.disable(gl.POLYGON_OFFSET_FILL); }
      gl.depthMask(true);
      gl.disable(gl.BLEND);
      resetGL(gl, prog, prev);
    }
    return 1;
  }

  // ---------------------------------------------------------------- particles
  const TYPES = Object.freeze({ petals: 0, fireflies: 1, embers: 2, birds: 3, mist: 4 });
  const MAX_POINTS = 4096;
  const emitters = [];
  let particlesDirty = true, pointCount = 0;

  // Birds pass exactly through these three stops, on a closed quadratic B-spline.
  const ROUTE = Object.freeze([[-34, 4, 32], [0, 11.5, 52], [11.5, 24, 78]].map(Object.freeze));
  const ROUTE_CONTROL = ROUTE.map(p => p.map((v, k) => (v - 0.125 * (ROUTE[0][k] + ROUTE[1][k] + ROUTE[2][k])) / 0.625));

  // bounds: { min: [x, y, z], max: [x, y, z] } or [x0, y0, z0, x1, y1, z1].
  // Birds fly the route; their bounds only give the spread around it (max - min).
  function addEmitter(type, bounds, count) {
    if (!Object.prototype.hasOwnProperty.call(TYPES, type) || !bounds) return false;
    const a = Array.isArray(bounds) ? bounds.slice(0, 3) : bounds.min, b = Array.isArray(bounds) ? bounds.slice(3, 6) : bounds.max;
    if (!a || !b || a.length !== 3 || b.length !== 3 || ![...a, ...b].every(finite)) return false;
    const used = emitters.reduce((n, e) => n + e.count, 0);
    const n = Math.min(Math.floor(num(count, 0)), MAX_POINTS - used);
    if (n <= 0) return false;
    emitters.push({ type, count: n, min: a.map((v, i) => Math.min(v, b[i])), size: a.map((v, i) => Math.abs(b[i] - v)) });
    particlesDirty = true;
    return true;
  }
  function clearEmitters(type) {
    for (let i = emitters.length - 1; i >= 0; i--) if (type === undefined || emitters[i].type === type) emitters.splice(i, 1);
    particlesDirty = true;
  }
  function particleVertices() {
    let seed = 0x4a15;                     // fixed seed: the same sky every visit
    const rnd = () => {
      seed = seed + 0x6D2B79F5 | 0;
      let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
    const out = [];
    for (const e of emitters) for (let i = 0; i < e.count; i++) {
      out.push(rnd(), rnd(), rnd(), TYPES[e.type], ...e.min, ...e.size);
    }
    return new Float32Array(out);
  }

  const POINT_VS = `
attribute vec4 aSeed;
attribute vec3 aMin;
attribute vec3 aSize;
uniform mat4 uViewProj;
uniform float uTime, uPx, uDusk, uNight, uSnow;
uniform vec3 uRoute0, uRoute1, uRoute2;
varying vec4 vCol;
varying vec4 vShape;
void main() {
  vec3 r = aSeed.xyz;
  float ty = aSeed.w;
  float T = 6.2831853;
  vec3 p = aMin + aSize * r;
  vec4 col = vec4(1.0);
  float size = 0.1;
  float add = 0.0;
  float phase = 0.0;
  float glowing = clamp(uDusk + uNight, 0.0, 1.0);
  float reach = 1.0;

  if (ty < 0.5) {
    float fall = fract(r.y + uTime * (0.022 + 0.018 * r.x));
    p.y = aMin.y + aSize.y * (1.0 - fall);
    p.x += sin(uTime * 0.7 + r.z * T) * 0.7 + sin(uTime * 0.23 + r.x * T) * 1.4;
    p.z += cos(uTime * 0.55 + r.x * T) * 0.6;
    phase = uTime * (0.8 + r.z) + r.x * T;
    size = 0.13 + 0.07 * r.z;
    col = vec4(mix(vec3(1.0, 0.74, 0.80), vec3(1.0, 0.90, 0.91), r.x), 0.9);
    col.rgb *= mix(vec3(1.0), vec3(1.0, 0.84, 0.80), uDusk);
    col.rgb = mix(col.rgb, vec3(0.93, 0.96, 1.0), uSnow);          // petals are snowflakes in winter
    col.a *= smoothstep(0.0, 0.08, fall) * (1.0 - smoothstep(0.92, 1.0, fall)) * (1.0 - uNight);
  } else if (ty < 1.5) {
    p.x += sin(uTime * 0.31 + r.y * T) * 1.3 + sin(uTime * 0.83 + r.z * T) * 0.35;
    p.y += sin(uTime * 0.47 + r.x * T) * 0.4;
    p.z += cos(uTime * 0.27 + r.x * T) * 1.3;
    float pulse = 0.5 + 0.5 * sin(uTime * (1.1 + r.x) + r.z * T);
    size = 0.26 + 0.12 * pulse;
    col = vec4(1.0, 0.82, 0.36, (0.15 + 0.85 * pulse * pulse) * glowing);
    add = 1.0;
  } else if (ty < 2.5) {
    float up = fract(r.y + uTime * (0.09 + 0.06 * r.x));
    p.y = aMin.y + aSize.y * up;
    p.x += sin(uTime * 1.3 + r.z * T) * 0.22 * (0.4 + up);
    p.z += cos(uTime * 1.1 + r.x * T) * 0.22 * (0.4 + up);
    size = mix(0.15, 0.06, up);
    col = vec4(mix(vec3(1.0, 0.78, 0.36), vec3(1.0, 0.38, 0.14), up), 0.0);
    col.a = smoothstep(0.0, 0.1, up) * (1.0 - up) * (0.25 + 0.75 * glowing);
    add = 1.0;
  } else if (ty < 3.5) {
    float s = fract(r.x + uTime * 0.0065) * 3.0;
    float leg = floor(s);
    float f = s - leg;
    vec3 a = uRoute2;
    vec3 b = uRoute0;
    vec3 c = uRoute1;
    if (leg > 1.5) { a = uRoute1; b = uRoute2; c = uRoute0; }
    else if (leg > 0.5) { a = uRoute0; b = uRoute1; c = uRoute2; }
    p = a * (0.5 * (1.0 - f) * (1.0 - f)) + b * (0.5 + f * (1.0 - f)) + c * (0.5 * f * f);
    float turn = uTime * mix(0.32, 0.14, glowing) + r.y * T;
    p += vec3(cos(turn), 0.0, sin(turn)) * (0.35 + 0.65 * r.z) * aSize * 0.5;
    p.y += (r.y - 0.5) * aSize.y + sin(uTime * 0.6 + r.z * T) * 0.5;
    phase = sin(uTime * (5.0 + 2.0 * r.z) + r.y * T);
    size = mix(0.95, 1.25, glowing);
    vec3 paper = vec3(1.0, 0.96, 0.86);
    vec3 flame = vec3(1.0, 0.72, 0.32);
    col = vec4(mix(paper, flame, glowing), 0.96);
    add = 0.55 * glowing;
    reach = 0.0;
  } else {
    float up = fract(r.y + uTime * (0.05 + 0.04 * r.z));
    p.y = aMin.y + aSize.y * up;
    p.x += (r.x - 0.5) * aSize.x * 0.5 * up + sin(uTime * 0.4 + r.z * T) * 0.3;
    p.z += (r.z - 0.5) * aSize.z * 0.5 * up;
    size = 0.9 + 1.7 * up;
    col = vec4(mix(vec3(0.95, 0.98, 1.0), vec3(0.42, 0.50, 0.72), uNight), 0.0);
    col.a = 0.20 * smoothstep(0.0, 0.18, up) * (1.0 - up);
  }

  vec4 clip = uViewProj * vec4(p, 1.0);
  col.a *= 1.0 - reach * smoothstep(45.0, 110.0, clip.w);
  col.a *= smoothstep(0.4, 1.4, clip.w);
  vCol = col;
  vShape = vec4(ty, phase, add, glowing);
  if (col.a < 0.01 || clip.w < 0.1) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 1.0;
  } else {
    gl_Position = clip;
    gl_PointSize = clamp(uPx * size / clip.w, 1.5, 96.0);
  }
}`;
  // Premultiplied output: alpha 0 with colour adds light, alpha 1 covers.
  const POINT_FS = `
precision mediump float;
varying vec4 vCol;
varying vec4 vShape;
void main() {
  vec2 q = gl_PointCoord * 2.0 - 1.0;
  float ty = vShape.x;
  float d = length(q);
  float a = 0.0;
  if (ty < 0.5) {
    float c = cos(vShape.y);
    float s = sin(vShape.y);
    vec2 k = vec2(c * q.x - s * q.y, s * q.x + c * q.y);
    a = 1.0 - smoothstep(0.72, 0.98, abs(k.x) * 1.55 + abs(k.y));
  } else if (ty < 2.5) {
    float halo = max(1.0 - d, 0.0);
    a = halo * halo * 0.6 + (1.0 - smoothstep(0.14, 0.34, d));
  } else if (ty < 3.5) {
    float x = abs(q.x);
    float wing = q.y + vShape.y * 0.5 * x * (1.5 - x) - 0.05;
    float thick = 0.20 * (1.0 - x) + 0.02;
    float bird = (1.0 - smoothstep(thick * 0.6, thick, abs(wing))) * (1.0 - smoothstep(0.86, 0.98, x));
    vec2 b = vec2(q.x * (2.5 + 0.7 * q.y), q.y * 1.9);
    float body = 1.0 - smoothstep(0.78, 1.0, length(b));
    float halo = max(1.0 - d, 0.0);
    float lantern = max(body, halo * halo * 0.55);
    a = mix(bird, lantern, vShape.w);
  } else {
    float soft = max(1.0 - d, 0.0);
    a = soft * soft * (3.0 - 2.0 * soft);
  }
  a = clamp(a, 0.0, 1.0) * vCol.a;
  if (a < 0.006) discard;
  gl_FragColor = vec4(vCol.rgb * a, a * (1.0 - vShape.z));
}`;
  function drawParticles(gl, viewProj, time, hour, reduced) {
    if (!usable(gl) || !viewProj || !emitters.length) return 0;
    const prev = previousProgram(gl);
    const prog = program(gl, 'points', POINT_VS, POINT_FS, [['aSeed', 4], ['aMin', 3], ['aSize', 3]],
      ['uViewProj', 'uTime', 'uPx', 'uDusk', 'uNight', 'uSnow', 'uRoute0', 'uRoute1', 'uRoute2']);
    if (!prog) return 0;
    const data = particlesDirty || !storeFor(gl).buffers.points ? particleVertices() : null;
    if (data) pointCount = data.length / 10;
    bind(gl, prog, 'points', data, gl.STATIC_DRAW);
    particlesDirty = false;
    const L = computeLighting(hour), m = viewProj, u = prog.u;
    const height = num(gl.drawingBufferHeight, 720);
    gl.uniformMatrix4fv(u.uViewProj, false, viewProj);
    gl.uniform1f(u.uTime, reduced ? 12 : num(time, 0));       // reduced motion: a still picture
    gl.uniform1f(u.uPx, 0.5 * height * Math.hypot(m[1], m[5], m[9]));
    gl.uniform1f(u.uDusk, L.duskFactor);
    gl.uniform1f(u.uSnow, winter());
    gl.uniform1f(u.uNight, L.nightFactor);
    ROUTE_CONTROL.forEach((p, i) => gl.uniform3fv(u['uRoute' + i], p));
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
    gl.depthMask(false);
    try { gl.drawArrays(gl.POINTS, 0, pointCount); }
    finally {
      gl.depthMask(true);
      gl.disable(gl.BLEND);
      resetGL(gl, prog, prev);
    }
    return 1;
  }

  // ---------------------------------------------------------------- town defaults
  // Fixed shadows only where the position is known. Everything that touches the
  // ground (village houses, stalls, trees) comes from noteBatch / frameFootprints.
  function seedShadows() {
    addShadow(-34, 32, 6.5, 5.5, 0.16, -1.16, 4);    // Postal Arcade: a wide soft pool
    addShadow(0, 52, 5, 5, 0.18, -1.16, 3.4);        // Windmill
    addShadow(0, 66, 11, 9, 0.24, -1.16, 8);         // under the floating Post Isle
  }
  // Marsh, orchard and avenue are covered by broad bands on both sides of x = 0.
  function seedEmitters() {
    addEmitter('petals', { min: [-44, -1, 25], max: [44, 9, 74] }, 240);
    addEmitter('fireflies', { min: [-46, -0.8, 26], max: [-7, 1.8, 72] }, 80);
    addEmitter('fireflies', { min: [7, -0.8, 26], max: [46, 1.8, 72] }, 80);
    addEmitter('fireflies', { min: [-6, -0.6, 25], max: [6, 2.2, 48] }, 26);
    addEmitter('embers', { min: [-38, 0.6, 29], max: [-30, 5, 35] }, 26);
    addEmitter('embers', { min: [-5, 38, 61], max: [5, 44, 71] }, 34);
    addEmitter('birds', { min: [-7, -1.5, -7], max: [7, 1.5, 7] }, 36);
    addEmitter('mist', { min: [-3.5, -1.2, 62.5], max: [3.5, 4.5, 69.5] }, 40);
    addEmitter('mist', { min: [-4, 28, 62], max: [4, 35, 70] }, 24);
  }
  seedShadows();
  seedEmitters();

  return Object.freeze({
    MAT, GROUND_Y, TYPES, ROUTE,
    matFromHex, computeLighting, cameraFromViewProj, prefersReduced, now, setFog, setSkirt,
    addShadow, clearShadows, seedShadows, noteBatch, beginFrame, frameFootprints, drawShadows, drawSkirt,
    addEmitter, clearEmitters, seedEmitters, drawParticles, invalidate,
    stats: () => ({ shadows: fixed.length + frameCount, emitters: emitters.length, points: emitters.reduce((n, e) => n + e.count, 0) }),
  });
})();
