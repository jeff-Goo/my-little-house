import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = rel => readFileSync(join(root, rel), 'utf8');

// ---------------------------------------------------------------- a small fake DOM
function element(tag = 'div') {
  const listeners = {};
  const node = {
    tagName: tag.toUpperCase(), children: [], style: {}, dataset: {}, attributes: {}, _text: '',
    hidden: false, value: '', className: '', clientWidth: 900, clientHeight: 600, scrollTop: 0, open: false,
    classList: { set: new Set(), add(c) { this.set.add(c); }, remove(c) { this.set.delete(c); },
      toggle(c, on) { on ? this.set.add(c) : this.set.delete(c); }, contains(c) { return this.set.has(c); } },
    appendChild(c) { node.children.push(c); return c; },
    append(...c) { node.children.push(...c); },
    replaceChildren(...c) { node.children = c; node._text = ''; },
    get textContent() { return node._text + node.children.map(c => c.textContent).join(''); },
    set textContent(v) { node._text = String(v); node.children = []; },
    set innerHTML(_) { throw new Error('innerHTML is forbidden'); },
    setAttribute(k, v) { node.attributes[k] = String(v); }, removeAttribute(k) { delete node.attributes[k]; },
    getAttribute: k => node.attributes[k] ?? null,
    addEventListener(t, fn) { (listeners[t] ||= []).push(fn); }, removeEventListener() {},
    emit(t, e = {}) { for (const fn of listeners[t] || []) fn(e); },
    querySelector: () => null, querySelectorAll: () => [], contains: () => false,
    focus() {}, blur() {}, select() {}, click() { node.emit('click', {}); }, pause() {}, load() {},
    play: () => Promise.resolve(), showModal() { node.open = true; }, close() { node.open = false; },
    getBoundingClientRect: () => ({ x: 0, y: 0, left: 0, top: 0, width: 900, height: 600 }),
  };
  return node;
}
const walk = (n, out = []) => { out.push(n); for (const c of n.children) walk(c, out); return out; };
const find = (n, tag) => walk(n).filter(c => c.tagName === tag.toUpperCase());

// A projection that puts the north-wall screen well inside a 1000 x 700 viewport.
const VP = new Float32Array([0.3, 0, 0, 0, 0, 0.36, 0, 0, 0, 0, 0, 0, 0.21, -0.702, 0, 1]);

function house(files, { native = true, extra = {} } = {}) {
  const messages = [], opened = [], byId = new Map(), keys = [];
  const body = element('body');
  const document = {
    body, documentElement: element('html'), activeElement: body,
    createElement: element,
    getElementById: id => (byId.has(id) ? byId : byId.set(id, element())).get(id),
    addEventListener() {}, removeEventListener() {},
  };
  const window = {
    innerHeight: 700, addEventListener(t, fn) { if (t === 'keydown') keys.push(fn); }, removeEventListener() {},
    open: url => opened.push(url),
    houseDesktop: native ? { native: true, cutout: true, postMessage: m => messages.push({ ...m }) } : undefined,
  };
  const ctx = vm.createContext({
    console, window, document, scene: '日记室', TextDecoder, TextEncoder, Blob, URL, Float32Array, Uint8Array,
    localStorage: { getItem: () => null, setItem() {} }, setTimeout: () => 0, clearTimeout() {},
    setInterval: () => 0, clearInterval() {}, clearKeys() {}, projection: VP, desk: element('dialog'),
    perspective: () => new Float32Array(16), mul: () => VP,
    ...extra,
  });
  ctx.globalThis = ctx;
  for (const rel of files) vm.runInContext(read(rel), ctx, { filename: rel });
  const get = expr => vm.runInContext(expr, ctx);
  return { ctx, get, messages, opened, body, keys, document };
}

const actions = messages => messages.map(m => m.action);
function dock(h) {
  const study = h.get('houseStudy');
  assert.equal(study.open(), true);
  study.dockCamera({ view: null }, 1000 / 700, 1);
  study.syncWallViewport(VP, 1000, 700);
  return study;
}

