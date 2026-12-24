// B0a pixel baseline. Works on the untouched HEAD and on B0a alike: it only uses
// globals that already existed before B0a (enterWorld, travel, toggleView, kid ...).
//
//   node tools/b0-baseline.mjs capture <outDir>
//   node tools/b0-baseline.mjs compare <beforeDir> <afterDir>
//
// capture: isolated headless Chrome (fresh temp profile), DPR=1, fixed timezone,
// fixed Date (2026-12-13 10:30:00 local), seeded Math.random, virtual
// performance.now and a manual requestAnimationFrame, so every frame is stepped
// by the tool with a fixed dt. CSS transitions/animations are switched off.
// Software GL (SwiftShader) by default for run-to-run stability; B0_GPU=1 to skip.
// capture refuses a non-empty outDir, fails on any page exception, remote request
// or JS dialog (alert/confirm/prompt), and asserts the room/view before each shot.
// compare: first validates both baselines (manifest present and parseable, no
// errors, exactly the 24 shotMatrix() PNGs and nothing else, same fixed inputs,
// GL backend, Chrome build and viewports), then decodes the PNGs in Node and
// counts differing pixels. Any validation failure or diff > 0 exits non-zero.
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile, rm, readdir } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import zlib from 'node:zlib';

// ------------------------------------------------------------------ fixed inputs
export const FIXED = Object.freeze({
  timezone: 'Asia/Shanghai',
  local: [2026, 11, 13, 10, 30, 0],       // 2026-12-13 10:30:00, month is 0-based
  seed: 0x2026_1213,
  frameMs: 1000 / 60,
  settleFrames: 6,
});

const HALL = [['south', 0, 15], ['mid', 0, 0], ['north', 0, -18]];
const ROOMS = ['游戏室', '照片厅', '回忆馆', '日记室', '编程室', '音乐室', '花园'];

// 24 shots: desktop covers the hall (3 points) and all 7 rooms in both views;
// portrait and landscape each add one third- and one first-person shot.
export function shotMatrix() {
  const list = [];
  const add = (vp, room, fp, at) => list.push({
    name: `${vp.id}-${room === '大厅' ? 'hall-' + at[0] : 'room' + ROOMS.indexOf(room)}-${fp ? '1p' : '3p'}`,
    viewport: vp, room, firstPerson: fp, at: at ? { x: at[1], z: at[2] } : null,
  });
  const desktop = { id: 'desktop', width: 1280, height: 850 };
  const portrait = { id: 'portrait', width: 390, height: 844 };
  const landscape = { id: 'landscape', width: 844, height: 390 };
  for (const fp of [false, true]) for (const h of HALL) add(desktop, '大厅', fp, h);
  for (const fp of [false, true]) for (const r of ROOMS) add(desktop, r, fp, null);
  add(portrait, '大厅', false, HALL[1]);
  add(portrait, '游戏室', true, null);
  add(landscape, '花园', false, null);
  add(landscape, '照片厅', true, null);
  return list;
}

// Runs in the page before any app script.
export function injectedSource({ local, seed }) {
  return `(() => {
  const RealDate = Date;
  const FIXED = new RealDate(${local.join(',')}).getTime();
  let virt = 0;
  class FixedDate extends RealDate {
    constructor(...a) { if (a.length) super(...a); else super(FIXED + virt); }
    static now() { return FIXED + virt; }
  }
  globalThis.Date = FixedDate;
  let s = ${seed >>> 0};
  Math.random = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const realNow = performance.now.bind(performance);
  performance.now = () => virt;
  const queue = new Map();
  let id = 0;
  globalThis.requestAnimationFrame = cb => { queue.set(++id, cb); return id; };
  globalThis.cancelAnimationFrame = n => { queue.delete(n); };
  let stepMs = 0;
  globalThis.__b0 = Object.freeze({
    step(n, ms) {
      const t0 = realNow();
      for (let i = 0; i < n; i++) {
        virt += ms;
        const due = [...queue.values()];
        queue.clear();
        for (const cb of due) cb(virt);
      }
      stepMs = (realNow() - t0) / Math.max(1, n);
      return virt;
    },
    get stepMs() { return stepMs; },
    get virtualMs() { return virt; },
  });
  const calm = () => {
    const st = document.createElement('style');
    st.textContent = '*,*::before,*::after{transition:none!important;animation:none!important;caret-color:transparent!important}';
    (document.head || document.documentElement).appendChild(st);
  };
  if (document.documentElement) calm(); else addEventListener('DOMContentLoaded', calm, { once: true });
})();`;
}

