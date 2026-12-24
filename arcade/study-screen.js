'use strict';
// 书房 reading screen on the study's north wall: shelf, WeRead (native wall page in the Mac app)
// and the local reader. Nothing about it is sent to other players, and it ends any Shared TV.
const houseStudy = (() => {
  const SC = Object.freeze({ x: -0.7, y: 1.95, z: -5.655 }), SW = 3.6, SH = 2.25;
  const DOCK_FOV = 0.85, DOCK_DIST = 3.03, DOCK_EASE = 0.45, BLEED = 0.048;
  const WEREAD = 'https://weread.qq.com/';
  // 12 mm proud of the wall: the backing box sits just behind, so the two can never z-fight.
  const CUTOUT = Object.freeze({ x: SC.x, y: SC.y, z: SC.z + 0.012, w: SW, h: SH, rx: 0, ry: 0 });
  // 书境: the reading rectangle leaves the wall and sits alone in low light.
  const MOODS = Object.freeze([['dusk', '暮蓝静夜'], ['candle', '暖烛纸境'], ['forest', '林间微光']]);
  const MOOD_KEY = 'house-study-bookworld-mood';
  let bookworld = false, mood = null;
  const BAR_ROOM = 58; // CSS px kept free above and below the screen for the toolbar
  const ARROWS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']);
  const HINT_KEY = 'house-study-arrow-hint-seen';
  let hintSeen = false;

  // state: off | docking | shelf | weread | local | parked
  let state = 'off', after = 'shelf', lastView = 'shelf';
  let nativeOpened = false, openSent = false, rect = null, quad = null;
  let vp = null, vw = 0, vh = 0, ease = 0, from = null, ui = null, note = '', nativeNote = '';
  let texture = null, sheetCtx = null, painted = '';

  const bridge = () => {
    const d = typeof window !== 'undefined' ? window.houseDesktop : null;
    return d && typeof d.postMessage === 'function' ? d : null;
  };
  const nativeBridge = () => (bridge()?.native ? bridge() : null);
  const post = message => {
    const b = nativeBridge();
    if (!b) return false;
    try { b.postMessage({ url: WEREAD, ...message }); return true; } catch { return false; }
  };
  const reader = () => (typeof houseStudyReader !== 'undefined' ? houseStudyReader : null);
  const inStudy = () => typeof scene !== 'undefined' && scene === '日记室';
  const isOpen = () => state === 'docking' || state === 'shelf' || state === 'weread' || state === 'local';
  const holdsWall = () => nativeOpened;

  // Study is private: end a Shared TV before anything of it can be on the screen.
  function endSharing() {
    const b = bridge();
    if (b) { try { b.postMessage({ action: 'stopTvShare' }); } catch {} }
    if (typeof houseNet !== 'undefined' && houseNet.stopShareForPrivacy?.()) note = '已结束电视共享：书房内容不会分享给任何人';
  }
  // One native page, four possible owners. Forget the others before claiming it.
  function claimWall() {
    if (typeof houseWebRoom !== 'undefined') houseWebRoom?.releaseWall?.();
    if (typeof houseCinema !== 'undefined') houseCinema?.releaseWall?.();
    if (typeof houseStereo !== 'undefined') houseStereo?.releaseWall?.();
  }

  // ------------------------------------------------------------ camera
  function dockEye(aspect) {
    const t = Math.tan(DOCK_FOV / 2), height = (typeof window !== 'undefined' && window.innerHeight) || 700;
    const wide = SW * 1.03 / (2 * t * Math.max(0.4, aspect || 1.6));
    const tall = SH / (2 * t * Math.max(0.6, 1 - 2 * BAR_ROOM / height));
    return { x: SC.x, y: SC.y, z: SC.z + Math.min(9, Math.max(DOCK_DIST, wide, tall)) };
  }
  function lookAt(eye, target) {
    let fx = target.x - eye.x, fy = target.y - eye.y, fz = target.z - eye.z;
    const fl = Math.hypot(fx, fy, fz) || 1; fx /= fl; fy /= fl; fz /= fl;
    let rx = -fz, rz = fx;
    const rl = Math.hypot(rx, rz) || 1; rx /= rl; rz /= rl;
    const ux = -rz * fy, uy = rz * fx - rx * fz, uz = rx * fy;
    return new Float32Array([rx, ux, -fx, 0, 0, uy, -fy, 0, rz, uz, -fz, 0,
      -(rx * eye.x + rz * eye.z), -(ux * eye.x + uy * eye.y + uz * eye.z), fx * eye.x + fy * eye.y + fz * eye.z, 1]);
  }
  function dockCamera(cam, aspect, dt = 1 / 60) {
    if (!isOpen() || !inStudy() || !cam) return cam;
    if (typeof perspective !== 'function' || typeof mul !== 'function') return cam;
    const reduced = typeof cameraRig !== 'undefined' && cameraRig.reducedMotion;
    if (!from) {
      const e = cam.eyeLocal || dockEye(aspect), v = cam.view;
      from = { eye: { x: e.x, y: e.y, z: e.z },
        target: v ? { x: e.x - v[2] * 3, y: e.y - v[6] * 3, z: e.z - v[10] * 3 } : { ...SC } };
      ease = reduced ? 1 : 0;
    }
    ease = Math.min(1, ease + (Number.isFinite(dt) ? Math.max(0, dt) : 0) / DOCK_EASE);
    const k = ease * ease * (3 - 2 * ease), to = dockEye(aspect), mix = (a, b) => a + (b - a) * k;
    const eye = { x: mix(from.eye.x, to.x), y: mix(from.eye.y, to.y), z: mix(from.eye.z, to.z) };
    const target = { x: mix(from.target.x, SC.x), y: mix(from.target.y, SC.y), z: mix(from.target.z, SC.z) };
    const view = lookAt(eye, target), proj = perspective(DOCK_FOV, aspect, 0.25, 120);
    const cameraRotation = new Float32Array([view[0], view[4], view[8], view[1], view[5], view[9], view[2], view[6], view[10]]);
    return { ...cam, view, proj, viewProj: mul(proj, view), fov: DOCK_FOV, tanHalfFov: Math.tan(DOCK_FOV / 2),
      aspect, cameraRotation, eyeLocal: eye, eyeWorld: eye, target };
  }

  // ------------------------------------------------------------ projection
  function project(m, x, y, z, w, h) {
    const cw = m[3] * x + m[7] * y + m[11] * z + m[15];
    if (!(cw > 0.15)) return null;
    return { x: ((m[0] * x + m[4] * y + m[8] * z + m[12]) / cw * 0.5 + 0.5) * w,
      y: (0.5 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / cw * 0.5) * h };
  }
  function projectWallQuad(m, w, h, bleed = 0) {
    if (!m || !(w > 0 && h > 0)) return null;
    const at = (sx, sy) => project(m, SC.x + sx * (SW / 2 + bleed), SC.y + sy * (SH / 2 + bleed), SC.z, w, h);
    const bl = at(-1, -1), br = at(1, -1), tr = at(1, 1), tl = at(-1, 1);
    if (!bl || !br || !tr || !tl) return null;
    // Seen from behind or edge-on: nothing to place.
    if (!((br.x - bl.x) * (tl.y - bl.y) - (br.y - bl.y) * (tl.x - bl.x) < -400)) return null;
    return { blx: bl.x, bly: bl.y, brx: br.x, bry: br.y, trx: tr.x, try: tr.y, tlx: tl.x, tly: tl.y, viewportHeight: h };
  }
  function wallRect(q) {
    if (!q) return null;
    const xs = [q.blx, q.brx, q.trx, q.tlx], ys = [q.bly, q.bry, q.try, q.tly];
    const x = Math.round(Math.min(...xs)), y = Math.round(Math.min(...ys));
    const width = Math.round(Math.max(...xs) - x), height = Math.round(Math.max(...ys) - y);
    return width < 40 || height < 40 ? null : { x, y, width, height, viewportHeight: q.viewportHeight };
  }
  const moved = (a, b, keys, min) => !a || !b ? a !== b : keys.some(k => Math.abs(a[k] - b[k]) >= min);
  const QUAD_KEYS = ['blx', 'bly', 'brx', 'bry', 'trx', 'try', 'tlx', 'tly', 'viewportHeight'];
  // A parked quad is re-sent once it is 0.2 px from the last one SENT (so error never builds up),
  // and once more, exactly, after 100 ms without movement.
  let seenQuad = null, stillSince = 0;
  function quadDue(next, sent) {
    const at = typeof performance !== 'undefined' ? performance.now() : Date.now(), seen = seenQuad;
    seenQuad = next;
    if (!next || !sent) return !!next !== !!sent;
    const apart = (from, min) => QUAD_KEYS.some(k => Math.abs(next[k] - from[k]) >= min);
    if (!seen || apart(seen, 0.001)) stillSince = at;
    return apart(sent, 0.2 - 1e-9) || (at - stillSince >= 100 && apart(sent, 0.001));
  }
  // With __houseDeferWallQuad the room calls flushWallQuad() after gl.flush(), so the page moves with
  // its cutout, not ahead of it. Hiding (null) is never deferred.
  let pendingQuad = null;
  function sendQuad(next) {
    if (!quadDue(next, quad)) return;
    quad = next;
    pendingQuad = null;
    if (next && typeof window !== 'undefined' && window.__houseDeferWallQuad) pendingQuad = next;
    else post({ action: 'quad', quad: next });
  }
  function flushWallQuad() {
    const next = pendingQuad;
    pendingQuad = null;
    // Dropped if the page was released, hidden or re-parked in between.
    if (next && nativeOpened && next === quad) post({ action: 'quad', quad: next });
  }

  // ------------------------------------------------------------ 书境
  const reading = () => state === 'weread' || state === 'local';
  function moodIndex() {
    if (mood === null) {
      let saved = '';
      try { saved = localStorage.getItem(MOOD_KEY); } catch {}
      mood = Math.max(0, MOODS.findIndex(m => m[0] === saved));
    }
    return mood;
  }
  // Centred, golden and generous, with the toolbar's room kept at the top.
  function worldRect() {
    const W = window.innerWidth || vw || 1280, H = window.innerHeight || vh || 800;
    const width = Math.round(Math.min(1040, W * 0.84));
    let height = Math.round(Math.min(H * 0.82, 780));
    const y = Math.max(54, Math.round((H - height) / 2));
    height = Math.min(height, H - y - 8);
    return { x: Math.round((W - width) / 2), y, width, height, viewportHeight: H };
  }
  function paintWorld() {
    if (!ui) return;
    ui.world.hidden = !bookworld;
    ui.world.className = 'mood-' + MOODS[moodIndex()][0];
    document.body?.classList[bookworld ? 'add' : 'remove']('study-bookworld');
  }
  function setBookworld(on) {
    on = !!on && reading();
    if (on === bookworld) return bookworld;
    bookworld = on;
    paintWorld();
    paintBar();
    if (vp) syncWallViewport(vp, vw, vh);        // move the page now, not a frame later
    return bookworld;
  }
  function nextMood() {
    mood = (moodIndex() + 1) % MOODS.length;
    try { localStorage.setItem(MOOD_KEY, MOODS[mood][0]); } catch {}
    paintWorld();
    paintBar();
  }

  // Called every frame after the camera: keeps the DOM / native page on the screen.
  function syncWallViewport(nextVp, width, height) {
    if (!inStudy()) {
      if (isOpen()) standUp();
      if (nativeOpened && quad) sendQuad(null);
      return null;
    }
    vp = nextVp; vw = width; vh = height;
    const b = nativeBridge();
    const parkedPage = () => {
      const q = projectWallQuad(vp, vw, vh, b.cutout ? BLEED : 0);
      sendQuad(q);
      return b.cutout && q ? CUTOUT : null;
    };
    if (state === 'parked') return b && nativeOpened ? parkedPage() : null;
    if (state === 'docking') {
      if (ease < 1) return b && nativeOpened && quad ? parkedPage() : null;
      enter(after);
    }
    if (!isOpen()) return null;
    const next = bookworld ? worldRect() : wallRect(projectWallQuad(vp, vw, vh, 0));
    if (!next) return null;
    const changed = moved(next, rect, ['x', 'y', 'width', 'height'], 2);
    if (changed) { rect = next; place(); }
    if (state === 'weread' && b) {
      if (!openSent) {
        openSent = true;
        // `resume` only when the live page is ours: never resurface another screen's page.
        post({ action: 'open', rect, resume: nativeOpened, private: true, fillVideo: false });
        nativeOpened = true; quad = null;
      } else if (changed) post({ action: 'resize', rect });
    }
    return null;
  }
  function hidePage() {
    if (!nativeOpened) return;
    openSent = false; quad = null;
    post({ action: 'park', keepAudio: false, fillVideo: false, baseWidth: 1280, baseHeight: 800, quad: null });
  }

  // ------------------------------------------------------------ DOM
  const make = (tag, parent, text, cls) => {
    const n = document.createElement(tag);
    if (text !== undefined && text !== null) n.textContent = text;
    if (cls) n.className = cls;
    parent.appendChild(n);
    return n;
  };
  const button = (parent, text, fn) => {
    const b = make('button', parent, text);
    b.type = 'button';
    b.addEventListener('click', fn);
    return b;
  };
  function wire() {
    if (ui) return ui;
    const world = make('div', document.body, null, '');
    const screen = make('section', document.body, null, ''), bar = make('div', document.body, null, '');
    world.id = 'studyBookWorld'; screen.id = 'studyScreen'; bar.id = 'studyBar';
    world.hidden = screen.hidden = bar.hidden = true;
    world.setAttribute('aria-hidden', 'true');
    screen.setAttribute('aria-label', '书房阅读屏');
    bar.setAttribute('aria-label', '书房工具条');
    return (ui = { world, screen, bar });
  }
  function place() {
    if (!ui || !rect) return;
    Object.assign(ui.screen.style, { left: rect.x + 'px', top: rect.y + 'px', width: rect.width + 'px', height: rect.height + 'px' });
    ui.bar.style.top = Math.max(4, rect.y - 50) + 'px';
    if (state === 'local') reader()?.resize();
  }
  function paintBar() {
    if (!ui) return;
    ui.bar.replaceChildren();
    ui.bar.hidden = !isOpen() || state === 'docking';
    if (state === 'weread') {
      button(ui.bar, '‹ 书架', () => enter('shelf'));
      for (const [text, action] of [['←', 'back'], ['→', 'forward'], ['↻', 'reload']]) {
        button(ui.bar, text, () => { if (rect) post({ action, rect }); });
      }
    }
    if (reading()) {
      button(ui.bar, bookworld ? '✨ 退出书境 I' : '✨ 书境模式', () => setBookworld(!bookworld))
        .setAttribute('aria-pressed', String(bookworld));
      if (bookworld) button(ui.bar, '◐ ' + MOODS[moodIndex()][1], nextMood);
    }
    const status = make('span', ui.bar, nativeNote || note);
    status.setAttribute('role', 'status');
    button(ui.bar, '起身 Esc', standUp);
  }
  function diary(write) {
    if (write) { sheet('书房'); notebook(); }
    else readDiary();
  }
  function shelf() {
    const host = ui.screen;
    host.replaceChildren();
    host.className = 'study-shelf';
    make('h2', host, '书房');
    const grid = make('div', host, null, 'study-cards');
    const card = (title, hint, fn) => {
      const b = button(grid, '', fn);
      make('strong', b, title);
      make('small', b, hint);
    };
    card('微信读书', nativeBridge() ? '在墙上阅读' : '在浏览器新标签页打开', openWeRead);
    card('本地书架', 'PDF · TXT · MD，仅存本机', () => enter('local'));
    card('写日记', '记下今天的故事', () => diary(true));
    card('翻日记', '按日期或文字查找', () => diary(false));
    card('打开 Mac 图书 ↗', 'Apple Books 在屏幕外打开', () => {
      if (bridge()?.native) {
        bridge().postMessage({ action: 'reading', app: 'books', cmd: 'launch' });
        note = '已打开 Mac「图书」';
      } else note = '请在 Mac 桌面版里使用，或直接打开「图书」App';
      paintBar();
    });
  }
  function webCard() {
    const host = ui.screen;
    host.replaceChildren();
    host.className = 'study-shelf';
    make('h2', host, '微信读书');
    make('p', host, '浏览器版小屋不能内嵌微信读书。请在新标签页阅读；Mac 桌面版可直接显示在墙上。');
    const link = make('a', host, '在新标签页打开微信读书 ↗', 'study-link');
    link.href = WEREAD; link.target = '_blank'; link.rel = 'noopener noreferrer';
    button(host, '‹ 返回', () => enter('shelf'));
  }
  function openWeRead() {
    if (!isOpen()) return;
    if (!nativeBridge()) return webCard();
    enter('weread');
  }
  function enter(view) {
    if (!ui) return;
    if (view !== state && bookworld) { bookworld = false; rect = null; paintWorld(); }
    if (state === 'local' && view !== 'local') reader()?.unmount();
    if (view !== 'weread' && state === 'weread') hidePage();
    if (view === 'weread') {
      if (!nativeBridge()) view = 'shelf';
      else { claimWall(); openSent = false; }
    }
    state = view; lastView = view; nativeNote = '';
    ui.screen.hidden = view === 'weread';
    ui.screen.className = '';          // a layout class must never outlive the view it belongs to
    if (view === 'shelf') shelf();
    else if (view === 'local') {
      ui.screen.replaceChildren();
      const host = make('div', ui.screen);
      ui.screen.className = 'study-local';
      reader()?.mount(host, { onBack: () => enter('shelf') });
    } else ui.screen.replaceChildren();
    paintBar();
  }

  // ------------------------------------------------------------ open / stand up
  function open() {
    if (isOpen()) return true;
    if (!inStudy() || typeof document === 'undefined' || !document.body) return false;
    note = ''; nativeNote = '';
    endSharing();
    wire();
    after = state === 'parked' && nativeOpened ? 'weread' : lastView;
    state = 'docking'; from = null; ease = 0; rect = null; openSent = false;
    if (typeof desk !== 'undefined' && desk.open) { try { desk.close(); } catch {} }
    if (typeof clearKeys === 'function') clearKeys();
    document.body.classList.add('study-docked');
    return true;
  }
  function standUp() {
    if (!isOpen()) return false;
    const view = state === 'docking' ? after : state;
    let next = 'off';
    if (view === 'weread' && nativeOpened) {
      const b = nativeBridge();
      quad = projectWallQuad(vp, vw, vh, b?.cutout ? BLEED : 0);
      post({ action: 'park', keepAudio: false, fillVideo: false, baseWidth: 1280, baseHeight: 800, quad });
      next = 'parked';
    }
    if (state === 'local') reader()?.unmount();
    lastView = view; state = next; openSent = false; rect = null; from = null; ease = 0;
    bookworld = false; paintWorld();
    if (ui) {
      ui.screen.replaceChildren();
      ui.screen.className = '';
      ui.screen.hidden = ui.bar.hidden = true;
    }
    document.body?.classList.remove('study-docked');
    if (typeof clearKeys === 'function') clearKeys();
    if (next === 'parked' || view === 'local' && reader()?.hasBook?.()) hintOnce();
    return true;
  }
  // The first time something is left on the wall, say what the arrows do. Never again after that.
  function hintOnce() {
    if (hintSeen) return;
    hintSeen = true;
    try {
      if (localStorage.getItem(HINT_KEY)) return;
      localStorage.setItem(HINT_KEY, '1');
    } catch {}
    const text = '📖 方向键 ←/→ 翻页 · ↑/↓ 滚动';
    // A moment later the mouse is locked again, which is when pills are on screen.
    const say = () => {
      const locked = !!window.houseLook?.locked?.();
      if (!locked && typeof indoorToast === 'function') indoorToast(text);
      else window.houseAlerts?.push({ text, ttl: 4200 });
    };
    if (typeof setTimeout === 'function') setTimeout(say, 450);
  }
  // Arrows while walking about: the parked WeRead page, or the local book shown on the wall.
  function wallKey(code) {
    if (!ARROWS.has(code) || !inStudy()) return false;
    if (state === 'parked') return nativeOpened && post({ action: 'key', key: code });
    if (state === 'off' && lastView === 'local') return !!reader()?.key(code);
    return false;
  }
  // Another screen is taking the native page: forget it without closing theirs.
  function releaseWall() {
    if (!nativeOpened && state !== 'weread' && state !== 'parked') return false;
    if (nativeOpened && quad) sendQuad(null);
    nativeOpened = openSent = false; quad = null;
    if (lastView === 'weread') lastView = 'shelf';
    if (after === 'weread') after = 'shelf';
    if (state === 'parked') state = 'off';
    else if (state === 'weread') enter('shelf');
    return true;
  }
  function handleEscape() {
    if (!isOpen() || (typeof desk !== 'undefined' && desk.open)) return false;
    if (state === 'local' && reader()?.closeDrawer()) return true;
    if (bookworld) { setBookworld(false); return true; }
    standUp();
    return true;
  }
  function nativeState(s) {
    if (!nativeOpened || state !== 'weread' || !s || typeof s !== 'object') return;
    const next = s.error ? '微信读书打不开：' + String(s.error).slice(0, 120) : (s.loading ? '载入中…' : '');
    if (next !== nativeNote) { nativeNote = next; paintBar(); }
  }

  // ------------------------------------------------------------ the wall while walking around
  function wallTexture() {
    const r = reader();
    if (!r || typeof paint !== 'function') return null;
    const key = String(r.version);
    if (key === painted && texture) return texture;
    if (!texture) texture = paint(1024, 640, g => { sheetCtx = g; r.renderWallPreview(g.canvas); });
    else {
      r.renderWallPreview(sheetCtx.canvas);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sheetCtx.canvas);
    }
    painted = key;
    return texture;
  }

  function onKeyDown(e) {
    if (!isOpen() || e.metaKey || e.ctrlKey || e.altKey || e.code === 'Tab') return;
    if (typeof desk !== 'undefined' && desk.open) return;
    if (e.code === 'Escape') {
      e.preventDefault(); e.stopImmediatePropagation();
      if (!e.repeat && !(typeof houseNet !== 'undefined' && houseNet.handleEscape?.())) handleEscape();
      return;
    }
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName || '') || e.target?.isContentEditable) return;
    e.stopImmediatePropagation();
    if (e.code === 'KeyI' && reading()) { e.preventDefault(); if (!e.repeat) setBookworld(!bookworld); return; }
    if (state === 'local' && reader()?.key(e.code)) e.preventDefault();
    else if (state === 'weread' && ARROWS.has(e.code) && post({ action: 'key', key: e.code })) e.preventDefault();
  }
  if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('pagehide', () => { if (nativeOpened) post({ action: 'close' }); });
  }

  return Object.freeze({
    SCREEN: Object.freeze({ ...SC, w: SW, h: SH }), DOCK_FOV, WEREAD, dockEye, projectWallQuad,
    open, standUp, leave: standUp, openWeRead, enter, isOpen, isWallDocked: isOpen, holdsWall,
    releaseWall, handleEscape, setBookworld, CUTOUT_Z: CUTOUT.z, get bookworld() { return bookworld; }, wallKey, dockCamera, syncWallViewport, flushWallQuad, nativeState, wallTexture,
    get state() { return state; },
  });
})();
if (typeof window !== 'undefined') window.houseStudy = houseStudy;