test('1. off -> docking -> shelf -> weread -> parked -> weread, with private open and owned resume', () => {
  const h = house(['arcade/study-reader.js', 'arcade/study-screen.js']);
  const study = h.get('houseStudy');
  assert.equal(study.state, 'off');
  study.open();
  assert.equal(study.state, 'docking');
  assert.equal(actions(h.messages)[0], 'stopTvShare', 'sharing ends before anything else');
  dock(h);
  assert.equal(study.state, 'shelf');
  study.openWeRead();
  study.syncWallViewport(VP, 1000, 700);
  const first = h.messages.find(m => m.action === 'open');
  assert.equal(first.private, true);
  assert.equal(first.resume, false);
  assert.equal(first.url, 'https://weread.qq.com/');
  assert.ok(actions(h.messages).indexOf('stopTvShare') < actions(h.messages).indexOf('open'));
  assert.equal(study.standUp(), true);
  assert.equal(study.state, 'parked');
  const park = h.messages.at(-1);
  assert.equal(park.action, 'park');
  assert.equal(park.keepAudio, false);
  assert.ok(park.quad);
  assert.ok(study.syncWallViewport(VP, 1000, 700), 'parked page is cut into the wall');
  h.messages.length = 0;
  dock(h);
  assert.equal(study.state, 'weread');
  study.syncWallViewport(VP, 1000, 700);
  assert.equal(h.messages.find(m => m.action === 'open').resume, true);
  h.ctx.scene = '大厅';
  study.syncWallViewport(VP, 1000, 700);
  assert.equal(study.state, 'parked');
  assert.equal(h.messages.at(-1).quad, null, 'hidden outside the study');
});

test('2. the screen fills about 82% of the height and leaves room for the toolbar', () => {
  const h = house(['arcade/study-screen.js']);
  const study = h.get('houseStudy');
  const eye = study.dockEye(16 / 9);
  assert.ok(Math.abs(eye.z - -3.095) < 0.02, `eye z ${eye.z}`);
  assert.deepEqual([study.SCREEN.y, study.SCREEN.h], [1.74, 1.90]);
  const fill = 1.90 / (2 * (eye.z + 5.655) * Math.tan(0.425));
  assert.ok(fill > 0.8 && fill < 0.84, `fill ${fill}`);
  assert.ok(study.dockEye(0.6).z > eye.z, 'narrow windows pull back');
  h.ctx.window.innerHeight = 420;
  const short = 1.90 / (2 * (study.dockEye(16 / 9).z + 5.655) * Math.tan(0.425));
  assert.ok((1 - short) / 2 * 420 >= 50, 'toolbar margin on short windows');
});

test('3. four wall owners keep independent slots: taking the wall never closes another page', () => {
  const h = house(['arcade/stereo.js', 'arcade/cinema.js', 'arcade/webroom.js', 'arcade/study-reader.js', 'arcade/study-screen.js']);
  const study = h.get('houseStudy'), web = h.get('houseWebRoom'), cinema = h.get('houseCinema'), stereo = h.get('houseStereo');
  const readWeRead = () => {
    h.ctx.scene = '日记室';
    dock(h);
    if (study.state === 'shelf') study.openWeRead();
    study.syncWallViewport(VP, 1000, 700);
    assert.equal(study.holdsWall(), true);
  };
  const takers = [
    ['webroom', '网络房', () => web.open('github'), () => web.isWallDocked(), () => web.close()],
    ['cinema', '影院', () => cinema.openStream('https://www.youtube.com/watch?v=abc'), () => cinema.isWallDocked(), () => cinema.close()],
    ['stereo', '大厅', () => stereo.openMusicScreen(), () => stereo.isWallDocked(), () => stereo.closeWall()],
  ];
  for (const [owner, room, take, holds, drop] of takers) {
    readWeRead();
    study.standUp();
    h.ctx.scene = room;
    h.messages.length = 0;
    take();
    assert.equal(study.holdsWall(), false, `${room} takes the wall from the study`);
    assert.equal(holds(), true, `${room} takes the wall`);
    assert.ok(!actions(h.messages).includes('close'), 'nothing is destroyed');
    assert.ok(h.messages.every(m => m.owner !== undefined || m.action === 'stopTvShare'), 'every wall message names its owner');
    h.messages.length = 0;
    readWeRead();
    assert.equal(holds(), true, `${room} keeps its own screen while the study reads`);
    const opened = h.messages.filter(m => m.action === 'open').at(-1);
    assert.deepEqual([opened.owner, opened.resume, opened.private], ['study', true, true], 'the study resumes its own page');
    assert.ok(!actions(h.messages).includes('close'));
    h.messages.length = 0;
    drop();
    assert.deepEqual(h.messages.filter(m => m.action === 'close').map(m => m.owner).filter(o => o !== owner), [],
      `closing ${room} can only close ${owner}'s page`);
    assert.equal(study.holdsWall(), true);
    study.standUp();
  }
  // A parked WeRead page reclaims the wall on the way back into the study.
  h.ctx.scene = '网络房';
  web.open('github');
  h.ctx.scene = '日记室';
  h.messages.length = 0;
  study.syncWallViewport(VP, 1000, 700);
  assert.equal(study.state, 'parked');
  assert.deepEqual([h.messages[0].action, h.messages[0].owner], ['park', 'study']);
});

