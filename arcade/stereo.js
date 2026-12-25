'use strict';
// 大厅 Hi-Fi 音响: a walnut console on the 1F hall's east wall with three ways to play music:
//   A  Apple Music (Mac app bridge)   B  网易云音乐 (Mac app bridge + web)   C  built-in ambient BGM,
//   album tracks and this visit's own lossless files (never copied, never uploaded).
// C plays through the hall's Hi-Fi pair of audio-stage.js when that is loaded, else straight to the output.
// Classic script. Zero external deps, zero raw GL (only the batch helpers of room.js), all text via
// textContent, no AudioContext until the user clicks. Safe in a bare VM.
// In the Mac app it asks Apple Music and NetEase what they are playing once the house has booted and on
// coming into the hall, and hands a playing app's sound to the hall's stage.
// The console opens as a walnut-and-brass listening deck (five inputs, turntable, live meters,
// the hall's 6.1 acoustics) inside #desk.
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
    mode: 'local',                 // the input whose controls the deck shows: 'screen' | 'netease' | 'music' | 'album' | 'local'
    local: { on: false, volume: 0.5, track: -1, kind: 'ambient' },   // kind: 'ambient' | 'album' | 'file'; track: index in that list
    files: [],                     // this visit's own music: { name, artist, format, lossless, url, file }
    note: '',                      // a line for the album sleeve (skipped files, playback trouble)
    native: { music: null, netease: null },   // last status payload per app
    covers: { music: null, netease: null },   // each app's sleeve from the Mac bridge: { key, data, img, ready }
    ui: null,                      // live nodes of the open panel
    poll: 0,
    spin: 0,
    remote: null,                  // the host's music, as last synced (guests only)
    webVinyl: null,                // live music.163.com metadata (title / artist / lyrics / cover) from the Mac bridge
  };
  let ctx = null, master = null, timer = 0, nextT = 0, step = 0;
  let audioEl = null, audioUrl = '', playToken = 0;
  // Shared jukebox. Host: what is tapped for the broadcast. Guest: the host's live stream as heard here.
  const juke = { tap: null, retryAt: 0, quietAt: 0, holdUntil: 0 };
  // `carrier`: the host's id while they carry it (手持低音炮); '' = the hall's stage, as it always starts.
  const heard = { stream: null, el: null, handle: null, yielded: false, muted: false, volume: 0.85, timer: 0, unlock: null, carrier: '', fadeIn: false };
  // The house's virtual speakers and meters (audio-stage.js); without it everything plays as before.
  const audioStage = () => (typeof window !== 'undefined' ? window.houseAudioStage : null) || null;
  const bands = new Float32Array(16);
  // What this page plays is measured; what the Mac's stage has taken over is drawn from its levels.
  const spectrum = () => {
    const S = audioStage();
    return (st.local.on || S?.webStatus?.().live) && S?.getSpectrum?.(bands) ? bands : null;
  };

  // ------------------------------------------------------------ one sound at a time
  // The five sources: 'web' (the big screen's page), 'netease' and 'music' (Mac apps), 'local' (files and
  // album tracks) and 'bgm' (the house's ambient and welcome music, and a photo album's own song).
  const SOURCE_NAME = Object.freeze({ web: '网易云巨幕', netease: '网易云 App', music: 'Apple Music', local: '无损黑胶', bgm: '小屋 BGM', jukebox: '房主点歌机' });
  const SETTLE_MS = 3000;          // a source just paused may still report "playing" this long
  const PENDING_MS = 10000;        // an app just told to play takes this long to say so
  const held = { web: 0, music: 0, netease: 0 };
  let preferred = null;            // 'web' | 'netease' | 'music' | null: what the player last chose or started
  let pending = null;              // { app, until }
  const settling = key => Date.now() - held[key] < SETTLE_MS;
  function notify(text) {
    st.note = text;
    if (typeof window !== 'undefined' && window.houseAlerts?.push && window.houseLook?.locked?.()) window.houseAlerts.push({ id: 'audio-arbiter', text, ttl: 3600 });
    else if (typeof indoorToast === 'function') indoorToast(text);
  }
  function pauseWeb() {
    if (!wall.nativeOpened || !st.webVinyl?.playing) return false;
    held.web = Date.now();
    follow.on = false; follow.sig = '';
    postWall('syncStereo', { songId: '', playing: false, pos: 0, dur: 0 });
    st.webVinyl.playing = false;
    if (wall.parked) yieldWallToLocal();                 // parked: silent too, until it is played again
    return true;
  }
  // `winner` has started (or is being started): the other four fall silent.
  function arbitrateAudio(winner) {
    if (!Object.hasOwn(SOURCE_NAME, winner)) return [];
    const paused = [];
    if (winner in held) held[winner] = 0;
    if (winner === 'web' || winner === 'netease' || winner === 'music') preferred = winner;
    else preferred = null;
    if (pending?.app !== winner) pending = null;
    if (winner !== 'web' && pauseWeb()) paused.push('web');
    for (const app of ['music', 'netease']) {
      const n = st.native[app];
      if (winner === app || !n || n.web || n.state !== 'playing' || !bridge()) continue;
      held[app] = Date.now();
      send(app, 'pause');
      n.state = 'paused';
      paused.push(app);
    }
    // 'local' and 'bgm' share this page's player: starting one already replaces the other.
    if (winner !== 'local' && winner !== 'bgm' && st.local.on) {
      paused.push(st.local.kind === 'ambient' ? 'bgm' : 'local');
      pauseLocal();
    }
    if (winner !== 'bgm' && typeof window !== 'undefined' && window.houseStopWelcomeBgm?.()) paused.push('bgm');
    if (winner !== 'jukebox' && heard.stream && !heard.yielded) {     // this guest's own music comes first
      heard.yielded = true;
      driveRemote();
      paused.push('jukebox');
    }
    if (winner === 'web' && wall.mutedByLocal) {          // the page has the hall again: give it back its voice
      wall.keepAudio = true; wall.mutedByLocal = false;
      if (wall.parked && wall.nativeOpened) postWall('park', { keepAudio: true, fillVideo: wall.vinyl, baseWidth: 1280, baseHeight: 720, quad: wall.vinyl ? null : wall.quad });
    }
    const others = [...new Set(paused)];
    if (others.length) {
      const stage = winner === 'web' || winner === 'netease' || winner === 'music' ? ' 6.1 声场' : '';
      notify(`已自动暂停${others.map(k => SOURCE_NAME[k]).join('、')}，切换至${SOURCE_NAME[winner]}${stage}`);
    }
    stage.key = '';
    return others;
  }
  // Something of another source is sounding: an album's own song then waits its turn.
  const externalSounding = () => !!(st.webVinyl?.playing && onWall()) || nativePlaying() || (st.local.on && st.local.kind !== 'ambient');

  // ------------------------------------------------------------ 3D (<= 5 draws)
  let staticBatch, dynBatch;
  const WALNUT = '#6b4328', BRASS = '#c9a24a', CLOTH = '#241b17', AMBER = '#ffb347', GOLD = '#ffd23f';
  const TUBES = [0.235, 0.315, 0.395];       // z of the three valves, from the console's middle
  function staticItems() {
    const { x, z } = POS, it = [];
    const add = (cx, cy, cz, w, h, d, color) => it.push({ x: cx, y: cy, z: cz, w, h, d, color });
    add(x, 0.36, z, 0.34, 0.72, 0.96, WALNUT);                    // cabinet
    // Reference floorstanders, 1.62 m tall, inside BOX. Fronts step out 12 mm a layer: walnut -0.155, cloth -0.167,
    // brass -0.179, cones -0.191. Three paints for all of it: one more colour would be one more draw.
    for (const s of [-1, 1]) {
      const c = z + s * 0.68;
      for (const dx of [-0.165, 0.02]) for (const dz of [-0.14, 0.14]) add(x + dx, 0.017, c + dz, 0.05, 0.034, 0.05, BRASS);   // isolation feet
      add(x - 0.0175, 0.045, z + s * 0.694, 0.345, 0.03, 0.384, BRASS);   // plinth
      add(x + 0.0075, 0.82, c, 0.325, 1.54, 0.38, WALNUT);                // enclosure 0.05 .. 1.59
      add(x + 0.0015, 1.60, c, 0.337, 0.04, 0.404, BRASS);                // crown 1.58 .. 1.62
      add(x - 0.157, 0.81, c, 0.02, 1.38, 0.30, CLOTH);                   // grille
      for (const [y, ring, cone] of [[0.36, 0.24, 0.17], [0.72, 0.24, 0.17], [1.02, 0.16, 0.11]]) {   // two woofers, a midrange
        add(x - 0.169, y, c, 0.02, ring, ring, BRASS);
        add(x - 0.181, y, c, 0.02, cone, cone, CLOTH);
      }
      add(x - 0.169, 1.30, c, 0.02, 0.16, 0.20, BRASS);                   // tweeter plate
      add(x - 0.181, 1.30, c, 0.02, 0.06, 0.06, CLOTH);
      // VU meter: brass frame, dark dial; the lit scale in front of it is dynItems'.
      add(x - 0.17, 0.50, z + s * 0.385, 0.02, 0.14, 0.15, BRASS);
      add(x - 0.18, 0.50, z + s * 0.385, 0.02, 0.12, 0.13, CLOTH);
    }
    // Valve preamp beside the platter: walnut chassis, brass tray (its top deck at 0.785), a brass cap on each tube.
    add(x, 0.74, z + 0.315, 0.20, 0.06, 0.26, WALNUT);
    add(x, 0.775, z + 0.315, 0.18, 0.02, 0.236, BRASS);
    for (const k of TUBES) add(x, 0.910, z + k, 0.022, 0.02, 0.022, BRASS);
    add(x - 0.172, 0.69, z, 0.02, 0.03, 0.93, BRASS);               // cabinet top trim
    add(x - 0.172, 0.16, z, 0.02, 0.22, 0.8, CLOTH);               // cloth panel
    for (const k of [-0.385, 0.385]) add(x - 0.18, 0.345, z + k, 0.04, 0.05, 0.05, BRASS);  // knobs, one under each meter
    add(x, 0.735, z, 0.3, 0.025, 0.3, CLOTH);                      // vinyl platter
    add(x + 0.02, 0.77, z - 0.27, 0.03, 0.06, 0.03, BRASS);        // tonearm post
    add(x - 0.04, 0.8, z - 0.18, 0.03, 0.02, 0.26, BRASS);         // tonearm
    return it;
  }
  function dynItems(time, playing) {
    const { x, z } = POS, it = [], live = playing ? spectrum() : null;
    // Bars, tubes, meters and power lights share one amber, so they are one draw.
    const lamp = (cx, y, cz, w, h, d) => it.push({ x: cx, y, z: cz, w, h, d, color: AMBER, glow: playing ? 1 : 0.45 });
    for (const k of TUBES) lamp(x, 0.84, z + k, 0.035, 0.12, 0.035);
    for (const s of [-1, 1]) {
      lamp(x - 0.169, 0.17, z + s * 0.68, 0.02, 0.018, 0.018);           // power light
      // The needle is the dark gap between two lit halves of the scale.
      const from = s < 0 ? 0 : 8;
      let sum = 0;
      for (let i = from; live && i < from + 8; i++) sum += live[i] / 8;
      const level = live ? sum : playing ? 0.45 + 0.3 * Math.sin(time * 2.7 + s) * Math.sin(time * 1.1) : 0;
      const wide = 0.11, gap = 0.008, at = (0.12 + 0.76 * clamp01(level)) * (wide - gap), left = z + s * 0.385 - wide / 2;
      lamp(x - 0.19, 0.50, left + at / 2, 0.02, 0.085, at);
      lamp(x - 0.19, 0.50, left + (at + gap + wide) / 2, 0.02, 0.085, wide - gap - at);
    }
    for (let i = 0; i < 5; i++) {
      const lvl = live ? 0.12 + 0.88 * Math.max(live[i * 3], live[i * 3 + 1], live[i * 3 + 2])
        : playing ? 0.35 + 0.65 * Math.abs(Math.sin(time * (2.1 + i * 0.7) + i * 1.9)) : 0.12;
      const h = 0.04 + 0.2 * lvl;
      lamp(x - 0.176, 0.38 + h / 2, z - 0.26 + i * 0.13, 0.02, h, 0.06);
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
  // Frames stop while the player is elsewhere, so a gap means they have just come into the hall.
  let drawnAt = 0;
  function draw() {
    if (typeof scene === 'undefined' || scene !== '大厅') return 0;
    const now = Date.now();
    if (now - drawnAt > 5000) { probeApps(); syncWebSound(); }
    drawnAt = now;
    return drawConsole() + drawGallery() + drawScreen();
  }
  /* The hall's four fill speakers (galNW .. galSE of audio-stage.js), turned to the middle of the hall. The north
     pair hangs from the balcony's slab (underside y 5.1, edge |x| 6.6) on a brass rod behind its light strip; the
     south pair sits on the foyer's walls (face |x| 6.32), 0.28 m under the oak cornice. */
  let galleryBatch;
  function galleryItems() {
    const it = [], add = (x, y, z, w, h, d, color, ry = 0) => it.push({ x, y, z, w, h, d, color, ry });
    for (const s of [-1, 1]) for (const north of [true, false]) {
      const cx = s * 5.72, cz = north ? -5.5 : 13.5, cy = 4.15, ry = Math.atan2(-cx, north ? 5.5 : -5.5);
      const front = (dy, out, w, h, d, color) => add(cx + Math.sin(ry) * out, cy + dy, cz + Math.cos(ry) * out, w, h, d, color, ry);
      front(0, 0, 0.30, 0.52, 0.24, WALNUT);                       // face at 0.120, then 15 mm a layer
      front(0, 0.12, 0.25, 0.46, 0.03, CLOTH);
      front(-0.07, 0.135, 0.18, 0.18, 0.03, BRASS);
      front(-0.07, 0.15, 0.13, 0.13, 0.03, CLOTH);
      front(0.145, 0.135, 0.09, 0.09, 0.03, BRASS);
      front(0.145, 0.15, 0.04, 0.04, 0.03, CLOTH);
      const end = north ? 6.74 : 6.33;
      add(s * (5.80 + end) / 2, cy, cz, end - 5.80, 0.04, 0.04, BRASS);     // arm, its inner end inside the walnut
      if (north) {
        add(s * 6.72, 4.625, cz, 0.04, 0.99, 0.04, BRASS);                  // rod up into the slab
        add(s * 6.72, 5.095, cz, 0.12, 0.03, 0.12, BRASS);                  // canopy
      } else add(s * 6.305, cy, cz, 0.04, 0.16, 0.12, BRASS);               // wall plate
    }
    return it;
  }
  function drawGallery() {
    if (typeof createStaticBatch !== 'function' || typeof drawBatch !== 'function') return 0;
    if (typeof structureLog !== 'undefined' && structureLog) return 0;
    // In a cutaway view nothing may float where its wall or its balcony was taken away.
    const off = typeof cutawayState !== 'undefined' ? cutawayState?.hiddenGroups : null;
    if (off && ['hall-east', 'hall-west', 'hall-balc-e', 'hall-balc-w'].some(g => off.has(g))) return 0;
    try {
      galleryBatch ??= createStaticBatch(galleryItems());
      return drawBatch(galleryBatch, undefined, 0, { group: 'stereo' });
    } catch { return 0; }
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
    // Hi-Fi towers on both sides, on brass brackets: same four materials, so the same four draws.
    for (const sx of [-1, 1]) {
      const cx = sx * 3.34;
      add(cx, 0, -0.04, 0.48, 2.86, 0.22, WALNUT);
      add(cx, 0, 0.075, 0.40, 2.70, 0.03, CHARCOAL);
      for (const y of [-0.92, 0, 0.92]) {
        add(cx, y, 0.09, 0.30, 0.30, 0.03, BRASS);
        add(cx, y, 0.105, 0.23, 0.23, 0.03, CLOTH);
      }
      for (const y of [-1.1, 1.1]) add(sx * 3.08, y, -0.06, 0.06, 0.05, 0.05, BRASS);
    }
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
    const native = app => {
      const n = N[app], playing = n.state === 'playing', dur = n.dur || 0;
      const pos = dur ? Math.min(dur, (n.pos || 0) + (playing ? Math.max(0, Date.now() - n.at) / 1000 : 0)) : 0;
      return { source: app, title: n.title, artist: n.artist, playing, pos, dur };
    };
    if (wv) return { source: 'netease', title: wv.title || N.netease?.title || '', artist: wv.artist, playing: wv.playing, ...parseSpan(wv.time), web: wv };
    // What was started here last wins: an app that begins to play later pauses it (onNativeStatus).
    if (st.local.on) return localTrack(true);
    // Apple Music says for certain that it plays; a NetEase window title only suggests it.
    for (const app of N.netease?.inferred ? ['music', 'netease'] : ['netease', 'music']) if (N[app]?.state === 'playing') return native(app);
    if (st.local.kind === 'file' && st.files[st.local.track]) return localTrack(false);     // a paused record stays on the deck
    for (const app of ['netease', 'music']) if (N[app]?.title) return native(app);
    return null;
  }
  function localTrack(playing) {
    const { kind, track } = st.local;
    if (kind === 'ambient') return { source: 'local', title: '小屋 BGM', artist: '氛围音乐 · 随时间变换', playing, pos: 0, dur: 0 };
    const ok = audioEl && Number.isFinite(audioEl.duration), at = { source: 'local', playing, pos: ok ? audioEl.currentTime || 0 : 0, dur: ok ? audioEl.duration : 0 };
    const f = kind === 'file' ? st.files[track] : null;
    if (f) return { ...at, title: f.name, artist: f.artist || '本地曲库', badge: f.format, line: `本地无损曲库 · ${track + 1} / ${st.files.length}`,
      next: st.files.length > 1 ? '下一首 · ' + st.files[(track + 1) % st.files.length].name : '' };
    return { ...at, title: st.local.name || '小屋 BGM', artist: '相册曲目', badge: 'Hi-Fi', line: '相册黑胶', next: '' };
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
    if (own && (own.title || own.playing)) return { title: (own.title || SOURCE[own.source]).slice(0, 48), artist: own.artist.slice(0, 48) || SOURCE[own.source], src: own.badge || SOURCE[own.source] };
    return { title: '大厅 Hi-Fi 音响', artist: bridge() ? '点击打开 网易云音乐' : '点击打开 音响面板 · 网易云 / 小屋 BGM', src: 'Hi-Fi' };
  }
  function paintStage(g, t, playing, arm, info) {
    const W = TEX_W, H = TEX_H;
    const r = remoteTrack();
    const wv = r ? { lyrics: r.lyricWindow, activeIdx: r.lyricActive, time: span(remotePos(r), r.dur) } : liveWeb();
    if (wv && !r) info = { title: wv.title || info.title, artist: wv.artist || '网易云音乐', src: '网易云音乐' };
    const own = wv || r ? null : ownTrack();
    const sleeve = own ? st.covers[own.source] : null;
    const cover = wv?.coverReady ? wv.coverImg : sleeve?.ready && sleeve.key === coverKey(own.title, own.artist) ? sleeve.img : null;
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
    if (cover) {
      g.beginPath(); g.arc(0, 0, 128, 0, 6.2832); g.clip();
      g.drawImage(cover, -128, -128, 256, 256);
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
    if (own?.badge) {
      // A real record: its format on a brass plate and its place in the crate, instead of the house's own verses.
      g.fillStyle = '#c9a24a'; g.fillRect(610, 276, 150, 38);
      g.fillStyle = '#2b1f12'; g.font = 'bold 22px sans-serif'; g.textAlign = 'center';
      g.fillText(own.badge, 685, 303, 136); g.textAlign = 'left';
      g.fillStyle = 'rgba(235,220,200,0.68)'; g.font = '22px sans-serif';
      g.fillText(own.line, 610, 362, 380);
      if (own.next) g.fillText(own.next.slice(0, 48), 610, 402, 380);
    } else {
      const active = playing ? Math.floor(t / 4) % LYRICS.length : 0;
      for (let i = 0; i < 5; i++) {
        const on = i === active;
        g.fillStyle = on ? '#fff8ee' : 'rgba(200,184,164,0.55)';
        g.font = (on ? 'bold 30px' : '24px') + ' sans-serif';
        g.fillText(LYRICS[i], 610, 304 + i * 42, 380);
      }
    }
    // playback bar: the real position when there is one, a slow drift for endless music
    const timed = own && own.dur > 0, ratio = timed ? clamp01(own.pos / own.dur) : playing ? 0.15 + 0.7 * ((t / 90) % 1) : 0.15;
    g.fillStyle = 'rgba(255,248,238,0.14)'; g.fillRect(70, 536, W - 140, 6);
    g.fillStyle = 'rgba(255,248,238,0.5)'; g.fillRect(70, 536, (W - 140) * ratio, 6);
    if (timed) {
      g.textAlign = 'right'; g.fillStyle = 'rgba(235,220,200,0.68)'; g.font = '18px sans-serif';
      g.fillText(span(own.pos, own.dur), W - 70, 528, 260); g.textAlign = 'left';
    }
    // sixteen golden bars under it, only ever from the real spectrum
    const live = playing ? spectrum() : null;
    if (live) {
      const step = (W - 140) / live.length;
      g.fillStyle = 'rgba(255,196,96,0.55)';
      for (let i = 0; i < live.length; i++) {
        const h = 1.5 + 20 * live[i];
        g.fillRect(70 + i * step + 3, 568 - h, step - 6, h);
      }
    }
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
    const key = [playing, st.local.on, st.mode, wall.docked, wall.parked, wall.vinyl, info.title, info.artist, info.src, wv ? [wv.title, wv.artist, wv.time, wv.activeIdx, wv.lyrics.length, wv.coverReady].join('~') : '', !!st.covers.music?.ready, !!st.covers.netease?.ready].join('|');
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
  const DOCK_FOV = 0.85, DOCK_EASE = 0.45, BLEED = 0.075;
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
          }
    try { b.postMessage(Object.assign({ owner: 'stereo', action, url: wall.url }, extra)); return true; } catch { return false; }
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
  // With __houseDeferWallQuad the room calls flushWallQuad() after gl.flush(), so the page moves with
  // its cutout, not ahead of it. Hiding (null) is never deferred.
  let pendingQuad = null;
  function postParkedQuad(quad) {
    pendingQuad = null;
    if (quad && typeof window !== 'undefined' && window.__houseDeferWallQuad) pendingQuad = quad;
    else postWall('quad', { quad });
  }
  function flushWallQuad() {
    const quad = pendingQuad;
    pendingQuad = null;
    // Dropped if the wall was closed, unparked or re-parked in between.
    if (quad && wall.parked && quad === wall.quad) postWall('quad', { quad });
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
      if (wall.parked) wall.left = true;
      if (wall.parked && wall.quad) { wall.quad = null; postWall('quad', { quad: null }); }
      return null;
    }
    wall.vp = vp; wall.vw = vw; wall.vh = vh;
    const b = wallBridge();
    if (wall.left) {                                     // back in the hall: this page is the wall's again
      wall.left = false;
      if (wall.parked && wall.nativeOpened) {
        if (typeof houseStudy !== 'undefined') houseStudy.releaseWall();
        wall.quad = null;
        postWall('park', { keepAudio: wall.keepAudio, fillVideo: wall.vinyl, baseWidth: 1280, baseHeight: 720, quad: null });
      }
    }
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
        syncWebSound();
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
      if (quadChanged(quad, wall.quad)) { wall.quad = quad; postParkedQuad(quad); }
      return b.cutout && quad ? WALL_CUTOUT : null;
    }
    return null;
  }
  // A music app that is playing, by the Mac bridge's account.
  const nativeSource = () => (st.native.music?.state === 'playing' ? 'music'
    : st.native.netease?.running && !st.native.netease.web && st.native.netease.state === 'playing' ? 'netease' : null);
  /* The web page is the hall's sound source while it is on the wall and nothing local plays; else a playing
     music app is. A page that says it is paused gives way to the app. The cinema's page is never taken over. */
  function syncWebSound() {
    const S = audioStage();
    if (!S) return;
    const page = onWall() && wall.nativeOpened, app = bridge()?.native ? nativeSource() : null;
    // The app the player chose wins over a web page left on the wall: when it plays, when it has just been told
    // to, or when the page is not playing anyway.
    const mine_ = bridge()?.native && (preferred === 'music' || preferred === 'netease') ? st.native[preferred] : null;
    const chosen = (pending && pending.app === preferred && Date.now() < pending.until && bridge()?.native)
      || (mine_ && !mine_.web && (mine_.state === 'playing' || (mine_.running && page && !st.webVinyl?.playing))) ? preferred : null;
    const source = st.local.on ? null : chosen ? chosen
      : page && (preferred === 'web' || !(app && st.webVinyl && !st.webVinyl.playing)) ? 'web' : app;
    const now = S.webStatus?.(), mine = now?.owner === 'hall', inHall = typeof scene !== 'undefined' && scene === '大厅';
    if (source && source !== 'web') {
      if (now?.active && !mine) return;
      if (inHall && !(mine && now.source === source)) S.setRoom?.('hall');
      S.setWebSource?.('hall', true, source);
      S.watchLevels?.(inHall);                            // live meters, only while someone can see them
    } else {
      if (mine && now.source !== 'web') S.watchLevels?.(false);
      // While online with friends, only tap the shared WebKit 'web' process if the host explicitly enabled it.
      const online = !!houseNetwork()?.isOnline?.();
      S.setWebSource?.('hall', source === 'web' && (!online || jukeboxWeb()), 'web');
    }
  }
  function resetWall() {
    wall.docked = wall.parked = wall.openSent = wall.nativeOpened = wall.left = false;
    wall.rect = wall.quad = wall.from = null; wall.ease = 0;
    follow.on = false; follow.sig = '';
    st.webVinyl = null; stage.key = ''; stage.pos = NaN;
    if (st.native.netease?.web) st.native.netease = null;   // only ever the page's title, gone with the page
    if (wall.ui?.bar) wall.ui.bar.hidden = true;
    broadcastStereo(); refreshUi();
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
    on('stereoWallDesk', () => { parkWall(); openDesk('screen'); });
    on('stereoWallPark', parkWall);
    on('stereoWallClose', closeWall);
    bar.addEventListener('keydown', e => { if (e.code === 'Escape') { e.preventDefault(); e.stopPropagation(); parkWall(); } });
    return true;
  }
  // Open the host's NetEase page: on this player's own overhead screen, or in a new tab without the Mac bridge.
  const NETEASE_PAGE = /^https:\/\/(?:[a-z0-9-]+\.)*music\.163\.com(?:[/?#]|$)/i;
  function openSynced(url) {
    const page = NETEASE_PAGE.test(url || '') ? url : NETEASE_URL;
    if (!wallBridge()) { try { if (typeof window !== 'undefined') window.open(page, '_blank', 'noopener,noreferrer'); } catch {} return true; }
    const prevUrl = wall.url;
    const live = wall.nativeOpened && prevUrl !== page;
    wall.url = page;
    if (!openMusicScreen()) { wall.url = prevUrl; return false; }
    if (live) postWall('navigate', {});   // a page is already up: take it to the host's song
    return true;
  }
  // Click on the overhead screen (or the 「在顶部大屏打开网易云」 button).
  function openMusicScreen() {
    const inHall = typeof scene !== 'undefined' && scene === '大厅';
    if (!wallBridge() || !inHall || typeof document === 'undefined' || !wireWall()) { openDesk('screen'); return false; }
    st.mode = 'screen';
    arbitrateAudio('web');
    if (wall.mutedByLocal) { wall.keepAudio = true; wall.mutedByLocal = false; }
    if (!wall.nativeOpened) wall.vinyl = false;
    stage.key = '';
    if (wall.docked) return true;
    if (typeof houseStudy !== 'undefined') houseStudy.releaseWall();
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
  const BOX = Object.freeze({ min: [POS.x - 0.2, 0, POS.z - 0.9], max: [POS.x + 0.2, 1.62, POS.z + 0.9] });

  // ------------------------------------------------------------ native bridge (user clicks only)
  const bridge = () => {
    const d = typeof window !== 'undefined' ? window.houseDesktop : null;
    return d && typeof d.postMessage === 'function' ? d : null;
  };
  function send(app, cmd, value) {
    // Play, launch (and play/pause of an app not known to be playing) make this app the hall's one source.
    const starts = cmd === 'play' || cmd === 'launch' || (cmd === 'playpause' && st.native[app]?.state !== 'playing');
    if (cmd === 'openweb' && st.local.on) pauseLocal();
    if (starts) arbitrateAudio(app);
    const b = bridge();
    if (!b) return false;
    try { b.postMessage(value === undefined ? { action: 'stereo', app, cmd } : { action: 'stereo', app, cmd, value }); }
    catch { return false; }
    if (starts) { pending = { app, until: Date.now() + PENDING_MS }; syncWebSound(); }
    else if (cmd === 'pause' || cmd === 'playpause') { if (pending?.app === app) pending = null; }
    return true;
  }
  function onNativeStatus(p) {
    if (!p || typeof p !== 'object') return;
    const app = p.app === 'netease' ? 'netease' : p.app === 'music' ? 'music' : null;
    if (!app) return;
    setCover(app, p);
    if (p.coverOnly) return;                             // the sleeve arrived after its track: nothing else is new
    const wasPlaying = st.native[app]?.state === 'playing', secs = v => (Number.isFinite(v) && v > 0 ? v : 0);
    st.native[app] = {
      running: Boolean(p.running), state: String(p.state || p.status || ''),
      title: String(p.title || ''), artist: String(p.artist || ''),
      volume: Number.isFinite(p.volume) ? p.volume : st.native[app]?.volume ?? null,   // live events carry none
      hint: p.hint ? String(p.hint) : '',
      error: p.error ? String(p.error) : '',
      pos: secs(p.pos), dur: secs(p.dur), at: Date.now(), inferred: Boolean(p.inferred),
    };
    // `inferred`: read off a window title, which cannot tell playing from paused. It never interrupts anything.
    if (st.native[app].state === 'playing' && !wasPlaying && !p.inferred && !settling(app)) arbitrateAudio(app);
    if (pending?.app === app && st.native[app].state === 'playing') pending = null;
    stage.key = '';
    watchNative();
    broadcastStereo(); refreshUi();
  }
  const coverKey = (title, artist) => title + '|' + artist;
  function setCover(app, p) {
    const data = typeof p.coverDataUrl === 'string' && p.coverDataUrl.startsWith('data:image/') && p.coverDataUrl.length <= 96 * 1024 ? p.coverDataUrl : '';
    const key = coverKey(String(p.title || ''), String(p.artist || '')), old = st.covers[app];
    if (!data || typeof Image !== 'function' || old?.key === key && old.data === data) return;
    const cover = st.covers[app] = { key, data, img: null, ready: false };
    try {
      const img = new Image();
      img.onload = () => { cover.img = img; cover.ready = true; stage.key = ''; };
      img.src = data;
    } catch { st.covers[app] = null; }
  }
  // One quiet question to each app (the Mac app answers through onNativeStatus).
  function probeApps() {
    if (!bridge()?.native || !bridge().stereo) return;
    send('music', 'status'); send('netease', 'status');
  }
  /* The overhead screen stays live while you walk about: while either app runs, ask again every 3 s, only in
     the hall. The open deck polls its own record. */
  let watch = 0;
  function watchNative() {
    const running = ['music', 'netease'].filter(a => (st.native[a]?.running || st.native[a]?.state === 'playing') && !st.native[a].web);
    if (!running.length) { if (watch) { clearInterval(watch); watch = 0; } return running; }
    if (!watch && bridge() && typeof setInterval === 'function') {
      watch = setInterval(() => {
        const apps = watchNative();
        if (typeof scene === 'undefined' || scene !== '大厅') { syncWebSound(); return; }
        if (typeof document !== 'undefined' && document.hidden) return;
        for (const app of apps) if (!deckOpen() || st.mode !== app) send(app, 'status');
      }, 3000);
    }
    return running;
  }
  // For the deck: what each app last said, and what the stage is doing with the sound.
  const connectionStatus = () => ({ bridge: !!bridge()?.native,
    music: st.native.music && { ...st.native.music }, netease: st.native.netease && { ...st.native.netease },
    stage: audioStage()?.webStatus?.() || null });
  const nativePlaying = () => ['music', 'netease'].some(a => st.native[a]?.state === 'playing');
  const isPlaying = () => st.local.on || nativePlaying() || !!(st.webVinyl?.playing && onWall()) || !!remoteTrack()?.playing || jukeboxAudible();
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
    if (wv.playing && !settling('web') && (!prev?.playing || wall.docked && st.local.on)) arbitrateAudio('web');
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
    syncWebSound();                                        // every change of what plays passes here
    tickJukebox();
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

  // ------------------------------------------------------------ shared jukebox: the host's broadcast
  const JUKEBOX_KEY = 'house-jukebox-broadcast';
  const JUKEBOX_WEB_KEY = 'house-jukebox-web';
  const jukeboxAuto = () => store.get(JUKEBOX_KEY) !== 'off';      // on unless the host turned it off
  const jukeboxWeb = () => store.get(JUKEBOX_WEB_KEY) === 'on';    // opt-in: embedded web shares WebKit audio with voice
  const houseNetwork = () => (typeof window !== 'undefined' ? window.houseNet : null) || null;
  const musicTap = () => (typeof window !== 'undefined' ? window.houseMusicBridge : null) || null;
  // What would go out now: 'local' (this page's player), a dedicated desktop app ('music' | 'netease'),
  // or embedded 'web' when explicitly opted in by the host.
  function broadcastSource() {
    if (st.local.on) return 'local';
    if (!musicTap()?.supported?.()) return '';
    const chosen = preferred === 'music' || preferred === 'netease' ? st.native[preferred] : null;
    if (chosen && !chosen.web && chosen.state === 'playing') return preferred;
    if (jukeboxWeb() && st.webVinyl?.playing && onWall()) return 'web';
    const native = nativeSource();
    if (native && (native !== 'web' || jukeboxWeb())) return native;
    return '';
  }
  // This page's own music as a stereo stream, taken before the listening stage. Calling again only connects what
  // was not there yet (the element's source appears with the first record).
  function getBroadcastStream() {
    if (!ensureAudio() || !ctx.createMediaStreamDestination) return null;
    try {
      if (!juke.tap || juke.tap.ctx !== ctx) juke.tap = { ctx, dest: ctx.createMediaStreamDestination(), bgm: false, element: false };
      const tap = juke.tap;
      if (!tap.bgm) { master.connect(tap.dest); tap.bgm = true; }
      if (!tap.element && audioEl) {
        const have = audioStage()?.tap?.(audioEl);
        if (have && have.ctx === ctx) { have.source.connect(tap.dest); tap.element = true; }
        else if (!audioStage() && ctx.state === 'running' && ctx.createMediaElementSource) {
          const source = ctx.createMediaElementSource(audioEl);
          source.connect(ctx.destination); source.connect(tap.dest); tap.element = true;
        }
      }
      if (st.local.on && st.local.kind !== 'ambient' && !tap.element) return null;     // try again in a moment
      return tap.dest.stream;
    } catch { return null; }
  }
  // Host only: the broadcast follows the hall's music.
  function tickJukebox() {
    const net = houseNetwork();
    if (!net?.isHost?.() || typeof net.startMusicBroadcast !== 'function') return;
    const live = net.isMusicBroadcasting(), now = Date.now();
    if (!jukeboxAuto()) { if (live) net.stopMusicBroadcast(); return; }
    const source = broadcastSource();
    if (!source) {
      if (!live) return;
      if (!juke.quietAt) juke.quietAt = now;               // a gap between two songs is not the end
      if (now - juke.quietAt > 4000 && now > juke.holdUntil) net.stopMusicBroadcast();
      return;
    }
    juke.quietAt = 0;
    const kind = source === 'local' ? 'local' : 'tap';
    if (!live || net.musicShareKind() !== kind) {
      if (now < juke.retryAt) return;
      juke.retryAt = now + 3000;
      net.startMusicBroadcast();
    } else if (kind === 'local') getBroadcastStream();
    else musicTap()?.setSource?.(source);
  }
  function setJukeboxBroadcast(on) {
    if (on) store.remove(JUKEBOX_KEY); else store.set(JUKEBOX_KEY, 'off');
    juke.retryAt = juke.quietAt = juke.holdUntil = 0;
    if (on) tickJukebox(); else houseNetwork()?.stopMusicBroadcast?.();
    refreshUi();
  }
  function setJukeboxWeb(on) {
    if (on) store.set(JUKEBOX_WEB_KEY, 'on'); else store.remove(JUKEBOX_WEB_KEY);
    juke.retryAt = juke.quietAt = juke.holdUntil = 0;
    syncWebStage();
    tickJukebox();
    refreshUi();
  }
  // The host puts a friend's request on the big screen. false: it could not be opened, so it stays in the queue.
  function playRequest(item) {
    const url = NETEASE_PAGE.test(item?.url || '') ? item.url
      : item?.query ? `https://music.163.com/#/search/m/?s=${encodeURIComponent(item.query)}&type=1` : '';
    if (!url) return false;
    if (wallBridge() && (typeof scene === 'undefined' || scene !== '大厅')) { notify('请先走进大厅，再点 ▶ 播放'); return false; }
    if (!openSynced(url)) return false;
    juke.holdUntil = Date.now() + 90_000;                  // time to pick the song on the search page
    juke.quietAt = juke.retryAt = 0;
    store.remove(JUKEBOX_KEY);
    tickJukebox();
    return true;
  }

  // ------------------------------------------------------------ shared jukebox: a guest listening
  const jukeboxAudible = () => !!(heard.stream && !heard.yielded && !heard.muted);
  const jukeboxState = () => ({ auto: jukeboxAuto(), listening: !!heard.stream, yielded: heard.yielded, muted: heard.muted,
    volume: heard.volume, staged: !!heard.handle, boombox: !!(heard.stream && heard.carrier) });
  const carriedSound = () => (typeof window !== 'undefined' ? window.houseSpatialVoice : null) || null;
  const CARRIED_LEVEL = 0.6;       // the plain element, where the carried speaker cannot be placed in 3D
  // The hall's stage in or out over a fifth of a second, so changing speakers never clicks.
  function rampHall(handle, from, to, going, done) {
    let i = typeof setTimeout === 'function' ? 0 : 6;
    const step = () => {
      if (!going()) return;
      handle.setVolume(i < 6 ? from + (to - from) * i / 6 : to);
      if (i++ < 6) setTimeout(step, 30); else done?.();
    };
    step();
  }
  // Out of the hall's loudspeakers and into the host's hands: one place at a time, never both.
  function driveCarried() {
    const V = carriedSound(), silent = heard.yielded || heard.muted;
    if (heard.handle) {
      const old = heard.handle;
      heard.handle = null;
      rampHall(old, silent ? 0 : heard.volume, 0, () => true, () => old.detach?.());
    }
    V?.attachBoombox?.(heard.carrier, heard.stream, silent ? 0 : heard.volume);
    if (heard.el) {
      const inHall = typeof scene !== 'undefined' && scene === '大厅';
      heard.el.muted = !!V?.boomboxLive?.() || silent || !inHall;
      heard.el.volume = heard.volume * CARRIED_LEVEL;
    }
  }
  // net.js: the host has picked the music up (their peer id) or put it down ('').
  function setHostBoombox(peerId) {
    const next = typeof peerId === 'string' ? peerId : '';
    if (next === heard.carrier) return false;
    heard.carrier = next;
    if (!next) { heard.fadeIn = !!heard.stream; carriedSound()?.detachBoombox?.(); }
    driveRemote();
    refreshUi();
    return true;
  }
  // Through the hall's stage (6.1, head tracking, the doors and the distance) when it runs; else the element itself.
  function driveRemote() {
    if (!heard.stream) return;
    if (heard.carrier) { driveCarried(); return; }
    const inHall = typeof scene !== 'undefined' && scene === '大厅';
    const otherRoom = typeof scene !== 'undefined' && !!scene && !inHall;
    const silent = heard.yielded || heard.muted;
    const S = audioStage();
    if (!heard.handle && !silent && !otherRoom && S?.attachStream) heard.handle = S.attachStream(heard.stream, 'hall');
    if (heard.handle) {
      const handle = heard.handle;
      if (heard.fadeIn && !silent && !otherRoom) rampHall(handle, 0, heard.volume, () => heard.handle === handle && !heard.muted && !heard.yielded);
      else handle.setVolume(silent || otherRoom ? 0 : heard.volume);
      heard.fadeIn = false;
      if (inHall && !silent) S.setRoom?.('hall');
    }
    if (heard.el) {
      heard.el.muted = !!heard.handle || silent || !inHall;
      heard.el.volume = heard.volume;
    }
  }
  function dropUnlock() {
    if (!heard.unlock) return;
    for (const type of ['pointerdown', 'keydown']) document.removeEventListener?.(type, heard.unlock, true);
    heard.unlock = null;
  }
  // Autoplay may be refused until the player has touched the page: then the next click or key starts it.
  function playRemote() {
    const el = heard.el;
    if (!el?.play) return;
    el.play()?.catch?.(() => {
      if (heard.el !== el || heard.unlock || typeof document === 'undefined' || !document.addEventListener) return;
      heard.unlock = () => { dropUnlock(); playRemote(); driveRemote(); };
      for (const type of ['pointerdown', 'keydown']) document.addEventListener(type, heard.unlock, true);
    });
  }
  function dropRemote() {
    if (heard.timer) { clearInterval(heard.timer); heard.timer = 0; }
    dropUnlock();
    heard.handle?.detach?.();
    carriedSound()?.detachBoombox?.();
    if (heard.el) { try { heard.el.pause(); heard.el.srcObject = null; } catch {} }
    heard.stream = heard.el = heard.handle = null;
    heard.yielded = heard.fadeIn = false;
  }
  // net.js: the host's broadcast arrived (a MediaStream) or ended (null).
  function attachRemoteStream(stream) {
    if (stream && stream === heard.stream) return true;
    const was = !!heard.stream;
    dropRemote();
    if (stream) {
      const own = externalSounding();                      // the guest's own record or app keeps playing
      if (!own) {
        if (st.local.on) pauseLocal();                     // only the ambient or welcome music gives way unasked
        if (typeof window !== 'undefined') window.houseStopWelcomeBgm?.();
      }
      heard.stream = stream;
      heard.yielded = own;
      if (typeof Audio === 'function') {
        try {
          heard.el = new Audio();
          heard.el.autoplay = true;
          heard.el.muted = true;
          heard.el.srcObject = stream;
        } catch { heard.el = null; }
      }
      driveRemote();
      playRemote();
      if (typeof setInterval === 'function') heard.timer = setInterval(driveRemote, 250);
    }
    if (was || stream) { stage.key = ''; refreshUi(); }
    return !!stream;
  }
  function useHostJukebox() {
    if (!heard.stream) return false;
    arbitrateAudio('jukebox');
    heard.yielded = heard.muted = false;
    driveRemote();
    playRemote();
    refreshUi();
    return true;
  }
  function setJukeboxVolume(v) { heard.volume = clamp01(v); driveRemote(); }

  // The deck's 好友点歌 card. Built only while in a room, so nothing extra is there offline.
  function buildJukebox(u, host) {
    u.juke.replaceChildren();
    const j = { host, sig: null };
    mk('h3', '🎵 好友点歌', u.juke);
    const top = box('deck-juke-top', u.juke);
    if (host) {
      j.toggle = mk('button', '📡 全房广播 256k 立体声', top, () => setJukeboxBroadcast(!jukeboxAuto()), 'deck-chip');
      j.web = mk('button', '🌐 广播内嵌网页版', top, () => setJukeboxWeb(!jukeboxWeb()), 'deck-chip');
      j.web.title = '默认仅广播本地音乐/网易云桌面端/Apple Music（防混入队友语音）；勾选后可同时广播大厅内嵌网页版网易云';
      j.boombox = mk('button', '🔊 手持低音炮', top, () => {
        const net = houseNetwork();
        net?.setBoombox?.(!net.isBoombox?.());
        refreshUi();
      }, 'deck-chip');
      j.boombox.title = '打开后，朋友听到的音乐会跟着你走；关闭时只从大厅音响播放';
      j.status = box('deck-juke-status', top, 'span');
    } else {
      j.status = box('deck-juke-status', top, 'span');
      j.volume = box('', top, 'input');
      j.volume.type = 'range'; j.volume.min = '0'; j.volume.max = '100';
      j.volume.value = String(Math.round(heard.volume * 100));
      j.volume.setAttribute('aria-label', '房主点歌机音量');
      j.volume.addEventListener('input', () => setJukeboxVolume(+j.volume.value / 100));
      j.mute = mk('button', '静音', top, () => { heard.muted = !heard.muted; driveRemote(); refreshUi(); }, 'deck-chip');
      j.back = mk('button', '切回房主点歌机', top, useHostJukebox, 'deck-primary');
    }
    const form = box('deck-juke-form', u.juke);
    j.input = box('', form, 'input');
    j.input.type = 'text'; j.input.maxLength = 512; j.input.placeholder = '输入歌名/歌手或网易云链接…';
    j.input.setAttribute('aria-label', '点歌');
    const submit = () => {
      const text = String(j.input.value || '').trim();
      if (!text) return;
      if (houseNetwork()?.requestSong?.(text)) j.input.value = '';
      else notify('点歌没有发出去：请输入歌名或网易云链接');
    };
    // Typing a song name must not walk the player around the hall.
    j.input.addEventListener('keydown', e => {
      if (e.code === 'Escape') return;
      e.stopPropagation?.();
      if ((e.code === 'Enter' || e.code === 'NumpadEnter') && !e.isComposing && e.keyCode !== 229) { e.preventDefault?.(); submit(); }
    });
    j.input.addEventListener('keyup', e => { if (e.code !== 'Escape') e.stopPropagation?.(); });
    mk('button', '点歌', form, submit);
    j.list = box('deck-juke-list', u.juke, 'ul');
    return j;
  }
  function refreshJuke(u) {
    if (!u.juke) return;
    const net = houseNetwork(), count = net?.onlineCount?.() || 0;
    u.juke.hidden = !(count > 0 && net.getSongQueue);
    if (u.juke.hidden) return;
    const host = !!net.isHost?.();
    if (!u.card || u.card.host !== host) u.card = buildJukebox(u, host);
    const j = u.card;
    if (host) {
      j.toggle.setAttribute('aria-pressed', String(jukeboxAuto()));
      if (j.web) j.web.setAttribute('aria-pressed', String(jukeboxWeb()));
      const carrying = !!net.isBoombox?.();
      j.boombox.setAttribute('aria-pressed', String(carrying));
      setText(j.status, net.isMusicBroadcasting?.() ? `已向 ${count - 1} 位好友广播 256k 立体声${carrying ? ' · 音乐跟着你走' : ''}`
        : jukeboxAuto() ? '大厅放歌时自动广播' : '广播已关闭');
    } else {
      const on = !!heard.stream;
      setText(j.status, !on ? '房主放歌时会自动在大厅响起' : heard.yielded ? '房主点歌机已静音，你在听自己的音乐'
        : heard.carrier ? '🔊 房主正拿着低音炮，走近听更清楚' : '🎧 正在收听房主 256k 立体声' + (heard.handle ? ' · 6.1 声场' : ''));
      j.volume.hidden = j.mute.hidden = !on || heard.yielded;
      j.back.hidden = !(on && heard.yielded);
      setText(j.mute, heard.muted ? '取消静音' : '静音');
    }
    const queue = net.getSongQueue(), sig = queue.map(item => item.id).join(',');
    if (sig === j.sig) return;
    j.sig = sig;
    j.list.replaceChildren();
    for (const item of queue) {
      const row = box('', j.list, 'li');
      mk('span', `${item.query || '网易云链接'} · ${item.fromName}`, row);
      if (!host) continue;
      mk('button', '▶ 播放', row, () => net.playQueuedSong(item.id), 'deck-chip');
      mk('button', '✕', row, () => net.removeQueuedSong(item.id), 'deck-chip').setAttribute('aria-label', '移除这首点歌');
    }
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
    // Through the hall's Hi-Fi stage when it is there; else straight to the output, as ever.
    const stage = audioStage(), input = stage?.getInput?.('hall');
    if (input) {
      try {
        ctx = stage.getContext();
        master = ctx.createGain();
        master.gain.value = st.local.volume * 0.5;
        master.connect(input);
        return ctx;
      } catch { ctx = master = null; }
    }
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
  // Christmas mode (holiday-christmas.js): original winter-jazz changes with small bells on top.
  const WINTER = [[65, 69, 72, 76], [62, 65, 69, 72], [58, 62, 65, 69], [60, 64, 67, 70]];
  const winter = () => typeof window !== 'undefined' && !!window.houseChristmas?.isEnabled?.();
  // A bell's partials are not whole multiples of its pitch: that is what makes it ring.
  function bell(freq, t, vel) {
    for (const [mul, amp, decay] of [[1, 1, 1.8], [2.76, 0.3, 0.7], [5.4, 0.1, 0.3]]) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sine'; o.frequency.value = freq * mul;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(vel * amp, t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
      o.connect(g); g.connect(master);
      o.start(t); o.stop(t + decay + 0.05);
    }
  }
  function schedule() {
    if (!ctx || !st.local.on) return;
    broadcastStereo();                                   // also tells a room opened while the BGM was already on
    const xmas = winter();                               // read each time, so the switch is heard within a beat
    const prog = xmas ? WINTER : PROGRESSIONS[period()], beat = xmas ? 0.54 : period() === 'night' ? 0.8 : 0.62;
    while (nextT < ctx.currentTime + 0.6) {
      const chord = prog[Math.floor(step / 8) % prog.length], k = step % 8;
      if (k === 0) chord.forEach((n, i) => tone(NOTE(n - 12), nextT + i * 0.03, beat * 6, 0.07));
      if (xmas) {
        if (k !== 3 && k !== 7) bell(NOTE(chord[(k + (step >> 3)) % chord.length] + 12), nextT, k % 4 === 0 ? 0.045 : 0.028);
      } else if (k % 2 === 0 || k === 5) tone(NOTE(chord[(k * 3 + (step >> 3)) % chord.length] + 12), nextT, beat * 3, 0.05);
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
    audioStage()?.setRoom?.('hall');
    arbitrateAudio('bgm');
    st.local.on = true; st.local.track = -1; st.local.kind = 'ambient'; st.mode = 'local';
    yieldWallToLocal();
    nextT = ctx.currentTime + 0.05; step = 0;
    if (!timer) timer = setInterval(schedule, 200);
    schedule(); broadcastStereo(); refreshUi();
    return true;
  }
  // ------------------------------------------------------------ the welcome BGM
  const WELCOME_KEY = 'house-welcome-bgm', WELCOME_VOLUME = 0.24, WELCOME_FADE = 2.5;
  const store = {
    get: key => { try { return localStorage.getItem(key); } catch { return null; } },
    set: (key, value) => { try { localStorage.setItem(key, value); } catch {} },
    remove: key => { try { localStorage.removeItem(key); } catch {} },
  };
  // Only the player's own pause and play are remembered; ducking for a film or an app is not a choice.
  const stopByHand = () => { if (st.local.on) store.set(WELCOME_KEY, 'off'); pauseLocal(); };
  const playByHand = () => { store.remove(WELCOME_KEY); return playLocal(); };
  // Called from the click that enters the hall, which is also what lets audio start.
  function welcome() {
    if (store.get(WELCOME_KEY) === 'off' || isPlaying()) return false;
    if (typeof houseCinema !== 'undefined' && houseCinema.isWallProjecting?.()) return false;
    st.local.volume = WELCOME_VOLUME;
    if (!playLocal() || !master) return false;
    const gain = master.gain, t = ctx.currentTime;
    gain.cancelScheduledValues?.(t);
    gain.setValueAtTime?.(0, t);
    gain.linearRampToValueAtTime?.(WELCOME_VOLUME * 0.5, t + WELCOME_FADE);
    return true;
  }
  function stopAmbient() {
    if (timer) { clearInterval(timer); timer = 0; }
  }
  function pauseTrack() {
    playToken++;                                         // a play() still on its way no longer counts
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
  function player() {
    if (audioEl) return audioEl;
    audioEl = new Audio();
    audioEl.addEventListener?.('timeupdate', () => { if (st.local.on && st.local.track >= 0 && !audioEl.paused) { broadcastStereo(); refreshSeek(); } });
    audioEl.addEventListener?.('durationchange', () => { stage.key = ''; refreshSeek(); });
    audioEl.addEventListener?.('ended', () => { if (st.local.on && st.local.kind === 'file') stepFile(1); });
    return audioEl;
  }
  // Plays what `src` holds, or goes on where it was paused when src is empty.
  function startElement(kind, index, src, loop) {
    store.remove(WELCOME_KEY);                           // a record put on: local BGM is wanted again
    stopAmbient(); st.local.on = false;
    const token = ++playToken;
    const failed = error => {
      if (token !== playToken) return;                   // another record was put on meanwhile
      st.local.on = false; stage.key = '';
      const f = kind === 'file' ? st.files[index] : null;
      if (f && error?.name === 'NotSupportedError') st.note = `「${f.name}」无法播放：此系统不支持它的编码`;
      broadcastStereo(); refreshUi();
    };
    try {
      const el = player();
      if (src) el.src = src;
      el.loop = loop; el.volume = st.local.volume;
      audioStage()?.attachMedia?.(el, 'hall');
      audioStage()?.setRoom?.('hall');
      st.note = '';
      arbitrateAudio('local');
      const p = el.play();
      st.local.on = true; st.local.kind = kind; st.local.track = index; st.mode = 'album';
      yieldWallToLocal();
      if (p && p.catch) p.catch(failed);
    } catch (error) { failed(error); }
    broadcastStereo(); refreshUi();
  }
  function dropAlbumUrl() {
    if (audioUrl) { try { URL.revokeObjectURL(audioUrl); } catch {} audioUrl = ''; }
  }
  function playTrack(t, index) {
    if (typeof Audio !== 'function' || typeof URL === 'undefined') return;
    dropAlbumUrl();
    try { audioUrl = URL.createObjectURL(t.blob); } catch { return; }
    st.local.name = t.name;
    startElement('album', index, audioUrl, true);
  }

  // ------------------------------------------------------------ 本地无损曲库: files of this visit, never copied or uploaded
  const FORMATS = Object.freeze({
    flac: ['FLAC 无损', true], wav: ['WAV 无损', true], wave: ['WAV 无损', true], aiff: ['AIFF 无损', true], aif: ['AIFF 无损', true],
    alac: ['ALAC 无损', true], m4a: ['ALAC/M4A', false], mp3: ['MP3', false], ogg: ['OGG', false], oga: ['OGG', false], opus: ['OPUS', false], aac: ['AAC', false],
  });
  function trackFormat(name, type = '') {
    const ext = /\.([a-z0-9]+)$/i.exec(String(name || ''))?.[1]?.toLowerCase() || '';
    const mime = String(type || '').toLowerCase();
    const key = Object.hasOwn(FORMATS, ext) ? ext : /^video\//.test(mime) ? '' : /flac/.test(mime) ? 'flac' : /wav/.test(mime) ? 'wav' : /aiff/.test(mime) ? 'aiff'
      : /alac/.test(mime) ? 'alac' : /mp4|m4a/.test(mime) ? 'm4a' : /mpeg|mp3/.test(mime) ? 'mp3' : /ogg/.test(mime) ? 'ogg' : /^audio\//.test(mime) ? 'other' : '';
    if (!key) return null;
    const [format, lossless] = FORMATS[key] || ['Hi-Fi', false];
    return { format, lossless };
  }
  // "03. 周杰伦 - 晴天.flac" -> 晴天 / 周杰伦
  function trackNames(file) {
    const base = String(file || '').replace(/\.[a-z0-9]+$/i, '').replace(/^\s*\d{1,3}\s*[.、_-]\s*/, '').trim() || '未命名';
    const cut = base.indexOf(' - ');
    return cut > 0 && base.slice(cut + 3).trim() ? { artist: base.slice(0, cut).trim(), name: base.slice(cut + 3).trim() } : { artist: '', name: base };
  }
  // An .m4a holds ALAC or AAC and only its sample description tells. Looks in the first and last megabyte.
  async function probeM4a(entry) {
    try {
      const size = entry.file.size, MB = 1048576;
      for (const from of size > MB ? [0, Math.max(MB, size - MB)] : [0]) {
        const b = new Uint8Array(await entry.file.slice(from, from + MB).arrayBuffer());
        for (let i = 0; i + 7 < b.length; i++) {
          if (b[i] !== 0x73 || b[i + 1] !== 0x74 || b[i + 2] !== 0x73 || b[i + 3] !== 0x64) continue;      // 'stsd'
          const codec = String.fromCharCode(...b.slice(i + 16, i + 20));
          if (codec === 'alac') { entry.format = 'ALAC 无损'; entry.lossless = true; }
          else if (codec === 'mp4a') entry.format = 'AAC';
          else continue;
          stage.key = '';
          if (deckOpen() && st.mode === 'album') showRecord('album');
          return;
        }
      }
    } catch { /* unreadable: the neutral badge stays */ }
  }
  function importFiles(list) {
    let skipped = 0;
    const from = st.files.length;
    for (const file of list || []) {
      const kind = trackFormat(file?.name, file?.type);
      if (!kind || typeof URL === 'undefined') { skipped++; continue; }
      const entry = { ...trackNames(file.name), ...kind, url: URL.createObjectURL(file), file };
      st.files.push(entry);
      if (entry.format === 'ALAC/M4A') probeM4a(entry);
    }
    const added = st.files.length - from;
    if (added && !st.local.on && !nativePlaying()) playFile(from);
    st.note = skipped ? `已跳过 ${skipped} 个非音频文件` : '';
    if (deckOpen() && (added || skipped)) showRecord('album');
    return added;
  }
  function playFile(i) {
    const f = st.files[i];
    if (f && typeof Audio === 'function') startElement('file', i, f.url, false);
  }
  function stepFile(by) {
    if (!st.files.length) return;
    playFile(st.local.kind === 'file' ? (st.local.track + by + st.files.length) % st.files.length : by > 0 ? 0 : st.files.length - 1);
  }
  function toggleFile() {
    if (st.local.on && st.local.kind === 'file') stopByHand();
    else if (st.local.kind === 'file' && st.files[st.local.track] && audioEl?.src === st.files[st.local.track].url) startElement('file', st.local.track, '', false);
    else playFile(0);
  }
  function clearFiles() {
    if (st.local.kind === 'file') {
      pauseLocal();
      try { audioEl?.removeAttribute?.('src'); audioEl?.load?.(); } catch {}
      st.local.kind = 'ambient'; st.local.track = -1;
    }
    for (const f of st.files) { try { URL.revokeObjectURL(f.url); } catch {} }
    st.files = []; st.note = ''; stage.key = '';
    if (deckOpen()) showRecord('album');
  }
  function seekTo(ratio) {
    if (!audioEl || !Number.isFinite(audioEl.duration)) return;
    audioEl.currentTime = clamp01(ratio) * audioEl.duration;
    stage.key = '';
    broadcastStereo(); refreshUi();
  }
  // A record of one's own can be moved through by hand; anything else only shows how far it is.
  function refreshSeek() {
    const u = st.ui;
    if (!u?.seek) return;
    const mine = !remoteTrack() && ownTrack()?.source === 'local' && st.local.kind !== 'ambient';
    const on = mine && !!audioEl && Number.isFinite(audioEl.duration) && audioEl.duration > 0;
    u.seekRow.hidden = u.seek.disabled = !on;
    u.seek.value = on ? String(Math.round(audioEl.currentTime / audioEl.duration * 1000)) : '0';
    u.seek.style.backgroundSize = (on ? audioEl.currentTime / audioEl.duration * 100 : 0).toFixed(1) + '% 100%';
    setText(u.seekTime, on ? span(audioEl.currentTime, audioEl.duration) : '');
  }

  // ------------------------------------------------------------ the hall's fireplace
  const FIRE = Object.freeze({ x: -8.9, z: 4.2, radius: 10, max: 0.32, duck: 0.06, src: './games/liars-tavern/sfx/tavern-fire.m4a' });
  const AMBIENT_KEY = 'house-ambient-sfx';
  let fire = null, fireTimer = 0, fireLevel = 0;
  const ambientOff = () => store.get(AMBIENT_KEY) === 'off';
  const voiceActive = () => {
    const s = typeof window !== 'undefined' ? window.houseRtc?.state?.() : null;
    return !!s && (!!(s.speaking && (s.micOpen || s.ptt)) || !!s.remotePeers?.some(p => p.speaking && !p.muted));
  };
  // How loud the hearth should be right now.
  function fireTarget() {
    if (ambientOff() || typeof scene === 'undefined' || scene !== '大厅' || typeof kid === 'undefined' || !kid) return 0;
    if ((typeof playing !== 'undefined' && playing) || (typeof menuOpen !== 'undefined' && menuOpen)) return 0;
    const d = Math.hypot(kid.x - FIRE.x, kid.z - FIRE.z, Number.isFinite(kid.y) ? kid.y : 0);
    if (!(d < FIRE.radius)) return 0;
    const near = 1 - d / FIRE.radius, level = FIRE.max * near * near * (3 - 2 * near);
    return isPlaying() || voiceActive() ? Math.min(level, FIRE.duck) : level;
  }
  function tickFire() {
    if (!fire) return;
    const target = fireTarget();
    // Smooth inside the hall; leaving it for a game or a menu is soon silent.
    fireLevel += (target - fireLevel) * (target ? 0.2 : 0.45);
    if (!target && fireLevel < 0.004) fireLevel = 0;
    fire.volume = clamp01(fireLevel);
    if (fireLevel > 0 && fire.paused) fire.play?.()?.catch?.(() => {});
    else if (!fireLevel && !fire.paused) fire.pause?.();
  }
  // Nothing is made before the first key or click.
  function lightFire() {
    if (fire || ambientOff() || typeof Audio !== 'function') return !!fire;
    fire = new Audio();
    fire.src = FIRE.src; fire.loop = true; fire.preload = 'auto'; fire.volume = 0;
    if (!fireTimer && typeof setInterval === 'function') fireTimer = setInterval(tickFire, 120);
    return true;
  }
  if (typeof window !== 'undefined') window.houseAmbient = Object.freeze({
    isOff: ambientOff,
    setOff: off => { store.set(AMBIENT_KEY, off ? 'off' : 'on'); if (!off) lightFire(); tickFire(); },
  });
  if (typeof document !== 'undefined' && document.addEventListener) {
    for (const type of ['pointerdown', 'keydown']) document.addEventListener(type, lightFire, true);
    // 进入中央大厅 (the save menu's buttons, saves.js).
    document.addEventListener('click', e => {
      const button = e.target?.closest?.('button');
      if (button && (button.id === 'enter' || button.textContent === '进入中央大厅')) welcome();
    }, true);
  }

  // Auto-duck: any other media element (cinema, network room) that starts playing pauses the BGM.
  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('play', e => { if (e.target !== audioEl && st.local.on) pauseLocal(); }, true);
  }

  // ------------------------------------------------------------ the listening deck (inside #desk)
  /* A flagship console, read from top to bottom: 音源 (five inputs, each with its lamp), the turntable with what is
     really playing, the controls of the chosen input, and the hall's 6.1 acoustics. Choosing an input only shows its
     controls; its lamp tells what it is doing. Needles and speaker lights move with measured levels or not at all. */
  const mk = (tag, text, parent, fn, cls) => {
    const el = document.createElement(tag);
    if (text) el.textContent = text;
    if (fn) el.addEventListener('click', fn);
    if (cls) el.className = cls;
    if (tag === 'button') el.type = 'button';
    if (parent) parent.appendChild(el);
    return el;
  };
  const box = (cls, parent, tag = 'div') => mk(tag, '', parent, null, cls);
  const setText = (el, text) => { if (el && el.textContent !== text) el.textContent = text; };
  // A transport key: the glyph stays in the text for everyone, the style sheet draws the engraved icon over it.
  const GLYPH = Object.freeze({ play: '▶', pause: '⏸', prev: '⏮', next: '⏭' });
  function setKey(b, icon, text = '') {
    const said = GLYPH[icon] + (text ? ' ' + text : '');
    if (!b || b.textContent === said) return;
    b.replaceChildren();
    mk('span', GLYPH[icon], b, null, 'deck-glyph is-' + icon);
    if (text) mk('span', ' ' + text, b);
  }
  const deckOpen = () => !!st.ui && typeof desk !== 'undefined' && !!desk.open;

  const SOURCES = [
    ['screen', '网易云巨幕', '大厅 3D 大屏', '在北墙巨幕上选歌，看歌词与黑胶'],
    ['netease', '网易云 App', '本机客户端', '遥控这台 Mac 上的网易云音乐'],
    ['music', 'Apple Music', 'Mac「音乐」', '遥控这台 Mac 上的 Apple Music'],
    ['album', '无损黑胶', 'FLAC · 相册配乐', '导入自己的无损文件，或播放相册里的音乐'],
    ['local', '小屋 BGM', '随时辰变换', '清晨、黄昏与夜晚各有一套氛围音乐'],
  ];
  // Which of the five the sound comes from: own = ownTrack().
  const inputOf = own => (!own ? '' : own.web ? 'screen' : own.source !== 'local' ? own.source : st.local.kind === 'ambient' ? 'local' : 'album');
  // An app's own report; the title of the page on the big screen is not one.
  const appSays = (link, app) => (link[app] && !link[app].web ? link[app] : null);
  // The Mac app's stage is working on this input's sound right now.
  const takenOver = (link, key) => !!link.stage?.live && link.stage.owner === 'hall' && (link.stage.source === 'web' ? 'screen' : link.stage.source) === key;
  // One input's lamp: [words, tone]. off: cannot be used here; ready: at hand; care: needs a hand; on: playing; live: playing through the hall's stage.
  function lamp(key, link) {
    const mode = audioStage()?.getState?.().mode, taken = takenOver(link, key);
    const live = ['播放中 · ' + (mode === 'speakers' ? '声场' : '6.1 ') + '接管中', 'live'];
    if (key === 'local' || key === 'album') {
      const on = st.local.on && (key === 'local') === (st.local.kind === 'ambient');
      if (on) return audioStage() && mode === 'headphones' ? ['播放中 · 6.1 声场', 'live'] : ['播放中', 'on'];
      if (key === 'album' && st.local.kind !== 'ambient') return ['已暂停', 'ready'];
      return [key === 'album' && st.files.length ? st.files.length + ' 首就绪' : '就绪', 'ready'];
    }
    if (!link.bridge) return ['需要 Mac 版', 'off'];
    if (key === 'screen') {
      if (!onWall()) return ['点击升起巨幕', 'ready'];
      if (!st.webVinyl?.playing) return [st.webVinyl?.title ? '已暂停' : '巨幕已升起', 'ready'];
      return taken ? live : ['播放中', 'on'];
    }
    const n = appSays(link, key);
    if (!n) return ['正在连接…', 'off'];
    if (n.error) return ['需要授权', 'care'];
    if (!n.running) return ['未运行', 'off'];
    if (n.state === 'playing') return taken ? live : ['播放中', 'on'];
    return [n.title ? '已连接 · 暂停' : '已连接', 'ready'];
  }
  // The sleeve of the song on the platter, only when it is certainly that song's.
  function coverOf(own) {
    if (!own) return '';
    if (own.web) return own.web.coverReady ? own.web.coverData : '';
    const c = st.covers[own.source];
    return c?.ready && c.key === coverKey(own.title, own.artist) ? c.data : '';
  }

  // Live parts only: the turntable, the now-playing glass, the lamps, the chosen input's controls, the host's card.
  function refreshUi() {
    const u = st.ui;
    if (!deckOpen()) return;
    const playing = isPlaying(), info = trackInfo(), r = remoteTrack(), own = r ? null : ownTrack(), link = connectionStatus();
    u.root.classList.toggle('is-playing', playing);
    setText(u.state, playing ? '正在播放' : own || r ? '已暂停' : '唱针已抬起');
    const key = inputOf(own), name = r ? info.src : SOURCES.find(s => s[0] === key)?.[1] || '';
    u.badge.hidden = !name;
    setText(u.badge, name + (own?.badge ? ' · ' + own.badge : ''));
    setText(u.title, own || r ? info.title : '选一个音源，开始聆听');
    setText(u.artist, own || r ? info.artist : '五路音源，一套大厅 6.1 声场');
    const cover = coverOf(own);
    if (u.cover.src !== cover && (cover || !u.cover.hidden)) { if (cover) u.cover.src = cover; else u.cover.removeAttribute?.('src'); }
    u.cover.hidden = !cover;
    const at = r ? { pos: remotePos(r), dur: r.dur } : own || { pos: 0, dur: 0 }, done = at.dur > 0 ? clamp01(at.pos / at.dur) : 0;
    setText(u.clock, span(at.pos, at.dur));
    u.fill.style.width = (done * 100).toFixed(1) + '%';
    u.arm.style.transform = playing ? `rotate(${(21 + 15 * done).toFixed(1)}deg)` : '';      // it travels inward with the song
    refreshSeek();
    u.time.hidden = !(at.dur > 0) || !u.seekRow.hidden;
    for (const [id, , sub] of SOURCES) {
      const [words, tone] = lamp(id, link), s = u.lamps[id];
      setText(s, words);
      s.className = 'deck-lamp is-' + tone;
      u.sleeves[id].title = sub + ' · ' + words;
    }
    refreshHost(u);
    refreshJuke(u);
    refreshPanel(u, link);
    refreshTap(u, link.stage);
    // The big screen's page sends its speakers' levels only when asked: while the deck is there to show them.
    if (link.stage?.owner === 'hall' && link.stage.source === 'web') { u.asked = true; audioStage().watchLevels?.(true); }
    if (!u.raf) paintLevels(1);
  }
  function refreshPanel(u, link) {
    if (!u.info) return;
    const mode = st.mode, { on, kind, track } = st.local, app = mode === 'music' || mode === 'netease';
    let line = '', care = '';
    if (mode === 'local') {
      const run = on && kind === 'ambient';
      line = run ? '正在按现在的时辰演奏' : '合成的氛围音乐，不需要网络与账号';
      setKey(u.toggle, run ? 'pause' : 'play', run ? '暂停' : '播放');
    } else if (mode === 'album') {
      const run = on && kind !== 'ambient', any = u.tracks.length + u.files.length;
      line = any ? (run ? (kind === 'file' ? '本地无损曲库' : '相册配乐') + ' · 正在播放' : '点一首开始播放')
        : albumsAsked ? '正在载入相册…' : '唱片架还空着';
      care = st.note;
      u.tracks.forEach((b, k) => b.setAttribute('aria-pressed', String(kind === 'album' && track === k)));
      u.files.forEach((b, k) => b.setAttribute('aria-pressed', String(kind === 'file' && track === k)));
      setKey(u.toggle, run ? 'pause' : 'play', run ? '暂停' : '播放');
      for (const b of u.keys) b.disabled = !any;
    } else if (app) {
      const n = appSays(link, mode), name = mode === 'music' ? 'Apple Music' : '网易云音乐';
      if (!link.bridge) care = `遥控 ${name} 需要在「我的小屋」Mac 桌面端里打开。现在可以先听小屋 BGM，或导入自己的音乐。`;
      else if (!n) line = `正在询问 ${name}…`;
      else {
        care = n.error ? n.error + ' · 请在「系统设置 → 隐私与安全性 → 自动化」中允许我的小屋' : n.hint;
        line = !n.running ? name + ' 还没有打开' : n.title ? (n.inferred && n.state === 'playing' ? '♪ ' : '') + n.title + (n.artist ? ' — ' + n.artist : '')
          : n.state === 'playing' ? name + ' 正在播放' : name + ' 已连接，等待播放';
      }
      // A play state read off a window title is a guess: the key then says both.
      const sure = n?.running && !n.inferred;
      setKey(u.toggle, sure && n.state === 'playing' ? 'pause' : 'play', sure && n.title ? (n.state === 'playing' ? '暂停' : '播放') : '播放 / 暂停');
      if (u.launch) u.launch.className = n && !n.running ? 'deck-primary' : '';
      if (u.volume && Number.isFinite(n?.volume)) u.volume(n.volume);
    } else {
      const wv = onWall() ? st.webVinyl : null;
      line = wv?.title ? wv.title + (wv.artist ? ' — ' + wv.artist : '') : onWall() ? '巨幕已升起，去选一首歌吧' : '巨幕就在大厅北面，点一下就升起';
      if (!link.bridge) { line = ''; care = '3D 巨幕需要「我的小屋」Mac 桌面端；浏览器里可以在新标签页打开网易云。'; }
      if (u.screen) {
        setText(u.screen.go, onWall() ? '回到巨幕' : '升起巨幕');
        for (const b of u.screen.only) b.disabled = !(wall.parked && wall.nativeOpened);
        u.screen.vinyl.setAttribute('aria-pressed', String(wall.vinyl));
        u.screen.pick.setAttribute('aria-pressed', String(!wall.vinyl));
        u.screen.sound.setAttribute('aria-pressed', String(wall.keepAudio));
        setText(u.screen.sound, wall.keepAudio ? '巨幕声音：开' : '巨幕声音：关');
      }
    }
    u.info.hidden = !line; setText(u.info, line);
    u.care.hidden = !care; setText(u.care, care);
  }
  function refreshHost(u) {
    const r = st.remote;
    u.host.hidden = !r;
    if (!r) return;
    setText(u.hostText, (r.playing ? '🎵 房主正在播：' : '🎵 房主暂停了：') + (r.title || SOURCE[r.source]));
    const page = r.source === 'netease' && r.url;
    // Nothing to sync by hand while the host's sound itself is coming in.
    u.hostGo.hidden = jukeboxAudible() || !(page || r.source === 'local' && r.title === '小屋 BGM');     // the host's own files stay on their Mac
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
    } else if (r.source === 'local') { showRecord('local'); playByHand(); }
  }

  // ---- the hall's acoustics. Each choice carries the line the console shows for it.
  const STAGE_ROWS = [
    ['mode', '输出方式', [['headphones', '耳机 Hi-Fi 声场', '在耳机里还原大厅的 6.1 只音箱'], ['speakers', '外放澄澈', '为外放整理的双声道，不叠加虚拟环绕'],
      ['bypass', '原声直通', '原样输出：风格、声场与校准都不参与']], 'setMode'],
    ['preset', '声音风格', [['hifi', '黑胶发烧', '电子管的温暖'], ['studio', '顶级录音棚', '控制室般短而干净'], ['vocal', '人声明晰', '人声向前一步'],
      ['cinema', '巨幕影院', '低频更沉'], ['night', '深夜动态', '压住大动态，轻声也清楚']], 'setPreset'],
    ['depth', '声场深度', [['natural', '自然', '近而自然'], ['wide', '宽广', '开阔'], ['imax', '巨幕', '最大的包围感']], 'setDepth'],
    ['device', '设备校准', [['flat', '监听', '不修正'], ['airpods', 'AirPods', '按 AirPods 修正'], ['overear', '头戴', '按头戴耳机修正'], ['macbook', 'Mac外放', '按 MacBook 扬声器修正']], 'setDevice'],
  ];
  const STAGE_CHANNELS = [['L', 'L'], ['R', 'R'], ['galNW', '西北'], ['galNE', '东北'], ['galSE', '东南'], ['galSW', '西南'], ['LFE', 'SUB']];
  let stageOff = null;
  function buildStage(parent) {
    const S = audioStage(), u = st.ui;
    if (!S) return;
    S.stopChannelSweep?.();                              // a sweep reports to the console that started it
    const root = box('deck-stage', parent, 'section'), buttons = [], rows = {};
    root.setAttribute('aria-label', '6.1 声学控制台');
    const head = box('deck-head', root);
    mk('h3', '6.1 声学控制台', head);
    u.readout = box('deck-readout', head, 'p');
    // The hall from above, north at the top: every lamp is a speaker, lit by what it is being fed.
    const plan = box('deck-plan', root), hall = box('deck-hall', plan);
    hall.setAttribute('role', 'group');
    hall.setAttribute('aria-label', '大厅 6.1 音箱布置');
    mk('span', '北幕', hall, null, 'deck-north');
    mk('span', '你', hall, null, 'deck-you');
    const dots = STAGE_CHANNELS.map(([id, name]) => {
      const spot = box('deck-spot at-' + id, hall);
      u.glows.push([id, box('deck-glow', spot, 'i')]);
      return [id, mk('span', name, spot, null, 'deck-dot')];
    });
    const check = box('deck-row', plan);
    const sweep = mk('button', '声道巡检', check, () => S.runChannelSweep('hall', onStep), 'deck-chip');
    sweep.title = '让每只音箱依次发声';
    const rack = box('deck-rack', root);
    for (const [key, label, list, set] of STAGE_ROWS) {
      const row = rows[key] = box('deck-row', rack);
      row.setAttribute('role', 'group');
      row.setAttribute('aria-label', label);
      mk('span', label, row, null, 'deck-tag');
      const seg = box('deck-seg', row);
      for (const [value, name, says] of list) {
        const b = mk('button', name, seg, () => S[set](value), 'deck-chip');
        b.title = says;
        buttons.push([key, value, b]);
      }
    }
    // Online sound: the Mac app can take the wall page, Apple Music and the NetEase app through the same stage.
    const web = box('deck-row deck-tap', rack);
    mk('span', '在线接管', web, null, 'deck-tag');
    u.tap = mk('button', '在线流声场增强', web, () => S.setWebTap(!S.webStatus().enabled), 'deck-chip deck-switch');
    u.tap.title = '让网易云巨幕、网易云 App 与 Apple Music 的声音也经过大厅声场';
    u.pill = box('deck-pill', web, 'span');
    u.pill.setAttribute('role', 'status');
    const says = box('deck-says', check, 'span');
    says.setAttribute('role', 'status');
    says.hidden = true;
    function onStep(step) {
      u.sweeping = step.active;
      sweep.setAttribute('aria-pressed', String(step.active));
      for (const [id, dot] of dots) dot.classList.toggle('is-lit', step.active && id === step.id);
      says.hidden = !step.active;
      setText(says, step.active ? `正在巡检：${step.label} (${step.index}/${step.total})` : '');
    }
    sweep.setAttribute('aria-pressed', 'false');
    const sync = state => {
      for (const [key, value, b] of buttons) b.setAttribute('aria-pressed', String(state[key] === value));
      // What has no say in this mode steps back; it can still be set for later.
      rows.depth.classList.toggle('is-moot', state.mode !== 'headphones');
      for (const key of ['preset', 'device']) rows[key].classList.toggle('is-moot', state.mode === 'bypass');
      const word = key => STAGE_ROWS.find(r => r[0] === key)[2].find(c => c[0] === state[key])?.[2] || '';
      setText(u.readout, [word('mode'), ...(state.mode === 'bypass' ? [] : [word('preset')]), ...(state.mode === 'headphones' ? [word('depth')] : [])].filter(Boolean).join(' · '));
      if (deckOpen()) refreshUi(); else refreshTap(u, S.webStatus());
    };
    stageOff?.();
    stageOff = S.onChange(sync);
    sync(S.getState());
  }
  function refreshTap(u, s) {
    if (!u.tap || !s) return;
    u.tap.disabled = !s.supported;
    u.tap.setAttribute('aria-pressed', String(s.supported && s.enabled));
    setText(u.pill, s.active || !s.supported || !s.enabled ? s.label : '播放网易云或 Apple Music 后自动接管');
    u.pill.classList.toggle('is-live', s.live);
    u.pill.classList.toggle('is-care', s.supported && s.enabled && s.state === 'permission');
  }

  // ---- needles, tubes and speaker lamps. Only measured sound moves them: the house's own, or what the Mac's stage reports.
  const shownLevel = {};
  function paintLevels(blend) {
    const u = st.ui, S = audioStage(), s = S?.webStatus?.(), playing = isPlaying();
    const measured = !!S && (st.local.on || u.sweeping || !!s?.live && s.owner === 'hall');
    const now = measured ? S.getChannelLevels?.() || {} : {};
    const ease = id => {
      const goal = clamp01(now[id] || 0), was = shownLevel[id] || 0, v = was + (goal - was) * blend;
      return (shownLevel[id] = v < 0.004 ? 0 : v);
    };
    const put = (el, prop, value) => { if (el.style[prop] !== value) el.style[prop] = value; };
    const left = ease('L'), right = ease('R');
    put(u.needles[0], 'transform', `rotate(${(-46 + 92 * left).toFixed(1)}deg)`);
    put(u.needles[1], 'transform', `rotate(${(-46 + 92 * right).toFixed(1)}deg)`);
    for (const [id, el] of u.glows) put(el, 'opacity', (id === 'L' ? left : id === 'R' ? right : ease(id)).toFixed(2));
    for (const el of u.tubes) put(el, 'opacity', (playing ? 0.62 + 0.38 * Math.max(left, right) : 0.16).toFixed(2));
    setText(u.meterNote, measured ? '实测电平' : playing ? '此音源未接入声场 · 无电平' : '待机');
  }
  function runLevels() {
    const u = st.ui;
    if (typeof requestAnimationFrame !== 'function' || typeof reducedMotion === 'function' && reducedMotion()) return;   // then once a second
    let last = 0;
    const tick = now => {
      if (st.ui !== u || !deckOpen()) { u.raf = 0; return; }
      if (now - last >= 32) {                             // 30 pictures a second, with a VU meter's slow hand
        paintLevels(1 - Math.exp(-Math.min(200, now - last) / 130));
        last = now;
      }
      u.raf = requestAnimationFrame(tick);
    };
    u.raf = requestAnimationFrame(tick);
  }

  const dragOver = e => { e.preventDefault?.(); st.ui?.root.classList.add('is-drop'); };
  const dragLeave = () => { st.ui?.root.classList.remove('is-drop'); };
  const dropFiles = e => {
    e.preventDefault?.();
    dragLeave();
    importFiles([...(e.dataTransfer?.files || [])]);
  };
  function buildDeck() {
    if (typeof sheet === 'function') sheet('大厅 Hi-Fi 音响');
    else { desk.replaceChildren(); if (!desk.open && desk.showModal) desk.showModal(); }
    desk.classList.remove('instrument');
    desk.classList.add('stereo-deck');
    desk.addEventListener?.('close', onDeskClose);
    desk.addEventListener?.('dragover', dragOver);
    desk.addEventListener?.('dragleave', dragLeave);
    desk.addEventListener?.('drop', dropFiles);
    const root = box('deck-body', desk);
    const u = st.ui = { root, sleeves: {}, lamps: {}, tracks: [], files: [], keys: [], glows: [], needles: [], tubes: [], raf: 0, asked: false, sweeping: false };
    // The host's card (online guests).
    u.host = box('deck-host', root);
    u.hostText = box('', u.host, 'p');
    u.hostGo = mk('button', '', u.host, joinHost, 'deck-primary');
    // 音源: five sleeves, each with its lamp. The lamp's words describe the button, they are not part of its name.
    const crate = box('deck-crate', root);
    crate.setAttribute('role', 'group');
    crate.setAttribute('aria-label', '音源');
    for (const [key, name, sub] of SOURCES) {
      const slot = box('deck-slot', crate);
      const b = u.sleeves[key] = mk('button', '', slot, () => chooseSource(key), 'deck-sleeve sleeve-' + key);
      const art = box('deck-art', b, 'span');
      art.setAttribute('aria-hidden', 'true');
      box('deck-peek', art, 'span');
      box('deck-cover', art, 'span');
      mk('strong', name, b);
      mk('small', sub, b);
      b.setAttribute('aria-describedby', 'deckLamp-' + key);
      u.lamps[key] = box('deck-lamp', slot, 'span');
      u.lamps[key].id = 'deckLamp-' + key;
    }
    // The turntable is decoration; the glass beside it says the same in words.
    const player = box('deck-player', root), plinth = box('deck-plinth', player);
    plinth.setAttribute('aria-hidden', 'true');
    const disc = box('deck-disc', box('deck-platter', plinth)), centre = box('deck-label', disc);
    u.cover = box('', centre, 'img');
    u.cover.alt = ''; u.cover.hidden = true;
    u.arm = box('deck-arm', plinth);
    box('deck-power', plinth);
    const now = box('deck-now', player), top = box('deck-status', now);
    u.state = box('deck-state', top, 'p');
    u.badge = box('deck-from', top, 'span');
    u.title = box('deck-title', now, 'p');
    u.title.setAttribute('aria-live', 'polite');
    u.artist = box('deck-artist', now, 'p');
    u.time = box('deck-time', now);
    u.fill = box('', box('deck-bar', u.time), 'i');
    u.clock = box('', u.time, 'span');
    u.seekRow = box('deck-row deck-seek', now);
    u.seek = box('', u.seekRow, 'input');
    u.seek.type = 'range'; u.seek.min = '0'; u.seek.max = '1000'; u.seek.value = '0';
    u.seek.setAttribute('aria-label', '播放进度');
    u.seek.addEventListener('input', () => seekTo(+u.seek.value / 1000));
    u.seekTime = box('', u.seekRow, 'span');
    const amp = box('deck-amp', now);
    amp.setAttribute('aria-hidden', 'true');
    const meter = name => {
      const face = box('deck-meter', amp);
      u.needles.push(box('deck-needle', face, 'i'));
      mk('span', name, face);
    };
    const tubes = side => { const rack = box('deck-tubes', amp); for (let i = 0; i < side; i++) u.tubes.push(box('', box('deck-tube', rack), 'i')); };
    meter('左'); tubes(2); meter('右');
    u.meterNote = box('deck-note', now, 'p');
    u.panel = box('deck-panel', root, 'section');
    buildStage(root);
    u.juke = box('deck-juke', root, 'section');
    u.juke.hidden = true;
    runLevels();
  }
  function onDeskClose() {
    if (desk.open && st.ui?.root?.isConnected) return;     // closed and reopened in one go: still our deck
    desk.removeEventListener?.('close', onDeskClose);
    desk.removeEventListener?.('dragover', dragOver);
    desk.removeEventListener?.('dragleave', dragLeave);
    desk.removeEventListener?.('drop', dropFiles);
    stageOff?.(); stageOff = null;
    const S = audioStage(), s = S?.webStatus?.();
    S?.stopChannelSweep?.();
    if (st.ui?.asked && s?.owner === 'hall' && s.source === 'web') S.watchLevels?.(false);
    desk.classList.remove('stereo-deck');
    if (st.poll) { clearInterval(st.poll); st.poll = 0; }
    if (st.ui?.raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(st.ui.raf);
    st.ui = null;
  }
  // The big screen rises at one click; once it is up, its sleeve shows its controls like any other.
  function chooseSource(key) {
    preferred = key === 'screen' ? 'web' : key === 'netease' || key === 'music' ? key : preferred;
    if (key === 'screen' && wallBridge() && !wall.parked) openMusicScreen();
    else {
      if ((key === 'netease' || key === 'music') && st.native[key]?.state === 'playing') arbitrateAudio(key);
      showRecord(key);
      syncWebSound();
    }
  }
  // 相册配乐 and this visit's files share one set of keys.
  function toggleRecord() {
    const { on, kind, track } = st.local;
    if (on && kind !== 'ambient') stopByHand();
    else if (kind === 'album' && audioUrl && audioEl?.src === audioUrl) startElement('album', track, '', true);
    else if (st.files.length) toggleFile();
    else { const t = albumTracks()[0]; if (t) playTrack(t, 0); }
  }
  function stepRecord(by) {
    const tracks = albumTracks();
    if (tracks.length && (st.local.kind === 'album' || !st.files.length)) {
      const k = st.local.kind === 'album' ? (st.local.track + by + tracks.length) % tracks.length : by > 0 ? 0 : tracks.length - 1;
      playTrack(tracks[k], k);
    } else stepFile(by);
  }
  // Sound of the page on the big screen while it hangs over the hall.
  function setScreenSound(on) {
    if (!wall.parked || !wall.nativeOpened) return;
    wall.keepAudio = !!on; wall.mutedByLocal = false;
    if (on && st.local.on) stopByHand();
    if (on && st.webVinyl?.playing) arbitrateAudio('web');
    if (wall.ui?.audio) { wall.ui.audio.setAttribute('aria-pressed', String(wall.keepAudio)); wall.ui.audio.textContent = wall.keepAudio ? '♪ 留声' : '♪ 静音'; }
    postWall('park', { keepAudio: wall.keepAudio, fillVideo: wall.vinyl, baseWidth: 1280, baseHeight: 720, quad: wall.vinyl ? null : wall.quad });
    refreshUi();
  }
  // Puts one input's controls in the bay; the turntable and the sleeves stay as they are.
  function showRecord(mode) {
    const u = st.ui;
    if (!u) return openDesk(mode);
    st.mode = mode;
    stage.key = '';
    for (const [key, b] of Object.entries(u.sleeves)) b.setAttribute('aria-pressed', String(key === mode));
    u.panel.replaceChildren();
    u.toggle = u.volume = u.launch = u.screen = null; u.tracks = []; u.files = []; u.keys = [];
    const [, name, , note] = SOURCES.find(s => s[0] === mode) || SOURCES[4];
    u.panel.setAttribute('aria-label', name + ' 控制');
    const head = box('deck-head', u.panel);
    mk('h3', name, head);
    mk('p', note, head, null, 'deck-hint');
    const line = cls => box(cls || 'deck-row', u.panel);
    // A brass fader. The value follows the app unless a hand is on it.
    const volume = (value, type, set, label = '音量') => {
      const l = box('deck-volume', u.panel, 'label');
      mk('span', label, l);
      const r = box('', l, 'input'), n = box('', l, 'output');
      let touched = 0;
      const show = v => { r.value = String(Math.round(v)); r.style.backgroundSize = Math.round(v) + '% 100%'; setText(n, String(Math.round(v))); };
      r.type = 'range'; r.min = '0'; r.max = '100';
      r.setAttribute('aria-label', label);
      r.addEventListener('input', () => { touched = Date.now(); show(+r.value); });
      r.addEventListener(type, () => { touched = Date.now(); set(+r.value); });
      show(value);
      u.volume = v => { if (Date.now() - touched > 2500 && Math.round(v) !== +r.value) show(v); };
    };
    const key = (row, icon, fn, says) => {
      const b = mk('button', '', row, fn, icon === 'play' ? 'deck-primary deck-play' : 'deck-key');
      setKey(b, icon, icon === 'play' ? '播放' : '');
      if (says) b.setAttribute('aria-label', says);
      return b;
    };
    const transport = (prev, toggle, next) => {
      const row = line('deck-row deck-transport');
      const a = key(row, 'prev', prev, '上一首');
      u.toggle = key(row, 'play', toggle);
      return [a, u.toggle, key(row, 'next', next, '下一首')];
    };
    u.info = box('deck-info', u.panel, 'p');
    u.care = box('deck-care', u.panel, 'p');
    if (mode === 'local') {
      u.toggle = key(line('deck-row deck-transport'), 'play', () => (st.local.on && st.local.kind === 'ambient' ? stopByHand() : playByHand()));
      volume(st.local.volume * 100, 'input', v => setLocalVolume(v / 100));
      mk('p', '影院或网络房开始播放时，会自动暂停。', u.panel, null, 'deck-hint');
    } else if (mode === 'album') {
      loadAlbums();
      const tracks = albumTracks();
      if (tracks.length || st.files.length) {
        u.keys = transport(() => stepRecord(-1), toggleRecord, () => stepRecord(1));
        volume(st.local.volume * 100, 'input', v => setLocalVolume(v / 100));
        const list = line('deck-tracks');
        const row = (text, fn) => { const b = mk('button', '', list, fn, 'deck-track'); mk('span', text, b); return b; };
        u.files = st.files.map((f, k) => {
          const b = row(f.artist ? f.name + ' — ' + f.artist : f.name, () => playFile(k));
          mk('small', f.format, b, null, f.lossless ? 'deck-badge is-lossless' : 'deck-badge');
          return b;
        });
        u.tracks = tracks.map((t, k) => { const b = row(t.name, () => playTrack(t, k)); mk('small', '相册', b, null, 'deck-badge'); return b; });
      }
      const drop = line('deck-drop');
      const picker = box('', drop, 'input');
      picker.type = 'file'; picker.multiple = true; picker.hidden = true;
      picker.accept = 'audio/*,.flac,.alac,.wav,.aiff,.m4a,.mp3,.ogg';
      picker.addEventListener('change', () => { const chosen = [...(picker.files || [])]; picker.value = ''; importFiles(chosen); });
      mk('button', st.files.length ? '继续导入' : '导入无损音乐', drop, () => picker.click?.(), st.files.length ? '' : 'deck-primary');
      if (st.files.length) mk('button', '清空曲库', drop, clearFiles);
      mk('p', '也可以直接把 FLAC / ALAC / WAV / MP3 拖进来。只在本机播放，关闭小屋后清空。', drop, null, 'deck-hint');
    } else if (mode === 'screen') {
      const b = wallBridge(), row = line('deck-row deck-transport');
      if (b) {
        const go = mk('button', '升起巨幕', row, openMusicScreen, 'deck-primary deck-play');
        const seg = box('deck-seg', line()), more = line();
        const pick = mk('button', '网页选歌', seg, () => { setVinyl(false); refreshUi(); }, 'deck-chip');
        const vinyl = mk('button', '黑胶歌词', seg, () => { setVinyl(true); refreshUi(); }, 'deck-chip');
        const sound = mk('button', '巨幕声音：开', more, () => setScreenSound(!wall.keepAudio), 'deck-chip');
        const down = mk('button', '收起巨幕', more, closeWall, 'deck-chip');
        u.screen = { go, pick, vinyl, sound, only: [pick, vinyl, sound, down] };
        mk('p', '选歌、切歌与音量在巨幕的网页里操作。', u.panel, null, 'deck-hint');
      } else mk('button', '在新标签页打开网易云 ↗', row, () => {
        if (!send('netease', 'openweb')) { try { window.open(NETEASE_URL, '_blank', 'noopener,noreferrer'); } catch {} }
      }, 'deck-primary');
    } else {
      const cmd = c => () => { send(mode, c); setTimeout(() => send(mode, 'status'), 400); };
      if (bridge()) {
        transport(cmd('prev'), cmd('playpause'), cmd('next'));
        // The NetEase app takes no volume of its own from outside: this is the Mac's.
        volume(st.native[mode]?.volume ?? 50, 'change', v => send(mode, 'volume', v), mode === 'netease' ? 'Mac 系统音量' : '音量');
        u.launch = mk('button', mode === 'music' ? '打开 Apple Music' : '打开网易云 App', line(), () => { send(mode, 'launch'); setTimeout(() => send(mode, 'status'), 1500); });
      } else mk('button', '改听小屋 BGM', line(), () => showRecord('local'), 'deck-primary');
      send(mode, 'status');
    }
    refreshUi();
  }
  // Entry point for E / click on the console and the screen bar's 「音响面板」. Opens on what is playing.
  function openDesk(mode) {
    if (typeof desk === 'undefined' || typeof document === 'undefined') return;
    if (!deckOpen() || !st.ui.root.isConnected) buildDeck();
    const own = ownTrack();
    showRecord(mode || (own?.playing ? inputOf(own) : '') || st.mode);
    for (const app of ['music', 'netease']) if (app !== st.mode && bridge()?.native) send(app, 'status');      // every lamp tells the truth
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
    action, draw, openDesk, openMusicScreen, isOpen, isWallDocked, isWallParked: () => wall.parked, dockCamera, syncWallViewport, flushWallQuad,
    projectWallQuad, parkWall, handleEscape, wallKey, closeWall, welcome, fireTarget, tickFire, lightFire, nativeState, onNativeStatus, connectionStatus, onWebVinylState, applyRemoteState, broadcastStereo, pauseLocal, isPlaying,
    arbitrateAudio, externalSounding, preferredSource: () => preferred,
    broadcastSource, getBroadcastStream, tickJukebox, setJukeboxBroadcast, playRequest,
    attachRemoteStream, setHostBoombox, useHostJukebox, setJukeboxVolume, jukeboxState, refreshJukebox: () => refreshUi(),
    trackFormat, trackNames, importFiles, playlist: () => st.files.map(({ name, artist, format, lossless }) => ({ name, artist, format, lossless })),
    get playing() { return isPlaying(); },
    performAction: () => openDesk(),
  });
})();
if (typeof window !== 'undefined') {
  window.houseStereo = houseStereo;
  // Once the house is up, see whether music is already playing on this Mac.
  if (window.houseDesktop?.native && window.houseDesktop.stereo && typeof setTimeout === 'function') {
    setTimeout(() => { for (const app of ['music', 'netease']) window.houseDesktop.postMessage({ action: 'stereo', app, cmd: 'status' }); }, 2500);
  }
}
if (typeof globalThis !== 'undefined') globalThis.houseStereo = houseStereo;
