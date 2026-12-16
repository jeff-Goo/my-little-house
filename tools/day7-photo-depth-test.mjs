// Day 7: 3D depth photo frames (photo-depth.js) and their integration.
//   node --test tools/day7-photo-depth-test.mjs
// Bare-VM helpers, GLSL ES 1.00 shader structure, batched drawing through the real room.js
// and gallery.js drawing code against a fake GL, P2P manifests, .house round trips, pinned
// files, and (when Chrome is installed) the real shader on real WebGL 1.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import zlib from 'node:zlib';

const read = f => readFileSync(new URL('../arcade/' + f, import.meta.url), 'utf8');
const SRC = read('photo-depth.js');
const between = (source, begin, end) => {
  const start = source.indexOf(begin), finish = source.indexOf(end, start);
  assert.ok(start >= 0 && finish > start, begin);
  return source.slice(start, finish);
};
const tick = ms => new Promise(ok => setTimeout(ok, ms));

function bare() {
  const ctx = vm.createContext({});
  vm.runInContext(SRC, ctx, { filename: 'photo-depth.js' });
  return ctx;
}

// ------------------------------------------------------------------ pure helpers
test('bare-VM: loads with no DOM / GL, frozen global, nothing touched at load', () => {
  const ctx = bare();
  const D = ctx.housePhotoDepth;
  assert.ok(D && Object.isFrozen(D));
  assert.equal(vm.runInContext('typeof housePhotoDepth', ctx), 'object');
  assert.equal(D.LOD_DIST, 4.5);
  assert.equal(D.DEFAULT_SCALE, 0.065);
  for (const fn of ['validDepth', 'detectName', 'displaySize', 'beginBatch', 'queueFrame', 'flushBatch',
    'unpackRgbaToRgbd', 'cropRgbCanvas', 'makeDemoPhoto', 'rgbBlob', 'setDepthScale']) assert.equal(typeof D[fn], 'function', fn);
  // Browser-only helpers fail politely in a bare VM instead of crashing at load.
  return Promise.all([
    assert.rejects(D.makeDemoPhoto(), /no_canvas/),
    assert.rejects(D.unpackRgbaToRgbd({}), /no_canvas/),
  ]);
});

test('validDepth / detectName: only names that say so are 3D; transparent PNGs stay ordinary', () => {
  const D = bare().housePhotoDepth;
  assert.equal(D.validDepth('tb'), 'tb');
  assert.equal(D.validDepth('lr'), 'lr');
  for (const bad of ['evil', 123, '../', 'TB', '', null, undefined, {}, ['tb']]) assert.equal(D.validDepth(bad), null, String(bad));
  const cases = {
    'beach.rgbd.png': 'rgba', 'beach_rgbd.png': 'rgba', 'Beach_DEPTH.PNG': 'rgba',
    'a_3d_tb.jpg': 'tb', 'a_rgbd_tb.jpeg': 'tb', 'a_3d_tb.png': 'tb', 'a_3d_tb.webp': 'tb',
    'a_3d_lr.jpg': 'lr', 'a_RGBD_LR.JPG': 'lr',
    'a_3d.jpg': 'auto', 'a_rgbd.webp': 'auto', 'a_3d.png': 'auto',
    'folder/sub/x_3d_lr.jpg': 'lr',
  };
  for (const [name, want] of Object.entries(cases)) assert.equal(D.detectName(name), want, name);
  for (const plain of ['logo.png', 'icon-transparent.png', 'IMG_0001.HEIC', 'clip.mov', 'photo.jpg', 'depth.png',
    'my3d.jpg', 'a_3d.gif', 'a_3d_tb.heic', 'rgbd.png.jpg', 'x.rgbd.png.txt', 42, null]) {
    assert.equal(D.detectName(plain), null, String(plain));
  }
});

test('displaySize / packedSize / guessLayout: true aspect, seam on JPEG block edges, long edge capped', () => {
  const D = bare().housePhotoDepth;
  assert.deepEqual({ ...D.displaySize(1600, 2000, 'tb') }, { w: 1600, h: 1000 });
  assert.deepEqual({ ...D.displaySize(2000, 1600, 'lr') }, { w: 1000, h: 1600 });
  assert.deepEqual({ ...D.displaySize(800, 600, null) }, { w: 800, h: 600 });
  assert.deepEqual({ ...D.displaySize(800, 600, 'evil') }, { w: 800, h: 600 });
  assert.equal(D.guessLayout(1600, 2000), 'tb');
  assert.equal(D.guessLayout(2000, 1600), 'lr');
  for (const [w, h, d] of [[4032, 3024, 'tb'], [3024, 4032, 'lr'], [1920, 1080, 'tb'], [640, 480, 'tb'], [100, 900, 'lr']]) {
    const s = D.packedSize(w, h, d, 2048);
    assert.ok(Math.max(s.pw, s.ph) <= 2048, `${w}x${h} capped`);
    if (d === 'tb') { assert.equal(s.ph, s.h * 2); assert.equal(s.pw, s.w); if (s.h >= 32) assert.equal(s.h % 16, 0); }
    else { assert.equal(s.pw, s.w * 2); assert.equal(s.ph, s.h); if (s.w >= 32) assert.equal(s.w % 16, 0); }
    assert.ok(Math.abs(s.w / s.h - w / h) < 0.01, `${w}x${h} aspect kept`);
  }
  const small = D.packedSize(8, 4, 'tb', 2048);
  assert.deepEqual([small.w, small.h, small.pw, small.ph], [8, 4, 8, 8]);
});

test('seam-safe uv: the colour and depth halves never meet, LOD at 4.5 m', () => {
  const D = bare().housePhotoDepth;
  for (const [depth, w, h] of [['tb', 1600, 2016], ['lr', 2016, 1600], ['tb', 7, 9]]) {
    const r = D.halfRects(depth, w, h);
    if (depth === 'tb') {
      assert.ok(r.rgb[3] < 0.5 && r.depth[1] > 0.5, 'rows of the seam stay apart');
      assert.ok(r.depth[1] - r.rgb[3] >= 2 / h - 1e-12, 'at least one texel on each side');
    } else {
      assert.ok(r.rgb[2] < 0.5 && r.depth[0] > 0.5);
      assert.ok(r.depth[0] - r.rgb[2] >= 2 / w - 1e-12);
    }
  }
  assert.equal(D.lodScale(3.3, 0.065), 0.065);
  assert.ok(D.lodScale(3.9, 0.065) > 0.01 && D.lodScale(3.9, 0.065) < 0.065, 'smooth fade over 3.3..4.5 m');
  assert.equal(D.lodScale(4.5, 0.065), 0);
  assert.equal(D.lodScale(4.51, 0.065), 0);
  assert.equal(D.lodScale(1, 0.065, true), 0, 'reduced motion: flat');
  assert.equal(D.lodScale(1, 0), 0);
  assert.equal(D.lodScale(NaN, 0.065), 0);
  assert.equal(D.setDepthScale(5), 0.2);
  assert.equal(D.setDepthScale(-1), 0);
  assert.equal(D.setDepthScale('junk'), 0.065);
});

