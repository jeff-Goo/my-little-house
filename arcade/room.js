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
if (typeof window !== 'undefined') window.__houseDeferWallQuad = true;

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
varying vec3 vWorld;
void main() {
  n = mat3(model) * normal; t = uv;
  vWorld = (model * vec4(pos, 1.0)).xyz;
  gl_Position = viewProj * model * vec4(pos, 1.0);
}`;
const FS = `
precision mediump float;
#ifdef GL_FRAGMENT_PRECISION_HIGH
#define HP highp
#else
#define HP mediump
#endif
uniform vec3 color; uniform sampler2D tex; uniform float useTex, glow;
uniform vec3 skyTint, glowWarmth;
uniform float uOutdoor, uMat, uNight, uFogDensity, uSnow;
uniform HP float uTime;
uniform HP vec3 uCamPos;
uniform vec3 uSunDir, uSunCol, uSkyCol, uGroundCol, uFogCol;
uniform HP vec2 uFogRange;
varying vec3 n; varying vec2 t;
varying HP vec3 vWorld;
uniform float uIndoor;
uniform HP vec3 uIndoorMin, uIndoorMax;
uniform vec3 uWarmLamp;

float oHash(HP vec2 p) {
  HP vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float oNoise(HP vec2 p) {
  HP vec2 i = floor(p);
  HP vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = oHash(i);
  float b = oHash(i + vec2(1.0, 0.0));
  float c = oHash(i + vec2(0.0, 1.0));
  float d = oHash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float oCell(HP vec2 p, vec2 w) {
  HP vec2 f = fract(p);
  HP vec2 e = min(f, 1.0 - f);
  return smoothstep(0.0, w.x, e.x) * smoothstep(0.0, w.y, e.y);
}

vec3 outdoorShade(vec3 c, vec3 glowCol) {
  HP vec3 w = vWorld;
  HP vec3 toCam = uCamPos - w;
  HP float dist = length(toCam);
  vec3 V = toCam / max(dist, 0.001);
  vec3 N = normalize(n);
  vec3 aN = abs(N);
  float up = smoothstep(0.5, 0.9, N.y);
  float fine = 1.0 - smoothstep(12.0, 34.0, dist);
  float mid = 1.0 - smoothstep(30.0, 80.0, dist);
  HP vec2 p = aN.y > 0.6 ? w.xz : (aN.x > aN.z ? w.zy : w.xy);
  float reflectivity = 0.0;
  float wrap = 0.0;
  vec3 extra = vec3(0.0);

  float m = floor(uMat + 0.5);
  bool sloped = N.y > 0.15 && N.y < 0.97;
  if (m > 5.5 && m < 6.5 && sloped) m = 5.0;

  if (m < 0.5) {
    c *= 1.0;
  } else if (m < 1.5) {
    float broad = oNoise(w.xz * 0.21);
    float patch1 = oNoise(w.xz * 1.15 + 7.3);
    float blades = oNoise(vec2(w.x * 11.0 + w.z * 2.0, w.z * 4.0 + w.y * 6.0));
    c *= 0.87 + 0.24 * broad;
    c = mix(c, c * vec3(1.13, 1.06, 0.78), 0.55 * mid * smoothstep(0.52, 0.86, patch1));
    c *= 1.0 + (blades - 0.5) * 0.26 * fine;
    c *= 1.0 + 0.035 * mid * sin(w.x * 0.35 + w.z * 0.22 - uTime * 0.8);
    wrap = 0.15;
  } else if (m < 2.5) {
    HP vec2 g = p * vec2(1.9, 2.5);
    g.x += 0.5 * mod(floor(g.y), 2.0);
    float stone = oHash(floor(g) + 3.0);
    float inside = oCell(g, vec2(0.12, 0.15));
    vec3 paved = mix(c * 0.68, c * (0.92 + 0.22 * stone), inside);
    c = mix(c * 0.96, paved, mid * (0.35 + 0.65 * fine));
  } else if (m < 3.5) {
    float grain = oNoise(p * 9.0);
    float stain = oNoise(p * 0.55 + 11.0);
    c *= mix(vec3(0.94, 0.915, 0.87), vec3(1.03, 1.02, 1.0), stain);
    c *= 1.0 + (grain - 0.5) * 0.10 * fine;
  } else if (m < 4.5) {
    HP float plank = p.x * 3.2;
    float tone = oHash(vec2(floor(plank), 5.0));
    HP float e = fract(plank);
    float seam = smoothstep(0.0, 0.07, min(e, 1.0 - e));
    float grain = oNoise(vec2(p.x * 26.0, p.y * 1.7 + tone * 19.0));
    vec3 wood = c * (0.90 + 0.18 * tone) * (1.0 + (grain - 0.5) * 0.22 * fine);
    c = mix(c * 0.98, wood * mix(0.70, 1.0, seam), mid * (0.3 + 0.7 * fine));
  } else if (m < 5.5) {
    HP float across = aN.x > aN.z ? w.z : w.x;
    HP vec2 g = sloped ? vec2(across * 2.6, w.y * 3.4) : p * vec2(2.6, 3.0);
    g.x += 0.5 * mod(floor(g.y), 2.0);
    float tile = oHash(floor(g) + 17.0);
    float row = fract(g.y);
    HP float e = fract(g.x);
    float gap = smoothstep(0.0, 0.08, min(e, 1.0 - e));
    vec3 tiled = c * (0.88 + 0.22 * tile) * mix(0.70, 1.06, smoothstep(0.0, 0.32, row)) * mix(0.84, 1.0, gap);
    c = mix(c * 0.95, tiled, mid * (0.4 + 0.6 * fine));
  } else if (m < 6.5) {
    if (N.y > 0.9) {
      float calm = 1.0 - 0.7 * smoothstep(20.0, 70.0, dist);
      float w1 = cos(w.x * 1.7 + w.z * 0.9 + uTime * 1.1);
      float w2 = cos(w.z * 2.3 - w.x * 0.7 - uTime * 1.4);
      float w3 = cos((w.x + w.z) * 5.1 + uTime * 2.3) * fine;
      N = normalize(vec3((w1 * 0.07 - w2 * 0.03 + w3 * 0.04) * calm, 1.0, (w1 * 0.04 + w2 * 0.08 + w3 * 0.04) * calm));
      float facing = 1.0 - max(dot(N, V), 0.0);
      reflectivity = 0.10 + 0.62 * facing * facing * facing;
      float spark = pow(max(dot(reflect(-uSunDir, N), V), 0.0), 80.0);
      extra = uSunCol * spark * 1.3;
      c *= 0.94 + 0.05 * (w1 + w2);
    }
  } else if (m < 7.5) {
    HP vec2 q = vec2(w.x + w.y * 0.6, w.z - w.y * 0.5);
    float clump = oNoise(q * 1.6);
    float leaf = oNoise(q * 6.5 + vec2(sin(uTime * 0.7 + w.y), cos(uTime * 0.6 + w.x)) * 0.22);
    c *= 0.82 + 0.30 * clump;
    c = mix(c, c * vec3(1.16, 1.12, 0.84), 0.7 * mid * smoothstep(0.5, 0.8, leaf));
    float back = max(dot(-uSunDir, V), 0.0);
    extra = c * uSunCol * back * back * 0.35;
    wrap = 0.35;
  } else {
    HP vec2 g = p * vec2(3.0, 3.0);
    float lead = oCell(g, vec2(0.10, 0.10));
    float pane = oHash(floor(g) + 29.0);
    c = mix(c, c * (0.82 + 0.36 * pane) * mix(0.35, 1.0, lead), mid);
    extra = c * glowWarmth * (0.12 + 0.75 * uNight);
    reflectivity = 0.06;
  }

  // Winter (uSnow 0..1, holiday-christmas.js): snow lies on whatever faces the sky, frost on
  // the leaves, ice on the water. At 0 nothing below changes a single pixel.
  float fallen = 0.0;
  if (uSnow > 0.0) {
    float drift = oNoise(w.xz * 0.55 + 4.7);
    float crumb = oNoise(w.xz * 3.7 + w.y * 1.9 + 21.0);
    float low = 1.0 - smoothstep(-1.12, -1.02, w.y);
    bool leaves = m > 6.5 && m < 7.5 || m > 0.5 && m < 1.5 && w.y > -1.0;
    vec3 snow = mix(vec3(0.80, 0.85, 0.93), vec3(0.92, 0.95, 1.0), uNight) * (0.91 + 0.13 * drift + 0.06 * (crumb - 0.5) * fine);
    float cover = smoothstep(0.46, 0.80, N.y + (crumb - 0.5) * 0.34);
    if (m > 5.5 && m < 6.5) {
      c = mix(c, vec3(0.70, 0.84, 0.93) * (0.92 + 0.12 * drift), 0.62);   // a skin of ice
      cover *= 0.25 + 0.55 * smoothstep(0.45, 0.75, drift);
      reflectivity *= 0.7;
    } else if (leaves) {
      c = mix(c, vec3(dot(c, vec3(0.30, 0.59, 0.11))) * vec3(0.86, 0.98, 1.02) + 0.07, 0.26);
      cover = max(cover, 0.42 * smoothstep(0.50, 0.78, crumb) * smoothstep(-0.35, 0.3, N.y));
    } else if (m > 7.5) {
      cover = 0.0;
      extra += c * glowWarmth * (0.16 + 0.30 * uNight);                     // somebody is home
    } else if (m > 0.5 && m < 1.5) {
      cover = max(cover, 0.8);                                                // lawns are white to their very edge
    } else if (low > 0.0) {
      // Trodden paving: warm stone shows where people walk, snow stays in the lee.
      cover *= mix(1.0, 0.34 + 0.52 * smoothstep(0.30, 0.66, drift + (crumb - 0.5) * 0.35), low);
    }
    cover *= uSnow * (1.0 - glow);
    c = mix(c, snow, cover);
    extra *= 1.0 - 0.8 * cover;
    fallen = cover;
    wrap = mix(wrap, 0.42, cover);
    // Crystals: single grains catch the key light as the eye moves.
    float grain = oHash(floor(w.xz * 34.0) + floor(w.y * 34.0));
    float glint = step(0.986, grain) * pow(max(0.0, sin(grain * 900.0 + dot(V, vec3(31.0, 17.0, 23.0)))), 12.0);
    extra += cover * glint * fine * (uSunCol + vec3(0.30, 0.34, 0.42)) * 0.9;
  }

  vec3 hemi = mix(uGroundCol, uSkyCol, N.y * 0.5 + 0.5);
  hemi += fallen * vec3(0.035, 0.055, 0.10) * uNight;                        // snow keeps the moonlight
  float effWrap = max(wrap, 0.24);
  float key = max((dot(N, uSunDir) + effWrap) / (1.0 + effWrap), 0.0);
  float fill = max(dot(N, normalize(vec3(-uSunDir.x, 0.42, -uSunDir.z))), 0.0);
  vec3 light = hemi + uSunCol * key + uSkyCol * fill * 0.24;

  float ao = mix(0.84, 1.0, smoothstep(-1.2, -0.35, w.y));
  light *= mix(ao, 1.0, up);
  vec3 lit = c * light;
  lit = mix(lit, pow(max(lit, vec3(0.001)), vec3(0.92)), 0.22 * (1.0 - uNight));

  float edge = 1.0 - max(dot(N, V), 0.0);
  lit += uSkyCol * edge * edge * edge * 0.14 * (1.0 - up);
  lit = mix(lit, mix(uSkyCol, uFogCol, 0.6), reflectivity) + extra;
  vec3 softLit = lit / (vec3(1.0) + max(lit - vec3(0.78), vec3(0.0)) * 0.65);
  lit = mix(min(softLit, vec3(1.0)), glowCol, glow);

  float low = exp(-max(w.y + 1.2, 0.0) * 0.035);
  HP float h = dist * uFogDensity;
  float haze = (1.0 - exp(-h * h)) * (0.35 + 0.65 * low);
  float wall = smoothstep(uFogRange.x, uFogRange.y, dist) * (0.55 + 0.45 * low);
  float air = max(haze, wall) * (1.0 - 0.35 * glow);
  return mix(lit, uFogCol, clamp(air, 0.0, 1.0));
}

// Villa interiors: material patterns from world position and normal only.
vec3 indoorShade(vec3 c, vec3 glowCol) {
  HP vec3 w = vWorld;
  vec3 N = normalize(n);
  vec3 aN = abs(N);
  float dist = 1.0 / gl_FragCoord.w;
  float fine = 1.0 - smoothstep(8.0, 18.0, dist);
  HP vec2 p = aN.y > 0.6 ? w.xz : (aN.x > aN.z ? w.zy : w.xy);
  float wrap = 0.25;
  float m = floor(uMat + 0.5);
  if (glow > 0.0) m = 0.0;

  if (m > 0.5 && m < 1.5) {
    HP float across = p.x / 0.18;
    float strip = floor(across);
    HP float along = p.y / 1.4 + oHash(vec2(strip, 3.0));
    float tone = oHash(vec2(strip, floor(along) + 11.0));
    HP float fa = fract(across);
    HP float fl = fract(along);
    float seam = smoothstep(0.0, 0.05, min(fa, 1.0 - fa)) * smoothstep(0.0, 0.006, min(fl, 1.0 - fl));
    float grain = oNoise(vec2(p.x * 45.0, p.y * 2.2 + tone * 37.0));
    float wood = (0.94 + 0.12 * tone) * (1.0 + (grain - 0.5) * 0.12) * mix(0.78, 1.0, seam);
    c *= mix(1.0, wood, fine);
  } else if (m > 1.5 && m < 2.5) {
    float trowel = oNoise(p * 1.3);
    float drag = oNoise(p * vec2(5.0, 3.2) + 9.0);
    c *= 1.0 + (trowel - 0.5) * 0.045 + (drag - 0.5) * 0.02 * fine;
  } else if (m > 2.5 && m < 3.5) {
    float close = 1.0 - smoothstep(4.0, 10.0, dist);
    float weave = sin(p.x * 150.0) * sin(p.y * 150.0);
    float slub = oNoise(p * 14.0);
    c *= 1.0 + weave * 0.06 * close + (slub - 0.5) * 0.08 * fine;
    wrap = 0.38;
  } else if (m > 3.5 && m < 4.5) {
    HP vec2 g = p / vec2(0.44, 0.22);
    g.x += 0.5 * mod(floor(g.y), 2.0);
    float tile = oHash(floor(g) + 31.0);
    float inside = oCell(g, vec2(0.03, 0.06));
    float pit = oNoise(p * 11.0);
    vec3 block = c * (0.93 + 0.13 * tile + (pit - 0.5) * 0.08);
    vec3 mortar = mix(c, vec3(0.88, 0.83, 0.73), 0.45);
    c = mix(c, mix(mortar, block, inside), fine);
  } else if (m > 4.5) {
    float leaf = oNoise(w.xz * 7.0 + w.y * 5.0);
    c *= 1.0 + (leaf - 0.5) * 0.14 * fine;
    wrap = 0.55;
  }

  vec3 hemi = mix(uGroundCol, uSkyCol, N.y * 0.5 + 0.5);
  float key = max((dot(N, uSunDir) + wrap) / (1.0 + wrap), 0.0);
  float fill = max(dot(N, normalize(vec3(-uSunDir.x, 0.35, -uSunDir.z))), 0.0);
  float lampH = 1.0 - clamp(abs(w.y - uIndoorMin.y - 2.2) / 3.5, 0.0, 1.0);
  vec3 light = hemi + uSunCol * key + uSkyCol * fill * 0.12 + uWarmLamp * (0.55 + 0.45 * lampH);

  // Room-box occlusion. A surface is never shaded by the plane it lies on.
  HP vec3 gap = min(abs(w - uIndoorMin), abs(uIndoorMax - w));
  vec3 edge = vec3(1.0) - vec3(smoothstep(0.0, 0.45, gap.x), smoothstep(0.0, 0.45, gap.y), smoothstep(0.0, 0.45, gap.z));
  float occ = clamp(dot(edge, vec3(1.0) - aN), 0.0, 1.0);
  light *= vec3(1.0) - occ * 0.24 * vec3(0.85, 0.94, 1.0);
  // Pictures and signs keep most of their own painted values.
  if (useTex > 0.5) light = mix(vec3(1.0), light, 0.55);

  vec3 lit = c * light * skyTint;
  vec3 over = max(lit - vec3(0.8), vec3(0.0));
  lit = min(lit, vec3(0.8)) + over / (vec3(1.0) + over * 5.0);
  return mix(lit, glowCol, glow);
}

void main() {
  vec4 base = useTex > 1.5 ? vec4(texture2D(tex, t).rgb * color, 1.0)
            : useTex > 0.5 ? texture2D(tex, t) : vec4(color, 1.0);
  float light = 0.55 + 0.45 * max(dot(normalize(n), normalize(vec3(0.3, 0.9, 0.6))), 0.0);
  vec3 lit = base.rgb * light * skyTint;
  vec3 em = min(base.rgb * glowWarmth, vec3(1.0));
  gl_FragColor = vec4(mix(lit, em, glow), 1.0);
  if (uOutdoor > 0.5) gl_FragColor = vec4(outdoorShade(base.rgb, em), 1.0);
  else if (uIndoor > 0.5) gl_FragColor = vec4(indoorShade(base.rgb, em), 1.0);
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
const U = Object.fromEntries(['viewProj', 'model', 'color', 'tex', 'useTex', 'glow', 'skyTint', 'glowWarmth',
  'uOutdoor', 'uMat', 'uNight', 'uFogDensity', 'uSnow', 'uTime', 'uCamPos', 'uSunDir', 'uSunCol', 'uSkyCol', 'uGroundCol', 'uFogCol', 'uFogRange',
  'uIndoor', 'uIndoorMin', 'uIndoorMax', 'uWarmLamp']
  .map(n => [n, gl.getUniformLocation(prog, n)]));
if (U.skyTint && typeof gl.uniform3fv === 'function') gl.uniform3fv(U.skyTint, [1, 1, 1]);
if (U.glowWarmth && typeof gl.uniform3fv === 'function') gl.uniform3fv(U.glowWarmth, [1, 1, 1]);
if (U.uOutdoor && typeof gl.uniform1f === 'function') gl.uniform1f(U.uOutdoor, 0);
if (U.uMat && typeof gl.uniform1f === 'function') gl.uniform1f(U.uMat, 0);
if (U.uIndoor && typeof gl.uniform1f === 'function') gl.uniform1f(U.uIndoor, 0);
function setSkyTint(r, g, b, er = 1, eg = 1, eb = 1) {
  if (U.skyTint && typeof gl.uniform3fv === 'function') gl.uniform3fv(U.skyTint, [r, g, b]);
  if (U.glowWarmth && typeof gl.uniform3fv === 'function') gl.uniform3fv(U.glowWarmth, [er, eg, eb]);
}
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

// ---------------------------------------------------------------- outdoors (Opus 5.6)
let outdoorOn = false;
let outdoorFrame = null;
let outdoorMat = -1;
let uploadedMat = 0;
let cubeNoted = false;
function setOutdoor(on) {
  outdoorOn = !!on;
  if (U.uOutdoor && typeof gl.uniform1f === 'function') gl.uniform1f(U.uOutdoor, on ? 1 : 0);
}
function setMat(id) { outdoorMat = Number.isFinite(id) ? id : -1; }
function uploadMat(id) {
  if (uploadedMat === id) return;
  if (U.uMat && typeof gl.uniform1f === 'function') gl.uniform1f(U.uMat, id);
  uploadedMat = id;
}
// Snow on the town while the holiday module is on (0 without it: the town as it always was).
const winterSnow = () => typeof houseChristmas !== 'undefined' && houseChristmas.isEnabled?.() ? 1 : 0;
function setSnow(v) { if (U.uSnow) gl.uniform1f(U.uSnow, v); }
function beginOutdoor(viewProj, hour) {
  if (typeof houseOutdoorFX === 'undefined' || !U.uOutdoor || typeof gl.uniform2fv !== 'function') return false;
  const L = houseOutdoorFX.computeLighting(hour), reduced = houseOutdoorFX.prefersReduced();
  if (!cubeNoted) {
    houseOutdoorFX.noteBatch(CUBE.buf, [{ x: 0, y: 0, z: 0, w: 1, h: 1, d: 1 }]);
    cubeNoted = true;
  }
  endIndoor();
  houseOutdoorFX.beginFrame();
  gl.uniform3fv(U.uCamPos, houseOutdoorFX.cameraFromViewProj(viewProj));
  gl.uniform3fv(U.uSunDir, L.sunDir);
  gl.uniform3fv(U.uSunCol, L.sunCol);
  gl.uniform3fv(U.uSkyCol, L.skyCol);
  gl.uniform3fv(U.uGroundCol, L.groundCol);
  gl.uniform3fv(U.uFogCol, L.fogCol);
  gl.uniform2fv(U.uFogRange, [L.fogStart, L.fogFull]);
  gl.uniform1f(U.uFogDensity, L.fogDensity);
  gl.uniform1f(U.uNight, L.nightFactor);
  setSnow(winterSnow());
  gl.uniform1f(U.uTime, reduced ? 12 : houseOutdoorFX.now());
  setMat();
  setOutdoor(true);
  outdoorFrame = { hour, reduced };
  return true;
}
function endOutdoor(viewProj, hour) {
  if (!outdoorOn) return;
  setMat();
  uploadMat(0);
  setOutdoor(false);
  houseOutdoorFX.drawSkirt(gl, viewProj, hour);
  houseOutdoorFX.drawShadows(gl, viewProj, hour);
}

// ---------------------------------------------------------------- indoors (villa)
let indoorOn = false;
let indoorMat = -1;
function setIndoorMat(id) { indoorMat = Number.isFinite(id) ? id : -1; }
// bounds (optional): { min: [x, y, z], max: [x, y, z] } in area-local metres.
function beginIndoor(hour, roomKind, bounds) {
  if (typeof houseIndoorFX === 'undefined' || !gl || !U.uIndoor || outdoorOn ||
      typeof gl.uniform3fv !== 'function') return false;
  const L = houseIndoorFX.computeIndoorLighting(hour, roomKind);
  gl.uniform3fv(U.uSunDir, L.sunDir);
  gl.uniform3fv(U.uSunCol, L.sunCol);
  gl.uniform3fv(U.uSkyCol, L.skyCol);
  gl.uniform3fv(U.uGroundCol, L.groundCol);
  gl.uniform3fv(U.uWarmLamp, L.warmLamp);
  gl.uniform3fv(U.uIndoorMin, bounds?.min || L.roomMin);
  gl.uniform3fv(U.uIndoorMax, bounds?.max || L.roomMax);
  setIndoorMat();
  gl.uniform1f(U.uIndoor, 1);
  indoorOn = true;
  return true;
}
function endIndoor() {
  if (!indoorOn) return;
  setIndoorMat();
  uploadMat(0);
  gl.uniform1f(U.uIndoor, 0);
  indoorOn = false;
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

// A parked wall screen puts live video under a see-through canvas. If frames run long then (rAF p95
// over 20 ms for 2 s) draw fewer pixels; give them back after 10 s of headroom, or at once on unpark.
const WALL_DPR_STEPS = [1.5, 1.25];
const wallPace = { undo: [], gaps: [], span: 0, slow: 0, easy: 0, forward: null };
function wallPaceTick(gap, view, parked) {
  const p = wallPace, was = p.forward, now = view ? [view[2], view[6], view[10]] : null;
  p.forward = now;
  if (!parked) {
    if (p.undo.length) { renderConfig.maxDpr = p.undo[0]; p.undo.length = 0; }
    p.gaps.length = 0; p.span = p.slow = p.easy = 0;
    return;
  }
  if (!(gap > 0 && gap < 250)) { p.gaps.length = 0; p.span = 0; return; }   // a hidden tab says nothing
  p.gaps.push(gap); p.span += gap;
  if (p.span >= 1000) {
    p.gaps.sort((a, b) => a - b);
    const p95 = p.gaps[Math.floor((p.gaps.length - 1) * 0.95)];
    p.slow = p95 > 20 ? p.slow + 1 : 0;
    p.easy = p95 <= 18 ? p.easy + 1 : 0;
    p.gaps.length = 0; p.span = 0;
  }
  // Never resize the canvas mid-turn (over 0.15 rad/s): wait for the camera to calm down.
  if (was && now && Math.acos(Math.min(1, was[0] * now[0] + was[1] * now[1] + was[2] * now[2])) > 0.15 * gap / 1000) return;
  if (p.slow >= 2) {
    const next = WALL_DPR_STEPS.find(v => v < renderDpr());
    if (next) { p.undo.push(renderConfig.maxDpr); renderConfig.maxDpr = next; }
    p.slow = 0;
  } else if (p.easy >= 10 && p.undo.length) {
    renderConfig.maxDpr = p.undo.pop();
    p.easy = 0;
  }
}

// Interleaved vertices: position, normal, uv.
function mesh(faces) {
  const vertices = new Float32Array(faces.length * 48);
  let o = 0;
  const uv = [[0, 1], [1, 1], [1, 0], [0, 0]];
  for (const [n, c] of faces) {
    for (let k = 0; k < 6; k++) {
      const i = MESH_ORDER[k], p = c[i], at = uv[i];
      vertices[o++] = p[0]; vertices[o++] = p[1]; vertices[o++] = p[2];
      vertices[o++] = n[0]; vertices[o++] = n[1]; vertices[o++] = n[2];
      vertices[o++] = at[0]; vertices[o++] = at[1];
    }
  }
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
  const made = { buf, count: vertices.length / 8 };
  if (typeof warmCreated !== 'undefined') warmCreated?.push(made);
  return made;
}
// Warm-up (warmup.js) collects what a slice uploads, to draw each new buffer once.
var warmCreated = null;
const MESH_ORDER = [0, 1, 2, 0, 2, 3];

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
function emit(m, model, color, tex, glow, group, first = 0, count = m.count, tintTex = false) {
  if (glCache.mesh !== m) {
    gl.bindBuffer(gl.ARRAY_BUFFER, m.buf);
    for (const a of ATTRIBS) if (a.loc >= 0) gl.vertexAttribPointer(a.loc, a.size, gl.FLOAT, false, 32, a.off);
    glCache.mesh = m;
  }
  gl.uniformMatrix4fv(U.model, false, model);
  const useTex = tex ? (tintTex ? 2 : 1) : 0;
  if (glCache.useTex !== useTex) { gl.uniform1f(U.useTex, useTex); glCache.useTex = useTex; }
  if (glCache.glow !== glow) { gl.uniform1f(U.glow, glow); glCache.glow = glow; }
  if (tex) gl.bindTexture(gl.TEXTURE_2D, tex);
  if (!tex || tintTex) {
    const c = glCache.color;
    if (c[0] !== color[0] || c[1] !== color[1] || c[2] !== color[2]) {
      gl.uniform3fv(U.color, color);
      c[0] = color[0]; c[1] = color[1]; c[2] = color[2];
    }
  }
  if (outdoorOn) {
    uploadMat(outdoorMat >= 0 ? outdoorMat : tex || glow > 0 ? 0 : houseOutdoorFX.matFromHex(color));
    if (first === 0) houseOutdoorFX.frameFootprints(m.buf, model);
  } else if (indoorOn) {
    uploadMat(indoorMat >= 0 ? indoorMat : tex || glow > 0.25 ? 0 : houseIndoorFX.matFromHex(color));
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
let softPoolQuad = null, softPoolTex = null;
function getSoftPool() {
  if (!softPoolQuad && typeof mesh === 'function' && gl) {
    softPoolQuad = mesh([[[0, 1, 0], [[-1.35, 0, -1.35], [1.35, 0, -1.35], [1.35, 0, 1.35], [-1.35, 0, 1.35]]]]);
  }
  if (!softPoolTex && typeof paint === 'function' && gl) {
    softPoolTex = paint(128, 128, (g, w, h) => {
      g.fillStyle = '#000000'; g.fillRect(0, 0, w, h);
      const grad = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
      grad.addColorStop(0.00, '#FFFFFF');
      grad.addColorStop(0.28, '#C8C8C8');
      grad.addColorStop(0.58, '#525252');
      grad.addColorStop(0.84, '#121212');
      grad.addColorStop(1.00, '#000000');
      g.fillStyle = grad; g.fillRect(0, 0, w, h);
    });
  }
  return softPoolQuad && softPoolTex ? { m: softPoolQuad, tex: softPoolTex } : null;
}
function addLight(m, model, color, alpha, group, filter = false, tex = null) {
  if (lightsMuted || silhouetteColor || structureLog || !(alpha > 0)) return false;
  const g = group || activeGroup;
  if (g && cutawayState && cutawayState.hiddenGroups.has(g)) return false;
  const a = Math.min(1, alpha);
  let useM = m, useTex = tex || null;
  if (g === 'town' && !filter && !useTex) {
    const sp = getSoftPool();
    if (sp) { useM = sp.m; useTex = sp.tex; }
  }
  lightQueue.push({ m: useM, model, x: drawOrigin.x, y: drawOrigin.y, z: drawOrigin.z, filter: !!filter,
    color: filter ? color.map(v => 1 - a + a * v) : color, alpha: a, tex: useTex });
  return true;
}
function drawLight() {
  if (outdoorFrame && !lightsMuted) {
    const f = outdoorFrame;
    outdoorFrame = null;
    if (lightView && gl) houseOutdoorFX.drawParticles(gl, lightView, houseOutdoorFX.now(), f.hour, f.reduced);
  }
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
        emit(l.m, l.model, l.color, l.tex || null, 1, 'light', 0, l.m.count, !!l.tex);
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
// This frame's camera depth in the current room's own coordinates, or null.
const cameraEyeZ = () => (depthEye ? depthEye.z : null);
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
// Two passes: count the vertices per material, then write straight into one typed array.
function packBatchItems(items) {
  const materials = new Map(), packed = [];
  for (const item of items) {
    const { type = 'box', x, y, z, w, h, d, color, rx = 0, ry = 0, rz = 0, glow = 0, faces: quads } = item;
    // 'faces': ready-placed [normal, [4 corners]] quads (indoor-fx.js builders).
    const faces = type === 'faces' ? quads : BATCH_SHAPES.get(type);
    const tint = typeof color === 'string' && /^#[\da-f]{6}$/i.test(color) ? rgb(color) :
      (Array.isArray(color) || ArrayBuffer.isView(color)) && color.length === 3 ? Array.from(color) : [];
    if (!faces || ![x, y, z, w, h, d, rx, ry, rz, glow].every(Number.isFinite) ||
        Math.min(w, h, d) <= 0 || glow < 0 || glow > 1 ||
        tint.length !== 3 || !tint.every(v => Number.isFinite(v) && v >= 0 && v <= 1)) {
      throw new TypeError('Invalid static batch item');
    }

    const key = [...tint, glow].join(',');
    let material = materials.get(key);
    if (!material) materials.set(key, material = { color: tint, glow, count: 0, at: 0 });
    if (type === 'faces') material.count += faces.length * PACK_QUAD.length;
    else for (const face of faces) material.count += face.length === 3 ? PACK_TRI.length : PACK_QUAD.length;
    packed.push({ material, faces, ready: type === 'faces', x, y, z, w, h, d, rx, ry, rz });
  }
  const ranges = [];
  let total = 0;
  for (const material of materials.values()) {
    const { color, glow, count } = material;
    ranges.push({ color, glow, first: total, count });
    material.at = total * 8;
    total += count;
  }
  const vertices = new Float32Array(total * 8);
  for (const { material, faces, ready, x, y, z, w, h, d, rx, ry, rz } of packed) {
    let o = material.at;
    if (ready) {
      for (const [normal, corners] of faces) {
        for (const i of PACK_QUAD) {
          const p = corners[i], uv = PACK_UV[i];
          vertices[o++] = p[0]; vertices[o++] = p[1]; vertices[o++] = p[2];
          vertices[o++] = normal[0]; vertices[o++] = normal[1]; vertices[o++] = normal[2];
          vertices[o++] = uv[0]; vertices[o++] = uv[1];
        }
      }
      material.at = o;
      continue;
    }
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
        vertices[o++] = PACK[i * 3] + x; vertices[o++] = PACK[i * 3 + 1] + y; vertices[o++] = PACK[i * 3 + 2] + z;
        vertices[o++] = nx / len; vertices[o++] = ny / len; vertices[o++] = nz / len;
        vertices[o++] = PACK_UV[i][0]; vertices[o++] = PACK_UV[i][1];
      }
    }
    material.at = o;
  }
  return { vertices, ranges };
}

function createStaticBatch(items) {
  if (!Array.isArray(items)) throw new TypeError('createStaticBatch expects an array');
  if (!items.length || !gl?.createBuffer || !gl.bindBuffer || !gl.bufferData) return null;
  const { vertices, ranges } = packBatchItems(items);
  const buf = gl.createBuffer();
  if (!buf) return null;
  if (typeof houseOutdoorFX !== 'undefined') houseOutdoorFX.noteBatch(buf, items);
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  glCache.mesh = null;
  gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
  const made = { buf, count: vertices.length / 8, ranges };
  if (typeof warmCreated !== 'undefined') warmCreated?.push(made);
  return made;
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

// Run a warm-up slice and return the meshes and static batches it uploaded.
function collectUploads(fn) {
  const outer = warmCreated, made = warmCreated = [];
  try { fn(); } finally { warmCreated = outer; }
  return made;
}
// GPU first use: draw each new buffer once into a single scissored pixel, before the
// frame's clear, so pipelines and uploads happen with the slice and not on first sight.
function primeBuffers(list) {
  if (!list.length || typeof gl.scissor !== 'function') return;
  gl.enable(gl.SCISSOR_TEST);
  gl.scissor(0, 0, 1, 1);
  try { for (const m of list) if (m.count) emit(m, BATCH_IDENTITY, [1, 1, 1], null, 0); }
  finally { gl.disable(gl.SCISSOR_TEST); }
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

const HALF_W = 12, BACK = -11, FRONT_Z = 6;

// Twelve cabinets in a horseshoe around the open lounge, screens facing inwards.
// rot turns the cabinet's +z (screen side): see cabinetGeom in colliders.js.
// The east side is the door; Sunset Rush faces it from the far wall.
const MACHINE_SPOTS = {
  // North wall, facing south (5)
  blockshift: { x: -7.2, z: -10.2, rot: 0 },
  bubble:     { x: -3.6, z: -10.2, rot: 0 },
  starcatch:  { x:  0,   z: -10.2, rot: 0 },
  snake:      { x:  3.6, z: -10.2, rot: 0 },
  hop:        { x:  7.2, z: -10.2, rot: 0 },
  // West wall, facing east (4)
  nova:       { x: -12.4, z: -7.2, rot: Math.PI / 2 },
  beat:       { x: -12.4, z: -3.6, rot: Math.PI / 2 },
  sunset:     { x: -12.4, z:  0,   rot: Math.PI / 2 },
  gc:         { x: -12.4, z:  3.6, rot: Math.PI / 2 },
  // South wall, facing north (3)
  voltage:    { x: 0,   z: 5.2, rot: Math.PI },
  midmaze:    { x: 3.6, z: 5.2, rot: Math.PI },
  guess:      { x: 7.2, z: 5.2, rot: Math.PI },
};

const CAB_INK = '#201F38', CAB_WALNUT = '#803F35', CAB_CREAM = '#FFF1CF';
const CAB_GOLD = '#FFD27A', CAB_BRASS = '#E7BD73';
const CAB_FONT = '"Trebuchet MS", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

// Mix a hex colour toward white (t > 0) or black (t < 0), as a CSS string.
function cabTint(hex, t) {
  const f = v => Math.round(255 * (t >= 0 ? v + (1 - v) * t : v * (1 + t)));
  const [r, g, b] = rgb(hex).map(f);
  return `rgb(${r},${g},${b})`;
}
function cabRR(x, a, b, w, h, r) {
  x.beginPath();
  x.moveTo(a + r, b);
  x.arcTo(a + w, b, a + w, b + h, r);
  x.arcTo(a + w, b + h, a, b + h, r);
  x.arcTo(a, b + h, a, b, r);
  x.arcTo(a, b, a + w, b, r);
  x.closePath();
}
function cabStar(x, cx, cy, r) {
  x.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + i * Math.PI / 5, rad = i % 2 ? r * 0.45 : r;
    x[i ? 'lineTo' : 'moveTo'](cx + Math.cos(a) * rad, cy + Math.sin(a) * rad);
  }
  x.closePath();
}
function cabFitText(x, text, size, min, maxW) {
  x.font = `bold ${size}px ${CAB_FONT}`;
  while (x.measureText(text).width > maxW && size > min) {
    size -= 2;
    x.font = `bold ${size}px ${CAB_FONT}`;
  }
}

// ---- screen illustrations: painted once into the 512x384 display, no emoji.
// The scene area is x 18..494, y 18..318; the subtitle strip owns the bottom.

// Garbage GC: a robot claw lifting a linked cube out of the heap grid.
function sceneGC(x, col, acc) {
  x.strokeStyle = 'rgba(255,210,122,0.08)'; x.lineWidth = 1;
  for (let i = 0; i <= 8; i++) { x.beginPath(); x.moveTo(46 + i * 52, 24); x.lineTo(46 + i * 52, 312); x.stroke(); }
  for (let j = 0; j <= 5; j++) { x.beginPath(); x.moveTo(24, 40 + j * 52); x.lineTo(488, 40 + j * 52); x.stroke(); }
  x.fillStyle = '#3A3952'; x.fillRect(56, 30, 400, 16);
  x.fillStyle = acc; x.fillRect(56, 44, 400, 3);
  x.fillStyle = '#55536E'; cabRR(x, 224, 46, 64, 24, 5); x.fill();
  x.fillStyle = '#8B89A6'; x.fillRect(248, 70, 16, 50);
  x.fillStyle = '#55536E'; cabRR(x, 220, 116, 72, 20, 6); x.fill();
  x.strokeStyle = '#A7A5C0'; x.lineWidth = 13; x.lineCap = 'round';
  x.beginPath(); x.moveTo(232, 132); x.quadraticCurveTo(192, 170, 206, 210); x.stroke();
  x.beginPath(); x.moveTo(280, 132); x.quadraticCurveTo(320, 170, 306, 210); x.stroke();
  x.fillStyle = cabTint(col, 0.25);
  x.beginPath(); x.moveTo(216, 182); x.lineTo(238, 160); x.lineTo(318, 160); x.lineTo(296, 182); x.closePath(); x.fill();
  x.fillStyle = cabTint(col, -0.3);
  x.beginPath(); x.moveTo(296, 182); x.lineTo(318, 160); x.lineTo(318, 240); x.lineTo(296, 262); x.closePath(); x.fill();
  x.fillStyle = col; x.fillRect(216, 182, 80, 80);
  x.strokeStyle = acc; x.lineWidth = 3; x.strokeRect(216, 182, 80, 80);
  x.lineWidth = 6; x.strokeStyle = CAB_CREAM;
  cabRR(x, 230, 204, 32, 18, 9); x.stroke();
  cabRR(x, 250, 220, 32, 18, 9); x.stroke();
  x.strokeStyle = acc; x.lineWidth = 4;
  x.beginPath(); x.moveTo(222, 262); x.lineTo(196, 278); x.lineTo(170, 290); x.lineTo(144, 300); x.stroke();
  for (const [bx, by] of [[196, 278], [170, 290], [144, 300]]) {
    x.fillStyle = cabTint(col, 0.1); cabRR(x, bx - 9, by - 9, 18, 18, 4); x.fill();
    x.strokeStyle = acc; x.lineWidth = 2; x.stroke();
  }
  x.strokeStyle = 'rgba(255,241,207,0.6)'; x.lineWidth = 3;
  for (const ty of [196, 216, 236]) { x.beginPath(); x.moveTo(338, ty); x.lineTo(354, ty); x.stroke(); }
}

// Lotus Loop: a curled jade snake coiled around a coral lotus on dark water.
function sceneSnake(x, col, acc) {
  const g = x.createLinearGradient(0, 18, 0, 318);
  g.addColorStop(0, '#103B43'); g.addColorStop(1, '#0C2835');
  x.fillStyle = g; x.fillRect(18, 18, 476, 300);
  x.fillStyle = 'rgba(255,243,214,0.16)';
  for (const [my, mw] of [[58, 62], [74, 40], [90, 52]]) { cabRR(x, 256 - mw / 2, my, mw, 6, 3); x.fill(); }
  x.strokeStyle = 'rgba(182,255,224,0.14)'; x.lineWidth = 2;
  for (const r of [78, 112, 146]) { x.beginPath(); x.ellipse(256, 196, r, r * 0.4, 0, 0, Math.PI * 2); x.stroke(); }
  const cx = 256, cy = 190;
  for (let i = 0; i < 5; i++) {
    const a = -Math.PI / 2 + i * Math.PI * 2 / 5;
    x.save(); x.translate(cx + Math.cos(a) * 20, cy + Math.sin(a) * 20); x.rotate(a + Math.PI / 2);
    x.fillStyle = acc; x.beginPath(); x.ellipse(0, 0, 12, 24, 0, 0, Math.PI * 2); x.fill();
    x.fillStyle = 'rgba(255,255,255,0.25)'; x.beginPath(); x.ellipse(0, -6, 5, 12, 0, 0, Math.PI * 2); x.fill();
    x.restore();
  }
  x.fillStyle = CAB_GOLD; x.beginPath(); x.arc(cx, cy, 9, 0, Math.PI * 2); x.fill();
  const pt = t => {
    const a = 0.9 + t * Math.PI * 3.8, r = 54 + t * 86;
    return [cx + Math.cos(a) * r, cy + Math.sin(a) * r * 0.62];
  };
  const coil = (t0, t1, w, style) => {
    x.strokeStyle = style; x.lineWidth = w; x.lineCap = 'round'; x.beginPath();
    for (let i = 0; i <= 64; i++) {
      const [px, py] = pt(t0 + (t1 - t0) * i / 64);
      x[i ? 'lineTo' : 'moveTo'](px, py);
    }
    x.stroke();
  };
  coil(0, 1, 25, '#08222B');
  coil(0, 0.14, 12, col);
  coil(0.14, 1, 18, col);
  x.save(); x.translate(-2, -3); coil(0.18, 0.97, 4, 'rgba(182,255,224,0.5)'); x.restore();
  const [hx, hy] = pt(1), [tx, ty] = pt(0.97);
  x.save(); x.translate(hx, hy); x.rotate(Math.atan2(hy - ty, hx - tx));
  x.fillStyle = '#08222B'; x.beginPath(); x.ellipse(0, 0, 17, 13, 0, 0, Math.PI * 2); x.fill();
  x.fillStyle = col; x.beginPath(); x.ellipse(0, 0, 14, 10, 0, 0, Math.PI * 2); x.fill();
  x.fillStyle = '#091921';
  x.beginPath(); x.arc(6, -4, 2.6, 0, Math.PI * 2); x.fill();
  x.beginPath(); x.arc(6, 4, 2.6, 0, Math.PI * 2); x.fill();
  x.fillStyle = '#fff';
  x.beginPath(); x.arc(6.8, -4.8, 1, 0, Math.PI * 2); x.fill();
  x.beginPath(); x.arc(6.8, 3.2, 1, 0, Math.PI * 2); x.fill();
  x.strokeStyle = acc; x.lineWidth = 2;
  x.beginPath(); x.moveTo(14, 0); x.lineTo(22, 0); x.moveTo(22, 0); x.lineTo(26, -3); x.moveTo(22, 0); x.lineTo(26, 3); x.stroke();
  x.restore();
}

// Starcatch: a cat on a cushion reaching for a falling star.
function sceneStarcatch(x, col, acc) {
  const g = x.createLinearGradient(0, 18, 0, 318);
  g.addColorStop(0, '#251A47'); g.addColorStop(1, '#120C24');
  x.fillStyle = g; x.fillRect(18, 18, 476, 300);
  x.fillStyle = 'rgba(255,241,207,0.75)';
  for (const [sx, sy, r] of [[62, 52, 2], [128, 96, 1.5], [420, 58, 2], [458, 142, 1.5], [86, 178, 1.5], [404, 236, 2], [168, 40, 1.5], [330, 44, 1.5]]) {
    x.beginPath(); x.arc(sx, sy, r, 0, Math.PI * 2); x.fill();
  }
  x.strokeStyle = 'rgba(255,218,118,0.55)'; x.lineWidth = 3; x.setLineDash([5, 9]);
  x.beginPath(); x.moveTo(446, 30); x.quadraticCurveTo(410, 44, 382, 68); x.stroke(); x.setLineDash([]);
  cabStar(x, 360, 92, 30); x.fillStyle = acc; x.fill();
  x.strokeStyle = 'rgba(255,255,255,0.6)'; x.lineWidth = 2; x.stroke();
  x.fillStyle = cabTint(col, -0.45); x.beginPath(); x.ellipse(176, 288, 108, 24, 0, 0, Math.PI * 2); x.fill();
  x.strokeStyle = col; x.lineWidth = 16; x.lineCap = 'round';
  x.beginPath(); x.moveTo(116, 262); x.quadraticCurveTo(66, 240, 78, 196); x.stroke();
  x.fillStyle = col; x.beginPath(); x.ellipse(176, 244, 72, 50, 0, 0, Math.PI * 2); x.fill();
  x.strokeStyle = col; x.lineWidth = 18;
  x.beginPath(); x.moveTo(214, 226); x.quadraticCurveTo(268, 190, 302, 148); x.stroke();
  x.fillStyle = cabTint(col, 0.3); x.beginPath(); x.arc(304, 144, 12, 0, Math.PI * 2); x.fill();
  x.fillStyle = col; x.beginPath(); x.arc(218, 192, 40, 0, Math.PI * 2); x.fill();
  x.beginPath(); x.moveTo(188, 166); x.lineTo(194, 138); x.lineTo(212, 160); x.closePath(); x.fill();
  x.beginPath(); x.moveTo(232, 158); x.lineTo(248, 136); x.lineTo(252, 166); x.closePath(); x.fill();
  x.fillStyle = cabTint(acc, 0.2);
  x.beginPath(); x.moveTo(193, 162); x.lineTo(197, 146); x.lineTo(207, 159); x.closePath(); x.fill();
  x.beginPath(); x.moveTo(236, 157); x.lineTo(245, 144); x.lineTo(247, 162); x.closePath(); x.fill();
  x.fillStyle = CAB_CREAM;
  x.beginPath(); x.arc(206, 190, 5, 0, Math.PI * 2); x.fill();
  x.beginPath(); x.arc(232, 190, 5, 0, Math.PI * 2); x.fill();
  x.fillStyle = '#16121C';
  x.beginPath(); x.arc(207, 191, 2.4, 0, Math.PI * 2); x.fill();
  x.beginPath(); x.arc(233, 191, 2.4, 0, Math.PI * 2); x.fill();
  x.strokeStyle = '#16121C'; x.lineWidth = 2;
  x.beginPath(); x.moveTo(214, 200); x.lineTo(219, 205); x.lineTo(224, 200); x.stroke();
  x.strokeStyle = 'rgba(255,241,207,0.7)'; x.lineWidth = 1.5;
  for (const dy of [-2, 4]) {
    x.beginPath(); x.moveTo(196, 200 + dy); x.lineTo(176, 196 + dy * 2); x.stroke();
    x.beginPath(); x.moveTo(240, 200 + dy); x.lineTo(260, 196 + dy * 2); x.stroke();
  }
}

// Bubble Rush: a glossy orb cluster, a dotted bank shot and the cannon.
function sceneBubble(x, col, acc) {
  const g = x.createLinearGradient(0, 18, 0, 318);
  g.addColorStop(0, '#2B1024'); g.addColorStop(1, '#150A1C');
  x.fillStyle = g; x.fillRect(18, 18, 476, 300);
  x.fillStyle = 'rgba(98,245,255,0.3)'; x.fillRect(34, 22, 6, 292); x.fillRect(472, 22, 6, 292);
  const cols = [col, acc, CAB_CREAM, '#FF87BC', '#8CF7FF'];
  const orb = (ox, oy, r, c) => {
    x.fillStyle = c; x.beginPath(); x.arc(ox, oy, r, 0, Math.PI * 2); x.fill();
    x.fillStyle = 'rgba(255,255,255,0.55)'; x.beginPath(); x.arc(ox - r * 0.35, oy - r * 0.4, r * 0.28, 0, Math.PI * 2); x.fill();
    x.strokeStyle = 'rgba(0,0,0,0.25)'; x.lineWidth = 2; x.beginPath(); x.arc(ox, oy, r, 0, Math.PI * 2); x.stroke();
  };
  for (let i = 0; i < 8; i++) orb(88 + i * 46, 56, 21, cols[i % 5]);
  for (let i = 0; i < 7; i++) orb(111 + i * 46, 95, 21, cols[(i + 2) % 5]);
  for (let i = 0; i < 6; i++) orb(134 + i * 46, 134, 21, cols[(i + 4) % 5]);
  x.strokeStyle = acc; x.lineWidth = 5; x.lineCap = 'round'; x.setLineDash([1, 12]);
  x.beginPath(); x.moveTo(212, 252); x.lineTo(52, 162); x.lineTo(140, 108); x.stroke(); x.setLineDash([]);
  x.strokeStyle = 'rgba(98,245,255,0.8)'; x.lineWidth = 3;
  x.beginPath(); x.arc(52, 162, 10, 0, Math.PI * 2); x.stroke();
  x.save(); x.translate(256, 280); x.rotate(Math.atan2(162 - 280, 52 - 256));
  x.fillStyle = '#4A3350'; cabRR(x, -6, -10, 58, 20, 8); x.fill();
  x.fillStyle = acc; x.fillRect(44, -10, 8, 20);
  x.restore();
  x.fillStyle = '#3A2A44'; x.beginPath(); x.arc(256, 288, 30, Math.PI, 0); x.fill();
  x.strokeStyle = col; x.lineWidth = 4; x.beginPath(); x.arc(256, 288, 30, Math.PI, 0); x.stroke();
  x.fillStyle = col; x.beginPath(); x.arc(256, 280, 10, 0, Math.PI * 2); x.fill();
}

// Ravel Run: Pip the spool leaping a broken stitch between felt platforms.
function sceneHop(x, col, acc) {
  const g = x.createLinearGradient(0, 18, 0, 318);
  g.addColorStop(0, '#392953'); g.addColorStop(1, '#241933');
  x.fillStyle = g; x.fillRect(18, 18, 476, 300);
  x.fillStyle = 'rgba(255,240,206,0.12)';
  for (const [cx, cy, s] of [[86, 268, 1], [402, 282, 1.3], [250, 298, 0.9]]) {
    x.beginPath(); x.ellipse(cx, cy, 46 * s, 14 * s, 0, 0, Math.PI * 2); x.fill();
    x.beginPath(); x.ellipse(cx - 20 * s, cy - 8 * s, 24 * s, 12 * s, 0, 0, Math.PI * 2); x.fill();
  }
  const plat = (x0, x1) => {
    x.fillStyle = '#43304F'; x.fillRect(x0, 250, x1 - x0, 62);
    x.fillStyle = '#57406A'; x.fillRect(x0, 250, x1 - x0, 8);
    x.strokeStyle = CAB_CREAM; x.lineWidth = 3; x.setLineDash([10, 8]);
    x.beginPath(); x.moveTo(x0 + 4, 254); x.lineTo(x1 - 4, 254); x.stroke(); x.setLineDash([]);
  };
  plat(30, 202); plat(310, 482);
  x.strokeStyle = col; x.lineWidth = 3; x.lineCap = 'round';
  x.beginPath(); x.moveTo(202, 254); x.quadraticCurveTo(222, 258, 226, 276); x.stroke();
  x.beginPath(); x.moveTo(310, 254); x.quadraticCurveTo(292, 260, 288, 278); x.stroke();
  x.strokeStyle = '#FFC458'; x.lineWidth = 6;
  x.beginPath(); x.arc(330, 128, 13, 0, Math.PI * 2); x.stroke();
  x.strokeStyle = 'rgba(255,255,255,0.6)'; x.lineWidth = 2;
  x.beginPath(); x.arc(330, 128, 13, -2.4, -1.2); x.stroke();
  const px = 252, py = 176;
  x.strokeStyle = col; x.lineWidth = 4;
  x.beginPath(); x.moveTo(px - 20, py - 4); x.bezierCurveTo(px - 60, py - 26, px - 84, py + 16, px - 112, py - 6); x.stroke();
  x.strokeStyle = '#FFC458'; x.lineWidth = 6; x.lineCap = 'round';
  x.beginPath(); x.moveTo(px - 8, py + 26); x.lineTo(px - 16, py + 44); x.stroke();
  x.beginPath(); x.moveTo(px + 8, py + 26); x.lineTo(px + 20, py + 40); x.stroke();
  x.fillStyle = col; cabRR(x, px - 20, py - 24, 40, 50, 8); x.fill();
  x.strokeStyle = cabTint(col, -0.3); x.lineWidth = 2;
  for (let i = 1; i < 6; i++) { x.beginPath(); x.moveTo(px - 18, py - 24 + i * 8); x.lineTo(px + 18, py - 24 + i * 8); x.stroke(); }
  x.fillStyle = '#FFF0CE';
  cabRR(x, px - 27, py - 34, 54, 12, 5); x.fill();
  cabRR(x, px - 27, py + 24, 54, 12, 5); x.fill();
  x.fillStyle = '#241933'; cabRR(x, px - 15, py - 16, 32, 14, 6); x.fill();
  x.fillStyle = acc;
  x.beginPath(); x.arc(px - 5, py - 9, 3.4, 0, Math.PI * 2); x.fill();
  x.beginPath(); x.arc(px + 8, py - 9, 3.4, 0, Math.PI * 2); x.fill();
}

// Guess It: a split-flap 42 between up and down arrows.
function sceneGuess(x, col, acc) {
  const g = x.createLinearGradient(0, 18, 0, 318);
  g.addColorStop(0, '#2E2110'); g.addColorStop(1, '#161009');
  x.fillStyle = g; x.fillRect(18, 18, 476, 300);
  const flap = (fx, fy, fw, fh, text, size, dim) => {
    x.fillStyle = dim ? '#221D17' : '#2B251E'; cabRR(x, fx, fy, fw, fh, 10); x.fill();
    x.strokeStyle = dim ? 'rgba(224,155,45,0.35)' : col; x.lineWidth = 3; x.stroke();
    x.fillStyle = dim ? 'rgba(255,241,207,0.35)' : CAB_CREAM;
    x.font = `bold ${size}px ${CAB_FONT}`; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText(text, fx + fw / 2, fy + fh / 2);
    x.strokeStyle = 'rgba(0,0,0,0.65)'; x.lineWidth = 3;
    x.beginPath(); x.moveTo(fx, fy + fh / 2); x.lineTo(fx + fw, fy + fh / 2); x.stroke();
  };
  flap(74, 138, 78, 104, '41', 52, true);
  flap(360, 138, 78, 104, '43', 52, true);
  flap(178, 116, 156, 148, '42', 92, false);
  x.fillStyle = col;
  x.fillRect(172, 184, 10, 12); x.fillRect(330, 184, 10, 12);
  x.fillStyle = acc;
  x.beginPath(); x.moveTo(256, 44); x.lineTo(284, 84); x.lineTo(228, 84); x.closePath(); x.fill();
  x.beginPath(); x.moveTo(256, 306); x.lineTo(228, 266); x.lineTo(284, 266); x.closePath(); x.fill();
}

const CAB_SCENES = Object.assign(
  { gc: sceneGC, snake: sceneSnake, starcatch: sceneStarcatch, bubble: sceneBubble, hop: sceneHop, guess: sceneGuess },
  typeof EXTRA_CABINET_ART !== 'undefined' && EXTRA_CABINET_ART.scenes ? EXTRA_CABINET_ART.scenes : {}
);

// ---- cached cabinet paint (built once per machine, never per frame)

function pedestalPaint(game) {
  return paint(512, 312, (x, w, h) => {
    const g = x.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, cabTint(game.color, 0.14)); g.addColorStop(1, cabTint(game.color, -0.2));
    x.fillStyle = g; x.fillRect(0, 0, w, h);
    x.strokeStyle = CAB_CREAM; x.lineWidth = 26;
    x.beginPath(); x.moveTo(-20, 210); x.bezierCurveTo(150, 202, 250, 92, 540, 70); x.stroke();
    x.strokeStyle = game.accent; x.lineWidth = 14;
    x.beginPath(); x.moveTo(-20, 244); x.bezierCurveTo(150, 236, 250, 126, 540, 104); x.stroke();
    x.fillStyle = 'rgba(14,13,28,0.85)';
    for (let i = 0; i < 5; i++) { cabRR(x, 44, 56 + i * 21, 100, 9, 4.5); x.fill(); }
    x.fillStyle = CAB_BRASS; cabRR(x, 352, 150, 118, 58, 10); x.fill();
    x.fillStyle = 'rgba(255,255,255,0.35)'; cabRR(x, 356, 154, 110, 12, 6); x.fill();
    x.fillStyle = CAB_INK; cabRR(x, 372, 172, 78, 20, 6); x.fill();
    x.fillStyle = cabTint(CAB_BRASS, -0.35);
    x.beginPath(); x.arc(364, 198, 4, 0, Math.PI * 2); x.fill();
    x.beginPath(); x.arc(458, 198, 4, 0, Math.PI * 2); x.fill();
    x.fillStyle = CAB_INK; x.fillRect(0, h - 56, w, 56);
    x.fillStyle = CAB_BRASS; x.fillRect(0, h - 58, w, 3);
    x.fillStyle = 'rgba(255,255,255,0.1)'; x.fillRect(0, 0, w, 5);
  });
}

// The racing stripes keep their height ratios around the side panels.
function sidePaint(game) {
  return paint(288, 264, (x, w, h) => {
    const g = x.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, cabTint(game.color, 0.08)); g.addColorStop(1, cabTint(game.color, -0.26));
    x.fillStyle = g; x.fillRect(0, 0, w, h);
    x.strokeStyle = CAB_CREAM; x.lineWidth = 22;
    x.beginPath(); x.moveTo(-10, 178); x.bezierCurveTo(90, 170, 170, 96, 300, 60); x.stroke();
    x.strokeStyle = game.accent; x.lineWidth = 12;
    x.beginPath(); x.moveTo(-10, 206); x.bezierCurveTo(90, 198, 170, 124, 300, 88); x.stroke();
    x.fillStyle = 'rgba(14,13,28,0.7)';
    for (let i = 0; i < 4; i++) { cabRR(x, 190, 150 + i * 18, 60, 8, 4); x.fill(); }
    x.fillStyle = CAB_INK; x.fillRect(0, h - 47, w, 47);
    x.fillStyle = CAB_BRASS; x.fillRect(0, h - 49, w, 3);
  });
}

function marqueePaint(game) {
  return paint(512, 128, (x, w, h) => {
    const g = x.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#141327'); g.addColorStop(0.5, CAB_INK); g.addColorStop(1, '#0E0D1C');
    x.fillStyle = g; x.fillRect(0, 0, w, h);
    x.strokeStyle = 'rgba(0,0,0,0.55)'; x.lineWidth = 12; x.strokeRect(6, 6, w - 12, h - 12);
    x.strokeStyle = game.color; x.lineWidth = 4; x.strokeRect(16, 16, w - 32, h - 32);
    x.strokeStyle = game.accent; x.lineWidth = 1.5; x.strokeRect(22, 22, w - 44, h - 44);
    const emblem = typeof EXTRA_CABINET_ART !== 'undefined' && EXTRA_CABINET_ART.emblems ? EXTRA_CABINET_ART.emblems[game.id] : null;
    if (emblem) {
      x.save();
      emblem(x, 62, h / 2, 20, game.color, game.accent);
      x.restore();
    }
    x.textAlign = 'center'; x.textBaseline = 'middle';
    const textCx = emblem ? w / 2 + 22 : w / 2;
    cabFitText(x, game.title, 64, 22, emblem ? w - 156 : w - 96);
    x.fillStyle = 'rgba(0,0,0,0.6)'; x.fillText(game.title, textCx + 2, h / 2 + 3);
    x.fillStyle = CAB_CREAM; x.fillText(game.title, textCx, h / 2);
    for (const [rx, ry] of [[30, 30], [w - 30, 30], [30, h - 30], [w - 30, h - 30]]) {
      x.fillStyle = CAB_BRASS; x.beginPath(); x.arc(rx, ry, 6, 0, Math.PI * 2); x.fill();
      x.fillStyle = 'rgba(255,255,255,0.7)'; x.beginPath(); x.arc(rx - 2, ry - 2, 2, 0, Math.PI * 2); x.fill();
    }
  });
}

function displayPaint(game, scene) {
  return paint(512, 384, (x, w, h) => {
    x.fillStyle = '#0A0916'; x.fillRect(0, 0, w, h);
    const g = x.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, cabTint(game.color, -0.72)); g.addColorStop(1, '#0B0A18');
    x.fillStyle = g; x.fillRect(14, 14, w - 28, h - 28);
    x.strokeStyle = cabTint(game.color, -0.35); x.lineWidth = 3; x.strokeRect(14, 14, w - 28, h - 28);
    x.strokeStyle = 'rgba(255,255,255,0.18)'; x.lineWidth = 2;
    x.beginPath(); x.moveTo(16, h - 16); x.lineTo(16, 16); x.lineTo(w - 16, 16); x.stroke();
    x.strokeStyle = 'rgba(0,0,0,0.5)';
    x.beginPath(); x.moveTo(w - 16, 16); x.lineTo(w - 16, h - 16); x.lineTo(16, h - 16); x.stroke();
    x.save(); x.beginPath(); x.rect(18, 18, w - 36, 300); x.clip();
    if (typeof scene === 'function') scene(x, game.color, game.accent);
    x.fillStyle = 'rgba(255,255,255,0.05)';
    x.beginPath(); x.moveTo(70, 18); x.lineTo(210, 18); x.lineTo(-30, 318); x.lineTo(-170, 318); x.closePath(); x.fill();
    x.fillStyle = 'rgba(255,255,255,0.04)';
    x.beginPath(); x.moveTo(250, 18); x.lineTo(300, 18); x.lineTo(60, 318); x.lineTo(10, 318); x.closePath(); x.fill();
    x.restore();
    x.fillStyle = 'rgba(8,7,18,0.88)'; x.fillRect(14, 322, w - 28, 48);
    x.strokeStyle = cabTint(game.color, -0.3); x.lineWidth = 2;
    x.beginPath(); x.moveTo(14, 322); x.lineTo(w - 14, 322); x.stroke();
    x.textAlign = 'center'; x.textBaseline = 'middle';
    cabFitText(x, game.subtitle, 28, 14, w - 60);
    x.fillStyle = CAB_CREAM; x.fillText(game.subtitle, w / 2, 347);
  });
}

const machines = GAMES.map(game => {
  const spot = MACHINE_SPOTS[game.id];
  return {
    game, x: spot.x, z: spot.z, rot: spot.rot, color: game.color,
    pedestal: pedestalPaint(game),
    side: sidePaint(game),
    sign: marqueePaint(game),
    screen: displayPaint(game, CAB_SCENES[game.id]),
  };
});

const banner = paint(1024, 128, (c, w, h) =>
  label(c, w, h, [['★  GAME ROOM  ★', 80, h / 2 + 4]], '#7a2ea8'));

// y / level: height and floor in the two-storey hall (house-levels.js); 0 everywhere else.
const kid = { x: 0, y: 0, z: 2, level: 0, face: Math.PI, walk: 0, moving: false,
  jumpY: 0, vy: 0, coyote: 0, jumpBuffer: 0, landImpact: 0, vx: 0, vz: 0, posture: 0, postureBlend: 0, punch: 0 };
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
  // 1 Hz gold pulse; steady when reduced motion is requested.
  const pulse = reducedMotion() ? 1 : 0.85 + 0.15 * Math.sin(clock * Math.PI * 2);
  // Everything below is laid out in cabinet space (+z is the screen side), then turned.
  const base = chain(translate(m.x, 0, m.z), rotY(cabinetGeom.rotOf(m)));
  const part = (x, y, z, w, h, d, c, glow) =>
    draw(CUBE, chain(base, translate(x, y, z), scale(w, h, d)), rgb(c), null, glow);
  const panel = (x, y, z, w, h, tex, glow, color = null, ry = 0) =>
    draw(QUAD, chain(base, translate(x, y, z), rotY(ry), scale(w, h, 1)), color, tex, glow);
  // Flat corner marks around the 1.6 x .8 standing area at local (0, 1.4).
  const mark = active ? CAB_GOLD : CAB_INK;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const cx = sx * 0.8, cz = 1.4 + sz * 0.4;
    part(cx - sx * 0.15, 0.012, cz, 0.3, 0.02, 0.06, mark, active ? pulse : 0);
    part(cx, 0.012, cz - sz * 0.15, 0.06, 0.02, 0.3, mark, active ? pulse : 0);
  }
  // The four collider volumes, as outer shells.
  part(0, 0.55, 0, 1.8, 1.1, 1.2, m.color);
  part(0, 1.75, -0.15, 1.8, 1.3, 0.9, CAB_INK);
  part(0, 1.12, 0.55, 1.8, 0.12, 0.5, CAB_WALNUT);
  part(0, 2.75, -0.15, 2.1, 0.7, 1, CAB_CREAM);
  // Painted panels, layered just proud of their shell faces, normals pointing out.
  panel(0, 0.55, 0.61, 1.8, 1.1, m.pedestal, 0);
  panel(-0.91, 0.55, 0, 1.2, 1.1, m.side, 0, null, -Math.PI / 2);
  panel(0.91, 0.55, 0, 1.2, 1.1, m.side, 0, null, Math.PI / 2);
  panel(0, 1.75, 0.31, 1.52, 1.14, m.screen, 1);
  // Chrome stick, enamel knob and two lit buttons on the walnut deck.
  part(-0.42, 1.27, 0.60, 0.07, 0.24, 0.07, '#C9CEDA');
  part(-0.42, 1.38, 0.60, 0.18, 0.18, 0.18, m.color);
  part(0.22, 1.22, 0.60, 0.16, 0.08, 0.16, m.game.accent, 1);
  part(0.52, 1.22, 0.60, 0.16, 0.08, 0.16, m.game.accent, 1);
  // Only the selected machine trims its marquee in gold.
  if (active) panel(0, 2.75, 0.355, 2.1, 0.6, null, pulse, rgb(CAB_GOLD));
  panel(0, 2.75, 0.36, 2, 0.5, m.sign, 1);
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
// Footstep audio intentionally silenced per user preference.
function footstep() {}
let lastStride = 0, lastWalkSeen = 0;
// Outside the glass door the hall prompt names the storybook town instead.
function outdoorPrompt() {
  if (scene !== '大厅' || typeof prompt_ === 'undefined' || !prompt_) return;
  // Beside a door E still means the door, so its prompt stays.
  const season = typeof houseChristmas !== 'undefined' ? houseChristmas : null;
  const xmas = season ? season.nearest?.(kid.x, kid.z, scene) : null;
  const atDoor = typeof nearbyDoor === 'function' && !!nearbyDoor();
  // A gift or a hat at your feet comes before the furniture around it; the wishing bell waits its turn.
  if (xmas && xmas.kind !== 'bell' && !atDoor && !kid.seated) { prompt_.textContent = xmas.prompt; return; }
  const wish = typeof houseLanterns !== 'undefined' ? houseLanterns?.action?.() : null;
  if (wish && !(typeof nearbyDoor === 'function' && nearbyDoor())) { prompt_.textContent = wish.prompt; return; }
  const hifi = typeof houseStereo !== 'undefined' ? houseStereo.action?.() : null;
  if (hifi && !(typeof nearbyDoor === 'function' && nearbyDoor())) { prompt_.textContent = hifi.prompt; return; }
  if (kid.z > 21.5) {
    const game = typeof houseTownGames !== 'undefined' ? houseTownGames.nearest(kid.x, kid.z) : null;
    if (game) { prompt_.textContent = game.prompt; return; }
    const zAct = typeof houseTownZones !== 'undefined' && houseTownZones.nearestAction ? houseTownZones.nearestAction(kid.x, kid.z) : null;
    if (zAct) {
      const sealTxt = zAct.seals > 0 ? ` · 邮印 ${zAct.seals}/7` : '';
      prompt_.textContent = `按 E ${zAct.label.zh}（${zAct.title.zh}）${sealTxt}`;
      return;
    }
    if (xmas) { prompt_.textContent = xmas.prompt; return; }
    const zHere = typeof houseTownZones !== 'undefined' && houseTownZones.zoneAt ? houseTownZones.zoneAt(kid.x, kid.z) : null;
    if (zHere) {
      const nSeals = typeof houseTownZones.stampCount === 'function' ? houseTownZones.stampCount() : 0;
      const sealTxt = nSeals > 0 ? ` · 邮印 ${nSeals}/7` : '';
      prompt_.textContent = `晚霞邮镇 · ${zHere.title.zh} (${zHere.title.en})${sealTxt} · M 地图`;
      return;
    }
    prompt_.textContent = '晚霞邮镇 · 室外 · 四周探索七大邮区 · 走回玻璃门进大厅 · M 地图';
  }
  else if (kid.level === 1 && prompt_.textContent.startsWith('中央大厅')) prompt_.textContent = '二楼回廊 · 走近门按 E 或点击门 · 楼梯下楼';
  // With a holiday hat on, the plain place names also say how to throw it.
  if (season && season.currentOutfit() > 0 && /^(晚霞邮镇 · 室外|中央大厅|二楼回廊)/.test(prompt_.textContent)) {
    prompt_.textContent = prompt_.textContent.split(' · ')[0] + (kid.z > 21.5 ? ' · 室外' : '') + ' · G 扔出圣诞套装 · M 地图';
  }
}
// ---------------------------------------------------------------- crouch, crawl and punch
// posture: 0 standing, 1 crouched (C), 2 prone (X). postureBlend eases toward it, so a change between
// standing and crawling passes through the crouch.
const POSTURE_SPEED = [1, 0.62, 0.42], POSTURE_EYE = [0, -0.55, -1.08], PUNCH_S = 0.36;
const blendWeights = blend => ({ c: blend <= 1 ? Math.max(0, blend) : Math.max(0, 2 - blend), p: Math.max(0, Math.min(1, blend - 1)) });
function eyeDrop() {
  const { c, p } = blendWeights(kid.postureBlend || 0);
  return c * POSTURE_EYE[1] + p * POSTURE_EYE[2];
}
// Out while the fist travels, a touch past the end, then back: 0 → 1 → 0.
function punchReach(left) {
  if (!(left > 0)) return 0;
  const t = 1 - left / PUNCH_S;
  if (t < 0.35) return Math.sin(t / 0.35 * Math.PI / 2);
  if (t < 0.6) return 1 + 0.12 * Math.sin((t - 0.35) / 0.25 * Math.PI);
  return Math.max(0, 1 - (t - 0.6) / 0.4);
}
// C, X, F and locked clicks belong to the kid only in the plain world: never under a dialog, a game,
// the photo viewer, a docked screen, a multiplayer panel or a text field.
function kidActionAllowed(target) {
  if (playing || menuOpen || shown >= 0 || switching || document.getElementById('desk')?.open) return false;
  if (typeof mediaRooms !== 'undefined' && mediaRooms.overlayOpen()) return false;
  if (typeof houseStereo !== 'undefined' && houseStereo.isOpen?.()) return false;
  if (document.querySelector?.('dialog[open]')) return false;
  for (const id of ['mpPanel', 'mpKnock']) if (document.getElementById(id)?.hidden === false) return false;
  const el = target || document.activeElement;
  return !(el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable === true));
}
function togglePosture(posture) {
  if (kid.seated) return false;
  kid.posture = kid.posture === posture ? 0 : posture;
  return true;
}
let punchAudio = null, punchSpark = null;
// A soft whoosh with a little pop; silent wherever Web Audio is not available.
function punchSound() {
  const Context = typeof AudioContext === 'function' ? AudioContext : typeof webkitAudioContext === 'function' ? webkitAudioContext : null;
  if (!Context) return;
  try {
    punchAudio ||= new Context();
    punchAudio.resume?.()?.catch?.(() => {});
    const at = punchAudio.currentTime;
    for (const [type, from, to, peak, length] of [['triangle', 620, 150, 0.05, 0.12], ['sine', 190, 90, 0.07, 0.09]]) {
      const osc = punchAudio.createOscillator(), gain = punchAudio.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(from, at);
      osc.frequency.exponentialRampToValueAtTime(to, at + length);
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(peak, at + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
      osc.connect(gain);
      gain.connect(punchAudio.destination);
      osc.start(at);
      osc.stop(at + length + 0.02);
    }
  } catch { punchAudio = null; }
}
// Where a punch lands: a friend or an indoor prop within reach, in front of the kid.
function punchTarget() {
  const fx = Math.sin(kid.face), fz = Math.cos(kid.face);
  const ahead = (x, z) => Math.hypot(x - kid.x, z - kid.z) < 1.6 && (x - kid.x) * fx + (z - kid.z) * fz > 0;
  const room = currentRoomName(), level = kid.level === 1 ? 1 : 0;
  const friend = typeof houseAvatars !== 'undefined' && houseAvatars.peersIn
    ? houseAvatars.peersIn(room).find(p => p.lv === level && ahead(p.x, p.z)) : null;
  if (friend) return { x: friend.x, z: friend.z };
  const props = typeof houseIndoorInteractions !== 'undefined' ? houseIndoorInteractions.SPOTS : [];
  return props.find(s => s.kind !== 'seat' && s.scene === room && (room !== '大厅' || s.level === level) && ahead(s.x, s.z)) || null;
}
function kidPunch() {
  if (kid.punch > 0 || !kidActionAllowed()) return false;
  kid.punch = PUNCH_S;
  punchSound();
  const hit = punchTarget();
  punchSpark = hit ? { x: hit.x, y: (inRoom() ? 0 : kidLocalY()) + 1.05, z: hit.z, age: 0 } : null;
  return true;
}
function stepKidAction(dt) {
  kid.punch = Math.max(0, (kid.punch || 0) - dt);
  if (punchSpark && (punchSpark.age += dt) > 0.34) punchSpark = null;
  if (kid.seated) kid.posture = kid.postureBlend = 0;
  const want = kid.posture || 0, now = kid.postureBlend || 0;
  const next = reducedMotion() ? want : now + (want - now) * (1 - Math.exp(-dt / 0.09));
  kid.postureBlend = Math.abs(want - next) < 0.005 ? want : next;
}
function drawPunchSpark() {
  if (!punchSpark) return;
  const { x, y, z, age } = punchSpark, out = 0.12 + age * 1.5, size = 0.11 * (1 - age / 0.34);
  for (let i = 0; i < 6; i++) {
    const a = i / 6 * Math.PI * 2;
    draw(CUBE, chain(translate(x + Math.cos(a) * out, y + Math.sin(a) * out, z), scale(size, size, size)), rgb(i % 2 ? '#ffe23a' : '#ffffff'), null, 1);
  }
}
// First person: a blocky right hand jabbing in from the lower right.
function drawPunchHand(pitch) {
  if (!(kid.punch > 0) || kid.seated) return;
  const reach = punchReach(kid.punch);
  const eye = 1.7 + eyeDrop() + (inRoom() ? kid.jumpY || 0 : kidLocalY());
  const at = chain(translate(kid.x, eye, kid.z), rotY(kid.face), rotX(-pitch), translate(-0.44 + 0.1 * reach, -0.3 + 0.07 * reach, 0.52 + 0.24 * reach));
  draw(CUBE, chain(at, translate(0, 0, -0.135), scale(0.085, 0.085, 0.16)), rgb(world?.shirt || '#e52521'));   // cuff meets the hand at -0.055
  draw(CUBE, chain(at, scale(0.11, 0.11, 0.11)), rgb('#ffc796'));
}
// The kid in any pose. o = { x, y, z, face, shirt, blend, punch, walk, moving, air, seated, only }.
// Also draws friends (avatars.js), so everyone crouches, crawls and punches alike.
// The holiday clothes on these joints (holiday-christmas.js). True: they were drawn and stand in for the plain body.
function drawKidSuit(id, only, torso, arms, thighs, shins, folded) {
  return !silhouetteColor && only !== 'head' && id > 0 && typeof houseChristmas !== 'undefined' &&
    houseChristmas.drawSuit?.(id, { torso, arms, thighs, shins, folded }, false) > 0;
}
function drawKidRig(o) {
  const { c, p } = blendWeights(o.blend || 0);
  const mix2 = (a, b, k) => a + (b - a) * k;
  const step = o.moving && !o.air ? Math.sin(o.walk) : 0;
  const reach = punchReach(o.punch);
  // Prone: the whole body tips forward to lie flat just above the floor.
  const root = chain(translate(o.x, o.y + 0.25 * p, o.z), rotY(o.face), translate(0, 0, -0.85 * p), rotX(p * Math.PI / 2));
  const hip = 0.62 - 0.36 * c;
  const torso = chain(root, translate(0, hip, 0), rotX(0.34 * c + 0.1 * reach * (1 - p)), translate(0, -0.62, 0));
  const head = chain(torso, translate(0, 1.24, 0), rotX(-0.3 * c - 1.3 * p), translate(0, -1.24, 0));
  const part = (base, x, y, z, w, h, d, col) => draw(CUBE, chain(base, translate(x, y, z), scale(w, h, d)), rgb(col));
  if (o.only !== 'head') {
    const thighs = [], shins = [], arms = [];
    for (const side of [-1, 1]) {
      const stride = step * side;          // left leg leads with +step
      const standing = o.seated ? -1.42 : o.air ? (side < 0 ? -0.5 : -0.3) : -stride * 0.7;
      const thigh = mix2(standing + c * (-1.35 + stride * 0.25), stride * 0.4, p), knee = 2.35 * c * (1 - p);
      const joint = chain(root, translate(side * 0.15, hip, 0), rotX(thigh));
      thighs.push(joint);
      shins.push(chain(joint, translate(0, -0.28, 0), rotX(knee)));
      let angle = mix2((o.seated ? -0.32 : o.air ? -1.1 : stride * 0.7) - 0.55 * c, -2.6 - stride * 0.5, p), jab = 0;
      if (side < 0 && reach) {             // the right hand (facing +z, right is -x)
        angle = mix2(angle, -1.65, Math.min(1.12, reach));
        jab = 0.26 * reach;
      }
      arms.push(chain(torso, translate(side * 0.39, 1.18, jab), rotX(angle)));
    }
    if (!drawKidSuit(o.hat, o.only, torso, arms, thighs, shins, !!o.seated || c > 0.35)) {
      thighs.forEach((joint, i) => {
        part(joint, 0, -0.14, 0, 0.2, 0.28, 0.22, '#2447c9');
        part(shins[i], 0, -0.095, 0, 0.2, 0.19, 0.22, '#2447c9');         // trouser ends where the shoe begins
        part(shins[i], 0, -0.27, 0.04, 0.22, 0.16, 0.3, '#6b3a12');
      });
      part(torso, 0, 0.92, 0, 0.58, 0.62, 0.34, o.shirt);
      for (const joint of arms) {
        // The sleeve ends at the wrist (-0.40): inside the hand, their back faces fought for the same pixels.
        part(joint, 0, -0.2, 0, 0.2, 0.4, 0.22, o.shirt);
        part(joint, 0, -0.48, 0.04, 0.22, 0.16, 0.3, '#ffc796');
      }
    }
  }
  part(head, 0, 1.5, 0, 0.56, 0.52, 0.5, '#ffc796');
  part(head, -0.12, 1.54, 0.26, 0.07, 0.1, 0.02, '#16121c');
  part(head, 0.12, 1.54, 0.26, 0.07, 0.1, 0.02, '#16121c');
  part(head, 0, 1.39, 0.26, 0.16, 0.04, 0.02, '#b0402a');
  part(head, 0, 1.72, -0.04, 0.62, 0.2, 0.56, '#6b3a12');
  part(head, 0, 1.84, 0, 0.6, 0.14, 0.54, '#ffd23f');
  part(head, 0, 1.8, 0.34, 0.4, 0.05, 0.22, '#ffd23f');
  if (!silhouetteColor && o.only !== 'head' && o.hat > 0 && typeof houseChristmas !== 'undefined' && houseChristmas.drawOutfit) {
    houseChristmas.drawOutfit(o.hat, head, false);
  }
}
function drawKid(only) {
  const shirt = world?.shirt || '#e52521';
  const seated = kid.seated;
  const bob = kid.moving ? Math.abs(Math.sin(kid.walk)) * .06 : 0;
  const yOff = seated ? (seated.y - 0.56) : kidLocalY() + bob * (1 - blendWeights(kid.postureBlend || 0).p);
  const hat = typeof houseChristmas !== 'undefined' ? houseChristmas.currentOutfit() : 0;
  if (kid.postureBlend > 0 || kid.punch > 0) {
    drawKidRig({ x: kid.x, y: yOff, z: kid.z, face: kid.face, shirt, blend: kid.postureBlend, punch: kid.punch,
      walk: kid.walk, moving: !seated && kid.moving, air: !seated && kid.jumpY > 0.06, seated: !!seated, only, hat });
    return;
  }
  const base = chain(translate(kid.x, yOff, kid.z), rotY(kid.face));
  const part = (x, y, z, w, h, d, c) =>
    draw(CUBE, chain(base, translate(x, y, z), scale(w, h, d)), rgb(c));
  const limb = (x, y, len, angle, c, end) => {
    const joint = chain(base, translate(x, y, 0), rotX(angle)), cloth = len - 0.08;   // up to the hand / shoe, not into it
    draw(CUBE, chain(joint, translate(0, -cloth / 2, 0), scale(0.2, cloth, 0.22)), rgb(c));
    draw(CUBE, chain(joint, translate(0, -len, 0.04), scale(0.22, 0.16, 0.3)), rgb(end));
  };
  const air = !seated && kid.jumpY > 0.06;
  const swing = !seated && kid.moving && !air ? Math.sin(kid.walk) * 0.7 : 0;
  const legL = seated ? -1.42 : air ? -0.5 : swing;
  const legR = seated ? -1.42 : air ? -0.3 : -swing;
  const armL = seated ? -0.32 : air ? -1.1 : -swing;
  const armR = seated ? -0.32 : air ? -1.1 : swing;
  const joint = (x, y, angle) => chain(base, translate(x, y, 0), rotX(angle));
  const legs = [joint(-0.15, 0.62, legL), joint(0.15, 0.62, legR)];
  if (only !== 'head' && !drawKidSuit(hat, only, base, [joint(-0.39, 1.18, armL), joint(0.39, 1.18, armR)], legs, legs.map(m => chain(m, translate(0, -0.28, 0))), !!seated)) {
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
  if (!silhouetteColor && only !== 'head' && hat > 0 && typeof houseChristmas !== 'undefined' && houseChristmas.drawOutfit) {
    houseChristmas.drawOutfit(hat, base, false);
  }
}

// ---------------------------------------------------------------- playing

function open(machine) {
  if (machine.game.builtin === 'starcatch' && typeof starCatch !== 'undefined') {
    clearKeys();
    starCatch.open();
    guardStarCatch();
    return;
  }
  playing = true;
  exitSure = false;
  if (typeof EXTRA_CABINET_ART !== 'undefined' && EXTRA_CABINET_ART.attract) EXTRA_CABINET_ART.attract(null, true, clock);
  clearKeys();
  document.getElementById('name').textContent = machine.game.title;
  player.hidden = false;
  playingId = machine.game.id;
  // Full-bleed games fill the whole viewport and fade in; they provide their own way out.
  player.classList?.toggle('seamless', !!machine.game.seamless);
  player.classList?.remove('ready');
  seamlessGame = machine.game.seamless ? machine.game : null;
  if (seamlessGame) {
    player.style?.setProperty?.('--door', seamlessGame.glow || '#e9a954');
    const copy = document.getElementById('doorCopy');
    if (copy) copy.textContent = seamlessGame.id === 'sunset-circuit' ? '正在进入 HAPPY RACE…' : seamlessGame.id === 'starlight-arena' ? '正在进入砂城…' : seamlessGame.id === 'splash-dash' ? '正在跳进泳池…' : seamlessGame.id === 'fire-ice' ? '正在步入神庙…' : '正在推开木门…';
  }
  // Never leave the doorway light up if a game fails to report its first frame.
  if (seamlessGame && typeof setTimeout === 'function') setTimeout(() => {
    if (playing && seamlessGame === machine.game) player.classList?.add('ready');
  }, 4000);
  bridgeTable();
  window.houseSpatialVoice?.setInGame?.(true);
  bridgeMic();
  frameEl.src = machine.game.url;
}

// ---------------------------------------------------------------- leaving a game: asked first
// Esc and every exit button only ask; Esc again goes on playing, Enter leaves. One dialog (#exitConfirm) for all
// games. close() below never asks: it is for the house itself (a closed room, a relocation).
const exitGuard = (() => {
  let ask = null;                              // { leave, resume } while the question is up
  const box = () => (typeof document !== 'undefined' ? document.getElementById('exitConfirm') : null);
  function open({ host, leave, resume }) {
    if (ask) return true;
    const el = box();
    if (!el || typeof host?.appendChild !== 'function') return false;    // nothing to ask with: the caller just leaves
    ask = { leave, resume };
    if (el.parentNode !== host) host.appendChild(el);                    // a modal dialog covers everything outside it
    el.hidden = false;
    window.focus?.();                          // the keys come out of the game's frame
    el.focus?.({ preventScroll: true });
    return true;
  }
  function dismiss() {
    const was = ask;
    ask = null;
    const el = box();
    if (was && el) {
      el.hidden = true;
      if (el.parentNode !== document.body) document.body?.appendChild?.(el);   // out of a dialog that is about to be emptied
    }
    return was;
  }
  function settle(leaving) {
    const was = dismiss();
    if (was) (leaving ? was.leave : was.resume)?.();
    return !!was;
  }
  // While the question is up nothing else hears the keyboard. A held Esc is still the one that asked.
  function key(e) {
    if (!ask) return false;
    e.stopImmediatePropagation?.();
    const esc = e.code === 'Escape', enter = e.code === 'Enter' || e.code === 'NumpadEnter';
    if (!esc && !enter) return true;           // Tab and Space work the two buttons
    e.preventDefault();
    if (!e.repeat) settle(enter);
    return true;
  }
  return Object.freeze({ open, settle, dismiss, key, get active() { return !!ask; } });
})();
addEventListener('keydown', e => exitGuard.key(e), true);
document.getElementById('exitResume')?.addEventListener?.('click', () => exitGuard.settle(false));
document.getElementById('exitLeave')?.addEventListener?.('click', () => exitGuard.settle(true));

let exitSure = false;                          // the player said yes: the game's own goodbye needs no second question
function closeGame({ force = false } = {}) {
  if (!playing) return false;
  if (force || exitSure) { close(); return true; }
  const asked = exitGuard.open({ host: player, leave: leaveGame, resume: () => frameEl.contentWindow?.focus?.() });
  if (!asked) close();
  else if (window.houseGamePointer?.native?.()) gamePointer(false);      // the buttons need the cursor
  return true;
}
// Let the game say goodbye to its table and close its sounds, then shut it whether or not it answered.
function leaveGame() {
  const id = playingId;
  exitSure = true;
  toGame({ v: 1, type: 'exit_ok', game: id });
  if (typeof setTimeout !== 'function') return close();
  setTimeout(() => { if (playing && exitSure && playingId === id) close(); }, 180);
}
// 团子接星星 lives in the house's own dialog: its Esc, 关闭 × and 返回 ask too, until the round is over.
function guardStarCatch() {
  const d = document.getElementById('desk');
  if (!d?.addEventListener || !d.open || typeof starCatch.debug !== 'function') return;
  const running = () => { const s = starCatch.debug(); return s.open && !s.state?.over; };
  const pause = on => { if (running() && starCatch.debug().paused !== on) d.querySelector?.('.sc-pause')?.click?.(); };
  const ask = () => {
    const paused = starCatch.debug().paused;
    if (!exitGuard.open({ host: d, leave: () => d.close(), resume: () => { if (!paused) pause(false); d.querySelector?.('.sc-root')?.focus?.({ preventScroll: true }); } })) return false;
    pause(true);
    return true;
  };
  const onCancel = e => { if (e.target === d && running() && ask()) e.preventDefault(); };
  const onClick = e => {
    if (exitGuard.active || !running() || !(e.target?.closest?.('.sc-back') || e.target === d.firstElementChild)) return;
    if (ask()) { e.preventDefault(); e.stopImmediatePropagation(); }
  };
  const done = () => {
    if (d.open) return;
    exitGuard.dismiss();
    d.removeEventListener('cancel', onCancel);
    d.removeEventListener('click', onClick, true);
    d.removeEventListener('close', done);
  };
  d.addEventListener('cancel', onCancel);
  d.addEventListener('click', onClick, true);
  d.addEventListener('close', done);
}

function close() {
  exitGuard.dismiss();
  exitSure = false;
  if (typeof window !== 'undefined') window.houseGamePointer?.release?.();
  try {
    if (typeof document !== 'undefined' && document.pointerLockElement && typeof document.exitPointerLock === 'function')
      document.exitPointerLock();
  } catch {}
  playing = false;
  if (canvas?.style) canvas.style.visibility = '';
  clearKeys();
  player.hidden = true;
  player.classList?.remove('seamless');
  player.classList?.remove('ready');
  if (seamlessGame) leaveDoorway(seamlessGame);
  seamlessGame = null;
  unbridgeTable();
  window.houseSpatialVoice?.setInGame?.(false);
  unbridgeMic();
  frameEl.src = 'about:blank';       // stops the game's sound and loop
  window.focus();
}

// Launcher protocol v1. Games opened from file:// have opaque origins, so messages go to '*'
// and are trusted only by their source window. Older cabinets still send 'arcade:exit'.
let playingId = null, seamlessGame = null;
// Back on the doorstep, facing out, as the doorway light fades.
function leaveDoorway(game) {
  if (typeof kid !== 'undefined' && game.door) kid.face = Math.atan2(game.door.x - game.wall, 0);
  const veil = document.getElementById('doorVeil');
  if (!veil?.classList) return;
  veil.style?.setProperty?.('--door', game.glow || '#e9a954');
  veil.classList.remove('leaving');
  void veil.offsetWidth;                       // restart the fade
  veil.classList.add('leaving');
}
// The house microphone, reachable without leaving the game. Games with their own voice are told when it is
// open, so nobody is ever heard twice.
let micUnsub = null, micTold = false;
const parentMicOn = () => !!window.houseRtc?.state?.()?.micOpen;
function paintBarMic() {
  const button = document.getElementById('barMic');
  if (!button) return;
  const online = !!window.houseNet?.isOnline?.(), on = online && parentMicOn();
  button.hidden = !online;
  button.textContent = on ? '🎙️ 已开麦' : '🎤 点击开麦';
  button.setAttribute?.('aria-pressed', String(on));
  player.classList?.toggle('has-mic', online);
}
function bridgeMic() {
  unbridgeMic();
  micTold = parentMicOn();
  paintBarMic();
  micUnsub = window.houseNet?.onVoice?.(() => {
    paintBarMic();
    if (micTold !== parentMicOn()) {
      micTold = parentMicOn();
      toGame({ v: 1, type: 'net_ctx', net: tableNet()?.getTableContext() ?? null, parentMicOn: micTold });
    }
  }) || null;
}
function unbridgeMic() {
  micUnsub?.();
  micUnsub = null;
}
document.getElementById('barMic')?.addEventListener?.('click', async () => {
  await window.houseNet?.toggleMic?.();
  paintBarMic();
  frameEl.contentWindow?.focus?.();
});
let tableUnsubs = [], tableGame = '', voiceTimer = 0, voiceLit = false;
// Who is talking on the house voice, so a game can light their seat. ~6 Hz while anyone is, once after.
function relayVoiceSpeaking() {
  const state = typeof window !== 'undefined' ? window.houseRtc?.state?.() : null;
  if (!state) return;
  const speakingPeers = (state.remotePeers || []).filter(p => p.speaking && !p.muted).map(p => p.peerId);
  const lit = !!state.speaking || speakingPeers.length > 0;
  if (lit || voiceLit) toGame({ v: 1, type: 'house-voice-speaking', speakingPeers, localSpeaking: !!state.speaking });
  voiceLit = lit;
}
const tableNet = () => typeof houseNet !== 'undefined' && houseNet.getTableContext ? houseNet : null;
const toGame = data => { if (playing) frameEl.contentWindow?.postMessage?.(data, '*'); };
function unbridgeTable() {
  for (const off of tableUnsubs.splice(0)) off();
  if (voiceTimer) clearInterval(voiceTimer);
  voiceTimer = 0;
  voiceLit = false;
  if (tableGame) tableNet()?.leaveTable?.(tableGame);
  tableGame = '';
}
// Online table channel: relay <-> the open game, only for the game that is open.
function bridgeTable() {
  unbridgeTable();
  const net = tableNet();
  if (!net) return;
  tableGame = playingId;
  net.enterTable?.(tableGame);                 // before `init`, so the context already names the table host
  if (typeof setInterval === 'function') voiceTimer = setInterval(relayVoiceSpeaking, 160);
  tableUnsubs = [
    net.onTableMsg(msg => { if (msg.game === playingId) toGame({ v: 1, type: 'table_recv', msg }); }),
    net.onTableContext(ctx => toGame({ v: 1, type: 'net_ctx', net: ctx, parentMicOn: parentMicOn() })),
  ];
}
// Game sound is its own switch. The album song switch must never silence a game.
const gameSoundOff = () => { try { return localStorage.getItem('house-game-sound') === 'off'; } catch { return false; } };
if (typeof window !== 'undefined') window.houseGameSound = Object.freeze({
  isOff: gameSoundOff,
  setOff: off => { try { localStorage.setItem('house-game-sound', off ? 'off' : 'on'); } catch {} },
});
frameEl.addEventListener('load', () => {
  if (!playing) return;
  frameEl.contentWindow.focus();
  frameEl.contentWindow.postMessage?.({ v: 1, type: 'init', game: playingId,
    muted: gameSoundOff(), reducedMotion: reducedMotion(),
    selfName: (typeof world !== 'undefined' && world?.name) || '房主',
    selfShirt: (typeof world !== 'undefined' && world?.shirt) || '#e52521',
    net: tableNet()?.getTableContext() ?? null, parentMicOn: parentMicOn() }, '*');
});
// Mouse-look inside a cabinet game: the Mac app owns the lock and the room relays it; browsers lock in the game.
function gamePointer(want) {
  const bridge = typeof window !== 'undefined' ? window.houseGamePointer : null, id = playingId;
  const state = (locked, mode) => toGame({ v: 1, type: 'pointer_state', locked, mode });
  if (!bridge?.native?.()) return state(false, 'browser');
  if (!want) {
    bridge.release();
    return state(false, 'native');
  }
  bridge.acquire(event => {
    if (!playing || playingId !== id) return;
    if (event.type === 'state') state(event.locked, 'native');
    else toGame({ v: 1, ...event, type: 'pointer_' + event.type });
  });
}
document.getElementById('back').addEventListener('click', () => closeGame());
addEventListener('message', e => {
  if (!playing || e.source !== frameEl.contentWindow) return;
  if (e.data === 'arcade:exit') return closeGame();
  const data = e.data;
  if (!data || data.v !== 1 || data.game !== playingId) return;
  if (data.type === 'exit') closeGame();
  else if (data.type === 'ready') {
    player.classList?.add('ready');
    if (seamlessGame && canvas?.style) setTimeout(() => {
      if (playing && seamlessGame && canvas?.style) canvas.style.visibility = 'hidden';
    }, 160);
  }
  else if (data.type === 'pointer') gamePointer(!!data.want);
  else if (data.type === 'table_send') tableNet()?.sendTableMsg(data.game, data.payload, data.to);
  else if (data.type === 'score' && Number.isFinite(data.value) && typeof houseTownGames !== 'undefined')
    houseTownGames.recordScore(data.game, data.value);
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
  // Esc, one press = one step, in this order: text field, online panel, room screen, dialog / viewer /
  // saves, game, hub, immersed, nothing open. Holding it never chains two steps.
  if (e.code === 'Escape') {
    if (e.repeat) { e.preventDefault(); return; }
    // Mouse-look: nothing else can be open, so the one press frees the cursor and shows the hub.
    if (typeof window !== 'undefined' && window.houseIsPointerLocked?.()) {
      e.preventDefault();
      window.houseUnlockPointer?.();
      window.houseImmersion?.openHub();
      return;
    }
    const field = document.activeElement;
    if (field && (/^(INPUT|TEXTAREA|SELECT)$/.test(field.tagName) || field.isContentEditable)) {
      e.preventDefault();
      field.blur?.();
      return;
    }
    // Multiplayer dialogs dismiss even when focus rests on document.body.
    if (typeof houseNet !== 'undefined' && houseNet.handleEscape?.()) {
      e.preventDefault();
      return;
    }
    // Seated at the grand piano: Escape lets go of every key, then stands up.
    if (typeof housePiano !== 'undefined' && housePiano.handleEscape()) {
      e.preventDefault();
      return;
    }
    // Seated at the study's game table: Escape stands up.
    if (typeof houseChess !== 'undefined' && houseChess.handleEscape()) {
      e.preventDefault();
      return;
    }
    // Docked at the study reading screen: Escape stands up.
    if (typeof houseStudy !== 'undefined' && houseStudy.handleEscape()) {
      e.preventDefault();
      return;
    }
    // Docked wall screens park before the overlayOpen() early-return.
    if (typeof houseStereo !== 'undefined' && houseStereo.isOpen?.()) {
      e.preventDefault();
      houseStereo.handleEscape?.();
      return;
    }
    const screen = [typeof houseCinema !== 'undefined' ? houseCinema : null, typeof houseWebRoom !== 'undefined' ? houseWebRoom : null]
      .find(owner => owner?.isWallDocked?.());
    if (screen && !document.fullscreenElement) {
      e.preventDefault();
      screen.handleEscape();
      return;
    }
  }
  if (document.getElementById('desk').open || switching || (typeof mediaRooms!=='undefined' && mediaRooms.overlayOpen())) return;
  if (typeof housePiano !== 'undefined' && housePiano.isOpen()) return;   // the keys are the piano's
  if (typeof houseStudy !== 'undefined' && houseStudy.isOpen()) return;
  if (typeof houseChess !== 'undefined' && houseChess.isOpen()) return;
  if (playing) { if (e.code === 'Escape') { e.preventDefault(); closeGame(); } return; }
  if (menuOpen) { if (e.code === 'Escape') closeMenu(); return; }
  if (shown >= 0) { viewerKey(e); return; }
  // The house uses these keys itself, held ones too. An unclaimed key goes back to macOS, which answers with a beep.
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName || '') || !!e.target?.isContentEditable;
  if (!typing && !e.ctrlKey && !e.metaKey && !e.altKey &&
      (/^Key[WASDVPECMOTRFXG]$/.test(e.code) || e.code === 'KeyY' || /^Key[QZ]$/.test(e.code) && !e.shiftKey)) e.preventDefault();
  // M town map, O friends, Y quick chat (T is push-to-talk, net.js; both are swallowed so macOS never beeps). R (walkie-talkie) is immersion.js's. Saving has no key on purpose.
  if (['KeyM', 'KeyO', 'KeyY'].includes(e.code)) {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName || '')) return;
    e.preventDefault();                                 // the letter must not land in a field that opens under it
    if (e.code === 'KeyM') houseMap();
    else if (e.code === 'KeyO') window.houseNet?.togglePanel?.();
    else window.houseNet?.quickChat?.();
    return;
  }
  if (e.code === 'KeyR') return;                        // the walkie-talkie's (immersion.js); no longer a recentre
  // Camera keys (B1a). Never with a modifier, so browser and editor shortcuts
  // (Ctrl+Z, Cmd+Q ...) are left alone. They do not cancel a click-to-walk.
  if (['KeyQ', 'KeyZ', 'Home'].includes(e.code)) {
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    if (e.code === 'Home') e.preventDefault();
    if (e.code === 'KeyQ' || e.code === 'KeyZ') keys.add(e.code);
    else if (!e.repeat) cameraRig.recenter(firstPerson);
    return;
  }
  // G throws the holiday hat (holiday-christmas.js). Like F it never cancels a click-to-walk.
  if (e.code === 'KeyG') {
    if (e.ctrlKey || e.metaKey || e.altKey || !kidActionAllowed(e.target)) return;
    e.preventDefault();
    if (!e.repeat && typeof houseChristmas !== 'undefined') houseChristmas.tossHat();
    return;
  }
  // C crouch, X crawl, F punch. They never cancel a click-to-walk.
  if (['KeyC', 'KeyX', 'KeyF'].includes(e.code)) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    // A focused photo keeps C (caption) and F (hang it on the wall).
    if (e.code !== 'KeyX' && typeof galleryKey === 'function' && galleryKey(e)) return;
    if (e.repeat || !kidActionAllowed(e.target)) return;
    e.preventDefault();
    // In the cinema X looks straight at the screen, standing or seated; everywhere else it is the crawl.
    if (e.code === 'KeyX' && scene === '影院' && typeof houseCinema !== 'undefined' && houseCinema.faceScreen?.()) return;
    if (e.code === 'KeyF') kidPunch();
    else togglePosture(e.code === 'KeyC' ? 1 : 2);
    return;
  }
  destination = null;
  // Hub open: back into the house. Otherwise: open it (the hall is one of its buttons).
  if (e.code === 'Escape') {
    e.preventDefault();
    const hub = typeof window !== 'undefined' ? window.houseImmersion : null;
    if (hub?.hubOpen) hub.resume(); else hub?.openHub();
    return;
  }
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
      } else { kid.posture = 0; kid.jumpBuffer = 0.11; }
    }
    return;
  }
  // E does exactly what the prompt says: both ask houseInteract (immersion.js).
  if (e.code === 'KeyE') {
    const act = typeof houseInteract !== 'undefined' ? houseInteract.current() : null;
    // preventDefault keeps this "e" out of a field that opens under it.
    if (act) { e.preventDefault(); act.run(); return; }
  }
  if (e.code === 'Enter') {
    if (nearbyDoor()) return toggleDoor(nearbyDoor());
    if (scene === '大厅' && kid.z > 21.5 && typeof houseTownGames !== 'undefined') {
      const spot = houseTownGames.nearest(kid.x, kid.z);
      if (spot) { e.preventDefault(); houseTownGames.activate(spot.id); return; }
    }
    if (typeof mediaRooms!=='undefined' && (mediaRooms.engine(scene) || scene==='大厅' && mediaRooms.nearbyPortal(kid.x,kid.z))) return useScene();
  }
  if (galleryKey(e)) return;
  // Arrows are the wall-screen remote (immersion.js), never walking or turning: WASD and the mouse do that.
  if (e.code.startsWith('Arrow')) return;
  if (e.code === 'KeyP' && typeof companion !== 'undefined' && companion.tryPet()) return;
  keys.add(e.code);
  if (e.code !== 'Enter') return;
  if (scene) {
    // Enter opens the piano only from beside it (a guitar or the record player answers from its own spot).
    if (scene === '音乐室' && typeof houseInteract !== 'undefined' && houseInteract.byPiano?.() === false &&
      !(typeof indoorFocus === 'function' && indoorFocus())) return;
    return useScene();
  }
  if (near && near.game) open(near);
  else galleryEnter();
});

