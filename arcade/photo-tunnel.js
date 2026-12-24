'use strict';
// The Spacetime Memory Tunnel (the view through every hallway arch, and the ceremonial
// glide into an album) and the Starlight Lift that rides between the parts of one album.
//
// The passage behind an arch and the tunnel of the glide are ONE scene drawn by ONE shader:
// the camera leaves the hallway, passes the arch and is inside, without a cut.
// Pure drawing and math. Everything about the GL program of the house is handed in as `ctx`:
//   { gl, draw(mesh, model, rgb, tex, glow), mesh(faces), QUAD, CUBE,
//     translate, scale, rotX, rotY, chain, stencil, setViewProj(m), viewProj,
//     localViewProj (of the area being drawn), resetCache() (puts the house's program back) }
// Gallery state, photos, input and sound live in gallery.js. Runs in a bare Node vm.
const housePhotoTunnel = (() => {
  const rgb = hex => Object.freeze([1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255));
  const WALNUT = rgb('#4A2E1E'), BRASS = rgb('#C89B4A'), NIGHT = rgb('#0b0820');
  const mix = (a, b, t) => [0, 1, 2].map(i => a[i] + (b[i] - a[i]) * t);
  const clamp01 = v => (v > 0 ? Math.min(1, v) : 0);
  const smooth = x => x * x * (3 - 2 * x);
  const ramp = (a, b, x) => smooth(clamp01((x - a) / (b - a)));

  // The arch opening on the hallway wall, metres.
  const HALF = 1.3, SPRING = 1.9;
  const PREVIEW_RANGE = 14, MAX_PREVIEWS = 5;
  // The tunnel: a great round vault, cut by a mirror-dark floor at y = 0. Distances along it are
  // `s` in metres from the arch; the eye starts S0 (still in the hallway) and stops at S1.
  const LENGTH = 28, RADIUS = 3.8, AXIS = 2.2, S0 = -3.6, S1 = 19.4;
  const FLOOR_HALF = Math.sqrt(RADIUS * RADIUS - AXIS * AXIS);
  const PHI = Math.PI - Math.acos(AXIS / RADIUS);          // where the vault meets the floor, from the top
  // Seconds: the glide (the dive through the arch is its first part), the change of rooms, the last of the veil.
  const GLIDE_S = 8.4, END_S = 9.0, VEIL_S = 7.6;
  const FOV = 65 * Math.PI / 180;
  // Memories hang left and right in turn.
  const SLOTS = 12, SLOT_FIRST = 4.2, SLOT_STEP = 1.8, SLOT_SIDE = 2.05, PHOTO_W = 2.8, PHOTO_H = 2.15, BORDER = .07;
  const TITLE_AT = 8.6, TITLE_Y = 3.95;
  const MIDNIGHT = rgb('#141530'), STARLIGHT = rgb('#ffe9a8'), GOLD = rgb('#fff27a'), GLASS = rgb('#bfe6ff'),
    DUSK = rgb('#3b2233');
  const LIFT_R = 1.1, LIFT_TOP = 2.8, RIDE_S = .7;
  const stats = { portalDraws: 0, previews: 0, stencil: false, tunnelDraws: 0, liftDraws: 0, photos: 0 };

  // ------------------------------------------------------------ small vector math
  const normal = v => { const n = Math.hypot(...v) || 1; return v.map(c => c / n); };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const vec = a => ({ x: a[0], y: a[1], z: a[2] });
  function multiply(a, b) {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++)
      for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
    return o;
  }
  const IDENTITY = Object.freeze([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const MIRROR = Object.freeze([1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);   // under the floor
  const shifted = (x, y, z) => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]);
  // A flat w x h card centred at p, spanned by unit vectors r and u.
  const card = (p, r, u, w, h) => {
    const n = cross(r, u);
    return new Float32Array([r[0] * w, r[1] * w, r[2] * w, 0, u[0] * h, u[1] * h, u[2] * h, 0, n[0], n[1], n[2], 0, p[0], p[1], p[2], 1]);
  };
  // Where a projection looks from: the point that lands on x = y = w = 0.
  function eyeOf(m) {
    const row = i => [m[i], m[4 + i], m[8 + i]], a = row(0), b = row(1), c = row(3);
    const bc = cross(b, c), ca = cross(c, a), ab = cross(a, b), det = dot(a, bc);
    if (!(Math.abs(det) > 1e-12)) return [0, 1.7, 3];
    return [0, 1, 2].map(i => -(m[12] * bc[i] + m[13] * ca[i] + m[15] * ab[i]) / det);
  }

  // ------------------------------------------------------------ the curve
  // Straight through the arch, then one long sweep to the right that eases off near the light.
  const CURVE_FROM = -6, CURVE_STEP = .1;
  const CURVE = (() => {
    const out = [];
    let x = 0, z = -CURVE_FROM, a = 0;
    for (let i = 0; CURVE_FROM + i * CURVE_STEP <= LENGTH + 4; i++) {
      const s = CURVE_FROM + i * CURVE_STEP;
      out.push([x, z, a]);
      a += .066 * ramp(1, 6.5, s) * (1 - .75 * ramp(18, 27, s)) * CURVE_STEP;
      x += Math.sin(a) * CURVE_STEP;
      z -= Math.cos(a) * CURVE_STEP;
    }
    return out;
  })();
  // Floor point p, heading f and right-hand r at distance s.
  function along(s) {
    const g = Math.max(0, Math.min(CURVE.length - 1.001, (s - CURVE_FROM) / CURVE_STEP)), i = Math.floor(g), t = g - i;
    const [x, z, a] = [0, 1, 2].map(k => CURVE[i][k] + (CURVE[i + 1][k] - CURVE[i][k]) * t);
    return { p: [x, 0, z], f: [Math.sin(a), 0, -Math.cos(a)], r: [Math.cos(a), 0, Math.sin(a)], a };
  }

  // ------------------------------------------------------------ house meshes (all face +z)
  const quad = (a, b, c, d, n = [0, 0, 1]) => [n, [a, b, c, d]];
  // Points of a round arch from the right spring over to the left one.
  const arc = (r, spring, n) => Array.from({ length: n + 1 }, (_, i) =>
    [r * Math.cos(Math.PI * i / n), spring + r * Math.sin(Math.PI * i / n), 0]);
  function archFaces(r, spring) {
    const faces = [quad([-r, 0, 0], [r, 0, 0], [r, spring, 0], [-r, spring, 0])];
    const pts = arc(r, spring, 32);
    for (let i = 0; i < 16; i++) faces.push(quad(pts[32 - i], pts[i], pts[i + 1], pts[31 - i]));
    return faces;
  }
  function bandFaces(r, spring, t) {
    const faces = [-1, 1].map(s => {
      const a = s < 0 ? -r : r - t, b = a + t;
      return quad([a, 0, 0], [b, 0, 0], [b, spring, 0], [a, spring, 0]);
    });
    const out = arc(r, spring, 24), inner = arc(r - t, spring, 24);
    for (let i = 0; i < 24; i++) faces.push(quad(inner[i], out[i], out[i + 1], inner[i + 1]));
    return faces;
  }
  // The round half of one arch moulding, inside a unit box: scale it by (2 outer, outer, depth)
  // and its corner sits on the spring line. Normals are made for that scale.
  function ringFaces(inner, outer, depth, n = 40) {
    const faces = [], k = inner / outer;
    const at = (q, a, z) => [q * Math.cos(a) / 2, q * Math.sin(a) - .5, z];
    const out = (a, s) => [s * Math.cos(a) / (2 * outer), s * Math.sin(a) / outer, 0];
    for (let i = 0; i < n; i++) {
      const a = Math.PI * i / n, b = Math.PI * (i + 1) / n, m = (a + b) / 2;
      faces.push(quad(at(k, a, .5), at(1, a, .5), at(1, b, .5), at(k, b, .5), [0, 0, 1 / depth]));
      faces.push(quad(at(1, a, .5), at(1, a, -.5), at(1, b, -.5), at(1, b, .5), out(m, 1)));
      faces.push(quad(at(k, a, -.5), at(k, a, .5), at(k, b, .5), at(k, b, -.5), out(m, -1)));
    }
    return faces;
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
      arch: ctx.mesh(archFaces(HALF, SPRING)), rib: ctx.mesh(bandFaces(HALF, SPRING, .06)),
    });
    return m;
  }

  // ------------------------------------------------------------ the tunnel's own geometry
  // Nine floats a corner: position, a direction, uv, and one spare number for the shader.
  function geometry() {
    const sheet = () => {
      const data = [];
      const corner = (p, n, u, v, k) => data.push(p[0], p[1], p[2], n[0], n[1], n[2], u, v, k);
      return { data, face: (c, k) => { for (const i of [0, 1, 2, 0, 2, 3]) corner(c[i][0], c[i][1], c[i][2], c[i][3], k); } };
    };
    const vault = (s, phi, r) => {
      const c = along(s), side = r * Math.sin(phi);
      return [[c.p[0] + c.r[0] * side, AXIS + r * Math.cos(phi), c.p[2] + c.r[2] * side],
        [-c.r[0] * Math.sin(phi), -Math.cos(phi), -c.r[2] * Math.sin(phi)], s, phi];
    };
    const wall = sheet(), ribs = sheet(), floor = sheet(), dust = sheet(), plate = sheet();
    const N = 84, M = 30;
    for (let i = 0; i < N; i++) for (let j = 0; j < M; j++) {
      const a = LENGTH * i / N, b = LENGTH * (i + 1) / N, p = PHI * (2 * j / M - 1), q = PHI * (2 * (j + 1) / M - 1);
      wall.face([vault(a, p, RADIUS), vault(a, q, RADIUS), vault(b, q, RADIUS), vault(b, p, RADIUS)], 0);
    }
    // A great rib every four metres, two slender ones between.
    for (let i = 0; 1 + i * 4 / 3 < LENGTH; i++) {
      const s = 1 + i * 4 / 3, great = i % 3 === 0, w = great ? .13 : .035, r = RADIUS - (great ? .3 : .12);
      const back = along(s).f.map(v => -v);
      for (let j = 0; j < 60; j++) {
        const p = PHI * (2 * j / 60 - 1), q = PHI * (2 * (j + 1) / 60 - 1);
        const v = (ds, phi, rad, u) => { const c = vault(s + ds, phi, rad); c[2] = u; return c; };
        ribs.face([v(-w, p, r, -1), v(-w, q, r, -1), v(w, q, r, 1), v(w, p, r, 1)], great ? 1 : .5);
        const face = [v(-w, p, r, 0), v(-w, q, r, 0), v(-w, q, RADIUS, 1), v(-w, p, RADIUS, 1)];
        for (const c of face) c[1] = back;
        ribs.face(face, 0);
      }
    }
    // Two rails of light where the vault meets the floor.
    const flat = (s, x, y) => {
      const c = along(s);
      return [[c.p[0] + c.r[0] * x, y, c.p[2] + c.r[2] * x], [0, 1, 0], s, x];
    };
    for (let i = 0; i < 56; i++) {
      const a = LENGTH * i / 56, b = LENGTH * (i + 1) / 56;
      floor.face([flat(a, -FLOOR_HALF, 0), flat(a, FLOOR_HALF, 0), flat(b, FLOOR_HALF, 0), flat(b, -FLOOR_HALF, 0)], 0);
      for (const side of [-1, 1]) {
        const x = side * (FLOOR_HALF - .1), y = side * (FLOOR_HALF - .16);
        ribs.face([flat(a, y, .03), flat(a, x, .03), flat(b, x, .03), flat(b, y, .03)], 2);
      }
    }
    // Star dust: the same sky every time.
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 760; i++) {
      const s = LENGTH * random(), phi = PHI * .96 * (2 * random() - 1), r = 1.2 + 2.4 * Math.sqrt(random());
      const [p] = vault(s, phi, r), { f } = along(s), k = random();
      if (p[1] < .08) continue;
      dust.face([[p, f, -1, -1], [p, f, 1, -1], [p, f, 1, 1], [p, f, -1, 1]], k);
    }
    const n = [0, 0, 1];
    plate.face([[[-.5, -.5, 0], n, 0, 1], [[.5, -.5, 0], n, 1, 1], [[.5, .5, 0], n, 1, 0], [[-.5, .5, 0], n, 0, 0]], 0);
    return { wall: wall.data, ribs: ribs.data, floor: floor.data, dust: dust.data, plate: plate.data };
  }

  // Soft clouds that tile, two of them, with mipmaps: cheap in the shader, calm far away.
  function clouds(size = 256) {
    const out = new Uint8Array(size * size * 4), layers = [0, 0];
    const lattice = (n, salt) => Float32Array.from({ length: n * n }, (_, i) => {
      const v = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453;
      return v - Math.floor(v);
    });
    const octaves = [0, 1].map(k => [4, 8, 16, 32, 64].map((n, i) => ({ n, g: lattice(n, k * 9 + i + 1), w: .5 / 2 ** i })));
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      for (const k of [0, 1]) {
        layers[k] = 0;
        for (const { n, g, w } of octaves[k]) {
          const u = x * n / size, v = y * n / size, i = u | 0, j = v | 0, a = smooth(u - i), b = smooth(v - j);
          const I = (i + 1) % n, J = (j + 1) % n;
          layers[k] += w * ((g[j * n + i] * (1 - a) + g[j * n + I] * a) * (1 - b) + (g[J * n + i] * (1 - a) + g[J * n + I] * a) * b);
        }
      }
      const o = (y * size + x) * 4;
      out[o] = 255 * layers[0]; out[o + 1] = 255 * layers[1]; out[o + 2] = 0; out[o + 3] = 255;
    }
    return out;
  }

  // ------------------------------------------------------------ the tunnel's shader
  const WALL = 0, RIB = 1, FLOOR = 2, PHOTO = 3, HALO = 4, TITLE = 5, DUST = 6, GATE = 7, VEIL = 8, SHADE = 9;
  const PRECISION = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
