// The concert grand in 音乐室: songs, picking, computer keys, camera fit, protocol range and geometry.
// node tools/piano-stage-test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const read = f => readFileSync(new URL(`../arcade/${f}`, import.meta.url), 'utf8');
const plain = v => JSON.parse(JSON.stringify(v));

// Column-major 4×4, as room.js builds them.
const mul = (a, b) => {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
};
const perspective = (fov, aspect, near, far) => {
  const f = 1 / Math.tan(fov / 2), d = near - far;
  return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / d, -1, 0, 0, 2 * far * near / d, 0]);
};
const project = (m, [x, y, z]) => {
  const w = m[3] * x + m[7] * y + m[11] * z + m[15];
  return { x: (m[0] * x + m[4] * y + m[8] * z + m[12]) / w, y: (m[1] * x + m[5] * y + m[9] * z + m[13]) / w, w };
};

function room({ width = 1360, height = 880 } = {}) {
  const log = { notes: [], dampers: [], sent: [], texts: [], paints: 0, uploads: 0, confirms: 0, companion: 0 };
  let now = 1000;
  const timers = new Map();
  let timerId = 0;
  const target = () => {
    const listeners = [];
    return {
      listeners,
      addEventListener(type, fn, options = {}) {
        const entry = { type, fn, capture: !!options.capture };
        listeners.push(entry);
        options.signal?.addEventListener('abort', () => listeners.splice(listeners.indexOf(entry), 1));
      },
      // Capture listeners first; stopImmediatePropagation ends it, as at the window.
      fire(type, extra = {}) {
        const e = { type, button: 0, target: this, defaultPrevented: false, stopped: false,
          preventDefault() { this.defaultPrevented = true; }, stopImmediatePropagation() { this.stopped = true; }, stopPropagation() {}, ...extra };
        for (const l of [...listeners].filter(l => l.type === type).sort((a, b) => b.capture - a.capture)) {
          if (e.stopped) break;
          l.fn(e);
        }
        return e;
      },
    };
  };
  const element = tag => {
    const el = target();
    Object.assign(el, { tag, children: [], className: '', hidden: false, disabled: false, _text: '',
      appendChild(c) { c.parent = this; this.children.push(c); return c; },
      remove() { this.parent?.children.splice(this.parent.children.indexOf(this), 1); },
      contains(c) { return c === this || this.children.some(x => x.contains(c)); },
      click() { this.fire('click'); }, blur() {},
      classList: { add: c => { if (!el.className.split(' ').includes(c)) el.className += ' ' + c; },
        remove: c => { el.className = el.className.split(' ').filter(x => x !== c).join(' '); },
        contains: c => el.className.split(' ').includes(c) } });
    Object.defineProperty(el, 'textContent', { get() { return this._text + this.children.map(c => c.textContent).join(''); },
      set(v) { this._text = String(v); this.children.length = 0; } });
    return el;
  };
  const window = target(), document = target();
  Object.assign(document, { createElement: element, body: element('body'), hidden: false });
  const canvas = Object.assign(target(), { clientWidth: width, clientHeight: height, setPointerCapture() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width, height }) });
  const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {},
    setTargetAtTime(v) { if (v === 0) log.dampers.push(1); } });
  const node = () => ({ gain: param(), frequency: param(), connect(to) { return to; }, disconnect() {}, start() {}, stop() {} });
  class Audio_ {
    constructor() { this.currentTime = 0; this.state = 'running'; this.destination = {}; }
    resume() { return Promise.resolve(); }
    createGain() { return node(); }
    createOscillator() { return node(); }
    createBufferSource() { return node(); }
  }
  const sheet = new Proxy({ canvas: {} }, { get: (t, k) => (k in t ? t[k] : k === 'fillText' ? text => log.texts.push(text) : () => {}), set: (t, k, v) => { t[k] = v; return true; } });
  const context = vm.createContext({
    window, document, canvas, AudioContext: Audio_, AbortController, Blob,
    OfflineAudioContext: class extends Audio_ { startRendering() { return Promise.resolve({ sampleRate: 44100, getChannelData: () => new Float32Array(8) }); } },
    URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} },
    performance: { now: () => now }, mul, perspective,
    requestAnimationFrame: fn => { context.frame = fn; return 1; }, cancelAnimationFrame() { context.frame = null; },
    setTimeout: (fn, ms) => { timers.set(++timerId, { fn, at: now + ms }); return timerId; }, clearTimeout: id => timers.delete(id),
    setInterval: () => 0, clearInterval() {}, confirm: () => { log.confirms++; return true; },
    paint: (w, h, fn) => { log.paints++; log.size = [w, h]; fn(sheet); return { texture: true }; },
    gl: { TEXTURE_2D: 1, RGBA: 2, UNSIGNED_BYTE: 3, bindTexture() {}, texImage2D() { log.uploads++; } },
    companion: { onNote: () => log.companion++ },
  });
  vm.runInContext("let scene='音乐室', synth; const heldNotes=new Map(), desk={open:false,close(){}}, albums=[{name:'晚安曲',music:{}}]; let world={id:'w'};", context);
  window.houseNet = { sendPianoNote: n => log.sent.push(n), handleEscape: () => false };
  window.houseUnlockPointer = () => {};
  for (const f of ['studio.js', 'indoor-fx.js', 'indoor-villa.js', 'piano-stage.js']) vm.runInContext(read(f), context, { filename: f });
  const get = code => vm.runInContext(code, context);
  const piano = get('housePiano'), studio = get('pianoStudio'), held = get('heldNotes');
  // Sit down and let the camera arrive.
  const sit = () => {
    assert.equal(piano.open(), true);
    const from = { view: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]), eyeLocal: { x: 0, y: 3, z: 4 }, fov: .9 };
    let cam;
    for (let i = 0; i < 40; i++) cam = piano.dockCamera(from, width / height, 1 / 60);
    return cam;
  };
  return { context, window, document, canvas, piano, studio, held, log, get, sit,
    tick(ms) { now += ms; for (const [id, t] of [...timers]) if (t.at <= now) { timers.delete(id); t.fn(); } },
    strip: () => document.body.children.find(c => c.id === 'pianoStrip') };
}
const button = (root, text) => {
  if (root.tag === 'button' && root.textContent.includes(text)) return root;
  for (const c of root.children) { const hit = button(c, text); if (hit) return hit; }
  return null;
};

