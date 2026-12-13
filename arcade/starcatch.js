// 团子接星星：游戏室第 7 台原创机台。纯离线 2D Canvas，开在 #desk 弹窗里。
// 不写存档、不用存储、不联网：最高分只活在本次会话的内存里。
// 一局结束若破纪录（且 > 0 分）或 ≥ 80 分，关窗回到游戏室时让 3D 星光游戏厅欢庆。
'use strict';

const starCatch = (() => {
  // ================================================================ logic（纯数据，无 DOM）
  const ROUND_SECONDS = 30;
  const CATCH_Y = 0.84;            // 团子头顶（接住线），0 = 顶，1 = 底
  const CAT_W = 0.18;              // 团子宽度（占画布宽）
  const SPEED = 0.95;              // 每秒移动的画布宽度
  const DIZZY = 0.5;               // 碰到毛线团后晕乎的秒数
  const HOP = 0.25;                // 接住后蹦一下的秒数
  const MAX_FLOATERS = 12;
  const RADIUS = { star: 0.035, fish: 0.04, yarn: 0.038 };

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  // 小而确定的伪随机（mulberry32）：同一个种子永远同一局。
  function seeded(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function fresh() {
    return {
      timeLeft: ROUND_SECONDS, elapsed: 0,
      score: 0, combo: 0, maxCombo: 0,
      x: 0.5, w: CAT_W, face: 1, target: null,
      items: [], floaters: [], nextId: 1, spawnIn: 0.5,
      caught: { star: 0, fish: 0, yarn: 0 }, missed: 0,
      dizzy: 0, hop: 0, skyGlow: 0,
      paused: false, over: false,
    };
  }

  function create(opts = {}) {
    const s = fresh();
    const rnd = typeof opts.rnd === 'function' ? opts.rnd : seeded(Number.isFinite(opts.seed) ? opts.seed : 20261213);
    Object.defineProperty(s, 'rnd', { value: rnd, writable: true, enumerable: false });
    return s;
  }

  function reset(s) {
    if (!s) return s;
    Object.assign(s, fresh());
    return s;
  }

  function togglePause(s) {
    if (s && !s.over) s.paused = !s.paused;
    return s;
  }

  // 每次接住的得分；combo 是接住后（已 +1）的连击数。
  function scoreFor(kind, combo = 1) {
    if (kind === 'star') return 10 + Math.min(Math.max(1, combo | 0) - 1, 5) * 2;
    if (kind === 'fish') return 25;
    if (kind === 'yarn') return -10;
    return 0;
  }

  function float(s, text, kind, x) {
    s.floaters.push({ text, kind, x, y: CATCH_Y - 0.07, life: 0.9, max: 0.9 });
    if (s.floaters.length > MAX_FLOATERS) s.floaters.shift();
  }

  function spawn(s, progress) {
    const r = s.rnd();
    const kind = r < 0.08 ? 'fish' : r < 0.3 ? 'yarn' : 'star';
    const rad = RADIUS[kind];
    s.items.push({
      id: s.nextId++, kind, r: rad,
      x: 0.06 + s.rnd() * 0.88, y: -rad,
      vy: (kind === 'fish' ? 0.42 : 0.3) + progress * 0.24 + s.rnd() * 0.08,
      spin: s.rnd() * Math.PI * 2,
    });
  }

  function collect(s, it) {
    if (it.kind === 'yarn') {
      const had = s.score;
      s.combo = 0;
      s.score = Math.max(0, s.score - 10);
      s.dizzy = DIZZY;
      s.caught.yarn++;
      float(s, had > 0 ? '-' + (had - s.score) : '晕～', 'yarn', it.x);
      return;
    }
    s.combo++;
    s.maxCombo = Math.max(s.maxCombo, s.combo);
    const pts = scoreFor(it.kind, s.combo);
    s.score += pts;
    s.caught[it.kind]++;
    s.hop = HOP;
    float(s, '+' + pts, it.kind, it.x);
  }

  // input: { dir: -1 | 0 | 1, target?: 0..1 }。返回同一个 s（原地推进）。
  function step(s, dt, input = {}) {
    if (!s || s.over || s.paused) return s;
    dt = Number(dt);
    if (!(dt > 0)) return s;
    dt = Math.min(dt, 0.1);
    const half = s.w / 2;

    s.elapsed = Math.min(ROUND_SECONDS, s.elapsed + dt);
    s.timeLeft = Math.max(0, s.timeLeft - dt);

    // 移动：方向键优先，否则走向拖动/点击的目标点。
    const dir = Math.sign(Number(input && input.dir) || 0);
    if (dir) s.target = null;
    else if (input && Number.isFinite(input.target)) s.target = clamp(input.target, half, 1 - half);
    const speed = SPEED * (s.dizzy > 0 ? 0.35 : 1);
    if (dir) {
      s.x += dir * speed * dt;
      s.face = dir;
    } else if (s.target !== null) {
      const d = s.target - s.x, most = speed * 1.4 * dt;
      if (Math.abs(d) <= most) { s.x = s.target; s.target = null; }
      else { s.x += Math.sign(d) * most; s.face = Math.sign(d); }
    }
    s.x = clamp(s.x, half, 1 - half);
    s.dizzy = Math.max(0, s.dizzy - dt);
    s.hop = Math.max(0, s.hop - dt);

    // 掉落物：越到后面越密、越快。
    const progress = s.elapsed / ROUND_SECONDS;
    s.spawnIn -= dt;
    for (let n = 0; s.spawnIn <= 0 && n < 3; n++) {
      spawn(s, progress);
      s.spawnIn += 0.78 - 0.3 * progress + s.rnd() * 0.22;
    }
    const keep = [];
    for (const it of s.items) {
      it.y += it.vy * dt;
      it.spin += dt * (it.kind === 'star' ? 2.4 : 1.2);
      if (it.y + it.r >= CATCH_Y && it.y - it.r <= CATCH_Y + 0.05 && Math.abs(it.x - s.x) <= half + it.r * 0.6) {
        collect(s, it);
        continue;
      }
      if (it.y - it.r > 1) {
        if (it.kind === 'star') { s.combo = 0; s.missed++; }   // 漏接星星只断连击，不扣分
        continue;
      }
      keep.push(it);
    }
    s.items = keep;

    for (const f of s.floaters) { f.life -= dt; f.y -= 0.12 * dt; }
    s.floaters = s.floaters.filter(f => f.life > 0);

    // 连击点亮星空：目标亮度随连击升高，平滑追随。
    const goal = Math.min(1, s.combo / 12);
    s.skyGlow = clamp(s.skyGlow + (goal - s.skyGlow) * Math.min(1, dt * 2.5), 0, 1);

    if (s.timeLeft <= 0) { s.over = true; s.target = null; }
    return s;
  }

  const logic = Object.freeze({ ROUND_SECONDS, create, step, togglePause, reset, scoreFor });

  // ================================================================ ui（#desk 弹窗）
  const CELEBRATE_AT = 80;
  const KEY_LEFT = ['ArrowLeft', 'KeyA'], KEY_RIGHT = ['ArrowRight', 'KeyD'];
  const FIELD = (() => {                       // 固定的背景星场
    const r = seeded(99), out = [];
    for (let i = 0; i < 70; i++) out.push({ x: r(), y: r() * 0.78, size: 0.002 + r() * 0.005, b: r(), ph: r() * 6.28, sp: 1 + r() * 2.5 });
    return out;
  })();

  let best = 0, gamesPlayed = 0, pendingCelebrate = false;
  let ui = null, state = null, raf = 0, last = 0, reduced = false;
  let pendingTarget = null, dragging = false;
  const keys = new Set();
  const holds = { left: false, right: false };
  let offs = [];
  let watcher = null;                            // MutationObserver：#desk 被别的面板接管时即时清理

  const deskEl = () => {
    if (typeof desk !== 'undefined' && desk) return desk;
    return typeof document !== 'undefined' ? document.getElementById('desk') : null;
  };
  const on = (target, type, fn, opt) => {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(type, fn, opt);
    offs.push(() => target.removeEventListener(type, fn, opt));
  };
  const el = (tag, cls, text, parent) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    if (parent) parent.appendChild(e);
    return e;
  };
  const setText = (e, v) => { if (e && e.textContent !== v) e.textContent = v; };
  const focusEl = n => { if (n && n.focus) { try { n.focus({ preventScroll: true }); } catch (err) { /* 忽略 */ } } };
  // 焦点在按钮上时，空格交给按钮原生激活（keyup 触发 click），不要抢。
  const fromButton = e => !!(e && e.target && String(e.target.tagName).toUpperCase() === 'BUTTON');
  const modified = e => !!(e && (e.ctrlKey || e.metaKey || e.altKey));
  const winObj = () => (typeof window !== 'undefined' ? window : null);

  function clearInput() {
    keys.clear();
    holds.left = holds.right = false;
    pendingTarget = null;
    dragging = false;
    if (ui) {
      if (ui.left) ui.left.classList.remove('sc-down');
      if (ui.right) ui.right.classList.remove('sc-down');
    }
  }
  const held = list => list.some(k => keys.has(k));
  const dirNow = () => (holds.right || held(KEY_RIGHT) ? 1 : 0) - (holds.left || held(KEY_LEFT) ? 1 : 0);

  function stopLoop() {
    if (raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf);
    raf = 0;
    last = 0;
  }
  function schedule() {
    if (raf || !ui || !state || state.paused || state.over) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    raf = requestAnimationFrame(frame);
  }
  const alive = () => !!ui && ui.root.isConnected !== false;

  function frame(now) {
    raf = 0;
    if (!alive()) { teardown(); return; }
    const dt = last ? clamp((now - last) / 1000, 0, 0.05) : 0;
    last = now;
    const input = { dir: dirNow() };
    if (pendingTarget !== null) { input.target = pendingTarget; pendingTarget = null; }
    logic.step(state, dt, input);
    render(now / 1000);
    sync();
    if (state.over) { finish(); return; }
    schedule();
  }

  function finish() {
    stopLoop();
    clearInput();
    gamesPlayed++;
    const record = state.score > best && state.score > 0;
    if (record) best = state.score;
    if (record || state.score >= CELEBRATE_AT) pendingCelebrate = true;
    showOver(record);
    sync();
  }

  function comment(score) {
    if (score >= 150) return '星海为你沸腾！团子骄傲地翘起了尾巴～';
    if (score >= CELEBRATE_AT) return '满天星光！游戏厅要为你放烟花啦！';
    if (score >= 40) return '接得真稳，团子开心地打了个滚。';
    if (score > 0) return '热身完成！星星还在等你，再来一局吧～';
    return '毛线团太调皮了……团子说：再试一次！';
  }

  function showOver(record) {
    const o = ui.over;
    o.replaceChildren();
    el('h3', 'sc-over-title', record ? '🎉 新纪录！' : '时间到！', o);
    const stats = el('div', 'sc-over-stats', '', o);
    el('p', 'sc-over-score', '得分 ' + state.score + ' · 本回最高 ' + best, stats);
    el('p', 'sc-over-count', '⭐ 星星 ' + state.caught.star + ' · 🐟 鱼干 ' + state.caught.fish + ' · 最长连击 ' + state.maxCombo, stats);
    el('p', 'sc-over-note', comment(state.score), stats);
    const row = el('div', 'sc-over-actions', '', o);
    const again = el('button', 'sc-btn sc-again', '↻ 再来一局', row);
    again.type = 'button';
    const back = el('button', 'sc-btn sc-home',
      pendingCelebrate ? '← 返回游戏室（去看星光欢庆！）' : '← 返回游戏室', row);
    back.type = 'button';
    // 点击由 build() 里 over 上的一次性事件委托处理，这里不再挂监听。
    o.hidden = false;
    focusEl(again);
  }

  function onOverClick(e) {
    for (let n = e && e.target; n && n !== ui.over; n = n.parentNode) {
      if (!n.classList) continue;
      if (n.classList.contains('sc-again')) { restart(); return; }
      if (n.classList.contains('sc-home')) { closeDesk(); return; }
    }
  }

  function sync() {
    if (!ui || !state) return;
    setText(ui.time, state.timeLeft.toFixed(1) + 's');
    setText(ui.score, String(state.score));
    setText(ui.combo, state.combo > 1 ? '×' + state.combo : String(state.combo));
    setText(ui.best, String(best));
    setText(ui.pause, state.paused ? '▶ 继续' : '⏸ 暂停');
    ui.pause.disabled = state.over;
    ui.root.classList.toggle('sc-is-paused', state.paused && !state.over);
  }

  function pause() {
    if (!state || state.over) return;
    logic.togglePause(state);
    clearInput();
    if (state.paused) { stopLoop(); render(0); }
    schedule();
    sync();
  }

  function restart() {
    if (!state) return;
    stopLoop();
    clearInput();
    logic.reset(state);
    if (ui) { ui.over.hidden = true; focusEl(ui.root); }
    render(0);
    sync();
    schedule();
  }

  // 失焦或切到后台：立刻停帧、清按键，自动暂停（回来后点继续）。
  function suspend() {
    if (!alive()) { teardown(); return; }
    clearInput();
    if (state && !state.over && !state.paused) logic.togglePause(state);
    stopLoop();
    render(0);
    sync();
  }

  function closeDesk() {
    const d = deskEl();
    if (d && d.open) d.close();
    else teardown();
  }

  function teardown() {
    if (watcher) { watcher.disconnect(); watcher = null; }
    stopLoop();
    clearInput();
    const list = offs;
    offs = [];
    for (const off of list) off();
    ui = null;
    if (pendingCelebrate) {
      pendingCelebrate = false;
      if (typeof gameRoomDecor !== 'undefined' && gameRoomDecor && typeof gameRoomDecor.celebrate === 'function') {
        try { gameRoomDecor.celebrate(8); } catch (err) { /* 欢庆只是锦上添花 */ }
      }
    }
  }

  function onKeyDown(e) {
    if (!alive()) { teardown(); return; }          // 面板已被替换：清理并放行给新面板
    const code = e.code;
    if (code === 'Escape') return;                 // 交给 #desk 自己关闭
    if (modified(e)) return;                       // Ctrl/Cmd/Alt 组合键留给浏览器（如 Cmd+R）
    e.stopPropagation();                           // 不漏给 3D 房间
    if (KEY_LEFT.includes(code) || KEY_RIGHT.includes(code)) {
      e.preventDefault();
      keys.add(code);
      if (state && !state.over && !state.paused) schedule();
      return;
    }
    if (code === 'Space' && fromButton(e)) return; // 按钮自己会在 keyup 时 click
    if (code === 'Space' || code === 'KeyP') {
      e.preventDefault();
      if (e.repeat) return;
      if (state && state.over) restart();
      else pause();
      return;
    }
    if (code === 'KeyR') {
      e.preventDefault();
      if (!e.repeat) restart();
    }
  }
  function onKeyUp(e) {
    if (!alive()) { teardown(); return; }
    if (e.code === 'Escape') return;
    keys.delete(e.code);                           // 修饰键按住时松开方向键也要清掉
    if (modified(e)) return;
    e.stopPropagation();
    // 按钮上的空格 keyup 才是原生激活点，不能 preventDefault。
    if ((e.code === 'Space' && !fromButton(e)) || String(e.code).startsWith('Arrow')) e.preventDefault();
  }

  function holdButton(btn, side) {
    const down = e => {
      if (e.preventDefault) e.preventDefault();
      holds[side] = true;
      if (btn.setPointerCapture && e.pointerId !== undefined) { try { btn.setPointerCapture(e.pointerId); } catch (err) { /* 没有可捕获的指针 */ } }
      btn.classList.add('sc-down');
      schedule();
    };
    const up = () => { holds[side] = false; btn.classList.remove('sc-down'); };
    on(btn, 'pointerdown', down);
    on(btn, 'pointerup', up);
    on(btn, 'pointercancel', up);
    on(btn, 'lostpointercapture', up);
    on(btn, 'contextmenu', e => e.preventDefault());
  }

  function canvasX(e) {
    const r = ui.canvas.getBoundingClientRect();
    return r.width > 0 ? clamp((e.clientX - r.left) / r.width, 0, 1) : 0.5;
  }

  function build(d) {
    const root = el('div', 'sc-root', '', d);
    root.tabIndex = -1;
    const stage = el('div', 'sc-stage', '', root);
    const canvas = el('canvas', 'sc-canvas', '', stage);
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', '团子接星星：左右移动接住星星和小鱼干，躲开毛线团');
    const panel = el('div', 'sc-panel', '', root);
    const hud = el('div', 'sc-hud', '', panel);
    const chip = (cls, name, note) => {
      const c = el('div', 'sc-chip ' + cls, '', hud);
      el('span', 'sc-label', name, c);
      const v = el('b', 'sc-value', '', c);
      if (note) el('small', 'sc-session', note, c);
      return v;
    };
    const time = chip('sc-time', '⏱ 剩余');
    const score = chip('sc-score', '⭐ 得分');
    const combo = chip('sc-combo', '✨ 连击');
    const bestEl = chip('sc-best', '🏆 本回最高', '仅本次');
    const pad = el('div', 'sc-pad', '', panel);
    const left = el('button', 'sc-btn sc-move sc-left', '◀ 左移', pad);
    const right = el('button', 'sc-btn sc-move sc-right', '右移 ▶', pad);
    left.type = right.type = 'button';
    const bar = el('div', 'sc-bar', '', panel);
    const pauseBtn = el('button', 'sc-btn sc-act sc-pause', '⏸ 暂停', bar);
    const again = el('button', 'sc-btn sc-act sc-restart', '↻ 重来', bar);
    const back = el('button', 'sc-btn sc-act sc-back', '← 返回游戏室', bar);
    pauseBtn.type = again.type = back.type = 'button';
    el('p', 'sc-tip', '← → / A D 移动 · 空格暂停 · R 重来 · 也可在星空里拖动或点击引导团子', panel);
    const over = el('div', 'sc-over', '', root);
    over.hidden = true;
    over.setAttribute('role', 'dialog');
    over.setAttribute('aria-label', '本局结算');

    ui = { root, canvas, ctx: canvas.getContext ? canvas.getContext('2d') : null,
      time, score, combo, best: bestEl, pause: pauseBtn, left, right, over };

    holdButton(left, 'left');
    holdButton(right, 'right');
    on(pauseBtn, 'click', pause);
    on(again, 'click', restart);
    on(back, 'click', closeDesk);
    on(over, 'click', onOverClick);              // 结算按钮每局重建，委托只挂一次
    on(canvas, 'pointerdown', e => {
      if (!state || state.over) return;
      if (e.preventDefault) e.preventDefault();
      dragging = true;
      pendingTarget = canvasX(e);
      if (canvas.setPointerCapture && e.pointerId !== undefined) { try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* 忽略 */ } }
      schedule();
    });
    on(canvas, 'pointermove', e => { if (dragging) pendingTarget = canvasX(e); });
    const release = () => { dragging = false; };
    on(canvas, 'pointerup', release);
    on(canvas, 'pointercancel', release);
    on(canvas, 'lostpointercapture', release);
  }

  function open(opts = {}) {
    if (ui) teardown();
    if (typeof sheet === 'function') sheet('团子接星星');
    const d = deskEl();
    if (!d) return false;
    if (typeof sheet !== 'function') {
      d.replaceChildren();
      el('h2', '', '团子接星星', d);
      if (!d.open && d.showModal) d.showModal();
    }
    clearInput();
    reduced = !!(typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);
    state = logic.create({ rnd: typeof opts.rnd === 'function' ? opts.rnd : Math.random });
    build(d);
    on(d, 'keydown', onKeyDown);
    on(d, 'keyup', onKeyUp);
    // 关窗回到游戏室：可能是 关闭 ×、← 返回、Esc。
    // 若关闭事件迟到而弹窗已被别的面板重新打开，就不理会。
    on(d, 'close', () => { if (!d.open) teardown(); });
    on(winObj(), 'blur', suspend);
    on(typeof document !== 'undefined' ? document : null, 'visibilitychange', () => { if (document.hidden) suspend(); });
    // 暂停 / 结算时没有下一帧去发现根节点脱离：别的 sheet() 一接管 #desk 就即时清理。
    if (typeof MutationObserver === 'function') {
      watcher = new MutationObserver(() => { if (ui && !alive()) teardown(); });
      watcher.observe(d, { childList: true });
    }
    focusEl(ui.root);
    render(0);
    sync();
    schedule();
    return true;
  }

  // ---------------------------------------------------------------- 绘制
  const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  function mixColor(a, b, t) {
    const A = hex(a), B = hex(b);
    return 'rgb(' + A.map((v, i) => Math.round(v + (B[i] - v) * t)).join(',') + ')';
  }

  function starPath(ctx, x, y, R, rot) {
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = rot + i * Math.PI / 5 - Math.PI / 2, rr = i % 2 ? R * 0.45 : R;
      if (i) ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
      else ctx.moveTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    }
    ctx.closePath();
  }

  function drawSky(ctx, W, H, t, g) {
    const sky = ctx.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, mixColor('#0b0a2a', '#1b1462', g));
    sky.addColorStop(1, mixColor('#26205a', '#3d2f86', g));
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, H);
    if (g > 0.02) {                              // 极光：连击越高越亮
      const colors = ['#5dffc0', '#9b7bff', '#ff8fd8'];
      for (let k = 0; k < 3; k++) {
        ctx.globalAlpha = g * (0.3 - k * 0.07);
        ctx.fillStyle = colors[k];
        const base = H * (0.16 + k * 0.08), amp = H * 0.04, thick = H * 0.07;
        const phase = reduced ? k : t * 0.6 + k * 1.7;
        ctx.beginPath();
        for (let i = 0; i <= 24; i++) {
          const x = W * i / 24, y = base + Math.sin(i / 24 * 6 + phase) * amp;
          if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
        }
        for (let i = 24; i >= 0; i--) {
          const x = W * i / 24, y = base + thick + Math.sin(i / 24 * 5 + phase * 1.2) * amp;
          ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
    const u = Math.min(W, H);
    ctx.fillStyle = '#fff8d8';
    for (const s of FIELD) {
      if (s.b > 0.45 + g * 0.55) continue;      // 连击越高，星星越多
      const tw = reduced ? 0.85 : 0.6 + 0.4 * Math.sin(t * s.sp + s.ph);
      ctx.globalAlpha = clamp((0.35 + 0.65 * g) * tw, 0.1, 1);
      ctx.beginPath();
      ctx.arc(s.x * W, s.y * H, Math.max(0.6, s.size * u * (1 + g * 0.7)), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    // 远山与草坡
    ctx.fillStyle = mixColor('#1b1840', '#2a2468', g);
    ctx.beginPath();
    ctx.moveTo(0, H);
    ctx.lineTo(0, H * 0.9);
    ctx.quadraticCurveTo(W * 0.3, H * 0.84, W * 0.55, H * 0.9);
    ctx.quadraticCurveTo(W * 0.8, H * 0.95, W, H * 0.89);
    ctx.lineTo(W, H);
    ctx.fill();
  }

  function drawItem(ctx, it, W, H, u) {
    const x = it.x * W, y = it.y * H, R = it.r * u * 1.25;
    if (it.kind === 'star') {
      ctx.save();
      ctx.shadowColor = '#ffe66d';
      ctx.shadowBlur = R * 0.8;
      ctx.fillStyle = '#ffe066';
      starPath(ctx, x, y, R, reduced ? 0 : it.spin * 0.4);
      ctx.fill();
      ctx.restore();
    } else if (it.kind === 'fish') {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(reduced ? 0 : Math.sin(it.spin) * 0.25);
      ctx.fillStyle = '#ffb347';
      ctx.beginPath();
      ctx.ellipse(0, 0, R * 1.1, R * 0.55, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(R * 0.9, 0);
      ctx.lineTo(R * 1.6, -R * 0.5);
      ctx.lineTo(R * 1.6, R * 0.5);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#5a2d0c';
      ctx.beginPath();
      ctx.arc(-R * 0.55, -R * 0.1, R * 0.12, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    } else {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(reduced ? 0 : it.spin);
      ctx.fillStyle = '#ff7eb6';
      ctx.beginPath();
      ctx.arc(0, 0, R, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#c94c86';
      ctx.lineWidth = Math.max(1, R * 0.12);
      for (const k of [-0.45, 0, 0.45]) {
        ctx.beginPath();
        ctx.arc(R * k * 1.6, 0, R * 0.95, -1.1, 1.1);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(R * 0.7, R * 0.7);
      ctx.quadraticCurveTo(R * 1.4, R * 1.2, R * 1.1, R * 1.7);
      ctx.stroke();
      ctx.restore();
    }
  }

  function drawCat(ctx, s, W, H, t) {
    const bw = s.w * W, bh = Math.min(bw * 0.72, H * 0.15);
    const hopLift = s.hop > 0 ? Math.sin((1 - s.hop / HOP) * Math.PI) * bh * (reduced ? 0.06 : 0.16) : 0;
    const cx = s.x * W, top = CATCH_Y * H - hopLift, cy = top + bh * 0.55;
    // 影子
    ctx.fillStyle = 'rgba(0,0,0,.25)';
    ctx.beginPath();
    ctx.ellipse(cx, CATCH_Y * H + bh * 1.05, bw * 0.42, bh * 0.1, 0, 0, Math.PI * 2);
    ctx.fill();
    // 尾巴
    ctx.strokeStyle = '#f39a3d';
    ctx.lineWidth = Math.max(2, bw * 0.08);
    ctx.lineCap = 'round';
    const tail = -s.face;
    ctx.beginPath();
    ctx.moveTo(cx + tail * bw * 0.4, cy + bh * 0.25);
    ctx.quadraticCurveTo(cx + tail * bw * 0.7, cy + bh * 0.1, cx + tail * bw * 0.6, cy - bh * (reduced ? 0.25 : 0.25 + 0.08 * Math.sin(t * 5)));
    ctx.stroke();
    // 身体（白）
    ctx.fillStyle = '#fffaf2';
    ctx.beginPath();
    ctx.ellipse(cx, cy, bw * 0.46, bh * 0.55, 0, 0, Math.PI * 2);
    ctx.fill();
    // 耳朵与橘色头顶
    ctx.fillStyle = '#f39a3d';
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(cx + side * bw * 0.36, cy - bh * 0.25);
      ctx.lineTo(cx + side * bw * 0.3, cy - bh * 0.78);
      ctx.lineTo(cx + side * bw * 0.1, cy - bh * 0.5);
      ctx.closePath();
      ctx.fill();
    }
    ctx.beginPath();
    ctx.ellipse(cx, cy - bh * 0.32, bw * 0.3, bh * 0.22, 0, Math.PI, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(cx + s.face * bw * 0.22, cy + bh * 0.2, bw * 0.12, bh * 0.16, 0, 0, Math.PI * 2);
    ctx.fill();
    // 脸
    const ex = bw * 0.14, ey = cy - bh * 0.05, er = Math.max(1.5, bw * 0.035);
    ctx.strokeStyle = ctx.fillStyle = '#3a2730';
    ctx.lineWidth = Math.max(1.2, bw * 0.02);
    for (const side of [-1, 1]) {
      const x = cx + side * ex;
      ctx.beginPath();
      if (s.dizzy > 0) {                          // 晕乎乎的螺旋眼
        ctx.arc(x, ey, er * 1.3, 0, Math.PI * 1.6);
        ctx.stroke();
      } else if (s.hop > 0) {                     // 开心的 ^ ^
        ctx.moveTo(x - er * 1.2, ey + er * 0.4);
        ctx.lineTo(x, ey - er * 0.8);
        ctx.lineTo(x + er * 1.2, ey + er * 0.4);
        ctx.stroke();
      } else {
        ctx.arc(x, ey, er, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.fillStyle = 'rgba(255,140,160,.55)';
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.ellipse(cx + side * bw * 0.25, ey + bh * 0.15, bw * 0.06, bh * 0.06, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = '#3a2730';
    ctx.beginPath();
    ctx.arc(cx - er, ey + bh * 0.14, er, 0, Math.PI);
    ctx.arc(cx + er, ey + bh * 0.14, er, 0, Math.PI);
    ctx.stroke();
    // 小爪：接住时举起
    ctx.fillStyle = '#fffaf2';
    const paw = s.hop > 0 ? -bh * 0.55 : bh * 0.25;
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.ellipse(cx + side * bw * 0.38, cy + paw, bw * 0.08, bh * 0.12, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    if (s.dizzy > 0) {                            // 头顶转圈的小星星
      ctx.fillStyle = '#ffe066';
      for (let i = 0; i < 3; i++) {
        const a = (reduced ? 0 : t * 6) + i * Math.PI * 2 / 3;
        starPath(ctx, cx + Math.cos(a) * bw * 0.32, top - bh * 0.3 + Math.sin(a) * bh * 0.12, Math.max(2, bw * 0.05), 0);
        ctx.fill();
      }
    }
  }

  function render(t) {
    if (!ui || !ui.ctx || !state) return;
    const c = ui.canvas, ctx = ui.ctx;
    const dpr = Math.min(2, (typeof devicePixelRatio === 'number' && devicePixelRatio) || 1);
    const W = Math.max(1, Math.round((c.clientWidth || 300) * dpr));
    const H = Math.max(1, Math.round((c.clientHeight || 240) * dpr));
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    const s = state, u = Math.min(W, H);
    drawSky(ctx, W, H, t, s.skyGlow);
    for (const it of s.items) drawItem(ctx, it, W, H, u);
    drawCat(ctx, s, W, H, t);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold ' + Math.round(u * 0.06) + 'px "Trebuchet MS", sans-serif';
    const tint = { star: '#ffe66d', fish: '#ffc46b', yarn: '#ff9fc6' };
    for (const f of s.floaters) {
      ctx.globalAlpha = clamp(f.life / f.max, 0, 1);
      ctx.fillStyle = tint[f.kind] || '#fff';
      const wob = reduced ? 0 : Math.sin(f.life * 18) * u * 0.006;
      ctx.fillText(f.text, f.x * W + wob, f.y * H);
    }
    ctx.globalAlpha = 1;
    if (s.combo >= 3) {
      ctx.fillStyle = 'rgba(255,240,180,.9)';
      ctx.font = 'bold ' + Math.round(u * 0.05) + 'px "Trebuchet MS", sans-serif';
      ctx.fillText('连击 ×' + s.combo, W / 2, H * 0.08);
    }
    if (s.paused && !s.over) {
      ctx.fillStyle = 'rgba(10,8,30,.55)';
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#fff3d6';
      ctx.font = 'bold ' + Math.round(u * 0.08) + 'px "Trebuchet MS", sans-serif';
      ctx.fillText('暂停中', W / 2, H * 0.45);
      ctx.font = Math.round(u * 0.045) + 'px "Trebuchet MS", sans-serif';
      ctx.fillText('空格 / 点「继续」接着玩', W / 2, H * 0.56);
    }
  }

  function debug() {
    return {
      open: !!ui, running: !!raf,
      paused: !!(state && state.paused), best, gamesPlayed, pendingCelebrate,
      state, reducedMotion: reduced,
    };
  }

  return Object.freeze({ open, close: closeDesk, logic, debug });
})();