test('3b. walking out of the cinema and network room holds the page; walking back resumes it', () => {
  for (const [file, name, room, owner, start] of [
    ['arcade/cinema.js', 'houseCinema', '影院', 'cinema', api => api.openStream('https://www.youtube.com/watch?v=abc')],
    ['arcade/webroom.js', 'houseWebRoom', '网络房', 'webroom', api => api.open('github')],
  ]) {
    const h = house([file]);
    h.document.getElementById('cinemaOverlay'); h.document.getElementById('webRoomOverlay');
    const api = h.get(name);
    h.ctx.scene = room;
    start(api);
    api.syncWallViewport(VP, 1000, 700);
    api.parkWall();
    h.messages.length = 0;
    api.leaveRoom();
    h.ctx.scene = '大厅';
    api.syncWallViewport(VP, 1000, 700);
    assert.ok(h.messages.some(m => m.owner === owner && m.action === 'park' && m.suspend === true), `${owner} is held`);
    assert.ok(!actions(h.messages).includes('close'), `${owner} keeps its page`);
    h.messages.length = 0;
    h.ctx.scene = room;
    api.syncWallViewport(VP, 1000, 700);
    const back = h.messages.find(m => m.action === 'park');
    assert.ok(back && back.owner === owner && !back.suspend, `${owner} comes back`);
    assert.ok(!actions(h.messages).includes('open') && !actions(h.messages).includes('navigate'), 'never reloaded');
  }
});

test('3c. a friend changing the film never wakes a held screen; it loads on the way back', () => {
  const h = house(['arcade/cinema.js']);
  h.document.getElementById('cinemaOverlay');
  const cinema = h.get('houseCinema');
  const wallVP = new Float32Array([0.15, 0, 0, 0, 0, 0.2, 0, 0, 0, 0, 0, 0, 0, -0.5, 0, 1]);   // faces the north wall
  h.ctx.scene = '影院';
  cinema.openStream('https://www.youtube.com/watch?v=abc');
  cinema.syncWallViewport(wallVP, 1000, 700);
  assert.ok(actions(h.messages).includes('open'), 'the page really is open');
  cinema.parkWall();
  cinema.syncWallViewport(wallVP, 1000, 700);
  cinema.leaveRoom();
  h.ctx.scene = '大厅';
  h.messages.length = 0;
  assert.equal(cinema.openRemoteSite('https://www.youtube.com/watch?v=xyz', 0, { park: true }), true);
  cinema.syncWallViewport(wallVP, 1000, 700);
  assert.deepEqual(actions(h.messages).filter(a => a !== 'quad'), [], 'nothing reaches the Mac while away');
  assert.equal(cinema.isHeld(), true);
  h.ctx.scene = '影院';
  cinema.syncWallViewport(wallVP, 1000, 700);
  const sent = h.messages.filter(m => m.action !== 'quad');
  assert.deepEqual(sent.map(m => m.action), ['park', 'navigate']);
  assert.match(sent[1].url, /xyz/);
});