// Bumped when capture rules change; compare rejects baselines of another version.
export const MANIFEST_VERSION = 2;

// ------------------------------------------------------------------ PNG decode
export function decodePng(buf) {
  const SIG = [137, 80, 78, 71, 13, 10, 26, 10];
  if (buf.length < 8 || SIG.some((b, i) => buf[i] !== b)) throw Error('not a PNG');
  let pos = 8, width = 0, height = 0, depth = 0, type = 0, interlace = 0;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos), kind = buf.toString('latin1', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (kind === 'IHDR') {
      width = data.readUInt32BE(0); height = data.readUInt32BE(4);
      depth = data[8]; type = data[9]; interlace = data[12];
    } else if (kind === 'IDAT') idat.push(data);
    else if (kind === 'IEND') break;
    pos += 12 + len;
  }
  if (depth !== 8 || (type !== 6 && type !== 2) || interlace) {
    throw Error(`unsupported PNG (depth ${depth}, type ${type}, interlace ${interlace})`);
  }
  const bpp = type === 6 ? 4 : 3, stride = width * bpp;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  if (raw.length < height * (stride + 1)) throw Error('truncated PNG data');
  const out = new Uint8Array(width * height * 4);
  let prev = new Uint8Array(stride), cur = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)], row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? cur[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
      let v = row[i];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else if (f !== 0) throw Error('bad PNG filter ' + f);
      cur[i] = v & 255;
    }
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4, s = x * bpp;
      out[o] = cur[s]; out[o + 1] = cur[s + 1]; out[o + 2] = cur[s + 2];
      out[o + 3] = bpp === 4 ? cur[s + 3] : 255;
    }
    [prev, cur] = [cur, prev];
  }
  return { width, height, rgba: out };
}

export function comparePixels(a, b) {
  if (a.width !== b.width || a.height !== b.height) {
    return { sameSize: false, diffPixels: Math.max(a.width * a.height, b.width * b.height), maxChannelDiff: 255 };
  }
  let diffPixels = 0, maxChannelDiff = 0;
  for (let i = 0; i < a.rgba.length; i += 4) {
    let px = 0;
    for (let k = 0; k < 4; k++) {
      const d = Math.abs(a.rgba[i + k] - b.rgba[i + k]);
      if (d) { px = 1; if (d > maxChannelDiff) maxChannelDiff = d; }
    }
    diffPixels += px;
  }
  return { sameSize: true, diffPixels, maxChannelDiff };
}

// ------------------------------------------------------------------ capture
const wait = ms => new Promise(r => setTimeout(r, ms));

