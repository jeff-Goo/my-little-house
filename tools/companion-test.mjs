// 团子（arcade/companion.js）内存模拟测试：只用 Node 内置 assert / fs / vm。
// 碰撞直接取自真实的 house.js interior()、room.js machineBlocks 与 gameroom-decor.js blocks()。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = p => fs.readFileSync(new URL('../arcade/' + p, import.meta.url), 'utf8');
const SRC = read('companion.js');
const CSS = read('companion.css');
const HOUSE = read('house.js');
const DECOR = read('gameroom-decor.js');
const INTERIOR = HOUSE.match(/function interior\(area,x,z\) \{[\s\S]*?\n\}\n/)[0];
const WINGS = HOUSE.match(/const hall = [\s\S]*?\n\}\);\n/)[0];

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log('  ✓ ' + name); };

// ------------------------------------------------------------------ 与 room.js 相同的矩阵数学
const mul = (a, b) => {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
};
const translate = (x, y, z) => new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, x,y,z,1]);
const scale = (x, y, z) => new Float32Array([x,0,0,0, 0,y,0,0, 0,0,z,0, 0,0,0,1]);
const rotX = a => new Float32Array([1,0,0,0, 0,Math.cos(a),Math.sin(a),0, 0,-Math.sin(a),Math.cos(a),0, 0,0,0,1]);
const rotY = a => new Float32Array([Math.cos(a),0,-Math.sin(a),0, 0,1,0,0, Math.sin(a),0,Math.cos(a),0, 0,0,0,1]);
const chain = (...m) => m.reduce(mul);
const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
const CUBE = { kind: 'cube' };
const center = m => [m[12], m[13], m[14]];

const WALL = 13.2, BACK = -11, FRONT_Z = 6, GZ = -5;
const machines = [-8, -4, 0, 4, 8].map(x => ({ x, z: -3.5 })).concat([-4, 0, 4].map(x => ({ x, z: -8.5 })));

function makeEnv(opts = {}) {
  const calls = [], audios = [], appended = [];
  const mq = { matches: !!opts.reduced };
  const classes = new Set();
  const desk = { open: false, classList: { contains: c => classes.has(c), add: c => classes.add(c), remove: c => classes.delete(c) } };
  const makeEl = () => {
    const cl = new Set();
    return { className: '', textContent: '', offsetWidth: 0, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; },
      classList: { add: c => cl.add(c), remove: c => cl.delete(c), contains: c => cl.has(c) } };
  };
  const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {} });
  const node = () => ({ connect() {}, start() {}, stop() {}, frequency: param(), gain: param(), type: '' });
  class FakeAudioContext {
    constructor() { audios.push(this); this.state = 'suspended'; this.currentTime = 0; this.destination = {}; this.made = 0; this.resumed = 0; }
    resume() { this.resumed++; this.state = 'running'; return Promise.resolve(); }
    createOscillator() { this.made++; return node(); }
    createGain() { return node(); }
    createBiquadFilter() { return node(); }
  }
  const env = {
    console, Math, Number, Object, Array, Map, Float32Array, JSON, Promise,
    WALL, BACK, FRONT_Z, GZ, EASEL: { x: WALL + 2.2, z: GZ + 1.1 }, CUBE,
    translate, scale, rotX, rotY, chain, mul, rgb,
    galleryEnd: () => WALL + 16,
    machineBlocks: (x, z) => machines.some(m => Math.abs(x - m.x) < 1.35 && z > m.z - 1 && z < m.z + 1.1),
    inReadingCorner: (x, z) => x > -6.5 - 2.25 && x < -6.5 + 1.55 && z < -2.65 + 1.35,
    kid: { x: 0, z: 2, face: Math.PI, walk: 0, moving: false },
    scene: '大厅', firstPerson: false, menuOpen: false, playing: false, switching: false, shown: -1, clock: 0,
    place: -1, desk,
    matchMedia: q => { assert.equal(q, '(prefers-reduced-motion: reduce)'); return mq; },
    draw: (m, model, color, tex, glow = 0) => calls.push({ m, model, color, tex, glow, c: center(model) }),
    setTimeout: () => 1, clearTimeout: () => {},
    document: { body: { appendChild: el => appended.push(el) }, createElement: () => makeEl(), getElementById: () => desk },
  };
  if (!opts.noAudio) env.AudioContext = FakeAudioContext;
  vm.createContext(env);
  vm.runInContext('globalThis.inRoom = () => place >= 0;\n' + WINGS + INTERIOR + 'globalThis.hall = hall; globalThis.wings = wings;\n', env, { filename: 'house-part.js' });
  vm.runInContext(DECOR + '\n;globalThis.gameRoomDecor = gameRoomDecor;', env, { filename: 'gameroom-decor.js' });
  vm.runInContext(SRC + '\n;globalThis.__c = companion;', env, { filename: 'companion.js' });
  const E = { env, c: env.__c, calls, audios, appended, mq, desk, classes };
  return E;
}

