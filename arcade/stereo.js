'use strict';
// 大厅 Hi-Fi 音响: a walnut console on the 1F hall's east wall with three ways to play music:
//   A  Apple Music (Mac app bridge)   B  网易云音乐 (Mac app bridge + web)   C  built-in ambient BGM + album tracks.
// Classic script. Zero external deps, zero raw GL (only the batch helpers of room.js), all text via
// textContent, no AudioContext / timers / native calls until the user clicks. Safe in a bare VM.
// The console opens as a walnut-and-brass listening deck (record sleeves, turntable, VU bars) inside #desk.
// Online, the host's music state goes out through houseNet.sendStereoState() and a guest shows it with
// applyRemoteState(): title, live progress and lyrics only, never audio.
// Also the overhead giant music screen (大厅 north bay): a live vinyl + lyrics stage, and the in-game
// 网易云音乐 (music.163.com) docked / parked on that 3D screen through the Mac WallWebView bridge.
const houseStereo = (() => {
  const POS = Object.freeze({ x: 6.18, y: 0, z: 18.9 });
  const REACH = 1.8;          // ≤ 1.6 m from the cabinet's long face
  const PROMPT = '🎵 大厅 Hi-Fi 音响 · 按 E / 点击连接 Apple Music / 网易云 / 背景音乐';
  const clamp01 = v => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));

  // ------------------------------------------------------------ state
  const st = {
    mode: 'local',                 // which record is on the deck: 'music' | 'netease' | 'local' | 'album'
    local: { on: false, volume: 0.5, track: -1 },
    native: { music: null, netease: null },   // last status payload per app
    ui: null,                      // live nodes of the open panel
    poll: 0,
    spin: 0,
    remote: null,                  // the host's music, as last synced (guests only)
    webVinyl: null,                // live music.163.com metadata (title / artist / lyrics / cover) from the Mac bridge
  };
  let ctx = null, master = null, timer = 0, nextT = 0, step = 0;
  let audioEl = null, audioUrl = '';

  // ------------------------------------------------------------ 3D (<= 5 draws)
  let staticBatch, dynBatch;
  const WALNUT = '#6b4328', BRASS = '#c9a24a', CLOTH = '#241b17', AMBER = '#ffb347', GOLD = '#ffd23f';
  function staticItems() {
    const { x, z } = POS, it = [];
    const add = (cx, cy, cz, w, h, d, color) => it.push({ x: cx, y: cy, z: cz, w, h, d, color });
    add(x, 0.36, z, 0.34, 0.72, 0.96, WALNUT);                    // cabinet
    for (const s of [-1, 1]) {
      add(x, 0.66, z + s * 0.68, 0.34, 1.32, 0.38, WALNUT);       // tower speakers
      add(x - 0.172, 0.34, z + s * 0.68, 0.02, 0.5, 0.28, CLOTH); // lower grille
      add(x - 0.172, 0.98, z + s * 0.68, 0.02, 0.5, 0.28, CLOTH); // upper grille
      add(x - 0.176, 0.66, z + s * 0.68, 0.02, 0.05, 0.3, BRASS); // brass band
    }
    add(x - 0.172, 0.69, z, 0.02, 0.03, 0.93, BRASS);               // cabinet top trim
    add(x - 0.172, 0.16, z, 0.02, 0.22, 0.8, CLOTH);               // cloth panel
    for (const k of [-0.3, 0.3]) add(x - 0.18, 0.5, z + k, 0.04, 0.07, 0.07, BRASS);  // knobs
    add(x, 0.735, z, 0.3, 0.025, 0.3, CLOTH);                      // vinyl platter
    add(x + 0.02, 0.77, z - 0.27, 0.03, 0.06, 0.03, BRASS);        // tonearm post
    add(x - 0.04, 0.8, z - 0.18, 0.03, 0.02, 0.26, BRASS);         // tonearm
    return it;
  }
  function dynItems(time, playing) {
    const { x, z } = POS, it = [];
    for (let i = 0; i < 5; i++) {
      const lvl = playing ? 0.35 + 0.65 * Math.abs(Math.sin(time * (2.1 + i * 0.7) + i * 1.9)) : 0.12;
      const h = 0.04 + 0.2 * lvl;
      it.push({ x: x - 0.176, y: 0.38 + h / 2, z: z - 0.26 + i * 0.13, w: 0.02, h, d: 0.06,
        color: AMBER, glow: playing ? 1 : 0.5 });
    }
    it.push({ x, y: 0.755, z, w: 0.2, h: 0.012, d: 0.05, color: GOLD, glow: playing ? 0.8 : 0.3,
      ry: playing ? (time * 3.5) % (Math.PI * 2) : 0.6 });
    if (playing && !(typeof reducedMotion === 'function' && reducedMotion())) noteItems(time, it);
    return it;
  }
  // Little golden notes drift up from the platter, swelling in and shrinking away. They share the
  // label's material (GOLD, glow 0.8), so they add no draw at all.
  const NOTES = 6, NOTE_LIFE = 4.8;
  function noteItems(time, it) {
    for (let i = 0; i < NOTES; i++) {
      const age = (((time / NOTE_LIFE + i / NOTES) % 1) + 1) % 1;
      const size = Math.sin(Math.PI * age);
      if (size < 0.06) continue;
      const k = 0.06 + 0.94 * size, sway = Math.sin(time * 1.3 + i * 2.4);
      const nx = POS.x - 0.12 - 0.34 * age + 0.05 * sway, ny = 0.92 + 1.55 * age;
      const nz = POS.z + ((i * 0.37) % 1 - 0.5) * 0.9 + 0.09 * sway;
      const gold = (dy, dz, h, d) => it.push({ x: nx, y: ny + dy * k, z: nz + dz * k, w: 0.022 * k, h: h * k, d: d * k, color: GOLD, glow: 0.8 });
      gold(0, 0, 0.05, 0.07);                                      // head
      gold(0.085, 0.028, 0.16, 0.014);                             // stem (from the west, +z is to the right)
      if (i % 2) { gold(0, -0.12, 0.05, 0.07); gold(0.085, -0.092, 0.16, 0.014); gold(0.16, -0.032, 0.024, 0.134); }   // a beamed pair
      else gold(0.145, 0.052, 0.03, 0.05);                        // a single flag
    }
  }
  function draw() {
    if (typeof scene === 'undefined' || scene !== '大厅') return 0;
    return drawConsole() + drawScreen();
  }
  function drawConsole() {
    if (typeof createStaticBatch !== 'function' || typeof drawBatch !== 'function') return 0;
    if (typeof structureLog !== 'undefined' && structureLog) return 0;
    if (typeof cutawayState !== 'undefined' && cutawayState?.hiddenGroups?.has('hall-east')) return 0;
    try {
      staticBatch ??= createStaticBatch(staticItems());
      const time = typeof clock === 'number' ? clock : 0;
      const opts = { group: 'stereo' };
      let n = drawBatch(staticBatch, undefined, 0, opts);
      if (typeof createDynamicBatch === 'function' && typeof updateDynamicBatch === 'function') {
        dynBatch ??= createDynamicBatch();
        n += drawBatch(updateDynamicBatch(dynBatch, dynItems(time, isPlaying())), undefined, 0, opts);
      }
      return n;
    } catch { return 0; }
  }


  // ------------------------------------------------------------ overhead giant music screen
  const SC = Object.freeze({ x: 0, y: 6.95, z: -7.40 });
  const SW = 5.76, SH = 3.24, TILT = 0.12;
  const SIN = Math.sin(TILT), COS = Math.cos(TILT);
  const NORMAL = Object.freeze({ x: 0, y: -SIN, z: COS });
  const UP = Object.freeze({ x: 0, y: COS, z: SIN });
  const SCREEN_BOX = Object.freeze({ min: [-3.06, 5.15, -7.80], max: [3.06, 8.90, -7.05] });
  const CHARCOAL = '#1d1714';
  const TEX_W = 1024, TEX_H = 576;
  const screenModel = () => chain(translate(SC.x, SC.y, SC.z), rotX(TILT));
  // Local frame space: origin = screen centre, +z = outward normal, tilted by rotX(TILT) at draw time.
  function frameItems() {
    const it = [], add = (x, y, z, w, h, d, color) => it.push({ x, y, z, w, h, d, color });
    // outer walnut frame 6.12 x 3.60, 0.15 wide, depth n -0.16 .. +0.03
    add(0, 1.725, -0.065, 6.12, 0.15, 0.19, WALNUT);
    add(0, -1.725, -0.065, 6.12, 0.15, 0.19, WALNUT);
    for (const sx of [-1, 1]) add(sx * 2.985, 0, -0.065, 0.15, 3.30, 0.19, WALNUT);
    // charcoal bezel 0.03 wide around the 5.76 x 3.24 aperture
    add(0, 1.635, 0.005, 5.82, 0.03, 0.04, CHARCOAL);
    add(0, -1.635, 0.005, 5.82, 0.03, 0.04, CHARCOAL);
    for (const sx of [-1, 1]) add(sx * 2.895, 0, 0.005, 0.03, 3.24, 0.04, CHARCOAL);
    // top cornice with a brass front lip
    add(0, 1.87, -0.03, 6.12, 0.14, 0.26, WALNUT);
    add(0, 1.87, 0.11, 6.12, 0.14, 0.02, BRASS);
    // finished back (seen from the stairs and the 2F north bridge): cloth panel + walnut battens
    add(0, 0, -0.15, 5.82, 3.30, 0.02, CLOTH);
    for (const bx of [-2.2, 0, 2.2]) add(bx, 0, -0.175, 0.14, 3.30, 0.03, WALNUT);
    add(0, 0.9, -0.175, 5.82, 0.12, 0.03, WALNUT);
    add(0, -0.9, -0.175, 5.82, 0.12, 0.03, WALNUT);
    return it;
  }
  function hangerItems() {
    const it = [];
    for (const sx of [-1, 1]) {
      it.push({ x: sx * 2.40, y: 9.10, z: -7.485, w: 0.08, h: 0.06, d: 0.67, color: BRASS });   // cantilever arm
      it.push({ x: sx * 2.40, y: 8.95, z: -7.20, w: 0.04, h: 0.40, d: 0.04, color: BRASS });    // rod to the cornice
    }
    return it;
  }

  const stage = { canvas: null, g: null, tex: null, uploaded: false, key: '', t: 0, arm: 0, ang: 0.6, last: 0 };
  const LYRICS = ['愿此刻慢一点', '风穿过花之厅', '灯一盏一盏亮起', '你在这里就好', '让音乐把小屋装满'];
  const clock2 = v => { const n = Math.max(0, Math.floor(v)); return String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0'); };
  const span = (pos, dur) => (dur > 0 ? clock2(pos) + ' / ' + clock2(dur) : '');
  const parseSpan = text => {
    const m = /(\d+):(\d{1,2})\s*\/\s*(\d+):(\d{1,2})/.exec(text || '');
    return m ? { pos: +m[1] * 60 + +m[2], dur: +m[3] * 60 + +m[4] } : { pos: 0, dur: 0 };
  };
  const onWall = () => wall.docked || wall.parked;
  // The live web player wins while it plays; paused, it still shows unless something else is playing.
  const liveWeb = () => {
    const wv = st.webVinyl;
    return wv && onWall() && !st.local.on && (wv.playing || (wv.title && !nativePlaying())) ? wv : null;
  };
  // What this computer itself is playing (or has paused): the single answer for the stage, the deck and the host sync.
  function ownTrack() {
    const wv = liveWeb(), N = st.native;
    const native = app => ({ source: app, title: N[app].title, artist: N[app].artist, playing: N[app].state === 'playing', pos: 0, dur: 0 });
    if (wv) return { source: 'netease', title: wv.title || N.netease?.title || '', artist: wv.artist, playing: wv.playing, ...parseSpan(wv.time), web: wv };
    for (const app of ['netease', 'music']) if (N[app]?.state === 'playing') return native(app);
    if (st.local.on) {
      const album = st.local.track >= 0, ok = album && audioEl && Number.isFinite(audioEl.duration);
      return { source: 'local', title: '小屋 BGM', artist: album ? '相册曲目' : '氛围音乐 · 随时间变换', playing: true,
        pos: ok ? audioEl.currentTime || 0 : 0, dur: ok ? audioEl.duration : 0 };
    }
    for (const app of ['netease', 'music']) if (N[app]?.title) return native(app);
    return null;
  }
  const SOURCE = Object.freeze({ netease: '网易云音乐', music: 'Apple Music', local: 'Hi-Fi' });
  // The host's music shows only while this player is not using their own.
  const remoteTrack = () => (st.remote && !st.local.on && !nativePlaying() && !onWall() ? st.remote : null);
  // Seconds into the host's song right now: last synced position plus the time since, never past the end.
  function remotePos(r) {
    const run = r.playing ? Math.max(0, r.lead + (Date.now() - r.receivedAt) / 1000) * r.rate : 0;
    return r.dur > 0 ? Math.min(r.dur, r.pos + run) : r.pos + run;
  }
  function trackInfo() {
    const r = remoteTrack();
    if (r) return { title: r.title || '房主的音乐', artist: r.artist || SOURCE[r.source], src: '房主 · ' + SOURCE[r.source] };
    const own = ownTrack();
    if (own && (own.title || own.playing)) return { title: (own.title || SOURCE[own.source]).slice(0, 48), artist: own.artist.slice(0, 48) || SOURCE[own.source], src: SOURCE[own.source] };
    return { title: '大厅 Hi-Fi 音响', artist: bridge() ? '点击打开 网易云音乐' : '点击打开 音响面板 · 网易云 / 小屋 BGM', src: 'Hi-Fi' };
  }
  function paintStage(g, t, playing, arm, info) {
    const W = TEX_W, H = TEX_H;
    const r = remoteTrack();
    const wv = r ? { lyrics: r.lyricWindow, activeIdx: r.lyricActive, time: span(remotePos(r), r.dur) } : liveWeb();
    if (wv && !r) info = { title: wv.title || info.title, artist: wv.artist || '网易云音乐', src: '网易云音乐' };
    const bg = g.createRadialGradient(300, 288, 40, 420, 288, 760);
    bg.addColorStop(0, '#473828'); bg.addColorStop(0.55, '#2d231a'); bg.addColorStop(1, '#1d1610');
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    const cx = 290, cy = 300, R = 215, ang = Number.isFinite(stage.ang) ? stage.ang : 0.6;
    // disc: shadow, black body, grooves, sheen
    g.fillStyle = 'rgba(0,0,0,0.35)'; g.beginPath(); g.arc(cx + 8, cy + 14, R + 6, 0, 6.2832); g.fill();
    g.fillStyle = '#0c0a09'; g.beginPath(); g.arc(cx, cy, R, 0, 6.2832); g.fill();
    g.lineWidth = 1;
    for (let r = 104; r < R - 4; r += 5) {
      g.strokeStyle = 'rgba(255,240,220,' + (0.035 + 0.025 * ((r / 5) % 3)) + ')';
      g.beginPath(); g.arc(cx, cy, r, 0, 6.2832); g.stroke();
    }
    g.fillStyle = 'rgba(255,238,210,0.07)';
    for (let k = 0; k < 2; k++) {
      g.beginPath(); g.moveTo(cx, cy);
      g.arc(cx, cy, R - 3, ang + k * 3.1416, ang + k * 3.1416 + 0.5); g.closePath(); g.fill();
    }
    // album art, turning with the disc: the real cover when the bridge delivered one, else warm stylized art
    g.save(); g.translate(cx, cy); g.rotate(ang);
    if (wv && wv.coverReady && wv.coverImg) {
      g.beginPath(); g.arc(0, 0, 128, 0, 6.2832); g.clip();
      g.drawImage(wv.coverImg, -128, -128, 256, 256);
      g.restore();
    } else {
    g.beginPath(); g.arc(0, 0, 98, 0, 6.2832); g.clip();
    const art = g.createLinearGradient(-98, -98, 98, 98);
    art.addColorStop(0, '#e9a066'); art.addColorStop(1, '#8a4a3a');
    g.fillStyle = art; g.fillRect(-100, -100, 200, 200);
    g.fillStyle = 'rgba(255,244,222,0.9)'; g.beginPath(); g.arc(-18, -22, 30, 0, 6.2832); g.fill();
    g.fillStyle = 'rgba(70,40,30,0.55)'; g.beginPath(); g.moveTo(-100, 40); g.quadraticCurveTo(-30, -10, 100, 50); g.lineTo(100, 100); g.lineTo(-100, 100); g.closePath(); g.fill();
    g.restore();
    }
    g.fillStyle = '#1d1610'; g.beginPath(); g.arc(cx, cy, 8, 0, 6.2832); g.fill();
    // pivoting white tonearm: lifts away when paused
    const px = 505, py = 80, len = 177;
    const rest = Math.atan2(155, -85) - 0.70, play = Math.atan2(155, -85), a = rest + arm * (play - rest);
    const ex = px + Math.cos(a) * len, ey = py + Math.sin(a) * len;
    g.lineCap = 'round';
    g.strokeStyle = 'rgba(0,0,0,0.3)'; g.lineWidth = 9; g.beginPath(); g.moveTo(px + 4, py + 7); g.lineTo(ex + 4, ey + 7); g.stroke();
    g.strokeStyle = '#f6efe4'; g.lineWidth = 7; g.beginPath(); g.moveTo(px - Math.cos(a) * 34, py - Math.sin(a) * 34); g.lineTo(ex, ey); g.stroke();
    g.fillStyle = '#fff8ee'; g.beginPath(); g.arc(px, py, 20, 0, 6.2832); g.fill();
    g.fillStyle = '#c8b8a4'; g.beginPath(); g.arc(px, py, 8, 0, 6.2832); g.fill();
    g.fillStyle = '#fff8ee'; g.beginPath(); g.arc(ex, ey, 9, 0, 6.2832); g.fill();
    // text: status, title, artist, lyrics
    g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    g.fillStyle = '#c8b8a4'; g.font = '20px sans-serif';
    g.fillText((playing ? '正在播放 · ' : '已暂停 · ') + info.src, 610, 150, 380);
    if (wv) {
      g.fillStyle = '#fff8ee'; g.font = 'bold 38px sans-serif';
      g.fillText(info.title, 610, 205, 380);
      g.fillStyle = 'rgba(235,220,200,0.68)'; g.font = '20px sans-serif';
      g.fillText(info.artist, 610, 238, 380);
      // 7-line synced lyric window; the scroll position eases toward the active line
      const lines = wv.lyrics, n = lines.length;
      if (!n) {
        g.fillStyle = 'rgba(235,220,200,0.55)'; g.font = '24px sans-serif';
        g.fillText(playing ? '♪ 纯音乐 / 暂无歌词' : '已暂停', 610, 380, 380);
      } else {
        const goal = wv.activeIdx >= 0 ? Math.min(n - 1, wv.activeIdx) : 0;
        stage.pos = Number.isFinite(stage.pos) && Math.abs(stage.pos - goal) < 12 ? stage.pos + (goal - stage.pos) * 0.35 : goal;
        if (Math.abs(goal - stage.pos) < 0.01) stage.pos = goal;
        const base = Math.round(stage.pos), off = (base - stage.pos) * 34;
        for (let k = -3; k <= 3; k++) {
          const idx = base + k;
          if (idx < 0 || idx >= n) continue;
          const on = idx === goal, a = Math.max(0.12, 0.62 - Math.abs(k + (base - stage.pos)) * 0.17);
          g.fillStyle = on ? '#ffffff' : 'rgba(235,220,200,' + a.toFixed(2) + ')';
          g.font = (on ? 'bold 28px' : '22px') + ' sans-serif';
          g.fillText(lines[idx], 610, 392 + k * 34 + off, 380);
        }
      }
      // progress bar parsed from "MM:SS / MM:SS"
      const at = r ? { pos: remotePos(r), dur: r.dur } : parseSpan(wv.time);
      const ratio = at.dur > 0 ? clamp01(at.pos / at.dur) : 0;
      g.fillStyle = 'rgba(255,248,238,0.14)'; g.fillRect(70, 536, W - 140, 6);
      g.fillStyle = 'rgba(255,248,238,0.55)'; g.fillRect(70, 536, (W - 140) * ratio, 6);
      if (wv.time) {
        g.textAlign = 'right'; g.fillStyle = 'rgba(235,220,200,0.68)'; g.font = '18px sans-serif';
        g.fillText(wv.time, W - 70, 530, 260); g.textAlign = 'left';
      }
      return;
    }
    g.fillStyle = '#fff8ee'; g.font = 'bold 40px sans-serif';
    g.fillText(info.title, 610, 205, 380);
    g.fillStyle = '#c8b8a4'; g.font = '22px sans-serif';
    g.fillText(info.artist, 610, 242, 380);
    const active = playing ? Math.floor(t / 4) % LYRICS.length : 0;
    for (let i = 0; i < 5; i++) {
      const on = i === active;
      g.fillStyle = on ? '#fff8ee' : 'rgba(200,184,164,0.55)';
      g.font = (on ? 'bold 30px' : '24px') + ' sans-serif';
      g.fillText(LYRICS[i], 610, 304 + i * 42, 380);
    }
    // translucent playback bar
    g.fillStyle = 'rgba(255,248,238,0.14)'; g.fillRect(70, 536, W - 140, 6);
    g.fillStyle = 'rgba(255,248,238,0.5)'; g.fillRect(70, 536, (W - 140) * (playing ? 0.15 + 0.7 * ((t / 90) % 1) : 0.15), 6);
  }
  // Repaints only on change, ~12 Hz while the disc spins; one texture, updated in place.
  function updateStage(t) {
    if (typeof document === 'undefined' || typeof gl === 'undefined' || !gl || !gl.createTexture) return null;
    if (!stage.canvas) {
      const c = document.createElement('canvas');
      c.width = TEX_W; c.height = TEX_H;
      const g = c.getContext?.('2d');
      if (!g) return null;
      stage.canvas = c; stage.g = g;
      stage.tex = gl.createTexture();
    }
    const playing = isPlaying(), info = trackInfo();
    const dt = Math.min(0.1, Math.max(0, t - stage.t));
    if (playing) stage.ang = (stage.ang + dt * (Math.PI * 2 / 24)) % (Math.PI * 2);
    const goal = playing ? 1 : 0, settling = Math.abs(goal - stage.arm) > 0.002;
    if (settling) stage.arm += (goal - stage.arm) * (1 - Math.exp(-dt / 0.35));
    const wv = liveWeb();                                // a new remote state clears stage.key itself
    const key = [playing, st.local.on, st.mode, wall.docked, wall.parked, wall.vinyl, info.title, info.artist, info.src, wv ? [wv.title, wv.artist, wv.time, wv.activeIdx, wv.lyrics.length, wv.coverReady].join('~') : ''].join('|');
    const due = key !== stage.key || !stage.uploaded || ((playing || settling) && t - stage.last >= 1 / 24);
    if (due) {
      stage.key = key; stage.last = t;
      paintStage(stage.g, t, playing, stage.arm, info);
      gl.bindTexture(gl.TEXTURE_2D, stage.tex);
      if (!stage.uploaded) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, stage.canvas);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        stage.uploaded = true;
      } else gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, stage.canvas);
    }
    stage.t = t;
    return stage.tex;
  }
  let frameBatch, hangerBatch;
  const projecting = () => wall.docked || (wall.parked && !wall.vinyl && !!wall.quad);
  // <= 7 draws (+ one additive halo): frame (4 materials), hangers, live stage.
  function drawScreen() {
    if (typeof drawBatch !== 'function' || typeof createStaticBatch !== 'function') return 0;
    if (typeof structureLog !== 'undefined' && structureLog) return 0;
    if (!wall.docked && typeof cutawayState !== 'undefined' && cutawayState?.hiddenGroups?.has('hall-screen')) return 0;
    try {
      const opts = { group: 'stereo' }, model = screenModel();
      frameBatch ??= createStaticBatch(frameItems());
      hangerBatch ??= createStaticBatch(hangerItems());
      let n = drawBatch(frameBatch, model, 0, opts) + drawBatch(hangerBatch, undefined, 0, opts);
      const t = typeof clock === 'number' ? clock : 0;
      if (!projecting() && typeof emit === 'function' && typeof QUAD !== 'undefined') {
        const tex = updateStage(t);
        if (tex) {
          emit(QUAD, chain(model, translate(0, 0, 0.015), scale(SW, SH, 1)), [1, 1, 1], tex, 1, 'stereo');
          n++;
        }
      }
      if (typeof addLight === 'function' && typeof QUAD !== 'undefined') {
        let h = 12;
        try { h = houseSky?.hourNow?.() ?? 12; } catch {}
        const night = h < 7 || h >= 19;
        addLight(QUAD, chain(model, translate(0, 0, -0.17), scale(6.6, 3.9, 1)), [1, 0.74, 0.38], night ? 0.35 : 0.18, 'stereo');
      }
      return n;
    } catch { return 0; }
  }

  // ------------------------------------------------------------ docked / parked 网易云 on the screen
  const NETEASE_URL = 'https://music.163.com/';
  const DOCK_TARGET = Object.freeze({ x: 0, y: 6.95, z: -7.40 });
  const DOCK_FOV = 0.85, DOCK_EASE = 0.45, BLEED = 0.06;
  const wall = { docked: false, parked: false, vinyl: false, keepAudio: true, openSent: false, nativeOpened: false,
    rect: null, quad: null, vp: null, vw: 0, vh: 0, ease: 0, from: null, url: NETEASE_URL, ui: null, wired: false };
  const wallBridge = () => {
    const d = typeof window !== 'undefined' ? window.houseDesktop : null;
    return d && d.native && typeof d.postMessage === 'function' ? d : null;
  };
  const isOpen = () => wall.docked;
  const isWallDocked = () => wall.docked;
  const postWall = (action, extra) => {
    const b = wallBridge();
    if (!b) return false;
    if (typeof houseStudy !== 'undefined') {
      if (action === 'open' || action === 'navigate') houseStudy.releaseWall();
      else if (action === 'close' && houseStudy.holdsWall()) return false;
    }
    try { b.postMessage(Object.assign({ action, url: wall.url }, extra)); return true; } catch { return false; }
  };
  function lookAt(eye, target) {
    let fx = target.x - eye.x, fy = target.y - eye.y, fz = target.z - eye.z;
    const fl = Math.hypot(fx, fy, fz) || 1; fx /= fl; fy /= fl; fz /= fl;
    let rx = -fz, rz = fx;
    const rl = Math.hypot(rx, rz) || 1; rx /= rl; rz /= rl;
    const ux = -rz * fy, uy = rz * fx - rx * fz, uz = rx * fy;
    return new Float32Array([rx, ux, -fx, 0, 0, uy, -fy, 0, rz, uz, -fz, 0,
      -(rx * eye.x + rz * eye.z), -(ux * eye.x + uy * eye.y + uz * eye.z), fx * eye.x + fy * eye.y + fz * eye.z, 1]);
  }
  function dockEye(aspect) {
    const d = Math.min(12, 4.589 * Math.max(1, 1.778 / Math.max(0.5, aspect)));
    return { x: 0, y: SC.y - SIN * d, z: SC.z + COS * d };
  }
  function dockCamera(cam, aspect, dt = 1 / 60) {
    if (!wall.docked || typeof scene === 'undefined' || scene !== '大厅') return cam;
    if (typeof perspective !== 'function' || typeof mul !== 'function' || !cam) return cam;
    const reduced = typeof cameraRig !== 'undefined' && cameraRig.reducedMotion;
    if (!wall.from) {
      const e = cam.eyeLocal || dockEye(aspect), v = cam.view;
      wall.from = { eye: { x: e.x, y: e.y, z: e.z },
        target: v ? { x: e.x - v[2] * 6, y: e.y - v[6] * 6, z: e.z - v[10] * 6 } : { x: DOCK_TARGET.x, y: DOCK_TARGET.y, z: DOCK_TARGET.z } };
      wall.ease = reduced ? 1 : 0;
    }
    wall.ease = Math.min(1, wall.ease + (Number.isFinite(dt) ? Math.max(0, dt) : 0) / DOCK_EASE);
    const k = wall.ease * wall.ease * (3 - 2 * wall.ease);
    const to = dockEye(aspect), f = wall.from;
    const mix = (a, b) => a + (b - a) * k;
    const eye = { x: mix(f.eye.x, to.x), y: mix(f.eye.y, to.y), z: mix(f.eye.z, to.z) };
    const target = { x: mix(f.target.x, DOCK_TARGET.x), y: mix(f.target.y, DOCK_TARGET.y), z: mix(f.target.z, DOCK_TARGET.z) };
    const view = lookAt(eye, target);
    const proj = perspective(DOCK_FOV, aspect, 0.25, 120);
    const cameraRotation = new Float32Array([view[0], view[4], view[8], view[1], view[5], view[9], view[2], view[6], view[10]]);
    return Object.assign({}, cam, { view, proj, viewProj: mul(proj, view), fov: DOCK_FOV,
      tanHalfFov: Math.tan(DOCK_FOV / 2), aspect, cameraRotation, eyeLocal: eye, eyeWorld: eye, target });
  }
  function projectPoint(vp, x, y, z, vw, vh) {
    const cw = vp[3] * x + vp[7] * y + vp[11] * z + vp[15];
    if (!(cw > 0.15)) return null;
    const cx = vp[0] * x + vp[4] * y + vp[8] * z + vp[12], cy = vp[1] * x + vp[5] * y + vp[9] * z + vp[13];
    return { x: (cx / cw * 0.5 + 0.5) * vw, y: (0.5 - cy / cw * 0.5) * vh };
  }
  function validHomography(bl, br, tr, tl) {
    const dx1 = br.x - tr.x, dy1 = tr.y - br.y, dx2 = tl.x - tr.x, dy2 = tr.y - tl.y;
    const sx = bl.x - br.x + tr.x - tl.x, sy = -bl.y + br.y - tr.y + tl.y;
    const det = dx1 * dy2 - dx2 * dy1;
    if (!Number.isFinite(det) || Math.abs(det) <= 1e-6) return false;
    const g = (sx * dy2 - sy * dx2) / det, h = (dx1 * sy - dy1 * sx) / det;
    return Number.isFinite(g) && Number.isFinite(h) && 1 + g > 0.05 && 1 + h > 0.05 && 1 + g + h > 0.05;
  }
  // The four tilted aperture corners (+-2.88 across, +-1.62 along the tilted up axis, 0.015 off the glass).
  function projectWallQuad(vp, vw, vh, bleed = 0) {
    if (!vp || !(vw > 0 && vh > 0)) return null;
    if (!wall.docked && typeof cutawayState !== 'undefined' && cutawayState?.hiddenGroups?.has('hall-screen')) return null;
    const hw = SW / 2 + bleed, hh = SH / 2 + bleed;
    const corner = (sx, sy) => projectPoint(vp,
      SC.x + sx * hw + 0.015 * NORMAL.x, SC.y + sy * hh * UP.y + 0.015 * NORMAL.y, SC.z + sy * hh * UP.z + 0.015 * NORMAL.z, vw, vh);
    const bl = corner(-1, -1), br = corner(1, -1), tr = corner(1, 1), tl = corner(-1, 1);
    if (!bl || !br || !tr || !tl) return null;
    const cross = (br.x - bl.x) * (tl.y - bl.y) - (br.y - bl.y) * (tl.x - bl.x);
    if (!(cross < -400) || !validHomography(bl, br, tr, tl)) return null;
    return { blx: bl.x, bly: bl.y, brx: br.x, bry: br.y, trx: tr.x, try: tr.y, tlx: tl.x, tly: tl.y, viewportHeight: vh };
  }
  // A parked quad is re-sent once it is 0.2 px from the last one SENT (so error never builds up),
  // and once more, exactly, after 100 ms without movement.
  let seenQuad = null, stillSince = 0;
  function quadChanged(next, sent) {
    const at = typeof performance !== 'undefined' ? performance.now() : Date.now(), seen = seenQuad;
    seenQuad = next;
    if (!next || !sent) return !!next !== !!sent;
    const apart = (from, min) => ['blx','bly','brx','bry','trx','try','tlx','tly','viewportHeight'].some(k => Math.abs(next[k] - from[k]) >= min);
    if (!seen || apart(seen, 0.001)) stillSince = at;
    return apart(sent, 0.2 - 1e-9) || (at - stillSince >= 100 && apart(sent, 0.001));
  }
  function wallRect(q) {
    if (!q) return null;
    const xs = [q.blx, q.brx, q.trx, q.tlx], ys = [q.bly, q.bry, q.try, q.tly];
    const x = Math.round(Math.min(...xs)), y = Math.round(Math.min(...ys));
    const width = Math.round(Math.max(...xs) - Math.min(...xs)), height = Math.round(Math.max(...ys) - Math.min(...ys));
    return width < 40 || height < 40 ? null : { x, y, width, height, viewportHeight: q.viewportHeight };
  }
  const WALL_CUTOUT = Object.freeze({ x: SC.x + 0.015 * NORMAL.x, y: SC.y + 0.015 * NORMAL.y, z: SC.z + 0.015 * NORMAL.z, w: SW, h: SH, rx: TILT, ry: 0 });
  function syncWallViewport(vp, vw, vh) {
    const inHall = typeof scene !== 'undefined' && scene === '大厅';
    if (!inHall) {
      if (wall.parked && wall.quad) { wall.quad = null; postWall('quad', { quad: null }); }
      return null;
    }
    wall.vp = vp; wall.vw = vw; wall.vh = vh;
    const b = wallBridge();
    if (wall.docked) {
      if (wall.ease < 1) return null;                    // wait for the camera to settle on the screen
      const rect = wallRect(projectWallQuad(vp, vw, vh, 0));
      if (!rect) return null;
      if (wall.ui?.bar) {
        const top = Math.max(12, Math.round(rect.y - 58)) + 'px';
        if (wall.ui.bar.style.top !== top) wall.ui.bar.style.top = top;
      }
      const changed = !wall.rect || ['x', 'y', 'width', 'height'].some(k => Math.abs(rect[k] - wall.rect[k]) >= 2);
      if (!wall.openSent) {
        const resuming = wall.nativeOpened;                 // live page already exists: unpark it, never reload
        wall.openSent = wall.nativeOpened = true; wall.rect = rect;
        postWall('open', { rect, fillVideo: wall.vinyl, resume: resuming });
        if (follow.on && typeof setTimeout === 'function') setTimeout(() => driveFollow(true), 1200);
      } else if (changed) { wall.rect = rect; postWall('resize', { rect }); }
      return null;
    }
    if (wall.parked && b) {
      if (!wall.nativeOpened) return null;
      if (wall.vinyl || st.local.on) {                   // WebGL draws the vinyl / local BGM stage; the page stays hidden
        if (wall.quad !== null) { wall.quad = null; postWall('quad', { quad: null }); }
        return null;
      }
      const quad = projectWallQuad(vp, vw, vh, b.cutout ? BLEED : 0);
      if (quadChanged(quad, wall.quad)) { wall.quad = quad; postWall('quad', { quad }); }
      return b.cutout && quad ? WALL_CUTOUT : null;
    }
    return null;
  }
  function resetWall() {
    wall.docked = wall.parked = wall.openSent = wall.nativeOpened = false;
    wall.rect = wall.quad = wall.from = null; wall.ease = 0;
    follow.on = false; follow.sig = '';
    st.webVinyl = null; stage.key = ''; stage.pos = NaN;
    if (st.native.netease?.web) st.native.netease = null;   // only ever the page's title, gone with the page
    if (wall.ui?.bar) wall.ui.bar.hidden = true;
    broadcastStereo(); refreshUi();
  }
  // Ownership handoff: webroom / cinema call this right before they open their own native wall.
  function releaseWall() {
    if (!wall.docked && !wall.parked && !wall.nativeOpened) return false;
    resetWall();
    return true;
  }
  function closeWall() {
    const had = wall.docked || wall.parked || wall.nativeOpened;
    if (had) postWall('close', {});
    resetWall();
    if (typeof clearKeys === 'function') clearKeys();
  }
  function parkWall() {
    if (!wall.docked) return;
    if (!wall.nativeOpened) { closeWall(); return; }
    wall.docked = false; wall.parked = true; wall.openSent = false; wall.rect = null; wall.from = null; wall.ease = 0;
    let immediate = (wall.vp && wall.vw > 0 && wall.vh > 0)
      ? projectWallQuad(wall.vp, wall.vw, wall.vh, wallBridge()?.cutout ? BLEED : 0) : null;
    if (wall.vinyl) immediate = null;
    wall.quad = immediate;
    if (wall.ui?.bar) wall.ui.bar.hidden = true;
    postWall('park', { keepAudio: wall.keepAudio, fillVideo: wall.vinyl, baseWidth: 1280, baseHeight: 720, quad: immediate });
    if (typeof clearKeys === 'function') clearKeys();
  }
  function handleEscape() {
    if (wall.docked) parkWall();
  }
  function setVinyl(on) {
    wall.vinyl = !!on;
    const u = wall.ui;
    if (u?.vinyl) u.vinyl.setAttribute('aria-pressed', String(wall.vinyl));
    if (u?.pick) u.pick.setAttribute('aria-pressed', String(!wall.vinyl));
    if (wall.nativeOpened) postWall('fill', { fillVideo: wall.vinyl });
  }
  function nativeState(s) {
    if (!s || typeof s !== 'object' || !(wall.docked || wall.parked)) return;
    if (typeof houseStudy !== 'undefined' && houseStudy.holdsWall()) return;
    const u = String(s.url || '');
    if (u && /^https?:\/\//i.test(u)) wall.url = u;
    const title = String(s.title || '').replace(/\s*[-–—]\s*网易云音乐\s*$/, '').trim();
    if (title && title !== '网易云音乐') {
      st.native.netease = Object.assign({}, st.native.netease || { running: true, state: 'playing', artist: '', volume: 60, web: true }, { title });
    }
    broadcastStereo(); refreshUi();
  }
  function wireWall() {
    if (wall.wired || typeof document === 'undefined') return !!wall.ui;
    const get = id => document.getElementById(id);
    const bar = get('stereoWallBar');
    if (!bar) return false;
    wall.wired = true;
    const u = wall.ui = { bar, vinyl: get('stereoWallVinyl'), pick: get('stereoWallPick'), audio: get('stereoWallAudio') };
    const on = (id, fn) => get(id)?.addEventListener('click', fn);
    const navigate = (action) => () => { if (wall.rect) postWall(action, { rect: wall.rect }); else postWall(action, {}); };
    on('stereoWallPick', () => {
      setVinyl(false);
      if (!wall.nativeOpened || !/^https?:\/\/([^/]*\.)?music\.163\.com\b/i.test(wall.url || '')) {
        wall.url = NETEASE_URL;
        postWall('navigate', wall.rect ? { rect: wall.rect } : {});
      }
    });
    on('stereoWallVinyl', () => setVinyl(!wall.vinyl));
    on('stereoWallBack', navigate('back'));
    on('stereoWallForward', navigate('forward'));
    on('stereoWallReload', navigate('reload'));
    on('stereoWallAudio', () => {
      wall.keepAudio = !wall.keepAudio;
      u.audio.setAttribute('aria-pressed', String(wall.keepAudio));
      u.audio.textContent = wall.keepAudio ? '♪ 留声' : '♪ 静音';
    });
    on('stereoWallDesk', () => { parkWall(); openDesk('music'); });
    on('stereoWallPark', parkWall);
    on('stereoWallClose', closeWall);
    bar.addEventListener('keydown', e => { if (e.code === 'Escape') { e.preventDefault(); e.stopPropagation(); parkWall(); } });
    return true;
  }
  // Open the host's NetEase page: on this player's own overhead screen, or in a new tab without the Mac bridge.
  const NETEASE_PAGE = /^https:\/\/(?:[a-z0-9-]+\.)*music\.163\.com(?:[/?#]|$)/i;
  function openSynced(url) {
    const page = NETEASE_PAGE.test(url || '') ? url : NETEASE_URL;
    if (!wallBridge()) { try { if (typeof window !== 'undefined') window.open(page, '_blank', 'noopener,noreferrer'); } catch {} return; }
    const prevUrl = wall.url;
    const live = wall.nativeOpened && prevUrl !== page;
    wall.url = page;
    if (!openMusicScreen()) { wall.url = prevUrl; return; }
    if (live) postWall('navigate', {});   // a page is already up: take it to the host's song
  }
  // Click on the overhead screen (or the 「在顶部大屏打开网易云」 button).
  function openMusicScreen() {
    const inHall = typeof scene !== 'undefined' && scene === '大厅';
    if (!wallBridge() || !inHall || typeof document === 'undefined' || !wireWall()) { openDesk('netease'); return false; }
    if (st.local.on) pauseLocal();
    st.mode = 'netease';
    if (wall.mutedByLocal) { wall.keepAudio = true; wall.mutedByLocal = false; }
    if (!wall.nativeOpened) wall.vinyl = false;
    stage.key = '';
    if (wall.docked) return true;
    if (typeof houseStudy !== 'undefined') houseStudy.releaseWall();
    if (typeof houseWebRoom !== 'undefined') houseWebRoom?.close?.();
    if (typeof houseCinema !== 'undefined') houseCinema?.stopWallProjection?.();
    if (typeof desk !== 'undefined' && desk.open) { try { desk.close(); } catch {} }
    if (typeof clearKeys === 'function') clearKeys();
    wall.docked = true; wall.parked = false; wall.openSent = false; wall.rect = null; wall.quad = null;
    wall.from = null; wall.ease = 0;
    if (wall.ui.audio) {
      wall.ui.audio.setAttribute('aria-pressed', String(wall.keepAudio));
      wall.ui.audio.textContent = wall.keepAudio ? '♪ 留声' : '♪ 静音';
    }
    if (wall.ui.vinyl) wall.ui.vinyl.setAttribute('aria-pressed', String(wall.vinyl));
    if (wall.ui.pick) wall.ui.pick.setAttribute('aria-pressed', String(!wall.vinyl));
    wall.ui.bar.hidden = false;
    broadcastStereo();
    return true;
  }

  // Arrow keys on the hall's overhead page, parked or docked.
  function wallKey(code) {
    if (!/^Arrow(Left|Right|Up|Down)$/.test(code) || !(wall.parked || wall.docked) || !wall.nativeOpened) return false;
    if (typeof scene === 'undefined' || scene !== '大厅') return false;
    if (typeof houseStudy !== 'undefined' && houseStudy.holdsWall()) return false;
    return postWall('key', { key: code });
  }

  // ------------------------------------------------------------ picking / prompt
  function action() {
    if (typeof scene === 'undefined' || scene !== '大厅' || typeof kid === 'undefined') return null;
    if (kid.level === 1 || kid.seated) return null;
    if (typeof inRoom === 'function' && inRoom()) return null;
    if (Math.hypot(kid.x - POS.x, kid.z - POS.z) > REACH) return null;
    return { kind: 'stereo', label: '大厅音响', prompt: PROMPT };
  }
  // Pick box in hall-local metres (used by house.js pickScene).
  const BOX = Object.freeze({ min: [POS.x - 0.2, 0, POS.z - 0.9], max: [POS.x + 0.2, 1.32, POS.z + 0.9] });

  // ------------------------------------------------------------ native bridge (user clicks only)
  const bridge = () => {
    const d = typeof window !== 'undefined' ? window.houseDesktop : null;
    return d && typeof d.postMessage === 'function' ? d : null;
  };
  function send(app, cmd, value) {
    if ((cmd === 'playpause' || cmd === 'launch' || cmd === 'openweb') && st.local.on) pauseLocal();
    const b = bridge();
    if (!b) return false;
    try { b.postMessage(value === undefined ? { action: 'stereo', app, cmd } : { action: 'stereo', app, cmd, value }); return true; }
    catch { return false; }
  }
  function onNativeStatus(p) {
    if (!p || typeof p !== 'object') return;
    const app = p.app === 'netease' ? 'netease' : p.app === 'music' ? 'music' : null;
    if (!app) return;
    const wasPlaying = st.native[app]?.state === 'playing';
    st.native[app] = {
      running: Boolean(p.running), state: String(p.state || p.status || ''),
      title: String(p.title || ''), artist: String(p.artist || ''),
      volume: Number.isFinite(p.volume) ? p.volume : null,
      hint: p.hint ? String(p.hint) : '',
      error: p.error ? String(p.error) : '',
    };
    if (st.native[app].state === 'playing' && !wasPlaying && st.local.on) pauseLocal();
    stage.key = '';
    broadcastStereo(); refreshUi();
  }
  const nativePlaying = () => ['music', 'netease'].some(a => st.native[a]?.state === 'playing');
  const isPlaying = () => st.local.on || nativePlaying() || !!(st.webVinyl?.playing && onWall()) || !!remoteTrack()?.playing;
  // Live music.163.com state pushed by the Mac bridge: title, artist, lyrics, progress and a CORS-safe cover data URL.
  function onWebVinylState(p) {
    if (!p || typeof p !== 'object') return;
    const prev = st.webVinyl;
    const nextTitle = String(p.title || '').slice(0, 80);
    const rawLyrics = Array.isArray(p.lyrics) ? p.lyrics.slice(0, 160).map(x => String(x).trim().slice(0, 120)).filter(Boolean) : [];
    const sameSong = !!(prev && prev.title && prev.title === nextTitle);
    const lyrics = rawLyrics.length ? rawLyrics : (sameSong ? prev.lyrics : []);
    const idx = Number.isFinite(p.activeIdx) && p.activeIdx >= 0 ? Math.floor(p.activeIdx) : (sameSong && !rawLyrics.length ? prev.activeIdx : -1);
    const wv = st.webVinyl = {
      title: nextTitle, artist: String(p.artist || '').slice(0, 80),
      playing: !!p.playing, time: String(p.time || '').slice(0, 24), lyrics, activeIdx: idx < lyrics.length ? idx : -1,
      coverUrl: typeof p.coverUrl === 'string' ? p.coverUrl : '',
      songUrl: typeof p.songUrl === 'string' && NETEASE_PAGE.test(p.songUrl) ? p.songUrl : (prev ? prev.songUrl : ''),
      coverData: prev ? prev.coverData : '', coverImg: prev ? prev.coverImg : null, coverReady: prev ? prev.coverReady : false,
    };
    const data = typeof p.coverDataUrl === 'string' && p.coverDataUrl.startsWith('data:image/') ? p.coverDataUrl : '';
    if (data && data !== wv.coverData && typeof Image === 'function') {
      wv.coverData = data; wv.coverReady = false; wv.coverImg = null;
      try {
        const img = new Image();
        img.onload = () => {
          const cur = st.webVinyl;                      // may have been replaced by a newer state since
          if (!cur || cur.coverData !== data) return;
          cur.coverImg = img; cur.coverReady = true; stage.key = '';
        };
        img.src = data;
      } catch { wv.coverData = ''; }
    }
    if (wv.title && st.native.netease?.web) st.native.netease = null;   // the live state knows better than a page title
    if (wv.playing && st.local.on && (wall.docked || !prev?.playing)) pauseLocal();
    stage.key = '';
    broadcastStereo(); refreshUi();
  }

  // ------------------------------------------------------------ multiplayer: host sends, guest shows
  const sent = { key: '', at: 0, pos: -1 };
  const STEADY_MS = 1500;
  function stereoPayload() {
    const own = ownTrack();
    const out = { source: 'none', url: '', title: '', artist: '', playing: false, pos: 0, dur: 0, rate: 1, lyricWindow: [], lyricActive: -1 };
    if (!own) return out;
    const secs = v => (Number.isFinite(v) && v > 0 ? v : 0);
    Object.assign(out, { source: own.source, title: own.title, artist: own.artist, playing: own.playing, pos: secs(own.pos), dur: secs(own.dur) });
    if (own.source === 'netease' && onWall()) {
      const candidate = own.web?.songUrl || wall.url || '';
      if (NETEASE_PAGE.test(candidate)) out.url = candidate;
    }
    const lines = own.web?.lyrics || [];
    if (lines.length) {
      const idx = own.web.activeIdx, from = Math.max(0, idx - 3);
      out.lyricWindow = lines.slice(from, Math.max(0, idx) + 4).slice(0, 7);
      out.lyricActive = idx >= 0 ? idx - from : -1;
    }
    return out;
  }
  // Host only: at once when the source, song, play state or lyric line changes; else at most every 1.5 s.
  function broadcastStereo() {
    const net = typeof window !== 'undefined' ? window.houseNet : null;
    if (!net?.isHost?.() || typeof net.sendStereoState !== 'function') { sent.key = ''; return false; }
    if (st.remote) st.remote = null;
    const p = stereoPayload(), now = Date.now();
    const key = JSON.stringify([p.source, p.url, p.title, p.artist, p.playing, p.lyricWindow, p.lyricActive]);
    if (key === sent.key && (p.pos === sent.pos || now - sent.at < STEADY_MS)) return false;
    try { if (net.sendStereoState(p) === false) return false; } catch { return false; }
    sent.key = key; sent.at = now; sent.pos = p.pos;
    return true;
  }
  const follow = { on: false, at: 0, sig: '' };
  function setFollow(on) {
    follow.on = !!on;
    if (!follow.on) follow.sig = '';
    refreshUi();
  }
  function driveFollow(force = false) {
    const r = st.remote;
    if (!follow.on || !r || r.source !== 'netease' || !wallBridge() || !wall.nativeOpened) return false;
    const idm = /song\?id=(\d{1,16})/.exec(r.url || '');
    const songId = idm ? idm[1] : '';
    const sig = songId + '|' + (r.playing ? 1 : 0);
    const now = Date.now();
    if (!force && sig === follow.sig && now - follow.at < STEADY_MS) return false;
    follow.sig = sig; follow.at = now;
    postWall('syncStereo', { songId, playing: r.playing, pos: remotePos(r), dur: r.dur });
    return true;
  }
  // Guest: the host's music as relayed by net.js, or null when it stops or the room is left.
  function applyRemoteState(sync, serverNowMs) {
    if (!sync || typeof sync !== 'object' || !Object.keys(SOURCE).includes(sync.source)) {
      if (follow.on && wallBridge() && wall.nativeOpened) postWall('syncStereo', { songId: '', playing: false, pos: 0, dur: 0 });
      follow.on = false; follow.sig = '';
      st.remote = null;
    } else {
      const num = v => (Number.isFinite(v) && v > 0 ? v : 0), text = v => String(v ?? '').slice(0, 120);
      const lyricWindow = Array.isArray(sync.lyricWindow) ? sync.lyricWindow.slice(0, 7).map(text) : [];
      const active = Number.isInteger(sync.lyricActive) && sync.lyricActive >= 0 && sync.lyricActive < lyricWindow.length ? sync.lyricActive : -1;
      const lead = Number.isFinite(serverNowMs) && Number.isFinite(sync.serverTime) ? Math.max(0, (serverNowMs - sync.serverTime) / 1000) : 0;
      const safeUrl = sync.source === 'netease' && typeof sync.url === 'string' && sync.url.length <= 512 && NETEASE_PAGE.test(sync.url) ? sync.url : '';
      st.remote = { source: sync.source, url: safeUrl, title: text(sync.title), artist: text(sync.artist),
        playing: !!sync.playing, pos: num(sync.pos), dur: num(sync.dur), rate: Math.max(0.5, Math.min(2, num(sync.rate) || 1)), lyricWindow, lyricActive: active,
        lead, receivedAt: Date.now() };
    }
    stage.key = '';
    if (follow.on) driveFollow();
    refreshUi();
  }

  // ------------------------------------------------------------ built-in ambient engine (Mode C)
  const NOTE = n => 440 * Math.pow(2, (n - 69) / 12);
  const PROGRESSIONS = {
    day:   [[60, 64, 67, 71], [57, 60, 64, 67], [53, 57, 60, 64], [55, 59, 62, 65]],
    dusk:  [[62, 65, 69, 72], [55, 59, 62, 65], [60, 64, 67, 71], [57, 60, 64, 67]],
    night: [[57, 60, 64, 67, 71], [53, 57, 60, 64], [60, 64, 67, 71], [52, 55, 59, 62]],
  };
  function period() {
    let h = 12;
    try { if (typeof houseSky !== 'undefined' && houseSky.hourNow) h = houseSky.hourNow(); } catch {}
    return h >= 7 && h < 16.5 ? 'day' : h >= 16.5 && h < 20 ? 'dusk' : 'night';
  }
  function ensureAudio() {
    if (ctx) return ctx;
    const AC = typeof window !== 'undefined' ? (window.AudioContext || window.webkitAudioContext) : null;
    if (!AC) return null;
    try {
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = st.local.volume * 0.5;
      master.connect(ctx.destination);
    } catch { ctx = master = null; }
    return ctx;
  }
  function tone(freq, t, dur, vel) {
    for (const [mul, amp, decay] of [[1, 1, 1], [2, 0.28, 0.5], [4, 0.07, 0.25]]) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sine'; o.frequency.value = freq * mul;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(vel * amp, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur * decay);
      o.connect(g); g.connect(master);
      o.start(t); o.stop(t + dur * decay + 0.05);
    }
  }
  function schedule() {
    if (!ctx || !st.local.on) return;
    broadcastStereo();                                   // also tells a room opened while the BGM was already on
    const prog = PROGRESSIONS[period()], beat = period() === 'night' ? 0.8 : 0.62;
    while (nextT < ctx.currentTime + 0.6) {
      const chord = prog[Math.floor(step / 8) % prog.length], k = step % 8;
      if (k === 0) chord.forEach((n, i) => tone(NOTE(n - 12), nextT + i * 0.03, beat * 6, 0.07));
      if (k % 2 === 0 || k === 5) tone(NOTE(chord[(k * 3 + (step >> 3)) % chord.length] + 12), nextT, beat * 3, 0.05);
      step++; nextT += beat;
    }
  }
  function yieldWallToLocal() {
    follow.on = false; follow.sig = '';
    if (wall.parked && wall.nativeOpened) {
      if (wall.keepAudio) { wall.mutedByLocal = true; wall.keepAudio = false; }
      wall.quad = null;
      postWall('park', { keepAudio: false, fillVideo: true, baseWidth: 1280, baseHeight: 720, quad: null });
    }
    stage.key = '';
  }
  function playLocal() {
    pauseTrack();
    if (!ensureAudio()) return false;
    try { ctx.resume?.(); } catch {}
    st.local.on = true; st.local.track = -1; st.mode = 'local';
    yieldWallToLocal();
    nextT = ctx.currentTime + 0.05; step = 0;
    if (!timer) timer = setInterval(schedule, 200);
    schedule(); broadcastStereo(); refreshUi();
    return true;
  }
  function stopAmbient() {
    if (timer) { clearInterval(timer); timer = 0; }
  }
  function pauseTrack() {
    if (audioEl) { try { audioEl.pause(); } catch {} }
  }
  function pauseLocal() {
    const was = st.local.on;
    st.local.on = false;
    stopAmbient(); pauseTrack();
    stage.key = '';
    if (was) { broadcastStereo(); refreshUi(); }
  }
  function setLocalVolume(v) {
    st.local.volume = clamp01(v);
    if (master) master.gain.value = st.local.volume * 0.5;
    if (audioEl) audioEl.volume = st.local.volume;
  }
  // Album tracks (albums[i].music is a Blob): one-click jukebox.
  function albumTracks() {
    const out = [];
    if (typeof albums === 'undefined' || !Array.isArray(albums)) return out;
    albums.forEach((a, i) => { if (a && typeof Blob !== 'undefined' && a.music instanceof Blob) out.push({ i, name: String(a.name || '相册 ' + (i + 1)), blob: a.music }); });
    return out;
  }
  // The saved albums are read the first time the 相册黑胶 sleeve is opened (once per visit if it fails).
  let albumsAsked = false;
  function loadAlbums() {
    if (albumsAsked || typeof galleryLoaded === 'undefined' || galleryLoaded ||
        typeof ensureGalleryLoaded !== 'function' || window.houseGalleryRemote?.()) return false;
    const u = st.ui;
    albumsAsked = true;
    ensureGalleryLoaded().then(() => {
      if (st.ui === u && deckOpen() && st.mode === 'album') showRecord('album');
      albumsAsked = false;
      refreshUi();
    });
    return true;
  }
  function playTrack(t, index) {
    if (typeof Audio !== 'function' || typeof URL === 'undefined') return;
    stopAmbient(); st.local.on = false;
    if (audioUrl) { try { URL.revokeObjectURL(audioUrl); } catch {} audioUrl = ''; }
    try {
      if (!audioEl) {
        audioEl = new Audio();
        audioEl.addEventListener?.('timeupdate', () => { if (st.local.on && st.local.track >= 0 && !audioEl.paused) broadcastStereo(); });
      }
      audioUrl = URL.createObjectURL(t.blob);
      audioEl.src = audioUrl; audioEl.loop = true; audioEl.volume = st.local.volume;
      const p = audioEl.play();
      st.local.on = true; st.local.track = index; st.mode = 'album';
      yieldWallToLocal();
      if (p && p.catch) p.catch(() => { st.local.on = false; stage.key = ''; broadcastStereo(); refreshUi(); });
    } catch { st.local.on = false; }
    broadcastStereo(); refreshUi();
  }

  // Auto-duck: any other media element (cinema, network room) that starts playing pauses the BGM.
  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('play', e => { if (e.target !== audioEl && st.local.on) pauseLocal(); }, true);
  }

  // ------------------------------------------------------------ the listening deck (inside #desk)
  const mk = (tag, text, parent, fn, cls) => {
    const el = document.createElement(tag);
    if (text) el.textContent = text;
    if (fn) el.addEventListener('click', fn);
    if (cls) el.className = cls;
    if (tag === 'button') el.type = 'button';
    if (parent) parent.appendChild(el);
    return el;
  };
  const setText = (el, text) => { if (el && el.textContent !== text) el.textContent = text; };
  function status(app) {
    const s = st.native[app];
    if (!bridge()) return '浏览器模式 · 请在 Mac 桌面端使用，或改放「小屋 BGM」';
    if (!s) return '点「刷新」读取播放信息';
    if (s.hint) return s.hint;
    if (s.error) return s.error + ' · 若提示权限，请在 系统设置 › 隐私与安全性 › 自动化 中允许';
    if (!s.running) return '应用未运行 · 点下方按钮打开';
    if (app === 'netease' && !s.title) return '网易云音乐运行中 · 可用下方按钮或键盘媒体键控制（音量 ' + (s.volume ?? '--') + '%）';
    return (s.state === 'playing' ? '▶ ' : s.state === 'paused' ? '⏸ ' : '■ ') + (s.title || '（无曲目）') + (s.artist ? ' — ' + s.artist : '');
  }
  const deckOpen = () => !!st.ui && typeof desk !== 'undefined' && !!desk.open;
  // Live parts only: the record on the platter, VU bars, now-playing card, host card, status line.
  function refreshUi() {
    const u = st.ui;
    if (!deckOpen()) return;
    const playing = isPlaying(), info = trackInfo(), r = remoteTrack(), own = r ? null : ownTrack();
    u.root.classList.toggle('is-playing', playing);
    setText(u.state, playing ? '正在播放 · ' + info.src : own || r ? '已暂停 · ' + info.src : '唱针已抬起 · 选一张唱片吧');
    setText(u.title, info.title);
    setText(u.artist, own || r ? info.artist : '四张唱片，四种音乐');
    const at = r ? { pos: remotePos(r), dur: r.dur } : own || { pos: 0, dur: 0 };
    u.time.hidden = !(at.dur > 0);
    setText(u.clock, span(at.pos, at.dur));
    u.fill.style.width = (at.dur > 0 ? clamp01(at.pos / at.dur) * 100 : 0).toFixed(1) + '%';
    refreshHost(u);
    const ambient = st.local.on && st.local.track < 0;
    if (st.mode === 'local') {
      setText(u.info, ambient ? '▶ 正在播放氛围 BGM' : '⏸ 已暂停');
      setText(u.toggle, ambient ? '⏸ 暂停' : '▶ 播放');
    } else if (st.mode === 'album') {
      setText(u.info, u.tracks.length ? (st.local.on && st.local.track >= 0 ? '▶ 正在播放相册曲目' : '点一张唱片开始播放') : albumsAsked ? '正在载入相册…' : '还没有唱片 · 给相册添加音乐后，会出现在这里');
      u.tracks.forEach((b, k) => b.setAttribute('aria-pressed', String(st.local.on && st.local.track === k)));
      if (u.toggle) u.toggle.disabled = !(st.local.on && st.local.track >= 0);
    } else setText(u.info, status(st.mode));
  }
  function refreshHost(u) {
    const r = st.remote;
    u.host.hidden = !r;
    if (!r) return;
    setText(u.hostText, (r.playing ? '🎵 房主正在播：' : '🎵 房主暂停了：') + (r.title || SOURCE[r.source]));
    const page = r.source === 'netease' && r.url;
    u.hostGo.hidden = !(page || r.source === 'local');
    setText(u.hostGo, page ? (wallBridge() ? (follow.on ? '✓ 同步收听中（点此停止）' : '在顶部大屏打开同款网易云') : '在网页里打开同款网易云 ↗') : '同步小屋 BGM');
  }
  function joinHost() {
    const r = st.remote;
    if (!r) return;
    if (r.source === 'netease' && r.url) {
      if (wallBridge() && follow.on) { setFollow(false); return; }
      if (wallBridge()) setFollow(true);
      openSynced(r.url);
      driveFollow(true);
    } else if (r.source === 'local') { showRecord('local'); playLocal(); }
  }
  const SLEEVES = [
    ['screen', '网易云', '顶部巨幕', '游戏内选歌 · 歌词大屏'],
    ['music', 'Apple Music', 'Mac 音乐', '遥控本机曲库'],
    ['local', '小屋 BGM', '氛围音乐', '随清晨、黄昏与夜晚变换'],
    ['album', '相册黑胶', '我的唱片', '相册里的音乐'],
  ];
  function buildDeck() {
    if (typeof sheet === 'function') sheet('大厅 Hi-Fi 音响');
    else { desk.replaceChildren(); if (!desk.open && desk.showModal) desk.showModal(); }
    desk.classList.remove('instrument');
    desk.classList.add('stereo-deck');
    desk.addEventListener?.('close', onDeskClose);
    const box = (cls, parent, tag = 'div') => mk(tag, '', parent, null, cls);
    const root = box('deck-body', desk), u = st.ui = { root, sleeves: {}, tracks: [] };
    // Left: the turntable. Decoration only, the card under it says the same in words.
    const left = box('deck-player', root), plinth = box('deck-plinth', left);
    plinth.setAttribute('aria-hidden', 'true');
    const disc = box('deck-disc', box('deck-platter', plinth));
    box('deck-label', disc);
    box('deck-arm', plinth);
    const vu = box('deck-vu', plinth);
    for (let i = 0; i < 9; i++) box('', vu, 'i');
    const now = box('deck-now', left);
    u.state = box('deck-state', now, 'p');
    u.title = box('deck-title', now, 'p');
    u.title.setAttribute('aria-live', 'polite');
    u.artist = box('deck-artist', now, 'p');
    u.time = box('deck-time', now);
    u.fill = box('', box('deck-bar', u.time), 'i');
    u.clock = box('', u.time, 'span');
    // Right: the host's card (online guests), the record crate and the controls of the chosen record.
    const right = box('deck-shelf', root);
    u.host = box('deck-host', right);
    u.hostText = box('', u.host, 'p');
    u.hostGo = mk('button', '', u.host, joinHost, 'deck-primary');
    const crate = box('deck-crate', right);
    crate.setAttribute('role', 'group');
    crate.setAttribute('aria-label', '唱片架');
    for (const [key, name, sub, note] of SLEEVES) {
      const b = u.sleeves[key] = mk('button', '', crate, () => (key === 'screen' ? openMusicScreen() : showRecord(key)), 'deck-sleeve sleeve-' + key);
      const art = box('deck-art', b, 'span');
      art.setAttribute('aria-hidden', 'true');
      box('deck-peek', art, 'span');
      box('deck-cover', art, 'span');
      mk('strong', name, b);
      mk('small', sub, b);
      b.title = note;
    }
    u.panel = box('deck-panel', right);
  }
  function onDeskClose() {
    if (desk.open && st.ui?.root?.isConnected) return;     // closed and reopened in one go: still our deck
    desk.removeEventListener?.('close', onDeskClose);
    desk.classList.remove('stereo-deck');
    if (st.poll) { clearInterval(st.poll); st.poll = 0; }
    st.ui = null;
  }
  // Puts one record's controls on the panel; the turntable and the crate stay as they are.
  function showRecord(mode) {
    const u = st.ui;
    if (!u) return openDesk(mode);
    st.mode = mode;
    stage.key = '';
    for (const [key, b] of Object.entries(u.sleeves)) b.setAttribute('aria-pressed', String(key === (mode === 'netease' ? 'screen' : mode)));
    u.panel.replaceChildren();
    u.toggle = null; u.tracks = [];
    const line = () => mk('div', '', u.panel, null, 'deck-row');
    const volume = (value, type, set) => {
      const l = mk('label', '音量', line(), null, 'deck-volume'), r = mk('input', '', l);
      r.type = 'range'; r.min = '0'; r.max = '100'; r.value = String(Math.round(value));
      r.setAttribute('aria-label', '音量');
      r.addEventListener(type, () => set(+r.value));
    };
    u.info = mk('p', '', u.panel, null, 'deck-info');
    if (mode === 'local') {
      u.toggle = mk('button', '', line(), () => (st.local.on && st.local.track < 0 ? pauseLocal() : playLocal()), 'deck-primary');
      volume(st.local.volume * 100, 'input', v => setLocalVolume(v / 100));
      mk('p', '影院或网络房开始播放时，会自动暂停。', u.panel, null, 'deck-hint');
    } else if (mode === 'album') {
      loadAlbums();
      const tracks = albumTracks();
      if (tracks.length) {
        const list = mk('div', '', u.panel, null, 'deck-tracks');
        u.tracks = tracks.map((t, k) => mk('button', t.name, list, () => playTrack(t, k), 'deck-track'));
        u.toggle = mk('button', '⏸ 暂停', line(), pauseLocal);
        volume(st.local.volume * 100, 'input', v => setLocalVolume(v / 100));
      }
    } else {
      const cmd = c => () => { send(mode, c); setTimeout(() => send(mode, 'status'), 400); };
      if (mode === 'netease' && wallBridge()) mk('button', '在顶部 3D 大屏打开网易云', line(), openMusicScreen, 'deck-primary');
      const row = line(), web = mode === 'netease' ? line() : row;
      if (bridge()) {
        mk('button', '⏮', row, cmd('prev')).setAttribute('aria-label', '上一首');
        u.toggle = mk('button', '播放 / 暂停', row, cmd('playpause'));
        mk('button', '⏭', row, cmd('next')).setAttribute('aria-label', '下一首');
        mk('button', '刷新', row, () => send(mode, 'status'));
        mk('button', mode === 'music' ? '打开 Apple Music' : '打开网易云 App（可选）', web, () => send(mode, 'launch'));
        volume(st.native[mode]?.volume ?? 50, 'change', v => send(mode, 'volume', v));
      }
      if (mode === 'netease') mk('button', '网易云网页版 ↗', web, () => {
        if (!send('netease', 'openweb')) {
          try { window.open(NETEASE_URL, '_blank', 'noopener,noreferrer'); } catch {}
        }
      });
      send(mode, 'status');
    }
    if (mode !== 'netease' && bridge()) mk('button', '网易云 App 遥控', u.panel, () => showRecord('netease'), 'deck-link');
    refreshUi();
  }
  // Entry point for E / click on the console and the screen bar's 「音响面板」.
  function openDesk(mode) {
    if (typeof desk === 'undefined' || typeof document === 'undefined') return;
    if (!deckOpen() || !st.ui.root.isConnected) buildDeck();
    showRecord(mode || st.mode);
    if (st.poll) clearInterval(st.poll);
    let beat = 0;
    st.poll = setInterval(() => {
      if (!deckOpen() || !st.ui.root.isConnected) { onDeskClose(); return; }
      refreshUi();                                          // the progress clock
      if (++beat % 3 === 0 && (st.mode === 'music' || st.mode === 'netease')) send(st.mode, 'status');
    }, 1000);
  }

  return Object.freeze({
    POS, BOX, REACH, PROMPT, SCREEN_BOX, SCREEN_CENTER: SC, DOCK_TARGET, DOCK_FOV,
    action, draw, openDesk, openMusicScreen, isOpen, isWallDocked, isWallParked: () => wall.parked, dockCamera, syncWallViewport,
    projectWallQuad, parkWall, handleEscape, wallKey, releaseWall, closeWall, nativeState, onNativeStatus, onWebVinylState, applyRemoteState, broadcastStereo, pauseLocal, isPlaying,
    get playing() { return isPlaying(); },
    performAction: () => openDesk(),
  });
})();
if (typeof window !== 'undefined') window.houseStereo = houseStereo;
if (typeof globalThis !== 'undefined') globalThis.houseStereo = houseStereo;
