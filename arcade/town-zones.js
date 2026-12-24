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
      stages: null,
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

  // The apron is the outer lawn; warm-up builds it in one step and ensureApron()
  // finishes it if drawing comes first. Streets, lamps and trees are town-plan.js.
  function apronSlabs() {
    const G = GROUND_Y;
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

    apronBatch = createStaticBatch(items);
  }

  const APRON_STAGES = [apronSlabs];
  let apronStage = 0;
  function apronStep() {
    if (apronStage < APRON_STAGES.length && live()) APRON_STAGES[apronStage++]();
  }
  function ensureApron() {
    while (apronStage < APRON_STAGES.length && live()) apronStep();
  }

  // A zone builds as a list of stages: its static batch, then its meshes (or the
  // parts def.warmSteps(ctx) lists; the last part returns the resources).
  function zoneStages(entry) {
    const ctx = makeContext(entry, 0), def = entry.def;
    const stages = [() => {
      if (typeof def.staticItems !== 'function') return;
      const items = def.staticItems(ctx) || [];
      if (items.length) {
        entry.staticBatch = createStaticBatch(items);
        entry.staticCount = items.length;
      }
    }];
    if (typeof def.warmSteps === 'function') {
      const parts = def.warmSteps(ctx);
      parts.forEach((part, i) => stages.push(() => {
        const made = part();
        if (i === parts.length - 1) entry.resources = made || {};
      }));
    } else if (typeof def.buildMeshes === 'function') {
      stages.push(() => { entry.resources = def.buildMeshes(ctx) || {}; });
    }
    return stages;
  }

  function zoneStep(entry) {
    if (entry.built || !live()) return;
    try {
      entry.stages ??= zoneStages(entry);
      entry.stages.shift()?.();
      if (!entry.stages.length) entry.built = true;
    } catch (err) {
      entry.built = true;
      console.error(`[town-zones] build failed for ${entry.id}:`, err);
    }
  }

  function buildZone(entry) {
    while (!entry.built && live()) zoneStep(entry);
  }

  // Warm-up order: nearest the south door first.
  const WARM_ORDER = ['postal-arcade', 'citrus-market', 'swallow-lock', 'glass-orchard', 'firefly-marsh',
    'skyship-yard', 'star-post', 'town-atmosphere', 'post-isle'];
  const warmRank = e => { const i = WARM_ORDER.indexOf(e.id); return i < 0 ? WARM_ORDER.length : i; };

  // { apron: [...], zones: [...] }: closures for warmup.js, one per frame.
  function warmSteps() {
    if (!live()) return { apron: [], zones: [] };
    const steps = [];
    for (const entry of [...zones].sort((a, b) => warmRank(a) - warmRank(b))) {
      if (!entry.enabled || entry.built) continue;
      try { entry.stages ??= zoneStages(entry); }
      catch (err) { console.error(`[town-zones] build failed for ${entry.id}:`, err); entry.built = true; continue; }
      for (let i = 0; i < entry.stages.length; i++) steps.push(() => zoneStep(entry));
    }
    return { apron: APRON_STAGES.map(() => apronStep), zones: steps };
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
    for (const entry of zones) {
      entry.lastDraws = 0;
      if (!entry.enabled) continue;
      if (!entry.built) {
        if (typeof houseWarm !== 'undefined' && houseWarm.deferring()) continue;
        buildZone(entry);
      }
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
    warmSteps,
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