`;
  const VERTEX = `
precision highp float;
attribute vec3 aPos, aDir; attribute vec2 aUv; attribute float aKind;
uniform mat4 uVP, uM; uniform vec3 uEye; uniform float uMode, uTime, uStreak;
varying vec2 vUv; varying vec3 vPos, vDir; varying float vKind, vDist;
void main() {
  vec3 p = aPos;
  if (uMode > 5.5 && uMode < 6.5) {
    // A mote turns to the eye and stretches along the way it is passed.
    float phase = aKind * 40.0;
    p += vec3(sin(uTime * 0.31 + phase), 0.7 * sin(uTime * 0.43 + phase * 1.7), cos(uTime * 0.27 + phase)) * 0.12;
    vec3 look = normalize(uEye - p);
    vec3 w = normalize(cross(aDir, look) + vec3(0.0, 0.0001, 0.0)), u = cross(look, w);
    float size = mix(0.008, 0.026, aKind * aKind);
    p += w * aUv.x * size + u * aUv.y * size + aDir * aUv.y * uStreak * (0.4 + aKind);
  }
  vec4 world = uM * vec4(p, 1.0);
  gl_Position = uVP * world;
  vUv = aUv; vKind = aKind; vPos = world.xyz; vDir = aDir; vDist = gl_Position.w;
}`;
  const FRAGMENT = PRECISION + `
