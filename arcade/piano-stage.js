// Sitting at the concert grand: the pianist's view, playing by pointer and computer keys, the live
// sheet on the piano's own music desk and a small floating toolbar. No dialog. The instrument's memory
// is pianoStudio.session() (studio.js); the piano itself is drawn by indoor-villa.js.
// Classic script; nothing runs at load.
'use strict';

const housePiano = (() => {
  const ROOM = '音乐室';
  const EYE = Object.freeze({ x: -9.15, y: 2.05, z: 0 }), TARGET = Object.freeze({ x: -7.15, y: 1.28, z: 0 });
  const FOV = .85, EASE = .45, NEAR = .25, WIDTH = 2.57, KEY_EDGE = Object.freeze({ x: -7.6, y: .9 });
  const SHEET_W = 1536, SHEET_H = 582, PAINT_MS = 1000 / 24, IDLE_MS = 4000;
  // Computer keys by physical position, so Shift can be released early without losing a note.
  const CODES = Object.freeze({
    KeyZ: -12, KeyX: -10, KeyC: -8, KeyV: -7, KeyB: -5, KeyN: -3, KeyM: -1,
    KeyA: 0, KeyS: 2, KeyD: 4, KeyF: 5, KeyG: 7, KeyH: 9, KeyJ: 11, KeyK: 12,
    KeyQ: 12, KeyW: 14, KeyE: 16, KeyR: 17, KeyT: 19, KeyY: 21, KeyU: 23, KeyI: 24,
  });
  const noteFor = (code, shift) => {
    const n = CODES[code];
    return n === undefined || n + (shift ? 1 : 0) > 24 ? null : n + (shift ? 1 : 0);
  };
  const BLACK = [1, 3, 6, 8, 10];
  const isBlack = n => BLACK.includes((n + 12) % 12);
  // What to press for note n. The home row wins where two rows overlap.
  function letterFor(n) {
    const white = isBlack(n) ? n - 1 : n;
    const code = Object.keys(CODES).find(c => CODES[c] === white);
    return code ? (isBlack(n) ? '⇧' : '') + code.slice(3) : '';
  }
  const NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
  const pitchName = n => NAMES[(n + 12) % 12] + (4 + Math.floor(n / 12));

  // ------------------------------------------------------------ camera
  const forward = () => {
    const x = TARGET.x - EYE.x, y = TARGET.y - EYE.y, l = Math.hypot(x, y);
    return { x: x / l, y: y / l, z: 0 };
  };
  // Where the pianist's eye sits for this window shape. Narrow windows move straight back along the
  // view until the whole keyboard fits; the near plane moves with it, so nothing behind gets in the way.
  function dockPose(aspect) {
    const a = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
    const f = forward();
    const depth = (KEY_EDGE.x - EYE.x) * f.x + (KEY_EDGE.y - EYE.y) * f.y;
    const pull = Math.max(0, WIDTH / 2 / (Math.tan(FOV / 2) * a) - depth);
    return { eye: { x: EYE.x - f.x * pull, y: EYE.y - f.y * pull, z: 0 }, target: { ...TARGET }, fov: FOV, pull, near: NEAR + pull, aspect: a };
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

  // ------------------------------------------------------------ picking
  const keyBoxes = () => houseIndoorVilla.keyLayout().map(k => ({ n: k.n, black: k.black,
    min: [k.x - k.length / 2, k.y - k.h / 2, k.z - k.width / 2], max: [k.x + k.length / 2, k.y + k.h / 2, k.z + k.width / 2] }));
  function enter(origin, dir, box) {
    let near = 0, far = Infinity;
    const o = [origin.x, origin.y, origin.z], d = [dir.x, dir.y, dir.z];
    for (let i = 0; i < 3; i++) {
      if (Math.abs(d[i]) < 1e-12) { if (o[i] < box.min[i] || o[i] > box.max[i]) return null; continue; }
      const a = (box.min[i] - o[i]) / d[i], b = (box.max[i] - o[i]) / d[i];
      near = Math.max(near, Math.min(a, b));
      far = Math.min(far, Math.max(a, b));
      if (near > far) return null;
    }
    return near;
  }
  // The key under a ray, or null. Black keys stand proud of the white ones and are tried first.
  function pickKey(ray, boxes = keyBoxes()) {
    for (const black of [true, false]) {
      let best = null, at = Infinity;
      for (const box of boxes) {
        if (box.black !== black) continue;
        const t = enter(ray.origin, ray.direction, box);
        if (t !== null && t < at) { at = t; best = box.n; }
      }
      if (best !== null) return best;
    }
    return null;
  }
  // Ray through a point of the window, from the camera actually on screen.
  function rayAt(x, y, pose) {
    const f = { x: pose.target.x - pose.eye.x, y: pose.target.y - pose.eye.y, z: pose.target.z - pose.eye.z };
    const l = Math.hypot(f.x, f.y, f.z);
    f.x /= l; f.y /= l; f.z /= l;
    let r = { x: -f.z, y: 0, z: f.x };
    const rl = Math.hypot(r.x, r.z) || 1;
    r = { x: r.x / rl, y: 0, z: r.z / rl };
    const u = { x: -r.z * f.y, y: r.z * f.x - r.x * f.z, z: r.x * f.y };
    const k = Math.tan(pose.fov / 2), sx = x * k * pose.aspect, sy = y * k;
    return { origin: pose.eye, direction: { x: f.x + r.x * sx + u.x * sy, y: f.y + u.y * sy, z: f.z + r.z * sx + u.z * sy } };
  }

  // ------------------------------------------------------------ state
  let opened = false, session = null, events = null, strip = null, menu = null, idleTimer = 0, album = null, albumURL = null;
  let amount = 0, pose = null, surface = null;
  const sources = new Map();      // keyboard code or pointer id -> note
  const remoteDown = new Map();   // note -> until (ms): a friend's finger on the key
  const REMOTE_MS = 240;
  function pressRemoteKey(n) {
    if (!Number.isInteger(n) || n < -12 || n > 24) return false;
    remoteDown.set(n, Date.now() + REMOTE_MS);
    return true;
  }
  const remoteHeld = n => {
    const until = remoteDown.get(n);
    if (until === undefined) return false;
    if (Date.now() < until) return true;
    remoteDown.delete(n);
    return false;
  };
  const gliding = new Set();
  const isOpen = () => opened;

  const safe = fn => { try { return fn(); } catch { return undefined; } };

  // ------------------------------------------------------------ playing
  function press(id, n) {
    if (sources.has(id)) return;
    sources.set(id, n);
    if (heldNotes.has(n)) return;
    let voice = null;
    safe(() => {
      synth ||= new AudioContext();
      synth.resume();
      voice = pianoStudio.strike(synth, n);
    });
    heldNotes.set(n, voice);
    session?.down(n);
    if (typeof companion !== 'undefined') companion.onNote?.();
  }
  function release(id) {
    const n = sources.get(id);
    if (!sources.delete(id) || [...sources.values()].includes(n)) return;
    const damper = heldNotes.get(n);
    heldNotes.delete(n);
    session?.up(n);
    if (damper) safe(() => damper.gain.setTargetAtTime(0, synth.currentTime, .055));
  }
  const releaseKeyboard = () => { for (const id of [...sources.keys()]) if (typeof id === 'string') release(id); };
  function releaseAll() {
    for (const id of [...sources.keys()]) release(id);
    gliding.clear();
  }
  function silence() {
    releaseAll();
    session?.stop();
    stopAlbum();
  }

  // ------------------------------------------------------------ computer keys
  const typing = target => !!target && (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName || '') || !!target.isContentEditable);
  function onKeyDown(e) {
    if (!opened || e.defaultPrevented || typeof desk !== 'undefined' && desk.open) return;
    // A modifier shortcut can swallow the letter's keyup.
    if (e.key === 'Meta' || e.key === 'Control' || e.key === 'Alt') return releaseKeyboard();
    if (e.code === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.repeat) return;
      if (typeof window !== 'undefined' && window.houseNet?.handleEscape?.()) return releaseAll();
      return void handleEscape();
    }
    if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing || typing(e.target) || e.code === 'Tab') return;
    // Enter and Space work the focused toolbar button; the house must not see them.
    if ((e.code === 'Enter' || e.code === 'Space') && strip?.contains?.(e.target)) return e.stopImmediatePropagation();
    // Everything else belongs to the piano: no walking, jumping, menus or camera keys.
    e.stopImmediatePropagation();
    if (e.code === 'Space' || String(e.code).startsWith('Arrow')) e.preventDefault();
    const n = noteFor(e.code, e.shiftKey);
    if (n === null) return;
    e.preventDefault();
    if (e.repeat) return;
    release(e.code);
    press(e.code, n);
  }
  const onKeyUp = e => (e.key === 'Meta' ? releaseKeyboard() : release(e.code));

  // ------------------------------------------------------------ pointer: tap and glissando
  // The key under a pointer event, or under a ray given directly.
  function pick(e) {
    if (e?.origin) return pickKey(e);
    if (!pose) return null;
    const box = surface?.getBoundingClientRect?.() || { left: 0, top: 0, width: surface?.clientWidth, height: surface?.clientHeight };
    if (!(box.width > 0 && box.height > 0)) return null;
    return pickKey(rayAt(2 * (e.clientX - box.left) / box.width - 1, 1 - 2 * (e.clientY - box.top) / box.height, pose));
  }
  function onPointerDown(e) {
    if (!opened || e.button !== 0) return;
    e.preventDefault?.();
    gliding.add(e.pointerId);
    safe(() => surface.setPointerCapture(e.pointerId));
    const n = pick(e);
    if (n !== null) press(e.pointerId, n);
  }
  function onPointerMove(e) {
    if (!gliding.has(e.pointerId)) return;
    const n = pick(e);
    if (n === (sources.get(e.pointerId) ?? null)) return;
    release(e.pointerId);
    if (n !== null) press(e.pointerId, n);
  }
  function onPointerEnd(e) {
    gliding.delete(e.pointerId);
    release(e.pointerId);
  }

  // ------------------------------------------------------------ toolbar
  function button(parent, text, action, className) {
    const el = document.createElement('button');
    el.type = 'button';
    el.textContent = text;
    if (className) el.className = className;
    el.addEventListener('click', () => { el.blur?.(); action(); });
    parent.appendChild(el);
    return el;
  }
  const controls = {};
  function wake() {
    if (!strip) return;
    strip.classList.remove('idle');
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => { if (strip && menu.hidden) strip.classList.add('idle'); }, IDLE_MS);
  }
  function stopAlbum() {
    safe(() => album?.pause());
    if (albumURL) safe(() => URL.revokeObjectURL(albumURL));
    album = albumURL = null;
  }
  function playAlbum(entry) {
    stopAlbum();
    session.stop();
    safe(() => {
      albumURL = URL.createObjectURL(entry.music);
      album = new Audio(albumURL);
      album.play()?.catch?.(() => {});
    });
  }
  function fillMenu() {
    menu.textContent = '';
    const state = session.state();
    const item = (text, action) => button(menu, text, () => { action(); toggleMenu(false); });
    for (const s of pianoStudio.SONGS) item((s.id === state.song.id ? '✓ ' : '') + s.title, () => { stopAlbum(); session.select(s.id); });
    if (state.learned) item('窗边的晨光 · 双手版', () => { stopAlbum(); session.duet(); });
    const music = typeof albums !== 'undefined' ? albums.filter(a => a.music) : [];
    for (const a of music) item('♪ ' + a.name, () => playAlbum(a));
    if (album) item('停止专辑音乐', stopAlbum);
  }
  function toggleMenu(on = menu.hidden) {
    menu.hidden = !on;
    if (on) {
      fillMenu();
      // Album songs join the list once the saved albums have been read.
      const opened = menu;
      if (typeof galleryLoaded !== 'undefined' && !galleryLoaded && typeof ensureGalleryLoaded === 'function' &&
          !window.houseGalleryRemote?.()) ensureGalleryLoaded().then(() => {
        if (galleryLoaded && menu === opened && !menu.hidden && strip) fillMenu();
      });
    }
    wake();
  }
  async function save() {
    const current = session;
    const audio = await current.exportWav();
    if (!audio || current !== session || !strip) return;
    const link = document.createElement('a');
    link.href = URL.createObjectURL(audio);
    link.download = 'Piano-' + Date.now() + '.wav';
    strip.appendChild(link);
    link.click();
    link.remove?.();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  }
  function build() {
    strip = document.createElement('div');
    strip.id = 'pianoStrip';
    const bar = document.createElement('div');
    bar.className = 'bar';
    strip.appendChild(bar);
    controls.songs = button(bar, '曲目 ▾', () => toggleMenu());
    controls.listen = button(bar, '试听', () => { stopAlbum(); session.listen(); });
    controls.guide = button(bar, '跟弹', () => { stopAlbum(); session.guide(); });
    controls.record = button(bar, '● 录制', () => { releaseAll(); stopAlbum(); session.record(); });
    controls.replay = button(bar, '回放', () => { stopAlbum(); session.replay(); });
    controls.save = button(bar, '导出 WAV', save);
    button(bar, '起身 Esc', close);
    menu = document.createElement('div');
    menu.className = 'menu';
    menu.hidden = true;
    strip.appendChild(menu);
    document.body.appendChild(strip);
  }
  function refresh() {
    if (!strip || !session) return;
    const s = session.state();
    controls.listen.textContent = s.mode === 'listen' || s.mode === 'duet' ? '停止' : '试听';
    controls.guide.textContent = s.step >= 0 ? '退出跟弹' : '跟弹';
    controls.record.textContent = s.recording ? '■ 停止' : '● 录制';
    controls.record.className = s.recording ? 'recording' : '';
    controls.replay.textContent = s.mode === 'replay' ? '停止' : '回放';
    controls.listen.disabled = controls.guide.disabled = s.recording || s.busy;
    controls.replay.disabled = controls.save.disabled = !s.hasTake || s.recording || s.busy;
    controls.record.disabled = s.busy;
  }

  // ------------------------------------------------------------ open and close
  function open() {
    if (opened || typeof scene === 'undefined' || scene !== ROOM) return false;
    if (typeof desk !== 'undefined' && desk.open) desk.close();
    if (typeof clearKeys === 'function') clearKeys();
    if (typeof window !== 'undefined') window.houseUnlockPointer?.();
    opened = true;
    pose = null;
    const mine = {};
    events = new AbortController();
    mine.signal = events.signal;
    session = pianoStudio.session({ isAlive: () => opened && !mine.signal.aborted, onChange: refresh });
    build();
    surface = typeof canvas !== 'undefined' ? canvas : null;
    const on = (target, name, fn, capture) => target?.addEventListener(name, fn, { signal: events.signal, capture });
    on(window, 'keydown', onKeyDown, true);
    on(window, 'keyup', onKeyUp, true);
    on(window, 'blur', silence);
    on(window, 'pagehide', close);
    on(window, 'pointermove', wake);
    on(document, 'visibilitychange', () => { if (document.hidden) silence(); });
    on(surface, 'pointerdown', onPointerDown);
    on(surface, 'pointermove', onPointerMove);
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) on(surface, name, onPointerEnd);
    on(window, 'pointerup', onPointerEnd);
    document.body.classList?.add('piano-docked');
    refresh();
    wake();
    return true;
  }
  function close() {
    if (!opened) return false;
    silence();                 // while the session still hears the note-ups
    opened = false;
    events.abort();
    events = null;
    clearTimeout(idleTimer);
    strip?.remove?.();
    strip = menu = null;
    session = null;
    document.body.classList?.remove('piano-docked');
    return true;
  }
  function handleEscape() {
    if (!opened) return false;
    releaseAll();
    if (menu && !menu.hidden) toggleMenu(false);
    else close();
    return true;
  }

  // ------------------------------------------------------------ the glide
  // Blends the house camera into the pianist's view and back.
  function dockCamera(cam, aspect, dt = 1 / 60) {
    const here = typeof scene !== 'undefined' && scene === ROOM;
    if (!here) { if (opened) close(); amount = 0; pose = null; return cam; }
    if (!cam || !cam.view || !cam.eyeLocal) return cam;
    const calm = typeof cameraRig !== 'undefined' && cameraRig.reducedMotion;
    const step = calm ? 1 : Math.max(0, Number.isFinite(dt) ? dt : 0) / EASE;
    amount = Math.max(0, Math.min(1, amount + (opened ? step : -step)));
    if (amount === 0) { pose = null; return cam; }
    const k = amount * amount * (3 - 2 * amount), to = dockPose(aspect);
    const mix = (a, b) => a + (b - a) * k;
    const from = cam.eyeLocal, v = cam.view;
    const eye = { x: mix(from.x, to.eye.x), y: mix(from.y, to.eye.y), z: mix(from.z, to.eye.z) };
    const target = { x: mix(from.x - v[2] * 2, to.target.x), y: mix(from.y - v[6] * 2, to.target.y), z: mix(from.z - v[10] * 2, to.target.z) };
    const fov = mix(cam.fov || FOV, FOV), near = mix(NEAR, to.near);
    pose = { eye, target, fov, aspect: to.aspect };
    const view = lookAt(eye, target);
    const proj = perspective(fov, to.aspect, near, 120);
    const cameraRotation = new Float32Array([view[0], view[4], view[8], view[1], view[5], view[9], view[2], view[6], view[10]]);
    return Object.assign({}, cam, { view, proj, viewProj: mul(proj, view), fov, tanHalfFov: Math.tan(fov / 2),
      aspect: to.aspect, cameraRotation, eyeLocal: eye, eyeWorld: eye, target });
  }

  // What one key shows: held or sounding, the next to play, or a friend's colour.
  function keyState(n) {
    const studio = typeof pianoStudio !== 'undefined' ? pianoStudio : null;
    return {
      down: (typeof heldNotes !== 'undefined' && heldNotes.has(n)) || !!studio?.lit.has(n) || remoteHeld(n),
      hint: !!session && session.state().next === n,
      friend: studio?.friend?.(n)?.color || null,
    };
  }

  // ------------------------------------------------------------ the sheet on the music desk
  function sheetModel() {
    const songs = typeof pianoStudio !== 'undefined' ? pianoStudio.SONGS : [];
    if (!session) return { seated: false, title: songs[0]?.title || '', line: '走到钢琴前按 E 坐下弹奏', mode: 'free', step: -1, time: 0, seconds: null, next: null };
    const s = session.state();
    const playing = s.mode === 'listen' || s.mode === 'replay' || s.mode === 'duet';
    return {
      seated: true, title: s.mode === 'duet' ? '窗边的晨光 · 双手版' : s.song.title, id: s.song.id, line: s.line, mode: s.mode, step: s.step,
      // Playback scrolls in 1/24 s steps; nothing else moves on its own.
      time: playing ? Math.floor(session.elapsed() * 24) / 24 : 0,
      seconds: s.recording ? Math.floor(session.elapsed()) : null,
      next: s.next,
    };
  }
  // Staff positions count white keys from middle C.
  const degree = n => 7 * Math.floor(n / 12) + [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6][((n % 12) + 12) % 12];
  function paintSheet(g, model, notes = []) {
    const W = SHEET_W, H = SHEET_H, mid = 292, gap = 14, left = 150, right = W - 290;
    g.fillStyle = '#f7eed6'; g.fillRect(0, 0, W, H);
    g.strokeStyle = '#b9915a'; g.lineWidth = 10; g.strokeRect(12, 12, W - 24, H - 24);
    const write = (text, x, y, size, color = '#2b1d14', align = 'center') => {
      g.fillStyle = color; g.font = `700 ${size}px "Songti SC", "PingFang SC", serif`;
      g.textAlign = align; g.textBaseline = 'middle';
      g.fillText(text, x, y);
    };
    write('《' + model.title + '》', W / 2, 62, 52);
    write(model.line, W / 2, 112, 28, '#7a5a3c');
    const yOf = step => mid - step * gap;
    g.strokeStyle = '#6b5340'; g.lineWidth = 2;
    for (const step of [2, 4, 6, 8, 10, -2, -4, -6, -8, -10]) { g.beginPath(); g.moveTo(50, yOf(step)); g.lineTo(right, yOf(step)); g.stroke(); }
    write('𝄞', 92, yOf(5), 112);
    write('𝄢', 92, yOf(-5), 72);
    // The notes scroll past a reading line.
    const guided = model.step >= 0, playing = model.mode === 'listen' || model.mode === 'replay' || model.mode === 'duet';
    const now = guided ? notes[model.step]?.start ?? 0 : playing ? model.time : 0;
    g.fillStyle = '#e8a93c55'; g.fillRect(left + 40, yOf(12), 46, gap * 24);
    for (let i = 0; i < notes.length; i++) {
      const a = notes[i], x = left + 63 + (a.start - now) * 170;
      if (x < left || x > right - 20) continue;
      const step = degree(a.n), y = yOf(step);
      const current = guided ? i === model.step : playing && now >= a.start && now < a.start + a.duration;
      const color = current ? '#c2571b' : (guided && i < model.step) || (playing && a.start + a.duration <= now) ? '#7ea58f' : '#2b1d14';
      g.strokeStyle = '#6b5340'; g.lineWidth = 2;
      for (let l = 12; l <= step; l += 2) { g.beginPath(); g.moveTo(x - 17, yOf(l)); g.lineTo(x + 17, yOf(l)); g.stroke(); }
      if (step === 0 || step <= -12) for (let l = step === 0 ? 0 : -12; l >= step; l -= 2) { g.beginPath(); g.moveTo(x - 17, yOf(l)); g.lineTo(x + 17, yOf(l)); g.stroke(); }
      g.fillStyle = color; g.beginPath(); g.ellipse(x, y, 13, 10, -.35, 0, Math.PI * 2); g.fill();
      g.strokeStyle = color; g.lineWidth = 3;
      const up = step < 6 && !(step <= -6);
      g.beginPath(); g.moveTo(x + (up ? 12 : -12), y); g.lineTo(x + (up ? 12 : -12), y + (up ? -56 : 56)); g.stroke();
      if (isBlack(a.n)) write('♯', x - 26, y, 30, color);
      if (model.seated) write(letterFor(a.n), x, H - 58, 34, current ? '#c2571b' : '#6b5340');
    }
    // The next key, large.
    if (model.next !== null) {
      write('下一键', W - 148, 186, 30, '#7a5a3c');
      write(letterFor(model.next), W - 148, 278, 108, '#c2571b');
      write(pitchName(model.next), W - 148, 368, 36);
    } else if (model.seconds !== null) {
      g.fillStyle = '#b8342a'; g.beginPath(); g.arc(W - 148, 220, 26, 0, Math.PI * 2); g.fill();
      write(model.seconds + ' / 60 s', W - 148, 310, 46, '#b8342a');
    } else {
      write('Z – M　低音', W - 148, 210, 28, '#7a5a3c');
      write('A – K　中音', W - 148, 260, 28, '#7a5a3c');
      write('Q – I　高音', W - 148, 310, 28, '#7a5a3c');
      write('⇧ = 升半音', W - 148, 360, 28, '#7a5a3c');
    }
  }

  // Repainted only when what it shows has changed, and never faster than 24 times a second.
  let sheet = null, texture = null, painted = '', paintedAt = -Infinity;
  function rackTexture() {
    if (typeof paint !== 'function' || typeof gl === 'undefined' || !gl) return null;
    const model = sheetModel(), key = JSON.stringify(model);
    const now = performance.now();
    if (texture && (key === painted || now - paintedAt < PAINT_MS)) return texture;
    const draw = g => paintSheet(g, model, session ? session.score() : pianoStudio.SONGS[0].notes);
    if (!texture) texture = paint(SHEET_W, SHEET_H, g => { sheet = g; draw(g); });
    else {
      draw(sheet);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sheet.canvas);
    }
    painted = key;
    paintedAt = now;
    return texture;
  }

  return Object.freeze({
    open, close, isOpen, dockCamera, pick, handleEscape, rackTexture, keyState,
    // pure parts and the live controller, for tests
    FOV, WIDTH, SHEET: Object.freeze([SHEET_W, SHEET_H]), CODES, noteFor, letterFor, dockPose, keyBoxes, pickKey, rayAt, paintSheet,
    session: () => session, held: () => sources.size, press, release, pressRemoteKey,
  });
})();