const machineBlocks = (x,z) => machines.some(m => {
  const [lx, lz] = cabinetGeom.toLocal(m, x, z);
  return Math.abs(lx) < 1.35 && lz > -1 && lz < 1.1;
});

function stepJump(dt) {
  const grounded = !(kid.jumpY > 0) && !(kid.vy > 0);
  kid.coyote = grounded ? COYOTE_S : Math.max(0, kid.coyote - dt);
  kid.jumpBuffer = Math.max(0, kid.jumpBuffer - dt);
  if (kid.jumpBuffer > 0 && kid.coyote > 0 && !kid.seated) {
    kid.vy = JUMP_V0; kid.jumpY = 1e-4; kid.jumpBuffer = 0; kid.coyote = 0; kid.posture = 0;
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
  const seatedAtPiano = (typeof housePiano !== 'undefined' && housePiano.isOpen()) ||
    (typeof houseStudy !== 'undefined' && houseStudy.isOpen()) ||
    (typeof houseChess !== 'undefined' && houseChess.isOpen());
  if (menuOpen || desk.open || seatedAtPiano) clearJump();
  if (seatedAtPiano) kid.moving = false;
  if (switching || menuOpen || desk.open || seatedAtPiano || shown >= 0 || (typeof mediaRooms!=='undefined' && mediaRooms.overlayOpen())) return;     // between two rooms, or in the menu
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
  const speed = (held('ShiftLeft', 'ShiftRight') ? 9 : 4.5) * (POSTURE_SPEED[kid.posture] ?? 1);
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
      if (typeof galleryBenchClamp === 'function') galleryBenchClamp(oldX, oldZ);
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
      kid.walk += dt * (kid.posture ? 8 : 11);
      if (!(kid.jumpY > 0.02)) {
        const stride = Math.floor(kid.walk / Math.PI);
        if (stride !== lastStride) { lastStride = stride; footstep(); }
      }
    }
    if (oldX === kid.x && oldZ === kid.z) { destination = null; kid.vx = kid.vz = 0; }
    if (kid.moving && !scene && kid.x>WALL) galleryStep(dz / Math.hypot(dx, dz));
  }
  if (scene) {
    if (typeof EXTRA_CABINET_ART !== 'undefined' && EXTRA_CABINET_ART.attract) EXTRA_CABINET_ART.attract(null, false, clock);
    scenePrompt(); outdoorPrompt(); return;
  }
  // Filter eligible machines first, then pick the nearest of those.
  const dist = m => {
    const [x, z] = cabinetGeom.stand(m);
    return Math.hypot(kid.x - x, kid.z - z);
  };
  const candidates = machines.filter(m =>
    cabinetGeom.toLocal(m, kid.x, kid.z)[1] > 0 &&
    dist(m) < 1.75 &&
    inSight(m.x, m.z)
  );
  near = candidates.reduce((a, b) => !a || dist(b) < dist(a) ? b : a, null);
  if (typeof EXTRA_CABINET_ART !== 'undefined' && EXTRA_CABINET_ART.attract) {
    const nearId = near && EXTRA_CABINET_ART.scenes && EXTRA_CABINET_ART.scenes[near.game.id] ? near.game.id : null;
    EXTRA_CABINET_ART.attract(nearId, playing, clock);
  }
  const msg = galleryPrompt() ??
    (!near ? 'WASD to walk. Play a game, or press H for the map'
    : `Press ENTER to play ${near.game.title}`);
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

