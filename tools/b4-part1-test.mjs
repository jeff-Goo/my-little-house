import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';

const read = name => readFileSync(new URL('../arcade/' + name + '.js', import.meta.url), 'utf8');
const roomSource = read('room');
const skySource = read('sky');
const test = (name, fn) => { fn(); console.log('  ✓ ' + name); };
const near = (a, b, eps = 2e-6) => assert.ok(Math.abs(a - b) < eps, a + ' vs ' + b);
const item = (extra = {}) => ({ x: 0, y: 0, z: 0, w: 4, h: 2, d: 3, color: '#b17455', ...extra });

function loadRenderer() {
  const uploads = [], draws = [], pointers = [];
  let buffer, color, glow, model;
  const gl = {
    createProgram: () => ({}), createShader: () => ({}), shaderSource() {}, compileShader() {},
    getShaderParameter: () => true, attachShader() {}, linkProgram() {}, useProgram() {},
    getUniformLocation: (_, name) => name,
    getAttribLocation: (_, name) => ['pos', 'normal', 'uv'].indexOf(name),
    enableVertexAttribArray() {},
    createBuffer: () => ({}), bindBuffer: (_, buf) => { buffer = buf; },
    bufferData: (_, data) => uploads.push({ buffer, data }),
    vertexAttribPointer: (...args) => pointers.push({ buffer, args }),
    uniformMatrix4fv: (_, transpose, m) => { model = m; },
    uniform3fv: (_, tint) => { color = tint; },
    uniform1f: (name, value) => { if (name === 'glow') glow = value; },
    drawArrays: (_, first, count) => draws.push({ buffer: pointers.at(-1).buffer, first, count, color, glow, model }),
  };
  const env = vm.createContext({ document: { getElementById: () => ({ getContext: () => gl }) }, window: {} });
  // Load the actual renderer up to its DOM/gameplay code, exercising GL without browser APIs.
  vm.runInContext(roomSource.slice(0, roomSource.indexOf('function paint(')), env);
  return { gl, env, uploads, draws, pointers, perf: env.window.__perf };
}

test('one upload and ten contiguous draws for 120 boxes plus two roofs', () => {
  const { env, uploads, draws, pointers, perf } = loadRenderer();
  const items = Array.from({ length: 120 }, (_, i) => item({ x: i % 12, z: i, color: [(i % 10) / 10, 0.4, 0.6] }));
  items.push(item({ type: 'roof', color: [0, 0.4, 0.6] }), item({ type: 'gable', color: [0.1, 0.4, 0.6] }));
  const before = uploads.length;
  const batch = env.createStaticBatch(items);
  assert.equal(uploads.length, before + 1);
  assert.equal(batch.count, 120 * 36 + 2 * 24);
  env.perfBegin();
  assert.equal(env.drawBatch(batch, undefined, 0, { group: 'town' }), 10);
  env.perfEnd(0);
  assert.equal(draws.length, 10);
  assert.equal(pointers.length, 3, 'all ranges reuse the same attribute pointers');
  assert.equal(uploads.length, before + 1);
  let first = 0;
  for (const [i, draw] of draws.entries()) {
    assert.equal(draw.buffer, uploads.at(-1).buffer);
    assert.equal(draw.first, first);
    assert.equal(draw.count, 12 * 36 + (i < 2 ? 24 : 0));
    assert.deepEqual(Array.from(draw.color), [i / 10, 0.4, 0.6]);
    first += draw.count;
  }
  assert.equal(first, batch.count);
  assert.deepEqual({ ...perf.groups.town }, { draws: 10, tris: first / 3 });
  assert.equal(perf.phases.scene.draws, 10);
  env.drawBatch(batch);
  assert.equal(uploads.length, before + 1);
  vm.runInContext('box(0, 0, 0, 1, 1, 1, "#ffffff")', env);
  assert.equal(draws.at(-1).buffer, uploads[0].buffer);
});

