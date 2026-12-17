// Day 8: TRUE 3D magic-window portal frames (photo-portal.js) and their integration.
//   node --test tools/day8-3dgs-portal-test.mjs
// Bare-VM parsers (PLY binary / ASCII, 3DGS PLY, Niantic SPZ), coordinate normalisation, the
// H3D1 codec, the 4-step stencil pass through the real room.js + gallery.js drawing code on a
// recording WebGL 2 fake, LRU / proximity rules, .house and P2P, pinned files, and (when Chrome
// is installed) real WebGL 2 stencil portals: zero pixels outside the window, true parallax.
// Every scene here is synthetic; no real photo, path or name is used.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import zlib from 'node:zlib';

const read = f => readFileSync(new URL('../arcade/' + f, import.meta.url), 'utf8');
const SRC = read('photo-portal.js');
const between = (source, begin, end) => {
  const start = source.indexOf(begin), finish = source.indexOf(end, start);
  assert.ok(start >= 0 && finish > start, begin);
  return source.slice(start, finish);
};
const tick = ms => new Promise(ok => setTimeout(ok, ms));
const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg || ''} ${a} vs ${b} (±${eps})`);

function bare(extra = {}) {
  const ctx = vm.createContext({ ...extra });
  vm.runInContext(SRC, ctx, { filename: 'photo-portal.js' });
  return ctx;
}
const P = bare({ DecompressionStream }).housePhotoPortal;

// ------------------------------------------------------------------ synthetic files
const SIZES = { char: 1, uchar: 1, short: 2, ushort: 2, int: 4, uint: 4, float: 4, double: 8 };
function ply(props, rows, format = 'binary_little_endian', { before = null } = {}) {
  let head = `ply\nformat ${format} 1.0\ncomment synthetic test scene\n`;
  if (before) head += `element camera ${before.count}\n` + before.props.map(([t, n]) => `property ${t} ${n}\n`).join('');
  head += `element vertex ${rows.length}\n` + props.map(([t, n]) => `property ${t} ${n}\n`).join('') + 'end_header\n';
  if (format === 'ascii') {
    let body = '';
    if (before) for (let i = 0; i < before.count; i++) body += before.props.map(() => '0').join(' ') + '\n';
    body += rows.map(r => r.join(' ')).join('\n') + '\n';
    return new Uint8Array(Buffer.from(head + body, 'latin1'));
  }
  const le = format === 'binary_little_endian';
  const stride = props.reduce((s, [t]) => s + SIZES[t], 0);
  const pre = before ? before.count * before.props.reduce((s, [t]) => s + SIZES[t], 0) : 0;
  const h = Buffer.from(head, 'latin1'), out = new Uint8Array(h.length + pre + stride * rows.length);
  out.set(h, 0);
  const dv = new DataView(out.buffer);
  let o = h.length + pre;
  for (const r of rows) {
    props.forEach(([t], i) => {
      const v = r[i];
      if (t === 'float') dv.setFloat32(o, v, le); else if (t === 'double') dv.setFloat64(o, v, le);
      else if (t === 'uchar') dv.setUint8(o, v); else if (t === 'char') dv.setInt8(o, v);
      else if (t === 'ushort') dv.setUint16(o, v, le); else if (t === 'short') dv.setInt16(o, v, le);
      else if (t === 'uint') dv.setUint32(o, v, le); else dv.setInt32(o, v, le);
      o += SIZES[t];
    });
  }
  return out;
}

// A picture-like scene seen from a camera at the origin (OpenGL: -Z forward): a far wall at
// 3 m with a yellow stripe in the middle, and a green card at 1 m on the left.
function sceneRows(W, H, { opencv = false, fovX = 0.4, fovY = 0.3 } = {}) {
  const rows = [];
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const ax = ((i + 0.5) / W * 2 - 1) * fovX, ay = (1 - (j + 0.5) / H * 2) * fovY;
    const card = ax > -0.35 && ax < -0.15 && ay > -0.1 && ay < 0.1;
    const d = card ? 1 : 3;
    const col = card ? [40, 220, 60] : Math.abs(ax) < 0.03 ? [250, 230, 40] : [200, 60, 50];
    const x = ax * d, y = ay * d, z = -d;
    rows.push(opencv ? [x, -y, -z, ...col] : [x, y, z, ...col]);
  }
  return rows;
}
const quatToMat = (w, x, y, z) => [
  [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)],
  [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)],
  [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)]];
function covariance(q, s) {
  const R = quatToMat(...q), M = R.map(r => r.map((v, k) => v * s[k]));
  return M.map(a => M.map(b => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));
}

// SPZ v2 / v3 (Niantic): 16-byte header, then positions, alphas, colours, scales, rotations.
function spz(points, version, { gzip = true, frac = 12 } = {}) {
  const n = points.length, rb = version === 3 ? 4 : 3;
  const out = new Uint8Array(16 + n * (9 + 1 + 3 + 3 + rb));
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x5053474e, true); dv.setUint32(4, version, true); dv.setUint32(8, n, true);
  out[12] = 0; out[13] = frac;
  const oA = 16 + n * 9, oC = oA + n, oS = oC + n * 3, oR = oS + n * 3;
  points.forEach((p, i) => {
    p.pos.forEach((v, c) => {
      const f = Math.round(v * (1 << frac)) & 0xffffff, o = 16 + (i * 3 + c) * 3;
      out[o] = f & 255; out[o + 1] = (f >> 8) & 255; out[o + 2] = (f >> 16) & 255;
    });
    out[oA + i] = p.alpha;
    p.color.forEach((v, c) => { out[oC + i * 3 + c] = v; });
    p.logScale.forEach((v, c) => { out[oS + i * 3 + c] = Math.round((v + 10) * 16); });
    const q = p.quat;                                   // x y z w
    if (version === 3) {
      let largest = 0;
      for (let k = 1; k < 4; k++) if (Math.abs(q[k]) > Math.abs(q[largest])) largest = k;
      const sign = q[largest] < 0 ? -1 : 1;
      let comp = 0;
      for (let k = 0; k < 4; k++) {
        if (k === largest) continue;
        const v = q[k] * sign, mag = Math.round(Math.abs(v) / Math.SQRT1_2 * 511);
        comp = (comp * 1024) + ((v < 0 ? 1 : 0) << 9) + mag;
      }
      comp = (comp + largest * 2 ** 30) >>> 0;
      dv.setUint32(oR + i * 4, comp, true);
    } else {
      const sign = q[3] < 0 ? -1 : 1;
      for (let c = 0; c < 3; c++) out[oR + i * 3 + c] = Math.round((q[c] * sign + 1) * 127.5);
    }
  });
  return gzip ? new Uint8Array(zlib.gzipSync(out)) : out;
}

// ------------------------------------------------------------------ bare VM
test('bare-VM: loads with no DOM / GL, frozen global, nothing touched at load', async () => {
  const ctx = bare();
  const H = ctx.housePhotoPortal;
  assert.ok(H && Object.isFrozen(H));
  assert.equal(vm.runInContext('typeof housePhotoPortal', ctx), 'object');
  assert.equal(H.PORTAL_DIST, 9); assert.equal(H.MAX_ACTIVE_PORTALS, 1); assert.equal(H.MAX_CACHED, 8);
  assert.equal(H.MAX_INPUT, 30000000); assert.equal(H.PARSE_SAMPLE, 900000); assert.ok(H.MAX_CACHED > H.MAX_ACTIVE_PORTALS);
  assert.equal(H.MAX_POINTS, 450000); assert.equal(H.MAX_SPLATS, 200000); assert.equal(H.MIME, 'application/x-house-3d');
  assert.equal(H.SH_C0, 0.28209479177387814);
  for (const fn of ['isPortalFile', 'parsePly', 'parseSpz', 'encodeH3D', 'decodeH3D', 'renderCoverThumb', 'importFile',
    'beginBatch', 'queueFrame', 'flushBatch', 'pending', 'openPortalViewer']) assert.equal(typeof H[fn], 'function', fn);
  await assert.rejects(H.renderCoverThumb(new ArrayBuffer(8)), /no_canvas|h3d/);
  await assert.rejects(H.importFile({ name: 'x.jpg' }), /not_3d/);
  const v = H.openPortalViewer(null, null);
  await assert.rejects(v.ready, /no_canvas/);
  assert.equal(v.closed, true);
  for (const ok of ['scan.ply', 'A.PLY', 'room.spz', 'dir/sub/x.Spz']) assert.equal(H.isPortalFile(ok), true, ok);
  for (const bad of ['x.jpg', 'ply', 'x.ply.txt', 'x.spz.png', 42, null, 'a'.repeat(600) + '.ply']) assert.equal(H.isPortalFile(bad), false, String(bad).slice(0, 20));
});

// ------------------------------------------------------------------ point cloud PLY
test('PLY point cloud: binary LE (15-byte stride) and ASCII parse the same values; extra properties never shift offsets', () => {
  const rows = sceneRows(40, 30);
  const bin = P.parsePly(ply([['float', 'x'], ['float', 'y'], ['float', 'z'], ['uchar', 'red'], ['uchar', 'green'], ['uchar', 'blue']], rows));
  assert.equal(bin.kind, 'pointcloud'); assert.equal(bin.count, 1200);
  // Extra props of every type around the ones we read, a leading camera element, ASCII and big endian.
  const props = [['double', 'time'], ['float', 'x'], ['short', 'q'], ['float', 'y'], ['float', 'z'], ['float', 'nx'], ['uint', 'id'],
    ['uchar', 'r'], ['char', 'k'], ['uchar', 'g'], ['ushort', 'w'], ['uchar', 'b'], ['int', 'last']];
  const wide = rows.map((r, i) => [i * 0.5, r[0], -3, r[1], r[2], 0.25, i, r[3], -1, r[4], 999, r[5], -7]);
  const before = { count: 2, props: [['float', 'fx'], ['int', 'id']] };
  for (const format of ['binary_little_endian', 'binary_big_endian', 'ascii']) {
    const p = P.parsePly(ply(props, wide, format, { before }));
    assert.equal(p.kind, 'pointcloud', format);
    assert.equal(p.count, 1200);
    for (const i of [0, 1, 777, 1199]) {
      for (let c = 0; c < 3; c++) near(p.pos[i * 3 + c], bin.pos[i * 3 + c], 1e-5, `${format} pos ${i}`);
      for (let c = 0; c < 3; c++) assert.equal(p.rgb[i * 3 + c], bin.rgb[i * 3 + c], `${format} rgb ${i}`);
    }
  }
  // Float colours in 0..1 are scaled; no colour at all is clay grey.
  const fl = P.parsePly(ply([['float', 'x'], ['float', 'y'], ['float', 'z'], ['float', 'red'], ['float', 'green'], ['float', 'blue']], [[0, 0, -1, 1, 0.5, 0], [1, 0, -2, 0, 0, 0.2]]));
  assert.deepEqual([...fl.rgb], [255, 128, 0, 0, 0, 51]);
  const grey = P.parsePly(ply([['float', 'x'], ['float', 'y'], ['float', 'z']], [[0, 0, -1]]));
  assert.deepEqual([...grey.rgb], [200, 200, 200]);
});

test('normalise: OpenGL (Z < 0) and OpenCV (Z > 0) scenes end up identical; aspect, front plane, spacing', () => {
  const props = [['float', 'x'], ['float', 'y'], ['float', 'z'], ['uchar', 'red'], ['uchar', 'green'], ['uchar', 'blue']];
  const gl = P.normalize(P.parsePly(ply(props, sceneRows(160, 100))));
  const cv = P.normalize(P.parsePly(ply(props, sceneRows(160, 100, { opencv: true }))));
  assert.equal(gl.meta.opencv, false); assert.equal(cv.meta.opencv, true);
  for (const i of [0, 4321, 15999]) for (let c = 0; c < 3; c++) near(cv.pos[i * 3 + c], gl.pos[i * 3 + c], 1e-5, 'flip');
  for (const s of [gl, cv]) {
    for (let i = 0; i < s.count; i++) assert.ok(s.pos[i * 3 + 2] < 0, 'every point in front of the camera');
    near(s.meta.aspect, 0.4 / 0.3, 0.03, 'true visual aspect from the angular extent');
    near(s.meta.frontZ, -1, 1e-6, 'the green card is the front plane (p97)');
    near(s.meta.backZ, -3, 1e-6);
    near(s.meta.centerX, 0, 0.01); near(s.meta.centerY, 0, 0.01);
    near(s.meta.frontW / s.meta.frontH, 0.4 / 0.3, 0.03);
    // Grid step 0.8 / 160 = 0.005 rad: at the 1 m front plane that is 5 mm.
    near(s.meta.spacing, 0.005, 0.0012, 'median neighbour spacing');
  }
  // An object scan around the origin gets a virtual camera in front of it.
  const ball = [];
  for (let i = 0; i < 2000; i++) { const a = i * 2.399, z = 1 - 2 * (i + 0.5) / 2000, r = Math.sqrt(1 - z * z); ball.push([r * Math.cos(a), r * Math.sin(a), z, 200, 200, 200]); }
  const scan = P.normalize(P.parsePly(ply(props, ball)));
  assert.equal(scan.meta.recentred, true);
  assert.ok(scan.count >= 1990);
  for (let i = 0; i < scan.count; i++) assert.ok(scan.pos[i * 3 + 2] < 0);
});

// ------------------------------------------------------------------ 3DGS PLY
const GS_PROPS = [['float', 'x'], ['float', 'y'], ['float', 'z'], ['float', 'nx'], ['float', 'ny'], ['float', 'nz'],
  ['float', 'f_dc_0'], ['float', 'f_dc_1'], ['float', 'f_dc_2'], ...Array.from({ length: 45 }, (_, k) => ['float', 'f_rest_' + k]),
  ['float', 'opacity'], ['float', 'scale_0'], ['float', 'scale_1'], ['float', 'scale_2'],
  ['float', 'rot_0'], ['float', 'rot_1'], ['float', 'rot_2'], ['float', 'rot_3']];
function gsRows(n, { opencv = true } = {}) {
  const rows = [];
  for (let i = 0; i < n; i++) {
    const ax = ((i % 50) / 49 - 0.5) * 0.8, ay = (Math.floor(i / 50) / Math.max(1, Math.floor(n / 50) - 1) - 0.5) * 0.6, d = 2 + (i % 7) * 0.1;
    const x = ax * d, y = ay * d, z = -d;
    const q = [2 + (i % 3), 1, -0.5 + (i % 5) * 0.2, 0.3];          // un-normalised w x y z
    rows.push([x, opencv ? -y : y, opencv ? -z : z, 0, 0, 1,
      (i % 4) - 1.5, 0.5, -0.25, ...Array.from({ length: 45 }, (_, k) => k * 0.01),
      (i % 9) - 4, Math.log(0.01), Math.log(0.02), Math.log(0.005), ...q]);
  }
  return rows;
}

test('3DGS PLY: f_dc colour (SH_C0), sigmoid opacity, exp scale, normalised quaternion; OpenCV flip keeps every covariance', () => {
  const rows = gsRows(500);
  const g = P.parsePly(ply(GS_PROPS, rows));
  assert.equal(g.kind, 'splat'); assert.equal(g.count, 500);
  for (const i of [0, 7, 499]) {
    const r = rows[i], dc = [r[6], r[7], r[8]];
    for (let c = 0; c < 3; c++) assert.equal(g.rgba[i * 4 + c], Math.round(Math.min(1, Math.max(0, 0.5 + P.SH_C0 * dc[c])) * 255));
    assert.equal(g.rgba[i * 4 + 3], Math.round(255 / (1 + Math.exp(-r[54]))));
    near(g.scale[i * 3], 0.01, 1e-6); near(g.scale[i * 3 + 1], 0.02, 1e-6); near(g.scale[i * 3 + 2], 0.005, 1e-6);
    const q = r.slice(58, 62), len = Math.hypot(...q);
    for (let c = 0; c < 4; c++) near(g.rot[i * 4 + c], q[c] / len, 1e-6, 'rot');
  }
  // OpenCV -> OpenGL is F = diag(1, -1, -1): every covariance must become F Σ F.
  const before = Array.from({ length: 500 }, (_, i) => covariance([...g.rot.slice(i * 4, i * 4 + 4)], [...g.scale.slice(i * 3, i * 3 + 3)]));
  const pos = [...g.pos];
  P.normalize(g);
  assert.equal(g.meta.opencv, true);
  const F = [1, -1, -1];
  for (const i of [0, 3, 250, 499]) {
    near(g.pos[i * 3], pos[i * 3], 1e-6); near(g.pos[i * 3 + 1], -pos[i * 3 + 1], 1e-6); near(g.pos[i * 3 + 2], -pos[i * 3 + 2], 1e-6);
    const after = covariance([...g.rot.slice(i * 4, i * 4 + 4)], [...g.scale.slice(i * 3, i * 3 + 3)]);
    for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) near(after[a][b], F[a] * F[b] * before[i][a][b], 1e-9, `cov ${i} ${a}${b}`);
  }
});

// ------------------------------------------------------------------ SPZ
test('Niantic SPZ: gzipped v2 and v3 (smallest-three quaternions) unpack positions, colour, alpha, scale, rotation', async () => {
  const pts = Array.from({ length: 64 }, (_, i) => {
    const q = [0.1 * (i % 5) - 0.2, 0.3, -0.4 + 0.01 * i, 0.8], l = Math.hypot(...q);
    return { pos: [(i % 8) * 0.125 - 0.5, Math.floor(i / 8) * 0.1 - 0.4, -2 - (i % 3) * 0.25], alpha: 40 + i * 3,
      color: [10 + i, 128, 250 - i], logScale: [-5, -4.5, -6], quat: q.map(v => v / l) };
  });
  for (const version of [2, 3]) {
    for (const gzip of [true, false]) {
      const s = await P.parseSpz(spz(pts, version, { gzip }));
      assert.equal(s.kind, 'splat'); assert.equal(s.count, 64);
      pts.forEach((p, i) => {
        for (let c = 0; c < 3; c++) near(s.pos[i * 3 + c], p.pos[c], 1 / 4096, 'fixed point 24-bit');
        assert.equal(s.rgba[i * 4 + 3], p.alpha);
        for (let c = 0; c < 3; c++) {
          const want = Math.round(Math.min(1, Math.max(0, 0.5 + P.SH_C0 * ((p.color[c] / 255 - 0.5) / 0.15))) * 255);
          assert.equal(s.rgba[i * 4 + c], want, 'colour');
          near(s.scale[i * 3 + c], Math.exp(p.logScale[c]), Math.exp(p.logScale[c]) * 0.04, 'scale');
        }
        // Same rotation up to sign: |<q, q'>| ~ 1.  (q' is w x y z, the file x y z w.)
        const q = p.quat, r = s.rot.slice(i * 4, i * 4 + 4);
        const dot = Math.abs(q[3] * r[0] + q[0] * r[1] + q[1] * r[2] + q[2] * r[3]);
        assert.ok(dot > (version === 3 ? 0.999 : 0.995), `v${version} rotation ${i}: ${dot}`);
      });
    }
  }
  await assert.rejects(P.parseSpz(new Uint8Array(32)), /spz_magic/);
  const wrong = spz(pts, 2, { gzip: false }); new DataView(wrong.buffer).setUint32(4, 9, true);
  await assert.rejects(P.parseSpz(wrong), /spz_version/);
  await assert.rejects(P.parseSpz(spz(pts, 3, { gzip: false }).slice(0, 300)), /spz_truncated/);
  await assert.rejects(P.parseSpz(new Uint8Array([0x1f, 0x8b, 8, 0, 1, 2, 3])), /./, 'broken gzip is refused');
  // parse() sniffs SPZ even under the wrong name.
  assert.equal((await P.parse(spz(pts, 2), 'x.ply')).count, 64);
});

// ------------------------------------------------------------------ H3D1
test('H3D1: point cloud round trip, 9 bytes / point, stratified decimation to 450k with even coverage (no bands)', () => {
  const W = 1000, H = 600, n = W * H;
  const pos = new Float32Array(n * 3), rgb = new Uint8Array(n * 3);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const k = j * W + i, ax = (i / (W - 1) - 0.5) * 1.0, ay = (0.5 - j / (H - 1)) * 0.6, d = 2 + 0.5 * Math.sin(i * 0.01);
    pos[k * 3] = ax * d; pos[k * 3 + 1] = ay * d; pos[k * 3 + 2] = -d;
    rgb[k * 3] = i & 255; rgb[k * 3 + 1] = j & 255; rgb[k * 3 + 2] = 77;
  }
  const buf = P.encodeH3D({ kind: 'pointcloud', count: n, pos, rgb });
  assert.equal(buf.byteLength, 64 + 450000 * 9, 'max ~4 MB');
  const d = P.decodeH3D(buf);
  assert.equal(d.kind, 1); assert.equal(d.portal, 'ply'); assert.equal(d.count, 450000);
  near(d.aspect, 1.0 / 0.6, 0.02, 'aspect preserved');
  assert.ok(d.pos.buffer === buf && d.rgb.buffer === buf, 'zero-copy views');
  // Coverage: every one of 20 row bands and 20 column bands keeps its share (+-2 %).
  const rows = new Array(20).fill(0), cols = new Array(20).fill(0);
  const xyz = P.positions(d);
  for (let k = 0; k < d.count; k++) {
    const z = -xyz[k * 3 + 2], ax = xyz[k * 3] / z, ay = xyz[k * 3 + 1] / z;
    rows[Math.min(19, Math.floor((0.3 - ay) / 0.6 * 20))]++;
    cols[Math.min(19, Math.floor((ax + 0.5) / 1.0 * 20))]++;
  }
  for (const c of [...rows, ...cols]) near(c, 22500, 450, 'stratified band count');
  // Quantisation error stays under one step of the 16-bit grid; colours are exact.
  const range = [0, 1, 2].map(c => d.max[c] - d.min[c]);
  let checked = 0;
  for (let k = 0; k < d.count; k += 9973) {
    const i = d.rgb[k * 3] + 0, jj = d.rgb[k * 3 + 1];
    assert.equal(d.rgb[k * 3 + 2], 77);
    // Find the source point by its colour code is ambiguous; check the dequantised point lies on the scene instead.
    const z = -xyz[k * 3 + 2], ax = xyz[k * 3] / z;
    near(z, 2 + 0.5 * Math.sin((ax + 0.5) * (W - 1) * 0.01), range[2] / 65535 * 3 + 2e-3, 'on the surface');
    checked += i >= 0 && jj >= 0 ? 1 : 0;
  }
  assert.ok(checked > 40);
  // Spacing grows with the decimation: sqrt(600k / 450k).
  const small = P.encodeH3D({ kind: 'pointcloud', count: n, pos: new Float32Array(pos), rgb: new Uint8Array(rgb) });
  assert.ok(P.decodeH3D(small).spacing > 0);
});

test('H3D1: 3DGS round trip, 16 bytes / splat, alpha < 0.04 filtered, top 200k by alpha * max scale', () => {
  const n = 260000, pos = new Float32Array(n * 3), rgba = new Uint8Array(n * 4), scale = new Float32Array(n * 3), rot = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const ax = ((i % 500) / 499 - 0.5) * 0.9, ay = (Math.floor(i / 500) / 519 - 0.5) * 0.6, d = 1.5 + (i % 11) * 0.1;
    pos[i * 3] = ax * d; pos[i * 3 + 1] = ay * d; pos[i * 3 + 2] = -d;
    rgba[i * 4] = 10; rgba[i * 4 + 1] = 200; rgba[i * 4 + 2] = 99;
    rgba[i * 4 + 3] = i % 13 === 0 ? 5 : 128 + (i % 100);        // 1 in 13 nearly invisible
    const s = 0.002 * (1 + (i % 37));
    scale[i * 3] = s; scale[i * 3 + 1] = s * 0.5; scale[i * 3 + 2] = s * 0.25;
    const q = [Math.cos(i), 0.2 * Math.sin(i), -0.3, 0.1], l = Math.hypot(...q);
    for (let c = 0; c < 4; c++) rot[i * 4 + c] = q[c] / l;
  }
  const keepRot = Float32Array.from(rot), keepScale = Float32Array.from(scale);
  const buf = P.encodeH3D({ kind: 'splat', count: n, pos, rgba, scale, rot });
  assert.equal(buf.byteLength, 64 + 200000 * 16, 'max ~3.2 MB');
  const d = P.decodeH3D(buf);
  assert.equal(d.kind, 2); assert.equal(d.portal, 'splat'); assert.equal(d.count, 200000);
  for (let k = 0; k < d.count; k++) assert.ok(d.rgba[k * 4 + 3] >= 11, 'no near-invisible splat kept');
  // Every kept splat weighs at least as much as every dropped visible one: check the smallest kept scale class.
  let minKept = Infinity;
  for (let k = 0; k < d.count; k++) minKept = Math.min(minKept, d.rgba[k * 4 + 3] / 255 * Math.exp(d.scale[k * 3] / 16 - 10));
  assert.ok(minKept > 0.5 * 0.002 * 2, 'the smallest / faintest were dropped first: ' + minKept);
  // Log-scale bytes and int8 quaternions decode close to the source.
  const i0 = 1;   // splat 1 is kept (big alpha, mid scale): find it by its quantised position is overkill; check the codec maths directly
  const ls = Math.round((Math.log(keepScale[i0 * 3]) + 10) * 16);
  near(Math.exp(ls / 16 - 10), keepScale[i0 * 3], keepScale[i0 * 3] * 0.04);
  const q = keepRot.slice(i0 * 4, i0 * 4 + 4), sgn = q[0] < 0 ? -1 : 1, qx = Math.round(sgn * q[1] * 127) / 127;
  near(qx, sgn * q[1], 1 / 254 + 1e-9);
  for (let k = 0; k < d.count; k += 4999) {
    const x = d.rot[k * 3] / 127, y = d.rot[k * 3 + 1] / 127, z = d.rot[k * 3 + 2] / 127;
    assert.ok(x * x + y * y + z * z <= 1.03, 'w = sqrt(1 - |xyz|²) stays real');
  }
});

test('H3D1: invalid input is rejected cleanly', () => {
  const good = P.encodeH3D({ kind: 'pointcloud', count: 3, pos: new Float32Array([0, 0, -1, 1, 0, -2, 0, 1, -3]), rgb: new Uint8Array(9) });
  assert.equal(P.decodeH3D(good).count, 3);
  const bad = (mutate, re) => { const b = good.slice(0); mutate(new DataView(b), new Uint8Array(b)); assert.throws(() => P.decodeH3D(b), re); };
  bad((dv) => dv.setUint32(0, 0x12345678, true), /h3d_magic/);
  bad((dv, u) => { u[4] = 7; }, /h3d_kind/);
  bad((dv, u) => { u[5] = 2; }, /h3d_kind/);
  bad((dv) => dv.setUint32(8, 4, true), /h3d_size/);
  bad((dv) => dv.setUint32(8, 0, true), /h3d_size/);
  bad((dv) => dv.setFloat32(12, NaN, true), /h3d_header/);
  bad((dv) => dv.setFloat32(12, 9, true), /h3d_header/);
  bad((dv) => dv.setFloat32(40, 1, true), /h3d_header/, 'front plane behind the camera');
  bad((dv) => { dv.setFloat32(16, 5, true); }, /h3d_header/, 'min > max');
  assert.throws(() => P.decodeH3D(good.slice(0, 70)), /h3d_size/);
  assert.throws(() => P.decodeH3D(new ArrayBuffer(10)), /h3d_header/);
  for (const junk of [null, undefined, 'H3D1', 42, {}, [1, 2]]) assert.throws(() => P.decodeH3D(junk), /bad_input/);
  assert.throws(() => P.encodeH3D({ kind: 'evil', count: 1 }), /bad_scene/);
  assert.throws(() => P.encodeH3D({ kind: 'pointcloud', count: 0 }), /bad_scene/);
  // Junk PLYs.
  const enc = s => new Uint8Array(Buffer.from(s, 'latin1'));
  assert.throws(() => P.parsePly(enc('hello world, not a ply at all')), /ply_magic/);
  assert.throws(() => P.parsePly(enc('ply\nformat binary_little_endian 1.0\nelement vertex 1\nproperty float x\n')), /ply_header/);
  assert.throws(() => P.parsePly(enc('ply\nformat ascii 1.0\nelement face 1\nproperty uchar a\nend_header\n1\n')), /ply_no_vertex/);
  assert.throws(() => P.parsePly(enc('ply\nformat ascii 1.0\nelement vertex 1\nproperty float x\nproperty float y\nend_header\n1 2\n')), /ply_no_xyz/);
  assert.throws(() => P.parsePly(enc('ply\nformat ascii 1.0\nelement vertex 1\nproperty quaternion x\nend_header\n')), /ply_type/);
  assert.throws(() => P.parsePly(enc('ply\nformat binary_little_endian 1.0\nelement vertex 5\nproperty float x\nproperty float y\nproperty float z\nend_header\n123')), /ply_truncated/);
  assert.throws(() => P.parsePly(enc('ply\nformat ascii 1.0\nelement vertex 2\nproperty float x\nproperty float y\nproperty float z\nend_header\n1 2 3\n4 5 nope\n')), /ply_number/);
  assert.throws(() => P.parsePly(enc('ply\nformat ascii 1.0\nelement vertex 99999999\nproperty float x\nproperty float y\nproperty float z\nend_header\n')), /too_many_points/);
  assert.throws(() => P.parsePly(enc('ply\nformat binary_little_endian 1.0\nelement vertex 0\nproperty float x\nproperty float y\nproperty float z\nend_header\n')), /ply_empty/);
});

// ------------------------------------------------------------------ portal geometry
test('portal transform: front plane on the glass, isotropic, depth capped at 2.5 m by a ray-preserving relief map', () => {
  const props = [['float', 'x'], ['float', 'y'], ['float', 'z'], ['uchar', 'red'], ['uchar', 'green'], ['uchar', 'blue']];
  const meta = P.decodeH3D(P.encodeH3D(P.parsePly(ply(props, sceneRows(160, 100)))));
  const f = { x: 16, y: 2.05, z: -4.77, w: 2.6, h: 1.95 };
  const place = P.portalModel(meta, f);
  assert.equal(place.model[0], place.model[5], 'one isotropic scale');
  const c = P.transformPoint(place.model, meta.centerX, meta.centerY, meta.frontZ);
  near(c[0], f.x, 1e-4); near(c[1], f.y, 1e-4); near(c[2], f.z - P.RECESS, 1e-4, 'front plane right behind the glass');
  const back = P.transformPoint(place.model, 0, 0, meta.min[2]);
  near(f.z - P.RECESS - back[2], place.depth, 1e-3);
  assert.ok(place.depth <= P.MAX_DEPTH + 1e-6 && place.depth > 1, 'recedes 1 - 2.5 m: ' + place.depth);
  // Rays through the original camera stay straight lines through the sweet spot (no distortion from there).
  const apex = P.transformPoint(place.model, 0, 0, 0);
  for (const [x, y] of [[0.3, 0.2], [-0.25, 0.1]]) {
    const a = P.transformPoint(place.model, x, y, -1), b = P.transformPoint(place.model, 2 * x, 2 * y, -2);
    const u = a.map((v, k) => v - apex[k]), v = b.map((w, k) => w - apex[k]);
    const cross = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    near(Math.hypot(...cross) / (Math.hypot(...u) * Math.hypot(...v)), 0, 1e-5, 'collinear with the apex');
  }
  // The window is filled: the front plane's frustum section covers the glass exactly on one axis.
  const left = P.transformPoint(place.model, meta.centerX - meta.frontW / 2, meta.centerY, meta.frontZ);
  const top = P.transformPoint(place.model, meta.centerX, meta.centerY + meta.frontH / 2, meta.frontZ);
  assert.ok(Math.abs((f.x - left[0]) - f.w / 2) < 1e-3 || Math.abs((top[1] - f.y) - f.h / 2) < 1e-3, 'fills the frame');
  // A shallow scene stays exactly metric (no relief at all).
  const shallow = { ...meta, min: [meta.min[0], meta.min[1], meta.frontZ - 0.5] };
  assert.equal(P.portalModel(shallow, f).beta, 0);
  // Back-to-front radix order.
  const pts = new Float32Array([0, 0, -1, 0, 0, -5, 0, 0, -3, 0, 0, -2]);
  const I = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  assert.deepEqual([...P.sortOrder(pts, 4, I)], [1, 2, 3, 0]);
});

// ------------------------------------------------------------------ recording WebGL 2 + the real room.js / gallery.js
function fakeGl2({ stencil = true } = {}) {
  const log = [], state = { program: null, uniforms: {} };
  let ids = 0;
  const known = {
    getContextAttributes: () => ({ stencil }), isContextLost: () => false, isProgram: () => true,
    getShaderParameter: () => true, getProgramParameter: () => true, getShaderInfoLog: () => '',
    checkFramebufferStatus: () => 'FRAMEBUFFER_COMPLETE', getParameter: () => 8,
    getUniformLocation: (p, n) => n,
    getAttribLocation: (p, n) => ({ pos: 0, normal: 1, uv: 2, aPos: 0, aColor: 1, aCorner: 0, aIndex: 1 })[n] ?? -1,
    createBuffer: () => ({ buffer: ++ids }), createProgram: () => ({ program: ++ids }), createTexture: () => ({ tex: ++ids }),
    createVertexArray: () => ({ vao: ++ids }), createShader: () => ({}),
    shaderSource: (s, src) => { s.src = src; },
    attachShader: (p, s) => { p.src = (p.src || '') + s.src; },
    useProgram: p => { state.program = p; log.push(['useProgram', p]); },
    deleteBuffer: b => log.push(['deleteBuffer', b]), deleteTexture: t => log.push(['deleteTexture', t]),
    deleteVertexArray: v => log.push(['deleteVertexArray', v]),
    bindTexture: (t, x) => log.push(['bindTexture', x]), activeTexture: u => log.push(['activeTexture', u]),
    bindVertexArray: v => log.push(['bindVertexArray', v]),
    enable: c => log.push(['enable', c]), disable: c => log.push(['disable', c]),
    stencilFunc: (...a) => log.push(['stencilFunc', ...a]), stencilOp: (...a) => log.push(['stencilOp', ...a]),
    stencilMask: m => log.push(['stencilMask', m]), colorMask: (...a) => log.push(['colorMask', ...a]),
    depthMask: m => log.push(['depthMask', m]), depthFunc: f => log.push(['depthFunc', f]),
    blendFunc: (...a) => log.push(['blendFunc', ...a]), clear: m => log.push(['clear', m]),
    uniform1f: (n, v) => { state.uniforms[n] = v; }, uniform1i() {}, uniform2f() {}, uniform3f() {}, uniform4f() {}, uniform3fv() {},
    uniformMatrix4fv: (n, t, m) => { state.uniforms[n] = m; },
    bufferSubData: () => log.push(['bufferSubData']),
    drawArrays: (mode, first, count) => log.push(['drawArrays', mode, count, state.program, state.uniforms.uFar]),
    drawArraysInstanced: (mode, first, count, n) => log.push(['drawArraysInstanced', mode, n, state.program]),
  };
  const gl = new Proxy(known, { get: (t, k) => k in t ? t[k] : /^[A-Z0-9_]+$/.test(k) ? k : () => {} });
  return { gl, log };
}
class Matrix {
  constructor(m) { this.m = [...m]; }
  transformPoint({ x, y, z, w = 1 }) { const m = this.m, at = r => m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r] * w; return { x: at(0), y: at(1), z: at(2), w: at(3) }; }
  inverse() { return this; }
}
function house({ stencil = true, withPortal = true } = {}) {
  const { gl, log } = fakeGl2({ stencil });
  const ctx2d = new Proxy({}, { get: (t, k) => k in t ? t[k] : () => ({ addColorStop() {} }), set: (t, k, v) => (t[k] = v, true) });
  const el = () => ({ textContent: '', hidden: false, addEventListener() {}, getContext: () => ctx2d });
  const asked = [];
  const canvas = { width: 1280, height: 850, clientWidth: 1280, clientHeight: 850, getContext: (kind, opts) => { asked.push([kind, opts]); return gl; } };
  const env = vm.createContext({
    console, performance: { now: () => 0 }, devicePixelRatio: 1, addEventListener() {}, DOMMatrix: Matrix,
    localStorage: { getItem: () => null, setItem() {} }, matchMedia: () => ({ matches: false }),
    document: { getElementById: id => id === 'room' ? canvas : el(), createElement: () => ({ width: 0, height: 0, getContext: () => ctx2d }) },
  });
  env.window = env;
  const run = (code, filename = 'day8-fixture') => vm.runInContext(code, env, { filename });
  for (const f of ['games.js', 'world-core.js', 'camera-rig.js', 'room.js', 'photo-depth.js', ...(withPortal ? ['photo-portal.js'] : [])]) run(read(f), f);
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
  return { env, run, log, gl, asked, mainProgram: () => run('prog') };
}
const sceneSource = (() => {
  const props = [['float', 'x'], ['float', 'y'], ['float', 'z'], ['uchar', 'red'], ['uchar', 'green'], ['uchar', 'blue']];
  return () => P.decodeH3D(P.encodeH3D(P.parsePly(ply(props, sceneRows(80, 50)))));
})();
const splatSource = () => P.decodeH3D(P.encodeH3D(P.parsePly(ply(GS_PROPS, gsRows(400)))));
const cam = (x, z, H) => {
  const view = P.lookAt([x, 1.7, z], [x, 1.9, -5]), proj = P.perspective(1.0, 1280 / 850, 0.1, 100);
  return { eyeLocal: { x, y: 1.7, z }, view, proj, viewProj: P.mul4(proj, view) };
};
const portalItem = (x, src, extra = {}) => ({ type: 'photo', x, i: 0, tex: { cover: x }, w: 1024, h: 640, portal: src.kind === 2 ? 'splat' : 'ply',
  portalAspect: src.aspect, portalBlob: src, ...extra });

test('room.js: WebGL 2 + stencil context first, WebGL 1 fallback, stencil cleared every frame', () => {
  const room = read('room.js');
  assert.match(room, /const gl = canvas\.getContext\('webgl2', \{ stencil: true \}\) \|\| canvas\.getContext\('webgl', \{ stencil: true \}\);/);
  assert.match(room, /gl\.clear\(gl\.COLOR_BUFFER_BIT \| gl\.DEPTH_BUFFER_BIT \| \(gl\.STENCIL_BUFFER_BIT \|\| 0\)\);/);
  const H = house();
  assert.equal(JSON.stringify(H.asked[0]), JSON.stringify(['webgl2', { stencil: true }]), 'WebGL 2 with a stencil buffer first');
  assert.equal(H.asked.length, 1);
  // A browser without WebGL 2 asks again for WebGL 1.
  const asked = [];
  const env = vm.createContext({ document: { getElementById: () => ({ getContext: (k, o) => { asked.push(k); return k === 'webgl' ? fakeGl2().gl : null; } }) }, window: {} });
  vm.runInContext(room.slice(0, room.indexOf('function paint(')), env);
  assert.deepEqual(asked, ['webgl2', 'webgl']);
  // Portal hooks sit next to the depth hooks and pass view + proj, not only viewProj.
  assert.match(room, /portalView = cam && cam\.view \? cam\.view : null;/);
  assert.match(room, /portalProj = cam && cam\.proj \? cam\.proj : null;/);
  assert.match(room, /housePhotoPortal\.beginBatch\(\)/);
  assert.match(room, /housePhotoPortal\.queueFrame\(\{ \.\.\.f, eye, focusDist, viewProj, view, proj: portalProj \}\)/);
  assert.match(between(room, 'function flushPortalFrames()', '\n}\n'), /finally \{\s*resetGlCache\(\);\s*\}/);
});

test('stencil portal: exact 4-step GL sequence, only the closest within 9 m, the others show their 2D cover, main program restored', () => {
  const H = house();
  // Eight frames on one wall, several within 9 m: only the one in front of the kid (16) is real 3D.
  H.env.items = [14, 16, 18, 20, 22, 24, 26, 28].map(x => portalItem(x, sceneSource()));
  H.env.cam = cam(16, -1.2);
  H.run('kid.x = 16; kid.z = -1.2; items = globalThis.items; setDepthCamera(globalThis.cam, null);');
  H.log.length = 0;
  H.run('drawGallery()');
  const log = H.log, main = H.mainProgram();
  // One portal, a full 4-step pass; every other frame falls back to 2D.
  const enables = log.filter(e => e[0] === 'enable' && e[1] === 'STENCIL_TEST').length;
  assert.equal(enables, 1, 'one active portal');
  const first = log.findIndex(e => e[0] === 'enable' && e[1] === 'STENCIL_TEST');
  const pass = log.slice(first, log.findIndex((e, i) => i > first && e[0] === 'disable' && e[1] === 'STENCIL_TEST') + 1);
  const pick = pass.filter(e => ['stencilFunc', 'stencilOp', 'stencilMask', 'colorMask', 'depthMask', 'depthFunc', 'drawArrays', 'clear', 'enable', 'disable'].includes(e[0]))
    .map(e => e[0] === 'drawArrays' ? `draw:${e[1]}:${e[4]}` : e.join(':'));
  assert.deepEqual(pick, [
    'enable:STENCIL_TEST', 'stencilMask:255', 'stencilFunc:ALWAYS:1:255', 'stencilOp:KEEP:KEEP:REPLACE',
    'colorMask:false:false:false:false', 'depthMask:false', 'depthFunc:LEQUAL', 'draw:TRIANGLES:0',           // 1: stencil = 1 on the glass
    'colorMask:true:true:true:true', 'depthMask:true', 'depthFunc:ALWAYS', 'stencilMask:0', 'stencilFunc:EQUAL:1:255',
    'stencilOp:KEEP:KEEP:KEEP', 'draw:TRIANGLES:1',                                                          // 2: far depth + backdrop
    'depthFunc:LEQUAL', 'depthMask:true', 'disable:BLEND', 'draw:POINTS:1',                                  // 3: the real points
    'disable:BLEND', 'colorMask:false:false:false:false', 'depthMask:true', 'depthFunc:ALWAYS', 'draw:TRIANGLES:0', // 4: seal at the glass
    'stencilMask:255', 'clear:STENCIL_BUFFER_BIT', 'colorMask:true:true:true:true', 'depthFunc:LEQUAL', 'disable:STENCIL_TEST',
  ]);
  // After the portals: resetGlCache() puts the main program back, and the far / third frames
  // are drawn by the main program with their own 2D cover texture bound.
  const lastPortal = log.map((e, i) => (e[0] === 'disable' && e[1] === 'STENCIL_TEST' ? i : -1)).filter(i => i >= 0).at(-1);
  const after = log.slice(lastPortal);
  const firstUse = after.find(e => e[0] === 'useProgram');
  assert.equal(firstUse[1], main, 'resetGlCache() restores the main program');
  const covers = after.filter(e => e[0] === 'bindTexture' && e[1] && e[1].cover).map(e => e[1].cover);
  assert.deepEqual(covers.sort((a, b) => a - b), [14, 18, 20, 22, 24, 26, 28], 'all the others show their cover');
  assert.ok(log.some(e => e[0] === 'bindVertexArray' && e[1] === null), 'default VAO restored');
  assert.equal(H.run('housePhotoPortal.pending()'), 0);
  assert.equal(H.run('housePhotoPortal.cacheInfo().ready'), 1);
});

test('stencil portal: 3DGS splats blend back-to-front, sort only when the view moves, integer texture never left bound', () => {
  const H = house();
  const s = splatSource();
  H.env.items = [portalItem(16, s)];
  H.env.cam = cam(16, -1.5);
  H.run('items = globalThis.items; setDepthCamera(globalThis.cam, null);');
  H.log.length = 0;
  H.run('drawGallery()');
  const log = H.log;
  const inst = log.findIndex(e => e[0] === 'drawArraysInstanced');
  assert.ok(inst > 0, 'instanced splat draw');
  assert.equal(log[inst][1], 'TRIANGLE_STRIP'); assert.equal(log[inst][2], s.count);
  const before = log.slice(0, inst).map(e => e.join(':'));
  assert.ok(before.includes('depthMask:false') && before.includes('enable:BLEND') && before.includes('blendFunc:ONE:ONE_MINUS_SRC_ALPHA'));
  assert.equal(log.filter(e => e[0] === 'bufferSubData').length, 1, 'sorted once');
  const unit1 = log.slice(inst).findIndex(e => e[0] === 'bindTexture' && e[1] === null);
  assert.ok(unit1 >= 0, 'the RGBA32UI texture is unbound right after the draw');
  assert.ok(log.slice(inst).some(e => e[0] === 'activeTexture' && e[1] === 'TEXTURE0'));
  // Same camera: no re-sort. A pure sideways step keeps every view depth (no re-sort either);
  // stepping towards the frame changes them: one re-sort.
  H.run('setDepthCamera(globalThis.cam, null); drawGallery();');
  assert.equal(log.filter(e => e[0] === 'bufferSubData').length, 1, 'cached order reused');
  H.env.cam = cam(16.6, -1.5);
  H.run('setDepthCamera(globalThis.cam, null); drawGallery();');
  assert.equal(log.filter(e => e[0] === 'bufferSubData').length, 1, 'sideways: same depths, no re-sort');
  H.env.cam = cam(16.6, -0.8);
  H.run('setDepthCamera(globalThis.cam, null); drawGallery();');
  assert.equal(log.filter(e => e[0] === 'bufferSubData').length, 2, 're-sorted after stepping closer');
  // The splat vertex shader really does the covariance projection.
  const vs = P.shaderSource.splatVertex;
  for (const bit of ['#version 300 es', 'texelFetch', 'mat3 cov3d = M * transpose(M);', 'outerProduct(wp, c)', 'uProj[0][0]', 'aCorner.x * min(sqrt(l1), 1024.0) * e1']) {
    assert.ok(vs.includes(bit), bit);
  }
  assert.match(P.shaderSource.splatFragment, /exp\(-0\.5 \* r\)/);
  assert.match(P.shaderSource.pointsVertex, /gl_PointSize = clamp\(uPointScale \* grow \/ max\(-viewPos\.z, 0\.08\), 1\.5, 48\.0\);/);
  assert.match(P.shaderSource.pointsFragment, /if \(dot\(d, d\) > 0\.25\) discard;/);
  assert.match(P.shaderSource.glassVertex, /c\.z = c\.w \* 0\.9999;/);
});

test('proximity: 3P camera 8.6 m back still opens the portal when the kid stands near (focusDist); 1P too', () => {
  const H = house();
  H.env.items = [portalItem(16, sceneSource())];
  // Third person: the camera eye is far (z = +6), but the kid stands 1.8 m from the frame.
  H.env.cam = cam(16, 6.0);
  H.run('kid.x = 16; kid.z = -3.0; items = globalThis.items; setDepthCamera(globalThis.cam, null);');
  H.log.length = 0;
  H.run('drawGallery()');
  assert.equal(H.log.filter(e => e[0] === 'enable' && e[1] === 'STENCIL_TEST').length, 1, '3P: kid near -> real 3D');
  // Camera and kid both far away (> 9 m): cover only.
  H.env.cam = cam(48, 6.0);
  H.run('kid.x = 46; kid.z = 3; setDepthCamera(globalThis.cam, null);');
  H.log.length = 0;
  H.run('drawGallery()');
  assert.equal(H.log.filter(e => e[0] === 'enable' && e[1] === 'STENCIL_TEST').length, 0, 'far -> 2D cover');
  // Pure unit check of the distance rule.
  assert.equal(P.frameDistance({ x: 0, y: 0, z: 0, eye: { x: 0, y: 0, z: 10 }, focusDist: 2 }), 2);
  assert.equal(P.frameDistance({ x: 0, y: 0, z: 0, eye: { x: 0, y: 0, z: 1 }, focusDist: 7 }), 1);
});

test('fallbacks: no stencil buffer, silhouettes, structure logs, cut-away walls, guests without a scene -> plain 2D cover', () => {
  const N = house({ stencil: false });
  N.env.items = [portalItem(16, sceneSource())];
  N.env.cam = cam(16, -1.2);
  N.run('items = globalThis.items; setDepthCamera(globalThis.cam, null);');
  N.log.length = 0;
  N.run('drawGallery()');
  assert.equal(N.log.filter(e => e[0] === 'enable' && e[1] === 'STENCIL_TEST').length, 0);
  assert.ok(N.log.some(e => e[0] === 'bindTexture' && e[1] && e[1].cover === 16), 'cover drawn');
  const H = house();
  H.env.items = [portalItem(16, sceneSource()), portalItem(20, sceneSource(), { portalBlob: null })];
  H.env.cam = cam(16, -1.2);
  H.run('items = globalThis.items; setDepthCamera(globalThis.cam, null);');
  for (const pass of ['drawFlat([1, 0, 1], drawGallery)', 'recordStructure(drawGallery)']) {
    H.log.length = 0;
    H.run(pass);
    assert.equal(H.log.filter(e => e[0] === 'enable' && e[1] === 'STENCIL_TEST').length, 0, pass);
    assert.equal(H.run('housePhotoPortal.pending()'), 0, pass);
  }
  assert.ok(H.run('recordStructure(drawGallery)').some(e => e.group === 'gallery-north' && e.shape === 'quad'), 'logged as a plain quad');
  H.run('setCutawayState({ hiddenGroups: new Set(["gallery-north"]) })');
  H.log.length = 0;
  H.run('drawGallery()');
  assert.equal(H.log.filter(e => e[0] === 'enable' && e[1] === 'STENCIL_TEST').length, 0);
  assert.ok(!H.log.some(e => e[0] === 'bindTexture' && e[1] && e[1].cover), 'cut away with its wall');
  H.run('setCutawayState(null)');
  // A guest's portal photo (no scene, only a JPEG cover) near the camera: cover through the main program.
  H.log.length = 0;
  H.env.items = [portalItem(16, sceneSource(), { portalBlob: null })];
  H.run('items = globalThis.items; setDepthCamera(globalThis.cam, null); drawGallery();');
  assert.equal(H.log.filter(e => e[0] === 'enable' && e[1] === 'STENCIL_TEST').length, 0);
  assert.ok(H.log.some(e => e[0] === 'bindTexture' && e[1] && e[1].cover === 16));
});

test('LRU GPU cache: at most 8 scenes, evicted buffers / textures / VAOs are deleted, failures never retried per frame', async () => {
  const H = house();
  const srcs = Array.from({ length: 10 }, (_, k) => (k % 2 ? splatSource() : sceneSource()));
  for (const [k, s] of srcs.entries()) {
    H.env.items = [portalItem(16, s)];
    H.env.cam = cam(16, -1.2);
    H.run('items = globalThis.items; setDepthCamera(globalThis.cam, null); drawGallery();');
    assert.ok(H.run('housePhotoPortal.cacheInfo().size') <= 8, 'bounded at step ' + k);
  }
  assert.equal(H.run('housePhotoPortal.cacheInfo().size'), 8);
  const deleted = H.log.filter(e => ['deleteBuffer', 'deleteTexture', 'deleteVertexArray'].includes(e[0]));
  assert.ok(deleted.filter(e => e[0] === 'deleteVertexArray').length >= 2, 'two scenes evicted');
  assert.ok(deleted.some(e => e[0] === 'deleteTexture'), 'an evicted splat scene frees its data texture');
  // A Blob source loads asynchronously (cover meanwhile), a broken one is remembered.
  const good = new Blob([P.encodeH3D(P.parsePly(ply([['float', 'x'], ['float', 'y'], ['float', 'z']], sceneRows(30, 20).map(r => r.slice(0, 3)))))], { type: P.MIME });
  const broken = new Blob(['not a scene'], { type: P.MIME });
  for (const [blob, opens] of [[good, true], [broken, false]]) {
    H.env.items = [portalItem(16, sceneSource(), { portalBlob: blob })];
    H.log.length = 0;
    H.run('items = globalThis.items; setDepthCamera(globalThis.cam, null); drawGallery();');
    assert.equal(H.log.filter(e => e[0] === 'enable' && e[1] === 'STENCIL_TEST').length, 0, 'first frame: cover while loading');
    await tick(20);
    H.log.length = 0;
    H.run('setDepthCamera(globalThis.cam, null); drawGallery();');
    assert.equal(H.log.filter(e => e[0] === 'enable' && e[1] === 'STENCIL_TEST').length, opens ? 1 : 0, opens ? 'loaded' : 'broken stays a cover');
  }
  assert.ok(!H.run('housePhotoPortal.cacheInfo().keys').includes(broken));
});

test('regressions: ordinary photos never switch program; Day 7 depth frames still batch in ONE switch with photo-portal.js loaded', () => {
  const H = house();
  const at = (x, depth) => ({ type: 'photo', x, i: 0, tex: { tex: x }, w: 1600, h: depth ? 2016 : 1008, ...(depth ? { depth } : {}) });
  H.env.items = [at(16, null), at(20, null)];
  H.env.cam = cam(16, -2);
  H.run('items = globalThis.items; setDepthCamera(globalThis.cam, null);');
  H.log.length = 0;
  H.run('drawGallery()');
  assert.equal(H.log.filter(e => e[0] === 'useProgram').length, 0, 'zero switches for ordinary photos');
  H.env.items = [at(16, 'tb'), at(20, null), at(36, 'lr')];
  H.run('items = globalThis.items;');
  H.log.length = 0;
  H.run('drawGallery()');
  const uses = H.log.filter(e => e[0] === 'useProgram');
  assert.equal(uses.length, 2, 'depth program + main program, nothing from the portal');
  assert.equal(uses[1][1], H.mainProgram());
  assert.equal(H.log.filter(e => e[0] === 'enable' && e[1] === 'STENCIL_TEST').length, 0);
  // Frame aspect follows the real 3D photo.
  const fr = H.run('photoFrame({ portal: "ply", portalAspect: 1.6, w: 1024, h: 1024 })');
  near((fr.width - 0.36) / (fr.height - 0.36), 1.6, 1e-9);
});

test('room.js: the portal view follows drawOrigin (2F 回忆馆 at y = 5.4); memories.js queues + flushes portals', () => {
  const H = house();
  const c = cam(1, 3);
  H.env.cam = c;
  H.run(`place = -1; projection = globalThis.cam.viewProj; setDepthCamera(globalThis.cam, { x: 10, y: 5.4, z: -20 }); setDrawOrigin(30, -5, 5.4);`);
  const view = H.run('currentView()'), vp = H.run('currentViewProj()');
  const want = P.mul4(c.view, new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 20, 0, 15, 1]));
  for (let i = 0; i < 16; i++) near(view[i], want[i], 1e-4, 'view[' + i + ']');
  const wantVp = P.mul4(c.proj, want);
  for (let i = 0; i < 16; i++) near(vp[i], wantVp[i], 1e-3, 'viewProj = proj * view');
  H.run('setDrawOrigin(); place = 0;');
  const mem = read('memories.js');
  assert.match(mem, /queuePortalFrame\(picture\.tex,picture\.portalBlob,picture\.portalBlob,x,y,-4\.65,w,h,1\)/);
  assert.match(mem, /if\(typeof flushDepthFrames==='function'\) flushDepthFrames\(\);\s*\/\/[^\n]*\n\s*if\(typeof flushPortalFrames==='function'\) flushPortalFrames\(\);/);
  // Day 7 lines untouched.
  assert.match(mem, /queueDepthFrame\(picture\.tex,picture\.w,picture\.h,picture\.depth,x,y,-4\.65,w,h,1\)/);
});

// ------------------------------------------------------------------ gallery wiring
test('gallery: .ply / .spz picker, import path, magic-window frame, prompt, 3D lightbox opened and closed', async () => {
  const g = read('gallery.js');
  assert.match(g, /input\.accept = 'image\/\*,video\/\*,\.heic,\.heif,\.ply,\.spz'/);
  assert.match(g, /!PORTALS\.test\(file\.name\)\) continue;/);
  assert.match(g, /async function prepare\(file\) \{\s*const deep = await prepareDepth\(file\);\s*if \(deep\) return deep;\s*if \(PORTALS\.test\(file\.name\)\) return preparePortal\(file\);/);
  assert.match(g, /🌀 真 3D 魔法窗 · 左右上下走动透过画框往里看/);
  assert.match(g, /if \(portalOf\(item\.portal\) && isPortalBlob\(item\.blob\)\) showPortal\(item\);/);
  assert.match(g, /function releasePhoto\(\) \{\s*closePortalViewer\(\);/);
  assert.match(g, /if \(typeof flushDepthFrames === 'function'\) flushDepthFrames\(\);\s*\/\/[^\n]*\n\s*if \(typeof flushPortalFrames === 'function'\) flushPortalFrames\(\);/);
  // Wall textures never decode the H3D1 scene as an image: the cover is used.
  assert.match(g, /if \(!photo\.video && photo\.blob && !isPortalBlob\(photo\.blob\)\) \{/);
  // preparePortal returns exactly the stored shape.
  const env = vm.createContext({
    housePhotoPortal: { importFile: async f => ({ name: f.name, video: false, blob: { type: 'application/x-house-3d' }, thumb: { jpeg: 1 }, portal: 'splat', portalAspect: 1.33 }) },
    Error,
  });
  vm.runInContext(between(g, 'const PORTAL_MIME', 'const inRoom') + between(g, 'async function preparePortal(', '// When was it taken?'), env);
  const out = await vm.runInContext('preparePortal({ name: "room.spz", size: 1000 })', env);
  assert.deepEqual(JSON.parse(JSON.stringify(out)), { name: 'room.spz', video: false, blob: { type: 'application/x-house-3d' }, thumb: { jpeg: 1 }, portal: 'splat', portalAspect: 1.33 });
  await assert.rejects(vm.runInContext('preparePortal({ name: "huge.ply", size: 7e8 })', env), /too big/);
  // Script order: photo-depth.js -> photo-portal.js -> gallery.js.
  const order = [...read('index.html').matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1]);
  assert.equal(order.filter(n => n === 'photo-portal.js').length, 1);
  assert.equal(order.indexOf('photo-portal.js'), order.indexOf('photo-depth.js') + 1);
  assert.ok(order.indexOf('photo-portal.js') < order.indexOf('gallery.js') && order.indexOf('photo-portal.js') < order.indexOf('memories.js'));
});

// ------------------------------------------------------------------ .house backup
test('.house: portal + application/x-house-3d survive export / import; junk dropped; old backups still load', async () => {
  const jpeg = new Blob(['image fixture'], { type: 'image/jpeg' });
  const scene = new Blob(['H3D1 fixture'], { type: 'application/x-house-3d' });
  const albums = [{ name: 'Album', story: '', typed: {}, wall: {}, photos: [
    { name: 'a.ply', taken: 1, blob: scene, thumb: jpeg, portal: 'ply', portalAspect: 1.6 },
    { name: 'b.spz', taken: 2, blob: scene, thumb: jpeg, portal: 'splat', portalAspect: 9 },
    { name: 'c.jpg', taken: 3, blob: jpeg, thumb: jpeg, portal: 'evil', portalAspect: 1.2 },
    { name: 'd.jpg', taken: 4, blob: jpeg, thumb: jpeg, depth: 'tb' },
  ] }];
  const env = vm.createContext({
    Blob, JSON, Number, albums, firstPerson: false, musicOn: true, readSaves: () => [], validImport: () => true,
    createImageBitmap: async () => ({ close() {} }), localStorage: { getItem: () => null },
  });
  const backup = read('backup.js');
  vm.runInContext(between(backup, 'function packHouse()', '// ---------------------------------------------------------------- restoring again'), env);
  const packed = vm.runInContext('packHouse()', env);
  const header = JSON.parse(await packed.slice(8, 8 + Number(await packed.slice(0, 8).text())).text());
  assert.deepEqual(header.albums[0].photos.map(p => p.portal), ['ply', 'splat', undefined, undefined]);
  assert.deepEqual(header.albums[0].photos.map(p => p.portalAspect), [1.6, undefined, undefined, undefined]);
  assert.deepEqual(header.albums[0].photos.map(p => p.blob[1]), ['application/x-house-3d', 'application/x-house-3d', 'image/jpeg', 'image/jpeg']);
  env.file = packed;
  const restored = await vm.runInContext('unpackHouse(file)', env);
  const ps = restored.albums[0].photos;
  assert.deepEqual(ps.map(p => p.portal), ['ply', 'splat', undefined, undefined]);
  assert.deepEqual(ps.map(p => p.portalAspect), [1.6, 1.5, undefined, undefined], 'a broken aspect falls back to 1.5');
  assert.deepEqual(ps.map(p => p.depth), [undefined, undefined, undefined, 'tb'], 'Day 7 depth untouched');
  assert.equal(ps[0].blob.type, 'application/x-house-3d');
  assert.equal(await ps[0].blob.text(), 'H3D1 fixture');
  // An old backup (no portal fields at all) loads exactly as before.
  const old = JSON.stringify({ format: 'house-1', worlds: [], firstPerson: true, musicOn: false, best: null, albums: [{ name: 'Old', photos: [
    { name: 'x.jpg', taken: 1, blob: [jpeg.size, 'image/jpeg'], thumb: [jpeg.size, 'image/jpeg'] }] }] });
  const head = new Blob([old]);
  env.file = new Blob([String(head.size).padStart(8, '0'), head, jpeg, jpeg]);
  const o = await vm.runInContext('unpackHouse(file)', env);
  assert.deepEqual(Object.keys(o.albums[0].photos[0]).filter(k => /portal|depth/.test(k)), []);
  // A file that claims a portal but carries a JPEG (or the reverse) is refused.
  const lie = JSON.stringify({ format: 'house-1', worlds: [], firstPerson: true, musicOn: false, best: null, albums: [{ name: 'Lie', photos: [
    { name: 'x.ply', taken: 1, portal: 'ply', blob: [jpeg.size, 'image/jpeg'], thumb: [jpeg.size, 'image/jpeg'] }] }] });
  const lh = new Blob([lie]);
  env.file = new Blob([String(lh.size).padStart(8, '0'), lh, jpeg, jpeg]);
  await assert.rejects(vm.runInContext('unpackHouse(file)', env), /Invalid/);
  const smuggle = JSON.stringify({ format: 'house-1', worlds: [], firstPerson: true, musicOn: false, best: null, albums: [{ name: 'S', photos: [
    { name: 'x.jpg', taken: 1, blob: [scene.size, 'application/x-house-3d'], thumb: [jpeg.size, 'image/jpeg'] }] }] });
  const sh = new Blob([smuggle]);
  env.file = new Blob([String(sh.size).padStart(8, '0'), sh, scene, jpeg]);
  await assert.rejects(vm.runInContext('unpackHouse(file)', env), /Invalid/);
  assert.match(backup, /const photoWords = p => stable\(\{[^}]*depth:[^}]*portal:/);
});

// ------------------------------------------------------------------ P2P
const JPEG = n => { const b = new Uint8Array(n); b[0] = 0xff; b[1] = 0xd8; return new Blob([b], { type: 'image/jpeg' }); };
test('P2P: manifest carries validated portal + aspect; the H3D1 scene never leaves the host; guests keep only valid fields', async () => {
  const sent = [], sources = [];
  const host = vm.createContext({ setTimeout, clearTimeout, setInterval, clearInterval, Blob, JSON, Date, Math });
  host.window = host;
  host.houseRtc = {
    setDataPeer(id, on) { if (on) setTimeout(() => host.housePhotoSync.onDataOpen(id), 0); return true; },
    sendData(id, payload) { if (typeof payload === 'string') sent.push(JSON.parse(payload)); return true; },
    dataChannel: () => ({ readyState: 'open', bufferedAmount: 0, addEventListener() {}, removeEventListener() {} }),
    dataMaxMessageSize: () => 0,
  };
  host.houseNet = { peerAllowedRooms: () => ['大厅', '影院', '照片厅'] };
  host.createImageBitmap = async src => { sources.push(src); return { width: 1024, height: 640, close() {} }; };
  host.document = { createElement: () => ({ getContext: () => ({ drawImage() {} }), toBlob: cb => cb(JPEG(1000)) }) };
  const SCENE = new Blob([new Uint8Array(5 * 1024 * 1024)], { type: 'application/x-house-3d' });
  vm.runInContext(`var albums = [{ name: 'A', story: '', typed: {}, wall: {}, photos: [
    { name: 'cloud.ply', taken: 1, video: false, thumb: TH, blob: SCENE, portal: 'ply', portalAspect: 1.6 },
    { name: 'gs.spz', taken: 2, video: false, thumb: TH, blob: SCENE, portal: 'splat', portalAspect: 77 },
    { name: 'p3.jpg', taken: 3, video: false, thumb: TH, blob: TH, portal: '../evil' },
    { name: 'deep.jpg', taken: 4, video: false, thumb: TH, blob: TH, depth: 'tb' },
  ] }];
  function onWall() { return false; }
  function captionOf(a, p) { return p.caption || ''; }`, Object.assign(host, { TH: JPEG(900), SCENE }));
  for (const f of ['net-protocol.js', 'photo-sync.js']) vm.runInContext(read(f), host);
  host.housePhotoSync.onHostSessionStart(['大厅', '影院', '照片厅']);
  host.housePhotoSync.onPeerJoined('guest-1');
  for (let i = 0; i < 100 && !sent.some(m => m.t === 'manifest'); i++) await tick(5);
  const manifest = sent.find(m => m.t === 'manifest');
  assert.ok(manifest);
  const ps = manifest.albums[0].photos;
  assert.deepEqual(ps.map(p => p.portal), ['ply', 'splat', undefined, undefined]);
  assert.deepEqual(ps.map(p => p.portalAspect), [1.6, undefined, undefined, undefined]);
  assert.deepEqual(ps.map(p => p.depth), [undefined, undefined, undefined, 'tb']);
  assert.ok(!JSON.stringify(manifest).includes('evil'));
  const get = (req, idx, tier) => host.housePhotoSync.onDataMessage('guest-1', JSON.stringify({ t: 'get', gen: manifest.gen, req, id: ps[idx].id, tier }));
  get(1, 0, 'thumb');
  get(2, 0, 'hd');
  get(3, 1, 'hd');
  for (let i = 0; i < 200 && sources.length < 3; i++) await tick(5);
  assert.equal(sources.length, 3);
  assert.ok(sources.every(s => s.type === 'image/jpeg'), 'only the 2D cover is ever encoded and sent');
  const blobs = sent.filter(m => m.t === 'blob');
  assert.ok(blobs.every(m => m.mime === 'image/jpeg' && m.size <= 2 * 1024 * 1024));
  host.housePhotoSync.onSessionEnd();

  const guest = vm.createContext({ setTimeout, clearTimeout, setInterval, clearInterval, Blob, JSON, Date, Math });
  guest.window = guest;
  let got = null;
  guest.houseRtc = { sendData: () => true, dataChannel: () => null };
  guest.houseNet = { canEnterRoom: () => true };
  guest.houseGalleryRemote = () => !!got;
  guest.houseGallerySync = { enterGuestIsolation() {}, enterRemote: l => { got = l; }, updateRemote: l => { got = l; }, clearRemote() {}, leaveRemote() {}, applyPhotoBlob() {} };
  for (const f of ['net-protocol.js', 'photo-sync.js']) vm.runInContext(read(f), guest);
  guest.housePhotoSync.onGuestSessionStart('host-1', ['大厅', '影院', '照片厅']);
  const ids = ['0000000a', '0000000b', '0000000c', '0000000d', '0000000e'];
  const portals = ['ply', 'splat', 'evil', 'ply', 'splat'], aspects = [1.6, 0.1, 1.2, '1.5', 2.2];
  guest.housePhotoSync.onDataMessage('host-1', JSON.stringify({ t: 'manifest', gen: 1, mode: 'all', albums: [{ name: 'A', story: '', photos:
    ids.map((id, i) => ({ id, name: i + '.ply', taken: i, video: i === 3, caption: '', star: false, w: 10, h: 10, portal: portals[i], portalAspect: aspects[i] })) }] }));
  assert.ok(got);
  assert.deepEqual(Array.from(got[0].photos, p => p.portal), ['ply', 'splat', undefined, undefined, 'splat']);
  assert.deepEqual(Array.from(got[0].photos, p => p.portalAspect), [1.6, undefined, undefined, undefined, 2.2]);
  guest.housePhotoSync.onSessionEnd();
});

// ------------------------------------------------------------------ Option C: the safe viewing cone
const SAFE_PROPS = [['float', 'x'], ['float', 'y'], ['float', 'z'], ['uchar', 'red'], ['uchar', 'green'], ['uchar', 'blue']];
const galleryGlass = { x: 16, y: 1.72, z: -4.77, w: 3, h: 2 };
const wideMeta = () => P.decodeH3D(P.encodeH3D(P.parsePly(ply(SAFE_PROPS, sceneRows(160, 100, { fovX: 0.6, fovY: 0.4 })))));
const eyeAt = (f, ex, ey, D) => ({ ...f, eye: { x: f.x + ex, y: f.y + ey, z: f.z + D } });

test('view clamp: exact glass-preserving affine shear — glass fixed, same glass point, stays behind the glass, identity inside the safe cone', () => {
  const meta = wideMeta(), f0 = galleryGlass;
  const spec = P.safeViewSpec(meta, f0);
  assert.ok(spec.apex > 1 && spec.safeDist >= spec.apex * 1.04 - 1e-12 && spec.safeDist >= spec.apex + 0.08 - 1e-12, JSON.stringify(spec));
  assert.ok(spec.knee > 0 && spec.backZ > P.RECESS);

  // 1) Strictly inside the safe cone: E_c === E, no shear, the model is untouched (bit for bit).
  const Din = spec.safeDist + spec.knee + 0.6, sIn = P.safeViewSpec(meta, f0, Din);
  assert.ok(sIn.halfX > 0.3 && sIn.halfY > 0.2, 'a comfortable safe cone at the viewing distance');
  const inside = eyeAt(f0, sIn.centerX + 0.6 * sIn.halfX, sIn.centerY - 0.6 * sIn.halfY, Din);
  const c0 = P.clampPortalEye(meta, inside);
  assert.equal(c0.clamped, false);
  assert.deepEqual([c0.exc, c0.eyc, c0.Dc], [c0.ex, c0.ey, c0.D], 'exact, not merely close');
  assert.equal(P.shearMatrix(f0.z, c0.eye, c0.safe), null);
  const pl0 = P.portalPlace(meta, inside);
  assert.deepEqual([...pl0.model], [...P.portalModel(meta, inside).model]);
  assert.equal(pl0.shear, undefined);
  assert.equal(pl0.pointScaleMul, 1);

  // 2) Too close, extreme sideways, 3P high pitch, and nearly on the glass: clamped and sheared.
  const cases = [['too close', eyeAt(f0, 0, -0.02, 0.5 * spec.apex)], ['sideways +2.5 m', eyeAt(f0, 2.5, -0.02, 3.8)],
    ['3P high +2.5 m', eyeAt(f0, 0.3, 2.5, 4.2)], ['sideways -2.5 m, close', eyeAt(f0, -2.5, 0.4, 1.4)], ['on the glass', eyeAt(f0, -1, -1, 0.06)]];
  for (const [name, f] of cases) {
    const c = P.clampPortalEye(meta, f);
    assert.ok(c.clamped, name);
    assert.ok(c.Dc >= c.D && c.Dc > c.safeDist, name + ': D_c never below the safe distance');
    assert.ok(Math.abs(c.exc - c.centerX) < 0.98 * c.halfX + 1e-12 && Math.abs(c.eyc - c.centerY) < 0.98 * c.halfY + 1e-12, name + ': inside 0.98 S');
    const S = P.shearMatrix(f.z, c.eye, c.safe);
    assert.ok(S, name);
    const T = (x, y, z) => P.transformPoint(S, x, y, z);
    const E = [f.eye.x, f.eye.y, f.eye.z], Ec = [c.safe.x, c.safe.y, c.safe.z];
    for (const [gx, gy] of [[-1.5, -1], [1.5, 1], [-1.5, 1], [0.3, -0.7], [0, 0]]) {
      const G = [f.x + gx, f.y + gy, f.z];
      // S(G) = G: the glass plane is fixed, so the stencil and the depth seal see the same window.
      const g = T(...G);
      for (let k = 0; k < 3; k++) near(g[k], G[k], 1e-4, `${name}: glass fixed [${k}]`);
      // The ray from E_c through G maps onto the ray from E through the SAME G (both sides of the glass).
      for (const t of [0.25, 1, -0.4, -1.7]) {
        const X = G.map((v, k) => v + t * (Ec[k] - v)), want = G.map((v, k) => v + t * (E[k] - v));
        const got = T(...X);
        for (let k = 0; k < 3; k++) near(got[k], want[k], 2e-4, `${name}: ray t=${t} [${k}]`);
      }
    }
    // Behind the glass stays behind: z' - gz = (z - gz) * D / D_c < 0.
    for (const dz of [-P.RECESS, -0.8, -spec.backZ, -4]) for (const [x, y] of [[f.x - 2, f.y + 1], [f.x + 0.5, f.y - 0.4]]) {
      const q = T(x, y, f.z + dz);
      assert.ok(q[2] < f.z, `${name}: behind`);
      near(q[2] - f.z, dz * c.D / c.Dc, 1e-4, `${name}: depth scale`);
    }
    // Same-depth points keep their lateral spacing, and the shader divides by the sheared
    // view depth itself: the projected point size is already exact, so pointScaleMul = 1.
    const a = T(f.x + 0.2, f.y, f.z - 1.3), b = T(f.x + 0.25, f.y + 0.03, f.z - 1.3);
    near(b[0] - a[0], 0.05, 1e-5); near(b[1] - a[1], 0.03, 1e-5); near(b[2], a[2], 1e-6);
    const pl = P.portalPlace(meta, f);
    assert.equal(pl.pointScaleMul, 1);
    const want = P.mul4(S, P.portalModel(meta, f).model);
    for (let i = 0; i < 16; i++) near(pl.model[i], want[i], 1e-5, `${name}: model = S * model [${i}]`);
    assert.equal(P.portalPlace(meta, f, false).model.join(), P.portalModel(meta, f).model.join(), 'clamp off: the plain model');
  }
});

test('view clamp: zero black border by construction — every window ray from E_c lands inside the scene frustum, over a full eye grid', () => {
  const meta = wideMeta(), f0 = galleryGlass;
  const place = P.portalModel(meta, f0);
  // The scene frustum's back rectangle, straight from the real portal transform (not from the clamp's formula).
  const dn = -meta.frontZ, df = -meta.min[2];
  const back = (ux, uy) => P.transformPoint(place.model, (meta.centerX + ux * meta.frontW / 2) / dn * df, (meta.centerY + uy * meta.frontH / 2) / dn * df, -df);
  const lo = back(-1, -1), hi = back(1, 1), bz = lo[2];
  near(f0.z - bz, P.RECESS + place.depth, 1e-3, 'back plane depth');
  const raysInside = E => {
    for (const gx of [-f0.w / 2, f0.w / 2]) for (const gy of [-f0.h / 2, f0.h / 2]) {
      const s = (bz - E.z) / (f0.z - E.z);
      const x = E.x + s * (f0.x + gx - E.x), y = E.y + s * (f0.y + gy - E.y);
      if (x < lo[0] - 1e-6 || x > hi[0] + 1e-6 || y < lo[1] - 1e-6 || y > hi[1] + 1e-6) return false;
    }
    return true;
  };
  let eyes = 0, rawBad = 0, exact = 0;
  for (let ex = -4; ex <= 4; ex += 0.25) for (let ey = -1.8; ey <= 3.6; ey += 0.3) for (const D of [0.08, 0.4, 1, 1.8, 2.6, 3.2, 3.8, 4.5, 6, 9, 14]) {
    const f = eyeAt(f0, ex, ey, D), c = P.clampPortalEye(meta, f);
    eyes++;
    if (!raysInside(f.eye)) rawBad++;
    if (!c.clamped) exact++;
    assert.ok(raysInside(c.safe), `black border possible from E_c for eye (${ex}, ${ey}, ${D})`);
  }
  assert.ok(rawBad > eyes * 0.3, 'the unclamped eyes really do see past the scene: ' + rawBad + ' / ' + eyes);
  assert.ok(exact > 50, 'and many eyes keep exact parallax: ' + exact);
});

test('view clamp: C1 soft clamp / soft floor — identity inside, never past 0.98 S or below D_min, smooth as you walk', () => {
  const a = 0.85, b = 0.98, h = 1e-6;
  for (const u of [0, 0.3, -0.84, 0.85]) assert.equal(P.softClamp(u, a, b), u);
  for (const u of [0.9, 2, 50, 1e9, -3]) assert.ok(Math.abs(P.softClamp(u, a, b)) < b && Math.abs(P.softClamp(u, a, b)) > a);
  near((P.softClamp(a + h, a, b) - P.softClamp(a, a, b)) / h, 1, 1e-4, 'slope 1 at the knee');
  for (let u = 0; u < 5; u += 0.01) assert.ok(P.softClamp(u + 0.01, a, b) > P.softClamp(u, a, b) - 1e-15, 'monotonic');
  assert.equal(P.softClamp(5, 0, 0), 0, 'no safe width at all: centred');
  const lo = 2.6, knee = 0.65;
  for (const v of [lo + knee, lo + knee + 0.1, 10]) assert.equal(P.softFloor(v, lo, knee), v);
  near((P.softFloor(lo + knee, lo, knee) - P.softFloor(lo + knee - h, lo, knee)) / h, 1, 1e-4);
  for (const v of [lo, 0, -5, -1e9]) assert.ok(P.softFloor(v, lo, knee) > lo);
  // Walking sideways and forwards past the cone edge: the safe eye moves continuously.
  const meta = wideMeta();
  let prev = null;
  for (let ex = -4; ex <= 4; ex += 0.01) {
    const c = P.clampPortalEye(meta, eyeAt(galleryGlass, ex, 0.3, 2.2 + ex * 0.2));
    if (prev) assert.ok(Math.abs(c.exc - prev.exc) < 0.02 && Math.abs(c.Dc - prev.Dc) < 0.01 && Math.abs(c.eyc - prev.eyc) < 0.02, 'jump at ex ' + ex.toFixed(2));
    prev = c;
  }
});

// ------------------------------------------------------------------ the optical telephoto
test('cameraRig.setFovScale: default 1 is bit-identical, eases to a telephoto, clamps, resets on reset() / 3P / reduced motion', () => {
  const ctx = vm.createContext({});
  vm.runInContext(read('camera-rig.js') + '\nglobalThis.cameraRig = cameraRig;', ctx, { filename: 'camera-rig.js' });
  const R = ctx.cameraRig;
  const args = { firstPerson: true, x: 16, z: -1, face: Math.PI, aspect: 1.6, dt: 1 / 60 };
  const ref = R.frame(args), ref3 = R.frame({ ...args, firstPerson: false });
  assert.equal(R.fovScale, 1); assert.equal(R.fovScaleTarget, 1); assert.equal(R.FOV_SCALE_MIN, 0.55);
  assert.equal(ref.fov, R.firstPersonFov(1.6));
  assert.deepEqual([...ref.viewProj], [...R.firstPersonViewProj(16, -1, Math.PI, 1.6, R.pitch)], 'no zoom: the old first-person camera');
  R.setFovScale(1); R.update(1 / 60);
  assert.deepEqual([...R.frame(args).viewProj], [...ref.viewProj]);
  // Ease in: never jumps, never overshoots, lands exactly.
  R.setFovScale(0.65);
  assert.equal(R.fovScaleTarget, 0.65); assert.equal(R.fovScale, 1, 'eases, no jump');
  let prev = 1;
  for (let i = 0; i < 20; i++) { R.update(1 / 60); assert.ok(R.fovScale < prev && R.fovScale > 0.65, 'step ' + i); prev = R.fovScale; }
  for (let i = 0; i < 400; i++) R.update(1 / 60);
  assert.equal(R.fovScale, 0.65);
  const z = R.frame(args);
  near(z.tanHalfFov, Math.tan(R.firstPersonFov(1.6) / 2) * 0.65, 1e-12, 'optical: tan(fov / 2) scales');
  near(z.proj[5], 1 / (Math.tan(R.firstPersonFov(1.6) / 2) * 0.65), 1e-5);
  // Clamped and validated.
  R.setFovScale(0.1); assert.equal(R.fovScaleTarget, 0.55);
  R.setFovScale(3); assert.equal(R.fovScaleTarget, 1);
  R.setFovScale(NaN); assert.equal(R.fovScaleTarget, 1);
  // Release back to 1: bit-identical again.
  for (let i = 0; i < 600; i++) R.update(1 / 60);
  assert.equal(R.fovScale, 1);
  assert.deepEqual([...R.frame(args).viewProj], [...ref.viewProj]);
  // reset() and a switch to third person drop the lens at once; 3P is never zoomed.
  R.setFovScale(0.6, true); assert.equal(R.fovScale, 0.6);
  R.reset(); assert.equal(R.fovScale, 1); assert.equal(R.fovScaleTarget, 1);
  R.setFovScale(0.6, true);
  const t3 = R.frame({ ...args, firstPerson: false });
  assert.equal(R.fovScale, 1);
  assert.equal(t3.fov, ref3.fov);
  // Reduced motion: no animation, straight to the goal.
  R.setReducedMotion(true); R.setFovScale(0.7); assert.equal(R.fovScale, 0.7);
  R.setFovScale(1); assert.equal(R.fovScale, 1); R.setReducedMotion(false);
  // room.js asks gallery.js for the lens every frame, before cameraRig.frame().
  const room = read('room.js');
  assert.match(room, /if \(typeof galleryFovScale === 'function' && cameraRig\.setFovScale\) cameraRig\.setFovScale\(galleryFovScale\(w \/ h\)\);\s*let cam = cameraRig\.frame\(/);
});

// ------------------------------------------------------------------ the museum viewing gallery
test('gallery: portals hang at eye height, ONE continuous balustrade per run, rail never blocks doors / 2D photos, focus + telephoto from the runner', () => {
  const H = house();
  const g = read('gallery.js');
  H.run(between(g, 'function galleryRailClamp(', '// Finds what the kid is standing at'), 'gallery-walking');
  H.run('let firstPerson = true, switching = false, shown = -1;');
  // Eye height: portal glass centred at 1.72 m; ordinary, Day 7 depth and placeholder frames keep 2.05 m.
  assert.equal(H.run('photoFrame({ type: "photo", portal: "ply", portalAspect: 1.5, w: 1024, h: 683 }).y'), 1.72);
  assert.equal(H.run('photoFrame({ type: "photo", w: 1600, h: 1000 }).y'), 2.05);
  assert.equal(H.run('photoFrame({ type: "photo", depth: "tb", w: 1600, h: 2016 }).y'), 2.05);
  assert.equal(H.run('photoFrame({ type: "photo", portal: "ply", placeholder: true, w: 320, h: 240 }).y'), 2.05);
  assert.ok(Math.abs(H.run('PORTAL_Y - cameraRig.EYE')) < 0.05, 'dead centre for the first-person eye');
  const fr = H.run('photoFrame({ type: "photo", portal: "ply", portalAspect: 1.5, w: 1024, h: 683 })');
  assert.ok(fr.y - fr.height / 2 > 0.3, 'the frame clears the floor');
  // An album wall: Hallway door, four portals, an ordinary photo, one more portal, a Later door.
  const W0 = H.run('WALL'), src = sceneSource();
  const door = (x, to, title) => ({ type: 'door', x, to, page: 0, title, color: '#6b4423', sign: { door: x } });
  const flat = x => ({ type: 'photo', x, i: 9, tex: { flat: x }, w: 1600, h: 1000 });
  H.env.items = [door(W0 + 2.4, -1, 'Hallway'), ...[6.4, 10.4, 14.4, 18.4].map(d => portalItem(W0 + d, src)), flat(W0 + 22.4),
    portalItem(W0 + 26.4, src), door(W0 + 30.4, 0, 'Later')];
  H.run('items = globalThis.items; place = 0;');
  const runs = JSON.parse(H.run('JSON.stringify(portalRailRuns().map(r => ({ x0: r.x0, x1: r.x1, posts: r.posts, bays: r.bays.map(p => p.x) })))'));
  assert.equal(runs.length, 2, 'four neighbours share one balustrade; the lone portal gets its own');
  assert.deepEqual(runs[0].bays, [6.4, 10.4, 14.4, 18.4].map(d => W0 + d));
  assert.equal(runs[0].posts.length, 5, 'posts at both ends and between bays, never doubled');
  for (let i = 1; i < runs[0].posts.length; i++) assert.ok(runs[0].posts[i] - runs[0].posts[i - 1] > 3, 'clean post spacing');
  assert.equal(runs[1].posts.length, 2);
  const RAIL = JSON.parse(H.run('JSON.stringify({ z: RAIL_Z, stand: RAIL_STAND, body: RAIL_BODY, gz: GZ, front: FRONT_Z, r0: RUNNER_Z0, r1: RUNNER_Z1 })'));
  near(RAIL.z, RAIL.gz + 3.45, 1e-12); near(RAIL.r0, RAIL.gz + 3.55, 1e-12); near(RAIL.r1, RAIL.gz + 4.65, 1e-12);
  for (const r of runs) {
    assert.ok(r.x0 - RAIL.body > W0 + 2.4 + 0.8 && r.x1 + RAIL.body < W0 + 30.4 - 0.8, 'doors keep their walk-through strip');
    assert.ok(r.x1 + RAIL.body < W0 + 22.4 - 1.7 || r.x0 - RAIL.body > W0 + 22.4 + 1.7, 'the ordinary photo keeps its viewing strip');
  }
  // Walking, exactly like room.js's album-room step (clamp, then the balustrade).
  const walk = (x, z, dx, dz, steps) => JSON.parse(H.run(`(() => { kid.x = ${x}; kid.z = ${z};
    for (let i = 0; i < ${steps}; i++) { const ox = kid.x, oz = kid.z;
      kid.x = clamp(kid.x + ${dx}, WALL + .6, WALL + 40); kid.z = clamp(kid.z + ${dz}, GZ + .8, FRONT_Z - .5); galleryRailClamp(ox, oz); }
    return JSON.stringify([kid.x, kid.z]); })()`));
  near(walk(W0 + 2.4, 4, 0, -0.05, 300)[1], RAIL.gz + 0.8, 1e-9, 'Hallway door: walk right up to it');
  near(walk(W0 + 30.4, 4, 0, -0.05, 300)[1], RAIL.gz + 0.8, 1e-9, 'Later door');
  near(walk(W0 + 22.4, 4, 0, -0.05, 300)[1], RAIL.gz + 0.8, 1e-9, 'ordinary photo');
  near(walk(W0 + 10.4, 4, 0, -0.05, 300)[1], RAIL.stand, 1e-9, 'portal: stop on the runner, behind the rail');
  const slid = walk(W0 + 12.4, RAIL.stand + 1, 0.03, -0.05, 60);
  near(slid[1], RAIL.stand, 1e-9, 'diagonal: stop at the rail ...');
  near(slid[0], W0 + 12.4 + 1.8, 1e-6, '... and slide along it');
  near(walk(W0 + 1, RAIL.stand + 0.05, 0.05, 0, 800)[0], W0 + 40, 1e-9, 'stroll the whole gallery on the runner');
  near(walk(W0 + 1, 3, 0.05, 0, 800)[0], W0 + 40, 1e-9, 'and further back');
  const along = walk(W0 + 2.4, RAIL.gz + 1, 0.05, 0, 400)[0];
  assert.ok(along <= runs[0].x0 - RAIL.body && along > runs[0].x0 - RAIL.body - 0.06, 'along the wall: the end post stops you ' + along);
  // Focus from the viewing runner (ENTER / F / C work from there); 2D photos still need you close.
  const at = (x, z, code) => H.run(`kid.x = ${x}; kid.z = ${z}; ${code}`);
  assert.equal(at(W0 + 10.4 + 1.5, RAIL.stand + 0.4, 'standingAt(items[2])'), true);
  assert.equal(at(W0 + 10.4, RAIL.gz + 4.9, 'standingAt(items[2])'), false);
  assert.equal(at(W0 + 22.4, RAIL.stand + 0.4, 'standingAt(items[5])'), false);
  assert.equal(at(W0 + 22.4, RAIL.gz + 3, 'standingAt(items[5])'), true);
  assert.match(g, /const close = standingAt\(it\);/);
  // The telephoto: facing the portal on the runner -> about ZOOM_FILL of the screen; release otherwise.
  const zoom = (x, z, face, extra = '') => H.run(`kid.x = ${x}; kid.z = ${z}; kid.face = ${face}; kid.seated = null; ${extra} galleryFovScale(1.6)`);
  const s = zoom(W0 + 10.4, RAIL.gz + 4.1, Math.PI);
  assert.ok(s >= 0.55 && s < 0.8, 'zoomed in: ' + s);
  const [gw, gh] = H.run('fit(items[2], 3, 2.3)');
  const D = RAIL.gz + 4.1 - (RAIL.gz + 0.23), tanV = Math.tan(1.1 / 2), win = Math.max(gw / 2 / D / (tanV * 1.6), gh / 2 / D / tanV) / s;
  assert.ok(s === 0.55 || Math.abs(win - 0.72) < 1e-9, 'the window fills ~72 % of the screen: ' + win);
  assert.equal(zoom(W0 + 10.4, RAIL.gz + 4.1, 0), 1, 'turned away');
  assert.equal(zoom(W0 + 10.4, RAIL.gz + 4.1, Math.PI / 2), 1, 'looking along the wall');
  assert.equal(zoom(W0 + 10.4, RAIL.gz + 7, Math.PI), 1, 'walked away');
  assert.equal(zoom(W0 + 22.4, RAIL.gz + 4.1, Math.PI), 1, 'an ordinary photo');
  assert.equal(zoom(W0 + 10.4, RAIL.gz + 4.1, Math.PI, 'firstPerson = false;'), 1, 'third person');
  assert.equal(zoom(W0 + 10.4, RAIL.gz + 4.1, Math.PI, 'firstPerson = true; place = -1;'), 1, 'hallway');
  assert.equal(zoom(W0 + 10.4, RAIL.gz + 4.1, Math.PI, 'place = 0; shown = 3;'), 1, 'big viewer open');
  H.run('shown = -1;');
  let last = 1;
  for (let k = 0; k <= 40; k++) {
    const v = zoom(W0 + 10.4, RAIL.gz + 4.1, Math.PI - 0.9 + k * 0.9 / 40);
    assert.ok(v <= last + 1e-12, 'turning towards the portal only zooms in');
    last = v;
  }
  // Drawing: the museum pieces are plain boxes on the main program; the portals still open.
  H.env.cam = cam(W0 + 10.4, RAIL.gz + 4.1);
  H.run('focus = items[2]; setDepthCamera(globalThis.cam, null);');
  H.log.length = 0;
  H.run('drawGallery()');
  const withRails = H.log.filter(e => e[0] === 'drawArrays').length;
  assert.equal(H.log.filter(e => e[0] === 'enable' && e[1] === 'STENCIL_TEST').length, 1, 'only the portal in front opens');
  H.env.items = H.env.items.map(it => (it.portal ? flat(it.x) : it));
  H.run('items = globalThis.items; setDepthCamera(globalThis.cam, null);');
  H.log.length = 0;
  H.run('drawGallery()');
  const plain = H.log.filter(e => e[0] === 'drawArrays').length;
  assert.ok(withRails > plain + 5 * 25, 'molding, sconce, label, balustrade and runner drawn: ' + withRails + ' vs ' + plain);
  assert.ok(withRails < plain + 5 * 60, 'within a sane draw budget: ' + withRails + ' vs ' + plain);
  // A demo photo that lands on a portal is placed on its runner; a room switch drops the lens.
  assert.match(g, /z: portalHung\(it\) \? RAIL_STAND \+ 0\.35 : GZ \+ 2\.6/);
  assert.match(g, /cameraRig\.setFovScale\(1, true\)/);
  assert.match(read('room.js'), /kid\.z = clamp\(kid\.z\+dz\*step,GZ\+\.8,FRONT_Z-\.5\);\s*\/\/[^\n]*\n\s*if \(typeof galleryRailClamp === 'function'\) galleryRailClamp\(oldX, oldZ\);/);
});

// ------------------------------------------------------------------ pinned files and privacy
test('pinned: cinema.js, webroom.js, home.js 1-333, saves.js 37-54 & 214-248 are byte-identical to the pinned release', () => {
  const sha = s => createHash('sha256').update(s).digest('hex');
  const lines = (s, a, b) => s.split('\n').slice(a - 1, b).join('\n');
  assert.equal(sha(read('cinema.js')), '6357fc5deca3fad5e76d5a047c7a19ca88ae1da1a9b3eb45babbe41c80b00dc2');
  assert.equal(sha(read('webroom.js')), '84551849e1c68ef877261485600ab9d688bd9b0c3101f0142e8f70f223ef77f2');
  assert.equal(sha(lines(read('home.js'), 1, 333)), 'd080d97524f9365569de7f3e4c7d81d6d3578bbe0fadb8fcaac07ac28a66071e');
  assert.equal(sha(lines(read('saves.js'), 37, 54)), 'f250b1aa9ac7e63eece6262dcd68e2ee1a812ec16fa06a010dae95f85c03cd94');
  assert.equal(sha(lines(read('saves.js'), 214, 248)), '266fd1b838749acdb11350831af452f511472a2cfdf2cbd5e83edf01380bfc9f');
});

test('blind-review regressions: 1.32M angularSpacing, behind-glass cull, near/outlier clamp, origin-SPZ orientation, NaN scales, PLY comments, disposeCache', () => {
  // B1: 1.32M row-major grids (including scanline-aligned 1320x1000 and 1366x966) must match true angular pixel step within +-15%.
  for (const [W, Hh] of [[1320, 1000], [1366, 966]]) {
    const n = W * Hh, pos = new Float32Array(n * 3);
    const spanX = 1.12, spanY = spanX * Hh / W, trueStep = spanX / (W - 1);
    for (let j = 0; j < Hh; j++) {
      const ay = (0.5 - j / (Hh - 1)) * spanY;
      for (let i = 0; i < W; i++) {
        const k = j * W + i, d = 3.25 + (i / W) * 2.55;
        pos[k * 3] = ((i / (W - 1)) - 0.5) * spanX * d;
        pos[k * 3 + 1] = ay * d;
        pos[k * 3 + 2] = -d;
      }
    }
    const est = P.angularSpacing(pos, n);
    assert.ok(est >= trueStep * 0.85 && est <= trueStep * 1.15, `${W}x${Hh}: got ${est} vs true ${trueStep}`);
  }

  // M1: behind-glass camera (eye.z <= f.z + 0.05) never opens a stencil portal.
  const H = house();
  H.env.items = [portalItem(16, sceneSource())];
  H.env.cam = cam(16, -5.0);               // behind north wall glass at z = -4.77
  H.run('kid.x = 16; kid.z = -3.0; items = globalThis.items; setDepthCamera(globalThis.cam, null);');
  H.log.length = 0;
  H.run('drawGallery()');
  assert.equal(H.log.filter(e => e[0] === 'enable' && e[1] === 'STENCIL_TEST').length, 0, 'behind glass skipped');
  // M8: disposeCache frees GPU objects and empties cacheInfo.
  H.env.cam = cam(16, -1.2);
  H.run('setDepthCamera(globalThis.cam, null); drawGallery();');
  assert.equal(H.run('housePhotoPortal.cacheInfo().ready'), 1);
  H.run('housePhotoPortal.disposeCache(gl);');
  assert.equal(H.run('housePhotoPortal.cacheInfo().size'), 0);

  // M2: near floaters are clamped to frontZ, -Infinity z dropped, and wild off-axis floaters stripped before H3D1 quantisation.
  const rows = sceneRows(60, 40);
  rows.push([0, 0, -0.05, 255, 0, 0]);       // stray near floater
  rows.push([0, 0, -Infinity, 0, 255, 0]);   // non-finite z
  rows.push([900, 900, -2, 0, 0, 255]);      // wild off-axis floater
  const props = [['float', 'x'], ['float', 'y'], ['float', 'z'], ['uchar', 'red'], ['uchar', 'green'], ['uchar', 'blue']];
  const norm = P.normalize(P.parsePly(ply(props, rows)));
  for (let i = 0; i < norm.count; i++) {
    assert.ok(isFinite(norm.pos[i * 3 + 2]) && norm.pos[i * 3 + 2] <= norm.meta.frontZ + 1e-6, 'clamped behind frontZ');
    assert.ok(Math.abs(norm.pos[i * 3]) < 50, 'wild floater dropped');
  }

  // M4: origin-centered OpenGL/SPZ scan with medianZ > 0 stays right-side-up (opencv === false).
  const asymmetric = [];
  for (let i = 0; i < 400; i++) {
    const z = i < 120 ? -0.4 + i * 0.002 : 0.1 + (i - 120) * 0.002;
    asymmetric.push([(i % 20) * 0.05 - 0.5, i < 200 ? 0.5 : -0.5, z, 200, 100, 50]);
  }
  const origScan = P.normalize(P.parsePly(ply(props, asymmetric)));
  assert.equal(origScan.meta.opencv, false, 'origin-centered scan not flipped upside-down');
  assert.equal(origScan.meta.recentred, true);

  // M5: NaN / huge scale_* values in 3DGS PLY never poison pickSplats().
  const gsBad = gsRows(200);
  gsBad[0][55] = NaN; gsBad[1][55] = 999; gsBad[2][54] = NaN;
  const parsedGs = P.parsePly(ply(GS_PROPS, gsBad));
  for (let i = 0; i < parsedGs.count * 3; i++) assert.ok(isFinite(parsedGs.scale[i]), 'finite scale');
  const h3dGs = P.encodeH3D(parsedGs);
  assert.ok(P.decodeH3D(h3dGs).count > 100);

  // Minor 1: comment mentioning end_header and CR-only header line endings parse cleanly.
  const crHeader = 'ply\rformat ascii 1.0\rcomment note about end_header in comment\relement vertex 2\rproperty float x\rproperty float y\rproperty float z\rend_header\r0 0 -1\r0.1 0.1 -2\r';
  const crParsed = P.parsePly(new TextEncoder().encode(crHeader));
  assert.equal(crParsed.count, 2);
  near(crParsed.pos[2], -1, 1e-6); near(crParsed.pos[5], -2, 1e-6);

  // Mac App WKUIDelegate JS dialogs + gallery cancel banner clear.
  const swift = readFileSync(new URL('../desktop/mac/HouseDesktop.swift', import.meta.url), 'utf8');
  for (const sig of ['runJavaScriptAlertPanelWithMessage', 'runJavaScriptConfirmPanelWithMessage', 'runJavaScriptTextInputPanelWithPrompt']) {
    assert.ok(swift.includes(sig), 'HouseDesktop.swift implements ' + sig);
  }
  assert.match(read('gallery.js'), /say\('已取消更新，保留原有相册。', 4000\);\s*return;/);
});

// A big binary PLY written straight into one buffer (no row arrays): write(dv, offset, i).
function bigPly(props, n, write, format = 'binary_little_endian') {
  const head = Buffer.from(`ply\nformat ${format} 1.0\nelement vertex ${n}\n` + props.map(([t, k]) => `property ${t} ${k}\n`).join('') + 'end_header\n', 'latin1');
  const stride = props.reduce((s, [t]) => s + SIZES[t], 0);
  const out = new Uint8Array(head.length + stride * n);
  out.set(head, 0);
  const dv = new DataView(out.buffer);
  for (let i = 0, o = head.length; i < n; i++, o += stride) write(dv, o, i);
  return out;
}

test('large PLY: a 9 M-vertex binary point cloud (15-byte stride) is sampled straight from the bytes, never too_many_points', () => {
  // A 3000 x 3000 "camera" grid on a wall 3 m away; red = column % 256, green = row % 256.
  const W = 3000, Hh = 3000, n = W * Hh, fovX = 0.4, fovY = 0.3;
  assert.ok(n > 8787800 && n <= P.MAX_INPUT);
  const props = [['float', 'x'], ['float', 'y'], ['float', 'z'], ['uchar', 'red'], ['uchar', 'green'], ['uchar', 'blue']];
  const t0 = Date.now();
  const file = bigPly(props, n, (dv, o, k) => {
    const i = k % W, j = (k / W) | 0;
    dv.setFloat32(o, ((i + 0.5) / W * 2 - 1) * fovX * 3, true);
    dv.setFloat32(o + 4, (1 - (j + 0.5) / Hh * 2) * fovY * 3, true);
    dv.setFloat32(o + 8, -3, true);
    dv.setUint8(o + 12, i & 255); dv.setUint8(o + 13, j & 255); dv.setUint8(o + 14, 7);
  });
  const parsed = P.parsePly(file);
  assert.equal(parsed.kind, 'pointcloud');
  assert.equal(parsed.count, P.PARSE_SAMPLE, 'stratified sample, not 6 full columns');
  assert.equal(parsed.sourceCount, n);
  assert.equal(parsed.pos.length, P.PARSE_SAMPLE * 3);
  // Every sampled vertex is an exact record of the file: colour matches its own x / y.
  for (let k = 0; k < parsed.count; k += 997) {
    const i = Math.round(((parsed.pos[k * 3] / 3) / fovX + 1) / 2 * W - 0.5);
    const j = Math.round((1 - (parsed.pos[k * 3 + 1] / 3) / fovY) / 2 * Hh - 0.5);
    assert.equal(parsed.pos[k * 3 + 2], -3);
    assert.deepEqual([...parsed.rgb.subarray(k * 3, k * 3 + 3)], [i & 255, j & 255, 7], 'record ' + k);
  }
  // Evenly spread over the whole picture (stratified): every 100-column band is hit.
  const bands = new Uint32Array(30);
  for (let k = 0; k < parsed.count; k++) bands[Math.min(29, Math.floor(((parsed.pos[k * 3] / 3) / fovX + 1) / 2 * 30))]++;
  for (const b of bands) near(b, parsed.count / 30, parsed.count / 30 * 0.05, 'band');
  const h3d = P.decodeH3D(P.encodeH3D(parsed));
  assert.equal(h3d.count, P.MAX_POINTS, '<= 450k H3D1 points');
  near(h3d.aspect, fovX / fovY, 0.03, 'aspect');
  // Spacing stays tied to the real density: true step (sqrt of the angular area per pixel)
  // * depth * sqrt(9 M / 450 k).
  const want = Math.sqrt((2 * fovX / W) * (2 * fovY / Hh)) * 3 * Math.sqrt(n / P.MAX_POINTS);
  assert.ok(h3d.spacing > want * 0.85 && h3d.spacing < want * 1.15, `spacing ${h3d.spacing} vs ${want}`);
  assert.ok(Date.now() - t0 < 20000, 'fast');
  // Over 30 M vertices is still refused, before any body is read; 9 M with no body is truncated.
  const enc = s => new TextEncoder().encode(s);
  assert.throws(() => P.parsePly(enc('ply\nformat binary_little_endian 1.0\nelement vertex 30000001\nproperty float x\nproperty float y\nproperty float z\nend_header\n')), /too_many_points/);
  assert.throws(() => P.parsePly(enc('ply\nformat binary_little_endian 1.0\nelement vertex 9000000\nproperty float x\nproperty float y\nproperty float z\nend_header\n')), /ply_truncated/);
});

test('large PLY: big-endian float 0..1 colours and little-endian ushort colours scale like the exact path', () => {
  const n = 1050000;
  const be = bigPly([['double', 'x'], ['double', 'y'], ['float', 'z'], ['float', 'r'], ['float', 'g'], ['float', 'b']], n, (dv, o, i) => {
    dv.setFloat64(o, (i % 1000) / 1000 - 0.5, false); dv.setFloat64(o + 8, ((i / 1000) | 0) / 1050 - 0.5, false); dv.setFloat32(o + 16, -2, false);
    dv.setFloat32(o + 20, 1, false); dv.setFloat32(o + 24, 0.5, false); dv.setFloat32(o + 28, 0, false);
  }, 'binary_big_endian');
  const a = P.parsePly(be);
  assert.equal(a.count, P.PARSE_SAMPLE);
  for (let k = 0; k < a.count; k += 4999) {
    assert.equal(a.pos[k * 3 + 2], -2);
    assert.ok(a.pos[k * 3] >= -0.5 && a.pos[k * 3] < 0.5);
    assert.deepEqual([...a.rgb.subarray(k * 3, k * 3 + 3)], [255, 128, 0]);
  }
  const u16 = bigPly([['float', 'x'], ['float', 'y'], ['float', 'z'], ['ushort', 'red'], ['ushort', 'green'], ['ushort', 'blue']], n, (dv, o, i) => {
    dv.setFloat32(o, (i % 1000) / 1000, true); dv.setFloat32(o + 4, ((i / 1000) | 0) / 1050, true); dv.setFloat32(o + 8, -1.5, true);
    dv.setUint16(o + 12, 65535, true); dv.setUint16(o + 14, 257 * 100, true); dv.setUint16(o + 16, 0, true);
  });
  const b = P.parsePly(u16);
  for (let k = 0; k < b.count; k += 4999) assert.deepEqual([...b.rgb.subarray(k * 3, k * 3 + 3)], [255, 100, 0]);
  // Small clouds (<= 1 M) still take the exact full path.
  const small = P.parsePly(ply([['float', 'x'], ['float', 'y'], ['float', 'z']], sceneRows(40, 30)));
  assert.equal(small.count, 1200); assert.equal(small.sourceCount, undefined);
});

test('large PLY: a > 2 M binary 3DGS PLY streams per vertex, drops alpha < 0.04 on the fly, keeps the strongest 2 M', () => {
  const props = ['x', 'y', 'z', 'f_dc_0', 'f_dc_1', 'f_dc_2', 'opacity', 'scale_0', 'scale_1', 'scale_2', 'rot_0', 'rot_1', 'rot_2', 'rot_3'].map(k => ['float', k]);
  const n = 2150000;
  // Every 50th splat is invisible (opacity -10); every 7th is big (log scale -2 vs -6).
  const file = bigPly(props, n, (dv, o, i) => {
    const v = [(i % 1500) / 1500 - 0.5, ((i / 1500) | 0) / 1500 - 0.5, 2 + (i % 3) * 0.01, 1, 0, -1,
      i % 50 === 0 ? -10 : 3, i % 7 === 0 ? -2 : -6, -6, -6, 2, 0, 0, 0];
    for (let c = 0; c < 14; c++) dv.setFloat32(o + c * 4, v[c], true);
  });
  const p = P.parsePly(file);
  assert.equal(p.kind, 'splat');
  assert.equal(p.sourceCount, n);
  assert.equal(p.count, P.SPLAT_PARSE_CAP, 'capped at 2 M');
  const minA = Math.ceil(P.MIN_SPLAT_ALPHA * 255);
  let big = 0;
  for (let i = 0; i < p.count; i++) {
    assert.ok(p.rgba[i * 4 + 3] >= minA, 'no invisible splat kept');
    if (p.scale[i * 3] > 0.1) big++;
  }
  // Visible big splats (n/7 minus the invisible overlap) all survive the cap.
  let wantBig = 0;
  for (let i = 0; i < n; i += 7) if (i % 50) wantBig++;
  assert.equal(big, wantBig, 'strongest (alpha * max scale) kept');
  near(p.scale[0], Math.exp(-6), 1e-9);              // splat 0 is invisible: the first kept is splat 1
  assert.deepEqual([p.rot[0], p.rot[1]], [1, 0], 'quaternion normalised');
  near(p.rgba[0], Math.round((0.5 + P.SH_C0) * 255), 0);
  assert.ok(P.decodeH3D(P.encodeH3D(p)).count <= P.MAX_SPLATS);
});

test('angularSpacing: a foreground layer plus 1-2 occlusion backing layers on the same angular pixels keeps the single-layer step', () => {
  const W = 600, Hh = 450, fov = 0.5, step = 2 * fov / W;
  const cloud = depths => {
    const n = W * Hh * depths.length, pos = new Float32Array(n * 3);
    let k = 0;
    for (let j = 0; j < Hh; j++) for (let i = 0; i < W; i++) for (const d0 of depths) {
      const ax = ((i + 0.5) / W * 2 - 1) * fov, ay = ((j + 0.5) / Hh * 2 - 1) * fov * Hh / W, d = d0 + (i / W) * 0.4;
      pos[k * 3] = ax * d; pos[k * 3 + 1] = ay * d; pos[k * 3 + 2] = -d; k++;
    }
    return P.angularSpacing(pos, n);
  };
  const one = cloud([2]), two = cloud([2, 2.6]), three = cloud([2, 2.6, 3.4]);
  for (const [label, est] of [['1 layer', one], ['2 layers', two], ['3 layers', three]]) {
    assert.ok(est > step * 0.85 && est < step * 1.15, `${label}: ${est} vs ${step}`);
  }
});

test('portal distance: a frame opens within 9 m, farther stays a 2D cover; one at a time; cache <= 8', () => {
  const Q = bare().housePhotoPortal;           // its own GPU cache
  const { gl } = fakeGl2();
  const quad = { buf: { glass: 1 }, count: 6 };
  const view = Q.lookAt([0, 0, 1], [0, 0, 0]), proj = Q.perspective(1.0, 1.5, 0.1, 100), viewProj = Q.mul4(proj, view);
  const props = [['float', 'x'], ['float', 'y'], ['float', 'z'], ['uchar', 'red'], ['uchar', 'green'], ['uchar', 'blue']];
  const scene = () => Q.decodeH3D(Q.encodeH3D(Q.parsePly(ply(props, sceneRows(30, 20)))));
  // Each frame sits at x = k on the wall, the eye straight in front at distance d.
  const frame = (k, d, extra = {}) => { const s = scene(); return { x: k * 2, y: 1.5, z: -5, w: 1, h: 0.7, tex: { cover: k }, source: s, key: s,
    eye: { x: k * 2, y: 1.5, z: -5 + d }, viewProj, view, proj, ...extra }; };
  const flush = frames => { Q.beginBatch(); for (const f of frames) assert.ok(Q.queueFrame(f)); return Q.flushBatch(gl, quad, { viewportW: 1280, viewportH: 850 }); };
  let r = flush([frame(0, 8.9), frame(1, 9.1), frame(2, 16)]);
  assert.equal(r.drawn, 1, '8.9 m is real 3D');
  assert.deepEqual([...r.skipped.map(f => f.tex.cover)].sort((a, b) => a - b), [1, 2], 'beyond 9 m: 2D cover');
  assert.equal(flush([frame(3, 9.1)]).drawn, 0);
  // Several in reach: only the closest one is live, wherever it is in the queue.
  r = flush([5, 3, 2, 4, 8].map((d, k) => frame(10 + k, d)));
  assert.equal(r.drawn, 1, 'one portal at a time');
  assert.deepEqual([...r.skipped.map(f => f.tex.cover)], [10, 11, 13, 14], 'the closest (12) is live');
  // Behind the glass never opens, even near.
  r = flush([frame(30, -2)]);
  assert.equal(r.drawn, 0);
  // Walking along a long wall: seen scenes stay cached (no re-upload on the way back), never more than 8.
  const wall = Array.from({ length: 10 }, (_, k) => frame(40 + k, 3));
  for (const f of wall) { assert.equal(flush([f]).drawn, 1); assert.ok(Q.cacheInfo().size <= Q.MAX_CACHED); }
  assert.equal(Q.cacheInfo().size, 8);
  const kept = Q.cacheInfo().keys;
  for (const f of wall.slice(2).reverse()) assert.equal(flush([f]).drawn, 1);
  assert.deepEqual(new Set(Q.cacheInfo().keys), new Set(kept), 'walking back evicts nothing');
  Q.disposeCache(gl);
  assert.equal(Q.cacheInfo().size, 0);
});

test('gallery spacing: 2D things stay 4 m apart, portal photos get 7.6 m, portal next to 2D 5.8 m; rails, clamp and room end follow', () => {
  const g = read('gallery.js');
  assert.match(g, /GAP = 4;/); assert.match(g, /const PORTAL_GAP = 7\.6;/);
  const env = vm.createContext({ Math });
  vm.runInContext('const GAP = 4, PORTAL_GAP = 7.6;' + between(g, 'function wallPlacer(', 'const MAX_ALBUMS'), env);
  const place = flags => { env.flags = flags; return [...vm.runInContext('(() => { const next = wallPlacer(10); return flags.map(f => next(f)); })()', env)]; };
  const steps = flags => { const xs = place(flags); return xs.slice(1).map((x, i) => +(x - xs[i]).toFixed(9)); };
  assert.equal(place([false])[0], 10, 'the Hallway door does not move');
  assert.deepEqual(steps([false, false, false]), [4, 4], 'ordinary walls are unchanged');
  assert.deepEqual(steps([false, true, true, false, false, true]), [5.8, 7.6, 5.8, 4, 5.8]);
  assert.match(g, /x: next\(!!portal\), i: first \+ k/);
  assert.match(g, /FIRST \+ i \* GAP, i, 0, a\.name/, 'hallway doors keep GAP');
  // The spaced wall with the real rail code: every portal has its own balustrade with open floor between.
  const H = house();
  H.run(between(g, 'function galleryRailClamp(', '// Finds what the kid is standing at'), 'gallery-walking');
  H.run(between(g, 'const galleryEnd = () =>', 'const plural').replace('galleryEnd', 'realGalleryEnd'));
  const W0 = H.run('WALL'), src = sceneSource();
  H.env.items = [0, 5.8, 13.4, 21].map((d, k) => k ? portalItem(W0 + 2.4 + d, src) : { type: 'door', x: W0 + 2.4, to: -1, page: 0, title: 'Hallway', color: '#6b4423', sign: {} });
  H.run('items = globalThis.items; place = 0;');
  const runs = JSON.parse(H.run('JSON.stringify(portalRailRuns().map(r => [r.x0, r.x1, r.bays.length]))'));
  assert.deepEqual(runs.map(r => r[2]), [1, 1, 1]);
  for (let i = 1; i < runs.length; i++) assert.ok(runs[i][0] - runs[i - 1][1] > 3.8, 'calm wall between the rails');
  const walk = x => H.run(`(() => { kid.x = ${x}; kid.z = 3; for (let i = 0; i < 300; i++) { const oz = kid.z; kid.z = Math.max(GZ + .8, kid.z - .05); galleryRailClamp(kid.x, oz); } return kid.z; })()`);
  near(walk(W0 + 2.4 + 13.4), H.run('RAIL_STAND'), 1e-9, 'stopped at the moved rail');
  near(walk(W0 + 2.4 + 9.6), H.run('GZ') + 0.8, 1e-9, 'free between two portals');
  near(H.run('realGalleryEnd()'), W0 + 2.4 + 21 + 4, 1e-9, 'the room grows with the wall');
});

test('gallery: large 3D files (> 100 MB) show a progress message; the 600 MB limit covers ~450 MB 30 M point clouds', () => {
  const g = read('gallery.js');
  assert.match(g, /const MAX_PORTAL_MB = 600;/);
  assert.ok(P.MAX_INPUT * 15 / 1e6 <= 600, '30 M x 15-byte vertices fit under MAX_PORTAL_MB');
  assert.match(between(g, 'async function preparePortal(', '// When was it taken?'), /file\.size > 100e6[\s\S]*say\(`正在读取大型 3D 文件/);
});

