// Indoor seats and props: key maths, bare-VM load, selection, sit / stand, timers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = name => readFileSync(new URL('../arcade/' + name, import.meta.url), 'utf8');
const source = read('indoor-interactions.js');
const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} vs ${b}`);
// A fresh bare VM each time: no DOM, WebGL, audio or storage in it.
function load(extra = {}) {
  const context = vm.createContext(extra);
  vm.runInContext(source, context);
  return context.houseIndoorInteractions;
}
function makeCtx(scene = '大厅', kid = {}) {
  const log = { toasts: [], yaw: [], look: 0, texts: [] };
  const ctx = {
    scene, firstPerson: true, random: () => 0,
    kid: { x: -5.3, y: 0, z: 4.2, level: 0, face: 0, vx: 0, vz: 0, seated: null, ...kid },
    toast: m => log.toasts.push(m),
    cameraRig: { setYaw: v => log.yaw.push(v), lookUp: d => { log.look += d; } },
    reducedMotion: () => false,
    sheet: () => ({}),
    element: (tag, text, parent, action) => {
      const el = { tag, textContent: text, action };
      log.texts.push(el);
      return el;
    },
  };
  return { ctx, log };
}

test('keyLayout: 22 white + 15 black keys, 2+3 clusters in three octaves', () => {
  const context = vm.createContext({});
  vm.runInContext(read('indoor-villa.js') + ';globalThis.keys = houseIndoorVilla.keyLayout();', context);
  const keys = context.keys;
  assert.equal(keys.length, 37);
  assert.deepEqual(Array.from(keys, k => k.n), Array.from({ length: 37 }, (_, i) => i - 12));
  const white = keys.filter(k => !k.black), black = keys.filter(k => k.black);
  assert.equal(white.length, 22);
  assert.equal(black.length, 15);
  for (const k of keys) {
    assert.ok([k.z, k.width, k.length].every(Number.isFinite));
    assert.ok(k.z - k.width / 2 >= -1.21 && k.z + k.width / 2 <= 1.21, 'inside the keybed');
  }
  const after = Array.from(black, k => k.w);
  for (const octave of [0, 7, 14]) {
    assert.deepEqual(after.filter(w => w >= octave && w < octave + 7).map(w => w - octave), [0, 1, 3, 4, 5]);
  }
});

test('loads in a bare VM: frozen API, no markup, storage, network or eval', () => {
  const api = load();
  assert.ok(Object.isFrozen(api) && Object.isFrozen(api.SPOTS) && api.SPOTS.every(Object.isFrozen));
  for (const key of ['SPOTS', 'nearest', 'activate', 'tick', 'drawEffects', 'pickBoxes', 'glowBoost', 'dispose']) {
    assert.ok(api[key], key);
  }
  assert.doesNotMatch(source, /innerHTML|outerHTML|insertAdjacentHTML|localStorage|sessionStorage|indexedDB|\bfetch\(|XMLHttpRequest|WebSocket|\beval\(|new Function/);
  assert.equal(api.CARDS.length, 12);
  assert.equal(new Set(api.CARDS).size, 12);
});

test('selection: scene, floor, edge distance, facing and hysteresis', () => {
  const api = load();
  const at = (scene, x, z, face = 0, level = 0) => api.nearest({ scene, x, z, face, level })?.id ?? null;
  assert.equal(at('大厅', -5.3, 4.2), 'hearth-sofa');
  assert.equal(at('花园', -5.3, 4.2), null);
  assert.equal(at('大厅', -5.3, 4.2, 0, 1), null, '1F spots are not offered upstairs');
  assert.equal(at('大厅', 0, 12.2, 0, 1), null, '1.3 m from the island edge is too far');
  assert.equal(at('大厅', 0, 12.4, 0, 1), 'library');
  assert.equal(at('大厅', 0, 12.4, 0, 0), null);
  assert.equal(at('音乐室', -2.6, -4.1), 'guitar-c', 'guitars reach 1.6 m');
  // Between two guitars the one faced wins.
  api.dispose();
  assert.equal(at('音乐室', -1.3, -5, -Math.PI / 2), 'guitar-c');
  api.dispose();
  assert.equal(at('音乐室', -1.3, -5, Math.PI / 2), 'guitar-a');
  // The holder keeps a near tie, and loses a clear one.
  api.dispose();
  assert.equal(at('音乐室', -1.35, -5, Math.PI), 'guitar-c');
  assert.equal(at('音乐室', -1.27, -5, Math.PI), 'guitar-c');
  assert.equal(at('音乐室', -.6, -5, Math.PI), 'guitar-a');
});

test('every click-to-walk spot is free floor and within reach of its target', () => {
  const context = vm.createContext({});
  vm.runInContext(read('indoor-villa.js') + ';globalThis.villa = houseIndoorVilla;', context);
  const { villa } = context, api = load();
  for (const s of api.SPOTS) {
    const [x, z] = s.stand;
    assert.ok(!(s.scene === '大厅' ? villa.blocksHall(x, z, s.level) : villa.blocksRoom(s.scene, x, z)), s.id + ' is blocked');
    assert.ok(api.reaches(s, { scene: s.scene, level: s.level, x, z }), s.id + ' is out of reach');
    api.dispose();
    const face = Math.atan2(s.x - x, s.z - z);
    assert.equal(api.nearest({ scene: s.scene, level: s.level, x, z, face })?.id, s.id, s.id + ' loses at its own stand');
  }
});

test('sit and stand restore the exact spot; the paired prop works while seated', () => {
  const api = load();
  const { ctx, log } = makeCtx('大厅', { x: -5.31, z: 4.17 });
  assert.ok(api.activate('hearth-sofa', ctx));
  const kid = ctx.kid;
  assert.equal(kid.seated.id, 'villa-hearth-sofa');
  assert.equal(kid.seated.eyeY, 1.10);
  assert.deepEqual([kid.x, kid.z], [-6.2, 4.2]);
  close(kid.face, -Math.PI / 2);
  assert.equal(api.seatedSpot(kid).pair, 'fire-hall');
  api.activate(api.spot(api.seatedSpot(kid).pair), ctx);
  assert.equal(kid.seated.id, 'villa-hearth-sofa');
  close(api.glowBoost('大厅'), 2.4);
  assert.equal(log.toasts.at(-1), '添了一根暖木柴，炉火更旺了。');
  api.tick(.016, ctx);
  assert.ok(kid.seated, 'stays seated');
  // Movement: room.js stands the kid through standX / standZ.
  assert.deepEqual([kid.seated.standX, kid.seated.standZ], [-5.31, 4.17]);
  // A bare kid.seated = null is restored by tick as well.
  kid.seated = null;
  api.tick(.016, ctx);
  assert.deepEqual([kid.x, kid.z, kid.y, kid.level], [-5.31, 4.17, 0, 0]);
  // A map jump while seated stands up without undoing the jump.
  api.activate('tea-banquette', ctx);
  Object.assign(kid, { x: -26, z: 25 });
  api.tick(.016, ctx);
  assert.equal(kid.seated, null);
  assert.deepEqual([kid.x, kid.z], [-26, 25]);
});

test('lounger: upstairs, eye above the floor, pitch eases 32 degrees unless reduced', () => {
  for (const reduced of [false, true]) {
    const api = load();
    const { ctx, log } = makeCtx('大厅', { x: 3.4, y: 5.4, z: 19.6, level: 1 });
    ctx.reducedMotion = () => reduced;
    api.activate('lounger-e', ctx);
    assert.equal(ctx.kid.seated.eyeY, .82);
    close(ctx.kid.seated.y, 5.82);
    close(ctx.kid.face, 0);
    for (let i = 0; i < 60; i++) api.tick(1 / 60, ctx);
    close(log.look, reduced ? 0 : 32 * Math.PI / 180, 1e-6);
    api.dispose();
    close(log.look, 0, 1e-6);
  }
});

test('fire glow decays from 2.4 to 1 over 8 s', () => {
  const api = load();
  const { ctx } = makeCtx('日记室');
  assert.equal(api.glowBoost('日记室'), 1);
  api.activate('fire-study', ctx);
  close(api.glowBoost('日记室'), 2.4);
  assert.equal(api.glowBoost('大厅'), 1);
  api.tick(4, ctx);
  close(api.glowBoost('日记室'), 1.35);
  api.tick(4, ctx);
  assert.equal(api.glowBoost('日记室'), 1);
});

test('steam lasts 3 s, has six puffs at most and respects reduced motion', () => {
  const api = load();
  const { ctx } = makeCtx();
  const puffs = reduced => { let n = 0; api.drawEffects('大厅', () => n++, reduced); return n; };
  api.activate('tea', ctx);
  api.tick(1, ctx);
  assert.ok(puffs(false) > 0 && puffs(false) <= 6);
  assert.equal(puffs(true), 0);
  api.tick(2, ctx);
  assert.equal(puffs(false), 0);
});

test('library cards never repeat at once', () => {
  const api = load();
  const { ctx, log } = makeCtx('大厅', { level: 1 });
  let seed = 7;
  ctx.random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  api.activate('library', ctx);
  const card = log.texts.find(e => e.tag === 'p'), again = log.texts.find(e => e.tag === 'button');
  assert.equal(again.textContent, '再抽一张');
  for (let i = 0; i < 300; i++) {
    const before = card.textContent;
    again.action();
    assert.notEqual(card.textContent, before);
    assert.ok(api.CARDS.includes(card.textContent));
  }
});

// Just enough WebAudio to count voices and check the ceiling.
function fakeAudio() {
  const log = { live: new Set(), gains: [], contexts: 0 };
  const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} });
  const node = () => ({ connect() {}, disconnect() {}, gain: param(), frequency: param() });
  const source = () => Object.assign(node(), { start() { log.live.add(this); }, stop(at) { if (at === undefined) log.live.delete(this); } });
  class AC {
    constructor() { log.contexts++; this.state = 'running'; this.currentTime = 0; this.sampleRate = 8000; this.destination = {}; }
    createGain() { const g = node(); log.gains.push(g); return g; }
    createWaveShaper() { return node(); }
    createBiquadFilter() { return node(); }
    createOscillator() { return source(); }
    createBufferSource() { return source(); }
    createBuffer(c, length) { return { getChannelData: () => new Float32Array(length) }; }
  }
  return { AC, log };
}

test('audio: one context, peak .12, mute respected, vinyl yields to the stereo and stops on exit', () => {
  const api = load();
  const { AC, log } = fakeAudio();
  const { ctx } = makeCtx('音乐室', { x: 6.9, z: 4.3 });
  let stereo = false, muted = true;
  Object.assign(ctx, { AudioContext: AC, stereoPlaying: () => stereo, muted: () => muted });
  api.activate('guitar-c', ctx);
  assert.equal(log.contexts, 0, 'muted: no context at all');
  muted = false;
  api.activate('guitar-c', ctx);
  assert.equal(log.live.size, 4);
  assert.equal(log.gains[0].gain.value, .12);
  api.dispose();
  assert.equal(log.live.size, 0);
  api.activate('vinyl', ctx);
  assert.ok(api.vinylOn());
  assert.equal(log.live.size, 4);
  stereo = true;
  api.tick(.1, ctx);
  assert.equal(log.live.size, 0, 'stereo wins');
  stereo = false;
  api.tick(.1, ctx);
  assert.equal(log.live.size, 4);
  ctx.scene = '大厅';
  api.tick(.1, ctx);
  assert.equal(api.vinylOn(), false);
  assert.equal(log.live.size, 0);
  assert.equal(log.contexts, 1);
});

test('dispose resets every active state', () => {
  const api = load();
  const { ctx } = makeCtx('大厅', { x: -5.3, z: 4.2 });
  api.activate('tea', ctx);
  api.activate('fire-hall', ctx);
  api.activate('hearth-sofa', ctx);
  api.dispose();
  assert.equal(ctx.kid.seated, null);
  assert.deepEqual([ctx.kid.x, ctx.kid.z], [-5.3, 4.2]);
  assert.equal(api.glowBoost('大厅'), 1);
  let painted = 0;
  api.drawEffects('大厅', () => painted++, false);
  api.drawEffects('音乐室', () => painted++, false);
  assert.equal(painted, 0);
});
