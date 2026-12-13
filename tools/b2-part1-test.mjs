import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const read = file => readFileSync(new URL('../arcade/' + file, import.meta.url), 'utf8');
const gallery = read('gallery.js'), room = read('room.js'), home = read('home.js');
const html = read('index.html');
const between = (source, begin, end) => {
  const start = source.indexOf(begin), finish = source.indexOf(end, start);
  assert.ok(start >= 0 && finish > start, begin);
  return source.slice(start, finish);
};
const run = (context, code) => vm.runInContext(code, context);

test('FLAC picker saves the album track, offers playback on denial, and round-trips .house', async () => {
  const inputEvents = {};
  const input = {
    files: [], click() { this.clicked = true; },
    addEventListener(type, handler) { inputEvents[type] = handler; }
  };
  const button = {}, picker = {}, notices = [];
  let committed, permitSound = false;
  const jpeg = new Blob(['image fixture'], { type: 'image/jpeg' });
  const a = { name: 'Album', photos: [{ name: 'p.jpg', blob: jpeg, thumb: jpeg }] };
  const env = vm.createContext({
    Blob, URL, console, albums: [a], place: 0, switching: false, firstPerson: true,
    readSaves: () => [], validImport: () => true, createImageBitmap: async () => ({ close() {} }),
    inRoom: () => true, localStorage: { getItem() {}, setItem() {} },
    viewer: { hidden: true }, clip: { hidden: true }, say: text => notices.push(text),
    Audio: class {
      pause() {}
      removeAttribute() { delete this.src; }
      async play() {
        if (!permitSound) throw Object.assign(new Error(), { name: 'NotAllowedError' });
      }
    },
    commitAlbums: async next => { committed = next; env.albums = next; },
    document: { getElementById: id => ({ musicButton: button, pickMusic: picker, musicInput: input })[id] }
  });
  run(env, gallery.match(/^const MAX_VIDEO_MB.*$/m)[0] + gallery.match(/^const MUSIC.*$/m)[0]);
  run(env, between(gallery, 'async function readMusic(', '// New folders'));
  run(env, between(gallery, 'const music = new Audio()', '// ---------------------------------------------------------------- loading'));
  run(env, between(read('backup.js'), 'function packHouse()', '// ---------------------------------------------------------------- restoring again'));
  assert.match(html, /id="musicInput" type="file" accept="audio\/\*,\.flac,\.mp3,\.m4a,\.aac,\.wav"/);
  assert.match(html, /id="photoButtons"[^>]*>[\s\S]*?id="pickMusic"[^>]*>[\s\S]*?<\/div>/);
  assert.match(gallery, /\['pickMusic', pickAlbumMusic\]/);
  assert.equal(run(env, "['mp3','m4a','aac','wav','FLAC'].every(ext => MUSIC.test('song.' + ext))"), true);
  run(env, 'updateMusic(); pickAlbumMusic()');
  assert.equal(picker.textContent, '♪ 选音乐');
  assert.equal(input.clicked, true);
  input.files = [new File(['fLaC sample bytes'], 'song.FLAC')];
  await inputEvents.change();
  await Promise.resolve();
  assert.equal(committed[0].music.type, 'audio/flac');
  assert.equal(committed[0].photos, a.photos);
  assert.equal(picker.textContent, '♪ 换歌');
  assert.equal(button.hidden, false);
  assert.equal(button.textContent, '♪ 播放音乐');
  assert.ok(notices.length);
  permitSound = true;
  await run(env, 'toggleMusic()');
  assert.equal(button.textContent, '♪ Music: on');
  const restored = await run(env, 'unpackHouse(packHouse())');
  assert.equal(restored.albums[0].music.type, 'audio/flac');
  assert.equal(await restored.albums[0].music.text(), 'fLaC sample bytes');
  run(env, 'place = -1; updateMusic()');
});

