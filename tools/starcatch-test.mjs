// 团子接星星（arcade/starcatch.js / starcatch.css）离线测试：只用 Node 内置 assert / fs / vm。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = p => fs.readFileSync(new URL('../arcade/' + p, import.meta.url), 'utf8');
const SRC = read('starcatch.js');
const CSS = read('starcatch.css');

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log('  ✓ ' + name); };

// ------------------------------------------------------------------ 迷你 DOM
function makeDom() {
  const all = [];
  // 迷你 MutationObserver（只支持 childList）：像真实浏览器一样异步投递，测试里用 flushMutations() 模拟微任务。
  const mo = { live: [], queue: [] };
  const notify = node => {
    for (const o of mo.live) if (o.targets.includes(node) && !o.pending) { o.pending = true; mo.queue.push(o); }
  };
  class MutationObserver_ {
    constructor(cb) { this.cb = cb; this.targets = []; this.pending = false; }
    observe(t, opt) { assert.ok(opt && opt.childList); this.targets.push(t); if (!mo.live.includes(this)) mo.live.push(this); }
    disconnect() { this.targets = []; this.pending = false; mo.live = mo.live.filter(x => x !== this); }
  }
  const flushMutations = () => { for (const o of mo.queue.splice(0)) if (o.pending) { o.pending = false; o.cb([], o); } };
  class Node_ {
    constructor(tag) {
      this.tagName = String(tag).toUpperCase();
      this.children = []; this.parentNode = null; this.listeners = {};
      this.attrs = {}; this.style = {}; this.hidden = false; this.disabled = false;
      this._text = ''; this.className = ''; this.type = ''; this.tabIndex = 0;
      this.clientWidth = 320; this.clientHeight = 240; this.width = 300; this.height = 150;
      this.captures = new Set();
      all.push(this);
    }
    get classList() {
      const self = this;
      const list = () => self.className.split(/\s+/).filter(Boolean);
      return {
        add: c => { if (!list().includes(c)) self.className = [...list(), c].join(' '); },
        remove: c => { self.className = list().filter(x => x !== c).join(' '); },
        contains: c => list().includes(c),
        toggle: (c, on) => { const want = on === undefined ? !list().includes(c) : !!on; if (want) this.classList.add(c); else this.classList.remove(c); return want; },
      };
    }
    get textContent() { return this._text + this.children.map(c => c.textContent).join(''); }
    set textContent(v) { this._text = String(v); this.children = []; }
    appendChild(c) { c.parentNode = this; this.children.push(c); notify(this); return c; }
    replaceChildren(...cs) { for (const c of this.children) c.parentNode = null; this.children = []; this._text = ''; notify(this); cs.forEach(c => this.appendChild(c)); }
    get isConnected() { let n = this; while (n.parentNode) n = n.parentNode; return n === dom.document; }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }
    removeEventListener(t, f) { const a = this.listeners[t]; if (a) { const i = a.indexOf(f); if (i >= 0) a.splice(i, 1); } }
    dispatch(type, init = {}, bubbles = true) {
      const ev = { type, target: this, defaultPrevented: false, stopped: false, repeat: false, ...init };
      ev.stopPropagation = () => { ev.stopped = true; };
      ev.preventDefault = () => { ev.defaultPrevented = true; };
      let n = this;
      while (n) {
        for (const f of [...(n.listeners[type] || [])]) f.call(n, ev);
        if (ev.stopped || !bubbles) break;
        n = n.parentNode || (n === dom.document ? dom.window : null);
      }
      return ev;
    }
    setPointerCapture(id) { this.captures.add(id); }
    releasePointerCapture(id) { this.captures.delete(id); }
    getBoundingClientRect() { return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight }; }
    focus(opt) { dom.focused = this; dom.focusOpt = opt && JSON.parse(JSON.stringify(opt)); }   // 拷到本 realm 便于 deepEqual
    getContext() { return ctx2d; }
  }
  const noop = () => gradient;
  const gradient = { addColorStop() {} };
  const ctx2d = new Proxy({}, { get: (t, k) => (k in t ? t[k] : noop), set: (t, k, v) => { t[k] = v; return true; } });
  const dom = { all, focused: null, focusOpt: undefined, Node_, MutationObserver: MutationObserver_, flushMutations, observers: () => mo.live.length };
  dom.window = new Node_('#window');
  dom.document = new Node_('#document');
  dom.document.hidden = false;
  dom.document.createElement = tag => new Node_(tag);
  dom.body = dom.document.appendChild(new Node_('body'));
  const desk = dom.body.appendChild(new Node_('dialog'));
  desk.id = 'desk'; desk.open = false;
  desk.showModal = () => { desk.open = true; };
  desk.close = () => { if (!desk.open) return; desk.open = false; desk.dispatch('close', {}, false); };
  dom.document.getElementById = id => (id === 'desk' ? desk : null);
  dom.desk = desk;
  return dom;
}

const listenerCount = n => Object.values(n.listeners).reduce((a, l) => a + l.length, 0);
const find = (n, pred) => { if (pred(n)) return n; for (const c of n.children) { const r = find(c, pred); if (r) return r; } return null; };
const byClass = (n, c) => find(n, x => x.classList.contains(c));