// ------------------------------------------------------------------ shader structure
test('shader: strict GLSL ES 1.00, sky.js precision header, constant loops, no WebGL 2 syntax', () => {
  const D = bare().housePhotoDepth;
  const { vertex: vs, fragment: fs } = D.shaderSource;
  assert.ok(fs.includes('#ifdef GL_FRAGMENT_PRECISION_HIGH\nprecision highp float;\n#else\nprecision mediump float;\n#endif'));
  assert.ok(read('sky.js').includes('#ifdef GL_FRAGMENT_PRECISION_HIGH\nprecision highp float;\n#else\nprecision mediump float;\n#endif'));
  assert.match(fs, /for \(int i = 0; i < 16; i\+\+\)/);
  assert.match(fs, /for \(int j = 0; j < 5; j\+\+\)/);
  assert.match(fs, /bool hit = false;/);
  assert.match(fs, /if \(!hit\)/);
  assert.match(fs, /if \(uDepthScale <= 0\.0001\)/, 'one-fetch fast path');
  assert.match(fs, /smoothstep\(0\.15, 0\.52, ndotv\)/);
  assert.match(fs, /vec3 fragLocal = vec3\(\(vUv\.x - 0\.5\) \* uFrameSize\.x, \(0\.5 - vUv\.y\) \* uFrameSize\.y, 0\.0\);/);
  assert.match(fs, /vec3\(0\.10, 0\.08, 0\.09\) \* mix\(1\.0, 0\.45, depthFraction\)/, 'shadow-box matte');
  for (const u of ['uTex', 'uCamLocal', 'uFrameSize', 'uDepthMode', 'uDepthScale', 'uTexel', 'uLight', 'uGlow']) {
    assert.match(fs, new RegExp('uniform \\w+ [^;]*\\b' + u + '\\b'), u);
  }
  for (const src of [vs, fs]) {
    assert.doesNotMatch(src, /#version/);
    assert.doesNotMatch(src, /\btexture\s*\(/);
    assert.doesNotMatch(src, /^\s*(in|out)\s+\w+\s+\w+\s*;/m);
    assert.doesNotMatch(src, /\blayout\b|\buint\b|\btexelFetch\b|\btextureLod\b|\bdFdx\b/);
    // Loop bounds are literal constants (GLSL ES 1.00 Appendix A).
    for (const m of src.matchAll(/for\s*\(([^)]*)\)/g)) assert.match(m[1], /^int \w+ = 0; \w+ < \d+; \w+\+\+$/, m[1]);
  }
  assert.match(vs, /attribute vec3 pos;/);
  assert.match(vs, /attribute vec3 normal;/);
  assert.match(vs, /attribute vec2 uv;/);
  assert.match(vs, /gl_Position = viewProj \* model \* vec4\(pos, 1\.0\);/);
  assert.match(fs, /gl_FragColor/);
  assert.match(fs, /texture2D\(/);
  // room.js QUAD: v = 0 at the top edge (+y), v = 1 at the bottom, so (0.5 - v) points up.
  const room = read('room.js');
  assert.match(room, /const uv = \[\[0, 1\], \[1, 1\], \[1, 0\], \[0, 0\]\];/);
  assert.match(room, /const QUAD = mesh\(\[\[\[0, 0, 1\], \[\[-A,-A,0\], \[A,-A,0\], \[A,A,0\], \[-A,A,0\]\]\]\]\);/);
});

// ------------------------------------------------------------------ batching on a fake GL
function fakeGl({ compiles = true, lost = false } = {}) {
  const calls = [], uniforms = {};
  let id = 0;
  const gl = new Proxy({
    createProgram: () => ({ program: ++id }), createShader: () => ({}), createBuffer: () => ({}),
    getShaderParameter: () => compiles, getProgramParameter: () => true, isProgram: () => !lost,
    isContextLost: () => lost, getShaderInfoLog: () => 'nope', getUniformLocation: (p, n) => n,
    getAttribLocation: (p, n) => ({ pos: 0, normal: 1, uv: 2 })[n] ?? -1, getParameter: () => 8,
    useProgram: p => calls.push(['useProgram', p]), drawArrays: (...a) => calls.push(['draw', { ...uniforms }]),
    uniform1f: (n, v) => { uniforms[n] = v; }, uniform2f: (n, a, b) => { uniforms[n] = [a, b]; },
    uniform3f: (n, a, b, c) => { uniforms[n] = [a, b, c]; },
    uniformMatrix4fv: (n, t, m) => { if (n === 'viewProj') calls.push(['viewProj', m]); },
  }, { get: (t, k) => k in t ? t[k] : /^[A-Z0-9_]+$/.test(k) ? k : () => {} });
  return { gl, calls, uniforms };
}
const QUADMOCK = { buf: {}, count: 6 };
const frame = (over = {}) => ({ tex: {}, texW: 1600, texH: 2016, depth: 'tb', x: 0, y: 2, z: 0, w: 3, h: 1.9,
  eye: { x: 1, y: 2, z: 3 }, viewProj: new Float32Array(16), glow: 1, ...over });

test('flushBatch: one program switch for many frames, far frames take the flat path, context loss recompiles', () => {
  const D = bare().housePhotoDepth;
  const { gl, calls } = fakeGl();
  D.beginBatch();
  const vp = new Float32Array(16);
  assert.equal(D.queueFrame(frame({ viewProj: vp })), true);
  assert.equal(D.queueFrame(frame({ viewProj: vp, eye: { x: 0, y: 2, z: 9 } })), true);     // 9 m away
  assert.equal(D.queueFrame(frame({ viewProj: vp, depth: 'lr', eye: { x: 0, y: 2, z: 2 } })), true);
  assert.equal(D.queueFrame(frame({ depth: 'evil' })), false, 'never a junk depth');
  assert.equal(D.queueFrame(frame({ w: 0 })), false);
  const drawnBy = [];
  const r = D.flushBatch(gl, QUADMOCK, { onDraw: g => drawnBy.push(g) });
  assert.equal(r.drawn, 3);
  assert.equal(calls.filter(c => c[0] === 'useProgram').length, 1, 'one program switch');
  assert.equal(calls.filter(c => c[0] === 'viewProj').length, 1, 'shared viewProj uploaded once');
  const draws = calls.filter(c => c[0] === 'draw').map(c => c[1]);
  assert.ok(draws[0].uDepthScale > 0, 'near: parallax');
  assert.equal(draws[1].uDepthScale, 0, 'far (> 4.5 m): one fetch of the colour half');
  assert.equal(draws[2].uDepthMode, 2, 'lr layout');
  assert.equal(draws[0].uDepthMode, 1, 'tb layout');
  assert.deepEqual(draws[0].uCamLocal, [1, 0, 3], 'eye in frame-local metres');
  assert.deepEqual(draws[0].uTexel, [1 / 1600, 1 / 2016]);
  assert.equal(D.pending(), 0);
  // Reduced motion: every frame flat.
  D.queueFrame(frame());
  D.flushBatch(gl, QUADMOCK, { reduced: true });
  assert.equal(calls.filter(c => c[0] === 'draw').at(-1)[1].uDepthScale, 0);
  // A new context (or a lost program) rebuilds the program.
  const other = fakeGl();
  D.queueFrame(frame());
  assert.equal(D.flushBatch(other.gl, QUADMOCK).drawn, 1);
  // A GPU that cannot compile hands the frames back (room.js draws their colour half plainly).
  const broken = fakeGl({ compiles: false });
  D.queueFrame(frame());
  const failed = D.flushBatch(broken.gl, QUADMOCK);
  assert.equal(failed.drawn, 0);
  assert.equal(failed.skipped.length, 1);
  assert.equal(broken.calls.filter(c => c[0] === 'draw').length, 0);
});

// ------------------------------------------------------------------ room.js + gallery.js drawing
class Matrix {
  constructor(m) { this.m = [...m]; }
  transformPoint({ x, y, z, w = 1 }) { const m = this.m, at = r => m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r] * w; return { x: at(0), y: at(1), z: at(2), w: at(3) }; }
  inverse() { return this; }
}
function house({ compiles = true } = {}) {
  const log = [], state = { program: null, uniforms: {} };
  let ids = 0;
  const known = {
    getShaderParameter: (s, k) => compiles || !s.depth, getProgramParameter: () => true, isProgram: () => true, isContextLost: () => false,
    checkFramebufferStatus: () => 'FRAMEBUFFER_COMPLETE', getUniformLocation: (p, n) => n,
    getAttribLocation: (p, n) => ({ pos: 0, normal: 1, uv: 2 })[n] ?? -1, getParameter: () => 8,
    createBuffer: () => ({ buffer: ++ids }), createProgram: () => ({ program: ++ids }), createTexture: () => ({ tex: ++ids }),
    createShader: () => ({}), shaderSource: (s, src) => { s.depth = src.includes('uDepthScale'); },
    useProgram: p => { state.program = p; log.push({ use: p }); },
    uniform1f: (n, v) => { state.uniforms[n] = v; }, uniform2f() {}, uniform3f() {}, uniform3fv() {}, uniformMatrix4fv() {},
    drawArrays: (m, f, count) => log.push({ draw: state.program, count, depthScale: state.uniforms.uDepthScale }),
  };
  const gl = new Proxy(known, { get: (t, k) => k in t ? t[k] : /^[A-Z0-9_]+$/.test(k) ? k : () => {} });
  const ctx2d = new Proxy({}, { get: (t, k) => k in t ? t[k] : () => ({ addColorStop() {} }), set: (t, k, v) => (t[k] = v, true) });
  const el = () => ({ textContent: '', hidden: false, addEventListener() {}, getContext: () => ctx2d });
  const canvas = { width: 1280, height: 850, clientWidth: 1280, clientHeight: 850, getContext: () => gl };
  const env = vm.createContext({
    console, performance: { now: () => 0 }, devicePixelRatio: 1, addEventListener() {}, DOMMatrix: Matrix,
    localStorage: { getItem: () => null, setItem() {} }, matchMedia: () => ({ matches: false }),
    document: { getElementById: id => id === 'room' ? canvas : el(), createElement: () => ({ width: 0, height: 0, getContext: () => ctx2d }) },
  });
  env.window = env;
  const run = (code, filename = 'day7-fixture') => vm.runInContext(code, env, { filename });
  for (const f of ['games.js', 'world-core.js', 'camera-rig.js', 'room.js', 'photo-depth.js']) run(read(f), f);
  run(`
    const WALL = 13.2, GZ = -5, EASEL = {x: WALL + 2.2, z: GZ + 1.1};
    let place = 0, page = 0, items = [], focus = null, world = {shirt: '#e52521'};
    const inRoom = () => place >= 0, galleryEnd = () => WALL + 16;
    const roomSign = null, COLORS = [['#c0563c', '#f6dfd3']], playSign = {}, easelCard = {}, blankCard = {};
  `);
  const gallery = read('gallery.js');
  run(between(gallery, 'function floorStrip(', 'function drawGallery()') +
    between(gallery, 'function drawGallery()', '// ---------------------------------------------------------------- walking'), 'gallery.js');
  run('projection = new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);');
  const mainProgram = () => run('prog');
  const at = (x, depth, extra = {}) => ({ type: 'photo', x, i: 0, tex: { tex: x }, w: 1600, h: depth ? 2016 : 1008, ...(depth ? { depth } : {}), ...extra });
  return { env, run, log, mainProgram, at };
}

test('gallery: ordinary photos never switch program; 3D frames batch into ONE switch and restore the main program', () => {
  const H = house();
  const { run, log, at } = H;
  // Only ordinary photos: zero extra GPU work.
  H.env.items = [at(16, null), at(20, null)];
  run('items = globalThis.items; setDepthCamera({ eyeLocal: { x: 16, y: 1.7, z: -2 } }, null);');
  log.length = 0;
  run('drawGallery()');
  assert.equal(log.filter(e => e.use).length, 0, 'no program switch for ordinary photos');
  const plainDraws = log.filter(e => e.draw).length;
  // Two 3D frames (one near, one far) and one ordinary photo.
  H.env.items = [at(16, 'tb'), at(20, null), at(36, 'lr')];
  run('items = globalThis.items;');
  log.length = 0;
  run('drawGallery()');
  const uses = log.filter(e => e.use);
  assert.equal(uses.length, 2, 'one switch to the depth program and one back');
  assert.notEqual(uses[0].use, H.mainProgram());
  assert.equal(uses[1].use, H.mainProgram(), 'resetGlCache() puts the main program back');
  const depthDraws = log.filter(e => e.draw && e.draw === uses[0].use);
  assert.equal(depthDraws.length, 2);
  assert.ok(depthDraws[0].depthScale > 0, 'the near frame has parallax');
  assert.equal(depthDraws[1].depthScale, 0, 'the far frame (20 m) is the flat colour half');
  assert.ok(log.filter(e => e.draw).length > plainDraws, 'shadow-box bezel drawn');
  assert.equal(log.at(-1).use === undefined || log.at(-1).use === H.mainProgram(), true);
  // Frame and picking share the colour half's aspect (1600 x 1008), not the packed one.
  const fr = run('photoFrame(items[0])');
  assert.ok(Math.abs((fr.width - 0.36) / (fr.height - 0.36) - 1600 / 1008) < 1e-9);
  assert.deepEqual([...run('fit(items[0], 3, 2.3)')], [...run('fit({ w: 1600, h: 1008 }, 3, 2.3)')]);
  // A placeholder (host photo not arrived) is fitted as the blank card it is.
  assert.deepEqual([...run('fit({ w: 320, h: 240, depth: "tb", placeholder: true }, 3, 2.3)')], [...run('fit({ w: 320, h: 240 }, 3, 2.3)')]);
});

test('gallery: structure logs, silhouettes, cut-away walls and a GPU without the program stay correct', () => {
  const H = house();
  const { run, log, at } = H;
  H.env.items = [at(16, 'tb')];
  run('items = globalThis.items; setDepthCamera({ eyeLocal: { x: 16, y: 1.7, z: -2 } }, null);');
  // Structure log: the face is logged as a plain quad and the depth program is never used.
  log.length = 0;
  const logged = run('recordStructure(drawGallery)');
  assert.equal(log.filter(e => e.use).length, 0);
  assert.ok(logged.some(e => e.group === 'gallery-north' && e.shape === 'quad'));
  // Silhouette / flat pass: plain program, nothing queued.
  log.length = 0;
  run('drawFlat([1, 0, 1], drawGallery)');
  assert.equal(log.filter(e => e.use).length, 0);
  assert.equal(run('housePhotoDepth.pending()'), 0);
  // Cut-away north wall: the frame goes with its wall.
  run('setCutawayState({ hiddenGroups: new Set(["gallery-north"]) })');
  log.length = 0;
  run('drawGallery()');
  assert.equal(log.filter(e => e.use).length, 0);
  assert.equal(run('housePhotoDepth.pending()'), 0);
  run('setCutawayState(null)');
  // No camera yet (first frame): the colour half, plainly.
  run('setDepthCamera(null, null)');
  log.length = 0;
  run('drawGallery()');
  assert.equal(log.filter(e => e.use).length, 0);
  // A GPU that cannot compile the program: the colour half through the main program.
  const B = house({ compiles: false });
  B.env.items = [B.at(16, 'tb')];
  B.run('items = globalThis.items; setDepthCamera({ eyeLocal: { x: 16, y: 1.7, z: -2 } }, null);');
  B.log.length = 0;
  B.run('drawGallery()');
  assert.ok(B.log.filter(e => e.draw).every(e => e.draw === B.mainProgram()), 'only the main program draws');
  assert.equal(B.run('housePhotoDepth.pending()'), 0);
});

test('room.js: the eye follows drawOrigin into wing coordinates; viewProj gains the same offset', () => {
  const H = house();
  H.run(`place = -1; setDepthCamera({ eyeLocal: { x: 1, y: 2, z: 3 } }, { x: 10, y: 0, z: -20 });
    setDrawOrigin(30, -5, 0);`);
  assert.deepEqual({ ...H.run('currentEyeLocal()') }, { x: 1 - 20, y: 2, z: 3 - 15 });
  const vp = H.run('currentViewProj()');
  assert.deepEqual([vp[12], vp[13], vp[14]], [20, 0, 15]);
  H.run('setDrawOrigin(); place = 0; setDepthCamera({ eyeLocal: { x: 1, y: 2, z: 3 } }, null);');
  assert.deepEqual({ ...H.run('currentEyeLocal()') }, { x: 1, y: 2, z: 3 });
  assert.match(read('room.js'), /setDepthCamera\(cam, inRoom\(\) \|\| typeof currentArea !== 'function' \? null : currentArea\(\)\);/);
  assert.match(read('room.js'), /finally \{\s*resetGlCache\(\);\s*\}/, 'flush always restores the main program');
});

test('memories.js: 3D frames in 回忆馆 batch and flush with the wall', () => {
  const mem = read('memories.js');
  assert.match(mem, /queueDepthFrame\(picture\.tex,picture\.w,picture\.h,picture\.depth,x,y,-4\.65,w,h,1\)/);
  assert.match(mem, /if\(typeof flushDepthFrames==='function'\) flushDepthFrames\(\);/);
  assert.match(mem, /housePhotoDepth\.validDepth\(photo\.depth\)/);
});

// ------------------------------------------------------------------ gallery import, lightbox, covers
test('gallery: import keeps the ordinary path byte-for-byte; 3D names take the 3D path', async () => {
  const gallery = read('gallery.js');
  assert.match(gallery, /const full = await shrink\(source, 1600\);\s*if \(!isVideo\) blob = await jpeg\(full, 0\.87\);/);
  assert.match(gallery, /jpeg\(await shrink\(full, WALL_PHOTO_SIZE\), 0\.92\)/);
  const calls = [];
  const baseDepth = bare().housePhotoDepth;
  const env = vm.createContext({
    console,
    createImageBitmap: async src => ({ width: src.w || 1600, height: src.h || 2016, close() {} }),
    housePhotoDepth: {
      ...baseDepth,
      shrinkPacked: (src, d, max) => { calls.push(['shrinkPacked', d, max]); return { canvas: { width: src.width, height: src.height }, depth: d }; },
    },
    jpeg: async (c, q) => { calls.push(['jpeg', q]); return { jpeg: q }; },
  });
  vm.runInContext(between(gallery, 'async function prepareDepth(', '// Turn one file into'), env);
  assert.equal(await vm.runInContext('prepareDepth({ name: "IMG_1.jpg" })', env), null);
  assert.equal(await vm.runInContext('prepareDepth({ name: "logo.png" })', env), null);
  assert.equal(calls.length, 0, 'ordinary names do no extra work');
  const tb = await vm.runInContext('prepareDepth({ name: "x_3d.jpg", w: 1600, h: 2016 })', env);
  assert.equal(tb.depth, 'tb');
  assert.equal(tb.video, false);
  assert.deepEqual(calls, [['shrinkPacked', 'tb', 2048], ['jpeg', 0.92], ['shrinkPacked', 'tb', 1024], ['jpeg', 0.92]]);
  assert.equal((await vm.runInContext('prepareDepth({ name: "x_3d.jpg", w: 2016, h: 1600 })', env)).depth, 'lr');
  assert.equal((await vm.runInContext('prepareDepth({ name: "x_3d_tb.jpg", w: 2016, h: 1600 })', env)).depth, 'tb', 'explicit layout wins');
  // RGBA without depth in its alpha: back to the ordinary path.
  env.housePhotoDepth = { ...baseDepth, unpackRgbaToRgbd: async () => { throw new Error('no_depth'); } };
  env.console = { warn() {} };
  assert.equal(await vm.runInContext('prepareDepth({ name: "plain.rgbd.png" })', env), null);
  assert.match(gallery, /async function prepare\(file\) \{\s*const deep = await prepareDepth\(file\);\s*if \(deep\) return deep;/);
});

test('gallery: lightbox and door covers show only the colour half', () => {
  const gallery = read('gallery.js');
  assert.match(gallery, /housePhotoDepth\.rgbBlob\(blob, d\)/);
  assert.match(gallery, /housePhotoDepth\.cropRgbCanvas\(await shrink\(blob, 1024\), d\)/);
  assert.match(gallery, /d\.cover = await coverFrom\(cover, coverPhoto && coverPhoto\.depth\)/);
  assert.match(gallery, /if \(depthOf\(item\.depth\)\) setBigImage\(item\.blob, item\.depth\);/);
  assert.match(gallery, /setBigImage\(src, photo\.depth\)/);
  assert.match(read('album-library.js'), /housePhotoDepth\.rgbBlob\(blob, depth, 0\.85\)/);
  // The ✨ 3D 样片 button: host / local only.
  assert.match(read('index.html'), /<button id="demo3d" hidden[^>]*>✨ 3D 样片<\/button>/);
  assert.match(gallery, /demoButton\.hidden = remoteMode \|\| typeof housePhotoDepth === 'undefined'/);
  assert.match(gallery, /if \(switching \|\| remoteMode \|\| typeof housePhotoDepth === 'undefined'\) return;/);
  // Script order: after sky.js / room.js, before gallery.js.
  const order = [...read('index.html').matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1]);
  const pos = n => order.indexOf(n);
  assert.equal(order.filter(n => n === 'photo-depth.js').length, 1);
  assert.ok(pos('sky.js') < pos('photo-depth.js') && pos('room.js') < pos('photo-depth.js') && pos('photo-depth.js') < pos('gallery.js'));
  assert.ok(pos('photo-depth.js') < pos('memories.js') && pos('photo-depth.js') < pos('album-library.js'));
});

test('blind-review regressions: 3P focusDist LOD (B1), smooth LOD ramp (M1), backup photoWords (M4), packedSize cap (m5)', () => {
  const D = bare().housePhotoDepth;
  // M1: smooth ramp over 3.3..4.5 m
  assert.equal(D.lodScale(2.0), D.DEFAULT_SCALE);
  assert.equal(D.lodScale(3.3), D.DEFAULT_SCALE);
  const mid = D.lodScale(3.9);
  assert.ok(mid > 0.01 && mid < D.DEFAULT_SCALE, 'smooth fade in middle of band: ' + mid);
  assert.equal(D.lodScale(4.5), 0);
  // m5: packedSize never exceeds cap by +1
  assert.ok(D.packedSize(4097, 2048, 'tb', 2048).pw <= 2048);
  assert.ok(D.packedSize(2048, 4097, 'lr', 2048).ph <= 2048);
  // B1: 3P camera at 10.3 m with kid focusDist 2.6 m still gets full parallax
  const { gl, calls } = fakeGl();
  D.beginBatch();
  D.queueFrame({ tex: {}, texW: 1600, texH: 2016, depth: 'tb', x: 16, y: 2.05, z: -4.77, w: 2.6, h: 1.6,
    eye: { x: 16, y: 5.55, z: 4.93 }, focusDist: 2.6, viewProj: new Float32Array(16), glow: 1, group: 'gallery-north' });
  D.flushBatch(gl, QUADMOCK);
  const drawU = calls.filter(c => c[0] === 'draw').at(-1)[1];
  assert.equal(drawU.uDepthScale, D.DEFAULT_SCALE, '3P default distance still renders full 3D parallax when kid is near');
  // M4: backup photoWords includes depth
  assert.match(read('backup.js'), /const photoWords = p => stable\(\{[^}]*depth:/);
});

// ------------------------------------------------------------------ P2P
const JPEG = n => { const b = new Uint8Array(n); b[0] = 0xff; b[1] = 0xd8; return new Blob([b], { type: 'image/jpeg' }); };
test('P2P: manifests carry only validated depth; guests keep tb / lr and drop junk; 3D tiers', async () => {
  const sent = [], drawn = [];
  const host = vm.createContext({ setTimeout, clearTimeout, setInterval, clearInterval, Blob, JSON, Date, Math });
  host.window = host;
  host.houseRtc = {
    setDataPeer(id, on) { if (on) setTimeout(() => host.housePhotoSync.onDataOpen(id), 0); return true; },
    sendData(id, payload) { if (typeof payload === 'string') sent.push(JSON.parse(payload)); return true; },
    dataChannel: () => ({ readyState: 'open', bufferedAmount: 0, addEventListener() {}, removeEventListener() {} }),
    dataMaxMessageSize: () => 0,
  };
  host.houseNet = { peerAllowedRooms: () => ['大厅', '影院', '照片厅'] };
  host.createImageBitmap = async () => ({ width: 1600, height: 2016, close() {} });
  host.document = { createElement: () => { const c = { getContext: () => ({ drawImage() {} }), toBlob: (cb, type, q) => { drawn.push({ w: c.width, h: c.height, q }); cb(JPEG(1000)); } }; return c; } };
  vm.runInContext(`var albums = [{ name: 'A', story: '', typed: {}, wall: {}, photos: [
    { name: 'deep.jpg', taken: 1, video: false, thumb: TH, blob: TH, depth: 'tb' },
    { name: 'side.jpg', taken: 2, video: false, thumb: TH, blob: TH, depth: 'lr' },
    { name: 'p3.jpg', taken: 3, video: false, thumb: TH, blob: TH, depth: 'evil' },
    { name: 'num.jpg', taken: 4, video: false, thumb: TH, blob: TH, depth: 123 },
    { name: 'p5.jpg', taken: 5, video: false, thumb: TH, blob: TH, depth: '../' },
    { name: 'plain.jpg', taken: 6, video: false, thumb: TH, blob: TH },
    { name: 'clip.mov', taken: 7, video: true, thumb: TH, blob: TH, depth: 'tb' },
  ] }];
  function onWall() { return false; }
  function captionOf(a, p) { return p.caption || ''; }`, Object.assign(host, { TH: JPEG(900) }));
  for (const f of ['net-protocol.js', 'photo-sync.js']) vm.runInContext(read(f), host);
  host.housePhotoSync.onHostSessionStart(['大厅', '影院', '照片厅']);
  host.housePhotoSync.onPeerJoined('guest-1');
  for (let i = 0; i < 100 && !sent.some(m => m.t === 'manifest'); i++) await tick(5);
  const manifest = sent.find(m => m.t === 'manifest');
  assert.ok(manifest, 'manifest sent');
  const depths = manifest.albums[0].photos.map(p => p.depth);
  assert.deepEqual(depths, ['tb', 'lr', undefined, undefined, undefined, undefined, undefined]);
  assert.ok(!JSON.stringify(manifest).includes('evil') && !JSON.stringify(manifest).includes('../'));
  // A 3D thumb is encoded at 1024 px / 0.90 (an ordinary one at 512 / 0.8); byte caps unchanged.
  const get = (req, idx, tier) => host.housePhotoSync.onDataMessage('guest-1', JSON.stringify({ t: 'get', gen: manifest.gen, req, id: manifest.albums[0].photos[idx].id, tier }));
  get(1, 0, 'thumb');
  for (let i = 0; i < 100 && !drawn.length; i++) await tick(5);
  assert.deepEqual(drawn[0], { w: 813, h: 1024, q: 0.9 });
  get(2, 5, 'thumb');
  for (let i = 0; i < 100 && drawn.length < 2; i++) await tick(5);
  assert.deepEqual(drawn[1], { w: 406, h: 512, q: 0.8 });
  get(3, 0, 'hd');
  for (let i = 0; i < 100 && drawn.length < 3; i++) await tick(5);
  assert.deepEqual(drawn[2], { w: 1270, h: 1600, q: 0.9 });
  const ps = read('photo-sync.js');
  assert.match(ps, /thumb: Object\.freeze\(\{ max: 512, quality: 0\.8, cap: 256 \* 1024 \}\)/, 'thumb cap unchanged');
  assert.match(ps, /hd: Object\.freeze\(\{ max: 1600, quality: 0\.85, cap: 2 \* 1024 \* 1024 \}\)/, 'hd cap unchanged');
  host.housePhotoSync.onSessionEnd();

  // Guest: a (hostile) manifest is ingested with only tb / lr kept.
  const guest = vm.createContext({ setTimeout, clearTimeout, setInterval, clearInterval, Blob, JSON, Date, Math });
  guest.window = guest;
  let got = null;
  guest.houseRtc = { sendData: () => true, dataChannel: () => null };
  guest.houseNet = { canEnterRoom: () => true };
  guest.houseGalleryRemote = () => !!got;
  guest.houseGallerySync = { enterGuestIsolation() {}, enterRemote: l => { got = l; }, updateRemote: l => { got = l; }, clearRemote() {}, leaveRemote() {}, applyPhotoBlob() {} };
  for (const f of ['net-protocol.js', 'photo-sync.js']) vm.runInContext(read(f), guest);
  guest.housePhotoSync.onGuestSessionStart('host-1', ['大厅', '影院', '照片厅']);
  const ids = ['0000000a', '0000000b', '0000000c', '0000000d', '0000000e', '0000000f'];
  const depthsIn = ['tb', 'lr', 'evil', 123, '../', 'tb'];
  guest.housePhotoSync.onDataMessage('host-1', JSON.stringify({ t: 'manifest', gen: 1, mode: 'all', albums: [{ name: 'A', story: '', photos:
    ids.map((id, i) => ({ id, name: i + '.jpg', taken: i, video: i === 5, caption: '', star: false, w: 10, h: 10, depth: depthsIn[i] })) }] }));
  assert.ok(got, 'manifest accepted');
  assert.deepEqual(Array.from(got[0].photos, p => p.depth), ['tb', 'lr', undefined, undefined, undefined, undefined]);
  assert.deepEqual(Array.from(got[0].photos, p => Object.hasOwn(p, 'depth')), [true, true, false, false, false, false]);
  guest.housePhotoSync.onSessionEnd();
});

// ------------------------------------------------------------------ .house backup
test('.house: depth survives export / import, junk is dropped, old backups without depth still load', async () => {
  const jpeg = new Blob(['image fixture'], { type: 'image/jpeg' });
  const albums = [{ name: 'Album', story: '', typed: {}, wall: {}, photos: [
    { name: 'a.jpg', taken: 1, blob: jpeg, thumb: jpeg, depth: 'tb' },
    { name: 'b.jpg', taken: 2, blob: jpeg, thumb: jpeg, depth: 'lr' },
    { name: 'c.jpg', taken: 3, blob: jpeg, thumb: jpeg, depth: 'evil' },
    { name: 'd.jpg', taken: 4, blob: jpeg, thumb: jpeg },
  ] }];
  const env = vm.createContext({
    Blob, JSON, Number, albums, firstPerson: false, musicOn: true, readSaves: () => [], validImport: () => true,
    createImageBitmap: async () => ({ close() {} }), localStorage: { getItem: () => null },
  });
  const backup = read('backup.js');
  vm.runInContext(between(backup, 'function packHouse()', '// ---------------------------------------------------------------- restoring again'), env);
  const packed = vm.runInContext('packHouse()', env);
  const header = JSON.parse(await packed.slice(8, 8 + Number(await packed.slice(0, 8).text())).text());
  assert.deepEqual(header.albums[0].photos.map(p => p.depth), ['tb', 'lr', undefined, undefined]);
  env.file = packed;
  const restored = await vm.runInContext('unpackHouse(file)', env);
  assert.deepEqual(restored.albums[0].photos.map(p => p.depth), ['tb', 'lr', undefined, undefined]);
  assert.equal(await restored.albums[0].photos[0].blob.text(), 'image fixture');
  // A hand-made / older .house: no depth fields at all, and one hostile value.
  const index = JSON.stringify({ format: 'house-1', worlds: [], firstPerson: true, musicOn: false, best: null, albums: [{ name: 'Old', photos: [
    { name: 'x.jpg', taken: 1, blob: [jpeg.size, 'image/jpeg'], thumb: [jpeg.size, 'image/jpeg'] },
    { name: 'y.jpg', taken: 2, blob: [jpeg.size, 'image/jpeg'], thumb: [jpeg.size, 'image/jpeg'], depth: '../../etc' },
  ] }] });
  const head = new Blob([index]);
  env.file = new Blob([String(head.size).padStart(8, '0'), head, jpeg, jpeg, jpeg, jpeg]);
  const old = await vm.runInContext('unpackHouse(file)', env);
  assert.deepEqual(old.albums[0].photos.map(p => Object.hasOwn(p, 'depth')), [false, false]);
});

// ------------------------------------------------------------------ pinned files
test('pinned: cinema.js, webroom.js, home.js 1-333, saves.js 37-54 & 214-248 are byte-identical to v3.3.3', () => {
  const sha = s => createHash('sha256').update(s).digest('hex');
  const lines = (s, a, b) => s.split('\n').slice(a - 1, b).join('\n');
  assert.equal(sha(read('cinema.js')), '63f7810cf5e138b10416f66bd1f8c811d43ec00240acbbbfcbe9d81f6ca83f4e');
  assert.equal(sha(read('webroom.js')), 'a1738c00b30bb884d6febb031011a150d4acd58a5bc3a0f790d820f6ada54283');
  assert.equal(sha(lines(read('home.js'), 1, 333)), 'ea5016ca8852a347e34e5af333433d550a87dc60dd5deec82c7b663e920a973a');
  assert.equal(sha(lines(read('saves.js'), 37, 54)), 'f250b1aa9ac7e63eece6262dcd68e2ee1a812ec16fa06a010dae95f85c03cd94');
  assert.equal(sha(lines(read('saves.js'), 214, 248)), '266fd1b838749acdb11350831af452f511472a2cfdf2cbd5e83edf01380bfc9f');
});

test('privacy: new and changed code has no real IPs, home paths, personal domains or secrets', () => {
  const files = ['photo-depth.js', 'gallery.js', 'memories.js', 'room.js', 'photo-sync.js', 'backup.js', 'album-library.js'].map(read);
  files.push(readFileSync(new URL('./make-3d-photo.py', import.meta.url), 'utf8'), readFileSync(new URL(import.meta.url), 'utf8'));
  for (const text of files) {
    assert.doesNotMatch(text, /\/(?:Users|home)\/(?!example\/)[A-Za-z0-9_-]+\//, 'local home path');
    for (const ip of text.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g) || []) assert.ok(['127.0.0.1', '0.0.0.0'].includes(ip), 'IPv4 ' + ip);
    assert.doesNotMatch(text, /(?:api[_-]?key|secret[_-]?key|BEGIN (?:RSA|OPENSSH) PRIVATE KEY|ghp_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9]{20,})/i);
  }
});

// ------------------------------------------------------------------ converter
test('make-3d-photo.py: compiles, names match detectName, --from-rgba needs only Pillow', () => {
  const py = readFileSync(new URL('./make-3d-photo.py', import.meta.url), 'utf8');
  const D = bare().housePhotoDepth;
  assert.match(py, /depth-anything\/Depth-Anything-V2-Small-hf/);
  assert.match(py, /--from-rgba/);
  assert.match(py, /--rgba/);
  assert.match(py, /mps/);
  for (const name of ['beach_3d_tb.jpg', 'beach_3d_lr.jpg', 'beach.rgbd.png']) assert.ok(D.detectName(name), name);
  assert.match(py, /_3d_tb\.jpg/);
  assert.match(py, /_3d_lr\.jpg/);
  assert.match(py, /\.rgbd\.png/);
  const check = spawnSync('python3', ['-m', 'py_compile', new URL('./make-3d-photo.py', import.meta.url).pathname], { encoding: 'utf8' });
  if (check.error) return;                         // no python3 here: the CLI is optional
  assert.equal(check.status, 0, check.stderr);
});

// ------------------------------------------------------------------ real WebGL 1 (headless Chrome)
function png(w, h, pixel) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = buf => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, 'ascii');
    data.copy(out, 8);
    out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc(h * (1 + w * 4));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) Buffer.from(pixel(x, y)).copy(raw, y * (1 + w * 4) + 1 + x * 4);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const chrome = process.env.CHROME || ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'].find(existsSync);