test('wall textures use stored stills, respect caps, and tolerate GL without anisotropy', async () => {
  const decoded = [], uploads = [];
  let max = 2048;
  const env = vm.createContext({
    gl: { getParameter: () => max }, navigator: { maxTouchPoints: 0 }, window: {},
    shrink: async (blob, cap) => {
      decoded.push([blob, cap]);
      if (blob === 'bad') throw Error('decode');
      return { width: Math.min(blob.width, cap), height: 1 };
    },
    paint: (w, h) => { uploads.push([w, h]); return {}; }
  });
  const wallCode = between(gallery, 'async function textureFrom(', '// ---------------------------------------------------------------- arranging');
  run(env, wallCode);
  assert.equal(run(env, 'wallPhotoSize(8)'), 1280);
  assert.equal(run(env, 'wallPhotoSize(12)'), 1024);
  env.navigator.maxTouchPoints = 2;
  assert.equal(run(env, 'wallPhotoSize(1)'), 1024);
  await run(env, `(async () => {
    const blob = { width: 1600 }, thumb = { width: 512 };
    for (const photo of [{ blob, thumb }, { thumb }, { video: true, blob, thumb }, { blob: 'bad', thumb }])
      await wallPhotoTexture(photo, wallPhotoSize(1));
  })()`);
  assert.deepEqual(uploads, [[1024, 1], [512, 1], [512, 1], [512, 1]]);
  assert.equal(decoded[2][0].width, 512);
  max = 512;
  assert.equal(run(vm.createContext({ gl: env.gl, navigator: env.navigator, window: {} }), wallCode + 'wallPhotoSize(1)'), 512);
  assert.match(gallery, /jpeg\(await shrink\(full, WALL_PHOTO_SIZE\), 0\.92\)/);

  const paintCode = between(room, 'const anisotropy =', 'function label(');
  const applied = [], lookup = [];
  const gl = {
    createTexture: () => ({}), bindTexture() {}, texImage2D() {}, texParameteri() {}
  };
  const document = { createElement: () => ({ getContext() {} }) };
  assert.doesNotThrow(() => run(vm.createContext({ gl, document }), paintCode + 'paint(4,4,()=>{});'));
  Object.assign(gl, {
    TEXTURE_2D: 3553,
    getExtension(name) {
      lookup.push(name);
      return name.startsWith('WEBKIT_') ? { MAX_TEXTURE_MAX_ANISOTROPY_EXT: 1, TEXTURE_MAX_ANISOTROPY_EXT: 2 } : null;
    },
    getParameter: () => 16, texParameterf: (...args) => applied.push(args)
  });
  run(vm.createContext({ gl, document }), paintCode + 'paint(4,4,()=>{});paint(8,8,()=>{});');
  assert.deepEqual(lookup, ['EXT_texture_filter_anisotropic', 'WEBKIT_EXT_texture_filter_anisotropic']);
  assert.deepEqual(applied, [[3553, 2, 8], [3553, 2, 8]]);
});

function events(props = {}) {
  const listeners = new Map();
  return Object.assign({
    addEventListener(type, fn) { listeners.set(type, [...(listeners.get(type) || []), fn]); },
    fire(type, event) { for (const fn of listeners.get(type) || []) fn(event); }
  }, props);
}
function padElement(props = {}) {
  return events({
    style: {}, classList: { add() {}, remove() {}, toggle() {} }, setAttribute() {},
    contains(target) { return target === this; },
    setPointerCapture() {}, hasPointerCapture() { return true; }, releasePointerCapture() {},
    ...props
  });
}

test('floating joystick anchors, clamps, returns home, and leaves the look finger alone', () => {
  const document = events({ body: padElement() }), window = events();
  const elements = [];
  const env = vm.createContext({
    document, window, navigator: { maxTouchPoints: 2 }, menuOpen: false, playing: false, switching: false,
    shown: -1, desk: {}, nearbyDoor: () => null, scene: '大厅', destination: {},
    element() {
      const options = [
        { clientWidth: 390, clientHeight: 844 },
        { offsetWidth: 108, offsetHeight: 108, offsetLeft: 16, offsetTop: 660 },
        { offsetWidth: 46 }
      ];
      const node = padElement(options[elements.length]);
      elements.push(node);
      return node;
    }
  });
  run(env, read('touch.js') + '\ntouchPad.refresh();');
  const [root, stick] = elements, canvas = { id: 'room' };
  const fire = (type, x, y, id = 1, target = canvas) => {
    let stopped = false;
    document.fire(type, {
      pointerId: id, pointerType: 'touch', button: 0, clientX: x, clientY: y, target,
      preventDefault() {}, stopPropagation() { stopped = true; }
    });
    return stopped;
  };
  assert.equal(root.hidden, false);
  assert.equal(fire('pointerdown', 80, 300, 1, { id: 'homeButton' }), false);
  assert.equal(fire('pointerdown', 80, 100), false);
  assert.equal(fire('pointerdown', 112, 490), true);
  assert.equal(stick.style.transform, 'translate(42px,-224px)');
  assert.equal(run(env, "destination === null && !touchPad.held('KeyW')"), true);
  fire('pointermove', 112, 450);
  assert.equal(fire('pointerdown', 240, 450, 2), false);
  assert.equal(fire('pointermove', 290, 420, 2), false);
  fire('pointerup', 290, 420, 2);
  assert.equal(run(env, "touchPad.held('KeyW')"), true);
  fire('pointercancel', 112, 450);
  assert.equal(stick.style.transform, '');
  assert.equal(run(env, "touchPad.held('KeyW')"), false);
  fire('pointerdown', 1, 843);
  assert.equal(stick.style.transform, 'translate(-8px,68px)');
  assert.equal(run(env, "touchPad.held('KeyW') || touchPad.held('KeyD')"), false);
  fire('pointerup', 1, 843);
  assert.equal(stick.style.transform, '');
  assert.equal(fire('pointerdown', 70, 714, 1, stick), true);
  env.menuOpen = true;
  run(env, 'touchPad.refresh()');
  assert.equal(root.hidden, true);
  assert.equal(stick.style.transform, '');
  assert.match(read('touch.css'), /transition:transform \.18s ease-out/);
});

