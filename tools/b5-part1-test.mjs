import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { test } from 'node:test';
import { load, read } from './hall-test-fixture.mjs';

const modules = ['media-rooms.js', 'cinema.js', 'webroom.js'];
const movies = ['cinema.js', 'webroom.js'];
const plain = value => JSON.parse(JSON.stringify(value));

function bare(extra = {}, scripts = movies) {
  const env = vm.createContext({ URL, Blob, TextDecoder, ...extra });
  env.window = env;
  for (const script of scripts) vm.runInContext(read(script), env, { filename: script });
  return env;
}

test('frozen bare-VM APIs use no DOM or GL at load or on a draw', () => {
  const env = bare();
  for (const engine of [env.houseCinema, env.houseWebRoom]) {
    assert.ok(Object.isFrozen(engine));
    engine.drawRoom();
    engine.drawCeiling();
    assert.equal(engine.hit(undefined), null);
  }
  assert.equal(env.houseCinema.resolutionBadge(3840, 2160), '4K UHD 3840×2160');
  assert.equal(env.houseCinema.resolutionBadge(2048, 1080), '2K 2048×1080');
  assert.equal(env.houseCinema.resolutionBadge(1920, 1080), '1080p 1920×1080');
  assert.equal(env.houseCinema.resolutionBadge(1280, 800), '1280×800');
  assert.equal(env.houseCinema.resolutionBadge(0, 0), '');
  const srt = '\uFEFF1\r\n00:00:01,040 --> 00:00:04,250\r\n第一行\r\nSecond line\r\n\r\n' +
    '2\r\n0:00:05,000 --> 0:00:07,180 X1:40 X2:330\r\nEnd\r\n';
  assert.equal(env.houseCinema.srtToVtt(srt),
    'WEBVTT\n\n00:00:01.040 --> 00:00:04.250\n第一行\nSecond line\n\n00:00:05.000 --> 00:00:07.180\nEnd\n');
});

function atom(type, content) {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(content.length + 8);
  header.write(type, 4, 'ascii');
  return Buffer.concat([header, content]);
}
test('codec reads jump past a multi-GB payload without copying it', async () => {
  const { houseCinema } = bare();
  const payloadEnd = 3 * 1024 ** 3;
  const header = Buffer.alloc(16);
  header.writeUInt32BE(1);
  header.write('mdat', 4);
  header.writeBigUInt64BE(BigInt(payloadEnd), 8);
  const stsd = atom('stsd', Buffer.concat([Buffer.alloc(8), atom('hvc1', Buffer.alloc(0))]));
  const tail = ['stbl', 'minf', 'mdia', 'trak', 'moov'].reduce((child, type) => atom(type, child), stsd);
  const file = {
    name: 'movie.mov', type: 'video/quicktime', size: payloadEnd + tail.length,
    slice(start, end) {
      assert.ok(end - start <= 16);
      const data = start < 16 ? header.subarray(start, end) : tail.subarray(start - payloadEnd, end - payloadEnd);
      assert.equal(data.length, end - start, 'reads headers and sample descriptions only');
      return new Blob([data]);
    },
  };
  assert.equal(await houseCinema.movieCodec(file), 'H.265 / HEVC');
});