test('a friend note presses the 3D key for a moment, without sounding it as our own', () => {
  const r = room();
  r.sit();
  const real = Date.now;
  let clock = 5000;
  r.context.Date = { now: () => clock };
  assert.equal(r.piano.pressRemoteKey(4), true);
  assert.equal(r.piano.keyState(4).down, true);
  clock += 239;
  assert.equal(r.piano.keyState(4).down, true);
  clock += 2;
  assert.equal(r.piano.keyState(4).down, false);
  for (const n of [-13, 25, 1.5, '4']) assert.equal(r.piano.pressRemoteKey(n), false, String(n));
  assert.deepEqual(r.log.sent, []);
  assert.match(read('studio.js'), /function playRemoteNote[\s\S]{0,1500}pressRemoteKey\?\.\(n\)/);
  assert.equal(Date.now, real);
});

test('four songs stay on the 37 keys and guided play finishes each', () => {
  const r = room();
  r.sit();
  assert.deepEqual(plain(r.studio.SONGS.map(s => s.title)), ['窗边的晨光', '欢乐颂', '茉莉花', '卡农']);
  const session = r.piano.session();
  for (const song of r.studio.SONGS) {
    assert.ok(song.all.every(a => Number.isInteger(a.n) && a.n >= -12 && a.n <= 24 && a.duration > 0), song.title);
    assert.ok(song.notes.every((a, i) => !i || a.start > song.notes[i - 1].start), song.title);
    session.select(song.id);
    session.guide();
    assert.equal(session.state().step, 0);
    assert.ok(r.piano.keyState(song.notes[0].n).hint);
    r.piano.press('wrong', song.notes[0].n === 24 ? 23 : 24); r.piano.release('wrong');
    assert.equal(session.state().step, 0, 'a wrong note does not advance');
    for (const a of song.notes) { r.piano.press('g', a.n); r.piano.release('g'); }
    assert.equal(session.state().step, -1, song.title);
    assert.equal(session.state().mode, 'free');
  }
  assert.ok(r.studio.learnedHere('w'));
  assert.ok(r.log.companion > 100);
});

