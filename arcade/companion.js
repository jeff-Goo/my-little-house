'use strict';
// 团子：跨房间的橘白小猫伙伴（「团子与星光游戏厅」第 2 批）。
// 纯离线 classic script：只用 room.js / view.js / house.js 提供的全局绘图原语
// （draw、chain、translate、scale、rotX、rotY、rgb、CUBE）和运行时状态（kid、scene、firstPerson…）。
// 不读写存储、不联网、不注册任何按键或事件监听；只有用户手势触发 tryPet / hit 时才惰性创建 AudioContext。
//
// 坐标：一律是「当前区域」的局部坐标（与 kid.x / kid.z 相同），绘制紧跟 drawHouse() 之后，
// 那时 U.viewProj 已经回到当前区域的 projection。
// 区域：大厅 x∈[-6.45,6.45] z∈[-22.45,20.45]（团子永不进入 z ≥ 15.5 的南端楼梯预留区）；
// 侧厢房 x∈[-11.45,11.45] z∈[-4,5.45]，门在 x = -side·12；花园门在 z = 6；
// 游戏室门在东墙 (WALL, 0)，照片厅门在西墙 (WALL, 0)。

const companion = (() => {
  // ---------------------------------------------------------------- 常量
  const FOLLOW_MIN = 2.2, FOLLOW_MAX = 4.2, FOLLOW_AT = 2.8;   // personal space
  const BACKOFF = 1.8, TOO_CLOSE = 0.9;                        // first person: step aside inside BACKOFF
  const WELCOME_S = 2.2;                                       // how long it waits to be petted
  const PET_REACH = 1.8, PET_CONE = 0.35, HIT_RADIUS = 0.9;    // cos of the half-angle "in front"
  // Furniture the player works at. Tuanzi lounges nearby instead of standing between.
  const KEEP_OUT = Object.freeze({
    音乐室: [[-10, -3, -2, 2]],                                  // grand piano and bench
    日记室: [[-0.6, 4.2, 2.6, 6], [-3.2, 1.8, -6, -3.4], [6.9, 9.4, 0.9, 3.1]], // desk; reading screen; wingback
  });
  const ENTER_WAIT = 0.6, IDLE_BEFORE_NEST = 3.2;
  const HALL_SOUTH = 15.5, HALL_SOUTH_SAFE = 15.1;     // 中心点 ≤ 15.1，身体也碰不到 15.5
  const CAT_BUDGET = 38, TOTAL_BUDGET = 55;
  const NOTE_WINDOW = 0.9, PET_TIME = 1.8;
  const ROOMS = ['大厅', '游戏室', '照片厅', '音乐室', '日记室', '编程室', '回忆馆', '花园'];
  // 与 house.js 的 wings 表一致；运行时优先读真实的 wings。
  // 两层中庭：音乐室 / 日记室 / 回忆馆 / 编程室 在二楼回廊（lv 1），团子留在一楼地面。
  const WING_TABLE = {
    音乐室: { side: -1, row: -17, lv: 1 }, 日记室: { side: 1, row: -17, lv: 1 },
    游戏室: { side: -1, row: 0, lv: 0 }, 照片厅: { side: 1, row: 12, lv: 0 },
    回忆馆: { side: -1, row: 12, lv: 1 }, 编程室: { side: 1, row: 12, lv: 1 },
  };

  const C = Object.freeze({
    cream: '#fff3e0', creamShade: '#f3dfc2', orange: '#f29a46', orangeDeep: '#de7f2c',
    pink: '#ff9fb6', nose: '#f2708f', blush: '#ffbfcc', eye: '#2b1f2c', shine: '#ffffff',
    muzzle: '#fffaf2', whisker: '#c9b49a', heart: '#ff6fa5', heartHi: '#ffb0cd',
    zzz: '#cfe4ff', note: '#ffd86b',
  });

  // ---------------------------------------------------------------- 小工具
  const fin = v => typeof v === 'number' && Number.isFinite(v);
  const clampN = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const lerp = (a, b, k) => a + (b - a) * k;
  const wallX = () => { try { return fin(WALL) ? WALL : 13.2; } catch { return 13.2; } };
  let motion = null;
  try {
    motion = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  } catch { motion = null; }
  const reduced = () => !!(motion && motion.matches);
  const rotZ = a => {
    const c = Math.cos(a), s = Math.sin(a);
    return new Float32Array([c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  };
  const colorCache = new Map();
  const col = hex => {
    let v = colorCache.get(hex);
    if (!v) { v = rgb(hex); colorCache.set(hex, v); }
    return v;
  };

  // ---------------------------------------------------------------- 读取宿主状态（全部容错）
  const theKid = () => { try { return typeof kid !== 'undefined' && kid && fin(kid.x) && fin(kid.z) ? kid : null; } catch { return null; } };
  const isFirst = () => { try { return typeof firstPerson !== 'undefined' && !!firstPerson; } catch { return false; } };
  const inAlbum = () => { try { return typeof inRoom === 'function' && !!inRoom(); } catch { return false; } };
  function hardPaused() {
    try {
      return (typeof menuOpen !== 'undefined' && !!menuOpen) || (typeof playing !== 'undefined' && !!playing) ||
        (typeof switching !== 'undefined' && !!switching) || (typeof shown !== 'undefined' && shown >= 0);
    } catch { return true; }
  }
  function deskEl() {
    try {
      if (typeof desk !== 'undefined' && desk) return desk;
      return typeof document !== 'undefined' && document.getElementById ? document.getElementById('desk') : null;
    } catch { return null; }
  }
  const deskOpen = () => { const d = deskEl(); return !!(d && d.open); };
  function pianoPanel() {
    if (typeof housePiano !== 'undefined' && housePiano.isOpen()) return S.room === '音乐室';
    const d = deskEl();
    try { return !!(d && d.open && d.classList && d.classList.contains('instrument')) && S.room === '音乐室'; } catch { return false; }
  }
  function currentRoom() {
    try {
      if (typeof scene === 'string' && scene) return scene;
    } catch { /* 没有 scene：只有游戏室 / 照片厅 */ }
    const k = theKid();
    return k && k.x > wallX() ? '照片厅' : '游戏室';
  }
  function areaOf(room) {
    try {
      if (room === '大厅') return typeof hall !== 'undefined' ? hall : null;
      return typeof wings !== 'undefined' && Array.isArray(wings) ? wings.find(r => r.name === room) || null : null;
    } catch { return null; }
  }
  function wingInfo(room) {
    const a = areaOf(room);
    if (a && fin(a.side) && fin(a.row)) return { side: a.side, row: a.row, lv: fin(a.y) && a.y > 0 ? 1 : 0 };
    return WING_TABLE[room] || null;
  }

  // ---------------------------------------------------------------- 可站立判断
  const POTS = [-21, -8, 6, 18];
  function fallbackInterior(room, x, z) {
    const W = wallX();
    if (room === '大厅') return Math.abs(x) <= 6.45 && z >= -22.45 && z <= 20.45;
    if (room === '游戏室') return x >= -W + 0.6 && x <= W - 0.55 && z >= -10.2 && z <= 5.4;
    if (room === '照片厅') return x >= W + 0.55 && x <= W + 15.5 && z >= -4.2 && z <= 5.4;
    return Math.abs(x) <= 11.45 && z >= -4 && z <= 5.45 && !(Math.abs(x) < 2.1 && z < -1.6);
  }
  const levels = () => { try { return typeof houseLevels !== 'undefined' ? houseLevels : null; } catch { return null; } };
  function standable(room, x, z) {
    if (!fin(x) || !fin(z) || !ROOMS.includes(room)) return false;
    if (room === '大厅') {
      if (z > HALL_SOUTH_SAFE) return false;                       // 楼梯预留区：严格禁入
      if (POTS.some(r => Math.abs(z - r) < 1.15 && Math.abs(Math.abs(x) - 5.6) < 1.15)) return false;
      // 团子不上楼梯、不上回廊：只在一楼平地上走（楼梯脚下与扶手都算禁区）。
      const L = levels();
      if (L && (!L.walkable(x, z, 0) || L.onStair(x, z) || Math.abs(L.floorY(x, z, 0)) > 1e-6)) return false;
      if (!L && Math.abs(x) > 2.2 && Math.abs(x) < 4.8 && z > -19.3 && z < -8.7) return false;
    }
    if (room === '音乐室' && Math.abs(x) < 2.35 && z < -1.4) return false;   // 钢琴与琴凳四周再留一点
    if (KEEP_OUT[room]?.some(([x0, x1, z0, z1]) => x > x0 && x < x1 && z > z0 && z < z1)) return false;
    const area = areaOf(room);
    if (typeof interior === 'function' && area) {
      try { return !!interior(area, x, z); } catch { /* 回退到内置规则 */ }
    }
    return fallbackInterior(room, x, z);
  }
  const ok = (x, z) => standable(S.room, x, z);

  // ---------------------------------------------------------------- 窝点（小剧场）
  // x,z,y：团子最终窝着的位置；ax,az：地面上走过去的落脚点（必须可站立）；face：朝向。
  const W0 = wallX();
  const SPOTS = Object.freeze({
    游戏室: Object.freeze({ x: -11.2, z: -9.1, y: 0.62, ax: -11.2, az: -7.75, face: 0, show: 'purr' }),
    音乐室: Object.freeze({ x: -2.7, z: -2.1, y: 0, ax: -2.7, az: -1.2, face: 0.55, show: 'music' }),
    日记室: Object.freeze({ x: -7.95, z: -1.75, y: 0.04, ax: -7.95, az: -0.95, face: 0.35, show: 'sleep' }),
    花园: Object.freeze({ x: -3.55, z: 3.35, y: 0, ax: -3.55, az: 3.35, face: Math.atan2(-1.05, -0.85), show: 'ladybug' }),
    大厅: Object.freeze({ x: 1.3, z: -11, y: 0, ax: 1.3, az: -11, face: -0.6, show: 'roll' }),
    编程室: Object.freeze({ x: 9.9, z: -3.2, y: 0, ax: 9.9, az: -3.2, face: -2.5, show: 'groom' }),
    回忆馆: Object.freeze({ x: -10.2, z: -3.2, y: 0, ax: -10.2, az: -3.2, face: 2.5, show: 'groom' }),
    照片厅: Object.freeze({ x: W0 + 1.3, z: 4.3, y: 0, ax: W0 + 1.3, az: 4.3, face: 2.4, show: 'groom' }),
  });
  const LADYBUG = { x: -4.6, z: 2.5 };

  // 门口：从门洞内侧一点点开始，沿 (dx,dz) 方向跑进房间。
  function doorOf(room, from) {
    const W = wallX();
    if (room === '游戏室') return { x: W - 0.6, z: 0, dx: -1, dz: 0 };
    if (room === '照片厅') return { x: W + 0.6, z: 0, dx: 1, dz: 0 };
    if (room === '花园') return { x: 0, z: 5.4, dx: 0, dz: -1 };
    if (room !== '大厅') {
      const w = wingInfo(room);
      const s = w ? w.side : 1;
      return { x: -s * 11.4, z: 0, dx: s, dz: 0 };
    }
    const hallDoor = name => {
      if (name === '花园') return { x: 0, z: -22.4, dx: 0, dz: 1 };
      const w = wingInfo(name);
      // 从二楼下来的：团子在同侧楼梯脚下等。
      if (w && w.lv === 1) return { x: w.side * 3.6, z: -8.3, dx: 0, dz: 1 };
      return w ? { x: w.side * 6.4, z: w.row, dx: -w.side, dz: 0 } : null;
    };
    const k = theKid();
    const known = hallDoor(from);
    if (known && (!k || Math.hypot(k.x - known.x, k.z - known.z) < 6)) return known;
    let best = known || hallDoor('游戏室'), bd = Infinity;
    if (k) for (const name of ['花园', ...Object.keys(WING_TABLE)]) {
      const d = hallDoor(name), dist = Math.hypot(k.x - d.x, k.z - d.z);
      if (dist < bd) { bd = dist; best = d; }
    }
    return best;
  }

  // ---------------------------------------------------------------- 状态（只在内存里）
  const S = {
    room: '', x: 0, z: 0, y: 0, face: Math.PI, mode: 'enter', visible: false,
    enterWait: 0, entering: false, enterRun: 0, from: '',
    idle: 0, stuck: 0, chasing: false, perch: 0, spot: null,
    t: 0, walk: 0, moving: false, petUntil: -1, lastPurr: -9, lastNote: -9, notes: 0,
    hearts: [], drawCount: 0, catDraws: 0, albumHidden: false,
  };

  // ---------------------------------------------------------------- 联机：大家看到房主的同一只团子
  let remote = null;                 // the host's cat, or null: this player's own cat
  const exportState = () => {
    const cm = v => Math.round(v * 100) / 100;
    return { room: S.visible ? S.room : '', x: cm(S.x), z: cm(S.z), y: cm(S.y), face: cm(S.face), petting: S.t < S.petUntil };
  };
  function applyRemoteState(s) {
    const had = remote;
    remote = s && ROOMS.includes(s.room) && [s.x, s.z, s.face].every(fin)
      ? { room: s.room, x: s.x, z: s.z, y: fin(s.y) ? s.y : 0, face: s.face, petting: !!s.petting } : null;
    if (had && !remote && S.mode === 'sit') { S.mode = 'follow'; S.chasing = false; }   // released: its own cat again
  }
  // Glide toward where the host's cat is; a long way off (another room, a doorway) it simply appears there.
  function followRemote(dt) {
    const far = !S.visible || Math.hypot(remote.x - S.x, remote.z - S.z) > 4;
    const k = far ? 1 : Math.min(1, dt * 8);
    const dx = (remote.x - S.x) * k, dz = (remote.z - S.z) * k;
    S.x += dx; S.z += dz; S.y += (remote.y - S.y) * k;
    const turn = remote.face - S.face;
    S.face += Math.atan2(Math.sin(turn), Math.cos(turn)) * Math.min(1, dt * 10);
    S.walk += Math.hypot(dx, dz) * 9;
    S.moving = !far && Math.hypot(remote.x - S.x, remote.z - S.z) > 0.03;
    if (remote.petting && S.t >= S.petUntil) S.petUntil = S.t + 0.3;
    S.visible = true; S.entering = false; S.mode = 'sit'; S.perch = 0; S.spot = null; S.idle = 0; S.stuck = 0;
  }

  // ---------------------------------------------------------------- 行为
  function enterRoom(roomName, from) {
    if (!ROOMS.includes(roomName)) return false;
    S.from = typeof from === 'string' ? from : S.room;
    S.room = roomName;
    S.mode = 'enter'; S.entering = true; S.enterWait = ENTER_WAIT; S.enterRun = 0;
    S.visible = false; S.moving = false; S.perch = 0; S.spot = null; S.y = 0;
    S.idle = 0; S.stuck = 0; S.chasing = false; S.hearts.length = 0; S.petUntil = -1;
    if (toastEl) toastEl.classList.remove('tuanzi-toast--show');
    if (typeof clearTimeout === 'function') clearTimeout(toastTimer);
    return true;
  }

  // The strip between the camera and the kid, whichever way the camera orbits.
  const inBand = (x, z, k) => {
    if (isFirst()) return false;
    const yaw = typeof cameraRig !== 'undefined' ? cameraRig.yaw : 0;
    const s = Math.sin(yaw), c = Math.cos(yaw), dx = x - k.x, dz = z - k.z;
    const toward = dx * s + dz * c;
    return Math.abs(dx * c - dz * s) < 1.1 && toward > 0.4 && toward < 4.5;
  };

  function faceToward(dx, dz, dt, rate = 10) {
    if (Math.abs(dx) + Math.abs(dz) < 1e-6) return;
    const turn = Math.atan2(dx, dz) - S.face;
    S.face += Math.atan2(Math.sin(turn), Math.cos(turn)) * Math.min(1, dt * rate);
  }

  // 朝 (tx,tz) 走一步；碰到障碍就沿轴滑动；完全走不动时累计 stuck。到达返回 true。
  function moveToward(tx, tz, speed, dt) {
    const dx = tx - S.x, dz = tz - S.z, d = Math.hypot(dx, dz);
    if (d < 0.06) { S.moving = false; return true; }
    const step = Math.min(d, speed * dt), nx = S.x + dx / d * step, nz = S.z + dz / d * step;
    let moved = true;
    if (ok(nx, nz)) { S.x = nx; S.z = nz; }
    else if (Math.abs(dx) > 1e-4 && ok(nx, S.z)) S.x = nx;
    else if (Math.abs(dz) > 1e-4 && ok(S.x, nz)) S.z = nz;
    else moved = false;
    if (moved) { faceToward(dx, dz, dt); S.walk += step * 9; S.stuck = 0; S.moving = true; }
    else { S.stuck += dt; S.moving = false; }
    return false;
  }

  function followPoint(k) {
    const d = Math.hypot(S.x - k.x, S.z - k.z);
    const base = d > 0.01 ? Math.atan2(S.x - k.x, S.z - k.z) : Math.PI;
    const offs = [0, 0.45, -0.45, 0.9, -0.9, 1.4, -1.4, 2, -2, 2.6, -2.6, Math.PI];
    const garden = S.room === '花园';
    for (const strict of garden ? [true, false] : [false]) {
      for (const R of [FOLLOW_AT, 2.4, 3.6]) {
        for (const o of offs) {
          const a = base + o, x = k.x + Math.sin(a) * R, z = k.z + Math.cos(a) * R;
          if (strict && Math.abs(x) < 1.2) continue;               // 花园踏石主路让给小主人
          if (ok(x, z) && !inBand(x, z, k)) return { x, z };
        }
      }
    }
    return null;
  }

  function dodgePoint(k) {
    const side = Math.sign(S.x - k.x) || 1;
    // Level with the player first: stepping sideways while falling behind stays in the shot.
    const cands = [[k.x + side * 2.4, k.z - 0.2], [k.x - side * 2.4, k.z - 0.2], [k.x + side * 2.4, S.z],
      [k.x - side * 2.4, S.z], [k.x, k.z - 2.6], [k.x + side * 2.4, k.z - 1.4]];
    for (const [x, z] of cands) if (ok(x, z) && !inBand(x, z, k)) return { x, z };
    const sp = SPOTS[S.room];
    return { x: sp.ax, z: sp.az };
  }

  function placeAtDoor() {
    const door = doorOf(S.room, S.from);
    let placed = false;
    for (let s = 0; s <= 2.6 && door; s += 0.2) {
      const x = door.x + door.dx * s, z = door.z + door.dz * s;
      if (ok(x, z)) { S.x = x; S.z = z; placed = true; break; }
    }
    if (!placed) { const sp = SPOTS[S.room]; S.x = sp.ax; S.z = sp.az; }
    S.face = door ? Math.atan2(door.dx, door.dz) : 0;
    S.y = 0; S.visible = true;
  }

  const spotUsable = (sp, k) => ok(sp.ax, sp.az) && !inBand(sp.ax, sp.az, k) && Math.hypot(sp.ax - k.x, sp.az - k.z) >= FOLLOW_MIN;

  // Is Tuanzi reasonably in front of the player (not behind, not to the far side)?
  const facing = (k, d) => d < 0.35 ||
    ((S.x - k.x) * Math.sin(k.face || 0) + (S.z - k.z) * Math.cos(k.face || 0)) / d >= PET_CONE;
  // The player walked up, stopped and is looking: wait a moment to be petted, then give them room.
  const welcomed = (k, d) => !k.moving && S.idle < WELCOME_S && d >= TOO_CLOSE && d <= PET_REACH && facing(k, d);

  function setSpotPose(sp) {
    // 在落脚点与窝点之间插值（豆袋这种高处会轻轻一跳）
    const p = S.perch, lift = sp.y > 0.2 && !reduced() ? Math.sin(p * Math.PI) * 0.28 : 0;
    S.x = lerp(sp.ax, sp.x, p); S.z = lerp(sp.az, sp.z, p); S.y = sp.y * p + lift;
  }

  function tick(dt) {
    dt = fin(dt) ? clampN(dt, 0, 0.1) : 0;
    if (hardPaused()) { S.moving = false; return; }
    const k = theKid();
    if (!k) return;
    S.t += dt;
    for (const h of S.hearts) h.age += dt;
    while (S.hearts.length && S.hearts[0].age > h0Life()) S.hearts.shift();
    if (inAlbum()) { S.albumHidden = true; S.moving = false; return; }
    const name = currentRoom();
    if (S.albumHidden) {
      S.albumHidden = false;
      S.idle = 0;                                                  // 看相册时小主人可能一直在走：先跟上，别马上回窝
      if (S.mode === 'stroll') S.mode = 'follow';
      if (name === S.room && !ok(S.x, S.z) && S.perch === 0) enterRoom(name, S.room);
    }
    if (name !== S.room) enterRoom(name, S.room);
    if (remote && remote.room === name) { followRemote(dt); return; }
    if (deskOpen()) { S.moving = false; return; }                  // 音乐面板的节拍动效由 onNote + draw 呈现

    if (S.entering) {
      if (S.enterWait > 0) {
        S.enterWait -= dt;
        if (S.enterWait > 0) return;
        placeAtDoor();
      }
      S.enterRun += dt;
      const d = Math.hypot(S.x - k.x, S.z - k.z);
      const target = followPoint(k) || { x: SPOTS[S.room].ax, z: SPOTS[S.room].az };
      const arrived = moveToward(target.x, target.z, 4.2, dt);
      if (arrived || (d >= FOLLOW_MIN && d <= FOLLOW_MAX && !inBand(S.x, S.z, k)) || S.enterRun > 3 || S.stuck > 0.5) {
        S.entering = false; S.mode = 'follow'; S.stuck = 0; S.chasing = false;
      }
      return;
    }

    const fp = isFirst(), d = Math.hypot(S.x - k.x, S.z - k.z);
    if (k.moving) S.idle = 0; else S.idle += dt;

    if (S.t < S.petUntil) { faceToward(k.x - S.x, k.z - S.z, dt, 6); S.moving = false; return; }

    // 离开窝点：先从豆袋上跳下来，回到落脚点再说
    if (S.perch > 0 && S.mode !== 'nest' && S.spot) {
      S.perch = Math.max(0, S.perch - dt * 2.4);
      setSpotPose(S.spot);
      if (S.perch === 0) S.spot = null;
      return;
    }

    // 第一人称：离得太近就轻轻让开（窝着打盹时只要不贴脸就不挪窝）
    if (fp && d < BACKOFF && !welcomed(k, d) && !(S.mode === 'nest' && d >= TOO_CLOSE)) {
      const ax = d > 0.01 ? (S.x - k.x) / d : Math.sin(k.face || 0), az = d > 0.01 ? (S.z - k.z) / d : Math.cos(k.face || 0);
      if (S.mode === 'nest') S.mode = 'follow';
      moveToward(k.x + ax * FOLLOW_AT, k.z + az * FOLLOW_AT, 2, dt);
      if (S.stuck > 0.4) { S.stuck = 0; moveToward(k.x - az * FOLLOW_AT, k.z + ax * FOLLOW_AT, 2, dt); }
      return;
    }
    if (!fp && inBand(S.x, S.z, k)) {                              // 第三人称：别挡在镜头与小主人之间
      if (S.mode === 'nest' && S.perch > 0) { S.mode = 'follow'; return; }
      S.mode = 'dodge';
      const p = dodgePoint(k);
      moveToward(p.x, p.z, 6.5, dt);
      return;
    }
    if (S.mode === 'dodge') { S.mode = 'follow'; S.chasing = false; }

    if (k.moving && (S.mode === 'stroll' || (S.mode === 'nest' && d > FOLLOW_MAX))) {
      S.mode = 'follow'; S.chasing = false;
    }

    if (S.mode === 'follow') {
      if (d > FOLLOW_MAX || d < FOLLOW_MIN || !ok(S.x, S.z)) S.chasing = true;
      if (welcomed(k, d)) S.chasing = false;
      if (S.chasing) {
        const p = followPoint(k);
        if (!p) { S.mode = 'stroll'; S.chasing = false; }
        else {
          const speed = d > 6 ? 9.5 : d > FOLLOW_MAX ? 5.6 : 2.6;
          if (moveToward(p.x, p.z, speed, dt) || (Math.hypot(S.x - p.x, S.z - p.z) < 0.15)) S.chasing = false;
          if (S.stuck > 0.6) { S.stuck = 0; S.chasing = false; S.mode = 'stroll'; }
        }
      } else {
        S.moving = false;
        faceToward(k.x - S.x, k.z - S.z, dt, 2);
      }
      if (!k.moving && S.idle > IDLE_BEFORE_NEST && spotUsable(SPOTS[S.room], k)) { S.mode = 'stroll'; S.chasing = false; }
      return;
    }

    if (S.mode === 'stroll') {
      const sp = SPOTS[S.room];
      if (inBand(sp.ax, sp.az, k)) { S.moving = false; return; }   // 窝点正好挡镜头：原地等一等
      if (moveToward(sp.ax, sp.az, 1.3, dt)) { S.mode = 'nest'; S.spot = sp; S.perch = 0; }
      else if (S.stuck > 1) { S.stuck = 0; S.mode = 'sit'; }
      return;
    }

    if (S.mode === 'nest' && S.spot) {
      if (S.perch < 1) { S.perch = Math.min(1, S.perch + dt * (reduced() ? 3 : 2.2)); setSpotPose(S.spot); }
      faceToward(Math.sin(S.spot.face), Math.cos(S.spot.face), dt, 3);
      S.moving = false;
      return;
    }

    if (S.mode === 'sit' && k.moving && d > FOLLOW_MAX) { S.mode = 'follow'; S.chasing = true; }
    S.moving = false;
  }

  // ---------------------------------------------------------------- 抚摸、音符
  const h0Life = () => reduced() ? 1.6 : 1.5;
  const canInteract = () => !hardPaused() && !deskOpen() && !inAlbum() && S.visible && !S.entering &&
    S.room === currentRoom();

  let audio = null, lastToast = -1, toastEl = null, toastTimer = 0;
  function purr() {
    if (S.t - S.lastPurr < 0.8) return false;
    let AC = null;
    try {
      AC = typeof AudioContext === 'function' ? AudioContext
        : typeof webkitAudioContext === 'function' ? webkitAudioContext : null;   // eslint-disable-line no-undef
    } catch { AC = null; }
    if (!AC) return false;
    try {
      audio = audio || new AC();
      if (audio.state === 'suspended' && typeof audio.resume === 'function') {
        const p = audio.resume();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      }
      const t0 = audio.currentTime || 0;
      const rumble = audio.createOscillator(), lfo = audio.createOscillator();
      const depth = audio.createGain(), amp = audio.createGain(), env = audio.createGain();
      const soft = audio.createBiquadFilter();
      rumble.type = 'sawtooth'; rumble.frequency.value = 46;
      lfo.type = 'sine'; lfo.frequency.value = 23;
      depth.gain.value = 0.5; amp.gain.value = 0.5;
      soft.type = 'lowpass'; soft.frequency.value = 240;
      lfo.connect(depth); depth.connect(amp.gain);
      rumble.connect(amp); amp.connect(soft); soft.connect(env); env.connect(audio.destination);
      const g = env.gain;
      g.setValueAtTime(0, t0);
      g.linearRampToValueAtTime(0.07, t0 + 0.22);
      g.linearRampToValueAtTime(0.025, t0 + 0.7);
      g.linearRampToValueAtTime(0.06, t0 + 0.95);
      g.linearRampToValueAtTime(0, t0 + 1.6);
      rumble.start(t0); lfo.start(t0);
      rumble.stop(t0 + 1.7); lfo.stop(t0 + 1.7);
      S.lastPurr = S.t;
      return true;
    } catch { return false; }
  }

  const LINES = {
    大厅: '团子在花瓣小径上打了个滚，呼噜呼噜～',
    游戏室: '团子眯起眼睛，在豆袋边蹭蹭你的手 ♡',
    照片厅: '团子轻轻用头顶了顶你的手心 ♡',
    音乐室: '团子竖起尾巴：再弹一首嘛～',
    日记室: '团子半睁开眼，又满足地呼噜起来 ♡',
    编程室: '团子把爪子搭在你手上：休息一下吧～',
    回忆馆: '团子安静地靠着你，一起看回忆 ♡',
    花园: '团子沾着草香，开心地喵了一声～',
  };
  function toast(msg) {
    try {
      if (typeof document === 'undefined' || !document.body || typeof document.createElement !== 'function') return false;
      if (!toastEl) {
        toastEl = document.createElement('div');
        toastEl.className = 'tuanzi-toast';
        toastEl.setAttribute('role', 'status');
        toastEl.setAttribute('aria-live', 'polite');
        document.body.appendChild(toastEl);
      }
      toastEl.textContent = msg;
      toastEl.classList.remove('tuanzi-toast--show');
      void toastEl.offsetWidth;                                    // 让入场动画可以重播
      toastEl.classList.add('tuanzi-toast--show');
      if (typeof clearTimeout === 'function') clearTimeout(toastTimer);
      if (typeof setTimeout === 'function') toastTimer = setTimeout(() => toastEl.classList.remove('tuanzi-toast--show'), 1900);
      lastToast = S.t;
      return true;
    } catch { return false; }
  }

  function pet() {
    if (!canInteract()) return false;
    S.petUntil = S.t + PET_TIME;
    S.moving = false;
    const count = reduced() ? 1 : 3;
    for (let i = 0; i < count; i++) {
      if (S.hearts.length >= 4) S.hearts.shift();
      S.hearts.push({ age: -i * 0.18, dx: reduced() ? 0 : (i - 1) * 0.18, x: S.x, z: S.z, y: S.y });
    }
    toast(LINES[S.room] || '团子呼噜呼噜～');
    purr();
    return true;
  }

  // Close enough to the cat for E to reach it.
  function canPet() {
    const k = theKid();
    if (!k || !canInteract()) return false;
    if (S.room === '大厅' && (k.level === 1 || Math.abs((k.y || 0) - S.y) > 1.8)) return false;
    const d = Math.hypot(S.x - k.x, S.z - k.z);
    return d <= PET_REACH && facing(k, d);
  }
  function tryPet() {
    return canPet() && pet();
  }

  // point：home.js hitPlane(e,'y',0) 的地面交点（当前区域局部坐标）。
  // 点到团子身上时，射线会落在团子「身后」的地面：沿镜头方向放宽一段。
  function hit(point) {
    if (!point || !fin(point.x) || !fin(point.z) || !canInteract()) return false;
    const k = theKid();
    if (!k) return false;
    const fp = isFirst();
    const cx = k.x, cz = fp ? k.z : k.z + 9, H = fp ? 1.7 : 6.6;
    let ux = S.x - cx, uz = S.z - cz;
    const D = Math.hypot(ux, uz) || 1;
    ux /= D; uz /= D;
    const top = S.y + 0.55, reach = Math.min(3, D * top / Math.max(0.3, H - top));
    const px = point.x - S.x, pz = point.z - S.z;
    const along = clampN(px * ux + pz * uz, 0, reach);
    if (Math.hypot(px - ux * along, pz - uz * along) > HIT_RADIUS) return false;
    return pet();
  }

  // For picking: where Tuanzi stands (current area), or null when not there to pet.
  const spot = () => S.visible && canInteract() ? { x: S.x, y: S.y, z: S.z } : null;

  function onNote() {
    if (hardPaused() || S.room !== '音乐室' || currentRoom() !== '音乐室' || inAlbum()) return false;
    S.lastNote = S.t; S.notes++;
    return true;
  }

  const nearKid = () => canPet();

  // ---------------------------------------------------------------- 绘制
  let count = 0;
  function put(model, hex, glow = 0) {
    if (count >= TOTAL_BUDGET - 1) return;
    draw(CUBE, model, col(hex), null, glow);
    count++;
  }
  const P = (base, x, y, z, w, h, d, hex, glow) => put(chain(base, translate(x, y, z), scale(w, h, d)), hex, glow);

  function pose() {
    const rm = reduced(), t = S.t;
    const o = { crouch: 0, sit: false, curl: false, roll: 0, hop: 0, lunge: 0, headTurn: 0, headTilt: 0,
      wag: 0, lift: 0.55, ear: 0, eyes: 'open', zzz: false, note: false, face: S.face };
    const nested = S.mode === 'nest' && S.perch >= 1 && S.spot;
    const show = nested ? S.spot.show : '';
    if (S.moving) o.wag = rm ? 0 : Math.sin(t * 7) * 0.25;
    else o.wag = rm ? 0 : Math.sin(t * 1.6) * 0.3;
    if (!rm && (t % 3.7) < 0.12) o.eyes = 'blink';
    if (show === 'purr') { o.curl = true; o.eyes = 'closed'; o.wag = rm ? 0 : Math.sin(t * 1.1) * 0.45; o.lift = 0.1; }
    else if (show === 'sleep') { o.curl = true; o.eyes = 'closed'; o.wag = 0; o.lift = -0.1; o.zzz = true; }
    else if (show === 'music' || show === 'groom') { o.sit = true; o.headTurn = rm ? 0 : Math.sin(t * 0.5) * 0.45; }
    else if (show === 'roll') { o.roll = rm ? 0 : Math.sin(t * 1.7) * 1.25; o.eyes = rm ? 'open' : 'closed'; o.wag = rm ? 0 : Math.sin(t * 3) * 0.6; }
    else if (show === 'ladybug') {
      let lx = LADYBUG.x, lz = LADYBUG.z;
      try { if (typeof clock === 'number' && fin(clock)) { lx += 0.17 * Math.cos(clock * 0.5); lz += 0.12 * Math.sin(clock * 0.5); } } catch { /* 静止瓢虫 */ }
      o.face = Math.atan2(lx - S.x, lz - S.z);
      o.crouch = 1; o.lift = 0.35;
      if (!rm) {
        const c = t % 5;
        if (c > 3.6 && c < 4.1) { const q = (c - 3.6) / 0.5; o.hop = Math.sin(q * Math.PI) * 0.12; o.lunge = Math.sin(q * Math.PI) * 0.16; }
        else o.wag = Math.sin(t * 9) * 0.35;                       // 扑之前屁股一扭一扭
      }
    }
    if (S.room === '音乐室' && t - S.lastNote < NOTE_WINDOW && S.lastNote > -9) {
      const since = t - S.lastNote;
      o.note = true; o.lift = 0.95; o.eyes = 'open';
      if (!rm) {
        o.wag = Math.sin(t * 15) * 0.8 * (1 - since / NOTE_WINDOW);
        o.ear = Math.sin(t * 24) * 0.35 * (1 - since / NOTE_WINDOW);
        o.hop = since < 0.3 ? Math.sin(since / 0.3 * Math.PI) * 0.08 : 0;
      }
    }
    if (S.t < S.petUntil) {
      o.eyes = 'happy'; o.lift = 1.05; o.curl = false; o.roll = 0; o.zzz = false;
      o.wag = rm ? 0 : Math.sin(t * 5) * 0.35; o.headTilt = rm ? 0 : 0.15;
      const k = theKid();
      if (k) o.face = Math.atan2(k.x - S.x, k.z - S.z);
    }
    return o;
  }

  function drawCat(o) {
    const rm = reduced();
    const bob = S.moving && !rm ? Math.abs(Math.sin(S.walk)) * 0.025 : 0;
    let M = chain(translate(S.x, S.y + o.hop + bob, S.z), rotY(o.face), translate(0, 0, o.lunge));
    if (o.roll) M = chain(M, translate(0, 0.2, 0), rotZ(o.roll), translate(0, -0.2, 0));
    M = chain(M, scale(1.15, 1.15, 1.15));
    const low = o.crouch * 0.06 + (o.curl ? 0.07 : 0);
    // 身体
    const B = chain(M, translate(0, 0.2 - low, -0.02), rotX(o.sit ? -0.38 : 0));
    P(B, 0, 0, 0, 0.36, 0.26, 0.5, C.cream);
    P(B, 0, 0.135, -0.04, 0.28, 0.02, 0.32, C.orange);
    P(B, 0, 0.132, 0.17, 0.2, 0.02, 0.06, C.orangeDeep);
    P(B, 0, 0.03, -0.255, 0.24, 0.15, 0.02, C.orange);
    // 四只小肉爪
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const ph = S.walk + (sx * sz > 0 ? 0 : Math.PI);
      const swing = S.moving && !rm ? Math.sin(ph) * 0.05 : 0;
      const up = S.moving && !rm ? Math.max(0, Math.sin(ph)) * 0.03 : 0;
      const zz = o.sit && sz < 0 ? -0.1 : sz * (o.curl ? 0.14 : 0.16);
      P(M, sx * 0.11, 0.06 + up - (o.curl ? 0.02 : 0), zz + swing, 0.1, o.curl ? 0.08 : 0.12, 0.11, C.muzzle);
    }
    // 尾巴：三节，橘-白-橘，根部随 wag 摆、lift 翘
    let T = chain(B, translate(0, 0.08, -0.25), rotY(o.curl ? 1.9 : o.wag), rotX(o.curl ? -0.15 : o.lift));
    const tail = [C.orange, C.cream, C.orangeDeep];
    for (let i = 0; i < 3; i++) {
      P(T, 0, 0, -0.08, 0.075, 0.075, 0.17, tail[i]);
      T = chain(T, translate(0, 0, -0.15), rotY(o.curl ? 0.7 : o.wag * 0.6), rotX(o.curl ? 0 : o.lift * 0.35));
    }
    // 头
    const hy = 0.37 + (o.sit ? 0.09 : 0) - o.crouch * 0.1 - (o.curl ? 0.15 : 0);
    const H = chain(M, translate(0, hy, 0.29 - (o.curl ? 0.03 : 0)), rotY(o.headTurn), rotX(o.headTilt + (o.curl ? 0.2 : 0)));
    P(H, 0, 0, 0, 0.32, 0.27, 0.26, C.cream);
    P(H, 0, 0.14, -0.01, 0.26, 0.02, 0.2, C.orange);
    P(H, 0, 0.1, 0.131, 0.07, 0.06, 0.01, C.orangeDeep);
    for (const s of [-1, 1]) {
      const E = chain(H, translate(s * 0.1, 0.15, -0.02), rotX(o.ear * s));
      P(E, 0, 0.05, 0, 0.09, 0.1, 0.06, C.orange);
      P(E, 0, 0.045, 0.031, 0.05, 0.065, 0.01, C.pink);
    }
    const open = o.eyes === 'open';
    for (const s of [-1, 1]) {
      if (open) {
        P(H, s * 0.075, 0.02, 0.131, 0.055, 0.065, 0.01, C.eye);
        P(H, s * 0.065, 0.035, 0.137, 0.018, 0.018, 0.005, C.shine);
      } else {
        // 闭眼 / 眨眼 / 开心眯眼（^ ^ 用略高的细条表示）
        P(H, s * 0.075, o.eyes === 'happy' ? 0.028 : 0.012, 0.131, 0.06, 0.012, 0.01, C.eye);
      }
    }
    P(H, 0, -0.06, 0.135, 0.13, 0.07, 0.02, C.muzzle);
    P(H, 0, -0.03, 0.147, 0.045, 0.03, 0.01, C.nose);
    for (const s of [-1, 1]) {
      P(H, s * 0.115, -0.04, 0.132, 0.05, 0.028, 0.01, C.blush);
      P(H, s * 0.2, -0.05, 0.125, 0.11, 0.008, 0.006, C.whisker);
    }
  }

  function drawHearts(k) {
    for (const h of S.hearts) {
      if (h.age < 0) continue;
      const life = h0Life(), q = h.age / life;
      const rise = reduced() ? 0 : q * 0.75;
      const x = h.x + h.dx, y = h.y + 0.95 + rise, z = h.z;
      const turn = k ? Math.atan2(k.x - x, (isFirst() ? k.z : k.z + 9) - z) : 0;
      const sz = reduced() ? 1 : 0.7 + 0.3 * Math.min(1, q * 4);
      const base = chain(translate(x, y, z), rotY(turn), scale(sz, sz, sz));
      P(base, -0.05, 0.03, 0, 0.1, 0.1, 0.04, C.heart, 0.6);
      P(base, 0.05, 0.03, 0, 0.1, 0.1, 0.04, C.heart, 0.6);
      put(chain(base, translate(0, -0.03, 0), rotZ(Math.PI / 4), scale(0.1, 0.1, 0.045)), C.heartHi, 0.6);
    }
  }

  function drawZzz(o) {
    const rm = reduced();
    const n = rm ? 1 : 2;
    for (let i = 0; i < n; i++) {
      const ph = rm ? 0.4 : (S.t * 0.35 + i * 0.5) % 1;
      const s = 0.6 + ph * 0.6;
      const base = chain(translate(S.x + 0.12 + ph * 0.25, S.y + 0.6 + ph * 0.7, S.z), rotY(o.face), scale(s, s, s));
      P(base, 0, 0.05, 0, 0.1, 0.022, 0.02, C.zzz, 0.7);
      P(base, 0, -0.05, 0, 0.1, 0.022, 0.02, C.zzz, 0.7);
      put(chain(base, rotZ(0.78), scale(0.13, 0.022, 0.02)), C.zzz, 0.7);
    }
  }

  function drawNote(o) {
    const since = S.t - S.lastNote, q = clampN(since / NOTE_WINDOW, 0, 1);
    const up = reduced() ? 0 : q * 0.4;
    const base = chain(translate(S.x - 0.2, S.y + 0.85 + up, S.z), rotY(o.face));
    P(base, 0, 0, 0, 0.08, 0.06, 0.03, C.note, 0.8);
    P(base, 0.035, 0.09, 0, 0.018, 0.17, 0.02, C.note, 0.8);
  }

  function render() {
    count = 0;
    S.drawCount = 0; S.catDraws = 0;
    if (!S.visible || S.entering && S.enterWait > 0 || inAlbum() || S.room !== currentRoom()) return 0;
    if (typeof draw !== 'function' || typeof CUBE === 'undefined') return 0;
    const o = pose();
    drawCat(o);
    S.catDraws = count;
    if (o.zzz) drawZzz(o);
    if (o.note) drawNote(o);
    drawHearts(theKid());
    S.drawCount = count;
    return count;
  }

  // ---------------------------------------------------------------- 调试快照
  function debug() {
    const k = theKid();
    return {
      room: S.room, x: S.x, z: S.z, y: S.y, face: S.face, mode: S.mode, visible: S.visible,
      hearts: S.hearts.length, noteReacting: S.room === '音乐室' && S.lastNote > -9 && S.t - S.lastNote < NOTE_WINDOW,
      notes: S.notes, pianoPanel: pianoPanel(), entering: S.entering, enterWait: Math.max(0, S.enterWait), reducedMotion: reduced(),
      petting: S.t < S.petUntil, perch: S.perch, drawCount: S.drawCount, catDraws: S.catDraws,
      budget: { cat: CAT_BUDGET, total: TOTAL_BUDGET }, audioCreated: !!audio,
      distance: k ? Math.hypot(S.x - k.x, S.z - k.z) : null, hallSouthLimit: HALL_SOUTH,
      spots: Object.fromEntries(Object.entries(SPOTS).map(([n, s]) => [n, { ...s }])),
      colors: { ...C },
    };
  }

  return Object.freeze({ tick, draw: render, enterRoom, canPet, tryPet, hit, spot, poke: pet, onNote, near: nearKid, debug, exportState, applyRemoteState,
    get reducedMotion() { return reduced(); } });
})();