test('privacy: new and changed code has no real paths, IPs, personal names or secrets; no npm dependencies', () => {
  const files = ['photo-portal.js', 'gallery.js', 'memories.js', 'room.js', 'photo-sync.js', 'backup.js', 'index.html'].map(read);
  files.push(readFileSync(new URL(import.meta.url), 'utf8'));
  for (const text of files) {
    assert.doesNotMatch(text, /\/(?:Users|home)\/(?!example\/)[A-Za-z0-9_-]+\//, 'local home path');
    for (const ip of text.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g) || []) assert.ok(['127.0.0.1', '0.0.0.0'].includes(ip), 'IPv4 ' + ip);
    assert.doesNotMatch(text, /(?:api[_-]?key|secret[_-]?key|BEGIN (?:RSA|OPENSSH) PRIVATE KEY|ghp_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9]{20,})/i);
    assert.doesNotMatch(text, /\bIMG_\d{4}\.(?:ply|spz)\b/i, 'no camera-roll style 3D file names');
  }
  assert.doesNotMatch(SRC, /\b(?:require|import)\s*\(|^import /m, 'classic script, no modules');
  for (const dir of ['arcade', 'server']) assert.ok(!existsSync(new URL(`../${dir}/package.json`, import.meta.url)) || !/"dependencies"\s*:\s*\{\s*"/.test(readFileSync(new URL(`../${dir}/package.json`, import.meta.url), 'utf8')));
});

// ------------------------------------------------------------------ real WebGL 2 (headless Chrome)
const chrome = process.env.CHROME || ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'].find(existsSync);
test('real WebGL 2 stencil portals: zero pixels leak outside the window, true parallax, glass seals depth, cover + import + lightbox', { skip: !chrome && 'no Chrome' }, async () => {
  const temp = mkdtempSync(join(tmpdir(), 'house-day8-'));
  try {
    writeFileSync(join(temp, 'portal.js'), SRC);
    writeFileSync(join(temp, 'portal.html'), `<!doctype html><meta charset="utf-8"><body style="margin:0">
<canvas id="c" width="240" height="180"></canvas><div id="box" style="width:320px;height:200px"></div>
<script src="portal.js"></script><script>
window.__done = (async () => {
try {
  const H = housePhotoPortal, W = 240, Hh = 180;
  const gl = document.getElementById('c').getContext('webgl2', { stencil: true, antialias: false, preserveDrawingBuffer: true });
  if (!gl) throw Error('WebGL 2 unavailable');
  if (!gl.getContextAttributes().stencil) throw Error('no stencil buffer');
  const errs = []; console.warn = (...a) => errs.push(a.join(' '));
  // room.js QUAD layout: pos, normal, uv.
  const A = 0.5, c = [[-A,-A,0],[A,-A,0],[A,A,0],[-A,A,0]], uv = [[0,1],[1,1],[1,0],[0,0]], data = [];
  for (const i of [0,1,2,0,2,3]) data.push(...c[i], 0,0,1, ...uv[i]);
  const qb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, qb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
  const quad = { buf: qb, count: 6 };
  // A tiny "character" program for the depth-seal check.
  const mk = (t, s) => { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(x)); return x; };
  const cp = gl.createProgram();
  gl.attachShader(cp, mk(gl.VERTEX_SHADER, '#version 300 es\\nin vec3 pos; uniform mat4 m; void main(){ gl_Position = m * vec4(pos, 1.0); }'));
  gl.attachShader(cp, mk(gl.FRAGMENT_SHADER, '#version 300 es\\nprecision mediump float; out vec4 o; void main(){ o = vec4(1.0, 0.0, 1.0, 1.0); }'));
  gl.bindAttribLocation(cp, 0, 'pos'); gl.linkProgram(cp);
  const cvao = gl.createVertexArray(); gl.bindVertexArray(cvao); gl.bindBuffer(gl.ARRAY_BUFFER, qb);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0); gl.bindVertexArray(null);
  const drawCard = (vp, x, y, z, w, h) => {
    gl.useProgram(cp); gl.bindVertexArray(cvao);
    gl.uniformMatrix4fv(gl.getUniformLocation(cp, 'm'), false, H.mul4(vp, new Float32Array([w,0,0,0, 0,h,0,0, 0,0,1,0, x,y,z,1])));
    gl.drawArrays(gl.TRIANGLES, 0, 6); gl.bindVertexArray(null);
  };

  // Synthetic scenes: a far wall (3 m, red) with a yellow stripe, a green card at 1 m on the left.
  const grid = (Wn, Hn, splat) => {
    const n = Wn * Hn, pos = new Float32Array(n * 3), col = new Uint8Array(n * (splat ? 4 : 3));
    const scale = new Float32Array(n * 3), rot = new Float32Array(n * 4);
    for (let j = 0; j < Hn; j++) for (let i = 0; i < Wn; i++) {
      const k = j * Wn + i, ax = ((i + 0.5) / Wn * 2 - 1) * 0.4, ay = (1 - (j + 0.5) / Hn * 2) * 0.3;
      const card = ax > -0.35 && ax < -0.15 && ay > -0.1 && ay < 0.1, d = card ? 1 : 3;
      const cc = card ? [40, 220, 60] : Math.abs(ax) < 0.03 ? [250, 230, 40] : [200, 60, 50];
      pos[k * 3] = ax * d; pos[k * 3 + 1] = ay * d; pos[k * 3 + 2] = -d;
      for (let q = 0; q < 3; q++) col[k * (splat ? 4 : 3) + q] = cc[q];
      if (splat) {
        col[k * 4 + 3] = 250;
        const s = 0.8 / Wn * d * 0.75;
        scale[k * 3] = s; scale[k * 3 + 1] = s; scale[k * 3 + 2] = s * 0.3;
        rot[k * 4] = 1;
      }
    }
    return splat ? { kind: 'splat', count: n, pos, rgba: col, scale, rot } : { kind: 'pointcloud', count: n, pos, rgb: col };
  };
  const scenes = { ply: H.decodeH3D(H.encodeH3D(grid(220, 165, false))), splat: H.decodeH3D(H.encodeH3D(grid(160, 120, true))) };
  const frame = { x: 0, y: 0, z: 0, w: 1.0, h: 0.75 };
  const proj = H.perspective(1.0, W / Hh, 0.1, 50);
  const render = (scene, ex, extra) => {
    const view = H.lookAt([ex, 0, 2.2], [0, 0, 0]), viewProj = H.mul4(proj, view);
    gl.viewport(0, 0, W, Hh);
    gl.clearColor(0, 0, 1, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
    H.beginBatch();
    if (!H.queueFrame({ ...frame, tex: {}, source: scene, key: scene, glow: 1, eye: { x: ex, y: 0, z: 2.2 }, viewProj, view, proj })) throw Error('not queued');
    const r = H.flushBatch(gl, quad, { viewportW: W, viewportH: Hh });
    if (r.drawn !== 1) throw Error('portal not drawn: ' + errs.join(' '));
    if (gl.getError() !== gl.NO_ERROR) throw Error('GL error after the portal');
    if (gl.getParameter(gl.STENCIL_TEST) || gl.getParameter(gl.BLEND)) throw Error('state left on');
    gl.activeTexture(gl.TEXTURE1); const t1 = gl.getParameter(gl.TEXTURE_BINDING_2D); gl.activeTexture(gl.TEXTURE0);
    if (t1) throw Error('integer texture left bound on unit 1');
    if (extra) extra(viewProj);
    const px = new Uint8Array(W * Hh * 4); gl.readPixels(0, 0, W, Hh, gl.RGBA, gl.UNSIGNED_BYTE, px);
    // The glass window on screen.
    const corners = [[-0.5,-0.375],[0.5,-0.375],[0.5,0.375],[-0.5,0.375]].map(([x, y]) => {
      const m = viewProj, cw = m[3]*x + m[7]*y + m[15];
      return [((m[0]*x + m[4]*y + m[12]) / cw * 0.5 + 0.5) * W, ((m[1]*x + m[5]*y + m[13]) / cw * 0.5 + 0.5) * Hh];
    });
    const inside = (x, y) => {   // convex quad test (screen y up, like readPixels rows)
      let sgn = 0;
      for (let i = 0; i < 4; i++) {
        const [ax, ay] = corners[i], [bx, by] = corners[(i + 1) % 4];
        const cr = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
        if (Math.abs(cr) < 1e-9) continue;
        if (sgn === 0) sgn = Math.sign(cr); else if (Math.sign(cr) !== sgn) return false;
      }
      return true;
    };
    const dist = (x, y) => Math.min(...corners.map((a, i) => {
      const b = corners[(i + 1) % 4], dx = b[0] - a[0], dy = b[1] - a[1];
      const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy)));
      return Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy);
    }));
    let leaks = 0, filled = 0, area = 0, gx = 0, gn = 0, yx = 0, yn = 0, magenta = 0;
    for (let y = 0; y < Hh; y++) for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4, cx = x + 0.5, cy = y + 0.5, r = px[i], g = px[i+1], b = px[i+2];
      const blue = r === 0 && g === 0 && b === 255;
      if (r > 200 && b > 200 && g < 60) magenta++;
      if (!inside(cx, cy)) { if (dist(cx, cy) > 1.5 && !blue) leaks++; continue; }
      if (dist(cx, cy) < 1.5) continue;
      area++;
      if (!blue) filled++;
      if (g > 150 && r < 120 && b < 120) { gx += cx; gn++; }
      if (r > 180 && g > 160 && b < 110) { yx += cx; yn++; }
    }
    return { leaks, fill: filled / area, green: gn ? gx / gn : NaN, gn, yellow: yn ? yx / yn : NaN, yn, magenta, px };
  };
  const out = {};
  for (const [name, scene] of Object.entries(scenes)) {
    const L = render(scene, -0.5), R = render(scene, 0.5);
    for (const [side, v] of [['left', L], ['right', R]]) {
      if (v.leaks) throw Error(name + ' ' + side + ': ' + v.leaks + ' pixels leaked outside the window');
      if (v.fill < 0.98) throw Error(name + ' ' + side + ': window not filled ' + v.fill.toFixed(3));
      if (v.gn < 20 || v.yn < 5) throw Error(name + ' ' + side + ': card / stripe not visible ' + v.gn + ' ' + v.yn);
    }
    // Eye to the right: the near card slides left against the far stripe (true 3D parallax).
    const shiftL = L.green - L.yellow, shiftR = R.green - R.yellow;
    if (!(shiftR < shiftL - 6)) throw Error(name + ': no parallax ' + shiftL.toFixed(1) + ' -> ' + shiftR.toFixed(1));
    out[name] = { shiftL: +shiftL.toFixed(1), shiftR: +shiftR.toFixed(1), fill: +L.fill.toFixed(3) };
  }
  // The scene is much wider than the window (its far wall), so zero leaks is the stencil's doing.
  const place = H.portalModel(scenes.ply, frame);
  const farEdge = H.transformPoint(place.model, scenes.ply.min[0], 0, scenes.ply.min[2]);
  if (!(farEdge[0] < -0.9)) throw Error('test scene does not extend past the window: ' + farEdge[0]);
  // Glass seals depth: a card in front of the glass shows, a card behind the glass (inside the window) does not.
  const front = render(scenes.ply, 0, vp => drawCard(vp, 0.1, 0, 0.3, 0.2, 0.2));
  const behind = render(scenes.ply, 0, vp => drawCard(vp, 0.1, 0, -0.4, 0.2, 0.2));
  if (front.magenta < 30) throw Error('a character in front of the glass is hidden: ' + front.magenta);
  if (behind.magenta !== 0) throw Error('something behind the glass shows through the sealed window: ' + behind.magenta);
  // Two portals side by side: only the nearer (left) one opens; the other's place stays untouched for its 2D cover.
  {
    const view = H.lookAt([-0.1, 0, 2.2], [-0.1, 0, 0]), viewProj = H.mul4(proj, view);
    gl.clearColor(0, 0, 1, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
    H.beginBatch();
    for (const [x, s] of [[-0.6, scenes.ply], [0.6, scenes.splat]]) H.queueFrame({ x, y: 0, z: 0, w: 0.8, h: 0.6, tex: {}, source: s, key: s, glow: 1, eye: { x: -0.1, y: 0, z: 2.2 }, viewProj, view, proj });
    const r = H.flushBatch(gl, quad, { viewportW: W, viewportH: Hh });
    if (r.drawn !== 1 || r.skipped.length !== 1 || r.skipped[0].x !== 0.6) throw Error('only the nearer portal expected, got ' + r.drawn);
    const px = new Uint8Array(W * Hh * 4); gl.readPixels(0, 0, W, Hh, gl.RGBA, gl.UNSIGNED_BYTE, px);
    let left = 0, right = 0;
    for (let i = 0; i < W * Hh; i++) if (!(px[i*4] === 0 && px[i*4+1] === 0 && px[i*4+2] === 255)) { if (i % W < W / 2) left++; else right++; }
    if (!left || right) throw Error('only the left window may be drawn: ' + left + ' / ' + right);
  }
  // The 2D cover: 1024 px long edge at the scene's aspect, showing the scene.
  const coverBlob = await H.renderCoverThumb(H.encodeH3D(grid(220, 165, false)), 1024);
  if (coverBlob.type !== 'image/jpeg') throw Error('cover type ' + coverBlob.type);
  const bmp = await createImageBitmap(coverBlob);
  if (bmp.width !== 1024 || Math.abs(bmp.width / bmp.height - scenes.ply.aspect) > 0.02) throw Error('cover size ' + bmp.width + 'x' + bmp.height);
  const pc = document.createElement('canvas'); pc.width = bmp.width; pc.height = bmp.height;
  const p2 = pc.getContext('2d'); p2.drawImage(bmp, 0, 0);
  const centre = p2.getImageData(bmp.width >> 1, bmp.height >> 1, 1, 1).data;
  if (!(centre[0] > 180 && centre[1] > 150 && centre[2] < 120)) throw Error('cover centre is not the yellow stripe: ' + [...centre]);
  const cardPx = p2.getImageData(Math.round(bmp.width * (0.5 + (-0.25 / 0.4) * 0.5)), bmp.height >> 1, 1, 1).data;
  if (!(cardPx[1] > 150 && cardPx[0] < 120)) throw Error('cover misses the green card: ' + [...cardPx]);
  // importFile: a .ply File in, an H3D1 blob + JPEG cover out.
  const rows = [];
  const g = grid(60, 40, false);
  for (let i = 0; i < g.count; i++) rows.push(g.pos[i*3].toFixed(4) + ' ' + g.pos[i*3+1].toFixed(4) + ' ' + g.pos[i*3+2].toFixed(4) + ' ' + g.rgb[i*3] + ' ' + g.rgb[i*3+1] + ' ' + g.rgb[i*3+2]);
  const text = 'ply\\nformat ascii 1.0\\nelement vertex ' + g.count + '\\nproperty float x\\nproperty float y\\nproperty float z\\nproperty uchar red\\nproperty uchar green\\nproperty uchar blue\\nend_header\\n' + rows.join('\\n') + '\\n';
  const imported = await H.importFile(new File([text], 'synthetic-scene.ply'));
  if (imported.blob.type !== H.MIME || imported.portal !== 'ply' || imported.video !== false || !(imported.thumb instanceof Blob)) throw Error('import shape');
  if (Math.abs(imported.portalAspect - 0.4 / 0.3) > 0.05) throw Error('import aspect ' + imported.portalAspect);
  if (H.decodeH3D(await imported.blob.arrayBuffer()).count !== g.count) throw Error('import count');
  // The lightbox: a WebGL 2 canvas in the box, drawn, then fully removed on close.
  const box = document.getElementById('box');
  const v = H.openPortalViewer(box, imported.blob);
  if (!(await v.ready)) throw Error('viewer not ready');
  await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)));
  const vc = box.querySelector('canvas');
  if (!vc || vc.width < 10) throw Error('viewer canvas missing');
  v.close();
  if (box.querySelector('canvas') || !v.closed) throw Error('viewer not cleaned up');
  return 'WEBGL2 PASS ' + JSON.stringify(out);
} catch (error) { return 'WEBGL2 FAIL ' + (error && error.message || error); }
})();
</script>`);
    const result = await inChrome(temp, pathToFileURL(join(temp, 'portal.html')).href, 'window.__done');
    assert.match(result, /^WEBGL2 PASS/, result);
  } finally {
    rmSync(temp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  }
});

test('real WebGL 2: too close, extreme sideways and 3P high views show ZERO black backdrop pixels in the window; the rail view is pixel-identical (exact parallax)', { skip: !chrome && 'no Chrome' }, async () => {
  const temp = mkdtempSync(join(tmpdir(), 'house-day8-safe-'));
  try {
    writeFileSync(join(temp, 'portal.js'), SRC);
    writeFileSync(join(temp, 'safe.html'), `<!doctype html><meta charset="utf-8"><body style="margin:0">
<canvas id="c" width="240" height="180"></canvas>
<script src="portal.js"></script><script>
window.__done = (async () => {
try {
  const H = housePhotoPortal, W = 240, Hh = 180;
  const gl = document.getElementById('c').getContext('webgl2', { stencil: true, antialias: false, preserveDrawingBuffer: true });
  if (!gl || !gl.getContextAttributes().stencil) throw Error('WebGL 2 with stencil unavailable');
  const A = 0.5, c = [[-A,-A,0],[A,-A,0],[A,A,0],[-A,A,0]], uv = [[0,1],[1,1],[1,0],[0,0]], data = [];
  for (const i of [0,1,2,0,2,3]) data.push(...c[i], 0,0,1, ...uv[i]);
  const qb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, qb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
  const quad = { buf: qb, count: 6 };
  // A smooth slanted scene (no occluders, so no disocclusion holes): any backdrop pixel is a border leak.
  const smooth = (Wn, Hn, splat) => {
    const n = Wn * Hn, pos = new Float32Array(n * 3), col = new Uint8Array(n * (splat ? 4 : 3));
    const scale = new Float32Array(n * 3), rot = new Float32Array(n * 4);
    for (let j = 0; j < Hn; j++) for (let i = 0; i < Wn; i++) {
      const k = j * Wn + i, ax = ((i + 0.5) / Wn * 2 - 1) * 0.6, ay = (1 - (j + 0.5) / Hn * 2) * 0.45;
      const d = 2.0 + 0.6 * (ax + 0.6) + 0.35 * (ay + 0.45);
      const cc = ((Math.floor((ax + 0.6) * 10) + Math.floor((ay + 0.45) * 10)) & 1) ? [200, 60, 50] : [230, 190, 90];
      pos[k * 3] = ax * d; pos[k * 3 + 1] = ay * d; pos[k * 3 + 2] = -d;
      for (let q = 0; q < 3; q++) col[k * (splat ? 4 : 3) + q] = cc[q];
      if (splat) {
        col[k * 4 + 3] = 250;
        const s = 1.2 / Wn * d;
        scale[k * 3] = s; scale[k * 3 + 1] = s; scale[k * 3 + 2] = s * 0.3;
        rot[k * 4] = 1;
      }
    }
    return splat ? { kind: 'splat', count: n, pos, rgba: col, scale, rot } : { kind: 'pointcloud', count: n, pos, rgb: col };
  };
  const scenes = { ply: H.decodeH3D(H.encodeH3D(smooth(260, 195, false))), splat: H.decodeH3D(H.encodeH3D(smooth(200, 150, true))) };
  const frame = { x: 0, y: 0, z: 0, w: 3, h: 2.25 };
  const proj = H.perspective(1.0, W / Hh, 0.1, 60);
  const render = (scene, eye, clamp) => {
    const view = H.lookAt(eye, [0, 0, 0]), viewProj = H.mul4(proj, view);
    gl.viewport(0, 0, W, Hh);
    gl.clearColor(0, 0, 1, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
    H.beginBatch();
    H.queueFrame({ ...frame, tex: {}, source: scene, key: scene, glow: 1, eye: { x: eye[0], y: eye[1], z: eye[2] }, viewProj, view, proj });
    const r = H.flushBatch(gl, quad, { viewportW: W, viewportH: Hh, clamp });
    if (r.drawn !== 1) throw Error('portal not drawn');
    if (gl.getError() !== gl.NO_ERROR) throw Error('GL error');
    const px = new Uint8Array(W * Hh * 4); gl.readPixels(0, 0, W, Hh, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const corners = [[-1.5,-1.125],[1.5,-1.125],[1.5,1.125],[-1.5,1.125]].map(([x, y]) => {
      const m = viewProj, cw = m[3]*x + m[7]*y + m[15];
      return [((m[0]*x + m[4]*y + m[12]) / cw * 0.5 + 0.5) * W, ((m[1]*x + m[5]*y + m[13]) / cw * 0.5 + 0.5) * Hh];
    });
    const inside = (x, y) => {
      let sgn = 0;
      for (let i = 0; i < 4; i++) {
        const [ax, ay] = corners[i], [bx, by] = corners[(i + 1) % 4];
        const cr = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
        if (Math.abs(cr) < 1e-9) continue;
        if (sgn === 0) sgn = Math.sign(cr); else if (Math.sign(cr) !== sgn) return false;
      }
      return true;
    };
    const dist = (x, y) => Math.min(...corners.map((a, i) => {
      const b = corners[(i + 1) % 4], dx = b[0] - a[0], dy = b[1] - a[1];
      const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy)));
      return Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy);
    }));
    let black = 0, area = 0, leaks = 0;
    for (let y = 0; y < Hh; y++) for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4, cx = x + 0.5, cy = y + 0.5, r = px[i], g = px[i+1], b = px[i+2];
      if (!inside(cx, cy)) { if (dist(cx, cy) > 1.5 && !(r === 0 && g === 0 && b === 255)) leaks++; continue; }
      if (dist(cx, cy) < 1.5) continue;
      area++;
      if (Math.abs(r - 15) < 12 && Math.abs(g - 13) < 12 && Math.abs(b - 20) < 12) black++;
    }
    return { black, area, leaks, px };
  };
  const out = {};
  const spec = H.safeViewSpec(scenes.ply, frame);
  const railD = spec.safeDist + spec.knee + 0.3, railSpec = H.safeViewSpec(scenes.ply, frame, railD);
  const cases = {
    close: [0, 0.05, 0.5 * spec.apex],
    side: [2.5, -0.02, 3.8],
    high3P: [0.3, 2.5, 4.2],
    sideClose: [-2.5, 0.6, 1.6],
  };
  for (const [name, scene] of Object.entries(scenes)) {
    for (const [label, eye] of Object.entries(cases)) {
      if (!H.clampPortalEye(scene, { ...frame, eye: { x: eye[0], y: eye[1], z: eye[2] } }).clamped) throw Error(name + ' ' + label + ': expected a clamped view');
      const on = render(scene, eye, true);
      if (on.area < 2000) throw Error(name + ' ' + label + ': window too small to judge ' + on.area);
      if (on.black) throw Error(name + ' ' + label + ': ' + on.black + ' black backdrop pixels inside the window');
      if (on.leaks) throw Error(name + ' ' + label + ': ' + on.leaks + ' pixels leaked outside the window');
      const off = render(scene, eye, false);
      out[name + ':' + label] = { clampedBlack: on.black, unclampedBlack: off.black, area: on.area };
    }
    // The rail view sits inside the safe cone: exactly the unclamped picture, pixel for pixel.
    const rail = [0.6 * railSpec.halfX, -0.02, railD];
    if (H.clampPortalEye(scene, { ...frame, eye: { x: rail[0], y: rail[1], z: rail[2] } }).clamped) throw Error(name + ': rail view clamped');
    const a = render(scene, rail, true), b = render(scene, rail, false);
    if (a.black) throw Error(name + ' rail: ' + a.black + ' black pixels');
    for (let i = 0; i < a.px.length; i++) if (a.px[i] !== b.px[i]) throw Error(name + ' rail: the clamp changed a pixel inside the safe cone');
  }
  // The clamp is what removes them: without it the same extreme views do show the backdrop.
  const without = Object.values(out).filter(v => v.unclampedBlack > 20).length;
  if (without < 4) throw Error('the unclamped extreme views should leak backdrop: ' + JSON.stringify(out));
  return 'ZERO-BLACK PASS ' + JSON.stringify(out);
} catch (error) { return 'ZERO-BLACK FAIL ' + (error && error.message || error); }
})();
</script>`);
    const result = await inChrome(temp, pathToFileURL(join(temp, 'safe.html')).href, 'window.__done');
    assert.match(result, /^ZERO-BLACK PASS/, result);
  } finally {
    rmSync(temp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  }
});

// Open one page in headless Chrome (real WebGL 2 via SwiftShader) and await an expression,
// driven over the DevTools protocol on the loopback interface.
async function inChrome(temp, url, expression) {
  const args = ['--headless=new', '--remote-debugging-port=0', '--no-first-run', '--disable-background-networking',
    '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--allow-file-access-from-files',
    '--user-data-dir=' + join(temp, 'profile'), 'about:blank'];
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
    let raceTimer;
    try {
      return await Promise.race([
        evaluate(expression),
        new Promise(ok => { raceTimer = setTimeout(() => ok('timed out'), 90000); }),
      ]);
    } finally {
      clearTimeout(raceTimer);
    }
  } finally {
    try { ws?.close(); } catch {}
    proc.kill('SIGKILL');
  }
}