function makeEnv(opts = {}) {
  const dom = makeDom();
  const celebrations = [];
  const raf = new Map();
  let rafId = 0, now = 1000;
  const leaked = [];
  dom.window.addEventListener('keydown', e => leaked.push(e.code));     // 模拟 room.js 的全局键盘
  const baseline = { win: listenerCount(dom.window), doc: listenerCount(dom.document), desk: listenerCount(dom.desk) };
  const env = {
    console, Math, Number, Object, Array, Set, Map, String, Promise, JSON,
    document: dom.document, window: dom.window, desk: dom.desk, devicePixelRatio: 1,
    requestAnimationFrame: f => { raf.set(++rafId, f); return rafId; },
    cancelAnimationFrame: id => { raf.delete(id); },
    matchMedia: q => { assert.equal(q, '(prefers-reduced-motion: reduce)'); return { matches: !!opts.reduced }; },
    sheet: title => {
      dom.desk.replaceChildren();
      const b = dom.desk.appendChild(new dom.Node_('button'));
      b.textContent = '关闭 ×';
      b.addEventListener('click', () => dom.desk.close());
      dom.desk.appendChild(new dom.Node_('h2')).textContent = title;
      if (!dom.desk.open) dom.desk.showModal();
    },
  };
  if (!opts.noDecor) env.gameRoomDecor = { celebrate: d => { celebrations.push(d); return true; } };
  if (!opts.noObserver) env.MutationObserver = dom.MutationObserver;
  vm.createContext(env);
  vm.runInContext(SRC + '\n;globalThis.__sc = starCatch;', env, { filename: 'starcatch.js' });
  const frames = (n, ms = 16) => {
    for (let i = 0; i < n; i++) {
      if (!raf.size) return i;
      const [[id, f]] = raf;
      raf.delete(id);
      now += ms;
      f(now);
    }
    return n;
  };
  const key = (type, code, extra = {}) => (dom.focused && dom.focused.isConnected ? dom.focused : dom.desk).dispatch(type, { code, ...extra });
  // 模拟浏览器按一下空格：焦点在 <button> 上且 keydown / keyup 都未 preventDefault 时，keyup 后原生派发 click。
  const press = code => {
    const t = dom.focused && dom.focused.isConnected ? dom.focused : dom.desk;
    const down = t.dispatch('keydown', { code });
    const up = t.dispatch('keyup', { code });
    const clicked = code === 'Space' && t.tagName === 'BUTTON' && !down.defaultPrevented && !up.defaultPrevented;
    if (clicked) t.dispatch('click');
    return { down, up, clicked, target: t };
  };
  return { env, dom, sc: env.__sc, celebrations, raf, frames, key, press, leaked, baseline };
}

const L = makeEnv().sc.logic;
const bot = s => {                                // 走向最低处的非毛线团
  const good = s.items.filter(i => i.kind !== 'yarn' && i.y < 0.9).sort((a, b) => b.y - a.y)[0];
  return good ? { target: good.x } : { dir: 0 };
};
const quiet = s => { s.spawnIn = 1e9; s.items = []; return s; };
const drop = (s, kind, x = s.x, y = 0.8) => s.items.push({ id: s.nextId++, kind, x, y, vy: 0.5, r: 0.035, spin: 0 });