test('picking: all 37 keys from the seat, black before white, one glissando note per pointer', () => {
  const r = room(), cam = r.sit();
  const client = point => { const p = project(cam.viewProj, point); return { clientX: (p.x + 1) / 2 * 1360, clientY: (1 - p.y) / 2 * 880 }; };
  const boxes = r.piano.keyBoxes();
  assert.equal(boxes.length, 37);
  // Aim at the top of each key: white keys near their front, black keys mid-way.
  const top = b => client([b.black ? (b.min[0] + b.max[0]) / 2 : b.min[0] + .06, b.max[1], (b.min[2] + b.max[2]) / 2]);
  for (const b of boxes) assert.equal(r.piano.pick(top(b)), b.n, `key ${b.n}`);
  const both = { origin: { x: -7.25, y: 2, z: boxes[1].min[2] + .01 }, direction: { x: 0, y: -1, z: 0 } };
  assert.equal(r.piano.pick(both), -11, 'the black key wins where both are under the ray');
  assert.equal(r.piano.pick({ origin: { x: -7.25, y: 2, z: 3 }, direction: { x: 0, y: -1, z: 0 } }), null);

  const whites = boxes.filter(b => !b.black);
  r.canvas.fire('pointerdown', { pointerId: 1, ...top(whites[0]) });
  assert.deepEqual([...r.held.keys()], [-12]);
  r.canvas.fire('pointermove', { pointerId: 1, ...top(whites[1]) });
  assert.deepEqual([...r.held.keys()], [-10], 'gliding lets the last key go');
  r.canvas.fire('pointerdown', { pointerId: 2, ...top(whites[9]) });
  assert.equal(r.held.size, 2);
  r.canvas.fire('pointermove', { pointerId: 1, clientX: 5, clientY: 5 });
  assert.equal(r.held.size, 1, 'sliding off the keys releases');
  r.canvas.fire('pointermove', { pointerId: 1, ...top(whites[2]) });
  assert.equal(r.held.size, 2, 'and sliding back plays again');
  r.canvas.fire('pointerup', { pointerId: 1 });
  r.canvas.fire('pointercancel', { pointerId: 2 });
  assert.equal(r.held.size, 0);
  assert.equal(r.piano.held(), 0);
});

test('computer keys: three octaves, Shift sharps, and nothing sticks', () => {
  const r = room();
  r.sit();
  const P = r.piano;
  assert.deepEqual(['KeyZ', 'KeyM', 'KeyA', 'KeyK', 'KeyQ', 'KeyI'].map(c => P.noteFor(c, false)), [-12, -1, 0, 12, 12, 24]);
  assert.equal(P.noteFor('KeyA', true), 1);
  assert.equal(P.noteFor('KeyI', true), null, 'no key above C6');
  for (let n = -12; n <= 24; n++) assert.ok(P.letterFor(n), `letter for ${n}`);
  const down = (code, extra) => r.window.fire('keydown', { code, key: code, ...extra });
  const up = (code, extra) => r.window.fire('keyup', { code, key: code, ...extra });

  down('KeyA', { shiftKey: true });
  assert.deepEqual([...r.held.keys()], [1]);
  up('ShiftLeft');                       // Shift goes first
  up('KeyA');
  assert.equal(r.held.size, 0);
  down('KeyD'); down('KeyD', { repeat: true }); down('KeyQ'); down('KeyK');
  assert.equal(r.held.size, 2, 'K and Q are the same C');
  up('KeyQ');
  assert.equal(r.held.size, 2, 'still held by K');
  r.window.fire('blur');
  assert.equal(r.held.size, 0);
  down('KeyZ'); down('Meta', { key: 'Meta' });
  assert.equal(r.held.size, 0);
  down('KeyB'); r.document.hidden = true; r.document.fire('visibilitychange'); r.document.hidden = false;
  assert.equal(r.held.size, 0);
  // Keys that would walk, open menus or talk never reach the house.
  let leaked = 0;
  r.window.addEventListener('keydown', () => leaked++);
  for (const code of ['KeyM', 'KeyT', 'KeyR', 'KeyV', 'ArrowUp', 'Space', 'KeyH']) assert.ok(down(code).stopped, code);
  assert.equal(leaked, 0);
  r.window.fire('blur');
  const typed = down('KeyA', { target: { tagName: 'INPUT' } });
  assert.ok(!typed.defaultPrevented && r.held.size === 0, 'typing in a text box stays text');

  down('KeyA'); down('KeyG');
  const before = r.log.dampers.length;
  assert.ok(down('Escape').defaultPrevented);
  assert.equal(r.held.size, 0);
  assert.equal(r.log.dampers.length - before, 2, 'both strings were damped');
  assert.equal(P.isOpen(), false, 'Esc stands up');
  assert.equal(r.strip(), undefined);
  assert.equal(r.window.listeners.filter(l => l.capture).length, 0);
  down('KeyA');
  assert.equal(r.held.size, 0);
  assert.ok(r.log.sent.includes(1) && r.log.sent.includes(-12));
});