async function capture(outDir) {
  const out = resolve(outDir);
  await mkdir(out, { recursive: true });
  // Never mix with leftovers from an earlier run.
  if ((await readdir(out)).length) {
    console.error(`capture needs an empty output directory: ${out}`);
    return 1;
  }
  const profile = await mkdtemp(join(tmpdir(), 'house-b0-baseline-'));
  const args = ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile,
    '--window-size=1280,850', '--force-device-scale-factor=1', '--hide-scrollbars',
    '--disable-background-networking', '--no-default-browser-check', '--no-first-run',
    '--disable-features=Translate,MediaRouter', '--mute-audio', '--font-render-hinting=none'];
  if (process.env.B0_GPU !== '1') args.push('--use-angle=swiftshader', '--enable-unsafe-swiftshader');
  const chrome = spawn(process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    [...args, 'about:blank'], { stdio: 'ignore' });
  const errors = [];
  let socket, serial = 0;
  const replies = new Map();
  const send = (method, params = {}) => {
    const id = ++serial;
    return new Promise((ok, no) => {
      const timer = setTimeout(() => no(Error(method + ' timeout')), 30000);
      replies.set(id, msg => { clearTimeout(timer); msg.error ? no(Error(msg.error.message)) : ok(msg.result); });
      socket.send(JSON.stringify({ id, method, params }));
    });
  };
  const run = async expression => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw Error(exceptionDetails.exception?.description || exceptionDetails.text);
    return result.value;
  };
  const manifest = {
    tool: 'b0-baseline', version: MANIFEST_VERSION, createdReal: new Date().toISOString(), fixed: FIXED,
    chrome: null, gl: process.env.B0_GPU === '1' ? 'gpu' : 'swiftshader', shots: [], errors,
  };
  const started = Date.now();
  try {
    let port;
    for (let i = 0; i < 100 && !port; i++) {
      await wait(100);
      try { port = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]; } catch {}
    }
    if (!port) throw Error('Chrome failed to start (set CHROME=/path/to/chrome)');
    manifest.chrome = (await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()).Browser;
    const pages = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
    socket = new WebSocket(pages.find(t => t.type === 'page').webSocketDebuggerUrl);
    await new Promise((ok, no) => { socket.onopen = ok; socket.onerror = no; });
    socket.onmessage = ({ data }) => {
      const msg = JSON.parse(data);
      if (msg.id) { replies.get(msg.id)?.(msg); replies.delete(msg.id); }
      if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
      if (msg.method === 'Network.requestWillBeSent' && /^https?:/.test(msg.params.request.url)) errors.push('remote request ' + msg.params.request.url);
      if (msg.method === 'Page.javascriptDialogOpening') {
        // Unexpected dialogs (e.g. travel()'s "无法打开房间") are failures, not noise.
        errors.push(`dialog ${msg.params.type}: ${msg.params.message}`);
        send('Page.handleJavaScriptDialog', { accept: false }).catch(() => {});
      }
    };
    await send('Runtime.enable');
    await send('Page.enable');
    await send('Network.enable');
    await send('Browser.setDownloadBehavior', { behavior: 'deny' });
    await send('Emulation.setTimezoneOverride', { timezoneId: FIXED.timezone });
    await send('Emulation.setEmulatedMedia', { media: '', features: [
      { name: 'prefers-reduced-motion', value: 'no-preference' },
      { name: 'prefers-color-scheme', value: 'light' }] });
    await send('Page.addScriptToEvaluateOnNewDocument', { source: injectedSource(FIXED) });

    const url = new URL('../arcade/index.html', import.meta.url).href;
    const shots = shotMatrix();
    let viewportId = null;
    for (const shot of shots) {
      if (shot.viewport.id !== viewportId) {
        // A fresh page per viewport, so each group starts from the same state.
        viewportId = shot.viewport.id;
        await send('Emulation.setDeviceMetricsOverride',
          { width: shot.viewport.width, height: shot.viewport.height, deviceScaleFactor: 1, mobile: false });
        await send('Page.navigate', { url });
        let ready = false;
        for (let i = 0; i < 100 && !ready; i++) {
          await wait(100);
          ready = await run("typeof enterWorld==='function' && typeof scene!=='undefined' && ensureGalleryArranged().then(()=>galleryLoaded)").catch(() => false);
        }
        if (!ready) throw Error('house did not load');
        await run(`(async()=>{
          await enterWorld({id:'b0-baseline',name:'基线',created:Date.now(),played:Date.now(),room:null,games:{}},true);
          return true; })()`);
      }
      const view = shot.firstPerson ? 'true' : 'false';
      const at = shot.at ? `Object.assign(kid,{x:${shot.at.x},z:${shot.at.z}});` : '';
      await run(`(async()=>{
        if(document.getElementById('desk').open) desk.close();
        if(firstPerson!==${view}) toggleView();
        await travel(${JSON.stringify(shot.room)});
        resetDoors();
        ${at}
        Object.assign(kid,{face:Math.PI,moving:false,walk:0});
        clearKeys();
        clock=0;
        return true; })()`);
      await run(`__b0.step(${FIXED.settleFrames}, ${FIXED.frameMs})`);
      await wait(120);
      // Assert we are really where the shot says, in the right view.
      const where = await run(`({ scene, firstPerson, switching: typeof switching!=='undefined' && switching,
        area: typeof currentArea==='function' ? (currentArea()||{}).name ?? null : null,
        expectScene: scenes.includes(${JSON.stringify(shot.room)}) ? ${JSON.stringify(shot.room)} : '' })`);
      if (where.scene !== where.expectScene || (where.area !== null && where.area !== shot.room) ||
          where.firstPerson !== shot.firstPerson || where.switching) {
        errors.push(`${shot.name}: expected ${shot.room}/${shot.firstPerson ? '1p' : '3p'}, got ${JSON.stringify(where)}`);
      }
      if (errors.length) throw Error(`aborting at ${shot.name}: ${errors.length} error(s)`);
      const { data } = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
      const file = shot.name + '.png';
      await writeFile(join(out, file), Buffer.from(data, 'base64'));
      const info = await run(`({
        perf: typeof __perf!=='undefined' && __perf ? (typeof __perf.snapshot==='function' ? __perf.snapshot() : JSON.parse(JSON.stringify(__perf))) : null,
        stepMs: __b0.stepMs, virtualMs: __b0.virtualMs,
        canvas: [canvas.width, canvas.height], dpr: devicePixelRatio,
        scene, firstPerson, kid: {x:kid.x,z:kid.z,face:kid.face},
        prompt: document.getElementById('prompt').textContent })`);
      manifest.shots.push({ name: shot.name, file, viewport: shot.viewport, room: shot.room,
        firstPerson: shot.firstPerson, ...info });
      console.log(`  ${shot.name}  draws=${info.perf?.draws ?? '-'} tris=${info.perf?.tris ?? '-'} stepMs=${info.stepMs.toFixed(1)}`);
    }
  } finally {
    manifest.elapsedMs = Date.now() - started;
    await writeFile(join(out, 'manifest.json'), JSON.stringify(manifest, null, 1));
    try { socket?.close(); } catch {}
    chrome.kill();
    await wait(300);
    await rm(profile, { recursive: true, force: true }).catch(() => {});
  }
  console.log(`captured ${manifest.shots.length} shots in ${(manifest.elapsedMs / 1000).toFixed(1)}s -> ${out}`);
  if (errors.length) {
    console.error('page errors:\n  ' + errors.join('\n  '));
    return 1;
  }
  return 0;
}