test('4. privacy: Shared TV ends, 日记室 is never shared, nothing is sent to other players', () => {
  let stopped = 0;
  const h = house(['arcade/study-screen.js'], { extra: { houseNet: { stopShareForPrivacy: () => (stopped++, true) } } });
  dock(h);
  assert.equal(stopped, 1);
  assert.match(h.body.textContent, /已结束电视共享/);
  assert.match(read('arcade/net-protocol.js'), /NEVER_SHARED = Object\.freeze\(\['日记室'/);
  const net = read('arcade/net.js');
  assert.match(net, /study\.isOpen\(\) \|\| study\.holdsWall\(\)\)\) return false/);
  assert.match(net, /stopTvShare\(true\);/);
  for (const file of ['arcade/study-screen.js', 'arcade/study-reader.js']) {
    const source = read(file);
    assert.doesNotMatch(source, /innerHTML|outerHTML|insertAdjacentHTML|\beval\(|new Function|backdrop-filter/);
    assert.doesNotMatch(source, /fetch\(|XMLHttpRequest|WebSocket|houseNet\.send/);
  }
});

test('5. UTF-8 and real GB18030 text, chapter splitting and pagination', () => {
  const r = house(['arcade/study-reader.js']).get('houseStudyReader');
  const utf8 = r.decodeText(new TextEncoder().encode('第一章 中文'));
  assert.deepEqual([utf8.encoding, utf8.text], ['utf-8', '第一章 中文']);
  // "第一章 中文" in GB18030.
  const gb = r.decodeText(Uint8Array.from([0xb5, 0xda, 0xd2, 0xbb, 0xd5, 0xc2, 0x20, 0xd6, 0xd0, 0xce, 0xc4]));
  assert.deepEqual([gb.encoding, gb.text], ['gb18030', '第一章 中文']);
  const chapters = r.splitChapters('楔子\r\n　　第一章 起\r\n甲\n第二回　承\n乙\n第3节 转\n丙');
  assert.deepEqual(Array.from(chapters, c => c.title), ['开篇', '第一章 起', '第二回　承', '第3节 转']);
  const long = ('很长的一段话。'.repeat(20) + '\n').repeat(30);
  const pages = r.paginate(long, 40, 10);
  assert.ok(pages.length > 5);
  assert.equal(pages.map(p => p.text).join(''), long, 'no text is lost between pages');
  assert.equal(r.pageAt(pages, pages[3].start + 2), 3);
  assert.ok(r.splitChapters('x'.repeat(50000)).length >= 2, 'headingless books are cut into parts');
});

test('6. Markdown renders a safe subset: HTML stays text, remote images never load', () => {
  const h = house(['arcade/study-reader.js']);
  const r = h.get('houseStudyReader'), out = element();
  r.renderMarkdown('# 标题\n\n<script>alert(1)</script> **粗** *斜* `码`\n\n![猫](https://evil.example/a.png)\n\n> 引\n\n- 一\n- 二\n\n```\n<img src=x>\n```\n[链](javascript:alert(1))', out, h.document);
  const tags = new Set(walk(out).map(n => n.tagName));
  for (const tag of ['H1', 'STRONG', 'EM', 'CODE', 'BLOCKQUOTE', 'UL', 'LI', 'PRE']) assert.ok(tags.has(tag), tag);
  for (const tag of ['SCRIPT', 'IMG', 'A', 'IFRAME']) assert.ok(!tags.has(tag), tag);
  assert.match(out.textContent, /<script>alert\(1\)<\/script>/);
  assert.match(out.textContent, /<img src=x>/);
  assert.match(out.textContent, /图片未加载：猫/);
  assert.doesNotMatch(out.textContent, /evil\.example/);
});

// ---------------------------------------------------------------- IndexedDB mock
function fakeIDB() {
  const stores = new Map();
  const request = fn => { const req = {}; queueMicrotask(() => { req.result = fn(); req.onsuccess?.(); }); return req; };
  const db = {
    createObjectStore: name => stores.set(name, new Map()),
    transaction() {
      const tx = { objectStore: name => ({
        put: v => request(() => { stores.get(name).set(v.id, { ...v }); }),
        get: id => request(() => stores.get(name).get(id)),
        getAll: () => request(() => [...stores.get(name).values()].map(v => ({ ...v }))),
        delete: id => request(() => { stores.get(name).delete(id); }),
      }) };
      setImmediate(() => tx.oncomplete?.());
      return tx;
    },
  };
  return { stores, open() { const req = { result: db }; queueMicrotask(() => { if (!stores.size) req.onupgradeneeded(); req.onsuccess(); }); return req; } };
}
const file = (name, content) => Object.assign(new Blob([content]), { name });

test('7. IndexedDB shelf: 100 MB cap, saved position and settings, PDF blob lifecycle, delete', async () => {
  const made = [], revoked = [];
  class FakeURL extends URL {
    static createObjectURL() { made.push('blob:x/' + made.length); return made.at(-1); }
    static revokeObjectURL(u) { revoked.push(u); }
  }
  const idb = fakeIDB();
  const h = house(['arcade/study-reader.js'], { extra: { URL: FakeURL, indexedDB: idb } });
  const r = h.get('houseStudyReader'), store = r.createStore(idb);
  await assert.rejects(store.add({ name: 'big.pdf', size: r.MAX_BYTES + 1 }), /100 MB/);
  await assert.rejects(store.add(file('a.exe', 'x')), /PDF/);
  const txt = await store.add(file('novel.txt', '第一章 起\n' + '甲\n'.repeat(5) + '第二章 承\n' + '乙乙乙\n'.repeat(200)));
  const pdf = await store.add(file('paper.pdf', '%PDF-1.4'));
  const md = await store.add(file('note.md', '# A\n甲\n## B\n乙'));

  const host = element();
  await r.mount(host, {});
  assert.match(host.textContent, /书籍仅保存在本机/);
  assert.equal(find(host, 'input')[0].accept, '.pdf,.txt,.md');
  await r.openBook(txt);
  r.goChapter(1);
  r.turn(1);
  const page = r.state().book.page;
  assert.ok(page > 0);
  r.setPref({ theme: 'night', size: 99 });
  assert.equal(r.state().size, 30);
  await r.closeBook();

  await r.openBook(pdf);
  assert.equal(find(host, 'iframe')[0].src, 'blob:x/0#page=1');
  await r.openBook(md);                       // switching revokes
  assert.deepEqual(revoked, ['blob:x/0']);
  await r.openBook(pdf);
  r.unmount();                                // closing revokes
  assert.deepEqual(revoked, ['blob:x/0', 'blob:x/1']);
  await new Promise(done => setImmediate(done));

  const again = house(['arcade/study-reader.js'], { extra: { indexedDB: idb } });
  const r2 = again.get('houseStudyReader');
  await r2.mount(element(), {});
  const saved = (await r2.createStore(idb).list()).find(b => b.id === txt.id);
  assert.equal(saved.pos.chapter, 1);
  assert.ok(saved.pos.offset > 0);
  await r2.openBook(saved);
  assert.deepEqual([r2.state().book.chapter, r2.state().theme, r2.state().size], [1, 'night', 30]);
  assert.ok(r2.state().book.page > 0, 'position restored');
  await store.remove(txt.id);
  assert.equal(idb.stores.get('files').has(txt.id), false);
  assert.equal((await store.list()).length, 2);
});

test('8. browser without the Mac bridge: WeRead is a new-tab card, never an iframe; Esc stands up', () => {
  const h = house(['arcade/study-screen.js'], { native: false });
  const study = dock(h);
  const cards = find(h.body, 'button').map(b => b.textContent);
  for (const name of ['微信读书', '本地书架', '写日记', '翻日记', '打开 Mac 图书 ↗']) assert.ok(cards.some(c => c.startsWith(name)), name);
  find(h.body, 'button').find(b => b.textContent.startsWith('微信读书')).click();
  const link = find(h.body, 'a')[0];
  assert.deepEqual([link.href, link.target, link.rel], ['https://weread.qq.com/', '_blank', 'noopener noreferrer']);
  assert.equal(find(h.body, 'iframe').length, 0);
  let swallowed = false;
  h.keys[0]({ code: 'Escape', preventDefault() {}, stopImmediatePropagation() { swallowed = true; } });
  assert.equal(swallowed, true);
  assert.equal(study.state, 'off');
});

test('9. static wiring: Swift host, room, home and villa', () => {
  const swift = read('desktop/mac/HouseDesktop.swift');
  const esc = swift.split('\n').find(l => l.includes('evaluateJavaScript("(window.houseNet?.handleEscape'));
  assert.ok(esc.indexOf('houseNet') < esc.indexOf('houseStudy') && esc.indexOf('houseStudy') < esc.indexOf('houseStereo'));
  const js = esc.slice(esc.indexOf('"') + 1, esc.lastIndexOf('"'));
  assert.doesNotThrow(() => new vm.Script(js), 'the Esc chain still parses');
  assert.match(swift, /study: window\.houseStudy \}\)\[state\.owner\]\?\.nativeState\?\.\(state\);/);
  assert.match(swift, /url\.scheme == "blob" && url\.absoluteString\.hasPrefix\("blob:http:\/\/\\\(loopback\):\\\(port\)\/"\)/);
  assert.match(swift, /privateRequested = \(data\["private"\] as\? Bool\) == true[\s\S]{0,120}stopTvShare\(notifyHouse: true\)/);
  assert.match(swift, /guard tvSharing, !screenPrivate/);
  assert.match(swift, /\("books", "launch"\)/);
  assert.doesNotMatch(swift, /\("weread", "openweb"\)/);
  assert.doesNotMatch(read('arcade/home.js'), /studyHub|'weread'/);
  assert.match(read('arcade/home.js'), /if\(scene==='日记室'\) return void houseStudy\.open\(\);/);
  assert.match(read('arcade/home.js'), /if\(byChair\(\)\) return readDiary\(\);/);
  assert.match(read('arcade/room.js'), /houseStudy\.syncWallViewport/);
  const villa = house(['arcade/indoor-fx.js', 'arcade/indoor-villa.js']).get('houseIndoorVilla');
  const props = villa.roomPropsFor('日记室');
  assert.ok(props.some(([type, min, max]) => type === 'desk' && max[2] < -5.4 && min[0] < -0.7 && max[0] > -0.7));
});

