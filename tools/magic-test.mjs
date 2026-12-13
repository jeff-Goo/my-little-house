// 内存模拟测试：只读 arcade/magic.js 与 arcade/magic.css，只用 Node 内置 assert / fs / vm。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const SRC = fs.readFileSync(new URL('../arcade/magic.js', import.meta.url), 'utf8');
const CSS = fs.readFileSync(new URL('../arcade/magic.css', import.meta.url), 'utf8');
let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log('  ✓ ' + name); };

// ------------------------------------------------------------------ 迷你 DOM
class El {
  constructor(tag, doc) {
    this.tagName = tag.toUpperCase(); this.doc = doc; this.children = []; this.parentNode = null;
    this.attrs = {}; this.listeners = {}; this._text = ''; this.className = ''; this.hidden = false;
    this.disabled = false; this.type = ''; this.tabIndex = 0;
    const props = {};
    this.style = { props, setProperty(k, v) { props[k] = String(v); } };
    const self = this;
    this.classList = {
      add: (...c) => { const s = self.cls(); c.forEach(x => s.add(x)); self.className = [...s].join(' '); },
      remove: (...c) => { const s = self.cls(); c.forEach(x => s.delete(x)); self.className = [...s].join(' '); },
      contains: c => self.cls().has(c),
    };
  }
  cls() { return new Set(String(this.className).split(/\s+/).filter(Boolean)); }
  set textContent(v) { this._text = String(v); this.children = []; }
  get textContent() { return this._text + this.children.map(c => c.textContent).join(''); }
  appendChild(c) { c.parentNode = this; this.children.push(c); return c; }
  replaceChildren(...c) { this.children = []; this._text = ''; c.forEach(x => this.appendChild(x)); }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  addEventListener(t, fn, o) {
    const list = this.listeners[t] ||= [];
    if (!list.some(l => l.fn === fn)) list.push({ fn, once: !!(o && o.once) });
  }
  dispatch(t, ev = {}) {
    let stopped = false;
    ev.type = t; ev.target = this;
    ev.stopPropagation = () => { stopped = true; };
    ev.preventDefault = () => { ev.defaultPrevented = true; };
    for (let node = this; node && !stopped; node = node.parentNode) {
      for (const l of [...(node.listeners[t] || [])]) l.fn.call(node, ev);
    }
    if (!stopped) this.doc.reachedWindow.push(t + ':' + (ev.key || ''));
    return ev;
  }
  click() { if (!this.disabled) this.dispatch('click'); }
  focus() { this.doc.activeElement = this; }
  get offsetWidth() { return 10; }
  all(pred, out = []) { for (const c of this.children) { if (pred(c)) out.push(c); c.all(pred, out); } return out; }
  by(c) { return this.all(e => e.cls().has(c)); }
  one(c) { const r = this.by(c); assert.ok(r.length, 'missing .' + c); return r[0]; }
}