// ------------------------------------------------------------------ compare
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Reads <dir>/manifest.json. Returns { manifest } or { error }.
export async function readManifest(dir) {
  let text;
  try { text = await readFile(join(dir, 'manifest.json'), 'utf8'); } catch { return { error: 'manifest.json missing' }; }
  try {
    const manifest = JSON.parse(text);
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) return { error: 'manifest.json is not an object' };
    return { manifest };
  } catch (e) { return { error: 'manifest.json unparseable: ' + e.message }; }
}

// One baseline on its own: a finished, error-free capture of exactly shotMatrix().
// `files` is the directory listing. Returns a list of problems (empty = valid).
export function checkBaseline(m, files) {
  const bad = [];
  if (m.tool !== 'b0-baseline') bad.push(`tool is ${JSON.stringify(m.tool)}, not "b0-baseline"`);
  if (m.version !== MANIFEST_VERSION) bad.push(`manifest version ${JSON.stringify(m.version)}, expected ${MANIFEST_VERSION} (recapture)`);
  if (!Array.isArray(m.errors)) bad.push('errors list missing');
  else if (m.errors.length) bad.push(`${m.errors.length} capture error(s): ${m.errors.slice(0, 3).join(' | ')}`);
  if (!same(m.fixed, FIXED)) bad.push('fixed inputs differ from this tool: ' + JSON.stringify(m.fixed));
  if (m.gl !== 'swiftshader' && m.gl !== 'gpu') bad.push('unknown GL backend ' + JSON.stringify(m.gl));
  if (typeof m.chrome !== 'string' || !m.chrome) bad.push('Chrome version not recorded');
  const expected = shotMatrix();
  const shots = Array.isArray(m.shots) ? m.shots : [];
  if (shots.length !== expected.length) bad.push(`manifest lists ${shots.length}/${expected.length} shots`);
  expected.forEach((e, i) => {
    const s = shots[i];
    if (!s) return;
    if (s.name !== e.name || s.file !== e.name + '.png') bad.push(`shot ${i} is ${s.name}/${s.file}, expected ${e.name}`);
    else if (!same(s.viewport, e.viewport) || s.room !== e.room || s.firstPerson !== e.firstPerson) bad.push(`${e.name}: viewport/room/view differ from shotMatrix()`);
    else if (s.dpr !== 1) bad.push(`${e.name}: devicePixelRatio ${s.dpr}`);
  });
  const pngs = new Set(files.filter(f => f.toLowerCase().endsWith('.png')));
  const want = new Set(expected.map(e => e.name + '.png'));
  const missing = [...want].filter(f => !pngs.has(f));
  const extra = [...pngs].filter(f => !want.has(f));
  if (missing.length) bad.push(`missing PNG: ${missing.join(', ')}`);
  if (extra.length) bad.push(`unexpected PNG (leftover?): ${extra.join(', ')}`);
  return bad;
}