class Element {
  constructor(document, tagName = 'DIV') {
    this.document = document;
    this.tagName = tagName;
    this.events = new Map();
    this.children = [];
    this.classes = new Set();
    this.classList = {
      add: key => this.classes.add(key), remove: key => this.classes.delete(key),
      contains: key => this.classes.has(key),
    };
    this.open = false;
    this.hidden = false;
    this.files = [];
    this.track = {};
    this.value = '';
  }
  addEventListener(type, fn) { this.events.set(type, fn); }
  emit(type, extra = {}) { this.events.get(type)?.({ preventDefault() {}, target: this, ...extra }); }
  focus() { this.document.activeElement = this; }
  showModal() { this.open = true; }
  close() { this.open = false; }
  append(child) { this.children.push(child); child.parent = this; }
  replaceChildren() { this.children = []; }
  remove() { this.parent.children = this.parent.children.filter(child => child !== this); }
  removeAttribute(name) { delete this[name]; }
  removeEventListener(type) { this.events.delete(type); }
  getBoundingClientRect() { return this.rect; }
  pause() { this.paused = true; }
  load() { this.loaded = true; this.videoWidth = this.videoHeight = 0; }
}
function interfaceFixture(native = false) {
  const events = new Map(), messages = [], windows = [], created = [], revoked = [];
  let observer, clearCount = 0;
  const nodes = new Map();
  const document = {
    getElementById(id) {
      if (!nodes.has(id)) nodes.set(id, new Element(this));
      return nodes.get(id);
    },
    createElement(tag) { return new Element(this, tag.toUpperCase()); },
  };
  document.body = new Element(document, 'BODY');
  const previous = document.createElement('button');
  previous.focus();
  const get = id => document.getElementById(id);
  get('cinemaSpeed').value = '1';
  get('webRoomFrame').rect = { x: 41, y: 120, width: 1200, height: 655 };
  class ObjectURL extends URL {
    static createObjectURL(blob) { created.push(blob); return 'blob:movie-' + created.length; }
    static revokeObjectURL(url) { revoked.push(url); }
  }
  const store = new Map();
  const env = bare({
    document, URL: ObjectURL, innerHeight: 880,
    houseDesktop: native ? { native, postMessage: value => messages.push(plain(value)) } : undefined,
    ResizeObserver: class {
      constructor(fn) { observer = this; this.notify = fn; }
      observe(el) { this.el = el; }
      disconnect() { this.el = null; }
    },
    addEventListener: (type, fn) => events.set(type, fn),
    removeEventListener: type => events.delete(type),
    clearKeys: () => { clearCount++; },
    localStorage: { getItem: key => store.get(key), setItem: (key, value) => store.set(key, value) },
    open: (...args) => windows.push(args),
  });
  return { env, get, previous, document, windows, created, revoked, messages, events, store,
    observer: () => observer, clearCount: () => clearCount };
}

test('cinema queues File references, updates the HUD, and synchronously releases video and subtitles', async () => {
  const { env, get, previous, document, created, revoked, clearCount } = interfaceFixture();
  const video = get('cinemaVideo'), files = get('cinemaFiles'), subs = get('cinemaSubtitles');
  const first = new File(['header'], 'A.mp4', { type: 'video/mp4' });
  const second = new File(['header'], 'B.webm', { type: 'video/webm' });
  const { houseCinema } = env;
  houseCinema.open();
  files.files = [first, second];
  files.emit('change');
  assert.equal(created[0], first, 'the original File goes directly to createObjectURL');
  assert.equal(get('cinemaPlaylist').children.length, 2);
  Object.assign(video, { videoWidth: 3840, videoHeight: 2160, paused: false, duration: 50, currentTime: 20 });
  video.emit('loadedmetadata');
  assert.match(get('cinemaHud').textContent, /^4K UHD 3840×2160/);
  get('cinemaOverlay').emit('keydown', { code: 'ArrowRight', target: video });
  assert.equal(video.currentTime, 30);

  subs.files = [new File(['1\n00:00:01,000 --> 00:00:02,000\n字幕'], 'A.srt')];
  subs.emit('change');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(created[1].type, 'text/vtt');
  assert.match(await created[1].text(), /^WEBVTT/);
  assert.equal(video.children[0].track.mode, 'showing');
  get('cinemaPlaylist').value = '1';
  get('cinemaPlaylist').emit('change');
  assert.deepEqual(revoked, ['blob:movie-2', 'blob:movie-1']);
  assert.equal(created[2], second);

  get('cinemaOverlay').emit('keydown', { code: 'Escape' });
  assert.equal(houseCinema.isOpen(), false);
  assert.equal(video.src, undefined);
  assert.ok(video.paused && video.loaded);
  assert.equal(video.children.length, 0);
  assert.deepEqual(revoked, ['blob:movie-2', 'blob:movie-1', 'blob:movie-3']);
  assert.equal(document.activeElement, previous);
  assert.equal(clearCount(), 2);
});