const areaOf = (E, room) => room === '大厅' ? E.env.hall : E.env.wings.find(w => w.name === room);
const hostOk = (E, room, x, z) => E.env.interior(areaOf(E, room), x, z);
const sceneOf = room => (room === '游戏室' || room === '照片厅') ? '' : room;
const dist = E => { const d = E.c.debug(); return Math.hypot(d.x - E.env.kid.x, d.z - E.env.kid.z); };
const inBand = (E, x, z) => { const k = E.env.kid; return Math.abs(x - k.x) < 1.1 && z > k.z + 0.4 && z < k.z + 4.5; };

// 一帧：小主人（可选）朝目标走，团子 tick + draw。
function frame(E, dt = 1 / 60, target = null, room = null) {
  const k = E.env.kid;
  if (target) {
    const dx = target.x - k.x, dz = target.z - k.z, d = Math.hypot(dx, dz);
    if (d < 0.12) k.moving = false;
    else {
      const s = Math.min(d, 4.5 * dt), nx = k.x + dx / d * s, nz = k.z + dz / d * s;
      if (!room || hostOk(E, room, nx, nz)) { k.x = nx; k.z = nz; }
      k.face = Math.atan2(dx, dz); k.moving = true;
    }
  } else k.moving = false;
  E.calls.length = 0;
  E.c.tick(dt);
  E.c.draw();
  return E.calls.length;
}
const run = (E, seconds, target, room, each) => {
  const n = Math.round(seconds * 60);
  for (let i = 0; i < n; i++) {
    frame(E, 1 / 60, target, room);
    if (each) each(i);
    if (target && !E.env.kid.moving && i > 0) break;        // 到达（或被墙挡住）就停：之后由调用方决定站多久
  }
};
function goRoom(E, room, kx, kz, from = '大厅') {
  E.env.scene = sceneOf(room);
  Object.assign(E.env.kid, { x: kx, z: kz, moving: false });
  E.c.enterRoom(room, from);
}

// E 只摸得到面前 1.8 m 内的团子：走到它跟前、面向它。
function approach(E) {
  const d = E.c.debug(), k = E.env.kid;
  for (const [ox, oz] of [[0, 1.4], [0, -1.4], [1.4, 0], [-1.4, 0]]) {
    if (!hostOk(E, d.room, d.x + ox, d.z + oz)) continue;
    Object.assign(k, { x: d.x + ox, z: d.z + oz, face: Math.atan2(-ox, -oz), moving: false });
    return;
  }
  assert.fail('团子身边没有站位');
}
const ROOMS = ['大厅', '游戏室', '照片厅', '音乐室', '日记室', '编程室', '回忆馆', '花园'];
// 每个房间里小主人的一处站位与一条散步路线（都在真实可走区域内）
const WALKS = {
  大厅: { start: [0, 2], path: [[0, -6], [-3, -14], [2, -19], [0, 4]] },
  游戏室: { start: [0, 2], path: [[-6, 3], [6, 1], [10, -6], [0, 4]] },
  照片厅: { start: [WALL + 5, 2], path: [[WALL + 9, 3], [WALL + 3, 0], [WALL + 12, -2]] },
  音乐室: { start: [0, 2], path: [[-6, 2], [6, 4], [8, -3], [0, 3]] },
  日记室: { start: [0, 2], path: [[6, 3], [-3, 4], [8, -3], [0, 3]] },
  编程室: { start: [0, 2], path: [[-6, 2], [6, 4], [-8, -3], [0, 3]] },
  回忆馆: { start: [0, 2], path: [[6, 2], [-6, 4], [8, -3], [0, 3]] },
  花园: { start: [0, 2], path: [[-6, 3], [6, 4], [8, -3], [0, 3]] },
};

