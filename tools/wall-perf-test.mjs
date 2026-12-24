#!/usr/bin/env node
// Parked wall screen: the Mac app's placement path, the four modules' quad traffic, the HUD's CSS
// and the room's resolution safeguard. No browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const read = rel => readFileSync(new URL(rel, root), 'utf8');
const SWIFT = read('desktop/mac/HouseDesktop.swift');

// ---------------------------------------------------------------- the Mac app
test('swift: a moving quad waits one vsync, a still one is placed at once, no watchdog', () => {
  assert.match(SWIFT, /private func applyWallQuad\(_ quad: \[String: Double\]\?\) \{\n\s*guard parked, let host = screenHost else \{ return \}/);
  assert.match(SWIFT, /applyWallQuad\(data\["quad"\] as\? \[String: Double\]\)/);
  assert.doesNotMatch(SWIFT, /_doAfterNextPresentationUpdate|0\.035|scheduleWallQuad|quadSeq|QuadSeq|presentationUpdateSel|NextPresentationIMP|supportsPresentationSync/);
  const apply = SWIFT.slice(SWIFT.indexOf('private func applyWallQuad'), SWIFT.indexOf('private func applyWallFill'));
  assert.match(apply, /guard let quad else \{\s*stopWallDisplayLink\(\)[\s\S]{0,120}setWallVisible\(host, visible: false\)/, 'hiding is immediate');
  assert.match(apply, /#available\(macOS 14\.0, \*\)[\s\S]{0,120}wallQuadMoved\(shown, quad\)[\s\S]{0,80}pendingWallQuad = quad/);
  assert.match(apply, /> 0\.5/);
  assert.match(apply, /window\.displayLink\(target: self, selector: #selector\(onWallDisplayLink\(_:\)\)\)/);
  assert.match(apply, /isPaused = true/, 'no ticks while the camera is still');
  assert.match(apply, /invalidate\(\)/);
  for (const [from, to] of [['private func closeScreen', 'private func wallHomography'], ['func applicationWillTerminate', 'private enum Main'],
    ['if action == "open" && parked {', 'setWallBelowHouse(false)']]) {
    const at = SWIFT.indexOf(from);
    assert.match(SWIFT.slice(at, SWIFT.indexOf(to, at)), /stopWallDisplayLink\(\)/, from);
  }
  assert.match(SWIFT, /host\.autoresizingMask = \[\]/);
  assert.match(SWIFT, /parkToken &\+= 1/, 'media resume retries still use the park token');
});

test('swift: unused keys are swallowed by the window and both web views', () => {
  const window = SWIFT.slice(SWIFT.indexOf('private final class HouseWindow'), SWIFT.indexOf('private final class WallWebView'));
  assert.match(window, /override func keyDown\(with event: NSEvent\) \{/);
  for (const name of ['HouseWebView', 'WallWebView']) {
    const at = SWIFT.indexOf(`private final class ${name}`), body = SWIFT.slice(at, SWIFT.indexOf('\n}\n', at));
    assert.match(body, /"noop:"/, name);
    assert.match(body, /"cancelOperation:"/, name);
    assert.match(body, /override func noResponder\(for eventSelector: Selector\)/, name);
  }
});

test('swift: bezel skirt behind the page, only while parked', () => {
  assert.match(SWIFT, /let skirt = CALayer\(\)/);
  assert.match(SWIFT, /skirt\.frame = bounds\.insetBy\(dx: -48, dy: -48\)/);
  assert.match(SWIFT, /host\.layer\?\.masksToBounds = false/);
  assert.match(SWIFT, /0x16 \/ 255\.0, green: 0x12 \/ 255\.0, blue: 0x14 \/ 255\.0/);
  assert.match(SWIFT, /host\.showSkirt\(supportsCutout\)/);
  assert.match(SWIFT, /if action == "open" \{ host\.showSkirt\(false\) \}/, 'a docked screen has no border over the house');
});

test('swift: visibility is written only on change; the perf log is opt-in and its script parses', () => {
  const place = SWIFT.slice(SWIFT.indexOf('private func placeWallQuad'), SWIFT.indexOf('private func applyWallQuad'));
  assert.doesNotMatch(place, /isHidden =|opacity = /);
  assert.match(SWIFT, /if host\.isHidden != hidden \{ host\.isHidden = hidden \}/);
  assert.match(SWIFT, /layer\.opacity != opacity \{ layer\.opacity = opacity \}/);
  assert.match(SWIFT, /environment\["HOUSE_WALL_PERF"\] == "1"/);
  const script = SWIFT.match(/static let script = """\n([\s\S]*?)\n\s*"""/)[1];
  const sent = [];
  let next;
  vm.runInNewContext(script, { window: { webkit: { messageHandlers: { houseBrowser: { postMessage: m => sent.push(m) } } } },
    requestAnimationFrame: fn => { next = fn; } });
  for (let i = 1; i <= 70; i++) next(i * 16);
  assert.equal(sent.length, 1);
  assert.deepEqual({ ...sent[0] }, { action: 'wallPerf', p95: 16 });
});

test('swift: the desktop host type-checks without diagnostics', { skip: process.platform !== 'darwin' }, () => {
  const run = spawnSync('/usr/bin/swiftc', ['-typecheck', '-parse-as-library', '-warnings-as-errors',
    fileURLToPath(new URL('desktop/mac/HouseDesktop.swift', root))], { encoding: 'utf8', timeout: 420000 });
  assert.equal(run.status, 0, run.stderr || String(run.error));
});

// ---------------------------------------------------------------- the four wall owners
function element(tag = 'div') {
  const node = {
    tagName: tag.toUpperCase(), children: [], style: {}, dataset: {}, attributes: {}, _text: '',
    hidden: false, value: '', className: '', clientWidth: 900, clientHeight: 600, offsetHeight: 40, open: false,
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    appendChild(c) { node.children.push(c); return c; }, append(...c) { node.children.push(...c); },
    replaceChildren(...c) { node.children = c; },
    get textContent() { return node._text; }, set textContent(v) { node._text = String(v); },
    setAttribute(k, v) { node.attributes[k] = String(v); }, removeAttribute() {}, getAttribute: () => null,
    addEventListener() {}, removeEventListener() {}, querySelector: () => null, querySelectorAll: () => [],
    contains: () => false, focus() {}, blur() {}, select() {}, click() {}, pause() {}, load() {},
    play: () => Promise.resolve(), showModal() { node.open = true; }, close() { node.open = false; },
    getBoundingClientRect: () => ({ x: 0, y: 0, left: 0, top: 0, width: 900, height: 600 }),
  };
  return node;
}
const VW = 1000, VH = 700;
// A head-on affine camera centred on height `cy`; `dx` slides the whole picture that many CSS px.
const camera = (cy, dx = 0) => new Float32Array([0.25, 0, 0, 0, 0, 0.25, 0, 0, 0, 0, 0, 0, dx * 2 / VW, -0.25 * cy, 0, 1]);

function house(files) {
  const messages = [], byId = new Map(), clock = { ms: 1000 };
  const body = element('body');
  const document = { body, documentElement: element('html'), activeElement: body, createElement: element,
    getElementById: id => (byId.has(id) ? byId : byId.set(id, element())).get(id),
    addEventListener() {}, removeEventListener() {} };
  const window = { innerHeight: VH, addEventListener() {}, removeEventListener() {}, open() {},
    houseDesktop: { native: true, cutout: true, postMessage: m => messages.push(JSON.parse(JSON.stringify(m))) } };
  const ctx = vm.createContext({ console, window, document, TextDecoder, TextEncoder, Blob, URL, Float32Array, Uint8Array,
    performance: { now: () => clock.ms }, localStorage: { getItem: () => null, setItem() {} }, setTimeout: () => 0,
    clearTimeout() {}, setInterval: () => 0, clearInterval() {}, clearKeys() {}, desk: element('dialog'),
    projection: camera(2), perspective: () => new Float32Array(16), mul: () => camera(2) });
  ctx.globalThis = ctx;
  for (const rel of files) vm.runInContext(read(rel), ctx, { filename: rel });
  return { ctx, messages, clock, get: expr => vm.runInContext(expr, ctx) };
}

// How each owner gets from nothing to a parked page. `cy` is the height of its screen.
const OWNERS = {
  cinema: { files: ['arcade/cinema.js'], name: 'houseCinema', scene: '影院', away: '大厅', cy: 2.1,
    park(wall, sync) { assert.equal(wall.openStream('youtube'), true); sync(); wall.parkWall(); } },
  webroom: { files: ['arcade/webroom.js'], name: 'houseWebRoom', scene: '网络房', away: '大厅', cy: 2.1,
    park(wall, sync) { wall.open('youtube'); sync(); wall.parkWall(); } },
  stereo: { files: ['arcade/stereo.js'], name: 'houseStereo', scene: '大厅', away: '照片厅', cy: 6.95,
    park(wall, sync) {
      assert.equal(wall.openMusicScreen(), true);
      for (let i = 0; i < 40; i++) wall.dockCamera({ view: null }, VW / VH, 1 / 60);
      sync(); wall.parkWall();
    } },
  study: { files: ['arcade/study-reader.js', 'arcade/study-screen.js'], name: 'houseStudy', scene: '日记室', away: '大厅', cy: 1.95,
    park(wall, sync) {
      assert.equal(wall.open(), true);
      wall.dockCamera({ view: null }, VW / VH, 1);
      sync(); wall.openWeRead(); sync(); wall.standUp();
    } },
};

for (const [label, o] of Object.entries(OWNERS)) {
  test(`${label}: still sends nothing, 0.2 px threshold, one exact quad after 100 ms, one null on leaving`, () => {
    const h = house(o.files);
    h.ctx.scene = o.scene;
    const wall = h.get(o.name);
    let dx = 0;
    const sync = () => wall.syncWallViewport(camera(o.cy, dx), VW, VH);
    o.park(wall, sync);
    const parked = h.messages.findLast(m => m.action === 'park');
    assert.ok(parked?.quad, 'parked with a quad');
    const x0 = parked.quad.blx;
    // Frames at 60 Hz with the picture slid by `at` px; returns the quads they sent.
    const frames = (at, n = 1) => {
      const from = h.messages.length;
      dx = at;
      for (let i = 0; i < n; i++) { h.clock.ms += 16; sync(); }
      return h.messages.slice(from).filter(m => m.action === 'quad');
    };
    const near = (quad, at) => assert.ok(Math.abs(quad.blx - x0 - at) < 0.002, `sent ${quad.blx - x0}, at ${at}`);

    assert.equal(frames(0, 60).length, 0, 'still camera');
    assert.equal(frames(0.1).length, 0);
    assert.equal(frames(0.18).length, 0);
    const moved = frames(0.25);
    assert.equal(moved.length, 1, 'cumulative 0.25 px from the last sent quad');
    near(moved[0].quad, 0.25);
    assert.equal(frames(0.35).length, 0, '0.1 px past it');
    assert.equal(frames(0.35, 6).length, 0, '96 ms of stillness');
    const settled = frames(0.35, 3);
    assert.equal(settled.length, 1, 'settled');
    near(settled[0].quad, 0.35);
    assert.equal(frames(0.35, 30).length, 0);
    // Continuous slow drift never settles, and is sent each time it adds up to 0.2 px.
    let sent = 0;
    for (let i = 1; i <= 60; i++) sent += frames(0.35 + i * 0.06).length;
    assert.equal(sent, 15);

    h.ctx.scene = o.away;
    const left = frames(dx, 30);
    assert.equal(left.length, 1, 'leaving the room');
    assert.equal(left[0].quad, null);
  });
}

for (const [label, o] of Object.entries(OWNERS)) {
  test(`${label}: a deferred quad leaves only on flushWallQuad, a null at once, a stale one never`, () => {
    const h = house(o.files);
    h.ctx.scene = o.scene;
    const wall = h.get(o.name);
    let dx = 0;
    const sync = () => wall.syncWallViewport(camera(o.cy, dx), VW, VH);
    o.park(wall, sync);
    h.ctx.window.__houseDeferWallQuad = true;
    const quads = () => h.messages.filter(m => m.action === 'quad');
    const move = at => { dx = at; h.clock.ms += 16; sync(); };
    const from = quads().length;
    move(5);
    assert.equal(quads().length, from, 'held until the draw is flushed');
    wall.flushWallQuad();
    assert.equal(quads().length, from + 1);
    wall.flushWallQuad();
    assert.equal(quads().length, from + 1, 'sent once');
    move(10);
    h.ctx.scene = o.away;
    move(10);
    assert.equal(quads().at(-1).quad, null, 'null is not deferred');
    const after = quads().length;
    wall.flushWallQuad();
    assert.equal(quads().length, after, 'the held quad was dropped');
  });
}

// ---------------------------------------------------------------- CSS
test('css: no backdrop blur on the dock, online bars or wall bars; hidden HUD leaves compositing', () => {
  const sheets = ['arcade/cinema.css', 'arcade/net.css', 'arcade/webroom.css', 'arcade/index.html', 'arcade/touch.css'];
  const targets = /\.media-dock(?![\w-])|#mpTrigger|#mpChatBar|#mpToast|\.(cinema|web|stereo)-wall-bar(?![\w-])/;
  let checked = 0;
  for (const file of sheets) {
    for (const [, selector, body] of read(file).replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!targets.test(selector)) continue;
      checked++;
      assert.doesNotMatch(body, /backdrop-filter/, `${file}: ${selector.trim()}`);
    }
  }
  assert.ok(checked > 10, String(checked));
  const index = read('arcade/index.html');
  const locked = index.slice(index.indexOf('body.mouse-locked #viewHint'), index.indexOf('#room {', index.indexOf('body.mouse-locked #viewHint')));
  assert.match(locked, /visibility: hidden !important;/);
  assert.match(locked, /visibility 0s linear \.22s/, 'after the fade');
  assert.match(read('arcade/cinema.css'), /#cinemaWallStage\.parked \{[^}]*will-change: transform;/);
});

// ---------------------------------------------------------------- the resolution safeguard
test('room: steps the DPR only when a parked wall runs long and the camera is calm', () => {
  const ROOM = read('arcade/room.js');
  const block = ROOM.slice(ROOM.indexOf('// DPR cap (B0b)'), ROOM.indexOf('// Interleaved vertices'));
  const ctx = vm.createContext({ window: {}, devicePixelRatio: 2 });
  vm.runInContext(block, ctx);
  const dpr = () => vm.runInContext('renderDpr()', ctx);
  let yaw = 0;
  const run = (seconds, gap, { parked = true, turn = 0 } = {}) => {
    for (let t = 0; t < seconds * 1000; t += gap) {
      yaw += turn * gap / 1000;
      const view = new Float32Array(16);
      view[2] = Math.sin(yaw); view[10] = Math.cos(yaw);
      ctx.wallPaceTick(gap, view, parked);
    }
  };
  run(30, 16.7);
  assert.equal(dpr(), 2);
  run(5, 30, { parked: false });
  assert.equal(dpr(), 2, 'not parked');
  run(1.5, 30);
  assert.equal(dpr(), 2, 'under 2 s');
  run(1, 30);
  assert.equal(dpr(), 1.5);
  run(2.1, 30);
  assert.equal(dpr(), 1.25);
  run(10, 30);
  assert.equal(dpr(), 1.25, 'the floor');
  run(9, 16.7);
  assert.equal(dpr(), 1.25);
  run(2, 16.7);
  assert.equal(dpr(), 1.5, '10 s of headroom');
  run(0.1, 16.7, { parked: false });
  assert.equal(dpr(), 2, 'unpark restores at once');
  run(6, 30, { turn: 1 });
  assert.equal(dpr(), 2, 'never mid-turn');
  run(0.1, 30);
  assert.equal(dpr(), 1.5, 'as soon as the turn ends');
});