test('toolbar: song menu with album music, recording, WAV, and fading after four idle seconds', async () => {
  const r = room();
  r.sit();
  const strip = r.strip();
  for (const label of ['曲目', '试听', '跟弹', '录制', '回放', '导出 WAV', '起身 Esc']) assert.ok(button(strip, label), label);
  button(strip, '曲目').click();
  for (const label of ['窗边的晨光', '欢乐颂', '茉莉花', '卡农', '晚安曲']) assert.ok(button(strip, label), label);
  r.window.fire('keydown', { code: 'Escape', key: 'Escape' });
  assert.ok(r.piano.isOpen(), 'the first Esc only closes the menu');
  r.tick(4100);
  assert.ok(strip.classList.contains('idle'));
  r.window.fire('pointermove');
  assert.ok(!strip.classList.contains('idle'));
  assert.ok(button(strip, '回放').disabled);
  button(strip, '录制').click();
  r.piano.press('a', 0); r.tick(500); r.piano.release('a');
  r.piano.press('a', 4);
  button(strip, '停止').click();                 // stopping with a key down closes its note
  r.piano.release('a');
  assert.ok(!button(strip, '回放').disabled);
  const blob = await r.piano.session().exportWav();
  assert.equal(blob.type, 'audio/wav');
  button(strip, '起身').click();
  assert.equal(r.piano.isOpen(), false);
  assert.doesNotMatch(read('index.html'), /#pianoStrip[^}]*backdrop-filter/);
  assert.match(read('index.html'), /#pianoStrip\.idle \{ opacity:\.35 \}/);
  assert.doesNotMatch(read('home.js'), /function piano\(/, 'no piano dialog');
});

test('camera: the whole keyboard fits any window, pulling straight back when narrow', () => {
  for (const [width, height] of [[1360, 880], [1920, 1080], [1000, 1000], [390, 844], [2400, 800]]) {
    const r = room({ width, height }), cam = r.sit();
    const boxes = r.piano.keyBoxes(), low = boxes[0], high = boxes.at(-1);
    for (const point of [[low.min[0], low.max[1], low.min[2]], [high.min[0], high.max[1], high.max[2]]]) {
      const p = project(cam.viewProj, point);
      assert.ok(p.w > 0 && Math.abs(p.x) <= 1 && Math.abs(p.y) <= 1, `${width}×${height}: ${p.x.toFixed(2)},${p.y.toFixed(2)}`);
    }
    const pose = r.piano.dockPose(width / height);
    assert.ok(Math.abs(cam.eyeLocal.x - pose.eye.x) < 1e-6 && cam.fov === .85);
  }
  const P = room().piano;
  const wide = P.dockPose(1360 / 880), narrow = P.dockPose(390 / 844);
  assert.equal(wide.pull, 0);
  assert.deepEqual(plain(wide.eye), { x: -9.15, y: 2.05, z: 0 });
  assert.ok(narrow.pull > 3 && narrow.eye.x < wide.eye.x && narrow.eye.y > wide.eye.y && narrow.eye.z === 0);
  assert.ok(Math.abs(narrow.near - .25 - narrow.pull) < 1e-9, 'the near plane follows, so no wall gets in the way');
  // Standing up glides back to the house camera.
  const r = room();
  r.sit();
  r.piano.close();
  const from = { view: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]), eyeLocal: { x: 0, y: 3, z: 4 }, fov: .9 };
  assert.notEqual(r.piano.dockCamera(from, 1.5, .1), from);
  assert.equal(r.piano.dockCamera(from, 1.5, 1), from);
});

test('music desk: 1536×582, repainted on change only, at most 24 times a second', async () => {
  const r = room();
  r.piano.rackTexture();
  assert.deepEqual(plain(r.log.size), [1536, 582]);
  for (let i = 0; i < 60; i++) { r.tick(16); r.piano.rackTexture(); }
  assert.equal(r.log.uploads, 0, 'a still sheet is never uploaded again');
  r.sit();
  r.tick(50); r.piano.rackTexture();
  assert.equal(r.log.uploads, 1);
  r.piano.session().select('ode');
  r.tick(50); r.piano.rackTexture();
  assert.ok(r.log.texts.includes('《欢乐颂》'));
  await r.piano.session().listen();
  const before = r.log.uploads;
  for (let i = 0; i < 120; i++) { r.tick(1000 / 60); r.get('synth').currentTime += 1 / 60; r.piano.rackTexture(); }
  const count = r.log.uploads - before;
  assert.ok(count > 30 && count <= 48, `${count} uploads in two seconds`);
  r.piano.session().stop();
  r.piano.session().guide();
  r.tick(50); r.piano.rackTexture();
  assert.ok(r.log.texts.includes('下一键') && r.log.texts.includes('D'));
});

test('piano_note carries -12..24 end to end', () => {
  const context = vm.createContext({ URL, URLSearchParams, TextEncoder });
  context.window = context;
  vm.runInContext(read('net-protocol.js'), context);
  const protocol = context.houseNetProtocol;
  const ok = key => protocol.validateClientMessage({ v: 1, type: 'piano_note', key, vel: .8 }).ok;
  for (let key = -12; key <= 24; key++) assert.ok(ok(key), String(key));
  for (const key of [-13, 25, 1.5, '0', NaN]) assert.ok(!ok(key), String(key));
  for (const [file, pattern] of [['net.js', /n < -12 \|\| n > 24/], ['coop.js', /event\.key < -12 \|\| event\.key > 24/]]) assert.match(read(file), pattern);
  const r = room();
  assert.ok(r.studio.playRemoteNote(-12, '#3b82f6', 'Friend') !== undefined);
  r.studio.playRemoteNote(24, '#3b82f6', 'Friend');
  assert.equal(r.piano.keyState(24).friend, '#3b82f6');
});

test('geometry: the 1.45× grand, its keys, bench and clearances', () => {
  const r = room(), villa = r.get('houseIndoorVilla');
  const at = villa.LAYOUT.footprints.音乐室;
  assert.deepEqual(plain(at.piano), [-7.6, -3.83, -1.31, 1.31]);
  assert.deepEqual(plain(at.bench), [-8.75 - .38, -8.75 + .38, -.62, .62]);
  assert.equal(villa.grandOutline.length, 24);
  for (const [x, z] of villa.grandOutline) assert.ok(x >= at.piano[0] && x <= at.piano[1] && Math.abs(z) <= 1.31);
  const keys = villa.keyLayout(), whites = keys.filter(k => !k.black);
  const span = Math.max(...whites.map(k => k.z + .055)) - Math.min(...whites.map(k => k.z - .055));
  assert.ok(Math.abs(span - 2.42) < 1e-9, 'keyboard width');
  assert.ok(Math.abs(whites[1].z - whites[0].z - .11) < 1e-9);
  assert.ok(Math.abs(whites[0].y + whites[0].h / 2 - .9) < 1e-9, 'white key top');
  const overlap = (a, b) => a[0] < b[1] && a[1] > b[0] && a[2] < b[3] && a[3] > b[2];
  for (const name of ['setteeN', 'setteeS', 'coffee', 'vinyl', 'bench']) assert.ok(!overlap(at.piano, at[name]), name);
  // The little bird (windows.js) stays well clear of the longer tail.
  const [, x, z] = read('windows.js').match(/const x=music\?(-?[\d.]+):[^;]*z=music\?(-?[\d.]+)/);
  assert.ok(+x > at.piano[1] + .5 || Math.abs(+z) > at.piano[3] + .5);
  // The music desk sits behind the keys, above the case, facing the player.
  assert.deepEqual(plain([villa.rack.x, villa.rack.y, villa.rack.w, villa.rack.h]), [-6.95, 1.2, 1.9, .72]);
  assert.ok(Math.abs(villa.rack.tilt - 15 * Math.PI / 180) < 1e-9);
  // Build and draw the room's piano once: keys dip 14 mm and colour by state.
  const drawn = [];
  Object.assign(r.context, { createDynamicBatch: () => ({}), updateDynamicBatch: (b, parts) => drawn.push(parts.slice()),
    drawBatch() {}, createStaticBatch: parts => ({ parts }), reducedMotion: () => false });
  villa.drawMusicSalon(12, new Map([[0, null]]), new Set(), n => ({ hint: n === 2, friend: n === 4 ? '#ff00aa' : null }));
  const boxes = drawn.at(-1), key = n => boxes.find(p => Math.abs(p.z - keys[n + 12].z) < 1e-9 && p.w > .2);
  assert.ok(Math.abs(key(2).y - key(0).y - .014) < 1e-9, 'a held key dips 14 mm');
  assert.equal(key(4).color, '#ff00aa');
  assert.ok(key(2).glow > 0 && key(5).glow === 0);
});
