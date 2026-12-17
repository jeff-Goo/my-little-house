'use strict';
// Day 8: TRUE 3D "magic window" portal frames (照片厅 / 回忆馆).
//
// A portal photo is a real 3D scene, not a picture with a depth map:
//   - an RGB point cloud .ply      (x y z + red green blue, binary or ASCII)
//   - a 3D Gaussian Splatting .ply (f_dc_*, opacity, scale_*, rot_*: standard 3DGS exports)
//   - a Niantic .spz               (gzipped, version 2 or 3)
// It is imported ONCE into a compact "H3D1" blob (MIME application/x-house-3d) that is
// stored like any photo blob, plus an ordinary 1024 px JPEG cover (the 2D thumb).
//
// On the wall the frame's glass is a stencil window: everything behind it is the real
// scene, drawn with WebGL 2 (points or sorted splats), so walking past the frame shows
// true perspective. Far frames (> PORTAL_DIST, or beyond the closest MAX_ACTIVE_PORTALS), GPUs without WebGL 2 or a stencil buffer,
// silhouettes and structure logs simply show the 2D cover.
//
//   housePhotoPortal.isPortalFile(name)                  .ply / .spz
//   housePhotoPortal.parsePly(buffer) / parseSpz(buffer) -> parsed scene
//   housePhotoPortal.encodeH3D(parsed) / decodeH3D(buffer)
//   housePhotoPortal.renderCoverThumb(h3d, maxEdge)      -> JPEG Blob (browser only)
//   housePhotoPortal.importFile(file)                    -> { name, video, blob, thumb, portal, portalAspect }
//   housePhotoPortal.beginBatch() / queueFrame(f) / flushBatch(gl, quad, opts)
//   housePhotoPortal.openPortalViewer(container, blob)   interactive lightbox, returns { close, ready }
//
// Nothing touches the DOM or GL at load time, so the script runs in a bare Node vm.
const housePhotoPortal = (() => {
  const PORTAL_DIST = 9.0;               // metres: a frame opens once you walk up to it
  const MAX_ACTIVE_PORTALS = 1;          // one live parallax window at a time: several shifting at once is dizzying
  const MAX_CACHED = 8;                  // GPU scenes kept (LRU), so walking back to a seen portal is instant
  const MAX_POINTS = 450000;             // point cloud budget (9 bytes each)
  const MAX_SPLATS = 200000;             // Gaussian splat budget (16 bytes each)
  const MIN_SPLAT_ALPHA = 0.04;
  const MAX_INPUT = 30000000;            // vertices we are willing to read from one file (~450 MB binary)
  const BIG_CLOUD = 1000000;             // binary point clouds above this are sampled straight from the bytes
  const PARSE_SAMPLE = 900000;           // ... down to this many vertices (2x the H3D1 budget)
  const BIG_SPLATS = 2000000;            // binary 3DGS PLYs above this are read per vertex, alpha-filtered
  const SPLAT_PARSE_CAP = 2000000;       // ... and only the strongest this many are kept in RAM
  const MAX_UNZIPPED = 768 * 1024 * 1024;
  const SH_C0 = 0.28209479177387814;
  const MIME = 'application/x-house-3d';
  const MAGIC = 0x31443348;              // "H3D1" read as little-endian uint32
  const HEADER = 64;
  const KIND = Object.freeze({ pointcloud: 1, splat: 2 });
  const RECESS = 0.06;                   // the scene's front plane sits this far behind the glass
  const MAX_DEPTH = 2.5;                 // metres the scene may recede behind the glass
  const BACKDROP = Object.freeze([0.06, 0.05, 0.08, 1.0]);
  const POINT_FILL = 1.45;               // point diameter = 2 * 1.45 * spacing: hole-free under stratified decimation
  const DATA_W = 2048;                   // splat data texture width (texels)
  const ASPECT_MIN = 0.5, ASPECT_MAX = 2.2;

  const finite = v => typeof v === 'number' && isFinite(v);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const validPortal = v => (v === 'ply' || v === 'splat' ? v : null);
  const validAspect = v => (finite(v) && v >= ASPECT_MIN && v <= ASPECT_MAX ? v : null);
  function isPortalFile(name) {
    return typeof name === 'string' && name.length <= 512 && /\.(ply|spz)$/i.test(name);
  }

  // ------------------------------------------------------------ bytes in (cross-realm safe)
  function toBytes(input) {
    if (input && ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    if (Object.prototype.toString.call(input) === '[object ArrayBuffer]') return new Uint8Array(input);
    throw new Error('bad_input');
  }

  // ------------------------------------------------------------ PLY
  const PLY_TYPES = {
    char: 'i8', int8: 'i8', uchar: 'u8', uint8: 'u8', short: 'i16', int16: 'i16', ushort: 'u16', uint16: 'u16',
    int: 'i32', int32: 'i32', uint: 'u32', uint32: 'u32', float: 'f32', float32: 'f32', double: 'f64', float64: 'f64',
  };
  const TYPE_SIZE = { i8: 1, u8: 1, i16: 2, u16: 2, i32: 4, u32: 4, f32: 4, f64: 8 };

  function plyHeader(bytes) {
    if (bytes.length < 16 || bytes[0] !== 0x70 || bytes[1] !== 0x6c || bytes[2] !== 0x79) throw new Error('ply_magic');
    const pat = [101, 110, 100, 95, 104, 101, 97, 100, 101, 114];       // "end_header"
    const max = Math.min(bytes.length, 1 << 20);
    let at = -1;
    outer: for (let i = 0; i + pat.length <= max; i++) {
      // Match end_header only as its own line (never inside a comment).
      if (i > 0 && bytes[i - 1] !== 10 && bytes[i - 1] !== 13) continue;
      for (let j = 0; j < pat.length; j++) if (bytes[i + j] !== pat[j]) continue outer;
      let end = i + pat.length;
      while (end < bytes.length && (bytes[end] === 32 || bytes[end] === 9)) end++;
      if (end < bytes.length && bytes[end] !== 10 && bytes[end] !== 13) continue;
      at = i;
      break;
    }
    if (at < 0) throw new Error('ply_header');
    let body = at + pat.length;
    while (body < bytes.length && (bytes[body] === 32 || bytes[body] === 9)) body++;
    if (body < bytes.length && bytes[body] === 13) body++;
    if (body < bytes.length && bytes[body] === 10) body++;
    let text = '';
    for (let i = 0; i < at; i += 4096) text += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(at, i + 4096)));
    let format = null;
    const elements = [];
    for (const raw of text.split(/\r\n|\r|\n/)) {
      const t = raw.trim().split(/\s+/);
      if (t[0] === 'format') format = t[1];
      else if (t[0] === 'element') {
        const count = Number(t[2]);
        if (!Number.isSafeInteger(count) || count < 0) throw new Error('ply_count');
        elements.push({ name: t[1], count, props: [] });
      } else if (t[0] === 'property') {
        const el = elements[elements.length - 1];
        if (!el) throw new Error('ply_header');
        if (t[1] === 'list') {
          const countType = PLY_TYPES[t[2]], type = PLY_TYPES[t[3]];
          if (!countType || !type || !t[4]) throw new Error('ply_type');
          el.props.push({ list: true, countType, type, name: t[4] });
        } else {
          const type = PLY_TYPES[t[1]];
          if (!type || !t[2]) throw new Error('ply_type');
          el.props.push({ type, name: t[2] });
        }
      }
    }
    if (format !== 'binary_little_endian' && format !== 'binary_big_endian' && format !== 'ascii') throw new Error('ply_format');
    return { format, elements, body };
  }

  const COLOR_NAMES = [['red', 'green', 'blue'], ['r', 'g', 'b'], ['diffuse_red', 'diffuse_green', 'diffuse_blue']];
  const SPLAT_NAMES = ['f_dc_0', 'f_dc_1', 'f_dc_2', 'opacity', 'scale_0', 'scale_1', 'scale_2', 'rot_0', 'rot_1', 'rot_2', 'rot_3'];

  // Reads the vertex columns we need into Float32Arrays. Any extra properties (normals,
  // f_rest_* SH bands, confidence ...) only move the offsets of the ones we read.
  function parsePly(input) {
    const bytes = toBytes(input);
    const { format, elements, body } = plyHeader(bytes);
    const vi = elements.findIndex(e => e.name === 'vertex');
    if (vi < 0) throw new Error('ply_no_vertex');
    const vertex = elements[vi], n = vertex.count;
    if (!n) throw new Error('ply_empty');
    if (n > MAX_INPUT) throw new Error('too_many_points');
    const index = new Map(vertex.props.map((p, i) => [p.name, i]));
    for (const k of ['x', 'y', 'z']) if (!index.has(k)) throw new Error('ply_no_xyz');
    const splat = SPLAT_NAMES.every(k => index.has(k));
    const colorSet = COLOR_NAMES.find(set => set.every(k => index.has(k))) || null;
    if (format !== 'ascii') {
      // Huge binary files: never build n-sized columns (an 8.8 M point cloud used ~470 MB).
      if (!splat && n > BIG_CLOUD) return sampleBinaryCloud(binaryLayout(bytes, format, elements, vi, body), vertex, colorSet);
      if (splat && n > BIG_SPLATS) return streamBinarySplats(binaryLayout(bytes, format, elements, vi, body), vertex);
    }
    const want = ['x', 'y', 'z', ...(splat ? SPLAT_NAMES : colorSet || [])];
    const cols = {};
    for (const name of want) cols[name] = new Float32Array(n);
    const slots = vertex.props.map(p => (Object.hasOwn(cols, p.name) && !p.list ? cols[p.name] : null));

    if (format === 'ascii') {
      let pos = body;
      const next = () => {
        while (pos < bytes.length && bytes[pos] <= 32) pos++;
        if (pos >= bytes.length) throw new Error('ply_truncated');
        const start = pos;
        while (pos < bytes.length && bytes[pos] > 32) pos++;
        let s = '';
        for (let i = start; i < pos; i++) s += String.fromCharCode(bytes[i]);
        const v = Number(s);
        if (!isFinite(v)) throw new Error('ply_number');
        return v;
      };
      const skipElement = el => {
        for (let i = 0; i < el.count; i++) {
          for (const p of el.props) { if (p.list) { const c = next(); for (let k = 0; k < c; k++) next(); } else next(); }
        }
      };
      for (let e = 0; e < vi; e++) skipElement(elements[e]);
      for (let i = 0; i < n; i++) {
        for (let p = 0; p < vertex.props.length; p++) {
          const prop = vertex.props[p];
          if (prop.list) { const c = next(); for (let k = 0; k < c; k++) next(); continue; }
          const v = next();
          if (slots[p]) slots[p][i] = v;
        }
      }
    } else {
      const { le, start, stride, dv } = binaryLayout(bytes, format, elements, vi, body);
      let off = 0;
      for (let p = 0; p < vertex.props.length; p++) {
        const prop = vertex.props[p], out = slots[p], o0 = start + off;
        off += TYPE_SIZE[prop.type];
        if (!out) continue;
        switch (prop.type) {
          case 'f32': for (let i = 0, o = o0; i < n; i++, o += stride) out[i] = dv.getFloat32(o, le); break;
          case 'f64': for (let i = 0, o = o0; i < n; i++, o += stride) out[i] = dv.getFloat64(o, le); break;
          case 'u8': for (let i = 0, o = o0; i < n; i++, o += stride) out[i] = bytes[o]; break;
          case 'i8': for (let i = 0, o = o0; i < n; i++, o += stride) out[i] = dv.getInt8(o); break;
          case 'u16': for (let i = 0, o = o0; i < n; i++, o += stride) out[i] = dv.getUint16(o, le); break;
          case 'i16': for (let i = 0, o = o0; i < n; i++, o += stride) out[i] = dv.getInt16(o, le); break;
          case 'u32': for (let i = 0, o = o0; i < n; i++, o += stride) out[i] = dv.getUint32(o, le); break;
          case 'i32': for (let i = 0, o = o0; i < n; i++, o += stride) out[i] = dv.getInt32(o, le); break;
        }
      }
    }

    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { pos[i * 3] = cols.x[i]; pos[i * 3 + 1] = cols.y[i]; pos[i * 3 + 2] = cols.z[i]; }
    if (splat) {
      const rgba = new Uint8Array(n * 4), scale = new Float32Array(n * 3), rot = new Float32Array(n * 4);
      const safeLogScale = v => Math.exp(isFinite(v) ? clamp(v, -20, 10) : -20);
      const safeDc = v => (isFinite(v) ? v : 0);
      for (let i = 0; i < n; i++) {
        rgba[i * 4] = Math.round(clamp(0.5 + SH_C0 * safeDc(cols.f_dc_0[i]), 0, 1) * 255);
        rgba[i * 4 + 1] = Math.round(clamp(0.5 + SH_C0 * safeDc(cols.f_dc_1[i]), 0, 1) * 255);
        rgba[i * 4 + 2] = Math.round(clamp(0.5 + SH_C0 * safeDc(cols.f_dc_2[i]), 0, 1) * 255);
        const op = cols.opacity[i];
        rgba[i * 4 + 3] = isFinite(op) ? Math.round(255 / (1 + Math.exp(-clamp(op, -30, 30)))) : 0;
        scale[i * 3] = safeLogScale(cols.scale_0[i]); scale[i * 3 + 1] = safeLogScale(cols.scale_1[i]); scale[i * 3 + 2] = safeLogScale(cols.scale_2[i]);
        setQuat(rot, i, cols.rot_0[i], cols.rot_1[i], cols.rot_2[i], cols.rot_3[i]);
      }
      return { kind: 'splat', count: n, pos, rgba, scale, rot };
    }
    const rgb = new Uint8Array(n * 3);
    if (colorSet) {
      for (let c = 0; c < 3; c++) {
        const col = cols[colorSet[c]], type = vertex.props[index.get(colorSet[c])].type;
        let k = 1;
        if (type === 'u16') k = 1 / 257;
        else if (type === 'f32' || type === 'f64') { let hi = 0; for (let i = 0; i < n; i++) if (col[i] > hi) hi = col[i]; k = hi <= 1.0001 ? 255 : 1; }
        for (let i = 0; i < n; i++) rgb[i * 3 + c] = clamp(Math.round(col[i] * k), 0, 255);
      }
    } else rgb.fill(200);                  // no colour at all: a soft clay grey
    return { kind: 'pointcloud', count: n, pos, rgb };
  }

  // Where the vertex records of a binary PLY live, and the byte offset of every property.
  function binaryLayout(bytes, format, elements, vi, body) {
    const sizeOf = el => {
      let size = 0;
      for (const p of el.props) { if (p.list) throw new Error('ply_list'); size += TYPE_SIZE[p.type]; }
      return size;
    };
    let start = body;
    for (let e = 0; e < vi; e++) start += elements[e].count * sizeOf(elements[e]);
    const vertex = elements[vi], stride = sizeOf(vertex);
    if (start + stride * vertex.count > bytes.length) throw new Error('ply_truncated');
    const props = new Map();
    let off = 0;
    for (const p of vertex.props) { props.set(p.name, { type: p.type, off }); off += TYPE_SIZE[p.type]; }
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return { le: format === 'binary_little_endian', start, stride, props, dv, bytes, n: vertex.count };
  }
  // One scalar property as a function of the vertex record's byte offset.
  function fieldReader(L, name) {
    const { type, off } = L.props.get(name), { dv, le, bytes } = L;
    switch (type) {
      case 'f32': return o => dv.getFloat32(o + off, le);
      case 'f64': return o => dv.getFloat64(o + off, le);
      case 'u8': return o => bytes[o + off];
      case 'i8': return o => dv.getInt8(o + off);
      case 'u16': return o => dv.getUint16(o + off, le);
      case 'i16': return o => dv.getInt16(o + off, le);
      case 'u32': return o => dv.getUint32(o + off, le);
      default: return o => dv.getInt32(o + off, le);
    }
  }

  // A big binary point cloud: a stratified sample of PARSE_SAMPLE vertices is read straight
  // from the file bytes (only x, y, z and the colour channels), so peak RAM stays ~20 MB
  // instead of 50+ bytes per input vertex. encodeH3D() then keeps MAX_POINTS of these.
  function sampleBinaryCloud(L, vertex, colorSet) {
    const pick = stratified(L.n, Math.min(L.n, PARSE_SAMPLE), 0x2545f491), m = pick.length;
    const { start, stride } = L;
    const rx = fieldReader(L, 'x'), ry = fieldReader(L, 'y'), rz = fieldReader(L, 'z');
    const pos = new Float32Array(m * 3);
    for (let k = 0; k < m; k++) {
      const o = start + pick[k] * stride;
      pos[k * 3] = rx(o); pos[k * 3 + 1] = ry(o); pos[k * 3 + 2] = rz(o);
    }
    const rgb = new Uint8Array(m * 3);
    if (colorSet) {
      const col = new Float32Array(m);
      for (let c = 0; c < 3; c++) {
        const read = fieldReader(L, colorSet[c]), type = L.props.get(colorSet[c]).type;
        let hi = 0;
        for (let k = 0; k < m; k++) { const v = read(start + pick[k] * stride); col[k] = v; if (v > hi) hi = v; }
        // Same scaling rules as the exact path: u16 -> /257, float 0..1 -> *255, float 0..255 as is.
        const s = type === 'u16' ? 1 / 257 : type === 'f32' || type === 'f64' ? (hi <= 1.0001 ? 255 : 1) : 1;
        for (let k = 0; k < m; k++) rgb[k * 3 + c] = clamp(Math.round(col[k] * s), 0, 255);
      }
    } else rgb.fill(200);
    return { kind: 'pointcloud', count: m, pos, rgb, sourceCount: L.n };
  }

  // A big binary 3DGS PLY: read per vertex straight into pos / rgba / scale / rot, dropping
  // invisible splats (alpha < MIN_SPLAT_ALPHA) on the fly. If more than SPLAT_PARSE_CAP stay,
  // a log-weight histogram (alpha * max scale, as pickSplats ranks them) keeps the strongest.
  function streamBinarySplats(L) {
    const { start, stride, n } = L;
    const R = Object.fromEntries(['x', 'y', 'z', ...SPLAT_NAMES].map(k => [k, fieldReader(L, k)]));
    const minA = MIN_SPLAT_ALPHA * 255;
    const logScale = v => (isFinite(v) ? clamp(v, -20, 10) : -20);
    const alphaAt = o => { const op = R.opacity(o); return isFinite(op) ? Math.round(255 / (1 + Math.exp(-clamp(op, -30, 30)))) : 0; };
    const BINS = 4096, LO = -24, HI = 11;
    const binAt = (o, a) => {
      const w = Math.log(a / 255) + Math.max(logScale(R.scale_0(o)), logScale(R.scale_1(o)), logScale(R.scale_2(o)));
      return clamp(Math.floor((w - LO) / (HI - LO) * BINS), 0, BINS - 1);
    };
    const hist = new Uint32Array(BINS);
    let alive = 0;
    for (let i = 0, o = start; i < n; i++, o += stride) {
      const a = alphaAt(o);
      if (a < minA) continue;
      alive++;
      hist[binAt(o, a)]++;
    }
    if (!alive) throw new Error('no_points');
    // Bins above `cut` are all kept; bin `cut` itself only until the cap is reached.
    let cut = -1, quota = Infinity;
    if (alive > SPLAT_PARSE_CAP) {
      let above = 0;
      for (cut = BINS - 1; cut >= 0 && above + hist[cut] <= SPLAT_PARSE_CAP; cut--) above += hist[cut];
      quota = SPLAT_PARSE_CAP - above;
    }
    const m = Math.min(alive, SPLAT_PARSE_CAP);
    const pos = new Float32Array(m * 3), rgba = new Uint8Array(m * 4), scale = new Float32Array(m * 3), rot = new Float32Array(m * 4);
    const dc = v => Math.round(clamp(0.5 + SH_C0 * (isFinite(v) ? v : 0), 0, 1) * 255);
    let w = 0;
    for (let i = 0, o = start; i < n && w < m; i++, o += stride) {
      const a = alphaAt(o);
      if (a < minA) continue;
      if (cut >= 0) {
        const b = binAt(o, a);
        if (b < cut || (b === cut && quota-- <= 0)) continue;
      }
      pos[w * 3] = R.x(o); pos[w * 3 + 1] = R.y(o); pos[w * 3 + 2] = R.z(o);
      rgba[w * 4] = dc(R.f_dc_0(o)); rgba[w * 4 + 1] = dc(R.f_dc_1(o)); rgba[w * 4 + 2] = dc(R.f_dc_2(o)); rgba[w * 4 + 3] = a;
      scale[w * 3] = Math.exp(logScale(R.scale_0(o))); scale[w * 3 + 1] = Math.exp(logScale(R.scale_1(o))); scale[w * 3 + 2] = Math.exp(logScale(R.scale_2(o)));
      setQuat(rot, w, R.rot_0(o), R.rot_1(o), R.rot_2(o), R.rot_3(o));
      w++;
    }
    return { kind: 'splat', count: w, pos, rgba, scale, rot, sourceCount: n };
  }

  // Quaternions are kept as (w, x, y, z), normalised; a broken one becomes the identity.
  function setQuat(rot, i, w, x, y, z) {
    const len = Math.hypot(w, x, y, z);
    if (!(len > 1e-12) || !isFinite(len)) { rot[i * 4] = 1; rot[i * 4 + 1] = rot[i * 4 + 2] = rot[i * 4 + 3] = 0; return; }
    rot[i * 4] = w / len; rot[i * 4 + 1] = x / len; rot[i * 4 + 2] = y / len; rot[i * 4 + 3] = z / len;
  }

  // ------------------------------------------------------------ SPZ (Niantic)
  async function gunzip(bytes) {
    if (typeof DecompressionStream !== 'function') throw new Error('no_gzip');
    const ds = new DecompressionStream('gzip');
    const writer = ds.writable.getWriter();
    writer.write(bytes).catch(() => {});
    writer.close().catch(() => {});
    const reader = ds.readable.getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_UNZIPPED) { try { reader.cancel(); } catch {} throw new Error('spz_too_big'); }
      chunks.push(value);
    }
    const out = new Uint8Array(total);
    let at = 0;
    for (const c of chunks) { out.set(c, at); at += c.byteLength; }
    return out;
  }

  async function parseSpz(input) {
    let bytes = toBytes(input);
    if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) bytes = await gunzip(bytes);
    if (bytes.length < 16) throw new Error('spz_magic');
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (dv.getUint32(0, true) !== 0x5053474e) throw new Error('spz_magic');
    const version = dv.getUint32(4, true), n = dv.getUint32(8, true);
    const shDegree = bytes[12], frac = bytes[13];
    if (version !== 2 && version !== 3) throw new Error('spz_version');
    if (!n) throw new Error('spz_empty');
    if (n > MAX_INPUT) throw new Error('too_many_points');
    const shDim = [0, 3, 8, 15][shDegree];
    if (shDim === undefined || frac > 24) throw new Error('spz_header');
    const rotBytes = version === 3 ? 4 : 3;
    const oPos = 16, oAlpha = oPos + n * 9, oColor = oAlpha + n, oScale = oColor + n * 3, oRot = oScale + n * 3;
    const need = oRot + n * rotBytes + n * shDim * 3;
    if (bytes.length < need) throw new Error('spz_truncated');
    const pos = new Float32Array(n * 3), rgba = new Uint8Array(n * 4), scale = new Float32Array(n * 3), rot = new Float32Array(n * 4);
    const fscale = 1 / (1 << frac);
    for (let i = 0; i < n * 3; i++) {
      const o = oPos + i * 3;
      let v = bytes[o] | (bytes[o + 1] << 8) | (bytes[o + 2] << 16);
      if (v & 0x800000) v |= 0xff000000;
      pos[i] = (v | 0) * fscale;
    }
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < 3; c++) {
        const dc = (bytes[oColor + i * 3 + c] / 255 - 0.5) / 0.15;
        rgba[i * 4 + c] = Math.round(clamp(0.5 + SH_C0 * dc, 0, 1) * 255);
        scale[i * 3 + c] = Math.exp(bytes[oScale + i * 3 + c] / 16 - 10);
      }
      rgba[i * 4 + 3] = bytes[oAlpha + i];
      const r = oRot + i * rotBytes;
      if (version === 3) {
        // "Smallest three": 2 bits for the largest component, 3 x (9 bits + sign). Order x y z w.
        let comp = (bytes[r] | (bytes[r + 1] << 8) | (bytes[r + 2] << 16) | (bytes[r + 3] << 24)) >>> 0;
        const largest = comp >>> 30, q = [0, 0, 0, 0];
        let sum = 0;
        for (let k = 3; k >= 0; k--) {
          if (k === largest) continue;
          const mag = comp & 511, neg = (comp >>> 9) & 1;
          comp >>>= 10;
          q[k] = Math.SQRT1_2 * mag / 511 * (neg ? -1 : 1);
          sum += q[k] * q[k];
        }
        q[largest] = Math.sqrt(Math.max(0, 1 - sum));
        setQuat(rot, i, q[3], q[0], q[1], q[2]);
      } else {
        const x = bytes[r] / 127.5 - 1, y = bytes[r + 1] / 127.5 - 1, z = bytes[r + 2] / 127.5 - 1;
        setQuat(rot, i, Math.sqrt(Math.max(0, 1 - x * x - y * y - z * z)), x, y, z);
      }
    }
    return { kind: 'splat', count: n, pos, rgba, scale, rot };
  }

  async function parse(input, name) {
    if (typeof name === 'string' && /\.spz$/i.test(name)) return parseSpz(input);
    const bytes = toBytes(input);
    if (bytes.length >= 4 && ((bytes[0] === 0x1f && bytes[1] === 0x8b) || (bytes[0] === 0x4e && bytes[1] === 0x47 && bytes[2] === 0x53 && bytes[3] === 0x50))) {
      return parseSpz(bytes);
    }
    return parsePly(bytes);
  }

  // ------------------------------------------------------------ normalising the scene
  function quantile(sorted, q) {
    if (!sorted.length) return 0;
    return sorted[clamp(Math.round(q * (sorted.length - 1)), 0, sorted.length - 1)];
  }
  function sampleSorted(n, step, get) {
    const m = Math.ceil(n / step), out = new Float32Array(m);
    let k = 0;
    for (let i = 0; i < n && k < m; i += step) out[k++] = get(i);
    return out.subarray(0, k).sort();
  }

  // Local angular spacing in "radians at unit depth": points from a depth camera or photo
  // are spaced like its pixels, so the spacing grows with depth. Measured via occupied
  // angular-cell density on a stratified random sample (no scanline aliasing, no 1-NN
  // Poisson underestimation on >60k dense point clouds), then rescaled to full density.
  function angularSpacing(pos, n) {
    const M = Math.min(n, 60000);
    if (M < 2) return 0.002;
    const pick = stratified(n, M, 0x517cc1b7);
    const ax = new Float32Array(M), ay = new Float32Array(M), az = new Float32Array(M);
    for (let k = 0; k < M; k++) {
      const i = pick[k], d = Math.max(-pos[i * 3 + 2], 1e-3);
      ax[k] = pos[i * 3] / d;
      ay[k] = pos[i * 3 + 1] / d;
      az[k] = d;
    }
    const sx = Float32Array.from(ax).sort(), sy = Float32Array.from(ay).sort();
    const x0 = quantile(sx, 0.02), x1 = quantile(sx, 0.98);
    const y0 = quantile(sy, 0.02), y1 = quantile(sy, 0.98);
    const spanX = Math.max(x1 - x0, 1e-6), spanY = Math.max(y1 - y0, 1e-6);
    const area = Math.max(spanX * spanY, 1e-9);
    const targetPerCell = M >= 256 ? 16 : 4;
    let cell = Math.sqrt(area / Math.max(M / targetPerCell, 1));
    let gw = clamp(Math.ceil(spanX / cell), 4, 256);
    let gh = clamp(Math.ceil(spanY / cell), 4, 256);
    const cw = spanX / gw, ch = spanY / gh, cellArea = cw * ch;
    const cellOf = new Int32Array(M);
    for (let k = 0; k < M; k++) {
      const ux = (ax[k] - x0) / spanX, uy = (ay[k] - y0) / spanY;
      if (ux < 0 || ux > 1 || uy < 0 || uy > 1) { cellOf[k] = -1; continue; }
      const gx = Math.min(gw - 1, Math.floor(ux * gw));
      const gy = Math.min(gh - 1, Math.floor(uy * gh));
      cellOf[k] = gx + gy * gw;
    }
    // Per cell, sorted by depth: a jump of > LAYER_GAP in depth starts another layer (a
    // foreground surface plus an inferred occlusion backing layer behind it share the same
    // angular pixels). Density per layer = count / layers, so 2-3 stacked layers never
    // shrink the point size; a single smooth surface (no such jump) keeps count / 1.
    const order = Uint32Array.from({ length: M }, (_, k) => k).sort((a, b) => cellOf[a] - cellOf[b] || az[a] - az[b]);
    const LAYER_GAP = 1.05;
    const occ = [];
    for (let s = 0; s < M;) {
      const c = cellOf[order[s]];
      let e = s + 1, layers = 1;
      for (; e < M && cellOf[order[e]] === c; e++) if (az[order[e]] > az[order[e - 1]] * LAYER_GAP) layers++;
      const count = e - s;
      if (c >= 0 && count >= 2) occ.push(count / layers);
      s = e;
    }
    if (!occ.length) return Math.sqrt(area / Math.max(n, 1));
    occ.sort((a, b) => a - b);
    const med = occ[occ.length >> 1];
    // cellArea / med is the angular area per sampled point; scale by M / n to full cloud density.
    const fullFactor = Math.sqrt(M / n);
    return Math.sqrt(cellArea / med) * fullFactor;
  }

  // In place: OpenCV (+Z forward, +Y down) scenes are turned into OpenGL ones (-Z forward,
  // +Y up), points behind the camera dropped, the far 2 % and near 1 % pulled onto the
  // bounding planes along their own rays, and the framing measured. Returns parsed for chaining.
  function normalize(parsed) {
    if (parsed.meta) return parsed;
    let n = parsed.count;
    const P = parsed.pos, splat = parsed.kind === 'splat';
    const step = Math.max(1, Math.floor(n / 200000));
    const zSample = sampleSorted(n, step, i => P[i * 3 + 2]);
    // Only flip OpenCV (+Z forward) when almost all points lie in +Z; origin-centered scans
    // (like Niantic .spz straddling z = 0) stay right-side-up and get recentered below.
    const opencv = quantile(zSample, 0.05) > 0;
    if (opencv) {
      for (let i = 0; i < n; i++) { P[i * 3 + 1] = -P[i * 3 + 1]; P[i * 3 + 2] = -P[i * 3 + 2]; }
      // 180 degrees about X: the rotation R becomes F R F, i.e. q (w, x, y, z) -> (w, x, -y, -z).
      if (splat) for (let i = 0; i < n; i++) { parsed.rot[i * 4 + 2] = -parsed.rot[i * 4 + 2]; parsed.rot[i * 4 + 3] = -parsed.rot[i * 4 + 3]; }
    }
    // Not seen from a camera at the origin (an object scan): put a virtual camera in front.
    let behind = 0;
    for (let i = 0; i < n; i += step) if (P[i * 3 + 2] > -0.02) behind++;
    let recentred = false;
    if (behind > 0.05 * Math.ceil(n / step)) {
      const xs = sampleSorted(n, step, i => P[i * 3]), ys = sampleSorted(n, step, i => P[i * 3 + 1]), zs = sampleSorted(n, step, i => P[i * 3 + 2]);
      const ex = quantile(xs, 0.98) - quantile(xs, 0.02), ey = quantile(ys, 0.98) - quantile(ys, 0.02), ez = quantile(zs, 0.98) - quantile(zs, 0.02);
      const cx = (quantile(xs, 0.98) + quantile(xs, 0.02)) / 2, cy = (quantile(ys, 0.98) + quantile(ys, 0.02)) / 2;
      const front = quantile(zs, 0.98), D = Math.max(ex, ey, 1e-3) * 1.1 + 0.05 * Math.max(ez, 1e-3);
      for (let i = 0; i < n; i++) { P[i * 3] -= cx; P[i * 3 + 1] -= cy; P[i * 3 + 2] -= front + D; }
      recentred = true;
    }
    // Drop what is still behind or on the camera, or non-finite.
    let w = 0;
    for (let i = 0; i < n; i++) {
      const z = P[i * 3 + 2];
      if (!(z < -0.02) || !isFinite(z) || !isFinite(P[i * 3]) || !isFinite(P[i * 3 + 1])) continue;
      if (w !== i) copyPoint(parsed, w, i);
      w++;
    }
    if (w === 0) throw new Error('no_points');
    n = parsed.count = w;
    const s2 = Math.max(1, Math.floor(n / 200000));
    const zs = sampleSorted(n, s2, i => P[i * 3 + 2]);
    const backZ = quantile(zs, 0.02), frontZ = Math.min(quantile(zs, 0.99), -0.02);
    // Slide extreme far (>2%) and near (>1% stray floaters) points along their rays onto
    // [backZ, frontZ]: unchanged from the original camera, and nothing protrudes through the glass.
    for (let i = 0; i < n; i++) {
      const z = P[i * 3 + 2];
      if (z < backZ) {
        const k = backZ / z;
        P[i * 3] *= k; P[i * 3 + 1] *= k; P[i * 3 + 2] = backZ;
        if (splat) { parsed.scale[i * 3] *= k; parsed.scale[i * 3 + 1] *= k; parsed.scale[i * 3 + 2] *= k; }
      } else if (z > frontZ) {
        const k = frontZ / z;
        P[i * 3] *= k; P[i * 3 + 1] *= k; P[i * 3 + 2] = frontZ;
        if (splat) { parsed.scale[i * 3] *= k; parsed.scale[i * 3 + 1] *= k; parsed.scale[i * 3 + 2] *= k; }
      }
    }
    const axs = sampleSorted(n, s2, i => P[i * 3] / Math.max(-P[i * 3 + 2], 0.05));
    const ays = sampleSorted(n, s2, i => P[i * 3 + 1] / Math.max(-P[i * 3 + 2], 0.05));
    const ax0 = quantile(axs, 0.02), ax1 = quantile(axs, 0.98), ay0 = quantile(ays, 0.02), ay1 = quantile(ays, 0.98);
    const angW = Math.max(ax1 - ax0, 1e-3), angH = Math.max(ay1 - ay0, 1e-3);
    const axMid = (ax0 + ax1) / 2, ayMid = (ay0 + ay1) / 2;
    // Drop wild off-axis floaters (>2.5x frame width/height away) so 16-bit H3D1 quantisation
    // keeps full precision on the visible scene instead of collapsing on one stray outlier.
    const limX = angW * 2.5, limY = angH * 2.5;
    let kept = 0;
    for (let i = 0; i < n; i++) {
      const d = Math.max(-P[i * 3 + 2], 0.05);
      if (Math.abs(P[i * 3] / d - axMid) > limX || Math.abs(P[i * 3 + 1] / d - ayMid) > limY) continue;
      if (kept !== i) copyPoint(parsed, kept, i);
      kept++;
    }
    if (kept > 0) n = parsed.count = kept;
    const dn = -frontZ;
    parsed.meta = {
      opencv, recentred, frontZ, backZ,
      aspect: clamp(angW / angH, ASPECT_MIN, ASPECT_MAX),
      centerX: axMid * dn, centerY: ayMid * dn,
      frontW: angW * dn, frontH: angH * dn,
      spacing: angularSpacing(P, n) * dn,
    };
    return parsed;
  }

  function copyPoint(p, to, from) {
    p.pos[to * 3] = p.pos[from * 3]; p.pos[to * 3 + 1] = p.pos[from * 3 + 1]; p.pos[to * 3 + 2] = p.pos[from * 3 + 2];
    if (p.kind === 'splat') {
      for (let c = 0; c < 4; c++) { p.rgba[to * 4 + c] = p.rgba[from * 4 + c]; p.rot[to * 4 + c] = p.rot[from * 4 + c]; }
      for (let c = 0; c < 3; c++) p.scale[to * 3 + c] = p.scale[from * 3 + c];
    } else for (let c = 0; c < 3; c++) p.rgb[to * 3 + c] = p.rgb[from * 3 + c];
  }

  // ------------------------------------------------------------ H3D1 (compact storage)
  // Stratified jitter: one random point from each of `keep` equal slices, so a 1.3 M point
  // cloud keeps covering the whole picture evenly (no bands, no moiré from a fixed stride).
  function stratified(n, keep, seed = 0x9e3779b9) {
    if (keep >= n) { const all = new Uint32Array(n); for (let i = 0; i < n; i++) all[i] = i; return all; }
    const out = new Uint32Array(keep);
    let s = seed >>> 0;
    for (let k = 0; k < keep; k++) {
      s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0;
      const a = Math.floor(k * n / keep), b = Math.floor((k + 1) * n / keep);
      out[k] = a + (b > a ? s % (b - a) : 0);
    }
    return out;
  }

  // The splats that matter most: visible (alpha >= 0.04), then the biggest * most opaque.
  function pickSplats(p) {
    const n = p.count, ok = [];
    for (let i = 0; i < n; i++) if (p.rgba[i * 4 + 3] >= MIN_SPLAT_ALPHA * 255) ok.push(i);
    if (ok.length <= MAX_SPLATS) return Uint32Array.from(ok);
    const weight = new Float32Array(ok.length);
    for (let k = 0; k < ok.length; k++) {
      const i = ok[k];
      const w = p.rgba[i * 4 + 3] / 255 * Math.max(p.scale[i * 3], p.scale[i * 3 + 1], p.scale[i * 3 + 2]);
      weight[k] = isFinite(w) ? w : 0;
    }
    const sorted = Float32Array.from(weight).sort();
    const cut = sorted[ok.length - MAX_SPLATS];
    const out = new Uint32Array(MAX_SPLATS);
    let m = 0;
    for (let k = 0; k < ok.length && m < MAX_SPLATS; k++) if (weight[k] > cut) out[m++] = ok[k];
    for (let k = 0; k < ok.length && m < MAX_SPLATS; k++) if (weight[k] === cut) out[m++] = ok[k];
    return out;
  }

  function encodeH3D(parsed) {
    if (!parsed || (parsed.kind !== 'pointcloud' && parsed.kind !== 'splat') || !(parsed.count > 0)) throw new Error('bad_scene');
    normalize(parsed);
    const meta = parsed.meta, splat = parsed.kind === 'splat';
    const keep = splat ? pickSplats(parsed) : stratified(parsed.count, Math.min(parsed.count, MAX_POINTS));
    const n = keep.length;
    if (!n) throw new Error('no_points');
    const P = parsed.pos, min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let k = 0; k < n; k++) for (let c = 0; c < 3; c++) { const v = P[keep[k] * 3 + c]; if (v < min[c]) min[c] = v; if (v > max[c]) max[c] = v; }
    for (let c = 0; c < 3; c++) if (max[c] - min[c] < 1e-6) { min[c] -= 5e-7; max[c] += 5e-7; }
    const spacing = splat ? meta.spacing : meta.spacing * Math.sqrt(parsed.count / n);
    const buf = new ArrayBuffer(HEADER + n * (splat ? 16 : 9));
    const dv = new DataView(buf), bytes = new Uint8Array(buf);
    dv.setUint32(0, MAGIC, true);
    bytes[4] = splat ? KIND.splat : KIND.pointcloud; bytes[5] = 1;
    dv.setUint32(8, n, true);
    const floats = [meta.aspect, min[0], min[1], min[2], max[0], max[1], max[2], meta.frontZ, spacing, meta.centerX, meta.centerY, meta.frontW, meta.frontH];
    floats.forEach((v, i) => dv.setFloat32(12 + i * 4, v, true));
    const q = new Uint16Array(buf, HEADER, n * 3);
    for (let k = 0; k < n; k++) for (let c = 0; c < 3; c++) {
      q[k * 3 + c] = clamp(Math.round((P[keep[k] * 3 + c] - min[c]) / (max[c] - min[c]) * 65535), 0, 65535);
    }
    if (!splat) {
      const rgb = new Uint8Array(buf, HEADER + n * 6, n * 3);
      for (let k = 0; k < n; k++) for (let c = 0; c < 3; c++) rgb[k * 3 + c] = parsed.rgb[keep[k] * 3 + c];
    } else {
      const rgba = new Uint8Array(buf, HEADER + n * 6, n * 4), sc = new Uint8Array(buf, HEADER + n * 10, n * 3);
      const rq = new Int8Array(buf, HEADER + n * 13, n * 3);
      for (let k = 0; k < n; k++) {
        const i = keep[k];
        for (let c = 0; c < 4; c++) rgba[k * 4 + c] = parsed.rgba[i * 4 + c];
        for (let c = 0; c < 3; c++) sc[k * 3 + c] = clamp(Math.round((Math.log(Math.max(parsed.scale[i * 3 + c], 1e-30)) + 10) * 16), 0, 255);
        const sign = parsed.rot[i * 4] < 0 ? -1 : 1;      // w >= 0, so w = sqrt(1 - x² - y² - z²)
        for (let c = 0; c < 3; c++) rq[k * 3 + c] = clamp(Math.round(sign * parsed.rot[i * 4 + 1 + c] * 127), -127, 127);
      }
    }
    return buf;
  }

  // Zero-copy views over the blob's bytes plus the header. Throws on anything malformed.
  function decodeH3D(input) {
    const bytes = toBytes(input);
    if (bytes.byteLength < HEADER || bytes.byteOffset % 4) throw new Error('h3d_header');
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (dv.getUint32(0, true) !== MAGIC) throw new Error('h3d_magic');
    const kind = bytes[4], n = dv.getUint32(8, true);
    if ((kind !== KIND.pointcloud && kind !== KIND.splat) || bytes[5] !== 1) throw new Error('h3d_kind');
    const per = kind === KIND.splat ? 16 : 9, cap = kind === KIND.splat ? MAX_SPLATS : MAX_POINTS;
    if (!(n > 0) || n > cap || bytes.byteLength !== HEADER + n * per) throw new Error('h3d_size');
    const f = i => dv.getFloat32(12 + i * 4, true);
    const head = {
      kind, count: n, aspect: f(0), min: [f(1), f(2), f(3)], max: [f(4), f(5), f(6)],
      frontZ: f(7), spacing: f(8), centerX: f(9), centerY: f(10), frontW: f(11), frontH: f(12),
    };
    const all = [head.aspect, ...head.min, ...head.max, head.frontZ, head.spacing, head.centerX, head.centerY, head.frontW, head.frontH];
    if (!all.every(isFinite) || !validAspect(head.aspect) || !(head.frontZ < 0) || !(head.spacing > 0) || !(head.frontW > 0) || !(head.frontH > 0)
      || head.min.some((v, c) => !(v <= head.max[c]))) throw new Error('h3d_header');
    const base = bytes.byteOffset + HEADER, buffer = bytes.buffer;
    head.portal = kind === KIND.splat ? 'splat' : 'ply';
    head.body = new Uint8Array(buffer, base, n * per);
    head.pos = new Uint16Array(buffer, base, n * 3);
    if (kind === KIND.pointcloud) head.rgb = new Uint8Array(buffer, base + n * 6, n * 3);
    else {
      head.rgba = new Uint8Array(buffer, base + n * 6, n * 4);
      head.scale = new Uint8Array(buffer, base + n * 10, n * 3);
      head.rot = new Int8Array(buffer, base + n * 13, n * 3);
    }
    return head;
  }

  // GPU-ready float positions (the shaders dequantize on their own; sorting needs floats).
  function positions(d) {
    const out = new Float32Array(d.count * 3), r = [0, 1, 2].map(c => (d.max[c] - d.min[c]) / 65535);
    for (let i = 0; i < d.count; i++) for (let c = 0; c < 3; c++) out[i * 3 + c] = d.min[c] + d.pos[i * 3 + c] * r[c];
    return out;
  }

  // One RGBA32UI texel per splat: x|y<<16, z|sx<<16|sy<<24, rgba, sz|qx<<8|qy<<16|qz<<24.
  function packSplatTexels(d) {
    const rows = Math.max(1, Math.ceil(d.count / DATA_W)), out = new Uint32Array(DATA_W * rows * 4);
    const qb = new Uint8Array(d.rot.buffer, d.rot.byteOffset, d.rot.byteLength);
    for (let i = 0; i < d.count; i++) {
      const o = i * 4;
      out[o] = (d.pos[i * 3] | (d.pos[i * 3 + 1] << 16)) >>> 0;
      out[o + 1] = (d.pos[i * 3 + 2] | (d.scale[i * 3] << 16) | (d.scale[i * 3 + 1] << 24)) >>> 0;
      out[o + 2] = (d.rgba[i * 4] | (d.rgba[i * 4 + 1] << 8) | (d.rgba[i * 4 + 2] << 16) | (d.rgba[i * 4 + 3] << 24)) >>> 0;
      out[o + 3] = (d.scale[i * 3 + 2] | (qb[i * 3] << 8) | (qb[i * 3 + 1] << 16) | (qb[i * 3 + 2] << 24)) >>> 0;
    }
    return { data: out, rows };
  }

  // ------------------------------------------------------------ matrices (column-major, like room.js)
  function mul4(a, b) {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
      o[c * 4 + r] = s;
    }
    return o;
  }
  function frustum(l, r, b, t, n, f) {
    return new Float32Array([2 * n / (r - l), 0, 0, 0, 0, 2 * n / (t - b), 0, 0,
      (r + l) / (r - l), (t + b) / (t - b), -(f + n) / (f - n), -1, 0, 0, -2 * f * n / (f - n), 0]);
  }
  function perspective(fov, aspect, near, far) {
    const t = near * Math.tan(fov / 2);
    return frustum(-t * aspect, t * aspect, -t, t, near, far);
  }
  function lookAt(eye, target) {
    let fx = target[0] - eye[0], fy = target[1] - eye[1], fz = target[2] - eye[2];
    const fl = Math.hypot(fx, fy, fz) || 1; fx /= fl; fy /= fl; fz /= fl;
    let sx = fy * 0 - fz * 1, sy = fz * 0 - fx * 0, sz = fx * 1 - fy * 0;   // f x up(0,1,0)
    const sl = Math.hypot(sx, sy, sz) || 1; sx /= sl; sy /= sl; sz /= sl;
    const ux = sy * fz - sz * fy, uy = sz * fx - sx * fz, uz = sx * fy - sy * fx;
    return new Float32Array([sx, ux, -fx, 0, sy, uy, -fy, 0, sz, uz, -fz, 0,
      -(sx * eye[0] + sy * eye[1] + sz * eye[2]), -(ux * eye[0] + uy * eye[1] + uz * eye[2]), fx * eye[0] + fy * eye[1] + fz * eye[2], 1]);
  }

  // The scene -> frame transform. The scene's front plane centre lands on the glass centre
  // (RECESS behind it) with ONE isotropic scale that fills the window. If the true depth
  // would recede more than MAX_DEPTH behind the glass, a relief-perspective transform
  // (a projective map that keeps every ray through the original camera) compresses depth:
  // seen from the sweet spot the picture is unchanged, and nothing is ever stretched sideways.
  function portalModel(meta, f) {
    const dn = Math.max(-meta.frontZ, 1e-3), df = Math.max(-meta.min[2], dn * 1.0001);
    const angW = meta.frontW / dn, angH = meta.frontH / dn;
    const apex = Math.min(f.w / angW, f.h / angH);           // sweet-spot distance in front of the glass
    const r = df / dn;
    let beta = 0;
    if (apex * (r - 1) > MAX_DEPTH) {
      const R = 1 + MAX_DEPTH / apex;
      beta = (r - R) / (df * (R - 1));
    }
    const wf = 1 + beta * dn;
    const s = Math.min(f.w / (meta.frontW / wf), f.h / (meta.frontH / wf));
    const tx = f.x - s * meta.centerX / wf, ty = f.y - s * meta.centerY / wf, tz = (f.z - RECESS) - s * meta.frontZ / wf;
    const model = new Float32Array([s, 0, 0, 0, 0, s, 0, 0, -beta * tx, -beta * ty, s - beta * tz, -beta, tx, ty, tz, 1]);
    const depth = s * (df / (1 + beta * df) - dn / wf);
    return { model, s, beta, frontDepth: dn, apex, depth };
  }
  function transformPoint(m, x, y, z) {
    const w = m[3] * x + m[7] * y + m[11] * z + m[15];
    return [(m[0] * x + m[4] * y + m[8] * z + m[12]) / w, (m[1] * x + m[5] * y + m[9] * z + m[13]) / w, (m[2] * x + m[6] * y + m[10] * z + m[14]) / w];
  }

  // ------------------------------------------------------------ the safe viewing cone (no black borders)
  // Glass-local coordinates: the glass centre is the origin, depth z > 0 goes INTO the wall,
  // the eye stands at distance D in front. After portalModel() the scene is a frustum: apex
  // (the original camera) at distance A - RECESS in front of the glass and laterally at o,
  // front plane RECESS behind the glass with half-width F (exactly W / 2 on the axis that
  // fills the window, W / 2 up to aspect rounding on the other one), back plane at
  // z_b = RECESS + depth. Every ray from the eye
  // through the glass must still be inside that frustum at the back plane, which gives the
  // exact safe lateral interval  e in [e0 - S, e0 + S]  at distance D:
  //   S(D)  = (D / z_b) * (h_b - W / 2) - W / 2,    h_b = F * (A - RECESS + z_b) / A
  //   e0(D) = -c_b * D / z_b,                       c_b = o * (RECESS - z_b) / A
  // With F = W / 2 and o = 0 this is S = (W / 2) * (D * (1 - RECESS / z_b) / A - 1).
  const SAFE_IN = 0.85, SAFE_OUT = 0.98;   // soft clamp: identity inside 0.85 S, asymptote 0.98 S
  // C1 soft clamp of |u|: identity up to a, then a hyperbolic knee that approaches b and never reaches it.
  function softClamp(u, a, b) {
    const m = Math.abs(u);
    if (m <= a) return u;
    const span = b - a;
    if (!(span > 0)) return Math.sign(u) * a;
    const t = m - a;
    return Math.sign(u) * (a + span * t / (span + t));
  }
  // C1 soft floor: exact above lo + knee, then lo + knee² / (knee + t), always > lo.
  function softFloor(v, lo, knee) {
    const top = lo + knee;
    if (v >= top) return v;
    const t = top - v;
    return lo + knee * knee / (knee + t);
  }
  // One axis of the frustum: back half-width, back centre, and the distance where S = 0
  // (Infinity for a letterboxed axis, whose bars no eye position can fill).
  function coneAxis(F, half, o, A, zb) {
    const hb = F * (A - RECESS + zb) / A, cb = o * (RECESS - zb) / A;
    return { hb, cb, zero: hb > half * (1 + 1e-9) ? half * zb / (hb - half) : Infinity };
  }
  // The pure numbers behind the clamp. dist: the eye distance to evaluate halfX / halfY at
  // (default: the frame's eye distance, else the safe minimum distance).
  function safeViewSpec(meta, f, dist, place) {
    place = place || portalModel(meta, f);
    const A = place.apex, zb = Math.max(RECESS + place.depth, RECESS + 0.05);
    const dn = Math.max(-meta.frontZ, 1e-3);
    const ax = coneAxis(A * meta.frontW / dn / 2, f.w / 2, -A * meta.centerX / dn, A, zb);
    const ay = coneAxis(A * meta.frontH / dn / 2, f.h / 2, -A * meta.centerY / dn, A, zb);
    // Never closer than this: even a centred eye would see past the frustum (1.04 keeps a
    // margin). Capped so a letterboxed scene is only centred, never sheared without limit.
    const safeDist = Math.max(A * 1.04, A + 0.08, Math.min(1.04 * Math.max(ax.zero, ay.zero), 3 * A));
    const knee = Math.max(0.15, 0.25 * A);
    const D = finite(dist) ? dist : f.eye && finite(f.eye.z) ? f.eye.z - f.z : safeDist;
    const at = (axis, half) => ({ half: Math.max(0, (D / zb) * (axis.hb - half) - half), centre: -axis.cb * D / zb });
    const X = at(ax, f.w / 2), Y = at(ay, f.h / 2);
    return { apex: A, safeDist, knee, dist: D, halfX: X.half, halfY: Y.half, centerX: X.centre, centerY: Y.centre, backZ: zb, depth: place.depth };
  }
  // The eye the scene is rendered for: the real eye inside the safe cone (bit-exact), else
  // smoothly pulled back into it (C1 everywhere, so walking never shows a jump).
  function clampPortalEye(meta, f, place) {
    place = place || portalModel(meta, f);
    const ex = f.eye.x - f.x, ey = f.eye.y - f.y, D = f.eye.z - f.z;
    const base = safeViewSpec(meta, f, D, place);
    const Dc = softFloor(D, base.safeDist, base.knee);
    const s = Dc === D ? base : safeViewSpec(meta, f, Dc, place);
    const pull = (e, centre, half) => (Math.abs(e - centre) <= SAFE_IN * half ? e
      : centre + softClamp(e - centre, SAFE_IN * half, SAFE_OUT * half));
    const exc = pull(ex, s.centerX, s.halfX), eyc = pull(ey, s.centerY, s.halfY);
    const clamped = exc !== ex || eyc !== ey || Dc !== D;
    return { clamped, ex, ey, D, exc, eyc, Dc, halfX: s.halfX, halfY: s.halfY, centerX: s.centerX, centerY: s.centerY,
      safeDist: s.safeDist, knee: s.knee, apex: s.apex,
      eye: { x: f.eye.x, y: f.eye.y, z: f.eye.z }, safe: { x: f.x + exc, y: f.y + eyc, z: f.z + Dc } };
  }
  // The glass-preserving affine shear  X' = X + ((z - gz) / (Ec.z - gz)) * (E - Ec):
  // the glass plane z = gz is fixed, Ec + t (G - Ec) maps onto E + t (G - E) for every glass
  // point G (what Ec sees through the window, E now sees through the same window), and
  // z' - gz = (z - gz) * (E.z - gz) / (Ec.z - gz), so everything behind the glass stays behind.
  // Same-depth points keep their lateral spacing, so point sizes need no correction.
  // Returns null when E === Ec (nothing to do).
  function shearMatrix(gz, E, Ec) {
    const dx = E.x - Ec.x, dy = E.y - Ec.y, dz = E.z - Ec.z, Dc = Ec.z - gz;
    if (!dx && !dy && !dz) return null;
    if (!(Dc > 1e-6)) throw new Error('bad_safe_eye');
    return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, dx / Dc, dy / Dc, 1 + dz / Dc, 0,
      -dx * gz / Dc, -dy * gz / Dc, -dz * gz / Dc, 1]);
  }
  // portalModel() plus the view clamp: inside the safe cone the model is returned untouched.
  function portalPlace(meta, f, clampOn = true) {
    const place = portalModel(meta, f);
    if (!clampOn || !f.eye) return { ...place, pointScaleMul: 1, clamp: null };
    const c = clampPortalEye(meta, f, place);
    const S = c.clamped ? shearMatrix(f.z, c.eye, c.safe) : null;
    if (!S) return { ...place, pointScaleMul: 1, clamp: c };
    return { ...place, model: mul4(S, place.model), baseModel: place.model, shear: S, pointScaleMul: 1, clamp: c };
  }

  // Back-to-front order by view depth: one 16-bit counting (radix bucket) pass.
  const SORT_COUNTS = new Uint32Array(65537);
  function sortOrder(cpuPos, count, vm, out, keys, buckets) {
    const m2 = vm[2], m6 = vm[6], m10 = vm[10], m14 = vm[14], m3 = vm[3], m7 = vm[7], m11 = vm[11], m15 = vm[15];
    const depth = keys || new Float32Array(count);
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < count; i++) {
      const x = cpuPos[i * 3], y = cpuPos[i * 3 + 1], z = cpuPos[i * 3 + 2];
      const d = (m2 * x + m6 * y + m10 * z + m14) / (m3 * x + m7 * y + m11 * z + m15);
      depth[i] = d;
      if (d < lo) lo = d;
      if (d > hi) hi = d;
    }
    const order = out || new Uint32Array(count);
    SORT_COUNTS.fill(0);
    const k = hi > lo ? 65535 / (hi - lo) : 0;
    const bucket = buckets && buckets.length >= count ? buckets : new Uint16Array(count);
    for (let i = 0; i < count; i++) { const b = ((depth[i] - lo) * k) | 0; bucket[i] = b; SORT_COUNTS[b + 1]++; }
    for (let b = 0; b < 65536; b++) SORT_COUNTS[b + 1] += SORT_COUNTS[b];
    for (let i = 0; i < count; i++) order[SORT_COUNTS[bucket[i]]++] = i;   // most negative z (farthest) first
    return order;
  }

  // ------------------------------------------------------------ shaders (GLSL ES 3.00, WebGL 2)
  const POINTS_VS = `#version 300 es
precision highp float;
in vec3 aPos;
in vec3 aColor;
uniform mat4 uView, uProj, uModel;
uniform vec3 uMin, uRange;
uniform float uPointScale, uFrontDepth;
out vec3 vColor;
void main() {
  vec3 p = uMin + aPos * uRange;
  vec4 wh = uModel * vec4(p, 1.0);
  vec4 viewPos = uView * vec4(wh.xyz / wh.w, 1.0);
  gl_Position = uProj * viewPos;
  // Picture-born clouds are spaced like pixels: the gap grows with depth (and shrinks with
  // the relief map's 1 / w), so the disc does too.
  float grow = max(-p.z, 1e-3) / uFrontDepth / wh.w;
  gl_PointSize = clamp(uPointScale * grow / max(-viewPos.z, 0.08), 1.5, 48.0);
  vColor = aColor;
}`;
  const POINTS_FS = `#version 300 es
precision mediump float;
in vec3 vColor;
out vec4 fragColor;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  if (dot(d, d) > 0.25) discard;
  fragColor = vec4(vColor, 1.0);
}`;
  const SPLAT_VS = `#version 300 es
precision highp float;
precision highp int;
precision highp usampler2D;
uniform usampler2D uData;
uniform mat4 uView, uProj, uModel;
uniform vec3 uMin, uRange;
uniform vec2 uViewport;
in vec2 aCorner;
in uint aIndex;
out vec4 vColor;
out vec2 vOffset;
void main() {
  uvec4 t = texelFetch(uData, ivec2(int(aIndex % ${DATA_W}u), int(aIndex / ${DATA_W}u)), 0);
  vec3 p = uMin + vec3(float(t.x & 65535u), float(t.x >> 16u), float(t.y & 65535u)) / 65535.0 * uRange;
  vec4 wh = uModel * vec4(p, 1.0);
  vec3 wp = wh.xyz / wh.w;
  vec3 viewPos = (uView * vec4(wp, 1.0)).xyz;
  if (viewPos.z > -0.02) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); vColor = vec4(0.0); vOffset = vec2(0.0); return; }
  vec3 sc = exp(vec3(float((t.y >> 16u) & 255u), float(t.y >> 24u), float(t.w & 255u)) / 16.0 - 10.0);
  vec3 qi = vec3(float((t.w >> 8u) & 255u), float((t.w >> 16u) & 255u), float(t.w >> 24u));
  qi = (qi - step(127.5, qi) * 256.0) / 127.0;
  float x = qi.x, y = qi.y, z = qi.z, w = sqrt(max(0.0, 1.0 - dot(qi, qi)));
  mat3 R = mat3(
    1.0 - 2.0 * (y * y + z * z), 2.0 * (x * y + w * z), 2.0 * (x * z - w * y),
    2.0 * (x * y - w * z), 1.0 - 2.0 * (x * x + z * z), 2.0 * (y * z + w * x),
    2.0 * (x * z + w * y), 2.0 * (y * z - w * x), 1.0 - 2.0 * (x * x + y * y));
  mat3 M = R * mat3(sc.x, 0.0, 0.0, 0.0, sc.y, 0.0, 0.0, 0.0, sc.z);
  mat3 cov3d = M * transpose(M);
  // Jacobian of the (projective) portal map at p, then the view rotation.
  vec3 c = vec3(uModel[0][3], uModel[1][3], uModel[2][3]);
  mat3 W = mat3(uView) * ((mat3(uModel) - outerProduct(wp, c)) / wh.w);
  mat3 covView = W * cov3d * transpose(W);
  float fx = uProj[0][0] * uViewport.x * 0.5, fy = uProj[1][1] * uViewport.y * 0.5, iz = 1.0 / -viewPos.z;
  float limX = 1.3 / max(abs(uProj[0][0]), 1e-4), limY = 1.3 / max(abs(uProj[1][1]), 1e-4);
  float tx = clamp(viewPos.x * iz, -limX, limX) * -viewPos.z;
  float ty = clamp(viewPos.y * iz, -limY, limY) * -viewPos.z;
  mat3 J = mat3(fx * iz, 0.0, 0.0, 0.0, fy * iz, 0.0, fx * tx * iz * iz, fy * ty * iz * iz, 0.0);
  mat3 cov2d = J * covView * transpose(J);
  float a = cov2d[0][0] + 0.3, b = cov2d[0][1], d = cov2d[1][1] + 0.3;
  float mid = 0.5 * (a + d), rad = length(vec2(0.5 * (a - d), b));
  float l1 = mid + rad, l2 = max(mid - rad, 0.1);
  vec2 e1 = abs(b) > 1e-6 ? normalize(vec2(b, l1 - a)) : (a >= d ? vec2(1.0, 0.0) : vec2(0.0, 1.0));
  vec2 e2 = vec2(-e1.y, e1.x);
  vec2 offset = aCorner.x * min(sqrt(l1), 1024.0) * e1 + aCorner.y * min(sqrt(l2), 1024.0) * e2;
  vec4 clip = uProj * vec4(viewPos, 1.0);
  clip.xy += offset * 2.0 / uViewport * clip.w;
  gl_Position = clip;
  vOffset = aCorner;
  vColor = vec4(float(t.z & 255u), float((t.z >> 8u) & 255u), float((t.z >> 16u) & 255u), float(t.z >> 24u)) / 255.0;
}`;
  const SPLAT_FS = `#version 300 es
precision mediump float;
in vec4 vColor;
in vec2 vOffset;
out vec4 fragColor;
void main() {
  float r = dot(vOffset, vOffset);
  if (r > 9.0) discard;
  float alpha = vColor.a * exp(-0.5 * r);
  if (alpha < 1.0 / 255.0) discard;
  fragColor = vec4(vColor.rgb * alpha, alpha);
}`;
  const GLASS_VS = `#version 300 es
precision highp float;
in vec3 pos;
uniform mat4 uViewProj, uModel;
uniform float uFar;
void main() {
  vec4 c = uViewProj * uModel * vec4(pos, 1.0);
  if (uFar > 0.5) c.z = c.w * 0.9999;
  gl_Position = c;
}`;
  const GLASS_FS = `#version 300 es
precision mediump float;
uniform vec4 uColor;
out vec4 fragColor;
void main() { fragColor = uColor; }`;

  // ------------------------------------------------------------ GL programs (lazy, per context)
  const progCache = new WeakMap();
  const supportsGl2 = gl => !!gl && typeof gl.createVertexArray === 'function' && typeof gl.drawArraysInstanced === 'function'
    && typeof gl.vertexAttribIPointer === 'function' && typeof gl.vertexAttribDivisor === 'function';
  const lost = gl => typeof gl.isContextLost === 'function' && !!gl.isContextLost();

  function compile(gl, vs, fs, attribs, uniforms) {
    const p = gl.createProgram(), shaders = [];
    try {
      for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
        const s = gl.createShader(type);
        shaders.push(s);
        gl.shaderSource(s, src);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
          if (typeof console !== 'undefined') console.warn('photo-portal shader:', gl.getShaderInfoLog(s));
          gl.deleteProgram(p);
          return null;
        }
        gl.attachShader(p, s);
      }
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { gl.deleteProgram(p); return null; }
    } finally { for (const s of shaders) gl.deleteShader(s); }
    const A = {}, U = {};
    for (const a of attribs) A[a] = gl.getAttribLocation(p, a);
    for (const u of uniforms) U[u] = gl.getUniformLocation(p, u);
    return { prog: p, A, U };
  }

  function programs(gl) {
    if (!supportsGl2(gl) || lost(gl)) return null;
    const have = progCache.get(gl);
    if (have === false) return null;
    if (have && (typeof gl.isProgram !== 'function' || gl.isProgram(have.points.prog))) return have;
    const points = compile(gl, POINTS_VS, POINTS_FS, ['aPos', 'aColor'], ['uView', 'uProj', 'uModel', 'uMin', 'uRange', 'uPointScale', 'uFrontDepth']);
    const splats = points && compile(gl, SPLAT_VS, SPLAT_FS, ['aCorner', 'aIndex'], ['uData', 'uView', 'uProj', 'uModel', 'uMin', 'uRange', 'uViewport']);
    const glass = splats && compile(gl, GLASS_VS, GLASS_FS, ['pos'], ['uViewProj', 'uModel', 'uFar', 'uColor']);
    if (!glass) {
      if (points) gl.deleteProgram(points.prog);
      if (splats) gl.deleteProgram(splats.prog);
      if (!lost(gl)) progCache.set(gl, false);      // a real failure: never retried every frame
      return null;
    }
    const P = { points, splats, glass, glassVaos: new Map(), gen: {} };
    progCache.set(gl, P);
    return P;
  }

  // ------------------------------------------------------------ GPU scenes
  function createScene(gl, P, d) {
    const scene = { kind: d.kind, count: d.count, meta: d, P, buffers: [], textures: [], vaos: [] };
    const vao = gl.createVertexArray();
    scene.vaos.push(vao);
    scene.vao = vao;
    gl.bindVertexArray(vao);
    try {
      if (d.kind === KIND.pointcloud) {
        const A = P.points.A, buf = gl.createBuffer();
        scene.buffers.push(buf);
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, d.body, gl.STATIC_DRAW);
        if (A.aPos >= 0) { gl.enableVertexAttribArray(A.aPos); gl.vertexAttribPointer(A.aPos, 3, gl.UNSIGNED_SHORT, true, 6, 0); }
        if (A.aColor >= 0) { gl.enableVertexAttribArray(A.aColor); gl.vertexAttribPointer(A.aColor, 3, gl.UNSIGNED_BYTE, true, 3, d.count * 6); }
      } else {
        const A = P.splats.A, packed = packSplatTexels(d), tex = gl.createTexture();
        scene.textures.push(tex);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32UI, DATA_W, packed.rows, 0, gl.RGBA_INTEGER, gl.UNSIGNED_INT, packed.data);
        for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST],
          [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.activeTexture(gl.TEXTURE0);
        const corners = gl.createBuffer(), index = gl.createBuffer();
        scene.buffers.push(corners, index);
        gl.bindBuffer(gl.ARRAY_BUFFER, corners);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-3, -3, 3, -3, -3, 3, 3, 3]), gl.STATIC_DRAW);
        if (A.aCorner >= 0) { gl.enableVertexAttribArray(A.aCorner); gl.vertexAttribPointer(A.aCorner, 2, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(A.aCorner, 0); }
        scene.order = new Uint32Array(d.count);
        for (let i = 0; i < d.count; i++) scene.order[i] = i;
        gl.bindBuffer(gl.ARRAY_BUFFER, index);
        gl.bufferData(gl.ARRAY_BUFFER, scene.order, gl.DYNAMIC_DRAW);
        if (A.aIndex >= 0) { gl.enableVertexAttribArray(A.aIndex); gl.vertexAttribIPointer(A.aIndex, 1, gl.UNSIGNED_INT, 0, 0); gl.vertexAttribDivisor(A.aIndex, 1); }
        scene.indexBuffer = index;
        scene.cpuPos = positions(d);
        scene.keys = new Float32Array(d.count);
        scene.buckets = new Uint16Array(d.count);
        scene.sortKey = null;
        scene.sorts = 0;
      }
    } catch (err) {
      destroyScene(gl, scene);
      throw err;
    } finally {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindVertexArray(null);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
    }
    return scene;
  }

  function destroyScene(gl, scene) {
    if (!scene || !gl || lost(gl)) return;
    for (const v of scene.vaos) gl.deleteVertexArray(v);
    for (const b of scene.buffers) gl.deleteBuffer(b);
    for (const t of scene.textures) gl.deleteTexture(t);
    scene.vaos.length = scene.buffers.length = scene.textures.length = 0;
  }

  // Re-sort only when the 8 matrix entries that decide view depth moved past an epsilon.
  function ensureSorted(gl, scene, vm) {
    const key = [vm[2], vm[6], vm[10], vm[14], vm[3], vm[7], vm[11], vm[15]];
    const prev = scene.sortKey;
    if (prev && key.every((v, i) => Math.abs(v - prev[i]) <= 1e-4 * Math.max(1, Math.abs(prev[i])))) return false;
    sortOrder(scene.cpuPos, scene.count, vm, scene.order, scene.keys, scene.buckets);
    gl.bindBuffer(gl.ARRAY_BUFFER, scene.indexBuffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, scene.order);
    scene.sortKey = key;
    scene.sorts++;
    return true;
  }

  // Draws the scene with the current depth / stencil state. Leaves its program and VAO bound.
  function drawScene(gl, P, scene, view, proj, place, viewport) {
    const d = scene.meta, range = [d.max[0] - d.min[0], d.max[1] - d.min[1], d.max[2] - d.min[2]];
    if (scene.kind === KIND.pointcloud) {
      const S = P.points;
      gl.useProgram(S.prog);
      gl.bindVertexArray(scene.vao);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
      gl.uniformMatrix4fv(S.U.uView, false, view);
      gl.uniformMatrix4fv(S.U.uProj, false, proj);
      gl.uniformMatrix4fv(S.U.uModel, false, place.model);
      gl.uniform3f(S.U.uMin, d.min[0], d.min[1], d.min[2]);
      gl.uniform3f(S.U.uRange, range[0], range[1], range[2]);
      gl.uniform1f(S.U.uFrontDepth, place.frontDepth);
      gl.uniform1f(S.U.uPointScale, d.spacing * place.s * viewport[1] * proj[5] * POINT_FILL * (place.pointScaleMul || 1));
      gl.drawArrays(gl.POINTS, 0, scene.count);
      return;
    }
    const S = P.splats;
    gl.useProgram(S.prog);
    ensureSorted(gl, scene, mul4(view, place.model));
    gl.bindVertexArray(scene.vao);
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, scene.textures[0]);
    gl.uniform1i(S.U.uData, 1);
    gl.uniformMatrix4fv(S.U.uView, false, view);
    gl.uniformMatrix4fv(S.U.uProj, false, proj);
    gl.uniformMatrix4fv(S.U.uModel, false, place.model);
    gl.uniform3f(S.U.uMin, d.min[0], d.min[1], d.min[2]);
    gl.uniform3f(S.U.uRange, range[0], range[1], range[2]);
    gl.uniform2f(S.U.uViewport, viewport[0], viewport[1]);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, scene.count);
    // An integer texture must never stay where room.js's float sampler could see it.
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
  }

  // ------------------------------------------------------------ the LRU scene cache
  const cache = new Map();            // key -> { key, state, scene, decoded, gl, used }
  const failedKeys = new WeakSet();
  let useClock = 0;
  const isDecoded = s => !!s && typeof s === 'object' && (s.kind === KIND.pointcloud || s.kind === KIND.splat) && s.pos && s.count > 0;

  function dropAll(gl, destroy) {
    for (const e of cache.values()) if (destroy && e.scene) destroyScene(e.gl || gl, e.scene);
    cache.clear();
  }

  function obtain(gl, P, f) {
    const key = f.key || f.source;
    if (!key || (typeof key === 'object' && failedKeys.has(key))) return null;
    let e = cache.get(key);
    if (e && e.scene && (e.gl !== gl || e.scene.P !== P)) {
      // Another context, or programs rebuilt after a context loss: load again from the source.
      if (e.gl !== gl) destroyScene(e.gl, e.scene);
      cache.delete(key);
      e = null;
    }
    if (!e) {
      e = { key, state: 'loading', scene: null, decoded: null, gl, used: 0 };
      cache.set(key, e);
      const fail = () => { if (typeof key === 'object') failedKeys.add(key); if (cache.get(key) === e) cache.delete(key); };
      const src = f.source;
      try {
        if (isDecoded(src)) { e.decoded = src; e.state = 'decoded'; }
        else if (src && typeof src.arrayBuffer === 'function') {
          Promise.resolve(src.arrayBuffer()).then(buf => {
            if (cache.get(key) !== e) return;
            e.decoded = decodeH3D(buf); e.state = 'decoded';
          }).catch(fail);
        } else { e.decoded = decodeH3D(src); e.state = 'decoded'; }
      } catch { fail(); return null; }
    }
    e.used = ++useClock;
    if (!e.scene && e.decoded) {
      try { e.scene = createScene(gl, P, e.decoded); e.gl = gl; e.state = 'ready'; e.decoded = null; }
      catch (error) { if (typeof console !== 'undefined') console.warn('photo-portal upload:', error); if (typeof key === 'object') failedKeys.add(key); cache.delete(key); return null; }
    }
    return e;
  }

  function evict(keep) {
    while (cache.size > MAX_CACHED) {
      let victim = null;
      for (const e of cache.values()) if (!keep.has(e.key) && (!victim || e.used < victim.used)) victim = e;
      if (!victim) break;
      if (victim.scene) destroyScene(victim.gl, victim.scene);
      cache.delete(victim.key);
    }
  }

  // ------------------------------------------------------------ batching
  // frame: { tex, source, key, x, y, z, w, h, glow, group, eye, focusDist, viewProj, view, proj }
  // (x, y, z) is the centre of the glass in the coordinates of eye / view / viewProj; the
  // glass looks along +Z, as every picture on the gallery and 回忆馆 walls does.
  const queue = [];
  function beginBatch() { queue.length = 0; }
  function pending() { return queue.length; }
  function queueFrame(f) {
    if (!f || !f.tex || !(f.w > 0 && f.h > 0) || !f.eye || !f.viewProj || !f.view || !f.proj) return false;
    queue.push(f);
    return true;
  }
  function frameDistance(f) {
    const cam = Math.hypot(f.eye.x - f.x, f.eye.y - f.y, f.eye.z - f.z);
    return finite(f.focusDist) ? Math.min(cam, f.focusDist) : cam;
  }
  function stencilOk(gl, opts) {
    if (opts.stencil === false) return false;
    if (gl && typeof gl.getContextAttributes === 'function') {
      const a = gl.getContextAttributes();
      return !!(a && a.stencil);
    }
    return opts.stencil === true;
  }
  const glassModel = f => new Float32Array([f.w, 0, 0, 0, 0, f.h, 0, 0, 0, 0, 1, 0, f.x, f.y, f.z, 1]);
  function glassVao(gl, P, quad) {
    let v = P.glassVaos.get(quad.buf);
    if (v) return v;
    v = gl.createVertexArray();
    gl.bindVertexArray(v);
    gl.bindBuffer(gl.ARRAY_BUFFER, quad.buf);
    const l = P.glass.A.pos;
    if (l >= 0) { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, 3, gl.FLOAT, false, 32, 0); }
    gl.bindVertexArray(null);
    P.glassVaos.set(quad.buf, v);
    return v;
  }

  // The 4-step stencil portal for one frame.
  function drawPortal(gl, P, quad, f, scene, viewport, clampOn = true) {
    const G = P.glass, count = quad.count || 6, model = glassModel(f);
    const vao = glassVao(gl, P, quad);
    gl.enable(gl.DEPTH_TEST);
    // Step 1: stencil = 1 wherever the glass is visible (depth tested, nothing written).
    gl.enable(gl.STENCIL_TEST);
    gl.stencilMask(0xFF);
    gl.stencilFunc(gl.ALWAYS, 1, 0xFF);
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
    gl.colorMask(false, false, false, false);
    gl.depthMask(false);
    gl.depthFunc(gl.LEQUAL);
    gl.useProgram(G.prog);
    gl.bindVertexArray(vao);
    gl.uniformMatrix4fv(G.U.uViewProj, false, f.viewProj);
    gl.uniformMatrix4fv(G.U.uModel, false, model);
    gl.uniform1f(G.U.uFar, 0);
    gl.uniform4f(G.U.uColor, BACKDROP[0], BACKDROP[1], BACKDROP[2], BACKDROP[3]);
    gl.drawArrays(gl.TRIANGLES, 0, count);
    // Step 2: inside the window, depth back to far and a dark warm backdrop.
    gl.colorMask(true, true, true, true);
    gl.depthMask(true);
    gl.depthFunc(gl.ALWAYS);
    gl.stencilMask(0x00);
    gl.stencilFunc(gl.EQUAL, 1, 0xFF);
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
    gl.uniform1f(G.U.uFar, 1);
    gl.drawArrays(gl.TRIANGLES, 0, count);
    // Step 3: the real scene, only where stencil == 1.
    gl.depthFunc(gl.LEQUAL);
    // Seen from outside the safe cone, the scene is sheared so the window stays full (no black edge).
    const place = portalPlace(scene.meta, f, clampOn);
    drawScene(gl, P, scene, f.view, f.proj, place, viewport);
    // Step 4: seal the window at the glass's true depth, so characters in front win.
    gl.disable(gl.BLEND);
    gl.colorMask(false, false, false, false);
    gl.depthMask(true);
    gl.depthFunc(gl.ALWAYS);
    gl.useProgram(G.prog);
    gl.bindVertexArray(vao);
    gl.uniformMatrix4fv(G.U.uViewProj, false, f.viewProj);
    gl.uniformMatrix4fv(G.U.uModel, false, model);
    gl.uniform1f(G.U.uFar, 0);
    gl.drawArrays(gl.TRIANGLES, 0, count);
    gl.stencilMask(0xFF);
    gl.clear(gl.STENCIL_BUFFER_BIT);
    gl.colorMask(true, true, true, true);
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.STENCIL_TEST);
    gl.bindVertexArray(null);
    return place;
  }

  // Draws the nearest queued portal (closest MAX_ACTIVE_PORTALS within PORTAL_DIST) and
  // hands every other frame back in `skipped` so room.js draws its 2D cover the plain way.
  // Leaves another program bound: the caller must call resetGlCache() afterwards (room.js
  // does). Blending, colour / depth / stencil masks and the depth func are restored here.
  function flushBatch(gl, quad, opts = {}) {
    const list = queue.splice(0, queue.length);
    if (!list.length) return { drawn: 0, skipped: [] };
    if (gl && lost(gl)) { dropAll(gl, false); return { drawn: 0, skipped: list }; }
    const P = quad && quad.buf && stencilOk(gl, opts) && !opts.flat ? programs(gl) : null;
    if (!P) return { drawn: 0, skipped: list };
    const near = [];
    for (const f of list) {
      // Never open a portal from behind the glass (3P orbit behind a north wall).
      if (!f.source || !(f.eye.z > f.z + 0.05)) continue;
      const d = frameDistance(f);
      if (d < PORTAL_DIST) near.push({ f, d });
    }
    near.sort((a, b) => a.d - b.d);
    const ready = new Map(), keepKeys = new Set();
    for (const { f } of near.slice(0, MAX_ACTIVE_PORTALS)) {
      const e = obtain(gl, P, f);
      if (!e) continue;
      keepKeys.add(e.key);
      if (e.scene) ready.set(f, e.scene);
    }
    evict(keepKeys);
    if (!ready.size) return { drawn: 0, skipped: list };
    const viewport = [opts.viewportW || gl.drawingBufferWidth || 1, opts.viewportH || gl.drawingBufferHeight || 1];
    const skipped = [];
    let drawn = 0;
    try {
      for (const f of list) {
        const scene = ready.get(f);
        if (!scene) { skipped.push(f); continue; }
        drawPortal(gl, P, quad, f, scene, viewport, opts.clamp !== false);
        drawn++;
        if (typeof opts.onDraw === 'function') opts.onDraw(f.group);
      }
    } finally {
      gl.bindVertexArray(null);
      gl.disable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ZERO);
      gl.colorMask(true, true, true, true);
      gl.depthMask(true);
      gl.depthFunc(gl.LEQUAL);
      gl.stencilMask(0xFF);
      gl.disable(gl.STENCIL_TEST);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.activeTexture(gl.TEXTURE0);
    }
    return { drawn, skipped };
  }

  function cacheInfo() {
    return { size: cache.size, ready: [...cache.values()].filter(e => e.scene).length, keys: [...cache.keys()] };
  }
  function disposeCache(gl) { dropAll(gl, true); }
  function resetGl(gl) { dropAll(gl, !!gl); }

  // ------------------------------------------------------------ browser helpers
  const hasDom = () => typeof document !== 'undefined' && document && typeof document.createElement === 'function';
  function canvasOf(w, h) {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w));
    c.height = Math.max(1, Math.round(h));
    return c;
  }
  const toJpeg = (c, q) => new Promise(ok => c.toBlob(ok, 'image/jpeg', q));
  function coverSize(aspect, maxEdge) {
    const a = validAspect(aspect) || 1.5, m = Math.max(16, Math.round(maxEdge));
    return a >= 1 ? { w: m, h: Math.max(8, Math.round(m / a)) } : { w: Math.max(8, Math.round(m * a)), h: m };
  }
  // The original camera's framing, widened to the cover's exact aspect (backdrop fills the rest).
  function coverProjection(d, aspect) {
    const dn = -d.frontZ, near = Math.max(0.01, dn * 0.05), far = Math.max(-d.min[2] * 2 + 1, dn * 4);
    let angW = d.frontW / dn, angH = d.frontH / dn;
    if (angW / angH > aspect) angH = angW / aspect; else angW = angH * aspect;
    const cx = d.centerX / dn, cy = d.centerY / dn;
    return frustum((cx - angW / 2) * near, (cx + angW / 2) * near, (cy - angH / 2) * near, (cy + angH / 2) * near, near, far);
  }
  const IDENTITY = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

  // One lazy offscreen WebGL 2 context for every cover (Safari / iPadOS context limits).
  let helper = null;
  function helperGl() {
    if (helper && !lost(helper.gl)) return helper;
    helper = null;
    const c = canvasOf(4, 4);
    const g = c.getContext('webgl2', { antialias: true, preserveDrawingBuffer: true, premultipliedAlpha: false, alpha: false });
    if (!g) return null;
    helper = { canvas: c, gl: g };
    return helper;
  }
  function renderCoverGl(d, w, h) {
    const H = helperGl();
    if (!H) return null;
    const g = H.gl, P = programs(g);
    if (!P) return null;
    H.canvas.width = w; H.canvas.height = h;
    let scene = null;
    try {
      scene = createScene(g, P, d);
      g.viewport(0, 0, w, h);
      g.clearColor(BACKDROP[0], BACKDROP[1], BACKDROP[2], 1);
      g.clear(g.COLOR_BUFFER_BIT | g.DEPTH_BUFFER_BIT);
      g.enable(g.DEPTH_TEST);
      g.depthFunc(g.LEQUAL);
      drawScene(g, P, scene, IDENTITY, coverProjection(d, w / h), { model: IDENTITY, s: 1, frontDepth: -d.frontZ }, [w, h]);
      const out = canvasOf(w, h);
      out.getContext('2d').drawImage(H.canvas, 0, 0);
      return out;
    } finally {
      g.bindVertexArray(null);
      g.disable(g.BLEND);
      g.depthMask(true);
      if (scene) destroyScene(g, scene);
      H.canvas.width = 1; H.canvas.height = 1;
    }
  }
  // No WebGL 2 at all: a small z-buffered software splat of the same front view.
  function renderCoverCpu(d, w, h) {
    const c = canvasOf(w, h), x2 = c.getContext('2d'), img = x2.createImageData(w, h), px = img.data;
    const zb = new Float32Array(w * h).fill(Infinity), proj = coverProjection(d, w / h), pos = positions(d);
    for (let i = 0; i < w * h; i++) { px[i * 4] = 15; px[i * 4 + 1] = 13; px[i * 4 + 2] = 20; px[i * 4 + 3] = 255; }
    const stride = Math.max(1, Math.floor(d.count / 300000)), splat = d.kind === KIND.splat;
    for (let i = 0; i < d.count; i += stride) {
      if (splat && d.rgba[i * 4 + 3] < 60) continue;
      const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
      const cw = -z;
      if (!(cw > 1e-3)) continue;
      const sx = ((proj[0] * x + proj[8] * z) / cw * 0.5 + 0.5) * w, sy = (0.5 - (proj[5] * y + proj[9] * z) / cw * 0.5) * h;
      const world = splat ? 2 * Math.exp(Math.max(d.scale[i * 3], d.scale[i * 3 + 1], d.scale[i * 3 + 2]) / 16 - 10) : d.spacing * cw / -d.frontZ * 2.3 * stride ** 0.5;
      const r = clamp(Math.round(world / cw * proj[5] * h / 4), 0, 6);
      const col = splat ? [d.rgba[i * 4], d.rgba[i * 4 + 1], d.rgba[i * 4 + 2]] : [d.rgb[i * 3], d.rgb[i * 3 + 1], d.rgb[i * 3 + 2]];
      for (let yy = Math.round(sy) - r; yy <= Math.round(sy) + r; yy++) {
        if (yy < 0 || yy >= h) continue;
        for (let xx = Math.round(sx) - r; xx <= Math.round(sx) + r; xx++) {
          if (xx < 0 || xx >= w) continue;
          const o = yy * w + xx;
          if (cw >= zb[o]) continue;
          zb[o] = cw;
          px[o * 4] = col[0]; px[o * 4 + 1] = col[1]; px[o * 4 + 2] = col[2];
        }
      }
    }
    x2.putImageData(img, 0, 0);
    return c;
  }
  let coverChain = Promise.resolve();
  function renderCoverThumb(h3d, maxEdge = 1024) {
    const job = coverChain.then(async () => {
      if (!hasDom()) throw new Error('no_canvas');
      const d = decodeH3D(h3d), { w, h } = coverSize(d.aspect, maxEdge);
      let c = null;
      try { c = renderCoverGl(d, w, h); } catch (error) { if (typeof console !== 'undefined') console.warn('photo-portal cover:', error); c = null; }
      if (!c) c = renderCoverCpu(d, w, h);
      const blob = await toJpeg(c, 0.92);
      if (!blob) throw new Error('encode_failed');
      return blob;
    });
    coverChain = job.catch(() => {});
    return job;
  }

  async function importFile(file) {
    if (!file || !isPortalFile(file.name)) throw new Error('not_3d');
    if (typeof Blob !== 'function') throw new Error('no_blob');
    const parsed = await parse(await file.arrayBuffer(), file.name);
    const h3d = encodeH3D(parsed);
    const head = decodeH3D(h3d);
    const thumb = await renderCoverThumb(h3d, 1024);
    return { name: file.name, video: false, blob: new Blob([h3d], { type: MIME }), thumb,
      portal: head.portal, portalAspect: Math.round(head.aspect * 1000) / 1000 };
  }

  // ------------------------------------------------------------ the 3D lightbox
  // Orbits a target in the middle of the scene within a safe front cone; scroll zooms.
  const VIEW_YAW = 32 * Math.PI / 180, VIEW_PITCH = 18 * Math.PI / 180;
  function viewerCamera(d, yaw, pitch, zoom) {
    const dn = -d.frontZ, df = -d.min[2], dm = Math.min((dn + df) / 2, dn * 3);
    const target = [d.centerX / dn * dm, d.centerY / dn * dm, -dm];
    const dist = Math.hypot(...target) * zoom;
    const bx = -target[0], by = -target[1], bz = -target[2], bl = Math.hypot(bx, by, bz) || 1;
    const baseYaw = Math.atan2(bx / bl, bz / bl), basePitch = Math.asin(clamp(by / bl, -1, 1));
    const ya = baseYaw + yaw, pa = clamp(basePitch + pitch, -1.2, 1.2);
    const eye = [target[0] + dist * Math.cos(pa) * Math.sin(ya), target[1] + dist * Math.sin(pa), target[2] + dist * Math.cos(pa) * Math.cos(ya)];
    return { eye, target, view: lookAt(eye, target) };
  }

  function openPortalViewer(container, source, opts = {}) {
    const state = { closed: false, raf: 0, gl: null, scene: null, canvas: null, listeners: [] };
    const ctl = {
      close() {
        if (state.closed) return;
        state.closed = true;
        if (state.raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(state.raf);
        for (const [el, type, fn] of state.listeners) el.removeEventListener(type, fn);
        const g = state.gl;
        if (g && !lost(g)) {
          if (state.scene) destroyScene(g, state.scene);
          const ext = g.getExtension('WEBGL_lose_context');
          if (ext) ext.loseContext();
        }
        if (state.canvas && state.canvas.parentNode) state.canvas.parentNode.removeChild(state.canvas);
        state.gl = state.scene = state.canvas = null;
      },
      get closed() { return state.closed; },
    };
    ctl.ready = (async () => {
      if (!hasDom() || !container) throw new Error('no_canvas');
      const buf = source && typeof source.arrayBuffer === 'function' ? await source.arrayBuffer() : source;
      if (state.closed) return false;
      const d = decodeH3D(buf);
      const canvas = document.createElement('canvas');
      canvas.className = 'portal-viewer';
      canvas.style.cssText = 'display:block;width:100%;height:100%;touch-action:none;cursor:grab';
      const g = canvas.getContext('webgl2', { antialias: true, alpha: false });
      state.canvas = canvas; state.gl = g;
      const P = g && programs(g);
      if (!P) throw new Error('no_webgl2');
      container.appendChild(canvas);
      state.scene = createScene(g, P, d);
      const cur = { yaw: 0, pitch: 0, zoom: 1 }, want = { yaw: 0, pitch: 0, zoom: 1 };
      let dirty = true;
      const on = (el, type, fn, o) => { el.addEventListener(type, fn, o); state.listeners.push([el, type, fn]); };
      const aim = e => {
        const r = canvas.getBoundingClientRect();
        if (!(r.width > 0 && r.height > 0)) return;
        want.yaw = clamp(((e.clientX - r.left) / r.width - 0.5) * 2, -1, 1) * VIEW_YAW;
        want.pitch = -clamp(((e.clientY - r.top) / r.height - 0.5) * 2, -1, 1) * VIEW_PITCH;
      };
      on(canvas, 'pointermove', e => { aim(e); });
      on(canvas, 'pointerdown', e => { canvas.style.cursor = 'grabbing'; aim(e); try { canvas.setPointerCapture(e.pointerId); } catch {} });
      on(canvas, 'pointerup', () => { canvas.style.cursor = 'grab'; });
      on(canvas, 'pointercancel', () => { canvas.style.cursor = 'grab'; });
      on(canvas, 'click', e => e.stopPropagation());
      on(canvas, 'wheel', e => { e.preventDefault(); e.stopPropagation(); want.zoom = clamp(want.zoom * Math.exp(e.deltaY * 0.0012), 0.35, 1.6); }, { passive: false });
      const frame = () => {
        if (state.closed) return;
        state.raf = requestAnimationFrame(frame);
        const dpr = Math.min(typeof devicePixelRatio === 'number' ? devicePixelRatio : 1, 2);
        const w = Math.max(1, Math.round(canvas.clientWidth * dpr)), h = Math.max(1, Math.round(canvas.clientHeight * dpr));
        if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; dirty = true; }
        const k = opts.reduced ? 1 : 0.15;
        for (const n of ['yaw', 'pitch', 'zoom']) {
          const delta = want[n] - cur[n];
          if (Math.abs(delta) > 1e-5) { cur[n] += delta * k; dirty = true; }
        }
        if (!dirty || lost(g)) return;
        dirty = false;
        const camera = viewerCamera(d, cur.yaw, cur.pitch, cur.zoom);
        // The field of view of the original picture: at rest the lightbox shows exactly the photo.
        const dn = -d.frontZ, half = Math.max(d.frontH / dn, d.frontW / dn / (w / h)) / 2 * 1.04;
        const proj = perspective(2 * Math.atan(half), w / h, Math.max(0.005, dn * 0.02), Math.max(-d.min[2] * 4, dn * 8));
        g.viewport(0, 0, w, h);
        g.clearColor(BACKDROP[0], BACKDROP[1], BACKDROP[2], 1);
        g.clear(g.COLOR_BUFFER_BIT | g.DEPTH_BUFFER_BIT);
        g.enable(g.DEPTH_TEST);
        g.depthFunc(g.LEQUAL);
        drawScene(g, P, state.scene, camera.view, proj, { model: IDENTITY, s: 1, frontDepth: dn }, [w, h]);
        g.bindVertexArray(null);
      };
      state.raf = requestAnimationFrame(frame);
      return true;
    })();
    ctl.ready.catch(() => ctl.close());
    return ctl;
  }

  return Object.freeze({
    PORTAL_DIST, MAX_ACTIVE_PORTALS, MAX_CACHED, MAX_POINTS, MAX_SPLATS, MIN_SPLAT_ALPHA, SH_C0, MIME, HEADER,
    MAX_INPUT, BIG_CLOUD, PARSE_SAMPLE, BIG_SPLATS, SPLAT_PARSE_CAP,
    RECESS, MAX_DEPTH, BACKDROP, POINT_FILL, KIND,
    isPortalFile, validPortal, validAspect,
    parsePly, parseSpz, parse, normalize, encodeH3D, decodeH3D, positions, stratified, angularSpacing,
    portalModel, transformPoint, sortOrder, safeViewSpec, clampPortalEye, shearMatrix, portalPlace, softClamp, softFloor, frameDistance, coverSize, mul4, lookAt, perspective,
    beginBatch, queueFrame, flushBatch, pending, cacheInfo, disposeCache, resetGl,
    renderCoverThumb, importFile, openPortalViewer, viewerCamera,
    shaderSource: Object.freeze({ pointsVertex: POINTS_VS, pointsFragment: POINTS_FS, splatVertex: SPLAT_VS,
      splatFragment: SPLAT_FS, glassVertex: GLASS_VS, glassFragment: GLASS_FS }),
  });
})();
if (typeof globalThis !== 'undefined') globalThis.housePhotoPortal = housePhotoPortal;
