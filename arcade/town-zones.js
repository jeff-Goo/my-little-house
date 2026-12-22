'use strict';
// Modular Outdoor District Registry — 「晚霞邮镇 · The Sunset Post」
// Preserves arcade/town.js unchanged; registers up to N independent outdoor zones
// under arcade/town-zones/*.js with shared palette, procedural mesh helpers,
// elevation/collision routing, interactive prompts, gesture-gated Web Audio chimes,
// and the Seven Seals (七枚邮印) discovery tracker.
// Bare-VM safe (no gl/AudioContext required at load time).
const houseTownZones = (() => {
  const GROUND_Y = -1.2;

  const PALETTE = Object.freeze({
    limestone: '#E6CDA5',
    plaster:   '#F2DFC0',
    ivory:     '#F2DFC0',
    timber:    '#79503C',
    chestnut:  '#79503C',
    walnut:    '#49352F',
    terracotta:'#B85F43',
    roseClay:  '#D58B70',
    rose:      '#D58B70',
    copper:    '#B87946',
    brass:     '#B87946',
    verdigris: '#438C82',
    petrol:    '#26565B',
    crimson:   '#A63F43',
    marigold:  '#E3A744',
    sage:      '#739266',
    moss:      '#425F48',
    canal:     '#397E88',
    celadon:   '#A3D2BB',
    lavender:  '#A591BA',
    grass:     '#8fb86a',
    verge:     '#a7c97a',
    stone:     '#d8c2a0',
    cobble:    '#bfae98',
    cobble2:   '#a99a88',
    emissive: Object.freeze({
      candle:    '#FFD28A',
      lantern:   '#FFB65C',
      paper:     '#FFE5B5',
      moonGlass: '#91D8D6',
      firefly:   '#D8EFA0',
      celestial: '#B9B7FF',
    }),
  });

  // ------------------------------------------------------------------ deterministic PRNG
  function makeRng(seed) {
    let s;
    if (typeof seed === 'string') {
      s = 2166136261 >>> 0;
      for (let i = 0; i < seed.length; i++) s = Math.imul(s ^ seed.charCodeAt(i), 16777619) >>> 0;
    } else {
      s = (Number(seed) || 1337) >>> 0;
    }
    return () => {
      s = (s + 0x6D2B79F5) >>> 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ------------------------------------------------------------------ shared procedural meshes
  function norm3(x, y, z) {
    const l = Math.hypot(x, y, z) || 1;
    return [x / l, y / l, z / l];
  }
  function quadFace(p0, p1, p2, p3, n) {
    if (!n) {
      const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2];
      const vx = p2[0] - p0[0], vy = p2[1] - p0[1], vz = p2[2] - p0[2];
      n = norm3(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    }
    return [n, [p0, p1, p2, p3]];
  }
  function cylinderFaces(segs = 14) {
    const faces = [], r = 0.5;
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2, a1 = ((i + 1) / segs) * Math.PI * 2;
      const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
      const am = (a0 + a1) * 0.5;
      faces.push(quadFace(
        [r * c0, -0.5, r * s0], [r * c1, -0.5, r * s1],
        [r * c1,  0.5, r * s1], [r * c0,  0.5, r * s0],
        [Math.cos(am), 0, Math.sin(am)]
      ));
      faces.push(quadFace([0, 0.5, 0], [r * c0, 0.5, r * s0], [r * c1, 0.5, r * s1], [0, 0.5, 0], [0, 1, 0]));
      faces.push(quadFace([0, -0.5, 0], [r * c1, -0.5, r * s1], [r * c0, -0.5, r * s0], [0, -0.5, 0], [0, -1, 0]));
    }
    return faces;
  }
  function coneFaces(segs = 14) {
    const faces = [], r = 0.5;
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2, a1 = ((i + 1) / segs) * Math.PI * 2;
      const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
      const am = (a0 + a1) * 0.5;
      faces.push(quadFace(
        [r * c0, -0.5, r * s0], [r * c1, -0.5, r * s1],
        [0, 0.5, 0], [0, 0.5, 0],
        norm3(Math.cos(am), 0.5, Math.sin(am))
      ));
      faces.push(quadFace([0, -0.5, 0], [r * c1, -0.5, r * s1], [r * c0, -0.5, r * s0], [0, -0.5, 0], [0, -1, 0]));
    }
    return faces;
  }
  function domeFaces(segs = 16, rings = 7) {
    const faces = [], r = 0.5;
    for (let j = 0; j < rings; j++) {
      const p0 = (j / rings) * (Math.PI * 0.5);
      const p1 = ((j + 1) / rings) * (Math.PI * 0.5);
      const y0 = r * Math.sin(p0), r0 = r * Math.cos(p0);
      const y1 = r * Math.sin(p1), r1 = r * Math.cos(p1);
      for (let i = 0; i < segs; i++) {
        const a0 = (i / segs) * Math.PI * 2, a1 = ((i + 1) / segs) * Math.PI * 2;
        const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
        const am = (a0 + a1) * 0.5, pm = (p0 + p1) * 0.5;
        faces.push(quadFace(
          [r0 * c0, y0, r0 * s0], [r0 * c1, y0, r0 * s1],
          [r1 * c1, y1, r1 * s1], [r1 * c0, y1, r1 * s0],
          norm3(Math.cos(pm) * Math.cos(am), Math.sin(pm), Math.cos(pm) * Math.sin(am))
        ));
      }
    }
    return faces;
  }
  function archFaces(width = 3, height = 3.2, depth = 0.6, thickness = 0.42, segs = 12) {
    const faces = [];
    const rIn = Math.max(0.2, width * 0.5 - thickness);
    const rOut = width * 0.5;
    const springY = Math.max(0.2, height - rOut);
    const hd = depth * 0.5;
    // Left and right piers
    const addBox = (cx, cy, cz, w, h, d) => {
      const x0 = cx - w / 2, x1 = cx + w / 2, y0 = cy - h / 2, y1 = cy + h / 2, z0 = cz - d / 2, z1 = cz + d / 2;
      faces.push(quadFace([x0,y0,z1],[x1,y0,z1],[x1,y1,z1],[x0,y1,z1],[0,0,1]));
      faces.push(quadFace([x1,y0,z0],[x0,y0,z0],[x0,y1,z0],[x1,y1,z0],[0,0,-1]));
      faces.push(quadFace([x0,y0,z0],[x0,y0,z1],[x0,y1,z1],[x0,y1,z0],[-1,0,0]));
      faces.push(quadFace([x1,y0,z1],[x1,y0,z0],[x1,y1,z0],[x1,y1,z1],[1,0,0]));
      faces.push(quadFace([x0,y1,z1],[x1,y1,z1],[x1,y1,z0],[x0,y1,z0],[0,1,0]));
    };
    addBox(-(rIn + thickness * 0.5), springY * 0.5, 0, thickness, springY, depth);
    addBox( (rIn + thickness * 0.5), springY * 0.5, 0, thickness, springY, depth);
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI, a1 = ((i + 1) / segs) * Math.PI;
      const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
      const ix0 = -c0 * rIn, iy0 = springY + s0 * rIn;
      const ix1 = -c1 * rIn, iy1 = springY + s1 * rIn;
      const ox0 = -c0 * rOut, oy0 = springY + s0 * rOut;
      const ox1 = -c1 * rOut, oy1 = springY + s1 * rOut;
      const am = (a0 + a1) * 0.5;
      // Front & back arch ring
      faces.push(quadFace([ix0,iy0,hd],[ox0,oy0,hd],[ox1,oy1,hd],[ix1,iy1,hd],[0,0,1]));
      faces.push(quadFace([ox0,oy0,-hd],[ix0,iy0,-hd],[ix1,iy1,-hd],[ox1,oy1,-hd],[0,0,-1]));
      // Outer & inner intrados/extrados
      faces.push(quadFace([ox0,oy0,hd],[ox0,oy0,-hd],[ox1,oy1,-hd],[ox1,oy1,hd],[-Math.cos(am),Math.sin(am),0]));
      faces.push(quadFace([ix0,iy0,-hd],[ix0,iy0,hd],[ix1,iy1,hd],[ix1,iy1,-hd],[Math.cos(am),-Math.sin(am),0]));
    }
    return faces;
  }
  function ringFaces(radius = 1, tube = 0.08, segs = 24, sides = 8) {
    const faces = [];
    for (let i = 0; i < segs; i++) {
      const u0 = (i / segs) * Math.PI * 2, u1 = ((i + 1) / segs) * Math.PI * 2;
      const cu0 = Math.cos(u0), su0 = Math.sin(u0), cu1 = Math.cos(u1), su1 = Math.sin(u1);
      for (let j = 0; j < sides; j++) {
        const v0 = (j / sides) * Math.PI * 2, v1 = ((j + 1) / sides) * Math.PI * 2;
        const cv0 = Math.cos(v0), sv0 = Math.sin(v0), cv1 = Math.cos(v1), sv1 = Math.sin(v1);
        const pt = (cu, su, cv, sv) => [(radius + tube * cv) * cu, tube * sv, (radius + tube * cv) * su];
        const um = (u0 + u1) * 0.5, vm = (v0 + v1) * 0.5;
        faces.push(quadFace(
          pt(cu0, su0, cv0, sv0), pt(cu1, su1, cv0, sv0),
          pt(cu1, su1, cv1, sv1), pt(cu0, su0, cv1, sv1),
          norm3(Math.cos(vm) * Math.cos(um), Math.sin(vm), Math.cos(vm) * Math.sin(um))
        ));
      }
    }
    return faces;
  }
  function planeFaces() {
    return [quadFace([-0.5, 0, 0.5], [0.5, 0, 0.5], [0.5, 0, -0.5], [-0.5, 0, -0.5], [0, 1, 0])];
  }
  function quadMeshFaces() {
    return [quadFace([-0.5, -0.5, 0], [0.5, -0.5, 0], [0.5, 0.5, 0], [-0.5, 0.5, 0], [0, 0, 1])];
  }

  // ------------------------------------------------------------------ gesture-gated chime audio
  let audioCtx = null, audioMaster = null, userGestured = false;
  if (typeof addEventListener === 'function') {
    const arm = () => { userGestured = true; };
    addEventListener('pointerdown', arm, { once: true, passive: true });
    addEventListener('keydown', arm, { once: true, passive: true });
  }
  function ensureAudio() {
    if (!userGestured) return null;
    if (audioCtx) {
      if (audioCtx.state === 'suspended') { try { audioCtx.resume(); } catch {} }
      return audioCtx.state === 'running' ? audioCtx : null;
    }
    try {
      const AC = typeof AudioContext !== 'undefined' ? AudioContext
        : typeof webkitAudioContext !== 'undefined' ? webkitAudioContext : null;
      if (!AC) return null;
      audioCtx = new AC();
      const comp = audioCtx.createDynamicsCompressor();
      comp.threshold.value = -16; comp.ratio.value = 4;
      audioMaster = audioCtx.createGain();
      audioMaster.gain.value = 0.24;
      audioMaster.connect(comp);
      comp.connect(audioCtx.destination);
      return audioCtx;
    } catch { return null; }
  }
  function chime(notesHz, opts = {}) {
    const ac = ensureAudio();
    if (!ac || !audioMaster || !Array.isArray(notesHz) || !notesHz.length) return;
    const step = Math.max(0.03, Number(opts.step) || 0.11);
    const dur = Math.max(0.08, Number(opts.dur) || 0.55);
    const wave = (opts.type === 'sine' || opts.type === 'triangle' || opts.type === 'square' || opts.type === 'sawtooth')
      ? opts.type : 'triangle';
    const gainPeak = Math.min(0.35, Math.max(0.02, Number(opts.gain) || 0.14));
    const t0 = ac.currentTime + 0.015;
    notesHz.slice(0, 12).forEach((f, idx) => {
      const freq = Number(f);
      if (!Number.isFinite(freq) || freq < 40 || freq > 6000) return;
      const t = t0 + idx * step;
      const o = ac.createOscillator(), o2 = ac.createOscillator(), g = ac.createGain();
      o.type = wave; o2.type = 'sine';
      o.frequency.setValueAtTime(freq, t);
      o2.frequency.setValueAtTime(freq * (opts.harmonic || 2), t);
      const g2 = ac.createGain(); g2.gain.value = 0.25;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(gainPeak, t + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); o2.connect(g2); g2.connect(g); g.connect(audioMaster);
      o.start(t); o2.start(t);
      o.stop(t + dur + 0.04); o2.stop(t + dur + 0.04);
    });
  }

  // ------------------------------------------------------------------ state & registry
  const zones = [];
  const byId = new Map();
  const seals = new Set();
  let apronBatch = null;
  let poolMesh = null;
  let poolTex = null;
  let lastClock = 0;
  let totalDraws = 0;

  const live = () => typeof gl !== 'undefined' && !!gl &&
    typeof createStaticBatch === 'function' && typeof drawBatch === 'function' && typeof draw === 'function';

  function reduced() {
    if (typeof reducedMotion === 'function') return !!reducedMotion();
    return false;
  }
  function currentHour() {
    return typeof houseSky !== 'undefined' && houseSky.hourNow ? houseSky.hourNow() : 12;
  }
  function currentNight() {
    return typeof houseTown !== 'undefined' && houseTown.lampLevel ? houseTown.lampLevel() : 0;
  }
  function getPoolMesh() {
    if (poolMesh) return poolMesh;
    if (typeof mesh !== 'function') return null;
    // Unit horizontal quad (UVs 0..1 across [-1, 1] x [-1, 1]) paired with feathered radial poolTex
    return poolMesh = mesh([[[0, 1, 0], [[-1, 0, -1], [1, 0, -1], [1, 0, 1], [-1, 0, 1]]]]);
  }
  function getPoolTex() {
    if (poolTex) return poolTex;
    if (typeof paint !== 'function') return null;
    return poolTex = paint(128, 128, (g, w, h) => {
      g.fillStyle = '#000000';
      g.fillRect(0, 0, w, h);
      const cx = w / 2, cy = h / 2, r = w / 2;
      const grad = g.createRadialGradient(cx, cy, 0, cx, cy, r);
      grad.addColorStop(0.00, '#FFFFFF');
      grad.addColorStop(0.28, '#C8C8C8');
      grad.addColorStop(0.58, '#545454');
      grad.addColorStop(0.84, '#141414');
      grad.addColorStop(1.00, '#000000');
      g.fillStyle = grad;
      g.fillRect(0, 0, w, h);
    });
  }
  function hexToRgb(c) {
    if (Array.isArray(c)) return c;
    if (typeof rgb === 'function' && typeof c === 'string' && c[0] === '#') return rgb(c);
    return [1, 0.85, 0.55];
  }

  function flattenFaces(list, out = []) {
    if (!Array.isArray(list)) return out;
    if (list.length === 2 && Array.isArray(list[0]) && typeof list[0][0] === 'number' && Array.isArray(list[1]) && Array.isArray(list[1][0])) {
      out.push(list);
      return out;
    }
    for (const item of list) flattenFaces(item, out);
    return out;
  }

  function makeContext(entry, dt) {
    const opts = { group: 'town', layer: 'base' };
    const geom = {
      cylinder: (s = 14) => typeof mesh === 'function' ? mesh(cylinderFaces(s)) : null,
      cone:     (s = 14) => typeof mesh === 'function' ? mesh(coneFaces(s)) : null,
      dome:     (s = 16, r = 7) => typeof mesh === 'function' ? mesh(domeFaces(s, r)) : null,
      arch:     (w, h, d, th, s = 12) => typeof mesh === 'function' ? mesh(archFaces(w, h, d, th, s)) : null,
      ring:     (rad, tube, s = 24, sd = 8) => typeof mesh === 'function' ? mesh(ringFaces(rad, tube, s, sd)) : null,
      plane:    () => typeof mesh === 'function' ? mesh(planeFaces()) : null,
      quad:     () => typeof mesh === 'function' ? mesh(quadMeshFaces()) : null,
      merge:    (list) => {
        if (typeof mesh !== 'function' || !Array.isArray(list)) return null;
        const flat = flattenFaces(list);
        return flat.length ? mesh(flat) : null;
      },
      cylinderFaces, coneFaces, domeFaces, archFaces, ringFaces, planeFaces, quadMeshFaces, quadFace,
    };
    const rotZLocal = a => new Float32Array([Math.cos(a), Math.sin(a), 0, 0, -Math.sin(a), Math.cos(a), 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    const mat = {
      translate: typeof translate === 'function' ? translate : () => null,
      scale:     typeof scale === 'function' ? scale : () => null,
      rotX:      typeof rotX === 'function' ? rotX : () => null,
      rotY:      typeof rotY === 'function' ? rotY : () => null,
      rotZ:      typeof rotZ === 'function' ? rotZ : rotZLocal,
      chain:     typeof chain === 'function' ? chain : () => null,
      mul:       typeof mul === 'function' ? mul : () => null,
      rgb:       hexToRgb,
    };
    return {
      groundY: GROUND_Y,
      palette: PALETTE,
      time: typeof clock === 'number' && Number.isFinite(clock) ? clock : 0,
      dt: Math.min(0.1, Math.max(0, dt || 0)),
      hour: currentHour(),
      night: currentNight(),
      reducedMotion: reduced(),
      state: entry.state,
      random: makeRng,
      geom,
      mat,
      mesh: (faces) => {
        if (typeof mesh !== 'function') return null;
        const flat = flattenFaces(faces);
        return flat.length ? mesh(flat) : null;
      },
      paint: (w, h, fn) => typeof paint === 'function' ? paint(w, h, fn) : null,
      createDynamicBatch: () => typeof createDynamicBatch === 'function' ? createDynamicBatch() : null,
      updateDynamicBatch: (b, items) => {
        if (!b || typeof updateDynamicBatch !== 'function') return null;
        const valid = Array.isArray(items) ? items.filter(it => it && it.w > 0 && it.h > 0 && it.d > 0 && it.color) : [];
        return updateDynamicBatch(b, valid);
      },
      drawBatch: (b, model, glow = 0) => {
        if (!b || typeof drawBatch !== 'function') return 0;
        const c = drawBatch(b, model, glow, opts) || 0;
        entry.lastDraws += c;
        return c;
      },
      draw: (m, model, color, tex = null, glow = 0) => {
        if (!m || !model || typeof draw !== 'function') return 0;
        draw(m, model, color ? hexToRgb(color) : null, tex, glow, opts);
        entry.lastDraws += 1;
        return 1;
      },
      setMat: (id) => (typeof setMat === 'function') ? setMat(id) : null,
      addLight: (x, y, z, rx, rz, color, alpha) => {
        if (typeof addLight !== 'function' || !(alpha > 0.01)) return 0;
        const pm = getPoolMesh();
        if (!pm || typeof translate !== 'function' || typeof scale !== 'function' || typeof chain !== 'function') return 0;
        const pt = getPoolTex();
        const h = currentHour();
        const isDeepNight = h >= 20.0 || h < 5.5;
        const scaleA = pt ? (isDeepNight ? 0.55 : 0.34) : 0.45;
        addLight(pm, chain(translate(x, y, z), scale(rx * 1.25, 1, rz * 1.25)), hexToRgb(color), Math.min(0.85, alpha * scaleA * 1.65), 'town', false, pt);
        entry.lastDraws += 1;
        return 1;
      },
      audio: { chime },
      stamp: (id) => { if (id) seals.add(String(id)); },
      hasStamp: (id) => seals.has(String(id)),
      stampCount: () => seals.size,
      seals: () => [...seals],
    };
  }

  function registerZone(def) {
    if (!def || !def.id || typeof def.id !== 'string') throw new Error('registerZone requires string id');
    if (byId.has(def.id)) return byId.get(def.id);
    const entry = {
      id: def.id,
      def,
      enabled: true,
      built: false,
      staticBatch: null,
      resources: null,
      state: {},
      lastDraws: 0,
      lastCooldown: -999,
      staticCount: 0,
    };
    zones.push(entry);
    byId.set(def.id, entry);
    return entry;
  }

  function setEnabled(id, enabled) {
    const e = byId.get(id);
    if (e) e.enabled = !!enabled;
  }

  // Promenade polylines [x, z]: fully connected district loop, house courtyard links,
  // windmill bypass ring, village crossroad, and flush entrance spurs (zero dead ends).
  const ROADS = [
    { w: 2.7, pts: [[-2.2, 22.8], [-6.8, 22.8], [-10, 23.6], [-22, 23.6], [-43, 25], [-43, 38.5]] },
    { w: 2.7, pts: [[-43, 71.5], [-43, 82], [-18, 82]] },
    { w: 2.7, pts: [[18, 82], [42, 82], [42, 72], [38, 64], [38, 52], [42, 49], [42, 25], [22, 23.6], [10, 23.6], [6.8, 22.8], [2.2, 22.8]] },
    // Continuous east crossroad from the windmill square straight to Glass Orchard promenade
    { w: 2.4, pts: [[2.5, 48.4], [9.5, 48.6], [16, 48.6], [41.5, 49]] },
    // Windmill stone bypass loop (both sides of windmill) connecting village lane -> Star Post boulevard
    { w: 2.4, pts: [[0, 48.4], [-4.6, 50.4], [-4.6, 55.4], [0, 57.4]] },
    { w: 2.4, pts: [[0, 48.4], [4.6, 50.4], [4.6, 55.4], [0, 57.4]] },
    { w: 3.0, pts: [[0, 56.8], [0, 73.2]] },
    // Flush entrance spurs linking district steps & archways directly to the promenade (no cross-kerb)
    { w: 3.2, spur: true, pts: [[38.0, 57], [41.2, 57]] },       // Glass Orchard front steps
    { w: 3.4, spur: true, pts: [[-34, 24.4], [-34, 27.6]] },     // Postal Arcade central arch
    { w: 3.6, spur: true, pts: [[34, 24.4], [34, 28.8]] },       // Citrus Market terrace
    { w: 3.0, spur: true, pts: [[36, 82.0], [36, 85.4]] },       // Skyship Yard boarding stair
  ];

  // Lamps every ~9m along the roads, alternating sides, just clear of the kerb.
  function lampSites() {
    const out = [];
    let side = 1;
    for (const road of ROADS) {
      let next = 4.5;
      for (let i = 0; i + 1 < road.pts.length; i++) {
        const [ax, az] = road.pts[i], [bx, bz] = road.pts[i + 1];
        const len = Math.hypot(bx - ax, bz - az);
        for (; next <= len; next += 9) {
          const off = (road.w / 2 + 0.55) * side;
          const x = ax + (bx - ax) * next / len - (bz - az) / len * off;
          const z = az + (bz - az) * next / len + (bx - ax) / len * off;
          side = -side;
          if (Math.abs(x) < 6 && z < 52) continue; // windmill sightline
          if (x > 38.8 && x < 41.4 && z > 54.5 && z < 59.5) continue; // keep Glass Orchard entrance steps clear
          if (ROADS.some(r => r !== road && distToRoad(r, x, z) < r.w / 2 + 0.4)) continue;
          out.push([x, z]);
        }
        next -= len;
      }
    }
    return out;
  }
  function distToRoad(road, x, z) {
    let best = Infinity;
    for (let i = 0; i + 1 < road.pts.length; i++) {
      const [ax, az] = road.pts[i], [bx, bz] = road.pts[i + 1];
      const dx = bx - ax, dz = bz - az;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
      best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t));
    }
    return best;
  }
  const PROMENADE_LAMPS = lampSites();
  let apronLamps = PROMENADE_LAMPS;
  let apronMeshes = [];

  // Mitred ribbon between lateral offsets d0 < d1 of a polyline, facing up.
  function ribbonFaces(pts, d0, d1, y, out) {
    const normals = [];
    for (let i = 0; i + 1 < pts.length; i++) {
      const dx = pts[i + 1][0] - pts[i][0], dz = pts[i + 1][1] - pts[i][1];
      const l = Math.hypot(dx, dz) || 1;
      normals.push([-dz / l, dx / l]);
    }
    const at = (i, d) => {
      const a = normals[Math.max(0, i - 1)], b = normals[Math.min(normals.length - 1, i)];
      const k = d / Math.max(0.3, 1 + a[0] * b[0] + a[1] * b[1]);
      return [pts[i][0] + (a[0] + b[0]) * k, y, pts[i][1] + (a[1] + b[1]) * k];
    };
    for (let i = 0; i + 1 < pts.length; i++) {
      const q = [at(i, d0), at(i, d1), at(i + 1, d1), at(i + 1, d0)];
      const up = (q[1][2] - q[0][2]) * (q[2][0] - q[0][0]) - (q[1][0] - q[0][0]) * (q[2][2] - q[0][2]);
      out.push([[0, 1, 0], up >= 0 ? q : [q[0], q[3], q[2], q[1]]]);
    }
    return out;
  }

  // Round tree clumps (three per grove) as smooth merged meshes.
  function treeFaces(trunks, crownA, crownB, x, z, s, alt) {
    const G = GROUND_Y;
    const place = (faces, out, cx, cy, cz, sx, sy, sz) => {
      for (const [n, v] of faces) {
        out.push([norm3(n[0] / sx, n[1] / sy, n[2] / sz), v.map(p => [cx + p[0] * sx, cy + p[1] * sy, cz + p[2] * sz])]);
      }
    };
    place(cylinderFaces(8), trunks, x, G + 0.9 * s, z, 0.34 * s, 1.8 * s, 0.34 * s);
    const crown = alt ? crownB : crownA;
    const top = domeFaces(12, 5);
    const cy = G + 2.4 * s;
    place(top, crown, x, cy, z, 2.5 * s, 2.4 * s, 2.5 * s);
    // lower hemisphere: mirrored dome with reversed winding
    place(top.map(([n, v]) => [[n[0], -n[1], n[2]], [v[0], v[3], v[2], v[1]].map(p => [p[0], -p[1], p[2]])]),
      crown, x, cy, z, 2.5 * s, 1.5 * s, 2.5 * s);
  }

  function ensureApron() {
    if (apronBatch || !live()) return;
    const G = GROUND_Y;
    const rng = makeRng(20261222);
    const items = [];
    const slab = (x0, x1, z0, z1, top, color, h = 0.3) =>
      items.push({ x: (x0 + x1) / 2, y: top - h / 2, z: (z0 + z1) / 2, w: x1 - x0, h, d: z1 - z0, color });

    // Outer lawn, flush around the town.js lawn (x -38..38, z 21..71). The west side leaves
    // the Swallow Lock canal basin (x -53..-38, z 46.8..61.2) open.
    const lawn = '#8ab966', top = G - 0.01;
    slab(-70, -53, -25, 111, top, lawn);
    slab(-53, -37, -25, 46.8, top, lawn);
    slab(-53, -37, 61.2, 111, top, lawn);
    slab(-38, -37, 46.8, 61.2, top, lawn);
    slab(37, 70, -25, 111, top, lawn);
    slab(-37, 37, 70, 111, top, lawn);
    // Flanking north meadows beside the house plinth so east/west views have zero void corner at z < 21.
    slab(-37, -18, -25, 21.2, top, lawn);
    slab(18, 37, -25, 21.2, top, lawn);
    slab(-18, 18, -25, -16, top, lawn);

    // Outer edge steps gently down into the horizon skirt.
    for (let k = 1; k <= 4; k++) {
      const o = 2.5 * k, i = o - 2.5, y = top - 0.22 * k;
      slab(-70 - o, -70 - i, -25 - o, 111 + o, y, lawn, 0.4);
      slab(70 + i, 70 + o, -25 - o, 111 + o, y, lawn, 0.4);
      slab(-70 - i, 70 + i, 111 + i, 111 + o, y, lawn, 0.4);
      slab(-70 - i, 70 + i, -25 - o, -25 - i, y, lawn, 0.4);
    }

    // Roadside lamps: stone foot, timber post, one warm glass head, terracotta cap.
    apronLamps = PROMENADE_LAMPS.filter(([x, z]) => !blocks(x, z, 0.6));
    for (const [lx, lz] of apronLamps) {
      items.push(
        { x: lx, y: G + 0.13, z: lz, w: 0.34, h: 0.28, d: 0.34, color: '#aba192' },
        { x: lx, y: G + 1.37, z: lz, w: 0.11, h: 2.26, d: 0.11, color: '#a2744a' },
        { x: lx, y: G + 2.63, z: lz, w: 0.28, h: 0.34, d: 0.28, color: '#ffd88a' },
        { x: lx, y: G + 2.84, z: lz, w: 0.44, h: 0.12, d: 0.44, color: '#c86c50' }
      );
    }
    apronBatch = createStaticBatch(items);

    if (typeof mesh !== 'function') return;
    const road = [], kerb = [];
    ROADS.forEach((r, i) => {
      const h = r.w / 2, y = G + 0.022 + i * 0.001;
      ribbonFaces(r.pts, -h, h, y, road);
      if (!r.spur) {
        ribbonFaces(r.pts, -h - 0.14, -h, y + 0.012, kerb);
        ribbonFaces(r.pts, h, h + 0.14, y + 0.012, kerb);
      }
    });

    const trunks = [], crownA = [], crownB = [];
    const groves = [
      [-60, -12], [-58, 14], [-61, 36], [-60, 68], [-59, 92],
      [58, -12], [60, 14], [59, 36], [60, 60], [58, 90],
      [-46, 102], [-20, 103], [20, 103], [46, 102],
    ];
    const shade = typeof houseOutdoorFX !== 'undefined' && houseOutdoorFX.addShadow;
    groves.forEach(([gx, gz], i) => {
      [[0, 0, 1.15], [1.9, 1.0, 0.85], [-0.8, 2.1, 0.72]].forEach(([ox, oz, s], k) => {
        treeFaces(trunks, crownA, crownB, gx + ox, gz + oz, s * (0.9 + rng() * 0.25), (i + k) % 2);
      });
      if (shade) houseOutdoorFX.addShadow(gx + 0.4, gz + 1, 3.0, 2.8, 0.22, -1.16, 1.8);
    });

    apronMeshes = [
      [road, '#b5ab9c'], [kerb, '#cec4b4'], [trunks, '#a4754d'], [crownA, '#4f8246'], [crownB, '#5e8c4c'],
    ].map(([faces, color]) => ({ mesh: mesh(faces), color }));
  }

  function buildZone(entry) {
    if (entry.built || !live()) return;
    entry.built = true;
    const ctx = makeContext(entry, 0);
    try {
      if (typeof entry.def.staticItems === 'function') {
        const items = entry.def.staticItems(ctx) || [];
        if (items.length) {
          entry.staticBatch = createStaticBatch(items);
          entry.staticCount = items.length;
        }
      }
      if (typeof entry.def.buildMeshes === 'function') {
        entry.resources = entry.def.buildMeshes(ctx) || {};
      }
    } catch (err) {
      console.error(`[town-zones] build failed for ${entry.id}:`, err);
    }
  }

  function init() {
    if (!live()) return;
    ensureApron();
    for (const e of zones) buildZone(e);
  }

  function drawAll() {
    if (!live()) return 0;
    if ((typeof silhouetteColor !== 'undefined' && silhouetteColor) ||
        (typeof structureLog !== 'undefined' && structureLog)) return 0;
    ensureApron();
    const now = typeof clock === 'number' && Number.isFinite(clock) ? clock : 0;
    const dt = lastClock ? Math.max(0, Math.min(0.1, now - lastClock)) : 0.016;
    lastClock = now;

    const opts = { group: 'town', layer: 'base' };
    let draws = 0;
    if (apronBatch) draws += drawBatch(apronBatch, undefined, 0, opts) || 0;
    if (apronMeshes.length && typeof translate === 'function') {
      const I = translate(0, 0, 0);
      for (const a of apronMeshes) {
        draw(a.mesh, I, hexToRgb(a.color), null, 0, opts);
        draws += 1;
      }
    }
    // Warm feathered radial dusk/night light pools under promenade roadside lanterns (Claude Wave 3)
    const n = currentNight();
    if (n > 0.04 && typeof addLight === 'function' && typeof translate === 'function' && typeof scale === 'function') {
      const pm = getPoolMesh();
      const pt = getPoolTex();
      if (pm) {
        const h = currentHour();
        const isDeepNight = h >= 20.0 || h < 5.5;
        const col = hexToRgb(PALETTE.emissive.lantern);
        const a = n * (isDeepNight ? 0.55 : 0.32);
        const rad = 3.4;
        for (const [lx, lz] of apronLamps) {
          addLight(pm, chain(translate(lx, GROUND_Y + 0.05, lz), scale(rad, 1, rad)), col, a, 'town', false, pt);
        }
      }
    }

    for (const entry of zones) {
      entry.lastDraws = 0;
      if (!entry.enabled) continue;
      if (!entry.built) buildZone(entry);
      const ctx = makeContext(entry, dt);
      if (entry.staticBatch) {
        const c = drawBatch(entry.staticBatch, undefined, 0, opts) || 0;
        entry.lastDraws += c;
      }
      if (entry.resources && Array.isArray(entry.resources.draws)) {
        for (const d of entry.resources.draws) {
          if (!d || !d.mesh || !d.model) continue;
          draw(d.mesh, d.model, d.color ? hexToRgb(d.color) : null, d.tex || null, d.glow || 0, d.opts || opts);
          entry.lastDraws += 1;
        }
      }
      if (typeof entry.def.drawLive === 'function') {
        try { entry.def.drawLive(ctx, entry.resources || {}); }
        catch (err) { console.error(`[town-zones] drawLive error in ${entry.id}:`, err); }
      }
      draws += entry.lastDraws;
    }
    totalDraws = draws;
    return draws;
  }

  function inBounds(b, x, z, pad = 0) {
    return b && x >= b.x0 - pad && x <= b.x1 + pad && z >= b.z0 - pad && z <= b.z1 + pad;
  }

  function blocks(x, z, radius = 0.45) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return true;
    for (const entry of zones) {
      if (!entry.enabled || typeof entry.def.blocks !== 'function') continue;
      if (entry.def.bounds && !inBounds(entry.def.bounds, x, z, radius + 1.5)) continue;
      if (entry.def.blocks(x, z, radius)) return true;
    }
    return false;
  }

  function elevation(x, z) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
    for (const entry of zones) {
      if (!entry.enabled || typeof entry.def.elevation !== 'function') continue;
      if (entry.def.bounds && !inBounds(entry.def.bounds, x, z, 0.5)) continue;
      const y = entry.def.elevation(x, z);
      if (typeof y === 'number' && Number.isFinite(y)) return y;
    }
    return null;
  }

  function zoneAt(x, z) {
    for (const entry of zones) {
      if (!entry.enabled || entry.def.ambient) continue;
      if (inBounds(entry.def.bounds, x, z, 0)) return entry.def;
    }
    return null;
  }

  function nearestAction(x, z) {
    let best = null, bestDist = Infinity;
    for (const entry of zones) {
      if (!entry.enabled || !entry.def.action || !Array.isArray(entry.def.action.at)) continue;
      const [ax, az] = entry.def.action.at;
      const range = entry.def.action.range || 2.4;
      const d = Math.hypot(x - ax, z - az);
      if (d <= range && d < bestDist) {
        bestDist = d;
        best = {
          id: entry.id,
          dist: d,
          label: entry.def.action.label || { en: 'Interact', zh: '互动' },
          title: entry.def.title || { en: entry.id, zh: entry.id },
          seals: seals.size,
        };
      }
    }
    return best;
  }

  function activate(id) {
    const entry = byId.get(id);
    if (!entry || !entry.enabled || !entry.def.action || typeof entry.def.action.run !== 'function') return false;
    const now = typeof clock === 'number' && Number.isFinite(clock) ? clock : 0;
    if (now - entry.lastCooldown < 0.7) return false;
    entry.lastCooldown = now;
    const ctx = makeContext(entry, 0.016);
    try {
      entry.def.action.run(ctx);
      return true;
    } catch (err) {
      console.error(`[town-zones] action error in ${entry.id}:`, err);
      return false;
    }
  }

  function stats() {
    return {
      totalDraws,
      seals: [...seals],
      sealCount: seals.size,
      zones: zones.map(e => ({
        id: e.id,
        title: e.def.title,
        enabled: e.enabled,
        built: e.built,
        staticItems: e.staticCount,
        draws: e.lastDraws,
      })),
    };
  }

  return Object.freeze({
    GROUND_Y,
    PALETTE,
    registerZone,
    init,
    setEnabled,
    draw: drawAll,
    blocks,
    elevation,
    zoneAt,
    nearestAction,
    activate,
    stats,
    stampCount: () => seals.size,
  });
})();