test('real WebGL 1: compiles, parallax moves the right way, flat path has no seam, RGBA unpack keeps alpha=0 colour', { skip: !chrome && 'no Chrome' }, async () => {
  const temp = mkdtempSync(join(tmpdir(), 'house-day7-'));
  const rgbaPng = png(8, 4, (x, y) => [200, 100, 50, x * 32]).toString('base64');
  const flatPng = png(8, 4, () => [10, 20, 30, 255]).toString('base64');
  try {
    writeFileSync(join(temp, 'depth.html'), `<!doctype html><meta charset="utf-8"><canvas width="96" height="96"></canvas>
<script>${SRC}</script><script>
window.__done = (async () => {
try {
  const D = housePhotoDepth;
  const gl = document.querySelector('canvas').getContext('webgl', { antialias: false });
  if (!gl) throw Error('WebGL 1 unavailable');
  const errs = []; console.warn = (...a) => errs.push(a.join(' '));
  // room.js QUAD layout: pos, normal, uv (v = 0 at the top).
  const A = 0.5, c = [[-A,-A,0],[A,-A,0],[A,A,0],[-A,A,0]], uv = [[0,1],[1,1],[1,0],[0,0]], data = [];
  for (const i of [0,1,2,0,2,3]) data.push(...c[i], 0,0,1, ...uv[i]);
  const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
  const quad = { buf, count: 6 };
  // Packed 'tb' texture 64 x 128: colour R = u, G = v, B = 60; depth half = one grey.
  const texOf = grey => {
    const W = 64, H = 128, px = new Uint8Array(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      if (y < 64) { px[i] = Math.round((x + 0.5) / W * 255); px[i+1] = Math.round((y + 0.5) / 64 * 255); px[i+2] = 60; }
      else { px[i] = px[i+1] = px[i+2] = grey; }
      px[i+3] = 255;
    }
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, px);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    return t;
  };
  const I = new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
  const render = (tex, eye, scale) => {
    gl.clearColor(0,0,0,1); gl.clear(gl.COLOR_BUFFER_BIT);
    D.beginBatch();
    D.queueFrame({ tex, texW: 64, texH: 128, depth: 'tb', x: 0, y: 0, z: 0, w: 2, h: 2, eye, viewProj: I, glow: 1 });
    const r = D.flushBatch(gl, quad, { scale });
    if (r.drawn !== 1) throw Error('not drawn: ' + errs.join(' '));
    const px = new Uint8Array(96 * 96 * 4); gl.readPixels(0, 0, 96, 96, gl.RGBA, gl.UNSIGNED_BYTE, px);
    if (gl.getError() !== gl.NO_ERROR) throw Error('GL error');
    return px;
  };
  const centre = px => { const i = (48 * 96 + 48) * 4; return [px[i], px[i+1], px[i+2]]; };
  const far = texOf(0), near = texOf(255);
  const flat = render(far, { x: 0, y: 0, z: 2 }, 0);
  for (let i = 0; i < flat.length; i += 4) if (Math.abs(flat[i+2] - 60) > 2) throw Error('flat path shows the depth half / seam at ' + i / 4);
  const [r0] = centre(flat);
  // Parallax baselines come from a centred eye (the recess shadow darkens the far wall a little).
  const [r1, g1] = centre(render(far, { x: 0, y: 0, z: 2 }, 0.2));
  const right = centre(render(far, { x: 1, y: 0, z: 2 }, 0.2));
  const up = centre(render(far, { x: 0, y: 1, z: 2 }, 0.2));
  if (!(right[0] < r1 - 8)) throw Error('eye to the right must reveal what lies to the left: ' + right[0] + ' vs ' + r1);
  if (!(up[1] > g1 + 8)) throw Error('eye above must reveal what lies lower down: ' + up[1] + ' vs ' + g1);
  const glass = centre(render(near, { x: 1, y: 0, z: 2 }, 0.2));
  if (Math.abs(glass[0] - r0) > 3) throw Error('white depth sits on the glass and must not move');
  // Seen from the right, the far (left) inner wall of the shadow box shows: dark matte, never a smear.
  const steep = render(far, { x: 2.4, y: 0, z: 1.2 }, 0.2);
  const edge = (48 * 96 + 2) * 4;
  if (!(steep[edge] < 60 && steep[edge+2] < 40)) throw Error('no shadow-box wall at a steep angle: ' + [...steep.slice(edge, edge + 3)]);
  // RGBA depth PNG: colour of alpha = 0 pixels survives; depth is the (blurred) alpha.
  const blob = await (await fetch('data:image/png;base64,${rgbaPng}')).blob();
  const out = await D.unpackRgbaToRgbd(blob, 2048);
  if (out.depth !== 'tb' || out.canvas.width !== 8 || out.canvas.height !== 8) throw Error('packed size ' + out.canvas.width + 'x' + out.canvas.height);
  const img = out.canvas.getContext('2d').getImageData(0, 0, 8, 8).data;
  if (img[0] !== 200 || img[1] !== 100 || img[2] !== 50) throw Error('alpha=0 colour lost: ' + [...img.slice(0, 3)]);
  const dRow = [...Array(8)].map((_, x) => img[(4 * 8 + x) * 4]);
  for (let x = 1; x < 8; x++) if (dRow[x] < dRow[x-1]) throw Error('depth not increasing: ' + dRow);
  if (dRow[0] > 20 || dRow[7] < 180) throw Error('depth range: ' + dRow);
  // An RGBA name whose alpha carries no depth is refused (it hangs as an ordinary photo).
  let refused = false;
  try { await D.unpackRgbaToRgbd(await (await fetch('data:image/png;base64,${flatPng}')).blob()); } catch (e) { refused = /no_depth/.test(e.message); }
  if (!refused) throw Error('constant alpha accepted as depth');
  // The demo photo: packed tb, colour half on top, grey depth below; the crop is the colour half.
  const demo = await D.makeDemoPhoto();
  const bmp = await createImageBitmap(demo.blob);
  if (demo.depth !== 'tb' || bmp.width !== 1600 || bmp.height !== 2016) throw Error('demo size ' + bmp.width + 'x' + bmp.height);
  const crop = D.cropRgbCanvas(bmp, 'tb');
  if (crop.width !== 1600 || crop.height !== 1008) throw Error('crop size');
  const probe = document.createElement('canvas'); probe.width = 1600; probe.height = 2016;
  const pc = probe.getContext('2d'); pc.drawImage(bmp, 0, 0);
  const lower = pc.getImageData(0, 1100, 1600, 900).data;
  let grey = 0, n = 0; for (let i = 0; i < lower.length; i += 4 * 97) { n++; if (Math.abs(lower[i] - lower[i+1]) < 12 && Math.abs(lower[i+1] - lower[i+2]) < 12) grey++; }
  if (grey / n < 0.95) throw Error('depth half is not grey');
  const upper = pc.getImageData(0, 0, 1600, 1000).data;
  let coloured = 0, m = 0; for (let i = 0; i < upper.length; i += 4 * 97) { m++; if (Math.abs(upper[i] - upper[i+2]) > 30) coloured++; }
  if (coloured / m < 0.3) throw Error('colour half is not colourful');
  const thumb = await createImageBitmap(demo.thumb);
  if (thumb.height !== 1024) throw Error('thumb size ' + thumb.width + 'x' + thumb.height);
  const rgb = await createImageBitmap(await D.rgbBlob(demo.blob, 'tb'));
  if (rgb.width !== 1600 || rgb.height !== 1008) throw Error('rgbBlob size');
  return 'WEBGL PASS';
} catch (error) { return 'WEBGL FAIL ' + error.message; }
})();
</script>`);
    assert.equal(await inChrome(temp, pathToFileURL(join(temp, 'depth.html')).href, 'window.__done'), 'WEBGL PASS');
  } finally {
    // Chrome may still be flushing its profile right after SIGKILL: retry the cleanup.
    rmSync(temp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  }
});

// Open one page in headless Chrome (real WebGL 1 via SwiftShader) and await an expression.
// Image decoding is asynchronous, so the page is driven over the DevTools protocol on the
// loopback interface instead of --dump-dom.
async function inChrome(temp, url, expression) {
  const args = ['--headless=new', '--remote-debugging-port=0', '--no-first-run', '--disable-background-networking',
    '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--user-data-dir=' + join(temp, 'profile'), 'about:blank'];
  if (process.platform === 'linux' && process.getuid?.() === 0) args.push('--no-sandbox');
  const proc = spawn(chrome, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  let ws;
  try {
    const endpoint = await new Promise((ok, fail) => {
      let err = '';
      const timer = setTimeout(() => fail(new Error('Chrome did not start: ' + err)), 20000);
      proc.stderr.on('data', c => { err += c; const m = err.match(/DevTools listening on (ws:\/\/\S+)/); if (m) { clearTimeout(timer); ok(m[1]); } });
    });
    ws = new WebSocket(endpoint);
    await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail; });
    let id = 0;
    const pending = new Map();
    ws.onmessage = ev => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && pending.has(msg.id)) { const { ok, fail } = pending.get(msg.id); pending.delete(msg.id); msg.error ? fail(new Error(msg.error.message)) : ok(msg.result); }
    };
    const send = (method, params = {}, sessionId) => new Promise((ok, fail) => {
      const n = ++id;
      pending.set(n, { ok, fail });
      ws.send(JSON.stringify(sessionId ? { id: n, method, params, sessionId } : { id: n, method, params }));
    });
    const { targetId } = await send('Target.createTarget', { url });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const evaluate = async expr => {
      const res = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, sessionId);
      if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
      return res.result?.value;
    };
    const end = Date.now() + 20000;
    while (!(await evaluate(`typeof ${expression} !== 'undefined'`))) {
      if (Date.now() > end) throw new Error('page did not load');
      await tick(100);
    }
    return await Promise.race([evaluate(expression), tick(60000).then(() => 'timed out')]);
  } finally {
    try { ws?.close(); } catch {}
    proc.kill('SIGKILL');
  }
}
