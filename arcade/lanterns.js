'use strict';
// 🏮 团子的许愿灯树: write a wish at the little stand under the blossom tree, carry it
// as a warm paper lantern, and let it go. By day wishes hang from a twine ring round the
// tree as paper slips; at dusk they light one by one and lift; at night they hang in a
// fixed constellation over the lane and over the hall's skylight. On its own 开启日 a
// lantern waits beside the front steps, whatever the hour.
//
// Wishes live only in world.lanterns (optional, saved through changeWorld) and are never
// sent anywhere. No storage, network or timers here; every wish is shown via textContent.
//
// Draws per frame (10 at most): stand 3 materials + one dynamic batch of at most 6
// materials (4 papers, 1 twine / frame, 1 flame) + 1 additive halo batch. Everything that
// varies per lantern is geometry, never a new material, so 24 wishes cost what 4 do.
// Bare VM (no gl / DOM / audio): every entry point is a harmless no-op.
const houseLanterns = (() => {
  const MAX_LANTERNS = 24, MAX_TEXT = 60;
  const COLORS = Object.freeze({
    gold: Object.freeze({ name: '暖金', hex: '#ffcf6e', glow: '#ffe6a8' }),
    rose: Object.freeze({ name: '樱粉', hex: '#f7a8b8', glow: '#ffd6e0' }),
    jade: Object.freeze({ name: '青瓷', hex: '#7cd4c2', glow: '#c2f4e8' }),
    sky: Object.freeze({ name: '星蓝', hex: '#8fbfff', glow: '#cfe4ff' }),
  });
  const GROUND_Y = -1.2;
  const TREE = Object.freeze({ x: -3.6, z: 36.5 });
  const STAND = Object.freeze({ x: -2.9, z: 36.5, r: 0.28 });
  const WOOD = '#9a6438', PARCHMENT = '#fff1d2', BRASS = '#d9a441';   // the stand's three
  const FRAME = '#7d4a2c', FLAME = '#ffe28a';                         // shared by every lantern
  const HALO = Object.freeze([1, 0.74, 0.38]);
  const FLIGHT_S = 2.2, RIPPLE_S = 1.4, RIPPLE_M = 11;

  // ------------------------------------------------------------ small helpers
  const clamp01 = v => Math.max(0, Math.min(1, v));
  const smooth = v => { const t = clamp01(v); return t * t * (3 - 2 * t); };
  const lerp = (a, b, t) => a + (b - a) * t;
  const time = () => typeof clock === 'number' && Number.isFinite(clock) ? clock : 0;
  const reducedNow = () => typeof reducedMotion === 'function' && !!reducedMotion();
  const hourNow = () => typeof houseSky !== 'undefined' && houseSky.hourNow ? houseSky.hourNow() : nowDate().getHours();
  // The town's streetlamps and the wishes wake by the same clock.
  function lampLevel(hour) {
    if (typeof houseTown !== 'undefined' && houseTown.lampLevel) return houseTown.lampLevel(hour);
    const h = ((Number(hour) || 0) % 24 + 24) % 24;
    return h >= 19.5 || h < 5.5 ? 1 : h > 17.2 ? clamp01((h - 17.2) / 2.3) : h < 6.6 ? clamp01((6.6 - h) / 1.1) : 0;
  }
  function hash(text) {                                   // FNV-1a, 32 bit
    let h = 2166136261;
    for (const c of String(text)) h = Math.imul(h ^ c.codePointAt(0), 16777619);
    h ^= h >>> 15;
    return Math.imul(h, 2246822519) >>> 0;
  }

  // ------------------------------------------------------------ data
  const cleanText = raw => typeof raw !== 'string' ? ''
    : Array.from(raw.normalize('NFC').replace(/\s+/g, ' ').trim()).slice(0, MAX_TEXT).join('').trim();
  // A real local calendar day: 2026-02-30 rolls over to March, so it does not round-trip.
  function validDay(raw) {
    const m = typeof raw === 'string' && /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
    if (!m) return false;
    const [y, mo, d] = m.slice(1).map(Number), date = new Date(y, mo - 1, d);
    return date.getFullYear() === y && date.getMonth() === mo - 1 && date.getDate() === d;
  }
  function sanitizeList(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [], seen = new Set();
    for (const it of raw) {
      if (!it || typeof it !== 'object') continue;
      const { id, color, made, openOn } = it, text = cleanText(it.text);
      if (typeof id !== 'string' || !/^[a-z0-9_-]{1,32}$/.test(id) || seen.has(id) || !text) continue;
      seen.add(id);
      const item = { id, text, color: typeof color === 'string' && Object.hasOwn(COLORS, color) ? color : 'gold',
        made: Number.isInteger(made) && made >= 0 ? made : Date.now() };
      if (validDay(openOn)) item.openOn = openOn;
      out.push(item);
    }
    return out;
  }
  function nowDate() {
    if (typeof houseCore !== 'undefined' && houseCore && typeof houseCore.now === 'function') {
      const d = new Date(+houseCore.now());
      if (Number.isFinite(+d)) return d;
    }
    return new Date();
  }
  const localDateString = (date = nowDate()) => String(date.getFullYear()).padStart(4, '0') + '-' +
    String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0');
  const isDueToday = (item, dateStr = localDateString()) => Boolean(item && item.openOn && item.openOn === dateStr);
  const list = () => sanitizeList(typeof world !== 'undefined' && world ? world.lanterns : null);
  // An empty tree leaves no field behind, so the saved world looks as it did before.
  const save = next => typeof changeWorld === 'function' &&
    changeWorld({ lanterns: next.length ? next : undefined }) !== false;

  // ------------------------------------------------------------ places
  // A ring of twine under the canopy: eight straight runs, so a slip hangs exactly on it.
  const RING_R = 1.6, RING_Y = GROUND_Y + 2.86;
  const DAY = Object.freeze(Array.from({ length: MAX_LANTERNS }, (_, k) => {
    const a = (k + .5) * Math.PI / 12, off = a % (Math.PI / 4) - Math.PI / 8;
    const r = RING_R * Math.cos(Math.PI / 8) / Math.cos(off);
    // East and west the blossom hangs low: short slips there would vanish inside it.
    const y = Math.abs(Math.cos(a)) > .72 ? [2.22, 2.3][k % 2] : [2.26, 2.52, 2.36, 2.6][k % 4];
    return Object.freeze({ x: TREE.x + r * Math.cos(a), z: TREE.z + r * Math.sin(a), y: GROUND_Y + y, ry: Math.PI / 2 - a });
  }));
  const NIGHT = Object.freeze([
    // A dipper over the end of the lane, framed by the fanlight from inside the hall.
    [-5.2, 11.2, 43], [-3.6, 12, 43.5], [-2.1, 11.7, 44], [-.6, 10.9, 44.5], [-.2, 9.2, 44], [2.2, 9, 43.5], [2.6, 10.8, 44],
    // A loose garland above the cottages.
    [-4.6, 9, 38], [4.9, 9.6, 39], [-6.2, 10.4, 33], [6.3, 11, 34], [-3.4, 12.6, 31], [3.5, 13.1, 30.5],
    [.4, 13.9, 33], [-1.2, 8.2, 36], [1.6, 8.6, 31.5], [-5.4, 8.4, 27], [5.2, 8.8, 27.5],
    // Straight up through the 光之庭 skylight.
    [-3.1, 15.6, -3.4], [2.8, 16.4, -3.8], [-2.2, 18.2, 1.4], [3.2, 15.2, 1.2], [.3, 17.4, -1], [-.6, 19.1, -4.4],
  ].map(([x, y, z]) => Object.freeze({ x, y, z })));
  // Height first, then across: a lantern clears trees and roofs before it drifts away.
  function drift(from, to, t) {
    const up = smooth(t * 1.6), over = smooth((t - .3) / .7);
    return { x: lerp(from.x, to.x, over), y: lerp(from.y, to.y, up), z: lerp(from.z, to.z, over) };
  }

  // Where every wish is: pure in (list, hour, time, reduced, today). lit = flame 0..1,
  // lift = 0 on the twine .. 1 in the sky, size = lantern scale.
  function slotsFor(items, hour, timeSec = 0, reduced = false, today = localDateString()) {
    const shown = (Array.isArray(items) ? items : []).filter(Boolean).slice(0, MAX_LANTERNS);
    const level = lampLevel(hour), t = reduced ? 0 : Number(timeSec) || 0, taken = new Set();
    const p = clamp01((level - .25) / .5);
    let dueCount = 0;
    return shown.map((item, index) => {
      const h = hash(item.id), phase = (h >>> 8) % 628 / 100;
      let k = h % MAX_LANTERNS;
      while (taken.has(k)) k = (k + 1) % MAX_LANTERNS;
      taken.add(k);
      const slot = { id: item.id, item, index, phase, due: false };
      if (isDueToday(item, today)) {
        // The first two flank the steps; more of them line the lane like a welcome.
        const n = dueCount++, bob = reduced ? 0 : .06 * Math.sin(t * 1.5 + phase);
        return Object.assign(slot, { mode: 'due', due: true, x: n % 2 ? -1.6 : 1.6, y: .85 + bob,
          z: 23 + Math.floor(n / 2) * .7, ry: phase, rz: 0, lit: 1, lift: 1, size: 1 });
      }
      const stagger = shown.length > 1 ? index / (shown.length - 1) : 0;
      const mode = level < .25 ? 'day' : level < .75 ? 'dusk' : 'night';
      const lit = mode === 'day' ? 0 : mode === 'night' ? 1 : clamp01((p - .5 * stagger) / .1);
      const lift = mode === 'day' ? 0 : mode === 'night' ? 1 : clamp01((p - .2 - .4 * stagger) / .4);
      const d = DAY[k], n = NIGHT[k], len = RING_Y - d.y;
      const rz = reduced ? 0 : (.09 * Math.sin(t * 1.1 + phase) + .035 * Math.sin(t * 2.3 + phase * 2)) * (1 - lift);
      const hang = { x: d.x + Math.sin(rz) * len, y: RING_Y - Math.cos(rz) * len, z: d.z };
      const at = drift(hang, n, lift);
      if (!reduced) at.y += .12 * Math.sin(t * .5 + phase) * lift;
      return Object.assign(slot, at, { mode, ry: d.ry + lift * .12 * Math.sin(t * .25 + phase), rz, lit, lift,
        size: lerp(.68, 1.7, smooth(lift)) });
    });
  }

  // ------------------------------------------------------------ carry and release
  let carrying = null;                                  // id of the lantern in the hands
  let flights = [], ripple = null;                      // { id, from, t0 } / { x, y, z, t0 }
  const carriedItem = items => carrying === null ? null : items.find(it => it.id === carrying) || null;
  function handPose() {
    const face = Number(kid.face) || 0, fp = typeof firstPerson !== 'undefined' && !!firstPerson;
    const foot = typeof kidLocalY === 'function' ? kidLocalY() : Number(kid.y) || 0;
    const bob = reducedNow() ? 0 : .025 * Math.sin(time() * 2.1);
    return { x: kid.x + Math.sin(face) * .65, y: foot + (fp ? 1.26 : 1.04) + bob, z: kid.z + Math.cos(face) * .65,
      ry: face, rz: 0, foot };
  }
  // Every visible wish with the hands, flights and reduced-motion fades applied.
  function placed() {
    const items = list(), reduced = reducedNow(), now = time();
    const slots = slotsFor(items, hourNow(), now, reduced);
    if (carrying !== null && !carriedItem(items)) carrying = null;      // taken down, or another world
    flights = flights.filter(f => now >= f.t0 && now - f.t0 < FLIGHT_S);
    return slots.map(s => {
      if (s.id === carrying) return { ...s, ...handPose(), mode: 'carry', due: false, lit: 1, lift: 1, size: .72 };
      const f = flights.find(v => v.id === s.id);
      if (!f) return s;
      const u = (now - f.t0) / FLIGHT_S;
      if (reduced) {
        // No travel: it dims away in the hands, then blooms where it belongs.
        return u < .4 ? { ...s, ...f.from, mode: 'flight', due: false, lit: 1, lift: 1, size: .72 * (1 - smooth(u / .4)) }
          : { ...s, size: s.size * smooth((u - .4) / .6) };
      }
      return { ...s, ...drift(f.from, s, u), mode: 'flight', rz: 0, lift: 1,
        lit: lerp(1, s.lit, smooth((u - .8) / .2)), size: lerp(.72, s.size, smooth(u)) };
    });
  }
  let audio = null;
  function chime(seed) {
    try {
      const Audio = typeof AudioContext !== 'undefined' ? AudioContext
        : typeof webkitAudioContext !== 'undefined' ? webkitAudioContext : null;
      if (!Audio) return;
      audio ||= new Audio();
      audio.resume?.()?.catch?.(() => {});
      const scale = [523.25, 587.33, 659.25, 783.99, 880], start = seed % 3, t0 = audio.currentTime + .02;
      [start, start + 2, start + 1].forEach((n, i) => {
        const osc = audio.createOscillator(), gain = audio.createGain(), at = t0 + i * .17;
        osc.type = 'sine';
        osc.frequency.value = scale[n] * (i === 1 ? 2 : 1);
        gain.gain.setValueAtTime(.0001, at);
        gain.gain.exponentialRampToValueAtTime(.06 / (1 + i * .35), at + .015);
        gain.gain.exponentialRampToValueAtTime(.0001, at + 1.5);
        osc.connect(gain); gain.connect(audio.destination);
        osc.start(at); osc.stop(at + 1.55);
      });
    } catch {}                                          // silence is fine
  }
  function release() {
    const item = carriedItem(list());
    if (!item || typeof kid === 'undefined') { carrying = null; return false; }
    const { x, y, z } = handPose(), t0 = time();
    carrying = null;
    flights = flights.filter(f => f.id !== item.id);
    flights.push({ id: item.id, from: { x, y, z }, t0 });
    ripple = { x, y, z, t0 };
    chime(hash(item.id));
    try { if (typeof companion !== 'undefined') companion.lookAt?.({ x, y, z }); } catch {}
    return true;
  }

  // ------------------------------------------------------------ one action at a time
  const free = () => !(typeof menuOpen !== 'undefined' && menuOpen) && !(typeof playing !== 'undefined' && playing) &&
    !(typeof switching !== 'undefined' && switching) && !(typeof shown !== 'undefined' && shown >= 0) &&
    !(typeof mediaRooms !== 'undefined' && mediaRooms.overlayOpen?.());
  const inHall = () => typeof scene !== 'undefined' && scene === '大厅' && typeof kid !== 'undefined' && !!kid &&
    !(typeof inRoom === 'function' && inRoom());
  function action() {
    if (!inHall() || !free() || typeof desk !== 'undefined' && desk?.open) return null;
    const items = list();
    if (carriedItem(items)) return { kind: 'release', label: '放飞许愿灯', prompt: '手捧许愿灯 · 按 E 放飞到夜空 · 行走携灯漫步' };
    const near = p => Math.hypot(kid.x - p.x, kid.z - p.z);
    if (kid.z > 21.5 && Math.min(near(STAND), near(TREE)) <= 2)
      return { kind: 'stand', label: '许愿灯树', prompt: '🏮 团子的许愿灯树 · 按 E / 点击写下心愿或查看灯册' };
    const today = localDateString();
    if (kid.level === 1 || !items.some(it => isDueToday(it, today))) return null;
    const due = slotsFor(items, hourNow(), 0, true, today).filter(s => s.due && near(s) <= 1.8)
      .sort((a, b) => near(a) - near(b))[0];
    return due ? { kind: 'read', item: due.item, label: '查看心愿', prompt: '✨ 今日开启的纪念灯 · 按 E / 点击阅读' } : null;
  }
  function performAction() {
    const act = action();
    if (!act) return false;
    return act.kind === 'release' ? release() : act.kind === 'stand' ? openDesk() : openRead(act.item);
  }

  // ------------------------------------------------------------ picking
  // t is the fraction of the near-to-far ray, the same measure pickScene() sorts by. The
  // near and far planes are read back out of the view-projection itself.
  function rayFraction(m, w, ndcZ) {
    const rr = m[3] * m[3] + m[7] * m[7] + m[11] * m[11];
    if (rr > 1e-9) {
      const a = -(m[2] * m[3] + m[6] * m[7] + m[10] * m[11]) / rr, b = m[14] + a * m[15];
      const near = b / (a - 1), far = b / (a + 1);
      if (Number.isFinite(near) && Number.isFinite(far) && far > near) return (w - near) / (far - near);
    }
    return (ndcZ + 1) / 2;
  }
  function pick(e, m, view) {
    if (!e || !m || !view || !inHall()) return null;
    const coarse = e.pointerType ? e.pointerType === 'touch'
      : typeof matchMedia === 'function' && !!matchMedia('(pointer: coarse)')?.matches;
    const reach = coarse ? 28 : 18;
    let best = null;
    for (const s of placed()) {
      if (s.mode === 'carry') continue;
      const w = m[3] * s.x + m[7] * s.y + m[11] * s.z + m[15];
      if (!(w > 0)) continue;
      const nx = (m[0] * s.x + m[4] * s.y + m[8] * s.z + m[12]) / w, ny = (m[1] * s.x + m[5] * s.y + m[9] * s.z + m[13]) / w;
      const nz = (m[2] * s.x + m[6] * s.y + m[10] * s.z + m[14]) / w;
      if (Math.abs(nz) > 1) continue;
      const off = Math.hypot((nx + 1) / 2 * view.clientWidth - e.clientX, (1 - ny) / 2 * view.clientHeight - e.clientY);
      const t = rayFraction(m, w, nz);
      if (off <= reach && (!best || t < best.t)) best = { id: s.id, item: s.item, t };
    }
    return best;
  }

  // ------------------------------------------------------------ the stand (static, 3 materials)
  function standItems() {
    const it = [], G = GROUND_Y, { x, z } = STAND;       // it faces east, toward the lane
    const add = (color, dx, y, dz, w, h, d, extra) => it.push({ x: x + dx, y: G + y, z: z + dz, w, h, d, color, ...extra });
    // Foot, posts, back board, slanted writing shelf on its brackets.
    add(WOOD, 0, .05, 0, .56, .1, .66);
    for (const s of [-1, 1]) {
      add(WOOD, -.14, .95, s * .27, .07, 1.74, .07);
      add(WOOD, .02, .68, s * .27, .34, .05, .05, { rz: .7 });
    }
    add(WOOD, -.15, 1.3, 0, .035, .5, .5);
    add(WOOD, .06, .88, 0, .44, .04, .64, { rz: -.3 });
    add(WOOD, .26, .84, 0, .025, .06, .64, { rz: -.3 });
    // A little two-tier shrine roof with a ridge beam.
    add(WOOD, -.04, 1.84, 0, .92, .24, .96, { type: 'roof' });
    add(WOOD, -.04, 1.98, 0, .5, .2, .74, { type: 'roof' });
    add(WOOD, -.04, 2.07, 0, .07, .05, .84);
    // The open ledger, each page with three written lines, and blank slips on the board.
    for (const s of [-1, 1]) {
      add(PARCHMENT, .07, .918, s * .115, .3, .022, .215, { rz: -.3, rx: s * .06 });
      for (let i = 0; i < 3; i++) add(WOOD, .08, .931, s * (.06 + i * .05), .2, .006, .008, { rz: -.3 });
    }
    [[-.15, 1.36, -.06], [0, 1.31, .04], [.15, 1.38, .05]].forEach(([dz, y, rx]) => add(PARCHMENT, -.122, y, dz, .012, .26, .085, { rx }));
    for (const s of [-1, 1]) add(PARCHMENT, -.04, 1.71, s * .42, .86, .025, .03);
    // Brass: lamp arm and chain, lamp cap and foot, ink pot, pen, roof bells and finial.
    const metal = { glow: .18 };
    add(BRASS, .16, 1.66, -.27, .56, .03, .03, metal);
    add(BRASS, .4, 1.61, -.27, .014, .1, .014, metal);
    add(BRASS, .4, 1.55, -.27, .17, .035, .17, metal);
    add(BRASS, .4, 1.29, -.27, .15, .03, .15, metal);
    add(BRASS, -.04, 2.14, 0, .08, .08, .08, { ry: Math.PI / 4, rz: Math.PI / 4, ...metal });
    add(BRASS, .0, .965, .27, .06, .07, .06, metal);
    add(BRASS, .0, 1.06, .28, .012, .2, .012, { rz: -.35, rx: .2, ...metal });
    for (const s of [-1, 1]) add(BRASS, .4, 1.68, s * .44, .035, .06, .035, metal);
    // The twine ring under the blossom and the four cords that hold it up.
    for (let k = 0; k < 8; k++) {
      const a = (k + .5) * Math.PI / 4, r = RING_R * Math.cos(Math.PI / 8);
      it.push({ x: TREE.x + r * Math.cos(a), y: RING_Y, z: TREE.z + r * Math.sin(a), w: RING_R * .78, h: .02, d: .02,
        color: WOOD, ry: -a - Math.PI / 2 });
      if (k % 2) it.push({ x: TREE.x + .74 * Math.cos(a), y: RING_Y + .09, z: TREE.z + .74 * Math.sin(a), w: 1.5, h: .018, d: .018,
        color: WOOD, ry: -a, rz: 0 });
    }
    return it;
  }
  const LAMP = Object.freeze({ x: STAND.x + .4, y: GROUND_Y + 1.42, z: STAND.z - .27 });

  // ------------------------------------------------------------ live geometry
  // Adds a box given in a lantern's own frame; turns match the batch packer (Rz · Ry).
  function partsAt(out, px, py, pz, ry, rz) {
    const cy = Math.cos(ry), sy = Math.sin(ry), cz = Math.cos(rz), sz = Math.sin(rz);
    return (color, glow, lx, ly, lz, w, h, d, turn = 0) => {
      const x = cy * lx + sy * lz;
      out.push({ x: px + cz * x - sz * ly, y: py + sz * x + cz * ly, z: pz - sy * lx + cy * lz, w, h, d, color, glow, ry: ry + turn, rz });
    };
  }
  function tagParts(out, s, paperGlow) {
    const part = partsAt(out, s.x, s.y, s.z, s.ry, s.rz), hex = COLORS[s.item.color]?.hex || COLORS.gold.hex;
    const cord = Math.max(.02, RING_Y - s.y - .17), lines = Math.min(3, 1 + Math.floor(Array.from(s.item.text || '').length / 9));
    part(hex, paperGlow, 0, 0, 0, .18, .34, .01);
    part(FRAME, 0, 0, .175, 0, .205, .022, .024);                          // bamboo slip
    part(FRAME, 0, 0, .17 + cord / 2, 0, .01, cord, .01);
    for (let i = 0; i < lines; i++)                                         // brush strokes, right to left
      part(FRAME, 0, ((lines - 1) / 2 - i) * .05, .02 - (i === lines - 1 ? .03 : 0), 0, .012, i === lines - 1 ? .16 : .22, .014);
    part(FRAME, 0, 0, -.22, 0, .022, .1, .012);                             // tassel
  }
  function lanternParts(out, s, paperGlow) {
    const S = s.size * (.6 + .4 * s.lit);
    if (!(S > .02)) return;
    const part = partsAt(out, s.x, s.y, s.z, s.ry, s.rz);
    const hex = s.due ? FLAME : COLORS[s.item.color]?.hex || COLORS.gold.hex, g = s.due ? 1 : paperGlow;
    // Two crossed boxes make an eight-sided paper drum; a smaller one is its shoulder.
    for (const turn of [0, Math.PI / 4]) part(hex, g, 0, 0, 0, .38 * S, .42 * S, .38 * S, turn);
    part(hex, g, 0, .24 * S, 0, .3 * S, .09 * S, .3 * S, Math.PI / 8);
    part(FRAME, 0, 0, .295 * S, 0, .2 * S, .03 * S, .2 * S);
    part(FRAME, 0, 0, -.22 * S, 0, .41 * S, .035 * S, .41 * S);
    part(FRAME, 0, 0, -.33 * S, 0, .03 * S, .19 * S, .03 * S);
    if (s.due) {
      // All flame-gold: bamboo hoops give it its shape.
      for (const y of [-.08, .08]) part(FRAME, 0, 0, y * S, 0, .392 * S, .016 * S, .392 * S);
    } else {
      // Warm light through a pane on each side, growing as the wick catches.
      const h = .3 * S * Math.max(.1, s.lit);
      part(FLAME, 1, 0, -.02 * S, 0, .19 * S, h, .392 * S);
      part(FLAME, 1, 0, -.02 * S, 0, .392 * S, h, .19 * S);
    }
    if (s.mode === 'dusk' && s.lift === 0) {
      const top = .3 * S, cord = RING_Y - s.y - top;
      if (cord > .01) part(FRAME, 0, 0, top + cord / 2, 0, .01, cord, .01);
    }
  }
  function solidItems(slots) {
    const out = [], glow = {};
    // One paper brightness per colour (the brightest of its lanterns): one material each.
    for (const s of slots) if (!s.due) glow[s.item.color] = Math.max(glow[s.item.color] || 0, .15 + .72 * s.lit);
    for (const s of slots) (s.lit > 0 ? lanternParts : tagParts)(out, s, glow[s.item.color]);
    out.push({ ...LAMP, w: .11, h: .22, d: .11, color: FLAME, glow: 1 });
    return out;
  }
  // Soft light as stacked discs facing the eye: overlaps add up toward the middle.
  function haloItems(slots, level, eye, reduced) {
    const out = [], now = time(), add = o => out.push({ color: HALO, glow: 1, ...o });
    const glowAt = (x, y, z, R, pull, layers) => {
      const dx = eye.x - x, dy = eye.y - y, dz = eye.z - z, flat = Math.hypot(dx, dz), far = Math.hypot(flat, dy) || 1;
      const k = Math.min(pull, far * .25) / far;
      for (let i = 0; i < layers; i++) {
        const r = 2 * R * [1, .7, .45, .85][i];
        add({ type: 'disc', x: x + dx * k, y: y + dy * k, z: z + dz * k, w: r, h: r, d: .01, ry: Math.atan2(dx, dz), rx: -Math.atan2(dy, flat) });
      }
    };
    const pool = (x, y, z, r) => { for (const k of [1, .6]) add({ type: 'disc', x, y, z, w: 2 * r * k, h: 2 * r * k, d: .01, rx: -Math.PI / 2 }); };
    const age = ripple ? now - ripple.t0 : Infinity;
    if (!(age >= 0 && age < RIPPLE_S)) ripple = null;
    const u = ripple ? age / RIPPLE_S : 1, front = RIPPLE_M * (1 - (1 - u) ** 2);
    for (const s of slots) {
      if (!(s.lit > 0)) continue;
      // The release wave: each lantern swells and gains a fourth disc as the front goes by.
      const wave = !ripple ? 0 : reduced ? Math.sin(Math.PI * u) * .6
        : Math.exp(-(((Math.hypot(s.x - ripple.x, s.y - ripple.y, s.z - ripple.z) - front) / 1.6) ** 2)) * (1 - u * .5);
      const flicker = reduced ? 1 : 1 + .035 * Math.sin(now * 3.1 + s.phase) + .02 * Math.sin(now * 7.3 + s.phase * 3);
      const R = .62 * s.size * (.4 + .6 * s.lit) * flicker * (s.due ? 1.2 : 1) * (1 + .55 * wave);
      if (R > .02) glowAt(s.x, s.y, s.z, R, s.mode === 'carry' ? .05 : .3 * s.size, wave > .12 ? 4 : 3);
      if (s.mode === 'carry') pool(s.x, s.foot + .1, s.z, .8);
    }
    if (level > .04) {
      glowAt(LAMP.x, LAMP.y, LAMP.z, .15 + .35 * level, .12, 3);
      pool(LAMP.x + .1, GROUND_Y + .1, LAMP.z, .3 + .9 * level);
    }
    if (ripple && !reduced) {
      // Petals of light on the wave front, thinning as they spread.
      const n = 28, fade = 1 - u;
      for (let i = 0; i < n; i++) {
        const a = i * 2 * Math.PI / n, r = .25 + front, size = (i % 2 ? .1 : .17) * fade + .004;
        add({ x: ripple.x + r * Math.cos(a), y: ripple.y + .16 * Math.sin(a * 5) * u + u * .5, z: ripple.z + r * Math.sin(a),
          w: size, h: size * .35, d: .3 + 2.2 * r / n * fade, ry: -a });
      }
    }
    return out;
  }

  let standBatch = null, solidBatch = null, haloBatch = null, last = null;
  const live = () => typeof gl !== 'undefined' && !!gl && typeof createStaticBatch === 'function' &&
    typeof createDynamicBatch === 'function' && typeof updateDynamicBatch === 'function' && typeof drawBatch === 'function';
  function draw() {
    if (!live() || !inHall()) return 0;
    if ((typeof silhouetteColor !== 'undefined' && silhouetteColor) ||
        (typeof structureLog !== 'undefined' && structureLog)) return 0;
    standBatch ??= createStaticBatch(standItems());
    solidBatch ??= createDynamicBatch();
    haloBatch ??= createDynamicBatch();
    const opts = { group: 'lanterns', layer: 'base' }, slots = placed();
    const level = lampLevel(hourNow()), reduced = reducedNow();
    let draws = drawBatch(standBatch, undefined, 0, opts);
    draws += drawBatch(updateDynamicBatch(solidBatch, solidItems(slots)), undefined, 0, opts);
    // Offscreen passes mute lights: leave the queued halo geometry alone then.
    if (haloBatch && typeof addLight === 'function' && !(typeof lightsMuted !== 'undefined' && lightsMuted)) {
      const eye = typeof currentEyeLocal === 'function' && currentEyeLocal() || { x: kid.x, y: 1.7, z: kid.z + 8 };
      const halos = haloItems(slots, level, eye, reduced);
      if (halos.length) {
        updateDynamicBatch(haloBatch, halos);
        if (addLight(haloBatch, BATCH_IDENTITY, HALO, .11 + .05 * level, 'lanterns')) draws++;
      }
    }
    last = { draws, level, lanterns: slots.length };
    return draws;
  }

  // ------------------------------------------------------------ the wish book (#desk)
  const CSS = `
#desk .wishBook { clear:both; font-size:15px; line-height:1.6 }
#desk .wishBook p { margin:8px 0 }
#desk .wishTabs { display:flex; gap:6px; border-bottom:2px solid #c9925c; margin-bottom:16px }
#desk .wishTabs button { margin:0; border-radius:14px 14px 0 0; background:#f0e2c6; color:#7a5436 }
#desk .wishTabs button[aria-selected=true] { background:#c9925c; color:#fffaf0; font-weight:bold }
#desk .wishWrite { display:grid; grid-template-columns:168px 1fr; gap:22px; align-items:start }
#desk .wishSlip { position:relative; box-sizing:border-box; width:150px; height:268px; margin:20px auto 10px; padding:34px 14px 18px;
  border-radius:4px 4px 10px 10px; color:#4b2f22; box-shadow:0 10px 22px #7a4a2540, inset 0 0 26px #ffffff8c; transform:rotate(-1.6deg);
  background-image:repeating-linear-gradient(93deg,#ffffff24 0 2px,transparent 2px 7px),linear-gradient(#ffffff70,#ffffff20);
  transition:background-color .3s }
#desk .wishSlip::before { content:''; position:absolute; left:50%; top:-22px; width:2px; height:38px; background:#a4352e }
#desk .wishSlip::after { content:''; position:absolute; left:50%; top:11px; width:8px; height:8px; margin-left:-6px; border:2px solid #a4352e; border-radius:50% }
#desk .wishSlip span { display:block; height:100%; margin:auto; writing-mode:vertical-rl; overflow:hidden; overflow-wrap:anywhere;
  font:18px/23px "Kaiti SC","STKaiti","KaiTi",serif; letter-spacing:1px }
#desk .wishSlip.empty span { opacity:.5 }
#desk .wishField { display:block; margin-bottom:12px; color:#785644 }
#desk .wishField input { display:block; box-sizing:border-box; width:100%; margin-top:4px; background:#fffef8; color:#392e30; border:1px solid #d5bd98; cursor:text }
#desk .wishField input:focus { outline:3px solid #ffcf6e; border-color:#c9925c }
#desk .wishCount { float:right; font-variant-numeric:tabular-nums }
#desk .wishInks { display:flex; flex-wrap:wrap; gap:8px; margin:4px 0 14px }
#desk .wishInks button { margin:0; display:flex; align-items:center; gap:8px; padding:7px 12px; background:#fffaf0; box-shadow:inset 0 0 0 1px #e2cda8 }
#desk .wishInks button[aria-checked=true] { box-shadow:inset 0 0 0 2px #a86d31; font-weight:bold }
#desk .wishDot { flex:none; display:inline-block; width:16px; height:20px; border-radius:6px; border-block:3px solid #7d4a2c }
#desk .wishBook .wishLight { width:100%; margin:4px 0; padding:12px; font-weight:bold; color:#4a2c17;
  background:linear-gradient(#ffe6a8,#ffc561); box-shadow:0 4px 18px #ffc56188 }
#desk .wishNote { min-height:1.6em; color:#a4352e }
#desk .wishHint { color:#8a6a52; font-size:13px }
#desk .wishList { list-style:none; margin:0; padding:0 }
#desk .wishList li { display:flex; align-items:center; flex-wrap:wrap; gap:8px; padding:8px 4px; border-bottom:1px dashed #d9c19a }
#desk .wishList .wishText { flex:1 1 160px; min-width:0; overflow-wrap:anywhere }
#desk .wishList button { margin:0; padding:6px 12px; font-size:14px }
#desk .wishBadge { font-size:12px; padding:2px 9px; border-radius:10px; background:#f0e2c6; color:#785644; white-space:nowrap }
#desk .wishBadge.due { background:#ffe28a; color:#5c3410; font-weight:bold; box-shadow:0 0 12px #ffcf6eaa }
#desk .wishLetter { padding:30px 26px; margin:6px 0 14px; border-radius:6px 6px 18px 18px; text-align:center; color:#4b2f22;
  background-image:linear-gradient(#ffffffb0,#ffffff50); box-shadow:0 8px 26px #7a4a2533, inset 0 0 30px #ffffffa0 }
#desk .wishLetter strong { display:block; font:24px/1.7 "Kaiti SC","STKaiti","KaiTi",serif; overflow-wrap:anywhere }
@media(max-width:560px) { #desk .wishWrite { grid-template-columns:1fr } #desk .wishSlip { width:210px; height:170px } }`;
  let draft = { world: null, text: '', color: 'gold', openOn: '' };
  const canOpen = () => free() && typeof sheet === 'function' && typeof element === 'function' && typeof desk !== 'undefined';
  const dayOf = ms => { const d = new Date(ms); return Number.isFinite(+d) ? localDateString(d) : ''; };
  const dot = (parent, color) => {
    const d = element('span', '', parent);
    d.className = 'wishDot';
    d.style.background = COLORS[color].hex;
    d.title = COLORS[color].name;
    return d;
  };
  function badge(parent, item, today) {
    if (!item.openOn) return;
    const due = isDueToday(item, today);
    const b = element('span', due ? '今日开启✨' : (item.openOn > today ? '开启日 ' : '已开启 ') + item.openOn, parent);
    b.className = due ? 'wishBadge due' : 'wishBadge';
  }
  function book(title) {
    sheet(title);
    const root = element('div', '', desk);
    root.className = 'wishBook';
    element('style', CSS, root);
    return root;
  }
  // Taking a wish down always asks first, with its own words in the question.
  function takeDown(item) {
    if (typeof confirm !== 'function' || !confirm('取下这盏许愿灯？取下后无法恢复。\n「' + item.text + '」')) return false;
    if (!save(list().filter(it => it.id !== item.id))) return false;
    if (carrying === item.id) carrying = null;
    flights = flights.filter(f => f.id !== item.id);
    return true;
  }
  function openDesk(tab = 'write') {
    if (!canOpen()) return false;
    const root = book('🏮 团子的许愿灯树'), items = list();
    const tabs = element('div', '', root);
    tabs.className = 'wishTabs';
    tabs.setAttribute('role', 'tablist');
    for (const [key, name] of [['write', '写心愿'], ['list', '灯册 ' + items.length + ' / ' + MAX_LANTERNS]]) {
      const b = element('button', name, tabs, () => openDesk(key));
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String((tab === 'list' ? 'list' : 'write') === key));
    }
    if (tab === 'list') listPanel(root, items);
    else writePanel(root, items);
    return true;
  }
  function writePanel(root, items) {
    const here = typeof world !== 'undefined' && world ? world.id : null;
    if (draft.world !== here) draft = { world: here, text: '', color: 'gold', openOn: '' };
    const full = items.length >= MAX_LANTERNS;
    const grid = element('div', '', root);
    grid.className = 'wishWrite';
    const slip = element('div', '', grid), words = element('span', '', slip);
    const form = element('div', '', grid);

    const field = element('label', '心愿', form);
    field.className = 'wishField';
    const count = element('span', '', field);
    count.className = 'wishCount';
    const input = element('input', '', field);
    input.type = 'text';
    input.placeholder = '愿……';
    input.autocomplete = 'off';
    input.value = draft.text;
    input.setAttribute('aria-label', '心愿，最多 ' + MAX_TEXT + ' 字');

    const inks = element('div', '', form), swatches = [];
    inks.className = 'wishInks';
    inks.setAttribute('role', 'radiogroup');
    inks.setAttribute('aria-label', '灯纸颜色');
    for (const [key, color] of Object.entries(COLORS)) {
      const b = element('button', '', inks, () => { draft.color = key; refresh(); });
      dot(b, key);
      element('span', color.name, b);
      b.setAttribute('role', 'radio');
      b.disabled = full;
      swatches.push([key, b]);
    }

    const dayField = element('label', '开启日（可选）', form);
    dayField.className = 'wishField';
    const day = element('input', '', dayField);
    day.type = 'date';
    day.value = draft.openOn;
    day.setAttribute('aria-label', '开启日，可选');
    element('p', '选一个日子，那天这盏灯会在门前石阶旁等你。', form).className = 'wishHint';

    const light = element('button', '点灯捧在手里', form, submit);
    light.className = 'wishLight';
    const note = element('p', full ? '灯树已经挂满 ' + MAX_LANTERNS + ' 盏。请先到灯册取下一盏，再写新的心愿。' : '', form);
    note.className = 'wishNote';
    note.setAttribute('role', 'status');
    input.disabled = day.disabled = light.disabled = full;
    if (full) element('button', '去灯册看看', form, () => openDesk('list'));

    function refresh() {
      draft.text = input.value;
      const n = Array.from(input.value).length;
      count.textContent = n + ' / ' + MAX_TEXT;
      slip.className = input.value.trim() ? 'wishSlip' : 'wishSlip empty';
      slip.style.backgroundColor = COLORS[draft.color].hex;
      words.textContent = input.value.trim() || '心愿会写在这张纸上';
      for (const [key, b] of swatches) b.setAttribute('aria-checked', String(key === draft.color));
    }
    // Counted in whole characters (an emoji is one), never in the middle of IME input.
    function limit() {
      const chars = Array.from(input.value);
      if (chars.length > MAX_TEXT) input.value = chars.slice(0, MAX_TEXT).join('');
      refresh();
    }
    input.oninput = e => { if (e?.isComposing) refresh(); else limit(); };
    input.addEventListener?.('compositionend', limit);
    input.onkeydown = e => {
      if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return;
      e.preventDefault();                               // the room must not see this Enter once the desk shuts
      submit();
    };
    day.onchange = () => { draft.openOn = day.value; };
    function submit() {
      const text = cleanText(input.value), now = list();
      if (now.length >= MAX_LANTERNS) return openDesk('write');
      if (!text) { note.textContent = '先写下一句心愿吧。'; input.focus?.(); return; }
      if (day.validity?.badInput || day.value && !validDay(day.value)) { note.textContent = '这个开启日不存在，请重新选择。'; return; }
      let id;
      do id = 'w' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 1679616).toString(36); while (now.some(it => it.id === id));
      const item = { id, text, color: draft.color, made: Date.now() };
      if (day.value) item.openOn = day.value;
      if (!save([...now, item])) { note.textContent = '没有保存成功，心愿还留在这里。'; return; }
      draft = { world: here, text: '', color: draft.color, openOn: '' };
      carrying = id;                                    // one already in the hands goes to its own slot
      desk.close();
    }
    refresh();
    // Touch screens keep the keyboard down until the field is tapped.
    if (!full && typeof matchMedia === 'function' && matchMedia('(pointer: fine)')?.matches) input.focus?.();
  }
  function listPanel(root, items) {
    if (!items.length) {
      element('p', '灯树还空着，等你的第一盏心愿。', root);
      return;
    }
    if (items.length > MAX_LANTERNS) element('p', '灯册里超过 ' + MAX_LANTERNS + ' 盏：树上只挂出最早的 ' + MAX_LANTERNS + ' 盏，其余都还保存着。', root).className = 'wishNote';
    const ul = element('ul', '', root), today = localDateString();
    ul.className = 'wishList';
    for (const item of items) {
      const li = element('li', '', ul);
      dot(li, item.color);
      element('span', item.text, li).className = 'wishText';
      badge(li, item, today);
      element('button', '查看', li, () => openRead(item)).setAttribute('aria-label', '查看：' + item.text);
      element('button', '取下', li, () => { if (takeDown(item)) openDesk('list'); }).setAttribute('aria-label', '取下：' + item.text);
    }
  }
  function openRead(target) {
    if (!canOpen()) return false;
    const id = typeof target === 'string' ? target : target?.item?.id ?? target?.id;
    const item = list().find(it => it.id === id);
    if (!item) return false;
    const today = localDateString(), due = isDueToday(item, today);
    const root = book(due ? '✨ 今天，它等到你了' : '🏮 一盏心愿');
    const letter = element('div', '', root);
    letter.className = 'wishLetter';
    letter.style.backgroundColor = due ? FLAME : COLORS[item.color].hex;
    element('strong', item.text, letter);
    element('p', COLORS[item.color].name + ' · 写于 ' + dayOf(item.made), letter);
    badge(letter, item, today);
    element('button', '翻开灯册', root, () => openDesk('list'));
    element('button', '取下这盏', root, () => { if (takeDown(item)) openDesk('list'); });
    return true;
  }

  return Object.freeze({
    MAX_LANTERNS, COLORS, STAND, TREE, GROUND_Y, sanitizeList, localDateString, isDueToday, lampLevel, slotsFor,
    draw, pick, action, performAction, release, openDesk, openRead, list,
    carrying: () => carrying,
    items: () => ({ stand: standItems() }),
    debug: () => ({ carrying, flights: flights.length, ripple: !!ripple, last: last && { ...last },
      batches: [standBatch, solidBatch, haloBatch].map(b => b ? b.ranges.length : 0) }),
  });
})();