function makeEnv(opts = {}) {
  const doc = { activeElement: null, reachedWindow: [], createElement: t => new El(t, doc) };
  const desk = new El('dialog', doc);
  desk.open = false;
  desk.showModal = () => { desk.open = true; };
  desk.close = () => { if (desk.open) { desk.open = false; desk.dispatch('close'); } };
  const boxes = [], signs = [], paints = [], saves = [], arcs = [];
  const ctx2d = new Proxy({}, {
    get: (t, k) => k in t ? t[k] : (k === 'createLinearGradient' || k === 'createRadialGradient'
      ? () => ({ addColorStop() {} }) : k === 'arc' ? (...a) => arcs.push(a) : () => {}),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  const env = {
    document: doc, desk, console, Math, Number, Array, Object, String, isFinite,
    world: { id: 7, flowers: opts.flowers ?? 3, rug: '#974433' },
    clock: 10, firstPerson: false, kid: { x: 0, z: 0 }, scene: '花园',
    colors: ['#a44b32', '#327275', '#91633f', '#704e71', '#3a587c', '#b36a31', '#56713d'],
    rooms: ['游戏室', '照片厅', '回忆馆', '日记室', '编程室', '音乐室', '花园'],
    panels: ['p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6'],
    wings: [{ side: -1, row: -10 }, { side: -1, row: 8 }, { side: 1, row: -3 }, { side: 1, row: 12 }, { side: 0, row: -23 }],
    currentArea: () => ({ x: 0, z: 0 }),
    box: (...a) => boxes.push(a),
    sign: (...a) => signs.push(a),
    paint: (w, h, fn) => { fn(ctx2d, w, h); paints.push([w, h]); return { tex: paints.length }; },
    changeWorld: ch => { saves.push(ch); env.world = { ...env.world, ...ch }; return true; },
  };
  vm.createContext(env);
  vm.runInContext(SRC + '\n;globalThis.__hm = houseMagic;', env, { filename: 'magic.js' });
  return { env, hm: env.__hm, boxes, signs, paints, saves, arcs, desk, doc };
}
const frame = (E, fn) => { E.boxes.length = 0; E.signs.length = 0; fn(); return E.boxes.slice(); };
const HEX = /^#[0-9a-f]{6}$/i;

console.log('magic-test');

// ------------------------------------------------------------------ 静态安全检查
test('源码无存储/网络/动态执行/全局按键', () => {
  assert.match(SRC, /^'use strict';/);
  assert.match(SRC, /\nconst houseMagic = /);
  for (const bad of [/localStorage/, /sessionStorage/, /indexedDB/, /\bfetch\s*\(/, /XMLHttpRequest/, /WebSocket/,
    /\beval\s*\(/, /\bFunction\s*\(/, /\bimport\s*\(/, /innerHTML/, /outerHTML/, /document\.cookie/,
    /setInterval/, /setTimeout/, /https?:/, /\bwindow\./, /document\.addEventListener/, /\bAudio\b/, /navigator\./]) {
    assert.doesNotMatch(SRC, bad, 'forbidden: ' + bad);
  }
});
test('CSS 全部限定在 #desk .hm-*，无外部资源', () => {
  const body = CSS.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(body, /url\(|@import|https?:/);
  // 拆出所有选择器（跳过 @keyframes 内部）
  const noKf = body.replace(/@keyframes[^{]+\{(?:[^{}]*\{[^{}]*\})*\s*\}/g, '');
  const sels = [];
  const re = /([^{}]+)\{[^{}]*\}/g;
  for (let m; (m = re.exec(noKf));) {
    const s = m[1].replace(/@media[^{]*\{/g, '').trim();
    if (s) sels.push(...s.split(',').map(x => x.trim()));
  }
  assert.ok(sels.length > 40);
  for (const s of sels) assert.ok(s.startsWith('#desk .hm-'), 'unscoped selector: ' + s);
  assert.match(body, /prefers-reduced-motion/);
  assert.match(body, /max-width:420px/);
  assert.match(body, /max-height:520px/);
});

// ------------------------------------------------------------------ 规则逻辑
test('邻格与生成：一定可解、不会一开局就赢', () => {
  const { hm } = makeEnv();
  const L = hm.logic;
  assert.deepEqual([...L.neighbors(3, 0)].sort(), [0, 1, 3]);
  assert.deepEqual([...L.neighbors(3, 4)].sort(), [1, 3, 4, 5, 7]);
  let s = 42; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let level = 0; level < 3; level++) for (let k = 0; k < 150; k++) {
    const g = L.newGame(level, rnd), N = g.n * g.n;
    assert.equal(g.n, L.LEVELS[level].n);
    assert.equal(g.cells.length, N);
    assert.ok(L.blooms(g) < N, 'starts unsolved');
    assert.equal(g.left.reduce((a, b) => a + b, 0), g.par);
    let guard = 0;
    while (!g.won) { const i = L.hint(g); assert.ok(i >= 0); L.press(g, i); assert.ok(++guard <= g.par); }
    assert.equal(L.blooms(g), N);
    assert.ok(g.moves <= g.par);
    assert.equal(L.press(g, 0), null, 'no presses after win');
    assert.equal(L.hint(g), -1);
  }
});
test('撤销 / 重来 / 四阶循环', () => {
  const { hm } = makeEnv();
  const L = hm.logic;
  const g = L.newGame(1, () => .3);
  const start = g.cells.slice();
  L.press(g, 5); L.press(g, 5); L.press(g, 5); L.press(g, 5);
  assert.deepEqual(g.cells, start, '同一格 4 次回到原样');
  L.press(g, 0);
  assert.notDeepEqual(g.cells, start);
  L.undo(g);
  assert.equal(g.moves, 4);
  L.reset(g);
  assert.deepEqual(g.cells, start); assert.equal(g.moves, 0); assert.equal(g.history.length, 0);
  assert.equal(L.undo(g), null);
});

// ------------------------------------------------------------------ 3D 花园
test('花园各时段可绘制：颜色合法、数值有限、开销有限', () => {
  for (const hour of [0, 3, 6, 7, 12, 16, 17, 18, 19, 23]) for (const scene of ['花园', '大厅']) {
    const E = makeEnv({ flowers: 24 }); E.env.scene = scene;
    for (const t of [0, 3.3, 47.9, 1234.5]) {
      E.env.clock = t;
      const b = frame(E, () => E.hm.garden(hour));
      assert.ok(b.length > 150, 'rich scene');
      assert.ok(b.length < (scene === '花园' ? 480 : 360), 'budget ' + b.length);
      for (const a of b) {
        assert.ok(a.slice(0, 6).every(Number.isFinite), 'finite ' + a);
        assert.match(a[6], HEX);
        assert.ok(a[7] === undefined || (a[7] >= 0 && a[7] <= 1));
      }
      assert.equal(E.signs.filter(s => s[4] === 24 && s[5] === 5.4).length, 1, 'mural');
      assert.equal(E.signs.filter(s => s[0] === 'p6').length, 1, 'garden label');
    }
  }
});
test('背景纹理惰性缓存：每个时段只 paint 一次', () => {
  const E = makeEnv();
  for (let f = 0; f < 200; f++) { E.env.clock = f / 60; E.hm.garden(12); }
  assert.equal(E.paints.length, 1);
  for (let f = 0; f < 50; f++) { E.hm.garden(22); E.hm.garden(18); E.hm.garden(13); }
  assert.equal(E.paints.length, 3);
  assert.deepEqual(E.paints[0], [1024, 256]);
});
test('花园几何：在边界内、南门与中路通畅', () => {
  const E = makeEnv({ flowers: 24 });
  for (const t of [0, 5, 17.2, 99]) {
    E.env.clock = t;
    for (const a of frame(E, () => E.hm.garden(12))) {
      const [x, y, z, w, h, d] = a;
      assert.ok(Math.abs(x) + w / 2 <= 12.01, 'x ' + a);
      assert.ok(z - d / 2 >= -6.01 && z + d / 2 <= 6.01, 'z ' + a);
      if (z + d / 2 < -5.1) assert.ok(z === -5.3 || y + h / 2 <= .01, '北墙后不放东西 ' + a);
      assert.ok(y + h / 2 <= 5.45, 'top ' + a);
      const top = y + h / 2, tiny = w < .31 && h < .31 && d < .31;
      if (Math.abs(x) - w / 2 < 1.9 && z + d / 2 > 3.8) assert.ok(top <= .12, 'south door blocked ' + a);
      if (!tiny && Math.abs(x) - w / 2 < 1.2 && z - d / 2 > -1.3) assert.ok(top <= .12, 'center path blocked ' + a);
    }
  }
});
test('原有花朵：数量与位置不变（最多 24）', () => {
  for (const n of [0, 1, 5, 8, 23, 24, 30]) {
    const E = makeEnv({ flowers: n });
    const heads = frame(E, () => E.hm.garden(12)).filter(a => a[6] === '#ffd54a' && a[3] === .11 && a[5] === .06);
    assert.equal(heads.length, Math.min(24, n));
    heads.forEach((a, k) => {
      assert.ok(Math.abs(a[0] - (k % 8 - 3.5) * .4) < 1e-9);
      assert.ok(Math.abs(a[2] - .045 - (-3.3 + Math.floor(k / 8) * .45)) < 1e-9);
    });
  }
});
test('不在花园时简化（无蝴蝶/云/萤火）', () => {
  const E = makeEnv({ flowers: 10 });
  E.env.scene = '大厅';
  const far = frame(E, () => E.hm.garden(12)).length;
  E.env.scene = '花园';
  const near = frame(E, () => E.hm.garden(12)).length;
  assert.ok(far < near - 40, far + ' vs ' + near);
});

test('第 2 批：太阳/月亮画在拱门与树之间 x≈[3.7,4.9]，不在花园牌后', () => {
  const W = 1024, H = 256, toX = px => px / W * 24 - 12, toY = py => 5.4 * (1 - py / H);
  for (const hour of [12, 18, 22]) {
    const E = makeEnv();
    E.hm.garden(hour);
    // 日月是 19–26px 的实心圆；云朵/热气球/装饰圆都更小，光晕用 fillRect 不经过 arc
    const big = E.arcs.filter(a => a[2] >= 19 && a[2] <= 26 && a[3] === 0);
    assert.ok(big.length >= 1, 'celestial disc ' + hour);
    for (const [x, y, r] of big) {
      assert.ok(toX(x - r) >= 3.7 && toX(x + r) <= 4.9, 'x ' + toX(x - r) + '..' + toX(x + r));
      assert.ok(toY(y) > 3 && toY(y) < 5, 'y ' + toY(y));
    }
  }
  // 白天的彩虹和热气球在左侧空隙（城堡上方），不在花园牌 x[-1.4,1.4] 后面
  const E = makeEnv(); E.hm.garden(12);
  const rainbow = E.arcs.filter(a => a[2] >= 160);
  assert.equal(rainbow.length, 6);
  for (const a of rainbow) assert.ok(Math.abs(toX(a[0]) + 4) < .01);
  const balloon = E.arcs.filter(a => a[2] === 13);
  assert.equal(balloon.length, 1);
  assert.ok(Math.abs(toX(balloon[0][0])) > 2.6 && Math.abs(toX(balloon[0][0])) < 3.5);
});
test('第 2 批：草地两侧前景小景——左右呼应、低矮、会动、不在花园时不画', () => {
  const inNook = (a, s) => Math.sign(a[0]) === s && Math.abs(a[0]) > 3.2 && Math.abs(a[0]) < 5.6 && a[2] > 1.8 && a[2] < 3.5;
  for (const hour of [12, 22]) {
    const E = makeEnv({ flowers: 24 });
    E.env.clock = 3;
    const b0 = frame(E, () => E.hm.garden(hour));
    const L = b0.filter(a => inNook(a, -1)), R = b0.filter(a => inNook(a, 1));
    assert.ok(L.length >= 18 && R.length >= 18, L.length + '/' + R.length);
    assert.ok(Math.abs(L.length - R.length) <= 3, '两侧呼应');
    for (const a of [...L, ...R]) assert.ok(a[1] + a[4] / 2 <= .6, '低矮 ' + a);
    if (hour === 22) assert.ok(L.some(a => a[7] === 1) && R.some(a => a[7] === 1), '夜里铃兰微光');
    E.env.clock = 9;
    const b1 = frame(E, () => E.hm.garden(hour));
    if (hour === 12) {
      const red = bs => bs.find(a => a[6] === '#e0453a'), shell = bs => bs.find(a => a[6] === '#c98a4a');
      assert.notDeepEqual(red(b0).slice(0, 3), red(b1).slice(0, 3), '瓢虫在爬');
      assert.notDeepEqual(shell(b0).slice(0, 3), shell(b1).slice(0, 3), '蜗牛在走');
    }
    E.env.scene = '大厅';
    assert.equal(frame(E, () => E.hm.garden(hour)).filter(a => inNook(a, -1) || inNook(a, 1)).length, 0);
  }
});
test('第 2 批：不在花园时只画轮廓，细节全部省掉', () => {
  const E = makeEnv({ flowers: 24 });
  E.env.scene = '大厅';
  const far = frame(E, () => E.hm.garden(22));
  E.env.scene = '花园';
  const near = frame(E, () => E.hm.garden(22));
  assert.ok(far.length < near.length * .75, far.length + ' vs ' + near.length);
  assert.ok(far.filter(a => a[7] === 1).length <= 1, '远处只留花台旁的露珠灯，不画萤火/星果/铃兰');
  assert.equal(far.filter(a => a[0] < -6 && a[2] > -4 && a[2] < -.5 && a[1] > .1 && a[1] < .2).length, 0, '池塘细节省掉');
  assert.ok(far.some(a => a[6] === '#b23a3e'), '蘑菇屋轮廓仍在');
});

// ------------------------------------------------------------------ 大厅点缀
test('大厅点缀：开销小、不挡路、不进门洞', () => {
  for (const hour of [2, 12, 18]) for (const scene of ['大厅', '花园']) {
    const E = makeEnv(); E.env.scene = scene;
    const b = frame(E, () => E.hm.hall(hour));
    assert.ok(b.length > 40 && b.length <= 110, 'count ' + b.length);
    for (const a of b) {
      const [x, y, z, w, h, d] = a;
      assert.match(a[6], HEX);
      assert.ok(Math.abs(x) + w / 2 <= 6.8, 'inside walls ' + a);
      assert.ok(z >= -23 && z <= 21);
      if (Math.abs(x) < 4.4) assert.ok(y + h / 2 <= .06 || y - h / 2 >= 2.8, 'walkway ' + a);
      if (Math.abs(x) > 6.5) {
        const side = Math.sign(x);
        for (const r of E.env.wings.filter(r => r.side === side)) assert.ok(Math.abs(z - r.row) >= 2.3, 'door gap ' + a);
      }
    }
  }
  const E = makeEnv(); E.env.scene = '大厅';
  E.env.kid = { x: 6.6, z: 0 };
  const near = frame(E, () => E.hm.hall(12));
  assert.equal(near.filter(a => a[0] > 6.5).length, 0, '贴墙第三人称时该侧花环不画');
  E.env.firstPerson = true;
  assert.ok(frame(E, () => E.hm.hall(12)).some(a => a[0] > 6.5));
});

// ------------------------------------------------------------------ 花台对话框
function openDesk(E) {
  E.desk.replaceChildren();
  E.desk.showModal();
  E.hm.open();
  return E.desk.one('hm-root');
}
test('原种花：按钮可用、只调 changeWorld、关闭对话框', () => {
  const E = makeEnv({ flowers: 3 });
  const root = openDesk(E);
  assert.match(root.one('hm-count').textContent, /花台 · 3 \/ 24/);
  const plant = root.one('hm-plant');
  assert.equal(plant.textContent, '种一朵花');
  plant.click();
  assert.equal(JSON.stringify(E.saves), '[{"flowers":4}]');
  assert.equal(E.desk.open, false);
  assert.equal(E.hm.debug().open, false, '关闭后清理');
  const F = makeEnv({ flowers: 24 });
  assert.equal(openDesk(F).by('hm-plant').length, 0, '满 24 不再显示');
  const G = makeEnv(); G.env.changeWorld = () => false;
  const r2 = openDesk(G); r2.one('hm-plant').click();
  assert.equal(G.desk.open, true, '保存失败时不关闭');
});
test('小游戏完整成功路径：提示→滴露珠→胜利→再来一片', () => {
  const E = makeEnv();
  const root = openDesk(E);
  const board = root.one('hm-board');
  const levels = root.by('hm-lv');
  assert.equal(levels.length, 3);
  assert.equal(levels[1].getAttribute('aria-pressed'), 'true');
  assert.equal(board.by('hm-cell').length, 16);
  assert.equal(board.style.props['--hm-n'], '4');
  assert.equal(root.one('hm-undo').disabled, true);
  // 先随便点一格再撤销
  board.by('hm-cell')[0].click();
  assert.equal(root.one('hm-undo').disabled, false);
  assert.ok(board.by('hm-grow').length >= 3);
  root.one('hm-undo').click();
  assert.equal(root.one('hm-undo').disabled, true);
  // 靠提示走完
  let guard = 0;
  while (root.one('hm-win').hidden) {
    root.one('hm-hintb').click();
    const lit = board.by('hm-hint');
    assert.equal(lit.length, 1);
    assert.equal(E.doc.activeElement, lit[0], '提示格获得焦点');
    E.doc.activeElement.click();
    assert.ok(++guard < 20);
  }
  assert.ok(board.cls().has('hm-won'));
  assert.ok(board.by('hm-cell').every(c => c.getAttribute('data-s') === '3'));
  assert.match(root.one('hm-win').textContent, /整片花圃都开花啦/);
  assert.match(root.one('hm-stars').textContent, /✿✿✿/);
  assert.equal(root.one('hm-fill').style.props['--hm-p'], '100%');
  assert.equal(E.doc.activeElement, root.one('hm-again'));
  assert.equal(E.hm.debug().wins, 1);
  root.one('hm-again').click();
  assert.equal(root.one('hm-win').hidden, true);
  assert.ok(!board.cls().has('hm-won'));
  assert.equal(E.doc.activeElement, board.by('hm-cell')[0]);
  // 关闭 → 花园里出现庆祝花瓣与露珠灯
  E.env.clock = 500;
  E.desk.close();
  assert.equal(E.hm.debug().cheerAt, 500);
  E.env.clock = 502;
  const glow = frame(E, () => E.hm.garden(12)).filter(a => a[7] === 1);
  assert.ok(glow.length >= 20, 'petal swirl + dew orb: ' + glow.length);
  E.env.clock = 520;
  const later = frame(E, () => E.hm.garden(12)).filter(a => a[7] === 1);
  assert.ok(later.length < glow.length && later.length >= 2, '庆祝结束后仍留露珠灯');
});
test('大小切换、更大的花圃、重来本局', () => {
  const E = makeEnv();
  const root = openDesk(E);
  root.by('hm-lv')[2].click();
  assert.equal(root.one('hm-board').by('hm-cell').length, 25);
  root.by('hm-lv')[0].click();
  const cells = root.one('hm-board').by('hm-cell');
  assert.equal(cells.length, 9);
  const before = cells.map(c => c.getAttribute('data-s')).join();
  cells[4].click(); cells[1].click();
  root.one('hm-reset').click();
  assert.equal(root.one('hm-board').by('hm-cell').map(c => c.getAttribute('data-s')).join(), before);
  assert.equal(root.one('hm-undo').disabled, true);
  E.desk.close();
  assert.equal(E.hm.debug().lastLevel, 0, '本次会话记住大小（内存）');
  const root2 = openDesk(E);
  assert.equal(root2.one('hm-board').by('hm-cell').length, 9);
  // 赢小花圃后出现「试试更大的」
  let g = 0;
  while (root2.one('hm-win').hidden) { root2.one('hm-hintb').click(); E.doc.activeElement.click(); assert.ok(++g < 10); }
  root2.one('hm-bigger').click();
  assert.equal(root2.one('hm-board').by('hm-cell').length, 16);
});
test('键盘：方向键移动焦点、按键不外泄、Esc 放行', () => {
  const E = makeEnv();
  const root = openDesk(E);
  const cells = root.one('hm-board').by('hm-cell');
  assert.equal(cells.filter(c => c.tabIndex === 0).length, 1, 'roving tabindex');
  cells[0].focus();
  cells[0].dispatch('keydown', { key: 'ArrowRight' });
  assert.equal(E.doc.activeElement, cells[1]);
  cells[1].dispatch('keydown', { key: 'ArrowDown' });
  assert.equal(E.doc.activeElement, cells[5]);
  cells[5].dispatch('keydown', { key: 'End' });
  assert.equal(E.doc.activeElement, cells[7]);
  cells[7].dispatch('keydown', { key: 'ArrowRight' });
  assert.equal(E.doc.activeElement, cells[7], '边界不越界');
  cells[7].dispatch('keydown', { key: 'Home' });
  assert.equal(E.doc.activeElement, cells[4]);
  assert.equal(cells[4].tabIndex, 0);
  cells[4].dispatch('keydown', { key: 'e' });
  cells[4].dispatch('keydown', { key: 'h' });
  assert.deepEqual(E.doc.reachedWindow, [], '面板内按键不传给小屋');
  cells[4].dispatch('keydown', { key: 'Escape' });
  assert.deepEqual(E.doc.reachedWindow, ['keydown:Escape']);
});
test('对话框关闭后按钮失效且无残留状态', () => {
  const E = makeEnv();
  const root = openDesk(E);
  const cell = root.one('hm-board').by('hm-cell')[0];
  E.desk.close();
  assert.equal(E.hm.debug().open, false);
  cell.click(); root.one('hm-hintb').click(); root.one('hm-undo').click();
  assert.equal(E.desk.listeners.close.length, 1);
  openDesk(E); E.desk.close(); openDesk(E);
  assert.equal(E.desk.listeners.close.length, 1, 'close 监听不重复');
});

test('第 2 批：棋盘后有「返回花园」，打开时不抢焦点、回到顶部，满花台仍能玩', () => {
  for (const flowers of [3, 24]) {
    const E = makeEnv({ flowers });
    E.desk.scrollTop = 480;
    const root = openDesk(E);
    assert.equal(E.desk.scrollTop, 0, '打开时回到顶部');
    assert.equal(E.doc.activeElement, null, '打开时不抢焦点');
    const game = root.one('hm-game'), kids = game.children.map(c => c.className);
    assert.ok(kids.indexOf('hm-foot') > kids.indexOf('hm-board'), '返回按钮在棋盘之后');
    assert.equal(kids[kids.length - 1], 'hm-foot', '在最底部');
    const back = root.one('hm-back');
    assert.match(back.textContent, /返回花园/);
    // 满花台：仍有完整棋盘，能玩到胜利
    assert.equal(root.one('hm-board').by('hm-cell').length, 16);
    if (flowers === 24) {
      let g = 0;
      while (root.one('hm-win').hidden) { root.one('hm-hintb').click(); E.doc.activeElement.click(); assert.ok(++g < 20); }
      assert.equal(E.saves.length, 0, '小游戏不写存档');
    }
    back.click();
    assert.equal(E.desk.open, false);
    assert.equal(E.hm.debug().open, false);
    if (flowers === 24) assert.equal(E.hm.debug().wins, 1);
  }
});

test('横屏两栏：右列宽度明确、左列可收缩，5×5 格子不被压扁、不水平溢出', () => {
  const body = CSS.replace(/\/\*[\s\S]*?\*\//g, '');
  const at = body.indexOf('@media (max-height:520px) and (min-width:560px)');
  assert.ok(at >= 0, '缺少横屏两栏规则');
  const block = body.slice(at, body.indexOf('@media', at + 10));
  const cols = block.match(/grid-template-columns:([^;}]+)/)[1].trim();
  assert.doesNotMatch(cols, /\bauto\b/, '右列不能用 auto（会和棋盘百分比宽循环依赖）');
  assert.match(cols, /^minmax\(0,\s*1fr\)\s+var\(--hm-bw\)$/);
  const bw = block.match(/--hm-bw:min\(([\d.]+)vh,\s*(\d+)px,\s*([\d.]+)%\)/);
  assert.ok(bw, '右列宽 = min(vh, px, %)，均为确定值');
  const boardRule = block.match(/\.hm-game > \.hm-board \{([^}]*)\}/)[1];
  assert.match(boardRule, /width:100%/); assert.match(boardRule, /grid-column:2/);
  assert.match(block, /\.hm-game > \* \{[^}]*min-width:0/, '左列子元素允许收缩');
  const pad = +boardRule.match(/padding:(\d+)px/)[1], gap = +boardRule.match(/gap:(\d+)px/)[1];
  const colGap = +block.match(/column-gap:(\d+)px/)[1];
  // 估算：对话框内容宽 ≈ 视口宽 − 60（保守）
  for (const [w, h] of [[780, 360], [568, 320], [844, 390], [560, 280], [932, 430]]) {
    const inner = w - 60;
    const col = Math.min(+bw[1] / 100 * h, +bw[2], +bw[3] / 100 * inner);
    const cell5 = (col - 2 * pad - 4 * gap) / 5;
    assert.ok(cell5 >= 24, `${w}×${h}: 5×5 格宽 ${cell5.toFixed(1)}px 太小`);
    assert.ok(inner - col - colGap >= 200, `${w}×${h}: 左列过窄`);
    assert.ok(col + colGap <= inner, `${w}×${h}: 水平溢出`);
  }
  // 竖屏/窄屏规则保留
  assert.match(body, /@media \(max-width:420px\)[^]*?\.hm-board \{ gap:4px; padding:6px/);
  assert.match(body, /width:min\(100%,320px\)/);
});

console.log(`全部通过：${passed} 项`);