// ------------------------------------------------------------------ 静态安全检查
console.log('静态检查');
test('JS 无存储 / 网络 / eval / HTML 注入 / 全局 on* 处理器', () => {
  for (const bad of [/localStorage/, /sessionStorage/, /indexedDB/, /\bfetch\s*\(/, /XMLHttpRequest/, /WebSocket/,
    /\beval\s*\(/, /\bnew Function\b/, /\bFunction\s*\(/, /\bimport\s*\(/, /\brequire\s*\(/, /innerHTML/, /outerHTML/,
    /insertAdjacentHTML/, /document\.write/, /document\.cookie/, /https?:\/\//, /setInterval/, /setTimeout/,
    /\b(window|document|globalThis)\.on\w+\s*=/, /\bon(key|pointer|click|mouse|touch|blur)\w*\s*=/]) {
    assert.ok(!bad.test(SRC), 'starcatch.js 不应出现 ' + bad);
  }
});
test('所有监听都经由可撤销的 on()，且 add / remove 成对', () => {
  assert.equal((SRC.match(/\.addEventListener\(/g) || []).length, 1);
  assert.equal((SRC.match(/\.removeEventListener\(/g) || []).length, 1);
  assert.match(SRC, /offs\.push\(\(\) => target\.removeEventListener\(type, fn, opt\)\)/);
});
test('logic 段纯净：无 DOM、无 Math.random；暴露冻结的 starCatch 与 logic', () => {
  const logicPart = SRC.slice(SRC.indexOf('// ================================================================ logic'), SRC.indexOf('// ================================================================ ui'));
  assert.ok(logicPart.length > 1000);
  for (const bad of [/document/, /window/, /Math\.random/, /requestAnimationFrame/, /gameRoomDecor/]) assert.ok(!bad.test(logicPart), String(bad));
  const { sc } = makeEnv();
  assert.ok(Object.isFrozen(sc) && Object.isFrozen(sc.logic));
  assert.deepEqual(Object.keys(sc.logic).sort(), ['ROUND_SECONDS', 'create', 'reset', 'scoreFor', 'step', 'togglePause']);
  assert.equal(sc.logic.ROUND_SECONDS, 30);
});

// ------------------------------------------------------------------ CSS 解析
function parseCss(src) {
  src = src.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [], at = [];
  let i = 0;
  const block = (media) => {
    while (i < src.length) {
      const open = src.indexOf('{', i), close = src.indexOf('}', i);
      if (close >= 0 && (open < 0 || close < open)) { i = close + 1; return; }
      if (open < 0) return;
      const prelude = src.slice(i, open).trim();
      i = open + 1;
      if (prelude.startsWith('@')) { at.push(prelude); block(prelude); continue; }
      const end = src.indexOf('}', i);
      const body = src.slice(i, end);
      i = end + 1;
      const decls = {};
      for (const d of body.split(';')) {
        const k = d.indexOf(':');
        if (k > 0) decls[d.slice(0, k).trim()] = d.slice(k + 1).trim();
      }
      rules.push({ media, prelude, selectors: prelude.split(',').map(s => s.trim()), decls });
    }
  };
  block('');
  return { rules, at };
}
const { rules: RULES, at: ATS } = parseCss(CSS);
const LAND = '(max-height: 520px) and (min-width: 560px)';
const rule = (sel, media = '') => RULES.find(r => r.media === (media && '@media ' + media) && r.selectors.includes(sel)) ||
  RULES.find(r => r.media === (media ? '@media ' + media : '') && r.selectors.includes(sel));
// 同一媒体块里命中该选择器、且声明了该属性的最后一条规则（层叠后者胜）。
const decl = (sel, prop, media = '') => {
  const m = media ? '@media ' + media : '';
  let v;
  for (const r of RULES) if (r.media === m && r.selectors.includes(sel) && prop in r.decls) v = r.decls[prop];
  return v;
};

// 计算 min()/max()/clamp()/calc() 中的 px / vw / vh / dvh / %。
function cssLen(expr, ctx) {
  let s = expr.trim();
  const unit = (n, u) => ({ px: 1, vw: ctx.vw / 100, vh: ctx.vh / 100, dvh: ctx.vh / 100, '%': (ctx.pct ?? NaN) / 100 })[u] * n;
  s = s.replace(/(-?\d*\.?\d+)(px|vw|dvh|vh|%)/g, (_, n, u) => String(unit(Number(n), u)));
  s = s.replace(/\bcalc\(/g, '(').replace(/\bmin\(/g, 'Math.min(').replace(/\bmax\(/g, 'Math.max(')
    .replace(/\bclamp\(/g, '__clamp(');
  assert.ok(/^[\d\s.+\-*/(),a-zA-Z_]*$/.test(s) && !/[a-zA-Z_]/.test(s.replace(/Math\.(min|max)|__clamp/g, '')), 'unexpected CSS expr ' + expr);
  return vm.runInNewContext(s, { Math, __clamp: (a, b, c) => Math.max(a, Math.min(b, c)) });
}

console.log('CSS 作用域与资源');
test('每个选择器都限定在 #desk .sc-* 或 #desk:has(> .sc-root)', () => {
  assert.ok(RULES.length > 30);
  for (const r of RULES) for (const sel of r.selectors) {
    assert.ok(/^#desk \.sc-/.test(sel) || /^#desk:has\(> \.sc-root\)/.test(sel), '越界选择器: ' + sel);
  }
});
test('无外部资源、无全局 at 规则，只用 @media', () => {
  for (const bad of [/url\(/i, /@import/i, /@font-face/i, /https?:/i, /@keyframes/i, /expression\(/i]) assert.ok(!bad.test(CSS), String(bad));
  for (const a of ATS) assert.ok(a.startsWith('@media'), a);
  assert.ok(ATS.includes('@media (prefers-reduced-motion: reduce)'));
});
test('横屏两栏用明确宽度轨道，全文件 grid-template-columns 不含 auto', () => {
  for (const r of RULES) if (r.decls['grid-template-columns']) assert.ok(!/\bauto\b/.test(r.decls['grid-template-columns']), r.prelude);
  assert.equal(decl('#desk .sc-root', 'grid-template-columns', LAND), 'var(--sc-cw) minmax(0, 1fr)');
  assert.equal(decl('#desk .sc-root', '--sc-cw', LAND), 'min(62vh, 320px, 54%)');
  assert.equal(decl('#desk .sc-panel', 'min-width', LAND), '0');
  assert.equal(decl('#desk .sc-panel', 'overflow-wrap', LAND), 'anywhere');
  assert.equal(decl('#desk:has(> .sc-root)', 'max-height'), 'calc(100dvh - 48px)');
  assert.equal(decl('#desk:has(> .sc-root)', 'padding'), '14px');
  assert.equal(decl('#desk:has(> .sc-root)', 'box-sizing'), 'border-box');
});

console.log('横屏 / 竖屏尺寸核算');
const px = v => parseFloat(v);
test('五个横屏视口：画布 ≥150×120，按钮整列放得下，零横向溢出', () => {
  const deskW = decl('#desk:has(> .sc-root)', 'width', LAND);
  const maxH = decl('#desk:has(> .sc-root)', 'max-height');
  const pad = px(decl('#desk:has(> .sc-root)', 'padding', LAND));
  const cwExpr = decl('#desk .sc-root', '--sc-cw', LAND);
  const gap = px(decl('#desk .sc-root', 'gap', LAND));
  const canvasH = decl('#desk .sc-canvas', 'height', LAND);
  const h2 = rule('#desk:has(> .sc-root) > h2', LAND).decls;
  const header = px(h2['font-size']) * px(h2['line-height']) + px(h2.margin.split(' ')[2]);       // 关闭按钮浮在同一行
  const closeBtn = px(decl('#desk:has(> .sc-root) > button:first-child', 'font-size', LAND)) * 1.25 + 2 * px(decl('#desk:has(> .sc-root) > button:first-child', 'padding', LAND));
  const panelGap = px(decl('#desk .sc-panel', 'gap', LAND));
  const chipH = px(decl('#desk .sc-value', 'font-size', LAND)) * 1.25 + 4;
  const hudH = 2 * chipH + px(decl('#desk .sc-hud', 'gap', LAND));
  const moveH = px(decl('#desk .sc-move', 'min-height', LAND));
  const actH = Math.max(px(decl('#desk .sc-act', 'min-height', LAND)), 2 * 13 * 1.25 + 8);   // 允许换两行
  const rightH = hudH + moveH + actH + 2 * panelGap;
  assert.ok(moveH >= 44);
  for (const [vw, vh] of [[560, 280], [568, 320], [780, 360], [844, 390], [932, 430]]) {
    const ctx = { vw, vh };
    const W = cssLen(deskW, ctx), innerW = W - 2 * pad;
    const innerH = cssLen(maxH, ctx) - 2 * pad;
    const cw = cssLen(cwExpr, { ...ctx, pct: innerW });
    const ch = cssLen(canvasH, ctx);
    const right = innerW - cw - gap;
    const used = Math.max(header, closeBtn) + Math.max(ch, rightH);
    assert.ok(W <= vw, `${vw}×${vh} 弹窗宽 ${W}`);
    assert.ok(cw >= 150, `${vw}×${vh} 画布宽 ${cw.toFixed(1)}`);
    assert.ok(ch >= 120, `${vw}×${vh} 画布高 ${ch.toFixed(1)}`);
    assert.ok(right >= 200, `${vw}×${vh} 右列宽 ${right.toFixed(1)}`);
    assert.ok(cw + gap + right <= innerW + 0.01, `${vw}×${vh} 横向溢出`);
    assert.ok(used <= innerH, `${vw}×${vh} 纵向 ${used.toFixed(1)} > ${innerH}`);
    assert.ok(rightH <= ch + 1, `${vw}×${vh} 右列 ${rightH.toFixed(1)} 高于画布 ${ch.toFixed(1)}`);
    // 三个动作按钮一行，每个至少容得下「← 返回」4 个字
    assert.ok((right - 2 * px(decl('#desk .sc-bar', 'gap'))) / 3 >= 4 * 13 + 12, `${vw}×${vh} 动作按钮过窄`);
  }
});
test('竖屏 320 / 375：无固定宽度溢出，左右按钮 ≥ 44px', () => {
  const deskW = decl('#desk:has(> .sc-root)', 'width');
  for (const [vw, vh] of [[320, 568], [375, 667], [414, 896]]) {
    const innerW = cssLen(deskW, { vw, vh }) - 28;
    assert.ok(innerW > 240 && innerW + 28 <= vw, `${vw} 内宽 ${innerW}`);
    const ch = cssLen(decl('#desk .sc-canvas', 'height'), { vw, vh });
    assert.ok(ch >= 190 && ch <= vh * 0.5, `${vw}×${vh} 画布高 ${ch}`);
  }
  assert.ok(px(decl('#desk .sc-move', 'min-height')) >= 44);
  assert.ok(px(decl('#desk .sc-act', 'min-height')) >= 44);
  assert.equal(decl('#desk .sc-canvas', 'width'), '100%');
  assert.equal(decl('#desk .sc-hud', 'grid-template-columns', '(max-width: 400px)'), 'repeat(2, minmax(0, 1fr))');
  for (const r of RULES) for (const [k, v] of Object.entries(r.decls)) {
    if (/^(min-)?width$/.test(k) && /^\d+px$/.test(v)) assert.ok(px(v) <= 240, `${r.prelude} ${k}:${v}`);
  }
  for (const sel of ['#desk .sc-btn', '#desk .sc-chip']) {
    assert.equal(decl(sel, 'min-width'), '0', sel);
    assert.equal(decl(sel, 'overflow-wrap'), 'anywhere', sel);
  }
  assert.equal(decl('#desk .sc-over[hidden]', 'display'), 'none');
  assert.equal(decl('#desk .sc-root', 'clear'), 'both');
});

// ------------------------------------------------------------------ 逻辑
console.log('游戏逻辑（确定性）');
test('同一种子同一局；默认种子也确定', () => {
  const run = s => { for (let i = 0; i < 600; i++) L.step(s, 1 / 60, bot(s)); return JSON.stringify(s); };
  assert.equal(run(L.create({ seed: 5 })), run(L.create({ seed: 5 })));
  assert.equal(run(L.create()), run(L.create()));
  assert.notEqual(run(L.create({ seed: 5 })), run(L.create({ seed: 6 })));
});
test('左右移动并夹在边界内（宽 18%）', () => {
  const s = quiet(L.create());
  assert.equal(s.w, 0.18);
  L.step(s, 0.1, { dir: 1 });
  assert.ok(s.x > 0.5);
  for (let i = 0; i < 100; i++) L.step(s, 0.1, { dir: 1 });
  assert.equal(s.x, 1 - 0.09);
  for (let i = 0; i < 100; i++) L.step(s, 0.1, { dir: -1 });
  assert.equal(s.x, 0.09);
  L.step(s, 0.1, { target: 5 });
  assert.equal(s.target, 0.91);
  for (let i = 0; i < 40; i++) L.step(s, 0.05, {});
  assert.equal(s.x, 0.91);
  assert.equal(s.target, null);
  L.step(s, 0.05, { target: 0.5 });
  L.step(s, 0.05, { dir: 1 });
  assert.equal(s.target, null, '方向键会取消目标点');
});
test('接星星：+10 起，连击加成封顶 +10', () => {
  assert.deepEqual([1, 2, 3, 6, 7, 20].map(c => L.scoreFor('star', c)), [10, 12, 14, 20, 20, 20]);
  const s = quiet(L.create());
  const got = [];
  for (let i = 0; i < 7; i++) { const before = s.score; drop(s, 'star'); L.step(s, 0.02); got.push(s.score - before); }
  assert.deepEqual(got, [10, 12, 14, 16, 18, 20, 20]);
  assert.equal(s.combo, 7);
  assert.equal(s.maxCombo, 7);
  assert.equal(s.caught.star, 7);
  assert.ok(s.floaters.some(f => f.text === '+20'));
});
test('接小鱼干：稀有 +25，连击 +1；接不到就不算', () => {
  assert.equal(L.scoreFor('fish', 9), 25);
  const s = quiet(L.create());
  drop(s, 'fish');
  L.step(s, 0.02);
  assert.equal(s.score, 25);
  assert.equal(s.combo, 1);
  assert.equal(s.caught.fish, 1);
  drop(s, 'fish', s.x + 0.4 > 0.95 ? s.x - 0.4 : s.x + 0.4);
  for (let i = 0; i < 20; i++) L.step(s, 0.05);
  assert.equal(s.caught.fish, 1);
  assert.equal(s.items.length, 0);
  // 整局里鱼干确实稀有
  const g = L.create({ seed: 3 });
  let fish = 0, all = 0;
  for (let i = 0; i < 6; i++) { L.reset(g); for (let k = 0; k < 1800; k++) { const n = g.nextId; L.step(g, 1 / 60, {}); if (g.nextId > n) { all++; if (g.items.at(-1).kind === 'fish') fish++; } } }
  assert.ok(all > 150 && fish > 3 && fish / all < 0.15, `${fish}/${all}`);
});
test('毛线团：断连击、扣 10 分但不低于 0，晕乎 0.5 秒且移动变慢', () => {
  const s = quiet(L.create());
  drop(s, 'star'); L.step(s, 0.02);
  drop(s, 'star'); L.step(s, 0.02);
  assert.equal(s.score, 22);
  drop(s, 'yarn'); L.step(s, 0.02);
  assert.equal(s.score, 12);
  assert.equal(s.combo, 0);
  assert.equal(s.dizzy, 0.5);
  assert.equal(s.over, false, '不会 Game Over');
  drop(s, 'yarn'); L.step(s, 0.02);
  drop(s, 'yarn'); L.step(s, 0.02);
  assert.equal(s.score, 0);
  assert.ok(s.floaters.some(f => f.text === '-2'), '只扣到 0');
  drop(s, 'yarn'); L.step(s, 0.02);
  assert.equal(s.score, 0);
  assert.equal(s.caught.yarn, 4);
  assert.ok(s.floaters.some(f => f.text === '晕～'));
  const x0 = s.x; L.step(s, 0.1, { dir: 1 });
  const slow = s.x - x0;
  for (let i = 0; i < 10; i++) L.step(s, 0.1, {});
  assert.equal(s.dizzy, 0);
  const x1 = s.x; L.step(s, 0.1, { dir: 1 });
  assert.ok(slow > 0 && s.x - x1 > slow * 2.5, '晕乎时移动更慢');
});
test('连击平滑推高 skyGlow；断连击后回落；漏接星星也断连击', () => {
  const s = quiet(L.create());
  const glow = [];
  for (let i = 0; i < 12; i++) { drop(s, 'star'); L.step(s, 0.05); glow.push(s.skyGlow); }
  for (let i = 1; i < glow.length; i++) assert.ok(glow[i] > glow[i - 1]);
  assert.ok(glow.at(-1) < 1, '平滑而非瞬间跳满');
  for (let i = 0; i < 40; i++) L.step(s, 0.1, { dir: 0 });
  const high = s.skyGlow;
  assert.ok(high > 0.9 && high <= 1);
  drop(s, 'star', s.x > 0.5 ? 0.05 : 0.95, 0.9);
  for (let i = 0; i < 10; i++) L.step(s, 0.05);
  assert.equal(s.combo, 0);
  assert.equal(s.missed, 1);
  assert.ok(s.skyGlow < high);
});
test('30 秒结束：计时归零、停止推进；会玩的机器人能拿高分', () => {
  const s = L.create({ seed: 11 });
  let steps = 0;
  while (!s.over && steps < 5000) { L.step(s, 1 / 60, bot(s)); steps++; }
  assert.ok(s.over);
  assert.equal(s.timeLeft, 0);
  assert.ok(Math.abs(s.elapsed - 30) < 1e-6);
  assert.ok(steps >= 1799 && steps <= 1801, String(steps));
  assert.ok(s.score >= 80, '机器人得分 ' + s.score);
  const snap = JSON.stringify(s);
  L.step(s, 0.1, { dir: 1 });
  assert.equal(JSON.stringify(s), snap);
  assert.equal(L.togglePause(s).paused, false, '结束后不能暂停');
});
test('暂停冻结一切；继续后接着走', () => {
  const s = L.create({ seed: 2 });
  for (let i = 0; i < 90; i++) L.step(s, 1 / 60, { dir: 1 });
  L.togglePause(s);
  const snap = JSON.stringify(s);
  for (let i = 0; i < 50; i++) L.step(s, 0.1, { dir: -1, target: 0.2 });
  assert.equal(JSON.stringify(s), snap);
  L.togglePause(s);
  L.step(s, 0.1, {});
  assert.ok(s.timeLeft < 30 - 1.5 - 0.09);
});
test('重来清零，并保留随机源', () => {
  const s = L.create({ seed: 4 });
  for (let i = 0; i < 1000; i++) L.step(s, 1 / 60, bot(s));
  assert.ok(s.score > 0 && s.items.length > 0);
  L.togglePause(s);
  const rnd = s.rnd;
  L.reset(s);
  assert.equal(s.rnd, rnd);
  assert.deepEqual(JSON.parse(JSON.stringify(s)), {
    timeLeft: 30, elapsed: 0, score: 0, combo: 0, maxCombo: 0, x: 0.5, w: 0.18, face: 1, target: null,
    items: [], floaters: [], nextId: 1, spawnIn: 0.5, caught: { star: 0, fish: 0, yarn: 0 }, missed: 0,
    dizzy: 0, hop: 0, skyGlow: 0, paused: false, over: false,
  });
  assert.doesNotThrow(() => { L.step(null, 1); L.step(s, NaN); L.step(s, -1); L.reset(null); L.togglePause(null); });
});

// ------------------------------------------------------------------ 界面
console.log('界面（模拟 DOM）');
const finishWith = (E, score) => {
  const st = E.sc.debug().state;
  st.score = score; st.items = []; st.spawnIn = 1e9; st.timeLeft = 0.01;
  E.frames(3);
  assert.equal(st.over, true);
};
test('打开：sheet 标题、HUD、画布、按钮齐全；rAF 运转', () => {
  const E = makeEnv();
  assert.equal(E.sc.open(), true);
  const d = E.sc.debug();
  assert.equal(E.dom.desk.open, true);
  assert.equal(E.dom.desk.children[1].textContent, '团子接星星');
  const root = E.dom.desk.children[2];
  assert.ok(root.classList.contains('sc-root'));
  for (const c of ['sc-hud', 'sc-canvas', 'sc-left', 'sc-right', 'sc-pause', 'sc-restart', 'sc-back', 'sc-over'])
    assert.ok(byClass(root, c), c);
  assert.ok(d.open && d.running && !d.paused && d.reducedMotion === false);
  assert.equal(byClass(root, 'sc-time').textContent.includes('30.0s'), true);
  assert.ok(byClass(root, 'sc-best').textContent.includes('仅本次'));
  assert.equal(byClass(root, 'sc-over').hidden, true);
  E.frames(10);
  assert.ok(E.sc.debug().state.timeLeft < 30);
  assert.ok(E.raf.size === 1);
});
test('键盘移动；非 Esc 键不冒泡到 3D 房间，Esc 放行', () => {
  const E = makeEnv();
  E.sc.open();
  const st = E.sc.debug().state;
  E.frames(1);
  const ev = E.key('keydown', 'ArrowRight');
  assert.ok(ev.stopped && ev.defaultPrevented);
  E.frames(20);
  assert.ok(st.x > 0.6);
  E.key('keyup', 'ArrowRight');
  const x = st.x; E.frames(5);
  assert.equal(st.x, x);
  E.key('keydown', 'KeyA'); E.frames(10); E.key('keyup', 'KeyA');
  assert.ok(st.x < x);
  for (const code of ['KeyD', 'KeyW', 'Enter', 'KeyH', 'KeyM', 'Tab']) { E.key('keydown', code); E.key('keyup', code); }
  assert.deepEqual(E.leaked, []);
  const esc = E.key('keydown', 'Escape');
  assert.equal(esc.stopped, false);
  assert.equal(esc.defaultPrevented, false);
  assert.deepEqual(E.leaked, ['Escape']);
});
test('空格 / P 暂停继续，R 重来；按钮同效', () => {
  const E = makeEnv();
  E.sc.open();
  const root = E.dom.desk.children[2];
  E.frames(30);
  E.key('keydown', 'Space');
  assert.ok(E.sc.debug().paused && !E.sc.debug().running && E.raf.size === 0);
  assert.equal(byClass(root, 'sc-pause').textContent, '▶ 继续');
  const t = E.sc.debug().state.timeLeft;
  E.key('keydown', 'Space', { repeat: true });
  assert.ok(E.sc.debug().paused, '按住不连跳');
  E.key('keydown', 'KeyP');
  assert.ok(!E.sc.debug().paused && E.sc.debug().running);
  byClass(root, 'sc-pause').dispatch('click');
  assert.ok(E.sc.debug().paused);
  byClass(root, 'sc-pause').dispatch('click');
  E.frames(10);
  assert.ok(E.sc.debug().state.timeLeft < t);
  E.key('keydown', 'KeyR');
  assert.equal(E.sc.debug().state.timeLeft, 30);
  E.frames(10);
  byClass(root, 'sc-restart').dispatch('click');
  assert.equal(E.sc.debug().state.timeLeft, 30);
  assert.ok(E.sc.debug().running);
});
test('按住左右大按钮连续移动；pointerup / cancel / lostpointercapture 都松开', () => {
  const E = makeEnv();
  E.sc.open();
  const root = E.dom.desk.children[2], st = E.sc.debug().state;
  const right = byClass(root, 'sc-right'), left = byClass(root, 'sc-left');
  E.frames(1);
  const down = right.dispatch('pointerdown', { pointerId: 7 });
  assert.ok(down.defaultPrevented && right.captures.has(7) && right.classList.contains('sc-down'));
  E.frames(15);
  assert.ok(st.x > 0.6);
  for (const up of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    right.dispatch('pointerdown', { pointerId: 7 });
    right.dispatch(up, { pointerId: 7 });
    const x = st.x; E.frames(5);
    assert.equal(st.x, x, up);
    assert.ok(!right.classList.contains('sc-down'));
  }
  left.dispatch('pointerdown', { pointerId: 8 });
  const x = st.x; E.frames(10);
  assert.ok(st.x < x);
  left.dispatch('lostpointercapture', { pointerId: 8 });
});
test('在画布上点击 / 拖动引导团子', () => {
  const E = makeEnv();
  E.sc.open();
  const root = E.dom.desk.children[2], st = E.sc.debug().state;
  const canvas = byClass(root, 'sc-canvas');
  E.frames(1);
  canvas.dispatch('pointerdown', { pointerId: 1, clientX: canvas.clientWidth * 0.2 });
  canvas.dispatch('pointerup', { pointerId: 1 });
  E.frames(60);
  assert.ok(Math.abs(st.x - 0.2) < 1e-9, '点一下就走到那里 ' + st.x);
  canvas.dispatch('pointerdown', { pointerId: 2, clientX: canvas.clientWidth * 0.3 });
  canvas.dispatch('pointermove', { pointerId: 2, clientX: canvas.clientWidth });
  E.frames(80);
  assert.equal(st.x, 0.91);
  canvas.dispatch('lostpointercapture', { pointerId: 2 });
  canvas.dispatch('pointermove', { pointerId: 2, clientX: 0 });
  E.frames(30);
  assert.equal(st.x, 0.91, '松手后拖动不再生效');
});
test('真实跑满 30 秒弹出结算面板，统计与鼓励齐全', () => {
  const E = makeEnv();
  E.sc.open();
  const root = E.dom.desk.children[2];
  const n = E.frames(2000, 50);
  assert.ok(n >= 600 && n < 700, String(n));
  const d = E.sc.debug();
  assert.ok(d.state.over && !d.running && d.gamesPlayed === 1);
  const over = byClass(root, 'sc-over');
  assert.equal(over.hidden, false);
  assert.match(over.textContent, /得分 \d+ · 本回最高 \d+/);
  assert.match(over.textContent, /⭐ 星星 \d+ · 🐟 鱼干 \d+/);
  assert.ok(byClass(over, 'sc-over-note').textContent.length > 4);
  assert.equal(byClass(root, 'sc-pause').disabled, true);
  assert.equal(E.dom.focused, byClass(over, 'sc-again'), '结算后焦点落在「再来一局」');
  const p = E.press('Space');                      // 结束后空格 = 再来一局（经由按钮原生激活）
  assert.ok(p.clicked && p.down.stopped && !p.down.defaultPrevented && !p.up.defaultPrevented);
  assert.equal(over.hidden, true);
  assert.equal(E.sc.debug().state.timeLeft, 30);
  assert.ok(E.sc.debug().running);
  assert.equal(E.dom.focused, root, '重开后焦点回到游戏根节点');
  assert.deepEqual(E.leaked, []);
});

console.log('欢庆联动');
test('破纪录 / 高分：关窗回游戏室才欢庆一次', () => {
  const E = makeEnv();
  E.sc.open();
  finishWith(E, 120);
  const d = E.sc.debug();
  assert.ok(d.pendingCelebrate && d.best === 120);
  assert.deepEqual(E.celebrations, [], '结算时还不放');
  const home = byClass(E.dom.desk.children[2], 'sc-home');
  assert.equal(home.textContent, '← 返回游戏室（去看星光欢庆！）');
  assert.match(byClass(E.dom.desk.children[2], 'sc-over-title').textContent, /新纪录/);
  home.dispatch('click');
  assert.equal(E.dom.desk.open, false);
  assert.deepEqual(E.celebrations, [8]);
  assert.equal(E.sc.debug().pendingCelebrate, false);
  // 同一会话：没破纪录但 ≥ 80 也欢庆（用 关闭 × 也一样）
  E.sc.open();
  finishWith(E, 90);
  assert.equal(E.sc.debug().best, 120);
  E.dom.desk.children[0].dispatch('click');
  assert.deepEqual(E.celebrations, [8, 8]);
  // Esc（对话框原生关闭）同样触发
  E.sc.open();
  finishWith(E, 200);
  E.key('keydown', 'Escape');
  E.dom.desk.close();
  assert.deepEqual(E.celebrations, [8, 8, 8]);
  assert.equal(E.sc.debug().best, 200);
  assert.equal(E.sc.debug().gamesPlayed, 3);
});
test('未达标、0 分或中途退出都不欢庆', () => {
  const E = makeEnv();
  E.sc.open();
  finishWith(E, 0);
  assert.equal(E.sc.debug().pendingCelebrate, false, '0 分不算破纪录');
  E.dom.desk.close();
  E.sc.open();
  finishWith(E, 60);                               // 首个正分 = 破纪录（60 > 0）
  E.dom.desk.close();
  assert.deepEqual(E.celebrations, [8]);
  E.sc.open();
  finishWith(E, 50);                               // 未破纪录、< 80
  assert.equal(E.sc.debug().pendingCelebrate, false);
  assert.equal(byClass(E.dom.desk.children[2], 'sc-home').textContent, '← 返回游戏室');
  E.dom.desk.close();
  E.sc.open();
  E.sc.debug().state.score = 500;                  // 中途高分但没打完
  E.frames(20);
  E.dom.desk.close();
  assert.deepEqual(E.celebrations, [8]);
  assert.equal(E.sc.debug().best, 60);
});
test('没有 gameRoomDecor 时安静地不报错', () => {
  const E = makeEnv({ noDecor: true });
  E.sc.open();
  finishWith(E, 150);
  assert.doesNotThrow(() => E.dom.desk.close());
  assert.equal(E.sc.debug().pendingCelebrate, false);
  assert.equal(E.sc.debug().open, false);
});

console.log('生命周期清理');
test('关窗：rAF 停止、按键与按住清零、所有监听移除', () => {
  const E = makeEnv();
  E.sc.open();
  const root = E.dom.desk.children[2];
  E.frames(5);
  E.key('keydown', 'ArrowLeft');
  byClass(root, 'sc-right').dispatch('pointerdown', { pointerId: 3 });
  E.dom.desk.close();
  const d = E.sc.debug();
  assert.ok(!d.open && !d.running);
  assert.equal(E.raf.size, 0);
  assert.equal(listenerCount(E.dom.window), E.baseline.win);
  assert.equal(listenerCount(E.dom.document), E.baseline.doc);
  assert.equal(listenerCount(E.dom.desk), E.baseline.desk);
  for (const n of E.dom.all) if (n.tagName !== '#WINDOW') assert.equal(listenerCount(n) - (n.tagName === 'BUTTON' && n.textContent === '关闭 ×' ? 1 : 0), 0, n.className || n.tagName);
  // 重新打开：之前按住的键不残留
  E.sc.open();
  const st = E.sc.debug().state;
  E.frames(20);
  assert.equal(st.x, 0.5);
});
test('blur / visibilitychange：立即停帧、清按键并自动暂停；回来后手动继续', () => {
  const E = makeEnv();
  E.sc.open();
  const st = E.sc.debug().state;
  E.frames(3);
  E.key('keydown', 'ArrowRight');
  E.dom.window.dispatch('blur', {}, false);
  assert.ok(E.sc.debug().paused && !E.sc.debug().running && E.raf.size === 0);
  E.key('keydown', 'Space');
  E.frames(10);
  const x = st.x;
  E.frames(10);
  assert.equal(st.x, x, '失焦前按住的方向键已清空');
  E.dom.document.hidden = true;
  E.dom.document.dispatch('visibilitychange', {}, false);
  assert.ok(E.sc.debug().paused && E.raf.size === 0);
  E.dom.document.hidden = false;
  E.dom.document.dispatch('visibilitychange', {}, false);
  assert.ok(E.sc.debug().paused, '不会自己跑起来');
  E.key('keydown', 'Space');
  assert.ok(E.sc.debug().running);
});
test('迟到的 close 事件（弹窗已重新打开）不会误清理；desk 被别的面板替换后自行退出', () => {
  const E = makeEnv();
  E.sc.open();
  E.dom.desk.dispatch('close', {}, false);         // desk.open 仍为 true
  assert.ok(E.sc.debug().open && E.sc.debug().running);
  E.dom.desk.replaceChildren();                    // 另一个 sheet() 接管了弹窗
  E.frames(2);
  assert.ok(!E.sc.debug().open && E.raf.size === 0);
  assert.equal(listenerCount(E.dom.window), E.baseline.win);
});
// 所有游戏监听都已撤掉（只剩模拟 sheet() 自己挂在「关闭 ×」上的那 1 个、以及 room.js 的全局键盘基线）。
const assertClean = (E, why) => {
  assert.ok(!E.sc.debug().open && !E.sc.debug().running && E.raf.size === 0, why + '：已退出');
  assert.equal(listenerCount(E.dom.window), E.baseline.win, why + '：window');
  assert.equal(listenerCount(E.dom.document), E.baseline.doc, why + '：document');
  assert.equal(listenerCount(E.dom.desk), E.baseline.desk, why + '：desk');
  for (const n of E.dom.all) if (n.tagName !== '#WINDOW') assert.equal(listenerCount(n) - (n.tagName === 'BUTTON' && n.textContent === '关闭 ×' ? 1 : 0), 0, why + '：' + (n.className || n.tagName));
  assert.equal(E.dom.observers(), 0, why + '：MutationObserver 已 disconnect');
};
const totalListeners = E => E.dom.all.reduce((a, n) => a + listenerCount(n), 0);
const otherSheet = E => E.env.sheet('别的面板');   // 另一个面板经 sheet() 接管 #desk（弹窗保持打开）

test('暂停状态下 #desk 被别的面板替换：MutationObserver 即时清理（无需下一帧）', () => {
  const E = makeEnv();
  E.sc.open();
  assert.equal(E.dom.observers(), 1);
  E.frames(5);
  E.key('keydown', 'Space');
  assert.ok(E.sc.debug().paused && E.raf.size === 0, '暂停后没有下一帧');
  otherSheet(E);
  assert.ok(E.sc.debug().open, '变更记录尚未投递（异步）');
  E.dom.flushMutations();
  assertClean(E, '暂停中被替换');
  // 新面板收到的按键不再被游戏拦截
  const ev = E.dom.desk.dispatch('keydown', { code: 'Space' });
  assert.ok(!ev.stopped && !ev.defaultPrevented);
});
test('结算状态下 #desk 被别的面板替换：即时清理，旧结算按钮无残留监听', () => {
  const E = makeEnv();
  E.sc.open();
  finishWith(E, 30);
  assert.ok(E.sc.debug().state.over && E.raf.size === 0, '结算后没有下一帧');
  otherSheet(E);
  E.dom.flushMutations();
  assertClean(E, '结算中被替换');
  // 只往 #desk 里追加而不移除游戏根节点：不误清理
  E.sc.open();
  E.dom.desk.appendChild(new E.dom.Node_('p'));
  E.dom.flushMutations();
  assert.ok(E.sc.debug().open && E.sc.debug().running, '根节点仍在就继续玩');
  E.dom.desk.close();
  assertClean(E, '正常关窗');
});
test('没有 MutationObserver 时：keydown / keyup / blur 入口兜底清理且不拦截新面板', () => {
  for (const [label, poke] of [
    ['keydown', E => E.dom.desk.dispatch('keydown', { code: 'KeyP' })],
    ['keyup', E => E.dom.desk.dispatch('keyup', { code: 'Space' })],
    ['blur', E => E.dom.window.dispatch('blur', {}, false)],
  ]) {
    for (const phase of ['paused', 'over']) {
      const E = makeEnv({ noObserver: true });
      E.sc.open();
      E.frames(3);
      if (phase === 'paused') E.key('keydown', 'Space'); else finishWith(E, 10);
      otherSheet(E);
      assert.ok(E.sc.debug().open, `${label}/${phase}：没有观察者时暂未发现`);
      const ev = poke(E);
      if (ev) assert.ok(!ev.stopped && !ev.defaultPrevented, `${label}/${phase}：放行给新面板`);
      assertClean(E, `${label}/${phase}`);
      assert.equal(E.sc.debug().state.paused, phase === 'paused', `${label}/${phase}：没有误切换暂停`);
    }
  }
});
test('连玩 3 局：结算按钮走事件委托，监听总数不增长', () => {
  const E = makeEnv();
  E.sc.open();
  const root = E.dom.desk.children[2];
  const base = totalListeners(E);
  const seen = [];
  for (let round = 0; round < 3; round++) {
    finishWith(E, 10 + round);
    seen.push(totalListeners(E));
    const again = byClass(root, 'sc-again');
    assert.equal(listenerCount(again), 0, '结算按钮自身不挂监听');
    if (round < 2) again.dispatch('click');        // 点击冒泡到 .sc-over 的委托
    assert.equal(totalListeners(E), base);
  }
  assert.deepEqual(seen, [base, base, base]);
  assert.equal(E.sc.debug().gamesPlayed, 3);
  // 点在按钮内部子节点上也能识别；点在结算面板空白处无反应
  const over = byClass(root, 'sc-over');
  over.dispatch('click');
  assert.equal(over.hidden, false);
  const inner = byClass(root, 'sc-again').appendChild(new E.dom.Node_('span'));
  inner.dispatch('click');
  assert.equal(over.hidden, true);
  assert.equal(E.sc.debug().state.timeLeft, 30);
  finishWith(E, 1);
  byClass(root, 'sc-home').dispatch('click');
  assert.equal(E.dom.desk.open, false);
  assertClean(E, '委托随关窗撤销');
});

console.log('键盘焦点与修饰键');
test('Ctrl / Cmd / Alt 组合键不拦截、不阻止冒泡（保留 Cmd+R / Ctrl+R 等）', () => {
  const E = makeEnv();
  E.sc.open();
  E.frames(10);
  const t = E.sc.debug().state.timeLeft;
  for (const mod of ['ctrlKey', 'metaKey', 'altKey']) {
    for (const code of ['KeyR', 'KeyP', 'Space', 'ArrowLeft']) {
      const ev = E.key('keydown', code, { [mod]: true });
      assert.ok(!ev.stopped && !ev.defaultPrevented, `${mod}+${code}`);
      const up = E.key('keyup', code, { [mod]: true });
      assert.ok(!up.stopped && !up.defaultPrevented, `${mod}+${code} keyup`);
    }
  }
  const d = E.sc.debug();
  assert.ok(!d.paused && d.running, '组合键没有触发暂停');
  assert.equal(d.state.timeLeft, t, '组合键没有触发重来');
  const x = d.state.x; E.frames(10);
  assert.equal(d.state.x, x, '组合键方向键没有让团子移动');
  assert.equal(E.leaked.length, 12, '组合键照常冒泡');
  // 先按住方向键，再带修饰键松开：仍能松开
  E.key('keydown', 'ArrowRight');
  E.key('keyup', 'ArrowRight', { metaKey: true });
  const x2 = d.state.x; E.frames(5);
  assert.equal(d.state.x, x2);
});
test('焦点在按钮上时空格交给按钮原生激活；KeyP 保持全局暂停 / 继续', () => {
  const E = makeEnv();
  E.sc.open();
  const root = E.dom.desk.children[2];
  E.frames(5);
  // 焦点在「暂停」按钮：空格 → 原生 click 一次，恰好暂停一次（不会双重切换）
  const pauseBtn = byClass(root, 'sc-pause');
  pauseBtn.focus();
  let p = E.press('Space');
  assert.ok(p.clicked && p.down.stopped && !p.down.defaultPrevented && !p.up.defaultPrevented);
  assert.ok(E.sc.debug().paused, '暂停了一次');
  p = E.press('Space');
  assert.ok(p.clicked && !E.sc.debug().paused, '再按一次继续');
  // 焦点在「重来」按钮：空格只触发按钮自己的重来，不额外暂停
  E.frames(5);
  byClass(root, 'sc-restart').focus();
  p = E.press('Space');
  assert.ok(p.clicked && !E.sc.debug().paused && E.sc.debug().state.timeLeft === 30);
  assert.equal(E.dom.focused, root, 'restart() 后焦点回到根节点');
  // 焦点在按钮上按 P：照样全局暂停 / 继续
  E.frames(5);
  pauseBtn.focus();
  let ev = E.key('keydown', 'KeyP');
  assert.ok(ev.stopped && ev.defaultPrevented && E.sc.debug().paused);
  ev = E.key('keydown', 'KeyP');
  assert.ok(!E.sc.debug().paused);
  // 焦点不在按钮（根节点）：空格照旧暂停，且阻止页面滚动
  root.focus();
  p = E.press('Space');
  assert.ok(!p.clicked && p.down.defaultPrevented && p.up.defaultPrevented && E.sc.debug().paused);
  assert.deepEqual(E.leaked, [], '按钮上的空格也不漏给 3D 房间');
});
test('焦点：打开与重开落在根节点、结算落在「再来一局」，均 preventScroll', () => {
  const E = makeEnv();
  E.sc.open();
  const root = E.dom.desk.children[2];
  assert.equal(E.dom.focused, root);
  assert.deepEqual(E.dom.focusOpt, { preventScroll: true });
  for (let round = 0; round < 2; round++) {
    finishWith(E, 5);
    assert.equal(E.dom.focused, byClass(root, 'sc-again'));
    assert.deepEqual(E.dom.focusOpt, { preventScroll: true });
    E.dom.focusOpt = undefined;
    E.key('keydown', 'KeyR');                      // 任意途径重开都把焦点还给根节点
    assert.equal(E.dom.focused, root);
    assert.deepEqual(E.dom.focusOpt, { preventScroll: true });
  }
  // 运行中按 R 也一样
  byClass(root, 'sc-pause').focus();
  E.key('keydown', 'KeyR');
  assert.equal(E.dom.focused, root);
});

test('prefers-reduced-motion 被读取并上报', () => {
  const E = makeEnv({ reduced: true });
  E.sc.open();
  E.frames(30);
  assert.equal(E.sc.debug().reducedMotion, true);
  assert.deepEqual(Object.keys(E.sc.debug()).sort(), ['best', 'gamesPlayed', 'open', 'paused', 'pendingCelebrate', 'reducedMotion', 'running', 'state']);
});

console.log(`\n${passed} 项全部通过`);
