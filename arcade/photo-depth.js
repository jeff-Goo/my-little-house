'use strict';
// Day 7: 3D depth photos (照片厅 / 回忆馆 "space frames").
//
// A 3D photo is ONE ordinary JPEG holding two halves of the same size:
//   'tb'  top half = the colour photo, bottom half = its depth map   (landscape photos)
//   'lr'  left half = the colour photo, right half = its depth map   (portrait photos)
// Depth map: white (1.0) = nearest (sits on the glass), black (0.0) = farthest away.
//
// On the wall the photo is drawn by a small WebGL 1 (GLSL ES 1.00) program that
// marches the view ray into a virtual "shadow box" behind the glass (parallax
// occlusion mapping), so walking past the frame reveals real depth.
//
//   housePhotoDepth.validDepth(v)          'tb' | 'lr' | null
//   housePhotoDepth.detectName(name)       'rgba' | 'tb' | 'lr' | 'auto' | null
//   housePhotoDepth.displaySize(w, h, d)   { w, h } of the colour half
//   housePhotoDepth.packedSize(w, h, d, maxLong)   pure sizing for packers
//   housePhotoDepth.beginBatch() / queueFrame(f) / flushBatch(gl, quad, opts)
//   housePhotoDepth.unpackRgbaToRgbd(blob, maxLongEdge)   RGBA depth PNG -> packed canvas
//   housePhotoDepth.cropRgbCanvas(source, depth)         colour half only (lightbox, covers)
//   housePhotoDepth.rgbBlob(blob, depth)                 colour half as a JPEG Blob
//   housePhotoDepth.makeDemoPhoto()                      a painted storybook 3D sample
//
// Ordinary photos never come here: no depth field, no program switch, no GPU cost.
// Nothing touches the DOM or GL at load time, so the script runs in a bare Node vm.
const housePhotoDepth = (() => {
  const LOD_DIST = 4.5;                  // metres: farther frames show the flat colour half
  const DEFAULT_SCALE = 0.065;           // recess depth relative to the frame width
  const MAX_SCALE = 0.2;
  const LINEAR_STEPS = 16, REFINE_STEPS = 5;
  const SEAM_INSET = 1.0;                // texels kept away from the RGB / depth seam
  // room.js lights a +Z face with 0.55 + 0.45 * max(dot(n, normalize(0.3, 0.9, 0.6)), 0).
  const FRONT_LIGHT = 0.55 + 0.45 * (0.6 / Math.hypot(0.3, 0.9, 0.6));
  const MATTE = Object.freeze([0.10, 0.08, 0.09]);

  let depthScale = DEFAULT_SCALE;
  const finite = v => typeof v === 'number' && isFinite(v);

  // ------------------------------------------------------------ pure helpers
  function validDepth(v) { return v === 'tb' || v === 'lr' ? v : null; }

  // Only the file NAME decides. An ordinary transparent PNG (logo.png, icon.png ...) is
  // never a depth photo: it must say "rgbd" or "_depth" / "_3d" in its name.
  function detectName(name) {
    if (typeof name !== 'string' || name.length > 512) return null;
    const base = name.split(/[\\/]/).pop();
    if (/(\.|_)rgbd\.png$/i.test(base) || /_depth\.png$/i.test(base)) return 'rgba';
    if (/_(3d|rgbd)_tb\.(jpe?g|png|webp)$/i.test(base)) return 'tb';
    if (/_(3d|rgbd)_lr\.(jpe?g|png|webp)$/i.test(base)) return 'lr';
    if (/_(3d|rgbd)\.(jpe?g|png|webp)$/i.test(base)) return 'auto';
    return null;
  }

  // A packed image that is taller than wide holds its halves top / bottom.
  function guessLayout(w, h) { return h >= w ? 'tb' : 'lr'; }

  // Size of the colour half of a packed w x h image.
  function displaySize(w, h, depth) {
    const W = finite(w) && w > 0 ? w : 1, H = finite(h) && h > 0 ? h : 1;
    const d = validDepth(depth);
    if (d === 'tb') return { w: W, h: Math.max(1, Math.round(H / 2)) };
    if (d === 'lr') return { w: Math.max(1, Math.round(W / 2)), h: H };
    return { w: W, h: H };
  }

  // Colour half w x h -> packed canvas size, with the long packed edge <= maxLong and the
  // split dimension a multiple of 16 (JPEG blocks never straddle the seam).
  function packedSize(w, h, depth, maxLong = 2048) {
    const d = validDepth(depth) || 'tb';
    const W = Math.max(1, Math.round(finite(w) ? w : 1)), H = Math.max(1, Math.round(finite(h) ? h : 1));
    const cap = Math.max(32, finite(maxLong) ? maxLong : 2048);
    const k = Math.min(1, cap / (d === 'tb' ? Math.max(W, 2 * H) : Math.max(2 * W, H)));
    let hw = Math.max(1, Math.round(W * k)), hh = Math.max(1, Math.round(H * k));
    if (d === 'tb' && hh >= 32) { hh = Math.floor(hh / 16) * 16; hw = Math.min(cap, Math.max(1, Math.round(W * hh / H))); }
    if (d === 'lr' && hw >= 32) { hw = Math.floor(hw / 16) * 16; hh = Math.min(cap, Math.max(1, Math.round(H * hw / W))); }
    return { w: hw, h: hh, pw: d === 'tb' ? hw : hw * 2, ph: d === 'tb' ? hh * 2 : hh, depth: d };
  }

  // Texture-space rectangles of both halves, kept SEAM_INSET texels away from every edge
  // the bilinear filter could bleed across. Mirrors the shader's clamp.
  function halfRects(depth, texW, texH) {
    const tx = 1 / Math.max(1, texW), ty = 1 / Math.max(1, texH);
    const ix = tx * SEAM_INSET, iy = ty * SEAM_INSET;
    if (validDepth(depth) === 'lr') {
      return { rgb: [ix, iy, 0.5 - ix, 1 - iy], depth: [0.5 + ix, iy, 1 - ix, 1 - iy] };
    }
    return { rgb: [ix, iy, 1 - ix, 0.5 - iy], depth: [ix, 0.5 + iy, 1 - ix, 1 - iy] };
  }

  // Frames farther than LOD_DIST take the one-fetch flat path; smoothly ramp over 3.3..4.5 m
  // so walking across the boundary never snaps parallax or AO brightness.
  const LOD_FADE_START = 3.3;
  function lodScale(distance, scale = depthScale, reduced = false) {
    if (reduced || !finite(distance) || !(scale > 0) || distance >= LOD_DIST) return 0;
    if (distance <= LOD_FADE_START) return scale;
    const t = (LOD_DIST - distance) / (LOD_DIST - LOD_FADE_START);
    return scale * t * t * (3 - 2 * t);
  }

  function setDepthScale(v) {
    const n = Number(v);
    depthScale = finite(n) ? Math.max(0, Math.min(MAX_SCALE, n)) : DEFAULT_SCALE;
    return depthScale;
  }
  const getDepthScale = () => depthScale;

  // ------------------------------------------------------------ shader (GLSL ES 1.00)
  const VS = `
attribute vec3 pos;
attribute vec3 normal;
attribute vec2 uv;
uniform mat4 viewProj, model;
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = viewProj * model * vec4(pos, 1.0);
}`;
  const FS = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform sampler2D uTex;
uniform vec3 uCamLocal;
uniform vec2 uFrameSize;
uniform float uDepthMode;
uniform float uDepthScale;
uniform vec2 uTexel;
uniform float uLight, uGlow;
varying vec2 vUv;

// Photo uv (0..1 over the colour picture, v = 0 at the top) -> texture uv of each half,
// clamped ${SEAM_INSET.toFixed(1)} texel inside its half so RGB and depth never bleed across the seam.
vec2 rgbUv(vec2 p) {
  vec2 inset = min(uTexel * ${SEAM_INSET.toFixed(1)}, vec2(0.24));
  if (uDepthMode > 1.5) return vec2(clamp(p.x * 0.5, inset.x, 0.5 - inset.x), clamp(p.y, inset.y, 1.0 - inset.y));
  return vec2(clamp(p.x, inset.x, 1.0 - inset.x), clamp(p.y * 0.5, inset.y, 0.5 - inset.y));
}
vec2 depthUv(vec2 p) {
  vec2 inset = min(uTexel * ${SEAM_INSET.toFixed(1)}, vec2(0.24));
  if (uDepthMode > 1.5) return vec2(clamp(0.5 + p.x * 0.5, 0.5 + inset.x, 1.0 - inset.x), clamp(p.y, inset.y, 1.0 - inset.y));
  return vec2(clamp(p.x, inset.x, 1.0 - inset.x), clamp(0.5 + p.y * 0.5, 0.5 + inset.y, 1.0 - inset.y));
}
// 0 = on the glass (white in the map), 1 = the back of the box (black).
float recess(vec2 p) {
  return 1.0 - texture2D(uTex, depthUv(clamp(p, 0.0, 1.0))).r;
}

void main() {
  float shade = mix(uLight, 1.0, uGlow);
  if (uDepthScale <= 0.0001) {
    // Far away, reduced motion or parallax off: the clean colour half, one fetch.
    gl_FragColor = vec4(texture2D(uTex, rgbUv(vUv)).rgb * shade, 1.0);
  } else {
    vec3 fragLocal = vec3((vUv.x - 0.5) * uFrameSize.x, (0.5 - vUv.y) * uFrameSize.y, 0.0);
    vec3 toCam = uCamLocal - fragLocal;
    vec3 V = toCam / max(length(toCam), 1e-4);
    float ndotv = max(V.z, 0.05);
    float fade = smoothstep(0.15, 0.52, ndotv);
    float lodFade = clamp(uDepthScale / 0.03, 0.0, 1.0);
    float maxD = uDepthScale * uFrameSize.x * fade;
    // uv shift per metre of recess along -V (v grows downwards, so y flips).
    vec2 perMetre = vec2(-V.x / ndotv / uFrameSize.x, V.y / ndotv / uFrameSize.y);
    vec2 span = perMetre * maxD;

    float prevT = 0.0;
    float hitT = 1.0;
    bool hit = false;
    for (int i = 0; i < ${LINEAR_STEPS}; i++) {
      if (!hit) {
        float t = float(i + 1) / ${LINEAR_STEPS.toFixed(1)};
        if (recess(vUv + span * t) <= t) {
          hit = true;
          hitT = t;
        } else {
          prevT = t;
        }
      }
    }
    float lo = prevT;
    float hi = hitT;
    for (int j = 0; j < ${REFINE_STEPS}; j++) {
      float mid = 0.5 * (lo + hi);
      if (recess(vUv + span * mid) <= mid) hi = mid; else lo = mid;
    }
    vec2 p = vUv + span * hi;
    float depthFraction = hi * fade;
    vec3 col;
    if (p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0) {
      // The ray met the inner wall of the shadow box: warm dark matte, no smearing.
      col = vec3(${MATTE.map(v => v.toFixed(2)).join(', ')}) * mix(1.0, 0.45, depthFraction);
    } else {
      col = texture2D(uTex, rgbUv(p)).rgb;
      // Soft recess shadow: deeper pixels and pixels near the frame lip are a little darker.
      vec2 edgeM = min(vUv, 1.0 - vUv) * uFrameSize;
      float edge = smoothstep(0.0, 0.10, min(edgeM.x, edgeM.y));
      float ao = mix(0.70, 1.0, edge) * mix(1.0, 0.86, smoothstep(0.25, 1.0, depthFraction));
      col *= mix(1.0, ao, fade * lodFade);
    }
    gl_FragColor = vec4(col * shade, 1.0);
  }
}`;

  // ------------------------------------------------------------ GL (lazy, per context)
  let compiledGl = null, prog = null, loc = null, U = null, failedGl = null;
  function build(gl) {
    const p = gl.createProgram();
    const shaders = [];
    const cleanup = () => {
      for (const s of shaders) if (gl.deleteShader) gl.deleteShader(s);
    };
    for (const [type, src] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]]) {
      const s = gl.createShader(type);
      shaders.push(s);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        if (typeof console !== 'undefined') console.warn('photo-depth shader:', gl.getShaderInfoLog(s));
        cleanup();
        if (gl.deleteProgram) gl.deleteProgram(p);
        return false;
      }
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    cleanup();
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      if (gl.deleteProgram) gl.deleteProgram(p);
      return false;
    }
    prog = p;
    loc = { pos: gl.getAttribLocation(p, 'pos'), normal: gl.getAttribLocation(p, 'normal'), uv: gl.getAttribLocation(p, 'uv'),
      attribs: gl.getParameter(gl.MAX_VERTEX_ATTRIBS) || 8 };
    U = {};
    for (const n of ['viewProj', 'model', 'uTex', 'uCamLocal', 'uFrameSize', 'uDepthMode', 'uDepthScale', 'uTexel', 'uLight', 'uGlow']) {
      U[n] = gl.getUniformLocation(p, n);
    }
    compiledGl = gl;
    return true;
  }
  // Context-lost safe: a new context, or a program the context no longer knows, recompiles.
  function ensure(gl) {
    if (!gl || typeof gl.createProgram !== 'function') return false;
    if (compiledGl === gl && prog && (typeof gl.isProgram !== 'function' || gl.isProgram(prog))) return true;
    if (failedGl === gl) return false;
    compiledGl = null; prog = null;
    if (build(gl)) return true;
    // Remember a real failure, never one caused by a lost context (it will be restored).
    if (!(typeof gl.isContextLost === 'function' && gl.isContextLost())) failedGl = gl;
    return false;
  }

  // ------------------------------------------------------------ batching
  // frame: { tex, texW, texH, depth, x, y, z, w, h, eye: {x,y,z}, viewProj, glow, group }
  // (x, y, z) is the centre of the colour face in the same coordinates as eye and viewProj;
  // the face looks along +Z, as every picture on the gallery and 回忆馆 walls does.
  const queue = [];
  const modelMat = new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
  function beginBatch() { queue.length = 0; }
  function pending() { return queue.length; }
  function queueFrame(f) {
    if (!f || !f.tex || !validDepth(f.depth) || !(f.w > 0 && f.h > 0) || !f.eye || !f.viewProj) return false;
    queue.push(f);
    return true;
  }

  // Draw every queued frame with one program switch. Returns { drawn, skipped }: skipped
  // frames (no program on this GPU) are handed back so room.js can draw their colour half
  // the plain way. Leaves this program bound and attribute arrays changed: the caller must
  // call resetGlCache() afterwards (room.js does). The main program's own uniforms
  // (viewProj included) live in that program and are untouched.
  function flushBatch(gl, quad, opts = {}) {
    const list = queue.splice(0, queue.length);
    if (!list.length) return { drawn: 0, skipped: [] };
    if (!quad || !quad.buf || !ensure(gl)) return { drawn: 0, skipped: list };
    gl.useProgram(prog);
    for (let i = 0; i < loc.attribs; i++) {
      if (i !== loc.pos && i !== loc.uv && i !== loc.normal) gl.disableVertexAttribArray(i);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, quad.buf);
    for (const [l, size, off] of [[loc.pos, 3, 0], [loc.normal, 3, 12], [loc.uv, 2, 24]]) {
      if (l < 0) continue;
      gl.enableVertexAttribArray(l);
      gl.vertexAttribPointer(l, size, gl.FLOAT, false, 32, off);
    }
    if (gl.activeTexture) gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(U.uTex, 0);
    gl.uniform1f(U.uLight, FRONT_LIGHT);
    const scale = finite(opts.scale) ? opts.scale : depthScale;
    let vp = null, drawn = 0;
    for (const f of list) {
      if (f.viewProj !== vp) { gl.uniformMatrix4fv(U.viewProj, false, f.viewProj); vp = f.viewProj; }
      modelMat[0] = f.w; modelMat[5] = f.h; modelMat[12] = f.x; modelMat[13] = f.y; modelMat[14] = f.z;
      gl.uniformMatrix4fv(U.model, false, modelMat);
      const cx = f.eye.x - f.x, cy = f.eye.y - f.y, cz = f.eye.z - f.z;
      gl.uniform3f(U.uCamLocal, cx, cy, cz);
      gl.uniform2f(U.uFrameSize, f.w, f.h);
      gl.uniform1f(U.uDepthMode, f.depth === 'lr' ? 2 : 1);
      const camDist = Math.hypot(cx, cy, cz);
      const lodDist = finite(f.focusDist) ? Math.min(camDist, f.focusDist) : camDist;
      gl.uniform1f(U.uDepthScale, lodScale(lodDist, scale, !!opts.reduced));
      gl.uniform2f(U.uTexel, 1 / Math.max(1, f.texW || 1), 1 / Math.max(1, f.texH || 1));
      gl.uniform1f(U.uGlow, finite(f.glow) ? f.glow : 1);
      gl.bindTexture(gl.TEXTURE_2D, f.tex);
      gl.drawArrays(gl.TRIANGLES, 0, quad.count || 6);
      drawn++;
      if (typeof opts.onDraw === 'function') opts.onDraw(f.group);
    }
    return { drawn, skipped: [] };
  }

  // ------------------------------------------------------------ images (browser only)
  const hasDom = () => typeof document !== 'undefined' && document && typeof document.createElement === 'function';
  function canvasOf(w, h) {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w));
    c.height = Math.max(1, Math.round(h));
    return c;
  }
  const toJpeg = (c, q) => new Promise(ok => c.toBlob(ok, 'image/jpeg', q));

  // The colour half only: what the lightbox, door covers and the album library show.
  function cropRgbCanvas(source, depth) {
    const d = validDepth(depth);
    const sw = source.width, sh = source.height;
    const w = d === 'lr' ? Math.floor(sw / 2) : sw, h = d === 'tb' ? Math.floor(sh / 2) : sh;
    const c = canvasOf(w, h);
    c.getContext('2d').drawImage(source, 0, 0, Math.max(1, w), Math.max(1, h), 0, 0, c.width, c.height);
    return c;
  }

  async function rgbBlob(blob, depth, quality = 0.92) {
    const bmp = await createImageBitmap(blob);
    try { return await toJpeg(cropRgbCanvas(bmp, depth), quality); }
    finally { if (bmp && bmp.close) bmp.close(); }
  }

  // True, un-premultiplied RGBA bytes (top row first) at tw x th. Reuses a single lazy
  // 1x1 offscreen WebGL 1 context so batch-importing dozens of RGBA PNGs never hits
  // Safari/iPadOS WebGL context limits or leaks FBOs/textures, and steps >2x shrinks cleanly.
  let helperGl = null;
  function getHelperGl() {
    if (helperGl && !(typeof helperGl.g.isContextLost === 'function' && helperGl.g.isContextLost())) return helperGl;
    const c = canvasOf(1, 1);
    const g = c.getContext('webgl', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false });
    if (!g) return null;
    const p = g.createProgram(), sh = [];
    for (const [type, text] of [[g.VERTEX_SHADER,
      'attribute vec2 a; varying vec2 v; void main() { v = a * 0.5 + 0.5; gl_Position = vec4(a, 0.0, 1.0); }'],
    [g.FRAGMENT_SHADER,
      'precision mediump float; uniform sampler2D t; varying vec2 v; void main() { gl_FragColor = texture2D(t, v); }']]) {
      const s = g.createShader(type);
      sh.push(s);
      g.shaderSource(s, text);
      g.compileShader(s);
      if (!g.getShaderParameter(s, g.COMPILE_STATUS)) {
        for (const x of sh) g.deleteShader(x);
        g.deleteProgram(p);
        return null;
      }
      g.attachShader(p, s);
    }
    g.linkProgram(p);
    for (const x of sh) g.deleteShader(x);
    if (!g.getProgramParameter(p, g.LINK_STATUS)) { g.deleteProgram(p); return null; }
    const buf = g.createBuffer();
    g.bindBuffer(g.ARRAY_BUFFER, buf);
    g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW);
    helperGl = { g, p, buf, a: g.getAttribLocation(p, 'a'), t: g.getUniformLocation(p, 't') };
    return helperGl;
  }
  function readRgbaGl(bmp, tw, th) {
    const h = getHelperGl();
    if (!h) return null;
    const { g, p, buf, a, t } = h;
    const temps = [];
    const fb = g.createFramebuffer();
    try {
      const max = g.getParameter(g.MAX_TEXTURE_SIZE) || 4096;
      if (bmp.width > max || bmp.height > max) return null;
      const makeTex = (w, h_, source) => {
        const tex = g.createTexture();
        temps.push(tex);
        g.bindTexture(g.TEXTURE_2D, tex);
        if (source) {
          g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, false);
          g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
          g.pixelStorei(g.UNPACK_COLORSPACE_CONVERSION_WEBGL, g.NONE);
          g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, source);
        } else {
          g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, w, h_, 0, g.RGBA, g.UNSIGNED_BYTE, null);
        }
        for (const [k, v] of [[g.TEXTURE_MIN_FILTER, g.LINEAR], [g.TEXTURE_MAG_FILTER, g.LINEAR],
          [g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE], [g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE]]) g.texParameteri(g.TEXTURE_2D, k, v);
        return tex;
      };
      let curTex = makeTex(bmp.width, bmp.height, bmp), cw = bmp.width, ch = bmp.height;
      g.useProgram(p);
      g.bindBuffer(g.ARRAY_BUFFER, buf);
      g.enableVertexAttribArray(a);
      g.vertexAttribPointer(a, 2, g.FLOAT, false, 8, 0);
      g.activeTexture(g.TEXTURE0);
      g.uniform1i(t, 0);
      g.disable(g.BLEND);
      g.bindFramebuffer(g.FRAMEBUFFER, fb);
      // Progressive <=2x downsampling prevents bilinear aliasing on 4K+ inputs.
      for (let step = 0; step < 6; step++) {
        const nw = cw > tw * 2 ? Math.ceil(cw / 2) : tw;
        const nh = ch > th * 2 ? Math.ceil(ch / 2) : th;
        const dst = makeTex(nw, nh, null);
        g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, dst, 0);
        if (g.checkFramebufferStatus(g.FRAMEBUFFER) !== g.FRAMEBUFFER_COMPLETE) return null;
        g.bindTexture(g.TEXTURE_2D, curTex);
        g.viewport(0, 0, nw, nh);
        g.drawArrays(g.TRIANGLES, 0, 3);
        curTex = dst; cw = nw; ch = nh;
        if (cw === tw && ch === th) break;
      }
      const out = new Uint8Array(tw * th * 4);
      g.readPixels(0, 0, tw, th, g.RGBA, g.UNSIGNED_BYTE, out);
      return out;
    } catch { return null; }
    finally {
      g.bindFramebuffer(g.FRAMEBUFFER, null);
      g.bindTexture(g.TEXTURE_2D, null);
      if (fb) g.deleteFramebuffer(fb);
      for (const tex of temps) g.deleteTexture(tex);
    }
  }
  // Resize an already-packed RGBD source by resizing both halves independently onto a
  // 16px-aligned packed canvas so rows/columns never bleed across the seam.
  function shrinkPacked(source, depth, maxLong = 2048) {
    const d = validDepth(depth) || guessLayout(source.width, source.height);
    const sw = source.width, sh = source.height;
    const halfW = d === 'lr' ? Math.floor(sw / 2) : sw, halfH = d === 'tb' ? Math.floor(sh / 2) : sh;
    const size = packedSize(halfW, halfH, d, maxLong);
    const c = canvasOf(size.pw, size.ph);
    const x = c.getContext('2d');
    x.imageSmoothingEnabled = true;
    if ('imageSmoothingQuality' in x) x.imageSmoothingQuality = 'high';
    if (d === 'lr') {
      x.drawImage(source, 0, 0, halfW, halfH, 0, 0, size.w, size.h);
      x.drawImage(source, halfW, 0, sw - halfW, halfH, size.w, 0, size.w, size.h);
    } else {
      x.drawImage(source, 0, 0, halfW, halfH, 0, 0, size.w, size.h);
      x.drawImage(source, 0, halfH, halfW, sh - halfH, 0, size.h, size.w, size.h);
    }
    return { canvas: c, depth: d, size };
  }

  function readRgba2d(bmp, tw, th) {
    const c = canvasOf(tw, th);
    const x = c.getContext('2d');
    x.drawImage(bmp, 0, 0, tw, th);
    return x.getImageData(0, 0, tw, th).data;
  }

  // 3 x 3 Gaussian (1 2 1 / 2 4 2 / 1 2 1) on one plane, edges clamped.
  function blur3(src, w, h) {
    const out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const y0 = y > 0 ? y - 1 : 0, y2 = y < h - 1 ? y + 1 : h - 1;
      for (let x = 0; x < w; x++) {
        const x0 = x > 0 ? x - 1 : 0, x2 = x < w - 1 ? x + 1 : w - 1;
        const r0 = y0 * w, r1 = y * w, r2 = y2 * w;
        const s = src[r0 + x0] + 2 * src[r0 + x] + src[r0 + x2]
          + 2 * src[r1 + x0] + 4 * src[r1 + x] + 2 * src[r1 + x2]
          + src[r2 + x0] + 2 * src[r2 + x] + src[r2 + x2];
        out[r1 + x] = (s + 8) >> 4;
      }
    }
    return out;
  }

  // Pack straight RGBA (alpha = depth) into a packed RGBD canvas. Pure apart from the canvas.
  function packRgba(rgba, size) {
    const { w, h, pw, ph, depth } = size;
    const alpha = new Uint8Array(w * h);
    let lo = 255, hi = 0;
    for (let i = 0; i < w * h; i++) {
      const a = rgba[i * 4 + 3];
      alpha[i] = a;
      if (a < lo) lo = a;
      if (a > hi) hi = a;
    }
    // A constant alpha carries no depth: it is an ordinary picture, not a 3D photo.
    if (hi - lo < 4) throw new Error('no_depth');
    const d = blur3(alpha, w, h);
    const c = canvasOf(pw, ph);
    const x = c.getContext('2d');
    const img = x.createImageData(pw, ph);
    const px = img.data;
    const ox = depth === 'lr' ? w : 0, oy = depth === 'tb' ? h : 0;
    for (let y = 0; y < h; y++) {
      for (let col = 0; col < w; col++) {
        const s = (y * w + col) * 4, t = (y * pw + col) * 4, u = ((y + oy) * pw + col + ox) * 4, v = d[y * w + col];
        px[t] = rgba[s]; px[t + 1] = rgba[s + 1]; px[t + 2] = rgba[s + 2]; px[t + 3] = 255;
        px[u] = v; px[u + 1] = v; px[u + 2] = v; px[u + 3] = 255;
      }
    }
    x.putImageData(img, 0, 0);
    return c;
  }

  async function unpackRgbaToRgbd(fileOrBlob, maxLongEdge = 2048) {
    if (!hasDom() || typeof createImageBitmap !== 'function') throw new Error('no_canvas');
    const bmp = await createImageBitmap(fileOrBlob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    try {
      const depth = bmp.width >= bmp.height ? 'tb' : 'lr';
      const size = packedSize(bmp.width, bmp.height, depth, maxLongEdge);
      const rgba = readRgbaGl(bmp, size.w, size.h) || readRgba2d(bmp, size.w, size.h);
      return { canvas: packRgba(rgba, size), depth };
    } finally {
      if (bmp && bmp.close) bmp.close();
    }
  }

  // ------------------------------------------------------------ the painted demo
  // A storybook evening: starry sky, far mountains, a golden sun over pine hills,
  // a little wooden cottage with warm windows and an orange cat in the meadow.
  // Painted twice with the same shapes: once in colour, once in depth grey.
  function paintScene(c, w, h, depthPass) {
    const gray = v => { const n = Math.round(Math.max(0, Math.min(1, v)) * 255); return `rgb(${n},${n},${n})`; };
    const pick = (colour, d) => (depthPass ? gray(d) : colour);
    const grad = (x0, y0, x1, y1, stops) => {
      const g = c.createLinearGradient(x0, y0, x1, y1);
      for (const [at, colour, d] of stops) g.addColorStop(at, pick(colour, d));
      return g;
    };
    const poly = (pts, style) => {
      c.fillStyle = style;
      c.beginPath();
      c.moveTo(pts[0][0] * w, pts[0][1] * h);
      for (const [x, y] of pts.slice(1)) c.lineTo(x * w, y * h);
      c.closePath();
      c.fill();
    };
    const disc = (x, y, r, style) => { c.fillStyle = style; c.beginPath(); c.arc(x * w, y * h, r * h, 0, Math.PI * 2); c.fill(); };
    let seed = 7;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

    // Sky (farthest).
    c.fillStyle = grad(0, 0, 0, h * 0.62, [[0, '#18204f', 0.0], [0.55, '#5f4d9a', 0.01], [1, '#ffb27e', 0.03]]);
    c.fillRect(0, 0, w, h);
    if (!depthPass) {
      for (let i = 0; i < 140; i++) {
        const x = rand(), y = rand() * 0.36, r = 0.6 + rand() * 1.6;
        c.globalAlpha = 0.35 + 0.65 * (1 - y / 0.36) * rand();
        disc(x, y, r / h, '#fff8e8');
      }
      c.globalAlpha = 1;
    }
    // The golden sun with a soft halo, low behind everything.
    if (!depthPass) {
      const halo = c.createRadialGradient(0.63 * w, 0.47 * h, 0, 0.63 * w, 0.47 * h, 0.32 * h);
      halo.addColorStop(0, 'rgba(255,226,140,0.95)');
      halo.addColorStop(0.35, 'rgba(255,190,110,0.45)');
      halo.addColorStop(1, 'rgba(255,170,110,0)');
      c.fillStyle = halo;
      c.fillRect(0, 0, w, h);
    }
    disc(0.63, 0.47, 0.075, pick('#ffe08a', 0.05));
    // Far mountains with snowy tops (depth 0.10).
    const far = [[0, 0.62], [0.08, 0.44], [0.16, 0.53], [0.27, 0.36], [0.38, 0.52], [0.47, 0.45], [0.55, 0.56],
      [0.7, 0.40], [0.8, 0.5], [0.9, 0.38], [1, 0.5], [1, 0.75], [0, 0.75]];
    poly(far, pick('#5a4f8e', 0.10));
    if (!depthPass) {
      for (const [x, y] of [[0.27, 0.36], [0.7, 0.40], [0.9, 0.38], [0.08, 0.44]]) {
        poly([[x, y], [x + 0.03, y + 0.045], [x + 0.012, y + 0.04], [x, y + 0.05], [x - 0.014, y + 0.04], [x - 0.03, y + 0.045]], '#ece6fa');
      }
    }
    // Nearer range (0.18).
    poly([[0, 0.66], [0.12, 0.55], [0.22, 0.6], [0.33, 0.5], [0.45, 0.62], [0.6, 0.55], [0.74, 0.63], [0.86, 0.54],
      [1, 0.6], [1, 0.8], [0, 0.8]], pick('#463f78', 0.18));
    // Pine hills (mid-ground, 0.45) with a golden rim from the sun.
    const hill = x => 0.68 - 0.05 * Math.sin(x * 5.2 + 0.6) - 0.025 * Math.sin(x * 13 + 1.3);
    c.fillStyle = pick('#2e5b49', 0.45);
    c.beginPath();
    c.moveTo(0, h);
    for (let i = 0; i <= 64; i++) c.lineTo(i / 64 * w, hill(i / 64) * h);
    c.lineTo(w, h);
    c.closePath();
    c.fill();
    if (!depthPass) {
      c.strokeStyle = 'rgba(255,214,128,0.75)';
      c.lineWidth = Math.max(2, h * 0.004);
      c.beginPath();
      for (let i = 0; i <= 64; i++) c[i ? 'lineTo' : 'moveTo'](i / 64 * w, hill(i / 64) * h + 1);
      c.stroke();
    }
    for (let i = 0; i < 26; i++) {
      const x = 0.02 + i * 0.038 + rand() * 0.02, base = hill(x) + 0.012, t = 0.05 + rand() * 0.04;
      const dep = 0.48 + rand() * 0.06;
      poly([[x, base - t], [x + t * 0.32, base], [x - t * 0.32, base]], pick(i % 3 ? '#1d4434' : '#24503c', dep));
    }
    // Meadow, coming towards us (0.62 at the back, 0.98 at the bottom edge).
    c.fillStyle = grad(0, h * 0.76, 0, h, [[0, '#5e8f3e', 0.62], [1, '#365f27', 0.98]]);
    c.beginPath();
    c.moveTo(0, h);
    for (let i = 0; i <= 32; i++) c.lineTo(i / 32 * w, (0.79 - 0.018 * Math.sin(i / 32 * 6.0)) * h);
    c.lineTo(w, h);
    c.closePath();
    c.fill();
    // The storybook cottage (0.92).
    const D = 0.92;
    poly([[0.17, 0.92], [0.17, 0.69], [0.40, 0.69], [0.40, 0.92]], pick('#c98a52', D));
    if (!depthPass) {
      c.strokeStyle = 'rgba(110,60,30,0.55)';
      c.lineWidth = Math.max(1, h * 0.003);
      for (let y = 0.71; y < 0.92; y += 0.025) { c.beginPath(); c.moveTo(0.17 * w, y * h); c.lineTo(0.40 * w, y * h); c.stroke(); }
    }
    poly([[0.355, 0.62], [0.375, 0.62], [0.375, 0.53], [0.355, 0.53]], pick('#7b4a36', D - 0.02));
    poly([[0.145, 0.70], [0.285, 0.55], [0.425, 0.70]], pick('#9b3a2c', D - 0.01));
    poly([[0.265, 0.92], [0.265, 0.80], [0.305, 0.80], [0.305, 0.92]], pick('#5a3320', D));
    for (const x of [0.195, 0.325]) {
      poly([[x, 0.79], [x, 0.735], [x + 0.045, 0.735], [x + 0.045, 0.79]], pick('#ffd27a', D));
      if (!depthPass) {
        const glow = c.createRadialGradient((x + 0.022) * w, 0.762 * h, 0, (x + 0.022) * w, 0.762 * h, 0.08 * h);
        glow.addColorStop(0, 'rgba(255,214,120,0.5)');
        glow.addColorStop(1, 'rgba(255,214,120,0)');
        c.fillStyle = glow;
        c.fillRect((x - 0.06) * w, 0.68 * h, 0.17 * w, 0.17 * h);
        c.fillStyle = '#7a4a28';
        c.fillRect((x + 0.0215) * w, 0.735 * h, 0.003 * w, 0.055 * h);
        c.fillRect(x * w, 0.761 * h, 0.045 * w, 0.004 * h);
      }
    }
    // Smoke from the chimney (colour only, it floats at the cottage's depth).
    if (!depthPass) {
      for (let i = 0; i < 5; i++) {
        c.globalAlpha = 0.18 - i * 0.03;
        disc(0.365 + i * 0.012, 0.51 - i * 0.04, 0.02 + i * 0.008, '#efe8f4');
      }
      c.globalAlpha = 1;
    }
    // Fence (0.95).
    for (let i = 0; i < 6; i++) {
      const x = 0.5 + i * 0.05;
      poly([[x, 0.93], [x, 0.84], [x + 0.008, 0.83], [x + 0.016, 0.84], [x + 0.016, 0.93]], pick('#e9d3ae', 0.95));
    }
    poly([[0.49, 0.86], [0.78, 0.86], [0.78, 0.875], [0.49, 0.875]], pick('#d8bd92', 0.95));
    // The orange cat sitting in the grass, looking at the sun (0.96).
    const cat = pick('#f0892c', 0.96), cx = 0.84, cy = 0.94;
    c.fillStyle = cat;
    c.beginPath(); c.ellipse(cx * w, (cy - 0.06) * h, 0.04 * w, 0.075 * h, 0, 0, Math.PI * 2); c.fill();
    disc(cx + 0.004, cy - 0.16, 0.05, cat);
    poly([[cx - 0.026, cy - 0.185], [cx - 0.018, cy - 0.245], [cx - 0.002, cy - 0.2]], cat);
    poly([[cx + 0.01, cy - 0.2], [cx + 0.026, cy - 0.245], [cx + 0.034, cy - 0.185]], cat);
    c.strokeStyle = cat;
    c.lineCap = 'round';
    c.lineWidth = 0.022 * h;
    c.beginPath(); c.moveTo((cx + 0.03) * w, (cy - 0.02) * h);
    c.quadraticCurveTo((cx + 0.1) * w, (cy - 0.01) * h, (cx + 0.085) * w, (cy - 0.1) * h); c.stroke();
    if (!depthPass) {
      c.strokeStyle = 'rgba(160,70,20,0.55)';
      c.lineWidth = 0.008 * h;
      for (const dy of [-0.09, -0.06, -0.03]) {
        c.beginPath(); c.moveTo((cx - 0.03) * w, (cy + dy) * h); c.lineTo((cx - 0.012) * w, (cy + dy + 0.008) * h); c.stroke();
      }
      // Fireflies.
      for (let i = 0; i < 18; i++) {
        const x = 0.05 + rand() * 0.9, y = 0.7 + rand() * 0.25;
        c.globalAlpha = 0.5 + rand() * 0.5;
        disc(x, y, 0.004, '#fff3a0');
      }
      c.globalAlpha = 1;
    }
  }

  async function makeDemoPhoto() {
    if (!hasDom()) throw new Error('no_canvas');
    const W = 1600, H = 1008;            // a multiple of 16: the seam sits on a JPEG block edge
    const colour = canvasOf(W, H);
    paintScene(colour.getContext('2d'), W, H, false);
    // Depth painted small and scaled up: soft, feathered edges without a blur pass.
    const dw = Math.round(W / 3), dh = Math.round(H / 3);
    const small = canvasOf(dw, dh);
    paintScene(small.getContext('2d'), dw, dh, true);
    const packed = canvasOf(W, H * 2);
    const x = packed.getContext('2d');
    x.drawImage(colour, 0, 0);
    x.imageSmoothingEnabled = true;
    if ('imageSmoothingQuality' in x) x.imageSmoothingQuality = 'high';
    x.drawImage(small, 0, 0, dw, dh, 0, H, W, H);
    const blob = await toJpeg(packed, 0.92);
    const thumbCanvas = shrinkPacked(packed, 'tb', 1024).canvas;
    const thumb = await toJpeg(thumbCanvas, 0.92);
    if (!blob || !thumb) throw new Error('encode_failed');
    return { blob, thumb, depth: 'tb', w: W, h: H };
  }

  return Object.freeze({
    LOD_DIST, LOD_FADE_START, DEFAULT_SCALE, LINEAR_STEPS, REFINE_STEPS, SEAM_INSET, FRONT_LIGHT,
    validDepth, detectName, guessLayout, displaySize, packedSize, halfRects, lodScale,
    setDepthScale, getDepthScale,
    beginBatch, queueFrame, flushBatch, drawFrames: flushBatch, pending,
    resetGl: () => { compiledGl = null; prog = null; failedGl = null; },
    unpackRgbaToRgbd, shrinkPacked, cropRgbCanvas, rgbBlob, makeDemoPhoto, blur3,
    shaderSource: Object.freeze({ vertex: VS, fragment: FS }),
  });
})();
if (typeof globalThis !== 'undefined') globalThis.housePhotoDepth = housePhotoDepth;
