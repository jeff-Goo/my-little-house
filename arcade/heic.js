// Reads iPhone HEIC pictures. A HEIC file holds one or many small HEVC video
// frames ("tiles"), plus a table that says where they are and how they fit
// together. The browser can decode HEVC video, so we only have to read the table.
'use strict';

// Walk the boxes between two positions: every box is [size][4-letter name][data].
function boxes(view, start, end) {
  const found = [];
  for (let at = start; at + 8 <= end;) {
    let size = view.getUint32(at), head = 8;
    const type = String.fromCharCode(...new Uint8Array(view.buffer, at + 4, 4));
    if (size === 1) { size = Number(view.getBigUint64(at + 8)); head = 16; }
    if (size === 0) size = end - at;
    if (size < head) break;
    found.push({ type, start: at + head, end: Math.min(end, at + size) });
    at += size;
  }
  return found;
}

function readHeic(buffer) {
  const view = new DataView(buffer);
  let at = 0;
  const num = n => { let v = 0; for (; n > 0; n--) v = v * 256 + view.getUint8(at++); return v; };
  const text = n => String.fromCharCode(...new Uint8Array(buffer, (at += n) - n, n));
  const meta = boxes(view, 0, buffer.byteLength).find(b => b.type === 'meta');
  if (!meta) throw new Error('not a HEIC picture');
  const inMeta = boxes(view, meta.start + 4, meta.end);
  const need = type => {
    const b = inMeta.find(x => x.type === type);
    if (!b) throw new Error(`HEIC without ${type}`);
    at = b.start;
    return b;
  };

  need('pitm');                                  // which item is the picture
  let version = num(1); num(3);
  const primary = num(version ? 4 : 2);

  const types = {};                              // item number -> kind
  const iinf = need('iinf');
  version = num(1); num(3); num(version ? 4 : 2);
  for (const b of boxes(view, at, iinf.end)) {
    at = b.start;
    const v = num(1); num(3);
    const id = num(v === 3 ? 4 : 2); num(2);
    types[id] = text(4);
  }

  const parts = {};                              // item number -> [[offset, length]]
  const idat = inMeta.find(b => b.type === 'idat');
  need('iloc');
  version = num(1); num(3);
  let sizes = num(1);
  const offsetSize = sizes >> 4, lengthSize = sizes & 15;
  sizes = num(1);
  const baseSize = sizes >> 4, indexSize = version ? sizes & 15 : 0;
  for (let n = num(version < 2 ? 2 : 4); n > 0; n--) {
    const id = num(version < 2 ? 2 : 4);
    const method = version ? num(2) & 15 : 0;    // 1 means "inside the idat box"
    num(2);
    const base = num(baseSize) + (method === 1 && idat ? idat.start : 0);
    parts[id] = [];
    for (let e = num(2); e > 0; e--) {
      num(indexSize);
      parts[id].push([base + num(offsetSize), num(lengthSize)]);
    }
  }
  const data = id => {
    const pieces = parts[id].map(([o, l]) => new Uint8Array(buffer, o, l));
    const out = new Uint8Array(pieces.reduce((sum, p) => sum + p.length, 0));
    pieces.reduce((o, p) => (out.set(p, o), o + p.length), 0);
    return out;
  };

  const tiles = {};                              // grid item -> its tiles, in order
  const iref = inMeta.find(b => b.type === 'iref');
  if (iref) {
    at = iref.start;
    version = num(1);
    for (const b of boxes(view, iref.start + 4, iref.end)) {
      at = b.start;
      const from = num(version ? 4 : 2), count = num(2);
      const to = Array.from({ length: count }, () => num(version ? 4 : 2));
      if (b.type === 'dimg') tiles[from] = to;
    }
  }

  // Properties (decoder settings, size, rotation) and which item has which.
  const iprp = need('iprp');
  const inProps = boxes(view, iprp.start, iprp.end);
  const ipco = inProps.find(b => b.type === 'ipco');
  const properties = boxes(view, ipco.start, ipco.end);
  const owned = {};
  for (const ipma of inProps.filter(b => b.type === 'ipma')) {
    at = ipma.start;
    const v = num(1), flags = num(3);
    for (let n = num(4); n > 0; n--) {
      const id = num(v ? 4 : 2);
      owned[id] = [];
      for (let k = num(1); k > 0; k--) {
        const index = flags & 1 ? num(2) & 0x7fff : num(1) & 0x7f;
        if (properties[index - 1]) owned[id].push(properties[index - 1]);
      }
    }
  }
  const property = (id, type) => (owned[id] || []).find(p => p.type === type);

  const exif = Object.keys(types).find(id => types[id] === 'Exif' && parts[id]);
  return { view, primary, types, tiles, data, property, exif: exif && data(+exif) };
}