test('both shapes bake XYZ rotations, scale and unit outward normals', () => {
  const { env, uploads } = loadRenderer();
  const origin = [8, -3, 26];
  const [rx, ry, rz] = [0.47, -0.61, 0.29];
  const sub = (a, b) => a.map((v, i) => v - b[i]);
  const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);
  const rotate = (p, i, j, angle) => {
    const out = p.slice(), c = Math.cos(angle), s = Math.sin(angle);
    out[i] = p[i] * c - p[j] * s;
    out[j] = p[i] * s + p[j] * c;
    return out;
  };
  for (const type of ['box', 'roof']) {
    env.createStaticBatch([item({ type, x: origin[0], y: origin[1], z: origin[2], rx, ry, rz })]);
    const { data } = uploads.at(-1);
    const vertex = offset => Array.from(data.slice(offset, offset + 3));
    const expected = rotate(rotate(rotate([-2, -1, 1.5], 1, 2, rx), 2, 0, ry), 0, 1, rz);
    vertex(0).forEach((v, i) => near(v, origin[i] + expected[i]));
    for (let i = 0; i < data.length; i += 24) {
      const a = vertex(i), b = vertex(i + 8), c = vertex(i + 16), n = vertex(i + 3);
      const u = sub(b, a), v = sub(c, a);
      const cross = [u[1]*v[2] - u[2]*v[1], u[2]*v[0] - u[0]*v[2], u[0]*v[1] - u[1]*v[0]];
      near(Math.hypot(...n), 1);
      near(dot(n, u), 0); near(dot(n, v), 0);
      assert.ok(dot(cross, n) > 0, 'triangle winding agrees with its normal');
      assert.ok(dot(sub(a, origin), n) > 0, 'normal faces away from the shape interior');
      assert.deepEqual(n, vertex(i + 11));
      assert.deepEqual(n, vertex(i + 19));
    }
  }
});

test('bare fake GL, material glow, model, and empty batches', () => {
  const { env, gl, uploads, draws } = loadRenderer();
  assert.equal(env.createStaticBatch([]), null);
  assert.equal(env.drawBatch(null), 0);
  const before = uploads.length;
  assert.throws(() => env.createStaticBatch([item(), item({ w: 0 })]), /Invalid static batch item/);
  assert.equal(uploads.length, before);
  const batch = env.createStaticBatch([item(), item({ glow: 0.5 })]);
  gl.createBuffer = () => null;
  assert.equal(env.createStaticBatch([item()]), null);
  const model = vm.runInContext('translate(3, 5, 7)', env);
  assert.equal(env.drawBatch(batch, model, 0.25), 2);
  assert.deepEqual(draws.map(d => d.glow), [0.25, 0.625]);
  assert.ok(draws.every(d => d.model === model));
  delete gl.drawArrays;
  assert.equal(env.drawBatch(batch), 0);
  delete gl.bufferData;
  assert.equal(env.createStaticBatch([item()]), null);
});