// Two valid baselines must have been taken under the same conditions.
export function checkPair(mb, ma) {
  const bad = [];
  for (const k of ['version', 'fixed', 'gl', 'chrome']) {
    if (!same(mb[k], ma[k])) bad.push(`${k} differs: before=${JSON.stringify(mb[k])} after=${JSON.stringify(ma[k])}`);
  }
  const vp = m => (Array.isArray(m.shots) ? m.shots : []).map(s => [s.name, s.viewport, s.dpr]);
  if (!same(vp(mb), vp(ma))) bad.push('shot list / viewports differ');
  return bad;
}

export async function compare(beforeDir, afterDir, log = console) {
  const before = resolve(beforeDir), after = resolve(afterDir);
  const sides = [];
  let invalid = 0;
  for (const [label, dir] of [['before', before], ['after', after]]) {
    let files = [];
    try { files = await readdir(dir); } catch { log.error(`INVALID ${label}: cannot read ${dir}`); invalid++; sides.push(null); continue; }
    const { manifest, error } = await readManifest(dir);
    const problems = error ? [error] : checkBaseline(manifest, files);
    for (const p of problems) log.error(`INVALID ${label}: ${p}`);
    invalid += problems.length;
    sides.push(manifest || null);
  }
  const [mb, ma] = sides;
  if (mb && ma) for (const p of checkPair(mb, ma)) { log.error(`MISMATCH: ${p}`); invalid++; }
  if (invalid) {
    log.error(`FAIL: baselines are not comparable (${invalid} problem(s)); nothing was compared`);
    return 1;
  }
  const perfOf = (m, f) => m.shots.find(s => s.file === f)?.perf ?? null;
  const rows = [];
  let failed = 0;
  for (const shot of shotMatrix()) {
    const file = shot.name + '.png';
    const row = { file, beforePerf: perfOf(mb, file), afterPerf: perfOf(ma, file) };
    try {
      Object.assign(row, comparePixels(decodePng(await readFile(join(before, file))), decodePng(await readFile(join(after, file)))));
    } catch (e) {
      Object.assign(row, { error: String(e?.message || e), diffPixels: -1, maxChannelDiff: -1 });
    }
    if (row.diffPixels !== 0) failed++;
    rows.push(row);
    const fmt = p => p ? `${p.draws}/${p.tris}` : '-';
    log.log(`${row.diffPixels === 0 ? 'SAME' : 'DIFF'}  ${file}  diffPixels=${row.diffPixels} maxChannelDiff=${row.maxChannelDiff}` +
      `  draws/tris before=${fmt(row.beforePerf)} after=${fmt(row.afterPerf)}${row.error ? '  ' + row.error : ''}`);
  }
  const report = { before, after, total: rows.length, failed, rows };
  await writeFile(join(after, 'compare-report.json'), JSON.stringify(report, null, 1));
  log.log(failed ? `FAIL: ${failed}/${rows.length} images differ` : `PASS: ${rows.length}/${rows.length} images pixel-identical`);
  return failed ? 1 : 0;
}

// ------------------------------------------------------------------ cli
const isMain = (() => {
  try { return !!process.argv[1] && import.meta.url === pathToFileURL(realpathSync(resolve(process.argv[1]))).href; }
  catch { return false; }
})();
if (isMain) {
  const [cmd, a, b] = process.argv.slice(2);
  let code = 2;
  try {
    if (cmd === 'capture' && a) code = await capture(a);
    else if (cmd === 'compare' && a && b) code = await compare(a, b);
    else console.error('usage: node tools/b0-baseline.mjs capture <outDir>\n       node tools/b0-baseline.mjs compare <beforeDir> <afterDir>');
  } catch (err) {
    console.error(err?.stack || err);
    code = 1;
  }
  process.exit(code);
}