// What photo-tunnel.js needs from this renderer; null during recording and silhouette passes.
function galleryFx() {
  if (structureLog || silhouetteColor) return null;
  return { gl, draw, mesh, QUAD, CUBE, translate, scale, rotX, rotY, chain, stencil: portalStencil, viewProj: projection,
    localViewProj: currentViewProj(), resetCache: resetGlCache,
    setViewProj: m => gl.uniformMatrix4fv(U.viewProj, false, m),
    hidden: group => !!cutawayState?.hiddenGroups.has(group) };
}

// Everything solid in the current frame, without the characters.
function drawScenery() {
  if (inRoom()) {
    const o = typeof galleryOrigin === 'function' ? galleryOrigin() : { x: 0, z: 0 };
    setDrawOrigin(o.x, o.z);
    // Queued light adds the origin, but an album room is drawn at 0: take it off again (the brass uplights).
    if (projection) lightView = mul(projection, translate(-o.x, 0, -o.z));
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
  // The camera flying past them into a memory tunnel leaves both out.
  const passed = typeof galleryTransitionPassedKid === 'function' && galleryTransitionPassedKid();
  const tuanzi = !passed && !inRoom() && !mediaArea(currentArea().name) && typeof companion !== 'undefined';
  // With the camera pulled in to the kid's head, the kid is left out.
  const showKid = !firstPerson && !passed && !cutawayState?.nearHidden &&
    !(typeof houseWebRoom !== 'undefined' && houseWebRoom.isWallDocked?.()) &&
    !(typeof houseCinema !== 'undefined' && houseCinema.isWallDocked?.()) &&
    !(typeof houseStereo !== 'undefined' && houseStereo.isWallDocked?.()) &&
    !(typeof housePiano !== 'undefined' && housePiano.isOpen()) &&
    !(typeof houseChess !== 'undefined' && houseChess.isOpen()) &&
    !(typeof houseStudy !== 'undefined' && houseStudy.isWallDocked?.());
  if (showKid && !kid.seated && cutawayState?.furnitureOccluded) {
    drawSilhouette(kidShade(), drawKid);
    if (tuanzi) drawSilhouette(TUANZI_SHADE, () => companion.draw());
  }
  if (tuanzi) companion.draw();
  if (showKid) drawKid();
  drawPunchSpark();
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
  if (!cutout || !gl || gl.isContextLost?.() || !projection || !(cutout.w > 0 && cutout.h > 0)) return;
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

// ---------------------------------------------------------------- a lost 3D picture
// macOS WebKit may drop the WebGL context of a backgrounded page. Programs, buffers and textures do not
// survive that, so the house remembers the spot and reloads straight back to it.
let glLost = false, glTimer = 0, loopFault = '';
function onGlLost() {
  setWallCutoutClass(false);                    // never a see-through page over an empty canvas
  if (glLost) return;
  glLost = true;
  try { if (typeof savePosition === 'function') savePosition(); } catch {}
  if (typeof document !== 'undefined' && document.body) {
    const pill = document.createElement('div');
    pill.setAttribute('role', 'status');
    pill.textContent = '正在恢复 3D 画面…';
    pill.style.cssText = 'position:fixed;left:50%;top:16px;transform:translateX(-50%);z-index:99;padding:6px 16px;' +
      'border-radius:999px;background:#2b1d17;color:#f6e9d2;border:1px solid #c9a24a;pointer-events:none';
    document.body.appendChild(pill);
  }
  let again = false;                            // a second loss right after a reload waits longer
  try { again = Date.now() - Number(sessionStorage.getItem('house-gl-reload')) < 8000; } catch {}
  glTimer = setTimeout(reloadForGl, again ? 5000 : 600);
}
function reloadForGl() {
  if (!glLost) return;
  clearTimeout(glTimer);
  // A running game or an open notebook would be thrown away: wait until it is closed.
  if (playing || typeof desk !== 'undefined' && desk.open) { glTimer = setTimeout(reloadForGl, 500); return; }
  try {
    if (typeof savePosition === 'function') savePosition();
    sessionStorage.setItem('house-quick-restore', '1');
    if (typeof menuOpen === 'undefined' || !menuOpen) sessionStorage.setItem('house-quick-resume', '1');
    sessionStorage.setItem('house-gl-reload', String(Date.now()));
  } catch {}
  location.reload();
}
canvas.addEventListener?.('webglcontextlost', e => { e.preventDefault(); onGlLost(); });
canvas.addEventListener?.('webglcontextrestored', () => { onGlLost(); reloadForGl(); });
// The Mac app asks on return: WebKit can lose the context without telling a backgrounded page.
function houseCheckGl() {
  if (!gl?.isContextLost?.()) return true;
  onGlLost();
  return false;
}
if (typeof window !== 'undefined') window.houseCheckGl = houseCheckGl;

function loop(now) {
  const gap = now - last, dt = Math.min(gap / 1000, 0.05);
  lastFrameDt = dt;
  last = now;
  const frameStart = performance.now();
  perfBegin();
  try {
  // A seamless game hides the canvas; it must never stay hidden once the game is gone.
  if (!playing && canvas?.style?.visibility === 'hidden') canvas.style.visibility = '';
  if (gl && gl.isContextLost?.()) houseCheckGl();
  else if (!playing) {
    touchPad.refresh();
    clock += dt;
    perfPhase('ui', () => {
      update(dt);
      stepKidAction(dt);
      if (typeof indoorTick === 'function') indoorTick(dt);
      if (typeof houseChristmas !== 'undefined') houseChristmas.tick(dt);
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
    // One warm-up slice (warmup.js); its first-use draws are cleared away just below.
    if (typeof houseWarm !== 'undefined') houseWarm.step(frameStart);
    gl.viewport(0, 0, w, h);
    gl.clearColor(0.09, 0.08, 0.18, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | (gl.STENCIL_BUFFER_BIT || 0));
    // One camera rig for both views (camera-rig.js). It works in world space and
    // hands back area-local matrices, so projection keeps its old meaning.
    const drop = eyeDrop(), lift = inRoom() ? kid.jumpY || 0 : 0;
    cameraRig.setEyeHeight?.(kid.seated?.eyeY ?? (drop || lift ? 1.7 + drop + lift : undefined));
    // Optical telephoto in front of a 3D portal photo (gallery.js); 1 everywhere else.
    if (typeof galleryFovScale === 'function' && cameraRig.setFovScale) cameraRig.setFovScale(galleryFovScale(w / h));
    let cam = cameraRig.frame({ firstPerson, x: kid.x, y: inRoom() ? 0 : kidLocalY(), z: kid.z, face: kid.face,
      area: inRoom() ? null : currentArea(), aspect: w / h, dt });
    // Seated in the cinema the lens leans in: frame again from that pose. The kid does not move.
    const sv = typeof houseCinema !== 'undefined' ? houseCinema.seatView?.(w / h, dt) : null;
    if (sv) cam = cameraRig.frame({ firstPerson, x: sv.x, y: kidLocalY(), z: sv.z, face: kid.face + sv.turn,
      area: currentArea(), aspect: w / h, dt, eyeY: sv.eyeY, tanHalf: sv.tanHalf });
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
    if (typeof housePiano !== 'undefined') cam = housePiano.dockCamera(cam, w / h, dt) || cam;
    if (typeof houseStudy !== 'undefined') cam = houseStudy.dockCamera(cam, w / h, dt) || cam;
    if (typeof houseChess !== 'undefined') cam = houseChess.dockCamera(cam, w / h, dt) || cam;
    const gliding = typeof galleryTransitionScene === 'function' && galleryTransitionScene();
    if (gliding) {
      // The memory tunnel replaces the room until the album is ready.
      wallPaceTick(gap, null, false);
      setWallCutoutClass(false);
      try {
        cam = galleryTransitionCamera(cam, w / h);
        projection = cam.viewProj;
        galleryTransitionDraw(w / h);
      } catch (error) { console.warn(error); finishTransition(); }
    } else {
      // The Starlight Lift raises or lowers the eye for a moment.
      if (typeof galleryTransitionCamera === 'function') cam = galleryTransitionCamera(cam, w / h);
      projection = cam.viewProj;
      // Send the parked wall quad before the draw calls: the app places it as soon as it arrives.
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
      if (typeof houseStudy !== 'undefined') {
        wallCutout = houseStudy.syncWallViewport(projection, canvas.clientWidth, canvas.clientHeight) || wallCutout;
      }
      wallPaceTick(gap, cam.view, !!wallCutout);
      setDepthCamera(cam, inRoom() || typeof currentArea !== 'function' ? null : currentArea());
      perfPhase('scene', () => drawSky(cam));
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.uniformMatrix4fv(U.viewProj,false,projection);
      lightQueue.length = 0;
      lightView = null;
      perfPhase(inRoom() ? 'scene' : 'house', drawScenery);
      if (!inRoom() && scene === '大厅' && typeof houseChristmas !== 'undefined') {
        gl.uniformMatrix4fv(U.viewProj, false, projection);
        houseChristmas.drawSnow(cam, clock);
      }
      // Candle flames, golden motes and the wand's light (hogwarts-magic.js), queued for drawLight().
      if (typeof houseWizardry !== 'undefined') houseWizardry.drawGlow(cam, clock);
      perfPhase('kid', drawCharacters);
      perfPhase(inRoom() ? 'scene' : 'house', drawLight);
      if (wallCutout) {
        punchWallCutout(wallCutout);
        gl.flush?.();
      }
      if (typeof houseWebRoom !== 'undefined') houseWebRoom.flushWallQuad?.();
      if (typeof houseCinema !== 'undefined') houseCinema.flushWallQuad?.();
      if (typeof houseStereo !== 'undefined') houseStereo.flushWallQuad?.();
      if (typeof houseStudy !== 'undefined') houseStudy.flushWallQuad?.();
      setWallCutoutClass(!!wallCutout);
      if (firstPerson && kid.punch > 0) {
        gl.clear(gl.DEPTH_BUFFER_BIT);           // the hand is never buried in a wall
        drawPunchHand(cam.pitch);
      }
      if (typeof galleryTransitionActive === 'function' && galleryTransitionActive()) {
        try { galleryTransitionDraw(w / h); } catch (error) { console.warn(error); finishTransition(); }
      }
    }
    if (typeof window !== 'undefined' && typeof window.__housePostFrame === 'function') {
      const cb = window.__housePostFrame; window.__housePostFrame = null; try { cb(canvas); } catch {}
    }
    if (typeof houseNet !== 'undefined' && houseNet.tick) {
      houseNet.tick(dt, {
        room: currentRoomName(), x: kid.x, z: kid.z, lv: kid.level === 1 ? 1 : 0, yaw: kid.face, moving: kid.moving,
        seatId: kid.seated?.id || null, vp: projection, vw: canvas.clientWidth, vh: canvas.clientHeight,
        ps: kid.posture, pn: kid.punch > 0 ? 1 : 0, y: kid.seated ? 0 : kid.jumpY || 0,
      });
    }
    // Friends' voices follow their avatars; the listener is this kid, facing where the camera does.
    if (typeof houseSpatialVoice !== 'undefined') houseSpatialVoice.update(dt, cam.view);
    // Films and records too: the virtual speakers stay in the room while the head turns.
    if (typeof houseAudioStage !== 'undefined') houseAudioStage.updateListener(cam.view, currentRoomName());
  } else {
    setWallCutoutClass(false);
    if (typeof houseSpatialVoice !== 'undefined') houseSpatialVoice.update(dt);   // doors and friends still move
  }
  } catch (error) {
    // One bad frame must never stop the house: say it once and carry on with the next.
    if (loopFault !== String(error)) { loopFault = String(error); console.error('[house] frame failed:', error); }
  }
  const frameMs = performance.now() - frameStart;
  perfEnd(frameMs);
  if (typeof houseWarm !== 'undefined') houseWarm.frameDone(frameMs);
  requestAnimationFrame(loop);
}
// Browser-only low-priority idle prefetch: warms Three.js and the 5 outdoor games' core scripts
// into the HTTP cache after the hall settles, pausing whenever a game is open or the tab is hidden.
(() => {
  if (typeof window === 'undefined' || window.houseDesktop?.native || typeof fetch !== 'function'
    || typeof location === 'undefined' || !/^https?:$/i.test(location.protocol || '')) return;
  const QUEUE = [
    'vendor/three.min.js',
    'games/fire-ice/index.html', 'games/fire-ice/course.js', 'games/fire-ice/physics.js',
    'games/fire-ice/partner.js', 'games/fire-ice/net-duo.js', 'games/fire-ice/characters.js',
    'games/fire-ice/render.js', 'games/fire-ice/audio.js', 'games/fire-ice/ui.js', 'games/fire-ice/main.js',
    'games/splash-dash/index.html', 'games/splash-dash/tracks.js', 'games/splash-dash/course.js',
    'games/splash-dash/physics.js', 'games/splash-dash/ai.js', 'games/splash-dash/net-race.js',
    'games/splash-dash/scene.js', 'games/splash-dash/racers.js', 'games/splash-dash/fx.js',
    'games/splash-dash/audio.js', 'games/splash-dash/main.js',
    'games/liars-tavern/index.html', 'games/liars-tavern/rules.js', 'games/liars-tavern/ai.js',
    'games/liars-tavern/net-table.js', 'games/liars-tavern/scene.js', 'games/liars-tavern/characters.js',
    'games/liars-tavern/cards.js', 'games/liars-tavern/revolver.js', 'games/liars-tavern/audio.js',
    'games/liars-tavern/voice.js', 'games/liars-tavern/main.js',
    'games/sunset-circuit/index.html', 'games/sunset-circuit/tracks.js', 'games/sunset-circuit/sim.js',
    'games/sunset-circuit/net-race.js', 'games/sunset-circuit/scene.js', 'games/sunset-circuit/karts.js',
    'games/sunset-circuit/audio.js', 'games/sunset-circuit/hud.js', 'games/sunset-circuit/lobby.js',
    'games/sunset-circuit/main.js',
    'games/starlight-arena/index.html', 'games/starlight-arena/tune.js', 'games/starlight-arena/maps.js',
    'games/starlight-arena/map.js', 'games/starlight-arena/operators.js', 'games/starlight-arena/sim.js',
    'games/starlight-arena/bots.js', 'games/starlight-arena/match.js', 'games/starlight-arena/net-match.js',
    'games/starlight-arena/art.js', 'games/starlight-arena/scene.js', 'games/starlight-arena/viewmodel.js',
    'games/starlight-arena/fx.js', 'games/starlight-arena/audio.js', 'games/starlight-arena/hud.js',
    'games/starlight-arena/hud-match.js', 'games/starlight-arena/lobby.js', 'games/starlight-arena/pointer.js',
    'games/starlight-arena/range.js', 'games/starlight-arena/main.js',
  ];
  let idx = 0, done = false;
  const busy = () => playing || document.hidden || (typeof houseCinema !== 'undefined' && houseCinema.isWallProjecting?.());
  function step() {
    if (done || idx >= QUEUE.length) { done = true; return; }
    if (busy()) { setTimeout(step, 1500); return; }
    const url = QUEUE[idx++];
    fetch(url, { credentials: 'same-origin', priority: 'low' })
      .then(r => (r.ok ? r.arrayBuffer() : null))
      .catch(() => {})
      .finally(() => setTimeout(step, 260));
  }
  setTimeout(step, 4500);
})();
// gallery.js starts the loop, once both rooms are ready.