uniform sampler2D uTex;
uniform vec3 uEye; uniform vec2 uSize; uniform float uMode, uTime, uHas, uGlow, uBeyond;
varying vec2 vUv; varying vec3 vPos, vDir; varying float vKind, vDist;
const vec3 INK = vec3(0.016, 0.012, 0.048), INDIGO = vec3(0.070, 0.058, 0.215), VIOLET = vec3(0.36, 0.17, 0.56);
const vec3 TEAL = vec3(0.06, 0.30, 0.46), ROSE = vec3(0.66, 0.24, 0.36), AMBER = vec3(1.0, 0.64, 0.27), CHAMPAGNE = vec3(1.0, 0.86, 0.62);
float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float bell(float x) { return exp(-x * x); }
// One star per lucky cell, twinkling; it fades out before it could shimmer.
float stars(vec2 p, float rare) {
  vec2 c = floor(p), f = fract(p) - 0.5;
  float h = hash(c);
  vec2 at = (vec2(hash(c + 7.1), hash(c + 3.7)) - 0.5) * 0.6;
  float tw = 0.65 + 0.35 * sin(uTime * (0.8 + 2.0 * h) + h * 60.0);
  return step(rare, h) * tw * smoothstep(0.13, 0.0, length(f - at));
}
// The light of the far end, seen from anywhere in the tunnel.
float dawn(float s) { return exp(-max(uBeyond - s, 0.0) * 0.17); }
vec3 distance_(vec3 c, float s) {
  float f = 1.0 - exp(-vDist * 0.030);
  return mix(c, INK * 1.3 + vec3(0.60, 0.29, 0.10) * 0.50 * dawn(s) + VIOLET * 0.035, f * 0.80);
}
vec3 wall() {
  float s = vUv.x, a = vUv.y;
  vec2 q = vec2(a * 0.21, s * 0.045);
  float slow = uTime * 0.008;
  vec2 one = texture2D(uTex, q + vec2(slow, -slow * 1.6)).rg;
  vec2 two = texture2D(uTex, q * 2.3 + (one - 0.5) * 0.35 + vec2(-slow, -slow * 3.0)).rg;
  float mist = smoothstep(0.30, 0.72, one.r), fire = smoothstep(0.44, 0.78, two.g), deep = smoothstep(0.40, 0.75, two.r);
  vec3 c = mix(INK, INDIGO, 0.35 + 0.65 * mist);
  c += VIOLET * fire * mist * 0.62;
  c += TEAL * deep * (1.0 - mist) * 0.60;
  c += ROSE * fire * deep * 0.46;
  // The Milky Way along the crown.
  c += mix(VIOLET, CHAMPAGNE, 0.55) * bell((a + 0.25 * sin(s * 0.16)) * 1.7) * (0.25 + two.r) * 0.24;
  float near = exp(-vDist * 0.055);
  vec2 g = vec2(a * 3.8, s);
  c += CHAMPAGNE * stars(g * 2.6, 0.80) * near * 1.1;
  c += vec3(0.72, 0.84, 1.0) * stars(g * 5.3 + 11.0, 0.86) * near * 0.8;
  // Ribbons of starlight streaming toward the far end.
  for (int i = 0; i < 4; i++) {
    float k = float(i), side = k < 1.5 ? -1.0 : 1.0;
    float at = side * (0.55 + 0.85 * mod(k, 2.0)) + 0.26 * sin(s * 0.30 + k * 1.9 - uTime * 0.40) + 0.07 * sin(s * 0.95 + k + uTime * 0.70);
    float d = (a - at) * 3.8, flow = 0.55 + 0.45 * sin(s * 0.85 - uTime * 2.6 + k * 2.1);
    vec3 tint = k < 0.5 ? AMBER : k < 1.5 ? VIOLET * 1.7 : k < 2.5 ? CHAMPAGNE : TEAL * 2.0;
    c += tint * (bell(d * 9.0) * 0.95 * flow + bell(d * 1.7) * 0.15 * (0.5 + flow));
  }
  c = c * (1.0 - 0.35 * dawn(s)) + vec3(0.62, 0.27, 0.09) * dawn(s) * 0.30;
  return distance_(c, s);
}
// Satin gold with a line of light inside; a slow pulse runs ahead of the traveller.
vec3 rib() {
  float reach = length(vPos.xz), s = vKind > 1.5 ? vUv.x : reach;
  vec3 look = normalize(uEye - vPos);
  float sheen = pow(max(dot(normalize(vDir), look), 0.0), 2.0);
  float crown = 0.5 + 0.5 * cos(vUv.y);
  float pulse = bell((mod(reach - uTime * 5.0, 15.0) - 7.5) * 0.62);
  if (vKind > 1.5) return distance_(mix(AMBER, CHAMPAGNE, 0.55) * (0.72 + 0.5 * pulse), s);
  vec3 metal = mix(vec3(0.17, 0.085, 0.06), vec3(0.80, 0.52, 0.24), 0.18 + 0.44 * sheen + 0.24 * crown);
  if (vKind < 0.25) {
    metal *= 0.80 + 0.35 * smoothstep(0.5, 0.0, vUv.x);
    metal += AMBER * smoothstep(0.16, 0.0, vUv.x) * (0.55 + 0.6 * pulse);
  } else {
    float line = vKind > 0.75 ? bell(vUv.x * 6.0) + 0.30 * bell(vUv.x * 1.9) : 0.8;
    metal += mix(AMBER, CHAMPAGNE, 0.6) * line * (0.80 + 0.7 * pulse);
  }
  return distance_(metal, s);
}
// Dark glass: what stands above it is really mirrored below, this lies over it.
vec4 ground() {
  float s = vUv.x, x = vUv.y;
  vec3 look = normalize(uEye - vPos);
  float graze = pow(1.0 - clamp(abs(look.y), 0.0, 1.0), 2.0);
  vec2 n = texture2D(uTex, vec2(x * 0.16, s * 0.07 - uTime * 0.035)).rg;
  vec3 c = INK * 0.75 + INDIGO * 0.16 * n.r;
  float river = bell(x * 1.5 + (n.g - 0.5) * 1.6);
  float gold = river * smoothstep(0.42, 0.80, n.r) * 0.55;
  float grains = stars(vec2(x * 9.0, s * 9.0 - uTime * 0.8), 0.78) * river * exp(-vDist * 0.10);
  float lines = bell((abs(x) - 1.02) * 46.0) * 0.75 + bell((abs(x) - 1.02) * 6.0) * 0.13;
  float bars = bell((mod(s - 1.0 + 2.0, 4.0) - 2.0) * 24.0) * 0.30 * step(1.02, abs(x));
  c += AMBER * gold + CHAMPAGNE * grains + mix(AMBER, CHAMPAGNE, 0.4) * (lines + bars);
  c += AMBER * dawn(s) * 0.24;
  float a = mix(0.80, 0.44, graze);
  return vec4(distance_(c, s), clamp(a + (gold + grains + lines + bars) * 0.6, 0.0, 1.0));
}
// A photo in a gold frame, a sheen of light passing over the glass now and then.
vec3 photo() {
  vec2 p = (vUv - 0.5) * uSize, room = uSize * 0.5 - abs(p), uv = p / (uSize - 2.0 * ${BORDER.toFixed(3)}) + 0.5;
  float e = min(room.x, room.y), sweep = bell((vUv.x + vUv.y * 0.55 - mod(uTime * 0.22 + vPos.x * 0.07, 2.6) + 0.5) * 5.0);
  // A memory flares a little as it lights up.
  vec3 c = texture2D(uTex, clamp(uv, 0.0, 1.0)).rgb * (1.0 + 1.2 * uHas * (1.0 - uHas)) + CHAMPAGNE * sweep * 0.045;
  vec3 gold = mix(vec3(0.66, 0.40, 0.15), CHAMPAGNE, 0.30 + 0.35 * (1.0 - vUv.y) + 0.45 * sweep);
  c = mix(c, mix(INK, gold, 1.0 - smoothstep(0.040, 0.050, e)), step(e, ${BORDER.toFixed(3)}));
  // Memories keep their light: only a little of the distance reaches them.
  return mix(c, INK + AMBER * 0.08, (1.0 - exp(-vDist * 0.022)) * 0.55);
}
void main() {
  vec4 c;
  if (uMode < 0.5) c = vec4(wall(), 1.0);
  else if (uMode < 1.5) c = vec4(rib(), 1.0);
  else if (uMode < 2.5) c = ground();
  else if (uMode < 3.5) c = vec4(photo(), uHas);
  else if (uMode < 4.5) {
    vec2 p = (vUv - 0.5) * uSize, d = max(abs(p) - (uSize * 0.5 - 0.85), 0.0);
    float fall = max(1.0 - length(d) / 0.85, 0.0);
    c = vec4(mix(AMBER, ROSE, 0.22), fall * fall * fall * uGlow);
  } else if (uMode < 5.5) {
    // Light on black: the letters stay, the black becomes a breath of shadow behind them.
    vec3 t = texture2D(uTex, vUv).rgb;
    float lit = max(t.r, max(t.g, t.b)), hush = 0.62 * smoothstep(1.0, 0.25, length((vUv - 0.5) * 2.0));
    c = vec4(mix(INK, min(t / max(lit, 0.001) * vec3(1.05, 1.0, 0.92), vec3(1.0)), lit), max(lit, hush) * uGlow);
  } else if (uMode < 6.5) {
    float r = max(1.0 - length(vUv), 0.0);
    float tw = 0.6 + 0.4 * sin(uTime * (1.0 + 2.0 * vKind) + vKind * 90.0);
    float clear = smoothstep(0.35, 1.4, vDist) * exp(-vDist * 0.035);
    c = vec4(mix(vec3(0.70, 0.80, 1.0), CHAMPAGNE, step(0.35, fract(vKind * 7.0))), r * r * tw * clear * uGlow);
  } else if (uMode < 7.5) {
    vec2 p = (vUv - 0.5) * 2.0;
    float r = length(p), turn = atan(p.y, p.x);
    float rays = 0.5 + 0.28 * sin(turn * 9.0 + uTime * 0.35) + 0.22 * sin(turn * 17.0 - uTime * 0.5);
    float g = exp(-r * r * 11.0) + exp(-r * 2.6) * (0.42 + 0.50 * rays);
    g *= smoothstep(1.0, 0.62, r);
    c = vec4(mix(AMBER * 0.92, vec3(1.0, 0.80, 0.48), exp(-r * r * 9.0)), clamp(g * uGlow, 0.0, 0.88));
  } else if (uMode < 8.5) {
    vec2 p = (vUv - 0.5) * vec2(uSize.x, 1.0);
    float r = length(p);
    vec3 v = mix(vec3(0.46, 0.27, 0.115), vec3(0.062, 0.040, 0.105), smoothstep(0.0, 0.78, r));
    v += CHAMPAGNE * (stars(p * 15.0 + vec2(0.0, uTime * 0.10), 0.86) * 0.55 + bell(r * 3.6) * 0.07 * sin(uTime * 1.6));
    c = vec4(v + (hash(gl_FragCoord.xy) - 0.5) / 160.0, uGlow);
  } else {
    float r = length((vUv - 0.5) * vec2(1.0, 0.9));
    c = vec4(INK * 0.3, smoothstep(0.34, 0.78, r) * uGlow);
  }
  gl_FragColor = c;
}`;
  const UNIFORMS = ['uVP', 'uM', 'uEye', 'uMode', 'uTime', 'uStreak', 'uTex', 'uSize', 'uHas', 'uGlow', 'uBeyond'];
  const LAYOUT = [['aPos', 3, 0], ['aDir', 3, 12], ['aUv', 2, 24], ['aKind', 1, 32]];

  // Program, buffers and cloud texture, made once for each GL context; null where it cannot be.
  const engines = new WeakMap();
  function engine(ctx) {
    const gl = ctx?.gl;
    if (!gl || typeof ctx.resetCache !== 'function' || typeof gl.createProgram !== 'function') return null;
    if (engines.has(gl)) return engines.get(gl);
    engines.set(gl, null);
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) { stats.fault = gl.getShaderInfoLog(shader); return null; }
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) { stats.fault = gl.getProgramInfoLog(program); return null; }
    const E = { program, U: {}, A: LAYOUT.map(([name, size, offset]) => ({ size, offset, at: gl.getAttribLocation(program, name) })), M: {} };
    for (const name of UNIFORMS) E.U[name] = gl.getUniformLocation(program, name);
    for (const [name, data] of Object.entries(geometry())) {
      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
      E.M[name] = { buffer, count: data.length / 9 };
    }
    E.clouds = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, E.clouds);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 256, 0, gl.RGBA, gl.UNSIGNED_BYTE, clouds());
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    ctx.resetCache();
    engines.set(gl, E);
    return E;
  }
  // Can this GPU show the tunnel? (gallery.js falls back to a plain fade.)
  const ready = ctx => !!engine(ctx);

  // Runs fn with the tunnel's program in place, then gives the house its own back.
  function withPen(ctx, E, view, count, fn) {
    const gl = ctx.gl, U = E.U;
    let mesh = null;
    const blend = kind => {
      if (!kind) { gl.disable(gl.BLEND); return; }
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, kind === 'add' ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
    };
    // o: { model, tex, size, has, glow, blend: 'add' | 'mix', write: depth }
    const put = (name, mode, o = {}) => {
      const m = E.M[name];
      if (mesh !== m) {
        gl.bindBuffer(gl.ARRAY_BUFFER, m.buffer);
        for (const a of E.A) if (a.at >= 0) gl.vertexAttribPointer(a.at, a.size, gl.FLOAT, false, 36, a.offset);
        mesh = m;
      }
      blend(o.blend);
      gl.depthMask(o.write ?? !o.blend);
      gl.uniform1f(U.uMode, mode);
      gl.uniformMatrix4fv(U.uM, false, o.model || IDENTITY);
      gl.uniform2f(U.uSize, o.size ? o.size[0] : 1, o.size ? o.size[1] : 1);
      gl.uniform1f(U.uHas, o.has ?? 0);
      gl.uniform1f(U.uGlow, o.glow ?? 1);
      gl.bindTexture(gl.TEXTURE_2D, o.tex || E.clouds);
      count();
      gl.drawArrays(gl.TRIANGLES, 0, m.count);
    };
    try {
      gl.useProgram(E.program);
      for (const a of E.A) if (a.at >= 0) gl.enableVertexAttribArray(a.at);
      gl.uniformMatrix4fv(U.uVP, false, view.viewProj);
      gl.uniform3f(U.uEye, view.eye[0], view.eye[1], view.eye[2]);
      gl.uniform1f(U.uTime, view.clock);
      gl.uniform1f(U.uStreak, view.streak || 0);
      gl.uniform1f(U.uBeyond, LENGTH);
      gl.uniform1i(U.uTex, 0);
      return fn(put);
    } finally {
      for (const a of E.A) if (a.at >= 0) gl.disableVertexAttribArray(a.at);
      ctx.resetCache();
    }
  }

  // ------------------------------------------------------------ memories
  const known = m => !!m && !!m.tex && m.w > 0 && m.h > 0;
  function photoSize(m, k = 1) {
    const w = Math.min(PHOTO_W, PHOTO_H * m.w / m.h);
    return [(w + 2 * BORDER) * k, (w * m.h / m.w + 2 * BORDER) * k];
  }
  // Where memory i hangs for a traveller at `eye`: turned to face the way they come from, and
  // a little more toward them as they pass. `lead` 0..1: the album's cover, waiting in the
  // middle of the arch at 0, has moved aside to its place at 1.
  function photoPose(i, eye, clock, lead = 1) {
    const side = i % 2 ? 1 : -1, own = SLOT_FIRST + SLOT_STEP * i, s = 2.1 + (own - 2.1) * lead, c = along(s);
    const reach = side * SLOT_SIDE * lead, y = (1.95 + .16 * Math.sin(i * 2.4)) * lead + 1.55 * (1 - lead) + .045 * Math.sin(clock * .9 + i * 1.7);
    const p = [c.p[0] + c.r[0] * reach, y, c.p[2] + c.r[2] * reach], d = eye.map((v, k) => v - p[k]);
    const ahead = Math.max(2.6, -dot(d, c.f)), over = -side * dot(d, c.r) / ahead * .85;
    const turn = lead * -side * Math.max(.26, Math.min(.6, over));
    const n = normal([0, 1, 2].map(k => -c.f[k] + c.r[k] * turn)), r = normal(cross([0, 1, 0], n));
    return { s, p, n, r, scale: .62 + .38 * lead };
  }

  // The whole passage, from any eye. scene: { eye, eyeS, clock, streak, viewProj, photos, lead, title, titleGlow, gate }
  function passage(put, scene) {
    const { eye, eyeS, clock } = scene, photos = scene.photos || [], poses = [];
    for (let i = 0; i < Math.min(SLOTS, photos.length); i++) {
      const m = photos[i], has = known(m) ? clamp01(m.a ?? 1) : 0;
      if (!has) continue;                                    // still loading, or a place left open
      const pose = photoPose(i, eye, clock, i ? 1 : scene.lead);
      if (pose.s < eyeS - .4) continue;
      const size = photoSize(m, pose.scale);
      poses.push({ size, has, tex: m.tex, blend: has < 1 ? 'mix' : null, write: true, pose, model: card(pose.p, pose.r, [0, 1, 0], size[0], size[1]) });
      stats.photos++;
    }
    poses.sort((a, b) => b.pose.s - a.pose.s);
    const end = along(LENGTH), gate = card([end.p[0], AXIS - .1, end.p[2]], end.r, [0, 1, 0], 11, 11);
    const glow = scene.gate ?? .8;
    // 1. The world under the floor.
    put('wall', WALL, { model: MIRROR });
    put('ribs', RIB, { model: MIRROR });
    put('plate', GATE, { model: multiply(MIRROR, gate), blend: 'add', glow });
    for (const m of poses) put('plate', PHOTO, { ...m, model: multiply(MIRROR, m.model) });
    // 2. The dark glass over it, then the vault.
    put('floor', FLOOR, { blend: 'mix', write: true });
    put('wall', WALL);
    put('ribs', RIB);
    put('plate', GATE, { model: gate, blend: 'add', glow });
    // 3. The memories, far to near, each in its own light.
    for (const m of poses) {
      const { p, n, r } = m.pose, back = p.map((v, k) => v - n[k] * .06), big = [m.size[0] + 1.7, m.size[1] + 1.7];
      put('plate', HALO, { model: card(back, r, [0, 1, 0], big[0], big[1]), size: big, blend: 'add', glow: .46 * m.has });
      put('plate', PHOTO, m);
    }
    // 4. The album's name hangs in the air, and gives way as the eye comes through.
    if (known(scene.title)) {
      const at = along(TITLE_AT), away = TITLE_AT - eyeS;
      const show = clamp01(scene.titleGlow ?? 1) * ramp(1.6, 4.2, away);
      if (show > 0) {
        const w = 4.7;
        put('plate', TITLE, { model: card([at.p[0], TITLE_Y, at.p[2]], at.r, [0, 1, 0], w, w * scene.title.h / scene.title.w),
          tex: scene.title.tex, blend: 'mix', write: false, glow: show });
      }
    }
    put('dust', DUST, { blend: 'add' });
  }

  // ------------------------------------------------------------ hallway previews
  function saveState(gl) {
    const get = p => gl.getParameter(p);
    return {
      stencilOn: gl.isEnabled(gl.STENCIL_TEST), depthOn: gl.isEnabled(gl.DEPTH_TEST), blendOn: gl.isEnabled(gl.BLEND),
      depthFunc: get(gl.DEPTH_FUNC), range: Array.from(get(gl.DEPTH_RANGE)), color: Array.from(get(gl.COLOR_WRITEMASK)),
      depthMask: get(gl.DEPTH_WRITEMASK), stencilMask: get(gl.STENCIL_WRITEMASK), clear: get(gl.STENCIL_CLEAR_VALUE),
      func: get(gl.STENCIL_FUNC), ref: get(gl.STENCIL_REF), valueMask: get(gl.STENCIL_VALUE_MASK),
      fail: get(gl.STENCIL_FAIL), zfail: get(gl.STENCIL_PASS_DEPTH_FAIL), zpass: get(gl.STENCIL_PASS_DEPTH_PASS),
      blend: [gl.BLEND_SRC_RGB, gl.BLEND_DST_RGB, gl.BLEND_SRC_ALPHA, gl.BLEND_DST_ALPHA].map(get),
    };
  }
  function restoreState(gl, s) {
    const set = (cap, on) => (on ? gl.enable(cap) : gl.disable(cap));
    set(gl.STENCIL_TEST, s.stencilOn);
    set(gl.DEPTH_TEST, s.depthOn);
    set(gl.BLEND, s.blendOn);
    gl.blendFuncSeparate(...s.blend);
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

  // A painted arch for far doors, reduced motion and GPUs without a stencil buffer:
  // night, receding rings of gold, and the album's cover.
  function painted(ctx, m, d, z, put) {
    const x = d.x;
    put(m.arch, at(ctx, x, 0, z), NIGHT, 1);
    for (let k = 0; k < 4; k++) {
      put(m.rib, at(ctx, x + .05 * k * k, .1 * k, z + .003 * (k + 1), .92 - .16 * k), mix(BRASS, NIGHT, .15 + .16 * k), 1);
    }
    if (!known(d.cover)) return;
    const w = Math.min(1.5, 1.15 * d.cover.w / d.cover.h), h = w * d.cover.h / d.cover.w;
    put(ctx.QUAD, ctx.chain(ctx.translate(x, 1.5, z + .018), ctx.scale(w + .08, h + .08, 1)), BRASS, 1);
    put(ctx.QUAD, ctx.chain(ctx.translate(x, 1.5, z + .022), ctx.scale(w, h, 1)), null, 1, d.cover.tex);
  }
  function window3d(ctx, E, m, d, z, ref, put, opts) {
    const gl = ctx.gl, x = d.x;
    // 1. Mark the arch, only where nothing nearer already stands.
    gl.disable(gl.BLEND);
    gl.stencilMask(0xff);
    gl.clearStencil(0);
    gl.clear(gl.STENCIL_BUFFER_BIT);
    gl.colorMask(false, false, false, false);
    gl.depthMask(false);
    gl.depthFunc(gl.LEQUAL);
    gl.stencilFunc(gl.ALWAYS, ref, 0xff);
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
    put(m.arch, at(ctx, x, 0, z), NIGHT, 1);
    // 2. Night at the far plane: clears the depth inside the arch for what lies behind.
    gl.stencilFunc(gl.EQUAL, ref, 0xff);
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
    gl.colorMask(true, true, true, true);
    gl.depthMask(true);
    gl.depthFunc(gl.ALWAYS);
    gl.depthRange(1, 1);
    put(m.arch, at(ctx, x, 0, z), NIGHT, 1);
    // 3. The real tunnel behind the wall, far larger than the doorway.
    gl.depthRange(0, 1);
    gl.depthFunc(gl.LEQUAL);
    const viewProj = multiply(ctx.localViewProj || ctx.viewProj, shifted(x, 0, z)), eye = eyeOf(viewProj);
    const scene = { eye, eyeS: Math.min(0, -eye[2]), clock: opts.clock || 0, viewProj, streak: d.streak,
      photos: d.photos || [d.cover || null], lead: d.lead ?? 0, title: d.title, titleGlow: d.titleGlow };
    withPen(ctx, E, scene, () => { stats.portalDraws++; }, pen => passage(pen, scene));
    // 4. Seal the doorway again so later draws see a flat wall there.
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    gl.colorMask(false, false, false, false);
    gl.depthFunc(gl.ALWAYS);
    put(m.arch, at(ctx, x, 0, z), NIGHT, 1);
  }

  // doors: [{ x, cover?, and for the door being entered: photos, lead, title, titleGlow, streak }]
  // on the wall at opts.z (just proud of the wainscot). opts.clock: seconds, for all that drifts.
  function drawPortal(ctx, doors, eye, opts = {}) {
    stats.portalDraws = stats.previews = stats.photos = 0;
    stats.stencil = false;
    if (!ctx || !ctx.gl || !Array.isArray(doors) || !doors.length) return 0;
    const gl = ctx.gl, m = meshes(ctx), z = Number.isFinite(opts.z) ? opts.z : -4.92;
    const put = (mesh, model, color, glow, tex = null) => { stats.portalDraws++; ctx.draw(mesh, model, color, tex, glow); };
    const distance = d => Math.hypot(d.x - eye.x, z - eye.z);
    const able = !opts.reducedMotion && ctx.stencil !== false && gl.getParameter(gl.STENCIL_BITS) > 0;
    const near = able ? doors.filter(d => distance(d) <= PREVIEW_RANGE)
      .sort((a, b) => distance(a) - distance(b)).slice(0, MAX_PREVIEWS) : [];
    const E = near.length ? engine(ctx) : null;
    for (const d of doors) if (!E || !near.includes(d)) painted(ctx, m, d, z, put);
    if (!E) return stats.portalDraws;
    const before = saveState(gl);
    try {
      gl.enable(gl.STENCIL_TEST);
      gl.enable(gl.DEPTH_TEST);
      near.forEach((d, i) => window3d(ctx, E, m, d, z, i + 1, put, opts));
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
  function rideAt(t, dir) {
    const p = clamp01(t / RIDE_S), sign = dir < 0 ? -1 : 1;
    const lift = p < .5 ? smooth(2 * p) : -(1 - smooth(2 * p - 1));
    return { p, y: sign * .45 * lift, veil: p > 0 && p < 1 ? Math.min(1, 1.15 * Math.sin(Math.PI * p)) : 0 };
  }

  // ------------------------------------------------------------ the glide
  // Sets off gently, holds one calm pace, and comes to rest: distance 0..1 at time 0..1.
  const EASE = .25;
  const glide = p => (p < EASE ? p * p / (2 * EASE * (1 - EASE)) : p > 1 - EASE ? 1 - glide(1 - p) : (p - EASE / 2) / (1 - EASE));
  // `from`: where along the path this traveller sets off (S0 seen from behind, nearer through
  // their own eyes), so the dive only ever goes forward.
  const startFrom = z => (Number.isFinite(z) ? Math.max(S0, Math.min(-.8, -z)) : S0);
  const distanceAt = (t, from = S0) => from + (S1 - from) * glide(clamp01(t / GLIDE_S));
  // The moment the eye is about to pass the arch: from here the tunnel replaces the hallway.
  const enterAt = (from = S0) => GLIDE_S * Math.sqrt((-.3 - from) / (S1 - from) * 2 * EASE * (1 - EASE));

  function lens(eye, yaw, pitch, roll, tanHalf, aspect, far = 90) {
    // yaw 0 looks along -z and grows to the right; positive pitch looks up.
    const cp = Math.cos(pitch), f = [Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp];
    const right = [Math.cos(yaw), 0, Math.sin(yaw)], level = cross(right, f), c = Math.cos(roll), s = Math.sin(roll);
    const up = level.map((v, i) => v * c + right[i] * s), side = cross(f, up);
    const view = new Float32Array([side[0], up[0], -f[0], 0, side[1], up[1], -f[1], 0, side[2], up[2], -f[2], 0,
      -dot(side, eye), -dot(up, eye), dot(f, eye), 1]);
    const near = .05, k = 1 / tanHalf;
    const proj = new Float32Array([k / aspect, 0, 0, 0, 0, k, 0, 0, 0, 0, (far + near) / (near - far), -1,
      0, 0, 2 * far * near / (near - far), 0]);
    return { roll, fov: 2 * Math.atan(tanHalf), tanHalfFov: tanHalf, aspect, eye: vec(eye), forward: vec(f), up: vec(up),
      // Columns are the camera's own axes in the world (the sky needs them).
      cameraRotation: new Float32Array([...side, ...up, -f[0], -f[1], -f[2]]), view, proj, viewProj: multiply(proj, view) };
  }
  const wide = aspect => (aspect > 0 && Number.isFinite(aspect) ? aspect : 1);
  function pose(t, aspect, from) {
    const p = clamp01(t / GLIDE_S), s = distanceAt(t, from), c = along(s), ahead = along(s + 2.2);
    const turn = ahead.a - c.a, pace = Math.min(p, 1 - p) < EASE ? Math.min(p, 1 - p) / EASE : 1;
    return { p, s, pace, eye: [c.p[0], 1.72 + .1 * Math.sin(s * .32) * ramp(0, 4, s), c.p[2]], yaw: c.a + turn * .55, pitch: .015,
      roll: turn * .42 * pace,
      // Tall screens get a taller lens, so the walls stay in view.
      tanHalf: Math.tan((FOV + .10 * pace) / 2) * Math.max(1, Math.min(1.7, 1.15 / aspect)) };
  }
  // The traveller's eye at t seconds, in the tunnel's own coordinates (the arch is at z = 0).
  function cameraAt(t, aspect, from) {
    const a = wide(aspect), q = pose(t, a, from);
    return { ...lens(q.eye, q.yaw, q.pitch, q.roll, q.tanHalf, a), p: q.p, s: q.s, streak: .16 * q.pace };
  }
  // The dive: from wherever the house's camera stands to the traveller's eye. cam needs eyeLocal,
  // view and tanHalfFov; door is { x, z } of the arch in the same coordinates.
  function approachAt(t, cam, door, aspect, from) {
    const a = wide(aspect), q = pose(t, a, from), v = cam.view, k = smooth(clamp01(t / (enterAt(from) - .07)));
    const to = [q.eye[0] + door.x, q.eye[1], q.eye[2] + door.z], eye = [cam.eyeLocal.x, cam.eyeLocal.y, cam.eyeLocal.z];
    const yaw = Math.atan2(-v[2], v[10]), pitch = Math.asin(Math.max(-1, Math.min(1, -v[6])));
    const turn = Math.atan2(Math.sin(q.yaw - yaw), Math.cos(q.yaw - yaw));
    const tan = cam.tanHalfFov > 0 ? cam.tanHalfFov : q.tanHalf;
    return lens(eye.map((n, i) => n + (to[i] - n) * k), yaw + turn * k, pitch + (q.pitch - pitch) * k, q.roll * k,
      tan + (q.tanHalf - tan) * k, a);
  }

  // Dark warm veil: gathers from 7.6 s, full at the 8.4 s change of rooms, gone by 9.0 s.
  const veilAt = t => (t < GLIDE_S ? smooth(clamp01((t - VEIL_S) / (GLIDE_S - VEIL_S)))
    : 1 - smooth(clamp01((t - GLIDE_S) / (END_S - GLIDE_S))));
  // How far the cover has moved aside, and how bright the name is, on the way in.
  const leadAt = t => ramp(.2, 1.5, t);
  const titleAt = t => ramp(.6, 2.0, t);

  // A sheet over the whole frame; `streaks` adds stars rushing past. The lift's.
  function veil(ctx, alpha, color = DUSK, streaks = null) {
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

  // state: { t, clock?, echoTextures?: [{ tex, w, h, a? } | null (still loading) | false (none)], title?: { tex, w, h },
  // from?: where the glide set off (startFrom),
  // veil?, veilOnly? }, or { t, ride: ±1 } for the lift
  function drawTunnel(ctx, state, aspect) {
    stats.tunnelDraws = stats.photos = 0;
    if (!ctx || !ctx.gl) return 0;
    const gl = ctx.gl, t = Number.isFinite(state?.t) ? Math.max(0, state.t) : 0;
    if (state?.ride) {
      const ride = rideAt(t, state.ride);
      if (ride.veil > 0) veil(ctx, ride.veil, DUSK, { p: ride.p, dir: state.ride < 0 ? -1 : 1 });
      return stats.tunnelDraws;
    }
    const alpha = Number.isFinite(state?.veil) ? clamp01(state.veil) : veilAt(t);
    if (state?.veilOnly && !(alpha > 0)) return 0;
    const E = engine(ctx);
    if (!E) throw new Error('memory tunnel: no shader');       // the caller goes straight to the room
    const clock = Number.isFinite(state?.clock) ? state.clock : t, count = () => { stats.tunnelDraws++; };
    const enter = enterAt(state?.from), cam = cameraAt(t, aspect, state?.from), eye = [cam.eye.x, cam.eye.y, cam.eye.z];
    const before = saveState(gl);
    try {
      gl.disable(gl.STENCIL_TEST);
      if (!state?.veilOnly) {
        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.LEQUAL);
        gl.depthMask(true);
        gl.clearColor(NIGHT[0], NIGHT[1], NIGHT[2], 1);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        const scene = { eye, eyeS: cam.s, clock, streak: cam.streak, viewProj: cam.viewProj, photos: state?.echoTextures,
          lead: leadAt(t), title: state?.title, titleGlow: titleAt(t), gate: .8 + .5 * ramp(.5, 1, cam.p) };
        withPen(ctx, E, scene, count, put => passage(put, scene));
      }
      gl.disable(gl.DEPTH_TEST);
      const sheet = new Float32Array([2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
      withPen(ctx, E, { viewProj: IDENTITY, eye, clock }, count, put => {
        const shade = state?.veilOnly ? 0 : .6 * ramp(enter, enter + .7, t);
        if (shade > 0) put('plate', SHADE, { model: sheet, blend: 'mix', glow: shade });
        if (alpha > 0) put('plate', VEIL, { model: sheet, blend: 'mix', glow: alpha, size: [wide(aspect), 1] });
      });
    } finally { restoreState(gl, before); }
    return stats.tunnelDraws;
  }

  const TIMING = Object.freeze({ commit: GLIDE_S, end: END_S });
  const debug = () => ({ ...stats });
  return Object.freeze({ drawPortal, drawTunnel, drawLift, cameraAt, approachAt, startFrom, enterAt, rideAt, leadAt, titleAt, photoPose, ringFaces, ready,
    TIMING, SLOTS, ARCH: Object.freeze({ half: HALF, spring: SPRING }), debug });
})();
if (typeof globalThis !== 'undefined') globalThis.housePhotoTunnel = housePhotoTunnel;