console.log('companion-test');

// ------------------------------------------------------------------ 静态安全
test('源码无存储/网络/动态执行/按键与事件监听', () => {
  assert.match(SRC, /^'use strict';/);
  assert.match(SRC, /\nconst companion = \(\(\) => \{/);
  for (const bad of [/localStorage/, /sessionStorage/, /indexedDB/, /\bfetch\s*\(/, /XMLHttpRequest/, /WebSocket/,
    /\beval\s*\(/, /\bnew Function\b/, /\bimport\s*\(/, /\brequire\s*\(/, /innerHTML/, /outerHTML/, /document\.cookie/,
    /setInterval/, /requestAnimationFrame/, /https?:\/\//, /addEventListener/, /\bon(key|pointer|click|mouse|touch)\w*\s*=/,
    /keydown/, /navigator\./, /sendBeacon/, /\bwindow\./, /postMessage/, /new Audio\(/]) {
    assert.doesNotMatch(SRC, bad, 'forbidden: ' + bad);
  }
  // AudioContext 只出现在 purr() 里
  const purrBody = SRC.slice(SRC.indexOf('function purr()'), SRC.indexOf('const LINES'));
  assert.equal((SRC.match(/new AC\(\)/g) || []).length, 1);
  assert.ok(purrBody.includes('new AC()'));
});

test('CSS 只用 .tuanzi- 前缀、不拦指针、含 reduced-motion', () => {
  const noComments = CSS.replace(/\/\*[\s\S]*?\*\//g, '');
  const selectors = [];
  const re = /([^{}]+)\{/g;
  let m;
  while ((m = re.exec(noComments))) {
    const s = m[1].trim();
    if (s.startsWith('@media') || /^\d+%$|^(from|to)$/.test(s)) continue;
    if (s.startsWith('@keyframes')) { assert.match(s, /^@keyframes tuanzi-/); continue; }
    selectors.push(...s.split(',').map(x => x.trim()));
  }
  assert.ok(selectors.length >= 3);
  for (const s of selectors) {
    for (const part of s.split(/\s+/)) assert.match(part, /^(\.tuanzi-[\w-]+)+$/, 'unscoped selector: ' + s);
  }
  assert.match(CSS, /pointer-events:\s*none/);
  assert.match(CSS, /@media \(prefers-reduced-motion: reduce\)/);
  assert.doesNotMatch(CSS, /@import|url\(|!important/);
  for (const a of CSS.matchAll(/animation:\s*([\w-]+)/g)) if (a[1] !== 'none') assert.match(a[1], /^tuanzi-/);
});

test('加载时零绘制、无 AudioContext、接口冻结', () => {
  const E = makeEnv();
  assert.equal(E.calls.length, 0);
  assert.equal(E.audios.length, 0);
  assert.ok(Object.isFrozen(E.c));
  for (const k of ['tick', 'draw', 'enterRoom', 'tryPet', 'hit', 'onNote', 'near', 'debug']) assert.equal(typeof E.c[k], 'function', k);
  assert.equal(E.c.enterRoom('不存在'), false);
  assert.equal(E.c.draw(), 0, '进房前不绘制');
});

// ------------------------------------------------------------------ 窝点与禁区
test('各房间窝点落脚点在真实可走区域，且不进大厅南端', () => {
  const E = makeEnv();
  const spots = E.c.debug().spots;
  assert.deepEqual(Object.keys(spots).sort(), [...ROOMS].sort());
  for (const room of ROOMS) {
    const s = spots[room];
    assert.ok(hostOk(E, room, s.ax, s.az), room + ' 落脚点不可站');
    if (room === '大厅') assert.ok(s.z < 15.5 && s.az < 15.5);
  }
  // 游戏室窝点正好在豆袋上
  const bb = E.env.gameRoomDecor.beanbag;
  assert.ok(Math.abs(spots.游戏室.x - bb.x) < 0.01 && Math.abs(spots.游戏室.z - bb.z) < 0.01);
  assert.ok(Math.abs(spots.游戏室.y - bb.seatY) < 0.01);
});

test('enterRoom：约 0.6s 隐身后从门口跑入', () => {
  for (const [room, from] of [['游戏室', '大厅'], ['音乐室', '大厅'], ['花园', '大厅'], ['大厅', '日记室'], ['照片厅', '大厅']]) {
    const E = makeEnv();
    const [kx, kz] = WALKS[room].start;
    goRoom(E, room, kx, kz, from);
    run(E, 0.5);
    let d = E.c.debug();
    assert.equal(d.visible, false, room + ' 0.5s 内不应出现');
    assert.equal(E.calls.length, 0);
    run(E, 0.12);
    d = E.c.debug();
    assert.equal(d.visible, true, room + ' 0.62s 应出现');
    assert.ok(E.calls.length > 0);
    const startDist = dist(E);
    const sx = d.x, sz = d.z;
    run(E, 0.3);
    d = E.c.debug();
    assert.ok(Math.hypot(d.x - sx, d.z - sz) > 0.3 || dist(E) <= 4.2, room + ' 应跑起来');
    run(E, 3);
    d = E.c.debug();
    assert.equal(d.entering, false);
    assert.ok(dist(E) >= 2.2 && dist(E) <= 4.2 || startDist <= 4.2, room + ' 跑入后到达跟随距离: ' + dist(E));
    assert.ok(hostOk(E, room, d.x, d.z));
  }
});

test('跟随距离：各房间散步后停下，距离在 2.2–4.2', () => {
  for (const room of ROOMS) {
    const E = makeEnv();
    const w = WALKS[room];
    goRoom(E, room, ...w.start);
    run(E, 2);
    for (const [x, z] of w.path) {
      run(E, 6, { x, z }, room, () => {
        const d = E.c.debug();
        assert.ok(hostOk(E, room, d.x, d.z) || d.perch > 0, `${room} 团子站在墙里/家具里 ${d.x},${d.z}`);
        if (room === '大厅') assert.ok(d.z <= 15.1);
      });
      const trail = [];
      run(E, 3, null, null, i => { if (i % 6 === 0) { const d = E.c.debug(); trail.push(`${d.mode}${d.entering ? '*' : ''}@${d.x.toFixed(2)},${d.z.toFixed(2)}/${dist(E).toFixed(2)}`); } });
      const dd = dist(E);
      assert.ok(dd >= 2.2 && dd <= 4.2, `${room} → (${x},${z}) 停下后距离 ${dd.toFixed(2)}；kid ${E.env.kid.x.toFixed(2)},${E.env.kid.z.toFixed(2)}；${trail.join(' ')}`);
    }
  }
});

test('久站不动：团子去各房间的窝点上演小剧场', () => {
  const shows = { 游戏室: 'purr', 音乐室: 'music', 日记室: 'sleep', 花园: 'ladybug', 大厅: 'roll' };
  for (const room of ROOMS) {
    const E = makeEnv();
    const sp = E.c.debug().spots[room];
    // 小主人站在窝点「前方偏侧」，不让窝点落在镜头带里
    let kx = null, kz = null;
    for (const [ox, oz] of [[2.6, 1.5], [-2.6, 1.5], [2.6, -1.5], [-2.6, -1.5], [3, 0], [-3, 0], [0, -3]]) {
      const x = sp.ax + ox, z = sp.az + oz;
      if (hostOk(E, room, x, z) && !(Math.abs(sp.ax - x) < 1.1 && sp.az > z + 0.4 && sp.az < z + 4.5) && (room !== '大厅' || z < 15)) { kx = x; kz = z; break; }
    }
    assert.ok(kx !== null, room + ' 找不到站位');
    goRoom(E, room, kx, kz);
    run(E, 14);
    const d = E.c.debug();
    assert.equal(d.mode, 'nest', room + ' 应窝着，实际 ' + d.mode);
    assert.equal(d.perch, 1);
    assert.ok(Math.abs(d.x - sp.x) < 1e-6 && Math.abs(d.z - sp.z) < 1e-6 && Math.abs(d.y - sp.y) < 1e-6, room + ' 位置');
    assert.ok(E.calls.length > 0 && E.calls.length < 55);
    if (room === '日记室') assert.ok(E.calls.some(c => c.color.join() === rgb('#cfe4ff').join()), '日记室 ZZZ');
    // 小主人走开：团子跳下来跟上
    // 走到离窝点最远的那一站（跟随上限放宽到 4.2 m，近处走动团子不必起身）
    const w = WALKS[room];
    const [fx, fz] = [...w.path].sort((p, q) => Math.hypot(q[0] - sp.x, q[1] - sp.z) - Math.hypot(p[0] - sp.x, p[1] - sp.z))[0];
    run(E, 6, { x: fx, z: fz }, room);
    run(E, 1.2);
    const after = E.c.debug();
    assert.notEqual(after.mode, 'nest');
    assert.ok(dist(E) >= 2.2 && dist(E) <= 4.2, room + ' 跳下后重新跟随 ' + dist(E));
    void shows;
  }
});

test('大厅南端 z ≥ 15.5 禁区：小主人在楼梯区徘徊，团子不越线', () => {
  const E = makeEnv();
  goRoom(E, '大厅', 0, 15, '花园');               // travel() 回大厅时就是 (0,15)
  let maxZ = -Infinity;
  const watch = () => { const d = E.c.debug(); if (d.visible) maxZ = Math.max(maxZ, d.z + 0.35); };
  run(E, 2, null, null, watch);
  for (const [x, z] of [[0, 20], [-5, 19], [5, 17], [0, 16], [3, 20.3]]) {
    run(E, 5, { x, z }, '大厅', watch);
    run(E, 5, null, null, watch);              // 还会久站：窝点也不能在南端
  }
  assert.ok(maxZ < 15.5, '团子身体到了 z=' + maxZ);
  assert.ok(E.c.debug().hallSouthLimit === 15.5);
});

test('第三人称：团子不挡在镜头与小主人之间', () => {
  for (const room of ['大厅', '游戏室', '音乐室', '花园']) {
    const E = makeEnv();
    const w = WALKS[room];
    goRoom(E, room, ...w.start);
    run(E, 2);
    let banded = 0, total = 0;
    for (const [x, z] of w.path) {
      run(E, 5, { x, z }, room, () => { const d = E.c.debug(); total++; if (inBand(E, d.x, d.z)) banded++; });
      run(E, 1.5);
      const d = E.c.debug();
      assert.ok(!inBand(E, d.x, d.z), `${room} 停下后仍挡镜头 (${d.x.toFixed(2)},${d.z.toFixed(2)})`);
    }
    assert.ok(banded / total < 0.12, `${room} 挡镜头比例 ${(banded / total).toFixed(2)}`);
  }
  // 把小主人突然放到团子正前方，使团子刚好落在镜头带里：1s 内让开
  const E = makeEnv();
  goRoom(E, '游戏室', 0, 2);
  run(E, 3);
  const d = E.c.debug();
  Object.assign(E.env.kid, { x: d.x, z: d.z - 2 });
  assert.ok(inBand(E, d.x, d.z));
  run(E, 1);
  const e = E.c.debug();
  assert.ok(!inBand(E, e.x, e.z), '1s 内应让开镜头');
  // 第一人称：不避镜头带，但不贴脸
  const F = makeEnv();
  F.env.firstPerson = true;
  goRoom(F, '大厅', 0, 2);
  run(F, 3);
  const f = F.c.debug();
  Object.assign(F.env.kid, { x: f.x + 0.3, z: f.z });
  run(F, 1);
  assert.ok(dist(F) >= 1.8, '第一人称不贴脸 ' + dist(F));
});

// ------------------------------------------------------------------ 抚摸
test('tryPet：靠近才能摸，冒爱心，惰性 AudioContext 呼噜', () => {
  const E = makeEnv();
  goRoom(E, '游戏室', 0, 2);
  assert.equal(E.c.tryPet(), false, '进门前不能摸');
  run(E, 3);
  assert.equal(E.audios.length, 0, '没摸之前不创建 AudioContext');
  Object.assign(E.env.kid, { x: E.c.debug().x + 8, z: E.c.debug().z });
  if (!hostOk(E, '游戏室', E.env.kid.x, E.env.kid.z)) E.env.kid.x -= 16;
  assert.equal(E.c.near(), false);
  assert.equal(E.c.tryPet(), false, '太远不能摸');
  assert.equal(E.audios.length, 0);
  run(E, 4);
  assert.equal(E.c.tryPet(), false, '跟随距离上摸不到');
  approach(E);
  assert.ok(E.c.near());
  const face = E.env.kid.face;
  E.env.kid.face = face + Math.PI;
  assert.equal(E.c.tryPet(), false, '背对着摸不到');
  E.env.kid.face = face;
  assert.equal(E.c.tryPet(), true);
  let d = E.c.debug();
  assert.equal(d.hearts, 3);
  assert.equal(d.petting, true);
  assert.equal(d.audioCreated, true);
  assert.equal(E.audios.length, 1);
  assert.ok(E.audios[0].made >= 2 && E.audios[0].resumed === 1);
  assert.equal(E.appended.length, 1);
  assert.equal(E.appended[0].className, 'tuanzi-toast');
  assert.ok(E.appended[0].classList.contains('tuanzi-toast--show'));
  assert.equal(E.appended[0].attrs['aria-live'], 'polite');
  // 爱心画出来（glow 的 #ff6fa5）
  run(E, 0.5);
  assert.ok(E.calls.some(c => c.color.join() === rgb('#ff6fa5').join() && c.glow > 0));
  assert.ok(E.calls.length < 55);
  // 再摸：复用同一个 AudioContext，爱心最多 4 个
  run(E, 1);
  approach(E);
  assert.equal(E.c.tryPet(), true);
  assert.equal(E.audios.length, 1);
  assert.ok(E.c.debug().hearts <= 4);
  run(E, 3);
  d = E.c.debug();
  assert.equal(d.hearts, 0, '爱心会消失');
  assert.equal(d.petting, false);
  // 没有 AudioContext 的环境也能摸
  const N = makeEnv({ noAudio: true });
  goRoom(N, '大厅', 0, 2);
  run(N, 4);
  approach(N);
  assert.equal(N.c.tryPet(), true);
  assert.equal(N.c.debug().audioCreated, false);
});

test('hit：点到团子身上（含身后地面）才算', () => {
  for (const fp of [false, true]) {
    const E = makeEnv();
    E.env.firstPerson = fp;
    goRoom(E, '音乐室', 0, 3);
    run(E, 4);
    const d = E.c.debug();
    assert.equal(E.c.hit(null), false);
    assert.equal(E.c.hit({ x: d.x + 3, z: d.z + 3 }), false, '点空地不算');
    assert.equal(E.audios.length, 0);
    // 镜头射线穿过团子头顶后落在团子身后
    const k = E.env.kid, cz = fp ? k.z : k.z + 9;
    const ux = d.x - k.x, uz = d.z - cz, D = Math.hypot(ux, uz);
    assert.equal(E.c.hit({ x: d.x + ux / D * 0.3, z: d.z + uz / D * 0.3 }), true, '点身后一点点也算 fp=' + fp);
    assert.equal(E.c.debug().hearts, 3);
    assert.equal(E.audios.length, 1);
  }
});

// ------------------------------------------------------------------ 音乐室
test('音乐室 onNote：随音符摇尾、竖耳、冒音符；钢琴面板打开时同样反应', () => {
  const E = makeEnv();
  goRoom(E, '音乐室', 0, 2);
  run(E, 3);
  const noteColor = rgb('#ffd86b').join();
  assert.ok(!E.calls.some(c => c.color.join() === noteColor));
  // 打开钢琴面板（home.js piano() 的状态）
  E.desk.open = true; E.classes.add('instrument');
  const before = E.c.debug();
  assert.equal(before.pianoPanel, true);
  assert.equal(E.c.onNote(), true);
  frame(E);
  let d = E.c.debug();
  assert.equal(d.noteReacting, true);
  assert.ok(E.calls.some(c => c.color.join() === noteColor && c.glow > 0), '面板打开时也冒音符');
  assert.ok(E.calls.length < 55);
  const sig1 = JSON.stringify(E.calls.map(c => c.c));
  frame(E, 0.05);
  const sig2 = JSON.stringify(E.calls.map(c => c.c));
  assert.notEqual(sig1, sig2, '尾巴/耳朵随节拍动');
  assert.equal(d.x, before.x); assert.equal(d.z, before.z);   // 面板开着不乱跑
  run(E, 0.6);
  d = E.c.debug();
  assert.equal(d.x, before.x); assert.equal(d.z, before.z);
  run(E, 0.5);
  assert.equal(E.c.debug().noteReacting, false, '反应约 0.9s 后结束');
  assert.equal(E.c.debug().notes, 1);
  // 面板开着不能摸（避免和琴键抢输入）
  assert.equal(E.c.tryPet(), false);
  E.desk.open = false; E.classes.delete('instrument');
  // 其他房间、暂停时不反应
  const O = makeEnv();
  goRoom(O, '日记室', 0, 2);
  run(O, 2);
  assert.equal(O.c.onNote(), false);
  E.env.playing = true;
  assert.equal(E.c.onNote(), false);
});

// ------------------------------------------------------------------ 无障碍、预算、隐藏
test('reduced-motion：静态姿势，单颗爱心，画面逐帧不变', () => {
  const E = makeEnv({ reduced: true });
  assert.equal(E.c.reducedMotion, true);
  goRoom(E, '大厅', 0, 2);
  run(E, 3);
  // 小主人原地「按着方向键顶墙」：idle 不累计，团子保持跟随姿势；先等转身收敛
  const hold = s => { for (let i = 0; i < s * 60; i++) { E.env.kid.moving = true; E.calls.length = 0; E.c.tick(1 / 60); E.c.draw(); } };
  hold(6);
  assert.equal(E.c.debug().mode, 'follow');
  const a = JSON.stringify(E.calls.map(c => [...c.model].map(v => v.toFixed(4))));
  hold(0.77);
  const b = JSON.stringify(E.calls.map(c => [...c.model].map(v => v.toFixed(4))));
  assert.equal(a, b, '静止时逐帧完全相同（无呼吸/摇尾/眨眼）');
  approach(E);
  assert.equal(E.c.tryPet(), true);
  assert.equal(E.c.debug().hearts, 1);
  run(E, 0.3);
  const h1 = JSON.stringify(E.calls.map(c => [...c.model]));
  run(E, 0.4);
  const h2 = JSON.stringify(E.calls.map(c => [...c.model]));
  assert.equal(h1, h2, '爱心不飘动');
  // 窝点小剧场也静态（大厅打滚 → 不滚）
  const R = makeEnv({ reduced: true });
  goRoom(R, '大厅', 4, -8.5);
  run(R, 14);
  assert.equal(R.c.debug().mode, 'nest');
  frame(R);
  const r1 = JSON.stringify(R.calls.map(c => [...c.model]));
  run(R, 1.3);
  assert.equal(JSON.stringify(R.calls.map(c => [...c.model])), r1);
  // 音符反应也静态
  const M = makeEnv({ reduced: true });
  goRoom(M, '音乐室', 0, 2);
  run(M, 3);
  M.c.onNote(); frame(M);
  const m1 = JSON.stringify(M.calls.map(c => [...c.model]));
  frame(M, 0.1);
  assert.equal(JSON.stringify(M.calls.map(c => [...c.model])), m1);
});

test('单帧绘制数 < 55（各房间、行走、抚摸、音符、ZZZ 全叠加）', () => {
  let worst = 0;
  for (const room of ROOMS) {
    for (const reduced of [false, true]) {
      const E = makeEnv({ reduced });
      const w = WALKS[room];
      goRoom(E, room, ...w.start);
      const check = () => {
        worst = Math.max(worst, E.calls.length);
        const d = E.c.debug();
        assert.ok(d.catDraws <= 38, 'cat ' + d.catDraws);
        assert.equal(d.drawCount, E.calls.length);
        for (const c of E.calls) { assert.equal(c.m, CUBE); assert.ok(c.color.every(Number.isFinite)); assert.ok([...c.model].every(Number.isFinite)); }
      };
      run(E, 4, { x: w.path[0][0], z: w.path[0][1] }, room, check);
      run(E, 14, null, null, () => {
        check();
        if (E.c.near()) { E.c.tryPet(); }
        if (room === '音乐室') E.c.onNote();
      });
    }
  }
  assert.ok(worst > 20 && worst < 55, 'worst ' + worst);
  console.log('    （最坏单帧 ' + worst + ' 次 draw）');
});

test('inRoom()（看相册）时隐藏、不动、不能摸；退出后恢复', () => {
  const E = makeEnv();
  goRoom(E, '照片厅', WALL + 5, 2);
  run(E, 3);
  const before = E.c.debug();
  assert.ok(E.calls.length > 0);
  E.env.place = 0;
  run(E, 2, { x: WALL + 10, z: 0 }, '照片厅');
  assert.equal(E.calls.length, 0, '相册里不画团子');
  assert.equal(E.c.draw(), 0);
  assert.equal(E.c.tryPet(), false);
  assert.equal(E.c.hit({ x: before.x, z: before.z }), false);
  assert.equal(E.c.onNote(), false);
  const mid = E.c.debug();
  assert.equal(mid.x, before.x); assert.equal(mid.z, before.z);
  E.env.place = -1;
  run(E, 2.5);
  assert.ok(E.calls.length > 0);
  const back = E.c.debug();
  assert.ok(dist(E) >= 2.2 && dist(E) <= 4.2, `退出相册后距离 ${dist(E).toFixed(2)} mode=${back.mode} at ${back.x.toFixed(2)},${back.z.toFixed(2)} kid ${E.env.kid.x.toFixed(2)},${E.env.kid.z.toFixed(2)}`);
});

test('菜单 / 小游戏 / 切房 / 大图时暂停，scene 为空时按 x 判断游戏室与照片厅', () => {
  const E = makeEnv();
  goRoom(E, '游戏室', 0, 2);
  run(E, 3);
  for (const flag of ['menuOpen', 'playing', 'switching']) {
    const d0 = E.c.debug();
    E.env[flag] = true;
    run(E, 1, { x: 8, z: 3 }, '游戏室');
    const d1 = E.c.debug();
    assert.equal(d1.x, d0.x, flag); assert.equal(d1.z, d0.z, flag);
    assert.equal(E.c.tryPet(), false);
    E.env[flag] = false;
    Object.assign(E.env.kid, { x: 0, z: 2 });
    run(E, 3);
  }
  // 走进照片厅（scene 仍是 ''）：自动换房、从西墙门口跑入
  E.env.scene = '';
  Object.assign(E.env.kid, { x: WALL + 2, z: 0 });
  run(E, 0.2);
  assert.equal(E.c.debug().room, '照片厅');
  run(E, 4);
  const d = E.c.debug();
  assert.ok(d.x > WALL && hostOk(E, '照片厅', d.x, d.z));
  // 非法 dt 不会产生 NaN
  E.c.tick(NaN); E.c.tick(-1); E.c.tick(1e9);
  const e = E.c.debug();
  assert.ok(Number.isFinite(e.x) && Number.isFinite(e.z));
});

test('shared Tuanzi: the guest follows the host cat and takes its own back on release', () => {
  const host = makeEnv(), guest = makeEnv();
  for (const E of [host, guest]) { goRoom(E, '大厅', 0, 2); run(E, 3); }
  const s = host.c.exportState();
  assert.deepEqual(Object.keys(s).sort(), ['face', 'petting', 'room', 'x', 'y', 'z']);
  assert.equal(s.room, '大厅');
  const there = { ...s, x: s.x + 1.5, z: s.z - 1, petting: true };
  guest.c.applyRemoteState(there);
  run(guest, 2);
  let d = guest.c.debug();
  assert.ok(Math.hypot(d.x - there.x, d.z - there.z) < 0.05, `guest cat at ${d.x},${d.z}`);
  assert.equal(guest.c.exportState().petting, true);
  guest.c.applyRemoteState({ ...there, room: '花园', x: 3 });
  assert.equal(guest.c.debug().room, '大厅', 'a host elsewhere leaves this room to its own cat');
  guest.c.applyRemoteState(null);
  Object.assign(guest.env.kid, { x: -3, z: -10 });
  run(guest, 8);
  d = guest.c.debug();
  assert.ok(Math.hypot(d.x - there.x, d.z - there.z) > 1, 'local AI walks again');
});

console.log(`companion-test: ${passed} passed`);