test('10. no z-fighting: the cream quad is skipped under a parked page, and the cutout stands proud of the wall', () => {
  const study = house(['arcade/study-screen.js']).get('houseStudy');
  assert.ok(Math.abs(study.CUTOUT_Z - -5.643) < 1e-9);
  assert.notEqual(study.CUTOUT_Z, study.SCREEN.z);
  const villa = read('arcade/indoor-villa.js');
  assert.match(villa, /if \(!\(study_\?\.holdsWall\?\.\(\) && \['parked', 'weread', 'docking'\]\.includes\(study_\.state\)\)\) \{[\s\S]{0,520}-5\.648/);
  assert.match(villa, /Math\.abs\(eyeZ - -5\.655\) < \.55/, 'no white sheet across the camera up close');
});

test('11. a lost WebGL context: cutout off, spot saved, one clean reload that waits for games', () => {
  const room = read('arcade/room.js');
  const listeners = {}, timers = [], store = {}, log = [];
  const ctx = vm.createContext({
    canvas: { addEventListener: (type, fn) => { listeners[type] = fn; } },
    gl: { lost: false, isContextLost() { return this.lost; } },
    setWallCutoutClass: on => log.push('cutout ' + on), savePosition: () => log.push('save'),
    setTimeout: (fn, ms) => timers.push({ fn, ms }), clearTimeout() {}, playing: false, menuOpen: false, window: {},
    sessionStorage: { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = v; } },
    location: { reload: () => log.push('reload') },
  });
  vm.runInContext(room.slice(room.indexOf('let glLost = false'), room.indexOf('function loop(now)')), ctx);
  assert.equal(ctx.window.houseCheckGl(), true);
  assert.deepEqual(log, []);
  let prevented = false;
  listeners.webglcontextlost({ preventDefault: () => { prevented = true; } });
  assert.equal(prevented, true);
  assert.deepEqual(log, ['cutout false', 'save']);
  assert.deepEqual(timers.map(t => t.ms), [600]);
  ctx.playing = true;
  timers[0].fn();
  assert.ok(!log.includes('reload'), 'a running game is not thrown away');
  ctx.playing = false;
  timers.at(-1).fn();
  assert.equal(log.at(-1), 'reload');
  assert.equal(store['house-quick-restore'], '1');
  assert.equal(store['house-quick-resume'], '1');
  assert.ok(listeners.webglcontextrestored);
  const loop = room.slice(room.indexOf('function loop(now)'));
  assert.match(loop, /try \{[\s\S]*canvas\.style\.visibility = '';[\s\S]*gl\.isContextLost\?\.\(\)\) houseCheckGl\(\);[\s\S]*\} catch \(error\)[\s\S]*requestAnimationFrame\(loop\);/);
  assert.match(read('arcade/index.html'), /getItem\('house-quick-restore'\) === '1'[^\n]*root\.remove\(\)/);
  const swift = read('desktop/mac/HouseDesktop.swift');
  for (const name of ['windowDidBecomeKey', 'applicationDidBecomeActive']) assert.match(swift, new RegExp(name + '[^\\n]*\\n\\s*checkHouseAfterReturn\\(\\)'));
  assert.match(swift, /window\.houseCheckGl\?\.\(\)[\s\S]{0,80}if parked \{ setWallBelowHouse\(true\) \}/);
});

