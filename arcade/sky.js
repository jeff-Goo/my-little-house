'use strict';
// B1a sky: one time-of-day state for the whole house, and a full-screen sky.
//   houseSky.phase(hour)      'night' | 'dusk' | 'day'   (windows.js and magic.js use this)
//   houseSky.skyState(hour)   continuous across midnight, 7 keyframes
//   houseSky.hourNow()        fractional local hour from the shared houseCore clock
//   houseSky.draw(gl, cam, o) one draw, GLSL ES 1.00, own program; the caller must
//                             call resetGlCache() afterwards (room.js does)
// The state part is pure (no DOM / GL / storage) and runs in a bare Node vm.
const houseSky = (() => {
  const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
  const finite = v => typeof v === 'number' && isFinite(v);
  const wrap = h => ((h % 24) + 24) % 24;

  // ------------------------------------------------------------ phase
  // One table for everyone. Integer hours give exactly magic.js's old periods;
  // windows.js used to switch to dusk at 16:00, now both switch at 16:30.
  const DUSK_FROM = 16.5;
  function phase(hour) {
    const h = wrap(finite(Number(hour)) ? Number(hour) : 0);
    return h < 6 || h >= 19 ? 'night' : h < 8 || h >= DUSK_FROM ? 'dusk' : 'day';
  }

  // ------------------------------------------------------------ keyframes
  // A picture-book day. Colours are sRGB; interpolation is smoothstep-eased so
  // the colour speed is zero at every keyframe (no visible "kinks").
  const K = (hour, name, zenith, horizon, sun, cloud, ambient, cloudAmount, stars, windowWarmth, lamp) =>
    Object.freeze({ hour, name, zenith: hex(zenith), horizon: hex(horizon), sun: hex(sun), cloud: hex(cloud),
      ambient, cloudAmount, stars, windowWarmth, lamp });
  const KEYFRAMES = Object.freeze([
    K(0,    'deep starry blue',  '#0a1133', '#25336a', '#ffd9a0', '#2b3462', .34, .35, 1,   1,   1),
    K(5.5,  'violet dawn edge',  '#1c2254', '#8d6fa9', '#ffb48a', '#75669a', .46, .45, .5,  .8,  .8),
    K(7,    'apricot morning',   '#6e9fd8', '#ffc99c', '#ffe1b0', '#ffe4cc', .76, .55, 0,   .25, .1),
    K(12,   'bright azure',      '#3f8fe2', '#c3e8fb', '#fff8e4', '#ffffff', 1,   .6,  0,   0,   0),
    K(16.5, 'honey gold',        '#5c92d0', '#ffd68c', '#ffd27a', '#fff0d2', .9,  .55, 0,   .2,  0),
    K(18.5, 'pink-violet dusk',  '#4a4f9e', '#f6a2b0', '#ff9a72', '#ffc6d0', .6,  .5,  .18, .7,  .6),
    K(20,   'moonlit warm lamps','#141d4b', '#3c4a84', '#ffd9a0', '#3a477c', .4,  .4,  .85, 1,   1),
  ]);
  const ease = t => t * t * (3 - 2 * t);
  const lerp = (a, b, t) => a + (b - a) * t;
  const lerp3 = (a, b, t) => Object.freeze([lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]);
  const norm3 = v => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return Object.freeze([v[0] / l, v[1] / l, v[2] / l]); };

  // Sun rises in the east (+x) at 6:00, sets in the west at 19:00, and leans a
  // little north (-z) so it shows over the garden and the north windows.
  // The moon rides opposite. Pure functions of the hour. The angle is piecewise
  // linear with a true 24 h period (day arc 6..19 h, night arc 19..6 h), so the
  // sky has no jump at midnight.
  function arc(hour) {
    const h = wrap(finite(hour) ? hour : 0);
    if (h >= 6 && h <= 19) return (h - 6) / 13 * Math.PI;
    return Math.PI * (1 + wrap(h - 19) / 11);
  }
  function sunDirection(h) {
    const a = arc(h);
    return norm3([Math.cos(a), Math.sin(a) * 0.95, -0.42]);
  }
  function moonDirection(h) {
    const a = arc(h);
    return norm3([-Math.cos(a), -Math.sin(a) * 0.95, -0.42]);
  }

  function skyState(hour) {
    const raw = Number(hour);
    const h = wrap(finite(raw) ? raw : 0);
    let i = KEYFRAMES.length - 1;
    while (i > 0 && KEYFRAMES[i].hour > h) i--;
    const a = KEYFRAMES[i], b = KEYFRAMES[(i + 1) % KEYFRAMES.length];
    const span = (b.hour > a.hour ? b.hour : b.hour + 24) - a.hour;
    const t = ease((h - a.hour) / span);
    return Object.freeze({
      hour: h, phase: phase(h), from: a.name, to: b.name, t,
      sunDir: sunDirection(h), moonDir: moonDirection(h),
      zenith: lerp3(a.zenith, b.zenith, t), horizon: lerp3(a.horizon, b.horizon, t),
      sunColor: lerp3(a.sun, b.sun, t), cloud: lerp3(a.cloud, b.cloud, t),
      ambient: lerp(a.ambient, b.ambient, t), cloudAmount: lerp(a.cloudAmount, b.cloudAmount, t),
      stars: lerp(a.stars, b.stars, t), windowWarmth: lerp(a.windowWarmth, b.windowWarmth, t),
      lamp: lerp(a.lamp, b.lamp, t),
    });
  }

  function hourNow() {
    let d = null;
    try { d = typeof houseCore !== 'undefined' && houseCore.clock ? houseCore.clock.now() : new Date(); }
    catch { d = new Date(); }
    return d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600;
  }

  // ------------------------------------------------------------ shader (GLSL ES 1.00)
  // A single triangle covers the screen. Each pixel rebuilds its world-space
  // view ray from ndc, tan(fov/2), aspect and the camera rotation (view to
  // world, 3x3). No matrix inversion on the GPU, no texture.
  const VS = `
attribute vec2 aPos;
varying mediump vec2 vNdc;
void main() {
  vNdc = aPos;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;
  const FS = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform mat3 uCamRot;
uniform float uTanHalf, uAspect, uTime, uStars, uCloudAmt, uSunVis, uMoonVis, uAurora, uFrost;
uniform vec3 uZenith, uHorizon, uSunDir, uMoonDir, uSunColor, uCloud, uVoid;
varying mediump vec2 vNdc;

float hash2(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float hash3(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash2(i), b = hash2(i + vec2(1.0, 0.0));
  float c = hash2(i + vec2(0.0, 1.0)), d = hash2(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

// Sample direction on a circle instead of an azimuth coordinate. Both endpoints
// of a full turn see the same ridges, including across the south oculus.
float mountainRidge(vec2 bearing, float scale, vec2 offset) {
  vec2 p = bearing * scale + offset;
  float massif = noise(p);
  float peaks = 1.0 - abs(2.0 * noise(p * 2.7 + 4.0) - 1.0);
  return 0.62 * massif + 0.27 * peaks + 0.11 * noise(p * 6.1);
}

float starLayer(vec3 p, float threshold, float radius) {
  vec3 cell = floor(p);
  float h = hash3(cell);
  if (h <= threshold) return 0.0;
  vec3 jitter = vec3(hash3(cell + 1.7), hash3(cell + 3.1), hash3(cell + 5.3)) - 0.5;
  float d = length(p - (cell + 0.5 + jitter * 0.44)) * (0.17 / radius);
  float twinkle = 0.77 + 0.23 * sin(uTime * (1.2 + h * 2.4) + h * 40.0);
  return (1.0 - smoothstep(0.0, 0.17, d)) * twinkle * (h - threshold) / (1.0 - threshold);
}

// Northern lights: curtains hung on sixteen stacked planes, folded by slow noise. Each plane is
// one step up the ray, so the folds shear into rays; green at the hem, teal, then gold and rose.
vec3 aurora(vec3 dir) {
  vec3 sum = vec3(0.0);
  float jitter = hash2(gl_FragCoord.xy);
  for (int i = 0; i < 16; i++) {
    float s = (float(i) + 0.75 * jitter) / 16.0;
    vec2 p = dir.xz * (1.15 + s * 0.62) / (dir.y + 0.30);
    vec2 fold = vec2(noise(p * 0.8 + vec2(uTime * 0.021, 3.0)), noise(p * 0.7 + vec2(8.0, -uTime * 0.017)));
    p += (fold - 0.5) * 2.1;
    float ridge = 1.0 - abs(2.0 * noise(p * vec2(0.62, 1.55) + vec2(uTime * 0.012, 0.0)) - 1.0);
    ridge = pow(ridge, 11.0);
    float rays = 0.45 + 0.55 * noise(vec2(p.x * 9.0 + uTime * 0.09, p.y * 2.0));
    vec3 hue = mix(vec3(0.14, 0.86, 0.42), vec3(0.08, 0.60, 0.56), smoothstep(0.05, 0.45, s));
    hue = mix(hue, vec3(1.0, 0.70, 0.28), 0.75 * smoothstep(0.45, 0.78, s));
    hue = mix(hue, vec3(0.70, 0.30, 0.62), 0.55 * smoothstep(0.78, 1.0, s));
    sum += hue * ridge * rays * exp(-s * 1.9) * smoothstep(0.0, 0.10, s);
  }
  return sum * 0.34 * smoothstep(0.03, 0.22, dir.y);
}

void main() {
  vec3 dir = normalize(uCamRot * vec3(vNdc.x * uTanHalf * uAspect, vNdc.y * uTanHalf, -1.0));
  float y = dir.y;
  float up = max(y, 0.0);
  float night = smoothstep(0.10, 0.95, uStars);
  float twilight = (1.0 - smoothstep(0.08, 0.48, uSunDir.y)) * (1.0 - night);
  vec3 haze = mix(uHorizon, vec3(1.0, 0.86, 0.71), twilight * 0.18);
  vec3 middle = mix(uZenith, uHorizon, 0.30) + vec3(0.014, 0.010, 0.032) * night;
  vec3 col = mix(haze, middle, smoothstep(0.0, 0.38, up));
  col = mix(col, uZenith, smoothstep(0.16, 0.98, up));
  col = mix(col, uVoid, smoothstep(0.0, 0.28, -y));

  if (y > -0.07) {
    float sd = max(dot(dir, uSunDir), 0.0);
    float aboveGround = smoothstep(-0.07, 0.01, y);
    col += uSunColor * (pow(sd, 5.0) * 0.13 + pow(sd, 42.0) * 0.29) * uSunVis * aboveGround;
    float sdisc = smoothstep(0.99955, 0.99975, sd);
    col = mix(col, uSunColor * 0.81 + 0.16, sdisc * uSunVis * aboveGround);

    if (uStars > 0.0 && y > 0.025) {
      float smallStars = starLayer(dir * 108.0 + vec3(4.0, 7.0, 2.0), 0.93, 0.19);
      float brightStars = starLayer(dir * 52.0, 0.96, 0.23);
      col += (vec3(0.66, 0.78, 1.0) * smallStars * 0.64 +
        vec3(1.0, 0.94, 0.81) * brightStars) * uStars * smoothstep(0.025, 0.24, y);
    }

    if (uAurora > 0.0 && y > 0.035) col += aurora(dir) * uAurora;

    if (uMoonVis > 0.0) {
      float md = max(dot(dir, uMoonDir), 0.0);
      float disc = smoothstep(0.99938, 0.99960, md);
      vec3 moonRight = normalize(cross(vec3(0.0, 1.0, 0.0), uMoonDir));
      float bite = smoothstep(0.99938, 0.99960, dot(dir, normalize(uMoonDir + moonRight * 0.018)));
      float crescent = 1.0 - smoothstep(0.24, 0.78, uMoonDir.y);
      col += vec3(0.57, 0.65, 1.0) * (pow(md, 44.0) * 0.055 + pow(md, 280.0) * 0.20) * uMoonVis * aboveGround;
      col = mix(col, vec3(1.0, 0.965, 0.865), disc * (1.0 - bite * crescent) * uMoonVis * aboveGround);
    }

    if (uCloudAmt > 0.01 && y > 0.015) {
      vec2 uv = dir.xz / (y + 0.20) * vec2(1.05, 1.65) + vec2(uTime * 0.011, uTime * 0.004);
      float n = noise(uv) * 0.61 + noise(uv * 2.12 + 7.3) * 0.28 + noise(uv * 4.45 + 1.1) * 0.11;
      float cloudMask = smoothstep(0.49, 0.66, n) * smoothstep(0.015, 0.19, y);
      vec3 cloudShade = mix(uCloud * 0.75, haze, 0.26);
      vec3 cloudLight = mix(uCloud, uSunColor, twilight * (0.20 + 0.35 * pow(sd, 4.0)));
      vec3 cloud = mix(cloudShade, cloudLight, smoothstep(0.53, 0.71, n));
      col = mix(col, cloud, cloudMask * uCloudAmt * mix(1.28, 0.37, night));
    }
  }

  if (y > -0.22 && y < 0.17) {
    vec2 bearing = normalize(dir.xz);
    vec3 alpine = mix(vec3(0.30, 0.50, 0.57), vec3(0.57, 0.39, 0.56), twilight);
    alpine = mix(alpine, vec3(0.115, 0.13, 0.25), night);
    float distanceFog = smoothstep(-0.22, -0.046, y);
    float farRidge = 0.046 + 0.110 * mountainRidge(bearing, 3.0, vec2(1.7, 9.0));
    float midRidge = 0.010 + 0.110 * mountainRidge(bearing, 4.2, vec2(13.0, 2.2));
    float nearRidge = -0.020 + 0.094 * mountainRidge(bearing, 5.4, vec2(5.5, 23.0));
    // Frosted summits (uFrost, the holiday winter): snow lies from each crest down to a ragged line.
    vec3 snowcap = mix(vec3(0.93, 0.96, 1.0), vec3(1.0, 0.86, 0.88), twilight);
    snowcap = mix(snowcap, vec3(0.44, 0.52, 0.74), night);
    float ragged = 0.030 + 0.034 * noise(bearing * 37.0);
    float gully = 0.55 + 0.45 * noise(bearing * 90.0 + y * 60.0);
    vec3 capFar = uFrost * gully * 0.72 * (1.0 - smoothstep(0.0, ragged * 1.3, farRidge - y)) * vec3(1.0);
    vec3 capMid = uFrost * gully * 0.80 * (1.0 - smoothstep(0.0, ragged, midRidge - y)) * vec3(1.0);
    vec3 capNear = uFrost * gully * 0.66 * (1.0 - smoothstep(0.0, ragged * 0.8, nearRidge - y)) * vec3(1.0);
    col = mix(col, mix(mix(alpine, haze, 0.64), snowcap, capFar), distanceFog * (1.0 - smoothstep(-0.003, 0.003, y - farRidge)));
    col = mix(col, mix(mix(alpine, haze, 0.40), snowcap, capMid), distanceFog * (1.0 - smoothstep(-0.002, 0.002, y - midRidge)));
    col = mix(col, mix(mix(alpine, haze, 0.20), snowcap, capNear), distanceFog * (1.0 - smoothstep(-0.002, 0.002, y - nearRidge)));

    float hills = -0.036 + 0.062 * noise(bearing * 4.8 + vec2(29.0, 9.0));
    float treeline = hills + 0.008 * noise(bearing * 111.0) + 0.004 * noise(bearing * 211.0 + 1.7);
    vec3 trees = mix(vec3(0.21, 0.41, 0.39), mix(alpine * 0.76, haze, 0.09), max(twilight, night));
    trees = mix(trees, mix(trees, snowcap, 0.42), uFrost);
    col = mix(col, trees, distanceFog * (1.0 - smoothstep(-0.003, 0.002, y - treeline)));
  }
  col += (hash2(gl_FragCoord.xy) - 0.5) / 255.0;    // dither: no banding in the gradient
  gl_FragColor = vec4(col, 1.0);
}`;
  const VOID = Object.freeze([0.09, 0.08, 0.18]);       // the old clearColor
  const smooth = (e0, e1, x) => { const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };

  // ------------------------------------------------------------ GL (lazy, per context)
  const programs = new WeakMap();      // gl -> {prog, buf, loc, U} | false (failed once)
  function build(gl) {
    const prog = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        if (typeof console !== 'undefined') console.warn('sky shader:', gl.getShaderInfoLog(s));
        return false;
      }
      gl.attachShader(prog, s);
    }
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return false;
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const U = {};
    for (const n of ['uCamRot', 'uTanHalf', 'uAspect', 'uTime', 'uStars', 'uCloudAmt', 'uSunVis', 'uMoonVis', 'uAurora', 'uFrost',
      'uZenith', 'uHorizon', 'uSunDir', 'uMoonDir', 'uSunColor', 'uCloud', 'uVoid']) U[n] = gl.getUniformLocation(prog, n);
    return { prog, buf, loc: gl.getAttribLocation(prog, 'aPos'), U,
      attribs: gl.getParameter(gl.MAX_VERTEX_ATTRIBS) || 8 };
  }

  // The holiday sky (holiday-christmas.js): northern lights from dusk to dawn. 0 while it is off.
  const winter = () => typeof houseChristmas !== 'undefined' && !!houseChristmas?.isEnabled?.();
  function auroraLevel(hour, on = winter()) {
    if (!on) return 0;
    const h = wrap(finite(Number(hour)) ? Number(hour) : 0);
    return h >= 12 ? smooth(17.2, 19.6, h) : 1 - smooth(5.0, 6.8, h);
  }

  // cam: { cameraRotation (Float32Array 9), tanHalfFov, aspect }  (cameraRig.frame())
  // opts: { hour, time (s, animation), reduced }
  // Draws behind everything: depth test off, depth writes off, then both back on.
  // Leaves another program bound and attribute arrays changed: call resetGlCache().
  function draw(gl, cam, opts = {}) {
    if (!gl || !cam || !cam.cameraRotation) return false;
    let p = programs.get(gl);
    if (p === undefined) { p = build(gl); programs.set(gl, p); }
    if (!p) return false;
    const s = skyState(opts.hour === undefined ? hourNow() : opts.hour);
    const time = opts.reduced ? 0 : (finite(opts.time) ? opts.time : 0);
    gl.useProgram(p.prog);
    for (let i = 0; i < p.attribs; i++) if (i !== p.loc) gl.disableVertexAttribArray(i);
    gl.bindBuffer(gl.ARRAY_BUFFER, p.buf);
    gl.enableVertexAttribArray(p.loc);
    gl.vertexAttribPointer(p.loc, 2, gl.FLOAT, false, 8, 0);
    gl.uniformMatrix3fv(p.U.uCamRot, false, cam.cameraRotation);
    gl.uniform1f(p.U.uTanHalf, cam.tanHalfFov);
    gl.uniform1f(p.U.uAspect, cam.aspect);
    gl.uniform1f(p.U.uTime, time);
    gl.uniform1f(p.U.uStars, s.stars);
    gl.uniform1f(p.U.uCloudAmt, s.cloudAmount);
    gl.uniform1f(p.U.uSunVis, smooth(-0.04, 0.06, s.sunDir[1]));
    gl.uniform1f(p.U.uMoonVis, smooth(-0.02, 0.08, s.moonDir[1]) * Math.min(1, s.stars * 1.4 + 0.2));
    gl.uniform1f(p.U.uAurora, auroraLevel(s.hour));
    gl.uniform1f(p.U.uFrost, winter() ? 1 : 0);
    gl.uniform3fv(p.U.uZenith, s.zenith);
    gl.uniform3fv(p.U.uHorizon, s.horizon);
    gl.uniform3fv(p.U.uSunDir, s.sunDir);
    gl.uniform3fv(p.U.uMoonDir, s.moonDir);
    gl.uniform3fv(p.U.uSunColor, s.sunColor);
    gl.uniform3fv(p.U.uCloud, s.cloud);
    gl.uniform3fv(p.U.uVoid, VOID);
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.depthMask(true);
    gl.enable(gl.DEPTH_TEST);
    return true;
  }

  return Object.freeze({
    KEYFRAMES, DUSK_FROM, VOID, phase, skyState, hourNow, sunDirection, moonDirection, auroraLevel, draw,
    shaderSource: Object.freeze({ vertex: VS, fragment: FS }),
  });
})();
