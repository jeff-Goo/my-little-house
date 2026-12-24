'use strict';
// Curved Memory Tunnel (hallway door preview, the glide into an album) and the
// Starlight Lift that rides between the parts of one album.
// Pure drawing and math. Everything about the GL program is handed in as `ctx`:
//   { gl, draw(mesh, model, rgb, tex, glow), mesh(faces), QUAD, CUBE,
//     translate, scale, rotX, rotY, chain, stencil, setViewProj(m), viewProj }
// Gallery state, input and sound live in gallery.js. Runs in a bare Node vm.
const housePhotoTunnel = (() => {
  const rgb = hex => Object.freeze([1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255));
  const WALNUT = rgb('#4A2E1E'), BRASS = rgb('#C89B4A'), IVORY = rgb('#F3E3C3'), MIST = rgb('#E9C98F');
  const mix = (a, b, t) => [0, 1, 2].map(i => a[i] + (b[i] - a[i]) * t);
  const clamp01 = v => (v > 0 ? Math.min(1, v) : 0);

  const HALF = .9, SPRING = 1.9, PREVIEW_RANGE = 12, MAX_PREVIEWS = 3, RIBS = 6;
  const P = Object.freeze([[0, 1.6, 0], [0, 1.6, -4], [2.2, 1.8, -8], [6, 1.6, -10]].map(Object.freeze));
  const GLIDE_S = 1.3, END_S = 1.5, FOV = 65 * Math.PI / 180;
  const ECHOES = Object.freeze([.22, .36, .5, .64, .78]);
  const MIDNIGHT = rgb('#141530'), STARLIGHT = rgb('#ffe9a8'), GOLD = rgb('#fff27a'), GLASS = rgb('#bfe6ff'),
    DUSK = rgb('#3b2233');
  const LIFT_R = 1.1, LIFT_TOP = 2.8, RIDE_S = .7;
  const stats = { portalDraws: 0, previews: 0, stencil: false, tunnelDraws: 0, liftDraws: 0 };

  // ------------------------------------------------------------ meshes (all face +z)
  const quad = (a, b, c, d, n = [0, 0, 1]) => [n, [a, b, c, d]];
  // Points of a round arch from the right spring over to the left one.
  const arc = (r, spring, n) => Array.from({ length: n + 1 }, (_, i) =>
    [r * Math.cos(Math.PI * i / n), spring + r * Math.sin(Math.PI * i / n), 0]);
  function archFaces(r, spring) {
    const faces = [quad([-r, 0, 0], [r, 0, 0], [r, spring, 0], [-r, spring, 0])];
    const pts = arc(r, spring, 16);
    for (let i = 0; i < 8; i++) faces.push(quad(pts[16 - i], pts[i], pts[i + 1], pts[15 - i]));
    return faces;
  }
  function bandFaces(r, spring, t) {
    const faces = [-1, 1].map(s => {
      const a = s < 0 ? -r : r - t, b = a + t;
      return quad([a, 0, 0], [b, 0, 0], [b, spring, 0], [a, spring, 0]);
    });
    const out = arc(r, spring, 16), inner = arc(r - t, spring, 16);
    for (let i = 0; i < 16; i++) faces.push(quad(inner[i], out[i], out[i + 1], inner[i + 1]));
    return faces;
  }
  // The preview's floor follows the same curve as its ribs.
  const bend = d => .045 * d * d;
  function floorFaces() {
    return Array.from({ length: 6 }, (_, d) => {
      const e = d + 1, a = HALF * (1 - .04 * d), b = HALF * (1 - .04 * e);
      return quad([bend(d) - a, .02, -d], [bend(d) + a, .02, -d], [bend(e) + b, .02, -e], [bend(e) - b, .02, -e], [0, 1, 0]);
    });
  }
  // ------------------------------------------------------------ lift meshes, centred on the lift
  // Angles are measured from +z (the open front): x = r sin a, z = r cos a.
  const round = (r, a, y) => [r * Math.sin(a), y, r * Math.cos(a)];
  const facing = a => [Math.sin(a), 0, Math.cos(a)];
  const sweep = (from, to, n, face) => Array.from({ length: n }, (_, i) =>
    face(from + (to - from) * i / n, from + (to - from) * (i + 1) / n));
  const wallFaces = (r, y0, y1, from, to, n) => sweep(from, to, n, (a, b) =>
    quad(round(r, a, y0), round(r, b, y0), round(r, b, y1), round(r, a, y1), facing((a + b) / 2)));
  const discFaces = (r, y) => sweep(0, 2 * Math.PI, 24, (a, b) =>
    quad([0, y, 0], round(r, a, y), round(r, b, y), [0, y, 0], [0, 1, 0]));
  // The rear half of a shallow dome, so its starry inside shows from the front.
  function domeFaces() {
    const faces = [], point = (a, h) => round(LIFT_R * Math.cos(h), a, LIFT_TOP + .75 * Math.sin(h));
    for (let j = 0; j < 4; j++) {
      const lo = Math.PI / 2 * j / 4, hi = Math.PI / 2 * (j + 1) / 4;
      faces.push(...sweep(Math.PI / 2, 3 * Math.PI / 2, 10, (a, b) =>
        quad(point(a, lo), point(b, lo), point(b, hi), point(a, hi), facing((a + b) / 2))));
    }
    return faces;
  }
  const builtLift = new WeakMap();
  function liftMeshes(ctx) {
    let m = builtLift.get(ctx.gl);
    if (!m) builtLift.set(ctx.gl, m = {
      top: ctx.mesh(discFaces(LIFT_R, .08)), rim: ctx.mesh(wallFaces(LIFT_R, 0, .08, 0, 2 * Math.PI, 24)),
      ring: ctx.mesh(wallFaces(LIFT_R, -.035, .035, 0, 2 * Math.PI, 32)), dome: ctx.mesh(domeFaces()),
      pane: ctx.mesh(wallFaces(LIFT_R - .02, .12, LIFT_TOP - .06, -.42, .42, 6)),
    });
    return m;
  }

  const built = new WeakMap();
  function meshes(ctx) {
    let m = built.get(ctx.gl);
    if (!m) built.set(ctx.gl, m = {
      arch: ctx.mesh(archFaces(HALF, SPRING)), rib: ctx.mesh(bandFaces(HALF, SPRING, .09)),
      floor: ctx.mesh(floorFaces()), hoop: ctx.mesh(bandFaces(1.5, 1.7, .14)),
    });
    return m;
  }

  // ------------------------------------------------------------ hallway previews
  function saveState(gl) {
    const get = p => gl.getParameter(p);
    return {
      stencilOn: gl.isEnabled(gl.STENCIL_TEST), depthOn: gl.isEnabled(gl.DEPTH_TEST),
      depthFunc: get(gl.DEPTH_FUNC), range: Array.from(get(gl.DEPTH_RANGE)), color: Array.from(get(gl.COLOR_WRITEMASK)),
      depthMask: get(gl.DEPTH_WRITEMASK), stencilMask: get(gl.STENCIL_WRITEMASK), clear: get(gl.STENCIL_CLEAR_VALUE),
      func: get(gl.STENCIL_FUNC), ref: get(gl.STENCIL_REF), valueMask: get(gl.STENCIL_VALUE_MASK),
      fail: get(gl.STENCIL_FAIL), zfail: get(gl.STENCIL_PASS_DEPTH_FAIL), zpass: get(gl.STENCIL_PASS_DEPTH_PASS),
    };
  }
  function restoreState(gl, s) {
    const set = (cap, on) => (on ? gl.enable(cap) : gl.disable(cap));
    set(gl.STENCIL_TEST, s.stencilOn);
    set(gl.DEPTH_TEST, s.depthOn);
    gl.depthFunc(s.depthFunc);
    gl.depthRange(s.range[0], s.range[1]);
    gl.colorMask(...s.color);
    gl.depthMask(s.depthMask);
    gl.stencilMask(s.stencilMask);
    gl.clearStencil(s.clear);
    gl.stencilFunc(s.func, s.ref, s.valueMask);
    gl.stencilOp(s.fail, s.zfail, s.zpass);
  }
  const at = (ctx, x, y, z, s = 1) => ctx.chain(ctx.translate(x, y, z), ctx.scale(s, s, 1));

  // A painted arch for far doors, reduced motion and GPUs without a stencil buffer.
  function painted(ctx, m, x, z, put) {
    put(m.arch, at(ctx, x, 0, z), MIST, .95);
    put(m.rib, at(ctx, x, 0, z + .003, .8), mix(BRASS, MIST, .35), .95);
    put(m.rib, at(ctx, x + .06, 0, z + .006, .58), mix(BRASS, MIST, .65), .95);
  }
  function window3d(ctx, m, x, z, ref, put) {
    const gl = ctx.gl;
    // 1. Mark the arch, only where nothing nearer already stands.
    gl.stencilMask(0xff);
    gl.clearStencil(0);
    gl.clear(gl.STENCIL_BUFFER_BIT);
    gl.colorMask(false, false, false, false);
    gl.depthMask(false);
    gl.depthFunc(gl.LEQUAL);
    gl.stencilFunc(gl.ALWAYS, ref, 0xff);
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
    put(m.arch, at(ctx, x, 0, z), MIST, 1);
    // 2. Mist at the far plane: clears the depth inside the arch for what lies behind.
    gl.stencilFunc(gl.EQUAL, ref, 0xff);
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
    gl.colorMask(true, true, true, true);
    gl.depthMask(true);
    gl.depthFunc(gl.ALWAYS);
    gl.depthRange(1, 1);
    put(m.arch, at(ctx, x, 0, z), MIST, .95);
    // 3. Real geometry behind the wall, curving away to the right.
    gl.depthRange(0, 1);
    gl.depthFunc(gl.LEQUAL);
    for (let k = 0; k < RIBS; k++) {
      const d = .6 + k * 1.08;
      put(m.rib, at(ctx, x + bend(d), 0, z - d, 1 - .04 * d), mix(BRASS, MIST, d / 6 * .85), .95);
    }
    put(m.floor, at(ctx, x, 0, z), WALNUT, .9);
    // 4. Seal the doorway again so later draws see a flat wall there.
    gl.colorMask(false, false, false, false);
    gl.depthFunc(gl.ALWAYS);
    put(m.arch, at(ctx, x, 0, z), MIST, 1);
  }

  // doors: [{ x }] on the wall at opts.z (just proud of the wainscot).
  function drawPortal(ctx, doors, eye, opts = {}) {
    stats.portalDraws = stats.previews = 0;
    stats.stencil = false;
    if (!ctx || !ctx.gl || !Array.isArray(doors) || !doors.length) return 0;
    const gl = ctx.gl, m = meshes(ctx), z = Number.isFinite(opts.z) ? opts.z : -4.92;
    const put = (mesh, model, color, glow) => { stats.portalDraws++; ctx.draw(mesh, model, color, null, glow); };
    const distance = d => Math.hypot(d.x - eye.x, z - eye.z);
    const near = doors.filter(d => distance(d) <= PREVIEW_RANGE)
      .sort((a, b) => distance(a) - distance(b)).slice(0, MAX_PREVIEWS);
    const live = !opts.reducedMotion && ctx.stencil !== false && gl.getParameter(gl.STENCIL_BITS) > 0;
    for (const d of doors) if (!live || !near.includes(d)) painted(ctx, m, d.x, z, put);
    if (!live || !near.length) return stats.portalDraws;
    const before = saveState(gl);
    try {
      gl.enable(gl.STENCIL_TEST);
      gl.enable(gl.DEPTH_TEST);
      near.forEach((d, i) => window3d(ctx, m, d.x, z, i + 1, put));
      stats.previews = near.length;
      stats.stencil = true;
    } finally { restoreState(gl, before); }
    return stats.portalDraws;
  }

  // ------------------------------------------------------------ the Starlight Lift
  // item: { x, dial? } — dial is a ready texture with the chapter numeral.
  function drawLift(ctx, item, opts = {}) {
    stats.liftDraws = 0;
    if (!ctx || !ctx.gl || !item || !Number.isFinite(item.x)) return 0;
    const gl = ctx.gl, m = liftMeshes(ctx), x = item.x, z = Number.isFinite(opts.z) ? opts.z : -3.7;
    const brass = opts.active ? GOLD : BRASS, shine = opts.active ? 1 : .25;
    const put = (mesh, model, color, glow, tex = null) => { stats.liftDraws++; ctx.draw(mesh, model, color, tex, glow); };
    const here = ctx.translate(x, 0, z);
    put(m.top, here, opts.active ? mix(WALNUT, GOLD, .3) : WALNUT, .1);
    put(m.rim, here, brass, shine);
    for (const degrees of [40, 100, 160, -160, -100, -40]) {
      const [px, , pz] = round(LIFT_R - .04, degrees * Math.PI / 180, 0);
      put(ctx.CUBE, ctx.chain(ctx.translate(x + px, LIFT_TOP / 2, z + pz), ctx.scale(.06, LIFT_TOP, .06)), brass, shine);
    }
    put(m.ring, ctx.translate(x, 1.05, z), brass, shine);
    put(m.ring, ctx.translate(x, LIFT_TOP, z), brass, shine);
    put(m.dome, here, MIDNIGHT, .85);
    for (let i = 0; i < 12; i++) {
      // Three rows just inside the dome.
      const a = Math.PI * (.62 + .76 * ((i * 5) % 12) / 11), h = .18 + .34 * (i % 3), r = (LIFT_R - .06) * Math.cos(h);
      const [sx, , sz] = round(r, a, 0), size = i % 4 ? .045 : .075;
      put(ctx.CUBE, ctx.chain(ctx.translate(x + sx, LIFT_TOP + .7 * Math.sin(h), z + sz), ctx.scale(size, size, size)),
        STARLIGHT, 1);
    }
    // The floor dial: a plate lying flat, readable from the open front.
    put(ctx.QUAD, ctx.chain(ctx.translate(x, .09, z + .25), ctx.rotX(-Math.PI / 2), ctx.scale(.8, .8, 1)),
      brass, item.dial ? .8 : shine, item.dial || null);
    // Glass last, after everything solid, tinted and never writing depth.
    const blend = gl.isEnabled(gl.BLEND), depthMask = gl.getParameter(gl.DEPTH_WRITEMASK);
    const src = gl.getParameter(gl.BLEND_SRC_RGB), dst = gl.getParameter(gl.BLEND_DST_RGB);
    const srcA = gl.getParameter(gl.BLEND_SRC_ALPHA), dstA = gl.getParameter(gl.BLEND_DST_ALPHA);
    try {
      gl.enable(gl.BLEND);
      gl.depthMask(false);
      gl.blendColor(0, 0, 0, .12);
      gl.blendFuncSeparate(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA, gl.ZERO, gl.ONE);
      for (const degrees of [120, 180, 240]) {
        put(m.pane, ctx.chain(here, ctx.rotY(degrees * Math.PI / 180)), GLASS, .9);
      }
    } finally {
      gl.blendFuncSeparate(src, dst, srcA, dstA);
      gl.depthMask(depthMask);
      if (!blend) gl.disable(gl.BLEND);
    }
    return stats.liftDraws;
  }

  // The 0.7 s ride: how far the eye rises (dir +1) or sinks (-1), and the veil.
  const smooth = x => x * x * (3 - 2 * x);
  function rideAt(t, dir) {
    const p = clamp01(t / RIDE_S), sign = dir < 0 ? -1 : 1;
    const lift = p < .5 ? smooth(2 * p) : -(1 - smooth(2 * p - 1));
    return { p, y: sign * .45 * lift, veil: p > 0 && p < 1 ? Math.min(1, 1.15 * Math.sin(Math.PI * p)) : 0 };
  }

  // ------------------------------------------------------------ the glide
  const bezier = u => [0, 1, 2].map(i => {
    const v = 1 - u;
    return v * v * v * P[0][i] + 3 * v * v * u * P[1][i] + 3 * v * u * u * P[2][i] + u * u * u * P[3][i];
  });
  const normal = v => { const n = Math.hypot(...v) || 1; return v.map(c => c / n); };
  const tangent = u => normal([0, 1, 2].map(i => {
    const v = 1 - u;
    return 3 * v * v * (P[1][i] - P[0][i]) + 6 * v * u * (P[2][i] - P[1][i]) + 3 * u * u * (P[3][i] - P[2][i]);
  }));
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  function multiply(a, b) {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++)
      for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
    return o;
  }
  const vec = a => ({ x: a[0], y: a[1], z: a[2] });

  function cameraAt(t, aspect) {
    const p = clamp01(t / GLIDE_S), u = p * p * (3 - 2 * p);
    const eye = bezier(u), f = tangent(u), roll = 3 * Math.PI / 180 * Math.sin(Math.PI * u);
    const right = normal(cross(f, [0, 1, 0])), level = cross(right, f);
    const c = Math.cos(roll), s = Math.sin(roll);
    const up = level.map((v, i) => v * c + right[i] * s), side = cross(f, up);
    const view = new Float32Array([side[0], up[0], -f[0], 0, side[1], up[1], -f[1], 0, side[2], up[2], -f[2], 0,
      -dot(side, eye), -dot(up, eye), dot(f, eye), 1]);
    const near = .05, far = 60, k = 1 / Math.tan(FOV / 2), a = aspect > 0 && isFinite(aspect) ? aspect : 1;
    const proj = new Float32Array([k / a, 0, 0, 0, 0, k, 0, 0, 0, 0, (far + near) / (near - far), -1,
      0, 0, 2 * far * near / (near - far), 0]);
    return { p, u, roll, fov: FOV, eye: vec(eye), forward: vec(f), up: vec(up), view, proj, viewProj: multiply(proj, view) };
  }

  // Ivory veil: rises 1.05 to 1.25 s, holds over the 1.3 s commit, gone by 1.5 s.
  const veilAt = t => (t < GLIDE_S ? clamp01((t - 1.05) / .2) : 1 - clamp01((t - GLIDE_S) / (END_S - GLIDE_S)));

  // A sheet over the whole frame; `streaks` adds stars rushing past (ride only).
  function veil(ctx, alpha, color = IVORY, streaks = null) {
    const gl = ctx.gl;
    const blend = gl.isEnabled(gl.BLEND), depth = gl.isEnabled(gl.DEPTH_TEST);
    const src = gl.getParameter(gl.BLEND_SRC_RGB), dst = gl.getParameter(gl.BLEND_DST_RGB);
    const srcA = gl.getParameter(gl.BLEND_SRC_ALPHA), dstA = gl.getParameter(gl.BLEND_DST_ALPHA);
    try {
      ctx.setViewProj(new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]));
      gl.disable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      gl.blendColor(0, 0, 0, alpha);
      gl.blendFuncSeparate(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA, gl.ZERO, gl.ONE);
      stats.tunnelDraws++;
      ctx.draw(ctx.QUAD, ctx.scale(2, 2, 1), color, null, 1);
      if (streaks) {
        for (let i = 0; i < 16; i++) {
          // Clip space: going up, the stars fall past; going down, they rise.
          const x = -.95 + 1.9 * ((i * 7) % 16) / 15 + .03 * (i % 3);
          const start = ((i * 11) % 16) / 16 * 2.4, travel = streaks.p * (1.4 + .25 * (i % 4));
          const y = (((start - streaks.dir * travel) % 2.4) + 2.4) % 2.4 - 1.2;
          stats.tunnelDraws++;
          ctx.draw(ctx.QUAD, ctx.chain(ctx.translate(x, y, 0), ctx.scale(.005, .08 + .03 * (i % 3), 1)),
            STARLIGHT, null, 1);
        }
      }
    } finally {
      gl.blendFuncSeparate(src, dst, srcA, dstA);
      if (!blend) gl.disable(gl.BLEND);
      if (depth) gl.enable(gl.DEPTH_TEST);
      if (ctx.viewProj) ctx.setViewProj(ctx.viewProj);
    }
  }

  // state: { t, echoTextures?: [{ tex, w, h } | null], veil?, veilOnly? }, or { t, ride: ±1 } for the lift
  function drawTunnel(ctx, state, aspect) {
    stats.tunnelDraws = 0;
    if (!ctx || !ctx.gl) return 0;
    const gl = ctx.gl, t = Number.isFinite(state?.t) ? Math.max(0, state.t) : 0;
    if (state?.ride) {
      const ride = rideAt(t, state.ride);
      if (ride.veil > 0) veil(ctx, ride.veil, DUSK, { p: ride.p, dir: state.ride < 0 ? -1 : 1 });
      return stats.tunnelDraws;
    }
    const alpha = Number.isFinite(state?.veil) ? clamp01(state.veil) : veilAt(t);
    if (!state?.veilOnly) {
      const m = meshes(ctx), cam = cameraAt(t, aspect);
      const eye = [cam.eye.x, cam.eye.y, cam.eye.z];
      const faded = (color, p) => mix(color, MIST, clamp01((Math.hypot(p[0] - eye[0], p[2] - eye[2]) - 2) / 10));
      const put = (mesh, model, color, tex = null, glow = .95) => {
        stats.tunnelDraws++;
        ctx.draw(mesh, model, color, tex, glow);
      };
      const depthOn = gl.isEnabled(gl.DEPTH_TEST), depthFunc = gl.getParameter(gl.DEPTH_FUNC);
      const depthMask = gl.getParameter(gl.DEPTH_WRITEMASK);
      try {
        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.LEQUAL);
        gl.depthMask(true);
        gl.clearColor(MIST[0], MIST[1], MIST[2], 1);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        ctx.setViewProj(cam.viewProj);
        for (let k = 0; k < 14; k++) {
          const u = k / 13, p = bezier(u), f = tangent(u);
          put(m.hoop, ctx.chain(ctx.translate(p[0], 0, p[2]), ctx.rotY(Math.atan2(f[0], f[2]))),
            faded(k % 2 ? IVORY : BRASS, p));
        }
        // Floor: 14 walnut boards, the first one reaching back under the camera.
        for (let k = -1; k < 13; k++) {
          const a = k < 0 ? [P[0][0], 0, P[0][2] + 2] : bezier(k / 13), b = bezier((k + 1) / 13);
          const dx = b[0] - a[0], dz = b[2] - a[2], mid = [(a[0] + b[0]) / 2, 0, (a[2] + b[2]) / 2];
          put(ctx.CUBE, ctx.chain(ctx.translate(mid[0], -.04, mid[2]), ctx.rotY(Math.atan2(dx, dz)),
            ctx.scale(3, .08, Math.hypot(dx, dz) + .06)), faded(mix(WALNUT, BRASS, k & 1 ? .12 : 0), mid));
        }
        ECHOES.forEach((u, i) => {
          const p = bezier(u), f = tangent(u), r = normal(cross(f, [0, 1, 0])), side = i % 2 ? .95 : -.95;
          const x = p[0] + r[0] * side, z = p[2] + r[2] * side, y = 1.7 + .04 * Math.sin(t * 4 + i * 1.7);
          const card = ctx.chain(ctx.translate(x, y, z), ctx.rotY(Math.atan2(-f[0], -f[2])));
          put(ctx.QUAD, ctx.chain(card, ctx.scale(1, .75, 1)), faded(IVORY, p));
          const picture = state?.echoTextures?.[i];
          const known = !!picture?.tex && picture.w > 0 && picture.h > 0;
          const width = known ? Math.min(.9, .65 * picture.w / picture.h) : .9;
          const height = known ? width * picture.h / picture.w : .65;
          put(ctx.QUAD, ctx.chain(card, ctx.translate(0, 0, .006), ctx.scale(width, height, 1)),
            known ? null : faded(mix(MIST, BRASS, .3), p), known ? picture.tex : null, 1);
        });
      } finally {
        gl.depthFunc(depthFunc);
        gl.depthMask(depthMask);
        if (!depthOn) gl.disable(gl.DEPTH_TEST);
        if (ctx.viewProj) ctx.setViewProj(ctx.viewProj);
      }
    }
    if (alpha > 0) veil(ctx, alpha);
    return stats.tunnelDraws;
  }

  const debug = () => ({ ...stats });
  return Object.freeze({ drawPortal, drawTunnel, drawLift, cameraAt, rideAt, debug });
})();
if (typeof globalThis !== 'undefined') globalThis.housePhotoTunnel = housePhotoTunnel;