test('12. 书境: WeRead and local books, three remembered moods, centred page, out by I, button or Esc', () => {
  const stored = {};
  const h = house(['arcade/study-reader.js', 'arcade/study-screen.js'], { extra: {
    indexedDB: fakeIDB(), localStorage: { getItem: k => stored[k] ?? null, setItem: (k, v) => { stored[k] = v; } } } });
  const study = dock(h);
  const key = code => h.keys[0]({ code, preventDefault() {}, stopImmediatePropagation() {} });
  const layer = () => h.body.children.find(n => n.id === 'studyBookWorld');
  const button = text => find(h.body, 'button').find(b => b.textContent.includes(text));
  const on = () => h.body.classList.contains('study-bookworld');
  key('KeyI');
  assert.equal(study.bookworld, false, 'not from the shelf of cards');
  for (const view of ['weread', 'local']) {
    study.enter(view);
    study.syncWallViewport(VP, 1000, 700);
    h.messages.length = 0;
    button('书境模式').click();
    assert.ok(study.bookworld && on() && !layer().hidden, view);
    if (view === 'weread') {
      const resize = h.messages.find(m => m.action === 'resize');
      assert.deepEqual({ ...resize.rect }, { x: 80, y: 63, width: 840, height: 574, viewportHeight: 700 });
    } else assert.equal(h.body.children.find(n => n.id === 'studyScreen').style.width, '840px');
    key('KeyI');
    assert.ok(!study.bookworld && !on() && layer().hidden);
    key('KeyI');
    button('退出书境').click();
    assert.equal(study.bookworld, false);
    key('KeyI');
    key('Escape');
    assert.equal(study.bookworld, false);
    assert.equal(study.state, view, 'Esc leaves 书境 only');
  }
  key('KeyI');
  const seen = [];
  for (let i = 0; i < 3; i++) {
    seen.push([layer().className, stored['house-study-bookworld-mood']]);
    button('◐').click();
  }
  assert.deepEqual(seen.map(s => s[0]), ['mood-dusk', 'mood-candle', 'mood-forest']);
  button('◐').click();
  assert.equal(stored['house-study-bookworld-mood'], 'candle');
  study.standUp();
  assert.ok(!on() && layer().hidden);
  const html = read('arcade/index.html');
  for (const colour of ['#171a26', '#1e1916', '#151e1c']) assert.ok(html.includes(colour), colour);
  assert.match(html, /#studyBookWorld \{ position:fixed; inset:0; z-index:28/);
  assert.doesNotMatch(read('arcade/study-screen.js'), /innerHTML|\beval\(|backdrop-filter/);
});