test('sky fields wrap at midnight and the ES 1.00 shader contains each sky layer', () => {
  const sky = vm.runInNewContext(skySource + '\nhouseSky');
  const midnight = sky.skyState(0);
  assert.deepEqual(midnight, sky.skyState(24));
  for (const h of [23.99999, 0.00001]) {
    const state = sky.skyState(h);
    for (const [key, value] of Object.entries(midnight)) {
      if (Array.isArray(value)) value.forEach((v, i) => near(v, state[key][i], 1e-5));
      else if (typeof value === 'number' && !['hour', 't'].includes(key)) near(value, state[key], 1e-5);
    }
  }
  const { vertex, fragment } = sky.shaderSource;
  assert.doesNotMatch(vertex + fragment, /\b(?:inverse|transpose|determinant)\s*\(|#version\s+300/);
  const edges = [...fragment.matchAll(/smoothstep\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*,/g)];
  assert.equal(edges.length, [...fragment.matchAll(/\bsmoothstep\(/g)].length);
  for (const [, low, high] of edges) assert.ok(Number(low) < Number(high));
  for (const layer of ['farRidge', 'midRidge', 'nearRidge', 'treeline', 'cloudMask', 'smallStars', 'brightStars', 'crescent']) {
    assert.match(fragment, new RegExp('\\b' + layer + '\\b'));
  }
});

for (const [file, count] of [['b0a-test', 27], ['b1a-test', 30]]) {
  test(file + ' passes all ' + count + ' checks', () => {
    const run = spawnSync(process.execPath, [fileURLToPath(new URL(file + '.mjs', import.meta.url))], { encoding: 'utf8' });
    assert.ifError(run.error);
    assert.equal(run.status, 0, run.stdout + run.stderr);
    assert.match(run.stdout, new RegExp(file + ': ' + count + ' passed'));
  });
}

test('real WebGL 1 compiles and draws the sky from disk', () => {
  const chrome = process.env.CHROME || [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome',
  ].find(existsSync);
  assert.ok(chrome, 'Set CHROME to a Chrome or Chromium executable for the WebGL compile check');
  const temp = mkdtempSync(join(tmpdir(), 'house-b4-'));
  const html = join(temp, 'sky-test.html');
  try {
    writeFileSync(html, `<!doctype html><meta charset="utf-8"><canvas width="96" height="96"></canvas><pre id="result">pending</pre>
<script>${skySource}</script><script>
const result = document.getElementById('result');
try {
  const gl = document.querySelector('canvas').getContext('webgl', { antialias: false });
  if (!gl) throw Error('WebGL 1 unavailable');
  const shaderErrors = [];
  console.warn = (...args) => shaderErrors.push(args.join(' '));
  const cam = { cameraRotation: new Float32Array([-1,0,0, 0,1,0, 0,0,-1]), tanHalfFov: 0.6, aspect: 1 };
  const render = (hour, time, reduced) => {
    if (!houseSky.draw(gl, cam, { hour, time, reduced })) throw Error(shaderErrors.join(' ') || 'Sky link failed');
    const pixels = new Uint8Array(96 * 96 * 4);
    gl.readPixels(0, 0, 96, 96, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    if (gl.getError() !== gl.NO_ERROR || pixels[3] !== 255) throw Error('Sky framebuffer draw failed');
    return pixels;
  };
  const day = render(12, 0, true), night = render(0, 0, true);
  if (!day.some((v, i) => v !== night[i])) throw Error('Time of day does not change the sky');
  const still = render(12, 120, true), drift = render(12, 120, false);
  if (day.some((v, i) => v !== still[i])) throw Error('Reduced motion changes the sky');
  if (!day.some((v, i) => v !== drift[i])) throw Error('Clouds do not drift');
  const before = render(23.99999, 0, true);
  if (before.some((v, i) => Math.abs(v - night[i]) > 1)) throw Error('Visible jump at midnight');
  result.textContent = 'WEBGL PASS';
} catch (error) {
  result.textContent = 'WEBGL FAIL ' + error.message;
}
</script>`);
    const args = ['--headless=new', '--no-first-run', '--disable-background-networking',
      '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--dump-dom', '--user-data-dir=' + join(temp, 'profile')];
    if (process.platform === 'linux' && process.getuid?.() === 0) args.push('--no-sandbox');
    const run = spawnSync(chrome, [...args, pathToFileURL(html).href], { encoding: 'utf8', timeout: 30000 });
    assert.ifError(run.error);
    assert.equal(run.status, 0, 'Chrome exited with ' + (run.signal || run.status) + '\n' + run.stderr);
    const result = run.stdout.match(/<pre id="result">([^<]*)<\/pre>/)?.[1];
    assert.equal(result, 'WEBGL PASS', result || run.stderr);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

console.log('b4-part1-test: 7 passed');