test('native web room sends screen bounds and every toolbar action with no iframe', () => {
  const { env, get, observer, messages, events, document, previous } = interfaceFixture(true);
  env.houseWebRoom.open('github');
  assert.deepEqual(messages[0], {
    owner: 'webroom', action: 'open', url: 'https://github.com/',
    rect: { x: 41, y: 120, width: 1200, height: 655, viewportHeight: 880 },
  });
  assert.equal(get('webRoomBrowser').src, undefined);
  assert.equal(get('webRoomCard').hidden, true);
  assert.equal(observer().el, get('webRoomFrame'));
  get('webRoomFrame').rect.width = 990;
  observer().notify();
  assert.equal(messages[1].action, 'resize');
  assert.equal(messages[1].rect.width, 990);
  get('webRoomURL').value = 'https://example.com/a';
  get('webRoomForm').emit('submit');
  assert.equal(messages[2].url, 'https://example.com/a');
  env.houseWebRoom.nativeState({ url: 'https://example.com/redirect', title: 'Redirect',
    canGoBack: true, canGoForward: false });
  assert.equal(get('webRoomURL').value, 'https://example.com/redirect');
  assert.equal(get('webRoomStatus').textContent, 'Redirect');
  for (const id of ['Back', 'Forward', 'Reload', 'Close']) get('webRoom' + id).emit('click');
  assert.deepEqual(messages.map(entry => entry.action), ['open','resize','navigate','back','forward','reload','close']);
  assert.equal(observer().el, null);
  assert.equal(events.has('resize'), false);
  assert.equal(document.activeElement, previous);
});

test('browser fallback only auto-embeds recognized videos and offers popup and bookmarks', () => {
  const { env, get, windows, store, messages } = interfaceFixture();
  const yt = 'M7lc1UVf-VE', bv = 'BV1xx411c7mD';
  const web = env.houseWebRoom;
  for (const url of ['https://www.youtube.com/watch?v=' + yt, 'https://youtu.be/' + yt]) {
    assert.equal(web.embedURL(url), 'https://www.youtube.com/embed/' + yt);
  }
  assert.equal(web.embedURL('https://www.bilibili.com/video/' + bv + '?p=2'),
    'https://player.bilibili.com/player.html?bvid=' + bv + '&autoplay=0&page=2');
  for (const url of ['https://github.com/', 'https://youtube.com/', 'https://bilibili.com/',
    'https://youtube.com.evil.example/watch?v=' + yt, 'javascript:alert(1)', 'file:///tmp/']) {
    assert.equal(web.embedURL(url), null);
  }
  web.open('github');
  assert.equal(get('webRoomCard').hidden, false);
  assert.match(get('webRoomMessage').textContent, /X-Frame-Options.*CSP/);
  assert.equal(get('webRoomBrowser').src, undefined);
  get('webRoomStar').emit('click');
  assert.deepEqual(JSON.parse(store.get('house-webroom-bookmarks')), ['https://github.com/']);
  get('webRoomCardPopup').emit('click');
  assert.equal(windows[0][0], 'https://github.com/');
  assert.match(windows[0][2], /noopener/);
  get('webRoomURL').value = 'https://youtu.be/' + yt;
  get('webRoomForm').emit('submit');
  assert.equal(get('webRoomBrowser').src, 'https://www.youtube.com/embed/' + yt);
  get('webRoomBack').emit('click');
  assert.equal(get('webRoomBrowser').src, undefined);
  get('webRoomForward').emit('click');
  assert.equal(get('webRoomBrowser').hidden, false);
  get('webRoomClose').emit('click');
  assert.equal(get('webRoomBrowser').src, undefined);
  assert.equal(messages.length, 0);
});