// The decoder wants the picture's profile written as text, like "hvc1.1.6.L93.B0".
function codecName(c) {
  const profile = ['', 'A', 'B', 'C'][c[1] >> 6] + (c[1] & 31);
  let compat = 0;
  for (let i = 0; i < 32; i++) compat |= ((c[2 + (i >> 3)] >> (7 - i % 8)) & 1) << i;
  const limits = [...c.slice(6, 12)];
  while (limits.length && !limits[limits.length - 1]) limits.pop();
  return ['hvc1', profile, (compat >>> 0).toString(16), (c[1] & 32 ? 'H' : 'L') + c[12],
    ...limits.map(b => b.toString(16))].join('.').toUpperCase().replace('HVC1', 'hvc1');
}

// Returns the HEIC picture as a canvas, the right way up.
async function decodeHeic(blob) {
  const heic = readHeic(await blob.arrayBuffer());
  const { view, primary, data, property } = heic;
  const grid = heic.types[primary] === 'grid';
  const ids = grid ? heic.tiles[primary] : [primary];

  const settings = property(ids[0], 'hvcC');
  const size = property(ids[0], 'ispe');
  if (!settings || !size) throw new Error('unsupported kind of HEIC');
  const description = new Uint8Array(view.buffer.slice(settings.start, settings.end));
  const tileW = view.getUint32(size.start + 4), tileH = view.getUint32(size.start + 8);

  let columns = 1, width = tileW, height = tileH;
  if (grid) {
    const g = data(primary), wide = g[1] & 1 ? 4 : 2;
    const read = o => g.slice(o, o + wide).reduce((v, b) => v * 256 + b, 0);
    columns = g[3] + 1;
    width = read(4);
    height = read(4 + wide);
  }

  const canvas_ = document.createElement('canvas');
  canvas_.width = width;
  canvas_.height = height;
  const ctx = canvas_.getContext('2d');
  let failure = null, drawn = 0;
  const decoder = new VideoDecoder({
    output: frame => {
      const i = frame.timestamp;
      ctx.drawImage(frame, (i % columns) * tileW, Math.floor(i / columns) * tileH);
      frame.close();
      drawn++;
    },
    error: e => { failure = e; },
  });
  decoder.configure({ codec: codecName(description), codedWidth: tileW, codedHeight: tileH, description });
  ids.forEach((id, i) =>
    decoder.decode(new EncodedVideoChunk({ type: 'key', timestamp: i, data: data(id) })));
  await decoder.flush();
  decoder.close();
  if (failure || drawn < ids.length) throw failure || new Error('HEIC tiles missing');

  const rotation = property(primary, 'irot');
  const turns = rotation ? view.getUint8(rotation.start) & 3 : 0;   // quarter turns, anticlockwise
  if (!turns) return canvas_;
  const turned = document.createElement('canvas');
  turned.width = turns % 2 ? height : width;
  turned.height = turns % 2 ? width : height;
  const t = turned.getContext('2d');
  t.translate(turned.width / 2, turned.height / 2);
  t.rotate(-turns * Math.PI / 2);
  t.drawImage(canvas_, -width / 2, -height / 2);
  return turned;
}