test('camera capture failures, lifecycle events, and stale touches leave the next drag usable', () => {
  let now = 0;
  const window = events(), document = events();
  const canvas = events({
    setPointerCapture() { throw Error('Safari capture denied'); },
    releasePointerCapture() { throw Error('Safari release denied'); }
  });
  const env = vm.createContext({
    canvas, document, addEventListener: window.addEventListener, Date: { now: () => now },
    menuOpen: false, switching: false, shown: -1, playing: false, desk: {}, firstPerson: true,
    kid: { face: 0 }, cameraRig: { arm: 10, DRAG_LOOK: .01, lookUp() {} },
    keys: new Set(), destination: null
  });
  run(env, between(home, "addEventListener('blur',resetPointers)", 'requestAnimationFrame(loop);'));
  run(env, between(room, 'const clearKeys =', "addEventListener('blur', clearKeys)"));
  const at = (pointerId, clientX = 0) => ({ pointerId, clientX, clientY: 0, button: 0, pointerType: 'touch' });
  const idle = () => assert.equal(run(env, 'pointers.size === 0 && drag === null && pinch === null'), true);
  for (const clear of [
    () => window.fire('blur'), () => window.fire('pagehide'),
    () => document.fire('visibilitychange'), () => run(env, 'clearKeys()')
  ]) {
    canvas.onpointerdown(at(1)); canvas.onpointerdown(at(2, 100));
    assert.equal(run(env, 'pointers.size === 2 && !!pinch'), true);
    clear();
    idle();
  }
  canvas.onpointerdown(at(1)); canvas.onpointerdown(at(2, 100));
  canvas.fire('lostpointercapture', at(2));
  assert.equal(run(env, 'pointers.size === 1 && drag === pointers.get(1) && pinch === null'), true);
  canvas.onpointercancel(at(1));
  idle();
  canvas.onpointerdown(at(1)); canvas.onpointerdown(at(2, 100)); canvas.onpointerdown(at(3, 150));
  canvas.onpointercancel(at(2));
  idle();
  canvas.onpointerdown(at(1));
  now = 8001;
  canvas.onpointerdown(at(2, 100));
  canvas.onpointermove(at(2, 160));
  assert.equal(run(env, 'pointers.size === 1 && !pointers.has(1) && kid.face < -.2'), true);
  window.fire('pointerup', { ...at(2), target: document });
  idle();
});

test('viewer uses a warm frosted entrance and releases every media field immediately', () => {
  const css = read('viewer-actions.css');
  assert.doesNotMatch(css + html, /rgba\(\s*10,\s*10,\s*12,\s*0\.94\s*\)/);
  assert.match(css, /rgba\(26, 21, 18, \.72\)/);
  assert.match(css, /-webkit-backdrop-filter: blur\(18px\) saturate\(1\.12\)/);
  assert.match(css, /\n  backdrop-filter: blur\(18px\) saturate\(1\.12\)/);
  assert.match(css, /prefers-reduced-motion: no-preference[\s\S]*220ms ease-out/);
  assert.match(css, /scale\(\.96\)/);
  const released = [];
  const media = src => ({
    src, getAttribute(key) { return this[key]; }, removeAttribute(key) { delete this[key]; },
    pause() { this.paused = true; }, load() { this.reloaded = true; }
  });
  const line = () => ({ textContent: 'opened' });
  const env = vm.createContext({
    viewer: { hidden: false }, bigImage: media('blob:photo'), clip: media('blob:clip'),
    words: line(), caption: line(), storyText: line(), shown: 1,
    URL: { revokeObjectURL: src => released.push(src) },
    stopSlides() {}, viewerActions: { refresh() {} }, updateMusic() {}
  });
  run(env, between(gallery, 'function releasePhoto()', 'function readStory()'));
  run(env, between(gallery, 'function hide()', 'function viewerKey(') + 'hide()');
  assert.equal(env.viewer.hidden, true);
  assert.equal(env.shown, -1);
  assert.deepEqual(released, ['blob:clip', 'blob:photo']);
  assert.equal(env.clip.reloaded && env.clip.paused, true);
  for (const key of ['bigImage', 'clip', 'words', 'storyText']) assert.equal(env[key].hidden, true);
  for (const key of ['words', 'caption', 'storyText']) assert.equal(env[key].textContent, '');
});