test('map, physical annex doors, isolated walkable rooms, nine physical doors and camera groups', async () => {
  const index = read('index.html');
  for (const script of modules) assert.ok(index.includes('<script src="' + script + '"></script>'));
  assert.match(index, /\.\/desktop\/mac\/run\.sh/);
  const app = load();
  for (const script of ['house-levels.js', 'cinema-foyer.js', 'entry-door.js', ...modules]) app.run(read(script), script);
  const house = read('house.js'), home = read('home.js');
  assert.match(house, /^const hall = \{name:'大厅',x:0,z:0\};$/m);
  assert.match(house, /function interior\(area,x,z\) \{\n  if\(area===hall\) return/);
  assert.deepEqual(plain(app.run('wings.map(({name,side,row,y})=>[name,side,row,y])')), [
    ['音乐室',-1,-17,5.4], ['日记室',1,-17,5.4], ['游戏室',-1,0,0], ['网络房',1,0,0],
    ['影院',-1,12,0], ['照片厅',1,12,0], ['回忆馆',-1,12,5.4], ['编程室',1,12,5.4], ['花园',0,-23,0],
  ]);
  assert.equal(app.run('Object.keys(hallCourt.JEWEL).length'), 8);
  assert.equal(app.run('houseColliders.buildLayout().portals.length'), 9);
  assert.equal(app.run('interior(hall,0,20.45)'), true);
  app.run(`
    let switching=false, shown=-1;
    const PER_PAGE=20, arrange=async()=>{}, savePosition=()=>{};
    const albums=[], mapLinks=[], action=(label,fn)=>mapLinks.push([label,fn]);
    const sheet=()=>{}, element=()=>{}, decorate=()=>{};
    desk.close=()=>{};
    ` + home.slice(home.indexOf('async function travel('), home.indexOf('function sheet(')) +
    home.slice(home.indexOf('function houseMap('), home.indexOf("document.getElementById('homeButton').onclick")));
  app.run('houseMap()');
  for (const [name,id,side] of [['影院','cinema',-1],['网络房','webroom',1]]) {
    app.run("scene='大厅'; firstPerson=false; setCutawayState(null)");
    assert.equal(app.run(`mediaRooms.nearbyPortal(${side}*5.7,15.12)`), null);
    assert.equal(app.run(`mediaRooms.hitPortal({origin:{x:${side}*5,y:2.25,z:15.12},direction:{x:${side}*3,y:0,z:0}})`), null);
    await app.run(`mapLinks.find(([label])=>label==='${name}')[1]()`);
    assert.equal(app.run('currentArea().name'), name);
    assert.equal(app.run('nearbyDoor()'), undefined);
    assert.ok(Math.abs(app.run('walkHouse(0,-.8); kid.z') - 1.2) < 1e-12);
    assert.ok(Math.abs(app.run('walkHouse(0,-12); kid.z') - 1.2) < 1e-12);
    assert.equal(app.run('restorePosition({x:0,z:0,face:0})'), true);
    for (const first of [true,false]) {
      app.frame(first);
      assert.equal(app.run('houseDebug.cutawayState().activeArea'), id);
      assert.ok(app.fullFrame().length > 20);
      assert.ok(app.run(`houseCutaway.solids().every(b=>b.area==='${id}' || b.door==='${id}')`));
    }
    app.frame(true);
    assert.equal(app.run(`mediaRooms.engine(scene).hit({origin:{x:0,y:2.7,z:1},direction:{x:0,y:0,z:-10}}).id`), 'screen');
  }
  assert.equal(app.run("scene='影院'; mediaRooms.walkable(scene,-4.1,1.15)"), false);
  assert.equal(app.run("scene='网络房'; mediaRooms.walkable(scene,-5.475,-2.62)"), false);
});

test('Apple swiftc builds the native desktop host without diagnostics', { skip: process.platform !== 'darwin' }, () => {
  const temporary = mkdtempSync(join(tmpdir(), 'house-b5-swift-'));
  const source = fileURLToPath(new URL('../desktop/mac/HouseDesktop.swift', import.meta.url));
  const binary = join(temporary, 'HouseDesktop');
  try {
    const build = spawnSync('/usr/bin/swiftc', ['-parse-as-library', '-warnings-as-errors', '-O',
      '-module-cache-path', join(temporary, 'ModuleCache'), source, '-o', binary],
    { encoding: 'utf8', timeout: 180_000 });
    assert.ifError(build.error);
    assert.equal(build.status, 0, build.stderr || build.stdout);
    assert.equal(build.stderr.trim(), '');
    assert.equal(build.stdout.trim(), '');
    assert.ok(statSync(binary).mode & 0o100);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
});
