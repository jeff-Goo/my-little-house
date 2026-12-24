'use strict';
// Outdoor town games: directory signpost, five venue entrances, the Star Post trophy plinth,
// the Post Isle reward, and score records. One MANIFEST feeds all of them.
// Nothing here touches the DOM, storage or WebGL at load time (bare-VM safe).
const houseTownGames = (() => {
  const GROUND = -1.2;
  const SIGN_R = 0.24, PLINTH_R = 0.75;
  const DOOR_RANGE = 1.1, SIGN_RANGE = 2.0, STAR_RANGE = 1.6;

  // Each game lives behind the door of a town cottage (town.js COTTAGES): `door` is the walkable
  // apron in front of it, `wall` the x of the door face. The doorway props have no colliders.
  // `ready` turns true when arcade/games/<id>/index.html exists (tools/town-games-test.mjs checks).
  // `better` says which score wins; every current game reports points, so higher.
  // `seamless` games fill the whole player, without the title bar.
  const game = (id, title, district, icon, color, accent, door, wall, glow, better, desc, extra) => Object.freeze({
    id, title, district, icon, url: `./games/${id}/index.html`, color, accent,
    door: Object.freeze({ x: door[0], z: door[1] }),
    wall, glow, better, desc, ready: true, range: DOOR_RANGE, seamless: false, ...extra,
  });
  const MANIFEST = Object.freeze([
    game('sunset-circuit', 'HAPPY RACE', '晚霞邮廊', '🏎️', '#E8643B', '#FFD46B', [-11.6, 33.5], -12.2, '#ff7a59', 'high',
      '3 条立体赛道 · 漂移氮气道具战 · 支持 1~4 人联机', { seamless: true }),
    game('liars-tavern', '骗子酒馆', '柑橘集市', '🕯️', '#A63F43', '#F4C97A', [11.7, 29], 12.3, '#ffb347', 'high',
      '烛光圆桌心理博弈 · 支持 1~4 人联机同桌戴头套对战', { range: 1.3, seamless: true }),
    game('splash-dash', '男生女生向前冲 3D', '燕尾水闸', '🌊', '#2E8EA6', '#7BF2E8', [-6.9, 40.5], -7.5, '#7fe0c3', 'high',
      '1~6人联机水上闯关 + AI 补位 · 横杆、拳套、西瓜坡与金钟', { seamless: true }),
    game('fire-ice', '冰火柴人', '玻璃果园', '🔥', '#D95D39', '#66D9FF', [7.1, 37], 7.7, '#8fc7ff', 'high',
      '12 章元素神庙 · 本地双人 / 单人切换 / 联机协作', { seamless: true }),
    game('starlight-arena', '3D 真人 CS · 砂城行动', '空艇船坞', '🎯', '#5B4BC4', '#63F7E4', [12.4, 43], 13.0, '#ffd76a', 'high',
      '正午砂城 3D 战术射击 · 5v5 爆破 / 死斗 / 急停靶场 · 支持联机', { seamless: true }),
  ]);
  const DIRECTORY = Object.freeze({ x: 3.2, z: 25.5 });
  const STAR_POST = Object.freeze({ x: 0, z: 84 });
  const POST_ISLE = Object.freeze({ x: 11.5, y: 21.8, z: 78 });
  // Places with no game: where「前往」puts the player, and what to look at from there.
  const PLACES = Object.freeze([
    { name: '星邮广场 · 荣誉与观星台', icon: '🏆', desc: '五星奖杯台：每通关一个游戏点亮一颗星', at: STAR_POST, stand: [0, 85.5] },
    { name: '萤火沼泽 · 静谧漫步区', icon: '✨', desc: '没有游戏，只有萤火和水声', at: { x: -36, z: 84 }, stand: [-34, 90] },
    { name: '浮空邮岛 · 全通彩蛋', icon: '🏝️', desc: '五个游戏全部通关后，邮岛戴上星光冠', at: POST_ISLE, stand: [10, 66] },
  ]);

  const byId = id => MANIFEST.find(m => m.id === id) || null;

  const side = m => Math.sign(m.wall);                 // +1 east of the lane, -1 west
  function groundAt(x, z) {
    if (typeof houseTownZones !== 'undefined' && typeof houseTownZones.elevation === 'function') {
      const y = houseTownZones.elevation(x, z);
      if (typeof y === 'number' && Number.isFinite(y)) return y;
    }
    return GROUND;
  }
  const still = () => typeof reducedMotion === 'function' && !!reducedMotion();

  // ------------------------------------------------------------------ scores
  const memory = new Map();        // keeps the session's records when storage is blocked
  const key = id => `arcade.${id}.v1`;
  function readScore(id) {
    try {
      const data = JSON.parse(localStorage.getItem(key(id)));
      if (data && Number.isFinite(data.best)) return { best: data.best, plays: Number.isFinite(data.plays) ? data.plays : 1 };
    } catch { /* no storage, or a damaged record */ }
    return memory.get(id) || null;
  }
  const getScores = () => Object.fromEntries(MANIFEST.map(m => [m.id, readScore(m.id)]));
  const completedCount = () => MANIFEST.filter(m => readScore(m.id)).length;

  function recordScore(id, value) {
    const m = byId(id);
    if (!m || typeof value !== 'number' || !Number.isFinite(value)) return false;
    const before = completedCount(), old = readScore(id);
    const best = !old ? value : m.better === 'low' ? Math.min(old.best, value) : Math.max(old.best, value);
    const next = { best, plays: (old?.plays || 0) + 1 };
    memory.set(id, next);
    try { localStorage.setItem(key(id), JSON.stringify(next)); } catch { /* only for now */ }
    if (before < MANIFEST.length && completedCount() === MANIFEST.length)
      toast('🌟 五星全通！浮空邮岛戴上了「星光冠」', 6000);
    return true;
  }

  // ------------------------------------------------------------------ collision, proximity, picking
  const solids = () => [
    [DIRECTORY.x, DIRECTORY.z, SIGN_R],
    [STAR_POST.x, STAR_POST.z, PLINTH_R],
  ];
  const SOLIDS = solids();
  const blocks = (x, z, r = 0.45) => SOLIDS.some(([sx, sz, sr]) => Math.hypot(x - sx, z - sz) < sr + r);

  const spots = () => [
    { id: 'directory', type: 'directory', at: DIRECTORY, range: SIGN_RANGE, stand: [DIRECTORY.x, DIRECTORY.z + 1.5],
      prompt: '按 E 查看「晚霞邮镇导览与玩法地图」' },
    ...MANIFEST.map(m => ({ id: m.id, type: 'game', at: m.door, range: m.range, stand: [m.door.x, m.door.z],
      prompt: m.ready ? `按 E 开始游玩「${m.title}」` : `按 E 看看「${m.title}」· 即将开放` })),
    { id: 'star-trophy', type: 'star', at: STAR_POST, range: STAR_RANGE, stand: PLACES[0].stand,
      prompt: `按 E 查看五星奖杯台（${completedCount()}/5）` },
  ];
  // Warm a game's HTML and scripts into the HTTP cache once the player walks within 9 m of its cottage door.
  // Never runs at startup, never touches WebGL or AudioContext, and runs at most once per game per session.
  const prefetched = new Set();
  function prefetchGame(m) {
    if (!m?.ready || prefetched.has(m.id)) return;
    if (typeof fetch !== 'function' || typeof location === 'undefined' || !/^https?:$/i.test(location.protocol)) return;
    prefetched.add(m.id);
    try {
      const base = new URL(m.url, location.href);
      fetch(base.href, { priority: 'low', credentials: 'same-origin' })
        .then(r => (r.ok ? r.text() : ''))
        .then(html => {
          if (!html) return;
          const urls = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map(x => new URL(x[1], base).href);
          let idx = 0;
          const next = () => {
            if (idx >= urls.length) return;
            const u = urls[idx++];
            fetch(u, { priority: 'low', credentials: 'same-origin' }).then(next, next);
          };
          next(); next();
        })
        .catch(() => {});
    } catch { /* offline or opaque origin */ }
  }
  function nearest(x, z) {
    if (!Number.isFinite(x) || !Number.isFinite(z) || z <= 21.5) return null;
    for (const m of MANIFEST) {
      if (!prefetched.has(m.id) && Math.hypot(x - m.door.x, z - m.door.z) <= 9) prefetchGame(m);
    }
    let best = null;
    for (const s of spots()) {
      const dist = Math.hypot(x - s.at.x, z - s.at.z);
      if (dist <= s.range && (!best || dist < best.dist)) best = { ...s, dist };
    }
    return best;
  }
  const spot = id => spots().find(s => s.id === id) || null;

  // [type, min, max, id] boxes in hall coordinates for pickScene (house.js).
  function pickBoxes() {
    const box = (id, at, half, height) => {
      const y = groundAt(at.x, at.z);
      return ['townGame', [at.x - half, y, at.z - half], [at.x + half, y + height, at.z + half], id];
    };
    // A doorway picks as a slab over the door face, the apron and the hanging sign.
    const doorway = m => {
      const y = groundAt(m.door.x, m.door.z), x = [m.wall, m.wall - side(m) * 0.85];
      return ['townGame', [Math.min(...x), y, m.door.z - 0.75], [Math.max(...x), y + 3, m.door.z + 0.75], m.id];
    };
    return [box('directory', DIRECTORY, 0.7, 3), ...MANIFEST.map(doorway),
      box('star-trophy', STAR_POST, 0.75, 2.6)];
  }

  // ------------------------------------------------------------------ actions
  function toast(text, ms = 2600) {
    if (typeof document === 'undefined' || !document.body) return;
    const el = document.createElement('div');
    el.textContent = text;
    el.setAttribute('role', 'status');
    el.style.cssText = 'position:fixed;left:50%;top:18%;transform:translateX(-50%);z-index:60;max-width:86vw;' +
      'padding:12px 22px;border-radius:14px;background:#4a2c17ee;color:#ffe9b0;font-size:17px;text-align:center;' +
      'box-shadow:0 0 24px #ffcf6e99;pointer-events:none';
    document.body.appendChild(el);
    setTimeout(() => el.remove(), ms);
  }

  function launch(id) {
    const m = byId(id);
    if (!m) return false;
    if (!m.ready) { toast(`「${m.title}」即将开放`); return false; }
    // frameEl marks the house's own player; window.open / close must never be mistaken for it.
    if (typeof frameEl === 'undefined' || typeof open !== 'function') return false;
    if (typeof window !== 'undefined') window.houseUnlockPointer?.();
    open({ game: m });
    return true;
  }

  // Put the player on a spot's stand point, looking at it.
  function travelTo(stand, at) {
    if (typeof kid === 'undefined') return false;
    if (typeof houseWarm !== 'undefined') houseWarm.flush('travel');
    const [x, z] = stand;
    if (typeof clearKeys === 'function') clearKeys();
    Object.assign(kid, { x, z, level: 0, face: Math.atan2(at.x - x, at.z - z), moving: false, seated: null, jumpY: 0, vy: 0, vx: 0, vz: 0 });
    kid.y = typeof houseLevels !== 'undefined' ? houseLevels.floorY(x, z, 0) : groundAt(x, z);
    if (typeof cameraRig !== 'undefined') { cameraRig.resetHistory?.(); cameraRig.setYaw?.(0); }
    return true;
  }

  function openDirectory() {
    if (typeof document === 'undefined') return false;
    const desk = document.getElementById('desk');
    if (!desk) return false;
    if (typeof window !== 'undefined') window.houseUnlockPointer?.();
    const make = (tag, text, parent, css) => {
      const el = document.createElement(tag);
      if (text !== null) el.textContent = text;
      if (css) el.style.cssText = css;
      parent.appendChild(el);
      return el;
    };
    const title = '晚霞邮镇导览与玩法地图';
    if (typeof sheet === 'function') sheet(title);
    else {
      desk.replaceChildren();
      make('button', '关闭 ×', desk, 'float:right').onclick = () => desk.close();
      make('h2', title, desk);
      if (!desk.open) desk.showModal();
    }
    const scores = getScores();
    make('p', `已通关 ${completedCount()}/5 · 出门向南探索各邮区`, desk, 'color:#8a6a52');
    const list = make('div', null, desk, 'display:flex;flex-direction:column;gap:8px');
    const row = (head, sub, note) => {
      const item = make('div', null, list, 'padding:10px 12px;border:1px solid #d9c19a;border-radius:12px;background:#fffaf0;color:#4b2f22');
      make('strong', head, item);
      make('div', sub, item, 'font-size:14px;margin:4px 0');
      if (note) make('div', note, item, 'font-size:13px;color:#785644');
      return make('div', null, item, 'display:flex;gap:8px;flex-wrap:wrap');
    };
    const distance = at => Math.round(Math.hypot(at.x - DIRECTORY.x, at.z - DIRECTORY.z));
    const go = (bar, stand, at) => {
      make('button', '🧭 前往', bar).onclick = () => { desk.close(); travelTo(stand, at); };
    };
    for (const m of MANIFEST) {
      const rec = scores[m.id];
      const bar = row(`${m.icon} ${m.district} · ${m.title}`, m.desc,
        `距导览牌 ${distance(m.door)} 米 · ${rec ? `★ 已通关 · 个人最佳 ${rec.best}` : '未挑战'}${m.ready ? '' : ' · 即将开放'}`);
      go(bar, spot(m.id).stand, { x: m.wall, z: m.door.z });
      const play = make('button', m.ready ? '▶ 直接开玩' : '即将开放', bar);
      play.disabled = !m.ready;
      play.onclick = () => { if (!m.ready) return; desk.close(); launch(m.id); };
    }
    for (const p of PLACES) go(row(`${p.icon} ${p.name}`, p.desc, `距导览牌 ${distance(p.at)} 米`), p.stand, p.at);
    return true;
  }

  function activate(id) {
    if (id === 'directory') return openDirectory();
    if (id === 'star-trophy') { toast(`🏆 五星奖杯台 · 已点亮 ${completedCount()}/5 颗星`); return true; }
    const m = byId(id);
    if (!m) return false;
    launch(id);
    return true;
  }

  // ------------------------------------------------------------------ drawing
  const textures = new Map();
  // Walnut signboard art. The tavern paints a candle and three fanned cards beside its name.
  // With town-landmarks.js each venue has a fixed board; the art takes its proportions.
  const board = id => typeof houseTownLandmarks !== 'undefined' ? houseTownLandmarks.sign(id) : null;
  const signTexture = m => {
    const at = board(m.id);
    return texture('sign:' + m.id, 512, at ? Math.round(512 * at.h / at.w) : 300, (c, w, h) => paintSign(m, c, w, h));
  };
  const paintSign = (m, c, w, h) => {
    c.fillStyle = '#4a2c1a'; c.fillRect(0, 0, w, h);
    c.strokeStyle = '#c8a14a'; c.lineWidth = 14; c.strokeRect(12, 12, w - 24, h - 24);
    c.textAlign = 'center'; c.textBaseline = 'middle';
    const name = `${m.icon} ${m.title.split(' · ')[0]}`;
    if (m.id !== 'liars-tavern') {
      c.fillStyle = '#ffe9b0'; c.font = `bold ${h < 260 ? 58 : 50}px sans-serif`; c.fillText(name, w / 2, h * .39, w - 48);
      c.fillStyle = m.glow; c.font = '34px sans-serif'; c.fillText(m.district, w / 2, h * .72);
      return;
    }
    const fit = h / 300;                                                          // the card art keeps its shape
    c.save(); c.translate(w * (1 - fit) / 2, 0); c.scale(fit, fit); w = 512; h = 300;
    c.fillStyle = '#f2e3c2'; c.fillRect(104, 92, 34, 88);                       // candle
    c.fillStyle = '#ffb347'; c.beginPath(); c.ellipse(121, 64, 17, 30, 0, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#fff3b0'; c.beginPath(); c.ellipse(121, 72, 8, 15, 0, 0, Math.PI * 2); c.fill();
    [-0.34, 0, 0.34].forEach((a, i) => {                                         // fanned cards
      c.save(); c.translate(340, 210); c.rotate(a);
      c.fillStyle = '#fbf3df'; c.fillRect(-36, -156, 72, 108);
      c.strokeStyle = '#7a3b2e'; c.lineWidth = 4; c.strokeRect(-36, -156, 72, 108);
      c.fillStyle = i === 1 ? '#a63f43' : '#2b1a12'; c.font = 'bold 40px serif'; c.fillText('AKQ'[i], 0, -102);
      c.restore();
    });
    c.fillStyle = '#ffe9b0'; c.font = 'bold 56px sans-serif'; c.fillText(name, w / 2, 238, w - 60);
    c.restore();
  };
  function texture(id, w, h, fn) {
    if (!textures.has(id)) textures.set(id, paint(w, h, fn));
    return textures.get(id);
  }
  const OPTS = Object.freeze({ group: 'town', layer: 'base' });
  const words = (id, lines, bg) => texture(id, 512, 192, (c, w, h) => label(c, w, h, lines, bg));
  const dirBoard = () => words('sign', [['晚霞邮镇 · 导览', 62, 70], ['按 E 打开玩法地图', 38, 142]], '#5b3a26');
  const trophyBoard = () => words('trophy', [['五星奖杯台', 80, 96]], '#49352F');
  // Warm-up (warmup.js): one painted board per step.
  function warmSteps() {
    if (typeof gl === 'undefined' || !gl || typeof paint !== 'function') return [];
    return [dirBoard, ...MANIFEST.map(m => () => signTexture(m)), trophyBoard];
  }

  const roll = a => new Float32Array([Math.cos(a),Math.sin(a),0,0, -Math.sin(a),Math.cos(a),0,0, 0,0,1,0, 0,0,0,1]);

  function draw3d() {
    if (typeof gl === 'undefined' || !gl || typeof draw !== 'function' || typeof CUBE === 'undefined') return 0;
    if ((typeof silhouetteColor !== 'undefined' && silhouetteColor) ||
        (typeof structureLog !== 'undefined' && structureLog)) return 0;
    const calm = still();
    const t = !calm && typeof clock === 'number' && Number.isFinite(clock) ? clock : 0;
    let count = 0;
    const box = (base, x, y, z, w, h, d, color, glow = 0, turn) => {
      const at = turn ? chain(base, translate(x, y, z), turn, scale(w, h, d)) : chain(base, translate(x, y, z), scale(w, h, d));
      draw(CUBE, at, rgb(color), null, glow, OPTS);
      count++;
    };
    // A painted board readable from both sides.
    const face = (base, y, z, w, h, tex) => {
      for (const [dz, a] of [[z, 0], [-z, Math.PI]]) {
        draw(QUAD, chain(base, translate(0, y, dz), rotY(a), scale(w, h, 1)), [1, 1, 1], tex, 0.4, OPTS);
        count++;
      }
    };

    // Directory signpost: timber post, brass arrows, painted board, golden lantern.
    {
      const b = translate(DIRECTORY.x, groundAt(DIRECTORY.x, DIRECTORY.z), DIRECTORY.z);
      box(b, 0, 0.1, 0, 0.5, 0.2, 0.5, '#8d7a62');
      box(b, 0, 1.35, 0, 0.18, 2.5, 0.18, '#79503C');
      box(b, 0, 1.55, 0, 1.6, 0.74, 0.22, '#B87946');
      face(b, 1.55, 0.116, 1.48, 0.62, dirBoard());
      // One arrow per game, turned toward its cottage doorway.
      MANIFEST.forEach((m, i) => {
        const turn = rotY(Math.atan2(-(m.door.z - DIRECTORY.z), m.door.x - DIRECTORY.x)), y = 2.02 + i * 0.13;
        const arm = chain(b, translate(0, y, 0), turn);
        box(arm, 0.48, 0, 0, 0.72, 0.1, 0.08, m.glow);
        box(arm, 0.87, 0, 0, 0.09, 0.09, 0.08, m.glow, 0, roll(Math.PI / 4));
      });
      box(b, 0, 2.72, 0, 0.34, 0.34, 0.34, '#FFD46B', 1);
      box(b, 0, 2.94, 0, 0.48, 0.1, 0.48, '#B87946');
    }

    // Venues (town-landmarks.js) carry their own frames, mats and lanterns: only the painted
    // face of each sign is drawn here. Without them: apron mat, lit door frame, hanging sign.
    for (const m of MANIFEST) {
      const at = board(m.id);
      if (at) {
        draw(QUAD, chain(translate(at.x, at.y, at.z), rotY(at.ry), scale(at.w, at.h, 1)), [1, 1, 1], signTexture(m), 0.4, OPTS);
        count++;
        continue;
      }
      const ground = groundAt(m.door.x, m.door.z), out = -side(m), hero = m.id === 'liars-tavern';
      const b = translate(m.wall, ground, m.door.z);       // origin at the foot of the door face
      const apron = Math.abs(m.door.x - m.wall);
      box(b, out * apron, 0.02, 0, 1.2, 0.012, 1.6, hero ? '#8a4b2a' : '#c9a778', 0.12);
      box(b, out * apron, 0.028, 0, 0.9, 0.012, 1.3, m.glow, 0.25);
      // Warm glow around the cottage door (town.js draws the door itself at z - 0.7).
      for (const z of [-1.17, -0.23]) box(b, out * 0.06, 0.92, z, 0.04, 1.68, 0.06, m.glow, 0.85);
      box(b, out * 0.06, 1.82, -0.7, 0.05, 0.07, 1.0, m.glow, 0.85);

      // Bracket at +2.75 reaching 0.7 toward the promenade; the board hangs below, facing both ways.
      box(b, out * 0.03, 2.75, 0, 0.06, 0.36, 0.2, '#2f2a2c');
      box(b, out * 0.56, 2.75, 0, 1.12, 0.06, 0.06, '#2f2a2c');
      const sway = calm ? 0 : Math.sin(t * 1.4 + m.door.z) * Math.PI / 60;
      const hang = chain(b, translate(out * 0.7, 2.75, 0), roll(sway));
      box(hang, 0, -0.335, 0, 1.04, 0.62, 0.05, '#c8a14a', 0.25);       // brass rim, bottom at +2.1
      box(hang, 0, -0.335, 0, 1.0, 0.59, 0.07, '#4a2c1a');              // walnut board
      face(hang, -0.335, 0.037, 0.97, 0.56, signTexture(m));

      if (hero) {
        // Amber lantern at the door side (z = 27.9) and a warm window glow.
        const dz = 27.9 - m.door.z;
        box(b, out * 0.12, 1.86, dz, 0.22, 0.05, 0.05, '#2f2a2c');
        box(b, out * 0.22, 1.7, dz, 0.18, 0.24, 0.18, m.glow, 1);
        box(b, out * 0.22, 1.85, dz, 0.24, 0.06, 0.24, '#2f2a2c');
        box(b, out * 0.22, 1.55, dz, 0.2, 0.04, 0.2, '#2f2a2c');
        // Lintel and sill light around the window, leaving town.js's live jewel pane clear.
        for (const y of [0.9, 2.16]) box(b, out * 0.09, y, 0.8, 0.02, 0.07, 1.1, m.glow, 0.9);
      } else {
        box(b, out * 0.1, 2.12, -0.7, 0.12, 0.12, 0.12, m.glow, 1, rotY(Math.PI / 4));   // emissive halo
      }
    }

    // Star Post: one golden star per finished game.
    const done = completedCount();
    {
      const b = translate(STAR_POST.x, groundAt(STAR_POST.x, STAR_POST.z), STAR_POST.z);
      box(b, 0, 0.16, 0, 1.3, 0.32, 1.1, '#d8c2a0');
      box(b, 0, 0.68, 0, 0.9, 0.72, 0.7, '#F2DFC0');
      face(b, 0.68, 0.356, 0.84, 0.32, trophyBoard());
      box(b, 0, 1.4, 0, 0.16, 0.72, 0.16, '#B87946');
      for (let i = 0; i < 5; i++) {
        const a = Math.PI * (i / 4), x = -Math.cos(a) * 0.82, y = 1.55 + Math.sin(a) * 0.7;
        const lit = i < done;
        for (const turn of [0, Math.PI / 4]) box(b, x, y, 0, 0.23, 0.23, 0.1, lit ? '#FFD23F' : '#6f6a74', lit ? 1 : 0, roll(turn));
      }
    }

    // All five: a golden crown of stars turning above the Post Isle.
    if (done === MANIFEST.length) {
      const b = translate(POST_ISLE.x, POST_ISLE.y + 11, POST_ISLE.z);
      for (let i = 0; i < 12; i++) {
        const a = i / 12 * Math.PI * 2 + t * 0.25;
        const size = 0.55 + (calm ? 0 : Math.sin(t * 3 + i) * 0.15);
        box(b, Math.cos(a) * 5, i % 2 * 0.8, Math.sin(a) * 5, size, size, size, '#FFD46B', 1, rotY(a));
      }
    }
    return count;
  }

  const debug = () => ({
    completed: completedCount(),
    doors: MANIFEST.map(m => ({ id: m.id, x: m.door.x, y: groundAt(m.door.x, m.door.z), z: m.door.z, ready: m.ready })),
    spots: spots().map(s => ({ id: s.id, stand: s.stand, range: s.range })),
  });

  return Object.freeze({ MANIFEST, DIRECTORY, STAR_POST, POST_ISLE, draw: draw3d, warmSteps, blocks, nearest, activate,
    pickBoxes, openDirectory, recordScore, getScores, completedCount, debug });
})();
if (typeof window !== 'undefined') window.houseTownGames = houseTownGames;
if (typeof globalThis !== 'undefined') globalThis.houseTownGames = houseTownGames;
